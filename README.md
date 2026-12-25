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
| Backend | Node.js + Express 5 |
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
npm ci                       # einmalig: Pakete des Projekts
npm ci --prefix tests        # einmalig: pglite, eslint
npm test
```

Prüft Oberfläche, Server-Routen (gegen ein Postgres im Prozess), den Server mit den echten
Paketen über HTTP und das Python-Tool – ohne laufenden Server. Mehr in [tests/README.md](tests/README.md).
GitHub führt die Tests bei jedem Push aus, mit Node 18 und Node 26.

---

## Server

`deploy.sh` läuft per cron: neuer Commit auf `origin/master` → `git reset --hard`, `npm install`
(genau die Versionen aus `package-lock.json`), `pm2 restart matheherz`. Ein Push ist so nach
etwa 20 Sekunden live.

**Pakete aktualisieren:** `npm install paket@version`, dann `npm test` (vor allem `tests/echt`
startet den Server mit den neuen Paketen) – `package.json` und `package-lock.json` zusammen
einchecken.

### Node-Version auf dem Server wechseln (18 → 26)

Node 18 bekommt seit 30.04.2025 keine Sicherheits-Updates mehr; Node 26 ist die
Langzeitversion bis 30.04.2029. Die App ist mit beiden getestet. Braucht `sudo` auf dem Server:

```bash
node -v && which node                 # was läuft jetzt (meist /usr/bin/node aus apt)
curl -fsSL https://deb.nodesource.com/setup_26.x | sudo -E bash -
sudo apt-get install -y nodejs        # Ubuntu/Debian, NodeSource
node -v                               # → v26.x
cd /opt/matheherz && npm ci           # Pakete frisch für die neue Version
pm2 update                            # pm2 selbst mit dem neuen Node neu starten
pm2 restart matheherz && pm2 save
pm2 logs matheherz --lines 20         # „✓ Datenbank bereit“, „✓ Lerntheke auf Port …“
```

Wurde Node nicht über apt installiert (`which node` zeigt `/usr/local/bin/node`), stattdessen
`sudo n 26` (Werkzeug `n`) bzw. das Paket von nodejs.org. Zurück geht es genauso mit `setup_18.x`.
Danach in `.github/workflows/tests.yml` die 18 streichen und in `package.json`
`"engines": { "node": ">=26" }` setzen.

---

## Lerntheken

Neue Lerntheken einfach als HTML-Datei in `public/lerntheken/` ablegen – sie erscheinen automatisch im Dropdown.

---

## Lizenz

Entwickelt für die [Offene Schule Köln](https://offene-schule-koeln.de). Nicht-kommerziell.
