// Lerntheken als Dateien: Stationen (public/lerntheken/stations/<id>/*.json) in die Lerntheken-HTML
// schreiben (beim Start und nach Änderungen) und die Metadaten (KEY, GROUPS ...) daraus lesen.
const path = require('path');
const fs = require('fs');

const { pool } = require('./db');

// Wurzel des Projekts (eine Ebene ueber server/) - dort liegen public/ und .env.
const WURZEL = path.join(__dirname, '..');

async function syncAllStations() {
  const dir = path.join(WURZEL, 'public', 'lerntheken', 'stations');
  if (!fs.existsSync(dir)) return;
  for (const lernthekeId of fs.readdirSync(dir)) {
    const data = readStationsDir(lernthekeId);
    if (!data) continue;
    const htmlPath = path.join(WURZEL, 'public', 'lerntheken', `${lernthekeId}.html`);
    if (!fs.existsSync(htmlPath)) continue;
    try {
      const maxId = data.stations.reduce((m, s) => Math.max(m, s.id), -1);
      const meta    = Array(maxId + 1).fill(null);
      const content = Array(maxId + 1).fill(null);
      data.stations.forEach(s => {
        const { task_html, sol_html, ...m } = s;
        meta[s.id]    = m;
        content[s.id] = { task_html: task_html || '', sol_html: sol_html || '', hilfen: s.hilfen || [] };
      });
      const groups = JSON.parse(JSON.stringify(data.groups));
      Object.keys(groups).forEach(g => {
        groups[g].total = data.stations.filter(s => s.group === g).length;
      });
      let html = fs.readFileSync(htmlPath, 'utf8');
      html = replaceJsConstant(html, 'TOTAL',   String(meta.length));
      html = replaceJsConstant(html, 'GROUPS',  JSON.stringify(groups));
      html = replaceJsConstant(html, 'META',    JSON.stringify(meta));
      html = replaceJsConstant(html, 'CONTENT', '[]');
      if (data.hilfen && data.hilfen.length)
        html = replaceJsConstant(html, 'HILFEN', JSON.stringify(data.hilfen));
      fs.writeFileSync(htmlPath, html, 'utf8');

      // Orphan cleanup
      const ltKey = extractJSValue(html, 'KEY');
      if (ltKey) {
        const existingIds = new Set(data.stations.map(s => s.id));
        const users = await pool.query(`SELECT user_id, value FROM progress WHERE key=$1`, [ltKey]);
        for (const row of users.rows) {
          try {
            const arr = JSON.parse(row.value);
            if (!Array.isArray(arr)) continue;
            const filtered = arr.filter(id => existingIds.has(Number(id)));
            if (filtered.length !== arr.length)
              await pool.query(`UPDATE progress SET value=$1, updated_at=NOW() WHERE user_id=$2 AND key=$3`,
                [JSON.stringify(filtered), row.user_id, ltKey]);
          } catch { /* Fortschritt ist kein gültiges JSON - so lassen */ }
        }
        const inputs = await pool.query(`SELECT user_id, key FROM progress WHERE key LIKE 'lerntheke_inputs_%'`);
        for (const row of inputs.rows) {
          const stId = parseInt(row.key.replace('lerntheke_inputs_', ''), 10);
          if (!isNaN(stId) && !existingIds.has(stId))
            await pool.query(`DELETE FROM progress WHERE user_id=$1 AND key=$2`, [row.user_id, row.key]);
        }
      }
      delete ltMetaCache[lernthekeId];
      console.log(`✓ Sync: ${lernthekeId} (${data.stations.length} Stationen)`);
    } catch(e) { console.warn(`⚠ Sync fehlgeschlagen für ${lernthekeId}: ${e.message}`); }
  }
}

// ── Stations (JSON-file-based) ────────────────────────────────────────────────
const STATIONS_DIR = path.join(WURZEL, 'public', 'lerntheken', 'stations');

function parseJSONFile(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
  } catch(e) {
    console.warn(`⚠ JSON-Fehler in ${filePath}: ${e.message}`);
    return null;
  }
}

function readStationsDir(lernthekeId) {
  const dir = path.join(STATIONS_DIR, lernthekeId);
  if (!fs.existsSync(dir)) return null;
  const config = parseJSONFile(path.join(dir, '_config.json'));
  if (!config) return null;
  const stations = fs.readdirSync(dir)
    .filter(f => f.endsWith('.json') && f !== '_config.json')
    .map(f => parseJSONFile(path.join(dir, f)))
    .filter(s => s && typeof s.id === 'number')
    .sort((a, b) => a.id - b.id);
  return { ...config, stations };
}

function replaceJsConstant(html, varName, newValue) {
  // Support const, let, and var declarations
  let marker = '', idx = -1;
  for (const kw of ['const', 'let', 'var']) {
    const m = `${kw} ${varName}=`;
    const i = html.indexOf(m);
    if (i !== -1 && (idx === -1 || i < idx)) { idx = i; marker = m; }
  }
  if (idx === -1) return html;
  const after = html.slice(idx + marker.length);
  const opener = after[0];
  if (opener !== '[' && opener !== '{') {
    // number / bool – replace until ;
    const end = after.search(/[;\s]/);
    return html.slice(0, idx + marker.length) + newValue + after.slice(end);
  }
  const closer = opener === '[' ? ']' : '}';
  let depth = 0, inStr = false, strChar = '', esc = false, end = 0;
  for (let i = 0; i < after.length; i++) {
    const c = after[i];
    if (esc) { esc = false; continue; }
    if (inStr) { if (c === '\\') { esc = true; continue; } if (c === strChar) inStr = false; }
    else { if (c === '"' || c === "'") { inStr = true; strChar = c; } else if (c === opener) depth++; else if (c === closer) { depth--; if (depth === 0) { end = i; break; } } }
  }
  return html.slice(0, idx + marker.length) + newValue + after.slice(end + 1);
}

// ── Lerntheken metadata (KEY, GROUPS, station→group map, totals) ──────────────
function extractJSValue(html, varName) {
  // Support const, let, and var declarations
  let idx = -1;
  let marker = '';
  for (const kw of ['const', 'let', 'var']) {
    const m = `${kw} ${varName}=`;
    const i = html.indexOf(m);
    if (i !== -1 && (idx === -1 || i < idx)) { idx = i; marker = m; }
  }
  if (idx === -1) return null;
  const start = idx + marker.length;
  const opener = html[start];

  // Quoted string
  if (opener === '"' || opener === "'") {
    let i = start + 1;
    while (i < html.length && html[i] !== opener) {
      if (html[i] === '\\') i++;
      i++;
    }
    return html.slice(start + 1, i);
  }

  // Array or object – bracket matching
  if (opener === '[' || opener === '{') {
    const closer = opener === '[' ? ']' : '}';
    let depth = 0, inStr = false, strChar = '', escaped = false, end = start;
    for (let i = start; i < html.length; i++) {
      const c = html[i];
      if (escaped) { escaped = false; continue; }
      if (inStr) {
        if (c === '\\') { escaped = true; continue; }
        if (c === strChar) inStr = false;
      } else {
        if (c === '"' || c === "'") { inStr = true; strChar = c; }
        else if (c === opener) depth++;
        else if (c === closer) { depth--; if (depth === 0) { end = i; break; } }
      }
    }
    try { return JSON.parse(html.slice(start, end + 1)); } catch { return null; }
  }

  // Number / boolean – read until ; or whitespace
  let end = start;
  while (end < html.length && !/[;\s]/.test(html[end])) end++;
  const raw = html.slice(start, end);
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  const n = Number(raw);
  return isNaN(n) ? null : n;
}

const ltMetaCache = {}; // cleared on server restart

function getLerntheckenMeta() {
  const dir = path.join(WURZEL, 'public', 'lerntheken');
  const files = fs.readdirSync(dir).filter(f => f.endsWith('.html'));
  return files.map(f => {
    const id = f.replace('.html', '');
    if (ltMetaCache[id]) return ltMetaCache[id];
    try {
      const html = fs.readFileSync(path.join(dir, f), 'utf8');
      const key       = extractJSValue(html, 'KEY');
      const abgabeKey = extractJSValue(html, 'ABGABE_KEY');
      const total     = extractJSValue(html, 'TOTAL');
      const groups    = extractJSValue(html, 'GROUPS');
      const meta      = extractJSValue(html, 'META');
      // strip task/sol HTML from meta to keep response small (filter nulls from deleted stations)
      const stations  = (meta || []).filter(Boolean).map(s => ({ id: s.id, group: s.group, title: s.title, mandatory: s.mandatory || false }));
      const rawTitle  = (html.match(/<title>([^<]+)<\/title>/) || [])[1] || id;
      const title     = rawTitle.replace(/\s*·.*$/, '').trim(); // strip " · Jahrgangsstufe X"
      const result = { id, title, url: `/lerntheken/${f}`, key, abgabeKey, total, groups, stations };
      ltMetaCache[id] = result;
      return result;
    } catch { return null; }
  }).filter(Boolean);
}

module.exports = {
  syncAllStations, readStationsDir, replaceJsConstant, extractJSValue, ltMetaCache,
  getLerntheckenMeta,
};
