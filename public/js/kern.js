// Grundbausteine für alle Ansichten: Sitzungszustand (me, Fächer), kleine Helfer,
// Fenster (openModal/closeModal) und Rückmeldungen (meldung/rueckfrage statt alert/confirm).

// ══ State ════════════════════════════════════════════════════════════════════
let me = null;
let allStudents = [];
let resetId = null;
let resetIsAdmin = false;
let forcePasswordChange = false;

// Fächer (2026-08-06): Mathe/Englisch/Deutsch, je mit eigenem Talks/Fachbüro-Bereich.
// subjectsMeta wird einmal in showApp() geladen; activeSubject merkt sich, welcher
// Fach-Talks-Tab gerade offen ist (Default 'mathe' für Rückwärtskompatibilität).
let subjectsMeta = [];
let activeSubject = 'mathe';
async function loadSubjectsMeta() {
  if (subjectsMeta.length) return subjectsMeta;
  try { const r = await fetch('/api/subjects'); if (r.ok) subjectsMeta = await r.json(); } catch {}
  return subjectsMeta;
}
function subjectByKey(key) { return subjectsMeta.find(s => s.key === key) || { key, name: key, color: '#2563eb', colorBg: '#eff6ff', defaultOrt: '', defaultDauer: 45, defaultDauerTalk: 15 }; }
// Fachfarbe als Schrift (2026-12-24): das Englisch-Gelb war auf Weiss kaum zu lesen (Kontrast 1,9,
// noetig sind 4,5) und ein weisses "E" darauf ebenso. Rahmen und Flaechen behalten die Fachfarbe;
// Text und Piktogramme nehmen fachSchrift() - so weit abgedunkelt wie noetig, Mathe-Blau bleibt -
// und Text AUF der Fachfarbe fachAuf(). grund = der dunkelste Untergrund, auf dem es steht.
function farbeMischen(a, b, anteil) {
  const teil = (f, i) => parseInt(f.slice(1 + 2 * i, 3 + 2 * i), 16);
  return '#' + [0, 1, 2].map(i => Math.round(teil(a, i) * (1 - anteil) + teil(b, i) * anteil).toString(16).padStart(2, '0')).join('');
}
function farbKontrast(a, b) {
  const hell = f => [0.2126, 0.7152, 0.0722].reduce((summe, w, i) => {
    const v = parseInt(f.slice(1 + 2 * i, 3 + 2 * i), 16) / 255;
    return summe + w * (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  }, 0);
  const [x, y] = [hell(a), hell(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
function fachSchrift(farbe, grund = '#f0f0f0') {
  if (!/^#[0-9a-f]{6}$/i.test(farbe || '')) return farbe;   // z.B. var(--md-...)
  let f = farbe;
  for (let anteil = 0.04; farbKontrast(f, grund) < 4.5 && anteil < 1; anteil += 0.04) f = farbeMischen(farbe, '#000000', anteil);
  return f;
}
function fachAuf(farbe) {
  return !/^#[0-9a-f]{6}$/i.test(farbe || '') || farbKontrast(farbe, '#ffffff') >= 4.5 ? '#ffffff' : '#1c1b1f';
}
// Der Fach-Knopf (Talks, Wuensche, Personen-Fenster): gewaehlt gefuellt, sonst nur umrandet.
function fachKnopfStil(farbe, an) {
  return an ? `background:${farbe};border-color:${farbe};color:${fachAuf(farbe)};` : `color:${fachSchrift(farbe)};border-color:${farbe}66;`;
}
function subjectById(id) { return subjectsMeta.find(s => s.id === id) || subjectByKey('mathe'); }
// Vorgaben je Fach pro Halbjahr (von der Fachlernbegleitung über die Fach-Einstellungen gesetzt):
// wie viele Talks/Zuhör-Termine Pflicht sind und wie viele freiwillig obendrauf angeboten werden.
// Reihenfolge: Halbjahr-Abweichung (subj.halbjahrTargets[hj]) > Fach-Standard > Fallback.
// Die Fallbacks entsprechen dem früher hartcodierten Verhalten (1+2 präsentieren, 2+1 zuhören).
function subjTargetRaw(subj, hj, field) {
  const ov = (subj && subj.halbjahrTargets && hj) ? subj.halbjahrTargets[hj] : null;
  if (ov && ov[field] != null) return ov[field];
  return (subj && subj[field] != null) ? subj[field] : null;
}
function subjPflichtP(subj, hj)  { const v = subjTargetRaw(subj, hj, 'pflichtPraesentieren');  return v != null ? v : 1; }
function subjPflichtZ(subj, hj)  { const v = subjTargetRaw(subj, hj, 'pflichtZuhoeren');       return v != null ? v : 2; }
function subjOptionalP(subj, hj) { const v = subjTargetRaw(subj, hj, 'optionalPraesentieren'); return v != null ? v : 2; }
function subjOptionalZ(subj, hj) { const v = subjTargetRaw(subj, hj, 'optionalZuhoeren');      return v != null ? v : 1; }
// Halbjahre vor der Account-Erstellung nicht als "nichts gemacht" werten (Format sortiert
// lexikografisch korrekt, siehe halbjahrCountsForUser() im Server).
function hjCountsForUser(hj, firstHalbjahr, lastHalbjahr) {
  if (!hj) return true;
  if (firstHalbjahr && hj < firstHalbjahr) return false;
  if (lastHalbjahr && hj > lastHalbjahr) return false;
  return true;
}
// Fächer-Liste mit dem persönlichen Default-Fach der Admin-Person zuerst (me.defaultSubjectId,
// über setMyDefaultSubject() gewählt) - Rest bleibt in der natürlichen Reihenfolge dahinter.
// Faecher, die als Angebot ausgespielt werden - also ohne die "nur zugewiesen"-Eintraege
// (Lernberatung): dort gibt es keine Talks, nichts zu buchen und keine Flammen-Vorgaben.
// Solche Termine legt die Lernbegleitung an und ordnet sie einzelnen Personen zu.
// Kursung eines Fachs für die Anzeige. Ohne gespeicherten Wert gilt E - so zeigt es
// auch die Tandem-Übersicht, in der die Kursung gepflegt wird, und so ist es der
// Standard der Kurs-Tabelle (user_subject_kurs). Für Mathe zählt notfalls der alte
// Spiegel users.kurs. "Nur zugewiesen"-Fächer (Lernberatung) sind nicht gekurst: ''.
// Vorher stand bei Fächern ohne gespeicherten Wert gar nichts - in "Mein Halbjahr"
// fehlte dann die Kursung für Englisch und Deutsch (Nutzerwunsch 2026-10-04).
function fachKurs(kurse, subj, matheKurs) {
  if (!subj || subj.nurZugewiesen) return '';
  const k = (kurse || {})[subj.key] || (subj.key === 'mathe' ? matheKurs : '');
  return k === 'G' ? 'G' : 'E';
}

function angebotsFaecher() {
  const list = subjectsMeta.length ? subjectsMeta : [subjectByKey('mathe')];
  return list.filter(s => !s.nurZugewiesen);
}

function orderedSubjects() {
  const list = subjectsMeta.length ? subjectsMeta : [subjectByKey('mathe')];
  if (!me || me.defaultSubjectId == null) return list;
  const idx = list.findIndex(s => s.id === me.defaultSubjectId);
  if (idx <= 0) return list;
  const copy = list.slice();
  const [preferred] = copy.splice(idx, 1);
  copy.unshift(preferred);
  return copy;
}
// Key des persönlichen Standard-Fachs (Topbar-Auswahl der Admin-Person). Damit
// öffnet der Talks-Tab direkt "seine" Fach-Maske. Ohne Präferenz - und für
// Schüler:innen, die diese Einstellung nicht haben - das erste verfügbare Fach.
function defaultSubjectKey() {
  if (me && me.defaultSubjectId != null) {
    const s = subjectsMeta.find(x => x.id === me.defaultSubjectId);
    if (s) return s.key;
  }
  return (subjectsMeta[0] && subjectsMeta[0].key) || 'mathe';
}

async function setMyDefaultSubject(value) {
  const subjectId = value ? parseInt(value) : null;
  try {
    await fetch('/api/set-default-subject', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ subjectId })
    });
  } catch {}
  if (me) me.defaultSubjectId = subjectId;
  const barSubj = document.getElementById('bar-default-subject');
  if (barSubj) barSubj.value = subjectId != null ? String(subjectId) : '';
  renderHalbjahr();
  // Der LZK-Reiter zieht mit: ist er offen, springt seine Fach-Auswahl gleich um,
  // sonst beim naechsten Oeffnen (lzkUeOeffnen).
  _lzkUeFach = null;
  const lzkView = document.getElementById('view-lzk');
  if (lzkView && lzkView.style.display !== 'none') { lzkUeFachAuswahl(); renderLzkUebersicht(); }
}

function escHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}

function safeJSON(s) {
  if (!s) return {};
  if (typeof s === 'object') return s; // already parsed
  try { return JSON.parse(s); } catch { return {}; }
}

// ══ Helpers ═══════════════════════════════════════════════════════════════════
// Modal-Handling zentral, damit alle Dialoge dieselbe Tastaturbedienung haben:
// Fokus wandert in den Dialog, Escape schliesst, danach zurueck zum Ausloeser.
// Ohne das war ein Dialog per Tastatur praktisch nicht bedienbar - der Fokus blieb
// im Hintergrund und es gab keine Moeglichkeit, ausser mit der Maus zu schliessen.
let _modalReturnFocus = null;

// ── Rückmeldungen (Nutzerwunsch 2026-12-04) ──────────────────────────────────
// Statt alert()/confirm() - graue Systemfenster, die auf dem iPad alles anhalten:
//  meldung(text, art)  art 'fehler' oder 'info' (Vorgabe). Ein Fehler steht im offenen Fenster
//    über den Knöpfen (die Eingaben bleiben, er geht beim nächsten Tippen in ein Feld weg); ohne
//    offenes Fenster - und bei Infos immer - unten als Hinweis. Kurze Infos gehen nach 5 s von
//    selbst, Fehler und längere/mehrzeilige Texte bleiben bis ✕.
//  rueckfrage(text, { ja, gefahr })  eigenes Fenster, liefert ein Promise mit true/false.
//    Erste Zeile bzw. bis zum ersten "?" = Frage, der Rest = Erklärung. gefahr: roter Knopf,
//    der Fokus steht dann auf "Abbrechen". Escape/Tippen daneben = Abbrechen.
//  hinweisMitKnopf(text, knopfText, aktion)  unten wie eine Info, mit einem Knopf davor (z.B.
//    "↩ Rückgängig", 2026-12-20); bleibt 12 s, der Knopf wirkt einmal und schließt den Hinweis.
// In den Tests (tests/lib/seite_im_test.js) landen meldung/rueckfrage weiter bei kontext.alert/confirm.
const HINWEIS_DAUER_MS = 5000, HINWEIS_KNOPF_DAUER_MS = 12000, HINWEISE_MAX = 4;
function meldung(text, art = 'info') {
  const t = String(text == null ? '' : text);
  if (art === 'fehler') {
    const offen = [...document.querySelectorAll('.overlay.open')].filter(o => o.id !== 'modal-frage');
    const box = offen.length ? offen[offen.length - 1].querySelector('.modal') : null;
    if (box) { meldungImFenster(box, t); return; }
  }
  const h = hinweisZeigen((art === 'fehler' ? '⚠ ' : '') + t, art);
  if (h && art !== 'fehler' && !t.includes('\n') && t.length <= 120) setTimeout(() => h.remove(), HINWEIS_DAUER_MS);
}
function hinweisMitKnopf(text, knopfText, aktion) {
  const h = hinweisZeigen(String(text == null ? '' : text), 'info', { text: knopfText, aktion });
  if (h) setTimeout(() => h.remove(), HINWEIS_KNOPF_DAUER_MS);
  return h;
}
// Baut einen Hinweis unten in #hinweise (höchstens HINWEISE_MAX, die ältesten gehen) und liefert
// ihn - oder null ohne Leiste. knopf: { text, aktion } vor dem ✕.
function hinweisZeigen(t, art, knopf) {
  const leiste = document.getElementById('hinweise');
  if (!leiste) return null;
  const h = document.createElement('div');
  h.className = 'hinweis' + (art === 'fehler' ? ' hinweis-fehler' : '');
  h.setAttribute('role', art === 'fehler' ? 'alert' : 'status');
  const inhalt = document.createElement('div');
  inhalt.className = 'hinweis-text';
  inhalt.textContent = t;
  const teile = [inhalt];
  if (knopf) {
    const k = document.createElement('button');
    k.type = 'button'; k.className = 'hinweis-knopf'; k.textContent = knopf.text;
    let benutzt = false;   // wirkt genau einmal, auch bei schnellem Doppeltippen
    k.addEventListener('click', () => { if (benutzt) return; benutzt = true; h.remove(); knopf.aktion(); });
    teile.push(k);
  }
  const zu = document.createElement('button');
  zu.type = 'button'; zu.className = 'hinweis-zu'; zu.textContent = '✕';
  zu.setAttribute('aria-label', 'Hinweis schließen');
  zu.addEventListener('click', () => h.remove());
  teile.push(zu);
  h.append(...teile);
  leiste.appendChild(h);
  while (leiste.children.length > HINWEISE_MAX) leiste.firstElementChild.remove();
  return h;
}
function meldungImFenster(box, t) {
  let m = box.querySelector('.modal-meldung');
  if (!m) {
    m = document.createElement('div');
    m.className = 'msg err modal-meldung';
    m.setAttribute('role', 'alert');
    const knoepfe = box.querySelector('.modal-actions');
    if (knoepfe) knoepfe.parentNode.insertBefore(m, knoepfe); else box.appendChild(m);
    box.addEventListener('input', () => m.remove(), { once: true });
  }
  m.textContent = '⚠ ' + t;
  m.scrollIntoView({ block: 'nearest' });
}
function rueckfrageTeile(text) {
  const t = String(text == null ? '' : text);
  const absatz = t.indexOf('\n\n');
  if (absatz >= 0) return { titel: t.slice(0, absatz), erkl: t.slice(absatz + 2) };
  const m = t.match(/^([^?\n]*\?)\s+([\s\S]+)$/);
  return m ? { titel: m[1], erkl: m[2] } : { titel: t, erkl: '' };
}
let _rueckfrage = null;   // { fertig(wert) } solange das Fenster offen ist
function rueckfrage(text, { ja = 'OK', gefahr = false } = {}) {
  if (_rueckfrage) _rueckfrage.fertig(false);   // eine noch offene Frage gilt als abgebrochen
  const { titel, erkl } = rueckfrageTeile(text);
  document.getElementById('frage-titel').textContent = titel;
  const e = document.getElementById('frage-text');
  e.textContent = erkl;
  e.style.display = erkl ? '' : 'none';
  const knopf = document.getElementById('frage-ja');
  knopf.textContent = ja;
  knopf.className = 'btn-act ' + (gefahr ? 'btn-red' : 'btn-blue');
  const vorher = _modalReturnFocus;   // gehoert zum Fenster darunter, falls eins offen ist
  return new Promise(aufloesen => {
    _rueckfrage = { fertig: wert => {
      _rueckfrage = null;
      closeModal('modal-frage');
      _modalReturnFocus = vorher;
      aufloesen(!!wert);
    } };
    openModal('modal-frage');
    document.getElementById(gefahr ? 'frage-nein' : 'frage-ja').focus();
  });
}
function rueckfrageAntwort(ja) { if (_rueckfrage) _rueckfrage.fertig(ja); }

function openModal(id) {
  const el = document.getElementById(id);
  if (!el) return;
  _modalReturnFocus = document.activeElement;
  el.querySelectorAll('.modal-meldung').forEach(m => m.remove());
  el.classList.add('open');
  const box = el.querySelector('.modal');
  if (box) {
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    const title = box.querySelector('.modal-title');
    if (title) {
      if (!title.id) title.id = id + '-title';
      box.setAttribute('aria-labelledby', title.id);
    }
    if (!box.hasAttribute('tabindex')) box.setAttribute('tabindex', '-1');
    // Erstes sinnvoll bedienbares Element fokussieren, sonst den Dialog selbst.
    const first = box.querySelector('input:not([type=hidden]):not([disabled]), select, textarea, button');
    (first || box).focus();
  }
}

function closeModal(id) {
  // Rückfrage per Escape oder Tippen daneben zu: gilt als "Abbrechen".
  if (id === 'modal-frage' && _rueckfrage) { _rueckfrage.fertig(false); return; }
  const el = document.getElementById(id);
  if (!el) return;
  el.querySelectorAll('.modal-meldung').forEach(m => m.remove());
  el.classList.remove('open');
  if (_modalReturnFocus && document.contains(_modalReturnFocus)) _modalReturnFocus.focus();
  _modalReturnFocus = null;
}

// Speichern-Knöpfe in Fenstern: onclick="einmal(this, submitX)". Bis die Antwort da ist, ist der Knopf
// gesperrt - doppeltes Tippen am iPad legte sonst denselben Termin zweimal an (2026-12-23).
async function einmal(knopf, aufgabe) {
  if (knopf.disabled) return;
  knopf.disabled = true;
  try {
    await aufgabe();
  } catch (e) {
    console.error(e);
    meldung('Das hat nicht geklappt – bitte prüfe die Verbindung und versuch es noch einmal.', 'fehler');
  } finally { knopf.disabled = false; }
}

// Schickt eine Änderung an den Server. Gespeichert: die Antwort (wahr - wer etwas daraus zeigt, liest
// sie). Sonst false: der Grund steht als Meldung da und die Anzeige bleibt, wie sie war (bis
// 2026-12-23 sah ein Fehlschlag an mehreren Stellen wie Erfolg aus).
async function sendeOderMelde(url, body, fehler = 'Das hat nicht geklappt.', methode = 'POST') {
  let r;
  try {
    r = await fetch(url, body === undefined ? { method: methode }
      : { method: methode, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  } catch { meldung(fehler + ' Bitte prüfe die Verbindung.', 'fehler'); return false; }
  if (r.ok) return r;
  const d = await r.json().catch(() => ({}));
  meldung(d.error || fehler, 'fehler');
  return false;
}

function showMsg(id, text, type) {
  const el = document.getElementById(id);
  el.innerHTML = `<div class="msg ${type}">${text}</div>`;
}

// Tippen neben ein Fenster schliesst es nur, wenn es KEINE Eingabefelder hat (Nutzerwunsch
// 2026-12-02): am iPad tippt man daneben, um die Tastatur wegzubekommen - dabei ging das
// Buchungsfenster samt Eingaben verloren. Fenster mit Eingaben (auch Haken, Auswahllisten,
// spaeter hineingerenderte) schliessen nur noch "Abbrechen" und Escape. Reine Info-Fenster
// gehen weiter auch per Tippen daneben zu.
function overlayKlick(e) {
  const el = e.currentTarget;
  if (e.target !== el) return;
  if (el.querySelector('input:not([type=hidden]), textarea, select')) return;
  closeModal(el.id);
}
