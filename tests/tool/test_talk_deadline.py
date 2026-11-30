"""Prueft: der naechste eigene Talk (Vortrag oder Mit-Vortrag) zaehlt in der Personenliste als
"naechste Deadline" mit (Nutzerwunsch 2026-11-30) - wie LZK und frei gesetzte Deadline, der
frueheste Termin gewinnt. Zuhoeren, Vergangenes, Bewertetes und Ausgefallenes zaehlen nicht."""
import sys
from datetime import date, timedelta

from pfade import WERKZEUG  # noqa: E402
for name in ("arbeitsstaende_data", "osk_sync", "arbeitsstaende_app"):
    sys.modules.pop(name, None)
import arbeitsstaende_data as D  # noqa: E402
import arbeitsstaende_app as A   # noqa: E402

ok = 0


def pruefe(name, bedingung, extra=""):
    global ok
    if not bedingung:
        print(("FAIL: " + name + (("\n      " + str(extra)) if extra else ""))
              .encode("ascii", "replace").decode("ascii"))
        sys.exit(1)
    ok += 1
    print("OK  " + name)


HEUTE = date(2026, 11, 30)
IN3, IN5, IN10, IN20 = (HEUTE + timedelta(days=n) for n in (3, 5, 10, 20))
az = D.Arbeitsstaende()


def talk(datum, rolle="gehalten", **k):
    return D.MatheTalk(**{"rolle": rolle, "datum": datum, "thema": "Satz des Pythagoras", **k})


def person(*talks, bausteine=(), **k):
    return D.Student(vorname="Mia", nachname="Muster", talks=list(talks), bausteine=list(bausteine), **k)


def frist(st):
    return az.deadline_info(st, HEUTE)


ohne_termin = D.Baustein(name="Kreise", status="In Bearbeitung")      # -> "Frist vereinbaren!"

# ===========================================================================
# A) Welcher Talk zaehlt
# ===========================================================================
pruefe("A1 eigener Vortrag in 5 Tagen: Datum und Anlass 'Talk: Thema'",
       frist(person(talk(IN5))) == (IN5, "Talk: Satz des Pythagoras"), frist(person(talk(IN5))))
pruefe("A2 Mit-Vortrag zaehlt auch", frist(person(talk(IN5, "mitvortrag")))[0] == IN5)
pruefe("A3 Zuhoeren zaehlt nicht", frist(person(talk(IN5, "zugehoert"))) == ("", ""))
pruefe("A4 heute zaehlt noch, gestern nicht mehr",
       frist(person(talk(HEUTE)))[0] == HEUTE and frist(person(talk(HEUTE - timedelta(days=1)))) == ("", ""))
pruefe("A5 schon bewertet (✓ oder ✗): keine Frist mehr",
       frist(person(talk(IN5, status="erledigt"))) == ("", "")
       and frist(person(talk(IN5, status="nicht_erledigt"))) == ("", ""))
pruefe("A6 ausgefallen oder online geloescht (online_fehlt): zaehlt nicht",
       frist(person(talk(IN5, online_fehlt=True))) == ("", ""))
pruefe("A7 ohne Datum: zaehlt nicht", frist(person(talk(None))) == ("", ""))
pruefe("A8 ohne Thema: Anlass 'Talk'", frist(person(talk(IN5, thema=""))) == (IN5, "Talk"))
pruefe("A9 mehrere: der frueheste, am selben Tag der fruehere",
       frist(person(talk(IN10, thema="B"), talk(IN5, thema="A", uhrzeit="10:00"),
                    talk(IN5, thema="C", uhrzeit="08:30")))
       == (IN5, "Talk: C"))

# ===========================================================================
# B) Mit LZK und frei gesetzter Deadline
# ===========================================================================
lzk3 = D.Baustein(name="Kreise", status="In Bearbeitung", lzk_datum_1=IN3)
lzk10 = D.Baustein(name="Kreise", status="In Bearbeitung", lzk_datum_1=IN10)
pruefe("B1 LZK frueher als der Talk: die LZK", frist(person(talk(IN5), bausteine=[lzk3])) == (IN3, "LZK"))
pruefe("B2 Talk frueher als die LZK: der Talk",
       frist(person(talk(IN5), bausteine=[lzk10])) == (IN5, "Talk: Satz des Pythagoras"))
pruefe("B3 frei gesetzte Deadline frueher: die",
       frist(person(talk(IN5), sonstige_deadline=IN3, sonstige_deadline_bemerkung="Referat")) == (IN3, "Referat"))
pruefe("B4 ueberfaellige LZK (vorbei, nicht geschrieben) bleibt vorne",
       frist(person(talk(IN5), bausteine=[D.Baustein(name="K", status="In Bearbeitung",
                                                     lzk_datum_1=HEUTE - timedelta(days=4))]))[1] == "LZK")
pruefe("B5 'Frist vereinbaren!' tritt hinter den Talk zurueck (wie hinter eine frei gesetzte Deadline)",
       frist(person(bausteine=[ohne_termin])) == ("Frist vereinbaren!", "Kreise")
       and frist(person(talk(IN20), bausteine=[ohne_termin])) == (IN20, "Talk: Satz des Pythagoras"))
pruefe("B6 Dringlichkeit nach dem Talk: in 5 Tagen rot, in 10 gelb, in 20 gruen",
       [D.dringlichkeit(frist(person(talk(d)))[0], HEUTE) for d in (IN5, IN10, IN20)] == ["rot", "gelb", "gruen"])
pruefe("B7 ohne Talks (aeltere Attrappe ohne Feld) geht es wie bisher",
       D.naechster_talk(type("Alt", (), {})(), HEUTE) is None)

# ===========================================================================
# C) In der Personenliste (nur mit Bildschirm)
# ===========================================================================
try:
    import tkinter as tk
    tk.Tk().destroy()
    bildschirm = True
except Exception:
    bildschirm = False

if bildschirm:
    morgen, in9 = date.today() + timedelta(days=1), date.today() + timedelta(days=9)
    A.App._zuletzt_oeffnen = lambda self: None
    app = A.App()
    app.withdraw()
    mit_talk = D.Student(vorname="Mia", nachname="Muster", bausteine=[D.Baustein(name="Kreise", status="In Bearbeitung")],
                         talks=[D.MatheTalk(rolle="gehalten", datum=morgen, thema="Pythagoras")])
    mit_lzk = D.Student(vorname="Ben", nachname="Beispiel",
                        bausteine=[D.Baustein(name="Terme", status="In Bearbeitung", lzk_datum_1=in9)],
                        talks=[D.MatheTalk(rolle="zugehoert", datum=morgen, thema="Brueche")])
    app.az.students = [mit_talk, mit_lzk]
    app._liste_aktualisieren()
    werte = app.liste.item(mit_talk.voller_name, "values")
    pruefe("C1 Personenliste: Deadline = Talk-Datum, Anlass 'Talk: Thema', Zeile rot",
           werte[1] == morgen.strftime("%d.%m.%Y") and werte[2] == "Talk: Pythagoras"
           and app.liste.item(mit_talk.voller_name, "tags") == ("rot",), (werte, app.liste.item(mit_talk.voller_name, "tags")))
    werte2 = app.liste.item(mit_lzk.voller_name, "values")
    pruefe("C2 nur Zuhoeren: es bleibt die LZK", werte2[1] == in9.strftime("%d.%m.%Y") and werte2[2] == "LZK", werte2)
    app._liste_sortierung, app._liste_umgekehrt = "deadline", False
    app._liste_aktualisieren()
    pruefe("C3 nach Deadline sortiert: der Talk morgen vor der LZK in 9 Tagen",
           list(app.liste.get_children()) == [mit_talk.voller_name, mit_lzk.voller_name], app.liste.get_children())
    app.ungespeichert = False
    app.destroy()
else:
    print("--  Fenster-Pruefungen uebersprungen (kein Bildschirm)")

print(f"\n{ok} Prüfungen bestanden.")
