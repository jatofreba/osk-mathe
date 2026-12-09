# -*- coding: utf-8 -*-
"""
Arbeitsstände -- Desktop-Anwendung zur Bausteinarbeit.

Start: python3 arbeitsstaende_app.py
Voraussetzung: pip install openpyxl
"""
import copy
import json
import os
import sys
import tkinter as tk
from tkinter import ttk, filedialog, messagebox, simpledialog
from datetime import date, datetime

from typing import List

from arbeitsstaende_data import (
    Arbeitsstaende, Student, Baustein, alias_vorschlag,
    halbjahr_fuer_datum, halbjahr_optionen, lt_zeilen_aktualisieren, ist_json_pfad,
    lt_lzk_aenderungen, lt_lzk_ergebnis_unterschiede, lzk_ergebnis_zum_server,
    lt_freie_lzk_abgleich, lt_freie_lzk_senden, lt_freie_lzk_uebernehmen, lzk_verknuepfung,
    lzk_platz_leeren, talk_verlust, lzk_verknuepft_anzahl, lzk_geloescht_merken,
    lzk_geloescht_bereinigen, lzk_nach_online_loeschen, lzk_app_gesendet,
    FREIE_LZK_FACH,
    LZK_ERGEBNIS_TEXT, LZK_ERGEBNIS_SYMBOL,
    MatheTalk, TALK_ROLLEN_TEXT, TALK_STATUS_WERTE, TALK_STATUS_TEXT, TALK_EMOJIS, talk_ergebnis,
    lt_mathe_talks, lt_talks_uebernehmen, lt_talks_hochladen_liste, talk_hochgeladen,
    talk_wartet, talks_je_halbjahr, talks_zusammenfassung, talk_titel, talk_zaehlt,
    hj_zusammenfassung, hj_zusammenfassung_text, hj_auswahl, hj_note_von, hj_note_setzen,
    verknuepfte_lzk_ids, lzk_zuordnungen, lzk_ziel_text, lzk_baustein_optionen, lzk_platz_optionen,
    lzk_platz_vorschlag, lzk_typ_platz, LzkFragen,
    lzk_falsches_halbjahr, lzk_umziehen, LZK_ZIEL_NIE, hj_nach_statuswechsel,
    lzk_import_status, bearbeitung_nach_statuswechsel, bearbeitung_text, status_wechseln,
    Notenspiegel, NOTEN, NOTENSPIEGEL_STANDARD, NOTEN_RUNDEN, NOTEN_RUNDEN_STANDARD,
    notenspiegel_werte, notenspiegel_tabelle, lzk_auswertung, lzk_auswertung_text,
    baustein_auswertung, noten_neu_berechnen, zahl_lesen, zahl_text, prozent_text,
    lzk_note_in_bemerkung,
    DRINGLICHKEIT, dringlichkeit,
    STATUS_VOR_ABSCHLUSS, LZK_BESTANDEN, lzk_abschluss_faellig, lzk_abschluss_status,
    LZK_NUMMERN, LZK_ANZAHL_OPTIONEN, LZK_ANZAHL_STANDARD, lzk_anzahl, lzk_vorgabe, lzk_hoechster_platz,
    STATUS_OPTIONEN, KURSUNG_OPTIONEN, STATUS_FARBEN, LT_MARKER,
)
# Zugriff auf die Lerntheken-App: Anmeldung und Auswertung sind reines Lesen;
# geschrieben werden LZK (Termine, Ergebnisse), Kursung und Kontonamen -- und
# jeweils nur, was hier geaendert wurde (siehe app_lzk_senden).
# Liegt bewusst im selben Ordner, damit die Anwendung ohne Installation läuft.
import osk_sync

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


class BausteinDialog(tk.Toplevel):
    """Formular zum Anlegen/Bearbeiten eines einzelnen Bausteins."""

    def __init__(self, parent, baustein: Baustein = None, vorlage_namen=None, notenspiegel=None,
                 vorlage_lzk=None):
        super().__init__(parent)
        self.title("Baustein bearbeiten" if baustein else "Baustein hinzufügen")
        # Notenspiegel der Arbeitsdatei: aus den Punkten werden Prozent und Note.
        self._notenspiegel = notenspiegel or Notenspiegel()
        # Anzahl LZK je Baustein-Name laut Vorlage (Vorgabe, solange hier nichts gewaehlt ist).
        self._vorlage_lzk = vorlage_lzk or {}
        self.result = None
        self.transient(parent)
        self.grab_set()

        b = baustein or Baustein(halbjahr=halbjahr_fuer_datum())
        # Die LZK-Note ist kein Eingabefeld mehr (2026-10-31): sie kommt aus den Punkten.
        # Stand im Feld noch etwas anderes, zeigt das Formular es als Zeile "Note: ..." in
        # der Bemerkung zur LZK (wie beim Laden) - an einer Kopie, das Original bleibt,
        # bis "Übernehmen" gedrueckt ist.
        b = copy.copy(b)
        lzk_note_in_bemerkung(b, self._notenspiegel)
        # Nicht im Formular, aber Teil des Bausteins: die Verknuepfung mit der
        # LZK online. Ginge sie beim Bearbeiten verloren, erkennte das Senden
        # nicht mehr, auf welcher Seite ein Termin geaendert wurde.
        self._verknuepfung = tuple(getattr(b, f"lzk_online_{nr}") for nr in LZK_NUMMERN)
        # Ebenso der zuletzt online gesehene Termin einer App-Zeile (seit 2026-12-09).
        self._app_stand = dict(getattr(b, "lzk_app_stand", None) or {})
        # "Bausteinarbeit" steht nicht mehr im Formular (Nutzerwunsch 2026-10-04): ihr
        # Text haengt an der Bemerkung (wie beim Laden, bausteinarbeit_in_bemerkung).
        # App-Zeilen behalten das Feld - ihre Bemerkung schreibt jeder Abruf neu.
        app_zeile = (b.bemerkung or "").lstrip().startswith(LT_MARKER)
        self._bausteinarbeit = b.bausteinarbeit if app_zeile else ""
        bemerkung = b.bemerkung or ""
        if not app_zeile and (b.bausteinarbeit or "").strip():
            bemerkung = ((bemerkung.rstrip() + "\n") if bemerkung.strip() else "") \
                + f"Bausteinarbeit: {b.bausteinarbeit.strip()}"
        felder = [
            ("Baustein", "name", "entry_or_combo", vorlage_namen),
            ("Status", "status", "combo", STATUS_OPTIONEN),
            # Gleich unter dem Status: das Halbjahr folgt ihm (hj_nach_statuswechsel).
            ("Halbjahr", "halbjahr", "entry_or_combo", halbjahr_optionen([b.halbjahr])),
            # Beginn und Ende der Bearbeitung (Nutzerwunsch 2026-11-09): folgen dem Status
            # wie das Halbjahr, bleiben aber aenderbar.
            ("Beginn der Bearbeitung", "beginn", "entry", None),
            ("Ende der Bearbeitung", "ende", "entry", None),
            # Die Bemerkung steht dort, wo frueher "Bausteinarbeit" stand.
            ("Bemerkung", "bemerkung", "text", 10),
            # Wie viele LZK der Baustein hat (Nutzerwunsch 2026-10-31) - darunter stehen
            # so viele LZK-Bloecke. Vorgabe aus der Vorlage, sonst zwei.
            ("Anzahl LZK", "lzk_anzahl", "anzahl", [str(n) for n in LZK_ANZAHL_OPTIONEN]),
        ]
        for nr in LZK_NUMMERN:
            felder += [
                (f"LZK-Datum {nr} (TT.MM.JJJJ)", f"lzk_datum_{nr}", "entry", None),
                (f"LZK-Ergebnis {nr}", f"lzk_ergebnis_{nr}", "ergebnis", list(LZK_ERGEBNIS_TEXT.values())),
                # Unter der Bewertung: erreichte und maximale Punkte in EINER Zeile, daneben
                # Prozent und Note nach dem Notenspiegel. Die Note ist kein Eingabefeld: sie
                # wird beim Uebernehmen aus den Punkten gesetzt (intern, wie Punkte und Prozent
                # nie hochgeladen - nur die Flammen). Freie Notizen gehoeren in die Bemerkung
                # zur LZK. Die vierte Spalte ist hier die Nummer der LZK.
                (f"Punkte {nr} (erreicht von max.)", f"lzk_punkte_{nr}", "punkte", nr),
                ("", f"lzk_max_{nr}", "punkte_max", nr),
                # Mehrzeilig: in eine LZK-Bemerkung gehoeren oft mehrere Punkte
                # ("Bruchrechnen sicher / Textaufgaben ueben"), und die passten nicht
                # in eine Zeile. Die vierte Spalte ist bei "text" die Zeilenzahl.
                (f"Bemerkung zur LZK {nr}", f"lzk_bem_{nr}", "text", 3),
            ]

        # Die Knoepfe stehen fest unten und sind immer zu sehen; das Formular darueber
        # scrollt, wenn der Bildschirm nicht reicht (vorher ragte es auf dem Mac unten
        # aus dem Bild, und "Übernehmen"/"Abbrechen" waren nicht zu erreichen).
        leiste = ttk.Frame(self, padding=(0, 6, 0, 10))
        leiste.pack(side="bottom", fill="x")
        btns = ttk.Frame(leiste)
        btns.pack()
        ttk.Button(btns, text="Übernehmen", command=self._uebernehmen).pack(side="left", padx=4)
        ttk.Button(btns, text="Abbrechen", command=self.destroy).pack(side="left", padx=4)
        self._leiste = leiste
        koerper = ttk.Frame(self)
        koerper.pack(side="top", fill="both", expand=True)
        self._leinwand = tk.Canvas(koerper, highlightthickness=0, borderwidth=0)
        self._rollbalken = ttk.Scrollbar(koerper, orient="vertical", command=self._leinwand.yview)
        self._leinwand.configure(yscrollcommand=self._rollbalken.set)
        form = ttk.Frame(self._leinwand, padding=(4, 8, 8, 0))
        self._form = form
        self._leinwand.create_window((0, 0), window=form, anchor="nw")

        self.vars = {}
        self._punkte_info = {}
        punkte_rahmen = None
        row = 0
        # Zu welcher LZK eine Formularzeile gehoert - sie wird mit ihr ein- und ausgeblendet.
        lzk_je_zeile = {}
        for label, feld, art, optionen in felder:
            # "punkte_max" steht in derselben Zeile wie "punkte" - ohne eigene Beschriftung.
            if art != "punkte_max":
                ttk.Label(form, text=label).grid(row=row, column=0, sticky="ne", padx=8, pady=4)
            endung = feld.rsplit("_", 1)[-1]
            if feld.startswith("lzk_") and endung.isdigit():
                lzk_je_zeile[row] = int(endung)
            if art == "anzahl":
                wert = str(lzk_anzahl(b, self._vorlage_lzk))
            else:
                wert = bemerkung if feld == "bemerkung" else getattr(b, feld)
            if feld.startswith("lzk_datum_") or feld in ("beginn", "ende"):
                wert = fmt_datum(wert)
            if art == "ergebnis":
                wert = LZK_ERGEBNIS_TEXT.get(wert or "", LZK_ERGEBNIS_TEXT[""])

            if art in ("combo", "ergebnis", "anzahl"):
                var = tk.StringVar(value=wert)
                w = ttk.Combobox(form, textvariable=var, values=optionen,
                                 width=5 if art == "anzahl" else 28, state="readonly")
                w.grid(row=row, column=1, sticky="w", padx=8, pady=4)
                if art == "anzahl" and app_zeile:
                    # Zeilen aus der App haben immer Basis und Aufbau.
                    w.config(state="disabled")
            elif art == "entry_or_combo":
                var = tk.StringVar(value=wert)
                w = ttk.Combobox(form, textvariable=var, values=optionen or [], width=28)
                w.grid(row=row, column=1, sticky="w", padx=8, pady=4)
            elif art == "text":
                text_rahmen = ttk.Frame(form)
                text_rahmen.grid(row=row, column=1, sticky="w", padx=8, pady=4)
                w = tk.Text(text_rahmen, width=45, height=optionen or 10, wrap="word")
                w.pack(side="left", fill="both", expand=True)
                sb = ttk.Scrollbar(text_rahmen, command=w.yview)
                sb.pack(side="right", fill="y")
                w.config(yscrollcommand=sb.set)
                w.insert("1.0", wert)
                # Enter macht hier eine neue Zeile und schliesst NICHT den Dialog.
                # Ohne das lief der Tastendruck nach der Zeilenschaltung weiter an das
                # Fenster und loeste "Uebernehmen" aus -- mehrzeilig tippen war unmoeglich.
                w.bind("<Return>", self._zeilenumbruch)
                var = w  # Text-Widget selbst als "var" merken
            elif art == "punkte":
                punkte_rahmen = ttk.Frame(form)
                punkte_rahmen.grid(row=row, column=1, sticky="w", padx=8, pady=4)
                var = tk.StringVar(value=wert or "")
                ttk.Entry(punkte_rahmen, textvariable=var, width=7).pack(side="left")
            elif art == "punkte_max":
                ttk.Label(punkte_rahmen, text="von").pack(side="left", padx=4)
                var = tk.StringVar(value=wert or "")
                ttk.Entry(punkte_rahmen, textvariable=var, width=7).pack(side="left")
                info = ttk.Label(punkte_rahmen, text="", foreground="#555")
                info.pack(side="left", padx=(8, 0))
                self._punkte_info[optionen] = info
            else:
                var = tk.StringVar(value=wert)
                w = ttk.Entry(form, textvariable=var, width=30)
                w.grid(row=row, column=1, sticky="w", padx=8, pady=4)
            self.vars[feld] = var
            if art != "punkte":
                row += 1

        self._lzk_zeilen = {nr: [] for nr in LZK_NUMMERN}
        for w in form.grid_slaves():
            nr = lzk_je_zeile.get(int(w.grid_info()["row"]))
            if nr:
                self._lzk_zeilen[nr].append(w)

        # Punkte -> Prozent und Note, sofort neben den Punkten.
        for nr in LZK_NUMMERN:
            for feld in (f"lzk_punkte_{nr}", f"lzk_max_{nr}"):
                self.vars[feld].trace_add("write", lambda *_, nr=nr: self._punkte_geaendert(nr))
            self._punkte_geaendert(nr)

        # Wechselt der Status auf "In Bearbeitung" oder "Abgeschlossen", gehoert der
        # Baustein ins laufende Halbjahr - sofort sichtbar im Feld, damit man es vor
        # dem Uebernehmen noch aendern kann (Nutzerwunsch 2026-10-04).
        self._status_vorher = b.status or ""
        self._hj_vorher = (b.halbjahr or "").strip()
        self._hj_auto = None
        # Beginn und Ende der Bearbeitung folgen ebenso (zuletzt automatisch gesetzt: Text).
        self._zeiten_vorher = {"beginn": b.beginn, "ende": b.ende}
        self._zeiten_auto = {"beginn": None, "ende": None}
        self.vars["status"].trace_add("write", self._status_geaendert)

        # Anzahl LZK: blendet die LZK-Bloecke ein und aus. Solange sie fuer diesen Baustein
        # nicht eigens gewaehlt ist, folgt sie dem Namen (Vorgabe der Vorlage).
        self._app_zeile = app_zeile
        self._anzahl_vorher = b.lzk_anzahl
        self._anzahl_folgt_name = b.lzk_anzahl is None and not app_zeile
        self._anzahl_setzen_laeuft = False
        self._status_vor_abschluss = None
        self._anzahl_alt = self.vars["lzk_anzahl"].get()
        self._hoehe_bereit = False
        self._lzk_bloecke_zeigen(int(self._anzahl_alt))
        self.vars["lzk_anzahl"].trace_add("write", self._anzahl_geaendert)
        self.vars["name"].trace_add("write", self._name_geaendert)
        # Alle LZK bestanden -> Status "Abgeschlossen" (Nutzerwunsch 2026-10-31): sichtbar im
        # Feld und vor dem Uebernehmen noch aenderbar. Nur bei einer Aenderung hier (Ergebnis
        # oder Anzahl) - beim Oeffnen bleibt der Status, wie er ist.
        for nr in LZK_NUMMERN:
            self.vars[f"lzk_ergebnis_{nr}"].trace_add("write", self._abschluss_pruefen)

        self.bind("<Return>", lambda e: self._uebernehmen())
        self.bind("<Escape>", lambda e: self.destroy())
        self._groesse_anpassen(parent)

    def _groesse_anpassen(self, parent):
        """So hoch wie das Formular - hoechstens so hoch, wie der Bildschirm unter
        Menueleiste und Dock hergibt; was nicht passt, scrollt."""
        self._hoehe_anpassen()
        self._leinwand.pack(side="left", fill="both", expand=True)
        self._hoehe_bereit = True
        fenster_ins_bild(self, parent)

    def _hoehe_anpassen(self):
        """Hoehe und Rollbalken nach dem Formular - auch, wenn sich die Anzahl der
        LZK aendert und Bloecke dazukommen oder wegfallen."""
        self.update_idletasks()
        breite, hoehe = self._form.winfo_reqwidth(), self._form.winfo_reqheight()
        frei = (self.winfo_screenheight() - FENSTER_RAND_OBEN - FENSTER_RAND_UNTEN
                - self._leiste.winfo_reqheight())
        sicht = max(160, min(hoehe, frei))
        self._leinwand.configure(width=breite, height=sicht, scrollregion=(0, 0, breite, hoehe))
        if hoehe > sicht:
            if self._rollbalken.winfo_manager() != "pack":
                vor = {"before": self._leinwand} if self._leinwand.winfo_manager() == "pack" else {}
                self._rollbalken.pack(side="right", fill="y", **vor)
            for ereignis in ("<MouseWheel>", "<Button-4>", "<Button-5>"):
                self.bind(ereignis, self._rad)
        else:
            self._rollbalken.pack_forget()
            self._leinwand.yview_moveto(0)

    def _platz_im_formular(self, nr) -> bool:
        """Steht im Formular bei LZK nr etwas - oder haengt sie an einer LZK online?"""
        if any(self.vars[f].get().strip() for f in (f"lzk_datum_{nr}", f"lzk_punkte_{nr}", f"lzk_max_{nr}")):
            return True
        if self.vars[f"lzk_ergebnis_{nr}"].get() not in ("", LZK_ERGEBNIS_TEXT[""]):
            return True
        if self.vars[f"lzk_bem_{nr}"].get("1.0", "end").strip():
            return True
        return bool(dict(zip(LZK_NUMMERN, self._verknuepfung)).get(nr))

    def _belegt_bis(self) -> int:
        """Die letzte LZK, bei der im Formular etwas steht (0 = keine)."""
        return max((nr for nr in LZK_NUMMERN if self._platz_im_formular(nr)), default=0)

    def _lzk_bloecke_zeigen(self, anzahl: int):
        for nr, widgets in self._lzk_zeilen.items():
            for w in widgets:
                if nr <= anzahl:
                    w.grid()
                else:
                    w.grid_remove()
        if self._hoehe_bereit:
            self._hoehe_anpassen()

    def _anzahl_setzen(self, wert: str):
        """Die Anzahl von hier aus setzen (nicht als Wahl der Person zaehlen)."""
        self._anzahl_setzen_laeuft = True
        try:
            self.vars["lzk_anzahl"].set(wert)
        finally:
            self._anzahl_setzen_laeuft = False
        self._anzahl_alt = wert
        self._lzk_bloecke_zeigen(int(wert))
        self._abschluss_pruefen()

    def _anzahl_geaendert(self, *_):
        """Anzahl gewaehlt: Bloecke zeigen. Weniger als ausgefuellt geht nicht - was dort
        steht, verschwaende sonst aus dem Formular."""
        if self._anzahl_setzen_laeuft:
            return
        anzahl = int(self.vars["lzk_anzahl"].get() or 0)
        belegt = self._belegt_bis()
        if anzahl < belegt:
            messagebox.showwarning(
                "LZK noch ausgefüllt",
                f"Bei LZK {belegt} steht noch etwas. Erst die Einträge dort leeren, dann "
                f"die Anzahl verkleinern – so geht nichts verloren.", parent=self)
            self._anzahl_setzen(self._anzahl_alt)
            return
        self._anzahl_folgt_name = False
        self._anzahl_alt = str(anzahl)
        self._lzk_bloecke_zeigen(anzahl)
        self._abschluss_pruefen()

    def _abschluss_pruefen(self, *_):
        """Sind alle LZK bestanden, wechselt der Status auf "Abgeschlossen" (das Halbjahr
        folgt wie bei einer eigenen Wahl); fehlt danach wieder eine, kehrt der vorige zurueck.
        Einen anderen Status ("Nicht bestanden", "Sonstiges") fasst das nicht an."""
        if self._app_zeile:
            return
        anzahl = int(self.vars["lzk_anzahl"].get() or 0)
        bestanden = {LZK_ERGEBNIS_TEXT[w] for w in LZK_BESTANDEN}
        fertig = anzahl > 0 and all(self.vars[f"lzk_ergebnis_{nr}"].get() in bestanden
                                    for nr in range(1, anzahl + 1))
        status = self.vars["status"].get()
        if fertig and status in STATUS_VOR_ABSCHLUSS:
            self._status_vor_abschluss = status
            self.vars["status"].set("Abgeschlossen")
        elif not fertig and self._status_vor_abschluss is not None and status == "Abgeschlossen":
            self.vars["status"].set(self._status_vor_abschluss)
            self._status_vor_abschluss = None

    def _name_geaendert(self, *_):
        """Anderer Name: die Anzahl der Vorlage fuer diesen Baustein - solange hier nichts
        eigens gewaehlt ist, und nie weniger als ausgefuellt."""
        if not self._anzahl_folgt_name:
            return
        anzahl = max(lzk_vorgabe(self.vars["name"].get(), self._vorlage_lzk), self._belegt_bis())
        if str(anzahl) != self.vars["lzk_anzahl"].get():
            self._anzahl_setzen(str(anzahl))

    def _rad(self, event):
        """Mausrad scrollt das Formular - ausser ueber einem Textfeld (das scrollt selbst)."""
        if isinstance(event.widget, tk.Text):
            return
        if getattr(event, "num", None) == 4:
            schritt = -1
        elif getattr(event, "num", None) == 5:
            schritt = 1
        else:
            schritt = -1 if event.delta > 0 else 1
        self._leinwand.yview_scroll(schritt, "units")

    @staticmethod
    def _zeilenumbruch(event):
        """Enter im Textfeld: Zeile umbrechen, Ereignis nicht weiterreichen."""
        event.widget.insert("insert", "\n")
        return "break"

    def _punkte_geaendert(self, nr):
        """Prozent und Note neben den Punkten zeigen."""
        punkte = self.vars[f"lzk_punkte_{nr}"].get()
        max_punkte = self.vars[f"lzk_max_{nr}"].get()
        a = lzk_auswertung(punkte, max_punkte, self._notenspiegel)
        if a:
            text = lzk_auswertung_text(a)
        else:
            try:
                m = zahl_lesen(max_punkte)
                zahl_lesen(punkte)
                text = "maximal muss mehr als 0 sein" if m == 0 else ""
            except ValueError:
                text = "bitte Zahlen eintragen, z. B. 18,5"
        self._punkte_info[nr].config(text=text)

    def _status_geaendert(self, *_):
        # App-Zeilen findet der Abruf ueber ihr Halbjahr wieder - dort folgt es nicht,
        # sonst stuende nach dem naechsten Abruf eine zweite Zeile da.
        if not self.__dict__.get("_app_zeile"):
            feld, self._hj_auto = hj_nach_statuswechsel(
                self._status_vorher, self.vars["status"].get(), self._hj_vorher,
                self.vars["halbjahr"].get().strip(), self._hj_auto)
            if feld != self.vars["halbjahr"].get().strip():
                self.vars["halbjahr"].set(feld)
        if "_zeiten_vorher" not in self.__dict__ or "beginn" not in self.vars:
            return
        # Beginn und Ende: gerechnet vom Stand beim Oeffnen - zurueck auf den alten Status
        # bringt die alten Werte zurueck. Eine eigene Eingabe wird nie ueberschrieben.
        neu = bearbeitung_nach_statuswechsel(
            self._status_vorher, self.vars["status"].get(), self._zeiten_vorher["beginn"],
            self._zeiten_vorher["ende"], self.vars["halbjahr"].get().strip())
        for feld, wert in zip(("beginn", "ende"), neu):
            vorher, auto = fmt_datum(self._zeiten_vorher[feld]), self._zeiten_auto[feld]
            jetzt = self.vars[feld].get().strip()
            if jetzt == vorher or (auto is not None and jetzt == auto):
                text = fmt_datum(wert)
                self._zeiten_auto[feld] = text if text != vorher else None
                if text != jetzt:
                    self.vars[feld].set(text)

    def _uebernehmen(self):
        try:
            werte = {}
            for feld, var in self.vars.items():
                if isinstance(var, tk.Text):
                    werte[feld] = var.get("1.0", "end").strip()
                else:
                    werte[feld] = var.get().strip()

            if not werte["name"]:
                messagebox.showwarning("Fehlt", "Bitte einen Baustein-Namen angeben.", parent=self)
                return

            # Die LZK-Plaetze des Formulars (Test-Attrappen kennen nicht immer alle).
            plaetze = [nr for nr in LZK_NUMMERN if f"lzk_datum_{nr}" in werte]
            for nr in plaetze:
                werte[f"lzk_datum_{nr}"] = parse_datum(werte[f"lzk_datum_{nr}"])
            # Punkte: Zahlen (auch 18,5), einheitlich geschrieben. Mehr als das Maximum
            # ist meist ein Tippfehler (185 statt 18,5) - Zusatzpunkte gibt es aber.
            for nr in plaetze:
                zahlen = {}
                for feld, wort in ((f"lzk_punkte_{nr}", "erreichte Punkte"), (f"lzk_max_{nr}", "maximale Punkte")):
                    try:
                        zahlen[feld] = zahl_lesen(werte.get(feld, ""))
                    except ValueError:
                        raise ValueError(f"LZK {nr}, {wort}: bitte eine Zahl eintragen (z. B. 18,5).")
                    if feld in werte:
                        werte[feld] = zahl_text(zahlen[feld])
                p, m = zahlen[f"lzk_punkte_{nr}"], zahlen[f"lzk_max_{nr}"]
                if m is not None and m <= 0:
                    raise ValueError(f"LZK {nr}: die maximale Punktzahl muss größer als 0 sein.")
                if p is not None and m is not None and p > m and not messagebox.askyesno(
                        "Mehr Punkte als möglich?",
                        f"LZK {nr}: {zahl_text(p)} von {zahl_text(m)} Punkten – trotzdem übernehmen?",
                        parent=self):
                    return
                # Die Note steht nicht im Formular: sie ergibt sich aus den Punkten.
                a = lzk_auswertung(p, m, self.__dict__.get("_notenspiegel"))
                werte[f"lzk_note_{nr}"] = a["note"] if a else ""
            # Angezeigt wird der Text, gespeichert der Wert.
            wert_je_text = {t: w for w, t in LZK_ERGEBNIS_TEXT.items()}
            for feld in (f"lzk_ergebnis_{nr}" for nr in plaetze):
                werte[feld] = wert_je_text.get(werte.get(feld, ""), "")
            if not werte["status"]:
                werte["status"] = "Ausstehend"
            # Beginn und Ende der Bearbeitung (Test-Attrappen kennen sie nicht immer - dann
            # bleiben die bisherigen Werte).
            for feld, wort in (("beginn", "Beginn der Bearbeitung"), ("ende", "Ende der Bearbeitung")):
                if feld not in werte:
                    werte[feld] = self.__dict__.get("_zeiten_vorher", {}).get(feld)
                    continue
                try:
                    werte[feld] = parse_datum(werte[feld])
                except ValueError:
                    raise ValueError(f"{wort}: Datum bitte als TT.MM.JJJJ.")
            if werte["beginn"] and werte["ende"] and werte["ende"] < werte["beginn"]:
                raise ValueError("Das Ende der Bearbeitung liegt vor ihrem Beginn.")
            for nr, link in zip(LZK_NUMMERN, self._verknuepfung):
                werte[f"lzk_online_{nr}"] = link
            werte["lzk_app_stand"] = dict(self.__dict__.get("_app_stand") or {})
            # Steht nicht im Formular: bei eigenen Bausteinen in der Bemerkung aufgegangen,
            # bei App-Zeilen unveraendert (siehe __init__).
            werte["bausteinarbeit"] = self.__dict__.get("_bausteinarbeit", "")

            anzahl = str(werte.pop("lzk_anzahl", "") or "").strip()
            neu = Baustein(**werte)
            vorher = self.__dict__.get("_anzahl_vorher")
            if self.__dict__.get("_app_zeile") or not anzahl:
                neu.lzk_anzahl = vorher
            else:
                # Gespeichert wird die Anzahl nur, wenn sie von der Vorlage abweicht - sonst
                # folgt der Baustein ihr (auch einer spaeteren Aenderung dort).
                n, belegt = int(anzahl), lzk_hoechster_platz(neu)
                if belegt > n:
                    raise ValueError(f"Bei LZK {belegt} steht noch etwas – bitte die Anzahl LZK auf "
                                     f"mindestens {belegt} stellen oder die Einträge dort leeren.")
                neu.lzk_anzahl = None if n == lzk_vorgabe(neu.name, self.__dict__.get("_vorlage_lzk")) else n
            self.result = neu
            self.destroy()
        except ValueError as e:
            messagebox.showerror("Ungültige Eingabe", str(e), parent=self)


class NotenspiegelDialog(tk.Toplevel):
    """Einstellungen -> Notenspiegel für LZK: Prozent-Untergrenze je Note, daneben die
    Punktgrenzen fuer eine Beispiel-Gesamtpunktzahl (wie die Excel-Tabelle).
    `result` ist danach ein Notenspiegel oder None (abgebrochen)."""

    def __init__(self, parent, notenspiegel=None, max_punkte="22"):
        super().__init__(parent)
        self.title("Notenspiegel für LZK")
        self.resizable(False, False)
        self.result = None
        self.transient(parent)
        self.grab_set()
        sp = notenspiegel or Notenspiegel()

        ttk.Label(self, text=(
            "Aus erreichten und maximalen Punkten einer LZK rechnet die Anwendung Prozent und\n"
            "Note aus. Die Note ist nur eine interne Notiz: Punkte, Prozent und Note werden nie\n"
            "hochgeladen – zum Server gehen weiterhin nur die Flammen. Gilt für diese Arbeitsdatei."),
            justify="left", foreground="#555").grid(row=0, column=0, columnspan=3, sticky="w", padx=10, pady=(10, 8))

        oben = ttk.Frame(self)
        oben.grid(row=1, column=0, columnspan=3, sticky="w", padx=10)
        ttk.Label(oben, text="Gesamtpunktzahl (Beispiel):").grid(row=0, column=0, sticky="e")
        self.max_var = tk.StringVar(value=max_punkte)
        ttk.Entry(oben, textvariable=self.max_var, width=7).grid(row=0, column=1, sticky="w", padx=6)
        ttk.Label(oben, text="Punktgrenzen runden:").grid(row=1, column=0, sticky="e", pady=(4, 0))
        self._runden_je_text = {t: k for k, t in NOTEN_RUNDEN.items()}
        self.runden_var = tk.StringVar(value=NOTEN_RUNDEN.get(sp.runden, NOTEN_RUNDEN[NOTEN_RUNDEN_STANDARD]))
        ttk.Combobox(oben, textvariable=self.runden_var, values=list(NOTEN_RUNDEN.values()),
                     state="readonly", width=40).grid(row=1, column=1, sticky="w", padx=6, pady=(4, 0))

        tabelle = ttk.Frame(self)
        tabelle.grid(row=2, column=0, columnspan=3, sticky="w", padx=10, pady=(10, 0))
        for spalte, text in enumerate(("Note", "Prozent-Untergrenze", "Punkte-Untergrenze")):
            ttk.Label(tabelle, text=text, font=("", 10, "bold")).grid(row=0, column=spalte, sticky="w", padx=6)
        self.grenzen_vars = {}
        self._punkte_labels = {}
        for i, note in enumerate(NOTEN, start=1):
            ttk.Label(tabelle, text=note).grid(row=i, column=0, sticky="w", padx=6, pady=1)
            var = tk.StringVar(value=str(sp.grenzen.get(note, NOTENSPIEGEL_STANDARD[note])))
            # Die 6 beginnt immer bei 0 - sonst bekaeme ein Ergebnis gar keine Note.
            e = ttk.Entry(tabelle, textvariable=var, width=10, state="disabled" if note == NOTEN[-1] else "normal")
            e.grid(row=i, column=1, sticky="w", padx=6, pady=1)
            self.grenzen_vars[note] = var
            lbl = ttk.Label(tabelle, text="", width=10)
            lbl.grid(row=i, column=2, sticky="w", padx=6, pady=1)
            self._punkte_labels[note] = lbl
            var.trace_add("write", lambda *_: self._vorschau())
        self.max_var.trace_add("write", lambda *_: self._vorschau())
        self.runden_var.trace_add("write", lambda *_: self._vorschau())

        self.fehler = ttk.Label(self, text="", foreground="#b3261e")
        self.fehler.grid(row=3, column=0, columnspan=3, sticky="w", padx=10, pady=(6, 0))

        btns = ttk.Frame(self)
        btns.grid(row=4, column=0, columnspan=3, pady=10)
        ttk.Button(btns, text="Standard wiederherstellen", command=self._standard).pack(side="left", padx=4)
        ttk.Button(btns, text="Übernehmen", command=self._uebernehmen).pack(side="left", padx=4)
        ttk.Button(btns, text="Abbrechen", command=self.destroy).pack(side="left", padx=4)
        self.bind("<Return>", lambda e: self._uebernehmen())
        self.bind("<Escape>", lambda e: self.destroy())
        self._vorschau()
        fenster_ins_bild(self, parent)

    def _spiegel(self) -> Notenspiegel:
        return Notenspiegel(grenzen={n: v.get().strip() for n, v in self.grenzen_vars.items()},
                            runden=self._runden_je_text.get(self.runden_var.get(), NOTEN_RUNDEN_STANDARD))

    def _vorschau(self):
        """Punkte-Untergrenzen fuer die Beispiel-Punktzahl - oder der Fehler."""
        sp = self._spiegel()
        try:
            tabelle = notenspiegel_tabelle(sp, 1)   # prueft die Grenzen
            fehler = ""
        except ValueError as e:
            tabelle, fehler = None, str(e)
        # Die Beispiel-Punktzahl ist nur fuer die Vorschau - sie wird nicht gespeichert.
        try:
            m = zahl_lesen(self.max_var.get())
        except ValueError:
            m = None
        if tabelle and not (m and m > 0):
            fehler = "Gesamtpunktzahl (Beispiel): bitte eine Zahl größer als 0 – nur für die Vorschau."
        if tabelle and m and m > 0:
            for note, _grenze, punkte in notenspiegel_tabelle(sp, m):
                text = zahl_text(punkte) if sp.runden == "genau" else f"{float(punkte):.1f}".replace(".", ",")
                self._punkte_labels[note].config(text=text)
        else:
            for lbl in self._punkte_labels.values():
                lbl.config(text="")
        self.fehler.config(text=fehler)

    def _standard(self):
        for note, var in self.grenzen_vars.items():
            var.set(NOTENSPIEGEL_STANDARD[note])
        self.runden_var.set(NOTEN_RUNDEN[NOTEN_RUNDEN_STANDARD])

    def _uebernehmen(self):
        sp = self._spiegel()
        try:
            notenspiegel_werte(sp)
        except ValueError as e:
            messagebox.showerror("Notenspiegel unvollständig", str(e), parent=self)
            return
        self.result = sp
        self.destroy()


class SchuelerDialog(tk.Toplevel):
    """Formular zum Anlegen einer neuen Schülerin / eines neuen Schülers."""

    def __init__(self, parent, vorhandene_namen):
        super().__init__(parent)
        self.title("Schüler:in hinzufügen")
        self.resizable(False, False)
        self.result = None
        self.vorhandene_namen = vorhandene_namen
        self.transient(parent)
        self.grab_set()

        self.vorname = tk.StringVar()
        self.nachname = tk.StringVar()
        self.kursung = tk.StringVar(value="")
        self.jahrgang = tk.StringVar()

        ttk.Label(self, text="Vorname").grid(row=0, column=0, sticky="e", padx=8, pady=4)
        e1 = ttk.Entry(self, textvariable=self.vorname, width=24)
        e1.grid(row=0, column=1, padx=8, pady=4)
        ttk.Label(self, text="Nachname").grid(row=1, column=0, sticky="e", padx=8, pady=4)
        ttk.Entry(self, textvariable=self.nachname, width=24).grid(row=1, column=1, padx=8, pady=4)
        ttk.Label(self, text="Kursung").grid(row=2, column=0, sticky="e", padx=8, pady=4)
        ttk.Combobox(self, textvariable=self.kursung, values=KURSUNG_OPTIONEN,
                     width=21, state="readonly").grid(row=2, column=1, padx=8, pady=4, sticky="w")
        ttk.Label(self, text="Jahrgangsstufe").grid(row=3, column=0, sticky="e", padx=8, pady=4)
        ttk.Entry(self, textvariable=self.jahrgang, width=24).grid(row=3, column=1, padx=8, pady=4)

        btns = ttk.Frame(self)
        btns.grid(row=4, column=0, columnspan=2, pady=10)
        ttk.Button(btns, text="Anlegen", command=self._anlegen).pack(side="left", padx=4)
        ttk.Button(btns, text="Abbrechen", command=self.destroy).pack(side="left", padx=4)

        e1.focus_set()
        self.bind("<Return>", lambda e: self._anlegen())
        self.bind("<Escape>", lambda e: self.destroy())

    def _anlegen(self):
        vn = self.vorname.get().strip()
        nn = self.nachname.get().strip()
        if not vn or not nn:
            messagebox.showwarning("Fehlt", "Bitte Vor- und Nachnamen angeben.", parent=self)
            return
        voller_name = f"{vn} {nn}"
        if voller_name in self.vorhandene_namen:
            messagebox.showwarning("Schon vorhanden", f"„{voller_name}“ steht schon in der Liste.", parent=self)
            return
        jahrgang = None
        if self.jahrgang.get().strip():
            try:
                jahrgang = int(self.jahrgang.get().strip())
            except ValueError:
                messagebox.showwarning("Ungültig", "Jahrgangsstufe muss eine Zahl sein.", parent=self)
                return
        self.result = Student(vorname=vn, nachname=nn, kursung=self.kursung.get(), jahrgangsstufe=jahrgang)
        self.destroy()


class LzkSendenDialog(tk.Toplevel):
    """Zeigt vor dem Schreiben genau, was sich auf dem Server aendern wuerde --
    jede Zeile einzeln, statt nur eine Anzahl.

    `aenderungen` mischt beide Arten: Termine von App-Zeilen (Lerntheken-LZK, nur
    das Datum) und Auftraege aus lt_freie_lzk_senden ("art" anlegen/aendern)."""

    def __init__(self, parent, aenderungen, uebersprungen, klasse, vergangen_text=""):
        super().__init__(parent)
        self.title("LZK-Termine zum Server schicken")
        self.result = None
        self.transient(parent)
        self.grab_set()

        ttk.Label(self, text=f"Tandem {klasse} — {len(aenderungen)} Termin(e) "
                             f"werden auf dem Server eingetragen:",
                  font=("", 11, "bold")).pack(anchor="w", padx=10, pady=(10, 6))

        rahmen = ttk.Frame(self)
        rahmen.pack(fill="both", expand=True, padx=10)
        spalten = ("lerntheke", "typ", "alt", "neu")
        tabelle = ttk.Treeview(rahmen, columns=spalten, show="tree headings", height=14)
        tabelle.heading("#0", text="Person")
        for key, text, breite in (("lerntheke", "Lerntheke / Baustein", 220), ("typ", "LZK", 70),
                                  ("alt", "auf dem Server", 170), ("neu", "neu", 170)):
            tabelle.heading(key, text=text)
            tabelle.column(key, width=breite)
        tabelle.column("#0", width=160)

        def zelle(datum, erg=None):
            teile = [fmt_datum(datum) or "—"]
            if erg is not None:
                teile.append(LZK_ERGEBNIS_TEXT.get(erg, erg) if erg else "nicht bewertet")
            return " · ".join(teile)

        for i, a in enumerate(aenderungen):
            art = a.get("art")
            if art == "anlegen":
                werte = (f"{a['titel']} (neu)", a["typ"], "— neu anlegen —",
                         zelle(a["neu"], a["neu_erg"] or None))
            elif art == "aendern":
                mit_erg = "status" in a["felder"]
                werte = (a["titel"], a["typ"], zelle(a["alt"], a["alt_erg"] if mit_erg else None),
                         zelle(a["neu"], a["neu_erg"] if mit_erg else None))
            else:
                werte = (a["titel"], a["typ"], fmt_datum(a["alt"]) or "—", fmt_datum(a["neu"]))
            tabelle.insert("", "end", iid=str(i), text=a["person"], values=werte)
        sb = ttk.Scrollbar(rahmen, command=tabelle.yview)
        tabelle.config(yscrollcommand=sb.set)
        tabelle.pack(side="left", fill="both", expand=True)
        sb.pack(side="right", fill="y")

        if uebersprungen:
            text = "\n".join(f"• {u['person']}: {u['titel']} ({u['typ']}) — {u['grund']}"
                             for u in uebersprungen[:6])
            if len(uebersprungen) > 6:
                text += f"\n… und {len(uebersprungen) - 6} weitere"
            hinweis = ttk.LabelFrame(self, text="Bleibt unveraendert", padding=6)
            hinweis.pack(fill="x", padx=10, pady=(8, 0))
            ttk.Label(hinweis, text=text, justify="left", foreground="#555").pack(anchor="w")

        erklaerung = ("Lerntheken-LZK: nur das Datum – Status und Flammen bleiben.\n"
                      "Eigene Bausteine werden zu freien Mathe-LZK (Titel = Baustein, LZK 1 = Basis,\n"
                      "LZK 2 = Aufbau, LZK 3/4 ohne Typ). Was online geändert wurde, wird nicht überschrieben.")
        if vergangen_text:
            erklaerung += "\n" + vergangen_text
        ttk.Label(self, text=erklaerung, foreground="#555", justify="left",
                  wraplength=640).pack(anchor="w", padx=10, pady=(8, 0))

        btns = ttk.Frame(self)
        btns.pack(pady=10)
        ttk.Button(btns, text="Termine senden", command=self._senden).pack(side="left", padx=4)
        ttk.Button(btns, text="Abbrechen", command=self.destroy).pack(side="left", padx=4)
        self.bind("<Escape>", lambda e: self.destroy())

    def _senden(self):
        self.result = True
        self.destroy()


class TalkDialog(tk.Toplevel):
    """Einen Mathe-Talk bewerten (und beim gehaltenen Talk das Thema schaerfen).

    Aendert nur die Liste hier. Zum Server geht es erst ueber
    "⟳ Synchronisieren" (oder Einzelne Schritte -> Mathe-Talk-Bewertungen hochladen…).
    """

    def __init__(self, parent, talk: MatheTalk, person: str):
        super().__init__(parent)
        self.title(f"{talk.format or 'Mathe-Talk'} bewerten")
        self.resizable(False, False)
        self.result = None
        self.transient(parent)
        self.grab_set()
        self.talk = talk

        info = (f"{person} · {TALK_ROLLEN_TEXT.get(talk.rolle, talk.rolle)}\n"
                f"{fmt_datum(talk.datum)} {talk.uhrzeit}".strip())
        if talk.format:
            # Anderes Format statt "Talk" (2026-12-03): Bewertung wie beim Talk.
            info = (f"{talk.format}" + ("" if talk_zaehlt(talk) else " · zählt nicht als Mathe-Talk")
                    + "\n" + info)
        if talk.mit:
            info += f"\n{'bei' if talk.rolle == 'zugehoert' else 'mit'} {talk.mit}"
        ttk.Label(self, text=info, justify="left").grid(row=0, column=0, columnspan=2,
                                                      sticky="w", padx=8, pady=(8, 6))
        zeile = 1
        ttk.Label(self, text="Thema").grid(row=zeile, column=0, sticky="e", padx=8, pady=4)
        self.v_thema = tk.StringVar(value=talk.thema)
        thema = ttk.Entry(self, textvariable=self.v_thema, width=40)
        thema.grid(row=zeile, column=1, sticky="w", padx=8, pady=4)
        if talk.rolle != "gehalten":
            # Das Thema gehoert zur Buchung; geschaerft wird es am gehaltenen Talk.
            thema.config(state="disabled")
        zeile += 1

        ttk.Label(self, text="Bewertung").grid(row=zeile, column=0, sticky="e", padx=8, pady=4)
        self._status_texte = [TALK_STATUS_TEXT[w] for w in TALK_STATUS_WERTE]
        self.v_status = tk.StringVar(value=TALK_STATUS_TEXT.get(talk.status, self._status_texte[0]))
        cb_status = ttk.Combobox(self, textvariable=self.v_status, values=self._status_texte,
                                 state="readonly", width=24)
        cb_status.grid(row=zeile, column=1, sticky="w", padx=8, pady=4)
        cb_status.bind("<<ComboboxSelected>>", self._status_gewaehlt)
        zeile += 1

        ttk.Label(self, text="Flammen").grid(row=zeile, column=0, sticky="e", padx=8, pady=4)
        self.v_flammen = tk.StringVar(value=str(talk.flammen or 0))
        cb_flammen = ttk.Combobox(self, textvariable=self.v_flammen,
                                  values=[str(n) for n in range(talk.max_flammen + 1)],
                                  state="readonly", width=6)
        cb_flammen.grid(row=zeile, column=1, sticky="w", padx=8, pady=4)
        cb_flammen.bind("<<ComboboxSelected>>", self._flammen_gewaehlt)
        zeile += 1

        ttk.Label(self, text="Emoji").grid(row=zeile, column=0, sticky="e", padx=8, pady=4)
        self.v_emoji = tk.StringVar(value=talk.emoji or "")
        ttk.Combobox(self, textvariable=self.v_emoji, values=TALK_EMOJIS,
                     state="readonly", width=6).grid(row=zeile, column=1, sticky="w", padx=8, pady=4)
        zeile += 1

        ttk.Label(self, text="Bemerkung\n(nur hier)").grid(row=zeile, column=0, sticky="ne", padx=8, pady=4)
        self.t_bem = tk.Text(self, width=40, height=4, wrap="word")
        self.t_bem.grid(row=zeile, column=1, sticky="w", padx=8, pady=4)
        self.t_bem.insert("1.0", talk.bemerkung or "")
        self.t_bem.bind("<Return>", BausteinDialog._zeilenumbruch)
        zeile += 1

        ttk.Label(self, text="Eine Flamme setzt „✓ ok“ (hat stattgefunden). „Noch nicht bewertet“ wird nie hochgeladen.",
                  foreground="#555").grid(row=zeile, column=0, columnspan=2, sticky="w", padx=8)
        zeile += 1
        btns = ttk.Frame(self)
        btns.grid(row=zeile, column=0, columnspan=2, pady=10)
        ttk.Button(btns, text="Übernehmen", command=self._uebernehmen).pack(side="left", padx=4)
        ttk.Button(btns, text="Abbrechen", command=self.destroy).pack(side="left", padx=4)
        self.bind("<Return>", lambda e: self._uebernehmen())
        self.bind("<Escape>", lambda e: self.destroy())

    def _flammen_gewaehlt(self, _e=None):
        # Eine Flamme heisst: hat stattgefunden - der Status springt mit (wie in der App).
        try:
            n = int(self.v_flammen.get() or 0)
        except ValueError:
            n = 0
        if n > 0:
            self.v_status.set(TALK_STATUS_TEXT["erledigt"])

    def _status_gewaehlt(self, _e=None):
        # "Noch nicht bewertet" und "✗ nicht ok" tragen keine Flammen.
        if self.v_status.get() != TALK_STATUS_TEXT["erledigt"]:
            self.v_flammen.set("0")

    def _uebernehmen(self):
        t = self.talk
        status = TALK_STATUS_WERTE[self._status_texte.index(self.v_status.get())]
        try:
            flammen = int(self.v_flammen.get() or 0)
        except ValueError:
            flammen = 0
        status, flammen = talk_ergebnis(status, flammen, t.max_flammen)
        self.result = {
            "status": status,
            "flammen": flammen,
            "emoji": self.v_emoji.get() if self.v_emoji.get() in TALK_EMOJIS else "",
            "bemerkung": self.t_bem.get("1.0", "end").rstrip("\n"),
            "thema": self.v_thema.get().strip() if t.rolle == "gehalten" else t.thema,
        }
        self.destroy()


class TalkHochladenDialog(tk.Toplevel):
    """Zeigt vor dem Hochladen jede Aenderung einzeln: hier und online."""

    def __init__(self, parent, auftraege: list, klasse: str):
        super().__init__(parent)
        self.title("Mathe-Talk-Bewertungen hochladen")
        self.result = None
        self.transient(parent)
        self.grab_set()

        ttk.Label(self, text=f"Tandem {klasse} — {len(auftraege)} Änderung(en) gehen zum Server:",
                  font=("", 11, "bold")).pack(anchor="w", padx=10, pady=(10, 6))
        rahmen = ttk.Frame(self)
        rahmen.pack(fill="both", expand=True, padx=10)
        tabelle = ttk.Treeview(rahmen, columns=("talk", "was", "online", "hier"),
                               show="tree headings", height=14)
        tabelle.heading("#0", text="Person")
        for key, text, breite in (("talk", "Talk", 240), ("was", "", 80),
                                  ("online", "online", 150), ("hier", "neu", 150)):
            tabelle.heading(key, text=text)
            tabelle.column(key, width=breite)
        tabelle.column("#0", width=150)

        def bew(werte):
            if not werte or not werte.get("status"):
                return "—"
            t = MatheTalk(status=werte["status"], flammen=werte.get("flammen") or 0,
                          emoji=werte.get("emoji") or "")
            return talk_bewertung_text(t)

        for i, (student, t, was, hier, online) in enumerate(auftraege):
            talk = f"{fmt_datum(t.datum)} {talk_titel(t)} ({TALK_ROLLEN_TEXT.get(t.rolle, t.rolle)})"
            if was == "bewertung":
                werte = (talk, "Bewertung", bew(online), bew(hier))
            else:
                werte = (talk, "Thema", online or "—", hier)
            tabelle.insert("", "end", iid=str(i), text=student.voller_name, values=werte)
        sb = ttk.Scrollbar(rahmen, command=tabelle.yview)
        tabelle.config(yscrollcommand=sb.set)
        tabelle.pack(side="left", fill="both", expand=True)
        sb.pack(side="right", fill="y")

        ttk.Label(self, text="Nur, was hier seit dem letzten Abruf geändert wurde. "
                             "Was online inzwischen anders steht, wird damit überschrieben.",
                  foreground="#555", wraplength=640, justify="left").pack(anchor="w", padx=10, pady=(8, 0))
        btns = ttk.Frame(self)
        btns.pack(pady=10)
        ttk.Button(btns, text="Hochladen", command=self._ok).pack(side="left", padx=4)
        ttk.Button(btns, text="Abbrechen", command=self.destroy).pack(side="left", padx=4)
        self.bind("<Escape>", lambda e: self.destroy())

    def _ok(self):
        self.result = True
        self.destroy()


class HjZusammenfassungDialog(tk.Toplevel):
    """Halbjahres-Zusammenfassung einer Person, mit HJ-Note.

    Die Note wird beim Halbjahreswechsel im Fenster und beim Schliessen
    uebernommen (`bei_note(hj, note)`) -- es gibt keinen Weg, eine getippte
    Note versehentlich zu verwerfen.
    """

    def __init__(self, parent, student: Student, bei_note):
        super().__init__(parent)
        self.title(f"Zusammenfassung – {student.voller_name}")
        self.transient(parent)
        self.grab_set()
        self.student = student
        self.bei_note = bei_note
        self._hj = halbjahr_fuer_datum()

        oben = ttk.Frame(self, padding=(10, 10, 10, 4))
        oben.pack(fill="x")
        ttk.Label(oben, text="Halbjahr").pack(side="left")
        self.v_hj = tk.StringVar(value=self._hj)
        auswahl = ttk.Combobox(oben, textvariable=self.v_hj, values=hj_auswahl(student),
                               state="readonly", width=10)
        auswahl.pack(side="left", padx=(6, 18))
        auswahl.bind("<<ComboboxSelected>>", lambda e: self._halbjahr_gewechselt())
        ttk.Label(oben, text="HJ-Note").pack(side="left")
        self.v_note = tk.StringVar(value=hj_note_von(student, self._hj))
        self.e_note = ttk.Entry(oben, textvariable=self.v_note, width=8)
        self.e_note.pack(side="left", padx=6)

        rahmen = ttk.Frame(self, padding=(10, 0))
        rahmen.pack(fill="both", expand=True)
        self.feld = tk.Text(rahmen, width=90, height=28, wrap="word")
        self.feld.pack(side="left", fill="both", expand=True)
        sb = ttk.Scrollbar(rahmen, command=self.feld.yview)
        sb.pack(side="right", fill="y")
        self.feld.config(yscrollcommand=sb.set)

        btns = ttk.Frame(self, padding=10)
        btns.pack(fill="x")
        ttk.Button(btns, text="Text kopieren", command=self._kopieren).pack(side="left")
        ttk.Button(btns, text="Schließen", command=self._schliessen).pack(side="right")
        self.protocol("WM_DELETE_WINDOW", self._schliessen)
        self.bind("<Escape>", lambda e: self._schliessen())
        self._fuellen()
        self.e_note.focus_set()

    def _note_uebernehmen(self):
        note = self.v_note.get().strip()
        if note != hj_note_von(self.student, self._hj):
            self.bei_note(self._hj, note)

    def _halbjahr_gewechselt(self):
        self._note_uebernehmen()
        self._hj = self.v_hj.get()
        self.v_note.set(hj_note_von(self.student, self._hj))
        self._fuellen()

    def _text(self) -> str:
        return hj_zusammenfassung_text(self.student, hj_zusammenfassung(self.student, self._hj))

    def _fuellen(self):
        self.feld.config(state="normal")
        self.feld.delete("1.0", "end")
        self.feld.insert("1.0", self._text())
        self.feld.config(state="disabled")

    def _kopieren(self):
        # Die Note aus dem Feld zaehlt, auch wenn sie gerade erst getippt wurde.
        self._note_uebernehmen()
        self._fuellen()
        self.clipboard_clear()
        self.clipboard_append(self._text())

    def _schliessen(self):
        self._note_uebernehmen()
        self.destroy()


class SyncDialog(tk.Toplevel):
    """Vorschau beim Synchronisieren: was hereinkommt, was hinausgeht, was offen ist.

    `posten` sind dicts {"gruppe", "person", "text", "an"}; `hinweise` sind nur zum
    Lesen. `result` ist danach die Menge der gewaehlten Indizes (oder None bei Abbruch).
    Geloescht wird nur Angehaktes (seit 2026-12-09: "🗑 Online gelöscht" und "online löschen").
    LZK aus OSKlar ohne Baustein fragt vorher LzkZuordnenDialog einzeln ab.
    """

    GRUPPEN = (("herein", "⬇ Kommt in diese Liste"), ("weg", "🗑 Online gelöscht – hier auch löschen"),
               ("raus", "⬆ Geht zum Server"))

    def __init__(self, parent, posten: list, hinweise: list, klasse: str, abruf_text: str):
        super().__init__(parent)
        self.title("Synchronisieren")
        self.result = None
        self.transient(parent)
        self.grab_set()
        self.posten = posten
        self.an = {i for i, p in enumerate(posten) if p.get("an", True)}

        ttk.Label(self, text=f"Tandem {klasse} — abgerufen ist schon alles. "
                             "Noch zu bestätigen:" if posten else
                             f"Tandem {klasse} — alles abgerufen, nichts weiter zu bestätigen.",
                  font=("", 11, "bold")).pack(anchor="w", padx=10, pady=(10, 4))
        # Der Abruf-Bericht kann lang sein (Listen je Person) -- in einem kleinen,
        # scrollbaren Feld, sonst rutschen die Knoepfe unter den Bildschirmrand.
        bericht = ttk.Frame(self)
        bericht.pack(fill="x", padx=10)
        feld = tk.Text(bericht, height=5, width=100, wrap="word", relief="flat",
                       foreground="#555", background=self.cget("background"))
        feld.insert("1.0", abruf_text)
        feld.config(state="disabled")
        feld.pack(side="left", fill="x", expand=True)
        sb_bericht = ttk.Scrollbar(bericht, command=feld.yview)
        sb_bericht.pack(side="right", fill="y")
        feld.config(yscrollcommand=sb_bericht.set)

        rahmen = ttk.Frame(self)
        rahmen.pack(fill="both", expand=True, padx=10, pady=6)
        self.baum = ttk.Treeview(rahmen, columns=("text",), show="tree headings", height=14)
        self.baum.heading("#0", text="☑ Person")
        self.baum.heading("text", text="Was")
        self.baum.column("#0", width=230)
        self.baum.column("text", width=620)
        sb = ttk.Scrollbar(rahmen, command=self.baum.yview)
        self.baum.config(yscrollcommand=sb.set)
        self.baum.pack(side="left", fill="both", expand=True)
        sb.pack(side="right", fill="y")
        for gruppe, titel in self.GRUPPEN:
            zeilen = [(i, p) for i, p in enumerate(posten) if p["gruppe"] == gruppe]
            if not zeilen:
                continue
            self.baum.insert("", "end", iid=gruppe, text=f"{titel} ({len(zeilen)})", open=True)
            for i, p in zeilen:
                self.baum.insert(gruppe, "end", iid=str(i), text=self._marke(i) + p["person"],
                                 values=(p.get("text", ""),))
        if hinweise:
            self.baum.insert("", "end", iid="hinweise",
                             text=f"ℹ Nicht automatisch – bitte ansehen ({len(hinweise)})", open=False)
            for j, h in enumerate(hinweise):
                self.baum.insert("hinweise", "end", iid=f"h{j}", text=h[0], values=(h[1],))
        self.baum.bind("<Button-1>", self._klick)
        self.baum.bind("<space>", lambda e: self._umschalten(self.baum.focus()))

        ttk.Label(self, text="Ein Klick auf ☑/☐ wählt an oder ab. Gelöscht wird nur, was angehakt ist – "
                             "vorausgewählt nur, wenn dabei nichts verloren geht.",
                  foreground="#555", wraplength=860, justify="left").pack(anchor="w", padx=10)
        btns = ttk.Frame(self)
        btns.pack(pady=10)
        self.btn_ok = ttk.Button(btns, text="Ausgewählte übernehmen", command=self._ok)
        self.btn_ok.pack(side="left", padx=4)
        ttk.Button(btns, text="Schließen" if not posten else "Nichts davon",
                   command=self.destroy).pack(side="left", padx=4)
        if not posten:
            self.btn_ok.config(state="disabled")
        self.bind("<Escape>", lambda e: self.destroy())

    def _marke(self, i) -> str:
        return "☑ " if i in self.an else "☐ "

    def _umschalten(self, iid):
        if not iid or not str(iid).isdigit():
            return
        i = int(iid)
        self.an.symmetric_difference_update({i})
        self.baum.item(str(i), text=self._marke(i) + self.posten[i]["person"])

    def _klick(self, event):
        # Nur ein Klick in die erste Spalte (☑/☐ + Person) schaltet um.
        if self.baum.identify_column(event.x) == "#0":
            self._umschalten(self.baum.identify_row(event.y))

    def _ok(self):
        self.result = set(self.an)
        self.destroy()


class LzkZuordnenDialog(tk.Toplevel):
    """Beim Synchronisieren: jede LZK aus OSKlar, die noch zu keinem Baustein gehoert,
    EINZELN - ob, in welchen Baustein und an welche LZK (Nutzerwunsch 2026-11-04;
    vorher stand sie mit einem Vorschlag, schon angehakt, in der Vorschau, und der
    Platz war fest: Basis/frei -> LZK 1, Aufbau -> LZK 2).

    Den Ablauf haelt `ablauf` (LzkFragen): jede Antwort wirkt sofort, "‹ Zurück" nimmt
    sie zurueck. Vorausgewaehlt ist der Vorschlag; ohne Vorschlag ist nichts gewaehlt und
    "Zuordnen" erst nach einer Wahl moeglich. Schliessen/"Rest später" = die uebrigen
    diesmal nicht (das naechste Synchronisieren fragt wieder)."""

    HINWEIS_PLATZ = {
        "gleich": "Derselbe Termin steht schon da – die LZK wird nur verknüpft.",
        "verschoben": "Dieselbe LZK, nur verlegt: der Termin kommt aus OSKlar, die Bemerkung bleibt.",
        "belegt": "⚠ Hier steht eine andere LZK. Ihr Stand (Datum, Punkte/Note, Ergebnis, Bemerkung) "
                  "wandert in die Bemerkung des Bausteins – verloren geht nichts.",
    }

    def __init__(self, parent, ablauf):
        super().__init__(parent)
        self.title("LZK aus OSKlar zuordnen")
        self.transient(parent)
        self.grab_set()
        self.ablauf = ablauf
        self._opts = []
        self._plaetze = {}

        kopf = ttk.Frame(self)
        kopf.pack(fill="x", padx=12, pady=(10, 2))
        self.lbl_person = ttk.Label(kopf, font=("", 13, "bold"))
        self.lbl_person.pack(side="left")
        self.lbl_fortschritt = ttk.Label(kopf, foreground="#555")
        self.lbl_fortschritt.pack(side="right")
        self.lbl_lzk = ttk.Label(self, font=("", 11), wraplength=660, justify="left")
        self.lbl_lzk.pack(anchor="w", padx=12)
        self.lbl_vorschlag = ttk.Label(self, foreground="#555", wraplength=660, justify="left")
        self.lbl_vorschlag.pack(anchor="w", padx=12, pady=(2, 6))

        rb = ttk.LabelFrame(self, text="In welchen Baustein?", padding=8)
        rb.pack(fill="x", padx=12, pady=4)
        self.baustein_var = tk.StringVar()
        self.baustein_box = ttk.Combobox(rb, textvariable=self.baustein_var, state="readonly", width=74)
        self.baustein_box.pack(fill="x")
        self.baustein_box.bind("<<ComboboxSelected>>", lambda e: self._baustein_gewaehlt())
        self.neu_rahmen = ttk.Frame(rb)
        ttk.Label(self.neu_rahmen, text="Name des neuen Bausteins:").pack(side="left")
        self.neu_var = tk.StringVar()
        ttk.Entry(self.neu_rahmen, textvariable=self.neu_var, width=40).pack(
            side="left", padx=(6, 0), fill="x", expand=True)
        self.neu_var.trace_add("write", lambda *a: self._ok_zustand())

        rp = ttk.LabelFrame(self, text="An welche LZK?", padding=8)
        rp.pack(fill="x", padx=12, pady=4)
        self.platz_var = tk.IntVar(value=0)
        self.platz_knoepfe = {}
        for nr in LZK_NUMMERN:
            k = ttk.Radiobutton(rp, text=f"LZK {nr}", variable=self.platz_var, value=nr,
                                command=self._platz_gewaehlt)
            k.pack(anchor="w")
            self.platz_knoepfe[nr] = k
        self.lbl_platz = ttk.Label(rp, foreground="#555", wraplength=640, justify="left")
        self.lbl_platz.pack(anchor="w", pady=(4, 0))

        btns = ttk.Frame(self)
        btns.pack(fill="x", padx=12, pady=(8, 4))
        self.btn_zurueck = ttk.Button(btns, text="‹ Zurück", command=self._zurueck)
        self.btn_zurueck.pack(side="left")
        ttk.Button(btns, text="Diesmal nicht", command=self._diesmal_nicht).pack(side="left", padx=(6, 0))
        ttk.Button(btns, text="Nie zuordnen", command=self._nie).pack(side="left", padx=(6, 0))
        self.btn_ok = ttk.Button(btns, text="✓ Zuordnen", command=self._zuordnen)
        self.btn_ok.pack(side="right")
        unten = ttk.Frame(self)
        unten.pack(fill="x", padx=12, pady=(0, 10))
        self.lbl_nie = ttk.Label(unten, foreground="#555", wraplength=500, justify="left")
        self.lbl_nie.pack(side="left")
        ttk.Button(unten, text="Rest später", command=self.destroy).pack(side="right")
        self.bind("<Return>", lambda e: self._zuordnen())
        self.bind("<Escape>", lambda e: self.destroy())
        self._zeigen()
        if self.winfo_exists():
            fenster_ins_bild(self, parent)

    @staticmethod
    def _lzk_text(z) -> str:
        erg = LZK_ERGEBNIS_TEXT.get(z["ergebnis"], z["ergebnis"]) if z["ergebnis"] else "noch nicht bewertet"
        if z["lerntheke"]:
            art = f"{z['typ']}-LZK der Lerntheke"
        else:
            art = "freie LZK" + (f" ({z['typ']})" if z["typ"] in ("Basis", "Aufbau") else "")
        return f"„{z['titel']}“ · {art} · am {fmt_datum(z['datum'])} (Halbjahr {z['halbjahr']}) · online: {erg}"

    def _zeigen(self):
        frage = self.ablauf.aktuell()
        if frage is None:
            self.destroy()
            return
        st, z = frage
        self.lbl_person.config(text=st.voller_name)
        self.lbl_fortschritt.config(text=f"LZK {self.ablauf.index + 1} von {len(self.ablauf.fragen)}")
        self.lbl_lzk.config(text=self._lzk_text(z))
        ziel, platz = self.ablauf.vorschlag()
        self.lbl_vorschlag.config(text=f"Vorschlag: {lzk_ziel_text(ziel)}, LZK {platz}" if ziel else
                                  "Kein passender Baustein gefunden – bitte wählen (oder einen neuen anlegen).")
        self._opts = lzk_baustein_optionen(st, z)
        self.baustein_box.config(values=[t for t, _ in self._opts])
        idx = -1
        if ziel and ziel[0] == "baustein":
            idx = next((i for i, (_, o) in enumerate(self._opts) if o[0] == "baustein" and o[1] is ziel[1]), -1)
        elif ziel and ziel[0] == "neu":
            idx = 0
        self.neu_var.set(ziel[1] if ziel and ziel[0] == "neu" else z["neuer_name"])
        if idx >= 0:
            self.baustein_box.current(idx)
        else:
            self.baustein_var.set("")
        self._neu_zeigen()
        self._plaetze_zeigen(platz if ziel else None)
        self.btn_zurueck.config(state="normal" if self.ablauf.beantwortet else "disabled")
        self.lbl_nie.config(text=f"„Nie zuordnen“ gilt für alle LZK zu „{z['titel']}“"
                                 + (" (sie bleiben in der Lerntheken-Zeile)" if z["lerntheke"] else "")
                                 + ". Vergessen: Einzelne Schritte → Gemerkte LZK-Zuordnungen…")
        self.baustein_box.focus_set()

    def _gewaehltes_ziel(self):
        i = self.baustein_box.current()
        if i < 0:
            return None
        ziel = self._opts[i][1]
        return ("neu", self.neu_var.get().strip(), ziel[2]) if ziel[0] == "neu" else ziel

    def _neu_zeigen(self):
        ziel = self._gewaehltes_ziel()
        if ziel and ziel[0] == "neu":
            self.neu_rahmen.pack(fill="x", pady=(6, 0))
        else:
            self.neu_rahmen.pack_forget()

    def _plaetze_zeigen(self, vorwahl=None):
        _, z = self.ablauf.aktuell()
        ziel = self._gewaehltes_ziel()
        if ziel is None:
            self._plaetze = {}
            for nr, k in self.platz_knoepfe.items():
                k.config(text=f"LZK {nr}", state="disabled")
            self.platz_var.set(0)
            self.lbl_platz.config(text="Erst den Baustein wählen.")
            self._ok_zustand()
            return
        b = ziel[1] if ziel[0] == "baustein" else None
        opts = lzk_platz_optionen(b, z, self.ablauf.vorgaben, neuer_name=None if b else ziel[1])
        self._plaetze = {nr: zustand for nr, zustand, _ in opts}
        for nr, zustand, text in opts:
            self.platz_knoepfe[nr].config(text=f"LZK {nr} – {text}",
                                          state="disabled" if zustand == "gesperrt" else "normal")
        if vorwahl is None:
            vorwahl = (lzk_platz_vorschlag(b, z, self.ablauf.vorgaben) if b is not None
                       else (lzk_typ_platz(z) or 1))
        if self._plaetze.get(vorwahl) in (None, "gesperrt"):
            vorwahl = 0
        self.platz_var.set(vorwahl or 0)
        self._platz_gewaehlt()

    def _platz_gewaehlt(self):
        nr = self.platz_var.get()
        if not nr:
            text = "Bitte wählen, an welche LZK." if self._plaetze else "Erst den Baustein wählen."
        else:
            text = self.HINWEIS_PLATZ.get(self._plaetze.get(nr), "")
        self.lbl_platz.config(text=text)
        self._ok_zustand()

    def _bereit(self) -> bool:
        ziel = self._gewaehltes_ziel()
        nr = self.platz_var.get()
        return bool(ziel and (ziel[0] != "neu" or ziel[1]) and nr
                    and self._plaetze.get(nr) not in (None, "gesperrt"))

    def _ok_zustand(self):
        self.btn_ok.config(state="normal" if self._bereit() else "disabled")

    def _baustein_gewaehlt(self):
        self._neu_zeigen()
        self._plaetze_zeigen()

    def _zuordnen(self):
        if not self._bereit():
            self.bell()
            return
        try:
            self.ablauf.zuordnen(self._gewaehltes_ziel(), self.platz_var.get())
        except ValueError as e:
            messagebox.showwarning("LZK zuordnen", str(e), parent=self)
            return
        self._zeigen()

    def _diesmal_nicht(self):
        self.ablauf.diesmal_nicht()
        self._zeigen()

    def _nie(self):
        self.ablauf.nie()
        self._zeigen()

    def _zurueck(self):
        if self.ablauf.zurueck():
            self._zeigen()


class LzkZieleDialog(tk.Toplevel):
    """Gemerkte Zuordnungen online-LZK -> Baustein ansehen und einzelne vergessen
    (dann fragt das Synchronisieren dort wieder nach)."""

    def __init__(self, parent, ziele: dict):
        super().__init__(parent)
        self.title("Gemerkte LZK-Zuordnungen")
        self.transient(parent)
        self.grab_set()
        self.ziele = ziele
        self.geaendert = False
        ttk.Label(self, text="So ordnet das Synchronisieren LZK aus OSKlar vor (je Lerntheke bzw. Thema):",
                  justify="left").pack(anchor="w", padx=10, pady=(10, 4))
        rahmen = ttk.Frame(self)
        rahmen.pack(fill="both", expand=True, padx=10)
        self.liste = tk.Listbox(rahmen, height=12, width=70, selectmode="extended", activestyle="none")
        self.liste.pack(side="left", fill="both", expand=True)
        sb = ttk.Scrollbar(rahmen, command=self.liste.yview)
        sb.pack(side="right", fill="y")
        self.liste.config(yscrollcommand=sb.set)
        self._schluessel = []
        self._fuellen()
        btns = ttk.Frame(self)
        btns.pack(fill="x", padx=10, pady=10)
        ttk.Button(btns, text="Markierte vergessen", command=self._vergessen).pack(side="left")
        ttk.Button(btns, text="Schließen", command=self.destroy).pack(side="right")
        self.bind("<Escape>", lambda e: self.destroy())

    def _fuellen(self):
        self.liste.delete(0, "end")
        self._schluessel = sorted(self.ziele, key=lambda k: (self.ziele[k].get("titel") or k).lower())
        for k in self._schluessel:
            v = self.ziele[k]
            ziel = "nie zuordnen" if v.get("name") == LZK_ZIEL_NIE else f"„{v.get('name')}“"
            art = "Lerntheke" if k.startswith("lt:") else "Thema"
            self.liste.insert("end", f"{art} „{v.get('titel') or k.split(':', 1)[-1]}“  →  {ziel}")
        if not self._schluessel:
            self.liste.insert("end", "(noch nichts gemerkt)")

    def _vergessen(self):
        for i in sorted(self.liste.curselection(), reverse=True):
            if i < len(self._schluessel):
                self.ziele.pop(self._schluessel[i], None)
                self.geaendert = True
        self._fuellen()


class VorlageDialog(tk.Toplevel):
    """Bearbeiten der Standard-Bausteinliste, die neue Schüler:innen erhalten - mit der
    Anzahl LZK je Baustein. `result` ist danach die Liste der Namen (None = abgebrochen),
    `anzahl` {Name: Anzahl} fuer die Bausteine, die nicht LZK_ANZAHL_STANDARD haben."""

    def __init__(self, parent, bausteine: list, anzahl=None):
        super().__init__(parent)
        self.title("Standard-Bausteine bearbeiten")
        self.result = None
        self.anzahl = None
        self.transient(parent)
        self.grab_set()
        optionen = [str(n) for n in LZK_ANZAHL_OPTIONEN]

        ttk.Label(self, text="Diese Liste erhält jede neu angelegte Person automatisch. Die Anzahl "
                              "der LZK gilt auch für vorhandene Bausteine gleichen Namens, solange "
                              "dort nichts anderes gewählt ist – ausgefüllte LZK bleiben immer sichtbar.",
                  justify="left", wraplength=410).pack(padx=10, pady=(10, 6), anchor="w")

        rahmen = ttk.Frame(self)
        rahmen.pack(fill="both", expand=True, padx=10)
        self.baum = ttk.Treeview(rahmen, columns=("lzk",), show="tree headings", height=12,
                                 selectmode="browse")
        self.baum.heading("#0", text="Baustein")
        self.baum.heading("lzk", text="LZK")
        self.baum.column("#0", width=320)
        self.baum.column("lzk", width=60, anchor="center", stretch=False)
        self.baum.pack(side="left", fill="both", expand=True)
        sb = ttk.Scrollbar(rahmen, command=self.baum.yview)
        sb.pack(side="right", fill="y")
        self.baum.config(yscrollcommand=sb.set)
        for name in bausteine:
            self.baum.insert("", "end", text=name, values=(str(lzk_vorgabe(name, anzahl)),))
        self.baum.bind("<<TreeviewSelect>>", self._auswahl_geaendert)

        eingabe_zeile = ttk.Frame(self)
        eingabe_zeile.pack(fill="x", padx=10, pady=6)
        self.neu_var = tk.StringVar()
        ttk.Entry(eingabe_zeile, textvariable=self.neu_var).pack(side="left", fill="x", expand=True)
        ttk.Label(eingabe_zeile, text="LZK:").pack(side="left", padx=(6, 2))
        self.neu_anzahl = tk.StringVar(value=str(LZK_ANZAHL_STANDARD))
        ttk.Combobox(eingabe_zeile, textvariable=self.neu_anzahl, values=optionen, width=3,
                     state="readonly").pack(side="left")
        ttk.Button(eingabe_zeile, text="+ Hinzufügen", command=self._hinzufuegen).pack(side="left", padx=(6, 0))

        btn_zeile = ttk.Frame(self)
        btn_zeile.pack(fill="x", padx=10)
        ttk.Button(btn_zeile, text="↑", width=3, command=lambda: self._verschieben(-1)).pack(side="left")
        ttk.Button(btn_zeile, text="↓", width=3, command=lambda: self._verschieben(1)).pack(side="left", padx=4)
        ttk.Button(btn_zeile, text="− Entfernen", command=self._entfernen).pack(side="left")
        # Anzahl LZK des markierten Bausteins.
        self.anzahl_var = tk.StringVar()
        self.anzahl_box = ttk.Combobox(btn_zeile, textvariable=self.anzahl_var, values=optionen, width=3,
                                       state="disabled")
        self.anzahl_box.pack(side="right")
        ttk.Label(btn_zeile, text="Anzahl LZK:").pack(side="right", padx=(0, 4))
        self.anzahl_box.bind("<<ComboboxSelected>>", self._anzahl_gewaehlt)

        abschluss = ttk.Frame(self)
        abschluss.pack(fill="x", padx=10, pady=10)
        ttk.Button(abschluss, text="Speichern", command=self._speichern).pack(side="left")
        ttk.Button(abschluss, text="Abbrechen", command=self.destroy).pack(side="left", padx=6)

        self.bind("<Return>", lambda e: self._hinzufuegen())
        # So gross wie der Inhalt (eine feste Groesse schnitt unten die Knoepfe ab).
        fenster_ins_bild(self, parent)

    def _markiert(self):
        auswahl = self.baum.selection()
        return auswahl[0] if auswahl else None

    def _auswahl_geaendert(self, _=None):
        iid = self._markiert()
        if iid is None:
            self.anzahl_var.set("")
            self.anzahl_box.config(state="disabled")
            return
        self.anzahl_box.config(state="readonly")
        self.anzahl_var.set(str(self.baum.item(iid, "values")[0]))

    def _anzahl_gewaehlt(self, _=None):
        iid = self._markiert()
        if iid is not None and self.anzahl_var.get():
            self.baum.item(iid, values=(self.anzahl_var.get(),))

    def _hinzufuegen(self):
        text = self.neu_var.get().strip()
        if not text:
            return
        self.baum.insert("", "end", text=text, values=(self.neu_anzahl.get() or str(LZK_ANZAHL_STANDARD),))
        self.neu_var.set("")

    def _entfernen(self):
        iid = self._markiert()
        if iid is not None:
            self.baum.delete(iid)
            self._auswahl_geaendert()

    def _verschieben(self, richtung):
        iid = self._markiert()
        if iid is None:
            return
        j = self.baum.index(iid) + richtung
        if j < 0 or j >= len(self.baum.get_children()):
            return
        self.baum.move(iid, "", j)
        self.baum.selection_set(iid)

    def _speichern(self):
        self.result, self.anzahl = [], {}
        for iid in self.baum.get_children():
            name = self.baum.item(iid, "text")
            self.result.append(name)
            n = int(str(self.baum.item(iid, "values")[0]))
            if n != LZK_ANZAHL_STANDARD:
                self.anzahl[name] = n
        self.destroy()


class FreieLzkDialog(tk.Toplevel):
    """Freie Mathe-LZK (online ohne Lerntheke angelegt) den Bausteinen zuordnen.

    Zeigt je zugeordneter LZK, wo sich hier und online unterscheiden, und darunter
    die LZK, die sich nicht zuordnen liessen. Dann die Richtung waehlen - wie bei
    den Kursungen. `result`: None, "server_zu_liste" oder "liste_zu_server".
    """

    def __init__(self, parent, paare: list, offen: list, klasse: str):
        super().__init__(parent)
        self.title("Freie Mathe-LZK zuordnen")
        self.result = None
        self.transient(parent)
        self.grab_set()
        unterschiede = [x for x in paare if not x["gleich"]]
        gleich = len(paare) - len(unterschiede)

        ttk.Label(self,
                  text=f"Tandem {klasse} · Mathe-LZK ohne Lerntheke (online oder aus dieser Liste angelegt).\n"
                       "Zugeordnet wird über die Verknüpfung, die beim Senden entsteht, sonst über\n"
                       "den Titel: Thema der LZK = Name des Bausteins. LZK 2 bekommt eine\n"
                       "Aufbau-LZK, alle anderen LZK 1.",
                  justify="left", wraplength=600).pack(padx=12, pady=(12, 8), anchor="w")
        kopf = f"Zuordnungen mit Unterschied ({len(unterschiede)})"
        if gleich:
            kopf += f" · {gleich} weitere stimmen schon überein"
        ttk.Label(self, text=kopf).pack(padx=12, anchor="w")

        rahmen = ttk.Frame(self)
        rahmen.pack(fill="both", expand=True, padx=12, pady=(2, 6))
        self.liste = tk.Listbox(rahmen, height=14, width=100, activestyle="none")
        self.liste.pack(side="left", fill="both", expand=True)
        sb = ttk.Scrollbar(rahmen, command=self.liste.yview)
        sb.pack(side="right", fill="y")
        self.liste.config(yscrollcommand=sb.set)

        def wert(datum, erg):
            teile = [fmt_datum(datum) or "–"]
            if erg:
                teile.append(LZK_ERGEBNIS_TEXT.get(erg, erg))
            return " / ".join(teile)

        # Seit dem letzten Abgleich geaendert -- hilft bei der Wahl der Richtung.
        seite_text = {"hier": "hier geändert", "online": "online geändert",
                      "beide": "auf beiden Seiten geändert"}
        for x in unterschiede:
            zusatz = f"   ({seite_text[x['seite']]})" if x.get("seite") else ""
            self.liste.insert("end", f"{x['person']} · {x['baustein'].name} (LZK {x['nummer']}):"
                                     f"   hier {wert(x['hier_datum'], x['hier_erg'])}"
                                     f"   ·   online {wert(x['online_datum'], x['online_erg'])}{zusatz}")
        if offen:
            self.liste.insert("end", "")
            self.liste.insert("end", f"Nicht zugeordnet – bleiben unverändert ({len(offen)}):")
            for zeile in offen:
                self.liste.insert("end", f"   {zeile}")

        ttk.Label(self,
                  text="Die gewählte Richtung überschreibt die andere Seite. Leere Felder\n"
                       "(kein Datum, nicht bewertet) überschreiben dabei nie etwas Eingetragenes.",
                  foreground="#b3261e", justify="left", wraplength=600).pack(padx=12, anchor="w")

        btns = ttk.Frame(self)
        btns.pack(fill="x", padx=12, pady=(8, 12))
        self.btn_holen = ttk.Button(btns, text="← Vom Server in diese Liste",
                                    command=lambda: self._waehlen("server_zu_liste"))
        self.btn_holen.pack(side="left")
        self.btn_senden = ttk.Button(btns, text="Aus dieser Liste zum Server →",
                                     command=lambda: self._waehlen("liste_zu_server"))
        self.btn_senden.pack(side="left", padx=6)
        ttk.Button(btns, text="Schließen", command=self.destroy).pack(side="right")
        if not unterschiede:
            self.btn_holen.config(state="disabled")
            self.btn_senden.config(state="disabled")
        self.bind("<Escape>", lambda e: self.destroy())

    def _waehlen(self, richtung):
        self.result = richtung
        self.destroy()


class LzkErgebnisAbgleichDialog(tk.Toplevel):
    """LZK-Ergebnisse (bestanden/Flammen) zwischen Liste und Lerntheken-App.

    Wie beim Kursungs-Abgleich: erst stehen die Unterschiede da, dann waehlt man
    die Richtung. `result` ist None (Abbruch), "server_zu_liste" oder
    "liste_zu_server".
    """

    def __init__(self, parent, unterschiede: list, ohne_konto: list, klasse: str):
        super().__init__(parent)
        self.title("LZK-Ergebnisse abgleichen")
        self.result = None
        self.transient(parent)
        self.grab_set()

        ttk.Label(self,
                  text=f"Tandem {klasse} · Ergebnisse der Lerntheken-LZK (bestanden, Flammen).\n"
                       "Die freie LZK-Note und die Bemerkungen bleiben immer nur hier.",
                  justify="left", wraplength=560).pack(padx=12, pady=(12, 8), anchor="w")
        if unterschiede:
            ttk.Label(self, text=f"Unterschiede ({len(unterschiede)})").pack(padx=12, anchor="w")
        else:
            ttk.Label(self, text="Keine Unterschiede – hier und online steht dasselbe.",
                      foreground="#0a0").pack(padx=12, anchor="w")

        rahmen = ttk.Frame(self)
        rahmen.pack(fill="both", expand=True, padx=12, pady=(2, 6))
        self.liste = tk.Listbox(rahmen, height=14, width=90, activestyle="none")
        self.liste.pack(side="left", fill="both", expand=True)
        sb = ttk.Scrollbar(rahmen, command=self.liste.yview)
        sb.pack(side="right", fill="y")
        self.liste.config(yscrollcommand=sb.set)
        for u in unterschiede:
            self.liste.insert("end", f"{u['person']} · {u['titel']} ({u['typ']}):"
                                     f"   hier {LZK_ERGEBNIS_TEXT.get(u['hier'], '–')}"
                                     f"   ·   online {LZK_ERGEBNIS_TEXT.get(u['online'], '–')}")
        if ohne_konto:
            self.liste.insert("end", "")
            self.liste.insert("end", f"Ohne passendes Konto – bleiben aussen vor ({len(ohne_konto)}):")
            for name in ohne_konto:
                self.liste.insert("end", f"   {name}")

        ttk.Label(self,
                  text="Die gewählte Richtung überschreibt die andere Seite. Ein leeres Ergebnis\n"
                       "(„nicht bewertet“) überschreibt dabei nie ein eingetragenes.",
                  foreground="#b3261e", justify="left", wraplength=560).pack(padx=12, anchor="w")

        btns = ttk.Frame(self)
        btns.pack(fill="x", padx=12, pady=(8, 12))
        self.btn_holen = ttk.Button(btns, text="← Vom Server in diese Liste",
                                    command=lambda: self._waehlen("server_zu_liste"))
        self.btn_holen.pack(side="left")
        self.btn_senden = ttk.Button(btns, text="Aus dieser Liste zum Server →",
                                     command=lambda: self._waehlen("liste_zu_server"))
        self.btn_senden.pack(side="left", padx=6)
        ttk.Button(btns, text="Abbrechen", command=self.destroy).pack(side="right")
        if not unterschiede:
            self.btn_holen.config(state="disabled")
            self.btn_senden.config(state="disabled")
        self.bind("<Escape>", lambda e: self.destroy())

    def _waehlen(self, richtung):
        self.result = richtung
        self.destroy()


class KursungAbgleichDialog(tk.Toplevel):
    """Kursungen zwischen dieser Liste und der Lerntheken-App abgleichen.

    Zuerst steht schwarz auf weiss da, WO sich die beiden Staende unterscheiden --
    erst danach waehlt man die Richtung. Beide Richtungen ueberschreiben, deshalb
    ist der Unterschied vorher zu sehen und nicht erst hinterher zu erraten.

    `unterschiede` sind Tupel (student, konto, hier, dort). `result` ist nach dem
    Schliessen None (Abbruch) oder "server_zu_liste" bzw. "liste_zu_server".
    """

    def __init__(self, parent, unterschiede: list, ohne_alias: list, klasse: str):
        super().__init__(parent)
        self.title("Kursungen abgleichen")
        self.result = None
        self.transient(parent)
        self.grab_set()

        ttk.Label(self,
                  text=f"Tandem {klasse} · nur die Mathe-Kursung.\n"
                       "Englisch und Deutsch haben online ihre eigene und bleiben unberührt.",
                  justify="left", wraplength=520).pack(padx=12, pady=(12, 8), anchor="w")

        if unterschiede:
            ttk.Label(self, text=f"Unterschiede ({len(unterschiede)})").pack(padx=12, anchor="w")
        else:
            ttk.Label(self, text="Keine Unterschiede – hier und online steht dasselbe.",
                      foreground="#0a0").pack(padx=12, anchor="w")

        rahmen = ttk.Frame(self)
        rahmen.pack(fill="both", expand=True, padx=12, pady=(2, 6))
        self.liste = tk.Listbox(rahmen, height=12, activestyle="none")
        self.liste.pack(side="left", fill="both", expand=True)
        sb = ttk.Scrollbar(rahmen, command=self.liste.yview)
        sb.pack(side="right", fill="y")
        self.liste.config(yscrollcommand=sb.set)
        for student, _konto, hier, dort in unterschiede:
            self.liste.insert("end", f"{student.voller_name} ({student.alias}):"
                                     f"   hier {hier or '–'}   ·   online {dort or '–'}")
        if ohne_alias:
            self.liste.insert("end", "")
            self.liste.insert("end", f"Ohne passendes Konto – bleiben aussen vor ({len(ohne_alias)}):")
            for name in ohne_alias:
                self.liste.insert("end", f"   {name}")

        ttk.Label(self,
                  text="Die gewählte Richtung überschreibt die andere Seite – auch dort,\n"
                       "wo bisher nichts eingetragen war.",
                  foreground="#b3261e", justify="left", wraplength=520).pack(padx=12, anchor="w")

        btns = ttk.Frame(self)
        btns.pack(fill="x", padx=12, pady=(8, 12))
        self.btn_holen = ttk.Button(btns, text="← Vom Server in diese Liste",
                                    command=lambda: self._waehlen("server_zu_liste"))
        self.btn_holen.pack(side="left")
        self.btn_senden = ttk.Button(btns, text="Aus dieser Liste zum Server →",
                                     command=lambda: self._waehlen("liste_zu_server"))
        self.btn_senden.pack(side="left", padx=6)
        ttk.Button(btns, text="Abbrechen", command=self.destroy).pack(side="right")
        if not unterschiede:
            self.btn_holen.config(state="disabled")
            self.btn_senden.config(state="disabled")

        self.bind("<Escape>", lambda e: self.destroy())

    def _waehlen(self, richtung):
        self.result = richtung
        self.destroy()


class AliasUmbenennenDialog(tk.Toplevel):
    """Mehrere Kontonamen in einem Durchgang umbenennen.

    Ablauf: Konto auswaehlen, neuen Alias eintragen, vormerken -- beliebig oft.
    Erst "Alle umbenennen" schickt die Liste an den Server. Das vermeidet einen
    Dialog mit N Eingabefeldern und erlaubt trotzdem Sammel-Umbenennungen.

    `konten` sind die Server-Konten (dicts mit id/username). `result` ist nach
    dem Schliessen None (Abbruch) oder eine Liste [(konto, neuer_name), ...].
    """

    def __init__(self, parent, konten: list, namen_zu_alias: dict):
        super().__init__(parent)
        self.title("Aliasse auf dem Server umbenennen")
        self.result = None
        self.transient(parent)
        self.grab_set()

        self._konten = sorted(konten, key=lambda k: (k.get("username") or "").lower())
        self._namen_zu_alias = namen_zu_alias
        self._vorgemerkt = []            # [(konto, neuer_name), ...]

        ttk.Label(self,
                  text="Nur die Kontonamen ändern sich.\n"
                       "Fortschritt, LZK-Termine, Talks und Flammen bleiben erhalten.",
                  justify="left", wraplength=420).pack(padx=12, pady=(12, 8), anchor="w")

        ttk.Label(self, text="Konto").pack(padx=12, anchor="w")
        self.auswahl = tk.StringVar()
        self.box = ttk.Combobox(self, textvariable=self.auswahl, width=50, state="readonly")
        self.box.pack(padx=12, pady=(2, 8), fill="x")
        self.box.bind("<<ComboboxSelected>>", self._auswahl_geaendert)

        ttk.Label(self, text="Neuer Alias").pack(padx=12, anchor="w")
        zeile = ttk.Frame(self)
        zeile.pack(padx=12, pady=(2, 4), fill="x")
        self.neu_var = tk.StringVar()
        self.eingabe = ttk.Entry(zeile, textvariable=self.neu_var)
        self.eingabe.pack(side="left", fill="x", expand=True)
        ttk.Button(zeile, text="+ Vormerken", command=self._vormerken).pack(side="left", padx=(6, 0))

        self.hinweis = ttk.Label(self, text="", foreground="#b3261e", wraplength=420,
                                 justify="left")
        self.hinweis.pack(padx=12, pady=(0, 6), anchor="w")

        ttk.Label(self, text="Vorgemerkt").pack(padx=12, anchor="w")
        liste_rahmen = ttk.Frame(self)
        liste_rahmen.pack(fill="both", expand=True, padx=12)
        self.liste = tk.Listbox(liste_rahmen, height=8, activestyle="dotbox")
        self.liste.pack(side="left", fill="both", expand=True)
        sb = ttk.Scrollbar(liste_rahmen, command=self.liste.yview)
        sb.pack(side="right", fill="y")
        self.liste.config(yscrollcommand=sb.set)
        ttk.Button(self, text="− Entfernen", command=self._entfernen).pack(padx=12, pady=4, anchor="w")

        abschluss = ttk.Frame(self)
        abschluss.pack(fill="x", padx=12, pady=(4, 12))
        self.ausfuehren_btn = ttk.Button(abschluss, text="Alle umbenennen",
                                         command=self._ausfuehren, state="disabled")
        self.ausfuehren_btn.pack(side="left")
        ttk.Button(abschluss, text="Abbrechen", command=self.destroy).pack(side="left", padx=6)

        self._auswahl_neu_aufbauen()
        self.bind("<Return>", lambda e: self._vormerken())
        self.bind("<Escape>", lambda e: self.destroy())

    # -- Hilfen ---------------------------------------------------------
    def _anzeige(self, konto) -> str:
        """Kontoname plus lokalen Klarnamen, damit Kuerzel zuordenbar sind."""
        name = konto.get("username") or ""
        klartext = self._namen_zu_alias.get(name.lower())
        return f"{name}  –  {klartext}" if klartext else name

    def _offene_konten(self):
        """Konten, die noch nicht vorgemerkt sind."""
        schon = {id(k) for k, _ in self._vorgemerkt}
        return [k for k in self._konten if id(k) not in schon]

    def _belegte_namen(self):
        """Namen, die nach allen Vormerkungen vergeben waeren."""
        umbenannt = {id(k) for k, _ in self._vorgemerkt}
        belegt = {(k.get("username") or "").lower()
                  for k in self._konten if id(k) not in umbenannt}
        belegt |= {n for _, n in self._vorgemerkt}
        return belegt

    def _auswahl_neu_aufbauen(self):
        offen = self._offene_konten()
        self._nach_anzeige = {self._anzeige(k): k for k in offen}
        self.box.config(values=list(self._nach_anzeige))
        if offen:
            self.box.current(0)
            self._auswahl_geaendert()
        else:
            self.auswahl.set("")
            self.neu_var.set("")

    def _gewaehltes_konto(self):
        return self._nach_anzeige.get(self.auswahl.get())

    def _auswahl_geaendert(self, _event=None):
        konto = self._gewaehltes_konto()
        if konto:
            # Bisheriger Name als Startwert - so muss nur die Aenderung getippt werden.
            self.neu_var.set(konto.get("username") or "")
        self.hinweis.config(text="")

    def _liste_neu_zeichnen(self):
        self.liste.delete(0, "end")
        for konto, neu in self._vorgemerkt:
            self.liste.insert("end", f"{konto.get('username')}  →  {neu}")
        self.ausfuehren_btn.config(state="normal" if self._vorgemerkt else "disabled")

    # -- Aktionen -------------------------------------------------------
    def _vormerken(self):
        konto = self._gewaehltes_konto()
        if not konto:
            self.hinweis.config(text="Kein Konto mehr übrig – alle sind schon vorgemerkt.")
            return
        neu = self.neu_var.get().strip().lower()
        alt = (konto.get("username") or "").lower()
        if not neu:
            self.hinweis.config(text="Bitte einen neuen Alias eintragen.")
            return
        if neu == alt:
            self.hinweis.config(text="Der Alias ist unverändert.")
            return
        if neu in self._belegte_namen():
            self.hinweis.config(text=f"„{neu}“ ist schon vergeben oder bereits vorgemerkt.")
            return
        self._vorgemerkt.append((konto, neu))
        self._liste_neu_zeichnen()
        self._auswahl_neu_aufbauen()
        self.hinweis.config(text="")

    def _entfernen(self):
        auswahl = self.liste.curselection()
        if not auswahl:
            return
        self._vorgemerkt.pop(auswahl[0])
        self._liste_neu_zeichnen()
        self._auswahl_neu_aufbauen()

    def _ausfuehren(self):
        if not self._vorgemerkt:
            self.hinweis.config(text="Noch nichts vorgemerkt.")
            return
        self.result = list(self._vorgemerkt)
        self.destroy()


class LerntheckenEinstellungenDialog(tk.Toplevel):
    """Adresse und Admin-Benutzername der Lerntheken-App.

    Bewusst ohne Passwortfeld: das Passwort wird bei jeder Aktion abgefragt und
    nirgends gespeichert.
    """

    def __init__(self, parent, cfg: dict):
        super().__init__(parent)
        self.title("Lerntheken-App -- Einstellungen")
        self.resizable(False, False)
        self.result = None
        self.transient(parent)
        self.grab_set()

        self.url = tk.StringVar(value=cfg.get("base_url", "https://mathe.offene-schule-koeln.online"))
        self.user = tk.StringVar(value=cfg.get("username", ""))

        ttk.Label(self, text="Adresse der App").grid(row=0, column=0, sticky="e", padx=8, pady=6)
        ttk.Entry(self, textvariable=self.url, width=42).grid(row=0, column=1, padx=8, pady=6)
        ttk.Label(self, text="Admin-Benutzername").grid(row=1, column=0, sticky="e", padx=8, pady=6)
        e = ttk.Entry(self, textvariable=self.user, width=42)
        e.grid(row=1, column=1, padx=8, pady=6)

        ttk.Label(self, foreground="#666", justify="left",
                  text=("Das Passwort wird nicht gespeichert, sondern bei jeder\n"
                        "Aktion abgefragt.\n\n"
                        "Das Konto muss Admin-Rechte haben. Es sieht immer genau\n"
                        "sein eigenes Tandem -- neue Konten entstehen dort.")
                  ).grid(row=2, column=0, columnspan=2, sticky="w", padx=8, pady=(0, 6))

        btns = ttk.Frame(self)
        btns.grid(row=3, column=0, columnspan=2, pady=10)
        ttk.Button(btns, text="Speichern", command=self._ok).pack(side="left", padx=4)
        ttk.Button(btns, text="Abbrechen", command=self.destroy).pack(side="left", padx=4)

        e.focus_set()
        self.bind("<Return>", lambda ev: self._ok())
        self.bind("<Escape>", lambda ev: self.destroy())

    def _ok(self):
        url = self.url.get().strip()
        user = self.user.get().strip()
        if not url or not user:
            messagebox.showwarning("Fehlt", "Bitte Adresse und Benutzernamen angeben.", parent=self)
            return
        if not url.startswith("http"):
            messagebox.showwarning("Adresse", "Die Adresse sollte mit https:// beginnen.", parent=self)
            return
        self.result = {"base_url": url, "username": user}
        self.destroy()


class App(tk.Tk):
    def __init__(self):
        super().__init__()
        self.title(APP_TITEL)
        self._fenstersymbol_setzen()
        # Beim Start ganz im Bild (vorher fest 1450x700 - auf dem Mac ragte das
        # Fenster hinaus): so gross, wie der Bildschirm unter Menueleiste und Dock hergibt.
        sw, sh = self.winfo_screenwidth(), self.winfo_screenheight()
        breite = max(950, min(1600, sw - 20))
        hoehe = max(480, sh - FENSTER_RAND_OBEN - FENSTER_RAND_UNTEN)
        self.geometry(f"{breite}x{hoehe}+{max(0, (sw - breite) // 2)}+{FENSTER_RAND_OBEN - 30}")
        self.minsize(950, 480)

        self.az = Arbeitsstaende()
        self.aktueller_schueler: Student = None
        self.ungespeichert = False

        self._menu_aufbauen()
        self._layout_aufbauen()
        self._aktualisiere_titel()
        self._autosave_job = self.after(AUTOSAVE_INTERVALL_MS, self._autosave_tick)

    # ------------------------------------------------------------------
    def _teilung_setzen(self, versuch: int = 0):
        breite = self._paned.winfo_width()
        if breite < 300:
            if versuch < 20:
                self.after(100, lambda: self._teilung_setzen(versuch + 1))
            return
        try:
            self._paned.sashpos(0, int(breite * LISTE_ANTEIL))
        except tk.TclError:
            pass

    def _fenstersymbol_setzen(self):
        """OSKlar-Bildmarke als Fenster- und Taskleistensymbol.

        Fehlt die Bilddatei -- etwa weil nur die .py-Dateien irgendwohin kopiert
        wurden --, startet die Anwendung trotzdem: das Symbol ist Beiwerk, kein
        Betriebsmittel. Deshalb hier ueberall stillschweigend nachgeben.
        """
        ordner = os.path.dirname(os.path.abspath(__file__))
        bilder = []
        for name in ("osklar-marke-32.png", "osklar-marke-180.png"):
            pfad = os.path.join(ordner, name)
            if not os.path.exists(pfad):
                continue
            try:
                bilder.append(tk.PhotoImage(file=pfad))
            except Exception:
                pass                      # z.B. zu alte Tk-Version ohne PNG-Unterstuetzung
        if not bilder:
            return
        # Referenz festhalten: tkinter gibt Bilder sonst frei und das Symbol
        # verschwindet wieder, sobald der Muell eingesammelt wird.
        self._symbol_bilder = bilder
        try:
            self.iconphoto(True, *bilder)
        except Exception:
            # Bewusst JEDER Fehler, nicht nur TclError: iconphoto verhaelt sich je
            # nach Plattform und Tk-Version unterschiedlich, und ein Fenstersymbol
            # darf den Start der Anwendung unter keinen Umstaenden verhindern.
            pass

    # ------------------------------------------------------------------
    def _menu_aufbauen(self):
        menu = tk.Menu(self)
        dateimenu = tk.Menu(menu, tearoff=0)
        # Beschriftung wie auf dieser Plattform ueblich -- "Cmd+S" stand hier auch
        # unter Windows, wo es die Taste gar nicht gibt. Gebunden sind unten beide
        # Varianten, damit die App auf einem Mac genauso laeuft.
        strg = "Cmd" if sys.platform == "darwin" else "Strg"
        dateimenu.add_command(label="Neu", command=self.neu, accelerator=f"{strg}+N")
        dateimenu.add_command(label="Öffnen…", command=self.oeffnen, accelerator=f"{strg}+O")
        dateimenu.add_separator()
        dateimenu.add_command(label="Speichern", command=self.speichern, accelerator=f"{strg}+S")
        dateimenu.add_command(label="Speichern unter…", command=self.speichern_unter)
        dateimenu.add_separator()
        dateimenu.add_command(label="Aus Excel importieren…", command=self.excel_importieren)
        dateimenu.add_command(label="Als Excel exportieren…", command=self.excel_exportieren)
        dateimenu.add_separator()
        dateimenu.add_command(label="Beenden", command=self._beenden)
        menu.add_cascade(label="Datei", menu=dateimenu)

        bearbeiten_menu = tk.Menu(menu, tearoff=0)
        bearbeiten_menu.add_command(label="Standard-Bausteine bearbeiten…", command=self.vorlage_bearbeiten)
        bearbeiten_menu.add_separator()
        bearbeiten_menu.add_command(label="Fehlende Lerntheken-Aliasse ergänzen…",
                                    command=self.aliasse_ergaenzen)
        menu.add_cascade(label="Bearbeiten", menu=bearbeiten_menu)

        einstellungen_menu = tk.Menu(menu, tearoff=0)
        einstellungen_menu.add_command(label="Notenspiegel für LZK…", command=self.notenspiegel_bearbeiten)
        menu.add_cascade(label="Einstellungen", menu=einstellungen_menu)

        lerntheke_menu = tk.Menu(menu, tearoff=0)
        # Der Normalweg: EIN Schritt holt alles und zeigt vor dem Schreiben, was
        # hinein- und hinausgeht. Die Einzelschritte bleiben fuer Sonderfaelle.
        lerntheke_menu.add_command(label="⟳ Synchronisieren…", command=self.synchronisieren,
                                   accelerator=f"{strg}+R")
        einzeln = tk.Menu(lerntheke_menu, tearoff=0)
        einzeln.add_command(label="Ergebnisse abrufen…", command=self.app_ergebnisse_abrufen)
        einzeln.add_command(label="LZK-Termine zum Server schicken…",
                            command=self.app_lzk_senden)
        einzeln.add_command(label="Mathe-Talks abrufen", command=self.talks_abrufen)
        einzeln.add_command(label="Mathe-Talk-Bewertungen hochladen…",
                            command=self.talks_hochladen)
        einzeln.add_separator()
        einzeln.add_command(label="Freie Mathe-LZK zuordnen…",
                            command=self.freie_lzk_zuordnen)
        einzeln.add_command(label="LZK-Ergebnisse abgleichen…",
                            command=self.lzk_ergebnisse_abgleichen)
        einzeln.add_command(label="Kursungen abgleichen…",
                            command=self.kursungen_abgleichen)
        einzeln.add_separator()
        einzeln.add_command(label="Gemerkte LZK-Zuordnungen…", command=self.lzk_ziele_zeigen)
        lerntheke_menu.add_cascade(label="Einzelne Schritte", menu=einzeln)
        lerntheke_menu.add_separator()
        lerntheke_menu.add_command(label="Aliasse exportieren…", command=self.aliasse_exportieren)
        lerntheke_menu.add_command(label="Aliasse auf dem Server umbenennen…",
                                   command=self.alias_umbenennen)
        lerntheke_menu.add_separator()
        cfg = self._lt_einstellungen_laden()
        # Offline: die Anwendung nimmt garantiert keine Verbindung auf. Alles
        # laesst sich weiter bearbeiten; der Abgleich kommt, wenn es passt.
        self.offline_var = tk.BooleanVar(value=bool(cfg.get("offline")))
        self.lzk_auto_var = tk.BooleanVar(value=cfg.get("lzk_auto_senden", True))
        lerntheke_menu.add_checkbutton(
            label="Offline arbeiten (nichts senden)", variable=self.offline_var,
            command=self._offline_umschalten)
        lerntheke_menu.add_checkbutton(
            label="LZK-Änderungen automatisch senden", variable=self.lzk_auto_var,
            command=lambda: self._lt_einstellungen_speichern(
                {"lzk_auto_senden": bool(self.lzk_auto_var.get())}))
        lerntheke_menu.add_separator()
        lerntheke_menu.add_command(label="Einstellungen…", command=self.app_einstellungen)
        menu.add_cascade(label="Lerntheken-App", menu=lerntheke_menu)

        self.config(menu=menu)

        self.bind_all("<Command-s>", lambda e: self.speichern())
        self.bind_all("<Control-s>", lambda e: self.speichern())
        self.bind_all("<Command-o>", lambda e: self.oeffnen())
        self.bind_all("<Control-o>", lambda e: self.oeffnen())
        # Stand im Menue, war aber nie belegt.
        self.bind_all("<Command-n>", lambda e: self.neu())
        self.bind_all("<Control-n>", lambda e: self.neu())
        self.bind_all("<Command-r>", lambda e: self._sync_per_taste())
        self.bind_all("<Control-r>", lambda e: self._sync_per_taste())

        self.protocol("WM_DELETE_WINDOW", self._beenden)

    def _layout_aufbauen(self):
        paned = ttk.PanedWindow(self, orient="horizontal")
        paned.pack(fill="both", expand=True)
        self._paned = paned
        # Liste ~40 %, Detailansicht der Rest - gesetzt, sobald das Fenster seine
        # Breite kennt (vorher bestimmten die Spaltenbreiten der Liste die Teilung).
        self.after(150, self._teilung_setzen)

        # ---------------- linke Seite: Schülerliste ----------------
        links = ttk.Frame(paned, padding=8)
        paned.add(links, weight=2)

        suchzeile = ttk.Frame(links)
        suchzeile.pack(fill="x", pady=(0, 6))
        ttk.Label(suchzeile, text="Suche:").pack(side="left")
        self.suche_var = tk.StringVar()
        self.suche_var.trace_add("write", lambda *a: self._liste_aktualisieren())
        ttk.Entry(suchzeile, textvariable=self.suche_var).pack(side="left", fill="x", expand=True, padx=6)

        ttk.Label(links, text="Sortiert nach Dringlichkeit, darin nach Deadline (die früheste zuerst). "
                              "Spaltenkopf anklicken sortiert danach.",
                  font=("", 10, "italic"), wraplength=520, justify="left").pack(fill="x", pady=(0, 2))
        # Legende der Zeilenfarben, in der Reihenfolge der Sortierung.
        legende = ttk.Frame(links)
        legende.pack(fill="x", pady=(0, 4))
        for stufe in DRINGLICHKEIT:
            tk.Label(legende, text=self.DRINGLICHKEIT_TEXT[stufe], background=self.DRINGLICHKEIT_FARBEN[stufe],
                     foreground="#222", padx=6, pady=1).pack(side="left", padx=(0, 4))

        self.liste = ttk.Treeview(links, columns=("jahrgang", "deadline", "anlass", "baustein", "kursung", "fb"),
                                   show="tree headings", height=20)
        # Klick auf einen Spaltenkopf sortiert die Liste danach, erneuter Klick
        # kehrt die Richtung um, ein dritter stellt den Standard wieder her: nach
        # Deadline, die frueheste zuerst (Nutzerwunsch 2026-10-04, vorher Jahrgang + Name).
        self._liste_sortierung = self.STANDARD_SORTIERUNG
        # Beim Tippen im Kopfbereich aendert sich potenziell die Frist-Spalte der Liste.
        # Sie bei JEDEM Zeichen neu zu bauen liess sie flackern, deshalb entprellt
        # (_liste_timer). Dass der Neuaufbau nicht die gerade getippten Felder
        # ueberschreibt, sichert _auswahl_geaendert() ab -- siehe dort.
        self._liste_timer = None
        self._liste_umgekehrt = False
        for spalte, titel in (("#0", "Name"), ("jahrgang", "Jgst."),
                              ("deadline", "Deadline"), ("anlass", "Anlass"),
                              ("baustein", "Baustein"),
                              ("kursung", "Kurs"), ("fb", "FB zuletzt")):
            self.liste.heading(spalte, text=titel,
                               command=lambda sp=spalte: self._liste_sortieren(sp))
        self.liste.column("#0", width=125)
        self.liste.column("jahrgang", width=40, anchor="center")
        self.liste.column("deadline", width=95, anchor="center")
        self.liste.column("anlass", width=110)
        self.liste.column("baustein", width=100)
        self.liste.column("kursung", width=35, anchor="center")
        self.liste.column("fb", width=115, anchor="center")
        self.liste.pack(fill="both", expand=True)
        self.liste.bind("<<TreeviewSelect>>", self._auswahl_geaendert)
        for stufe, farbe in self.DRINGLICHKEIT_FARBEN.items():
            self.liste.tag_configure(stufe, background=farbe)

        listen_btns = ttk.Frame(links)
        listen_btns.pack(fill="x", pady=(6, 0))
        ttk.Button(listen_btns, text="+ Hinzufügen", command=self.schueler_hinzufuegen).pack(side="left")
        # Alles, was eine Auswahl braucht, wird ausgegraut, solange keine da ist --
        # das ist ehrlicher als ein "Bitte zuerst auswaehlen"-Popup HINTERHER.
        self.btn_person_entfernen = ttk.Button(listen_btns, text="− Entfernen",
                                               command=self.schueler_entfernen)
        self.btn_person_entfernen.pack(side="left", padx=6)
        ttk.Button(listen_btns, text="⟳ Synchronisieren", command=self.synchronisieren).pack(side="right")

        fb_btns = ttk.Frame(links)
        fb_btns.pack(fill="x", pady=(6, 0))
        self.btn_fb_heute = ttk.Button(fb_btns, text="War heute im FB", command=self.fb_heute_eintragen)
        self.btn_fb_heute.pack(side="left")
        self.btn_fb_nachtragen = ttk.Button(fb_btns, text="FB-Besuch nachtragen…", command=self.fb_nachtragen)
        self.btn_fb_nachtragen.pack(side="left", padx=6)

        # ---------------- rechte Seite: Detailansicht ----------------
        rechts = ttk.Frame(paned, padding=8)
        paned.add(rechts, weight=3)

        kopf = ttk.LabelFrame(rechts, text="Person", padding=8)
        kopf.pack(fill="x")

        self.f_kursung = tk.StringVar()
        self.f_jahrgang = tk.StringVar()
        self.f_hjnote = tk.StringVar()
        self.f_alias = tk.StringVar()
        self.f_letzter_besuch = tk.StringVar()
        self.f_deadline = tk.StringVar()
        self.f_deadline_bem = tk.StringVar()

        self.name_label = ttk.Label(kopf, text="–", font=("", 14, "bold"))
        self.name_label.grid(row=0, column=0, columnspan=3, sticky="w", pady=(0, 6))
        self.btn_zusammenfassung = ttk.Button(kopf, text="Zusammenfassung…",
                                              command=self.zusammenfassung_zeigen)
        self.btn_zusammenfassung.grid(row=0, column=3, sticky="e", pady=(0, 6))

        ttk.Label(kopf, text="Kursung").grid(row=1, column=0, sticky="e", padx=4)
        ttk.Combobox(kopf, textvariable=self.f_kursung, values=KURSUNG_OPTIONEN,
                     width=6, state="readonly").grid(row=1, column=1, sticky="w")
        ttk.Label(kopf, text="Jahrgangsstufe").grid(row=1, column=2, sticky="e", padx=4)
        ttk.Entry(kopf, textvariable=self.f_jahrgang, width=6).grid(row=1, column=3, sticky="w")

        # Die Note des LAUFENDEN Halbjahres; fruehere stehen in der Zusammenfassung.
        ttk.Label(kopf, text="HJ-Note (lfd. HJ)").grid(row=2, column=0, sticky="e", padx=4, pady=(4, 0))
        ttk.Entry(kopf, textvariable=self.f_hjnote, width=6).grid(row=2, column=1, sticky="w", pady=(4, 0))
        ttk.Label(kopf, text="Letzter Besuch FB").grid(row=2, column=2, sticky="e", padx=4, pady=(4, 0))
        ttk.Label(kopf, textvariable=self.f_letzter_besuch).grid(row=2, column=3, sticky="w", pady=(4, 0))

        # Benutzername in der Lerntheken-App. Wird beim Export der Konten und
        # beim Abgleich der Ergebnisse als Zuordnung benutzt.
        ttk.Label(kopf, text="Lerntheken-Alias").grid(row=3, column=0, sticky="e", padx=4, pady=(4, 0))
        ttk.Entry(kopf, textvariable=self.f_alias, width=14).grid(row=3, column=1, sticky="w", pady=(4, 0))
        ttk.Label(kopf, text="(Benutzername in der Lerntheken-App)",
                  foreground="#666").grid(row=3, column=2, columnspan=2, sticky="w", pady=(4, 0))

        # Frei setzbare Frist neben den LZK-Terminen -- z.B. eine Abgabe oder
        # etwas, das mitgebracht werden muss. Der Anlass steht in der Liste
        # direkt neben dem Datum, damit im Gespraech sofort klar ist, worum es geht.
        ttk.Label(kopf, text="Sonstige Deadline").grid(row=4, column=0, sticky="e", padx=4, pady=(4, 0))
        ttk.Entry(kopf, textvariable=self.f_deadline, width=14).grid(row=4, column=1, sticky="w", pady=(4, 0))
        ttk.Label(kopf, text="Anlass").grid(row=4, column=2, sticky="e", padx=4, pady=(4, 0))
        ttk.Entry(kopf, textvariable=self.f_deadline_bem, width=24).grid(row=4, column=3, sticky="w", pady=(4, 0))
        self.deadline_hinweis = ttk.Label(kopf, text="", foreground="#a00")
        self.deadline_hinweis.grid(row=5, column=1, columnspan=3, sticky="w")

        for var in (self.f_kursung, self.f_jahrgang, self.f_hjnote, self.f_alias,
                    self.f_deadline, self.f_deadline_bem):
            var.trace_add("write", lambda *a: self._kopf_uebernehmen())

        baustein_rahmen = ttk.LabelFrame(rechts, text="Bausteine", padding=8)
        baustein_rahmen.pack(fill="both", expand=True, pady=(8, 0))

        spalten = ("status", "lzk1", "note1", "lzk2", "note2", "lzk3", "note3", "lzk4", "note4",
                   "halbjahr", "bemerkung")
        self.tabelle = ttk.Treeview(baustein_rahmen, columns=spalten, show="tree headings", height=9)
        self.tabelle.heading("#0", text="Baustein",
                             command=lambda: self._bausteine_sortieren("#0"))
        self._bausteine_sortierung = None      # None = Reihenfolge wie in der Datei
        self._bausteine_umgekehrt = False
        for key, text, width in [
            ("status", "Status", 110),
            ("lzk1", "LZK 1", 90), ("note1", "Note", 105),
            ("lzk2", "LZK 2", 90), ("note2", "Note", 80),
            # LZK 3 und 4 nur, wenn ein Baustein der Person so viele hat (_detail_anzeigen).
            ("lzk3", "LZK 3", 90), ("note3", "Note", 105),
            ("lzk4", "LZK 4", 90), ("note4", "Note", 105),
            ("halbjahr", "HJ", 65), ("bemerkung", "Bemerkung", 320),
        ]:
            self.tabelle.heading(key, text=text,
                                 command=lambda sp=key: self._bausteine_sortieren(sp))
            self.tabelle.column(key, width=width)
        self.tabelle.column("#0", width=170)
        self.tabelle.configure(displaycolumns=self._baustein_spalten(LZK_ANZAHL_STANDARD))
        self.tabelle.pack(fill="both", expand=True)
        self.tabelle.bind("<Double-1>", lambda e: self.baustein_bearbeiten())
        # Rechtsklick: Status wechseln (Nutzerwunsch 2026-11-09) - auf dem Mac die zweite
        # Maustaste oder Ctrl-Klick.
        for taste in (("<Button-2>", "<Control-Button-1>") if sys.platform == "darwin" else ("<Button-3>",)):
            self.tabelle.bind(taste, self._baustein_menue)
        # Je Baustein der Verlauf der Wechsel per Rechtsklick (status_wechseln) - damit
        # der Wechsel zurueck auch Halbjahr, Beginn und Ende zurueckbringt.
        self._status_verlauf = {}

        for status, farbe in STATUS_FARBEN.items():
            self.tabelle.tag_configure(status, background=f"#{farbe}")
        # Der gerade bearbeitete Baustein (naechster LZK-Termin bzw. offene Frist)
        # wird zusaetzlich hervorgehoben -- er ist beim Gespraech der Einstieg.
        self.tabelle.tag_configure("aktuell", font=("", 10, "bold"))

        baustein_btns = ttk.Frame(baustein_rahmen)
        baustein_btns.pack(fill="x", pady=(6, 0))
        self.btn_baustein_neu = ttk.Button(baustein_btns, text="+ Baustein",
                                           command=self.baustein_hinzufuegen)
        self.btn_baustein_neu.pack(side="left")
        self.btn_baustein_bearbeiten = ttk.Button(baustein_btns, text="Bearbeiten",
                                                  command=self.baustein_bearbeiten)
        self.btn_baustein_bearbeiten.pack(side="left", padx=6)
        self.btn_baustein_entfernen = ttk.Button(baustein_btns, text="− Entfernen",
                                                 command=self.baustein_entfernen)
        self.btn_baustein_entfernen.pack(side="left")
        self.tabelle.bind("<<TreeviewSelect>>", self._knoepfe_aktualisieren)

        # Mathe-Talks der Person, je Halbjahr zusammengefasst. Die Zeile des Halbjahres
        # traegt die Summe; aufgeklappt ist nur das laufende.
        talk_rahmen = ttk.LabelFrame(rechts, text="Mathe-Talks", padding=8)
        talk_rahmen.pack(fill="both", expand=True, pady=(8, 0))
        self.talk_tabelle = ttk.Treeview(talk_rahmen, columns=("datum", "rolle", "mit", "bewertung", "bemerkung"),
                                         show="tree headings", height=7)
        self.talk_tabelle.heading("#0", text="Halbjahr / Thema")
        for key, text, width in (("datum", "Datum", 110), ("rolle", "Rolle", 110),
                                 ("mit", "mit / bei", 130), ("bewertung", "Bewertung", 190),
                                 ("bemerkung", "Bemerkung", 200)):
            self.talk_tabelle.heading(key, text=text)
            self.talk_tabelle.column(key, width=width)
        self.talk_tabelle.column("#0", width=210)
        self.talk_tabelle.pack(fill="both", expand=True)
        self.talk_tabelle.tag_configure("halbjahr", font=("", 10, "bold"))
        self.talk_tabelle.tag_configure("wartet", background="#FFEB9C")
        self.talk_tabelle.tag_configure("fehlt", foreground="#999")
        self.talk_tabelle.bind("<Double-1>", lambda e: self.talk_bewerten())
        self.talk_tabelle.bind("<<TreeviewSelect>>", self._knoepfe_aktualisieren)
        talk_btns = ttk.Frame(talk_rahmen)
        talk_btns.pack(fill="x", pady=(6, 0))
        self.btn_talk_bewerten = ttk.Button(talk_btns, text="Bewerten…", command=self.talk_bewerten)
        self.btn_talk_bewerten.pack(side="left")
        ttk.Label(talk_btns, text="Gelb = hier geändert, noch nicht hochgeladen · grau = online nicht mehr da",
                  foreground="#666").pack(side="left", padx=10)

        self.status_leiste = ttk.Label(self, text="Keine Datei geladen.", anchor="w", padding=4)
        self.status_leiste.pack(fill="x", side="bottom")

        self._knoepfe_aktualisieren()

        self._letzte_quelle = None
        # Anmeldung gilt fuer die ganze Sitzung: der Client haelt das
        # Session-Cookie, das Passwort selbst wird nirgends behalten.
        self._lt_client = None
        self._lt_klasse = None
        self._lt_konten = None          # zuletzt geholter Serverstand
        self._lt_titel = None           # {Lerntheken-Key: Titel}
        self._lt_login_abgelehnt = False
        self._lzk_auto_job = None
        # Weiterarbeiten, wo zuletzt aufgehoert wurde.
        self._zuletzt_oeffnen()

    # ------------------------------------------------------------------
    # Datei-Aktionen
    # ------------------------------------------------------------------
    @staticmethod
    def _als_json_pfad(pfad: str) -> str:
        """Arbeitsdateien sind immer `.json`. Eine andere Endung wird ersetzt,
        damit niemand versehentlich wieder in einer Excel-Mappe landet -- die
        wird ausschliesslich auf Nachfrage geschrieben (Als Excel exportieren)."""
        return pfad if ist_json_pfad(pfad) else os.path.splitext(pfad)[0] + ".json"

    def _arbeitsdatei_merken(self):
        """Merkt sich, woran gerade gearbeitet wird -- beim naechsten Start
        wird genau diese Datei wieder geoeffnet. Excel muss also nur ein
        einziges Mal importiert werden."""
        if not self.az.dateipfad:
            return
        try:
            self._lt_einstellungen_speichern({"zuletzt_geoeffnet": self.az.dateipfad})
        except OSError:
            pass          # Nicht schreiben zu koennen darf die Arbeit nicht stoeren.

    def _zuletzt_oeffnen(self):
        """Beim Start die zuletzt benutzte Datei wieder laden. Fehlt sie oder
        laesst sie sich nicht lesen, startet die Anwendung wie bisher leer --
        ohne Dialog, der den Start blockiert."""
        pfad = (self._lt_einstellungen_laden() or {}).get("zuletzt_geoeffnet")
        if not pfad or not os.path.exists(pfad):
            return
        try:
            warnungen = self.az.laden(pfad)
        except Exception as e:
            self.status_leiste.config(
                text=f"⚠ Zuletzt benutzte Datei {os.path.basename(pfad)} "
                     f"konnte nicht geladen werden: {e}")
            self.az.dateipfad = None
            return
        self._liste_aktualisieren()
        self._detail_leeren()
        self.ungespeichert = False
        hinweis = f" -- {len(warnungen)} Hinweis(e) beim Laden" if warnungen else ""
        if not ist_json_pfad(pfad):
            # Aus einer aelteren Sitzung stammt hier noch eine Excel-Mappe.
            # Sie wird gelesen, aber nicht weiterbeschrieben: beim ersten
            # Speichern legt die Anwendung die Arbeitsdatei an.
            self.az.dateipfad = None
            self._letzte_quelle = pfad
            hinweis += " -- beim Speichern wird eine Arbeitsdatei (.json) angelegt"
        self._aktualisiere_titel()
        self.status_leiste.config(
            text=f"Geladen: {pfad} ({len(self.az.students)} Personen){hinweis}")

    def _frage_ungespeichert(self) -> bool:
        """True = weitermachen, False = Aktion abbrechen."""
        if not self.ungespeichert:
            return True
        antwort = messagebox.askyesnocancel(
            "Ungespeicherte Änderungen",
            "Es gibt ungespeicherte Änderungen. Vorher speichern?")
        if antwort is None:
            return False
        if antwort:
            return self.speichern()
        return True

    def neu(self):
        if not self._frage_ungespeichert():
            return
        self.az.neu(standard_bausteine=[
            "Baustein 1", "Baustein 2", "Baustein 3",
        ])
        self.aktueller_schueler = None
        self.ungespeichert = False
        self._liste_aktualisieren()
        self._detail_leeren()
        self._aktualisiere_titel()

    def oeffnen(self):
        if not self._frage_ungespeichert():
            return
        pfad = filedialog.askopenfilename(
            title="Arbeitsstände öffnen",
            filetypes=[("Arbeitsstände", "*.json"),
                       ("Excel-Dateien", "*.xlsx *.xlsm"),
                       ("Alle Dateien", "*.*")])
        if pfad:
            self._datei_laden(pfad)

    def excel_importieren(self):
        """Bestehende Excel-Mappe einlesen und ab da im eigenen Format
        weiterarbeiten -- der Weg von der alten Liste in die App."""
        if not self._frage_ungespeichert():
            return
        pfad = filedialog.askopenfilename(
            title="Aus Excel importieren",
            filetypes=[("Excel-Dateien", "*.xlsx *.xlsm"), ("Alle Dateien", "*.*")])
        if pfad:
            self._datei_laden(pfad)

    def _datei_laden(self, pfad: str):
        # Herkunft merken: wird die Frage nach der Arbeitsdatei abgebrochen,
        # schlaegt "Speichern" spaeter denselben Ordner vor.
        self._letzte_quelle = pfad
        try:
            warnungen = self.az.laden(pfad)
        except Exception as e:
            messagebox.showerror("Fehler beim Öffnen", str(e))
            return
        if warnungen:
            messagebox.showwarning("Hinweise beim Öffnen", "\n".join(warnungen))

        self.aktueller_schueler = None
        self._liste_aktualisieren()
        self._detail_leeren()

        if ist_json_pfad(pfad):
            # Eigenes Format: es wird direkt in dieser Datei weitergearbeitet.
            self.ungespeichert = False
            self._arbeitsdatei_merken()
            self.status_leiste.config(text=f"Geladen: {pfad}")
            self._aktualisiere_titel()
            return

        # Aus Excel importiert: die Ausgangsdatei bleibt unangetastet, ab jetzt
        # wird im eigenen Format gearbeitet (verlustfrei und nachbearbeitbar).
        # Excel ist über "Als Excel exportieren…" jederzeit wieder erreichbar.
        basis, _ = os.path.splitext(pfad)
        vorschlag = basis + ".json"
        ziel = filedialog.asksaveasfilename(
            title="Arbeitsdatei anlegen (auch für die automatische Sicherung alle 5 Min.)",
            initialdir=os.path.dirname(vorschlag), initialfile=os.path.basename(vorschlag),
            defaultextension=".json", filetypes=[("Arbeitsstände", "*.json")])

        if ziel:
            ziel = self._als_json_pfad(ziel)
            self.az.dateipfad = ziel
            try:
                self.az.speichern(ziel)
                self.ungespeichert = False
                self._arbeitsdatei_merken()
                self.status_leiste.config(
                    text=f"Aus {os.path.basename(pfad)} übernommen -- Änderungen gehen an {ziel}")
            except Exception as e:
                messagebox.showerror("Fehler beim Speichern", str(e))
                self.ungespeichert = True
        else:
            self.az.dateipfad = None
            self.ungespeichert = False
            self.status_leiste.config(
                text=f"Geladen aus {pfad} -- noch keine Arbeitsdatei gewählt, "
                     f"'Speichern' fragt beim nächsten Mal danach.")
        self._aktualisiere_titel()

    def speichern(self) -> bool:
        # In Excel-Mappen wird nie von selbst geschrieben -- sie sind reines
        # Import-/Exportformat. Steht (noch) keine Arbeitsdatei fest, wird
        # hier eine angelegt.
        if not self.az.dateipfad or not ist_json_pfad(self.az.dateipfad):
            return self.speichern_unter()
        try:
            self.az.speichern(self.az.dateipfad)
        except Exception as e:
            messagebox.showerror("Fehler beim Speichern", str(e))
            return False
        self.ungespeichert = False
        self._arbeitsdatei_merken()
        self._aktualisiere_titel()
        self.status_leiste.config(text=f"Gespeichert: {self.az.dateipfad}")
        return True

    def speichern_unter(self) -> bool:
        vorschlag = self._als_json_pfad(
            self.az.dateipfad or getattr(self, "_letzte_quelle", None)
            or "Arbeitsstaende.json")
        pfad = filedialog.asksaveasfilename(
            title="Arbeitsdatei speichern unter",
            initialdir=os.path.dirname(vorschlag) or None,
            initialfile=os.path.basename(vorschlag),
            defaultextension=".json", filetypes=[("Arbeitsstände", "*.json")])
        if not pfad:
            return False
        pfad = self._als_json_pfad(pfad)
        try:
            self.az.speichern(pfad)
        except Exception as e:
            messagebox.showerror("Fehler beim Speichern", str(e))
            return False
        self.ungespeichert = False
        self._arbeitsdatei_merken()
        self._aktualisiere_titel()
        self.status_leiste.config(text=f"Gespeichert: {pfad}")
        return True

    def excel_exportieren(self):
        """Aktuellen Stand als Excel-Mappe herausschreiben -- zum Ausdrucken
        oder Weitergeben. Die Arbeitsdatei bleibt davon unberührt."""
        if not self.az.students:
            messagebox.showinfo("Nichts zu exportieren", "Es sind keine Personen geladen.")
            return
        basis = os.path.splitext(self.az.dateipfad or "Arbeitsstaende")[0]
        pfad = filedialog.asksaveasfilename(
            title="Als Excel exportieren",
            initialdir=os.path.dirname(basis) or None,
            initialfile=os.path.basename(basis) + ".xlsx",
            defaultextension=".xlsx", filetypes=[("Excel-Datei", "*.xlsx")])
        if not pfad:
            return
        arbeitsdatei = self.az.dateipfad
        try:
            self.az.speichern_excel(pfad)
        except Exception as e:
            messagebox.showerror("Fehler beim Export", str(e))
            return
        finally:
            # speichern_excel() merkt sich den Zielpfad -- der Export darf die
            # Arbeitsdatei aber nicht umhängen.
            self.az.dateipfad = arbeitsdatei
        self.status_leiste.config(text=f"Als Excel exportiert: {pfad}")

    def _autosave_tick(self):
        if (self.ungespeichert and self.az.dateipfad
                and ist_json_pfad(self.az.dateipfad)):
            try:
                self.az.speichern(self.az.dateipfad)
                self.ungespeichert = False
                self._aktualisiere_titel()
                zeit = datetime.now().strftime("%H:%M")
                self._arbeitsdatei_merken()
                self.status_leiste.config(text=f"Automatisch gespeichert um {zeit} Uhr -- {self.az.dateipfad}")
            except Exception as e:
                self.status_leiste.config(text=f"⚠ Automatisches Speichern fehlgeschlagen: {e}")
        self._autosave_job = self.after(AUTOSAVE_INTERVALL_MS, self._autosave_tick)

    def _beenden(self):
        if self._frage_ungespeichert():
            if getattr(self, "_autosave_job", None):
                self.after_cancel(self._autosave_job)
            self.destroy()

    def _melde(self, text: str):
        """Kurze Rueckmeldung in die Statusleiste statt in ein Popup.

        Modal bleibt, was eine Entscheidung braucht oder schiefgegangen ist. Eine
        gelungene Routine-Aktion soll den Arbeitsfluss nicht unterbrechen.
        """
        self.status_leiste.config(text=text)

    def _bericht(self, titel: str, text: str):
        """Laengeres Ergebnis in einem eigenen, scrollbaren Fenster zeigen."""
        BerichtFenster(self, titel, text)
        # Die erste Zeile ist meist die Zusammenfassung -- die passt auch unten hin.
        erste = next((z for z in text.splitlines() if z.strip()), "")
        if erste:
            self._melde(f"{titel}: {erste.strip()}")

    def _aktualisiere_titel(self):
        pfad = self.az.dateipfad or "Unbenannt"
        stern = "•" if self.ungespeichert else ""
        self.title(f"{stern} {os.path.basename(pfad)} — {APP_TITEL}")

    def _markiere_ungespeichert(self):
        self.ungespeichert = True
        self._aktualisiere_titel()

    # ------------------------------------------------------------------
    # Schülerliste
    # ------------------------------------------------------------------
    def _sortier_key(self, student: Student):
        """Jahrgangsstufe zuerst (fehlende Angabe sortiert ans Ende),
        innerhalb der Stufe alphabetisch. Jahrgangsstufe ist ein ganz
        normales, jederzeit nachpflegbares Feld -- eine fehlende oder noch
        falsche Angabe soll die Sortierung also nicht durcheinanderbringen,
        nur konsistent ans Ende der jeweiligen Gruppe stellen."""
        jahrgang = student.jahrgangsstufe if student.jahrgangsstufe is not None else 9999
        return (jahrgang, student.nachname, student.vorname)

    FB_GRUEN_TAGE = 7
    FB_GELB_TAGE = 14

    # Zeilenfarben der Liste nach Dringlichkeit der Deadline (siehe dringlichkeit()).
    DRINGLICHKEIT_FARBEN = {"rot": "#FFC7CE", "lila": "#E4D6F5", "gelb": "#FFEB9C", "gruen": "#C6EFCE"}
    DRINGLICHKEIT_TEXT = {"rot": "bis 7 Tage / überfällig", "lila": "nichts vereinbart",
                          "gelb": "bis 14 Tage", "gruen": "später"}

    def _fb_symbol(self, student: Student, heute: date) -> str:
        """Farbindikator nur für die FB-Spalte (Treeview-Zeilen können nur
        eine Hintergrundfarbe insgesamt haben, die ist schon für die
        Deadline-Dringlichkeit vergeben -- deshalb hier ein eingefärbtes
        Symbol direkt im Zelltext statt einer Zeilenfarbe)."""
        if not student.fb_besuche:
            return "🔴"
        tage = (heute - student.fb_besuche[-1]).days
        if tage <= self.FB_GRUEN_TAGE:
            return "🟢"
        elif tage <= self.FB_GELB_TAGE:
            return "🟡"
        return "🔴"

    # Standard beim Start: nach Dringlichkeit (rot, lila, gelb, gruen - Nutzerwunsch
    # 2026-10-31), darin nach Deadline streng nach Datum: 01.10. vor 02.10. auch am 04.10.
    # (Nutzerwunsch 2026-10-04).
    STANDARD_SORTIERUNG = "deadline"

    def _liste_sortieren(self, spalte):
        """Spaltenkopf angeklickt: danach sortieren, bei erneutem Klick umkehren.
        Ein dritter Klick stellt die Standardsortierung wieder her."""
        if self._liste_sortierung != spalte:
            self._liste_sortierung, self._liste_umgekehrt = spalte, False
        elif not self._liste_umgekehrt:
            self._liste_umgekehrt = True
        else:
            self._liste_sortierung, self._liste_umgekehrt = self.STANDARD_SORTIERUNG, False
        self._liste_aktualisieren()

    def _spalten_key(self, student: Student, spalte):
        """Sortierschluessel je Spalte. Leere Werte kommen ans Ende, damit eine
        fehlende Angabe die Reihenfolge nicht zufaellig durcheinanderbringt."""
        heute = date.today()
        if spalte == "#0":
            return (0, student.nachname.lower(), student.vorname.lower())
        if spalte == "jahrgang":
            return (0, student.jahrgangsstufe) if student.jahrgangsstufe is not None else (1, 0)
        if spalte == "kursung":
            return (0, student.kursung) if student.kursung else (1, "")
        if spalte == "fb":
            letzter = student.fb_besuche[-1] if student.fb_besuche else None
            return (0, letzter) if letzter else (1, date.min)
        if spalte == "baustein":
            baustein, _ = self.az.berechne_status(student)
            return (0, str(baustein).lower()) if baustein else (1, "")
        if spalte == "deadline":
            # Nach Dringlichkeit: rot (bis 7 Tage, auch Vergangenes), lila (nichts
            # vereinbart), gelb (bis 14 Tage), gruen. Darin streng nach Datum, die frueheste
            # zuerst; bei lila erst "Frist vereinbaren!", dann ohne Frist. Gleicher Tag: Name.
            deadline, _ = self.az.deadline_info(student, heute)
            name = (student.nachname.lower(), student.vorname.lower())
            stufe = DRINGLICHKEIT.index(dringlichkeit(deadline, heute))
            if isinstance(deadline, date):
                return (stufe, 0, deadline) + name
            return (stufe, 1 if deadline else 2, heute) + name
        if spalte == "anlass":
            _, anlass = self.az.deadline_info(student, heute)
            return (0, anlass.lower()) if anlass else (1, "")
        return (0, student.nachname.lower())

    def _liste_aktualisieren(self):
        markierung = self.liste.selection()
        self.liste.delete(*self.liste.get_children())
        suche = self.suche_var.get().strip().lower()
        heute = date.today()
        if self._liste_sortierung:
            personen = sorted(self.az.students,
                              key=lambda st: self._spalten_key(st, self._liste_sortierung),
                              reverse=self._liste_umgekehrt)
        else:
            personen = sorted(self.az.students, key=self._sortier_key)
        for s in personen:
            if suche and suche not in s.voller_name.lower():
                continue
            baustein, _ = self.az.berechne_status(s)
            # Angezeigt wird die naechste Frist ueberhaupt -- LZK, frei gesetzte
            # Deadline oder eigener Talk -- mit ihrem Anlass in der Spalte daneben.
            deadline, anlass = self.az.deadline_info(s, heute)
            deadline_text = fmt_datum(deadline) if isinstance(deadline, date) else str(deadline or "")
            # Zeilenfarbe nach Dringlichkeit (rot, lila, gelb, gruen).
            tag = dringlichkeit(deadline, heute)
            jahrgang_text = str(s.jahrgangsstufe) if s.jahrgangsstufe is not None else ""
            fb_symbol = self._fb_symbol(s, heute)
            fb_text = f"{fb_symbol} {fmt_datum(s.letzter_besuch_fb)}" if s.fb_besuche else f"{fb_symbol} nie"
            self.liste.insert("", "end", iid=s.voller_name, text=s.voller_name,
                               values=(jahrgang_text, deadline_text, anlass, baustein,
                                       s.kursung, fb_text),
                               tags=(tag,) if tag else ())
        vorhanden = set(self.liste.get_children())
        neue_markierung = [m for m in markierung if m in vorhanden]
        if neue_markierung:
            # Dass das kein Personenwechsel ist, erkennt _auswahl_geaendert() selbst.
            self.liste.selection_set(neue_markierung)
        # Faellt die Markierung beim Filtern weg, kommt kein Auswahl-Ereignis mehr.
        self._knoepfe_aktualisieren()

    def _knoepfe_aktualisieren(self, _event=None):
        """Knoepfe freigeben oder ausgrauen, je nachdem was ausgewaehlt ist."""
        person = "normal" if self.liste.selection() else "disabled"
        for b in (self.btn_person_entfernen, self.btn_fb_heute,
                  self.btn_fb_nachtragen, self.btn_baustein_neu, self.btn_zusammenfassung):
            b.config(state=person)
        # Bearbeiten/Entfernen beziehen sich auf die markierte Zeile der Baustein-Tabelle.
        baustein = "normal" if self.tabelle.selection() else "disabled"
        for b in (self.btn_baustein_bearbeiten, self.btn_baustein_entfernen):
            b.config(state=baustein)
        # Bewerten nur auf einer Talk-Zeile, nicht auf der Halbjahres-Summe.
        self.btn_talk_bewerten.config(state="normal" if self._markierter_talk() else "disabled")

    def _auswahl_geaendert(self, event=None):
        # Immer zuerst: die Knopf-Zustaende haengen an der Markierung, nicht daran,
        # ob sich die angezeigte Person geaendert hat (Mehrfachauswahl!).
        self._knoepfe_aktualisieren()
        auswahl = self.liste.selection()
        if not auswahl:
            return
        name = auswahl[0]
        neuer = next((s for s in self.az.students if s.voller_name == name), None)
        # Nur bei einem echten Personenwechsel neu laden. Beim Neuaufbau der Liste wird
        # dieselbe Markierung wiederhergestellt -- wuerde das die Detailfelder neu fuellen,
        # verschwaende ein gerade getipptes, noch unvollstaendiges Datum sofort wieder.
        # Eine Sperr-Variable um selection_set() herum reicht dafuer NICHT: Tk stellt
        # <<TreeviewSelect>> verzoegert ueber die Ereignisschleife zu, die Sperre ist dann
        # laengst wieder aufgehoben. Deshalb der Vergleich mit der aktuellen Person.
        if neuer is not None and neuer is self.aktueller_schueler:
            return
        self.aktueller_schueler = neuer
        self._detail_anzeigen()

    def schueler_hinzufuegen(self):
        vorhandene = {s.voller_name for s in self.az.students}
        dlg = SchuelerDialog(self, vorhandene)
        self.wait_window(dlg)
        if dlg.result is None:
            return
        neuer = dlg.result
        neuer.bausteine = [Baustein(name=n, status="Ausstehend") for n in self.az.vorlage_bausteine]
        self.az.students.append(neuer)
        self._markiere_ungespeichert()
        self._liste_aktualisieren()
        self.liste.selection_set(neuer.voller_name)
        self.liste.see(neuer.voller_name)

    def schueler_entfernen(self):
        if not self.aktueller_schueler:
            messagebox.showinfo("Keine Auswahl", "Bitte zuerst eine Person in der Liste auswählen.")
            return
        name = self.aktueller_schueler.voller_name
        if not messagebox.askyesno("Wirklich entfernen?", f"„{name}“ endgültig aus der Liste entfernen?"):
            return
        self.az.students = [s for s in self.az.students if s.voller_name != name]
        self.aktueller_schueler = None
        self._markiere_ungespeichert()
        self._liste_aktualisieren()
        self._detail_leeren()

    def _ausgewaehlte_schueler(self) -> List[Student]:
        iids = set(self.liste.selection())
        return [s for s in self.az.students if s.voller_name in iids]

    def fb_heute_eintragen(self):
        ausgewaehlt = self._ausgewaehlte_schueler()
        if not ausgewaehlt:
            messagebox.showinfo("Keine Auswahl", MEHRFACH_HINWEIS)
            return
        heute = date.today()
        for s in ausgewaehlt:
            s.fb_besuch_eintragen(heute)
        self._markiere_ungespeichert()
        self._liste_aktualisieren()
        if self.aktueller_schueler in ausgewaehlt:
            self._detail_anzeigen()
        namen = ", ".join(s.voller_name for s in ausgewaehlt)
        self.status_leiste.config(text=f"FB-Besuch heute ({fmt_datum(heute)}) eingetragen für: {namen}")

    def fb_nachtragen(self):
        ausgewaehlt = self._ausgewaehlte_schueler()
        if not ausgewaehlt:
            messagebox.showinfo("Keine Auswahl", MEHRFACH_HINWEIS)
            return
        text = simpledialog.askstring(
            "FB-Besuch nachtragen",
            "An welchem Tag waren sie im FB? (TT.MM.JJJJ)",
            initialvalue=fmt_datum(date.today()), parent=self)
        if not text:
            return
        try:
            tag = parse_datum(text)
        except ValueError as e:
            messagebox.showerror("Ungültiges Datum", str(e))
            return
        if tag is None:
            return
        for s in ausgewaehlt:
            s.fb_besuch_eintragen(tag)
        self._markiere_ungespeichert()
        self._liste_aktualisieren()
        if self.aktueller_schueler in ausgewaehlt:
            self._detail_anzeigen()
        namen = ", ".join(s.voller_name for s in ausgewaehlt)
        self.status_leiste.config(text=f"FB-Besuch am {fmt_datum(tag)} nachgetragen für: {namen}")

    # ------------------------------------------------------------------
    # Detailansicht
    # ------------------------------------------------------------------
    def _detail_leeren(self):
        self.name_label.config(text="–")
        self.f_kursung.set("")
        self.f_jahrgang.set("")
        self.f_hjnote.set("")
        self.f_alias.set("")
        self.f_letzter_besuch.set("")
        self.f_deadline.set("")
        self.f_deadline_bem.set("")
        self.deadline_hinweis.config(text="")
        self.tabelle.delete(*self.tabelle.get_children())
        self.talk_tabelle.delete(*self.talk_tabelle.get_children())
        self._knoepfe_aktualisieren()

    def _talks_anzeigen(self):
        """Talk-Liste der Person neu fuellen: je Halbjahr eine Summenzeile."""
        self.talk_tabelle.delete(*self.talk_tabelle.get_children())
        s = self.aktueller_schueler
        if s is None:
            return
        aktuelles = halbjahr_fuer_datum()
        for hj, talks in talks_je_halbjahr(s).items():
            knoten = f"hj:{hj}"
            self.talk_tabelle.insert("", "end", iid=knoten, text=hj, open=(hj == aktuelles),
                                     values=("", "", "", talks_zusammenfassung(talks), ""),
                                     tags=("halbjahr",))
            for t in talks:
                pos = next(i for i, x in enumerate(s.talks) if x is t)
                tags = []
                if t.online_fehlt:
                    tags.append("fehlt")
                elif talk_wartet(t):
                    tags.append("wartet")
                self.talk_tabelle.insert(
                    knoten, "end", iid=f"t:{pos}",
                    text=talk_titel(t) + ("" if talk_zaehlt(t) else " (zählt nicht)"),
                    values=(f"{fmt_datum(t.datum)} {t.uhrzeit}".strip(),
                            TALK_ROLLEN_TEXT.get(t.rolle, t.rolle), t.mit,
                            talk_bewertung_text(t) + (" · online nicht mehr da" if t.online_fehlt else ""),
                            _einzeilig(t.bemerkung)),
                    tags=tuple(tags))

    def _markierter_talk(self):
        s = self.aktueller_schueler
        auswahl = self.talk_tabelle.selection() if s is not None else ()
        if not auswahl or not auswahl[0].startswith("t:"):
            return None
        i = int(auswahl[0][2:])
        return s.talks[i] if 0 <= i < len(s.talks) else None

    def zusammenfassung_zeigen(self):
        s = self.aktueller_schueler
        if s is None:
            return

        def bei_note(hj, note):
            hj_note_setzen(s, hj, note)
            self._markiere_ungespeichert()
            if hj == halbjahr_fuer_datum() and s is self.aktueller_schueler:
                # Kopffeld nachziehen, ohne dass es sich selbst zurueckschreibt.
                self._laden_sperre = True
                self.f_hjnote.set(s.hj_note or "")
                self._laden_sperre = False

        self.wait_window(HjZusammenfassungDialog(self, s, bei_note))

    def talk_bewerten(self):
        t = self._markierter_talk()
        if t is None:
            return
        dlg = TalkDialog(self, t, self.aktueller_schueler.voller_name)
        self.wait_window(dlg)
        if not dlg.result:
            return
        for feld, wert in dlg.result.items():
            setattr(t, feld, wert)
        self._markiere_ungespeichert()
        self._talks_anzeigen()
        self._knoepfe_aktualisieren()

    def _talks_abgleichen(self, client, wartende_nennen: bool = True):
        """Holt die Mathe-Talks und traegt sie bei allen Personen ein. Gibt den
        Berichtstext zurueck (wirft bei Verbindungsfehlern)."""
        je_person = lt_mathe_talks(client.mathe_talks())
        neu, uebernommen, konflikte, fehlen = 0, [], [], []
        for st in self.az.students:
            alias = st.alias.strip().lower()
            if not alias:
                continue
            b = lt_talks_uebernehmen(st, je_person.get(alias, []))
            neu += b["neu"]
            uebernommen += b["uebernommen"]
            konflikte += b["konflikte"]
            fehlen += b["fehlen"]
        warten = sum(len(lt_talks_hochladen_liste(st)) for st in self.az.students)
        text = f"Mathe-Talks: {neu} neu eingetragen, {len(uebernommen)} von online übernommen."
        if warten and wartende_nennen:
            text += (f"\n{warten} hier geänderte Bewertung(en) warten aufs Hochladen "
                     "(„⟳ Synchronisieren“ bietet sie an).")
        for titel, liste in (("Hier und online verschieden geändert -- hier bleibt", konflikte),
                             ("Online nicht mehr vorhanden -- hier markiert; löschen über „⟳ Synchronisieren“",
                              fehlen),
                             ("Von online übernommen", uebernommen)):
            if liste:
                text += f"\n\n{titel} ({len(liste)}):\n" + "\n".join(liste[:15])
                if len(liste) > 15:
                    text += f"\n... und {len(liste) - 15} weitere"
        return text, bool(neu or uebernommen or fehlen)

    def talks_abrufen(self):
        if self._dubletten_melden("Mathe-Talks abrufen"):
            return
        angemeldet = self._lt_anmelden()
        if not angemeldet:
            return
        client, klasse = angemeldet
        try:
            text, geaendert = self._talks_abgleichen(client)
        except Exception as e:
            messagebox.showerror("Mathe-Talks abrufen", f"Abruf fehlgeschlagen:\n{e}")
            return
        if geaendert:
            self._markiere_ungespeichert()
        self._talks_anzeigen()
        self._knoepfe_aktualisieren()
        self._bericht("Mathe-Talks abrufen", f"Tandem {klasse}.\n{text}\n\nNoch speichern nicht vergessen.")

    def _talk_auftraege_alle(self):
        return [(st, t, was, hier, online)
                for st in self.az.students
                for t, was, hier, online in lt_talks_hochladen_liste(st)]

    def talks_hochladen(self):
        vorher = self._talk_auftraege_alle()
        if not vorher:
            self._melde("Mathe-Talks: hier ist nichts geändert, was hochzuladen wäre.")
            return
        if self._dubletten_melden("Mathe-Talk-Bewertungen hochladen"):
            return
        angemeldet = self._lt_anmelden()
        if not angemeldet:
            return
        client, klasse = angemeldet
        # Erst abrufen, wie "⟳ Synchronisieren": hat online jemand die buchende Person
        # getauscht, gehoert die Buchung jetzt einer anderen Person. Der Eintrag hier ist
        # danach "online nicht mehr da" und geht nicht hoch - statt die Bewertung der
        # falschen Person zu geben. Klappt der Abruf nicht, geht nichts hoch.
        try:
            abruf_text, geaendert = self._talks_abgleichen(client, wartende_nennen=False)
        except Exception as e:
            messagebox.showerror("Mathe-Talk-Bewertungen hochladen",
                                 "Vor dem Hochladen ließ sich der Stand online nicht abrufen – "
                                 f"es wurde nichts hochgeladen.\n\n{e}")
            return
        if geaendert:
            self._markiere_ungespeichert()
            self._talks_anzeigen()
        auftraege = self._talk_auftraege_alle()
        noch_da = {id(t) for _, t, *_ in auftraege}
        zurueck = sorted({f"{st.voller_name}: {fmt_datum(t.datum)} {t.thema or 'Talk'}"
                          + (" – gehört online nicht mehr zu dieser Person" if t.online_fehlt else "")
                          for st, t, *_ in vorher if id(t) not in noch_da})
        nachtrag = ""
        if zurueck:
            nachtrag += ("\n\nNach dem Abruf nicht mehr hochzuladen (bitte in OSKlar prüfen):\n"
                         + "\n".join(zurueck))
        nachtrag += f"\n\nVorher abgerufen:\n{abruf_text}"
        if not auftraege:
            self._bericht("Mathe-Talk-Bewertungen hochladen", "Es ist nichts mehr hochzuladen." + nachtrag)
            return
        dlg = TalkHochladenDialog(self, auftraege, klasse)
        self.wait_window(dlg)
        if not dlg.result:
            return
        erledigt, fehler = [], []
        for st, t, was, hier, _online in auftraege:
            name = f"{st.voller_name}: {fmt_datum(t.datum)} {t.thema}"
            try:
                if was == "bewertung":
                    client.talk_bewerten(t.rolle, t.online_id, hier["status"], hier["flammen"], hier["emoji"])
                else:
                    client.talk_thema(t.session_id, hier)
            except Exception as e:
                fehler.append(f"{name} ({'Bewertung' if was == 'bewertung' else 'Thema'}): {e}")
                continue
            talk_hochgeladen(t, was)
            erledigt.append(f"{name} -- {'Bewertung' if was == 'bewertung' else 'Thema'}")
        self._markiere_ungespeichert()
        self._talks_anzeigen()
        text = f"{len(erledigt)} von {len(auftraege)} Änderung(en) hochgeladen."
        if erledigt:
            text += "\n\n" + "\n".join(erledigt)
        if fehler:
            text += "\n\nNicht geklappt:\n" + "\n".join(fehler)
        text += nachtrag
        if fehler:
            messagebox.showwarning("Mathe-Talk-Bewertungen hochladen", text)
        else:
            self._bericht("Mathe-Talk-Bewertungen hochladen", text + "\n\nNoch speichern nicht vergessen.")

    def _detail_anzeigen(self):
        s = self.aktueller_schueler
        if s is None:
            self._detail_leeren()
            return
        self._laden_sperre = True
        self.name_label.config(text=s.voller_name)
        self.f_kursung.set(s.kursung or "")
        self.f_jahrgang.set(str(s.jahrgangsstufe) if s.jahrgangsstufe else "")
        self.f_hjnote.set(s.hj_note or "")
        self.f_alias.set(s.alias or "")
        self.f_letzter_besuch.set(fmt_datum(s.letzter_besuch_fb))
        self.f_deadline.set(fmt_datum(s.sonstige_deadline))
        self.f_deadline_bem.set(s.sonstige_deadline_bemerkung or "")
        self.deadline_hinweis.config(text="")
        self._laden_sperre = False

        self.tabelle.delete(*self.tabelle.get_children())
        aktueller, _ = self.az.berechne_status(s)

        # Anzeige-Reihenfolge; die iid bleibt der echte Listenindex, damit
        # Bearbeiten und Entfernen weiterhin die richtige Zeile treffen.
        eintraege = list(enumerate(s.bausteine))
        if self._bausteine_sortierung:
            eintraege.sort(key=lambda p: self._baustein_key(p[1], self._bausteine_sortierung),
                           reverse=self._bausteine_umgekehrt)

        # LZK-Spalten bis zur groessten Anzahl LZK der Person (mindestens zwei).
        vorgaben = self.az.vorlage_lzk
        self.tabelle.configure(displaycolumns=self._baustein_spalten(
            max([LZK_ANZAHL_STANDARD] + [lzk_anzahl(b, vorgaben) for b in s.bausteine])))

        for i, b in eintraege:
            tags = []
            if aktueller and b.name == aktueller:
                tags.append("aktuell")
            if b.status in STATUS_FARBEN:
                tags.append(b.status)
            anzahl, zellen = lzk_anzahl(b, vorgaben), []
            for nr in LZK_NUMMERN:
                if nr > anzahl:
                    zellen += ["–", ""]       # diese LZK hat der Baustein nicht
                    continue
                zellen += [_mit_bemerkung(fmt_datum(getattr(b, f"lzk_datum_{nr}")), getattr(b, f"lzk_bem_{nr}")),
                           _note_mit_ergebnis(getattr(b, f"lzk_note_{nr}"), getattr(b, f"lzk_ergebnis_{nr}"),
                                              self._prozent_zelle(b, nr))]
            self.tabelle.insert("", "end", iid=str(i), text=b.name,
                                 values=(b.status, *zellen, b.halbjahr, _einzeilig(b.bemerkung)),
                                 tags=tuple(tags))
        self._talks_anzeigen()
        # Die Tabelle wurde gerade neu gefuellt, also ist keine Zeile mehr markiert:
        # Bearbeiten/Entfernen muessen wieder ausgrauen.
        self._knoepfe_aktualisieren()

    @staticmethod
    def _baustein_spalten(anzahl: int) -> list:
        """Sichtbare Spalten der Bausteintabelle: LZK und Note bis zur LZK `anzahl`."""
        lzk = [sp for nr in range(1, min(anzahl, len(LZK_NUMMERN)) + 1) for sp in (f"lzk{nr}", f"note{nr}")]
        return ["status", *lzk, "halbjahr", "bemerkung"]

    def _prozent_zelle(self, b: Baustein, nr: int) -> str:
        """Prozent aus den Punkten fuer die Tabelle ("" ohne Punkte)."""
        a = baustein_auswertung(b, nr, self.az.notenspiegel)
        return prozent_text(a["prozent"]) if a else ""

    def _baustein_key(self, b: Baustein, spalte):
        """Sortierschluessel je Spalte. Leere Werte ans Ende."""
        def txt(wert):
            wert = (wert or "").strip().lower()
            return (0, wert) if wert else (1, "")
        if spalte == "#0":
            return txt(b.name)
        if spalte == "status":
            return txt(b.status)
        if spalte == "halbjahr":
            return txt(b.halbjahr)
        if spalte == "bemerkung":
            return txt(b.bemerkung)
        if spalte.startswith("note"):
            return txt(getattr(b, f"lzk_note_{spalte[4:]}"))
        if spalte.startswith("lzk"):
            d = getattr(b, f"lzk_datum_{spalte[3:]}")
            return (0, d) if d else (1, date.min)
        return txt(b.name)

    def _bausteine_sortieren(self, spalte):
        """Spaltenkopf angeklickt: sortieren, umkehren, zurueck zur Dateireihenfolge."""
        if self._bausteine_sortierung != spalte:
            self._bausteine_sortierung, self._bausteine_umgekehrt = spalte, False
        elif not self._bausteine_umgekehrt:
            self._bausteine_umgekehrt = True
        else:
            self._bausteine_sortierung, self._bausteine_umgekehrt = None, False
        self._detail_anzeigen()

    def _kopf_uebernehmen(self):
        if getattr(self, "_laden_sperre", False) or not self.aktueller_schueler:
            return
        s = self.aktueller_schueler
        s.kursung = self.f_kursung.get()
        try:
            s.jahrgangsstufe = int(self.f_jahrgang.get()) if self.f_jahrgang.get().strip() else None
        except ValueError:
            pass
        hj_note_setzen(s, halbjahr_fuer_datum(), self.f_hjnote.get())
        s.alias = self.f_alias.get().strip().lower()
        s.sonstige_deadline_bemerkung = self.f_deadline_bem.get().strip()
        # Beim Tippen ist das Datum zwischendurch unvollstaendig; solange wird
        # der bisherige Wert einfach behalten und der Hinweis angezeigt.
        roh = self.f_deadline.get().strip()
        if not roh:
            s.sonstige_deadline = None
            self.deadline_hinweis.config(text="")
        else:
            try:
                s.sonstige_deadline = parse_datum(roh)
                self.deadline_hinweis.config(text="")
            except ValueError:
                self.deadline_hinweis.config(text="Datum bitte als TT.MM.JJJJ")
        self._markiere_ungespeichert()
        # Kein selection_set mehr: die Markierung stellt _liste_aktualisieren() selbst
        # wieder her, und ein zweites Setzen loeste erneut <<TreeviewSelect>> aus.
        self._liste_spaeter_aktualisieren()

    def _liste_spaeter_aktualisieren(self, verzoegerung=500):
        """Liste erst kurz nach dem letzten Tastendruck neu aufbauen."""
        if self._liste_timer is not None:
            self.after_cancel(self._liste_timer)
        self._liste_timer = self.after(verzoegerung, self._liste_jetzt_aktualisieren)

    def _liste_jetzt_aktualisieren(self):
        self._liste_timer = None
        self._liste_aktualisieren()

    # ------------------------------------------------------------------
    # Lerntheken-App: Aliasse pflegen und exportieren
    # ------------------------------------------------------------------
    def aliasse_ergaenzen(self):
        """Fuellt leere Aliasse mit dem Vorschlag "2 Buchstaben Vorname . 2
        Buchstaben Nachname". Bereits eingetragene Aliasse bleiben unangetastet.

        Mehrdeutigkeiten (zwei Personen ergaeben denselben Alias) werden NICHT
        automatisch aufgeloest, sondern gemeldet -- sonst bekaemen zwei Personen
        stillschweigend denselben Zugang.
        """
        if not self.az.students:
            messagebox.showinfo("Aliasse", "Keine Personen vorhanden.")
            return

        vergeben = {s.alias.strip().lower() for s in self.az.students if s.alias.strip()}
        ergaenzt, konflikte = [], []
        for s in self.az.students:
            if s.alias.strip():
                continue
            vorschlag = alias_vorschlag(s.vorname, s.nachname)
            if not vorschlag:
                konflikte.append(f"{s.voller_name}: kein Vorschlag ableitbar")
                continue
            if vorschlag in vergeben:
                konflikte.append(f"{s.voller_name}: '{vorschlag}' ist schon vergeben")
                continue
            s.alias = vorschlag
            vergeben.add(vorschlag)
            ergaenzt.append(f"{s.voller_name} -> {vorschlag}")

        if ergaenzt:
            self._markiere_ungespeichert()
            self._liste_aktualisieren()
            if self.aktueller_schueler:
                self.f_alias.set(self.aktueller_schueler.alias or "")

        text = f"{len(ergaenzt)} Alias(se) ergaenzt."
        if ergaenzt:
            text += "%s%s" % ("\n\n", "\n".join(ergaenzt[:15]))
            if len(ergaenzt) > 15:
                text += f"\n... und {len(ergaenzt) - 15} weitere"
        if konflikte:
            text += "\n\nBitte von Hand eintragen:\n" + "\n".join(konflikte)
        self._bericht("Aliasse ergänzen", text)

    def _alias_dubletten(self):
        """{alias: [Namen]} fuer Aliasse, die mehr als einmal vergeben sind.

        Von Hand eingetragene Aliasse werden nirgends gegen die anderen
        geprueft; ohne diese Kontrolle bekaeme beim Abruf nur eine der beiden
        Personen ihre Zahlen -- und zwar stillschweigend.
        """
        nach_alias = {}
        for s in self.az.students:
            a = s.alias.strip().lower()
            if a:
                nach_alias.setdefault(a, []).append(s.voller_name)
        return {a: n for a, n in nach_alias.items() if len(n) > 1}

    def _dubletten_melden(self, titel) -> bool:
        """Meldet doppelte Aliasse. True = es gibt welche, Aktion abbrechen."""
        dubletten = self._alias_dubletten()
        if not dubletten:
            return False
        text = "\n".join(f"{a}: " + ", ".join(namen)
                         for a, namen in sorted(dubletten.items()))
        messagebox.showerror(
            titel,
            "Derselbe Lerntheken-Alias ist mehrfach vergeben:\n\n" + text +
            "\n\nBitte zuerst eindeutig machen -- sonst bekaeme nur eine der "
            "Personen ihre Ergebnisse.")
        return True

    def aliasse_exportieren(self):
        """Schreibt die Liste fuer den Bulk-Import der Lerntheken-App:
        eine Zeile je Person, "alias,passwort".
        """
        if self._dubletten_melden("Aliasse exportieren"):
            return
        ohne = [s for s in self.az.students if not s.alias.strip()]
        mit = [s for s in self.az.students if s.alias.strip()]
        if not mit:
            messagebox.showwarning(
                "Aliasse exportieren",
                "Keine Aliasse gepflegt.\n\nZuerst 'Bearbeiten -> Fehlende "
                "Lerntheken-Aliasse ergaenzen...' benutzen.")
            return

        passwort = simpledialog.askstring(
            "Start-Passwort",
            "Start-Passwort fuer die neuen Konten (mind. 4 Zeichen).\n\n"
            "Alle exportierten Konten bekommen dasselbe -- lass es die\n"
            "Schueler:innen beim ersten Login aendern.",
            parent=self)
        if passwort is None:
            return
        if len(passwort) < 4:
            messagebox.showerror("Start-Passwort", "Mindestens 4 Zeichen.")
            return

        pfad = filedialog.asksaveasfilename(
            title="Aliasse exportieren", defaultextension=".txt",
            initialfile="lerntheke_konten.txt",
            filetypes=[("Textdatei", "*.txt")])
        if not pfad:
            return
        try:
            with open(pfad, "w", encoding="utf-8") as f:
                for s in sorted(mit, key=lambda x: (x.nachname, x.vorname)):
                    f.write(f"{s.alias.strip().lower()},{passwort}\n")
        except OSError as e:
            messagebox.showerror("Aliasse exportieren", f"Konnte nicht schreiben:\n{e}")
            return

        hinweis = (f"{len(mit)} Konten exportiert nach:\n{pfad}\n\n"
                   "Inhalt in der Lerntheken-App unter 'Mehrere anlegen' einfuegen.")
        if ohne:
            hinweis += (f"\n\nOhne Alias und daher NICHT dabei ({len(ohne)}):\n"
                        + "\n".join(s.voller_name for s in ohne[:10]))
            if len(ohne) > 10:
                hinweis += f"\n... und {len(ohne) - 10} weitere"
        self._bericht("Aliasse exportieren", hinweis)

    def freie_lzk_zuordnen(self):
        """Freie Mathe-LZK (online ohne Lerntheke) den Bausteinen zuordnen.

        Ziel sind von Hand gepflegte Bausteine - die fasst der Abruf bewusst nie an.
        Deshalb geschieht hier nichts stillschweigend: erst die Unterschiede, dann
        die Richtung. Leere Felder ueberschreiben in keiner Richtung etwas
        Eingetragenes; alte Werte stehen im Bericht, damit nichts spurlos verschwindet.
        """
        titel_fenster = "Freie Mathe-LZK zuordnen"
        if not self.az.students:
            messagebox.showinfo(titel_fenster, "Keine Personen vorhanden.")
            return
        if self._dubletten_melden(titel_fenster):
            return
        angemeldet = self._lt_anmelden()
        if not angemeldet:
            return
        client, klasse = angemeldet
        try:
            konten, _titel = self._lt_serverstand(client, neu_laden=True)
        except Exception as e:
            messagebox.showerror(titel_fenster, f"Abruf fehlgeschlagen:\n{e}")
            return

        je_konto = {(k.get("username") or "").lower(): k
                    for k in konten if k.get("aktiv", True)}
        paare, offen = [], []
        for student in self.az.students:
            konto = je_konto.get(student.alias.strip().lower()) if student.alias.strip() else None
            if not konto:
                continue
            p, o = lt_freie_lzk_abgleich(student, konto)
            paare += p
            offen += o

        dlg = FreieLzkDialog(self, paare, offen, klasse)
        self.wait_window(dlg)
        if not dlg.result:
            return
        unterschiede = [x for x in paare if not x["gleich"]]
        text_erg = lambda w: LZK_ERGEBNIS_TEXT.get(w, "–") if w else "–"
        zeile = lambda x: f"{x['person']} · {x['baustein'].name} (LZK {x['nummer']})"

        if dlg.result == "server_zu_liste":
            geaendert, leer = [], []
            for x in unterschiede:
                b, nr, teile = x["baustein"], x["nummer"], []
                if x["online_datum"] and x["online_datum"] != x["hier_datum"]:
                    setattr(b, f"lzk_datum_{nr}", x["online_datum"])
                    teile.append(f"Datum {fmt_datum(x['hier_datum']) or '–'} → {fmt_datum(x['online_datum'])}")
                if x["online_erg"] and x["online_erg"] != x["hier_erg"]:
                    setattr(b, f"lzk_ergebnis_{nr}", x["online_erg"])
                    teile.append(f"Ergebnis {text_erg(x['hier_erg'])} → {text_erg(x['online_erg'])}")
                if teile:
                    in_bearbeitung = lzk_import_status(b, x["online_datum"] or x["hier_datum"])
                    if (x["online_erg"] and x["online_erg"] != x["hier_erg"]
                            and lzk_abschluss_status(b, self.az.vorlage_lzk)):
                        teile.append("Status jetzt „Abgeschlossen“")
                    elif in_bearbeitung:
                        teile.append("Status jetzt „In Bearbeitung“")
                    geaendert.append(f"{zeile(x)}: " + ", ".join(teile))
                else:
                    leer.append(f"{zeile(x)}: online leer – hier bleibt alles")
            # Ab jetzt gilt der Stand online als gemeinsamer Ausgangspunkt.
            verknuepft = self._lzk_frei_verknuepfen(paare)
            if geaendert or verknuepft:
                self._markiere_ungespeichert()
            if geaendert:
                self._detail_anzeigen()
                # Status und Termin aendern die Fristen-Spalte der Liste.
                self._liste_aktualisieren()
            text = f"{len(geaendert)} LZK in die Bausteine übernommen."
            if geaendert:
                text += "\n\n" + "\n".join(geaendert) + "\n\nNoch speichern nicht vergessen."
            if leer:
                text += "\n\nÜbersprungen:\n" + "\n".join(leer)
            self._bericht(titel_fenster, text)
            return

        gesendet, fehler, leer = [], [], []
        fehlgeschlagen = set()
        for x in unterschiede:
            felder, teile = {}, []
            if x["hier_datum"] and x["hier_datum"] != x["online_datum"]:
                felder["datum"] = x["hier_datum"]
                teile.append(f"Datum {fmt_datum(x['online_datum']) or '–'} → {fmt_datum(x['hier_datum'])}")
            ziel = lzk_ergebnis_zum_server(x["hier_erg"])
            if ziel and x["hier_erg"] != x["online_erg"]:
                felder["status"], felder["pokale"] = ziel
                teile.append(f"Ergebnis {text_erg(x['online_erg'])} → {text_erg(x['hier_erg'])}")
            if not felder:
                leer.append(f"{zeile(x)}: hier leer – online bleibt alles")
                continue
            try:
                client.lzk_aendern(x["id"], **felder)
            except Exception as e:
                fehler.append(f"{zeile(x)}: {e}")
                fehlgeschlagen.add(x["id"])
                continue
            gesendet.append(f"{zeile(x)}: " + ", ".join(teile))
            # Gemerkten Serverstand nachziehen.
            eintrag = x["eintrag"]
            if "datum" in felder:
                eintrag["datum"] = felder["datum"].isoformat()
            if "status" in felder:
                eintrag["status"], eintrag["pokale"] = felder["status"], felder["pokale"]

        if self._lzk_frei_verknuepfen(paare, ausser=fehlgeschlagen):
            self._markiere_ungespeichert()
        text = f"{len(gesendet)} LZK auf dem Server geändert (Tandem {klasse})."
        if gesendet:
            text += "\n\n" + "\n".join(gesendet)
        if leer:
            text += "\n\nÜbersprungen:\n" + "\n".join(leer)
        if fehler:
            text += "\n\nNicht geklappt:\n" + "\n".join(fehler)
            messagebox.showwarning(titel_fenster, text)
        else:
            self._bericht(titel_fenster, text)

    def lzk_ergebnisse_abgleichen(self):
        """LZK-Ergebnisse (bestanden/Flammen) zwischen Liste und Lerntheken-App.

        Bewertet werden darf an beiden Stellen, deshalb keine automatische
        Zusammenfuehrung: Unterschiede zeigen, Richtung waehlen. Ein leeres
        Ergebnis ueberschreibt nie ein eingetragenes - in keiner Richtung.
        Geschrieben wird ueber dieselbe Schnittstelle wie die Termine; das
        Datum auf dem Server geht dabei unveraendert mit.
        """
        titel_fenster = "LZK-Ergebnisse abgleichen"
        if not self.az.students:
            messagebox.showinfo(titel_fenster, "Keine Personen vorhanden.")
            return
        if self._dubletten_melden(titel_fenster):
            return
        angemeldet = self._lt_anmelden()
        if not angemeldet:
            return
        client, klasse = angemeldet
        try:
            konten, titel = self._lt_serverstand(client, neu_laden=True)
        except Exception as e:
            messagebox.showerror(titel_fenster, f"Abruf fehlgeschlagen:\n{e}")
            return

        je_konto = {(k.get("username") or "").lower(): k
                    for k in konten if k.get("aktiv", True)}
        unterschiede, ohne_konto = [], []
        for student in self.az.students:
            alias = student.alias.strip().lower()
            if not alias:
                continue
            konto = je_konto.get(alias)
            if not konto:
                ohne_konto.append(f"{student.voller_name} ({alias})")
                continue
            unterschiede += lt_lzk_ergebnis_unterschiede(student, konto, titel)

        dlg = LzkErgebnisAbgleichDialog(self, unterschiede, ohne_konto, klasse)
        self.wait_window(dlg)
        if not dlg.result:
            return
        text_von = lambda w: LZK_ERGEBNIS_TEXT.get(w, "–")
        zeile = lambda u: f"{u['person']} · {u['titel']} ({u['typ']})"

        if dlg.result == "server_zu_liste":
            uebernommen, leer = [], []
            for u in unterschiede:
                if not u["online"]:
                    leer.append(f"{zeile(u)}: online nicht bewertet – hier bleibt {text_von(u['hier'])}")
                    continue
                setattr(u["baustein"], f"lzk_ergebnis_{u['nummer']}", u["online"])
                uebernommen.append(f"{zeile(u)}: {text_von(u['hier'])} → {text_von(u['online'])}")
            if uebernommen:
                self._markiere_ungespeichert()
                self._detail_anzeigen()
            text = f"{len(uebernommen)} Ergebnis(se) aus der Lerntheken-App übernommen."
            if uebernommen:
                text += "\n\n" + "\n".join(uebernommen) + "\n\nNoch speichern nicht vergessen."
            if leer:
                text += "\n\nÜbersprungen:\n" + "\n".join(leer)
            self._bericht(titel_fenster, text)
            return

        gesendet, fehler, leer = [], [], []
        for u in unterschiede:
            ziel = lzk_ergebnis_zum_server(u["hier"])
            if ziel is None:
                leer.append(f"{zeile(u)}: hier nicht bewertet – online bleibt {text_von(u['online'])}")
                continue
            status, pokale = ziel
            try:
                client.lzk_setzen(u["user_id"], u["lerntheke"], u["typ"], u["datum_server"], status, pokale)
            except Exception as e:
                fehler.append(f"{zeile(u)}: {e}")
                continue
            gesendet.append(f"{zeile(u)}: {text_von(u['online'])} → {text_von(u['hier'])}")
            # Gemerkten Serverstand nachziehen - sonst schickte der Termin-Abgleich
            # beim naechsten Mal das alte Ergebnis mit.
            for konto in self._lt_konten or []:
                if konto.get("id") != u["user_id"]:
                    continue
                eintraege = konto.get("lzk") or []
                konto["lzk"] = eintraege
                vorhanden = next((e for e in eintraege if e.get("lerntheke") == u["lerntheke"]
                                  and e.get("typ") == u["typ"]), None)
                if vorhanden is None:
                    eintraege.append({"typ": u["typ"], "lerntheke": u["lerntheke"],
                                      "datum": u["datum_server"], "status": status, "pokale": pokale})
                else:
                    vorhanden["status"], vorhanden["pokale"] = status, pokale

        text = f"{len(gesendet)} von {len(unterschiede)} Ergebnis(sen) zum Server geschickt (Tandem {klasse})."
        if gesendet:
            text += "\n\n" + "\n".join(gesendet)
        if leer:
            text += "\n\nÜbersprungen:\n" + "\n".join(leer)
        if fehler:
            text += "\n\nNicht geklappt:\n" + "\n".join(fehler)
            messagebox.showwarning(titel_fenster, text)
        else:
            self._bericht(titel_fenster, text)

    def kursungen_abgleichen(self):
        """Mathe-Kursungen zwischen dieser Liste und der Lerntheken-App abgleichen.

        Beide Seiten duerfen gepflegt werden, deshalb gibt es keine automatische
        Zusammenfuehrung: erst werden die Unterschiede gezeigt, dann waehlt man die
        Richtung. Nur Mathe -- Student.kursung ist EIN Wert, waehrend online jedes
        Fach seine eigene Kursung hat; Englisch und Deutsch bleiben unberuehrt.
        """
        angemeldet = self._lt_anmelden()
        if not angemeldet:
            return
        client, klasse = angemeldet
        try:
            konten = client.studierende()
        except Exception as e:
            messagebox.showerror("Kursungen abgleichen",
                                 f"Konten konnten nicht geladen werden:\n{e}")
            return

        je_konto = {(k.get("username") or "").lower(): k
                    for k in konten if k.get("aktiv", True)}
        unterschiede, ohne_alias = [], []
        for s in self.az.students:
            alias = s.alias.strip().lower()
            konto = je_konto.get(alias) if alias else None
            if not konto:
                ohne_alias.append(f"{s.voller_name} ({alias or 'kein Alias'})")
                continue
            hier = (s.kursung or "").strip().upper()
            dort = (konto.get("kurs") or "").strip().upper()
            if hier != dort:
                unterschiede.append((s, konto, hier, dort))

        dlg = KursungAbgleichDialog(self, unterschiede, ohne_alias, klasse)
        self.wait_window(dlg)
        if not dlg.result:
            return

        if dlg.result == "server_zu_liste":
            for s, _konto, _hier, dort in unterschiede:
                s.kursung = dort
            self._markiere_ungespeichert()
            self._liste_aktualisieren()
            if self.aktueller_schueler:
                self.f_kursung.set(self.aktueller_schueler.kursung or "")
            self._bericht("Kursungen abgleichen",
                          f"{len(unterschiede)} Kursung(en) aus der Lerntheken-App übernommen.\n\n"
                          + "\n".join(f"{s.voller_name}: {hier or '–'} → {dort or '–'}"
                                      for s, _k, hier, dort in unterschiede)
                          + "\n\nNoch speichern nicht vergessen.")
            return

        # Richtung Server: nur E/G sind dort gueltig. Ein leeres Feld hier wuerde
        # online etwas loeschen, was es gar nicht gibt -- das wird uebersprungen und
        # im Bericht benannt, statt stillschweigend ein 'E' zu erfinden.
        erledigt, fehler, leer = [], [], []
        for s, konto, hier, dort in unterschiede:
            if hier not in ("E", "G"):
                leer.append(f"{s.voller_name}: hier nichts eingetragen (online bleibt {dort or '–'})")
                continue
            try:
                client.kurs_setzen(konto["id"], hier)
            except Exception as e:
                fehler.append(f"{s.voller_name}: {e}")
                continue
            erledigt.append(f"{s.voller_name}: {dort or '–'} → {hier}")

        text = f"{len(erledigt)} von {len(unterschiede)} Kursung(en) zum Server geschickt."
        if erledigt:
            text += "\n\n" + "\n".join(erledigt)
        if leer:
            text += "\n\nÜbersprungen:\n" + "\n".join(leer)
        if fehler:
            text += "\n\nNicht geklappt:\n" + "\n".join(fehler)
        if fehler:
            messagebox.showwarning("Kursungen abgleichen", text)
        else:
            self._bericht("Kursungen abgleichen", text)

    def alias_umbenennen(self):
        """Benennt ein bestehendes Konto auf dem Server um.

        Nur der Kontoname aendert sich. Fortschritt, LZK-Eintraege, Talks bzw.
        Fachbuero-Termine und Flammen bleiben vollstaendig erhalten -- auf
        dem Server haengt alles an der Konto-ID, nicht am Namen. Deshalb ist das
        der richtige Weg statt "loeschen und neu anlegen", was den ganzen
        Verlauf vernichten wuerde.
        """
        angemeldet = self._lt_anmelden()
        if not angemeldet:
            return
        client, klasse = angemeldet
        try:
            konten = client.studierende()
        except Exception as e:
            messagebox.showerror("Alias umbenennen",
                                 f"Konten konnten nicht geladen werden:\n{e}")
            return
        konten = [k for k in konten if k.get("username")]
        if not konten:
            messagebox.showinfo("Alias umbenennen",
                                f"Fuer {klasse} gibt es noch keine Konten.")
            return

        # Zu jedem Server-Konto den lokalen Klarnamen zeigen, damit in der Liste
        # erkennbar ist, wer hinter einem Kuerzel steckt.
        namen_zu_alias = {}
        for s in self.az.students:
            a = s.alias.strip().lower()
            if a:
                namen_zu_alias[a] = s.voller_name

        dlg = AliasUmbenennenDialog(self, konten, namen_zu_alias)
        self.wait_window(dlg)
        if not dlg.result:
            return
        auftraege = dlg.result

        uebersicht = "\n".join(f"{k.get('username')} -> {n}" for k, n in auftraege)
        if not messagebox.askyesno(
                "Aliasse umbenennen",
                f"{len(auftraege)} Konto(s) umbenennen?\n\n{uebersicht}\n\n"
                "Fortschritt, LZK-Termine, Talks und Flammen bleiben "
                "erhalten.\nDie Personen melden sich ab sofort mit dem NEUEN "
                "Namen an."):
            return

        # Jede Umbenennung einzeln: schlaegt eine fehl, laufen die uebrigen
        # trotzdem durch. Am Ende steht, was geklappt hat und was nicht.
        erledigt, fehler, mitgezogen = [], [], []
        for konto, neu in auftraege:
            alt = (konto.get("username") or "").lower()
            try:
                jetzt = client.umbenennen(konto["id"], neu)
            except ValueError as e:      # z.B. Name schon vergeben
                fehler.append(f"{alt}: {e}")
                continue
            except Exception as e:
                fehler.append(f"{alt}: {e}")
                continue
            erledigt.append(f"{alt} -> {jetzt}")
            # Lokalen Alias mitziehen, sonst laufen App und Server auseinander.
            for s in self.az.students:
                if s.alias.strip().lower() == alt:
                    s.alias = jetzt
                    mitgezogen.append(s.voller_name)

        if mitgezogen:
            self._markiere_ungespeichert()
            self._liste_aktualisieren()
            if self.aktueller_schueler:
                self.f_alias.set(self.aktueller_schueler.alias or "")

        text = f"{len(erledigt)} von {len(auftraege)} umbenannt."
        if erledigt:
            text += "\n\n" + "\n".join(erledigt)
        if mitgezogen:
            text += "\n\nLokale Aliasse mitgezogen: " + ", ".join(mitgezogen)
        if fehler:
            text += "\n\nNicht geklappt:\n" + "\n".join(fehler)
        # Fehler bleiben modal: da muss man hinschauen. Der geglueckte Fall wandert
        # ins Berichtsfenster, damit die Liste der Umbenennungen nachlesbar bleibt.
        if fehler:
            messagebox.showwarning("Aliasse umbenennen", text)
        else:
            self._bericht("Aliasse umbenennen", text)
    # ------------------------------------------------------------------
    # Lerntheken-App: Einstellungen, Ergebnisse abrufen, LZK-Termine zurueckschreiben
    # ------------------------------------------------------------------
    def _lt_einstellungen_laden(self) -> dict:
        """Server-Adresse und Admin-Benutzername liegen neben der Anwendung.

        Das PASSWORT wird bewusst nicht gespeichert -- es wird bei jeder Aktion
        neu abgefragt. Sonst laege ein Admin-Zugang im Klartext auf der Platte.
        Wo genau, sagt einstellungen_pfad() (gebaute App: nicht im Paket).
        """
        pfad = einstellungen_pfad()
        try:
            with open(pfad, encoding="utf-8") as f:
                return json.load(f)
        except (OSError, ValueError):
            return {}

    def _lt_einstellungen_speichern(self, werte: dict):
        """Schreibt die uebergebenen Werte in die Einstellungsdatei -- als
        Ergaenzung, damit z.B. die zuletzt geoeffnete Arbeitsdatei nicht
        verlorengeht, wenn nur die Serveradresse geaendert wird."""
        pfad = einstellungen_pfad()
        bestand = self._lt_einstellungen_laden()
        bestand.update(werte)
        os.makedirs(os.path.dirname(pfad), exist_ok=True)
        with open(pfad, "w", encoding="utf-8") as f:
            json.dump(bestand, f, indent=2, ensure_ascii=False)

    def app_einstellungen(self):
        cfg = self._lt_einstellungen_laden()
        dlg = LerntheckenEinstellungenDialog(self, cfg)
        self.wait_window(dlg)
        if dlg.result is not None:
            self._lt_einstellungen_speichern(dlg.result)
            self._melde("Einstellungen der Lerntheken-App gespeichert.")

    def _offline_umschalten(self):
        offline = bool(self.offline_var.get())
        self._lt_einstellungen_speichern({"offline": offline})
        if offline:
            # Bestehende Anmeldung fallen lassen, damit auch wirklich nichts
            # mehr hinausgeht, solange der Modus an ist.
            self._lt_client = None
            self._lt_konten = None
            self.status_leiste.config(
                text="Offline: es wird nichts gesendet oder abgerufen. "
                     "Alles andere funktioniert wie gewohnt.")
        else:
            self._lt_login_abgelehnt = False
            self.status_leiste.config(text="Offline-Modus aus.")

    def _ist_offline(self) -> bool:
        return bool(getattr(self, "offline_var", None) and self.offline_var.get())

    def _lt_anmelden(self, still: bool = False):
        """Meldet sich an der Lerntheken-App an -- einmal pro Programmstart.

        Danach wird die bestehende Sitzung wiederverwendet; das Passwort wird
        nur beim ersten Mal abgefragt und nirgends gespeichert. `still=True`
        laesst automatische Ablaeufe schweigen, statt Fenster aufzumachen.
        """
        if self._lt_client is not None:
            return self._lt_client, self._lt_klasse
        if self._ist_offline():
            if still:
                return None
            if not messagebox.askyesno(
                    "Offline",
                    "Der Offline-Modus ist eingeschaltet -- es wird nichts "
                    "gesendet oder abgerufen.\n\nJetzt online gehen?"):
                return None
            self.offline_var.set(False)
            self._offline_umschalten()
        if still and self._lt_login_abgelehnt:
            return None
        cfg = self._lt_einstellungen_laden()
        if not cfg.get("base_url") or not cfg.get("username"):
            # Nicht in ein anderes Menue verweisen, sondern gleich hier anbieten --
            # sonst muss man die Aktion abbrechen, woanders etwas eintragen und
            # von vorn anfangen.
            if not messagebox.askyesno(
                    "Lerntheken-App",
                    "Die Zugangsdaten für die Lerntheken-App fehlen noch.\n\n"
                    "Jetzt eintragen?"):
                return None
            self.app_einstellungen()
            cfg = self._lt_einstellungen_laden()
            if not cfg.get("base_url") or not cfg.get("username"):
                return None
        passwort = simpledialog.askstring(
            "Anmeldung",
            f"Passwort für '{cfg['username']}' (einmalig für diese Sitzung):",
            show="*", parent=self)
        if not passwort:
            # Nicht bei jeder Kleinigkeit erneut fragen -- bis zur naechsten
            # ausdruecklichen Aktion bleibt es dabei.
            self._lt_login_abgelehnt = True
            return None
        try:
            client = osk_sync.AppClient(cfg["base_url"])
            me = client.login(cfg["username"], passwort)
        except SystemExit as e:          # osk_sync meldet Login-/Rollenfehler so
            messagebox.showerror("Anmeldung fehlgeschlagen", str(e))
            return None
        except Exception as e:
            if not still:
                messagebox.showerror(
                    "Anmeldung fehlgeschlagen",
                    f"Keine Verbindung zu {cfg['base_url']}:\n{e}\n\n"
                    "Ohne Verbindung lässt sich weiterarbeiten -- unter "
                    "„Lerntheken-App“ gibt es dafür „Offline arbeiten“.")
            self._lt_login_abgelehnt = True
            return None
        self._lt_client = client
        self._lt_klasse = me.get("klasse", "?")
        return client, self._lt_klasse

    def _lt_paare(self):
        """(vorname, nachname, alias) aller Personen mit gepflegtem Alias."""
        return [(s.vorname, s.nachname, s.alias.strip().lower())
                for s in self.az.students if s.alias.strip()]

    def app_ergebnisse_abrufen(self, bericht: bool = True):
        """Holt die Auswertung aus der Lerntheken-App und legt sie als Blatt
        'App-Daten' in die geöffnete Datei.
        """
        if not self.az.students:
            messagebox.showinfo("Ergebnisse abrufen", "Keine Personen vorhanden.")
            return
        if self._dubletten_melden("Ergebnisse abrufen"):
            return
        paare = self._lt_paare()
        if not paare:
            messagebox.showwarning(
                "Ergebnisse abrufen",
                "Keine Lerntheken-Aliasse gepflegt.\n\nZuerst 'Bearbeiten -> "
                "Fehlende Lerntheken-Aliasse ergänzen…' benutzen.")
            return
        angemeldet = self._lt_anmelden()
        if not angemeldet:
            return
        client, klasse = angemeldet
        try:
            payload = client.halbjahr_uebersicht()
        except Exception as e:
            messagebox.showerror("Ergebnisse abrufen", f"Abruf fehlgeschlagen:\n{e}")
            return

        daten = osk_sync.AppDaten()
        daten.uebernehmen(klasse, payload)
        daten.sortiere()

        treffer, ohne = [], []
        for vn, nn, alias in paare:
            if alias in daten.nach_account:
                treffer.append((f"{vn} {nn}", vn, nn, alias))
            else:
                ohne.append(f"{vn} {nn} ({alias})")

        if not treffer:
            messagebox.showwarning(
                "Ergebnisse abrufen",
                f"Kein Alias passt zu einem Konto in Tandem {klasse}.\n\n"
                "Stimmen die Aliasse mit den Benutzernamen in der App überein?")
            return

        # Das Rohdaten-Blatt "App-Daten" gibt es nur, wenn gerade mit einer
        # Excel-Mappe gearbeitet wird. Die eigentlichen Ergebnisse landen
        # ohnehin in den Bausteinlisten und damit in jedem Format.
        zeilen = (osk_sync.schreibe_app_daten(self.az._wb, treffer, daten)
                  if self.az._wb is not None else 0)

        # Je Halbjahr eine Zeile pro bearbeiteter Lerntheke (mit LZK-Terminen und
        # Bearbeitungszeitraum) sowie eine fuer Talks/Fachbuero. Wiederholte Abrufe
        # frischen diese Zeilen auf, statt sie zu haeufen.
        lerntheken = client.lerntheken_meta()
        try:
            # Frisch holen und zugleich als Serverstand der Sitzung merken --
            # davon lebt der Abgleich der LZK-Termine. Die Lerntheken-Titel
            # braucht der Abruf nicht; die holt der Abgleich bei Bedarf.
            konten = self._lt_konten = client.studierende()
        except Exception as e:
            messagebox.showerror("Ergebnisse abrufen", f"Abruf fehlgeschlagen:\n{e}")
            return
        # Passiv gesetzte Konten bleiben aussen vor -- sie sollen weder Zahlen
        # liefern noch als "nicht zuordenbar" gemeldet werden.
        je_konto = {(k.get("username") or "").lower(): k
                    for k in konten if k.get("aktiv", True)}
        inaktiv = sorted((k.get("username") or "").lower()
                         for k in konten if not k.get("aktiv", True))

        stand = datetime.now().strftime("%d.%m.%Y")
        nach_alias = {st.alias.strip().lower(): st
                      for st in self.az.students if st.alias.strip()}
        neu = akt = besuche = 0
        frei_abweichend = frei_offen = 0
        frei_uebernommen, frei_gemeldet = [], []
        ohne_daten = []
        for _, _, _, alias in treffer:
            student = nach_alias.get(alias)
            konto = je_konto.get(alias)
            if not student or not konto:
                if student and alias not in je_konto:
                    ohne_daten.append(f"{student.voller_name} ({alias})")
                continue
            n, a, b = lt_zeilen_aktualisieren(
                student,
                daten.nach_account.get(alias, {}).get("byHalbjahr", {}),
                konto.get("all_progress") or {},
                konto.get("lzk") or [],
                lerntheken, stand)
            neu += n
            akt += a
            besuche += b
            # Freie Mathe-LZK: was an VERKNUEPFTEN nur online geaendert wurde, kommt
            # herein (nur hier Unveraendertes, nie Leeres). Nicht verknuepfte ordnet
            # der Abruf bewusst NICHT selbst zu (Ziel sind von Hand gepflegte
            # Bausteine) - er zaehlt nur, was darauf wartet.
            u_frei, g_frei = lt_freie_lzk_uebernehmen(student, konto, self.az.vorlage_lzk)
            frei_uebernommen += u_frei
            frei_gemeldet += g_frei
            p_frei, o_frei = lt_freie_lzk_abgleich(student, konto)
            # Nur hier Geaendertes wartet aufs Senden, nicht aufs Uebernehmen.
            frei_abweichend += sum(1 for x in p_frei if not x["gleich"] and x["seite"] != "hier")
            frei_offen += len(o_frei)
        self._detail_anzeigen()
        # Neue FB-Besuche aendern den Farbindikator in der Liste (🟢/🟡/🔴) und
        # das "Letzter Besuch"-Feld, uebernommene LZK-Termine die Frist - ohne
        # Neuaufbau bliebe der alte Stand stehen.
        if besuche or frei_uebernommen:
            self._liste_aktualisieren()

        self._markiere_ungespeichert()

        # Beide Richtungen benennen, damit nichts unbemerkt fehlt:
        # Personen ohne Konto bekommen keine Zahlen, und Konten ohne Person in
        # der Liste werden gar nicht ausgewertet (z.B. Tippfehler im Alias,
        # Zugezogene oder Abgaenge).
        zugeordnet = {t[3] for t in treffer}
        verwaist = sorted(set(daten.nach_account) - zugeordnet)

        text = (f"Tandem {klasse}, nur Mathe.\n"
                f"In den Bausteinlisten: {neu} neu, {akt} aktualisiert.\n")
        if besuche:
            text += f"Fachbüro-Besuche übernommen: {besuche}.\n"
        if frei_uebernommen:
            text += f"Freie Mathe-LZK: {len(frei_uebernommen)} online geänderte LZK übernommen.\n"
        if frei_abweichend or frei_offen:
            text += (f"Freie Mathe-LZK: {frei_abweichend} mit Unterschied (nicht von selbst übernommen), "
                     f"{frei_offen} ohne passenden Baustein – "
                     f"„⟳ Synchronisieren“ bzw. „Einzelne Schritte → Freie Mathe-LZK zuordnen…“.\n")
        if zeilen:
            text += f"Rohdaten im Blatt 'App-Daten': {zeilen} Zeilen.\n"
        # Die Mathe-Talks gleich mit: der Abgleich ist drei-Wege-sicher (hier
        # Geaendertes bleibt), und ein Fehler dabei soll den Rest nicht kippen.
        try:
            talk_text, _ = self._talks_abgleichen(client)
            self._talks_anzeigen()
            text += talk_text + "\n"
        except Exception as e:
            text += f"Mathe-Talks konnten nicht abgerufen werden: {e}\n"
        text += "\nNoch speichern nicht vergessen."

        def _liste(titel, eintraege, grenze=10):
            if not eintraege:
                return ""
            teil = f"\n\n{titel} ({len(eintraege)}):\n" + "\n".join(eintraege[:grenze])
            if len(eintraege) > grenze:
                teil += f"\n... und {len(eintraege) - grenze} weitere"
            return teil

        text += _liste("Freie Mathe-LZK von online übernommen", frei_uebernommen)
        text += _liste("Freie Mathe-LZK -- hier unverändert gelassen", frei_gemeldet)
        text += _liste("Personen ohne passendes Konto -- ohne Zahlen", ohne)
        text += _liste("Konto passiv gesetzt -- uebersprungen", ohne_daten)
        text += _liste("App-Konten ohne Person in der Liste -- nicht ausgewertet",
                       [v for v in verwaist if v not in inaktiv])
        if not bericht:
            return text
        self._bericht("Ergebnisse abrufen", text)

    def _sync_per_taste(self):
        # Nicht, waehrend ein Dialog offen ist: der haelt womoeglich einen Baustein,
        # den der Abgleich gerade aendern wuerde (und schriebe ihn danach zurueck).
        if self.grab_current() not in (None, self):
            return
        self.synchronisieren()

    def synchronisieren(self):
        """Alles in einem Schritt: abrufen (wie "Ergebnisse abrufen", sicher im
        Drei-Wege-Abgleich), dann jede LZK aus OSKlar, die noch zu keinem Baustein
        gehoert, EINZELN fragen (ob, welcher Baustein, welche LZK - LzkZuordnenDialog),
        dann EINE Vorschau fuer den Rest, der bestaetigt werden muss -- LZK im
        falschen Halbjahr, hier geaenderte LZK-Termine und Talk-Bewertungen."""
        titel_fenster = "Synchronisieren"
        # Ein noch anstehender automatischer LZK-Versand liefe sonst mitten in die
        # Vorschau hinein; was er senden wollte, steht dort ohnehin zur Auswahl.
        job = self.__dict__.get("_lzk_auto_job")
        if job:
            self.after_cancel(job)
            self._lzk_auto_job = None
        abruf_text = self.app_ergebnisse_abrufen(bericht=False)
        if abruf_text is None:
            return                          # abgebrochen oder Fehler (schon gemeldet)
        angemeldet = self._lt_anmelden()
        if not angemeldet:
            return
        client, klasse = angemeldet
        try:
            konten, titel = self._lt_serverstand(client)
        except Exception as e:
            messagebox.showerror(titel_fenster, f"Abruf fehlgeschlagen:\n{e}")
            return
        je_konto = {(k.get("username") or "").lower(): k
                    for k in konten if k.get("aktiv", True)}
        lokal = False
        # LZK hier entfernter Bausteine: was online schon fehlt oder inzwischen geaendert wurde,
        # vergessen - Letzteres wird dann wieder normal zugeordnet (seit 2026-12-09).
        vorab_hinweise = []
        for st in self.az.students:
            konto = je_konto.get(st.alias.strip().lower()) if st.alias.strip() else None
            if konto and st.lzk_geloescht:
                vorher = len(st.lzk_geloescht)
                vorab_hinweise += [(st.voller_name, h) for h in lzk_geloescht_bereinigen(st, konto)]
                lokal = lokal or len(st.lzk_geloescht) != vorher
        # Verknuepfungen, die nur hier entstehen (derselbe Termin hier und online),
        # sofort setzen - sonst stuende dieselbe LZK gleich noch einmal zur Auswahl.
        vorab, _, _ = self._lzk_frei_plan(konten, titel)
        vorab = [a for a in vorab if a["art"] == "verknuepfen"]
        if vorab and self._lzk_frei_uebertragen(client, vorab)[2]:
            lokal = True

        # 1) LZK aus OSKlar, die noch zu keinem Baustein gehoeren: jede einzeln fragen -
        #    ob, in welchen Baustein und an welche LZK (Nutzerwunsch 2026-11-04). Jede
        #    Antwort wirkt sofort; was danach hinausgeht, rechnet unten schon damit.
        ziele = self.az.lzk_ziele
        fragen = []
        for st in self.az.students:
            konto = je_konto.get(st.alias.strip().lower()) if st.alias.strip() else None
            if konto:
                fragen += [(st, z) for z in lzk_zuordnungen(st, konto, titel, ziele, self.az.vorlage_lzk)]
        ablauf = LzkFragen(fragen, ziele, self.az.vorlage_lzk)
        if not ablauf.fertig:
            self.wait_window(LzkZuordnenDialog(self, ablauf))
        lokal = lokal or ablauf.geaendert
        zugeordnet = [f"⬇ {zeile}" for zeile in ablauf.zeilen]
        jetzt_verknuepft = verknuepfte_lzk_ids(self.az.students)
        noch_offen = sum(1 for _, z in fragen if z["eintrag"].get("id") not in jetzt_verknuepft
                         and (ziele.get(z["schluessel"]) or {}).get("name") != LZK_ZIEL_NIE)

        posten, hinweise = [], list(vorab_hinweise)
        for st in self.az.students:
            konto = je_konto.get(st.alias.strip().lower()) if st.alias.strip() else None
            if not konto:
                continue
            # 2) Schon verknuepft, aber im Baustein eines anderen Halbjahres
            for t in lzk_falsches_halbjahr(st):
                b = t["baustein"]
                posten.append({"gruppe": "herein", "art": "umziehen", "st": st, "t": t,
                               "person": st.voller_name,
                               "text": f"{b.name} ({b.halbjahr}) LZK {t['nummer']} am {fmt_datum(t['datum'])} "
                                       f"gehört ins Halbjahr {t['halbjahr']} → eigener Baustein für {t['halbjahr']}"})
            for o in lt_freie_lzk_abgleich(st, konto, titel)[1]:
                if "mehreren Bausteinen" in o:
                    person, _, rest = o.partition(": ")
                    hinweise.append((person, rest))
        # 3) Hier geaenderte LZK-Termine
        aenderungen, uebersprungen, _ = self._lzk_offene_aenderungen(konten, titel)
        frei, frei_uebersprungen, _ = self._lzk_frei_plan(konten, titel)
        for a in aenderungen:
            posten.append({"gruppe": "raus", "art": "lzk", "a": a, "person": a["person"],
                           "text": f"{a['titel']} ({a['typ']}-LZK): "
                                   f"{fmt_datum(a['alt']) or '—'} → {fmt_datum(a['neu'])}"})
        for a in frei:
            if a["art"] == "verknuepfen":
                continue
            wie = "neu anlegen" if a["art"] == "anlegen" else "ändern"
            posten.append({"gruppe": "raus", "art": "frei", "a": a, "person": a["person"],
                           "text": f"{a['titel']} (LZK {a['nummer']}), {wie}: "
                                   f"{fmt_datum(a.get('alt')) or '—'} → {fmt_datum(a.get('neu'))}"})
        for u in uebersprungen + frei_uebersprungen:
            # Geloeschtes (Nutzerwunsch 2026-12-09): als Posten mit Haken statt als Hinweis.
            # Vorausgewaehlt nur, wenn dabei nichts verloren geht.
            if u.get("loeschen") == "hier":
                verlust = u.get("verlust") or []
                posten.append({"gruppe": "weg", "art": "lzk_weg", "u": u, "person": u["person"],
                               "an": not verlust,
                               "text": f"{u['titel']} (LZK {u['nummer']}) am {fmt_datum(u['datum'])}: online gelöscht"
                                       + (f" – hier steht noch: {', '.join(verlust)} (geht mit verloren)"
                                          if verlust else "")})
            elif u.get("loeschen") == "online":
                erg = u.get("online_erg") or ""
                wo = "Baustein hier entfernt" if u.get("geloescht") is not None else "hier gelöscht"
                posten.append({"gruppe": "raus", "art": "lzk_loeschen", "u": u, "person": u["person"],
                               "an": not erg,
                               "text": f"{u['titel']} (LZK {u['nummer']}) am {fmt_datum(u['datum'])}: {wo} → online löschen"
                                       + (f" – online bewertet ({LZK_ERGEBNIS_TEXT.get(erg, erg)}), geht verloren"
                                          if erg else "")})
            else:
                hinweise.append((u["person"], f"{u['titel']} ({u['typ']}): {u['grund']}"))
        # 3b) Online verschwundene Talks (Termin geloescht, Person ausgetragen, ausgefallen)
        for st in self.az.students:
            for t in st.talks:
                if not t.online_fehlt:
                    continue
                verlust = talk_verlust(t)
                posten.append({"gruppe": "weg", "art": "talk_weg", "st": st, "t": t, "person": st.voller_name,
                               "an": not verlust,
                               "text": f"{fmt_datum(t.datum)} {talk_titel(t)} ({TALK_ROLLEN_TEXT.get(t.rolle, t.rolle)}): "
                                       f"online nicht mehr da"
                                       + (f" – hier steht noch: {', '.join(verlust)} (geht mit verloren)"
                                          if verlust else "")})
        # 4) Talk-Bewertungen
        for st in self.az.students:
            for t, was, hier, online in lt_talks_hochladen_liste(st):
                ziel = (talk_bewertung_text(MatheTalk(status=hier["status"], flammen=hier["flammen"],
                                                      emoji=hier["emoji"]))
                        if was == "bewertung" else f"Thema „{hier}“")
                posten.append({"gruppe": "raus", "art": "talk", "st": st, "t": t, "was": was, "hier": hier,
                               "person": st.voller_name,
                               "text": f"Talk {fmt_datum(t.datum)} „{t.thema}“: {ziel}"})

        # Wurde eben zugeordnet und ist sonst nichts zu bestaetigen, gleich zum Bericht.
        auswahl = None
        if posten or hinweise or not zugeordnet:
            dlg = SyncDialog(self, posten, hinweise, klasse,
                             abruf_text.replace("\nNoch speichern nicht vergessen.", ""))
            self.wait_window(dlg)
            auswahl = dlg.result
        gewaehlt = [p for i, p in enumerate(posten) if auswahl and i in auswahl]

        erledigt, fehler, uebergangen = list(zugeordnet), [], []
        beruehrt = set()        # (id(Baustein), Platz) - gerade umgezogen
        for p in gewaehlt:
            if p["art"] == "umziehen":
                beruehrt.add((id(p["t"]["baustein"]), p["t"]["nummer"]))
                erledigt.append(f"⬇ {p['person']} · {lzk_umziehen(p['st'], p['t'])}")
                lokal = True
        # weg: online Geloeschtes hier loeschen (nur Angehaktes)
        for p in gewaehlt:
            if p["art"] == "lzk_weg":
                u = p["u"]
                lzk_platz_leeren(u["baustein"], u["nummer"])
                erledigt.append(f"🗑 {p['person']} · {u['titel']} (LZK {u['nummer']}) am "
                                f"{fmt_datum(u['datum'])}: hier gelöscht")
                lokal = True
            elif p["art"] == "talk_weg":
                t, st_ = p["t"], p["st"]
                if any(x is t for x in st_.talks):
                    st_.talks[:] = [x for x in st_.talks if x is not t]
                    erledigt.append(f"🗑 {p['person']} · {fmt_datum(t.datum)} {talk_titel(t)}: hier gelöscht")
                    lokal = True
        # raus: LZK -- einzeln, damit der Bericht genau sagt, was durchging. Was gerade
        # zugeordnet wurde, geht nicht mehr den alten Weg (sonst kaeme ein alter Termin mit).
        zugeordnet = verknuepfte_lzk_ids(self.az.students)
        for a in (p["a"] for p in gewaehlt if p["art"] == "lzk"):
            if a.get("id") in zugeordnet:
                uebergangen.append(f"{a['person']} · {a['titel']} ({a['typ']}-LZK): gehört jetzt zu einem Baustein")
                continue
            g, f = self._lzk_uebertragen(client, [a])
            fehler += f
            if g:
                erledigt.append(f"⬆ {a['person']} · {a['titel']} ({a['typ']}-LZK): {fmt_datum(a['neu'])}")
        for a in (p["a"] for p in gewaehlt if p["art"] == "frei"):
            if (id(a["baustein"]), a["nummer"]) in beruehrt:
                uebergangen.append(f"{a['person']} · {a['titel']} (LZK {a['nummer']}): gerade zugeordnet")
                continue
            g, f, l, _ = self._lzk_frei_uebertragen(client, [a])
            fehler += f
            lokal = lokal or l
            if g:
                erledigt.append(f"⬆ {a['person']} · {a['titel']} (LZK {a['nummer']}): {fmt_datum(a.get('neu'))}")
        # raus: hier Geloeschtes online loeschen (nur Angehaktes, nicht rueckholbar)
        for p in gewaehlt:
            if p["art"] != "lzk_loeschen":
                continue
            u = p["u"]
            try:
                client.lzk_loeschen(u["id"])
            except Exception as e:
                fehler.append(f"{p['person']} · {u['titel']} (LZK {u['nummer']}): {e}")
                continue
            lzk_nach_online_loeschen(u)
            for konto in self._lt_konten or []:
                if konto.get("lzk"):
                    konto["lzk"] = [e for e in konto["lzk"] if e.get("id") != u["id"]]
            lokal = True
            erledigt.append(f"⬆ {p['person']} · {u['titel']} (LZK {u['nummer']}) am "
                            f"{fmt_datum(u['datum'])}: online gelöscht")
        # raus: Talks
        for p in gewaehlt:
            if p["art"] != "talk":
                continue
            t, hier = p["t"], p["hier"]
            try:
                if p["was"] == "bewertung":
                    client.talk_bewerten(t.rolle, t.online_id, hier["status"], hier["flammen"], hier["emoji"])
                else:
                    client.talk_thema(t.session_id, hier)
            except Exception as e:
                fehler.append(f"{p['person']} · Talk {fmt_datum(t.datum)}: {e}")
                continue
            talk_hochgeladen(t, p["was"])
            lokal = True
            erledigt.append(f"⬆ {p['person']} · Talk {fmt_datum(t.datum)} „{t.thema}“")

        if lokal or erledigt:
            self._markiere_ungespeichert()
        self._detail_anzeigen()
        self._liste_aktualisieren()
        offen_text = (f"{noch_offen} LZK aus OSKlar diesmal nicht zugeordnet – das Synchronisieren "
                      f"fragt beim nächsten Mal wieder." if noch_offen else "")
        if not auswahl and posten and not zugeordnet:
            self._melde("Synchronisiert (nur abgerufen) – bestätigt wurde nichts."
                        + (f" {offen_text}" if offen_text else ""))
            return
        text = abruf_text
        if erledigt:
            text += f"\n\nÜbernommen bzw. gesendet ({len(erledigt)}):\n" + "\n".join(erledigt)
        if uebergangen:
            text += f"\n\nNicht gesendet ({len(uebergangen)}):\n" + "\n".join(uebergangen)
        if offen_text:
            text += f"\n\n{offen_text}"
        if fehler:
            text += f"\n\nNicht geklappt ({len(fehler)}):\n" + "\n".join(fehler)
            messagebox.showwarning(titel_fenster, text)
        elif erledigt:
            self._bericht(titel_fenster, text)
        else:
            self._melde(f"Synchronisiert um {datetime.now().strftime('%H:%M')} Uhr – "
                        + (offen_text or "alles auf dem gleichen Stand."))

    def lzk_ziele_zeigen(self):
        dlg = LzkZieleDialog(self, self.az.lzk_ziele)
        self.wait_window(dlg)
        if dlg.geaendert:
            self._markiere_ungespeichert()

    def _lt_serverstand(self, client, neu_laden: bool = False):
        """Kontenliste und Lerntheken-Titel der Sitzung, bei Bedarf geholt."""
        if neu_laden or self._lt_konten is None:
            self._lt_konten = client.studierende()
        if neu_laden or self._lt_titel is None:
            self._lt_titel = client.lerntheken_titel()
        return self._lt_konten, self._lt_titel

    def _lzk_offene_aenderungen(self, konten, titel):
        """(aenderungen, uebersprungen, ohne_konto) fuer alle Personen."""
        je_konto = {(k.get("username") or "").lower(): k
                    for k in konten if k.get("aktiv", True)}
        aenderungen, uebersprungen, ohne_konto = [], [], []
        for student in self.az.students:
            alias = student.alias.strip().lower()
            if not alias:
                continue
            konto = je_konto.get(alias)
            if not konto:
                ohne_konto.append(f"{student.voller_name} ({alias})")
                continue
            a, u = lt_lzk_aenderungen(student, konto, titel)
            aenderungen += a
            uebersprungen += u
        return aenderungen, uebersprungen, ohne_konto

    def _lzk_uebertragen(self, client, aenderungen):
        """Schickt die Aenderungen und haelt den gemerkten Serverstand aktuell.

        Ohne diese Nachfuehrung wuerde derselbe Termin beim naechsten Anlass
        noch einmal geschickt, weil der zwischengespeicherte Stand veraltet ist.
        """
        gesendet, fehler = 0, []
        for a in aenderungen:
            try:
                client.lzk_setzen(a["user_id"], a["lerntheke"], a["typ"],
                                  a["neu"], a["status"], a["pokale"])
            except Exception as e:
                fehler.append(f"{a['person']} · {a['titel']} ({a['typ']}): {e}")
                continue
            gesendet += 1
            lzk_app_gesendet(a)
            for konto in self._lt_konten or []:
                if konto.get("id") != a["user_id"]:
                    continue
                eintraege = konto.setdefault("lzk", []) or []
                konto["lzk"] = eintraege
                vorhanden = next((e for e in eintraege
                                  if e.get("lerntheke") == a["lerntheke"]
                                  and e.get("typ") == a["typ"]), None)
                if vorhanden is None:
                    eintraege.append({"typ": a["typ"], "lerntheke": a["lerntheke"],
                                      "datum": a["neu"].isoformat(),
                                      "status": a["status"], "pokale": a["pokale"]})
                else:
                    vorhanden["datum"] = a["neu"].isoformat()
        return gesendet, fehler

    # Mehr als so viele abweichende Termine gehen nie ohne Rueckfrage hinaus.
    LZK_AUTO_GRENZE = 5

    def _lzk_auto_anstossen(self):
        """Nach einer Bearbeitung kurz warten und dann gebuendelt senden --
        so wird nicht bei jedem Tastendruck eine Verbindung aufgemacht."""
        if self._ist_offline() or not self.lzk_auto_var.get():
            return
        if self._lzk_auto_job:
            self.after_cancel(self._lzk_auto_job)
        self._lzk_auto_job = self.after(1200, self._lzk_auto_senden)

    def _lzk_frei_plan(self, konten, titel):
        """(auftraege, uebersprungen, vergangen) fuer die LZK-Termine der von Hand
        gepflegten Bausteine aller Personen -- siehe lt_freie_lzk_senden."""
        je_konto = {(k.get("username") or "").lower(): k
                    for k in konten if k.get("aktiv", True)}
        heute = date.today()
        auftraege, uebersprungen, vergangen = [], [], 0
        for student in self.az.students:
            alias = student.alias.strip().lower()
            konto = je_konto.get(alias) if alias else None
            if not konto:
                continue
            a, u, v = lt_freie_lzk_senden(student, konto, heute, titel)
            auftraege += a
            uebersprungen += u
            vergangen += v
        return auftraege, uebersprungen, vergangen

    def _lzk_cache_setzen(self, user_id, eintrag, neu=False):
        """Eine freie LZK im gemerkten Serverstand nachziehen (oder neu eintragen)."""
        for konto in self._lt_konten or []:
            if konto.get("id") != user_id:
                continue
            liste = konto.get("lzk") or []
            konto["lzk"] = liste
            vorhanden = next((e for e in liste if e.get("id") == eintrag.get("id")), None)
            if vorhanden is not None:
                vorhanden.update(eintrag)
            elif neu:
                liste.append(eintrag)

    def _lzk_cache_frei_auffrischen(self, frisch):
        """Die LZK im gemerkten Serverstand durch den frischen Stand ersetzen - alle:
        auch Lerntheken-LZK haengen inzwischen an eigenen Bausteinen (lzk_zuordnen),
        und ein online verschobener Termin saehe sonst unveraendert aus."""
        je_id = {k.get("id"): k for k in frisch or []}
        for konto in self._lt_konten or []:
            neu = je_id.get(konto.get("id"))
            if neu is not None:
                konto["lzk"] = list(neu.get("lzk") or [])

    @staticmethod
    def _lzk_frei_verknuepfen(paare, ausser=()):
        """Nach "Freie Mathe-LZK zuordnen…": jeder zugeordnete Platz merkt sich den
        Stand online als gemeinsamen Ausgangspunkt. True, wenn sich etwas aenderte."""
        geaendert = False
        for x in paare:
            if x["id"] in ausser:
                continue
            feld = f"lzk_online_{x['nummer']}"
            link = lzk_verknuepfung(x["eintrag"])
            if getattr(x["baustein"], feld, None) != link:
                setattr(x["baustein"], feld, link)
                geaendert = True
        return geaendert

    def _lzk_frei_uebertragen(self, client, auftraege):
        """Fuehrt die Auftraege aus lt_freie_lzk_senden aus.

        Die Verknuepfung am Baustein wird erst nachgezogen, wenn der Server den
        Schritt bestaetigt hat. Scheitert etwas, bleibt hier alles, wie es war, und
        der naechste Versuch findet dieselbe Luecke wieder.
        Rueckgabe (gesendet, fehler, lokal_geaendert, angelegt).
        """
        gesendet, fehler, lokal, angelegt = 0, [], False, 0
        fach_id = None
        for a in auftraege:
            b, feld = a["baustein"], f"lzk_online_{a['nummer']}"
            name = f"{a['person']} · {a['titel']} (LZK {a['nummer']})"
            if a["art"] == "verknuepfen":
                setattr(b, feld, a["link"])
                lokal = True
                continue
            try:
                if a["art"] == "anlegen":
                    if fach_id is None:
                        fach_id = client.fach_id(FREIE_LZK_FACH)
                    neu_id = client.lzk_anlegen(a["user_id"], a["neu"], a["titel"], a["typ"], fach_id)
                else:
                    client.lzk_aendern(a["id"], **a["felder"])
            except Exception as e:
                fehler.append(f"{name}: {e}")
                continue
            gesendet += 1
            lokal = True
            if a["art"] == "aendern":
                setattr(b, feld, a["link"])
                felder = dict(a["felder"])
                if "datum" in felder:
                    felder["datum"] = felder["datum"].isoformat()
                self._lzk_cache_setzen(a["user_id"], {"id": a["id"], **felder})
                continue
            # Neu angelegt: sofort merken -- die LZK steht jetzt online, auch wenn
            # gleich das Ergebnis scheitert (das geht dann beim naechsten Mal nach).
            angelegt += 1
            datum = a["neu"].isoformat()
            setattr(b, feld, {"id": neu_id, "datum": datum, "ergebnis": ""})
            self._lzk_cache_setzen(a["user_id"], {
                "id": neu_id, "typ": a["typ"], "lerntheke": None, "datum": datum,
                "status": "ausstehend", "pokale": 0, "thema": a["titel"],
                "anfrage": None, "fach": FREIE_LZK_FACH}, neu=True)
            ziel = lzk_ergebnis_zum_server(a["neu_erg"])
            if not ziel:
                continue
            try:
                client.lzk_aendern(neu_id, status=ziel[0], pokale=ziel[1])
            except Exception as e:
                fehler.append(f"{name}: angelegt, das Ergebnis aber nicht -- {e}")
                continue
            setattr(b, feld, {"id": neu_id, "datum": datum, "ergebnis": a["neu_erg"]})
            self._lzk_cache_setzen(a["user_id"], {"id": neu_id, "status": ziel[0], "pokale": ziel[1]})
        return gesendet, fehler, lokal, angelegt

    def _lzk_auto_senden(self):
        """Automatischer Abgleich: meldet sich hoechstens einmal pro Sitzung an
        und meldet Ergebnisse nur in der Statuszeile -- ein misslungener Versuch
        darf die Arbeit nie unterbrechen. Ungesendetes bleibt lokal stehen und
        geht beim naechsten Versuch mit."""
        self._lzk_auto_job = None
        if self._ist_offline() or not self.lzk_auto_var.get() or not self.az.students:
            return
        angemeldet = self._lt_anmelden(still=self._lt_login_abgelehnt)
        if not angemeldet:
            self.status_leiste.config(
                text="LZK-Termine noch nicht gesendet -- ohne Verbindung wird "
                     "lokal weitergearbeitet (Menü „Lerntheken-App“).")
            return
        client, klasse = angemeldet
        try:
            konten, titel = self._lt_serverstand(client)
        except Exception as e:
            self.status_leiste.config(text=f"⚠ LZK-Abgleich nicht möglich: {e}")
            return

        aenderungen, uebersprungen, _ = self._lzk_offene_aenderungen(konten, titel)
        frei, frei_uebersprungen, _ = self._lzk_frei_plan(konten, titel)
        if any(a["art"] != "verknuepfen" for a in frei):
            # Freie LZK nur auf frischem Stand anlegen oder aendern: sonst entstuende
            # eine LZK doppelt, die inzwischen anderswo angelegt wurde, und ein online
            # verschobener Termin saehe unveraendert aus.
            try:
                frisch = client.studierende()
            except Exception as e:
                self.status_leiste.config(text=f"⚠ LZK-Abgleich nicht möglich: {e}")
                return
            self._lzk_cache_frei_auffrischen(frisch)
            frei, frei_uebersprungen, _ = self._lzk_frei_plan(frisch, titel)
        schreiben = aenderungen + [a for a in frei if a["art"] != "verknuepfen"]
        # Was nicht automatisch hinausgeht (online inzwischen geaendert, beide Seiten
        # geaendert, Anfrage offen, ...), sagt die Statuszeile - frueher blieb das stumm,
        # und eine Aenderung schien verschluckt (Nutzerwunsch 2026-11-04).
        offen = len(uebersprungen) + len(frei_uebersprungen)
        hinweis = (f"{offen} LZK nicht automatisch abgeglichen – „⟳ Synchronisieren“ zeigt, "
                   f"warum (und holt Änderungen von online)." if offen else "")
        if not schreiben:
            if self._lzk_frei_uebertragen(client, frei)[2]:
                self._markiere_ungespeichert()
            if hinweis:
                self.status_leiste.config(text=hinweis)
            return
        if len(schreiben) > self.LZK_AUTO_GRENZE:
            # Beim ersten Abgleich nach einem Import koennen auf einen Schlag
            # viele alte Termine abweichen. So etwas geht nicht stillschweigend
            # hinaus -- dann lieber einmal hinschauen und bestaetigen.
            dlg = LzkSendenDialog(self, schreiben, uebersprungen + frei_uebersprungen, klasse)
            self.wait_window(dlg)
            if not dlg.result:
                self.lzk_auto_var.set(False)
                self._lt_einstellungen_speichern({"lzk_auto_senden": False})
                self.status_leiste.config(
                    text="Nichts gesendet. Automatisches Senden ist jetzt aus -- "
                         "im Menü „Lerntheken-App“ wieder einschaltbar.")
                return
        gesendet, fehler = self._lzk_uebertragen(client, aenderungen)
        g_frei, f_frei, lokal, angelegt = self._lzk_frei_uebertragen(client, frei)
        gesendet += g_frei
        fehler += f_frei
        if lokal:
            self._markiere_ungespeichert()
        zusatz = f" · {hinweis}" if hinweis else ""
        if fehler:
            self.status_leiste.config(
                text=f"⚠ {gesendet} von {len(schreiben)} LZK-Änderungen gesendet, "
                     f"{len(fehler)} nicht -- über „⟳ Synchronisieren“ erneut versuchen.{zusatz}")
        elif gesendet:
            zeit = datetime.now().strftime("%H:%M")
            neu = f", davon {angelegt} neu angelegt" if angelegt else ""
            self.status_leiste.config(
                text=f"{gesendet} LZK-Änderung(en){neu} um {zeit} Uhr an die "
                     f"Lerntheken-App gesendet (Tandem {klasse}).{zusatz}")
        elif hinweis:
            self.status_leiste.config(text=hinweis)

    def app_lzk_senden(self):
        """Traegt hier geaenderte LZK-Termine in der Lerntheken-App ein.

        Zwei Wege: Termine der App-Zeilen gehen an ihre Lerntheken-LZK (nur das
        Datum). Termine von Hand gepflegter Bausteine werden zu freien Mathe-LZK
        (Titel = Baustein-Name, LZK 1 = Basis, LZK 2 = Aufbau) -- neu angelegt, wenn
        online keine passende steht, sonst mit Datum und Ergebnis nachgezogen,
        sofern sie HIER geaendert wurden. Online Geaendertes bleibt, geloescht wird
        nichts, und geschrieben wird erst nach Bestaetigung der vollstaendigen Liste.
        """
        if not self.az.students:
            messagebox.showinfo("LZK-Termine senden", "Keine Personen vorhanden.")
            return
        if self._dubletten_melden("LZK-Termine senden"):
            return
        if not self._lt_paare():
            messagebox.showwarning(
                "LZK-Termine senden",
                "Keine Lerntheken-Aliasse gepflegt.\n\nZuerst 'Bearbeiten -> "
                "Fehlende Lerntheken-Aliasse ergänzen…' benutzen.")
            return

        angemeldet = self._lt_anmelden()
        if not angemeldet:
            return
        client, klasse = angemeldet
        try:
            # Von Hand angestossen: immer den frischen Stand holen.
            konten, titel = self._lt_serverstand(client, neu_laden=True)
        except Exception as e:
            messagebox.showerror("LZK-Termine senden", f"Abruf fehlgeschlagen:\n{e}")
            return

        aenderungen, uebersprungen, ohne_konto = self._lzk_offene_aenderungen(konten, titel)
        frei, frei_uebersprungen, vergangen = self._lzk_frei_plan(konten, titel)
        uebersprungen = uebersprungen + frei_uebersprungen
        frei_schreiben = [a for a in frei if a["art"] != "verknuepfen"]
        vergangen_text = (f"{vergangen} vergangene Termin(e) dieses Halbjahres stehen nur hier "
                          f"und haben kein Ergebnis – die werden nicht nachträglich angelegt "
                          f"(mit Ergebnis schon)." if vergangen else "")

        if not aenderungen and not frei_schreiben:
            if self._lzk_frei_uebertragen(client, frei)[2]:
                self._markiere_ungespeichert()
            text = "Alle LZK-Termine stimmen bereits mit dem Server überein."
            if uebersprungen:
                text += (f"\n\nNicht gesendet ({len(uebersprungen)}):\n"
                         + "\n".join(f"• {u['person']}: {u['titel']} ({u['typ']}) – {u['grund']}"
                                     for u in uebersprungen[:15]))
                if len(uebersprungen) > 15:
                    text += f"\n… und {len(uebersprungen) - 15} weitere"
            if vergangen_text:
                text += "\n\n" + vergangen_text
            self._bericht("LZK-Termine senden", text)
            return

        schreiben = aenderungen + frei_schreiben
        dlg = LzkSendenDialog(self, schreiben, uebersprungen, klasse, vergangen_text)
        self.wait_window(dlg)
        if not dlg.result:
            self.status_leiste.config(text="LZK-Termine senden: abgebrochen, "
                                           "auf dem Server wurde nichts geändert.")
            return

        gesendet, fehler = self._lzk_uebertragen(client, aenderungen)
        g_frei, f_frei, lokal, angelegt = self._lzk_frei_uebertragen(client, frei)
        gesendet += g_frei
        fehler += f_frei
        if lokal:
            self._markiere_ungespeichert()

        text = f"{gesendet} von {len(schreiben)} Termin(en) eingetragen (Tandem {klasse})."
        if angelegt:
            text += f"\nDavon {angelegt} als freie Mathe-LZK neu angelegt."
        if lokal:
            text += "\n\nNoch speichern nicht vergessen: die Liste merkt sich, welche LZK online dazugehört."
        if fehler:
            text += ("\n\nNicht übernommen (" + str(len(fehler)) + "):\n"
                     + "\n".join(fehler[:8]))
            if len(fehler) > 8:
                text += f"\n... und {len(fehler) - 8} weitere"
        if ohne_konto:
            text += (f"\n\nOhne passendes Konto ({len(ohne_konto)}):\n"
                     + "\n".join(ohne_konto[:8]))
        (messagebox.showwarning if fehler else messagebox.showinfo)(
            "LZK-Termine senden", text)
        self.status_leiste.config(
            text=f"LZK-Termine gesendet: {gesendet} von {len(schreiben)}")

    # ------------------------------------------------------------------
    # Baustein-Aktionen
    # ------------------------------------------------------------------
    def notenspiegel_bearbeiten(self):
        """Einstellungen -> Notenspiegel für LZK. Berechnete Noten folgen dem neuen
        Spiegel, von Hand eingetragene bleiben (noten_neu_berechnen)."""
        alt = self.az.notenspiegel
        dlg = NotenspiegelDialog(self, alt)
        self.wait_window(dlg)
        if dlg.result is None or dlg.result == alt:
            return
        self.az.notenspiegel = dlg.result
        geaendert = noten_neu_berechnen(self.az.students, alt, dlg.result)
        self._markiere_ungespeichert()
        if self.aktueller_schueler:
            self._detail_anzeigen()
        self._melde("Notenspiegel gespeichert" + (f" – {geaendert} berechnete LZK-Note(n) angepasst."
                                                   if geaendert else "."))

    def baustein_hinzufuegen(self):
        if not self.aktueller_schueler:
            messagebox.showinfo("Keine Auswahl", "Bitte zuerst eine Person auswählen.")
            return
        dlg = BausteinDialog(self, vorlage_namen=self.az.vorlage_bausteine,
                             notenspiegel=self.az.notenspiegel, vorlage_lzk=self.az.vorlage_lzk)
        self.wait_window(dlg)
        if dlg.result is None:
            return
        self.aktueller_schueler.bausteine.append(dlg.result)
        self._markiere_ungespeichert()
        self._detail_anzeigen()
        self._liste_aktualisieren()
        self._lzk_auto_anstossen()

    def baustein_bearbeiten(self):
        if not self.aktueller_schueler:
            return
        auswahl = self.tabelle.selection()
        if not auswahl:
            return
        idx = int(auswahl[0])
        alt = self.aktueller_schueler.bausteine[idx]
        dlg = BausteinDialog(self, baustein=alt, vorlage_namen=self.az.vorlage_bausteine,
                             notenspiegel=self.az.notenspiegel, vorlage_lzk=self.az.vorlage_lzk)
        self.wait_window(dlg)
        if dlg.result is None:
            return
        self.aktueller_schueler.bausteine[idx] = dlg.result
        self._markiere_ungespeichert()
        self._detail_anzeigen()
        self._liste_aktualisieren()
        self._lzk_auto_anstossen()

    def baustein_entfernen(self):
        if not self.aktueller_schueler:
            return
        auswahl = self.tabelle.selection()
        if not auswahl:
            return
        idx = int(auswahl[0])
        b = self.aktueller_schueler.bausteine[idx]
        frage = f"Baustein „{b.name}“ entfernen?"
        n = lzk_verknuepft_anzahl(b)
        if n:
            # Seit 2026-12-09: beim Synchronisieren laesst sich die LZK online mitloeschen.
            frage += ("\n\n" + ("Seine LZK ist" if n == 1 else f"{n} seiner LZK sind")
                      + " mit OSKlar verknüpft. Beim nächsten „⟳ Synchronisieren“ kannst du "
                      "sie dort mitlöschen (mit Haken).")
        if not messagebox.askyesno("Wirklich entfernen?", frage):
            return
        lzk_geloescht_merken(self.aktueller_schueler, b)
        del self.aktueller_schueler.bausteine[idx]
        self._markiere_ungespeichert()
        self._detail_anzeigen()

    def _markierte_bausteine(self) -> list:
        s = self.aktueller_schueler
        if not s:
            return []
        return [s.bausteine[int(i)] for i in self.tabelle.selection()
                if i.isdigit() and int(i) < len(s.bausteine)]

    def _baustein_menue(self, event):
        """Rechtsklick auf einen Baustein: Menue mit dem Status - fuer alle markierten,
        wenn der angeklickte dazugehoert, sonst nur fuer ihn."""
        zeile = self.tabelle.identify_row(event.y)
        if not zeile or not self.aktueller_schueler:
            return "break"
        if zeile not in self.tabelle.selection():
            self.tabelle.selection_set(zeile)
        self.tabelle.focus(zeile)
        menue = self._status_menue()
        try:
            menue.tk_popup(event.x_root, event.y_root)
        finally:
            menue.grab_release()
        return "break"

    def _status_menue(self) -> tk.Menu:
        bausteine = self._markierte_bausteine()
        menue = tk.Menu(self, tearoff=0)
        if len(bausteine) == 1:
            menue.add_command(label=bausteine[0].name or "(ohne Namen)", state="disabled")
            zeit = bearbeitung_text(bausteine[0])
            if zeit:
                menue.add_command(label=zeit, state="disabled")
        else:
            menue.add_command(label=f"{len(bausteine)} Bausteine markiert", state="disabled")
        menue.add_separator()
        stati = {(b.status or "").strip() for b in bausteine}
        self._status_menue_var = tk.StringVar(value=stati.pop() if len(stati) == 1 else "")
        for status in STATUS_OPTIONEN:
            menue.add_radiobutton(label=status, value=status, variable=self._status_menue_var,
                                  command=lambda s=status: self.status_setzen(s))
        menue.add_separator()
        menue.add_command(label="Bearbeiten…", command=self.baustein_bearbeiten,
                          state="normal" if len(bausteine) == 1 else "disabled")
        return menue

    def status_setzen(self, status: str):
        """Die markierten Bausteine auf `status` setzen. Halbjahr, Beginn und Ende folgen wie
        im Formular; zurueck auf den vorigen Status bringt sie zurueck (status_wechseln)."""
        auswahl = self.tabelle.selection()
        bausteine = [b for b in self._markierte_bausteine() if (b.status or "").strip() != status]
        if not bausteine:
            return
        folgen = []
        for b in bausteine:
            vorher = (b.halbjahr, b.beginn, b.ende)
            alt = self._status_verlauf.get(id(b))
            verlauf = status_wechseln(b, status, alt[1] if alt and alt[0] is b else None)
            self._status_verlauf[id(b)] = (b, verlauf)
            if b.halbjahr != vorher[0]:
                folgen.append(f"Halbjahr {b.halbjahr or '–'}")
            if b.beginn != vorher[1]:
                folgen.append(f"Beginn {fmt_datum(b.beginn) or 'entfernt'}")
            if b.ende != vorher[2]:
                folgen.append(f"Ende {fmt_datum(b.ende) or 'entfernt'}")
        self._markiere_ungespeichert()
        self._detail_anzeigen()
        self._liste_aktualisieren()
        self.tabelle.selection_set([i for i in auswahl if self.tabelle.exists(i)])
        if len(bausteine) == 1:
            self._melde(f"„{bausteine[0].name}“ jetzt „{status}“" + (f" – {', '.join(folgen)}." if folgen else "."))
        else:
            self._melde(f"{len(bausteine)} Bausteine jetzt „{status}“"
                        + (" – Halbjahr, Beginn bzw. Ende wie im Formular nachgeführt." if folgen else "."))

    def vorlage_bearbeiten(self):
        dlg = VorlageDialog(self, self.az.vorlage_bausteine, self.az.vorlage_lzk)
        self.wait_window(dlg)
        if dlg.result is None:
            return
        vorher = dict(self.az.vorlage_lzk)
        self.az.vorlage_bausteine = dlg.result
        self.az.vorlage_lzk = dlg.anzahl
        self._markiere_ungespeichert()
        # Weniger LZK in der Vorlage: wo damit alle LZK bestanden sind, waere der Baustein
        # abgeschlossen - womoeglich bei vielen auf einmal, deshalb erst fragen.
        faellig = [(s, b) for s in self.az.students for b in s.bausteine
                   if lzk_abschluss_faellig(b, self.az.vorlage_lzk) and not lzk_abschluss_faellig(b, vorher)]
        if faellig:
            namen = [f"{s.voller_name}: {b.name}" for s, b in faellig]
            liste = "\n".join(namen[:12]) + (f"\n… und {len(namen) - 12} weitere" if len(namen) > 12 else "")
            if messagebox.askyesno(
                    "Bausteine abschließen?",
                    f"Mit der neuen Anzahl sind bei {len(faellig)} Baustein(en) alle LZK bestanden:\n\n"
                    f"{liste}\n\nAuf „Abgeschlossen“ setzen?", parent=self):
                for _, b in faellig:
                    lzk_abschluss_status(b, self.az.vorlage_lzk)
                self._melde(f"{len(faellig)} Baustein(e) auf „Abgeschlossen“ gesetzt.")
        # Die Anzahl LZK gilt auch fuer vorhandene Bausteine: Tabelle und Fristen neu.
        if self.aktueller_schueler:
            self._detail_anzeigen()
        self._liste_aktualisieren()


def main():
    app = App()
    app.mainloop()


if __name__ == "__main__":
    main()
