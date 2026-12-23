// Halbjahr-Übersicht (Lernbegleitung) und "Mein Halbjahr" (Schüler:innen).
const router = require('express').Router();

const { pool } = require('../db');
const { serverfehler } = require('../lib/hilfen');
const { requireLogin, requireAdmin } = require('../auth');
const { halbjahrForDate } = require('../lib/halbjahr');
const { TALKING_STATUS_VALUES } = require('../lib/talks');

// ── Halbjahr-Übersicht (Aktivitäten/Erfolge je Schüler:in und Halbjahr) ────────
// Bucketet Talks/Input (nach Slot-Datum), LZK (nach lzk.datum) und Stationsabschlüsse
// (nach station_events.completed_at) ins Halbjahr. Stationen erst ab Einführung des
// Loggings vorhanden (kein Altbestand). Lerntheke-Gesamtstand kommt separat aus /api/admin/students.
async function halbjahrOverview(klasse, onlyUid) {
  const uidFilter = onlyUid ? ' AND u.id = $2' : '';
  const params = onlyUid ? [klasse, onlyUid] : [klasse];
  // In der Tandem-Übersicht auf passiv gesetzte Schüler:innen tauchen in dieser Übersicht
  // gar nicht auf - genau wie in der Lerntheken-Übersicht (Nutzer-Vorgabe, mehrfach bestätigt).
  // NICHT entfernen: ohne diesen Filter stehen passive Personen wieder in allen Halbjahren.
  // Der Selbst-Aufruf (/api/my-halbjahr, onlyUid gesetzt) bleibt bewusst ausgenommen, sonst
  // wäre die eigene Karte nach dem Passiv-Setzen leer.
  const aktivFilter = onlyUid ? '' : ' AND u.aktiv=true';
  const [students, presented, attended, lzkRows, stationRows, subjectsRows] = await Promise.all([
    // Kursung je Fach gleich mitnehmen: sie gehört zur Einordnung einer Auswertung
    // ("G-Kurs und noch nichts gemacht" liest sich anders als "E-Kurs").
    pool.query(`SELECT u.id, u.username, u.created_at, u.passiv_seit,
                       (SELECT json_object_agg(s.key, usk.kurs)
                        FROM user_subject_kurs usk JOIN subjects s ON s.id = usk.subject_id
                        WHERE usk.user_id = u.id) AS subject_kurs
                FROM users u WHERE u.role='student' AND u.klasse=$1${aktivFilter}${onlyUid ? ' AND u.id=$2' : ''} ORDER BY u.username`, params),
    pool.query(`
      SELECT ts.presenter_id AS uid, sl.typ, sl.halbjahr, sl.subject_id AS "subjectId", to_char(sl.datum,'YYYY-MM-DD') AS datum, ts.presented_status AS status, ts.thema, ts.pokale,
             sl.zaehlt, sl.bezeichnung,
             (SELECT string_agg(cu.username, ', ' ORDER BY ci.id) FROM talking_invitations ci JOIN users cu ON cu.id = ci.listener_id
               WHERE ci.session_id = ts.id AND ci.rolle = 'vortrag'
                 AND (ci.status = 'angenommen' OR ci.attended_status <> 'ausstehend')) AS mit
      FROM talking_sessions ts JOIN talking_slots sl ON sl.id = ts.slot_id
      JOIN users u ON u.id = ts.presenter_id
      -- Ausgefallene Termine (Lernbegleitung krank) zaehlen nicht (2026-11-19), eine Gruppenarbeit
      -- (nur der Raum, ohne Lernbegleitung) ist keine Fachbuero-Teilnahme (2026-12-03) - auch nicht
      -- im Tool, das seine FB-Besuchsliste hieraus baut. Ein anderes Format statt "Talk", das nicht
      -- zaehlt (2026-12-03), kommt mit (zaehlt = false), landet aber nur in "formate" (siehe unten).
      WHERE u.klasse = $1${uidFilter} AND sl.ausfall IS NULL AND NOT sl.gruppenarbeit
    `, params),
    pool.query(`
      SELECT ti.listener_id AS uid, sl.typ, sl.halbjahr, sl.subject_id AS "subjectId", to_char(sl.datum,'YYYY-MM-DD') AS datum, ti.attended_status AS status, ti.status AS einladung, ts.thema, pu.username AS presenter, ti.pokale, ti.rolle,
             sl.zaehlt, sl.bezeichnung,
             (SELECT string_agg(cu.username, ', ' ORDER BY ci.id) FROM talking_invitations ci JOIN users cu ON cu.id = ci.listener_id
               WHERE ci.session_id = ts.id AND ci.rolle = 'vortrag' AND ci.listener_id <> ti.listener_id
                 AND (ci.status = 'angenommen' OR ci.attended_status <> 'ausstehend')) AS mit_andere
      FROM talking_invitations ti
      JOIN talking_sessions ts ON ts.id = ti.session_id
      JOIN talking_slots sl ON sl.id = ts.slot_id
      JOIN users u ON u.id = ti.listener_id
      -- LEFT JOIN: ein von der Lernbegleitung angelegtes Fachbuero hat keine
      -- vortragende Person (presenter_id IS NULL). Mit INNER JOIN fielen genau
      -- diese Teilnahmen lautlos aus der Auswertung.
      LEFT JOIN users pu ON pu.id = ts.presenter_id
      WHERE u.klasse = $1${uidFilter} AND sl.ausfall IS NULL AND NOT sl.gruppenarbeit
    `, params),
    pool.query(`
      SELECT l.user_id AS uid, l.lerntheke, l.typ, l.status, l.pokale, to_char(l.datum,'YYYY-MM-DD') AS datum,
             l.subject_id AS "subjectId", l.thema
      FROM lzk l JOIN users u ON u.id = l.user_id
      WHERE u.klasse = $1 AND l.datum IS NOT NULL AND l.anfrage IS NULL${uidFilter}
    `, params),
    pool.query(`
      SELECT se.user_id AS uid, se.progress_key, to_char(se.completed_at,'YYYY-MM-DD') AS datum
      FROM station_events se JOIN users u ON u.id = se.user_id
      WHERE u.klasse = $1${uidFilter}
    `, params),
    pool.query(`SELECT id, key, name, color, COALESCE(nur_zugewiesen, false) AS "nurZugewiesen" FROM subjects ORDER BY id`),
  ]);

  const subjectById = {};
  subjectsRows.rows.forEach(s => { subjectById[s.id] = s; });

  // Talks/Input werden dem ZUGEWIESENEN Halbjahr des Slots zugeordnet (talking_slots.halbjahr,
  // von der Lernbegleitung gesetzt - so zählt auch das Pokale-System). Input-Slots haben kein Halbjahr
  // -> Fallback aufs Datum. LZK/Stationen haben kein Halbjahr-Feld -> immer aus dem Datum.
  const slotHj = (r) => (r.halbjahr && String(r.halbjahr).trim()) ? String(r.halbjahr).trim() : halbjahrForDate(r.datum);
  const maxD = (a, b) => (!a ? b : !b ? a : (a > b ? a : b));
  const byUser = {};
  // Talks/Input werden zusätzlich nach Fach getrennt (bySubject) - LZK/Stationen bleiben fach-
  // unabhängig auf HJ-Ebene (die Lerntheken/LZK gibt es aktuell nur für Mathe).
  const ensure = (uid, hj) => {
    if (!byUser[uid]) byUser[uid] = {};
    if (!byUser[uid][hj]) byUser[uid][hj] = {
      stationsCompleted: 0, lzk: [], stationDetails: [],
      lastLzk: null, lastStation: null, lastActivity: null,
      bySubject: {},
    };
    return byUser[uid][hj];
  };
  const ensureSubject = (uid, hj, subjectId) => {
    const hjRow = ensure(uid, hj);
    const subj = subjectById[subjectId];
    const key = subj ? subj.key : 'unbekannt';
    if (!hjRow.bySubject[key]) hjRow.bySubject[key] = {
      subjectName: subj ? subj.name : 'Unbekannt', subjectColor: subj ? subj.color : '#94a3b8',
      talksPresented: 0, talksListened: 0, inputParticipated: 0, pokalePresented: 0, pokaleListened: 0,
      // Flammen fuer besonders gute Fachbuero-Beitraege (2026-12-02) - getrennt von den Talk-Flammen
      // (pokalePresented/-Listened), auf die das Tool seine Spalte "Flammen" baut.
      pokaleInput: 0,
      // Anwesenheit im Fachbuero: teilgenommen (inputParticipated = bestaetigt),
      // gefehlt, offen = Termin vorbei aber noch nicht eingetragen, und
      // upcoming = Termin steht noch bevor (angemeldet, aber noch keine Teilnahme).
      inputMissed: 0, inputOpen: 0, inputUpcoming: 0,
      talkDetails: [], inputDetails: [], lastTalk: null, lastInput: null,
    };
    return hjRow.bySubject[key];
  };
  const halbjahre = new Set();

  const heuteIso = new Date().toISOString().slice(0, 10);
  // Fachbuero und Lernberatung (seit 2026-10-04): wer eingetragen ist, hat teilgenommen - ab
  // dem Termintag, ohne dass die Lernbegleitung etwas bestaetigt. Wer entschuldigt fehlt, wird
  // ausgetragen (dann gibt es die Zeile nicht mehr); "hat unentschuldigt gefehlt" vermerkt die
  // Lernbegleitung ausdruecklich (nicht_erledigt) - das zaehlt als gefehlt, nicht als Teilnahme.
  // Absagen sind keine Teilnahme und stehen nicht in der Liste (offene Einladungen/Anfragen gibt
  // es beim Fachbuero nicht mehr - initDB macht Altfaelle zu Teilnahmen). Gemeldet wird der
  // wirksame Stand ('erledigt' = teilgenommen) - darauf baut auch das Tool seine FB-Besuchsliste.
  const fachbueroEingetragen = r => r.einladung === undefined     // buchende Person
    || r.einladung === 'angenommen' || (r.status && r.status !== 'ausstehend');
  const fabueEintragen = (r, rolle, extra) => {
    const hj = slotHj(r); if (!hj) return;
    if (!r.datum || !fachbueroEingetragen(r)) return;
    const s = ensureSubject(r.uid, hj, r.subjectId);
    let status = r.status;
    if (r.datum > heuteIso) s.inputUpcoming++;                                   // steht noch an
    else if (r.status === 'nicht_erledigt') s.inputMissed++;                     // unentschuldigt gefehlt
    else { s.inputParticipated++; status = 'erledigt'; }                        // eingetragen = teilgenommen
    // 🔥 nur an einer Teilnahme, die zaehlt (nicht an einer bevorstehenden).
    const flamme = status === 'erledigt' && r.datum <= heuteIso ? Math.min(1, r.pokale || 0) : 0;
    s.pokaleInput += flamme;
    halbjahre.add(hj);
    s.inputDetails.push({ datum: r.datum, role: rolle, thema: r.thema, status, pokale: flamme, ...extra });
    // "Zuletzt" heisst: hat stattgefunden (Fix 2026-12-04) - wie lastTalk. Ein kommendes oder
    // unentschuldigt verpasstes Fachbuero ist keine Aktivitaet; sonst stand unter der Zahl und bei
    // "zuletzt aktiv" ein Datum in der Zukunft.
    if (status === 'erledigt' && r.datum <= heuteIso) s.lastInput = maxD(s.lastInput, r.datum);
  };

  // Talks (seit 2026-11-18): in talkDetails steht JEDER Talk, auf dem die Person steht, mit
  // status erledigt / nicht_erledigt / ausstehend - ob ein ausstehender noch kommt oder schon
  // vorbei ist, entscheidet die Seite am Datum. So zeigt die Halbjahr-Uebersicht auch ✗ und
  // schon angemeldete Talks. Gezaehlt (talksPresented/-Listened, Flammen, lastTalk) wird weiter
  // nur, was stattgefunden hat - darauf bauen Sortierung, "ohne Aktivitaet" und das Tool.
  const talkEintragen = (r, role, extra) => {
    const hj = slotHj(r); if (!hj) return;
    halbjahre.add(hj);
    const s = ensureSubject(r.uid, hj, r.subjectId);
    const status = TALKING_STATUS_VALUES.includes(r.status) ? r.status : 'ausstehend';
    s.talkDetails.push({ datum: r.datum, role, thema: r.thema, pokale: r.pokale, status, ...extra });
    if (status !== 'erledigt') return;
    if (role === 'gehalten') { s.talksPresented++; s.pokalePresented += r.pokale || 0; }
    else { s.talksListened++; s.pokaleListened += r.pokale || 0; }
    s.lastTalk = maxD(s.lastTalk, r.datum);
  };
  // Eingeladene stehen erst mit ihrer Zusage auf dem Talk - oder sobald die Lernbegleitung
  // sie bewertet hat. Offene Einladungen und Absagen sind keine Anmeldung.
  const talkEinladungDabei = r => r.einladung === 'angenommen' || (r.status && r.status !== 'ausstehend');

  // Andere Formate, die nicht als Talk zaehlen (z.B. "Checkout", Wunsch einer Kollegin 2026-12-03):
  // getrennt von allem anderen in formate[uid][hj][Fach] - wie talkDetails, mit der Bezeichnung.
  // Bewusst NICHT in byHalbjahr: dort zaehlt nichts davon (Zaehler, lastActivity), und das Tool
  // legt je Halbjahr in byHalbjahr eine Zeile an - ein Halbjahr nur mit Checkouts waere eine Nullzeile.
  const formate = {};
  const formatEintragen = (r, role, extra) => {
    const hj = slotHj(r); if (!hj) return;
    halbjahre.add(hj);
    const subj = subjectById[r.subjectId];
    const fach = subj ? subj.key : 'unbekannt';
    const proPerson = formate[r.uid] || (formate[r.uid] = {});
    const proHj = proPerson[hj] || (proPerson[hj] = {});
    const liste = proHj[fach] || (proHj[fach] = []);
    const status = TALKING_STATUS_VALUES.includes(r.status) ? r.status : 'ausstehend';
    liste.push({ bezeichnung: r.bezeichnung || 'Format', datum: r.datum, role, thema: r.thema,
                 pokale: status === 'erledigt' ? (r.pokale || 0) : 0, status, ...extra });
  };
  // Ein Termin, der nicht zaehlt, ist immer ein anderes Format - ein Fachbuero kennt das nicht
  // (und stand vorher wegen "AND sl.zaehlt" gar nicht in der Auswertung; so bleibt es).
  const nichtZaehlend = r => r.zaehlt === false;

  presented.rows.forEach(r => {
    if (nichtZaehlend(r)) return r.typ === 'input' ? undefined : formatEintragen(r, 'gehalten', r.mit ? { mit: r.mit } : {});
    if (r.typ === 'input') return fabueEintragen(r, 'selbst gebucht', {});
    talkEintragen(r, 'gehalten', r.mit ? { mit: r.mit } : {});
  });
  attended.rows.forEach(r => {
    if (nichtZaehlend(r)) {
      if (r.typ === 'input' || !talkEinladungDabei(r)) return;
      if (r.rolle === 'vortrag') {
        const mit = [r.presenter, r.mit_andere].filter(Boolean).join(', ');
        return formatEintragen(r, 'gehalten', mit ? { mit } : {});
      }
      return formatEintragen(r, 'zugehört', { presenter: r.presenter });
    }
    // Mit-Vortrag: ein gehaltener Talk der Person, kein Zuhoeren.
    if (r.typ !== 'input' && r.rolle === 'vortrag') {
      if (!talkEinladungDabei(r)) return;
      const mit = [r.presenter, r.mit_andere].filter(Boolean).join(', ');
      return talkEintragen(r, 'gehalten', mit ? { mit } : {});
    }
    // "angemeldet" statt "teilgenommen": die Rolle sagt nur, dass die Person auf der
    // Liste steht. Ob sie da war, steht daneben im Status - "teilgenommen · noch offen"
    // las sich wie ein Widerspruch.
    if (r.typ === 'input') return fabueEintragen(r, 'angemeldet', { presenter: r.presenter });
    if (!talkEinladungDabei(r)) return;
    talkEintragen(r, 'zugehört', { presenter: r.presenter });
  });
  lzkRows.rows.forEach(r => {
    const hj = halbjahrForDate(r.datum); if (!hj) return;
    halbjahre.add(hj);
    const b = ensure(r.uid, hj);
    b.lzk.push({ lerntheke: r.lerntheke, typ: r.typ, status: r.status, pokale: r.pokale, datum: r.datum,
                 subjectId: r.subjectId, thema: r.thema });
    // Nur geschriebene LZK (Termin heute oder vorbei, auch noch ohne Ergebnis) - eine kommende ist
    // noch keine Aktivitaet (Fix 2026-12-04, sonst "zuletzt aktiv" in der Zukunft).
    if (r.datum <= heuteIso) b.lastLzk = maxD(b.lastLzk, r.datum);
  });
  stationRows.rows.forEach(r => {
    const hj = halbjahrForDate(r.datum); if (!hj) return;
    halbjahre.add(hj);
    const b = ensure(r.uid, hj);
    b.stationsCompleted++;
    b.stationDetails.push({ datum: r.datum, progress_key: r.progress_key });
    b.lastStation = maxD(b.lastStation, r.datum);
  });

  Object.values(byUser).forEach(hjMap => Object.values(hjMap).forEach(b => {
    const subjDates = Object.values(b.bySubject).flatMap(s => [s.lastTalk, s.lastInput]);
    b.lastActivity = [...subjDates, b.lastLzk, b.lastStation].reduce((a, c) => maxD(a, c), null);
    b.lzk.sort((x, y) => (y.datum || '').localeCompare(x.datum || ''));
    b.stationDetails.sort((x, y) => y.datum.localeCompare(x.datum));
    Object.values(b.bySubject).forEach(s => {
      s.talkDetails.sort((x, y) => y.datum.localeCompare(x.datum));
      s.inputDetails.sort((x, y) => y.datum.localeCompare(x.datum));
    });
  }));
  Object.values(formate).forEach(hjMap => Object.values(hjMap).forEach(proFach =>
    Object.values(proFach).forEach(l => l.sort((x, y) => y.datum.localeCompare(x.datum)))));

  return {
    halbjahre: [...halbjahre].sort().reverse(),
    subjects: subjectsRows.rows.map(s => ({ key: s.key, name: s.name, color: s.color })),
    // firstHalbjahr = Halbjahr der Account-Erstellung, lastHalbjahr = Halbjahr des Passiv-Setzens
    // (null solange aktiv). Das Frontend zeigt die Person nur in diesem Zeitraum an, statt sie
    // davor/danach als "nichts los" zu werten bzw. rückwirkend ganz verschwinden zu lassen.
    students: students.rows.map(s => ({
      id: s.id, username: s.username,
      firstHalbjahr: halbjahrForDate(s.created_at),
      lastHalbjahr: s.passiv_seit ? halbjahrForDate(s.passiv_seit) : null,
      subjectKurs: s.subject_kurs || {},
      byHalbjahr: byUser[s.id] || {},
      formate: formate[s.id] || {},
    })),
  };
}

router.get('/api/admin/halbjahr-uebersicht', requireAdmin, async (req, res) => {
  try { res.json(await halbjahrOverview(req.session.klasse)); }
  catch (e) { serverfehler(req, res, e); }
});

router.get('/api/my-halbjahr', requireLogin, async (req, res) => {
  try {
    const data = await halbjahrOverview(req.session.klasse, req.session.userId);
    const meRow = data.students[0] || { byHalbjahr: {}, subjectKurs: {} };
    res.json({ halbjahre: data.halbjahre, byHalbjahr: meRow.byHalbjahr,
               subjectKurs: meRow.subjectKurs || {}, formate: meRow.formate || {} });
  } catch (e) { serverfehler(req, res, e); }
});

module.exports = router;
