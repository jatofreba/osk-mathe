// "Meine Woche" auf der Startseite: Kachel antippen, Leiste mit der passenden Aktion,
// Wochen blättern, "Als Nächstes", Laden der Woche.

// ── Auswahl in "Meine Woche" ──────────────────────────────────────────────────
// Eine Kachel antippen, unten steht in einer Zeile, was mit dem Termin geht. Bewusst
// nur EIN Knopf: die Kacheln sind winzig. Gebucht wird im Fenster ueber der Woche
// (mwBuchen), eine Einladung beantwortet man im Kalender.
let _mwSlots = [];
let _mwPicked = null;
let _mwBestaetigung = null;   // { id, text }: "✓ Gebucht" in der Leiste, bis man etwas anderes antippt
let _mwAlle = [];      // alle Termine aus /api/calendar - fuer "Als Nächstes" ueber die Woche hinaus

function mwApplyPick() {
  document.querySelectorAll('#home-myweek [data-mw]').forEach(el => {
    el.classList.toggle('mw-picked', Number(el.dataset.mw) === _mwPicked);
  });
  mwRenderBar();
}
function mwSelect(id) {
  _mwPicked = (_mwPicked === id) ? null : id;   // nochmal antippen hebt die Auswahl auf
  _mwBestaetigung = null;
  mwApplyPick();
  barInsBlickfeld('mw-actionbar');
}

// Das Raster ist hoch - auf iPad und Handy kann die Leiste sonst unter dem
// sichtbaren Bereich liegen und die Auswahl sieht aus, als waere nichts passiert.
// 'nearest' scrollt nur, wenn noetig; nach einem blossen Neuzeichnen gar nicht.
function barInsBlickfeld(id) {
  const bar = document.getElementById(id);
  if (bar && bar.style.display !== 'none') bar.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

// Was kann man mit dem ausgewaehlten Termin tun? Entweder ein Knopf (text + ruf) oder
// eine Erklaerung, warum gerade nichts geht.
function mwAktion(s) {
  const st = mwState(s);
  if (st === 'ausfall') return { hinweis: '🤒 Fällt aus – die Lernbegleitung ist krank.'
    + ((s.mineAsPresenter || s.mineAsListener) ? ' Such dir gern einen anderen Termin.' : '') };
  if (st === 'mine') {
    // Der selbst gebuchte Talk: hier lädt man weitere Personen ein oder wieder aus (2026-12-09,
    // vorher im Talks-Reiter).
    if (eigenerTalkVerwaltbar(s)) return { text: '👥 Einladen / ausladen', ruf: `openEigenerTalk(${Number(s.session_id)}, ${Number(s.subjectId)})` };
    // Eingeteilt und noch nicht bestätigt: der einzige Fall, in dem an einem eigenen
    // Termin noch etwas zu tun ist. "Alles klar" ist keine Zusage - ablehnen kann man
    // eine Zuweisung nicht -, sondern sagt der Lernbegleitung, dass man Bescheid weiß.
    const meins = { status: s.myInvitationStatus, herkunft: s.myInvitationHerkunft, gesehen: s.myInvitationGesehen };
    if (invEingeteilt(meins) && !meins.gesehen && !slotVorbei(s))
      return { text: 'Alles klar', ruf: `calGesehen(${s.myInvitationId})` };
    if (invEingeteilt(meins)) return { hinweis: '📋 Von der Lernbegleitung eingeladen.' };
    if (mwSelbstAustragbar(s)) return { text: 'Nicht mehr mitmachen', ruf: `calNichtMehrMitmachen(${s.myInvitationId})` };
    return { hinweis: '✓ Den Termin hast du schon.' };
  }
  // Ab hier gilt: was vorbei ist, gehoert der Lernbegleitung - auch das Zurueckziehen
  // einer Anfrage. Nur der eigene Termin (oben) bleibt als solcher erkennbar.
  if (slotVorbei(s))      return { hinweis: 'Dieser Termin ist vorbei.' };
  if (st === 'zu')        return { hinweis: '🔒 Dieser Termin nimmt keine weiteren Anmeldungen an.' };
  // Eine laufende Anfrage war bisher eine Sackgasse: wer sich vertippt hatte, musste
  // warten, bis die Lernbegleitung entscheidet. Jetzt kann man sie selbst zurueckziehen.
  if (st === 'requested') return { text: 'Anfrage zurückziehen', ruf: `calWithdrawRequest(${s.myInvitationId})` };
  if (st === 'conflict') {
    if (s._conflict && s._conflict.veranstaltung) return { hinweis: `✕ In dieser Zeit bist du bei „${s._conflict.veranstaltung.titel}“.` };
    const eigen = s._conflict && s._conflict.slot;
    const was = eigen
      ? `${subjectById(eigen.subjectId).name}-${eigen.typ === 'input' ? 'Fachbüro' : talkName(eigen)}${eigen.uhrzeit ? ' um ' + eigen.uhrzeit : ''}`
      : 'einem deiner Termine';
    return { hinweis: `✕ Überschneidet sich mit deinem ${was}.` };
  }
  if (st === 'invited')   return { text: 'Einladung beantworten', ruf: `mwZumKalender(${s.id})` };
  if (subjectById(s.subjectId).nurZugewiesen) return { hinweis: 'Diesen Termin vergibt die Lernbegleitung.' };
  const istFabue = s.typ === 'input';
  if (st === 'free') {
    // Ausgeschriebenes Thema = der Termin gehoert der Lernbegleitung, da macht man mit.
    // Ganz frei = man bringt sein eigenes Thema mit, das geht nur im Buchungsdialog.
    return (istFabue && s.slotThema)
      ? { text: 'Mitmachen', ruf: `calRequestJoin(${s.id})` }
      : { text: istFabue ? (s.gruppenarbeit ? '👥 Gruppenarbeit buchen' : 'Fachbüro buchen') : talkName(s) + ' anmelden', ruf: `mwBuchen(${s.id})` };
  }
  if (istFabue && s.gruppenarbeit) return { hinweis: '👥 Gruppenarbeit – schon an eine Gruppe vergeben.' };
  if (istFabue) return { text: 'Mitmachen', ruf: `calRequestJoin(${s.id})` };
  return { hinweis: 'Schon vergeben – frag die Vortragenden, ob du zuhören darfst.' };
}

function mwRenderBar() {
  const bar = document.getElementById('mw-actionbar');
  if (!bar) return;
  const s = _mwSlots.find(x => x.id === _mwPicked);
  if (!s) { bar.innerHTML = ''; bar.style.display = 'none'; return; }
  const subj = subjectById(s.subjectId);
  const themaText = (s.booked ? s.thema : s.slotThema) || '';
  const kopf = [lwFmtDay(s.datum), lwTimeRange(s.uhrzeit, s.dauer),
    lwTerminName(s, subj), s.ort].filter(Boolean).join(' · ');
  const a = mwAktion(s);
  // Am gebuchten Talk steht, wer ihn haelt (Wunsch einer Kollegin, 2026-11-18): so weiss man,
  // wen man fragen kann, ob man noch zuhoeren darf. Wer noch nicht zugesagt hat, traegt ⏳.
  const wer = s.typ === 'talk' && s.booked
    ? talkVortragendeText(s.mineAsPresenter ? 'Du' : escHtml(s.presenterUsername || ''), s.coPresenters) : '';
  const vortrag = wer ? `<div class="mw-bar-thema">🎤 ${wer}</div>` : '';
  const fertig = _mwBestaetigung && _mwBestaetigung.id === s.id
    ? `<div class="mw-bar-ok" role="status">${escHtml(_mwBestaetigung.text)}</div>` : '';
  bar.style.display = 'flex';
  // einmal(): doppelt getippt fragt nicht zweimal an - und ohne Verbindung steht da, was los ist.
  bar.innerHTML = `<div>
      ${fertig}
      <div class="mw-bar-kopf">${escHtml(kopf)}</div>
      ${themaText ? `<div class="mw-bar-thema">„${escHtml(themaText)}“</div>` : ''}
      ${vortrag}
    </div>
    ${a.ruf ? `<button class="mw-bar-btn" onclick="einmal(this, () => ${a.ruf})">${escHtml(a.text)}</button>`
            : `<span class="mw-bar-hint">${escHtml(a.hinweis)}</span>`}`;
}

// Buchen braucht ein Thema (und beim Talk die Eingeladenen) - dasselbe Fenster wie im Kalender,
// aber ueber der Woche (seit 2026-12-24; vorher sprang die Seite dafuer in den Kalender, und
// danach musste man seinen Termin dort suchen).
async function mwBuchen(slotId) {
  const r = await fetch('/api/classmates');
  if (!r.ok) { meldung('Deine Mitschüler:innen ließen sich gerade nicht laden – versuch es noch einmal.', 'fehler'); return; }
  calClassmates = await r.json();
  openCalBookModal(slotId, _mwAlle);
}
// Was nach dem Buchen dasteht. Beim Talk sind die anderen erst eingeladen, im Fachbuero gleich dabei.
function gebuchtText(istTalk, n) {
  if (!n) return '✓ Gebucht';
  return '✓ Gebucht – ' + (istTalk
    ? (n === 1 ? 'eine Einladung ist verschickt' : `${n} Einladungen sind verschickt`)
    : (n === 1 ? 'eine Person ist mit eingetragen' : `${n} Personen sind mit eingetragen`));
}
// Nach dem Buchen oder Mitmachen: man bleibt, wo man war. In "Meine Woche" ist der Termin ausgewaehlt
// und die Leiste - dort hat man eben getippt - sagt, dass es geklappt hat. Ein Hinweis unten am Rand
// (meldung) wuerde genau diese Leiste verdecken; er kommt nur, wenn sie gerade fehlt (Woche liess
// sich nicht neu laden) oder schon etwas anderes angetippt ist.
async function nachBuchung(slotId, text) {
  const cal = document.getElementById('view-calendar');
  if (cal && cal.style.display !== 'none') { await loadCalendar(); return; }
  _mwPicked = slotId;
  await loadMyWeek();
  if (_mwPicked !== slotId || !document.getElementById('mw-actionbar')) { meldung(text); return; }
  _mwBestaetigung = { id: slotId, text };
  mwRenderBar();
  barInsBlickfeld('mw-actionbar');
  loadPickerData();   // "Meine Talks" unter der Woche zeigt den Termin auch gleich
}
// Springt in den Kalender UND schlaegt den Tag des Termins auf - sonst landet man
// im laufenden Monat und muss die Einladung erst suchen.
// LZK-Kachel in "Meine Woche": zeigt Fach, Ergebnis und Thema; antippen oeffnet den Tag.
function mwLzkChip(l) {
  const subj = subjectById(l.subjectId);
  const titel = `${subj.name}-LZK · ${lzkTitel(l)}`;
  return `<div class="lw-chip mw-lzk" style="border-left-color:${subj.color};border-left-style:dashed;" title="${escHtml(titel)}" aria-label="${escHtml(titel)}"
    role="button" tabindex="0" onclick="mwLzkZumKalender('${l.datumIso}')"
    onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();mwLzkZumKalender('${l.datumIso}');}">
    <div class="lw-chip-time" style="color:${fachSchrift(subj.color)};">📝 ${escHtml(subj.name)}-LZK</div>
    <div class="lw-chip-meta">${lzkErgebnisPill(l)} ${escHtml(lzkTitel(l))}</div>
  </div>`;
}
async function mwLzkZumKalender(datum) {
  showView('calendar');
  await loadCalendar();
  const d = new Date(datum + 'T00:00:00');
  if (isNaN(d)) return;
  calYear = d.getFullYear(); calMonth = d.getMonth();
  calSelectDay(datum);
}

async function mwZumKalender(slotId) {
  const s = _mwSlots.find(x => x.id === slotId);
  showView('calendar');
  await loadCalendar();
  const d = s && s.datum ? new Date(s.datum + 'T00:00:00') : null;
  if (!d || isNaN(d)) return;
  calYear = d.getFullYear(); calMonth = d.getMonth();
  calSelectDay(s.datum);
}

// Nach einer Aktion die Ansicht auffrischen, aus der sie kam: Kalender und "Meine Woche"
// zeigen dieselben Termine, aber nur eine der beiden ist gerade sichtbar - dazu die
// LZK-Uebersicht der Lernbegleitung, die dieselben LZK-Aktionen benutzt.
function calReload() {
  const lzk = document.getElementById('view-lzk');
  if (lzk && lzk.style.display !== 'none') { loadLzkUebersicht(); return; }
  const cal = document.getElementById('view-calendar');
  if (cal && cal.style.display !== 'none') loadCalendar(); else loadMyWeek();
}

// Wochen-Versatz der Startseiten-Ansicht. 0 = laufende Woche; rueckwaerts geht es
// bewusst nicht: Vergangenes laesst sich ohnehin nicht buchen (der Server lehnt es
// ab) und steht im Kalender.
let _mwWoche = 0;

function mwWocheWechseln(delta) {
  _mwWoche = Math.max(0, _mwWoche + delta);
  loadMyWeek();
}

function mwWocheHeute() {
  _mwWoche = 0;
  loadMyWeek();
}

function mwWochenName(versatz) {
  if (versatz === 0) return 'Diese Woche';
  if (versatz === 1) return 'Nächste Woche';
  if (versatz === -1) return 'Letzte Woche';
  return versatz > 0 ? `In ${versatz} Wochen` : `Vor ${Math.abs(versatz)} Wochen`;
}

// Die Lernbegleitung darf auch zurueck: Teilnahmen traegt man nachtraeglich ein,
// und dafuer muss die vergangene Woche erreichbar sein. Gebucht wird hier nicht,
// also braucht es die Untergrenze der Schueler:innen-Ansicht nicht.
let _awWoche = 0;

function awWocheWechseln(delta) {
  _awWoche += delta;
  _awPicked = null;
  renderAdminWeek();
}

function awWocheHeute() {
  _awWoche = 0;
  _awPicked = null;
  renderAdminWeek();
}

// "Als Nächstes" (2026-12-03): der naechste eigene Termin oder die naechste eigene LZK, egal in welcher
// Woche. Ein Termin zaehlt, bis er zu Ende ist; ausgefallene nicht.
function mwNaechstes(slots, lzk, jetzt) {
  const heute = calDateStr(jetzt);
  const minJetzt = jetzt.getHours() * 60 + jetzt.getMinutes();
  const kommt = s => s.datum > heute || (s.datum === heute
    && (lwMin(s.uhrzeit) ?? 0) + (parseInt(s.dauer, 10) || 45) > minJetzt);
  const termine = (slots || []).filter(s => mwState(s) === 'mine' && kommt(s))
    .map(s => ({ art: 'slot', datum: s.datum, zeit: s.uhrzeit || '', s }));
  const lzks = (lzk || []).filter(l => !l.anfrage && l.status === 'ausstehend' && l.datumIso && l.datumIso >= heute)
    .map(l => ({ art: 'lzk', datum: l.datumIso, zeit: '', l }));
  return [...termine, ...lzks].sort((a, b) => (a.datum + a.zeit).localeCompare(b.datum + b.zeit))[0] || null;
}
function mwTagWort(iso, jetzt) {
  const morgen = new Date(jetzt); morgen.setDate(morgen.getDate() + 1);
  if (iso === calDateStr(jetzt)) return 'Heute';
  if (iso === calDateStr(morgen)) return 'Morgen';
  return lwFmtDay(iso);
}
// Offene Einladungen (noch nicht beantwortet) zu Terminen, die noch kommen.
function mwOffeneEinladungen(slots) {
  return (slots || []).filter(s => s.mineAsListener && s.myInvitationStatus === 'eingeladen' && !s.ausfall && !slotVorbei(s));
}
function mwNaechstesHtml(slots, lzk) {
  const jetzt = new Date();
  const n = mwNaechstes(slots, lzk, jetzt);
  const einl = mwOffeneEinladungen(slots);
  if (!n && !einl.length) return '';
  let termin = '<span class="mw-naechstes-leer">noch nichts gebucht</span>';
  if (n && n.art === 'slot') {
    const s = n.s, subj = subjectById(s.subjectId);
    const thema = (s.booked ? s.thema : s.slotThema) || '';
    const text = [mwTagWort(s.datum, jetzt) + (s.uhrzeit ? ' ' + s.uhrzeit : ''),
      lwTerminName(s, subj) + (thema ? ` „${thema}“` : ''), s.ort].filter(Boolean).join(' · ');
    termin = `<button type="button" class="mw-naechstes-termin" style="border-left-color:${subj.color || '#94a3b8'};" onclick="mwZeigeTermin(${s.id})">${escHtml(text)}</button>`;
  } else if (n) {
    const l = n.l, subj = subjectById(l.subjectId);
    termin = `<button type="button" class="mw-naechstes-termin" style="border-left-color:${subj.color || '#94a3b8'};" onclick="mwLzkZumKalender('${l.datumIso}')">${escHtml(mwTagWort(l.datumIso, jetzt) + ' · 📝 ' + subj.name + '-LZK · ' + lzkTitel(l))}</button>`;
  }
  const knopf = einl.length ? `<button type="button" class="mw-naechstes-einl" onclick="showView('calendar')">✉ ${einl.length} ${einl.length === 1 ? 'Einladung' : 'Einladungen'} offen</button>` : '';
  return `<div class="mw-naechstes"><span class="mw-naechstes-label">Als Nächstes</span>${termin}${knopf}</div>`;
}
// Springt in die Woche des Termins und waehlt ihn aus - die Leiste darunter sagt, was damit geht.
async function mwZeigeTermin(id) {
  const s = _mwAlle.find(x => x.id === id);
  if (!s) return;
  const d = new Date(s.datum + 'T00:00:00');
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  _mwWoche = Math.max(0, Math.round((d - lwMonday()) / (7 * 864e5)));
  _mwPicked = id;
  await loadMyWeek();
  barInsBlickfeld('mw-actionbar');
}

async function loadMyWeek() {
  const el = document.getElementById('home-myweek');
  if (!el) return;
  if (me && me.role === 'admin') { el.innerHTML = ''; return; }
  await loadSubjectsMeta();

  let data;
  try {
    const r = await fetch('/api/calendar');
    if (!r.ok) throw new Error('http ' + r.status);
    data = await r.json();
  } catch {
    el.innerHTML = '<div class="mw-panel"><div class="lw-empty">Deine Woche ist gerade nicht abrufbar.</div></div>';
    return;
  }

  const monday = lwMonday();
  monday.setDate(monday.getDate() + _mwWoche * 7);
  const dayDates = LW_DAY_NAMES.map((_, i) => {
    const d = new Date(monday); d.setDate(monday.getDate() + i); return d;
  });
  const dayStrs = dayDates.map(lwDateStr);

  const weekSlots = (data.slots || []).filter(s => dayStrs.indexOf(s.datum) !== -1);
  // Eigene LZK dieser Woche (der Server liefert Schueler:innen nur die eigenen).
  const weekLzk = (data.lzk || []).filter(l => l.datumIso && dayStrs.includes(l.datumIso) && l.anfrage !== 'abgelehnt');

  // Veranstaltungen, bei denen man dabei ist (der Server liefert nur die eigenen).
  const vr = vstRaster(data.veranstaltungen, dayStrs);

  // Termine, die sich mit einer eigenen Buchung ueberschneiden, werden NICHT mehr
  // ausgeblendet, sondern ausgegraut angezeigt: so sieht man, dass es das Angebot
  // gibt und warum es fuer einen selbst nicht in Frage kommt. Offene Einladungen
  // zaehlen NICHT als Blocker (noch keine Zusage) und werden nie als Konflikt
  // markiert - dort muss man bewusst ab- oder zusagen koennen.
  // Den eigenen Termin mitschleppen: "überschneidet sich mit deinem Mathe-Talk um 10:45"
  // hilft weiter, ein blosses "Terminkonflikt" laesst einen suchen.
  const busy = weekSlots.filter(s => mwState(s) === 'mine').map(s => ({
    datum: s.datum,
    von: lwMin(s.uhrzeit),
    bis: (lwMin(s.uhrzeit) ?? 0) + (parseInt(s.dauer, 10) || 45),
    slot: s,
  })).filter(b => b.von !== null);

  weekSlots.forEach(s => {
    s._conflict = false;
    const base = mwState(s);
    if (base === 'mine' || base === 'invited') return;
    const von = lwMin(s.uhrzeit);
    if (von === null) return; // ohne Uhrzeit nicht beurteilbar
    const bis = von + (parseInt(s.dauer, 10) || 45);
    // Objekt statt true: mwState() prueft nur auf "wahr", die Leiste kann den Termin nennen.
    s._conflict = busy.find(b => b.datum === s.datum && von < b.bis && b.von < bis) || false;
    // Eine Veranstaltung, bei der man dabei ist (2026-11-18), sperrt die Zeit ebenso.
    if (!s._conflict) {
      const v = vstAm(vr.woche, s.datum).find(x => vstTrifft(x, von, bis - von));
      if (v) s._conflict = { veranstaltung: v };
    }
  });
  const visible = weekSlots;
  // Fuer die Aktionsleiste: sie arbeitet mit der Termin-ID aus der angetippten Kachel.
  _mwSlots = visible;
  // "Meine Termine": wo man selbst steht (gebucht, eingeladen, angefragt - auch ausgefallen) und seit
  // 2026-12-03 alles, was man noch buchen kann (mwFuerMich). Veranstaltungen und LZK bleiben, die
  // Zahlen oben zaehlen weiter alles.
  const ansicht = wocheAnsicht('schueler');
  // An vergangenen Tagen stehen nur noch die eigenen Termine (2026-12-03) - fremde Angebote von
  // gestern helfen niemandem weiter.
  const heuteIso = calDateStr(new Date());
  const kommend = visible.filter(s => s.datum >= heuteIso || mwEigen(s));
  const imRaster = ansicht === 'meine' ? kommend.filter(mwFuerMich) : kommend;
  _mwAlle = data.slots || [];
  reiterZahlenSetzen(data);

  const cells = LW_BLOCKS.map(() => LW_DAY_NAMES.map(() => []));
  const extras = [];
  imRaster.forEach(s => {
    const dayIdx = dayStrs.indexOf(s.datum);
    const start = lwMin(s.uhrzeit);
    const blockIdx = start === null ? -1 : LW_BLOCKS.findIndex(b => start >= lwMin(b.von) && start < lwMin(b.bis));
    if (blockIdx === -1) extras.push(s);
    else cells[blockIdx][dayIdx].push(s);
  });
  cells.forEach(row => row.forEach(list => list.sort((a, b) => (lwMin(a.uhrzeit) ?? 0) - (lwMin(b.uhrzeit) ?? 0))));

  const mineCount = visible.filter(s => ['mine','invited'].includes(mwState(s))).length;
  const freeCount = visible.filter(s => mwState(s) === 'free' && !slotVorbei(s)).length;
  const conflictCount = imRaster.filter(s => mwState(s) === 'conflict').length;

  const headRow = '<div></div>' + LW_DAY_NAMES.map((name, i) => lwTagKopf(name, dayDates[i], dayStrs[i], _mwWoche === 0)).join('');

  const blockRows = LW_BLOCKS.map((b, bi) => {
    const { trenner, zebra } = lwZeilenStil(bi);
    return `${trenner}<div class="lw-blockhead${zebra}">${b.label}<span>${b.von}–${b.bis}</span></div>` +
      LW_DAY_NAMES.map((_, di) => `<div class="lw-cell${zebra}${lwTagKlasse(dayStrs[di], _mwWoche === 0)}${vstBand(vr.block[bi][di], false)}">${vr.block[bi][di].map(v => vstChip(v, false)).join('')}${mwZelleHtml(cells[bi][di])}</div>`).join('');
  }).join('');

  // LZK sind ganztaegig: eine eigene Zeile ueber den Zeitbloecken, nur wenn es welche gibt.
  const lzkZeile = weekLzk.length
    ? `<div class="lw-blockhead">📝 LZK<span>ganztägig</span></div>`
      + dayStrs.map(d => `<div class="lw-cell${lwTagKlasse(d, _mwWoche === 0)}">${weekLzk.filter(l => l.datumIso === d).map(mwLzkChip).join('')}</div>`).join('')
    : '';

  const extrasHtml = extras.length ? `<div class="lw-extra">
    <div class="lw-extra-title">Weitere Termine dieser Woche</div>
    ${extras.map(s => `<div style="margin-bottom:3px;">${mwChip(s)}</div>`).join('')}
  </div>` : '';

  // Eigene Termine, die ausfallen (Lernbegleitung krank, 2026-11-19): oben ein Hinweis bis zum
  // Termin - auch fuer spaetere Wochen, sonst faellt es erst beim Blaettern auf.
  const ausfaelle = (data.slots || []).filter(s => s.ausfall && s.datum >= heuteIso
      && (s.mineAsPresenter || (s.mineAsListener && s.myInvitationStatus !== 'abgelehnt')))
    .sort((a, b) => (a.datum + (a.uhrzeit || '')).localeCompare(b.datum + (b.uhrzeit || '')));
  const ausfallHinweis = ausfaelle.length
    ? `<div class="mw-ausfall-hinweis" role="status">⚠️ Fällt aus – die Lernbegleitung ist krank: ${ausfaelle.map(s => escHtml(ausfallTermintext(s))).join(' · ')}</div>`
    : '';
  // "Bitte neu buchen" (2026-11-25): steht oben, bis wieder ein Talk im Fach gebucht ist - das
  // rechnet der Server aus (data.nachbuchen enthaelt nur offene). Neue einmal auch als Fenster.
  const nachbuchen = data.nachbuchen || [];
  const nachbuchenHinweis = nachbuchen
    .map(a => `<div class="nb-hinweis" role="status">📅 ${escHtml(nbSchuelerText(a))}</div>`).join('');

  const fmt = d => `${String(d.getDate()).padStart(2,'0')}.${String(d.getMonth()+1).padStart(2,'0')}.`;
  const andereWoche = _mwWoche > 0;
  el.innerHTML = `<div class="mw-panel${andereWoche ? ' mw-andere-woche' : ''}">
    <div class="mw-head">
      <div>
        <div class="mw-title">📅 Meine Woche${andereWoche
          ? `<span class="mw-wochenmarke">${escHtml(mwWochenName(_mwWoche))}</span>` : ''}</div>
        <div class="mw-sub">${fmt(dayDates[0])}–${fmt(dayDates[4])} ·
          ${mineCount ? `${mineCount} eigene${mineCount === 1 ? 'r' : ''} Termin${mineCount === 1 ? '' : 'e'}` : 'noch nichts gebucht'}${freeCount ? ` · ${freeCount} frei${freeCount === 1 ? 'er Platz' : 'e Plätze'}` : ''}
          ${andereWoche ? ' – in dieser Woche' : ''}
        </div>
      </div>
      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
        ${wocheUmschalter('schueler', 'Meine Termine', 'Alle Angebote')}
        <span class="mw-nav">
          <button type="button" class="mw-nav-btn" onclick="mwWocheWechseln(-1)"
            ${_mwWoche === 0 ? 'disabled title="Weiter zurück geht es nicht – Vergangenes steht im Kalender"' : 'title="Eine Woche zurück"'}
            aria-label="Eine Woche zurück">‹</button>
          <button type="button" class="mw-nav-btn" onclick="mwWocheWechseln(1)"
            title="Eine Woche weiter" aria-label="Eine Woche weiter">›</button>
          ${andereWoche ? '<button type="button" class="mw-serie-knopf" onclick="mwWocheHeute()">Heute</button>' : ''}
        </span>
        <button class="mw-serie-knopf" id="mw-serien-knopf" type="button" style="display:none;"></button>
        <button class="mw-serie-knopf" type="button" onclick="openLzkEintragModal()">📝 LZK anfragen</button>
      </div>
    </div>
    ${mwNaechstesHtml(data.slots, data.lzk)}
    ${ausfallHinweis}
    ${nachbuchenHinweis}
    ${(weekSlots.length && !imRaster.length)
      ? (ansicht === 'meine' && kommend.length
        ? '<div class="lw-empty">Diese Woche hast du keine Termine, und frei ist auch nichts mehr – „Alle Angebote“ zeigt alles.</div>'
        : '<div class="lw-empty">In dieser Woche steht für dich nichts mehr an.</div>') : ''}
    ${(imRaster.length || weekLzk.length || vr.woche.length)
      ? `<div class="lw-grid-wrap"><div class="lw-grid">${headRow}${lzkZeile}${blockRows}</div></div>`
      : weekSlots.length ? '' : '<div class="lw-empty">In dieser Woche sind noch keine Termine angelegt.</div>'}
    ${lwLegende(`
      <span>Buchstabe/Farbe = Fach${weekSlots.some(s => s.gruppenarbeit) ? ' – bei 👥 Gruppenarbeit das Fachbüro, in dem sie ist' : ''}</span>
      <span>${lwBadge('talk', 'M', 'var(--md-on-surface-variant)')} ${lwIcon('talk')} Talk – runder Fach-Buchstabe</span>
      <span>${lwBadge('input', 'M', 'var(--md-on-surface-variant)')} ${lwIcon('input')} FaBü – eckiger</span>
      <span><b>✓ von dir gebucht</b></span>
      <span><span class="lw-legende-feld ist-frei"></span> frei = noch buchbar · noch Plätze frei = Fachbüro, du kannst mitmachen</span>
      <span><span class="lw-legende-feld ist-vergeben"></span> vergeben</span>
      ${conflictCount ? '<span>✕ nicht möglich = überschneidet sich mit einem deiner Termine oder einer Veranstaltung – antippen zeigt die Angebote</span>' : ''}
      ${vr.woche.length ? '<span>📌 Veranstaltung – in der Zeit bist du verhindert</span>' : ''}
      ${weekLzk.length ? '<span>📝 LZK – ganztägig, antippen öffnet den Tag im Kalender</span>' : ''}
      <span>Termin antippen, dann erscheint unten, was damit geht.</span>
      <span>Kacheln mit ▸ fassen aufeinanderfolgende Termine zusammen – antippen zeigt sie einzeln.</span>
      <span>„Meine Termine“ zeigt, wo du dabei bist und was du noch buchen kannst (was nicht geht, eingeklappt) – „Alle Angebote“ auch Vergebenes. An vergangenen Tagen stehen nur deine Termine.</span>
      <span>Kleine Kacheln = Angebote; Ort und Lernbegleitung stehen nach dem Antippen unten.</span>`)}
    <div class="mw-bar" id="mw-actionbar"></div>
    ${extrasHtml}
  </div>`;
  // Auswahl ueberlebt das Neuzeichnen - aber nur, wenn es den Termin noch gibt
  // (storniert, abgelaufen oder in einer anderen Woche).
  if (!_mwSlots.some(s => s.id === _mwPicked)) _mwPicked = null;
  _mwBestaetigung = null;   // gilt fuer das eben Gebuchte - neu geladen stimmt z.B. die Zahl der Einladungen nicht mehr
  mwApplyPick();
  lwSerienKnoepfe();
  nachbuchenFenster(nachbuchen);
}
