// Lerntheken: Stationen lesen/schreiben, Liste und Metadaten.
const path = require('path');
const fs = require('fs');
const router = require('express').Router();

const { pool } = require('../db');
const { serverfehler } = require('../lib/hilfen');
const {
  readStationsDir, replaceJsConstant, extractJSValue, ltMetaCache, getLerntheckenMeta
} = require('../lerntheken-dateien');
const { requireLogin, requireAdmin } = require('../auth');

// Wurzel des Projekts (eine Ebene ueber server/) - dort liegen public/ und .env.
const WURZEL = path.join(__dirname, '..', '..');

// GET /api/stations/:lerntheke – serve station data from JSON files
router.get('/api/stations/:lerntheke', requireLogin, (req, res) => {
  const data = readStationsDir(req.params.lerntheke);
  if (!data) return res.status(404).json({ error: 'Nicht gefunden' });
  res.json(data);
});

// GET /api/stations/:lerntheke/:id – serve single station content
router.get('/api/stations/:lerntheke/:id', requireLogin, (req, res) => {
  const data = readStationsDir(req.params.lerntheke);
  if (!data) return res.status(404).json({ error: 'Nicht gefunden' });
  const st = data.stations.find(s => s.id === Number(req.params.id));
  if (!st) return res.status(404).json({ error: 'Station nicht gefunden' });
  res.json(st);
});

// POST /api/admin/sync-stations/:lerntheke – write JSON files back into HTML
router.post('/api/admin/sync-stations/:lerntheke', requireAdmin, async (req, res) => {
  try {
    const id = req.params.lerntheke;
    const data = readStationsDir(id);
    if (!data) return res.status(404).json({ error: 'Stations-Ordner nicht gefunden' });

    const htmlPath = path.join(WURZEL, 'public', 'lerntheken', `${id}.html`);
    if (!fs.existsSync(htmlPath)) return res.status(404).json({ error: 'HTML-Datei nicht gefunden' });

    // Build dense arrays indexed by station id
    const maxId = data.stations.reduce((m, s) => Math.max(m, s.id), -1);
    const meta    = Array(maxId + 1).fill(null);
    const content = Array(maxId + 1).fill(null);
    data.stations.forEach(s => {
      const { task_html, sol_html, ...m } = s;
      meta[s.id]    = m;
      content[s.id] = { task_html: task_html || '', sol_html: sol_html || '', hilfen: s.hilfen || [] };
    });
    // Keep sparse array (nulls for deleted IDs) so META[id] addressing stays correct
    const metaClean    = meta;
    const contentClean = content;

    // Update GROUPS totals from actual station counts
    const groups = JSON.parse(JSON.stringify(data.groups));
    Object.keys(groups).forEach(g => {
      groups[g].total = data.stations.filter(s => s.group === g).length;
    });

    let html = fs.readFileSync(htmlPath, 'utf8');
    html = replaceJsConstant(html, 'TOTAL',   String(metaClean.length));
    html = replaceJsConstant(html, 'GROUPS',  JSON.stringify(groups));
    html = replaceJsConstant(html, 'META',    JSON.stringify(metaClean));
    html = replaceJsConstant(html, 'CONTENT', '[]');
    if (data.hilfen && data.hilfen.length) {
      html = replaceJsConstant(html, 'HILFEN', JSON.stringify(data.hilfen));
    }

    fs.writeFileSync(htmlPath, html, 'utf8');
    delete ltMetaCache[id]; // invalidate metadata cache

    // ── Orphan cleanup: remove progress for deleted station IDs ──────────────
    const existingIds = new Set(data.stations.map(s => s.id));
    // Read KEY dynamically from the (just-updated) HTML file
    const freshHtml = fs.readFileSync(htmlPath, 'utf8');
    const ltKey = extractJSValue(freshHtml, 'KEY');

    // Get all users who have progress for this lerntheke
    const users = await pool.query(
      `SELECT user_id, value FROM progress WHERE key = $1`, [ltKey]
    );
    let cleaned = 0;
    for (const row of users.rows) {
      try {
        const doneArr = JSON.parse(row.value);
        if (!Array.isArray(doneArr)) continue;
        const filtered = doneArr.filter(stId => existingIds.has(Number(stId)));
        if (filtered.length !== doneArr.length) {
          await pool.query(
            `UPDATE progress SET value=$1, updated_at=NOW() WHERE user_id=$2 AND key=$3`,
            [JSON.stringify(filtered), row.user_id, ltKey]
          );
          cleaned++;
        }
      } catch {}
    }

    // Delete orphaned input entries (format: {ltKey}_i{stationId})
    const inputPattern = `${ltKey}_i%`;
    const inputRows = await pool.query(
      `SELECT user_id, key FROM progress WHERE key LIKE $1`, [inputPattern]
    );
    for (const row of inputRows.rows) {
      const stId = parseInt(row.key.replace(ltKey + '_i', ''), 10);
      if (!isNaN(stId) && !existingIds.has(stId)) {
        await pool.query(`DELETE FROM progress WHERE user_id=$1 AND key=$2`, [row.user_id, row.key]);
      }
    }

    res.json({ ok: true, stations: data.stations.length, progressCleaned: cleaned });
  } catch (e) { serverfehler(req, res, e); }
});

// ── Lerntheken list ───────────────────────────────────────────────────────────
router.get('/api/lerntheken', requireLogin, (req, res) => {
  const dir = path.join(WURZEL, 'public', 'lerntheken');
  try {
    const files = fs.readdirSync(dir)
      .filter(f => f.endsWith('.html'))
      .map(f => ({
        id: f.replace('.html', ''),
        title: f.replace('.html', '').replace(/-/g, ' ').replace(/_/g, ' '),
        url: '/lerntheken/' + f
      }));
    res.json(files);
  } catch { res.json([]); }
});

router.get('/api/lerntheken-meta', requireLogin, (req, res) => {
  try { res.json(getLerntheckenMeta()); }
  catch (e) { serverfehler(req, res, e, 'Fehler beim Lesen der Metadaten'); }
});

module.exports = router;
