// Nach dem Buchen in der Woche bleiben (Wunsch aus der Durchsicht, 2026-12-24) - Seite und Server
// ZUSAMMEN (pglite): das Buchungsfenster geht ueber "Meine Woche" auf, danach ist der Termin dort
// ausgewaehlt und die Leiste sagt "✓ Gebucht – 2 Einladungen sind verschickt"; beim Mitmachen im
// Fachbuero "✓ Du machst mit". Vorher sprang die Seite in den Kalender, ohne ein Wort.
import { PGlite } from '@electric-sql/pglite';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { ladeServer } = require('../lib/server_im_test.js');
const { ladeSeite } = require('../lib/seite_im_test.js');
const { lies } = require('../lib/quelle.js');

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
const neu = async (name, rolle = 'student') => (await eins(
  `INSERT INTO users (username, password_hash, klasse, role, created_at) VALUES ($1,'x','M3M4',$2, NOW() - INTERVAL '2 years') RETURNING id`,
  [name, rolle])).id;
const LB = await neu('lb', 'admin');
const P = {};
for (const n of ['ada', 'bo', 'cleo', 'dan', 'eva']) P[n] = await neu(n);

// ── Seite ────────────────────────────────────────────────────────────────────
const seite = ladeSeite();
seite.kontext.localStorage = { getItem: k => k === 'osk_woche_schueler' ? 'alle' : null, setItem: () => {} };
const wer = { userId: P.ada, username: 'ada', role: 'student', klasse: 'M3M4' };
let offen = 0, abrufe = [], stoerung = null;
const serverFetch = srv.fetchFuer(() => ({ userId: wer.userId, role: wer.role, klasse: wer.klasse }));
seite.kontext.fetch = async (url, o) => {
  abrufe.push(((o && o.method) || 'GET') + ' ' + url); offen++;
  try { return (stoerung && await stoerung(String(url), o)) || await serverFetch(url, o); } finally { offen--; }
};
const ruhe = async () => { do { await new Promise(r => setTimeout(r, 5)); } while (offen > 0); await new Promise(r => setTimeout(r, 5)); };
const lauf = (code, werte) => seite.lauf(code, werte);
const meldungen = [];
seite.kontext.__meldung = (t, a) => meldungen.push([t, a || 'info']);
lauf(`meldung = (t, a) => __meldung(t, a);`);
const leiste = () => seite.element('mw-actionbar').innerHTML;
const text = h => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const ansicht = v => seite.element('view-' + v).style.display !== 'none';
// Die Attrappe kennt keine Klassen - welche Fenster offen sind, merken openModal/closeModal selbst.
const fenster = new Set();
seite.kontext.__offen = fenster;
lauf(`(() => { const o = openModal, c = closeModal;
  openModal = id => { __offen.add(id); o(id); }; closeModal = id => { __offen.delete(id); c(id); }; })()`);
const offenesFenster = () => fenster.has('modal-cal-book');

const mo = lauf(`(() => { const m = lwMonday(); m.setDate(m.getDate() + 7); return lwDateStr(m); })()`);
const plus = n => lauf(`(() => { const d = new Date(__werte.mo + 'T00:00:00'); d.setDate(d.getDate() + ${n}); return lwDateStr(d); })()`, { mo });
const slot = async (tag, zeit, typ = 'talk', thema = '') => (await eins(`INSERT INTO talking_slots (klasse, datum, uhrzeit, ort, halbjahr, admin_id, typ, dauer, subject_id, thema)
  VALUES ('M3M4',$1,$2,'R1','2627_1',$3,$4,15,$5,$6) RETURNING id`, [plus(tag), zeit, LB, typ, F.mathe, thema])).id;
const t1 = await slot(0, '09:00'), t2 = await slot(1, '09:00'), t3 = await slot(2, '09:00');
const f1 = await slot(0, '11:30', 'input'), f2 = await slot(1, '11:30', 'input', 'Zylinder'), f3 = await slot(2, '11:30', 'input', 'Kegel');

// Der Knopf in der Leiste, so wie ihn der Browser ausfuehrt.
const knopfRuf = () => (leiste().match(/onclick="([^"]+)"/) || [])[1];
const tippeKnopf = async () => { const k = { disabled: false }; await lauf(`(function () { return ${knopfRuf()}; }).call(__werte.k)`, { k }); await ruhe(); return k; };
const waehle = haken => seite.setzeQsa(sel => {
  const typ = (sel.match(/^\.calbook-(zu|mit|cm)-cb(:checked)?$/) || [])[1];
  return typ ? (haken[typ] || []).map(id => ({ value: String(id), checked: true })) : [];
});
const buche = async (thema, haken) => { waehle(haken); seite.element('calbook-thema').value = thema; await lauf('submitCalBook()'); await ruhe(); };

await lauf(`me = __werte.me; showView('home'); _mwWoche = 1; _mwPicked = null; loadMyWeek()`, { me: wer }); await ruhe();

// ── T) Talk ──────────────────────────────────────────────────────────────────
lauf(`mwSelect(${t1})`);
pruefe('T1 antippen: die Leiste bietet "Talk anmelden" an, noch ohne Bestaetigung', text(leiste()).includes('Talk anmelden') && !leiste().includes('mw-bar-ok'), leiste());
await tippeKnopf();
pruefe('T2 das Fenster geht ueber der Woche auf - kein Sprung in den Kalender', offenesFenster() && ansicht('home') && !ansicht('calendar'));
pruefe('T3 mit den Mitschueler:innen zur Auswahl (ohne vorher im Kalender gewesen zu sein)',
  ['bo', 'cleo', 'dan', 'eva'].every(n => seite.element('calbook-talk-auswahl').innerHTML.includes('>' + n + '<')), seite.element('calbook-talk-auswahl').innerHTML);
abrufe = [];
await buche('Goldener Schnitt', { zu: [P.bo, P.cleo] });
pruefe('T4 gebucht: das Fenster ist zu, man ist noch in derselben Woche', !offenesFenster() && ansicht('home') && !ansicht('calendar') && lauf('_mwWoche') === 1,
  [[...fenster], seite.element('calbook-error').textContent, abrufe]);
pruefe('T5 die Leiste sagt es: "✓ Gebucht – 2 Einladungen sind verschickt", dazu Termin, Thema und der naechste Schritt',
  /<div class="mw-bar-ok" role="status">✓ Gebucht – 2 Einladungen sind verschickt<\/div>/.test(leiste())
  && text(leiste()).includes('09:00') && text(leiste()).includes('„Goldener Schnitt“') && text(leiste()).includes('Einladen / ausladen'), leiste());
pruefe('T6 der Termin ist ausgewaehlt und als eigener zu sehen', lauf('_mwPicked') === t1 && lauf(`mwState(_mwSlots.find(s => s.id === ${t1}))`) === 'mine');
pruefe('T7 kein zusaetzlicher Hinweis, der die Leiste verdeckt', meldungen.length === 0, meldungen);
pruefe('T8 "Meine Talks" unter der Woche wird mit aufgefrischt', abrufe.some(a => a.includes('/api/talking-sessions/mine')), abrufe);
lauf(`mwSelect(${t2})`);
pruefe('T9 etwas anderes antippen: die Bestaetigung ist weg', !leiste().includes('mw-bar-ok') && text(leiste()).includes('Talk anmelden'), leiste());
lauf(`mwSelect(${t1})`);
pruefe('T10 und kommt am selben Termin nicht wieder', !leiste().includes('mw-bar-ok') && text(leiste()).includes('Einladen / ausladen'), leiste());

// Mit einer weiteren vortragenden Person: alle Einladungen zaehlen.
await tippeSelect(t2); await buche('Pi', { mit: [P.bo], zu: [P.cleo, P.dan] });
pruefe('T11 Mit-Vortragende zaehlen als Einladung mit', text(leiste()).includes('3 Einladungen sind verschickt'), leiste());
await lauf(`loadMyWeek()`); await ruhe();
pruefe('T12 nach dem naechsten Laden steht nur noch der Termin da (die Zahl koennte veraltet sein)', lauf('_mwPicked') === t2 && !leiste().includes('mw-bar-ok'), leiste());

// ── F) Fachbuero ─────────────────────────────────────────────────────────────
await tippeSelect(f1);
pruefe('F1 freies Fachbuero: dasselbe Fenster ueber der Woche', offenesFenster() && ansicht('home') && seite.element('calbook-title').textContent.includes('FaBü'));
await buche('Brüche', { cm: [P.eva] });
pruefe('F2 "eine Person ist mit eingetragen" - im Fachbuero ist sie dabei, nicht eingeladen', text(leiste()).includes('✓ Gebucht – eine Person ist mit eingetragen'), leiste());
await tippeSelect(f2);
pruefe('F3 Mitmachen: "✓ Du machst mit", man bleibt in der Woche', !offenesFenster() && ansicht('home') && /mw-bar-ok" role="status">✓ Du machst mit</.test(leiste()) && text(leiste()).includes('Nicht mehr mitmachen'), leiste());
seite.kontext.confirm = () => true;
await tippeKnopf();
pruefe('F4 wieder ausgetragen: keine Bestaetigung mehr, "Mitmachen" ist zurueck', !leiste().includes('mw-bar-ok') && text(leiste()).includes('Mitmachen') && !text(leiste()).includes('Nicht mehr'), leiste());

// ── X) Wenn etwas schiefgeht ─────────────────────────────────────────────────
await tippeSelect(t3);
await eins(`INSERT INTO talking_sessions (slot_id, presenter_id, thema) VALUES ($1,$2,'Schneller') RETURNING id`, [t3, P.bo]);
await buche('Zu spät', { zu: [P.cleo, P.dan] });
pruefe('X1 inzwischen vergeben: das Fenster bleibt mit dem Grund offen, keine Bestaetigung', offenesFenster() && seite.element('calbook-error').textContent.includes('bereits gebucht') && !leiste().includes('mw-bar-ok'), seite.element('calbook-error').textContent);
pruefe('X2 und die Woche dahinter zeigt es schon', text(leiste()).includes('Schon vergeben'), leiste());
lauf(`closeModal('modal-cal-book')`);

meldungen.length = 0;
stoerung = async url => url === '/api/classmates' ? { ok: false, status: 503, json: async () => ({}) } : null;
await eins(`DELETE FROM talking_sessions WHERE slot_id=$1 RETURNING id`, [t3]); await lauf(`_mwPicked = null; loadMyWeek()`); await ruhe();
await tippeSelect(t3);
pruefe('X3 ohne Mitschueler:innen-Liste geht kein leeres Fenster auf, sondern es wird gesagt', !offenesFenster() && meldungen.length === 1 && meldungen[0][1] === 'fehler' && meldungen[0][0].includes('Mitschüler:innen ließen sich gerade nicht laden'), meldungen);

// Gebucht, aber die Woche laesst sich danach nicht laden: die Bestaetigung kommt trotzdem an.
meldungen.length = 0; stoerung = null;
await lauf(`_mwPicked = null; loadMyWeek()`); await ruhe(); await tippeSelect(t3);
stoerung = async url => url === '/api/calendar' ? { ok: false, status: 503, json: async () => ({}) } : null;
await buche('Doch noch', { zu: [P.cleo, P.dan] });
pruefe('X4 Woche nicht abrufbar: dann steht "✓ Gebucht" als Hinweis da', meldungen.length === 1 && meldungen[0][0] === '✓ Gebucht – 2 Einladungen sind verschickt' && meldungen[0][1] === 'info', meldungen);
stoerung = null; await lauf(`_mwPicked = null; loadMyWeek()`); await ruhe();

// Doppelt getippt: eine Anfrage.
lauf(`mwSelect(${f3})`); abrufe = [];
const ruf = knopfRuf(), k = { disabled: false };
await Promise.all([1, 2].map(() => lauf(`(function () { return ${ruf}; }).call(__werte.k)`, { k }))); await ruhe();
pruefe('X5 "Mitmachen" doppelt getippt: eine Anfrage, keine Fehlermeldung', abrufe.filter(a => a.startsWith('POST') && a.includes('/request')).length === 1 && meldungen.length === 1 && text(leiste()).includes('✓ Du machst mit'), [abrufe, meldungen]);

// ── K) Kalender ──────────────────────────────────────────────────────────────
await lauf(`showView('calendar'); loadCalendar()`); await ruhe(); meldungen.length = 0; abrufe = [];
await lauf(`calRequestJoin(${f2})`); await ruhe();
pruefe('K1 aus dem Kalender: wie bisher - er bleibt offen und laedt neu', ansicht('calendar') && abrufe.includes('GET /api/calendar') && !meldungen.length, [abrufe, meldungen]);

console.log(`\n${ok} Pruefungen bestanden.`);
process.exit(0);

async function tippeSelect(id) { if (lauf('_mwPicked') !== id) lauf(`mwSelect(${id})`); await tippeKnopf(); }
