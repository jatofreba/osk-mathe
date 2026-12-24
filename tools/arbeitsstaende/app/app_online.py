"""Hauptfenster, Teil Lerntheken-App: Einstellungen, Anmelden, offline, Ergebnisse abrufen, Synchronisieren."""

import json
import os
from tkinter import messagebox, simpledialog
from datetime import datetime
from arbeitsstaende_data import (
    lt_zeilen_aktualisieren,
    lt_freie_lzk_abgleich,
    lt_freie_lzk_uebernehmen,
    lzk_platz_leeren,
    talk_verlust,
    lzk_geloescht_bereinigen,
    lzk_nach_online_loeschen,
    LZK_ERGEBNIS_TEXT,
    MatheTalk,
    TALK_ROLLEN_TEXT,
    lt_talks_hochladen_liste,
    talk_hochgeladen,
    talk_titel,
    verknuepfte_lzk_ids,
    lzk_zuordnungen,
    LzkFragen,
    lzk_falsches_halbjahr,
    lzk_umziehen,
    LZK_ZIEL_NIE,
    text_sicher_schreiben,
)
# Zugriff auf die Lerntheken-App: Anmeldung und Auswertung sind reines Lesen;
# geschrieben werden LZK (Termine, Ergebnisse), Kursung und Kontonamen -- und
# jeweils nur, was hier geaendert wurde (siehe app_lzk_senden).
# Liegt bewusst im selben Ordner, damit die Anwendung ohne Installation läuft.
import osk_sync

from app_hilfen import (
    einstellungen_pfad,
    fmt_datum,
    talk_bewertung_text,
)
from dialoge_baustein import (
    LerntheckenEinstellungenDialog,
)
from dialoge_abgleich import (
    LzkZieleDialog,
    LzkZuordnenDialog,
    SyncDialog,
)


class OnlineMixin:
    """Hauptfenster, Teil Lerntheken-App: Einstellungen, Anmelden, offline, Ergebnisse abrufen, Synchronisieren."""

    # ------------------------------------------------------------------
    # Lerntheken-App: Einstellungen, Ergebnisse abrufen, LZK-Termine zurueckschreiben
    # ------------------------------------------------------------------
    def _lt_einstellungen_laden(self) -> dict:
        """Server-Adresse und Admin-Benutzername liegen neben der Anwendung.

        Das PASSWORT wird bewusst nicht gespeichert -- es wird einmal pro
        Programmstart abgefragt (und neu, wenn die Anmeldung abgelaufen ist). Sonst laege ein Admin-Zugang im Klartext auf der Platte.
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
        # Sicher ersetzen: eine halb geschriebene Datei verloere Serveradresse und Arbeitsdatei.
        text_sicher_schreiben(pfad, json.dumps(bestand, indent=2, ensure_ascii=False))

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
        if self._lt_client is not None and getattr(self._lt_client, "abgelaufen", False):
            # Der Server kennt die Sitzung nicht mehr (z.B. nach Tagen offen): neu anmelden,
            # statt bis zum Neustart jeden Schritt mit "401" scheitern zu lassen.
            self._lt_client = None
            self._lt_konten = None
            self._lt_login_abgelehnt = False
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

        # Ab hier schreibt der Abruf: er legt womoeglich eine App-Zeile neu an, die gerade
        # entfernt wurde - ein spaeteres Rueckgaengig stellte sie dann doppelt hin.
        self._rueckgaengig_leeren()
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
        # Neue FB-Besuche aendern den Farbindikator (🟢/🟡/🔴), Termine der Lerntheken-Zeilen,
        # uebernommene LZK und der naechste eigene Talk die Frist - deshalb immer neu (vorher
        # nur bei Besuchen bzw. freien LZK; ein neuer Talk-Termin blieb in der Liste unsichtbar).
        self._liste_aktualisieren()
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
                               "an": not verlust, "verlust": bool(verlust),
                               "text": f"{u['titel']} (LZK {u['nummer']}) am {fmt_datum(u['datum'])}: online gelöscht"
                                       + (f" – hier steht noch: {', '.join(verlust)} (geht mit verloren)"
                                          if verlust else "")})
            elif u.get("loeschen") == "online":
                erg = u.get("online_erg") or ""
                wo = "Baustein hier entfernt" if u.get("geloescht") is not None else "hier gelöscht"
                posten.append({"gruppe": "raus", "art": "lzk_loeschen", "u": u, "person": u["person"],
                               "an": not erg, "verlust": bool(erg),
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
                               "an": not verlust, "verlust": bool(verlust),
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
            self._bericht_mit_fehlern(titel_fenster, text, fehler)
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
