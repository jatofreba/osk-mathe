// Rechte: angemeldet, Lernbegleitung (Admin), Super-Admin; erzwungener Passwortwechsel.
const bcrypt = require('bcrypt');
const { pool } = require('./db');

// ── Öffentlich bekannte Passwörter (2026-12-14) ───────────────────────────────────
// Diese Passwörter standen im Klartext im Code (server.js, später server/schema.js) und stehen damit
// für immer in der Git-Historie des ÖFFENTLICHEN Repos - u.a. als Erstpasswort von Super-Admin-
// Konten. Wer eins davon noch hat, muss es bei der nächsten Anmeldung ändern; neu wählen darf es
// niemand. Hier nie ein echtes Passwort eintragen - nur solche, die ohnehin schon öffentlich sind.
const OEFFENTLICHE_PASSWOERTER = ['admin123', 'test'];

// Beim Start (initDB): Lernbegleitungen mit so einem Passwort bekommen den Passwortwechsel
// verordnet. Nur Lernbegleitungen - die sehen und ändern alles; bcrypt ist absichtlich langsam,
// alle Schüler:innen durchzuprobieren würde den Start um viele Sekunden verzögern.
// Gibt die Benutzernamen zurück, die neu markiert wurden.
async function passwortwechselVerlangen() {
  const r = await pool.query(
    `SELECT id, username, password_hash FROM users WHERE role = 'admin' AND NOT must_change_password`);
  const betroffen = [];
  for (const u of r.rows) {
    for (const pw of OEFFENTLICHE_PASSWOERTER) {
      let gleich = false;
      try { gleich = await bcrypt.compare(pw, u.password_hash || ''); } catch { /* kaputter Hash: kein Treffer */ }
      if (gleich) { betroffen.push(u); break; }
    }
  }
  if (betroffen.length)
    await pool.query('UPDATE users SET must_change_password = TRUE WHERE id = ANY($1::int[])', [betroffen.map(u => u.id)]);
  return betroffen.map(u => u.username);
}

// Solange ein Passwortwechsel aussteht, geht an der Schnittstelle nur das Nötigste. Die Seite zeigt
// dann zwar nur das Passwort-Formular, aber /api/* ist auch direkt erreichbar - deshalb prüft der
// Server selbst. Frisch aus der DB (wie isSuperAdmin): so sind auch Sitzungen gesperrt, die schon
// offen waren, als das Konto markiert wurde (beim Start oder durch einen Passwort-Reset).
const OHNE_PASSWORTWECHSEL = new Set(['/api/login', '/api/logout', '/api/me', '/api/change-password', '/api/version']);
async function passwortwechselErzwingen(req, res, next) {
  if (!req.session || !req.session.userId || !req.path.startsWith('/api/') || OHNE_PASSWORTWECHSEL.has(req.path))
    return next();
  try {
    const r = await pool.query('SELECT must_change_password FROM users WHERE id = $1', [req.session.userId]);
    if (r.rows[0] && r.rows[0].must_change_password)
      return res.status(403).json({ error: 'Bitte zuerst ein neues Passwort wählen.', mustChangePassword: true });
  } catch {
    return res.status(500).json({ error: 'Serverfehler' });
  }
  next();
}

// ── Auth helpers ──────────────────────────────────────────────────────────────
const requireLogin = (req, res, next) =>
  req.session.userId ? next() : res.status(401).json({ error: 'Nicht angemeldet' });

const requireAdmin = (req, res, next) =>
  req.session.role === 'admin' ? next() : res.status(403).json({ error: 'Kein Zugriff' });

// Super-Admin-Status bewusst frisch aus der DB lesen statt aus der Session: sonst müssten
// bestehende Sessions (und frisch beförderte Admins) sich erst neu einloggen.
async function isSuperAdmin(userId) {
  if (!userId) return false;
  try {
    const r = await pool.query('SELECT super_admin FROM users WHERE id=$1', [userId]);
    return !!(r.rows[0] && r.rows[0].super_admin);
  } catch { return false; }
}

const requireSuperAdmin = async (req, res, next) => {
  if (req.session.role !== 'admin') return res.status(403).json({ error: 'Kein Zugriff' });
  if (await isSuperAdmin(req.session.userId)) return next();
  return res.status(403).json({ error: 'Nur Super-Admins dürfen das' });
};

module.exports = {
  requireLogin, requireAdmin, isSuperAdmin, requireSuperAdmin,
  OEFFENTLICHE_PASSWOERTER, passwortwechselVerlangen, passwortwechselErzwingen,
};
