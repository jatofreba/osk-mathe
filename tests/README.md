# Tests

```bash
npm ci                       # einmalig: die Pakete des Projekts (für tests/echt)
npm ci --prefix tests        # einmalig: pglite (Postgres im Prozess) für die db-Tests, eslint
npm test                     # alles
node tests/run.js lzk        # nur Suiten, deren Dateiname "lzk" enthält
```

Kein Server, keine Datenbank und kein Browser nötig. Jede Suite ist ein eigenes Skript
(Exit-Code 0 = bestanden, `OK  …` je Prüfung, `FAIL: …` beim ersten Fehler) und lässt
sich auch einzeln starten, z. B. `node tests/web/t_lzk_ui.js`.

| Ordner  | prüft | wie |
|---------|-------|-----|
| `lint/` | `server.js`, `server/**`, `public/js/*` (als ein Skript) und die `onclick`-Aufrufe in `index.html` | ESLint, nur Fehler-Regeln (`no-undef`, `no-redeclare` …) – vor allem: kein Name ohne Herkunft |
| `web/`  | Oberfläche (`public/index.html` mit `public/js`/`public/css`, `lerntheke.js`/`.css`, `tag.html`, Lerntheken-Seiten) und Teile des Servers | Funktionen werden aus dem Quelltext herausgeschnitten und mit Attrappen (DOM, `fetch`, Daten) ausgeführt |
| `db/`   | Routen und Migrationen des Servers (`server/routes`, `server/schema.js`) | gegen ein echtes Postgres 16 im Prozess ([pglite](https://pglite.dev)); die Datenbank entsteht aus `initDB()` wie beim Serverstart |
| `tool/` | das Python-Tool in `tools/arbeitsstaende/app` | braucht Python 3 mit `openpyxl` und `tkinter`; dazu läuft der eigene Test des Tools. Die Fenster-Prüfungen brauchen einen Bildschirm – ohne melden sie „(kein Bildschirm)“ und werden übersprungen |
| `echt/` | der Server mit den **echten** Paketen (Express, Sitzungen, connect-pg-simple, bcrypt, dotenv) in den Versionen aus `package-lock.json` | startet wie `node server.js` (nur die Datenbank ist pglite) und fragt über HTTP ab: Seiten, Cache-Köpfe, Anmelden mit Sitzung, jede Route ohne 5xx, Start auf belegtem Port. Fängt ab, was ein Paket-Update ändert – die anderen Tests nutzen Attrappen |

Fehlt pglite, eslint, Python oder die Pakete des Projekts, wird der Teil übersprungen und gemeldet (auf GitHub zählt das als Fehler).

### Zwei Hilfen in `lib/`

- `server_im_test.js` – lädt den **ganzen** Server (`server.js` und alles, was er aus `server/`
  lädt) gegen pglite (Express, Sessions, bcrypt sind Attrappen; Dateischreiben wird nur gezählt;
  `express.Router()` zeichnet in dieselbe Routenliste auf). `srv.rufe('post', '/api/talking-sessions', { session, body })`
  ruft die echte Route, `srv.rufeUrl` dasselbe mit einer fertigen URL.
- `seite_im_test.js` – lädt die **ganze** Startseite in eine Sandbox: `public/index.html` mit allen
  Stylesheets aus `public/css` und Skripten aus `public/js`, zusammengesetzt von `liesSeite()`
  (`lib/quelle.js`) in der Reihenfolge des Browsers. Alle Funktionen
  und Hilfen der Seite sind da, nichts muss herausgeschnitten werden:
  `seite.lauf('me = __werte.me; renderCalDetail();', { me })`, danach `seite.element('cal-detail').innerHTML`.
  Mit `seite.kontext.fetch = srv.fetchFuer(() => session)` schickt die Seite ihre Anfragen an
  den Server im Test – so laufen ganze Klickwege (Beispiel: `db/t_talk_vortragende_seite.mjs`).

## Regeln

- **Immer die echten Dateien lesen**: `lies()` aus `lib/quelle.js`, in Python `pfade.py`.
  Eine Kopie prüft irgendwann einen alten Stand, ohne dass es auffällt. Für die Startseite
  `liesSeite()` statt `lies('public/index.html')` – die Datei selbst ist nur noch Markup. Für
  Textprüfungen am Server `liesServer()` (alle Server-Dateien hintereinander; Routen heißen dort
  `router.get(...)`). Lieber noch: die Route im ganzen Server aufrufen (`srv.rufe`).
- Das Python-Tool ist seit 2026-12-14 auf mehrere Dateien verteilt (`arbeitsstaende_app.py` +
  `app_*.py`/`dialoge_*.py`, `arbeitsstaende_data.py` + `daten_*.py`/`arbeitsdatei.py`).
  Textprüfungen lesen die ganze Oberfläche mit `lies_oberflaeche()` aus `pfade.py`. Einen
  Dialog (oder `JSON_VERSION`) durch eine Attrappe ersetzen geht mit `setze(name, wert, A)` –
  ein `A.SyncDialog = ...` allein erreicht die Methoden in den Mixins (`app_online` …) nicht.
- `lies()` liefert LF-Zeilenenden. Unter Windows checkt Git CRLF aus; die Schnittmarken
  (`'\n}\n'`) fänden sonst nichts.
- Suiten schneiden Funktionen über ihre **genaue Signatur** heraus, z. B.
  `'function calLzkZeile(l, isAdmin) {'`. Wer eine Signatur ändert, zieht die Suiten nach
  (oder lässt sie und baut einen Wrapper).
- Neue Funktion oder Fehlerbehebung: erst die Prüfung, die am **alten** Stand scheitert
  (Gegenprobe), dann der Code.
- `db/fixtures/initdb_vor_lzk.sql` ist der Datenbank-Aufbau von vor der LZK-Umstellung
  (für den Upgrade-Test) – nicht anpassen.

## GitHub

`.github/workflows/tests.yml` führt `npm test` bei jedem Push aus. Das Deploy (`deploy.sh`,
per Cron) wartet **nicht** darauf: ein rotes Kreuz auf GitHub heißt, sofort nachsehen – der
Server zieht den Stand trotzdem.

Seit 2026-12-24 läuft das unter **xvfb** (unsichtbarer Bildschirm, 1920×1080): auch die
Fenster-Prüfungen des Tools laufen dort. Mit `FENSTER_PFLICHT=1` (setzt der Workflow) ist ein
Tool-Test, der „(kein Bildschirm)“ meldet, rot – sonst fiele ein kaputtes xvfb nie auf. Jeder
Test hat 10 Minuten (`tests/run.js`), der ganze Lauf 30: ein Fenster, das auf einen Klick
wartet, hält ihn nicht auf. Neue Fenster-Tests deshalb alle Meldungen (`messagebox.*`) durch
Attrappen ersetzen und Tasten erst nach `focus_force()` schicken – ohne Fokus kommt z. B. Esc
gar nicht an, und die Prüfung bestünde, ohne etwas zu prüfen.
