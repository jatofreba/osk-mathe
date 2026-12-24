"""Dialoge rund um Personen und Bausteine: Baustein-Formular, Notenspiegel, Person, Vorlage, Lerntheken-Einstellungen."""

import copy
import tkinter as tk
from tkinter import ttk, messagebox
from arbeitsstaende_data import (
    Student,
    Baustein,
    halbjahr_fuer_datum,
    halbjahr_optionen,
    LZK_ERGEBNIS_TEXT,
    hj_nach_statuswechsel,
    bearbeitung_nach_statuswechsel,
    Notenspiegel,
    NOTEN,
    NOTENSPIEGEL_STANDARD,
    NOTEN_RUNDEN,
    NOTEN_RUNDEN_STANDARD,
    notenspiegel_werte,
    notenspiegel_tabelle,
    lzk_auswertung,
    lzk_auswertung_text,
    flammen_vorschlag,
    zahl_lesen,
    zahl_text,
    lzk_note_in_bemerkung,
    STATUS_VOR_ABSCHLUSS,
    LZK_BESTANDEN,
    LZK_NUMMERN,
    LZK_ANZAHL_OPTIONEN,
    LZK_ANZAHL_STANDARD,
    lzk_anzahl,
    lzk_vorgabe,
    lzk_hoechster_platz,
    STATUS_OPTIONEN,
    KURSUNG_OPTIONEN,
    LT_MARKER,
)

from app_hilfen import (
    fenster_ins_bild,
    FENSTER_RAND_OBEN,
    FENSTER_RAND_UNTEN,
    fmt_datum,
    parse_datum,
    schliessen_nach_rueckfrage,
)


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
        ttk.Button(btns, text="Abbrechen", command=self._abbrechen).pack(side="left", padx=4)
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

        # Punkte -> Prozent und Note, sofort neben den Punkten - und ein Vorschlag fuer das
        # Ergebnis (_ergebnis_vorschlagen). Beim Oeffnen wird nichts vorgeschlagen: erst eine
        # Aenderung der Punkte hier tut das.
        self._ergebnis_auto = {}
        self._vorschlag_bereit = False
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
        # Abbrechen, Esc und das Schliessen-Kreuz fragen nach, wenn etwas geaendert ist.
        self.bind("<Escape>", lambda e: self._abbrechen())
        self.protocol("WM_DELETE_WINDOW", self._abbrechen)
        self._groesse_anpassen(parent)
        self._stand_beim_oeffnen = self._formular_stand()
        self._vorschlag_bereit = True

    def _formular_stand(self) -> tuple:
        """Alles, was im Formular steht - zum Vergleich beim Abbrechen."""
        return tuple((feld, var.get("1.0", "end").strip() if isinstance(var, tk.Text) else var.get().strip())
                     for feld, var in sorted(self.vars.items()))

    def _abbrechen(self):
        schliessen_nach_rueckfrage(
            self, self._formular_stand() != self.__dict__.get("_stand_beim_oeffnen", self._formular_stand()))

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
        """Prozent und Note neben den Punkten zeigen - und das Ergebnis vorschlagen."""
        punkte = self.vars[f"lzk_punkte_{nr}"].get()
        max_punkte = self.vars[f"lzk_max_{nr}"].get()
        a = lzk_auswertung(punkte, max_punkte, self._notenspiegel)
        vorschlag = flammen_vorschlag(a, self._notenspiegel)
        self._ergebnis_vorschlagen(nr, vorschlag)
        if a:
            text = lzk_auswertung_text(a)
            if vorschlag and self.vars[f"lzk_ergebnis_{nr}"].get() != LZK_ERGEBNIS_TEXT[vorschlag]:
                text += f" · Vorschlag: {LZK_ERGEBNIS_TEXT[vorschlag]}"
        else:
            try:
                m = zahl_lesen(max_punkte)
                zahl_lesen(punkte)
                text = "maximal muss mehr als 0 sein" if m == 0 else ""
            except ValueError:
                text = "bitte Zahlen eintragen, z. B. 18,5"
        self._punkte_info[nr].config(text=text)

    def _ergebnis_vorschlagen(self, nr, vorschlag: str):
        """Flammen aus den Punkten (Nutzerwunsch 2026-12-24, flammen_vorschlag): nur ein
        Vorschlag. Er fuellt ein leeres Ergebnis und folgt den Punkten, solange das Ergebnis
        von ihm stammt - eine eigene Wahl und ein schon eingetragenes Ergebnis ueberschreibt
        er nie. Bei Zeilen aus der App steht er nur daneben (ihr Ergebnis kommt aus OSKlar)."""
        if not self.__dict__.get("_vorschlag_bereit") or self.__dict__.get("_app_zeile"):
            return
        var = self.vars[f"lzk_ergebnis_{nr}"]
        jetzt, auto = var.get(), self._ergebnis_auto.get(nr)
        if jetzt != LZK_ERGEBNIS_TEXT[""] and jetzt != auto:
            return
        neu = LZK_ERGEBNIS_TEXT.get(vorschlag, LZK_ERGEBNIS_TEXT[""])
        self._ergebnis_auto[nr] = neu if vorschlag else None
        if neu != jetzt:
            var.set(neu)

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
                try:
                    werte[f"lzk_datum_{nr}"] = parse_datum(werte[f"lzk_datum_{nr}"])
                except ValueError as e:
                    # Welches der bis zu vier Datumsfelder? (Vorher stand nur das Datum da.)
                    raise ValueError(f"LZK-Datum {nr}: {e}")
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
                    raise ValueError(f"{wort}: Datum bitte als TT.MM.JJJJ (ohne Jahr auch TT.MM.).")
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
        fenster_ins_bild(self, parent)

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
        # Warum etwas nicht hinzugefuegt wurde - im Fenster statt als eigene Meldung.
        self.hinweis = ttk.Label(self, text="", foreground="#a00")
        self.hinweis.pack(fill="x", padx=10)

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
        ttk.Button(abschluss, text="Abbrechen", command=self._abbrechen).pack(side="left", padx=6)

        self.bind("<Return>", lambda e: self._hinzufuegen())
        # Esc und das Schliessen-Kreuz wie "Abbrechen" - mit Rueckfrage, wenn etwas geaendert ist.
        self.bind("<Escape>", lambda e: self._abbrechen())
        self.protocol("WM_DELETE_WINDOW", self._abbrechen)
        # So gross wie der Inhalt (eine feste Groesse schnitt unten die Knoepfe ab).
        fenster_ins_bild(self, parent)
        self._stand_beim_oeffnen = self._stand()

    def _stand(self) -> list:
        return [(self.baum.item(i, "text"), str(self.baum.item(i, "values")[0]))
                for i in self.baum.get_children()]

    def _abbrechen(self):
        schliessen_nach_rueckfrage(self, self._stand() != self._stand_beim_oeffnen)

    def _gleicher_name(self, name: str):
        """Zeile mit demselben Namen (Gross-/Kleinschreibung und Leerzeichen egal) oder None."""
        schluessel = " ".join(name.split()).casefold()
        return next((i for i in self.baum.get_children()
                     if " ".join(self.baum.item(i, "text").split()).casefold() == schluessel), None)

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
        # Zweimal derselbe Baustein bekaeme jede neue Person doppelt (seit 2026-12-24 geprueft).
        da = self._gleicher_name(text)
        if da is not None:
            self.baum.selection_set(da)
            self.baum.see(da)
            self.hinweis.config(text=f"„{self.baum.item(da, 'text')}“ steht schon in der Liste (markiert).")
            return
        self.baum.insert("", "end", text=text, values=(self.neu_anzahl.get() or str(LZK_ANZAHL_STANDARD),))
        self.neu_var.set("")
        self.hinweis.config(text="")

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
        # Doppelte aus einer aelteren Liste: vor dem Speichern bereinigen lassen.
        gesehen, doppelt = set(), []
        for iid in self.baum.get_children():
            schluessel = " ".join(self.baum.item(iid, "text").split()).casefold()
            if schluessel in gesehen:
                doppelt.append(self.baum.item(iid, "text"))
            gesehen.add(schluessel)
        if doppelt:
            messagebox.showwarning("Doppelt in der Liste",
                                   "Diese Bausteine stehen mehrfach in der Liste:\n\n"
                                   + "\n".join(f"• {n}" for n in doppelt)
                                   + "\n\nBitte die doppelten entfernen, dann speichern.", parent=self)
            return
        self.result, self.anzahl = [], {}
        for iid in self.baum.get_children():
            name = self.baum.item(iid, "text")
            self.result.append(name)
            n = int(str(self.baum.item(iid, "values")[0]))
            if n != LZK_ANZAHL_STANDARD:
                self.anzahl[name] = n
        self.destroy()


class LerntheckenEinstellungenDialog(tk.Toplevel):
    """Adresse und Admin-Benutzername der Lerntheken-App.

    Bewusst ohne Passwortfeld: das Passwort wird einmal pro Programmstart abgefragt
    und nirgends gespeichert.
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
                  text=("Das Passwort wird nicht gespeichert, sondern einmal pro\n"
                        "Programmstart abgefragt.\n\n"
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
        fenster_ins_bild(self, parent)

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
