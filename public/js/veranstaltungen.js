// Veranstaltungen: Tage/Blöcke für die ganze Gruppe oder einen Teil sperren.

// ── Veranstaltungen (Nutzerwunsch 2026-11-18) ─────────────────────────────────────
// Besondere Zeiten (ILePs, Forumstheater, Laienreanimation ...) fuer die ganze Gruppe oder einen
// Teil davon. Wer dabei ist, kann in der Zeit nichts buchen und nicht dazukommen; bei der ganzen
// Gruppe wird dort auch nichts angelegt - das prueft der Server, die Seite zeigt es nur an.
// Daten: calData.veranstaltungen bzw. die Woche der Schueler:innen (beides /api/calendar).
// Zeitfenster an jedem Tag in Minuten - dieselbe Regel wie veranstaltungFenster/-Trifft in server.js.
function vstFenster(v) {
  const a = lwMin(v.von), b = lwMin(v.bis);
  return (a === null || b === null) ? [0, 24 * 60] : [a, b];
}
function vstTrifft(v, start, dauer) {
  const [a, b] = vstFenster(v);
  return start === null ? (a === 0 && b === 24 * 60) : (start < b && a < start + dauer);
}
function vstAm(liste, datum) { return (liste || []).filter(v => v.datumVon <= datum && datum <= v.datumBis); }
function vstZeitText(v) { return v.von ? `${v.von}–${v.bis}` : 'ganzer Tag'; }
function vstTageText(v) { return v.datumVon === v.datumBis ? lwFmtDay(v.datumVon) : `${lwFmtDay(v.datumVon)} – ${lwFmtDay(v.datumBis)}`; }
// Wer dabei ist - fuer Lernbegleitungen: "ganze Gruppe", bis drei Namen, sonst die Anzahl.
function vstWerText(v) {
  if (v.alle) return 'ganze Gruppe';
  const namen = (v.personen || []).map(p => p.username);
  return namen.length <= 3 ? namen.join(', ') : `${namen.length} Personen`;
}
// Kachel im Wochenraster; fuer Lernbegleitungen antippbar (bearbeiten).
function vstChip(v, admin) {
  const wer = admin ? vstWerText(v) : (v.alle ? 'ganze Gruppe' : 'du bist dabei');
  const tip = escHtml([v.titel, vstTageText(v), vstZeitText(v), wer].join(' · '));
  const klick = admin ? ` role="button" tabindex="0" onclick="openVeranstaltung(${v.id})"`
    + ` onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();openVeranstaltung(${v.id});}"` : '';
  return `<div class="lw-chip vst-chip" title="${tip}" aria-label="${tip}"${klick}>
    <div class="lw-chip-time">📌 ${escHtml(v.titel)}</div>
    <div class="lw-chip-meta">${escHtml(vstZeitText(v))} · ${escHtml(wer)}</div></div>`;
}
// Veranstaltungen einer Woche fuers Raster: als Kachel in jedem Block, den sie beruehren - eine
// ganztaegige also in allen Feldern des Tages (Wunsch des Users 2026-11-18; vorher stand sie in
// einer eigenen Zeile ueber den Bloecken).
function vstRaster(liste, dayStrs) {
  const woche = (liste || []).filter(v => dayStrs.some(d => v.datumVon <= d && d <= v.datumBis));
  return {
    woche,
    block: LW_BLOCKS.map(b => dayStrs.map(d => vstAm(woche, d)
      .filter(v => vstTrifft(v, lwMin(b.von), lwMin(b.bis) - lwMin(b.von))))),
  };
}
// Streifen fuer ein Feld: Lernbegleitungen sehen ihn, wo eine Veranstaltung der ganzen Gruppe liegt
// (dort wird nichts angelegt), Schueler:innen bei jeder eigenen - die Zeit ist fuer sie verplant.
function vstBand(liste, admin) {
  return liste.some(v => !admin || v.alle) ? ' vst-band' : '';
}
// Eine Reihe hat Tage einer Veranstaltung fuer die ganze Gruppe ausgelassen.
function vstGesperrtText(gesperrt) {
  return 'Nicht angelegt, weil dort eine Veranstaltung für die ganze Gruppe ist:\n'
    + gesperrt.map(g => `· ${lwFmtDay(g.datum)}: ${g.titel}`).join('\n');
}

// Liste aller Veranstaltungen (Knopf in Mein Kalender).
function openVeranstaltungen() { vstListeRender(); openModal('modal-veranstaltungen'); }
function vstListeRender() {
  const el = document.getElementById('vstl-inhalt');
  if (!el) return;
  const heute = calDateStr(new Date());
  const alle = calData.veranstaltungen || [];
  const kommend = alle.filter(v => v.datumBis >= heute);
  const vorbei = alle.filter(v => v.datumBis < heute).reverse();
  const zeile = v => `<div class="vst-zeile"><div style="flex:1;min-width:0;"><strong>📌 ${escHtml(v.titel)}</strong>
      <div style="font-size:12px;color:var(--md-on-surface-variant);">${escHtml(vstTageText(v))} · ${escHtml(vstZeitText(v))} · ${escHtml(vstWerText(v))}</div></div>
      <button class="btn-icon" onclick="openVeranstaltung(${v.id})" title="Bearbeiten" aria-label="${escHtml(v.titel)} bearbeiten">✎</button></div>`;
  el.innerHTML = (kommend.length ? kommend.map(zeile).join('') : '<div class="lw-empty">Keine anstehenden Veranstaltungen.</div>')
    + (vorbei.length ? `<details style="margin-top:10px;"><summary>Vergangene (${vorbei.length})</summary>${vorbei.map(zeile).join('')}</details>` : '');
}

// Formular: neu (vor = Vorbelegung aus dem angetippten Feld) oder bearbeiten.
let _vst = null;   // { id | null, geprueft: die zuletzt gepruefte Eingabe (JSON) | null }
function openVeranstaltungNeu(vor) {
  const v = vor || {};
  const tag = v.datumVon || calSelected || calDateStr(new Date());
  vstFormular({ id: null, titel: '', datumVon: tag, datumBis: v.datumBis || tag, von: v.von || null, bis: v.bis || null,
    alle: true, personen: [] });
}
function openVeranstaltung(id) {
  const v = (calData.veranstaltungen || []).find(x => x.id === id);
  if (v) vstFormular(v);
}
function vstFormular(v) {
  _vst = { id: v.id || null, geprueft: null };
  document.getElementById('vst-kopf').textContent = v.id ? '📌 Veranstaltung bearbeiten' : '📌 Veranstaltung eintragen';
  document.getElementById('vst-titel').value = v.titel || '';
  document.getElementById('vst-von-tag').value = v.datumVon;
  document.getElementById('vst-bis-tag').value = v.datumBis || v.datumVon;
  const von = document.getElementById('vst-block-von'), bis = document.getElementById('vst-block-bis');
  von.innerHTML = LW_BLOCKS.map((b, i) => `<option value="${i}">${escHtml(b.label)} (ab ${b.von})</option>`).join('');
  bis.innerHTML = LW_BLOCKS.map((b, i) => `<option value="${i}">${escHtml(b.label)} (bis ${b.bis})</option>`).join('');
  const iVon = LW_BLOCKS.findIndex(b => b.von === v.von), iBis = LW_BLOCKS.findIndex(b => b.bis === v.bis);
  von.value = String(iVon === -1 ? 0 : iVon);
  bis.value = String(iBis === -1 ? LW_BLOCKS.length - 1 : iBis);
  document.getElementById('vst-zeit').value = v.von ? 'bloecke' : 'tag';
  document.getElementById('vst-alle').checked = v.alle !== false;
  document.getElementById('vst-einzelne').checked = v.alle === false;
  const dabei = new Set((v.personen || []).map(p => p.id));
  document.getElementById('vst-suche').value = '';
  document.getElementById('vst-personen-keiner').hidden = true;
  document.getElementById('vst-personen').innerHTML = (calClassmates || []).map(c =>
    `<label data-name="${personenName(c)}" style="display:flex;align-items:center;gap:6px;padding:3px 0;">
      <input type="checkbox" value="${c.id}" class="vst-p-cb"${dabei.has(c.id) ? ' checked' : ''} onchange="personenAlleStand('vst-personen'); vstGeaendert()"> ${escHtml(c.username)}
    </label>`).join('') || '<span style="color:var(--md-on-surface-variant);font-size:13px;">Keine Schüler:innen gefunden.</span>';
  document.getElementById('vst-loeschen').style.display = v.id ? '' : 'none';
  document.getElementById('vst-kollisionen').innerHTML = '';
  document.getElementById('vst-error').style.display = 'none';
  document.getElementById('vst-speichern').textContent = 'Speichern';
  vstZeitUmschalten();
  vstWerUmschalten();
  openModal('modal-veranstaltung');
}
function vstZeitUmschalten() {
  document.getElementById('vst-bloecke').style.display = document.getElementById('vst-zeit').value === 'bloecke' ? 'flex' : 'none';
  vstGeaendert();
}
function vstWerUmschalten() {
  document.getElementById('vst-personen-box').style.display = document.getElementById('vst-einzelne').checked ? '' : 'none';
  personenAlleStand('vst-personen');
  vstGeaendert();
}
function vstVonTagGeaendert() {
  const von = document.getElementById('vst-von-tag').value, bis = document.getElementById('vst-bis-tag');
  if (von && (!bis.value || bis.value < von)) bis.value = von;
  vstGeaendert();
}
// Nach dem Pruefen geaendert: die Liste darunter passt nicht mehr - beim Speichern neu pruefen.
function vstGeaendert() {
  if (!_vst || !_vst.geprueft) return;
  _vst.geprueft = null;
  document.getElementById('vst-kollisionen').innerHTML = '';
  document.getElementById('vst-speichern').textContent = 'Speichern';
}
function vstLesen() {
  const titel = document.getElementById('vst-titel').value.trim();
  if (!titel) return { fehler: 'Bitte angeben, was stattfindet.' };
  const datumVon = document.getElementById('vst-von-tag').value;
  if (!datumVon) return { fehler: 'Bitte ein Datum angeben.' };
  const datumBis = document.getElementById('vst-bis-tag').value || datumVon;
  let von = null, bis = null;
  if (document.getElementById('vst-zeit').value === 'bloecke') {
    const i = parseInt(document.getElementById('vst-block-von').value), j = parseInt(document.getElementById('vst-block-bis').value);
    if (j < i) return { fehler: 'Der letzte Block liegt vor dem ersten.' };
    von = LW_BLOCKS[i].von; bis = LW_BLOCKS[j].bis;
  }
  const alle = document.getElementById('vst-alle').checked;
  const personen = alle ? [] : [...document.querySelectorAll('.vst-p-cb')].filter(b => b.checked).map(b => parseInt(b.value));
  if (!alle && !personen.length) return { fehler: 'Bitte wählen, wer dabei ist – oder „Ganze Gruppe“.' };
  return { titel, datumVon, datumBis, von, bis, alle, personen };
}
function vstKollisionenHtml(k) {
  const termin = x => `${escHtml(lwFmtDay(x.datum))} ${escHtml(x.uhrzeit || '')} · ${escHtml((x.fach || '') + (x.typ === 'input' ? '-FaBü' : '-Talk'))}`;
  const n = k.frei.length;
  return `<div class="vst-kollision"><strong>In dieser Zeit liegt schon etwas:</strong>
    ${n ? `<div style="margin-top:6px;">${n} freie${n === 1 ? 'r' : ''} Termin${n === 1 ? '' : 'e'}: ${k.frei.map(termin).join(' · ')}</div>
      <label style="display:flex;align-items:center;gap:6px;margin-top:4px;"><input type="checkbox" id="vst-frei-loeschen" checked> Die freien gleich löschen – buchen kann sie ohnehin niemand mehr</label>` : ''}
    ${k.gebucht.length ? `<div style="margin-top:6px;">Gebucht – bleibt stehen, bitte selbst klären (z.B. 🤒 oder „☰ Termine verwalten“):
      <ul style="margin:4px 0 0 18px;padding:0;">${k.gebucht.map(x => `<li>${termin(x)}${x.personen.length ? ' – ' + escHtml(x.personen.join(', ')) : ''}</li>`).join('')}</ul></div>` : ''}
  </div>`;
}
// Speichern in zwei Schritten: erst nachsehen, was in der Zeit schon liegt - liegt etwas da,
// steht es unter dem Formular und der Knopf heisst "Trotzdem speichern".
async function vstSpeichern() {
  const fehler = document.getElementById('vst-error');
  const zeige = t => { fehler.textContent = t; fehler.style.display = t ? 'block' : 'none'; };
  zeige('');
  if (!_vst) return;
  const body = vstLesen();
  if (body.fehler) return zeige(body.fehler);
  const url = _vst.id ? `/api/admin/veranstaltungen/${_vst.id}` : '/api/admin/veranstaltungen';
  const sende = async extra => {
    const r = await fetch(url, { method: _vst.id ? 'PUT' : 'POST', headers: {'Content-Type':'application/json'},
      body: JSON.stringify({ ...body, ...extra }) });
    return { r, d: await r.json().catch(() => ({})) };
  };
  const eingabe = JSON.stringify(body);
  if (_vst.geprueft !== eingabe) {
    const { r, d } = await sende({ pruefen: true });
    if (!r.ok) return zeige(d.error || 'Fehler beim Prüfen.');
    const k = d.kollisionen || { frei: [], gebucht: [] };
    if (k.frei.length || k.gebucht.length) {
      _vst.geprueft = eingabe;
      document.getElementById('vst-kollisionen').innerHTML = vstKollisionenHtml(k);
      document.getElementById('vst-speichern').textContent = 'Trotzdem speichern';
      return;
    }
  }
  const loeschen = document.getElementById('vst-frei-loeschen');
  const { r, d } = await sende({ freieLoeschen: !!(loeschen && loeschen.checked) });
  if (!r.ok) return zeige(d.error || 'Fehler beim Speichern.');
  closeModal('modal-veranstaltung');
  await vstNeuLaden();
}
async function vstLoeschen() {
  if (!_vst || !_vst.id) return;
  const v = (calData.veranstaltungen || []).find(x => x.id === _vst.id);
  if (!(await rueckfrage(`„${v ? v.titel : 'Veranstaltung'}“ löschen? Die Zeit ist danach wieder frei.`, { ja: 'Löschen', gefahr: true }))) return;
  const r = await fetch(`/api/admin/veranstaltungen/${_vst.id}`, { method: 'DELETE' });
  if (!r.ok) {
    const d = await r.json().catch(() => ({}));
    const fehler = document.getElementById('vst-error');
    fehler.textContent = d.error || 'Fehler beim Löschen.'; fehler.style.display = 'block';
    return;
  }
  closeModal('modal-veranstaltung');
  await vstNeuLaden();
}
// Danach: Kalender und Woche neu - und ist die Liste offen, zeigt sie gleich den neuen Stand.
async function vstNeuLaden() {
  await loadCalendar();
  vstListeRender();
}
