// Lernstand: Was in der Lerntheke (iframe) bearbeitet wird, kommt hier an und geht auf den Server.
// Das iframe schreibt zuerst in den Speicher dieses Geräts (localStorage, Schlüssel lerntheke_*) und
// meldet dann SAVE_PROGRESS (start.js). Regeln seit 2026-12-23:
//  - Der Speicher gehört EINER Person (_lt_person). Meldet sich jemand anderes an, wird er geleert - vorher
//    landete auf einem geteilten iPad der Stand der einen Person im Konto der nächsten, wenn niemand
//    abgemeldet hatte.
//  - Was noch nicht auf dem Server ist, steht in _lt_offen. Nur dafür zählt der Stand dieses Geräts, für
//    alles andere der vom Server. Offenes wird nachgereicht - alle 15 s, sobald die Verbindung wieder da
//    ist, und nach dem nächsten Anmelden derselben Person.
//  - Klappt das Speichern nicht, steht es unten auf der Seite (vorher nur in der Konsole).
const LS_PERSON = '_lt_person', LS_OFFEN = '_lt_offen';
const LERNSTAND_NOCHMAL_MS = 15000;
let _lsLaeuft = null, _lsUhr = null;
let _lsHinweis = null;   // { art, el } - solange etwas nicht gespeichert werden konnte

function lernstandOffen() {
  try { const a = JSON.parse(localStorage.getItem(LS_OFFEN) || '[]'); return Array.isArray(a) ? a : []; } catch { return []; }
}
function lernstandOffenSetzen(schluessel) {
  if (schluessel.length) localStorage.setItem(LS_OFFEN, JSON.stringify(schluessel)); else localStorage.removeItem(LS_OFFEN);
}
function lernstandSchluessel() { return Object.keys(localStorage).filter(k => k.startsWith('lerntheke_')); }
function lernstandLeeren() {
  [...lernstandSchluessel(), LS_OFFEN, LS_PERSON, '_kurs', '_lastLt', 'lastLerntheke'].forEach(k => localStorage.removeItem(k));
}

// Nach dem Anmelden (neuAngemeldet) und beim Laden der Seite mit laufender Anmeldung.
function lernstandZuordnen(neuAngemeldet) {
  const person = localStorage.getItem(LS_PERSON), ich = String(me.userId);
  if (person !== ich) {
    // Speicher von vor dem 2026-12-23 (ohne Person): gehört nur sicher dazu, wenn die Anmeldung noch läuft.
    if (person || neuAngemeldet) lernstandLeeren();
    else lernstandOffenSetzen(lernstandSchluessel().filter(k => !/_i\d+$/.test(k)));
    localStorage.setItem(LS_PERSON, ich);
  }
  if (me.role === 'student' && !me.mustChangePassword && lernstandOffen().length) lernstandSenden();
}

// Eine Änderung aus dem iframe. Nur Schüler:innen haben einen Lernstand - in der "Ansicht von …" der
// Lernbegleitung wird nichts gespeichert.
function lernstandMerken(key, value) {
  if (!me || me.role !== 'student' || !String(key).startsWith('lerntheke_')) return;
  if (localStorage.getItem(key) !== value) localStorage.setItem(key, value);
  const offen = lernstandOffen();
  if (!offen.includes(key)) lernstandOffenSetzen([...offen, key]);
  return lernstandSenden();
}

// Schickt alles Offene nacheinander, je Schlüssel den neuesten Wert. Liefert true, wenn danach alles auf
// dem Server ist. Es läuft immer nur ein Durchgang - sonst könnten sich zwei Stände überholen.
function lernstandSenden() {
  if (!_lsLaeuft) _lsLaeuft = lernstandAbarbeiten().finally(() => { _lsLaeuft = null; });
  return _lsLaeuft;
}
async function lernstandAbarbeiten() {
  clearTimeout(_lsUhr);
  const schief = new Map();
  for (;;) {
    const key = lernstandOffen().find(k => !schief.has(k));
    if (!key) break;
    const value = localStorage.getItem(key);
    if (value !== null) {
      const ergebnis = await lernstandSpeichern(key, value);
      if (ergebnis !== 'ok') {
        schief.set(key, ergebnis);
        if (ergebnis === 'fehler') continue;   // der Server mag nur diesen einen nicht - die anderen gehen vor
        break;
      }
    }
    // Währenddessen weitergearbeitet? Dann bleibt der Schlüssel offen und kommt gleich noch einmal dran.
    if (localStorage.getItem(key) === value) lernstandOffenSetzen(lernstandOffen().filter(k => k !== key));
  }
  if (schief.size) { lernstandFehler([...schief.values()].pop()); return false; }
  if (_lsHinweis) {
    if (_lsHinweis.el) _lsHinweis.el.remove();
    _lsHinweis = null;
    meldung('✓ Dein Stand ist jetzt gespeichert.');
  }
  return true;
}
// 'ok' | 'anmeldung' (Sitzung abgelaufen) | 'andere' (in einem anderen Tab hat sich jemand anderes
// angemeldet) | 'fehler' (Server lehnt ab) | 'verbindung'
async function lernstandSpeichern(key, value) {
  if (!me) return 'anmeldung';
  try {
    const r = await fetch('/api/progress', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key, value, userId: me.userId })
    });
    return r.ok ? 'ok' : r.status === 401 ? 'anmeldung' : r.status === 409 ? 'andere' : 'fehler';
  } catch { return 'verbindung'; }
}
function lernstandFehler(art) {
  if (art === 'andere') lernstandOffenSetzen([]);   // der Speicher gehört inzwischen der anderen Person
  if (art === 'fehler' || art === 'verbindung') _lsUhr = setTimeout(lernstandSenden, LERNSTAND_NOCHMAL_MS);
  const gruppe = art === 'verbindung' ? 'fehler' : art;
  if (_lsHinweis && _lsHinweis.art === gruppe) return;   // steht schon da (oder wurde weggetippt)
  if (_lsHinweis && _lsHinweis.el) _lsHinweis.el.remove();
  const neuLaden = text => ({ text, aktion: () => location.reload() });
  _lsHinweis = { art: gruppe, el:
    art === 'anmeldung' ? hinweisZeigen('⚠ Du bist nicht mehr angemeldet. Dein letzter Stand ist auf diesem Gerät gemerkt – '
      + 'melde dich hier wieder an, dann wird er gespeichert.', 'fehler', neuLaden('Neu anmelden'))
    : art === 'andere' ? hinweisZeigen('⚠ Auf diesem Gerät ist inzwischen jemand anderes angemeldet. Hier wird nichts mehr gespeichert.',
      'fehler', neuLaden('Seite neu laden'))
    : hinweisZeigen('⚠ Dein letzter Stand ist noch nicht gespeichert. Er ist auf diesem Gerät gemerkt und wird von selbst '
      + 'nachgereicht – lass die Seite am besten offen.', 'fehler') };
}

// Was zählt, wenn Server und Gerät beide etwas haben und das Gerät noch nicht gespeichert hat:
// erledigte Stationen zusammen, Abgaben und Eingaben vom Gerät.
function lernstandMischen(key, server, geraet) {
  if (geraet === null || geraet === undefined) return server;
  try {
    const s = JSON.parse(server || '[]'), g = JSON.parse(geraet);
    if (Array.isArray(s) && Array.isArray(g)) return JSON.stringify([...new Set([...s, ...g])]);
    if (key.includes('_abgabe_')) return JSON.stringify({ ...s, ...g });
  } catch { /* unlesbar - dann der Stand des Geräts */ }
  return geraet;
}
// Der gültige Wert eines Schlüssels aus den Daten von /api/progress (Startseite).
function lernstandWert(key, daten) {
  if (lernstandOffen().includes(key)) return lernstandMischen(key, daten[key], localStorage.getItem(key));
  return daten[key] || localStorage.getItem(key);
}

// Legt den Stand vom Server für das iframe bereit. false = er ließ sich nicht laden.
async function lernstandHolen() {
  await lernstandSenden();   // erst nachreichen - sonst käme gleich der ältere Stand zurück
  let daten;
  try {
    const r = await fetch('/api/progress');
    if (!r.ok) { if (r.status === 401) lernstandFehler('anmeldung'); return false; }
    daten = await r.json();
  } catch { return false; }
  const offen = lernstandOffen();
  Object.entries(daten).forEach(([k, v]) =>
    localStorage.setItem(k, offen.includes(k) ? lernstandMischen(k, v, localStorage.getItem(k)) : v));
  return true;
}
// Sagt der Lerntheke im iframe, dass der Stand bereitliegt - erst danach speichert sie. Ließ er sich nicht
// laden, bleibt sie gesperrt: sonst überschriebe die erste erledigte Station alles, was auf dem Server steht.
async function lernstandInsFrame(frame, lt, geladen, nochmal) {
  await new Promise(r => setTimeout(r, 100));   // das iframe muss sein Skript fertig haben
  if (!frame.contentWindow) return;
  if (!(await geladen)) {
    if (!_lsHinweis || _lsHinweis.art !== 'anmeldung')
      hinweisZeigen('⚠ Dein Stand ließ sich nicht laden. Bitte prüfe die Verbindung, bevor du weiterarbeitest.',
        'fehler', { text: 'Nochmal laden', aktion: nochmal });
    return;
  }
  localStorage.setItem('_kurs', lt ? effectiveKurs(lt.key) : (me?.kurs || 'E'));
  frame.contentWindow.postMessage({ type: 'RELOAD_PROGRESS' }, '*');
}
