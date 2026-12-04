const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', 'data', 'external-plugin-db');
function fileFor(key) {
  const safe = String(key || 'default').replace(/[^a-zA-Z0-9_.-]/g, '_');
  fs.mkdirSync(ROOT, { recursive: true });
  return path.join(ROOT, safe.endsWith('.json') ? safe : safe + '.json');
}
function clone(v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); }
function getDb(key, fallback = {}) {
  const file = fileFor(key);
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (_) { return clone(fallback); }
}
function saveDb(key, value) {
  const file = fileFor(key); const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2)); fs.renameSync(tmp, file); return true;
}
exports.getDb = getDb;
exports.saveDb = saveDb;
