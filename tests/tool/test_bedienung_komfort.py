"""Prueft die Bedienungs-Verbesserungen vom 2026-12-24 (Vorschlaege aus der Durchsicht,
vom User ausgewaehlt):

A) Datum ohne Jahr ("12.3.") wird zum naechstliegenden ergaenzt; Fehler nennen das Feld.
B) Abbrechen/Esc/Schliessen im Baustein- und Talk-Formular fragt nach, wenn etwas geaendert ist.
C) Synchronisieren: ein Klick auf eine Ueberschrift hakt alle darin an/ab - was dabei
   etwas verloeren liesse, nur nach eigener Rueckfrage.
D) Alle Fenster gehen ueber dem Hauptfenster auf (fenster_ins_bild in jedem Dialog).
E) Hauptfenster: Bemerkung sichtbar (feste Spalten, nur sie waechst, Laufleiste),
   Enter/Entf in der Baustein-Tabelle, Suche auch nach dem Alias, Deadline-Hinweis.
"""
import ast
import os
import sys
import tempfile
from datetime import date

from pfade import WERKZEUG, setze, lies_oberflaeche  # noqa: E402
for name in ("arbeitsstaende_data", "arbeitsstaende_app"):
    sys.modules.pop(name, None)
import arbeitsstaende_data as D  # noqa: E402
import arbeitsstaende_app as A   # noqa: E402
import app_hilfen                # noqa: E402
import app_online                # noqa: E402
import dialoge_abgleich          # noqa: E402
import dialoge_baustein          # noqa: E402
import dialoge_talks             # noqa: E402

ok = 0


def pruefe(name, bedingung, extra=""):
    global ok
    if not bedingung:
        print(("FAIL: " + name + (("\n      " + str(extra)) if extra else ""))
              .encode("ascii", "replace").decode("ascii"))
        sys.exit(1)
    ok += 1
    print("OK  " + name)


def fehler_von(f):
    try:
        f()
    except Exception as e:      # noqa: BLE001 - genau das wird geprueft
        return e
    return None


quelle = lies_oberflaeche()
TMP = tempfile.mkdtemp(prefix="bedienung_komfort_")
parse = app_hilfen.parse_datum

# ===========================================================================
# A) Datum ohne Jahr
# ===========================================================================
weihnachten = date(2026, 12, 24)
pruefe("A1 im Dezember ist '12.3.' der Maerz danach", parse("12.3.", weihnachten) == date(2027, 3, 12))
pruefe("A2 '20.12.' bleibt im laufenden Jahr, '1.1.' ist der Januar danach",
       parse("20.12.", weihnachten) == date(2026, 12, 20) and parse("1.1.", weihnachten) == date(2027, 1, 1))
pruefe("A3 im Maerz ist '20.12.' der Dezember davor (z.B. FB nachtragen)",
       parse("20.12.", date(2027, 3, 15)) == date(2026, 12, 20))
pruefe("A4 auch ohne Schlusspunkt und mit fuehrender Null",
       parse("12.3", weihnachten) == date(2027, 3, 12) and parse("05.01.", weihnachten) == date(2027, 1, 5))
e = fehler_von(lambda: parse("31.2.", weihnachten))
pruefe("A5 ein Tag, den es nicht gibt, ist ein Fehler", isinstance(e, ValueError) and "gibt es nicht" in str(e), e)
pruefe("A5b der 29.2. nimmt das naechste Schaltjahr in Reichweite",
       parse("29.2.", date(2027, 6, 1)) == date(2028, 2, 29))
pruefe("A6 mit Jahr wie bisher (TT.MM.JJJJ, TT.MM.JJ, JJJJ-MM-TT)",
       parse("12.03.2027") == date(2027, 3, 12) and parse("12.3.27") == date(2027, 3, 12)
       and parse("2027-03-12") == date(2027, 3, 12) and parse("  ") is None)
e = fehler_von(lambda: parse("12.3.2"))
pruefe("A6b Unvollstaendiges bleibt ein Fehler, der das Format nennt",
       isinstance(e, ValueError) and "TT.MM.JJJJ" in str(e) and "TT.MM." in str(e), e)
# Gelesen wird die Arbeitsdatei nie ueber parse_datum (nur Eingaben der Oberflaeche).
daten = "".join(open(os.path.join(WERKZEUG, n), encoding="utf-8").read()
                for n in os.listdir(WERKZEUG) if n.startswith(("daten_", "arbeitsdatei")) and n.endswith(".py"))
pruefe("A7 die Datenschicht benutzt parse_datum nicht (Laden bleibt unberuehrt)", "parse_datum" not in daten)
pruefe("A8 Fehler beim LZK-Datum nennen das Feld",
       'raise ValueError(f"LZK-Datum {nr}: {e}")' in quelle)

# ===========================================================================
# B) Rueckfrage beim Abbrechen (ohne Bildschirm: mit Attrappen)
# ===========================================================================
class Fenster:
    def __init__(self):
        self.zu = False

    def destroy(self):
        self.zu = True


fragen = []
antwort = [False]
echt_frage = app_hilfen.messagebox.askyesno
app_hilfen.messagebox.askyesno = lambda *a, **k: fragen.append((a, k)) or antwort[0]
try:
    f = Fenster()
    pruefe("B1 nichts geaendert: schliesst ohne Frage",
           app_hilfen.schliessen_nach_rueckfrage(f, False) and f.zu and not fragen)
    f = Fenster()
    pruefe("B2 geaendert, 'Nein': bleibt offen",
           not app_hilfen.schliessen_nach_rueckfrage(f, True) and not f.zu and len(fragen) == 1)
    pruefe("B2b Vorgabe der Frage ist 'Nein' (Enter verwirft nichts)", fragen[0][1].get("default") == "no", fragen[0])
    antwort[0] = True
    f = Fenster()
    pruefe("B3 geaendert, 'Ja': schliesst", app_hilfen.schliessen_nach_rueckfrage(f, True) and f.zu)
finally:
    app_hilfen.messagebox.askyesno = echt_frage

for klasse in ("BausteinDialog", "TalkDialog"):
    teil = quelle.split(f"class {klasse}")[1].split("\nclass ")[0]
    pruefe(f"B4 {klasse}: Abbrechen, Esc und Schliessen-Kreuz laufen ueber _abbrechen",
           'text="Abbrechen", command=self._abbrechen' in teil
           and 'self.bind("<Escape>", lambda e: self._abbrechen())' in teil
           and 'self.protocol("WM_DELETE_WINDOW", self._abbrechen)' in teil
           and "self._stand_beim_oeffnen = self._formular_stand()" in teil)

# ===========================================================================
# C) Synchronisieren: Gruppen-Ueberschrift
# ===========================================================================
class Baum:
    def __init__(self):
        self.texte = {}
        self.element = "Treeitem.text"

    def item(self, iid, text=None):
        self.texte[iid] = text

    def identify_column(self, x):
        return "#0"

    def identify_row(self, y):
        return self.zeile

    def identify_element(self, x, y):
        return self.element


def sync(posten):
    dlg = dialoge_abgleich.SyncDialog.__new__(dialoge_abgleich.SyncDialog)
    dlg.posten = posten
    dlg.an = {i for i, p in enumerate(posten) if p.get("an", True)}
    dlg.baum = Baum()
    dlg._gruppen = {}
    for gruppe, titel in dlg.GRUPPEN:
        idx = [i for i, p in enumerate(posten) if p["gruppe"] == gruppe]
        if idx:
            dlg._gruppen[gruppe] = (titel, idx)
    return dlg


fragen.clear()
antwort[0] = False
echt_frage = dialoge_abgleich.messagebox.askyesno
dialoge_abgleich.messagebox.askyesno = lambda *a, **k: fragen.append((a, k)) or antwort[0]
try:
    posten = [{"gruppe": "weg", "person": "A", "text": "Talk weg", "an": True},
              {"gruppe": "weg", "person": "B", "text": "LZK weg – hier steht noch: Ergebnis", "an": False,
               "verlust": True},
              {"gruppe": "weg", "person": "C", "text": "Talk weg", "an": False},
              {"gruppe": "raus", "person": "D", "text": "Termin", "an": True}]
    dlg = sync(posten)
    pruefe("C1 Ueberschrift: teilweise angehakt mit Anzahl, ganz angehakt mit ☑",
           dlg._gruppen_text("weg") == "☐ 🗑 Online gelöscht – hier auch löschen (1 von 3)"
           and dlg._gruppen_text("raus") == "☑ ⬆ Geht zum Server (1)",
           (dlg._gruppen_text("weg"), dlg._gruppen_text("raus")))
    dlg._umschalten("weg")
    pruefe("C2 Klick: mit Verlust erst nach Rueckfrage ('Nein' hakt nur die uebrigen an)",
           dlg.an == {0, 2, 3} and len(fragen) == 1 and fragen[0][1].get("default") == "no", (dlg.an, fragen))
    pruefe("C2b die Zeilen und die Ueberschrift zeigen es",
           dlg.baum.texte["2"] == "☑ C" and dlg.baum.texte["1"] == "☐ B"
           and dlg.baum.texte["weg"].endswith("(2 von 3)"), dlg.baum.texte)
    antwort[0] = True
    dlg._umschalten("weg")
    pruefe("C3 nochmal, 'Ja': nun auch der mit Verlust", dlg.an == {0, 1, 2, 3} and len(fragen) == 2, dlg.an)
    dlg._umschalten("weg")
    pruefe("C4 alles angehakt -> ein Klick hakt alle ab, ohne Frage",
           dlg.an == {3} and len(fragen) == 2 and dlg.baum.texte["weg"].startswith("☐ "), dlg.an)
    dlg = sync([{"gruppe": "raus", "person": "D", "text": "Termin", "an": False},
                {"gruppe": "raus", "person": "E", "text": "Termin", "an": False}])
    dlg._umschalten("raus")
    pruefe("C5 ohne Verlust: alle an, ohne Frage", dlg.an == {0, 1} and len(fragen) == 2, dlg.an)
    dlg._umschalten("0")
    pruefe("C6 eine Zeile umschalten zieht die Ueberschrift nach",
           dlg.an == {1} and dlg.baum.texte["raus"] == "☐ ⬆ Geht zum Server (1 von 2)", dlg.baum.texte)

    class Ereignis:
        x = y = 5
    dlg.baum.zeile, dlg.baum.element = "raus", "Treeitem.indicator"
    pruefe("C7 Klick aufs Dreieck klappt nur auf/zu (kein Haken)",
           dlg._klick(Ereignis()) is None and dlg.an == {1}, dlg.an)
    dlg.baum.element = "Treeitem.text"
    pruefe("C7b Klick auf den Text der Ueberschrift hakt alle an",
           dlg._klick(Ereignis()) == "break" and dlg.an == {0, 1}, dlg.an)
    dlg.baum.zeile = "1"
    pruefe("C7c Klick auf eine Zeile wie bisher", dlg._klick(Ereignis()) is None and dlg.an == {0}, dlg.an)
finally:
    dialoge_abgleich.messagebox.askyesno = echt_frage
online = open(os.path.join(WERKZEUG, "app_online.py"), encoding="utf-8").read()
pruefe("C8 die drei Loesch-Posten tragen 'verlust' (wie ihre Vorauswahl)",
       online.count('"an": not verlust, "verlust": bool(verlust)') == 2
       and '"an": not erg, "verlust": bool(erg)' in online)

# ===========================================================================
# D) Jeder Dialog geht ueber dem Hauptfenster auf
# ===========================================================================
ohne = []
for datei in ("dialoge_baustein.py", "dialoge_talks.py", "dialoge_abgleich.py", "app_hilfen.py"):
    baum = ast.parse(open(os.path.join(WERKZEUG, datei), encoding="utf-8").read())
    for klasse in (k for k in baum.body if isinstance(k, ast.ClassDef)):
        if not any(isinstance(b, ast.Attribute) and b.attr == "Toplevel" for b in klasse.bases):
            continue
        methoden = {f.name: f for f in klasse.body if isinstance(f, ast.FunctionDef)}

        def ruft(f):
            """Namen, die f aufruft: freie Funktionen und eigene Methoden (self.x())."""
            namen = set()
            for n in ast.walk(f):
                if isinstance(n, ast.Call) and isinstance(n.func, ast.Name):
                    namen.add(n.func.id)
                elif isinstance(n, ast.Call) and isinstance(n.func, ast.Attribute) \
                        and isinstance(n.func.value, ast.Name) and n.func.value.id == "self":
                    namen.add("self." + n.func.attr)
            return namen
        # Direkt im __init__ oder ueber eine eigene Methode (BausteinDialog._groesse_anpassen).
        zentriert = {"fenster_ins_bild"} | {"self." + m for m, f in methoden.items() if "fenster_ins_bild" in ruft(f)}
        if not ruft(methoden["__init__"]) & zentriert:
            ohne.append(klasse.name)
pruefe("D1 alle Dialoge rufen fenster_ins_bild (vorher 13 nicht)", not ohne, ohne)


class Attrappe:
    def __init__(self, w, h, x=0, y=0):
        self.w, self.h, self.x, self.y, self.geo = w, h, x, y, None

    def update_idletasks(self): pass
    def winfo_reqwidth(self): return 10
    def winfo_reqheight(self): return 10
    def winfo_width(self): return self.w
    def winfo_height(self): return self.h
    def winfo_screenwidth(self): return 1440
    def winfo_screenheight(self): return 900
    def winfo_rootx(self): return self.x
    def winfo_rooty(self): return self.y
    def winfo_ismapped(self): return True
    def geometry(self, g): self.geo = g


dlg = Attrappe(0, 0)
x, y = app_hilfen.fenster_ins_bild(dlg, Attrappe(1400, 800, x=20, y=60), groesse=(620, 460))
pruefe("D2 feste Groesse (Berichtsfenster): mittig mit Groesse gesetzt", x == 410 and dlg.geo == f"620x460+410+{y}",
       dlg.geo)

# ===========================================================================
# E) Mit Bildschirm: echte Fenster
# ===========================================================================
try:
    import tkinter as tk
    tk.Tk().destroy()
    bildschirm = True
except Exception:
    bildschirm = False

if bildschirm:
    A.App._zuletzt_oeffnen = lambda self: None
    app_online.einstellungen_pfad = lambda: os.path.join(TMP, "einstellungen.json")
    app = A.App()
    app.geometry("1440x800+0+30")       # wie ein MacBook
    app.update()
    app._teilung_setzen()
    app.update()
    lang = "Noch zwei Aufgaben zu Termumformungen, dann LZK"
    ida = D.Student(vorname="Ida", nachname="Test09", alias="idte",
                    bausteine=[D.Baustein(name=n, status="Ausstehend", bemerkung=lang if n == "Terme" else "")
                               for n in ("Kreise", "Terme", "Parabeln")])
    bea = D.Student(vorname="Bea", nachname="Test02", alias="xy02", bausteine=[D.Baustein(name="Kreise")])
    app.az.students = [ida, bea]
    app._liste_aktualisieren()
    app.liste.selection_set(ida.voller_name)
    app.update()

    t = app.tabelle
    pruefe("E1 nur die Bemerkung waechst, die anderen Spalten haben feste Breiten",
           t.column("bemerkung", "stretch") and not t.column("status", "stretch")
           and not t.column("#0", "stretch") and not t.column("lzk1", "stretch"))
    vorne = sum(t.column(s, "width") for s in ["#0"] + list(t.cget("displaycolumns"))[:-1])
    pruefe("E1b bei 1440 px Breite beginnt die Bemerkung im sichtbaren Teil der Tabelle",
           vorne < t.winfo_width(), (vorne, t.winfo_width()))
    pruefe("E1c reicht der Platz nicht, laesst sich die Tabelle seitwaerts schieben",
           str(t.cget("xscrollcommand")) and str(app.talk_tabelle.cget("xscrollcommand")))
    from tkinter import font as tkfont
    fett = tkfont.Font(root=app, font=app_hilfen.AKTUELL_SCHRIFT)
    pruefe("E1d Datum, Status und Halbjahr passen auch in der fetten Zeile ganz hinein",
           t.column("lzk1", "width") >= fett.measure("18.12.2026") and t.column("lzk4", "width") >= fett.measure("18.12.2026")
           and t.column("status", "width") >= fett.measure("In Bearbeitung")
           and t.column("halbjahr", "width") >= fett.measure("2627_1"))
    fest = sum(t.column(s, "width") for s in ("#0", "status", "lzk1", "note1", "lzk2", "note2", "lzk3", "note3", "halbjahr"))
    # Die alten festen Breiten (905 px) passten zur Windows-Schrift; unter Linux (GitHub, xvfb) ist
    # die Schrift breiter - dort zaehlt E1b (die Bemerkung beginnt im sichtbaren Teil).
    if sys.platform == "win32":
        pruefe("E1e bei drei LZK schmaler als vorher (fest 905 px)", fest < 905, fest)
    else:
        print(f"--  E1e nur unter Windows (Schriftbreite; hier {fest} px)")

    gerufen = []
    app.baustein_bearbeiten = lambda: gerufen.append("bearbeiten")
    app.baustein_entfernen = lambda: gerufen.append("entfernen")
    app.deiconify()
    app.lift()
    t.selection_set("1")
    t.focus_force()
    app.update()
    for taste in ("<Return>", "<Delete>", "<BackSpace>"):
        t.event_generate(taste)
    app.update()
    pruefe("E2 Enter bearbeitet, Entf (am Mac: Loeschtaste) entfernt",
           gerufen == ["bearbeiten", "entfernen", "entfernen"], gerufen)
    del app.baustein_bearbeiten, app.baustein_entfernen

    app.suche_var.set("xy0")
    app.update()
    pruefe("E3 Suche findet auch ueber den Alias", app.liste.get_children() == (bea.voller_name,),
           app.liste.get_children())
    app.suche_var.set("ida")
    app.update()
    pruefe("E3b und weiter ueber den Namen", app.liste.get_children() == (ida.voller_name,))
    app.suche_var.set("")
    app.liste.selection_set(ida.voller_name)
    app.update()

    app.f_deadline.set("12.3.")
    erwartet = app_hilfen.parse_datum("12.3.")
    pruefe("E4 Sonstige Deadline ohne Jahr: gesetzt und als ganzes Datum gezeigt",
           ida.sonstige_deadline == erwartet and app.deadline_hinweis.cget("text") == f"= {app_hilfen.fmt_datum(erwartet)}",
           (ida.sonstige_deadline, app.deadline_hinweis.cget("text")))
    app.f_deadline.set("12.3.2")
    pruefe("E4b halb getippt: der letzte gueltige Wert bleibt, roter Hinweis",
           ida.sonstige_deadline == erwartet and "TT.MM.JJJJ" in app.deadline_hinweis.cget("text"))
    app.f_deadline.set("")

    # -- Baustein-Formular: Rueckfrage und Datum ohne Jahr
    fragen.clear()
    antwort[0] = False
    echt_frage = app_hilfen.messagebox.askyesno
    app_hilfen.messagebox.askyesno = lambda *a, **k: fragen.append(a) or antwort[0]
    fehler = []
    echt_fehler = dialoge_baustein.messagebox.showerror
    dialoge_baustein.messagebox.showerror = lambda titel, text, **k: fehler.append(text)
    try:
        dlg = dialoge_baustein.BausteinDialog(app, baustein=ida.bausteine[1])
        app.update()
        mitte = dlg.winfo_rootx() + dlg.winfo_width() // 2
        pruefe("E5 das Formular geht ueber dem Hauptfenster auf",
               abs(mitte - (app.winfo_rootx() + app.winfo_width() // 2)) <= 30, (mitte, app.winfo_rootx()))
        dlg._abbrechen()
        pruefe("E5b nichts geaendert: Abbrechen schliesst ohne Frage", not dlg.winfo_exists() and not fragen)
        dlg = dialoge_baustein.BausteinDialog(app, baustein=ida.bausteine[1])
        dlg.vars["bemerkung"].insert("end", " – ergänzt")
        dlg._abbrechen()
        pruefe("E5c geaendert: Frage, bei 'Nein' bleibt alles offen", dlg.winfo_exists() and len(fragen) == 1)
        antwort[0] = True
        dlg._abbrechen()
        pruefe("E5d 'Ja': geschlossen, nichts uebernommen",
               not dlg.winfo_exists() and dlg.result is None and ida.bausteine[1].bemerkung == lang)
        dlg = dialoge_baustein.BausteinDialog(app, baustein=ida.bausteine[1])
        dlg.vars["lzk_datum_1"].set("12.3.")
        dlg._uebernehmen()
        pruefe("E6 LZK-Datum ohne Jahr wird uebernommen",
               dlg.result is not None and dlg.result.lzk_datum_1 == app_hilfen.parse_datum("12.3."), dlg.result)
        dlg = dialoge_baustein.BausteinDialog(app, baustein=ida.bausteine[1])
        dlg.vars["lzk_datum_2"].set("32.13.")
        dlg._uebernehmen()
        pruefe("E6b ein falsches Datum nennt das Feld", dlg.winfo_exists() and fehler
               and fehler[-1].startswith("LZK-Datum 2:"), fehler)
        dlg.destroy()

        # -- Talk-Formular
        talk = D.MatheTalk(datum=date(2026, 12, 1), thema="Prozente", rolle="gehalten")
        fragen.clear()
        antwort[0] = False
        tdlg = dialoge_talks.TalkDialog(app, talk, ida.voller_name)
        app.update()
        tdlg._abbrechen()
        pruefe("E7 Talk ohne Aenderung: schliesst ohne Frage", not tdlg.winfo_exists() and not fragen)
        tdlg = dialoge_talks.TalkDialog(app, talk, ida.voller_name)
        tdlg.v_flammen.set("2")
        tdlg._abbrechen()
        pruefe("E7b Talk geaendert: Frage, 'Nein' laesst offen", tdlg.winfo_exists() and len(fragen) == 1)
        tdlg.destroy()
    finally:
        app_hilfen.messagebox.askyesno = echt_frage
        dialoge_baustein.messagebox.showerror = echt_fehler

    # -- Weitere Fenster mittig
    app_mitte = app.winfo_rootx() + app.winfo_width() // 2
    for name, bau in (("Person hinzufügen", lambda: dialoge_baustein.SchuelerDialog(app, set())),
                      ("Bericht", lambda: app_hilfen.BerichtFenster(app, "Bericht", "Text")),
                      ("Synchronisieren", lambda: dialoge_abgleich.SyncDialog(
                          app, [{"gruppe": "raus", "person": "A", "text": "x"}], [], "M3M4", "Bericht"))):
        fenster = bau()
        app.update()
        mitte = fenster.winfo_rootx() + fenster.winfo_width() // 2
        pruefe(f"E8 '{name}' geht ueber dem Hauptfenster auf", abs(mitte - app_mitte) <= 30, (mitte, app_mitte))
        fenster.destroy()

    # -- F) Die ganze Bemerkung unter der Tabelle (Wahl des Users vom 24.12.)
    def bemerkung_text():
        return app.bemerkung_feld.get("1.0", "end").strip()
    ida.bausteine[0].bemerkung = "Zeile eins\nZeile zwei"
    ida.bausteine[0].lzk_bem_1 = "Korrektur\nnoch offen"
    ida.bausteine[2].bausteinarbeit = "Heft im FB"
    app.aktueller_schueler = None
    app.liste.selection_set(ida.voller_name)
    app.update()
    pruefe("F1 nichts markiert: ein leiser Hinweis", bemerkung_text().startswith("Einen Baustein markieren"),
           bemerkung_text())
    app.tabelle.selection_set("0")
    app.update()
    pruefe("F2 markiert: Name, die ganze Bemerkung (mehrzeilig) und die LZK-Bemerkung",
           bemerkung_text() == "Kreise: Zeile eins\nZeile zwei\nLZK 1: Korrektur / noch offen", bemerkung_text())
    app.tabelle.selection_set("1")
    app.update()
    pruefe("F2b ein anderer Baustein: seine Bemerkung (auch eine lange, ungekuerzt)",
           bemerkung_text() == f"Terme: {lang}", bemerkung_text())
    app.tabelle.selection_set("2")
    app.update()
    pruefe("F2c ohne Bemerkung: das steht da, dazu die Bausteinarbeit einer App-Zeile",
           bemerkung_text() == "Parabeln: Bausteinarbeit: Heft im FB", bemerkung_text())
    ida.bausteine[2].bausteinarbeit = ""
    app._detail_anzeigen()
    app.update()
    pruefe("F2d neu aufgebaute Tabelle (nichts markiert): wieder der Hinweis",
           bemerkung_text().startswith("Einen Baustein markieren"))
    pruefe("F3 das Feld laesst sich nicht beschreiben", str(app.bemerkung_feld.cget("state")) == "disabled")

    # Hoehe: am Mac ist das Fenster ~750 hoch. Auch knapper bleibt alles unten sichtbar -
    # kleiner wird zuerst die Tabelle.
    def ganz_im_fenster(w):
        unten = app.winfo_rooty() + app.winfo_height()
        return w.winfo_ismapped() and w.winfo_height() > 1 and w.winfo_rooty() + w.winfo_height() <= unten + 1
    for hoehe in (750, 680):
        app.geometry(f"1440x{hoehe}+0+30")
        app.update()
        app.update_idletasks()
        weg = [n for n, w in (("Statuszeile", app.status_leiste), ("Bemerkung", app.bemerkung_feld),
                              ("+ Baustein", app.btn_baustein_neu), ("Bewerten", app.btn_talk_bewerten))
               if not ganz_im_fenster(w)]
        pruefe(f"F4 bei {hoehe} px Hoehe: Statuszeile, Bemerkung und Knoepfe ganz zu sehen", not weg, weg)
    pruefe("F4b die Baustein-Tabelle zeigt dabei noch Zeilen", app.tabelle.winfo_height() > 60,
           app.tabelle.winfo_height())
    app.ungespeichert = False
    app.destroy()
else:
    print("--  Fenster-Pruefungen uebersprungen (kein Bildschirm)")

print(f"\n{ok} Prüfungen bestanden.")
