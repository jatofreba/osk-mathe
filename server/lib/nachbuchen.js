// "Bitte neu buchen": nach Storno/Krankmeldung Personen um eine neue Buchung bitten.
const { pool } = require('../db');
const { halbjahrForDate } = require('./halbjahr');

// ── "Bitte neu buchen" (Wunsch einer Kollegin, 2026-11-25) ─────────────────────
// Beim Stornieren eines Talks (auch "Termin loeschen" unter "Noch zu bewerten") und beim 🤒 kann
// die Lernbegleitung einzelnen Beteiligten mitgeben: "Bitte naechstmoeglichen Alternativtermin
// buchen". Die Person sieht es einmal als Fenster und bis dahin oben in Meine Woche; die
// Lernbegleitung sieht offene im Talks-Reiter. Nur Talks - Fachbueros stornieren ohne (Wahl des Users).
// Erledigt ist die Aufforderung, sobald die Person im Fach wieder in einem Talk dabei ist, in dem
// sie beim Auffordern noch nicht war (schon_dabei). Das wird beim LESEN berechnet und nicht
// gespeichert: Wer die neue Buchung wieder loest, hat die Aufforderung wieder - und keine der
// vielen Wege in einen Talk (buchen, zusagen, einteilen, tauschen ...) muss daran denken.
// Mit dem Halbjahr des weggefallenen Talks laeuft sie ab; die Lernbegleitung kann sie zuruecknehmen.
//
// Talks (nicht ausgefallen) im Fach der Aufforderung a, in denen die Person gerade dabei ist: sie
// bucht selbst, traegt zugesagt mit vor oder - bei rolle 'zuhoeren' - ist zugesagt dabei. Offene
// Einladungen und Absagen zaehlen nicht (dieselbe Regel wie ueberall: angenommen oder bewertet).
// Ein anderes Format, das nicht zaehlt (2026-12-03), erledigt keine Aufforderung.
const NACHBUCHEN_DABEI_SQL = a => `
  SELECT ts.id FROM talking_sessions ts JOIN talking_slots sl ON sl.id = ts.slot_id
  WHERE sl.typ = 'talk' AND sl.klasse = ${a}.klasse AND sl.subject_id IS NOT DISTINCT FROM ${a}.subject_id
    AND sl.ausfall IS NULL AND sl.zaehlt
    AND (ts.presenter_id = ${a}.user_id OR EXISTS (
      SELECT 1 FROM talking_invitations di WHERE di.session_id = ts.id AND di.listener_id = ${a}.user_id
        AND di.status <> 'abgelehnt' AND (di.status = 'angenommen' OR di.attended_status <> 'ausstehend')
        AND (${a}.rolle = 'zuhoeren' OR di.rolle = 'vortrag')))`;
// Was eine Aufforderung ueber den weggefallenen Talk wissen muss (Aliase sl/ts).
const NACHBUCHEN_TERMIN_FELDER = `sl.id AS "slotId", sl.klasse, sl.typ, sl.subject_id AS "subjectId",
  to_char(sl.datum,'YYYY-MM-DD') AS datum, sl.uhrzeit, sl.halbjahr, ts.id AS "sessionId", ts.thema, sl.zaehlt`;

// Wen die Lernbegleitung auffordern darf: wer in der Buchung steht (buchende Person, Mit-Vortragende,
// Zuhoerende - ohne Absagen), mit der Rolle, die die Person dort hatte. ids = gewuenschte user-ids.
// VOR dem Loeschen aufrufen - danach sind die Einladungen weg.
async function nachbuchenPersonen(db, t, ids) {
  const gewuenscht = new Set((Array.isArray(ids) ? ids : []).map(Number).filter(Number.isInteger));
  // Ein anderes Format, das nicht zaehlt (2026-12-03): niemand muss dafuer neu buchen.
  if (!gewuenscht.size || !t.sessionId || (t.typ || 'talk') !== 'talk' || t.zaehlt === false) return [];
  const r = await db.query(`
    SELECT presenter_id AS uid, 'vortrag'::text AS rolle FROM talking_sessions WHERE id=$1 AND presenter_id IS NOT NULL
    UNION ALL
    SELECT listener_id, CASE WHEN rolle = 'vortrag' THEN 'vortrag' ELSE 'zuhoeren' END
    FROM talking_invitations WHERE session_id=$1 AND status <> 'abgelehnt'`, [t.sessionId]);
  return r.rows.filter(x => gewuenscht.has(x.uid));
}

// Aufforderungen anlegen (in der Transaktion des Stornierens). t = NACHBUCHEN_TERMIN_FELDER,
// personen = [{uid, rolle}], anlass 'storniert' | 'entschuldigt'. Eine neue Aufforderung ersetzt
// eine aeltere derselben Person im selben Fach und in derselben Rolle.
// Erst NACH dem Austragen/Loeschen aufrufen: sonst stuende der weggefallene Talk in schon_dabei,
// und ein Wiedereintragen dort zaehlte nicht als erledigt.
async function nachbuchenAnlegen(db, t, personen, anlass, adminId) {
  if (t.zaehlt === false) return;   // anderes Format, das nicht zaehlt (2026-12-03)
  for (const x of personen) {
    await db.query(`DELETE FROM talk_nachbuchen WHERE klasse=$1 AND user_id=$2 AND subject_id IS NOT DISTINCT FROM $3 AND rolle=$4`,
      [t.klasse, x.uid, t.subjectId, x.rolle]);
    await db.query(`
      INSERT INTO talk_nachbuchen (klasse, user_id, subject_id, rolle, anlass, thema, datum, uhrzeit, halbjahr, admin_id, schon_dabei)
      SELECT a.klasse, a.user_id, a.subject_id, a.rolle, $5, $6, $7::date, $8, $9, $10, ARRAY(${NACHBUCHEN_DABEI_SQL('a')})
      FROM (SELECT $1::text AS klasse, $2::int AS user_id, $3::int AS subject_id, $4::text AS rolle) a`,
      [t.klasse, x.uid, t.subjectId, x.rolle, anlass, t.thema || '', t.datum, t.uhrzeit || '', t.halbjahr || null, adminId]);
  }
}

// Offene Aufforderungen des Tandems - je Person (uid) oder je Fach (subjectKey). Passive
// Schueler:innen fallen heraus, abgelaufene Halbjahre auch.
async function offeneNachbuchen(klasse, { uid = null, subjectKey = null } = {}) {
  const r = await pool.query(`
    SELECT a.id, a.user_id AS "userId", u.username, a.subject_id AS "subjectId", a.rolle, a.anlass, a.thema,
           to_char(a.datum,'YYYY-MM-DD') AS datum, a.uhrzeit, a.gesehen_am IS NOT NULL AS gesehen,
           to_char(a.created_at,'YYYY-MM-DD') AS seit
    FROM talk_nachbuchen a JOIN users u ON u.id = a.user_id
    WHERE a.klasse = $1 AND u.aktiv = true
      AND ($2::int IS NULL OR a.user_id = $2)
      AND ($3::text IS NULL OR a.subject_id = (SELECT id FROM subjects WHERE key = $3))
      AND (a.halbjahr IS NULL OR a.halbjahr >= $4)
      AND NOT EXISTS (${NACHBUCHEN_DABEI_SQL('a')} AND ts.id <> ALL(a.schon_dabei))
    ORDER BY a.created_at, a.id`, [klasse, uid, subjectKey, halbjahrForDate(new Date())]);
  return r.rows;
}

module.exports = { NACHBUCHEN_TERMIN_FELDER, nachbuchenPersonen, nachbuchenAnlegen, offeneNachbuchen };
