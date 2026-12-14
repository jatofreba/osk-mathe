"""Hilfen der Oberfläche: Titel, Datumsanzeige, Einstellungsdatei, Fensterlage, Berichtfenster."""

import os
import sys
import tkinter as tk
from tkinter import ttk
from datetime import datetime
from arbeitsstaende_data import LZK_ERGEBNIS_SYMBOL, TALK_STATUS_TEXT


APP_TITEL = "Arbeitsstände"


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
    """Freie LZK-Note, Prozent aus den Punkten und Ergebnis (✗ / ✓ / 🔥…) in einer Zelle."""
    symbol = LZK_ERGEBNIS_SYMBOL.get(ergebnis or "", "")
    note = (note or "").strip()
    if prozent:
        note = f"{note} ({prozent})" if note else prozent
    if not symbol:
        return note
    return f"{note} {symbol}" if note else symbol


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


EINSTELLUNGEN_DATEI = "osk_einstellungen.json"


# Wie weit die gebaute Anwendung oberhalb ihres Programms nach der Datei sucht
# (.app/Contents/MacOS -> Contents -> .app -> dist -> Organisation -> ...).
EINSTELLUNGEN_EBENEN = 6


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


def fenster_ins_bild(fenster, eltern=None):
    """Einen Dialog ueber dem Hauptfenster zentrieren - aber nie ueber den
    Bildschirmrand hinaus (das Baustein-Formular ragte auf dem Mac beim Oeffnen
    unten aus dem Bild, "Übernehmen"/"Abbrechen" waren nicht zu erreichen)."""
    fenster.update_idletasks()
    w, h = fenster.winfo_reqwidth(), fenster.winfo_reqheight()
    sw, sh = fenster.winfo_screenwidth(), fenster.winfo_screenheight()
    if eltern is not None and eltern.winfo_ismapped():
        x = eltern.winfo_rootx() + (eltern.winfo_width() - w) // 2
        y = eltern.winfo_rooty() + (eltern.winfo_height() - h) // 3
    else:
        x, y = (sw - w) // 2, (sh - h) // 3
    x = max(0, min(x, sw - w))
    y = max(FENSTER_RAND_OBEN, min(y, sh - FENSTER_RAND_UNTEN - h))
    fenster.geometry(f"+{x}+{y}")
    return x, y


def parse_datum(text):
    text = (text or "").strip()
    if not text:
        return None
    for fmt in ("%d.%m.%Y", "%d.%m.%y", "%Y-%m-%d"):
        try:
            return datetime.strptime(text, fmt).date()
        except ValueError:
            continue
    raise ValueError(f"Datum '{text}' nicht erkannt (erwartet TT.MM.JJJJ)")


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
        self.geometry("620x460")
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
        self.feld.focus_set()

    def _kopieren(self):
        self.clipboard_clear()
        self.clipboard_append(self.feld.get("1.0", "end").strip())
