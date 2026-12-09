// Flamme fuer besonders gute Fachbuero-Beitraege (Nutzerwunsch 2026-12-02) - Server und Seite (pglite):
//  - am Fachbuero hoechstens EINE Flamme (buchende Person und Teilnehmende), Talks wie bisher,
//  - Halbjahr-Uebersicht: pokaleInput getrennt von den Talk-Flammen (darauf baut das Tool), nur
//    an zaehlenden Teilnahmen; Rangliste: Bonus im Halbjahr (Flammen hoch, Erreichbares gleich),
//  - Kalender: Flammen anderer nur fuer Lernbegleitungen,
//  - Seite: 🔥 in der Wochenleiste ab dem Termintag (nicht Lernberatung, nicht fremde Termine),
//    Halbjahr-Zelle/Detail, "Meine Flammen" mit "Fachbüro-Bonus".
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
  `INSERT INTO users (username, password_hash, klasse, role, created_at, default_subject_id) VALUES ($1,'x','M3M4',$2, NOW() - INTERVAL '2 years', $3) RETURNING id`,
  [name, rolle, rolle === 'admin' ? F.mathe : null])).id;
const LB = await neu('lb', 'admin'), LB2 = await neu('lb_zwei', 'admin');
const P = {};
for (const n of ['ada', 'bo', 'cleo', 'dan']) P[n] = await neu(n);
const A = (uid = LB) => ({ userId: uid, role: 'admin', klasse: 'M3M4' });
const S = n => ({ userId: P[n], role: 'student', klasse: 'M3M4' });

const seite = ladeSeite();
const tag = n => seite.lauf(`(() => { const d = new Date(); d.setDate(d.getDate() + ${n}); return lwDateStr(d); })()`);
const GESTERN = tag(-1), MORGEN = tag(1);
const hj = seite.lauf('currentHalbjahrGuess()');
const slot = async (datum, uhr, { typ = 'input', admin = LB, fach = F.mathe } = {}) => (await eins(
  `INSERT INTO talking_slots (klasse, datum, uhrzeit, ort, halbjahr, admin_id, typ, dauer, subject_id, thema)
   VALUES ('M3M4',$1,$2,'R1',$3,$4,$5,45,$6,'') RETURNING id`, [datum, uhr, typ === 'talk' ? hj : '', admin, typ, fach])).id;
const buche = async (s, p, thema = 'X') => (await eins(`INSERT INTO talking_sessions (slot_id, presenter_id, thema) VALUES ($1,$2,$3) RETURNING id`, [s, p, thema])).id;
const einl = async (sess, uid, rolle = 'zuhoeren') => (await eins(
  `INSERT INTO talking_invitations (session_id, listener_id, status, rolle) VALUES ($1,$2,'angenommen',$3) RETURNING id`, [sess, uid, rolle])).id;
const att = (id, body, wer = A()) => srv.rufe('post', '/api/admin/talking-invitations/:id/confirm-attended', { session: wer, params: { id }, body });
const pres = (id, body, wer = A()) => srv.rufe('post', '/api/admin/talking-sessions/:id/confirm-presented', { session: wer, params: { id }, body });
const invZ = async id => eins(`SELECT attended_status AS s, pokale AS p FROM talking_invitations WHERE id=$1`, [id]);
const sessZ = async id => eins(`SELECT presented_status AS s, pokale AS p FROM talking_sessions WHERE id=$1`, [id]);

// Gestern: Fachbuero (ada bucht, bo + cleo dabei), Lernberatung (dan), Talk (cleo haelt, dan hoert)
const FB = await slot(GESTERN, '10:45'); const FBs = await buche(FB, P.ada, 'Brüche');
const boI = await einl(FBs, P.bo), cleoI = await einl(FBs, P.cleo);
const TK = await slot(GESTERN, '12:30', { typ: 'talk' }); const TKs = await buche(TK, P.cleo, 'Kreise');
const danT = await einl(TKs, P.dan);

// ── S) Server ────────────────────────────────────────────────────────────────
const lbVorher = (await srv.rufe('get', '/api/leaderboard', { session: S('bo') })).body;
let r = await att(boI, { status: 'erledigt', pokale: 3 });
pruefe('S1 Fachbuero-Teilnahme: hoechstens eine Flamme', r.code === 200 && JSON.stringify(await invZ(boI)) === JSON.stringify({ s: 'erledigt', p: 1 }), await invZ(boI));
r = await pres(FBs, { status: 'erledigt', pokale: 4 });
pruefe('S2 buchende Person am Fachbuero: auch hoechstens eine', r.code === 200 && (await sessZ(FBs)).p === 1, await sessZ(FBs));
await att(danT, { status: 'erledigt', pokale: 2 }); await pres(TKs, { status: 'erledigt', pokale: 4 });
pruefe('S3 Talks wie bisher (Zuhoeren 2, Vortrag 4)', (await invZ(danT)).p === 2 && (await sessZ(TKs)).p === 4);
await att(cleoI, { status: 'nicht_erledigt', pokale: 1 });
pruefe('S4 "hat gefehlt" traegt nie eine Flamme', JSON.stringify(await invZ(cleoI)) === JSON.stringify({ s: 'nicht_erledigt', p: 0 }));

const hjVon = async name => {
  const u = (await srv.rufe('get', '/api/admin/halbjahr-uebersicht', { session: A() })).body.students.find(s => s.username === name);
  return ((u.byHalbjahr[hj] || {}).bySubject || {}).mathe || {};
};
let bo = await hjVon('bo'), ada = await hjVon('ada'), cleo = await hjVon('cleo'), dan = await hjVon('dan');
pruefe('S5 Halbjahr-Uebersicht: bo und ada je 🔥1 am Fachbuero, cleo (gefehlt) keine',
  bo.pokaleInput === 1 && bo.inputParticipated === 1 && ada.pokaleInput === 1 && cleo.pokaleInput === 0 && cleo.inputMissed === 1
  && bo.inputDetails[0].pokale === 1 && cleo.inputDetails[0].pokale === 0, [bo, cleo.inputDetails]);
pruefe('S6 ... die Talk-Flammen bleiben getrennt (das Tool zaehlt nur sie)', bo.pokaleListened === 0 && bo.pokalePresented === 0
  && dan.pokaleListened === 2 && dan.pokaleInput === 0 && cleo.pokalePresented === 4, [bo, dan, cleo].map(x => [x.pokalePresented, x.pokaleListened, x.pokaleInput]));
// Bevorstehend (per Schnittstelle schon bewertet): zaehlt nicht
const FBm = await slot(MORGEN, '10:45'); const FBms = await buche(FBm, P.dan, 'Morgen');
await pres(FBms, { status: 'erledigt', pokale: 1 });
pruefe('S7 bevorstehendes Fachbuero: keine Flamme in der Uebersicht', (await hjVon('dan')).pokaleInput === 0 && (await hjVon('dan')).inputUpcoming === 1);

const lb = (await srv.rufe('get', '/api/leaderboard', { session: S('bo') })).body;
const zeileBo = b => b.rows.find(x => x.ich === true);   // bos eigene Zeile (ohne Namen, seit 2026-12-09)
pruefe('S8 Rangliste: bos Flamme zaehlt als Bonus (Flammen +1, Erreichbares gleich)',
  zeileBo(lb).pokale === zeileBo(lbVorher).pokale + 1 && zeileBo(lb).ownMax === zeileBo(lbVorher).ownMax
  && lb.ich.teile.fabue.earned === 1 && lb.ich.teile.fabue.max === 0, [zeileBo(lbVorher), zeileBo(lb), lb.ich.teile]);
// Ein Fachbuero aus einem anderen Halbjahr und ein ausgefallenes zaehlen nicht.
const alt = await slot('2021-03-10', '10:45'); const altS = await buche(alt, P.bo, 'Alt');
await pres(altS, { status: 'erledigt', pokale: 1 });
const aus = await slot(GESTERN, '08:45'); const ausS = await buche(aus, P.bo, 'Aus');
await pres(ausS, { status: 'erledigt', pokale: 1 });
await db.query(`UPDATE talking_slots SET ausfall='krank' WHERE id=$1`, [aus]);
pruefe('S9 ... nur im Halbjahr und nicht ausgefallen', (await srv.rufe('get', '/api/leaderboard', { session: S('bo') })).body.ich.teile.fabue.earned === 1);
const mine = (await srv.rufe('get', '/api/talking-sessions/mine', { session: S('bo'), query: { subject: 'mathe' } })).body;
pruefe('S10 "Meine Fachbüros": die Flamme steht an der Teilnahme', mine.fabue.some(f => f.thema === 'Brüche' && f.pokale === 1), mine.fabue);
const kalA = (await srv.rufe('get', '/api/calendar', { session: A() })).body.slots.find(s => s.id === FB);
const kalS = (await srv.rufe('get', '/api/calendar', { session: S('dan') })).body.slots.find(s => s.id === FB);
pruefe('S11 Kalender: Lernbegleitung sieht die Flammen, Schueler:innen nicht', kalA.pokale === 1 && kalA.invitees.find(i => i.username === 'bo').pokale === 1
  && !('pokale' in kalS) && kalS.invitees.every(i => !('pokale' in i)), [kalA.pokale, kalS]);

// ── P) Seite: Wochenleiste der Lernbegleitung ────────────────────────────────
let wer = { userId: LB, username: 'lb', role: 'admin', klasse: 'M3M4', superAdmin: false, defaultSubjectId: F.mathe };
let offen = 0;
const serverFetch = srv.fetchFuer(() => ({ userId: wer.userId, role: wer.role, klasse: wer.klasse }));
seite.kontext.fetch = async (...a) => { offen++; try { return await serverFetch(...a); } finally { offen--; } };
const meldungen = [];
seite.kontext.alert = t2 => meldungen.push(String(t2));
const ruhe = async () => { do { await new Promise(r2 => setTimeout(r2, 5)); } while (offen > 0); await new Promise(r2 => setTimeout(r2, 5)); };
const lauf = (code, werte) => seite.lauf(code, werte);
await lauf(`me = __werte.me; activeSubject = 'mathe'; subjectsMeta = []; loadSubjectsMeta()`, { me: wer }); await ruhe();
const leiste = async id => {
  await lauf('loadCalendar()'); await ruhe();
  lauf(`document.getElementById('cal-adminweek').innerHTML = '<div id="aw-actionbar"></div>'; _awPicked = ${id}; awRenderBar();`);
  return seite.element('aw-actionbar').innerHTML;
};
const pille = (h, name) => (h.match(new RegExp(`<span class="pill[^"]*" style="font-size:11px;">(?:<strong>|<button[^>]*>)?${name}(?:</strong>|</button>)?[\\s\\S]*?</span>(?=<span class="pill|\\s*</div>)`)) || [''])[0];
await att(boI, { status: 'ausstehend', pokale: 0 });              // zurueck auf "teilgenommen"
await pres(FBs, { status: 'ausstehend', pokale: 0 });
let b = await leiste(FB);
pruefe('P1 Fachbuero von gestern: 🔥-Knopf bei ada (bucht) und bo, nicht bei cleo (gefehlt)',
  pille(b, 'ada').includes(`onclick="awFlamme('presented', ${FBs}, true)" aria-pressed="false"`)
  && pille(b, 'bo').includes(`onclick="awFlamme('attended', ${boI}, true)" aria-pressed="false"`)
  && !pille(b, 'cleo').includes('awFlamme') && b.includes('🔥 für einen besonders guten Beitrag · Wer eingetragen ist'), b);
await lauf(`awFlamme('attended', ${boI}, true)`); await ruhe();
b = await leiste(FB);
pruefe('P2 angetippt: bo hat die Flamme (gespeichert), Knopf gedrueckt, 🔥 am Namen',
  JSON.stringify(await invZ(boI)) === JSON.stringify({ s: 'erledigt', p: 1 })
  && pille(b, 'bo').includes(' 🔥 <button') && pille(b, 'bo').includes(`onclick="awFlamme('attended', ${boI}, false)" aria-pressed="true"`)
  && pille(b, 'bo').includes('title="Flamme zurücknehmen"'), pille(b, 'bo'));
await lauf(`awFlamme('presented', ${FBs}, true)`); await ruhe();
pruefe('P3 auch die buchende Person', JSON.stringify(await sessZ(FBs)) === JSON.stringify({ s: 'erledigt', p: 1 }));
await lauf(`awFlamme('attended', ${boI}, false)`); await ruhe();
pruefe('P4 nochmal tippen nimmt sie zurueck (wieder einfach teilgenommen)', JSON.stringify(await invZ(boI)) === JSON.stringify({ s: 'ausstehend', p: 0 }));
await lauf(`awFlamme('attended', ${boI}, true)`); await ruhe();
await lauf(`awAnwesenheit(${boI}, 'nicht_erledigt')`); await ruhe();
pruefe('P5 ✗ (hat gefehlt) nimmt die Flamme mit weg', JSON.stringify(await invZ(boI)) === JSON.stringify({ s: 'nicht_erledigt', p: 0 }));
await lauf(`awAnwesenheit(${boI}, 'ausstehend')`); await ruhe();
b = await leiste(FBm);
pruefe('P6 Fachbuero von morgen: noch kein 🔥-Knopf', !b.includes('awFlamme'), b);
const LBR = await slot(GESTERN, '13:15', { fach: F.lernberatung }); const LBRs = await buche(LBR, P.dan, 'Beratung');
b = await leiste(LBR);
pruefe('P7 Lernberatung: kein 🔥-Knopf', !b.includes('awFlamme') && !b.includes('besonders guten Beitrag'), b);
b = await leiste(TK);
pruefe('P8 Talk: kein 🔥-Knopf (Talks bewertet der Talks-Reiter)', !b.includes('awFlamme'), b);
const FREMD = await slot(GESTERN, '14:00', { admin: LB2 }); const FREMDs = await buche(FREMD, P.dan, 'Fremd');
b = await leiste(FREMD);
pruefe('P9 Termin einer anderen Lernbegleitung: kein 🔥-Knopf', !b.includes('awFlamme'), b);

// ── H) Halbjahr-Uebersicht und Startseite ────────────────────────────────────
await lauf(`me = __werte.me; loadHalbjahr()`, { me: wer }); await ruhe();
const tab = seite.element('hj-content').innerHTML.split('>Englisch<')[0];
const zeileAda = (tab.match(new RegExp(`<tr[^>]*openHjDetail\\(${P.ada},'mathe'\\)[^>]*>([\\s\\S]*?)</tr>`)) || ['', ''])[1];
pruefe('H1 Halbjahr-Tabelle: ada "📘 1 🔥1"', /📘 1 🔥1/.test(zeileAda.replace(/<[^>]+>/g, '')), zeileAda);
lauf(`openHjDetail(${P.ada}, 'mathe')`);
const det = seite.element('hjd-content').innerHTML;
pruefe('H2 Detail: 🔥 an der Fachbuero-Teilnahme', /📘 <strong>Brüche<\/strong> <span[^>]*>[^<]*<\/span> 🔥/.test(det), det.slice(det.indexOf('Brüche') - 80, det.indexOf('Brüche') + 200));
const mf = lauf(`meineFlammen({ pokale: 5, ownMax: 10, teile: { lerntheken: {}, lzk: {}, talks: {}, fabue: { earned: 2, max: 0 } } }, { earned: 0, max: 0, teile: [] }, [])`);
const mf0 = lauf(`meineFlammen({ pokale: 5, ownMax: 10, teile: { lerntheken: {}, lzk: {}, talks: {}, fabue: { earned: 0, max: 0 } } }, { earned: 0, max: 0, teile: [] }, [])`);
pruefe('H3 "Meine Flammen": Zeile "Fachbüro-Bonus" nur, wenn es welche gibt', JSON.stringify(mf.teile.at(-1)) === JSON.stringify(['📘', 'Fachbüro-Bonus', 2, 0, true])
  && !mf0.teile.some(t2 => t2[1] === 'Fachbüro-Bonus'), mf.teile);
wer = { userId: P.ada, username: 'ada', role: 'student', klasse: 'M3M4' };
lauf(`me = __werte.me; ltMeta = []; subjectsMeta = [];`, { me: wer });
await lauf('loadPickerData()'); await ruhe();
const start = seite.element('home-trophy-summary').innerHTML;
pruefe('H4 Startseite ada: "Fachbüro-Bonus +1 🔥" ohne Balken, im Halbjahr mitgezaehlt',
  /📘 Fachbüro-Bonus<\/span>\s*<span[^>]*><strong[^>]*>\+1<\/strong> 🔥/.test(start) && !/Fachbüro-Bonus[\s\S]{0,200}lb-mini-bar/.test(start),
  start.slice(start.indexOf('Meine Flammen'), start.indexOf('Meine Flammen') + 2500));
pruefe('H5 ... und an "Meine Mathe-Fachbüros" steht die Flamme', /Brüche · [^<]*🔥<\/span>/.test(start), start.slice(start.indexOf('Fachbüros'), start.indexOf('Fachbüros') + 400));
pruefe('H6 keine Fehlermeldung unterwegs', meldungen.length === 0, meldungen);

console.log(`\n${ok} Pruefungen ok`);
process.exit(0);
