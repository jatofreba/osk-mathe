// Weniger Reiter + Zahlen an den Reitern (Nutzerwunsch 2026-12-04) - Seite mit echtem Server (pglite):
//  R) Lernbegleitungen: "📊 Übersichten" (Lerntheken + Halbjahr) und "🖥️ Plenum & Infos" (Plenum +
//     Allgemeine Infos) mit Umschalter darunter; der Reiter oeffnet immer den ersten Teil (seit
//     2026-12-04 bei den Uebersichten das Halbjahr, ohne Merken); die Tandem-Uebersicht bleibt
//     eigener Reiter. Schueler:innen behalten ihre Reiter.
//  Z) Zahlen: Lernbegleitung an "Talks" (wie "Noch zu bewerten" im Standard-Fach) und "LZK" (offene
//     Anfragen + zu bewerten, wie im LZK-Reiter); Schueler:innen an "Mein Kalender" die offenen
//     Einladungen. Ohne etwas Offenes keine Zahl.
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
const neu = async (name, rolle = 'student', fach = null) => (await eins(
  `INSERT INTO users (username, password_hash, klasse, role, created_at, default_subject_id) VALUES ($1,'x','M3M4',$2, NOW() - INTERVAL '2 years', $3) RETURNING id`,
  [name, rolle, fach])).id;
const LB = await neu('lb', 'admin', F.mathe);
const P = {};
for (const n of ['ada', 'bo', 'cleo']) P[n] = await neu(n);

const seite = ladeSeite();
const speicher = new Map();
seite.kontext.localStorage = { getItem: k => speicher.has(k) ? speicher.get(k) : null, setItem: (k, v) => speicher.set(k, String(v)), removeItem: k => speicher.delete(k) };
const tagIn = n => seite.lauf(`(() => { const d = new Date(); d.setDate(d.getDate() + ${n}); return lwDateStr(d); })()`);

const slot = async (datum, uhr, { fach = F.mathe, typ = 'talk' } = {}) => (await eins(
  `INSERT INTO talking_slots (klasse, datum, uhrzeit, ort, halbjahr, admin_id, typ, dauer, subject_id)
   VALUES ('M3M4',$1,$2,'R1','2627_1',$3,$4,15,$5) RETURNING id`, [datum, uhr, LB, typ, fach])).id;
const buche = async (s, p) => (await eins(`INSERT INTO talking_sessions (slot_id, presenter_id, thema) VALUES ($1,$2,'X') RETURNING id`, [s, p])).id;
const einl = async (sess, uid, status) => (await eins(
  `INSERT INTO talking_invitations (session_id, listener_id, status) VALUES ($1,$2,$3) RETURNING id`, [sess, uid, status])).id;
const lzk = async (uid, fach, datum, anfrage = null) => (await eins(
  `INSERT INTO lzk (user_id, lerntheke, typ, datum, status, subject_id, thema, anfrage) VALUES ($1, NULL, 'LZK', $2, 'ausstehend', $3, 'Kreise', $4) RETURNING id`,
  [uid, datum, fach, anfrage])).id;

// Talks: einer zum Bewerten in Mathe (gestern), einer in Englisch (zaehlt nicht fuer Mathe), einer kommt noch
const talkGestern = await buche(await slot(tagIn(-1), '09:00'), P.ada);
await buche(await slot(tagIn(-1), '10:00', { fach: F.englisch }), P.bo);
const talkMorgen = await buche(await slot(tagIn(1), '09:00'), P.cleo);
const einladung = await einl(talkMorgen, P.bo, 'eingeladen');          // bo: offene Einladung
await einl(talkMorgen, P.ada, 'angenommen');                            // ada: schon beantwortet
// LZK: Mathe eine Anfrage + eine zum Bewerten + eine, die noch kommt; Deutsch eine zum Bewerten
await lzk(P.ada, F.mathe, tagIn(5), 'offen');
await lzk(P.bo, F.mathe, tagIn(-2));
await lzk(P.cleo, F.mathe, tagIn(3));
await lzk(P.cleo, F.deutsch, tagIn(-1));

let wer;
let offen = 0;
const netz = [];
const serverFetch = srv.fetchFuer(() => ({ userId: wer.userId, role: wer.role, klasse: 'M3M4' }));
seite.kontext.fetch = async (url, opt) => { offen++; netz.push(String(url)); try { return await serverFetch(url, opt); } finally { offen--; } };
const ruhe = async () => { do { await new Promise(r => setTimeout(r, 5)); } while (offen > 0); await new Promise(r => setTimeout(r, 5)); };
const lauf = (code, werte) => seite.lauf(code, werte);
const el = id => seite.element(id);
const html = lies('public/index.html');
const zahl = r => { const z = el('tab-zahl-' + r); return z.style.display === 'none' ? '' : z.textContent + ' | ' + z.title; };

// ── R) Reiter ────────────────────────────────────────────────────────────────
pruefe('R0 Reiter im Markup: "📊 Übersichten" und "🖥️ Plenum & Infos" oeffnen ihre Gruppe, Tandem-Übersicht unveraendert',
  html.includes(`id="tab-admin" style="display:none" onclick="reiterGruppeOeffnen('uebersichten')">📊 Übersichten</button>`)
  && html.includes(`id="tab-plenum" style="display:none" onclick="reiterGruppeOeffnen('plenum')">🖥️ Plenum &amp; Infos</button>`)
  && html.includes(`id="tab-klasse" style="display:none;margin-left:auto;" onclick="showView('klasse')">👥 Tandem-Übersicht</button>`));

wer = { userId: LB, username: 'lb', role: 'admin', klasse: 'M3M4', superAdmin: false, defaultSubjectId: F.mathe };
await lauf(`me = __werte.me; showApp()`, { me: wer }); await ruhe();
const sicht = ids => ids.map(id => (el(id).style.display === 'none' ? '-' : '+') + id.slice(4)).join(' ');
const ADMIN_REITER = ['tab-home', 'tab-calendar', 'tab-talking', 'tab-lzk', 'tab-lerntheke', 'tab-admin', 'tab-halbjahr', 'tab-plenum', 'tab-infos', 'tab-klasse'];
pruefe('R1 Lernbegleitung: 6 Reiter - Kalender, Talks, LZK, Übersichten, Plenum & Infos | Tandem (Halbjahr + Infos stecken in den Gruppen)',
  sicht(ADMIN_REITER) === '-home +calendar +talking +lzk -lerntheke +admin -halbjahr +plenum -infos +klasse', sicht(ADMIN_REITER));
pruefe('R2 im Kalender (Startseite) kein Umschalter', el('reiter-unter').hidden === true && el('reiter-unter').innerHTML === '');

speicher.set('osk_reiter_uebersichten', 'admin');   // so stand es bis 2026-12-04 oft im Speicher
await lauf(`reiterGruppeOeffnen('uebersichten')`); await ruhe();
let unter = el('reiter-unter').innerHTML;
pruefe('R3 "Übersichten": Halbjahr-Übersicht (auch wenn frueher "Lerntheken" gemerkt war), Umschalter Halbjahr | Lerntheken',
  el('app').className === 'view-halbjahr' && el('reiter-unter').hidden === false
  && unter.indexOf('🎓 Halbjahr') < unter.indexOf('📚 Lerntheken')
  && unter.includes(`aria-current="page" onclick="showView('halbjahr')">🎓 Halbjahr</button>`)
  && unter.includes(`aria-current="false" onclick="showView('admin')">📚 Lerntheken</button>`)
  && !unter.includes('Plenum'), unter);
// Legende der Halbjahr-Uebersicht: eingeklappt, eigener Merk-Schluessel (nicht der der Woche).
let hjh = el('hj-content').innerHTML;
pruefe('L1 Halbjahr-Legende eingeklappt unter "ⓘ Zeichen erklärt" (Text darin, nicht mehr offen darueber)',
  hjh.includes(`<details class="mw-legende-box" ontoggle="lwLegendeMerken(this.open, 'osk_legende_hj')"><summary>ⓘ Zeichen erklärt</summary><div class="mw-legend"><span>Halbjahr `)
  && hjh.indexOf('Spaltenkopf anklicken sortiert') > hjh.indexOf('<summary>ⓘ Zeichen erklärt</summary>')
  && hjh.indexOf('Spaltenkopf anklicken sortiert') < hjh.indexOf('</details>'), hjh.slice(0, 900));
lauf(`lwLegendeMerken(true, 'osk_legende_hj'); renderHalbjahr()`);
hjh = el('hj-content').innerHTML;
pruefe('L2 aufgeklappt gemerkt - nur fuer die Halbjahr-Legende, die der Woche bleibt zu',
  speicher.get('osk_legende_hj') === '1' && !speicher.has('osk_legende_offen')
  && hjh.includes(`<details class="mw-legende-box" open ontoggle="lwLegendeMerken(this.open, 'osk_legende_hj')">`)
  && !lauf(`lwLegende('x')`).includes(' open'), hjh.slice(0, 400));
lauf(`lwLegendeMerken(false, 'osk_legende_hj')`);
await lauf(`showView('admin')`); await ruhe();
unter = el('reiter-unter').innerHTML;
pruefe('R4 Umschalten auf Lerntheken: dort aktiv', el('app').className === 'view-admin'
  && unter.includes(`class="subject-btn active" aria-current="page" onclick="showView('admin')">`), unter);
await lauf(`showView('calendar')`); await ruhe();
await lauf(`reiterGruppeOeffnen('uebersichten')`); await ruhe();
pruefe('R5 "Übersichten" wieder antippen: wieder das Halbjahr (kein Merken)', el('app').className === 'view-halbjahr');
await lauf(`reiterGruppeOeffnen('plenum')`); await ruhe();
unter = el('reiter-unter').innerHTML;
pruefe('R6 "Plenum & Infos": Plenum, Umschalter Plenum | Allgemeine Infos', el('app').className === 'view-plenum'
  && unter.includes(`onclick="showView('plenum')">🖥️ Plenum</button>`) && unter.includes(`onclick="showView('infos')">ℹ️ Allgemeine Infos</button>`), unter);
await lauf(`showView('infos')`); await ruhe();
await lauf(`showView('klasse')`); await ruhe();
pruefe('R7 Tandem-Übersicht: kein Umschalter', el('reiter-unter').hidden === true && el('reiter-unter').innerHTML === '');
await lauf(`reiterGruppeOeffnen('plenum')`); await ruhe();
pruefe('R8 Plenum & Infos: wieder Plenum (kein Merken), nichts gespeichert', el('app').className === 'view-plenum'
  && !speicher.has('osk_reiter_plenum'));

// ── Z) Zahlen, Lernbegleitung ─────────────────────────────────────────────────
await lauf(`showView('calendar')`); await ruhe();
pruefe('Z1 Talks: 1 zu bewerten (Mathe gestern; nicht Englisch, nicht morgen)', zahl('talking') === '1 | 1 Talk zu bewerten', zahl('talking'));
pruefe('Z2 LZK: 1 offene Anfrage + 1 zu bewerten (Mathe; nicht die kommende, nicht Deutsch)',
  zahl('lzk') === '2 | 1 offene Anfrage, 1 LZK zu bewerten', zahl('lzk'));
pruefe('Z3 Lernbegleitung: keine Zahl am Kalender', zahl('calendar') === '');
await lauf(`showSubjectTalking('mathe')`); await ruhe();
pruefe('Z4 gleiche Zahl wie "Noch zu bewerten" im Talks-Reiter', lauf(`talksZuBewerten(talkingAdminSlots, new Date()).length`) === 1);
await lauf(`showView('lzk')`); await ruhe();
const lzkHtml = el('lzk-ue-liste').innerHTML;
pruefe('Z5 gleiche Zahlen wie im LZK-Reiter (Standard-Fach Mathe)', lzkHtml.includes('⏳ Offene Anfragen <span class="pill">1</span>')
  && lzkHtml.includes('✍️ Zu bewerten <span class="pill">1</span>'), lzkHtml.slice(0, 300));
// Bewerten im Talks-Reiter: danach ist die Zahl weg
await lauf(`showSubjectTalking('mathe')`); await ruhe();
await srv.rufe('post', '/api/admin/talking-sessions/:id/confirm-presented', { session: { userId: LB, role: 'admin', klasse: 'M3M4' }, params: { id: talkGestern }, body: { status: 'erledigt', pokale: 2 } });
const vorher = netz.length;
await lauf(`talkingAdminAktualisieren()`); await ruhe();
pruefe('Z6 nach dem Bewerten (neu geladen wie nach einer Bewertung): keine Zahl mehr an "Talks"',
  zahl('talking') === '' && netz.slice(vorher).includes('/api/calendar'), [zahl('talking'), netz.slice(vorher)]);
// Standard-Fach ohne LZK (Lernberatung): der LZK-Reiter zeigt dann alle Faecher - die Zahl auch
const lb2 = await neu('lb_berat', 'admin', F.lernberatung || null);
if (F.lernberatung) {
  wer = { userId: lb2, username: 'lb_berat', role: 'admin', klasse: 'M3M4', superAdmin: false, defaultSubjectId: F.lernberatung };
  await lauf(`me = __werte.me; showView('calendar')`, { me: wer }); await ruhe();
  pruefe('Z7 Standard-Fach ohne LZK: LZK-Zahl ueber alle Faecher (1 Anfrage + 2 zu bewerten)',
    zahl('lzk') === '3 | 1 offene Anfrage, 2 LZK zu bewerten', zahl('lzk'));
}
// Zahlen-Abfragen laufen nie doppelt: waehrend eine laeuft, kommt danach genau eine weitere
wer = { userId: LB, username: 'lb', role: 'admin', klasse: 'M3M4', superAdmin: false, defaultSubjectId: F.mathe };
lauf(`me = __werte.me`, { me: wer });
const n0 = netz.length;
lauf(`reiterZahlenNachladen(); reiterZahlenNachladen(); reiterZahlenNachladen();`); await ruhe();
pruefe('Z8 drei Anstoesse kurz hintereinander: zwei Abfragen (eine laufende + eine danach)',
  netz.slice(n0).filter(u => u === '/api/calendar').length === 2, netz.slice(n0));

// ── Z) Zahlen, Schueler:innen ─────────────────────────────────────────────────
// Abmelden laedt die Seite neu - hier: Elemente wieder wie im Markup.
seite.leere();
wer = { userId: P.bo, username: 'bo', role: 'student', klasse: 'M3M4' };
await lauf(`me = __werte.me; showApp()`, { me: wer }); await ruhe();
pruefe('Z9 Schueler:in: 5 Reiter (Start, Kalender, Lerntheken, Mein Halbjahr, Allgemeine Infos) - Talks nicht mehr (seit 2026-12-09)',
  sicht(ADMIN_REITER) === '+home +calendar -talking -lzk +lerntheke -admin +halbjahr -plenum +infos -klasse', sicht(ADMIN_REITER));
pruefe('Z10 bo: "Mein Kalender" zeigt 1 offene Einladung (Startseite laedt sie)', zahl('calendar') === '1 | 1 Einladung offen', zahl('calendar'));
await lauf(`showView('halbjahr')`); await ruhe();
pruefe('Z11 Schueler:innen: kein Umschalter (Mein Halbjahr bleibt eigener Reiter)', el('reiter-unter').hidden === true);
await srv.rufe('post', '/api/talking-invitations/:id/respond', { session: { userId: P.bo, role: 'student', klasse: 'M3M4' }, params: { id: einladung }, body: { accept: true } });
await lauf(`showView('calendar')`); await ruhe();
pruefe('Z12 beantwortet: Zahl weg', zahl('calendar') === '', zahl('calendar'));
wer = { userId: P.ada, username: 'ada', role: 'student', klasse: 'M3M4' };
await lauf(`me = __werte.me; showApp()`, { me: wer }); await ruhe();
pruefe('Z13 ada (Einladung schon angenommen): keine Zahl', zahl('calendar') === '', zahl('calendar'));

console.log(`\n${ok} Pruefungen ok`);
process.exit(0);
