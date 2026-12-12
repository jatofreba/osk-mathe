// Terminplanung: Termine höchstens PLAN_WOCHEN Wochen im Voraus (Stichtag, Hinweistext).
// Wie weit Lernbegleitungen vorausplanen duerfen (Nutzerwunsch 2026-10-31): 8 Wochen ab heute,
// fuer alle - auch Super-Admins. Gilt beim Anlegen (einzeln und als Reihe) und beim Verschieben;
// schon weiter entfernte Termine bleiben bearbeitbar, solange ihr Datum bleibt.
// Dieselbe Zahl steht als PLAN_WOCHEN in public/js/termine.js (Datumsfelder, Hinweis).
const PLAN_WOCHEN = 8;
const isoTagLokal = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
function planStichtag(heute = new Date()) {
  return isoTagLokal(new Date(heute.getFullYear(), heute.getMonth(), heute.getDate() + PLAN_WOCHEN * 7));
}
const planFristText = stichtag =>
  `Termine können höchstens ${PLAN_WOCHEN} Wochen im Voraus geplant werden – bis zum ${stichtag.slice(8, 10)}.${stichtag.slice(5, 7)}.${stichtag.slice(0, 4)}.`;

module.exports = { isoTagLokal, planStichtag, planFristText };
