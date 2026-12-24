# Arbeitsstände -- Desktop-Anwendung

Eine eigenständige Python-Anwendung zur Bausteinarbeit -- als Ersatz für die
Excel/VBA-Version. Läuft nur auf deinem eigenen Rechner, schreibt direkt in
eine ganz normale .xlsx-Datei (kein Makro-Sicherheitshinweis, kein
"Inhalt aktivieren").

## Einmalige Einrichtung

1. Python 3 muss installiert sein. Prüfen im Terminal:
   ```
   python3 --version
   ```
   Falls nicht vorhanden: https://www.python.org/downloads/ (Installer für Mac).
   Falls du Python über Homebrew installierst, zusätzlich:
   ```
   brew install python-tk
   ```
   (Die Oberfläche braucht das "tkinter"-Paket, das bei manchen Homebrew-
   Installationen separat dazukommt. Der Installer von python.org bringt
   es schon mit.)

2. Eine einzige Abhängigkeit installieren:
   ```
   pip3 install openpyxl
   ```

## Starten

```
python3 arbeitsstaende_app.py
```

Am einfachsten machst du dir eine Doppelklick-Startdatei (einmalig):
Rechtsklick auf einen neuen Text-Datei-Namen `Arbeitsstände starten.command`
mit dem Inhalt:
```
cd "ORDNERPFAD_HIER_EINSETZEN"
python3 arbeitsstaende_app.py
```
und einmal ausführbar machen: `chmod +x "Arbeitsstände starten.command"`.
Danach reicht ein Doppelklick auf diese Datei.

## Bedienung

- **Beim Start** öffnet sich automatisch die Datei, an der du zuletzt
  gearbeitet hast -- du musst also nichts auswählen, sondern kannst direkt
  weitermachen. Nur beim allerersten Mal ist ein Schritt nötig:
  **Datei → Aus Excel importieren…** (siehe unten).
- **Datei → Öffnen…**: eine andere Arbeitsdatei (`.json`) laden -- oder eine
  Excel-Mappe, wenn du doch einmal eine ältere Datei brauchst.
- **Fenster**: beim Start so groß, wie der Bildschirm unter Menüleiste und
  Dock hergibt (ganz im Bild). Die Liste links nimmt rund 40 % der Breite ein,
  die Detailansicht rechts den Rest; die Trennlinie lässt sich ziehen.
- Links: Liste aller Schüler:innen, **nach Dringlichkeit gefärbt und sortiert**
  (seit 2026-10-31; die Legende steht über der Liste):
  **rot** = Deadline in den nächsten 7 Tagen (auch schon vorbei),
  **lila** = nichts vereinbart, ein Gespräch suchen („Frist vereinbaren!“ oder gar
  keine Frist), **gelb** = in den nächsten 14 Tagen, **grün** = später. **Klick auf eine
  Farbe der Legende** zeigt nur die Zeilen dieser Farbe (seit 2026-12-24); weitere Klicks
  nehmen Farben dazu oder wieder heraus (✓ = gewählt), daneben steht, wie viele zu sehen
  sind, und „alle zeigen“ hebt den Filter auf. Innerhalb
  einer Farbe streng nach Datum, die früheste zuerst (01.10. vor 02.10., auch wenn
  heute schon der 04.10. ist); bei Lila erst „Frist vereinbaren!“, dann ohne Frist.
  Die Schwellen stehen als `DRINGLICHKEIT_ROT_TAGE` / `DRINGLICHKEIT_GELB_TAGE` in
  `arbeitsstaende_data.py`, die Farben als `DRINGLICHKEIT_FARBEN` in der Klasse `App`. Ein
  Klick auf einen Spaltenkopf sortiert danach (zweiter Klick: umgekehrt, dritter
  Klick: zurück zur Deadline-Sortierung) – nach Jahrgangsstufe z.B. über **Jgst.**.
  Eine LZK zählt dort nur in Bausteinen „In Bearbeitung“; kommt eine LZK aus
  OSKlar in einen Baustein, der noch „Ausstehend“ ist, wechselt er deshalb von
  selbst auf „In Bearbeitung“ (und bekommt, falls er noch keins hat, das
  Halbjahr der LZK).
  Die Zeilenfarbe gilt unabhängig von der Sortierung. Suchfeld filtert zusätzlich
  nach Namen **oder Lerntheken-Alias** (seit 2026-12-24, z. B. „p35“).
  **+ Hinzufügen** / **− Entfernen** für die ganze Person.
- Die Spalte **FB zuletzt** hat einen eigenen Farbcode (unabhängig von der
  Zeilenfarbe für Deadlines): 🟢 vor bis zu 7 Tagen da gewesen, 🟡 8-14
  Tage her, 🔴 länger her oder noch nie. Die zwei Schwellenwerte stehen als
  `FB_GRUEN_TAGE` / `FB_GELB_TAGE` ganz am Anfang der Klasse `App` in
  `arbeitsstaende_app.py`, falls dir andere Abstände lieber sind -- sag
  mir sonst einfach Bescheid, dann ändere ich es.
- **War heute im FB**: eine oder mehrere Personen in der Liste auswählen
  (mehrere geht mit Cmd-Klick bzw. Shift-Klick) und klicken -- trägt das
  heutige Datum ein.
- **FB-Besuch nachtragen…**: genauso, fragt aber nach einem Datum (z.B. für
  einen vergessenen Eintrag von letzter Woche).
- **Datum ohne Jahr** (seit 2026-12-24): In allen Datumsfeldern (LZK-Termine,
  Beginn/Ende, Sonstige Deadline, FB nachtragen) reicht „12.3.“ – die Anwendung
  nimmt das **nächstliegende** Datum: im Dezember ist das der März danach, im März
  ist „20.12.“ der Dezember davor. Neben der Sonstigen Deadline steht dann gleich,
  was daraus wurde („= 12.03.2027“). Ein falsches Datum im Baustein-Formular nennt
  das Feld („LZK-Datum 2: …“).
- **Baustein-Tabelle** (seit 2026-12-24): Die Spalten sind so schmal, wie Datum,
  Status und Halbjahr es brauchen (nach der Schrift gemessen – am Mac breiter als
  unter Windows); nur die **Bemerkung** wächst mit dem Fenster. Passt nicht alles
  hinein (am Mac mit drei LZK-Spalten), lässt sich die Tabelle über die Laufleiste
  darunter **seitwärts schieben** – vorher war die Bemerkung dann gar nicht zu
  erreichen. Ebenso die Talk-Tabelle. **Unter der Tabelle** steht außerdem die
  **ganze Bemerkung** des markierten Bausteins, mehrzeilig und ungekürzt, dazu die
  Bemerkungen zu seinen LZK („LZK 1: …“) – ohne Schieben. Reicht die Fensterhöhe
  nicht, wird zuerst die Tabelle kürzer; Knöpfe, Bemerkung und Statuszeile bleiben
  zu sehen. **Enter** öffnet den markierten Baustein,
  **Entf** (am Mac die Löschtaste) entfernt die markierten – mit Rückfrage.
- **Abbrechen fragt nach** (seit 2026-12-24): Im Baustein- und im Talk-Formular
  fragen *Abbrechen*, Esc und das Schließen-Kreuz „Änderungen verwerfen?“, sobald
  etwas geändert ist (Vorgabe „Nein“: das Formular bleibt offen). Ohne Änderung
  schließt es sofort.
- **Alle Fenster** gehen über dem Hauptfenster auf, nicht mehr irgendwo am
  Bildschirmrand.
- **Tasten** (seit 2026-12-24): **Strg+F** (Mac: Cmd+F) springt in die Suche,
  **Enter** in der Talk-Tabelle öffnet „Bewerten…“, **Strg+Z** (Cmd+Z) siehe
  *Rückgängig*. Alle Tasten stehen auch unter **Hilfe → Über Arbeitsstände…**.
- **Rückgängig** (seit 2026-12-24): *Person entfernen* und *Bausteine entfernen*
  lassen sich mit **Strg+Z** (Mac: Cmd+Z) oder **Bearbeiten → Rückgängig: …**
  zurücknehmen – die letzten 20 Schritte, solange die Anwendung offen ist. Die Person
  bzw. die Bausteine kommen an ihren alten Platz zurück, mit allem, was dazugehört;
  eine beim Entfernen vorgemerkte LZK-Löschung in OSKlar wird wieder gestrichen. In
  einem Eingabefeld gehört Strg+Z dem Feld. Nach dem Öffnen einer anderen Datei und
  nach einem Abruf aus OSKlar (auch beim Synchronisieren) geht es nicht mehr – der
  Abruf kann den Stand dahinter schon verändert haben.
- **Gleiche Namen** (seit 2026-12-24): Zwei Personen mit demselben Namen stehen beide
  in der Liste, zur Unterscheidung mit ihrem Alias („Kim Test (kite1)“). Vorher brach
  der Aufbau der Liste dann ab.
- **Hinweise beim Öffnen** (z. B. „Datei aus einer neueren Version“) stehen im
  Berichtsfenster – scrollbar, kopierbar, auch beim Start.
- **Hilfe → Über Arbeitsstände…** zeigt den **Stand** der Anwendung (z. B. „Stand
  24.12.2026“), Python/Tk, die Arbeitsdatei und die Tasten. Die **gebaute Mac-App**
  meldet in der Statuszeile und dort, wenn im Ordner darüber (Organisation) eine
  neuere Fassung liegt: dann bitte neu bauen.
- Rechts: Kopfdaten (Kursung, Jahrgangsstufe, HJ-Note). "Letzter Besuch FB"
  wird hier nur angezeigt -- eingetragen wird ausschließlich über die beiden
  Buttons links, damit es nicht zwei widersprüchliche Datenquellen gibt.
  Darunter die Bausteinliste dieser Person. **+ Baustein** legt eine neue Zeile an
  (Standard-Bausteine UND frei benannte individuelle Zeilen -- beides geht
  genau wie bisher in Excel). Doppelklick auf eine Zeile öffnet sie zum
  Bearbeiten; danach bleibt sie markiert. **− Baustein** entfernt alle
  markierten Zeilen auf einmal (eine Rückfrage mit der Liste).
- **Sonstige Deadline + Anlass** (im Kopfbereich rechts): eine Frist, die
  nichts mit einer LZK zu tun hat -- Referat abgeben, etwas mitbringen,
  etwas drucken. Der Anlass steht in der Liste links direkt neben dem
  Datum; kommt die Frist aus einer LZK, steht dort "LZK". Seit 2026-11-30
  zählt auch der **nächste eigene Talk** (Vortrag oder Mit-Vortrag, ab heute,
  noch nicht bewertet; Anlass „Talk: Thema“) – Zuhören nicht, ausgefallene
  Termine nicht. Angezeigt wird immer der früheste dieser Termine; ein bloßes
  „Frist vereinbaren!“ tritt hinter jeden echten Termin zurück. Die Spalte
  **Anlass** lässt sich wie jede andere über ihren Kopf sortieren.
- **Baustein-Formular**: Baustein, Status, Halbjahr, **Beginn und Ende der
  Bearbeitung**, Bemerkung, **Anzahl LZK**, dann so viele LZK-Blöcke (Datum, Ergebnis, Punkte, Bemerkung). Die Knöpfe **Übernehmen**/**Abbrechen** stehen fest unten und sind immer
  zu sehen; reicht der Bildschirm nicht, scrollt das Formular darüber. Das frühere
  Feld **Bausteinarbeit** gibt es nicht mehr (seit 2026-10-04): was dort stand,
  steht verlustfrei als eigene Zeile „Bausteinarbeit: …“ am Ende der Bemerkung.
- **Anzahl LZK** (seit 2026-10-31): 0 bis 4 je Baustein, Auswahl im Formular.
  Vorgabe ist, was in der Vorlage (*Standard-Bausteine bearbeiten…*) beim
  gleichnamigen Baustein steht, sonst 2; wer im Formular nichts anderes wählt,
  folgt der Vorlage (auch einer späteren Änderung dort). **Es verschwindet nie
  etwas:** eine ausgefüllte LZK bleibt immer sichtbar -- verkleinern lässt sich
  die Anzahl erst, wenn die LZK dahinter leer sind. Die Tabelle zeigt die Spalten
  LZK 3/4 nur, wenn ein Baustein der Person so viele hat; „–“ heißt: diese LZK hat
  der Baustein nicht. Die Fristen-Spalte zählt nur die LZK, die ein Baustein hat
  (ein Baustein mit einer LZK mahnt keine zweite an). Als geschrieben gilt eine
  LZK mit Ergebnis, Punkten oder einer Zeile „Note: …“ in ihrer Bemerkung.
  Excel kennt weiterhin nur LZK 1 und 2.
- **Automatisch „Abgeschlossen“** (seit 2026-10-31): sind alle LZK eines Bausteins
  (so viele, wie er hat) **bestanden** (✓ oder Flammen), wechselt sein Status von
  „Ausstehend“/„In Bearbeitung“ auf „Abgeschlossen“ -- im Formular sofort sichtbar
  (vor dem Übernehmen noch änderbar; nimmt man das Ergebnis zurück, kehrt der alte
  Status zurück), ebenso, wenn ein Ergebnis aus OSKlar hereinkommt (steht im Bericht).
  Ist eine LZK „nicht bestanden“, bleibt der Status; „Nicht bestanden“/„Sonstiges“
  setzt nur du. Verkleinerst du in der Vorlage die Anzahl, fragt die App, ob die
  Bausteine, die damit fertig sind, abgeschlossen werden sollen. Rückwirkend beim
  Laden ändert sich nichts.
- **Status per Rechtsklick** (seit 2026-11-09): Rechtsklick auf einen Baustein
  in der Tabelle (Mac: rechte Maustaste oder Ctrl-Klick) zeigt Namen, Beginn
  bzw. Dauer der Bearbeitung und alle Zustände – der jetzige ist angehakt; ein
  Klick setzt den neuen. Sind mehrere Zeilen markiert (Strg/Cmd-Klick) und
  klickst du auf eine davon, gilt die Wahl für alle. Es geschieht dasselbe wie
  im Formular: das Halbjahr folgt dem Status, Beginn und Ende ebenso (die
  Statuszeile unten sagt, was mitging). **Ein Fehlklick kostet nichts:** wählst
  du gleich wieder den vorigen Status, kehren auch Halbjahr, Beginn und Ende
  zurück. Bei Zeilen aus der App (Lerntheken, Talks) ändert sich nur der Status –
  ihr Halbjahr bleibt, denn daran findet der Abruf sie wieder (das gilt jetzt
  auch im Formular; vorher entstand dort beim nächsten Abruf eine zweite Zeile).
- **Beginn und Ende der Bearbeitung** (seit 2026-11-09): Wechselt ein Baustein
  auf „In Bearbeitung“, steht als Beginn der heutige Tag (ein früherer Beginn
  bleibt). Wechselt er auf „Abgeschlossen“ oder „Nicht bestanden“, steht dort
  das Ende. Das gilt für Rechtsklick, Formular und die automatischen Wechsel
  (LZK aus OSKlar zugeordnet, alle LZK bestanden). Wird ein abgeschlossener
  Baustein wieder geöffnet, fällt das Ende weg, der Beginn bleibt. Liegt der
  Baustein in einem früheren Halbjahr, bleibt der Tag leer – „heute“ wäre dort
  falsch. Im Formular siehst du beide Felder sofort und kannst sie ändern (auch
  nachtragen). Die HJ-Zusammenfassung zeigt daraus je Baustein Zeitraum und
  Dauer. Bausteine von vor dem 09.11.2026 haben (noch) keine Angaben. Beginn und
  Ende stehen nur in der Arbeitsdatei, nicht im Excel-Export.
- **Bemerkung zur LZK 1 / 2** (im Baustein-Formular): kurze Notiz zur
  jeweiligen Leistungszielkontrolle ("nur Teil 1", "Nachschreibtermin").
  Sie erscheint in der Baustein-Tabelle hinter dem jeweiligen Datum.
- **Bearbeiten → Standard-Bausteine bearbeiten…**: die Liste, die neu
  angelegte Schüler:innen automatisch bekommen (entspricht der alten
  "Vorlage_31" in Excel) -- mit der **Anzahl LZK** je Baustein (Spalte „LZK“,
  ändern über die Auswahl unten rechts für den markierten Baustein). Ein Name, der
  schon dasteht (Groß-/Kleinschreibung egal), kommt nicht doppelt hinein – er wird
  markiert. Esc schließt, mit Rückfrage, wenn etwas geändert ist.
- **Datei → Speichern**: schreibt direkt in dieselbe Datei zurück -- kein
  Download, kein Umbenennen nötig. **Speichern unter…** für eine Kopie oder
  den allerersten Speichervorgang.

## Verbindung zur Lerntheken-App (Menü „Lerntheken-App")

Jede Person hat im Kopfbereich ein Feld **Lerntheken-Alias** -- ihren
Benutzernamen in der Lerntheken-App (im Namen-Blatt Spalte C). Er ist die
Verbindung zwischen beiden Systemen und wird gepflegt, nicht jedes Mal neu
geraten: aus `Anton Berger` und `Anna Bergmann` würde beide Male `an.be`, und
Namen ändern sich.

- **Bearbeiten → Fehlende Lerntheken-Aliasse ergänzen…** füllt leere Felder mit
  dem Vorschlag „2 Buchstaben Vorname . 2 Buchstaben Nachname" (`an.be`;
  Umlaute werden umgeschrieben, `Jürgen Müller` → `ju.mu`). Schon gefüllte
  Felder bleiben. Wenn zwei Personen denselben Vorschlag ergäben, wird das
  **gemeldet und nicht vergeben** -- sonst hätten beide denselben Zugang.
- **Lerntheken-App → Einstellungen…**: Adresse der App und Admin-Benutzername.
  Das Passwort wird nicht gespeichert, sondern einmal pro Programmstart
  abgefragt (siehe „Passwort und Offline-Arbeiten"). Gespeichert wird das (mit der
  zuletzt geöffneten Datei) in `osk_einstellungen.json` -- beim Start als Skript
  neben der Anwendung, bei der **gebauten App** (`dist/Arbeitsstaende.app`) in der
  nächsten `osk_einstellungen.json` oberhalb der App (also die in `Organisation`,
  aus der gebaut wird; ein Neubau ersetzt sie nicht). Liegt die App woanders und
  findet keine, nimmt sie `~/Library/Application Support/OSK-Arbeitsstaende/`.
- **⟳ Synchronisieren** (Knopf unter der Personenliste, Menü *Lerntheken-App*,
  Strg+R): der Normalweg. Holt alles (wie *Ergebnisse abrufen…*, dazu die
  Mathe-Talks), fragt dann **jede neue LZK aus OSKlar einzeln** (siehe unten)
  und zeigt danach **ein** Fenster mit dem Rest, der deine Bestätigung braucht:
  ⬇ LZK im falschen Halbjahr, ⬆ hier geänderte LZK-Termine und Talk-Bewertungen.
  Jede Zeile lässt sich per Klick an- oder abwählen, ein Klick auf eine
  **Überschrift** wählt alle darin an bzw. ab (seit 2026-12-24; ☑ = alle
  angehakt, sonst ☐ mit Anzahl). Ginge beim Anhaken etwas verloren (eine Löschung,
  bei der hier noch ein Ergebnis oder eine Bemerkung steht), fragt die Anwendung
  vorher eigens – „Nein“ hakt nur die übrigen an. Was sich nicht von selbst
  klären lässt (beide Seiten verschieden geändert, kein passender Baustein),
  steht darunter zum Lesen. Die Einzelschritte liegen unter *Lerntheken-App →
  Einzelne Schritte*.
- **LZK aus OSKlar zuordnen – jede einzeln** (seit 2026-11-04): Jede LZK aus
  OSKlar – zu einer Lerntheke oder frei angelegt –, die noch zu keinem deiner
  Bausteine gehört, fragt das Synchronisieren in einem eigenen Fenster ab
  („LZK 3 von 12“): **ob**, **in welchen Baustein** und **an welche LZK**
  (1–4). Vorausgewählt ist ein Vorschlag – dein gleichnamiger Baustein
  („Baustein Kreise“ → „Kreise“; Groß/klein, „&“/„und“ egal) und seine
  passende LZK: derselbe Termin, sonst Basis → LZK 1 / Aufbau → LZK 2, sonst die
  erste freie. Ist LZK 1 schon geschrieben, ist der Vorschlag also LZK 2 (z. B.
  „Satz des Pythagoras teil 2“). Ohne Vorschlag ist nichts gewählt – erst
  wählen, dann **✓ Zuordnen** (oder Enter). „＋ Neuer Baustein“ fragt nach dem
  Namen. Jede LZK-Zeile sagt, was dort steht: *frei*, *derselbe Termin*,
  *geplant … – wird …* (noch nicht geschrieben, verlegt), *andere LZK* (ihr
  Stand wandert in die Bemerkung) oder *gehört schon zur OSKlar-LZK am …* (nicht
  wählbar). LZK 3/4 heißen „zusätzlich“ – der Baustein hat danach so viele.
  **Diesmal nicht** lässt die LZK für dieses Mal liegen (beim nächsten
  Synchronisieren wird wieder gefragt, der Bericht nennt die Zahl); **Nie
  zuordnen** fragt für diese Lerntheke bzw. dieses Thema nicht mehr
  (Lerntheken-LZK bleiben dann in der App-Zeile); **‹ Zurück** nimmt die letzte
  Antwort zurück; **Rest später** schließt. Die Wahl des Bausteins merkt sich
  die Datei: bei der nächsten Person mit derselben LZK ist sie der Vorschlag
  (ansehen/vergessen: *Einzelne Schritte → Gemerkte LZK-Zuordnungen…*).
  Zugeordnet ist zugeordnet: Termin und Ergebnis gleichen sich danach in beide
  Richtungen ab, die App-Zeile zeigt nur noch den Stationsstand; was dort an
  Note/Bemerkung zu dieser LZK stand, zieht in den Baustein mit um.
- **Halbjahr zählt**: Trägt ein Baustein schon eine LZK aus einem anderen
  Halbjahr, schlägt das Zuordnen einen neuen Baustein fürs Halbjahr der LZK vor.
  Ein anderer, **noch nicht geschriebener** Termin im selben Halbjahr gilt als
  dieselbe, verlegte LZK; eine schon geschriebene (Ergebnis, Punkte, Note) ist
  eine andere – ihr Ergebnis hängt nie an der neuen. Wählst du bewusst einen
  belegten Platz, wandert dessen alter Stand in die Bemerkung des Bausteins. Sind
  beide Seiten verschieden bewertet, gewinnt keine still: das Synchronisieren
  meldet „beide geändert“.
  Steht eine LZK schon im Baustein eines anderen Halbjahres und sind dort noch
  Spuren einer früheren LZK (Note), bietet die Vorschau an, sie in einen eigenen
  Baustein ihres Halbjahres **umzuziehen**.
- **Löschen** (seit 2026-12-09) – in beide Richtungen, aber nur, was du in der
  Vorschau anhakst:
  - **🗑 Online gelöscht – hier auch löschen**: ein Talk, der online nicht mehr da
    ist (Termin gelöscht, Person ausgetragen, ausgefallen), und eine LZK, die online
    gelöscht wurde (an einem eigenen Baustein oder in einer Lerntheken-Zeile). Bei
    der LZK wird der LZK-Platz geleert; der Baustein bleibt.
  - **⬆ … → online löschen**: eine LZK, deren Termin du hier geleert hast, und die
    LZK eines Bausteins, den du hier entfernt hast (das Entfernen sagt dazu, dass
    sie mit OSKlar verknüpft ist). Online gelöscht ist nicht zurückholbar.
  - **Vorausgewählt** ist eine Zeile nur, wenn dabei nichts verloren geht. Steht
    hier noch etwas, das es nur hier gibt (Ergebnis, Punkte/Note, Bemerkung,
    Talk-Bewertung), oder ist die LZK online schon bewertet, sagt die Zeile das
    und ist nicht angehakt. Nicht Angehaktes fragt das nächste Synchronisieren
    wieder.
  - Hat sich online inzwischen etwas geändert (verschoben, bewertet), wird nichts
    gelöscht: Es steht als Hinweis da, die LZK eines entfernten Bausteins wird
    dann wieder normal zugeordnet.
  - **Lerntheken-Zeilen** merken sich dafür den zuletzt online gesehenen Termin.
    Ein hier geänderter oder geleerter Termin wird beim Abruf nicht mehr vom
    Online-Stand überschrieben, und eine online gelöschte Lerntheken-LZK legt das
    automatische Senden nicht mehr neu an (bis 2026-12-09 tat es das). Das wirkt
    ab dem ersten Abruf mit dieser Version.
- **Einzelne Schritte → Ergebnisse abrufen…**: holt Talks, Fachbüro, Flammen,
  Stationen und LZK in die Bausteinlisten -- je Halbjahr eine Zeile pro
  bearbeiteter Lerntheke und eine für Talks/Fachbüro. Freie Mathe-LZK, die mit
  einem eigenen Baustein verknüpft sind, bringt er auf den Stand von online
  (verschoben, bewertet) -- aber nur, was du hier seitdem nicht geändert hast
  (siehe „LZK-Termine zurück in die Lerntheken-App"). Arbeitest du gerade mit
  einer Excel-Mappe, entsteht zusätzlich das Rohdaten-Blatt **„App-Daten"**.
  Danach noch speichern.
- **Beim Fachbüro zählt die Anwesenheit**, nicht die Zusage: für vergangene
  Termine steht in der Zeile, wie oft jemand **da** war, wie oft **gefehlt**
  hat und wie viele Termine noch **offen** sind -- offen heißt: der Termin ist
  vorbei, aber in der App ist noch nicht eingetragen, wer da war. Termine, die
  noch bevorstehen, tauchen gar nicht auf.
- **Lerntheken-App → Aliasse exportieren…**: Textdatei `alias,passwort` zum
  Einfügen im Bulk-Dialog der Weboberfläche.

Ein Admin-Konto sieht immer **genau sein Tandem**, und neue Konten
entstehen dort. Für ein anderes Tandem in den Einstellungen das passende
Admin-Konto eintragen.

Alle neu angelegten Konten bekommen dasselbe Start-Passwort. Wähle eins, das
nur dafür gilt, und lass es die Schüler:innen beim ersten Login ändern.

Blätter, deren Name mit `App-` beginnt, werden beim Speichern nicht angetastet.

## Speicherformat: einmal Excel, danach Arbeitsdatei

Gearbeitet wird in einer **Arbeitsdatei mit der Endung `.json`**. Die ist
verlustfrei (sie kennt alle Felder der App), lässt sich später erweitern und
ist trotzdem im Klartext lesbar -- du kannst sie zur Not in jedem Texteditor
öffnen und korrigieren. Der Ablauf:

1. **Einmalig:** *Datei → Aus Excel importieren…*, deine bisherige
   `.xlsm`/`.xlsx` auswählen. Danach fragt die App, wo die Arbeitsdatei
   liegen soll (Vorschlag: gleicher Ordner, gleicher Name, Endung `.json`).
   Die **Excel-Datei selbst wird dabei nie verändert**.
2. **Ab dann:** Anwendung starten -- die Arbeitsdatei ist sofort wieder da.
   Kein Importieren, kein Auswählen, kein Neuaufbau.
3. **Wenn du Excel brauchst** (ausdrucken, weitergeben, in Excel
   nachschauen): *Datei → Als Excel exportieren…* schreibt den aktuellen
   Stand als `.xlsx` heraus -- mit Namen-Blatt und Personenblättern wie
   gewohnt. Die Arbeitsdatei bleibt davon unberührt; gearbeitet wird
   weiterhin in der `.json`.

So sieht ein Eintrag in der Arbeitsdatei aus:

```json
{
  "vorname": "Anton",
  "nachname": "Berger",
  "lerntheken_alias": "an.be",
  "jahrgangsstufe": 9,
  "sonstige_deadline": "2026-09-20",
  "sonstige_deadline_anlass": "Referat drucken",
  "fb_besuche": ["2026-08-25", "2026-09-01"],
  "bausteine": [
    {
      "name": "Kreise und Zylinder",
      "status": "In Bearbeitung",
      "halbjahr": "2627_1",
      "lzk_1": { "datum": "2026-11-05", "bemerkung": "nur Teil 1" }
    }
  ]
}
```

Leere Felder stehen gar nicht erst drin. Kommen später neue Angaben dazu,
lassen sich ältere Dateien weiterhin öffnen -- Unbekanntes wird beim Laden
gemeldet statt zu stören.

## LZK-Termine zurück in die Lerntheken-App

Termine, die du hier einträgst oder änderst, gehen an OSKlar -- damit die
Schüler:innen denselben Termin sehen wie du und die Lernbegleitungen im
Kalender, wer wann eine LZK schreibt.

- **Zeilen aus der App** (Lerntheken-Zeilen): **nur das Datum** geht an die
  Lerntheken-LZK. Status und Flammen werden gar nicht mitgeschickt -- eine
  Bewertung, die jemand online eingetragen hat, bleibt also stehen, auch wenn
  die Liste hier noch den älteren Stand kennt (seit 2026-12-24; vorher konnte
  das Senden sie auf den alten Stand zurücksetzen).
- **Eigene Bausteine** (z.B. "Kreise", "Terme 1"): der Termin wird in OSKlar
  als **freie Mathe-LZK** angelegt -- Titel = Name des Bausteins, LZK 1 =
  Basis, LZK 2 = Aufbau, LZK 3/4 ohne Typ (sie bleiben über die Verknüpfung,
  die das Anlegen setzt, bei ihrem Platz). Angelegt wird, was ansteht (ab heute) oder hier schon
  ein Ergebnis hat; vergangene Termine ohne Ergebnis nicht, sonst stünden
  lauter alte LZK "zu bewerten" im Kalender. Ebenso wenig, wenn online zu
  diesem Baustein eine Anfrage offen ist oder am selben Tag schon eine
  Mathe-LZK steht (etwa die Lerntheken-LZK) -- dann würde sie doppelt stehen.
- Danach **merkt sich der Baustein, welche LZK online dazugehört** (steht in
  der Arbeitsdatei -- also speichern). Verschiebst du den Termin hier oder
  trägst ein Ergebnis ein, zieht das Senden die LZK online nach. Wurde sie
  **online** verschoben oder bewertet, wird das nie mit dem alten Stand
  überschrieben: *Synchronisieren* übernimmt es in den Baustein, sofern du
  die LZK hier seitdem nicht geändert hast. Haben sich beide Seiten
  verschieden geändert, entscheidest du über *Einzelne Schritte → Freie
  Mathe-LZK zuordnen…*. Eine online zurückgenommene Bewertung löscht hier
  nichts -- das wird nur gemeldet. Nimmst du dagegen **hier** eine Bewertung
  zurück (z. B. fürs Nachschreiben), steht die LZK online wieder auf
  „ausstehend“ (seit 2026-11-04).
- **Automatisch**: sobald du in einem Baustein eine LZK änderst (Datum oder
  Ergebnis, auch ein zurückgenommenes), geht es kurz darauf an die App.
  Rückmeldung nur in der Statuszeile, nie als Fenster; klappt es nicht, bleibt
  die Änderung hier stehen und geht beim nächsten Versuch mit. Was nicht
  automatisch gehen kann (online inzwischen geändert, beide Seiten geändert,
  offene Anfrage …), nennt die Statuszeile mit Anzahl -- *⟳ Synchronisieren*
  zeigt den Grund und holt Änderungen von online. Sind es mehr als fünf
  Änderungen auf einmal, zeigt die Anwendung vorher die Liste. Abschaltbar unter
  *Lerntheken-App → LZK-Änderungen automatisch senden*.
- **Von Hand**: *Synchronisieren* (oder *Einzelne Schritte → LZK-Termine zum
  Server schicken…*) zeigt
  vorher eine Liste mit **Person, Lerntheke/Baustein, LZK, altem und neuem
  Stand** und schickt erst nach Bestätigung. Was nicht gesendet wird, steht
  mit Grund dabei.
- **Was nicht passiert**: **gelöscht** wird online nie etwas -- steht bei dir
  kein Datum (mehr), auf dem Server aber schon, wird das nur gemeldet. Ein
  leeres Ergebnis ("nicht bewertet") überschreibt kein Ergebnis online. Die
  LZK-Note und die Bemerkungen bleiben immer nur hier.

Außer diesem Senden schreiben nur die Menüpunkte, die das ausdrücklich tun
(*Kursungen abgleichen…*, *LZK-Ergebnisse abgleichen…*, *Freie Mathe-LZK
zuordnen…* -- jeweils in der Richtung, die du wählst -- und *Aliasse auf dem
Server umbenennen…*). Beim Kursungs-Abgleich löscht ein leeres Feld nie eine
eingetragene Kursung: steht online nichts, bleibt E/G hier stehen (und
umgekehrt). Alles andere -- Abrufen der Ergebnisse, Aliasse,
Halbjahresübersicht -- liest nur.

## Notenspiegel für LZK (Punkte → Prozent → Note)

Im Baustein-Formular steht unter jedem **LZK-Ergebnis** die Zeile
**„Punkte (erreicht von max.)“**. Trägst du z. B. `18,5` von `22` ein, steht daneben
sofort `= 84,1 % → Note 1-`. Die Note ist **kein Eingabefeld**: Sie wird beim Übernehmen
aus den Punkten gesetzt und folgt ihnen. Freie Notizen („best“, „Nachschreiben“) gehören
in die **Bemerkung zur LZK**. Die Tabelle zeigt Ergebnis, Note und Prozent, das
Ergebnis vorn (seit 2026-12-24 – bei schmaler Spalte war es sonst zuerst abgeschnitten):
`🔥🔥 1- (84,1 %)`.

**Flammen-Vorschlag** (seit 2026-12-24): Aus den Punkten schlägt das Formular das
Ergebnis vor – ab **50 %** eine Flamme, ab **75 %** zwei, ab **90 %** drei; darunter nach
dem Notenspiegel: bis zur **4-** „bestanden (ohne Flammen)“, ab der 5+ „nicht bestanden“.
Die Grenzen werden wie die Notengrenzen gerundet (Standard: auf halbe Punkte); im
Standard-Spiegel ist eine Flamme damit genau die 4+, zwei die 2, drei die 1. Es bleibt
ein **Vorschlag**: Er füllt nur ein leeres Ergebnis und folgt den Punkten, solange das
Ergebnis von ihm stammt. Eine eigene Wahl oder ein schon eingetragenes Ergebnis
überschreibt er nie – dann steht er daneben („· Vorschlag: 🔥🔥🔥 bestanden“). Beim
Öffnen ändert er nichts, bei Zeilen aus der App steht er nur daneben. Sind damit alle
LZK bestanden, wechselt der Status wie gewohnt auf „Abgeschlossen“ – sichtbar im
Formular, vor dem Übernehmen noch änderbar.

Was früher von Hand im Notenfeld stand, ist nicht verloren: Es steht beim Öffnen der
Datei als eigene Zeile **„Note: …“** in der Bemerkung zur jeweiligen LZK (z. B.
„Note: 29/34 = 1-“). Eine Note, die genau zu eingetragenen Punkten passt, bleibt die Note.
Beim Import aus Excel gilt dasselbe, denn Excel kennt keine Punkte.

**Nur intern:** Punkte, Prozent und Note werden **nie hochgeladen**. Zum Server gehen
weiterhin nur Termin und Ergebnis (Flammen). Die Punkte selbst setzen keine Flammen –
nur der Vorschlag oben füllt ein leeres Ergebnis, sichtbar im Formular.

**Einstellungen → Notenspiegel für LZK…** legt die Prozent-Untergrenze je Note fest.
Voreingestellt ist die Tabelle „Notenverteilung bei 40 %“ (1+ ab 95 %, 4- ab 40 %,
5+ ab 33 1/3 %, 6 ab 0 %). Die Punktgrenzen werden wie in der Excel-Tabelle auf halbe
Punkte gerundet (85 % von 22 = 18,7 → 18,5), und die Note richtet sich nach dieser
Punktgrenze. Wahlweise rundest du auf ganze Punkte oder gar nicht (dann genau nach
Prozent). Die Vorschau zeigt die Punktgrenzen für eine Beispiel-Gesamtpunktzahl. Der
Notenspiegel gilt für die Arbeitsdatei und wird mit ihr gespeichert. Änderst du ihn,
werden alle Noten aus ihren Punkten neu berechnet.

## Halbjahres-Zusammenfassung

Der Knopf **„Zusammenfassung…“** oben rechts bei einer Person zeigt alles aus einem
Halbjahr (voreingestellt: das laufende): bearbeitete Bausteine mit Status,
**Zeitraum und Dauer der Bearbeitung** („Abgeschlossen, bearbeitet 03.10.2026 –
31.10.2026 (28 Tage ≈ 4 Wochen)“, „In Bearbeitung seit 01.11.2026 (bisher 8
Tage)“) und Kommentaren, die LZK mit Note, Ergebnis und Bemerkung, die Zahl der
Fachbüro-Besuche (mit Daten) und die Mathe-Talks. Oben lässt sich das Halbjahr
wechseln und die **HJ-Note** für genau dieses Halbjahr eintragen. Sie wird
übernommen, sobald man das Halbjahr wechselt oder das Fenster schließt. „Text
kopieren“ legt die Zusammenfassung in die Zwischenablage.

**Alle auf einmal als Word** (seit 2026-12-24): **Datei → Halbjahr-Zusammenfassungen als
Word…** fragt nach dem Halbjahr und schreibt die Zusammenfassungen **aller** Personen in
eine `.docx` – eine Seite je Person, nach Nachnamen sortiert, mit demselben Text wie im
Fenster und „Stand: …“ darunter. Die Namen sind „Überschrift 1“: im Navigationsbereich
von Word springst du direkt zu jeder Person. Dafür braucht es kein Zusatzpaket. Ist die
Datei gerade in Word geöffnet, sagt die Meldung das (dort schließen, noch einmal).

**Halbjahr folgt dem Status** (seit 2026-10-04): Stellst du im Baustein-Formular
den Status auf „In Bearbeitung“ oder „Abgeschlossen“, springt das Feld Halbjahr
sofort auf das laufende Halbjahr – sichtbar, du kannst es vor dem Übernehmen noch
ändern. Ein selbst eingetragenes Halbjahr wird nie überschrieben; stellst du den
Status zurück, kehrt der alte Wert zurück. Beginn und Ende der Bearbeitung folgen
dem Status genauso (seit 2026-11-09).

Die HJ-Note wird jetzt pro Halbjahr gespeichert. Das Feld „HJ-Note (lfd. HJ)“ im
Personenkopf ist die Note des laufenden Halbjahres. Eine Note aus einer älteren
Datei (vor den Noten je Halbjahr) oder aus Excel zählt fürs laufende Halbjahr.

## Mathe-Talks

Unter den Bausteinen jeder Person steht die Liste ihrer **Mathe-Talks**, je Halbjahr
zusammengefasst (gehalten, mit vorgetragen, zugehört, Flammen, noch unbewertet). Das
laufende Halbjahr ist aufgeklappt.

- **Abrufen:** beim Synchronisieren (einzeln: „Einzelne Schritte → Mathe-Talks
  abrufen"). Neue Talks kommen dazu; Datum, Uhrzeit, Rolle und wer dabei ist, kommen
  immer vom Server.
- **Bewerten:** Doppelklick auf einen Talk oder „Bewerten…": ok / nicht ok, Flammen
  (Zuhören bis 2, Vortrag bis 4), Emoji, eine Bemerkung (bleibt nur hier). Beim
  gehaltenen Talk lässt sich auch das Thema schärfen. Eine Flamme setzt „✓ ok“ (hat
  stattgefunden) gleich mit – wie in der App; „noch nicht bewertet“ und „✗ nicht ok“
  tragen keine Flammen.
- **Hochladen:** beim Synchronisieren (einzeln: „Einzelne Schritte →
  Mathe-Talk-Bewertungen hochladen…"), jeweils mit Vorschau. Gelb markierte Talks
  warten noch darauf.

Hochgeladen wird nur, was hier seit dem letzten Abruf geändert wurde, und nie
„noch nicht bewertet" oder ein leeres Thema. Beim Abruf gilt umgekehrt: Was hier
geändert und noch nicht hochgeladen ist, bleibt stehen. Haben sich beide Seiten
verschieden geändert, bleibt der Stand hier und der Bericht nennt den Talk. Ein
Talk, der online verschwunden ist, wird grau markiert; löschen lässt er sich
beim Synchronisieren (Gruppe „🗑 Online gelöscht“).

**Andere Formate** (seit 2026-12-03): Hat die Lernbegleitung online statt „Talk“ ein
anderes Format angelegt (z.B. „Checkout“), steht es hier mit seiner Bezeichnung
(„Checkout: Thema“) und wird genauso bewertet und hochgeladen. Zählt es nicht für
die Talk-Übersicht des Fachs, ist es mit „(zählt nicht)“ markiert: Es steht nicht in
den Talk-Zahlen und erscheint in der HJ-Zusammenfassung in einem eigenen Abschnitt
„Weitere Formate“. Als **nächste Deadline** zählt ein eigener Vortrag dort trotzdem
(Anlass „Checkout: Thema“).

Die Talks stehen nur in der Arbeitsdatei (.json), nicht im Excel-Export.

## Passwort und Offline-Arbeiten

- Das Passwort wird **einmal pro Programmstart** abgefragt, beim ersten
  Zugriff auf die App. Danach läuft alles über dieselbe Sitzung. Gespeichert
  wird es nirgends -- beim nächsten Start fragt die Anwendung erneut.
- **Ohne Verbindung arbeiten**: *Lerntheken-App → Offline arbeiten (nichts
  senden)*. In diesem Modus nimmt die Anwendung garantiert keine Verbindung
  auf; Personen, Bausteine, Termine, FB-Besuche — alles lässt sich normal
  bearbeiten und speichern. Schaltest du später wieder online, holt ein
  *Synchronisieren* alles Liegengebliebene auf einmal nach.
- Ist der Server nicht erreichbar, sagt die Anwendung das **einmal** und
  arbeitet dann still weiter -- es geht nichts verloren, und du wirst nicht
  bei jeder Eingabe erneut gefragt. Die Meldung sagt dabei, woran es liegt:
  keine Verbindung, Server antwortet nicht, oder (HTTP 503) „von außerhalb
  des Schulnetzes gesperrt“ -- dann im Schul-WLAN bzw. über das VPN noch
  einmal versuchen.
- **Abgelaufene Anmeldung** (die Sitzung hält 7 Tage, ein Server-Neustart
  beendet sie auch): Die Anwendung sagt das deutlich, statt „HTTP 401“, und
  fragt beim nächsten Schritt das Passwort neu ab.
- Was nicht geklappt hat, steht immer im Berichtsfenster; gibt es Fehler,
  erscheint zusätzlich eine Meldung mit den ersten davon -- so geht kein
  Fehler im langen Bericht unter.

## Automatische Sicherung

- **In Excel-Dateien schreibt die Anwendung nie von selbst.** Gespeichert
  wird ausschließlich in die `.json`-Arbeitsdatei; eine `.xlsx` entsteht nur,
  wenn du sie über *Als Excel exportieren…* anforderst. Auch "Speichern" und
  "Speichern unter…" legen immer eine `.json` an -- gibst du dort eine andere
  Endung ein, wird sie ersetzt.
- Brichst du beim Import die Frage nach der Arbeitsdatei ab, wird nichts
  vorgemerkt; "Speichern" fragt dann beim nächsten Mal erneut danach und
  schlägt den Ordner der importierten Datei vor.
- Ab dann läuft eine **automatische Sicherung alle 5 Minuten** im
  Hintergrund, sobald es etwas Ungespeichertes gibt -- lautlos, ohne
  Rückfrage. Die Statuszeile unten zeigt jeweils Uhrzeit und Zieldatei; falls
  es einmal nicht klappt, steht dort eine Warnung.
- **Datei → Speichern** und **Speichern unter…** funktionieren wie gewohnt
  daneben, für's Speichern zwischendurch von Hand.
- **Tägliche Sicherung** (seit 2026-12-24): Vor dem ersten Speichern eines Tages
  (von Hand oder automatisch) kommt der bisherige Stand der Arbeitsdatei in den
  Ordner **„Sicherungen“** daneben, als `<Name>_JJJJ-MM-TT.json` – also der Stand vom
  Ende des letzten Arbeitstags. Die **neuesten 30** bleiben, ältere werden gelöscht
  (nur Dateien genau dieses Musters; anderes im Ordner bleibt). Zurückholen: die
  Sicherung über *Datei → Öffnen…* laden und mit *Speichern unter…* als Arbeitsdatei
  sichern. Klappt die Sicherung einmal nicht, wird trotzdem gespeichert, und die
  Statuszeile sagt es.
- **Beim Beenden** (seit 2026-12-24): Wartet noch ein automatischer LZK-Versand (er
  startet gut eine Sekunde nach der Änderung), fragt die Anwendung: jetzt senden, nicht
  senden (geht beim nächsten Senden bzw. Synchronisieren mit) oder weiterarbeiten.
- **Sicher gespeichert** (seit 2026-12-24): Die Anwendung schreibt erst eine
  Zwischendatei (`.~Name….tmp`) im selben Ordner und ersetzt die Arbeitsdatei
  erst, wenn alles geschrieben ist. Bricht unterwegs etwas ab (Absturz, voller
  Datenträger, Fehler beim Umwandeln), bleibt die alte Datei vollständig --
  vorher konnte sie dann leer oder halb dastehen. Hält OneDrive die Datei
  gerade fest, versucht die Anwendung es ein paar Mal und schreibt dann direkt.
  Ebenso die Einstellungsdatei.
- **Öffnen** ersetzt die offene Liste erst, wenn die neue Datei vollständig
  gelesen ist. Klappt das nicht (kaputte oder fremde Datei), bleibt die offene
  Liste unverändert -- und eine JSON-Datei, die keine Arbeitsdatei ist, wird
  abgelehnt, statt als leere Liste zu öffnen.

## Was beim Import aus deiner bisherigen Excel-Datei übernommen wird

Alle Personen, alle Bausteinzeilen (auch deine individuellen Zusatzzeilen),
Status, Noten, Termine und die komplette FB-Besuchshistorie aus dem
Anwesenheits-Raster im Namen-Blatt werden eingelesen. Die Besuchshistorie
ist jetzt direkt in der App nutzbar (siehe "War heute im FB" oben) und wird
beim Speichern als das gleiche Datums-Raster zurückgeschrieben -- neue
Besuchstage werden dabei automatisch zu neuen Spalten.

## Was sich ändert

- Gearbeitet wird in der `.json`-Arbeitsdatei; der **Excel-Export enthält
  keine Makros** -- die Buttons/VBA aus der alten Datei sind dort also nicht
  mehr dabei, weil du ab jetzt über diese Anwendung statt über
  Excel-Buttons arbeitest. Deine ursprüngliche `.xlsm`-Datei bleibt beim
  Import unangetastet.
- "Aktueller Baustein" und "Nächste Deadline" im Namen-Blatt werden beim
  Speichern automatisch neu berechnet (gleiche Logik wie bisher: nächster
  anstehender LZK-Termin, sonst "Frist vereinbaren!", wenn ein Baustein
  "In Bearbeitung" ist, aber kein Termin steht).

## Getestet

Für Änderungen am Code: Bei **jeder** Änderung `APP_STAND` in `app_hilfen.py`
hochsetzen (Datum, am selben Tag mit Buchstaben dahinter: `2026-12-24b`) – daran
erkennt die gebaute Mac-App, dass sie neu gebaut werden sollte.

Die komplette Lade-/Speicherlogik läuft unter `python3 test_arbeitsstaende_data.py`
gegen automatisierte Tests (Laden, Hinzufügen, Entfernen, individuelle
Bausteine, Rundtrip-Erhalt aller Daten). Diese Datei kannst du jederzeit
erneut laufen lassen, auch nach eigenen Änderungen am Code.
