// Ranglisten: Startseite (Schüler:innen, ohne Namen anderer) und Flammen-Rangliste der
// Lernbegleitungen unter "Übersichten".

// ── Ranglisten (Startseite) ──────────────────────────────────────────────────
// Lange Listen werden gekuerzt (Nutzerwunsch 2026-10-04): die ersten LB_TOP Plaetze,
// dazu die eigene Zeile mit LB_UMFELD Plaetzen davor und danach, dazwischen "⋯", am
// Ende "… und N weitere". Gleichstand = gleicher Platz: 3x 13 % sind alle "4.", danach
// geht es mit "7." weiter (vorher bekam ein Gleichstand zufaellig verschiedene Plaetze).
const LB_TOP = 10;
const LB_UMFELD = 2;

// Welche Zeilen einer Rangliste mit `anzahl` Eintraegen zu sehen sind (Indizes,
// aufsteigend). `ich` = Index der eigenen Zeile, -1 wenn man nicht darin steht (etwa
// als Lernbegleitung). Eine einzelne versteckte Zeile wird gezeigt statt "⋯".
function lbAuswahl(anzahl, ich, top = LB_TOP, umfeld = LB_UMFELD) {
  const sicht = new Set();
  for (let i = 0; i < Math.min(top, anzahl); i++) sicht.add(i);
  if (ich >= 0) {
    for (let i = Math.max(0, ich - umfeld); i <= Math.min(anzahl - 1, ich + umfeld); i++) sicht.add(i);
  }
  const liste = [...sicht].sort((a, b) => a - b);
  for (let k = 0; k < liste.length - 1; k++) {
    if (liste[k + 1] - liste[k] === 2) sicht.add(liste[k] + 1);
  }
  if (liste.length && anzahl - 1 - liste[liste.length - 1] === 1) sicht.add(anzahl - 1);
  return [...sicht].sort((a, b) => a - b);
}

// Plaetze zu einer bereits sortierten Liste von Vergleichswerten: gleicher Wert =
// gleicher Platz ("Wettkampf-Zaehlung": 1, 2, 3, 4, 4, 4, 7).
function lbPlaetze(werte) {
  const platz = [];
  werte.forEach((w, i) => platz.push(i > 0 && w === werte[i - 1] ? platz[i - 1] : i + 1));
  return platz;
}

function lbRangSymbol(platz) {
  return platz === 1 ? '🥇' : platz === 2 ? '🥈' : platz === 3 ? '🥉' : `${platz}.`;
}

// Quote in ganzen Prozent, wie sie angezeigt wird (null = nichts erreichbar).
function lbQuote(s) {
  return s.ownMax ? Math.min(100, Math.round(s.pokale / s.ownMax * 100)) : null;
}

// Nach Quote sortiert - nach dem ANGEZEIGTEN Wert, damit Gleichstaende beieinander
// stehen; wer (noch) nichts erreichen kann ("–"), steht am Ende.
function lbNachQuote(rows) {
  const schluessel = s => (lbQuote(s) === null ? -1 : lbQuote(s));
  const genau = s => (s.ownMax ? s.pokale / s.ownMax : 0);
  return [...rows].sort((a, b) => (schluessel(b) - schluessel(a)) || (genau(b) - genau(a)));
}

// Eine Rangliste als HTML. `wert(s)` = Text rechts, `balken(s)` = Fuellung 0-100,
// `schluessel(s)` = Vergleichswert fuer den Platz, `farbe(p)` = Balkenfarbe. Die eigene Zeile
// traegt `ich: true` - Namen schickt der Server Schueler:innen seit 2026-12-09 nicht mehr.
function ranglisteHtml(liste, { wert, balken, schluessel, farbe }) {
  const ich = liste.findIndex(s => s.ich === true);
  const platz = lbPlaetze(liste.map(schluessel));
  const zeilen = [];
  let vorher = -1;
  for (const i of lbAuswahl(liste.length, ich)) {
    if (i - vorher > 1) zeilen.push('<div class="lb-row lb-luecke" aria-hidden="true">⋯</div>');
    const s = liste[i];
    const istIch = i === ich;
    const bar = Math.min(100, balken(s));
    zeilen.push(`<div class="lb-row${istIch ? ' lb-me' : ''}">
          <span class="lb-rank">${lbRangSymbol(platz[i])}</span>
          <span class="lb-name">${istIch ? '<strong>Du</strong>' : '–'}</span>
          <div class="lb-mini-bar"><div class="lb-mini-fill" style="width:${bar}%;background:${farbe(bar)};"></div></div>
          <span class="lb-val">${wert(s)}</span>
        </div>`);
    vorher = i;
  }
  const rest = liste.length - 1 - vorher;
  if (rest > 0) zeilen.push(`<div class="lb-mehr">… und ${rest} weitere</div>`);
  return zeilen.join('');
}

// "2627_1" -> "1. Halbjahr 2026/27" (Unbekanntes bleibt, wie es ist).
function hjText(hj) {
  const m = /^(\d{2})(\d{2})_([12])$/.exec(String(hj || ''));
  return m ? `${m[3]}. Halbjahr 20${m[1]}/${m[2]}` : String(hj || '');
}

// "Meine Flammen" zeigt seit 2026-10-05 genau die Zahlen der Rangliste (`ich` aus
// /api/leaderboard): Lerntheken absolut, LZK und Talks im laufenden Halbjahr. Ohne
// `ich` (aelterer Server, keine eigene Zeile) bleiben die Gesamtwerte `gesamt`.
// Liefert { imHj, earned, max, teile: [[Symbol, Name, erreicht, erreichbar], ...] }.
function meineFlammen(ich, gesamt, faecher) {
  if (!ich || !ich.teile) return { imHj: false, earned: gesamt.earned, max: gesamt.max, teile: gesamt.teile };
  const t = ich.teile;
  const zahl = (x, k) => (x && x[k]) || 0;
  return { imHj: true, earned: ich.pokale || 0, max: ich.ownMax || 0, teile: [
    ['📚', 'Mathe-Lerntheken (gesamt)', zahl(t.lerntheken, 'earned'), zahl(t.lerntheken, 'max')],
    ['🎓', 'LZK', zahl(t.lzk, 'earned'), zahl(t.lzk, 'max')],
    ...faecher.map(subj => {
      const f = (t.talks || {})[subj.key];
      return ['🗣️', subj.name + '-Talks', zahl(f, 'earned'), zahl(f, 'max')];
    }),
    // Fachbuero-Flammen (2026-12-02) sind Bonus - nur, wenn es welche gibt.
    ...(zahl(t.fabue, 'earned') ? [['📘', 'Fachbüro-Bonus', zahl(t.fabue, 'earned'), 0, true]] : []),
  ] };
}

// ── Flammen-Rangliste für Lernbegleitungen (Nutzerwunsch 2026-12-09) ─────────────────────
// Dritter Teil unter „📊 Übersichten“. Dieselbe Rechnung wie die beiden Ranglisten auf der
// Startseite der Schüler:innen (/api/leaderboard: Lerntheken gesamt, LZK, Talks und Fachbüro-🔥
// im Halbjahr, nur das eigene Tandem) - hier mit Namen, ganzer Liste und Aufschlüsselung. Die
// Reihenfolge wählt man wie die beiden Listen der Schüler:innen: nach Flammen oder nach Quote.
// Eine Zeile antippen öffnet das Personen-Fenster im selben Halbjahr.
let flDaten = null;       // Antwort von /api/leaderboard (für Lernbegleitungen mit Namen und Teilen)
let flHalbjahr = null;    // gewähltes Halbjahr - null: das laufende (wählt der Server)
let flNach = 'flammen';   // Reihenfolge: 'flammen' | 'quote'
let _flLauf = 0;          // spät eintreffende Antworten einer früheren Wahl verfallen

async function flammenHolen(hj) {
  const r = await fetch('/api/leaderboard' + (hj ? '?halbjahr=' + encodeURIComponent(hj) : ''));
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const d = await r.json();
  if (!d || !Array.isArray(d.rows)) throw new Error('keine Rangliste');
  return d;
}
// Zeilen in der gewählten Reihenfolge, je mit Platz - Gleichstand = gleicher Platz, die Quote
// zählt mit dem angezeigten (gerundeten) Wert, beides wie auf der Startseite.
function flammenReihe(rows, nach) {
  const liste = nach === 'quote' ? lbNachQuote(rows) : [...rows].sort((a, b) => (b.pokale || 0) - (a.pokale || 0));
  const wert = nach === 'quote' ? (s => (lbQuote(s) === null ? -1 : lbQuote(s))) : (s => s.pokale || 0);
  const platz = lbPlaetze(liste.map(wert));
  return liste.map((s, i) => ({ s, platz: platz[i] }));
}
// Fächer mit Talk-Spalte: nur, wo im Tandem Talks zählen (dann schickt der Server je Person einen
// Eintrag) - in der Reihenfolge der Fächer.
function flammenFaecher(rows) {
  return angebotsFaecher().filter(f => rows.some(r => r.teile && r.teile.talks && r.teile.talks[f.key]));
}
async function loadFlammen(hj) {
  if (!me || me.role !== 'admin') return;   // nur Lernbegleitungen (Schüler:innen: ohne Namen)
  if (hj !== undefined) flHalbjahr = hj || null;
  // Die Wahl gleich festhalten: eine zweite Wahl während des Ladens ändert flHalbjahr.
  const wunsch = flHalbjahr, lauf = ++_flLauf;
  const el = document.getElementById('fl-content');
  if (el) el.innerHTML = '<div style="padding:20px;color:var(--md-on-surface-variant);">Lade…</div>';
  let d = null;
  try { await loadSubjectsMeta(); d = await flammenHolen(wunsch); } catch (e) { d = null; }
  if (lauf !== _flLauf) return;
  flDaten = d;
  if (d && d.halbjahr) flHalbjahr = d.halbjahr;
  const sel = document.getElementById('fl-select');
  if (sel) {
    const hjs = d ? ((d.halbjahre && d.halbjahre.length) ? d.halbjahre : [d.halbjahr]).filter(Boolean) : [];
    sel.innerHTML = hjs.length ? hjs.map(h => `<option value="${escHtml(h)}">${escHtml(hjText(h))}</option>`).join('') : '<option value="">–</option>';
    if (d && d.halbjahr) sel.value = d.halbjahr;
  }
  renderFlammen();
}
function flammenNach(nach) {
  flNach = nach === 'quote' ? 'quote' : 'flammen';
  renderFlammen();
}
function renderFlammen() {
  const el = document.getElementById('fl-content');
  if (!el) return;
  const d = flDaten;
  if (!d) { el.innerHTML = '<div style="color:var(--md-error);font-size:13px;">Die Rangliste ließ sich nicht laden.</div>'; return; }
  if (!d.rows.length) { el.innerHTML = '<div style="color:var(--md-on-surface-variant);font-size:13px;">Keine Schüler:innen im Tandem.</div>'; return; }
  const dash = '<span style="color:var(--md-on-surface-variant);">–</span>';
  const faecher = flammenFaecher(d.rows);
  const mitBonus = d.rows.some(r => r.teile && r.teile.fabue && r.teile.fabue.earned);
  const teil = t => (t && (t.earned || t.max)) ? `${t.earned}<span class="fl-von">/${t.max}</span>` : dash;
  const knopf = (nach, text) => `<button type="button" class="subject-btn${flNach === nach ? ' active' : ''}" aria-pressed="${flNach === nach}" onclick="flammenNach('${nach}')">${text}</button>`;
  const kopf = (nach, text) => `<th class="fl-zahl" onclick="flammenNach('${nach}')" style="cursor:pointer;user-select:none;" title="Rangliste danach">${text}${flNach === nach ? ' ▾' : ''}</th>`;
  const zeilen = flammenReihe(d.rows, flNach).map(({ s, platz }) => {
    const t = s.teile || {};
    const q = lbQuote(s);
    return `<tr style="cursor:pointer;" onclick="personOeffnen(${Number(s.userId)}, null, ${escHtml(JSON.stringify(d.halbjahr))})" title="Alles zu ${escHtml(s.username)}">
        <td class="fl-platz">${lbRangSymbol(platz)}</td>
        <td><strong>${escHtml(s.username)}</strong></td>
        <td class="fl-zahl"><strong>${s.pokale || 0}</strong><span class="fl-von"> von ${s.ownMax || 0}</span></td>
        <td class="fl-zahl">${q === null ? dash : q + ' %'}</td>
        <td class="fl-zahl">${teil(t.lerntheken)}</td>
        <td class="fl-zahl">${teil(t.lzk)}</td>${faecher.map(f => `
        <td class="fl-zahl">${teil((t.talks || {})[f.key])}</td>`).join('')}${mitBonus ? `
        <td class="fl-zahl">${t.fabue && t.fabue.earned ? '+' + t.fabue.earned : dash}</td>` : ''}
      </tr>`;
  }).join('');
  el.innerHTML = `<div class="fl-nach" role="group" aria-label="Reihenfolge"><span class="hjd-klein">Rangliste nach:</span>${knopf('flammen', '🔥 Flammen')}${knopf('quote', '% Quote')}</div>
    <div class="hjd-klein" style="margin:0 0 8px;line-height:1.5;">Dieselben Zahlen wie in den Ranglisten auf der Startseite der Schüler:innen – dort ohne Namen, die eigene Zeile heißt „Du“. Gezählt: Lerntheken gesamt, LZK, Talks und Fachbüro-🔥 im ${escHtml(hjText(d.halbjahr))}; je Teil erreicht/erreichbar, Fachbüro-🔥 sind Bonus. Zeile antippen: alles zu der Person.</div>
    <div class="tbl-wrap"><table class="fl-tabelle">
      <thead><tr><th>Platz</th><th>Name</th>${kopf('flammen', '🔥 Flammen')}${kopf('quote', 'Quote')}<th class="fl-zahl">📚 Lerntheken</th><th class="fl-zahl">🎓 LZK</th>${faecher.map(f => `<th class="fl-zahl">🗣️ ${escHtml(f.name)}-Talks</th>`).join('')}${mitBonus ? '<th class="fl-zahl">📘 FaBü-Bonus</th>' : ''}</tr></thead>
      <tbody>${zeilen}</tbody>
    </table></div>`;
}
