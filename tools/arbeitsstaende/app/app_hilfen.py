"""Hilfen der Oberfläche: Titel, Datumsanzeige, Einstellungsdatei, Fensterlage, Berichtfenster."""

import os
import re
import sys
import tkinter as tk
from tkinter import ttk, messagebox
from datetime import date, datetime
from arbeitsstaende_data import LZK_ERGEBNIS_SYMBOL, TALK_STATUS_TEXT


APP_TITEL = "Arbeitsstände"


# Stand der Anwendung (seit 2026-12-24): bei JEDER Aenderung am Tool hochsetzen - das Datum,
# am selben Tag mit Buchstaben dahinter ("2026-12-24b"). Steht unter "Hilfe → Über", und die
# gebaute Mac-App erkennt daran, dass im Ordner darueber eine neuere Fassung liegt.
APP_STAND = "2026-12-24"


AUTOSAVE_INTERVALL_MS = 5 * 60 * 1000  # alle 5 Minuten


# Die Modifikator-Taste heisst je nach System anders. Stand ueberall fest als "Cmd",
# obwohl die App unter Windows laeuft -- dort fuehrt das in die Irre.
MEHRFACH_TASTE = "Cmd" if sys.platform == "darwin" else "Strg"


MEHRFACH_HINWEIS = ("Bitte eine oder mehrere Personen in der Liste auswählen\n"
                    f"(mehrere geht mit {MEHRFACH_TASTE}-Klick bzw. Shift-Klick).")


def fmt_datum(d):
    if d is None:
        return ""
    if isinstance(d, str):
        return d
    return d.strftime("%d.%m.%Y")


def _einzeilig(text):
    """Mehrzeiligen Text fuer eine Tabellenzelle zusammenfalten.

    Bemerkungen duerfen mehrere Zeilen haben; eine Treeview-Zelle kann nur eine
    anzeigen und wuerde den Rest verschlucken. Deshalb werden die Zeilen sichtbar
    mit " / " verbunden -- so geht beim Ueberfliegen nichts verloren.
    """
    zeilen = [z.strip() for z in str(text or "").splitlines() if z.strip()]
    return " / ".join(zeilen)


def _note_mit_ergebnis(note, ergebnis, prozent=""):
    """Ergebnis (✗ / ✓ / 🔥…), Note und Prozent aus den Punkten in einer Zelle: "🔥🔥 2 (85 %)".
    Das Ergebnis steht seit 2026-12-24 vorn (Nutzerwunsch) - bei schmaler Spalte war es
    sonst als Erstes abgeschnitten, dabei ist es das, was online zaehlt."""
    symbol = LZK_ERGEBNIS_SYMBOL.get(ergebnis or "", "")
    note = (note or "").strip()
    if prozent:
        note = f"{note} ({prozent})" if note else prozent
    return " ".join(t for t in (symbol, note) if t)


def _mit_bemerkung(text, bemerkung):
    """Datum und zugehoerige Bemerkung in einer Zelle -- spart eine Spalte
    in der ohnehin breiten Baustein-Tabelle."""
    bemerkung = _einzeilig(bemerkung)
    if not bemerkung:
        return text
    return f"{text} · {bemerkung}" if text else bemerkung


def talk_bewertung_text(t) -> str:
    """Bewertung eines Talks in einer Zelle: "✓ ok 🔥🔥 🤩"."""
    teile = [TALK_STATUS_TEXT.get(t.status, t.status)]
    if t.status == "erledigt" and t.flammen:
        teile.append("🔥" * t.flammen)
    if t.emoji:
        teile.append(t.emoji)
    return " ".join(teile)


# Was Menueleiste + Titelzeile oben und Dock/Taskleiste unten an Hoehe brauchen.
# Auf dem Mac am knappsten; lieber etwas zu grosszuegig als ein Knopf ausserhalb.
FENSTER_RAND_OBEN = 60


FENSTER_RAND_UNTEN = 90


# Anteil der Personenliste an der Fensterbreite (Nutzerwunsch: ~1/3 bis 1/2).
LISTE_ANTEIL = 0.4


# So schmal wird die Spalte "Bemerkung" der Baustein- und Talk-Tabelle hoechstens; alle
# anderen Spalten haben feste Breiten, reicht der Platz nicht, schiebt man seitwaerts.
BEMERKUNG_MINDESTBREITE = 160


# So viele Zeilen hat das Feld mit der ganzen Bemerkung unter der Baustein-Tabelle
# (Laengeres scrollt darin, die Tabelle springt beim Markieren nicht).
BEMERKUNG_ZEILEN = 3


# Zusaetzlich zur Textbreite je Spalte (Abstand links/rechts in der Zelle).
SPALTEN_RAND = 12


# Schrift der Zeile des aktuellen Bausteins (fett) - die Spaltenbreiten richten sich auch nach ihr.
AKTUELL_SCHRIFT = ("", 10, "bold")


EINSTELLUNGEN_DATEI = "osk_einstellungen.json"


# Wie weit die gebaute Anwendung oberhalb ihres Programms nach der Datei sucht
# (.app/Contents/MacOS -> Contents -> .app -> dist -> Organisation -> ...).
EINSTELLUNGEN_EBENEN = 6


def stand_text(stand: str = APP_STAND) -> str:
    """'2026-12-24b' -> '24.12.2026 b' (Unlesbares bleibt, wie es ist)."""
    m = re.fullmatch(r"(\d{4})-(\d{2})-(\d{2})(\w*)", str(stand or "").strip())
    if not m:
        return str(stand or "")
    return f"{m.group(3)}.{m.group(2)}.{m.group(1)}" + (f" {m.group(4)}" if m.group(4) else "")


def stand_in_datei(pfad: str) -> str:
    """APP_STAND aus einer app_hilfen.py lesen ("" wenn nicht da oder nicht lesbar)."""
    try:
        with open(pfad, encoding="utf-8") as f:
            m = re.search(r'^APP_STAND\s*=\s*"([^"]+)"', f.read(), re.MULTILINE)
    except (OSError, UnicodeDecodeError):
        return ""
    return m.group(1) if m else ""


def neuerer_stand_im_ordner() -> str:
    """Nur fuer die gebaute App (PyInstaller, die .app am Mac): liegt oberhalb von ihr eine
    app_hilfen.py mit neuerem Stand - gebaut wird in Organisation/dist, die .py-Dateien liegen
    in Organisation -, ist die App veraltet und sollte neu gebaut werden. -> dieser neuere
    Stand, sonst "". Als Skript gestartet immer "" (dann laeuft ja der Ordner selbst)."""
    if not getattr(sys, "frozen", False):
        return ""
    ordner = os.path.dirname(os.path.abspath(sys.executable))
    for _ in range(EINSTELLUNGEN_EBENEN):
        stand = stand_in_datei(os.path.join(ordner, "app_hilfen.py"))
        if stand:
            return stand if stand > APP_STAND else ""
        oben = os.path.dirname(ordner)
        if oben == ordner:
            break
        ordner = oben
    return ""


def einstellungen_pfad() -> str:
    """Wo die Einstellungen (Server-Adresse, Benutzer, zuletzt geoeffnete Datei) liegen.

    Als Skript gestartet: neben der Anwendung, wie bisher. Als gebautes Programm
    (PyInstaller, die .app am Mac) laege "neben der Anwendung" IM Paket - dort fand
    sie die Einstellungen im Ordner daneben nie, und jeder Neubau haette sie
    ueberschrieben. Deshalb dann: die naechste osk_einstellungen.json oberhalb des
    Programms (gebaut wird in Organisation/dist, die Datei liegt in Organisation),
    sonst der Einstellungsordner des Benutzers."""
    if not getattr(sys, "frozen", False):
        return os.path.join(os.path.dirname(os.path.abspath(__file__)), EINSTELLUNGEN_DATEI)
    ordner = os.path.dirname(os.path.abspath(sys.executable))
    for _ in range(EINSTELLUNGEN_EBENEN):
        kandidat = os.path.join(ordner, EINSTELLUNGEN_DATEI)
        if os.path.isfile(kandidat):
            return kandidat
        oben = os.path.dirname(ordner)
        if oben == ordner:
            break
        ordner = oben
    if sys.platform == "darwin":
        basis = os.path.join(os.path.expanduser("~"), "Library", "Application Support")
    elif os.name == "nt":
        basis = os.environ.get("APPDATA") or os.path.expanduser("~")
    else:
        basis = os.environ.get("XDG_CONFIG_HOME") or os.path.join(os.path.expanduser("~"), ".config")
    return os.path.join(basis, "OSK-Arbeitsstaende", EINSTELLUNGEN_DATEI)


def fenster_ins_bild(fenster, eltern=None, groesse=None):
    """Einen Dialog ueber dem Hauptfenster zentrieren - aber nie ueber den
    Bildschirmrand hinaus (das Baustein-Formular ragte auf dem Mac beim Oeffnen
    unten aus dem Bild, "Übernehmen"/"Abbrechen" waren nicht zu erreichen).

    Seit 2026-12-24 rufen das ALLE Dialoge am Ende ihres __init__ auf (vorher gingen
    die meisten irgendwo am Bildschirmrand auf). `groesse` (Breite, Hoehe) fuer Fenster
    mit fester Groesse - die setzt die Lage dann mit."""
    fenster.update_idletasks()
    if groesse:
        w, h = groesse
    else:
        w, h = fenster.winfo_reqwidth(), fenster.winfo_reqheight()
    sw, sh = fenster.winfo_screenwidth(), fenster.winfo_screenheight()
    if eltern is not None and eltern.winfo_ismapped():
        x = eltern.winfo_rootx() + (eltern.winfo_width() - w) // 2
        y = eltern.winfo_rooty() + (eltern.winfo_height() - h) // 3
    else:
        x, y = (sw - w) // 2, (sh - h) // 3
    x = max(0, min(x, sw - w))
    y = max(FENSTER_RAND_OBEN, min(y, sh - FENSTER_RAND_UNTEN - h))
    fenster.geometry(f"{w}x{h}+{x}+{y}" if groesse else f"+{x}+{y}")
    return x, y


def schliessen_nach_rueckfrage(fenster, geaendert: bool) -> bool:
    """Abbrechen/Esc/Fenster schliessen in einem Formular: Ist etwas geaendert, erst
    fragen (Nutzerwunsch 2026-12-24) - ein Druck auf Esc verwarf sonst still alles
    Getippte. "Nein" ist die Vorgabe: dann bleibt das Formular offen. True = geschlossen."""
    if geaendert and not messagebox.askyesno(
            "Änderungen verwerfen?",
            "Hier wurde etwas geändert, aber noch nicht übernommen.\n\nVerwerfen und schließen?",
            parent=fenster, icon="warning", default="no"):
        return False
    fenster.destroy()
    return True


# "12.3." oder "12.3" - ohne Jahr (seit 2026-12-24).
_OHNE_JAHR = re.compile(r"^(\d{1,2})\.(\d{1,2})\.?$")


def _naechstliegend(tag: int, monat: int, heute: date, text: str) -> date:
    """Tag und Monat ohne Jahr: das naechstliegende Datum (letztes, dieses oder naechstes
    Jahr) - im Dezember ist "12.3." also der Maerz danach, im Maerz "20.12." der Dezember
    davor. Bei Gleichstand das kommende."""
    moeglich = []
    for jahr in (heute.year - 1, heute.year, heute.year + 1):
        try:
            moeglich.append(date(jahr, monat, tag))
        except ValueError:
            continue
    if not moeglich:
        raise ValueError(f"Datum '{text}' gibt es nicht (erwartet TT.MM.JJJJ)")
    return min(moeglich, key=lambda d: (abs((d - heute).days), d < heute))


def parse_datum(text, heute=None):
    """Datum aus einem Eingabefeld: TT.MM.JJJJ, TT.MM.JJ, JJJJ-MM-TT - und seit
    2026-12-24 auch ohne Jahr (TT.MM.), dann das naechstliegende. Leer = None.
    Nur fuer Eingaben in der Oberflaeche; die Arbeitsdatei liest ihre Daten selbst."""
    text = (text or "").strip()
    if not text:
        return None
    ohne_jahr = _OHNE_JAHR.match(text)
    if ohne_jahr:
        return _naechstliegend(int(ohne_jahr.group(1)), int(ohne_jahr.group(2)),
                               heute or date.today(), text)
    for fmt in ("%d.%m.%Y", "%d.%m.%y", "%Y-%m-%d"):
        try:
            return datetime.strptime(text, fmt).date()
        except ValueError:
            continue
    raise ValueError(f"Datum '{text}' nicht erkannt (erwartet TT.MM.JJJJ, ohne Jahr auch TT.MM.)")


class BerichtFenster(tk.Toplevel):
    """Ergebnis eines Abrufs oder Abgleichs als scrollbarer Text.

    Die Berichte sind lang -- "3 neu, 12 aktualisiert" plus Listen von Personen
    ohne Konto, uebersprungenen Konten und Konten ohne Person. In einer Messagebox
    standen sie als Textwand, waren nach dem Wegklicken weg und liessen sich nicht
    markieren. Dieses Fenster ist bewusst NICHT modal: man kann es offen liegen
    lassen, waehrend man die Liste danebendurchgeht.
    """

    def __init__(self, parent, titel: str, text: str):
        super().__init__(parent)
        self.title(titel)
        self.transient(parent)

        rahmen = ttk.Frame(self, padding=10)
        rahmen.pack(fill="both", expand=True)
        self.feld = tk.Text(rahmen, wrap="word", height=20, width=70)
        self.feld.pack(side="left", fill="both", expand=True)
        sb = ttk.Scrollbar(rahmen, command=self.feld.yview)
        sb.pack(side="right", fill="y")
        self.feld.config(yscrollcommand=sb.set)
        self.feld.insert("1.0", text)
        # Lesen und markieren ja, versehentlich tippen nein.
        self.feld.config(state="disabled")

        btns = ttk.Frame(self, padding=(10, 0, 10, 10))
        btns.pack(fill="x")
        ttk.Button(btns, text="Text kopieren", command=self._kopieren).pack(side="left")
        ttk.Button(btns, text="Schließen", command=self.destroy).pack(side="right")
        self.bind("<Escape>", lambda e: self.destroy())
        # Ueber dem Hauptfenster statt irgendwo am Rand (vorher fest 620x460 ohne Lage).
        fenster_ins_bild(self, parent, groesse=(620, 460))
        self.feld.focus_set()

    def _kopieren(self):
        self.clipboard_clear()
        self.clipboard_append(self.feld.get("1.0", "end").strip())
