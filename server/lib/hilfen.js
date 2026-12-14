// Kleine Helfer ohne Fachbezug.
// ── Helpers ───────────────────────────────────────────────────────────────────
function safeJSON(s) {
  if (!s) return {};
  if (typeof s === 'object') return s; // pg already parsed JSON columns
  try { return JSON.parse(s.replace(/^\uFEFF/, '')); } catch { return {}; }
}

module.exports = { safeJSON };
