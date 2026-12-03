const { jidNormalizedUser } = require('@whiskeysockets/baileys');
const { cmd } = require('../inconnuboy');
const settingsCommands = require('./settings');
const { postGroupStatus } = require('./gcstatus');

const PROMOTE_TEXT = [
  "*_WORLD'S BEST MD BOT_* ✨ https://www.aliwhere.com/",
  'https://www.aliwhere.com/',
  'https://www.aliwhere.com/',
  '*_FULL WORKING SMS BOMBER_*',
  '*_SIM DATA_*',
  '*_FAKE VOTES ALL ADDED_* 💝'
].join('\n');

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function promote(conn, from, msg) {
  const userId = conn?.__sigmaUserId || '';
  if (!settingsCommands.isOwnerMessage(msg, conn, userId)) {
    return conn.sendMessage(from, {
      text: '❌ Only the bot owner can use .promote'
    }, { quoted: msg });
  }

  const allSessions = conn?.__allSessions || {};
  const sessions = Object.values(allSessions).filter((session) =>
    session?.isConnected && session?.sock && typeof session.sock.groupFetchAllParticipating === 'function'
  );
  if (!sessions.length && conn?.user?.id) {
    sessions.push({ sock: conn, userId });
  }

  let totalGroups = 0;
  let success = 0;
  let failed = 0;

  await conn.sendMessage(from, {
    text: '⏳ .promote start ho gaya — tamam paired sessions ke groups mein status lagaya ja raha hai.'
  }, { quoted: msg });

  for (const session of sessions) {
    const sock = session.sock;
    try {
      const groupsMap = await sock.groupFetchAllParticipating();
      const groups = Object.values(groupsMap || {}).filter((group) =>
        String(group?.id || '').endsWith('@g.us')
      );
      totalGroups += groups.length;

      const senderJid = jidNormalizedUser(sock.user?.id || '');
      for (const group of groups) {
        try {
          await postGroupStatus(
            sock,
            group.id,
            group,
            { kind: 'Text', text: PROMOTE_TEXT, media: null },
            senderJid,
            senderJid
          );
          success++;
        } catch (error) {
          failed++;
          console.error(`[PROMOTE] Failed ${group.id}:`, error?.message || error);
        }
        await wait(550);
      }
    } catch (error) {
      console.error('[PROMOTE] Session failed:', error?.message || error);
    }
  }

  return conn.sendMessage(from, {
    text: `✅ .promote complete\n📊 Groups: ${totalGroups}\n✅ Success: ${success}\n❌ Failed: ${failed}`
  }, { quoted: msg });
}

const PROMOTE_HANDLERS = {
  promote: (conn, from, msg, args, q, session) => promote(conn, from, msg, args, q, session)
};

cmd({
  pattern: 'promote',
  desc: 'Post the owner promotion as a group status on all paired sessions.',
  category: 'owner',
  react: '📢',
  filename: __filename
}, async (conn, mek, m) => promote(conn, m.chat || m, mek));

module.exports = { PROMOTE_HANDLERS, PROMOTE_TEXT, promote };
