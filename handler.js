const fs = require('fs');
const path = require('path');
const FILE = path.join(__dirname, 'data', 'external-plugin-handler.json');
let state = { autoRead: false, alwaysOnline: false };
try { state = { ...state, ...JSON.parse(fs.readFileSync(FILE, 'utf8')) }; } catch (_) {}
function persist() { try { fs.mkdirSync(path.dirname(FILE), {recursive:true}); fs.writeFileSync(FILE, JSON.stringify(state,null,2)); } catch (_) {} }
let onlineTimer = null;
function getAutoRead(){ return !!state.autoRead; }
function setAutoRead(v){ state.autoRead=!!v; persist(); }
function getAlwaysOnline(){ return !!state.alwaysOnline; }
function setAlwaysOnline(v){ state.alwaysOnline=!!v; persist(); }
async function startAlwaysOnline(sock){ if (onlineTimer) clearInterval(onlineTimer); const tick=()=>{ try { if (sock?.sendPresenceUpdate) sock.sendPresenceUpdate('available').catch(()=>{}); } catch(_){} }; tick(); onlineTimer=setInterval(tick, 45000); }
async function stopAlwaysOnline(){ if (onlineTimer) clearInterval(onlineTimer); onlineTimer=null; }
exports.getAutoRead=getAutoRead; exports.setAutoRead=setAutoRead; exports.getAlwaysOnline=getAlwaysOnline; exports.setAlwaysOnline=setAlwaysOnline; exports.startAlwaysOnline=startAlwaysOnline; exports.stopAlwaysOnline=stopAlwaysOnline;
