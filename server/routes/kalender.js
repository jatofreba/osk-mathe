// Kalender: alle Termine der Klasse (Talks, Fachbüro, LZK, Deadlines, Veranstaltungen).
const router = require('express').Router();

const { pool } = require('../db');
const { serverfehler } = require('../lib/hilfen');
const { requireLogin } = require('../auth');
const { TALK_MITVORTRAG_JSON, SLOT_FORMAT_FELDER } = require('../lib/talks');
const { VERANSTALTUNG_FELDER } = require('../lib/konflikte');
const { LZK_FELDER } = require('../lib/lzk');
const { offeneNachbuchen } = require('../lib/nachbuchen');

// ── Kalender: alle Mathe-Termine der Klasse (Talks + Input + Deadlines) ─────────
// Klassenweit sichtbar (Lernbegleitung A sieht Slots von Lernbegleitung B). Pro Slot markiert,
// in welcher Rolle der/die anfragende User beteiligt ist (für Buchungs-/Antwort-Aktionen).
router.get('/api/calendar', requireLogin, async (req, res) => {
  try {
    const uid = req.session.userId;
    const [slots, deadlines, nurZugewiesen, lzkRows, vstRows, nachbuchen] = await Promise.all([
      pool.query(`
        SELECT s.id, s.typ, s.subject_id AS "subjectId", to_char(s.datum,'YYYY-MM-DD') AS datum, s.uhrzeit, s.dauer, s.ort, s.halbjahr,
               s.thema AS "slotThema", s.geschlossen, s.gruppenarbeit, ${SLOT_FORMAT_FELDER('s')},
               ts.id AS session_id, ts.thema, ts.presenter_id AS "presenterId", ts.presented_status AS "presentedStatus",
               ts.pokale, pu.username AS "presenterUsername",
               -- Gruppenarbeit: nur der Raum, ohne Lernbegleitung (2026-12-03) - der Name stuende
               -- sonst ueberall als "Lernbegleitung: ...". teacherId bleibt: wer sie angelegt hat,
               -- darf sie verwalten.
               CASE WHEN s.gruppenarbeit THEN NULL ELSE tu.username END AS "teacherUsername",
               s.admin_id AS "teacherId", s.ausfall,
               (SELECT ti.id FROM talking_invitations ti WHERE ti.session_id = ts.id AND ti.listener_id = $2) AS "myInvitationId",
               (SELECT ti.status FROM talking_invitations ti WHERE ti.session_id = ts.id AND ti.listener_id = $2) AS "myInvitationStatus",
               (SELECT ti.herkunft FROM talking_invitations ti WHERE ti.session_id = ts.id AND ti.listener_id = $2) AS "myInvitationHerkunft",
               (SELECT ti.gesehen_am IS NOT NULL FROM talking_invitations ti WHERE ti.session_id = ts.id AND ti.listener_id = $2) AS "myInvitationGesehen",
               (SELECT ti.rolle FROM talking_invitations ti WHERE ti.session_id = ts.id AND ti.listener_id = $2) AS "myInvitationRolle",
               COALESCE(json_agg(json_build_object('id', inv.id, 'listenerId', lu.id, 'username', lu.username, 'status', inv.status,
                 'herkunft', inv.herkunft, 'gesehen', inv.gesehen_am IS NOT NULL, 'attendedStatus', inv.attended_status,
                 'pokale', inv.pokale))
                 FILTER (WHERE inv.id IS NOT NULL AND inv.rolle <> 'vortrag'), '[]') AS invitees,
               ${TALK_MITVORTRAG_JSON} AS "coPresenters"
        FROM talking_slots s
        LEFT JOIN talking_sessions ts ON ts.slot_id = s.id
        LEFT JOIN users pu ON pu.id = ts.presenter_id
        LEFT JOIN users tu ON tu.id = s.admin_id
        LEFT JOIN talking_invitations inv ON inv.session_id = ts.id
        LEFT JOIN users lu ON lu.id = inv.listener_id
        WHERE s.klasse = $1
        GROUP BY s.id, ts.id, pu.username, tu.username
        ORDER BY s.datum, s.uhrzeit
      `, [req.session.klasse, uid]),
      pool.query(
        `SELECT id, to_char(datum,'YYYY-MM-DD') AS datum, titel FROM math_deadlines WHERE klasse=$1 ORDER BY datum`,
        [req.session.klasse]
      ),
      pool.query('SELECT id FROM subjects WHERE nur_zugewiesen = true'),
      // LZK: Schueler:innen nur die eigenen, Lernbegleitungen die ganze Lerngruppe -
      // sie sollen sehen, wer an welchem Tag eine LZK schreibt.
      req.session.role === 'admin'
        ? pool.query(`SELECT ${LZK_FELDER}, u.username FROM lzk l JOIN users u ON u.id = l.user_id
                      WHERE u.klasse=$1 AND u.role='student' AND u.aktiv=true`, [req.session.klasse])
        : pool.query(`SELECT ${LZK_FELDER} FROM lzk l WHERE l.user_id=$1`, [uid]),
      // Veranstaltungen (2026-11-18): Lernbegleitungen sehen alle des Tandems mit den Betroffenen,
      // Schueler:innen nur die, die sie betreffen - ohne die Namen der anderen.
      req.session.role === 'admin'
        ? pool.query(`SELECT ${VERANSTALTUNG_FELDER},
            COALESCE((SELECT json_agg(json_build_object('id', u.id, 'username', u.username) ORDER BY u.username)
              FROM veranstaltung_personen vp JOIN users u ON u.id = vp.user_id WHERE vp.veranstaltung_id = v.id), '[]') AS personen
            FROM veranstaltungen v WHERE v.klasse=$1 ORDER BY v.datum_von, v.von NULLS FIRST, v.id`, [req.session.klasse])
        : pool.query(`SELECT ${VERANSTALTUNG_FELDER} FROM veranstaltungen v WHERE v.klasse=$1
            AND (v.alle OR EXISTS (SELECT 1 FROM veranstaltung_personen vp WHERE vp.veranstaltung_id = v.id AND vp.user_id = $2))
            ORDER BY v.datum_von, v.von NULLS FIRST, v.id`, [req.session.klasse, uid]),
      // "Bitte neu buchen" (2026-11-25): Schueler:innen ihre offenen - Hinweis oben in Meine Woche.
      req.session.role === 'admin' ? [] : offeneNachbuchen(req.session.klasse, { uid }),
    ]);
    const nurZugewiesenIds = new Set(nurZugewiesen.rows.map(r => r.id));
    // Flammen anderer sehen nur Lernbegleitungen (2026-12-02: Fachbuero-Flammen in der Wochenleiste).
    const admin = req.session.role === 'admin';
    const rows = slots.rows.map(({ pokale, ...s }) => ({
      ...s,
      ...(admin ? { pokale } : {}),
      invitees: admin ? s.invitees : (s.invitees || []).map(({ pokale: _p, ...iv }) => iv),
      booked: !!s.session_id,
      mineAsPresenter: s.presenterId === uid,
      mineAsListener: !!s.myInvitationId,
      // Traegt mit vor (Einladung mit rolle='vortrag', nicht abgesagt). mineAsListener bleibt dabei
      // wahr - der Termin gehoert ihr, wie jeder, zu dem sie eingeladen ist.
      mineAsCoPresenter: s.myInvitationRolle === 'vortrag' && s.myInvitationStatus !== 'abgelehnt',
    })).filter(s => {
      // Serverseitig gefiltert, damit solche Termine gar nicht erst beim Browser
      // ankommen. Admins sehen weiterhin alles.
      if (req.session.role === 'admin') return true;
      // Wer schon dabei ist, behaelt seinen Termin in jedem Fall.
      if (s.mineAsPresenter || s.mineAsListener) return true;
      // Geschlossene Termine werden bewusst WEITER ausgeliefert: sie sollen in der
      // Wochenuebersicht stehen bleiben (man sieht, dass da etwas laeuft), nur eben
      // ohne Anmeldemoeglichkeit. Aus dem Tagesdetail fallen sie ueber die dortige
      // Regel "kein Knopf -> nicht auflisten" heraus.
      // Termine eines "nur zugewiesen"-Fachs (Lernberatung) vergibt die Lernbegleitung.
      return !nurZugewiesenIds.has(s.subjectId);
    });
    res.json({ slots: rows, deadlines: deadlines.rows, lzk: lzkRows.rows, veranstaltungen: vstRows.rows, nachbuchen });
  } catch (e) { serverfehler(req, res, e); }
});

module.exports = router;
