// Termine im Talks-Reiter der Lernbegleitung, nach Tagen gebuendelt (2026-12-24, Vorschlag aus der
// Durchsicht). Vorher hatte jeder 15-Minuten-Termin eine eigene Karte mit vollem Datum - 50 Termine
// waren gut acht Bildschirme. Jetzt eine Karte je Tag: gebuchte Talks als Zeile, freie Zeiten
// nebeneinander; Antippen klappt auf, was man dort tun kann. Offen stehen diese und die naechste
// Woche, der Rest ist zugeklappt und wird erst beim Aufklappen gezeichnet.
// Gezeichnet wird alles aus renderTalkingAdmin() (talks-admin.js).

let _talkTageWahl = null;   // aufgeklappter Termin (Slot-id) - bleibt es, wenn er gebucht oder verschoben wird
let _talkTageAuf = {};      // von Hand auf-/zugeklappte Gruppen, z.B. { spaeter: true }

function talkTag(s) { return calDateStr(new Date(s.datum)); }

// Wohin gehoert ein Termin? 'nah' = diese und naechste Woche, 'spaeter' = danach. Vergangene:
// 'war' = gebucht, 'alt' = gebucht und aelter als ein halbes Jahr, 'leer' = nie gebucht.
function talkTageGruppe(s, heute) {
  const tag = talkTag(s);
  if (tag >= calDateStr(heute)) {
    const spaeterAb = new Date(heute);
    spaeterAb.setDate(spaeterAb.getDate() - (spaeterAb.getDay() + 6) % 7 + 14);   // Montag in zwei Wochen
    return tag < calDateStr(spaeterAb) ? 'nah' : 'spaeter';
  }
  if (!s.session_id) return 'leer';
  const halbesJahr = new Date(heute);
  halbesJahr.setMonth(halbesJahr.getMonth() - 6);
  return tag < calDateStr(halbesJahr) ? 'alt' : 'war';
}

// "2 gebucht · 1 frei" - Ausgefallenes zaehlt extra, Vergangenes ist nicht mehr "frei".
function talkTageZahl(slots, heute) {
  const n = { gebucht: 0, frei: 0, 'nicht gebucht': 0, 'fällt aus': 0 };
  slots.forEach(s => {
    n[s.ausfall ? 'fällt aus' : s.session_id ? 'gebucht' : talkTag(s) < calDateStr(heute) ? 'nicht gebucht' : 'frei']++;
  });
  return Object.keys(n).filter(k => n[k]).map(k => `${n[k]} ${k}`).join(' · ');
}

function talkTageWaehlen(slotId) {
  _talkTageWahl = _talkTageWahl === slotId ? null : slotId;   // nochmal antippen klappt zu
  renderTalkingAdmin();
}
// "Vergangene Termine" enthaelt auch die beiden Untergruppen.
function talkTageDarin(gruppe) { return gruppe === 'war' ? ['war', 'alt', 'leer'] : [gruppe]; }
function talkTageHatWahl(gruppe, heute) {
  const s = (talkingAdminSlots || []).find(x => x.id === _talkTageWahl);
  return !!s && talkTageDarin(gruppe).includes(talkTageGruppe(s, heute));
}
function talkTageUmschalten(gruppe, auf) {
  _talkTageAuf[gruppe] = auf;
  // Zugeklappt, waehrend darin etwas offen war: das ist dann auch zu - sonst bliebe die Gruppe offen.
  if (!auf && talkTageHatWahl(gruppe, new Date(new Date().toDateString()))) _talkTageWahl = null;
  renderTalkingAdmin();
}

// Am aufgeklappten Termin: das andere Format und ein Halbjahr, das nicht zum Datum passt. Das
// uebliche Halbjahr steht nicht mehr da - "2627_1" an jedem Termin sagte nichts.
function talkTageHinweise(s) {
  const hj = s.halbjahr && s.halbjahr !== halbjahrForDateClient(new Date(s.datum))
    ? ` <span class="pill">zählt für das ${escHtml(hjText(s.halbjahr))}</span>` : '';
  return talkFormatPille(s) + hj;
}
function talkTageGebuchtHtml(s, heute, tagOrt) {
  const auf = _talkTageWahl === s.id;
  const leute = talkPersonen(s);
  const vortragende = leute.filter(p => p.vortrag && p.einladung !== 'abgelehnt').map(p => escHtml(p.name)).join(' & ');
  const zuhoerende = leute.filter(p => !p.vortrag && p.einladung !== 'abgelehnt').length;
  const offen = leute.filter(p => talkPersonDabei(p) && p.status === 'ausstehend').length;
  const ohneAntwort = leute.filter(p => p.einladung === 'eingeladen' && p.status === 'ausstehend').length;
  const stand = s.ausfall ? '<span class="pill">🤒 fällt aus</span>'
    : talkTagErreicht(s, heute) ? `<span class="pill ${offen ? 'pill-yellow' : 'pill-green'}">${offen ? offen + ' offen' : '✓ alle bewertet'}</span>`
    : ohneAntwort ? `<span class="pill">⏳ ${ohneAntwort} ohne Antwort</span>` : '';
  const zeile = `<button type="button" class="tzb-talk${auf ? ' aktiv' : ''}" aria-expanded="${auf}" onclick="talkTageWaehlen(${s.id})">
      <span class="tzb-wann">${escHtml(s.uhrzeit || '')}</span>
      <span class="tzb-was">${s.bezeichnung ? `<b>${escHtml(s.bezeichnung)}</b> · ` : ''}${s.thema ? `„${escHtml(s.thema)}“ · ` : ''}🎤 ${vortragende || 'gelöschtes Konto'} · 👂 ${zuhoerende}${talkTageOrt(s, tagOrt) ? ' · ' + escHtml(talkTageOrt(s, tagOrt)) : ''}</span>
      ${stand}
    </button>`;
  if (!auf) return zeile;
  const hinweise = talkTageHinweise(s);
  return zeile + `<div class="tzb-personen">${hinweise ? `<div>${hinweise}</div>` : ''}${talkKarteHtml(s, heute)}
      <div class="tzb-aktionen">
        <button type="button" class="btn-sm" onclick="openTalkBeteiligte(${s.session_id}, 'talks')">👥 Beteiligte / einladen</button>
        <button type="button" class="btn-sm" onclick="openTalkingSlotEditModal(${s.id})">✏️ Termin verschieben</button>
        <button type="button" class="btn-sm loeschen" onclick="cancelTalkingSession(${s.session_id})">🗑 Buchung stornieren</button>
      </div>
    </div>`;
}
function talkTageFreiHtml(frei, heute, tagOrt) {
  if (!frei.length) return '';
  const wahl = frei.find(s => s.id === _talkTageWahl);
  const chip = s => `<button type="button" class="talktag-zeit${s === wahl ? ' aktiv' : ''}" aria-expanded="${s === wahl}" onclick="talkTageWaehlen(${s.id})">${
    [s.uhrzeit, s.bezeichnung, talkTageOrt(s, tagOrt), s.ausfall && '🤒 fällt aus'].filter(Boolean).map(x => escHtml(x)).join(' · ') || 'ohne Uhrzeit'}</button>`;
  const vorbei = talkTag(frei[0]) < calDateStr(heute);
  return `<div class="talktag-frei"><span>${vorbei ? 'nicht gebucht' : 'frei'}</span>${frei.map(chip).join('')}</div>`
    + (!wahl ? '' : `<div class="tzb-personen talktag-tun"><b>${escHtml(wahl.uhrzeit || '')}</b>${wahl.slotThema ? ` <span>„${escHtml(wahl.slotThema)}“</span>` : ''}${talkTageHinweise(wahl)}
      <button type="button" class="btn-sm" onclick="openTalkEinteilen(${wahl.id}, 'talks')">+ einteilen</button>
      <button type="button" class="btn-sm" onclick="openTalkingSlotEditModal(${wahl.id})">✏️ verschieben</button>
      <button type="button" class="btn-sm loeschen" onclick="deleteTalkingSlot(${wahl.id})">🗑 löschen</button>
    </div>`);
}
// Der Ort des Tages (der haeufigste) steht einmal im Kopf, am Termin nur, was davon abweicht.
function talkTageTagOrt(slots) {
  const n = {};
  slots.forEach(s => { n[s.ort || ''] = (n[s.ort || ''] || 0) + 1; });
  return Object.keys(n).sort((a, b) => n[b] - n[a])[0];
}
function talkTageOrt(s, tagOrt) { return (s.ort || '') === tagOrt ? '' : s.ort || 'ohne Ort'; }
// Eine Karte je Tag.
function talkTageTagHtml(slots, heute, mitJahr) {
  const tag = talkTag(slots[0]);
  const wort = mwTagWort(tag, heute), datum = lwFmtDay(tag) + (mitJahr ? tag.slice(0, 4) : '');
  const tagOrt = talkTageTagOrt(slots);
  return `<div class="talktag">
    <div class="talktag-kopf"><b>${wort === 'Heute' || wort === 'Morgen' ? wort + ' · ' : ''}${datum}</b>
      <span>${talkTageZahl(slots, heute)}</span>${tagOrt ? `<span class="talktag-ort">${escHtml(tagOrt)}</span>` : ''}</div>
    ${slots.filter(s => s.session_id).map(s => talkTageGebuchtHtml(s, heute, tagOrt)).join('')}
    ${talkTageFreiHtml(slots.filter(s => !s.session_id), heute, tagOrt)}
  </div>`;
}
function talkTageListeHtml(slots, heute, { rueckwaerts = false, mitJahr = false } = {}) {
  const tage = new Map();
  [...slots].sort(talkFrueher).forEach(s => {
    const t = talkTag(s);
    if (!tage.has(t)) tage.set(t, []);
    tage.get(t).push(s);
  });
  const liste = [...tage.values()];
  if (rueckwaerts) liste.reverse();   // neuester Tag oben, innerhalb des Tages weiter nach Uhrzeit
  return liste.map(l => talkTageTagHtml(l, heute, mitJahr)).join('');
}
// Zuklappbare Gruppe. Offen, wenn der aufgeklappte Termin darin liegt (gerade auf spaeter
// verschoben), sonst wie von Hand gestellt, sonst wie vorgegeben. Einmal so geoeffnet bleibt sie
// offen - sonst klappte sie unter dem Finger zu, sobald der Termin zugeklappt oder geloescht ist.
function talkTageKlappHtml(gruppe, titel, zahl, heute, vorgabe, inhalt) {
  if (talkTageHatWahl(gruppe, heute)) _talkTageAuf[gruppe] = true;
  const auf = gruppe in _talkTageAuf ? _talkTageAuf[gruppe] : vorgabe;
  return `<details class="talktag-gruppe"${auf ? ' open' : ''}>
    <summary onclick="event.preventDefault();talkTageUmschalten('${gruppe}', ${!auf})">${titel} <span>· ${zahl}</span></summary>
    ${auf ? inhalt() : ''}
  </details>`;
}
function talkTermineHtml(slots, heute) {
  if (!slots.length) return '<div class="lzk-ue-leer">Noch keine Termine angelegt.</div>';
  const g = { nah: [], spaeter: [], war: [], alt: [], leer: [] };
  slots.forEach(s => g[talkTageGruppe(s, heute)].push(s));
  const vergangen = [...g.war, ...g.alt, ...g.leer];
  const klapp = (gruppe, titel, zahl, vorgabe, inhalt) => talkTageKlappHtml(gruppe, titel, zahl, heute, vorgabe, inhalt);
  return `<div class="talktag-titel">Diese und nächste Woche</div>
    ${talkTageListeHtml(g.nah, heute) || '<div class="lzk-ue-leer">Keine Termine.</div>'}
    ${g.spaeter.length ? klapp('spaeter', 'Später', talkTageZahl(g.spaeter, heute), !g.nah.length,   // Ferien: gleich offen
      () => talkTageListeHtml(g.spaeter, heute)) : ''}
    ${vergangen.length ? klapp('war', 'Vergangene Termine', talkTageZahl(vergangen, heute), false, () =>
      talkTageListeHtml(g.war, heute, { rueckwaerts: true })
      + (g.leer.length ? klapp('leer', 'Nicht gebuchte Termine', g.leer.length, false,
        () => talkTageListeHtml(g.leer, heute, { rueckwaerts: true, mitJahr: true })) : '')
      + (g.alt.length ? klapp('alt', 'Vor mehr als 6 Monaten', g.alt.length, false,
        () => talkTageListeHtml(g.alt, heute, { rueckwaerts: true, mitJahr: true })) : '')) : ''}`;
}
