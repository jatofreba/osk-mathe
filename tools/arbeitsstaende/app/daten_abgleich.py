"""Abgleich mit der Lerntheken-App: Lerntheken-Zeilen, LZK-Ergebnisse, freie LZK (abgleichen, senden, übernehmen), Fachbüro-Besuche."""

import json
from datetime import date
from typing import List, Optional

from daten_basis import (
    _fmt_kurz,
    _iso,
    _ist_app_zeile,
    _lzk_online_titel,
    _titel_norm,
    _to_date,
    FREIE_LZK_FACH,
    halbjahr_fuer_datum,
    LT_MARKER,
    LT_TALK_NAME,
    LZK_ERGEBNIS_TEXT,
    lzk_ergebnis_von_server,
    lzk_ergebnis_zum_server,
    LZK_NUMMERN,
    LZK_TYP_JE_NUMMER,
)
from daten_modell import (
    _app_stand_sauber,
    _geloescht_unveraendert,
    Baustein,
    lzk_links,
    lzk_verlust,
    verknuepfte_lzk_ids,
)
from daten_lzk import (
    _platz_zustand,
    lzk_abschluss_status,
    lzk_import_status,
    lzk_online_alle,
)


def _erledigte_stationen(progress: dict, key: str) -> int:
    """Anzahl erledigter Stationen aus dem Fortschritt einer Lerntheke.

    Der Wert ist ein JSON-Array mit den IDs der erledigten Stationen; Abgabe-
    und Zwischenspeicher-Schluessel gehoeren nicht dazu.
    """
    roh = (progress or {}).get(key)
    if not roh:
        return 0
    if isinstance(roh, str):
        try:
            roh = json.loads(roh)
        except ValueError:
            return 0
    return len(roh) if isinstance(roh, list) else 0


def lt_lerntheke_zeilen(progress: dict, lzk_liste, lerntheken, aktuelles_hj: str, ausser_ids=()):
    """Eine Zeile je Lerntheke, an der tatsaechlich gearbeitet wurde.

    Grundlage ist der GESAMTSTAND (erledigte Stationen aus dem Fortschritt) plus
    die LZK-Eintraege -- nicht das Stations-Ereignislog, das erst seit seiner
    Einfuehrung Daten hat.

    Halbjahr-Zuordnung: das Halbjahr der (frueheren) LZK, sonst das laufende --
    fuer den reinen Stationsfortschritt gibt es kein Datum.
    """
    lzk_je_lerntheke = {}
    for l in lzk_liste or []:
        if l.get("id") in ausser_ids:
            continue      # einem von Hand gepflegten Baustein zugeordnet
        lzk_je_lerntheke.setdefault(l.get("lerntheke"), []).append(l)

    zeilen = []
    for lt in lerntheken:
        key = lt.get("key")
        if not key:
            continue
        erledigt = _erledigte_stationen(progress, key)
        lzks = lzk_je_lerntheke.get(key, [])
        if not erledigt and not lzks:
            continue                      # nie angefasst -> keine Zeile

        basis = next((l for l in lzks if l.get("typ") == "Basis"), None)
        aufbau = next((l for l in lzks if l.get("typ") == "Aufbau"), None)

        teile = []
        if erledigt:
            gesamt = lt.get("total") or 0
            teile.append(f"{erledigt} von {gesamt} Stationen erledigt" if gesamt
                         else f"{erledigt} Stationen erledigt")
        for l in (basis, aufbau):
            if not l:
                continue
            stand = {"bestanden": "bestanden",
                     "nicht_bestanden": "nicht bestanden"}.get(l.get("status"), "geplant")
            # Wunschtermine von Schueler:innen sind noch keine Termine.
            if l.get("anfrage") == "offen":
                stand = "angefragt"
            elif l.get("anfrage") == "abgelehnt":
                stand = "Anfrage abgelehnt"
            pk = l.get("pokale") or 0
            teile.append(f"{l.get('typ')}-LZK {stand}"
                         + (f", {pk} Flammen" if pk else "")
                         + (f" ({_fmt_kurz(l.get('datum'))})" if l.get("datum") else ""))

        if aufbau and aufbau.get("status") == "bestanden":
            status = "Abgeschlossen"
        elif any(l.get("status") == "nicht_bestanden" for l in lzks):
            status = "Nicht bestanden"
        else:
            status = "In Bearbeitung"

        # Halbjahr aus dem juengsten FESTEN LZK-Datum, sonst das laufende Halbjahr.
        daten = [_to_date(l.get("datum")) for l in lzks if l.get("datum") and not l.get("anfrage")]
        halbjahr = halbjahr_fuer_datum(max(d for d in daten if d)) if any(daten) else aktuelles_hj

        zeilen.append({
            "name": lt.get("title") or key,
            "halbjahr": halbjahr,
            # Nur bestaetigte Termine kommen in die Datumsspalten; ein Wunschtermin
            # laesst ein vorhandenes Datum hier unangetastet.
            "lzk_datum_1": _to_date(basis.get("datum")) if basis and not basis.get("anfrage") else None,
            "lzk_datum_2": _to_date(aufbau.get("datum")) if aufbau and not aufbau.get("anfrage") else None,
            "status": status,
            "bemerkung": " · ".join(teile),
        })
    zeilen.sort(key=lambda z: (z["halbjahr"], z["name"]))
    return zeilen


def lt_lzk_ergebnis_unterschiede(student, konto: dict, titel_je_key: dict):
    """Ergebnisse (bestanden/Flammen) einer Person: hier gegen den Server.

    Wie bei den Terminen zaehlen nur App-Zeilen, deren Name zu einer Lerntheke
    gehoert. Rueckgabe: je abweichender LZK ein dict mit 'hier' und 'online'
    (Werte aus LZK_ERGEBNIS_WERTE) und allem, was zum Uebertragen noetig ist -
    auch das Datum auf dem Server, damit es beim Schreiben unveraendert bleibt.
    """
    key_je_titel = {(t or "").strip().lower(): k for k, t in (titel_je_key or {}).items()}
    server = {}
    for eintrag in konto.get("lzk") or []:
        server[(eintrag.get("lerntheke"), eintrag.get("typ"))] = eintrag

    unterschiede = []
    zugeordnet = verknuepfte_lzk_ids([student])
    for b in student.bausteine:
        if not _ist_app_zeile(b):
            continue
        key = key_je_titel.get((b.name or "").strip().lower())
        if not key:
            continue
        for nummer, typ in LZK_TYP_JE_NUMMER.items():
            hier = getattr(b, f"lzk_ergebnis_{nummer}") or ""
            eintrag = server.get((key, typ))
            if (eintrag or {}).get("id") in zugeordnet:
                continue      # gehoert einem von Hand gepflegten Baustein

            if (eintrag or {}).get("anfrage"):
                continue      # eine Anfrage ist noch kein Termin, also auch nicht zu bewerten
            online = lzk_ergebnis_von_server(eintrag)
            if hier == online:
                continue
            unterschiede.append({
                "person": student.voller_name,
                "alias": student.alias.strip().lower(),
                "user_id": konto.get("id"),
                "lerntheke": key,
                "titel": b.name,
                "typ": typ,
                "nummer": nummer,
                "hier": hier,
                "online": online,
                "datum_server": (eintrag or {}).get("datum"),
                "baustein": b,
                "id": (eintrag or {}).get("id"),
            })
    return unterschiede


def lt_freie_lzk(konto: dict) -> list:
    """Die freien Mathe-LZK eines Kontos: ohne Lerntheke, fester Termin (keine
    offene oder abgelehnte Anfrage), mit Datum. Eintraege ohne ID stammen von einem
    aelteren Server und lassen sich nicht gezielt aendern - sie bleiben aussen vor."""
    return [e for e in (konto.get("lzk") or [])
            if not e.get("lerntheke") and e.get("id")
            and (e.get("fach") or FREIE_LZK_FACH) == FREIE_LZK_FACH
            and not e.get("anfrage") and e.get("datum")]


def _lzk_seite(link, hier, online):
    """Was seit dem letzten Abgleich geaendert wurde: "hier", "online", "beide" oder
    None. `hier` und `online` sind je (datum, ergebnis)."""
    if not link:
        return None
    basis = (_to_date(link.get("datum")), link.get("ergebnis") or "")
    h, o = hier != basis, online != basis
    return "beide" if h and o else "hier" if h else "online" if o else None


def _freie_lzk_paar(student, e, b, nummer, thema, teil, verknuepft=False) -> dict:
    datum = _to_date(e.get("datum"))
    hier_datum = getattr(b, f"lzk_datum_{nummer}")
    hier_erg = getattr(b, f"lzk_ergebnis_{nummer}") or ""
    online_erg = lzk_ergebnis_von_server(e)
    link = getattr(b, f"lzk_online_{nummer}", None) if verknuepft else None
    return {
        "person": student.voller_name, "alias": student.alias.strip().lower(), "eintrag": e, "id": e.get("id"),
        "baustein": b, "nummer": nummer, "thema": thema, "teil": teil,
        "hier_datum": hier_datum, "online_datum": datum,
        "hier_erg": hier_erg, "online_erg": online_erg,
        "gleich": hier_datum == datum and hier_erg == online_erg,
        "link": link,
        "seite": _lzk_seite(link, (_to_date(hier_datum), hier_erg), (datum, online_erg)),
    }


def lt_freie_lzk_abgleich(student, konto: dict, titel_je_key=None):
    """Ordnet die freien Mathe-LZK einer Person ihren Bausteinen zu.

    Zuerst gilt die Verknuepfung, die sich ein LZK-Platz gemerkt hat (lzk_online_N --
    entsteht, wenn das Tool die LZK anlegt oder abgleicht): die ID entscheidet, auch
    wenn online das Thema oder hier der Name geaendert wurde. Sonst der Titel: Thema
    der LZK == Baustein-Name (Gross/klein und Leerzeichen egal); eine "Aufbau"-LZK
    kommt in LZK-Platz 2, alle anderen in Platz 1. Ziel sind nur VON HAND gepflegte
    Bausteine: die App-Zeilen gehoeren den Lerntheken-LZK, sonst stritten sich zwei
    LZK um denselben Platz.

    Rueckgabe (paare, offen): je zugeordneter LZK ein dict mit Baustein, Platz,
    Datum/Ergebnis hier und online, 'gleich', 'link' (die gemerkte Verknuepfung,
    wenn sie zu genau dieser LZK gehoert) und 'seite' (was seit dem letzten
    Abgleich geaendert wurde); `offen` beschreibt jede LZK, die sich nicht eindeutig
    zuordnen liess. Hier wird nichts veraendert.
    """
    person = student.voller_name
    paare, offen = [], []
    # Dazu die Lerntheken-LZK, die per Auswahl an einem eigenen Baustein haengen
    # (lzk_zuordnen) - fuer sie gilt derselbe Abgleich ueber die Verknuepfung.
    zugeordnet = verknuepfte_lzk_ids([student])
    eintraege = lt_freie_lzk(konto) + [e for e in lzk_online_alle(konto)
                                       if e.get("lerntheke") and e.get("id") in zugeordnet]
    # LZK eines hier entfernten Bausteins gehoeren keinem Platz mehr - auch der Titel ordnet
    # sie nicht neu zu, solange das Synchronisieren anbietet, sie online zu loeschen.
    weg = {g.get("id") for g in getattr(student, "lzk_geloescht", None) or []}
    eintraege = [e for e in eintraege if e.get("id") not in weg]
    online_ids = {e.get("id") for e in eintraege}

    # Verknuepfte Plaetze: welche ID gehoert zu welchem Platz?
    verknuepft, belegt = {}, set()
    for b in student.bausteine:
        if _ist_app_zeile(b):
            continue
        for nummer in LZK_NUMMERN:
            link = getattr(b, f"lzk_online_{nummer}", None)
            if link and link.get("id") in online_ids:
                verknuepft.setdefault(link["id"], []).append((b, nummer))
                belegt.add((id(b), nummer))

    je_platz = {}
    for e in eintraege:
        datum = _to_date(e.get("datum"))
        typ = e.get("typ") or "LZK"
        wann = _fmt_kurz(datum)
        thema = (e.get("thema") or "").strip() if not e.get("lerntheke") else _lzk_online_titel(e, titel_je_key)
        teil = f"{typ}-LZK" if typ in ("Basis", "Aufbau") else "LZK"
        plaetze = verknuepft.get(e.get("id"))
        if plaetze:
            if len(plaetze) > 1:
                # Dieselbe ID an zwei Plaetzen (etwa ein kopierter Baustein): nicht raten.
                offen.append(f"{person}: „{thema or 'ohne Titel'}“ ({teil}, {wann}) – "
                             f"mit mehreren Bausteinen verknüpft")
                continue
            b, nummer = plaetze[0]
            paare.append(_freie_lzk_paar(student, e, b, nummer, thema, teil, verknuepft=True))
            continue
        if not thema:
            offen.append(f"{person}: {teil} am {wann} ohne Titel – online ein Thema eintragen")
            continue
        nummer = 2 if typ == "Aufbau" else 1
        hj = halbjahr_fuer_datum(datum) if datum else ""
        namensgleich = [b for b in student.bausteine
                        if not _ist_app_zeile(b) and _titel_norm(b.name) == _titel_norm(thema)]
        # Nur Bausteine, in die diese LZK passt: richtiges Halbjahr (oder keins), und
        # der Platz traegt keine andere, schon abgeschlossene LZK. Sonst lief eine neue
        # LZK in einen alten Baustein und ueberschrieb dessen Termin (die Note blieb).
        kandidaten = [b for b in namensgleich
                      if (id(b), nummer) in belegt or _platz_zustand(b, nummer, datum, hj)[0]]
        if len(kandidaten) > 1:
            # Gleicher Name in mehreren Halbjahren: das Halbjahr der LZK entscheidet,
            # sonst eine Zeile ohne Halbjahr. Bleibt es mehrdeutig, wird nichts geraten.
            passend = [b for b in kandidaten if b.halbjahr == hj] or [b for b in kandidaten if not b.halbjahr]
            kandidaten = passend if len(passend) == 1 else kandidaten
        if not kandidaten:
            app = any(_ist_app_zeile(b) and _titel_norm(b.name) == _titel_norm(thema)
                      for b in student.bausteine)
            offen.append(f"{person}: „{thema}“ ({teil}, {wann}) – "
                         + ("der gleichnamige Baustein ist belegt oder gehört zu einem anderen Halbjahr"
                            if namensgleich else
                            "so heißt nur die Lerntheken-Zeile" if app else "kein Baustein mit diesem Namen")
                         + " – beim Synchronisieren einen Baustein wählen")
            continue
        if len(kandidaten) > 1:
            offen.append(f"{person}: „{thema}“ ({teil}, {wann}) – mehrere Bausteine mit diesem Namen")
            continue
        b = kandidaten[0]
        schluessel = (id(b), nummer)
        if schluessel in belegt:
            offen.append(f"{person}: „{thema}“ ({teil}, {wann}) – LZK {nummer} dieses Bausteins "
                         f"gehört schon zu einer anderen LZK")
            continue
        # Zwei LZK fuer denselben Platz (z.B. nachgeschrieben): die juengste gilt.
        vorher = je_platz.get(schluessel)
        if vorher is not None:
            alt, neu = sorted((vorher, e), key=lambda x: _to_date(x.get("datum")) or date.min)
            offen.append(f"{person}: „{thema}“ ({teil}, {_fmt_kurz(_to_date(alt.get('datum')))}) – "
                         f"für diesen Platz gibt es eine neuere LZK")
            if neu is vorher:
                continue
            paare[:] = [x for x in paare if x["eintrag"] is not vorher]
        je_platz[schluessel] = e
        paare.append(_freie_lzk_paar(student, e, b, nummer, thema, teil))
    return paare, offen


def lt_freie_lzk_senden(student, konto: dict, heute: Optional[date] = None, titel_je_key=None):
    """LZK-Termine aus VON HAND gepflegten Bausteinen, die online fehlen oder hier
    geaendert wurden -- als freie Mathe-LZK: Thema = Baustein-Name, LZK 1 = Basis,
    LZK 2 = Aufbau, LZK 3 und 4 ohne Typ ("LZK"; zugeordnet bleiben sie ueber die
    Verknuepfung, die das Anlegen setzt).

    Nur die Richtung Liste -> Server, und nur, was HIER geaendert wurde: jeder Platz
    merkt sich den zuletzt abgeglichenen Stand (lzk_online_N). Hat sich seither nur
    online etwas getan (verschoben, bewertet), bleibt es online unangetastet und
    wird gemeldet -- hereingeholt wird es beim Abruf (lt_freie_lzk_uebernehmen);
    haben sich beide Seiten verschieden geaendert, entscheidet der Mensch
    ("Freie Mathe-LZK zuordnen…"). Online geloescht wird nie etwas, und ein leeres
    Feld hier ueberschreibt nichts - mit einer Ausnahme: ein HIER zurueckgenommenes
    Ergebnis (etwa fuers Nachschreiben) stellt die LZK online wieder auf "ausstehend"
    (Nutzerwunsch 2026-11-04). Das ist sicher, weil die Verknuepfung zeigt, dass
    online noch der gemeinsame Stand steht.

    Neu angelegt wird, was ansteht (ab heute) oder hier schon ein Ergebnis hat --
    vergangene Termine ohne Ergebnis nicht, sonst stuenden online auf einen Schlag
    lauter alte LZK "zu bewerten" da. Ebenso wenig, wenn online zu diesem Baustein
    eine Anfrage offen ist oder am selben Tag schon eine Mathe-LZK steht (etwa die
    Lerntheken-LZK): dieselbe LZK stuende sonst zweimal im Kalender.

    Rueckgabe (auftraege, uebersprungen, vergangen):
      auftraege -- dicts mit "art": "anlegen" | "aendern" | "verknuepfen" (nur hier:
        die gemerkte Verknuepfung setzen, nachziehen oder loesen) und "link" (so
        soll sie nach Erfolg lauten)
      uebersprungen -- {"person", "titel", "typ", "grund"} wie bei lt_lzk_aenderungen
      vergangen -- vergangene Termine DIESES Halbjahres ohne Ergebnis, die online
        fehlen und deshalb nicht angelegt werden
    """
    heute = heute or date.today()
    hj_heute = halbjahr_fuer_datum(heute)
    person, alias, user_id = student.voller_name, student.alias.strip().lower(), konto.get("id")
    paare, _offen = lt_freie_lzk_abgleich(student, konto)
    je_platz = {(id(p["baustein"]), p["nummer"]): p for p in paare}
    mathe = [e for e in (konto.get("lzk") or [])
             if (e.get("fach") or FREIE_LZK_FACH) == FREIE_LZK_FACH and e.get("anfrage") != "abgelehnt"]
    # LZK, die schon zu einem Platz dieser Person gehoeren, sind keine Dubletten.
    eigene = {p["id"] for p in paare}
    for b in student.bausteine:
        if not _ist_app_zeile(b):
            eigene |= {l["id"] for l in lzk_links(b) if l}
    txt = lambda w: LZK_ERGEBNIS_TEXT.get(w, w) if w else "nicht bewertet"
    zuordnen = "über „Einzelne Schritte → Freie Mathe-LZK zuordnen…“"
    abruf = "„⟳ Synchronisieren“ („Ergebnisse abrufen…“) übernimmt das"
    auftraege, uebersprungen, vergangen = [], [], 0
    online_je_id = {e.get("id"): e for e in konto.get("lzk") or [] if e.get("id")}
    link_zahl = {}
    for bb in student.bausteine:
        if not _ist_app_zeile(bb):
            for l in lzk_links(bb):
                if l and l.get("id"):
                    link_zahl[l["id"]] = link_zahl.get(l["id"], 0) + 1

    for b in student.bausteine:
        if _ist_app_zeile(b) or not (b.name or "").strip():
            continue
        for nummer in LZK_NUMMERN:
            typ = LZK_TYP_JE_NUMMER.get(nummer, "LZK")
            lok_d = _to_date(getattr(b, f"lzk_datum_{nummer}"))
            lok_e = getattr(b, f"lzk_ergebnis_{nummer}") or ""
            link = getattr(b, f"lzk_online_{nummer}", None)
            kopf = {"person": person, "alias": alias, "user_id": user_id, "baustein": b,
                    "nummer": nummer, "titel": b.name.strip(), "typ": typ}

            def melde(grund, **mehr):
                # `mehr`: beim Loeschen ("loeschen": "hier"/"online") alles, was das
                # Synchronisieren fuer seinen Posten braucht (Nutzerwunsch 2026-12-09).
                uebersprungen.append({"person": person, "titel": b.name, "typ": typ, "grund": grund, **mehr})

            p = je_platz.get((id(b), nummer))
            if p is not None:
                e, on_d, on_e = p["eintrag"], p["online_datum"], p["online_erg"]
                if p["link"] is None:
                    # Ueber den Titel gefunden, noch nicht verknuepft.
                    if lok_d is None:
                        continue      # hier kein Termin -- uebernehmen geht ueber "zuordnen"
                    if lok_d != on_d:
                        melde(f"online am {_fmt_kurz(on_d)}, hier {_fmt_kurz(lok_d)} – {zuordnen} klären")
                        continue
                    # Derselbe Tag: dieselbe LZK. "Nicht bewertet" ist der gemeinsame Ausgangsstand.
                    link = {"id": e.get("id"), "datum": _iso(lok_d), "ergebnis": ""}
                basis_d, basis_e = _to_date(link.get("datum")), link.get("ergebnis") or ""
                danach, felder = dict(link), {}
                # Datum
                if lok_d != basis_d and on_d == basis_d:
                    if lok_d is None:
                        if on_e == basis_e:
                            # Hier geloescht, online unveraendert: online loeschen bietet das
                            # Synchronisieren an. Ein hier mit zurueckgenommenes Ergebnis geht
                            # vorher NICHT als "ausstehend" hinaus (die Flammen blieben sonst weg,
                            # auch wenn das Loeschen dann nicht angehakt wird).
                            melde("hier gelöscht – online löschen über „⟳ Synchronisieren“",
                                  loeschen="online", baustein=b, nummer=nummer, id=e.get("id"),
                                  user_id=user_id, datum=on_d, online_erg=on_e, student=student)
                        else:
                            melde(f"hier kein Termin mehr, online inzwischen bewertet ({txt(on_e)}) – "
                                  f"in OSKlar klären")
                        continue
                    else:
                        felder["datum"] = lok_d
                        danach["datum"] = _iso(lok_d)
                elif lok_d == basis_d and on_d != basis_d:
                    melde(f"online auf {_fmt_kurz(on_d)} verschoben – {abruf}")
                elif lok_d != basis_d:
                    if lok_d == on_d:
                        danach["datum"] = _iso(lok_d)
                    else:
                        melde(f"hier {_fmt_kurz(lok_d) or 'kein Termin'}, online {_fmt_kurz(on_d)} – "
                              f"beide geändert, {zuordnen} klären")
                # Ergebnis
                if lok_e != basis_e and on_e == basis_e:
                    # Hier zurueckgenommen -> online wieder "ausstehend" (siehe oben).
                    felder["status"], felder["pokale"] = lzk_ergebnis_zum_server(lok_e) or ("ausstehend", 0)
                    danach["ergebnis"] = lok_e
                elif lok_e == basis_e and on_e != basis_e:
                    melde(f"online bewertet ({txt(on_e)}) – {abruf}" if on_e else
                          f"online nicht mehr bewertet – hier bleibt {txt(lok_e)}")
                elif lok_e != basis_e:
                    if lok_e == on_e:
                        danach["ergebnis"] = lok_e
                    else:
                        melde(f"Ergebnis hier {txt(lok_e)}, online {txt(on_e)} – beide geändert, {zuordnen} klären")
                if felder:
                    auftraege.append({**kopf, "art": "aendern", "id": e.get("id"), "felder": felder,
                                      "alt": on_d, "neu": felder.get("datum", on_d),
                                      "alt_erg": on_e, "neu_erg": danach["ergebnis"], "link": danach})
                elif danach != getattr(b, f"lzk_online_{nummer}", None):
                    auftraege.append({**kopf, "art": "verknuepfen", "link": danach})
                continue

            # Online (noch) keine LZK fuer diesen Platz.
            if link:
                if lok_d is None:
                    # Online weg und hier kein Termin: die Verknuepfung hat ausgedient.
                    auftraege.append({**kopf, "art": "verknuepfen", "link": None})
                    continue
                if lok_d == _to_date(link.get("datum")):
                    if link.get("id") in online_je_id:
                        # Online noch da, aber keinem Platz zuzuordnen - mit mehreren Bausteinen
                        # verknuepft (meldet das Synchronisieren eigens) oder kein fester Termin mehr.
                        if link_zahl.get(link.get("id"), 0) < 2:
                            melde(f"online kein fester Termin mehr – hier steht noch {_fmt_kurz(lok_d)}")
                        continue
                    melde("online gelöscht – hier löschen über „⟳ Synchronisieren“",
                          loeschen="hier", baustein=b, nummer=nummer, datum=lok_d,
                          verlust=lzk_verlust(b, nummer), student=student)
                    continue
                # Hier neu terminiert: das ist eine neue LZK.
            if lok_d is None:
                if lok_e:
                    melde("Ergebnis ohne LZK-Datum – ohne Datum lässt sich online nichts anlegen")
                continue
            if lok_d < heute and not lok_e:
                if halbjahr_fuer_datum(lok_d) == hj_heute:
                    vergangen += 1
                continue
            anfrage = next((e for e in mathe if not e.get("lerntheke") and e.get("anfrage") == "offen"
                            and _titel_norm(e.get("thema")) == _titel_norm(b.name)
                            and (2 if e.get("typ") == "Aufbau" else 1) == nummer), None)
            if anfrage:
                melde(f"online angefragt ({_fmt_kurz(anfrage.get('datum')) or 'ohne Datum'}) – "
                      f"erst in OSKlar entscheiden")
                continue
            gleicher_tag = next((e for e in mathe if e.get("id") not in eigene
                                 and _to_date(e.get("datum")) == lok_d), None)
            if gleicher_tag:
                wie = ", angefragt" if gleicher_tag.get("anfrage") else ""
                melde(f"am {_fmt_kurz(lok_d)} steht online schon eine Mathe-LZK "
                      f"(„{_lzk_online_titel(gleicher_tag, titel_je_key)}“{wie}) – nicht doppelt angelegt")
                continue
            auftraege.append({**kopf, "art": "anlegen", "alt": None, "neu": lok_d,
                              "alt_erg": "", "neu_erg": lok_e})

    # LZK hier entfernter Bausteine: online loeschen anbieten, solange sie dort unveraendert
    # stehen (sonst raeumt lzk_geloescht_bereinigen sie beim Synchronisieren weg).
    for g in getattr(student, "lzk_geloescht", None) or []:
        e = online_je_id.get(g.get("id"))
        if not _geloescht_unveraendert(g, e):
            continue
        uebersprungen.append({"person": person, "titel": g.get("titel") or "LZK",
                              "typ": LZK_TYP_JE_NUMMER.get(g.get("nummer"), "LZK"),
                              "grund": "Baustein hier entfernt – online löschen über „⟳ Synchronisieren“",
                              "loeschen": "online", "baustein": None, "nummer": g.get("nummer"),
                              "id": g.get("id"), "user_id": user_id, "datum": _to_date(e.get("datum")),
                              "online_erg": lzk_ergebnis_von_server(e), "geloescht": g, "student": student})
    return auftraege, uebersprungen, vergangen


def lt_freie_lzk_uebernehmen(student, konto: dict, vorgaben=None):
    """Beim Abruf: was an VERKNUEPFTEN freien Mathe-LZK nur online geaendert wurde
    (verschoben, bewertet), kommt in den Baustein -- ohne Rueckfrage.

    Je Feld nur, wenn es HIER seit dem letzten Abgleich unveraendert ist: dann ist
    der Stand online der neuere. Wurde hier ebenfalls geaendert, bleibt beides
    stehen ("Freie Mathe-LZK zuordnen…" entscheidet); nur hier Geaendertes schickt
    das Senden hinaus. Leeres ueberschreibt nichts: nimmt jemand online die
    Bewertung zurueck, bleibt sie hier stehen und wird gemeldet. Nicht verknuepfte
    LZK ordnet der Abruf weiterhin NICHT selbst zu. Kommt ein Ergebnis herein und sind
    damit alle LZK des Bausteins bestanden, wird er "Abgeschlossen" (`vorgaben`: Anzahl
    LZK laut Vorlage).

    Rueckgabe (uebernommen, gemeldet): Zeilen fuer den Bericht.
    """
    txt = lambda w: LZK_ERGEBNIS_TEXT.get(w, w) if w else "nicht bewertet"
    uebernommen, gemeldet = [], []
    paare, _offen = lt_freie_lzk_abgleich(student, konto)
    for p in paare:
        link = p["link"]
        if not link:
            continue
        b, nummer = p["baustein"], p["nummer"]
        basis_d, basis_e = _to_date(link.get("datum")), link.get("ergebnis") or ""
        lok_d, lok_e = _to_date(p["hier_datum"]), p["hier_erg"]
        on_d, on_e = p["online_datum"], p["online_erg"]
        wo = f"{p['person']} · {b.name} (LZK {nummer})"
        danach, teile = dict(link), []
        if on_d != lok_d:
            if lok_d == basis_d and on_d is not None:
                setattr(b, f"lzk_datum_{nummer}", on_d)
                danach["datum"] = _iso(on_d)
                teile.append(f"Datum {_fmt_kurz(lok_d) or '–'} → {_fmt_kurz(on_d)}")
        elif on_d != basis_d:
            danach["datum"] = _iso(on_d)          # beide Seiten gleich geaendert
        if on_e != lok_e:
            if lok_e == basis_e:
                if on_e:
                    setattr(b, f"lzk_ergebnis_{nummer}", on_e)
                    danach["ergebnis"] = on_e
                    teile.append(f"Ergebnis {txt(lok_e)} → {txt(on_e)}")
                else:
                    gemeldet.append(f"{wo}: online nicht mehr bewertet – hier bleibt {txt(lok_e)}")
        elif on_e != basis_e:
            danach["ergebnis"] = on_e
        if danach != link:
            setattr(b, f"lzk_online_{nummer}", danach)
        if teile:
            in_bearbeitung = lzk_import_status(b, on_d or lok_d)
            if getattr(b, f"lzk_ergebnis_{nummer}") != lok_e and lzk_abschluss_status(b, vorgaben):
                teile.append("Status jetzt „Abgeschlossen“")
            elif in_bearbeitung:
                teile.append("Status jetzt „In Bearbeitung“")
            uebernommen.append(f"{wo}: " + ", ".join(teile))
    return uebernommen, gemeldet


def lt_lzk_aenderungen(student, konto: dict, titel_je_key: dict):
    """Vergleicht die LZK-Termine einer Person mit dem Stand auf dem Server.

    Betrachtet werden nur Bausteinzeilen, die aus der Lerntheken-App stammen
    (Marker in der Bemerkung) und deren Name zu einer Lerntheke gehoert. Die
    Termine von Hand gepflegter Zeilen gehen als freie Mathe-LZK hinaus, siehe
    lt_freie_lzk_senden().

    Rueckgabe: (aenderungen, uebersprungen). Jede Aenderung nennt dazu `status` und
    `pokale` des Eintrags, wie er zuletzt gesehen wurde - nur zur Anzeige und fuer den
    gemerkten Serverstand. Gesendet wird seit 2026-12-24 NUR das Datum (der Server
    aendert nur Mitgeschicktes; der gemerkte Stand kann aelter sein als eine Bewertung
    online), siehe LzkSendenMixin._lzk_uebertragen.
    """
    key_je_titel = {(t or "").strip().lower(): k for k, t in (titel_je_key or {}).items()}
    server = {}
    for eintrag in konto.get("lzk") or []:
        server[(eintrag.get("lerntheke"), eintrag.get("typ"))] = eintrag

    aenderungen, uebersprungen = [], []
    zugeordnet = verknuepfte_lzk_ids([student])
    for b in student.bausteine:
        if not _ist_app_zeile(b):
            continue
        key = key_je_titel.get((b.name or "").strip().lower())
        if not key:
            continue
        for nummer, typ in LZK_TYP_JE_NUMMER.items():
            lokal = _to_date(getattr(b, f"lzk_datum_{nummer}"))
            vorhanden = server.get((key, typ))
            if (vorhanden or {}).get("id") in zugeordnet:
                # Diese LZK haengt an einem von Hand gepflegten Baustein - dessen Platz
                # gleicht sie ab. Die App-Zeile schickte sonst einen alten Termin mit.
                continue
            auf_server = _to_date((vorhanden or {}).get("datum"))
            if lokal == auf_server:
                continue
            if (vorhanden or {}).get("anfrage"):
                # Eine Anfrage entscheidet die Lernbegleitung in OSKlar - das Tool
                # ueberschreibt den Wunschtermin nicht (auch nicht automatisch).
                uebersprungen.append({
                    "person": student.voller_name, "titel": b.name, "typ": typ,
                    "grund": f"online angefragt ({_fmt_kurz(auf_server) or 'ohne Datum'}) – erst in OSKlar entscheiden",
                })
                continue
            stand = _to_date((getattr(b, "lzk_app_stand", None) or {}).get(str(nummer)))
            if lokal is None:
                if stand is not None and auf_server == stand and (vorhanden or {}).get("id"):
                    # Hier geloescht, online unveraendert: online loeschen bietet das
                    # Synchronisieren an, mit Haken (Nutzerwunsch 2026-12-09).
                    uebersprungen.append({
                        "person": student.voller_name, "titel": b.name, "typ": typ,
                        "grund": "hier gelöscht – online löschen über „⟳ Synchronisieren“",
                        "loeschen": "online", "baustein": b, "nummer": nummer, "id": vorhanden["id"],
                        "user_id": konto.get("id"), "datum": auf_server,
                        "online_erg": lzk_ergebnis_von_server(vorhanden), "student": student,
                    })
                    continue
                # Sonst (online inzwischen verschoben, oder noch kein gemerkter Stand) nur berichten.
                uebersprungen.append({
                    "person": student.voller_name, "titel": b.name, "typ": typ,
                    "grund": f"lokal kein Termin, auf dem Server {_fmt_kurz(auf_server)}",
                })
                continue
            if vorhanden is None and stand is not None and lokal == stand:
                # Online geloescht, hier unveraendert: NICHT neu anlegen - bis 2026-12-09 legte das
                # Senden sie still wieder an. Hier loeschen bietet das Synchronisieren an.
                uebersprungen.append({
                    "person": student.voller_name, "titel": b.name, "typ": typ,
                    "grund": "online gelöscht – hier löschen über „⟳ Synchronisieren“",
                    "loeschen": "hier", "baustein": b, "nummer": nummer, "datum": lokal,
                    "verlust": lzk_verlust(b, nummer), "student": student,
                })
                continue
            aenderungen.append({
                "person": student.voller_name,
                "alias": student.alias.strip().lower(),
                "user_id": konto.get("id"),
                "lerntheke": key,
                "titel": b.name,
                "typ": typ,
                "alt": auf_server,
                "neu": lokal,
                "status": (vorhanden or {}).get("status") or "ausstehend",
                "pokale": (vorhanden or {}).get("pokale") or 0,
                "id": (vorhanden or {}).get("id"),
                # Nach dem Senden steht online dieser Termin (siehe lzk_app_gesendet).
                "baustein": b, "nummer": nummer,
            })
    return aenderungen, uebersprungen


def lzk_app_gesendet(a: dict):
    """Ein Termin einer App-Zeile ist online angekommen: das ist jetzt der gemerkte Stand."""
    b = a.get("baustein")
    stand = getattr(b, "lzk_app_stand", None) if b is not None else None
    if isinstance(stand, dict) and a.get("neu"):
        stand[str(a.get("nummer"))] = _iso(a["neu"])


def lt_fb_besuche(by_halbjahr: dict, fach_key: str = "mathe") -> List[date]:
    """Tage, an denen jemand nachweislich im Fachbuero war.

    Gewertet wird nur, was die Lernbegleitung auf "ok" gesetzt hat; kuenftige
    Termine liefert die App ohnehin nicht als erledigt. Diese Tage gehoeren in
    die FB-Besuchsliste der Person (und damit in den Farbindikator der
    Uebersicht) -- nicht in eine Bausteinzeile, wo sie nur als Zahl stuenden.
    """
    tage = set()
    for bucket in (by_halbjahr or {}).values():
        sub = ((bucket or {}).get("bySubject") or {}).get(fach_key) or {}
        for eintrag in sub.get("inputDetails") or []:
            if (eintrag or {}).get("status") != "erledigt":
                continue
            tag = _to_date((eintrag or {}).get("datum"))
            if tag:
                tage.add(tag)
    return sorted(tage)


def lt_talk_zeile(bucket: dict, fach_key: str = "mathe") -> Optional[str]:
    """Bemerkungstext fuer die Talk-Zeile eines Halbjahres, oder None.

    Die Fachbuero-TEILNAHMEN stehen hier bewusst nicht mehr: sie landen als
    echte Termine in der FB-Besuchsliste (siehe lt_fb_besuche). Was hier bleibt,
    hat dort keinen Platz, weil es kein Besuch ist: versaeumte Termine und
    vergangene, die die Lernbegleitung noch nicht eingetragen hat.
    """
    sub = (bucket.get("bySubject") or {}).get(fach_key) or {}
    geh = sub.get("talksPresented", 0) or 0
    zug = sub.get("talksListened", 0) or 0
    fehlt = sub.get("inputMissed", 0) or 0
    offen = sub.get("inputOpen", 0) or 0
    flammen = (sub.get("pokalePresented", 0) or 0) + (sub.get("pokaleListened", 0) or 0)
    if not (geh or zug or fehlt or offen or flammen):
        return None
    teile = []
    if geh:
        teile.append(f"{geh}x gehalten")
    if zug:
        teile.append(f"{zug}x zugehoert")
    if fehlt:
        teile.append(f"{fehlt}x FaBü gefehlt")
    if offen:
        teile.append(f"{offen}x FaBü offen")
    if flammen:
        teile.append(f"{flammen} Flammen")
    return ", ".join(teile)


def _app_lzk_abrufen(b, nr: int, online: Optional[date]):
    """Termin einer App-Zeile beim Abruf - Drei-Wege-Abgleich (seit 2026-12-09).

    Der Termin online kommt herein, AUSSER er wurde hier seit dem letzten Abruf geaendert
    oder geloescht und online steht noch derselbe: dann bleibt es hier (geht beim Senden
    hinaus bzw. wird zum Loeschen angeboten). Bis dahin holte jeder Abruf den Online-Termin
    zurueck. Ohne gemerkten Stand (aeltere Datei) wie bisher: online gewinnt. Steht online
    keine LZK (oder nur eine Anfrage), bleibt hier alles, wie es ist."""
    if online is None:
        return
    stand = getattr(b, "lzk_app_stand", None)
    if not isinstance(stand, dict):
        stand = {}
        b.lzk_app_stand = stand
    vorher = _to_date(stand.get(str(nr)))
    hier = _to_date(getattr(b, f"lzk_datum_{nr}"))
    if not (vorher is not None and hier != vorher and online == vorher):
        setattr(b, f"lzk_datum_{nr}", online)
    stand[str(nr)] = online.isoformat()


def lt_zeilen_aktualisieren(student, by_halbjahr: dict, progress: dict,
                            lzk_liste, lerntheken, stand: str = ""):
    """Traegt die App-Ergebnisse ein und meldet (neu, aktualisiert, fb_besuche).

    Je bearbeiteter Lerntheke eine Bausteinzeile (Gesamtstand + LZK) und je
    Halbjahr eine fuer die Talks. Fachbuero-TEILNAHMEN werden dagegen als
    Besuchstage eingetragen -- sie gehoeren in die FB-Besuchsliste, nicht in
    eine Bausteinzeile.

    Angefasst werden ausschliesslich Zeilen mit LT_MARKER in der Bemerkung.
    Von Hand gepflegte Bausteine bleiben unberuehrt -- auch namensgleiche.
    Noten und ein manuell geaenderter Status werden nie ueberschrieben: Noten
    traegt die Lernbegleitung ein, die App kennt keine.
    """
    neu = aktualisiert = 0

    def _setze(name, halbjahr, bemerkung, status=None, lzk1=None, lzk2=None):
        nonlocal neu, aktualisiert
        text = f"{LT_MARKER} {bemerkung}" + (f" (Stand {stand})" if stand else "")
        vorhanden = next((b for b in student.bausteine
                          if b.name == name and b.halbjahr == halbjahr
                          and _ist_app_zeile(b)), None)
        if vorhanden:
            vorhanden.bemerkung = text
            for nr, online in ((1, lzk1), (2, lzk2)):
                _app_lzk_abrufen(vorhanden, nr, online)
            aktualisiert += 1
        else:
            b = Baustein(name=name, status=status or "Sonstiges", halbjahr=halbjahr,
                         lzk_datum_1=lzk1, lzk_datum_2=lzk2, bemerkung=text)
            b.lzk_app_stand = _app_stand_sauber({"1": lzk1, "2": lzk2})
            student.bausteine.append(b)
            neu += 1

    aktuelles_hj = halbjahr_fuer_datum()
    for z in lt_lerntheke_zeilen(progress, lzk_liste, lerntheken, aktuelles_hj,
                                 verknuepfte_lzk_ids([student])):
        _setze(z["name"], z["halbjahr"], z["bemerkung"], z["status"],
               z["lzk_datum_1"], z["lzk_datum_2"])

    for hj in sorted((by_halbjahr or {}).keys()):
        talk = lt_talk_zeile(by_halbjahr[hj] or {})
        if talk:
            _setze(f"{LT_TALK_NAME} {hj}", hj, talk, "Sonstiges")

    # Fachbuero-Teilnahmen aus der App in die Besuchsliste uebernehmen. Von Hand
    # eingetragene Besuche bleiben erhalten: fb_besuch_eintragen() fuegt nur
    # hinzu, was noch nicht dasteht.
    besuche_neu = 0
    for tag in lt_fb_besuche(by_halbjahr):
        if tag not in student.fb_besuche:
            student.fb_besuch_eintragen(tag)
            besuche_neu += 1

    return neu, aktualisiert, besuche_neu
