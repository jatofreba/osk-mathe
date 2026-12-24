// Termine im Talks-Reiter nach Tagen (Wunsch aus der Durchsicht, 2026-12-24): eine Karte je Tag statt
// einer je 15-Minuten-Termin, Antippen klappt auf, Spaeteres und Vergangenes ist zugeklappt.
// A-D rechnen mit festem Datum (die Gruppen haengen am Wochentag), E laeuft mit Server (pglite).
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
const seite = ladeSeite();
const lauf = (code, werte) => seite.lauf(code, werte);
const text = h => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const mal = (h, s) => h.split(s).length - 1;

// ── A) in welche Gruppe gehoert ein Termin ───────────────────────────────────
const gruppe = (heute, tag, gebucht) => lauf(`talkTageGruppe({ datum: __werte.tag + 'T00:00:00', session_id: __werte.g ? 1 : null }, new Date(__werte.heute + 'T00:00:00'))`,
  { heute, tag, g: gebucht });
const reihe = (heute, tage) => tage.map(t => gruppe(heute, t, false)).join();
pruefe('A1 Donnerstag: offen bis zum Sonntag der naechsten Woche', reihe('2026-12-24', ['2026-12-24', '2027-01-03', '2027-01-04']) === 'nah,nah,spaeter',
  reihe('2026-12-24', ['2026-12-24', '2027-01-03', '2027-01-04']));
pruefe('A2 Sonntag gehoert noch zur alten Woche, am Montag rueckt es weiter',
  reihe('2026-12-27', ['2027-01-03', '2027-01-04']) === 'nah,spaeter' && reihe('2026-12-28', ['2027-01-10', '2027-01-11']) === 'nah,spaeter');
pruefe('A3 vergangen: gebucht, aelter als ein halbes Jahr, nie gebucht',
  gruppe('2026-12-24', '2026-12-23', true) === 'war' && gruppe('2026-12-24', '2026-06-24', true) === 'war'
  && gruppe('2026-12-24', '2026-06-23', true) === 'alt' && gruppe('2026-12-24', '2026-12-23', false) === 'leer'
  && gruppe('2026-12-24', '2026-06-01', false) === 'leer');

// ── B) die Liste ─────────────────────────────────────────────────────────────
let nr = 0;
const S = (datum, uhrzeit, x = {}) => ({ id: ++nr, datum: datum + 'T00:00:00', uhrzeit, ort: 'Mathe-Fachbüro', halbjahr: '2627_1', typ: 'talk',
  subjectId: 1, session_id: null, coPresenters: [], invitees: [], zaehlt: true, ...x });
const zu = (name, status = 'angenommen', attendedStatus = 'ausstehend') => ({ id: ++nr, listenerId: nr, userId: nr, username: name, status, attendedStatus, pokale: 0 });
const G = (datum, uhrzeit, thema, wer, x = {}) => S(datum, uhrzeit, { session_id: 1000 + nr, thema, presenter_username: wer, presenterId: 1, presentedStatus: 'ausstehend', ...x });
const HEUTE = '2026-12-24';
const zeige = (slots, heute = HEUTE) => lauf(`talkingAdminSlots = __werte.slots, talkTermineHtml(talkingAdminSlots, new Date(__werte.heute + 'T00:00:00'))`, { slots, heute });
const stelle = (wahl, auf = {}) => lauf(`_talkTageWahl = __werte.wahl; _talkTageAuf = __werte.auf;`, { wahl, auf });
lauf(`me = { userId: 1, username: 'lb', role: 'admin', klasse: 'M3M4' }; activeSubject = 'mathe'; subjectsMeta = [{ id: 1, key: 'mathe', name: 'Mathe', color: '#2563eb' }];`);

const heuteTalk = G(HEUTE, '09:00', 'Zahlentricks', 'ada', { invitees: [zu('bo'), zu('cleo')] });
const heuteFrei = [S(HEUTE, '09:15'), S(HEUTE, '08:45')];
const moTalk = G('2026-12-28', '09:00', 'Pi <3', 'dan', { coPresenters: [zu('eva', 'eingeladen')], invitees: [zu('bo', 'eingeladen'), zu('cleo'), zu('finn', 'abgelehnt')] });
const moFrueh = G('2026-12-28', '08:45', 'Fermat', 'gil');
const spaet = S('2027-01-04', '08:45'), spaet2 = G('2027-01-05', '08:45', 'Später dran', 'ada');
const war = G('2026-12-18', '08:45', 'Primzahlen', 'bo', { presentedStatus: 'erledigt', pokale: 2 });
const war2 = G('2026-12-17', '08:45', 'Brüche', 'bo');
const alt = G('2026-03-02', '08:45', 'Frühling', 'cleo', { presentedStatus: 'erledigt', halbjahr: '2526_2' });
const leer = S('2026-12-22', '08:45');
const alle = [spaet2, moTalk, leer, heuteFrei[0], war2, heuteTalk, alt, spaet, heuteFrei[1], war, moFrueh];

let h = zeige(alle);
const karten = x => x.split('<div class="talktag">').slice(1);
let k = karten(h);
pruefe('B1 eine Karte je Tag, der naechste Tag zuerst - Spaeteres und Vergangenes nicht dabei', k.length === 2
  && text(k[0]).startsWith('Heute · Do 24.12. 1 gebucht · 2 frei Mathe-Fachbüro') && text(k[1]).startsWith('Mo 28.12. 2 gebucht Mathe-Fachbüro'), k.map(text));
pruefe('B2 der Ort steht einmal je Tag, das uebliche Halbjahr gar nicht', mal(k[0], 'Mathe-Fachbüro') === 1 && !h.includes('2627_1') && !h.includes('Halbjahr'), h);
pruefe('B3 gebucht: Uhrzeit, Thema, wer vortraegt, wie viele zuhoeren, "3 offen" am Termintag',
  text(k[0]).includes('09:00 „Zahlentricks“ · 🎤 ada · 👂 2 3 offen') && k[0].includes('pill-yellow'), text(k[0]));
pruefe('B4 freie Zeiten nebeneinander, nach Uhrzeit', text(k[0]).endsWith('frei 08:45 09:15'), text(k[0]));
pruefe('B5 innerhalb des Tages nach Uhrzeit; Absagen zaehlen nicht, "ohne Antwort" auch bei Vortragenden; Sonderzeichen maskiert',
  text(k[1]).includes('08:45 „Fermat“ · 🎤 gil · 👂 0 09:00 „Pi &lt;3“ · 🎤 dan & eva · 👂 2 ⏳ 2 ohne Antwort'), text(k[1]));
pruefe('B6 zugeklappt: nur Titel und Zahl', text(h).endsWith('Später · 1 gebucht · 1 frei Vergangene Termine · 3 gebucht · 1 nicht gebucht')
  && mal(h, '<details class="talktag-gruppe">') === 2 && !h.includes('Primzahlen') && !h.includes('Später dran'), text(h));
pruefe('B7 nichts aufgeklappt: keine Knoepfe zum Aendern in der Liste', !h.includes('openTalk') && !h.includes('deleteTalkingSlot') && !h.includes('cancelTalkingSession'));

// ── C) antippen ──────────────────────────────────────────────────────────────
stelle(heuteTalk.id); h = zeige(alle); k = karten(h);
pruefe('C1 gebuchter Talk: Personen mit Bewertung, Beteiligte, Verschieben, Stornieren', mal(h, 'aria-expanded="true"') === 1
  && mal(k[0], 'class="tzb-person"') === 3 && k[0].includes(`openTalkBeteiligte(${heuteTalk.session_id}, 'talks')`)
  && k[0].includes(`openTalkingSlotEditModal(${heuteTalk.id})`) && k[0].includes(`cancelTalkingSession(${heuteTalk.session_id})`)
  && !h.includes('deleteTalkingSlot'), k[0]);
stelle(heuteFrei[1].id); h = zeige(alle); k = karten(h);
pruefe('C2 freie Zeit: Einteilen, Verschieben, Loeschen - fuer genau diese', mal(h, 'aria-expanded="true"') === 1
  && k[0].includes(`openTalkEinteilen(${heuteFrei[1].id}, 'talks')`) && k[0].includes(`openTalkingSlotEditModal(${heuteFrei[1].id})`)
  && k[0].includes(`deleteTalkingSlot(${heuteFrei[1].id})`) && !h.includes('tzb-person"') && !h.includes('cancelTalkingSession'), k[0]);
lauf(`renderTalkingAdmin = () => {}`);
lauf(`talkTageWaehlen(${heuteFrei[1].id})`);
pruefe('C3 nochmal antippen klappt zu, ein anderer loest ab', lauf('_talkTageWahl') === null
  && (lauf(`talkTageWaehlen(${moTalk.id}); talkTageWaehlen(${moFrueh.id})`), lauf('_talkTageWahl') === moFrueh.id));

// ── D) Gruppen und Sonderfaelle ──────────────────────────────────────────────
stelle(null, { war: true }); h = zeige(alle);
pruefe('D1 Vergangenes: gebuchte, neueste zuerst; nie Gebuchtes und Altes eigens zugeklappt',
  h.indexOf('Primzahlen') !== -1 && h.indexOf('Primzahlen') < h.indexOf('Brüche') && !h.includes('Frühling') && !text(h).includes('Di 22.12.')
  && text(h).endsWith('Nicht gebuchte Termine · 1 Vor mehr als 6 Monaten · 1') && h.includes('✓ alle bewertet') && h.includes('1 offen'), text(h));
stelle(null, { war: true, leer: true, alt: true }); h = zeige(alle);
pruefe('D2 ... aufgeklappt: "nicht gebucht" statt "frei", mit Jahr', text(h).includes('Di 22.12.2026 1 nicht gebucht Mathe-Fachbüro nicht gebucht 08:45')
  && text(h).includes('Mo 02.03.2026 1 gebucht') && h.includes('Frühling'), text(h));
stelle(spaet.id); h = zeige(alle);
pruefe('D3 liegt der gewaehlte Termin in "Später", ist die Gruppe offen (eben dorthin verschoben)',
  h.includes('Später dran') && h.includes(`deleteTalkingSlot(${spaet.id})`) && !h.includes('Primzahlen'));
stelle(spaet.id, { spaeter: false });
pruefe('D4 ... auch wenn sie vorher von Hand zugeklappt war', zeige(alle).includes('Später dran'));
lauf('_talkTageWahl = null');
pruefe('D4b ... und bleibt offen, wenn der Termin wieder zu oder geloescht ist', zeige(alle).includes('Später dran') && zeige([heuteTalk, spaet2]).includes('Später dran'));
lauf(`(() => { const d = calDateStr(new Date()).slice(0, 4) - 2;
  talkingAdminSlots = [{ id: 7001, datum: d + '-03-02T00:00:00', session_id: 5 }, { id: 7002, datum: (d + 9) + '-03-02T00:00:00' }]; })()`);
const klappe = (wahl, gr) => lauf(`_talkTageWahl = ${wahl}; talkTageUmschalten('${gr}', false); _talkTageWahl`);
pruefe('D5 von Hand zugeklappt: der offene Termin darin ist auch zu (auch aus den Untergruppen) - ein anderer bleibt',
  klappe(7001, 'war') === null && klappe(7001, 'alt') === null && klappe(7002, 'spaeter') === null
  && klappe(7002, 'war') === 7002 && klappe(7001, 'leer') === 7001);
stelle(null); h = zeige([spaet, spaet2]);
pruefe('D6 Ferien - nichts in den naechsten zwei Wochen: "Später" ist gleich offen', text(h).startsWith('Diese und nächste Woche Keine Termine. Später · 1 gebucht · 1 frei')
  && h.includes('Später dran') && !h.includes('Vergangene Termine'), text(h));
stelle(null, { spaeter: false });
pruefe('D7 ... und laesst sich trotzdem zuklappen', !zeige([spaet, spaet2]).includes('Später dran'));
stelle(null);
pruefe('D8 gar keine Termine', text(zeige([])) === 'Noch keine Termine angelegt.');
const krankFrei = S(HEUTE, '10:00', { ausfall: true, ort: 'Raum 3' }), krankTalk = G(HEUTE, '10:15', 'Kreise', 'ada', { ausfall: true });
h = zeige([krankFrei, krankTalk, S(HEUTE, '10:30')]);
pruefe('D9 ausgefallen: zaehlt weder als frei noch als gebucht, steht dran, wird nicht als "offen" angemahnt; der abweichende Ort am Termin',
  text(h).includes('Heute · Do 24.12. 1 frei · 2 fällt aus Mathe-Fachbüro 10:15 „Kreise“ · 🎤 ada · 👂 0 🤒 fällt aus frei 10:00 · Raum 3 · 🤒 fällt aus 10:30')
  && !h.includes('offen'), text(h));
h = zeige([G(HEUTE, '09:00', 'Hier', 'ada', { ort: '' }), S(HEUTE, '09:15'), S(HEUTE, '09:30')]);
pruefe('D9b ein Termin ohne Ort wiederholt den Ort nicht an allen anderen', mal(h, 'Mathe-Fachbüro') === 1 && text(h).includes('👂 0 · ohne Ort') && text(h).includes('frei 09:15 09:30'), text(h));
const abw = G('2026-12-28', '09:00', 'Falsch', null, { halbjahr: '2627_2' });
stelle(abw.id); h = zeige([abw]);
pruefe('D10 ein Halbjahr, das nicht zum Datum passt, steht aufgeklappt dabei; geloeschtes Konto', h.includes('zählt für das 2. Halbjahr 2026/27') && h.includes('🎤 gelöschtes Konto'), h);
const wunsch = S('2026-12-28', '09:00', { slotThema: 'Kegel <b>', bezeichnung: 'Checkout', zaehlt: false });
stelle(wunsch.id); h = zeige([wunsch]);
pruefe('D11 freie Zeit mit Format und ausgeschriebenem Thema', text(h).includes('frei 09:00 · Checkout 09:00 „Kegel &lt;b&gt;“ Checkout · zählt nicht + einteilen'), text(h));

// ── E) mit Server: verschieben und loeschen, ohne dass die Liste springt ─────
const db = new PGlite();
const srv = await ladeServer(lies('server.js'), db);
const eins = async (sql, p) => (await db.query(sql, p || [])).rows[0];
const LB = (await eins(`INSERT INTO users (username, password_hash, klasse, role) VALUES ('lb','x','M3M4','admin') RETURNING id`)).id;
const mathe = (await eins(`SELECT id FROM subjects WHERE key='mathe'`)).id;
const neueSeite = ladeSeite();
const lauf2 = (code, werte) => neueSeite.lauf(code, werte);
let offen = 0;
const serverFetch = srv.fetchFuer(() => ({ userId: LB, role: 'admin', klasse: 'M3M4' }));
neueSeite.kontext.fetch = async (...a) => { offen++; try { return await serverFetch(...a); } finally { offen--; } };
const ruhe = async () => { do { await new Promise(r => setTimeout(r, 5)); } while (offen > 0); await new Promise(r => setTimeout(r, 5)); };
const plus = n => lauf2(`(() => { const d = new Date(); d.setDate(d.getDate() + ${n}); return calDateStr(d); })()`);
const slot = async (tag, zeit) => (await eins(`INSERT INTO talking_slots (klasse, datum, uhrzeit, ort, halbjahr, admin_id, typ, dauer, subject_id)
  VALUES ('M3M4',$1,$2,'R1',$3,$4,'talk',15,$5) RETURNING id`, [plus(tag), zeit, lauf2(`halbjahrForDateClient(new Date('${plus(tag)}T00:00:00'))`), LB, mathe])).id;
const e1 = await slot(1, '09:00'), e2 = await slot(1, '09:15');
await lauf2(`me = __werte.me; activeSubject = 'mathe'; subjectsMeta = []; loadSubjectsMeta()`, { me: { userId: LB, username: 'lb', role: 'admin', klasse: 'M3M4' } }); await ruhe();
await lauf2('loadTalkingAdmin()'); await ruhe();
const reiter = neueSeite.element('talking-admin');
pruefe('E1 der Reiter zeigt die Tagesliste unter "📅 Termine verwalten"', reiter.innerHTML.indexOf('📅 Termine verwalten') < reiter.innerHTML.indexOf('class="talktag"')
  && text(reiter.innerHTML).endsWith('2 frei R1 frei 09:00 09:15'), text(reiter.innerHTML));
const zugriff = Object.getOwnPropertyDescriptor(reiter, 'innerHTML'), gezeigt = [];
Object.defineProperty(reiter, 'innerHTML', { configurable: true, get: zugriff.get, set(v) { gezeigt.push(String(v)); zugriff.set.call(this, v); } });
lauf2(`rueckfrage = async () => true; talkTageWaehlen(${e1}); openTalkingSlotEditModal(${e1})`);
neueSeite.element('tsedit-datum').value = plus(20);
await lauf2('submitTalkingSlotEdit()'); await ruhe();
let e = reiter.innerHTML;
pruefe('E2 auf spaeter verschoben: "Später" klappt auf, der Termin ist dort noch gewaehlt', e.indexOf('Später <span>') !== -1
  && e.indexOf(`deleteTalkingSlot(${e1})`) > e.indexOf('Später <span>'), text(e));
lauf2(`talkTageWaehlen(${e2})`);
await lauf2(`deleteTalkingSlot(${e2})`); await ruhe();
pruefe('E3 geloescht: weg, der andere bleibt', !(await eins(`SELECT 1 FROM talking_slots WHERE id=$1`, [e2])) && !reiter.innerHTML.includes(`talkTageWaehlen(${e2})`)
  && !!(await eins(`SELECT 1 FROM talking_slots WHERE id=$1`, [e1])), text(reiter.innerHTML));
pruefe('E4 nie "Lade…" dazwischen - die Liste springt nicht nach oben', gezeigt.length >= 4 && !gezeigt.some(g => g.includes('Lade…')), gezeigt.map(g => g.slice(0, 60)));

console.log(`\n${ok} Pruefungen ok`);
process.exit(0);
