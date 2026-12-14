// "Bitte neu buchen": beim Stornieren/Krankmelden Personen um eine neue Buchung bitten.

// ── "Bitte neu buchen" (Wunsch einer Kollegin, 2026-11-25) ─────────────────────────
// Stornieren eines Talks, "🗑 Termin löschen" und 🤒 fragen in einem Fenster (#modal-storno), wer
// "Bitte nächstmöglichen Alternativtermin buchen" bekommt: je Person ein Haken, Vortragende, die
// dabei sind, vorgehakt (Wahl des Users). Fachbüros stornieren ohne. Ob die Aufforderung erledigt
// ist, rechnet der Server aus (offeneNachbuchen) - sobald die Person wieder in einem Talk des Fachs ist.
const NB_JSON = { 'Content-Type': 'application/json' };
// Beteiligte einer Buchung - aus dem Kalender (presenterUsername) oder dem Talks-Reiter
// (presenter_username); Absagen nicht.
function nbPersonen(s) {
  // Ein anderes Format, das nicht zaehlt (2026-12-03): niemand muss dafuer neu buchen.
  if (s.zaehlt === false) return [];
  const pname = s.presenterUsername || s.presenter_username;
  const dabei = x => x.status === 'angenommen' || (x.attendedStatus || 'ausstehend') !== 'ausstehend';
  const leute = [];
  if (s.presenterId && pname) leute.push({ uid: s.presenterId, name: pname, vortrag: true, dabei: true });
  (s.coPresenters || []).forEach(c => leute.push({ uid: c.userId, name: c.username, vortrag: true, dabei: dabei(c) }));
  (s.invitees || []).filter(iv => iv.status !== 'abgelehnt')
    .forEach(iv => leute.push({ uid: iv.listenerId, name: iv.username, vortrag: false, dabei: dabei(iv) }));
  return leute.filter(p => p.uid);
}
// "Mathe-Talk „Brüche“ am Do 20.11. 10:45" - datum als 'YYYY-MM-DD' oder Zeitstempel (Talks-Reiter).
function nbTerminText(x) {
  const iso = /^\d{4}-\d{2}-\d{2}$/.test(String(x.datum || '')) ? x.datum : calDateStr(new Date(x.datum));
  const fach = (subjectById(x.subjectId) || {}).name;
  return `${fach ? fach + '-Talk' : 'Talk'}${x.thema ? ' „' + x.thema + '“' : ''} am ${lwFmtDay(iso)}${x.uhrzeit ? ' ' + x.uhrzeit : ''}`;
}
// Das Fenster. cfg = { titel, info, personen [{uid, name, vortrag, dabei, an}], ok,
// senden(ids) -> Promise<Response>, danach(antwort) }. Ohne Personen fehlt der Abschnitt.
let _storno = null;
function stornoFragen(cfg) {
  _storno = cfg;
  const leute = cfg.personen || [];
  document.getElementById('storno-kopf').textContent = cfg.titel;
  document.getElementById('storno-info').textContent = cfg.info;
  document.getElementById('storno-nb').style.display = leute.length ? '' : 'none';
  document.getElementById('storno-personen').innerHTML = leute.map(p => `<label class="nb-person">
      <input type="checkbox" id="storno-p-${p.uid}"${p.an ? ' checked' : ''}>
      <span>${escHtml(p.name)} <span class="nb-klein">· ${p.vortrag ? 'trägt vor' : 'hört zu'}${p.dabei ? '' : ', noch nicht zugesagt'}</span></span>
    </label>`).join('');
  document.getElementById('storno-ok').textContent = cfg.ok;
  document.getElementById('storno-error').style.display = 'none';
  openModal('modal-storno');
}
async function stornoAusfuehren() {
  const cfg = _storno;
  if (!cfg) return;
  const ids = (cfg.personen || []).filter(p => {
    const haken = document.getElementById('storno-p-' + p.uid);
    return haken && haken.checked;
  }).map(p => p.uid);
  const knopf = document.getElementById('storno-ok');
  knopf.disabled = true;
  let r = null, d = {};
  try { r = await cfg.senden(ids); d = await r.json().catch(() => ({})); } catch (e) { /* unten */ }
  knopf.disabled = false;
  if (!r || !r.ok) {
    const fehler = document.getElementById('storno-error');
    fehler.textContent = d.error || (r ? 'Fehler beim Speichern.' : 'Keine Verbindung – bitte nochmal versuchen.');
    fehler.style.display = 'block';
    return;
  }
  _storno = null;
  closeModal('modal-storno');
  if (cfg.danach) await cfg.danach(d);
}
// Stornieren eines Talks - aus Kalender, Wochenleiste und Talks-Reiter.
function stornoTalk(s, danach) {
  stornoFragen({
    titel: 'Buchung stornieren',
    info: `${nbTerminText({ ...s, thema: s.thema || s.slotThema })} – Buchung und Einladungen sind danach weg, der Termin wird wieder frei.`,
    personen: nbPersonen(s).map(p => ({ ...p, an: p.vortrag && p.dabei })),
    ok: 'Stornieren',
    senden: ids => fetch(`/api/admin/talking-sessions/${s.session_id}`,
      { method: 'DELETE', headers: NB_JSON, body: JSON.stringify({ nachbuchen: ids }) }),
    danach,
  });
}
// Schüler:innen: der Satz zur Aufforderung (Fenster und Hinweis oben in Meine Woche).
function nbSchuelerText(a) {
  const was = a.anlass === 'entschuldigt'
    ? `Beim ${nbTerminText(a)} warst du krank/entschuldigt – er zählt für dich nicht.`
    : `Der ${nbTerminText(a)} wurde storniert.`;
  return was + (a.rolle === 'zuhoeren'
    ? ' Bitte such dir den nächstmöglichen Alternativtermin zum Zuhören.'
    : ' Bitte buche dir den nächstmöglichen Alternativtermin.');
}
// Einmal als Fenster (Wahl des Users): beim Laden der Woche, wenn es noch nicht gesehene gibt -
// je Person höchstens einmal pro Seitenaufruf. "Okay" und "Termin suchen" vermerken es als
// gesehen; der Hinweis oben in Meine Woche bleibt, bis neu gebucht ist.
let _nbFenster = null;
function nachbuchenFenster(liste) {
  if (!me || (_nbFenster && _nbFenster.uid === me.userId)) return;
  const neu = (liste || []).filter(a => !a.gesehen);
  if (!neu.length) return;
  _nbFenster = { uid: me.userId, ids: neu.map(a => a.id) };
  document.getElementById('nb-fenster-text').innerHTML = neu
    .map(a => `<p style="margin:0 0 8px;">${escHtml(nbSchuelerText(a))}</p>`).join('');
  openModal('modal-nachbuchen');
}
async function nachbuchenGesehen(suchen) {
  closeModal('modal-nachbuchen');
  const ids = _nbFenster ? _nbFenster.ids : [];
  await Promise.all(ids.map(id => fetch(`/api/nachbuchen/${id}/gesehen`, { method: 'POST' }).catch(() => null)));
  if (suchen) {
    const woche = document.getElementById('home-myweek');
    if (woche) woche.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}
// Talks-Reiter: offene Aufforderungen des Fachs ("📅 Sollen neu buchen"), zum Nachhaken.
let talkNachbuchen = [];
function talkNachbuchenHtml(liste) {
  if (!liste || !liste.length) return '';
  const tag = iso => `${String(iso).slice(8, 10)}.${String(iso).slice(5, 7)}.`;
  return `<div class="stat-card" style="margin-top:16px;">
    <div style="font-weight:700;font-size:14px;">📅 Sollen neu buchen (${liste.length})</div>
    <div class="nb-klein" style="margin:2px 0 6px;">Verschwindet von allein, sobald die Person wieder in einem Talk des Fachs dabei ist.</div>
    ${liste.map(a => `<div class="nb-zeile"><span>${personKnopf(a.userId, a.username, subjectById(a.subjectId).key, true)}${a.rolle === 'zuhoeren' ? ' (zum Zuhören)' : ''}
        · ${escHtml(nbTerminText(a))} ${a.anlass === 'entschuldigt' ? 'krank/entschuldigt' : 'storniert'}
        <span class="nb-klein">· aufgefordert am ${tag(a.seit)}, ${a.gesehen ? 'hat es gesehen' : 'noch nicht gesehen'}</span></span>
      <button class="btn-icon" onclick="nachbuchenZuruecknehmen(${a.id})" title="Aufforderung zurücknehmen"
        aria-label="Aufforderung an ${escHtml(a.username)} zurücknehmen">✕</button></div>`).join('')}
  </div>`;
}
async function nachbuchenZuruecknehmen(id) {
  const a = talkNachbuchen.find(x => x.id === id);
  if (!a || !(await rueckfrage(`Aufforderung an ${a.username} zurücknehmen?\n\nDer Hinweis bei ${a.username} verschwindet.`, { ja: 'Zurücknehmen', gefahr: true }))) return;
  const r = await fetch(`/api/admin/nachbuchen/${id}`, { method: 'DELETE' });
  if (!r.ok) { const d = await r.json().catch(() => ({})); meldung(d.error || 'Fehler beim Zurücknehmen.', 'fehler'); }
  await talkingAdminAktualisieren();
}
