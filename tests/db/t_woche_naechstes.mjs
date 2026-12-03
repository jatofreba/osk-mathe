// "Meine Woche", zweiter Schritt (Nutzerwunsch 2026-12-03) - Seite mit echtem Server (pglite):
//  F) Gruppenarbeit: das Fachbuero (der Raum) laesst sich im Bearbeiten-Fenster umstellen,
//  M) Schueler:innen, "Meine Termine": die eigenen UND alles, was man noch buchen kann,
//  K) Angebote, die nicht die eigenen sind, stehen kompakt da (Zeit + Stand, Thema darunter),
//  A) "Als Nächstes": naechster eigener Termin / naechste LZK + offene Einladungen,
//  Z) Lernbegleitung, "Zu erledigen": Talks bewerten, LZK-Anfragen, LZK bewerten - gezaehlt wie
//     in den Listen, zu denen die Knoepfe springen.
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
const alle = async (sql, p) => (await db.query(sql, p || [])).rows;
const F = {}, FARBE = {};
for (const r of (await db.query(`SELECT id, key, color FROM subjects`)).rows) { F[r.key] = r.id; FARBE[r.key] = r.color; }
const neu = async (name, rolle = 'student', fach = null) => (await eins(
  `INSERT INTO users (username, password_hash, klasse, role, created_at, default_subject_id) VALUES ($1,'x','M3M4',$2, NOW() - INTERVAL '2 years', $3) RETURNING id`,
  [name, rolle, fach])).id;
const LB = await neu('lb', 'admin', F.mathe), LB2 = await neu('lb_zwei', 'admin', F.englisch), LB3 = await neu('lb_drei', 'admin', F.deutsch);
const P = {};
for (const n of ['ada', 'bo', 'cleo', 'dan']) P[n] = await neu(n);

// "Jetzt" = Mittwoch der naechsten Woche, 07:30 (Mo/Di vorbei, Do/Fr kommen noch).
const probe = ladeSeite();
const MI = probe.lauf(`(() => { const m = lwMonday(); m.setDate(m.getDate() + 9); return lwDateStr(m); })()`);
const seite = ladeSeite({ heute: MI + 'T07:30:00' });
const speicher = new Map();
seite.kontext.localStorage = { getItem: k => speicher.has(k) ? speicher.get(k) : null, setItem: (k, v) => speicher.set(k, String(v)) };
const woche = n => seite.lauf(`(() => { const m = lwMonday(); m.setDate(m.getDate() + 7 * ${n});
  return [0, 1, 2, 3, 4].map(i => { const d = new Date(m); d.setDate(m.getDate() + i); return lwDateStr(d); }); })()`);
const D = woche(0), N = woche(1), N2 = woche(2);
pruefe('V0 Vorbereitung: "heute" ist der Mittwoch der angezeigten Woche', D[2] === MI, D);

const slot = async (datum, uhr, { fach = F.mathe, admin = LB, typ = 'input', dauer = 45, ga = false, thema = '', ort = 'R1', zu = false, ausfall = null } = {}) => (await eins(
  `INSERT INTO talking_slots (klasse, datum, uhrzeit, ort, halbjahr, admin_id, typ, dauer, subject_id, thema, gruppenarbeit, geschlossen, ausfall)
   VALUES ('M3M4',$1,$2,$3,'2627_1',$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`, [datum, uhr, ort, admin, typ, dauer, fach, thema, ga, zu, ausfall])).id;
const buche = async (s, p, thema = 'X', status = 'ausstehend') => (await eins(
  `INSERT INTO talking_sessions (slot_id, presenter_id, thema, presented_status) VALUES ($1,$2,$3,$4) RETURNING id`, [s, p, thema, status])).id;
const einl = async (sess, uid, status = 'angenommen', bewertet = 'ausstehend') => (await eins(
  `INSERT INTO talking_invitations (session_id, listener_id, status, attended_status) VALUES ($1,$2,$3,$4) RETURNING id`, [sess, uid, status, bewertet])).id;
const lzk = async (uid, fach, datum, { anfrage = null, status = 'ausstehend', thema = 'Kreise' } = {}) => (await eins(
  `INSERT INTO lzk (user_id, lerntheke, typ, datum, status, subject_id, thema, anfrage) VALUES ($1, NULL, 'LZK', $2, $3, $4, $5, $6) RETURNING id`,
  [uid, datum, status, fach, thema, anfrage])).id;

// ── Woche D aus Sicht von ada ──
const eigen = await slot(D[3], '08:45'); await buche(eigen, P.ada, 'Brüche');                 // Do, ada bucht
const ueber = await slot(D[3], '09:00', { fach: F.englisch, admin: LB2 });                    // ueberschneidet sich
const frei = await slot(D[4], '08:45');                                                       // Fr frei
const pyth = await slot(D[4], '09:30', { thema: 'Pythagoras' });                              // Fr frei mit Thema
const vorbeiFrei = await slot(D[0], '08:45');                                                 // Mo frei, vorbei
const talkVergeben = await slot(D[4], '12:30', { typ: 'talk', dauer: 15 }); await buche(talkVergeben, P.bo, 'Kreise');
const mitmachen = await slot(D[4], '10:45', { fach: F.englisch, admin: LB2 }); await buche(mitmachen, P.cleo, 'Weather');
const gaVergeben = await slot(D[1], '09:30', { ga: true, dauer: 15, fach: F.englisch, admin: LB2 });
const gaFrei = await slot(D[4], '11:30', { ga: true, dauer: 15, fach: F.englisch, admin: LB2 });
const gaVergebenFr = await slot(D[4], '11:45', { ga: true, dauer: 15, fach: F.englisch, admin: LB2 }); await buche(gaVergebenFr, P.cleo, 'Plakat');
const geschlossen = await slot(D[4], '12:30', { fach: F.deutsch, admin: LB3, zu: true });
const eingeladen = await slot(D[4], '12:45', { typ: 'talk', dauer: 15 }); await einl(await buche(eingeladen, P.bo, 'Kreise'), P.ada, 'eingeladen');
const abgesagt = await slot(D[3], '12:30', { typ: 'talk', dauer: 15 }); await einl(await buche(abgesagt, P.cleo, 'Dreiecke'), P.ada, 'abgelehnt');
const ausfallFrei = await slot(D[3], '12:45', { fach: F.deutsch, admin: LB3, ausfall: 'krank' });
const ausfallEigen = await slot(D[2], '12:30', { ausfall: 'krank' }); await buche(ausfallEigen, P.ada, 'Terme');
// Serie: drei freie Viertelstunden heute (Mi) im 2. Block
const serie = [];
for (const z of ['10:45', '11:00', '11:15']) serie.push(await slot(D[2], z, { dauer: 15 }));
// fuer "Als Nächstes": heute schon vorbei / laeuft gerade (jetzt = 07:30)
const eigenVorbei = await slot(D[2], '06:30'); await buche(eigenVorbei, P.ada, 'Frueh');
const eigenLaeuft = await slot(D[2], '07:00'); await buche(eigenLaeuft, P.ada, 'Laeuft');
const eigenMontag = await slot(D[0], '10:45'); await buche(eigenMontag, P.ada, 'Montag');
const einlVorbei = await slot(D[1], '12:30', { typ: 'talk', dauer: 15 }); await einl(await buche(einlVorbei, P.bo, 'Alt'), P.ada, 'eingeladen');
// Woche N: eigener Termin + noch eine Einladung
const eigenN = await slot(N[2], '08:45'); await buche(eigenN, P.ada, 'Spaeter');
const einlN = await slot(N[3], '12:30', { typ: 'talk', dauer: 15 }); await einl(await buche(einlN, P.cleo, 'Wetter'), P.ada, 'eingeladen');
// Woche N2: nur ein vergebener Talk - fuer ada nichts zu buchen
await buche(await slot(N2[1], '12:30', { typ: 'talk', dauer: 15 }), P.bo, 'Zahlen');
// LZK von ada: Do (fest); eine alte von Di (vorbei, noch nicht bewertet) - kein "Als Nächstes"
const adaLzk = await lzk(P.ada, F.mathe, D[3]);
await lzk(P.ada, F.englisch, D[1], { thema: 'Alt' });

// ── fuer "Zu erledigen" (Lernbegleitung) ──
const zuBew = await slot(D[0], '12:30', { typ: 'talk', dauer: 15 }); await einl(await buche(zuBew, P.bo, 'Zinsen'), P.cleo);  // offen
const fertig = await slot(D[1], '12:45', { typ: 'talk', dauer: 15 }); await einl(await buche(fertig, P.dan, 'Prozent', 'erledigt'), P.cleo, 'angenommen', 'erledigt');
const ausfallTalk = await slot(D[0], '12:45', { typ: 'talk', dauer: 15, ausfall: 'krank' }); await buche(ausfallTalk, P.dan, 'Fällt aus');
const engTalk = await slot(D[0], '12:30', { typ: 'talk', dauer: 15, fach: F.englisch, admin: LB2 }); await buche(engTalk, P.dan, 'Weather');
await lzk(P.bo, F.englisch, D[3], { anfrage: 'offen' });            // Englisch-Anfrage
await lzk(P.bo, F.mathe, D[1], { thema: 'Terme' });                  // Mathe, Di vorbei -> bewerten
await lzk(P.cleo, F.mathe, D[2], { thema: 'Wurzeln' });              // Mathe, heute -> bewerten
await lzk(P.cleo, F.mathe, D[4], { thema: 'Zukunft' });              // Mathe, Fr -> noch nicht
await lzk(P.dan, F.mathe, D[0], { thema: 'Gut', status: 'bestanden' }); // schon bewertet
await lzk(P.dan, F.englisch, D[0], { thema: 'Vokabeln' });           // Englisch, vorbei -> bewerten (LB2)
await lzk(P.cleo, F.englisch, D[0], { anfrage: 'offen', thema: 'Alte Anfrage' }); // Anfrage mit Datum vorbei: Anfrage, nicht bewerten

let wer;
let offen = 0;
const serverFetch = srv.fetchFuer(() => ({ userId: wer.userId, role: wer.role, klasse: 'M3M4' }));
const gesendet = [];
seite.kontext.fetch = async (url, opt) => { offen++; try {
  if (opt && opt.body) gesendet.push({ url: String(url), body: JSON.parse(opt.body) });
  return await serverFetch(url, opt); } finally { offen--; } };
const meldungen = [];
seite.kontext.alert = t => meldungen.push(String(t));
const ruhe = async () => { do { await new Promise(r => setTimeout(r, 5)); } while (offen > 0); await new Promise(r => setTimeout(r, 5)); };
const lauf = (code, werte) => seite.lauf(code, werte);
const el = id => seite.element(id);
const ids = (h, attr) => [...h.matchAll(new RegExp(attr + '="(\\d+)"', 'g'))].map(m => Number(m[1])).sort((a, b) => a - b);
const sortiert = a => [...a].sort((x, y) => x - y);
// Die ganze Kachel eines Termins (endet mit der Zeile "  </div>")
const kachel = (h, attr, id) => { const i = h.indexOf(`${attr}="${id}"`); return i < 0 ? '' : h.slice(h.lastIndexOf('<div class="lw-chip', i), h.indexOf('\n  </div>', i) + 9); };

// ═════ Schueler:in ═════
wer = { userId: P.ada, username: 'ada', role: 'student', klasse: 'M3M4' };
const zeigeS = async n => { await lauf(`me = __werte.me; activeSubject = 'mathe'; _mwWoche = ${n}; loadMyWeek()`, { me: wer }); await ruhe(); return el('home-myweek').innerHTML; };
// K) in der Ansicht "Alle" (Vorgabe ist seit 2026-12-03 "Meine Termine" - das prueft t_woche_ruhiger)
speicher.set('osk_woche_schueler', 'alle');
let h = await zeigeS(0);

// K) kompakte Kacheln (Ansicht "Alle")
const kFrei = kachel(h, 'data-mw', frei);
pruefe('K1 freies Angebot: kompakt - Stand in der Zeitzeile, keine Zeile mit Ort/Lernbegleitung',
  kFrei.includes('lw-chip mw-leise mw-free ist-frei') && /<div class="mw-leise-kopf"><div class="lw-chip-time"[^>]*><span class="mw-leise-zeit">[\s\S]*08:45–09:30<\/span><span class="mw-leise-stand"><span class="mw-chip-status lw-frei" style="color:;">frei<\/span><\/span><\/div><\/div>/.test(kFrei)
  && !kFrei.includes('lw-chip-meta lw-chip-sub') && !kFrei.includes('mw-leise-thema'), kFrei);
pruefe('K2 ... Ort und Lernbegleitung stehen weiter im Tooltip', /title="Mathe · Fachbüro · 08:45 · R1 · Lernbegleitung: [^"]+ · frei"/.test(kFrei), kFrei.slice(0, 300));
const kPyth = kachel(h, 'data-mw', pyth);
pruefe('K3 ausgeschriebenes Thema: einzeilig unter der Zeit', kPyth.includes('<div class="lw-chip-meta mw-leise-thema">„Pythagoras“</div>'), kPyth);
const kEigen = kachel(h, 'data-mw', eigen), kEinl = kachel(h, 'data-mw', eingeladen);
pruefe('K4 eigene und eingeladene Termine bleiben volle Kacheln (Stand, Thema, Ort · Lernbegleitung)',
  !kEigen.includes('mw-leise') && kEigen.includes('✓ von dir gebucht</span> · „Brüche“') && kEigen.includes('lw-chip-meta lw-chip-sub')
  && !kEinl.includes('mw-leise') && kEinl.includes('✉ Einladung offen'), [kEigen, kEinl]);
const kopfSerie = h.slice(h.indexOf('mw-serie-kopf'), h.indexOf('<div class="mw-serie-kinder"', h.indexOf('mw-serie-kopf')));
pruefe('K5 Serienkopf kompakt: "10:45–11:30 · 3 frei ▸", die Anzahl steht im Tooltip',
  kopfSerie.startsWith('mw-serie-kopf mw-leise ist-frei') && /<div class="mw-leise-kopf"><div class="lw-chip-time"[^>]*><span class="mw-leise-zeit">[\s\S]*10:45–11:30<\/span><span class="mw-leise-stand"><span class="mw-chip-status lw-frei">3 frei<\/span><span class="mw-serie-pfeil">▸<\/span><\/span><\/div><\/div>/.test(kopfSerie)
  && !kopfSerie.includes('lw-chip-meta lw-chip-sub') && kopfSerie.includes('3 × 15 Min') && !/>[^<]*3 × 15 Min/.test(kopfSerie), kopfSerie);
const nmKinder = h.slice(h.indexOf('<div class="mw-nm-kinder" hidden>'), h.indexOf('<div class="mw-nm-kinder" hidden>') + 1500);
pruefe('K6 auch die nicht moeglichen Angebote sind kompakt', nmKinder.includes('lw-chip mw-leise mw-conflict'), nmKinder.slice(0, 300));
pruefe('K7 Legende erklaert die kleinen Kacheln', h.includes('Kleine Kacheln = Angebote; Ort und Lernbegleitung stehen nach dem Antippen unten.'));
lauf(`_mwPicked = ${frei}; mwApplyPick();`);
pruefe('K8 nach dem Antippen: Ort und Lernbegleitung-freie Leiste mit Knopf', el('mw-actionbar').innerHTML.includes('Mathe-FaBü · R1') && el('mw-actionbar').innerHTML.includes('Fachbüro buchen'),
  el('mw-actionbar').innerHTML.slice(0, 300));
lauf(`_mwPicked = null; mwApplyPick();`);

// M) "Meine Termine" = eigene + noch buchbare
lauf(`wocheAnsichtSetzen('schueler', 'meine')`); await ruhe();
h = el('home-myweek').innerHTML;
const erwartet = sortiert([eigen, frei, pyth, mitmachen, gaFrei, eingeladen, ausfallEigen, eigenVorbei, eigenLaeuft, eigenMontag, einlVorbei, ueber, ...serie]);
pruefe('M1 "Meine Termine": eigene (auch ausgefallene/vergangene), Einladungen, alles noch Buchbare (frei, Mitmachen, freie Gruppenarbeit) und eingeklappt das Nicht-Moegliche',
  JSON.stringify(ids(h, 'data-mw')) === JSON.stringify(erwartet), [ids(h, 'data-mw'), erwartet]);
const raus = [vorbeiFrei, talkVergeben, gaVergeben, gaVergebenFr, geschlossen, abgesagt, ausfallFrei];
pruefe('M2 ... nicht: frei aber vorbei, vergebener Talk, vergebene Gruppenarbeit, geschlossen, abgesagt, fremd ausgefallen',
  raus.every(id => !h.includes(`data-mw="${id}"`)), raus.filter(id => h.includes(`data-mw="${id}"`)));
const nmM = h.slice(h.indexOf('<div class="mw-nm">'), h.indexOf('<div class="mw-nm">') + 2500);
pruefe('M2b die Ueberschneidung steht eingeklappt in "✕ 1 Angebot nicht möglich"', h.includes('<div class="mw-nm">')
  && nmM.includes('✕ 1 Angebot nicht möglich · überschneidet sich mit deinem Termin') && nmM.includes(`data-mw="${ueber}"`), nmM.slice(0, 400));
const freiLb = lauf(`mwFuerMich(Object.assign({}, _mwSlots.find(s => s.id === ${frei}), { subjectId: ${F.lernberatung} }))`);
pruefe('M3 ein freier Termin, den die Lernbegleitung vergibt (Lernberatung), zaehlt nicht als buchbar', freiLb === false);
pruefe('M4 Legende: was "Meine Termine" zeigt', h.includes('„Meine Termine“ zeigt, wo du dabei bist und was du noch buchen kannst (was nicht geht, eingeklappt) – „Alle Angebote“ auch Vergebenes. An vergangenen Tagen stehen nur deine Termine.'));
h = await zeigeS(2);
pruefe('M5 Woche ohne eigene und ohne buchbare Termine: Hinweis', h.includes('Diese Woche hast du keine Termine, und frei ist auch nichts mehr – „Alle Angebote“ zeigt alles.')
  && !h.includes('lw-grid'));
lauf(`wocheAnsichtSetzen('schueler', 'alle')`); await ruhe();

// A) "Als Nächstes"
const naechstes = h => { const m = h.match(/<div class="mw-naechstes">[\s\S]*?<\/div>/); return m ? m[0] : ''; };
h = await zeigeS(0);
let n = naechstes(h);
pruefe('A1 der laufende Termin (07:00–07:45) zaehlt noch - der vorbei-gegangene und der ausgefallene nicht',
  n.includes('<span class="mw-naechstes-label">Als Nächstes</span>') && n.includes(`onclick="mwZeigeTermin(${eigenLaeuft})">Heute 07:00 · Mathe-FaBü „Laeuft“ · R1</button>`)
  && n.includes(`border-left-color:${FARBE.mathe}`), n);
pruefe('A2 offene Einladungen: zwei (diese und naechste Woche), die vergangene nicht - Knopf in den Kalender',
  n.includes(`<button type="button" class="mw-naechstes-einl" onclick="showView('calendar')">✉ 2 Einladungen offen</button>`), n);
await db.query(`DELETE FROM talking_sessions WHERE slot_id = $1`, [eigenLaeuft]);
n = naechstes(await zeigeS(0));
pruefe('A3 eine LZK am Tag vor dem Termin kommt zuerst ("Morgen")', n.includes(`onclick="mwLzkZumKalender('${D[3]}')">Morgen · 📝 Mathe-LZK · `) && n.includes('Kreise</button>'), n);
await db.query(`UPDATE lzk SET anfrage = 'offen' WHERE id = $1`, [adaLzk]);
n = naechstes(await zeigeS(1));
pruefe('A4 eine LZK-Anfrage ist noch kein Termin: dann der FaBü am Do - auch beim Blick auf die naechste Woche',
  n.includes(`onclick="mwZeigeTermin(${eigen})">Morgen 08:45 · Mathe-FaBü „Brüche“ · R1</button>`), n);
await lauf(`mwZeigeTermin(${eigenN})`); await ruhe();
pruefe('A5 Antippen springt in die Woche des Termins und waehlt ihn aus', lauf('_mwWoche') === 1 && lauf('_mwPicked') === eigenN
  && el('mw-actionbar').innerHTML.includes('„Spaeter“'), [lauf('_mwWoche'), lauf('_mwPicked'), el('mw-actionbar').innerHTML.slice(0, 300)]);
await lauf(`mwZeigeTermin(${eigen})`); await ruhe();
pruefe('A6 ... und zurueck in diese Woche', lauf('_mwWoche') === 0 && lauf('_mwPicked') === eigen);
pruefe('A7 Tag in Worten: heute / morgen / Wochentag', lauf(`[mwTagWort(__werte.a, new Date()), mwTagWort(__werte.b, new Date()), mwTagWort(__werte.c, new Date())].join('|')`,
  { a: D[2], b: D[3], c: D[4] }) === 'Heute|Morgen|' + lauf(`lwFmtDay(__werte.c)`, { c: D[4] }));
wer = { userId: P.dan, username: 'dan', role: 'student', klasse: 'M3M4' };
h = await zeigeS(0);
pruefe('A8 nichts Eigenes, keine Einladung: keine Zeile', !h.includes('mw-naechstes'), naechstes(h));
await einl((await eins(`SELECT id FROM talking_sessions WHERE slot_id=$1`, [eingeladen])).id, P.dan, 'eingeladen');
n = naechstes(await zeigeS(0));
pruefe('A9 nur eine Einladung: "noch nichts gebucht" + "1 Einladung offen"', n.includes('<span class="mw-naechstes-leer">noch nichts gebucht</span>')
  && n.includes('✉ 1 Einladung offen</button>'), n);

// ═════ Lernbegleitung ═════
const alsAdmin = async (uid, name, fach) => {
  wer = { userId: uid, username: name, role: 'admin', klasse: 'M3M4', superAdmin: false, defaultSubjectId: fach };
  await lauf(`me = __werte.me; subjectsMeta = []; loadSubjectsMeta()`, { me: wer }); await ruhe();
  await lauf(`_awWoche = 0; loadCalendar()`); await ruhe();
  return el('cal-adminweek').innerHTML;
};
const todo = h => { const m = h.match(/<div class="mw-naechstes aw-todo">[\s\S]*?<\/div>/); return m ? m[0] : ''; };
h = await alsAdmin(LB, 'lb', F.mathe);
let t = todo(h);
pruefe('Z1 "Zu erledigen" (Mathe): 2 Talks bewerten (Mo + Di), 1 LZK-Anfrage (ada), 2 LZK bewerten (Di + heute)',
  t.includes('<span class="mw-naechstes-label">Zu erledigen</span>')
  && t.includes(`onclick="showSubjectTalking(defaultSubjectKey())">✍️ 2 Talks bewerten</button>`)
  && t.includes(`onclick="awZuLzkAnfragen()">📝 1 LZK-Anfrage</button>`)
  && t.includes(`onclick="awZuLzkBewerten()">✍️ 2 LZK bewerten</button>`), t);
// Gegenprobe gegen die Listen selbst: Talks-Reiter ("Noch zu bewerten") und LZK-Reiter ("Zu bewerten")
await lauf(`showSubjectTalking(defaultSubjectKey())`); await ruhe();
const talkListe = lauf(`talksZuBewerten(talkingAdminSlots, new Date()).map(s => s.id)`);
pruefe('Z2 ... genau die Talks, die im Talks-Reiter unter "Noch zu bewerten" stehen (nicht der bewertete, nicht der ausgefallene, nicht Englisch)',
  JSON.stringify(talkListe) === JSON.stringify([einlVorbei, zuBew]), talkListe);
lauf(`_lzkUeSuche = 'cleo'; document.getElementById('lzk-ue-suche').value = 'cleo';`);
await lauf(`awZuLzkBewerten()`); await ruhe();
const lzkHtml = el('lzk-ue-liste').innerHTML;
pruefe('Z3 der LZK-Knopf oeffnet den LZK-Reiter ohne alte Suche - dort "Zu bewerten" mit denselben 2',
  lauf('_lzkUeSuche') === '' && el('lzk-ue-suche').value === '' && lzkHtml.includes('✍️ Zu bewerten <span class="pill">2</span>'), lzkHtml.slice(0, 400));
h = await alsAdmin(LB2, 'lb_zwei', F.englisch);
t = todo(h);
pruefe('Z4 Englisch: 1 Talk, 2 LZK-Anfragen (bo, cleo), 2 LZK bewerten (dan, ada) - die Anfrage von Mo zaehlt nicht als "bewerten"',
  t.includes('✍️ 1 Talk bewerten</button>') && t.includes('📝 2 LZK-Anfragen</button>') && t.includes('✍️ 2 LZK bewerten</button>'), t);
h = await alsAdmin(LB3, 'lb_drei', F.deutsch);
pruefe('Z5 nichts zu tun (Deutsch): keine Zeile', !h.includes('aw-todo'), todo(h));
await db.query(`INSERT INTO lzk (user_id, lerntheke, typ, datum, status, subject_id, thema, anfrage) VALUES ($1, NULL, 'LZK', $2, 'ausstehend', $3, 'A', 'offen'), ($4, NULL, 'LZK', $2, 'ausstehend', $3, 'B', 'offen')`,
  [P.cleo, D[4], F.deutsch, P.dan]);
t = todo(await alsAdmin(LB3, 'lb_drei', F.deutsch));
pruefe('Z6 Mehrzahl: "2 LZK-Anfragen"', t.includes('📝 2 LZK-Anfragen</button>') && !t.includes('bewerten'), t);

// F) Fachbuero einer Gruppenarbeit umstellen
const RB = { userId: LB, role: 'admin', klasse: 'M3M4' };
const versch = async (id, body) => { const a = await srv.rufeUrl('post', `/api/admin/talking-slots/${id}/reschedule`, { session: RB, body }); return { status: a.code, body: a.body }; };
const lesen = async id => eins(`SELECT subject_id AS f, gruppenarbeit AS g, ort, to_char(datum,'YYYY-MM-DD') AS d, uhrzeit AS u FROM talking_slots WHERE id=$1`, [id]);
const gaM = await slot(D[4], '09:00', { ga: true, dauer: 15, ort: 'Mathe-Fachbüro' });
const grund = { datum: D[4], uhrzeit: '09:00', dauer: 15, ort: 'Mathe-Fachbüro', halbjahr: '2627_1' };
let r = await versch(gaM, { ...grund, gruppenarbeit: true, subjectId: F.englisch });
pruefe('F1 Server: Gruppenarbeit ins Englisch-Fachbuero', r.status === 200 && (await lesen(gaM)).f === F.englisch && (await lesen(gaM)).g === true, [r.status, r.body, await lesen(gaM)]);
r = await versch(gaM, { ...grund, gruppenarbeit: true });
pruefe('F2 ohne subjectId bleibt das Fachbuero', r.status === 200 && (await lesen(gaM)).f === F.englisch);
r = await versch(gaM, { ...grund, gruppenarbeit: true, subjectId: F.lernberatung });
const r2 = await versch(gaM, { ...grund, gruppenarbeit: true, subjectId: 99999 });
pruefe('F3 Lernberatung oder unbekannt: abgelehnt, nichts geaendert', r.status === 400 && r.body.error === 'Dieses Fachbüro gibt es nicht.' && r2.status === 400
  && (await lesen(gaM)).f === F.englisch, [r.body, r2.body]);
const fb = await slot(D[4], '13:00');
r = await versch(fb, { ...grund, uhrzeit: '13:00', dauer: 45, subjectId: F.deutsch });
const r3 = await versch(fb, { ...grund, uhrzeit: '13:00', dauer: 45, gruppenarbeit: false, subjectId: F.deutsch });
pruefe('F4 ein normales Fachbuero (auch mit gruppenarbeit:false) wechselt kein Fach', r.status === 400 && r.body.error === 'Das Fachbüro lässt sich nur bei einer Gruppenarbeit umstellen.'
  && r3.status === 400 && (await lesen(fb)).f === F.mathe, [r.body, r3.body]);
r = await versch(gaM, { ...grund, gruppenarbeit: false, subjectId: F.deutsch });
pruefe('F5 Gruppenarbeit aufheben und dabei das Fach wechseln: abgelehnt', r.status === 400 && (await lesen(gaM)).g === true && (await lesen(gaM)).f === F.englisch, r.body);
const talkF = await slot(D[4], '13:00', { typ: 'talk', dauer: 15 });
r = await versch(talkF, { ...grund, uhrzeit: '13:00', subjectId: F.deutsch });
pruefe('F6 ein Talk wechselt kein Fach', r.status === 400 && (await lesen(talkF)).f === F.mathe, r.body);
r = await versch(fb, { ...grund, uhrzeit: '13:00', dauer: 45, gruppenarbeit: true, subjectId: F.deutsch });
pruefe('F7 zur Gruppenarbeit machen und gleich ins Deutsch-Fachbuero', r.status === 200 && (await lesen(fb)).g === true && (await lesen(fb)).f === F.deutsch, r.body);
await db.query(`UPDATE talking_slots SET gruppenarbeit = false, subject_id = $2 WHERE id = $1`, [fb, F.mathe]);
await db.query(`UPDATE talking_slots SET subject_id = $2, ort = 'Englisch-Fachbüro' WHERE id = $1`, [gaM, F.englisch]);

// Seite: Bearbeiten-Fenster
await alsAdmin(LB, 'lb', F.mathe);
lauf(`openTalkingSlotEditModal(${gaM}, 'calendar')`);
const optionen = [...el('tsedit-fachbuero').innerHTML.matchAll(/<option value="(\d+)">([^<]*)<\/option>/g)].map(m => m[2]);
pruefe('P1 Gruppenarbeit: Feld "Fachbüro (Raum)" sichtbar, Englisch gewaehlt, ohne Lernberatung',
  el('tsedit-fachbuero-feld').style.display === '' && el('tsedit-fachbuero').value === String(F.englisch)
  && JSON.stringify(optionen) === JSON.stringify(['Mathe-Fachbüro', 'Englisch-Fachbüro', 'Deutsch-Fachbüro']), [el('tsedit-fachbuero-feld').style.display, optionen]);
el('tsedit-fachbuero').value = String(F.mathe); lauf('tseditFachbueroGewaehlt()');
pruefe('P2 Standard-Ort zieht mit (Englisch-Fachbüro -> Mathe-Fachbüro)', el('tsedit-ort').value === 'Mathe-Fachbüro', el('tsedit-ort').value);
el('tsedit-fachbuero').value = String(F.deutsch); lauf('tseditFachbueroGewaehlt()');
pruefe('P2b ... und beim naechsten Wechsel wieder (Mathe-Fachbüro -> Deutsch-Fachbüro)', el('tsedit-ort').value === 'Deutsch-Fachbüro', el('tsedit-ort').value);
el('tsedit-ort').value = 'Raum 12';
el('tsedit-fachbuero').value = String(F.englisch); lauf('tseditFachbueroGewaehlt()');
el('tsedit-fachbuero').value = String(F.deutsch); lauf('tseditFachbueroGewaehlt()');
pruefe('P3 ein eigener Ort bleibt stehen', el('tsedit-ort').value === 'Raum 12');
gesendet.length = 0;
await lauf('submitTalkingSlotEdit()'); await ruhe();
const gs = gesendet.find(g => g.url.includes(`/${gaM}/reschedule`));
pruefe('P4 Speichern: subjectId geht mit, Gruppenarbeit im Deutsch-Fachbuero in Raum 12',
  gs && gs.body.subjectId === F.deutsch && (await lesen(gaM)).f === F.deutsch && (await lesen(gaM)).ort === 'Raum 12', [gs, await lesen(gaM)]);
await ruhe();
lauf(`openTalkingSlotEditModal(${fb}, 'calendar')`);
pruefe('P5 normales Fachbuero: Feld zu; Haken an -> Feld da; Haken weg -> wieder zu', (() => {
  const zu1 = el('tsedit-fachbuero-feld').style.display === 'none';
  el('tsedit-gruppe').checked = true; lauf('tseditGruppeUmschalten()');
  const auf = el('tsedit-fachbuero-feld').style.display === '';
  el('tsedit-gruppe').checked = false; lauf('tseditGruppeUmschalten()');
  return zu1 && auf && el('tsedit-fachbuero-feld').style.display === 'none';
})());
gesendet.length = 0;
await lauf('submitTalkingSlotEdit()'); await ruhe();
const gs2 = gesendet.find(g => g.url.includes(`/${fb}/reschedule`));
pruefe('P6 ohne Haken geht keine subjectId mit, das Fach bleibt', gs2 && !('subjectId' in gs2.body) && (await lesen(fb)).f === F.mathe, gs2);
lauf(`openTalkingSlotEditModal(${talkF}, 'calendar')`);
pruefe('P7 bei einem Talk gibt es weder Haken noch Fachbuero-Feld', el('tsedit-gruppe-zeile').style.display === 'none');
pruefe('P8 keine Fehlermeldung unterwegs', meldungen.length === 0, meldungen);

console.log(`\n${ok} Pruefungen ok`);
process.exit(0);
