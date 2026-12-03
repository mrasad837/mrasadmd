// .poll <WhatsApp channel poll link> <option 1-10>
// Every connected bot account votes for that option on the channel poll.
//
// Flow: resolve the channel from the link -> fetch the poll post -> read its options ->
//       every connected session votes (one after another with a short random pause, like a real person).
const crypto = require('crypto');
const settingsCommands = require('./settings');
const {
  proto,
  sha256,
  hmacSign,
  aesEncryptGCM,
  generateMessageIDV2,
  jidNormalizedUser
} = require('@whiskeysockets/baileys');

let getSessions = () => ({});
function setSessionsProvider(fn) { if (typeof fn === 'function') getSessions = fn; }

const votedMemory = new Map();   // `${jid}:${postId}:${userId}` -> option name
const pause = (a, b) => new Promise((r) => setTimeout(r, a + Math.floor(Math.random() * (b - a))));

const LINK_RE = /https?:\/\/(?:www\.)?whatsapp\.com\/channel\/([A-Za-z0-9_-]+)\/(\d+)(?:\?[^\s]*)?/i;

function parseArgs(q, args) {
  const text = String(q || (args || []).join(' ') || '');
  const link = text.match(LINK_RE);
  const rest = link ? text.replace(link[0], ' ') : text;
  const num = rest.match(/\b(\d{1,2})\b/);
  return {
    code: link?.[1] || '',
    serverId: link?.[2] ? Number(link[2]) : 0,
    option: num ? Number(num[1]) : 0
  };
}

function unwrapMsg(msg) {
  let m = msg || {};
  for (let i = 0; i < 8; i++) {
    if (m?.ephemeralMessage?.message) m = m.ephemeralMessage.message;
    else if (m?.viewOnceMessageV2?.message) m = m.viewOnceMessageV2.message;
    else if (m?.viewOnceMessage?.message) m = m.viewOnceMessage.message;
    else break;
  }
  return m;
}

function extractCreation(msg) {
  const content = unwrapMsg(msg);
  return content.pollCreationMessage || content.pollCreationMessageV2 || content.pollCreationMessageV3 || content.pollCreationMessageV4 || content.pollCreationMessageV5 || null;
}

function extractMessageSecret(msg, creation) {
  const unwrapped = unwrapMsg(msg);
  const candidates = [
    msg?.messageContextInfo?.messageSecret,
    unwrapped?.messageContextInfo?.messageSecret,
    creation?.messageContextInfo?.messageSecret,
    creation?.contextInfo?.messageSecret
  ];
  for (const c of candidates) {
    if (!c) continue;
    if (Buffer.isBuffer(c)) return c;
    if (c instanceof Uint8Array) return Buffer.from(c);
    if (Array.isArray(c)) return Buffer.from(c);
    if (typeof c === 'object' && c.type === 'Buffer' && Array.isArray(c.data)) return Buffer.from(c.data);
    if (typeof c === 'string') return Buffer.from(c, 'base64');
  }
  return null;
}

function pollFromPost(post) {
  const msg = post?.message || post?.msg || post;
  const content = unwrapMsg(msg);
  const p = content.pollCreationMessage || content.pollCreationMessageV2 || content.pollCreationMessageV3 || content.pollCreationMessageV4 || content.pollCreationMessageV5;
  if (!p) return null;
  const options = (p.options || []).map((o) => String(o?.optionName ?? o?.name ?? o ?? '')).filter(Boolean);
  return options.length ? { name: p.name || p.title || 'Poll', options, creation: p } : null;
}

const postIdOf = (m) => Number(m?.key?.server_id ?? m?.key?.serverId ?? m?.server_id ?? m?.serverId ?? 0);

async function findPollPost(sock, jid, serverId) {
  if (typeof sock.newsletterFetchMessages !== 'function') return null;
  const attempts = [
    () => sock.newsletterFetchMessages(jid, 50, 0, Math.max(0, serverId - 1)),
    () => sock.newsletterFetchMessages(jid, 100, 0, 0),
    () => sock.newsletterFetchMessages(jid, 100, 0, Math.max(0, serverId - 50))
  ];
  for (const run of attempts) {
    try {
      const res = await run();
      const list = Array.isArray(res) ? res : (Array.isArray(res?.messages) ? res.messages : []);
      const hit = list.find((m) => postIdOf(m) === serverId);
      if (hit) return hit;
    } catch (_) {}
  }
  return null;
}

function buildPollKey(post, jid, serverId) {
  const key = post?.key || {};
  const id = String(key.id || key.server_id || key.serverId || serverId);
  return {
    remoteJid: String(key.remoteJid || jid),
    fromMe: typeof key.fromMe === 'boolean' ? key.fromMe : false,
    id,
    ...(key.participant ? { participant: String(key.participant) } : {})
  };
}

// Sends one vote from one connected account using WhatsApp's encrypted poll vote format.
async function castVote(sock, jid, post, serverId, optionName) {
  if (typeof sock.newsletterVotePoll === 'function') {
    return sock.newsletterVotePoll(jid, String(serverId), optionName);
  }
  if (typeof sock.relayMessage !== 'function') throw new Error('Baileys build has no relayMessage');

  const protoMsg = post?.message || post?.msg || post;
  const creation = extractCreation(protoMsg);
  if (!creation) throw new Error('Poll creation data not found in this post.');

  const secret = extractMessageSecret(protoMsg, creation);
  if (!secret) throw new Error('Poll encryption key (messageSecret) is missing from this post.');

  const voter = jidNormalizedUser(String(sock.user?.id || sock.user?.lid || ''));
  if (!voter) throw new Error('Account identity unavailable.');

  const pollKey = buildPollKey(post, jid, serverId);
  const creator = jidNormalizedUser(String(pollKey.participant || jid));

  const selectedHash = sha256(Buffer.from(String(optionName), 'utf8'));
  const voteBytes = proto.Message.PollVoteMessage.encode(
    proto.Message.PollVoteMessage.create({ selectedOptions: [selectedHash] })
  ).finish();

  const sign = Buffer.concat([
    Buffer.from(pollKey.id),
    Buffer.from(creator),
    Buffer.from(voter),
    Buffer.from('Poll Vote'),
    Buffer.from([1])
  ]);
  const key0 = hmacSign(secret, Buffer.alloc(32), 'sha256');
  const encKey = hmacSign(sign, key0, 'sha256');
  const iv = crypto.randomBytes(12);
  const aad = Buffer.from(`${pollKey.id}\u0000${voter}`);
  const encPayload = aesEncryptGCM(voteBytes, encKey, iv, aad);

  const pollUpdate = proto.Message.PollUpdateMessage.create({
    pollCreationMessageKey: pollKey,
    vote: { encPayload, encIv: iv },
    senderTimestampMs: Date.now()
  });

  const messageId = generateMessageIDV2(sock.user?.id || voter);
  return sock.relayMessage(jid, { pollUpdateMessage: pollUpdate }, { messageId });
}

async function poll(conn, from, msg, args, q, session) {
  const reply = (text) => conn.sendMessage(from, { text }, { quoted: msg }).catch(() => {});
  try {
    const { code, serverId, option } = parseArgs(q, args);
    if (!code || !serverId || option < 1 || option > 10) {
      return await reply('🗳️ *Usage:*\n.poll <channel poll link> <option 1-10>\n\n*Example:*\n.poll https://whatsapp.com/channel/XXXXXXXX/123 2\n\n_Link channel ki poll post ka hona chahiye (post → Share → Copy link)._');
    }
    if (typeof conn.newsletterMetadata !== 'function' || typeof conn.newsletterFetchMessages !== 'function') {
      return await reply('❌ Is Baileys build mein channel API nahi hai.');
    }

    const meta = await conn.newsletterMetadata('invite', code).catch(() => null);
    const jid = meta?.id || meta?.jid;
    if (!jid) return await reply('❌ Channel nahi mila. Link check karo.');

    const post = await findPollPost(conn, jid, serverId);
    if (!post) return await reply('❌ Is link ki post nahi mili (bohat purani ya delete ho gayi).');
    const info = pollFromPost(post);
    if (!info) return await reply('❌ Ye post poll nahi hai (ya poll ke options read nahi hue).');
    if (option > info.options.length) {
      return await reply(`❌ Is poll mein sirf ${info.options.length} options hain:\n${info.options.map((o, i) => `${i + 1}. ${o}`).join('\n')}`);
    }
    const optionName = info.options[option - 1];

    const accounts = Object.values(getSessions() || {}).filter((s) => s?.isConnected && s?.sock);
    if (!accounts.length) return await reply('❌ Koi connected account nahi mila.');
    await reply(`🗳️ *Poll:* ${info.name}\n✅ *Option ${option}:* ${optionName}\n👥 *Accounts:* ${accounts.length}\n\n⏳ Voting shuru...`);

    let ok = 0;
    let skipped = 0;
    const failed = [];
    for (const s of accounts) {
      const uid = s.userId || s.sock?.user?.id || s.sock?.user?.lid || '';
      const memKey = `${jid}:${serverId}:${uid}`;
      if (votedMemory.has(memKey)) { skipped++; continue; }
      try {
        await castVote(s.sock, jid, post, serverId, optionName);
        votedMemory.set(memKey, optionName);
        ok++;
      } catch (err) {
        failed.push(`${String(uid).slice(-4) || '?'}: ${String(err?.message || err).slice(0, 60)}`);
      }
      await pause(700, 1800);
    }
    console.log(`[POLL] ${jid}/${serverId} option ${option} (${optionName}): ok=${ok} skipped=${skipped} failed=${failed.length}`, failed.slice(0, 5));

    const lines = [`🗳️ *Vote done*`, `✅ Sent: ${ok}/${accounts.length}`];
    if (skipped) lines.push(`⏭️ Already voted (skipped): ${skipped}`);
    if (failed.length) {
      lines.push(`❌ Failed: ${failed.length}`);
      lines.push(...failed.slice(0, 3));
    }
    await reply(lines.join('\n'));
    await conn.sendMessage(from, { react: { text: failed.length === accounts.length ? '❌' : '✅', key: msg.key } }).catch(() => {});
  } catch (err) {
    console.error('[POLL]', err?.message || err);
    await reply(`❌ Poll vote failed: ${String(err?.message || err).slice(0, 120)}`);
  }
}

module.exports = { poll, setSessionsProvider, parseArgs, pollFromPost, POLL_COMMANDS: ['poll'] };