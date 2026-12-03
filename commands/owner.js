const fs = require('fs-extra');
const path = require('path');
const { downloadContentFromMessage, downloadMediaMessage, jidNormalizedUser } = require('@whiskeysockets/baileys');
const axios = require('axios');
const { cmd } = require('../inconnuboy');

const OWNER_COMMANDS = ['vv','vv2','save','sendkr','giveme','bhejo','sendme','block','unblock','blocklist','pair','pair2','getpp'];
const OWNER_ONLY = new Set(['vv','vv2','block','unblock','blocklist','getpp']);
const { dataPath } = require('../lib/persistData');
const DATA_FILE = dataPath('owner_data.json');
fs.ensureDirSync(path.dirname(DATA_FILE));
let data = { users: {} };
try { if (fs.existsSync(DATA_FILE)) data = fs.readJsonSync(DATA_FILE); } catch (_) { data = { users: {} }; }
if (!data.users) data.users = {};
function save(){ fs.writeJsonSync(DATA_FILE, data); }
function userData(id){ if(!data.users[id]) data.users[id]={ blocked:[] }; if(!Array.isArray(data.users[id].blocked)) data.users[id].blocked=[]; return data.users[id]; }
function senderJid(msg, from){ return jidNormalizedUser(msg?.key?.participant || msg?.participant || from || ''); }
function targetFromReply(msg,args){
  const c=msg?.message?.extendedTextMessage?.contextInfo || msg?.message?.imageMessage?.contextInfo || msg?.message?.videoMessage?.contextInfo;
  if(c?.participant) return jidNormalizedUser(c.participant);
  if(c?.mentionedJid?.[0]) return jidNormalizedUser(c.mentionedJid[0]);
  const n=String(args?.[0]||'').replace(/[^0-9]/g,''); return n ? `${n}@s.whatsapp.net` : null;
}
function unwrapMessage(message){
  let m = message?.message || message || {};
  for(let i=0;i<10;i++){
    if(m.ephemeralMessage?.message) m=m.ephemeralMessage.message;
    else if(m.viewOnceMessageV2?.message) m=m.viewOnceMessageV2.message;
    else if(m.viewOnceMessageV2Extension?.message) m=m.viewOnceMessageV2Extension.message;
    else if(m.viewOnceMessage?.message) m=m.viewOnceMessage.message;
    else if(m.documentWithCaptionMessage?.message) m=m.documentWithCaptionMessage.message;
    else if(m.editedMessage?.message) m=m.editedMessage.message;
    else break;
  }
  return m;
}

function unwrapQuotedMedia(message){
  let m = message?.message || message || {};
  for(let i=0;i<10;i++){
    if(m.ephemeralMessage?.message) m=m.ephemeralMessage.message;
    else if(m.viewOnceMessageV2?.message) m=m.viewOnceMessageV2.message;
    else if(m.viewOnceMessageV2Extension?.message) m=m.viewOnceMessageV2Extension.message;
    else if(m.viewOnceMessage?.message) m=m.viewOnceMessage.message;
    else if(m.documentWithCaptionMessage?.message) m=m.documentWithCaptionMessage.message;
    else break;
  }
  return m;
}

function mediaNode(message){
  const m=unwrapMessage(message);
  for(const type of ['imageMessage','videoMessage','audioMessage','documentMessage']){
    if(m?.[type]) return { type, media:m[type] };
  }
  return null;
}

function contextInfoFromMessage(message){
  let m=message?.message || message || {};
  for(let i=0;i<10;i++){
    const context=m?.extendedTextMessage?.contextInfo ||
      m?.imageMessage?.contextInfo ||
      m?.videoMessage?.contextInfo ||
      m?.audioMessage?.contextInfo ||
      m?.documentMessage?.contextInfo;
    if(context) return context;
    if(m.ephemeralMessage?.message) m=m.ephemeralMessage.message;
    else if(m.viewOnceMessageV2?.message) m=m.viewOnceMessageV2.message;
    else if(m.viewOnceMessageV2Extension?.message) m=m.viewOnceMessageV2Extension.message;
    else if(m.viewOnceMessage?.message) m=m.viewOnceMessage.message;
    else if(m.documentWithCaptionMessage?.message) m=m.documentWithCaptionMessage.message;
    else if(m.editedMessage?.message) m=m.editedMessage.message;
    else break;
  }
  return null;
}

async function downloadMedia(sock, message, originalMsg){
  const found=mediaNode(message);
  if(!found) return null;
  const mediaType=found.type.replace('Message','');
  try {
    // Download directly from the media node first.
    const stream=await downloadContentFromMessage(found.media, mediaType);
    const chunks=[];
    for await(const chunk of stream) chunks.push(chunk);
    return { type:found.type, media:found.media, buffer:Buffer.concat(chunks) };
  } catch (directError) {
    console.error('[VV] direct media download failed:', {
      type: found.type,
      hasUrl: Boolean(found.media?.url),
      hasDirectPath: Boolean(found.media?.directPath),
      error: directError?.message || String(directError)
    });
    if (typeof downloadMediaMessage !== 'function') throw directError;
    const ctx=contextInfoFromMessage(originalMsg) || {};
    const wrapped={
      key: {
        // @lid is WhatsApp's valid internal routing JID; do not rewrite it as a phone number.
        remoteJid: originalMsg?.key?.remoteJid || ctx.remoteJid,
        remoteJidAlt: originalMsg?.key?.remoteJidAlt || ctx.remoteJidAlt || undefined,
        id: ctx.stanzaId,
        participant: ctx.participant || ctx.participantAlt || undefined,
        participantAlt: ctx.participantAlt || undefined
      },
      message: message?.message || message
    };
    let refreshed=wrapped;
    if (typeof sock.updateMediaMessage === 'function') {
      try {
        const updated=await sock.updateMediaMessage(wrapped);
        if (updated?.message) refreshed=updated;
      } catch (refreshError) {
        console.warn('[VV] media metadata refresh failed:', refreshError?.message || String(refreshError));
      }
    }
    const buffer=await downloadMediaMessage(refreshed, 'buffer', {}, {
      reuploadRequest: async (m) => {
        if (typeof sock.updateMediaMessage === 'function') return sock.updateMediaMessage(m);
        throw directError;
      }
    });
    return { type:found.type, media:found.media, buffer };
  }
}

function getContextInfo(msg){
  return contextInfoFromMessage(msg);
}

function getQuotedMessage(msg){
  return getContextInfo(msg)?.quotedMessage || null;
}

function viewOnceSource(msg){
  // Baileys can expose a view-once reply in several wrapper shapes.
  // Always prefer the quoted message, then fall back to the current message.
  const quoted=getQuotedMessage(msg);
  if(quoted){
    const unwrapped=unwrapQuotedMedia(quoted);
    if(mediaNode(quoted)) return quoted;
    if(mediaNode(unwrapped)) return unwrapped;
  }

  const current=msg?.message || msg;
  if(mediaNode(current)) return current;
  const unwrappedCurrent=unwrapQuotedMedia(current);
  if(mediaNode(unwrappedCurrent)) return unwrappedCurrent;
  return null;
}

function statusSource(msg){
  const c=getContextInfo(msg);
  const q=c?.quotedMessage;
  if(!q || !mediaNode(q)) return null;
  const remote=String(c?.remoteJid || q?.key?.remoteJid || '').toLowerCase();
  return {
    media:q,
    isStatus: remote === 'status@broadcast' || !!c?.statusSourceType || !!q?.status
  };
}

function ownerOnly(msg, conn, userId){ return require('./settings').isOwnerMessage(msg, conn, userId || conn?.__sigmaUserId || ''); }

async function runOwner(conn, from, msg, args, q, session, command){
  if(OWNER_ONLY.has(command) && !ownerOnly(msg, conn, conn?.__sigmaUserId)) return conn.sendMessage(from,{text:'❌ Only the bot owner can use this command.'},{quoted:msg});

  if(command==='getpp'){
    const target=targetFromReply(msg,args);
    if(!target) return conn.sendMessage(from,{text:'❌ Usage: .getpp 923xxxxxxxxx or reply to a user.'},{quoted:msg});
    try{
      let url;
      try { url = await conn.profilePictureUrl(target, 'image'); } catch (_) { url = null; }
      if(!url) return conn.sendMessage(from,{text:'❌ Profile picture not available for this number.'},{quoted:msg});
      const response=await axios.get(url,{responseType:'arraybuffer',timeout:15000,maxContentLength:8*1024*1024});
      return conn.sendMessage(from,{image:Buffer.from(response.data),caption:`╭━━〔 👤 𝐏ʀᴏғɪʟᴇ 𝐃ᴘ 〕━━⬣\n┃ 📱 𝐍ᴜᴍʙᴇʀ: ${target.split('@')[0]}\n╰━━━━━━━━━━━━⬣`},{quoted:msg});
    }catch(e){ return conn.sendMessage(from,{text:'❌ Could not fetch the real profile picture for this number.'},{quoted:msg}); }
  }

  if(['save','sendkr','giveme','bhejo','sendme'].includes(command)){
    const status=statusSource(msg);
    if(!status?.media || !status.isStatus) return conn.sendMessage(from,{text:'❌ 𝗥ᴇᴘʟʏ ᴛᴏ ᴀ 𝗦ᴛᴀᴛᴜs 𝗣ʜᴏᴛᴏ/𝗩ɪᴅᴇᴏ/𝗔ᴜᴅɪᴏ/𝗗ᴏᴄᴜᴍᴇɴᴛ ᴡɪᴛʜ .save'},{quoted:msg});
    try{
      const media=await downloadMedia(conn,{message:status.media},msg);
      if(!media) throw new Error('Status media not found');
      const content={caption:media.media.caption || ''};
      if(media.type==='imageMessage') content.image=media.buffer;
      else if(media.type==='videoMessage') { content.video=media.buffer; content.gifPlayback=!!media.media.gifPlayback; }
      else if(media.type==='audioMessage') { content.audio=media.buffer; content.mimetype=media.media.mimetype || 'audio/mp4'; content.ptt=!!media.media.ptt; }
      else { content.document=media.buffer; content.mimetype=media.media.mimetype || 'application/octet-stream'; content.fileName=media.media.fileName || 'status-media'; }
      // Same destination behavior as .vv2: save the recovered status into the bot's own inbox.
      const target=jidNormalizedUser(conn.user?.id || '');
      if(!target) throw new Error('Bot inbox not found');
      return conn.sendMessage(target,content);
    }catch(e){
      return conn.sendMessage(from,{text:`❌ 𝗦ᴛᴀᴛᴜs 𝗦ᴀᴠᴇ 𝗙ᴀɪʟᴇᴅ: ${e.message}`},{quoted:msg});
    }
  }

  if(command==='vv' || command==='vv2'){
    const source=viewOnceSource(msg);
    if(!source) return conn.sendMessage(from,{text:`❌ Reply to a view-once media with .${command}.`},{quoted:msg});
    try{
      const media=await downloadMedia(conn,{message:source},msg);
      if(!media) return conn.sendMessage(from,{text:'❌ Supported view-once media not found.'},{quoted:msg});
      const caption = String(media.media.caption || '');
      const content={ caption };
      if(media.type==='imageMessage') content.image=media.buffer;
      else if(media.type==='videoMessage') { content.video=media.buffer; content.gifPlayback=!!media.media.gifPlayback; }
      else if(media.type==='audioMessage') { content.audio=media.buffer; content.mimetype=media.media.mimetype || 'audio/mp4'; content.ptt=!!media.media.ptt; }
      else { content.document=media.buffer; content.mimetype=media.media.mimetype || 'application/octet-stream'; content.fileName=media.media.fileName || 'view-once-file'; }
      const target = command==='vv2' ? jidNormalizedUser(conn.user?.id || '') : jidNormalizedUser(from);
      if(!target) throw new Error('Target chat not found');
      await conn.sendMessage(target, content, command==='vv' ? { quoted: msg } : {});
      return;
    }catch(e){
      console.error('[VV] recovery failed:', {
        command,
        chat: from,
        messageId: msg?.key?.id,
        error: e?.stack || e?.message || String(e)
      });
      return conn.sendMessage(from,{text:`❌ View-once recovery failed: ${e.message}`},{quoted:msg});
    }
  }

  const botId=jidNormalizedUser(conn.user?.id || '').split('@')[0];
  const store=userData(session?.userId || botId);
  if(command==='block' || command==='unblock'){
    const target=targetFromReply(msg,args);
    if(!target) return conn.sendMessage(from,{text:`❌ Reply to or mention a user with .${command}.`},{quoted:msg});
    if(target===jidNormalizedUser(conn.user?.id || '')) return conn.sendMessage(from,{text:'❌ You cannot block the bot itself.'},{quoted:msg});
    if(command==='block'){
      try { await conn.updateBlockStatus(target,'block'); } catch(e) { return conn.sendMessage(from,{text:`❌ Block failed: ${e.message}`},{quoted:msg}); }
      if(!store.blocked.includes(target)) store.blocked.push(target); save();
      return conn.sendMessage(from,{text:`╭━━〔 🚫 𝐁ʟᴏᴄᴋᴇᴅ 〕━━⬣\n┃ 👤 @${target.split('@')[0]}\n┃ ✅ 𝐒ᴛᴀᴛᴜs: 𝐁ʟᴏᴄᴋᴇᴅ\n╰━━━━━━━━━━━━⬣`,mentions:[target]},{quoted:msg});
    }
    try { await conn.updateBlockStatus(target,'unblock'); } catch(e) { return conn.sendMessage(from,{text:`❌ Unblock failed: ${e.message}`},{quoted:msg}); }
    store.blocked=store.blocked.filter(x=>x!==target); save();
    return conn.sendMessage(from,{text:`╭━━〔 ✅ 𝐔ɴʙʟᴏᴄᴋᴇᴅ 〕━━⬣\n┃ 👤 @${target.split('@')[0]}\n┃ ✅ 𝐒ᴛᴀᴛᴜs: 𝐔ɴʙʟᴏᴄᴋᴇᴅ\n╰━━━━━━━━━━━━⬣`,mentions:[target]},{quoted:msg});
  }

  if(command==='blocklist'){
    const list=store.blocked;
    const body=list.length ? list.map((j,i)=>`┃ ${i+1}. 🚫 @${j.split('@')[0]}`).join('\n') : '┃ ✨ 𝐍ᴏ 𝐁ʟᴏᴄᴋᴇᴅ 𝐔sᴇʀs';
    return conn.sendMessage(from,{text:`╭━━━〔 🚫 𝐁ʟᴏᴄᴋ 𝐋ɪsᴛ 〕━━━╮\n${body}\n╰━━━━━━━━━━━━━━━━━━━━╯`,mentions:list},{quoted:msg});
  }

  if(command==='pair' || command==='pair2'){
    const number=String(q||args?.[0]||'').replace(/[^0-9]/g,'');
    if(number.length<7) return conn.sendMessage(from,{text:`❌ ᴜsᴀɢᴇ: .${command} 923xxxxxxxxx`},{quoted:msg});
    const create=global.__sigmaCreatePairSession;
    if(typeof create!=='function') return conn.sendMessage(from,{text:'❌ ᴘᴀɪʀɪɴɢ sʏsᴛᴇᴍ ɪs ɴᴏᴛ ʀᴇᴀᴅʏ. Tʀʏ ᴀɢᴀɪɴ.'},{quoted:msg});
    try{
      await create(number, async(code)=>{
        const cleanCode=String(code||'').trim();
        const text=`╭━━〔 ✨ 𝙈𝙍-𝘼𝙎𝘼𝘿-𝙈𝘿 ✨ 〕━━╮
┃ 📱 ɴᴜᴍʙᴇʀ: ${number}
┃ 🔐 ᴄᴏᴅᴇ: ${cleanCode}
┃ 🔗 Cᴏɴɴᴇᴄᴛ ʙᴏᴛ ᴀɴᴅ ᴇɴᴊᴏʏ 🚀
╰━━━━━━━━━━━━━━━━╯`;
        try { await conn.sendMessage(from,{text}); } catch (_) {}
      });
    }catch(e){
      return conn.sendMessage(from,{text:`❌ Pᴀɪʀɪɴɢ ғᴀɪʟᴇᴅ: ${e.message}`},{quoted:msg});
    }
  }}

const REACTIONS={vv:'🥺',vv2:'🥺',save:'🥺',sendkr:'🥺',giveme:'🥺',bhejo:'🥺',sendme:'🥺',block:'🚫',unblock:'✅',blocklist:'📋',pair:'🔗',pair2:'🔗',getpp:'🖼️'};
const OWNER_HANDLERS={};
for(const name of OWNER_COMMANDS){
  OWNER_HANDLERS[name]=(conn,from,msg,args,q,session)=>runOwner(conn,from,msg,args,q,session,name);
  cmd({pattern:name,desc:`Owner command: ${name}.`,category:'owner',react:REACTIONS[name],filename:__filename},async(conn,mek,m,ctx)=>runOwner(conn,m,mek,ctx?.args||[],ctx?.q||'',null,name));
}
module.exports={OWNER_COMMANDS,OWNER_HANDLERS,REACTIONS,OWNER_ONLY};
