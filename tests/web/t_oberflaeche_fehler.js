// Oberflaechen-Fehler aus der Durchsicht 2026-12-23: Bearbeiten-Fenster mit veralteten Werten, doppeltes
// Tippen legt doppelt an, Fehlschlaege sehen wie Erfolge aus, Suche springt zurueck, Einladungen im
// Kalender, "Ansicht von …". Ganze Seite, Server als Attrappe.
const { ladeSeite } = require('../lib/seite_im_test.js');
let ok = 0;
const pruefe = (n, b, e) => {
  if (!b) { console.error('FAIL: ' + n + (e !== undefined ? '\n      ' + (typeof e === 'string' ? e : JSON.stringify(e)).slice(0, 1500) : '')); process.exit(1); }
  ok++; console.log('OK  ' + n);
};
// Wie im Browser: ein nicht behandelter Fehler haelt die Seite nicht an.
process.on('unhandledRejection', () => {});
const FAECHER = [{ id: 1, key: 'mathe', name: 'Mathe', color: '#2563eb', colorBg: '#eff6ff', defaultDauer: 45 }];
const LB = { userId: 7, username: 'lb', role: 'admin', klasse: 'M3M4', superAdmin: false };
const KIND = { userId: 3, username: 'ada', role: 'student', klasse: 'M3M4', kurs: 'E' };
const HEUTE = '2026-12-23';

// antworten(methode, url, body) liefert [status, daten] oder undefined (200, [])
function baue(wer, antworten = () => undefined) {
  const seite = ladeSeite({ heute: HEUTE + 'T10:00:00' });
  const s = { seite, rufe: [], meldungen: [], fragen: [], ja: true };
  const k = seite.kontext;
  k.fetch = async (url, o = {}) => {
    const m = o.method || 'GET', body = o.body ? JSON.parse(o.body) : undefined;
    s.rufe.push([m, url, body]);
    await Promise.resolve();
    const [status, d] = antworten(m, url, body) || [200, []];
    if (status === 0) throw new TypeError('Failed to fetch');
    return { ok: status < 400, status, json: async () => d };
  };
  k.alert = t => s.meldungen.push(t);
  k.confirm = t => { s.fragen.push(t); return s.ja; };
  k.setTimeout = (f, ms) => { if (ms <= 100) Promise.resolve().then(f); return 0; };
  s.lauf = seite.lauf;
  s.lauf('me = __werte.me; subjectsMeta = __werte.f; activeSubject = "mathe";', { me: wer, f: FAECHER });
  s.geschickt = (m, teil) => s.rufe.filter(r => r[0] === m && r[1].includes(teil));
  // Knopf mit seinem onclick aus dem Markup druecken - wie oft man tippt, ohne auf die Antwort zu warten
  s.tippe = async (teil, mal) => {
    const { liesSeite } = require('../lib/quelle.js');
    const onclick = [...liesSeite().matchAll(/<button[^>]*onclick="([^"]+)"/g)].map(x => x[1]).find(x => x.includes(teil));
    const knopf = { disabled: false }; k.__knopf = knopf;
    for (let i = 0; i < mal; i++) if (!knopf.disabled) s.lauf('(function () { ' + onclick + ' }).call(__knopf)');
    await ruhe(); return knopf;
  };
  return s;
}
const ruhe = async () => { for (let i = 0; i < 5; i++) { for (let j = 0; j < 40; j++) await Promise.resolve(); await new Promise(r => setImmediate(r)); } };

(async () => {
  // ── A) Termin bearbeiten ───────────────────────────────────────────────────
  const alt = { id: 5, typ: 'talk', subjectId: 1, datum: '2027-01-11', uhrzeit: '09:00', dauer: 15, ort: 'A', halbjahr: '2627_1' };
  const neu = { ...alt, datum: '2027-01-14', uhrzeit: '10:30', ort: 'B' };
  let s = baue(LB, (m, url, body) => url.includes('/reschedule') && !body.trotzdem
    ? [409, { error: 'Zur neuen Zeit schon belegt: ben (Fachbüro).', konflikte: [{ userId: 4, username: 'ben', reason: 'Fachbüro' }] }] : undefined);
  s.lauf('talkingAdminSlots = [__werte.alt]; calData = { slots: [__werte.neu] };', { alt, neu });
  const wert = id => s.seite.element(id).value;
  s.lauf("openTalkingSlotEditModal(5, 'calendar')");
  pruefe('A1 aus dem Kalender: die Werte des Kalenders, nicht die alten aus dem Talks-Reiter',
    wert('tsedit-datum') === '2027-01-14' && wert('tsedit-uhrzeit') === '10:30' && wert('tsedit-ort') === 'B', ['tsedit-datum', 'tsedit-uhrzeit', 'tsedit-ort'].map(wert));
  s.lauf('openTalkingSlotEditModal(5)');
  pruefe('A2 aus dem Talks-Reiter: dessen Werte', wert('tsedit-datum') === '2027-01-11', wert('tsedit-datum'));
  // Die Talks-Liste liefert den Tag als Zeitpunkt (Mitternacht des Servers in Deutschland = Vortag 23 Uhr UTC)
  const mitternacht = new Date(2027, 0, 11).toISOString();
  s.lauf('talkingAdminSlots = [{ ...__werte.alt, datum: __werte.d }]; openTalkingSlotEditModal(5)', { alt, d: mitternacht });
  pruefe('A3 der Tag verrutscht nicht durch die Zeitzone', wert('tsedit-datum') === '2027-01-11', [mitternacht, wert('tsedit-datum')]);
  s.ja = false; await s.lauf('submitTalkingSlotEdit()'); await ruhe();
  pruefe('A4 jemand hat zur neuen Zeit schon etwas: Rueckfrage mit Namen; "Abbrechen" verschiebt nicht',
    s.fragen.length === 1 && /ben/.test(s.fragen[0]) && s.geschickt('POST', '/reschedule').length === 1, [s.fragen, s.rufe]);
  s.ja = true; await s.lauf('submitTalkingSlotEdit()'); await ruhe();
  const letzte = s.geschickt('POST', '/reschedule').pop();
  pruefe('A5 "Trotzdem verschieben" schickt es noch einmal, das Halbjahr rechnet der Server', letzte[2].trotzdem === true && !('halbjahr' in letzte[2]), letzte);

  // ── B) Doppelt tippen ──────────────────────────────────────────────────────
  for (const [name, knopf, url, vorher] of [
    ['Fachbüro-Termin', 'submitInputSlot', '/api/admin/talking-slots', () => { s.seite.element('islot-datum').value = '2027-01-14'; s.seite.element('islot-uhrzeit').value = '09:00'; }],
    ['Talk-Termin', 'submitTalkingSlot', '/api/admin/talking-slots', () => { s.seite.element('tslot-datum').value = '2027-01-14'; }],
    ['Deadline', 'submitDeadline', '/api/admin/deadlines', () => { s.seite.element('dl-datum').value = '2027-01-14'; s.seite.element('dl-titel').value = 'Abgabe'; }],
    ['Info', 'infoSpeichern', '/api/admin/infos', () => { s.lauf("openInfoForm('info')"); s.seite.element('info-titel').value = 'Hallo'; }]]) {
    s = baue(LB, m => m === 'POST' ? [200, { ids: [1], count: 1 }] : [500, {}]);
    vorher();
    await s.tippe(knopf, 2);
    pruefe('B ' + name + ': doppelt getippt, einmal angelegt', s.geschickt('POST', url).length === 1, [s.rufe, s.meldungen]);
  }
  s = baue(LB, (m) => m === 'POST' ? [0] : undefined);
  s.seite.element('dl-datum').value = '2027-01-14'; s.seite.element('dl-titel').value = 'Abgabe';
  const knopf = await s.tippe('submitDeadline', 1).catch(() => ({}));
  pruefe('B5 ohne Verbindung: es wird gesagt, und der Knopf geht wieder', s.meldungen.length === 1 && knopf.disabled === false, [s.meldungen, knopf]);

  // ── C) Uebersicht: Suche bleibt, Fehlschlaege sind sichtbar ────────────────
  const leute = () => [{ id: 1, username: 'ada', kurs: 'E', aktiv: true, access: [] }, { id: 2, username: 'ben', kurs: 'E', aktiv: true, access: [] }];
  let kaputt = false;
  s = baue(LB, (m, url) => url === '/api/admin/students' ? [200, leute()] : url === '/api/admin/stats' ? [500, {}]
    : kaputt && m !== 'GET' ? [500, { error: 'Serverfehler' }] : undefined);
  s.lauf("ltMeta = [{ key: 'lt_v1', abgabeKey: 'x', title: 'LT', url: '/lt.html', groups: { Pflicht: { required: 1, total: 1, emoji: '' } }, stations: [] }]; loadLzkPanel = () => {};");
  const tbl = s.seite.element('stbl'); tbl.closest = () => ({ querySelector: () => ({ innerHTML: '' }) });
  s.seite.element('search-inp').value = 'be';
  await s.lauf('loadStudents()'); await ruhe();
  pruefe('C1 die Suche gilt auch nach dem Neuladen (alle 30 s)', tbl.innerHTML.includes('ben') && !tbl.innerHTML.includes('ada'), tbl.innerHTML);
  s.lauf('toggleAdminView()');
  pruefe('C2 ... und beim Umschalten der Ansicht', tbl.innerHTML.includes('ben') && !tbl.innerHTML.includes('ada'), tbl.innerHTML);
  s.seite.element('search-inp').value = 'xyz'; s.lauf('filterTable()');
  pruefe('C3 niemand gefunden: das steht da', tbl.innerHTML.includes('Niemand gefunden'), tbl.innerHTML);
  kaputt = true;
  const btn = { className: 'access-btn locked', innerHTML: '🔒 LT', textContent: '🔒 LT' };
  s.seite.kontext.__btn = btn;
  await s.lauf("toggleAccess(1, 'lt_v1', false, __btn)"); await ruhe();
  pruefe('C4 Freischalten fehlgeschlagen: Meldung, das Schloss bleibt zu', s.meldungen.length === 1 && btn.className.includes('locked'), [s.meldungen, btn]);
  for (const [was, code] of [['Korrektur', "setKorrektur(1, 'Basis', 'bestanden', 'lt_v1', { stopPropagation() {} })"], ['Kurs', "setKurs({ stopPropagation() {} }, 1, 'G', __btn, 1)"],
    ['aktiv/passiv', 'setAktiv({ stopPropagation() {} }, 1, false)'], ['Löschen', "deleteStudent(1, 'ada')"]]) {
    s.meldungen.length = 0; await s.lauf(code); await ruhe();
    pruefe('C5 ' + was + ' fehlgeschlagen: Meldung statt Stille', s.meldungen.length === 1, s.meldungen);
  }
  kaputt = false; s.meldungen.length = 0;
  await s.lauf("toggleAccess(1, 'lt_v1', false, __btn)"); await ruhe();
  pruefe('C6 Freischalten geklappt: offen, auch in den geladenen Daten', btn.className.includes('open') && !s.meldungen.length
    && s.lauf("allStudents.find(x => x.id === 1).access.some(a => a.lerntheke === 'lt_v1' && a.gesperrt === false)"), [btn, s.meldungen]);

  // ── D) Konten ──────────────────────────────────────────────────────────────
  const kollegen = [{ id: 8, username: 'chef', superAdmin: true }, { id: 9, username: 'eva', superAdmin: false }];
  const antw = (m, url) => url === '/api/admin/peers' ? [200, kollegen]
    : m === 'DELETE' && !url.includes('trotzdem') ? [409, { error: 'hat noch Termine', termine: 3 }] : undefined;
  s = baue(LB, antw); await s.lauf('loadAdminPeers()'); await ruhe();
  let h = s.seite.element('admin-peers-list').innerHTML;
  pruefe('D1 Lernbegleitung: kein 🔑 bei Super-Admins (der Server lehnt es ab), bei anderen schon', !h.includes('openResetAdmin(8') && h.includes('openResetAdmin(9'), h);
  s = baue({ ...LB, superAdmin: true }, antw); await s.lauf('loadAdminPeers()'); await ruhe();
  h = s.seite.element('admin-peers-list').innerHTML;
  pruefe('D2 Super-Admin: 🔑 bei allen', h.includes('openResetAdmin(8') && h.includes('openResetAdmin(9'), h);
  await s.lauf("deleteAdminPeer(9, 'eva')"); await ruhe();
  pruefe('D3 Löschen mit anstehenden Terminen: zweite Rückfrage mit der Zahl, dann trotzdem', s.fragen.length === 2 && /3 anstehende Termine/.test(s.fragen[1])
    && s.geschickt('DELETE', 'trotzdem=1').length === 1, [s.fragen, s.rufe]);

  // ── E) Wunsch loeschen ─────────────────────────────────────────────────────
  s = baue(LB, m => m === 'DELETE' ? [500, { error: 'Serverfehler' }] : undefined);
  s.lauf("_wuensche = [{ id: 1, titel: 'Brüche', anzahl: 4, status: 'offen' }]");
  s.ja = false; await s.lauf('wunschLoeschen(1)'); await ruhe();
  pruefe('E1 Lernbegleitung wird gefragt, "Abbrechen" laesst ihn stehen', s.fragen.length === 1 && /Brüche/.test(s.fragen[0]) && !s.geschickt('DELETE', 'wuensche').length, [s.fragen, s.rufe]);
  s.ja = true; await s.lauf('wunschLoeschen(1)'); await ruhe();
  pruefe('E2 klappt es nicht, steht es da', s.meldungen.length === 1, s.meldungen);

  // ── F) Kalender der Schüler:innen ──────────────────────────────────────────
  const einl = (id, datum, mehr) => ({ id, kind: 'slot', typ: 'talk', subjectId: 1, datum, uhrzeit: '1' + id + ':00', dauer: 15, booked: true, session_id: id, thema: 'Thema' + id,
    presenterUsername: 'ben', presentedStatus: 'ausstehend', mineAsListener: true, myInvitationId: id, myInvitationStatus: 'eingeladen', invitees: [], ...mehr });
  s = baue(KIND);
  s.lauf('calData = { slots: __werte.s, deadlines: [], lzk: [], veranstaltungen: [] }; calYear = 2026; calMonth = 11; renderCalendar(); renderCalInvites();',
    { s: [einl(1, '2026-12-28'), einl(2, '2026-12-21'), einl(3, '2026-12-29', { ausfall: 'krank' }), einl(4, '2026-12-30', { myInvitationStatus: 'angenommen' })] });
  const chip = id => (s.seite.element('cal-grid').innerHTML.match(new RegExp('<div class="cal-ev[^>]*>(?=(?:(?!<div).)*1' + id + ':00)')) || [''])[0];
  pruefe('F1 offene Einladung ist gelb, wie die Legende sagt', /#fef9c3/.test(chip(1)) && /bitte antworten/.test(chip(1)), chip(1));
  pruefe('F2 zugesagt bleibt gefuellt in der Fachfarbe', /background:#2563eb/.test(chip(4)), chip(4));
  h = s.seite.element('cal-invites').innerHTML;
  pruefe('F3 „bitte antworten“ nur für Kommendes: nicht Vergangenes, nicht Ausgefallenes', h.includes('Thema1') && !h.includes('Thema2') && !h.includes('Thema3') && h.includes('(1)'), h);
  s.lauf("calSelected = '2026-12-21'; renderCalDetail();");
  h = s.seite.element('cal-detail').innerHTML;
  pruefe('F4 am vergangenen Tag gibt es nichts mehr anzunehmen', !h.includes('Annehmen') && h.includes('vorbei'), h);

  // ── G) Startseite: noch nicht bewertet ist nicht verpasst ──────────────────
  const mine = { presenting: [{ id: 9, thema: 'P', datum: '2026-12-10', halbjahr: '2627_1', presentedStatus: 'ausstehend' }],
    invitations: [{ id: 1, thema: 'X', presenter_username: 'ben', datum: '2026-12-10', halbjahr: '2627_1', status: 'angenommen', attendedStatus: 'ausstehend' }], trophies: { earned: 0, max: 0 } };
  h = s.lauf('buildTalkingPickerSummaryHtml(__werte.d, subjectByKey("mathe"))', { d: mine });
  pruefe('G1 vergangen und nicht bewertet: „wird noch bewertet“, nicht „Verpasst?“', !h.includes('Verpasst') && (h.match(/wird noch bewertet/g) || []).length === 2, h);
  mine.invitations[0].status = 'eingeladen';
  h = s.lauf('buildTalkingPickerSummaryHtml(__werte.d, subjectByKey("mathe"))', { d: mine });
  pruefe('G2 vergangene Einladung zählt nicht mehr als offen', !/ausstehende Einladung/.test(h), h);

  // ── H) "Ansicht von …" ─────────────────────────────────────────────────────
  const lzk = [{ typ: 'Basis', lerntheke: 'lerntheke_lt_v1', status: 'bestanden' }];
  s = baue(LB, (m, url) => url.includes('student-progress') ? [200, { progress: { lerntheke_lt_v1: '[1,2]' } }] : url.includes('/korrektur/') ? [200, { Basis: { status: 'bestanden' } }] : undefined);
  const lager = Object.assign(Object.create({ getItem(x) { return Object.prototype.hasOwnProperty.call(this, x) ? this[x] : null; }, setItem(x, v) { this[x] = String(v); }, removeItem(x) { delete this[x]; } }), { lerntheke_alt_v1: '[9]' });
  s.seite.kontext.localStorage = lager;
  const post = [], frame = s.seite.element('lerntheke-frame');
  frame.contentWindow = { localStorage: lager, postMessage: d => post.push(d) };
  s.lauf(`ltMeta = [{ key: 'lerntheke_lt_v1', abgabeKey: 'lerntheke_lt_abgabe_v1', title: 'LT', url: '/lt.html', groups: {}, stations: [] }]; showView = () => {};
    showStudentBanner = () => {}; allStudents = [{ id: 1, username: 'ada', kurs: 'E', access: [{ lerntheke: 'lerntheke_lt_v1', kurs: 'G' }], lzk: __werte.lzk, last_active_info: { key: 'lerntheke_lt_v1' } }]`, { lzk });
  await s.lauf("viewStudent(1, 'ada')"); await ruhe(); if (frame.onload) await frame.onload(); await ruhe();
  const an = post.find(d => d.type === 'RELOAD_PROGRESS') || {};
  pruefe('H1 die Lerntheke im Kurs des Kindes (G)', lager._kurs === 'G' && lager.lerntheke_lt_v1 === '[1,2]' && !lager.lerntheke_alt_v1, { ...lager });
  pruefe('H2 mit seiner Korrektur und seinen LZK, als reine Ansicht', an.ansicht && an.ansicht.korrektur.Basis.status === 'bestanden' && an.ansicht.lzk.length === 1, post);
  s.lauf("ltMeta.push({ key: 'lerntheke_zwei_v1', url: '/zwei.html', groups: {}, stations: [] }); switchLerntheke('/zwei.html')"); await ruhe(); await frame.onload(); await ruhe();
  pruefe('H2b andere Lerntheke in der Auswahl: dieselbe Person, ihr Kurs und ihre Korrektur dort', s.geschickt('GET', 'korrektur/1?lerntheke=lerntheke_zwei_v1').length === 1
    && lager._kurs === 'E' && post.length === 2 && !!post[1].ansicht && /zwei/.test(frame.src), [s.rufe.slice(-3), lager._kurs, post.length]);
  s.lauf('exitStudentView()'); if (frame.onload) await frame.onload(); await ruhe();
  pruefe('H3 beendet: vom Kind bleibt nichts im Speicher', !Object.keys(lager).some(x => x.startsWith('lerntheke_')) && !lager._kurs, { ...lager });
  s = baue(LB, () => [500, { error: 'Serverfehler' }]);
  s.lauf("ltMeta = [{ key: 'lt_v1', url: '/lt.html', groups: {}, stations: [] }]; allStudents = [{ id: 1, username: 'ada' }]");
  await s.lauf("viewStudent(1, 'ada')"); await ruhe();
  pruefe('H4 Stand nicht ladbar: Meldung', s.meldungen.length === 1, s.meldungen);
  console.log(`\n${ok} Pruefungen ok`);
})().catch(e => { console.error('Error:', e); process.exit(1); });
