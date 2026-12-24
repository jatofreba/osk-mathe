# -*- coding: utf-8 -*-
"""
Holt die Ergebnisse aus der OSK-Matheherz-App und schreibt sie in die
Arbeitsstände-Excel-Datei.

Ausgelesen wird je Schüler:in, Halbjahr und Fach:
  - Talks gehalten / zugehört
  - Fachbuero-Teilnahmen (FaBü)
  - Flammen aus Talks
  - abgeschlossene Lerntheken-Stationen (fachunabhängig, aktuell nur Mathe)
  - bestandene LZK samt Flammen

Der Zugriff läuft über einen ganz normalen Admin-Login der App (HTTPS), nicht
über die Datenbank. Ein Admin-Konto sieht immer genau SEIN Tandem -- für
mehrere Tandems entsprechend mehrere Konten in der Konfiguration angeben.

Umgekehrt laesst sich aus der Excel-Liste die Kontenliste fuer den Bulk-Import
erzeugen (--bulk-liste). Angelegt werden die Konten in der Weboberflaeche.

Geschrieben wird auf dem Server nur, was in der Oberflaeche geaendert wurde: LZK
(Termine, Ergebnisse, Loeschen mit Haken), Talk-Bewertungen, Kursungen und
Kontonamen - siehe app_lzk_senden und app_online. Abrufen ist reines Lesen.

Aufruf:
    python3 osk_sync.py                      # nutzt osk_sync_config.json
    python3 osk_sync.py --config andere.json
    python3 osk_sync.py --dry-run            # nichts schreiben, nur berichten
    python3 osk_sync.py --bulk-liste         # Konten-Liste zum Einfuegen erzeugen

Abhängigkeiten: openpyxl (wie die Arbeitsstände-App selbst). Der Rest ist
Python-Standardbibliothek.
"""
from __future__ import annotations

import argparse
import getpass
import json
import os
import sys
import unicodedata
from datetime import date, datetime
from http.cookiejar import CookieJar
from typing import Dict, List, Optional, Tuple
from urllib import request, parse, error

from openpyxl import load_workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter

# Diese Liste ist eine reine MATHE-Liste, deshalb werden nur Mathe-Ergebnisse
# uebernommen. Auf None setzen, um alle Faecher zu holen.
NUR_FACH = "mathe"

# Blattnamen, die dieses Skript anlegt und verwaltet.
BLATT_DATEN = "App-Daten"
BLATT_ZUORDNUNG = "App-Zuordnung"

STANDARD_CONFIG = "osk_sync_config.json"


# ══ Namens-Zuordnung ══════════════════════════════════════════════════════════

def _ohne_umlaute(text: str) -> str:
    """ä->ae, ö->oe, ü->ue, ß->ss, sonstige Akzente entfernen.

    Nötig, weil die Accountnamen in der App aus ASCII bestehen: aus
    "Jürgen Müller" wird sonst "jü.mü" statt des erwarteten "ju.mu".
    """
    ersetzungen = {"ä": "ae", "ö": "oe", "ü": "ue", "ß": "ss",
                   "Ä": "Ae", "Ö": "Oe", "Ü": "Ue"}
    for alt, neu in ersetzungen.items():
        text = text.replace(alt, neu)
    # Verbleibende Akzente (é, à, ...) auf den Grundbuchstaben zurückführen
    zerlegt = unicodedata.normalize("NFKD", text)
    return "".join(z for z in zerlegt if not unicodedata.combining(z))


def accountname(vorname: str, nachname: str, laenge: int = 2) -> str:
    """Leitet den App-Accountnamen ab: erste 2 Buchstaben des Vornamens,
    Punkt, erste 2 Buchstaben des Nachnamens -- z.B. "Anton Berger" -> "an.be".

    Kürzere Namen werden nicht aufgefüllt ("Bo Li" -> "bo.li", "Al Y" -> "al.y").
    """
    v = _ohne_umlaute(vorname).strip().lower()
    n = _ohne_umlaute(nachname).strip().lower()
    v = "".join(c for c in v if c.isalnum())
    n = "".join(c for c in n if c.isalnum())
    if not v or not n:
        return ""
    return f"{v[:laenge]}.{n[:laenge]}"


# ══ Zugriff auf die App ═══════════════════════════════════════════════════════

class VerbindungsFehler(ValueError):
    """Der Server war nicht (richtig) erreichbar - mit einem Text, den man versteht.

    Bewusst ein ValueError: die Oberflaeche faengt die Fehler der Schreibwege so ab
    und nennt dann diesen Text statt "HTTP Error 503" oder "Expecting value"."""


class AnmeldungAbgelaufen(VerbindungsFehler):
    """Der Server kennt die Sitzung nicht mehr (HTTP 401). Die Oberflaeche verwirft dann
    die Anmeldung; beim naechsten Versuch wird das Passwort neu abgefragt."""


def verbindungs_text(e) -> Optional[str]:
    """Lesbarer Text fuer einen Verbindungsfehler - None, wenn es keiner ist."""
    if isinstance(e, error.HTTPError):
        if e.code in (502, 503, 504):
            return (f"Der Server ist gerade nicht erreichbar (HTTP {e.code}). Von außerhalb des "
                    "Schulnetzes ist OSKlar gesperrt – im Schul-WLAN bzw. über das VPN noch "
                    "einmal versuchen.")
        return None
    if isinstance(e, error.URLError):
        return (f"Keine Verbindung zum Server ({e.reason}). Ist das Gerät online? Von außerhalb "
                "des Schulnetzes ist OSKlar gesperrt – im Schul-WLAN bzw. über das VPN noch "
                "einmal versuchen.")
    if isinstance(e, (TimeoutError, OSError)):
        return f"Der Server antwortet nicht ({e}). Bitte gleich noch einmal versuchen."
    return None


class AppClient:
    """Minimaler HTTP-Client mit Session-Cookie (die App nutzt Session-Auth)."""

    def __init__(self, base_url: str):
        self.base = base_url.rstrip("/")
        self.opener = request.build_opener(
            request.HTTPCookieProcessor(CookieJar())
        )
        # True, sobald der Server die Sitzung nicht mehr kennt (401 nach dem Login).
        self.abgelaufen = False
        self._beim_anmelden = False

    def _oeffnen(self, req, timeout: int) -> bytes:
        """Eine Anfrage schicken. Verbindungsfehler kommen als VerbindungsFehler mit
        lesbarem Text, eine abgelaufene Sitzung als AnmeldungAbgelaufen; jeder andere
        HTTP-Fehler bleibt ein HTTPError (die Aufrufer lesen daraus den Grund)."""
        try:
            with self.opener.open(req, timeout=timeout) as antwort:
                return antwort.read()
        except error.HTTPError as e:
            if e.code == 401 and not self._beim_anmelden:
                self.abgelaufen = True
                raise AnmeldungAbgelaufen(
                    "Die Anmeldung bei OSKlar ist abgelaufen. Bitte den Schritt noch einmal "
                    "starten – das Passwort wird dann neu abgefragt.") from e
            text = verbindungs_text(e)
            if text:
                raise VerbindungsFehler(text) from e
            raise
        except (error.URLError, OSError) as e:
            raise VerbindungsFehler(verbindungs_text(e) or str(e)) from e

    @staticmethod
    def _json(roh: bytes, leer=None):
        text = roh.decode("utf-8")
        if not text.strip() and leer is not None:
            return leer
        try:
            return json.loads(text)
        except ValueError:
            # Statt JSON kam eine Seite (z.B. "Wartungsarbeiten" von außerhalb des Schulnetzes).
            raise VerbindungsFehler(
                "Der Server hat keine Daten geliefert, sondern eine Webseite – womöglich ist "
                "OSKlar von hier aus gesperrt (außerhalb des Schulnetzes). Im Schul-WLAN bzw. "
                "über das VPN noch einmal versuchen.")

    def _post(self, pfad: str, daten: dict) -> dict:
        body = json.dumps(daten).encode("utf-8")
        req = request.Request(self.base + pfad, data=body, method="POST",
                              headers={"Content-Type": "application/json"})
        return self._json(self._oeffnen(req, 30))

    def _patch(self, pfad: str, daten: dict) -> dict:
        body = json.dumps(daten).encode("utf-8")
        req = request.Request(self.base + pfad, data=body, method="PATCH",
                              headers={"Content-Type": "application/json"})
        return self._json(self._oeffnen(req, 30))

    def _delete(self, pfad: str) -> dict:
        req = request.Request(self.base + pfad, method="DELETE")
        return self._json(self._oeffnen(req, 30), leer={})

    def _get(self, pfad: str) -> dict:
        req = request.Request(self.base + pfad, method="GET")
        return self._json(self._oeffnen(req, 60))

    def login(self, benutzer: str, passwort: str) -> dict:
        self._beim_anmelden = True
        try:
            me = self._post("/api/login", {"username": benutzer, "password": passwort})
        except error.HTTPError as e:
            if e.code == 401:
                raise SystemExit(f"Login fehlgeschlagen für '{benutzer}': "
                                 f"Benutzername oder Passwort falsch.")
            raise
        finally:
            self._beim_anmelden = False
        self.abgelaufen = False
        if me.get("role") != "admin":
            raise SystemExit(f"'{benutzer}' ist kein Admin-Konto -- "
                             f"die Auswertung braucht Admin-Rechte.")
        return me

    def halbjahr_uebersicht(self) -> dict:
        return self._get("/api/admin/halbjahr-uebersicht")

    def studierende(self) -> List[dict]:
        """Aktueller Stand je Schueler:in: aktiv-Kennzeichen, kompletter
        Fortschritt (welche Stationen erledigt sind) und alle LZK-Eintraege.

        Wichtig gegenueber der Halbjahr-Uebersicht: die zaehlt Stationen ueber
        station_events, und die werden erst SEIT Einfuehrung des Loggings
        geschrieben -- fuer laenger bestehende Konten ist das leer. Der hier
        gelieferte Fortschritt ist dagegen der tatsaechliche Gesamtstand.
        """
        return self._get("/api/admin/students")

    def lzk_setzen(self, user_id, lerntheke: str, typ: str, datum,
                   status: Optional[str] = None, pokale: Optional[int] = None) -> dict:
        """Traegt einen LZK-Termin einer Lerntheke ein (Upsert je Person, Lerntheke und Typ).

        Der Server aendert seit 2026-09-24 NUR die mitgeschickten Felder. Fuer einen Termin
        also nur das Datum schicken (status/pokale weglassen): bis 2026-12-24 gingen hier
        immer die gemerkten Werte mit - war der gemerkte Stand aelter als eine Bewertung
        online, setzte das automatische Senden sie zurueck. Status und Flammen nur
        mitgeben, wenn sie ausdruecklich geaendert werden sollen (LZK-Ergebnisse abgleichen).
        """
        if not user_id or not lerntheke or not typ:
            raise ValueError("user_id, lerntheke und typ sind Pflicht.")
        if isinstance(datum, (date, datetime)):
            datum = datum.strftime("%Y-%m-%d")
        daten = {"userId": user_id, "lerntheke": lerntheke, "typ": typ, "datum": datum}
        if status is not None:
            daten["status"] = status or "ausstehend"
        if pokale is not None:
            daten["pokale"] = int(pokale or 0)
        return self._post("/api/admin/lzk", daten)

    def lzk_aendern(self, lzk_id, datum=None, status=None, pokale=None) -> dict:
        """Aendert eine LZK ueber ihre ID - NUR die uebergebenen Felder.

        Der Weg fuer FREIE LZK (ohne Lerntheke); Lerntheken-LZK laufen weiter ueber
        lzk_setzen. Der Server aendert bei diesem Aufruf nichts, was nicht
        mitgeschickt wird - ein fehlendes Datum loescht also kein Datum.
        """
        felder = {}
        if datum is not None:
            felder["datum"] = datum.strftime("%Y-%m-%d") if isinstance(datum, (date, datetime)) else str(datum)
        if status is not None:
            felder["status"] = status
        if pokale is not None:
            felder["pokale"] = int(pokale)
        if not lzk_id or not felder:
            raise ValueError("lzk_id und mindestens ein Feld sind Pflicht.")
        try:
            return self._patch(f"/api/admin/lzk/{int(lzk_id)}", felder)
        except error.HTTPError as e:
            try:
                grund = json.loads(e.read().decode("utf-8")).get("error", "")
            except Exception:
                grund = ""
            raise ValueError(grund or f"LZK ändern fehlgeschlagen (HTTP {e.code}).")

    def lzk_loeschen(self, lzk_id) -> bool:
        """Loescht eine LZK online - nicht rueckholbar. Nur fuer das, was beim Synchronisieren
        angehakt wurde (Nutzerwunsch 2026-12-09). True = geloescht, False = war schon weg."""
        try:
            self._delete(f"/api/admin/lzk/{int(lzk_id)}")
            return True
        except error.HTTPError as e:
            if e.code == 404:
                return False
            raise ValueError(self._fehlertext(e, "LZK löschen fehlgeschlagen"))

    def fach_id(self, key: str) -> int:
        """ID eines Fachs (z.B. "mathe") -- eine neue freie LZK braucht sie."""
        for fach in self._get("/api/subjects") or []:
            if fach.get("key") == key:
                return int(fach["id"])
        raise ValueError(f"Das Fach '{key}' gibt es auf dem Server nicht.")

    def lzk_anlegen(self, user_id, datum, thema: str, typ: str, fach_id) -> int:
        """Legt EINE freie LZK an (ohne Lerntheke) und gibt ihre ID zurueck.

        Wie "LZK eintragen" im OSKlar-Kalender: fester Termin (keine Anfrage), von
        der Lernbegleitung, noch nicht bewertet. `typ` ist "Basis" oder "Aufbau".
        """
        thema = (thema or "").strip()
        if isinstance(datum, (date, datetime)):
            datum = datum.strftime("%Y-%m-%d")
        if not user_id or not fach_id or not thema or not datum:
            raise ValueError("Person, Fach, Thema und Datum sind Pflicht.")
        try:
            antwort = self._post("/api/admin/lzk/eintrag", {
                "userIds": [int(user_id)],
                "subjectId": int(fach_id),
                "datum": datum,
                "thema": thema,
                "typ": typ,
            })
        except error.HTTPError as e:
            try:
                grund = json.loads(e.read().decode("utf-8")).get("error", "")
            except Exception:
                grund = ""
            raise ValueError(grund or f"LZK anlegen fehlgeschlagen (HTTP {e.code}).")
        lzk_id = (antwort or {}).get("id")
        if not lzk_id:
            raise ValueError("Der Server hat keine ID der neuen LZK zurückgegeben.")
        return int(lzk_id)

    def kurs_setzen(self, user_id, kurs: str) -> None:
        """Setzt die MATHE-Kursung (E/G) eines Kontos auf dem Server.

        Ohne subjectId nimmt der Endpunkt Mathe -- und nur darum geht es hier: das
        Tool pflegt Mathe (NUR_FACH), und Student.kursung ist entsprechend EIN Wert.
        Englisch und Deutsch haben online ihre eigene Kursung, die bleibt unberuehrt.
        """
        if kurs not in ("E", "G"):
            raise ValueError(f"Kursung '{kurs}' ist weder E noch G.")
        try:
            self._post("/api/admin/set-kurs", {"userId": user_id, "kurs": kurs})
        except error.HTTPError as e:
            try:
                grund = json.loads(e.read().decode("utf-8")).get("error", "")
            except Exception:
                grund = ""
            raise ValueError(grund or f"Kursung setzen fehlgeschlagen (HTTP {e.code}).")

    def _fehlertext(self, e, standard: str) -> str:
        try:
            grund = json.loads(e.read().decode("utf-8")).get("error", "")
        except Exception:
            grund = ""
        return grund or f"{standard} (HTTP {e.code})."

    def mathe_talks(self) -> List[dict]:
        """Alle Mathe-Talk-Termine des Tandems mit Buchung, Vortragenden und
        Zuhoerenden (dieselbe Liste wie in der Talk-Verwaltung der App).

        Ausgefallene Termine (Lernbegleitung krank, seit 2026-11-19) fehlen: sie zaehlen
        in der App nirgends - das Tool behandelt sie deshalb wie online geloeschte.

        Ein anderes Format statt "Talk" (bezeichnung, seit 2026-12-03) kommt mit, auch wenn
        es nicht zaehlt (zaehlt false): das Tool fuehrt es in der HJ-Zusammenfassung getrennt
        auf (Nutzerwunsch 2026-12-03, siehe lt_mathe_talks)."""
        return [t for t in (self._get("/api/admin/talking-slots?typ=talk&subject=mathe") or [])
                if not t.get("ausfall")]

    def talk_bewerten(self, rolle: str, online_id, status: str, flammen: int, emoji: str) -> None:
        """Bewertung eines Talks setzen. Das Emoji schreibt der Endpunkt nur, wenn es
        mitkommt (seit 2026-10-14) -- deshalb geht es hier immer mit: None loescht es.
        Flammen mit "ausstehend" macht der Server zu "erledigt" (wie talk_ergebnis).

        rolle "gehalten": die Buchung selbst; sonst die Einladung (Mit-Vortrag
        oder Zuhoeren).
        """
        daten = {"status": status, "pokale": int(flammen or 0), "qualityEmoji": emoji or None}
        pfad = (f"/api/admin/talking-sessions/{online_id}/confirm-presented" if rolle == "gehalten"
                else f"/api/admin/talking-invitations/{online_id}/confirm-attended")
        try:
            self._post(pfad, daten)
        except error.HTTPError as e:
            raise ValueError(self._fehlertext(e, "Bewertung senden fehlgeschlagen"))

    def talk_thema(self, session_id, thema: str) -> None:
        """Thema eines gebuchten Talks nachschaerfen (nur eigene Termine bzw. Super-Admin)."""
        try:
            self._post(f"/api/admin/talking-sessions/{session_id}/thema", {"thema": thema})
        except error.HTTPError as e:
            raise ValueError(self._fehlertext(e, "Thema senden fehlgeschlagen"))

    def umbenennen(self, user_id, neuer_name: str) -> str:
        """Aendert NUR den Kontonamen auf dem Server. Fortschritt, LZK-Eintraege,
        Talks/Fachbuero-Termine und Flammen bleiben vollstaendig erhalten --
        auf dem Server haengt alles an der Konto-ID, nicht am Namen.

        Gibt den neuen Namen zurueck; wirft ValueError mit lesbarem Text, wenn
        der Name schon vergeben ist oder das Konto nicht gefunden wurde.
        """
        try:
            antwort = self._post(f"/api/admin/student/{user_id}/rename",
                                 {"username": neuer_name})
        except error.HTTPError as e:
            try:
                grund = json.loads(e.read().decode("utf-8")).get("error", "")
            except Exception:
                grund = ""
            raise ValueError(grund or f"Umbenennen fehlgeschlagen (HTTP {e.code}).")
        return antwort.get("username", neuer_name)

    def lerntheken_meta(self) -> List[dict]:
        """Alle Lerntheken mit key, Titel und Stationszahl."""
        try:
            return self._get("/api/lerntheken-meta") or []
        except Exception:
            return []

    def lerntheken_titel(self) -> Dict[str, str]:
        """{Fortschritts-Key: Titel}, z.B. {"lerntheke_kreise_v11": "Kreise und Zylinder"}.

        LZK-Eintraege und Stations-Ereignisse referenzieren die Lerntheke ueber
        diesen Key; fuer lesbare Bausteinnamen braucht es die Zuordnung zum Titel.

        Ein Fehler geht weiter (seit 2026-12-24): vorher kam dann {} zurueck und galt fuer
        die ganze Sitzung - Lerntheken-LZK passten zu keinem Baustein mehr, und das
        Synchronisieren fragte sie mit ihrem Schluessel statt dem Titel ab.
        """
        meta = self._get("/api/lerntheken-meta")
        titel = {}
        for lt in meta or []:
            if lt.get("key"):
                titel[lt["key"]] = lt.get("title") or lt["key"]
        return titel


# ══ Daten aus der App aufbereiten ═════════════════════════════════════════════

class AppDaten:
    """Ergebnisse aller abgefragten Tandems, nach Accountname sortiert."""

    def __init__(self):
        # account -> {"klasse": str, "byHalbjahr": {hj: bucket}}
        self.nach_account: Dict[str, dict] = {}
        self.halbjahre: List[str] = []
        self.faecher: List[dict] = []   # [{key, name, color}, ...]

    def uebernehmen(self, klasse: str, payload: dict):
        for hj in payload.get("halbjahre", []):
            if hj not in self.halbjahre:
                self.halbjahre.append(hj)
        for fach in payload.get("subjects", []):
            if NUR_FACH and fach.get("key") != NUR_FACH:
                continue
            if not any(f["key"] == fach["key"] for f in self.faecher):
                self.faecher.append(fach)
        for stud in payload.get("students", []):
            account = (stud.get("username") or "").strip().lower()
            if not account:
                continue
            if account in self.nach_account:
                # Gleicher Accountname in zwei Tandems -- das darf nicht
                # passieren (Benutzernamen sind appweit eindeutig), wäre aber
                # eine stille Fehlerquelle. Deshalb laut melden.
                raise SystemExit(
                    f"Account '{account}' kommt in mehreren Tandems vor "
                    f"({self.nach_account[account]['klasse']} und {klasse}). "
                    f"Bitte in der App prüfen.")
            self.nach_account[account] = {
                "klasse": klasse,
                "byHalbjahr": stud.get("byHalbjahr") or {},
            }

    def sortiere(self):
        self.halbjahre.sort()
        # Fächer NICHT sortieren: die App liefert sie bereits in ihrer eigenen
        # Reihenfolge (Mathe, Englisch, Deutsch). Alphabetisch stünde Deutsch
        # vorn, was in dieser Datei niemand erwartet.


def hole_daten(config: dict) -> Tuple[AppDaten, Dict[str, AppClient]]:
    """Liefert die Auswertung und die angemeldeten Sitzungen je Tandem.

    Die Sitzungen werden für das Anlegen von Konten weiterverwendet -- so muss
    man sich nicht zweimal anmelden.
    """
    daten = AppDaten()
    sitzungen: Dict[str, AppClient] = {}
    for konto in config["accounts"]:
        benutzer = konto["username"]
        passwort = konto.get("password")
        if not passwort:
            passwort = os.environ.get(f"OSK_PW_{benutzer.upper()}")
        if not passwort:
            passwort = getpass.getpass(f"Passwort für '{benutzer}': ")
        client = AppClient(config["base_url"])
        me = client.login(benutzer, passwort)
        klasse = me.get("klasse", "?")
        payload = client.halbjahr_uebersicht()
        anzahl = len(payload.get("students", []))
        print(f"  {benutzer}: Tandem {klasse}, {anzahl} Schüler:innen")
        daten.uebernehmen(klasse, payload)
        sitzungen[klasse] = client
    daten.sortiere()
    return daten, sitzungen


# ══ Konten anlegen (Excel -> App) ═════════════════════════════════════════════

def bulk_liste(ohne_konto: List[Tuple[str, str]], passwort: str) -> List[dict]:
    """Baut die Liste der anzulegenden Konten aus den Personen ohne App-Konto.

    Personen, deren Kurzname leer bliebe (z.B. Blattname ohne Nachnamen),
    werden ausgelassen -- sie bekaemen sonst einen unbrauchbaren Benutzernamen.
    """
    konten = []
    for blatt, account in sorted(ohne_konto):
        if not account:
            continue
        teile = blatt.split(" ", 1)
        konten.append({
            "username": account,
            "password": passwort,
            "_name": blatt,
            "_vorname": teile[0],
            "_nachname": teile[1] if len(teile) > 1 else "",
        })
    return konten


def schreibe_bulk_datei(konten: List[dict], pfad: str):
    """Schreibt das Format, das der Bulk-Dialog der App erwartet:
    eine Zeile je Konto, 'benutzername,passwort'.
    """
    with open(pfad, "w", encoding="utf-8") as f:
        for k in konten:
            f.write(f"{k['username']},{k['password']}\n")


# ══ Excel: lesen, zuordnen, schreiben ═════════════════════════════════════════

def lies_personen(wb) -> List[Tuple[str, str, str]]:
    """Alle Personenblätter als (Blattname, Vorname, Nachname).

    Die Namen kommen -- wie in der Arbeitsstände-App selbst -- aus dem
    Blattnamen, nicht aus dem Namen-Blatt.
    """
    personen = []
    for blatt in wb.sheetnames:
        if blatt in ("Namen", BLATT_DATEN, BLATT_ZUORDNUNG):
            continue
        if blatt.lower().startswith("vorlage"):
            continue
        teile = blatt.split(" ", 1)
        if len(teile) < 2:
            continue
        personen.append((blatt, teile[0], teile[1]))
    return personen


def lies_manuelle_zuordnung(wb) -> Dict[str, str]:
    """Blatt "App-Zuordnung": Vorname | Nachname | Accountname.

    Diese Einträge haben Vorrang vor der automatischen Ableitung -- nötig für
    Doppeldeutigkeiten (zwei Personen ergeben denselben Kurznamen) und für
    Konten, die von der Regel abweichen.
    """
    if BLATT_ZUORDNUNG not in wb.sheetnames:
        return {}
    ws = wb[BLATT_ZUORDNUNG]
    zuordnung = {}
    for row in range(2, ws.max_row + 1):
        vn = (ws.cell(row=row, column=1).value or "")
        nn = (ws.cell(row=row, column=2).value or "")
        acc = (ws.cell(row=row, column=3).value or "")
        vn, nn, acc = str(vn).strip(), str(nn).strip(), str(acc).strip().lower()
        if vn and nn and acc:
            zuordnung[f"{vn} {nn}"] = acc
    return zuordnung


def ordne_zu(personen, manuell: Dict[str, str], daten: AppDaten):
    """Liefert (treffer, ohne_konto, doppelte, unbenutzte_konten)."""
    treffer = []          # (blattname, vorname, nachname, account)
    ohne_konto = []       # Personen ohne passenden App-Account
    abgeleitet: Dict[str, List[str]] = {}

    for blatt, vn, nn in personen:
        account = manuell.get(blatt) or accountname(vn, nn)
        abgeleitet.setdefault(account, []).append(blatt)
        if account and account in daten.nach_account:
            treffer.append((blatt, vn, nn, account))
        else:
            ohne_konto.append((blatt, account))

    # Zwei Personen, die denselben Kurznamen ergeben -- ohne manuelle Zuordnung
    # bekämen beide dieselben Zahlen. Das muss auffallen.
    doppelte = {acc: bl for acc, bl in abgeleitet.items() if acc and len(bl) > 1}

    benutzt = {t[3] for t in treffer}
    unbenutzt = sorted(set(daten.nach_account) - benutzt)
    return treffer, ohne_konto, doppelte, unbenutzt


def _bucket_werte(bucket: dict, fach_key: str) -> dict:
    sub = (bucket.get("bySubject") or {}).get(fach_key) or {}
    return {
        "gehalten": sub.get("talksPresented", 0),
        "zugehoert": sub.get("talksListened", 0),
        "input": sub.get("inputParticipated", 0),
        "flammen": (sub.get("pokalePresented", 0) or 0) + (sub.get("pokaleListened", 0) or 0),
    }


def schreibe_app_daten(wb, treffer, daten: AppDaten):
    """Legt das Blatt "App-Daten" neu an: eine Zeile je Person und Halbjahr,
    je Fach eigene Spalten. Bewusst eine flache Tabelle -- so lässt sie sich in
    Excel filtern und mit Pivot auswerten, ohne die Personenblätter zu stören.
    """
    if BLATT_DATEN in wb.sheetnames:
        del wb[BLATT_DATEN]
    ws = wb.create_sheet(BLATT_DATEN)

    kopf = ["Vorname", "Nachname", "Account", "Tandem", "Halbjahr"]
    for fach in daten.faecher:
        kurz = fach["name"]
        kopf += [f"{kurz}: Talks gehalten", f"{kurz}: Talks zugehört",
                 f"{kurz}: FaBü", f"{kurz}: Flammen"]
    kopf += ["Stationen abgeschlossen", "LZK bestanden", "LZK-Flammen",
             "Stand"]

    for i, text in enumerate(kopf, start=1):
        zelle = ws.cell(row=1, column=i, value=text)
        zelle.font = Font(bold=True)
        zelle.alignment = Alignment(wrap_text=True, vertical="center")
        zelle.fill = PatternFill("solid", fgColor="EFEFEF")

    stand = datetime.now().strftime("%d.%m.%Y %H:%M")
    zeile = 2
    for blatt, vn, nn, account in sorted(treffer, key=lambda t: (t[2], t[1])):
        eintrag = daten.nach_account[account]
        by_hj = eintrag["byHalbjahr"]
        # Auch Halbjahre ohne Aktivität auflisten? Nein -- nur was es gibt,
        # sonst blaeht sich die Tabelle mit Nullzeilen auf.
        for hj in sorted(by_hj.keys()):
            bucket = by_hj[hj] or {}
            werte = [vn, nn, account, eintrag["klasse"], hj]
            for fach in daten.faecher:
                w = _bucket_werte(bucket, fach["key"])
                werte += [w["gehalten"], w["zugehoert"], w["input"], w["flammen"]]
            lzk_liste = bucket.get("lzk") or []
            lzk_bestanden = [l for l in lzk_liste if l.get("status") == "bestanden"]
            werte += [
                bucket.get("stationsCompleted", 0),
                len(lzk_bestanden),
                sum((l.get("pokale") or 0) for l in lzk_bestanden),
                stand,
            ]
            for i, wert in enumerate(werte, start=1):
                ws.cell(row=zeile, column=i, value=wert)
            zeile += 1

    breiten = [12, 14, 10, 11, 10] + [13] * (4 * len(daten.faecher)) + [12, 12, 13, 16]
    for i, breite in enumerate(breiten, start=1):
        ws.column_dimensions[get_column_letter(i)].width = breite
    ws.freeze_panes = "F2"
    return zeile - 2


def schreibe_zuordnungsblatt(wb, treffer, ohne_konto):
    """Blatt "App-Zuordnung" anlegen/auffrischen: dokumentiert die verwendete
    Zuordnung und ist gleichzeitig die Stelle, an der man sie von Hand
    korrigieren kann (die Einträge werden beim nächsten Lauf gelesen).
    """
    vorhanden = lies_manuelle_zuordnung(wb) if BLATT_ZUORDNUNG in wb.sheetnames else {}
    if BLATT_ZUORDNUNG in wb.sheetnames:
        del wb[BLATT_ZUORDNUNG]
    ws = wb.create_sheet(BLATT_ZUORDNUNG)

    for i, text in enumerate(["Vorname", "Nachname", "Accountname", "Hinweis"], start=1):
        zelle = ws.cell(row=1, column=i, value=text)
        zelle.font = Font(bold=True)
        zelle.fill = PatternFill("solid", fgColor="EFEFEF")
    ws["F1"] = ("Hier eingetragene Accountnamen haben Vorrang vor der "
                "automatischen Ableitung (2 Buchstaben Vorname . 2 Buchstaben Nachname).")
    ws["F1"].font = Font(italic=True)

    zeile = 2
    for blatt, vn, nn, account in sorted(treffer, key=lambda t: (t[2], t[1])):
        ws.cell(row=zeile, column=1, value=vn)
        ws.cell(row=zeile, column=2, value=nn)
        ws.cell(row=zeile, column=3, value=account)
        ws.cell(row=zeile, column=4,
                value="von Hand" if blatt in vorhanden else "abgeleitet")
        zeile += 1
    for blatt, account in sorted(ohne_konto):
        vn, nn = blatt.split(" ", 1)
        ws.cell(row=zeile, column=1, value=vn)
        ws.cell(row=zeile, column=2, value=nn)
        ws.cell(row=zeile, column=3, value=account or "")
        zelle = ws.cell(row=zeile, column=4, value="KEIN KONTO GEFUNDEN")
        zelle.fill = PatternFill("solid", fgColor="FFC7CE")
        zeile += 1

    for i, breite in enumerate([14, 16, 14, 22], start=1):
        ws.column_dimensions[get_column_letter(i)].width = breite
    ws.freeze_panes = "A2"


# ══ Ablauf ════════════════════════════════════════════════════════════════════

def lade_config(pfad: str) -> dict:
    if not os.path.exists(pfad):
        raise SystemExit(
            f"Konfigurationsdatei '{pfad}' fehlt.\n"
            f"Beispiel:\n"
            + json.dumps({
                "base_url": "https://mathe.offene-schule-koeln.online",
                "excel": "2627_Arbeitsstaende.xlsm",
                "accounts": [{"username": "koek"}],
            }, indent=2, ensure_ascii=False))
    with open(pfad, encoding="utf-8") as f:
        config = json.load(f)
    for pflicht in ("base_url", "excel", "accounts"):
        if pflicht not in config:
            raise SystemExit(f"'{pflicht}' fehlt in {pfad}.")
    return config


def main(argv=None):
    p = argparse.ArgumentParser(description="Ergebnisse aus der OSK-App in die Arbeitsstände-Datei schreiben.")
    p.add_argument("--config", default=STANDARD_CONFIG)
    p.add_argument("--dry-run", action="store_true",
                   help="nur auswerten und berichten, nichts speichern")
    p.add_argument("--bulk-liste", nargs="?", const="bulk_konten.txt", metavar="DATEI",
                   help="Konten für fehlende Personen als Textdatei ausgeben "
                        "(Format des Bulk-Dialogs: benutzername,passwort)")
    p.add_argument("--passwort", metavar="PW",
                   help="Start-Passwort für die neuen Konten (sonst Abfrage)")
    args = p.parse_args(argv)

    config = lade_config(args.config)
    excel_pfad = config["excel"]
    if not os.path.exists(excel_pfad):
        raise SystemExit(f"Excel-Datei '{excel_pfad}' nicht gefunden.")

    print("Melde mich an der App an …")
    daten, sitzungen = hole_daten(config)

    print(f"Öffne {excel_pfad} …")
    # keep_vba erhält die Makros der .xlsm-Datei; ohne das wären sie nach dem
    # Speichern weg.
    ist_xlsm = excel_pfad.lower().endswith(".xlsm")
    wb = load_workbook(excel_pfad, keep_vba=ist_xlsm)

    personen = lies_personen(wb)
    manuell = lies_manuelle_zuordnung(wb)
    treffer, ohne_konto, doppelte, unbenutzt = ordne_zu(personen, manuell, daten)

    print()
    print(f"Personenblätter:      {len(personen)}")
    print(f"davon zugeordnet:     {len(treffer)}")
    print(f"ohne App-Konto:       {len(ohne_konto)}")
    print(f"Konten ohne Blatt:    {len(unbenutzt)}")

    if doppelte:
        print()
        print("ACHTUNG -- mehrdeutige Kurznamen (bitte im Blatt "
              f"'{BLATT_ZUORDNUNG}' von Hand auflösen):")
        for acc, blaetter in sorted(doppelte.items()):
            print(f"  {acc}: {', '.join(blaetter)}")
    if ohne_konto:
        print()
        print("Ohne App-Konto (bekommen keine Zahlen):")
        for blatt, acc in sorted(ohne_konto):
            print(f"  {blatt}  ->  erwartet '{acc}'")
    if unbenutzt:
        print()
        print("App-Konten ohne Personenblatt:")
        for acc in unbenutzt:
            print(f"  {acc} (Tandem {daten.nach_account[acc]['klasse']})")

    # ── Kontenliste erzeugen (Excel -> Datei) ────────────────────────────────
    # Dieses Werkzeug schreibt BEWUSST nicht auf dem Server. Es erzeugt nur die
    # Liste; angelegt werden die Konten in der Weboberflaeche unter
    # "Mehrere anlegen" - dort sieht man vor dem Absenden nochmal, was passiert.
    if args.bulk_liste:
        passwort = args.passwort
        if not passwort:
            passwort = getpass.getpass("Start-Passwort für die neuen Konten: ")
        if len(passwort) < 4:
            raise SystemExit("Start-Passwort muss mindestens 4 Zeichen haben.")

        konten = bulk_liste(ohne_konto, passwort)
        print()
        print(f"Anzulegende Konten: {len(konten)}")
        for k in konten[:10]:
            print(f"  {k['username']:<12} {k['_name']}")
        if len(konten) > 10:
            print(f"  … und {len(konten) - 10} weitere")

        if not konten:
            print("Nichts anzulegen -- alle Personen haben bereits ein Konto.")
        else:
            schreibe_bulk_datei(konten, args.bulk_liste)
            print()
            print(f"Liste geschrieben: {args.bulk_liste}")
            print("Inhalt in der App unter 'Mehrere anlegen' einfügen.")
        return 0

    if args.dry_run:
        print()
        print("--dry-run: nichts geschrieben.")
        return 0

    zeilen = schreibe_app_daten(wb, treffer, daten)
    schreibe_zuordnungsblatt(wb, treffer, ohne_konto)
    wb.save(excel_pfad)

    print()
    print(f"Fertig: {zeilen} Zeilen in '{BLATT_DATEN}' geschrieben, "
          f"Zuordnung in '{BLATT_ZUORDNUNG}' dokumentiert.")
    print(f"Gespeichert: {excel_pfad}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
