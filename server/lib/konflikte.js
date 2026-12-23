// Überschneidungsschutz: belegte Zeiten einer Person (Talks, Fachbüro, LZK) und Veranstaltungen,
// die Tage/Blöcke sperren. hasScheduleConflict nennt den Grund.
// Alle Prüfungen nehmen als letztes Argument q = Verbindung einer offenen Transaktion (sonst der Pool):
// eine zweite Verbindung neben der offenen kann den ganzen Server anhalten - siehe verbindung() in db.js.
const { pool } = require('../db');

// ── Überschneidungsschutz für Mathe-Termine (Talks + Input) ────────────────────
// uhrzeit wird als "HH:MM" interpretiert. Nicht parsebare Zeiten (alte Freitext-Slots)
// werden vom Konflikt-Check ausgenommen (Zeit unbekannt -> nicht blockieren).
function parseUhrzeitMin(uhrzeit) {
  const m = String(uhrzeit || '').match(/(\d{1,2}):(\d{2})/);
  if (!m) return null;
  const h = parseInt(m[1], 10), min = parseInt(m[2], 10);
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}

// Alle Zeitfenster, die eine Person schon belegt: eigene Buchungen (Talk halten / Input)
// + Zuhör-Einladungen mit Status 'eingeladen' ODER 'angenommen' - eine nur eingeladene, noch
// unbeantwortete Person soll trotzdem nirgends sonst zugewiesen werden können. Eine offene
// Anfrage ('angefragt') belegt dagegen NICHTS: erst die Zusage der Lernbegleitung macht daraus
// einen Termin, vorher soll sie andere Buchungen nicht blockieren.
// datum als YYYY-MM-DD-Text (to_char) gegen Zeitzonen-Verschiebung.
async function studentOccupiedIntervals(uid, excludeSlotId, q = pool) {
  const r = await q.query(`
    SELECT sl.id AS slot_id, to_char(sl.datum,'YYYY-MM-DD') AS datum, sl.uhrzeit, sl.dauer
    FROM talking_sessions ts JOIN talking_slots sl ON sl.id = ts.slot_id
    WHERE ts.presenter_id = $1 AND sl.ausfall IS NULL
    UNION
    SELECT sl.id AS slot_id, to_char(sl.datum,'YYYY-MM-DD') AS datum, sl.uhrzeit, sl.dauer
    FROM talking_invitations ti
    JOIN talking_sessions ts ON ts.id = ti.session_id
    JOIN talking_slots sl ON sl.id = ts.slot_id
    WHERE ti.listener_id = $1 AND ti.status IN ('eingeladen','angenommen') AND sl.ausfall IS NULL
  `, [uid]);
  return r.rows
    .filter(row => row.slot_id !== excludeSlotId)
    .map(row => ({ datum: row.datum, start: parseUhrzeitMin(row.uhrzeit), dauer: row.dauer || 45 }))
    .filter(row => row.start !== null);
}

// ── Veranstaltungen (Nutzerwunsch 2026-11-18) ──────────────────────────────────
// Zeitfenster einer Veranstaltung an jedem ihrer Tage in Minuten, [von, bis); ohne Zeiten der
// ganze Tag. Dieselbe Regel steht als vstFenster/vstTrifft in public/js/veranstaltungen.js.
function veranstaltungFenster(v) {
  const von = parseUhrzeitMin(v.von), bis = parseUhrzeitMin(v.bis);
  return (von === null || bis === null) ? [0, 24 * 60] : [von, bis];
}
// Beruehrt die Veranstaltung [start, start+dauer)? Ohne Uhrzeit (start null) nur eine ganztaegige.
function veranstaltungTrifft(v, start, dauer) {
  const [a, b] = veranstaltungFenster(v);
  if (start === null) return a === 0 && b === 24 * 60;
  return start < b && a < start + dauer;
}
// Eine Veranstaltung FUER DIE GANZE GRUPPE an dem Tag in dieser Zeit? Dann wird dort nichts
// angelegt (Nutzerwunsch 2026-11-18). null oder die Veranstaltung.
async function veranstaltungFuerAlle(klasse, datum, uhrzeit, dauer) {
  const r = await pool.query(`SELECT id, titel, von, bis FROM veranstaltungen
    WHERE klasse=$1 AND $2::date BETWEEN datum_von AND datum_bis AND alle ORDER BY id`, [klasse, datum]);
  const start = parseUhrzeitMin(uhrzeit);
  return r.rows.find(v => veranstaltungTrifft(v, start, dauer || 45)) || null;
}
// Hat die Person an dem Tag in dieser Zeit eine Veranstaltung (ganze Gruppe oder sie steht auf
// der Liste)? null oder die Veranstaltung.
async function veranstaltungFuerPerson(uid, klasse, datum, start, dauer, q = pool) {
  const r = await q.query(`SELECT v.id, v.titel, v.von, v.bis FROM veranstaltungen v
    WHERE v.klasse=$1 AND $2::date BETWEEN v.datum_von AND v.datum_bis
      AND (v.alle OR EXISTS (SELECT 1 FROM veranstaltung_personen vp WHERE vp.veranstaltung_id = v.id AND vp.user_id = $3))
    ORDER BY v.id`, [klasse, datum, uid]);
  return r.rows.find(v => veranstaltungTrifft(v, start, dauer)) || null;
}
const tagKurz = iso => `${String(iso).slice(8, 10)}.${String(iso).slice(5, 7)}.`;

// Zeitkonflikt einer Person mit einem Slot: null = frei, sonst ein Objekt - { veranstaltung:
// 'ILePs' }, wenn sie in der Zeit eine Veranstaltung hat (seit 2026-11-18), { veranstaltung: null }
// bei einem anderen Termin. Die Aufrufer pruefen weiter nur auf "wahr"; konfliktText() macht
// daraus die Meldung. Slots ohne parsebare Uhrzeit kollidieren nur mit einer ganztaegigen
// Veranstaltung, nie mit Terminen.
async function hasScheduleConflict(uid, slotId, q = pool) {
  const t = await q.query(
    `SELECT to_char(datum,'YYYY-MM-DD') AS datum, uhrzeit, dauer, klasse, ausfall FROM talking_slots WHERE id=$1`, [slotId]);
  if (!t.rows.length) return null;
  // Faellt der Termin aus (Lernbegleitung krank, 2026-11-19), kommt niemand mehr dazu - jeder Weg
  // hinein (buchen, mitmachen, zusagen, einladen, einteilen) laeuft durch diese Pruefung.
  if (t.rows[0].ausfall) return { ausfall: true, veranstaltung: null };
  return zeitKonflikt(uid, t.rows[0], slotId, q);
}
// Dasselbe fuer eine Zeit, die (noch) an keinem Termin steht: { klasse, datum: 'YYYY-MM-DD', uhrzeit,
// dauer } - z.B. beim Verschieben (slotId = der Termin selbst, er zaehlt nicht als belegt).
async function zeitKonflikt(uid, { klasse, datum, uhrzeit, dauer: d }, slotId, q = pool) {
  const start = parseUhrzeitMin(uhrzeit);
  const dauer = d || 45;
  const v = await veranstaltungFuerPerson(uid, klasse, datum, start, dauer, q);
  if (v) return { veranstaltung: v.titel };
  if (start === null) return null;
  const occ = await studentOccupiedIntervals(uid, slotId, q);
  return occ.some(o => o.datum === datum && start < o.start + o.dauer && o.start < start + dauer)
    ? { veranstaltung: null } : null;
}
// Meldung zu einem Zeitkonflikt: bei einer Veranstaltung ihr Name, sonst der bisherige Text.
// wer: undefined = "du", ein Name = diese Person, '' = ohne (fuer Listen "ada: ...").
function konfliktText(k, sonst, wer) {
  if (k && k.ausfall) return wer === '' ? 'der Termin fällt aus – die Lernbegleitung ist krank' : 'Dieser Termin fällt aus – die Lernbegleitung ist krank.';
  if (!k || !k.veranstaltung) return sonst;
  if (wer === '') return `📌 in dieser Zeit bei „${k.veranstaltung}“`;
  return `📌 In dieser Zeit ${wer ? 'ist ' + wer : 'bist du'} bei „${k.veranstaltung}“.`;
}

// Räumt eine Session weg, an der niemand mehr hängt: keine vortragende Person und keine
// eingetragene Person. Sonst bliebe z.B. nach einer abgelehnten Anfrage eine leere Session
// stehen und der Termin sähe für alle "gebucht" aus, obwohl niemand ihn hat.
async function dropEmptySession(sessionId, q = pool) {
  if (!sessionId) return;
  await q.query(
    `DELETE FROM talking_sessions ts
      WHERE ts.id=$1 AND ts.presenter_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM talking_invitations ti WHERE ti.session_id = ts.id)`,
    [sessionId]
  );
}

// ── Deadlines (Termine der Lernbegleitung, klassenweit) ────────────────────────
// ── Veranstaltungen (Nutzerwunsch 2026-11-18) ──────────────────────────────────
// Besondere Zeiten des Tandems (ILePs, Forumstheater, Laienreanimation ...). Wie die Infos fuer
// alle Lernbegleitungen des Tandems gemeinsam: jede darf jede eintragen, aendern und loeschen.
const VERANSTALTUNG_FELDER = `v.id, v.titel, to_char(v.datum_von,'YYYY-MM-DD') AS "datumVon",
  to_char(v.datum_bis,'YYYY-MM-DD') AS "datumBis", v.von, v.bis, v.alle`;

module.exports = {
  parseUhrzeitMin, veranstaltungTrifft, veranstaltungFuerAlle, tagKurz, hasScheduleConflict, zeitKonflikt,
  konfliktText, dropEmptySession, VERANSTALTUNG_FELDER,
};
