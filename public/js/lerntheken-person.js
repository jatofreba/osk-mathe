// Lerntheken einer Person (Tipp auf den Namen in der Lerntheken-Übersicht): freischalten, Kurs, ansehen,
// Korrektur, LZK - und das Fenster "🔓 Freischalten" für mehrere Personen auf einmal.
// Stand, Korrektur und Zeichnen der Liste: lerntheken-uebersicht.js.

// ══ Fenster einer Person ══════════════════════════════════════════════════════
let _ltPerson = null;   // { id, auf: Set(Lerntheken-Schlüssel), aendern: 'lerntheke|gruppe' oder null }

function ltPersonOeffnen(userId) {
  const s = allStudents.find(x => x.id === userId);
  if (!s) return;
  // Aufgeklappt: woran sie gerade arbeitet und wo etwas wartet.
  const auf = ltMeta.filter(lt => { const st = ltStand(s, lt); return lt === ltAktuell(s) || st.pruefen.length || st.geplant.length; });
  _ltPerson = { id: userId, auf: new Set(auf.map(lt => lt.key)), aendern: null };
  ltPersonZeichnen();
  openModal('modal-lt-person');
}
function ltPersonZeichnen() {
  const s = _ltPerson && allStudents.find(x => x.id === _ltPerson.id);
  if (!s) return;
  document.getElementById('ltp-name').textContent = s.username;
  document.getElementById('ltp-kopf').innerHTML = `<span class="ue-leise">zuletzt aktiv: ${ueWann(s)}</span>
    <span>Mathe-Kurs</span>${kursWahlHtml(s, s.kurs || 'E', '')}`;
  const akt = ltAktuell(s);
  document.getElementById('ltp-inhalt').innerHTML = [...ltMeta].sort((a, b) => (b === akt) - (a === akt))
    .map(lt => ltPersonKarteHtml(s, lt, lt === akt)).join('') || '<p class="ue-leise">Keine Mathe-Lerntheken gefunden.</p>';
}
function kursWahlHtml(s, kurs, ltKey) {
  return `<span class="ue-kurs" role="group" aria-label="${ltKey ? 'Kurs in dieser Lerntheke' : 'Mathe-Kurs'}">${['E', 'G'].map(k =>
    `<button type="button" class="${k === kurs ? 'an' : ''}" aria-pressed="${k === kurs}" onclick="ltKursSetzen(${s.id}, '${k}', ${ueArg(ltKey)})">${k}</button>`).join('')}</span>`;
}
function ltFrei(s, ltKey) {
  const a = (s.access || []).find(x => x.lerntheke === ltKey);
  return !!a && !a.gesperrt;
}
function ltPersonKarteHtml(s, lt, aktuell) {
  const st = ltStand(s, lt), frei = ltFrei(s, lt.key), auf = _ltPerson.auf.has(lt.key), titel = escHtml(ueTitel(lt));
  return `<div class="ltp-karte${frei ? '' : ' zu'}">
    <div class="ltp-zeile">
      <button type="button" class="ltp-titel" aria-expanded="${auf}" onclick="ltPersonKlappen(${ueArg(lt.key)})"><span aria-hidden="true">${auf ? '▾' : '▸'}</span> ${titel}${aktuell ? ' <span class="ue-leise">· arbeitet gerade hier</span>' : ''}</button>
      ${frei || st.pct ? `<span class="ue-leise">${st.pct} %</span>` : ''}
      ${frei ? kursWahlHtml(s, st.kurs, lt.key) : ''}
      ${frei || st.pct ? `<button type="button" class="btn-icon" onclick="closeModal('modal-lt-person');viewStudent(${s.id}, ${ueArg(s.username)}, ${ueArg(lt.key)})">👁 Ansehen</button>` : ''}
      ${frei ? '' : '<span class="ue-leise">gesperrt</span>'}
      <button type="button" class="ue-schalter" role="switch" aria-checked="${frei}" aria-label="${titel} freigeschaltet" onclick="toggleAccess(${s.id}, ${ueArg(lt.key)}, ${frei})"></button>
    </div>
    ${auf ? Object.keys(lt.groups).map(g => ltPersonGruppeHtml(s, st, g)).join('') : ''}
  </div>`;
}
function ltPersonGruppeHtml(s, stand, g) {
  const lt = stand.lt, st = stand.groups[g], e = stand.lzk[g];
  // Aufbau entfällt im G-Kurs - außer es steht dort schon etwas (Kurs später gewechselt).
  if (!stand.zaehlt(g) && !st.done && !st.abgabe && !e) return '';
  const wieviel = st.done > st.req ? `${st.done} Stationen (${st.req} nötig)` : `${st.done} von ${st.req} Stationen`;
  const abgabe = g === 'Pflicht' ? '' : ltPersonAbgabeHtml(s, lt, g, st);
  const lzk = !LZK_TYPEN.includes(g) ? ''
    : `${e ? `<span>LZK ${lzkKurzHtml(e)}</span> ` : ''}<button type="button" class="btn-icon" onclick="openLzkModal(${s.id}, ${ueArg(s.username)}, ${ueArg(lt.key)}, '${g}')">${e ? '✎ ändern' : '+ LZK'}</button>`;
  return `<div class="ltp-gruppe"><b>${lt.groups[g].emoji || ''} ${escHtml(g)}</b>
    <span>${wieviel}${st.done >= st.req && !st.stationsOk ? '<br><span class="ue-leise">Pflichtstation fehlt</span>' : ''}</span>
    <span>${abgabe}</span><span>${lzk}</span></div>`;
}
function ltPersonAbgabeHtml(s, lt, g, st) {
  if (st.korStatus === 'ausstehend') return st.abgabe ? korrekturKnoepfe(s, lt, g, '📋 abgegeben') : '<span class="ue-leise">noch keine Abgabe</span>';
  if (_ltPerson.aendern === lt.key + '|' + g) return `${korrekturKnoepfe(s, lt, g, '')}
    <button type="button" class="btn-icon" onclick="setKorrektur(${s.id}, ${ueArg(g)}, 'ausstehend', ${ueArg(lt.key)})">↺ offen</button>`;
  return `<span class="${st.korOk ? 'ue-ok' : 'ue-nein'}">${KORREKTUR_TEXT[st.korStatus]}</span>
    <button type="button" class="btn-icon" onclick="ltPersonAendern(${ueArg(lt.key + '|' + g)})">ändern</button>`;
}
function ltPersonKlappen(ltKey) {
  const auf = _ltPerson.auf;
  if (!auf.delete(ltKey)) auf.add(ltKey);
  ltPersonZeichnen();
}
function ltPersonAendern(marke) {
  _ltPerson.aendern = marke;
  ltPersonZeichnen();
}

// Freigabe-Eintrag in den geladenen Daten ändern - bis zum nächsten Laden zeigt alles daraus.
function ltZugangMerken(userId, ltKey, neu) {
  const s = allStudents.find(x => x.id === userId);
  if (!s) return;
  const a = (s.access || []).find(x => x.lerntheke === ltKey);
  if (a) Object.assign(a, neu); else (s.access = s.access || []).push({ lerntheke: ltKey, gesperrt: true, kurs: null, ...neu });
}
async function toggleAccess(userId, ltKey, gesperrt) {
  if (!(await sendeOderMelde('/api/admin/access', { userId, lerntheke: ltKey, gesperrt },
    gesperrt ? 'Das Sperren hat nicht geklappt.' : 'Das Freischalten hat nicht geklappt.'))) return;
  ltZugangMerken(userId, ltKey, { gesperrt });
  ueNeuZeichnen();
  loadStudents();
}
// ltKey '' = der Mathe-Kurs; sonst nur in dieser Lerntheke (geht dem Mathe-Kurs dort vor).
async function ltKursSetzen(userId, kurs, ltKey) {
  const s = allStudents.find(x => x.id === userId), lt = ltMeta.find(l => l.key === ltKey);
  if (!s || kurs === (lt ? kursInLt(s, lt) : s.kurs || 'E')) return;
  if (!(await sendeOderMelde('/api/admin/set-kurs', lt ? { userId, kurs, lerntheke: ltKey } : { userId, kurs }, 'Der Kurs ließ sich nicht ändern.'))) return;
  if (lt) ltZugangMerken(userId, ltKey, { gesperrt: false, kurs });
  else allStudents.filter(x => x.id === userId).forEach(x => { x.kurs = kurs; x.subject_kurs = { ...x.subject_kurs, mathe: kurs }; });
  ueNeuZeichnen();
  loadStudents();
}

// ══ Eine Lerntheke für mehrere freischalten ═══════════════════════════════════
let _frei = null;   // { lt, vorher: Set(ids), an: Set(ids) } - vorher = freigeschaltet beim Öffnen
const freiPersonen = () => allStudents.filter(s => s.aktiv !== false);

function openFreischalten() {
  // Vorgewählt: die gefilterte Lerntheke, sonst die erste, die noch nicht alle haben.
  const lt = ltMeta.find(l => l.key === ueFilter.lt) || ltMeta.find(l => freiPersonen().some(s => !ltFrei(s, l.key))) || ltMeta[0];
  if (!lt) return;
  freiWaehlen(lt.key);
  openModal('modal-freischalten');
}
function freiWaehlen(ltKey) {
  const frei = key => freiPersonen().filter(s => ltFrei(s, key)).map(s => s.id);
  _frei = { lt: ltKey, vorher: new Set(frei(ltKey)), an: new Set(frei(ltKey)) };
  const alle = freiPersonen().length;
  document.getElementById('frei-lt').innerHTML = ltMeta.map(l =>
    `<option value="${escHtml(l.key)}">${escHtml(ueTitel(l))} (${frei(l.key).length} von ${alle})</option>`).join('');
  document.getElementById('frei-lt').value = ltKey;
  freiZeichnen();
}
function freiZeichnen() {
  document.getElementById('frei-personen').innerHTML = freiPersonen().map(s =>
    `<label><input type="checkbox"${_frei.an.has(s.id) ? ' checked' : ''} onchange="freiHaken(${s.id}, this.checked)"><span>${escHtml(s.username)}</span></label>`).join('');
  freiKnopf();
}
function freiAenderungen() {
  return { freischalten: [..._frei.an].filter(id => !_frei.vorher.has(id)), sperren: [..._frei.vorher].filter(id => !_frei.an.has(id)) };
}
const freiText = a => [a.freischalten.length ? a.freischalten.length + ' freischalten' : '', a.sperren.length ? a.sperren.length + ' sperren' : ''].filter(Boolean).join(' · ');
function freiKnopf() {
  const t = freiText(freiAenderungen()), k = document.getElementById('frei-ok');
  k.textContent = t || 'Nichts geändert';
  k.disabled = !t;
}
function freiHaken(id, an) {
  if (an) _frei.an.add(id); else _frei.an.delete(id);
  freiKnopf();
}
function freiAlle(an) {
  _frei.an = new Set(an ? freiPersonen().map(s => s.id) : []);
  freiZeichnen();
}
async function freiLtWechsel(wahl) {
  const neu = wahl.value, t = freiText(freiAenderungen());
  if (t && !(await rueckfrage(`Änderungen verwerfen? Noch nicht gespeichert: ${t}.`, { ja: 'Verwerfen' }))) { wahl.value = _frei.lt; return; }
  freiWaehlen(neu);
}
async function freiSpeichern() {
  const a = freiAenderungen(), { lt } = _frei;
  if (!freiText(a)) return;
  if (!(await sendeOderMelde('/api/admin/access/mehrere', { lerntheke: lt, ...a }, 'Das Freischalten hat nicht geklappt.'))) return;
  a.freischalten.forEach(id => ltZugangMerken(id, lt, { gesperrt: false }));
  a.sperren.forEach(id => ltZugangMerken(id, lt, { gesperrt: true }));
  closeModal('modal-freischalten');
  meldung(`${ueTitel(ltMeta.find(l => l.key === lt))}: ${[a.freischalten.length ? a.freischalten.length + ' freigeschaltet' : '', a.sperren.length ? a.sperren.length + ' gesperrt' : ''].filter(Boolean).join(', ')}.`);
  ueNeuZeichnen();
  loadStudents();
}
