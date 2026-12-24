"""
Datenschicht der Arbeitsstände-Anwendung - Sammelstelle.

Die Logik steht seit 2026-12-14 in Themen-Modulen (alle ohne GUI, ohne Fenster testbar):

  daten_basis      Konstanten, Datum/Halbjahr, kleine Helfer
  daten_noten      Notenspiegel: Punkte -> Prozent -> Note
  daten_talks      Mathe-Talks (MatheTalk, Abgleich mit der Lerntheken-App)
  daten_modell     Baustein, Student, LZK-Plätze, Speichern/Laden als dict
  daten_lzk        LZK zuordnen, Status/Bearbeitung
  daten_abgleich   Abgleich mit der Lerntheken-App (Zeilen, freie LZK, Senden)
  daten_halbjahr   Halbjahr-Zusammenfassung
  arbeitsdatei     Arbeitsstaende: Arbeitsdatei (.json) und Excel, taegliche Sicherung
  export_word      Halbjahr-Zusammenfassungen als Word-Datei (.docx)

Dieses Modul sammelt alles wieder ein - `import arbeitsstaende_data as D` und
`from arbeitsstaende_data import ...` funktionieren wie vorher. Neue Funktionen gehören in
das passende Themen-Modul, nicht hierher.
"""

from daten_basis import *  # noqa: F401,F403
from daten_basis import (  # noqa: F401 - Unterstrich-Namen nimmt * nicht mit
    _to_date,
    _ist_app_zeile,
    _fmt_kurz,
    _titel_norm,
    _lzk_online_titel,
    _name_norm,
    _clean,
    _iso,
    _ohne_leere,
)
from daten_noten import *  # noqa: F401,F403
from daten_noten import (  # noqa: F401 - Unterstrich-Namen nimmt * nicht mit
    _runde,
    _alte_note_in,
)
from daten_talks import *  # noqa: F401,F403
from daten_talks import (  # noqa: F401 - Unterstrich-Namen nimmt * nicht mit
    _format_max,
    _slot_max,
    _talk_datum,
    _flammen,
    _dabei,
    _talk_text,
    _talk_auftraege,
    _talk_zahlen,
)
from daten_modell import *  # noqa: F401,F403
from daten_modell import (  # noqa: F401 - Unterstrich-Namen nimmt * nicht mit
    _lzk_online_sauber,
    _app_stand_sauber,
    _geloescht_sauber,
    _geloescht_unveraendert,
    _lzk_anzahl_lesen,
)
from daten_lzk import *  # noqa: F401,F403
from daten_lzk import (  # noqa: F401 - Unterstrich-Namen nimmt * nicht mit
    _platz_zustand,
    _dauer_text,
)
from daten_abgleich import *  # noqa: F401,F403
from daten_abgleich import (  # noqa: F401 - Unterstrich-Namen nimmt * nicht mit
    _erledigte_stationen,
    _lzk_seite,
    _freie_lzk_paar,
    _app_lzk_abrufen,
)
from daten_halbjahr import *  # noqa: F401,F403
from daten_halbjahr import (  # noqa: F401 - Unterstrich-Namen nimmt * nicht mit
    _ohne_app_marker,
    _hj_talk_zeile,
)
from arbeitsdatei import *  # noqa: F401,F403
from export_word import *  # noqa: F401,F403
