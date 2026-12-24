"""Loeschen beim Synchronisieren (Nutzerwunsch 2026-12-09).

- Online Geloeschtes (Talk, LZK an einem eigenen Baustein, Lerntheken-LZK in einer App-Zeile)
  steht in der Vorschau unter "🗑 Online gelöscht – hier auch löschen" - mit Haken.
- Hier Geloeschtes (LZK-Termin geleert, Baustein entfernt, Lerntheken-LZK geleert) laesst sich
  online loeschen - als Posten "→ online löschen" unter "⬆ Geht zum Server", mit Haken.
- Vorausgewaehlt nur, wenn dabei nichts verloren geht (hier: Ergebnis, Punkte/Note, Bemerkung,
  Talk-Bewertung; online: ein Ergebnis).
- App-Zeilen: Drei-Wege-Abgleich ueber den gemerkten Online-Termin - der Abruf holt hier
  Geloeschtes nicht zurueck, und das Senden legt online Geloeschtes nicht still wieder an.
"""
import copy
import importlib.util
import json
import os
import sys
from datetime import date, timedelta
from urllib import error

from pfade import WERKZEUG, setze  # noqa: E402
import dialoge_abgleich  # noqa: E402
for name in ("arbeitsstaende_data", "osk_sync", "arbeitsstaende_app"):
    sys.modules.pop(name, None)
import arbeitsstaende_data as D  # noqa: E402
import osk_sync  # noqa: E402

spec = importlib.util.spec_from_file_location("loeschapp", os.path.join(WERKZEUG, "arbeitsstaende_app.py"))
A = importlib.util.module_from_spec(spec)
spec.loader.exec_module(A)

ok = 0


def pruefe(name, bedingung, extra=""):
    global ok
    if not bedingung:
        print(("FAIL: " + name + (("\n      " + str(extra)) if extra else ""))
              .encode("ascii", "replace").decode("ascii"))
        sys.exit(1)
    ok += 1
    print("OK  " + name)


HEUTE = date.today()
IN14 = HEUTE + timedelta(days=14)
IN21 = HEUTE + timedelta(days=21)
IN28 = HEUTE + timedelta(days=28)
HJ14 = D.halbjahr_fuer_datum(IN14)
TITEL = {"kreise": "Baustein Kreise", "wz": "Baustein Wahrscheinlichkeit und Zufall"}


def lzk(i, key=None, thema="", typ="Basis", datum=IN14, **z):
    e = {"id": i, "lerntheke": key, "typ": typ, "datum": datum.isoformat() if datum else None,
         "status": "ausstehend", "pokale": 0, "thema": thema, "anfrage": None, "fach": "mathe"}
    e.update(z)
    return e


def link(i, datum=IN14, erg=""):
    return {"id": i, "datum": datum.isoformat() if datum else None, "ergebnis": erg}


def person(*bausteine, alias="ga.em", talks=()):
    return D.Student(vorname="Gabi", nachname="E", alias=alias, bausteine=list(bausteine), talks=list(talks))


def app_zeile(name, hj=HJ14, **z):
    return D.Baustein(name=name, status="In Bearbeitung", halbjahr=hj, bemerkung=D.LT_MARKER + " 3 Stationen", **z)


def plan_frei(st, eintraege):
    return D.lt_freie_lzk_senden(st, {"id": 7, "lzk": eintraege}, HEUTE, TITEL)


def loeschen(u, art):
    return [x for x in u if x.get("loeschen") == art]


# ===========================================================================
# A) Was verloren ginge
# ===========================================================================
pruefe("A1 Talk ohne Bewertung und Bemerkung: nichts", D.talk_verlust(D.MatheTalk()) == [])
pruefe("A2 Talk: Bewertung (auch nur ein Emoji) und Bemerkung",
       D.talk_verlust(D.MatheTalk(status="erledigt", flammen=2, bemerkung="gut")) == ["Bewertung", "Bemerkung"]
       and D.talk_verlust(D.MatheTalk(emoji="🤩")) == ["Bewertung"])
b = D.Baustein(name="X", lzk_datum_1=IN14, lzk_ergebnis_1="2", lzk_punkte_1="18", lzk_bem_1="Teil 1",
               lzk_datum_2=IN21, lzk_note_2="3")
pruefe("A3 LZK: Ergebnis, Punkte/Note, Bemerkung - nur der Termin ist kein Verlust",
       D.lzk_verlust(b, 1) == ["Ergebnis", "Punkte/Note", "Bemerkung"] and D.lzk_verlust(b, 2) == ["Punkte/Note"]
       and D.lzk_verlust(D.Baustein(lzk_datum_1=IN14), 1) == [])
b.lzk_online_1, b.lzk_app_stand = link(5), {"1": IN14.isoformat(), "2": IN21.isoformat()}
D.lzk_platz_leeren(b, 1)
pruefe("A4 Platz leeren: alles an LZK 1 weg, LZK 2 bleibt",
       not D.lzk_belegt(b, 1) and b.lzk_app_stand == {"2": IN21.isoformat()} and b.lzk_datum_2 == IN21
       and b.lzk_note_2 == "3", b)

# ===========================================================================
# B) Eigener Baustein, online geloescht -> hier loeschen anbieten
# ===========================================================================
k = D.Baustein(name="Kreise", lzk_datum_1=IN14, lzk_online_1=link(70))
a, u, _ = plan_frei(person(k), [])
w = loeschen(u, "hier")
pruefe("B1 online weg, hier unveraendert: nichts angelegt, 'hier loeschen' ohne Verlust",
       a == [] and len(w) == 1 and w[0]["baustein"] is k and w[0]["nummer"] == 1 and w[0]["verlust"] == []
       and w[0]["datum"] == IN14 and "online gelöscht" in w[0]["grund"], (a, u))
k = D.Baustein(name="Kreise", lzk_datum_1=IN14, lzk_online_1=link(70), lzk_punkte_1="12", lzk_bem_1="krank")
_, u, _ = plan_frei(person(k), [])
pruefe("B2 mit Punkten und Bemerkung: das steht als Verlust dabei",
       loeschen(u, "hier")[0]["verlust"] == ["Punkte/Note", "Bemerkung"], u)
k = D.Baustein(name="Kreise", lzk_datum_1=IN14, lzk_online_1=link(70))
_, u, _ = plan_frei(person(k), [lzk(70, thema="Kreise", anfrage="offen")])
pruefe("B3 online noch da (nur kein fester Termin): kein Loeschen, nur ein Hinweis",
       loeschen(u, "hier") == [] and any("kein fester Termin" in x["grund"] for x in u), u)
k1 = D.Baustein(name="Kreise", lzk_datum_1=IN14, lzk_online_1=link(70))
k2 = D.Baustein(name="Kreise B", lzk_datum_1=IN14, lzk_online_1=link(70))
_, u, _ = plan_frei(person(k1, k2), [lzk(70, thema="Kreise")])
pruefe("B4 mit zwei Bausteinen verknuepft: weder Loeschen noch doppelter Hinweis (meldet das Synchronisieren)",
       loeschen(u, "hier") == [] and not any("kein fester Termin" in x["grund"] for x in u), u)
k = D.Baustein(name="Kreise", lzk_datum_1=IN21, lzk_online_1=link(70))
a, u, _ = plan_frei(person(k), [])
pruefe("B5 hier neu terminiert: neue LZK anlegen wie bisher (kein Loeschen)",
       [x["art"] for x in a] == ["anlegen"] and loeschen(u, "hier") == [], (a, u))

# ===========================================================================
# C) Eigener Baustein, hier geloescht -> online loeschen anbieten
# ===========================================================================
k = D.Baustein(name="Kreise", lzk_online_1=link(70))
a, u, _ = plan_frei(person(k), [lzk(70, thema="Kreise")])
o = loeschen(u, "online")
pruefe("C1 hier geleert, online unveraendert: nichts gesendet, online loeschen angeboten (ohne Ergebnis)",
       a == [] and len(o) == 1 and o[0]["id"] == 70 and o[0]["online_erg"] == "" and o[0]["baustein"] is k
       and o[0]["user_id"] == 7, (a, u))
k = D.Baustein(name="Kreise", lzk_online_1=link(70, erg="2"))
a, u, _ = plan_frei(person(k), [lzk(70, thema="Kreise", status="bestanden", pokale=2)])
pruefe("C2 bewertet und hier samt Ergebnis geleert: Ergebnis geht NICHT als 'ausstehend' hinaus, "
       "Loeschen mit Ergebnis angeboten", a == [] and loeschen(u, "online")[0]["online_erg"] == "2", (a, u))
k = D.Baustein(name="Kreise", lzk_online_1=link(70))
a, u, _ = plan_frei(person(k), [lzk(70, thema="Kreise", datum=IN21)])
pruefe("C3 online inzwischen verschoben: kein Loeschen", loeschen(u, "online") == [] and a == [], (a, u))
k = D.Baustein(name="Kreise", lzk_online_1=link(70))
a, u, _ = plan_frei(person(k), [lzk(70, thema="Kreise", status="bestanden", pokale=1)])
pruefe("C4 online inzwischen bewertet: kein Loeschen, Hinweis", loeschen(u, "online") == [] and a == []
       and any("inzwischen bewertet" in x["grund"] for x in u), (a, u))

# ===========================================================================
# D) Baustein entfernt
# ===========================================================================
weg = D.Baustein(name="Prozente", lzk_datum_1=IN14, lzk_online_1=link(80), lzk_datum_2=IN21,
                 lzk_online_2=link(81, IN21, "1"), lzk_datum_3=IN28)
st = person(weg)
pruefe("D1 zwei LZK verknuepft (die dritte nicht)", D.lzk_verknuepft_anzahl(weg) == 2)
pruefe("D2 App-Zeilen: keine", D.lzk_verknuepft_anzahl(app_zeile("Baustein Kreise", lzk_online_1=link(1))) == 0)
pruefe("D3 merken: beide, nicht doppelt",
       D.lzk_geloescht_merken(st, weg) == 2 and D.lzk_geloescht_merken(st, weg) == 0
       and [(g["id"], g["nummer"], g["titel"]) for g in st.lzk_geloescht] == [(80, 1, "Prozente"), (81, 2, "Prozente")])
st.bausteine = [D.Baustein(name="Prozente")]                    # gleichnamiger Baustein bleibt
konto = {"id": 7, "lzk": [lzk(80, thema="Prozente"), lzk(81, thema="Prozente", typ="Aufbau", datum=IN21,
                                                         status="bestanden", pokale=1)]}
pruefe("D4 das Zuordnen fragt nicht nach ihnen", D.lzk_zuordnungen(st, konto, TITEL, {}) == [])
paare, _ = D.lt_freie_lzk_abgleich(st, konto, TITEL)
pruefe("D5 auch der Titel ordnet sie dem gleichnamigen Baustein nicht zu", paare == [], paare)
a, u, _ = D.lt_freie_lzk_senden(st, konto, HEUTE, TITEL)
o = loeschen(u, "online")
pruefe("D6 online loeschen angeboten - beide, mit Ergebnis bei der bewerteten",
       a == [] and [(x["id"], x["online_erg"], x["geloescht"] is not None) for x in o] == [(80, "", True), (81, "1", True)],
       (a, u))
st2 = copy.deepcopy(st)
hinw = D.lzk_geloescht_bereinigen(st2, {"lzk": [lzk(81, thema="Prozente", typ="Aufbau", datum=IN28)]})
pruefe("D7 bereinigen: online weg -> vergessen; online geaendert -> vergessen mit Hinweis",
       st2.lzk_geloescht == [] and len(hinw) == 1 and "inzwischen geändert" in hinw[0], hinw)
D.lzk_nach_online_loeschen(o[0])
pruefe("D8 nach dem Loeschen online: die gemerkte LZK ist vergessen, die andere bleibt",
       [g["id"] for g in st.lzk_geloescht] == [81])

# ===========================================================================
# E) App-Zeilen: Drei-Wege-Abgleich
# ===========================================================================
z = app_zeile("Baustein Kreise", lzk_datum_1=IN14, lzk_app_stand={"1": IN14.isoformat()})
D._app_lzk_abrufen(z, 1, IN21)
pruefe("E1 hier unveraendert: der neue Online-Termin kommt herein und wird gemerkt",
       z.lzk_datum_1 == IN21 and z.lzk_app_stand == {"1": IN21.isoformat()})
z = app_zeile("Baustein Kreise", lzk_datum_1=IN28, lzk_app_stand={"1": IN14.isoformat()})
D._app_lzk_abrufen(z, 1, IN14)
pruefe("E2 hier verschoben, online unveraendert: bleibt (bis 2026-12-09 holte der Abruf den alten zurueck)",
       z.lzk_datum_1 == IN28)
z = app_zeile("Baustein Kreise", lzk_datum_1=None, lzk_app_stand={"1": IN14.isoformat()})
D._app_lzk_abrufen(z, 1, IN14)
pruefe("E3 hier geloescht, online unveraendert: bleibt geloescht", z.lzk_datum_1 is None)
z = app_zeile("Baustein Kreise", lzk_datum_1=None, lzk_app_stand={"1": IN14.isoformat()})
D._app_lzk_abrufen(z, 1, IN21)
pruefe("E4 hier geloescht, online inzwischen verschoben: online gewinnt", z.lzk_datum_1 == IN21)
z = app_zeile("Baustein Kreise", lzk_datum_1=IN28)
D._app_lzk_abrufen(z, 1, IN14)
pruefe("E5 aeltere Datei (kein gemerkter Stand): wie bisher, online gewinnt - und wird gemerkt",
       z.lzk_datum_1 == IN14 and z.lzk_app_stand == {"1": IN14.isoformat()})
z = app_zeile("Baustein Kreise", lzk_datum_1=IN14, lzk_app_stand={"1": IN14.isoformat()})
D._app_lzk_abrufen(z, 1, None)
pruefe("E6 online keine LZK (oder nur eine Anfrage): hier bleibt alles", z.lzk_datum_1 == IN14
       and z.lzk_app_stand == {"1": IN14.isoformat()})


def plan_app(st, eintraege):
    return D.lt_lzk_aenderungen(st, {"id": 7, "lzk": eintraege}, TITEL)


z = app_zeile("Baustein Kreise", lzk_datum_1=IN14, lzk_app_stand={"1": IN14.isoformat()})
a, u = plan_app(person(z), [])
pruefe("E7 online geloescht, hier unveraendert: NICHT neu anlegen, 'hier loeschen' anbieten",
       a == [] and len(loeschen(u, "hier")) == 1 and loeschen(u, "hier")[0]["baustein"] is z, (a, u))
z = app_zeile("Baustein Kreise", lzk_datum_1=IN14)
a, u = plan_app(person(z), [])
pruefe("E8 aeltere Datei ohne gemerkten Stand: wie bisher (anlegen)", [x["neu"] for x in a] == [IN14]
       and loeschen(u, "hier") == [], (a, u))
z = app_zeile("Baustein Kreise", lzk_datum_1=IN21, lzk_app_stand={"1": IN14.isoformat()})
a, u = plan_app(person(z), [])
pruefe("E9 online geloescht, hier neu terminiert: anlegen", [x["neu"] for x in a] == [IN21], (a, u))
z = app_zeile("Baustein Kreise", lzk_datum_1=None, lzk_app_stand={"1": IN14.isoformat()})
a, u = plan_app(person(z), [lzk(40, "kreise", status="bestanden", pokale=2)])
o = loeschen(u, "online")
pruefe("E10 hier geloescht, online unveraendert: online loeschen angeboten (mit Ergebnis)",
       a == [] and len(o) == 1 and o[0]["id"] == 40 and o[0]["online_erg"] == "2", (a, u))
z = app_zeile("Baustein Kreise", lzk_datum_1=None, lzk_app_stand={"1": IN21.isoformat()})
a, u = plan_app(person(z), [lzk(40, "kreise")])
pruefe("E11 hier geloescht, online inzwischen verschoben: nur der bisherige Hinweis",
       a == [] and loeschen(u, "online") == [] and any("lokal kein Termin" in x["grund"] for x in u), u)
z = app_zeile("Baustein Kreise", lzk_datum_1=IN21, lzk_app_stand={"1": IN14.isoformat()})
a, _ = plan_app(person(z), [lzk(40, "kreise")])
D.lzk_app_gesendet(a[0])
pruefe("E12 nach dem Senden ist der gesendete Termin der gemerkte Stand",
       z.lzk_app_stand == {"1": IN21.isoformat()} and a[0]["baustein"] is z and a[0]["nummer"] == 1)
D.lzk_nach_online_loeschen({"baustein": z, "nummer": 1})
pruefe("E13 nach dem Loeschen online: gemerkter Stand weg", z.lzk_app_stand == {})

# Ganzer Abruf (lt_zeilen_aktualisieren): neue Zeile merkt den Online-Termin
st = person()
D.lt_zeilen_aktualisieren(st, {}, {}, [lzk(40, "kreise")], [{"key": "kreise", "title": "Baustein Kreise", "total": 10}])
pruefe("E14 neue App-Zeile: Termin und gemerkter Stand", len(st.bausteine) == 1
       and st.bausteine[0].lzk_datum_1 == IN14 and st.bausteine[0].lzk_app_stand == {"1": IN14.isoformat()},
       st.bausteine)
st.bausteine[0].lzk_datum_1 = None
D.lt_zeilen_aktualisieren(st, {}, {}, [lzk(40, "kreise")], [{"key": "kreise", "title": "Baustein Kreise", "total": 10}])
pruefe("E15 erneuter Abruf holt den hier geloeschten Termin nicht zurueck", st.bausteine[0].lzk_datum_1 is None)

# ===========================================================================
# F) Speichern und Laden
# ===========================================================================
st = person(app_zeile("Baustein Kreise", lzk_datum_1=IN14, lzk_app_stand={"1": IN14.isoformat()}),
            D.Baustein(name="Terme"))
st.lzk_geloescht = [{"id": 80, "datum": IN14.isoformat(), "ergebnis": "", "titel": "Prozente", "nummer": 1}]
az = D.Arbeitsstaende()
az.students = [st]
roh = json.loads(json.dumps(az.als_dict(), ensure_ascii=False))
az2 = D.Arbeitsstaende()
az2.aus_dict(roh)
q = az2.students[0]
pruefe("F1 gemerkter Stand und gemerkte LZK ueberstehen Speichern und Laden",
       q.bausteine[0].lzk_app_stand == {"1": IN14.isoformat()} and q.lzk_geloescht == st.lzk_geloescht,
       (q.bausteine[0].lzk_app_stand, q.lzk_geloescht))
pruefe("F2 ein Baustein ohne gemerkten Stand und eine Person ohne gemerkte LZK schreiben nichts Neues",
       "lzk_app_stand" not in roh["personen"][0]["bausteine"][1]
       and "lzk_geloescht" not in D.student_als_dict(person()), roh["personen"][0]["bausteine"][1])
alt = D.student_aus_dict({"vorname": "A", "nachname": "B", "bausteine": [{"name": "X"}]})
pruefe("F3 aeltere Datei: leer", alt.lzk_geloescht == [] and alt.bausteine[0].lzk_app_stand == {})
kaputt = D.student_aus_dict({"vorname": "A", "nachname": "B", "lzk_geloescht": [{"id": "x"}, 5, {"id": 3, "nummer": 9}],
                             "bausteine": [{"name": "X", "lzk_app_stand": {"1": "kein Datum", "7": "2026-12-01"}}]})
pruefe("F4 Unsinn in der Datei wird verworfen bzw. berichtigt",
       kaputt.lzk_geloescht == [{"id": 3, "datum": None, "ergebnis": "", "titel": "", "nummer": 1}]
       and kaputt.bausteine[0].lzk_app_stand == {}, (kaputt.lzk_geloescht, kaputt.bausteine[0].lzk_app_stand))

# ===========================================================================
# G) Loeschen online (osk_sync)
# ===========================================================================
c = osk_sync.AppClient.__new__(osk_sync.AppClient)
pfade = []
c._delete = lambda p: pfade.append(p) or {"ok": True}
pruefe("G1 loeschen: DELETE auf die LZK", c.lzk_loeschen(42) is True and pfade == ["/api/admin/lzk/42"], pfade)


def wirf(code):
    def f(p):
        raise error.HTTPError(p, code, "x", {}, None)
    return f


c._delete = wirf(404)
pruefe("G2 schon weg (404): kein Fehler, False", c.lzk_loeschen(42) is False)
c._delete = wirf(500)
try:
    c.lzk_loeschen(42)
    geworfen = False
except ValueError:
    geworfen = True
pruefe("G3 anderer Fehler: wird gemeldet", geworfen)

# ===========================================================================
# H) Synchronisieren, ganz, mit Attrappen
# ===========================================================================
aufrufe = []


class Client:
    def __init__(self, konten):
        self.konten = konten
    def lzk_aendern(self, lzk_id, datum=None, status=None, pokale=None):
        aufrufe.append(("aendern", lzk_id))
    def lzk_setzen(self, *a):
        aufrufe.append(("setzen",) + a)
    def lzk_anlegen(self, *a):
        aufrufe.append(("anlegen",) + a)
        return 999
    def lzk_loeschen(self, lzk_id):
        aufrufe.append(("loeschen", lzk_id))
        for k in self.konten:
            k["lzk"] = [e for e in k["lzk"] if e["id"] != lzk_id]
        return True
    def fach_id(self, key):
        return 1
    def halbjahr_uebersicht(self):
        return {"halbjahre": [], "subjects": [],
                "students": [{"username": k["username"], "byHalbjahr": {}} for k in self.konten]}
    def lerntheken_meta(self):
        return [{"key": k, "title": t, "total": 10} for k, t in TITEL.items()]
    def lerntheken_titel(self):
        return TITEL
    def studierende(self):
        return copy.deepcopy(self.konten)
    def mathe_talks(self):
        return []


# Gabi: alles, was es zu loeschen gibt
frei_weg = D.Baustein(name="Terme", halbjahr=HJ14, lzk_datum_1=IN14, lzk_online_1=link(70))            # online weg
frei_weg_bem = D.Baustein(name="Brüche", halbjahr=HJ14, lzk_datum_1=IN14, lzk_online_1=link(71),
                          lzk_bem_1="Nachschreiben")                                                     # online weg, Verlust
frei_hier = D.Baustein(name="Prozente", halbjahr=HJ14, lzk_online_1=link(72))                           # hier geleert
frei_hier_bew = D.Baustein(name="Zinsen", halbjahr=HJ14, lzk_online_1=link(73, erg="2"))                # hier geleert, bewertet
entfernt = D.Baustein(name="Geometrie", halbjahr=HJ14, lzk_datum_1=IN14, lzk_online_1=link(74))         # wird entfernt
entfernt2 = D.Baustein(name="Statistik", halbjahr=HJ14, lzk_datum_1=IN14, lzk_online_1=link(75))        # entfernt, online verschoben
app_hier = app_zeile("Baustein Kreise", lzk_datum_1=None, lzk_app_stand={"1": IN14.isoformat()})        # hier geleert
app_weg = app_zeile("Baustein Wahrscheinlichkeit und Zufall", lzk_datum_1=IN21,
                    lzk_app_stand={"1": IN21.isoformat()})                                              # online weg
t_leer = D.MatheTalk(rolle="zugehoert", online_id=501, datum=IN14, halbjahr=HJ14, thema="Pythagoras")
t_bem = D.MatheTalk(rolle="gehalten", online_id=502, datum=IN14, halbjahr=HJ14, thema="Brüche", bemerkung="gut vorbereitet")
gabi = person(frei_weg, frei_weg_bem, frei_hier, frei_hier_bew, entfernt, entfernt2, app_hier, app_weg,
              talks=[t_leer, t_bem])
for b in (entfernt, entfernt2):
    D.lzk_geloescht_merken(gabi, b)
    gabi.bausteine.remove(b)
client = Client([{"id": 7, "username": "ga.em", "aktiv": True, "progress": {},
                  "lzk": [lzk(72, thema="Prozente"), lzk(73, thema="Zinsen", status="bestanden", pokale=2),
                          lzk(74, thema="Geometrie"), lzk(75, thema="Statistik", datum=IN21), lzk(40, "kreise")]}])
gesehen = {}


class DialogAttrappe:
    """Nimmt die Vorauswahl, wie ein Klick auf 'Ausgewählte übernehmen'."""
    def __init__(self, parent, posten, hinweise, klasse, abruf_text):
        gesehen["posten"], gesehen["hinweise"] = posten, hinweise
        self.result = {i for i, p in enumerate(posten) if p.get("an", True)}


class ZuordnenAttrappe:
    def __init__(self, parent, ablauf):
        gesehen["fragen"] = [z["titel"] for _, z in ablauf.fragen]


setze("SyncDialog", DialogAttrappe, A)
setze("LzkZuordnenDialog", ZuordnenAttrappe, A)
app_ = A.App.__new__(A.App)
app_.az = D.Arbeitsstaende()
app_.az.students = [gabi]
app_.az.lzk_ziele = {"lt:kreise": {"name": D.LZK_ZIEL_NIE, "titel": "Baustein Kreise"}}
app_._lt_client, app_._lt_klasse, app_._lt_konten, app_._lt_titel = None, None, None, None
merk = {"bericht": "", "melde": ""}
app_._dubletten_melden = lambda t: False
app_._lt_paare = lambda: [("Gabi", "E", "ga.em")]
app_._lt_anmelden = lambda still=False: (client, "M3M4")
app_.wait_window = lambda d: None
for name in ("_detail_anzeigen", "_liste_aktualisieren", "_markiere_ungespeichert", "_talks_anzeigen"):
    setattr(app_, name, lambda *a: None)
app_._bericht = lambda t, x: merk.__setitem__("bericht", x)
app_._melde = lambda x: merk.__setitem__("melde", x)
app_.synchronisieren()

posten = {(p["art"], p["text"].split(" ")[0] if p["art"] == "talk_weg" else p["u"]["titel"]): p
          for p in gesehen["posten"]}
arten = sorted((p["gruppe"], p["art"], p["an"]) for p in gesehen["posten"])
pruefe("H1 die Vorschau zeigt alles zu Loeschende, in der richtigen Gruppe",
       arten == sorted([("weg", "lzk_weg", True), ("weg", "lzk_weg", False), ("weg", "lzk_weg", True),
                        ("weg", "talk_weg", True), ("weg", "talk_weg", False),
                        ("raus", "lzk_loeschen", True), ("raus", "lzk_loeschen", False),
                        ("raus", "lzk_loeschen", True), ("raus", "lzk_loeschen", True)]), arten)
texte = "\n".join(p["text"] for p in gesehen["posten"])
pruefe("H2 die Texte sagen, was verloren ginge",
       "hier steht noch: Bemerkung (geht mit verloren)" in texte
       and "online bewertet (" in texte and "Baustein hier entfernt → online löschen" in texte, texte)
pruefe("H3 nicht als Hinweis doppelt", not any("Synchronisieren" in h[1] for h in gesehen["hinweise"]),
       gesehen["hinweise"])
pruefe("H4 nicht gefragt: Kreise (gemerkt 'nie') und die unveraendert entfernte LZK",
       "Geometrie" not in gesehen.get("fragen", []) and "Baustein Kreise" not in gesehen.get("fragen", []),
       gesehen.get("fragen"))
pruefe("H4b online inzwischen verschoben: nicht geloescht, Hinweis, und wieder zum Zuordnen gefragt",
       75 not in [g["id"] for g in gabi.lzk_geloescht] and "Statistik" in gesehen.get("fragen", [])
       and any("inzwischen geändert" in h[1] for h in gesehen["hinweise"]),
       (gabi.lzk_geloescht, gesehen.get("fragen"), gesehen["hinweise"]))
geloescht_online = sorted(x[1] for x in aufrufe if x[0] == "loeschen")
pruefe("H5 online geloescht: nur das Vorausgewaehlte (nicht die bewertete 73)",
       geloescht_online == [40, 72, 74], aufrufe)
pruefe("H6 sonst nichts gesendet oder angelegt", all(x[0] == "loeschen" for x in aufrufe), aufrufe)
pruefe("H7 hier geloescht: online Geloeschtes ohne Verlust, der Talk ohne Bewertung/Bemerkung",
       not D.lzk_belegt(frei_weg, 1) and app_weg.lzk_datum_1 is None and app_weg.lzk_app_stand == {}
       and t_leer not in gabi.talks, (frei_weg, app_weg))
pruefe("H8 mit Verlust bleibt es stehen (nicht angehakt)",
       frei_weg_bem.lzk_datum_1 == IN14 and frei_weg_bem.lzk_bem_1 == "Nachschreiben"
       and any(t is t_bem for t in gabi.talks) and frei_hier_bew.lzk_online_1 is not None)
pruefe("H9 nach dem Loeschen online: Verknuepfung, gemerkter Stand und gemerkte LZK geloest",
       frei_hier.lzk_online_1 is None and app_hier.lzk_app_stand == {} and gabi.lzk_geloescht == [],
       (frei_hier.lzk_online_1, app_hier.lzk_app_stand, gabi.lzk_geloescht))
pruefe("H10 der Bericht nennt beide Richtungen",
       "🗑 Gabi E · Terme (LZK 1)" in merk["bericht"] and "online gelöscht" in merk["bericht"]
       and "hier gelöscht" in merk["bericht"], merk["bericht"])
aufrufe.clear()
app_.synchronisieren()
arten2 = sorted((p["art"], p["an"]) for p in gesehen["posten"])
pruefe("H11 zweiter Lauf: nur noch das Nicht-Angehakte, wieder nicht vorausgewaehlt; nichts gesendet",
       arten2 == [("lzk_loeschen", False), ("lzk_weg", False), ("talk_weg", False)] and aufrufe == [],
       (arten2, aufrufe))

# Entfernen-Knopf: fragt mit Hinweis und merkt die LZK
gefragt = []
A.messagebox.askyesno = lambda titel, text, **k: gefragt.append(text) or True
st = person(D.Baustein(name="Geometrie", lzk_datum_1=IN14, lzk_online_1=link(90)))
app_.aktueller_schueler = st


class Auswahl:
    def selection(self):
        return ("0",)


app_.tabelle = Auswahl()
app_.baustein_entfernen()
pruefe("H12 Baustein entfernen: Frage nennt die Verknuepfung, LZK gemerkt",
       st.bausteine == [] and [g["id"] for g in st.lzk_geloescht] == [90]
       and "mit OSKlar verknüpft" in gefragt[0], gefragt)
gefragt.clear()
st = person(D.Baustein(name="Ohne"))
app_.aktueller_schueler = st
app_.baustein_entfernen()
pruefe("H13 ... ohne Verknuepfung: Frage wie bisher", gefragt == ["Baustein „Ohne“ entfernen?"], gefragt)

# ===========================================================================
# I) Das echte Fenster (nur mit Bildschirm)
# ===========================================================================
try:
    import tkinter as tk
    probe = tk.Tk()
    probe.destroy()
    bildschirm = True
except Exception:
    bildschirm = False
if bildschirm:
    spec2 = importlib.util.spec_from_file_location("loeschapp2", os.path.join(WERKZEUG, "arbeitsstaende_app.py"))
    B = importlib.util.module_from_spec(spec2)
    spec2.loader.exec_module(B)
    B.App._zuletzt_oeffnen = lambda self: None
    fenster = B.App()
    fenster.withdraw()
    posten = [{"gruppe": "weg", "person": "A", "text": "Talk weg", "an": True},
              {"gruppe": "weg", "person": "A", "text": "LZK weg – hier steht noch: Bemerkung", "an": False},
              {"gruppe": "raus", "person": "B", "text": "→ online löschen", "an": True}]
    dlg = dialoge_abgleich.SyncDialog(fenster, posten, [], "M3M4", "Bericht")
    fenster.update()
    wurzeln = [dlg.baum.item(k, "text") for k in dlg.baum.get_children()]
    pruefe("I1 eigene Gruppe 'Online gelöscht' zwischen herein und raus",
           # Seit 2026-12-24 mit ☑/☐ davor (ein Klick hakt alle darin an/ab), teilweise mit Anzahl.
           wurzeln == ["☐ 🗑 Online gelöscht – hier auch löschen (1 von 2)", "☑ ⬆ Geht zum Server (1)"], wurzeln)
    pruefe("I2 Vorauswahl sichtbar", dlg.baum.item("0", "text").startswith("☑")
           and dlg.baum.item("1", "text").startswith("☐"))
    dlg._ok()
    pruefe("I3 Uebernehmen liefert die Vorauswahl", dlg.result == {0, 2}, dlg.result)
    fenster.destroy()
else:
    print("--  Oberflaechen-Pruefungen uebersprungen (kein Bildschirm)")

print(f"\n{ok} Prüfungen bestanden.")
