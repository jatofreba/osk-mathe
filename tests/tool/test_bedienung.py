"""Prueft die vier Bedienbarkeits-Korrekturen am Arbeitsstaende-Tool."""
import importlib.util
import os
import sys

from pfade import WERKZEUG, lies_oberflaeche  # noqa: E402
import app_hilfen  # noqa: E402
QUELLE = os.path.join(WERKZEUG, "arbeitsstaende_app.py")
spec = importlib.util.spec_from_file_location("ncapp", QUELLE)
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)
quelle = lies_oberflaeche()

ok = 0


def pruefe(name, bedingung, extra=""):
    global ok
    if not bedingung:
        print(("FAIL: " + name + (("\n      " + str(extra)) if extra else ""))
              .encode("ascii", "replace").decode("ascii"))
        sys.exit(1)
    ok += 1
    print("OK  " + name)


def block(kopf, ende="\n    def "):
    a = quelle.index(kopf)
    return quelle[a:quelle.index(ende, a + len(kopf))]


# ===========================================================================
# 1) Tastenkuerzel: richtig beschriftet und tatsaechlich belegt
# ===========================================================================
menue = block("def _menu_aufbauen", "\n    def _layout_aufbauen")
pruefe("T1 die Beschriftung richtet sich nach dem System, statt fest 'Cmd' zu sein",
       'strg = "Cmd" if sys.platform == "darwin" else "Strg"' in menue, menue[:400])
# Seit 2026-12-24 dazu Rueckgaengig (Strg/Cmd+Z) - fuenf Eintraege.
pruefe("T1b und wird fuer alle Eintraege benutzt (Neu, Oeffnen, Speichern, Rueckgaengig, Synchronisieren)",
       menue.count('accelerator=f"{strg}+') == 5 and 'accelerator=f"{strg}+Z"' in menue, menue)
pruefe("T1d Strg+R synchronisiert und ist auch belegt",
       '<Control-r>' in menue and '<Command-r>' in menue and 'command=self.synchronisieren' in menue, menue[-600:])
pruefe("T1c nirgends mehr ein fest verdrahtetes Cmd im Menue",
       'accelerator="Cmd' not in quelle)
pruefe("T2 Strg+N ist jetzt auch wirklich belegt (stand nur im Menue)",
       '<Control-n>' in menue and '<Command-n>' in menue, menue[-400:])
pruefe("T2b Speichern und Oeffnen weiterhin",
       all(t in menue for t in ('<Control-s>', '<Control-o>', '<Command-s>', '<Command-o>')))
pruefe("T3 auch der Mehrfachauswahl-Hinweis nennt die richtige Taste",
       'MEHRFACH_TASTE = "Cmd" if sys.platform == "darwin" else "Strg"' in quelle
       and "Cmd-Klick" not in quelle, "")
pruefe("T3b und steht nur noch an einer Stelle",
       quelle.count("MEHRFACH_HINWEIS = ") == 1 and quelle.count("MEHRFACH_HINWEIS)") == 2)
if sys.platform != "darwin":
    pruefe("T4 auf diesem System heisst die Taste Strg", app_hilfen.MEHRFACH_TASTE == "Strg")
    pruefe("T4b und der Hinweistext sagt das auch", "Strg-Klick" in app_hilfen.MEHRFACH_HINWEIS)


# ===========================================================================
# 2) Routine-Meldungen: Statusleiste und Berichtsfenster statt Popup
# ===========================================================================
pruefe("S1 es gibt einen Weg fuer kurze Rueckmeldungen", "def _melde(self, text: str)" in quelle)
pruefe("S1b und einen fuer lange Berichte", "def _bericht(self, titel: str, text: str)" in quelle)
pruefe("S2 das Berichtsfenster ist scrollbar und nicht modal",
       "class BerichtFenster" in quelle
       and "ttk.Scrollbar" in block("class BerichtFenster", "\nclass BausteinDialog")
       and "grab_set" not in block("class BerichtFenster", "\nclass BausteinDialog"),
       "")
pruefe("S2b man kann den Text markieren, aber nicht versehentlich tippen",
       'self.feld.config(state="disabled")' in quelle)
pruefe("S2c und ihn kopieren", "def _kopieren" in quelle and "clipboard_append" in quelle)

for titel in ("Ergebnisse abrufen", "LZK-Termine senden", "Aliasse ergänzen",
              "Aliasse exportieren", "Aliasse umbenennen"):
    pruefe("S3 Bericht statt Textwand: " + titel,
           ('self._bericht("%s"' % titel) in quelle, "")

pruefe("S4 die gespeicherten Einstellungen melden sich nur noch unten",
       'self._melde("Einstellungen der Lerntheken-App gespeichert.")' in quelle
       and 'showinfo("Einstellungen"' not in quelle, "")
# Seit 2026-12-24: der ganze Bericht ins Berichtsfenster, die Fehler dazu als Meldung
# (_bericht_mit_fehlern) - eine lange Meldung ragte ueber den Bildschirm hinaus.
_mit_fehlern = quelle.split("def _bericht_mit_fehlern")[1].split("\n    def ")[0]
pruefe("S5 Fehler bleiben modal - da muss man hinschauen",
       'self._bericht_mit_fehlern("Aliasse umbenennen", text, fehler)' in quelle
       and "messagebox.showwarning" in _mit_fehlern and "self._bericht(titel, text)" in _mit_fehlern)
pruefe("S6 uebrig sind nur noch Schutz-Meldungen, keine Erfolgsmeldungen",
       all(t in ("Keine Auswahl", "Nichts zu exportieren", "Aliasse",
                 "Alias umbenennen", "Ergebnisse abrufen", "LZK-Termine senden")
           for t in __import__("re").findall(r'showinfo\("([^"]+)"', quelle)),
       __import__("re").findall(r'showinfo\("([^"]+)"', quelle))


# ===========================================================================
# 3) Knoepfe ausgrauen statt hinterher meckern
# ===========================================================================
class Knopf:
    def __init__(self):
        self.state = None
    def config(self, state=None, **kw):
        if state is not None:
            self.state = state


class Auswahl:
    def __init__(self, eintraege=()):
        self.eintraege = tuple(eintraege)
    def selection(self):
        return self.eintraege


def mach_app(personen=(), bausteine=()):
    app = mod.App.__new__(mod.App)
    app.liste = Auswahl(personen)
    app.tabelle = Auswahl(bausteine)
    for name in ("btn_person_entfernen", "btn_fb_heute", "btn_fb_nachtragen",
                 "btn_baustein_neu", "btn_baustein_bearbeiten", "btn_baustein_entfernen",
                 "btn_talk_bewerten", "btn_zusammenfassung"):
        setattr(app, name, Knopf())
    # Talk-Liste der Person (seit den Mathe-Talks): ohne markierte Zeile.
    app.talk_tabelle = Auswahl()
    app.aktueller_schueler = None
    return app


app = mach_app()
app._knoepfe_aktualisieren()
pruefe("K1 ohne Auswahl sind alle Knoepfe aus",
       all(getattr(app, n).state == "disabled" for n in
           ("btn_person_entfernen", "btn_fb_heute", "btn_fb_nachtragen", "btn_baustein_neu")))
pruefe("K1b und Bearbeiten/Entfernen der Bausteine ebenfalls",
       app.btn_baustein_bearbeiten.state == "disabled"
       and app.btn_baustein_entfernen.state == "disabled")

pruefe("K1c und Bewerten eines Mathe-Talks auch", app.btn_talk_bewerten.state == "disabled")
pruefe("K1d die Zusammenfassung braucht eine Person", app.btn_zusammenfassung.state == "disabled")

app = mach_app(personen=("Ben Jansen",))
app._knoepfe_aktualisieren()
pruefe("K2 mit ausgewaehlter Person sind die Personen-Knoepfe an",
       all(getattr(app, n).state == "normal" for n in
           ("btn_person_entfernen", "btn_fb_heute", "btn_fb_nachtragen", "btn_baustein_neu")))
pruefe("K2b aber Bearbeiten/Entfernen erst mit markiertem Baustein",
       app.btn_baustein_bearbeiten.state == "disabled")

app = mach_app(personen=("Ben Jansen", "Mara Bauer"), bausteine=("B1",))
app._knoepfe_aktualisieren()
pruefe("K3 Mehrfachauswahl zaehlt genauso (FB-Besuch fuer mehrere)",
       app.btn_fb_heute.state == "normal")
pruefe("K3b mit markiertem Baustein sind auch dessen Knoepfe an",
       app.btn_baustein_bearbeiten.state == "normal"
       and app.btn_baustein_entfernen.state == "normal")

pruefe("K4 die Knopf-Zustaende werden bei jedem Auswahlwechsel nachgezogen",
       "self._knoepfe_aktualisieren()" in block("def _auswahl_geaendert", "\n    def schueler_hinzufuegen"))
pruefe("K4b auch wenn die Baustein-Tabelle neu gefuellt wird",
       "self._knoepfe_aktualisieren()" in block("def _detail_anzeigen", "\n    def _baustein_key"))
pruefe("K4c und wenn die Markierung beim Filtern wegfaellt",
       "self._knoepfe_aktualisieren()" in block("def _liste_aktualisieren", "\n    def _auswahl_geaendert"))
pruefe("K4d die Baustein-Tabelle meldet ihre Auswahl",
       'self.tabelle.bind("<<TreeviewSelect>>", self._knoepfe_aktualisieren)' in quelle)
pruefe("K5 beim Start werden sie einmal gesetzt",
       "self._knoepfe_aktualisieren()" in block("def _layout_aufbauen", "\n        self._letzte_quelle"))
pruefe("K6 die Schutz-Abfragen in den Methoden bleiben (Doppelklick, Tastatur)",
       quelle.count('showinfo("Keine Auswahl"') == 4, "")

print("\n%d Pruefungen bestanden." % ok)
