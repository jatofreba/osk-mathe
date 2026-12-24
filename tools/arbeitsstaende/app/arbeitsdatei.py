"""Die Arbeitsdatei: Arbeitsstaende (Laden/Speichern als .json, Import/Export Excel)."""

import json
import os
import re
import shutil
from datetime import date
from typing import Dict, List, Optional
from openpyxl import Workbook, load_workbook
from openpyxl.worksheet.worksheet import Worksheet
from openpyxl.worksheet.datavalidation import DataValidation
from openpyxl.formatting.rule import FormulaRule
from openpyxl.styles import Font, PatternFill

from daten_basis import (
    _clean,
    _to_date,
    LZK_ANZAHL_STANDARD,
    STATUS_FARBEN,
    STATUS_OPTIONEN,
    text_sicher_schreiben,
)
from daten_noten import (
    lzk_note_in_bemerkung,
    Notenspiegel,
    notenspiegel_als_dict,
    notenspiegel_aus_dict,
)
from daten_talks import (
    naechster_talk,
)
from daten_modell import (
    _lzk_anzahl_lesen,
    Baustein,
    bausteinarbeit_in_bemerkung,
    hj_noten_angleichen,
    lzk_anzahl,
    lzk_erledigt,
    Student,
    student_als_dict,
    student_aus_dict,
)


# Eigenes Speicherformat. Excel bleibt als Import- und Exportweg erhalten
# (Weitergeben, Ausdrucken), gearbeitet wird aber mit JSON: verlustfrei,
# von Hand lesbar und nachbearbeitbar, und neue Felder brechen alte Dateien
# nicht -- unbekannte Schluessel werden beim Laden schlicht ignoriert.
JSON_FORMAT = "osk-arbeitsstaende"


# 2 (2026-10-31): LZK 3 und 4, LZK-Anzahl je Baustein und in der Vorlage. Eine aeltere
# Anwendung warnt beim Oeffnen, dass sie diese Angaben beim Speichern verlieren wuerde.
# 3 (2026-11-09): Beginn und Ende der Bearbeitung je Baustein.
JSON_VERSION = 3


JSON_ENDUNGEN = (".json",)


def ist_json_pfad(pfad: str) -> bool:
    return str(pfad).lower().endswith(JSON_ENDUNGEN)


# Taegliche Sicherung (Nutzerwunsch 2026-12-24): vor dem ersten Speichern eines Tages kommt
# der bisherige Stand der Arbeitsdatei in den Ordner "Sicherungen" daneben, als
# <Name>_JJJJ-MM-TT.json. Die neuesten SICHERUNGEN_BEHALTEN bleiben, aeltere gehen weg -
# aber nur Dateien genau dieses Musters; alles andere im Ordner bleibt unangetastet.
SICHERUNGS_ORDNER = "Sicherungen"
SICHERUNGEN_BEHALTEN = 30


def _sicherungs_muster(stamm: str):
    return re.compile(re.escape(stamm) + r"_\d{4}-\d{2}-\d{2}\.json", re.IGNORECASE)


def tages_sicherung(pfad: str, heute: Optional[date] = None,
                    behalten: int = SICHERUNGEN_BEHALTEN) -> Optional[str]:
    """Sichert die Arbeitsdatei `pfad`, wie sie gerade auf der Platte steht - einmal am Tag,
    vor dem Ueberschreiben. -> Pfad der neuen Sicherung; None, wenn es heute schon eine gibt
    oder die Datei (noch) nicht existiert. Fehler (OSError) gehen an den Aufrufer: ob das
    Speichern trotzdem weitergeht, entscheidet er (es soll daran nie scheitern)."""
    if not pfad or not os.path.isfile(pfad):
        return None
    heute = heute or date.today()
    ordner = os.path.join(os.path.dirname(os.path.abspath(pfad)), SICHERUNGS_ORDNER)
    stamm = os.path.splitext(os.path.basename(pfad))[0]
    ziel = os.path.join(ordner, f"{stamm}_{heute.isoformat()}.json")
    if os.path.exists(ziel):
        return None
    os.makedirs(ordner, exist_ok=True)
    # Erst daneben, dann in einem Zug umbenennen: eine halb geschriebene Sicherung
    # (Platte voll, Abbruch) stuende sonst als "heute schon gesichert" da.
    tmp = os.path.join(ordner, f".~{stamm}_{heute.isoformat()}.tmp")
    shutil.copy2(pfad, tmp)
    os.replace(tmp, ziel)
    sicherungen_ausduennen(ordner, stamm, behalten)
    return ziel


def sicherungen_ausduennen(ordner: str, stamm: str, behalten: int = SICHERUNGEN_BEHALTEN) -> List[str]:
    """Loescht im Ordner die aeltesten Sicherungen von `stamm`, bis `behalten` uebrig sind.
    Nur Dateien <stamm>_JJJJ-MM-TT.json; was sich nicht loeschen laesst, bleibt still
    liegen. -> die geloeschten Namen."""
    muster = _sicherungs_muster(stamm)
    try:
        namen = sorted(n for n in os.listdir(ordner) if muster.fullmatch(n))
    except OSError:
        return []
    weg = []
    for name in namen[:max(0, len(namen) - max(1, behalten))]:
        try:
            os.remove(os.path.join(ordner, name))
            weg.append(name)
        except OSError:
            pass
    return weg


class Arbeitsstaende:
    """Hält den kompletten Datenbestand und kapselt Laden/Speichern."""

    def __init__(self):
        self.students: List[Student] = []
        self.vorlage_bausteine: List[str] = []
        # Anzahl LZK je Baustein der Vorlage - nur, wo sie von LZK_ANZAHL_STANDARD abweicht.
        # Gilt fuer jeden Baustein dieses Namens, an dem nichts eigens gewaehlt ist.
        self.vorlage_lzk: Dict[str, int] = {}
        # Gemerkte Zuordnung online-LZK -> Baustein-Name, je Lerntheke ("lt:<key>")
        # bzw. Thema ("thema:<name>"): {"name": Baustein oder LZK_ZIEL_NIE, "titel": wie online}
        self.lzk_ziele: Dict[str, dict] = {}
        # Notenspiegel fuer die LZK dieser Arbeitsdatei (Standard, solange nichts
        # anderes eingestellt ist).
        self.notenspiegel: Notenspiegel = Notenspiegel()
        self.dateipfad: Optional[str] = None
        self._wb: Optional[Workbook] = None  # zuletzt geladene/erzeugte Mappe

    # ------------------------------------------------------------------
    # Eigenes Format (JSON)
    # ------------------------------------------------------------------
    def als_dict(self) -> dict:
        return {
            "format": JSON_FORMAT,
            "version": JSON_VERSION,
            "gespeichert_am": date.today().isoformat(),
            "vorlage_bausteine": list(self.vorlage_bausteine),
            **({"vorlage_lzk_anzahl": dict(self.vorlage_lzk)} if self.vorlage_lzk else {}),
            **({"lzk_ziele": dict(self.lzk_ziele)} if self.lzk_ziele else {}),
            **({"notenspiegel": notenspiegel_als_dict(self.notenspiegel)}
               if notenspiegel_als_dict(self.notenspiegel) else {}),
            "personen": [student_als_dict(s) for s in self.students],
        }

    def aus_dict(self, daten: dict) -> List[str]:
        warnungen: List[str] = []
        if not isinstance(daten, dict):
            raise ValueError("Datei enthaelt kein Arbeitsstaende-Objekt.")
        if daten.get("format") != JSON_FORMAT and not isinstance(daten.get("personen"), list):
            # Eine andere JSON-Datei (z.B. osk_einstellungen.json) - frueher "leer geladen",
            # und das naechste Speichern haette sie mit einer leeren Liste ueberschrieben.
            raise ValueError("Das ist keine Arbeitsstände-Datei (weder das Format noch eine "
                             "Personenliste darin) – geöffnet wurde nichts.")
        if daten.get("format") not in (None, JSON_FORMAT):
            warnungen.append(f"Unbekanntes Format '{daten.get('format')}' -- es wird "
                             f"trotzdem versucht, die Daten zu lesen.")
        version = daten.get("version")
        if isinstance(version, int) and version > JSON_VERSION:
            warnungen.append(f"Die Datei stammt aus einer neueren Version (v{version}); "
                             f"unbekannte Angaben gehen beim Speichern verloren.")
        self.vorlage_bausteine = [str(n) for n in daten.get("vorlage_bausteine") or []]
        vorgaben = daten.get("vorlage_lzk_anzahl") if isinstance(daten.get("vorlage_lzk_anzahl"), dict) else {}
        self.vorlage_lzk = {str(k): n for k, n in ((k, _lzk_anzahl_lesen(v)) for k, v in vorgaben.items())
                            if n is not None and n != LZK_ANZAHL_STANDARD}
        ziele = daten.get("lzk_ziele") if isinstance(daten.get("lzk_ziele"), dict) else {}
        self.lzk_ziele = {str(k): {"name": str(v.get("name") or ""), "titel": str(v.get("titel") or "")}
                          for k, v in ziele.items() if isinstance(v, dict) and v.get("name")}
        try:
            self.notenspiegel = notenspiegel_aus_dict(daten.get("notenspiegel"))
        except ValueError as e:
            self.notenspiegel = Notenspiegel()
            warnungen.append(str(e))
        self.students = []
        for eintrag in daten.get("personen") or []:
            person = student_aus_dict(eintrag)
            if not person.voller_name:
                warnungen.append("Ein Eintrag ohne Namen wurde uebersprungen.")
                continue
            self.students.append(person)
        for person in self.students:
            for b in person.bausteine:
                lzk_note_in_bemerkung(b, self.notenspiegel)
        return warnungen

    def laden_json(self, pfad: str) -> List[str]:
        with open(pfad, encoding="utf-8") as f:
            daten = json.load(f)
        warnungen = self.aus_dict(daten)
        # Eine frisch geladene JSON-Datei hat keine Excel-Mappe im Ruecken; ein
        # spaeterer Excel-Export baut daher eine neue Mappe auf.
        self._wb = None
        self.dateipfad = pfad
        return warnungen

    def speichern_json(self, pfad: str):
        # Erst den ganzen Text bauen, dann sicher ersetzen (text_sicher_schreiben): scheitert
        # das Umwandeln, bleibt die Datei, wie sie war - vorher stand sie dann leer da.
        text = json.dumps(self.als_dict(), ensure_ascii=False, indent=2) + "\n"   # git-freundlich
        text_sicher_schreiben(pfad, text)
        self.dateipfad = pfad

    # ------------------------------------------------------------------
    # Laden / Speichern -- Format ergibt sich aus der Dateiendung
    # ------------------------------------------------------------------
    def laden(self, pfad: str) -> List[str]:
        """Laedt eine Arbeitsstaende-Datei: .json im eigenen Format, alles
        andere als Excel-Mappe. Gibt eine Liste von Warnungen zurueck."""
        if ist_json_pfad(pfad):
            return self.laden_json(pfad)
        return self.laden_excel(pfad)

    def speichern(self, pfad: str):
        if ist_json_pfad(pfad):
            self.speichern_json(pfad)
        else:
            self.speichern_excel(pfad)

    # ------------------------------------------------------------------
    # Excel (Import und Export)
    # ------------------------------------------------------------------
    def laden_excel(self, pfad: str) -> List[str]:
        """Liest eine Arbeitsstände-Mappe (.xlsx/.xlsm) ein. Gibt eine Liste
        von Warnungen zurück (z.B. übersprungene Blätter)."""
        warnungen: List[str] = []
        wb = load_workbook(pfad, data_only=False)
        self._wb = wb
        self.dateipfad = pfad

        vorlage_name = next(
            (n for n in wb.sheetnames if n.lower().startswith("vorlage")), None
        )
        namen_sheet = "Namen" if "Namen" in wb.sheetnames else None

        schueler_bloetter = [
            n for n in wb.sheetnames
            if n != namen_sheet and n != vorlage_name
        ]

        self.vorlage_bausteine = []
        if vorlage_name:
            self.vorlage_bausteine = self._lies_baustein_namen(wb[vorlage_name])
        else:
            warnungen.append("Kein Vorlage-Blatt gefunden -- Standard-Bausteinliste ist leer.")

        self.students = []
        besuche_by_row = {}
        alias_by_name = {}
        if namen_sheet:
            ws_namen = wb[namen_sheet]
            letzte_spalte = ws_namen.max_column
            # Altes Layout: Raster ab Spalte H. Neues Layout: H = "Anlass",
            # Raster ab Spalte I. Unterscheidbar am Inhalt von H1.
            raster_start = 8 if _to_date(ws_namen.cell(row=1, column=8).value) else 9
            if letzte_spalte >= raster_start:
                spalten_daten = [_to_date(ws_namen.cell(row=1, column=c).value)
                                  for c in range(raster_start, letzte_spalte + 1)]
                for row in range(2, ws_namen.max_row + 1):
                    vn = _clean(ws_namen.cell(row=row, column=1).value)
                    nn = _clean(ws_namen.cell(row=row, column=2).value)
                    if not vn and not nn:
                        continue
                    besuche = []
                    for j, spaltendatum in enumerate(spalten_daten):
                        if spaltendatum is None:
                            continue
                        wert = ws_namen.cell(row=row, column=raster_start + j).value
                        if wert in (1, "1", True):
                            besuche.append(spaltendatum)
                    besuche_by_row[row] = sorted(besuche)

            # Lerntheken-Alias (Spalte C) namensgebunden einlesen -- bewusst in
            # einer EIGENEN Schleife: das Anwesenheitsraster oben laeuft nur,
            # wenn es ueberhaupt Besuchsspalten gibt (max_column >= 8). Haengte
            # der Alias dort mit drin, ginge er in einer Datei ohne Besuche
            # still verloren. Spalte C war bisher ungenutzt, das Raster ab
            # Spalte H verschiebt sich also nicht.
            for row in range(2, ws_namen.max_row + 1):
                vn = _clean(ws_namen.cell(row=row, column=1).value)
                nn = _clean(ws_namen.cell(row=row, column=2).value)
                alias = _clean(ws_namen.cell(row=row, column=3).value)
                if alias and (vn or nn):
                    alias_by_name[f"{vn} {nn}".strip()] = alias

        for idx, sheetname in enumerate(schueler_bloetter):
            ws = wb[sheetname]
            student = self._lies_schueler(ws, sheetname)
            if student is None:
                warnungen.append(f"Blatt '{sheetname}' sieht nicht wie ein Schülerblatt aus -- übersprungen.")
                continue
            # Besuchshistorie anhand der Zeilenposition beim Einlesen
            # übernehmen (Blattreihenfolge == Ausgangszustand in "Namen");
            # ab sofort ist die Zuordnung namensgebunden (siehe Student),
            # eine geänderte Reihenfolge kann diese Werte also nicht mehr
            # der falschen Person zuschlagen.
            student.fb_besuche = besuche_by_row.get(idx + 2, [])
            student.alias = alias_by_name.get(student.voller_name, "")
            # Ein manuell eingetragenes "Letzter Besuch"-Datum, das nicht im
            # Raster auftaucht, nicht verwerfen.
            if student.letzter_besuch_fb and student.letzter_besuch_fb not in student.fb_besuche:
                student.fb_besuche.append(student.letzter_besuch_fb)
                student.fb_besuche.sort()
            if student.fb_besuche:
                student.letzter_besuch_fb = student.fb_besuche[-1]
            hj_noten_angleichen(student)
            self.students.append(student)

        return warnungen

    def _lies_baustein_namen(self, ws: Worksheet) -> List[str]:
        namen = []
        for row in range(4, ws.max_row + 1):
            name = _clean(ws.cell(row=row, column=1).value)
            if name:
                namen.append(name)
        return namen

    def _lies_schueler(self, ws: Worksheet, sheetname: str) -> Optional[Student]:
        # Name: zuverlässig aus dem Blattnamen ableiten (Vorname zuerst,
        # so wie es die Personenblätter selbst auch tun) -- nicht aus der
        # "Namen"-Übersicht, die in anonymisierten/älteren Dateien nicht
        # zuverlässig mit den Blättern übereinstimmt.
        teile = sheetname.split(" ", 1)
        if len(teile) < 2:
            return None
        vorname, nachname = teile[0], teile[1]

        kursung = _clean(ws.cell(row=1, column=4).value)
        jahrgang_raw = ws.cell(row=1, column=6).value
        try:
            jahrgang = int(jahrgang_raw) if jahrgang_raw not in (None, "") else None
        except (ValueError, TypeError):
            jahrgang = None
        letzter_besuch = _to_date(ws.cell(row=2, column=2).value)
        hj_note = _clean(ws.cell(row=2, column=4).value)
        sonstige_deadline = _to_date(ws.cell(row=2, column=6).value)
        sonstige_bem = _clean(ws.cell(row=2, column=8).value)

        bausteine = []
        for row in range(4, ws.max_row + 1):
            werte = [ws.cell(row=row, column=c).value for c in range(1, 12)]
            name = _clean(werte[0])
            if not name:
                # Leere "Ausstehend"-Platzzeilen aus der Vorlage (Name leer,
                # aber Status vorbelegt) sind keine echten Bausteine.
                continue
            b = Baustein(
                name=name,
                status=_clean(werte[1]) or "Ausstehend",
                bausteinarbeit=_clean(werte[2]),
                lzk_datum_1=_to_date(werte[3]),
                lzk_note_1=_clean(werte[4]),
                lzk_datum_2=_to_date(werte[5]),
                lzk_note_2=_clean(werte[6]),
                halbjahr=_clean(werte[7]),
                bemerkung=_clean(werte[8]),
                lzk_bem_1=_clean(werte[9]),
                lzk_bem_2=_clean(werte[10]),
            )
            bausteinarbeit_in_bemerkung(b)
            lzk_note_in_bemerkung(b)
            bausteine.append(b)

        return Student(
            vorname=vorname, nachname=nachname, kursung=kursung,
            jahrgangsstufe=jahrgang, letzter_besuch_fb=letzter_besuch,
            hj_note=hj_note, sonstige_deadline=sonstige_deadline,
            sonstige_deadline_bemerkung=sonstige_bem,
            bausteine=bausteine, _quellblatt=sheetname,
        )

    # ------------------------------------------------------------------
    # Neu anlegen (falls keine Datei existiert)
    # ------------------------------------------------------------------
    def neu(self, standard_bausteine: List[str]):
        self._wb = None
        self.dateipfad = None
        self.students = []
        self.lzk_ziele = {}
        self.vorlage_bausteine = list(standard_bausteine)
        self.vorlage_lzk = {}

    # ------------------------------------------------------------------
    # Fristen-Logik (portiert aus dem ursprünglichen VBA-Makro
    # "NaechstesDatumZuNamenblatt")
    # ------------------------------------------------------------------
    def berechne_status(self, student: Student, heute: Optional[date] = None):
        """Liefert (aktueller_baustein, naechste_deadline_oder_hinweis).

        Zaehlt nur die LZK, die der Baustein hat (lzk_anzahl): ohne Termin oder mit
        geschriebener LZK und ohne Termin fuer die naechste -> "Frist vereinbaren!";
        ein Baustein mit einer einzigen LZK mahnt also keine zweite an."""
        heute = heute or date.today()
        beste_diff = None
        ziel_datum = None
        ziel_baustein = None
        frist_noetig = False
        frist_baustein = None

        for b in student.bausteine:
            if b.status != "In Bearbeitung":
                continue
            plaetze = range(1, lzk_anzahl(b, self.vorlage_lzk) + 1)
            termine = {nr: getattr(b, f"lzk_datum_{nr}") for nr in plaetze}
            frist_fehlt = bool(termine) and (
                not any(termine.values())
                or any(termine[nr] and lzk_erledigt(b, nr) and not termine[nr + 1]
                       for nr in plaetze if nr + 1 in termine)
            )
            if frist_fehlt and frist_baustein is None:
                frist_noetig = True
                frist_baustein = b.name

            for nr, datum in termine.items():
                if datum and not lzk_erledigt(b, nr):
                    diff = abs((datum - heute).days)
                    if beste_diff is None or diff < beste_diff:
                        beste_diff = diff
                        ziel_datum = datum
                        ziel_baustein = b.name

        if ziel_datum:
            return ziel_baustein, ziel_datum
        if frist_noetig:
            return frist_baustein, "Frist vereinbaren!"
        return "", ""

    def deadline_info(self, student: Student, heute: Optional[date] = None):
        """Naechste Frist samt Anlass: (termin, anlass).

        Beruecksichtigt die LZK-Termine aus den Bausteinen, die frei gesetzte
        Deadline der Person UND ihren naechsten eigenen Talk (naechster_talk). Es
        gewinnt der fruehere Termin; ein reiner Hinweis ("Frist vereinbaren!") tritt
        hinter jeden echten Termin zurueck.

        `termin` ist ein date oder ein Hinweistext, `anlass` das, was daneben
        stehen soll -- "LZK", die eigene Bemerkung oder "Talk: <Thema>".
        """
        heute = heute or date.today()
        baustein, lzk_termin = self.berechne_status(student, heute)

        frei_termin = student.sonstige_deadline
        frei_anlass = (student.sonstige_deadline_bemerkung or "").strip() or "Termin"

        kandidaten = []
        if isinstance(lzk_termin, date):
            kandidaten.append((0, lzk_termin, lzk_termin, "LZK"))
        if frei_termin:
            kandidaten.append((0, frei_termin, frei_termin, frei_anlass))
        talk = naechster_talk(student, heute)
        if talk:
            thema = (talk.thema or "").strip()
            name = talk.format or "Talk"   # ein anderes Format heisst wie online ("Checkout: ...")
            kandidaten.append((0, talk.datum, talk.datum, f"{name}: {thema}" if thema else name))
        if not kandidaten and isinstance(lzk_termin, str) and lzk_termin:
            return lzk_termin, baustein or "LZK"
        if not kandidaten:
            return "", ""
        kandidaten.sort(key=lambda k: k[1])
        _, _, termin, anlass = kandidaten[0]
        return termin, anlass

    # ------------------------------------------------------------------
    # Speichern
    # ------------------------------------------------------------------
    def speichern_excel(self, pfad: str):
        if self._wb is None:
            wb = self._neue_mappe()
        else:
            wb = self._wb

        vorlage_name = next((n for n in wb.sheetnames if n.lower().startswith("vorlage")), None)
        if vorlage_name is None:
            vorlage_name = "Vorlage"
            self._baustein_blatt_erstellen(wb, vorlage_name, ist_vorlage=True)
        if vorlage_name != "Vorlage":
            wb[vorlage_name].title = "Vorlage"
            vorlage_name = "Vorlage"
        self._schreibe_vorlage(wb[vorlage_name])

        aktuelle_namen = {s.voller_name for s in self.students}

        # Blätter entfernen, die zu gelöschten Personen gehören
        for sheetname in list(wb.sheetnames):
            # "App-*"-Blaetter stammen aus dem Abgleich mit der Lerntheken-App
            # (osk_sync.py) und duerfen hier nicht wegoptimiert werden.
            if sheetname in ("Namen", "Vorlage") or sheetname.startswith("App-"):
                continue
            if sheetname not in aktuelle_namen:
                del wb[sheetname]

        # Personenblätter anlegen/aktualisieren
        for student in self.students:
            if student.voller_name not in wb.sheetnames:
                self._baustein_blatt_erstellen(wb, student.voller_name, ist_vorlage=False)
            ws = wb[student.voller_name]
            self._schreibe_schueler(ws, student)

        self._schreibe_namen_blatt(wb, self.students)

        wb.save(pfad)
        self._wb = wb
        self.dateipfad = pfad

    def _neue_mappe(self) -> Workbook:
        wb = Workbook()
        wb.remove(wb.active)
        wb.create_sheet("Namen")
        self._baustein_blatt_erstellen(wb, "Vorlage", ist_vorlage=True)
        return wb

    def _baustein_blatt_erstellen(self, wb: Workbook, name: str, ist_vorlage: bool):
        ws = wb.create_sheet(name)
        headers = ["Name:", None, "Aktuelle Kursung:", None, "Jahrgangsstufe:", None]
        ws["A1"] = "Name:"
        ws["C1"] = "Aktuelle Kursung:"
        ws["E1"] = "Jahrgangsstufe:"
        ws["A2"] = "Letzter Besuch im FB:"
        ws["C2"] = "HJ-Note:"
        kopf_labels = ["Baustein", "Status", "Bausteinarbeit", "LZK-Datum-1", "LZK-Note-1",
                       "LZK-Datum-2", "LZK-Note-2", "Halbjahr:", "Bemerkung",
                       "LZK-Bemerkung-1", "LZK-Bemerkung-2"]
        for i, label in enumerate(kopf_labels, start=1):
            ws.cell(row=3, column=i, value=label)
        for col, width in zip("ABCDEFGHIJK", [24, 16, 20, 13, 13, 13, 13, 11, 40, 26, 26]):
            ws.column_dimensions[col].width = width
        for c in range(1, 12):
            ws.cell(row=1, column=c).font = Font(bold=True)
            ws.cell(row=3, column=c).font = Font(bold=True)
        ws.freeze_panes = "A4"

    def _schreibe_vorlage(self, ws: Worksheet):
        # Bestehende Bausteinzeilen leeren, dann neu schreiben
        for row in range(4, ws.max_row + 2):
            for col in range(1, 12):
                # openpyxl ignoriert value=None beim cell()-Aufruf -- die Zelle
                # muss ueber .value geleert werden, sonst bleibt der alte Inhalt.
                ws.cell(row=row, column=col).value = None
        for i, name in enumerate(self.vorlage_bausteine):
            row = 4 + i
            ws.cell(row=row, column=1, value=name)
            ws.cell(row=row, column=2, value="Ausstehend")
        self._setze_baustein_formatierung(ws, len(self.vorlage_bausteine))

    def _schreibe_schueler(self, ws: Worksheet, student: Student):
        ws["B1"] = student.voller_name
        ws["D1"] = student.kursung
        ws["F1"] = student.jahrgangsstufe
        ws["B2"] = student.letzter_besuch_fb
        ws["D2"] = student.hj_note
        ws["E2"] = "Sonstige Deadline:"
        ws["F2"] = student.sonstige_deadline
        if student.sonstige_deadline:
            ws["F2"].number_format = "DD.MM.YYYY"
        ws["G2"] = "Anlass:"
        ws["H2"] = student.sonstige_deadline_bemerkung

        for row in range(4, ws.max_row + 2):
            for col in range(1, 12):
                # openpyxl ignoriert value=None beim cell()-Aufruf -- die Zelle
                # muss ueber .value geleert werden, sonst bleibt der alte Inhalt.
                ws.cell(row=row, column=col).value = None

        for i, b in enumerate(student.bausteine):
            row = 4 + i
            werte = [b.name, b.status, b.bausteinarbeit, b.lzk_datum_1, b.lzk_note_1,
                     b.lzk_datum_2, b.lzk_note_2, b.halbjahr, b.bemerkung,
                     b.lzk_bem_1, b.lzk_bem_2]
            for col, wert in enumerate(werte, start=1):
                ws.cell(row=row, column=col, value=wert)
            for col in (4, 6):
                if werte[col - 1] is not None:
                    ws.cell(row=row, column=col).number_format = "DD.MM.YYYY"

        self._setze_baustein_formatierung(ws, len(student.bausteine))

    def _setze_baustein_formatierung(self, ws: Worksheet, anzahl_zeilen: int):
        letzte_zeile = max(4 + anzahl_zeilen, 5)
        # Alte Validierungen/Regeln entfernen, damit sie sich nicht häufen
        ws.data_validations.dataValidation = []
        ws.conditional_formatting._cf_rules.clear()

        dv = DataValidation(type="list", formula1='"{}"'.format(",".join(STATUS_OPTIONEN)),
                             allow_blank=True)
        ws.add_data_validation(dv)
        dv.add(f"B4:B{letzte_zeile}")

        for status, farbe in STATUS_FARBEN.items():
            ws.conditional_formatting.add(
                f"A4:K{letzte_zeile}",
                FormulaRule(formula=[f'$B4="{status}"'],
                            fill=PatternFill("solid", fgColor=farbe)),
            )

    def _schreibe_namen_blatt(self, wb: Workbook, students: List[Student]):
        ws = wb["Namen"]
        # Ganze bisherige Tabelle leeren -- sie wird gleich komplett aus
        # fb_besuche neu aufgebaut. WICHTIG: auch Zeile 1 ab der ersten
        # Datumsspalte. Frueher blieben dort alte Spaltenkoepfe stehen, wenn das
        # neue Raster schmaler war als das alte; beim naechsten Laden wurden sie
        # als zusaetzliche Besuchstage gelesen und die Historie bekam Dubletten.
        letzte_spalte = max(ws.max_column, 8)
        letzte_zeile = ws.max_row + 1
        for row in range(1, letzte_zeile + 1):
            erste_spalte = 1 if row > 1 else 9   # Zeile 1: Beschriftungen behalten
            for col in range(erste_spalte, letzte_spalte + 1):
                # openpyxl ignoriert value=None beim cell()-Aufruf -- die Zelle
                # muss ueber .value geleert werden, sonst bleibt der alte Inhalt.
                ws.cell(row=row, column=col).value = None

        ws["A1"] = "Vorname"
        ws["B1"] = "Name"
        ws["C1"] = "Lerntheken-Alias"
        ws["D1"] = "Aktueller Baustein"
        ws["E1"] = "Nächste Deadline"
        ws["F1"] = "Letzter Besuch im FB"
        ws["G1"] = "Kursung"
        ws["H1"] = "Anlass"
        for c in range(1, 9):
            ws.cell(row=1, column=c).font = Font(bold=True)

        # Spaltenköpfe: alle Tage, an denen irgendeine Person im FB war,
        # aufsteigend sortiert -- neue Besuchstage werden dadurch beim
        # Speichern automatisch zu neuen Spalten.
        alle_tage = sorted({d for s in students for d in s.fb_besuche})
        for j, tag in enumerate(alle_tage):
            zelle = ws.cell(row=1, column=9 + j, value=tag)
            zelle.number_format = "DD.MM.YYYY"

        for i, student in enumerate(students):
            row = 2 + i
            aktueller_baustein, _ = self.berechne_status(student)
            deadline, anlass = self.deadline_info(student)
            ws.cell(row=row, column=1, value=student.vorname)
            ws.cell(row=row, column=2, value=student.nachname)
            ws.cell(row=row, column=3, value=student.alias)
            ws.cell(row=row, column=4, value=aktueller_baustein)
            zelle = ws.cell(row=row, column=5, value=deadline if deadline != "" else None)
            if isinstance(deadline, date):
                zelle.number_format = "DD.MM.YYYY"
            ws.cell(row=row, column=8, value=anlass)
            letzter = student.fb_besuche[-1] if student.fb_besuche else student.letzter_besuch_fb
            ws.cell(row=row, column=6, value=letzter)
            ws.cell(row=row, column=7, value=student.kursung)
            # Besuchstage namensgebunden eintragen (also korrekt, auch nach
            # Sortieren/Hinzufügen/Entfernen von Personen).
            besuchte_tage = set(student.fb_besuche)
            for j, tag in enumerate(alle_tage):
                ws.cell(row=row, column=9 + j, value=1 if tag in besuchte_tage else 0)
        ws.freeze_panes = "I1"
        for col, width in zip("ABCDEFGH", [11, 11, 16, 22, 17, 16, 9, 20]):
            ws.column_dimensions[col].width = width
