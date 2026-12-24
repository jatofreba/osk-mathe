"""Dialoge für Mathe-Talks und die Halbjahr-Zusammenfassung."""

import tkinter as tk
from tkinter import ttk
from arbeitsstaende_data import (
    Student,
    halbjahr_fuer_datum,
    MatheTalk,
    TALK_ROLLEN_TEXT,
    TALK_STATUS_WERTE,
    TALK_STATUS_TEXT,
    TALK_EMOJIS,
    talk_ergebnis,
    talk_titel,
    talk_zaehlt,
    hj_zusammenfassung,
    hj_zusammenfassung_text,
    hj_auswahl,
    hj_note_von,
)
from tkinter import messagebox

from app_hilfen import (
    fenster_ins_bild,
    fmt_datum,
    schliessen_nach_rueckfrage,
    talk_bewertung_text,
)
from dialoge_baustein import (
    BausteinDialog,
)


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
        ttk.Button(btns, text="Abbrechen", command=self._abbrechen).pack(side="left", padx=4)
        self.bind("<Return>", lambda e: self._uebernehmen())
        # Abbrechen, Esc und das Schliessen-Kreuz fragen nach, wenn etwas geaendert ist.
        self.bind("<Escape>", lambda e: self._abbrechen())
        self.protocol("WM_DELETE_WINDOW", self._abbrechen)
        fenster_ins_bild(self, parent)
        self._stand_beim_oeffnen = self._formular_stand()

    def _formular_stand(self) -> tuple:
        """Alles, was im Formular steht - zum Vergleich beim Abbrechen."""
        return (self.v_thema.get().strip(), self.v_status.get(), self.v_flammen.get(),
                self.v_emoji.get(), self.t_bem.get("1.0", "end").rstrip("\n"))

    def _abbrechen(self):
        schliessen_nach_rueckfrage(
            self, self._formular_stand() != self.__dict__.get("_stand_beim_oeffnen", self._formular_stand()))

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
        fenster_ins_bild(self, parent)

    def _ok(self):
        self.result = True
        self.destroy()


class HjWordDialog(tk.Toplevel):
    """Datei -> Halbjahr-Zusammenfassungen als Word: welches Halbjahr? `result` = das
    Halbjahr (None = abgebrochen). Exportiert werden alle Personen."""

    def __init__(self, parent, halbjahre: list, vorgabe: str, anzahl: int):
        super().__init__(parent)
        self.title("Halbjahr-Zusammenfassungen als Word")
        self.result = None
        self.transient(parent)
        self.grab_set()
        rahmen = ttk.Frame(self, padding=12)
        rahmen.pack(fill="both", expand=True)
        ttk.Label(rahmen, text=f"Alle {anzahl} Personen in eine Word-Datei, eine Seite je Person – "
                               "mit demselben Text wie unter „Zusammenfassung…“.",
                  wraplength=380, justify="left").pack(anchor="w")
        zeile = ttk.Frame(rahmen)
        zeile.pack(anchor="w", pady=(10, 0))
        ttk.Label(zeile, text="Halbjahr").pack(side="left")
        self.v_hj = tk.StringVar(value=vorgabe if vorgabe in halbjahre else (halbjahre[0] if halbjahre else ""))
        ttk.Combobox(zeile, textvariable=self.v_hj, values=halbjahre, state="readonly",
                     width=10).pack(side="left", padx=6)
        btns = ttk.Frame(rahmen)
        btns.pack(pady=(14, 0))
        ttk.Button(btns, text="Speichern unter…", command=self._ok).pack(side="left", padx=4)
        ttk.Button(btns, text="Abbrechen", command=self.destroy).pack(side="left", padx=4)
        self.bind("<Return>", lambda e: self._ok())
        self.bind("<Escape>", lambda e: self.destroy())
        fenster_ins_bild(self, parent)

    def _ok(self):
        if not self.v_hj.get().strip():
            messagebox.showwarning("Halbjahr fehlt", "Bitte ein Halbjahr wählen.", parent=self)
            return
        self.result = self.v_hj.get().strip()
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
        fenster_ins_bild(self, parent)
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
