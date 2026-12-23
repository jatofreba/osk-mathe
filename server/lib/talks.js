// Talks und Fachbüro: Grenzen je Talk, andere Formate (bezeichnung/zaehlt), Flammen und Status,
// wer einen Termin verwalten darf, Personen einem Termin zuteilen.
const { pool } = require('../db');
const { isSuperAdmin } = require('../auth');
const { hasScheduleConflict, konfliktText } = require('./konflikte');

// Termine gehören der eingetragenen Lernbegleitung (talking_slots.admin_id). Normale Admins
// dürfen nur ihre eigenen ändern/stornieren, Super-Admins alle des Tandems.
// q = Verbindung einer offenen Transaktion (siehe verbindung() in db.js).
async function mayManageSlot(req, slotId, q = pool) {
  const r = await q.query('SELECT admin_id FROM talking_slots WHERE id=$1 AND klasse=$2',
    [slotId, req.session.klasse]);
  if (!r.rows.length) return { ok: false, status: 404, error: 'Nicht gefunden' };
  // adminId = zuständige Lernbegleitung des Slots. Wird von der Terminkonflikt-Prüfung
  // gebraucht, damit dort gegen DIESE Person geprüft wird und nicht gegen die aufrufende
  // (ein Super-Admin darf fremde Termine verschieben).
  const adminId = r.rows[0].admin_id;
  if (adminId === req.session.userId) return { ok: true, adminId };
  if (await isSuperAdmin(req.session.userId, q)) return { ok: true, adminId };
  return { ok: false, status: 403, error: 'Dieser Termin gehört einer anderen Lernbegleitung - nur Super-Admins dürfen ihn ändern' };
}

// Mehr Vortragende als so viele gibt es je Talk nicht (Obergrenze fuer die Fach-Einstellung).
const TALK_MAX_VORTRAGENDE = 4;
// Die weiteren Vortragenden einer Buchung als JSON-Liste (nach Einladung sortiert, ohne Absagen) -
// fuer alle Listen, die eine Buchung zeigen. Sie stehen bewusst NICHT in "invitees": dort stehen
// die Zuhoerenden, und daran haengen Zaehlungen und Anzeigen, die von weiteren Vortragenden nichts
// wissen muessen.
const TALK_MITVORTRAG_JSON = `COALESCE((SELECT json_agg(json_build_object(
    'id', ci.id, 'userId', cu.id, 'username', cu.username, 'status', ci.status,
    'attendedStatus', ci.attended_status, 'pokale', ci.pokale, 'qualityEmoji', ci.quality_emoji) ORDER BY ci.id)
  FROM talking_invitations ci JOIN users cu ON cu.id = ci.listener_id
  WHERE ci.session_id = ts.id AND ci.rolle = 'vortrag' AND ci.status <> 'abgelehnt'), '[]')`;

// Grenzen je Talk fuer den Slot: eigene des Termins (anderes Format, 2026-12-03), sonst die
// Fach-Einstellung - mit den Standardwerten als Rueckfall.
async function talkGrenzen(q, slotId) {
  const r = await q.query(`
    SELECT COALESCE(sl.min_vortragende, sub.talk_min_vortragende, 1) AS "minV",
           COALESCE(sl.max_vortragende, sub.talk_max_vortragende, 2) AS "maxV",
           COALESCE(sl.min_zuhoerende, sub.talk_min_zuhoerende, 2) AS "minZ",
           COALESCE(sl.max_zuhoerende, sub.talk_max_zuhoerende, 5) AS "maxZ"
    FROM talking_slots sl LEFT JOIN subjects sub ON sub.id = sl.subject_id WHERE sl.id=$1`, [slotId]);
  return r.rows[0] || { minV: 1, maxV: 2, minZ: 2, maxZ: 5 };
}

// ── Anderes Format statt "Talk" (Nutzerwunsch 2026-12-03) ──────────────────────
// Ein Talk-Termin kann anders heissen (z.B. "Checkout"). Bewertung und Rollen bleiben wie beim
// Talk; die Lernbegleitung waehlt, ob er fuer die Talk-Uebersicht des Fachs zaehlt (Vorgabe nein),
// und setzt die Zahl der Vortragenden und Zuhoerenden frei. Ein Format, das nicht zaehlt, steht
// weder in Flammen/Pflicht/Rangliste noch in den Talk-Zahlen der Halbjahr-Uebersicht (also auch
// nicht im Tool) und loest kein "Bitte neu buchen" aus - sichtbar bleibt es in Woche, Kalender, bei
// der Bewertung und (seit 2026-12-03, einblendbar) getrennt in der Halbjahr-Uebersicht (formate).
// Seit 2026-12-04 stellt die Lernbegleitung bei einem Format, das nicht zaehlt, die Hoechstzahl
// Flammen fuer Vortrag und Zuhoeren ein (flammen_vortrag/-zuhoeren, Vorgabe im Formular 2 und 0).
const FORMAT_NAME_MAX = 30;
const FORMAT_MAX_VORTRAGENDE = 10;
const FORMAT_MAX_ZUHOERENDE = 50;
// Hoechstzahl Flammen je Person bei einem Format, das nicht zaehlt (2026-12-04): 0 bis 4 - mehr
// als ein Talk-Vortrag gibt es nicht. Im Formular vorbelegt mit Vortrag 2, Zuhoeren 0.
const FORMAT_MAX_FLAMMEN = 4;
// Felder des Formats fuer jede Liste, die Termine zeigt (Alias des Slots).
const SLOT_FORMAT_FELDER = a => `${a}.bezeichnung, ${a}.zaehlt,
  ${a}.min_vortragende AS "minVortragende", ${a}.max_vortragende AS "maxVortragende",
  ${a}.min_zuhoerende AS "minZuhoerende", ${a}.max_zuhoerende AS "maxZuhoerende",
  ${a}.flammen_vortrag AS "flammenVortrag", ${a}.flammen_zuhoeren AS "flammenZuhoeren"`;
// Hoechstzahl Flammen am Termin (SQL, Alias des Slots): bei einem Format, das nicht zaehlt, die
// eingestellte, sonst die des Talks. Die Spalten sind nur dort gesetzt (talkFormatLesen) - das
// "NOT zaehlt" schuetzt trotzdem, falls einmal anders.
const SLOT_MAX_FLAMMEN_SQL = (a, vortrag) => vortrag
  ? `COALESCE(CASE WHEN NOT ${a}.zaehlt THEN ${a}.flammen_vortrag END, ${TALK_MAX_VORTRAG})`
  : `COALESCE(CASE WHEN NOT ${a}.zaehlt THEN ${a}.flammen_zuhoeren END, ${TALK_MAX_ZUHOEREN})`;
// Liest das Format aus dem Body: undefined = nicht mitgeschickt (bleibt), null = wieder ein
// normaler Talk, sonst { bezeichnung, zaehlt, minVortragende, maxVortragende, minZuhoerende,
// maxZuhoerende, flammenVortrag, flammenZuhoeren }. Ergebnis { wert } (Spaltenwerte) oder { fehler }.
// Die Flammen gelten nur, wenn es nicht zaehlt (sonst Talk-Regeln, NULL); fehlen sie (aeltere Seite),
// bleibt es bei denen des Talks.
function talkFormatLesen(f) {
  if (f === undefined) return { wert: undefined };
  if (f === null || f === false) return { wert: { bezeichnung: null, zaehlt: true, minV: null, maxV: null, minZ: null, maxZ: null, fV: null, fZ: null } };
  if (typeof f !== 'object') return { fehler: 'Ungültiges Format.' };
  const name = String(f.bezeichnung || '').trim().replace(/\s+/g, ' ');
  if (!name) return { fehler: 'Bitte eine Bezeichnung für das Format angeben (z.B. Checkout).' };
  if (name.length > FORMAT_NAME_MAX) return { fehler: `Die Bezeichnung ist zu lang (höchstens ${FORMAT_NAME_MAX} Zeichen).` };
  const zahl = v => (v === undefined || v === null || v === '') ? NaN : Number(v);
  const [minV, maxV, minZ, maxZ] = ['minVortragende', 'maxVortragende', 'minZuhoerende', 'maxZuhoerende'].map(k => zahl(f[k]));
  if (![minV, maxV, minZ, maxZ].every(Number.isInteger))
    return { fehler: 'Bitte für Vortragende und Zuhörende je „von“ und „bis“ als Zahl angeben.' };
  if (minV < 1 || maxV > FORMAT_MAX_VORTRAGENDE || minV > maxV)
    return { fehler: `Vortragende: mindestens 1, höchstens ${FORMAT_MAX_VORTRAGENDE}, und „von“ nicht über „bis“.` };
  if (minZ < 0 || maxZ > FORMAT_MAX_ZUHOERENDE || minZ > maxZ)
    return { fehler: `Zuhörende: 0 bis ${FORMAT_MAX_ZUHOERENDE}, und „von“ nicht über „bis“.` };
  const zaehlt = f.zaehlt === true;
  let fV = null, fZ = null;
  const fehlt = v => v === undefined || v === null || v === '';
  if (!zaehlt && !(fehlt(f.flammenVortrag) && fehlt(f.flammenZuhoeren))) {
    [fV, fZ] = [zahl(f.flammenVortrag), zahl(f.flammenZuhoeren)];
    if (![fV, fZ].every(n => Number.isInteger(n) && n >= 0 && n <= FORMAT_MAX_FLAMMEN))
      return { fehler: `Flammen höchstens: für Vortrag und Zuhören je 0 bis ${FORMAT_MAX_FLAMMEN}.` };
  }
  return { wert: { bezeichnung: name, zaehlt, minV, maxV, minZ, maxZ, fV, fZ } };
}

// Vorgegebene Auswahl für die Qualitäts-Bewertung von Mathe-Talks (Admin)
const TALKING_QUALITY_EMOJIS = ['🤩','🌟','👍','🙂','🤔','💡','🎯','🔥'];
// Tri-State statt Boolean, damit "nicht teilgenommen" von "noch nicht bewertet" unterscheidbar ist.
const TALKING_STATUS_VALUES = ['ausstehend', 'erledigt', 'nicht_erledigt'];
// Hoechstzahl Flammen je Person und Talk: Vortrag 4 (seit 2026-10-14, vorher 3) - fuer die
// buchende Person und Mit-Vortragende gleich -, Zuhoeren 2. Dieselben Werte stehen in
// public/js/talks.js (TALK_MAX_*) und im Arbeitsstaende-Tool (TALK_MAX_* in arbeitsstaende_data.py).
const TALK_MAX_VORTRAG = 4;
const TALK_MAX_ZUHOEREN = 2;
// Ergebnis einer Talk-Bewertung (Nutzerwunsch 2026-10-14, wie bei den LZK): Flammen heissen
// "hat stattgefunden". Wer Flammen vergibt und den Status auf "ausstehend" laesst, meint
// "erledigt"; "ausstehend" und "nicht_erledigt" tragen keine Flammen. Vorher blieb so ein
// Talk auf "ausstehend" stehen - die Flammen zaehlten nirgends, und die Soll-Uebersicht
// zeigte ihn als angemeldet statt erledigt. Deckel: der Vortrag; Zuhoeren deckelt die Abfrage.
function talkErgebnis(status, pokale) {
  let pk = Math.min(TALK_MAX_VORTRAG, Math.max(0, parseInt(pokale) || 0));
  const st = (pk > 0 && status === 'ausstehend') ? 'erledigt' : status;
  if (st !== 'erledigt') pk = 0;
  return { status: st, pokale: pk };
}
// Kommt ein Feld im Body mit? (undefined zaehlt nicht - wie lzkErgebnis)
const talkFeldMit = (body, k) => Object.prototype.hasOwnProperty.call(body, k) && body[k] !== undefined;
// Zaehlt ein Zuhoeren fuer Flammen und Pflicht? Wer zugesagt hat - oder nachweislich da war,
// also von der Lernbegleitung als "hat stattgefunden" bewertet, auch ohne Antwort auf die
// Einladung (2026-10-14; vorher bekam so jemand die Flammen nicht, obwohl Soll- und
// Halbjahr-Uebersicht den Talk zaehlten). Ein ✗ ohne Zusage zaehlt nicht - verabredet war nichts.
const talkZuhoerenZaehlt = i => i.status === 'angenommen' || i.attendedStatus === 'erledigt';

// Pokale-Gesamtcount für Mathe-Talks: Pflicht (1. Vortrag, erste 2 Zuhör-Termine
// je Halbjahr) zählt immer zum Max, auch wenn noch nicht wahrgenommen. Zusatz/Bonus
// (beliebig viele weitere Vorträge/Zuhör-Termine) zählt nur zum Max, wenn tatsächlich
// angemeldet. Von /api/talking-sessions/mine und /api/leaderboard gemeinsam genutzt,
// damit "Meine Pokale" und die Rangliste nie auseinanderlaufen.
// targetsFor: (halbjahr) => { pflichtP, pflichtZ } - seit 2026-09-04 können die Vorgaben je
// Halbjahr abweichen (subject_halbjahr_targets), deshalb keine festen Zahlen mehr.
function computeTalkingTrophies(halbjahre, presenting, listening, targetsFor) {
  const resolve = typeof targetsFor === 'function' ? targetsFor : () => ({});
  let earned = 0, max = 0;
  const byHalbjahr = {};
  halbjahre.forEach(hj => {
    const t = resolve(hj) || {};
    const pflichtP = t.pflichtP == null ? 1 : t.pflichtP;
    const pflichtZ = t.pflichtZ == null ? 2 : t.pflichtZ;
    let hjEarned = 0, hjMax = 0;
    const myPresenting = presenting.filter(s => s.halbjahr === hj).sort((a, b) => new Date(a.datum) - new Date(b.datum));
    const myListening = listening.filter(i => i.halbjahr === hj).sort((a, b) => new Date(a.datum) - new Date(b.datum));
    for (let i = 0; i < pflichtP; i++) { // Pflicht-Vorträge zählen immer zum Max, auch wenn noch nicht wahrgenommen
      hjMax += TALK_MAX_VORTRAG;
      const s = myPresenting[i];
      if (s && s.presentedStatus === 'erledigt') hjEarned += s.pokale || 0;
    }
    myPresenting.slice(pflichtP).forEach(s => { // beliebig viele Zusatz-Vorträge, nur wenn angemeldet
      hjMax += TALK_MAX_VORTRAG;
      if (s.presentedStatus === 'erledigt') hjEarned += s.pokale || 0;
    });
    for (let i = 0; i < pflichtZ; i++) { // Pflicht-Zuhör-Termine zählen immer zum Max
      hjMax += TALK_MAX_ZUHOEREN;
      const iv = myListening[i];
      if (iv && iv.attendedStatus === 'erledigt') hjEarned += iv.pokale || 0;
    }
    myListening.slice(pflichtZ).forEach(iv => {
      hjMax += TALK_MAX_ZUHOEREN;
      if (iv.attendedStatus === 'erledigt') hjEarned += iv.pokale || 0;
    });
    byHalbjahr[hj] = { earned: hjEarned, max: hjMax };
    earned += hjEarned; max += hjMax;
  });
  return { earned, max, byHalbjahr };
}

// Fachbuero: wer mitgebracht oder dazugeholt wird, ist ohne eigene Zusage dabei - also darf niemand
// darunter sein, der in der Zeit schon etwas anderes hat (bis 2026-12-23 ungeprueft, Doppelbelegung).
// Gibt die Meldung zurueck oder null. Ohne Grund: was die anderen vorhaben, geht Mitschueler:innen nichts an.
async function belegteMitbringende(ids, slotId, q = pool) {
  const belegt = [];
  for (const id of ids) if (await hasScheduleConflict(id, slotId, q)) belegt.push(id);
  if (!belegt.length) return null;
  const namen = (await q.query('SELECT username FROM users WHERE id = ANY($1::int[]) ORDER BY username', [belegt])).rows.map(r => r.username);
  return `${namen.join(', ')} ${namen.length === 1 ? 'hat' : 'haben'} zu dieser Uhrzeit schon etwas anderes – bitte ohne ${namen.length === 1 ? 'diese Person' : 'diese Personen'}.`;
}

// Weist einer bestehenden Session mehrere Schüler:innen zu (Admin-Zuweisung bei Input, seit 2026-08-06).
// Prüft je Person auf Terminkonflikt (global über alle Fächer/Typen) und gibt zurück, wer angenommen wurde
// bzw. wegen Konflikt ausgelassen wurde (Person + Grund) - für Feedback im Admin-UI.
async function assignStudentsToSlot(klasse, slotId, studentIds) {
  const ids = [...new Set((Array.isArray(studentIds) ? studentIds : []).map(Number))].filter(Boolean);
  const validStudents = ids.length ? await pool.query(
    'SELECT id, username FROM users WHERE id = ANY($1) AND role=$2 AND klasse=$3',
    [ids, 'student', klasse]
  ) : { rows: [] };
  const byId = {};
  validStudents.rows.forEach(u => { byId[u.id] = u.username; });
  const conflicts = [];
  const okIds = [];
  for (const id of ids) {
    if (!byId[id]) continue; // ungültige/fremde ID wird stillschweigend übersprungen
    const k = await hasScheduleConflict(id, slotId);
    if (k) {
      conflicts.push({ userId: id, username: byId[id], reason: konfliktText(k, 'Zeitkonflikt: bereits ein anderer Termin zu dieser Uhrzeit', '') });
    } else {
      okIds.push(id);
    }
  }
  return { okIds, conflicts };
}

module.exports = {
  mayManageSlot, TALK_MAX_VORTRAGENDE, TALK_MITVORTRAG_JSON, talkGrenzen, SLOT_FORMAT_FELDER,
  SLOT_MAX_FLAMMEN_SQL, talkFormatLesen, TALKING_QUALITY_EMOJIS, TALKING_STATUS_VALUES,
  talkErgebnis, talkFeldMit, talkZuhoerenZaehlt, computeTalkingTrophies, assignStudentsToSlot,
  belegteMitbringende,
};
