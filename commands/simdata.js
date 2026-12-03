const axios = require('axios');
const { cmd } = require('../inconnuboy');

const SIMDATA_COMMANDS = ['simdata'];
const SIMDATA_API = 'https://sim-db.elevatex.workers.dev/pak-data';
const BRANDING_RE = /\b(?:elevatex?|xyz|zaid|hacker)\b/gi;
const BRANDING_FIELD_RE = /(?:developer|telegram|credit|source|owner)/i;

function cleanApiData(value) {
  if (typeof value === 'string') {
    if (/(?:by\s+zaid|@?zaidxhacker)/i.test(value)) return undefined;
    const cleaned = value.replace(BRANDING_RE, '').replace(/\s{2,}/g, ' ').trim();
    return cleaned || undefined;
  }
  if (Array.isArray(value)) {
    const cleaned = value.map(cleanApiData).filter((item) => item !== undefined);
    return cleaned.length ? cleaned : undefined;
  }
  if (value && typeof value === 'object') {
    const cleaned = {};
    for (const [key, item] of Object.entries(value)) {
      if (BRANDING_FIELD_RE.test(key) || BRANDING_RE.test(key)) {
        BRANDING_RE.lastIndex = 0;
        continue;
      }
      BRANDING_RE.lastIndex = 0;
      const next = cleanApiData(item);
      if (next !== undefined) cleaned[key] = next;
    }
    return Object.keys(cleaned).length ? cleaned : undefined;
  }
  return value;
}

function formatValue(value, depth = 0) {
  if (value === null || value === undefined) return 'N/A';
  if (typeof value !== 'object') return String(value);
  if (depth > 2) return JSON.stringify(value);
  return Object.entries(value)
    .map(([key, item]) => `┃ 🔹 *${String(key).replace(/[_-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())}:* ${formatValue(item, depth + 1)}`)
    .join('\n');
}

async function simdata(conn, from, msg, args) {
  const reply = (text) => conn.sendMessage(from, { text }, { quoted: msg });
  const rawNumber = String(args?.[0] || '').trim();
  const number = rawNumber.replace(/[^0-9]/g, '');

  if (!number) {
    return reply('❌ Usage: .simdata 03XXXXXXXXX\nExample: .simdata 03001234567');
  }
  if (!/^\d{7,15}$/.test(number)) {
    return reply('❌ Valid mobile number do.\nExample: .simdata 03001234567');
  }

  try {
    const response = await axios.get(SIMDATA_API, {
      params: { num: number },
      timeout: 15000,
      headers: { Accept: 'application/json', 'User-Agent': 'MR-ASAD-MD/2.0' }
    });
    const data = cleanApiData(response?.data);
    const hasData = data && typeof data === 'object' ? Object.keys(data).length > 0 : Boolean(String(data ?? '').trim());
    if (!hasData) return reply(`❌ *SIM DATA NOT FOUND*\n\n📱 *Number:* ${number}`);
    const body = typeof data === 'object' ? formatValue(data) : `┃ 🔹 *Details:* ${String(data)}`;
    return reply(`╭━━━〔 📱 *SIM DATA* 〕━━━╮\n┃ 🔢 *Number:* ${number}\n╰━━━━━━━━━━━━━━━━━━━━╯\n\n${body}\n\n_✨ Data lookup complete_`);
  } catch (error) {
    const status = error?.response?.status;
    return reply(`❌ SIM data fetch nahi ho saka${status ? ` (HTTP ${status})` : ''}. Thori dair baad dobara try karein.`);
  }
}

cmd({ pattern: 'simdata', desc: 'Fetch Pakistani SIM data by mobile number.', category: 'tech services', react: '📱', filename: __filename },
  async (conn, mek, m, ctx) => simdata(conn, m, mek, ctx?.args || []));

const SIMDATA_HANDLERS = { simdata };
const REACTIONS = { simdata: '📱' };

module.exports = { SIMDATA_COMMANDS, SIMDATA_HANDLERS, REACTIONS };
