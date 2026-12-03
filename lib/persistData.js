const path = require('path');
const fs = require('fs-extra');
const DATA_DIR = path.resolve(process.env.SIGMA_PERSIST_DIR || ((process.env.P_SERVER_UUID || process.env.P_SERVER_ID) ? '/home/container/data' : path.join(__dirname, '..', 'data')));
fs.ensureDirSync(DATA_DIR);
// One-time migration: seed the persistent volume with existing bundled JSON data,
// but never overwrite settings already stored on the volume.
const legacyDir = path.resolve(__dirname, '..', 'data');
if (legacyDir !== DATA_DIR && fs.existsSync(legacyDir)) {
  for (const name of fs.readdirSync(legacyDir)) {
    if (!name.endsWith('.json')) continue;
    const src = path.join(legacyDir, name);
    const dest = path.join(DATA_DIR, name);
    try { if (fs.statSync(src).isFile() && !fs.existsSync(dest)) fs.copyFileSync(src, dest); } catch (_) {}
  }
}
module.exports = { DATA_DIR, dataPath: (...parts) => path.join(DATA_DIR, ...parts) };
