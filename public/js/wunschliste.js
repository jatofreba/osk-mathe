// Wunschliste für Fachbüro-Themen: Sicht der Schüler:innen und der Lernbegleitung.

// ── Wunschliste ──────────────────────────────────────────────────────────────
// Schüler:innen wünschen sich Themen fürs Fachbüro und stimmen mit "Ich auch" zu.
// Die Lernbegleitung sieht die Nachfrage und macht daraus einen Termin.
// Beide Seiten lesen dieselbe Liste, zeigen sie aber verschieden: Schüler:innen
// sehen nur die ANZAHL, die Lernbegleitung auch die Namen (sie lädt ja ein).
let _wuensche = [];
let _wunschFuerTermin = null;   // Wunsch, aus dem gerade ein Termin entsteht

async function loadWuensche() {
  try {
    const r = await fetch('/api/wuensche');
    _wuensche = r.ok ? await r.json() : [];
  } catch { _wuensche = []; }
  renderWuenscheHome();
  renderWuenscheAdmin();
}

function wunschBadge(w) {
  const farbe = w.subjectColor || '#94a3b8';
  const buchstabe = (w.subjectName || '?').trim().charAt(0).toUpperCase();
  return `<span class="lw-chip-subj" style="background:${farbe};">${escHtml(buchstabe)}</span>`;
}

function wunschStatusPille(w) {
  if (w.status === 'geplant') {
    const wann = w.terminDatum ? lwFmtDay(w.terminDatum) + (w.terminUhrzeit ? ' · ' + w.terminUhrzeit : '') : '';
    return `<span class="pill pill-green" style="font-size:10px;">📅 Termin steht${wann ? ' · ' + escHtml(wann) : ''}</span>`;
  }
  if (w.status === 'erledigt') return '<span class="pill" style="font-size:10px;">✓ erledigt</span>';
  if (w.status === 'abgelehnt') {
    return `<span class="pill pill-red" style="font-size:10px;">✗ abgelehnt${w.notiz ? ' · ' + escHtml(w.notiz) : ''}</span>`;
  }
  return '';
}

// ── Sicht der Schüler:innen ──────────────────────────────────────────────────
function renderWuenscheHome() {
  const el = document.getElementById('home-wuensche');
  if (!el) return;
  if (me && me.role === 'admin') { el.innerHTML = ''; return; }
  const offen = _wuensche.filter(w => w.status === 'offen');
  // Was entschieden ist, steht darunter - aber nur, wenn es einen selbst angeht:
  // der eigene Wunsch oder einer, bei dem man mitgestimmt hat. Sonst fuellt sich
  // die Startseite mit fremden Absagen. Die Begruendung einer Absage ist genau
  // fuer diese Leute geschrieben, deshalb darf sie nicht wegfallen.
  const entschieden = _wuensche.filter(w =>
    w.status === 'geplant' ? true : (w.status !== 'offen' && (w.vonMir || w.ichDabei)));
  const faecher = angebotsFaecher();

  const zeile = (w) => `<div class="wu-zeile">
    <div class="wu-haupt">
      <div class="wu-titel">${wunschBadge(w)} ${escHtml(w.titel)}</div>
      ${w.beschreibung ? `<div class="wu-sub">${escHtml(w.beschreibung)}</div>` : ''}
      ${w.status !== 'offen' ? `<div class="wu-sub">${wunschStatusPille(w)}</div>` : ''}
    </div>
    <span class="wu-zahl" title="So viele wünschen sich das">👥 ${w.anzahl}</span>
    ${w.status === 'offen' && w.vonMir
      // Wer den Wunsch gestellt hat, ist immer dabei (Nutzerwunsch 2026-11-04) - kein Schalter,
      // mit dem man sich versehentlich selbst austraegt. Zurueckziehen geht mit ×.
      ? '<span class="wu-btn dabei" style="cursor:default;">✓ Dein Wunsch</span>'
      : w.status === 'offen' ? `<button type="button" class="wu-btn${w.ichDabei ? ' dabei' : ''}"
      onclick="wunschInteresse(${w.id})"
      aria-pressed="${w.ichDabei ? 'true' : 'false'}">${w.ichDabei ? '✓ Ich bin dabei' : '+ Ich auch'}</button>` : ''}
    ${w.vonMir && w.status === 'offen'
      ? `<button type="button" class="wu-btn" onclick="wunschLoeschen(${w.id})" title="Eigenen Wunsch zurückziehen">×</button>` : ''}
  </div>`;

  el.innerHTML = `<div class="mw-panel">
    <div class="mw-head">
      <div>
        <div class="mw-title">💡 Wünsch dir ein Fachbüro</div>
        <div class="mw-sub">Was sollte mal drankommen? Trag es ein – oder stimm bei einem Wunsch zu, den es schon gibt.</div>
      </div>
    </div>
    <div class="wu-form">
      <select class="form-input" id="wu-fach" style="width:auto;" aria-label="Fach">
        ${faecher.map(f => `<option value="${f.id}">${escHtml(f.name)}</option>`).join('')}
      </select>
      <input class="form-input" id="wu-titel" style="flex:1 1 240px;" maxlength="120"
             placeholder="z.B. Bruchrechnen noch mal von vorn" oninput="wunschAehnliche()"
             onkeydown="if(event.key==='Enter'){event.preventDefault();wunschNeu();}" aria-label="Wunsch">
      <button type="button" class="mw-book-btn" onclick="einmal(this, wunschNeu)">Wunsch eintragen</button>
    </div>
    <div id="wu-aehnlich" class="wu-aehnlich" style="display:none;"></div>
    <div id="wu-fehler" style="color:var(--md-error);font-size:12.5px;margin-bottom:8px;display:none;"></div>
    ${offen.length ? `<div class="wu-liste">${offen.map(zeile).join('')}</div>`
      : '<div class="lw-empty">Noch keine Wünsche – trag den ersten ein.</div>'}
    ${entschieden.length ? `<div class="mw-sub" style="margin-top:10px;">Schon entschieden:</div>
      <div class="wu-liste wu-liste-klein">${entschieden.map(zeile).join('')}</div>` : ''}
  </div>`;
}

// Während des Tippens zeigen, was es schon gibt - das ist die einzige wirksame
// Bremse gegen fünf Varianten desselben Wunsches.
function wunschAehnliche() {
  const feld = document.getElementById('wu-titel');
  const kasten = document.getElementById('wu-aehnlich');
  if (!feld || !kasten) return;
  const text = feld.value.trim().toLowerCase();
  if (text.length < 3) { kasten.style.display = 'none'; return; }
  const treffer = _wuensche.filter(w => w.status === 'offen' && w.titel.toLowerCase().includes(text)).slice(0, 3);
  if (!treffer.length) { kasten.style.display = 'none'; return; }
  kasten.style.display = '';
  kasten.innerHTML = 'Gibt es vielleicht schon: '
    + treffer.map(w => `<button type="button" class="wu-btn" onclick="wunschInteresse(${w.id})">`
        + `${escHtml(w.titel)} · 👥 ${w.anzahl}${w.ichDabei ? ' ✓' : ' – ich auch'}</button>`).join(' ');
}

async function wunschNeu() {
  const titelFeld = document.getElementById('wu-titel');
  const fehler = document.getElementById('wu-fehler');
  const titel = (titelFeld.value || '').trim();
  const zeigeFehler = (text) => { fehler.textContent = text; fehler.style.display = 'block'; };
  fehler.style.display = 'none';
  if (!titel) return zeigeFehler('Bitte schreib kurz, was du dir wünschst.');
  const subjectId = parseInt(document.getElementById('wu-fach').value) || null;
  const r = await fetch('/api/wuensche', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ titel, subjectId })
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) return zeigeFehler(d.error || 'Das hat nicht geklappt.');
  titelFeld.value = '';
  document.getElementById('wu-aehnlich').style.display = 'none';
  await loadWuensche();
}

async function wunschInteresse(id) {
  const r = await fetch(`/api/wuensche/${id}/interesse`, { method: 'POST' });
  if (!r.ok) {
    const d = await r.json().catch(() => ({}));
    meldung(d.error || 'Das hat nicht geklappt.', 'fehler');
  }
  await loadWuensche();
}

async function wunschLoeschen(id) {
  // Beide werden gefragt (Lernbegleitungen seit 2026-12-23): das × steht direkt neben "Ablehnen",
  // und ein gelöschter Wunsch ist samt allen "ich auch" weg.
  const w = _wuensche.find(x => x.id === id);
  const frage = me && me.role === 'admin'
    ? `Wunsch${w ? ` „${w.titel}“` : ''} löschen?\n\nEr verschwindet für alle${w && w.anzahl > 1 ? `, auch für die ${w.anzahl} Interessierten` : ''}. Mit „Ablehnen“ sehen sie stattdessen, warum.`
    : 'Diesen Wunsch zurückziehen?';
  if (!(await rueckfrage(frage, { ja: me && me.role === 'admin' ? 'Löschen' : 'Zurückziehen', gefahr: true }))) return;
  await sendeOderMelde(`/api/wuensche/${id}`, undefined, 'Der Wunsch ließ sich nicht löschen.', 'DELETE');
  await loadWuensche();
}

// ── Sicht der Lernbegleitung ─────────────────────────────────────────────────
// Nach Fach (Nutzerwunsch 2026-11-04): normale Admins sehen zuerst nur die Wuensche ihres
// Standard-Fachs, Super-Admins - und wer kein Standard-Fach hat - alle. Umschalten wie bei den
// Talks; die Wahl gilt, bis die Seite neu geladen wird.
let _wuFach = null;   // null = Vorgabe, '' = alle Faecher, sonst die Fach-id als Text
function wunschFachVorgabe() {
  if (!me || me.superAdmin || me.defaultSubjectId == null) return '';
  return angebotsFaecher().some(x => x.id === me.defaultSubjectId) ? String(me.defaultSubjectId) : '';
}
function wunschFachWaehlen(wert) {
  _wuFach = String(wert);
  renderWuenscheAdmin();
}
function renderWuenscheAdmin() {
  const el = document.getElementById('cal-wuensche');
  if (!el) return;
  if (!me || me.role !== 'admin') { el.innerHTML = ''; return; }
  if (!_wuensche.length) { el.innerHTML = ''; return; }
  // Die Vorgabe erst festhalten, wenn jemand umschaltet - beim ersten Zeichnen sind die
  // Faecher womoeglich noch nicht geladen.
  const fach = _wuFach !== null ? _wuFach : wunschFachVorgabe();
  const imFach = w => !fach || String(w.subjectId) === fach;
  const offenAlle = _wuensche.filter(w => w.status === 'offen');
  const offen = offenAlle.filter(imFach);
  const rest = _wuensche.filter(w => w.status !== 'offen' && imFach(w)).slice(0, 8);
  const knopf = (wert, name, farbe, n) => {
    const an = fach === wert;
    return `<button type="button" class="subject-btn${an ? ' active' : ''}" aria-pressed="${an}"
      style="${an ? `background:${farbe};border-color:${farbe};` : `color:${farbe};border-color:${farbe}66;`}"
      onclick="wunschFachWaehlen('${wert}')">${escHtml(name)} · ${n}</button>`;
  };
  const schalter = `<div class="subject-switch" role="group" aria-label="Wünsche nach Fach" style="margin-bottom:10px;">${
    angebotsFaecher().map(x => knopf(String(x.id), x.name, x.color, offenAlle.filter(w => w.subjectId === x.id).length)).join('')
  }${knopf('', 'Alle', '#64748b', offenAlle.length)}</div>`;
  const fachName = fach ? ' in ' + (subjectById(Number(fach)).name || 'diesem Fach') : '';

  const zeile = (w) => {
    const leute = (w.interessierte || []);
    return `<div class="wu-zeile">
      <div class="wu-haupt">
        <div class="wu-titel">${wunschBadge(w)} ${escHtml(w.titel)}</div>
        <div class="wu-sub">${leute.length ? escHtml(leute.join(', ')) : 'noch niemand'}${
          w.vonUsername ? ' · vorgeschlagen von ' + escHtml(w.vonUsername) : ''}</div>
        ${w.status !== 'offen' ? `<div class="wu-sub">${wunschStatusPille(w)}</div>` : ''}
      </div>
      <span class="wu-zahl">👥 ${w.anzahl}</span>
      ${w.status === 'offen' ? `
        <button type="button" class="wu-btn dabei" onclick="wunschTermin(${w.id})">📅 Termin daraus machen</button>
        <button type="button" class="wu-btn" onclick="wunschAblehnen(${w.id})">Ablehnen</button>` : ''}
      <button type="button" class="wu-btn" onclick="wunschLoeschen(${w.id})" title="Löschen">×</button>
    </div>`;
  };

  el.innerHTML = `<div class="mw-panel" style="margin-bottom:14px;">
    <div class="mw-head">
      <div>
        <div class="mw-title">💡 Wünsche aus dem Tandem</div>
        <div class="mw-sub">${offen.length} offen${escHtml(fachName)} · nach Nachfrage sortiert</div>
      </div>
      <button type="button" class="wu-btn" onclick="loadWuensche()">↺ Laden</button>
    </div>
    ${schalter}
    ${offen.length ? `<div class="wu-liste">${offen.map(zeile).join('')}</div>`
      : `<div class="lw-empty">Gerade keine offenen Wünsche${escHtml(fachName)}.</div>`}
    ${rest.length ? `<div class="mw-sub" style="margin-top:10px;">Schon bearbeitet:</div>
      <div class="wu-liste wu-liste-klein">${rest.map(zeile).join('')}</div>` : ''}
  </div>`;
}

async function wunschAblehnen(id) {
  const grund = prompt('Kurz sagen, warum – die Schüler:innen sehen das:', '');
  if (grund === null) return;
  await sendeOderMelde(`/api/admin/wuensche/${id}/status`, { status: 'abgelehnt', notiz: grund }, 'Das Ablehnen hat nicht geklappt.');
  await loadWuensche();
}

// Die Brücke zum Termin: der bestehende Fachbüro-Dialog wird mit Fach und Thema
// des Wunsches vorbelegt. Was danach passiert, steht in submitInputSlot().
// Freie Termine, die noch kein Thema tragen: die kann man fuer einen Wunsch
// benutzen, statt einen zweiten danebenzulegen. Fremde Termine bleiben aussen vor
// (der Server wuerde sie ohnehin ablehnen), vergangene auch.
// Termine im Fach des Wunsches zuerst - danach nach Datum.
function wunschTerminSort(w) {
  return (a, b) => (Number(b.subjectId === w.subjectId) - Number(a.subjectId === w.subjectId))
    || String(a.datum).localeCompare(String(b.datum))
    || String(a.uhrzeit || '').localeCompare(String(b.uhrzeit || ''));
}
// Fachbüro-Termine, an die ein Wunsch passt: eigene, nicht vorbei, kein Ausfall, keine Gruppenarbeit.
function wunschTerminMoeglich(s) {
  return s.typ === 'input' && !s.ausfall && !s.gruppenarbeit && !slotVorbei(s) && awDarfVerwalten(s);
}
function wunschFreieTermine(w) {
  return (calData.slots || [])
    .filter(s => wunschTerminMoeglich(s) && !s.booked && !String(s.slotThema || '').trim())
    .sort(wunschTerminSort(w));
}
// Schon gebuchte Termine (Nutzerwunsch 2026-12-04) - und freie, die schon ein Thema tragen: dort
// kommen die Interessierten dazu, Thema und Buchung bleiben, wie sie sind.
function wunschGeplanteTermine(w) {
  return (calData.slots || [])
    .filter(s => wunschTerminMoeglich(s) && (s.booked || String(s.slotThema || '').trim()))
    .sort(wunschTerminSort(w));
}

function wunschTermin(id) {
  const w = _wuensche.find(x => x.id === id);
  if (!w) return;
  _wunschFuerTermin = id;
  const frei = wunschFreieTermine(w);
  const geplant = wunschGeplanteTermine(w);
  // Gibt es nichts zur Auswahl, ist die Frage ueberfluessig - dann gleich anlegen.
  if (!frei.length && !geplant.length) return wunschTerminNeu();

  document.getElementById('wt-titel').textContent = `„${w.titel}“ → Termin`;
  const wege = [frei.length ? 'nimm einen freien Termin ohne Thema' : '', geplant.length ? 'nimm sie zu einem schon geplanten dazu' : '']
    .filter(Boolean).join(', ');
  document.getElementById('wt-info').innerHTML =
    `👥 ${w.anzahl} wollen mitmachen. ${wege.charAt(0).toUpperCase() + wege.slice(1)} – oder leg einen neuen an.`;
  const interessiert = new Set(w.interessierte || []);
  const zeile = (s, knopf, extra) => {
    const subj = subjectById(s.subjectId);
    const passt = s.subjectId === w.subjectId;
    const wann = `${lwFmtDay(s.datum)} · ${lwTimeRange(s.uhrzeit, s.dauer)}`;
    const meta = [s.ort, s.teacherUsername ? formatTeacherShort(s.teacherUsername) : '',
      passt ? '' : 'anderes Fach'].filter(Boolean).join(' · ');
    return `<div class="wu-zeile">
      <div class="wu-haupt">
        <div class="wu-titel">${lwBadge(s.typ, (subj.name || '?').charAt(0).toUpperCase(), subj.color || '#94a3b8')} ${escHtml(wann)}</div>
        ${extra ? `<div class="wu-sub">${escHtml(extra)}</div>` : ''}
        ${meta ? `<div class="wu-sub">${escHtml(meta)}</div>` : ''}
      </div>
      <button type="button" class="wu-btn dabei" onclick="wunschTerminAnSlot(${s.id})">${knopf}</button>
    </div>`;
  };
  // Geplant: Thema, wer gebucht hat, wie viele schon dabei sind - und wer von den Interessierten.
  const geplantInfo = s => {
    const dabei = [s.presenterUsername, ...(s.invitees || []).filter(i => i.status !== 'abgelehnt').map(i => i.username)].filter(Boolean);
    const thema = String(s.thema || s.slotThema || '').trim();
    const schon = dabei.filter(n => interessiert.has(n));
    return [thema ? `„${thema}“` : 'ohne Thema',
      s.presenterUsername ? `gebucht von ${s.presenterUsername}` : (s.booked ? '' : 'noch nicht gebucht'),
      `👥 ${dabei.length} dabei`, schon.length ? `schon dabei: ${schon.join(', ')}` : ''].filter(Boolean).join(' · ');
  };
  const kopf = (text, erster) => `<div class="mw-sub" style="margin:${erster ? 0 : 12}px 0 6px;">${text}</div>`;
  document.getElementById('wt-liste').innerHTML =
    (frei.length ? kopf('Freie Termine ohne Thema', true) + frei.map(s => zeile(s, 'Diesen nehmen', '')).join('') : '')
    + (geplant.length ? kopf('Schon gebucht oder mit Thema – die Interessierten kommen dazu', !frei.length)
      + geplant.map(s => zeile(s, 'Dazunehmen', geplantInfo(s))).join('') : '');
  openModal('modal-wunsch-termin');
}

// "Neuen anlegen": der bekannte Fachbuero-Dialog, vorbelegt aus dem Wunsch.
function wunschTerminNeu() {
  const w = _wuensche.find(x => x.id === _wunschFuerTermin);
  if (!w) return;
  closeModal('modal-wunsch-termin');
  openInputSlotModal(null, { subjectId: w.subjectId, thema: w.titel, ausWunsch: true });
}

// Vorhandenen Termin nehmen: Thema am Termin nachtragen, Buchung anlegen (oder die vorhandene
// ergaenzen), Interessierte einladen - macht alles der Endpunkt.
async function wunschTerminAnSlot(slotId) {
  const wid = _wunschFuerTermin;
  if (!wid) return;
  _wunschFuerTermin = null;
  closeModal('modal-wunsch-termin');
  const r = await fetch(`/api/admin/wuensche/${wid}/termin`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ slotId })
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) {
    meldung(d.error || 'Das hat nicht geklappt.', 'fehler');
  } else {
    // Bei einem schon gebuchten Termin kann jemand schon drin sein oder ihn abgesagt haben.
    const teile = [];
    if (d.schonDabei && d.schonDabei.length) teile.push('Schon dabei: ' + d.schonDabei.join(', '));
    if (d.abgesagt && d.abgesagt.length) teile.push('Nicht eingetragen (hat diesen Termin abgesagt): ' + d.abgesagt.join(', '));
    if (d.conflicts && d.conflicts.length)
      teile.push('Nicht eingeladen (Zeitkonflikt):\n' + d.conflicts.map(c => `${c.username}: ${c.reason}`).join('\n'));
    if (teile.length) meldung(`${d.eingeladen} eingeladen.\n\n` + teile.join('\n\n'));
  }
  loadCalendar();
  loadWuensche();
}
