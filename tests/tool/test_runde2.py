"""Prueft die zweite Runde der Vorschlaege vom 2026-12-24 (vom User ausgewaehlt):

S) Taegliche Sicherung im Ordner "Sicherungen" neben der Arbeitsdatei, die letzten 30.
V) Flammen-Vorschlag aus den Punkten (50 % -> 1, 75 % -> 2, 90 % -> 3, darunter nach dem
   Notenspiegel: bis 4- bestanden ohne Flammen, sonst nicht bestanden); Ergebnis vorn in der Zelle.
W) Word-Export aller Halbjahr-Zusammenfassungen (.docx ohne Zusatzpaket, eine Seite je Person).
St) Stand der Anwendung (Hilfe -> Über), die gebaute App erkennt eine neuere Fassung im Ordner.
N) Gleiche Namen: eindeutige Zeilen in der Liste statt eines Absturzes.
B) Beenden fragt nach, wenn ein automatischer LZK-Versand noch wartet.
Mit Bildschirm zusaetzlich die echten Fenster: Rueckgaengig (Strg/Cmd+Z), Strg/Cmd+F, Enter in
der Talk-Tabelle, Farbfilter ueber die Legende, Hinweise beim Oeffnen im Berichtsfenster,
Vorlage (doppelte Namen, Esc), der Vorschlag im Baustein-Formular, Word-Export und Über.
"""
import os
import re
import sys
import tempfile
import time
import zipfile
import xml.etree.ElementTree as ET
from datetime import date, timedelta

from pfade import WERKZEUG, setze, lies_oberflaeche  # noqa: E402
for name in ("arbeitsstaende_data", "arbeitsstaende_app"):
    sys.modules.pop(name, None)
import arbeitsstaende_data as D  # noqa: E402
import arbeitsstaende_app as A   # noqa: E402
import app_hilfen                # noqa: E402
import app_online                # noqa: E402
import app_talks                 # noqa: E402
import dialoge_baustein          # noqa: E402
import dialoge_talks             # noqa: E402
import export_word               # noqa: E402

ok = 0


def pruefe(name, bedingung, extra=""):
    global ok
    if not bedingung:
        print(("FAIL: " + name + (("\n      " + str(extra)) if extra else ""))
              .encode("ascii", "replace").decode("ascii"))
        sys.exit(1)
    ok += 1
    print("OK  " + name)


def lies(pfad):
    with open(pfad, encoding="utf-8") as f:
        return f.read()


def schreib(pfad, text):
    with open(pfad, "w", encoding="utf-8") as f:
        f.write(text)


quelle = lies_oberflaeche()
TMP = tempfile.mkdtemp(prefix="runde2_")
W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"

# ===========================================================================
# S) Taegliche Sicherung
# ===========================================================================
d = os.path.join(TMP, "s")
os.makedirs(d)
pfad = os.path.join(d, "liste.json")
schreib(pfad, '{"stand": "alt"}')
neu = D.tages_sicherung(pfad, heute=date(2026, 12, 24))
ziel = os.path.join(d, "Sicherungen", "liste_2026-12-24.json")
pruefe("S1 erste Sicherung des Tages: der bisherige Stand liegt in Sicherungen/<Name>_<Datum>.json",
       neu == ziel and lies(ziel) == '{"stand": "alt"}', neu)
schreib(pfad, '{"stand": "mittags"}')
pruefe("S1b am selben Tag keine zweite - die vom Morgen bleibt",
       D.tages_sicherung(pfad, heute=date(2026, 12, 24)) is None and lies(ziel) == '{"stand": "alt"}')
pruefe("S1c am naechsten Tag wieder eine, mit dem Stand von da",
       lies(D.tages_sicherung(pfad, heute=date(2026, 12, 25))) == '{"stand": "mittags"}')
leer = os.path.join(TMP, "leer")
os.makedirs(leer)
pruefe("S1d gibt es die Datei noch nicht: nichts, auch kein Ordner",
       D.tages_sicherung(os.path.join(leer, "neu.json")) is None and os.listdir(leer) == [])
pruefe("S1e keine Reste vom Zwischenschritt im Ordner",
       sorted(os.listdir(os.path.join(d, "Sicherungen"))) == ["liste_2026-12-24.json", "liste_2026-12-25.json"])

ordner = os.path.join(d, "Sicherungen")
for i in range(40):
    schreib(os.path.join(ordner, f"liste_{(date(2025, 1, 1) + timedelta(days=i)).isoformat()}.json"), "{}")
fremd = ["notiz.txt", "andere_2025-01-01.json", "liste_2025-01-01_kopie.json", "liste.json"]
for n in fremd:
    schreib(os.path.join(ordner, n), "fremd")
D.tages_sicherung(pfad, heute=date(2026, 12, 26))
muster = re.compile(r"liste_\d{4}-\d{2}-\d{2}\.json")
rest = sorted(n for n in os.listdir(ordner) if muster.fullmatch(n))
pruefe("S2 es bleiben die neuesten 30", len(rest) == 30 and rest[-3:] == [
    "liste_2026-12-24.json", "liste_2026-12-25.json", "liste_2026-12-26.json"]
       and rest[0] == "liste_2025-01-14.json", rest[:3])
pruefe("S2b anderes im Ordner bleibt unangetastet", all(lies(os.path.join(ordner, n)) == "fremd" for n in fremd))

# Ueber das Hauptfenster: erst sichern, dann speichern - und eine misslungene Sicherung haelt
# das Speichern nicht auf.
a = A.App.__new__(A.App)
reihenfolge = []
a.az = type("AZ", (), {"speichern": lambda self, p: reihenfolge.append(lies(p))})()
d3 = os.path.join(TMP, "app")
os.makedirs(d3)
p3 = os.path.join(d3, "arbeit.json")
schreib(p3, "vorher")
zusatz = a._az_speichern(p3)
pruefe("S3 Speichern im Hauptfenster legt vorher die Sicherung an",
       lies(os.path.join(d3, "Sicherungen", f"arbeit_{date.today().isoformat()}.json")) == "vorher"
       and reihenfolge == ["vorher"] and "gesichert" in zusatz, (reihenfolge, zusatz))
pruefe("S3b das zweite Speichern am Tag sagt nichts dazu", a._az_speichern(p3) == "" and len(reihenfolge) == 2)


def platte_voll(_pfad):
    raise OSError("Platte voll")


echt_sicherung = setze("tages_sicherung", platte_voll)
try:
    zusatz = a._az_speichern(p3)
finally:
    setze("tages_sicherung", echt_sicherung)
pruefe("S3c Sicherung schiefgegangen: trotzdem gespeichert, Hinweis fuer die Statuszeile",
       len(reihenfolge) == 3 and "⚠" in zusatz and "Platte voll" in zusatz, zusatz)
pruefe("S4 alle vier Wege des Speicherns gehen ueber die Sicherung (Speichern, unter, Import, automatisch)",
       quelle.count("self.az.speichern(") == 1 and quelle.count("self._az_speichern(") == 4)

# ===========================================================================
# V) Flammen-Vorschlag
# ===========================================================================
sp = D.Notenspiegel()


def v(p, m="22", spiegel=sp):
    return D.flammen_vorschlag(D.lzk_auswertung(p, m, spiegel), spiegel)


pruefe("V1 ab 50 % eine, ab 75 % zwei, ab 90 % drei Flammen (22 Punkte)",
       (v("11"), v("16"), v("16,5"), v("19,5"), v("20"), v("22")) == ("1", "1", "2", "2", "3", "3"))
pruefe("V2 darunter nach dem Notenspiegel: bis zur 4- bestanden ohne Flammen, sonst nicht bestanden",
       (v("10,5"), v("9"), v("8,5"), v("0")) == ("0", "0", "nicht_bestanden", "nicht_bestanden"))
pruefe("V2b ohne Punkte kein Vorschlag", v("") == "" and v("12", "") == "" and v("abc") == "")
# Im Standard-Spiegel decken sich Flammen und Noten genau (gleiche Grenzen, gleich gerundet).
abweichend = []
for m in range(5, 41):
    for halbe in range(0, 2 * m + 1):
        a_ = D.lzk_auswertung(str(halbe / 2).replace(".", ","), str(m), sp)
        i = D.NOTEN.index(a_["note"])
        soll = ("3" if i <= D.NOTEN.index("1") else "2" if i <= D.NOTEN.index("2")
                else "1" if i <= D.NOTEN.index("4+") else "0" if i <= D.NOTEN.index("4-") else "nicht_bestanden")
        if D.flammen_vorschlag(a_, sp) != soll:
            abweichend.append((halbe / 2, m, a_["note"], D.flammen_vorschlag(a_, sp)))
pruefe("V3 im Standard-Spiegel: 1 Flamme = ab 4+, 2 = ab 2, 3 = ab 1 (5 bis 40 Punkte, halbe Schritte)",
       not abweichend, abweichend[:5])
streng = D.Notenspiegel(grenzen={"1+": "98", "1": "96", "1-": "94", "2+": "92", "2": "90", "2-": "88",
                                 "3+": "86", "3": "84", "3-": "82", "4+": "80", "4": "78", "4-": "76",
                                 "5+": "50", "5": "30", "5-": "20", "6": "0"})
pruefe("V4 eigener Spiegel: ohne bestandene Note keine Flamme, auch ueber 50 %",
       v("52", "100", streng) == "nicht_bestanden" and v("77", "100", streng) == "2")
pruefe("V5 in der Tabelle steht das Ergebnis vorn: '🔥🔥 2 (85 %)'",
       app_hilfen._note_mit_ergebnis("2", "2", "85 %") == "🔥🔥 2 (85 %)"
       and app_hilfen._note_mit_ergebnis("5+", "nicht_bestanden", "30 %") == "✗ 5+ (30 %)")

# ===========================================================================
# W) Word-Export
# ===========================================================================
hj = "2627_1"
b1 = D.Baustein(name="Terme & Gleichungen", status="Abgeschlossen", halbjahr=hj, beginn=date(2026, 9, 1),
                ende=date(2026, 10, 20), bemerkung="Zeile 1\nZeile 2 <wichtig>", lzk_datum_1=date(2026, 10, 5),
                lzk_ergebnis_1="2", lzk_punkte_1="17", lzk_max_1="22", lzk_note_1="2", lzk_bem_1="gut")
zoe = D.Student(vorname="Zoe", nachname="Adler", kursung="E", jahrgangsstufe=9,
                bausteine=[b1, D.Baustein(name="Kreise", status="Ausstehend", halbjahr=hj)],
                fb_besuche=[date(2026, 9, 10), date(2026, 11, 2)])
D.hj_note_setzen(zoe, hj, "2-")
# So stand der Text vor der Umstellung auf Zeilen mit Art (vom alten Stand erzeugt).
VORHER = ("Zoe Adler — Halbjahr 2627_1\nE-Kurs · Jahrgang 9 · HJ-Note: 2-\n\nBAUSTEINE (2)\n"
          "• Terme & Gleichungen — Abgeschlossen, bearbeitet 01.09.2026 – 20.10.2026 (49 Tage ≈ 7 Wochen)\n"
          "    Zeile 1\n    Zeile 2 <wichtig>\n• Kreise — Ausstehend\n\nLZK (1)\n"
          "• Terme & Gleichungen (LZK 1): 05.10.2026, Note 2, 🔥🔥 bestanden\n    gut\n\n"
          "FACHBÜRO-BESUCHE: 2\n  10.09.2026, 02.11.2026\n\nMATHE-TALKS: keine")
z = D.hj_zusammenfassung(zoe, hj)
pruefe("W1 der Text der Zusammenfassung ist derselbe wie vorher", D.hj_zusammenfassung_text(zoe, z) == VORHER,
       D.hj_zusammenfassung_text(zoe, z))
ohne = D.Student(vorname="Ali", nachname="Mertens")
pruefe("W1a ebenso fuer eine Person ohne alles (die Zeilen 'keine')",
       D.hj_zusammenfassung_text(ohne, D.hj_zusammenfassung(ohne, hj))
       == "Ali Mertens — Halbjahr 2627_1\nHJ-Note: —\n\nBAUSTEINE (0)\n  keine\n\nLZK (0)\n  keine\n\n"
          "FACHBÜRO-BESUCHE: 0\n\nMATHE-TALKS: keine")
bloecke = D.hj_zusammenfassung_bloecke(zoe, z)
pruefe("W1b jede Zeile hat eine bekannte Art, die erste ist der Titel",
       all(art in D.HJ_ZEILEN_ARTEN for art, _ in bloecke) and bloecke[0][0] == "titel")

ben = D.Student(vorname="Ben", nachname="Zander", bausteine=[D.Baustein(name="Steuer\x0bzeichen", halbjahr=hj)])
ali = D.Student(vorname="Ali", nachname="Mertens")
doc_pfad = os.path.join(TMP, "hj.docx")
n = D.hj_zusammenfassungen_word(doc_pfad, [zoe, ben, ali], hj, heute=date(2026, 12, 24))
with zipfile.ZipFile(doc_pfad) as zf:
    teile = set(zf.namelist())
    doc = zf.read("word/document.xml").decode("utf-8")
    for teil in teile:
        if teil.endswith((".xml", ".rels")):
            ET.fromstring(zf.read(teil))          # wohlgeformt, sonst Fehler
pruefe("W2 eine .docx mit allem, was Word braucht",
       n == 3 and {"[Content_Types].xml", "_rels/.rels", "word/document.xml", "word/styles.xml",
                   "word/_rels/document.xml.rels"} <= teile, teile)
wurzel = ET.fromstring(doc)
absaetze = wurzel.iter(W + "p")
titel = []
for p in wurzel.iter(W + "p"):
    stil = p.find(f"{W}pPr/{W}pStyle")
    if stil is not None and stil.get(W + "val") == "Heading1":
        titel.append("".join(t.text or "" for t in p.iter(W + "t")))
pruefe("W3 eine Ueberschrift je Person, nach Nachnamen", titel == [
    "Zoe Adler — Halbjahr 2627_1", "Ali Mertens — Halbjahr 2627_1", "Ben Zander — Halbjahr 2627_1"], titel)
pruefe("W3b jede Person ab der zweiten auf einer neuen Seite", doc.count("<w:pageBreakBefore/>") == 2)
# Eintraege: Punkt, Tabulator, Text - der Punkt steht in einem eigenen Lauf.
alle_texte = ["".join(t.text or "" for t in p.iter(W + "t")).lstrip("•").strip() for p in wurzel.iter(W + "p")]
fehlt = [z_ for z_ in VORHER.splitlines() if z_.strip()
         and z_.strip().lstrip("•").strip() not in alle_texte]
pruefe("W4 jede Zeile der Zusammenfassung steht im Dokument", not fehlt, fehlt)
pruefe("W4b Sonderzeichen sicher: &, <, > maskiert, Steuerzeichen weg, Flammen bleiben",
       "Terme &amp; Gleichungen" in doc and "&lt;wichtig&gt;" in doc and "\x0b" not in doc
       and "Steuerzeichen" in doc and "🔥🔥 bestanden" in doc)
pruefe("W4c unter jeder Seite der Stand", alle_texte.count("Stand: 24.12.2026") == 3)

schreib(doc_pfad, "ALT")
echt_dokument = export_word._dokument


def kaputt(*_a, **_k):
    raise RuntimeError("mittendrin")


export_word._dokument = kaputt
try:
    try:
        export_word.word_schreiben(doc_pfad, [bloecke])
        fehler = None
    except RuntimeError as e:
        fehler = e
finally:
    export_word._dokument = echt_dokument
pruefe("W5 geht beim Schreiben etwas schief, bleibt die vorhandene Datei heil (und kein Rest daneben)",
       fehler is not None and lies(doc_pfad) == "ALT"
       and [x for x in os.listdir(TMP) if x.startswith(".~")] == [], os.listdir(TMP))
leer_doc = os.path.join(TMP, "leer.docx")
pruefe("W5b auch ganz ohne Personen eine gueltige Datei",
       export_word.word_schreiben(leer_doc, []) == 0
       and ET.fromstring(zipfile.ZipFile(leer_doc).read("word/document.xml")) is not None)
pruefe("W6 Halbjahre zur Auswahl: alle, in denen jemand etwas hat, neueste zuerst",
       "2223_2" in D.hj_auswahl_alle([D.Student(vorname="x", nachname="y",
                                                bausteine=[D.Baustein(name="b", halbjahr="2223_2")])])
       and D.hj_auswahl_alle([]) == sorted(D.hj_auswahl_alle([]), reverse=True))

# ===========================================================================
# St) Stand der Anwendung
# ===========================================================================
pruefe("St1 lesbar: '2026-12-24b' -> '24.12.2026 b'",
       app_hilfen.stand_text("2026-12-24b") == "24.12.2026 b" and app_hilfen.stand_text("2026-12-24") == "24.12.2026")
pruefe("St2 APP_STAND ist ein Datum (am selben Tag mit Buchstaben dahinter)",
       re.fullmatch(r"\d{4}-\d{2}-\d{2}[a-z]?", app_hilfen.APP_STAND), app_hilfen.APP_STAND)
pruefe("St3 der Stand laesst sich aus der Datei selbst lesen",
       app_hilfen.stand_in_datei(os.path.join(WERKZEUG, "app_hilfen.py")) == app_hilfen.APP_STAND)
org = os.path.join(TMP, "Organisation")
macos = os.path.join(org, "dist", "Arbeitsstaende.app", "Contents", "MacOS")
os.makedirs(macos)
exe = os.path.join(macos, "Arbeitsstaende")
schreib(exe, "")
alt_frozen, alt_exe = getattr(sys, "frozen", None), sys.executable
try:
    sys.frozen, sys.executable = True, exe
    keine = app_hilfen.neuerer_stand_im_ordner()
    schreib(os.path.join(org, "app_hilfen.py"), 'x = 1\nAPP_STAND = "2099-01-01"\n')
    neuer = app_hilfen.neuerer_stand_im_ordner()
    schreib(os.path.join(org, "app_hilfen.py"), f'APP_STAND = "{app_hilfen.APP_STAND}"\n')
    gleich = app_hilfen.neuerer_stand_im_ordner()
finally:
    sys.executable = alt_exe
    if alt_frozen is None:
        del sys.frozen
    else:
        sys.frozen = alt_frozen
pruefe("St4 gebaute App: eine neuere Fassung im Ordner darueber wird erkannt (sonst nichts)",
       (keine, neuer, gleich) == ("", "2099-01-01", ""), (keine, neuer, gleich))
pruefe("St4b als Skript gestartet nie (dann laeuft ja der Ordner selbst)", app_hilfen.neuerer_stand_im_ordner() == "")

# ===========================================================================
# N) Gleiche Namen
# ===========================================================================
a = A.App.__new__(A.App)
k1 = D.Student(vorname="Kim", nachname="Test", alias="kite1")
k2 = D.Student(vorname="Kim", nachname="Test")
ola = D.Student(vorname="Ola", nachname="Eins")
seltsam = D.Student(vorname="Kim", nachname="Test #1")
a.az = type("AZ", (), {"students": [seltsam, k1, k2, ola]})()
iids = a._person_iids()
pruefe("N1 gleiche Namen bekommen eigene Kennungen, alle anderen behalten ihren Namen",
       iids[id(ola)] == "Ola Eins" and iids[id(seltsam)] == "Kim Test #1"
       and len(set(iids.values())) == 4 and iids[id(k1)] != iids[id(k2)], iids.values())
pruefe("N1b und die Zuordnung zurueck trifft genau die Person",
       a._personen_je_iid()[iids[id(k2)]] is k2 and a._personen_je_iid()[iids[id(k1)]] is k1)
pruefe("N2 in der Liste mit Alias unterscheidbar",
       a._listen_text(k1, True) == "Kim Test (kite1)" and a._listen_text(k2, True) == "Kim Test (gleicher Name)"
       and a._listen_text(ola, False) == "Ola Eins")

# ===========================================================================
# B) Beenden, waehrend ein LZK-Versand wartet
# ===========================================================================


class Var:
    def __init__(self, w):
        self.w = w

    def get(self):
        return self.w


class Leiste:
    def cget(self, _):
        return "⚠ LZK-Abgleich nicht möglich: Keine Verbindung"


def beenden_mit(antwort, senden_ergebnis=True, offline=False, job="after#1", trotzdem=True):
    b = A.App.__new__(A.App)
    b._lzk_auto_job = job
    b.offline_var = Var(offline)
    b.status_leiste = Leiste()
    m = {"storniert": [], "gesendet": 0, "fragen": [], "trotzdem": []}
    b.after_cancel = lambda j: m["storniert"].append(j)

    def senden():
        m["gesendet"] += 1
        return senden_ergebnis
    b._lzk_auto_senden = senden
    echt_jnab, echt_jn = A.messagebox.askyesnocancel, A.messagebox.askyesno
    A.messagebox.askyesnocancel = lambda t, x, **k: m["fragen"].append(x) or antwort
    A.messagebox.askyesno = lambda t, x, **k: m["trotzdem"].append(x) or trotzdem
    try:
        m["weiter"] = b._lzk_vor_dem_beenden()
    finally:
        A.messagebox.askyesnocancel, A.messagebox.askyesno = echt_jnab, echt_jn
    m["job"] = b._lzk_auto_job
    return m


m = beenden_mit(None)
pruefe("B1 Abbrechen: die Anwendung bleibt offen, der Versand wartet weiter",
       m["weiter"] is False and m["job"] == "after#1" and not m["storniert"] and m["gesendet"] == 0
       and "Ja – jetzt senden" in m["fragen"][0], m)
m = beenden_mit(False)
pruefe("B2 Nein: beenden ohne Senden (der wartende Versand wird abgesagt)",
       m["weiter"] is True and m["storniert"] == ["after#1"] and m["gesendet"] == 0 and m["job"] is None, m)
m = beenden_mit(True)
pruefe("B3 Ja: erst senden, dann beenden", m["weiter"] is True and m["gesendet"] == 1 and not m["trotzdem"], m)
m = beenden_mit(True, senden_ergebnis=False, trotzdem=False)
pruefe("B4 Senden ging nicht: das wird gesagt, und man kann bleiben",
       m["weiter"] is False and m["gesendet"] == 1 and "Keine Verbindung" in m["trotzdem"][0], m)
pruefe("B5 nichts wartet oder offline: keine Frage",
       not beenden_mit(True, job=None)["fragen"] and not beenden_mit(True, offline=True)["fragen"]
       and beenden_mit(True, job=None)["weiter"] is True)
beenden = quelle.split("    def _beenden(self):")[1].split("\n    def ")[0]
pruefe("B6 _beenden fragt das vor den ungespeicherten Aenderungen (Senden kann etwas aendern)",
       beenden.index("_lzk_vor_dem_beenden") < beenden.index("_frage_ungespeichert"), beenden)

# ===========================================================================
# Quelltext: was ohne Bildschirm nur so zu pruefen ist
# ===========================================================================
pruefe("Q1 Strg/Cmd+Z und Strg/Cmd+F nur im Hauptfenster (nicht bind_all - nicht in Dialogen)",
       'self.bind(taste, self._rueckgaengig_taste)' in quelle and 'self.bind(taste, self._suche_fokus)' in quelle
       and 'bind_all("<Control-z>"' not in quelle and 'bind_all("<Control-f>"' not in quelle)
pruefe("Q2 Hinweise beim Oeffnen nicht mehr als Meldung", 'showwarning("Hinweise beim Öffnen"' not in quelle)
abruf = lies(os.path.join(WERKZEUG, "app_online.py")).split("def app_ergebnisse_abrufen")[1].split("\n    def ")[0]
pruefe("Q3 der Abruf beendet Rueckgaengig, bevor er schreibt",
       "self._rueckgaengig_leeren()" in abruf
       and abruf.index("self._rueckgaengig_leeren()") < abruf.index('stand = datetime.now()'))
pruefe("Q4 der Word-Export ist ohne Zusatzpaket (nur die Standardbibliothek)",
       not re.search(r"^\s*(import|from)\s+(docx|openpyxl|lxml)", lies(os.path.join(WERKZEUG, "export_word.py")),
                     re.MULTILINE))

# ===========================================================================
# Mit Bildschirm: echte Fenster
# ===========================================================================
try:
    import tkinter as tk
    tk.Tk().destroy()
    bildschirm = True
except Exception:
    bildschirm = False

if bildschirm:
    from tkinter import messagebox, filedialog
    A.App._zuletzt_oeffnen = lambda self: None
    app_online.einstellungen_pfad = lambda: os.path.join(TMP, "einstellungen.json")
    app = A.App()
    app.geometry("1440x800+0+30")
    app.update()
    echt = {n: getattr(messagebox, n) for n in ("askyesno", "showinfo", "showwarning", "showerror",
                                                 "askyesnocancel")}
    meldungen = []
    antwort = {"ja": True}
    messagebox.askyesno = lambda t, x, **k: meldungen.append(("frage", t, x)) or antwort["ja"]
    for n in ("showinfo", "showwarning", "showerror"):
        setattr(messagebox, n, lambda t, x, n=n, **k: meldungen.append((n, t, x)))

    def fokus(widget):
        """Tasten gehen an das Fenster mit dem Fokus - ohne ihn kaemen sie gar nicht an.
        Windows gibt den Fokus nicht immer beim ersten Mal her (anderes Fenster vorn)."""
        for _ in range(10):
            widget.focus_force()
            app.update()
            if widget.focus_get() is widget:
                return
            time.sleep(0.05)

    def esc(fenster):
        fokus(fenster)
        fenster.event_generate("<Escape>")
        app.update()

    def tippe(widget, taste):
        app.deiconify()
        app.lift()
        fokus(widget)
        widget.event_generate(taste)
        app.update()

    try:
        # --- gleiche Namen ---------------------------------------------------
        g1 = D.Student(vorname="Kim", nachname="Test", alias="kite1", bausteine=[D.Baustein(name="A")])
        g2 = D.Student(vorname="Kim", nachname="Test", alias="kite2", bausteine=[D.Baustein(name="B")])
        heute = date.today()
        rot = D.Student(vorname="Rita", nachname="Rot", sonstige_deadline=heute + timedelta(days=2))
        gelb = D.Student(vorname="Gerd", nachname="Gelb", sonstige_deadline=heute + timedelta(days=10))
        gruen = D.Student(vorname="Greta", nachname="Gruen", sonstige_deadline=heute + timedelta(days=40))
        app.az.students = [g1, g2, rot, gelb, gruen]
        app._liste_aktualisieren()
        texte = sorted(app.liste.item(i, "text") for i in app.liste.get_children())
        pruefe("G1 zwei gleichnamige Personen: die Liste baut auf, beide sind da, mit Alias",
               len(app.liste.get_children()) == 5 and "Kim Test (kite1)" in texte and "Kim Test (kite2)" in texte, texte)
        app.liste.selection_set(app._iid_von(g2))
        app.update()
        pruefe("G1b die Markierung zeigt genau diese Person", app.aktueller_schueler is g2)
        app.liste.selection_set([app._iid_von(g1), app._iid_von(g2)])
        app.update()
        pruefe("G1c Mehrfachauswahl trifft beide", app._ausgewaehlte_schueler() == [g1, g2])
        app.liste.selection_set(app._iid_von(g2))
        app.update()

        # --- Rueckgaengig: Person ---------------------------------------------
        menue = app._bearbeiten_menue
        pruefe("R0 am Anfang ist nichts zurueckzunehmen (Eintrag ausgegraut)",
               str(menue.entrycget(0, "state")) == "disabled" and menue.entrycget(0, "label") == "Rückgängig")
        app.schueler_entfernen()
        pruefe("R1 Person entfernt, der Menueeintrag nennt sie",
               not any(s is g2 for s in app.az.students)
               and menue.entrycget(0, "label") == "Rückgängig: „Kim Test“ entfernen"
               and str(menue.entrycget(0, "state")) == "normal", menue.entrycget(0, "label"))
        pruefe("R1b die Rueckfrage sagt, dass es zuruecknehmbar ist",
               any(m_[0] == "frage" and "+Z" in m_[2] for m_ in meldungen), meldungen[-1:])
        tippe(app.suche_feld, "<Control-z>")
        pruefe("R2 in der Suche gehoert Strg+Z dem Feld - nichts zurueckgeholt",
               not any(s is g2 for s in app.az.students))
        tippe(app.liste, "<Control-z>")
        pruefe("R3 Strg+Z holt sie zurueck - an ihren Platz, markiert und angezeigt",
               app.az.students[1] is g2 and app.aktueller_schueler is g2
               and app.liste.selection() == (app._iid_von(g2),), [s.voller_name for s in app.az.students])
        pruefe("R3b danach ist der Eintrag wieder ausgegraut", str(menue.entrycget(0, "state")) == "disabled")

        # --- Rueckgaengig: Bausteine ------------------------------------------
        ba, bb, bc = D.Baustein(name="Eins"), D.Baustein(name="Zwei"), D.Baustein(name="Drei")
        bb.lzk_online_1 = {"id": 91, "datum": "2026-12-01", "ergebnis": ""}
        g1.bausteine = [ba, bb, bc]
        g1.lzk_geloescht = [{"id": 5, "datum": "2026-11-01", "ergebnis": "", "titel": "Alt", "nummer": 1}]
        app._person_zeigen(g1)
        app.update()
        app.tabelle.selection_set(("1", "2"))
        app.update()
        app.baustein_entfernen()
        pruefe("R4 zwei Bausteine entfernt, die verknuepfte LZK zum Loeschen online gemerkt",
               g1.bausteine == [ba] and [g["id"] for g in g1.lzk_geloescht] == [5, 91])
        app.schueler_entfernen()                 # g1 ist angezeigt
        pruefe("R5 danach die Person entfernt - beides steht zum Zuruecknehmen an",
               not any(s is g1 for s in app.az.students) and len(app._rueckgaengig_stapel()) == 2)
        app.rueckgaengig()
        app.rueckgaengig()
        pruefe("R6 zweimal zurueck: Person und Bausteine wieder da, an ihren Plaetzen, dieselben Objekte",
               app.az.students[0] is g1 and len(g1.bausteine) == 3
               and all(x is y for x, y in zip(g1.bausteine, (ba, bb, bc))), [b.name for b in g1.bausteine])
        pruefe("R6b nur die eigene Vormerkung ist wieder weg, die aeltere bleibt",
               [g["id"] for g in g1.lzk_geloescht] == [5], g1.lzk_geloescht)
        pruefe("R6c die zurueckgeholten Bausteine sind markiert", set(app.tabelle.selection()) == {"1", "2"},
               app.tabelle.selection())
        pruefe("R6d ungespeichert markiert, Meldung in der Statuszeile",
               app.ungespeichert and app.status_leiste.cget("text").startswith("Rückgängig gemacht"))
        app.rueckgaengig()
        pruefe("R6e mehr gibt es nicht - das sagt die Statuszeile", "Nichts" in app.status_leiste.cget("text"))
        for i in range(25):
            app._rueckgaengig_merken(f"x{i}", lambda: "")
        pruefe("R7 gemerkt werden die letzten 20 Schritte",
               len(app._rueckgaengig_stapel()) == 20 and app._rueckgaengig_stapel()[0][0] == "x5")
        datei = D.Arbeitsstaende()
        datei.students = [D.Student(vorname="Neu", nachname="Datei")]
        neue_datei = os.path.join(TMP, "andere.json")
        datei.speichern(neue_datei)
        alte_az = app.az
        app._datei_einlesen(neue_datei)
        pruefe("R8 eine andere Datei geoeffnet: nichts mehr zurueckzunehmen",
               not app._rueckgaengig_stapel() and str(menue.entrycget(0, "state")) == "disabled")
        app.az = alte_az
        app._liste_aktualisieren()

        # --- Strg+F, Enter in der Talk-Tabelle -----------------------------------
        app.suche_var.set("Ki")
        tippe(app.liste, "<Control-f>")
        # focus_lastfor: wohin der Fokus des Fensters zeigt - auch wenn Windows gerade ein anderes vorn hat
        pruefe("K1 Strg+F springt in die Suche, der Inhalt ist markiert",
               app.focus_lastfor() is app.suche_feld and app.suche_feld.selection_present())
        app.suche_var.set("")
        bewertet = []
        app.talk_bewerten = lambda: bewertet.append(1)
        tippe(app.talk_tabelle, "<Return>")
        # Die Enter-Taste des Ziffernblocks laesst sich unter Windows nicht nachstellen - belegt ist sie.
        pruefe("K2 Enter in der Talk-Tabelle bewertet (wie der Doppelklick), auch die des Ziffernblocks",
               bewertet == [1] and app.talk_tabelle.bind("<KP_Enter>"), bewertet)
        del app.talk_bewerten

        # --- Farbfilter -------------------------------------------------------
        app._liste_aktualisieren()
        app.update()

        def zu_sehen():
            return sorted(app.liste.item(i, "text") for i in app.liste.get_children())

        app._farb_knoepfe["rot"].event_generate("<Button-1>")
        app.update()
        pruefe("F1 Klick auf 'rot': nur die rote Zeile", zu_sehen() == ["Rita Rot"], zu_sehen())
        pruefe("F1b die Farbe ist mit ✓ markiert, daneben wie viele zu sehen sind",
               app._farb_knoepfe["rot"].cget("text").startswith("✓ ")
               and not app._farb_knoepfe["gelb"].cget("text").startswith("✓")
               and app.farbfilter_hinweis.cget("text") == f"1 von {len(app.az.students)} · alle zeigen",
               app.farbfilter_hinweis.cget("text"))
        app._farb_knoepfe["gelb"].event_generate("<Button-1>")
        app.update()
        pruefe("F2 eine zweite Farbe kommt dazu", zu_sehen() == ["Gerd Gelb", "Rita Rot"], zu_sehen())
        app._farb_knoepfe["rot"].event_generate("<Button-1>")
        app.update()
        pruefe("F3 nochmal geklickt: die Farbe wieder heraus", zu_sehen() == ["Gerd Gelb"], zu_sehen())
        app.suche_var.set("Rita")
        app.update()
        pruefe("F3b Filter und Suche zusammen", zu_sehen() == [])
        app.suche_var.set("")
        app.farbfilter_hinweis.event_generate("<Button-1>")
        app.update()
        pruefe("F4 'alle zeigen' hebt den Filter auf",
               len(zu_sehen()) == len(app.az.students)
               and not any(c.cget("text").startswith("✓") for c in app._farb_knoepfe.values())
               and "anklicken" in app.farbfilter_hinweis.cget("text"))

        # --- Hinweise beim Oeffnen --------------------------------------------
        berichte = []

        class Bericht:
            def __init__(self, eltern, titel, text):
                berichte.append((titel, text))

        echt_bericht = setze("BerichtFenster", Bericht, A)
        neuer_stand = os.path.join(TMP, "neuer.json")
        schreib(neuer_stand, '{"format": "osk-arbeitsstaende", "version": 99, "students": []}')
        vorher = len(meldungen)
        try:
            app._datei_laden(neuer_stand)
        finally:
            setze("BerichtFenster", echt_bericht, A)
        pruefe("H1 Hinweise beim Oeffnen stehen im Berichtsfenster, nicht in einer Meldung",
               berichte and berichte[0][0] == "Hinweise beim Öffnen" and "neueren Version" in berichte[0][1]
               and not [x for x in meldungen[vorher:] if x[0] == "showwarning"], (berichte, meldungen[vorher:]))
        app.az = alte_az
        app._liste_aktualisieren()

        # --- Vorlage: doppelte Namen, Esc ------------------------------------
        vd = dialoge_baustein.VorlageDialog(app, ["Kreise", "Terme"], {})
        app.update()
        vd.neu_var.set("  kreise ")
        vd._hinzufuegen()
        pruefe("VL1 ein Name, der schon dasteht (Gross/klein egal): nicht doppelt, er wird markiert",
               len(vd.baum.get_children()) == 2 and "steht schon" in vd.hinweis.cget("text")
               and vd.baum.item(vd.baum.selection()[0], "text") == "Kreise")
        vd.neu_var.set("Parabeln")
        vd._hinzufuegen()
        pruefe("VL1b ein neuer Name kommt dazu, der Hinweis geht weg",
               len(vd.baum.get_children()) == 3 and vd.hinweis.cget("text") == "")
        antwort["ja"] = False
        vorher = len(meldungen)
        esc(vd)
        pruefe("VL2 Esc mit Aenderung fragt nach - bei Nein bleibt das Fenster",
               vd.winfo_exists() and [x[0] for x in meldungen[vorher:]] == ["frage"], meldungen[vorher:])
        antwort["ja"] = True
        esc(vd)
        pruefe("VL2b bei Ja zu, nichts uebernommen", not vd.winfo_exists() and vd.result is None)
        vd = dialoge_baustein.VorlageDialog(app, ["Kreise", "Kreise "], {})
        app.update()
        vorher = len(meldungen)
        vd._speichern()
        pruefe("VL3 Doppelte aus einer alten Liste: Speichern sagt es und bleibt offen",
               vd.winfo_exists() and vd.result is None and meldungen[vorher][0] == "showwarning")
        vd.baum.delete(vd.baum.get_children()[1])
        vd._speichern()
        pruefe("VL3b bereinigt: gespeichert", vd.result == ["Kreise"])
        vd = dialoge_baustein.VorlageDialog(app, ["Kreise"], {})
        app.update()
        vorher = len(meldungen)
        esc(vd)
        pruefe("VL4 Esc ohne Aenderung: zu ohne Frage", not vd.winfo_exists() and len(meldungen) == vorher)

        # --- Flammen-Vorschlag im Formular ------------------------------------
        T = D.LZK_ERGEBNIS_TEXT
        f = dialoge_baustein.BausteinDialog(app, D.Baustein(name="Kreise"), notenspiegel=D.Notenspiegel())
        app.update()
        f.vars["lzk_max_1"].set("22")
        f.vars["lzk_punkte_1"].set("20")
        e1 = f.vars["lzk_ergebnis_1"].get()
        f.vars["lzk_punkte_1"].set("15")
        e2 = f.vars["lzk_ergebnis_1"].get()
        f.vars["lzk_punkte_1"].set("8")
        e3 = f.vars["lzk_ergebnis_1"].get()
        pruefe("FV1 leeres Ergebnis: es folgt dem Vorschlag (90,9 % -> 3, 68,2 % -> 1, 36,4 % -> nicht bestanden)",
               (e1, e2, e3) == (T["3"], T["1"], T["nicht_bestanden"]), (e1, e2, e3))
        pruefe("FV1b die andere LZK bleibt davon unberuehrt", f.vars["lzk_ergebnis_2"].get() == T[""])
        f.vars["lzk_ergebnis_1"].set(T["2"])
        f.vars["lzk_punkte_1"].set("21")
        pruefe("FV2 eine eigene Wahl ueberschreibt er nie - er steht dann daneben",
               f.vars["lzk_ergebnis_1"].get() == T["2"]
               and f._punkte_info[1].cget("text").endswith(f"Vorschlag: {T['3']}"), f._punkte_info[1].cget("text"))
        f.destroy()
        vorh = D.Baustein(name="Terme", lzk_ergebnis_1="1", lzk_punkte_1="10", lzk_max_1="22")
        f = dialoge_baustein.BausteinDialog(app, vorh, notenspiegel=D.Notenspiegel())
        app.update()
        f.vars["lzk_punkte_1"].set("21")
        pruefe("FV3 ein schon eingetragenes Ergebnis bleibt", f.vars["lzk_ergebnis_1"].get() == T["1"])
        f.destroy()
        offen = D.Baustein(name="Terme", lzk_punkte_1="20", lzk_max_1="22")
        f = dialoge_baustein.BausteinDialog(app, offen, notenspiegel=D.Notenspiegel())
        app.update()
        pruefe("FV4 beim Oeffnen aendert er nichts (Abbrechen fragt nicht), steht aber daneben",
               f.vars["lzk_ergebnis_1"].get() == T[""] and f._formular_stand() == f._stand_beim_oeffnen
               and "Vorschlag" in f._punkte_info[1].cget("text"))
        f.destroy()
        app_zeile = D.Baustein(name="Lerntheke Kreise", bemerkung=D.LT_MARKER + " aus der App")
        f = dialoge_baustein.BausteinDialog(app, app_zeile, notenspiegel=D.Notenspiegel())
        app.update()
        f.vars["lzk_max_1"].set("22")
        f.vars["lzk_punkte_1"].set("20")
        pruefe("FV5 bei Zeilen aus der App nur daneben (das Ergebnis kommt aus OSKlar)",
               f.vars["lzk_ergebnis_1"].get() == T[""] and "Vorschlag" in f._punkte_info[1].cget("text"))
        f.destroy()

        # --- Word-Export ueber das Menue --------------------------------------
        hd = dialoge_talks.HjWordDialog(app, ["2627_1", "2526_2"], "2627_1", 5)
        app.update()
        pruefe("WD1 Auswahl steht auf dem vorgegebenen Halbjahr", hd.v_hj.get() == "2627_1")
        esc(hd)
        pruefe("WD1b Esc: zu, nichts gewaehlt", not hd.winfo_exists() and hd.result is None)
        hd = dialoge_talks.HjWordDialog(app, ["2627_1", "2526_2"], "9999_1", 5)
        app.update()
        gewaehlt = hd.v_hj.get()
        hd._ok()
        pruefe("WD1c unbekannte Vorgabe: das neueste; OK liefert es", gewaehlt == "2627_1" and hd.result == "2627_1")

        class Wahl:
            def __init__(self, eltern, halbjahre, vorgabe, anzahl):
                self.result = "2627_1"
                Wahl.anzahl = anzahl

        echt_dlg = setze("HjWordDialog", Wahl)
        echt_speichern = filedialog.asksaveasfilename
        ziel_doc = os.path.join(TMP, "export")
        filedialog.asksaveasfilename = lambda **k: ziel_doc
        app.wait_window = lambda w: None
        try:
            app.hj_word_exportieren()
            echt_word = setze("hj_zusammenfassungen_word", lambda *x, **k: (_ for _ in ()).throw(PermissionError()))
            vorher = len(meldungen)
            try:
                app.hj_word_exportieren()
            finally:
                setze("hj_zusammenfassungen_word", echt_word)
        finally:
            setze("HjWordDialog", echt_dlg)
            filedialog.asksaveasfilename = echt_speichern
            del app.wait_window
        pruefe("WD2 Datei -> Word: alle Personen, .docx angehaengt, Meldung unten",
               os.path.isfile(ziel_doc + ".docx") and Wahl.anzahl == len(app.az.students)
               and "als Word gespeichert" in app.status_leiste.cget("text"))
        pruefe("WD2b ist die Datei in Word offen: das sagt die Meldung",
               meldungen[vorher][0] == "showerror" and "in Word" in meldungen[vorher][2], meldungen[vorher:])
        dateimenue = app.nametowidget(app.cget("menu"))
        eintraege = [dateimenue.entrycget(i, "label") for i in range(dateimenue.index("end") + 1)
                     if dateimenue.type(i) == "cascade"]
        pruefe("WD3 Menue: Hilfe ist da", "Hilfe" in eintraege, eintraege)

        # --- Über ---------------------------------------------------------------
        vorher = len(meldungen)
        app.ueber_zeigen()
        text = meldungen[vorher][2]
        pruefe("U1 Über nennt Stand, Python/Tk, die Arbeitsdatei und die Tasten",
               f"Stand {app_hilfen.stand_text()}" in text and "Python" in text and "Tk" in text
               and "Arbeitsdatei:" in text and f"{app_hilfen.MEHRFACH_TASTE}+F" in text, text)
    finally:
        for n_, f_ in echt.items():
            setattr(messagebox, n_, f_)
        app.ungespeichert = False
        app.destroy()
else:
    print("--  Fenster-Pruefungen uebersprungen (kein Bildschirm)")

print(f"\n{ok} Prüfungen bestanden.")
