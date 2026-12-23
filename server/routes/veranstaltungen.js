// Veranstaltungen: Tage/Blöcke für die ganze Gruppe oder einen Teil sperren.
const router = require('express').Router();

const { pool, verbindung } = require('../db');
const { serverfehler } = require('../lib/hilfen');
const { requireAdmin } = require('../auth');
const { parseUhrzeitMin, veranstaltungTrifft } = require('../lib/konflikte');

// Eingaben pruefen: { fehler } oder { v: {titel, datumVon, datumBis, von, bis, alle}, personen }.
function veranstaltungLesen(body) {
  const titel = String(body.titel || '').trim().slice(0, 80);
  if (!titel) return { fehler: 'Bitte einen Titel angeben.' };
  const iso = x => /^\d{4}-\d{2}-\d{2}$/.test(String(x || '')) && !isNaN(new Date(x)) ? String(x) : null;
  const datumVon = iso(body.datumVon), datumBis = iso(body.datumBis) || datumVon;
  if (!datumVon) return { fehler: 'Bitte ein Datum angeben.' };
  if (datumBis < datumVon) return { fehler: 'Das Ende liegt vor dem Anfang.' };
  if ((new Date(datumBis) - new Date(datumVon)) / 864e5 > 62) return { fehler: 'Höchstens zwei Monate am Stück.' };
  let von = null, bis = null;
  if (body.von || body.bis) {
    const a = parseUhrzeitMin(body.von), b = parseUhrzeitMin(body.bis);
    if (a === null || b === null || b <= a) return { fehler: 'Bitte eine gültige Zeit angeben (Ende nach Beginn).' };
    const hhmm = m => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
    von = hhmm(a); bis = hhmm(b);
  }
  const alle = body.alle !== false;
  const personen = alle ? [] : [...new Set((Array.isArray(body.personen) ? body.personen : []).map(Number))].filter(Boolean);
  if (!alle && !personen.length) return { fehler: 'Bitte wählen, wer dabei ist – oder „ganze Gruppe“.' };
  return { v: { titel, datumVon, datumBis, von, bis, alle }, personen };
}

// Was liegt schon in der Zeit? frei = Termine ohne Buchung (nur bei "ganze Gruppe" - die gibt
// es dann nicht mehr), gebucht = Termine mit Betroffenen (bei "ganze Gruppe" alle Beteiligten,
// sonst nur die ausgewaehlten). Gebuchte bleiben stehen, die Lernbegleitung klaert sie selbst.
async function veranstaltungKollisionen(db, klasse, v, personen) {
  const r = await db.query(`
    SELECT s.id, to_char(s.datum,'YYYY-MM-DD') AS datum, s.uhrzeit, s.dauer, s.typ, sub.name AS fach,
           ts.id AS "sessionId",
           COALESCE((SELECT json_agg(json_build_object('id', x.id, 'name', x.username) ORDER BY x.username) FROM (
             SELECT u.id, u.username FROM users u WHERE u.id = ts.presenter_id
             UNION SELECT u.id, u.username FROM talking_invitations ti JOIN users u ON u.id = ti.listener_id
               WHERE ti.session_id = ts.id AND ti.status <> 'abgelehnt') x), '[]') AS leute
    FROM talking_slots s LEFT JOIN subjects sub ON sub.id = s.subject_id
    LEFT JOIN talking_sessions ts ON ts.slot_id = s.id
    WHERE s.klasse=$1 AND s.datum BETWEEN $2 AND $3
    ORDER BY s.datum, s.uhrzeit, s.id`, [klasse, v.datumVon, v.datumBis]);
  const frei = [], gebucht = [];
  for (const s of r.rows) {
    if (!veranstaltungTrifft(v, parseUhrzeitMin(s.uhrzeit), s.dauer || 45)) continue;
    const zeile = { id: s.id, datum: s.datum, uhrzeit: s.uhrzeit, typ: s.typ, fach: s.fach };
    if (!s.sessionId) { if (v.alle) frei.push(zeile); continue; }
    const leute = v.alle ? s.leute : s.leute.filter(x => personen.includes(x.id));
    if (v.alle || leute.length) gebucht.push({ ...zeile, personen: leute.map(x => x.name) });
  }
  return { frei, gebucht };
}

// Anlegen (id null) oder aendern. pruefen:true sieht nur nach, was in der Zeit schon liegt (die
// Seite zeigt es vor dem Speichern). freieLoeschen:true loescht beim Speichern die freien Termine
// in der Zeit (nur "ganze Gruppe") - in derselben Transaktion, und nur, was dann noch frei ist.
async function veranstaltungSpeichern(req, res, id) {
  const e = veranstaltungLesen(req.body);
  if (e.fehler) return res.status(400).json({ error: e.fehler });
  const { v, personen } = e;
  const client = await verbindung(req, res);
  if (!client) return;
  try {
    await client.query('BEGIN');
    // Immer mit "return await fehler(...)" - wie beim Austauschen der buchenden Person.
    const fehler = async (code, text) => { await client.query('ROLLBACK'); return res.status(code).json({ error: text }); };
    if (personen.length) {
      const da = await client.query(`SELECT count(*)::int AS n FROM users WHERE id = ANY($1::int[]) AND role='student' AND klasse=$2`,
        [personen, req.session.klasse]);
      if (da.rows[0].n !== personen.length) return await fehler(400, 'Ungültige Person');
    }
    if (id) {
      const alt = await client.query('SELECT id FROM veranstaltungen WHERE id=$1 AND klasse=$2 FOR UPDATE', [id, req.session.klasse]);
      if (!alt.rows.length) return await fehler(404, 'Nicht gefunden');
    }
    const kollisionen = await veranstaltungKollisionen(client, req.session.klasse, v, personen);
    if (req.body.pruefen) {
      await client.query('ROLLBACK');
      return res.json({ ok: true, kollisionen });
    }
    let vid = id;
    const werte = [v.titel, v.datumVon, v.datumBis, v.von, v.bis, v.alle, req.session.userId];
    if (id) {
      await client.query(`UPDATE veranstaltungen SET titel=$1, datum_von=$2, datum_bis=$3, von=$4, bis=$5, alle=$6,
        admin_id=$7, updated_at=NOW() WHERE id=$8`, [...werte, id]);
    } else {
      vid = (await client.query(`INSERT INTO veranstaltungen (titel, datum_von, datum_bis, von, bis, alle, admin_id, klasse)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`, [...werte, req.session.klasse])).rows[0].id;
    }
    await client.query('DELETE FROM veranstaltung_personen WHERE veranstaltung_id=$1', [vid]);
    for (const uid of personen)
      await client.query('INSERT INTO veranstaltung_personen (veranstaltung_id, user_id) VALUES ($1,$2)', [vid, uid]);
    let geloescht = 0;
    if (req.body.freieLoeschen && v.alle && kollisionen.frei.length) {
      const d = await client.query(`DELETE FROM talking_slots s WHERE s.id = ANY($1::int[]) AND s.klasse=$2
        AND NOT EXISTS (SELECT 1 FROM talking_sessions ts WHERE ts.slot_id = s.id)`,
        [kollisionen.frei.map(x => x.id), req.session.klasse]);
      geloescht = d.rowCount;
    }
    await client.query('COMMIT');
    res.json({ ok: true, id: Number(vid), geloescht, kollisionen });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    serverfehler(req, res, err);
  } finally { client.release(); }
}
router.post('/api/admin/veranstaltungen', requireAdmin, (req, res) => veranstaltungSpeichern(req, res, null));
router.put('/api/admin/veranstaltungen/:id', requireAdmin, (req, res) => veranstaltungSpeichern(req, res, req.params.id));
router.delete('/api/admin/veranstaltungen/:id', requireAdmin, async (req, res) => {
  try {
    const r = await pool.query('DELETE FROM veranstaltungen WHERE id=$1 AND klasse=$2 RETURNING id', [req.params.id, req.session.klasse]);
    if (!r.rows.length) return res.status(404).json({ error: 'Nicht gefunden' });
    res.json({ ok: true });
  } catch (e) { serverfehler(req, res, e); }
});

router.post('/api/admin/deadlines', requireAdmin, async (req, res) => {
  try {
    const { datum, titel } = req.body;
    if (!datum || !titel || !titel.trim()) return res.status(400).json({ error: 'Fehlende Angaben' });
    const r = await pool.query(
      'INSERT INTO math_deadlines (klasse, datum, titel, admin_id) VALUES ($1,$2,$3,$4) RETURNING id',
      [req.session.klasse, datum, titel.trim(), req.session.userId]
    );
    res.json({ ok: true, id: r.rows[0].id });
  } catch (e) { serverfehler(req, res, e); }
});

router.delete('/api/admin/deadlines/:id', requireAdmin, async (req, res) => {
  try {
    const r = await pool.query(
      'DELETE FROM math_deadlines WHERE id=$1 AND klasse=$2 RETURNING id',
      [req.params.id, req.session.klasse]
    );
    if (!r.rows.length) return res.status(404).json({ error: 'Nicht gefunden' });
    res.json({ ok: true });
  } catch (e) { serverfehler(req, res, e); }
});

module.exports = router;
