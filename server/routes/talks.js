// Talks und Fachbüro: buchen, einladen, zu-/absagen, bewerten, Beteiligte bearbeiten.
const router = require('express').Router();

const { pool, verbindung } = require('../db');
const { serverfehler } = require('../lib/hilfen');
const { requireLogin, requireAdmin } = require('../auth');
const { isoTagLokal, planStichtag, planFristText } = require('../lib/planung');
const { halbjahrForDate, halbjahrCountsForUser, buildTargetsResolver } = require('../lib/halbjahr');
const {
  mayManageSlot, TALK_MITVORTRAG_JSON, talkGrenzen, SLOT_FORMAT_FELDER, talkFormatLesen,
  talkZuhoerenZaehlt, computeTalkingTrophies, belegteMitbringende
} = require('../lib/talks');
const {
  parseUhrzeitMin, veranstaltungFuerAlle, tagKurz, hasScheduleConflict, zeitKonflikt, konfliktText,
  dropEmptySession
} = require('../lib/konflikte');
const { NACHBUCHEN_TERMIN_FELDER, nachbuchenAnlegen } = require('../lib/nachbuchen');
const { rueckgaengigMerken, rueckgaengigLesen, rueckgaengigVergessen } = require('../lib/rueckgaengig');

// ── Mathe-Talks ───────────────────────────────────────────────────────────────
// Schüler/geteilt
router.get('/api/classmates', requireLogin, async (req, res) => {
  try {
    const r = await pool.query(
      'SELECT id, username, created_at AS "createdAt" FROM users WHERE role=$1 AND klasse=$2 AND id != $3 AND aktiv=true ORDER BY username',
      ['student', req.session.klasse, req.session.userId]
    );
    res.json(r.rows);
  } catch (e) { serverfehler(req, res, e); }
});

router.get('/api/talking-slots/open', requireLogin, async (req, res) => {
  try {
    const typ = req.query.typ === 'input' ? 'input' : 'talk';
    const subjectKey = req.query.subject || 'mathe';
    const r = await pool.query(`
      SELECT s.id, s.datum, s.uhrzeit, s.ort, s.halbjahr, s.typ, s.dauer, s.subject_id AS "subjectId",
             s.thema AS "slotThema", s.gruppenarbeit, ${SLOT_FORMAT_FELDER('s')}
      FROM talking_slots s
      JOIN subjects sub ON sub.id = s.subject_id
      WHERE s.klasse=$1 AND s.typ=$2 AND sub.key=$3 AND s.datum >= CURRENT_DATE
        AND sub.nur_zugewiesen = false AND s.geschlossen = false
        AND NOT EXISTS (SELECT 1 FROM talking_sessions ts WHERE ts.slot_id=s.id)
      ORDER BY s.datum, s.uhrzeit
    `, [req.session.klasse, typ, subjectKey]);
    res.json(r.rows);
  } catch (e) { serverfehler(req, res, e); }
});

router.get('/api/talking-sessions/mine', requireLogin, async (req, res) => {
  try {
    const uid = req.session.userId;
    const subjectKey = req.query.subject || 'mathe';
    const [subjRes, targetRows, meRow] = await Promise.all([
      pool.query('SELECT id, pflicht_praesentieren AS "pflichtP", pflicht_zuhoeren AS "pflichtZ", COALESCE(nur_zugewiesen, false) AS "nurZugewiesen" FROM subjects WHERE key=$1', [subjectKey]),
      pool.query('SELECT subject_id, halbjahr, pflicht_praesentieren, pflicht_zuhoeren FROM subject_halbjahr_targets'),
      pool.query('SELECT created_at, passiv_seit FROM users WHERE id=$1', [uid]),
    ]);
    if (!subjRes.rows.length) return res.status(400).json({ error: 'Ungültiges Fach' });
    const subject = subjRes.rows[0];
    const myCreatedAt = meRow.rows[0] ? meRow.rows[0].created_at : null;
    const myPassivSeit = meRow.rows[0] ? meRow.rows[0].passiv_seit : null;
    const [presenting, invitations, slotHalbjahre, fabue, mitVortrag] = await Promise.all([
      pool.query(`
        SELECT ts.id, ts.thema, ts.presented_status AS "presentedStatus", ts.pokale, ts.quality_emoji AS "qualityEmoji",
               sl.datum, sl.uhrzeit, sl.ort, sl.halbjahr, ${SLOT_FORMAT_FELDER('sl')},
               COALESCE(json_agg(json_build_object(
                 'id', ti.id, 'listenerId', u.id, 'username', u.username,
                 'status', ti.status, 'herkunft', ti.herkunft, 'gesehen', ti.gesehen_am IS NOT NULL,
                 'attendedStatus', ti.attended_status,
                 'pokale', ti.pokale, 'qualityEmoji', ti.quality_emoji
               )) FILTER (WHERE ti.id IS NOT NULL AND ti.rolle <> 'vortrag'), '[]') AS invitees,
               ${TALK_MITVORTRAG_JSON} AS "coPresenters",
               -- Wer das Mit-Vortragen abgesagt hat: nur fuer die buchende Person, damit sie es
               -- sieht und die Zeile ausladen kann (sonst verschwaende die Person lautlos).
               COALESCE((SELECT json_agg(json_build_object('id', ai.id, 'userId', au.id, 'username', au.username) ORDER BY ai.id)
                 FROM talking_invitations ai JOIN users au ON au.id = ai.listener_id
                 WHERE ai.session_id = ts.id AND ai.rolle = 'vortrag' AND ai.status = 'abgelehnt'), '[]') AS "coPresentersAbgesagt"
        FROM talking_sessions ts
        JOIN talking_slots sl ON sl.id = ts.slot_id
        LEFT JOIN talking_invitations ti ON ti.session_id = ts.id
        LEFT JOIN users u ON u.id = ti.listener_id
        WHERE ts.presenter_id = $1 AND sl.typ = 'talk' AND sl.subject_id = $2 AND sl.ausfall IS NULL
        GROUP BY ts.id, sl.id
        ORDER BY sl.datum DESC, sl.uhrzeit
      `, [uid, subject.id]),
      pool.query(`
        SELECT ti.id, ti.status, ti.herkunft, (ti.gesehen_am IS NOT NULL) AS gesehen,
               ti.attended_status AS "attendedStatus", ti.pokale, ti.quality_emoji AS "qualityEmoji",
               ts.id AS session_id, ts.thema, ts.presented_status AS "presentedStatus",
               sl.datum, sl.uhrzeit, sl.ort, sl.halbjahr, ${SLOT_FORMAT_FELDER('sl')},
               pu.username AS presenter_username,
               COALESCE((SELECT json_agg(cu.username ORDER BY ci.id)
                 FROM talking_invitations ci JOIN users cu ON cu.id = ci.listener_id
                 WHERE ci.session_id = ts.id AND ci.rolle = 'vortrag' AND ci.status <> 'abgelehnt'), '[]') AS "coPresenterNames"
        FROM talking_invitations ti
        JOIN talking_sessions ts ON ts.id = ti.session_id
        JOIN talking_slots sl ON sl.id = ts.slot_id
        -- LEFT: ein vergangener Talk bleibt den Zuhoerenden, auch wenn das Konto der buchenden
        -- Person geloescht ist (presenter_id NULL, 2026-12-24).
        LEFT JOIN users pu ON pu.id = ts.presenter_id
        WHERE ti.listener_id = $1 AND sl.typ = 'talk' AND sl.subject_id = $2 AND ti.rolle <> 'vortrag' AND sl.ausfall IS NULL
        ORDER BY sl.datum DESC, sl.uhrzeit
      `, [uid, subject.id]),
      pool.query(`SELECT DISTINCT halbjahr FROM talking_slots WHERE klasse=$1 AND typ='talk' AND subject_id=$2 AND zaehlt`, [req.session.klasse, subject.id]),
      // Fachbüro-Termine BEWUSST getrennt von presenting/invitations: die beiden filtern hart
      // typ='talk', weil Fachbüros weder Flammen noch Pflicht-Vorgaben haben und die
      // Halbjahr-Rechnung sonst verfälschen würden. Für die Übersicht der Schüler:innen
      // sollen die Teilnahmen aber trotzdem sichtbar sein - deshalb dieses eigene Feld.
      // Nur zurückliegende Termine: ein noch bevorstehendes Fachbüro ist keine Teilnahme
      // (dieselbe Regel wie in halbjahrOverview()), eine Gruppenarbeit nie (2026-12-03).
      pool.query(`
        SELECT to_char(sl.datum,'YYYY-MM-DD') AS datum, sl.halbjahr, sl.uhrzeit, sl.ort,
               ts.thema, ts.presented_status AS status, 'selbst gebucht' AS rolle, ts.pokale
        FROM talking_sessions ts JOIN talking_slots sl ON sl.id = ts.slot_id
        WHERE ts.presenter_id = $1 AND sl.typ = 'input' AND sl.subject_id = $2 AND sl.datum <= CURRENT_DATE AND sl.ausfall IS NULL
          AND NOT sl.gruppenarbeit
        UNION ALL
        SELECT to_char(sl.datum,'YYYY-MM-DD') AS datum, sl.halbjahr, sl.uhrzeit, sl.ort,
               ts.thema, ti.attended_status AS status, 'angemeldet' AS rolle, ti.pokale
        FROM talking_invitations ti
        JOIN talking_sessions ts ON ts.id = ti.session_id
        JOIN talking_slots sl ON sl.id = ts.slot_id
        WHERE ti.listener_id = $1 AND sl.typ = 'input' AND sl.subject_id = $2 AND sl.datum <= CURRENT_DATE AND sl.ausfall IS NULL
          AND NOT sl.gruppenarbeit
          -- nur Eingetragene: offene Einladungen/Anfragen und Absagen sind keine Teilnahme
          AND (ti.status = 'angenommen' OR ti.attended_status <> 'ausstehend')
        ORDER BY datum DESC
      `, [uid, subject.id]),
      // Talks, bei denen die Person MIT vortraegt: Bewertung und Zusage stehen an ihrer
      // Einladung (rolle='vortrag'), die Liste der Zuhoerenden gehoert zur Buchung.
      pool.query(`
        SELECT ts.id, ts.thema, ti.attended_status AS "presentedStatus", ti.pokale, ti.quality_emoji AS "qualityEmoji",
               sl.datum, sl.uhrzeit, sl.ort, sl.halbjahr, ${SLOT_FORMAT_FELDER('sl')},
               true AS "alsMitVortrag", ti.id AS "meineEinladungId", ti.status AS "meinStatus",
               ts.presented_status AS "buchungStatus", pu.username AS "gebuchtVon",
               COALESCE((SELECT json_agg(json_build_object(
                   'id', li.id, 'listenerId', lu.id, 'username', lu.username,
                   'status', li.status, 'herkunft', li.herkunft, 'gesehen', li.gesehen_am IS NOT NULL,
                   'attendedStatus', li.attended_status, 'pokale', li.pokale, 'qualityEmoji', li.quality_emoji
                 ) ORDER BY li.id)
                 FROM talking_invitations li JOIN users lu ON lu.id = li.listener_id
                 WHERE li.session_id = ts.id AND li.rolle <> 'vortrag'), '[]') AS invitees,
               ${TALK_MITVORTRAG_JSON} AS "coPresenters"
        FROM talking_invitations ti
        JOIN talking_sessions ts ON ts.id = ti.session_id
        JOIN talking_slots sl ON sl.id = ts.slot_id
        LEFT JOIN users pu ON pu.id = ts.presenter_id
        WHERE ti.listener_id = $1 AND ti.rolle = 'vortrag' AND sl.typ = 'talk' AND sl.subject_id = $2 AND sl.ausfall IS NULL
        ORDER BY sl.datum DESC, sl.uhrzeit
      `, [uid, subject.id]),
    ]);

    // Mit-Vortrag zaehlt wie ein eigener Vortrag, sobald die Person zugesagt hat (oder die
    // Lernbegleitung schon bewertet hat) - wie beim Zuhoeren. Eine noch offene Einladung steht
    // getrennt in mitVortragOffen (zum Annehmen/Ablehnen), eine abgelehnte nirgends.
    const mitDabeiAlle = mitVortrag.rows.filter(r => r.meinStatus === 'angenommen' || r.presentedStatus !== 'ausstehend');
    // Die Einladung zum Mit-Vortrag braucht eine Antwort - auch bei einem Format, das nicht zaehlt.
    const mitVortragOffen = mitVortrag.rows.filter(r => r.meinStatus === 'eingeladen' && r.buchungStatus === 'ausstehend');
    // Anderes Format, das nicht zaehlt (2026-12-03): raus aus presenting/invitations - daran haengen
    // Flammen, Pflicht-Felder und die Startseite. Es kommt getrennt als `formate` (eigener Termin:
    // "👥 Einladen / ausladen" in Woche/Kalender, openEigenerTalk).
    const zaehltR = r => r.zaehlt !== false;
    const mitDabei = mitDabeiAlle.filter(zaehltR);
    // Stabil sortiert: ohne Mit-Vortraege bleibt die Reihenfolge exakt die der Abfrage.
    const allePraesentationen = [...presenting.rows.filter(zaehltR), ...mitDabei]
      .sort((a, b) => new Date(b.datum) - new Date(a.datum));
    const einladungen = invitations.rows.filter(zaehltR);
    const formate = {
      presenting: [...presenting.rows.filter(r => !zaehltR(r)), ...mitDabeiAlle.filter(r => !zaehltR(r))]
        .sort((a, b) => new Date(b.datum) - new Date(a.datum)),
      invitations: invitations.rows.filter(r => !zaehltR(r)),
    };

    const accepted = einladungen.filter(talkZuhoerenZaehlt);
    // Halbjahre vor der Account-Erstellung und nach dem Passiv-Setzen zählen nicht mit - sonst
    // hätte eine später dazugekommene Person von Anfang an ein unerreichbares Pflicht-Maximum,
    // und bei einer passiv gesetzten Person würde es mit jedem neuen Halbjahr weiterwachsen.
    const myHalbjahre = slotHalbjahre.rows.map(r => r.halbjahr)
      .filter(hj => halbjahrCountsForUser(hj, myCreatedAt, myPassivSeit));
    const trophies = computeTalkingTrophies(myHalbjahre, allePraesentationen, accepted,
      buildTargetsResolver(subject, targetRows.rows));

    res.json({
      presenting: allePraesentationen,
      invitations: einladungen,
      formate,
      // Fachbuero/Lernberatung: eingetragen = teilgenommen (siehe halbjahrOverview) - ausser
      // "unentschuldigt gefehlt".
      fabue: fabue.rows.map(f => ({ ...f, status: f.status === 'nicht_erledigt' ? 'nicht_erledigt' : 'erledigt' })),
      mitVortragOffen,
      trophies
    });
  } catch (e) { serverfehler(req, res, e); }
});

// Bucht einen offenen Termin: legt Session + Einladungen in einer Transaktion an,
// damit nie eine Session ohne eingeladene Personen übrig bleibt (die zweite Transaktion im Projekt
// ist lzkUnterSperre - LZK anlegen ohne Doppelte).
router.post('/api/talking-sessions', requireLogin, async (req, res) => {
  const { slotId, thema, inviteeIds } = req.body;
  if (!slotId) return res.status(400).json({ error: 'Fehlende Angaben' });
  // Weitere Vortragende (optional, je nach Fach). Wer mit vortraegt, hoert nicht zugleich zu.
  const mitIds = [...new Set((Array.isArray(req.body.coPresenterIds) ? req.body.coPresenterIds : []).map(Number))]
    .filter(id => id && id !== req.session.userId);
  const ids = [...new Set((Array.isArray(inviteeIds) ? inviteeIds : []).map(Number))]
    .filter(id => id && id !== req.session.userId && !mitIds.includes(id));

  const client = await verbindung(req, res);
  if (!client) return;
  try {
    await client.query('BEGIN');
    const slotCheck = await client.query(
      `SELECT sl.id, sl.typ, sl.thema, sl.geschlossen, COALESCE(sub.nur_zugewiesen, false) AS "nurZugewiesen",
              (sl.datum < CURRENT_DATE) AS vorbei
       FROM talking_slots sl LEFT JOIN subjects sub ON sub.id = sl.subject_id
       WHERE sl.id=$1 AND sl.klasse=$2`,
      [slotId, req.session.klasse]
    );
    if (!slotCheck.rows.length) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Termin nicht gefunden' });
    }
    // Lernberatung & Co. vergibt ausschliesslich die Lernbegleitung.
    if (slotCheck.rows[0].nurZugewiesen && req.session.role !== 'admin') {
      await client.query('ROLLBACK');
      return res.status(403).json({ error: 'Diesen Termin vergibt die Lernbegleitung.' });
    }
    // Fuer weitere Anmeldungen geschlossen - die Lernbegleitung darf weiterhin eintragen.
    if (slotCheck.rows[0].geschlossen && req.session.role !== 'admin') {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Dieser Termin nimmt keine weiteren Anmeldungen mehr an.' });
    }
    // Vergangene Termine sind fuer Schueler:innen zu - nachtraeglich buchen ergibt keinen
    // Sinn. Nachpflegen darf das nur die Lernbegleitung.
    if (slotCheck.rows[0].vorbei && req.session.role !== 'admin') {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Dieser Termin ist vorbei - sprich die Lernbegleitung an, wenn du nachgetragen werden willst.' });
    }
    // Ein ausgeschriebenes Thema gehört der Lernbegleitung - eine Buchung darf es nicht
    // überschreiben. Bei einem Fachbüro mit Thema wird deshalb gar nicht mehr gebucht,
    // sondern angefragt (POST /api/talking-slots/:id/request). Ein eigenes Thema setzen
    // Schüler:innen nur auf komplett freien Terminen.
    const slotThema = (slotCheck.rows[0].thema || '').trim();
    if (slotThema && (slotCheck.rows[0].typ || 'talk') === 'input' && req.session.role !== 'admin') {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Für dieses Fachbüro hat die Lernbegleitung schon ein Thema gesetzt - frage an, ob du mitmachen darfst.' });
    }
    const sessionThema = slotThema || (thema || '').trim();
    if (!sessionThema) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Fehlende Angaben' });
    }
    const istTalk = (slotCheck.rows[0].typ || 'talk') === 'talk';
    if (mitIds.length && !istTalk) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Gemeinsam vortragen gibt es nur bei Talks.' });
    }
    // Talks: so viele Vortragende und Zuhoerende, wie das Fach je Talk vorsieht (Standard 1-2 und
    // 2-5). Die Mindestzahl Zuhoerende hoechstens so gross wie die Zahl der Mitschueler:innen, die es
    // ueberhaupt gibt. Input ist Solo-buchbar (0 Eingeladene erlaubt). Gilt nur hier beim Buchen:
    // schon gebuchte Talks bleiben gueltig, auch wenn das Fach spaeter anders eingestellt wird.
    if (istTalk) {
      const g = await talkGrenzen(client, slotId);
      const vortragende = 1 + mitIds.length;
      if (vortragende > g.maxV || vortragende < g.minV) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: g.maxV === 1
          ? 'In diesem Fach hält eine Person den Talk allein.'
          : vortragende > g.maxV
            ? `Höchstens ${g.maxV} Personen tragen gemeinsam vor.`
            : `In diesem Fach tragen mindestens ${g.minV} Personen gemeinsam vor – wähle, mit wem du vorträgst.` });
      }
      const andere = await client.query(
        `SELECT count(*)::int AS n FROM users
         WHERE role='student' AND klasse=$1 AND aktiv=true AND NOT (id = ANY($2::int[]))`,
        [req.session.klasse, [req.session.userId, ...mitIds]]);
      // Ein anderes Format kann ohne Zuhoerende auskommen (minZ 0, 2026-12-03) - im Fach sind es
      // immer mindestens 1.
      const noetig = g.minZ <= 0 ? 0 : Math.max(1, Math.min(g.minZ, andere.rows[0].n));
      if (ids.length < noetig || ids.length > g.maxZ) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: ids.length > g.maxZ
          ? (g.maxZ <= 0 ? 'Zu diesem Termin lädt man niemanden zum Zuhören ein.' : `Höchstens ${g.maxZ} Personen zum Zuhören einladen.`)
          : noetig === 1 ? 'Für einen Talk mindestens eine Person zum Zuhören einladen.'
          : `Für einen Talk mindestens ${noetig} Personen zum Zuhören einladen.` });
      }
    }
    // Überschneidungsschutz: der/die Buchende darf zu dieser Zeit nicht schon belegt sein.
    const konflikt = await hasScheduleConflict(req.session.userId, slotId, client);
    if (konflikt) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: konfliktText(konflikt, 'Zeitkonflikt: Du hast zu dieser Uhrzeit bereits einen anderen Termin.') });
    }
    const alleIds = [...ids, ...mitIds];
    if (alleIds.length) {
      const validInvitees = await client.query(
        'SELECT id FROM users WHERE id = ANY($1) AND role=$2 AND klasse=$3',
        [alleIds, 'student', req.session.klasse]
      );
      if (validInvitees.rows.length !== alleIds.length) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'Ungültige eingeladene Person' });
      }
    }
    // Beim Talk sagen die Eingeladenen selbst zu (respond prueft dann ihre Zeit) - am Fachbuero nicht.
    const belegt = istTalk ? null : await belegteMitbringende(ids, slotId, client);
    if (belegt) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: belegt });
    }
    const sessionResult = await client.query(
      'INSERT INTO talking_sessions (slot_id, presenter_id, thema) VALUES ($1,$2,$3) RETURNING id',
      [slotId, req.session.userId, sessionThema]
    );
    const sessionId = sessionResult.rows[0].id;
    // Fachbüro: wer mitgebracht wird, ist dabei (seit 2026-10-04 ohne Zusage, austragen
    // kann man sich selbst). Bei Talks sagen die Eingeladenen zu oder ab.
    for (const listenerId of ids) {
      await client.query(
        'INSERT INTO talking_invitations (session_id, listener_id, status) VALUES ($1,$2,$3)',
        [sessionId, listenerId, istTalk ? 'eingeladen' : 'angenommen']
      );
    }
    // Weitere Vortragende werden gefragt wie alle anderen: sie sagen zu oder ab.
    for (const mitId of mitIds) {
      await client.query(
        `INSERT INTO talking_invitations (session_id, listener_id, rolle) VALUES ($1,$2,'vortrag')`,
        [sessionId, mitId]
      );
    }
    await client.query('COMMIT');
    res.json({ ok: true, sessionId });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    if (e.code === '23505') return res.status(409).json({ error: 'Termin bereits gebucht' });
    serverfehler(req, res, e);
  } finally {
    client.release();
  }
});

router.post('/api/talking-sessions/:id/invite', requireLogin, async (req, res) => {
  try {
    const { inviteeIds } = req.body;
    const mitIds = [...new Set((Array.isArray(req.body.coPresenterIds) ? req.body.coPresenterIds : []).map(Number))]
      .filter(id => id && id !== req.session.userId);
    if ((!Array.isArray(inviteeIds) || !inviteeIds.length) && !mitIds.length)
      return res.status(400).json({ error: 'Fehlende Angaben' });
    const session = await pool.query(
      `SELECT ts.id, ts.presented_status, ts.slot_id, sl.typ FROM talking_sessions ts
       JOIN talking_slots sl ON sl.id = ts.slot_id WHERE ts.id=$1 AND ts.presenter_id=$2`,
      [req.params.id, req.session.userId]
    );
    if (!session.rows.length) return res.status(404).json({ error: 'Nicht gefunden' });
    if (session.rows[0].presented_status !== 'ausstehend')
      return res.status(409).json({ error: 'Vortrag bereits bewertet, keine Einladungen mehr möglich' });
    const ids = [...new Set((Array.isArray(inviteeIds) ? inviteeIds : []).map(Number))]
      .filter(id => id && id !== req.session.userId && !mitIds.includes(id));
    if (!ids.length && !mitIds.length) return res.status(400).json({ error: 'Fehlende Angaben' });
    // Erst alles pruefen, dann schreiben - sonst bliebe bei einer ungueltigen Person eine halbe
    // Aenderung stehen. Die Grenzen des Fachs zaehlen, wer schon dabei ist (ohne Absagen).
    const istTalk = (session.rows[0].typ || 'talk') === 'talk';
    if (mitIds.length && !istTalk) return res.status(400).json({ error: 'Gemeinsam vortragen gibt es nur bei Talks.' });
    const bisher = await pool.query(
      `SELECT listener_id, status, rolle, attended_status FROM talking_invitations WHERE session_id=$1`, [req.params.id]);
    const aktiv = bisher.rows.filter(r => r.status !== 'abgelehnt');
    if (istTalk) {
      const g = await talkGrenzen(pool, session.rows[0].slot_id);
      const mitSchon = aktiv.filter(r => r.rolle === 'vortrag').length;
      if (mitIds.length && 1 + mitSchon + mitIds.length > g.maxV)
        return res.status(409).json({ error: g.maxV === 1 ? 'In diesem Fach hält eine Person den Talk allein.'
          : `Höchstens ${g.maxV} Personen tragen gemeinsam vor.` });
      const zuSchon = aktiv.filter(r => r.rolle !== 'vortrag').length;
      const zuNeu = ids.filter(id => !aktiv.some(r => r.listener_id === id)).length;
      if (zuNeu && zuSchon + zuNeu > g.maxZ)
        return res.status(409).json({ error: `Höchstens ${g.maxZ} Personen zum Zuhören – ${zuSchon} sind schon eingeladen.` });
    }
    // Wer schon auf der Liste steht (und nicht abgesagt hat), wird nicht zugleich Vortragende:r.
    const doppelt = mitIds.find(id => aktiv.some(r => r.listener_id === id));
    if (doppelt) return res.status(409).json({ error: 'Diese Person steht schon auf der Liste – erst ausladen.' });
    // Eine abgesagte Zeile wird unten neu gestellt - aber nie eine, an der schon eine Bewertung haengt.
    const bewertet = mitIds.find(id => bisher.rows.some(r => r.listener_id === id && r.attended_status !== 'ausstehend'));
    if (bewertet) return res.status(409).json({ error: 'Für diese Person ist hier schon eine Bewertung eingetragen.' });
    const alle = [...ids, ...mitIds];
    const validInvitees = await pool.query(
      'SELECT id FROM users WHERE id = ANY($1) AND role=$2 AND klasse=$3',
      [alle, 'student', req.session.klasse]
    );
    if (validInvitees.rows.length !== alle.length)
      return res.status(400).json({ error: 'Ungültige eingeladene Person' });
    const belegt = istTalk ? null
      : await belegteMitbringende(ids.filter(id => !aktiv.some(r => r.listener_id === id)), session.rows[0].slot_id);
    if (belegt) return res.status(409).json({ error: belegt });
    for (const mitId of mitIds) {
      // Hat schon einmal abgesagt: dieselbe Zeile neu stellen (UNIQUE je Buchung und Person).
      await pool.query(
        `INSERT INTO talking_invitations (session_id, listener_id, rolle) VALUES ($1,$2,'vortrag')
         ON CONFLICT (session_id, listener_id)
         DO UPDATE SET status='eingeladen', rolle='vortrag', updated_at=NOW()`,
        [req.params.id, mitId]);
    }
    for (const listenerId of ids) {
      // Wer abgesagt hat und neu eingeladen wird, wird auch wieder gefragt (bis 2026-12-23 blieb es
      // still bei der Absage, obwohl die Seite "eingeladen" meldete) - ausser es haengt eine Bewertung daran.
      await pool.query(
        `INSERT INTO talking_invitations AS ti (session_id, listener_id, status) VALUES ($1,$2,$3)
         ON CONFLICT (session_id, listener_id)
         DO UPDATE SET status=EXCLUDED.status, rolle='zuhoeren', herkunft='selbst', gesehen_am=NULL, updated_at=NOW()
         WHERE ti.status='abgelehnt' AND ti.attended_status='ausstehend'`,
        [req.params.id, listenerId, istTalk ? 'eingeladen' : 'angenommen']
      );
    }
    res.json({ ok: true });
  } catch (e) { serverfehler(req, res, e); }
});

// Presenter lädt eine bereits eingeladene Person wieder aus (solange noch nichts bewertet wurde).
router.delete('/api/talking-invitations/:id', requireLogin, async (req, res) => {
  try {
    const inv = await pool.query(
      `SELECT ti.id, ti.attended_status, ts.presented_status, ts.presenter_id
       FROM talking_invitations ti JOIN talking_sessions ts ON ts.id = ti.session_id
       WHERE ti.id=$1`,
      [req.params.id]
    );
    if (!inv.rows.length) return res.status(404).json({ error: 'Nicht gefunden' });
    const row = inv.rows[0];
    if (row.presenter_id !== req.session.userId) return res.status(403).json({ error: 'Kein Zugriff' });
    if (row.presented_status !== 'ausstehend')
      return res.status(409).json({ error: 'Vortrag bereits bewertet, Einladungen können nicht mehr geändert werden' });
    if (row.attended_status !== 'ausstehend')
      return res.status(409).json({ error: 'Teilnahme bereits bewertet, kann nicht mehr entfernt werden' });
    await pool.query('DELETE FROM talking_invitations WHERE id=$1', [req.params.id]);
    res.json({ ok: true });
  } catch (e) { serverfehler(req, res, e); }
});

// Admin entfernt nachträglich eine Person aus einem Talk (Zuhören) oder Input (Teilnahme) - z.B.
// wenn jemand versehentlich zugewiesen wurde. Gleiche Bewertungs-Guards wie beim Presenter-Auslad-
// Endpunkt oben, zusätzlich auf die eigene Klasse gescoped (Admins verwalten nur ihre Klasse).
// Mit body.nachbuchen === true (🤒, seit 2026-11-25, nur Talks) bekommt die Person "Bitte neu
// buchen" - deshalb als Transaktion: Austragen und Aufforderung nur zusammen.
// Seit 2026-12-20 (🤒 = herausnehmen, auch nach einer Bewertung): body.mitBewertung === true
// nimmt eine bewertete Talk-Zeile trotzdem heraus - die Seite hat vorher gesagt, dass die
// Bewertung mit weggeht. Ohne "Bitte neu buchen" kommt bei Talks eine Marke "rueckgaengig"
// zurueck: POST .../zurueck stellt die Zeile damit genau wieder her.
router.delete('/api/admin/talking-invitations/:id', requireAdmin, async (req, res) => {
  const client = await verbindung(req, res);
  if (!client) return;
  try {
    await client.query('BEGIN');
    // Immer mit "return await fehler(...)" - siehe Presenter-Tausch.
    const fehler = async (code, text) => { await client.query('ROLLBACK'); return res.status(code).json({ error: text }); };
    const inv = await client.query(
      `SELECT ti.id, ti.attended_status, ti.listener_id AS uid, ti.rolle, ts.presented_status, ${NACHBUCHEN_TERMIN_FELDER}
       FROM talking_invitations ti
       JOIN talking_sessions ts ON ts.id = ti.session_id
       JOIN talking_slots sl ON sl.id = ts.slot_id
       WHERE ti.id=$1 FOR UPDATE OF ti`,
      [req.params.id]
    );
    if (!inv.rows.length) return await fehler(404, 'Nicht gefunden');
    const row = inv.rows[0];
    if (row.klasse !== req.session.klasse) return await fehler(403, 'Kein Zugriff');
    // Der Schutz "schon bewertet" gilt nur fuer TALKS: dort haengen an der Bewertung
    // Flammen, die beim Loeschen lautlos verschwaenden. Am Fachbuero gibt es keine
    // Flammen - der Haken ist reine Anwesenheit und muss korrigierbar bleiben, auch
    // wenn schon "da gewesen" oder "gefehlt" eingetragen ist.
    // Dass der Vortrag der buchenden Person schon bewertet ist, sperrt nichts: nachtraeglich
    // korrigieren, wer dabei war, soll gehen - geschuetzt ist nur die eigene Bewertung der Zeile.
    // Ein ✗ (nicht_erledigt) traegt nie Flammen (talkErgebnis) und sperrt deshalb nicht: wer
    // krank war und versehentlich ✗ bekam, kommt mit 🤒 trotzdem heraus (2026-11-18).
    const istTalk = (row.typ || 'talk') === 'talk';
    const mitBewertung = !!(req.body && req.body.mitBewertung === true);
    if ((row.typ || 'talk') !== 'input' && row.attended_status === 'erledigt' && !mitBewertung)
      return await fehler(409, 'Teilnahme bereits bewertet, kann nicht mehr entfernt werden - erst die Bewertung auf "ausstehend" zurücksetzen');
    const weg = await client.query('DELETE FROM talking_invitations WHERE id=$1 RETURNING *', [row.id]);
    const nachbuchen = !!(req.body && req.body.nachbuchen === true && istTalk);
    if (nachbuchen)
      await nachbuchenAnlegen(client, row, [{ uid: row.uid, rolle: row.rolle === 'vortrag' ? 'vortrag' : 'zuhoeren' }],
        'entschuldigt', req.session.userId);
    await client.query('COMMIT');
    // Ohne vortragende Person und ohne verbliebene Teilnehmende hängt am Termin nichts
    // mehr - dann wird er wieder frei, statt als leere Buchung stehen zu bleiben.
    await dropEmptySession(row.sessionId, client);
    // Mit "Bitte neu buchen" kein Rueckgaengig - sonst bliebe die Aufforderung stehen.
    const rueckgaengig = istTalk && !nachbuchen
      ? rueckgaengigMerken({ zeile: weg.rows[0], klasse: req.session.klasse, von: req.session.userId }) : null;
    res.json({ ok: true, rueckgaengig });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    serverfehler(req, res, e);
  } finally { client.release(); }
});

// ↩ Rueckgaengig nach dem Herausnehmen (2026-12-20): stellt die Zeile aus der Marke genau wieder
// her - mit derselben id (das Arbeitsstaende-Tool erkennt Talks an ihr), Rolle, Zusage, Bewertung
// und Emoji. Nur wer herausgenommen hat, und nur einmal; die Daten kommen nie von der Seite.
router.post('/api/admin/talking-invitations/zurueck', requireAdmin, async (req, res) => {
  try {
    const marke = req.body && req.body.marke;
    const gemerkt = rueckgaengigLesen(marke);
    if (!gemerkt) return res.status(410).json({ error: 'Rückgängig geht nicht mehr - bitte über „👥 Beteiligte bearbeiten“ wieder eintragen.' });
    if (gemerkt.klasse !== req.session.klasse || gemerkt.von !== req.session.userId) return res.status(403).json({ error: 'Kein Zugriff' });
    const z = gemerkt.zeile;
    const sess = await pool.query('SELECT presenter_id AS "presenterId" FROM talking_sessions WHERE id=$1', [z.session_id]);
    if (!sess.rows.length) {
      rueckgaengigVergessen(marke);
      return res.status(410).json({ error: 'Den Termin gibt es nicht mehr.' });
    }
    if (sess.rows[0].presenterId === z.listener_id) {
      rueckgaengigVergessen(marke);
      return res.status(409).json({ error: 'Die Person bucht diesen Talk inzwischen selbst.' });
    }
    // Spaltennamen aus der geloeschten Zeile selbst (RETURNING *) - so kommt jede Spalte zurueck,
    // auch eine spaeter neu angelegte.
    const spalten = Object.keys(z);
    const r = await pool.query(
      `INSERT INTO talking_invitations (${spalten.map(sp => '"' + sp + '"').join(', ')})
       VALUES (${spalten.map((_, i) => '$' + (i + 1)).join(', ')})
       ON CONFLICT DO NOTHING RETURNING id`, spalten.map(sp => z[sp]));
    rueckgaengigVergessen(marke);
    if (!r.rows.length) return res.status(409).json({ error: 'Die Person steht schon wieder in diesem Talk.' });
    res.json({ ok: true, id: r.rows[0].id });
  } catch (e) { serverfehler(req, res, e); }
});

// Annehmen/Ablehnen geht nur, solange die TS des Presenters noch nicht bewertet wurde (presented_status
// 'ausstehend'). Danach entscheidet ausschließlich die Zuhören-Bewertung der Lernbegleitung (attended_status),
// ob die Person teilgenommen hat - das nachträgliche Ablehnen einer bereits stattgefundenen TS ergibt keinen Sinn.
// Schüler:in macht bei einem Fachbüro mit. Seit 2026-10-04 ohne Zusage der Lernbegleitung:
// wer eingetragen ist, hat teilgenommen - wer doch nicht da war, nimmt die Lernbegleitung
// heraus (bis dahin hiess das "Mitmachen anfragen" und ergab eine Zeile 'angefragt').
// Bewusst nur für Fachbüros: bei Talks lädt die vortragende Person ein. Einstieg ist der
// SLOT, nicht die Session: Auch ein noch ungebuchter Termin kann bereits ein ausgeschriebenes
// Thema haben. Dann gehört das Thema der Lernbegleitung, gebucht wird er nicht mehr, und die
// Runde entsteht mit der ersten Person, die mitmacht - ohne vortragende Person, genau wie bei
// einer Zuweisung durch die Lernbegleitung.
router.post('/api/talking-slots/:id/request', requireLogin, async (req, res) => {
  try {
    if (req.session.role !== 'student') return res.status(403).json({ error: 'Nur Schüler:innen können mitmachen' });
    const slotRes = await pool.query(`
      SELECT sl.id, sl.typ, sl.thema, sl.geschlossen, sl.gruppenarbeit, COALESCE(sub.nur_zugewiesen, false) AS "nurZugewiesen",
             (sl.datum < CURRENT_DATE) AS vorbei,
             ts.id AS "sessionId", ts.presenter_id AS "presenterId", ts.presented_status AS "presentedStatus"
      FROM talking_slots sl
      LEFT JOIN subjects sub ON sub.id = sl.subject_id
      LEFT JOIN talking_sessions ts ON ts.slot_id = sl.id
      WHERE sl.id=$1 AND sl.klasse=$2
    `, [req.params.id, req.session.klasse]);
    if (!slotRes.rows.length) return res.status(404).json({ error: 'Termin nicht gefunden' });
    const s = slotRes.rows[0];
    if ((s.typ || 'talk') !== 'input') return res.status(400).json({ error: 'Anfragen gibt es nur bei Fachbüro-Terminen' });
    // Zu einer Lernberatung meldet man sich nicht selbst an.
    if (s.nurZugewiesen) return res.status(403).json({ error: 'Diesen Termin vergibt die Lernbegleitung.' });
    if (s.geschlossen) return res.status(409).json({ error: 'Dieser Termin nimmt keine weiteren Anmeldungen mehr an.' });
    // Nach dem Termin gibt es nichts mehr anzufragen - wer doch da war, wird von der
    // Lernbegleitung nachgetragen.
    if (s.vorbei) return res.status(409).json({ error: 'Dieser Termin ist vorbei - sprich die Lernbegleitung an, wenn du nachgetragen werden willst.' });
    // Kein "schon abgeschlossen" mehr ueber presented_status: beim Fachbuero bestaetigt niemand
    // mehr eine Anwesenheit - geschlossen und vorbei (oben) entscheiden allein.
    if (s.presenterId === req.session.userId) return res.status(409).json({ error: 'Du hast diesen Termin selbst gebucht' });
    const slotThema = (s.thema || '').trim();
    // Ein ganz freier Termin (weder Thema noch Session) wird gebucht, nicht angefragt.
    if (!s.sessionId && !slotThema) return res.status(400).json({ error: 'Dieser Termin ist noch ganz frei - du kannst ihn direkt buchen.' });

    let vorhanden = null;
    if (s.sessionId) {
      const existing = await pool.query(
        'SELECT id, status FROM talking_invitations WHERE session_id=$1 AND listener_id=$2',
        [s.sessionId, req.session.userId]
      );
      vorhanden = existing.rows[0] || null;
      if (vorhanden && vorhanden.status === 'angenommen')
        return res.status(409).json({ error: 'Du bist bei diesem Termin schon eingetragen' });
    }
    // Gruppenarbeit (2026-12-02): gebucht gehoert sie einer Gruppe - per "Mitmachen" kommt nur, wer
    // schon auf ihrer Liste steht (z.B. eine alte Absage). Wer sich selbst ausgetragen hat (Zeile
    // geloescht), laesst sich von der buchenden Person oder der Lernbegleitung wieder eintragen.
    if (s.gruppenarbeit && s.sessionId && !vorhanden)
      return res.status(409).json({ error: '👥 Diese Gruppenarbeit hat schon eine Gruppe gebucht.' });
    const konflikt = await hasScheduleConflict(req.session.userId, s.id);
    if (konflikt)
      return res.status(409).json({ error: konfliktText(konflikt, 'Zeitkonflikt: Du hast zu dieser Uhrzeit schon einen Termin') });
    // Eine alte Anfrage, eine offene Einladung oder eine Absage wird zur Teilnahme.
    if (vorhanden) {
      await pool.query(`UPDATE talking_invitations SET status='angenommen', updated_at=NOW() WHERE id=$1`, [vorhanden.id]);
      return res.json({ ok: true });
    }

    let sessionId = s.sessionId;
    if (!sessionId) {
      // slot_id ist UNIQUE: fragen zwei Personen gleichzeitig an, gewinnt ein INSERT und das
      // andere bekommt über den Konflikt dieselbe Session-ID zurück (statt eines 500ers).
      const ins = await pool.query(
        `INSERT INTO talking_sessions (slot_id, presenter_id, thema) VALUES ($1,NULL,$2)
         ON CONFLICT (slot_id) DO UPDATE SET slot_id = EXCLUDED.slot_id RETURNING id`,
        [s.id, slotThema]
      );
      sessionId = ins.rows[0].id;
    }
    await pool.query(
      `INSERT INTO talking_invitations (session_id, listener_id, status) VALUES ($1,$2,'angenommen')
       ON CONFLICT (session_id, listener_id) DO NOTHING`,
      [sessionId, req.session.userId]
    );
    res.json({ ok: true });
  } catch (e) { serverfehler(req, res, e); }
});

// Lernbegleitung entscheidet über eine Anfrage: zusagen (-> 'angenommen') oder ablehnen
// (Zeile wird gelöscht, damit die Person bei Bedarf erneut anfragen kann).
router.post('/api/admin/talking-invitations/:id/decide', requireAdmin, async (req, res) => {
  try {
    const { accept } = req.body;
    if (typeof accept !== 'boolean') return res.status(400).json({ error: 'Ungültig' });
    const inv = await pool.query(`
      SELECT ti.id, ti.status, ti.listener_id AS "listenerId", ts.id AS "sessionId", ts.slot_id AS "slotId", lu.username
      FROM talking_invitations ti
      JOIN talking_sessions ts ON ts.id = ti.session_id
      JOIN talking_slots sl ON sl.id = ts.slot_id
      JOIN users lu ON lu.id = ti.listener_id
      WHERE ti.id=$1 AND sl.klasse=$2
    `, [req.params.id, req.session.klasse]);
    if (!inv.rows.length) return res.status(404).json({ error: 'Nicht gefunden' });
    const row = inv.rows[0];
    if (row.status !== 'angefragt') return res.status(409).json({ error: 'Das ist keine offene Anfrage' });

    if (!accept) {
      await pool.query('DELETE FROM talking_invitations WHERE id=$1', [req.params.id]);
      // War das die einzige Anfrage an einem nur ausgeschriebenen Fachbüro, ist der Termin
      // danach wieder frei - sonst blockierte ihn eine abgelehnte Anfrage dauerhaft.
      await dropEmptySession(row.sessionId);
      return res.json({ ok: true, accepted: false });
    }
    const konflikt = await hasScheduleConflict(row.listenerId, row.slotId);
    if (konflikt)
      return res.status(409).json({ error: konfliktText(konflikt, `Zeitkonflikt: ${row.username} hat zu dieser Uhrzeit inzwischen einen anderen Termin`, row.username) });
    await pool.query(`UPDATE talking_invitations SET status='angenommen', updated_at=NOW() WHERE id=$1`, [req.params.id]);
    res.json({ ok: true, accepted: true });
  } catch (e) { serverfehler(req, res, e); }
});

// Schüler:in trägt sich selbst wieder aus einem Fachbüro aus (seit 2026-10-04: Mitmachen
// geht ohne Zusage, also muss man es auch selbst zurücknehmen können) - oder zieht eine
// alte, noch offene Anfrage zurück. Die Zeile wird gelöscht, damit man später wieder
// mitmachen kann. Nur bis zum Termintag und nur, was man selbst eingetragen hat bzw.
// wozu man mitgebracht wurde: eine Zuweisung der Lernbegleitung bleibt (dafür gibt es das
// Gespräch), und bei Talks wird eine Einladung beantwortet (respond), nicht zurückgezogen.
router.post('/api/talking-invitations/:id/withdraw', requireLogin, async (req, res) => {
  try {
    const inv = await pool.query(`
      SELECT ti.id, ti.status, ti.herkunft, ts.id AS "sessionId", sl.typ,
             COALESCE(sub.nur_zugewiesen, false) AS "nurZugewiesen", (sl.datum < CURRENT_DATE) AS vorbei
      FROM talking_invitations ti
      JOIN talking_sessions ts ON ts.id = ti.session_id
      JOIN talking_slots sl ON sl.id = ts.slot_id
      LEFT JOIN subjects sub ON sub.id = sl.subject_id
      WHERE ti.id=$1 AND ti.listener_id=$2 AND sl.klasse=$3
    `, [req.params.id, req.session.userId, req.session.klasse]);
    if (!inv.rows.length) return res.status(404).json({ error: 'Nicht gefunden' });
    const z = inv.rows[0];
    const fachbueroDabei = z.typ === 'input' && !z.nurZugewiesen && z.status === 'angenommen' && z.herkunft !== 'zugewiesen';
    if (z.status !== 'angefragt' && !fachbueroDabei)
      return res.status(409).json({ error: 'Das kannst du nicht selbst zurücknehmen - sprich die Lernbegleitung an.' });
    if (fachbueroDabei && z.vorbei)
      return res.status(409).json({ error: 'Der Termin ist vorbei - sprich die Lernbegleitung an.' });
    await pool.query('DELETE FROM talking_invitations WHERE id=$1', [req.params.id]);
    // War das die einzige Anfrage an einem nur ausgeschriebenen Fachbüro, ist der
    // Termin danach wieder frei.
    await dropEmptySession(inv.rows[0].sessionId);
    res.json({ ok: true });
  } catch (e) { serverfehler(req, res, e); }
});

// Schüler:in nimmt einen ihr ZUGEWIESENEN Termin zur Kenntnis ("Alles klar").
// Das ist ausdrücklich KEINE Zusage - abgelehnt wird eine Zuweisung nicht, dafür gibt es
// das Gespräch. Es beantwortet nur die Frage, die sich die Lernbegleitung sonst selbst
// beantworten muss: "weiß die Person schon davon, oder muss ich sie noch ansprechen?"
router.post('/api/talking-invitations/:id/gesehen', requireLogin, async (req, res) => {
  try {
    const r = await pool.query(`
      UPDATE talking_invitations ti SET gesehen_am = NOW(), updated_at = NOW()
      FROM talking_sessions ts, talking_slots sl
      WHERE ti.session_id = ts.id AND ts.slot_id = sl.id
        AND ti.id = $1 AND ti.listener_id = $2 AND sl.klasse = $3
        AND ti.herkunft = 'zugewiesen' AND ti.gesehen_am IS NULL
      RETURNING ti.id
    `, [req.params.id, req.session.userId, req.session.klasse]);
    if (!r.rows.length) return res.status(404).json({ error: 'Nicht gefunden oder schon bestätigt' });
    res.json({ ok: true });
  } catch (e) { serverfehler(req, res, e); }
});

router.post('/api/talking-invitations/:id/respond', requireLogin, async (req, res) => {
  try {
    const { accept } = req.body;
    const slot = await pool.query(`
      SELECT ts.slot_id, (sl.datum < CURRENT_DATE) AS vorbei FROM talking_invitations ti
      JOIN talking_sessions ts ON ts.id = ti.session_id
      JOIN talking_slots sl ON sl.id = ts.slot_id
      WHERE ti.id=$1 AND ti.listener_id=$2 AND ts.presented_status='ausstehend'
    `, [req.params.id, req.session.userId]);
    // Nach dem Termin gibt es nichts mehr zu- oder abzusagen - wer dabei war, traegt die Lernbegleitung ein.
    if (slot.rows.length && slot.rows[0].vorbei)
      return res.status(409).json({ error: 'Dieser Termin ist vorbei – sprich die Lernbegleitung an, wenn du dabei warst.' });
    // Zusagen nur ohne Zeitkonflikt: die Person darf zur Slot-Zeit nicht schon belegt sein.
    if (accept) {
      const konflikt = slot.rows.length && await hasScheduleConflict(req.session.userId, slot.rows[0].slot_id);
      if (konflikt)
        return res.status(409).json({ error: konfliktText(konflikt, 'Zeitkonflikt: Du hast zu dieser Uhrzeit bereits einen anderen Termin.') });
    }
    const status = accept ? 'angenommen' : 'abgelehnt';
    const r = await pool.query(`
      UPDATE talking_invitations ti SET status=$1, updated_at=NOW()
      FROM talking_sessions ts
      WHERE ti.session_id = ts.id AND ti.id=$2 AND ti.listener_id=$3 AND ts.presented_status='ausstehend'
      RETURNING ti.id
    `, [status, req.params.id, req.session.userId]);
    if (!r.rows.length) return res.status(409).json({ error: 'Dieser Mathe-Talk wurde bereits bewertet - Einladung kann nicht mehr beantwortet werden.' });
    res.json({ ok: true });
  } catch (e) { serverfehler(req, res, e); }
});

// Lernbegleitung. typ='talk' (default) oder 'input'; dauer in Minuten (Default 45).
router.post('/api/admin/talking-slots', requireAdmin, async (req, res) => {
  try {
    const { datum, uhrzeit, ort, recurring, typ, dauer, subjectId, teacherId, thema } = req.body;
    const slotTyp = typ === 'input' ? 'input' : 'talk';
    const slotDauer = Math.min(600, Math.max(5, parseInt(dauer) || 45));
    let subjId = subjectId, nurZugewiesen = false;
    if (!subjId) {
      const mathe = await pool.query("SELECT id FROM subjects WHERE key='mathe'");
      subjId = mathe.rows[0].id;
    } else {
      const check = await pool.query('SELECT id, COALESCE(nur_zugewiesen, false) AS nz FROM subjects WHERE id=$1', [subjId]);
      if (!check.rows.length) return res.status(400).json({ error: 'Ungültiges Fach' });
      nurZugewiesen = check.rows[0].nz;
    }
    // Gruppenarbeit (2026-12-02): nur Fachbueros, die man bucht (nicht Lernberatung & Co.). Das
    // Thema bringt die Gruppe mit. Mit `bis` wird der Zeitraum ab uhrzeit in Termine der Dauer
    // geteilt - je Termin eine Gruppe (z.B. 10:45-12:15 bei 15 Min -> 6 Termine).
    // Seit 2026-12-03 ist sie NUR DER RAUM: ohne Lernbegleitung, sie belegt deren Zeit nicht und
    // zaehlt nicht als Fachbuero-Teilnahme (Halbjahr-Uebersicht, Tool, Flammen).
    const gruppenarbeit = slotTyp === 'input' && !nurZugewiesen && req.body.gruppenarbeit === true;
    // Anderes Format statt "Talk" (2026-12-03) - nur an Talks.
    const fmt = talkFormatLesen(req.body.format);
    if (fmt.fehler) return res.status(400).json({ error: fmt.fehler });
    if (fmt.wert && fmt.wert.bezeichnung && slotTyp !== 'talk')
      return res.status(400).json({ error: 'Ein anderes Format gibt es nur bei Talks.' });
    const format = (slotTyp === 'talk' && fmt.wert) || { bezeichnung: null, zaehlt: true, minV: null, maxV: null, minZ: null, maxZ: null, fV: null, fZ: null };
    let zeiten = [uhrzeit || ''];
    if (gruppenarbeit && req.body.bis) {
      const a = parseUhrzeitMin(uhrzeit), b = parseUhrzeitMin(req.body.bis);
      if (a === null || b === null || b <= a) return res.status(400).json({ error: 'Bitte „Von“ und „Bis“ angeben – „Bis“ nach „Von“.' });
      const n = Math.floor((b - a) / slotDauer);
      if (n < 1) return res.status(400).json({ error: `Der Zeitraum ist kürzer als ein Termin (${slotDauer} Min).` });
      if (n > 24) return res.status(400).json({ error: 'Höchstens 24 Termine auf einmal – bitte den Zeitraum kürzen.' });
      const hhmm = m => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
      zeiten = Array.from({ length: n }, (_, i) => hhmm(a + i * slotDauer));
    }
    // Zugeordnete Lernbegleitung (admin_id) - Default die erstellende Person, überschreibbar auf einen
    // Mit-Admin derselben Klasse (z.B. wenn eine andere Lernbegleitung den Input tatsächlich hält).
    // Für Schüler:innen bei Input-Terminen sichtbar (siehe /api/calendar).
    // Eine Gruppenarbeit gehoert der anlegenden Person (sie darf sie aendern und loeschen) - eine
    // Lernbegleitung waehlt man dort nicht, es ist keine dabei.
    let teacherUserId = req.session.userId;
    if (teacherId && !gruppenarbeit && Number(teacherId) !== req.session.userId) {
      const t = await pool.query('SELECT id FROM users WHERE id=$1 AND klasse=$2 AND role=$3', [teacherId, req.session.klasse, 'admin']);
      if (!t.rows.length) return res.status(400).json({ error: 'Ungültige Lernbegleitung' });
      teacherUserId = t.rows[0].id;
    }
    const dates = [];
    if (recurring) {
      const { weekday, von, bis } = recurring;
      if (weekday === undefined || weekday === null || !von || !bis)
        return res.status(400).json({ error: 'Fehlende Angaben' });
      let d = new Date(von + 'T00:00:00');
      const end = new Date(bis + 'T00:00:00');
      if (isNaN(d) || isNaN(end) || end < d) return res.status(400).json({ error: 'Ungültiger Zeitraum' });
      while (d <= end) {
        // Lokaler Kalendertag (vorher toISOString: in einer Zeitzone oestlich von UTC wurde
        // daraus der Vortag - der Wochentag stimmte dann nicht mehr).
        if (d.getDay() === Number(weekday)) dates.push(isoTagLokal(d));
        d.setDate(d.getDate() + 1);
      }
      if (!dates.length) return res.status(400).json({ error: 'Kein passender Wochentag im Zeitraum' });
    } else {
      if (!datum) return res.status(400).json({ error: 'Fehlende Angaben' });
      dates.push(String(datum).slice(0, 10));
    }
    // Hoechstens 8 Wochen im Voraus: eine Reihe wird bis zum Stichtag angelegt (Rest gemeldet),
    // ein einzelner Termin dahinter gar nicht.
    const stichtag = planStichtag();
    const imRahmen = dates.filter(d => d <= stichtag);
    if (!imRahmen.length) return res.status(400).json({ error: planFristText(stichtag), stichtag });
    // Veranstaltung fuer die ganze Gruppe (2026-11-18): dort wird nichts angelegt - eine Reihe
    // laesst diese Tage aus und meldet sie (gesperrt), ein einzelner Termin wird abgelehnt.
    // Je Tag und Uhrzeit (Gruppenarbeit: mehrere am Tag); gemeldet wird je Tag und Veranstaltung einmal.
    const gesperrt = [], anlegen = [];
    for (const d of imRahmen) {
      for (const z of zeiten) {
        const v = await veranstaltungFuerAlle(req.session.klasse, d, z, slotDauer);
        if (!v) { anlegen.push({ d, z }); continue; }
        if (!gesperrt.some(g => g.datum === d && g.titel === v.titel)) gesperrt.push({ datum: d, titel: v.titel });
      }
    }
    if (!anlegen.length)
      return res.status(409).json({ error: `📌 Am ${tagKurz(gesperrt[0].datum)} ist in dieser Zeit „${gesperrt[0].titel}“ für die ganze Gruppe – da wird nichts angelegt.`, gesperrt });
    // Das Halbjahr folgt je Termin aus SEINEM Datum (2026-12-23) - vorher bekam eine Reihe ueber den
    // 1. Februar hinweg ueberall das heutige, und die Talks danach zaehlten im falschen Halbjahr.
    // Fachbueros speichern keins (gelesen wird dort das Datum).
    const neueIds = [];
    for (const { d, z } of anlegen) {
      const r = await pool.query(`
        INSERT INTO talking_slots (klasse, datum, uhrzeit, ort, halbjahr, admin_id, typ, dauer, subject_id, thema, gruppenarbeit,
                                   bezeichnung, zaehlt, min_vortragende, max_vortragende, min_zuhoerende, max_zuhoerende,
                                   flammen_vortrag, flammen_zuhoeren)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19) RETURNING id
      `, [req.session.klasse, d, z, ort || '', slotTyp === 'talk' ? halbjahrForDate(d) : '', teacherUserId, slotTyp, slotDauer, subjId,
          gruppenarbeit ? '' : (thema || '').trim(), gruppenarbeit,
          format.bezeichnung, format.zaehlt, format.minV, format.maxV, format.minZ, format.maxZ, format.fV, format.fZ]);
      neueIds.push(r.rows[0].id);
    }
    // ids: damit der Aufrufer den erzeugten Termin weiterverwenden kann (z.B. einen
    // Wunsch daran haengen). Bei einer Serie ist der erste der frueheste.
    res.json({ ok: true, count: anlegen.length, ids: neueIds, gekuerzt: dates.length - imRahmen.length, stichtag, gesperrt });
  } catch (e) { serverfehler(req, res, e); }
});

// Termin verschieben (Datum/Uhrzeit/Ort) - egal ob schon gebucht oder nicht. Das Halbjahr geht mit dem Datum.
// Verhindert Terminkonflikte: kein zweiter Slot derselben Klasse am selben Datum+Uhrzeit.
router.post('/api/admin/talking-slots/:id/reschedule', requireAdmin, async (req, res) => {
  try {
    const { datum, uhrzeit, ort, dauer, thema } = req.body;
    if (!datum) return res.status(400).json({ error: 'Fehlende Angaben' });
    const may = await mayManageSlot(req, req.params.id);
    if (!may.ok) return res.status(may.status).json({ error: may.error });
    // 8-Wochen-Frist: nicht hinter den Stichtag verschieben. Ein schon weiter entfernter Termin
    // (von vor der Frist) bleibt bearbeitbar, solange sein Datum bleibt.
    const stichtag = planStichtag();
    if (String(datum).slice(0, 10) > stichtag) {
      const alt = await pool.query(`SELECT to_char(datum,'YYYY-MM-DD') AS d FROM talking_slots WHERE id=$1`, [req.params.id]);
      if (!alt.rows.length || alt.rows[0].d !== String(datum).slice(0, 10))
        return res.status(400).json({ error: planFristText(stichtag), stichtag });
    }
    const vorher = await pool.query(
      `SELECT to_char(sl.datum,'YYYY-MM-DD') AS d, sl.uhrzeit, sl.dauer, sl.typ, sl.gruppenarbeit, sl.ausfall,
              COALESCE(sub.nur_zugewiesen, false) AS "nurZugewiesen"
       FROM talking_slots sl LEFT JOIN subjects sub ON sub.id = sl.subject_id WHERE sl.id=$1`, [req.params.id]);
    const v0 = vorher.rows[0];
    // Gruppenarbeit umstellen (Nutzerwunsch 2026-12-03): nur wenn mitgeschickt (true/false), und
    // zur Gruppenarbeit nur ein Fachbuero, das man bucht. Wer schon eingetragen ist, bleibt dabei.
    const gaNeu = typeof req.body.gruppenarbeit === 'boolean' ? req.body.gruppenarbeit : null;
    if (gaNeu && v0 && (v0.typ !== 'input' || v0.nurZugewiesen))
      return res.status(400).json({ error: 'Gruppenarbeit gibt es nur beim Fachbüro.' });
    const gruppenarbeit = gaNeu === null ? !!(v0 && v0.gruppenarbeit) : gaNeu;
    // Fachbuero (Raum) einer Gruppenarbeit umstellen (2026-12-03): sie ist an kein Fach gebunden.
    // Nur mitgeschickt aendert es sich; Ziel ist ein Fachbuero, das man bucht.
    let fachNeu = null;
    if (req.body.subjectId != null) {
      if (!gruppenarbeit || !v0 || v0.typ !== 'input')
        return res.status(400).json({ error: 'Das Fachbüro lässt sich nur bei einer Gruppenarbeit umstellen.' });
      const f = await pool.query('SELECT id FROM subjects WHERE id=$1 AND NOT nur_zugewiesen', [parseInt(req.body.subjectId) || 0]);
      if (!f.rows.length) return res.status(400).json({ error: 'Dieses Fachbüro gibt es nicht.' });
      fachNeu = f.rows[0].id;
    }
    // Anderes Format (2026-12-03): nur wenn mitgeschickt (null = wieder Talk) und nur an Talks.
    // Flammen und Bewertungen bleiben gespeichert - ob sie zaehlen, entscheidet `zaehlt` beim Lesen.
    const fmt = talkFormatLesen(req.body.format);
    if (fmt.fehler) return res.status(400).json({ error: fmt.fehler });
    if (fmt.wert && fmt.wert.bezeichnung && v0 && v0.typ !== 'talk')
      return res.status(400).json({ error: 'Ein anderes Format gibt es nur bei Talks.' });
    const format = (fmt.wert && v0 && v0.typ === 'talk') ? fmt.wert : null;
    // Kollisionsprüfung nur gegen Termine DERSELBEN Lernbegleitung: mehrere Fachbüros
    // (Mathe/Englisch/Deutsch) laufen bewusst parallel zur selben Zeit. Verboten ist nur,
    // dass eine Person zwei eigene Termine gleichzeitig hat. Slots ohne zuständige Person
    // (Altbestand, admin_id NULL) werden übersprungen - da gibt es niemanden, der doppelt kann.
    // Eine Gruppenarbeit (nur der Raum, ohne Lernbegleitung) kollidiert in keiner Richtung.
    // Für Schüler:innen greift davon unabhängig hasScheduleConflict() beim Buchen/Zuweisen.
    if (may.adminId != null && !gruppenarbeit) {
      const conflict = await pool.query(
        `SELECT id FROM talking_slots WHERE klasse=$1 AND datum=$2 AND uhrzeit=$3 AND id != $4 AND admin_id = $5
           AND NOT gruppenarbeit`,
        [req.session.klasse, datum, uhrzeit || '', req.params.id, may.adminId]
      );
      if (conflict.rows.length)
        return res.status(409).json({ error: 'Terminkonflikt: Diese Lernbegleitung hat zu dieser Zeit bereits einen eigenen Termin.' });
    }
    const slotDauer = Math.min(600, Math.max(5, parseInt(dauer) || 45));
    // Nicht in eine Veranstaltung fuer die ganze Gruppe verschieben (2026-11-18). Bleiben Tag,
    // Uhrzeit und Dauer, wird nichts geprueft - ein Termin von vor der Veranstaltung laesst
    // sich weiter bearbeiten (z.B. der Ort).
    if (!v0 || v0.d !== String(datum).slice(0, 10) || (v0.uhrzeit || '') !== (uhrzeit || '') || (v0.dauer || 45) !== slotDauer) {
      const sperre = await veranstaltungFuerAlle(req.session.klasse, String(datum).slice(0, 10), uhrzeit, slotDauer);
      if (sperre)
        return res.status(409).json({ error: `📌 In dieser Zeit ist „${sperre.titel}“ für die ganze Gruppe – dorthin lässt sich nichts verschieben.` });
      // Wer am Termin haengt (bucht, eingeladen, dabei), hat vielleicht zur neuen Zeit schon etwas
      // anderes (2026-12-23): die Seite fragt nach und schickt es mit trotzdem noch einmal.
      if (v0 && !v0.ausfall && req.body.trotzdem !== true) {
        const wer = await pool.query(`
          SELECT u.id, u.username FROM users u WHERE u.role='student' AND u.id IN (
            SELECT ts.presenter_id FROM talking_sessions ts WHERE ts.slot_id=$1
            UNION SELECT ti.listener_id FROM talking_invitations ti JOIN talking_sessions ts ON ts.id = ti.session_id
                  WHERE ts.slot_id=$1 AND ti.status IN ('eingeladen','angenommen'))
          ORDER BY u.username`, [req.params.id]);
        const zeit = { klasse: req.session.klasse, datum: String(datum).slice(0, 10), uhrzeit, dauer: slotDauer };
        const konflikte = [];
        for (const u of wer.rows) {
          const k = await zeitKonflikt(u.id, zeit, Number(req.params.id));
          if (k) konflikte.push({ userId: u.id, username: u.username, reason: konfliktText(k, 'anderer Termin', '') });
        }
        if (konflikte.length)
          return res.status(409).json({ konflikte, error: 'Zur neuen Zeit schon belegt: '
            + konflikte.map(k => `${k.username} (${k.reason})`).join(', ') + '.' });
      }
    }
    const r = await pool.query(
      // Das Thema wird nur angefasst, wenn es mitgeschickt wurde - sonst wuerde ein
      // Dialog ohne Themafeld (Talk oder schon gebucht) das ausgeschriebene loeschen.
      // Eine Gruppenarbeit hat kein ausgeschriebenes Thema (das bringt die Gruppe mit).
      // Halbjahr: folgt dem Datum, wenn sich das aendert (oder noch keins da steht); Fachbueros haben keins.
      `UPDATE talking_slots SET datum=$1, uhrzeit=$2, ort=$3, dauer=$5,
              halbjahr = CASE WHEN typ = 'input' THEN '' WHEN datum <> $1::date OR halbjahr = '' THEN $4 ELSE halbjahr END,
              thema = CASE WHEN $10::boolean THEN '' WHEN $8::boolean THEN $9 ELSE thema END,
              gruppenarbeit = $10::boolean,
              bezeichnung = CASE WHEN $11::boolean THEN $12::text ELSE bezeichnung END,
              zaehlt = CASE WHEN $11::boolean THEN $13::boolean ELSE zaehlt END,
              min_vortragende = CASE WHEN $11::boolean THEN $14::int ELSE min_vortragende END,
              max_vortragende = CASE WHEN $11::boolean THEN $15::int ELSE max_vortragende END,
              min_zuhoerende = CASE WHEN $11::boolean THEN $16::int ELSE min_zuhoerende END,
              max_zuhoerende = CASE WHEN $11::boolean THEN $17::int ELSE max_zuhoerende END,
              flammen_vortrag = CASE WHEN $11::boolean THEN $19::int ELSE flammen_vortrag END,
              flammen_zuhoeren = CASE WHEN $11::boolean THEN $20::int ELSE flammen_zuhoeren END,
              subject_id = COALESCE($18::int, subject_id)
       WHERE id=$6 AND klasse=$7 RETURNING id`,
      [String(datum).slice(0, 10), uhrzeit || '', ort || '', halbjahrForDate(String(datum).slice(0, 10)) || '', slotDauer, req.params.id, req.session.klasse,
       thema !== undefined, (thema || '').trim(), gruppenarbeit,
       !!format, format ? format.bezeichnung : null, format ? format.zaehlt : true,
       format ? format.minV : null, format ? format.maxV : null, format ? format.minZ : null, format ? format.maxZ : null, fachNeu,
       format ? format.fV : null, format ? format.fZ : null]
    );
    if (!r.rows.length) return res.status(404).json({ error: 'Nicht gefunden' });
    // Ein nachträglich geändertes Fachbüro-Thema muss auch in einer schon angelegten Session
    // ankommen (Zuweisung oder Anfrage, presenter_id IS NULL) - sonst stünde im Kalender
    // weiter der alte Titel. Selbst gebuchte Themen von Schüler:innen bleiben unangetastet.
    if (thema !== undefined && (thema || '').trim() && !gruppenarbeit) {
      await pool.query(
        `UPDATE talking_sessions ts SET thema=$1, updated_at=NOW() FROM talking_slots sl
         WHERE ts.slot_id=$2 AND ts.presenter_id IS NULL AND sl.id = ts.slot_id AND sl.typ='input'`,
        [(thema || '').trim(), req.params.id]
      );
    }
    res.json({ ok: true });
  } catch (e) { serverfehler(req, res, e); }
});

// Vorschlaege fuer die Bezeichnung eines anderen Formats (2026-12-03): die im Fach schon benutzten,
// zuletzt benutzte zuerst - je mit den Einstellungen vom letzten Mal (zaehlt, Grenzen), damit
// die Auswahl eines Vorschlags sie gleich mit einsetzen kann.
router.get('/api/admin/talk-formate', requireAdmin, async (req, res) => {
  try {
    const subjectId = parseInt(req.query.subjectId);
    if (!Number.isInteger(subjectId)) return res.status(400).json({ error: 'Fehlende Angaben' });
    const r = await pool.query(`
      SELECT * FROM (
        SELECT DISTINCT ON (s.bezeichnung) ${SLOT_FORMAT_FELDER('s')}, to_char(s.datum,'YYYY-MM-DD') AS zuletzt
        FROM talking_slots s
        WHERE s.klasse=$1 AND s.subject_id=$2 AND s.typ='talk' AND s.bezeichnung IS NOT NULL
        ORDER BY s.bezeichnung, s.datum DESC, s.id DESC) x
      ORDER BY zuletzt DESC, bezeichnung LIMIT 20`, [req.session.klasse, subjectId]);
    res.json(r.rows);
  } catch (e) { serverfehler(req, res, e); }
});

router.get('/api/admin/talking-slots', requireAdmin, async (req, res) => {
  try {
    // Default 'talk'/'mathe' -> bestehende Mathe-Talks-Admin-Ansicht bleibt unverändert.
    const typ = req.query.typ === 'input' ? 'input' : 'talk';
    const subjectKey = req.query.subject || 'mathe';
    const r = await pool.query(`
      SELECT s.id, s.datum, s.uhrzeit, s.ort, s.halbjahr, s.typ, s.dauer, s.subject_id AS "subjectId",
             s.thema AS "slotThema", s.geschlossen, s.ausfall, s.gruppenarbeit, ${SLOT_FORMAT_FELDER('s')},
             ts.id AS session_id, ts.thema, ts.presented_status AS "presentedStatus", ts.pokale, ts.quality_emoji AS "qualityEmoji", pu.username AS presenter_username,
             ts.presenter_id AS "presenterId",
             COALESCE(json_agg(json_build_object(
               'id', ti.id, 'listenerId', lu.id, 'username', lu.username,
               'status', ti.status, 'herkunft', ti.herkunft, 'gesehen', ti.gesehen_am IS NOT NULL,
               'attendedStatus', ti.attended_status,
               'pokale', ti.pokale, 'qualityEmoji', ti.quality_emoji
             )) FILTER (WHERE ti.id IS NOT NULL AND ti.rolle <> 'vortrag'), '[]') AS invitees,
             ${TALK_MITVORTRAG_JSON} AS "coPresenters"
      FROM talking_slots s
      JOIN subjects sub ON sub.id = s.subject_id
      LEFT JOIN talking_sessions ts ON ts.slot_id = s.id
      LEFT JOIN users pu ON pu.id = ts.presenter_id
      LEFT JOIN talking_invitations ti ON ti.session_id = ts.id
      LEFT JOIN users lu ON lu.id = ti.listener_id
      WHERE s.klasse=$1 AND s.typ=$2 AND sub.key=$3
      GROUP BY s.id, ts.id, pu.username
      ORDER BY s.datum DESC, s.uhrzeit
    `, [req.session.klasse, typ, subjectKey]);
    res.json(r.rows);
  } catch (e) { serverfehler(req, res, e); }
});

module.exports = router;
