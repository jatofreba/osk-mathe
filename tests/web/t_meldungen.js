// Rueckmeldungen statt alert()/confirm() (Nutzerwunsch 2026-12-04):
//  M) meldung(text, art): Fehler im offenen Fenster ueber den Knoepfen (nicht in der Rueckfrage),
//     sonst unten als Hinweis; kurze Infos gehen nach 5 s, Fehler/laengere bleiben bis ✕; hoechstens 4.
//  F) rueckfrage(text, {ja, gefahr}): eigenes Fenster, Promise true/false; Escape/Tippen daneben
//     (closeModal) = nein; der Fokus kommt zurueck, auch in ein Fenster darunter.
//  K) hinweisMitKnopf(text, knopfText, aktion) (2026-12-20, "↩ Rückgängig"): unten wie eine Info,
//     Knopf vor dem ✕, bleibt 12 s; der Knopf schliesst und wirkt genau einmal, ✕ wirkt nicht.
//  S) in der Seite gibt es keine alert()/confirm()-Aufrufe mehr, jede Rueckfrage wird abgewartet.
// Die echten Funktionen laufen auf einem kleinen nachgebauten DOM (nur was sie brauchen).
const { liesSeite } = require('../lib/quelle');
const html = liesSeite().replace(/\r\n/g, '\n');
let ok = 0;
const pruefe = (n, b, e) => {
  if (!b) { console.error('FAIL: ' + n + (e !== undefined ? '\n      ' + String(typeof e === 'string' ? e : JSON.stringify(e)).slice(0, 900) : '')); process.exit(1); }
  ok++; console.log('OK  ' + n);
};
// Haengt eine Rueckfrage (Promise loest nie auf), endet Node still mit 0 - das ist hier ein Fehler.
let zuEnde = false;
process.on('exit', code => { if (!zuEnde && code === 0) { console.error('FAIL: Test nicht zu Ende gelaufen (haengende Rueckfrage?) nach ' + ok + ' Pruefungen'); process.exit(1); } });

// ── kleines DOM ──────────────────────────────────────────────────────────────
class El {
  constructor(tag, attrs = {}) {
    this.tagName = tag.toUpperCase(); this.kinder = []; this.parentNode = null; this.attrs = {}; this.style = {};
    this.hoerer = {}; this._text = ''; this.className = '';
    for (const [k, v] of Object.entries(attrs)) this.setAttribute(k, v);
    const el = this;
    this.classList = {
      add: c => { if (!el.hat(c)) el.className = (el.className + ' ' + c).trim(); },
      remove: c => { el.className = el.className.split(/\s+/).filter(x => x && x !== c).join(' '); },
      contains: c => el.hat(c),
    };
  }
  hat(c) { return this.className.split(/\s+/).includes(c); }
  get id() { return this.attrs.id || ''; }
  setAttribute(k, v) { if (k === 'class') this.className = String(v); else this.attrs[k] = String(v); }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  hasAttribute(k) { return k in this.attrs; }
  set type(v) { this.attrs.type = v; }
  get children() { return this.kinder; }
  get firstElementChild() { return this.kinder[0] || null; }
  get textContent() { return this._text + this.kinder.map(k => k.textContent).join(''); }
  set textContent(t) { this.kinder = []; this._text = String(t); }
  appendChild(k) { if (k.parentNode) k.remove(); k.parentNode = this; this.kinder.push(k); return k; }
  append(...ks) { ks.forEach(k => this.appendChild(k)); }
  insertBefore(k, ref) { if (k.parentNode) k.remove(); k.parentNode = this; this.kinder.splice(this.kinder.indexOf(ref), 0, k); return k; }
  remove() { if (this.parentNode) { const p = this.parentNode; p.kinder = p.kinder.filter(x => x !== this); this.parentNode = null; } }
  addEventListener(typ, fn, opt) { (this.hoerer[typ] = this.hoerer[typ] || []).push({ fn, einmal: !!(opt && opt.once) }); }
  ausloesen(typ) {
    for (let el = this; el; el = el.parentNode) {
      const liste = el.hoerer[typ] || [];
      el.hoerer[typ] = liste.filter(h => !h.einmal);
      liste.forEach(h => h.fn({ target: this }));
    }
  }
  click() { this.ausloesen('click'); if (this.onclickCode) eval.call(null, this.onclickCode); }
  focus() { doc.activeElement = this; }
  scrollIntoView() {}
  alle() { return this.kinder.flatMap(k => [k, ...k.alle()]); }
  passt(sel) {
    return sel.split(',').some(teil => {
      teil = teil.trim();
      if (teil.startsWith('.')) return teil.slice(1).split('.').every(c => this.hat(c));
      return this.tagName === teil.split(/[:[]/)[0].toUpperCase();
    });
  }
  querySelectorAll(sel) { return this.alle().filter(e => e.passt(sel)); }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
}
const body = new El('body');
const doc = {
  activeElement: body,
  createElement: t => new El(t),
  getElementById: id => body.alle().find(e => e.id === id) || null,
  querySelectorAll: sel => body.querySelectorAll(sel),
  contains: el => el === body || body.alle().includes(el),
};
const knopf = (id, text) => { const b = new El('button', id ? { id } : {}); b.textContent = text; return b; };
const fenster = (id, mitFeld) => {
  const o = new El('div', { id, class: 'overlay' }), m = new El('div', { class: 'modal' });
  const t = new El('div', { class: 'modal-title' }); t.textContent = 'Titel ' + id;
  const a = new El('div', { class: 'modal-actions' });
  a.append(knopf(id + '-nein', 'Abbrechen'), knopf(id + '-ja', 'OK'));
  m.append(t);
  if (mitFeld) m.append(new El('input', { id: id + '-feld' }));
  m.append(a); o.append(m); body.append(o);
  return o;
};
fenster('modal-a', true);
const frage = fenster('modal-frage');
frage.querySelector('.modal-title').attrs.id = 'frage-titel';
const ftext = new El('div', { id: 'frage-text', class: 'modal-hint' });
frage.querySelector('.modal').insertBefore(ftext, frage.querySelector('.modal-actions'));
frage.querySelector('#modal-frage-nein'); // (nur Struktur)
frage.alle().find(e => e.id === 'modal-frage-nein').attrs.id = 'frage-nein';
frage.alle().find(e => e.id === 'modal-frage-ja').attrs.id = 'frage-ja';
const leiste = new El('div', { id: 'hinweise', class: 'hinweise' });
body.append(leiste);
const opener = knopf('opener', 'Öffnen'); body.append(opener);

// ── echte Funktionen aus der Seite ───────────────────────────────────────────
const a = html.indexOf('// ── Rückmeldungen (Nutzerwunsch 2026-12-04)');
const zu = html.indexOf('function closeModal(id) {');
const code = html.slice(a, html.indexOf('\n}\n', zu) + 3);
const uhren = [];
const api = new Function('document', 'setTimeout', `let _modalReturnFocus = null;\n${code}
  return { meldung, hinweisMitKnopf, rueckfrage, rueckfrageAntwort, rueckfrageTeile, openModal, closeModal,
    rueckkehr: () => _modalReturnFocus };`)(doc, (fn, ms) => { uhren.push({ fn, ms }); return uhren.length; });

// ── M) meldung ───────────────────────────────────────────────────────────────
api.meldung('3 eingeladen.');
let h = leiste.children[0];
pruefe('M1 Info ohne offenes Fenster: unten als Hinweis (role status, Text, ✕), geht nach 5 s',
  leiste.children.length === 1 && h.hat('hinweis') && !h.hat('hinweis-fehler') && h.getAttribute('role') === 'status'
  && h.children[0].textContent === '3 eingeladen.' && h.children[1].textContent === '✕'
  && h.children[1].getAttribute('aria-label') === 'Hinweis schließen' && uhren.length === 1 && uhren[0].ms === 5000);
uhren[0].fn();
pruefe('M2 ... und ist danach weg', leiste.children.length === 0);
api.meldung('Fehler beim Löschen.', 'fehler');
h = leiste.children[0];
pruefe('M3 Fehler ohne offenes Fenster: unten, rot, role alert, "⚠", bleibt (keine Uhr)',
  h.hat('hinweis-fehler') && h.getAttribute('role') === 'alert' && h.children[0].textContent === '⚠ Fehler beim Löschen.' && uhren.length === 1);
h.children[1].click();
pruefe('M4 ✕ schliesst ihn', leiste.children.length === 0);
api.meldung('2 eingeladen.\n\nNicht eingeladen (Zeitkonflikt):\n· bo');
api.meldung('x'.repeat(121));
pruefe('M5 mehrzeilige oder lange Info bleibt bis ✕', leiste.children.length === 2 && uhren.length === 1);
['a', 'b', 'c', 'd'].forEach(t => api.meldung('Info ' + t + '\nzweite Zeile'));
pruefe('M6 hoechstens 4 Hinweise: die aeltesten gehen', leiste.children.length === 4
  && leiste.children.map(x => x.children[0].textContent.split('\n')[0]).join() === 'Info a,Info b,Info c,Info d');
leiste.kinder.slice().forEach(x => x.remove());

api.openModal('modal-a');
const fa = doc.getElementById('modal-a');
api.meldung('Bitte Datum angeben.', 'fehler');
let box = fa.querySelector('.modal-meldung');
const kinderA = fa.querySelector('.modal').children;
pruefe('M7 Fehler bei offenem Fenster: im Fenster ueber den Knoepfen, kein Hinweis unten',
  box && box.hat('msg') && box.hat('err') && box.getAttribute('role') === 'alert' && box.textContent === '⚠ Bitte Datum angeben.'
  && kinderA.indexOf(box) === kinderA.indexOf(fa.querySelector('.modal-actions')) - 1 && leiste.children.length === 0);
api.meldung('Fehler beim Anlegen.', 'fehler');
pruefe('M8 noch ein Fehler: derselbe Kasten, neuer Text', fa.querySelectorAll('.modal-meldung').length === 1
  && fa.querySelector('.modal-meldung').textContent === '⚠ Fehler beim Anlegen.');
doc.getElementById('modal-a-feld').ausloesen('input');
pruefe('M9 Tippen in ein Feld: Kasten weg', fa.querySelectorAll('.modal-meldung').length === 0);
api.meldung('Fehler.', 'fehler');
api.closeModal('modal-a');
pruefe('M10 Fenster zu: Kasten weg', fa.querySelectorAll('.modal-meldung').length === 0 && !fa.hat('open'));
api.openModal('modal-a');
api.meldung('Eine Info, auch bei offenem Fenster.');
pruefe('M11 Infos gehen immer nach unten', leiste.children.length === 1 && fa.querySelectorAll('.modal-meldung').length === 0);
leiste.kinder.slice().forEach(x => x.remove());
api.closeModal('modal-a');

// ── K) hinweisMitKnopf ───────────────────────────────────────────────────────
let gewirkt = 0;
const uhrenVorher = uhren.length;
const hk = api.hinweisMitKnopf('cleo ist aus dem Talk genommen.', '↩ Rückgängig', () => { gewirkt++; });
pruefe('K1 unten als Info: Text, dann der Knopf, dann ✕ - und eine Uhr ueber 12 s',
  leiste.children.length === 1 && leiste.children[0] === hk && hk.hat('hinweis') && !hk.hat('hinweis-fehler')
  && hk.getAttribute('role') === 'status' && hk.children.length === 3
  && hk.children[0].textContent === 'cleo ist aus dem Talk genommen.'
  && hk.children[1].hat('hinweis-knopf') && hk.children[1].tagName === 'BUTTON' && hk.children[1].attrs.type === 'button'
  && hk.children[1].textContent === '↩ Rückgängig' && hk.children[2].textContent === '✕'
  && uhren.length === uhrenVorher + 1 && uhren.at(-1).ms === 12000, hk.children.map(x => x.textContent));
hk.children[1].click();
pruefe('K2 Knopf: Hinweis weg, Aktion genau einmal', leiste.children.length === 0 && gewirkt === 1);
hk.children[1].click();
pruefe('K3 nochmal auf den Knopf (Doppeltippen): die Aktion laeuft nicht noch einmal', leiste.children.length === 0 && gewirkt === 1);
const hk2 = api.hinweisMitKnopf('bo ist aus dem Talk genommen.', '↩ Rückgängig', () => { gewirkt += 10; });
hk2.children[2].click();
pruefe('K4 ✕ schliesst, ohne die Aktion', leiste.children.length === 0 && gewirkt === 1);
const hk3 = api.hinweisMitKnopf('dan ist aus dem Talk genommen.', '↩ Rückgängig', () => { gewirkt += 100; });
uhren.at(-1).fn();
pruefe('K5 nach 12 s von selbst weg, ohne die Aktion', leiste.children.length === 0 && !hk3.parentNode && gewirkt === 1);
['a', 'b', 'c', 'd'].forEach(t => api.meldung('Info ' + t + '\nzweite Zeile'));
api.hinweisMitKnopf('neu', 'OK', () => {});
pruefe('K6 zaehlt bei den hoechstens 4 Hinweisen mit', leiste.children.length === 4 && leiste.children.at(-1).children[0].textContent === 'neu');
leiste.kinder.slice().forEach(x => x.remove());
api.openModal('modal-a');

// ── F) rueckfrage ────────────────────────────────────────────────────────────
const T = api.rueckfrageTeile;
pruefe('F1 Frage und Erklaerung: Leerzeile, sonst erstes "?" mit Text danach, sonst alles Frage',
  JSON.stringify(T('Nicht mehr mitmachen?\n\nDu wirst ausgetragen.')) === JSON.stringify({ titel: 'Nicht mehr mitmachen?', erkl: 'Du wirst ausgetragen.' })
  && JSON.stringify(T('Buchung wirklich stornieren? Der Termin wird wieder frei.')) === JSON.stringify({ titel: 'Buchung wirklich stornieren?', erkl: 'Der Termin wird wieder frei.' })
  && JSON.stringify(T('Termin wirklich löschen?')) === JSON.stringify({ titel: 'Termin wirklich löschen?', erkl: '' }));

(async () => {
  // Fenster A ist offen, der Fokus steht im Feld; geoeffnet hatte es "opener".
  api.closeModal('modal-a');
  opener.focus();
  api.openModal('modal-a');
  const feld = doc.getElementById('modal-a-feld');
  feld.focus();
  let p = api.rueckfrage('Termin wirklich löschen?', { ja: 'Löschen', gefahr: true });
  const ja = doc.getElementById('frage-ja');
  pruefe('F2 Rueckfrage offen: Titel, ohne Erklaerung, roter Knopf "Löschen", Fokus auf "Abbrechen"',
    frage.hat('open') && doc.getElementById('frage-titel').textContent === 'Termin wirklich löschen?'
    && ftext.style.display === 'none' && ja.textContent === 'Löschen' && ja.className === 'btn-act btn-red'
    && doc.activeElement === doc.getElementById('frage-nein'));
  api.meldung('Fehler beim Löschen.', 'fehler');
  pruefe('F3 Fehler waehrend der Rueckfrage: ins Fenster darunter, nicht in die Rueckfrage',
    fa.querySelectorAll('.modal-meldung').length === 1 && frage.querySelectorAll('.modal-meldung').length === 0);
  api.rueckfrageAntwort(true);
  pruefe('F4 "Löschen": true, Rueckfrage zu, Fokus zurueck ins Feld', (await p) === true && !frage.hat('open') && doc.activeElement === feld);
  pruefe('F5 ... und das Fenster darunter gibt den Fokus spaeter an "opener" zurueck', api.rueckkehr() === opener);
  api.closeModal('modal-a');
  pruefe('F6 Fenster A zu: Fokus bei "opener"', doc.activeElement === opener);

  p = api.rueckfrage('X zum Super-Admin machen? Damit darf die Person mehr.', { ja: 'Zum Super-Admin machen' });
  pruefe('F7 ohne gefahr: normaler Knopf, Fokus darauf, Erklaerung sichtbar',
    ja.className === 'btn-act btn-blue' && doc.activeElement === ja && ftext.textContent === 'Damit darf die Person mehr.' && ftext.style.display === '');
  api.closeModal('modal-frage');
  pruefe('F8 Escape / Tippen daneben (closeModal): false, zu', (await p) === false && !frage.hat('open'));
  const p1 = api.rueckfrage('Erste?'), p2 = api.rueckfrage('Zweite?', { ja: 'Ja' });
  pruefe('F9 neue Rueckfrage, waehrend eine offen ist: die erste gilt als abgebrochen', (await p1) === false && frage.hat('open')
    && doc.getElementById('frage-titel').textContent === 'Zweite?');
  api.rueckfrageAntwort(false);
  pruefe('F10 "Abbrechen": false', (await p2) === false && !frage.hat('open'));
  api.rueckfrageAntwort(true);
  pruefe('F11 Antwort ohne offene Frage: nichts passiert', !frage.hat('open'));

  // ── S) Seite ─────────────────────────────────────────────────────────────
  const skript = html.slice(html.indexOf('<script>'));
  const aufrufe = name => [...skript.matchAll(new RegExp(`(?<![\\w.])${name}\\((?!\\))`, 'g'))].length;
  pruefe('S1 keine alert()/confirm()-Aufrufe mehr in der Seite', aufrufe('alert') === 0 && aufrufe('confirm') === 0,
    [aufrufe('alert'), aufrufe('confirm')]);
  const zeileVon = i => skript.slice(skript.lastIndexOf('\n', i) + 1, i).trim();
  const rf = [...skript.matchAll(/(await )?rueckfrage\(/g)]
    .filter(m => skript.slice(m.index - 9, m.index) !== 'function ' && !zeileVon(m.index).startsWith('//'));
  pruefe('S2 jede Rueckfrage wird abgewartet (21 Stellen)', rf.length === 21 && rf.every(m => m[1]), rf.length);
  // Fehler (Server-Fehler, "Fehler …", "Bitte … angeben", Pruef-Fehler) muessen als 'fehler' kommen,
  // sonst landen sie unten statt im offenen Fenster.
  const fehlerZeilen = skript.split('\n').filter(z => /meldung\(/.test(z) && !z.trim().startsWith('//')
    && /\.error \|\||meldung\('(Fehler|Bitte)|\.fehler\)|\.fehler,/.test(z));
  const ohneArt = fehlerZeilen.filter(z => !z.includes(", 'fehler')"));
  // 42 seit 2026-12-09: mit dem Talks-Reiter der Schueler:innen fiel das Buchen-Fenster (3 Stellen) weg.
  pruefe('S4 alle Fehlermeldungen als Fehler (mind. 42 Stellen)', fehlerZeilen.length >= 42 && ohneArt.length === 0,
    [fehlerZeilen.length, ohneArt.slice(0, 3)]);
  pruefe('S3 Rueckfrage-Fenster steht als letztes Fenster im Markup (liegt oben), Hinweis-Leiste mit aria-live',
    html.lastIndexOf('class="overlay"') === html.indexOf('<div class="overlay" id="modal-frage">') + '<div '.length
    && html.includes('<div class="hinweise" id="hinweise" aria-live="polite"></div>'));
  zuEnde = true;
  console.log('\n' + ok + ' Pruefungen bestanden.');
})().catch(e => { console.error('FEHLER: ' + (e && e.stack || e)); process.exit(1); });
