// Lerntheken-Übersicht der Lernbegleitung seit 2026-12-24: eine Zeile je Person mit Filtern, Korrektur mit
// einem Tipp (und ↩ Rückgängig), Fenster je Person, Lerntheke für mehrere freischalten.
// Ganze Seite, Server als Attrappe, die sich Änderungen merkt.
const { ladeSeite } = require('../lib/seite_im_test.js');
let ok = 0;
const pruefe = (n, b, e) => {
  if (!b) { console.error('FAIL: ' + n + (e !== undefined ? '\n      ' + (typeof e === 'string' ? e : JSON.stringify(e)).slice(0, 1800) : '')); process.exit(1); }
  ok++; console.log('OK  ' + n);
};
process.on('unhandledRejection', e => { console.error('FAIL: unbehandelt ' + (e && e.stack)); process.exit(1); });
const ruhe = async () => { for (let i = 0; i < 5; i++) { for (let j = 0; j < 40; j++) await Promise.resolve(); await new Promise(r => setImmediate(r)); } };

const lt = (n, titel, gruppen) => { let id = 0; const groups = {}, stations = [];
  for (const [g, req, anzahl] of gruppen) { groups[g] = { required: req, total: anzahl, emoji: g[0] }; for (let i = 0; i < anzahl; i++) stations.push({ id: id++, group: g, mandatory: g === 'Pflicht' }); }
  return { key: `lerntheke_${n}_v1`, abgabeKey: `lerntheke_${n}_abgabe_v1`, title: 'Baustein ' + titel, url: `/${n}.html`, groups, stations }; };
const META = [lt('kreise', 'Kreise', [['Pflicht', 2, 2], ['Basis', 2, 3], ['Aufbau', 2, 2], ['Abflug', 1, 1]]),   // Pflicht 0-1, Basis 2-4, Aufbau 5-6, Abflug 7
  lt('lf', 'Lineare Funktionen', [['Pflicht', 2, 2], ['Basis', 2, 2], ['Aufbau', 1, 1]]),
  lt('wz', 'Zufall', [['Pflicht', 1, 1], ['Basis', 1, 1]])];
const [K, L, Z] = META.map(m => m.key), AK = META[0].abgabeKey;
const vor = tage => { const d = new Date('2027-01-08T10:00:00'); d.setDate(d.getDate() - tage); return d.toISOString(); };
const person = (id, username, mehr = {}) => ({ id, username, kurs: 'E', aktiv: true, access: [], korrektur: null, lzk: null, all_progress: {}, last_active_info: null, ...mehr });
const bestand = () => [
  person(1, 'ada', { all_progress: { [K]: '[0,1,2,3]', [AK]: '{"Basis":true}', [L]: '[0]' }, last_active_info: { key: L, updated_at: vor(0) },     // Abgabe in Kreise, arbeitet an LF
    access: [{ lerntheke: K, gesperrt: false, kurs: null }, { lerntheke: L, gesperrt: false, kurs: null }] }),
  person(2, 'ben', { all_progress: { [K]: '[0,1,2,3,5]', [AK]: '{"Basis":true,"Aufbau":true}' }, last_active_info: { key: K, updated_at: vor(1) }, kurs: 'G',
    access: [{ lerntheke: K, gesperrt: false, kurs: null }] }),
  person(3, 'cem', { all_progress: { [K]: '[0,1,2]' }, last_active_info: { key: K, updated_at: vor(9) }, access: [{ lerntheke: K, gesperrt: false, kurs: 'G' }],
    lzk: [{ id: 5, typ: 'Basis', lerntheke: K, datum: '2027-01-15', status: 'ausstehend', pokale: 0, anfrage: null }, { id: 6, typ: 'Aufbau', lerntheke: null, thema: 'frei', datum: '2027-01-20', status: 'ausstehend' }] }),
  person(4, 'dana', {}),
  person(5, 'passiv', { aktiv: false, all_progress: { [K]: '[0]', [AK]: '{"Basis":true}' }, last_active_info: { key: K, updated_at: vor(0) } }),
  person(6, 'eva', { all_progress: { [K]: '[0,1,2,3]', [AK]: '{"Basis":true}' }, last_active_info: { key: K, updated_at: vor(2) }, korrektur: [{ gruppe: 'Basis', status: 'bestanden', lerntheke: '' }, { gruppe: 'Basis', status: 'nicht_bestanden', lerntheke: K }] }),
];

function baue() {
  const seite = ladeSeite({ heute: '2027-01-08T10:00:00' });
  const s = { seite, rufe: [], meldungen: [], fragen: [], hinweise: [], ja: true, kaputt: false, leute: bestand() };
  const k = seite.kontext, kopie = x => JSON.parse(JSON.stringify(x));
  k.fetch = async (url, o = {}) => {
    const m = o.method || 'GET', body = o.body ? JSON.parse(o.body) : undefined;
    s.rufe.push([m, url, body]); await Promise.resolve();
    const gib = (status, d) => ({ ok: status < 400, status, json: async () => kopie(d) });
    if (m !== 'GET' && s.kaputt) return gib(500, { error: 'Serverfehler' });
    if (url === '/api/lerntheken-meta') return gib(200, META);
    if (url === '/api/admin/students') return gib(200, s.leute);
    const p = body && s.leute.find(x => x.id === body.userId);
    const frei = (x, key, neu) => { const a = x.access.find(y => y.lerntheke === key); if (a) Object.assign(a, neu); else x.access.push({ lerntheke: key, gesperrt: true, kurs: null, ...neu }); };
    if (url === '/api/admin/korrektur') p.korrektur = (p.korrektur || []).filter(z => !(z.gruppe === body.gruppe && z.lerntheke === body.lerntheke)).concat({ gruppe: body.gruppe, status: body.status, lerntheke: body.lerntheke });
    if (url === '/api/admin/access') frei(p, body.lerntheke, { gesperrt: body.gesperrt });
    if (url === '/api/admin/set-kurs') { if (body.lerntheke) frei(p, body.lerntheke, { kurs: body.kurs }); else p.kurs = body.kurs; }
    if (url === '/api/admin/access/mehrere') { for (const id of body.freischalten) frei(s.leute.find(x => x.id === id), body.lerntheke, { gesperrt: false }); for (const id of body.sperren) frei(s.leute.find(x => x.id === id), body.lerntheke, { gesperrt: true }); }
    return gib(200, { ok: true });
  };
  k.alert = t => s.meldungen.push(t); k.confirm = t => { s.fragen.push(t); return s.ja; };
  s.lauf = seite.lauf; s.el = id => seite.element(id); s.text = id => String(seite.element(id).innerHTML);
  k.__hinweis = (text, knopf, aktion) => { s.hinweise.push({ text, knopf, aktion }); };
  s.lauf('me = { userId: 7, username: "lb", role: "admin", klasse: "M3M4" }; hinweisMitKnopf = __hinweis; ltMeta = [];');
  s.el('ue-lt').options = [];
  s.zeilen = () => [...s.text('stbl').matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map(z => z[1]);
  s.namen = () => s.zeilen().map(z => (z.match(/<span>([^<]*)<\/span>/) || [])[1]);
  s.zelle = (name, i) => (s.zeilen().find(z => z.includes('>' + name + '<')) || '').split('<td').slice(1)[i] || '';
  s.geschickt = teil => s.rufe.filter(r => r[0] !== 'GET' && r[1].endsWith(teil));
  // Ein Knopf aus dem gerade gezeichneten HTML, über sein onclick
  s.drueck = async (html, teil) => {
    const x = [...html.matchAll(/onclick="([^"]+)"/g)].map(y => y[1].replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')).find(y => y.includes(teil));
    if (!x) throw new Error('Knopf fehlt: ' + teil + ' in ' + html.slice(0, 600));
    s.lauf(x); await ruhe();
  };
  return s;
}
const NAME = 0, LT = 1, PFLICHT = 2, BASIS = 3, AUFBAU = 4, LZK = 6, WANN = 7;

(async () => {
  let s = baue(); await s.lauf('loadStudents()'); await ruhe();
  // ── A) Die Liste ───────────────────────────────────────────────────────────
  pruefe('A1 eine Zeile je Person, Passive fehlen', s.namen().join() === 'ada,ben,cem,dana,eva', s.namen());
  pruefe('A2 woran sie gerade arbeitet; eine wartende Abgabe woanders steht klein dabei', /Lineare Funktionen/.test(s.zelle('ada', LT)) && /auch 📋 Kreise/.test(s.zelle('ada', LT)), s.zelle('ada', LT));
  pruefe('A3 im G-Kurs entfällt Aufbau (global oder nur in dieser Lerntheke) - auch eine alte Abgabe dort', /–/.test(s.zelle('ben', AUFBAU)) && !/setKorrektur/.test(s.zelle('ben', AUFBAU)) && /–/.test(s.zelle('cem', AUFBAU))
    && />G</.test(s.zelle('ben', NAME)) && />G</.test(s.zelle('cem', NAME)) && !/>G</.test(s.zelle('ada', NAME)), [s.zelle('ben', AUFBAU), s.zelle('cem', AUFBAU)]);
  pruefe('A4 Stand: fertig ✓, unterwegs 1/2, Abgabe mit ✓ und ✗', /ue-ok/.test(s.zelle('cem', PFLICHT)) && /1\/2/.test(s.zelle('cem', BASIS)) && (s.zelle('ben', BASIS).match(/setKorrektur/g) || []).length === 2, [s.zelle('cem', BASIS), s.zelle('ben', BASIS)]);
  pruefe('A5 nicht bestanden: überarbeiten; die Zeile der Lerntheke geht der alten ohne Lerntheke vor', /überarbeiten/.test(s.zelle('eva', BASIS)), s.zelle('eva', BASIS));
  pruefe('A6 LZK mit Datum, freie LZK gehören nicht hierher', /Basis 15\.01\./.test(s.zelle('cem', LZK)) && !/20\.01/.test(s.zelle('cem', LZK)), s.zelle('cem', LZK));
  pruefe('A7 zuletzt aktiv in Tagen', /heute/.test(s.zelle('ada', WANN)) && /gestern/.test(s.zelle('ben', WANN)) && /vor 9 Tagen/.test(s.zelle('cem', WANN)) && /noch nie/.test(s.zelle('dana', WANN)), s.zelle('cem', WANN));
  pruefe('A8 in jeder Zeile gleich viele Spalten wie im Kopf', s.zeilen().every(z => z.split('<td').length === s.text('ue-kopf').split('<th').length), [s.zeilen().map(z => z.split('<td').length), s.text('ue-kopf').split('<th').length]);
  s.leute[3].username = `x"><img src=y>'`; await s.lauf('loadStudents()'); await ruhe();
  pruefe('A9 Namen werden nie zu Markup', !s.text('stbl').includes('<img'), s.text('stbl'));

  // ── B) Filter ──────────────────────────────────────────────────────────────
  s = baue(); await s.lauf('loadStudents()'); await ruhe();
  const zahl = art => String(s.el('ue-n-' + art).textContent);
  pruefe('B1 Zahlen an den Filtern', ['alle', 'pruefen', 'lzk', 'lange'].map(zahl).join() === '5,2,1,2', ['alle', 'pruefen', 'lzk', 'lange'].map(zahl));
  s.lauf("ueFilterSetzen({ art: 'pruefen' })");
  pruefe('B2 Zu prüfen: ada mit Kreise, obwohl sie längst an der nächsten arbeitet', s.namen().join() === 'ada,ben' && /Kreise/.test(s.zelle('ada', LT)) && /setKorrektur/.test(s.zelle('ada', BASIS)), s.zelle('ada', LT));
  s.lauf("ueFilterSetzen({ art: 'lange' })"); pruefe('B3 Länger nicht aktiv: über 7 Tage oder noch nie', s.namen().join() === 'cem,dana', s.namen());
  s.lauf(`ueFilterSetzen({ art: 'alle', lt: '${L}' })`); pruefe('B4 nach Lerntheke', s.namen().join() === 'ada' && zahl('pruefen') === '0', [s.namen(), zahl('pruefen')]);
  s.lauf(`ueFilterSetzen({ lt: '${Z}' })`); pruefe('B5 leer: es steht da, warum', /Gerade arbeitet niemand an „Zufall“/.test(s.text('stbl')), s.text('stbl'));
  s.lauf("ueFilterSetzen({ art: 'pruefen', lt: '' })"); s.el('search-inp').value = 'BE'; await s.lauf('loadStudents()'); await ruhe();
  pruefe('B6 Suche und Filter gelten auch nach dem Neuladen (alle 30 s)', s.namen().join() === 'ben', s.namen());

  // ── C) Korrektur ───────────────────────────────────────────────────────────
  s = baue(); await s.lauf('loadStudents()'); await ruhe(); s.lauf("ueFilterSetzen({ art: 'pruefen' })");
  const knopf = s.zelle('ada', BASIS);
  s.lauf(`setKorrektur(1, 'Basis', 'bestanden', '${K}'); setKorrektur(1, 'Basis', 'bestanden', '${K}')`); await ruhe();
  pruefe('C1 doppelt getippt: einmal geschickt, für die richtige Lerntheke', s.geschickt('/korrektur').length === 1 && s.geschickt('/korrektur')[0][2].lerntheke === K && /setKorrektur/.test(knopf), s.geschickt('/korrektur'));
  pruefe('C2 die Zeile bleibt stehen (sonst träfe ein zweiter Tipp die nächste Person), die Zahl sinkt', s.namen().join() === 'ada,ben' && /ue-ok/.test(s.zelle('ada', BASIS)) && !/setKorrektur/.test(s.zelle('ada', BASIS)) && String(s.el('ue-n-pruefen').textContent) === '1', [s.namen(), s.zelle('ada', BASIS)]);
  await s.lauf('loadStudents()'); await ruhe();
  pruefe('C3 auch nach dem Neuladen', s.namen().join() === 'ada,ben', s.namen());
  const h = s.hinweise[0] || {};
  pruefe('C4 Hinweis mit ↩ Rückgängig', s.hinweise.length === 1 && /ada · Basis: ✓ bestanden/.test(h.text) && /Rückgängig/.test(h.knopf), s.hinweise);
  h.aktion(); await ruhe();
  pruefe('C5 Rückgängig: wieder zu prüfen, kein neuer Hinweis', s.leute[0].korrektur[0].status === 'ausstehend' && /setKorrektur/.test(s.zelle('ada', BASIS)) && s.hinweise.length === 1, [s.leute[0].korrektur, s.hinweise.length]);
  await s.lauf(`setKorrektur(2, 'Basis', 'nicht_bestanden', '${K}')`); await ruhe(); s.lauf("ueFilterSetzen({ art: 'pruefen' })");
  pruefe('C6 Filter neu gewählt: Geprüftes ist weg', s.namen().join() === 'ada', s.namen());
  s.kaputt = true; await s.lauf(`setKorrektur(1, 'Basis', 'bestanden', '${K}')`); await ruhe();
  pruefe('C7 nicht gespeichert: Meldung, die Abgabe wartet weiter', s.meldungen.length === 1 && /setKorrektur/.test(s.zelle('ada', BASIS)) && s.hinweise.length === 2, [s.meldungen, s.hinweise.length]);

  // Ein alter Stand, der erst nach der Korrektur eintrifft, darf sie nicht überschreiben
  s = baue(); await s.lauf('loadStudents()'); await ruhe();
  const echt = s.seite.kontext.fetch, alterStand = JSON.stringify(s.leute); let losLassen; let erste = true;
  s.seite.kontext.fetch = async (url, o) => { if (url === '/api/admin/students' && erste) { erste = false; await new Promise(r => { losLassen = r; }); return { ok: true, json: async () => JSON.parse(alterStand) }; } return echt(url, o); };
  s.lauf('loadStudents()'); await ruhe(); await s.lauf(`setKorrektur(2, 'Basis', 'bestanden', '${K}')`); await ruhe(); losLassen(); await ruhe();
  pruefe('C8 eine verspätete Antwort nimmt die Korrektur nicht zurück', /ue-ok/.test(s.zelle('ben', BASIS)), s.zelle('ben', BASIS));

  // ── D) Fenster einer Person ────────────────────────────────────────────────
  s = baue(); await s.lauf('loadStudents()'); await ruhe();
  const inhalt = () => s.text('ltp-inhalt'), karte = titel => inhalt().split('<div class="ltp-karte').slice(1).find(x => x.includes('</span> ' + titel)) || '';
  await s.drueck(s.zelle('ada', NAME), 'ltPersonOeffnen');
  pruefe('D1 zuerst, woran sie arbeitet; aufgeklappt auch, wo etwas wartet', inhalt().indexOf('Lineare Funktionen') < inhalt().indexOf('Kreise') && /ltp-gruppe/.test(karte('Kreise')) && !/ltp-gruppe/.test(karte('Zufall')), inhalt());
  pruefe('D2 gesperrt: Schalter aus, kein Kurs, kein Ansehen', /aria-checked="false"/.test(karte('Zufall')) && !/ltKursSetzen|viewStudent/.test(karte('Zufall')) && /aria-checked="true"/.test(karte('Kreise')), karte('Zufall'));
  await s.drueck(karte('Zufall'), 'toggleAccess');
  pruefe('D3 Schalter: freigeschaltet, Fenster und Daten zeigen es', s.geschickt('/access')[0][2].gesperrt === false && /aria-checked="true"/.test(karte('Zufall')), karte('Zufall'));
  await s.drueck(karte('Kreise'), "'bestanden'");
  pruefe('D4 Korrektur auch hier; danach „ändern“ mit „offen“', /✓ bestanden/.test(karte('Kreise')) && s.leute[0].korrektur[0].lerntheke === K, karte('Kreise'));
  await s.drueck(karte('Kreise'), 'ltPersonAendern'); await s.drueck(karte('Kreise'), "'ausstehend'");
  pruefe('D5 zurück auf offen', s.leute[0].korrektur[0].status === 'ausstehend' && /abgegeben/.test(karte('Kreise')), karte('Kreise'));
  await s.drueck(karte('Kreise'), "'G'");
  pruefe('D6 Kurs nur in dieser Lerntheke: Aufbau entfällt dort, sonst nichts', s.leute[0].access[0].kurs === 'G' && s.leute[0].kurs === 'E' && !/Aufbau/.test(karte('Kreise')) && /Aufbau/.test(karte('Lineare Funktionen')), karte('Kreise'));
  await s.drueck(s.text('ltp-kopf'), "'G'");
  pruefe('D7 Mathe-Kurs', s.leute[0].kurs === 'G' && !('lerntheke' in s.geschickt('/set-kurs').pop()[2]) && !/Aufbau/.test(karte('Lineare Funktionen')), s.geschickt('/set-kurs'));
  const n = s.geschickt('/set-kurs').length; await s.drueck(s.text('ltp-kopf'), "'G'");
  pruefe('D8 der gewählte Kurs nochmal: nichts passiert', s.geschickt('/set-kurs').length === n);
  s.kaputt = true; await s.drueck(karte('Zufall'), 'toggleAccess');
  pruefe('D9 fehlgeschlagen: Meldung, der Schalter bleibt', s.meldungen.length === 1 && /aria-checked="true"/.test(karte('Zufall')), s.meldungen);
  s = baue(); await s.lauf('loadStudents()'); await ruhe(); await s.drueck(s.zelle('ben', NAME), 'ltPersonOeffnen');
  pruefe('D10 im G-Kurs bleibt Aufbau sichtbar, wo schon etwas steht', /Aufbau/.test(karte('Kreise')), karte('Kreise'));
  await s.drueck(s.zelle('cem', NAME), 'ltPersonOeffnen');
  pruefe('D11 LZK mit Termin: ändern öffnet genau diese, ohne LZK: anlegen', /LZK 15\.01\./.test(karte('Kreise')) && /✎ ändern/.test(karte('Kreise')), karte('Kreise'));
  await s.drueck(karte('Kreise'), 'openLzkModal'); pruefe('D11b', s.el('lzk-modal-datum').value === '2027-01-15' && s.lauf('_lzkModal.id') === 5, s.el('lzk-modal-datum').value);

  // ── E) Für mehrere freischalten ────────────────────────────────────────────
  s = baue(); await s.lauf('loadStudents()'); await ruhe(); s.lauf('openFreischalten()');
  const ids = () => [...s.text('frei-personen').matchAll(/<input[^>]*( checked)?[^>]*freiHaken\((\d+)/g)].map(x => x[2] + (x[0].includes(' checked') ? '+' : '-')).join();
  pruefe('E1 Haken = freigeschaltet, ohne Passive; ohne Änderung nichts zu speichern', ids() === '1+,2+,3+,4-,6-' && s.el('frei-ok').disabled === true, [ids(), s.el('frei-ok').textContent]);
  s.lauf('freiAlle(true); freiHaken(2, false)');
  pruefe('E2 der Knopf sagt, was passiert - auch das Sperren', s.el('frei-ok').textContent === '2 freischalten · 1 sperren' && s.el('frei-ok').disabled === false, s.el('frei-ok').textContent);
  s.ja = false; s.seite.kontext.__wahl = { value: L }; await s.lauf('freiLtWechsel(__wahl)'); await ruhe();
  pruefe('E3 andere Lerntheke mit offenen Änderungen: Rückfrage; „Abbrechen“ behält sie', s.fragen.length === 1 && s.seite.kontext.__wahl.value === K && s.el('frei-ok').textContent === '2 freischalten · 1 sperren', [s.fragen, s.seite.kontext.__wahl]);
  await s.lauf('freiSpeichern()'); await ruhe();
  const b = (s.geschickt('/mehrere')[0] || [])[2];
  pruefe('E4 nur die Änderungen, alle in einer Anfrage', s.geschickt('/mehrere').length === 1 && b.lerntheke === K && b.freischalten.join() === '4,6' && b.sperren.join() === '2' && s.geschickt('/access').length === 0, b);
  s.lauf('openFreischalten()'); pruefe('E5 danach ist es der neue Stand', ids() === '1+,2-,3+,4+,6+', ids());
  s.kaputt = true; s.lauf('freiAlle(false)'); await s.lauf('freiSpeichern()'); await ruhe();
  pruefe('E6 fehlgeschlagen: Meldung, die Haken bleiben', s.meldungen.length === 2 && ids() === '1-,2-,3-,4-,6-' && s.lauf(`ltFrei(allStudents[0], '${K}')`) === true, [s.meldungen, ids()]);

  // ── F) Baustein-Übersicht ──────────────────────────────────────────────────
  s.lauf('toggleAdminView()');
  pruefe('F1 alle Lerntheken nebeneinander, Filter weg, Weg zurück da', s.namen().length === 5 && s.el('ue-filter').hidden === true && s.el('ue-zurueck').hidden === false && /Au:/.test(s.text('stbl')), s.namen());
  s.lauf('toggleAdminView()'); pruefe('F2 und zurück', s.el('ue-filter').hidden === false && s.el('ue-zurueck').hidden === true);
  console.log(`\n${ok} Pruefungen ok`);
})().catch(e => { console.error('Error:', e); process.exit(1); });
