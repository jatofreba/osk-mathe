// Plenums-Ansicht für den Beamer: Woche/Heute, Suche, Vollbild, offene Themenwünsche.

// ── Plenums-Ansicht ──────────────────────────────────────────────────────────
// Zum Zeigen im Tandem: dasselbe Wochenraster, aber gross, ohne Bearbeiten-Knoepfe
// und ohne Namen in den Kacheln. Wer dabei ist, kommt auf Klick - und die
// Namenssuche beantwortet die Gegenrichtung ("wo muss diese Person hin?").
// Eigener Datenstand, damit die Ansicht den Kalender nicht neu zeichnet.
let _plDaten = null;
let _plZeitraum = 'woche';      // 'woche' | 'heute'
let _plSuche = '';
let _plPicked = null;

async function loadPlenum() {
  const grid = document.getElementById('pl-grid');
  if (grid) grid.innerHTML = '<div style="padding:18px;color:var(--md-on-surface-variant);">Lade…</div>';
  try {
    const [r] = await Promise.all([fetch('/api/calendar'), loadWuensche(), loadInfos()]);
    _plDaten = r.ok ? await r.json() : { slots: [] };
  } catch { _plDaten = { slots: [] }; }
  plRender();
  if (_plDaten.lzk) reiterZahlenSetzen(_plDaten);
}

// Alle, die an einem Termin beteiligt sind: buchende Person zuerst, Absagen raus.
function plPersonen(s) {
  const leute = [];
  if (s.presenterUsername) leute.push({ name: s.presenterUsername, haupt: true });
  (s.coPresenters || []).forEach(c => leute.push({ name: c.username, haupt: true, offen: c.status !== 'angenommen' }));
  (s.invitees || []).forEach(iv => {
    if (iv.status === 'abgelehnt') return;
    leute.push({ name: iv.username, haupt: false, offen: iv.status !== 'angenommen' });
  });
  return leute;
}

function plPasst(s) {
  if (!_plSuche) return false;
  // Namen UND Thema: im Plenum wird genauso oft nach "wo war nochmal Bruchrechnen"
  // gefragt wie nach einer Person.
  const thema = String(s.thema || s.slotThema || '').toLowerCase();
  return thema.includes(_plSuche)
    || plPersonen(s).some(p => String(p.name || '').toLowerCase().includes(_plSuche));
}

function plSuche(text) {
  _plSuche = String(text || '').trim().toLowerCase();
  plRender();
}

function plZeitraum(wert) {
  _plZeitraum = wert;
  plRender();
}

function plSelect(id) {
  _plPicked = (_plPicked === id) ? null : id;
  plRender();
}

// Spalten des Rasters. "Heute" zeigt nur die eine - ausser heute ist Wochenende,
// dann bleibt die ganze Woche stehen, statt eine leere Ansicht zu zeigen.
function plTage(zeitraum, heute) {
  const montag = lwMonday();
  const tage = LW_DAY_NAMES.map((name, i) => {
    const d = new Date(montag); d.setDate(montag.getDate() + i);
    return { name, datum: lwDateStr(d), d };
  });
  if (zeitraum !== 'heute') return tage;
  const nurHeute = tage.filter(t => t.datum === heute);
  return nurHeute.length ? nurHeute : tage;
}

function plChip(s) {
  const subj = subjectById(s.subjectId);
  const color = subj.color || '#94a3b8';
  const letter = (subj.name || '?').trim().charAt(0).toUpperCase();
  const leute = plPersonen(s);
  const klassen = ['lw-chip', lwFreiKlasse(s)];
  if (s.ausfall) klassen.push('ist-ausfall');
  if (_plSuche) klassen.push(plPasst(s) ? 'pl-treffer' : 'pl-blass');
  if (_plPicked === s.id) klassen.push('mw-picked');
  const thema = s.thema || s.slotThema || '';
  const stand = s.ausfall ? '🤒 fällt aus' : leute.length ? `👥 ${leute.length}`
    : `<span class="lw-frei">${lwStandText(s, 'nicht gebucht')}</span>`;
  const tip = escHtml([subj.name, s.typ === 'input' ? 'Fachbüro' : talkName(s), s.uhrzeit, s.ort,
    thema, leute.length ? leute.length + ' eingetragen' + (lwPlaetzeFrei(s) ? ' · noch Plätze frei' : '') : lwStandText(s, 'nicht buchbar'),
    'antippen zeigt, wer eingetragen ist'].filter(Boolean).join(' · '));
  return `<div class="${klassen.join(' ')}" style="border-left-color:${color};"
    title="${tip}" aria-label="${tip}" role="button" tabindex="0"
    onclick="plSelect(${s.id})"
    onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();plSelect(${s.id});}">
    <div class="lw-chip-time">${lwBadge(s.typ, letter, color)}<span style="color:${fachSchrift(color)};">${lwIcon(s.typ)}</span>${lwTimeRange(s.uhrzeit, s.dauer)}${lwTypText(s.typ, s.gruppenarbeit, s.bezeichnung)}</div>
    ${thema ? `<div class="pl-thema">${escHtml(thema)}</div>` : ''}
    <div class="pl-zahl">${stand}${s.teacherUsername ? ' · ' + escHtml(formatTeacherShort(s.teacherUsername)) : ''}</div>
  </div>`;
}

function plDetailHtml() {
  const s = ((_plDaten && _plDaten.slots) || []).find(x => x.id === _plPicked);
  const el = document.getElementById('pl-detail');
  if (!el) return;
  if (!s) { el.hidden = true; el.innerHTML = ''; return; }
  const subj = subjectById(s.subjectId);
  const leute = plPersonen(s);
  const kopf = [lwFmtDay(s.datum), lwTimeRange(s.uhrzeit, s.dauer),
    lwTerminName(s, subj)].filter(Boolean).join(' · ');
  const meta = [s.thema || s.slotThema || '', s.ort,
    s.teacherUsername ? 'Lernbegleitung: ' + formatTeacherShort(s.teacherUsername) : ''
  ].filter(Boolean).join(' · ');
  const namen = leute.length
    ? `<div class="pl-namen">${leute.map(p => {
        const klassen = ['pl-name'];
        if (p.haupt) klassen.push('pl-name-haupt');
        if (_plSuche && String(p.name).toLowerCase().includes(_plSuche)) klassen.push('pl-name-treffer');
        // Offen heisst: eingeladen, aber noch nicht zugesagt - im Plenum genau die,
        // die man ansprechen will.
        return `<span class="${klassen.join(' ')}">${escHtml(p.name)}${p.offen ? ' ⏳' : ''}</span>`;
      }).join('')}</div>`
    : '<div style="color:var(--md-on-surface-variant);">Noch niemand eingetragen.</div>';
  el.hidden = false;
  el.innerHTML = `<div class="pl-detail-kopf">${escHtml(kopf)}</div>
    ${meta ? `<div class="pl-detail-meta">${escHtml(meta)}</div>` : ''}
    ${namen}`;
}

// Im Plenum haengt die Ansicht am Beamer: hier stehen bewusst NUR die Zahlen,
// keine Namen - wer sich was wuenscht, geht die ganze Gruppe nichts an. Dafuer
// kann direkt entschieden werden, das ist ja der Moment dafuer.
function plWuenscheRender() {
  const el = document.getElementById('pl-wuensche');
  if (!el) return;
  const offen = (_wuensche || []).filter(w => w.status === 'offen')
    .filter(w => !_plSuche || String(w.titel || '').toLowerCase().includes(_plSuche));
  if (!offen.length) { el.innerHTML = ''; return; }
  // Die gefragtesten zuerst; mehr als sechs Karten passen nicht auf eine Leinwand.
  const zeigen = offen.slice(0, 6);
  el.innerHTML = `<div class="pl-hinweis" style="margin-bottom:6px;">
      💡 Gewünscht (${offen.length}${offen.length > zeigen.length ? `, die ${zeigen.length} gefragtesten` : ''})
    </div>
    <div class="pl-wuensche">${zeigen.map(w => {
      const farbe = w.subjectColor || '#94a3b8';
      return `<div class="pl-wunsch" style="border-left-color:${farbe};">
        <div class="pl-wunsch-titel">${wunschBadge(w)} ${escHtml(w.titel)}</div>
        <div class="pl-wunsch-fuss">
          <span class="pl-wunsch-zahl">👥 ${w.anzahl}</span>
          <button type="button" class="pl-btn" onclick="wunschTermin(${w.id})">📅 Termin daraus machen</button>
        </div>
      </div>`;
    }).join('')}</div>`;
}

function plRender() {
  const grid = document.getElementById('pl-grid');
  if (!grid) return;
  const alle = (_plDaten && _plDaten.slots) || [];
  const heute = lwDateStr(new Date());
  const tage = plTage(_plZeitraum, heute);
  const istSchultag = plTage('woche', heute).some(t => t.datum === heute);

  const cells = LW_BLOCKS.map(() => tage.map(() => []));
  const extras = [];
  alle.forEach(s => {
    const tagIdx = tage.findIndex(t => t.datum === s.datum);
    if (tagIdx === -1) return;
    const start = lwMin(s.uhrzeit);
    const bi = start === null ? -1 : LW_BLOCKS.findIndex(b => start >= lwMin(b.von) && start < lwMin(b.bis));
    if (bi === -1) extras.push(s); else cells[bi][tagIdx].push(s);
  });
  cells.forEach(zeile => zeile.forEach(liste => liste.sort((a, b) => (lwMin(a.uhrzeit) ?? 0) - (lwMin(b.uhrzeit) ?? 0))));

  const zelle = (liste) => lwSerien(liste, (x) => !x.booked)
    .map(g => g.slots.length > 1
      ? lwSerieChip(g, { kind: plChip, ort: (x) => x.ort || '' })
      : plChip(g.slots[0])).join('');

  const kopfZeile = '<div></div>' + tage.map(t =>
    `<div class="lw-dayhead">${t.name}<span>${String(t.d.getDate()).padStart(2,'0')}.${String(t.d.getMonth()+1).padStart(2,'0')}.</span></div>`).join('');
  const zeilen = LW_BLOCKS.map((b, bi) => {
    const { trenner, zebra } = lwZeilenStil(bi);
    return `${trenner}<div class="lw-blockhead${zebra}">${b.label}<span>${b.von}–${b.bis}</span></div>`
      + tage.map((_, ti) => `<div class="lw-cell${zebra}">${zelle(cells[bi][ti])}</div>`).join('');
  }).join('');

  grid.innerHTML = `<div class="lw-grid-wrap"><div class="lw-grid"
    style="grid-template-columns:auto repeat(${tage.length},minmax(150px,1fr));min-width:${220 + tage.length * 150}px;">
    ${kopfZeile}${zeilen}</div></div>`
    + (extras.length ? `<div class="lw-extra"><div class="lw-extra-title">Ausserhalb der Blockzeiten</div>
        ${extras.map(x => `<div style="margin-bottom:4px;">${plChip(x)}</div>`).join('')}</div>` : '');

  document.getElementById('pl-btn-heute').classList.toggle('active', _plZeitraum === 'heute');
  document.getElementById('pl-btn-woche').classList.toggle('active', _plZeitraum !== 'heute');

  const hinweis = document.getElementById('pl-hinweis');
  if (hinweis) {
    if (_plSuche) {
      const treffer = alle.filter(x => tage.some(t => t.datum === x.datum) && plPasst(x));
      hinweis.textContent = treffer.length
        ? `${treffer.length} Termin${treffer.length === 1 ? '' : 'e'} mit „${_plSuche}“ – hervorgehoben im Raster.`
        : `Niemand mit „${_plSuche}“ in diesem Zeitraum eingetragen.`;
    } else if (_plZeitraum === 'heute' && !istSchultag) {
      hinweis.textContent = 'Heute ist kein Schultag – gezeigt wird die ganze Woche.';
    } else {
      hinweis.textContent = '';
    }
  }
  plNewsRender();
  plWuenscheRender();
  plDetailHtml();
  lwSerienKnoepfe();
}

// Vollbild fuer den Beamer. Kann der Browser kein Fullscreen, blendet die Klasse
// am body wenigstens Kopf- und Tableiste aus.
function plVollbild() {
  const el = document.getElementById('view-plenum');
  if (!el) return;
  if (document.fullscreenElement) {
    if (document.exitFullscreen) document.exitFullscreen().catch(() => {});
    return;
  }
  if (el.requestFullscreen) {
    el.requestFullscreen().catch(() => document.body.classList.toggle('plenum-voll'));
  } else {
    document.body.classList.toggle('plenum-voll');
  }
  plVollbildKnopf();
}

function plVollbildKnopf() {
  const knopf = document.getElementById('pl-btn-voll');
  if (!knopf) return;
  const voll = !!document.fullscreenElement || document.body.classList.contains('plenum-voll');
  knopf.textContent = voll ? '⤡ Vollbild beenden' : '⛶ Vollbild';
}
