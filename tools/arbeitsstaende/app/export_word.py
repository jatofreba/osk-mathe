"""Word-Export der Halbjahr-Zusammenfassungen (.docx), ohne Zusatzpaket.

Seit 2026-12-24 (Nutzerwunsch): alle Zusammenfassungen eines Halbjahres in EINER Datei,
eine Seite je Person - zum Ausdrucken oder Weitergeben. Eine .docx ist ein Zip-Archiv mit
ein paar XML-Dateien; hier steht nur, was Word, LibreOffice und Pages dafuer brauchen.
Die Namen der Personen sind "Überschrift 1" - im Navigationsbereich von Word springt man
so direkt zu jeder Person.

Der Text jeder Seite ist genau der aus dem Fenster "Zusammenfassung…"
(hj_zusammenfassung_bloecke); nur die Darstellung kommt hier dazu. Kein Fenster, ohne
Bildschirm testbar.
"""

import os
import re
import tempfile
import zipfile
from datetime import date, datetime
from typing import Iterable, List, Optional, Tuple
from xml.sax.saxutils import escape

from daten_basis import (
    _fmt_kurz,
)
from daten_halbjahr import (
    hj_zusammenfassung,
    hj_zusammenfassung_bloecke,
)


WORD_ENDUNG = ".docx"

# Seite A4, Raender 2 cm (Masse in Twips: 1 cm = 567).
_SEITE = '<w:pgSz w:w="11906" w:h="16838"/>'
_RAND = ('<w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" '
         'w:header="709" w:footer="709" w:gutter="0"/>')
_EINZUG = 357                     # Einzug der Eintraege und Einzelheiten (~0,63 cm)

_W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
_REL = "http://schemas.openxmlformats.org/package/2006/relationships"
_OFFICE_REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"

_CONTENT_TYPES = (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
    '<Default Extension="xml" ContentType="application/xml"/>'
    '<Override PartName="/word/document.xml" '
    'ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
    '<Override PartName="/word/styles.xml" '
    'ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>'
    '<Override PartName="/docProps/core.xml" '
    'ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>'
    '</Types>')

_RELS = (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
    f'<Relationships xmlns="{_REL}">'
    f'<Relationship Id="rId1" Type="{_OFFICE_REL}/officeDocument" Target="word/document.xml"/>'
    f'<Relationship Id="rId2" Type="{_REL}/metadata/core-properties" Target="docProps/core.xml"/>'
    '</Relationships>')

_DOKUMENT_RELS = (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
    f'<Relationships xmlns="{_REL}">'
    f'<Relationship Id="rId1" Type="{_OFFICE_REL}/styles" Target="styles.xml"/>'
    '</Relationships>')

# Schrift und Abstaende. "heading 1"/"heading 2" sind die eingebauten Ueberschriften -
# Word zeigt sie in seiner Sprache ("Überschrift 1") und im Navigationsbereich.
_STILE = (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
    f'<w:styles xmlns:w="{_W}">'
    '<w:docDefaults>'
    '<w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Calibri"/>'
    '<w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="de-DE"/></w:rPr></w:rPrDefault>'
    '<w:pPrDefault><w:pPr><w:spacing w:after="40" w:line="264" w:lineRule="auto"/></w:pPr></w:pPrDefault>'
    '</w:docDefaults>'
    '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>'
    '<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/>'
    '<w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/>'
    '<w:pPr><w:keepNext/><w:spacing w:before="0" w:after="60"/><w:outlineLvl w:val="0"/></w:pPr>'
    '<w:rPr><w:b/><w:bCs/><w:sz w:val="32"/><w:szCs w:val="32"/></w:rPr></w:style>'
    '<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/>'
    '<w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/>'
    '<w:pPr><w:keepNext/><w:spacing w:before="240" w:after="60"/><w:outlineLvl w:val="1"/></w:pPr>'
    '<w:rPr><w:b/><w:bCs/><w:sz w:val="24"/><w:szCs w:val="24"/></w:rPr></w:style>'
    '</w:styles>')

# Zeichen, die in XML 1.0 nicht vorkommen duerfen (Steuerzeichen aus Excel-Altbestand) -
# Word verweigerte sonst die ganze Datei.
_UNGUELTIG = re.compile("[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]")


def _text(text: str) -> str:
    return escape(_UNGUELTIG.sub("", str(text or "")).replace("\t", " "))


def _lauf(text: str, grau: bool = False, klein: bool = False) -> str:
    eigen = ""
    if grau:
        eigen += '<w:color w:val="595959"/>'
    if klein:
        eigen += '<w:sz w:val="20"/><w:szCs w:val="20"/>'
    rpr = f"<w:rPr>{eigen}</w:rPr>" if eigen else ""
    return f'<w:r>{rpr}<w:t xml:space="preserve">{_text(text)}</w:t></w:r>'


def _absatz(art: str, text: str, neue_seite: bool) -> str:
    """Eine Zeile der Zusammenfassung als Word-Absatz ("" = auslassen)."""
    if art == "leer" or not str(text or "").strip():
        return ""                                    # die Ueberschriften bringen Abstand mit
    if art == "titel":
        umbruch = "<w:pageBreakBefore/>" if neue_seite else ""
        return f'<w:p><w:pPr><w:pStyle w:val="Heading1"/>{umbruch}</w:pPr>{_lauf(text)}</w:p>'
    if art == "abschnitt":
        return f'<w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr>{_lauf(text)}</w:p>'
    if art == "kopf":
        return f'<w:p><w:pPr><w:spacing w:after="120"/></w:pPr>{_lauf(text, grau=True)}</w:p>'
    einzug = f'<w:ind w:left="{_EINZUG}" w:hanging="{_EINZUG}"/>'
    if art == "eintrag":
        rest = str(text).lstrip()
        if rest.startswith("•"):
            # Punkt, Tabulator, Text - umbrochene Zeilen stehen dann buendig unter dem Text.
            rest = rest[1:].lstrip()
            inhalt = f'<w:r><w:t>•</w:t></w:r><w:r><w:tab/></w:r>{_lauf(rest)}'
        else:
            inhalt = _lauf(rest)
        return f'<w:p><w:pPr><w:tabs><w:tab w:val="left" w:pos="{_EINZUG}"/></w:tabs>{einzug}</w:pPr>{inhalt}</w:p>'
    # "einzelheit" (und alles Unbekannte): eingerueckt, etwas kleiner und grau.
    return (f'<w:p><w:pPr><w:ind w:left="{_EINZUG}"/></w:pPr>'
            f'{_lauf(str(text).strip(), grau=True, klein=True)}</w:p>')


def _dokument(seiten: List[List[Tuple[str, str]]], fusszeile: str) -> str:
    teile = []
    for n, seite in enumerate(seiten):
        erste_zeile = True
        for art, text in seite:
            teile.append(_absatz(art, text, neue_seite=n > 0 and erste_zeile and art == "titel"))
            if art == "titel":
                erste_zeile = False
        if fusszeile:
            teile.append(f'<w:p><w:pPr><w:spacing w:before="360"/></w:pPr>'
                         f'{_lauf(fusszeile, grau=True, klein=True)}</w:p>')
    if not teile:
        teile.append("<w:p/>")                       # Word braucht mindestens einen Absatz
    return ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
            f'<w:document xmlns:w="{_W}"><w:body>{"".join(teile)}'
            f'<w:sectPr>{_SEITE}{_RAND}</w:sectPr></w:body></w:document>')


def _kerndaten(titel: str) -> str:
    jetzt = datetime.now().strftime("%Y-%m-%dT%H:%M:%SZ")
    return ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
            '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" '
            'xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" '
            'xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">'
            f'<dc:title>{_text(titel)}</dc:title>'
            f'<dcterms:created xsi:type="dcterms:W3CDTF">{jetzt}</dcterms:created>'
            '</cp:coreProperties>')


def word_schreiben(pfad: str, seiten: Iterable[List[Tuple[str, str]]], titel: str = "",
                   fusszeile: str = "") -> int:
    """Schreibt die Seiten ([(Art, Text)] je Person, Arten wie in HJ_ZEILEN_ARTEN) als
    .docx nach `pfad` - jede Seite beginnt auf einem neuen Blatt. Erst daneben, dann in
    einem Zug ersetzt: eine vorhandene Datei bleibt heil, wenn etwas schiefgeht.
    -> Anzahl Seiten. PermissionError, wenn die Datei z. B. gerade in Word offen ist."""
    seiten = [list(s) for s in seiten]
    pfad = os.path.abspath(pfad)
    fd, tmp = tempfile.mkstemp(prefix=".~" + os.path.basename(pfad) + ".", suffix=".tmp",
                               dir=os.path.dirname(pfad))
    os.close(fd)
    try:
        with zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED) as z:
            z.writestr("[Content_Types].xml", _CONTENT_TYPES)
            z.writestr("_rels/.rels", _RELS)
            z.writestr("word/_rels/document.xml.rels", _DOKUMENT_RELS)
            z.writestr("word/styles.xml", _STILE)
            z.writestr("word/document.xml", _dokument(seiten, fusszeile))
            z.writestr("docProps/core.xml", _kerndaten(titel))
        os.replace(tmp, pfad)
    finally:
        if os.path.exists(tmp):
            try:
                os.unlink(tmp)
            except OSError:
                pass
    return len(seiten)


def _nach_name(student):
    return ((student.nachname or "").lower(), (student.vorname or "").lower())


def hj_zusammenfassungen_word(pfad: str, students, hj: str, heute: Optional[date] = None) -> int:
    """Die Halbjahr-Zusammenfassungen ALLER Personen fuer das Halbjahr `hj` in eine
    .docx, nach Nachnamen sortiert, eine Seite je Person. -> Anzahl Personen."""
    heute = heute or date.today()
    seiten = [hj_zusammenfassung_bloecke(s, hj_zusammenfassung(s, hj))
              for s in sorted(students, key=_nach_name)]
    return word_schreiben(pfad, seiten, titel=f"Halbjahr-Zusammenfassungen {hj}",
                          fusszeile=f"Stand: {_fmt_kurz(heute)}")
