// Korrektur: Lernbegleitung bewertet Abgaben in den Lerntheken.
const router = require('express').Router();

const { pool } = require('../db');
const { serverfehler } = require('../lib/hilfen');
const { requireLogin, requireAdmin, istSchuelerImTandem } = require('../auth');

// ── Korrektur (Admin bewertet Abgaben) ───────────────────────────────────────

// Admin: get all korrektur status for a student (optionally scoped by lerntheke)
router.get('/api/admin/korrektur/:userId', requireAdmin, async (req, res) => {
  try {
    if (!await istSchuelerImTandem(req, req.params.userId)) return res.status(404).json({ error: 'Nicht gefunden' });
    const lerntheke = req.query.lerntheke || '';
    const r = lerntheke
      ? await pool.query(
          'SELECT gruppe, status, notiz, updated_at FROM korrektur WHERE user_id=$1 AND lerntheke=$2',
          [req.params.userId, lerntheke])
      : await pool.query(
          'SELECT gruppe, status, notiz, updated_at FROM korrektur WHERE user_id=$1',
          [req.params.userId]);
    const out = {};
    r.rows.forEach(row => { out[row.gruppe] = { status: row.status, notiz: row.notiz, updated_at: row.updated_at }; });
    res.json(out);
  } catch (e) { serverfehler(req, res, e); }
});

// Admin: set korrektur status
router.post('/api/admin/korrektur', requireAdmin, async (req, res) => {
  try {
    const { userId, gruppe, status, notiz, lerntheke } = req.body;
    if (!userId || !gruppe || !status) return res.status(400).json({ error: 'Fehlende Angaben' });
    if (!['ausstehend','bestanden','nicht_bestanden'].includes(status))
      return res.status(400).json({ error: 'Ungültiger Status' });
    if (!await istSchuelerImTandem(req, userId)) return res.status(404).json({ error: 'Nicht gefunden' });
    const lt = lerntheke || '';
    await pool.query(`
      INSERT INTO korrektur (user_id, gruppe, lerntheke, status, notiz, admin_id, updated_at)
      VALUES ($1, $2, $3, $4, $5, $6, NOW())
      ON CONFLICT (user_id, lerntheke, gruppe) DO UPDATE
      SET status=$4, notiz=$5, admin_id=$6, updated_at=NOW()
    `, [userId, gruppe, lt, status, notiz||'', req.session.userId]);
    res.json({ ok: true });
  } catch (e) { serverfehler(req, res, e); }
});

// Student: get own korrektur status (optionally scoped by lerntheke)
router.get('/api/korrektur', requireLogin, async (req, res) => {
  try {
    const lerntheke = req.query.lerntheke || '';
    const r = lerntheke
      ? await pool.query(
          'SELECT gruppe, status, notiz, lerntheke FROM korrektur WHERE user_id=$1 AND lerntheke=$2',
          [req.session.userId, lerntheke])
      : await pool.query(
          'SELECT gruppe, status, notiz, lerntheke FROM korrektur WHERE user_id=$1',
          [req.session.userId]);
    const out = {};
    r.rows.forEach(row => { out[row.gruppe] = { status: row.status, notiz: row.notiz, lerntheke: row.lerntheke }; });
    res.json(out);
  } catch (e) { serverfehler(req, res, e); }
});

// Student: erneut abgeben (setzt Korrekturstatus auf ausstehend)
router.post('/api/korrektur/reset', requireLogin, async (req, res) => {
  try {
    const { gruppe, lerntheke } = req.body;
    if (!gruppe) return res.status(400).json({ error: 'Fehlende Gruppe' });
    const lt = lerntheke || '';
    await pool.query(`
      INSERT INTO korrektur (user_id, gruppe, lerntheke, status, notiz, updated_at)
      VALUES ($1, $2, $3, 'ausstehend', '', NOW())
      ON CONFLICT (user_id, lerntheke, gruppe) DO UPDATE
      SET status='ausstehend', notiz='', updated_at=NOW()
    `, [req.session.userId, gruppe, lt]);
    res.json({ ok: true });
  } catch (e) { serverfehler(req, res, e); }
});

module.exports = router;
