// Terminverwaltung der Lernbegleitung: Termine anlegen/bearbeiten/löschen, Ausfall, Deadlines,
// Fach-Einstellungen.
const router = require('express').Router();

const { pool, verbindung } = require('../db');
const { serverfehler } = require('../lib/hilfen');
const { requireLogin, requireAdmin, isSuperAdmin } = require('../auth');
const { planStichtag } = require('../lib/planung');
const {
  mayManageSlot, SLOT_MAX_FLAMMEN_SQL, TALKING_QUALITY_EMOJIS, TALKING_STATUS_VALUES, talkErgebnis,
  talkFeldMit, assignStudentsToSlot
} = require('../lib/talks');
const { hasScheduleConflict, konfliktText, dropEmptySession } = require('../lib/konflikte');
const {
  NACHBUCHEN_TERMIN_FELDER, nachbuchenPersonen, nachbuchenAnlegen, offeneNachbuchen
} = require('../lib/nachbuchen');

// ── Terminverwaltung (Nutzerwunsch 2026-10-31) ─────────────────────────────────
// Alle anstehenden Termine ab heute - Super-Admins sehen die des ganzen Tandems, alle anderen
// ihre eigenen (nur die duerfen sie auch aendern, siehe mayManageSlot). Je Termin, wer dabei
// ist, und ob schon etwas eingetragen ist (Bewertung, Anwesenheit) - dann bleibt er stehen.
const TERMIN_BEWERTET_SQL = `(ts.id IS NOT NULL AND (ts.presented_status <> 'ausstehend' OR EXISTS (
    SELECT 1 FROM talking_invitations bi WHERE bi.session_id = ts.id AND bi.attended_status <> 'ausstehend')))`;
// Nur die Beteiligten auf der Liste (ohne die buchende Person) - fuer ?mitBewertung=1 beim Loeschen.
const TERMIN_LISTE_BEWERTET_SQL = `(ts.id IS NOT NULL AND EXISTS (
    SELECT 1 FROM talking_invitations bi WHERE bi.session_id = ts.id AND bi.attended_status <> 'ausstehend'))`;
router.get('/api/admin/termine', requireAdmin, async (req, res) => {
  try {
    const alle = await isSuperAdmin(req.session.userId);
    const r = await pool.query(`
      SELECT s.id, to_char(s.datum,'YYYY-MM-DD') AS datum, s.uhrzeit, s.dauer, s.ort, s.typ, s.bezeichnung,
             s.subject_id AS "subjectId", s.admin_id AS "adminId", au.username AS "adminName",
             COALESCE(NULLIF(ts.thema, ''), s.thema, '') AS thema,
             ts.id AS "sessionId", pu.username AS buchend,
             COALESCE((SELECT json_agg(lu.username ORDER BY ti.id)
                       FROM talking_invitations ti JOIN users lu ON lu.id = ti.listener_id
                       WHERE ti.session_id = ts.id AND ti.status <> 'abgelehnt'), '[]') AS beteiligte,
             ${TERMIN_BEWERTET_SQL} AS bewertet
      FROM talking_slots s
      LEFT JOIN users au ON au.id = s.admin_id
      LEFT JOIN talking_sessions ts ON ts.slot_id = s.id
      LEFT JOIN users pu ON pu.id = ts.presenter_id
      WHERE s.klasse = $1 AND s.datum >= CURRENT_DATE AND ($2::boolean OR s.admin_id = $3)
      ORDER BY s.datum, s.uhrzeit, s.id`, [req.session.klasse, alle, req.session.userId]);
    res.json({ superAdmin: alle, stichtag: planStichtag(), termine: r.rows });
  } catch (e) { serverfehler(req, res, e); }
});

// Mehrere Termine auf einmal. aktion:
//   'stornieren' - Buchungen raus (samt Einladungen), die Termine bleiben frei stehen
//   'loeschen'   - freie Termine loeschen; gebuchte nur mit gebuchteAuch (= absagen und loeschen)
// Je Termin gelten die Rechte wie einzeln (eigene oder Super-Admin). Vergangene Termine und
// solche, an denen schon etwas eingetragen ist, bleiben immer stehen - sonst gingen Ergebnisse
// verloren. Was nicht ging, kommt mit Grund zurueck. Alles in einer Transaktion.
router.post('/api/admin/termine/sammel', requireAdmin, async (req, res) => {
  const ids = [...new Set((Array.isArray(req.body.ids) ? req.body.ids : []).map(Number))].filter(Number.isInteger);
  const aktion = req.body.aktion;
  if (!ids.length || !['stornieren', 'loeschen'].includes(aktion)) return res.status(400).json({ error: 'Fehlende Angaben' });
  const gebuchteAuch = req.body.gebuchteAuch === true;
  const alle = await isSuperAdmin(req.session.userId);
  const client = await verbindung(req, res);
  if (!client) return;
  try {
    await client.query('BEGIN');
    const r = await client.query(`
      SELECT s.id, s.admin_id AS "adminId", (s.datum < CURRENT_DATE) AS vorbei, ts.id AS "sessionId",
             ${TERMIN_BEWERTET_SQL} AS bewertet
      FROM talking_slots s LEFT JOIN talking_sessions ts ON ts.slot_id = s.id
      WHERE s.klasse = $1 AND s.id = ANY($2::int[])
      FOR UPDATE OF s`, [req.session.klasse, ids]);
    const byId = new Map(r.rows.map(x => [x.id, x]));
    const erledigt = [], uebersprungen = [];
    for (const id of ids) {
      const t = byId.get(id);
      const weg = grund => uebersprungen.push({ id, grund });
      if (!t) { weg('nicht gefunden'); continue; }
      if (!alle && t.adminId !== req.session.userId) { weg('Termin einer anderen Lernbegleitung'); continue; }
      if (t.vorbei) { weg('schon vorbei'); continue; }
      if (t.bewertet) { weg('schon etwas eingetragen'); continue; }
      if (aktion === 'stornieren') {
        if (!t.sessionId) { weg('nicht gebucht'); continue; }
        await client.query('DELETE FROM talking_sessions WHERE id=$1', [t.sessionId]);
      } else {
        if (t.sessionId && !gebuchteAuch) { weg('gebucht'); continue; }
        if (t.sessionId) await client.query('DELETE FROM talking_sessions WHERE id=$1', [t.sessionId]);
        await client.query('DELETE FROM talking_slots WHERE id=$1', [id]);
      }
      erledigt.push(id);
    }
    await client.query('COMMIT');
    res.json({ ok: true, erledigt, uebersprungen });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    serverfehler(req, res, e);
  } finally {
    client.release();
  }
});

// Einen gebuchten Termin loescht nur ?mitBuchung=1 - samt Buchung und Einladungen (ON DELETE
// CASCADE). Fuer einen Talk, der entschuldigt nicht stattgefunden hat (Nutzerwunsch 2026-11-05,
// Knopf unter "Noch zu bewerten"). Ist schon etwas bewertet, bleibt der Termin stehen - sonst
// gingen Flammen still verloren (erst zuruecksetzen, wie beim Herausnehmen von Beteiligten).
// Der Termin ist gesperrt, bis geloescht ist: eine Buchung dazwischen wartet und scheitert dann.
// ?mitBewertung=1 (2026-12-20, 🤒 bei der buchenden Person, die allein vortraegt): ihre eigene
// Angabe (✗, ○, Flammen) sperrt nicht - sie geht bewusst mit weg; die Seite hat es gesagt.
// Bewertungen der anderen Beteiligten schuetzen den Termin weiter.
router.delete('/api/admin/talking-slots/:id', requireAdmin, async (req, res) => {
  const mitBuchung = req.query.mitBuchung === '1';
  const mitBewertung = req.query.mitBewertung === '1';
  const client = await verbindung(req, res);
  if (!client) return;
  try {
    await client.query('BEGIN');
    // Immer mit "return await fehler(...)" - siehe Presenter-Tausch.
    const fehler = async (code, text) => { await client.query('ROLLBACK'); return res.status(code).json({ error: text }); };
    const may = await mayManageSlot(req, req.params.id, client);
    if (!may.ok) return await fehler(may.status, may.error);
    const t = await client.query(`
      SELECT ${NACHBUCHEN_TERMIN_FELDER}, ${TERMIN_BEWERTET_SQL} AS bewertet, ${TERMIN_LISTE_BEWERTET_SQL} AS "listeBewertet"
      FROM talking_slots sl LEFT JOIN talking_sessions ts ON ts.slot_id = sl.id
      WHERE sl.id=$1 AND sl.klasse=$2 FOR UPDATE OF sl`, [req.params.id, req.session.klasse]);
    if (!t.rows.length) return await fehler(404, 'Nicht gefunden');
    if (t.rows[0].sessionId && !mitBuchung) return await fehler(409, 'Termin ist bereits gebucht');
    if (mitBewertung ? t.rows[0].listeBewertet : t.rows[0].bewertet)
      return await fehler(409, 'Hier ist schon jemand bewertet - erst die Bewertungen zurücksetzen (nochmal tippen), dann löschen.');
    // "Bitte neu buchen" (2026-11-25) wie beim Stornieren - vor dem Loeschen einsammeln.
    const personen = await nachbuchenPersonen(client, t.rows[0], req.body && req.body.nachbuchen);
    await client.query('DELETE FROM talking_slots WHERE id=$1', [t.rows[0].slotId]);
    await nachbuchenAnlegen(client, t.rows[0], personen, 'storniert', req.session.userId);
    await client.query('COMMIT');
    res.json({ ok: true, nachbuchen: personen.length });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    serverfehler(req, res, e);
  } finally { client.release(); }
});

// Admin erstellt eine Input-Session OHNE festen "Presenter" direkt und weist Schüler:innen zu
// (2026-08-06). Nutzt einen unbebuchten Slot; Terminkonflikte werden je Person geprüft, wer
// wegen Konflikt nicht zugewiesen wurde, kommt mit Grund in der Antwort zurück (kein Hard-Fail
// der ganzen Anfrage, damit konfliktfreie Personen trotzdem sofort zugewiesen werden).
router.post('/api/admin/talking-sessions', requireAdmin, async (req, res) => {
  try {
    const { slotId, thema, studentIds } = req.body;
    if (!slotId) return res.status(400).json({ error: 'Fehlende Angaben' });
    const slot = await pool.query('SELECT id, thema, ausfall FROM talking_slots WHERE id=$1 AND klasse=$2', [slotId, req.session.klasse]);
    if (!slot.rows.length) return res.status(404).json({ error: 'Termin nicht gefunden' });
    if (slot.rows[0].ausfall) return res.status(409).json({ error: 'Dieser Termin fällt aus – die Lernbegleitung ist krank.' });
    // Ist am Termin schon ein Thema ausgeschrieben, muss es hier nicht wiederholt werden.
    const sessionThema = (thema || '').trim() || (slot.rows[0].thema || '').trim();
    if (!sessionThema) return res.status(400).json({ error: 'Fehlende Angaben' });
    const existing = await pool.query('SELECT id FROM talking_sessions WHERE slot_id=$1', [slotId]);
    if (existing.rows.length) return res.status(409).json({ error: 'Termin bereits gebucht' });

    const { okIds, conflicts } = await assignStudentsToSlot(req.session.klasse, slotId, studentIds);

    const sessionResult = await pool.query(
      'INSERT INTO talking_sessions (slot_id, presenter_id, thema) VALUES ($1,NULL,$2) RETURNING id',
      [slotId, sessionThema]
    );
    const sessionId = sessionResult.rows[0].id;
    for (const uid of okIds) {
      await pool.query(
        // herkunft='zugewiesen': die Person ist dabei, hat aber nie zugestimmt - sonst
        // stünde in der Liste "zugesagt", obwohl sie nichts davon weiß.
        `INSERT INTO talking_invitations (session_id, listener_id, status, herkunft)
         VALUES ($1,$2,'angenommen','zugewiesen')`,
        [sessionId, uid]
      );
    }
    res.json({ ok: true, sessionId, assigned: okIds.length, conflicts });
  } catch (e) { serverfehler(req, res, e); }
});

// Lernbegleitung teilt einen freien TALK-Termin fest ein (Wunsch einer Kollegin, 2026-11-18): sie
// bestimmt, wer den Talk haelt - damit ist der Termin vergeben und kann nicht mehr von anderen
// gebucht werden. Wer mit vortraegt und wer zuhoert, traegt sie danach im Fenster "Beteiligte" ein
// (POST .../assign). Die Grenzen des Fachs gelten nur fuer Schueler:innen beim Buchen, der
// Zeitkonflikt auch hier. Rechte wie bei den anderen Zuweisungen (Klasse, keine Termin-Eigentuemerschaft).
router.post('/api/admin/talking-slots/:id/einteilen', requireAdmin, async (req, res) => {
  const uid = parseInt(req.body.userId);
  if (!uid) return res.status(400).json({ error: 'Bitte wählen, wer den Talk hält.' });
  const client = await verbindung(req, res);
  if (!client) return;
  try {
    await client.query('BEGIN');
    // Immer mit "return await fehler(...)" - wie beim Austauschen der buchenden Person.
    const fehler = async (code, text) => { await client.query('ROLLBACK'); return res.status(code).json({ error: text }); };
    const slot = await client.query(
      `SELECT id, typ, thema FROM talking_slots WHERE id=$1 AND klasse=$2 FOR UPDATE`, [req.params.id, req.session.klasse]);
    if (!slot.rows.length) return await fehler(404, 'Termin nicht gefunden');
    const sl = slot.rows[0];
    if ((sl.typ || 'talk') !== 'talk') return await fehler(400, 'Nur bei Talks - beim Fachbüro über „+ einladen“.');
    // Ein ausgeschriebenes Thema gilt, wenn nichts anderes kommt - wie beim Buchen.
    const thema = (req.body.thema || '').trim() || (sl.thema || '').trim();
    if (!thema) return await fehler(400, 'Bitte ein Thema angeben.');
    const schon = await client.query('SELECT 1 FROM talking_sessions WHERE slot_id=$1', [sl.id]);
    if (schon.rows.length) return await fehler(409, 'Termin bereits gebucht');
    const wer = await client.query(
      `SELECT id FROM users WHERE id=$1 AND role='student' AND klasse=$2 AND aktiv=true`, [uid, req.session.klasse]);
    if (!wer.rows.length) return await fehler(400, 'Ungültige Person');
    const konflikt = await hasScheduleConflict(uid, sl.id, client);
    if (konflikt)
      return await fehler(409, konfliktText(konflikt, 'Zeitkonflikt: Die Person hat zu dieser Uhrzeit schon einen anderen Termin.', 'die Person'));
    const s = await client.query(
      'INSERT INTO talking_sessions (slot_id, presenter_id, thema) VALUES ($1,$2,$3) RETURNING id', [sl.id, uid, thema]);
    await client.query('COMMIT');
    res.json({ ok: true, sessionId: s.rows[0].id });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    // Gleichzeitig gebucht (slot_id ist eindeutig) - wie beim Buchen durch Schueler:innen.
    if (e.code === '23505') return res.status(409).json({ error: 'Termin bereits gebucht' });
    serverfehler(req, res, e);
  } finally { client.release(); }
});

// Weitere Schüler:innen nachträglich zu einer bestehenden Session zuweisen (Talk oder Input),
// mit derselben Terminkonflikt-Prüfung + Feedback wie bei der Erstellung.
// Thema einer Buchung nachschaerfen (Lernbegleitung). Gesetzt hat es urspruenglich die
// buchende Person; die Lernbegleitung darf es praezisieren, ohne den Termin neu anzulegen.
// Die Berechtigung haengt am Termin, nicht an der Buchung - deshalb dieselbe Pruefung wie
// beim Verschieben (eigener Termin, oder Super-Admin).
// Ein Fachbuero fuer weitere Anmeldungen schliessen (oder wieder oeffnen). Der Termin
// bleibt bestehen; wer schon dabei ist, behaelt ihn. Nur Fachbueros - bei einem Talk
// gibt es nichts zu schliessen, der ist mit der Buchung ohnehin vergeben.
// Termin faellt aus, weil die Lernbegleitung krank ist (Nutzerwunsch 2026-11-19) - oder findet
// doch statt (ausfall:false). ganzerTag: alle Termine dieser Lernbegleitung an dem Tag mit. Jede
// Lernbegleitung des Tandems darf das - die kranke kann es ja gerade nicht. Termine mit einer
// Bewertung bleiben, wie sie sind (sonst verschwaenden Flammen still): einzeln 409, beim ganzen
// Tag uebersprungen und gemeldet. Buchungen bleiben stehen; sie zaehlen nur nirgends mehr.
router.post('/api/admin/talking-slots/:id/ausfall', requireAdmin, async (req, res) => {
  const an = req.body.ausfall !== false;
  const client = await verbindung(req, res);
  if (!client) return;
  try {
    await client.query('BEGIN');
    // Immer mit "return await fehler(...)" - wie beim Austauschen der buchenden Person.
    const fehler = async (code, text) => { await client.query('ROLLBACK'); return res.status(code).json({ error: text }); };
    const s = await client.query(`SELECT id, admin_id AS "adminId", to_char(datum,'YYYY-MM-DD') AS datum, gruppenarbeit
      FROM talking_slots WHERE id=$1 AND klasse=$2`, [req.params.id, req.session.klasse]);
    if (!s.rows.length) return await fehler(404, 'Nicht gefunden');
    const { adminId, datum } = s.rows[0];
    // Eine Gruppenarbeit ist nur der Raum, ohne Lernbegleitung (2026-12-03): sie faellt nicht aus,
    // wenn die Person krank ist, die sie angelegt hat - auch nicht mit dem ganzen Tag.
    if (an && s.rows[0].gruppenarbeit)
      return await fehler(400, '👥 Eine Gruppenarbeit hat keine Lernbegleitung – sie fällt nicht aus. Absagen: stornieren oder löschen.');
    const ganzerTag = !!req.body.ganzerTag && adminId != null;
    const r = await client.query(`
      SELECT s.id, ${TERMIN_BEWERTET_SQL} AS bewertet
      FROM talking_slots s LEFT JOIN talking_sessions ts ON ts.slot_id = s.id
      WHERE s.klasse=$1 AND ${ganzerTag ? 's.admin_id=$2 AND s.datum=$3::date AND NOT s.gruppenarbeit' : 's.id=$2'}
      ORDER BY s.uhrzeit, s.id FOR UPDATE OF s`,
      ganzerTag ? [req.session.klasse, adminId, datum] : [req.session.klasse, s.rows[0].id]);
    const bewertet = an ? r.rows.filter(x => x.bewertet).map(x => x.id) : [];
    const ids = r.rows.filter(x => !bewertet.includes(x.id)).map(x => x.id);
    if (!ganzerTag && bewertet.length)
      return await fehler(409, 'Hier ist schon jemand bewertet – erst die Bewertung zurücksetzen.');
    await client.query(
      `UPDATE talking_slots SET ausfall=$1, ausfall_am=$2, ausfall_von=$3 WHERE id = ANY($4::int[])`,
      an ? ['krank', new Date(), req.session.userId, ids] : [null, null, null, ids]);
    await client.query('COMMIT');
    res.json({ ok: true, anzahl: ids.length, uebersprungen: bewertet.length });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    serverfehler(req, res, e);
  } finally { client.release(); }
});

router.post('/api/admin/talking-slots/:id/geschlossen', requireAdmin, async (req, res) => {
  try {
    const geschlossen = req.body.geschlossen === true;
    const slot = await pool.query(
      'SELECT id, typ FROM talking_slots WHERE id=$1 AND klasse=$2',
      [req.params.id, req.session.klasse]
    );
    if (!slot.rows.length) return res.status(404).json({ error: 'Nicht gefunden' });
    if ((slot.rows[0].typ || 'talk') !== 'input')
      return res.status(400).json({ error: 'Nur Fachbüro-Termine lassen sich schließen.' });
    const may = await mayManageSlot(req, slot.rows[0].id);
    if (!may.ok) return res.status(may.status).json({ error: may.error });
    await pool.query('UPDATE talking_slots SET geschlossen=$1 WHERE id=$2', [geschlossen, slot.rows[0].id]);
    res.json({ ok: true, geschlossen });
  } catch (e) { serverfehler(req, res, e); }
});

router.post('/api/admin/talking-sessions/:id/thema', requireAdmin, async (req, res) => {
  try {
    const thema = (req.body.thema || '').trim();
    if (!thema) return res.status(400).json({ error: 'Bitte ein Thema angeben.' });
    const sess = await pool.query(`
      SELECT ts.id, ts.slot_id AS "slotId"
      FROM talking_sessions ts JOIN talking_slots sl ON sl.id = ts.slot_id
      WHERE ts.id=$1 AND sl.klasse=$2
    `, [req.params.id, req.session.klasse]);
    if (!sess.rows.length) return res.status(404).json({ error: 'Nicht gefunden' });
    const may = await mayManageSlot(req, sess.rows[0].slotId);
    if (!may.ok) return res.status(may.status).json({ error: may.error });
    await pool.query(
      'UPDATE talking_sessions SET thema=$1, admin_id=$2, updated_at=NOW() WHERE id=$3',
      [thema, req.session.userId, sess.rows[0].id]
    );
    res.json({ ok: true });
  } catch (e) { serverfehler(req, res, e); }
});

router.post('/api/admin/talking-sessions/:id/assign', requireAdmin, async (req, res) => {
  try {
    const { studentIds } = req.body;
    const sess = await pool.query(
      `SELECT ts.id, ts.slot_id AS "slotId", ts.presenter_id AS "presenterId", sl.typ
       FROM talking_sessions ts
       JOIN talking_slots sl ON sl.id = ts.slot_id WHERE ts.id=$1 AND sl.klasse=$2`,
      [req.params.id, req.session.klasse]
    );
    if (!sess.rows.length) return res.status(404).json({ error: 'Nicht gefunden' });
    const istTalk = (sess.rows[0].typ || 'talk') === 'talk';
    const rolle = req.body.rolle === 'vortrag' ? 'vortrag' : 'zuhoeren';
    if (rolle === 'vortrag' && !istTalk) return res.status(400).json({ error: 'Vortragende gibt es nur bei Talks.' });

    if (istTalk) {
      // Talk: die Lernbegleitung legt nachtraeglich fest, wer vortraegt und wer zuhoert - die
      // Grenzen des Fachs gelten nur fuer Schueler:innen beim Buchen. Die buchende Person bleibt,
      // wer schon auf der Liste steht, bekommt die gewuenschte Rolle (und gilt als dabei) - ausser
      // an der Zeile haengt schon eine Bewertung; die wird nie still umgedeutet.
      const presenterId = sess.rows[0].presenterId;
      const ids = (Array.isArray(studentIds) ? studentIds : []).map(Number).filter(id => id && id !== presenterId);
      const { okIds, conflicts } = await assignStudentsToSlot(req.session.klasse, sess.rows[0].slotId, ids);
      let assigned = 0;
      for (const uid of okIds) {
        const alt = await pool.query(
          `SELECT ti.id, ti.status, ti.rolle, ti.attended_status, u.username FROM talking_invitations ti
           JOIN users u ON u.id = ti.listener_id WHERE ti.session_id=$1 AND ti.listener_id=$2`, [req.params.id, uid]);
        if (!alt.rows.length) {
          // ON CONFLICT: kommt dieselbe Zuweisung doppelt (Doppelklick), gewinnt die erste -
          // die zweite endete sonst an der UNIQUE-Sperre mit "Serverfehler".
          const ein = await pool.query(
            `INSERT INTO talking_invitations (session_id, listener_id, status, herkunft, rolle)
             VALUES ($1,$2,'angenommen','zugewiesen',$3)
             ON CONFLICT (session_id, listener_id) DO NOTHING`, [req.params.id, uid, rolle]);
          if (ein.rowCount) assigned++;
          continue;
        }
        const z = alt.rows[0];
        if (z.rolle === rolle && z.status === 'angenommen') continue;
        if (z.attended_status !== 'ausstehend') {
          conflicts.push({ userId: uid, username: z.username, reason: 'schon bewertet - erst die Bewertung auf "ausstehend" zurücksetzen' });
          continue;
        }
        // Neue Rolle oder bisher nicht dabei: als von der Lernbegleitung eingeteilt markieren, damit
        // die Person den Hinweis "Deine Lernbegleitung hat dich eingeladen" (neu) bekommt.
        await pool.query(
          `UPDATE talking_invitations SET rolle=$1, status='angenommen', herkunft='zugewiesen',
                  gesehen_am=NULL, updated_at=NOW() WHERE id=$2`, [rolle, z.id]);
        assigned++;
      }
      return res.json({ ok: true, assigned, conflicts });
    }

    // Die buchende Person steht schon an der Buchung - nicht zusaetzlich als Teilnahme.
    const ohneBuchende = (Array.isArray(studentIds) ? studentIds : []).map(Number)
      .filter(id => id && id !== sess.rows[0].presenterId);
    const { okIds, conflicts } = await assignStudentsToSlot(req.session.klasse, sess.rows[0].slotId, ohneBuchende);
    for (const uid of okIds) {
      await pool.query(
        `INSERT INTO talking_invitations (session_id, listener_id, status, herkunft)
         VALUES ($1,$2,'angenommen','zugewiesen')
         ON CONFLICT (session_id, listener_id) DO NOTHING`,
        [req.params.id, uid]
      );
    }
    res.json({ ok: true, assigned: okIds.length, conflicts });
  } catch (e) { serverfehler(req, res, e); }
});

// Lernbegleitung tauscht die buchende Person eines Talks aus. Die Bewertung des Vortrags haengt
// an der Buchung - ist sie schon eingetragen, wuerde sie still auf die neue Person uebergehen;
// deshalb dann erst zuruecksetzen. Die bisherige Person traegt auf Wunsch weiter mit vor.
router.post('/api/admin/talking-sessions/:id/presenter', requireAdmin, async (req, res) => {
  const neuId = parseInt(req.body.userId);
  const altBleibt = req.body.altBleibt !== false;
  if (!neuId) return res.status(400).json({ error: 'Fehlende Angaben' });
  const client = await verbindung(req, res);
  if (!client) return;
  try {
    await client.query('BEGIN');
    const sess = await client.query(
      `SELECT ts.id, ts.slot_id AS "slotId", ts.presenter_id AS "presenterId", ts.presented_status AS "presentedStatus", sl.typ
       FROM talking_sessions ts JOIN talking_slots sl ON sl.id = ts.slot_id
       WHERE ts.id=$1 AND sl.klasse=$2 FOR UPDATE OF ts`, [req.params.id, req.session.klasse]);
    // Immer mit "return await fehler(...)" - sonst liefe das finally (release) vor dem ROLLBACK,
    // und ein Fehler beim ROLLBACK ginge am catch vorbei (unbehandelt -> Server-Prozess weg).
    const fehler = async (code, text) => { await client.query('ROLLBACK'); return res.status(code).json({ error: text }); };
    if (!sess.rows.length) return await fehler(404, 'Nicht gefunden');
    const s = sess.rows[0];
    if ((s.typ || 'talk') !== 'talk') return await fehler(400, 'Nur bei Talks.');
    if (s.presenterId === neuId) { await client.query('ROLLBACK'); return res.json({ ok: true }); }
    if (s.presentedStatus !== 'ausstehend')
      return await fehler(409, 'Der Vortrag ist schon bewertet - erst die Bewertung auf "ausstehend" zurücksetzen, sonst ginge sie auf die neue Person über.');
    const neu = await client.query(`SELECT id FROM users WHERE id=$1 AND role='student' AND klasse=$2`, [neuId, req.session.klasse]);
    if (!neu.rows.length) return await fehler(400, 'Ungültige Person');
    const zeile = await client.query(
      `SELECT id, status, attended_status FROM talking_invitations WHERE session_id=$1 AND listener_id=$2`, [s.id, neuId]);
    if (zeile.rows.length && zeile.rows[0].attended_status !== 'ausstehend')
      return await fehler(409, 'Für diese Person ist hier schon eine Bewertung eingetragen - erst zurücksetzen.');
    // Wer hier schon zugesagt hat, hat die Zeit frei - nur eingeladen (oder abgesagt) heisst das nicht.
    const zugesagt = zeile.rows.length && zeile.rows[0].status === 'angenommen';
    const konflikt = !zugesagt && await hasScheduleConflict(neuId, s.slotId, client);
    if (konflikt)
      return await fehler(409, konfliktText(konflikt, 'Zeitkonflikt: Die Person hat zu dieser Uhrzeit schon einen anderen Termin.', 'die Person'));
    // Die neue Person steht jetzt an der Buchung, nicht mehr auf der Liste.
    if (zeile.rows.length) await client.query('DELETE FROM talking_invitations WHERE id=$1', [zeile.rows[0].id]);
    await client.query('UPDATE talking_sessions SET presenter_id=$1 WHERE id=$2', [neuId, s.id]);
    if (s.presenterId && altBleibt) {
      await client.query(
        `INSERT INTO talking_invitations (session_id, listener_id, status, herkunft, rolle)
         VALUES ($1,$2,'angenommen','zugewiesen','vortrag')
         ON CONFLICT (session_id, listener_id) DO UPDATE SET rolle='vortrag', status='angenommen', updated_at=NOW()`,
        [s.id, s.presenterId]);
    }
    await client.query('COMMIT');
    res.json({ ok: true });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    serverfehler(req, res, e);
  } finally { client.release(); }
});

// Die buchende Person eines Talks war krank/entschuldigt (🤒, Wunsch einer Kollegin 2026-11-18):
// die erste weitere vortragende Person uebernimmt die Buchung - mit IHRER Bewertung, die von
// der Einladung an die Buchung umzieht (sie gehoert ihr, es geht nichts verloren). Die bisherige
// Person faellt ohne Spur heraus, wie beim × am Fachbuero. Traegt sonst niemand vor, faellt der
// Talk aus: 409 mit keinVortrag - die Seite bietet dann das Loeschen an. Mit Flammen (oder ○)
// am Vortrag bleibt alles stehen - ausser mit body.mitBewertung === true (2026-12-20, 🤒 =
// herausnehmen, auch nach einer Bewertung): dann geht die eigene Bewertung bewusst mit weg.
router.post('/api/admin/talking-sessions/:id/entschuldigt', requireAdmin, async (req, res) => {
  const client = await verbindung(req, res);
  if (!client) return;
  try {
    await client.query('BEGIN');
    // Immer mit "return await fehler(...)" - wie beim Austauschen der buchenden Person.
    const fehler = async (code, text, extra) => { await client.query('ROLLBACK'); return res.status(code).json({ error: text, ...extra }); };
    const sess = await client.query(
      `SELECT ts.id, ts.presented_status AS "presentedStatus", ts.presenter_id AS "presenterId", ${NACHBUCHEN_TERMIN_FELDER}
       FROM talking_sessions ts JOIN talking_slots sl ON sl.id = ts.slot_id
       WHERE ts.id=$1 AND sl.klasse=$2 FOR UPDATE OF ts`, [req.params.id, req.session.klasse]);
    if (!sess.rows.length) return await fehler(404, 'Nicht gefunden');
    const s = sess.rows[0];
    if ((s.typ || 'talk') !== 'talk') return await fehler(400, 'Nur bei Talks.');
    if (s.presentedStatus === 'erledigt' && !(req.body && req.body.mitBewertung === true))
      return await fehler(409, 'Der Vortrag ist schon bewertet - erst die Bewertung zurücksetzen.');
    // Wer mit vortraegt: zugesagt oder schon bewertet (wie TALK_MITVORTRAG_JSON, ohne Absagen).
    const nach = await client.query(
      `SELECT id, listener_id AS uid, attended_status AS status, pokale, quality_emoji AS emoji
       FROM talking_invitations
       WHERE session_id=$1 AND rolle='vortrag' AND status <> 'abgelehnt'
         AND (status='angenommen' OR attended_status <> 'ausstehend')
       ORDER BY id LIMIT 1 FOR UPDATE`, [s.id]);
    if (!nach.rows.length) return await fehler(409, 'Sonst trägt niemand vor - der Talk fällt aus.', { keinVortrag: true });
    const n = nach.rows[0];
    await client.query('DELETE FROM talking_invitations WHERE id=$1', [n.id]);
    await client.query(
      `UPDATE talking_sessions SET presenter_id=$1, presented_status=$2, pokale=$3, quality_emoji=$4, updated_at=NOW()
       WHERE id=$5`, [n.uid, n.status, n.pokale || 0, n.emoji, s.id]);
    // Mit "Bitte neu buchen" (2026-11-25): die bisher buchende Person sucht sich einen anderen Talk.
    if (req.body && req.body.nachbuchen === true && s.presenterId)
      await nachbuchenAnlegen(client, s, [{ uid: s.presenterId, rolle: 'vortrag' }], 'entschuldigt', req.session.userId);
    await client.query('COMMIT');
    res.json({ ok: true, neuId: n.uid });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    serverfehler(req, res, e);
  } finally { client.release(); }
});

// Lernbegleitung nimmt die buchende Person aus einem FACHBUERO (z.B. krank) - der Termin
// findet mit den anderen trotzdem statt, Thema und Teilnahmen bleiben. Ihr Anwesenheits-
// Eintrag haengt an der Buchung (presented_status) und faellt mit weg - wie das × bei einer
// Teilnahme ("ganz vom Termin nehmen, ohne Fehlzeit"). Bleibt niemand eingetragen, wird der
// Termin wieder frei (dropEmptySession). Bei Talks haengt am Vortrag die Bewertung - dort
// tauscht man die buchende Person aus (POST .../presenter).
router.delete('/api/admin/talking-sessions/:id/presenter', requireAdmin, async (req, res) => {
  try {
    const sess = await pool.query(
      `SELECT ts.id, ts.presenter_id AS "presenterId", sl.typ FROM talking_sessions ts
       JOIN talking_slots sl ON sl.id = ts.slot_id WHERE ts.id=$1 AND sl.klasse=$2`,
      [req.params.id, req.session.klasse]);
    if (!sess.rows.length) return res.status(404).json({ error: 'Nicht gefunden' });
    if ((sess.rows[0].typ || 'talk') !== 'input')
      return res.status(400).json({ error: 'Nur beim Fachbüro - bei einem Talk die buchende Person im Fenster "Beteiligte" austauschen.' });
    if (sess.rows[0].presenterId) {
      await pool.query(
        `UPDATE talking_sessions SET presenter_id=NULL, presented_status='ausstehend', pokale=0, quality_emoji=NULL
         WHERE id=$1`, [req.params.id]);
    }
    await dropEmptySession(Number(req.params.id));
    const bleibt = await pool.query('SELECT 1 FROM talking_sessions WHERE id=$1', [req.params.id]);
    res.json({ ok: true, frei: !bleibt.rows.length });
  } catch (e) { serverfehler(req, res, e); }
});

router.post('/api/admin/talking-sessions/:id/confirm-presented', requireAdmin, async (req, res) => {
  try {
    const { qualityEmoji } = req.body;
    if (!TALKING_STATUS_VALUES.includes(req.body.status)) return res.status(400).json({ error: 'Ungültiger Status' });
    if (qualityEmoji && !TALKING_QUALITY_EMOJIS.includes(qualityEmoji))
      return res.status(400).json({ error: 'Ungültiges Emoji' });
    const { status, pokale: pk } = talkErgebnis(req.body.status, req.body.pokale);
    // Das Emoji aendert sich nur, wenn es mitkommt: ein Klick auf die Flammen unter
    // "Noch zu bewerten" (oder ✗ in der Wochenleiste) laesst ein vergebenes Emoji stehen.
    // Am Fachbuero gibt es seit 2026-12-02 hoechstens EINE Flamme (besonders guter Beitrag), an
    // einer Gruppenarbeit keine (ohne Lernbegleitung, 2026-12-03); bei einem Format, das nicht
    // zaehlt, hoechstens die am Termin eingestellten (2026-12-04).
    const r = await pool.query(`
      UPDATE talking_sessions ts SET presented_status=$1,
        pokale = CASE WHEN sl.gruppenarbeit THEN 0 WHEN sl.typ = 'input' THEN LEAST($2::int, 1)
                      ELSE LEAST($2::int, ${SLOT_MAX_FLAMMEN_SQL('sl', true)}) END,
        quality_emoji = CASE WHEN $7 THEN $3 ELSE ts.quality_emoji END, admin_id=$4, updated_at=NOW()
      FROM talking_slots sl
      WHERE ts.slot_id = sl.id AND ts.id=$5 AND sl.klasse=$6
      RETURNING ts.id
    `, [status, pk, qualityEmoji || null, req.session.userId, req.params.id, req.session.klasse,
        talkFeldMit(req.body, 'qualityEmoji')]);
    if (!r.rows.length) return res.status(404).json({ error: 'Nicht gefunden' });
    res.json({ ok: true });
  } catch (e) { serverfehler(req, res, e); }
});

router.post('/api/admin/talking-invitations/:id/confirm-attended', requireAdmin, async (req, res) => {
  try {
    const { qualityEmoji } = req.body;
    if (!TALKING_STATUS_VALUES.includes(req.body.status)) return res.status(400).json({ error: 'Ungültiger Status' });
    if (qualityEmoji && !TALKING_QUALITY_EMOJIS.includes(qualityEmoji))
      return res.status(400).json({ error: 'Ungültiges Emoji' });
    // Zuhoeren bis 2 Flammen, ein Mit-Vortrag bis 4 (wie der Vortrag selbst) - bei einem Format, das
    // nicht zaehlt, bis zu den am Termin eingestellten. Flammen heissen "hat stattgefunden", das Emoji
    // aendert sich nur, wenn es mitkommt (siehe confirm-presented).
    const { status, pokale: pk } = talkErgebnis(req.body.status, req.body.pokale);
    const r = await pool.query(`
      UPDATE talking_invitations ti SET attended_status=$1,
        pokale=LEAST($2::int, CASE WHEN sl.gruppenarbeit THEN 0 WHEN sl.typ = 'input' THEN 1
                                   WHEN ti.rolle = 'vortrag' THEN ${SLOT_MAX_FLAMMEN_SQL('sl', true)}
                                   ELSE ${SLOT_MAX_FLAMMEN_SQL('sl', false)} END),
        quality_emoji = CASE WHEN $7 THEN $3 ELSE ti.quality_emoji END, admin_id=$4, updated_at=NOW()
      FROM talking_sessions ts, talking_slots sl
      WHERE ti.session_id = ts.id AND ts.slot_id = sl.id AND ti.id=$5 AND sl.klasse=$6
      RETURNING ti.id
    `, [status, pk, qualityEmoji || null, req.session.userId, req.params.id, req.session.klasse,
        talkFeldMit(req.body, 'qualityEmoji')]);
    if (!r.rows.length) return res.status(404).json({ error: 'Nicht gefunden' });
    res.json({ ok: true });
  } catch (e) { serverfehler(req, res, e); }
});

// Stornieren: die Buchung (samt Einladungen) ist weg, der Termin wird wieder frei. Seit 2026-11-25
// mit body.nachbuchen = [user-ids]: diese Beteiligten bekommen "Bitte neu buchen" (nur Talks).
// Als Transaktion, damit Stornieren und Aufforderung nur zusammen passieren.
router.delete('/api/admin/talking-sessions/:id', requireAdmin, async (req, res) => {
  const client = await verbindung(req, res);
  if (!client) return;
  try {
    await client.query('BEGIN');
    // Immer mit "return await fehler(...)" - siehe Presenter-Tausch.
    const fehler = async (code, text) => { await client.query('ROLLBACK'); return res.status(code).json({ error: text }); };
    const t = await client.query(`
      SELECT ${NACHBUCHEN_TERMIN_FELDER} FROM talking_sessions ts JOIN talking_slots sl ON sl.id = ts.slot_id
      WHERE ts.id=$1 AND sl.klasse=$2 FOR UPDATE OF ts`, [req.params.id, req.session.klasse]);
    if (!t.rows.length) return await fehler(404, 'Nicht gefunden');
    // Buchung gehört zum Slot - deshalb entscheidet dessen Lernbegleitung über das Stornieren.
    const may = await mayManageSlot(req, t.rows[0].slotId, client);
    if (!may.ok) return await fehler(may.status, may.error);
    const personen = await nachbuchenPersonen(client, t.rows[0], req.body && req.body.nachbuchen);
    await client.query('DELETE FROM talking_sessions WHERE id=$1', [t.rows[0].sessionId]);
    await nachbuchenAnlegen(client, t.rows[0], personen, 'storniert', req.session.userId);
    await client.query('COMMIT');
    res.json({ ok: true, nachbuchen: personen.length });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    serverfehler(req, res, e);
  } finally { client.release(); }
});

// "Bitte neu buchen": Schueler:in hat das Fenster gesehen - es kommt nicht wieder; der Hinweis
// oben in Meine Woche bleibt, bis neu gebucht ist.
router.post('/api/nachbuchen/:id/gesehen', requireLogin, async (req, res) => {
  try {
    await pool.query('UPDATE talk_nachbuchen SET gesehen_am = COALESCE(gesehen_am, NOW()) WHERE id=$1 AND user_id=$2',
      [req.params.id, req.session.userId]);
    res.json({ ok: true });
  } catch (e) { serverfehler(req, res, e); }
});
// Offene Aufforderungen eines Fachs fuer den Talks-Reiter ("📅 Sollen neu buchen").
router.get('/api/admin/nachbuchen', requireAdmin, async (req, res) => {
  try {
    res.json(await offeneNachbuchen(req.session.klasse, { subjectKey: req.query.subject || null }));
  } catch (e) { serverfehler(req, res, e); }
});
// Zuruecknehmen - wie die Infos darf das jede Lernbegleitung des Tandems.
router.delete('/api/admin/nachbuchen/:id', requireAdmin, async (req, res) => {
  try {
    const r = await pool.query('DELETE FROM talk_nachbuchen WHERE id=$1 AND klasse=$2 RETURNING id',
      [req.params.id, req.session.klasse]);
    if (!r.rows.length) return res.status(404).json({ error: 'Nicht gefunden' });
    res.json({ ok: true });
  } catch (e) { serverfehler(req, res, e); }
});

module.exports = router;
