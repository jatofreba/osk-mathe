// "↩ Rückgängig" nach dem Herausnehmen (2026-12-20, 🤒 bei Zuhörenden unter "Noch zu bewerten"):
// Der Server merkt sich die gelöschte Zeile kurz im Speicher und gibt dafür eine Marke heraus.
// Die Seite schickt nur die Marke zurück - nie die Daten selbst -, so wird genau das
// wiederhergestellt, was gelöscht wurde (gleiche id, Zusage, Bewertung, Emoji).
// Nach einem Neustart des Servers (Deploy) sind die Marken weg - dann geht Rückgängig nicht mehr,
// die Route sagt das, und man trägt die Person über "👥 Beteiligte" wieder ein.
const crypto = require('crypto');

const RUECKGAENGIG_DAUER_MS = 10 * 60 * 1000;   // so lange gilt eine Marke
const RUECKGAENGIG_MAX = 500;                   // mehr merkt sich der Server nicht (älteste fallen weg)
const ablage = new Map();                       // marke -> { daten, zeit }

function aufraeumen() {
  const grenze = Date.now() - RUECKGAENGIG_DAUER_MS;
  for (const [marke, e] of ablage) if (e.zeit < grenze) ablage.delete(marke);
  while (ablage.size > RUECKGAENGIG_MAX) ablage.delete(ablage.keys().next().value);
}
// Merkt sich daten und liefert die Marke dafür.
function rueckgaengigMerken(daten) {
  aufraeumen();
  const marke = crypto.randomUUID();
  ablage.set(marke, { daten, zeit: Date.now() });
  return marke;
}
// Die gemerkten Daten (oder null: unbekannt oder zu alt). Die Marke bleibt, bis
// rueckgaengigVergessen sie streicht - so geht sie bei einem Fehler unterwegs nicht verloren.
function rueckgaengigLesen(marke) {
  aufraeumen();
  const e = ablage.get(String(marke || ''));
  return e ? e.daten : null;
}
function rueckgaengigVergessen(marke) { ablage.delete(String(marke || '')); }

module.exports = { rueckgaengigMerken, rueckgaengigLesen, rueckgaengigVergessen, RUECKGAENGIG_DAUER_MS };
