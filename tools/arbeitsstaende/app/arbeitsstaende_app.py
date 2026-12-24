"""Arbeitsstände -- Desktop-Anwendung zur Bausteinarbeit.

Start: python3 arbeitsstaende_app.py
Voraussetzung: pip install openpyxl

Hier steht das Hauptfenster (App): Aufbau, Menü, Liste, Details, Datei öffnen/speichern.
Seit 2026-12-14 liegt der Rest in eigenen Dateien im selben Ordner:

  app_hilfen        Titel, Datumsanzeige, Einstellungsdatei, Fensterlage, Berichtfenster
  app_talks         Mathe-Talks (Mixin des Hauptfensters)
  app_abgleich      Aliasse, freie LZK, LZK-Ergebnisse, Kursungen (Mixin)
  app_online        Lerntheken-App: Anmelden, Abruf, Synchronisieren (Mixin)
  app_lzk_senden    LZK-Änderungen senden, auch automatisch (Mixin)
  app_bausteine     Bausteine, Status, Vorlage, Notenspiegel (Mixin)
  app_rueckgaengig  Person/Bausteine entfernen zuruecknehmen, Strg/Cmd+Z (Mixin)
  dialoge_baustein  Baustein-Formular, Notenspiegel, Person, Vorlage, Lerntheken-Einstellungen
  dialoge_talks     Talk bewerten/hochladen, Halbjahr-Zusammenfassung
  dialoge_abgleich  Synchronisieren, LZK zuordnen/senden, Ergebnisse, Kursung, Umbenennen
  arbeitsstaende_data (+ daten_*, arbeitsdatei)  die Datenschicht ohne Fenster
  export_word       Halbjahr-Zusammenfassungen als Word-Datei (ohne Fenster)

Die Mixins sind Teile EINER Klasse: App erbt von ihnen, self ist immer das Hauptfenster."""

import os
import sys
import tkinter as tk
from tkinter import ttk, filedialog, messagebox, simpledialog
from tkinter import font as tkfont
from datetime import date, datetime
from typing import List
from arbeitsstaende_data import (
    Arbeitsstaende,
    Student,
    Baustein,
    halbjahr_fuer_datum,
    ist_json_pfad,
    hj_note_setzen,
    baustein_auswertung,
    prozent_text,
    DRINGLICHKEIT,
    dringlichkeit,
    LZK_NUMMERN,
    LZK_ANZAHL_STANDARD,
    lzk_anzahl,
    KURSUNG_OPTIONEN,
    STATUS_FARBEN,
    tages_sicherung,
    SICHERUNGS_ORDNER,
)

from app_hilfen import (
    _einzeilig,
    _mit_bemerkung,
    _note_mit_ergebnis,
    APP_TITEL,
    APP_STAND,
    AKTUELL_SCHRIFT,
    einstellungen_pfad,
    AUTOSAVE_INTERVALL_MS,
    BEMERKUNG_MINDESTBREITE,
    BEMERKUNG_ZEILEN,
    SPALTEN_RAND,
    BerichtFenster,
    FENSTER_RAND_OBEN,
    FENSTER_RAND_UNTEN,
    fmt_datum,
    LISTE_ANTEIL,
    MEHRFACH_HINWEIS,
    MEHRFACH_TASTE,
    neuerer_stand_im_ordner,
    parse_datum,
    stand_text,
)
from dialoge_baustein import SchuelerDialog
from app_talks import (
    TalksMixin,
)
from app_abgleich import (
    AbgleichMixin,
)
from app_online import (
    OnlineMixin,
)
from app_lzk_senden import (
    LzkSendenMixin,
)
from app_bausteine import (
    BausteineMixin,
)
from app_rueckgaengig import (
    RueckgaengigMixin,
)


class App(TalksMixin, AbgleichMixin, OnlineMixin, LzkSendenMixin, BausteineMixin, RueckgaengigMixin, tk.Tk):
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
        # Die gebaute Mac-App: liegt im Ordner darueber schon eine neuere Fassung?
        self.after(400, self._stand_pruefen)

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
        # Alle Halbjahr-Zusammenfassungen auf einmal, eine Seite je Person (2026-12-24).
        dateimenu.add_command(label="Halbjahr-Zusammenfassungen als Word…",
                              command=self.hj_word_exportieren)
        dateimenu.add_separator()
        dateimenu.add_command(label="Beenden", command=self._beenden)
        menu.add_cascade(label="Datei", menu=dateimenu)

        bearbeiten_menu = tk.Menu(menu, tearoff=0)
        # Eintrag 0: nennt, was zurueckgenommen wuerde (_rueckgaengig_menue).
        bearbeiten_menu.add_command(label="Rückgängig", command=self.rueckgaengig,
                                    accelerator=f"{strg}+Z", state="disabled")
        bearbeiten_menu.add_separator()
        self._bearbeiten_menue = bearbeiten_menu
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

        # name="help": am Mac das Hilfe-Menue des Systems (ganz rechts).
        hilfe_menu = tk.Menu(menu, tearoff=0, name="help")
        hilfe_menu.add_command(label="Über Arbeitsstände…", command=self.ueber_zeigen)
        menu.add_cascade(label="Hilfe", menu=hilfe_menu)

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
        # Nur im Hauptfenster (nicht bind_all): in einem Dialog soll Strg+Z dort nichts
        # entfernen oder zurueckholen, und Strg+F gehoert der Suche HIER.
        for taste in ("<Control-z>", "<Command-z>"):
            self.bind(taste, self._rueckgaengig_taste)
        for taste in ("<Control-f>", "<Command-f>"):
            self.bind(taste, self._suche_fokus)

        self.protocol("WM_DELETE_WINDOW", self._beenden)
        if sys.platform == "darwin":
            # Cmd+Q bzw. "Beenden" im App-Menue des Mac rief bisher Tk's exit auf - ohne die
            # Frage nach ungespeicherten Aenderungen (bis zu 5 Minuten Arbeit waren weg).
            try:
                self.createcommand("::tk::mac::Quit", self._beenden)
            except Exception:
                pass
            # "Über Arbeitsstände" im App-Menue des Mac zeigt dasselbe wie Hilfe -> Über.
            try:
                self.createcommand("tkAboutDialog", self.ueber_zeigen)
            except Exception:
                pass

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
        # Auch nach dem Lerntheken-Alias (seit 2026-12-24) - so steht er in OSKlar.
        ttk.Label(suchzeile, text="Suche (Name oder Alias):").pack(side="left")
        self.suche_var = tk.StringVar()
        self.suche_var.trace_add("write", lambda *a: self._liste_aktualisieren())
        # Strg/Cmd+F springt hierher (_suche_fokus).
        self.suche_feld = ttk.Entry(suchzeile, textvariable=self.suche_var)
        self.suche_feld.pack(side="left", fill="x", expand=True, padx=6)

        ttk.Label(links, text="Sortiert nach Dringlichkeit, darin nach Deadline (die früheste zuerst). "
                              "Spaltenkopf anklicken sortiert danach.",
                  font=("", 10, "italic"), wraplength=520, justify="left").pack(fill="x", pady=(0, 2))
        # Legende der Zeilenfarben, in der Reihenfolge der Sortierung. Seit 2026-12-24 zugleich
        # ein Filter (Nutzerwunsch): Klick auf eine Farbe zeigt nur diese Zeilen, weitere Klicks
        # nehmen Farben dazu oder wieder heraus; "alle zeigen" hebt den Filter auf.
        legende = ttk.Frame(links)
        legende.pack(fill="x", pady=(0, 4))
        self._farbfilter = set()
        self._farb_knoepfe = {}
        for stufe in DRINGLICHKEIT:
            chip = tk.Label(legende, text=self.DRINGLICHKEIT_TEXT[stufe], background=self.DRINGLICHKEIT_FARBEN[stufe],
                            foreground="#222", padx=6, pady=1, cursor="hand2",
                            relief="flat", borderwidth=1)
            chip.pack(side="left", padx=(0, 4))
            chip.bind("<Button-1>", lambda e, st=stufe: self._farbfilter_umschalten(st))
            self._farb_knoepfe[stufe] = chip
        self.farbfilter_hinweis = ttk.Label(legende, text="", foreground="#555", cursor="hand2")
        self.farbfilter_hinweis.pack(side="left", padx=(4, 0))
        self.farbfilter_hinweis.bind("<Button-1>", lambda e: self._farbfilter_aus())
        self._farbfilter_zeigen()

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
        # Mindesthoehe in Zeilen - die Tabelle waechst mit dem Fenster. Seit 2026-12-24 8 statt 9:
        # Bemerkungsfeld und Laufleisten kamen dazu, und am Mac (Fenster ~750 hoch) passte
        # schon vorher kaum alles hinein. Reicht die Hoehe nicht, wird die Tabelle kleiner -
        # Laufleiste, Bemerkung und Knoepfe darunter sind vor ihr gepackt (_unter_tabelle).
        self.tabelle = ttk.Treeview(baustein_rahmen, columns=spalten, show="tree headings", height=8)
        self.tabelle.heading("#0", text="Baustein",
                             command=lambda: self._bausteine_sortieren("#0"))
        self._bausteine_sortierung = None      # None = Reihenfolge wie in der Datei
        self._bausteine_umgekehrt = False
        # Feste, schmale Breiten nach der Schrift; nur die Bemerkung waechst mit dem Fenster
        # (Nutzerwunsch 2026-12-24: am Mac war sie rechts abgeschnitten, LZK 4 gar nicht zu
        # sehen). Reicht der Platz nicht, laesst sich die Tabelle seitwaerts schieben.
        breiten = self._baustein_spaltenbreiten()
        for key, text in [
            ("status", "Status"),
            ("lzk1", "LZK 1"), ("note1", "Note"), ("lzk2", "LZK 2"), ("note2", "Note"),
            # LZK 3 und 4 nur, wenn ein Baustein der Person so viele hat (_detail_anzeigen).
            ("lzk3", "LZK 3"), ("note3", "Note"), ("lzk4", "LZK 4"), ("note4", "Note"),
            ("halbjahr", "HJ"), ("bemerkung", "Bemerkung"),
        ]:
            self.tabelle.heading(key, text=text,
                                 command=lambda sp=key: self._bausteine_sortieren(sp))
            self.tabelle.column(key, width=breiten[key], stretch=key == "bemerkung",
                                minwidth=BEMERKUNG_MINDESTBREITE if key == "bemerkung" else 20)
        self.tabelle.column("#0", width=170, stretch=False)
        self.tabelle.configure(displaycolumns=self._baustein_spalten(LZK_ANZAHL_STANDARD))
        self.tabelle.pack(fill="both", expand=True)
        unter_bausteinen = self._seitwaerts_schieben(self.tabelle, baustein_rahmen)
        self.tabelle.bind("<Double-1>", lambda e: self.baustein_bearbeiten())
        # Tasten (Nutzerwunsch 2026-12-24): Enter bearbeitet, Entf entfernt (mit Rueckfrage).
        # Am Mac heisst die Loeschtaste BackSpace.
        for taste in ("<Return>", "<KP_Enter>"):
            self.tabelle.bind(taste, lambda e: self.baustein_bearbeiten())
        for taste in ("<Delete>", "<BackSpace>"):
            self.tabelle.bind(taste, lambda e: self.baustein_entfernen())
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
        self.tabelle.tag_configure("aktuell", font=AKTUELL_SCHRIFT)

        # Die ganze Bemerkung des markierten Bausteins (Nutzerwunsch 2026-12-24): in der
        # Tabelle steht sie nur einzeilig und am Mac oft erst nach Seitwaertsschieben.
        # Feste Hoehe, damit die Tabelle beim Markieren nicht springt; Laengeres scrollt.
        hintergrund = ttk.Style(self).lookup("TLabelframe", "background") or self.cget("background")
        self.bemerkung_feld = tk.Text(baustein_rahmen, height=BEMERKUNG_ZEILEN, wrap="word", relief="flat",
                                      borderwidth=0, highlightthickness=0, font="TkDefaultFont",
                                      background=hintergrund, foreground="#333", cursor="arrow",
                                      takefocus=0)
        self.bemerkung_feld.tag_configure("name", font=AKTUELL_SCHRIFT)
        self.bemerkung_feld.tag_configure("leise", foreground="#777")
        unter_bausteinen = self._unter_tabelle(self.bemerkung_feld, unter_bausteinen, pady=(4, 0))
        self.bemerkung_feld.config(state="disabled")

        baustein_btns = ttk.Frame(baustein_rahmen)
        self._unter_tabelle(baustein_btns, unter_bausteinen, pady=(6, 0))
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
                                         show="tree headings", height=4)
        self.talk_tabelle.heading("#0", text="Halbjahr / Thema")
        for key, text, width in (("datum", "Datum", 110), ("rolle", "Rolle", 110),
                                 ("mit", "mit / bei", 130), ("bewertung", "Bewertung", 190),
                                 ("bemerkung", "Bemerkung", 200)):
            self.talk_tabelle.heading(key, text=text)
            # Wie bei den Bausteinen: nur die Bemerkung waechst, sonst seitwaerts schieben.
            self.talk_tabelle.column(key, width=width, stretch=key == "bemerkung",
                                     minwidth=BEMERKUNG_MINDESTBREITE if key == "bemerkung" else 20)
        self.talk_tabelle.column("#0", width=210, stretch=False)
        self.talk_tabelle.pack(fill="both", expand=True)
        unter_talks = self._seitwaerts_schieben(self.talk_tabelle, talk_rahmen)
        self.talk_tabelle.tag_configure("halbjahr", font=("", 10, "bold"))
        self.talk_tabelle.tag_configure("wartet", background="#FFEB9C")
        self.talk_tabelle.tag_configure("fehlt", foreground="#999")
        self.talk_tabelle.bind("<Double-1>", lambda e: self.talk_bewerten())
        # Enter bewertet wie der Doppelklick (Nutzerwunsch 2026-12-24) - wie bei den Bausteinen.
        for taste in ("<Return>", "<KP_Enter>"):
            self.talk_tabelle.bind(taste, lambda e: self.talk_bewerten())
        self.talk_tabelle.bind("<<TreeviewSelect>>", self._knoepfe_aktualisieren)
        talk_btns = ttk.Frame(talk_rahmen)
        self._unter_tabelle(talk_btns, unter_talks, pady=(6, 0))
        self.btn_talk_bewerten = ttk.Button(talk_btns, text="Bewerten…", command=self.talk_bewerten)
        self.btn_talk_bewerten.pack(side="left")
        ttk.Label(talk_btns, text="Gelb = hier geändert, noch nicht hochgeladen · grau = online nicht mehr da",
                  foreground="#666").pack(side="left", padx=10)

        self.status_leiste = ttk.Label(self, text="Keine Datei geladen.", anchor="w", padding=4)
        # Vor die Teilung gepackt: reicht die Hoehe nicht, wird die Teilung kleiner, nicht die
        # Statuszeile weggedrueckt (sie zeigt Speichern/Fehler).
        self.status_leiste.pack(fill="x", side="bottom", before=paned)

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

    def _baustein_spaltenbreiten(self) -> dict:
        """Spaltenbreiten der Baustein-Tabelle nach der Schrift: Datum, Status und Halbjahr
        ganz lesbar, auch in der fett gesetzten Zeile des aktuellen Bausteins. Am Mac ist die
        Schrift groesser als unter Windows - feste Zahlen schnitten dort ab oder verschenkten
        hier Platz (bis 2026-12-24: 90/105/110 px fest)."""
        normal = tkfont.nametofont("TkDefaultFont")
        fett = tkfont.Font(root=self, font=AKTUELL_SCHRIFT)

        def breite(text, auch_fett=True):
            return max(normal.measure(text), fett.measure(text) if auch_fett else 0) + SPALTEN_RAND
        b = {"status": breite("In Bearbeitung"), "halbjahr": breite("2627_1"), "bemerkung": 320}
        for nr in LZK_NUMMERN:
            # Note-Zelle: Note (Prozent) Ergebnis - etwa "2 (85 %) 🔥🔥".
            b[f"lzk{nr}"], b[f"note{nr}"] = breite("00.00.0000"), breite("2 (85 %) 🔥🔥", auch_fett=False)
        return b

    @staticmethod
    def _seitwaerts_schieben(tabelle, rahmen):
        """Waagerechte Laufleiste direkt unter einer Tabelle - fuer den Fall, dass die
        festen Spalten plus die Mindestbreite der Bemerkung nicht ins Fenster passen."""
        leiste = ttk.Scrollbar(rahmen, orient="horizontal", command=tabelle.xview)
        tabelle.configure(xscrollcommand=leiste.set)
        return App._unter_tabelle(leiste, tabelle)

    @staticmethod
    def _unter_tabelle(widget, darueber, **pack):
        """`widget` direkt unter `darueber` (Tabelle oder was schon darunter steht) packen -
        unten angedockt und VOR der Tabelle in der Pack-Reihenfolge: reicht die Hoehe nicht,
        gibt Tk zuerst der Tabelle weniger, Laufleiste/Bemerkung/Knoepfe bleiben sichtbar
        (vorher fielen am Mac zuerst die Knoepfe weg). Gibt `widget` zurueck - fuer das Naechste."""
        widget.pack(fill="x", side="bottom", before=darueber, **pack)
        return widget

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
            warnungen = self._datei_einlesen(pfad)
        except Exception as e:
            self.status_leiste.config(
                text=f"⚠ Zuletzt benutzte Datei {os.path.basename(pfad)} "
                     f"konnte nicht geladen werden: {e}")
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
        if warnungen:
            # Auch beim Start (seit 2026-12-24) - etwa "Datei aus einer neueren Version":
            # das gehoert gesehen, bevor gespeichert wird. Nicht modal, stoert nicht.
            self.after(300, lambda: BerichtFenster(self, "Hinweise beim Öffnen", "\n".join(warnungen)))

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
        self._rueckgaengig_leeren()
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

    def _datei_einlesen(self, pfad: str) -> list:
        """Liest eine Datei in einen FRISCHEN Bestand und tauscht erst dann aus.

        Vorher las laden() direkt in den offenen Bestand: scheiterte es mittendrin (falsche
        oder kaputte Datei), war die offene Liste schon halb ersetzt, der Pfad zeigte aber
        noch auf die alte Arbeitsdatei - die naechste Sicherung haette sie mit dem halben
        Stand ueberschrieben. Jetzt bleibt bei einem Fehler alles, wie es war."""
        neu = Arbeitsstaende()
        warnungen = neu.laden(pfad)
        self.az = neu
        self.aktueller_schueler = None
        self._status_verlauf = {}
        # Was entfernt wurde, gehoerte zur alten Datei.
        self._rueckgaengig_leeren()
        return warnungen

    def _datei_laden(self, pfad: str):
        try:
            warnungen = self._datei_einlesen(pfad)
        except Exception as e:
            messagebox.showerror("Fehler beim Öffnen", str(e))
            return
        # Herkunft merken: wird die Frage nach der Arbeitsdatei abgebrochen,
        # schlaegt "Speichern" spaeter denselben Ordner vor.
        self._letzte_quelle = pfad
        if warnungen:
            # Im Berichtsfenster statt einer Meldung (2026-12-24): scrollbar, kopierbar, und
            # es bleibt offen, waehrend man in der Liste nachschaut.
            BerichtFenster(self, "Hinweise beim Öffnen", "\n".join(warnungen))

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
                gesichert = self._az_speichern(ziel)
                self.ungespeichert = False
                self._arbeitsdatei_merken()
                self.status_leiste.config(
                    text=f"Aus {os.path.basename(pfad)} übernommen -- Änderungen gehen an {ziel}{gesichert}")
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
            gesichert = self._az_speichern(self.az.dateipfad)
        except Exception as e:
            messagebox.showerror("Fehler beim Speichern", str(e))
            return False
        self.ungespeichert = False
        self._arbeitsdatei_merken()
        self._aktualisiere_titel()
        self.status_leiste.config(text=f"Gespeichert: {self.az.dateipfad}{gesichert}")
        return True

    def _az_speichern(self, pfad: str) -> str:
        """Speichert nach `pfad` - vor dem ersten Speichern des Tages mit Sicherung des
        bisherigen Stands im Ordner "Sicherungen" daneben (Nutzerwunsch 2026-12-24).
        -> Zusatz fuer die Statuszeile. Die Sicherung haelt das Speichern nie auf: geht sie
        schief, steht das in der Statuszeile, gespeichert wird trotzdem."""
        try:
            neu = tages_sicherung(pfad)
            zusatz = (f" · Stand von vorher gesichert in „{SICHERUNGS_ORDNER}“" if neu else "")
        except Exception as e:
            zusatz = f" · ⚠ Tägliche Sicherung nicht möglich: {e}"
        self.az.speichern(pfad)
        return zusatz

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
            gesichert = self._az_speichern(pfad)
        except Exception as e:
            messagebox.showerror("Fehler beim Speichern", str(e))
            return False
        self.ungespeichert = False
        self._arbeitsdatei_merken()
        self._aktualisiere_titel()
        self.status_leiste.config(text=f"Gespeichert: {pfad}{gesichert}")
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
                gesichert = self._az_speichern(self.az.dateipfad)
                self.ungespeichert = False
                self._aktualisiere_titel()
                zeit = datetime.now().strftime("%H:%M")
                self._arbeitsdatei_merken()
                self.status_leiste.config(
                    text=f"Automatisch gespeichert um {zeit} Uhr -- {self.az.dateipfad}{gesichert}")
            except Exception as e:
                self.status_leiste.config(text=f"⚠ Automatisches Speichern fehlgeschlagen: {e}")
        self._autosave_job = self.after(AUTOSAVE_INTERVALL_MS, self._autosave_tick)

    def _beenden(self):
        if not self._lzk_vor_dem_beenden():
            return
        if self._frage_ungespeichert():
            for job in ("_autosave_job", "_liste_timer", "_lzk_auto_job"):
                if getattr(self, job, None):
                    try:
                        self.after_cancel(getattr(self, job))
                    except Exception:
                        pass
            self.destroy()

    def _lzk_vor_dem_beenden(self) -> bool:
        """Wartet noch ein automatischer LZK-Versand (er startet gut eine Sekunde nach der
        Aenderung), fragt das Beenden nach (Nutzerwunsch 2026-12-24) - vorher ging er still
        verloren und kam erst beim naechsten Senden mit. True = weiter beenden."""
        job = self.__dict__.get("_lzk_auto_job")
        if not job or self._ist_offline():
            return True
        antwort = messagebox.askyesnocancel(
            "LZK-Änderung noch nicht gesendet",
            "Eine LZK-Änderung wartet noch auf das automatische Senden an OSKlar.\n\n"
            "Ja – jetzt senden, dann beenden\n"
            "Nein – nicht senden (hier bleibt sie; sie geht beim nächsten Senden bzw. "
            "„⟳ Synchronisieren“ mit)\n"
            "Abbrechen – weiterarbeiten", parent=self)
        if antwort is None:
            return False
        try:
            self.after_cancel(job)
        except Exception:
            pass
        self._lzk_auto_job = None
        if not antwort:
            return True
        if self._lzk_auto_senden() is False:
            return messagebox.askyesno(
                "Nicht gesendet",
                f"{self.status_leiste.cget('text')}\n\nTrotzdem beenden? Die Änderung bleibt hier "
                "und geht beim nächsten „⟳ Synchronisieren“ mit.", parent=self)
        return True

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

    # So viele Fehler nennt die Meldung selbst; alle stehen im Berichtsfenster.
    FEHLER_IN_MELDUNG = 8

    def _bericht_mit_fehlern(self, titel: str, text: str, fehler: list):
        """Ist etwas schiefgegangen: der ganze Bericht ins Berichtsfenster (scrollbar,
        kopierbar), die Fehler dazu in einer Meldung - da muss man hinschauen.

        Bis 2026-12-24 stand alles in EINER Meldung: bei langen Listen ragte sie ueber den
        Bildschirm hinaus (der Knopf war nicht zu erreichen) und liess sich nicht kopieren."""
        self._bericht(titel, text)
        n = self.FEHLER_IN_MELDUNG
        kurz = "\n".join(fehler[:n]) + (f"\n… und {len(fehler) - n} weitere" if len(fehler) > n else "")
        messagebox.showwarning(titel, f"Nicht geklappt ({len(fehler)}):\n\n{kurz}\n\n"
                                      "Der ganze Bericht steht im Berichtsfenster.")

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

    def _person_iids(self) -> dict:
        """{id(Person): Zeilen-Kennung in der Liste}. Die Kennung ist der Name - bei gleichen
        Namen "Name #1", "Name #2" (in der Reihenfolge der Datei, also stabil beim
        Neuzeichnen). Bis 2026-12-24 war es immer der Name: zwei gleichnamige Personen
        liessen den Aufbau der Liste abbrechen (Tk kennt jede Kennung nur einmal)."""
        anzahl = {}
        for s in self.az.students:
            anzahl[s.voller_name] = anzahl.get(s.voller_name, 0) + 1
        vergeben, iids, zaehler = set(), {}, {}
        for s in self.az.students:
            name = s.voller_name or "(ohne Namen)"
            if anzahl[s.voller_name] == 1 and name not in vergeben:
                iid = name
            else:
                k = zaehler.get(name, 0)
                while True:
                    k += 1
                    iid = f"{name} #{k}"
                    if iid not in vergeben:
                        break
                zaehler[name] = k
            vergeben.add(iid)
            iids[id(s)] = iid
        return iids

    def _listen_text(self, s: Student, doppelt: bool) -> str:
        """Name in der Liste; bei gleichen Namen mit Alias, damit man sie auseinanderhaelt."""
        if not doppelt:
            return s.voller_name
        return f"{s.voller_name} ({s.alias})" if (s.alias or "").strip() else f"{s.voller_name} (gleicher Name)"

    def _personen_je_iid(self) -> dict:
        """{Zeilen-Kennung: Person} - jedes Mal frisch aus der Liste der Personen, damit eine
        Markierung nie auf eine Person von vorher zeigt."""
        iids = self._person_iids()
        return {iids[id(s)]: s for s in self.az.students}

    def _iid_von(self, student):
        """Kennung der Person in der Liste - None, wenn sie gerade nicht zu sehen ist."""
        iid = self._person_iids().get(id(student))
        return iid if iid is not None and self.liste.exists(iid) else None

    def _liste_aktualisieren(self):
        markierung = self.liste.selection()
        self.liste.delete(*self.liste.get_children())
        suche = self.suche_var.get().strip().lower()
        heute = date.today()
        iids = self._person_iids()
        namen = [s.voller_name for s in self.az.students]
        farbfilter = self.__dict__.get("_farbfilter") or set()
        gezeigt = 0
        if self._liste_sortierung:
            personen = sorted(self.az.students,
                              key=lambda st: self._spalten_key(st, self._liste_sortierung),
                              reverse=self._liste_umgekehrt)
        else:
            personen = sorted(self.az.students, key=self._sortier_key)
        for s in personen:
            if suche and suche not in s.voller_name.lower() and suche not in (s.alias or "").lower():
                continue
            baustein, _ = self.az.berechne_status(s)
            # Angezeigt wird die naechste Frist ueberhaupt -- LZK, frei gesetzte
            # Deadline oder eigener Talk -- mit ihrem Anlass in der Spalte daneben.
            deadline, anlass = self.az.deadline_info(s, heute)
            deadline_text = fmt_datum(deadline) if isinstance(deadline, date) else str(deadline or "")
            # Zeilenfarbe nach Dringlichkeit (rot, lila, gelb, gruen).
            tag = dringlichkeit(deadline, heute)
            if farbfilter and tag not in farbfilter:
                continue
            gezeigt += 1
            jahrgang_text = str(s.jahrgangsstufe) if s.jahrgangsstufe is not None else ""
            fb_symbol = self._fb_symbol(s, heute)
            fb_text = f"{fb_symbol} {fmt_datum(s.letzter_besuch_fb)}" if s.fb_besuche else f"{fb_symbol} nie"
            self.liste.insert("", "end", iid=iids[id(s)],
                               text=self._listen_text(s, namen.count(s.voller_name) > 1),
                               values=(jahrgang_text, deadline_text, anlass, baustein,
                                       s.kursung, fb_text),
                               tags=(tag,) if tag else ())
        self._farbfilter_zeigen(gezeigt)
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
        # Haengt wie die Knoepfe an der Markierung der Baustein-Tabelle.
        self._bemerkung_zeigen()

    def _bemerkung_zeigen(self):
        """Unter der Baustein-Tabelle: die ganze Bemerkung des (ersten) markierten Bausteins,
        dazu die Bemerkungen zu seinen LZK und - bei Zeilen aus der App - die Bausteinarbeit."""
        feld = self.__dict__.get("bemerkung_feld")
        if feld is None:
            return
        markiert = self._markierte_bausteine()
        feld.config(state="normal")
        feld.delete("1.0", "end")
        if not markiert:
            if self.aktueller_schueler is not None and self.aktueller_schueler.bausteine:
                feld.insert("end", "Einen Baustein markieren – hier steht dann seine ganze Bemerkung.", "leise")
        else:
            b = markiert[0]
            zeilen = [z.rstrip() for z in (b.bemerkung or "").strip().splitlines()]
            if (b.bausteinarbeit or "").strip():
                zeilen.append(f"Bausteinarbeit: {_einzeilig(b.bausteinarbeit)}")
            for nr in LZK_NUMMERN:
                bem = _einzeilig(getattr(b, f"lzk_bem_{nr}", ""))
                if bem:
                    zeilen.append(f"LZK {nr}: {bem}")
            feld.insert("end", f"{b.name}: ", "name")
            if zeilen:
                feld.insert("end", "\n".join(zeilen))
            else:
                feld.insert("end", "keine Bemerkung", "leise")
        feld.config(state="disabled")

    def _auswahl_geaendert(self, event=None):
        # Immer zuerst: die Knopf-Zustaende haengen an der Markierung, nicht daran,
        # ob sich die angezeigte Person geaendert hat (Mehrfachauswahl!).
        self._knoepfe_aktualisieren()
        auswahl = self.liste.selection()
        if not auswahl:
            return
        neuer = self._personen_je_iid().get(auswahl[0])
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
        iid = self._iid_von(neuer)
        if iid:                              # ein Such- oder Farbfilter kann sie ausblenden
            self.liste.selection_set(iid)
            self.liste.see(iid)

    def schueler_entfernen(self):
        if not self.aktueller_schueler:
            messagebox.showinfo("Keine Auswahl", "Bitte zuerst eine Person in der Liste auswählen.")
            return
        weg = self.aktueller_schueler
        name = weg.voller_name
        if not messagebox.askyesno(
                "Wirklich entfernen?",
                f"„{name}“ aus der Liste entfernen?\n\n"
                f"Solange die Anwendung offen ist, holt {MEHRFACH_TASTE}+Z sie zurück."):
            return
        pos = next(i for i, s in enumerate(self.az.students) if s is weg)
        # Genau diese Person - nicht alle gleichen Namens (die gingen sonst ungefragt mit).
        self.az.students = [s for s in self.az.students if s is not weg]
        self.aktueller_schueler = None
        self._markiere_ungespeichert()
        self._liste_aktualisieren()
        self._detail_leeren()

        def zurueck():
            if not any(s is weg for s in self.az.students):
                self.az.students.insert(min(pos, len(self.az.students)), weg)
            self._liste_aktualisieren()
            self._person_zeigen(weg)
            return ""
        self._rueckgaengig_merken(f"„{name}“ entfernen", zurueck)
        self._melde(f"„{name}“ entfernt – {MEHRFACH_TASTE}+Z holt die Person zurück.")

    def _person_zeigen(self, student):
        """Die Person in der Liste markieren und anzeigen (sofern sie zu sehen ist)."""
        iid = self._iid_von(student)
        if iid:
            self.liste.selection_set(iid)
            self.liste.see(iid)
        self.aktueller_schueler = student
        self._detail_anzeigen()

    def _ausgewaehlte_schueler(self) -> List[Student]:
        je_iid = self._personen_je_iid()
        gewaehlt = {id(je_iid[i]) for i in self.liste.selection() if i in je_iid}
        return [s for s in self.az.students if id(s) in gewaehlt]

    # ------------------------------------------------------------------
    # Farbfilter (Klick auf die Legende), Suche, Stand
    # ------------------------------------------------------------------
    def _farbfilter_umschalten(self, stufe: str):
        if stufe in self._farbfilter:
            self._farbfilter.discard(stufe)
        else:
            self._farbfilter.add(stufe)
        self._liste_aktualisieren()

    def _farbfilter_aus(self):
        if self._farbfilter:
            self._farbfilter.clear()
            self._liste_aktualisieren()

    def _farbfilter_zeigen(self, gezeigt=None):
        """Legende nachfuehren: ✓ an den gewaehlten Farben, daneben wie viele zu sehen sind."""
        knoepfe = self.__dict__.get("_farb_knoepfe") or {}
        for stufe, chip in knoepfe.items():
            an = stufe in (self.__dict__.get("_farbfilter") or set())
            chip.config(text=("✓ " if an else "") + self.DRINGLICHKEIT_TEXT[stufe],
                        relief="solid" if an else "flat")
        hinweis = self.__dict__.get("farbfilter_hinweis")
        if hinweis is None:
            return
        if self.__dict__.get("_farbfilter"):
            zahl = f"{gezeigt} von {len(self.az.students)} · " if gezeigt is not None else ""
            hinweis.config(text=f"{zahl}alle zeigen", font=("", 10, "underline"), cursor="hand2")
        else:
            hinweis.config(text="(Farbe anklicken = nur diese zeigen)", font=("", 10), cursor="")

    def _suche_fokus(self, _event=None):
        """Strg/Cmd+F: in die Suche, Inhalt markiert - gleich lostippen ersetzt ihn."""
        self.suche_feld.focus_set()
        self.suche_feld.select_range(0, "end")
        self.suche_feld.icursor("end")
        return "break"

    def _stand_pruefen(self):
        """Gebaute Mac-App: liegt im Ordner darueber eine neuere Fassung, steht das in der
        Statuszeile (und unter Hilfe -> Über)."""
        neuer = neuerer_stand_im_ordner()
        if neuer:
            alt = self.status_leiste.cget("text")
            self.status_leiste.config(text=f"⚠ Im Ordner liegt eine neuere Fassung (Stand {stand_text(neuer)}) "
                                           f"– die App bitte neu bauen. · {alt}")

    def ueber_zeigen(self):
        zeilen = [f"{APP_TITEL}", f"Stand {stand_text(APP_STAND)}", ""]
        if getattr(sys, "frozen", False):
            try:
                gebaut = datetime.fromtimestamp(os.path.getmtime(sys.executable)).strftime("%d.%m.%Y")
                zeilen.append(f"Gebaute App vom {gebaut}")
            except OSError:
                pass
            neuer = neuerer_stand_im_ordner()
            if neuer:
                zeilen.append(f"⚠ Im Ordner liegt eine neuere Fassung (Stand {stand_text(neuer)}) – "
                              "die App bitte neu bauen.")
        zeilen.append(f"Python {sys.version.split()[0]} · Tk {self.tk.call('info', 'patchlevel')}")
        zeilen += ["", f"Arbeitsdatei: {self.az.dateipfad or '–'}", f"Einstellungen: {einstellungen_pfad()}"]
        t = MEHRFACH_TASTE
        zeilen += ["", "Tasten:", f"{t}+F  Suche · {t}+Z  Rückgängig (Person/Baustein entfernen)",
                   f"{t}+S  Speichern · {t}+R  Synchronisieren",
                   "Enter  Bearbeiten bzw. Bewerten · Entf  Baustein entfernen"]
        messagebox.showinfo(f"Über {APP_TITEL}", "\n".join(zeilen), parent=self)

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
            "An welchem Tag waren sie im FB? (TT.MM.JJJJ, ohne Jahr auch TT.MM.)",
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
                # Ohne Jahr oder kurz getippt ("12.3."): zeigen, welches Datum daraus wird.
                voll = fmt_datum(s.sonstige_deadline)
                self.deadline_hinweis.config(text="" if roh == voll else f"= {voll}", foreground="#555")
            except ValueError:
                self.deadline_hinweis.config(text="Datum bitte als TT.MM.JJJJ (ohne Jahr auch TT.MM.)",
                                             foreground="#a00")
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

    # Mehr als so viele abweichende Termine gehen nie ohne Rueckfrage hinaus.
    LZK_AUTO_GRENZE = 5


def main():
    app = App()
    app.mainloop()


if __name__ == "__main__":
    main()
