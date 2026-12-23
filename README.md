# Lerntheke – Digitale Lernumgebung

Interaktive Lerntheken für den Mathematikunterricht mit Multi-User-Unterstützung, Fortschrittsspeicherung und Admin-Dashboard.

**Live:** [mathe.offene-schule-koeln.online](https://mathe.offene-schule-koeln.online)

---

## Features

- Schüler:innen-Login mit Klassen-Trennung
- Automatische Fortschrittsspeicherung (stationsweise)
- Admin-Dashboard: Nutzer anlegen, Fortschritt einsehen, Lösungen freigeben
- Mehrere Lerntheken parallel betreibbar
- Responsives Design für Tablet und Desktop

---

## Technik

| Komponente | Technologie |
|---|---|
| Backend | Node.js + Express |
| Datenbank | PostgreSQL |
| Session | express-session + connect-pg-simple |
| Deployment | Ubuntu Server + PM2 |

---

## Aufbau

| Ort | Inhalt |
|---|---|
| `public/index.html` | Markup der App: Login-Seite, Reiter, Fenster – kein Skript, kein CSS |
| `public/css/*.css` | Aussehen. Die Reihenfolge der Einbindung ist die Kaskade – nicht umsortieren |
| `public/js/*.js` | Verhalten, nach Themen (`kern`, `woche`, `kalender`, `talks`, `halbjahr` …) |
| `public/js/start.js` | alles, was beim Laden passiert (Sitzung prüfen, Tasten, Fenster) |
| `public/lerntheken/` | die Lerntheken (eigene Seiten, laufen im iframe); gespeichert wird über `public/js/lernstand.js` |
| `public/tag.html` | öffentliche Tagesansicht für Taskcards |
| `server.js` | Einstieg: `.env` laden, Datenbank anlegen/migrieren, App starten |
| `server/app.js` | Express-App: Middleware, Startseite mit Stand, statische Dateien, Sitzungen, dann die Router in fester Reihenfolge, zuletzt der Catch-all |
| `server/db.js`, `schema.js`, `auth.js` | Datenbank-Verbindung, Schema (`initDB`), Rechte (`requireLogin`/`requireAdmin`) |
| `server/lib/*.js` | fachliche Regeln, die mehrere Routen brauchen: Talks, Halbjahr, LZK, Konflikte, Planung … |
| `server/routes/*.js` | je Thema ein Express-Router (`talks`, `termine`, `lzk`, `kalender`, `halbjahr` …) |

Der Server ist in CommonJS-Module geteilt: Route-Module werden nur von `server/app.js`
eingebunden und exportieren nur ihren Router; was mehrere Routen brauchen, steht in
`server/lib`. Die Module hängen nicht im Kreis voneinander ab.

Die Skripte der Startseite sind **klassische Skripte ohne Build**: Funktionen und Zustand liegen
global, jede Datei sieht alles aus den anderen. Zwei Regeln halten das zusammen (geprüft in
`tests/web/t_seite_dateien.js`):

- Die Themen-Dateien **definieren nur** (Funktionen, `let`/`const`). Was sofort laufen soll –
  auch `document.addEventListener` – gehört in `start.js`, das immer als Letztes geladen wird.
- Kein Name in zwei Dateien; eine neue Datei wird in `index.html` vor `start.js` eingebunden.

`tests/lint` prüft beides mit ESLint (`no-undef` u. a.): ein Name ohne Herkunft fällt auf, bevor
jemand den Knopf drückt.

`index.html` bindet mit `?v=dev` ein; der Server setzt dort den Git-Stand ein, damit nach einem
Update kein Browser alte Skripte aus dem Cache nimmt.

---

## Lokale Entwicklung

```bash
git clone https://github.com/jatofreba/osk-mathe.git
cd osk-mathe
npm install
```

`.env` anlegen:

```
DB_USER=postgres
DB_PASSWORD=dein_passwort
DB_HOST=localhost
DB_PORT=5432
DB_NAME=lerntheke
SESSION_SECRET=irgendein-langer-geheimer-string
PORT=3000
```

Dann:

```bash
node server.js
```

### Tests

```bash
npm install --prefix tests   # einmalig
npm test
```

Prüft Oberfläche, Server-Routen (gegen ein Postgres im Prozess) und das Python-Tool – ohne laufenden Server. Mehr in [tests/README.md](tests/README.md).

---

## Lerntheken

Neue Lerntheken einfach als HTML-Datei in `public/lerntheken/` ablegen – sie erscheinen automatisch im Dropdown.

---

## Lizenz

Entwickelt für die [Offene Schule Köln](https://offene-schule-koeln.de). Nicht-kommerziell.
