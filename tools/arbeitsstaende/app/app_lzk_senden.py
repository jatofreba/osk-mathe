"""Hauptfenster, Teil LZK senden: Änderungen sammeln, übertragen, automatisch senden, freie LZK."""

from tkinter import messagebox
from datetime import date, datetime
from arbeitsstaende_data import (
    lt_lzk_aenderungen,
    lzk_ergebnis_zum_server,
    lt_freie_lzk_senden,
    lzk_verknuepfung,
    lzk_app_gesendet,
    FREIE_LZK_FACH,
)

from dialoge_abgleich import (
    LzkSendenDialog,
)


class LzkSendenMixin:
    """Hauptfenster, Teil LZK senden: Änderungen sammeln, übertragen, automatisch senden, freie LZK."""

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
                # NUR das Datum (seit 2026-12-24): mit status/pokale aus dem gemerkten Stand
                # setzte das automatische Senden eine inzwischen online eingetragene
                # Bewertung zurueck. Der Server laesst nicht Mitgeschicktes stehen.
                client.lzk_setzen(a["user_id"], a["lerntheke"], a["typ"], a["neu"])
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
        geht beim naechsten Versuch mit.

        Rueckgabe (fuer das Beenden, 2026-12-24): False = etwas ging nicht hinaus (keine
        Verbindung, Fehler), True = alles gesendet oder nichts zu senden, None = gar nicht
        versucht (offline, ausgeschaltet) bzw. das Senden selbst abgelehnt."""
        self._lzk_auto_job = None
        if self._ist_offline() or not self.lzk_auto_var.get() or not self.az.students:
            return
        angemeldet = self._lt_anmelden(still=self._lt_login_abgelehnt)
        if not angemeldet:
            self.status_leiste.config(
                text="LZK-Termine noch nicht gesendet -- ohne Verbindung wird "
                     "lokal weitergearbeitet (Menü „Lerntheken-App“).")
            return False
        client, klasse = angemeldet
        try:
            konten, titel = self._lt_serverstand(client)
        except Exception as e:
            self.status_leiste.config(text=f"⚠ LZK-Abgleich nicht möglich: {e}")
            return False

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
                return False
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
            return True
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
        return not fehler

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
        # Erfolg ins Berichtsfenster wie ueberall (vorher eine Meldung, die man wegklicken
        # musste und die lange Listen nicht fasste), Fehler zusaetzlich als Meldung.
        if fehler:
            self._bericht_mit_fehlern("LZK-Termine senden", text, fehler)
        else:
            self._bericht("LZK-Termine senden", text)
        self.status_leiste.config(
            text=f"LZK-Termine gesendet: {gesendet} von {len(schreiben)}")
