// LZK (Lernzielkontrollen): fächerübergreifend, Anfragen der Schüler:innen, Ergebnisse, Abgleich
// mit dem Arbeitsstände-Tool.
const router = require('express').Router();

const { pool } = require('../db');
const { getLerntheckenMeta } = require('../lerntheken-dateien');
const { requireLogin, requireAdmin } = require('../auth');
const { halbjahrForDate, halbjahrCountsForUser, buildTargetsResolver } = require('../lib/halbjahr');
const { TALK_MAX_VORTRAGENDE, computeTalkingTrophies } = require('../lib/talks');
const {
  LZK_STATUS, LZK_TYPEN, lzkTyp, lzkErgebnis, heuteIsoLzk, istIsoDatum, LZK_FELDER, lzkUnterSperre
} = require('../lib/lzk');

// ── LZK ──────────────────────────────────────────────────────────────────────

router.get('/api/subjects', requireLogin, async (req, res) => {
  try {
    const [r, ov] = await Promise.all([
      pool.query(`
        SELECT id, key, name, color, color_bg AS "colorBg", default_ort AS "defaultOrt",
               nur_zugewiesen AS "nurZugewiesen",
               default_dauer AS "defaultDauer", default_dauer_talk AS "defaultDauerTalk",
               pflicht_praesentieren AS "pflichtPraesentieren",
               pflicht_zuhoeren AS "pflichtZuhoeren",
               optional_praesentieren AS "optionalPraesentieren",
               optional_zuhoeren AS "optionalZuhoeren",
               talk_min_vortragende AS "minVortragende", talk_max_vortragende AS "maxVortragende",
               talk_min_zuhoerende AS "minZuhoerende", talk_max_zuhoerende AS "maxZuhoerende"
        FROM subjects ORDER BY id
      `),
      pool.query(`
        SELECT subject_id AS "subjectId", halbjahr,
               pflicht_praesentieren AS "pflichtPraesentieren",
               pflicht_zuhoeren AS "pflichtZuhoeren",
               optional_praesentieren AS "optionalPraesentieren",
               optional_zuhoeren AS "optionalZuhoeren"
        FROM subject_halbjahr_targets ORDER BY halbjahr
      `),
    ]);
    // Abweichende Vorgaben je Halbjahr direkt am Fach mitliefern - die Felder heißen genauso
    // wie die Fach-Standardwerte, damit das Frontend einheitlich nachschlagen kann.
    const rows = r.rows.map(s => ({ ...s, halbjahrTargets: {} }));
    const byId = {};
    rows.forEach(s => { byId[s.id] = s; });
    ov.rows.forEach(o => {
      const s = byId[o.subjectId];
      if (!s) return;
      s.halbjahrTargets[o.halbjahr] = {
        pflichtPraesentieren: o.pflichtPraesentieren, pflichtZuhoeren: o.pflichtZuhoeren,
        optionalPraesentieren: o.optionalPraesentieren, optionalZuhoeren: o.optionalZuhoeren,
      };
    });
    res.json(rows);
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

// Nur die vom Admin konfigurierbaren Default-Werte (Name/Farbe/Key bleiben fest).
// Ort/Dauer gelten immer fach-weit. Die vier Vorgaben-Zahlen gelten je nach `halbjahr`:
// leer = Fach-Standard, gesetzt = nur für dieses Halbjahr (subject_halbjahr_targets).
// `reset: true` + halbjahr entfernt die Abweichung wieder, danach gilt dort der Standard.
router.post('/api/admin/subjects/:id', requireAdmin, async (req, res) => {
  try {
    const { defaultOrt, defaultDauer, pflichtPraesentieren, pflichtZuhoeren,
            optionalPraesentieren, optionalZuhoeren, halbjahr, reset } = req.body;
    // Grenzen je Talk: nur, wenn mitgeschickt (aeltere Aufrufe wie "Halbjahr zuruecksetzen"
    // lassen sie stehen), und nur als stimmiges Paar.
    const zahl = v => (v === undefined || v === null || v === '') ? null : parseInt(v);
    const grenzen = ['minVortragende', 'maxVortragende', 'minZuhoerende', 'maxZuhoerende'].map(k => zahl(req.body[k]));
    if (grenzen.some(g => g !== null)) {
      const [minV, maxV, minZ, maxZ] = grenzen;
      if (grenzen.some(g => g === null || isNaN(g)))
        return res.status(400).json({ error: 'Bitte alle vier Zahlen für „je Talk“ angeben.' });
      if (minV < 1 || maxV > TALK_MAX_VORTRAGENDE || minV > maxV)
        return res.status(400).json({ error: `Vortragende: mindestens 1, höchstens ${TALK_MAX_VORTRAGENDE}, und das Minimum nicht über dem Maximum.` });
      if (minZ < 1 || maxZ > 50 || minZ > maxZ)
        return res.status(400).json({ error: 'Zuhörende: mindestens 1, höchstens 50, und das Minimum nicht über dem Maximum.' });
    }
    const dauer = Math.min(600, Math.max(5, parseInt(defaultDauer) || 45));
    const pp = Math.min(10, Math.max(0, parseInt(pflichtPraesentieren)));
    const pz = Math.min(10, Math.max(0, parseInt(pflichtZuhoeren)));
    const op = Math.min(10, Math.max(0, parseInt(optionalPraesentieren)));
    const oz = Math.min(10, Math.max(0, parseInt(optionalZuhoeren)));
    const hj = (halbjahr || '').trim();

    const exists = await pool.query('SELECT id FROM subjects WHERE id=$1', [req.params.id]);
    if (!exists.rows.length) return res.status(404).json({ error: 'Nicht gefunden' });

    await pool.query(`UPDATE subjects SET default_ort=$1, default_dauer=$2 WHERE id=$3`,
      [defaultOrt || '', dauer, req.params.id]);
    // Talk-Dauer (seit 2026-12-02) nur, wenn mitgeschickt - "Halbjahr zuruecksetzen" laesst sie stehen.
    const dauerTalk = zahl(req.body.defaultDauerTalk);
    if (dauerTalk !== null) {
      await pool.query(`UPDATE subjects SET default_dauer_talk=$1 WHERE id=$2`,
        [Math.min(600, Math.max(5, dauerTalk || 15)), req.params.id]);
    }
    // Grenzen je Talk gelten immer fach-weit (wie Ort/Dauer), nicht je Halbjahr.
    if (grenzen.every(g => g !== null)) {
      await pool.query(
        `UPDATE subjects SET talk_min_vortragende=$1, talk_max_vortragende=$2,
                             talk_min_zuhoerende=$3, talk_max_zuhoerende=$4 WHERE id=$5`,
        [...grenzen, req.params.id]);
    }

    if (!hj) {
      await pool.query(
        `UPDATE subjects SET pflicht_praesentieren=$1, pflicht_zuhoeren=$2,
                             optional_praesentieren=$3, optional_zuhoeren=$4 WHERE id=$5`,
        [isNaN(pp) ? 1 : pp, isNaN(pz) ? 2 : pz, isNaN(op) ? 2 : op, isNaN(oz) ? 1 : oz, req.params.id]
      );
    } else if (reset) {
      await pool.query('DELETE FROM subject_halbjahr_targets WHERE subject_id=$1 AND halbjahr=$2',
        [req.params.id, hj]);
    } else {
      await pool.query(`
        INSERT INTO subject_halbjahr_targets
          (subject_id, halbjahr, pflicht_praesentieren, pflicht_zuhoeren, optional_praesentieren, optional_zuhoeren)
        VALUES ($1,$2,$3,$4,$5,$6)
        ON CONFLICT (subject_id, halbjahr) DO UPDATE
          SET pflicht_praesentieren=$3, pflicht_zuhoeren=$4,
              optional_praesentieren=$5, optional_zuhoeren=$6, updated_at=NOW()
      `, [req.params.id, hj, isNaN(pp) ? 1 : pp, isNaN(pz) ? 2 : pz, isNaN(op) ? 2 : op, isNaN(oz) ? 1 : oz]);
    }
    res.json({ ok: true });
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

router.get('/api/leaderboard', requireLogin, async (req, res) => {
  try {
    // Was die Rangliste zaehlt (Nutzerwunsch 2026-10-05, am 2026-10-06 praezisiert):
    // Lerntheken ABSOLUT - der heutige Stand aller freigeschalteten, egal wann erledigt -,
    // LZK (nach Datum) und Talks nur im Halbjahr. Und nur das eigene Tandem.
    // ?halbjahr=2627_1 waehlt das Halbjahr fuer LZK und Talks (sonst das laufende).
    // (Zwischendurch zaehlte auch bei den Lerntheken nur der Zuwachs im Halbjahr - das war
    // so nicht gewollt.)
    const hj = /^\d{4}_[12]$/.test(String(req.query.halbjahr || ''))
      ? String(req.query.halbjahr) : halbjahrForDate(new Date());
    const allMeta = getLerntheckenMeta();

    // Station-ID → group lookup + group configs per lerntheke key
    const ltLookup = {}; // key → { stMap:{id→group}, groups:{name→{required,total}} }
    let globalMax = 0;
    allMeta.forEach(lt => {
      const stMap = {};
      (lt.stations || []).forEach(s => { stMap[s.id] = s.group; });
      ltLookup[lt.key] = { stMap, groups: lt.groups || {} };
      Object.values(lt.groups || {}).forEach(grp => { if (grp.total > 0) globalMax += 3; });
      ['Basis','Aufbau'].forEach(typ => { if (lt.groups && lt.groups[typ]) globalMax += 3; });
    });

    function tc(done, req, total) {
      if (done < req || total <= 0) return 0;
      const extra = total - req;
      if (extra === 0) return 3;
      if (done >= total) return 3;
      if (done >= req + Math.ceil(extra / 3)) return 2;
      return 1;
    }

    const [usersRes, progRes, lzkRes, accessRes, tsPresRes, tsListenRes, tsHalbjahrRes, subjectsRes, hjTargetsRes, fbFlammenRes] = await Promise.all([
      pool.query(`SELECT id, username, kurs, klasse, created_at FROM users WHERE role='student' AND aktiv=true AND klasse=$1`,
        [req.session.klasse]),
      pool.query(`SELECT user_id, key, value FROM progress WHERE key NOT LIKE '%_abgabe_%' AND key NOT SIMILAR TO '%[_]i[0-9]+' AND value LIKE '[%'`),
      pool.query(`SELECT user_id, lerntheke, typ, pokale, anfrage, to_char(datum,'YYYY-MM-DD') AS datum FROM lzk`),
      pool.query(`SELECT user_id, lerntheke, gesperrt, kurs FROM lerntheke_access`),
      pool.query(`
        SELECT ts.presenter_id AS user_id, ts.presented_status AS "presentedStatus", ts.pokale, sl.halbjahr, sl.datum, sl.subject_id AS "subjectId"
        FROM talking_sessions ts JOIN talking_slots sl ON sl.id = ts.slot_id
        -- Ausgefallene Termine (Lernbegleitung krank) zaehlen nirgends (2026-11-19), ein anderes
        -- Format, das nicht zaehlt, auch nicht (2026-12-03).
        WHERE sl.typ = 'talk' AND sl.ausfall IS NULL AND sl.zaehlt
        UNION ALL
        -- Mit-Vortrag: ein eigener Vortrag der Person, bewertet an ihrer Einladung.
        SELECT ti.listener_id AS user_id, ti.attended_status AS "presentedStatus", ti.pokale, sl.halbjahr, sl.datum, sl.subject_id AS "subjectId"
        FROM talking_invitations ti
        JOIN talking_sessions ts ON ts.id = ti.session_id
        JOIN talking_slots sl ON sl.id = ts.slot_id
        WHERE sl.typ = 'talk' AND ti.rolle = 'vortrag' AND sl.ausfall IS NULL AND sl.zaehlt
          AND (ti.status = 'angenommen' OR ti.attended_status <> 'ausstehend')
      `),
      pool.query(`
        SELECT ti.listener_id AS user_id, ti.attended_status AS "attendedStatus", ti.pokale, sl.halbjahr, sl.datum, sl.subject_id AS "subjectId"
        FROM talking_invitations ti
        JOIN talking_sessions ts ON ts.id = ti.session_id
        JOIN talking_slots sl ON sl.id = ts.slot_id
        -- wie talkZuhoerenZaehlt: zugesagt oder als "hat stattgefunden" bewertet
        WHERE (ti.status = 'angenommen' OR ti.attended_status = 'erledigt') AND sl.typ = 'talk' AND ti.rolle <> 'vortrag'
          AND sl.ausfall IS NULL AND sl.zaehlt
      `),
      pool.query(`SELECT DISTINCT klasse, halbjahr, subject_id AS "subjectId" FROM talking_slots WHERE typ='talk' AND zaehlt`),
      pool.query(`SELECT id, key, pflicht_praesentieren AS "pflichtP", pflicht_zuhoeren AS "pflichtZ" FROM subjects`),
      pool.query(`SELECT subject_id, halbjahr, pflicht_praesentieren, pflicht_zuhoeren FROM subject_halbjahr_targets`),
      // Fachbuero-Flammen (2026-12-02): Bonus fuer besonders gute Beitraege - buchende Person und
      // Teilnehmende; nur wer teilgenommen hat (erledigt), nicht ausgefallen.
      pool.query(`
        SELECT ts.presenter_id AS user_id, ts.pokale, sl.halbjahr, to_char(sl.datum,'YYYY-MM-DD') AS datum
        FROM talking_sessions ts JOIN talking_slots sl ON sl.id = ts.slot_id
        WHERE sl.typ = 'input' AND sl.ausfall IS NULL AND NOT sl.gruppenarbeit AND ts.pokale > 0 AND ts.presented_status = 'erledigt'
        UNION ALL
        SELECT ti.listener_id, ti.pokale, sl.halbjahr, to_char(sl.datum,'YYYY-MM-DD')
        FROM talking_invitations ti
        JOIN talking_sessions ts ON ts.id = ti.session_id
        JOIN talking_slots sl ON sl.id = ts.slot_id
        WHERE sl.typ = 'input' AND sl.ausfall IS NULL AND NOT sl.gruppenarbeit AND ti.pokale > 0 AND ti.attended_status = 'erledigt'
      `),
    ]);

    // Fachbuero-Flammen je Person im gewaehlten Halbjahr. Fachbueros haben meist kein Halbjahr
    // am Termin - dann zaehlt das Datum (wie in der Halbjahr-Uebersicht).
    const fbFlammenByUser = {};
    fbFlammenRes.rows.forEach(r => {
      const rhj = (r.halbjahr && String(r.halbjahr).trim()) || halbjahrForDate(r.datum);
      if (rhj !== hj) return;
      fbFlammenByUser[r.user_id] = (fbFlammenByUser[r.user_id] || 0) + Math.min(1, r.pokale || 0);
    });

    const progByUser = {};
    progRes.rows.forEach(row => {
      if (!progByUser[row.user_id]) progByUser[row.user_id] = {};
      try { progByUser[row.user_id][row.key] = JSON.parse(row.value); } catch { /* kein JSON: auslassen */ }
    });
    const lzkByUser = {};
    lzkRes.rows.forEach(row => {
      // Nur LZK mit Datum in diesem Halbjahr - die Rangliste zaehlt das Halbjahr.
      if (!row.datum || halbjahrForDate(row.datum) !== hj) return;
      if (!lzkByUser[row.user_id]) lzkByUser[row.user_id] = [];
      lzkByUser[row.user_id].push(row);
    });
    // access lookup: userId → { ltKey → { gesperrt, kurs } }
    const accessByUser = {};
    accessRes.rows.forEach(row => {
      if (!accessByUser[row.user_id]) accessByUser[row.user_id] = {};
      accessByUser[row.user_id][row.lerntheke] = { gesperrt: row.gesperrt, kurs: row.kurs };
    });
    const tsPresByUser = {};
    tsPresRes.rows.forEach(row => { (tsPresByUser[row.user_id] ||= []).push(row); });
    const tsListenByUser = {};
    tsListenRes.rows.forEach(row => { (tsListenByUser[row.user_id] ||= []).push(row); });
    // Je Fach eigene Pflicht-Mindestanzahl -> Halbjahre + Trophäen müssen pro (Klasse, Fach) getrennt bleiben.
    const tsHalbjahreByKlasseSubject = {};
    tsHalbjahrRes.rows.forEach(row => { const k = row.klasse + '|' + row.subjectId; (tsHalbjahreByKlasseSubject[k] ||= []).push(row.halbjahr); });
    const subjectThresholds = {};
    subjectsRes.rows.forEach(s => { subjectThresholds[s.id] = { pflichtP: s.pflichtP, pflichtZ: s.pflichtZ, key: s.key }; });
    let ich = null;

    const rows = usersRes.rows.map(u => {
      let pokale = 0, ownMax = 0;
      // Aufschluesselung - nur fuer die eigene Zeile zurueckgegeben ("Meine Flammen").
      const teile = { lerntheken: { earned: 0, max: 0 }, lzk: { earned: 0, max: 0 }, talks: {} };
      const uProg = progByUser[u.id] || {};
      const uAccess = accessByUser[u.id] || {};
      const globalKurs = u.kurs || 'E';
      allMeta.forEach(lt => {
        const acc = uAccess[lt.key];
        if (!acc || acc.gesperrt !== false) return; // gesperrt oder kein Eintrag → nicht zählen
        const lu = ltLookup[lt.key];
        if (!lu) return;
        const kurs = acc.kurs || globalKurs;
        const doneIds = uProg[lt.key] || [];
        // Lerntheken absolut: alle erledigten Stationen, egal in welchem Halbjahr.
        const doneCounts = {};
        doneIds.forEach(id => { const g = lu.stMap[id]; if (g) doneCounts[g] = (doneCounts[g] || 0) + 1; });
        Object.entries(lu.groups).forEach(([g, grp]) => {
          if (kurs === 'G' && g === 'Aufbau') return;
          if (grp.total <= 0) return;
          const f = tc(doneCounts[g] || 0, grp.required, grp.total);
          pokale += f; ownMax += 3;
          teile.lerntheken.earned += f; teile.lerntheken.max += 3;
        });
        (lzkByUser[u.id] || []).forEach(lzk => {
          if (lzk.lerntheke !== lt.key) return;
          if (kurs === 'G' && lzk.typ === 'Aufbau') return;
          pokale += lzk.pokale || 0;
          teile.lzk.earned += lzk.pokale || 0;
          if (lu.groups[lzk.typ]) { ownMax += 3; teile.lzk.max += 3; } // only count LZK max when entry exists (matches client)
        });
      });
      const vorFrei = { pokale, ownMax };
      // Freie LZK (ohne Lerntheke, jedes Fach): ein fester Termin zaehlt wie eine
      // Lerntheken-LZK 3 Flammen ins Maximum; offene/abgelehnte Anfragen zaehlen nicht.
      (lzkByUser[u.id] || []).forEach(lzk => {
        if (lzk.lerntheke || lzk.anfrage) return;
        pokale += lzk.pokale || 0;
        ownMax += 3;
      });
      teile.lzk.earned += pokale - vorFrei.pokale; teile.lzk.max += ownMax - vorFrei.ownMax;
      // Talk-Pokale je Fach getrennt berechnen (eigene Pflicht-Schwellen), dann summieren.
      const uPres = tsPresByUser[u.id] || [];
      const uListen = tsListenByUser[u.id] || [];
      Object.keys(subjectThresholds).map(Number).forEach(subjectId => {
        // Nur Halbjahre, in denen dieser Account schon existierte (sonst unerreichbares Maximum).
        const hjs = (tsHalbjahreByKlasseSubject[u.klasse + '|' + subjectId] || [])
          .filter(hj => halbjahrCountsForUser(hj, u.created_at));
        if (!hjs.length) return; // dieses Fach hat in der Klasse (noch) keine Talk-Slots -> nichts zu zählen
        const th = subjectThresholds[subjectId];
        const subPres = uPres.filter(r => r.subjectId === subjectId);
        const subListen = uListen.filter(r => r.subjectId === subjectId);
        const t = computeTalkingTrophies(hjs, subPres, subListen,
          buildTargetsResolver({ id: subjectId, pflichtP: th.pflichtP, pflichtZ: th.pflichtZ }, hjTargetsRes.rows));
        // Nur dieses Halbjahr (byHalbjahr liefert jedes einzeln).
        const imHj = t.byHalbjahr[hj] || { earned: 0, max: 0 };
        pokale += imHj.earned; ownMax += imHj.max;
        teile.talks[th.key] = { earned: imHj.earned, max: imHj.max };
      });
      // Fachbuero-Flammen zaehlen als Bonus: sie erhoehen die Flammen, nicht das Erreichbare.
      const fb = fbFlammenByUser[u.id] || 0;
      pokale += fb;
      teile.fabue = { earned: fb, max: 0 };
      if (u.id === req.session.userId) ich = { pokale, ownMax, teile };
      return { userId: u.id, username: u.username, pokale, ownMax, teile };
    });

    rows.sort((a, b) => b.pokale - a.pokale || a.username.localeCompare(b.username));
    // Datenschutz (2026-12-09): Schueler:innen bekommen die Liste OHNE Namen, Ids und
    // Aufschluesselung. Die Startseite zeigte die Namen nie, in der Antwort standen sie aber - im
    // Browser fuer alle nachzulesen. Die eigene Zeile traegt `ich: true` (daran erkennt die Seite "Du").
    if (req.session.role !== 'admin') {
      return res.json({ rows: rows.map(r => (r.userId === req.session.userId
        ? { pokale: r.pokale, ownMax: r.ownMax, ich: true } : { pokale: r.pokale, ownMax: r.ownMax })),
        globalMax, halbjahr: hj, ich });
    }
    // Lernbegleitungen (Flammen-Rangliste unter "Uebersichten", Personen-Fenster): Namen, Id und
    // Aufschluesselung jeder Zeile, dazu die Halbjahre zur Auswahl - das laufende und jedes, in dem
    // im Tandem etwas zaehlen kann (Talk-Termine, LZK mit Datum, Fachbuero-Flammen).
    const imTandem = new Set(usersRes.rows.map(u => u.id));
    const hjGueltig = h => /^\d{4}_[12]$/.test(h);
    const halbjahre = new Set([hj, halbjahrForDate(new Date())]);
    tsHalbjahrRes.rows.forEach(r => {
      const h = String(r.halbjahr || '').trim();
      if (r.klasse === req.session.klasse && hjGueltig(h)) halbjahre.add(h);
    });
    lzkRes.rows.forEach(r => { if (r.datum && imTandem.has(r.user_id)) halbjahre.add(halbjahrForDate(r.datum)); });
    fbFlammenRes.rows.forEach(r => {
      if (imTandem.has(r.user_id)) halbjahre.add((r.halbjahr && String(r.halbjahr).trim()) || halbjahrForDate(r.datum));
    });
    res.json({ rows, globalMax, halbjahr: hj, ich, halbjahre: [...halbjahre].filter(hjGueltig).sort().reverse() });
  } catch(e) { res.status(500).json({ error: e.message }); }
});

router.get('/api/lzk', requireLogin, async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT ${LZK_FELDER} FROM lzk l WHERE l.user_id=$1`,
      [req.session.userId]
    );
    res.json(r.rows);
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

// Schueler:in fragt eine freie LZK an (ohne Lerntheke). Schueler:innen legen LZK-Termine
// NIE selbst fest (Nutzervorgabe 2026-09-24) - es entsteht immer eine offene Anfrage,
// die die Lernbegleitung annimmt oder ablehnt. Ein Wunschtermin ist freiwillig.
router.post('/api/lzk', requireLogin, async (req, res) => {
  try {
    if (req.session.role !== 'student')
      return res.status(403).json({ error: 'Hier legen nur Schüler:innen ihre eigenen LZK an.' });
    const subjectId = parseInt(req.body.subjectId);
    const thema = String(req.body.thema || '').trim().slice(0, 200);
    const datum = String(req.body.datum || '').trim() || null;
    const subj = await pool.query(
      'SELECT id, nur_zugewiesen AS "nurZugewiesen" FROM subjects WHERE id=$1', [subjectId]);
    if (!subj.rows.length) return res.status(400).json({ error: 'Unbekanntes Fach.' });
    if (subj.rows[0].nurZugewiesen)
      return res.status(403).json({ error: 'In diesem Bereich vergibt die Lernbegleitung die Termine.' });
    if (datum && !istIsoDatum(datum)) return res.status(400).json({ error: 'Ungültiges Datum.' });
    if (datum && datum < heuteIsoLzk())
      return res.status(409).json({ error: 'Der Termin liegt in der Vergangenheit.' });
    const typ = lzkTyp(req.body.typ);
    const neu = await lzkUnterSperre(async client => {
      // Dieselbe Anfrage (auch ohne Wunschtermin) steht schon offen: die gilt.
      const da = await client.query(`
        SELECT id FROM lzk
        WHERE user_id=$1 AND lerntheke IS NULL AND anfrage='offen' AND subject_id=$2 AND typ=$3
          AND datum IS NOT DISTINCT FROM $4::date AND lower(btrim(thema)) = lower(btrim($5))
        ORDER BY id LIMIT 1
      `, [req.session.userId, subjectId, typ, datum, thema]);
      if (da.rows.length) return { id: da.rows[0].id, vorhanden: true };
      const r = await client.query(`
        INSERT INTO lzk (user_id, lerntheke, typ, datum, status, pokale, subject_id, thema, anfrage, herkunft, updated_at)
        VALUES ($1, NULL, $6, $2, 'ausstehend', 0, $3, $4, $5, 'selbst', NOW())
        RETURNING id
      `, [req.session.userId, datum, subjectId, thema, 'offen', typ]);
      return { id: r.rows[0].id, vorhanden: false };
    });
    res.json({ ok: true, id: neu.id, anfrage: 'offen', vorhanden: neu.vorhanden });
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

// Schueler:in zieht eine eigene Anfrage zurueck bzw. blendet eine abgelehnte aus. Ein
// bestaetigter Termin gehoert nicht mehr der Schueler:in allein - den verlegt oder
// streicht die Lernbegleitung (wie das Festlegen, siehe POST /api/lzk).
router.delete('/api/lzk/:id', requireLogin, async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT id, lerntheke, herkunft, status, anfrage FROM lzk WHERE id=$1 AND user_id=$2`,
      [req.params.id, req.session.userId]);
    if (!r.rows.length) return res.status(404).json({ error: 'Nicht gefunden.' });
    const l = r.rows[0];
    if (l.lerntheke) return res.status(409).json({ error: 'LZK einer Lerntheke änderst du in der Lerntheke.' });
    if (l.herkunft !== 'selbst') return res.status(409).json({ error: 'Diesen Termin hat die Lernbegleitung angelegt.' });
    if (l.status !== 'ausstehend') return res.status(409).json({ error: 'Die LZK ist schon bewertet.' });
    if (!l.anfrage) return res.status(409).json({ error: 'Der Termin ist bestätigt – sprich die Lernbegleitung an.' });
    await pool.query('DELETE FROM lzk WHERE id=$1', [l.id]);
    res.json({ ok: true });
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

// Student: set LZK datum (only if prerequisites met – server trusts client check, admin can always set)
// Lerntheke: Wunschtermin fuer die Basis-/Aufbau-LZK. Schueler:innen legen den Termin
// nie selbst fest (Nutzervorgabe 2026-09-24) - ein neuer oder geaenderter Wunsch ist
// immer eine offene Anfrage, auch wenn vorher schon ein Termin bestaetigt war. Eine
// bewertete LZK bleibt unangetastet.
router.post('/api/lzk/termin', requireLogin, async (req, res) => {
  try {
    const { lerntheke, typ } = req.body;
    const datum = String(req.body.datum || '').slice(0, 10);
    if (!lerntheke || !typ || !datum) return res.status(400).json({ error: 'Fehlende Angaben' });
    if (!istIsoDatum(datum)) return res.status(400).json({ error: 'Ungültiges Datum.' });
    const schueli = req.session.role === 'student';
    if (schueli && datum < heuteIsoLzk())
      return res.status(409).json({ error: 'Der Termin liegt in der Vergangenheit.' });
    const anfrage = schueli ? 'offen' : null;
    const r = await pool.query(`
      INSERT INTO lzk (user_id, lerntheke, typ, datum, status, pokale, updated_at, subject_id, anfrage)
      VALUES ($1,$2,$3,$4,'ausstehend',0,NOW(),(SELECT id FROM subjects WHERE key='mathe'),$5)
      ON CONFLICT (user_id, lerntheke, typ) DO UPDATE
      SET datum=$4, anfrage=$5, updated_at=NOW()
      WHERE lzk.status = 'ausstehend'
      RETURNING id
    `, [req.session.userId, lerntheke, typ, datum, anfrage]);
    if (!r.rows.length) return res.status(409).json({ error: 'Diese LZK ist schon bewertet.' });
    res.json({ ok: true, anfrage });
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

// Admin: get all LZK entries for students in their class
router.get('/api/admin/lzk', requireAdmin, async (req, res) => {
  try {
    const r = await pool.query(`
      SELECT ${LZK_FELDER}, l.user_id, l.updated_at, u.username
      FROM lzk l JOIN users u ON u.id=l.user_id
      WHERE u.klasse=$1 AND u.role='student'
      ORDER BY u.username, l.lerntheke, l.typ
    `, [req.session.klasse]);
    res.json(r.rows);
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

// Admin: LZK einer Lerntheke setzen (datum, status, pokale). Wird auch vom Python-Tool
// benutzt. Seit 2026-09-24 werden NUR die mitgeschickten Felder geaendert - vorher
// setzte ein Aufruf mit blossem Datum eine bestandene LZK samt Flammen zurueck.
router.post('/api/admin/lzk', requireAdmin, async (req, res) => {
  try {
    const { userId, lerntheke, typ } = req.body;
    if (!userId || !lerntheke || !typ) return res.status(400).json({ error: 'Fehlende Angaben' });
    if (req.body.status !== undefined && !LZK_STATUS.includes(req.body.status))
      return res.status(400).json({ error: 'Ungültiger Status' });
    if (req.body.datum && !istIsoDatum(String(req.body.datum).slice(0, 10)))
      return res.status(400).json({ error: 'Ungültiges Datum' });
    const person = await pool.query(
      "SELECT id FROM users WHERE id=$1 AND klasse=$2 AND role='student'", [userId, req.session.klasse]);
    if (!person.rows.length) return res.status(404).json({ error: 'Schüler:in nicht gefunden' });
    const erg = lzkErgebnis(req.body);
    const hatDatum = req.body.datum !== undefined;
    await pool.query(`
      INSERT INTO lzk (user_id, lerntheke, typ, datum, status, pokale, admin_id, updated_at, subject_id)
      VALUES ($1,$2,$3,$4,$5,$6,$7,NOW(),(SELECT id FROM subjects WHERE key='mathe'))
      ON CONFLICT (user_id, lerntheke, typ) DO UPDATE SET
        datum  = CASE WHEN $8  THEN EXCLUDED.datum  ELSE lzk.datum  END,
        status = CASE WHEN $9  THEN EXCLUDED.status ELSE lzk.status END,
        pokale = CASE WHEN $10 THEN EXCLUDED.pokale ELSE lzk.pokale END,
        admin_id=$7, updated_at=NOW()
    `, [userId, lerntheke, typ,
        hatDatum ? (String(req.body.datum || '').slice(0, 10) || null) : null,
        erg.status || 'ausstehend', erg.pokale || 0, req.session.userId,
        hatDatum, erg.status !== undefined, erg.pokale !== undefined]);
    res.json({ ok: true });
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

// Admin: freie LZK fuer eine oder mehrere Schueler:innen anlegen (ohne Lerntheke,
// fachgebunden). Jede Person bekommt ihre EIGENE LZK - gleicher Tag, gleiches Thema,
// aber Bewertung und Flammen bleiben personengebunden. userIds (Liste) oder, fuer
// aeltere Aufrufer, userId. Alles oder nichts: steht auch nur eine Person nicht in
// der eigenen Lerngruppe, wird gar nichts angelegt - sonst entstuende eine halbe Gruppe.
router.post('/api/admin/lzk/eintrag', requireAdmin, async (req, res) => {
  try {
    const roh = Array.isArray(req.body.userIds) ? req.body.userIds : [req.body.userId];
    const userIds = [...new Set(roh.map(x => parseInt(x)).filter(Boolean))];
    const subjectId = parseInt(req.body.subjectId);
    const thema = String(req.body.thema || '').trim().slice(0, 200);
    const datum = String(req.body.datum || '').trim();
    if (!userIds.length || !subjectId) return res.status(400).json({ error: 'Bitte mindestens eine Person auswählen.' });
    if (!istIsoDatum(datum)) return res.status(400).json({ error: 'Bitte ein Datum wählen.' });
    const [personen, subj] = await Promise.all([
      pool.query("SELECT id FROM users WHERE id = ANY($1::int[]) AND klasse=$2 AND role='student'",
        [userIds, req.session.klasse]),
      pool.query('SELECT id FROM subjects WHERE id=$1', [subjectId]),
    ]);
    if (personen.rows.length !== userIds.length)
      return res.status(404).json({ error: 'Mindestens eine Person gehört nicht zu dieser Lerngruppe – nichts angelegt.' });
    if (!subj.rows.length) return res.status(400).json({ error: 'Unbekanntes Fach' });
    const typ = lzkTyp(req.body.typ);
    // Alles in EINER Transaktion: entweder stehen danach alle LZK da oder keine.
    const { je: idJe, vorhanden } = await lzkUnterSperre(async client => {
      // Wer die gleiche feste LZK schon hat, behaelt sie - auch eine schon bewertete.
      const da = await client.query(`
        SELECT DISTINCT ON (user_id) user_id, id FROM lzk
        WHERE user_id = ANY($1::int[]) AND lerntheke IS NULL AND anfrage IS NULL
          AND subject_id=$2 AND typ=$3 AND datum=$4::date AND lower(btrim(thema)) = lower(btrim($5))
        ORDER BY user_id, id
      `, [userIds, subjectId, typ, datum, thema]);
      const je = new Map(da.rows.map(x => [x.user_id, x.id]));
      const fehlen = userIds.filter(u => !je.has(u));
      if (fehlen.length) {
        const r = await client.query(`
          INSERT INTO lzk (user_id, lerntheke, typ, datum, status, pokale, subject_id, thema, anfrage, herkunft, admin_id, updated_at)
          SELECT u, NULL, $6, $2, 'ausstehend', 0, $3, $4, NULL, 'lernbegleitung', $5, NOW()
          FROM unnest($1::int[]) AS u
          RETURNING id, user_id
        `, [fehlen, datum, subjectId, thema, req.session.userId, typ]);
        r.rows.forEach(x => je.set(x.user_id, x.id));
      }
      return { je, vorhanden: da.rows.length };
    });
    const ids = userIds.map(u => idJe.get(u));
    res.json({ ok: true, id: ids[0], ids, vorhanden });
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

// Admin: eine LZK aendern - Datum, Thema, Ergebnis (Status/Flammen) und/oder eine
// Anfrage entscheiden. Nur mitgeschickte Felder werden geaendert.
router.patch('/api/admin/lzk/:id', requireAdmin, async (req, res) => {
  try {
    const cur = await pool.query(`
      SELECT l.id, l.lerntheke, l.anfrage, l.datum IS NOT NULL AS "hatDatum"
      FROM lzk l JOIN users u ON u.id = l.user_id
      WHERE l.id=$1 AND u.klasse=$2 AND u.role='student'
    `, [req.params.id, req.session.klasse]);
    if (!cur.rows.length) return res.status(404).json({ error: 'Nicht gefunden' });
    const b = req.body;
    if (b.status !== undefined && !LZK_STATUS.includes(b.status))
      return res.status(400).json({ error: 'Ungültiger Status' });
    const sets = [], werte = [];
    const setze = (spalte, wert) => { werte.push(wert); sets.push(`${spalte}=$${werte.length}`); };
    if (b.datum !== undefined) {
      const d = String(b.datum || '').slice(0, 10);
      if (d && !istIsoDatum(d)) return res.status(400).json({ error: 'Ungültiges Datum' });
      setze('datum', d || null);
    }
    if (b.thema !== undefined) {
      if (cur.rows[0].lerntheke) return res.status(409).json({ error: 'Das Thema einer Lerntheken-LZK ist die Lerntheke.' });
      setze('thema', String(b.thema || '').trim().slice(0, 200));
    }
    if (b.typ !== undefined) {
      if (cur.rows[0].lerntheke) return res.status(409).json({ error: 'Basis/Aufbau einer Lerntheken-LZK steht fest.' });
      if (!LZK_TYPEN.includes(b.typ)) return res.status(400).json({ error: 'Ungültiger Typ' });
      setze('typ', b.typ);
    }
    if (b.anfrage !== undefined) {
      if (cur.rows[0].anfrage !== 'offen') return res.status(409).json({ error: 'Hier ist keine Anfrage offen.' });
      if (b.anfrage === 'annehmen') {
        // Angenommen heisst: es gibt einen festen Termin. Ohne Datum wuerde die LZK
        // nirgends im Kalender auftauchen.
        if (!cur.rows[0].hatDatum && !(b.datum && String(b.datum).trim()))
          return res.status(400).json({ error: 'Zum Annehmen bitte ein Datum festlegen.' });
        setze('anfrage', null);
      } else if (b.anfrage === 'ablehnen') {
        setze('anfrage', 'abgelehnt');
      } else return res.status(400).json({ error: 'Ungültige Entscheidung' });
    }
    const erg = lzkErgebnis(b);
    if (erg.status !== undefined) setze('status', erg.status);
    if (erg.pokale !== undefined) setze('pokale', erg.pokale);
    if (!sets.length) return res.status(400).json({ error: 'Nichts zu ändern' });
    setze('admin_id', req.session.userId);
    werte.push(cur.rows[0].id);
    await pool.query(`UPDATE lzk SET ${sets.join(', ')}, updated_at=NOW() WHERE id=$${werte.length}`, werte);
    res.json({ ok: true });
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

router.delete('/api/admin/lzk/:id', requireAdmin, async (req, res) => {
  try {
    const r = await pool.query(`
      DELETE FROM lzk l USING users u
      WHERE l.id=$1 AND u.id=l.user_id AND u.klasse=$2 AND u.role='student'
      RETURNING l.id
    `, [req.params.id, req.session.klasse]);
    if (!r.rows.length) return res.status(404).json({ error: 'Nicht gefunden' });
    res.json({ ok: true });
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

// Admin: get full progress (including inputs) of a specific student
router.get('/api/admin/student-progress/:userId', requireAdmin, async (req, res) => {
  try {
    const userId = req.params.userId;
    // Verify student belongs to admin's class
    const user = await pool.query(
      'SELECT id, username, klasse FROM users WHERE id=$1 AND klasse=$2 AND role=$3',
      [userId, req.session.klasse, 'student']
    );
    if (!user.rows.length) return res.status(404).json({ error: 'Nicht gefunden' });

    const rows = await pool.query(
      'SELECT key, value FROM progress WHERE user_id=$1',
      [userId]
    );
    const progress = {};
    rows.rows.forEach(r => { progress[r.key] = r.value; });
    res.json({ username: user.rows[0].username, progress });
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

module.exports = router;
