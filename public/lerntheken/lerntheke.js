// Shared JS engine for all lerntheken
// Constants (KEY, META, CONTENT, etc.) are defined inline in each HTML file


// ── Flammen-System ────────────────────────────────────────────────────────────
function trophyCount(done, req, total) {
  if (done < req || total <= 0) return 0;
  const extra = total - req;
  if (extra === 0) return 3;
  const t2 = req + Math.ceil(extra / 3);
  if (done >= total) return 3;
  if (done >= t2)    return 2;
  return 1;
}
// Die frueheren Stufen bronze/silber/gold entstanden durch CSS-Filter auf dem
// goldenen Pokal-Emoji. Bei der Flamme funktioniert das nicht (sepia/grayscale
// darauf ergibt Schlammtoene) - und die Stufe steckt ohnehin schon in der
// ANZAHL der gefuellten Flammen. Daher nur noch erreicht//nicht erreicht.
function trophyHtml(count) {
  return '<div class="trophy-bar">' +
    [1,2,3].map(i => '<span class="trophy-icon ' + (count>=i ? 'earned' : 'locked') + '">🔥</span>').join('') +
  '</div>';
}

// ── Input Enhancements (Unit-Suffix + Floating Labels) ───────────────────────
function enhanceInputs() {
  // 1. Table inputs: hide black thead, add unit suffix from header text
  document.querySelectorAll('#st-body table').forEach(table => {
    const thead = table.querySelector('thead');
    const ths = thead ? Array.from(thead.querySelectorAll('th')) : [];
    const headers = ths.map(th => th.textContent.trim());
    if (!headers.length) return;


    table.querySelectorAll('tbody tr').forEach(row => {
      Array.from(row.querySelectorAll('td')).forEach((cell, colIdx) => {
        const input = cell.querySelector('.cell-input');
        if (!input || cell.querySelector('.cell-unit-wrap')) return;
        const unit = headers[colIdx] || '';
        const unitText = unit.replace(/\s*\(.*\)/, '').trim();
        // Skip if header is empty or purely numeric (x-value, not a unit)
        if (!unitText || /^[+\-−–]?\d/.test(unitText)) return;

        // Wrap input + add unit badge
        const wrap = document.createElement('div');
        wrap.className = 'cell-unit-wrap';
        cell.insertBefore(wrap, input);
        wrap.appendChild(input);
        const badge = document.createElement('span');
        badge.className = 'cell-unit-badge';
        badge.textContent = unitText;
        wrap.appendChild(badge);
      });
    });
  });

  // 2. Standalone inputs (not in tables): add floating label from placeholder
  document.querySelectorAll('#st-body .cell-input').forEach(input => {
    if (input.closest('table') || input.closest('.input-md3') || input.closest('.cell-unit-wrap')) return;
    const label = input.placeholder || input.dataset.label;
    if (!label || label === '?') return;
    const wrap = document.createElement('div');
    wrap.className = 'input-md3';
    input.parentNode.insertBefore(wrap, input);
    wrap.appendChild(input);
    const lbl = document.createElement('span');
    lbl.className = 'md3-label';
    lbl.textContent = label;
    wrap.appendChild(lbl);
    input.placeholder = ' '; // keep placeholder for :not(:placeholder-shown) to work
  });
  // 3. aria-label fallback: every cell-input not inside a <label> gets a generic accessible name
  document.querySelectorAll('#st-body .cell-input').forEach(input => {
    if (!input.getAttribute('aria-label') && !input.closest('label')) {
      input.setAttribute('aria-label', 'Antwort eingeben');
    }
    // Prevent browser autofill from suggesting values typed into other stations' inputs
    input.setAttribute('autocomplete', 'off');
  });
}

// ── Antworten prüfen ─────────────────────────────────────────────────────────
// EINE Prüfung für alle Stationen (seit 2026-12-23, vorher zwölf Kopien): jedes Feld mit data-ans in der
// offenen Station, das Ergebnis steht in .check-result. Die Regeln:
//  - Ganze Zahlen müssen genau stimmen (bis dahin galt 58 als richtig, wenn 60 herauskam). 3 % Abweichung
//    gibt es für gerundete Ergebnisse: bei Lösungen mit Nachkommastellen immer, bei ganzen Zahlen nur mit
//    data-tol='0.03' am Feld (π, gerundete Angaben in der Aufgabe).
//  - "5.000" ist fünftausend. "3.141" kann 3141 oder (vom Taschenrechner) 3,141 sein - es zählt, was passt.
//  - Eine Lösung mit Buchstaben ("2x+4y") wird als Term verglichen, Reihenfolge und Malpunkte sind egal.
//  - data-ans='rep-text': data-check nennt richtige Schreibweisen, mit ; getrennt; "3 und -3" = beide
//    Zahlen müssen dastehen. data-ans='rep-open': irgendeine Antwort.
const RUNDUNG = 0.03;

function zeichenGleich(s) {
  return String(s || '').replace(/[−–—]/g, '-').replace(/[·×∙⋅]/g, '*').replace(/[:÷]/g, '/').replace(/\s+/g, '');
}
// Alle Zahlen, die eine Eingabe meinen kann ([] = keine). Einheiten dahinter und "x =" davor stören nicht,
// kleine Rechnungen sind erlaubt ("5/6*100", "80:100·25").
function zahlLesarten(eingabe) {
  const mitZahl = zeichenGleich(eingabe).split('=').filter(t => /\d/.test(t));
  const s = (mitZahl.pop() || '').replace(/^(?:≈|~|ca\.?)+/i, '').replace(/[a-zA-ZäöüÄÖÜß²³€%°]+$/, '');
  const lesen = tausender => s.replace(/[\d.,]+/g, z =>
    (tausender && /^[1-9]\d{0,2}(\.\d{3})+(,\d+)?$/.test(z) ? z.replace(/\./g, '') : z).replace(/,/g, '.'));
  return [...new Set([lesen(true), lesen(false)])].map(ausrechnen).filter(w => !isNaN(w));
}
function ausrechnen(s) {
  if (/\d*\.\d*\./.test(s)) return NaN;   // zwei Kommas/Punkte in einer Zahl
  // Nur Ziffern und Rechenzeichen kommen durch - ausgewertet wird also nie etwas anderes.
  if (/\d/.test(s) && /^[\d+\-*/().]+$/.test(s)) {
    try {
      const w = Function('"use strict";return(' + s + ')')();
      if (typeof w === 'number' && isFinite(w)) return w;
    } catch (e) { /* z.B. "3-" - dann zählt der Anfang */ }
  }
  return parseFloat(s);
}
function zahlStimmt(eingabe, loesung, tol) {
  const soll = parseFloat(loesung);
  const erlaubt = tol ? parseFloat(tol) : Number.isInteger(soll) ? 0 : RUNDUNG;
  const spiel = Math.max(Math.abs(soll) * erlaubt, Math.max(1, Math.abs(soll)) * 1e-12);
  return zahlLesarten(eingabe).some(w => Math.abs(w - soll) <= spiel);
}
// "4·y + 2x" → "2x+4y": ohne Malpunkte, Summanden sortiert, Zahl vor dem Buchstaben, 1x = x.
function termForm(s) {
  return zeichenGleich(s).toLowerCase().replace(/\*/g, '').replace(/-/g, '+-').split('+').filter(Boolean)
    .map(x => x.replace(/^(-?)([a-z])(\d+)$/, '$1$3$2').replace(/^(-?)1(?=[a-z])/, '$1')).sort().join('+');
}
function termStimmt(eingabe, loesung) {
  return zeichenGleich(eingabe).split('=').some(teil => termForm(teil) === termForm(loesung));
}
function textStimmt(eingabe, moegliche) {
  const form = s => zeichenGleich(s).toLowerCase().replace(/\*/g, '').replace(/,/g, '.');
  const da = form(eingabe);
  return String(moegliche || '').split(';').map(s => s.trim()).filter(Boolean).some(m => {
    if (!/\sund\s/.test(m)) return da.includes(form(m));
    const zahlen = s => [...new Set(s.replace(/[−–—]/g, '-').replace(/(?:±|\+\s*\/?\s*-)\s*(\d+(?:,\d+)?)/g, ' $1 -$1')
      .replace(/-\s+(?=\d)/g, '-').match(/-?\d+(?:,\d+)?/g) || [])].sort().join(' ');
    return zahlen(eingabe) === zahlen(m);
  });
}
function feldStand(feld) {
  const wert = feld.value.trim(), loesung = feld.dataset.ans;
  if (!wert) return 'leer';
  if (loesung === 'rep-open') return 'offen';
  const stimmt = loesung === 'rep-text' ? textStimmt(wert, feld.dataset.check)
    : /[a-z]/i.test(loesung) ? termStimmt(wert, loesung) : zahlStimmt(wert, loesung, feld.dataset.tol);
  return stimmt ? 'richtig' : 'falsch';
}
const FELD_KLASSEN = { leer: 'input-empty', offen: 'input-open', richtig: 'input-ok', falsch: 'input-err' };

function ergebnisZeigen(art, html) {
  const el = document.querySelector('#st-body .check-result');
  if (el) { el.innerHTML = html; el.className = 'check-result' + (art ? ' ' + art : ''); }
}
function loesungZeigen(frei) {
  const wrap = document.querySelector('#st-body .sol-wrap'), schloss = document.querySelector('#st-body .sol-lock');
  if (!wrap) return;   // ohne Lösung, oder sie kommt erst nach "Als erledigt markieren" dazu (solLocked)
  wrap.style.display = frei ? '' : 'none';
  if (schloss) schloss.style.display = frei ? 'none' : 'flex';
}
// Station geschafft. In der "Ansicht von …" der Lernbegleitung wird nichts eingetragen.
function stationErledigt() {
  if (nurAnsicht || done.has(cur)) return;
  done.add(cur); save(); updProg(); buildOverview();
}
// fehlt: optional, liefert einen Hinweis, wenn außer den Feldern noch etwas auszufüllen ist.
function pruefeStation(fehlt) {
  saveInputs();
  let richtig = 0, gesamt = 0, leer = 0;
  document.querySelectorAll('#st-body [data-ans]').forEach(feld => {
    const stand = feldStand(feld);
    feld.classList.remove(...Object.values(FELD_KLASSEN));
    feld.classList.add(FELD_KLASSEN[stand]);
    gesamt++;
    if (stand === 'leer') leer++; else if (stand !== 'falsch') richtig++;
  });
  if (!gesamt) return;
  const pct = Math.round(richtig / gesamt * 100);
  const hinweis = leer ? '⚠️ Noch <strong>' + leer + '</strong> Feld' + (leer === 1 ? '' : 'er') + ' leer.' : (fehlt ? fehlt() : '');
  const bestanden = pct >= 75 && !hinweis;
  if (hinweis) ergebnisZeigen('warn', hinweis);
  else if (pct === 100) ergebnisZeigen('success', '🎉 <strong>100 % richtig!</strong> Perfekt!');
  else if (bestanden) ergebnisZeigen('success', '✓ <strong>' + pct + ' %</strong> richtig – Lösung freigeschaltet!');
  else ergebnisZeigen('error', '✗ <strong>' + pct + ' %</strong> richtig (' + richtig + '/' + gesamt + ') – mind. 75 % zum Freischalten.');
  loesungZeigen(bestanden);
  if (bestanden) stationErledigt();
}
function leereStation() {
  document.querySelectorAll('#st-body [data-ans]').forEach(feld => {
    feld.value = '';
    feld.classList.remove(...Object.values(FELD_KLASSEN));
  });
  ergebnisZeigen('', '');
}

// Offene Aufgaben (Textfelder): abgegeben ist, was nicht leer ist.
function gibStationAb(...ids) {
  const leer = ids.filter(id => { const el = document.getElementById(id); return !el || !el.value.trim(); }).length;
  if (leer) {
    ergebnisZeigen('warn', ids.length > 1 ? '⚠️ Bitte alle Felder ausfüllen (' + leer + (leer === 1 ? ' fehlt' : ' fehlen') + ' noch).'
      : '⚠️ Bitte erst etwas eintragen.');
    return;
  }
  ergebnisZeigen('success', '✓ <strong>Abgegeben!</strong>');
  loesungZeigen(true);
  stationErledigt();
}
function leereTexte(...ids) {
  ids.forEach(id => { const el = document.getElementById(id); if (el) el.value = ''; });
  ergebnisZeigen('', '');
}

// Die Namen stehen in den Stations-JSONs an den Knöpfen (onclick='checkPizza()').
function checkStation() { pruefeStation(); }
function resetStation() { leereStation(); }
function abgebenStation(stId, taId) { gibStationAb(taId); }
const checkEinheiten = checkStation, resetEinheiten = resetStation;
const checkEinheitenFlaeche = checkStation, resetEinheitenFlaeche = resetStation;
const checkEinheitenVolumen = checkStation, resetEinheitenVolumen = resetStation;
const checkRep = checkStation, resetRep = resetStation;
const checkFA = checkStation, resetFA = resetStation;
const checkRing = checkStation, resetRing = resetStation;
const checkKreisaus = checkStation, resetKreisaus = resetStation;
const checkFrisbee = checkStation, resetFrisbee = resetStation;
const checkPizza = checkStation, resetPizza = resetStation;
const checkFlugzeug = checkStation, resetFlugzeug = resetStation;
const checkSonnensystem = checkStation, resetSonnensystem = resetStation;
const checkGeraet = checkStation, resetGeraet = resetStation;
const checkTunnel = checkStation, resetTunnel = resetStation;
const checkLondon = checkStation, resetLondon = resetStation;
function checkSeil() {
  const ta = document.getElementById('seil-textarea');
  pruefeStation(() => ta && !ta.value.trim() ? '⚠️ Bitte Aufgabe c) ausfüllen.' : '');
}
function resetSeil() { leereStation(); leereTexte('seil-textarea'); }
function checkReifen() { gibStationAb('reifen-textarea'); }
function resetReifen() { leereTexte('reifen-textarea'); }
function checkSportplatz() { gibStationAb('sportplatz-textarea'); }
function resetSportplatz() { leereTexte('sportplatz-textarea'); }
function checkMinipizza() { gibStationAb('minipizza-a', 'minipizza-b', 'minipizza-c'); }
function resetMinipizza() { leereTexte('minipizza-a', 'minipizza-b', 'minipizza-c'); }
function checkHippokrates() { gibStationAb('hippokrates-textarea'); }
function resetHippokrates() { leereTexte('hippokrates-textarea'); }

// ── Speichern ────────────────────────────────────────────────────────────────
// Erst in den Speicher dieses Geräts, dann der Hauptseite melden - die schickt es an den Server und reicht
// nach, was nicht ankommt (public/js/lernstand.js). Bevor der Stand geladen ist (serverSyncDone) und in der
// Ansicht der Lernbegleitung (nurAnsicht) wird nichts gespeichert: sonst überschriebe ein leerer Stand alles.
let nurAnsicht = false;
function speichere(key, wert) {
  if (nurAnsicht || !serverSyncDone) return;
  localStorage.setItem(key, wert);
  window.parent.postMessage({ type: 'SAVE_PROGRESS', key, value: wert }, '*');
}
function save(){ speichere(KEY, JSON.stringify([...done])); }

// Kursstufe – gesetzt via _kurs in localStorage (injiziert vom Parent beim Sync)
let KURS = 'E';
function activeGroups() { return KURS === 'G' ? GROUP_ORDER.filter(g => g !== 'Aufbau') : GROUP_ORDER; }

window.addEventListener('message', e => {
  if (!e.data) return;
  // Die Hauptseite hat den Stand bereitgelegt. ansicht: { korrektur, lzk } = eine Lernbegleitung sieht
  // sich den Stand einer Schüler:in an ("Ansicht von …") - deren Korrektur und LZK, und nichts speichern.
  if (e.data.type !== 'RELOAD_PROGRESS') return;
  const gelesen = (key, leer) => { try { return JSON.parse(localStorage.getItem(key)) || leer; } catch { return leer; } };
  const ansicht = e.data.ansicht;
  nurAnsicht = !!ansicht;
  KURS = localStorage.getItem('_kurs') || 'E';
  done = new Set(gelesen(KEY, []));
  abgabeState = gelesen(ABGABE_KEY, {});
  serverSyncDone = true;
  // War schon eine Station offen, fehlen ihr noch die gespeicherten Eingaben (Getipptes bleibt).
  if (cur !== null && document.getElementById('view-st').classList.contains('active')) loadInputs(cur, true);
  if (ansicht) {
    korrekturState = ansicht.korrektur || {};
    lzkState = ansicht.lzk || [];
    updProg(); buildOverview();
    return;
  }
  Promise.all([loadKorrektur(), loadLzk()]).then(() => { updProg(); buildOverview(); });
});

function groupStats(){
  const stats={};
  activeGroups().forEach(g=>{
    const all=META.filter(s=>s&&s.group===g);
    const doneCount=all.filter(s=>done.has(s.id)).length;
    const req=GROUPS[g].required;
    const mandatory=all.filter(s=>s.mandatory);
    const mandatoryDone=mandatory.filter(s=>done.has(s.id)).length;
    const stationsOk=doneCount>=req&&mandatoryDone>=mandatory.length;
    const needsAbgabe=g!=='Pflicht';
    const abgabeOk=needsAbgabe?abgabeChecked(g):true;
    const korOk=needsAbgabe?((korrekturState[g]&&korrekturState[g].status)==='bestanden'):true;
    const lzk=needsAbgabe?lzkForGruppe(g):null;
    const lzkOk=lzk?(lzk.status==='bestanden'):false;
    const lzkPokale=lzk?(lzk.pokale||0):0;
    const complete=needsAbgabe?(stationsOk&&abgabeOk&&korOk&&lzkOk):(stationsOk);
    stats[g]={done:doneCount,total:all.length,req,complete,stationsOk,abgabeOk,korOk,lzk,lzkOk,lzkPokale,mandatoryDone,mandatoryTotal:mandatory.length};
  });
  return stats;
}

function updProg(){
  const stats=groupStats();
  let steps=0,total=0;
  activeGroups().forEach(g=>{
    const st=stats[g];
    steps+=Math.min(st.done,st.req); total+=st.req;
    if(g!=='Pflicht'){
      if(st.abgabeOk){steps++;total++;}
      if(st.korOk&&st.abgabeOk){steps++;total++;}
      if(st.lzk){total++;if(st.lzkOk)steps++;}
    }
  });
  const pct=total?Math.round(steps/total*100):0;
  document.getElementById('prog-lbl').textContent=pct+' %';
  document.getElementById('prog-fill').style.width=pct+'%';
}

function showView(id){
  document.querySelectorAll('.view').forEach(v=>v.classList.remove('active'));
  document.getElementById(id).classList.add('active');
  window.scrollTo({top:0,behavior:'smooth'});
}

function buildReqCards(stats){}


function buildGrid(stats){
  const gridEl=document.getElementById('grid');
  if(!gridEl)return;
  const groups=activeGroups().filter(g=>GROUPS[g]&&stats[g]&&stats[g].total>0);
  if(!groups.length){gridEl.innerHTML='';return;}

  // Stufen ueber die Anzahl der Flammen erklaeren (vorher ueber Metallfarben,
  // die es bei der Flamme nicht gibt).
  const flamme=n=>`<span class="trophy-bar">${[1,2,3].map(i=>
    `<span class="trophy-icon ${i<=n?'earned':'locked'}">🔥</span>`).join('')}</span>`;
  const trophyLegend=`<div class="trophy-legend">
    ${flamme(1)} Pflichtaufgaben erledigt &nbsp;·&nbsp;
    ${flamme(2)} ca. ⅓ der Zusatzaufgaben &nbsp;·&nbsp;
    ${flamme(3)} alle Aufgaben erledigt
  </div>`;
  gridEl.innerHTML=trophyLegend+groups.map(g=>{
    const all=META.filter(s=>s&&s.group===g);
    const st=stats[g];
    const gInfo=GROUPS[g];

    // Sort: abgabe always last, then erledigt first, then by sort_order (or id as fallback)
    const sorted=[...all].sort((a,b)=>{
      const aA=a.abgabe?1:0, bA=b.abgabe?1:0;
      if(aA!==bA)return aA-bA;
      const aD=done.has(a.id)?0:1;
      const bD=done.has(b.id)?0:1;
      if(aD!==bD)return aD-bD;
      const aO=a.sort_order!=null?a.sort_order:a.id;
      const bO=b.sort_order!=null?b.sort_order:b.id;
      return aO-bO;
    });

    const groupIndex=groups.indexOf(g);
    const prevGroup=groupIndex>0?groups[groupIndex-1]:null;
    const prevSt=prevGroup?stats[prevGroup]:null;
    // Pflicht (index 0): always open; Basis (index 1): needs Pflicht stationsOk;
    // Aufbau/Abflug (index 2+): needs previous group's LZK bestanden
    const isLocked=prevSt?(groupIndex===1?!prevSt.stationsOk:!prevSt.lzkOk):false;
    const lockReason=isLocked?(groupIndex===1?`Erst alle ${prevGroup}-Aufgaben erledigen`:`Erst ${prevGroup}-LZK bestehen`):'';

    const cards=sorted.map(s=>{
      if(!META[s.id])return'';
      if(isLocked){
        return `<div class="station-card state-locked" role="button" tabindex="0" aria-disabled="true" aria-label="${s.title} – gesperrt">
          <span class="station-card-lock">🔒</span>
          <div class="station-card-title">${s.title}</div>
        </div>`;
      }
      const isDone=done.has(s.id);
      const state=isDone?'state-erledigt':'state-unbearbeitet';
      return `<div class="station-card ${state}" onclick="showSt(${s.id})" role="button" tabindex="0" aria-label="${s.title}${isDone?' – erledigt':''}${s.mandatory?' (Pflichtstation)':''}" onkeydown="if(event.key==='Enter'||event.key===' ')showSt(${s.id})">
        ${isDone?'<span class="station-card-badge">✓</span>':''}
        ${s.mandatory&&!isDone?'<span class="mandatory-badge">Pflichtstation</span>':''}
        ${s.mandatory&&isDone?'<span class="mandatory-badge mandatory-done">✓ Pflichtstation</span>':''}
        <div class="station-card-title">${s.title}</div>
        ${s.abgabe?`<div style="font-size:10px;font-weight:600;color:${s.gc};margin-top:5px;letter-spacing:.2px;">📋 zur Abgabe</div>`:''}
      </div>`;
    }).join('');

    // Group status text
    const statusText=st.stationsOk
      ? (st.complete?'Abgeschlossen':'Aufgabe abgeben')
      : `${st.done} von ${st.req} erledigt`;

    // Abgabe + LZK row
    const needsAbgabe=g!=='Pflicht';
    const lzkInfo=st.lzk;
    const lzkHtml=(()=>{
      if(g!=='Basis'&&g!=='Aufbau')return'';
      const d=lzkInfo&&lzkInfo.datum?new Date(lzkInfo.datum).toLocaleDateString('de-DE',{day:'2-digit',month:'2-digit',year:'numeric'}):'';
      const isoD=lzkInfo&&lzkInfo.datum?lzkInfo.datum.slice(0,10):'';
      // Flammen-Anzeige für LZK
      const pk=st.lzkPokale||0;
      const pokalHtml=lzkInfo&&lzkInfo.status==='bestanden'?
        `<span class="lzk-pokale">${[1,2,3].map(i=>`<span class="lzk-pokal ${i<=pk?'earned':''}">🔥</span>`).join('')}</span>`:'';
      if(lzkInfo&&lzkInfo.status==='bestanden') return`<div class="lzk-row">
        <span class="lzk-badge lzk-bestanden">🏅 ${g}-LZK bestanden${d?' · '+d:''}</span>${pokalHtml}</div>`;
      if(lzkInfo&&lzkInfo.status==='nicht_bestanden') return`<div class="lzk-row">
        <span class="lzk-badge lzk-nicht_bestanden">✗ ${g}-LZK nicht bestanden${d?' · '+d:''}</span></div>`;
      // Bestaetigter Termin. Schueler:innen legen ihn nie selbst fest - sie fragen an,
      // die Lernbegleitung bestaetigt (Nutzervorgabe 2026-09-24).
      if(lzkInfo&&lzkInfo.datum&&!lzkInfo.anfrage) return`<div class="lzk-row">
        <span class="lzk-badge lzk-geplant">📅 ${g}-LZK am ${d}</span></div>`;
      if(lzkInfo&&lzkInfo.anfrage==='offen') return`<div class="lzk-row">
        <span class="lzk-badge lzk-angefragt">⏳ ${g}-LZK angefragt${d?' für '+d:''} – wartet auf die Lernbegleitung</span></div>`;
      // Kein Termin gesetzt – Termin-Picker anzeigen wenn Voraussetzungen erfüllt
      const bereit=st.korOk&&st.abgabeOk&&st.stationsOk;
      if(!bereit){
        const gründe=[];
        if(!st.stationsOk) gründe.push(`${st.req} Aufgaben erledigen`);
        if(!st.abgabeOk) gründe.push('Aufgabe abgeben');
        if(!st.korOk) gründe.push('Korrektur bestehen');
        return`<div class="lzk-row"><span class="lzk-badge lzk-locked">🔒 ${g}-LZK – erst ${gründe.join(' und ')}</span></div>`;
      }
      // Noch kein Termin oder die Anfrage wurde abgelehnt: Wunschtermin anfragen.
      const abgelehnt=lzkInfo&&lzkInfo.anfrage==='abgelehnt';
      const heute=new Date().toISOString().slice(0,10);
      return`<div class="lzk-row lzk-ready">
        <span class="lzk-badge ${abgelehnt?'lzk-nicht_bestanden':'lzk-ready-badge'}">${abgelehnt?`✗ Anfrage für ${d} abgelehnt`:`✅ Bereit für ${g}-LZK!`}</span>
        <label class="lzk-termin-label">${abgelehnt?'Neuen Termin anfragen:':'Termin anfragen:'}
          <input type="date" class="lzk-date-inp" min="${heute}" value="${abgelehnt?'':isoD}"
            onchange="setLzkTermin('${g}',this.value)">
        </label>
      </div>`;
    })();
    const abgabeRow=needsAbgabe?`<div class="group-abgabe">
      ${(()=>{
        const k=korrekturState[g];
        if(k&&k.status==='bestanden') return `
          <input type="checkbox" class="abgabe-cb" checked disabled>
          <label class="abgabe-label">Aufgabe zur Korrektur abgegeben</label>
          <span class="korrektur-badge bestanden">✓ Bestanden</span>`;
        if(k&&k.status==='nicht_bestanden') return `
          <span class="korrektur-badge nicht_bestanden">✗ Nicht bestanden</span>
          <label style="display:flex;align-items:center;gap:8px;margin-top:8px;cursor:pointer;">
            <input type="checkbox" class="abgabe-cb" id="grp-abgabe-${g}"
              onchange="toggleAbgabe('${g}',this.checked)">
            <span class="abgabe-label">Erneut zur Korrektur abgeben</span>
          </label>`;
        return `
          <input type="checkbox" class="abgabe-cb" id="grp-abgabe-${g}"
            ${abgabeChecked(g)?'checked':''}
            onchange="toggleAbgabe('${g}',this.checked)">
          <label for="grp-abgabe-${g}" class="abgabe-label">Aufgabe zur Korrektur abgegeben</label>
          ${abgabeChecked(g)?'<span class="korrektur-badge ausstehend">⏳ Wartet auf Korrektur</span>':''}`;
      })()}
      ${lzkHtml}
    </div>`:'';

    return `<div class="group-section">
      <div class="group-heading">
        <h2 class="group-title">${g}</h2>
        <div class="group-progress">
          <div class="progress-dots">
            ${Array.from({length:st.req},(_,i)=>`<span class="progress-dot ${i<Math.min(st.done,st.req)?'filled':''}"></span>`).join('')}
          </div>
          <span class="progress-label">${st.done>=st.req?(st.complete?'✓ Abgeschlossen':'Aufgabe abgeben'):`${Math.min(st.done,st.req)} / ${st.req}`}</span>
          ${trophyHtml(trophyCount(st.done, st.req, st.total))}
        </div>
      </div>
      ${isLocked?`<div class="group-lock-banner">🔒 ${lockReason}</div>`:''}
      <div class="stations-grid">${cards}</div>
      ${abgabeRow}
    </div>`;
  }).join('');
}

function buildReqCards(stats){
  // req-grid is hidden – progress shown inline in group headings
}

let _activeGroup='all';
function setGroupFilter(g){_activeGroup=g;buildGrid(groupStats());}
function buildOverview(){
  const stats=groupStats();
  buildReqCards(stats);
  // LZK status bar – always visible, shows progress toward next milestone
  const lzkEl=document.getElementById('lzk-status');
  if(lzkEl){
    const pflichtOk=stats['Pflicht']&&stats['Pflicht'].stationsOk;
    const basisOk=stats['Basis']&&stats['Basis'].stationsOk;
    const aufbauOk=stats['Aufbau']&&stats['Aufbau'].stationsOk;
    const bDone=stats['Basis']?stats['Basis'].done:0;
    const bReq=stats['Basis']?stats['Basis'].req:4;
    const aDone=stats['Aufbau']?stats['Aufbau'].done:0;
    const aReq=stats['Aufbau']?stats['Aufbau'].req:4;
    const basisLzkOk=stats['Basis']&&stats['Basis'].lzkOk;
    const aufbauLzkOk=stats['Aufbau']&&stats['Aufbau'].lzkOk;
    const hasAufbau=!!GROUPS['Aufbau']; // manche Lerntheken (z.B. Wahrscheinlichkeit und Zufall) haben strukturell kein Aufbau
    const basisAbgabeOk=!!(stats['Basis']&&stats['Basis'].abgabeOk);
    const basisKorOk=!!(stats['Basis']&&stats['Basis'].korOk);
    // Als Termin zaehlt nur ein bestaetigter - eine Anfrage wartet noch.
    const basisLzk=stats['Basis']&&stats['Basis'].lzk;
    const basisTermin=!!(basisLzk&&basisLzk.datum&&!basisLzk.anfrage);
    const basisAngefragt=!!(basisLzk&&basisLzk.anfrage==='offen');
    const basisBereit=basisOk&&pflichtOk&&basisAbgabeOk&&basisKorOk&&basisTermin;
    const basisMissing=()=>{const m=[];if(!basisAbgabeOk)m.push('Aufgabe abgeben');else if(!basisKorOk)m.push('Korrektur bestehen');if(!basisTermin)m.push(basisAngefragt?'Termin wird noch bestätigt':'Termin anfragen');return m.join(' · ');};
    // Wenn schon ein Termin vereinbart (aber noch nicht bestanden) ist, das statt der Aufforderung zeigen
    const terminHint=(typ,lzk)=>{
      if(!lzk||!lzk.datum||lzk.status==='bestanden'||lzk.anfrage==='abgelehnt')return null;
      const d=new Date(lzk.datum).toLocaleDateString('de-DE',{day:'2-digit',month:'2-digit',year:'numeric'});
      if(lzk.anfrage==='offen')return 'Eure Anfrage für die '+typ+'-LZK am '+d+' wartet auf die Lernbegleitung.';
      return 'Euer Termin für die '+typ+'-LZK ist am '+d+'.';
    };
    if(KURS==='G'||!hasAufbau){
      if(basisLzkOk){
        lzkEl.className='lzk-status aufbau';
        lzkEl.innerHTML='<span class="lzk-status-icon">🔥</span><div class="lzk-status-text"><strong>Basis-LZK bestanden!</strong>Sehr gut – du hast alles für diesen Baustein geschafft!</div>';
      } else if(basisBereit){
        lzkEl.className='lzk-status basis';
        lzkEl.innerHTML='<span class="lzk-status-icon">✅</span><div class="lzk-status-text"><strong>Bereit für die Basis-LZK!</strong>'+terminHint('Basis',stats['Basis']&&stats['Basis'].lzk)+'</div>';
      } else if(basisOk&&pflichtOk){
        lzkEl.className='lzk-status neutral';
        lzkEl.innerHTML='<span class="lzk-status-icon">📋</span><div class="lzk-status-text"><strong>Stationen erledigt!</strong>Noch: '+basisMissing()+'</div>';
      } else {
        lzkEl.className='lzk-status neutral';
        lzkEl.innerHTML='<span class="lzk-status-icon">🎯</span><div class="lzk-status-text"><strong>Nächstes Ziel: Basis-LZK</strong>Pflicht + mind. '+bReq+' Basis-Stationen – bisher: '+bDone+'/'+bReq+'.</div>';
      }
    } else {
      if(aufbauOk&&pflichtOk){
        lzkEl.className='lzk-status aufbau';
        const basisHint=basisOk?'':' · Basis: '+bDone+'/'+bReq;
        const tt=terminHint('Aufbau',stats['Aufbau']&&stats['Aufbau'].lzk);
        lzkEl.innerHTML='<span class="lzk-status-icon">🚀</span><div class="lzk-status-text"><strong>Bereit für die Aufbau-LZK!</strong>'+(tt||('Pflicht ✓ · Aufbau-Stationen erledigt'+basisHint+'.'))+'</div>';
      } else if(basisLzkOk){
        lzkEl.className='lzk-status aufbau';
        lzkEl.innerHTML='<span class="lzk-status-icon">✅</span><div class="lzk-status-text"><strong>Basis-LZK bestanden!</strong>Weiter mit Aufbau für die Aufbau-LZK ('+aDone+'/'+aReq+' Aufbau-Stationen).</div>';
      } else if(basisBereit){
        lzkEl.className='lzk-status basis';
        lzkEl.innerHTML='<span class="lzk-status-icon">✅</span><div class="lzk-status-text"><strong>Bereit für die Basis-LZK!</strong>'+terminHint('Basis',stats['Basis']&&stats['Basis'].lzk)+'</div>';
      } else if(basisOk&&pflichtOk){
        lzkEl.className='lzk-status neutral';
        lzkEl.innerHTML='<span class="lzk-status-icon">📋</span><div class="lzk-status-text"><strong>Stationen erledigt!</strong>Noch: '+basisMissing()+'</div>';
      } else {
        lzkEl.className='lzk-status neutral';
        lzkEl.innerHTML='<span class="lzk-status-icon">🎯</span><div class="lzk-status-text"><strong>Nächstes Ziel: Basis-LZK</strong>Pflicht + mind. '+bReq+' Basis-Stationen – bisher: '+bDone+'/'+bReq+' Basis.</div>';
      }
    }
  }
  buildGrid(stats);
  updProg();
}

const _ltId = location.pathname.split('/').pop().replace('.html','');


async function _loadStation(id){
  if(CONTENT[id])return;
  try{
    const r=await fetch('/api/stations/'+_ltId+'/'+id);
    if(!r.ok)throw new Error(r.status);
    CONTENT[id]=await r.json();
  }catch(e){ console.warn('Content-Fetch fehlgeschlagen',e); }
}

async function showSt(id){
  saveInputs();
  cur=id;
  if(!CONTENT[id]) await _loadStation(id);
  if(!CONTENT[id]){
    document.getElementById('st-body').innerHTML='<p style="color:#dc2626;padding:16px;">Station konnte nicht geladen werden. Bitte Seite neu laden.</p>';
    return;
  }
  const m=META[id],c=CONTENT[id];
  const badge=document.getElementById('st-badge');
  badge.textContent=''; badge.style.display='none';
  // Group chip
  const gc2 = document.getElementById('st-group-chip');
  if(gc2){
    const gName2=m.group; const gSts=META.filter(s=>s&&s.group===gName2);
    const gD=gSts.filter(s=>done.has(s.id)).length; const gR=GROUPS[gName2].required;
    const gOk=gD>=gR;
    gc2.textContent=(gOk?'✓ ':'')+gName2+(gOk?' vollständig':': '+gD+'/'+gR);
    gc2.style.cssText='font-family:DM Mono,monospace;font-size:11px;padding:4px 12px;border-radius:99px;font-weight:600;background:'+m.gbg+';color:'+m.gc+';border:1.5px solid '+m.gbr+';';
  }
  badge.style.background=m.gc;
  document.getElementById('st-title').textContent=m.title;
  const isDone=done.has(id);
  // Show group completion status in st-top
  const gName=m.group;
  const gStations=META.filter(s=>s&&s.group===gName);
  const gDone=gStations.filter(s=>done.has(s.id)).length;
  const gReq=GROUPS[gName].required;
  const gComplete=gDone>=gReq;
  let groupStatusEl=document.getElementById('st-group-status');
  if(!groupStatusEl){
    const stTop=document.getElementById('st-top-bar');
    if(stTop){
      groupStatusEl=document.createElement('span');
      groupStatusEl.id='st-group-status';
      groupStatusEl.style.cssText='font-family:DM Mono,monospace;font-size:11px;padding:4px 10px;border-radius:99px;font-weight:600;';
      stTop.appendChild(groupStatusEl);
    }
  }
  const db=document.getElementById('btn-done');
  db.className='btn-done'+(isDone?' active':'');
  db.textContent=isDone?'✓ Erledigt':'Als erledigt markieren';
  const isCheckStation = !!(c.task_html && c.task_html.indexOf('cell-input') !== -1) && !m.abgabe && !m.solLocked; // check-gate: has checkable inputs, isn't an open submission, isn't manually-gated
  // Hide manual done-button for check stations
  document.getElementById('btn-done').style.display = isCheckStation ? 'none' : '';
  let body=`<div class="panel"><div class="panel-lbl">Aufgabe</div>${c.task_html}</div>`;
  if(c.sol_html){
    if(isCheckStation){
      // If already done: show solution immediately, hide lock
      const lockDisplay  = isDone ? 'display:none' : '';
      const wrapDisplay  = isDone ? ''             : 'display:none';
      body+=`<div class="sol-lock" id='sol-lock-${id}' style="${lockDisplay}">🔒 Lösung wird nach 75% richtiger Antworten freigeschaltet.</div>`;
      body+=`<div class="sol-wrap" style="${wrapDisplay}"><button class="btn-reveal" onclick="toggleSol(this)">🔍 Lösung anzeigen</button><div class="panel sol-panel"><div class="panel-lbl">Lösung</div>${c.sol_html}</div></div>`;
    } else if(m.solLocked && !isDone){
      body+=`<div class="sol-lock">🔒 Markiere die Station als erledigt, um die Lösung zu sehen.</div>`;
    } else {
      body+=`<div class="sol-wrap"><button class="btn-reveal" onclick="toggleSol(this)">🔍 Lösung anzeigen</button><div class="panel sol-panel"><div class="panel-lbl">Lösung</div>${c.sol_html}</div></div>`;
    }
  }
  document.getElementById('st-body').innerHTML=body;
  window.scrollTo(0,0);
  window.parent.postMessage({ type: 'SCROLL_TOP' }, '*');
  const strip=document.getElementById('hilfe-strip');
  if(m.hilfen.length){
    document.getElementById('hilfe-btns').innerHTML=m.hilfen.map(h=>{
      const hd=HILFEN[h-1];
      return `<button class="btn-hilfe" onclick="showH(${h-1})">💡 Hilfe: ${hd.title}</button>`;
    }).join('');
    strip.style.display='block';
  }else{strip.style.display='none';}
  showView('view-st');
  window.parent.postMessage({type:'STATION_VIEW',open:true},'*');
  setTimeout(()=>{
    loadInputs(id);
    enhanceInputs();
    document.querySelectorAll('#st-body textarea, #st-body .cell-input').forEach(el => {
      el.addEventListener('input', () => {
        el.classList.remove('input-err', 'input-ok', 'input-empty');
        saveInputs();
      });
    });
    window.scrollTo({top:0,behavior:'instant'});
    if(c.geogebra) initGgbApplet(c.geogebra);
  },50);
}

// iPad: Die Tastatur schiebt beim Tippen die Hauptseite (um den iframe herum) hoch und laesst
// sie danach manchmal so stehen - dann ist die Leiste mit "← Übersicht" weg. Wenn kein Feld
// mehr aktiv ist, die Hauptseite zuruecksetzen. Der Inhalt der Station (#view-st scrollt selbst)
// bleibt, wo er ist.
document.addEventListener('focusout', () => {
  setTimeout(() => {
    const a = document.activeElement;
    if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) return;
    const st = document.getElementById('view-st');
    if (!st || !st.classList.contains('active')) return;
    window.parent.postMessage({ type: 'SCROLL_TOP' }, '*');
  }, 150);
});

function toggleSol(btn){
  const p=btn.nextElementSibling;
  const open=p.classList.toggle('open');
  btn.textContent=open?'🙈 Lösung ausblenden':'🔍 Lösung anzeigen';
}

function toggleDone(){
  if(nurAnsicht)return;
  if(done.has(cur))done.delete(cur);else done.add(cur);
  save();updProg();
  const isDone=done.has(cur);
  const db=document.getElementById('btn-done');
  db.className='btn-done'+(isDone?' active':'');
  db.textContent=isDone?'✓ Erledigt':'Als erledigt markieren';
  const m2=META[cur]; const gc3=document.getElementById('st-group-chip');
  if(gc3&&m2){
    const gSts2=META.filter(s=>s&&s.group===m2.group);
    const gD2=gSts2.filter(s=>done.has(s.id)).length; const gR2=GROUPS[m2.group].required;
    const gOk2=gD2>=gR2;
    gc3.textContent=(gOk2?'✓ ':'')+m2.group+(gOk2?' vollständig':': '+gD2+'/'+gR2);
  }
  buildOverview();showView('view-st');
}

function showH(idx){
  const h=HILFEN[idx];
  if(!h)return;
  const badge=document.getElementById('hv-badge');
  if(badge)badge.textContent='Hilfe';
  document.getElementById('hv-title').textContent=h.title;
  document.getElementById('btn-back-h').onclick=()=>showSt(cur);
  document.getElementById('hilfe-card').innerHTML=h.html;
  showView('view-h');
  window.scrollTo(0,0);
  window.parent.postMessage({ type: 'SCROLL_TOP' }, '*');
}


let korrekturState={};
async function loadKorrektur(){
  try{const r=await fetch('/api/korrektur?lerntheke='+encodeURIComponent(KEY));if(r.ok){const d=await r.json();if(!nurAnsicht)korrekturState=d;}}catch(e){}
}

// lzkState: array of {typ, lerntheke, datum, status, pokale}
let lzkState=[];
async function loadLzk(){
  try{const r=await fetch('/api/lzk');if(r.ok){const d=await r.json();if(!nurAnsicht)lzkState=d;}}catch(e){}
}
function lzkForGruppe(g){
  return lzkState.find(l=>l.lerntheke===KEY && l.typ===g)||null;
}
function lzkVoraussetzungErfuellt(g){
  const stats=groupStats();
  if(g==='Basis') return !!(stats['Pflicht']&&stats['Pflicht'].stationsOk&&stats['Basis']&&stats['Basis'].stationsOk&&stats['Basis'].abgabeOk&&stats['Basis'].korOk);
  if(g==='Aufbau') return !!(stats['Aufbau']&&stats['Aufbau'].stationsOk&&stats['Aufbau'].abgabeOk&&stats['Aufbau'].korOk);
  return false;
}
async function setLzkTermin(g,datum){
  if(!datum||nurAnsicht)return;
  // Das ist eine Anfrage: die Lernbegleitung bestaetigt den Termin.
  const r=await fetch('/api/lzk/termin',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({lerntheke:KEY,typ:g,datum})});
  if(!r.ok){const d=await r.json().catch(()=>({}));alert(d.error||'Die Anfrage hat nicht geklappt.');}
  await loadLzk();
  buildOverview();
}

if(window.self!==window.top){ loadKorrektur(); loadLzk(); }
let abgabeState = _inIframe ? {} : JSON.parse(localStorage.getItem(ABGABE_KEY)||'{}');
function abgabeChecked(g){return !!abgabeState[g];}
function toggleAbgabe(g,val){
  if(nurAnsicht||!serverSyncDone){buildOverview();return;}
  abgabeState[g]=val;
  speichere(ABGABE_KEY,JSON.stringify(abgabeState));
  if(val && korrekturState[g] && korrekturState[g].status==='nicht_bestanden'){
    window.parent.postMessage({type:'RESET_KORREKTUR', gruppe:g, lerntheke:KEY}, '*');
    delete korrekturState[g];
  }
  buildOverview();
}

function _inputKey(id){ return KEY+'_i'+id; }
function saveInputs(){
  if(cur===null) return;
  const inputs = document.querySelectorAll('#st-body .cell-input, #st-body textarea');
  if(!inputs.length) return;
  const vals = {};
  inputs.forEach((inp,i) => { vals[i] = inp.value; });
  const key = _inputKey(cur), wert = JSON.stringify(vals), alt = localStorage.getItem(key);
  // Nur melden, was sich geändert hat - gespeichert wird auch beim bloßen Blättern.
  if (alt === wert || (alt === null && Object.values(vals).every(v => !v))) return;
  speichere(key, wert);
}

// nurLeere: Felder, in denen schon etwas steht, bleiben (Stand kam erst nach dem Öffnen der Station).
function loadInputs(id, nurLeere){
  const key = _inputKey(id);
  // also try legacy key for backward compat
  const raw = localStorage.getItem(key) || localStorage.getItem('lerntheke_inputs_' + id);
  if(!raw) return;
  try {
    const vals = JSON.parse(raw);
    const inputs = document.querySelectorAll('#st-body .cell-input, #st-body textarea');
    inputs.forEach((inp,i) => {
      if(vals[i] !== undefined && vals[i] !== '' && !(nurLeere && inp.value)) inp.value = vals[i];
    });
  } catch(e) {}
}

function showOv(){saveInputs();buildOverview();showView('view-ov');window.parent.postMessage({type:'STATION_VIEW',open:false},'*');}
if(!_inIframe){
  Promise.all([loadKorrektur(), loadLzk()]).then(() => { buildOverview(); });
}

// ── GeoGebra Integration ──────────────────────────────────────────────────────
let _ggbLoaded=false,_ggbLoading=false,_ggbQueue=[];
function initGgbApplet(cfg){
  if(_ggbLoaded){_doInitGgb(cfg);return;}
  _ggbQueue.push(cfg);
  if(_ggbLoading)return;
  _ggbLoading=true;
  const s=document.createElement('script');
  s.src='https://www.geogebra.org/apps/deployggb.js';
  s.onload=()=>{_ggbLoaded=true;_ggbLoading=false;_ggbQueue.splice(0).forEach(_doInitGgb);};
  s.onerror=()=>{
    _ggbLoading=false;
    const el=document.getElementById('ggb-container');
    if(el)el.innerHTML='<p style="color:#dc2626;padding:16px;font-size:13px;">GeoGebra konnte nicht geladen werden. Bitte Internetverbindung prüfen.</p>';
  };
  document.head.appendChild(s);
}
function _doInitGgb(cfg){
  const el=document.getElementById('ggb-container');
  if(!el||typeof GGBApplet==='undefined')return;
  el.innerHTML='';
  const params={
    appName:cfg.appName||'classic',
    width:600,
    height:cfg.height||420,
    showToolBar:!!cfg.showToolBar,
    showAlgebraInput:!!cfg.showAlgebraInput,
    showMenuBar:false,
    enableShiftDragZoom:cfg.enableShiftDragZoom!==false,
    enableRightClick:cfg.enableRightClick!==false,
    scaleContainerClass:'ggb-wrap',
    preventFocus:false,
    language:'de',
    appletOnLoad:api=>{
      (cfg.commands||[]).forEach(cmd=>api.evalCommand(cmd));
      (cfg.style||[]).forEach(s=>{
        const[m,a]=Object.entries(s)[0];
        if(typeof api[m]==='function')api[m](...a);
      });
      if(cfg.zoom)api.setCoordSystem(cfg.zoom[0],cfg.zoom[1],cfg.zoom[2],cfg.zoom[3]);
    }
  };
  if(cfg.perspective)params.perspective=cfg.perspective;
  if(cfg.ggbBase64)params.ggbBase64=cfg.ggbBase64;
  new GGBApplet(params,true).inject(el);
}

