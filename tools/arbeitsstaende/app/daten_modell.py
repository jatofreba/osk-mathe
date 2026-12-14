"""Datenmodell: Baustein und Student, LZK-Plätze, Löschen/Verlust, Halbjahr-Noten, Dringlichkeit, Speichern/Laden als dict."""

from dataclasses import dataclass, field
from datetime import date
from typing import Dict, List, Optional

from daten_basis import (
    _iso,
    _ist_app_zeile,
    _ohne_leere,
    _titel_norm,
    _to_date,
    halbjahr_fuer_datum,
    LZK_ANZAHL_OPTIONEN,
    LZK_ANZAHL_STANDARD,
    lzk_ergebnis_von_server,
    LZK_ERGEBNIS_WERTE,
    LZK_NUMMERN,
    LZK_PLATZ_FELDER,
)
from daten_noten import (
    _alte_note_in,
)
from daten_talks import (
    MatheTalk,
    talk_als_dict,
    talk_aus_dict,
)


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
