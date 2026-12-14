// Fortschritt in den Lerntheken speichern/laden (station_events für die Halbjahr-Übersicht).
const router = require('express').Router();

const { pool } = require('../db');
const { requireLogin } = require('../auth');

// ── Progress ──────────────────────────────────────────────────────────────────
router.get('/api/progress', requireLogin, async (req, res) => {
  try {
    const r = await pool.query('SELECT key, value FROM progress WHERE user_id=$1', [req.session.userId]);
    const out = {};
    r.rows.forEach(row => { out[row.key] = row.value; });
    res.json(out);
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

router.post('/api/progress', requireLogin, async (req, res) => {
  try {
    const { key, value } = req.body;
    if (!key) return res.status(400).json({ error: 'key fehlt' });
    const uid = req.session.userId;
    // Nur echte Stations-Done-Sets tracken: Wert ist ein Array, kein _abgabe_- und kein _iN-Key
    // (spiegelt den Filter aus /api/leaderboard).
    const isDoneSet = /^\[/.test(String(value).trim()) && !key.includes('_abgabe_') && !/_i\d+$/.test(key);
    let oldIds = [];
    if (isDoneSet) {
      const prev = await pool.query('SELECT value FROM progress WHERE user_id=$1 AND key=$2', [uid, key]);
      if (prev.rows.length) { try { const a = JSON.parse(prev.rows[0].value); if (Array.isArray(a)) oldIds = a; } catch { /* kein JSON: wie leer */ } }
    }
    await pool.query(`
      INSERT INTO progress (user_id, key, value, updated_at)
      VALUES ($1, $2, $3, NOW())
      ON CONFLICT (user_id, key) DO UPDATE
      SET value=$3, updated_at=NOW()
    `, [uid, key, String(value)]);
    // Neu hinzugekommene Stationen mit Zeitstempel protokollieren (best-effort - darf das
    // Speichern nie blockieren). Halbjahr wird bei der Auswertung aus completed_at abgeleitet.
    if (isDoneSet) {
      try {
        let newIds = [];
        try { const a = JSON.parse(String(value)); if (Array.isArray(a)) newIds = a; } catch { /* kein JSON: wie leer */ }
        const oldSet = new Set(oldIds.map(Number));
        const added = [...new Set(newIds.map(Number))].filter(id => Number.isFinite(id) && !oldSet.has(id));
        for (const sid of added) {
          await pool.query(
            `INSERT INTO station_events (user_id, progress_key, station_id) VALUES ($1,$2,$3)
             ON CONFLICT (user_id, progress_key, station_id) DO NOTHING`,
            [uid, key, sid]
          );
        }
      } catch(e) { /* Logging-Fehler bewusst ignorieren - Fortschritt ist gespeichert */ }
    }
    res.json({ ok: true });
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

module.exports = router;
