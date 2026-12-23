// Öffentlich ohne Anmeldung: Wochenübersicht der Login-Seite (ohne Namen) und Tagesseiten
// (/montag ... /freitag) für Taskcards.
const path = require('path');
const fs = require('fs');
const router = require('express').Router();

const { pool } = require('../db');
const { fehlerLog, serverfehler } = require('../lib/hilfen');

// Wurzel des Projekts (eine Ebene ueber server/) - dort liegen public/ und .env.
const WURZEL = path.join(__dirname, '..', '..');

// ── Öffentliche Wochenübersicht (Login-Seite, OHNE Auth) ──────────────────────
// Zeigt die Termine der laufenden Woche (Mo-So) je Fach: wann, wo, welcher Typ und
// ob noch frei oder schon gebucht. BEWUSST OHNE NAMEN - die Seite ist ohne Login
// erreichbar, deshalb werden weder Presenter noch Eingeladene ausgegeben (nur der
// Boolean `booked`). Beim Erweitern dieser Route unbedingt namensfrei halten.
// Tandem vorerst fest; ein Selector auf der Login-Seite kann diese Konstante
// später durch einen validierten Query-Parameter ersetzen.
const PUBLIC_WEEK_KLASSE = 'M3M4';
// Montag der angezeigten Woche als 'YYYY-MM-DD'. Ab Samstag schon die KOMMENDE Woche -
// identische Regel wie lwMonday() in public/js/woche.js und monday() in tag.html. Bewusst in JS
// gerechnet statt per date_trunc('week', CURRENT_DATE), damit die Regel an einer lesbaren
// Stelle steht und nicht zwischen SQL und Frontend auseinanderlaufen kann.
function publicWeekMonday() {
  const d = new Date(); d.setHours(0,0,0,0);
  const day = d.getDay();                       // 0 = So, 1 = Mo, ... 6 = Sa
  d.setDate(d.getDate() - ((day + 6) % 7));     // Montag dieser Woche
  if (day === 6 || day === 0) d.setDate(d.getDate() + 7);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
router.get('/api/public/week', async (req, res) => {
  try {
    const weekStart = publicWeekMonday();
    const [slots, deadlines] = await Promise.all([
      pool.query(`
        SELECT s.id, s.typ, to_char(s.datum,'YYYY-MM-DD') AS datum, s.uhrzeit, s.dauer, s.ort,
               sub.id AS "subjectId", sub.key AS "subjectKey", sub.name AS "subjectName",
               sub.color AS "subjectColor",
               (ts.id IS NOT NULL) AS booked, ts.thema, s.thema AS "slotThema",
               -- fuer "noch Plaetze frei" (Fachbuero, mitmachen): Termin-Einstellungen,
               -- ohne Personenbezug
               s.geschlossen, s.gruppenarbeit,
               -- anderes Format statt "Talk" (2026-12-03): steht an der Kachel
               s.bezeichnung
        FROM talking_slots s
        LEFT JOIN subjects sub ON sub.id = s.subject_id
        LEFT JOIN talking_sessions ts ON ts.slot_id = s.id
        -- Lernberatung & Co. betreffen einzelne Personen und haben auf einer
        -- oeffentlichen Seite nichts verloren - auch nicht ohne Namen.
        WHERE s.klasse = $1 AND COALESCE(sub.nur_zugewiesen, false) = false
          AND s.datum >= $2::date
          AND s.datum <  $2::date + INTERVAL '7 days'
          -- Ausgefallene Termine (Lernbegleitung krank) stehen dort nicht mehr (2026-11-19).
          AND s.ausfall IS NULL
        ORDER BY s.datum, s.uhrzeit
      `, [PUBLIC_WEEK_KLASSE, weekStart]),
      pool.query(`
        SELECT id, to_char(datum,'YYYY-MM-DD') AS datum, titel
        FROM math_deadlines
        WHERE klasse = $1
          AND datum >= $2::date
          AND datum <  $2::date + INTERVAL '7 days'
        ORDER BY datum
      `, [PUBLIC_WEEK_KLASSE, weekStart]),
    ]);
    res.json({ klasse: PUBLIC_WEEK_KLASSE, slots: slots.rows, deadlines: deadlines.rows });
  } catch (e) { serverfehler(req, res, e); }
});

// ── Öffentliche Tagesseiten (/montag … /freitag) ──────────────────────────────
// Eigenständige, einbettbare Ansicht eines Wochentags der laufenden Woche - gedacht
// als Webseiten-Karte in Taskcards. Muss VOR dem Catch-all stehen, sonst würde dort
// index.html (die Login-Seite) ausgeliefert. Daten kommen clientseitig aus
// /api/public/week, also ohne Login und ohne Namen.
// Titel/Beschreibung werden hier serverseitig eingesetzt: Link-Vorschauen (Taskcards,
// Messenger, ...) rendern kein JavaScript, sonst zeigten alle fünf Tage denselben
// generischen Titel. tag.html wird dafür einmal gelesen und im Speicher gehalten.
const TAG_LABELS = {
  montag: 'Montag', dienstag: 'Dienstag', mittwoch: 'Mittwoch',
  donnerstag: 'Donnerstag', freitag: 'Freitag',
};
let tagHtmlCache = null;
const escAttr = (s) => String(s == null ? '' : s)
  .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
  .replace(/"/g,'&quot;').replace(/'/g,'&#39;');

router.get(['/montag','/dienstag','/mittwoch','/donnerstag','/freitag'], (req, res) => {
  try {
    if (!tagHtmlCache) tagHtmlCache = fs.readFileSync(path.join(WURZEL, 'public', 'tag.html'), 'utf8');
    const key = req.path.replace(/^\//, '').toLowerCase();
    const label = TAG_LABELS[key] || 'Tagesübersicht';
    const titel = `${label} · Tandem ${PUBLIC_WEEK_KLASSE}`;
    const beschreibung = `Talks und Fachbüro-Termine am ${label} der laufenden Woche – mit freien und schon gebuchten Terminen.`;
    // Host stammt aus dem Request-Header, deshalb wie alle Werte escaped.
    const url = `${req.protocol}://${req.get('host') || ''}${req.path}`;
    res.type('html').send(
      tagHtmlCache
        .split('__TITEL__').join(escAttr(titel))
        .split('__BESCHREIBUNG__').join(escAttr(beschreibung))
        .split('__URL__').join(escAttr(url))
    );
  } catch (e) {
    fehlerLog(req, e);
    res.status(500).send('Tagesübersicht gerade nicht verfügbar.');
  }
});

module.exports = router;
