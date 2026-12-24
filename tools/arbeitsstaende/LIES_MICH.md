# Arbeitsstände ↔ Lerntheken-App

Zwei Richtungen:

1. **Ergebnisse holen** — Talks, Fachbüro, Kleeblätter, Stationen und LZK aus der
   Lerntheken-App in die Arbeitsstände-Datei.
2. **Aliasse exportieren** — die Zugangsnamen für die Lerntheken-App aus der
   Arbeitsstände-Liste erzeugen; angelegt werden die Konten in der
   Weboberfläche.

Beides geht **komplett über das Menü der Anwendung**, ein Terminal wird nur zum
Starten gebraucht. Für Automatisierung gibt es dieselben Funktionen zusätzlich
als Kommandozeilen-Skript.

## Ordner

```
app/
  arbeitsstaende_app.py       Anwendung (starten mit: python3 arbeitsstaende_app.py) -
                              das Hauptfenster: Aufbau, Menü, Liste, Details, Datei
  app_*.py                    weitere Teile des Hauptfensters (Talks, Abgleiche,
                              Lerntheken-App, LZK senden, Bausteine, Rückgängig)
  dialoge_*.py                die Dialogfenster (Baustein, Talks, Abgleich)
  arbeitsstaende_data.py      Datenschicht - sammelt daten_*.py und arbeitsdatei.py ein
  daten_*.py, arbeitsdatei.py Datenschicht nach Themen (ohne Fenster; Arbeitsdatei
                              .json, Excel-Import/-Export in arbeitsdatei.py)
  export_word.py              Halbjahr-Zusammenfassungen als Word-Datei (.docx, ohne Zusatzpaket)
  osk_sync.py                 Zugriff auf die Lerntheken-App -- auch als CLI nutzbar
  test_arbeitsstaende_data.py Tests der Datenschicht
  osklar-marke-*.png          Fenstersymbol (OSKlar-Bildmarke, 32 und 180 px)
```

Bis 2026-12-14 stand alles in `arbeitsstaende_app.py` und `arbeitsstaende_data.py`
(zusammen über 8000 Zeilen). Seitdem sind die Teile eigene Dateien im selben
Ordner - **alle `.py`-Dateien gehören zusammen**, die Anwendung braucht sie alle.
Welche Datei was enthält, steht oben in `arbeitsstaende_app.py` bzw.
`arbeitsstaende_data.py`.

Voraussetzung wie bisher: `pip3 install openpyxl`.

## Der Lerntheken-Alias

Jede Person hat in der Arbeitsstände-Datei eine Spalte **Lerntheken-Alias**
(Namen-Blatt, Spalte C) — das ist ihr Benutzername in der Lerntheken-App. Er
ist die verbindliche Verbindung zwischen beiden Systemen.

Bewusst ein gepflegtes Feld und keine Ableitung bei jedem Lauf: Aus
`Anton Berger` und `Anna Bergmann` würde beide Male `an.be`, und Namen ändern
sich. Einmal gesetzt, bleibt die Zuordnung stabil.

In der Anwendung steht der Alias im Kopfbereich jeder Person und ist dort
direkt änderbar.

**Bearbeiten → Fehlende Lerntheken-Aliasse ergänzen…** füllt leere Felder mit
dem Vorschlag „2 Buchstaben Vorname . 2 Buchstaben Nachname" (`an.be`, Umlaute
werden umgeschrieben: `Jürgen Müller` → `ju.mu`). Bereits gefüllte Felder bleiben
unangetastet. **Mehrdeutigkeiten werden nicht automatisch vergeben**, sondern
gemeldet — sonst bekämen zwei Personen stillschweigend denselben Zugang.

## Menü „Lerntheken-App"

**Einstellungen…** — Adresse der App und Admin-Benutzername. Das Passwort wird
nicht gespeichert, sondern einmal pro Programmstart abgefragt.

**Ergebnisse abrufen…** — meldet sich an, holt die Auswertung und schreibt sie
als Blatt **„App-Daten"** in die geöffnete Mappe: eine Zeile je Person und
Halbjahr, je Fach eigene Spalten.

| Vorname | Nachname | Account | Tandem | Halbjahr | Mathe: Talks gehalten / zugehört / FaBü / Kleeblätter | Englisch: … | Deutsch: … | Stationen abgeschlossen | LZK bestanden | LZK-Kleeblätter | Stand |

Danach noch speichern. Personen, deren Alias zu keinem Konto passt, werden
gemeldet. Beim Fachbüro steht dabei die **Anwesenheit** in vergangenen
Terminen: wie oft jemand da war, gefehlt hat und wie viele Termine noch nicht
eingetragen sind.

**Aliasse exportieren…** — schreibt eine Textdatei `alias,passwort` zum
Einfügen im Bulk-Dialog der Lerntheken-App. Alternative, falls du lieber in der
Weboberfläche anlegst.

## Wichtig: Tandem

Ein Admin-Konto sieht immer **genau sein Tandem**, und neue Konten
entstehen genau dort. Für mehrere Tandems also mit dem jeweils passenden
Admin-Konto anmelden (Einstellungen umstellen).

## Start-Passwort

Alle neu angelegten Konten bekommen dasselbe Start-Passwort. Bis zur ersten
Änderung könnte sich damit — zusammen mit dem bekannten Namensschema — jede:r
bei anderen anmelden. Also ein Passwort nur für diesen Zweck wählen und die
Schüler:innen es beim ersten Login ändern lassen (🔑 in der Kopfzeile der App).

## Kommandozeile (optional)

Dieselben Funktionen ohne Oberfläche, z.B. für wiederkehrende Abrufe:

```
cd app
python3 osk_sync.py --dry-run        # prüfen, nichts schreiben
python3 osk_sync.py                  # Ergebnisse in die Excel-Datei
python3 osk_sync.py --bulk-liste     # Kontenliste erzeugen
python3 osk_sync.py --bulk-anlegen   # Konten direkt anlegen
```

Dafür braucht es eine `osk_sync_config.json` neben dem Skript:

```json
{
  "base_url": "https://mathe.offene-schule-koeln.online",
  "excel": "/Pfad/zu/2627_Arbeitsstaende.xlsm",
  "accounts": [{ "username": "koek" }]
}
```

Ohne hinterlegtes Passwort fragt das Skript danach. Die Datei ist gitignored.

Die Kommandozeilen-Variante ordnet über die Namensregel zu (nicht über die
Alias-Spalte) und pflegt dafür ein eigenes Blatt „App-Zuordnung". Wenn du in der
Anwendung arbeitest, ist die Alias-Spalte der verlässlichere Weg.

## Speicherformat

Gearbeitet wird in einer `.json`-Arbeitsdatei. Die bisherige Excel-Mappe wird
**einmalig** über *Datei → Aus Excel importieren…* eingelesen; beim nächsten
Start öffnet die Anwendung die Arbeitsdatei von selbst wieder. Fürs
Ausdrucken oder Weitergeben gibt es *Datei → Als Excel exportieren…*.
Die Arbeitsdatei ist im Klartext lesbar und von Hand korrigierbar; Details
und ein Beispiel stehen in `app/LIES_MICH.md`.

Das Kommandozeilen-Werkzeug `osk_sync.py` schreibt seine Zusatzblätter
weiterhin in eine Excel-Mappe -- es ist der ältere, unabhängige Weg.

## Zusammenspiel der beiden Wege

Die Anwendung löscht beim Speichern grundsätzlich Blätter, die sie nicht kennt.
Blätter, die mit **`App-`** beginnen, sind davon ausgenommen — „App-Daten" und
„App-Zuordnung" überstehen also ein Speichern aus der Anwendung.

## Abgleich mit OneDrive

Gestartet wird die Anwendung aus dem OneDrive-Ordner:

```
C:\Users\jbath\OneDrive - OSK Offene Schule Köln gGmbH\Unterricht\MatheM3M4\Organisation
```

`sync_to_onedrive.sh` kopiert die Anwendung aus dem Repo dorthin. Das passiert
**automatisch nach jedem Commit, Merge und Branch-Wechsel** über Git-Hooks.
Von Hand geht es auch:

```
sh tools/arbeitsstaende/sync_to_onedrive.sh
```

Es wird nur **kopiert, nie gespiegelt**: Dateien, die es nur in OneDrive gibt --
etwa `osk_einstellungen.json` mit Adresse und Admin-Benutzername oder
`__pycache__` --, bleiben unangetastet. Unveränderte Dateien werden nicht
angefasst, damit OneDrive nicht unnötig synchronisiert.

Kopiert werden **alle `.py`-Dateien** aus `app/` (dazu `LIES_MICH.md` und die
Symbole): Die Anwendung besteht aus mehreren Dateien, die sich gegenseitig
importieren - fehlt eine, startet sie nicht. Eine neue Datei in `app/` kommt so
ohne Änderung am Skript mit.

**Hooks auf einem anderen Rechner einrichten** (sie liegen in `.git/hooks` und
sind deshalb nicht im Repository):

```sh
for h in post-commit post-merge post-checkout; do
  cat > ".git/hooks/$h" <<'HOOK'
#!/bin/sh
ROOT="$(git rev-parse --show-toplevel 2>/dev/null)" || exit 0
[ -f "$ROOT/tools/arbeitsstaende/sync_to_onedrive.sh" ] || exit 0
sh "$ROOT/tools/arbeitsstaende/sync_to_onedrive.sh" || true
HOOK
  chmod +x ".git/hooks/$h"
done
```

Anderer Zielordner? Über die Umgebungsvariable `OSK_APP_ZIEL`. Fehlt der Ordner
ganz (anderer Rechner, kein OneDrive), läuft das Skript still durch, damit
Commits nicht daran scheitern.

## Schreibzugriff auf den Server

Genau eine Sache geht zurück an die Lerntheken-App: **LZK-Termine**. Sie
werden automatisch geschickt, sobald du hier ein Datum änderst, oder auf einen
Rutsch über *Lerntheken-App → LZK-Termine zum Server schicken…* (mit
Bestätigungsliste). Status und Kleeblätter einer Lerntheken-LZK werden dabei
gar nicht mitgeschickt, bleiben online also, wie sie sind. Weitere Schreibwege
(freie LZK, Kursungen, Umbenennen, Talk-Bewertungen, Löschen beim
Synchronisieren) stehen in `app/LIES_MICH.md`; jeder fragt vorher nach.

Über *Lerntheken-App → Offline arbeiten* lässt sich jede Verbindung
unterbinden; die Liste bleibt vollständig bedienbar.

## Datenschutz

Es werden personenbezogene Schülerdaten verarbeitet. Die Anwendung spricht
ausschließlich mit eurem eigenen Server und schreibt ausschließlich in die
lokale Excel-Datei. Das Admin-Passwort wird nirgends gespeichert.
