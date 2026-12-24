"""Dialoge für den Abgleich mit der Lerntheken-App: Synchronisieren, LZK zuordnen/senden, Ergebnisse, Kursung, Umbenennen."""

import tkinter as tk
from tkinter import ttk, messagebox
from arbeitsstaende_data import (
    LZK_ERGEBNIS_TEXT,
    lzk_ziel_text,
    lzk_baustein_optionen,
    lzk_platz_optionen,
    lzk_platz_vorschlag,
    lzk_typ_platz,
    LZK_ZIEL_NIE,
    LZK_NUMMERN,
)

from app_hilfen import (
    fenster_ins_bild,
    fmt_datum,
)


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
        fenster_ins_bild(self, parent)

    def _senden(self):
        self.result = True
        self.destroy()


class SyncDialog(tk.Toplevel):
    """Vorschau beim Synchronisieren: was hereinkommt, was hinausgeht, was offen ist.

    `posten` sind dicts {"gruppe", "person", "text", "an", "verlust"}; `hinweise` sind nur
    zum Lesen. `result` ist danach die Menge der gewaehlten Indizes (oder None bei Abbruch).
    Geloescht wird nur Angehaktes (seit 2026-12-09: "🗑 Online gelöscht" und "online löschen").
    Ein Klick auf eine Gruppen-Ueberschrift hakt alle darin an bzw. ab (seit 2026-12-24) -
    Posten mit "verlust" (dabei ginge etwas verloren) nur nach eigener Rueckfrage.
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
        self._gruppen = {}
        for gruppe, titel in self.GRUPPEN:
            zeilen = [(i, p) for i, p in enumerate(posten) if p["gruppe"] == gruppe]
            if not zeilen:
                continue
            self._gruppen[gruppe] = (titel, [i for i, _ in zeilen])
            self.baum.insert("", "end", iid=gruppe, text=self._gruppen_text(gruppe), open=True)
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

        ttk.Label(self, text="Ein Klick auf ☑/☐ wählt an oder ab, ein Klick auf eine Überschrift alle darin. "
                             "Gelöscht wird nur, was angehakt ist – vorausgewählt nur, wenn dabei nichts "
                             "verloren geht.",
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
        fenster_ins_bild(self, parent)

    def _marke(self, i) -> str:
        return "☑ " if i in self.an else "☐ "

    def _gruppen_text(self, gruppe) -> str:
        """Ueberschrift: ☑ wenn alles darin angehakt ist, sonst ☐ - teilweise mit Anzahl."""
        titel, idx = self._gruppen[gruppe]
        an = sum(1 for i in idx if i in self.an)
        anzahl = f"{an} von {len(idx)}" if 0 < an < len(idx) else str(len(idx))
        return f"{'☑ ' if an == len(idx) else '☐ '}{titel} ({anzahl})"

    def _umschalten(self, iid):
        if iid in self.__dict__.get("_gruppen", {}):
            self._gruppe_umschalten(iid)
            return
        if not iid or not str(iid).isdigit():
            return
        i = int(iid)
        self.an.symmetric_difference_update({i})
        self.baum.item(str(i), text=self._marke(i) + self.posten[i]["person"])
        if self.posten[i]["gruppe"] in self.__dict__.get("_gruppen", {}):
            self.baum.item(self.posten[i]["gruppe"], text=self._gruppen_text(self.posten[i]["gruppe"]))

    def _gruppe_umschalten(self, gruppe):
        """Alle einer Gruppe an- bzw. abhaken. Waere bei einem Posten etwas verloren
        (Ergebnis, Bemerkung …), kommt er nur nach Rueckfrage dazu - "Nein" hakt die
        uebrigen an. Abhaken geht immer ohne Frage."""
        _, idx = self._gruppen[gruppe]
        if all(i in self.an for i in idx):
            self.an.difference_update(idx)
        else:
            neu = [i for i in idx if i not in self.an]
            mit_verlust = [i for i in neu if self.posten[i].get("verlust")]
            if mit_verlust and not messagebox.askyesno(
                    "Auch mit Verlust anhaken?",
                    f"Bei {len(mit_verlust)} davon geht dabei etwas verloren (steht jeweils in der "
                    "Zeile, z. B. ein Ergebnis oder eine Bemerkung).\n\nAuch diese anhaken?\n"
                    "„Nein“ hakt nur die übrigen an.", parent=self, icon="warning", default="no"):
                neu = [i for i in neu if i not in mit_verlust]
            self.an.update(neu)
        for i in idx:
            self.baum.item(str(i), text=self._marke(i) + self.posten[i]["person"])
        self.baum.item(gruppe, text=self._gruppen_text(gruppe))

    def _klick(self, event):
        # Nur ein Klick in die erste Spalte (☑/☐ + Person bzw. Ueberschrift) schaltet um -
        # das Dreieck einer Ueberschrift klappt weiter nur auf und zu.
        if self.baum.identify_column(event.x) != "#0":
            return None
        zeile = self.baum.identify_row(event.y)
        if zeile in self._gruppen and "indicator" in str(self.baum.identify_element(event.x, event.y)):
            return None
        self._umschalten(zeile)
        return "break" if zeile in self._gruppen else None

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
        fenster_ins_bild(self, parent)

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
        fenster_ins_bild(self, parent)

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
        fenster_ins_bild(self, parent)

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
                  text="Die gewählte Richtung überschreibt die andere Seite. Ein leeres Feld\n"
                       "löscht dabei nie eine eingetragene Kursung.",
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
        fenster_ins_bild(self, parent)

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
        fenster_ins_bild(self, parent)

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
