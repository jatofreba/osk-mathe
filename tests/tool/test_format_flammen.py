"""Hoechstzahl Flammen bei einem anderen Format (Nutzerwunsch 2026-12-04) im Tool.

Bei einem Format, das NICHT als Talk zaehlt (z.B. Checkout), stellt die Lernbegleitung online ein,
wie viele Flammen es fuer Vortrag und Zuhoeren hoechstens gibt (Vorgabe 2 und 0). Das Tool nimmt
die Werte bei jedem Abruf mit und bietet beim Bewerten nur so viele Flammen an. Zaehlt es als
Talk oder fehlen die Werte (aelterer Server, aeltere Datei), gilt wie bisher Vortrag 4, Zuhoeren 2."""
import json
import sys
from datetime import date

from pfade import WERKZEUG  # noqa: E402,F401
for name in ("arbeitsstaende_data", "osk_sync", "arbeitsstaende_app"):
    sys.modules.pop(name, None)
import arbeitsstaende_data as d  # noqa: E402

ok = 0


def pruefe(name, bedingung, extra=""):
    global ok
    if not bedingung:
        print(("FAIL: " + name + (("\n      " + str(extra)) if extra else ""))
              .encode("ascii", "replace").decode("ascii"))
        sys.exit(1)
    ok += 1
    print("OK  " + name)


def slot(sid, vortrag, zuhoeren=(), mit=(), pokale=0, z_pokale=0, **mehr):
    s = {"id": sid, "datum": "2026-11-23T23:00:00.000Z", "uhrzeit": "10:00", "halbjahr": "2627_1",
         "typ": "talk", "session_id": sid * 10, "thema": "Thema %d" % sid, "presentedStatus": "erledigt",
         "pokale": pokale, "qualityEmoji": None, "presenter_username": vortrag,
         "coPresenters": [{"id": sid * 1000 + i, "userId": i, "username": n, "status": "angenommen",
                           "attendedStatus": "erledigt", "pokale": pokale, "qualityEmoji": None}
                          for i, n in enumerate(mit)],
         "invitees": [{"id": sid * 100 + i, "username": n, "status": "angenommen",
                       "attendedStatus": "erledigt", "pokale": z_pokale, "qualityEmoji": None}
                      for i, n in enumerate(zuhoeren)]}
    s.update(mehr)
    return s


# ===========================================================================
# A) Abruf
# ===========================================================================
antwort = [
    # Checkout 2/0 - vor dem Einstellen vergeben: 4 und 2 Flammen gespeichert
    slot(1, "an.be", ["le.no"], mit=["mi.ka"], pokale=4, z_pokale=2,
         bezeichnung="Checkout", zaehlt=False, flammenVortrag=2, flammenZuhoeren=0),
    # zaehlendes Format mit (eigentlich nie gesetzten) Werten: gilt wie ein Talk
    slot(2, "le.no", pokale=4, bezeichnung="Präsentation", zaehlt=True, flammenVortrag=1, flammenZuhoeren=0),
    # nicht zaehlendes Format ohne Werte (vor 2026-12-04 angelegt) / aelterer Server
    slot(3, "an.be", ["le.no"], pokale=4, z_pokale=2, bezeichnung="Quiz", zaehlt=False),
    slot(4, "mi.ka", ["an.be"], pokale=3, z_pokale=2),
]
je = d.lt_mathe_talks(antwort)
an = {e["online_id"]: e for e in je["an.be"]}
le = {e["online_id"]: e for e in je["le.no"]}
mi = {e["online_id"]: e for e in je["mi.ka"]}
pruefe("A1 Checkout 2/0: Werte kommen mit, Flammen auf die Grenze (Vortrag 2, Mit-Vortrag 2, Zuhoeren 0)",
       (an[10]["max_vortrag"], an[10]["max_zuhoeren"], an[10]["flammen"]) == (2, 0, 2)
       and mi[1000]["flammen"] == 2 and le[100]["flammen"] == 0, (an[10], mi[1000], le[100]))
pruefe("A2 zaehlendes Format: keine eigenen Werte, Flammen wie beim Talk (4)",
       le[20]["max_vortrag"] is None and le[20]["max_zuhoeren"] is None and le[20]["flammen"] == 4, le[20])
pruefe("A3 ohne Werte (alt / aelterer Server): wie beim Talk - Vortrag 4, Zuhoeren 2",
       an[30]["max_vortrag"] is None and an[30]["flammen"] == 4 and le[300]["flammen"] == 2
       and mi[40]["max_vortrag"] is None and an[400]["flammen"] == 2, (an[30], le[300], an[400]))

# ===========================================================================
# B) Uebernehmen und Bewerten
# ===========================================================================
anna = d.Student(vorname="Anna", nachname="Berg", alias="an.be")
d.lt_talks_uebernehmen(anna, je["an.be"])
lena = d.Student(vorname="Lena", nachname="Noll", alias="le.no")
d.lt_talks_uebernehmen(lena, je["le.no"])
cko = next(t for t in anna.talks if t.online_id == 10)
cko_z = next(t for t in lena.talks if t.online_id == 100)
quiz = next(t for t in anna.talks if t.online_id == 30)
pruefe("B1 Hoechstzahl beim Bewerten: Checkout Vortrag 2, Zuhoeren 0; Quiz ohne Werte 4",
       (cko.max_flammen, cko_z.max_flammen, quiz.max_flammen) == (2, 0, 4), (cko, cko_z))
pruefe("B2 talk_ergebnis nimmt die Grenze (3 -> 2, beim Zuhoeren 2 -> 0)",
       d.talk_ergebnis("erledigt", 3, cko.max_flammen) == ("erledigt", 2)
       and d.talk_ergebnis("erledigt", 2, cko_z.max_flammen) == ("erledigt", 0))
neu = json.loads(json.dumps(antwort))
neu[0].update(flammenVortrag=3, flammenZuhoeren=1)
neu[2].update(flammenVortrag=1, flammenZuhoeren=0)
d.lt_talks_uebernehmen(anna, d.lt_mathe_talks(neu)["an.be"])
pruefe("B3 online geaendert: kommt beim naechsten Abruf mit (Checkout 3, Quiz jetzt 1)",
       (cko.max_vortrag, cko.max_zuhoeren, cko.max_flammen, quiz.max_flammen) == (3, 1, 3, 1), (cko, quiz))
neu[0].update(zaehlt=True)
d.lt_talks_uebernehmen(anna, d.lt_mathe_talks(neu)["an.be"])
pruefe("B4 online auf 'zaehlt' umgestellt: Talk-Regeln (4), keine eigenen Werte mehr",
       cko.max_vortrag is None and cko.max_flammen == 4, cko)

# ===========================================================================
# C) Speichern und Laden
# ===========================================================================
fmt = d.MatheTalk(rolle="zugehoert", online_id=2, datum=date(2026, 11, 25), halbjahr="2627_1",
                  thema="Rückblick", format="Checkout", zaehlt=False, max_vortrag=2, max_zuhoeren=0)
roh = json.loads(json.dumps(d.talk_als_dict(fmt), ensure_ascii=False))
zurueck = d.talk_aus_dict(roh)
pruefe("C1 Werte ueberstehen Speichern und Laden - auch die 0",
       roh.get("max_vortrag") == 2 and roh.get("max_zuhoeren") == 0
       and (zurueck.max_vortrag, zurueck.max_zuhoeren, zurueck.max_flammen) == (2, 0, 0), roh)
talk = d.MatheTalk(rolle="gehalten", online_id=1, thema="Pythagoras", status="erledigt", flammen=2)
pruefe("C2 gewoehnlicher Talk schreibt die Felder nicht (Datei bleibt wie bisher)",
       "max_vortrag" not in d.talk_als_dict(talk) and "max_zuhoeren" not in d.talk_als_dict(talk), d.talk_als_dict(talk))
kaputt = d.talk_aus_dict({"rolle": "gehalten", "format": "Checkout", "zaehlt": False,
                          "max_vortrag": "2", "max_zuhoeren": True, "flammen": 4})
pruefe("C3 Unsinn in der Datei ('2', true): keine eigenen Werte, Talk-Grenze 4",
       kaputt.max_vortrag is None and kaputt.max_zuhoeren is None and kaputt.flammen == 4, kaputt)
gross = d.talk_aus_dict({"rolle": "gehalten", "format": "Checkout", "zaehlt": False, "max_vortrag": 9, "flammen": 3})
pruefe("C4 zu gross (9): keine eigenen Werte", gross.max_vortrag is None and gross.flammen == 3, gross)
eng = d.talk_aus_dict({"rolle": "gehalten", "format": "Checkout", "zaehlt": False, "max_vortrag": 2, "flammen": 3,
                       "status": "erledigt"})
pruefe("C5 beim Laden auf die Grenze (3 -> 2)", eng.flammen == 2, eng)
az = d.Arbeitsstaende()
az.students = [anna, lena]
az2 = d.Arbeitsstaende()
az2.aus_dict(json.loads(json.dumps(az.als_dict(), ensure_ascii=False)))
pruefe("C6 ganze Arbeitsdatei: Werte bleiben erhalten",
       sorted((s.alias, t.online_id, t.max_vortrag, t.max_zuhoeren) for s in az2.students for t in s.talks)
       == sorted((s.alias, t.online_id, t.max_vortrag, t.max_zuhoeren) for s in az.students for t in s.talks))

zaehlt = d.MatheTalk(rolle="gehalten", format="Präsentation", zaehlt=True, max_vortrag=1, max_zuhoeren=0)
pruefe("C7 zaehlt das Format, gelten die Talk-Grenzen - auch wenn Werte dastehen", zaehlt.max_flammen == 4)

print("\n%d Prüfungen bestanden." % ok)
