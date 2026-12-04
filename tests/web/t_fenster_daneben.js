// Tippen neben ein Fenster (Nutzerwunsch 2026-12-02): am iPad ging das Buchungsfenster samt
// Eingaben verloren, wenn man daneben tippte (z.B. um die Tastatur wegzubekommen). Fenster mit
// Eingabefeldern schliessen seither nur "Abbrechen"/Escape; reine Info-Fenster weiter auch daneben.
const { lies } = require('../lib/quelle');
const { ladeSeite } = require('../lib/seite_im_test');
let ok = 0;
const pruefe = (n, b, e) => { if (!b) { console.error('FAIL: ' + n + (e !== undefined ? '\n      ' + JSON.stringify(e) : '')); process.exit(1); } ok++; console.log('OK  ' + n); };

const html = lies('public/index.html');
const markup = html.replace(/<script[\s\S]*?<\/script>/g, '');
const fenster = markup.split('<div class="overlay" id="').slice(1).map(t => {
  const id = t.slice(0, t.indexOf('"'));
  return { id, inhalt: t };
});

// Seite laden, closeModal mitschneiden.
const seite = ladeSeite();
seite.kontext.__zu = [];
seite.lauf(`var __closeEcht = closeModal; closeModal = function (id) { __zu.push(id); return __closeEcht(id); };`);
const zu = () => seite.kontext.__zu;
// Ein Fenster-Element: hat es (gerade) Eingabefelder?
const el = (id, mitEingaben) => ({ id, querySelector: sel => (mitEingaben && /input|textarea|select/.test(sel)) ? {} : null });
const klick = (ziel, aktuell) => seite.lauf('overlayKlick(__werte.e)', { e: { target: ziel, currentTarget: aktuell } });

const buchen = el('modal-cal-book', true);
klick(buchen, buchen);
pruefe('F1 Buchungsfenster (mit Eingaben): Tippen daneben schliesst NICHT', zu().length === 0, zu());
const info = el('modal-hj-detail', false);
klick(info, info);
pruefe('F2 Info-Fenster ohne Eingaben: Tippen daneben schliesst es', zu().join() === 'modal-hj-detail', zu());
klick({ id: 'innen' }, el('modal-hj-detail', false));
pruefe('F3 Tippen IM Fenster schliesst nichts', zu().length === 1, zu());
// Die Pruefung laeuft beim Tippen - spaeter hineingerenderte Haken (z.B. "Bitte neu buchen") zaehlen.
seite.lauf('var __gefragt = []');
const storno = { id: 'modal-storno', querySelector: sel => { seite.kontext.__gefragt.push(sel); return {}; } };
klick(storno, storno);
pruefe('F4 gesucht wird nach sichtbaren Eingaben, Auswahllisten und Textfeldern - zur Klickzeit',
  zu().length === 1 && seite.kontext.__gefragt.join() === 'input:not([type=hidden]), textarea, select', seite.kontext.__gefragt);

pruefe('F5 alle Fenster haengen an overlayKlick, das alte "daneben = zu" ist weg',
  html.includes(`document.querySelectorAll('.overlay').forEach(el => el.addEventListener('click', overlayKlick));`)
  && !/if \(e\.target\s*===\s*el\) el\.classList\.remove\('open'\)/.test(html));
// Wer nicht mehr daneben tippen kann, braucht einen Knopf zum Schliessen.
// Eigene Knoepfe: "Bitte neu buchen" schliesst "Okay", die Rueckfrage (2026-12-04) "Abbrechen" ueber
// rueckfrageAntwort(false) - das beantwortet die offene Frage mit nein und schliesst.
const ohneKnopf = fenster.filter(f => !f.inhalt.includes(`closeModal('${f.id}')`) && !['modal-nachbuchen', 'modal-frage'].includes(f.id)).map(f => f.id);
pruefe('F6 jedes Fenster hat "Abbrechen"/Schliessen (das Schueler-Fenster "Bitte neu buchen" schliesst "Okay", die Rueckfrage "Abbrechen")',
  fenster.length >= 20 && ohneKnopf.length === 0 && html.includes(`onclick="nachbuchenGesehen(false)">Okay</button>`)
  && html.includes(`id="frage-nein" onclick="rueckfrageAntwort(false)">Abbrechen</button>`), ohneKnopf);
pruefe('F7 das Buchungsfenster der Schueler:innen hat Eingaben (bleibt also offen)',
  /<input\b/.test(fenster.find(f => f.id === 'modal-cal-book').inhalt.split('<div class="overlay"')[0]));

console.log('\n' + ok + ' Pruefungen bestanden.');
