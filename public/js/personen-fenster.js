// Personen-Fenster: alles zu einer Person - Halbjahr, Fach, Offenes, Lerntheken, Flammen.

// ── Personen-Fenster (seit 2026-12-04, Wunsch des Users) ──────────────────────
// Das Detailfenster der Halbjahr-Übersicht ist der Ort für „alles zu einer Person“: Halbjahr
// (◀ ▶) und Fach (oder alle Fächer) schaltet man im Fenster um, ohne die Tabelle darunter zu
// verstellen; oben steht, was gerade offen ist (LZK-Anfragen, „Bitte neu buchen“, kommende
// Termine), darunter der Stand in den Mathe-Lerntheken. Es öffnet aus der Halbjahr-Tabelle (mit
// dem Fach der Zeile) und über personOeffnen() überall, wo ein Name antippbar ist (Talks-Reiter,
// LZK-Liste, Termin-Leiste der Woche); die Daten dafür lädt es erst dann. Nur für
// Lernbegleitungen - Schüler:innen haben „Mein Halbjahr“.
let _hjd = null;    // { userId, fach: key | null (= alle), halbjahr, offen, lt, flammen: { hj: Rangliste }, lauf }
let _hjdLauf = 0;   // zählt jede Öffnung - spät eintreffende Antworten einer früheren verfallen

function hjdHalbjahrStart() {
  return hjData.halbjahre.includes(hjSelected) ? hjSelected : (hjData.halbjahre[0] || null);
}
function openHjDetail(userId, subjectKey) {
  const s = hjData.students.find(x => x.id === userId);
  if (!s) return;
  _hjd = { userId, fach: subjectKey || null, halbjahr: hjdHalbjahrStart(), offen: null, lt: null, flammen: {}, lauf: ++_hjdLauf };
  hjdRendern();
  openModal('modal-hj-detail');
  hjdNachladen(_hjd.lauf, userId);
}
// Von überall, wo ein Name steht: öffnet sofort (mit „Lade…“) und holt die Halbjahr-Daten frisch -
// die Tabelle kann seit Stunden stehen. halbjahr: aus der Flammen-Rangliste deren Halbjahr.
async function personOeffnen(userId, fachKey, halbjahr) {
  if (!me || me.role !== 'admin') return;
  const id = Number(userId);
  const lauf = ++_hjdLauf;
  const bekannt = hjData.students.find(x => x.id === id);
  _hjd = { userId: id, fach: fachKey || null, halbjahr: null, offen: null, lt: null, flammen: {}, lauf };
  document.getElementById('hjd-name').textContent = '🎓 ' + (bekannt ? bekannt.username : '…');
  document.getElementById('hjd-content').innerHTML = '<div class="hjd-klein">Lade…</div>';
  openModal('modal-hj-detail');
  hjdNachladen(lauf, id);
  await hjDatenHolen();
  if (!_hjd || _hjd.lauf !== lauf) return;
  if (!hjData.students.some(x => x.id === id)) {
    document.getElementById('hjd-content').innerHTML = '<div class="hjd-klein">Zu dieser Person gibt es keine Daten.</div>';
    return;
  }
  _hjd.halbjahr = halbjahr && hjData.halbjahre.includes(halbjahr) ? halbjahr : hjdHalbjahrStart();
  hjdRendern();
}
function hjdFach(key) {
  if (!_hjd) return;
  _hjd.fach = key || null;
  hjdRendern();
}
// halbjahre stehen neueste zuerst: ◀ (+1) geht ins ältere, ▶ (-1) ins neuere.
function hjdHalbjahr(schritt) {
  if (!_hjd) return;
  const hjs = hjData.halbjahre || [];
  const i = hjs.indexOf(_hjd.halbjahr) + schritt;
  if (i < 0 || i >= hjs.length) return;
  _hjd.halbjahr = hjs[i];
  hjdRendern();
}
function hjdRendern() {
  if (!_hjd) return;
  const s = hjData.students.find(x => x.id === _hjd.userId);
  if (!s) return;
  const hjs = hjData.halbjahre || [];
  const i = hjs.indexOf(_hjd.halbjahr);
  const aelter = i >= 0 && i < hjs.length - 1, neuer = i > 0;
  const fachKnopf = (key, name, farbe) => {
    const an = _hjd.fach === key;
    return `<button type="button" class="subject-btn${an ? ' active' : ''}" aria-pressed="${an}"
      style="${an ? `background:${farbe};border-color:${farbe};` : `color:${farbe};border-color:${farbe}66;`}"
      onclick="hjdFach(${key ? escHtml(JSON.stringify(key)) : 'null'})">${escHtml(name)}</button>`;
  };
  document.getElementById('hjd-name').textContent = '🎓 ' + s.username;
  document.getElementById('hjd-content').innerHTML = `<div class="hjd-leiste">
      <div class="hjd-hj" role="group" aria-label="Halbjahr">
        <button type="button" class="btn-icon" onclick="hjdHalbjahr(1)"${aelter ? '' : ' disabled'} title="Halbjahr davor" aria-label="Halbjahr davor">◀</button>
        <span class="hjd-hj-name">Halbjahr ${escHtml(_hjd.halbjahr || '–')}</span>
        <button type="button" class="btn-icon" onclick="hjdHalbjahr(-1)"${neuer ? '' : ' disabled'} title="Halbjahr danach" aria-label="Halbjahr danach">▶</button>
      </div>
      <div class="subject-switch" role="group" aria-label="Fach">${fachKnopf(null, 'Alle Fächer', '#64748b')}${
        orderedSubjects().map(f => fachKnopf(f.key, f.name, f.color)).join('')}</div>
    </div>
    <div id="hjd-offen">${hjdOffenHtml()}</div>
    <div id="hjd-lt">${hjdLtHtml()}</div>
    <div id="hjd-flammen">${hjdFlammenHtml()}</div>
    ${hjDetailHtml(s, _hjd.fach, { halbjahr: _hjd.halbjahr, fenster: true })}`;
  hjdFlammenNachladen();
}
// Was nicht in den Halbjahr-Daten steht: Offenes (Kalender + „Bitte neu buchen“) und der
// Lerntheken-Stand. Beides füllt seinen Platz, sobald es da ist - ohne den Rest neu zu zeichnen
// (aufgeklappte Rubriken bleiben offen).
async function hjdNachladen(lauf, userId) {
  const json = async url => {
    try { const r = await fetch(url); return r && r.ok ? await r.json() : null; } catch (e) { return null; }
  };
  const [kal, nb, schueler, meta] = await Promise.all([json('/api/calendar'), json('/api/admin/nachbuchen'),
    json('/api/admin/students'), ltMeta.length ? null : json('/api/lerntheken-meta')]);
  if (!_hjd || _hjd.lauf !== lauf) return;
  if (Array.isArray(meta) && !ltMeta.length) ltMeta = meta;
  _hjd.offen = (kal && Array.isArray(nb)) ? personOffen(userId, kal, nb, calDateStr(new Date())) : { fehler: true };
  _hjd.lt = Array.isArray(schueler) ? (schueler.find(x => x.id === userId) || { keine: true }) : { fehler: true };
  const o = document.getElementById('hjd-offen'), l = document.getElementById('hjd-lt');
  if (o) o.innerHTML = hjdOffenHtml();
  if (l) l.innerHTML = hjdLtHtml();
}
// Was zu einer Person gerade offen ist - aus den Kalender-Daten der Lernbegleitung und den
// offenen „Bitte neu buchen“. heuteIso: 'YYYY-MM-DD'. Abgesagte Einladungen zählen nicht,
// ausgefallene Termine auch nicht.
function personOffen(uid, kal, nachbuchen, heuteIso) {
  const lzk = ((kal && kal.lzk) || []).filter(l => l.userId === uid);
  const dabei = sl => sl.presenterId === uid
    || (sl.coPresenters || []).some(c => c.userId === uid && c.status !== 'abgelehnt')
    || (sl.invitees || []).some(iv => iv.listenerId === uid && iv.status !== 'abgelehnt');
  return {
    anfragen: lzk.filter(l => l.anfrage === 'offen'),
    nachbuchen: (nachbuchen || []).filter(a => a.userId === uid),
    termine: ((kal && kal.slots) || []).filter(sl => sl.datum >= heuteIso && !sl.ausfall && dabei(sl)),
    lzk: lzk.filter(l => !l.anfrage && l.status === 'ausstehend' && l.datumIso && l.datumIso >= heuteIso),
  };
}
// Was die Person bei einem Termin tut - kurz, für die Zeile unter „Kommt noch“.
function hjdRolle(sl, uid) {
  if (sl.presenterId === uid) return sl.typ === 'input' ? 'hat gebucht' : 'trägt vor';
  const c = (sl.coPresenters || []).find(x => x.userId === uid);
  if (c) return c.status === 'angenommen' ? 'trägt mit vor' : 'trägt mit vor · ⏳ noch keine Antwort';
  const iv = (sl.invitees || []).find(x => x.listenerId === uid);
  if (!iv) return '';
  if (iv.status === 'angefragt') return '⏳ fragt an';
  if (sl.typ === 'input') return 'dabei';
  return iv.status === 'angenommen' ? 'hört zu' : 'eingeladen · ⏳ noch keine Antwort';
}
function hjdOffenHtml() {
  if (!_hjd) return '';
  const o = _hjd.offen;
  if (!o) return '<div class="hjd-offen hjd-klein">Lade, was offen ist…</div>';
  if (o.fehler) return '<div class="hjd-offen hjd-klein">Was offen ist, ließ sich nicht laden.</div>';
  const fach = _hjd.fach ? subjectByKey(_hjd.fach) : null;
  const imFach = id => !fach || id === fach.id;
  // LZK ohne Fach sind Mathe-LZK (wie in der Halbjahr-Übersicht).
  const lzkImFach = l => !fach || (l.subjectId == null ? fach.key === 'mathe' : l.subjectId === fach.id);
  const fachName = id => escHtml((subjectById(id) || {}).name || '');
  const offen = [
    ...o.anfragen.filter(lzkImFach).map(l => `<div class="hjd-zeile">⏳ <b>LZK angefragt</b> · ${fachName(l.subjectId)} · ${escHtml(lzkTitel(l))}${l.datumIso ? ` · Wunsch: ${escHtml(lwFmtDay(l.datumIso))}` : ''}</div>`),
    ...o.nachbuchen.filter(a => imFach(a.subjectId)).map(a => `<div class="hjd-zeile">📅 <b>Soll neu buchen</b>${a.rolle === 'zuhoeren' ? ' (zum Zuhören)' : ''} · ${escHtml(nbTerminText(a))} ${a.anlass === 'entschuldigt' ? 'krank/entschuldigt' : 'storniert'} · ${a.gesehen ? 'hat es gesehen' : 'noch nicht gesehen'}</div>`),
  ];
  const kommt = [
    ...o.termine.filter(sl => imFach(sl.subjectId)).map(sl => ({ tag: sl.datum, zeit: sl.uhrzeit || '',
      html: `<span class="hjd-tag">${escHtml(lwFmtDay(sl.datum))}</span> ${escHtml(sl.uhrzeit || '')} · ${escHtml(lwTerminName(sl, subjectById(sl.subjectId)))} · ${escHtml(hjdRolle(sl, _hjd.userId))}${(sl.thema || sl.slotThema) ? ` · „${escHtml(sl.thema || sl.slotThema)}“` : ''}` })),
    ...o.lzk.filter(lzkImFach).map(l => ({ tag: l.datumIso, zeit: '',
      html: `<span class="hjd-tag">${escHtml(lwFmtDay(l.datumIso))}</span> 📝 ${fachName(l.subjectId)}-LZK · ${escHtml(lzkTitel(l))}` })),
  ].sort((a, b) => a.tag.localeCompare(b.tag) || a.zeit.localeCompare(b.zeit))
    .map(x => `<div class="hjd-zeile">${x.html}</div>`);
  if (!offen.length && !kommt.length) {
    return `<div class="hjd-offen hjd-klein">✓ Nichts offen${fach ? ' in ' + escHtml(fach.name) : ''}, keine kommenden Termine.</div>`;
  }
  return `<div class="hjd-offen">
    ${offen.length ? `<div class="hjd-offen-titel">Offen</div>${offen.join('')}` : ''}
    ${kommt.length ? `<div class="hjd-offen-titel">Kommt noch</div>${kommt.join('')}` : ''}
  </div>`;
}
// Stand in den Mathe-Lerntheken - wie „Arbeitsstand“ in der Lerntheken-Übersicht, kompakt.
// Zugeklappt wie alle Rubriken; steht bei „Alle Fächer“ und bei Mathe.
function hjdLtHtml() {
  if (!_hjd || (_hjd.fach && _hjd.fach !== 'mathe')) return '';
  const p = _hjd.lt;
  if (!p) return '<div class="hjd-klein" style="margin:4px 0;">Lade Lerntheken-Stand…</div>';
  if (p.fehler) return '<div class="hjd-klein" style="margin:4px 0;">Der Lerntheken-Stand ließ sich nicht laden.</div>';
  if (p.keine || !ltMeta.length) return '';
  const staende = ltMeta.map(lt => ({ lt, ...studentLtStats(p, lt) }));
  const begonnen = staende.filter(x => x.steps > 0), rest = staende.filter(x => !x.steps);
  const zeile = x => `<div class="hjd-lt">
      <div class="hjd-lt-kopf"><span>${escHtml(x.lt.title)}</span><span class="hjd-klein">${x.pct} %</span></div>
      <div class="summary-groups">${ltGruppenPills(x.lt, x.groups)}</div>
      <div class="summary-bar-wrap"><div class="summary-bar-fill" style="width:${x.pct}%;background:${x.pct === 100 ? '#16a34a' : '#d97706'};"></div></div>
    </div>`;
  return `<details class="hj-rubrik">
      <summary class="admin-title" style="font-size:12.5px;color:var(--md-on-surface-variant);">📚 Mathe-Lerntheken (${begonnen.length} begonnen)</summary>
      ${begonnen.map(zeile).join('') || '<div class="hjd-klein">Noch in keiner Lerntheke begonnen.</div>'}
      ${rest.length ? `<div class="hjd-klein" style="margin-top:4px;">Noch nicht begonnen: ${rest.map(x => escHtml(x.lt.title)).join(', ')}</div>` : ''}
    </details>`;
}
// Ein Name, der das Personen-Fenster öffnet - nur für Lernbegleitungen, sonst bleibt er Text.
// fachKey: in welchem Fach es aufgehen soll (null = alle Fächer).
function personKnopf(userId, name, fachKey, fett) {
  const n = escHtml(name || '');
  if (!me || me.role !== 'admin' || !userId) return fett ? `<strong>${n}</strong>` : n;
  return `<button type="button" class="person-link${fett ? ' fett' : ''}" title="Alles zu ${n}" onclick="event.stopPropagation();personOeffnen(${Number(userId)}${fachKey ? ', ' + escHtml(JSON.stringify(fachKey)) : ''})">${n}</button>`;
}

// Die Zeile der Person in der Flammen-Rangliste (2026-12-09) - zugeklappt wie die Rubriken, die
// Summe und der Platz stehen schon in der Überschrift. Über alle Fächer (so zählt die Rangliste),
// je Halbjahr einmal geladen; ◀ ▶ lädt das andere nach.
function hjdFlammenHtml() {
  if (!_hjd || !_hjd.halbjahr) return '';
  const d = _hjd.flammen[_hjd.halbjahr];
  if (!d || d.laedt) return '<div class="hjd-klein" style="margin:4px 0;">Lade Flammen…</div>';
  if (d.fehler) return '<div class="hjd-klein" style="margin:4px 0;">Die Flammen ließen sich nicht laden.</div>';
  const zeile = d.rows.find(r => r.userId === _hjd.userId);
  if (!zeile) return '';   // nicht in der Rangliste (etwa passiv gesetzt)
  const platzIn = nach => flammenReihe(d.rows, nach).find(x => x.s.userId === _hjd.userId).platz;
  const q = lbQuote(zeile);
  const teile = meineFlammen(zeile, { earned: 0, max: 0, teile: [] }, flammenFaecher(d.rows)).teile;
  return `<details class="hj-rubrik">
      <summary class="admin-title" style="font-size:12.5px;color:var(--md-on-surface-variant);">🔥 ${zeile.pokale || 0} Flammen${q === null ? '' : ' · ' + q + ' %'} · Platz ${platzIn('flammen')} von ${d.rows.length}${q === null ? '' : ` (nach Quote: ${platzIn('quote')}.)`}</summary>
      <div class="hjd-fl">
      ${teile.map(([icon, name, erreicht, erreichbar, bonus]) => `<div class="hjd-zeile">${icon} ${escHtml(name)}: <b>${bonus ? '+' + erreicht + ' 🔥' : erreicht + '/' + erreichbar}</b></div>`).join('')}
      <div class="hjd-klein" style="margin-top:4px;">Wie in den Ranglisten auf der Startseite: Lerntheken gesamt, LZK, Talks und Fachbüro-🔥 im ${escHtml(hjText(_hjd.halbjahr))}, alle Fächer.</div>
      </div>
    </details>`;
}
async function hjdFlammenNachladen() {
  if (!_hjd || !_hjd.halbjahr || _hjd.flammen[_hjd.halbjahr]) return;
  const { lauf, halbjahr } = _hjd;
  _hjd.flammen[halbjahr] = { laedt: true };
  let d;
  try { d = await flammenHolen(halbjahr); } catch (e) { d = { fehler: true }; }
  if (!_hjd || _hjd.lauf !== lauf) return;
  _hjd.flammen[halbjahr] = d;
  const el = document.getElementById('hjd-flammen');
  if (el) el.innerHTML = hjdFlammenHtml();
}
