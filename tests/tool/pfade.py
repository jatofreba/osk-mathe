"""Pfade fuer die Tool-Tests: die Wurzel des Repos und das Python-Tool darin.

Die Tests laden das Tool genau von dort, wo es liegt (tools/arbeitsstaende/app) -
nie eine Kopie, sonst pruefen sie einen alten Stand.
"""
import os
import sys

WURZEL = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
WERKZEUG = os.path.join(WURZEL, "tools", "arbeitsstaende", "app")
if WERKZEUG not in sys.path:
    sys.path.insert(0, WERKZEUG)

# Seit 2026-12-14 ist das Tool auf mehrere Dateien verteilt (siehe Docstring von
# arbeitsstaende_app.py). Die Oberflaeche in der Reihenfolge, in der lies_oberflaeche() sie
# zusammensetzt: Hilfen, Dialoge, dann das Hauptfenster und seine Mixins (Teile von App).
OBERFLAECHE = ["app_hilfen.py", "dialoge_baustein.py", "dialoge_talks.py", "dialoge_abgleich.py",
               "arbeitsstaende_app.py", "app_talks.py", "app_abgleich.py", "app_online.py",
               "app_lzk_senden.py", "app_bausteine.py", "app_rueckgaengig.py"]


def lies_oberflaeche():
    """Der ganze Quelltext der Oberflaeche als ein Text - fuer Tests, die im Quelltext suchen
    (frueher alles in arbeitsstaende_app.py)."""
    teile = []
    for name in OBERFLAECHE:
        with open(os.path.join(WERKZEUG, name), encoding="utf-8") as f:
            teile.append(f.read())
    return "\n\n".join(teile)


def setze(name, wert, *module):
    """Ersetzt `name` (etwa einen Dialog durch eine Attrappe) in JEDEM Modul des Tools, das ihn
    kennt - die Methoden von App stehen in Mixins (app_online ...) und sehen die Namen ihres
    eigenen Moduls; ein `A.SyncDialog = ...` allein erreicht sie nicht mehr. `module`: weitere,
    z.B. ein ueber spec_from_file_location frisch geladenes arbeitsstaende_app.
    Gibt den bisherigen Wert zurueck (zum Zuruecksetzen)."""
    alt, gefunden = None, False
    ziele = list(module) + [m for m in list(sys.modules.values())
                            if getattr(m, "__file__", None)
                            and os.path.dirname(os.path.abspath(m.__file__)) == WERKZEUG]
    for m in ziele:
        if name in vars(m):
            obj = vars(m)[name]
            if not gefunden:
                alt, gefunden = obj, True
            # Klassen/Funktionen bleiben in IHREM Modul echt (dialoge_abgleich.SyncDialog) - so kommt
            # ein Test weiter an das echte Fenster; ersetzt wird, wo sie benutzt werden.
            if callable(obj) and getattr(obj, "__module__", None) == m.__name__:
                continue
            setattr(m, name, wert)
    if not gefunden:
        raise AttributeError(f"{name} gibt es in keinem Modul des Tools")
    return alt


def formular_zeilen(quelle):
    """Die Feldliste des Baustein-Formulars aus dem Quelltext: die feste Liste
    (`felder = [...]`) und - seit es bis zu vier LZK gibt (2026-10-31) - der Block je
    LZK (`for nr in LZK_NUMMERN: felder += [...]`), ausgeschrieben fuer jede Nummer.
    Je Feld der Quelltext des Tupels, etwa '("Bemerkung zur LZK 1", "lzk_bem_1", "text", 3)'."""
    import re
    import arbeitsstaende_data as D
    dialog = quelle.replace("\r\n", "\n").split("class BausteinDialog")[1].split("\nclass ")[0]
    kopf = dialog.split("felder = [")[1].split("\n        ]")[0]
    zeilen = [z.strip().rstrip(",") for z in kopf.splitlines() if z.strip().startswith('("')]
    marke = "for nr in LZK_NUMMERN:\n            felder += ["
    if marke in dialog:
        block = dialog.split(marke)[1].split("\n            ]")[0]
        for nr in D.LZK_NUMMERN:
            for z in block.splitlines():
                z = z.strip().rstrip(",")
                if z.startswith(('("', '(f"')):
                    zeilen.append(re.sub(r'(?<![A-Za-z])f"', '"', z).replace("{nr}", str(nr)))
    return zeilen


def formular_felder(quelle):
    """Nur die Feldnamen (zweiter Eintrag jedes Tupels) der Feldliste."""
    return [z.split('"')[3] for z in formular_zeilen(quelle)]
