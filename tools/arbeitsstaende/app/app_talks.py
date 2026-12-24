"""Hauptfenster, Teil Mathe-Talks: anzeigen, bewerten, abrufen, hochladen, Zusammenfassung."""

import os
from tkinter import filedialog, messagebox
from arbeitsstaende_data import (
    halbjahr_fuer_datum,
    hj_auswahl_alle,
    hj_zusammenfassungen_word,
    WORD_ENDUNG,
    TALK_ROLLEN_TEXT,
    lt_mathe_talks,
    lt_talks_uebernehmen,
    lt_talks_hochladen_liste,
    talk_hochgeladen,
    talk_wartet,
    talks_je_halbjahr,
    talks_zusammenfassung,
    talk_titel,
    talk_zaehlt,
    hj_note_setzen,
)

from app_hilfen import (
    _einzeilig,
    fmt_datum,
    talk_bewertung_text,
)
from dialoge_talks import (
    HjWordDialog,
    HjZusammenfassungDialog,
    TalkDialog,
    TalkHochladenDialog,
)


class TalksMixin:
    """Hauptfenster, Teil Mathe-Talks: anzeigen, bewerten, abrufen, hochladen, Zusammenfassung."""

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

    def hj_word_exportieren(self):
        """Datei -> Halbjahr-Zusammenfassungen als Word (Nutzerwunsch 2026-12-24): alle
        Personen, eine Seite je Person, Text wie im Fenster "Zusammenfassung…". Schreibt nur
        die gewaehlte .docx - an der Arbeitsdatei aendert sich nichts."""
        if not self.az.students:
            messagebox.showinfo("Nichts zu exportieren", "Es sind keine Personen geladen.")
            return
        dlg = HjWordDialog(self, hj_auswahl_alle(self.az.students), halbjahr_fuer_datum(),
                           len(self.az.students))
        self.wait_window(dlg)
        if not dlg.result:
            return
        hj = dlg.result
        pfad = filedialog.asksaveasfilename(
            title="Halbjahr-Zusammenfassungen speichern",
            initialdir=os.path.dirname(self.az.dateipfad) if self.az.dateipfad else None,
            initialfile=f"HJ-Zusammenfassungen_{hj}{WORD_ENDUNG}",
            defaultextension=WORD_ENDUNG, filetypes=[("Word-Dokument", f"*{WORD_ENDUNG}")])
        if not pfad:
            return
        if not pfad.lower().endswith(WORD_ENDUNG):
            pfad += WORD_ENDUNG
        try:
            n = hj_zusammenfassungen_word(pfad, self.az.students, hj)
        except PermissionError:
            messagebox.showerror("Fehler beim Export",
                                 f"{pfad}\n\nließ sich nicht schreiben – ist die Datei gerade in Word "
                                 "geöffnet? Dann dort schließen und noch einmal exportieren.")
            return
        except Exception as e:
            messagebox.showerror("Fehler beim Export", str(e))
            return
        self._melde(f"{n} Halbjahr-Zusammenfassungen ({hj}) als Word gespeichert: {pfad}")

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
            self._bericht_mit_fehlern("Mathe-Talk-Bewertungen hochladen", text, fehler)
        else:
            self._bericht("Mathe-Talk-Bewertungen hochladen", text + "\n\nNoch speichern nicht vergessen.")
