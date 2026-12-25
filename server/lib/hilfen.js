// Kleine Helfer ohne Fachbezug.
// ── Helpers ───────────────────────────────────────────────────────────────────
function safeJSON(s) {
  if (!s) return {};
  if (typeof s === 'object') return s; // pg already parsed JSON columns
  try { return JSON.parse(s.replace(/^\uFEFF/, '')); } catch { return {}; }
}

// Unerwarteter Fehler in einer Route (seit 2026-12-23): ins Server-Log (pm2 logs matheherz), sonst
// erfährt niemand, dass etwas kaputt ist - vorher stand der Fehler nirgends. Bewusst nur Weg, Nummer
// des Kontos und die Fehlerstelle: keine Namen, nichts aus dem Inhalt der Anfrage.
function fehlerLog(req, e) {
  const wo = `${String((req && req.method) || '').toUpperCase()} ${(req && req.route && req.route.path) || (req && req.path) || ''}`.trim();
  const konto = (req && req.session && req.session.userId) || '-';
  console.error(`✗ ${new Date().toISOString()} Serverfehler ${wo} (Konto ${konto}): ${(e && e.stack) || e}`);
}
function serverfehler(req, res, e, text = 'Serverfehler') {
  fehlerLog(req, e);
  if (res.headersSent) return undefined;
  return res.status(500).json({ error: text });
}

module.exports = { safeJSON, fehlerLog, serverfehler };
