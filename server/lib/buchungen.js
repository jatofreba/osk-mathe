// Buchungen (talking_sessions), wenn die buchende Person wegfaellt: an die mitvortragende Person
// uebergeben (🤒) und alles loesen, bevor ein Konto geloescht wird.
// Alle Funktionen laufen in der offenen Transaktion des Aufrufers (client, siehe verbindung() in db.js).
const { dropEmptySession } = require('./konflikte');

// Die erste weitere vortragende Person uebernimmt die Buchung - mit IHRER Bewertung, die von der
// Einladung an die Buchung umzieht. Wer mit vortraegt: zugesagt oder schon bewertet (wie
// TALK_MITVORTRAG_JSON, ohne Absagen). Gibt ihre id zurueck, oder null: sonst traegt niemand vor.
async function vortragUebergeben(client, sessionId) {
  const nach = await client.query(
    `SELECT id, listener_id AS uid, attended_status AS status, pokale, quality_emoji AS emoji
     FROM talking_invitations
     WHERE session_id=$1 AND rolle='vortrag' AND status <> 'abgelehnt'
       AND (status='angenommen' OR attended_status <> 'ausstehend')
     ORDER BY id LIMIT 1 FOR UPDATE`, [sessionId]);
  if (!nach.rows.length) return null;
  const n = nach.rows[0];
  await client.query('DELETE FROM talking_invitations WHERE id=$1', [n.id]);
  await client.query(
    `UPDATE talking_sessions SET presenter_id=$1, presented_status=$2, pokale=$3, quality_emoji=$4, updated_at=NOW()
     WHERE id=$5`, [n.uid, n.status, n.pokale || 0, n.emoji, sessionId]);
  return n.uid;
}

// Vor dem Loeschen eines Schueler-Kontos (2026-12-24): an einer Buchung haengen auch die Zusagen und
// Flammen der ANDEREN. presenter_id loescht mit (ON DELETE CASCADE) - ohne diesen Schritt verloeren
// alle, die zugehoert oder mit vorgetragen haben, ihre Bewertung. Danach haengt keine Buchung mehr an
// der Person:
//  - Fachbuero: findet mit den anderen statt, ohne buchende Person (wie das × dort),
//  - Talk, der noch kommt: geht an die mitvortragende Person ueber; traegt sonst niemand vor, faellt
//    er aus und der Termin ist wieder frei,
//  - Talk, der war (oder an dem schon bewertet ist): bleibt fuer die anderen stehen, ohne Namen und
//    ohne Bewertung der geloeschten Person. War sonst niemand dabei, geht er mit.
// Gibt die ausgefallenen Talks zurueck, an denen noch andere haengen - die Lernbegleitung sagt es ihnen.
async function buchungenLoesen(client, uid) {
  const alle = await client.query(
    `SELECT ts.id, COALESCE(ts.presenter_id = $1, false) AS bucht, COALESCE(sl.typ, 'talk') AS typ, ts.thema,
            to_char(sl.datum,'YYYY-MM-DD') AS datum, sl.uhrzeit,
            sl.datum >= CURRENT_DATE AS "abHeute", sl.datum > CURRENT_DATE AS "kommt", sl.ausfall,
            ts.presented_status <> 'ausstehend' AS "vortragBewertet"
     FROM talking_sessions ts JOIN talking_slots sl ON sl.id = ts.slot_id
     WHERE ts.presenter_id=$1
        OR EXISTS (SELECT 1 FROM talking_invitations ti WHERE ti.session_id = ts.id AND ti.listener_id=$1)
     ORDER BY sl.datum, sl.uhrzeit, ts.id FOR UPDATE OF ts`, [uid]);
  await client.query('DELETE FROM talking_invitations WHERE listener_id=$1', [uid]);
  const ausgefallen = [];
  for (const s of alle.rows) {
    if (s.bucht && s.typ === 'talk') {
      const andere = (await client.query(
        `SELECT u.username, ti.attended_status <> 'ausstehend' AS bewertet,
                ti.status = 'angenommen' OR ti.attended_status <> 'ausstehend' AS dabei
         FROM talking_invitations ti JOIN users u ON u.id = ti.listener_id
         WHERE ti.session_id=$1 AND (ti.status <> 'abgelehnt' OR ti.attended_status <> 'ausstehend')
         ORDER BY u.username`, [s.id])).rows;
      const bewertet = s.vortragBewertet || andere.some(a => a.bewertet);
      if (s.abHeute && !bewertet && await vortragUebergeben(client, s.id)) continue;
      if ((s.kommt && !bewertet) || !andere.some(a => a.dabei)) {
        await client.query('DELETE FROM talking_sessions WHERE id=$1', [s.id]);
        if (s.abHeute && !s.ausfall && andere.length)
          ausgefallen.push({ datum: s.datum, uhrzeit: s.uhrzeit, thema: s.thema, leute: andere.map(a => a.username) });
        continue;
      }
    }
    if (s.bucht) await client.query(
      `UPDATE talking_sessions SET presenter_id=NULL, presented_status='ausstehend', pokale=0, quality_emoji=NULL, updated_at=NOW()
       WHERE id=$1`, [s.id]);
    // Hing sonst niemand am Termin (z.B. ein Fachbuero nur mit dieser Person), wird er wieder frei.
    await dropEmptySession(s.id, client);
  }
  return ausgefallen;
}

module.exports = { vortragUebergeben, buchungenLoesen };
