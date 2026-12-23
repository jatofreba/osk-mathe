// Anmelden, Abmelden, wer bin ich (/api/me), Passwort ändern.
const bcrypt = require('bcrypt');
const router = require('express').Router();

const { pool } = require('../db');
const { fehlerLog, serverfehler } = require('../lib/hilfen');
const { requireLogin, requireSuperAdmin, OEFFENTLICHE_PASSWOERTER } = require('../auth');

// ── Auth ──────────────────────────────────────────────────────────────────────
router.post('/api/login', async (req, res) => {
  try {
    const { username, password } = req.body;
    const r = await pool.query('SELECT * FROM users WHERE username=$1', [(username||'').trim().toLowerCase()]);
    const user = r.rows[0];
    if (!user || !await bcrypt.compare(password||'', user.password_hash))
      return res.status(401).json({ error: 'Benutzername oder Passwort falsch' });
    Object.assign(req.session, {
      userId: user.id, username: user.username,
      klasse: user.klasse, role: user.role
    });
    res.json({ ok: true, userId: user.id, username: user.username, klasse: user.klasse, role: user.role, mustChangePassword: user.must_change_password, defaultSubjectId: user.default_subject_id, superAdmin: !!user.super_admin });
  } catch (e) { serverfehler(req, res, e); }
});

router.post('/api/logout', (req, res) => {
  req.session.destroy(() => res.json({ ok: true }));
});

router.get('/api/me', async (req, res) => {
  if (!req.session.userId) return res.json({ loggedIn: false });
  // mustChangePassword auch hier (nicht nur beim Anmelden): sonst war der Zwangswechsel nach dem
  // Neuladen der Seite verschwunden.
  const kr = await pool.query('SELECT kurs, default_subject_id AS "defaultSubjectId", super_admin AS "superAdmin", must_change_password AS "mustChangePassword" FROM users WHERE id=$1', [req.session.userId])
    .catch(e => { fehlerLog(req, e); return null; });
  // Konto gelöscht (nicht: Datenbank gerade nicht erreichbar) - dann ist auch die Sitzung vorbei.
  if (kr && !kr.rows.length) return req.session.destroy(() => res.json({ loggedIn: false }));
  const konto = kr ? kr.rows[0] : {};
  // Kursung je Fach - seit dem Fächer-System hat jede Person pro Fach einen eigenen
  // E/G-Wert. users.kurs bleibt der gespiegelte MATHE-Wert (davon lebt die
  // Lerntheken-Logik) und wird weiterhin als `kurs` mitgeliefert.
  const skr = await pool.query(`
    SELECT s.key, usk.kurs FROM user_subject_kurs usk JOIN subjects s ON s.id = usk.subject_id
    WHERE usk.user_id = $1
  `, [req.session.userId]).catch(() => ({ rows: [] }));
  const subjectKurs = {};
  skr.rows.forEach(r => { subjectKurs[r.key] = r.kurs; });
  res.json({
    loggedIn: true, userId: req.session.userId,
    username: req.session.username, klasse: req.session.klasse, role: req.session.role,
    kurs: konto.kurs || 'E',
    subjectKurs,
    defaultSubjectId: konto.defaultSubjectId ?? null,
    superAdmin: !!konto.superAdmin,
    mustChangePassword: !!konto.mustChangePassword
  });
});

// Admin wählt ihr/sein "Standard-Fach" - steht danach in Übersichten (Halbjahr-Übersicht etc.) zuerst.
// Nur Super-Admins wählen ihr Fach selbst; bei normalen Admins legt es ein Super-Admin fest.
router.post('/api/set-default-subject', requireSuperAdmin, async (req, res) => {
  try {
    const { subjectId } = req.body;
    if (subjectId != null) {
      const check = await pool.query('SELECT id FROM subjects WHERE id=$1', [subjectId]);
      if (!check.rows.length) return res.status(400).json({ error: 'Ungültiges Fach' });
    }
    await pool.query('UPDATE users SET default_subject_id=$1 WHERE id=$2', [subjectId ?? null, req.session.userId]);
    res.json({ ok: true });
  } catch (e) { serverfehler(req, res, e); }
});

router.post('/api/change-password', requireLogin, async (req, res) => {
  try {
    const { oldPassword, newPassword } = req.body;
    if (!newPassword || newPassword.length < 6)
      return res.status(400).json({ error: 'Passwort mind. 6 Zeichen' });
    if (OEFFENTLICHE_PASSWOERTER.includes(newPassword))
      return res.status(400).json({ error: 'Dieses Passwort ist öffentlich bekannt – bitte ein anderes wählen.' });
    const r = await pool.query('SELECT * FROM users WHERE id=$1', [req.session.userId]);
    const user = r.rows[0];
    if (!await bcrypt.compare(oldPassword||'', user.password_hash))
      return res.status(401).json({ error: 'Altes Passwort falsch' });
    if (newPassword === oldPassword)
      return res.status(400).json({ error: 'Bitte ein neues Passwort wählen – nicht das bisherige.' });
    await pool.query('UPDATE users SET password_hash=$1, must_change_password=FALSE WHERE id=$2',
      [await bcrypt.hash(newPassword, 10), req.session.userId]);
    res.json({ ok: true });
  } catch (e) { serverfehler(req, res, e); }
});

module.exports = router;
