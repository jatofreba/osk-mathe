// Halbjahre: Halbjahr zu einem Datum, Vorgaben je Fach und Halbjahr, Zählstände je Person.
// Schuljahr 01.08.-31.07., Format "<StartJJ><EndJJ>_<1|2>" (Aug-Jan -> _1, Feb-Jul -> _2).
// Server-Pendant zu currentHalbjahrGuess() im Frontend. Argument: Date oder 'YYYY-MM-DD'.
function halbjahrForDate(d) {
  const dt = (d instanceof Date) ? d : new Date(String(d) + 'T00:00:00');
  if (isNaN(dt)) return null;
  const m = dt.getMonth() + 1, y = dt.getFullYear();
  let startYear, sem;
  if (m >= 8) { startYear = y; sem = 1; }
  else if (m === 1) { startYear = y - 1; sem = 1; }
  else { startYear = y - 1; sem = 2; }
  return String(startYear).slice(-2) + String(startYear + 1).slice(-2) + '_' + sem;
}

// Ein Halbjahr zählt für eine Person nur, wenn ihr Account damals schon existierte UND noch
// nicht passiv gesetzt war (2026-09-04). Das Format "<StartJJ><EndJJ>_<1|2>" sortiert
// lexikografisch korrekt ("2526_2" < "2627_1" < "2627_2"), deshalb reichen String-Vergleiche.
// Das Halbjahr des Passiv-Setzens zählt noch mit - erst ab dem Folgehalbjahr ist Schluss.
function halbjahrCountsForUser(hj, createdAt, passivSeit) {
  if (!hj) return false;
  const first = halbjahrForDate(createdAt);
  if (first && hj < first) return false;
  const last = halbjahrForDate(passivSeit);
  if (last && hj > last) return false;
  return true;
}

// Vorgaben je Fach+Halbjahr auflösen: Zeile aus subject_halbjahr_targets, sonst Fach-Standard.
// `overrides` = Zeilen aus subject_halbjahr_targets (subject_id, halbjahr, ...).
function buildTargetsResolver(subjectRow, overrides) {
  const byHj = {};
  (overrides || []).forEach(o => {
    if (Number(o.subject_id) !== Number(subjectRow.id)) return;
    byHj[o.halbjahr] = { pflichtP: o.pflicht_praesentieren, pflichtZ: o.pflicht_zuhoeren };
  });
  const std = { pflichtP: subjectRow.pflichtP, pflichtZ: subjectRow.pflichtZ };
  return (hj) => byHj[hj] || std;
}

module.exports = { halbjahrForDate, halbjahrCountsForUser, buildTargetsResolver };
