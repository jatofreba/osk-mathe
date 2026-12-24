"""Notenspiegel: Punkte -> Prozent -> Note (nur im Tool, nie hochgeladen)."""

import math
import re
from dataclasses import dataclass, field
from fractions import Fraction
from typing import Dict, Optional

from daten_basis import (
    LZK_NUMMERN,
)


# ---------------------------------------------------------------------------
# Notenspiegel fuer LZK (Nutzerwunsch 2026-10-31)
#
# Je Note die Prozent-Untergrenze; aus erreichten und maximalen Punkten einer LZK
# ergeben sich Prozent und Note. Die Note ist eine INTERNE Notiz (sie landet im
# Feld "LZK-Note"): Punkte, Prozent und Note werden nie hochgeladen - zum Server
# gehen weiterhin nur Termin und Ergebnis (Flammen). Der Notenspiegel steht in der
# Arbeitsdatei (JSON "notenspiegel"), nur wenn er vom Standard abweicht.
# ---------------------------------------------------------------------------
NOTEN = ["1+", "1", "1-", "2+", "2", "2-", "3+", "3", "3-", "4+", "4", "4-", "5+", "5", "5-", "6"]


# Standard: die Tabelle "Notenverteilung bei 40%" (4- ab 40 Prozent).
NOTENSPIEGEL_STANDARD = {
    "1+": "95", "1": "90", "1-": "85", "2+": "80", "2": "75", "2-": "70",
    "3+": "65", "3": "60", "3-": "55", "4+": "50", "4": "45", "4-": "40",
    "5+": "33 1/3", "5": "26 2/3", "5-": "20", "6": "0",
}


# Wie die Punkte-Untergrenze aus der Prozent-Untergrenze entsteht. "halb" rundet
# wie die Excel-Tabelle auf halbe Punkte (85 % von 22 = 18,7 -> 18,5), und die
# Note richtet sich nach dieser Punktgrenze - so kommt dieselbe Note heraus wie
# beim Nachschlagen in der Tabelle.
NOTEN_RUNDEN = {
    "halb": "auf halbe Punkte (wie in der Excel-Tabelle)",
    "ganz": "auf ganze Punkte",
    "genau": "nicht runden – genau nach Prozent",
}


NOTEN_RUNDEN_STANDARD = "halb"


@dataclass
class Notenspiegel:
    grenzen: Dict[str, str] = field(default_factory=lambda: dict(NOTENSPIEGEL_STANDARD))
    runden: str = NOTEN_RUNDEN_STANDARD


def zahl_lesen(text) -> Optional[Fraction]:
    """Punkte oder Prozent als exakter Bruch: "18,5", "18.5", "22", "33 1/3", "2/3".
    Leer -> None; alles andere (auch negative Zahlen) -> ValueError."""
    t = str(text if text is not None else "").replace("%", "").strip().replace(",", ".")
    if not t:
        return None
    m = re.fullmatch(r"(\d+)\s+(\d+)\s*/\s*(\d+)", t)
    if m:
        if int(m.group(3)) == 0:
            raise ValueError(f"„{text}“ ist keine Zahl.")
        return Fraction(int(m.group(1))) + Fraction(int(m.group(2)), int(m.group(3)))
    m = re.fullmatch(r"(\d+)\s*/\s*(\d+)", t)
    if m:
        if int(m.group(2)) == 0:
            raise ValueError(f"„{text}“ ist keine Zahl.")
        return Fraction(int(m.group(1)), int(m.group(2)))
    if re.fullmatch(r"\d+(\.\d+)?|\.\d+", t):
        return Fraction(t)
    raise ValueError(f"„{text}“ ist keine Zahl.")


def _runde(wert: Fraction, schritt: Fraction) -> Fraction:
    """Kaufmaennisch auf ein Vielfaches von `schritt` (x,5 aufwaerts wie in Excel)."""
    return Fraction(math.floor(wert / schritt + Fraction(1, 2))) * schritt


def zahl_text(wert, stellen: int = 2) -> str:
    """Bruch -> deutsche Schreibweise mit hoechstens `stellen` Nachkommastellen
    (18,5 / 22 / 7,33). None -> ""."""
    if wert is None:
        return ""
    wert = _runde(Fraction(wert), Fraction(1, 10 ** stellen))
    if wert.denominator == 1:
        return str(wert.numerator)
    text = f"{float(wert):.{stellen}f}".rstrip("0").rstrip(".")
    return text.replace(".", ",")


def prozent_text(wert) -> str:
    """84,1 % (eine Nachkommastelle, ohne ",0")."""
    return "" if wert is None else f"{zahl_text(wert, 1)} %"


def notenspiegel_werte(sp: Notenspiegel) -> list:
    """[(Note, Prozent-Untergrenze als Bruch)], beste Note zuerst. Prueft dabei:
    jede Note hat eine Grenze zwischen 0 und 100, die Grenzen fallen streng, und
    die 6 beginnt bei 0 (sonst bekaeme ein Ergebnis keine Note). -> ValueError."""
    werte = []
    for note in NOTEN:
        roh = (sp.grenzen or {}).get(note, "")
        try:
            grenze = zahl_lesen(roh)
        except ValueError:
            raise ValueError(f"Note {note}: „{roh}“ ist keine Zahl.")
        if grenze is None:
            raise ValueError(f"Note {note}: bitte eine Prozent-Untergrenze eintragen.")
        if grenze > 100:
            raise ValueError(f"Note {note}: höchstens 100 %.")
        if werte and grenze >= werte[-1][1]:
            raise ValueError(f"Note {note}: die Grenze muss unter der von {werte[-1][0]} liegen.")
        werte.append((note, grenze))
    if werte[-1][1] != 0:
        raise ValueError("Die 6 muss bei 0 % beginnen.")
    return werte


def notenspiegel_gueltig(sp) -> bool:
    try:
        notenspiegel_werte(sp)
        return sp.runden in NOTEN_RUNDEN
    except (ValueError, AttributeError):
        return False


def punktgrenze(prozent: Fraction, max_punkte: Fraction, runden: str = NOTEN_RUNDEN_STANDARD) -> Fraction:
    """Punkte-Untergrenze einer Note bei `max_punkte` Punkten."""
    genau = Fraction(prozent) * Fraction(max_punkte) / 100
    if runden == "halb":
        return _runde(genau, Fraction(1, 2))
    if runden == "ganz":
        return _runde(genau, Fraction(1))
    return genau


def notenspiegel_tabelle(sp: Notenspiegel, max_punkte) -> list:
    """Die Tabelle wie in der Excel-Mappe: [(Note, Prozent-Untergrenze, Punkte-Untergrenze)]."""
    return [(note, grenze, punktgrenze(grenze, max_punkte, sp.runden))
            for note, grenze in notenspiegel_werte(sp)]


def lzk_auswertung(punkte, max_punkte, sp: Optional[Notenspiegel] = None) -> Optional[dict]:
    """Erreichte und maximale Punkte -> {"punkte", "max", "prozent", "note"} - oder None,
    solange etwas fehlt oder keine Zahl ist. Die Note ist die beste, deren
    Punkte-Untergrenze erreicht ist."""
    sp = sp if sp is not None and notenspiegel_gueltig(sp) else Notenspiegel()
    try:
        p, m = zahl_lesen(punkte), zahl_lesen(max_punkte)
    except ValueError:
        return None
    if p is None or m is None or m <= 0:
        return None
    note = NOTEN[-1]
    for n, grenze in notenspiegel_werte(sp):
        if p >= punktgrenze(grenze, m, sp.runden):
            note = n
            break
    return {"punkte": p, "max": m, "prozent": p / m * 100, "note": note}


def lzk_auswertung_text(a: Optional[dict]) -> str:
    """'= 84,1 % → Note 1-' (leer ohne Auswertung)."""
    return f"= {prozent_text(a['prozent'])} → Note {a['note']}" if a else ""


# Flammen-Vorschlag aus den Punkten (Nutzerwunsch 2026-12-24): ab 50 % eine Flamme, ab 75 %
# zwei, ab 90 % drei. Darunter entscheidet der Notenspiegel: bis zur 4- bestanden (ohne
# Flammen), ab der 5+ nicht bestanden. Die Grenzen werden wie die Notengrenzen gerundet
# (Standard: auf halbe Punkte) - so passen Flammen und Note zusammen; im Standard-Spiegel
# ist eine Flamme genau die 4+, zwei die 2, drei die 1.
FLAMMEN_GRENZEN = (("3", 90), ("2", 75), ("1", 50))
BESTANDEN_BIS_NOTE = "4-"


def flammen_vorschlag(a: Optional[dict], sp: Optional[Notenspiegel] = None) -> str:
    """Vorgeschlagenes LZK-Ergebnis ("1".."3", "0" = bestanden ohne Flammen,
    "nicht_bestanden") aus einer Auswertung (lzk_auswertung) - "" ohne Auswertung.
    Nur ein Vorschlag: was eingetragen wird, entscheidet das Formular."""
    if not a:
        return ""
    sp = sp if sp is not None and notenspiegel_gueltig(sp) else Notenspiegel()
    # Flammen bedeuten online "bestanden" - mit einer Note unter der 4- gibt es keine,
    # auch wenn ein eigener Notenspiegel die 4- ueber 50 % legt.
    if NOTEN.index(a["note"]) > NOTEN.index(BESTANDEN_BIS_NOTE):
        return "nicht_bestanden"
    for ergebnis, prozent in FLAMMEN_GRENZEN:
        if a["punkte"] >= punktgrenze(Fraction(prozent), a["max"], sp.runden):
            return ergebnis
    return "0"


def baustein_auswertung(b, nummer: int, sp: Optional[Notenspiegel] = None) -> Optional[dict]:
    return lzk_auswertung(getattr(b, f"lzk_punkte_{nummer}", ""), getattr(b, f"lzk_max_{nummer}", ""), sp)


def noten_neu_berechnen(students, alt: Notenspiegel, neu: Notenspiegel) -> int:
    """Nach einer Aenderung des Notenspiegels folgt jede aus Punkten berechnete
    LZK-Note dem neuen. -> Anzahl geaendert. (`alt` bleibt fuer die Aufrufer.)"""
    geaendert = 0
    for st in students:
        for b in st.bausteine:
            for nr in LZK_NUMMERN:
                nachher = baustein_auswertung(b, nr, neu)
                if nachher and (getattr(b, f"lzk_note_{nr}") or "").strip() != nachher["note"]:
                    setattr(b, f"lzk_note_{nr}", nachher["note"])
                    geaendert += 1
    return geaendert


# Die LZK-Note ist seit 2026-10-31 kein Eingabefeld mehr, sondern wird nur aus den Punkten
# berechnet (Nutzerwunsch: "die errechnete lzk note sollte kein bearbeitbares feld sein -
# das ja dann unter den bemerkungen moeglich"). Was bis dahin im Feld stand (Freitext wie
# "best", "29/34 = 1-", eine von Hand eingetragene Note), zieht verlustfrei als eigene
# Zeile in die Bemerkung zur LZK.
LZK_NOTE_ALT = "Note: "


def lzk_note_in_bemerkung(b, sp: Optional[Notenspiegel] = None) -> int:
    """Stellt die LZK-Noten eines Bausteins auf den berechneten Wert (aus den Punkten,
    sonst leer). Eine andere Angabe im Feld haengt vorher als Zeile "Note: ..." an die
    Bemerkung zur jeweiligen LZK. Idempotent. -> Anzahl umgezogener Angaben."""
    umgezogen = 0
    for nr in LZK_NUMMERN:
        a = baustein_auswertung(b, nr, sp)
        soll = a["note"] if a else ""
        note = (getattr(b, f"lzk_note_{nr}") or "").strip()
        if note and note != soll:
            bem = (getattr(b, f"lzk_bem_{nr}") or "").rstrip()
            setattr(b, f"lzk_bem_{nr}", (bem + "\n" if bem.strip() else "") + LZK_NOTE_ALT + note)
            umgezogen += 1
        setattr(b, f"lzk_note_{nr}", soll)
    return umgezogen


def _alte_note_in(bemerkung) -> bool:
    """Steht in der LZK-Bemerkung eine umgezogene Note ("Note: ...")?"""
    return any(z.strip().startswith(LZK_NOTE_ALT.strip()) for z in (bemerkung or "").splitlines())


def notenspiegel_als_dict(sp: Notenspiegel) -> Optional[dict]:
    """Fuer die Arbeitsdatei - None, solange es der Standard ist."""
    if sp is None or (dict(sp.grenzen) == NOTENSPIEGEL_STANDARD and sp.runden == NOTEN_RUNDEN_STANDARD):
        return None
    return {"grenzen": {n: str(sp.grenzen.get(n, "")) for n in NOTEN}, "runden": sp.runden}


def notenspiegel_aus_dict(d) -> Notenspiegel:
    """Aus der Arbeitsdatei. Fehlt etwas oder passt es nicht, gilt der Standard
    (ValueError, damit das Laden es melden kann)."""
    if not d:
        return Notenspiegel()
    grenzen = d.get("grenzen") if isinstance(d, dict) else None
    sp = Notenspiegel(grenzen={n: str((grenzen or {}).get(n, "")) for n in NOTEN},
                      runden=str((d or {}).get("runden") or NOTEN_RUNDEN_STANDARD))
    if not notenspiegel_gueltig(sp):
        raise ValueError("Der Notenspiegel in der Datei ist unvollständig – es gilt der Standard.")
    return sp
