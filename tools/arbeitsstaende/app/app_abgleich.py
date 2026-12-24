"""Hauptfenster, Teil Aliasse und Abgleiche: Aliasse ergänzen/exportieren/umbenennen, freie LZK, LZK-Ergebnisse, Kursungen."""

from tkinter import filedialog, messagebox, simpledialog
from arbeitsstaende_data import (
    alias_vorschlag,
    lt_lzk_ergebnis_unterschiede,
    lzk_ergebnis_zum_server,
    lt_freie_lzk_abgleich,
    LZK_ERGEBNIS_TEXT,
    lzk_import_status,
    lzk_abschluss_status,
)

from app_hilfen import (
    fmt_datum,
)
from dialoge_abgleich import (
    AliasUmbenennenDialog,
    FreieLzkDialog,
    KursungAbgleichDialog,
    LzkErgebnisAbgleichDialog,
)


class AbgleichMixin:
    """Hauptfenster, Teil Aliasse und Abgleiche: Aliasse ergänzen/exportieren/umbenennen, freie LZK, LZK-Ergebnisse, Kursungen."""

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
            self._bericht_mit_fehlern(titel_fenster, text, fehler)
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
            self._bericht_mit_fehlern(titel_fenster, text, fehler)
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
            # Ein online leeres Feld loescht hier nichts (wie umgekehrt): bis 2026-12-24 war
            # danach jede hier gepflegte Kursung weg, zu der online noch nichts stand.
            uebernommen, leer = [], []
            for s, _konto, hier, dort in unterschiede:
                if dort not in ("E", "G"):
                    leer.append(f"{s.voller_name}: online nichts eingetragen (hier bleibt {hier or '–'})")
                    continue
                s.kursung = dort
                uebernommen.append(f"{s.voller_name}: {hier or '–'} → {dort}")
            if uebernommen:
                self._markiere_ungespeichert()
                self._liste_aktualisieren()
                if self.aktueller_schueler:
                    self.f_kursung.set(self.aktueller_schueler.kursung or "")
            text = f"{len(uebernommen)} Kursung(en) aus der Lerntheken-App übernommen."
            if uebernommen:
                text += "\n\n" + "\n".join(uebernommen) + "\n\nNoch speichern nicht vergessen."
            if leer:
                text += "\n\nÜbersprungen:\n" + "\n".join(leer)
            self._bericht("Kursungen abgleichen", text)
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
            self._bericht_mit_fehlern("Kursungen abgleichen", text, fehler)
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
        # Fehler bleiben modal: da muss man hinschauen. Der ganze Bericht steht im
        # Berichtsfenster, damit die Liste der Umbenennungen nachlesbar bleibt.
        if fehler:
            self._bericht_mit_fehlern("Aliasse umbenennen", text, fehler)
        else:
            self._bericht("Aliasse umbenennen", text)
