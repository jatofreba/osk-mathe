"""Mathe-Talks: MatheTalk, Bewertung, Abgleich mit der Lerntheken-App, Zahlen je Halbjahr."""

from dataclasses import dataclass
from datetime import date, datetime, timedelta
from typing import Optional

from daten_basis import (
    _fmt_kurz,
    _iso,
    _ohne_leere,
    _to_date,
    halbjahr_fuer_datum,
)


# ----------------------------------------------------------------------
# Mathe-Talks (2026-09-25)
# ----------------------------------------------------------------------
# Jede Person fuehrt ihre Talks als eigene Liste: einen Eintrag je Talk, den
# sie gehalten (auch zu zweit), mit vorgetragen oder zugehoert hat. Abgerufen
# wird alles, was online steht; zurueckgeschickt werden nur BEWERTUNGEN (und
# bei gehaltenen Talks das Thema) -- und nur, was hier seit dem letzten
# Abgleich geaendert wurde. Grundlage dafuer ist `online`: der Stand, auf den
# sich Liste und Server zuletzt geeinigt haben (wie lzk_online bei den LZK).

TALK_ROLLEN = ("gehalten", "mitvortrag", "zugehoert")


TALK_ROLLEN_TEXT = {"gehalten": "gehalten", "mitvortrag": "mit vorgetragen",
                    "zugehoert": "zugehört"}


# Dieselben Werte wie auf dem Server (TALKING_STATUS_VALUES). "ausstehend" heisst
# "noch nicht bewertet" und wird nie hochgeschickt.
TALK_STATUS_WERTE = ["ausstehend", "erledigt", "nicht_erledigt"]


TALK_STATUS_TEXT = {"ausstehend": "noch nicht bewertet",
                    "erledigt": "✓ ok", "nicht_erledigt": "✗ nicht ok"}


# Auswahl wie auf dem Server (TALKING_QUALITY_EMOJIS); "" = kein Emoji.
TALK_EMOJIS = ["", "🤩", "🌟", "👍", "🙂", "🤔", "💡", "🎯", "🔥"]


# Hoechstzahl Flammen je Person und Talk - wie der Server (TALK_MAX_*): Vortrag und Mit-Vortrag 4
# (seit 2026-10-14, vorher 3), Zuhoeren 2.
TALK_MAX_VORTRAG = 4


TALK_MAX_ZUHOEREN = 2


TALK_BEWERTUNG = ("status", "flammen", "emoji")


def _format_max(wert) -> Optional[int]:
    """Hoechstzahl Flammen eines anderen Formats (2026-12-04, z.B. Checkout: Vortrag 2,
    Zuhoeren 0) aus Server-Antwort oder Datei: 0 bis 4, sonst None (= wie beim Talk)."""
    if isinstance(wert, bool) or not isinstance(wert, int):
        return None
    return wert if 0 <= wert <= TALK_MAX_VORTRAG else None


def _slot_max(slot: dict, vortrag: bool) -> int:
    """Hoechstzahl Flammen am Termin - wie der Server (SLOT_MAX_FLAMMEN_SQL): bei einem Format,
    das nicht zaehlt, die eingestellte, sonst die des Talks."""
    if slot.get("zaehlt") is False:
        m = _format_max(slot.get("flammenVortrag" if vortrag else "flammenZuhoeren"))
        if m is not None:
            return m
    return TALK_MAX_VORTRAG if vortrag else TALK_MAX_ZUHOEREN


def _talk_datum(wert) -> Optional[date]:
    """Datum eines Talks aus der Server-Antwort.

    Der Server schickt DATE-Spalten als Zeitstempel der lokalen Mitternacht in
    UTC ("2026-09-24T22:00:00.000Z" fuer den 25.09.). Das blosse Abschneiden
    ergaebe den Vortag; +12 Stunden landen fuer jede Zeitzone zwischen -12 und
    +12 Stunden sicher auf dem richtigen Tag.
    """
    if isinstance(wert, str) and "T" in wert:
        try:
            zeit = datetime.fromisoformat(wert.replace("Z", "+00:00"))
        except ValueError:
            return _to_date(wert[:10])
        return (zeit + timedelta(hours=12)).date()
    return _to_date(wert)


def _flammen(wert, hoechstens: int) -> int:
    try:
        n = int(wert or 0)
    except (TypeError, ValueError):
        n = 0
    return max(0, min(hoechstens, n))


def talk_ergebnis(status: str, flammen, hoechstens: int = TALK_MAX_VORTRAG):
    """(status, flammen) einer Talk-Bewertung - dieselbe Regel wie der Server
    (talkErgebnis, 2026-10-14): Flammen heissen "✓ ok" (hat stattgefunden);
    "noch nicht bewertet" und "✗ nicht ok" tragen keine Flammen. Vorher blieb
    "noch nicht bewertet" mit Flammen stehen - und wurde nie hochgeladen."""
    n = _flammen(flammen, hoechstens)
    if n > 0 and status == "ausstehend":
        status = "erledigt"
    if status != "erledigt":
        n = 0
    return status, n


@dataclass
class MatheTalk:
    rolle: str = "zugehoert"           # siehe TALK_ROLLEN
    # Kennung online: bei "gehalten" die Buchung (talking_sessions.id), sonst die
    # Einladung (talking_invitations.id) -- daran haengt jeweils die Bewertung.
    online_id: Optional[int] = None
    session_id: Optional[int] = None
    datum: Optional[date] = None
    uhrzeit: str = ""
    halbjahr: str = ""
    thema: str = ""
    # Anderes Format statt "Talk" (2026-12-03): seine Bezeichnung (leer = Talk) und ob es
    # fuer die Talk-Uebersicht des Fachs zaehlt. Beides kommt bei jedem Abruf vom Server.
    format: str = ""
    zaehlt: bool = True
    # Hoechstzahl Flammen des Formats (2026-12-04), nur wenn es nicht zaehlt; None = wie beim Talk.
    # Kommt wie format/zaehlt bei jedem Abruf vom Server.
    max_vortrag: Optional[int] = None
    max_zuhoeren: Optional[int] = None
    # Wer sonst vortraegt ("gehalten"/"mitvortrag") bzw. bei wem man
    # zugehoert hat ("zugehoert").
    mit: str = ""
    status: str = "ausstehend"
    flammen: int = 0
    emoji: str = ""
    bemerkung: str = ""                # nur hier, geht nie zum Server
    online: Optional[dict] = None      # {"status","flammen","emoji","thema"}
    # Beim letzten Abruf online nicht mehr gefunden (Termin geloescht, Person
    # ausgeladen). Wird gemeldet, nie von selbst geloescht.
    online_fehlt: bool = False

    @property
    def max_flammen(self) -> int:
        # Zuhoeren bis 2 Flammen, Vortrag und Mit-Vortrag bis 4 (wie der Server) - bei einem
        # Format, das nicht zaehlt, bis zu den dort eingestellten (2026-12-04).
        zuhoeren = self.rolle == "zugehoert"
        if self.format and not self.zaehlt:
            m = self.max_zuhoeren if zuhoeren else self.max_vortrag
            if m is not None:
                return m
        return TALK_MAX_ZUHOEREN if zuhoeren else TALK_MAX_VORTRAG

    @property
    def schluessel(self):
        return ("s" if self.rolle == "gehalten" else "i", self.online_id)

    def bewertung(self) -> dict:
        return {"status": self.status, "flammen": int(self.flammen or 0),
                "emoji": self.emoji or ""}


def talk_als_dict(t: MatheTalk) -> dict:
    return _ohne_leere({
        "rolle": t.rolle, "online_id": t.online_id, "session_id": t.session_id,
        "datum": _iso(t.datum), "uhrzeit": t.uhrzeit, "halbjahr": t.halbjahr,
        "thema": t.thema, "mit": t.mit, "status": t.status,
        "flammen": t.flammen or None, "emoji": t.emoji, "bemerkung": t.bemerkung,
        "online": t.online, "online_fehlt": t.online_fehlt or None,
        # Ein gewoehnlicher Talk schreibt beides nicht - die Datei bleibt wie bisher.
        "format": t.format, "zaehlt": None if t.zaehlt else False,
        "max_vortrag": t.max_vortrag, "max_zuhoeren": t.max_zuhoeren,   # 0 bleibt stehen
    })


def talk_aus_dict(d: dict) -> MatheTalk:
    rolle = d.get("rolle") if d.get("rolle") in TALK_ROLLEN else "zugehoert"
    status = d.get("status") if d.get("status") in TALK_STATUS_WERTE else "ausstehend"
    t = MatheTalk(rolle=rolle, online_id=d.get("online_id"), session_id=d.get("session_id"),
                  datum=_to_date(d.get("datum")), uhrzeit=d.get("uhrzeit") or "",
                  halbjahr=d.get("halbjahr") or "", thema=d.get("thema") or "",
                  mit=d.get("mit") or "", status=status,
                  format=(d.get("format") or "").strip() if isinstance(d.get("format"), str) else "",
                  zaehlt=d.get("zaehlt") is not False,
                  max_vortrag=_format_max(d.get("max_vortrag")),
                  max_zuhoeren=_format_max(d.get("max_zuhoeren")),
                  emoji=d.get("emoji") if d.get("emoji") in TALK_EMOJIS else "",
                  bemerkung=d.get("bemerkung") or "",
                  online=d.get("online") if isinstance(d.get("online"), dict) else None,
                  online_fehlt=bool(d.get("online_fehlt")))
    t.flammen = _flammen(d.get("flammen"), t.max_flammen)
    return t


def _dabei(eintrag: dict) -> bool:
    """Zaehlt eine Einladung? Zugesagt, oder schon bewertet (wie der Server)."""
    return (eintrag.get("status") == "angenommen"
            or (eintrag.get("attendedStatus") or "ausstehend") != "ausstehend")


def lt_mathe_talks(slots: list) -> dict:
    """Server-Antwort (/api/admin/talking-slots, Mathe-Talks) -> je Benutzername
    die Liste seiner Talks (dicts in MatheTalk-Form, dazu "online").

    Ein anderes Format statt "Talk" (2026-12-03) kommt mit seiner Bezeichnung und dem
    Merkmal `zaehlt` - auch wenn es nicht zaehlt (Nutzerwunsch: in der HJ-Zusammenfassung
    trotzdem aufnehmen). Aeltere Server schicken beides nicht: dann ein Talk, der zaehlt."""
    je_person = {}

    def dazu(name, **werte):
        name = (name or "").strip().lower()
        if not name:
            return
        werte["online"] = {"status": werte["status"], "flammen": werte["flammen"],
                           "emoji": werte["emoji"], "thema": werte["thema"]}
        je_person.setdefault(name, []).append(werte)

    for slot in slots or []:
        if not slot.get("session_id"):
            continue                       # freier Termin, noch niemand gebucht
        if (slot.get("typ") or "talk") != "talk":
            continue
        datum = _talk_datum(slot.get("datum"))
        gemeinsam = dict(session_id=slot["session_id"], datum=datum,
                         uhrzeit=slot.get("uhrzeit") or "",
                         halbjahr=(slot.get("halbjahr") or "").strip()
                         or (halbjahr_fuer_datum(datum) if datum else ""),
                         thema=slot.get("thema") or "",
                         format=(slot.get("bezeichnung") or "").strip(),
                         zaehlt=slot.get("zaehlt") is not False,
                         max_vortrag=_format_max(slot.get("flammenVortrag")) if slot.get("zaehlt") is False else None,
                         max_zuhoeren=_format_max(slot.get("flammenZuhoeren")) if slot.get("zaehlt") is False else None)
        vortrag = slot.get("presenter_username") or ""
        mit_vortrag = [c for c in slot.get("coPresenters") or [] if _dabei(c)]
        mit_namen = [c.get("username") or "" for c in mit_vortrag]

        dazu(vortrag, rolle="gehalten", online_id=slot["session_id"],
             mit=" & ".join(mit_namen),
             status=slot.get("presentedStatus") or "ausstehend",
             flammen=_flammen(slot.get("pokale"), _slot_max(slot, True)),
             emoji=slot.get("qualityEmoji") or "", **gemeinsam)
        for c in mit_vortrag:
            andere = [vortrag] + [n for n in mit_namen if n != c.get("username")]
            dazu(c.get("username"), rolle="mitvortrag", online_id=c.get("id"),
                 mit=" & ".join(n for n in andere if n),
                 status=c.get("attendedStatus") or "ausstehend",
                 flammen=_flammen(c.get("pokale"), _slot_max(slot, True)),
                 emoji=c.get("qualityEmoji") or "", **gemeinsam)
        alle_vortragenden = " & ".join(n for n in [vortrag] + mit_namen if n)
        for i in slot.get("invitees") or []:
            if not _dabei(i):
                continue
            dazu(i.get("username"), rolle="zugehoert", online_id=i.get("id"),
                 mit=alle_vortragenden,
                 status=i.get("attendedStatus") or "ausstehend",
                 flammen=_flammen(i.get("pokale"), _slot_max(slot, False)),
                 emoji=i.get("qualityEmoji") or "", **gemeinsam)
    return je_person


def talk_titel(t) -> str:
    """Wie ein Talk in Listen heisst: sein Thema - bei einem anderen Format (2026-12-03) mit
    dessen Bezeichnung davor ("Checkout: Thema")."""
    thema = (t.thema or "").strip()
    if t.format:
        return f"{t.format}: {thema}" if thema else t.format
    return thema or "Talk"


def talk_zaehlt(t) -> bool:
    """Zaehlt der Termin fuer die Talk-Uebersicht des Fachs? Nein nur bei einem anderen
    Format, das die Lernbegleitung so angelegt hat (2026-12-03)."""
    return t.zaehlt is not False


def _talk_text(student, t) -> str:
    return (f"{student.voller_name}: {_fmt_kurz(t.datum)} „{talk_titel(t)}“ "
            f"({TALK_ROLLEN_TEXT.get(t.rolle, t.rolle)})")


def lt_talks_uebernehmen(student, eintraege: list) -> dict:
    """Traegt den Serverstand in student.talks ein -- Drei-Wege-Abgleich.

    Termin-Angaben (Datum, Uhrzeit, wer dabei ist) kommen immer vom Server. Bei
    Bewertung und Thema entscheidet der letzte gemeinsame Stand (`online`):
    hier unveraendert -> Server uebernehmen; nur hier geaendert -> bleibt und
    wartet aufs Hochladen; beide verschieden geaendert -> bleibt hier, wird
    gemeldet. Was online fehlt, wird markiert, nie geloescht.
    """
    bericht = {"neu": 0, "uebernommen": [], "konflikte": [], "fehlen": []}
    vorhanden = {t.schluessel: t for t in student.talks if t.online_id is not None}
    gesehen = set()

    for e in eintraege or []:
        schluessel = ("s" if e["rolle"] == "gehalten" else "i", e["online_id"])
        gesehen.add(schluessel)
        srv = e["online"]
        t = vorhanden.get(schluessel)
        if t is None:
            t = MatheTalk(
                rolle=e["rolle"], online_id=e["online_id"], session_id=e["session_id"],
                datum=e["datum"], uhrzeit=e["uhrzeit"], halbjahr=e["halbjahr"],
                thema=e["thema"], mit=e["mit"], status=srv["status"],
                format=e.get("format", ""), zaehlt=e.get("zaehlt", True),
                max_vortrag=e.get("max_vortrag"), max_zuhoeren=e.get("max_zuhoeren"),
                flammen=srv["flammen"], emoji=srv["emoji"], online=dict(srv))
            student.talks.append(t)
            vorhanden[schluessel] = t
            bericht["neu"] += 1
            continue
        t.session_id, t.datum, t.uhrzeit = e["session_id"], e["datum"], e["uhrzeit"]
        t.halbjahr, t.mit, t.online_fehlt = e["halbjahr"], e["mit"], False
        t.format, t.zaehlt = e.get("format", ""), e.get("zaehlt", True)
        t.max_vortrag, t.max_zuhoeren = e.get("max_vortrag"), e.get("max_zuhoeren")
        # Dieselbe Einladung kann online die Rolle wechseln (erst Zuhoeren, dann
        # zum Mit-Vortrag eingeladen) -- und mit ihr die Flammen-Obergrenze.
        t.rolle = e["rolle"]
        alt = t.online or {}
        srv_bew = {k: srv[k] for k in TALK_BEWERTUNG}
        alt_bew = {k: alt.get(k) for k in TALK_BEWERTUNG}
        hier_bew = t.bewertung()
        if hier_bew == alt_bew or hier_bew == srv_bew:
            if hier_bew != srv_bew:
                bericht["uebernommen"].append(_talk_text(student, t) + " -- Bewertung")
            t.status, t.flammen, t.emoji = srv["status"], srv["flammen"], srv["emoji"]
            bew_neu = srv_bew
        elif srv_bew == alt_bew:
            bew_neu = alt_bew              # nur hier geaendert: wartet aufs Hochladen
        else:
            bericht["konflikte"].append(_talk_text(student, t)
                                        + " -- hier und online verschieden bewertet, hier bleibt")
            bew_neu = srv_bew              # beim Hochladen sichtbar als "online inzwischen"
        # Das Thema pflegt hier nur der gehaltene Talk; alle anderen folgen dem Server.
        if t.rolle != "gehalten" or t.thema in (alt.get("thema"), srv["thema"]):
            if t.rolle == "gehalten" and t.thema != srv["thema"]:
                bericht["uebernommen"].append(_talk_text(student, t) + " -- Thema")
            t.thema = srv["thema"]
            thema_neu = srv["thema"]
        elif srv["thema"] == alt.get("thema"):
            thema_neu = alt.get("thema")
        else:
            bericht["konflikte"].append(_talk_text(student, t)
                                        + " -- Thema hier und online geaendert, hier bleibt")
            thema_neu = srv["thema"]
        t.online = dict(bew_neu, thema=thema_neu)

    for t in student.talks:
        if t.online_id is not None and t.schluessel not in gesehen and not t.online_fehlt:
            t.online_fehlt = True
            bericht["fehlen"].append(_talk_text(student, t))
    student.talks.sort(key=lambda t: (t.datum or date.min, t.uhrzeit), reverse=True)
    return bericht


def lt_talks_hochladen_liste(student) -> list:
    """Was von dieser Person zum Server geht: [(talk, was, hier, online)].

    `was` ist "bewertung" oder "thema". Nur hier Geaendertes; "noch nicht
    bewertet" und ein leeres Thema gehen nie hoch (leer loescht online nichts).
    """
    return _talk_auftraege(student.talks)


def _talk_auftraege(talks) -> list:
    auftraege = []
    for t in talks:
        if t.online_id is None or t.online_fehlt:
            continue
        alt = t.online or {}
        alt_bew = {k: alt.get(k) for k in TALK_BEWERTUNG}
        if t.status != "ausstehend" and t.bewertung() != alt_bew:
            auftraege.append((t, "bewertung", t.bewertung(), alt_bew))
        if (t.rolle == "gehalten" and (t.thema or "").strip()
                and t.thema.strip() != (alt.get("thema") or "").strip()):
            auftraege.append((t, "thema", t.thema.strip(), alt.get("thema") or ""))
    return auftraege


def talk_wartet(t: MatheTalk) -> bool:
    """Hier geaendert und noch nicht hochgeladen?"""
    return bool(_talk_auftraege([t]))


def talk_hochgeladen(t: MatheTalk, was: str):
    """Nach erfolgreichem Hochladen: der hiesige Stand ist jetzt der gemeinsame."""
    stand = dict(t.online or {})
    if was == "bewertung":
        stand.update(t.bewertung())
    else:
        stand["thema"] = t.thema.strip()
    t.online = stand


def talks_je_halbjahr(student) -> dict:
    """{halbjahr: [talks]} -- neueste Halbjahre zuerst."""
    gruppen = {}
    for t in student.talks:
        gruppen.setdefault(t.halbjahr or "ohne Halbjahr", []).append(t)
    return dict(sorted(gruppen.items(), key=lambda kv: kv[0], reverse=True))


def talks_zusammenfassung(talks: list) -> str:
    """Summenzeile einer Talk-Liste. Gezaehlt werden nur Talks, die fuer das Fach zaehlen;
    andere Formate, die nicht zaehlen (2026-12-03), stehen dahinter."""
    zaehlen = [t for t in talks if talk_zaehlt(t)]
    text = _talk_zahlen(zaehlen)
    weitere = len(talks) - len(zaehlen)
    if weitere:
        text += f" · dazu {weitere}x anderes Format (zählt nicht)"
    return text


def _talk_zahlen(talks: list) -> str:
    geh = sum(1 for t in talks if t.rolle in ("gehalten", "mitvortrag"))
    zu = sum(1 for t in talks if t.rolle == "zugehoert")
    flammen = sum(t.flammen or 0 for t in talks if t.status == "erledigt")
    offen = sum(1 for t in talks if t.status == "ausstehend")
    teile = [f"{geh}x gehalten", f"{zu}x zugehört"]
    if flammen:
        teile.append(f"{flammen} 🔥")
    if offen:
        teile.append(f"{offen} unbewertet")
    return " · ".join(teile)


# Ein anstehender eigener Talk ist auch eine Frist (Nutzerwunsch 2026-11-30): Vortrag und
# Mit-Vortrag. Zuhoeren ist ein Termin, aber nichts, worauf man hinarbeitet.
TALK_ROLLEN_FRIST = ("gehalten", "mitvortrag")


def naechster_talk(student, heute: Optional[date] = None):
    """Der naechste eigene Talk (Vortrag oder Mit-Vortrag) ab heute, noch nicht bewertet -
    oder None. Ausgefallene und online geloeschte (online_fehlt) zaehlen nicht.

    Ein anderes Format (z.B. Checkout) ist ebenso eine Frist - auch wenn es nicht als Talk
    zaehlt: man bereitet den Vortrag genauso vor (Nutzerwunsch 2026-12-03)."""
    heute = heute or date.today()
    offen = [t for t in getattr(student, "talks", None) or []
             if t.rolle in TALK_ROLLEN_FRIST and t.datum and t.datum >= heute
             and t.status == "ausstehend" and not t.online_fehlt]
    return min(offen, key=lambda t: (t.datum, t.uhrzeit or ""), default=None)
