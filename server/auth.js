// Rechte: angemeldet, Lernbegleitung (Admin), Super-Admin.
const { pool } = require('./db');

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

module.exports = { requireLogin, requireAdmin, isSuperAdmin, requireSuperAdmin };
