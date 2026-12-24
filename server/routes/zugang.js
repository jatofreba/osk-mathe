// Freigabe von Lerntheken, aktive Lerntheke, Kursung (E/G), Schüler:in passiv/aktiv.
const router = require('express').Router();

const { pool } = require('../db');
const { serverfehler } = require('../lib/hilfen');
const { requireLogin, requireAdmin, istSchuelerImTandem } = require('../auth');

// ── Lerntheke Access (Admin) ───────────────────────────────────────────────────
router.post('/api/admin/access', requireAdmin, async (req, res) => {
  try {
    const { userId, lerntheke, gesperrt } = req.body;
    if (!Number.isInteger(Number(userId)) || typeof lerntheke !== 'string' || !lerntheke || typeof gesperrt !== 'boolean')
      return res.status(400).json({ error: 'userId, lerntheke und gesperrt nötig' });
    if (!await istSchuelerImTandem(req, userId)) return res.status(404).json({ error: 'Nicht gefunden' });
    await pool.query(`
      INSERT INTO lerntheke_access (user_id, lerntheke, gesperrt, updated_at)
      VALUES ($1, $2, $3, NOW())
      ON CONFLICT (user_id, lerntheke) DO UPDATE SET gesperrt=$3, updated_at=NOW()
    `, [userId, lerntheke, gesperrt]);
    res.json({ ok: true });
  } catch (e) { serverfehler(req, res, e); }
});

// Eine Lerntheke für mehrere auf einmal freischalten/sperren (Fenster "🔓 Freischalten"). Ein Befehl
// für alle: gehört auch nur eine Person nicht ins Tandem, wird nichts geändert.
router.post('/api/admin/access/mehrere', requireAdmin, async (req, res) => {
  try {
    const { lerntheke, freischalten = [], sperren = [] } = req.body;
    const ids = liste => Array.isArray(liste) && liste.every(Number.isInteger);
    if (typeof lerntheke !== 'string' || !lerntheke || !ids(freischalten) || !ids(sperren))
      return res.status(400).json({ error: 'lerntheke, freischalten und sperren nötig' });
    const alle = [...new Set([...freischalten, ...sperren])];
    if (!alle.length || alle.length !== freischalten.length + sperren.length)
      return res.status(400).json({ error: 'Jede Person genau einmal: freischalten oder sperren' });
    const da = await pool.query(`SELECT id FROM users WHERE id = ANY($1::int[]) AND klasse=$2 AND role='student'`,
      [alle, req.session.klasse]);
    if (da.rows.length !== alle.length)
      return res.status(404).json({ error: 'Nicht alle gefunden – bitte neu laden. Es wurde nichts geändert.' });
    await pool.query(`
      INSERT INTO lerntheke_access (user_id, lerntheke, gesperrt, updated_at)
      SELECT id, $2, id = ANY($3::int[]), NOW() FROM unnest($1::int[]) AS id
      ON CONFLICT (user_id, lerntheke) DO UPDATE SET gesperrt=EXCLUDED.gesperrt, updated_at=NOW()
    `, [alle, lerntheke, sperren]);
    res.json({ ok: true });
  } catch (e) { serverfehler(req, res, e); }
});

// ── Active Lerntheke (Student) ─────────────────────────────────────────────────
router.get('/api/active-lerntheke', requireLogin, async (req, res) => {
  try {
    const r = await pool.query('SELECT lerntheke FROM active_lerntheke WHERE user_id=$1', [req.session.userId]);
    res.json({ lerntheke: r.rows[0]?.lerntheke || null });
  } catch (e) { serverfehler(req, res, e); }
});

router.post('/api/active-lerntheke', requireLogin, async (req, res) => {
  try {
    const { lerntheke } = req.body;
    if (typeof lerntheke !== 'string' || !lerntheke) return res.status(400).json({ error: 'lerntheke nötig' });
    await pool.query(`
      INSERT INTO active_lerntheke (user_id, lerntheke, updated_at)
      VALUES ($1, $2, NOW())
      ON CONFLICT (user_id) DO UPDATE SET lerntheke=$2, updated_at=NOW()
    `, [req.session.userId, lerntheke]);
    res.json({ ok: true });
  } catch (e) { serverfehler(req, res, e); }
});

// ── Access check für Student ───────────────────────────────────────────────────
router.get('/api/access', requireLogin, async (req, res) => {
  try {
    const [accRes, userRes] = await Promise.all([
      pool.query('SELECT lerntheke, gesperrt, kurs FROM lerntheke_access WHERE user_id=$1', [req.session.userId]),
      pool.query('SELECT kurs FROM users WHERE id=$1', [req.session.userId]),
    ]);
    const globalKurs = userRes.rows[0]?.kurs || 'E';
    const out = { _kursDefault: globalKurs };
    accRes.rows.forEach(row => {
      out[row.lerntheke] = row.gesperrt;
      if (row.kurs) out['_kurs_' + row.lerntheke] = row.kurs;
    });
    res.json(out);
  } catch (e) { serverfehler(req, res, e); }
});

// ── Admin: Kurs setzen (global/pro Fach oder pro Lerntheke) ────────────────────
router.post('/api/admin/set-kurs', requireAdmin, async (req, res) => {
  try {
    const { userId, kurs, lerntheke, subjectId } = req.body;
    if (!['E','G'].includes(kurs)) return res.status(400).json({ error: 'Ungültig' });
    const u = await pool.query('SELECT id FROM users WHERE id=$1 AND klasse=$2 AND role=$3', [userId, req.session.klasse, 'student']);
    if (!u.rows.length) return res.status(403).json({ error: 'Nicht gefunden' });
    if (lerntheke) {
      await pool.query(`
        INSERT INTO lerntheke_access (user_id, lerntheke, gesperrt, kurs)
        VALUES ($1, $2, false, $3)
        ON CONFLICT (user_id, lerntheke) DO UPDATE SET kurs=$3, updated_at=NOW()
      `, [userId, lerntheke, kurs]);
    } else {
      const subjRes = subjectId
        ? await pool.query('SELECT id, key FROM subjects WHERE id=$1', [subjectId])
        : await pool.query(`SELECT id, key FROM subjects WHERE key='mathe'`);
      const subj = subjRes.rows[0];
      if (!subj) return res.status(400).json({ error: 'Unbekanntes Fach' });
      await pool.query(`
        INSERT INTO user_subject_kurs (user_id, subject_id, kurs)
        VALUES ($1, $2, $3)
        ON CONFLICT (user_id, subject_id) DO UPDATE SET kurs=$3, updated_at=NOW()
      `, [userId, subj.id, kurs]);
      if (subj.key === 'mathe') {
        // users.kurs bleibt gespiegelt - bestehende Mathe-Lerntheken-Logik (Aufbau-Filter etc.)
        // liest ausschließlich von dort und muss dafür nicht umgebaut werden.
        await pool.query('UPDATE users SET kurs=$1 WHERE id=$2', [kurs, userId]);
      }
    }
    res.json({ ok: true });
  } catch (e) { serverfehler(req, res, e); }
});

// ── Admin: Schüler:in passiv/aktiv setzen (verschwindet aus Übersichten/Ranglisten/
// Klassenkameraden, bleibt aber in der Klassen-Übersicht sichtbar und reaktivierbar) ──
router.post('/api/admin/set-aktiv', requireAdmin, async (req, res) => {
  try {
    const { userId, aktiv } = req.body;
    if (typeof aktiv !== 'boolean') return res.status(400).json({ error: 'Ungültig' });
    const u = await pool.query('SELECT id FROM users WHERE id=$1 AND klasse=$2 AND role=$3', [userId, req.session.klasse, 'student']);
    if (!u.rows.length) return res.status(403).json({ error: 'Nicht gefunden' });
    // passiv_seit merkt sich den Zeitpunkt: beim Passiv-Setzen wird er gesetzt (ein bereits
    // vorhandener Stempel bleibt stehen), beim Reaktivieren wieder geleert.
    await pool.query(
      `UPDATE users SET aktiv=$1, passiv_seit = CASE WHEN $1 THEN NULL ELSE COALESCE(passiv_seit, NOW()) END
       WHERE id=$2`,
      [aktiv, userId]
    );
    res.json({ ok: true });
  } catch (e) { serverfehler(req, res, e); }
});

module.exports = router;
