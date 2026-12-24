"""Grundlagen der Datenschicht: Konstanten, Datum und Halbjahr, kleine Helfer, die alle anderen Module brauchen."""

import os
import tempfile
import time
import unicodedata
from datetime import date, datetime
from typing import Optional


# Wie oft das Ersetzen der Datei versucht wird, wenn sie gerade gesperrt ist (OneDrive
# gleicht unter Windows ab), und wie lange dazwischen gewartet wird.
ERSETZEN_VERSUCHE = 5
ERSETZEN_PAUSE_S = 0.2


def text_sicher_schreiben(pfad: str, text: str):
    """Eine Textdatei so schreiben, dass sie nie leer oder halb dasteht.

    Bis 2026-12-24 oeffnete das Speichern die Arbeitsdatei direkt zum Schreiben - das
    leert sie sofort. Ging danach etwas schief (Fehler beim Umwandeln, Absturz, Strom weg),
    blieb eine leere oder halbe Datei zurueck, und OneDrive glich sie ab. Jetzt: der fertige
    Text kommt erst in eine Datei daneben und ersetzt die alte dann in einem Zug.
    Laesst sich die alte gerade nicht ersetzen (unter Windows haelt OneDrive sie manchmal
    kurz fest), wird nach ein paar Versuchen direkt geschrieben - der Text steht da ja schon
    fertig, an einem Umwandlungsfehler kann es dann nicht mehr scheitern."""
    pfad = os.path.abspath(pfad)
    ordner = os.path.dirname(pfad)
    fd, tmp = tempfile.mkstemp(prefix=".~" + os.path.basename(pfad) + ".", suffix=".tmp", dir=ordner)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(text)
            f.flush()
            os.fsync(f.fileno())
        # mkstemp legt die Datei nur fuer den Besitzer lesbar an - die Rechte der alten behalten.
        try:
            if os.path.exists(pfad):
                os.chmod(tmp, os.stat(pfad).st_mode & 0o7777)
            else:
                maske = os.umask(0)
                os.umask(maske)
                os.chmod(tmp, 0o666 & ~maske)
        except OSError:
            pass
        for versuch in range(ERSETZEN_VERSUCHE):
            try:
                os.replace(tmp, pfad)
                return
            except PermissionError:
                if versuch + 1 < ERSETZEN_VERSUCHE:
                    time.sleep(ERSETZEN_PAUSE_S)
        with open(pfad, "w", encoding="utf-8") as f:
            f.write(text)
    finally:
        if os.path.exists(tmp):
            try:
                os.unlink(tmp)
            except OSError:
                pass


STATUS_OPTIONEN = ["Ausstehend", "In Bearbeitung", "Abgeschlossen", "Nicht bestanden", "Sonstiges"]


KURSUNG_OPTIONEN = ["", "E", "G"]


BAUSTEIN_SPALTEN = [
    "name", "status", "bausteinarbeit",
    "lzk_datum_1", "lzk_note_1", "lzk_datum_2", "lzk_note_2",
    "halbjahr", "bemerkung", "lzk_bem_1", "lzk_bem_2",
]


# Wie viele LZK ein Baustein hat, ist seit 2026-10-31 waehlbar (Nutzerwunsch): 0 bis
# LZK_MAX, Vorgabe je Baustein-Name in der Vorlage, sonst zwei. Die Daten haben immer
# LZK_MAX Plaetze; die Anzahl bestimmt nur, wie viele Formular und Tabelle zeigen -
# ein ausgefuellter Platz zaehlt immer mit (siehe lzk_anzahl), damit nie etwas
# unsichtbar wird. Excel kennt weiterhin nur LZK 1 und 2.
LZK_MAX = 4


LZK_NUMMERN = tuple(range(1, LZK_MAX + 1))


LZK_ANZAHL_STANDARD = 2


LZK_ANZAHL_OPTIONEN = tuple(range(0, LZK_MAX + 1))


# Was zu einem LZK-Platz gehoert (Felder lzk_<feld>_<nr> im Baustein).
LZK_PLATZ_FELDER = ("datum", "note", "bem", "ergebnis", "online", "punkte", "max")


STATUS_FARBEN = {
    "Abgeschlossen": "C6EFCE",
    "In Bearbeitung": "FFEB9C",
    "Nicht bestanden": "FFC7CE",
    "Ausstehend": "F2F2F2",
    "Sonstiges": "D9D2E9",
}


def _to_date(value):
    """Excel/openpyxl liefert Daten manchmal als datetime, manchmal als Text."""
    if value is None or value == "":
        return None
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    if isinstance(value, str):
        for fmt in ("%Y-%m-%d", "%d.%m.%Y", "%m/%d/%y", "%m/%d/%Y"):
            try:
                return datetime.strptime(value.strip(), fmt).date()
            except ValueError:
                continue
    return None


# Halbjahre werden genauso gebildet wie in der Lerntheken-App (server.js,
# halbjahrForDate): Schuljahr laeuft ab August, Format "<StartJJ><EndJJ>_<1|2>".
# Der Januar zaehlt noch zum ERSTEN Halbjahr des im August gestarteten Jahres.
def halbjahr_fuer_datum(d: Optional[date] = None) -> str:
    d = d or date.today()
    m, y = d.month, d.year
    if m >= 8:
        start, sem = y, 1
    elif m == 1:
        start, sem = y - 1, 1
    else:
        start, sem = y - 1, 2
    return f"{str(start)[-2:]}{str(start + 1)[-2:]}_{sem}"


def halbjahr_optionen(zusaetzlich=(), jahre_zurueck: int = 3, jahre_vor: int = 1):
    """Auswahlliste fuer das Halbjahr-Feld, neueste zuerst.

    `zusaetzlich` nimmt Werte auf, die schon in der Datei stehen -- sonst waere
    ein alter oder von Hand gesetzter Wert im Dropdown nicht enthalten und beim
    Bearbeiten still verloren.
    """
    heute = date.today()
    startjahr = heute.year if heute.month >= 8 else heute.year - 1
    optionen = []
    for jahr in range(startjahr - jahre_zurueck, startjahr + jahre_vor + 1):
        for sem in (1, 2):
            optionen.append(f"{str(jahr)[-2:]}{str(jahr + 1)[-2:]}_{sem}")
    for wert in zusaetzlich:
        wert = (wert or "").strip()
        if wert and wert not in optionen:
            optionen.append(wert)
    return sorted(set(optionen), reverse=True)


# Erste Zeile der Bemerkung bei Zeilen, die aus der Lerntheken-App stammen.
# Nur solche Zeilen werden bei einem erneuten Abruf angefasst -- von Hand
# gepflegte Bausteine bleiben dadurch garantiert unberuehrt, selbst wenn sie
# zufaellig genauso heissen.
LT_MARKER = "[Lerntheken-App]"


# Name der Talk-Zeile; das Halbjahr wird angehaengt (z.B. "Mathe-Talks 2627_1").
LT_TALK_NAME = "Mathe-Talks"


def _ist_app_zeile(baustein) -> bool:
    return (baustein.bemerkung or "").lstrip().startswith(LT_MARKER)


def _fmt_kurz(datum) -> str:
    d = _to_date(datum)
    return d.strftime("%d.%m.%Y") if d else ""


# Ergebnis einer LZK in EINEM Feld:
#   ""                 hier (noch) nicht bewertet - wird nie zum Server geschickt
#   "nicht_bestanden"
#   "0".."3"           bestanden, mit so vielen Flammen ("0" nur fuer Altbestand)
# Auf dem Server heisst das status + pokale; Flammen bedeuten dort bestanden.
LZK_ERGEBNIS_WERTE = ["", "nicht_bestanden", "0", "1", "2", "3"]


LZK_ERGEBNIS_TEXT = {
    "": "– (nicht bewertet)",
    "nicht_bestanden": "✗ nicht bestanden",
    "0": "✓ bestanden (ohne Flammen)",
    "1": "🔥 bestanden",
    "2": "🔥🔥 bestanden",
    "3": "🔥🔥🔥 bestanden",
}


LZK_ERGEBNIS_SYMBOL = {"nicht_bestanden": "✗", "0": "✓", "1": "🔥", "2": "🔥🔥", "3": "🔥🔥🔥"}


def lzk_ergebnis_von_server(eintrag) -> str:
    """Server-Eintrag (status, pokale) -> Ergebnis-Wert. 'ausstehend' ist ""."""
    if not eintrag:
        return ""
    status = eintrag.get("status") or "ausstehend"
    if status == "nicht_bestanden":
        return "nicht_bestanden"
    if status == "bestanden":
        try:
            pk = int(eintrag.get("pokale") or 0)
        except (TypeError, ValueError):
            pk = 0
        return str(min(3, max(0, pk)))
    return ""


def lzk_ergebnis_zum_server(wert):
    """Ergebnis-Wert -> (status, pokale). None fuer "": nicht bewertet wird nie
    geschickt, sonst wuerde eine online eingetragene Bewertung geloescht."""
    if wert == "nicht_bestanden":
        return ("nicht_bestanden", 0)
    if wert in ("0", "1", "2", "3"):
        return ("bestanden", int(wert))
    return None


# LZK 1 in der Bausteinzeile ist die Basis-, LZK 2 die Aufbau-LZK -- genau so
# baut lt_lerntheke_zeilen() die Zeilen aus den Serverdaten auf.
LZK_TYP_JE_NUMMER = {1: "Basis", 2: "Aufbau"}


# Freie LZK (ohne Lerntheke) kennt das Tool nur fuer Mathe - wie alles andere hier.
FREIE_LZK_FACH = "mathe"


def _titel_norm(text) -> str:
    """Fuer den Titelvergleich: Gross/klein und Leerzeichen egal."""
    return " ".join(str(text or "").lower().split())


def _lzk_online_titel(eintrag, titel_je_key=None) -> str:
    """Wie eine LZK online heisst: Lerntheke oder Thema."""
    if eintrag.get("lerntheke"):
        return (titel_je_key or {}).get(eintrag["lerntheke"]) or eintrag["lerntheke"]
    return (eintrag.get("thema") or "").strip() or "ohne Titel"


# ----------------------------------------------------------------------
# Online-LZK einem Baustein zuordnen (2026-10-04)
# ----------------------------------------------------------------------
# Jede LZK aus OSKlar (mit Lerntheke oder frei), die noch zu keinem von Hand
# gepflegten Baustein gehoert, wird beim Synchronisieren mit einem VORSCHLAG
# angeboten; die Lernbegleitung waehlt den Baustein (oder legt einen neuen an).
# Danach haengt der LZK-Platz per Verknuepfung (lzk_online_N, die ID) an genau
# dieser LZK, und alle weiteren Abgleiche laufen ueber den Drei-Wege-Vergleich.
#
# Die Wahl merkt sich die Datei (Arbeitsstaende.lzk_ziele, je Lerntheke bzw.
# je Thema): wer "Wahrscheinlichkeit und Zufall" einmal "Glück & Zufall"
# zuordnet, bekommt das bei allen anderen als Vorschlag.

# Gemerkte Wahl "nie zuordnen" (die LZK bleiben, wo sie sind - Lerntheken-LZK in der App-Zeile).
LZK_ZIEL_NIE = "-"


def _name_norm(text) -> str:
    """Toleranter Namensvergleich fuer Vorschlaege: Gross/klein und Leerzeichen
    egal, "&" = "und", ein fuehrendes "Baustein " zaehlt nicht
    ("Baustein Kreise" = "Kreise")."""
    t = " ".join(str(text or "").lower().replace("&", " und ").split())
    if t.startswith("baustein "):
        t = t[len("baustein "):]
    return t


def alias_vorschlag(vorname: str, nachname: str) -> str:
    """Vorschlag fuer den Lerntheken-Alias: erste 2 Buchstaben des Vornamens,
    Punkt, erste 2 Buchstaben des Nachnamens -- "Anton Berger" -> "an.be".

    Nur ein VORSCHLAG: bei Namensgleichheit muss von Hand nachgebessert werden.
    """
    ersetzungen = {"ä": "ae", "ö": "oe", "ü": "ue", "ß": "ss",
                   "Ä": "Ae", "Ö": "Oe", "Ü": "Ue"}
    def norm(t):
        for a, b in ersetzungen.items():
            t = t.replace(a, b)
        t = unicodedata.normalize("NFKD", t)
        t = "".join(z for z in t if not unicodedata.combining(z))
        return "".join(c for c in t.strip().lower() if c.isalnum())
    v, n = norm(vorname), norm(nachname)
    if not v or not n:
        return ""
    return f"{v[:2]}.{n[:2]}"


def _clean(value):
    if value is None:
        return ""
    return str(value).strip()


def _iso(d) -> Optional[str]:
    d = _to_date(d)
    return d.isoformat() if d else None


def _ohne_leere(d: dict) -> dict:
    """Leere Felder gar nicht erst schreiben -- eine von Hand gelesene Datei
    soll nur zeigen, was tatsaechlich gepflegt ist."""
    return {k: v for k, v in d.items() if v not in (None, "", [], {})}
