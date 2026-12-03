const crypto = require('crypto');
const {
  proto,
  sha256,
  hmacSign,
  aesEncryptGCM,
  generateMessageIDV2,
  jidNormalizedUser,
  getBinaryNodeChild,
  getBinaryNodeChildren
} = require('@whiskeysockets/baileys');
const { cmd } = require('../inconnuboy');

const POLLVOTE_COMMANDS = ['pollvote'];
const CHANNEL_LINK_RE = /https?:\/\/(?:www\.)?whatsapp\.com\/channel\/([A-Za-z0-9_-]+)(?:\/(\d+))?(?:\?[^\s]*)?/i;
const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));
const withTimeout = (promise, ms, label) => Promise.race([
  Promise.resolve(promise),
  new Promise((_, reject) => setTimeout(() => reject(new Error(`${label} timed out after ${ms / 1000}s.`)), ms))
]);

function parseInput(input) {
  const text = String(input || '').trim();
  const link = text.match(CHANNEL_LINK_RE);
  if (!link) return null;
  const optionText = text.replace(link[0], ' ').trim().match(/(?:option\s*)?\b([ab])\s*$/i);
  if (!optionText) return { invite: link[1], serverId: link[2] || '', rawLink: link[0], option: null };
  return {
    invite: link[1],
    serverId: link[2] || '',
    rawLink: link[0],
    option: optionText[1].toUpperCase()
  };
}

function connectedSessions(conn) {
  const sessions = conn?.__allSessions || {};
  const out = [];
  const seen = new Set();
  for (const session of Object.values(sessions)) {
    const sock = session?.sock;
    if (!session?.isConnected || !sock) continue;
    const identity = String(sock.user?.id || sock.user?.lid || '');
    if (identity && seen.has(identity)) continue;
    if (identity) seen.add(identity);
    out.push({ session, sock });
  }
  if (!out.some(item => item.sock === conn) && conn) out.unshift({ session: null, sock: conn });
  return out;
}

async function resolveChannelJid(sock, invite) {
  if (typeof sock.newsletterMetadata === 'function') {
    const meta = await withTimeout(sock.newsletterMetadata('invite', invite), 15000, 'Channel lookup');
    const jid = String(meta?.id || meta?.jid || meta?.newsletterJid || '').trim();
    if (jid) return jid.endsWith('@newsletter') ? jid : `${jid}@newsletter`;
  }
  return `${invite}@newsletter`;
}

async function fetchChannelMessagesRaw(sock, jid) {
  if (typeof sock.query !== 'function' || typeof sock.generateMessageTag !== 'function') return [];
  const result = await withTimeout(sock.query({
    tag: 'iq',
    attrs: {
      id: sock.generateMessageTag(),
      type: 'get',
      to: jid,
      xmlns: 'newsletter'
    },
    content: [{
      tag: 'message_updates',
      attrs: { count: '100' }
    }]
  }), 15000, 'Corrected channel post fetch');

  return decodeNewsletterMessages(getBinaryNodeChild(result, 'message_updates'), jid);
}

function decodeNewsletterMessages(messagesNode, jid) {
  if (!messagesNode) return [];
  const nodes = getBinaryNodeChildren(messagesNode, 'message') || [];
  return nodes.map((node) => {
    const plaintext = getBinaryNodeChild(node, 'plaintext');
    const bytes = plaintext?.content;
    let message;
    if (bytes instanceof Uint8Array || Buffer.isBuffer(bytes)) {
      try { message = proto.Message.decode(bytes).toJSON(); } catch (_) {}
    }
    return {
      id: node?.attrs?.id,
      serverId: node?.attrs?.server_id,
      key: {
        remoteJid: jid,
        id: String(node?.attrs?.message_id || node?.attrs?.id || node?.attrs?.server_id || ''),
        server_id: String(node?.attrs?.server_id || '')
      },
      message
    };
  });
}

function messageServerId(message) {
  return String(message?.server_id || message?.serverId || message?.key?.server_id || message?.key?.id || message?.id || '');
}

function messageServerIds(message) {
  return new Set([
    message?.server_id, message?.serverId, message?.key?.server_id,
    message?.key?.serverId, message?.key?.id, message?.id
  ].filter(value => value != null && String(value).trim()).map(value => String(value).trim()));
}

async function fetchChannelMessages(sock, jid) {
  try {
    const corrected = await fetchChannelMessagesRaw(sock, jid);
    if (corrected.length) return corrected;
  } catch (error) {
    console.warn('[pollvote] corrected channel fetch failed:', error?.message || error);
  }

  const attempts = [
    () => sock.newsletterFetchMessages(jid, 100, 0, 0),
    () => sock.newsletterFetchMessages(jid, 20, 0, 0)
  ];
  let lastError = null;
  for (const attempt of attempts) {
    try {
      const result = await withTimeout(attempt(), 15000, 'Channel post fetch');
      const messages = Array.isArray(result)
        ? result
        : (Array.isArray(result?.messages)
          ? result.messages
          : decodeNewsletterMessages(getBinaryNodeChild(result, 'message_updates'), jid));
      if (messages.length) return messages;
    } catch (error) {
      lastError = error;
    }
  }
  if (lastError) throw lastError;
  throw new Error('Channel post list empty hai ya WhatsApp ne posts return nahi kiye.');
}

function unwrapMessage(message) {
  let content = message?.message || message || {};
  for (let i = 0; i < 8; i++) {
    if (content?.ephemeralMessage?.message) content = content.ephemeralMessage.message;
    else if (content?.viewOnceMessageV2?.message) content = content.viewOnceMessageV2.message;
    else if (content?.viewOnceMessage?.message) content = content.viewOnceMessage.message;
    else break;
  }
  return content;
}

function pollCreation(message) {
  const content = unwrapMessage(message);
  return content.pollCreationMessage || content.pollCreationMessageV2 || content.pollCreationMessageV3 || content.pollCreationMessageV4 || content.pollCreationMessageV5 || null;
}

function messageSecret(message, creation) {
  const secret = message?.messageContextInfo?.messageSecret ||
    message?.message?.messageContextInfo?.messageSecret ||
    message?.message?.message?.messageContextInfo?.messageSecret ||
    creation?.messageContextInfo?.messageSecret ||
    creation?.contextInfo?.messageSecret ||
    unwrapMessage(message)?.messageContextInfo?.messageSecret ||
    null;
  if (!secret) return null;
  if (Buffer.isBuffer(secret) || secret instanceof Uint8Array) return Buffer.from(secret);
  if (Array.isArray(secret)) return Buffer.from(secret);
  if (typeof secret === 'object' && secret.type === 'Buffer' && Array.isArray(secret.data)) return Buffer.from(secret.data);
  if (typeof secret === 'string') {
    const value = secret.trim();
    if (/^[A-Za-z0-9+/]+={0,2}$/.test(value) && value.length % 4 === 0) return Buffer.from(value, 'base64');
    return Buffer.from(value, 'utf8');
  }
  return Buffer.from(secret);
}

function creationKey(message, jid, serverId) {
  const key = message?.key || {};
  return {
    remoteJid: String(key.remoteJid || jid),
    fromMe: !!key.fromMe,
    id: String(key.id || key.server_id || serverId),
    ...(key.participant ? { participant: String(key.participant) } : {})
  };
}

function creatorJid(key, message, jid) {
  return jidNormalizedUser(String(
    key?.participant ||
    message?.participant ||
    message?.key?.participant ||
    jid
  ));
}

function voterJid(sock) {
  return jidNormalizedUser(String(sock?.user?.id || sock?.user?.lid || ''));
}

function encryptPollVote(optionName, message, key, sock) {
  const creation = pollCreation(message);
  const pollEncKey = messageSecret(message, creation);
  if (!pollEncKey || !key.id) throw new Error('Poll encryption key is missing from this post.');
  const pollCreatorJid = creatorJid(key, creation, key.remoteJid);
  const voter = voterJid(sock);
  if (!voter) throw new Error('WhatsApp account identity is unavailable.');

  const selectedOption = sha256(Buffer.from(String(optionName), 'utf8'));
  const vote = proto.Message.PollVoteMessage.encode(
    proto.Message.PollVoteMessage.create({ selectedOptions: [selectedOption] })
  ).finish();
  const sign = Buffer.concat([
    Buffer.from(key.id),
    Buffer.from(pollCreatorJid),
    Buffer.from(voter),
    Buffer.from('Poll Vote'),
    Buffer.from([1])
  ]);
  const key0 = hmacSign(Buffer.from(pollEncKey), Buffer.alloc(32), 'sha256');
  const encKey = hmacSign(sign, key0, 'sha256');
  const iv = crypto.randomBytes(12);
  const aad = Buffer.from(`${key.id}\u0000${voter}`);
  const encPayload = aesEncryptGCM(vote, encKey, iv, aad);
  return { encPayload, encIv: iv, voter };
}

async function voteWithSession(sock, jid, message, option) {
  const creation = pollCreation(message);
  if (!creation) throw new Error('The linked channel post is not a poll.');
  const options = Array.isArray(creation.options)
    ? creation.options.map(item => String(item?.optionName || item?.name || item || '').trim()).filter(Boolean)
    : [];

  // Prefer exact name match, then "Option A/B" style label, then A=0, B=1 index fallback.
  const wanted = options.find(name => name.toLowerCase() === option.toLowerCase()) ||
    options.find(name => /^option\s*[ab]$/i.test(name) && name.replace(/^option\s*/i, '').toUpperCase() === option.toUpperCase()) ||
    options.find((name, index) => String.fromCharCode(65 + index) === option.toUpperCase());
  if (!wanted) throw new Error(`Option ${option} is not present in this poll.`);

  const key = creationKey(message, jid, messageServerId(message));
  const encrypted = encryptPollVote(wanted, message, key, sock);
  const pollUpdateMessage = proto.Message.PollUpdateMessage.create({
    pollCreationMessageKey: key,
    vote: { encPayload: encrypted.encPayload, encIv: encrypted.encIv },
    senderTimestampMs: Date.now()
  });
  const payload = { pollUpdateMessage };
  const messageId = generateMessageIDV2(sock.user?.id || encrypted.voter);
  await sock.relayMessage(jid, payload, { messageId });
  return wanted;
}

async function pollvote(conn, from, msg, args, q) {
  const input = String(q || args?.join(' ') || '').trim();
  const parsed = parseInput(input);
  const reply = (text) => conn.sendMessage(from, { text }, { quoted: msg }).catch(() => {});
  if (!parsed?.option) {
    return reply('❌ Usage: .pollvote <WhatsApp channel post link> Option A/B\nExample: .pollvote https://whatsapp.com/channel/xxxx/123 Option A');
  }

  const targets = connectedSessions(conn);
  if (!targets.length) return reply('❌ Koi connected WhatsApp session available nahi hai.');

  await reply(`⏳ Pollvote start: Option ${parsed.option}\n📡 Channel post fetch ho rahi hai...`);
  let success = 0;
  let failed = 0;
  let firstError = '';
  for (const { sock } of targets) {
    try {
      const jid = await resolveChannelJid(sock, parsed.invite);
      const messages = await fetchChannelMessages(sock, jid);
      const message = messages.find(item => messageServerIds(item).has(String(parsed.serverId))) ||
        (parsed.serverId ? null : messages.find(item => pollCreation(item)));
      if (!message) throw new Error('Poll post fetch nahi hui. Link mein exact /post-id hona chahiye.');
      await voteWithSession(sock, jid, message, parsed.option);
      success++;
    } catch (error) {
      failed++;
      if (!firstError) firstError = String(error?.message || error);
      console.error('[pollvote] session vote failed:', error?.message || error);
    }
    await sleep(Number(process.env.POLLVOTE_GAP_MS || 350));
  }

  if (!success) return reply(`❌ Poll vote failed. ${firstError || 'Koi connected session available nahi hai.'}`);
  return reply(`✅ Poll vote sent: Option ${parsed.option}\n📊 Successful sessions: ${success}${failed ? `\n⚠️ Failed sessions: ${failed}` : ''}`);
}

const POLLVOTE_HANDLERS = {
  pollvote: (conn, from, msg, args, q) => pollvote(conn, from, msg, args, q)
};

cmd({ pattern: 'pollvote', desc: 'Vote A/B on a WhatsApp channel poll from all connected sessions.', category: 'tech services', react: '🗳️', filename: __filename }, async (conn, mek, m, ctx) => {
  const from = m?.from || m?.chat || m?.key?.remoteJid || mek?.key?.remoteJid || m;
  const msgRef = mek || m;
  return pollvote(conn, from, msgRef, ctx?.args || [], ctx?.q || '');
});

module.exports = { POLLVOTE_COMMANDS, POLLVOTE_HANDLERS, parseInput, pollvote };