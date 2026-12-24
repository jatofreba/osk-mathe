"""Prueft die Fehler, die bei der Durchsicht des Tools am 2026-12-24 behoben wurden:

A) LZK-Termine einer Lerntheke gehen NUR mit dem Datum hinaus - vorher gingen Status und
   Flammen aus dem gemerkten (womoeglich alten) Serverstand mit und setzten eine inzwischen
   online eingetragene Bewertung zurueck (auch beim automatischen Senden).
B) Verbindungsfehler kommen lesbar an, eine abgelaufene Anmeldung fragt das Passwort neu ab,
   und die Lerntheken-Titel werden nicht still als "keine" gemerkt.
C) Die Arbeitsdatei wird sicher ersetzt: scheitert das Speichern, bleibt sie, wie sie war
   (vorher stand sie dann leer da).
D) Oeffnen liest in einen frischen Bestand: scheitert es mittendrin, bleibt die offene Liste
   unberuehrt; eine fremde JSON-Datei wird nicht als leere Arbeitsdatei geoeffnet.
E) Bedienung: Kursung "online leer" loescht hier nichts, Entfernen wirkt auf alle markierten
   Bausteine bzw. genau die eine Person, lange Fehlerberichte stehen im Berichtsfenster,
   Cmd+Q am Mac fragt nach ungespeicherten Aenderungen, die Liste folgt jedem Abruf.
"""
import io
import json
import os
import sys
import tempfile
from datetime import date
from urllib import error

from pfade import WERKZEUG, setze, lies_oberflaeche  # noqa: E402
for name in ("arbeitsstaende_data", "osk_sync", "arbeitsstaende_app"):
    sys.modules.pop(name, None)
import arbeitsstaende_data as D  # noqa: E402
import arbeitsstaende_app as A   # noqa: E402
import osk_sync                  # noqa: E402
import app_online                # noqa: E402
import daten_basis               # noqa: E402

ok = 0


def pruefe(name, bedingung, extra=""):
    global ok
    if not bedingung:
        print(("FAIL: " + name + (("\n      " + str(extra)) if extra else ""))
              .encode("ascii", "replace").decode("ascii"))
        sys.exit(1)
    ok += 1
    print("OK  " + name)


quelle = lies_oberflaeche()
TMP = tempfile.mkdtemp(prefix="durchsicht_tool_")


# ===========================================================================
# A) Lerntheken-LZK: nur das Datum geht hinaus
# ===========================================================================
class Server:
    """Wie POST /api/admin/lzk seit 2026-09-24: aendert NUR mitgeschickte Felder."""

    def __init__(self):
        self.lzk = {}
        self.gesendet = []

    def post(self, pfad, daten):
        self.gesendet.append((pfad, dict(daten)))
        if pfad == "/api/admin/lzk":
            e = self.lzk.setdefault((daten["userId"], daten["lerntheke"], daten["typ"]),
                                    {"datum": None, "status": "ausstehend", "pokale": 0})
            for feld in ("datum", "status", "pokale"):
                if feld in daten:
                    e[feld] = daten[feld]
        return {"ok": True}


server = Server()
client = osk_sync.AppClient("http://beispiel.invalid")
client._post = server.post
client.lzk_setzen(5, "lt_kreise", "Basis", date(2026, 12, 30))
pruefe("A1 lzk_setzen ohne Status/Flammen schickt nur den Termin",
       server.gesendet[-1][1] == {"userId": 5, "lerntheke": "lt_kreise", "typ": "Basis", "datum": "2026-12-30"},
       server.gesendet)
client.lzk_setzen(5, "lt_kreise", "Basis", "2026-12-30", "bestanden", 2)
pruefe("A2 mit Status/Flammen (LZK-Ergebnisse abgleichen) gehen beide mit",
       server.gesendet[-1][1].get("status") == "bestanden" and server.gesendet[-1][1].get("pokale") == 2,
       server.gesendet[-1])

# Der echte Fall: online inzwischen bewertet (🔥🔥), gemerkt ist noch der Stand davor.
server = Server()
client = osk_sync.AppClient("http://beispiel.invalid")
client._post = server.post
server.lzk[(5, "lt_kreise", "Basis")] = {"datum": "2026-12-10", "status": "bestanden", "pokale": 2}
TITEL = {"lt_kreise": "Kreise und Zylinder"}
konten_alt = [{"id": 5, "username": "p01", "aktiv": True,
               "lzk": [{"id": 70, "lerntheke": "lt_kreise", "typ": "Basis", "datum": "2026-12-10",
                        "status": "ausstehend", "pokale": 0}]}]
zeile = D.Baustein(name="Kreise und Zylinder", status="In Bearbeitung",
                   bemerkung=D.LT_MARKER + " 12 von 20 Stationen erledigt",
                   lzk_datum_1=date(2026, 12, 17))
zeile.lzk_app_stand = {"1": "2026-12-10"}
st = D.Student(vorname="Alex", nachname="Test01", alias="p01", bausteine=[zeile])

app = A.App.__new__(A.App)
app.az = D.Arbeitsstaende()
app.az.students = [st]
merk = {"ungespeichert": 0, "status": ""}
app._lt_konten, app._lt_titel = konten_alt, TITEL
app._lzk_auto_job = None
app._lt_login_abgelehnt = False
app._ist_offline = lambda: False
app.lzk_auto_var = type("V", (), {"get": lambda s: True})()
app._lt_anmelden = lambda still=False: (client, "M3M4")
app._markiere_ungespeichert = lambda: merk.__setitem__("ungespeichert", merk["ungespeichert"] + 1)
app.status_leiste = type("S", (), {"config": lambda s, text="": merk.__setitem__("status", text)})()
app._lzk_auto_senden()
online = server.lzk[(5, "lt_kreise", "Basis")]
pruefe("A3 automatisches Senden: der neue Termin ist online", online["datum"] == "2026-12-17", (online, merk))
pruefe("A4 und die inzwischen online eingetragene Bewertung bleibt (bestanden, 2 Flammen)",
       online["status"] == "bestanden" and online["pokale"] == 2, online)
pruefe("A5 gesendet wurde dabei weder Status noch Flammen",
       all("status" not in d and "pokale" not in d for p, d in server.gesendet if p == "/api/admin/lzk"),
       server.gesendet)
pruefe("A6 der gemerkte Stand der Zeile ist der neue Termin", zeile.lzk_app_stand.get("1") == "2026-12-17",
       zeile.lzk_app_stand)


# ===========================================================================
# B) Verbindung
# ===========================================================================
class Antwort:
    def __init__(self, text):
        self.text = text.encode("utf-8")

    def read(self):
        return self.text

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


class Oeffner:
    def __init__(self, ergebnis):
        self.ergebnis = ergebnis

    def open(self, req, timeout=None):
        if isinstance(self.ergebnis, BaseException):
            raise self.ergebnis
        return Antwort(self.ergebnis)


def http_fehler(code, text=""):
    return error.HTTPError("http://beispiel.invalid/api", code, "Fehler", {}, io.BytesIO(text.encode("utf-8")))


def mit(ergebnis):
    c = osk_sync.AppClient("http://beispiel.invalid")
    c.opener = Oeffner(ergebnis)
    return c


def fehler_von(aufruf):
    try:
        aufruf()
    except BaseException as e:      # noqa: BLE001 - SystemExit gehoert dazu
        return e
    return None


c = mit(http_fehler(401, '{"error": "Nicht angemeldet"}'))
e = fehler_von(c.studierende)
pruefe("B1 401 nach dem Login: 'Anmeldung abgelaufen', lesbar und als ValueError",
       isinstance(e, osk_sync.AnmeldungAbgelaufen) and isinstance(e, ValueError)
       and "abgelaufen" in str(e) and c.abgelaufen, repr(e))
c = mit(http_fehler(401, '{"error": "Benutzername oder Passwort falsch"}'))
e = fehler_von(lambda: c.login("lb", "falsch"))
pruefe("B2 401 beim Anmelden bleibt 'Passwort falsch' (keine abgelaufene Sitzung)",
       isinstance(e, SystemExit) and "Passwort falsch" in str(e) and not c.abgelaufen, repr(e))
e = fehler_von(mit(http_fehler(503, "<html>Wartungsarbeiten</html>")).halbjahr_uebersicht)
pruefe("B3 503 (von außerhalb des Schulnetzes): ein Satz, der sagt, was zu tun ist",
       isinstance(e, osk_sync.VerbindungsFehler) and "Schulnetz" in str(e) and "HTTP 503" in str(e), repr(e))
e = fehler_von(mit(error.URLError("Name or service not known")).studierende)
pruefe("B4 ohne Netz: 'Keine Verbindung'", isinstance(e, osk_sync.VerbindungsFehler)
       and "Keine Verbindung" in str(e), repr(e))
e = fehler_von(mit("<!DOCTYPE html><html>Wartungsarbeiten</html>").studierende)
pruefe("B5 kommt eine Webseite statt Daten: lesbar statt 'Expecting value'",
       isinstance(e, osk_sync.VerbindungsFehler) and "Webseite" in str(e), repr(e))
e = fehler_von(lambda: mit(http_fehler(400, '{"error": "Ungültiges Datum"}')).lzk_aendern(70, datum="x"))
pruefe("B6 andere Fehler des Servers kommen weiter mit seinem Grund", isinstance(e, ValueError)
       and str(e) == "Ungültiges Datum", repr(e))
pruefe("B6b ein leerer Rumpf beim Loeschen ist kein Fehler", mit("").lzk_loeschen(70) is True)
e = fehler_von(mit(http_fehler(503)).lerntheken_titel)
pruefe("B7 die Lerntheken-Titel: ein Fehler geht weiter (vorher still {} fuer die ganze Sitzung)",
       isinstance(e, osk_sync.VerbindungsFehler), repr(e))

# Abgelaufene Anmeldung: der naechste Schritt meldet sich neu an.
abgelaufen = osk_sync.AppClient("http://beispiel.invalid")
abgelaufen.abgelaufen = True
angemeldet = []


class NeuerClient:
    def __init__(self, url):
        self.url, self.abgelaufen = url, False

    def login(self, benutzer, passwort):
        angemeldet.append((benutzer, passwort))
        return {"role": "admin", "klasse": "M3M4"}


app = A.App.__new__(A.App)
app._lt_client, app._lt_klasse, app._lt_konten = abgelaufen, "M3M4", [{"alt": True}]
app._lt_login_abgelehnt = True
app._ist_offline = lambda: False
app._lt_einstellungen_laden = lambda: {"base_url": "http://beispiel.invalid", "username": "lb"}
echt_client, echt_frage = app_online.osk_sync.AppClient, app_online.simpledialog.askstring
app_online.osk_sync.AppClient = NeuerClient
app_online.simpledialog.askstring = lambda *a, **k: "geheim"
try:
    ergebnis = app._lt_anmelden()
finally:
    app_online.osk_sync.AppClient, app_online.simpledialog.askstring = echt_client, echt_frage
pruefe("B8 nach abgelaufener Anmeldung fragt der naechste Schritt das Passwort neu ab",
       angemeldet == [("lb", "geheim")] and isinstance(ergebnis[0], NeuerClient) and app._lt_konten is None,
       (angemeldet, ergebnis))


# ===========================================================================
# C) Sicher speichern
# ===========================================================================
pfad = os.path.join(TMP, "liste.json")
az = D.Arbeitsstaende()
az.students = [D.Student(vorname="Bea", nachname="Test02", bausteine=[D.Baustein(name="Kreise")])]
az.speichern(pfad)
vorher = open(pfad, "rb").read()
pruefe("C1 gespeichert ist gueltiges JSON mit der Person",
       json.loads(vorher.decode("utf-8"))["personen"][0]["vorname"] == "Bea")
pruefe("C1b keine Zwischendatei bleibt liegen", sorted(os.listdir(TMP)) == ["liste.json"], os.listdir(TMP))

kaputt = D.Arbeitsstaende()
kaputt.students = list(az.students)
kaputt.als_dict = lambda: {"personen": [object()]}      # laesst sich nicht als JSON schreiben
e = fehler_von(lambda: kaputt.speichern(pfad))
pruefe("C2 scheitert das Umwandeln, kommt der Fehler an ...", isinstance(e, TypeError), repr(e))
pruefe("C2b ... und die Datei ist unveraendert (vorher: leer)", open(pfad, "rb").read() == vorher,
       open(pfad, "rb").read()[:80])
pruefe("C2c keine Zwischendatei bleibt liegen", sorted(os.listdir(TMP)) == ["liste.json"], os.listdir(TMP))

# Unter Windows haelt OneDrive die Datei manchmal fest: dann nach ein paar Versuchen direkt.
echt_replace, echt_pause = os.replace, daten_basis.ERSETZEN_PAUSE_S
versuche = []


def gesperrt(*a):
    versuche.append(a)
    raise PermissionError("gesperrt")


os.replace, daten_basis.ERSETZEN_PAUSE_S = gesperrt, 0
try:
    az.students[0].vorname = "Bea2"
    az.speichern(pfad)
finally:
    os.replace, daten_basis.ERSETZEN_PAUSE_S = echt_replace, echt_pause
pruefe("C3 gesperrte Datei: mehrere Versuche, dann direkt geschrieben",
       len(versuche) == daten_basis.ERSETZEN_VERSUCHE
       and json.loads(open(pfad, encoding="utf-8").read())["personen"][0]["vorname"] == "Bea2", versuche)
pruefe("C3b auch dann bleibt keine Zwischendatei liegen", sorted(os.listdir(TMP)) == ["liste.json"],
       os.listdir(TMP))
if os.name != "nt":
    os.chmod(pfad, 0o644)
    az.speichern(pfad)
    pruefe("C4 die Rechte der Datei bleiben (mkstemp legt sie nur fuer den Besitzer an)",
           os.stat(pfad).st_mode & 0o777 == 0o644, oct(os.stat(pfad).st_mode))

# Die Einstellungsdatei ebenso (eine halbe verloere Serveradresse und Arbeitsdatei).
cfg = os.path.join(TMP, "einstellungen", "osk_einstellungen.json")
echt_pfad = app_online.einstellungen_pfad
app_online.einstellungen_pfad = lambda: cfg
try:
    app = A.App.__new__(A.App)
    app._lt_einstellungen_speichern({"base_url": "https://x", "username": "lb"})
    app._lt_einstellungen_speichern({"zuletzt_geoeffnet": pfad})
    gelesen = app._lt_einstellungen_laden()
finally:
    app_online.einstellungen_pfad = echt_pfad
pruefe("C5 Einstellungen: ergaenzt statt ersetzt, sicher geschrieben",
       gelesen == {"base_url": "https://x", "username": "lb", "zuletzt_geoeffnet": pfad}
       and os.listdir(os.path.dirname(cfg)) == ["osk_einstellungen.json"], gelesen)
pruefe("C5b der Weg dahin ist text_sicher_schreiben",
       "text_sicher_schreiben(pfad, json.dumps(bestand" in quelle)


# ===========================================================================
# D) Oeffnen
# ===========================================================================
def app_zum_oeffnen(bestand):
    a = A.App.__new__(A.App)
    a.az = bestand
    a.aktueller_schueler = bestand.students[0]
    a.ungespeichert = True
    a._status_verlauf = {"x": 1}
    m = {"fehler": [], "warnungen": [], "status": ""}
    a._liste_aktualisieren = a._detail_leeren = a._aktualisiere_titel = a._arbeitsdatei_merken = lambda: None
    a.status_leiste = type("S", (), {"config": lambda s, text="": m.__setitem__("status", text)})()
    return a, m


offen = D.Arbeitsstaende()
offen.laden(pfad)
offen.students[0].vorname = "Ungespeichert"
halb = os.path.join(TMP, "halb.json")
with open(halb, "w", encoding="utf-8") as f:
    json.dump({"format": D.JSON_FORMAT, "version": 3, "personen": [
        {"vorname": "Neu", "nachname": "Eins"}, {"vorname": "Neu", "nachname": "Zwei", "bausteine": 5}]}, f)
a, m = app_zum_oeffnen(offen)
echt_fehler = A.messagebox.showerror
A.messagebox.showerror = lambda t, x, **k: m["fehler"].append(x)
try:
    a._datei_laden(halb)
finally:
    A.messagebox.showerror = echt_fehler
pruefe("D1 Oeffnen scheitert mittendrin: Fehler gemeldet", len(m["fehler"]) == 1, m)
pruefe("D1b die offene Liste ist unberuehrt (gleicher Bestand, gleiche Personen, gleicher Pfad)",
       a.az is offen and [s.vorname for s in a.az.students] == ["Ungespeichert"] and a.az.dateipfad == pfad
       and a.ungespeichert, ([s.voller_name for s in a.az.students], a.az.dateipfad))

fremd = os.path.join(TMP, "osk_einstellungen.json")
with open(fremd, "w", encoding="utf-8") as f:
    json.dump({"base_url": "https://x", "username": "lb"}, f)
e = fehler_von(lambda: D.Arbeitsstaende().laden(fremd))
pruefe("D2 eine fremde JSON-Datei ist keine Arbeitsdatei (vorher: leer geoeffnet)",
       isinstance(e, ValueError) and "keine Arbeitsstände-Datei" in str(e), repr(e))
leer = os.path.join(TMP, "leer.json")
D.Arbeitsstaende().speichern(leer)
pruefe("D2b eine leere, selbst gespeicherte Arbeitsdatei geht weiter auf",
       D.Arbeitsstaende().laden(leer) == [] )

a, m = app_zum_oeffnen(offen)
a._datei_laden(pfad)
pruefe("D3 gelungenes Oeffnen: frischer Bestand, Datei gemerkt, nichts ungespeichert, Verlauf leer",
       a.az is not offen and a.az.dateipfad == pfad and not a.ungespeichert and a._status_verlauf == {}
       and a.aktueller_schueler is None and a.az.students[0].vorname == "Bea2", (a.az.dateipfad, a.ungespeichert))

a, m = app_zum_oeffnen(offen)
a._lt_einstellungen_laden = lambda: {"zuletzt_geoeffnet": halb}
a._zuletzt_oeffnen()
pruefe("D4 beim Start: kaputte zuletzt benutzte Datei -> Hinweis unten, nichts halb geladen",
       a.az is offen and "konnte nicht geladen werden" in m["status"], m["status"])


# ===========================================================================
# E) Bedienung
# ===========================================================================
# E1 Kursungen: online leer loescht hier nichts
class KursClient:
    def studierende(self):
        return [{"id": 1, "username": "p01", "aktiv": True, "kurs": ""},
                {"id": 2, "username": "p02", "aktiv": True, "kurs": "G"}]


class KursDlg:
    def __init__(self, parent, unterschiede, ohne, klasse):
        self.result = "server_zu_liste"


p1 = D.Student(vorname="A", nachname="Eins", alias="p01", kursung="E")
p2 = D.Student(vorname="B", nachname="Zwei", alias="p02", kursung="E")
a = A.App.__new__(A.App)
a.az = type("AZ", (), {"students": [p1, p2]})()
a.aktueller_schueler = None
m = {"bericht": "", "ungespeichert": 0}
a._lt_anmelden = lambda still=False: (KursClient(), "M3M4")
a.wait_window = lambda d: None
a._markiere_ungespeichert = lambda: m.__setitem__("ungespeichert", m["ungespeichert"] + 1)
a._liste_aktualisieren = lambda: None
a._bericht = lambda t, x: m.__setitem__("bericht", x)
alt_dlg = setze("KursungAbgleichDialog", KursDlg, A)
try:
    a.kursungen_abgleichen()
finally:
    setze("KursungAbgleichDialog", alt_dlg, A)
pruefe("E1 Kursungen vom Server: online leer -> hier bleibt E (vorher geloescht)", p1.kursung == "E", p1)
pruefe("E1b online G -> hier G", p2.kursung == "G", p2)
pruefe("E1c der Bericht nennt das Uebersprungene", "online nichts eingetragen" in m["bericht"]
       and "1 Kursung(en)" in m["bericht"], m["bericht"])


# E2 Bausteine: alle markierten entfernen, mit EINER Rueckfrage
class Tabelle:
    def __init__(self, auswahl):
        self.auswahl = tuple(auswahl)

    def selection(self):
        return self.auswahl


b0, b1, b2 = D.Baustein(name="Kreise"), D.Baustein(name="Terme"), D.Baustein(name="Parabeln")
b2.lzk_online_1 = {"id": 81, "datum": "2026-12-01", "ergebnis": ""}
st = D.Student(vorname="C", nachname="Drei", bausteine=[b0, b1, b2])
a = A.App.__new__(A.App)
a.aktueller_schueler = st
a.tabelle = Tabelle(("0", "2"))
m = {"frage": [], "liste": 0}
a._markiere_ungespeichert = a._detail_anzeigen = lambda: None
a._liste_aktualisieren = lambda: m.__setitem__("liste", m["liste"] + 1)
a._melde = lambda text: m.__setitem__("meldung", text)      # Statuszeile (seit 2026-12-24)
echt_frage = A.messagebox.askyesno
A.messagebox.askyesno = lambda t, x, **k: m["frage"].append(x) or True
try:
    a.baustein_entfernen()
finally:
    A.messagebox.askyesno = echt_frage
pruefe("E2 zwei markiert -> beide entfernt (vorher nur der erste)", [b.name for b in st.bausteine] == ["Terme"],
       [b.name for b in st.bausteine])
pruefe("E2b eine Rueckfrage, die beide nennt und die Verknuepfung erwaehnt",
       len(m["frage"]) == 1 and "Kreise" in m["frage"][0] and "Parabeln" in m["frage"][0]
       and "OSKlar" in m["frage"][0], m["frage"])
pruefe("E2c die verknuepfte LZK ist zum Loeschen online gemerkt",
       [g.get("id") for g in st.lzk_geloescht] == [81], st.lzk_geloescht)
pruefe("E2d die Personenliste wird nachgezogen (der Baustein konnte die naechste Frist sein)", m["liste"] == 1)

# E3 Person entfernen: genau diese eine, nicht alle gleichen Namens
erste, zweite = D.Student(vorname="Kim", nachname="Test"), D.Student(vorname="Kim", nachname="Test")
a = A.App.__new__(A.App)
a.az = type("AZ", (), {"students": [erste, zweite]})()
a.aktueller_schueler = zweite
a._markiere_ungespeichert = a._liste_aktualisieren = a._detail_leeren = lambda: None
a._melde = lambda text: None                                 # Statuszeile (seit 2026-12-24)
A.messagebox.askyesno = lambda *x, **k: True
try:
    a.schueler_entfernen()
finally:
    A.messagebox.askyesno = echt_frage
pruefe("E3 Person entfernen trifft genau sie (vorher beide gleichen Namens)",
       len(a.az.students) == 1 and a.az.students[0] is erste, a.az.students)

# E4 Fehler: der ganze Bericht ins Berichtsfenster, die Fehler als kurze Meldung
a = A.App.__new__(A.App)
m = {"bericht": None, "warnung": None}
a._bericht = lambda t, x: m.__setitem__("bericht", (t, x))
echt_warn = A.messagebox.showwarning
A.messagebox.showwarning = lambda t, x, **k: m.__setitem__("warnung", (t, x))
try:
    fehler = [f"Person {i}: kaputt" for i in range(10)]
    a._bericht_mit_fehlern("Synchronisieren", "langer Bericht\n" * 80, fehler)
finally:
    A.messagebox.showwarning = echt_warn
pruefe("E4 der ganze Text steht im Berichtsfenster", m["bericht"] == ("Synchronisieren", "langer Bericht\n" * 80))
pruefe("E4b die Meldung nennt die Fehler, kurz",
       m["warnung"][0] == "Synchronisieren" and "Person 0: kaputt" in m["warnung"][1]
       and "Person 7: kaputt" in m["warnung"][1] and "Person 8" not in m["warnung"][1]
       and "2 weitere" in m["warnung"][1] and "langer Bericht" not in m["warnung"][1], m["warnung"])
pruefe("E4c alle Schreibwege melden Fehler so (sieben Stellen)",
       quelle.count("self._bericht_mit_fehlern(") == 7
       and "messagebox.showwarning(titel_fenster, text)" not in quelle, quelle.count("self._bericht_mit_fehlern("))
pruefe("E4d LZK-Termine senden: Erfolg im Berichtsfenster statt in einer Meldung",
       "messagebox.showinfo)(" not in quelle)

# E5 Abruf: die Liste folgt immer (ein neuer Talk-Termin ist eine Frist)
abruf = quelle.split("def app_ergebnisse_abrufen")[1].split("\n    def ")[0]
pruefe("E5 nach dem Abruf wird die Personenliste immer neu aufgebaut",
       "if besuche or frei_uebernommen:" not in abruf and "self._liste_aktualisieren()" in abruf)

# E6 Mac: Cmd+Q geht ueber dieselbe Frage wie das Schliessen
pruefe("E6 Cmd+Q am Mac (::tk::mac::Quit) laeuft ueber _beenden",
       'self.createcommand("::tk::mac::Quit", self._beenden)' in quelle)

# ===========================================================================
# F) Mit Bildschirm: echtes Fenster
# ===========================================================================
try:
    import tkinter as tk
    tk.Tk().destroy()
    bildschirm = True
except Exception:
    bildschirm = False

if bildschirm:
    A.App._zuletzt_oeffnen = lambda self: None
    app_online.einstellungen_pfad = lambda: os.path.join(TMP, "f_einstellungen.json")
    echt_plattform = sys.platform
    sys.platform = "darwin"           # so baut die App das Menue wie am Mac
    try:
        app = A.App()
    finally:
        sys.platform = echt_plattform
    app.withdraw()
    gefragt = []
    app._frage_ungespeichert = lambda: gefragt.append(1) or False
    app.tk.call("::tk::mac::Quit")
    pruefe("F1 Cmd+Q fragt nach (und schliesst bei 'Abbrechen' nicht)", gefragt == [1] and app.winfo_exists())

    person = D.Student(vorname="Ida", nachname="Test09",
                       bausteine=[D.Baustein(name=n, status="Ausstehend") for n in ("Kreise", "Terme", "Parabeln")])
    app.az.students = [person]
    app._liste_aktualisieren()
    app.liste.selection_set(person.voller_name)
    app.update()
    app.tabelle.selection_set("1")

    class Formular:
        def __init__(self, parent, baustein=None, **k):
            self.result = D.Baustein(name=baustein.name, status="In Bearbeitung") if baustein else \
                D.Baustein(name="Neu", status="Ausstehend")

    alt_dlg = setze("BausteinDialog", Formular, A)
    app._lzk_auto_anstossen = lambda: None
    app.wait_window = lambda d: None
    try:
        app.baustein_bearbeiten()
        pruefe("F2 nach dem Bearbeiten bleibt der Baustein markiert", app.tabelle.selection() == ("1",),
               app.tabelle.selection())
        app.baustein_hinzufuegen()
        pruefe("F3 ein neuer Baustein ist gleich markiert", app.tabelle.selection() == ("3",),
               app.tabelle.selection())
    finally:
        setze("BausteinDialog", alt_dlg, A)
    app.ungespeichert = False
    app.destroy()
else:
    print("--  Fenster-Pruefungen uebersprungen (kein Bildschirm)")

print(f"\n{ok} Prüfungen bestanden.")
