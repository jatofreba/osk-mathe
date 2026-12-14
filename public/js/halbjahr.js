// Halbjahr-Übersicht (Lernbegleitung) und "Mein Halbjahr" (Schüler:innen).

// ── Schüler:innen-Übersicht nach Halbjahr (Admin) ─────────────────────────────
let hjData = { halbjahre: [], students: [] };
let hjSelected = null;

async function loadHalbjahr() {
  const el = document.getElementById('hj-content');
  if (el) el.innerHTML = '<div style="padding:20px;color:var(--md-on-surface-variant);">Lade…</div>';
  await hjDatenHolen();
  const sel = document.getElementById('hj-select');
  if (sel) {
    sel.innerHTML = hjData.halbjahre.length ? hjData.halbjahre.map(h => `<option value="${h}">${h}</option>`).join('') : '<option value="">–</option>';
    if (!hjSelected || !hjData.halbjahre.includes(hjSelected)) hjSelected = hjData.halbjahre[0] || null;
    if (hjSelected) sel.value = hjSelected;
  }
  renderHalbjahr();
}
// Nur die Daten (hjData), ohne zu zeichnen - auch fürs Personen-Fenster (personOeffnen).
async function hjDatenHolen() {
  try {
    if (!ltMeta.length) { const mr = await fetch('/api/lerntheken-meta'); if (mr.ok) ltMeta = await mr.json(); }
    await loadSubjectsMeta();
    if (hjNurEigene()) {
      // Schüler:innen sehen dieselbe Auswertung, aber nur die eigene: /api/my-halbjahr
      // ist genau dieselbe Rechnung mit onlyUid - hier nur in die Form gebracht, die
      // hjDetailHtml() erwartet.
      const r = await fetch('/api/my-halbjahr');
      const d = r.ok ? await r.json() : { halbjahre: [], byHalbjahr: {} };
      hjData = { halbjahre: d.halbjahre || [],
                 students: [{ id: me.userId, username: me.username,
                              subjectKurs: d.subjectKurs || me.subjectKurs || {},
                              byHalbjahr: d.byHalbjahr || {}, formate: d.formate || {} }] };
    } else {
      const r = await fetch('/api/admin/halbjahr-uebersicht');
      hjData = r.ok ? await r.json() : { halbjahre: [], students: [] };
    }
  } catch { hjData = { halbjahre: [], students: [] }; }
}

function hjFmtDate(d) { return d ? new Date(d + 'T00:00:00').toLocaleDateString('de-DE', { day:'2-digit', month:'2-digit', year:'2-digit' }) : ''; }
function hjLtTitle(key) { const lt = ltMeta.find(l => l.key === key || (l.key && key && l.key.split('_v')[0] === String(key).split('_v')[0])); return lt ? lt.title : (key || '–'); }

// Schüler:innen sehen dieselbe Halbjahr-Auswertung wie die Lernbegleitung, nur auf
// den eigenen Account reduziert - also ohne Tabelle über das Tandem.
function hjNurEigene() { return !!me && me.role !== 'admin'; }

// Was die Halbjahr-Übersicht zeigt (Wunsch 2026-12-03): Haken über der Tabelle bzw. über
// „Mein Halbjahr“, je Gerät und Rolle gemerkt. Vorgabe: Talks, FaBü-Teilnahmen und LZK; Stationen
// und andere Formate (z.B. Checkout, zählen nicht als Talk) blendet man bei Bedarf ein. Gilt auch
// fürs Detailfenster. Die Lernberatung (nur Teilnahmen) zeigt immer alles.
// Andere Formate wählt man seit 2026-12-04 JE FACH (Wunsch des Users): z.B. Checkout in Englisch,
// aber nicht in Mathe. Gespeichert als formate[fach][format] = true; die alte, fachübergreifende
// Form formate[format] = true (gab es einen Tag lang) gilt nicht mehr und wird überlesen.
const HJ_ANZEIGE_VORGABE = { talks: true, fabue: true, lzk: true, stationen: false };
function hjAnzeigeSchluessel() { return 'osk_hj_anzeige_' + (hjNurEigene() ? 'schueler' : 'lb'); }
function hjAnzeige() {
  // Ohne Prototyp: Fach- und Formatnamen kommen aus Daten ("constructor" darf ein Format heißen).
  const a = { ...HJ_ANZEIGE_VORGABE, formate: Object.create(null) };
  let g = null;
  try { g = JSON.parse(localStorage.getItem(hjAnzeigeSchluessel()) || 'null'); } catch (e) { g = null; }
  if (!g || typeof g !== 'object') return a;
  Object.keys(HJ_ANZEIGE_VORGABE).forEach(k => { if (typeof g[k] === 'boolean') a[k] = g[k]; });
  if (g.formate && typeof g.formate === 'object') Object.keys(g.formate).forEach(fach => {
    const m = g.formate[fach];
    if (!m || typeof m !== 'object' || Array.isArray(m)) return;
    Object.keys(m).forEach(k => { if (m[k] === true) (a.formate[fach] || (a.formate[fach] = Object.create(null)))[k] = true; });
  });
  return a;
}
function hjFormatAn(a, fach, key) { return !!(a.formate[fach] && a.formate[fach][key]); }
// art: 'talks' | 'fabue' | 'lzk' | 'stationen' | 'f:<format>' (dann mit fach). Wer die Spalte
// ausblendet, nach der gerade sortiert wird, bekommt wieder die Standardreihenfolge - bei einem
// Format erst, wenn es in keinem Fach mehr steht (sortiert wird ohnehin nur, wo die Spalte steht).
function hjAnzeigeSetzen(art, an, fach) {
  const a = hjAnzeige();
  const fmt = art.startsWith('f:') ? art.slice(2) : null;
  if (fmt !== null) {
    if (!fach) return;
    const m = a.formate[fach] || (a.formate[fach] = Object.create(null));
    if (an) m[fmt] = true;
    else { delete m[fmt]; if (!Object.keys(m).length) delete a.formate[fach]; }
  } else a[art] = !!an;
  const spalten = { talks: ['gehalten', 'zugehoert'], fabue: ['fabue'], lzk: ['lzk'], stationen: ['stationen'] };
  const nochIrgendwo = fmt !== null && Object.keys(a.formate).some(f => hjFormatAn(a, f, fmt));
  if (!an && !nochIrgendwo && (hjSort === art || (spalten[art] || []).includes(hjSort))) { hjSort = null; hjSortAb = false; }
  try { localStorage.setItem(hjAnzeigeSchluessel(), JSON.stringify(a)); } catch (e) { /* dann nur bis zum Neuladen */ }
  renderHalbjahr();
}
// Andere Formate gehören zusammen, wenn die Bezeichnung gleich ist (Groß/klein egal).
function hjFormatKey(name) { return String(name || '').trim().toLowerCase(); }
// Einträge einer Person in anderen Formaten im Halbjahr (Vorgabe: das gewählte) und Fach (neueste zuerst).
function hjFormateVon(s, fachKey, hj = hjSelected) { return (((s && s.formate) || {})[hj] || {})[fachKey] || []; }
function hjFormatNamenAus(liste) {
  const m = new Map();
  (liste || []).forEach(f => { const k = hjFormatKey(f.bezeichnung); if (k && !m.has(k)) m.set(k, String(f.bezeichnung).trim()); });
  return [...m].map(([key, name]) => ({ key, name })).sort((x, y) => x.name.localeCompare(y.name, 'de'));
}
// Ein Haken. Werte als JS-String (JSON) im Attribut - eine Format-Bezeichnung darf Anführungszeichen enthalten.
function hjAnwahlBox(art, an, text, titel, fach) {
  return `<label class="hj-anwahl-opt"${titel ? ` title="${escHtml(titel)}"` : ''}>`
    + `<input type="checkbox"${an ? ' checked' : ''} onchange="hjAnzeigeSetzen(${escHtml(JSON.stringify(art))}, this.checked`
    + `${fach ? ', ' + escHtml(JSON.stringify(fach)) : ''})"> ${escHtml(text)}</label>`;
}
// Haken für die anderen Formate eines Fachs - unter dem Fachnamen, nur wenn es dort welche gibt.
function hjFormatAnwahlHtml(subj, namen) {
  if (!namen || !namen.length) return '';
  const a = hjAnzeige();
  return `<div class="hj-anwahl hj-anwahl-fach" role="group" aria-label="Andere Formate in ${escHtml(subj.name)}">
      <span class="hj-anwahl-titel">Andere Formate:</span>
      ${namen.map(f => hjAnwahlBox('f:' + f.key, hjFormatAn(a, subj.key, f.key), '✨ ' + f.name, 'zählt nicht als Talk', subj.key)).join('')}
    </div>`;
}
// Die Haken für alle Fächer oben; die anderen Formate stehen je Fach (hjFormatAnwahlHtml).
function hjAnwahlHtml() {
  const a = hjAnzeige();
  return `<div class="hj-anwahl" role="group" aria-label="Was die Übersicht zeigt">
      <span class="hj-anwahl-titel">Anzeigen:</span>
      ${hjAnwahlBox('talks', a.talks, '🎤👂 Talks')}${hjAnwahlBox('fabue', a.fabue, '📘 FaBü-Teilnahmen')}${hjAnwahlBox('lzk', a.lzk, '🔥 LZK')}${hjAnwahlBox('stationen', a.stationen, '📚 Stationen', 'nur Mathe')}
    </div>`;
}

// Sortierung der Halbjahr-Tabellen. Gilt für ALLE Fach-Abschnitte gleichzeitig; jeder
// sortiert dabei nach seinen eigenen Zahlen (die Talk-Spalten sind ja fachbezogen).
let hjSort = null;          // null = Standardreihenfolge (alphabetisch vom Server)
let hjSortAb = false;       // absteigend?

function hjSortieren(spalte) {
  // Erster Klick aufsteigend - bei Zahlen stehen damit die Nullen oben, und genau das
  // ist die Frage, die man an so eine Liste stellt: wer hat noch nichts? Zweiter Klick
  // dreht um, dritter stellt die Standardreihenfolge wieder her.
  if (hjSort !== spalte) { hjSort = spalte; hjSortAb = false; }
  else if (!hjSortAb) { hjSortAb = true; }
  else { hjSort = null; hjSortAb = false; }
  renderHalbjahr();
}

function renderHalbjahr() {
  const el = document.getElementById('hj-content');
  if (!el) return;
  const sel = document.getElementById('hj-select');
  if (sel && sel.value) hjSelected = sel.value;

  if (hjNurEigene()) {
    const ich = hjData.students[0];
    el.innerHTML = (!ich || !hjSelected)
      ? '<div style="color:var(--md-on-surface-variant);font-size:13px;">Noch keine Aktivitäten erfasst. Sobald du einen Talk hältst, im Fachbüro warst oder eine LZK schreibst, steht das hier.</div>'
      : `${hjAnwahlHtml()}<div style="font-size:11px;color:var(--md-on-surface-variant);margin-bottom:8px;">
           Alles, was im Halbjahr ${escHtml(hjSelected)} zusammengekommen ist. Oben das Halbjahr wechseln, um ältere anzusehen.
         </div>${hjDetailHtml(ich, null)}`;
    return;
  }
  if (!hjData.students.length) { el.innerHTML = '<div style="color:var(--md-on-surface-variant);font-size:13px;">Keine Schüler:innen.</div>'; return; }
  if (!hjSelected) { el.innerHTML = '<div style="color:var(--md-on-surface-variant);font-size:13px;">Noch keine Aktivitäten in irgendeinem Halbjahr erfasst.</div>'; return; }

  // Talks/Fachbüro sind seit 2026-08-06 fach-getrennt (bySubject); LZK/Stationen bleiben HJ-weit
  // (gibt's aktuell nur für Mathe) und werden daher im Mathe-Abschnitt mitgezeigt.
  const emptySubj = { talksPresented:0, talksListened:0, inputParticipated:0, talkDetails:[], inputDetails:[], lastTalk:null, lastInput:null };
  const emptyB = { lzk:[], stationDetails:[], stationsCompleted:0, lastLzk:null, lastStation:null, lastActivity:null, bySubject:{} };
  const bucketOf = (s) => (s.byHalbjahr || {})[hjSelected] || emptyB;
  const dash = '<span style="color:var(--md-on-surface-variant);">–</span>';
  const sub = (d) => d ? `<div style="font-size:10px;color:var(--md-on-surface-variant);">${hjFmtDate(d)}</div>` : '';
  // Talks je Rolle (Wunsch einer Kollegin, 2026-11-18): jeder Talk einzeln, der neueste zuerst -
  // 🔥 je Flamme, ○ = hat stattgefunden ohne Flamme, ✗ = nicht gehalten bzw. nicht teilgenommen.
  // Dahinter, was noch aussteht: ⏳ = vorbei, aber noch nicht bewertet, 📅 = angemeldet, kommt
  // noch. Darunter das Datum des letzten bewerteten Talks. Sortiert wird weiter nach der Zahl
  // der Talks, die stattgefunden haben (talksPresented/-Listened).
  const heute = calDateStr(new Date());
  const anzeige = hjAnzeige();
  // Marken einer Liste von Talks (oder Terminen eines anderen Formats), neueste zuerst - '' wenn leer.
  const bewertetT = t => t.status === 'erledigt' || t.status === 'nicht_erledigt';
  const markenTeile = talks => {
    const bewertet = talks.filter(bewertetT);
    const offen = talks.filter(t => t.status === 'ausstehend' && t.datum <= heute).length;
    const kommt = talks.filter(t => t.status === 'ausstehend' && t.datum > heute).length;
    const marke = t => `<span title="${escHtml([hjFmtDate(t.datum), t.thema].filter(Boolean).join(' · '))}"`
      + (t.status === 'nicht_erledigt' ? ' style="color:var(--md-error);">✗' : `>${t.pokale ? '🔥'.repeat(t.pokale) : '○'}`) + '</span>';
    return [
      bewertet.map(marke).join(' · '),
      offen ? `<span style="color:#a16207;" title="vorbei, noch nicht bewertet">⏳${offen}</span>` : '',
      kommt ? `<span style="color:var(--md-on-surface-variant);" title="angemeldet, steht noch an">📅${kommt}</span>` : '',
    ].filter(Boolean).join(' ');
  };
  const letztesBewertet = talks => { const t = talks.find(bewertetT); return t ? t.datum : null; };
  const talkZelle = (sd, role) => {
    const talks = (sd.talkDetails || []).filter(t => t.role === role);
    const teile = markenTeile(talks);
    return teile ? teile + sub(letztesBewertet(talks)) : dash;
  };
  // Andere Formate (z.B. Checkout): eine Spalte je Format, Marken wie bei den Talks - die
  // gehaltenen, darunter mit 👂 die zugehörten (bei Checkouts gibt es meist keine).
  const formatDerPerson = (s, subj, f) => hjFormateVon(s, subj.key).filter(x => hjFormatKey(x.bezeichnung) === f.key);
  const formatZelle = (s, subj, f) => {
    const l = formatDerPerson(s, subj, f);
    const geh = markenTeile(l.filter(x => x.role === 'gehalten'));
    const zu = markenTeile(l.filter(x => x.role !== 'gehalten'));
    if (!geh && !zu) return dash;
    return [geh && zu ? '🎤 ' + geh : geh, zu ? '👂 ' + zu : ''].filter(Boolean).join('<br>') + sub(letztesBewertet(l));
  };
  // LZK gibt es seit 2026-09-24 in jedem Fach. Eintraege von vorher tragen kein Fach
  // und sind Mathe (Lerntheken-LZK).
  const lzkDesFachs = (b, subj) => (b.lzk || []).filter(l => l.subjectId == null ? subj.key === 'mathe' : l.subjectId === subj.id);
  const lzkBestanden = (b, subj) => lzkDesFachs(b, subj).filter(l => l.status === 'bestanden');
  // "ohne Aktivität" richtet sich nach dem, was angezeigt wird (Wahl des Users 2026-12-03): wer nur
  // Stationen hat, ist rot, solange Stationen ausgeblendet sind; ein eingeblendetes Format zählt mit.
  const isSubjNothing = (s, sd, subj, b, formateHier) => !(anzeige.talks && (sd.talksPresented || sd.talksListened))
    && !(anzeige.fabue && sd.inputParticipated)
    && !(anzeige.lzk && lzkBestanden(b, subj).length)
    && !(anzeige.stationen && subj.key === 'mathe' && b.stationsCompleted)
    && !formateHier.some(f => formatDerPerson(s, subj, f).some(x => x.status === 'erledigt'));

  // Nur Accounts zeigen, die es im gewählten Halbjahr auch gab: vor der Erstellung würde sonst
  // "Inaktivität" gewertet, die niemand haben konnte - und nach dem Passiv-Setzen wäre es
  // umgekehrt falsch, die Person weiter als "nichts los" zu führen. Vergangene Halbjahre, in
  // denen sie aktiv dabei war, bleiben dagegen vollständig erhalten.
  const studentsInHj = hjData.students.filter(s => hjCountsForUser(hjSelected, s.firstHalbjahr, s.lastHalbjahr));
  // Wert einer Spalte für eine Person - zum Sortieren. LZK und Stationen sind fach-
  // unabhängig (gibt es nur für Mathe), stehen aber in derselben Zeile.
  const sortWert = (s, subj, spalte) => {
    const b = bucketOf(s);
    const sd = b.bySubject[subj.key] || emptySubj;
    if (spalte === 'name') return (s.username || '').toLowerCase();
    if (spalte === 'gehalten') return sd.talksPresented || 0;
    if (spalte === 'zugehoert') return sd.talksListened || 0;
    if (spalte === 'fabue') return sd.inputParticipated || 0;
    if (spalte === 'lzk') return lzkBestanden(b, subj).length;
    if (spalte === 'stationen') return b.stationsCompleted || 0;
    if (spalte.startsWith('f:')) return formatDerPerson(s, subj, { key: spalte.slice(2) }).filter(x => x.status === 'erledigt').length;
    return 0;
  };

  // Lernberatung (nurZugewiesen) kennt weder Talks noch Fachbüros, nur Termine, zu
  // denen jemand eingeteilt war - und die betreffen nur wenige. Deshalb stehen dort nur
  // die Eingeteilten, und "ohne Aktivität" wird nicht angekreidet.
  const hatTeilnahmeTermin = sd => !!(sd.inputParticipated || sd.inputMissed || sd.inputOpen || sd.inputUpcoming);
  const teilnahmeZelle = (sd, symbol) => hatTeilnahmeTermin(sd)
    ? symbol + (sd.inputParticipated || 0)
      + (sd.pokaleInput ? ' 🔥' + sd.pokaleInput : '')
      + (sd.inputMissed ? ' <span style="color:var(--md-error);">✗' + sd.inputMissed + '</span>' : '')
      + (sd.inputOpen ? ' <span style="color:#a16207;">⏳' + sd.inputOpen + '</span>' : '')
      + (sd.inputUpcoming ? ' <span style="color:var(--md-on-surface-variant);">📅' + sd.inputUpcoming + '</span>' : '')
      + sub(sd.lastInput)
    : dash;

  const sections = orderedSubjects().map(subj => {
    const isMathe = subj.key === 'mathe';
    const nurTeilnahme = !!subj.nurZugewiesen;
    let nothingCount = 0;
    const personen = nurTeilnahme
      ? studentsInHj.filter(s => hatTeilnahmeTermin(bucketOf(s).bySubject[subj.key] || emptySubj))
      : studentsInHj;
    // Andere Formate (z.B. Checkout), die es in diesem Fach im Halbjahr gibt - je Fach ein Haken
    // unter dem Fachnamen; eine Spalte bekommt nur, was hier eingeblendet ist.
    const formateImFach = nurTeilnahme ? [] : hjFormatNamenAus(personen.flatMap(s => hjFormateVon(s, subj.key)));
    const formateHier = formateImFach.filter(f => hjFormatAn(anzeige, subj.key, f.key));
    // Ist alles abgewählt, ist niemand "ohne Aktivität".
    const zeigtEtwas = anzeige.talks || anzeige.fabue || anzeige.lzk || (isMathe && anzeige.stationen) || formateHier.length > 0;

    // Spaltenkopf zum Anklicken: erster Klick sortiert, zweiter dreht um, dritter
    // stellt die Standardreihenfolge wieder her. Der Pfeil zeigt, was gerade gilt.
    // Spalte als JS-String (JSON) im Attribut - eine Format-Bezeichnung darf Anführungszeichen enthalten.
    const gezeigt = [];
    const th = (spalte, text) => (gezeigt.push(spalte), `<th onclick="hjSortieren(${escHtml(JSON.stringify(spalte))})" style="cursor:pointer;user-select:none;white-space:nowrap;"`
      + ` title="Nach ${escHtml(text)} sortieren">${escHtml(text)}${hjSort === spalte ? (hjSortAb ? ' ▾' : ' ▴') : ''}</th>`);
    const headCols = () => (anzeige.talks ? th('gehalten', '🎤 Gehalten') + th('zugehoert', '👂 Zugehört') : '')
      + (anzeige.fabue ? th('fabue', '📘 FaBü') : '')
      + (anzeige.lzk ? th('lzk', '🔥 LZK') : '')
      + (isMathe && anzeige.stationen ? th('stationen', '📚 Stationen') : '')
      + formateHier.map(f => th('f:' + f.key, '✨ ' + f.name)).join('');
    const kopf = nurTeilnahme
          ? th('name', 'Name') + th('fabue', '✓ Teilgenommen')
          : th('name', 'Name') + headCols();
    // Sortiert wird nur nach einer Spalte, die dieser Abschnitt auch zeigt - sonst stünde er nach
    // etwas Unsichtbarem sortiert (Checkout nur in Englisch eingeblendet, Stationen nur in Mathe).
    const sortHier = gezeigt.includes(hjSort) ? hjSort : null;
    const sortiert = !sortHier ? personen : [...personen].sort((a, b) => {
      const va = sortWert(a, subj, sortHier), vb = sortWert(b, subj, sortHier);
      const cmp = typeof va === 'string' ? va.localeCompare(vb) : va - vb;
      // Bei Gleichstand alphabetisch - sonst springen die Zeilen bei jedem Neuzeichnen.
      return (hjSortAb ? -cmp : cmp)
        || (a.username || '').toLowerCase().localeCompare((b.username || '').toLowerCase());
    });
    const rows = sortiert.map(s => {
      const b = bucketOf(s);
      const sd = b.bySubject[subj.key] || emptySubj;
      const nothing = !nurTeilnahme && zeigtEtwas && isSubjNothing(s, sd, subj, b, formateHier);
      if (nothing) nothingCount++;
      if (nurTeilnahme) {
        return `<tr style="cursor:pointer;" onclick="openHjDetail(${s.id},'${subj.key}')" title="Details anzeigen">
        <td><strong>${escHtml(s.username)}</strong></td>
        <td>${teilnahmeZelle(sd, '✓ ')}</td>
      </tr>`;
      }
      const fachLzk = lzkBestanden(b, subj);
      // b.lzk ist nach Datum absteigend sortiert - der erste ist der juengste.
      const zellen = (anzeige.talks ? `
        <td>${talkZelle(sd, 'gehalten')}</td>
        <td>${talkZelle(sd, 'zugehört')}</td>` : '')
        + (anzeige.fabue ? `
        <td>${teilnahmeZelle(sd, '📘 ')}</td>` : '')
        + (anzeige.lzk ? `
        <td>${fachLzk.length ? '🔥 ' + fachLzk.length + sub(fachLzk[0].datum) : dash}</td>` : '')
        + (isMathe && anzeige.stationen ? `
        <td>${b.stationsCompleted ? '📚 ' + b.stationsCompleted + sub(b.lastStation) : dash}</td>` : '')
        + formateHier.map(f => `
        <td>${formatZelle(s, subj, f)}</td>`).join('');
      return `<tr style="cursor:pointer;${nothing ? 'background:#fef2f2;' : ''}" onclick="openHjDetail(${s.id},'${subj.key}')" title="Details anzeigen">
        <td><strong>${escHtml(s.username)}</strong>${isMathe && b.lastActivity ? `<div style="font-size:10px;color:var(--md-on-surface-variant);">zuletzt aktiv ${hjFmtDate(b.lastActivity)}</div>` : ''}</td>${zellen}
      </tr>`;
    }).join('');

    return `
      <div style="display:flex;align-items:center;gap:8px;margin:18px 0 6px;">
        <span style="display:inline-block;width:10px;height:10px;border-radius:50%;background:${subj.color};flex-shrink:0;"></span>
        <span style="font-weight:700;font-size:14px;">${escHtml(subj.name)}</span>
        ${nothingCount ? `<span style="color:var(--md-error);font-weight:600;font-size:12px;">– ${nothingCount} ohne Aktivität</span>` : ''}
      </div>
      ${hjFormatAnwahlHtml(subj, formateImFach)}
      <div class="tbl-wrap"><table>
        <thead><tr>${kopf}</tr></thead>
        <tbody>${rows || (nurTeilnahme
          ? `<tr><td colspan="2" style="color:var(--md-on-surface-variant);font-style:italic;">Niemand war in diesem Halbjahr eingeteilt.</td></tr>`
          : '')}</tbody>
      </table></div>`;
  }).join('');

  // Legende eingeklappt (Wunsch des Users 2026-12-04), offen/zu je Gerät gemerkt.
  el.innerHTML = `${hjAnwahlHtml()}
    <div class="hj-legende">${lwLegende(`<span>Halbjahr ${escHtml(hjSelected)} · „Anzeigen“ wählt die Spalten, andere Formate je Fach über der Tabelle (merkt sich dieses Gerät); rot = in den angezeigten Spalten nichts. Talks nach zugewiesenem Halbjahr (Slot-Feld), Fachbüro/LZK/Stationen nach Datum. 🎤 Gehalten / 👂 Zugehört: je Talk die Flammen (neueste zuerst), ○ = ohne Flamme, ✗ = nicht gehalten bzw. nicht teilgenommen, ⏳ = vorbei, noch nicht bewertet, 📅 = angemeldet, steht noch an. 📘 FaBü bzw. ✓ Teilgenommen: Zahl = teilgenommen (wer eingetragen war), ✗ = unentschuldigt gefehlt, 📅 = steht noch an. ✨ Andere Formate (z.B. Checkout) zählen nicht als Talk – je Fach einblendbar, je Format eine eigene Spalte, Zeichen wie bei den Talks. 📚 Stationen zählen erst seit Einführung der Erfassung (kein Altbestand). Spaltenkopf anklicken sortiert (nochmal klicken dreht um, ein drittes Mal zurück auf alphabetisch), Zeile anklicken zeigt Details.</span>`, 'osk_legende_hj')}</div>
    ${sections}`;
}

// Detailansicht einer Schüler:in für das gewählte Halbjahr (Klick auf Tabellenzeile) - zeigt nur
// das Fach, dessen Zeile angeklickt wurde (subjectKey); LZK/Stationen nur im Mathe-Abschnitt
// (fach-unabhängig, siehe renderHalbjahr()).
// Inhalt einer Halbjahr-Auswertung (Talks, Fachbüros, LZK, Stationen) als HTML.
// Zwei Aufrufer: das Detail-Modal der Lernbegleitung (Klick auf eine Tabellenzeile,
// dann nur das angeklickte Fach) und die eigene Übersicht der Schüler:innen
// (subjectKey null -> alle Fächer). subjectKey null zeigt alle Fächer.
// opt.halbjahr: anderes als das gewählte (Personen-Fenster blättert selbst); opt.fenster: im
// Personen-Fenster - dort stehen keine Format-Haken (es gilt, was über der Tabelle gewählt ist).
function hjDetailHtml(s, subjectKey, opt = {}) {
  const hj = opt.halbjahr || hjSelected;
  const b = (s.byHalbjahr || {})[hj] || { lzk:[], stationDetails:[], stationsCompleted:0, bySubject:{} };
  // Welche Rubriken stehen, wählt "Anzeigen" über der Übersicht (hjAnzeige).
  const anzeige = hjAnzeige();
  const list = (items, render, empty) => (items && items.length) ? items.map(render).join('') : `<div style="font-size:12px;color:var(--md-on-surface-variant);font-style:italic;margin-bottom:6px;">${empty}</div>`;
  // "noch offen" heisst: Termin war, die Lernbegleitung hat aber nichts eingetragen.
  // Ein Termin, der erst noch kommt, ist etwas anderes - sonst sieht es aus, als waere
  // da etwas liegengeblieben.
  const heuteHj = new Date().toISOString().slice(0, 10);
  const fabuePill = t => t.status === 'erledigt' ? '<span class="pill pill-green" style="font-size:10px;">✓ teilgenommen</span>'
    : t.status === 'nicht_erledigt' ? '<span class="pill pill-red" style="font-size:10px;">✗ unentschuldigt gefehlt</span>'
    : (t.datum && t.datum > heuteHj) ? '<span class="pill pill-blue" style="font-size:10px;">📅 steht noch an</span>'
    : '<span class="pill pill-yellow" style="font-size:10px;">⏳ noch offen</span>';
  // Talks: Flammen bzw. Status wie in der Tabelle (seit 2026-11-18 stehen auch ✗, noch nicht
  // bewertete und angemeldete Talks in der Liste).
  const talkStand = t => t.status === 'erledigt'
      ? (t.pokale ? '🔥'.repeat(t.pokale) : '<span class="pill pill-green" style="font-size:10px;">○ ohne Flamme</span>')
    : t.status === 'nicht_erledigt'
      ? `<span class="pill pill-red" style="font-size:10px;">✗ ${t.role === 'gehalten' ? 'nicht gehalten' : 'nicht teilgenommen'}</span>`
    : (t.datum && t.datum > heuteHj) ? '<span class="pill pill-blue" style="font-size:10px;">📅 steht noch an</span>'
    : '<span class="pill pill-yellow" style="font-size:10px;">⏳ noch nicht bewertet</span>';
  const talkRow = t => `<div class="stat-card" style="margin-bottom:6px;">${t.role==='gehalten'?'🎤':'👂'} <strong>${escHtml(t.thema||'')}</strong> ${talkStand(t)} <span style="color:var(--md-on-surface-variant);font-size:12px;">· ${t.role}${t.mit?' mit '+escHtml(t.mit):''}${t.presenter?' bei '+escHtml(t.presenter):''} · ${hjFmtDate(t.datum)}</span></div>`;
  // Lernberatung: kein Fachbüro, einfach ein Termin, an dem man teilgenommen hat (oder nicht).
  const teilnahmePill = t => t.status === 'erledigt' ? '<span class="pill pill-green" style="font-size:10px;">✓ teilgenommen</span>' : fabuePill(t);
  const teilnahmeRow = t => `<div class="stat-card" style="margin-bottom:6px;"><strong>${escHtml(t.thema||'Termin')}</strong> ${teilnahmePill(t)} <span style="color:var(--md-on-surface-variant);font-size:12px;">· ${t.presenter?'bei '+escHtml(t.presenter)+' · ':''}${hjFmtDate(t.datum)}</span></div>`;
  const inputRow = t => `<div class="stat-card" style="margin-bottom:6px;">📘 <strong>${escHtml(t.thema||'')}</strong> ${fabuePill(t)}${t.pokale ? ' 🔥' : ''} <span style="color:var(--md-on-surface-variant);font-size:12px;">· ${t.role}${t.presenter?' bei '+escHtml(t.presenter):''} · ${hjFmtDate(t.datum)}</span></div>`;
  // Lerntheken-LZK: "Basis-LZK · Kreise und Zylinder"; freie LZK: ihr Thema.
  const lzkRow = l => `<div class="stat-card" style="margin-bottom:6px;">🔥 <strong>${l.lerntheke ? escHtml(l.typ) + '-LZK' : 'LZK'}</strong> <span class="pill ${l.status==='bestanden'?'pill-green':l.status==='nicht_bestanden'?'pill-red':'pill-blue'}" style="font-size:10px;">${escHtml(l.status)}</span> ${l.pokale?'🔥'.repeat(l.pokale):''} <span style="color:var(--md-on-surface-variant);font-size:12px;">· ${escHtml(l.lerntheke ? hjLtTitle(l.lerntheke) : (l.thema || '–'))} · ${hjFmtDate(l.datum)}</span></div>`;
  const lzkDesFachs = subj => (b.lzk || []).filter(l => l.subjectId == null ? subj.key === 'mathe' : l.subjectId === subj.id);
  const stationRow = st => `<div class="stat-card" style="margin-bottom:6px;">📚 ${escHtml(hjLtTitle(st.progress_key))} <span style="color:var(--md-on-surface-variant);font-size:12px;">· ${hjFmtDate(st.datum)}</span></div>`;

  const subjList = subjectKey ? orderedSubjects().filter(x => x.key === subjectKey) : orderedSubjects();
  // Aufklappbare Rubrik. Bewusst natives <details>: kein eigenes JavaScript, von Haus
  // aus mit Tastatur bedienbar. ALLE Rubriken starten zugeklappt (Nutzer-Vorgabe) - die
  // Zahl in der Kopfzeile sagt schon, ob sich das Aufklappen lohnt, und bei vier Fächern
  // mit je bis zu vier Rubriken ist offen die deutlich unübersichtlichere Voreinstellung.
  // anzahl weicht nur bei den Stationen von der Listenlänge ab (gezählt wird dort der
  // Gesamtstand, aufgelistet nur, was mit Datum erfasst ist).
  const rubrik = (titel, items, render, leer, anzahl) => {
    const n = anzahl != null ? anzahl : (items || []).length;
    return `<details class="hj-rubrik">
      <summary class="admin-title" style="font-size:12.5px;color:var(--md-on-surface-variant);">${titel} (${n})</summary>
      ${list(items, render, leer)}
    </details>`;
  };

  // Kursung neben dem Fachnamen: "G-Kurs und noch nichts gemacht" liest sich anders
  // als dieselbe Auswertung im E-Kurs. Je Fach - ohne gespeicherten Wert E, wie in der
  // Tandem-Übersicht (fachKurs); "Nur zugewiesen"-Fächer (Lernberatung) bekommen nichts.
  const kursMarke = (subj) => {
    const k = fachKurs(s.subjectKurs, subj, s.kurs);
    if (!k) return '';
    return `<span class="pill ${k === 'G' ? 'pill-yellow' : 'pill-green'}" style="font-size:10px;">${escHtml(k)}-Kurs</span>`;
  };

  const subjSections = subjList.map(subj => {
    const sd = (b.bySubject || {})[subj.key] || { talkDetails: [], inputDetails: [] };
    const isMathe = subj.key === 'mathe';
    // In der Gesamtübersicht der Schüler:innen taucht die Lernberatung nur auf, wenn
    // man dort auch eingeteilt war.
    if (subj.nurZugewiesen && !subjectKey && !(sd.inputDetails || []).length) return '';
    // Andere Formate (z.B. Checkout), die in diesem Fach eingeblendet sind: je Format eine Rubrik,
    // Zeilen wie bei den Talks. In der eigenen Übersicht (ohne subjectKey) stehen die Haken dafür
    // unter dem Fachnamen; im Detailfenster gilt, was über der Tabelle gewählt ist.
    const fListe = subj.nurZugewiesen ? [] : hjFormateVon(s, subj.key, hj);
    const fNamen = hjFormatNamenAus(fListe);
    const formatRubriken = fNamen.filter(f => hjFormatAn(anzeige, subj.key, f.key))
      .map(f => rubrik('✨ ' + escHtml(f.name), fListe.filter(x => hjFormatKey(x.bezeichnung) === f.key), talkRow, '')).join('');
    return `
      <div style="display:flex;align-items:center;gap:6px;margin:16px 0 4px;">
        <span style="display:inline-block;width:9px;height:9px;border-radius:50%;background:${subj.color};flex-shrink:0;"></span>
        <span class="admin-title" style="font-size:14px;">${escHtml(subj.name)}</span>
        ${kursMarke(subj)}
      </div>
      ${subjectKey || opt.fenster ? '' : hjFormatAnwahlHtml(subj, fNamen)}
      ${subj.nurZugewiesen
        ? rubrik('✓ Teilnahmen', sd.inputDetails, teilnahmeRow, 'Keine Termine in diesem Halbjahr.')
        : (anzeige.talks ? rubrik('🎤👂 Talks', sd.talkDetails, talkRow, 'Keine Talks in diesem Halbjahr.') : '')
          + (anzeige.fabue ? rubrik('📘 FaBü-Teilnahmen', sd.inputDetails, inputRow, 'Keine FaBü-Teilnahmen.') : '')}
      ${subj.nurZugewiesen || !anzeige.lzk ? '' : rubrik('🔥 LZK', lzkDesFachs(subj), lzkRow, 'Keine LZK-Einträge mit Datum.')}
      ${isMathe && anzeige.stationen ? rubrik('📚 Stationen', b.stationDetails, stationRow,
                 'Keine erfassten Stationsabschlüsse in diesem Halbjahr.', b.stationsCompleted || 0)
        : ''}${formatRubriken}`;
  }).join('');

  return `
    ${b.lastActivity ? `<div style="font-size:12px;color:var(--md-on-surface-variant);margin-bottom:10px;">Zuletzt aktiv: ${hjFmtDate(b.lastActivity)}</div>` : ''}
    ${subjSections}
  `;
}
