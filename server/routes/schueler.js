// Schüler:innen und Lernbegleitungen verwalten (Lerntheken-Übersicht, Konten, Tandem).
const bcrypt = require('bcrypt');
const router = require('express').Router();

const { pool, verbindung } = require('../db');
const { requireAdmin, requireSuperAdmin, isSuperAdmin } = require('../auth');
const { safeJSON, serverfehler } = require('../lib/hilfen');
const { buchungenLoesen } = require('../lib/buchungen');

// ── Admin: students ───────────────────────────────────────────────────────────
router.get('/api/admin/students', requireAdmin, async (req, res) => {
  try {
    const r = await pool.query(`
      SELECT
        u.id, u.username, u.klasse, u.created_at, u.kurs, u.aktiv,
        (SELECT json_object_agg(key, value)
         FROM progress WHERE user_id=u.id) AS all_progress,
        (SELECT json_build_object('key', key, 'updated_at', updated_at)
         FROM progress WHERE user_id=u.id
           AND key NOT SIMILAR TO '%[_]i[0-9]+'
           AND key NOT LIKE '%_abgabe_%'
         ORDER BY updated_at DESC LIMIT 1) AS last_active_info,
        (SELECT json_agg(json_build_object('gruppe',gruppe,'status',status,'notiz',notiz,'lerntheke',lerntheke))
         FROM korrektur WHERE user_id=u.id) AS korrektur,
        (SELECT json_agg(json_build_object('id',l.id,'typ',l.typ,'lerntheke',l.lerntheke,'datum',l.datum,
                                           'status',l.status,'pokale',l.pokale,'thema',l.thema,
                                           'anfrage',l.anfrage,'fach',sj.key))
         FROM lzk l LEFT JOIN subjects sj ON sj.id = l.subject_id WHERE l.user_id=u.id) AS lzk,
        (SELECT json_agg(json_build_object('lerntheke',lerntheke,'gesperrt',gesperrt,'kurs',kurs))
         FROM lerntheke_access WHERE user_id=u.id) AS access,
        (SELECT lerntheke FROM active_lerntheke WHERE user_id=u.id) AS active_lerntheke,
        (SELECT json_object_agg(s.key, usk.kurs)
         FROM user_subject_kurs usk JOIN subjects s ON s.id=usk.subject_id
         WHERE usk.user_id=u.id) AS subject_kurs
      FROM users u
      WHERE u.role='student' AND u.klasse=$1
      ORDER BY u.username
    `, [req.session.klasse]);
    res.json(r.rows.map(row => ({
      ...row,
      all_progress: safeJSON(row.all_progress)
    })));
  } catch (e) { serverfehler(req, res, e); }
});

router.get('/api/admin/stats', requireAdmin, async (req, res) => {
  try {
    const k = req.session.klasse;
    const total  = (await pool.query('SELECT COUNT(*) n FROM users WHERE role=$1 AND klasse=$2', ['student', k])).rows[0].n;
    const active = (await pool.query(`
      SELECT COUNT(DISTINCT u.id) n FROM users u
      JOIN progress p ON p.user_id=u.id
      WHERE u.role='student' AND u.klasse=$1
        AND p.updated_at > NOW() - INTERVAL '7 days'
    `, [k])).rows[0].n;
    res.json({ klasse: k, total: parseInt(total), active: parseInt(active) });
  } catch (e) { serverfehler(req, res, e); }
});

router.post('/api/admin/create-student', requireAdmin, async (req, res) => {
  try {
    const { username, password } = req.body;
    if (!username || !password) return res.status(400).json({ error: 'Fehlende Angaben' });
    if (password.length < 4) return res.status(400).json({ error: 'Passwort mind. 4 Zeichen' });
    await pool.query(
      'INSERT INTO users (username,password_hash,klasse,role) VALUES ($1,$2,$3,$4)',
      [username.trim().toLowerCase(), await bcrypt.hash(password, 10), req.session.klasse, 'student']
    );
    res.json({ ok: true });
  } catch(e) {
    if (e.code === '23505') return res.status(409).json({ error: 'Benutzername bereits vergeben' });
    serverfehler(req, res, e);
  }
});

// Admin legt Mit-Admin für das eigene Tandem an - muss beim ersten Login das (vom anlegenden
// Admin vergebene, temporäre) Passwort selbst ändern, analog zu den initial geseedeten Accounts.
router.post('/api/admin/create-admin', requireSuperAdmin, async (req, res) => {
  try {
    const { username, password } = req.body;
    if (!username || !password) return res.status(400).json({ error: 'Fehlende Angaben' });
    if (password.length < 4) return res.status(400).json({ error: 'Passwort mind. 4 Zeichen' });
    await pool.query(
      'INSERT INTO users (username,password_hash,klasse,role,must_change_password) VALUES ($1,$2,$3,$4,$5)',
      [username.trim().toLowerCase(), await bcrypt.hash(password, 10), req.session.klasse, 'admin', true]
    );
    res.json({ ok: true });
  } catch(e) {
    if (e.code === '23505') return res.status(409).json({ error: 'Benutzername bereits vergeben' });
    serverfehler(req, res, e);
  }
});

router.post('/api/admin/bulk-create', requireAdmin, async (req, res) => {
  try {
    const { students } = req.body;
    if (!Array.isArray(students)) return res.status(400).json({ error: 'Array erforderlich' });
    let created = 0, skipped = 0;
    for (const s of students) {
      if (!s.username || !s.password) { skipped++; continue; }
      try {
        await pool.query(
          'INSERT INTO users (username,password_hash,klasse,role) VALUES ($1,$2,$3,$4)',
          [s.username.trim().toLowerCase(), await bcrypt.hash(s.password, 10), req.session.klasse, 'student']
        );
        created++;
      } catch { skipped++; }
    }
    res.json({ ok: true, created, skipped });
  } catch (e) { serverfehler(req, res, e); }
});

router.post('/api/admin/reset-password', requireAdmin, async (req, res) => {
  try {
    const { userId, newPassword } = req.body;
    if (!newPassword || newPassword.length < 4)
      return res.status(400).json({ error: 'Passwort mind. 4 Zeichen' });
    const r = await pool.query(
      'UPDATE users SET password_hash=$1 WHERE id=$2 AND klasse=$3 AND role=$4',
      [await bcrypt.hash(newPassword, 10), userId, req.session.klasse, 'student']
    );
    if (!r.rowCount) return res.status(404).json({ error: 'Nicht gefunden' });
    res.json({ ok: true });
  } catch (e) { serverfehler(req, res, e); }
});

router.get('/api/admin/peers', requireAdmin, async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT id, username, super_admin AS "superAdmin", default_subject_id AS "defaultSubjectId"
       FROM users WHERE klasse=$1 AND role=$2 AND id != $3 ORDER BY username`,
      [req.session.klasse, 'admin', req.session.userId]
    );
    res.json(r.rows);
  } catch (e) { serverfehler(req, res, e); }
});

// Super-Admin legt das Fach einer anderen Lernbegleitung fest (Standard-Fach des Accounts).
router.post('/api/admin/peer/:id/default-subject', requireSuperAdmin, async (req, res) => {
  try {
    const { subjectId } = req.body;
    if (subjectId != null) {
      const check = await pool.query('SELECT id FROM subjects WHERE id=$1', [subjectId]);
      if (!check.rows.length) return res.status(400).json({ error: 'Ungültiges Fach' });
    }
    const r = await pool.query(
      'UPDATE users SET default_subject_id=$1 WHERE id=$2 AND klasse=$3 AND role=$4 RETURNING id',
      [subjectId ?? null, req.params.id, req.session.klasse, 'admin']
    );
    if (!r.rows.length) return res.status(404).json({ error: 'Nicht gefunden' });
    res.json({ ok: true });
  } catch (e) { serverfehler(req, res, e); }
});

// Super-Admin befördert eine andere Lernbegleitung zum Super-Admin (oder nimmt den Status
// wieder weg). Der eigene Status lässt sich nicht ändern - sonst könnte sich die letzte
// Person versehentlich selbst aussperren.
router.post('/api/admin/peer/:id/super-admin', requireSuperAdmin, async (req, res) => {
  try {
    const { superAdmin } = req.body;
    if (typeof superAdmin !== 'boolean') return res.status(400).json({ error: 'Ungültig' });
    if (Number(req.params.id) === req.session.userId)
      return res.status(400).json({ error: 'Eigener Super-Admin-Status kann nicht geändert werden' });
    const r = await pool.query(
      'UPDATE users SET super_admin=$1 WHERE id=$2 AND klasse=$3 AND role=$4 RETURNING id',
      [superAdmin, req.params.id, req.session.klasse, 'admin']
    );
    if (!r.rows.length) return res.status(404).json({ error: 'Nicht gefunden' });
    res.json({ ok: true });
  } catch (e) { serverfehler(req, res, e); }
});

// Passwort einer anderen Lernbegleitung zurücksetzen. Das eines Super-Admins nur als Super-Admin
// (2026-12-23) - sonst wäre jede Lernbegleitung mit zwei Klicks selbst Super-Admin.
router.post('/api/admin/reset-admin-password', requireAdmin, async (req, res) => {
  try {
    const { userId, newPassword } = req.body;
    if (!newPassword || newPassword.length < 4)
      return res.status(400).json({ error: 'Passwort mind. 4 Zeichen' });
    const ziel = await pool.query(
      'SELECT id, super_admin AS "superAdmin" FROM users WHERE id=$1 AND klasse=$2 AND role=$3 AND id != $4',
      [userId, req.session.klasse, 'admin', req.session.userId]);
    if (!ziel.rows.length) return res.status(404).json({ error: 'Nicht gefunden' });
    if (ziel.rows[0].superAdmin && !await isSuperAdmin(req.session.userId))
      return res.status(403).json({ error: 'Das Passwort eines Super-Admins kann nur ein Super-Admin zurücksetzen.' });
    await pool.query('UPDATE users SET password_hash=$1, must_change_password=TRUE WHERE id=$2',
      [await bcrypt.hash(newPassword, 10), ziel.rows[0].id]);
    res.json({ ok: true });
  } catch (e) { serverfehler(req, res, e); }
});

// Wo eine Lernbegleitung als admin_id steht, ohne dass die Datenbank den Verweis beim Löschen selbst
// leert (ältere Tabellen ohne ON DELETE SET NULL). Die Einträge bleiben, nur "von wem" wird leer.
// Vollständigkeit prüft tests/db/t_rechte.mjs gegen die Fremdschlüssel der Datenbank.
const ADMIN_VERWEISE = ['korrektur', 'lzk', 'talking_slots', 'talking_sessions', 'talking_invitations', 'math_deadlines', 'wunsch'];

// Admin löscht einen Mit-Admin des eigenen Tandems - weder sich selbst noch den letzten
// verbleibenden Admin-Account (sonst wäre das Tandem ausgesperrt). Bis 2026-12-23 scheiterte das mit
// "Serverfehler", sobald die Person einen Termin oder eine Bewertung hatte. Hat sie noch Termine ab
// heute, fragt die Seite erst nach (409 mit termine) - mit ?trotzdem=1 bleiben sie ohne Lernbegleitung
// stehen; ändern und löschen können sie dann nur Super-Admins (mayManageSlot).
router.delete('/api/admin/peer/:id', requireSuperAdmin, async (req, res) => {
  const id = Number(req.params.id);
  if (id === req.session.userId)
    return res.status(400).json({ error: 'Eigener Account kann nicht gelöscht werden' });
  const client = await verbindung(req, res);
  if (!client) return;
  try {
    await client.query('BEGIN');
    // Immer mit "return await fehler(...)" - siehe Presenter-Tausch (termine.js).
    const fehler = async (code, text, extra) => { await client.query('ROLLBACK'); return res.status(code).json({ error: text, ...extra }); };
    const admins = await client.query(
      'SELECT id, username FROM users WHERE klasse=$1 AND role=$2 FOR UPDATE', [req.session.klasse, 'admin']);
    if (admins.rows.length <= 1) return await fehler(400, 'Letzter Admin-Account des Tandems kann nicht gelöscht werden');
    const person = admins.rows.find(a => a.id === id);
    if (!person) return await fehler(404, 'Nicht gefunden');
    const kommend = (await client.query(
      'SELECT count(*)::int AS n FROM talking_slots WHERE admin_id=$1 AND datum >= CURRENT_DATE', [id])).rows[0].n;
    if (kommend && req.query.trotzdem !== '1')
      return await fehler(409, `${person.username} hat noch ${kommend === 1 ? 'einen Termin' : kommend + ' Termine'} ab heute.`, { termine: kommend });
    for (const tabelle of ADMIN_VERWEISE)
      await client.query(`UPDATE ${tabelle} SET admin_id=NULL WHERE admin_id=$1`, [id]);
    await client.query('DELETE FROM users WHERE id=$1', [id]);
    await client.query('COMMIT');
    res.json({ ok: true });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    serverfehler(req, res, e);
  } finally { client.release(); }
});

// Kontonamen (Alias) einer Schüler:in ändern. Ausdrücklich NUR das Namensfeld: sämtliche
// Daten hängen an users.id (Fortschritt, LZK, Korrektur, Talks/Fachbüro, Stationen,
// Flammen, Kurs-Zuordnung) - der Name wird nirgends als Referenz gespeichert. Ein
// Umbenennen lässt den kompletten Verlauf also unangetastet.
// Wichtig für die Praxis: die Person meldet sich danach mit dem NEUEN Namen an.
router.post('/api/admin/student/:id/rename', requireAdmin, async (req, res) => {
  try {
    const neu = String(req.body.username || '').trim().toLowerCase();
    if (!neu) return res.status(400).json({ error: 'Fehlende Angaben' });
    const r = await pool.query(
      'UPDATE users SET username=$1 WHERE id=$2 AND klasse=$3 AND role=$4 RETURNING id, username',
      [neu, req.params.id, req.session.klasse, 'student']
    );
    if (!r.rows.length) return res.status(404).json({ error: 'Nicht gefunden' });
    res.json({ ok: true, id: r.rows[0].id, username: r.rows[0].username });
  } catch(e) {
    if (e.code === '23505') return res.status(409).json({ error: 'Benutzername bereits vergeben' });
    serverfehler(req, res, e);
  }
});

// Konto loeschen: alles Eigene nimmt die Datenbank mit. Was an ihren Talks und Fachbueros den
// anderen gehoert - Zusagen, Teilnahmen, Flammen -, bleibt (buchungenLoesen, 2026-12-24).
router.delete('/api/admin/student/:id', requireAdmin, async (req, res) => {
  const client = await verbindung(req, res);
  if (!client) return;
  try {
    await client.query('BEGIN');
    const person = await client.query('SELECT id FROM users WHERE id=$1 AND klasse=$2 AND role=$3 FOR UPDATE',
      [req.params.id, req.session.klasse, 'student']);
    if (!person.rows.length) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Nicht gefunden' }); }
    const ausgefallen = await buchungenLoesen(client, person.rows[0].id);
    await client.query('DELETE FROM users WHERE id=$1', [person.rows[0].id]);
    await client.query('COMMIT');
    res.json({ ok: true, ausgefallen });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    serverfehler(req, res, e);
  } finally { client.release(); }
});

module.exports = router;
