// Wunschliste für Fachbüro-Themen.
const router = require('express').Router();

const { pool } = require('../db');
const { requireLogin, requireAdmin } = require('../auth');
const { mayManageSlot, assignStudentsToSlot } = require('../lib/talks');

// ── Wunschliste ───────────────────────────────────────────────────────────────
// Schüler:innen tragen Themen ein, die sie sich als Fachbüro wünschen, und stimmen
// bei fremden Wünschen mit "ich auch" zu. Die Lernbegleitung sieht die Nachfrage
// und macht daraus einen Termin, zu dem alle Interessierten eingeladen werden.
//
// Namen der Interessierten bekommen NUR Admins: für Schüler:innen zählt die Zahl.
// Das nimmt den sozialen Druck raus, bei etwas mitzustimmen, weil bestimmte
// Leute dabei sind - und niemand braucht die Liste, um selbst zuzustimmen.
const WUNSCH_STATUS = ['offen', 'geplant', 'erledigt', 'abgelehnt'];

router.get('/api/wuensche', requireLogin, async (req, res) => {
  try {
    const uid = req.session.userId;
    const istAdmin = req.session.role === 'admin';
    // Wer den Wunsch gestellt hat, gehoert immer dazu (Nutzerwunsch 2026-11-04) - in der Zahl,
    // bei "ich bin dabei" und in den Namen, auch wenn das eigene "ich auch" fehlt.
    const r = await pool.query(`
      SELECT w.id, w.titel, w.beschreibung, w.status, w.notiz, w.slot_id AS "slotId",
             to_char(w.created_at,'YYYY-MM-DD') AS erstellt,
             w.subject_id AS "subjectId", sub.name AS "subjectName", sub.color AS "subjectColor",
             u.username AS "vonUsername", (w.user_id = $2) AS "vonMir",
             (SELECT COUNT(*) FROM users iu
              WHERE iu.id = w.user_id
                 OR iu.id IN (SELECT wi.user_id FROM wunsch_interesse wi WHERE wi.wunsch_id = w.id))::int AS anzahl,
             (w.user_id = $2 OR EXISTS (SELECT 1 FROM wunsch_interesse wi WHERE wi.wunsch_id = w.id AND wi.user_id = $2)) AS "ichDabei",
             COALESCE((SELECT json_agg(iu.username ORDER BY iu.username) FROM users iu
                       WHERE iu.id = w.user_id
                          OR iu.id IN (SELECT wi.user_id FROM wunsch_interesse wi WHERE wi.wunsch_id = w.id)), '[]') AS interessierte,
             to_char(sl.datum,'YYYY-MM-DD') AS "terminDatum", sl.uhrzeit AS "terminUhrzeit"
      FROM wunsch w
      LEFT JOIN subjects sub ON sub.id = w.subject_id
      LEFT JOIN users u ON u.id = w.user_id
      LEFT JOIN talking_slots sl ON sl.id = w.slot_id
      WHERE w.klasse = $1
      ORDER BY (w.status = 'offen') DESC, anzahl DESC, w.created_at DESC
    `, [req.session.klasse, uid]);
    // Wer den Wunsch gestellt hat und wer zugestimmt hat, sieht nur die Lernbegleitung.
    res.json(r.rows.map(w => istAdmin ? w
      : { ...w, interessierte: undefined, vonUsername: w.vonMir ? w.vonUsername : undefined }));
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

router.post('/api/wuensche', requireLogin, async (req, res) => {
  try {
    const titel = (req.body.titel || '').trim();
    const beschreibung = (req.body.beschreibung || '').trim();
    if (!titel) return res.status(400).json({ error: 'Bitte einen Titel angeben.' });
    if (titel.length > 120) return res.status(400).json({ error: 'Bitte kürzer fassen (max. 120 Zeichen).' });
    let subjId = parseInt(req.body.subjectId) || null;
    if (subjId) {
      const check = await pool.query('SELECT id FROM subjects WHERE id=$1', [subjId]);
      if (!check.rows.length) return res.status(400).json({ error: 'Ungültiges Fach' });
    } else {
      const mathe = await pool.query("SELECT id FROM subjects WHERE key='mathe'");
      subjId = mathe.rows[0] && mathe.rows[0].id;
    }
    const r = await pool.query(
      `INSERT INTO wunsch (klasse, subject_id, titel, beschreibung, user_id) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
      [req.session.klasse, subjId, titel, beschreibung, req.session.userId]
    );
    // Wer etwas vorschlägt, will es auch - sonst stünde da eine 0.
    await pool.query(
      `INSERT INTO wunsch_interesse (wunsch_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`,
      [r.rows[0].id, req.session.userId]
    );
    res.json({ ok: true, id: r.rows[0].id });
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

// "Ich auch" an- und abwählen. Nur solange der Wunsch offen ist: hängt schon ein
// Termin dran, wird über die Einladung entschieden, nicht mehr über die Liste.
router.post('/api/wuensche/:id/interesse', requireLogin, async (req, res) => {
  try {
    const w = await pool.query('SELECT id, status, user_id FROM wunsch WHERE id=$1 AND klasse=$2',
      [req.params.id, req.session.klasse]);
    if (!w.rows.length) return res.status(404).json({ error: 'Nicht gefunden' });
    if (w.rows[0].status !== 'offen') return res.status(409).json({ error: 'Dieser Wunsch ist schon abgehakt.' });
    // Die anfragende Person ist immer dabei - wer nicht mehr will, zieht den Wunsch zurueck.
    if (w.rows[0].user_id === req.session.userId) {
      return res.status(409).json({ error: 'Das ist dein eigener Wunsch – du bist sowieso dabei.' });
    }
    const vorhanden = await pool.query(
      'SELECT 1 FROM wunsch_interesse WHERE wunsch_id=$1 AND user_id=$2', [req.params.id, req.session.userId]);
    if (vorhanden.rows.length) {
      await pool.query('DELETE FROM wunsch_interesse WHERE wunsch_id=$1 AND user_id=$2',
        [req.params.id, req.session.userId]);
    } else {
      await pool.query('INSERT INTO wunsch_interesse (wunsch_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING',
        [req.params.id, req.session.userId]);
    }
    const n = await pool.query('SELECT COUNT(*)::int AS n FROM wunsch_interesse WHERE wunsch_id=$1', [req.params.id]);
    res.json({ ok: true, dabei: !vorhanden.rows.length, anzahl: n.rows[0].n });
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

// Eigener Wunsch zurückziehen, solange er offen ist. Admins dürfen immer löschen.
router.delete('/api/wuensche/:id', requireLogin, async (req, res) => {
  try {
    const w = await pool.query('SELECT id, user_id, status FROM wunsch WHERE id=$1 AND klasse=$2',
      [req.params.id, req.session.klasse]);
    if (!w.rows.length) return res.status(404).json({ error: 'Nicht gefunden' });
    const meiner = w.rows[0].user_id === req.session.userId && w.rows[0].status === 'offen';
    if (!meiner && req.session.role !== 'admin') return res.status(403).json({ error: 'Kein Zugriff' });
    await pool.query('DELETE FROM wunsch WHERE id=$1', [req.params.id]);
    res.json({ ok: true });
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

router.post('/api/admin/wuensche/:id/status', requireAdmin, async (req, res) => {
  try {
    const { status, notiz } = req.body;
    if (!WUNSCH_STATUS.includes(status)) return res.status(400).json({ error: 'Ungültiger Status' });
    const r = await pool.query(
      `UPDATE wunsch SET status=$1, notiz=$2, admin_id=$3, updated_at=NOW()
       WHERE id=$4 AND klasse=$5 RETURNING id`,
      [status, (notiz || '').trim(), req.session.userId, req.params.id, req.session.klasse]);
    if (!r.rows.length) return res.status(404).json({ error: 'Nicht gefunden' });
    res.json({ ok: true });
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

// Aus einem Wunsch wird ein Termin: der Slot ist schon angelegt (neu oder vorhanden),
// hier entsteht die Buchung und alle Interessierten werden eingeladen. Zeitkonflikte
// werden pro Person gemeldet, der Rest wird trotzdem eingetragen - dieselbe Regel
// wie beim Zuweisen von Hand.
// Seit 2026-12-04 (Nutzerwunsch) auch an einen schon GEBUCHTEN Fachbuero-Termin: die Buchung
// bleibt, wie sie ist (Thema, buchende Person), die Interessierten kommen dazu. Wer schon drin
// ist, wird nicht doppelt eingetragen (schonDabei); wer diesen Termin abgesagt hat, bleibt
// draussen und wird gemeldet (abgesagt) - statt still zu fehlen.
router.post('/api/admin/wuensche/:id/termin', requireAdmin, async (req, res) => {
  try {
    const slotId = parseInt(req.body.slotId);
    if (!slotId) return res.status(400).json({ error: 'Fehlende Angaben' });
    const w = await pool.query('SELECT id, titel FROM wunsch WHERE id=$1 AND klasse=$2',
      [req.params.id, req.session.klasse]);
    if (!w.rows.length) return res.status(404).json({ error: 'Wunsch nicht gefunden' });
    const slot = await pool.query('SELECT id, typ, thema, gruppenarbeit FROM talking_slots WHERE id=$1 AND klasse=$2',
      [slotId, req.session.klasse]);
    if (!slot.rows.length) return res.status(404).json({ error: 'Termin nicht gefunden' });
    // Ein Wunsch ist ein Fachbuero-Thema. Ein Talk hat eine vortragende Person, Zusagen und
    // Grenzen fuer Zuhoerende - da passt "alle Interessierten rein" nicht.
    if (slot.rows[0].typ !== 'input')
      return res.status(409).json({ error: 'Ein Wunsch wird ein Fachbüro – nimm einen Fachbüro-Termin.' });
    // Eine Gruppenarbeit gehoert der Gruppe, die sie bucht - Interessierte dazuzuladen passt nicht.
    if (slot.rows[0].gruppenarbeit)
      return res.status(409).json({ error: 'An eine Gruppenarbeit lässt sich kein Wunsch hängen – nimm einen anderen Termin.' });
    // Ein Wunsch darf nur an einen Termin gehaengt werden, den man auch aendern
    // duerfte - sonst belegt man den Termin einer anderen Lernbegleitung.
    const may = await mayManageSlot(req, slotId);
    if (!may.ok) return res.status(may.status).json({ error: may.error });

    // Eingeladen werden alle mit "ich auch" UND die Person, die den Wunsch gestellt hat
    // (Nutzerwunsch 2026-11-04) - vorher fehlte sie, wenn ihr eigenes "ich auch" fehlte.
    const interessierte = await pool.query(
      `SELECT u.id, u.username FROM users u
       WHERE u.role='student' AND u.klasse=$2 AND u.aktiv=true
         AND (u.id = (SELECT user_id FROM wunsch WHERE id=$1)
              OR u.id IN (SELECT wi.user_id FROM wunsch_interesse wi WHERE wi.wunsch_id=$1))
       ORDER BY u.id`,
      [req.params.id, req.session.klasse]);

    // Buchung: entweder es gibt schon eine (dann nur ergänzen) oder sie entsteht hier.
    const vorhanden = await pool.query('SELECT id, presenter_id, thema FROM talking_sessions WHERE slot_id=$1', [slotId]);
    // Wer im gebuchten Termin schon steht (buchende Person, eingetragen) bzw. ihn abgesagt hat.
    const drin = new Set(), abgesagtIds = new Set();
    if (vorhanden.rows.length) {
      if (vorhanden.rows[0].presenter_id) drin.add(vorhanden.rows[0].presenter_id);
      const bisher = await pool.query('SELECT listener_id, status FROM talking_invitations WHERE session_id=$1', [vorhanden.rows[0].id]);
      bisher.rows.forEach(r => (r.status === 'abgelehnt' ? abgesagtIds : drin).add(r.listener_id));
    }
    const schonDabei = interessierte.rows.filter(r => drin.has(r.id)).map(r => r.username);
    const abgesagt = interessierte.rows.filter(r => !drin.has(r.id) && abgesagtIds.has(r.id)).map(r => r.username);
    const ids = interessierte.rows.filter(r => !drin.has(r.id) && !abgesagtIds.has(r.id)).map(r => r.id);
    const { okIds, conflicts } = await assignStudentsToSlot(req.session.klasse, slotId, ids);

    let sessionId;
    if (vorhanden.rows.length) {
      sessionId = vorhanden.rows[0].id;
      // Gebucht, aber ohne Thema (weder an der Buchung noch am Termin): dann traegt die Buchung
      // den Titel des Wunsches - sonst wuessten die Dazugekommenen nicht, worum es geht.
      if (!(vorhanden.rows[0].thema || '').trim() && !(slot.rows[0].thema || '').trim()) {
        await pool.query('UPDATE talking_sessions SET thema=$1 WHERE id=$2', [w.rows[0].titel, sessionId]);
      }
    } else {
      const thema = (slot.rows[0].thema || '').trim() || w.rows[0].titel;
      const neu = await pool.query(
        'INSERT INTO talking_sessions (slot_id, presenter_id, thema) VALUES ($1,NULL,$2) RETURNING id',
        [slotId, thema]);
      sessionId = neu.rows[0].id;
      // Haengt der Wunsch an einem Termin, der noch ohne Thema ausgeschrieben war,
      // bekommt der Termin selbst den Titel - sonst stuende er in der Wochenansicht
      // weiterhin ohne Thema da.
      if (!(slot.rows[0].thema || '').trim()) {
        await pool.query('UPDATE talking_slots SET thema=$1 WHERE id=$2', [w.rows[0].titel, slotId]);
      }
    }
    let eingeladen = 0;
    for (const uid of okIds) {
      const neuEin = await pool.query(
        `INSERT INTO talking_invitations (session_id, listener_id, status) VALUES ($1,$2,'angenommen')
         ON CONFLICT (session_id, listener_id) DO NOTHING RETURNING id`,
        [sessionId, uid]);
      eingeladen += neuEin.rows.length;
    }
    await pool.query(
      `UPDATE wunsch SET status='geplant', slot_id=$1, admin_id=$2, updated_at=NOW() WHERE id=$3`,
      [slotId, req.session.userId, req.params.id]);
    res.json({ ok: true, eingeladen, conflicts, schonDabei, abgesagt });
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

module.exports = router;
