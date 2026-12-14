// LZK-Regeln: Status, Typ (Basis/Aufbau), Ergebnis, Felder, Sperre gegen doppeltes Anlegen.
const { pool } = require('../db');

// ── LZK ─────────────────────────────────────────────────────────────────────
// Ergebnis-Regel: Flammen heissen bestanden. Wer 1-3 Flammen vergibt, ohne den
// Status mitzuschicken (oder mit 'ausstehend'), hat die LZK damit bestanden;
// 'nicht_bestanden' und 'ausstehend' tragen keine Flammen. Liefert NUR die Felder,
// die tatsaechlich gesetzt werden - nicht mitgeschickte bleiben unangetastet.
const LZK_STATUS = ['ausstehend', 'bestanden', 'nicht_bestanden'];
// Typ einer FREIEN LZK: 'LZK' allgemein; in Mathe auch 'Basis'/'Aufbau' - daran
// erkennt das Python-Tool, in welchen LZK-Platz eines Bausteins sie gehoert.
const LZK_TYPEN = ['LZK', 'Basis', 'Aufbau'];
const lzkTyp = t => (LZK_TYPEN.includes(t) ? t : 'LZK');
function lzkErgebnis(body) {
  const hat = k => Object.prototype.hasOwnProperty.call(body, k) && body[k] !== undefined;
  const out = {};
  if (hat('status')) out.status = body.status;
  if (hat('pokale')) out.pokale = Math.min(3, Math.max(0, parseInt(body.pokale) || 0));
  if (out.pokale > 0 && out.status !== 'nicht_bestanden') out.status = 'bestanden';
  if (out.status === 'nicht_bestanden' || out.status === 'ausstehend') out.pokale = 0;
  return out;
}
const heuteIsoLzk = () => new Date().toISOString().slice(0, 10);
const istIsoDatum = d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d);

// Felder, die ueberall gleich ausgeliefert werden. datum bleibt im alten Format
// (die Lerntheke liest es so), dazu datumIso fuer alles Neue.
const LZK_FELDER = `l.id, l.user_id AS "userId", l.typ, l.lerntheke, l.datum,
  to_char(l.datum,'YYYY-MM-DD') AS "datumIso", l.status, l.pokale,
  l.subject_id AS "subjectId", l.thema, l.anfrage, l.herkunft`;

// Dieselbe freie LZK nicht zweimal anlegen (Doppelklick, erneutes Senden nach einem
// Verbindungsabbruch): gibt es fuer die Person schon eine gleiche - gleiches Fach, gleicher
// Typ, gleicher Tag, gleiches Thema (Gross/klein und Leerzeichen egal) -, wird sie
// wiederverwendet. Pruefen und Anlegen laufen unter einer Sperre in EINER Transaktion,
// sonst kaemen zwei fast gleichzeitige Klicks beide an der Pruefung vorbei.
const LZK_ANLEGEN_SPERRE = 7412001;
async function lzkUnterSperre(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock($1)', [LZK_ANLEGEN_SPERRE]);
    const ergebnis = await fn(client);
    await client.query('COMMIT');
    return ergebnis;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

module.exports = {
  LZK_STATUS, LZK_TYPEN, lzkTyp, lzkErgebnis, heuteIsoLzk, istIsoDatum, LZK_FELDER, lzkUnterSperre,
};
