"""Andere Formate statt "Talk" (z.B. Checkout, seit 2026-12-03) im Tool.

Nutzerwunsch 2026-12-03: auch Formate, die NICHT fuer die Talk-Uebersicht des Fachs zaehlen,
nimmt das Tool auf - in der HJ-Zusammenfassung getrennt als "Weitere Formate". Die Talk-Zahlen
bleiben wie bisher (nur, was zaehlt); bewertet wird wie beim Talk. Ein eigener Vortrag in so
einem Format ist trotzdem eine "naechste Deadline" (Nutzerwunsch, ebenfalls 2026-12-03).
Bestehende Arbeitsdateien und Zusammenfassungen ohne solche Formate bleiben unveraendert."""
import importlib.util
import json
import os
import sys
from datetime import date, timedelta

from pfade import WERKZEUG  # noqa: E402
import dialoge_talks  # noqa: E402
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


def slot(sid, thema, vortrag, zuhoeren=(), datum="2026-11-23T23:00:00.000Z", **mehr):
    s = {"id": sid, "datum": datum, "uhrzeit": "10:00", "halbjahr": "2627_1", "typ": "talk",
         "session_id": sid * 10, "thema": thema, "presentedStatus": "ausstehend", "pokale": 0,
         "qualityEmoji": None, "presenter_username": vortrag, "coPresenters": [],
         "invitees": [{"id": sid * 100 + i, "username": n, "status": "angenommen",
                       "attendedStatus": "ausstehend", "pokale": 0, "qualityEmoji": None}
                      for i, n in enumerate(zuhoeren)]}
    s.update(mehr)
    return s


def antwort():
    return [
        slot(1, "Pythagoras", "an.be", ["le.no"]),                                   # aelterer Server
        slot(2, "Rückblick", "an.be", ["le.no"], bezeichnung="Checkout", zaehlt=False),
        slot(3, "Prisma", "le.no", bezeichnung="Präsentation", zaehlt=True),
        slot(4, "Kreise", "le.no", bezeichnung=None, zaehlt=True),                    # neuer Server, Talk
    ]


# ===========================================================================
# A) Abruf
# ===========================================================================
je = d.lt_mathe_talks(antwort())
anna = {e["online_id"]: e for e in je["an.be"]}
lena = {e["online_id"]: e for e in je["le.no"]}
pruefe("A1 nicht zaehlendes Format kommt mit, mit Bezeichnung",
       anna[20]["format"] == "Checkout" and anna[20]["zaehlt"] is False, anna[20])
pruefe("A2 auch fuer die Zuhoerenden",
       lena[200]["format"] == "Checkout" and lena[200]["zaehlt"] is False, lena)
pruefe("A3 zaehlendes Format: Bezeichnung, zaehlt",
       lena[30]["format"] == "Präsentation" and lena[30]["zaehlt"] is True)
pruefe("A4 aelterer Server ohne die Felder / Talk: leer und zaehlt",
       anna[10]["format"] == "" and anna[10]["zaehlt"] is True
       and lena[40]["format"] == "" and lena[40]["zaehlt"] is True)

# ===========================================================================
# B) Uebernehmen (Drei-Wege-Abgleich)
# ===========================================================================
a = d.Student(vorname="Anna", nachname="Berg", alias="an.be")
b = d.lt_talks_uebernehmen(a, je["an.be"])
pruefe("B1 alle neu, auch das Format", b["neu"] == 2 and len(a.talks) == 2, b)
cko = next(t for t in a.talks if t.online_id == 20)
pruefe("B2 das Format traegt Bezeichnung und Merkmal", cko.format == "Checkout" and cko.zaehlt is False)
# online umgestellt: zaehlt jetzt, heisst anders -> kommt bei jedem Abruf vom Server
neu = antwort()
neu[1].update(bezeichnung="Abschluss", zaehlt=True)
neu[0].update(bezeichnung="Checkout", zaehlt=False)
b2 = d.lt_talks_uebernehmen(a, d.lt_mathe_talks(neu)["an.be"])
pyt = next(t for t in a.talks if t.online_id == 10)
pruefe("B3 Umstellung online wird uebernommen (in beide Richtungen)",
       (cko.format, cko.zaehlt, pyt.format, pyt.zaehlt) == ("Abschluss", True, "Checkout", False)
       and b2["neu"] == 0 and not b2["fehlen"], (cko, pyt, b2))
pruefe("B4 nicht zaehlende fehlen nicht (kein 'online nicht mehr da')",
       not any(t.online_fehlt for t in a.talks))

# ===========================================================================
# C) Speichern und Laden
# ===========================================================================
talk = d.MatheTalk(rolle="gehalten", online_id=1, session_id=1, datum=date(2026, 11, 24),
                   halbjahr="2627_1", thema="Pythagoras", status="erledigt", flammen=2)
pruefe("C1 gewoehnlicher Talk schreibt keine neuen Felder (Datei bleibt wie bisher)",
       "format" not in d.talk_als_dict(talk) and "zaehlt" not in d.talk_als_dict(talk), d.talk_als_dict(talk))
fmt = d.MatheTalk(rolle="zugehoert", online_id=2, datum=date(2026, 11, 25), halbjahr="2627_1",
                  thema="Rückblick", format="Checkout", zaehlt=False)
roh = json.loads(json.dumps(d.talk_als_dict(fmt), ensure_ascii=False))
zurueck = d.talk_aus_dict(roh)
pruefe("C2 Format und Merkmal ueberstehen Speichern und Laden",
       roh.get("format") == "Checkout" and roh.get("zaehlt") is False
       and zurueck.format == "Checkout" and zurueck.zaehlt is False, roh)
alt = d.talk_aus_dict({"rolle": "gehalten", "online_id": 3, "thema": "Alt"})
pruefe("C3 aeltere Datei ohne die Felder: Talk, zaehlt", alt.format == "" and alt.zaehlt is True)
kaputt = d.talk_aus_dict({"rolle": "gehalten", "format": 5, "zaehlt": "nein"})
pruefe("C4 Unsinn in der Datei: Talk, zaehlt (nur false heisst 'zaehlt nicht')",
       kaputt.format == "" and kaputt.zaehlt is True)
az = d.Arbeitsstaende()
az.students = [a]
az2 = d.Arbeitsstaende()
az2.aus_dict(json.loads(json.dumps(az.als_dict(), ensure_ascii=False)))
pruefe("C5 ganze Arbeitsdatei: Formate bleiben erhalten",
       sorted((t.online_id, t.format, t.zaehlt) for t in az2.students[0].talks)
       == sorted((t.online_id, t.format, t.zaehlt) for t in a.talks))

# ===========================================================================
# D) Summenzeile und HJ-Zusammenfassung
# ===========================================================================
HJ = "2627_1"
p = d.Student(vorname="Lena", nachname="Noll", alias="le.no")
p.talks = [
    d.MatheTalk(rolle="gehalten", online_id=1, datum=date(2026, 11, 2), halbjahr=HJ, thema="Prisma",
                status="erledigt", flammen=3, format="Präsentation"),
    d.MatheTalk(rolle="zugehoert", online_id=2, datum=date(2026, 11, 3), halbjahr=HJ, thema="Kreise",
                status="erledigt", flammen=1),
]
ohne = d.talks_zusammenfassung(p.talks)
pruefe("D1 ohne nicht zaehlende Formate: Summe wie bisher", ohne == "1x gehalten · 1x zugehört · 4 🔥", ohne)
text_ohne = d.hj_zusammenfassung_text(p, d.hj_zusammenfassung(p, HJ))
pruefe("D2 ohne nicht zaehlende Formate: kein eigener Abschnitt",
       "WEITERE FORMATE" not in text_ohne and d.hj_zusammenfassung(p, HJ)["formate"] == [], text_ohne)
pruefe("D3 zaehlendes Format steht bei den Talks, mit seiner Bezeichnung",
       "• 02.11.2026 Präsentation: Prisma (gehalten): ✓ ok 🔥🔥🔥" in text_ohne, text_ohne)

p.talks.append(d.MatheTalk(rolle="gehalten", online_id=3, datum=date(2026, 11, 24), halbjahr=HJ,
                           thema="Rückblick", status="erledigt", flammen=2, format="Checkout", zaehlt=False))
p.talks.append(d.MatheTalk(rolle="zugehoert", online_id=4, datum=date(2026, 11, 25), halbjahr=HJ,
                           format="Checkout", zaehlt=False))
mit = d.talks_zusammenfassung(p.talks)
pruefe("D4 Summe zaehlt nur Talks, die Formate stehen dahinter",
       mit == "1x gehalten · 1x zugehört · 4 🔥 · dazu 2x anderes Format (zählt nicht)", mit)
z = d.hj_zusammenfassung(p, HJ)
pruefe("D5 Zusammenfassung trennt Talks und weitere Formate",
       [t.online_id for t in z["talks"]] == [1, 2] and [t.online_id for t in z["formate"]] == [3, 4], z)
text = d.hj_zusammenfassung_text(p, z)
pruefe("D6 Talk-Abschnitt unveraendert (Zahlen ohne die Formate)",
       "MATHE-TALKS: 1x gehalten · 1x zugehört · 4 🔥\n" in text, text)
pruefe("D7 eigener Abschnitt mit Zahlen und je Termin einer Zeile",
       text.endswith("\n\nWEITERE FORMATE (zählen nicht als Mathe-Talk): 1x gehalten · 1x zugehört · 2 🔥 · 1 unbewertet\n"
                     "• 24.11.2026 Checkout: Rückblick (gehalten): ✓ ok 🔥🔥\n"
                     "• 25.11.2026 Checkout (zugehört): noch nicht bewertet"), text[-400:])
pruefe("D8 Halbjahr-Auswahl kennt das Halbjahr auch nur durch ein Format",
       "2526_2" in d.hj_auswahl(d.Student(vorname="X", nachname="Y", talks=[
           d.MatheTalk(halbjahr="2526_2", format="Checkout", zaehlt=False)])))

# ===========================================================================
# E) Naechste Deadline: auch ein Format, das nicht als Talk zaehlt (Vortrag wie beim Talk)
# ===========================================================================
HEUTE = date(2026, 11, 30)
az = d.Arbeitsstaende()


def frist(*talks):
    return az.deadline_info(d.Student(vorname="M", nachname="M", talks=list(talks)), HEUTE)


bald = HEUTE + timedelta(days=3)
spaeter = HEUTE + timedelta(days=10)
pruefe("E1 Vortrag in einem nicht zaehlenden Format ist eine Deadline, mit dessen Namen",
       frist(d.MatheTalk(rolle="gehalten", datum=bald, thema="Rückblick", format="Checkout", zaehlt=False))
       == (bald, "Checkout: Rückblick"))
pruefe("E2 der fruehere Termin gewinnt - Checkout vor Talk und Talk vor Checkout",
       frist(d.MatheTalk(rolle="gehalten", datum=bald, format="Checkout", zaehlt=False),
             d.MatheTalk(rolle="gehalten", datum=spaeter, thema="Prisma")) == (bald, "Checkout")
       and frist(d.MatheTalk(rolle="mitvortrag", datum=spaeter, format="Checkout", zaehlt=False),
                 d.MatheTalk(rolle="gehalten", datum=bald, thema="Prisma")) == (bald, "Talk: Prisma"))
pruefe("E2b Mit-Vortrag zaehlt, Zuhoeren nicht - wie beim Talk",
       frist(d.MatheTalk(rolle="mitvortrag", datum=bald, format="Checkout", zaehlt=False)) == (bald, "Checkout")
       and frist(d.MatheTalk(rolle="zugehoert", datum=bald, format="Checkout", zaehlt=False)) == ("", ""))
pruefe("E2c bewertet, vorbei oder online geloescht: keine Deadline mehr",
       frist(d.MatheTalk(rolle="gehalten", datum=bald, format="Checkout", zaehlt=False, status="erledigt")) == ("", "")
       and frist(d.MatheTalk(rolle="gehalten", datum=HEUTE - timedelta(days=1), format="Checkout", zaehlt=False))
       == ("", "")
       and frist(d.MatheTalk(rolle="gehalten", datum=bald, format="Checkout", zaehlt=False, online_fehlt=True))
       == ("", ""))
pruefe("E2d 'Frist vereinbaren!' tritt dahinter zurueck (wie beim Talk)",
       az.deadline_info(d.Student(vorname="M", nachname="M", bausteine=[
           d.Baustein(name="Kreise", status="In Bearbeitung")], talks=[
           d.MatheTalk(rolle="gehalten", datum=spaeter, format="Checkout", zaehlt=False)]), HEUTE)
       == (spaeter, "Checkout"))
pruefe("E3 zaehlendes Format heisst in der Deadline wie online",
       frist(d.MatheTalk(rolle="gehalten", datum=bald, thema="Prisma", format="Präsentation"))
       == (bald, "Präsentation: Prisma"))

# ===========================================================================
# F) Bewerten und Hochladen wie beim Talk
# ===========================================================================
for t in p.talks:                       # alles abgeglichen ...
    t.online = dict(t.bewertung(), thema=t.thema)
f = p.talks[2]
f.flammen = 3                           # ... dann hier am Checkout eine Flamme mehr
auftraege = d.lt_talks_hochladen_liste(p)
pruefe("F1 geaenderte Bewertung eines nicht zaehlenden Formats geht hoch",
       [(t.online_id, was) for t, was, _, _ in auftraege] == [(3, "bewertung")], auftraege)

# ===========================================================================
# G) Oberflaeche (nur mit Bildschirm)
# ===========================================================================
QUELLE = os.path.join(WERKZEUG, "arbeitsstaende_app.py")
spec = importlib.util.spec_from_file_location("formatapp", QUELLE)
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)
try:
    import tkinter as tk
    probe = tk.Tk()
    probe.destroy()
    bildschirm = True
except Exception:
    bildschirm = False
if bildschirm:
    from tkinter import ttk
    mod.App._zuletzt_oeffnen = lambda self: None
    app = mod.App()
    app.withdraw()
    app.az.students = [p]
    app.aktueller_schueler = p
    app._detail_anzeigen()
    tab = app.talk_tabelle
    knoten = f"hj:{HJ}"
    texte = {tab.item(k, "text") for k in tab.get_children(knoten)}
    pruefe("G1 Talk-Liste: Formate mit Bezeichnung, nicht zaehlende markiert",
           {"Präsentation: Prisma", "Kreise", "Checkout: Rückblick (zählt nicht)", "Checkout (zählt nicht)"} == texte, texte)
    pruefe("G2 Halbjahres-Summe nennt die weiteren Formate",
           "dazu 2x anderes Format (zählt nicht)" in tab.item(knoten, "values")[3], tab.item(knoten, "values"))
    dlg = dialoge_talks.TalkDialog(app, p.talks[2], "Lena Noll")
    dlg.update()
    infos = [w.cget("text") for w in dlg.winfo_children() if isinstance(w, ttk.Label)]
    pruefe("G3 Bewerten-Fenster: Titel und Hinweis nennen das Format",
           dlg.title() == "Checkout bewerten" and any("Checkout · zählt nicht als Mathe-Talk" in s for s in infos),
           (dlg.title(), infos))
    dlg.destroy()
    dlg = dialoge_talks.TalkDialog(app, p.talks[1], "Lena Noll")
    dlg.update()
    infos = [w.cget("text") for w in dlg.winfo_children() if isinstance(w, ttk.Label)]
    pruefe("G4 ... beim gewoehnlichen Talk wie bisher",
           dlg.title() == "Mathe-Talk bewerten" and not any("zählt nicht" in s for s in infos), (dlg.title(), infos))
    dlg.destroy()
    hz = dialoge_talks.HjZusammenfassungDialog(app, p, lambda hj, note: None)
    hz.v_hj.set(HJ)
    hz._halbjahr_gewechselt()
    pruefe("G5 Zusammenfassungs-Fenster zeigt den Abschnitt",
           "WEITERE FORMATE" in hz.feld.get("1.0", "end") and "Checkout: Rückblick" in hz.feld.get("1.0", "end"))
    hz._schliessen()
    app.destroy()
else:
    print("--  Oberflaechen-Pruefungen uebersprungen (kein Bildschirm)")

print(f"\n{ok} Prüfungen bestanden.")
