// Personen-Fenster (Wunsch des Users 2026-12-04): das Detailfenster der Halbjahr-Uebersicht
// ist der Ort fuer "alles zu einer Person".
//  - Halbjahr ◀ ▶ und Fach (oder "Alle Fächer") im Fenster - die Tabelle darunter bleibt, wie sie ist.
//  - Oben "Offen" (LZK-Anfragen, "Bitte neu buchen") und "Kommt noch" (eigene Termine ab heute,
//    feste LZK) - abgesagte Einladungen und ausgefallene Termine nicht; nach Fach gefiltert.
//  - Mathe-Lerntheken-Stand (bei "Alle" und Mathe), zugeklappt.
//  - Nachgeladenes fuellt nur seinen Platz (aufgeklappte Rubriken bleiben offen); eine spaete
//    Antwort fuer eine frueher geoeffnete Person verfaellt.
//  - personOeffnen() von ueberall, wo ein Name antippbar ist (LZK-Liste, Talks-Reiter,
//    Termin-Leiste der Woche) - nur fuer Lernbegleitungen; holt die Daten erst dann.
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
  `INSERT INTO users (username, password_hash, klasse, role) VALUES ($1,'x','M3M4',$2) RETURNING id`, [name, rolle])).id;
const LB = await neu('lb', 'admin');
const P = {};
for (const n of ['ada', 'bo', 'cleo', 'dan']) P[n] = await neu(n);

const tagIso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const tag = n => { const h = new Date(); return tagIso(new Date(h.getFullYear(), h.getMonth(), h.getDate() + n)); };
const HJ = (() => { const h = new Date(), m = h.getMonth() + 1, y = h.getFullYear();
  const s = m >= 8 ? y : y - 1; return String(s).slice(-2) + String(s + 1).slice(-2) + '_' + (m >= 8 || m === 1 ? 1 : 2); })();
let stunde = 7;
// Termin mit buchender Person und Einladungen [name, status, rolle].
const termin = async ({ tagNr, thema, presenter, fach = F.mathe, typ = 'talk', einl = [], ausfall = null, hj = HJ, datum = null, status = 'ausstehend', pokale = 0 }) => {
  const s = (await eins(`INSERT INTO talking_slots (klasse, datum, uhrzeit, ort, halbjahr, admin_id, typ, dauer, subject_id, thema, ausfall)
    VALUES ('M3M4',$1,$2,'R1',$3,$4,$5,15,$6,'',$7) RETURNING id`,
    [datum || tag(tagNr), String(stunde++).padStart(2, '0') + ':00', hj, LB, typ, fach, ausfall])).id;
  const sess = (await eins(`INSERT INTO talking_sessions (slot_id, presenter_id, thema, presented_status, pokale)
    VALUES ($1,$2,$3,$4,$5) RETURNING id`, [s, P[presenter], thema, status, pokale])).id;
  for (const [n, st, rolle] of einl)
    await db.query(`INSERT INTO talking_invitations (session_id, listener_id, status, rolle) VALUES ($1,$2,$3,$4)`,
      [sess, P[n], st, rolle || 'zuhoeren']);
  return { slot: s, sess };
};
// Vergangenes: ein Mathe-Talk gestern (2 Flammen), ein Talk im alten Halbjahr.
await termin({ tagNr: -1, thema: 'Brüche', presenter: 'ada', status: 'erledigt', pokale: 2 });
await termin({ datum: '2025-03-10', hj: '2425_2', thema: 'Alt-Thema', presenter: 'ada', status: 'erledigt', pokale: 1 });
// Kommendes fuer ada (absichtlich nicht in Datumsfolge angelegt):
await termin({ tagNr: 5, thema: 'Grammar', presenter: 'dan', fach: F.englisch, einl: [['ada', 'eingeladen']] });  // eingeladen
await termin({ tagNr: 3, thema: 'Prozente', presenter: 'ada' });                                                     // traegt vor
await termin({ tagNr: 4, thema: 'Terme', presenter: 'bo', einl: [['ada', 'angenommen', 'vortrag']] });              // traegt mit vor
await termin({ tagNr: 2, thema: 'Vokabeln', presenter: 'cleo', fach: F.englisch, typ: 'input', einl: [['ada', 'angenommen']] }); // FaBue
// ... und was NICHT dazugehoert:
await termin({ tagNr: 2, thema: 'Abgesagt', presenter: 'cleo', einl: [['ada', 'abgelehnt']] });
await termin({ tagNr: 1, thema: 'Fällt aus', presenter: 'ada', ausfall: 'krank' });
await termin({ tagNr: 3, thema: 'Fremd', presenter: 'bo' });
// LZK: adas Anfrage (Mathe), ihre feste Englisch-LZK, eine alte ohne Ergebnis; bos Anfrage.
const lzk = (uid, f, d, thema, anfrage) => db.query(`INSERT INTO lzk (user_id, lerntheke, typ, datum, status, subject_id, thema, anfrage, herkunft)
  VALUES ($1,NULL,'LZK',$2,'ausstehend',$3,$4,$5,'selbst')`, [uid, d, f, thema, anfrage]);
await lzk(P.ada, F.mathe, tag(7), 'Prozentrechnung', 'offen');
await lzk(P.ada, F.englisch, tag(3), 'Essay', null);                // am Tag von "Prozente" - ganztaegig steht vorn
await lzk(P.ada, null, tag(8), 'Ohne Fach', null);                    // alte LZK ohne Fach = Mathe
await lzk(P.ada, F.mathe, tag(-2), 'Altlast', null);
await lzk(P.bo, F.mathe, tag(7), 'Bos Anfrage', 'offen');
// "Bitte neu buchen" fuer ada in Deutsch (dort hat sie keinen Talk - die Aufforderung bleibt offen).
await db.query(`INSERT INTO talk_nachbuchen (klasse, user_id, subject_id, rolle, anlass, thema, datum, uhrzeit, halbjahr, admin_id)
  VALUES ('M3M4',$1,$2,'vortrag','storniert','Gedichte',$3,'10:00',$4,$5)`, [P.ada, F.deutsch, tag(-3), HJ, LB]);
await eins(`INSERT INTO talking_slots (klasse, datum, uhrzeit, ort, halbjahr, admin_id, typ, dauer, subject_id, thema, bezeichnung, zaehlt)
  VALUES ('M3M4',$1,'06:00','R1',$2,$3,'talk',15,$4,'','Checkout',false) RETURNING id`, [tag(-1), HJ, LB, F.mathe])
  .then(r => eins(`INSERT INTO talking_sessions (slot_id, presenter_id, thema, presented_status, pokale) VALUES ($1,$2,'Rückschau','erledigt',1)`, [r.id, P.ada]));
// Lerntheken-Stand: ada hat in der ersten Lerntheke zwei Pflicht-Stationen.
const metaAntwort = (await srv.rufe('get', '/api/lerntheken-meta', { session: { userId: LB, role: 'admin', klasse: 'M3M4' } })).body;
const LT = metaAntwort[0];
const pflicht = LT.stations.filter(s => s.group === 'Pflicht').slice(0, 2).map(s => s.id);
await db.query(`INSERT INTO progress (user_id, key, value) VALUES ($1,$2,$3)`, [P.ada, LT.key, JSON.stringify(pflicht)]);

// ── Seite ────────────────────────────────────────────────────────────────────
const seite = ladeSeite();
const speicher = new Map();
seite.kontext.localStorage = { getItem: k => speicher.has(k) ? speicher.get(k) : null, setItem: (k, v) => speicher.set(k, String(v)), removeItem: k => speicher.delete(k) };
const LBme = { userId: LB, username: 'lb', role: 'admin', klasse: 'M3M4', superAdmin: false, defaultSubjectId: null };
let wer = LBme;
let offen = 0, kaputt = null;
const langsam = {};   // url -> wie viele der naechsten Antworten spaet kommen
const abrufe = [];
const serverFetch = srv.fetchFuer(() => ({ userId: wer.userId, role: wer.role, klasse: wer.klasse }));
seite.kontext.fetch = async (url, ...rest) => {
  abrufe.push(String(url)); offen++;
  try {
    if (kaputt && String(url).startsWith(kaputt)) return { ok: false, status: 500, json: async () => ({ error: 'kaputt' }) };
    if (langsam[url] > 0) { langsam[url]--; await new Promise(r => setTimeout(r, 60)); }
    return await serverFetch(url, ...rest);
  } finally { offen--; }
};
const ruhe = async () => { do { await new Promise(r => setTimeout(r, 5)); } while (offen > 0); await new Promise(r => setTimeout(r, 5)); };
const geoeffnet = [];
seite.lauf(`openModal = (g => id => { g.push(id); })(__werte.g);`, { g: geoeffnet });
const html = id => (seite.element(id) || {}).innerHTML || '';
const kopf = () => seite.element('hjd-name').textContent;
const fenster = () => html('hjd-content');
// Abschnitte im Fenster: Leiste (bis "hjd-offen"), Offen-Platz, Lerntheken-Platz, Rest.
const leiste = () => fenster().slice(0, fenster().indexOf('id="hjd-offen"'));
const knopfAn = (h, text) => new RegExp(`class="subject-btn active" aria-pressed="true"[^>]*>${text}</button>`).test(h.replace(/\n\s*/g, ' '));
// Inhalt eines Platzes im Fenster (hjd-offen / hjd-lt). Nachgeladenes steht im Element selbst; nach
// neuem Zeichnen (Fach/Halbjahr) steht es im HTML des Fensters - die Test-Seite zerlegt
// verschachteltes HTML nicht. Dann muss genau das, was die Funktion liefert, an seinem Platz stehen.
const platz = (id, s = seite) => {
  const e = s.element(id);
  if (e && e.innerHTML) return e.innerHTML;
  const soll = s.lauf(id === 'hjd-offen' ? 'hjdOffenHtml()' : 'hjdLtHtml()');
  return s.element('hjd-content').innerHTML.includes(`<div id="${id}">${soll}</div>`) ? soll : '«nicht im Fenster»';
};
const abschnitte = h => [...h.matchAll(/<span class="admin-title" style="font-size:14px;">([^<]+)<\/span>/g)].map(m => m[1]);

speicher.set('osk_hj_anzeige_lb', JSON.stringify({ formate: { mathe: { checkout: true } } }));
await seite.lauf(`me = __werte.me; loadHalbjahr()`, { me: wer }); await ruhe();
const tabelleVorher = html('hj-content');
pruefe('V0 Halbjahre: das laufende zuerst, das alte waehlbar', seite.lauf('hjData.halbjahre.join()') === HJ + ',2425_2'
  && seite.lauf('hjSelected') === HJ, seite.lauf('hjData.halbjahre'));

// ── A) aus der Tabelle: Fach der Zeile, Halbjahr der Tabelle ─────────────────
abrufe.length = 0;
seite.lauf(`openHjDetail(${P.ada}, 'mathe')`);
const sofort = fenster();
pruefe('A1 Kopf nur der Name; Leiste: Halbjahr ' + HJ + ', Mathe gewaehlt (nicht "Alle")',
  kopf() === '🎓 ada' && leiste().includes(`Halbjahr ${HJ}</span>`) && knopfAn(leiste(), 'Mathe') && !knopfAn(leiste(), 'Alle Fächer')
  && leiste().includes('onclick="hjdFach(null)">Alle Fächer</button>') && leiste().includes('onclick="hjdFach(&quot;englisch&quot;)">Englisch</button>'),
  [kopf(), leiste()]);
pruefe('A2 ◀ geht ins aeltere Halbjahr, ▶ ist zu (es gibt kein neueres)',
  /onclick="hjdHalbjahr\(1\)" title="Halbjahr davor"/.test(leiste()) && /onclick="hjdHalbjahr\(-1\)" disabled title="Halbjahr danach"/.test(leiste()), leiste());
pruefe('A3 nur der Mathe-Abschnitt; der gestrige Talk steht drin; geoeffnet wurde das Fenster',
  abschnitte(fenster()).join() === 'Mathe' && fenster().includes('<strong>Brüche</strong> 🔥🔥') && geoeffnet.includes('modal-hj-detail'), fenster());
pruefe('A4 waehrend des Ladens: Platzhalter fuer Offenes und Lerntheken',
  sofort.includes('Lade, was offen ist…') && sofort.includes('Lade Lerntheken-Stand…'), sofort);
await ruhe();
pruefe('A5 geladen werden Kalender, "Bitte neu buchen" (alle Faecher) und die Schueler:innen-Daten',
  abrufe.includes('/api/calendar') && abrufe.includes('/api/admin/nachbuchen') && abrufe.includes('/api/admin/students'), abrufe);
pruefe('A6 Nachgeladenes fuellt nur seinen Platz - der Rest des Fensters wird nicht neu gezeichnet (Rubriken bleiben offen)',
  fenster() === sofort && !platz('hjd-offen').includes('Lade') && !platz('hjd-lt').includes('Lade'), platz('hjd-offen'));

seite.lauf(`hjSelected = '2425_2'; openHjDetail(${P.ada}, 'mathe')`);
pruefe('A7 die Tabelle steht auf 2425_2: das Fenster oeffnet dort', leiste().includes('Halbjahr 2425_2</span>') && fenster().includes('Alt-Thema'), leiste());
seite.lauf(`hjSelected = __werte.hj; openHjDetail(${P.ada}, 'mathe')`, { hj: HJ }); await ruhe();

// ── O) Offen + Kommt noch (Fach Mathe) ───────────────────────────────────────
const zeilen = h => [...h.matchAll(/<div class="hjd-zeile">([\s\S]*?)<\/div>/g)].map(m => m[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim());
const tagText = n => seite.lauf(`lwFmtDay(__werte.d)`, { d: tag(n) });
let o = platz('hjd-offen');
pruefe('O1 Mathe: offen ist adas LZK-Anfrage (nicht bos), die Deutsch-Aufforderung nicht',
  o.includes('Offen</div>') && zeilen(o.slice(0, o.indexOf('Kommt noch'))).join(' | ') === `⏳ LZK angefragt · Mathe · Prozentrechnung · Wunsch: ${tagText(7)}`, zeilen(o));
const kommt = h => zeilen(h.slice(h.indexOf('Kommt noch')));
pruefe('O2 Mathe "Kommt noch": nach Datum - traegt vor, traegt mit vor; nicht abgesagt, nicht ausgefallen, nicht fremd, keine alte LZK',
  kommt(o).join(' | ') === [`${tagText(3)} 10:00 · Mathe-Talk · trägt vor · „Prozente“`, `${tagText(4)} 11:00 · Mathe-Talk · trägt mit vor · „Terme“`,
    `${tagText(8)} 📝 Mathe-LZK · Ohne Fach`].join(' | '),
  kommt(o));
seite.lauf(`hjdFach(null)`);
o = platz('hjd-offen');
pruefe('O3 Alle Faecher: dazu "Soll neu buchen" (Deutsch, storniert, noch nicht gesehen)',
  zeilen(o).some(z => z.startsWith('📅 Soll neu buchen · Deutsch-Talk „Gedichte“ am') && z.endsWith('storniert · noch nicht gesehen')), zeilen(o));
pruefe('O4 Alle Faecher "Kommt noch": FaBue (dabei), Talks, Englisch-Einladung (noch keine Antwort), Englisch-LZK - nach Datum',
  kommt(o).join(' | ') === [`${tagText(2)} 12:00 · Englisch-FaBü · dabei · „Vokabeln“`, `${tagText(3)} 📝 Englisch-LZK · Essay`,
    `${tagText(3)} 10:00 · Mathe-Talk · trägt vor · „Prozente“`, `${tagText(4)} 11:00 · Mathe-Talk · trägt mit vor · „Terme“`,
    `${tagText(5)} 09:00 · Englisch-Talk · eingeladen · ⏳ noch keine Antwort · „Grammar“`, `${tagText(8)} 📝 Mathe-LZK · Ohne Fach`].join(' | '), kommt(o));
seite.lauf(`hjdFach('deutsch')`);
pruefe('O5 Deutsch: nur die Aufforderung, nichts kommt', zeilen(platz('hjd-offen')).length === 1 && !platz('hjd-offen').includes('Kommt noch'), platz('hjd-offen'));
seite.lauf(`hjdFach('englisch')`);
pruefe('O5b Englisch: die LZK ohne Fach (= Mathe) steht nicht da', !platz('hjd-offen').includes('Ohne Fach') && platz('hjd-offen').includes('Essay'), platz('hjd-offen'));
seite.lauf(`_hjd.offen = personOffen(${P.dan}, { slots: [], lzk: [] }, [], '2026-01-01'); hjdFach('mathe')`);
pruefe('O6 nichts offen: eine ruhige Zeile', platz('hjd-offen').includes('✓ Nichts offen in Mathe, keine kommenden Termine.'), platz('hjd-offen'));

// ── F) Faecher und Halbjahr im Fenster ───────────────────────────────────────
seite.lauf(`hjdFach(null)`);
pruefe('F1 "Alle Fächer": alle Faecher mit Abschnitt, "Alle" gewaehlt, keine Format-Haken im Fenster',
  abschnitte(fenster()).includes('Mathe') && abschnitte(fenster()).includes('Englisch') && knopfAn(leiste(), 'Alle Fächer')
  && !fenster().includes('Andere Formate:') && !fenster().includes('hjAnzeigeSetzen'), abschnitte(fenster()));
seite.lauf(`hjdFach('englisch')`);
pruefe('F2 Englisch: nur dieser Abschnitt, kein Lerntheken-Stand', abschnitte(fenster()).join() === 'Englisch' && platz('hjd-lt') === '', fenster().slice(0, 300));
seite.lauf(`hjdFach('mathe'); hjdHalbjahr(1)`);
pruefe('F3 ◀: Halbjahr 2425_2 mit dem alten Talk, ◀ jetzt zu, ▶ offen',
  leiste().includes('Halbjahr 2425_2</span>') && fenster().includes('<strong>Alt-Thema</strong>') && !fenster().includes('Brüche')
  && /onclick="hjdHalbjahr\(1\)" disabled/.test(leiste()) && /onclick="hjdHalbjahr\(-1\)" title/.test(leiste()), leiste());
seite.lauf(`hjdHalbjahr(1)`);
pruefe('F4 ueber den Rand hinaus passiert nichts', leiste().includes('Halbjahr 2425_2</span>'));
pruefe('F5 die Tabelle bleibt, wie sie war (Halbjahr und Inhalt)', seite.lauf('hjSelected') === HJ && html('hj-content') === tabelleVorher);
seite.lauf(`hjdHalbjahr(-1)`);
pruefe('F6 ▶ zurueck ins laufende Halbjahr', leiste().includes(`Halbjahr ${HJ}</span>`) && fenster().includes('Brüche'));
pruefe('F8 eingeblendetes Format (Checkout) nur im Halbjahr, in dem es war',
  fenster().includes('✨ Checkout (1)') && (seite.lauf(`hjdHalbjahr(1)`), !fenster().includes('Checkout'))
  && (seite.lauf(`hjdHalbjahr(-1)`), fenster().includes('✨ Checkout (1)')), fenster());
pruefe('F7 Offenes und Lerntheken bleiben beim Umschalten stehen (kein neues Laden)',
  !platz('hjd-offen').includes('Lade') && platz('hjd-lt').includes('Mathe-Lerntheken'));

// ── L) Lerntheken-Stand ──────────────────────────────────────────────────────
const lt = platz('hjd-lt');
pruefe('L1 zugeklappt, mit Zahl der begonnenen; die erste Lerntheke mit Pillen und Prozent',
  lt.startsWith('<details class="hj-rubrik">') && lt.includes('📚 Mathe-Lerntheken (1 begonnen)') && lt.includes(LT.title)
  && lt.includes('class="gpill"') && /<span class="hjd-klein">\d+ %<\/span>/.test(lt) && lt.includes('Pflicht: 2/'), lt);
pruefe('L2 die anderen stehen unter "Noch nicht begonnen"', metaAntwort.length < 2 || lt.includes('Noch nicht begonnen: ' + metaAntwort[1].title), lt);

// ── S) spaete Antworten, Fehler, Schueler:innen ──────────────────────────────
langsam['/api/calendar'] = 1;   // adas Antwort kommt nach bos
seite.lauf(`openHjDetail(${P.ada}, 'mathe'); openHjDetail(${P.bo}, null)`);
await ruhe();
pruefe('S1 zwei Fenster kurz nacheinander: es zeigt bo, und Offenes ist bos (adas spaete Antwort verfaellt)',
  kopf() === '🎓 bo' && platz('hjd-offen').includes('Bos Anfrage') && !platz('hjd-offen').includes('Prozentrechnung')
  && !platz('hjd-offen').includes('Gedichte') && !platz('hjd-lt').includes('1 begonnen'), [platz('hjd-offen'), platz('hjd-lt')]);
kaputt = '/api/calendar';
seite.lauf(`openHjDetail(${P.ada}, 'mathe')`); await ruhe();
kaputt = null;
pruefe('S2 Kalender nicht erreichbar: ein Hinweis statt "Offen"; der Lerntheken-Stand kommt trotzdem',
  platz('hjd-offen').includes('Was offen ist, ließ sich nicht laden.') && platz('hjd-lt').includes('Mathe-Lerntheken'), platz('hjd-offen'));
kaputt = '/api/admin/students';
seite.lauf(`openHjDetail(${P.ada}, 'mathe')`); await ruhe();
kaputt = null;
pruefe('S3 Schueler:innen-Daten nicht erreichbar: Hinweis statt Lerntheken; Offenes kommt trotzdem',
  platz('hjd-lt').includes('Der Lerntheken-Stand ließ sich nicht laden.') && platz('hjd-offen').includes('Prozentrechnung'), platz('hjd-lt'));

// ── P) von ueberall: personOeffnen + antippbare Namen ────────────────────────
const seite2 = ladeSeite();
seite2.kontext.localStorage = seite.kontext.localStorage;
seite2.kontext.fetch = seite.kontext.fetch;
const geoeffnet2 = [];
seite2.lauf(`openModal = (g => id => { g.push(id); })(__werte.g); me = __werte.me;`, { g: geoeffnet2, me: LBme });
abrufe.length = 0;
const p = seite2.lauf(`personOeffnen(${P.ada}, 'englisch')`);
pruefe('P1 sofort offen, mit "Lade…" (die Halbjahr-Daten sind noch nicht da)',
  geoeffnet2.includes('modal-hj-detail') && seite2.element('hjd-content').innerHTML.includes('Lade…') && seite2.element('hjd-name').textContent === '🎓 …');
await p; await ruhe();
const f2 = seite2.element('hjd-content').innerHTML;
pruefe('P2 danach: Halbjahr-Daten geholt, Englisch gewaehlt, laufendes Halbjahr',
  abrufe.includes('/api/admin/halbjahr-uebersicht') && seite2.element('hjd-name').textContent === '🎓 ada'
  && knopfAn(f2.slice(0, f2.indexOf('id="hjd-offen"')), 'Englisch') && f2.includes(`Halbjahr ${HJ}</span>`) && abschnitte(f2).join() === 'Englisch', f2.slice(0, 900));
pruefe('P3 Offenes nachgeladen (Englisch: FaBue, Einladung, LZK)', zeilen(platz('hjd-offen', seite2)).length === 3, platz('hjd-offen', seite2));
langsam['/api/admin/halbjahr-uebersicht'] = 1;
const pA = seite2.lauf(`personOeffnen(${P.ada}, 'mathe')`), pB = seite2.lauf(`personOeffnen(${P.bo}, 'mathe')`);
await pB; seite2.lauf(`hjdHalbjahr(1)`);   // bo ist offen, man blaettert schon - dann kommen adas spaete Daten
await pA; await ruhe();
pruefe('P3b zwei Namen kurz nacheinander: das Fenster zeigt den zweiten; die spaeten Daten des ersten verfallen (Halbjahr bleibt)',
  seite2.element('hjd-name').textContent === '🎓 bo' && platz('hjd-offen', seite2).includes('Bos Anfrage')
  && seite2.element('hjd-content').innerHTML.includes('Halbjahr 2425_2</span>'), seite2.element('hjd-content').innerHTML.slice(0, 600));
const pUnbekannt = seite2.lauf(`personOeffnen(99999)`); await pUnbekannt; await ruhe();
pruefe('P4 unbekannte Person: ruhiger Hinweis', seite2.element('hjd-content').innerHTML.includes('Zu dieser Person gibt es keine Daten.'));

// Klickwege: die Namen in LZK-Liste, Talks-Reiter und Termin-Leiste rufen personOeffnen mit Person und Fach.
const klick = async (h, uid, fach) => {
  const m = h.match(new RegExp(`onclick="(event\\.stopPropagation\\(\\);personOeffnen\\(${uid}(?:, &quot;[a-z]+&quot;)?\\))"`));
  if (!m) return null;
  geoeffnet2.length = 0;
  await seite2.lauf(`var event = { stopPropagation() {} }; ` + m[1].replace(/&quot;/g, '"')); await ruhe();
  return m[1];
};
await seite2.lauf(`loadLzkUebersicht()`); await ruhe();
let ruf = await klick(html2('lzk-ue-liste'), P.ada);
function html2(id) { return (seite2.element(id) || {}).innerHTML || ''; }
pruefe('P5 LZK-Liste: adas Name oeffnet ihr Fenster im Fach der LZK',
  ruf && ruf.includes(`personOeffnen(${P.ada}, &quot;mathe&quot;)`) && geoeffnet2.includes('modal-hj-detail')
  && seite2.element('hjd-name').textContent === '🎓 ada', [ruf, html2('lzk-ue-liste').slice(0, 800)]);
await seite2.lauf(`activeSubject = 'mathe'; loadTalkingAdmin()`); await ruhe();
seite2.lauf(`talkTageWaehlen(talkingAdminSlots.find(s => s.thema === 'Terme').id)`);
ruf = await klick(html2('talking-admin'), P.bo);
pruefe('P6 Talks-Reiter: Namen am aufgeklappten Termin sind Knoepfe (bo traegt "Terme" vor)',
  ruf && ruf.includes(`personOeffnen(${P.bo}, &quot;mathe&quot;)`) && seite2.element('hjd-name').textContent === '🎓 bo', ruf);
await seite2.lauf(`(async () => { calData = await (await fetch('/api/calendar')).json(); document.getElementById('cal-adminweek').innerHTML = '<div id="aw-actionbar"></div>';`
  + ` _awPicked = calData.slots.find(s => s.thema === 'Vokabeln').id; awRenderBar(); })()`); await ruhe();
const bar = html2('aw-actionbar');
pruefe('P7 Termin-Leiste der Woche: buchende Person und Eingeladene antippbar (Fach des Termins)',
  bar.includes(`personOeffnen(${P.cleo}, &quot;englisch&quot;)`) && bar.includes(`personOeffnen(${P.ada}, &quot;englisch&quot;)`)
  && (await klick(bar, P.cleo)) && seite2.element('hjd-name').textContent === '🎓 cleo', bar);

// Schueler:innen: kein Knopf, kein Fenster.
const seite3 = ladeSeite();
const geoeffnet3 = [];
seite3.kontext.fetch = seite.kontext.fetch;
seite3.lauf(`openModal = (g => id => { g.push(id); })(__werte.g); me = __werte.me;`, { g: geoeffnet3, me: { userId: P.ada, username: 'ada', role: 'student', klasse: 'M3M4' } });
abrufe.length = 0;
await seite3.lauf(`personOeffnen(${P.bo}, 'mathe')`); await ruhe();
pruefe('P8 Schueler:innen: personOeffnen tut nichts (kein Fenster, kein Abruf); Namen bleiben Text',
  !geoeffnet3.length && !abrufe.length && seite3.lauf(`personKnopf(${P.bo}, 'bo', 'mathe', true)`) === '<strong>bo</strong>'
  && seite3.lauf(`personKnopf(${P.bo}, 'b<o', null, false)`) === 'b&lt;o');
pruefe('P9 Lernbegleitung: der Knopf escaped den Namen', !seite2.lauf(`personKnopf(1, '<img>', null, true)`).includes('<img>'));

console.log(`\n${ok} Pruefungen bestanden.`);
process.exit(0);
