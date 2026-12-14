"""Halbjahr-Zusammenfassung je Person (Text und Auswahl der Halbjahre)."""

from datetime import date
from typing import List

from daten_basis import (
    _fmt_kurz,
    halbjahr_fuer_datum,
    halbjahr_optionen,
    LT_MARKER,
    LT_TALK_NAME,
    LZK_ERGEBNIS_TEXT,
    LZK_NUMMERN,
)
from daten_talks import (
    _talk_zahlen,
    TALK_ROLLEN_TEXT,
    TALK_STATUS_TEXT,
    talk_titel,
    talk_zaehlt,
    talks_zusammenfassung,
)
from daten_modell import (
    hj_note_von,
)
from daten_lzk import (
    status_mit_bearbeitung,
)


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
