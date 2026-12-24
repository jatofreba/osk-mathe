"""Hauptfenster, Teil Bausteine: hinzufügen, bearbeiten, entfernen, Status, Vorlage, Notenspiegel."""

import tkinter as tk
from tkinter import messagebox
from arbeitsstaende_data import (
    lzk_verknuepft_anzahl,
    lzk_geloescht_merken,
    bearbeitung_text,
    status_wechseln,
    noten_neu_berechnen,
    lzk_abschluss_faellig,
    lzk_abschluss_status,
    STATUS_OPTIONEN,
)

from app_hilfen import (
    fmt_datum,
    MEHRFACH_TASTE,
)
from dialoge_baustein import (
    BausteinDialog,
    NotenspiegelDialog,
    VorlageDialog,
)


class BausteineMixin:
    """Hauptfenster, Teil Bausteine: hinzufügen, bearbeiten, entfernen, Status, Vorlage, Notenspiegel."""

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
        self._baustein_markieren(len(self.aktueller_schueler.bausteine) - 1)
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
        self._baustein_markieren(idx)
        self._liste_aktualisieren()
        self._lzk_auto_anstossen()

    def _baustein_markieren(self, idx: int):
        """Nach dem Bearbeiten/Hinzufuegen bleibt der Baustein markiert (vorher war die
        Markierung nach dem Neuzeichnen weg, und man musste ihn wieder suchen)."""
        iid = str(idx)
        try:
            if self.tabelle.exists(iid):
                self.tabelle.selection_set(iid)
                self.tabelle.focus(iid)
                self.tabelle.see(iid)
        except Exception:
            pass

    def baustein_entfernen(self):
        """Die markierten Bausteine entfernen - alle markierten (bis 2026-12-24 nur der erste,
        die uebrigen blieben ohne ein Wort stehen), nach EINER Rueckfrage, die sie nennt."""
        s = self.aktueller_schueler
        if not s:
            return
        weg = self._markierte_bausteine()
        if not weg:
            return
        if len(weg) == 1:
            frage = f"Baustein „{weg[0].name}“ entfernen?"
        else:
            frage = f"{len(weg)} Bausteine entfernen?\n\n" + "\n".join(f"• {b.name}" for b in weg)
        n = sum(lzk_verknuepft_anzahl(b) for b in weg)
        if n:
            # Seit 2026-12-09: beim Synchronisieren laesst sich die LZK online mitloeschen.
            wessen = "Seine" if len(weg) == 1 else "Ihre"
            frage += ("\n\n" + (f"{wessen} LZK ist" if n == 1 else f"{n} {wessen.lower()} LZK sind")
                      + " mit OSKlar verknüpft. Beim nächsten „⟳ Synchronisieren“ kannst du "
                      "sie dort mitlöschen (mit Haken).")
        if not messagebox.askyesno("Wirklich entfernen?", frage):
            return
        # Fuer Rueckgaengig (2026-12-24): wo sie standen, und welche LZK dabei zum Loeschen
        # online vorgemerkt wurden - nur diese Vormerkungen nimmt das Zurueckholen wieder heraus.
        positionen = [(i, b) for i, b in enumerate(s.bausteine) if any(b is x for x in weg)]
        vorher = {g.get("id") for g in s.lzk_geloescht}
        for b in weg:
            lzk_geloescht_merken(s, b)
        vorgemerkt = {g.get("id") for g in s.lzk_geloescht} - vorher
        s.bausteine[:] = [b for b in s.bausteine if not any(b is x for x in weg)]
        self._markiere_ungespeichert()
        self._detail_anzeigen()
        # Der entfernte Baustein kann die naechste Frist gewesen sein.
        self._liste_aktualisieren()

        def zurueck():
            if not any(st is s for st in self.az.students):
                return "die Person steht nicht mehr in der Liste"
            for i, b in positionen:                       # aufsteigend - wie vorher
                if not any(x is b for x in s.bausteine):
                    s.bausteine.insert(min(i, len(s.bausteine)), b)
            s.lzk_geloescht[:] = [g for g in s.lzk_geloescht if g.get("id") not in vorgemerkt]
            self._liste_aktualisieren()
            self._person_zeigen(s)
            for i, b in positionen:
                self.tabelle.selection_add(str(next(j for j, x in enumerate(s.bausteine) if x is b)))
            return ""
        was = f"„{weg[0].name}“ entfernen" if len(weg) == 1 else f"{len(weg)} Bausteine entfernen"
        self._rueckgaengig_merken(f"{was} ({s.voller_name})", zurueck)
        self._melde(("Baustein" if len(weg) == 1 else f"{len(weg)} Bausteine")
                    + f" entfernt – {MEHRFACH_TASTE}+Z holt " + ("ihn" if len(weg) == 1 else "sie") + " zurück.")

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
