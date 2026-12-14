"""LZK: online-LZK einem Baustein und Platz zuordnen (Vorschlag, Fragen), Abschluss, Umziehen; Status und Bearbeitungszeit."""

from datetime import date
from typing import Optional

from daten_basis import (
    _fmt_kurz,
    _iso,
    _ist_app_zeile,
    _lzk_online_titel,
    _name_norm,
    _titel_norm,
    _to_date,
    FREIE_LZK_FACH,
    halbjahr_fuer_datum,
    LZK_ERGEBNIS_TEXT,
    lzk_ergebnis_von_server,
    LZK_NUMMERN,
    LZK_ZIEL_NIE,
)
from daten_noten import (
    _alte_note_in,
)
from daten_modell import (
    Baustein,
    lzk_anzahl,
    lzk_erledigt,
    lzk_links,
    lzk_vorgabe,
)


def lzk_verknuepfung(eintrag: dict) -> dict:
    """Die Verknuepfung, die sich ein Platz nach einem Abgleich merkt: der Stand online."""
    return {"id": eintrag.get("id"), "datum": _iso(eintrag.get("datum")),
            "ergebnis": lzk_ergebnis_von_server(eintrag)}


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
