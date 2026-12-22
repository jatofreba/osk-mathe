// 🤒 krank/entschuldigt unter "Noch zu bewerten" (Wunsch einer Kollegin, 2026-11-18) - Server und
// Seite ZUSAMMEN (server_im_test + seite_im_test, pglite):
//  - Zuhoerende/weitere Vortragende kommen aus dem Talk (DELETE talking-invitations) - jetzt auch
//    mit ✗ (traegt nie Flammen); mit ○ oder Flammen bleibt die Zeile geschuetzt,
//  - die buchende Person: POST .../entschuldigt - die erste weitere vortragende Person uebernimmt
//    die Buchung mit ihrer eigenen Bewertung; traegt sonst niemand vor -> 409 keinVortrag und die
//    Seite bietet das Loeschen an,
//  - Rechte, Fehlerweg der Transaktion, Knopf und Klickweg auf der Seite.
// Seit 2026-12-20 heisst 🤒 "herausnehmen" (krank, entschuldigt oder falsch eingetragen):
//  - auch nach einer Bewertung (body.mitBewertung bzw. ?mitBewertung=1) - sie geht mit weg,
//  - Zuhoerende sofort ohne Fenster; ↩ Rueckgaengig stellt die Zeile ueber eine Marke genau
//    wieder her (POST /api/admin/talking-invitations/zurueck).
import { PGlite } from '@electric-sql/pglite';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { ladeServer } = require('../lib/server_im_test.js');
const { ladeSeite } = require('../lib/seite_im_test.js');
const { lies, liesServer } = require('../lib/quelle.js');

let ok = 0;
const pruefe = (n, b, e) => {
  if (!b) { console.error('FAIL: ' + n + (e !== undefined ? '\n      ' + String(typeof e === 'string' ? e : JSON.stringify(e)).slice(0, 2500) : '')); process.exit(1); }
  ok++; console.log('OK  ' + n);
};

const db = new PGlite();
const srv = await ladeServer(lies('server.js'), db);
const eins = async (sql, p) => (await db.query(sql, p || [])).rows[0];
const F = {};
for (const r of (await db.query(`SELECT id, key FROM subjects`)).rows) F[r.key] = r.id;
const neu = async (name, rolle = 'student', klasse = 'M3M4') => (await eins(
  `INSERT INTO users (username, password_hash, klasse, role, created_at) VALUES ($1,'x',$2,$3, NOW() - INTERVAL '2 years') RETURNING id`,
  [name, klasse, rolle])).id;
const LB = await neu('lb', 'admin');
const P = {};
for (const n of ['ada', 'bo', 'cleo', 'dan', 'eva', 'fin']) P[n] = await neu(n);
const A = { userId: LB, role: 'admin', klasse: 'M3M4' };

const tagIso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const tag = n => { const d = new Date(); d.setDate(d.getDate() + n); return tagIso(d); };
const hj = (() => { const h = new Date(), m = h.getMonth() + 1, y = h.getFullYear(), s = m >= 8 ? y : y - 1;
  return String(s).slice(-2) + String(s + 1).slice(-2) + '_' + (m >= 8 || m === 1 ? 1 : 2); })();
let stunde = 0;
const buchung = async (presenter, thema, typ = 'talk', klasse = 'M3M4') => {
  const s = (await eins(`INSERT INTO talking_slots (klasse, datum, uhrzeit, ort, halbjahr, admin_id, typ, dauer, subject_id, thema)
    VALUES ($1,$2,$3,'R1',$4,$5,$6,45,$7,'') RETURNING id`, [klasse, tag(-1), String(7 + stunde % 12).padStart(2, '0') + ':' + String(5 * Math.floor(stunde++ / 12)).padStart(2, '0'), hj, LB, typ, F.mathe])).id;
  return { slot: s, sess: (await eins(`INSERT INTO talking_sessions (slot_id, presenter_id, thema) VALUES ($1,$2,$3) RETURNING id`,
    [s, presenter, thema])).id };
};
const einl = async (sess, uid, rolle = 'zuhoeren', status = 'angenommen') => (await eins(
  `INSERT INTO talking_invitations (session_id, listener_id, status, rolle) VALUES ($1,$2,$3,$4) RETURNING id`, [sess, uid, status, rolle])).id;
const bewerte = (id, st, pk = 0, e = null) => db.query(`UPDATE talking_invitations SET attended_status=$2, pokale=$3, quality_emoji=$4 WHERE id=$1`, [id, st, pk, e]);
const sessZeile = sess => eins(`SELECT presenter_id AS p, presented_status AS st, pokale, quality_emoji AS e FROM talking_sessions WHERE id=$1`, [sess]);
const gibtEinl = async id => !!(await eins(`SELECT 1 FROM talking_invitations WHERE id=$1`, [id]));
const austragen = id => srv.rufe('delete', '/api/admin/talking-invitations/:id', { session: A, params: { id } });
const entschuldigt = (sess, session = A) => srv.rufe('post', '/api/admin/talking-sessions/:id/entschuldigt', { session, params: { id: sess } });

// ── E) Einladungen austragen ─────────────────────────────────────────────────
let t = await buchung(P.ada, 'Eins');
const boE = await einl(t.sess, P.bo), cleoE = await einl(t.sess, P.cleo), danE = await einl(t.sess, P.dan);
await bewerte(boE, 'nicht_erledigt');
let r = await austragen(boE);
pruefe('E1 mit ✗ (traegt keine Flammen) laesst sich austragen', r.code === 200 && !(await gibtEinl(boE)), r.body);
await bewerte(cleoE, 'erledigt', 0);
r = await austragen(cleoE);
pruefe('E2 mit ○ (hat stattgefunden) bleibt geschuetzt', r.code === 409 && await gibtEinl(cleoE), r.body);
await bewerte(danE, 'erledigt', 2);
r = await austragen(danE);
pruefe('E3 mit Flammen bleibt geschuetzt', r.code === 409 && await gibtEinl(danE), r.body);

// ── H) Herausnehmen nach einer Bewertung + Rueckgaengig (2026-12-20) ─────────
const LB2 = await neu('lb2', 'admin');
const loesche = (id, body, session = A) => srv.rufe('delete', '/api/admin/talking-invitations/:id', { session, params: { id }, body });
const zurueck = (marke, session = A) => srv.rufe('post', '/api/admin/talking-invitations/zurueck', { session, body: { marke } });
const einlZeile = async id => (await db.query(`SELECT * FROM talking_invitations WHERE id=$1`, [id])).rows[0];
await db.query(`UPDATE talking_invitations SET quality_emoji='🤩', herkunft='zugewiesen', gesehen_am=NOW() - INTERVAL '1 day' WHERE id=$1`, [danE]);
const danVorher = await einlZeile(danE);
r = await loesche(danE, { mitBewertung: true });
pruefe('H1 mitBewertung: dan (🔥🔥) kommt heraus - mit Marke fuer Rueckgaengig',
  r.code === 200 && typeof r.body.rueckgaengig === 'string' && r.body.rueckgaengig.length > 20 && !(await gibtEinl(danE)), r.body);
const marke = r.body.rueckgaengig;
r = await zurueck(marke, { ...A, userId: LB2 });
pruefe('H2 eine andere Lernbegleitung kann es nicht zuruecknehmen', r.code === 403 && !(await gibtEinl(danE)), r.body);
r = await zurueck(marke, { ...A, klasse: 'KLEIN' });
pruefe('H2b ... und kein anderes Tandem', r.code === 403 && !(await gibtEinl(danE)), r.body);
r = await zurueck(marke);
const danNachher = await einlZeile(danE);
pruefe('H3 Rueckgaengig: genau dieselbe Zeile - gleiche id, Zusage, Rolle, Bewertung, Emoji, Herkunft, gesehen',
  r.code === 200 && r.body.id === danE && JSON.stringify(danNachher) === JSON.stringify(danVorher), [danVorher, danNachher]);
r = await zurueck(marke);
pruefe('H4 dieselbe Marke ein zweites Mal: geht nicht mehr (410, mit Weg ueber "Beteiligte")',
  r.code === 410 && r.body.error.includes('Beteiligte') && (await db.query(`SELECT 1 FROM talking_invitations WHERE session_id=$1 AND listener_id=$2`, [t.sess, P.dan])).rows.length === 1, r.body);
r = await zurueck('gibt-es-nicht');
pruefe('H5 unbekannte Marke: 410', r.code === 410, r.body);
r = await zurueck(undefined);
pruefe('H5b ohne Marke: 410', r.code === 410, r.body);
{
  const tn = await buchung(P.ada, 'NB');
  const boN = await einl(tn.sess, P.bo);
  r = await loesche(boN, { nachbuchen: true });
  pruefe('H6 mit "Bitte neu buchen": keine Marke (sonst bliebe die Aufforderung stehen)', r.code === 200 && r.body.rueckgaengig === null, r.body);
  const fb = await buchung(P.ada, 'FB', 'input');
  const boF = await einl(fb.sess, P.bo);
  r = await loesche(boF, {});
  pruefe('H7 Fachbuero (×): keine Marke', r.code === 200 && r.body.rueckgaengig === null, r.body);
  const tw = await buchung(P.ada, 'Weg');
  const cleoW3 = await einl(tw.sess, P.cleo);
  r = await loesche(cleoW3, {});
  const mw = r.body.rueckgaengig;
  await db.query(`DELETE FROM talking_slots WHERE id=$1`, [tw.slot]);
  r = await zurueck(mw);
  pruefe('H8 Termin inzwischen geloescht: 410', r.code === 410 && r.body.error === 'Den Termin gibt es nicht mehr.', r.body);
  const td = await buchung(P.ada, 'Doppelt');
  const cleoD = await einl(td.sess, P.cleo);
  r = await loesche(cleoD, {});
  const md = r.body.rueckgaengig;
  await einl(td.sess, P.cleo);
  r = await zurueck(md);
  pruefe('H9 steht inzwischen wieder drin (z.B. ueber 👥): 409, nichts doppelt', r.code === 409
    && (await db.query(`SELECT 1 FROM talking_invitations WHERE session_id=$1 AND listener_id=$2`, [td.sess, P.cleo])).rows.length === 1, r.body);
  const tp = await buchung(P.ada, 'Bucht selbst');
  const boP = await einl(tp.sess, P.bo);
  r = await loesche(boP, {});
  const mp = r.body.rueckgaengig;
  await db.query(`UPDATE talking_sessions SET presenter_id=$1 WHERE id=$2`, [P.bo, tp.sess]);
  r = await zurueck(mp);
  pruefe('H10 bucht den Talk inzwischen selbst: 409', r.code === 409 && !(await gibtEinl(boP)), r.body);
}
pruefe('H11 Rueckgaengig nur fuer Lernbegleitungen (requireAdmin)',
  /router\.post\('\/api\/admin\/talking-invitations\/zurueck', requireAdmin,/.test(liesServer()));

// ── B) buchende Person entschuldigt ──────────────────────────────────────────
t = await buchung(P.ada, 'Zwei');
const evaE = await einl(t.sess, P.eva, 'vortrag', 'eingeladen');       // ohne Antwort - zaehlt nicht
const finE = await einl(t.sess, P.fin, 'vortrag', 'abgelehnt');        // Absage - zaehlt nicht
r = await entschuldigt(t.sess);
pruefe('B1 sonst traegt niemand (zugesagt) vor: 409 keinVortrag, nichts geaendert',
  r.code === 409 && r.body.keinVortrag === true && (await sessZeile(t.sess)).p === P.ada && await gibtEinl(evaE) && await gibtEinl(finE), r.body);
const boV = await einl(t.sess, P.bo, 'vortrag');
await bewerte(boV, 'erledigt', 3, '🤩');
const cleoV = await einl(t.sess, P.cleo, 'vortrag');
const danZ = await einl(t.sess, P.dan);
r = await entschuldigt(t.sess);
let z = await sessZeile(t.sess);
pruefe('B2 bo (erste weitere Vortragende) uebernimmt - mit ihrer Bewertung 🔥🔥🔥 🤩',
  r.code === 200 && r.body.neuId === P.bo && z.p === P.bo && z.st === 'erledigt' && z.pokale === 3 && z.e === '🤩', [r.body, z]);
pruefe('B3 bo steht nicht mehr auf der Liste, ada ist ganz raus, cleo und dan bleiben',
  !(await gibtEinl(boV)) && await gibtEinl(cleoV) && await gibtEinl(danZ)
  && !(await eins(`SELECT 1 FROM talking_invitations WHERE session_id=$1 AND listener_id=$2`, [t.sess, P.ada])));
r = await entschuldigt(t.sess);
pruefe('B4 jetzt bo entschuldigen: bewertet -> 409, bleibt', r.code === 409 && (await sessZeile(t.sess)).p === P.bo, r.body);
r = await srv.rufe('post', '/api/admin/talking-sessions/:id/entschuldigt', { session: A, params: { id: t.sess }, body: { mitBewertung: true } });
z = await sessZeile(t.sess);
pruefe('B4b mit mitBewertung (2026-12-20): bo (🔥🔥🔥) kommt trotzdem heraus, cleo uebernimmt unbewertet',
  r.code === 200 && z.p === P.cleo && z.st === 'ausstehend' && z.pokale === 0 && z.e === null && !(await gibtEinl(cleoV)), [r.body, z]);

t = await buchung(P.ada, 'Drei');
await db.query(`UPDATE talking_sessions SET presented_status='nicht_erledigt' WHERE id=$1`, [t.sess]);
const evaV = await einl(t.sess, P.eva, 'vortrag');
r = await entschuldigt(t.sess);
z = await sessZeile(t.sess);
pruefe('B5 ada hatte schon ✗: eva uebernimmt unbewertet (das ✗ war adas)', r.code === 200 && z.p === P.eva && z.st === 'ausstehend' && z.pokale === 0, z);

// ── R) Rechte und Fehlerwege ─────────────────────────────────────────────────
const fabue = await buchung(P.ada, 'FaBü', 'input');
r = await entschuldigt(fabue.sess);
pruefe('R1 beim Fachbuero nicht (dort gibt es ×)', r.code === 400, r.body);
const anders = await buchung(P.ada, 'Fremd', 'talk', 'KLEIN');
r = await entschuldigt(anders.sess);
pruefe('R2 Talk eines anderen Tandems: nicht gefunden', r.code === 404, r.body);
// rufe() startet nur den letzten Handler (ohne requireAdmin) - deshalb am Quelltext.
pruefe('R3 nur fuer Lernbegleitungen (requireAdmin)', /router\.post\('\/api\/admin\/talking-sessions\/:id\/entschuldigt', requireAdmin,/.test(liesServer())
  && srv.routen.filter(x => x.pfad === '/api/admin/talking-sessions/:id/entschuldigt').length === 1);
{
  // Scheitert das ROLLBACK, antwortet die Route trotzdem, und die Verbindung geht erst danach zurueck.
  const t4 = await buchung(P.ada, 'Vier');
  const echt = srv.pool.connect;
  const ablauf = [];
  srv.pool.connect = async () => {
    const c = await echt();
    return {
      query: async (sql, p) => {
        if (/^\s*ROLLBACK/i.test(sql)) { ablauf.push('rollback'); await c.query('ROLLBACK'); ablauf.push('rollback-ende'); throw new Error('Verbindung weg'); }
        return c.query(sql, p);
      },
      release() { ablauf.push('release'); c.release(); },
    };
  };
  let antwort = null, geworfen = null;
  try { antwort = await entschuldigt(t4.sess); } catch (e) { geworfen = e; }
  srv.pool.connect = echt;
  pruefe('R4 scheitert das ROLLBACK (niemand traegt vor), antwortet die Route', !geworfen && antwort && antwort.code >= 400, geworfen ? String(geworfen) : antwort);
  pruefe('R4b die Verbindung geht erst nach dem ROLLBACK zurueck', ablauf.indexOf('release') > ablauf.indexOf('rollback-ende'), ablauf);
  pruefe('R4c ... und ada bucht weiter', (await sessZeile(t4.sess)).p === P.ada);
}

// ── L) Termin loeschen mit ?mitBewertung=1 (🤒 bei der buchenden Person, die allein vortraegt) ──
{
  const loescheSlot = (id, query) => srv.rufe('delete', '/api/admin/talking-slots/:id', { session: A, params: { id }, query, body: {} });
  const da = async id => !!(await eins(`SELECT 1 FROM talking_slots WHERE id=$1`, [id]));
  const L = await buchung(P.eva, 'Allein-bewertet');
  await db.query(`UPDATE talking_sessions SET presented_status='erledigt', pokale=2 WHERE id=$1`, [L.sess]);
  r = await loescheSlot(L.slot, { mitBuchung: '1' });
  pruefe('L1 ohne mitBewertung: die eigene Bewertung schuetzt -> 409', r.code === 409 && await da(L.slot), r.body);
  const finL = await einl(L.sess, P.fin);
  await bewerte(finL, 'erledigt', 0);
  r = await loescheSlot(L.slot, { mitBuchung: '1', mitBewertung: '1' });
  pruefe('L2 mitBewertung, aber fin (hoert zu) ist bewertet: 409', r.code === 409 && await da(L.slot), r.body);
  await bewerte(finL, 'nicht_erledigt');
  r = await loescheSlot(L.slot, { mitBuchung: '1', mitBewertung: '1' });
  pruefe('L2b ... auch ein ✗ bei fin schuetzt', r.code === 409 && await da(L.slot), r.body);
  await bewerte(finL, 'ausstehend');
  r = await loescheSlot(L.slot, { mitBuchung: '1', mitBewertung: '1' });
  pruefe('L3 mitBewertung, nur die eigene Bewertung: geloescht', r.code === 200 && !(await da(L.slot)), r.body);
}

// ── S) Seite: "Noch zu bewerten" ─────────────────────────────────────────────
await db.query(`DELETE FROM talking_slots`);
const S1 = await buchung(P.ada, 'Kreise');                 // ada bucht, bo traegt mit vor, cleo/dan hoeren zu
const boS = await einl(S1.sess, P.bo, 'vortrag'), cleoS = await einl(S1.sess, P.cleo), danS = await einl(S1.sess, P.dan);
await bewerte(danS, 'erledigt', 1);
const S2 = await buchung(P.eva, 'Allein');                 // eva bucht allein, fin hoert zu
const finS = await einl(S2.sess, P.fin);

const seite = ladeSeite();
const wer = { userId: LB, username: 'lb', role: 'admin', klasse: 'M3M4' };
let offen = 0;
const serverFetch = srv.fetchFuer(() => ({ userId: wer.userId, role: wer.role, klasse: wer.klasse }));
seite.kontext.fetch = async (...a) => { offen++; try { return await serverFetch(...a); } finally { offen--; } };
const meldungen = [], fragen = [];
let antwort = true;
seite.kontext.alert = t2 => meldungen.push(String(t2));
seite.kontext.confirm = t2 => { fragen.push(String(t2)); return antwort; };
const ruhe = async () => { do { await new Promise(r2 => setTimeout(r2, 5)); } while (offen > 0); await new Promise(r2 => setTimeout(r2, 5)); };
const lauf = (code, werte) => seite.lauf(code, werte);
const html = () => seite.element('talking-admin').innerHTML;
await lauf(`me = __werte.me; activeSubject = 'mathe'; subjectsMeta = []; loadSubjectsMeta()`, { me: wer }); await ruhe();
await lauf('loadTalkingAdmin()'); await ruhe();
lauf(`talkZbWaehlen(${S1.sess}, 'offen')`);
const personZeile = (h, name) => (h.match(new RegExp(`<div class="tzb-person">\\s*<span class="tzb-name">[^<]*${name}[\\s\\S]*?</span>\\s*</div>`)) || [''])[0];
let h = html();
pruefe('S1 Erklaerung nennt 🤒 als "herausnehmen"', h.includes('🤒 herausnehmen – krank, entschuldigt oder falsch eingetragen (zählt nicht, kein ✗)'));
const cz = personZeile(h, 'cleo');
pruefe('S2 🤒 steht zwischen ✗ und ○', cz.indexOf('>✗<') < cz.indexOf('>🤒<') && cz.indexOf('>🤒<') < cz.indexOf('>○<')
  && cz.includes(`onclick="talkZbEntschuldigt('attended', ${cleoS})">🤒</button>`) && !/aria-pressed="[^"]*"[^>]*talkZbEntschuldigt/.test(cz), cz);
const dz = personZeile(h, 'dan');
pruefe('S3 bei Flammen (dan) nicht mehr ausgegraut - der Hinweis sagt, dass die Bewertung mit weggeht',
  dz.includes('title="herausnehmen – krank, entschuldigt oder falsch eingetragen (zählt nicht, kein ✗); die Bewertung geht mit weg"')
  && !dz.includes('disabled'), dz);

// Zuhoerende: sofort, ohne Fenster, danach "↩ Rückgängig" im Hinweis.
const hinweise = [], modale = [];
seite.kontext.hinweisMitKnopf = (text, knopf, aktion) => { hinweise.push({ text, knopf, aktion }); };
const echtOeffnen = seite.kontext.openModal;
seite.kontext.openModal = id => { modale.push(id); return echtOeffnen(id); };
const fenster = () => [seite.element('storno-kopf').textContent, seite.element('storno-info').textContent];
const cleoVorher = await einlZeile(cleoS);
// Was der Reiter unterwegs zeigt: ein "Lade…" dazwischen liesse die Ansicht springen.
const reiter = seite.element('talking-admin');
const zugriff = Object.getOwnPropertyDescriptor(reiter, 'innerHTML');
const gezeigt = [];
Object.defineProperty(reiter, 'innerHTML', { configurable: true, get: zugriff.get, set(v) { gezeigt.push(String(v)); zugriff.set.call(this, v); } });
await lauf(`talkZbEntschuldigt('attended', ${cleoS})`); await ruhe();
h = html();
pruefe('S4 🤒 bei cleo (hoert zu): sofort heraus, ohne Fenster - der Talk bleibt aufgeklappt, ohne "Lade…"',
  !(await gibtEinl(cleoS)) && modale.length === 0 && !personZeile(h, 'cleo') && personZeile(h, 'bo')
  && gezeigt.length >= 1 && !gezeigt.some(g => g.includes('Lade…')), [modale, h.slice(0, 300)]);
pruefe('S5 ... danach der Hinweis mit "↩ Rückgängig"', hinweise.length === 1 && hinweise[0].text === 'cleo ist aus dem Talk genommen.'
  && hinweise[0].knopf === '↩ Rückgängig' && meldungen.length === 0 && fragen.length === 0, hinweise);
await hinweise[0].aktion(); await ruhe();
pruefe('S6 ↩ Rückgängig: cleo ist wieder da - genau dieselbe Zeile, wieder in der Liste',
  JSON.stringify(await einlZeile(cleoS)) === JSON.stringify(cleoVorher) && !!personZeile(html(), 'cleo'), [cleoVorher, await einlZeile(cleoS)]);
await hinweise[0].aktion(); await ruhe();
pruefe('S6b ein zweites Mal (Marke verbraucht): Fehlermeldung, cleo nur einmal da',
  meldungen.at(-1) === 'Rückgängig geht nicht mehr - bitte über „👥 Beteiligte bearbeiten“ wieder eintragen.'
  && (await db.query(`SELECT 1 FROM talking_invitations WHERE session_id=$1 AND listener_id=$2`, [S1.sess, P.cleo])).rows.length === 1, meldungen);
meldungen.length = 0;
await lauf(`talkZbEntschuldigt('attended', ${danS})`); await ruhe();
pruefe('S7 dan (🔥): auch mit Bewertung heraus - der Hinweis sagt, dass sie mit weg ist', !(await gibtEinl(danS)) && modale.length === 0
  && hinweise.at(-1).text === 'dan ist aus dem Talk genommen – die Bewertung (🔥) ist mit weg.', hinweise.at(-1));
await hinweise.at(-1).aktion(); await ruhe();
const danZurueck = await einlZeile(danS);
pruefe('S7b ↩: dan wieder da, mit 🔥', !!danZurueck && danZurueck.attended_status === 'erledigt' && danZurueck.pokale === 1, danZurueck);
const nHinweise = hinweise.length;
await lauf(`Promise.all([talkZbEntschuldigt('attended', ${cleoS}), talkZbEntschuldigt('attended', ${cleoS})])`); await ruhe();
pruefe('S8 Doppeltippen: einmal heraus, ein Hinweis, keine Fehlermeldung', !(await gibtEinl(cleoS))
  && hinweise.length === nHinweise + 1 && meldungen.length === 0, [hinweise.length - nHinweise, meldungen]);

// Vortragende: weiter mit Fenster ("Bitte neu buchen", Uebergabe der Buchung).
await lauf(`talkZbEntschuldigt('presented', ${S1.sess})`); await ruhe();
const f9 = fenster(), okText = seite.element('storno-ok').textContent;
await lauf('stornoAusfuehren()'); await ruhe();
z = await sessZeile(S1.sess);
pruefe('S9 ada (bucht) heraus: Fenster nennt bo als Nachfolge, Knopf "Herausnehmen", bo bucht jetzt',
  f9[0] === '🤒 ada aus dem Talk nehmen' && okText === 'Herausnehmen'
  && f9[1] === 'bo übernimmt die Buchung (mit der eigenen Bewertung). ada kommt aus dem Talk – ohne ✗, der Talk zählt für ada nicht.'
  && z.p === P.bo && !(await gibtEinl(boS)), [f9, okText, z]);

const S4 = await buchung(P.ada, 'Bewertet');
await db.query(`UPDATE talking_sessions SET presented_status='erledigt', pokale=2, quality_emoji='🤩' WHERE id=$1`, [S4.sess]);
await einl(S4.sess, P.cleo, 'vortrag');
await lauf('talkingAdminAktualisieren()'); await ruhe();
await lauf(`talkZbEntschuldigt('presented', ${S4.sess})`); await ruhe();
const f10 = fenster();
await lauf('stornoAusfuehren()'); await ruhe();
z = await sessZeile(S4.sess);
pruefe('S10 ada mit 🔥🔥 🤩: das Fenster sagt "geht mit weg" - cleo uebernimmt unbewertet',
  f10[1].endsWith('ada kommt aus dem Talk – ohne ✗, der Talk zählt für ada nicht. Die Bewertung (🔥🔥 🤩) geht mit weg.')
  && z.p === P.cleo && z.st === 'ausstehend' && z.pokale === 0 && meldungen.length === 0, [f10, z, meldungen]);

const S5 = await buchung(P.eva, 'Mit');
const finV = await einl(S5.sess, P.fin, 'vortrag');
await bewerte(finV, 'erledigt', 3);
await lauf('talkingAdminAktualisieren()'); await ruhe();
await lauf(`talkZbEntschuldigt('mitvortrag', ${finV})`); await ruhe();
const f11 = fenster(), finHaken = seite.element('storno-p-' + P.fin).checked;
await lauf('stornoAusfuehren()'); await ruhe();
pruefe('S11 fin traegt mit vor (🔥🔥🔥): Fenster mit "geht mit weg", "Bitte neu buchen" vorgehakt - heraus',
  f11[0] === '🤒 fin aus dem Talk nehmen'
  && f11[1] === 'fin kommt aus diesem Talk – ohne ✗, der Talk zählt für fin nicht. Die Bewertung (🔥🔥🔥) geht mit weg.'
  && finHaken && !(await gibtEinl(finV)) && meldungen.length === 0, [f11, finHaken, meldungen]);

await lauf(`talkZbEntschuldigt('presented', ${S2.sess})`); await ruhe();
const f12 = fenster();
await lauf('stornoAusfuehren()'); await ruhe();
pruefe('S12 eva bucht allein: Loeschen mit Grund angeboten - Talk weg',
  f12[0] === '🗑 Termin löschen' && f12[1].startsWith('eva kommt heraus, und sonst trägt niemand vor – der Talk fällt aus. Talk am ')
  && fragen.length === 0 && !(await eins(`SELECT 1 FROM talking_slots WHERE id=$1`, [S2.slot])) && !(await gibtEinl(finS)), f12);

const S3 = await buchung(P.eva, 'Allein2');
const finS3 = await einl(S3.sess, P.fin);
await bewerte(finS3, 'erledigt', 0);
await lauf('talkingAdminAktualisieren()'); await ruhe();
await lauf(`talkZbEntschuldigt('presented', ${S3.sess})`); await ruhe();
pruefe('S13 ... ist dort jemand anderes bewertet: Hinweis mit Grund, nichts geloescht',
  meldungen.at(-1).startsWith('eva kommt heraus, und sonst trägt niemand vor – der Talk fällt aus.\n\nHier ist schon jemand bewertet')
  && !!(await eins(`SELECT 1 FROM talking_slots WHERE id=$1`, [S3.slot])), meldungen.at(-1));

const nMeldungen = meldungen.length;
const S6 = await buchung(P.dan, 'Allein3');
await db.query(`UPDATE talking_sessions SET presented_status='erledigt', pokale=2 WHERE id=$1`, [S6.sess]);
await lauf('talkingAdminAktualisieren()'); await ruhe();
await lauf(`talkZbEntschuldigt('presented', ${S6.sess})`); await ruhe();
const f14 = fenster();
await lauf('stornoAusfuehren()'); await ruhe();
pruefe('S14 dan traegt allein vor und hat 🔥🔥: Loeschen sagt "geht mit weg" - Talk weg',
  f14[0] === '🗑 Termin löschen'
  && f14[1].startsWith('dan kommt heraus, und sonst trägt niemand vor – der Talk fällt aus. Die Bewertung von dan (🔥🔥) geht mit weg. Talk am ')
  && !(await eins(`SELECT 1 FROM talking_slots WHERE id=$1`, [S6.slot])) && meldungen.length === nMeldungen, [f14, meldungen]);

const S7 = await buchung(P.dan, 'Knopf');
await db.query(`UPDATE talking_sessions SET presented_status='erledigt', pokale=1 WHERE id=$1`, [S7.sess]);
await lauf('talkingAdminAktualisieren()'); await ruhe();
await lauf(`talkZbLoeschen(${S7.slot})`); await ruhe();
pruefe('S15 der Knopf "🗑 Termin löschen" selbst schuetzt weiter jede Bewertung',
  meldungen.at(-1).startsWith('Hier ist schon jemand bewertet') && !!(await eins(`SELECT 1 FROM talking_slots WHERE id=$1`, [S7.slot])), meldungen.at(-1));

// ── W) Wochenleiste und Fenster "Beteiligte": dieselbe Regel wie der Server ───
const W = await buchung(P.ada, 'Woche');
const boW = await einl(W.sess, P.bo), cleoW = await einl(W.sess, P.cleo);
await bewerte(boW, 'nicht_erledigt');
await bewerte(cleoW, 'erledigt', 1);
await db.query(`UPDATE talking_sessions SET presented_status='erledigt', pokale=2 WHERE id=$1`, [W.sess]);
await lauf('loadCalendar()'); await ruhe();
lauf(`document.getElementById('cal-adminweek').innerHTML = '<div id="aw-actionbar"></div>'; _awPicked = ${W.slot}; awRenderBar();`);
const bar = seite.element('aw-actionbar').innerHTML;
pruefe('W1 Wochenleiste: × bei bo (✗), nicht bei cleo (🔥) - auch wenn der Vortrag schon bewertet ist',
  bar.includes(`calRemoveInvitee(${boW})`) && !bar.includes(`calRemoveInvitee(${cleoW})`), bar);
await lauf('talkingAdminAktualisieren()'); await ruhe();
lauf(`openTalkBeteiligte(${W.sess}, 'talks')`);
const liste = seite.element('tbet-liste').innerHTML;
pruefe('W2 Fenster "Beteiligte": ✕ bei bo (✗), nicht bei cleo', liste.includes(`talkBeteiligteEntfernen(${boW})`)
  && !liste.includes(`talkBeteiligteEntfernen(${cleoW})`), liste);

console.log(`\n${ok} Pruefungen ok`);
process.exit(0);
