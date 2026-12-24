"""Hauptfenster, Teil Rückgängig: Person bzw. Bausteine entfernen zurücknehmen (Strg/Cmd+Z).

Seit 2026-12-24 (Nutzerwunsch). Gilt, solange die Anwendung läuft und dieselbe Datei offen
ist, für die letzten RUECKGAENGIG_MAX Schritte. Nach einem Abgleich mit OSKlar (Abruf,
Synchronisieren, Talks abrufen, LZK abgleichen, ...) ist Schluss: der Abgleich kann den
Stand dahinter schon verändert haben - etwa eine App-Zeile neu angelegt, die das
Zurückholen dann doppelt hinstellte."""

from typing import Callable, List, Tuple


RUECKGAENGIG_MAX = 20

# In diesen Feldern gehört Strg+Z dem Feld selbst - dort wird nichts zurückgenommen.
EINGABE_KLASSEN = ("Entry", "TEntry", "Text", "TCombobox", "Spinbox", "TSpinbox")


class RueckgaengigMixin:
    """Hauptfenster, Teil Rückgängig."""

    def _rueckgaengig_stapel(self) -> List[Tuple[str, Callable]]:
        return self.__dict__.setdefault("_rueckgaengig", [])

    def _rueckgaengig_merken(self, text: str, zurueck: Callable):
        """Einen Schritt merken: `text` steht im Menü ("„Name“ entfernen"), `zurueck()` nimmt
        ihn zurück (Rückgabe: Zusatz für die Statuszeile oder "")."""
        stapel = self._rueckgaengig_stapel()
        stapel.append((text, zurueck))
        del stapel[:-RUECKGAENGIG_MAX]
        self._rueckgaengig_menue()

    def _rueckgaengig_leeren(self):
        self._rueckgaengig_stapel().clear()
        self._rueckgaengig_menue()

    def _rueckgaengig_menue(self):
        """Menüeintrag "Bearbeiten → Rückgängig" nachführen: nennt, was zurückgenommen würde."""
        menue = self.__dict__.get("_bearbeiten_menue")
        if menue is None:
            return
        stapel = self._rueckgaengig_stapel()
        try:
            if stapel:
                menue.entryconfig(0, label=f"Rückgängig: {stapel[-1][0]}", state="normal")
            else:
                menue.entryconfig(0, label="Rückgängig", state="disabled")
        except Exception:
            pass

    def rueckgaengig(self):
        stapel = self._rueckgaengig_stapel()
        if not stapel:
            self._melde("Nichts zum Rückgängigmachen.")
            return
        text, zurueck = stapel.pop()
        try:
            zusatz = zurueck() or ""
        finally:
            self._rueckgaengig_menue()
        self._markiere_ungespeichert()
        self._melde(f"Rückgängig gemacht: {text}" + (f" – {zusatz}" if zusatz else "."))

    def _rueckgaengig_taste(self, _event=None):
        try:
            feld = self.focus_get()
            klasse = feld.winfo_class() if feld is not None else ""
        except Exception:
            klasse = ""
        if klasse in EINGABE_KLASSEN:
            return None
        # Nicht, waehrend ein Dialog offen ist (dort haengt womoeglich gerade diese Person).
        if self.grab_current() not in (None, self):
            return "break"
        self.rueckgaengig()
        return "break"
