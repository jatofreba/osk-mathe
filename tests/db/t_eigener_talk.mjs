// Eigener Talk ohne Talks-Reiter (Wunsch des Users 2026-12-09):
//  - Schueler:innen haben keinen Talks-Reiter mehr (gebucht/geantwortet wird in Woche und Kalender,
//    der Stand steht auf der Startseite und in "Mein Halbjahr"). Alte Wege dorthin fuehren zu
//    "Mein Halbjahr", die Startseiten-Karte verweist auf Kalender bzw. Mein Halbjahr.
//  - Am selbst gebuchten Talk (auch einem anderen Format) gibt es in "Meine Woche" und "Mein Kalender"
//    "👥 Einladen / ausladen": ein Fenster mit allen Beteiligten (✓/⏳/✗, × zum Ausladen nach den
//    Regeln des Servers) und der Auswahl fuer weitere Personen in den Grenzen des Termins.
//  - Nur solange der Talk offen ist: nicht bewertet, nicht vorbei, nicht ausgefallen, nicht als
//    Mit-Vortrag und nicht am Fachbuero.
// Server und Seite ZUSAMMEN (server_im_test + seite_im_test, pglite).
import { PGlite } from '@electric-sql/pglite';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { ladeServer } = require('../lib/server_im_test.js');
const { ladeSeite } = require('../lib/seite_im_test.js');
const { lies } = require('../lib/quelle.js');

let ok = 0;
const pruefe = (n, b, e) => {
  if (!b) { console.error('FAIL: ' + n + (e !== undefined ? '\n      ' + String(typeof e === 'string' ? e : JSON.stringify(e)).slice(0, 3000) : '')); process.exit(1); }
  ok++; console.log('OK  ' + n);
};

const db = new PGlite();
const srv = await ladeServer(lies('server.js'), db);
const eins = async (sql, p) => (await db.query(sql, p || [])).rows[0];
const F = {};
for (const r of (await db.query(`SELECT id, key FROM subjects`)).rows) F[r.key] = r.id;
const neu = async (name, rolle = 'student') => (await eins(
  `INSERT INTO users (username, password_hash, klasse, role, aktiv) VALUES ($1,'x','M3M4',$2,true) RETURNING id`, [name, rolle])).id;
const LB = await neu('lb', 'admin');
const P = {};
for (const n of ['dan', 'gil', 'hal', 'eli', 'fay', 'ida', 'kim', '<i>zo</i>', 'lou', 'mo']) P[n] = await neu(n);

const tagIso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const tag = n => { const h = new Date(); return tagIso(new Date(h.getFullYear(), h.getMonth(), h.getDate() + n)); };
const slot = async (datum, uhr, { typ = 'talk', fmt = null } = {}) => (await eins(
  `INSERT INTO talking_slots (klasse, datum, uhrzeit, ort, halbjahr, admin_id, typ, dauer, subject_id,
     bezeichnung, zaehlt, max_vortragende, max_zuhoerende)
   VALUES ('M3M4',$1,$2,'R1','2627_1',$3,$4,45,$5,$6,$7,$8,$9) RETURNING id`,
  [datum, uhr, LB, typ, F.mathe, fmt ? fmt.bezeichnung : null, fmt ? fmt.zaehlt : true,
   fmt ? fmt.maxV : null, fmt ? fmt.maxZ : null])).id;
const buche = async (s, p, thema, status = 'ausstehend') => (await eins(
  `INSERT INTO talking_sessions (slot_id, presenter_id, thema, presented_status) VALUES ($1,$2,$3,$4) RETURNING id`, [s, P[p], thema, status])).id;
const einl = async (sess, name, rolle = 'zuhoeren', status = 'angenommen', attended = 'ausstehend') => (await eins(
  `INSERT INTO talking_invitations (session_id, listener_id, status, rolle, attended_status) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
  [sess, P[name], status, rolle, attended])).id;
const einladungVon = (sess, name) => eins(`SELECT * FROM talking_invitations WHERE session_id=$1 AND listener_id=$2`, [sess, P[name]]);

// dans Talk in 5 Tagen: gil traegt mit vor (zugesagt), hal hat abgesagt; eli zugesagt, fay noch offen,
// ida abgesagt, kim schon bewertet (Regel: dann kein ×), zo (Name mit HTML) noch offen.
const tT = tag(5);
const sT = await slot(tT, '10:45');
const T = await buche(sT, 'dan', 'Brüche');
const E = {
  gil: await einl(T, 'gil', 'vortrag', 'angenommen'), hal: await einl(T, 'hal', 'vortrag', 'abgelehnt'),
  eli: await einl(T, 'eli'), fay: await einl(T, 'fay', 'zuhoeren', 'eingeladen'), ida: await einl(T, 'ida', 'zuhoeren', 'abgelehnt'),
  kim: await einl(T, 'kim', 'zuhoeren', 'angenommen', 'erledigt'), zo: await einl(T, '<i>zo</i>', 'zuhoeren', 'eingeladen'),
};
// Weitere Termine dans: Fachbuero, vorbei, bewertet, ausgefallen; gils Talk mit dan als Mit-Vortrag;
// ein Checkout (anderes Format, zaehlt nicht) fuer hoechstens 2 Vortragende und 1 Zuhoerende.
const sF = await slot(tag(6), '08:00', { typ: 'input' }); await buche(sF, 'dan', 'Fragen');
const sP = await slot(tag(-2), '08:00'); await buche(sP, 'dan', 'Alt');
const sR = await slot(tag(7), '08:00'); const R = await buche(sR, 'dan', 'Schon bewertet', 'erledigt');
const sA = await slot(tag(8), '08:00'); await buche(sA, 'dan', 'Krank'); await db.query(`UPDATE talking_slots SET ausfall='krank' WHERE id=$1`, [sA]);
const sG = await slot(tag(9), '08:00'); const G = await buche(sG, 'gil', 'Gils Talk'); await einl(G, 'dan', 'vortrag', 'angenommen');
const sC = await slot(tag(10), '08:00', { fmt: { bezeichnung: 'Checkout', zaehlt: false, maxV: 2, maxZ: 1 } });
const C = await buche(sC, 'dan', 'Rückblick');

// ── Seite ────────────────────────────────────────────────────────────────────
const seite = ladeSeite();
let wer = { userId: P.dan, username: 'dan', role: 'student', klasse: 'M3M4' };
let offen = 0, kaputt = null;
const tor = {};       // url -> Promise: die NAECHSTE Antwort darauf wartet, bis das Tor aufgeht
const abrufe = [];
const serverFetch = srv.fetchFuer(() => ({ userId: wer.userId, role: wer.role, klasse: wer.klasse }));
seite.kontext.fetch = async (url, opt = {}) => {
  abrufe.push((opt.method || 'GET') + ' ' + String(url)); offen++;
  try {
    if (kaputt && String(url).startsWith(kaputt)) return { ok: false, status: 500, json: async () => ({ error: 'kaputt' }) };
    if (tor[url]) { const t = tor[url]; delete tor[url]; await t; }
    return await serverFetch(url, opt);
  } finally { offen--; }
};
const ruhe = async (bis = 0) => { do { await new Promise(r => setTimeout(r, 5)); } while (offen > bis); await new Promise(r => setTimeout(r, 5)); };
const meldungen = [], fragen = [];
let antwort = true;
seite.kontext.alert = t => meldungen.push(String(t));
seite.kontext.confirm = t => { fragen.push(String(t)); return antwort; };
const lauf = (code, werte) => seite.lauf(code, werte);
const html = id => (seite.element(id) || {}).innerHTML || '';
const el = id => seite.element(id);
// Welche Fenster offen sind (classList ist in der Attrappe stumm).
seite.kontext.__offen = new Set();
lauf(`(() => { const o = openModal, c = closeModal;
  openModal = id => { __offen.add(id); o(id); }; closeModal = id => { __offen.delete(id); c(id); }; })()`);
const fensterOffen = () => seite.kontext.__offen.has('modal-talking-invite');
await lauf(`me = __werte.me; activeSubject = 'mathe'; subjectsMeta = []; loadSubjectsMeta()`, { me: wer }); await ruhe();
const kalender = async datum => {
  await lauf(`(async () => { calData = await (await fetch('/api/calendar')).json(); calSelected = __werte.d; renderCalDetail(); })()`, { d: datum });
  await ruhe();
};
const eintrag = id => JSON.parse(lauf(`JSON.stringify(calData.slots.find(s => s.id === ${id}))`));
const kaestchen = () => [...html('tinvite-classmates').matchAll(/<input type="checkbox" value="(\d+)" class="([^"]+)"/g)].map(m => ({ id: +m[1], klasse: m[2] }));
const haken = ids => seite.setzeQsa(sel => {
  const klasse = sel.replace(/:checked$/, '').replace(/^\./, '');
  return kaestchen().filter(k => k.klasse === klasse).map(k => ({ value: String(k.id), checked: ids.includes(k.id), disabled: false }));
});
const MINE = '/api/talking-sessions/mine?subject=mathe';

// ── R) kein Talks-Reiter mehr ────────────────────────────────────────────────
await lauf(`showSubjectTalking('mathe')`); await ruhe();
pruefe('R1 alte Wege zum Talks-Reiter fuehren Schueler:innen zu "Mein Halbjahr"', el('app').className === 'view-halbjahr', el('app').className);
abrufe.length = 0;
await lauf(`loadTalkingSessions()`); await ruhe();
pruefe('R2 die Talks-Ansicht laedt fuer Schueler:innen nichts', abrufe.length === 0, abrufe);
const karte = lauf(`buildTalkingPickerSummaryHtml(__werte.d, subjectByKey('mathe'))`,
  { d: { presenting: [], invitations: [{ status: 'eingeladen', halbjahr: '2627_1', datum: tT }], mitVortragOffen: [{}], trophies: { earned: 0, max: 0 } } });
pruefe('R3 Startseiten-Karte: offene Einladungen fuehren in den Kalender, der Knopf zu "Mein Halbjahr" - nichts mehr zum Talks-Reiter',
  karte.includes(`onclick="showView('calendar')">\n          📬 2 ausstehende Einladungen – im Kalender beantworten`)
  && karte.includes(`onclick="showView('halbjahr')">→ Alle Halbjahre in „Mein Halbjahr“</button>`)
  && !karte.includes('showSubjectTalking'), karte.slice(-900));
pruefe('R4 die Seite hat kein Buchen-Fenster und keine Schueler-Ansicht im Talks-Reiter mehr',
  !el('modal-talking-book') && !el('talking-student') && !!el('talking-admin'));

// ── W) wann es "👥 Einladen / ausladen" gibt ──────────────────────────────────
await kalender(tT);
const darf = id => lauf(`eigenerTalkVerwaltbar(__werte.s)`, { s: eintrag(id) });
pruefe('W1 nur am eigenen, offenen Talk in der Zukunft (auch einem anderen Format) - nicht am Fachbuero, vorbei, bewertet, ausgefallen, als Mit-Vortrag',
  darf(sT) === true && darf(sC) === true && darf(sF) === false && darf(sP) === false && darf(sR) === false
  && darf(sA) === false && darf(sG) === false, [sT, sC, sF, sP, sR, sA, sG].map(darf));
const aktion = id => JSON.parse(lauf(`JSON.stringify(mwAktion(__werte.s))`, { s: eintrag(id) }));
pruefe('W2 Meine Woche: am eigenen Talk der Knopf, sonst wie bisher (Hinweis "hast du schon", Ausfall)',
  JSON.stringify(aktion(sT)) === JSON.stringify({ text: '👥 Einladen / ausladen', ruf: `openEigenerTalk(${T}, ${F.mathe})` })
  && aktion(sR).hinweis === '✓ Den Termin hast du schon.' && /Fällt aus/.test(aktion(sA).hinweis) && !aktion(sF).ruf,
  [aktion(sT), aktion(sR), aktion(sA), aktion(sF)]);
pruefe('W3 Mein Kalender: der Knopf am eigenen Talk', html('cal-detail').includes(
  `<button class="btn-act btn-outline" onclick="openEigenerTalk(${T}, ${F.mathe})">👥 Einladen / ausladen</button>`), html('cal-detail'));
await kalender(tag(9));
pruefe('W4 ... nicht an gils Talk, bei dem dan mit vortraegt', !html('cal-detail').includes('openEigenerTalk')
  && html('cal-detail').includes('🎤 Du trägst mit vor'), html('cal-detail'));
await kalender(tT);

// ── F) das Fenster ───────────────────────────────────────────────────────────
await lauf(`openEigenerTalk(${T}, ${F.mathe})`); await ruhe();
const dabei = () => html('tinvite-dabei');
const weg = n => `onclick="uninviteFromSession(${E[n]})"`;
pruefe('F1 offen, mit Fach, Format und Thema im Titel, darunter der Termin; unter den Beteiligten, was die Zeichen heissen',
  fensterOffen() && el('tinvite-titel').textContent === '👥 Mathe-Talk: Brüche'
  && el('tinvite-info').textContent.endsWith(' · 10:45 · R1')
  && dabei().includes('✓ zugesagt · ⏳ noch keine Antwort · ✗ abgesagt · × lädt wieder aus</div>'),
  [el('tinvite-titel').textContent, el('tinvite-info').textContent]);
pruefe('F2 Mit-Vortrag: gil ✓ und hal (abgesagt) ✗ - beide mit ×',
  dabei().includes('🎤 Trägt mit dir vor') && dabei().includes('🎤 gil ✓') && dabei().includes(weg('gil'))
  && dabei().includes('title="hat abgesagt">🎤 hal ✗') && dabei().includes(weg('hal')), dabei());
pruefe('F3 Zuhoeren: eli ✓, fay ⏳, ida ✗ mit ×; kim (schon bewertet) ohne ×; Namen escaped',
  ['👂 eli ✓', '👂 fay ⏳', '👂 ida ✗', '👂 kim ✓'].every(t => dabei().includes(t))
  && ['eli', 'fay', 'ida', 'zo'].every(n => dabei().includes(weg(n))) && !dabei().includes(weg('kim'))
  && dabei().includes('👂 &lt;i&gt;zo&lt;/i&gt; ⏳') && dabei().includes('aria-label="&lt;i&gt;zo&lt;/i&gt; ausladen"') && !dabei().includes('<i>zo'), dabei());
let k = kaestchen();
pruefe('F4 weitere einladen: nur lou und mo (wer dabei ist oder abgesagt hat, nicht); Mit-Vortrag voll (2), Zuhoeren noch hoechstens 1',
  k.map(x => x.id).sort().join() === [P.lou, P.mo].sort().join() && k.every(x => x.klasse === 'tinvite-zu-cb')
  && html('tinvite-classmates').includes('noch höchstens 1') && el('tinvite-ok').style.display === '', html('tinvite-classmates'));

// Einladen: Fehler vom Server -> Hinweis, Fenster bleibt; dann klappt es.
haken([P.lou]);
kaputt = `/api/talking-sessions/${T}/invite`;
await lauf('submitInviteMore()'); await ruhe();
kaputt = null;
pruefe('F5 Einladen scheitert am Server: Hinweis, Fenster bleibt offen, niemand eingeladen',
  meldungen.pop() === 'kaputt' && fensterOffen() && !(await einladungVon(T, 'lou')));
haken([P.lou, P.mo]);
await lauf('submitInviteMore()'); await ruhe();
pruefe('F6 mehr als erlaubt: die Seite sagt es vorher', /Höchstens 5 Personen zum Zuhören/.test(meldungen.pop() || '') && !(await einladungVon(T, 'mo')));
haken([P.lou]);
abrufe.length = 0;
await lauf('submitInviteMore()'); await ruhe();
const louE = await einladungVon(T, 'lou');
pruefe('F7 lou eingeladen (zum Zuhoeren, noch offen); Fenster zu, Kalender neu geladen',
  louE && louE.rolle === 'zuhoeren' && louE.status === 'eingeladen' && !fensterOffen()
  && abrufe.includes(`POST /api/talking-sessions/${T}/invite`) && abrufe.includes('GET /api/calendar'), abrufe);
await lauf(`openEigenerTalk(${T}, ${F.mathe})`); await ruhe();
pruefe('F8 jetzt voll: "Mehr Personen passen nicht", kein Einladen-Knopf',
  html('tinvite-classmates').includes('Mehr Personen passen nicht in diesen Termin.') && el('tinvite-ok').style.display === 'none'
  && dabei().includes('👂 lou ⏳'), html('tinvite-classmates'));

// Ausladen: Rueckfrage mit Namen; Nein = nichts; Ja = weg, Fenster bleibt und zeigt es.
antwort = false; abrufe.length = 0;
await lauf(`uninviteFromSession(${E.fay})`); await ruhe();
pruefe('F9 Rueckfrage nennt die Person; "Abbrechen" laedt niemanden aus',
  fragen.pop() === 'fay wirklich wieder ausladen?' && !abrufe.some(a => a.startsWith('DELETE')) && !!(await einladungVon(T, 'fay')), abrufe);
antwort = true;
kaputt = '/api/talking-invitations/';
await lauf(`uninviteFromSession(${E.fay})`); await ruhe();
kaputt = null;
pruefe('F10 Ausladen scheitert am Server: Hinweis, fay bleibt', meldungen.pop() === 'kaputt' && !!(await einladungVon(T, 'fay')) && fensterOffen());
abrufe.length = 0;
await lauf(`uninviteFromSession(${E.fay})`); await ruhe();
k = kaestchen();
pruefe('F11 fay ausgeladen: das Fenster bleibt offen, zeigt es und bietet fay (und mo) wieder an; Kalender neu geladen',
  !(await einladungVon(T, 'fay')) && fensterOffen() && !dabei().includes('fay')
  && k.map(x => x.id).sort().join() === [P.fay, P.mo].sort().join() && abrufe.includes('GET /api/calendar'), [dabei(), k]);

// Die Lernbegleitung gibt den Talk inzwischen jemand anderem: nach dem Ausladen schliesst das Fenster.
let auf; tor[MINE] = new Promise(r => { auf = r; });
abrufe.length = 0;
const ausladen = lauf(`uninviteFromSession(${E.eli})`);
while (!abrufe.includes('GET ' + MINE)) await new Promise(r => setTimeout(r, 5));   // ausgeladen, das Nachladen wartet
await db.query(`UPDATE talking_sessions SET presenter_id=$1 WHERE id=$2`, [P.gil, T]);
auf(); await ausladen; await ruhe();
pruefe('F12 ist der Talk inzwischen nicht mehr dans, schliesst das Fenster nach dem Ausladen',
  !(await einladungVon(T, 'eli')) && !fensterOffen() && meldungen.length === 0, meldungen);
await db.query(`UPDATE talking_sessions SET presenter_id=$1 WHERE id=$2`, [P.dan, T]);

// ── L) Laden: Fehler, fremd, bewertet, spaete Antwort ─────────────────────────
kaputt = '/api/talking-sessions/mine';
await lauf(`openEigenerTalk(${T}, ${F.mathe})`); await ruhe();
kaputt = null;
pruefe('L1 laedt nicht: Hinweis, kein Fenster', meldungen.pop() === 'Dein Talk ließ sich gerade nicht laden.' && !fensterOffen());
await lauf(`openEigenerTalk(${G}, ${F.mathe})`); await ruhe();
pruefe('L2 gils Talk (dan traegt nur mit vor) oeffnet nicht', meldungen.pop() === 'Dein Talk ließ sich gerade nicht laden.' && !fensterOffen());
await lauf(`openEigenerTalk(${R}, ${F.mathe})`); await ruhe();
pruefe('L3 inzwischen bewertet: nur ansehen - kein ×, keine Auswahl, kein Einladen-Knopf',
  fensterOffen() && !dabei().includes('uninviteFromSession') && !dabei().includes('lädt wieder aus') && html('tinvite-classmates').includes('schon bewertet')
  && el('tinvite-ok').style.display === 'none', [dabei(), html('tinvite-classmates')]);
lauf(`closeModal('modal-talking-invite')`);
tor[MINE] = new Promise(r => { auf = r; });   // die erste Wahl antwortet erst nach der zweiten
const erst = lauf(`openEigenerTalk(${T}, ${F.mathe})`);
await ruhe(1);
await lauf(`openEigenerTalk(${C}, ${F.mathe})`); await ruhe(1);
auf(); await erst; await ruhe();
pruefe('L4 spaete Antwort auf den ersten Klick ueberschreibt den zweiten nicht (Checkout bleibt, ohne Hinweis)',
  el('tinvite-titel').textContent === '👥 Mathe-Checkout: Rückblick' && fensterOffen() && meldungen.length === 0, el('tinvite-titel').textContent);
pruefe('L5 Checkout: Grenzen des Termins - mit vortragen noch 1, zuhoeren 1 (statt 2-5 im Fach)',
  html('tinvite-classmates').includes('🎤 Ich möchte nicht alleine vortragen') && html('tinvite-classmates').includes('noch höchstens 1')
  && !html('tinvite-classmates').includes('(2–5)') && dabei().includes('Noch niemand eingeladen.'), html('tinvite-classmates'));

console.log(`\n${ok} Pruefungen ok`);
process.exit(0);
