// Lernstand aus den Lerntheken (public/js/lernstand.js, 2026-12-23): er landet nie beim falschen Kind,
// geht nicht still verloren und wird nachgereicht. Ganze Seite mit nachgebautem Speicher und Server;
// gespeichert wird wie im Browser ueber die Nachricht SAVE_PROGRESS aus dem iframe.
const { ladeSeite } = require('../lib/seite_im_test.js');
let ok = 0;
const pruefe = (n, b, e) => {
  if (!b) { console.error('FAIL: ' + n + (e !== undefined ? '\n      ' + JSON.stringify(e).slice(0, 1500) : '')); process.exit(1); }
  ok++; console.log('OK  ' + n);
};
// localStorage wie im Browser: Object.keys() liefert die Schluessel.
function speicher(anfang = {}) {
  const s = Object.assign(Object.create({
    getItem(k) { return Object.prototype.hasOwnProperty.call(this, k) ? this[k] : null; },
    setItem(k, v) { this[k] = String(v); },
    removeItem(k) { delete this[k]; },
  }), anfang);
  return s;
}
const KEY = 'lerntheke_lf_v1', ABG = 'lerntheke_lf_abgabe_v1', EIN = 'lerntheke_lf_v1_i3';
const LT = { key: KEY, abgabeKey: ABG, title: 'LF', url: '/lerntheken/lineare-funktionen.html', groups: {}, stations: [] };
const KIND = (id, name) => ({ ok: true, loggedIn: true, userId: id, username: name, klasse: 'M3M4', role: 'student', kurs: 'G' });

// Eine Seite auf einem Geraet: lager = Speicher des Geraets, server = { person: {key: value} }.
function geraet(lager, server) {
  const seite = ladeSeite({ heute: '2026-12-23T10:00:00' });
  const k = seite.kontext;
  const g = { seite, posts: [], hinweise: [], fragen: [], antwort: true, netz: 'ok', sitzung: null, neuGeladen: 0, frame: [], warten: null };
  k.localStorage = lager;
  k.setTimeout = (f, ms) => { if (ms <= 100) Promise.resolve().then(f); else g.wecker = f; return 1; };
  k.location = { reload() { g.neuGeladen++; }, set href(x) {} };
  k.alert = t => g.hinweise.push(t);
  k.confirm = t => { g.fragen.push(t); return g.antwort; };
  const antwort = (status, d) => ({ ok: status < 400, status, json: async () => d });
  k.fetch = async (url, o = {}) => {
    const m = o.method || 'GET', body = o.body ? JSON.parse(o.body) : {};
    if (g.netz === 'weg') throw new TypeError('Failed to fetch');
    if (url === '/api/login') { g.sitzung = body.username === 'ben' ? 2 : 1; return antwort(200, KIND(g.sitzung, body.username)); }
    if (url === '/api/logout') { g.sitzung = null; return antwort(200, { ok: true }); }
    if (url === '/api/progress') {
      if (g.sitzung === null) return antwort(401, { error: 'Nicht angemeldet' });
      if (m === 'GET') return g.netz === 'kaputt' ? antwort(500, {}) : antwort(200, { ...server[g.sitzung] });
      if (g.warten) await g.warten;
      if (g.netz === 'kaputt') return antwort(500, { error: 'Serverfehler' });
      if (body.userId != null && body.userId !== g.sitzung) return antwort(409, { error: 'andere' });
      g.posts.push([g.sitzung, body.key, body.value]);
      server[g.sitzung][body.key] = body.value;
      return antwort(200, { ok: true });
    }
    return antwort(200, []);
  };
  // Das iframe der Lerntheke: was die Seite ihm schickt, und derselbe Speicher.
  const frame = seite.element('lerntheke-frame');
  frame.src = '';
  frame.contentWindow = { localStorage: lager, postMessage: d => g.frame.push(d) };
  seite.lauf(`showApp = () => {}; showView = () => {}; ltMeta = [__werte.lt]; accessData = {};
    if (typeof hinweisZeigen === 'function') hinweisZeigen = (t, art, kn) => { alert(t); return { remove() {} }; };`, { lt: LT });
  g.anmelden = async name => { seite.element('inp-user').value = name; await seite.lauf('doLogin()'); await ruhe(); };
  g.tippen = async (key, value) => { lager.setItem(key, value); seite.ereignis('message', { data: { type: 'SAVE_PROGRESS', key, value } }).catch(() => {}); };
  g.oeffnen = async () => { g.frame.length = 0; await seite.lauf('startLerntheke(__werte.u)', { u: LT.url }); await frame.onload(); await ruhe(); };
  return g;
}
const ruhe = async () => { for (let i = 0; i < 60; i++) await Promise.resolve(); await new Promise(r => setImmediate(r)); for (let i = 0; i < 60; i++) await Promise.resolve(); };

(async () => {
  // ── A) Geteiltes iPad: Ada meldet sich nicht ab, die Sitzung laeuft ab, Ben meldet sich an ──
  let lager = speicher(), server = { 1: {}, 2: { [KEY]: '[9]' } };
  let g = geraet(lager, server);
  await g.anmelden('ada'); await g.oeffnen();
  await g.tippen(KEY, '[1,2,3]'); await ruhe();
  pruefe('A1 Adas Stand ist auf dem Server', server[1][KEY] === '[1,2,3]', server);
  g = geraet(lager, server);               // Seite neu geladen, niemand angemeldet
  await g.anmelden('ben'); await g.oeffnen();
  pruefe('A2 Ben sieht nur seinen eigenen Stand', lager.getItem(KEY) === '[9]', lager.getItem(KEY));
  await g.seite.lauf('doLogout()'); await ruhe();
  pruefe('A3 auch nach Bens Abmelden steht bei ihm nichts von Ada', server[2][KEY] === '[9]' && !server[2][EIN], server[2]);

  // Speicher von vor der Aenderung (ohne Besitzer)
  lager = speicher({ [KEY]: '[1,2]' }); server = { 1: {}, 2: {} };
  g = geraet(lager, server); await g.anmelden('ben'); await g.oeffnen(); await ruhe();
  pruefe('A4 alter Speicher unbekannter Herkunft: frisch angemeldet zaehlt er nicht', !server[2][KEY] && lager.getItem(KEY) === null, [server, lager.getItem(KEY)]);

  // ── B) Speichern klappt nicht: Hinweis, gemerkt, nachgereicht ──
  lager = speicher(); server = { 1: { [EIN]: '{"0":"alt"}' }, 2: {} };
  g = geraet(lager, server); await g.anmelden('ada'); await g.oeffnen();
  g.netz = 'weg';
  await g.tippen(KEY, '[4]'); await ruhe();
  pruefe('B1 keine Verbindung: es steht ein Hinweis da', g.hinweise.some(t => /noch nicht gespeichert/.test(t)), g.hinweise);
  await g.tippen(EIN, '{"0":"neu"}'); await ruhe();
  pruefe('B2 der Hinweis kommt nur einmal', g.hinweise.length === 1, g.hinweise);
  g.netz = 'ok'; await g.wecker(); await ruhe();
  pruefe('B3 spaeter von selbst nachgereicht, mit Rueckmeldung', server[1][KEY] === '[4]' && server[1][EIN] === '{"0":"neu"}'
    && /gespeichert/.test(g.hinweise[1] || ''), [server, g.hinweise]);
  g.netz = 'kaputt'; await g.tippen(KEY, '[4,5]'); await ruhe();
  pruefe('B4 Serverfehler: wieder ein Hinweis', g.hinweise.length === 3, g.hinweise);
  g.netz = 'ok'; await g.seite.ereignis('online', {}); await ruhe();
  pruefe('B5 Verbindung wieder da: gleich nachgereicht', server[1][KEY] === '[4,5]', server);

  // ── C) Sitzung abgelaufen ──
  g.sitzung = null; g.hinweise.length = 0;
  await g.tippen(EIN, '{"0":"ganz neu"}'); await ruhe();
  pruefe('C1 abgelaufene Sitzung: „nicht mehr angemeldet"', g.hinweise.some(t => /nicht mehr angemeldet/.test(t)), g.hinweise);
  g = geraet(lager, server); await g.anmelden('ada'); await ruhe();
  pruefe('C2 dieselbe Person meldet sich wieder an: Eingaben nachgereicht', server[1][EIN] === '{"0":"ganz neu"}', server);

  // ── D) Schnell hintereinander: nichts ueberholt sich, der letzte Wert gewinnt ──
  let los; g.warten = new Promise(r => { los = r; }); g.posts.length = 0;
  for (const w of ['a', 'ab', 'abc', 'abcd']) await g.tippen(EIN, w);
  await ruhe(); g.warten = null; los(); await ruhe();
  pruefe('D1 der letzte Stand steht auf dem Server, ohne jeden Zwischenstand zu schicken',
    server[1][EIN] === 'abcd' && g.posts.length === 2, g.posts);

  // ── E) Abmelden ──
  g.netz = 'kaputt'; await g.tippen(KEY, '[4,5,6]'); await ruhe();
  g.antwort = false; await g.seite.lauf('doLogout()'); await ruhe();
  pruefe('E1 Ungespeichertes: Rueckfrage, "Abbrechen" laesst alles stehen', g.fragen.length === 1 && g.sitzung === 1 && g.neuGeladen === 0
    && lager.getItem(KEY) === '[4,5,6]', [g.fragen, g.sitzung, g.neuGeladen]);
  g.antwort = true; await g.seite.lauf('doLogout()'); await ruhe();
  pruefe('E2 trotzdem abgemeldet: der Stand bleibt auf dem Geraet', g.sitzung === null && lager.getItem(KEY) === '[4,5,6]', [g.sitzung, { ...lager }]);
  g = geraet(lager, server); await g.anmelden('ada'); await ruhe();
  pruefe('E3 ... und wird beim naechsten Anmelden gespeichert', server[1][KEY] === '[4,5,6]', server[1]);
  g.fragen.length = 0; await g.seite.lauf('doLogout()'); await ruhe();
  pruefe('E4 alles gespeichert: ohne Frage abgemeldet, Geraet leer', !g.fragen.length && g.sitzung === null
    && !Object.keys(lager).some(k => k.startsWith('lerntheke_')), [g.fragen, { ...lager }]);
  g = geraet(lager, server); await g.anmelden('ada'); g.netz = 'weg'; await g.seite.lauf('doLogout()').catch(() => {}); await ruhe();
  pruefe('E5 Abmelden ohne Verbindung: gesagt statt still', g.neuGeladen === 0 && g.hinweise.some(t => /noch angemeldet/.test(t)), g.hinweise);

  // ── F) Oeffnen: Server zaehlt, Ungespeichertes kommt dazu ──
  lager = speicher(); server = { 1: { [KEY]: '[1]', [EIN]: '{"0":"heim"}' }, 2: {} };
  g = geraet(lager, server); await g.anmelden('ada'); await g.oeffnen();
  pruefe('F1 der Stand vom Server liegt bereit, das iframe weiss Bescheid', lager.getItem(EIN) === '{"0":"heim"}'
    && g.frame.length === 1 && g.frame[0].type === 'RELOAD_PROGRESS', [g.frame, { ...lager }]);
  server[1] = { [KEY]: '[1,2]', [EIN]: '{"0":"anderes iPad"}', [ABG]: '{"Basis":false}' };
  lager.setItem(ABG, '{"Basis":true}');
  await g.oeffnen();
  pruefe('F2 auf einem anderen Geraet weitergearbeitet: das Neuere gilt, auch eine zurueckgenommene Abgabe',
    lager.getItem(KEY) === '[1,2]' && lager.getItem(EIN) === '{"0":"anderes iPad"}' && lager.getItem(ABG) === '{"Basis":false}', { ...lager });
  g.netz = 'weg'; await g.tippen(KEY, '[1,2,7]'); await ruhe(); g.netz = 'ok'; server[1][KEY] = '[1,2,8]'; await g.oeffnen();
  pruefe('F3 noch nicht Gespeichertes ist nach dem Oeffnen da und auf dem Server',
    JSON.parse(lager.getItem(KEY)).includes(7) && JSON.parse(server[1][KEY]).includes(7), [lager.getItem(KEY), server[1]]);
  g.netz = 'kaputt'; g.hinweise.length = 0; await g.oeffnen();
  pruefe('F4 Stand laesst sich nicht laden: Hinweis, und die Lerntheke bleibt gesperrt (sonst ueberschriebe sie alles)',
    g.frame.length === 0 && g.hinweise.some(t => /nicht laden/.test(t)), [g.frame, g.hinweise]);

  // ── G) Anderer Tab: dort hat sich jemand anderes angemeldet ──
  g.netz = 'ok'; g.hinweise.length = 0; g.sitzung = 2;
  await g.tippen(KEY, '[1,2,7,11]'); await ruhe();
  pruefe('G1 Adas Tab schreibt nichts in Bens Konto', !server[2][KEY] && g.hinweise.some(t => /jemand anderes/.test(t)), [server[2], g.hinweise]);

  // ── H) Lernbegleitung: aus der Ansicht wird nie gespeichert ──
  g = geraet(speicher(), { 1: {}, 2: {} }); g.sitzung = 1;
  g.seite.lauf(`me = { userId: 1, username: 'lb', role: 'admin', klasse: 'M3M4' }`);
  await g.tippen(KEY, '[1]'); await ruhe();
  pruefe('H1 Lernbegleitung: SAVE_PROGRESS wird nicht angenommen', g.posts.length === 0, g.posts);
  console.log(`\n${ok} Pruefungen ok`);
})().catch(e => { console.error('Error:', e); process.exit(1); });
