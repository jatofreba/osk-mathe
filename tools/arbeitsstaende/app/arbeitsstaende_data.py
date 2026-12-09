# -*- coding: utf-8 -*-
"""
Datenschicht der Arbeitsstände-Anwendung.

Enthält ausschließlich Lade-/Speicherlogik und das Datenmodell -- keine
GUI-Abhängigkeit. Dadurch lässt sich diese Datei vollständig ohne Fenster
testen (siehe test_arbeitsstaende_data.py).
"""
from __future__ import annotations

import json
import math
import re
import unicodedata
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from fractions import Fraction
from typing import Dict, List, Optional

from openpyxl import Workbook, load_workbook
from openpyxl.worksheet.worksheet import Worksheet
from openpyxl.worksheet.datavalidation import DataValidation
from openpyxl.formatting.rule import FormulaRule
from openpyxl.styles import Font, PatternFill
from openpyxl.utils import get_column_letter

STATUS_OPTIONEN = ["Ausstehend", "In Bearbeitung", "Abgeschlossen", "Nicht bestanden", "Sonstiges"]
KURSUNG_OPTIONEN = ["", "E", "G"]

BAUSTEIN_SPALTEN = [
    "name", "status", "bausteinarbeit",
    "lzk_datum_1", "lzk_note_1", "lzk_datum_2", "lzk_note_2",
    "halbjahr", "bemerkung", "lzk_bem_1", "lzk_bem_2",
]

# Wie viele LZK ein Baustein hat, ist seit 2026-10-31 waehlbar (Nutzerwunsch): 0 bis
# LZK_MAX, Vorgabe je Baustein-Name in der Vorlage, sonst zwei. Die Daten haben immer
# LZK_MAX Plaetze; die Anzahl bestimmt nur, wie viele Formular und Tabelle zeigen -
# ein ausgefuellter Platz zaehlt immer mit (siehe lzk_anzahl), damit nie etwas
# unsichtbar wird. Excel kennt weiterhin nur LZK 1 und 2.
LZK_MAX = 4
LZK_NUMMERN = tuple(range(1, LZK_MAX + 1))
LZK_ANZAHL_STANDARD = 2
LZK_ANZAHL_OPTIONEN = tuple(range(0, LZK_MAX + 1))
# Was zu einem LZK-Platz gehoert (Felder lzk_<feld>_<nr> im Baustein).
LZK_PLATZ_FELDER = ("datum", "note", "bem", "ergebnis", "online", "punkte", "max")

STATUS_FARBEN = {
    "Abgeschlossen": "C6EFCE",
    "In Bearbeitung": "FFEB9C",
    "Nicht bestanden": "FFC7CE",
    "Ausstehend": "F2F2F2",
    "Sonstiges": "D9D2E9",
}


def _to_date(value):
    """Excel/openpyxl liefert Daten manchmal als datetime, manchmal als Text."""
    if value is None or value == "":
        return None
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    if isinstance(value, str):
        for fmt in ("%Y-%m-%d", "%d.%m.%Y", "%m/%d/%y", "%m/%d/%Y"):
            try:
                return datetime.strptime(value.strip(), fmt).date()
            except ValueError:
                continue
    return None


# Halbjahre werden genauso gebildet wie in der Lerntheken-App (server.js,
# halbjahrForDate): Schuljahr laeuft ab August, Format "<StartJJ><EndJJ>_<1|2>".
# Der Januar zaehlt noch zum ERSTEN Halbjahr des im August gestarteten Jahres.
def halbjahr_fuer_datum(d: Optional[date] = None) -> str:
    d = d or date.today()
    m, y = d.month, d.year
    if m >= 8:
        start, sem = y, 1
    elif m == 1:
        start, sem = y - 1, 1
    else:
        start, sem = y - 1, 2
    return f"{str(start)[-2:]}{str(start + 1)[-2:]}_{sem}"


def halbjahr_optionen(zusaetzlich=(), jahre_zurueck: int = 3, jahre_vor: int = 1):
    """Auswahlliste fuer das Halbjahr-Feld, neueste zuerst.

    `zusaetzlich` nimmt Werte auf, die schon in der Datei stehen -- sonst waere
    ein alter oder von Hand gesetzter Wert im Dropdown nicht enthalten und beim
    Bearbeiten still verloren.
    """
    heute = date.today()
    startjahr = heute.year if heute.month >= 8 else heute.year - 1
    optionen = []
    for jahr in range(startjahr - jahre_zurueck, startjahr + jahre_vor + 1):
        for sem in (1, 2):
            optionen.append(f"{str(jahr)[-2:]}{str(jahr + 1)[-2:]}_{sem}")
    for wert in zusaetzlich:
        wert = (wert or "").strip()
        if wert and wert not in optionen:
            optionen.append(wert)
    return sorted(set(optionen), reverse=True)


# Erste Zeile der Bemerkung bei Zeilen, die aus der Lerntheken-App stammen.
# Nur solche Zeilen werden bei einem erneuten Abruf angefasst -- von Hand
# gepflegte Bausteine bleiben dadurch garantiert unberuehrt, selbst wenn sie
# zufaellig genauso heissen.
LT_MARKER = "[Lerntheken-App]"

# Name der Talk-Zeile; das Halbjahr wird angehaengt (z.B. "Mathe-Talks 2627_1").
LT_TALK_NAME = "Mathe-Talks"


def _ist_app_zeile(baustein) -> bool:
    return (baustein.bemerkung or "").lstrip().startswith(LT_MARKER)


def _fmt_kurz(datum) -> str:
    d = _to_date(datum)
    return d.strftime("%d.%m.%Y") if d else ""


def _erledigte_stationen(progress: dict, key: str) -> int:
    """Anzahl erledigter Stationen aus dem Fortschritt einer Lerntheke.

    Der Wert ist ein JSON-Array mit den IDs der erledigten Stationen; Abgabe-
    und Zwischenspeicher-Schluessel gehoeren nicht dazu.
    """
    roh = (progress or {}).get(key)
    if not roh:
        return 0
    if isinstance(roh, str):
        try:
            roh = json.loads(roh)
        except ValueError:
            return 0
    return len(roh) if isinstance(roh, list) else 0


def lt_lerntheke_zeilen(progress: dict, lzk_liste, lerntheken, aktuelles_hj: str, ausser_ids=()):
    """Eine Zeile je Lerntheke, an der tatsaechlich gearbeitet wurde.

    Grundlage ist der GESAMTSTAND (erledigte Stationen aus dem Fortschritt) plus
    die LZK-Eintraege -- nicht das Stations-Ereignislog, das erst seit seiner
    Einfuehrung Daten hat.

    Halbjahr-Zuordnung: das Halbjahr der (frueheren) LZK, sonst das laufende --
    fuer den reinen Stationsfortschritt gibt es kein Datum.
    """
    lzk_je_lerntheke = {}
    for l in lzk_liste or []:
        if l.get("id") in ausser_ids:
            continue      # einem von Hand gepflegten Baustein zugeordnet
        lzk_je_lerntheke.setdefault(l.get("lerntheke"), []).append(l)

    zeilen = []
    for lt in lerntheken:
        key = lt.get("key")
        if not key:
            continue
        erledigt = _erledigte_stationen(progress, key)
        lzks = lzk_je_lerntheke.get(key, [])
        if not erledigt and not lzks:
            continue                      # nie angefasst -> keine Zeile

        basis = next((l for l in lzks if l.get("typ") == "Basis"), None)
        aufbau = next((l for l in lzks if l.get("typ") == "Aufbau"), None)

        teile = []
        if erledigt:
            gesamt = lt.get("total") or 0
            teile.append(f"{erledigt} von {gesamt} Stationen erledigt" if gesamt
                         else f"{erledigt} Stationen erledigt")
        for l in (basis, aufbau):
            if not l:
                continue
            stand = {"bestanden": "bestanden",
                     "nicht_bestanden": "nicht bestanden"}.get(l.get("status"), "geplant")
            # Wunschtermine von Schueler:innen sind noch keine Termine.
            if l.get("anfrage") == "offen":
                stand = "angefragt"
            elif l.get("anfrage") == "abgelehnt":
                stand = "Anfrage abgelehnt"
            pk = l.get("pokale") or 0
            teile.append(f"{l.get('typ')}-LZK {stand}"
                         + (f", {pk} Flammen" if pk else "")
                         + (f" ({_fmt_kurz(l.get('datum'))})" if l.get("datum") else ""))

        if aufbau and aufbau.get("status") == "bestanden":
            status = "Abgeschlossen"
        elif any(l.get("status") == "nicht_bestanden" for l in lzks):
            status = "Nicht bestanden"
        else:
            status = "In Bearbeitung"

        # Halbjahr aus dem juengsten FESTEN LZK-Datum, sonst das laufende Halbjahr.
        daten = [_to_date(l.get("datum")) for l in lzks if l.get("datum") and not l.get("anfrage")]
        halbjahr = halbjahr_fuer_datum(max(d for d in daten if d)) if any(daten) else aktuelles_hj

        zeilen.append({
            "name": lt.get("title") or key,
            "halbjahr": halbjahr,
            # Nur bestaetigte Termine kommen in die Datumsspalten; ein Wunschtermin
            # laesst ein vorhandenes Datum hier unangetastet.
            "lzk_datum_1": _to_date(basis.get("datum")) if basis and not basis.get("anfrage") else None,
            "lzk_datum_2": _to_date(aufbau.get("datum")) if aufbau and not aufbau.get("anfrage") else None,
            "status": status,
            "bemerkung": " · ".join(teile),
        })
    zeilen.sort(key=lambda z: (z["halbjahr"], z["name"]))
    return zeilen


# Ergebnis einer LZK in EINEM Feld:
#   ""                 hier (noch) nicht bewertet - wird nie zum Server geschickt
#   "nicht_bestanden"
#   "0".."3"           bestanden, mit so vielen Flammen ("0" nur fuer Altbestand)
# Auf dem Server heisst das status + pokale; Flammen bedeuten dort bestanden.
LZK_ERGEBNIS_WERTE = ["", "nicht_bestanden", "0", "1", "2", "3"]
LZK_ERGEBNIS_TEXT = {
    "": "– (nicht bewertet)",
    "nicht_bestanden": "✗ nicht bestanden",
    "0": "✓ bestanden (ohne Flammen)",
    "1": "🔥 bestanden",
    "2": "🔥🔥 bestanden",
    "3": "🔥🔥🔥 bestanden",
}
LZK_ERGEBNIS_SYMBOL = {"nicht_bestanden": "✗", "0": "✓", "1": "🔥", "2": "🔥🔥", "3": "🔥🔥🔥"}


def lzk_ergebnis_von_server(eintrag) -> str:
    """Server-Eintrag (status, pokale) -> Ergebnis-Wert. 'ausstehend' ist ""."""
    if not eintrag:
        return ""
    status = eintrag.get("status") or "ausstehend"
    if status == "nicht_bestanden":
        return "nicht_bestanden"
    if status == "bestanden":
        try:
            pk = int(eintrag.get("pokale") or 0)
        except (TypeError, ValueError):
            pk = 0
        return str(min(3, max(0, pk)))
    return ""


def lzk_ergebnis_zum_server(wert):
    """Ergebnis-Wert -> (status, pokale). None fuer "": nicht bewertet wird nie
    geschickt, sonst wuerde eine online eingetragene Bewertung geloescht."""
    if wert == "nicht_bestanden":
        return ("nicht_bestanden", 0)
    if wert in ("0", "1", "2", "3"):
        return ("bestanden", int(wert))
    return None


# LZK 1 in der Bausteinzeile ist die Basis-, LZK 2 die Aufbau-LZK -- genau so
# baut lt_lerntheke_zeilen() die Zeilen aus den Serverdaten auf.
LZK_TYP_JE_NUMMER = {1: "Basis", 2: "Aufbau"}


def lt_lzk_ergebnis_unterschiede(student, konto: dict, titel_je_key: dict):
    """Ergebnisse (bestanden/Flammen) einer Person: hier gegen den Server.

    Wie bei den Terminen zaehlen nur App-Zeilen, deren Name zu einer Lerntheke
    gehoert. Rueckgabe: je abweichender LZK ein dict mit 'hier' und 'online'
    (Werte aus LZK_ERGEBNIS_WERTE) und allem, was zum Uebertragen noetig ist -
    auch das Datum auf dem Server, damit es beim Schreiben unveraendert bleibt.
    """
    key_je_titel = {(t or "").strip().lower(): k for k, t in (titel_je_key or {}).items()}
    server = {}
    for eintrag in konto.get("lzk") or []:
        server[(eintrag.get("lerntheke"), eintrag.get("typ"))] = eintrag

    unterschiede = []
    zugeordnet = verknuepfte_lzk_ids([student])
    for b in student.bausteine:
        if not _ist_app_zeile(b):
            continue
        key = key_je_titel.get((b.name or "").strip().lower())
        if not key:
            continue
        for nummer, typ in LZK_TYP_JE_NUMMER.items():
            hier = getattr(b, f"lzk_ergebnis_{nummer}") or ""
            eintrag = server.get((key, typ))
            if (eintrag or {}).get("id") in zugeordnet:
                continue      # gehoert einem von Hand gepflegten Baustein

            if (eintrag or {}).get("anfrage"):
                continue      # eine Anfrage ist noch kein Termin, also auch nicht zu bewerten
            online = lzk_ergebnis_von_server(eintrag)
            if hier == online:
                continue
            unterschiede.append({
                "person": student.voller_name,
                "alias": student.alias.strip().lower(),
                "user_id": konto.get("id"),
                "lerntheke": key,
                "titel": b.name,
                "typ": typ,
                "nummer": nummer,
                "hier": hier,
                "online": online,
                "datum_server": (eintrag or {}).get("datum"),
                "baustein": b,
                "id": (eintrag or {}).get("id"),
            })
    return unterschiede


# Freie LZK (ohne Lerntheke) kennt das Tool nur fuer Mathe - wie alles andere hier.
FREIE_LZK_FACH = "mathe"


def _titel_norm(text) -> str:
    """Fuer den Titelvergleich: Gross/klein und Leerzeichen egal."""
    return " ".join(str(text or "").lower().split())


def verknuepfte_lzk_ids(students) -> set:
    """IDs der LZK, die schon mit einem von Hand gepflegten Baustein verknuepft sind."""
    ids = set()
    for st in students or []:
        for b in st.bausteine:
            if _ist_app_zeile(b):
                continue
            for link in lzk_links(b):
                if link and link.get("id"):
                    ids.add(link["id"])
    return ids


def lt_freie_lzk(konto: dict) -> list:
    """Die freien Mathe-LZK eines Kontos: ohne Lerntheke, fester Termin (keine
    offene oder abgelehnte Anfrage), mit Datum. Eintraege ohne ID stammen von einem
    aelteren Server und lassen sich nicht gezielt aendern - sie bleiben aussen vor."""
    return [e for e in (konto.get("lzk") or [])
            if not e.get("lerntheke") and e.get("id")
            and (e.get("fach") or FREIE_LZK_FACH) == FREIE_LZK_FACH
            and not e.get("anfrage") and e.get("datum")]


def _lzk_online_sauber(wert) -> Optional[dict]:
    """Die gemerkte Verknuepfung eines LZK-Platzes mit einer freien LZK online, geprueft.

    {"id", "datum" ("JJJJ-MM-TT" oder None), "ergebnis"}: der Stand, auf den sich
    Liste und Server beim letzten Abgleich geeinigt haben. Ohne gueltige ID gibt es
    keine Verknuepfung -- dann ordnet wieder der Titel zu.
    """
    if not isinstance(wert, dict):
        return None
    try:
        lzk_id = int(wert.get("id"))
    except (TypeError, ValueError):
        return None
    if lzk_id <= 0:
        return None
    erg = str(wert.get("ergebnis") or "")
    return {"id": lzk_id, "datum": _iso(wert.get("datum")),
            "ergebnis": erg if erg in LZK_ERGEBNIS_WERTE else ""}


def lzk_verknuepfung(eintrag: dict) -> dict:
    """Die Verknuepfung, die sich ein Platz nach einem Abgleich merkt: der Stand online."""
    return {"id": eintrag.get("id"), "datum": _iso(eintrag.get("datum")),
            "ergebnis": lzk_ergebnis_von_server(eintrag)}


def _lzk_seite(link, hier, online):
    """Was seit dem letzten Abgleich geaendert wurde: "hier", "online", "beide" oder
    None. `hier` und `online` sind je (datum, ergebnis)."""
    if not link:
        return None
    basis = (_to_date(link.get("datum")), link.get("ergebnis") or "")
    h, o = hier != basis, online != basis
    return "beide" if h and o else "hier" if h else "online" if o else None


def _lzk_online_titel(eintrag, titel_je_key=None) -> str:
    """Wie eine LZK online heisst: Lerntheke oder Thema."""
    if eintrag.get("lerntheke"):
        return (titel_je_key or {}).get(eintrag["lerntheke"]) or eintrag["lerntheke"]
    return (eintrag.get("thema") or "").strip() or "ohne Titel"


def _freie_lzk_paar(student, e, b, nummer, thema, teil, verknuepft=False) -> dict:
    datum = _to_date(e.get("datum"))
    hier_datum = getattr(b, f"lzk_datum_{nummer}")
    hier_erg = getattr(b, f"lzk_ergebnis_{nummer}") or ""
    online_erg = lzk_ergebnis_von_server(e)
    link = getattr(b, f"lzk_online_{nummer}", None) if verknuepft else None
    return {
        "person": student.voller_name, "alias": student.alias.strip().lower(), "eintrag": e, "id": e.get("id"),
        "baustein": b, "nummer": nummer, "thema": thema, "teil": teil,
        "hier_datum": hier_datum, "online_datum": datum,
        "hier_erg": hier_erg, "online_erg": online_erg,
        "gleich": hier_datum == datum and hier_erg == online_erg,
        "link": link,
        "seite": _lzk_seite(link, (_to_date(hier_datum), hier_erg), (datum, online_erg)),
    }


def lt_freie_lzk_abgleich(student, konto: dict, titel_je_key=None):
    """Ordnet die freien Mathe-LZK einer Person ihren Bausteinen zu.

    Zuerst gilt die Verknuepfung, die sich ein LZK-Platz gemerkt hat (lzk_online_N --
    entsteht, wenn das Tool die LZK anlegt oder abgleicht): die ID entscheidet, auch
    wenn online das Thema oder hier der Name geaendert wurde. Sonst der Titel: Thema
    der LZK == Baustein-Name (Gross/klein und Leerzeichen egal); eine "Aufbau"-LZK
    kommt in LZK-Platz 2, alle anderen in Platz 1. Ziel sind nur VON HAND gepflegte
    Bausteine: die App-Zeilen gehoeren den Lerntheken-LZK, sonst stritten sich zwei
    LZK um denselben Platz.

    Rueckgabe (paare, offen): je zugeordneter LZK ein dict mit Baustein, Platz,
    Datum/Ergebnis hier und online, 'gleich', 'link' (die gemerkte Verknuepfung,
    wenn sie zu genau dieser LZK gehoert) und 'seite' (was seit dem letzten
    Abgleich geaendert wurde); `offen` beschreibt jede LZK, die sich nicht eindeutig
    zuordnen liess. Hier wird nichts veraendert.
    """
    person = student.voller_name
    paare, offen = [], []
    # Dazu die Lerntheken-LZK, die per Auswahl an einem eigenen Baustein haengen
    # (lzk_zuordnen) - fuer sie gilt derselbe Abgleich ueber die Verknuepfung.
    zugeordnet = verknuepfte_lzk_ids([student])
    eintraege = lt_freie_lzk(konto) + [e for e in lzk_online_alle(konto)
                                       if e.get("lerntheke") and e.get("id") in zugeordnet]
    # LZK eines hier entfernten Bausteins gehoeren keinem Platz mehr - auch der Titel ordnet
    # sie nicht neu zu, solange das Synchronisieren anbietet, sie online zu loeschen.
    weg = {g.get("id") for g in getattr(student, "lzk_geloescht", None) or []}
    eintraege = [e for e in eintraege if e.get("id") not in weg]
    online_ids = {e.get("id") for e in eintraege}

    # Verknuepfte Plaetze: welche ID gehoert zu welchem Platz?
    verknuepft, belegt = {}, set()
    for b in student.bausteine:
        if _ist_app_zeile(b):
            continue
        for nummer in LZK_NUMMERN:
            link = getattr(b, f"lzk_online_{nummer}", None)
            if link and link.get("id") in online_ids:
                verknuepft.setdefault(link["id"], []).append((b, nummer))
                belegt.add((id(b), nummer))

    je_platz = {}
    for e in eintraege:
        datum = _to_date(e.get("datum"))
        typ = e.get("typ") or "LZK"
        wann = _fmt_kurz(datum)
        thema = (e.get("thema") or "").strip() if not e.get("lerntheke") else _lzk_online_titel(e, titel_je_key)
        teil = f"{typ}-LZK" if typ in ("Basis", "Aufbau") else "LZK"
        plaetze = verknuepft.get(e.get("id"))
        if plaetze:
            if len(plaetze) > 1:
                # Dieselbe ID an zwei Plaetzen (etwa ein kopierter Baustein): nicht raten.
                offen.append(f"{person}: „{thema or 'ohne Titel'}“ ({teil}, {wann}) – "
                             f"mit mehreren Bausteinen verknüpft")
                continue
            b, nummer = plaetze[0]
            paare.append(_freie_lzk_paar(student, e, b, nummer, thema, teil, verknuepft=True))
            continue
        if not thema:
            offen.append(f"{person}: {teil} am {wann} ohne Titel – online ein Thema eintragen")
            continue
        nummer = 2 if typ == "Aufbau" else 1
        hj = halbjahr_fuer_datum(datum) if datum else ""
        namensgleich = [b for b in student.bausteine
                        if not _ist_app_zeile(b) and _titel_norm(b.name) == _titel_norm(thema)]
        # Nur Bausteine, in die diese LZK passt: richtiges Halbjahr (oder keins), und
        # der Platz traegt keine andere, schon abgeschlossene LZK. Sonst lief eine neue
        # LZK in einen alten Baustein und ueberschrieb dessen Termin (die Note blieb).
        kandidaten = [b for b in namensgleich
                      if (id(b), nummer) in belegt or _platz_zustand(b, nummer, datum, hj)[0]]
        if len(kandidaten) > 1:
            # Gleicher Name in mehreren Halbjahren: das Halbjahr der LZK entscheidet,
            # sonst eine Zeile ohne Halbjahr. Bleibt es mehrdeutig, wird nichts geraten.
            passend = [b for b in kandidaten if b.halbjahr == hj] or [b for b in kandidaten if not b.halbjahr]
            kandidaten = passend if len(passend) == 1 else kandidaten
        if not kandidaten:
            app = any(_ist_app_zeile(b) and _titel_norm(b.name) == _titel_norm(thema)
                      for b in student.bausteine)
            offen.append(f"{person}: „{thema}“ ({teil}, {wann}) – "
                         + ("der gleichnamige Baustein ist belegt oder gehört zu einem anderen Halbjahr"
                            if namensgleich else
                            "so heißt nur die Lerntheken-Zeile" if app else "kein Baustein mit diesem Namen")
                         + " – beim Synchronisieren einen Baustein wählen")
            continue
        if len(kandidaten) > 1:
            offen.append(f"{person}: „{thema}“ ({teil}, {wann}) – mehrere Bausteine mit diesem Namen")
            continue
        b = kandidaten[0]
        schluessel = (id(b), nummer)
        if schluessel in belegt:
            offen.append(f"{person}: „{thema}“ ({teil}, {wann}) – LZK {nummer} dieses Bausteins "
                         f"gehört schon zu einer anderen LZK")
            continue
        # Zwei LZK fuer denselben Platz (z.B. nachgeschrieben): die juengste gilt.
        vorher = je_platz.get(schluessel)
        if vorher is not None:
            alt, neu = sorted((vorher, e), key=lambda x: _to_date(x.get("datum")) or date.min)
            offen.append(f"{person}: „{thema}“ ({teil}, {_fmt_kurz(_to_date(alt.get('datum')))}) – "
                         f"für diesen Platz gibt es eine neuere LZK")
            if neu is vorher:
                continue
            paare[:] = [x for x in paare if x["eintrag"] is not vorher]
        je_platz[schluessel] = e
        paare.append(_freie_lzk_paar(student, e, b, nummer, thema, teil))
    return paare, offen


# ----------------------------------------------------------------------
# Online-LZK einem Baustein zuordnen (2026-10-04)
# ----------------------------------------------------------------------
# Jede LZK aus OSKlar (mit Lerntheke oder frei), die noch zu keinem von Hand
# gepflegten Baustein gehoert, wird beim Synchronisieren mit einem VORSCHLAG
# angeboten; die Lernbegleitung waehlt den Baustein (oder legt einen neuen an).
# Danach haengt der LZK-Platz per Verknuepfung (lzk_online_N, die ID) an genau
# dieser LZK, und alle weiteren Abgleiche laufen ueber den Drei-Wege-Vergleich.
#
# Die Wahl merkt sich die Datei (Arbeitsstaende.lzk_ziele, je Lerntheke bzw.
# je Thema): wer "Wahrscheinlichkeit und Zufall" einmal "Glück & Zufall"
# zuordnet, bekommt das bei allen anderen als Vorschlag.

# Gemerkte Wahl "nie zuordnen" (die LZK bleiben, wo sie sind - Lerntheken-LZK in der App-Zeile).
LZK_ZIEL_NIE = "-"


def _name_norm(text) -> str:
    """Toleranter Namensvergleich fuer Vorschlaege: Gross/klein und Leerzeichen
    egal, "&" = "und", ein fuehrendes "Baustein " zaehlt nicht
    ("Baustein Kreise" = "Kreise")."""
    t = " ".join(str(text or "").lower().replace("&", " und ").split())
    if t.startswith("baustein "):
        t = t[len("baustein "):]
    return t


def lzk_online_alle(konto: dict) -> list:
    """Alle Mathe-LZK eines Kontos mit festem Termin (keine offene oder abgelehnte
    Anfrage), Datum und ID -- mit oder ohne Lerntheke."""
    return [e for e in (konto.get("lzk") or [])
            if e.get("id") and (e.get("fach") or FREIE_LZK_FACH) == FREIE_LZK_FACH
            and not e.get("anfrage") and e.get("datum")]


def lzk_platz(eintrag: dict) -> int:
    """LZK 1 = Basis (und alles ohne Typ), LZK 2 = Aufbau."""
    return 2 if eintrag.get("typ") == "Aufbau" else 1


def lzk_ziel_schluessel(eintrag: dict) -> str:
    """Unter welchem Schluessel sich die Wahl merkt: je Lerntheke bzw. je Thema."""
    if eintrag.get("lerntheke"):
        return "lt:" + str(eintrag["lerntheke"])
    return "thema:" + _name_norm(eintrag.get("thema"))


def lzk_neuer_name(eintrag: dict, titel_je_key=None) -> str:
    """Name fuer einen neu anzulegenden Baustein: der Lerntheken-Titel ohne
    "Baustein " davor ("Baustein Kreise" -> "Kreise") bzw. das Thema."""
    if eintrag.get("lerntheke"):
        t = ((titel_je_key or {}).get(eintrag["lerntheke"]) or str(eintrag["lerntheke"])).strip()
        if t.lower().startswith("baustein ") and t[len("baustein "):].strip():
            t = t[len("baustein "):].strip()
        return t
    return (eintrag.get("thema") or "").strip() or "LZK"


def _platz_zustand(b, nummer: int, datum, hj: str):
    """Passt diese LZK in diesen Platz? -> (ok, Beschreibung). Fuer die AUTOMATISCHEN
    Wege (Titel-Abgleich, Umziehen); was ein Mensch beim Zuordnen sieht und waehlt,
    beschreibt das strengere lzk_platz_wahl.

    Nicht, wenn der Baustein zu einem anderen Halbjahr gehoert, der Platz schon
    mit einer anderen LZK online verknuepft ist oder eine LZK aus einem ANDEREN
    Halbjahr traegt (Termin von dort, oder ein Ergebnis ohne Termin) - sonst lief
    eine neue LZK in einen alten Baustein, ueberschrieb dessen Termin, und das alte
    Ergebnis stand scheinbar bei der neuen. Ein anderer Termin im SELBEN Halbjahr
    gilt als dieselbe, verschobene LZK (Note und Ergebnis bleiben)."""
    d = _to_date(getattr(b, f"lzk_datum_{nummer}"))
    note = (getattr(b, f"lzk_note_{nummer}") or "").strip()
    erg = getattr(b, f"lzk_ergebnis_{nummer}") or ""
    link = getattr(b, f"lzk_online_{nummer}", None)
    belegt = f"belegt: {_fmt_kurz(d) or 'ohne Datum'}" + (f" · {note}" if note else "") \
        + (f" · {LZK_ERGEBNIS_TEXT.get(erg, erg)}" if erg else "")
    if link:
        return False, f"gehört zur LZK am {_fmt_kurz(_to_date(link.get('datum'))) or '?'}"
    # Ein Baustein aus einem frueheren Halbjahr mit LEEREM Platz bleibt moeglich: das
    # Thema laeuft weiter. Gesperrt ist nur ein Platz mit einer LZK von damals (unten).
    if d is None and not erg:
        # Die LZK-Note ist Freitext ("Teil 2 ueben") - ohne Termin und Ergebnis
        # blockiert sie den Platz nicht; die Vorschau zeigt sie aber.
        return True, ("frei" if not note else f"frei · Notiz: {note}")
    if d == datum:
        return True, "gleicher Termin"
    if d is not None and halbjahr_fuer_datum(d) == hj:
        return True, f"hier {_fmt_kurz(d)}, wird {_fmt_kurz(datum)}"
    return False, belegt


# Wie ein LZK-Platz zu einer LZK aus OSKlar steht - fuer die Frage beim Synchronisieren,
# an welche LZK eines Bausteins sie kommt (Nutzerwunsch 2026-11-04: jede LZK einzeln,
# Baustein UND LZK-Platz frei waehlbar):
#   "gleich"     derselbe Termin steht schon da - dieselbe LZK, sie wird nur verknuepft
#   "frei"       kein Termin, kein Ergebnis (eine Notiz ohne Termin blockiert nicht)
#   "verschoben" ein anderer, noch nicht geschriebener Termin im selben Halbjahr:
#                dieselbe LZK, nur verlegt - der Termin kommt von OSKlar
#   "belegt"     eine andere LZK (schon geschrieben, aus einem anderen Halbjahr, oder ein
#                Ergebnis ohne Termin) - waehlbar, ihr Stand wandert dann in die Bemerkung
#   "gesperrt"   schon mit einer anderen LZK aus OSKlar verknuepft - nicht waehlbar
LZK_PLATZ_PASST = ("gleich", "frei", "verschoben")


def lzk_platz_wahl(b, nummer: int, datum, hj: str):
    """-> (Zustand, Text) dieses Platzes fuer eine LZK am `datum` (Halbjahr `hj`), siehe
    oben. Strenger als _platz_zustand, das die automatischen Abgleiche weiter benutzen:
    eine schon geschriebene LZK im selben Halbjahr ist hier eine ANDERE LZK - sonst
    stuende ihr Ergebnis nachher bei der neuen und ginge beim naechsten Senden mit."""
    d = _to_date(getattr(b, f"lzk_datum_{nummer}"))
    erg = getattr(b, f"lzk_ergebnis_{nummer}") or ""
    note = (getattr(b, f"lzk_note_{nummer}") or "").strip()
    punkte = (getattr(b, f"lzk_punkte_{nummer}") or "").strip()
    link = getattr(b, f"lzk_online_{nummer}", None)
    if link:
        return "gesperrt", (f"gehört schon zur OSKlar-LZK am "
                            f"{_fmt_kurz(_to_date(link.get('datum'))) or '?'} – nicht möglich")
    if d is None and not erg:
        return "frei", "frei" + (f" (Notiz: {note})" if note else "")
    if d == datum:
        return "gleich", f"{_fmt_kurz(d)} – derselbe Termin, wird nur verknüpft"
    if d is not None and halbjahr_fuer_datum(d) == hj and not lzk_erledigt(b, nummer):
        return "verschoben", f"geplant {_fmt_kurz(d)} (noch nicht geschrieben) – wird {_fmt_kurz(datum)}"
    teile = [_fmt_kurz(d) or "ohne Datum"]
    if punkte:
        teile.append(f"{punkte}/{(getattr(b, f'lzk_max_{nummer}') or '').strip() or '?'} Punkte")
    if note:
        teile.append(f"Note {note}")
    if erg:
        teile.append(LZK_ERGEBNIS_TEXT.get(erg, erg))
    return "belegt", " · ".join(teile) + " – andere LZK: ihr Stand wandert in die Bemerkung"


def lzk_typ_platz(z: dict):
    """Basis-LZK gehoeren an LZK 1, Aufbau-LZK an LZK 2; LZK ohne Typ: None."""
    return {"Basis": 1, "Aufbau": 2}.get(z.get("typ"))


def lzk_platz_vorschlag(b, z: dict, vorgaben=None, streng: bool = False):
    """An welche LZK dieses Bausteins passt die LZK aus OSKlar? Derselbe Termin vor allem,
    dann Basis/Aufbau an ihren Platz, dann der erste passende Platz bis zur Anzahl LZK des
    Bausteins (hat ein Mensch den Baustein gewaehlt, auch dahinter). None = keiner passt.

    `streng` (Vorschlag ohne Zutun): Traegt der Baustein schon eine LZK aus einem anderen
    Halbjahr, zaehlt bei Basis/Aufbau nur ihr eigener Platz, bei LZK ohne Typ keiner -
    dann ist der Vorschlag ein neuer Baustein fuers Halbjahr (Nutzerwunsch 2026-10-04)."""
    datum, hj = z["datum"], z["halbjahr"]
    wahl = {nr: lzk_platz_wahl(b, nr, datum, hj)[0] for nr in LZK_NUMMERN}
    gleich = next((nr for nr in LZK_NUMMERN if wahl[nr] == "gleich"), None)
    if gleich:
        return gleich
    typ_platz = lzk_typ_platz(z)
    anzahl = list(range(1, lzk_anzahl(b, vorgaben) + 1))
    reihe = ([typ_platz] if typ_platz else []) + anzahl
    if streng:
        termine = (_to_date(getattr(b, f"lzk_datum_{nr}")) for nr in LZK_NUMMERN)
        if any(d is not None and halbjahr_fuer_datum(d) != hj for d in termine):
            reihe = [typ_platz] if typ_platz else []
    else:
        reihe += list(LZK_NUMMERN)
    return next((nr for nr in reihe if wahl[nr] in LZK_PLATZ_PASST), None)


def lzk_vorschlag(student, z: dict, ziele=None, vorgaben=None):
    """-> (Ziel, Platz): der vorgeschlagene Baustein und seine LZK fuer eine LZK aus OSKlar.

    Gesucht wird nach Namen - zuerst der gemerkten Wahl (`ziele`, je Lerntheke bzw.
    Thema), dann dem Thema, dann dem Lerntheken-Titel ("Baustein Kreise" -> "Kreise";
    Gross/klein, "&"/"und" egal). Unter gleichnamigen Bausteinen gewinnt der mit einem
    passenden Platz, der des Halbjahres vor einem ohne Halbjahr vor einem anderen. Gibt
    es den Namen nur ohne passenden Platz, ist der Vorschlag ein neuer Baustein fuers
    Halbjahr. Ohne jeden Treffer: die gemerkte Wahl als neuer Baustein, sonst (None, None).
    Ziel = ("baustein", b) | ("neu", name, halbjahr)."""
    hand = [b for b in student.bausteine if not _ist_app_zeile(b)]
    gemerkt = ((ziele or {}).get(z["schluessel"]) or {}).get("name")
    if gemerkt == LZK_ZIEL_NIE:
        gemerkt = None
    e = z["eintrag"]
    namen = [gemerkt, None if e.get("lerntheke") else e.get("thema"), z["neuer_name"]]
    neu_platz = lzk_typ_platz(z) or 1
    rang = {"gleich": 0, "frei": 1, "verschoben": 2}
    for name in namen:
        n = _name_norm(name)
        if not n:
            continue
        gleich = [b for b in hand if _name_norm(b.name) == n]
        if not gleich:
            continue
        moeglich = []
        for b in gleich:
            nr = lzk_platz_vorschlag(b, z, vorgaben, streng=True)
            if nr:
                hj_rang = 0 if b.halbjahr == z["halbjahr"] else (1 if not b.halbjahr else 2)
                zustand = lzk_platz_wahl(b, nr, z["datum"], z["halbjahr"])[0]
                moeglich.append((hj_rang, rang.get(zustand, 3), b, nr))
        if moeglich:
            moeglich.sort(key=lambda x: (x[0], x[1]))
            return ("baustein", moeglich[0][2]), moeglich[0][3]
        return ("neu", gleich[0].name, z["halbjahr"]), neu_platz
    if gemerkt:
        return ("neu", gemerkt, z["halbjahr"]), neu_platz
    return None, None


def lzk_zuordnungen(student, konto: dict, titel_je_key=None, ziele=None, vorgaben=None) -> list:
    """Online-LZK dieser Person, die noch zu keinem Baustein gehoeren - je eine
    mit Vorschlag. Gemerkt "nie zuordnen" faellt heraus.

    Je Eintrag ein dict: eintrag, nummer (Platz nach Typ: Basis 1, Aufbau 2, sonst 1 -
    dort steht eine Lerntheken-LZK in der App-Zeile), datum, halbjahr, ergebnis, typ,
    titel (wie online), schluessel, neuer_name, lerntheke, vorschlag (Ziel oder None) und
    platz (die vorgeschlagene LZK des Ziels), siehe lzk_vorschlag.
    Ziel = ("baustein", b) | ("neu", name, halbjahr) | ("nicht",) | ("nie",).
    """
    ziele = ziele or {}
    hand = [b for b in student.bausteine if not _ist_app_zeile(b)]
    verknuepft = {l["id"] for b in hand for l in lzk_links(b) if l and l.get("id")}
    # LZK eines hier entfernten Bausteins: das Synchronisieren bietet an, sie online zu loeschen.
    verknuepft |= {g.get("id") for g in getattr(student, "lzk_geloescht", None) or []}
    liste = []
    for e in sorted(lzk_online_alle(konto),
                    key=lambda x: (_to_date(x.get("datum")) or date.min, x.get("id") or 0)):
        if e.get("id") in verknuepft:
            continue
        schluessel = lzk_ziel_schluessel(e)
        if (ziele.get(schluessel) or {}).get("name") == LZK_ZIEL_NIE:
            continue
        datum = _to_date(e.get("datum"))
        z = {
            "eintrag": e, "nummer": lzk_platz(e), "datum": datum, "halbjahr": halbjahr_fuer_datum(datum),
            "ergebnis": lzk_ergebnis_von_server(e), "typ": e.get("typ") or "LZK",
            "titel": _lzk_online_titel(e, titel_je_key), "schluessel": schluessel,
            "neuer_name": lzk_neuer_name(e, titel_je_key), "lerntheke": bool(e.get("lerntheke")),
        }
        z["vorschlag"], z["platz"] = lzk_vorschlag(student, z, ziele, vorgaben)
        liste.append(z)
    return liste


def lzk_ziel_text(ziel) -> str:
    """Wie ein Ziel in der Vorschau heisst."""
    if not ziel:
        return "❓ bitte Baustein wählen"
    if ziel[0] == "baustein":
        b = ziel[1]
        return f"{b.name} ({b.halbjahr or 'ohne HJ'})"
    if ziel[0] == "neu":
        return f"＋ neuer Baustein „{ziel[1]}“ ({ziel[2]})"
    if ziel[0] == "nie":
        return "nie zuordnen"
    return "nicht zuordnen"


def lzk_baustein_optionen(student, z: dict) -> list:
    """Auswahl "In welchen Baustein?" fuer eine LZK: [(Text, Ziel)] - zuerst ein neuer
    Baustein (Name frei, Halbjahr der LZK), dann alle eigenen Bausteine der Person:
    gleichnamige zuerst, dann die des Halbjahres bzw. ohne Halbjahr, sonst nach Namen."""
    hand = [b for b in student.bausteine if not _ist_app_zeile(b)]
    namen = {_name_norm(z["neuer_name"]), _name_norm(z["titel"])}

    def rang(b):
        return (_name_norm(b.name) not in namen, b.halbjahr not in ("", z["halbjahr"]),
                (b.name or "").lower(), b.halbjahr or "")
    optionen = [(f"＋ Neuer Baustein (Halbjahr {z['halbjahr']}) …", ("neu", z["neuer_name"], z["halbjahr"]))]
    for b in sorted(hand, key=rang):
        teile = [b.halbjahr or "ohne HJ"] + ([b.status] if (b.status or "").strip() else [])
        optionen.append((f"{b.name} ({' · '.join(teile)})", ("baustein", b)))
    return optionen


def lzk_platz_optionen(b, z: dict, vorgaben=None, neuer_name=None) -> list:
    """Auswahl "An welche LZK?": [(Nummer, Zustand, Text)] fuer LZK 1 bis LZK_MAX. Ohne
    Baustein (b None: ein neuer namens `neuer_name`) sind alle frei. Plaetze hinter der
    Anzahl LZK des Bausteins heissen "zusaetzlich" - waehlt man einen, hat der Baustein
    danach so viele LZK."""
    anzahl = (lzk_anzahl(b, vorgaben) if b is not None
              else lzk_vorgabe(neuer_name or z.get("neuer_name") or "", vorgaben))
    optionen = []
    for nr in LZK_NUMMERN:
        zustand, text = lzk_platz_wahl(b, nr, z["datum"], z["halbjahr"]) if b is not None else ("frei", "frei")
        if nr > anzahl and zustand == "frei":
            text = f"frei – zusätzliche LZK (der Baustein hat dann {nr})"
        optionen.append((nr, zustand, text))
    return optionen


def lzk_stand_merken(student, ziele=None):
    """Alles, was lzk_zuordnen an einer Person aendern kann (ihre Bausteine samt Feldern,
    die gemerkten Ziele) - fuer "‹ Zurück" beim Zuordnen."""
    return (list(student.bausteine), [(b, dict(vars(b))) for b in student.bausteine],
            dict(ziele) if ziele is not None else None)


def lzk_stand_zuruecksetzen(student, ziele, stand):
    """Stellt den gemerkten Stand wieder her - dieselben Baustein-Objekte, nur ihre Felder
    zurueck; ein dabei neu angelegter Baustein ist wieder weg."""
    liste, felder, alte_ziele = stand
    student.bausteine[:] = liste
    for b, werte in felder:
        vars(b).clear()
        vars(b).update(werte)
    if ziele is not None and alte_ziele is not None:
        ziele.clear()
        ziele.update(alte_ziele)


class LzkFragen:
    """Der Ablauf "jede LZK einzeln fragen" beim Synchronisieren (Nutzerwunsch 2026-11-04),
    ohne Fenster - das Fenster (LzkZuordnenDialog) stellt nur dar.

    `fragen` = [(Person, Zuordnung aus lzk_zuordnungen)]. Jede Antwort wirkt SOFORT (die
    naechste Frage sieht schon den neuen Stand, etwa den eben angelegten Baustein);
    `zurueck()` nimmt die letzte Antwort wieder zurueck. Was "nie zuordnen" bekommen hat,
    wird bei den weiteren LZK derselben Lerntheke bzw. desselben Themas nicht mehr gefragt.
    `zeilen` ist der Bericht."""

    def __init__(self, fragen: list, ziele=None, vorgaben=None):
        self.fragen = list(fragen)
        self.ziele = ziele if ziele is not None else {}
        self.vorgaben = vorgaben
        self.zeilen = []
        self._verlauf = []          # (Index, Stand vorher oder None, Anzahl Berichtszeilen vorher)
        self.index = -1
        self.weiter()

    @property
    def fertig(self) -> bool:
        return self.index >= len(self.fragen)

    @property
    def geaendert(self) -> bool:
        return any(stand is not None for _, stand, _ in self._verlauf)

    @property
    def beantwortet(self) -> int:
        return len(self._verlauf)

    def aktuell(self):
        """(Person, Zuordnung) der laufenden Frage, oder None, wenn alles gefragt ist."""
        return None if self.fertig else self.fragen[self.index]

    def weiter(self):
        self.index += 1
        while not self.fertig:
            _, z = self.fragen[self.index]
            if (self.ziele.get(z["schluessel"]) or {}).get("name") != LZK_ZIEL_NIE:
                break
            self.index += 1

    def vorschlag(self):
        st, z = self.aktuell()
        return lzk_vorschlag(st, z, self.ziele, self.vorgaben)

    def _antwort(self, ziel, platz=None):
        st, z = self.aktuell()
        stand = lzk_stand_merken(st, self.ziele)
        zeile, _b = lzk_zuordnen(st, z, ziel, self.ziele, self.vorgaben, platz)   # ValueError: nichts geschehen
        self._verlauf.append((self.index, stand, len(self.zeilen)))
        self.zeilen.append(f"{st.voller_name} · {zeile}")
        self.weiter()

    def zuordnen(self, ziel, platz: int):
        """In diesen Baustein (("baustein", b) oder ("neu", Name, Halbjahr)) an LZK `platz`."""
        if not ziel or ziel[0] not in ("baustein", "neu"):
            raise ValueError("Bitte einen Baustein wählen.")
        if ziel[0] == "neu" and not (ziel[1] or "").strip():
            raise ValueError("Bitte einen Namen für den neuen Baustein eingeben.")
        if platz not in LZK_NUMMERN:
            raise ValueError("Bitte wählen, an welche LZK.")
        self._antwort(("neu", ziel[1].strip(), ziel[2]) if ziel[0] == "neu" else ziel, platz)

    def nie(self):
        """Diese Lerntheke bzw. dieses Thema nie zuordnen (gemerkt; vergessen geht ueber
        "Gemerkte LZK-Zuordnungen…")."""
        self._antwort(("nie",))

    def diesmal_nicht(self):
        self._verlauf.append((self.index, None, len(self.zeilen)))
        self.weiter()

    def zurueck(self) -> bool:
        """Die letzte Antwort zuruecknehmen und die Frage noch einmal stellen."""
        if not self._verlauf:
            return False
        index, stand, n = self._verlauf.pop()
        if stand is not None:
            lzk_stand_zuruecksetzen(self.fragen[index][0], self.ziele, stand)
        del self.zeilen[n:]
        self.index = index
        return True


def lzk_import_status(b, datum=None) -> bool:
    """Kommt eine LZK in einen Baustein, der noch "Ausstehend" ist, wird er "In
    Bearbeitung" (Nutzerwunsch 2026-10-04) - erst dann zaehlt sein Termin auch in der
    Fristen-Spalte (berechne_status sieht nur Bausteine "In Bearbeitung"). Hat er noch
    kein Halbjahr, bekommt er das der LZK. App-Zeilen fuehrt der Abruf selbst.
    True, wenn sich der Status geaendert hat."""
    if (b.status or "").strip() != "Ausstehend" or _ist_app_zeile(b):
        return False
    b.status = "In Bearbeitung"
    d = _to_date(datum)
    if d and not (b.halbjahr or "").strip():
        b.halbjahr = halbjahr_fuer_datum(d)
    bearbeitung_nachfuehren(b, "Ausstehend")
    return True


# Sind alle LZK eines Bausteins bestanden (so viele, wie er hat - lzk_anzahl), wechselt er
# auf "Abgeschlossen" (Nutzerwunsch 2026-10-31) - wenn gerade ein Ergebnis dazukam (im
# Formular, beim Abruf, beim Zuordnen) oder die Vorlage die Anzahl verkleinert hat, nie
# rueckwirkend beim Laden. Ist eine LZK "nicht bestanden", bleibt der Status; einen
# anderen Status als diese hier setzt nur der Mensch.
STATUS_VOR_ABSCHLUSS = ("", "Ausstehend", "In Bearbeitung")
LZK_BESTANDEN = ("0", "1", "2", "3")


def lzk_alle_bestanden(b, vorgaben=None) -> bool:
    """Hat der Baustein LZK, und sind alle bestanden (✓ oder Flammen)?"""
    anzahl = lzk_anzahl(b, vorgaben)
    return anzahl > 0 and all(getattr(b, f"lzk_ergebnis_{nr}") in LZK_BESTANDEN for nr in range(1, anzahl + 1))


def lzk_abschluss_faellig(b, vorgaben=None) -> bool:
    """Waere der Baustein jetzt abzuschliessen? Eigener Baustein, laeuft noch, alle LZK bestanden."""
    return (not _ist_app_zeile(b) and (b.status or "").strip() in STATUS_VOR_ABSCHLUSS
            and lzk_alle_bestanden(b, vorgaben))


def lzk_abschluss_status(b, vorgaben=None) -> bool:
    """Setzt einen faelligen Baustein auf "Abgeschlossen"; ohne Halbjahr bekommt er das
    seiner letzten LZK. True, wenn sich der Status geaendert hat."""
    if not lzk_abschluss_faellig(b, vorgaben):
        return False
    vorher, b.status = b.status, "Abgeschlossen"
    if not (b.halbjahr or "").strip():
        termine = [d for d in (_to_date(getattr(b, f"lzk_datum_{nr}")) for nr in LZK_NUMMERN) if d]
        b.halbjahr = halbjahr_fuer_datum(max(termine) if termine else None)
    bearbeitung_nachfuehren(b, vorher)
    return True


def lzk_zuordnen(student, z: dict, ziel, ziele=None, vorgaben=None, platz=None):
    """Traegt die LZK in den gewaehlten Baustein an LZK `platz` ein (ohne: der Vorschlag
    z["platz"], sonst der Platz nach Typ) und verknuepft den Platz.

    Stand dort eine ANDERE LZK (lzk_platz_wahl: "belegt"), wandert sie in die Bemerkung
    des Bausteins - verloren geht nichts. Ein Platz, der schon mit einer anderen LZK aus
    OSKlar verknuepft ist, wird nicht angetastet (ValueError, nichts geaendert). Bei einer
    Lerntheken-LZK zieht, was in der App-Zeile zu ihr stand (Note, Bemerkung, Ergebnis,
    Punkte), mit um; die App-Zeile gibt ihren Platz frei. Sind beide Seiten verschieden
    bewertet, gewinnt keine still: der naechste Abgleich meldet "beide geaendert". Die
    Wahl merkt sich `ziele` (je Lerntheke bzw. Thema). Kommt ein Ergebnis dazu und sind
    damit alle LZK bestanden, wird der Baustein "Abgeschlossen" (`vorgaben`: Anzahl LZK
    laut Vorlage). Rueckgabe: (Zeile fuer den Bericht, Ziel-Baustein oder None bei "nie")."""
    e, quelle, datum = z["eintrag"], z["nummer"], z["datum"]
    nummer = platz or z.get("platz") or quelle
    if ziel[0] == "nie":
        if ziele is not None:
            ziele[z["schluessel"]] = {"name": LZK_ZIEL_NIE, "titel": z["titel"]}
        return f"„{z['titel']}“: nie zuordnen", None
    b = Baustein(name=ziel[1], status="In Bearbeitung", halbjahr=ziel[2]) if ziel[0] == "neu" else ziel[1]
    zustand, beschreibung = lzk_platz_wahl(b, nummer, datum, z["halbjahr"])
    if zustand == "gesperrt":
        raise ValueError(f"LZK {nummer} von „{b.name}“ {beschreibung}.")
    if ziel[0] == "neu":
        bearbeitung_nachfuehren(b, "")
        student.bausteine.append(b)
    ergebnisse_vorher = [getattr(b, f"lzk_ergebnis_{nr}") for nr in LZK_NUMMERN]
    alt_d = _to_date(getattr(b, f"lzk_datum_{nummer}"))
    alt = {f: (getattr(b, f"lzk_{f}_{nummer}") or "") for f in ("note", "bem", "ergebnis", "punkte", "max")}
    if zustand == "belegt":
        teile = [f"LZK {nummer} vorher: {_fmt_kurz(alt_d) or 'ohne Datum'}"]
        if alt["note"].strip():
            teile.append(f"Note {alt['note'].strip()}")
        if alt["punkte"].strip() or alt["max"].strip():
            teile.append(f"{alt['punkte'].strip() or '?'}/{alt['max'].strip() or '?'} Punkte")
        if alt["ergebnis"]:
            teile.append(LZK_ERGEBNIS_TEXT.get(alt["ergebnis"], alt["ergebnis"]))
        if alt["bem"].strip():
            teile.append(" / ".join(z_.strip() for z_ in alt["bem"].splitlines() if z_.strip()))
        b.bemerkung = ((b.bemerkung or "").rstrip() + "\n" if (b.bemerkung or "").strip() else "") \
            + " · ".join(teile)
        for f in alt:
            setattr(b, f"lzk_{f}_{nummer}", "")
    setattr(b, f"lzk_datum_{nummer}", datum)
    # Lerntheken-LZK: der Platz der App-Zeile (nach Typ) gehoert jetzt dem Baustein.
    if e.get("lerntheke"):
        for app in student.bausteine:
            if not _ist_app_zeile(app) or _titel_norm(app.name) != _titel_norm(z["titel"]):
                continue
            for f in ("note", "bem", "ergebnis", "punkte", "max"):
                wert = getattr(app, f"lzk_{f}_{quelle}") or ""
                if wert and not getattr(b, f"lzk_{f}_{nummer}"):
                    setattr(b, f"lzk_{f}_{nummer}", wert)
                setattr(app, f"lzk_{f}_{quelle}", "")
            setattr(app, f"lzk_datum_{quelle}", None)
    link = lzk_verknuepfung(e)
    hier_e = getattr(b, f"lzk_ergebnis_{nummer}") or ""
    konflikt = ""
    if z["ergebnis"] and not hier_e:
        setattr(b, f"lzk_ergebnis_{nummer}", z["ergebnis"])
    elif z["ergebnis"] and hier_e != z["ergebnis"]:
        # Hier anders bewertet als online: als gemeinsamer Stand gilt "nicht bewertet" -
        # dann sieht der Abgleich beide Seiten geaendert und fragt, statt eine zu ueberschreiben.
        link["ergebnis"] = ""
        konflikt = (f" – Ergebnis hier {LZK_ERGEBNIS_TEXT.get(hier_e, hier_e)}, online "
                    f"{LZK_ERGEBNIS_TEXT.get(z['ergebnis'], z['ergebnis'])}: bitte klären")
    setattr(b, f"lzk_online_{nummer}", link)
    status_neu = "In Bearbeitung" if lzk_import_status(b, datum) else ""
    if ([getattr(b, f"lzk_ergebnis_{nr}") for nr in LZK_NUMMERN] != ergebnisse_vorher
            and lzk_abschluss_status(b, vorgaben)):
        status_neu = "Abgeschlossen"
    if ziele is not None:
        ziele[z["schluessel"]] = {"name": b.name, "titel": z["titel"]}
    return (f"„{z['titel']}“ {z['typ']}-LZK {_fmt_kurz(datum)} → {b.name} ({b.halbjahr or 'ohne HJ'}), "
            f"LZK {nummer}" + (" – neuer Baustein" if ziel[0] == "neu" else "")
            + (" – alter Stand in der Bemerkung" if zustand == "belegt" else "")
            + (f" – jetzt „{status_neu}“" if status_neu else "") + konflikt), b


def lzk_falsches_halbjahr(student) -> list:
    """Verknuepfte Plaetze, deren LZK in ein anderes Halbjahr faellt als ihr Baustein
    UND an denen noch Spuren einer frueheren LZK stehen (Note, oder ein Ergebnis, das
    nicht zur verknuepften LZK gehoert) - so kam etwa eine neue LZK in einen alten
    Baustein und ueberschrieb dessen Termin. Ein weiterlaufendes Thema (leerer Platz,
    jetzt mit der neuen LZK) ist kein Fall."""
    treffer = []
    for b in student.bausteine:
        if _ist_app_zeile(b) or not b.halbjahr:
            continue
        for nummer in LZK_NUMMERN:
            link = getattr(b, f"lzk_online_{nummer}", None)
            d = _to_date((link or {}).get("datum"))
            spuren = ((getattr(b, f"lzk_note_{nummer}") or "").strip()
                      or (getattr(b, f"lzk_punkte_{nummer}", "") or "").strip()
                      or _alte_note_in(getattr(b, f"lzk_bem_{nummer}", ""))
                      or (getattr(b, f"lzk_ergebnis_{nummer}") or "") not in ("", (link or {}).get("ergebnis") or ""))
            if d and halbjahr_fuer_datum(d) != b.halbjahr and spuren:
                treffer.append({"baustein": b, "nummer": nummer, "datum": d,
                                "halbjahr": halbjahr_fuer_datum(d)})
    return treffer


def lzk_umziehen(student, t: dict) -> str:
    """Zieht eine verknuepfte LZK aus einem Baustein des falschen Halbjahres in den
    gleichnamigen Baustein ihres Halbjahres (neu, wenn es keinen mit freiem Platz
    gibt). Note und Bemerkung bleiben, wo sie sind: sie gehoeren zur frueheren LZK."""
    alt, nummer, d, hj = t["baustein"], t["nummer"], t["datum"], t["halbjahr"]
    link = getattr(alt, f"lzk_online_{nummer}")
    ziel = next((b for b in student.bausteine
                 if not _ist_app_zeile(b) and b is not alt and b.halbjahr == hj
                 and _name_norm(b.name) == _name_norm(alt.name)
                 and _platz_zustand(b, nummer, d, hj)[0]), None)
    neu = ziel is None
    if neu:
        ziel = Baustein(name=alt.name, status="In Bearbeitung", halbjahr=hj)
        bearbeitung_nachfuehren(ziel, "")
        student.bausteine.append(ziel)
    setattr(ziel, f"lzk_datum_{nummer}", d)
    erg = getattr(alt, f"lzk_ergebnis_{nummer}") or ""
    if erg and erg == (link or {}).get("ergebnis"):
        setattr(ziel, f"lzk_ergebnis_{nummer}", erg)
        setattr(alt, f"lzk_ergebnis_{nummer}", "")
    setattr(ziel, f"lzk_online_{nummer}", link)
    lzk_import_status(ziel, d)
    setattr(alt, f"lzk_datum_{nummer}", None)
    setattr(alt, f"lzk_online_{nummer}", None)
    rest = any((getattr(alt, f"lzk_{f}_{nummer}") or "").strip()
               for f in ("note", "bem", "ergebnis", "punkte", "max"))
    if rest:
        alt.bemerkung = ((alt.bemerkung or "").rstrip() + "\n" if (alt.bemerkung or "").strip() else "") \
            + (f"LZK {nummer}: die LZK vom {_fmt_kurz(d)} gehörte ins Halbjahr {hj} und steht jetzt "
               f"in „{ziel.name}“ ({hj}). Das Datum der früheren LZK hier bitte nachtragen.")
    return (f"{alt.name} ({alt.halbjahr}) LZK {nummer} am {_fmt_kurz(d)} → "
            + ("neuer Baustein" if neu else "Baustein") + f" „{ziel.name}“ ({hj})")


# Wechselt ein Baustein auf einen dieser Zustaende, gehoert er ins laufende Halbjahr.
STATUS_MIT_HALBJAHR = ("In Bearbeitung", "Abgeschlossen")


def hj_nach_statuswechsel(status_vorher: str, status_neu: str, hj_vorher: str, hj_feld: str,
                          hj_auto: Optional[str], heute: Optional[date] = None):
    """Halbjahr-Feld im Baustein-Formular nach einer Statusaenderung -> (feld, auto).

    Wechsel auf "In Bearbeitung"/"Abgeschlossen": das laufende Halbjahr, sofern
    das Feld noch den alten (oder zuvor automatisch gesetzten) Wert hat - eine
    eigene Eingabe wird nie ueberschrieben. Zurueck zum alten Status: der alte
    Wert kehrt zurueck, wenn das Feld noch den automatischen traegt. `auto` ist
    der zuletzt automatisch gesetzte Wert (None = keiner)."""
    if status_neu in STATUS_MIT_HALBJAHR and status_neu != status_vorher:
        ziel = halbjahr_fuer_datum(heute)
        if hj_feld in (hj_vorher, hj_auto or ""):
            return ziel, (ziel if ziel != hj_vorher else hj_auto)
        return hj_feld, hj_auto
    if hj_auto is not None and hj_feld == hj_auto:
        return hj_vorher, None
    return hj_feld, hj_auto


# Beginn und Ende der Bearbeitung (Nutzerwunsch 2026-11-09): der Wechsel auf "In
# Bearbeitung" setzt den Beginn, der auf einen dieser Zustaende das Ende.
STATUS_BEGINN = "In Bearbeitung"
STATUS_ENDE = ("Abgeschlossen", "Nicht bestanden")


def bearbeitung_nach_statuswechsel(status_vorher: str, status_neu: str, beginn, ende,
                                   halbjahr: str = "", heute: Optional[date] = None):
    """Beginn und Ende der Bearbeitung nach einem Wechsel von `status_vorher` auf
    `status_neu` -> (beginn, ende); `beginn` und `ende` sind die Werte vor dem Wechsel.

    Auf "In Bearbeitung": Beginn heute, wenn noch keiner steht (ein frueherer bleibt),
    ein Ende faellt weg - der Baustein laeuft wieder. Auf "Abgeschlossen" oder "Nicht
    bestanden" (von einem anderen Zustand): Ende heute, wenn noch keins steht. Sonst
    bleibt beides. Heute ist nur ein sinnvoller Tag, wenn der Baustein im laufenden
    Halbjahr steht (oder in keinem): wird ein frueheres Halbjahr nachgetragen, bleibt
    der Tag offen statt falsch."""
    status_vorher, status_neu = (status_vorher or "").strip(), (status_neu or "").strip()
    if status_neu == status_vorher:
        return beginn, ende
    heute = heute or date.today()
    hj = (halbjahr or "").strip()
    tag = heute if not hj or hj == halbjahr_fuer_datum(heute) else None
    if status_neu == STATUS_BEGINN:
        return beginn or tag, None
    if status_neu in STATUS_ENDE and status_vorher not in STATUS_ENDE:
        return beginn, ende or tag
    return beginn, ende


def bearbeitung_nachfuehren(b, status_vorher: str, heute: Optional[date] = None):
    """Beginn und Ende am Baustein nach einem Statuswechsel nachfuehren - fuer die
    automatischen Wege (LZK zugeordnet, alle LZK bestanden, umgezogen)."""
    b.beginn, b.ende = bearbeitung_nach_statuswechsel(status_vorher, b.status, b.beginn, b.ende,
                                                       b.halbjahr, heute)


def status_wechseln(b, neu: str, verlauf: Optional[list] = None, heute: Optional[date] = None) -> list:
    """Status ohne Formular wechseln (Rechtsklick in der Bausteintabelle, Nutzerwunsch
    2026-11-09) - mit denselben Folgen wie im Formular: das Halbjahr folgt dem Status
    (hj_nach_statuswechsel; nicht bei App-Zeilen - der Abruf findet sie ueber ihr
    Halbjahr wieder, sonst stuende eine zweite da), Beginn und Ende der Bearbeitung
    ebenso (bearbeitung_nach_statuswechsel).

    `verlauf` ist, was der vorige Wechsel an diesem Baustein zurueckgab. Geht es auf den
    Status vor dem letzten Wechsel zurueck und steht der Baustein noch so da, wie ihn
    dieser hinterlassen hat, kehren auch Halbjahr, Beginn und Ende zurueck - ein
    Fehlklick kostet nichts. Rueckgabe: der Verlauf fuer den naechsten Wechsel."""
    def stand():
        return (b.status or "", b.halbjahr or "", b.beginn, b.ende)
    jetzt = stand()
    verlauf = list(verlauf or [])
    if verlauf and verlauf[-1][1] != jetzt:
        verlauf = []                    # seither anders geaendert (Formular, Abruf ...)
    if verlauf and (neu or "").strip() == verlauf[-1][0][0].strip():
        b.status, b.halbjahr, b.beginn, b.ende = verlauf.pop()[0]
        return verlauf
    status0, hj0, beginn0, ende0 = jetzt
    hj = hj0
    if not _ist_app_zeile(b):
        feld = hj_nach_statuswechsel(status0, neu, hj0.strip(), hj0.strip(), None, heute)[0]
        hj = hj0 if feld == hj0.strip() else feld
    b.status, b.halbjahr = neu, hj
    b.beginn, b.ende = bearbeitung_nach_statuswechsel(status0, neu, beginn0, ende0, hj, heute)
    return verlauf + [(jetzt, stand())]


def _dauer_text(tage: int) -> str:
    if tage == 1:
        return "1 Tag"
    return f"{tage} Tage" + (f" ≈ {round(tage / 7)} Wochen" if tage >= 14 else "")


def bearbeitung_text(b, heute: Optional[date] = None) -> str:
    """Beginn, Ende und Dauer der Bearbeitung in Worten ("" ohne Angaben)."""
    beginn, ende = _to_date(getattr(b, "beginn", None)), _to_date(getattr(b, "ende", None))
    if beginn and ende:
        tage = (ende - beginn).days
        dauer = "" if tage < 0 else " (am selben Tag)" if tage == 0 else f" ({_dauer_text(tage)})"
        return f"bearbeitet {_fmt_kurz(beginn)} – {_fmt_kurz(ende)}{dauer}"
    if beginn and (b.status or "").strip() == STATUS_BEGINN:
        tage = ((heute or date.today()) - beginn).days
        if tage == 0:
            return f"seit heute ({_fmt_kurz(beginn)})"
        return f"seit {_fmt_kurz(beginn)}" + (f" (bisher {_dauer_text(tage)})" if tage > 0 else "")
    if beginn:
        return f"begonnen am {_fmt_kurz(beginn)}"
    if ende:
        return f"beendet am {_fmt_kurz(ende)}"
    return ""


def status_mit_bearbeitung(b, heute: Optional[date] = None) -> str:
    """Status mit Beginn, Ende und Dauer: "In Bearbeitung seit 09.11.2026 (bisher 12 Tage)",
    "Abgeschlossen, bearbeitet 09.11.2026 – 02.12.2026 (23 Tage ≈ 3 Wochen)"."""
    status, zeit = (b.status or "").strip(), bearbeitung_text(b, heute)
    if not zeit:
        return status
    return f"{status} {zeit}" if zeit.startswith("seit") else f"{status}, {zeit}"


def lt_freie_lzk_senden(student, konto: dict, heute: Optional[date] = None, titel_je_key=None):
    """LZK-Termine aus VON HAND gepflegten Bausteinen, die online fehlen oder hier
    geaendert wurden -- als freie Mathe-LZK: Thema = Baustein-Name, LZK 1 = Basis,
    LZK 2 = Aufbau, LZK 3 und 4 ohne Typ ("LZK"; zugeordnet bleiben sie ueber die
    Verknuepfung, die das Anlegen setzt).

    Nur die Richtung Liste -> Server, und nur, was HIER geaendert wurde: jeder Platz
    merkt sich den zuletzt abgeglichenen Stand (lzk_online_N). Hat sich seither nur
    online etwas getan (verschoben, bewertet), bleibt es online unangetastet und
    wird gemeldet -- hereingeholt wird es beim Abruf (lt_freie_lzk_uebernehmen);
    haben sich beide Seiten verschieden geaendert, entscheidet der Mensch
    ("Freie Mathe-LZK zuordnen…"). Online geloescht wird nie etwas, und ein leeres
    Feld hier ueberschreibt nichts - mit einer Ausnahme: ein HIER zurueckgenommenes
    Ergebnis (etwa fuers Nachschreiben) stellt die LZK online wieder auf "ausstehend"
    (Nutzerwunsch 2026-11-04). Das ist sicher, weil die Verknuepfung zeigt, dass
    online noch der gemeinsame Stand steht.

    Neu angelegt wird, was ansteht (ab heute) oder hier schon ein Ergebnis hat --
    vergangene Termine ohne Ergebnis nicht, sonst stuenden online auf einen Schlag
    lauter alte LZK "zu bewerten" da. Ebenso wenig, wenn online zu diesem Baustein
    eine Anfrage offen ist oder am selben Tag schon eine Mathe-LZK steht (etwa die
    Lerntheken-LZK): dieselbe LZK stuende sonst zweimal im Kalender.

    Rueckgabe (auftraege, uebersprungen, vergangen):
      auftraege -- dicts mit "art": "anlegen" | "aendern" | "verknuepfen" (nur hier:
        die gemerkte Verknuepfung setzen, nachziehen oder loesen) und "link" (so
        soll sie nach Erfolg lauten)
      uebersprungen -- {"person", "titel", "typ", "grund"} wie bei lt_lzk_aenderungen
      vergangen -- vergangene Termine DIESES Halbjahres ohne Ergebnis, die online
        fehlen und deshalb nicht angelegt werden
    """
    heute = heute or date.today()
    hj_heute = halbjahr_fuer_datum(heute)
    person, alias, user_id = student.voller_name, student.alias.strip().lower(), konto.get("id")
    paare, _offen = lt_freie_lzk_abgleich(student, konto)
    je_platz = {(id(p["baustein"]), p["nummer"]): p for p in paare}
    mathe = [e for e in (konto.get("lzk") or [])
             if (e.get("fach") or FREIE_LZK_FACH) == FREIE_LZK_FACH and e.get("anfrage") != "abgelehnt"]
    # LZK, die schon zu einem Platz dieser Person gehoeren, sind keine Dubletten.
    eigene = {p["id"] for p in paare}
    for b in student.bausteine:
        if not _ist_app_zeile(b):
            eigene |= {l["id"] for l in lzk_links(b) if l}
    txt = lambda w: LZK_ERGEBNIS_TEXT.get(w, w) if w else "nicht bewertet"
    zuordnen = "über „Einzelne Schritte → Freie Mathe-LZK zuordnen…“"
    abruf = "„⟳ Synchronisieren“ („Ergebnisse abrufen…“) übernimmt das"
    auftraege, uebersprungen, vergangen = [], [], 0
    online_je_id = {e.get("id"): e for e in konto.get("lzk") or [] if e.get("id")}
    link_zahl = {}
    for bb in student.bausteine:
        if not _ist_app_zeile(bb):
            for l in lzk_links(bb):
                if l and l.get("id"):
                    link_zahl[l["id"]] = link_zahl.get(l["id"], 0) + 1

    for b in student.bausteine:
        if _ist_app_zeile(b) or not (b.name or "").strip():
            continue
        for nummer in LZK_NUMMERN:
            typ = LZK_TYP_JE_NUMMER.get(nummer, "LZK")
            lok_d = _to_date(getattr(b, f"lzk_datum_{nummer}"))
            lok_e = getattr(b, f"lzk_ergebnis_{nummer}") or ""
            link = getattr(b, f"lzk_online_{nummer}", None)
            kopf = {"person": person, "alias": alias, "user_id": user_id, "baustein": b,
                    "nummer": nummer, "titel": b.name.strip(), "typ": typ}

            def melde(grund, **mehr):
                # `mehr`: beim Loeschen ("loeschen": "hier"/"online") alles, was das
                # Synchronisieren fuer seinen Posten braucht (Nutzerwunsch 2026-12-09).
                uebersprungen.append({"person": person, "titel": b.name, "typ": typ, "grund": grund, **mehr})

            p = je_platz.get((id(b), nummer))
            if p is not None:
                e, on_d, on_e = p["eintrag"], p["online_datum"], p["online_erg"]
                if p["link"] is None:
                    # Ueber den Titel gefunden, noch nicht verknuepft.
                    if lok_d is None:
                        continue      # hier kein Termin -- uebernehmen geht ueber "zuordnen"
                    if lok_d != on_d:
                        melde(f"online am {_fmt_kurz(on_d)}, hier {_fmt_kurz(lok_d)} – {zuordnen} klären")
                        continue
                    # Derselbe Tag: dieselbe LZK. "Nicht bewertet" ist der gemeinsame Ausgangsstand.
                    link = {"id": e.get("id"), "datum": _iso(lok_d), "ergebnis": ""}
                basis_d, basis_e = _to_date(link.get("datum")), link.get("ergebnis") or ""
                danach, felder = dict(link), {}
                # Datum
                if lok_d != basis_d and on_d == basis_d:
                    if lok_d is None:
                        if on_e == basis_e:
                            # Hier geloescht, online unveraendert: online loeschen bietet das
                            # Synchronisieren an. Ein hier mit zurueckgenommenes Ergebnis geht
                            # vorher NICHT als "ausstehend" hinaus (die Flammen blieben sonst weg,
                            # auch wenn das Loeschen dann nicht angehakt wird).
                            melde("hier gelöscht – online löschen über „⟳ Synchronisieren“",
                                  loeschen="online", baustein=b, nummer=nummer, id=e.get("id"),
                                  user_id=user_id, datum=on_d, online_erg=on_e, student=student)
                        else:
                            melde(f"hier kein Termin mehr, online inzwischen bewertet ({txt(on_e)}) – "
                                  f"in OSKlar klären")
                        continue
                    else:
                        felder["datum"] = lok_d
                        danach["datum"] = _iso(lok_d)
                elif lok_d == basis_d and on_d != basis_d:
                    melde(f"online auf {_fmt_kurz(on_d)} verschoben – {abruf}")
                elif lok_d != basis_d:
                    if lok_d == on_d:
                        danach["datum"] = _iso(lok_d)
                    else:
                        melde(f"hier {_fmt_kurz(lok_d) or 'kein Termin'}, online {_fmt_kurz(on_d)} – "
                              f"beide geändert, {zuordnen} klären")
                # Ergebnis
                if lok_e != basis_e and on_e == basis_e:
                    # Hier zurueckgenommen -> online wieder "ausstehend" (siehe oben).
                    felder["status"], felder["pokale"] = lzk_ergebnis_zum_server(lok_e) or ("ausstehend", 0)
                    danach["ergebnis"] = lok_e
                elif lok_e == basis_e and on_e != basis_e:
                    melde(f"online bewertet ({txt(on_e)}) – {abruf}" if on_e else
                          f"online nicht mehr bewertet – hier bleibt {txt(lok_e)}")
                elif lok_e != basis_e:
                    if lok_e == on_e:
                        danach["ergebnis"] = lok_e
                    else:
                        melde(f"Ergebnis hier {txt(lok_e)}, online {txt(on_e)} – beide geändert, {zuordnen} klären")
                if felder:
                    auftraege.append({**kopf, "art": "aendern", "id": e.get("id"), "felder": felder,
                                      "alt": on_d, "neu": felder.get("datum", on_d),
                                      "alt_erg": on_e, "neu_erg": danach["ergebnis"], "link": danach})
                elif danach != getattr(b, f"lzk_online_{nummer}", None):
                    auftraege.append({**kopf, "art": "verknuepfen", "link": danach})
                continue

            # Online (noch) keine LZK fuer diesen Platz.
            if link:
                if lok_d is None:
                    # Online weg und hier kein Termin: die Verknuepfung hat ausgedient.
                    auftraege.append({**kopf, "art": "verknuepfen", "link": None})
                    continue
                if lok_d == _to_date(link.get("datum")):
                    if link.get("id") in online_je_id:
                        # Online noch da, aber keinem Platz zuzuordnen - mit mehreren Bausteinen
                        # verknuepft (meldet das Synchronisieren eigens) oder kein fester Termin mehr.
                        if link_zahl.get(link.get("id"), 0) < 2:
                            melde(f"online kein fester Termin mehr – hier steht noch {_fmt_kurz(lok_d)}")
                        continue
                    melde("online gelöscht – hier löschen über „⟳ Synchronisieren“",
                          loeschen="hier", baustein=b, nummer=nummer, datum=lok_d,
                          verlust=lzk_verlust(b, nummer), student=student)
                    continue
                # Hier neu terminiert: das ist eine neue LZK.
            if lok_d is None:
                if lok_e:
                    melde("Ergebnis ohne LZK-Datum – ohne Datum lässt sich online nichts anlegen")
                continue
            if lok_d < heute and not lok_e:
                if halbjahr_fuer_datum(lok_d) == hj_heute:
                    vergangen += 1
                continue
            anfrage = next((e for e in mathe if not e.get("lerntheke") and e.get("anfrage") == "offen"
                            and _titel_norm(e.get("thema")) == _titel_norm(b.name)
                            and (2 if e.get("typ") == "Aufbau" else 1) == nummer), None)
            if anfrage:
                melde(f"online angefragt ({_fmt_kurz(anfrage.get('datum')) or 'ohne Datum'}) – "
                      f"erst in OSKlar entscheiden")
                continue
            gleicher_tag = next((e for e in mathe if e.get("id") not in eigene
                                 and _to_date(e.get("datum")) == lok_d), None)
            if gleicher_tag:
                wie = ", angefragt" if gleicher_tag.get("anfrage") else ""
                melde(f"am {_fmt_kurz(lok_d)} steht online schon eine Mathe-LZK "
                      f"(„{_lzk_online_titel(gleicher_tag, titel_je_key)}“{wie}) – nicht doppelt angelegt")
                continue
            auftraege.append({**kopf, "art": "anlegen", "alt": None, "neu": lok_d,
                              "alt_erg": "", "neu_erg": lok_e})

    # LZK hier entfernter Bausteine: online loeschen anbieten, solange sie dort unveraendert
    # stehen (sonst raeumt lzk_geloescht_bereinigen sie beim Synchronisieren weg).
    for g in getattr(student, "lzk_geloescht", None) or []:
        e = online_je_id.get(g.get("id"))
        if not _geloescht_unveraendert(g, e):
            continue
        uebersprungen.append({"person": person, "titel": g.get("titel") or "LZK",
                              "typ": LZK_TYP_JE_NUMMER.get(g.get("nummer"), "LZK"),
                              "grund": "Baustein hier entfernt – online löschen über „⟳ Synchronisieren“",
                              "loeschen": "online", "baustein": None, "nummer": g.get("nummer"),
                              "id": g.get("id"), "user_id": user_id, "datum": _to_date(e.get("datum")),
                              "online_erg": lzk_ergebnis_von_server(e), "geloescht": g, "student": student})
    return auftraege, uebersprungen, vergangen


def lt_freie_lzk_uebernehmen(student, konto: dict, vorgaben=None):
    """Beim Abruf: was an VERKNUEPFTEN freien Mathe-LZK nur online geaendert wurde
    (verschoben, bewertet), kommt in den Baustein -- ohne Rueckfrage.

    Je Feld nur, wenn es HIER seit dem letzten Abgleich unveraendert ist: dann ist
    der Stand online der neuere. Wurde hier ebenfalls geaendert, bleibt beides
    stehen ("Freie Mathe-LZK zuordnen…" entscheidet); nur hier Geaendertes schickt
    das Senden hinaus. Leeres ueberschreibt nichts: nimmt jemand online die
    Bewertung zurueck, bleibt sie hier stehen und wird gemeldet. Nicht verknuepfte
    LZK ordnet der Abruf weiterhin NICHT selbst zu. Kommt ein Ergebnis herein und sind
    damit alle LZK des Bausteins bestanden, wird er "Abgeschlossen" (`vorgaben`: Anzahl
    LZK laut Vorlage).

    Rueckgabe (uebernommen, gemeldet): Zeilen fuer den Bericht.
    """
    txt = lambda w: LZK_ERGEBNIS_TEXT.get(w, w) if w else "nicht bewertet"
    uebernommen, gemeldet = [], []
    paare, _offen = lt_freie_lzk_abgleich(student, konto)
    for p in paare:
        link = p["link"]
        if not link:
            continue
        b, nummer = p["baustein"], p["nummer"]
        basis_d, basis_e = _to_date(link.get("datum")), link.get("ergebnis") or ""
        lok_d, lok_e = _to_date(p["hier_datum"]), p["hier_erg"]
        on_d, on_e = p["online_datum"], p["online_erg"]
        wo = f"{p['person']} · {b.name} (LZK {nummer})"
        danach, teile = dict(link), []
        if on_d != lok_d:
            if lok_d == basis_d and on_d is not None:
                setattr(b, f"lzk_datum_{nummer}", on_d)
                danach["datum"] = _iso(on_d)
                teile.append(f"Datum {_fmt_kurz(lok_d) or '–'} → {_fmt_kurz(on_d)}")
        elif on_d != basis_d:
            danach["datum"] = _iso(on_d)          # beide Seiten gleich geaendert
        if on_e != lok_e:
            if lok_e == basis_e:
                if on_e:
                    setattr(b, f"lzk_ergebnis_{nummer}", on_e)
                    danach["ergebnis"] = on_e
                    teile.append(f"Ergebnis {txt(lok_e)} → {txt(on_e)}")
                else:
                    gemeldet.append(f"{wo}: online nicht mehr bewertet – hier bleibt {txt(lok_e)}")
        elif on_e != basis_e:
            danach["ergebnis"] = on_e
        if danach != link:
            setattr(b, f"lzk_online_{nummer}", danach)
        if teile:
            in_bearbeitung = lzk_import_status(b, on_d or lok_d)
            if getattr(b, f"lzk_ergebnis_{nummer}") != lok_e and lzk_abschluss_status(b, vorgaben):
                teile.append("Status jetzt „Abgeschlossen“")
            elif in_bearbeitung:
                teile.append("Status jetzt „In Bearbeitung“")
            uebernommen.append(f"{wo}: " + ", ".join(teile))
    return uebernommen, gemeldet


def lt_lzk_aenderungen(student, konto: dict, titel_je_key: dict):
    """Vergleicht die LZK-Termine einer Person mit dem Stand auf dem Server.

    Betrachtet werden nur Bausteinzeilen, die aus der Lerntheken-App stammen
    (Marker in der Bemerkung) und deren Name zu einer Lerntheke gehoert. Die
    Termine von Hand gepflegter Zeilen gehen als freie Mathe-LZK hinaus, siehe
    lt_freie_lzk_senden().

    Rueckgabe: (aenderungen, uebersprungen). Jede Aenderung enthaelt alles,
    was der Server zum Speichern braucht -- inklusive `status` und `pokale`
    aus dem bestehenden Eintrag: die Schnittstelle schreibt beide Felder immer
    mit, ein Termin allein wuerde eine bestandene LZK also zuruecksetzen.
    """
    key_je_titel = {(t or "").strip().lower(): k for k, t in (titel_je_key or {}).items()}
    server = {}
    for eintrag in konto.get("lzk") or []:
        server[(eintrag.get("lerntheke"), eintrag.get("typ"))] = eintrag

    aenderungen, uebersprungen = [], []
    zugeordnet = verknuepfte_lzk_ids([student])
    for b in student.bausteine:
        if not _ist_app_zeile(b):
            continue
        key = key_je_titel.get((b.name or "").strip().lower())
        if not key:
            continue
        for nummer, typ in LZK_TYP_JE_NUMMER.items():
            lokal = _to_date(getattr(b, f"lzk_datum_{nummer}"))
            vorhanden = server.get((key, typ))
            if (vorhanden or {}).get("id") in zugeordnet:
                # Diese LZK haengt an einem von Hand gepflegten Baustein - dessen Platz
                # gleicht sie ab. Die App-Zeile schickte sonst einen alten Termin mit.
                continue
            auf_server = _to_date((vorhanden or {}).get("datum"))
            if lokal == auf_server:
                continue
            if (vorhanden or {}).get("anfrage"):
                # Eine Anfrage entscheidet die Lernbegleitung in OSKlar - das Tool
                # ueberschreibt den Wunschtermin nicht (auch nicht automatisch).
                uebersprungen.append({
                    "person": student.voller_name, "titel": b.name, "typ": typ,
                    "grund": f"online angefragt ({_fmt_kurz(auf_server) or 'ohne Datum'}) – erst in OSKlar entscheiden",
                })
                continue
            stand = _to_date((getattr(b, "lzk_app_stand", None) or {}).get(str(nummer)))
            if lokal is None:
                if stand is not None and auf_server == stand and (vorhanden or {}).get("id"):
                    # Hier geloescht, online unveraendert: online loeschen bietet das
                    # Synchronisieren an, mit Haken (Nutzerwunsch 2026-12-09).
                    uebersprungen.append({
                        "person": student.voller_name, "titel": b.name, "typ": typ,
                        "grund": "hier gelöscht – online löschen über „⟳ Synchronisieren“",
                        "loeschen": "online", "baustein": b, "nummer": nummer, "id": vorhanden["id"],
                        "user_id": konto.get("id"), "datum": auf_server,
                        "online_erg": lzk_ergebnis_von_server(vorhanden), "student": student,
                    })
                    continue
                # Sonst (online inzwischen verschoben, oder noch kein gemerkter Stand) nur berichten.
                uebersprungen.append({
                    "person": student.voller_name, "titel": b.name, "typ": typ,
                    "grund": f"lokal kein Termin, auf dem Server {_fmt_kurz(auf_server)}",
                })
                continue
            if vorhanden is None and stand is not None and lokal == stand:
                # Online geloescht, hier unveraendert: NICHT neu anlegen - bis 2026-12-09 legte das
                # Senden sie still wieder an. Hier loeschen bietet das Synchronisieren an.
                uebersprungen.append({
                    "person": student.voller_name, "titel": b.name, "typ": typ,
                    "grund": "online gelöscht – hier löschen über „⟳ Synchronisieren“",
                    "loeschen": "hier", "baustein": b, "nummer": nummer, "datum": lokal,
                    "verlust": lzk_verlust(b, nummer), "student": student,
                })
                continue
            aenderungen.append({
                "person": student.voller_name,
                "alias": student.alias.strip().lower(),
                "user_id": konto.get("id"),
                "lerntheke": key,
                "titel": b.name,
                "typ": typ,
                "alt": auf_server,
                "neu": lokal,
                "status": (vorhanden or {}).get("status") or "ausstehend",
                "pokale": (vorhanden or {}).get("pokale") or 0,
                "id": (vorhanden or {}).get("id"),
                # Nach dem Senden steht online dieser Termin (siehe lzk_app_gesendet).
                "baustein": b, "nummer": nummer,
            })
    return aenderungen, uebersprungen


def lzk_app_gesendet(a: dict):
    """Ein Termin einer App-Zeile ist online angekommen: das ist jetzt der gemerkte Stand."""
    b = a.get("baustein")
    stand = getattr(b, "lzk_app_stand", None) if b is not None else None
    if isinstance(stand, dict) and a.get("neu"):
        stand[str(a.get("nummer"))] = _iso(a["neu"])


def lt_fb_besuche(by_halbjahr: dict, fach_key: str = "mathe") -> List[date]:
    """Tage, an denen jemand nachweislich im Fachbuero war.

    Gewertet wird nur, was die Lernbegleitung auf "ok" gesetzt hat; kuenftige
    Termine liefert die App ohnehin nicht als erledigt. Diese Tage gehoeren in
    die FB-Besuchsliste der Person (und damit in den Farbindikator der
    Uebersicht) -- nicht in eine Bausteinzeile, wo sie nur als Zahl stuenden.
    """
    tage = set()
    for bucket in (by_halbjahr or {}).values():
        sub = ((bucket or {}).get("bySubject") or {}).get(fach_key) or {}
        for eintrag in sub.get("inputDetails") or []:
            if (eintrag or {}).get("status") != "erledigt":
                continue
            tag = _to_date((eintrag or {}).get("datum"))
            if tag:
                tage.add(tag)
    return sorted(tage)


def lt_talk_zeile(bucket: dict, fach_key: str = "mathe") -> Optional[str]:
    """Bemerkungstext fuer die Talk-Zeile eines Halbjahres, oder None.

    Die Fachbuero-TEILNAHMEN stehen hier bewusst nicht mehr: sie landen als
    echte Termine in der FB-Besuchsliste (siehe lt_fb_besuche). Was hier bleibt,
    hat dort keinen Platz, weil es kein Besuch ist: versaeumte Termine und
    vergangene, die die Lernbegleitung noch nicht eingetragen hat.
    """
    sub = (bucket.get("bySubject") or {}).get(fach_key) or {}
    geh = sub.get("talksPresented", 0) or 0
    zug = sub.get("talksListened", 0) or 0
    fehlt = sub.get("inputMissed", 0) or 0
    offen = sub.get("inputOpen", 0) or 0
    flammen = (sub.get("pokalePresented", 0) or 0) + (sub.get("pokaleListened", 0) or 0)
    if not (geh or zug or fehlt or offen or flammen):
        return None
    teile = []
    if geh:
        teile.append(f"{geh}x gehalten")
    if zug:
        teile.append(f"{zug}x zugehoert")
    if fehlt:
        teile.append(f"{fehlt}x FaBü gefehlt")
    if offen:
        teile.append(f"{offen}x FaBü offen")
    if flammen:
        teile.append(f"{flammen} Flammen")
    return ", ".join(teile)


def _app_lzk_abrufen(b, nr: int, online: Optional[date]):
    """Termin einer App-Zeile beim Abruf - Drei-Wege-Abgleich (seit 2026-12-09).

    Der Termin online kommt herein, AUSSER er wurde hier seit dem letzten Abruf geaendert
    oder geloescht und online steht noch derselbe: dann bleibt es hier (geht beim Senden
    hinaus bzw. wird zum Loeschen angeboten). Bis dahin holte jeder Abruf den Online-Termin
    zurueck. Ohne gemerkten Stand (aeltere Datei) wie bisher: online gewinnt. Steht online
    keine LZK (oder nur eine Anfrage), bleibt hier alles, wie es ist."""
    if online is None:
        return
    stand = getattr(b, "lzk_app_stand", None)
    if not isinstance(stand, dict):
        stand = {}
        b.lzk_app_stand = stand
    vorher = _to_date(stand.get(str(nr)))
    hier = _to_date(getattr(b, f"lzk_datum_{nr}"))
    if not (vorher is not None and hier != vorher and online == vorher):
        setattr(b, f"lzk_datum_{nr}", online)
    stand[str(nr)] = online.isoformat()


def lt_zeilen_aktualisieren(student, by_halbjahr: dict, progress: dict,
                            lzk_liste, lerntheken, stand: str = ""):
    """Traegt die App-Ergebnisse ein und meldet (neu, aktualisiert, fb_besuche).

    Je bearbeiteter Lerntheke eine Bausteinzeile (Gesamtstand + LZK) und je
    Halbjahr eine fuer die Talks. Fachbuero-TEILNAHMEN werden dagegen als
    Besuchstage eingetragen -- sie gehoeren in die FB-Besuchsliste, nicht in
    eine Bausteinzeile.

    Angefasst werden ausschliesslich Zeilen mit LT_MARKER in der Bemerkung.
    Von Hand gepflegte Bausteine bleiben unberuehrt -- auch namensgleiche.
    Noten und ein manuell geaenderter Status werden nie ueberschrieben: Noten
    traegt die Lernbegleitung ein, die App kennt keine.
    """
    neu = aktualisiert = 0

    def _setze(name, halbjahr, bemerkung, status=None, lzk1=None, lzk2=None):
        nonlocal neu, aktualisiert
        text = f"{LT_MARKER} {bemerkung}" + (f" (Stand {stand})" if stand else "")
        vorhanden = next((b for b in student.bausteine
                          if b.name == name and b.halbjahr == halbjahr
                          and _ist_app_zeile(b)), None)
        if vorhanden:
            vorhanden.bemerkung = text
            for nr, online in ((1, lzk1), (2, lzk2)):
                _app_lzk_abrufen(vorhanden, nr, online)
            aktualisiert += 1
        else:
            b = Baustein(name=name, status=status or "Sonstiges", halbjahr=halbjahr,
                         lzk_datum_1=lzk1, lzk_datum_2=lzk2, bemerkung=text)
            b.lzk_app_stand = _app_stand_sauber({"1": lzk1, "2": lzk2})
            student.bausteine.append(b)
            neu += 1

    aktuelles_hj = halbjahr_fuer_datum()
    for z in lt_lerntheke_zeilen(progress, lzk_liste, lerntheken, aktuelles_hj,
                                 verknuepfte_lzk_ids([student])):
        _setze(z["name"], z["halbjahr"], z["bemerkung"], z["status"],
               z["lzk_datum_1"], z["lzk_datum_2"])

    for hj in sorted((by_halbjahr or {}).keys()):
        talk = lt_talk_zeile(by_halbjahr[hj] or {})
        if talk:
            _setze(f"{LT_TALK_NAME} {hj}", hj, talk, "Sonstiges")

    # Fachbuero-Teilnahmen aus der App in die Besuchsliste uebernehmen. Von Hand
    # eingetragene Besuche bleiben erhalten: fb_besuch_eintragen() fuegt nur
    # hinzu, was noch nicht dasteht.
    besuche_neu = 0
    for tag in lt_fb_besuche(by_halbjahr):
        if tag not in student.fb_besuche:
            student.fb_besuch_eintragen(tag)
            besuche_neu += 1

    return neu, aktualisiert, besuche_neu


def alias_vorschlag(vorname: str, nachname: str) -> str:
    """Vorschlag fuer den Lerntheken-Alias: erste 2 Buchstaben des Vornamens,
    Punkt, erste 2 Buchstaben des Nachnamens -- "Anton Berger" -> "an.be".

    Nur ein VORSCHLAG: bei Namensgleichheit muss von Hand nachgebessert werden.
    """
    ersetzungen = {"ä": "ae", "ö": "oe", "ü": "ue", "ß": "ss",
                   "Ä": "Ae", "Ö": "Oe", "Ü": "Ue"}
    def norm(t):
        for a, b in ersetzungen.items():
            t = t.replace(a, b)
        t = unicodedata.normalize("NFKD", t)
        t = "".join(z for z in t if not unicodedata.combining(z))
        return "".join(c for c in t.strip().lower() if c.isalnum())
    v, n = norm(vorname), norm(nachname)
    if not v or not n:
        return ""
    return f"{v[:2]}.{n[:2]}"


def _clean(value):
    if value is None:
        return ""
    return str(value).strip()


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


def _iso(d) -> Optional[str]:
    d = _to_date(d)
    return d.isoformat() if d else None


def _ohne_leere(d: dict) -> dict:
    """Leere Felder gar nicht erst schreiben -- eine von Hand gelesene Datei
    soll nur zeigen, was tatsaechlich gepflegt ist."""
    return {k: v for k, v in d.items() if v not in (None, "", [], {})}


# ----------------------------------------------------------------------
# Mathe-Talks (2026-09-25)
# ----------------------------------------------------------------------
# Jede Person fuehrt ihre Talks als eigene Liste: einen Eintrag je Talk, den
# sie gehalten (auch zu zweit), mit vorgetragen oder zugehoert hat. Abgerufen
# wird alles, was online steht; zurueckgeschickt werden nur BEWERTUNGEN (und
# bei gehaltenen Talks das Thema) -- und nur, was hier seit dem letzten
# Abgleich geaendert wurde. Grundlage dafuer ist `online`: der Stand, auf den
# sich Liste und Server zuletzt geeinigt haben (wie lzk_online bei den LZK).

TALK_ROLLEN = ("gehalten", "mitvortrag", "zugehoert")
TALK_ROLLEN_TEXT = {"gehalten": "gehalten", "mitvortrag": "mit vorgetragen",
                    "zugehoert": "zugehört"}
# Dieselben Werte wie auf dem Server (TALKING_STATUS_VALUES). "ausstehend" heisst
# "noch nicht bewertet" und wird nie hochgeschickt.
TALK_STATUS_WERTE = ["ausstehend", "erledigt", "nicht_erledigt"]
TALK_STATUS_TEXT = {"ausstehend": "noch nicht bewertet",
                    "erledigt": "✓ ok", "nicht_erledigt": "✗ nicht ok"}
# Auswahl wie auf dem Server (TALKING_QUALITY_EMOJIS); "" = kein Emoji.
TALK_EMOJIS = ["", "🤩", "🌟", "👍", "🙂", "🤔", "💡", "🎯", "🔥"]
# Hoechstzahl Flammen je Person und Talk - wie der Server (TALK_MAX_*): Vortrag und Mit-Vortrag 4
# (seit 2026-10-14, vorher 3), Zuhoeren 2.
TALK_MAX_VORTRAG = 4
TALK_MAX_ZUHOEREN = 2
TALK_BEWERTUNG = ("status", "flammen", "emoji")


def _format_max(wert) -> Optional[int]:
    """Hoechstzahl Flammen eines anderen Formats (2026-12-04, z.B. Checkout: Vortrag 2,
    Zuhoeren 0) aus Server-Antwort oder Datei: 0 bis 4, sonst None (= wie beim Talk)."""
    if isinstance(wert, bool) or not isinstance(wert, int):
        return None
    return wert if 0 <= wert <= TALK_MAX_VORTRAG else None


def _slot_max(slot: dict, vortrag: bool) -> int:
    """Hoechstzahl Flammen am Termin - wie der Server (SLOT_MAX_FLAMMEN_SQL): bei einem Format,
    das nicht zaehlt, die eingestellte, sonst die des Talks."""
    if slot.get("zaehlt") is False:
        m = _format_max(slot.get("flammenVortrag" if vortrag else "flammenZuhoeren"))
        if m is not None:
            return m
    return TALK_MAX_VORTRAG if vortrag else TALK_MAX_ZUHOEREN


def _talk_datum(wert) -> Optional[date]:
    """Datum eines Talks aus der Server-Antwort.

    Der Server schickt DATE-Spalten als Zeitstempel der lokalen Mitternacht in
    UTC ("2026-09-24T22:00:00.000Z" fuer den 25.09.). Das blosse Abschneiden
    ergaebe den Vortag; +12 Stunden landen fuer jede Zeitzone zwischen -12 und
    +12 Stunden sicher auf dem richtigen Tag.
    """
    if isinstance(wert, str) and "T" in wert:
        try:
            zeit = datetime.fromisoformat(wert.replace("Z", "+00:00"))
        except ValueError:
            return _to_date(wert[:10])
        return (zeit + timedelta(hours=12)).date()
    return _to_date(wert)


def _flammen(wert, hoechstens: int) -> int:
    try:
        n = int(wert or 0)
    except (TypeError, ValueError):
        n = 0
    return max(0, min(hoechstens, n))


def talk_ergebnis(status: str, flammen, hoechstens: int = TALK_MAX_VORTRAG):
    """(status, flammen) einer Talk-Bewertung - dieselbe Regel wie der Server
    (talkErgebnis, 2026-10-14): Flammen heissen "✓ ok" (hat stattgefunden);
    "noch nicht bewertet" und "✗ nicht ok" tragen keine Flammen. Vorher blieb
    "noch nicht bewertet" mit Flammen stehen - und wurde nie hochgeladen."""
    n = _flammen(flammen, hoechstens)
    if n > 0 and status == "ausstehend":
        status = "erledigt"
    if status != "erledigt":
        n = 0
    return status, n


@dataclass
class MatheTalk:
    rolle: str = "zugehoert"           # siehe TALK_ROLLEN
    # Kennung online: bei "gehalten" die Buchung (talking_sessions.id), sonst die
    # Einladung (talking_invitations.id) -- daran haengt jeweils die Bewertung.
    online_id: Optional[int] = None
    session_id: Optional[int] = None
    datum: Optional[date] = None
    uhrzeit: str = ""
    halbjahr: str = ""
    thema: str = ""
    # Anderes Format statt "Talk" (2026-12-03): seine Bezeichnung (leer = Talk) und ob es
    # fuer die Talk-Uebersicht des Fachs zaehlt. Beides kommt bei jedem Abruf vom Server.
    format: str = ""
    zaehlt: bool = True
    # Hoechstzahl Flammen des Formats (2026-12-04), nur wenn es nicht zaehlt; None = wie beim Talk.
    # Kommt wie format/zaehlt bei jedem Abruf vom Server.
    max_vortrag: Optional[int] = None
    max_zuhoeren: Optional[int] = None
    # Wer sonst vortraegt ("gehalten"/"mitvortrag") bzw. bei wem man
    # zugehoert hat ("zugehoert").
    mit: str = ""
    status: str = "ausstehend"
    flammen: int = 0
    emoji: str = ""
    bemerkung: str = ""                # nur hier, geht nie zum Server
    online: Optional[dict] = None      # {"status","flammen","emoji","thema"}
    # Beim letzten Abruf online nicht mehr gefunden (Termin geloescht, Person
    # ausgeladen). Wird gemeldet, nie von selbst geloescht.
    online_fehlt: bool = False

    @property
    def max_flammen(self) -> int:
        # Zuhoeren bis 2 Flammen, Vortrag und Mit-Vortrag bis 4 (wie der Server) - bei einem
        # Format, das nicht zaehlt, bis zu den dort eingestellten (2026-12-04).
        zuhoeren = self.rolle == "zugehoert"
        if self.format and not self.zaehlt:
            m = self.max_zuhoeren if zuhoeren else self.max_vortrag
            if m is not None:
                return m
        return TALK_MAX_ZUHOEREN if zuhoeren else TALK_MAX_VORTRAG

    @property
    def schluessel(self):
        return ("s" if self.rolle == "gehalten" else "i", self.online_id)

    def bewertung(self) -> dict:
        return {"status": self.status, "flammen": int(self.flammen or 0),
                "emoji": self.emoji or ""}


def talk_als_dict(t: MatheTalk) -> dict:
    return _ohne_leere({
        "rolle": t.rolle, "online_id": t.online_id, "session_id": t.session_id,
        "datum": _iso(t.datum), "uhrzeit": t.uhrzeit, "halbjahr": t.halbjahr,
        "thema": t.thema, "mit": t.mit, "status": t.status,
        "flammen": t.flammen or None, "emoji": t.emoji, "bemerkung": t.bemerkung,
        "online": t.online, "online_fehlt": t.online_fehlt or None,
        # Ein gewoehnlicher Talk schreibt beides nicht - die Datei bleibt wie bisher.
        "format": t.format, "zaehlt": None if t.zaehlt else False,
        "max_vortrag": t.max_vortrag, "max_zuhoeren": t.max_zuhoeren,   # 0 bleibt stehen
    })


def talk_aus_dict(d: dict) -> MatheTalk:
    rolle = d.get("rolle") if d.get("rolle") in TALK_ROLLEN else "zugehoert"
    status = d.get("status") if d.get("status") in TALK_STATUS_WERTE else "ausstehend"
    t = MatheTalk(rolle=rolle, online_id=d.get("online_id"), session_id=d.get("session_id"),
                  datum=_to_date(d.get("datum")), uhrzeit=d.get("uhrzeit") or "",
                  halbjahr=d.get("halbjahr") or "", thema=d.get("thema") or "",
                  mit=d.get("mit") or "", status=status,
                  format=(d.get("format") or "").strip() if isinstance(d.get("format"), str) else "",
                  zaehlt=d.get("zaehlt") is not False,
                  max_vortrag=_format_max(d.get("max_vortrag")),
                  max_zuhoeren=_format_max(d.get("max_zuhoeren")),
                  emoji=d.get("emoji") if d.get("emoji") in TALK_EMOJIS else "",
                  bemerkung=d.get("bemerkung") or "",
                  online=d.get("online") if isinstance(d.get("online"), dict) else None,
                  online_fehlt=bool(d.get("online_fehlt")))
    t.flammen = _flammen(d.get("flammen"), t.max_flammen)
    return t


def _dabei(eintrag: dict) -> bool:
    """Zaehlt eine Einladung? Zugesagt, oder schon bewertet (wie der Server)."""
    return (eintrag.get("status") == "angenommen"
            or (eintrag.get("attendedStatus") or "ausstehend") != "ausstehend")


def lt_mathe_talks(slots: list) -> dict:
    """Server-Antwort (/api/admin/talking-slots, Mathe-Talks) -> je Benutzername
    die Liste seiner Talks (dicts in MatheTalk-Form, dazu "online").

    Ein anderes Format statt "Talk" (2026-12-03) kommt mit seiner Bezeichnung und dem
    Merkmal `zaehlt` - auch wenn es nicht zaehlt (Nutzerwunsch: in der HJ-Zusammenfassung
    trotzdem aufnehmen). Aeltere Server schicken beides nicht: dann ein Talk, der zaehlt."""
    je_person = {}

    def dazu(name, **werte):
        name = (name or "").strip().lower()
        if not name:
            return
        werte["online"] = {"status": werte["status"], "flammen": werte["flammen"],
                           "emoji": werte["emoji"], "thema": werte["thema"]}
        je_person.setdefault(name, []).append(werte)

    for slot in slots or []:
        if not slot.get("session_id"):
            continue                       # freier Termin, noch niemand gebucht
        if (slot.get("typ") or "talk") != "talk":
            continue
        datum = _talk_datum(slot.get("datum"))
        gemeinsam = dict(session_id=slot["session_id"], datum=datum,
                         uhrzeit=slot.get("uhrzeit") or "",
                         halbjahr=(slot.get("halbjahr") or "").strip()
                         or (halbjahr_fuer_datum(datum) if datum else ""),
                         thema=slot.get("thema") or "",
                         format=(slot.get("bezeichnung") or "").strip(),
                         zaehlt=slot.get("zaehlt") is not False,
                         max_vortrag=_format_max(slot.get("flammenVortrag")) if slot.get("zaehlt") is False else None,
                         max_zuhoeren=_format_max(slot.get("flammenZuhoeren")) if slot.get("zaehlt") is False else None)
        vortrag = slot.get("presenter_username") or ""
        mit_vortrag = [c for c in slot.get("coPresenters") or [] if _dabei(c)]
        mit_namen = [c.get("username") or "" for c in mit_vortrag]

        dazu(vortrag, rolle="gehalten", online_id=slot["session_id"],
             mit=" & ".join(mit_namen),
             status=slot.get("presentedStatus") or "ausstehend",
             flammen=_flammen(slot.get("pokale"), _slot_max(slot, True)),
             emoji=slot.get("qualityEmoji") or "", **gemeinsam)
        for c in mit_vortrag:
            andere = [vortrag] + [n for n in mit_namen if n != c.get("username")]
            dazu(c.get("username"), rolle="mitvortrag", online_id=c.get("id"),
                 mit=" & ".join(n for n in andere if n),
                 status=c.get("attendedStatus") or "ausstehend",
                 flammen=_flammen(c.get("pokale"), _slot_max(slot, True)),
                 emoji=c.get("qualityEmoji") or "", **gemeinsam)
        alle_vortragenden = " & ".join(n for n in [vortrag] + mit_namen if n)
        for i in slot.get("invitees") or []:
            if not _dabei(i):
                continue
            dazu(i.get("username"), rolle="zugehoert", online_id=i.get("id"),
                 mit=alle_vortragenden,
                 status=i.get("attendedStatus") or "ausstehend",
                 flammen=_flammen(i.get("pokale"), _slot_max(slot, False)),
                 emoji=i.get("qualityEmoji") or "", **gemeinsam)
    return je_person


def talk_titel(t) -> str:
    """Wie ein Talk in Listen heisst: sein Thema - bei einem anderen Format (2026-12-03) mit
    dessen Bezeichnung davor ("Checkout: Thema")."""
    thema = (t.thema or "").strip()
    if t.format:
        return f"{t.format}: {thema}" if thema else t.format
    return thema or "Talk"


def talk_zaehlt(t) -> bool:
    """Zaehlt der Termin fuer die Talk-Uebersicht des Fachs? Nein nur bei einem anderen
    Format, das die Lernbegleitung so angelegt hat (2026-12-03)."""
    return t.zaehlt is not False


def _talk_text(student, t) -> str:
    return (f"{student.voller_name}: {_fmt_kurz(t.datum)} „{talk_titel(t)}“ "
            f"({TALK_ROLLEN_TEXT.get(t.rolle, t.rolle)})")


def lt_talks_uebernehmen(student, eintraege: list) -> dict:
    """Traegt den Serverstand in student.talks ein -- Drei-Wege-Abgleich.

    Termin-Angaben (Datum, Uhrzeit, wer dabei ist) kommen immer vom Server. Bei
    Bewertung und Thema entscheidet der letzte gemeinsame Stand (`online`):
    hier unveraendert -> Server uebernehmen; nur hier geaendert -> bleibt und
    wartet aufs Hochladen; beide verschieden geaendert -> bleibt hier, wird
    gemeldet. Was online fehlt, wird markiert, nie geloescht.
    """
    bericht = {"neu": 0, "uebernommen": [], "konflikte": [], "fehlen": []}
    vorhanden = {t.schluessel: t for t in student.talks if t.online_id is not None}
    gesehen = set()

    for e in eintraege or []:
        schluessel = ("s" if e["rolle"] == "gehalten" else "i", e["online_id"])
        gesehen.add(schluessel)
        srv = e["online"]
        t = vorhanden.get(schluessel)
        if t is None:
            t = MatheTalk(
                rolle=e["rolle"], online_id=e["online_id"], session_id=e["session_id"],
                datum=e["datum"], uhrzeit=e["uhrzeit"], halbjahr=e["halbjahr"],
                thema=e["thema"], mit=e["mit"], status=srv["status"],
                format=e.get("format", ""), zaehlt=e.get("zaehlt", True),
                max_vortrag=e.get("max_vortrag"), max_zuhoeren=e.get("max_zuhoeren"),
                flammen=srv["flammen"], emoji=srv["emoji"], online=dict(srv))
            student.talks.append(t)
            vorhanden[schluessel] = t
            bericht["neu"] += 1
            continue
        t.session_id, t.datum, t.uhrzeit = e["session_id"], e["datum"], e["uhrzeit"]
        t.halbjahr, t.mit, t.online_fehlt = e["halbjahr"], e["mit"], False
        t.format, t.zaehlt = e.get("format", ""), e.get("zaehlt", True)
        t.max_vortrag, t.max_zuhoeren = e.get("max_vortrag"), e.get("max_zuhoeren")
        # Dieselbe Einladung kann online die Rolle wechseln (erst Zuhoeren, dann
        # zum Mit-Vortrag eingeladen) -- und mit ihr die Flammen-Obergrenze.
        t.rolle = e["rolle"]
        alt = t.online or {}
        srv_bew = {k: srv[k] for k in TALK_BEWERTUNG}
        alt_bew = {k: alt.get(k) for k in TALK_BEWERTUNG}
        hier_bew = t.bewertung()
        if hier_bew == alt_bew or hier_bew == srv_bew:
            if hier_bew != srv_bew:
                bericht["uebernommen"].append(_talk_text(student, t) + " -- Bewertung")
            t.status, t.flammen, t.emoji = srv["status"], srv["flammen"], srv["emoji"]
            bew_neu = srv_bew
        elif srv_bew == alt_bew:
            bew_neu = alt_bew              # nur hier geaendert: wartet aufs Hochladen
        else:
            bericht["konflikte"].append(_talk_text(student, t)
                                        + " -- hier und online verschieden bewertet, hier bleibt")
            bew_neu = srv_bew              # beim Hochladen sichtbar als "online inzwischen"
        # Das Thema pflegt hier nur der gehaltene Talk; alle anderen folgen dem Server.
        if t.rolle != "gehalten" or t.thema in (alt.get("thema"), srv["thema"]):
            if t.rolle == "gehalten" and t.thema != srv["thema"]:
                bericht["uebernommen"].append(_talk_text(student, t) + " -- Thema")
            t.thema = srv["thema"]
            thema_neu = srv["thema"]
        elif srv["thema"] == alt.get("thema"):
            thema_neu = alt.get("thema")
        else:
            bericht["konflikte"].append(_talk_text(student, t)
                                        + " -- Thema hier und online geaendert, hier bleibt")
            thema_neu = srv["thema"]
        t.online = dict(bew_neu, thema=thema_neu)

    for t in student.talks:
        if t.online_id is not None and t.schluessel not in gesehen and not t.online_fehlt:
            t.online_fehlt = True
            bericht["fehlen"].append(_talk_text(student, t))
    student.talks.sort(key=lambda t: (t.datum or date.min, t.uhrzeit), reverse=True)
    return bericht


def lt_talks_hochladen_liste(student) -> list:
    """Was von dieser Person zum Server geht: [(talk, was, hier, online)].

    `was` ist "bewertung" oder "thema". Nur hier Geaendertes; "noch nicht
    bewertet" und ein leeres Thema gehen nie hoch (leer loescht online nichts).
    """
    return _talk_auftraege(student.talks)


def _talk_auftraege(talks) -> list:
    auftraege = []
    for t in talks:
        if t.online_id is None or t.online_fehlt:
            continue
        alt = t.online or {}
        alt_bew = {k: alt.get(k) for k in TALK_BEWERTUNG}
        if t.status != "ausstehend" and t.bewertung() != alt_bew:
            auftraege.append((t, "bewertung", t.bewertung(), alt_bew))
        if (t.rolle == "gehalten" and (t.thema or "").strip()
                and t.thema.strip() != (alt.get("thema") or "").strip()):
            auftraege.append((t, "thema", t.thema.strip(), alt.get("thema") or ""))
    return auftraege


def talk_wartet(t: MatheTalk) -> bool:
    """Hier geaendert und noch nicht hochgeladen?"""
    return bool(_talk_auftraege([t]))


def talk_hochgeladen(t: MatheTalk, was: str):
    """Nach erfolgreichem Hochladen: der hiesige Stand ist jetzt der gemeinsame."""
    stand = dict(t.online or {})
    if was == "bewertung":
        stand.update(t.bewertung())
    else:
        stand["thema"] = t.thema.strip()
    t.online = stand


def talks_je_halbjahr(student) -> dict:
    """{halbjahr: [talks]} -- neueste Halbjahre zuerst."""
    gruppen = {}
    for t in student.talks:
        gruppen.setdefault(t.halbjahr or "ohne Halbjahr", []).append(t)
    return dict(sorted(gruppen.items(), key=lambda kv: kv[0], reverse=True))


def talks_zusammenfassung(talks: list) -> str:
    """Summenzeile einer Talk-Liste. Gezaehlt werden nur Talks, die fuer das Fach zaehlen;
    andere Formate, die nicht zaehlen (2026-12-03), stehen dahinter."""
    zaehlen = [t for t in talks if talk_zaehlt(t)]
    text = _talk_zahlen(zaehlen)
    weitere = len(talks) - len(zaehlen)
    if weitere:
        text += f" · dazu {weitere}x anderes Format (zählt nicht)"
    return text


def _talk_zahlen(talks: list) -> str:
    geh = sum(1 for t in talks if t.rolle in ("gehalten", "mitvortrag"))
    zu = sum(1 for t in talks if t.rolle == "zugehoert")
    flammen = sum(t.flammen or 0 for t in talks if t.status == "erledigt")
    offen = sum(1 for t in talks if t.status == "ausstehend")
    teile = [f"{geh}x gehalten", f"{zu}x zugehört"]
    if flammen:
        teile.append(f"{flammen} 🔥")
    if offen:
        teile.append(f"{offen} unbewertet")
    return " · ".join(teile)


def hj_note_von(student, hj: str) -> str:
    return (student.hj_noten or {}).get(hj, "")


def hj_note_setzen(student, hj: str, note: str):
    """HJ-Note fuer ein Halbjahr setzen (leer = entfernen). Betrifft es das
    laufende Halbjahr, zieht das Kopffeld (hj_note) mit."""
    note = (note or "").strip()
    if note:
        student.hj_noten[hj] = note
    else:
        student.hj_noten.pop(hj, None)
    if hj == halbjahr_fuer_datum():
        student.hj_note = note


def hj_noten_angleichen(student, heute: Optional[date] = None, alte_note: bool = True):
    """Aeltere Dateien (und Excel) kennen nur EINE HJ-Note -- sie gilt fuers
    laufende Halbjahr. Danach ist hj_note immer die Note dieses Halbjahres.

    `alte_note=False` fuer Dateien, die schon hj_noten fuehren: dort ist hj_note
    nur der Spiegel des Halbjahres, in dem gespeichert wurde. Nach einem
    Halbjahreswechsel wanderte die Note sonst ins neue Halbjahr mit."""
    hj = halbjahr_fuer_datum(heute)
    if alte_note and (student.hj_note or "").strip() and hj not in student.hj_noten:
        student.hj_noten[hj] = student.hj_note.strip()
    student.hj_note = student.hj_noten.get(hj, "")


def _ohne_app_marker(text: str) -> str:
    text = (text or "").strip()
    if text.startswith(LT_MARKER):
        return "(aus der App) " + text[len(LT_MARKER):].strip()
    return text


def hj_zusammenfassung(student, hj: str) -> dict:
    """Alles, was zu einer Person in einem Halbjahr gehoert.

    Bausteine: die mit diesem Halbjahr (ohne die Talk-Textzeile -- die Talks
    stehen einzeln). LZK: nach dem Datum dem Halbjahr zugeordnet, undatierte
    nach dem Halbjahr ihres Bausteins. FB-Besuche und Talks nach Datum bzw.
    Halbjahr. Andere Formate, die nicht als Talk zaehlen (2026-12-03), stehen getrennt
    unter "formate" (Nutzerwunsch: trotzdem aufnehmen).
    """
    bausteine = [b for b in student.bausteine
                 if b.halbjahr == hj and not (b.name or "").startswith(LT_TALK_NAME)]
    lzk = []
    for b in student.bausteine:
        if (b.name or "").startswith(LT_TALK_NAME):
            continue
        for nr in LZK_NUMMERN:
            datum = getattr(b, f"lzk_datum_{nr}")
            note = getattr(b, f"lzk_note_{nr}") or ""
            erg = getattr(b, f"lzk_ergebnis_{nr}") or ""
            bem = getattr(b, f"lzk_bem_{nr}") or ""
            if datum:
                im_hj = halbjahr_fuer_datum(datum) == hj
            else:
                im_hj = b.halbjahr == hj and bool(note or erg or bem)
            if im_hj:
                lzk.append({"baustein": b.name, "nr": nr, "datum": datum, "note": note,
                            "ergebnis": erg, "bemerkung": bem})
    lzk.sort(key=lambda x: (x["datum"] or date.max, x["baustein"], x["nr"]))
    return {
        "halbjahr": hj,
        "bausteine": bausteine,
        "lzk": lzk,
        "fb_besuche": sorted(t for t in student.fb_besuche if halbjahr_fuer_datum(t) == hj),
        "talks": sorted((t for t in student.talks if t.halbjahr == hj and talk_zaehlt(t)),
                        key=lambda t: (t.datum or date.min, t.uhrzeit)),
        "formate": sorted((t for t in student.talks if t.halbjahr == hj and not talk_zaehlt(t)),
                          key=lambda t: (t.datum or date.min, t.uhrzeit)),
        "hj_note": hj_note_von(student, hj),
    }


def hj_zusammenfassung_text(student, z: dict) -> str:
    """Die Zusammenfassung als lesbarer Text (zum Anzeigen und Kopieren)."""
    zeilen = [f"{student.voller_name} — Halbjahr {z['halbjahr']}"]
    kopf = []
    if student.kursung:
        kopf.append(f"{student.kursung}-Kurs")
    if student.jahrgangsstufe:
        kopf.append(f"Jahrgang {student.jahrgangsstufe}")
    kopf.append(f"HJ-Note: {z['hj_note'] or '—'}")
    zeilen += [" · ".join(kopf), ""]

    zeilen.append(f"BAUSTEINE ({len(z['bausteine'])})")
    if not z["bausteine"]:
        zeilen.append("  keine")
    for b in z["bausteine"]:
        # Mit Beginn, Ende und Dauer der Bearbeitung (Nutzerwunsch 2026-11-09).
        teile = [status_mit_bearbeitung(b)]
        if b.bausteinarbeit:
            teile.append(b.bausteinarbeit)
        zeilen.append(f"• {b.name} — " + ", ".join(teile))
        bem = _ohne_app_marker(b.bemerkung)
        for z_ in bem.splitlines():
            if z_.strip():
                zeilen.append(f"    {z_.strip()}")
    zeilen.append("")

    zeilen.append(f"LZK ({len(z['lzk'])})")
    if not z["lzk"]:
        zeilen.append("  keine")
    for l in z["lzk"]:
        teile = [_fmt_kurz(l["datum"]) or "ohne Datum"]
        if l["note"]:
            teile.append(f"Note {l['note']}")
        if l["ergebnis"]:
            teile.append(LZK_ERGEBNIS_TEXT.get(l["ergebnis"], l["ergebnis"]))
        zeilen.append(f"• {l['baustein']} (LZK {l['nr']}): " + ", ".join(teile))
        for z_ in (l["bemerkung"] or "").splitlines():
            if z_.strip():
                zeilen.append(f"    {z_.strip()}")
    zeilen.append("")

    besuche = z["fb_besuche"]
    zeilen.append(f"FACHBÜRO-BESUCHE: {len(besuche)}")
    if besuche:
        zeilen.append("  " + ", ".join(_fmt_kurz(t) for t in besuche))
    zeilen.append("")

    talks = z["talks"]
    zeilen.append(f"MATHE-TALKS: {talks_zusammenfassung(talks) if talks else 'keine'}")
    zeilen += [_hj_talk_zeile(t) for t in talks]
    formate = z.get("formate") or []
    if formate:
        # Nur wenn es welche gibt - sonst bleibt der Text wie bisher.
        zeilen += ["", f"WEITERE FORMATE (zählen nicht als Mathe-Talk): {_talk_zahlen(formate)}"]
        zeilen += [_hj_talk_zeile(t) for t in formate]
    return "\n".join(zeilen)


def _hj_talk_zeile(t) -> str:
    teil = f"• {_fmt_kurz(t.datum)} {talk_titel(t)} ({TALK_ROLLEN_TEXT.get(t.rolle, t.rolle)})"
    bew = TALK_STATUS_TEXT.get(t.status, t.status)
    if t.status == "erledigt" and t.flammen:
        bew += " " + "🔥" * t.flammen
    return f"{teil}: {bew}"


def hj_auswahl(student) -> List[str]:
    """Halbjahre fuer die Auswahl: die ueblichen plus alle, in denen die Person
    etwas hat -- neueste zuerst."""
    eigene = {b.halbjahr for b in student.bausteine}
    eigene |= {t.halbjahr for t in student.talks}
    eigene |= set(student.hj_noten)
    eigene |= {halbjahr_fuer_datum(t) for t in student.fb_besuche}
    return halbjahr_optionen(sorted(x for x in eigene if x))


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


@dataclass
class Baustein:
    name: str = ""
    status: str = "Ausstehend"
    bausteinarbeit: str = ""
    lzk_datum_1: Optional[date] = None
    lzk_note_1: str = ""
    lzk_datum_2: Optional[date] = None
    lzk_note_2: str = ""
    halbjahr: str = ""
    bemerkung: str = ""
    # Notiz zur jeweiligen LZK (z.B. "nur Teil 1 geschrieben", "Nachschreibtermin")
    lzk_bem_1: str = ""
    lzk_bem_2: str = ""
    # Ergebnis der jeweiligen LZK, wie es auch auf dem Server steht (siehe
    # LZK_ERGEBNIS_WERTE). Die "LZK-Note" daneben ist Freitext und bleibt lokal.
    lzk_ergebnis_1: str = ""
    lzk_ergebnis_2: str = ""
    # Verknuepfung mit der freien Mathe-LZK online (nur von Hand gepflegte
    # Bausteine): {"id", "datum", "ergebnis"} -- der Stand, auf den sich Liste und
    # Server beim letzten Abgleich geeinigt haben. Daran erkennt das Senden, WELCHE
    # Seite seither geaendert wurde (siehe lt_freie_lzk_senden).
    lzk_online_1: Optional[dict] = None
    lzk_online_2: Optional[dict] = None
    # Erreichte und maximale Punkte der jeweiligen LZK ("18,5" / "22") - daraus
    # rechnet der Notenspiegel Prozent und Note. Nur lokal, nie zum Server.
    lzk_punkte_1: str = ""
    lzk_max_1: str = ""
    lzk_punkte_2: str = ""
    lzk_max_2: str = ""
    # Wie viele LZK der Baustein hat: None = wie in der Vorlage fuer diesen Namen
    # (sonst zwei). Ein ausgefuellter Platz zaehlt immer mit, siehe lzk_anzahl().
    lzk_anzahl: Optional[int] = None
    # LZK 3 und 4: aufgebaut wie 1 und 2 (Datum, Note, Bemerkung, Ergebnis,
    # Verknuepfung, Punkte) - nur fuer Bausteine mit mehr als zwei LZK.
    lzk_datum_3: Optional[date] = None
    lzk_note_3: str = ""
    lzk_bem_3: str = ""
    lzk_ergebnis_3: str = ""
    lzk_online_3: Optional[dict] = None
    lzk_punkte_3: str = ""
    lzk_max_3: str = ""
    lzk_datum_4: Optional[date] = None
    lzk_note_4: str = ""
    lzk_bem_4: str = ""
    lzk_ergebnis_4: str = ""
    lzk_online_4: Optional[dict] = None
    lzk_punkte_4: str = ""
    lzk_max_4: str = ""
    # Beginn und Ende der Bearbeitung (Nutzerwunsch 2026-11-09): der Tag, an dem der
    # Baustein auf "In Bearbeitung" wechselte bzw. auf "Abgeschlossen"/"Nicht bestanden"
    # (bearbeitung_nach_statuswechsel), im Formular aenderbar. Daraus zeigt die
    # HJ-Zusammenfassung, wie lange am Baustein gearbeitet wurde. Nur in der Arbeitsdatei.
    beginn: Optional[date] = None
    ende: Optional[date] = None
    # Nur App-Zeilen (Lerntheken-LZK, seit 2026-12-09): der Termin, der beim letzten Abruf
    # online stand, je LZK-Platz ({"1": "2026-12-12"}). Daran erkennt das Tool, ob ein Termin
    # HIER geaendert oder geloescht wurde (dann holt der Abruf ihn nicht zurueck) oder ONLINE
    # geloescht (dann legt das Senden ihn nicht still neu an). Wie lzk_online_N bei eigenen
    # Bausteinen - siehe _app_lzk_abrufen, lt_lzk_aenderungen.
    lzk_app_stand: Dict[str, str] = field(default_factory=dict)


@dataclass
class Student:
    vorname: str
    nachname: str
    # Benutzername in der Lerntheken-App ("Lerntheken-Alias"). Wird im
    # Namen-Blatt gepflegt und ist die verbindliche Zuordnung zwischen dieser
    # Liste und der App -- bewusst NICHT jedes Mal aus dem Namen abgeleitet,
    # weil zwei Personen denselben Kurznamen ergeben koennen (Anton Berger /
    # Anna Bergmann -> beide "an.be") und Namen sich aendern.
    alias: str = ""
    kursung: str = ""
    jahrgangsstufe: Optional[int] = None
    letzter_besuch_fb: Optional[date] = None
    hj_note: str = ""
    # Frei setzbare Frist neben den LZK-Terminen (Referat abgeben, Material
    # drucken, ...). Die Bemerkung ist zugleich der Anlass, der in der Uebersicht
    # neben dem Datum steht.
    sonstige_deadline: Optional[date] = None
    sonstige_deadline_bemerkung: str = ""
    bausteine: List[Baustein] = field(default_factory=list)
    # Name des Original-Arbeitsblatts, falls aus einer Datei geladen.
    # Wird für gezieltes Aktualisieren beim Speichern gebraucht.
    _quellblatt: Optional[str] = None
    # Volle FB-Besuchshistorie (ein Eintrag pro Tag). Wird aus dem
    # Anwesenheits-Raster im Namen-Blatt gelesen/geschrieben und ist die
    # Grundlage für "letzter_besuch_fb" sowie für den Schnell-Eintrag
    # ("War heute im FB" / "Nachtragen") in der Oberfläche.
    fb_besuche: List[date] = field(default_factory=list)
    # Mathe-Talks der Person (gehalten, mit vorgetragen, zugehoert) -- nur im
    # JSON-Format, Excel kennt sie nicht. Siehe MatheTalk.
    talks: List[MatheTalk] = field(default_factory=list)
    # HJ-Note je Halbjahr ({"2627_1": "2-"}). `hj_note` bleibt die des LAUFENDEN
    # Halbjahres (Kopffeld, Excel) und wird ueber hj_note_setzen() mitgefuehrt.
    hj_noten: Dict[str, str] = field(default_factory=dict)
    # Mit OSKlar verknuepfte LZK von Bausteinen, die hier entfernt wurden (seit 2026-12-09):
    # {"id", "datum", "ergebnis", "titel", "nummer"}. Das Synchronisieren bietet an, sie online
    # zu loeschen; bis dahin fragt es nicht, wohin sie gehoeren. Siehe lzk_geloescht_merken.
    lzk_geloescht: List[dict] = field(default_factory=list)

    def fb_besuch_eintragen(self, tag: date):
        if tag not in self.fb_besuche:
            self.fb_besuche.append(tag)
            self.fb_besuche.sort()
        if self.letzter_besuch_fb is None or tag > self.letzter_besuch_fb:
            self.letzter_besuch_fb = tag

    @property
    def voller_name(self) -> str:
        return f"{self.vorname} {self.nachname}".strip()


def baustein_als_dict(b: Baustein) -> dict:
    daten = {
        "name": b.name,
        "status": b.status,
        "bausteinarbeit": b.bausteinarbeit,
        "halbjahr": b.halbjahr,
        "beginn": _iso(b.beginn),
        "ende": _iso(b.ende),
        "bemerkung": b.bemerkung,
    }
    for nr in LZK_NUMMERN:
        lzk = _ohne_leere({"datum": _iso(getattr(b, f"lzk_datum_{nr}")),
                           "note": getattr(b, f"lzk_note_{nr}"),
                           "bemerkung": getattr(b, f"lzk_bem_{nr}"),
                           "ergebnis": getattr(b, f"lzk_ergebnis_{nr}"),
                           "online": _lzk_online_sauber(getattr(b, f"lzk_online_{nr}")),
                           "punkte": getattr(b, f"lzk_punkte_{nr}", ""),
                           "max_punkte": getattr(b, f"lzk_max_{nr}", "")})
        if lzk:
            daten[f"lzk_{nr}"] = lzk
    # Nur, wenn fuer diesen Baustein eigens gewaehlt (sonst gilt die Vorlage).
    daten["lzk_anzahl"] = b.lzk_anzahl
    daten["lzk_app_stand"] = _app_stand_sauber(getattr(b, "lzk_app_stand", None))   # nur App-Zeilen
    return _ohne_leere(daten)


def lzk_links(b) -> list:
    """Die gemerkten Verknuepfungen aller LZK-Plaetze (None, wo keine ist)."""
    return [getattr(b, f"lzk_online_{nr}", None) for nr in LZK_NUMMERN]


def lzk_belegt(b, nr: int) -> bool:
    """Steht an diesem LZK-Platz irgendetwas (Termin, Note, Bemerkung, Ergebnis,
    Verknuepfung, Punkte)?"""
    for f in LZK_PLATZ_FELDER:
        wert = getattr(b, f"lzk_{f}_{nr}", None)
        if wert is not None and (not isinstance(wert, str) or wert.strip()):
            return True
    return False


def lzk_hoechster_platz(b) -> int:
    """Nummer des letzten ausgefuellten LZK-Platzes (0, wenn keiner)."""
    return max((nr for nr in LZK_NUMMERN if lzk_belegt(b, nr)), default=0)


def lzk_vorgabe(name, vorgaben=None) -> int:
    """Wie viele LZK ein Baustein dieses Namens laut Vorlage hat - sonst zwei.
    Gross/klein und Leerzeichen zaehlen nicht."""
    n = _titel_norm(name)
    for k, v in (vorgaben or {}).items():
        if _titel_norm(k) == n:
            return v
    return LZK_ANZAHL_STANDARD


def lzk_anzahl(b, vorgaben=None) -> int:
    """Wie viele LZK der Baustein hat: eigens gewaehlt, sonst laut Vorlage, sonst
    zwei - aber nie weniger als der letzte ausgefuellte Platz (was dort steht, bleibt
    sichtbar, auch wenn spaeter jemand die Anzahl verkleinert). Zeilen aus der App
    haben immer Basis und Aufbau."""
    if _ist_app_zeile(b):
        gewaehlt = LZK_ANZAHL_STANDARD
    elif b.lzk_anzahl is not None:
        gewaehlt = b.lzk_anzahl
    else:
        gewaehlt = lzk_vorgabe(b.name, vorgaben)
    return max(gewaehlt, lzk_hoechster_platz(b))


def lzk_erledigt(b, nr: int) -> bool:
    """Ist diese LZK geschrieben? Erkennbar an Note bzw. Punkten, am Ergebnis oder an
    einer umgezogenen Note ("Note: ...") in ihrer Bemerkung. Bis 2026-10-31 zaehlte
    nur das freie Notenfeld - das gibt es nicht mehr (siehe lzk_note_in_bemerkung)."""
    return bool((getattr(b, f"lzk_note_{nr}") or "").strip()
                or (getattr(b, f"lzk_punkte_{nr}") or "").strip()
                or getattr(b, f"lzk_ergebnis_{nr}")
                or _alte_note_in(getattr(b, f"lzk_bem_{nr}")))


# ---------------------------------------------------------------------------
# Loeschen beim Synchronisieren (Nutzerwunsch 2026-12-09): online Geloeschtes laesst sich hier
# loeschen, hier Geloeschtes online - beides nur, was in der Vorschau angehakt ist. Vorausgewaehlt
# ist es nur, wenn dabei nichts verloren geht, was es nur noch an EINER Stelle gibt (lzk_verlust,
# talk_verlust bzw. ein Ergebnis online).
# ---------------------------------------------------------------------------

def _app_stand_sauber(wert) -> Dict[str, str]:
    """Gemerkter Online-Termin einer App-Zeile je LZK-Platz ({"1": "JJJJ-MM-TT"}), geprueft."""
    if not isinstance(wert, dict):
        return {}
    stand = {}
    for k, v in wert.items():
        tag = _to_date(v)
        if str(k) in ("1", "2") and tag:
            stand[str(k)] = tag.isoformat()
    return dict(sorted(stand.items()))


def _geloescht_sauber(wert) -> Optional[dict]:
    """Eine gemerkte LZK eines entfernten Bausteins, geprueft - ohne gueltige ID keine."""
    if not isinstance(wert, dict) or isinstance(wert.get("id"), bool):
        return None
    try:
        lzk_id = int(wert.get("id"))
    except (TypeError, ValueError):
        return None
    try:
        nummer = int(wert.get("nummer") or 1)
    except (TypeError, ValueError):
        nummer = 1
    erg = str(wert.get("ergebnis") or "")
    return {"id": lzk_id, "datum": _iso(wert.get("datum")),
            "ergebnis": erg if erg in LZK_ERGEBNIS_WERTE else "",
            "titel": str(wert.get("titel") or ""), "nummer": nummer if nummer in LZK_NUMMERN else 1}


def lzk_verlust(b, nr: int) -> List[str]:
    """Was an diesem LZK-Platz NUR hier steht und beim Leeren verloren ginge."""
    teile = []
    if getattr(b, f"lzk_ergebnis_{nr}", ""):
        teile.append("Ergebnis")
    if (getattr(b, f"lzk_punkte_{nr}", "") or "").strip() or (getattr(b, f"lzk_note_{nr}", "") or "").strip():
        teile.append("Punkte/Note")
    if (getattr(b, f"lzk_bem_{nr}", "") or "").strip():
        teile.append("Bemerkung")
    return teile


def lzk_platz_leeren(b, nr: int):
    """Einen LZK-Platz ganz leeren: online geloescht und hier bestaetigt."""
    setattr(b, f"lzk_datum_{nr}", None)
    setattr(b, f"lzk_online_{nr}", None)
    for f in ("note", "bem", "ergebnis", "punkte", "max"):
        setattr(b, f"lzk_{f}_{nr}", "")
    stand = getattr(b, "lzk_app_stand", None)
    if isinstance(stand, dict):
        stand.pop(str(nr), None)


def talk_verlust(t) -> List[str]:
    """Was an einem online verschwundenen Talk NUR noch hier steht: Bewertung und Bemerkung."""
    teile = []
    if (t.status or "ausstehend") != "ausstehend" or t.flammen or t.emoji:
        teile.append("Bewertung")
    if (t.bemerkung or "").strip():
        teile.append("Bemerkung")
    return teile


def lzk_verknuepft_anzahl(b) -> int:
    """Wie viele LZK dieses eigenen Bausteins mit OSKlar verknuepft sind (App-Zeilen: keine)."""
    if _ist_app_zeile(b):
        return 0
    return sum(1 for l in lzk_links(b) if _lzk_online_sauber(l))


def lzk_geloescht_merken(student, b) -> int:
    """Ein eigener Baustein wird entfernt: seine mit OSKlar verknuepften LZK merken, damit das
    Synchronisieren anbieten kann, sie online zu loeschen. Rueckgabe: wie viele."""
    if _ist_app_zeile(b):
        return 0
    liste = student.lzk_geloescht
    schon = {g.get("id") for g in liste}
    n = 0
    for nr in LZK_NUMMERN:
        link = _lzk_online_sauber(getattr(b, f"lzk_online_{nr}", None))
        if not link or link["id"] in schon:
            continue
        liste.append({"id": link["id"], "datum": link.get("datum"), "ergebnis": link.get("ergebnis") or "",
                      "titel": (b.name or "").strip(), "nummer": nr})
        schon.add(link["id"])
        n += 1
    return n


def _geloescht_unveraendert(g: dict, e: Optional[dict]) -> bool:
    return (e is not None and _to_date(e.get("datum")) == _to_date(g.get("datum"))
            and lzk_ergebnis_von_server(e) == (g.get("ergebnis") or ""))


def lzk_geloescht_bereinigen(student, konto: dict) -> List[str]:
    """Vor dem Synchronisieren: gemerkte LZK entfernter Bausteine, die online schon fehlen,
    vergessen - ebenso online inzwischen geaenderte, die dann wieder normal zugeordnet werden
    (Rueckgabe: Hinweise dazu). Uebrig bleibt, was das Synchronisieren zum Loeschen anbietet."""
    online = {e.get("id"): e for e in konto.get("lzk") or [] if e.get("id")}
    hinweise, bleiben = [], []
    for g in student.lzk_geloescht:
        e = online.get(g.get("id"))
        if e is None:
            continue                                   # online schon weg
        if not _geloescht_unveraendert(g, e):
            hinweise.append(f"{g.get('titel') or 'LZK'} (LZK {g.get('nummer')}): Baustein hier entfernt, "
                            f"online inzwischen geändert – nicht gelöscht, wird wieder zugeordnet")
            continue
        bleiben.append(g)
    student.lzk_geloescht[:] = bleiben
    return hinweise


def lzk_nach_online_loeschen(u: dict):
    """Nach dem Loeschen online (Eintrag aus dem Senden-Plan, "loeschen": "online"): die
    Verknuepfung bzw. den gemerkten Stand loesen, eine gemerkte LZK vergessen."""
    st, b, nr = u.get("student"), u.get("baustein"), u.get("nummer")
    if st is not None and u.get("geloescht") is not None:
        st.lzk_geloescht[:] = [g for g in st.lzk_geloescht if g.get("id") != u.get("id")]
    if b is not None:
        if _ist_app_zeile(b):
            stand = getattr(b, "lzk_app_stand", None)
            if isinstance(stand, dict):
                stand.pop(str(nr), None)
        else:
            setattr(b, f"lzk_online_{nr}", None)


def bausteinarbeit_in_bemerkung(b) -> bool:
    """Das Feld "Bausteinarbeit" gibt es im Formular nicht mehr (Nutzerwunsch
    2026-10-04): sein Text haengt verlustfrei als eigene Zeile "Bausteinarbeit: ..."
    an der Bemerkung. App-Zeilen bleiben unberuehrt - ihre Bemerkung schreibt jeder
    Abruf neu. True, wenn etwas umgezogen ist."""
    text = (b.bausteinarbeit or "").strip()
    if not text or _ist_app_zeile(b):
        return False
    bem = (b.bemerkung or "").rstrip()
    b.bemerkung = (bem + "\n" if bem.strip() else "") + f"Bausteinarbeit: {text}"
    b.bausteinarbeit = ""
    return True


def baustein_aus_dict(d: dict) -> Baustein:
    b = Baustein(
        name=d.get("name") or "",
        status=d.get("status") or "Ausstehend",
        bausteinarbeit=d.get("bausteinarbeit") or "",
        halbjahr=d.get("halbjahr") or "",
        bemerkung=d.get("bemerkung") or "",
        beginn=_to_date(d.get("beginn")),
        ende=_to_date(d.get("ende")),
    )
    for nr in LZK_NUMMERN:
        lzk = d.get(f"lzk_{nr}") or {}
        setattr(b, f"lzk_datum_{nr}", _to_date(lzk.get("datum")))
        setattr(b, f"lzk_note_{nr}", lzk.get("note") or "")
        setattr(b, f"lzk_bem_{nr}", lzk.get("bemerkung") or "")
        # Aeltere Dateien kennen kein Ergebnis; ein unbekannter Wert wird nicht
        # geraten, sondern bleibt leer ("nicht bewertet").
        erg = str(lzk.get("ergebnis") or "")
        setattr(b, f"lzk_ergebnis_{nr}", erg if erg in LZK_ERGEBNIS_WERTE else "")
        setattr(b, f"lzk_online_{nr}", _lzk_online_sauber(lzk.get("online")))
        # Unveraendert uebernehmen (auch wenn es keine Zahl ist) - nichts geht verloren.
        setattr(b, f"lzk_punkte_{nr}", str(lzk.get("punkte") if lzk.get("punkte") is not None else ""))
        setattr(b, f"lzk_max_{nr}", str(lzk.get("max_punkte") if lzk.get("max_punkte") is not None else ""))
    b.lzk_anzahl = _lzk_anzahl_lesen(d.get("lzk_anzahl"))
    b.lzk_app_stand = _app_stand_sauber(d.get("lzk_app_stand"))
    bausteinarbeit_in_bemerkung(b)
    return b


def _lzk_anzahl_lesen(wert) -> Optional[int]:
    """Eine LZK-Anzahl aus der Datei: 0 bis LZK_MAX, sonst keine (dann gilt die Vorgabe)."""
    if isinstance(wert, bool):
        return None
    try:
        n = int(wert)
    except (TypeError, ValueError):
        return None
    return n if n in LZK_ANZAHL_OPTIONEN else None


def student_als_dict(s: "Student") -> dict:
    return _ohne_leere({
        "vorname": s.vorname,
        "nachname": s.nachname,
        "lerntheken_alias": s.alias,
        "kursung": s.kursung,
        "jahrgangsstufe": s.jahrgangsstufe,
        "hj_note": s.hj_note,
        "hj_noten": dict(s.hj_noten),
        "sonstige_deadline": _iso(s.sonstige_deadline),
        "sonstige_deadline_anlass": s.sonstige_deadline_bemerkung,
        "fb_besuche": [d.isoformat() for d in s.fb_besuche],
        "bausteine": [baustein_als_dict(b) for b in s.bausteine],
        "mathe_talks": [talk_als_dict(t) for t in s.talks],
        "lzk_geloescht": [g for g in (_geloescht_sauber(x) for x in getattr(s, "lzk_geloescht", None) or []) if g],
    })


def student_aus_dict(d: dict) -> "Student":
    jahrgang = d.get("jahrgangsstufe")
    try:
        jahrgang = int(jahrgang) if jahrgang not in (None, "") else None
    except (TypeError, ValueError):
        jahrgang = None
    s = Student(
        vorname=d.get("vorname") or "",
        nachname=d.get("nachname") or "",
        alias=(d.get("lerntheken_alias") or "").strip().lower(),
        kursung=d.get("kursung") or "",
        jahrgangsstufe=jahrgang,
        hj_note=d.get("hj_note") or "",
        sonstige_deadline=_to_date(d.get("sonstige_deadline")),
        sonstige_deadline_bemerkung=d.get("sonstige_deadline_anlass") or "",
        bausteine=[baustein_aus_dict(b) for b in d.get("bausteine") or []],
    )
    besuche = sorted({b for b in (_to_date(x) for x in d.get("fb_besuche") or []) if b})
    s.fb_besuche = besuche
    s.letzter_besuch_fb = besuche[-1] if besuche else None
    s.talks = [talk_aus_dict(t) for t in d.get("mathe_talks") or [] if isinstance(t, dict)]
    s.lzk_geloescht = [g for g in (_geloescht_sauber(x) for x in d.get("lzk_geloescht") or []) if g]
    noten = d.get("hj_noten") if isinstance(d.get("hj_noten"), dict) else {}
    s.hj_noten = {str(k): str(v).strip() for k, v in noten.items() if str(v or "").strip()}
    hj_noten_angleichen(s, alte_note="hj_noten" not in d)
    return s


# Ein anstehender eigener Talk ist auch eine Frist (Nutzerwunsch 2026-11-30): Vortrag und
# Mit-Vortrag. Zuhoeren ist ein Termin, aber nichts, worauf man hinarbeitet.
TALK_ROLLEN_FRIST = ("gehalten", "mitvortrag")


def naechster_talk(student, heute: Optional[date] = None):
    """Der naechste eigene Talk (Vortrag oder Mit-Vortrag) ab heute, noch nicht bewertet -
    oder None. Ausgefallene und online geloeschte (online_fehlt) zaehlen nicht.

    Ein anderes Format (z.B. Checkout) ist ebenso eine Frist - auch wenn es nicht als Talk
    zaehlt: man bereitet den Vortrag genauso vor (Nutzerwunsch 2026-12-03)."""
    heute = heute or date.today()
    offen = [t for t in getattr(student, "talks", None) or []
             if t.rolle in TALK_ROLLEN_FRIST and t.datum and t.datum >= heute
             and t.status == "ausstehend" and not t.online_fehlt]
    return min(offen, key=lambda t: (t.datum, t.uhrzeit or ""), default=None)


# Dringlichkeit in der Uebersicht (Nutzerwunsch 2026-10-31): rot = die Frist ist in den
# naechsten 7 Tagen (oder schon vorbei), lila = nichts vereinbart - ein Gespraech suchen
# ("Frist vereinbaren!" oder gar keine Frist), gelb = in den naechsten 14 Tagen, gruen =
# weit genug weg. In dieser Reihenfolge sortiert die Liste.
DRINGLICHKEIT = ("rot", "lila", "gelb", "gruen")
DRINGLICHKEIT_ROT_TAGE = 7
DRINGLICHKEIT_GELB_TAGE = 14


def dringlichkeit(termin, heute: Optional[date] = None) -> str:
    """Stufe aus DRINGLICHKEIT fuer eine Frist aus deadline_info (Datum, Hinweis oder leer)."""
    if not isinstance(termin, date):
        return "lila"
    tage = (termin - (heute or date.today())).days
    if tage <= DRINGLICHKEIT_ROT_TAGE:
        return "rot"
    if tage <= DRINGLICHKEIT_GELB_TAGE:
        return "gelb"
    return "gruen"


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
        with open(pfad, "w", encoding="utf-8") as f:
            json.dump(self.als_dict(), f, ensure_ascii=False, indent=2)
            f.write("\n")   # abschliessender Zeilenumbruch, git-freundlich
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
