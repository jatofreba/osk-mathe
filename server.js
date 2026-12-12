require('dotenv').config({ path: require('path').join(__dirname, '.env') });
const express = require('express');
const bcrypt = require('bcrypt');
const session = require('express-session');
const pgSession = require('connect-pg-simple')(session);
const { Pool } = require('pg');
const path = require('path');
const fs = require('fs');

const app = express();
const PORT = process.env.PORT || 3000;

// ── PostgreSQL Pool ───────────────────────────────────────────────────────────
const pool = new Pool({
  user: process.env.DB_USER || 'postgres',
  password: process.env.DB_PASSWORD || 'test123',
  host: process.env.DB_HOST || 'localhost',
  port: process.env.DB_PORT || 5432,
  database: process.env.DB_NAME || 'lerntheke'
});

// ── Schema ────────────────────────────────────────────────────────────────────
async function initDB() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id           SERIAL PRIMARY KEY,
      username     TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      klasse       TEXT NOT NULL,
      role         TEXT NOT NULL DEFAULT 'student',
      created_at   TIMESTAMPTZ DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS progress (
      id         SERIAL PRIMARY KEY,
      user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      key        TEXT NOT NULL,
      value      TEXT NOT NULL,
      updated_at TIMESTAMPTZ DEFAULT NOW(),
      UNIQUE(user_id, key)
    );
    CREATE TABLE IF NOT EXISTS session (
      sid    TEXT PRIMARY KEY,
      sess   JSON NOT NULL,
      expire TIMESTAMPTZ NOT NULL
    );
    CREATE TABLE IF NOT EXISTS korrektur (
      id         SERIAL PRIMARY KEY,
      user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      gruppe     TEXT NOT NULL,
      status     TEXT NOT NULL DEFAULT 'ausstehend',
      notiz      TEXT DEFAULT '',
      updated_at TIMESTAMPTZ DEFAULT NOW(),
      admin_id   INTEGER REFERENCES users(id),
      lerntheke  TEXT NOT NULL DEFAULT '',
      UNIQUE(user_id, gruppe)
    );
    CREATE INDEX IF NOT EXISTS idx_progress_user ON progress(user_id);
    CREATE INDEX IF NOT EXISTS idx_session_expire ON session(expire);
    CREATE INDEX IF NOT EXISTS idx_korrektur_user ON korrektur(user_id);
    -- Hier stand frueher: DROP TABLE lzk, falls die Tabelle noch klassenbasiert war
    -- (Spalte "klasse"). Die Umstellung ist lange durch, die Zeile lief aber bei JEDEM
    -- Start weiter - jede kuenftige Spalte "klasse" an lzk haette alle LZK geloescht.
    -- Entfernt (2026-09-24). lzk bekommt nie wieder eine Spalte dieses Namens.
    CREATE TABLE IF NOT EXISTS lzk (
      id         SERIAL PRIMARY KEY,
      user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      lerntheke  TEXT NOT NULL,
      typ        TEXT NOT NULL,
      datum      DATE,
      status     TEXT NOT NULL DEFAULT 'ausstehend',
      pokale     INTEGER NOT NULL DEFAULT 0,
      updated_at TIMESTAMPTZ DEFAULT NOW(),
      admin_id   INTEGER REFERENCES users(id),
      UNIQUE(user_id, lerntheke, typ)
    );
    CREATE INDEX IF NOT EXISTS idx_lzk_user ON lzk(user_id);
    CREATE TABLE IF NOT EXISTS lerntheke_access (
      id         SERIAL PRIMARY KEY,
      user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      lerntheke  TEXT NOT NULL,
      gesperrt   BOOLEAN NOT NULL DEFAULT FALSE,
      updated_at TIMESTAMPTZ DEFAULT NOW(),
      UNIQUE(user_id, lerntheke)
    );
    CREATE TABLE IF NOT EXISTS active_lerntheke (
      user_id    INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      lerntheke  TEXT NOT NULL,
      updated_at TIMESTAMPTZ DEFAULT NOW()
    );
    -- Migrate: add lerntheke column if missing, then fix unique constraint
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='users' AND column_name='kurs') THEN
        ALTER TABLE users ADD COLUMN kurs VARCHAR(1) NOT NULL DEFAULT 'E';
      END IF;
    END $$;
    -- Passiv setzen (2026-08-26): Schüler:innen, die die Klasse verlassen haben o.ä., verschwinden
    -- damit aus Übersichten/Ranglisten/Klassenkameraden-Listen, bleiben aber in der Klassen-Übersicht
    -- (Nutzerverwaltung) sichtbar (dort ans Ende sortiert) und können reaktiviert werden. Login bleibt
    -- bewusst weiter möglich - das ist kein Löschen, nur ein Ausblenden.
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='users' AND column_name='aktiv') THEN
        ALTER TABLE users ADD COLUMN aktiv BOOLEAN NOT NULL DEFAULT true;
      END IF;
    END $$;
    -- Zeitpunkt des Passiv-Setzens (2026-09-04): Gegenstück zu created_at. Ohne diesen Stempel
    -- ließe sich "war damals dabei" nicht von "ist inzwischen raus" unterscheiden - die Person
    -- wäre rückwirkend aus allen Halbjahren verschwunden. NULL = aktiv.
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='users' AND column_name='passiv_seit') THEN
        ALTER TABLE users ADD COLUMN passiv_seit TIMESTAMPTZ;
      END IF;
    END $$;
    -- Super-Admin (2026-09-07): zusätzliche Stufe innerhalb von role='admin'. Nur Super-Admins
    -- dürfen Admins anlegen/löschen, andere zu Super-Admins machen, Fächer (auch fremde) setzen
    -- und Termine anderer Lernbegleitungen stornieren/verschieben. Bewusst eine eigene Spalte
    -- statt einer neuen role, damit alle bestehenden role='admin'-Prüfungen unverändert greifen.
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='users' AND column_name='super_admin') THEN
        ALTER TABLE users ADD COLUMN super_admin BOOLEAN NOT NULL DEFAULT false;
      END IF;
    END $$;
    UPDATE users SET super_admin = true
      WHERE role = 'admin' AND username IN ('admin_m1m2','admin_m3m4','admin_m5m6','admin_m7m8')
        AND super_admin = false;
    -- Altbestand: wer schon passiv ist, aber noch keinen Stempel hat, bekommt den aktuellen
    -- Zeitpunkt - damit zählt die Vergangenheit weiter und erst ab jetzt nicht mehr.
    UPDATE users SET passiv_seit = NOW() WHERE aktiv = false AND passiv_seit IS NULL;
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='lerntheke_access' AND column_name='kurs') THEN
        ALTER TABLE lerntheke_access ADD COLUMN kurs VARCHAR(1) DEFAULT NULL;
      END IF;
    END $$;
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='korrektur' AND column_name='lerntheke') THEN
        ALTER TABLE korrektur ADD COLUMN lerntheke TEXT NOT NULL DEFAULT '';
      END IF;
    END $$;
    DO $$ BEGIN
      IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname='korrektur_user_id_gruppe_key') THEN
        ALTER TABLE korrektur DROP CONSTRAINT korrektur_user_id_gruppe_key;
        ALTER TABLE korrektur ADD CONSTRAINT korrektur_user_id_lerntheke_gruppe_key UNIQUE(user_id, lerntheke, gruppe);
      END IF;
    END $$;
    CREATE TABLE IF NOT EXISTS talking_slots (
      id         SERIAL PRIMARY KEY,
      klasse     TEXT NOT NULL,
      datum      DATE NOT NULL,
      uhrzeit    TEXT NOT NULL DEFAULT '',
      ort        TEXT NOT NULL DEFAULT '',
      halbjahr   TEXT NOT NULL,
      admin_id   INTEGER REFERENCES users(id),
      created_at TIMESTAMPTZ DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS talking_sessions (
      id                  SERIAL PRIMARY KEY,
      slot_id             INTEGER NOT NULL UNIQUE REFERENCES talking_slots(id) ON DELETE CASCADE,
      presenter_id        INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      thema               TEXT NOT NULL,
      presented_status    TEXT NOT NULL DEFAULT 'ausstehend',
      admin_id            INTEGER REFERENCES users(id),
      updated_at          TIMESTAMPTZ DEFAULT NOW(),
      created_at          TIMESTAMPTZ DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS talking_invitations (
      id                 SERIAL PRIMARY KEY,
      session_id         INTEGER NOT NULL REFERENCES talking_sessions(id) ON DELETE CASCADE,
      listener_id        INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      status             TEXT NOT NULL DEFAULT 'eingeladen',
      -- WIE ist die Person auf die Liste gekommen? Bewusst getrennt von status:
      -- der beantwortet "ist sie dabei?", das hier "hat sie dem zugestimmt?".
      -- 'selbst'     = Einladung angenommen oder Anfrage gestellt
      -- 'zugewiesen' = von der Lernbegleitung eingeteilt, wurde nie gefragt
      herkunft           TEXT NOT NULL DEFAULT 'selbst',
      -- Nur bei 'zugewiesen' relevant: wann die Person den Termin zur Kenntnis
      -- genommen hat ("Alles klar"). NULL = weiß vermutlich noch nichts davon.
      gesehen_am         TIMESTAMPTZ,
      attended_status    TEXT NOT NULL DEFAULT 'ausstehend',
      admin_id           INTEGER REFERENCES users(id),
      updated_at         TIMESTAMPTZ DEFAULT NOW(),
      UNIQUE(session_id, listener_id)
    );
    CREATE INDEX IF NOT EXISTS idx_talking_slots_klasse ON talking_slots(klasse, datum);
    CREATE INDEX IF NOT EXISTS idx_talking_sessions_presenter ON talking_sessions(presenter_id);
    CREATE INDEX IF NOT EXISTS idx_talking_invitations_listener ON talking_invitations(listener_id);
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='talking_sessions' AND column_name='pokale') THEN
        ALTER TABLE talking_sessions ADD COLUMN pokale INTEGER NOT NULL DEFAULT 0;
      END IF;
    END $$;
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='talking_sessions' AND column_name='quality_emoji') THEN
        ALTER TABLE talking_sessions ADD COLUMN quality_emoji TEXT;
      END IF;
    END $$;
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='talking_invitations' AND column_name='pokale') THEN
        ALTER TABLE talking_invitations ADD COLUMN pokale INTEGER NOT NULL DEFAULT 0;
      END IF;
    END $$;
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='talking_invitations' AND column_name='quality_emoji') THEN
        ALTER TABLE talking_invitations ADD COLUMN quality_emoji TEXT;
      END IF;
    END $$;
    -- Migration: presented_confirmed/attended_confirmed (Boolean) -> presented_status/attended_status
    -- (Tri-State: ausstehend/erledigt/nicht_erledigt) für "nicht teilgenommen" als eigenen Zustand.
    DO $$ BEGIN
      IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='talking_sessions' AND column_name='presented_confirmed') THEN
        ALTER TABLE talking_sessions ADD COLUMN IF NOT EXISTS presented_status TEXT NOT NULL DEFAULT 'ausstehend';
        UPDATE talking_sessions SET presented_status = CASE WHEN presented_confirmed THEN 'erledigt' ELSE 'ausstehend' END;
        ALTER TABLE talking_sessions DROP COLUMN presented_confirmed;
      END IF;
    END $$;
    DO $$ BEGIN
      IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='talking_invitations' AND column_name='attended_confirmed') THEN
        ALTER TABLE talking_invitations ADD COLUMN IF NOT EXISTS attended_status TEXT NOT NULL DEFAULT 'ausstehend';
        UPDATE talking_invitations SET attended_status = CASE WHEN attended_confirmed THEN 'erledigt' ELSE 'ausstehend' END;
        ALTER TABLE talking_invitations DROP COLUMN attended_confirmed;
      END IF;
    END $$;
    -- Herkunft/Kenntnisnahme (2026-09-16). Die Nachrüstung läuft genau einmal - im
    -- IF-Zweig, bevor die Spalte existiert. Für Altbestand lässt sich die Herkunft nicht
    -- mehr sicher rekonstruieren, deshalb eine Heuristik: Einladungen an einem Fachbüro
    -- OHNE buchende Person sind so gut wie immer Zuweisungen der Lernbegleitung
    -- (Schüler:innen erzeugen presenterlose Sessions nur über Anfragen, und die gibt es
    -- erst seit wenigen Tagen). Alles andere gilt als 'selbst'.
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                     WHERE table_name='talking_invitations' AND column_name='herkunft') THEN
        ALTER TABLE talking_invitations ADD COLUMN herkunft TEXT NOT NULL DEFAULT 'selbst';
        UPDATE talking_invitations ti SET herkunft = 'zugewiesen'
          FROM talking_sessions ts JOIN talking_slots sl ON sl.id = ts.slot_id
         WHERE ts.id = ti.session_id AND ts.presenter_id IS NULL AND sl.typ = 'input';
      END IF;
    END $$;
    -- Eigener Wächter je Spalte: sonst bliebe gesehen_am aus, wenn herkunft schon da ist.
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                     WHERE table_name='talking_invitations' AND column_name='gesehen_am') THEN
        ALTER TABLE talking_invitations ADD COLUMN gesehen_am TIMESTAMPTZ;
      END IF;
    END $$;
    -- Mehrere Vortragende je Talk (2026-09-25): die weiteren Vortragenden sind Einladungen mit
    -- rolle='vortrag' - keine neue Spalte an der Buchung. So hat jede von ihnen gleich alles, was
    -- eine Person an einem Talk braucht: Zusage (status) und eigene Bewertung (attended_status,
    -- pokale wie ein Vortrag, quality_emoji). Bestehende Einladungen bekommen 'zuhoeren' - an ihnen
    -- aendert sich nichts.
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                     WHERE table_name='talking_invitations' AND column_name='rolle') THEN
        ALTER TABLE talking_invitations ADD COLUMN rolle TEXT NOT NULL DEFAULT 'zuhoeren';
      END IF;
    END $$;
    -- Mathe-Input (2026-08-01): talking_slots dienen jetzt auch als Input-Termine (typ='input').
    -- typ='talk' = Schüler-Vortrag (mit Pokalen), typ='input' = Angebot der Lernbegleitung, Solo-buchbar, ohne Pokale.
    -- Sichtbar heißt typ='input' seit 2026-09 überall "Fachbüro" (kurz FaBü); der gespeicherte Wert bleibt 'input'.
    -- dauer (Minuten) für Überschneidungsschutz; uhrzeit bleibt Text, wird als HH:MM interpretiert.
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='talking_slots' AND column_name='typ') THEN
        ALTER TABLE talking_slots ADD COLUMN typ TEXT NOT NULL DEFAULT 'talk';
      END IF;
    END $$;
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='talking_slots' AND column_name='dauer') THEN
        ALTER TABLE talking_slots ADD COLUMN dauer INTEGER NOT NULL DEFAULT 45;
      END IF;
    END $$;
    -- Thema am Termin selbst (2026-09): ein Fachbüro lässt sich damit MIT Thema ausschreiben,
    -- ohne dass schon jemand zugewiesen ist. Das Thema der Buchung (talking_sessions.thema)
    -- bleibt davon unberührt - es überschreibt in der Anzeige das ausgeschriebene.
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='talking_slots' AND column_name='thema') THEN
        ALTER TABLE talking_slots ADD COLUMN thema TEXT NOT NULL DEFAULT '';
      END IF;
    END $$;
    -- Ein Fachbuero laesst sich fuer weitere Anmeldungen schliessen (2026-09): der Termin
    -- bleibt bestehen, wer schon dabei ist behaelt ihn, aber es kommt niemand mehr dazu.
    -- Fuer alle uebrigen Schueler:innen verschwindet er damit aus dem Kalender - das ist
    -- gewollt, ein Termin ohne jede Handlungsmoeglichkeit ist fuer sie nur Rauschen.
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='talking_slots' AND column_name='geschlossen') THEN
        ALTER TABLE talking_slots ADD COLUMN geschlossen BOOLEAN NOT NULL DEFAULT false;
      END IF;
    END $$;
    -- Gruppenarbeit (Nutzerwunsch 2026-12-02): ein Fachbuero-Termin, den genau EINE Gruppe bucht -
    -- wer bucht, bringt die Gruppe mit; danach kommt niemand mehr per "Mitmachen" dazu.
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='talking_slots' AND column_name='gruppenarbeit') THEN
        ALTER TABLE talking_slots ADD COLUMN gruppenarbeit BOOLEAN NOT NULL DEFAULT false;
      END IF;
    END $$;
    -- Ausfall (2026-11-19): 'krank' = die Lernbegleitung ist krank, der Termin faellt aus. Er bleibt
    -- sichtbar (durchgestrichen), zaehlt aber nirgends, belegt keine Zeit und nimmt niemanden mehr auf.
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='talking_slots' AND column_name='ausfall') THEN
        ALTER TABLE talking_slots ADD COLUMN ausfall TEXT;
        ALTER TABLE talking_slots ADD COLUMN ausfall_am TIMESTAMPTZ;
        ALTER TABLE talking_slots ADD COLUMN ausfall_von INTEGER REFERENCES users(id) ON DELETE SET NULL;
      END IF;
    END $$;
    -- Anderes Format statt "Talk" (Nutzerwunsch 2026-12-03, z.B. "Checkout"): bezeichnung NULL = Talk.
    -- zaehlt = zaehlt fuer die Talk-Uebersicht des Fachs (Flammen, Pflicht, Rangliste, Halbjahr-
    -- Uebersicht, Tool, "Bitte neu buchen") - ein Format, das nicht zaehlt, steht dort gar nicht.
    -- Grenzen je Termin (NULL = die des Fachs) setzt die Lernbegleitung beim anderen Format frei.
    -- Bestehende Termine bekommen NULL/true/NULL - fuer sie bleibt alles, wie es war.
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='talking_slots' AND column_name='bezeichnung') THEN
        ALTER TABLE talking_slots ADD COLUMN bezeichnung TEXT;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='talking_slots' AND column_name='zaehlt') THEN
        ALTER TABLE talking_slots ADD COLUMN zaehlt BOOLEAN NOT NULL DEFAULT true;
      END IF;
      -- Hoechstzahl Flammen je Person (Nutzerwunsch 2026-12-04, z.B. Checkout: Vortrag 2, Zuhoeren 0) -
      -- nur bei einem Format, das NICHT zaehlt; NULL = wie beim Talk (TALK_MAX_VORTRAG/-ZUHOEREN).
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='talking_slots' AND column_name='flammen_vortrag') THEN
        ALTER TABLE talking_slots ADD COLUMN flammen_vortrag INTEGER;
        ALTER TABLE talking_slots ADD COLUMN flammen_zuhoeren INTEGER;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='talking_slots' AND column_name='min_vortragende') THEN
        ALTER TABLE talking_slots ADD COLUMN min_vortragende INTEGER;
        ALTER TABLE talking_slots ADD COLUMN max_vortragende INTEGER;
        ALTER TABLE talking_slots ADD COLUMN min_zuhoerende INTEGER;
        ALTER TABLE talking_slots ADD COLUMN max_zuhoerende INTEGER;
      END IF;
    END $$;
    -- Deadlines/Termine der Lernbegleitungen (klassenweit sichtbar im Kalender, alles Mathe = blau).
    CREATE TABLE IF NOT EXISTS math_deadlines (
      id         SERIAL PRIMARY KEY,
      klasse     TEXT NOT NULL,
      datum      DATE NOT NULL,
      titel      TEXT NOT NULL,
      admin_id   INTEGER REFERENCES users(id),
      created_at TIMESTAMPTZ DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_math_deadlines_klasse ON math_deadlines(klasse, datum);
    -- Stations-Abschluss-Ereignisse (2026-08-04): pro erledigter Station ein Zeitstempel,
    -- damit Abschlüsse einem Halbjahr zugeordnet werden können (nur ab jetzt, kein Altbestand).
    CREATE TABLE IF NOT EXISTS station_events (
      id           SERIAL PRIMARY KEY,
      user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      progress_key TEXT NOT NULL,
      station_id   INTEGER NOT NULL,
      completed_at TIMESTAMPTZ DEFAULT NOW(),
      UNIQUE(user_id, progress_key, station_id)
    );
    CREATE INDEX IF NOT EXISTS idx_station_events_user ON station_events(user_id, progress_key);
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='users' AND column_name='must_change_password') THEN
        ALTER TABLE users ADD COLUMN must_change_password BOOLEAN NOT NULL DEFAULT FALSE;
      END IF;
    END $$;
    -- Fächer (2026-08-06): Mathe/Englisch/Deutsch können jeweils eigene Talks+Input anbieten.
    -- Global (nicht klasse-gebunden) - Farbe/Name sind fest, Ort/Dauer/Pflicht-Mindestanzahl admin-editierbar.
    CREATE TABLE IF NOT EXISTS subjects (
      id                     SERIAL PRIMARY KEY,
      key                    TEXT NOT NULL UNIQUE,
      name                   TEXT NOT NULL,
      color                  TEXT NOT NULL,
      color_bg               TEXT NOT NULL DEFAULT '',
      default_ort            TEXT NOT NULL DEFAULT '',
      default_dauer          INTEGER NOT NULL DEFAULT 45,
      pflicht_praesentieren  INTEGER NOT NULL DEFAULT 1,
      pflicht_zuhoeren       INTEGER NOT NULL DEFAULT 2,
      optional_praesentieren INTEGER NOT NULL DEFAULT 2,
      optional_zuhoeren      INTEGER NOT NULL DEFAULT 1,
      created_at             TIMESTAMPTZ DEFAULT NOW()
    );
    -- Freiwillige Zusatz-Plätze je Fach (2026-09-04): wie viele Talks/Zuhör-Termine über die
    -- Pflicht hinaus angeboten werden. Defaults 2/1 bilden exakt das bisher hartcodierte
    -- Frontend-Verhalten ab (Präsentieren: 1 Pflicht + 2 Zusatz, Zuhören: 2 Pflicht + 1 Zusatz).
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='subjects' AND column_name='optional_praesentieren') THEN
        ALTER TABLE subjects ADD COLUMN optional_praesentieren INTEGER NOT NULL DEFAULT 2;
      END IF;
    END $$;
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='subjects' AND column_name='optional_zuhoeren') THEN
        ALTER TABLE subjects ADD COLUMN optional_zuhoeren INTEGER NOT NULL DEFAULT 1;
      END IF;
    END $$;
    -- Vorgaben je Fach UND Halbjahr (2026-09-04): die subjects-Spalten bleiben der Standard,
    -- hier stehen nur abweichende Halbjahre. Fehlt ein Halbjahr hier, gilt der Fach-Standard.
    CREATE TABLE IF NOT EXISTS subject_halbjahr_targets (
      subject_id             INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
      halbjahr               TEXT NOT NULL,
      pflicht_praesentieren  INTEGER NOT NULL DEFAULT 1,
      pflicht_zuhoeren       INTEGER NOT NULL DEFAULT 2,
      optional_praesentieren INTEGER NOT NULL DEFAULT 2,
      optional_zuhoeren      INTEGER NOT NULL DEFAULT 1,
      updated_at             TIMESTAMPTZ DEFAULT NOW(),
      PRIMARY KEY (subject_id, halbjahr)
    );
    INSERT INTO subjects (key, name, color, color_bg, default_ort, default_dauer) VALUES
      ('mathe',    'Mathe',    '#2563eb', '#eff6ff', 'Mathe-Fachbüro',    45),
      ('englisch', 'Englisch', '#eab308', '#fefce8', 'Englisch-Fachbüro', 45),
      ('deutsch',  'Deutsch',  '#dc2626', '#fef2f2', 'Deutsch-Fachbüro',  45)
    ON CONFLICT (key) DO NOTHING;
    -- Lernberatung (2026-09): kein echtes Fach, sondern ein Platz im Fach-Dropdown fuer
    -- Termine, die nur einzelne Schüler:innen betreffen. nur_zugewiesen steuert alles
    -- Weitere: solche Termine werden nirgends als Angebot ausgespielt, sondern nur denen
    -- gezeigt, die ihnen zugeordnet sind - auch nicht auf der öffentlichen Wochenübersicht.
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='subjects' AND column_name='nur_zugewiesen') THEN
        ALTER TABLE subjects ADD COLUMN nur_zugewiesen BOOLEAN NOT NULL DEFAULT false;
      END IF;
    END $$;
    INSERT INTO subjects (key, name, color, color_bg, default_ort, default_dauer, nur_zugewiesen) VALUES
      ('lernberatung', 'Lernberatung', '#7c3aed', '#f5f3ff', '', 45, true)
    ON CONFLICT (key) DO NOTHING;
    -- Bestehende Installationen hatten default_ort noch leer (Seed lief bereits vor dieser
    -- Änderung) - einmalig nachziehen, aber admin-editierte Werte nicht überschreiben.
    UPDATE subjects SET default_ort='Mathe-Fachbüro'    WHERE key='mathe'    AND default_ort='';
    UPDATE subjects SET default_ort='Englisch-Fachbüro' WHERE key='englisch' AND default_ort='';
    UPDATE subjects SET default_ort='Deutsch-Fachbüro'  WHERE key='deutsch'  AND default_ort='';
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='talking_slots' AND column_name='subject_id') THEN
        ALTER TABLE talking_slots ADD COLUMN subject_id INTEGER REFERENCES subjects(id);
      END IF;
    END $$;
    UPDATE talking_slots SET subject_id=(SELECT id FROM subjects WHERE key='mathe') WHERE subject_id IS NULL;
    -- LZK fachuebergreifend (2026-09-24). Bisher gab es LZK nur zu Mathe-Lerntheken
    -- (lerntheke + Basis/Aufbau). Jetzt auch ohne Lerntheke, fachgebunden, mit Thema und
    -- als Anfrage. Alles additiv: bestehende Eintraege werden Mathe, sonst bleibt alles.
    -- lerntheke darf leer (NULL) sein = freie LZK (Deutsch, Englisch, ...). Postgres setzt
    -- NULL in UNIQUE nicht gleich - UNIQUE(user_id, lerntheke, typ) bindet damit weiter
    -- nur die Lerntheken-LZK, freie kann es beliebig viele geben.
    ALTER TABLE lzk ALTER COLUMN lerntheke DROP NOT NULL;
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='lzk' AND column_name='subject_id') THEN
        ALTER TABLE lzk ADD COLUMN subject_id INTEGER REFERENCES subjects(id);
      END IF;
    END $$;
    UPDATE lzk SET subject_id=(SELECT id FROM subjects WHERE key='mathe') WHERE subject_id IS NULL;
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='lzk' AND column_name='thema') THEN
        ALTER TABLE lzk ADD COLUMN thema TEXT NOT NULL DEFAULT '';
      END IF;
    END $$;
    -- anfrage: NULL = fester Termin, 'offen' = von der Schueler:in angefragt, 'abgelehnt'.
    -- Bewusst ein eigenes Feld statt eines weiteren status-Werts: status wird an vielen
    -- Stellen als ausstehend/bestanden/nicht_bestanden ausgewertet.
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='lzk' AND column_name='anfrage') THEN
        ALTER TABLE lzk ADD COLUMN anfrage TEXT;
      END IF;
    END $$;
    -- herkunft: 'selbst' (von der Schueler:in) oder 'lernbegleitung'.
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='lzk' AND column_name='herkunft') THEN
        ALTER TABLE lzk ADD COLUMN herkunft TEXT NOT NULL DEFAULT 'selbst';
      END IF;
    END $$;
    CREATE INDEX IF NOT EXISTS idx_lzk_subject ON lzk(subject_id);
    -- lzk_modus ist seit 2026-09-24 OHNE Wirkung: Schueler:innen fragen LZK-Termine
    -- immer an und legen sie nie selbst fest (Nutzervorgabe). Die Spalte bleibt stehen,
    -- weil sie schon angelegt ist - geloescht wird im Schema nichts.
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='subjects' AND column_name='lzk_modus') THEN
        ALTER TABLE subjects ADD COLUMN lzk_modus TEXT NOT NULL DEFAULT 'direkt';
      END IF;
    END $$;
    -- Wie viele Personen EIN Talk hat (2026-09-25, je Fach): Vortragende (die buchende Person
    -- mitgezaehlt) und Zuhoerende, jeweils Minimum/Maximum. Standard 1-2 / 2-5. Geprueft wird
    -- beim Buchen und Nachladen - schon gebuchte Talks bleiben, wie sie sind. Eigener Waechter
    -- je Spalte (sonst fehlte bei getrennten Deploys eine).
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='subjects' AND column_name='talk_min_vortragende') THEN
        ALTER TABLE subjects ADD COLUMN talk_min_vortragende INTEGER NOT NULL DEFAULT 1;
      END IF;
    END $$;
    -- Eigene Standarddauer fuer Talks (Nutzerwunsch 2026-12-02): 15 Min fuer alle Faecher.
    -- default_dauer bleibt die Dauer fuer Fachbueros (und Lernberatung).
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='subjects' AND column_name='default_dauer_talk') THEN
        ALTER TABLE subjects ADD COLUMN default_dauer_talk INTEGER NOT NULL DEFAULT 15;
      END IF;
    END $$;
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='subjects' AND column_name='talk_max_vortragende') THEN
        ALTER TABLE subjects ADD COLUMN talk_max_vortragende INTEGER NOT NULL DEFAULT 2;
      END IF;
    END $$;
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='subjects' AND column_name='talk_min_zuhoerende') THEN
        ALTER TABLE subjects ADD COLUMN talk_min_zuhoerende INTEGER NOT NULL DEFAULT 2;
      END IF;
    END $$;
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='subjects' AND column_name='talk_max_zuhoerende') THEN
        ALTER TABLE subjects ADD COLUMN talk_max_zuhoerende INTEGER NOT NULL DEFAULT 5;
      END IF;
    END $$;
    -- Admin-erstellte Input-Sessions ohne festen "Presenter" (nur zugewiesene Teilnehmer:innen) - siehe [[project_talking_sessions]].
    ALTER TABLE talking_sessions ALTER COLUMN presenter_id DROP NOT NULL;
    -- Persönliche Fach-Präferenz je Admin (2026-08-26): das gewählte Fach steht in Übersichten immer
    -- zuerst (z.B. Halbjahr-Übersicht) - NULL = keine Präferenz, natürliche Fach-Reihenfolge.
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='users' AND column_name='default_subject_id') THEN
        ALTER TABLE users ADD COLUMN default_subject_id INTEGER REFERENCES subjects(id);
      END IF;
    END $$;
    -- Kurs (E/G) pro Fach (2026-08-26): Mathe/Englisch/Deutsch bekommen je Schüler:in einen
    -- eigenen Kurs-Wert. Mathe bleibt zusätzlich in users.kurs gespiegelt, da die bestehende
    -- Lerntheken-Default-Logik (Aufbau-Gruppe etc.) ausschließlich von dort liest - siehe
    -- /api/access, /api/admin/students u.a. Englisch/Deutsch haben aktuell keine Lerntheken,
    -- der Kurs-Wert wird dort nur gespeichert (Grundlage für spätere Differenzierung).
    -- Wunschliste (2026-09-23) -- steht bewusst HINTER subjects und talking_slots:
    -- die Fremdschluessel zeigen dorthin, und initDB laeuft als EIN Stapel.
    -- Schüler:innen tragen Themen ein, die sie sich als
    -- Fachbüro wünschen, und stimmen bei fremden Wünschen mit "ich auch" zu.
    -- slot_id haelt fest, welcher Termin daraus geworden ist (Status 'geplant').
    CREATE TABLE IF NOT EXISTS wunsch (
      id            SERIAL PRIMARY KEY,
      klasse        TEXT NOT NULL,
      subject_id    INTEGER REFERENCES subjects(id),
      titel         TEXT NOT NULL,
      beschreibung  TEXT NOT NULL DEFAULT '',
      user_id       INTEGER REFERENCES users(id) ON DELETE SET NULL,
      status        TEXT NOT NULL DEFAULT 'offen',   -- offen | geplant | erledigt | abgelehnt
      notiz         TEXT NOT NULL DEFAULT '',        -- Begründung bei abgelehnt
      slot_id       INTEGER REFERENCES talking_slots(id) ON DELETE SET NULL,
      admin_id      INTEGER REFERENCES users(id),
      created_at    TIMESTAMPTZ DEFAULT NOW(),
      updated_at    TIMESTAMPTZ DEFAULT NOW()
    );
    -- Gemeinsamer Primärschlüssel: dieselbe Person kann pro Wunsch nur einmal
    -- zustimmen - das haelt die Datenbank fest, nicht der Anwendungscode.
    CREATE TABLE IF NOT EXISTS wunsch_interesse (
      wunsch_id  INTEGER NOT NULL REFERENCES wunsch(id) ON DELETE CASCADE,
      user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      PRIMARY KEY (wunsch_id, user_id)
    );
    -- Allgemeine Infos (Nutzerwunsch 2026-11-04): Lernbegleitungen schreiben, alle im Tandem
    -- lesen. art 'news' = "Aktuelles" (Plenum/Heute und Startseite der Schueler:innen), sichtbar
    -- von sichtbar_ab bis sichtbar_bis, danach nur noch fuer Lernbegleitungen unter "Abgelaufen".
    -- art 'karte' = Karte im Reiter "Allgemeine Infos" (bleibt), position = Reihenfolge in ihrer
    -- Spalte. subject_id NULL = Allgemein. farbe '' = Farbe des Fachs. links = [{titel, url}].
    CREATE TABLE IF NOT EXISTS infos (
      id           SERIAL PRIMARY KEY,
      klasse       TEXT NOT NULL,
      art          TEXT NOT NULL DEFAULT 'news',
      subject_id   INTEGER REFERENCES subjects(id) ON DELETE SET NULL,
      titel        TEXT NOT NULL DEFAULT '',
      text         TEXT NOT NULL DEFAULT '',
      links        JSONB NOT NULL DEFAULT '[]',
      farbe        TEXT NOT NULL DEFAULT '',
      sichtbar_ab  DATE,
      sichtbar_bis DATE,
      angeheftet   BOOLEAN NOT NULL DEFAULT false,
      position     INTEGER NOT NULL DEFAULT 0,
      admin_id     INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at   TIMESTAMPTZ DEFAULT NOW(),
      updated_at   TIMESTAMPTZ DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_infos_klasse ON infos(klasse, art);
    -- Veranstaltungen (2026-11-18): besondere Zeiten des Tandems (ILePs, Forumstheater,
    -- Laienreanimation ...) fuer die ganze Gruppe (alle) oder einzelne Schueler:innen
    -- (veranstaltung_personen). Betroffene koennen in der Zeit nichts buchen und nicht
    -- dazukommen; bei "alle" wird dort auch nichts angelegt. Gilt an jedem Tag von datum_von
    -- bis datum_bis, von/bis 'HH:MM' - beide NULL = ganzer Tag.
    CREATE TABLE IF NOT EXISTS veranstaltungen (
      id         SERIAL PRIMARY KEY,
      klasse     TEXT NOT NULL,
      titel      TEXT NOT NULL,
      datum_von  DATE NOT NULL,
      datum_bis  DATE NOT NULL,
      von        TEXT,
      bis        TEXT,
      alle       BOOLEAN NOT NULL DEFAULT true,
      admin_id   INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      updated_at TIMESTAMPTZ DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_veranstaltungen_klasse ON veranstaltungen(klasse, datum_von);
    CREATE TABLE IF NOT EXISTS veranstaltung_personen (
      veranstaltung_id INTEGER NOT NULL REFERENCES veranstaltungen(id) ON DELETE CASCADE,
      user_id          INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      PRIMARY KEY (veranstaltung_id, user_id)
    );
    -- "Bitte neu buchen" (Wunsch einer Kollegin, 2026-11-25): Aufforderung an eine Person, sich
    -- den naechstmoeglichen Alternativtermin fuer einen Talk zu buchen - beim Stornieren oder 🤒.
    -- Erledigt wird sie beim Lesen berechnet (siehe NACHBUCHEN_DABEI_SQL), nicht hier gespeichert.
    -- schon_dabei = Talks im Fach, in denen die Person beim Auffordern schon dabei war (zaehlen
    -- nicht als neu gebucht). thema/datum/uhrzeit beschreiben den weggefallenen Talk (der ist weg).
    CREATE TABLE IF NOT EXISTS talk_nachbuchen (
      id          SERIAL PRIMARY KEY,
      klasse      TEXT NOT NULL,
      user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      subject_id  INTEGER REFERENCES subjects(id) ON DELETE CASCADE,
      rolle       TEXT NOT NULL DEFAULT 'vortrag',
      anlass      TEXT NOT NULL DEFAULT 'storniert',
      thema       TEXT NOT NULL DEFAULT '',
      datum       DATE,
      uhrzeit     TEXT NOT NULL DEFAULT '',
      halbjahr    TEXT,
      schon_dabei INTEGER[] NOT NULL DEFAULT '{}',
      admin_id    INTEGER REFERENCES users(id) ON DELETE SET NULL,
      gesehen_am  TIMESTAMPTZ,
      created_at  TIMESTAMPTZ DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_talk_nachbuchen_klasse ON talk_nachbuchen(klasse, user_id);
    CREATE TABLE IF NOT EXISTS user_subject_kurs (
      user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
      kurs       VARCHAR(1) NOT NULL DEFAULT 'E',
      updated_at TIMESTAMPTZ DEFAULT NOW(),
      PRIMARY KEY (user_id, subject_id)
    );
    INSERT INTO user_subject_kurs (user_id, subject_id, kurs)
      SELECT u.id, (SELECT id FROM subjects WHERE key='mathe'), u.kurs
      FROM users u WHERE u.role='student'
      ON CONFLICT (user_id, subject_id) DO NOTHING;
    -- Fachbuero und Lernberatung ohne Zusagen (2026-10-04): wer mitmachen wollte, mitgebracht
    -- oder eingeladen wurde, ist seither direkt dabei - offene Anfragen/Einladungen werden zu
    -- Teilnahmen, auch zu vergangenen Terminen (Wunsch des Users: sie zaehlen als Teilnahme).
    -- Absagen bleiben Absagen, Talks bleiben unberuehrt. Laeuft bei jedem Start, aendert aber
    -- nur noch Altfaelle - neue offene Zeilen entstehen beim Fachbuero nicht mehr.
    UPDATE talking_invitations ti SET status = 'angenommen', updated_at = NOW()
      FROM talking_sessions ts, talking_slots sl
     WHERE ts.id = ti.session_id AND sl.id = ts.slot_id
       AND sl.typ = 'input' AND ti.status IN ('angefragt', 'eingeladen');
  `);

  // Talks mit Flammen, die noch auf "ausstehend" stehen (2026-10-14): bewertet, ohne den Status
  // umzustellen - die Flammen zaehlten nirgends, die Soll-Uebersicht zeigte "angemeldet".
  // Flammen heissen "hat stattgefunden" (talkErgebnis). Nichts geht verloren: Flammen, Emoji
  // und alles andere bleiben, nur der Status folgt. Laeuft bei jedem Start, findet aber nur
  // Altfaelle - so etwas speichert der Server nicht mehr. Gezaehlt fuers Server-Log.
  const talkNachtrag = await pool.query(`
    WITH s AS (UPDATE talking_sessions SET presented_status = 'erledigt'
                WHERE presented_status = 'ausstehend' AND pokale > 0 RETURNING id),
         i AS (UPDATE talking_invitations SET attended_status = 'erledigt'
                WHERE attended_status = 'ausstehend' AND pokale > 0 RETURNING id)
    SELECT (SELECT count(*) FROM s)::int AS s, (SELECT count(*) FROM i)::int AS i`);
  const tn = talkNachtrag.rows[0] || {};
  if (tn.s || tn.i)
    console.log(`✓ Talks: ${tn.s} Vortrags- und ${tn.i} Einladungs-Bewertung(en) mit Flammen auf "hat stattgefunden" gesetzt`);

  // Seed admin accounts (only if they don't exist)
  const admins = [
    { username: 'admin_m1m2', klasse: 'M1M2', password: 'admin123', mustChange: false },
    { username: 'admin_m3m4', klasse: 'M3M4', password: 'admin123', mustChange: false },
    { username: 'admin_m5m6', klasse: 'M5M6', password: 'admin123', mustChange: false },
    { username: 'admin_m7m8', klasse: 'M7M8', password: 'admin123', mustChange: false },
    { username: 'koek', klasse: 'M3M4', password: 'test', mustChange: true },
    { username: 'herf', klasse: 'M3M4', password: 'test', mustChange: true },
  ];
  for (const a of admins) {
    const hash = await bcrypt.hash(a.password, 10);
    await pool.query(`
      INSERT INTO users (username, password_hash, klasse, role, must_change_password)
      VALUES ($1, $2, $3, 'admin', $4)
      ON CONFLICT (username) DO NOTHING
    `, [a.username, hash, a.klasse, a.mustChange]);
  }
  console.log('✓ Datenbank bereit');

  // Auto-sync stations from JSON files into HTML on every startup
  await syncAllStations();
}

async function syncAllStations() {
  const dir = path.join(__dirname, 'public', 'lerntheken', 'stations');
  if (!fs.existsSync(dir)) return;
  for (const lernthekeId of fs.readdirSync(dir)) {
    const data = readStationsDir(lernthekeId);
    if (!data) continue;
    const htmlPath = path.join(__dirname, 'public', 'lerntheken', `${lernthekeId}.html`);
    if (!fs.existsSync(htmlPath)) continue;
    try {
      const maxId = data.stations.reduce((m, s) => Math.max(m, s.id), -1);
      const meta    = Array(maxId + 1).fill(null);
      const content = Array(maxId + 1).fill(null);
      data.stations.forEach(s => {
        const { task_html, sol_html, ...m } = s;
        meta[s.id]    = m;
        content[s.id] = { task_html: task_html || '', sol_html: sol_html || '', hilfen: s.hilfen || [] };
      });
      const groups = JSON.parse(JSON.stringify(data.groups));
      Object.keys(groups).forEach(g => {
        groups[g].total = data.stations.filter(s => s.group === g).length;
      });
      let html = fs.readFileSync(htmlPath, 'utf8');
      html = replaceJsConstant(html, 'TOTAL',   String(meta.length));
      html = replaceJsConstant(html, 'GROUPS',  JSON.stringify(groups));
      html = replaceJsConstant(html, 'META',    JSON.stringify(meta));
      html = replaceJsConstant(html, 'CONTENT', '[]');
      if (data.hilfen && data.hilfen.length)
        html = replaceJsConstant(html, 'HILFEN', JSON.stringify(data.hilfen));
      fs.writeFileSync(htmlPath, html, 'utf8');

      // Orphan cleanup
      const ltKey = extractJSValue(html, 'KEY');
      if (ltKey) {
        const existingIds = new Set(data.stations.map(s => s.id));
        const users = await pool.query(`SELECT user_id, value FROM progress WHERE key=$1`, [ltKey]);
        for (const row of users.rows) {
          try {
            const arr = JSON.parse(row.value);
            if (!Array.isArray(arr)) continue;
            const filtered = arr.filter(id => existingIds.has(Number(id)));
            if (filtered.length !== arr.length)
              await pool.query(`UPDATE progress SET value=$1, updated_at=NOW() WHERE user_id=$2 AND key=$3`,
                [JSON.stringify(filtered), row.user_id, ltKey]);
          } catch {}
        }
        const inputs = await pool.query(`SELECT user_id, key FROM progress WHERE key LIKE 'lerntheke_inputs_%'`);
        for (const row of inputs.rows) {
          const stId = parseInt(row.key.replace('lerntheke_inputs_', ''), 10);
          if (!isNaN(stId) && !existingIds.has(stId))
            await pool.query(`DELETE FROM progress WHERE user_id=$1 AND key=$2`, [row.user_id, row.key]);
        }
      }
      delete ltMetaCache[lernthekeId];
      console.log(`✓ Sync: ${lernthekeId} (${data.stations.length} Stationen)`);
    } catch(e) { console.warn(`⚠ Sync fehlgeschlagen für ${lernthekeId}: ${e.message}`); }
  }
}

// ── Middleware ────────────────────────────────────────────────────────────────
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true }));
const { execSync } = require('child_process');
const GIT_HASH = (() => { try { return execSync('git rev-parse --short HEAD').toString().trim(); } catch { return Date.now(); } })();

app.get('/api/version', (req, res) => res.json({ hash: GIT_HASH, ts: new Date().toISOString() }));

// Inject git hash as cache-buster into lerntheke HTML files (must be before static middleware)
app.get('/lerntheken/:file.html', (req, res) => {
  const filePath = path.join(__dirname, 'public', 'lerntheken', req.params.file + '.html');
  if (!fs.existsSync(filePath)) return res.status(404).send('Not found');
  let html = fs.readFileSync(filePath, 'utf8');
  html = html.replace(/lerntheke\.js\?v=[^"']*/g, `lerntheke.js?v=${GIT_HASH}`);
  html = html.replace(/lerntheke\.css\?v=[^"']*/g, `lerntheke.css?v=${GIT_HASH}`);
  res.setHeader('Cache-Control', 'no-cache');
  res.send(html);
});

// Die Startseite bindet ihre Stylesheets (public/css) und Skripte (public/js) mit ?v=dev ein. Die
// liegen eine Stunde im Browser-Cache (express.static) - mit dem Stand (Git-Hash) an jeder Adresse
// bekommt nach einem Update niemand alte Skripte zur neuen Seite. Die Seite selbst nie cachen.
let indexHtmlCache = null;
function sendeIndexHtml(req, res) {
  if (!indexHtmlCache) indexHtmlCache = fs.readFileSync(path.join(__dirname, 'public', 'index.html'), 'utf8')
    .replace(/(\/(?:css|js)\/[\w.-]+\.(?:css|js))\?v=[^"']*/g, `$1?v=${GIT_HASH}`);
  res.setHeader('Cache-Control', 'no-store, must-revalidate');
  res.send(indexHtmlCache);
}
app.get('/', sendeIndexHtml);
app.get('/index.html', sendeIndexHtml);

app.use(express.static(path.join(__dirname, 'public'), {
  maxAge: '1h',
  setHeaders: (res, filePath) => {
    if (filePath.endsWith('.html')) res.setHeader('Cache-Control', 'no-store, must-revalidate');
  }
}));
app.use(session({
  store: new pgSession({ pool, tableName: 'session' }),
  secret: process.env.SESSION_SECRET || 'bitte-aendern-' + Math.random(),
  resave: false,
  saveUninitialized: false,
  cookie: { maxAge: 7 * 24 * 60 * 60 * 1000, sameSite: 'strict' }
}));

// ── Auth helpers ──────────────────────────────────────────────────────────────
const requireLogin = (req, res, next) =>
  req.session.userId ? next() : res.status(401).json({ error: 'Nicht angemeldet' });

const requireAdmin = (req, res, next) =>
  req.session.role === 'admin' ? next() : res.status(403).json({ error: 'Kein Zugriff' });

// Super-Admin-Status bewusst frisch aus der DB lesen statt aus der Session: sonst müssten
// bestehende Sessions (und frisch beförderte Admins) sich erst neu einloggen.
async function isSuperAdmin(userId) {
  if (!userId) return false;
  try {
    const r = await pool.query('SELECT super_admin FROM users WHERE id=$1', [userId]);
    return !!(r.rows[0] && r.rows[0].super_admin);
  } catch { return false; }
}

const requireSuperAdmin = async (req, res, next) => {
  if (req.session.role !== 'admin') return res.status(403).json({ error: 'Kein Zugriff' });
  if (await isSuperAdmin(req.session.userId)) return next();
  return res.status(403).json({ error: 'Nur Super-Admins dürfen das' });
};

// Wie weit Lernbegleitungen vorausplanen duerfen (Nutzerwunsch 2026-10-31): 8 Wochen ab heute,
// fuer alle - auch Super-Admins. Gilt beim Anlegen (einzeln und als Reihe) und beim Verschieben;
// schon weiter entfernte Termine bleiben bearbeitbar, solange ihr Datum bleibt.
// Dieselbe Zahl steht als PLAN_WOCHEN in public/js/termine.js (Datumsfelder, Hinweis).
const PLAN_WOCHEN = 8;
const isoTagLokal = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
function planStichtag(heute = new Date()) {
  return isoTagLokal(new Date(heute.getFullYear(), heute.getMonth(), heute.getDate() + PLAN_WOCHEN * 7));
}
const planFristText = stichtag =>
  `Termine können höchstens ${PLAN_WOCHEN} Wochen im Voraus geplant werden – bis zum ${stichtag.slice(8, 10)}.${stichtag.slice(5, 7)}.${stichtag.slice(0, 4)}.`;

// Termine gehören der eingetragenen Lernbegleitung (talking_slots.admin_id). Normale Admins
// dürfen nur ihre eigenen ändern/stornieren, Super-Admins alle des Tandems.
async function mayManageSlot(req, slotId) {
  const r = await pool.query('SELECT admin_id FROM talking_slots WHERE id=$1 AND klasse=$2',
    [slotId, req.session.klasse]);
  if (!r.rows.length) return { ok: false, status: 404, error: 'Nicht gefunden' };
  // adminId = zuständige Lernbegleitung des Slots. Wird von der Terminkonflikt-Prüfung
  // gebraucht, damit dort gegen DIESE Person geprüft wird und nicht gegen die aufrufende
  // (ein Super-Admin darf fremde Termine verschieben).
  const adminId = r.rows[0].admin_id;
  if (adminId === req.session.userId) return { ok: true, adminId };
  if (await isSuperAdmin(req.session.userId)) return { ok: true, adminId };
  return { ok: false, status: 403, error: 'Dieser Termin gehört einer anderen Lernbegleitung - nur Super-Admins dürfen ihn ändern' };
}

// Mehr Vortragende als so viele gibt es je Talk nicht (Obergrenze fuer die Fach-Einstellung).
const TALK_MAX_VORTRAGENDE = 4;
// Die weiteren Vortragenden einer Buchung als JSON-Liste (nach Einladung sortiert, ohne Absagen) -
// fuer alle Listen, die eine Buchung zeigen. Sie stehen bewusst NICHT in "invitees": dort stehen
// die Zuhoerenden, und daran haengen Zaehlungen und Anzeigen, die von weiteren Vortragenden nichts
// wissen muessen.
const TALK_MITVORTRAG_JSON = `COALESCE((SELECT json_agg(json_build_object(
    'id', ci.id, 'userId', cu.id, 'username', cu.username, 'status', ci.status,
    'attendedStatus', ci.attended_status, 'pokale', ci.pokale, 'qualityEmoji', ci.quality_emoji) ORDER BY ci.id)
  FROM talking_invitations ci JOIN users cu ON cu.id = ci.listener_id
  WHERE ci.session_id = ts.id AND ci.rolle = 'vortrag' AND ci.status <> 'abgelehnt'), '[]')`;

// Grenzen je Talk fuer den Slot: eigene des Termins (anderes Format, 2026-12-03), sonst die
// Fach-Einstellung - mit den Standardwerten als Rueckfall.
async function talkGrenzen(q, slotId) {
  const r = await q.query(`
    SELECT COALESCE(sl.min_vortragende, sub.talk_min_vortragende, 1) AS "minV",
           COALESCE(sl.max_vortragende, sub.talk_max_vortragende, 2) AS "maxV",
           COALESCE(sl.min_zuhoerende, sub.talk_min_zuhoerende, 2) AS "minZ",
           COALESCE(sl.max_zuhoerende, sub.talk_max_zuhoerende, 5) AS "maxZ"
    FROM talking_slots sl LEFT JOIN subjects sub ON sub.id = sl.subject_id WHERE sl.id=$1`, [slotId]);
  return r.rows[0] || { minV: 1, maxV: 2, minZ: 2, maxZ: 5 };
}

// ── Anderes Format statt "Talk" (Nutzerwunsch 2026-12-03) ──────────────────────
// Ein Talk-Termin kann anders heissen (z.B. "Checkout"). Bewertung und Rollen bleiben wie beim
// Talk; die Lernbegleitung waehlt, ob er fuer die Talk-Uebersicht des Fachs zaehlt (Vorgabe nein),
// und setzt die Zahl der Vortragenden und Zuhoerenden frei. Ein Format, das nicht zaehlt, steht
// weder in Flammen/Pflicht/Rangliste noch in den Talk-Zahlen der Halbjahr-Uebersicht (also auch
// nicht im Tool) und loest kein "Bitte neu buchen" aus - sichtbar bleibt es in Woche, Kalender, bei
// der Bewertung und (seit 2026-12-03, einblendbar) getrennt in der Halbjahr-Uebersicht (formate).
// Seit 2026-12-04 stellt die Lernbegleitung bei einem Format, das nicht zaehlt, die Hoechstzahl
// Flammen fuer Vortrag und Zuhoeren ein (flammen_vortrag/-zuhoeren, Vorgabe im Formular 2 und 0).
const FORMAT_NAME_MAX = 30;
const FORMAT_MAX_VORTRAGENDE = 10;
const FORMAT_MAX_ZUHOERENDE = 50;
// Hoechstzahl Flammen je Person bei einem Format, das nicht zaehlt (2026-12-04): 0 bis 4 - mehr
// als ein Talk-Vortrag gibt es nicht. Im Formular vorbelegt mit Vortrag 2, Zuhoeren 0.
const FORMAT_MAX_FLAMMEN = 4;
// Felder des Formats fuer jede Liste, die Termine zeigt (Alias des Slots).
const SLOT_FORMAT_FELDER = a => `${a}.bezeichnung, ${a}.zaehlt,
  ${a}.min_vortragende AS "minVortragende", ${a}.max_vortragende AS "maxVortragende",
  ${a}.min_zuhoerende AS "minZuhoerende", ${a}.max_zuhoerende AS "maxZuhoerende",
  ${a}.flammen_vortrag AS "flammenVortrag", ${a}.flammen_zuhoeren AS "flammenZuhoeren"`;
// Hoechstzahl Flammen am Termin (SQL, Alias des Slots): bei einem Format, das nicht zaehlt, die
// eingestellte, sonst die des Talks. Die Spalten sind nur dort gesetzt (talkFormatLesen) - das
// "NOT zaehlt" schuetzt trotzdem, falls einmal anders.
const SLOT_MAX_FLAMMEN_SQL = (a, vortrag) => vortrag
  ? `COALESCE(CASE WHEN NOT ${a}.zaehlt THEN ${a}.flammen_vortrag END, ${TALK_MAX_VORTRAG})`
  : `COALESCE(CASE WHEN NOT ${a}.zaehlt THEN ${a}.flammen_zuhoeren END, ${TALK_MAX_ZUHOEREN})`;
// Liest das Format aus dem Body: undefined = nicht mitgeschickt (bleibt), null = wieder ein
// normaler Talk, sonst { bezeichnung, zaehlt, minVortragende, maxVortragende, minZuhoerende,
// maxZuhoerende, flammenVortrag, flammenZuhoeren }. Ergebnis { wert } (Spaltenwerte) oder { fehler }.
// Die Flammen gelten nur, wenn es nicht zaehlt (sonst Talk-Regeln, NULL); fehlen sie (aeltere Seite),
// bleibt es bei denen des Talks.
function talkFormatLesen(f) {
  if (f === undefined) return { wert: undefined };
  if (f === null || f === false) return { wert: { bezeichnung: null, zaehlt: true, minV: null, maxV: null, minZ: null, maxZ: null, fV: null, fZ: null } };
  if (typeof f !== 'object') return { fehler: 'Ungültiges Format.' };
  const name = String(f.bezeichnung || '').trim().replace(/\s+/g, ' ');
  if (!name) return { fehler: 'Bitte eine Bezeichnung für das Format angeben (z.B. Checkout).' };
  if (name.length > FORMAT_NAME_MAX) return { fehler: `Die Bezeichnung ist zu lang (höchstens ${FORMAT_NAME_MAX} Zeichen).` };
  const zahl = v => (v === undefined || v === null || v === '') ? NaN : Number(v);
  const [minV, maxV, minZ, maxZ] = ['minVortragende', 'maxVortragende', 'minZuhoerende', 'maxZuhoerende'].map(k => zahl(f[k]));
  if (![minV, maxV, minZ, maxZ].every(Number.isInteger))
    return { fehler: 'Bitte für Vortragende und Zuhörende je „von“ und „bis“ als Zahl angeben.' };
  if (minV < 1 || maxV > FORMAT_MAX_VORTRAGENDE || minV > maxV)
    return { fehler: `Vortragende: mindestens 1, höchstens ${FORMAT_MAX_VORTRAGENDE}, und „von“ nicht über „bis“.` };
  if (minZ < 0 || maxZ > FORMAT_MAX_ZUHOERENDE || minZ > maxZ)
    return { fehler: `Zuhörende: 0 bis ${FORMAT_MAX_ZUHOERENDE}, und „von“ nicht über „bis“.` };
  const zaehlt = f.zaehlt === true;
  let fV = null, fZ = null;
  const fehlt = v => v === undefined || v === null || v === '';
  if (!zaehlt && !(fehlt(f.flammenVortrag) && fehlt(f.flammenZuhoeren))) {
    [fV, fZ] = [zahl(f.flammenVortrag), zahl(f.flammenZuhoeren)];
    if (![fV, fZ].every(n => Number.isInteger(n) && n >= 0 && n <= FORMAT_MAX_FLAMMEN))
      return { fehler: `Flammen höchstens: für Vortrag und Zuhören je 0 bis ${FORMAT_MAX_FLAMMEN}.` };
  }
  return { wert: { bezeichnung: name, zaehlt, minV, maxV, minZ, maxZ, fV, fZ } };
}

// Vorgegebene Auswahl für die Qualitäts-Bewertung von Mathe-Talks (Admin)
const TALKING_QUALITY_EMOJIS = ['🤩','🌟','👍','🙂','🤔','💡','🎯','🔥'];
// Tri-State statt Boolean, damit "nicht teilgenommen" von "noch nicht bewertet" unterscheidbar ist.
const TALKING_STATUS_VALUES = ['ausstehend', 'erledigt', 'nicht_erledigt'];
// Hoechstzahl Flammen je Person und Talk: Vortrag 4 (seit 2026-10-14, vorher 3) - fuer die
// buchende Person und Mit-Vortragende gleich -, Zuhoeren 2. Dieselben Werte stehen in
// public/js/talks.js (TALK_MAX_*) und im Arbeitsstaende-Tool (TALK_MAX_* in arbeitsstaende_data.py).
const TALK_MAX_VORTRAG = 4;
const TALK_MAX_ZUHOEREN = 2;
// Ergebnis einer Talk-Bewertung (Nutzerwunsch 2026-10-14, wie bei den LZK): Flammen heissen
// "hat stattgefunden". Wer Flammen vergibt und den Status auf "ausstehend" laesst, meint
// "erledigt"; "ausstehend" und "nicht_erledigt" tragen keine Flammen. Vorher blieb so ein
// Talk auf "ausstehend" stehen - die Flammen zaehlten nirgends, und die Soll-Uebersicht
// zeigte ihn als angemeldet statt erledigt. Deckel: der Vortrag; Zuhoeren deckelt die Abfrage.
function talkErgebnis(status, pokale) {
  let pk = Math.min(TALK_MAX_VORTRAG, Math.max(0, parseInt(pokale) || 0));
  const st = (pk > 0 && status === 'ausstehend') ? 'erledigt' : status;
  if (st !== 'erledigt') pk = 0;
  return { status: st, pokale: pk };
}
// Kommt ein Feld im Body mit? (undefined zaehlt nicht - wie lzkErgebnis)
const talkFeldMit = (body, k) => Object.prototype.hasOwnProperty.call(body, k) && body[k] !== undefined;
// Zaehlt ein Zuhoeren fuer Flammen und Pflicht? Wer zugesagt hat - oder nachweislich da war,
// also von der Lernbegleitung als "hat stattgefunden" bewertet, auch ohne Antwort auf die
// Einladung (2026-10-14; vorher bekam so jemand die Flammen nicht, obwohl Soll- und
// Halbjahr-Uebersicht den Talk zaehlten). Ein ✗ ohne Zusage zaehlt nicht - verabredet war nichts.
const talkZuhoerenZaehlt = i => i.status === 'angenommen' || i.attendedStatus === 'erledigt';

// Pokale-Gesamtcount für Mathe-Talks: Pflicht (1. Vortrag, erste 2 Zuhör-Termine
// je Halbjahr) zählt immer zum Max, auch wenn noch nicht wahrgenommen. Zusatz/Bonus
// (beliebig viele weitere Vorträge/Zuhör-Termine) zählt nur zum Max, wenn tatsächlich
// angemeldet. Von /api/talking-sessions/mine und /api/leaderboard gemeinsam genutzt,
// damit "Meine Pokale" und die Rangliste nie auseinanderlaufen.
// targetsFor: (halbjahr) => { pflichtP, pflichtZ } - seit 2026-09-04 können die Vorgaben je
// Halbjahr abweichen (subject_halbjahr_targets), deshalb keine festen Zahlen mehr.
function computeTalkingTrophies(halbjahre, presenting, listening, targetsFor) {
  const resolve = typeof targetsFor === 'function' ? targetsFor : () => ({});
  let earned = 0, max = 0;
  const byHalbjahr = {};
  halbjahre.forEach(hj => {
    const t = resolve(hj) || {};
    const pflichtP = t.pflichtP == null ? 1 : t.pflichtP;
    const pflichtZ = t.pflichtZ == null ? 2 : t.pflichtZ;
    let hjEarned = 0, hjMax = 0;
    const myPresenting = presenting.filter(s => s.halbjahr === hj).sort((a, b) => new Date(a.datum) - new Date(b.datum));
    const myListening = listening.filter(i => i.halbjahr === hj).sort((a, b) => new Date(a.datum) - new Date(b.datum));
    for (let i = 0; i < pflichtP; i++) { // Pflicht-Vorträge zählen immer zum Max, auch wenn noch nicht wahrgenommen
      hjMax += TALK_MAX_VORTRAG;
      const s = myPresenting[i];
      if (s && s.presentedStatus === 'erledigt') hjEarned += s.pokale || 0;
    }
    myPresenting.slice(pflichtP).forEach(s => { // beliebig viele Zusatz-Vorträge, nur wenn angemeldet
      hjMax += TALK_MAX_VORTRAG;
      if (s.presentedStatus === 'erledigt') hjEarned += s.pokale || 0;
    });
    for (let i = 0; i < pflichtZ; i++) { // Pflicht-Zuhör-Termine zählen immer zum Max
      hjMax += TALK_MAX_ZUHOEREN;
      const iv = myListening[i];
      if (iv && iv.attendedStatus === 'erledigt') hjEarned += iv.pokale || 0;
    }
    myListening.slice(pflichtZ).forEach(iv => {
      hjMax += TALK_MAX_ZUHOEREN;
      if (iv.attendedStatus === 'erledigt') hjEarned += iv.pokale || 0;
    });
    byHalbjahr[hj] = { earned: hjEarned, max: hjMax };
    earned += hjEarned; max += hjMax;
  });
  return { earned, max, byHalbjahr };
}

// ── Überschneidungsschutz für Mathe-Termine (Talks + Input) ────────────────────
// uhrzeit wird als "HH:MM" interpretiert. Nicht parsebare Zeiten (alte Freitext-Slots)
// werden vom Konflikt-Check ausgenommen (Zeit unbekannt -> nicht blockieren).
function parseUhrzeitMin(uhrzeit) {
  const m = String(uhrzeit || '').match(/(\d{1,2}):(\d{2})/);
  if (!m) return null;
  const h = parseInt(m[1], 10), min = parseInt(m[2], 10);
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}

// Alle Zeitfenster, die eine Person schon belegt: eigene Buchungen (Talk halten / Input)
// + Zuhör-Einladungen mit Status 'eingeladen' ODER 'angenommen' - eine nur eingeladene, noch
// unbeantwortete Person soll trotzdem nirgends sonst zugewiesen werden können. Eine offene
// Anfrage ('angefragt') belegt dagegen NICHTS: erst die Zusage der Lernbegleitung macht daraus
// einen Termin, vorher soll sie andere Buchungen nicht blockieren.
// datum als YYYY-MM-DD-Text (to_char) gegen Zeitzonen-Verschiebung.
async function studentOccupiedIntervals(uid, excludeSlotId) {
  const r = await pool.query(`
    SELECT sl.id AS slot_id, to_char(sl.datum,'YYYY-MM-DD') AS datum, sl.uhrzeit, sl.dauer
    FROM talking_sessions ts JOIN talking_slots sl ON sl.id = ts.slot_id
    WHERE ts.presenter_id = $1 AND sl.ausfall IS NULL
    UNION
    SELECT sl.id AS slot_id, to_char(sl.datum,'YYYY-MM-DD') AS datum, sl.uhrzeit, sl.dauer
    FROM talking_invitations ti
    JOIN talking_sessions ts ON ts.id = ti.session_id
    JOIN talking_slots sl ON sl.id = ts.slot_id
    WHERE ti.listener_id = $1 AND ti.status IN ('eingeladen','angenommen') AND sl.ausfall IS NULL
  `, [uid]);
  return r.rows
    .filter(row => row.slot_id !== excludeSlotId)
    .map(row => ({ datum: row.datum, start: parseUhrzeitMin(row.uhrzeit), dauer: row.dauer || 45 }))
    .filter(row => row.start !== null);
}

// ── Veranstaltungen (Nutzerwunsch 2026-11-18) ──────────────────────────────────
// Zeitfenster einer Veranstaltung an jedem ihrer Tage in Minuten, [von, bis); ohne Zeiten der
// ganze Tag. Dieselbe Regel steht als vstFenster/vstTrifft in public/js/veranstaltungen.js.
function veranstaltungFenster(v) {
  const von = parseUhrzeitMin(v.von), bis = parseUhrzeitMin(v.bis);
  return (von === null || bis === null) ? [0, 24 * 60] : [von, bis];
}
// Beruehrt die Veranstaltung [start, start+dauer)? Ohne Uhrzeit (start null) nur eine ganztaegige.
function veranstaltungTrifft(v, start, dauer) {
  const [a, b] = veranstaltungFenster(v);
  if (start === null) return a === 0 && b === 24 * 60;
  return start < b && a < start + dauer;
}
// Eine Veranstaltung FUER DIE GANZE GRUPPE an dem Tag in dieser Zeit? Dann wird dort nichts
// angelegt (Nutzerwunsch 2026-11-18). null oder die Veranstaltung.
async function veranstaltungFuerAlle(klasse, datum, uhrzeit, dauer) {
  const r = await pool.query(`SELECT id, titel, von, bis FROM veranstaltungen
    WHERE klasse=$1 AND $2::date BETWEEN datum_von AND datum_bis AND alle ORDER BY id`, [klasse, datum]);
  const start = parseUhrzeitMin(uhrzeit);
  return r.rows.find(v => veranstaltungTrifft(v, start, dauer || 45)) || null;
}
// Hat die Person an dem Tag in dieser Zeit eine Veranstaltung (ganze Gruppe oder sie steht auf
// der Liste)? null oder die Veranstaltung.
async function veranstaltungFuerPerson(uid, klasse, datum, start, dauer) {
  const r = await pool.query(`SELECT v.id, v.titel, v.von, v.bis FROM veranstaltungen v
    WHERE v.klasse=$1 AND $2::date BETWEEN v.datum_von AND v.datum_bis
      AND (v.alle OR EXISTS (SELECT 1 FROM veranstaltung_personen vp WHERE vp.veranstaltung_id = v.id AND vp.user_id = $3))
    ORDER BY v.id`, [klasse, datum, uid]);
  return r.rows.find(v => veranstaltungTrifft(v, start, dauer)) || null;
}
const tagKurz = iso => `${String(iso).slice(8, 10)}.${String(iso).slice(5, 7)}.`;

// Zeitkonflikt einer Person mit einem Slot: null = frei, sonst ein Objekt - { veranstaltung:
// 'ILePs' }, wenn sie in der Zeit eine Veranstaltung hat (seit 2026-11-18), { veranstaltung: null }
// bei einem anderen Termin. Die Aufrufer pruefen weiter nur auf "wahr"; konfliktText() macht
// daraus die Meldung. Slots ohne parsebare Uhrzeit kollidieren nur mit einer ganztaegigen
// Veranstaltung, nie mit Terminen.
async function hasScheduleConflict(uid, slotId) {
  const t = await pool.query(
    `SELECT to_char(datum,'YYYY-MM-DD') AS datum, uhrzeit, dauer, klasse, ausfall FROM talking_slots WHERE id=$1`, [slotId]);
  if (!t.rows.length) return null;
  // Faellt der Termin aus (Lernbegleitung krank, 2026-11-19), kommt niemand mehr dazu - jeder Weg
  // hinein (buchen, mitmachen, zusagen, einladen, einteilen) laeuft durch diese Pruefung.
  if (t.rows[0].ausfall) return { ausfall: true, veranstaltung: null };
  const start = parseUhrzeitMin(t.rows[0].uhrzeit);
  const dauer = t.rows[0].dauer || 45;
  const datum = t.rows[0].datum;
  const v = await veranstaltungFuerPerson(uid, t.rows[0].klasse, datum, start, dauer);
  if (v) return { veranstaltung: v.titel };
  if (start === null) return null;
  const occ = await studentOccupiedIntervals(uid, slotId);
  return occ.some(o => o.datum === datum && start < o.start + o.dauer && o.start < start + dauer)
    ? { veranstaltung: null } : null;
}
// Meldung zu einem Zeitkonflikt: bei einer Veranstaltung ihr Name, sonst der bisherige Text.
// wer: undefined = "du", ein Name = diese Person, '' = ohne (fuer Listen "ada: ...").
function konfliktText(k, sonst, wer) {
  if (k && k.ausfall) return wer === '' ? 'der Termin fällt aus – die Lernbegleitung ist krank' : 'Dieser Termin fällt aus – die Lernbegleitung ist krank.';
  if (!k || !k.veranstaltung) return sonst;
  if (wer === '') return `📌 in dieser Zeit bei „${k.veranstaltung}“`;
  return `📌 In dieser Zeit ${wer ? 'ist ' + wer : 'bist du'} bei „${k.veranstaltung}“.`;
}

// Räumt eine Session weg, an der niemand mehr hängt: keine vortragende Person und keine
// eingetragene Person. Sonst bliebe z.B. nach einer abgelehnten Anfrage eine leere Session
// stehen und der Termin sähe für alle "gebucht" aus, obwohl niemand ihn hat.
async function dropEmptySession(sessionId) {
  if (!sessionId) return;
  await pool.query(
    `DELETE FROM talking_sessions ts
      WHERE ts.id=$1 AND ts.presenter_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM talking_invitations ti WHERE ti.session_id = ts.id)`,
    [sessionId]
  );
}

// ── "Bitte neu buchen" (Wunsch einer Kollegin, 2026-11-25) ─────────────────────
// Beim Stornieren eines Talks (auch "Termin loeschen" unter "Noch zu bewerten") und beim 🤒 kann
// die Lernbegleitung einzelnen Beteiligten mitgeben: "Bitte naechstmoeglichen Alternativtermin
// buchen". Die Person sieht es einmal als Fenster und bis dahin oben in Meine Woche; die
// Lernbegleitung sieht offene im Talks-Reiter. Nur Talks - Fachbueros stornieren ohne (Wahl des Users).
// Erledigt ist die Aufforderung, sobald die Person im Fach wieder in einem Talk dabei ist, in dem
// sie beim Auffordern noch nicht war (schon_dabei). Das wird beim LESEN berechnet und nicht
// gespeichert: Wer die neue Buchung wieder loest, hat die Aufforderung wieder - und keine der
// vielen Wege in einen Talk (buchen, zusagen, einteilen, tauschen ...) muss daran denken.
// Mit dem Halbjahr des weggefallenen Talks laeuft sie ab; die Lernbegleitung kann sie zuruecknehmen.
//
// Talks (nicht ausgefallen) im Fach der Aufforderung a, in denen die Person gerade dabei ist: sie
// bucht selbst, traegt zugesagt mit vor oder - bei rolle 'zuhoeren' - ist zugesagt dabei. Offene
// Einladungen und Absagen zaehlen nicht (dieselbe Regel wie ueberall: angenommen oder bewertet).
// Ein anderes Format, das nicht zaehlt (2026-12-03), erledigt keine Aufforderung.
const NACHBUCHEN_DABEI_SQL = a => `
  SELECT ts.id FROM talking_sessions ts JOIN talking_slots sl ON sl.id = ts.slot_id
  WHERE sl.typ = 'talk' AND sl.klasse = ${a}.klasse AND sl.subject_id IS NOT DISTINCT FROM ${a}.subject_id
    AND sl.ausfall IS NULL AND sl.zaehlt
    AND (ts.presenter_id = ${a}.user_id OR EXISTS (
      SELECT 1 FROM talking_invitations di WHERE di.session_id = ts.id AND di.listener_id = ${a}.user_id
        AND di.status <> 'abgelehnt' AND (di.status = 'angenommen' OR di.attended_status <> 'ausstehend')
        AND (${a}.rolle = 'zuhoeren' OR di.rolle = 'vortrag')))`;
// Was eine Aufforderung ueber den weggefallenen Talk wissen muss (Aliase sl/ts).
const NACHBUCHEN_TERMIN_FELDER = `sl.id AS "slotId", sl.klasse, sl.typ, sl.subject_id AS "subjectId",
  to_char(sl.datum,'YYYY-MM-DD') AS datum, sl.uhrzeit, sl.halbjahr, ts.id AS "sessionId", ts.thema, sl.zaehlt`;

// Wen die Lernbegleitung auffordern darf: wer in der Buchung steht (buchende Person, Mit-Vortragende,
// Zuhoerende - ohne Absagen), mit der Rolle, die die Person dort hatte. ids = gewuenschte user-ids.
// VOR dem Loeschen aufrufen - danach sind die Einladungen weg.
async function nachbuchenPersonen(db, t, ids) {
  const gewuenscht = new Set((Array.isArray(ids) ? ids : []).map(Number).filter(Number.isInteger));
  // Ein anderes Format, das nicht zaehlt (2026-12-03): niemand muss dafuer neu buchen.
  if (!gewuenscht.size || !t.sessionId || (t.typ || 'talk') !== 'talk' || t.zaehlt === false) return [];
  const r = await db.query(`
    SELECT presenter_id AS uid, 'vortrag'::text AS rolle FROM talking_sessions WHERE id=$1 AND presenter_id IS NOT NULL
    UNION ALL
    SELECT listener_id, CASE WHEN rolle = 'vortrag' THEN 'vortrag' ELSE 'zuhoeren' END
    FROM talking_invitations WHERE session_id=$1 AND status <> 'abgelehnt'`, [t.sessionId]);
  return r.rows.filter(x => gewuenscht.has(x.uid));
}

// Aufforderungen anlegen (in der Transaktion des Stornierens). t = NACHBUCHEN_TERMIN_FELDER,
// personen = [{uid, rolle}], anlass 'storniert' | 'entschuldigt'. Eine neue Aufforderung ersetzt
// eine aeltere derselben Person im selben Fach und in derselben Rolle.
// Erst NACH dem Austragen/Loeschen aufrufen: sonst stuende der weggefallene Talk in schon_dabei,
// und ein Wiedereintragen dort zaehlte nicht als erledigt.
async function nachbuchenAnlegen(db, t, personen, anlass, adminId) {
  if (t.zaehlt === false) return;   // anderes Format, das nicht zaehlt (2026-12-03)
  for (const x of personen) {
    await db.query(`DELETE FROM talk_nachbuchen WHERE klasse=$1 AND user_id=$2 AND subject_id IS NOT DISTINCT FROM $3 AND rolle=$4`,
      [t.klasse, x.uid, t.subjectId, x.rolle]);
    await db.query(`
      INSERT INTO talk_nachbuchen (klasse, user_id, subject_id, rolle, anlass, thema, datum, uhrzeit, halbjahr, admin_id, schon_dabei)
      SELECT a.klasse, a.user_id, a.subject_id, a.rolle, $5, $6, $7::date, $8, $9, $10, ARRAY(${NACHBUCHEN_DABEI_SQL('a')})
      FROM (SELECT $1::text AS klasse, $2::int AS user_id, $3::int AS subject_id, $4::text AS rolle) a`,
      [t.klasse, x.uid, t.subjectId, x.rolle, anlass, t.thema || '', t.datum, t.uhrzeit || '', t.halbjahr || null, adminId]);
  }
}

// Offene Aufforderungen des Tandems - je Person (uid) oder je Fach (subjectKey). Passive
// Schueler:innen fallen heraus, abgelaufene Halbjahre auch.
async function offeneNachbuchen(klasse, { uid = null, subjectKey = null } = {}) {
  const r = await pool.query(`
    SELECT a.id, a.user_id AS "userId", u.username, a.subject_id AS "subjectId", a.rolle, a.anlass, a.thema,
           to_char(a.datum,'YYYY-MM-DD') AS datum, a.uhrzeit, a.gesehen_am IS NOT NULL AS gesehen,
           to_char(a.created_at,'YYYY-MM-DD') AS seit
    FROM talk_nachbuchen a JOIN users u ON u.id = a.user_id
    WHERE a.klasse = $1 AND u.aktiv = true
      AND ($2::int IS NULL OR a.user_id = $2)
      AND ($3::text IS NULL OR a.subject_id = (SELECT id FROM subjects WHERE key = $3))
      AND (a.halbjahr IS NULL OR a.halbjahr >= $4)
      AND NOT EXISTS (${NACHBUCHEN_DABEI_SQL('a')} AND ts.id <> ALL(a.schon_dabei))
    ORDER BY a.created_at, a.id`, [klasse, uid, subjectKey, halbjahrForDate(new Date())]);
  return r.rows;
}

// Weist einer bestehenden Session mehrere Schüler:innen zu (Admin-Zuweisung bei Input, seit 2026-08-06).
// Prüft je Person auf Terminkonflikt (global über alle Fächer/Typen) und gibt zurück, wer angenommen wurde
// bzw. wegen Konflikt ausgelassen wurde (Person + Grund) - für Feedback im Admin-UI.
async function assignStudentsToSlot(klasse, slotId, studentIds) {
  const ids = [...new Set((Array.isArray(studentIds) ? studentIds : []).map(Number))].filter(Boolean);
  const validStudents = ids.length ? await pool.query(
    'SELECT id, username FROM users WHERE id = ANY($1) AND role=$2 AND klasse=$3',
    [ids, 'student', klasse]
  ) : { rows: [] };
  const byId = {};
  validStudents.rows.forEach(u => { byId[u.id] = u.username; });
  const conflicts = [];
  const okIds = [];
  for (const id of ids) {
    if (!byId[id]) continue; // ungültige/fremde ID wird stillschweigend übersprungen
    const k = await hasScheduleConflict(id, slotId);
    if (k) {
      conflicts.push({ userId: id, username: byId[id], reason: konfliktText(k, 'Zeitkonflikt: bereits ein anderer Termin zu dieser Uhrzeit', '') });
    } else {
      okIds.push(id);
    }
  }
  return { okIds, conflicts };
}

// Schuljahr 01.08.-31.07., Format "<StartJJ><EndJJ>_<1|2>" (Aug-Jan -> _1, Feb-Jul -> _2).
// Server-Pendant zu currentHalbjahrGuess() im Frontend. Argument: Date oder 'YYYY-MM-DD'.
function halbjahrForDate(d) {
  const dt = (d instanceof Date) ? d : new Date(String(d) + 'T00:00:00');
  if (isNaN(dt)) return null;
  const m = dt.getMonth() + 1, y = dt.getFullYear();
  let startYear, sem;
  if (m >= 8) { startYear = y; sem = 1; }
  else if (m === 1) { startYear = y - 1; sem = 1; }
  else { startYear = y - 1; sem = 2; }
  return String(startYear).slice(-2) + String(startYear + 1).slice(-2) + '_' + sem;
}

// Ein Halbjahr zählt für eine Person nur, wenn ihr Account damals schon existierte UND noch
// nicht passiv gesetzt war (2026-09-04). Das Format "<StartJJ><EndJJ>_<1|2>" sortiert
// lexikografisch korrekt ("2526_2" < "2627_1" < "2627_2"), deshalb reichen String-Vergleiche.
// Das Halbjahr des Passiv-Setzens zählt noch mit - erst ab dem Folgehalbjahr ist Schluss.
function halbjahrCountsForUser(hj, createdAt, passivSeit) {
  if (!hj) return false;
  const first = halbjahrForDate(createdAt);
  if (first && hj < first) return false;
  const last = halbjahrForDate(passivSeit);
  if (last && hj > last) return false;
  return true;
}

// Vorgaben je Fach+Halbjahr auflösen: Zeile aus subject_halbjahr_targets, sonst Fach-Standard.
// `overrides` = Zeilen aus subject_halbjahr_targets (subject_id, halbjahr, ...).
function buildTargetsResolver(subjectRow, overrides) {
  const byHj = {};
  (overrides || []).forEach(o => {
    if (Number(o.subject_id) !== Number(subjectRow.id)) return;
    byHj[o.halbjahr] = { pflichtP: o.pflicht_praesentieren, pflichtZ: o.pflicht_zuhoeren };
  });
  const std = { pflichtP: subjectRow.pflichtP, pflichtZ: subjectRow.pflichtZ };
  return (hj) => byHj[hj] || std;
}

// ── Auth ──────────────────────────────────────────────────────────────────────
app.post('/api/login', async (req, res) => {
  try {
    const { username, password } = req.body;
    const r = await pool.query('SELECT * FROM users WHERE username=$1', [(username||'').trim().toLowerCase()]);
    const user = r.rows[0];
    if (!user || !await bcrypt.compare(password||'', user.password_hash))
      return res.status(401).json({ error: 'Benutzername oder Passwort falsch' });
    Object.assign(req.session, {
      userId: user.id, username: user.username,
      klasse: user.klasse, role: user.role
    });
    res.json({ ok: true, userId: user.id, username: user.username, klasse: user.klasse, role: user.role, mustChangePassword: user.must_change_password, defaultSubjectId: user.default_subject_id, superAdmin: !!user.super_admin });
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

app.post('/api/logout', (req, res) => {
  req.session.destroy(() => res.json({ ok: true }));
});

app.get('/api/me', async (req, res) => {
  if (!req.session.userId) return res.json({ loggedIn: false });
  const kr = await pool.query('SELECT kurs, default_subject_id AS "defaultSubjectId", super_admin AS "superAdmin" FROM users WHERE id=$1', [req.session.userId]).catch(() => ({ rows: [] }));
  // Kursung je Fach - seit dem Fächer-System hat jede Person pro Fach einen eigenen
  // E/G-Wert. users.kurs bleibt der gespiegelte MATHE-Wert (davon lebt die
  // Lerntheken-Logik) und wird weiterhin als `kurs` mitgeliefert.
  const skr = await pool.query(`
    SELECT s.key, usk.kurs FROM user_subject_kurs usk JOIN subjects s ON s.id = usk.subject_id
    WHERE usk.user_id = $1
  `, [req.session.userId]).catch(() => ({ rows: [] }));
  const subjectKurs = {};
  skr.rows.forEach(r => { subjectKurs[r.key] = r.kurs; });
  res.json({
    loggedIn: true, userId: req.session.userId,
    username: req.session.username, klasse: req.session.klasse, role: req.session.role,
    kurs: kr.rows[0]?.kurs || 'E',
    subjectKurs,
    defaultSubjectId: kr.rows[0]?.defaultSubjectId ?? null,
    superAdmin: !!kr.rows[0]?.superAdmin
  });
});

// Admin wählt ihr/sein "Standard-Fach" - steht danach in Übersichten (Halbjahr-Übersicht etc.) zuerst.
// Nur Super-Admins wählen ihr Fach selbst; bei normalen Admins legt es ein Super-Admin fest.
app.post('/api/set-default-subject', requireSuperAdmin, async (req, res) => {
  try {
    const { subjectId } = req.body;
    if (subjectId != null) {
      const check = await pool.query('SELECT id FROM subjects WHERE id=$1', [subjectId]);
      if (!check.rows.length) return res.status(400).json({ error: 'Ungültiges Fach' });
    }
    await pool.query('UPDATE users SET default_subject_id=$1 WHERE id=$2', [subjectId ?? null, req.session.userId]);
    res.json({ ok: true });
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

app.post('/api/change-password', requireLogin, async (req, res) => {
  try {
    const { oldPassword, newPassword } = req.body;
    if (!newPassword || newPassword.length < 6)
      return res.status(400).json({ error: 'Passwort mind. 6 Zeichen' });
    const r = await pool.query('SELECT * FROM users WHERE id=$1', [req.session.userId]);
    const user = r.rows[0];
    if (!await bcrypt.compare(oldPassword||'', user.password_hash))
      return res.status(401).json({ error: 'Altes Passwort falsch' });
    await pool.query('UPDATE users SET password_hash=$1, must_change_password=FALSE WHERE id=$2',
      [await bcrypt.hash(newPassword, 10), req.session.userId]);
    res.json({ ok: true });
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

// ── Progress ──────────────────────────────────────────────────────────────────
app.get('/api/progress', requireLogin, async (req, res) => {
  try {
    const r = await pool.query('SELECT key, value FROM progress WHERE user_id=$1', [req.session.userId]);
    const out = {};
    r.rows.forEach(row => { out[row.key] = row.value; });
    res.json(out);
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

app.post('/api/progress', requireLogin, async (req, res) => {
  try {
    const { key, value } = req.body;
    if (!key) return res.status(400).json({ error: 'key fehlt' });
    const uid = req.session.userId;
    // Nur echte Stations-Done-Sets tracken: Wert ist ein Array, kein _abgabe_- und kein _iN-Key
    // (spiegelt den Filter aus /api/leaderboard).
    const isDoneSet = /^\[/.test(String(value).trim()) && !key.includes('_abgabe_') && !/_i\d+$/.test(key);
    let oldIds = [];
    if (isDoneSet) {
      const prev = await pool.query('SELECT value FROM progress WHERE user_id=$1 AND key=$2', [uid, key]);
      if (prev.rows.length) { try { const a = JSON.parse(prev.rows[0].value); if (Array.isArray(a)) oldIds = a; } catch {} }
    }
    await pool.query(`
      INSERT INTO progress (user_id, key, value, updated_at)
      VALUES ($1, $2, $3, NOW())
      ON CONFLICT (user_id, key) DO UPDATE
      SET value=$3, updated_at=NOW()
    `, [uid, key, String(value)]);
    // Neu hinzugekommene Stationen mit Zeitstempel protokollieren (best-effort - darf das
    // Speichern nie blockieren). Halbjahr wird bei der Auswertung aus completed_at abgeleitet.
    if (isDoneSet) {
      try {
        let newIds = [];
        try { const a = JSON.parse(String(value)); if (Array.isArray(a)) newIds = a; } catch {}
        const oldSet = new Set(oldIds.map(Number));
        const added = [...new Set(newIds.map(Number))].filter(id => Number.isFinite(id) && !oldSet.has(id));
        for (const sid of added) {
          await pool.query(
            `INSERT INTO station_events (user_id, progress_key, station_id) VALUES ($1,$2,$3)
             ON CONFLICT (user_id, progress_key, station_id) DO NOTHING`,
            [uid, key, sid]
          );
        }
      } catch(e) { /* Logging-Fehler bewusst ignorieren - Fortschritt ist gespeichert */ }
    }
    res.json({ ok: true });
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

// ── Stations (JSON-file-based) ────────────────────────────────────────────────
const STATIONS_DIR = path.join(__dirname, 'public', 'lerntheken', 'stations');

function parseJSONFile(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8').replace(/^﻿/, ''));
  } catch(e) {
    console.warn(`⚠ JSON-Fehler in ${filePath}: ${e.message}`);
    return null;
  }
}

function readStationsDir(lernthekeId) {
  const dir = path.join(STATIONS_DIR, lernthekeId);
  if (!fs.existsSync(dir)) return null;
  const config = parseJSONFile(path.join(dir, '_config.json'));
  if (!config) return null;
  const stations = fs.readdirSync(dir)
    .filter(f => f.endsWith('.json') && f !== '_config.json')
    .map(f => parseJSONFile(path.join(dir, f)))
    .filter(s => s && typeof s.id === 'number')
    .sort((a, b) => a.id - b.id);
  return { ...config, stations };
}

function replaceJsConstant(html, varName, newValue) {
  // Support const, let, and var declarations
  let marker = '', idx = -1;
  for (const kw of ['const', 'let', 'var']) {
    const m = `${kw} ${varName}=`;
    const i = html.indexOf(m);
    if (i !== -1 && (idx === -1 || i < idx)) { idx = i; marker = m; }
  }
  if (idx === -1) return html;
  const after = html.slice(idx + marker.length);
  const opener = after[0];
  if (opener !== '[' && opener !== '{') {
    // number / bool – replace until ;
    const end = after.search(/[;\s]/);
    return html.slice(0, idx + marker.length) + newValue + after.slice(end);
  }
  const closer = opener === '[' ? ']' : '}';
  let depth = 0, inStr = false, strChar = '', esc = false, end = 0;
  for (let i = 0; i < after.length; i++) {
    const c = after[i];
    if (esc) { esc = false; continue; }
    if (inStr) { if (c === '\\') { esc = true; continue; } if (c === strChar) inStr = false; }
    else { if (c === '"' || c === "'") { inStr = true; strChar = c; } else if (c === opener) depth++; else if (c === closer) { depth--; if (depth === 0) { end = i; break; } } }
  }
  return html.slice(0, idx + marker.length) + newValue + after.slice(end + 1);
}

// GET /api/stations/:lerntheke – serve station data from JSON files
app.get('/api/stations/:lerntheke', requireLogin, (req, res) => {
  const data = readStationsDir(req.params.lerntheke);
  if (!data) return res.status(404).json({ error: 'Nicht gefunden' });
  res.json(data);
});

// GET /api/stations/:lerntheke/:id – serve single station content
app.get('/api/stations/:lerntheke/:id', requireLogin, (req, res) => {
  const data = readStationsDir(req.params.lerntheke);
  if (!data) return res.status(404).json({ error: 'Nicht gefunden' });
  const st = data.stations.find(s => s.id === Number(req.params.id));
  if (!st) return res.status(404).json({ error: 'Station nicht gefunden' });
  res.json(st);
});

// POST /api/admin/sync-stations/:lerntheke – write JSON files back into HTML
app.post('/api/admin/sync-stations/:lerntheke', requireAdmin, async (req, res) => {
  try {
    const id = req.params.lerntheke;
    const data = readStationsDir(id);
    if (!data) return res.status(404).json({ error: 'Stations-Ordner nicht gefunden' });

    const htmlPath = path.join(__dirname, 'public', 'lerntheken', `${id}.html`);
    if (!fs.existsSync(htmlPath)) return res.status(404).json({ error: 'HTML-Datei nicht gefunden' });

    // Build dense arrays indexed by station id
    const maxId = data.stations.reduce((m, s) => Math.max(m, s.id), -1);
    const meta    = Array(maxId + 1).fill(null);
    const content = Array(maxId + 1).fill(null);
    data.stations.forEach(s => {
      const { task_html, sol_html, ...m } = s;
      meta[s.id]    = m;
      content[s.id] = { task_html: task_html || '', sol_html: sol_html || '', hilfen: s.hilfen || [] };
    });
    // Keep sparse array (nulls for deleted IDs) so META[id] addressing stays correct
    const metaClean    = meta;
    const contentClean = content;

    // Update GROUPS totals from actual station counts
    const groups = JSON.parse(JSON.stringify(data.groups));
    Object.keys(groups).forEach(g => {
      groups[g].total = data.stations.filter(s => s.group === g).length;
    });

    let html = fs.readFileSync(htmlPath, 'utf8');
    html = replaceJsConstant(html, 'TOTAL',   String(metaClean.length));
    html = replaceJsConstant(html, 'GROUPS',  JSON.stringify(groups));
    html = replaceJsConstant(html, 'META',    JSON.stringify(metaClean));
    html = replaceJsConstant(html, 'CONTENT', '[]');
    if (data.hilfen && data.hilfen.length) {
      html = replaceJsConstant(html, 'HILFEN', JSON.stringify(data.hilfen));
    }

    fs.writeFileSync(htmlPath, html, 'utf8');
    delete ltMetaCache[id]; // invalidate metadata cache

    // ── Orphan cleanup: remove progress for deleted station IDs ──────────────
    const existingIds = new Set(data.stations.map(s => s.id));
    // Read KEY dynamically from the (just-updated) HTML file
    const freshHtml = fs.readFileSync(htmlPath, 'utf8');
    const ltKey = extractJSValue(freshHtml, 'KEY');

    // Get all users who have progress for this lerntheke
    const users = await pool.query(
      `SELECT user_id, value FROM progress WHERE key = $1`, [ltKey]
    );
    let cleaned = 0;
    for (const row of users.rows) {
      try {
        const doneArr = JSON.parse(row.value);
        if (!Array.isArray(doneArr)) continue;
        const filtered = doneArr.filter(stId => existingIds.has(Number(stId)));
        if (filtered.length !== doneArr.length) {
          await pool.query(
            `UPDATE progress SET value=$1, updated_at=NOW() WHERE user_id=$2 AND key=$3`,
            [JSON.stringify(filtered), row.user_id, ltKey]
          );
          cleaned++;
        }
      } catch {}
    }

    // Delete orphaned input entries (format: {ltKey}_i{stationId})
    const inputPattern = `${ltKey}_i%`;
    const inputRows = await pool.query(
      `SELECT user_id, key FROM progress WHERE key LIKE $1`, [inputPattern]
    );
    for (const row of inputRows.rows) {
      const stId = parseInt(row.key.replace(ltKey + '_i', ''), 10);
      if (!isNaN(stId) && !existingIds.has(stId)) {
        await pool.query(`DELETE FROM progress WHERE user_id=$1 AND key=$2`, [row.user_id, row.key]);
      }
    }

    res.json({ ok: true, stations: data.stations.length, progressCleaned: cleaned });
  } catch(e) { res.status(500).json({ error: e.message }); }
});

// ── Lerntheken list ───────────────────────────────────────────────────────────
app.get('/api/lerntheken', requireLogin, (req, res) => {
  const dir = path.join(__dirname, 'public', 'lerntheken');
  try {
    const files = fs.readdirSync(dir)
      .filter(f => f.endsWith('.html'))
      .map(f => ({
        id: f.replace('.html', ''),
        title: f.replace('.html', '').replace(/-/g, ' ').replace(/_/g, ' '),
        url: '/lerntheken/' + f
      }));
    res.json(files);
  } catch { res.json([]); }
});

// ── Lerntheken metadata (KEY, GROUPS, station→group map, totals) ──────────────
function extractJSValue(html, varName) {
  // Support const, let, and var declarations
  let idx = -1;
  let marker = '';
  for (const kw of ['const', 'let', 'var']) {
    const m = `${kw} ${varName}=`;
    const i = html.indexOf(m);
    if (i !== -1 && (idx === -1 || i < idx)) { idx = i; marker = m; }
  }
  if (idx === -1) return null;
  const start = idx + marker.length;
  const opener = html[start];

  // Quoted string
  if (opener === '"' || opener === "'") {
    let i = start + 1;
    while (i < html.length && html[i] !== opener) {
      if (html[i] === '\\') i++;
      i++;
    }
    return html.slice(start + 1, i);
  }

  // Array or object – bracket matching
  if (opener === '[' || opener === '{') {
    const closer = opener === '[' ? ']' : '}';
    let depth = 0, inStr = false, strChar = '', escaped = false, end = start;
    for (let i = start; i < html.length; i++) {
      const c = html[i];
      if (escaped) { escaped = false; continue; }
      if (inStr) {
        if (c === '\\') { escaped = true; continue; }
        if (c === strChar) inStr = false;
      } else {
        if (c === '"' || c === "'") { inStr = true; strChar = c; }
        else if (c === opener) depth++;
        else if (c === closer) { depth--; if (depth === 0) { end = i; break; } }
      }
    }
    try { return JSON.parse(html.slice(start, end + 1)); } catch { return null; }
  }

  // Number / boolean – read until ; or whitespace
  let end = start;
  while (end < html.length && !/[;\s]/.test(html[end])) end++;
  const raw = html.slice(start, end);
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  const n = Number(raw);
  return isNaN(n) ? null : n;
}

const ltMetaCache = {}; // cleared on server restart

function getLerntheckenMeta() {
  const dir = path.join(__dirname, 'public', 'lerntheken');
  const files = fs.readdirSync(dir).filter(f => f.endsWith('.html'));
  return files.map(f => {
    const id = f.replace('.html', '');
    if (ltMetaCache[id]) return ltMetaCache[id];
    try {
      const html = fs.readFileSync(path.join(dir, f), 'utf8');
      const key       = extractJSValue(html, 'KEY');
      const abgabeKey = extractJSValue(html, 'ABGABE_KEY');
      const total     = extractJSValue(html, 'TOTAL');
      const groups    = extractJSValue(html, 'GROUPS');
      const meta      = extractJSValue(html, 'META');
      // strip task/sol HTML from meta to keep response small (filter nulls from deleted stations)
      const stations  = (meta || []).filter(Boolean).map(s => ({ id: s.id, group: s.group, title: s.title, mandatory: s.mandatory || false }));
      const rawTitle  = (html.match(/<title>([^<]+)<\/title>/) || [])[1] || id;
      const title     = rawTitle.replace(/\s*·.*$/, '').trim(); // strip " · Jahrgangsstufe X"
      const result = { id, title, url: `/lerntheken/${f}`, key, abgabeKey, total, groups, stations };
      ltMetaCache[id] = result;
      return result;
    } catch { return null; }
  }).filter(Boolean);
}

app.get('/api/lerntheken-meta', requireLogin, (req, res) => {
  try { res.json(getLerntheckenMeta()); }
  catch(e) { res.status(500).json({ error: 'Fehler beim Lesen der Metadaten' }); }
});

// ── Admin: students ───────────────────────────────────────────────────────────
app.get('/api/admin/students', requireAdmin, async (req, res) => {
  try {
    const r = await pool.query(`
      SELECT
        u.id, u.username, u.klasse, u.created_at, u.kurs, u.aktiv,
        (SELECT json_object_agg(key, value)
         FROM progress WHERE user_id=u.id) AS all_progress,
        (SELECT json_build_object('key', key, 'updated_at', updated_at)
         FROM progress WHERE user_id=u.id
           AND key NOT SIMILAR TO '%[_]i[0-9]+'
           AND key NOT LIKE '%_abgabe_%'
         ORDER BY updated_at DESC LIMIT 1) AS last_active_info,
        (SELECT json_agg(json_build_object('gruppe',gruppe,'status',status,'notiz',notiz,'lerntheke',lerntheke))
         FROM korrektur WHERE user_id=u.id) AS korrektur,
        (SELECT json_agg(json_build_object('id',l.id,'typ',l.typ,'lerntheke',l.lerntheke,'datum',l.datum,
                                           'status',l.status,'pokale',l.pokale,'thema',l.thema,
                                           'anfrage',l.anfrage,'fach',sj.key))
         FROM lzk l LEFT JOIN subjects sj ON sj.id = l.subject_id WHERE l.user_id=u.id) AS lzk,
        (SELECT json_agg(json_build_object('lerntheke',lerntheke,'gesperrt',gesperrt,'kurs',kurs))
         FROM lerntheke_access WHERE user_id=u.id) AS access,
        (SELECT lerntheke FROM active_lerntheke WHERE user_id=u.id) AS active_lerntheke,
        (SELECT json_object_agg(s.key, usk.kurs)
         FROM user_subject_kurs usk JOIN subjects s ON s.id=usk.subject_id
         WHERE usk.user_id=u.id) AS subject_kurs
      FROM users u
      WHERE u.role='student' AND u.klasse=$1
      ORDER BY u.username
    `, [req.session.klasse]);
    res.json(r.rows.map(row => ({
      ...row,
      all_progress: safeJSON(row.all_progress)
    })));
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

app.get('/api/admin/stats', requireAdmin, async (req, res) => {
  try {
    const k = req.session.klasse;
    const total  = (await pool.query('SELECT COUNT(*) n FROM users WHERE role=$1 AND klasse=$2', ['student', k])).rows[0].n;
    const active = (await pool.query(`
      SELECT COUNT(DISTINCT u.id) n FROM users u
      JOIN progress p ON p.user_id=u.id
      WHERE u.role='student' AND u.klasse=$1
        AND p.updated_at > NOW() - INTERVAL '7 days'
    `, [k])).rows[0].n;
    res.json({ klasse: k, total: parseInt(total), active: parseInt(active) });
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

app.post('/api/admin/create-student', requireAdmin, async (req, res) => {
  try {
    const { username, password } = req.body;
    if (!username || !password) return res.status(400).json({ error: 'Fehlende Angaben' });
    if (password.length < 4) return res.status(400).json({ error: 'Passwort mind. 4 Zeichen' });
    await pool.query(
      'INSERT INTO users (username,password_hash,klasse,role) VALUES ($1,$2,$3,$4)',
      [username.trim().toLowerCase(), await bcrypt.hash(password, 10), req.session.klasse, 'student']
    );
    res.json({ ok: true });
  } catch(e) {
    if (e.code === '23505') return res.status(409).json({ error: 'Benutzername bereits vergeben' });
    res.status(500).json({ error: 'Serverfehler' });
  }
});

// Admin legt Mit-Admin für das eigene Tandem an - muss beim ersten Login das (vom anlegenden
// Admin vergebene, temporäre) Passwort selbst ändern, analog zu den initial geseedeten Accounts.
app.post('/api/admin/create-admin', requireSuperAdmin, async (req, res) => {
  try {
    const { username, password } = req.body;
    if (!username || !password) return res.status(400).json({ error: 'Fehlende Angaben' });
    if (password.length < 4) return res.status(400).json({ error: 'Passwort mind. 4 Zeichen' });
    await pool.query(
      'INSERT INTO users (username,password_hash,klasse,role,must_change_password) VALUES ($1,$2,$3,$4,$5)',
      [username.trim().toLowerCase(), await bcrypt.hash(password, 10), req.session.klasse, 'admin', true]
    );
    res.json({ ok: true });
  } catch(e) {
    if (e.code === '23505') return res.status(409).json({ error: 'Benutzername bereits vergeben' });
    res.status(500).json({ error: 'Serverfehler' });
  }
});

app.post('/api/admin/bulk-create', requireAdmin, async (req, res) => {
  try {
    const { students } = req.body;
    if (!Array.isArray(students)) return res.status(400).json({ error: 'Array erforderlich' });
    let created = 0, skipped = 0;
    for (const s of students) {
      if (!s.username || !s.password) { skipped++; continue; }
      try {
        await pool.query(
          'INSERT INTO users (username,password_hash,klasse,role) VALUES ($1,$2,$3,$4)',
          [s.username.trim().toLowerCase(), await bcrypt.hash(s.password, 10), req.session.klasse, 'student']
        );
        created++;
      } catch { skipped++; }
    }
    res.json({ ok: true, created, skipped });
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

app.post('/api/admin/reset-password', requireAdmin, async (req, res) => {
  try {
    const { userId, newPassword } = req.body;
    if (!newPassword || newPassword.length < 4)
      return res.status(400).json({ error: 'Passwort mind. 4 Zeichen' });
    const r = await pool.query(
      'UPDATE users SET password_hash=$1 WHERE id=$2 AND klasse=$3 AND role=$4',
      [await bcrypt.hash(newPassword, 10), userId, req.session.klasse, 'student']
    );
    if (!r.rowCount) return res.status(404).json({ error: 'Nicht gefunden' });
    res.json({ ok: true });
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

app.get('/api/admin/peers', requireAdmin, async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT id, username, super_admin AS "superAdmin", default_subject_id AS "defaultSubjectId"
       FROM users WHERE klasse=$1 AND role=$2 AND id != $3 ORDER BY username`,
      [req.session.klasse, 'admin', req.session.userId]
    );
    res.json(r.rows);
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

// Super-Admin legt das Fach einer anderen Lernbegleitung fest (Standard-Fach des Accounts).
app.post('/api/admin/peer/:id/default-subject', requireSuperAdmin, async (req, res) => {
  try {
    const { subjectId } = req.body;
    if (subjectId != null) {
      const check = await pool.query('SELECT id FROM subjects WHERE id=$1', [subjectId]);
      if (!check.rows.length) return res.status(400).json({ error: 'Ungültiges Fach' });
    }
    const r = await pool.query(
      'UPDATE users SET default_subject_id=$1 WHERE id=$2 AND klasse=$3 AND role=$4 RETURNING id',
      [subjectId ?? null, req.params.id, req.session.klasse, 'admin']
    );
    if (!r.rows.length) return res.status(404).json({ error: 'Nicht gefunden' });
    res.json({ ok: true });
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

// Super-Admin befördert eine andere Lernbegleitung zum Super-Admin (oder nimmt den Status
// wieder weg). Der eigene Status lässt sich nicht ändern - sonst könnte sich die letzte
// Person versehentlich selbst aussperren.
app.post('/api/admin/peer/:id/super-admin', requireSuperAdmin, async (req, res) => {
  try {
    const { superAdmin } = req.body;
    if (typeof superAdmin !== 'boolean') return res.status(400).json({ error: 'Ungültig' });
    if (Number(req.params.id) === req.session.userId)
      return res.status(400).json({ error: 'Eigener Super-Admin-Status kann nicht geändert werden' });
    const r = await pool.query(
      'UPDATE users SET super_admin=$1 WHERE id=$2 AND klasse=$3 AND role=$4 RETURNING id',
      [superAdmin, req.params.id, req.session.klasse, 'admin']
    );
    if (!r.rows.length) return res.status(404).json({ error: 'Nicht gefunden' });
    res.json({ ok: true });
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

app.post('/api/admin/reset-admin-password', requireAdmin, async (req, res) => {
  try {
    const { userId, newPassword } = req.body;
    if (!newPassword || newPassword.length < 4)
      return res.status(400).json({ error: 'Passwort mind. 4 Zeichen' });
    const r = await pool.query(
      'UPDATE users SET password_hash=$1, must_change_password=TRUE WHERE id=$2 AND klasse=$3 AND role=$4 AND id != $5',
      [await bcrypt.hash(newPassword, 10), userId, req.session.klasse, 'admin', req.session.userId]
    );
    if (!r.rowCount) return res.status(404).json({ error: 'Nicht gefunden' });
    res.json({ ok: true });
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

// Admin löscht einen Mit-Admin des eigenen Tandems - weder sich selbst noch den letzten
// verbleibenden Admin-Account (sonst wäre das Tandem ausgesperrt).
app.delete('/api/admin/peer/:id', requireSuperAdmin, async (req, res) => {
  try {
    if (Number(req.params.id) === req.session.userId)
      return res.status(400).json({ error: 'Eigener Account kann nicht gelöscht werden' });
    const countRes = await pool.query(
      'SELECT COUNT(*) n FROM users WHERE klasse=$1 AND role=$2',
      [req.session.klasse, 'admin']
    );
    if (parseInt(countRes.rows[0].n) <= 1)
      return res.status(400).json({ error: 'Letzter Admin-Account des Tandems kann nicht gelöscht werden' });
    const r = await pool.query(
      'DELETE FROM users WHERE id=$1 AND klasse=$2 AND role=$3',
      [req.params.id, req.session.klasse, 'admin']
    );
    if (!r.rowCount) return res.status(404).json({ error: 'Nicht gefunden' });
    res.json({ ok: true });
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

// Kontonamen (Alias) einer Schüler:in ändern. Ausdrücklich NUR das Namensfeld: sämtliche
// Daten hängen an users.id (Fortschritt, LZK, Korrektur, Talks/Fachbüro, Stationen,
// Flammen, Kurs-Zuordnung) - der Name wird nirgends als Referenz gespeichert. Ein
// Umbenennen lässt den kompletten Verlauf also unangetastet.
// Wichtig für die Praxis: die Person meldet sich danach mit dem NEUEN Namen an.
app.post('/api/admin/student/:id/rename', requireAdmin, async (req, res) => {
  try {
    const neu = String(req.body.username || '').trim().toLowerCase();
    if (!neu) return res.status(400).json({ error: 'Fehlende Angaben' });
    const r = await pool.query(
      'UPDATE users SET username=$1 WHERE id=$2 AND klasse=$3 AND role=$4 RETURNING id, username',
      [neu, req.params.id, req.session.klasse, 'student']
    );
    if (!r.rows.length) return res.status(404).json({ error: 'Nicht gefunden' });
    res.json({ ok: true, id: r.rows[0].id, username: r.rows[0].username });
  } catch(e) {
    if (e.code === '23505') return res.status(409).json({ error: 'Benutzername bereits vergeben' });
    res.status(500).json({ error: 'Serverfehler' });
  }
});

app.delete('/api/admin/student/:id', requireAdmin, async (req, res) => {
  try {
    const r = await pool.query(
      'DELETE FROM users WHERE id=$1 AND klasse=$2 AND role=$3',
      [req.params.id, req.session.klasse, 'student']
    );
    if (!r.rowCount) return res.status(404).json({ error: 'Nicht gefunden' });
    res.json({ ok: true });
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

// ── Helpers ───────────────────────────────────────────────────────────────────
function safeJSON(s) {
  if (!s) return {};
  if (typeof s === 'object') return s; // pg already parsed JSON columns
  try { return JSON.parse(s.replace(/^﻿/, '')); } catch { return {}; }
}


// ── Korrektur (Admin bewertet Abgaben) ───────────────────────────────────────

// Admin: get all korrektur status for a student (optionally scoped by lerntheke)
app.get('/api/admin/korrektur/:userId', requireAdmin, async (req, res) => {
  try {
    const lerntheke = req.query.lerntheke || '';
    const r = lerntheke
      ? await pool.query(
          'SELECT gruppe, status, notiz, updated_at FROM korrektur WHERE user_id=$1 AND lerntheke=$2',
          [req.params.userId, lerntheke])
      : await pool.query(
          'SELECT gruppe, status, notiz, updated_at FROM korrektur WHERE user_id=$1',
          [req.params.userId]);
    const out = {};
    r.rows.forEach(row => { out[row.gruppe] = { status: row.status, notiz: row.notiz, updated_at: row.updated_at }; });
    res.json(out);
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

// Admin: set korrektur status
app.post('/api/admin/korrektur', requireAdmin, async (req, res) => {
  try {
    const { userId, gruppe, status, notiz, lerntheke } = req.body;
    if (!userId || !gruppe || !status) return res.status(400).json({ error: 'Fehlende Angaben' });
    if (!['ausstehend','bestanden','nicht_bestanden'].includes(status))
      return res.status(400).json({ error: 'Ungültiger Status' });
    const lt = lerntheke || '';
    await pool.query(`
      INSERT INTO korrektur (user_id, gruppe, lerntheke, status, notiz, admin_id, updated_at)
      VALUES ($1, $2, $3, $4, $5, $6, NOW())
      ON CONFLICT (user_id, lerntheke, gruppe) DO UPDATE
      SET status=$4, notiz=$5, admin_id=$6, updated_at=NOW()
    `, [userId, gruppe, lt, status, notiz||'', req.session.userId]);
    res.json({ ok: true });
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

// Student: get own korrektur status (optionally scoped by lerntheke)
app.get('/api/korrektur', requireLogin, async (req, res) => {
  try {
    const lerntheke = req.query.lerntheke || '';
    const r = lerntheke
      ? await pool.query(
          'SELECT gruppe, status, notiz, lerntheke FROM korrektur WHERE user_id=$1 AND lerntheke=$2',
          [req.session.userId, lerntheke])
      : await pool.query(
          'SELECT gruppe, status, notiz, lerntheke FROM korrektur WHERE user_id=$1',
          [req.session.userId]);
    const out = {};
    r.rows.forEach(row => { out[row.gruppe] = { status: row.status, notiz: row.notiz, lerntheke: row.lerntheke }; });
    res.json(out);
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

// Student: erneut abgeben (setzt Korrekturstatus auf ausstehend)
app.post('/api/korrektur/reset', requireLogin, async (req, res) => {
  try {
    const { gruppe, lerntheke } = req.body;
    if (!gruppe) return res.status(400).json({ error: 'Fehlende Gruppe' });
    const lt = lerntheke || '';
    await pool.query(`
      INSERT INTO korrektur (user_id, gruppe, lerntheke, status, notiz, updated_at)
      VALUES ($1, $2, $3, 'ausstehend', '', NOW())
      ON CONFLICT (user_id, lerntheke, gruppe) DO UPDATE
      SET status='ausstehend', notiz='', updated_at=NOW()
    `, [req.session.userId, gruppe, lt]);
    res.json({ ok: true });
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

// ── LZK ──────────────────────────────────────────────────────────────────────

app.get('/api/subjects', requireLogin, async (req, res) => {
  try {
    const [r, ov] = await Promise.all([
      pool.query(`
        SELECT id, key, name, color, color_bg AS "colorBg", default_ort AS "defaultOrt",
               nur_zugewiesen AS "nurZugewiesen",
               default_dauer AS "defaultDauer", default_dauer_talk AS "defaultDauerTalk",
               pflicht_praesentieren AS "pflichtPraesentieren",
               pflicht_zuhoeren AS "pflichtZuhoeren",
               optional_praesentieren AS "optionalPraesentieren",
               optional_zuhoeren AS "optionalZuhoeren",
               talk_min_vortragende AS "minVortragende", talk_max_vortragende AS "maxVortragende",
               talk_min_zuhoerende AS "minZuhoerende", talk_max_zuhoerende AS "maxZuhoerende"
        FROM subjects ORDER BY id
      `),
      pool.query(`
        SELECT subject_id AS "subjectId", halbjahr,
               pflicht_praesentieren AS "pflichtPraesentieren",
               pflicht_zuhoeren AS "pflichtZuhoeren",
               optional_praesentieren AS "optionalPraesentieren",
               optional_zuhoeren AS "optionalZuhoeren"
        FROM subject_halbjahr_targets ORDER BY halbjahr
      `),
    ]);
    // Abweichende Vorgaben je Halbjahr direkt am Fach mitliefern - die Felder heißen genauso
    // wie die Fach-Standardwerte, damit das Frontend einheitlich nachschlagen kann.
    const rows = r.rows.map(s => ({ ...s, halbjahrTargets: {} }));
    const byId = {};
    rows.forEach(s => { byId[s.id] = s; });
    ov.rows.forEach(o => {
      const s = byId[o.subjectId];
      if (!s) return;
      s.halbjahrTargets[o.halbjahr] = {
        pflichtPraesentieren: o.pflichtPraesentieren, pflichtZuhoeren: o.pflichtZuhoeren,
        optionalPraesentieren: o.optionalPraesentieren, optionalZuhoeren: o.optionalZuhoeren,
      };
    });
    res.json(rows);
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

// Nur die vom Admin konfigurierbaren Default-Werte (Name/Farbe/Key bleiben fest).
// Ort/Dauer gelten immer fach-weit. Die vier Vorgaben-Zahlen gelten je nach `halbjahr`:
// leer = Fach-Standard, gesetzt = nur für dieses Halbjahr (subject_halbjahr_targets).
// `reset: true` + halbjahr entfernt die Abweichung wieder, danach gilt dort der Standard.
app.post('/api/admin/subjects/:id', requireAdmin, async (req, res) => {
  try {
    const { defaultOrt, defaultDauer, pflichtPraesentieren, pflichtZuhoeren,
            optionalPraesentieren, optionalZuhoeren, halbjahr, reset } = req.body;
    // Grenzen je Talk: nur, wenn mitgeschickt (aeltere Aufrufe wie "Halbjahr zuruecksetzen"
    // lassen sie stehen), und nur als stimmiges Paar.
    const zahl = v => (v === undefined || v === null || v === '') ? null : parseInt(v);
    const grenzen = ['minVortragende', 'maxVortragende', 'minZuhoerende', 'maxZuhoerende'].map(k => zahl(req.body[k]));
    if (grenzen.some(g => g !== null)) {
      const [minV, maxV, minZ, maxZ] = grenzen;
      if (grenzen.some(g => g === null || isNaN(g)))
        return res.status(400).json({ error: 'Bitte alle vier Zahlen für „je Talk“ angeben.' });
      if (minV < 1 || maxV > TALK_MAX_VORTRAGENDE || minV > maxV)
        return res.status(400).json({ error: `Vortragende: mindestens 1, höchstens ${TALK_MAX_VORTRAGENDE}, und das Minimum nicht über dem Maximum.` });
      if (minZ < 1 || maxZ > 50 || minZ > maxZ)
        return res.status(400).json({ error: 'Zuhörende: mindestens 1, höchstens 50, und das Minimum nicht über dem Maximum.' });
    }
    const dauer = Math.min(600, Math.max(5, parseInt(defaultDauer) || 45));
    const pp = Math.min(10, Math.max(0, parseInt(pflichtPraesentieren)));
    const pz = Math.min(10, Math.max(0, parseInt(pflichtZuhoeren)));
    const op = Math.min(10, Math.max(0, parseInt(optionalPraesentieren)));
    const oz = Math.min(10, Math.max(0, parseInt(optionalZuhoeren)));
    const hj = (halbjahr || '').trim();

    const exists = await pool.query('SELECT id FROM subjects WHERE id=$1', [req.params.id]);
    if (!exists.rows.length) return res.status(404).json({ error: 'Nicht gefunden' });

    await pool.query(`UPDATE subjects SET default_ort=$1, default_dauer=$2 WHERE id=$3`,
      [defaultOrt || '', dauer, req.params.id]);
    // Talk-Dauer (seit 2026-12-02) nur, wenn mitgeschickt - "Halbjahr zuruecksetzen" laesst sie stehen.
    const dauerTalk = zahl(req.body.defaultDauerTalk);
    if (dauerTalk !== null) {
      await pool.query(`UPDATE subjects SET default_dauer_talk=$1 WHERE id=$2`,
        [Math.min(600, Math.max(5, dauerTalk || 15)), req.params.id]);
    }
    // Grenzen je Talk gelten immer fach-weit (wie Ort/Dauer), nicht je Halbjahr.
    if (grenzen.every(g => g !== null)) {
      await pool.query(
        `UPDATE subjects SET talk_min_vortragende=$1, talk_max_vortragende=$2,
                             talk_min_zuhoerende=$3, talk_max_zuhoerende=$4 WHERE id=$5`,
        [...grenzen, req.params.id]);
    }

    if (!hj) {
      await pool.query(
        `UPDATE subjects SET pflicht_praesentieren=$1, pflicht_zuhoeren=$2,
                             optional_praesentieren=$3, optional_zuhoeren=$4 WHERE id=$5`,
        [isNaN(pp) ? 1 : pp, isNaN(pz) ? 2 : pz, isNaN(op) ? 2 : op, isNaN(oz) ? 1 : oz, req.params.id]
      );
    } else if (reset) {
      await pool.query('DELETE FROM subject_halbjahr_targets WHERE subject_id=$1 AND halbjahr=$2',
        [req.params.id, hj]);
    } else {
      await pool.query(`
        INSERT INTO subject_halbjahr_targets
          (subject_id, halbjahr, pflicht_praesentieren, pflicht_zuhoeren, optional_praesentieren, optional_zuhoeren)
        VALUES ($1,$2,$3,$4,$5,$6)
        ON CONFLICT (subject_id, halbjahr) DO UPDATE
          SET pflicht_praesentieren=$3, pflicht_zuhoeren=$4,
              optional_praesentieren=$5, optional_zuhoeren=$6, updated_at=NOW()
      `, [req.params.id, hj, isNaN(pp) ? 1 : pp, isNaN(pz) ? 2 : pz, isNaN(op) ? 2 : op, isNaN(oz) ? 1 : oz]);
    }
    res.json({ ok: true });
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

app.get('/api/leaderboard', requireLogin, async (req, res) => {
  try {
    // Was die Rangliste zaehlt (Nutzerwunsch 2026-10-05, am 2026-10-06 praezisiert):
    // Lerntheken ABSOLUT - der heutige Stand aller freigeschalteten, egal wann erledigt -,
    // LZK (nach Datum) und Talks nur im Halbjahr. Und nur das eigene Tandem.
    // ?halbjahr=2627_1 waehlt das Halbjahr fuer LZK und Talks (sonst das laufende).
    // (Zwischendurch zaehlte auch bei den Lerntheken nur der Zuwachs im Halbjahr - das war
    // so nicht gewollt.)
    const hj = /^\d{4}_[12]$/.test(String(req.query.halbjahr || ''))
      ? String(req.query.halbjahr) : halbjahrForDate(new Date());
    const allMeta = getLerntheckenMeta();

    // Station-ID → group lookup + group configs per lerntheke key
    const ltLookup = {}; // key → { stMap:{id→group}, groups:{name→{required,total}} }
    let globalMax = 0;
    allMeta.forEach(lt => {
      const stMap = {};
      (lt.stations || []).forEach(s => { stMap[s.id] = s.group; });
      ltLookup[lt.key] = { stMap, groups: lt.groups || {} };
      Object.values(lt.groups || {}).forEach(grp => { if (grp.total > 0) globalMax += 3; });
      ['Basis','Aufbau'].forEach(typ => { if (lt.groups && lt.groups[typ]) globalMax += 3; });
    });

    function tc(done, req, total) {
      if (done < req || total <= 0) return 0;
      const extra = total - req;
      if (extra === 0) return 3;
      if (done >= total) return 3;
      if (done >= req + Math.ceil(extra / 3)) return 2;
      return 1;
    }

    const [usersRes, progRes, lzkRes, accessRes, tsPresRes, tsListenRes, tsHalbjahrRes, subjectsRes, hjTargetsRes, fbFlammenRes] = await Promise.all([
      pool.query(`SELECT id, username, kurs, klasse, created_at FROM users WHERE role='student' AND aktiv=true AND klasse=$1`,
        [req.session.klasse]),
      pool.query(`SELECT user_id, key, value FROM progress WHERE key NOT LIKE '%_abgabe_%' AND key NOT SIMILAR TO '%[_]i[0-9]+' AND value LIKE '[%'`),
      pool.query(`SELECT user_id, lerntheke, typ, pokale, anfrage, to_char(datum,'YYYY-MM-DD') AS datum FROM lzk`),
      pool.query(`SELECT user_id, lerntheke, gesperrt, kurs FROM lerntheke_access`),
      pool.query(`
        SELECT ts.presenter_id AS user_id, ts.presented_status AS "presentedStatus", ts.pokale, sl.halbjahr, sl.datum, sl.subject_id AS "subjectId"
        FROM talking_sessions ts JOIN talking_slots sl ON sl.id = ts.slot_id
        -- Ausgefallene Termine (Lernbegleitung krank) zaehlen nirgends (2026-11-19), ein anderes
        -- Format, das nicht zaehlt, auch nicht (2026-12-03).
        WHERE sl.typ = 'talk' AND sl.ausfall IS NULL AND sl.zaehlt
        UNION ALL
        -- Mit-Vortrag: ein eigener Vortrag der Person, bewertet an ihrer Einladung.
        SELECT ti.listener_id AS user_id, ti.attended_status AS "presentedStatus", ti.pokale, sl.halbjahr, sl.datum, sl.subject_id AS "subjectId"
        FROM talking_invitations ti
        JOIN talking_sessions ts ON ts.id = ti.session_id
        JOIN talking_slots sl ON sl.id = ts.slot_id
        WHERE sl.typ = 'talk' AND ti.rolle = 'vortrag' AND sl.ausfall IS NULL AND sl.zaehlt
          AND (ti.status = 'angenommen' OR ti.attended_status <> 'ausstehend')
      `),
      pool.query(`
        SELECT ti.listener_id AS user_id, ti.attended_status AS "attendedStatus", ti.pokale, sl.halbjahr, sl.datum, sl.subject_id AS "subjectId"
        FROM talking_invitations ti
        JOIN talking_sessions ts ON ts.id = ti.session_id
        JOIN talking_slots sl ON sl.id = ts.slot_id
        -- wie talkZuhoerenZaehlt: zugesagt oder als "hat stattgefunden" bewertet
        WHERE (ti.status = 'angenommen' OR ti.attended_status = 'erledigt') AND sl.typ = 'talk' AND ti.rolle <> 'vortrag'
          AND sl.ausfall IS NULL AND sl.zaehlt
      `),
      pool.query(`SELECT DISTINCT klasse, halbjahr, subject_id AS "subjectId" FROM talking_slots WHERE typ='talk' AND zaehlt`),
      pool.query(`SELECT id, key, pflicht_praesentieren AS "pflichtP", pflicht_zuhoeren AS "pflichtZ" FROM subjects`),
      pool.query(`SELECT subject_id, halbjahr, pflicht_praesentieren, pflicht_zuhoeren FROM subject_halbjahr_targets`),
      // Fachbuero-Flammen (2026-12-02): Bonus fuer besonders gute Beitraege - buchende Person und
      // Teilnehmende; nur wer teilgenommen hat (erledigt), nicht ausgefallen.
      pool.query(`
        SELECT ts.presenter_id AS user_id, ts.pokale, sl.halbjahr, to_char(sl.datum,'YYYY-MM-DD') AS datum
        FROM talking_sessions ts JOIN talking_slots sl ON sl.id = ts.slot_id
        WHERE sl.typ = 'input' AND sl.ausfall IS NULL AND NOT sl.gruppenarbeit AND ts.pokale > 0 AND ts.presented_status = 'erledigt'
        UNION ALL
        SELECT ti.listener_id, ti.pokale, sl.halbjahr, to_char(sl.datum,'YYYY-MM-DD')
        FROM talking_invitations ti
        JOIN talking_sessions ts ON ts.id = ti.session_id
        JOIN talking_slots sl ON sl.id = ts.slot_id
        WHERE sl.typ = 'input' AND sl.ausfall IS NULL AND NOT sl.gruppenarbeit AND ti.pokale > 0 AND ti.attended_status = 'erledigt'
      `),
    ]);

    // Fachbuero-Flammen je Person im gewaehlten Halbjahr. Fachbueros haben meist kein Halbjahr
    // am Termin - dann zaehlt das Datum (wie in der Halbjahr-Uebersicht).
    const fbFlammenByUser = {};
    fbFlammenRes.rows.forEach(r => {
      const rhj = (r.halbjahr && String(r.halbjahr).trim()) || halbjahrForDate(r.datum);
      if (rhj !== hj) return;
      fbFlammenByUser[r.user_id] = (fbFlammenByUser[r.user_id] || 0) + Math.min(1, r.pokale || 0);
    });

    const progByUser = {};
    progRes.rows.forEach(row => {
      if (!progByUser[row.user_id]) progByUser[row.user_id] = {};
      try { progByUser[row.user_id][row.key] = JSON.parse(row.value); } catch {}
    });
    const lzkByUser = {};
    lzkRes.rows.forEach(row => {
      // Nur LZK mit Datum in diesem Halbjahr - die Rangliste zaehlt das Halbjahr.
      if (!row.datum || halbjahrForDate(row.datum) !== hj) return;
      if (!lzkByUser[row.user_id]) lzkByUser[row.user_id] = [];
      lzkByUser[row.user_id].push(row);
    });
    // access lookup: userId → { ltKey → { gesperrt, kurs } }
    const accessByUser = {};
    accessRes.rows.forEach(row => {
      if (!accessByUser[row.user_id]) accessByUser[row.user_id] = {};
      accessByUser[row.user_id][row.lerntheke] = { gesperrt: row.gesperrt, kurs: row.kurs };
    });
    const tsPresByUser = {};
    tsPresRes.rows.forEach(row => { (tsPresByUser[row.user_id] ||= []).push(row); });
    const tsListenByUser = {};
    tsListenRes.rows.forEach(row => { (tsListenByUser[row.user_id] ||= []).push(row); });
    // Je Fach eigene Pflicht-Mindestanzahl -> Halbjahre + Trophäen müssen pro (Klasse, Fach) getrennt bleiben.
    const tsHalbjahreByKlasseSubject = {};
    tsHalbjahrRes.rows.forEach(row => { const k = row.klasse + '|' + row.subjectId; (tsHalbjahreByKlasseSubject[k] ||= []).push(row.halbjahr); });
    const subjectThresholds = {};
    subjectsRes.rows.forEach(s => { subjectThresholds[s.id] = { pflichtP: s.pflichtP, pflichtZ: s.pflichtZ, key: s.key }; });
    let ich = null;

    const rows = usersRes.rows.map(u => {
      let pokale = 0, ownMax = 0;
      // Aufschluesselung - nur fuer die eigene Zeile zurueckgegeben ("Meine Flammen").
      const teile = { lerntheken: { earned: 0, max: 0 }, lzk: { earned: 0, max: 0 }, talks: {} };
      const uProg = progByUser[u.id] || {};
      const uAccess = accessByUser[u.id] || {};
      const globalKurs = u.kurs || 'E';
      allMeta.forEach(lt => {
        const acc = uAccess[lt.key];
        if (!acc || acc.gesperrt !== false) return; // gesperrt oder kein Eintrag → nicht zählen
        const lu = ltLookup[lt.key];
        if (!lu) return;
        const kurs = acc.kurs || globalKurs;
        const doneIds = uProg[lt.key] || [];
        // Lerntheken absolut: alle erledigten Stationen, egal in welchem Halbjahr.
        const doneCounts = {};
        doneIds.forEach(id => { const g = lu.stMap[id]; if (g) doneCounts[g] = (doneCounts[g] || 0) + 1; });
        Object.entries(lu.groups).forEach(([g, grp]) => {
          if (kurs === 'G' && g === 'Aufbau') return;
          if (grp.total <= 0) return;
          const f = tc(doneCounts[g] || 0, grp.required, grp.total);
          pokale += f; ownMax += 3;
          teile.lerntheken.earned += f; teile.lerntheken.max += 3;
        });
        (lzkByUser[u.id] || []).forEach(lzk => {
          if (lzk.lerntheke !== lt.key) return;
          if (kurs === 'G' && lzk.typ === 'Aufbau') return;
          pokale += lzk.pokale || 0;
          teile.lzk.earned += lzk.pokale || 0;
          if (lu.groups[lzk.typ]) { ownMax += 3; teile.lzk.max += 3; } // only count LZK max when entry exists (matches client)
        });
      });
      const vorFrei = { pokale, ownMax };
      // Freie LZK (ohne Lerntheke, jedes Fach): ein fester Termin zaehlt wie eine
      // Lerntheken-LZK 3 Flammen ins Maximum; offene/abgelehnte Anfragen zaehlen nicht.
      (lzkByUser[u.id] || []).forEach(lzk => {
        if (lzk.lerntheke || lzk.anfrage) return;
        pokale += lzk.pokale || 0;
        ownMax += 3;
      });
      teile.lzk.earned += pokale - vorFrei.pokale; teile.lzk.max += ownMax - vorFrei.ownMax;
      // Talk-Pokale je Fach getrennt berechnen (eigene Pflicht-Schwellen), dann summieren.
      const uPres = tsPresByUser[u.id] || [];
      const uListen = tsListenByUser[u.id] || [];
      Object.keys(subjectThresholds).map(Number).forEach(subjectId => {
        // Nur Halbjahre, in denen dieser Account schon existierte (sonst unerreichbares Maximum).
        const hjs = (tsHalbjahreByKlasseSubject[u.klasse + '|' + subjectId] || [])
          .filter(hj => halbjahrCountsForUser(hj, u.created_at));
        if (!hjs.length) return; // dieses Fach hat in der Klasse (noch) keine Talk-Slots -> nichts zu zählen
        const th = subjectThresholds[subjectId];
        const subPres = uPres.filter(r => r.subjectId === subjectId);
        const subListen = uListen.filter(r => r.subjectId === subjectId);
        const t = computeTalkingTrophies(hjs, subPres, subListen,
          buildTargetsResolver({ id: subjectId, pflichtP: th.pflichtP, pflichtZ: th.pflichtZ }, hjTargetsRes.rows));
        // Nur dieses Halbjahr (byHalbjahr liefert jedes einzeln).
        const imHj = t.byHalbjahr[hj] || { earned: 0, max: 0 };
        pokale += imHj.earned; ownMax += imHj.max;
        teile.talks[th.key] = { earned: imHj.earned, max: imHj.max };
      });
      // Fachbuero-Flammen zaehlen als Bonus: sie erhoehen die Flammen, nicht das Erreichbare.
      const fb = fbFlammenByUser[u.id] || 0;
      pokale += fb;
      teile.fabue = { earned: fb, max: 0 };
      if (u.id === req.session.userId) ich = { pokale, ownMax, teile };
      return { userId: u.id, username: u.username, pokale, ownMax, teile };
    });

    rows.sort((a, b) => b.pokale - a.pokale || a.username.localeCompare(b.username));
    // Datenschutz (2026-12-09): Schueler:innen bekommen die Liste OHNE Namen, Ids und
    // Aufschluesselung. Die Startseite zeigte die Namen nie, in der Antwort standen sie aber - im
    // Browser fuer alle nachzulesen. Die eigene Zeile traegt `ich: true` (daran erkennt die Seite "Du").
    if (req.session.role !== 'admin') {
      return res.json({ rows: rows.map(r => (r.userId === req.session.userId
        ? { pokale: r.pokale, ownMax: r.ownMax, ich: true } : { pokale: r.pokale, ownMax: r.ownMax })),
        globalMax, halbjahr: hj, ich });
    }
    // Lernbegleitungen (Flammen-Rangliste unter "Uebersichten", Personen-Fenster): Namen, Id und
    // Aufschluesselung jeder Zeile, dazu die Halbjahre zur Auswahl - das laufende und jedes, in dem
    // im Tandem etwas zaehlen kann (Talk-Termine, LZK mit Datum, Fachbuero-Flammen).
    const imTandem = new Set(usersRes.rows.map(u => u.id));
    const hjGueltig = h => /^\d{4}_[12]$/.test(h);
    const halbjahre = new Set([hj, halbjahrForDate(new Date())]);
    tsHalbjahrRes.rows.forEach(r => {
      const h = String(r.halbjahr || '').trim();
      if (r.klasse === req.session.klasse && hjGueltig(h)) halbjahre.add(h);
    });
    lzkRes.rows.forEach(r => { if (r.datum && imTandem.has(r.user_id)) halbjahre.add(halbjahrForDate(r.datum)); });
    fbFlammenRes.rows.forEach(r => {
      if (imTandem.has(r.user_id)) halbjahre.add((r.halbjahr && String(r.halbjahr).trim()) || halbjahrForDate(r.datum));
    });
    res.json({ rows, globalMax, halbjahr: hj, ich, halbjahre: [...halbjahre].filter(hjGueltig).sort().reverse() });
  } catch(e) { res.status(500).json({ error: e.message }); }
});

// ── LZK ─────────────────────────────────────────────────────────────────────
// Ergebnis-Regel: Flammen heissen bestanden. Wer 1-3 Flammen vergibt, ohne den
// Status mitzuschicken (oder mit 'ausstehend'), hat die LZK damit bestanden;
// 'nicht_bestanden' und 'ausstehend' tragen keine Flammen. Liefert NUR die Felder,
// die tatsaechlich gesetzt werden - nicht mitgeschickte bleiben unangetastet.
const LZK_STATUS = ['ausstehend', 'bestanden', 'nicht_bestanden'];
// Typ einer FREIEN LZK: 'LZK' allgemein; in Mathe auch 'Basis'/'Aufbau' - daran
// erkennt das Python-Tool, in welchen LZK-Platz eines Bausteins sie gehoert.
const LZK_TYPEN = ['LZK', 'Basis', 'Aufbau'];
const lzkTyp = t => (LZK_TYPEN.includes(t) ? t : 'LZK');
function lzkErgebnis(body) {
  const hat = k => Object.prototype.hasOwnProperty.call(body, k) && body[k] !== undefined;
  const out = {};
  if (hat('status')) out.status = body.status;
  if (hat('pokale')) out.pokale = Math.min(3, Math.max(0, parseInt(body.pokale) || 0));
  if (out.pokale > 0 && out.status !== 'nicht_bestanden') out.status = 'bestanden';
  if (out.status === 'nicht_bestanden' || out.status === 'ausstehend') out.pokale = 0;
  return out;
}
const heuteIsoLzk = () => new Date().toISOString().slice(0, 10);
const istIsoDatum = d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d);

// Felder, die ueberall gleich ausgeliefert werden. datum bleibt im alten Format
// (die Lerntheke liest es so), dazu datumIso fuer alles Neue.
const LZK_FELDER = `l.id, l.user_id AS "userId", l.typ, l.lerntheke, l.datum,
  to_char(l.datum,'YYYY-MM-DD') AS "datumIso", l.status, l.pokale,
  l.subject_id AS "subjectId", l.thema, l.anfrage, l.herkunft`;

// Dieselbe freie LZK nicht zweimal anlegen (Doppelklick, erneutes Senden nach einem
// Verbindungsabbruch): gibt es fuer die Person schon eine gleiche - gleiches Fach, gleicher
// Typ, gleicher Tag, gleiches Thema (Gross/klein und Leerzeichen egal) -, wird sie
// wiederverwendet. Pruefen und Anlegen laufen unter einer Sperre in EINER Transaktion,
// sonst kaemen zwei fast gleichzeitige Klicks beide an der Pruefung vorbei.
const LZK_ANLEGEN_SPERRE = 7412001;
async function lzkUnterSperre(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock($1)', [LZK_ANLEGEN_SPERRE]);
    const ergebnis = await fn(client);
    await client.query('COMMIT');
    return ergebnis;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

app.get('/api/lzk', requireLogin, async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT ${LZK_FELDER} FROM lzk l WHERE l.user_id=$1`,
      [req.session.userId]
    );
    res.json(r.rows);
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

// Schueler:in fragt eine freie LZK an (ohne Lerntheke). Schueler:innen legen LZK-Termine
// NIE selbst fest (Nutzervorgabe 2026-09-24) - es entsteht immer eine offene Anfrage,
// die die Lernbegleitung annimmt oder ablehnt. Ein Wunschtermin ist freiwillig.
app.post('/api/lzk', requireLogin, async (req, res) => {
  try {
    if (req.session.role !== 'student')
      return res.status(403).json({ error: 'Hier legen nur Schüler:innen ihre eigenen LZK an.' });
    const subjectId = parseInt(req.body.subjectId);
    const thema = String(req.body.thema || '').trim().slice(0, 200);
    const datum = String(req.body.datum || '').trim() || null;
    const subj = await pool.query(
      'SELECT id, nur_zugewiesen AS "nurZugewiesen" FROM subjects WHERE id=$1', [subjectId]);
    if (!subj.rows.length) return res.status(400).json({ error: 'Unbekanntes Fach.' });
    if (subj.rows[0].nurZugewiesen)
      return res.status(403).json({ error: 'In diesem Bereich vergibt die Lernbegleitung die Termine.' });
    if (datum && !istIsoDatum(datum)) return res.status(400).json({ error: 'Ungültiges Datum.' });
    if (datum && datum < heuteIsoLzk())
      return res.status(409).json({ error: 'Der Termin liegt in der Vergangenheit.' });
    const typ = lzkTyp(req.body.typ);
    const neu = await lzkUnterSperre(async client => {
      // Dieselbe Anfrage (auch ohne Wunschtermin) steht schon offen: die gilt.
      const da = await client.query(`
        SELECT id FROM lzk
        WHERE user_id=$1 AND lerntheke IS NULL AND anfrage='offen' AND subject_id=$2 AND typ=$3
          AND datum IS NOT DISTINCT FROM $4::date AND lower(btrim(thema)) = lower(btrim($5))
        ORDER BY id LIMIT 1
      `, [req.session.userId, subjectId, typ, datum, thema]);
      if (da.rows.length) return { id: da.rows[0].id, vorhanden: true };
      const r = await client.query(`
        INSERT INTO lzk (user_id, lerntheke, typ, datum, status, pokale, subject_id, thema, anfrage, herkunft, updated_at)
        VALUES ($1, NULL, $6, $2, 'ausstehend', 0, $3, $4, $5, 'selbst', NOW())
        RETURNING id
      `, [req.session.userId, datum, subjectId, thema, 'offen', typ]);
      return { id: r.rows[0].id, vorhanden: false };
    });
    res.json({ ok: true, id: neu.id, anfrage: 'offen', vorhanden: neu.vorhanden });
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

// Schueler:in zieht eine eigene Anfrage zurueck bzw. blendet eine abgelehnte aus. Ein
// bestaetigter Termin gehoert nicht mehr der Schueler:in allein - den verlegt oder
// streicht die Lernbegleitung (wie das Festlegen, siehe POST /api/lzk).
app.delete('/api/lzk/:id', requireLogin, async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT id, lerntheke, herkunft, status, anfrage FROM lzk WHERE id=$1 AND user_id=$2`,
      [req.params.id, req.session.userId]);
    if (!r.rows.length) return res.status(404).json({ error: 'Nicht gefunden.' });
    const l = r.rows[0];
    if (l.lerntheke) return res.status(409).json({ error: 'LZK einer Lerntheke änderst du in der Lerntheke.' });
    if (l.herkunft !== 'selbst') return res.status(409).json({ error: 'Diesen Termin hat die Lernbegleitung angelegt.' });
    if (l.status !== 'ausstehend') return res.status(409).json({ error: 'Die LZK ist schon bewertet.' });
    if (!l.anfrage) return res.status(409).json({ error: 'Der Termin ist bestätigt – sprich die Lernbegleitung an.' });
    await pool.query('DELETE FROM lzk WHERE id=$1', [l.id]);
    res.json({ ok: true });
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

// Student: set LZK datum (only if prerequisites met – server trusts client check, admin can always set)
// Lerntheke: Wunschtermin fuer die Basis-/Aufbau-LZK. Schueler:innen legen den Termin
// nie selbst fest (Nutzervorgabe 2026-09-24) - ein neuer oder geaenderter Wunsch ist
// immer eine offene Anfrage, auch wenn vorher schon ein Termin bestaetigt war. Eine
// bewertete LZK bleibt unangetastet.
app.post('/api/lzk/termin', requireLogin, async (req, res) => {
  try {
    const { lerntheke, typ } = req.body;
    const datum = String(req.body.datum || '').slice(0, 10);
    if (!lerntheke || !typ || !datum) return res.status(400).json({ error: 'Fehlende Angaben' });
    if (!istIsoDatum(datum)) return res.status(400).json({ error: 'Ungültiges Datum.' });
    const schueli = req.session.role === 'student';
    if (schueli && datum < heuteIsoLzk())
      return res.status(409).json({ error: 'Der Termin liegt in der Vergangenheit.' });
    const anfrage = schueli ? 'offen' : null;
    const r = await pool.query(`
      INSERT INTO lzk (user_id, lerntheke, typ, datum, status, pokale, updated_at, subject_id, anfrage)
      VALUES ($1,$2,$3,$4,'ausstehend',0,NOW(),(SELECT id FROM subjects WHERE key='mathe'),$5)
      ON CONFLICT (user_id, lerntheke, typ) DO UPDATE
      SET datum=$4, anfrage=$5, updated_at=NOW()
      WHERE lzk.status = 'ausstehend'
      RETURNING id
    `, [req.session.userId, lerntheke, typ, datum, anfrage]);
    if (!r.rows.length) return res.status(409).json({ error: 'Diese LZK ist schon bewertet.' });
    res.json({ ok: true, anfrage });
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

// Admin: get all LZK entries for students in their class
app.get('/api/admin/lzk', requireAdmin, async (req, res) => {
  try {
    const r = await pool.query(`
      SELECT ${LZK_FELDER}, l.user_id, l.updated_at, u.username
      FROM lzk l JOIN users u ON u.id=l.user_id
      WHERE u.klasse=$1 AND u.role='student'
      ORDER BY u.username, l.lerntheke, l.typ
    `, [req.session.klasse]);
    res.json(r.rows);
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

// Admin: LZK einer Lerntheke setzen (datum, status, pokale). Wird auch vom Python-Tool
// benutzt. Seit 2026-09-24 werden NUR die mitgeschickten Felder geaendert - vorher
// setzte ein Aufruf mit blossem Datum eine bestandene LZK samt Flammen zurueck.
app.post('/api/admin/lzk', requireAdmin, async (req, res) => {
  try {
    const { userId, lerntheke, typ } = req.body;
    if (!userId || !lerntheke || !typ) return res.status(400).json({ error: 'Fehlende Angaben' });
    if (req.body.status !== undefined && !LZK_STATUS.includes(req.body.status))
      return res.status(400).json({ error: 'Ungültiger Status' });
    if (req.body.datum && !istIsoDatum(String(req.body.datum).slice(0, 10)))
      return res.status(400).json({ error: 'Ungültiges Datum' });
    const person = await pool.query(
      "SELECT id FROM users WHERE id=$1 AND klasse=$2 AND role='student'", [userId, req.session.klasse]);
    if (!person.rows.length) return res.status(404).json({ error: 'Schüler:in nicht gefunden' });
    const erg = lzkErgebnis(req.body);
    const hatDatum = req.body.datum !== undefined;
    await pool.query(`
      INSERT INTO lzk (user_id, lerntheke, typ, datum, status, pokale, admin_id, updated_at, subject_id)
      VALUES ($1,$2,$3,$4,$5,$6,$7,NOW(),(SELECT id FROM subjects WHERE key='mathe'))
      ON CONFLICT (user_id, lerntheke, typ) DO UPDATE SET
        datum  = CASE WHEN $8  THEN EXCLUDED.datum  ELSE lzk.datum  END,
        status = CASE WHEN $9  THEN EXCLUDED.status ELSE lzk.status END,
        pokale = CASE WHEN $10 THEN EXCLUDED.pokale ELSE lzk.pokale END,
        admin_id=$7, updated_at=NOW()
    `, [userId, lerntheke, typ,
        hatDatum ? (String(req.body.datum || '').slice(0, 10) || null) : null,
        erg.status || 'ausstehend', erg.pokale || 0, req.session.userId,
        hatDatum, erg.status !== undefined, erg.pokale !== undefined]);
    res.json({ ok: true });
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

// Admin: freie LZK fuer eine oder mehrere Schueler:innen anlegen (ohne Lerntheke,
// fachgebunden). Jede Person bekommt ihre EIGENE LZK - gleicher Tag, gleiches Thema,
// aber Bewertung und Flammen bleiben personengebunden. userIds (Liste) oder, fuer
// aeltere Aufrufer, userId. Alles oder nichts: steht auch nur eine Person nicht in
// der eigenen Lerngruppe, wird gar nichts angelegt - sonst entstuende eine halbe Gruppe.
app.post('/api/admin/lzk/eintrag', requireAdmin, async (req, res) => {
  try {
    const roh = Array.isArray(req.body.userIds) ? req.body.userIds : [req.body.userId];
    const userIds = [...new Set(roh.map(x => parseInt(x)).filter(Boolean))];
    const subjectId = parseInt(req.body.subjectId);
    const thema = String(req.body.thema || '').trim().slice(0, 200);
    const datum = String(req.body.datum || '').trim();
    if (!userIds.length || !subjectId) return res.status(400).json({ error: 'Bitte mindestens eine Person auswählen.' });
    if (!istIsoDatum(datum)) return res.status(400).json({ error: 'Bitte ein Datum wählen.' });
    const [personen, subj] = await Promise.all([
      pool.query("SELECT id FROM users WHERE id = ANY($1::int[]) AND klasse=$2 AND role='student'",
        [userIds, req.session.klasse]),
      pool.query('SELECT id FROM subjects WHERE id=$1', [subjectId]),
    ]);
    if (personen.rows.length !== userIds.length)
      return res.status(404).json({ error: 'Mindestens eine Person gehört nicht zu dieser Lerngruppe – nichts angelegt.' });
    if (!subj.rows.length) return res.status(400).json({ error: 'Unbekanntes Fach' });
    const typ = lzkTyp(req.body.typ);
    // Alles in EINER Transaktion: entweder stehen danach alle LZK da oder keine.
    const { je: idJe, vorhanden } = await lzkUnterSperre(async client => {
      // Wer die gleiche feste LZK schon hat, behaelt sie - auch eine schon bewertete.
      const da = await client.query(`
        SELECT DISTINCT ON (user_id) user_id, id FROM lzk
        WHERE user_id = ANY($1::int[]) AND lerntheke IS NULL AND anfrage IS NULL
          AND subject_id=$2 AND typ=$3 AND datum=$4::date AND lower(btrim(thema)) = lower(btrim($5))
        ORDER BY user_id, id
      `, [userIds, subjectId, typ, datum, thema]);
      const je = new Map(da.rows.map(x => [x.user_id, x.id]));
      const fehlen = userIds.filter(u => !je.has(u));
      if (fehlen.length) {
        const r = await client.query(`
          INSERT INTO lzk (user_id, lerntheke, typ, datum, status, pokale, subject_id, thema, anfrage, herkunft, admin_id, updated_at)
          SELECT u, NULL, $6, $2, 'ausstehend', 0, $3, $4, NULL, 'lernbegleitung', $5, NOW()
          FROM unnest($1::int[]) AS u
          RETURNING id, user_id
        `, [fehlen, datum, subjectId, thema, req.session.userId, typ]);
        r.rows.forEach(x => je.set(x.user_id, x.id));
      }
      return { je, vorhanden: da.rows.length };
    });
    const ids = userIds.map(u => idJe.get(u));
    res.json({ ok: true, id: ids[0], ids, vorhanden });
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

// Admin: eine LZK aendern - Datum, Thema, Ergebnis (Status/Flammen) und/oder eine
// Anfrage entscheiden. Nur mitgeschickte Felder werden geaendert.
app.patch('/api/admin/lzk/:id', requireAdmin, async (req, res) => {
  try {
    const cur = await pool.query(`
      SELECT l.id, l.lerntheke, l.anfrage, l.datum IS NOT NULL AS "hatDatum"
      FROM lzk l JOIN users u ON u.id = l.user_id
      WHERE l.id=$1 AND u.klasse=$2 AND u.role='student'
    `, [req.params.id, req.session.klasse]);
    if (!cur.rows.length) return res.status(404).json({ error: 'Nicht gefunden' });
    const b = req.body;
    if (b.status !== undefined && !LZK_STATUS.includes(b.status))
      return res.status(400).json({ error: 'Ungültiger Status' });
    const sets = [], werte = [];
    const setze = (spalte, wert) => { werte.push(wert); sets.push(`${spalte}=$${werte.length}`); };
    if (b.datum !== undefined) {
      const d = String(b.datum || '').slice(0, 10);
      if (d && !istIsoDatum(d)) return res.status(400).json({ error: 'Ungültiges Datum' });
      setze('datum', d || null);
    }
    if (b.thema !== undefined) {
      if (cur.rows[0].lerntheke) return res.status(409).json({ error: 'Das Thema einer Lerntheken-LZK ist die Lerntheke.' });
      setze('thema', String(b.thema || '').trim().slice(0, 200));
    }
    if (b.typ !== undefined) {
      if (cur.rows[0].lerntheke) return res.status(409).json({ error: 'Basis/Aufbau einer Lerntheken-LZK steht fest.' });
      if (!LZK_TYPEN.includes(b.typ)) return res.status(400).json({ error: 'Ungültiger Typ' });
      setze('typ', b.typ);
    }
    if (b.anfrage !== undefined) {
      if (cur.rows[0].anfrage !== 'offen') return res.status(409).json({ error: 'Hier ist keine Anfrage offen.' });
      if (b.anfrage === 'annehmen') {
        // Angenommen heisst: es gibt einen festen Termin. Ohne Datum wuerde die LZK
        // nirgends im Kalender auftauchen.
        if (!cur.rows[0].hatDatum && !(b.datum && String(b.datum).trim()))
          return res.status(400).json({ error: 'Zum Annehmen bitte ein Datum festlegen.' });
        setze('anfrage', null);
      } else if (b.anfrage === 'ablehnen') {
        setze('anfrage', 'abgelehnt');
      } else return res.status(400).json({ error: 'Ungültige Entscheidung' });
    }
    const erg = lzkErgebnis(b);
    if (erg.status !== undefined) setze('status', erg.status);
    if (erg.pokale !== undefined) setze('pokale', erg.pokale);
    if (!sets.length) return res.status(400).json({ error: 'Nichts zu ändern' });
    setze('admin_id', req.session.userId);
    werte.push(cur.rows[0].id);
    await pool.query(`UPDATE lzk SET ${sets.join(', ')}, updated_at=NOW() WHERE id=$${werte.length}`, werte);
    res.json({ ok: true });
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

app.delete('/api/admin/lzk/:id', requireAdmin, async (req, res) => {
  try {
    const r = await pool.query(`
      DELETE FROM lzk l USING users u
      WHERE l.id=$1 AND u.id=l.user_id AND u.klasse=$2 AND u.role='student'
      RETURNING l.id
    `, [req.params.id, req.session.klasse]);
    if (!r.rows.length) return res.status(404).json({ error: 'Nicht gefunden' });
    res.json({ ok: true });
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

// Admin: get full progress (including inputs) of a specific student
app.get('/api/admin/student-progress/:userId', requireAdmin, async (req, res) => {
  try {
    const userId = req.params.userId;
    // Verify student belongs to admin's class
    const user = await pool.query(
      'SELECT id, username, klasse FROM users WHERE id=$1 AND klasse=$2 AND role=$3',
      [userId, req.session.klasse, 'student']
    );
    if (!user.rows.length) return res.status(404).json({ error: 'Nicht gefunden' });

    const rows = await pool.query(
      'SELECT key, value FROM progress WHERE user_id=$1',
      [userId]
    );
    const progress = {};
    rows.rows.forEach(r => { progress[r.key] = r.value; });
    res.json({ username: user.rows[0].username, progress });
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

// ── Lerntheke Access (Admin) ───────────────────────────────────────────────────
app.post('/api/admin/access', requireAdmin, async (req, res) => {
  try {
    const { userId, lerntheke, gesperrt } = req.body;
    await pool.query(`
      INSERT INTO lerntheke_access (user_id, lerntheke, gesperrt, updated_at)
      VALUES ($1, $2, $3, NOW())
      ON CONFLICT (user_id, lerntheke) DO UPDATE SET gesperrt=$3, updated_at=NOW()
    `, [userId, lerntheke, gesperrt]);
    res.json({ ok: true });
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

// ── Active Lerntheke (Student) ─────────────────────────────────────────────────
app.get('/api/active-lerntheke', requireLogin, async (req, res) => {
  try {
    const r = await pool.query('SELECT lerntheke FROM active_lerntheke WHERE user_id=$1', [req.session.userId]);
    res.json({ lerntheke: r.rows[0]?.lerntheke || null });
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

app.post('/api/active-lerntheke', requireLogin, async (req, res) => {
  try {
    const { lerntheke } = req.body;
    await pool.query(`
      INSERT INTO active_lerntheke (user_id, lerntheke, updated_at)
      VALUES ($1, $2, NOW())
      ON CONFLICT (user_id) DO UPDATE SET lerntheke=$2, updated_at=NOW()
    `, [req.session.userId, lerntheke]);
    res.json({ ok: true });
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

// ── Access check für Student ───────────────────────────────────────────────────
app.get('/api/access', requireLogin, async (req, res) => {
  try {
    const [accRes, userRes] = await Promise.all([
      pool.query('SELECT lerntheke, gesperrt, kurs FROM lerntheke_access WHERE user_id=$1', [req.session.userId]),
      pool.query('SELECT kurs FROM users WHERE id=$1', [req.session.userId]),
    ]);
    const globalKurs = userRes.rows[0]?.kurs || 'E';
    const out = { _kursDefault: globalKurs };
    accRes.rows.forEach(row => {
      out[row.lerntheke] = row.gesperrt;
      if (row.kurs) out['_kurs_' + row.lerntheke] = row.kurs;
    });
    res.json(out);
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

// ── Admin: Kurs setzen (global/pro Fach oder pro Lerntheke) ────────────────────
app.post('/api/admin/set-kurs', requireAdmin, async (req, res) => {
  try {
    const { userId, kurs, lerntheke, subjectId } = req.body;
    if (!['E','G'].includes(kurs)) return res.status(400).json({ error: 'Ungültig' });
    const u = await pool.query('SELECT id FROM users WHERE id=$1 AND klasse=$2 AND role=$3', [userId, req.session.klasse, 'student']);
    if (!u.rows.length) return res.status(403).json({ error: 'Nicht gefunden' });
    if (lerntheke) {
      await pool.query(`
        INSERT INTO lerntheke_access (user_id, lerntheke, gesperrt, kurs)
        VALUES ($1, $2, false, $3)
        ON CONFLICT (user_id, lerntheke) DO UPDATE SET kurs=$3, updated_at=NOW()
      `, [userId, lerntheke, kurs]);
    } else {
      const subjRes = subjectId
        ? await pool.query('SELECT id, key FROM subjects WHERE id=$1', [subjectId])
        : await pool.query(`SELECT id, key FROM subjects WHERE key='mathe'`);
      const subj = subjRes.rows[0];
      if (!subj) return res.status(400).json({ error: 'Unbekanntes Fach' });
      await pool.query(`
        INSERT INTO user_subject_kurs (user_id, subject_id, kurs)
        VALUES ($1, $2, $3)
        ON CONFLICT (user_id, subject_id) DO UPDATE SET kurs=$3, updated_at=NOW()
      `, [userId, subj.id, kurs]);
      if (subj.key === 'mathe') {
        // users.kurs bleibt gespiegelt - bestehende Mathe-Lerntheken-Logik (Aufbau-Filter etc.)
        // liest ausschließlich von dort und muss dafür nicht umgebaut werden.
        await pool.query('UPDATE users SET kurs=$1 WHERE id=$2', [kurs, userId]);
      }
    }
    res.json({ ok: true });
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

// ── Admin: Schüler:in passiv/aktiv setzen (verschwindet aus Übersichten/Ranglisten/
// Klassenkameraden, bleibt aber in der Klassen-Übersicht sichtbar und reaktivierbar) ──
app.post('/api/admin/set-aktiv', requireAdmin, async (req, res) => {
  try {
    const { userId, aktiv } = req.body;
    if (typeof aktiv !== 'boolean') return res.status(400).json({ error: 'Ungültig' });
    const u = await pool.query('SELECT id FROM users WHERE id=$1 AND klasse=$2 AND role=$3', [userId, req.session.klasse, 'student']);
    if (!u.rows.length) return res.status(403).json({ error: 'Nicht gefunden' });
    // passiv_seit merkt sich den Zeitpunkt: beim Passiv-Setzen wird er gesetzt (ein bereits
    // vorhandener Stempel bleibt stehen), beim Reaktivieren wieder geleert.
    await pool.query(
      `UPDATE users SET aktiv=$1, passiv_seit = CASE WHEN $1 THEN NULL ELSE COALESCE(passiv_seit, NOW()) END
       WHERE id=$2`,
      [aktiv, userId]
    );
    res.json({ ok: true });
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

// ── Mathe-Talks ───────────────────────────────────────────────────────────────
// Schüler/geteilt
app.get('/api/classmates', requireLogin, async (req, res) => {
  try {
    const r = await pool.query(
      'SELECT id, username, created_at AS "createdAt" FROM users WHERE role=$1 AND klasse=$2 AND id != $3 AND aktiv=true ORDER BY username',
      ['student', req.session.klasse, req.session.userId]
    );
    res.json(r.rows);
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

app.get('/api/talking-slots/open', requireLogin, async (req, res) => {
  try {
    const typ = req.query.typ === 'input' ? 'input' : 'talk';
    const subjectKey = req.query.subject || 'mathe';
    const r = await pool.query(`
      SELECT s.id, s.datum, s.uhrzeit, s.ort, s.halbjahr, s.typ, s.dauer, s.subject_id AS "subjectId",
             s.thema AS "slotThema", s.gruppenarbeit, ${SLOT_FORMAT_FELDER('s')}
      FROM talking_slots s
      JOIN subjects sub ON sub.id = s.subject_id
      WHERE s.klasse=$1 AND s.typ=$2 AND sub.key=$3 AND s.datum >= CURRENT_DATE
        AND sub.nur_zugewiesen = false AND s.geschlossen = false
        AND NOT EXISTS (SELECT 1 FROM talking_sessions ts WHERE ts.slot_id=s.id)
      ORDER BY s.datum, s.uhrzeit
    `, [req.session.klasse, typ, subjectKey]);
    res.json(r.rows);
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

app.get('/api/talking-sessions/mine', requireLogin, async (req, res) => {
  try {
    const uid = req.session.userId;
    const subjectKey = req.query.subject || 'mathe';
    const [subjRes, targetRows, meRow] = await Promise.all([
      pool.query('SELECT id, pflicht_praesentieren AS "pflichtP", pflicht_zuhoeren AS "pflichtZ", COALESCE(nur_zugewiesen, false) AS "nurZugewiesen" FROM subjects WHERE key=$1', [subjectKey]),
      pool.query('SELECT subject_id, halbjahr, pflicht_praesentieren, pflicht_zuhoeren FROM subject_halbjahr_targets'),
      pool.query('SELECT created_at, passiv_seit FROM users WHERE id=$1', [uid]),
    ]);
    if (!subjRes.rows.length) return res.status(400).json({ error: 'Ungültiges Fach' });
    const subject = subjRes.rows[0];
    const myCreatedAt = meRow.rows[0] ? meRow.rows[0].created_at : null;
    const myPassivSeit = meRow.rows[0] ? meRow.rows[0].passiv_seit : null;
    const [presenting, invitations, slotHalbjahre, fabue, mitVortrag] = await Promise.all([
      pool.query(`
        SELECT ts.id, ts.thema, ts.presented_status AS "presentedStatus", ts.pokale, ts.quality_emoji AS "qualityEmoji",
               sl.datum, sl.uhrzeit, sl.ort, sl.halbjahr, ${SLOT_FORMAT_FELDER('sl')},
               COALESCE(json_agg(json_build_object(
                 'id', ti.id, 'listenerId', u.id, 'username', u.username,
                 'status', ti.status, 'herkunft', ti.herkunft, 'gesehen', ti.gesehen_am IS NOT NULL,
                 'attendedStatus', ti.attended_status,
                 'pokale', ti.pokale, 'qualityEmoji', ti.quality_emoji
               )) FILTER (WHERE ti.id IS NOT NULL AND ti.rolle <> 'vortrag'), '[]') AS invitees,
               ${TALK_MITVORTRAG_JSON} AS "coPresenters",
               -- Wer das Mit-Vortragen abgesagt hat: nur fuer die buchende Person, damit sie es
               -- sieht und die Zeile ausladen kann (sonst verschwaende die Person lautlos).
               COALESCE((SELECT json_agg(json_build_object('id', ai.id, 'userId', au.id, 'username', au.username) ORDER BY ai.id)
                 FROM talking_invitations ai JOIN users au ON au.id = ai.listener_id
                 WHERE ai.session_id = ts.id AND ai.rolle = 'vortrag' AND ai.status = 'abgelehnt'), '[]') AS "coPresentersAbgesagt"
        FROM talking_sessions ts
        JOIN talking_slots sl ON sl.id = ts.slot_id
        LEFT JOIN talking_invitations ti ON ti.session_id = ts.id
        LEFT JOIN users u ON u.id = ti.listener_id
        WHERE ts.presenter_id = $1 AND sl.typ = 'talk' AND sl.subject_id = $2 AND sl.ausfall IS NULL
        GROUP BY ts.id, sl.id
        ORDER BY sl.datum DESC, sl.uhrzeit
      `, [uid, subject.id]),
      pool.query(`
        SELECT ti.id, ti.status, ti.herkunft, (ti.gesehen_am IS NOT NULL) AS gesehen,
               ti.attended_status AS "attendedStatus", ti.pokale, ti.quality_emoji AS "qualityEmoji",
               ts.id AS session_id, ts.thema, ts.presented_status AS "presentedStatus",
               sl.datum, sl.uhrzeit, sl.ort, sl.halbjahr, ${SLOT_FORMAT_FELDER('sl')},
               pu.username AS presenter_username,
               COALESCE((SELECT json_agg(cu.username ORDER BY ci.id)
                 FROM talking_invitations ci JOIN users cu ON cu.id = ci.listener_id
                 WHERE ci.session_id = ts.id AND ci.rolle = 'vortrag' AND ci.status <> 'abgelehnt'), '[]') AS "coPresenterNames"
        FROM talking_invitations ti
        JOIN talking_sessions ts ON ts.id = ti.session_id
        JOIN talking_slots sl ON sl.id = ts.slot_id
        JOIN users pu ON pu.id = ts.presenter_id
        WHERE ti.listener_id = $1 AND sl.typ = 'talk' AND sl.subject_id = $2 AND ti.rolle <> 'vortrag' AND sl.ausfall IS NULL
        ORDER BY sl.datum DESC, sl.uhrzeit
      `, [uid, subject.id]),
      pool.query(`SELECT DISTINCT halbjahr FROM talking_slots WHERE klasse=$1 AND typ='talk' AND subject_id=$2 AND zaehlt`, [req.session.klasse, subject.id]),
      // Fachbüro-Termine BEWUSST getrennt von presenting/invitations: die beiden filtern hart
      // typ='talk', weil Fachbüros weder Flammen noch Pflicht-Vorgaben haben und die
      // Halbjahr-Rechnung sonst verfälschen würden. Für die Übersicht der Schüler:innen
      // sollen die Teilnahmen aber trotzdem sichtbar sein - deshalb dieses eigene Feld.
      // Nur zurückliegende Termine: ein noch bevorstehendes Fachbüro ist keine Teilnahme
      // (dieselbe Regel wie in halbjahrOverview()), eine Gruppenarbeit nie (2026-12-03).
      pool.query(`
        SELECT to_char(sl.datum,'YYYY-MM-DD') AS datum, sl.halbjahr, sl.uhrzeit, sl.ort,
               ts.thema, ts.presented_status AS status, 'selbst gebucht' AS rolle, ts.pokale
        FROM talking_sessions ts JOIN talking_slots sl ON sl.id = ts.slot_id
        WHERE ts.presenter_id = $1 AND sl.typ = 'input' AND sl.subject_id = $2 AND sl.datum <= CURRENT_DATE AND sl.ausfall IS NULL
          AND NOT sl.gruppenarbeit
        UNION ALL
        SELECT to_char(sl.datum,'YYYY-MM-DD') AS datum, sl.halbjahr, sl.uhrzeit, sl.ort,
               ts.thema, ti.attended_status AS status, 'angemeldet' AS rolle, ti.pokale
        FROM talking_invitations ti
        JOIN talking_sessions ts ON ts.id = ti.session_id
        JOIN talking_slots sl ON sl.id = ts.slot_id
        WHERE ti.listener_id = $1 AND sl.typ = 'input' AND sl.subject_id = $2 AND sl.datum <= CURRENT_DATE AND sl.ausfall IS NULL
          AND NOT sl.gruppenarbeit
          -- nur Eingetragene: offene Einladungen/Anfragen und Absagen sind keine Teilnahme
          AND (ti.status = 'angenommen' OR ti.attended_status <> 'ausstehend')
        ORDER BY datum DESC
      `, [uid, subject.id]),
      // Talks, bei denen die Person MIT vortraegt: Bewertung und Zusage stehen an ihrer
      // Einladung (rolle='vortrag'), die Liste der Zuhoerenden gehoert zur Buchung.
      pool.query(`
        SELECT ts.id, ts.thema, ti.attended_status AS "presentedStatus", ti.pokale, ti.quality_emoji AS "qualityEmoji",
               sl.datum, sl.uhrzeit, sl.ort, sl.halbjahr, ${SLOT_FORMAT_FELDER('sl')},
               true AS "alsMitVortrag", ti.id AS "meineEinladungId", ti.status AS "meinStatus",
               ts.presented_status AS "buchungStatus", pu.username AS "gebuchtVon",
               COALESCE((SELECT json_agg(json_build_object(
                   'id', li.id, 'listenerId', lu.id, 'username', lu.username,
                   'status', li.status, 'herkunft', li.herkunft, 'gesehen', li.gesehen_am IS NOT NULL,
                   'attendedStatus', li.attended_status, 'pokale', li.pokale, 'qualityEmoji', li.quality_emoji
                 ) ORDER BY li.id)
                 FROM talking_invitations li JOIN users lu ON lu.id = li.listener_id
                 WHERE li.session_id = ts.id AND li.rolle <> 'vortrag'), '[]') AS invitees,
               ${TALK_MITVORTRAG_JSON} AS "coPresenters"
        FROM talking_invitations ti
        JOIN talking_sessions ts ON ts.id = ti.session_id
        JOIN talking_slots sl ON sl.id = ts.slot_id
        LEFT JOIN users pu ON pu.id = ts.presenter_id
        WHERE ti.listener_id = $1 AND ti.rolle = 'vortrag' AND sl.typ = 'talk' AND sl.subject_id = $2 AND sl.ausfall IS NULL
        ORDER BY sl.datum DESC, sl.uhrzeit
      `, [uid, subject.id]),
    ]);

    // Mit-Vortrag zaehlt wie ein eigener Vortrag, sobald die Person zugesagt hat (oder die
    // Lernbegleitung schon bewertet hat) - wie beim Zuhoeren. Eine noch offene Einladung steht
    // getrennt in mitVortragOffen (zum Annehmen/Ablehnen), eine abgelehnte nirgends.
    const mitDabeiAlle = mitVortrag.rows.filter(r => r.meinStatus === 'angenommen' || r.presentedStatus !== 'ausstehend');
    // Die Einladung zum Mit-Vortrag braucht eine Antwort - auch bei einem Format, das nicht zaehlt.
    const mitVortragOffen = mitVortrag.rows.filter(r => r.meinStatus === 'eingeladen' && r.buchungStatus === 'ausstehend');
    // Anderes Format, das nicht zaehlt (2026-12-03): raus aus presenting/invitations - daran haengen
    // Flammen, Pflicht-Felder und die Startseite. Es kommt getrennt als `formate` (eigener Termin:
    // "👥 Einladen / ausladen" in Woche/Kalender, openEigenerTalk).
    const zaehltR = r => r.zaehlt !== false;
    const mitDabei = mitDabeiAlle.filter(zaehltR);
    // Stabil sortiert: ohne Mit-Vortraege bleibt die Reihenfolge exakt die der Abfrage.
    const allePraesentationen = [...presenting.rows.filter(zaehltR), ...mitDabei]
      .sort((a, b) => new Date(b.datum) - new Date(a.datum));
    const einladungen = invitations.rows.filter(zaehltR);
    const formate = {
      presenting: [...presenting.rows.filter(r => !zaehltR(r)), ...mitDabeiAlle.filter(r => !zaehltR(r))]
        .sort((a, b) => new Date(b.datum) - new Date(a.datum)),
      invitations: invitations.rows.filter(r => !zaehltR(r)),
    };

    const accepted = einladungen.filter(talkZuhoerenZaehlt);
    // Halbjahre vor der Account-Erstellung und nach dem Passiv-Setzen zählen nicht mit - sonst
    // hätte eine später dazugekommene Person von Anfang an ein unerreichbares Pflicht-Maximum,
    // und bei einer passiv gesetzten Person würde es mit jedem neuen Halbjahr weiterwachsen.
    const myHalbjahre = slotHalbjahre.rows.map(r => r.halbjahr)
      .filter(hj => halbjahrCountsForUser(hj, myCreatedAt, myPassivSeit));
    const trophies = computeTalkingTrophies(myHalbjahre, allePraesentationen, accepted,
      buildTargetsResolver(subject, targetRows.rows));

    res.json({
      presenting: allePraesentationen,
      invitations: einladungen,
      formate,
      // Fachbuero/Lernberatung: eingetragen = teilgenommen (siehe halbjahrOverview) - ausser
      // "unentschuldigt gefehlt".
      fabue: fabue.rows.map(f => ({ ...f, status: f.status === 'nicht_erledigt' ? 'nicht_erledigt' : 'erledigt' })),
      mitVortragOffen,
      trophies
    });
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

// Bucht einen offenen Termin: legt Session + Einladungen in einer Transaktion an,
// damit nie eine Session ohne eingeladene Personen übrig bleibt (die zweite Transaktion im Projekt
// ist lzkUnterSperre - LZK anlegen ohne Doppelte).
app.post('/api/talking-sessions', requireLogin, async (req, res) => {
  const { slotId, thema, inviteeIds } = req.body;
  if (!slotId) return res.status(400).json({ error: 'Fehlende Angaben' });
  // Weitere Vortragende (optional, je nach Fach). Wer mit vortraegt, hoert nicht zugleich zu.
  const mitIds = [...new Set((Array.isArray(req.body.coPresenterIds) ? req.body.coPresenterIds : []).map(Number))]
    .filter(id => id && id !== req.session.userId);
  const ids = [...new Set((Array.isArray(inviteeIds) ? inviteeIds : []).map(Number))]
    .filter(id => id && id !== req.session.userId && !mitIds.includes(id));

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const slotCheck = await client.query(
      `SELECT sl.id, sl.typ, sl.thema, sl.geschlossen, COALESCE(sub.nur_zugewiesen, false) AS "nurZugewiesen",
              (sl.datum < CURRENT_DATE) AS vorbei
       FROM talking_slots sl LEFT JOIN subjects sub ON sub.id = sl.subject_id
       WHERE sl.id=$1 AND sl.klasse=$2`,
      [slotId, req.session.klasse]
    );
    if (!slotCheck.rows.length) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Termin nicht gefunden' });
    }
    // Lernberatung & Co. vergibt ausschliesslich die Lernbegleitung.
    if (slotCheck.rows[0].nurZugewiesen && req.session.role !== 'admin') {
      await client.query('ROLLBACK');
      return res.status(403).json({ error: 'Diesen Termin vergibt die Lernbegleitung.' });
    }
    // Fuer weitere Anmeldungen geschlossen - die Lernbegleitung darf weiterhin eintragen.
    if (slotCheck.rows[0].geschlossen && req.session.role !== 'admin') {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Dieser Termin nimmt keine weiteren Anmeldungen mehr an.' });
    }
    // Vergangene Termine sind fuer Schueler:innen zu - nachtraeglich buchen ergibt keinen
    // Sinn. Nachpflegen darf das nur die Lernbegleitung.
    if (slotCheck.rows[0].vorbei && req.session.role !== 'admin') {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Dieser Termin ist vorbei - sprich die Lernbegleitung an, wenn du nachgetragen werden willst.' });
    }
    // Ein ausgeschriebenes Thema gehört der Lernbegleitung - eine Buchung darf es nicht
    // überschreiben. Bei einem Fachbüro mit Thema wird deshalb gar nicht mehr gebucht,
    // sondern angefragt (POST /api/talking-slots/:id/request). Ein eigenes Thema setzen
    // Schüler:innen nur auf komplett freien Terminen.
    const slotThema = (slotCheck.rows[0].thema || '').trim();
    if (slotThema && (slotCheck.rows[0].typ || 'talk') === 'input' && req.session.role !== 'admin') {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Für dieses Fachbüro hat die Lernbegleitung schon ein Thema gesetzt - frage an, ob du mitmachen darfst.' });
    }
    const sessionThema = slotThema || (thema || '').trim();
    if (!sessionThema) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Fehlende Angaben' });
    }
    const istTalk = (slotCheck.rows[0].typ || 'talk') === 'talk';
    if (mitIds.length && !istTalk) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Gemeinsam vortragen gibt es nur bei Talks.' });
    }
    // Talks: so viele Vortragende und Zuhoerende, wie das Fach je Talk vorsieht (Standard 1-2 und
    // 2-5). Die Mindestzahl Zuhoerende hoechstens so gross wie die Zahl der Mitschueler:innen, die es
    // ueberhaupt gibt. Input ist Solo-buchbar (0 Eingeladene erlaubt). Gilt nur hier beim Buchen:
    // schon gebuchte Talks bleiben gueltig, auch wenn das Fach spaeter anders eingestellt wird.
    if (istTalk) {
      const g = await talkGrenzen(client, slotId);
      const vortragende = 1 + mitIds.length;
      if (vortragende > g.maxV || vortragende < g.minV) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: g.maxV === 1
          ? 'In diesem Fach hält eine Person den Talk allein.'
          : vortragende > g.maxV
            ? `Höchstens ${g.maxV} Personen tragen gemeinsam vor.`
            : `In diesem Fach tragen mindestens ${g.minV} Personen gemeinsam vor – wähle, mit wem du vorträgst.` });
      }
      const andere = await client.query(
        `SELECT count(*)::int AS n FROM users
         WHERE role='student' AND klasse=$1 AND aktiv=true AND NOT (id = ANY($2::int[]))`,
        [req.session.klasse, [req.session.userId, ...mitIds]]);
      // Ein anderes Format kann ohne Zuhoerende auskommen (minZ 0, 2026-12-03) - im Fach sind es
      // immer mindestens 1.
      const noetig = g.minZ <= 0 ? 0 : Math.max(1, Math.min(g.minZ, andere.rows[0].n));
      if (ids.length < noetig || ids.length > g.maxZ) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: ids.length > g.maxZ
          ? (g.maxZ <= 0 ? 'Zu diesem Termin lädt man niemanden zum Zuhören ein.' : `Höchstens ${g.maxZ} Personen zum Zuhören einladen.`)
          : noetig === 1 ? 'Für einen Talk mindestens eine Person zum Zuhören einladen.'
          : `Für einen Talk mindestens ${noetig} Personen zum Zuhören einladen.` });
      }
    }
    // Überschneidungsschutz: der/die Buchende darf zu dieser Zeit nicht schon belegt sein.
    const konflikt = await hasScheduleConflict(req.session.userId, slotId);
    if (konflikt) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: konfliktText(konflikt, 'Zeitkonflikt: Du hast zu dieser Uhrzeit bereits einen anderen Termin.') });
    }
    const alleIds = [...ids, ...mitIds];
    if (alleIds.length) {
      const validInvitees = await client.query(
        'SELECT id FROM users WHERE id = ANY($1) AND role=$2 AND klasse=$3',
        [alleIds, 'student', req.session.klasse]
      );
      if (validInvitees.rows.length !== alleIds.length) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'Ungültige eingeladene Person' });
      }
    }
    const sessionResult = await client.query(
      'INSERT INTO talking_sessions (slot_id, presenter_id, thema) VALUES ($1,$2,$3) RETURNING id',
      [slotId, req.session.userId, sessionThema]
    );
    const sessionId = sessionResult.rows[0].id;
    // Fachbüro: wer mitgebracht wird, ist dabei (seit 2026-10-04 ohne Zusage, austragen
    // kann man sich selbst). Bei Talks sagen die Eingeladenen zu oder ab.
    for (const listenerId of ids) {
      await client.query(
        'INSERT INTO talking_invitations (session_id, listener_id, status) VALUES ($1,$2,$3)',
        [sessionId, listenerId, istTalk ? 'eingeladen' : 'angenommen']
      );
    }
    // Weitere Vortragende werden gefragt wie alle anderen: sie sagen zu oder ab.
    for (const mitId of mitIds) {
      await client.query(
        `INSERT INTO talking_invitations (session_id, listener_id, rolle) VALUES ($1,$2,'vortrag')`,
        [sessionId, mitId]
      );
    }
    await client.query('COMMIT');
    res.json({ ok: true, sessionId });
  } catch(e) {
    await client.query('ROLLBACK');
    if (e.code === '23505') return res.status(409).json({ error: 'Termin bereits gebucht' });
    res.status(500).json({ error: 'Serverfehler' });
  } finally {
    client.release();
  }
});

app.post('/api/talking-sessions/:id/invite', requireLogin, async (req, res) => {
  try {
    const { inviteeIds } = req.body;
    const mitIds = [...new Set((Array.isArray(req.body.coPresenterIds) ? req.body.coPresenterIds : []).map(Number))]
      .filter(id => id && id !== req.session.userId);
    if ((!Array.isArray(inviteeIds) || !inviteeIds.length) && !mitIds.length)
      return res.status(400).json({ error: 'Fehlende Angaben' });
    const session = await pool.query(
      `SELECT ts.id, ts.presented_status, ts.slot_id, sl.typ FROM talking_sessions ts
       JOIN talking_slots sl ON sl.id = ts.slot_id WHERE ts.id=$1 AND ts.presenter_id=$2`,
      [req.params.id, req.session.userId]
    );
    if (!session.rows.length) return res.status(404).json({ error: 'Nicht gefunden' });
    if (session.rows[0].presented_status !== 'ausstehend')
      return res.status(409).json({ error: 'Vortrag bereits bewertet, keine Einladungen mehr möglich' });
    const ids = [...new Set((Array.isArray(inviteeIds) ? inviteeIds : []).map(Number))]
      .filter(id => id && id !== req.session.userId && !mitIds.includes(id));
    if (!ids.length && !mitIds.length) return res.status(400).json({ error: 'Fehlende Angaben' });
    // Erst alles pruefen, dann schreiben - sonst bliebe bei einer ungueltigen Person eine halbe
    // Aenderung stehen. Die Grenzen des Fachs zaehlen, wer schon dabei ist (ohne Absagen).
    const istTalk = (session.rows[0].typ || 'talk') === 'talk';
    if (mitIds.length && !istTalk) return res.status(400).json({ error: 'Gemeinsam vortragen gibt es nur bei Talks.' });
    const bisher = await pool.query(
      `SELECT listener_id, status, rolle, attended_status FROM talking_invitations WHERE session_id=$1`, [req.params.id]);
    const aktiv = bisher.rows.filter(r => r.status !== 'abgelehnt');
    if (istTalk) {
      const g = await talkGrenzen(pool, session.rows[0].slot_id);
      const mitSchon = aktiv.filter(r => r.rolle === 'vortrag').length;
      if (mitIds.length && 1 + mitSchon + mitIds.length > g.maxV)
        return res.status(409).json({ error: g.maxV === 1 ? 'In diesem Fach hält eine Person den Talk allein.'
          : `Höchstens ${g.maxV} Personen tragen gemeinsam vor.` });
      const zuSchon = aktiv.filter(r => r.rolle !== 'vortrag').length;
      const zuNeu = ids.filter(id => !aktiv.some(r => r.listener_id === id)).length;
      if (zuNeu && zuSchon + zuNeu > g.maxZ)
        return res.status(409).json({ error: `Höchstens ${g.maxZ} Personen zum Zuhören – ${zuSchon} sind schon eingeladen.` });
    }
    // Wer schon auf der Liste steht (und nicht abgesagt hat), wird nicht zugleich Vortragende:r.
    const doppelt = mitIds.find(id => aktiv.some(r => r.listener_id === id));
    if (doppelt) return res.status(409).json({ error: 'Diese Person steht schon auf der Liste – erst ausladen.' });
    // Eine abgesagte Zeile wird unten neu gestellt - aber nie eine, an der schon eine Bewertung haengt.
    const bewertet = mitIds.find(id => bisher.rows.some(r => r.listener_id === id && r.attended_status !== 'ausstehend'));
    if (bewertet) return res.status(409).json({ error: 'Für diese Person ist hier schon eine Bewertung eingetragen.' });
    const alle = [...ids, ...mitIds];
    const validInvitees = await pool.query(
      'SELECT id FROM users WHERE id = ANY($1) AND role=$2 AND klasse=$3',
      [alle, 'student', req.session.klasse]
    );
    if (validInvitees.rows.length !== alle.length)
      return res.status(400).json({ error: 'Ungültige eingeladene Person' });
    for (const mitId of mitIds) {
      // Hat schon einmal abgesagt: dieselbe Zeile neu stellen (UNIQUE je Buchung und Person).
      await pool.query(
        `INSERT INTO talking_invitations (session_id, listener_id, rolle) VALUES ($1,$2,'vortrag')
         ON CONFLICT (session_id, listener_id)
         DO UPDATE SET status='eingeladen', rolle='vortrag', updated_at=NOW()`,
        [req.params.id, mitId]);
    }
    for (const listenerId of ids) {
      await pool.query(
        'INSERT INTO talking_invitations (session_id, listener_id, status) VALUES ($1,$2,$3) ON CONFLICT (session_id, listener_id) DO NOTHING',
        [req.params.id, listenerId, istTalk ? 'eingeladen' : 'angenommen']
      );
    }
    res.json({ ok: true });
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

// Presenter lädt eine bereits eingeladene Person wieder aus (solange noch nichts bewertet wurde).
app.delete('/api/talking-invitations/:id', requireLogin, async (req, res) => {
  try {
    const inv = await pool.query(
      `SELECT ti.id, ti.attended_status, ts.presented_status, ts.presenter_id
       FROM talking_invitations ti JOIN talking_sessions ts ON ts.id = ti.session_id
       WHERE ti.id=$1`,
      [req.params.id]
    );
    if (!inv.rows.length) return res.status(404).json({ error: 'Nicht gefunden' });
    const row = inv.rows[0];
    if (row.presenter_id !== req.session.userId) return res.status(403).json({ error: 'Kein Zugriff' });
    if (row.presented_status !== 'ausstehend')
      return res.status(409).json({ error: 'Vortrag bereits bewertet, Einladungen können nicht mehr geändert werden' });
    if (row.attended_status !== 'ausstehend')
      return res.status(409).json({ error: 'Teilnahme bereits bewertet, kann nicht mehr entfernt werden' });
    await pool.query('DELETE FROM talking_invitations WHERE id=$1', [req.params.id]);
    res.json({ ok: true });
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

// Admin entfernt nachträglich eine Person aus einem Talk (Zuhören) oder Input (Teilnahme) - z.B.
// wenn jemand versehentlich zugewiesen wurde. Gleiche Bewertungs-Guards wie beim Presenter-Auslad-
// Endpunkt oben, zusätzlich auf die eigene Klasse gescoped (Admins verwalten nur ihre Klasse).
// Mit body.nachbuchen === true (🤒, seit 2026-11-25, nur Talks) bekommt die Person "Bitte neu
// buchen" - deshalb als Transaktion: Austragen und Aufforderung nur zusammen.
app.delete('/api/admin/talking-invitations/:id', requireAdmin, async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Immer mit "return await fehler(...)" - siehe Presenter-Tausch.
    const fehler = async (code, text) => { await client.query('ROLLBACK'); return res.status(code).json({ error: text }); };
    const inv = await client.query(
      `SELECT ti.id, ti.attended_status, ti.listener_id AS uid, ti.rolle, ts.presented_status, ${NACHBUCHEN_TERMIN_FELDER}
       FROM talking_invitations ti
       JOIN talking_sessions ts ON ts.id = ti.session_id
       JOIN talking_slots sl ON sl.id = ts.slot_id
       WHERE ti.id=$1 FOR UPDATE OF ti`,
      [req.params.id]
    );
    if (!inv.rows.length) return await fehler(404, 'Nicht gefunden');
    const row = inv.rows[0];
    if (row.klasse !== req.session.klasse) return await fehler(403, 'Kein Zugriff');
    // Der Schutz "schon bewertet" gilt nur fuer TALKS: dort haengen an der Bewertung
    // Flammen, die beim Loeschen lautlos verschwaenden. Am Fachbuero gibt es keine
    // Flammen - der Haken ist reine Anwesenheit und muss korrigierbar bleiben, auch
    // wenn schon "da gewesen" oder "gefehlt" eingetragen ist.
    // Dass der Vortrag der buchenden Person schon bewertet ist, sperrt nichts: nachtraeglich
    // korrigieren, wer dabei war, soll gehen - geschuetzt ist nur die eigene Bewertung der Zeile.
    // Ein ✗ (nicht_erledigt) traegt nie Flammen (talkErgebnis) und sperrt deshalb nicht: wer
    // krank war und versehentlich ✗ bekam, kommt mit 🤒 trotzdem heraus (2026-11-18).
    if ((row.typ || 'talk') !== 'input' && row.attended_status === 'erledigt')
      return await fehler(409, 'Teilnahme bereits bewertet, kann nicht mehr entfernt werden - erst die Bewertung auf "ausstehend" zurücksetzen');
    await client.query('DELETE FROM talking_invitations WHERE id=$1', [row.id]);
    if (req.body && req.body.nachbuchen === true && (row.typ || 'talk') === 'talk')
      await nachbuchenAnlegen(client, row, [{ uid: row.uid, rolle: row.rolle === 'vortrag' ? 'vortrag' : 'zuhoeren' }],
        'entschuldigt', req.session.userId);
    await client.query('COMMIT');
    // Ohne vortragende Person und ohne verbliebene Teilnehmende hängt am Termin nichts
    // mehr - dann wird er wieder frei, statt als leere Buchung stehen zu bleiben.
    await dropEmptySession(row.sessionId);
    res.json({ ok: true });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    res.status(500).json({ error: 'Serverfehler' });
  } finally { client.release(); }
});

// Annehmen/Ablehnen geht nur, solange die TS des Presenters noch nicht bewertet wurde (presented_status
// 'ausstehend'). Danach entscheidet ausschließlich die Zuhören-Bewertung der Lernbegleitung (attended_status),
// ob die Person teilgenommen hat - das nachträgliche Ablehnen einer bereits stattgefundenen TS ergibt keinen Sinn.
// Schüler:in macht bei einem Fachbüro mit. Seit 2026-10-04 ohne Zusage der Lernbegleitung:
// wer eingetragen ist, hat teilgenommen - wer doch nicht da war, nimmt die Lernbegleitung
// heraus (bis dahin hiess das "Mitmachen anfragen" und ergab eine Zeile 'angefragt').
// Bewusst nur für Fachbüros: bei Talks lädt die vortragende Person ein. Einstieg ist der
// SLOT, nicht die Session: Auch ein noch ungebuchter Termin kann bereits ein ausgeschriebenes
// Thema haben. Dann gehört das Thema der Lernbegleitung, gebucht wird er nicht mehr, und die
// Runde entsteht mit der ersten Person, die mitmacht - ohne vortragende Person, genau wie bei
// einer Zuweisung durch die Lernbegleitung.
app.post('/api/talking-slots/:id/request', requireLogin, async (req, res) => {
  try {
    if (req.session.role !== 'student') return res.status(403).json({ error: 'Nur Schüler:innen können mitmachen' });
    const slotRes = await pool.query(`
      SELECT sl.id, sl.typ, sl.thema, sl.geschlossen, sl.gruppenarbeit, COALESCE(sub.nur_zugewiesen, false) AS "nurZugewiesen",
             (sl.datum < CURRENT_DATE) AS vorbei,
             ts.id AS "sessionId", ts.presenter_id AS "presenterId", ts.presented_status AS "presentedStatus"
      FROM talking_slots sl
      LEFT JOIN subjects sub ON sub.id = sl.subject_id
      LEFT JOIN talking_sessions ts ON ts.slot_id = sl.id
      WHERE sl.id=$1 AND sl.klasse=$2
    `, [req.params.id, req.session.klasse]);
    if (!slotRes.rows.length) return res.status(404).json({ error: 'Termin nicht gefunden' });
    const s = slotRes.rows[0];
    if ((s.typ || 'talk') !== 'input') return res.status(400).json({ error: 'Anfragen gibt es nur bei Fachbüro-Terminen' });
    // Zu einer Lernberatung meldet man sich nicht selbst an.
    if (s.nurZugewiesen) return res.status(403).json({ error: 'Diesen Termin vergibt die Lernbegleitung.' });
    if (s.geschlossen) return res.status(409).json({ error: 'Dieser Termin nimmt keine weiteren Anmeldungen mehr an.' });
    // Nach dem Termin gibt es nichts mehr anzufragen - wer doch da war, wird von der
    // Lernbegleitung nachgetragen.
    if (s.vorbei) return res.status(409).json({ error: 'Dieser Termin ist vorbei - sprich die Lernbegleitung an, wenn du nachgetragen werden willst.' });
    // Kein "schon abgeschlossen" mehr ueber presented_status: beim Fachbuero bestaetigt niemand
    // mehr eine Anwesenheit - geschlossen und vorbei (oben) entscheiden allein.
    if (s.presenterId === req.session.userId) return res.status(409).json({ error: 'Du hast diesen Termin selbst gebucht' });
    const slotThema = (s.thema || '').trim();
    // Ein ganz freier Termin (weder Thema noch Session) wird gebucht, nicht angefragt.
    if (!s.sessionId && !slotThema) return res.status(400).json({ error: 'Dieser Termin ist noch ganz frei - du kannst ihn direkt buchen.' });

    let vorhanden = null;
    if (s.sessionId) {
      const existing = await pool.query(
        'SELECT id, status FROM talking_invitations WHERE session_id=$1 AND listener_id=$2',
        [s.sessionId, req.session.userId]
      );
      vorhanden = existing.rows[0] || null;
      if (vorhanden && vorhanden.status === 'angenommen')
        return res.status(409).json({ error: 'Du bist bei diesem Termin schon eingetragen' });
    }
    // Gruppenarbeit (2026-12-02): gebucht gehoert sie einer Gruppe - per "Mitmachen" kommt nur, wer
    // schon auf ihrer Liste steht (z.B. eine alte Absage). Wer sich selbst ausgetragen hat (Zeile
    // geloescht), laesst sich von der buchenden Person oder der Lernbegleitung wieder eintragen.
    if (s.gruppenarbeit && s.sessionId && !vorhanden)
      return res.status(409).json({ error: '👥 Diese Gruppenarbeit hat schon eine Gruppe gebucht.' });
    const konflikt = await hasScheduleConflict(req.session.userId, s.id);
    if (konflikt)
      return res.status(409).json({ error: konfliktText(konflikt, 'Zeitkonflikt: Du hast zu dieser Uhrzeit schon einen Termin') });
    // Eine alte Anfrage, eine offene Einladung oder eine Absage wird zur Teilnahme.
    if (vorhanden) {
      await pool.query(`UPDATE talking_invitations SET status='angenommen', updated_at=NOW() WHERE id=$1`, [vorhanden.id]);
      return res.json({ ok: true });
    }

    let sessionId = s.sessionId;
    if (!sessionId) {
      // slot_id ist UNIQUE: fragen zwei Personen gleichzeitig an, gewinnt ein INSERT und das
      // andere bekommt über den Konflikt dieselbe Session-ID zurück (statt eines 500ers).
      const ins = await pool.query(
        `INSERT INTO talking_sessions (slot_id, presenter_id, thema) VALUES ($1,NULL,$2)
         ON CONFLICT (slot_id) DO UPDATE SET slot_id = EXCLUDED.slot_id RETURNING id`,
        [s.id, slotThema]
      );
      sessionId = ins.rows[0].id;
    }
    await pool.query(
      `INSERT INTO talking_invitations (session_id, listener_id, status) VALUES ($1,$2,'angenommen')
       ON CONFLICT (session_id, listener_id) DO NOTHING`,
      [sessionId, req.session.userId]
    );
    res.json({ ok: true });
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

// Lernbegleitung entscheidet über eine Anfrage: zusagen (-> 'angenommen') oder ablehnen
// (Zeile wird gelöscht, damit die Person bei Bedarf erneut anfragen kann).
app.post('/api/admin/talking-invitations/:id/decide', requireAdmin, async (req, res) => {
  try {
    const { accept } = req.body;
    if (typeof accept !== 'boolean') return res.status(400).json({ error: 'Ungültig' });
    const inv = await pool.query(`
      SELECT ti.id, ti.status, ti.listener_id AS "listenerId", ts.id AS "sessionId", ts.slot_id AS "slotId", lu.username
      FROM talking_invitations ti
      JOIN talking_sessions ts ON ts.id = ti.session_id
      JOIN talking_slots sl ON sl.id = ts.slot_id
      JOIN users lu ON lu.id = ti.listener_id
      WHERE ti.id=$1 AND sl.klasse=$2
    `, [req.params.id, req.session.klasse]);
    if (!inv.rows.length) return res.status(404).json({ error: 'Nicht gefunden' });
    const row = inv.rows[0];
    if (row.status !== 'angefragt') return res.status(409).json({ error: 'Das ist keine offene Anfrage' });

    if (!accept) {
      await pool.query('DELETE FROM talking_invitations WHERE id=$1', [req.params.id]);
      // War das die einzige Anfrage an einem nur ausgeschriebenen Fachbüro, ist der Termin
      // danach wieder frei - sonst blockierte ihn eine abgelehnte Anfrage dauerhaft.
      await dropEmptySession(row.sessionId);
      return res.json({ ok: true, accepted: false });
    }
    const konflikt = await hasScheduleConflict(row.listenerId, row.slotId);
    if (konflikt)
      return res.status(409).json({ error: konfliktText(konflikt, `Zeitkonflikt: ${row.username} hat zu dieser Uhrzeit inzwischen einen anderen Termin`, row.username) });
    await pool.query(`UPDATE talking_invitations SET status='angenommen', updated_at=NOW() WHERE id=$1`, [req.params.id]);
    res.json({ ok: true, accepted: true });
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

// Schüler:in trägt sich selbst wieder aus einem Fachbüro aus (seit 2026-10-04: Mitmachen
// geht ohne Zusage, also muss man es auch selbst zurücknehmen können) - oder zieht eine
// alte, noch offene Anfrage zurück. Die Zeile wird gelöscht, damit man später wieder
// mitmachen kann. Nur bis zum Termintag und nur, was man selbst eingetragen hat bzw.
// wozu man mitgebracht wurde: eine Zuweisung der Lernbegleitung bleibt (dafür gibt es das
// Gespräch), und bei Talks wird eine Einladung beantwortet (respond), nicht zurückgezogen.
app.post('/api/talking-invitations/:id/withdraw', requireLogin, async (req, res) => {
  try {
    const inv = await pool.query(`
      SELECT ti.id, ti.status, ti.herkunft, ts.id AS "sessionId", sl.typ,
             COALESCE(sub.nur_zugewiesen, false) AS "nurZugewiesen", (sl.datum < CURRENT_DATE) AS vorbei
      FROM talking_invitations ti
      JOIN talking_sessions ts ON ts.id = ti.session_id
      JOIN talking_slots sl ON sl.id = ts.slot_id
      LEFT JOIN subjects sub ON sub.id = sl.subject_id
      WHERE ti.id=$1 AND ti.listener_id=$2 AND sl.klasse=$3
    `, [req.params.id, req.session.userId, req.session.klasse]);
    if (!inv.rows.length) return res.status(404).json({ error: 'Nicht gefunden' });
    const z = inv.rows[0];
    const fachbueroDabei = z.typ === 'input' && !z.nurZugewiesen && z.status === 'angenommen' && z.herkunft !== 'zugewiesen';
    if (z.status !== 'angefragt' && !fachbueroDabei)
      return res.status(409).json({ error: 'Das kannst du nicht selbst zurücknehmen - sprich die Lernbegleitung an.' });
    if (fachbueroDabei && z.vorbei)
      return res.status(409).json({ error: 'Der Termin ist vorbei - sprich die Lernbegleitung an.' });
    await pool.query('DELETE FROM talking_invitations WHERE id=$1', [req.params.id]);
    // War das die einzige Anfrage an einem nur ausgeschriebenen Fachbüro, ist der
    // Termin danach wieder frei.
    await dropEmptySession(inv.rows[0].sessionId);
    res.json({ ok: true });
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

// Schüler:in nimmt einen ihr ZUGEWIESENEN Termin zur Kenntnis ("Alles klar").
// Das ist ausdrücklich KEINE Zusage - abgelehnt wird eine Zuweisung nicht, dafür gibt es
// das Gespräch. Es beantwortet nur die Frage, die sich die Lernbegleitung sonst selbst
// beantworten muss: "weiß die Person schon davon, oder muss ich sie noch ansprechen?"
app.post('/api/talking-invitations/:id/gesehen', requireLogin, async (req, res) => {
  try {
    const r = await pool.query(`
      UPDATE talking_invitations ti SET gesehen_am = NOW(), updated_at = NOW()
      FROM talking_sessions ts, talking_slots sl
      WHERE ti.session_id = ts.id AND ts.slot_id = sl.id
        AND ti.id = $1 AND ti.listener_id = $2 AND sl.klasse = $3
        AND ti.herkunft = 'zugewiesen' AND ti.gesehen_am IS NULL
      RETURNING ti.id
    `, [req.params.id, req.session.userId, req.session.klasse]);
    if (!r.rows.length) return res.status(404).json({ error: 'Nicht gefunden oder schon bestätigt' });
    res.json({ ok: true });
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

app.post('/api/talking-invitations/:id/respond', requireLogin, async (req, res) => {
  try {
    const { accept } = req.body;
    // Zusagen nur ohne Zeitkonflikt: die Person darf zur Slot-Zeit nicht schon belegt sein.
    if (accept) {
      const slot = await pool.query(`
        SELECT ts.slot_id FROM talking_invitations ti
        JOIN talking_sessions ts ON ts.id = ti.session_id
        WHERE ti.id=$1 AND ti.listener_id=$2 AND ts.presented_status='ausstehend'
      `, [req.params.id, req.session.userId]);
      const konflikt = slot.rows.length && await hasScheduleConflict(req.session.userId, slot.rows[0].slot_id);
      if (konflikt)
        return res.status(409).json({ error: konfliktText(konflikt, 'Zeitkonflikt: Du hast zu dieser Uhrzeit bereits einen anderen Termin.') });
    }
    const status = accept ? 'angenommen' : 'abgelehnt';
    const r = await pool.query(`
      UPDATE talking_invitations ti SET status=$1, updated_at=NOW()
      FROM talking_sessions ts
      WHERE ti.session_id = ts.id AND ti.id=$2 AND ti.listener_id=$3 AND ts.presented_status='ausstehend'
      RETURNING ti.id
    `, [status, req.params.id, req.session.userId]);
    if (!r.rows.length) return res.status(409).json({ error: 'Dieser Mathe-Talk wurde bereits bewertet - Einladung kann nicht mehr beantwortet werden.' });
    res.json({ ok: true });
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

// Lernbegleitung. typ='talk' (default) oder 'input'; dauer in Minuten (Default 45).
app.post('/api/admin/talking-slots', requireAdmin, async (req, res) => {
  try {
    const { datum, uhrzeit, ort, halbjahr, recurring, typ, dauer, subjectId, teacherId, thema } = req.body;
    const slotTyp = typ === 'input' ? 'input' : 'talk';
    // Input-Slots brauchen kein Halbjahr (nicht in die Pokale-Zählung eingebunden).
    if (slotTyp === 'talk' && !halbjahr) return res.status(400).json({ error: 'Fehlende Angaben' });
    const slotDauer = Math.min(600, Math.max(5, parseInt(dauer) || 45));
    let subjId = subjectId, nurZugewiesen = false;
    if (!subjId) {
      const mathe = await pool.query("SELECT id FROM subjects WHERE key='mathe'");
      subjId = mathe.rows[0].id;
    } else {
      const check = await pool.query('SELECT id, COALESCE(nur_zugewiesen, false) AS nz FROM subjects WHERE id=$1', [subjId]);
      if (!check.rows.length) return res.status(400).json({ error: 'Ungültiges Fach' });
      nurZugewiesen = check.rows[0].nz;
    }
    // Gruppenarbeit (2026-12-02): nur Fachbueros, die man bucht (nicht Lernberatung & Co.). Das
    // Thema bringt die Gruppe mit. Mit `bis` wird der Zeitraum ab uhrzeit in Termine der Dauer
    // geteilt - je Termin eine Gruppe (z.B. 10:45-12:15 bei 15 Min -> 6 Termine).
    // Seit 2026-12-03 ist sie NUR DER RAUM: ohne Lernbegleitung, sie belegt deren Zeit nicht und
    // zaehlt nicht als Fachbuero-Teilnahme (Halbjahr-Uebersicht, Tool, Flammen).
    const gruppenarbeit = slotTyp === 'input' && !nurZugewiesen && req.body.gruppenarbeit === true;
    // Anderes Format statt "Talk" (2026-12-03) - nur an Talks.
    const fmt = talkFormatLesen(req.body.format);
    if (fmt.fehler) return res.status(400).json({ error: fmt.fehler });
    if (fmt.wert && fmt.wert.bezeichnung && slotTyp !== 'talk')
      return res.status(400).json({ error: 'Ein anderes Format gibt es nur bei Talks.' });
    const format = (slotTyp === 'talk' && fmt.wert) || { bezeichnung: null, zaehlt: true, minV: null, maxV: null, minZ: null, maxZ: null, fV: null, fZ: null };
    let zeiten = [uhrzeit || ''];
    if (gruppenarbeit && req.body.bis) {
      const a = parseUhrzeitMin(uhrzeit), b = parseUhrzeitMin(req.body.bis);
      if (a === null || b === null || b <= a) return res.status(400).json({ error: 'Bitte „Von“ und „Bis“ angeben – „Bis“ nach „Von“.' });
      const n = Math.floor((b - a) / slotDauer);
      if (n < 1) return res.status(400).json({ error: `Der Zeitraum ist kürzer als ein Termin (${slotDauer} Min).` });
      if (n > 24) return res.status(400).json({ error: 'Höchstens 24 Termine auf einmal – bitte den Zeitraum kürzen.' });
      const hhmm = m => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
      zeiten = Array.from({ length: n }, (_, i) => hhmm(a + i * slotDauer));
    }
    // Zugeordnete Lernbegleitung (admin_id) - Default die erstellende Person, überschreibbar auf einen
    // Mit-Admin derselben Klasse (z.B. wenn eine andere Lernbegleitung den Input tatsächlich hält).
    // Für Schüler:innen bei Input-Terminen sichtbar (siehe /api/calendar).
    // Eine Gruppenarbeit gehoert der anlegenden Person (sie darf sie aendern und loeschen) - eine
    // Lernbegleitung waehlt man dort nicht, es ist keine dabei.
    let teacherUserId = req.session.userId;
    if (teacherId && !gruppenarbeit && Number(teacherId) !== req.session.userId) {
      const t = await pool.query('SELECT id FROM users WHERE id=$1 AND klasse=$2 AND role=$3', [teacherId, req.session.klasse, 'admin']);
      if (!t.rows.length) return res.status(400).json({ error: 'Ungültige Lernbegleitung' });
      teacherUserId = t.rows[0].id;
    }
    const dates = [];
    if (recurring) {
      const { weekday, von, bis } = recurring;
      if (weekday === undefined || weekday === null || !von || !bis)
        return res.status(400).json({ error: 'Fehlende Angaben' });
      let d = new Date(von + 'T00:00:00');
      const end = new Date(bis + 'T00:00:00');
      if (isNaN(d) || isNaN(end) || end < d) return res.status(400).json({ error: 'Ungültiger Zeitraum' });
      while (d <= end) {
        // Lokaler Kalendertag (vorher toISOString: in einer Zeitzone oestlich von UTC wurde
        // daraus der Vortag - der Wochentag stimmte dann nicht mehr).
        if (d.getDay() === Number(weekday)) dates.push(isoTagLokal(d));
        d.setDate(d.getDate() + 1);
      }
      if (!dates.length) return res.status(400).json({ error: 'Kein passender Wochentag im Zeitraum' });
    } else {
      if (!datum) return res.status(400).json({ error: 'Fehlende Angaben' });
      dates.push(String(datum).slice(0, 10));
    }
    // Hoechstens 8 Wochen im Voraus: eine Reihe wird bis zum Stichtag angelegt (Rest gemeldet),
    // ein einzelner Termin dahinter gar nicht.
    const stichtag = planStichtag();
    const imRahmen = dates.filter(d => d <= stichtag);
    if (!imRahmen.length) return res.status(400).json({ error: planFristText(stichtag), stichtag });
    // Veranstaltung fuer die ganze Gruppe (2026-11-18): dort wird nichts angelegt - eine Reihe
    // laesst diese Tage aus und meldet sie (gesperrt), ein einzelner Termin wird abgelehnt.
    // Je Tag und Uhrzeit (Gruppenarbeit: mehrere am Tag); gemeldet wird je Tag und Veranstaltung einmal.
    const gesperrt = [], anlegen = [];
    for (const d of imRahmen) {
      for (const z of zeiten) {
        const v = await veranstaltungFuerAlle(req.session.klasse, d, z, slotDauer);
        if (!v) { anlegen.push({ d, z }); continue; }
        if (!gesperrt.some(g => g.datum === d && g.titel === v.titel)) gesperrt.push({ datum: d, titel: v.titel });
      }
    }
    if (!anlegen.length)
      return res.status(409).json({ error: `📌 Am ${tagKurz(gesperrt[0].datum)} ist in dieser Zeit „${gesperrt[0].titel}“ für die ganze Gruppe – da wird nichts angelegt.`, gesperrt });
    const neueIds = [];
    for (const { d, z } of anlegen) {
      const r = await pool.query(`
        INSERT INTO talking_slots (klasse, datum, uhrzeit, ort, halbjahr, admin_id, typ, dauer, subject_id, thema, gruppenarbeit,
                                   bezeichnung, zaehlt, min_vortragende, max_vortragende, min_zuhoerende, max_zuhoerende,
                                   flammen_vortrag, flammen_zuhoeren)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19) RETURNING id
      `, [req.session.klasse, d, z, ort || '', halbjahr || '', teacherUserId, slotTyp, slotDauer, subjId,
          gruppenarbeit ? '' : (thema || '').trim(), gruppenarbeit,
          format.bezeichnung, format.zaehlt, format.minV, format.maxV, format.minZ, format.maxZ, format.fV, format.fZ]);
      neueIds.push(r.rows[0].id);
    }
    // ids: damit der Aufrufer den erzeugten Termin weiterverwenden kann (z.B. einen
    // Wunsch daran haengen). Bei einer Serie ist der erste der frueheste.
    res.json({ ok: true, count: anlegen.length, ids: neueIds, gekuerzt: dates.length - imRahmen.length, stichtag, gesperrt });
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

// Termin verschieben (Datum/Uhrzeit/Ort/Halbjahr) - egal ob schon gebucht oder nicht.
// Verhindert Terminkonflikte: kein zweiter Slot derselben Klasse am selben Datum+Uhrzeit.
app.post('/api/admin/talking-slots/:id/reschedule', requireAdmin, async (req, res) => {
  try {
    const { datum, uhrzeit, ort, halbjahr, dauer, thema } = req.body;
    if (!datum) return res.status(400).json({ error: 'Fehlende Angaben' });
    const may = await mayManageSlot(req, req.params.id);
    if (!may.ok) return res.status(may.status).json({ error: may.error });
    // 8-Wochen-Frist: nicht hinter den Stichtag verschieben. Ein schon weiter entfernter Termin
    // (von vor der Frist) bleibt bearbeitbar, solange sein Datum bleibt.
    const stichtag = planStichtag();
    if (String(datum).slice(0, 10) > stichtag) {
      const alt = await pool.query(`SELECT to_char(datum,'YYYY-MM-DD') AS d FROM talking_slots WHERE id=$1`, [req.params.id]);
      if (!alt.rows.length || alt.rows[0].d !== String(datum).slice(0, 10))
        return res.status(400).json({ error: planFristText(stichtag), stichtag });
    }
    const vorher = await pool.query(
      `SELECT to_char(sl.datum,'YYYY-MM-DD') AS d, sl.uhrzeit, sl.dauer, sl.typ, sl.gruppenarbeit,
              COALESCE(sub.nur_zugewiesen, false) AS "nurZugewiesen"
       FROM talking_slots sl LEFT JOIN subjects sub ON sub.id = sl.subject_id WHERE sl.id=$1`, [req.params.id]);
    const v0 = vorher.rows[0];
    // Gruppenarbeit umstellen (Nutzerwunsch 2026-12-03): nur wenn mitgeschickt (true/false), und
    // zur Gruppenarbeit nur ein Fachbuero, das man bucht. Wer schon eingetragen ist, bleibt dabei.
    const gaNeu = typeof req.body.gruppenarbeit === 'boolean' ? req.body.gruppenarbeit : null;
    if (gaNeu && v0 && (v0.typ !== 'input' || v0.nurZugewiesen))
      return res.status(400).json({ error: 'Gruppenarbeit gibt es nur beim Fachbüro.' });
    const gruppenarbeit = gaNeu === null ? !!(v0 && v0.gruppenarbeit) : gaNeu;
    // Fachbuero (Raum) einer Gruppenarbeit umstellen (2026-12-03): sie ist an kein Fach gebunden.
    // Nur mitgeschickt aendert es sich; Ziel ist ein Fachbuero, das man bucht.
    let fachNeu = null;
    if (req.body.subjectId != null) {
      if (!gruppenarbeit || !v0 || v0.typ !== 'input')
        return res.status(400).json({ error: 'Das Fachbüro lässt sich nur bei einer Gruppenarbeit umstellen.' });
      const f = await pool.query('SELECT id FROM subjects WHERE id=$1 AND NOT nur_zugewiesen', [parseInt(req.body.subjectId) || 0]);
      if (!f.rows.length) return res.status(400).json({ error: 'Dieses Fachbüro gibt es nicht.' });
      fachNeu = f.rows[0].id;
    }
    // Anderes Format (2026-12-03): nur wenn mitgeschickt (null = wieder Talk) und nur an Talks.
    // Flammen und Bewertungen bleiben gespeichert - ob sie zaehlen, entscheidet `zaehlt` beim Lesen.
    const fmt = talkFormatLesen(req.body.format);
    if (fmt.fehler) return res.status(400).json({ error: fmt.fehler });
    if (fmt.wert && fmt.wert.bezeichnung && v0 && v0.typ !== 'talk')
      return res.status(400).json({ error: 'Ein anderes Format gibt es nur bei Talks.' });
    const format = (fmt.wert && v0 && v0.typ === 'talk') ? fmt.wert : null;
    // Kollisionsprüfung nur gegen Termine DERSELBEN Lernbegleitung: mehrere Fachbüros
    // (Mathe/Englisch/Deutsch) laufen bewusst parallel zur selben Zeit. Verboten ist nur,
    // dass eine Person zwei eigene Termine gleichzeitig hat. Slots ohne zuständige Person
    // (Altbestand, admin_id NULL) werden übersprungen - da gibt es niemanden, der doppelt kann.
    // Eine Gruppenarbeit (nur der Raum, ohne Lernbegleitung) kollidiert in keiner Richtung.
    // Für Schüler:innen greift davon unabhängig hasScheduleConflict() beim Buchen/Zuweisen.
    if (may.adminId != null && !gruppenarbeit) {
      const conflict = await pool.query(
        `SELECT id FROM talking_slots WHERE klasse=$1 AND datum=$2 AND uhrzeit=$3 AND id != $4 AND admin_id = $5
           AND NOT gruppenarbeit`,
        [req.session.klasse, datum, uhrzeit || '', req.params.id, may.adminId]
      );
      if (conflict.rows.length)
        return res.status(409).json({ error: 'Terminkonflikt: Diese Lernbegleitung hat zu dieser Zeit bereits einen eigenen Termin.' });
    }
    const slotDauer = Math.min(600, Math.max(5, parseInt(dauer) || 45));
    // Nicht in eine Veranstaltung fuer die ganze Gruppe verschieben (2026-11-18). Bleiben Tag,
    // Uhrzeit und Dauer, wird nichts geprueft - ein Termin von vor der Veranstaltung laesst
    // sich weiter bearbeiten (z.B. der Ort).
    if (!v0 || v0.d !== String(datum).slice(0, 10) || (v0.uhrzeit || '') !== (uhrzeit || '') || (v0.dauer || 45) !== slotDauer) {
      const sperre = await veranstaltungFuerAlle(req.session.klasse, String(datum).slice(0, 10), uhrzeit, slotDauer);
      if (sperre)
        return res.status(409).json({ error: `📌 In dieser Zeit ist „${sperre.titel}“ für die ganze Gruppe – dorthin lässt sich nichts verschieben.` });
    }
    const r = await pool.query(
      // Das Thema wird nur angefasst, wenn es mitgeschickt wurde - sonst wuerde ein
      // Dialog ohne Themafeld (Talk oder schon gebucht) das ausgeschriebene loeschen.
      // Eine Gruppenarbeit hat kein ausgeschriebenes Thema (das bringt die Gruppe mit).
      `UPDATE talking_slots SET datum=$1, uhrzeit=$2, ort=$3, halbjahr=$4, dauer=$5,
              thema = CASE WHEN $10::boolean THEN '' WHEN $8::boolean THEN $9 ELSE thema END,
              gruppenarbeit = $10::boolean,
              bezeichnung = CASE WHEN $11::boolean THEN $12::text ELSE bezeichnung END,
              zaehlt = CASE WHEN $11::boolean THEN $13::boolean ELSE zaehlt END,
              min_vortragende = CASE WHEN $11::boolean THEN $14::int ELSE min_vortragende END,
              max_vortragende = CASE WHEN $11::boolean THEN $15::int ELSE max_vortragende END,
              min_zuhoerende = CASE WHEN $11::boolean THEN $16::int ELSE min_zuhoerende END,
              max_zuhoerende = CASE WHEN $11::boolean THEN $17::int ELSE max_zuhoerende END,
              flammen_vortrag = CASE WHEN $11::boolean THEN $19::int ELSE flammen_vortrag END,
              flammen_zuhoeren = CASE WHEN $11::boolean THEN $20::int ELSE flammen_zuhoeren END,
              subject_id = COALESCE($18::int, subject_id)
       WHERE id=$6 AND klasse=$7 RETURNING id`,
      [datum, uhrzeit || '', ort || '', halbjahr || '', slotDauer, req.params.id, req.session.klasse,
       thema !== undefined, (thema || '').trim(), gruppenarbeit,
       !!format, format ? format.bezeichnung : null, format ? format.zaehlt : true,
       format ? format.minV : null, format ? format.maxV : null, format ? format.minZ : null, format ? format.maxZ : null, fachNeu,
       format ? format.fV : null, format ? format.fZ : null]
    );
    if (!r.rows.length) return res.status(404).json({ error: 'Nicht gefunden' });
    // Ein nachträglich geändertes Fachbüro-Thema muss auch in einer schon angelegten Session
    // ankommen (Zuweisung oder Anfrage, presenter_id IS NULL) - sonst stünde im Kalender
    // weiter der alte Titel. Selbst gebuchte Themen von Schüler:innen bleiben unangetastet.
    if (thema !== undefined && (thema || '').trim() && !gruppenarbeit) {
      await pool.query(
        `UPDATE talking_sessions SET thema=$1, updated_at=NOW() WHERE slot_id=$2 AND presenter_id IS NULL`,
        [(thema || '').trim(), req.params.id]
      );
    }
    res.json({ ok: true });
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

// Vorschlaege fuer die Bezeichnung eines anderen Formats (2026-12-03): die im Fach schon benutzten,
// zuletzt benutzte zuerst - je mit den Einstellungen vom letzten Mal (zaehlt, Grenzen), damit
// die Auswahl eines Vorschlags sie gleich mit einsetzen kann.
app.get('/api/admin/talk-formate', requireAdmin, async (req, res) => {
  try {
    const subjectId = parseInt(req.query.subjectId);
    if (!Number.isInteger(subjectId)) return res.status(400).json({ error: 'Fehlende Angaben' });
    const r = await pool.query(`
      SELECT * FROM (
        SELECT DISTINCT ON (s.bezeichnung) ${SLOT_FORMAT_FELDER('s')}, to_char(s.datum,'YYYY-MM-DD') AS zuletzt
        FROM talking_slots s
        WHERE s.klasse=$1 AND s.subject_id=$2 AND s.typ='talk' AND s.bezeichnung IS NOT NULL
        ORDER BY s.bezeichnung, s.datum DESC, s.id DESC) x
      ORDER BY zuletzt DESC, bezeichnung LIMIT 20`, [req.session.klasse, subjectId]);
    res.json(r.rows);
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

app.get('/api/admin/talking-slots', requireAdmin, async (req, res) => {
  try {
    // Default 'talk'/'mathe' -> bestehende Mathe-Talks-Admin-Ansicht bleibt unverändert.
    const typ = req.query.typ === 'input' ? 'input' : 'talk';
    const subjectKey = req.query.subject || 'mathe';
    const r = await pool.query(`
      SELECT s.id, s.datum, s.uhrzeit, s.ort, s.halbjahr, s.typ, s.dauer, s.subject_id AS "subjectId",
             s.thema AS "slotThema", s.geschlossen, s.ausfall, s.gruppenarbeit, ${SLOT_FORMAT_FELDER('s')},
             ts.id AS session_id, ts.thema, ts.presented_status AS "presentedStatus", ts.pokale, ts.quality_emoji AS "qualityEmoji", pu.username AS presenter_username,
             ts.presenter_id AS "presenterId",
             COALESCE(json_agg(json_build_object(
               'id', ti.id, 'listenerId', lu.id, 'username', lu.username,
               'status', ti.status, 'herkunft', ti.herkunft, 'gesehen', ti.gesehen_am IS NOT NULL,
               'attendedStatus', ti.attended_status,
               'pokale', ti.pokale, 'qualityEmoji', ti.quality_emoji
             )) FILTER (WHERE ti.id IS NOT NULL AND ti.rolle <> 'vortrag'), '[]') AS invitees,
             ${TALK_MITVORTRAG_JSON} AS "coPresenters"
      FROM talking_slots s
      JOIN subjects sub ON sub.id = s.subject_id
      LEFT JOIN talking_sessions ts ON ts.slot_id = s.id
      LEFT JOIN users pu ON pu.id = ts.presenter_id
      LEFT JOIN talking_invitations ti ON ti.session_id = ts.id
      LEFT JOIN users lu ON lu.id = ti.listener_id
      WHERE s.klasse=$1 AND s.typ=$2 AND sub.key=$3
      GROUP BY s.id, ts.id, pu.username
      ORDER BY s.datum DESC, s.uhrzeit
    `, [req.session.klasse, typ, subjectKey]);
    res.json(r.rows);
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

// ── Terminverwaltung (Nutzerwunsch 2026-10-31) ─────────────────────────────────
// Alle anstehenden Termine ab heute - Super-Admins sehen die des ganzen Tandems, alle anderen
// ihre eigenen (nur die duerfen sie auch aendern, siehe mayManageSlot). Je Termin, wer dabei
// ist, und ob schon etwas eingetragen ist (Bewertung, Anwesenheit) - dann bleibt er stehen.
const TERMIN_BEWERTET_SQL = `(ts.id IS NOT NULL AND (ts.presented_status <> 'ausstehend' OR EXISTS (
    SELECT 1 FROM talking_invitations bi WHERE bi.session_id = ts.id AND bi.attended_status <> 'ausstehend')))`;
app.get('/api/admin/termine', requireAdmin, async (req, res) => {
  try {
    const alle = await isSuperAdmin(req.session.userId);
    const r = await pool.query(`
      SELECT s.id, to_char(s.datum,'YYYY-MM-DD') AS datum, s.uhrzeit, s.dauer, s.ort, s.typ, s.bezeichnung,
             s.subject_id AS "subjectId", s.admin_id AS "adminId", au.username AS "adminName",
             COALESCE(NULLIF(ts.thema, ''), s.thema, '') AS thema,
             ts.id AS "sessionId", pu.username AS buchend,
             COALESCE((SELECT json_agg(lu.username ORDER BY ti.id)
                       FROM talking_invitations ti JOIN users lu ON lu.id = ti.listener_id
                       WHERE ti.session_id = ts.id AND ti.status <> 'abgelehnt'), '[]') AS beteiligte,
             ${TERMIN_BEWERTET_SQL} AS bewertet
      FROM talking_slots s
      LEFT JOIN users au ON au.id = s.admin_id
      LEFT JOIN talking_sessions ts ON ts.slot_id = s.id
      LEFT JOIN users pu ON pu.id = ts.presenter_id
      WHERE s.klasse = $1 AND s.datum >= CURRENT_DATE AND ($2::boolean OR s.admin_id = $3)
      ORDER BY s.datum, s.uhrzeit, s.id`, [req.session.klasse, alle, req.session.userId]);
    res.json({ superAdmin: alle, stichtag: planStichtag(), termine: r.rows });
  } catch (e) { res.status(500).json({ error: 'Serverfehler' }); }
});

// Mehrere Termine auf einmal. aktion:
//   'stornieren' - Buchungen raus (samt Einladungen), die Termine bleiben frei stehen
//   'loeschen'   - freie Termine loeschen; gebuchte nur mit gebuchteAuch (= absagen und loeschen)
// Je Termin gelten die Rechte wie einzeln (eigene oder Super-Admin). Vergangene Termine und
// solche, an denen schon etwas eingetragen ist, bleiben immer stehen - sonst gingen Ergebnisse
// verloren. Was nicht ging, kommt mit Grund zurueck. Alles in einer Transaktion.
app.post('/api/admin/termine/sammel', requireAdmin, async (req, res) => {
  const ids = [...new Set((Array.isArray(req.body.ids) ? req.body.ids : []).map(Number))].filter(Number.isInteger);
  const aktion = req.body.aktion;
  if (!ids.length || !['stornieren', 'loeschen'].includes(aktion)) return res.status(400).json({ error: 'Fehlende Angaben' });
  const gebuchteAuch = req.body.gebuchteAuch === true;
  const alle = await isSuperAdmin(req.session.userId);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const r = await client.query(`
      SELECT s.id, s.admin_id AS "adminId", (s.datum < CURRENT_DATE) AS vorbei, ts.id AS "sessionId",
             ${TERMIN_BEWERTET_SQL} AS bewertet
      FROM talking_slots s LEFT JOIN talking_sessions ts ON ts.slot_id = s.id
      WHERE s.klasse = $1 AND s.id = ANY($2::int[])
      FOR UPDATE OF s`, [req.session.klasse, ids]);
    const byId = new Map(r.rows.map(x => [x.id, x]));
    const erledigt = [], uebersprungen = [];
    for (const id of ids) {
      const t = byId.get(id);
      const weg = grund => uebersprungen.push({ id, grund });
      if (!t) { weg('nicht gefunden'); continue; }
      if (!alle && t.adminId !== req.session.userId) { weg('Termin einer anderen Lernbegleitung'); continue; }
      if (t.vorbei) { weg('schon vorbei'); continue; }
      if (t.bewertet) { weg('schon etwas eingetragen'); continue; }
      if (aktion === 'stornieren') {
        if (!t.sessionId) { weg('nicht gebucht'); continue; }
        await client.query('DELETE FROM talking_sessions WHERE id=$1', [t.sessionId]);
      } else {
        if (t.sessionId && !gebuchteAuch) { weg('gebucht'); continue; }
        if (t.sessionId) await client.query('DELETE FROM talking_sessions WHERE id=$1', [t.sessionId]);
        await client.query('DELETE FROM talking_slots WHERE id=$1', [id]);
      }
      erledigt.push(id);
    }
    await client.query('COMMIT');
    res.json({ ok: true, erledigt, uebersprungen });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    res.status(500).json({ error: 'Serverfehler' });
  } finally {
    client.release();
  }
});

// Einen gebuchten Termin loescht nur ?mitBuchung=1 - samt Buchung und Einladungen (ON DELETE
// CASCADE). Fuer einen Talk, der entschuldigt nicht stattgefunden hat (Nutzerwunsch 2026-11-05,
// Knopf unter "Noch zu bewerten"). Ist schon etwas bewertet, bleibt der Termin stehen - sonst
// gingen Flammen still verloren (erst zuruecksetzen, wie beim Herausnehmen von Beteiligten).
// Der Termin ist gesperrt, bis geloescht ist: eine Buchung dazwischen wartet und scheitert dann.
app.delete('/api/admin/talking-slots/:id', requireAdmin, async (req, res) => {
  const mitBuchung = req.query.mitBuchung === '1';
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Immer mit "return await fehler(...)" - siehe Presenter-Tausch.
    const fehler = async (code, text) => { await client.query('ROLLBACK'); return res.status(code).json({ error: text }); };
    const may = await mayManageSlot(req, req.params.id);
    if (!may.ok) return await fehler(may.status, may.error);
    const t = await client.query(`
      SELECT ${NACHBUCHEN_TERMIN_FELDER}, ${TERMIN_BEWERTET_SQL} AS bewertet
      FROM talking_slots sl LEFT JOIN talking_sessions ts ON ts.slot_id = sl.id
      WHERE sl.id=$1 AND sl.klasse=$2 FOR UPDATE OF sl`, [req.params.id, req.session.klasse]);
    if (!t.rows.length) return await fehler(404, 'Nicht gefunden');
    if (t.rows[0].sessionId && !mitBuchung) return await fehler(409, 'Termin ist bereits gebucht');
    if (t.rows[0].bewertet)
      return await fehler(409, 'Hier ist schon jemand bewertet - erst die Bewertungen zurücksetzen (nochmal tippen), dann löschen.');
    // "Bitte neu buchen" (2026-11-25) wie beim Stornieren - vor dem Loeschen einsammeln.
    const personen = await nachbuchenPersonen(client, t.rows[0], req.body && req.body.nachbuchen);
    await client.query('DELETE FROM talking_slots WHERE id=$1', [t.rows[0].slotId]);
    await nachbuchenAnlegen(client, t.rows[0], personen, 'storniert', req.session.userId);
    await client.query('COMMIT');
    res.json({ ok: true, nachbuchen: personen.length });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    res.status(500).json({ error: 'Serverfehler' });
  } finally { client.release(); }
});

// Admin erstellt eine Input-Session OHNE festen "Presenter" direkt und weist Schüler:innen zu
// (2026-08-06). Nutzt einen unbebuchten Slot; Terminkonflikte werden je Person geprüft, wer
// wegen Konflikt nicht zugewiesen wurde, kommt mit Grund in der Antwort zurück (kein Hard-Fail
// der ganzen Anfrage, damit konfliktfreie Personen trotzdem sofort zugewiesen werden).
app.post('/api/admin/talking-sessions', requireAdmin, async (req, res) => {
  try {
    const { slotId, thema, studentIds } = req.body;
    if (!slotId) return res.status(400).json({ error: 'Fehlende Angaben' });
    const slot = await pool.query('SELECT id, thema, ausfall FROM talking_slots WHERE id=$1 AND klasse=$2', [slotId, req.session.klasse]);
    if (!slot.rows.length) return res.status(404).json({ error: 'Termin nicht gefunden' });
    if (slot.rows[0].ausfall) return res.status(409).json({ error: 'Dieser Termin fällt aus – die Lernbegleitung ist krank.' });
    // Ist am Termin schon ein Thema ausgeschrieben, muss es hier nicht wiederholt werden.
    const sessionThema = (thema || '').trim() || (slot.rows[0].thema || '').trim();
    if (!sessionThema) return res.status(400).json({ error: 'Fehlende Angaben' });
    const existing = await pool.query('SELECT id FROM talking_sessions WHERE slot_id=$1', [slotId]);
    if (existing.rows.length) return res.status(409).json({ error: 'Termin bereits gebucht' });

    const { okIds, conflicts } = await assignStudentsToSlot(req.session.klasse, slotId, studentIds);

    const sessionResult = await pool.query(
      'INSERT INTO talking_sessions (slot_id, presenter_id, thema) VALUES ($1,NULL,$2) RETURNING id',
      [slotId, sessionThema]
    );
    const sessionId = sessionResult.rows[0].id;
    for (const uid of okIds) {
      await pool.query(
        // herkunft='zugewiesen': die Person ist dabei, hat aber nie zugestimmt - sonst
        // stünde in der Liste "zugesagt", obwohl sie nichts davon weiß.
        `INSERT INTO talking_invitations (session_id, listener_id, status, herkunft)
         VALUES ($1,$2,'angenommen','zugewiesen')`,
        [sessionId, uid]
      );
    }
    res.json({ ok: true, sessionId, assigned: okIds.length, conflicts });
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

// Lernbegleitung teilt einen freien TALK-Termin fest ein (Wunsch einer Kollegin, 2026-11-18): sie
// bestimmt, wer den Talk haelt - damit ist der Termin vergeben und kann nicht mehr von anderen
// gebucht werden. Wer mit vortraegt und wer zuhoert, traegt sie danach im Fenster "Beteiligte" ein
// (POST .../assign). Die Grenzen des Fachs gelten nur fuer Schueler:innen beim Buchen, der
// Zeitkonflikt auch hier. Rechte wie bei den anderen Zuweisungen (Klasse, keine Termin-Eigentuemerschaft).
app.post('/api/admin/talking-slots/:id/einteilen', requireAdmin, async (req, res) => {
  const uid = parseInt(req.body.userId);
  if (!uid) return res.status(400).json({ error: 'Bitte wählen, wer den Talk hält.' });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Immer mit "return await fehler(...)" - wie beim Austauschen der buchenden Person.
    const fehler = async (code, text) => { await client.query('ROLLBACK'); return res.status(code).json({ error: text }); };
    const slot = await client.query(
      `SELECT id, typ, thema FROM talking_slots WHERE id=$1 AND klasse=$2 FOR UPDATE`, [req.params.id, req.session.klasse]);
    if (!slot.rows.length) return await fehler(404, 'Termin nicht gefunden');
    const sl = slot.rows[0];
    if ((sl.typ || 'talk') !== 'talk') return await fehler(400, 'Nur bei Talks - beim Fachbüro über „+ einladen“.');
    // Ein ausgeschriebenes Thema gilt, wenn nichts anderes kommt - wie beim Buchen.
    const thema = (req.body.thema || '').trim() || (sl.thema || '').trim();
    if (!thema) return await fehler(400, 'Bitte ein Thema angeben.');
    const schon = await client.query('SELECT 1 FROM talking_sessions WHERE slot_id=$1', [sl.id]);
    if (schon.rows.length) return await fehler(409, 'Termin bereits gebucht');
    const wer = await client.query(
      `SELECT id FROM users WHERE id=$1 AND role='student' AND klasse=$2 AND aktiv=true`, [uid, req.session.klasse]);
    if (!wer.rows.length) return await fehler(400, 'Ungültige Person');
    const konflikt = await hasScheduleConflict(uid, sl.id);
    if (konflikt)
      return await fehler(409, konfliktText(konflikt, 'Zeitkonflikt: Die Person hat zu dieser Uhrzeit schon einen anderen Termin.', 'die Person'));
    const s = await client.query(
      'INSERT INTO talking_sessions (slot_id, presenter_id, thema) VALUES ($1,$2,$3) RETURNING id', [sl.id, uid, thema]);
    await client.query('COMMIT');
    res.json({ ok: true, sessionId: s.rows[0].id });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    // Gleichzeitig gebucht (slot_id ist eindeutig) - wie beim Buchen durch Schueler:innen.
    if (e.code === '23505') return res.status(409).json({ error: 'Termin bereits gebucht' });
    res.status(500).json({ error: 'Serverfehler' });
  } finally { client.release(); }
});

// Weitere Schüler:innen nachträglich zu einer bestehenden Session zuweisen (Talk oder Input),
// mit derselben Terminkonflikt-Prüfung + Feedback wie bei der Erstellung.
// Thema einer Buchung nachschaerfen (Lernbegleitung). Gesetzt hat es urspruenglich die
// buchende Person; die Lernbegleitung darf es praezisieren, ohne den Termin neu anzulegen.
// Die Berechtigung haengt am Termin, nicht an der Buchung - deshalb dieselbe Pruefung wie
// beim Verschieben (eigener Termin, oder Super-Admin).
// Ein Fachbuero fuer weitere Anmeldungen schliessen (oder wieder oeffnen). Der Termin
// bleibt bestehen; wer schon dabei ist, behaelt ihn. Nur Fachbueros - bei einem Talk
// gibt es nichts zu schliessen, der ist mit der Buchung ohnehin vergeben.
// Termin faellt aus, weil die Lernbegleitung krank ist (Nutzerwunsch 2026-11-19) - oder findet
// doch statt (ausfall:false). ganzerTag: alle Termine dieser Lernbegleitung an dem Tag mit. Jede
// Lernbegleitung des Tandems darf das - die kranke kann es ja gerade nicht. Termine mit einer
// Bewertung bleiben, wie sie sind (sonst verschwaenden Flammen still): einzeln 409, beim ganzen
// Tag uebersprungen und gemeldet. Buchungen bleiben stehen; sie zaehlen nur nirgends mehr.
app.post('/api/admin/talking-slots/:id/ausfall', requireAdmin, async (req, res) => {
  const an = req.body.ausfall !== false;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Immer mit "return await fehler(...)" - wie beim Austauschen der buchenden Person.
    const fehler = async (code, text) => { await client.query('ROLLBACK'); return res.status(code).json({ error: text }); };
    const s = await client.query(`SELECT id, admin_id AS "adminId", to_char(datum,'YYYY-MM-DD') AS datum, gruppenarbeit
      FROM talking_slots WHERE id=$1 AND klasse=$2`, [req.params.id, req.session.klasse]);
    if (!s.rows.length) return await fehler(404, 'Nicht gefunden');
    const { adminId, datum } = s.rows[0];
    // Eine Gruppenarbeit ist nur der Raum, ohne Lernbegleitung (2026-12-03): sie faellt nicht aus,
    // wenn die Person krank ist, die sie angelegt hat - auch nicht mit dem ganzen Tag.
    if (an && s.rows[0].gruppenarbeit)
      return await fehler(400, '👥 Eine Gruppenarbeit hat keine Lernbegleitung – sie fällt nicht aus. Absagen: stornieren oder löschen.');
    const ganzerTag = !!req.body.ganzerTag && adminId != null;
    const r = await client.query(`
      SELECT s.id, ${TERMIN_BEWERTET_SQL} AS bewertet
      FROM talking_slots s LEFT JOIN talking_sessions ts ON ts.slot_id = s.id
      WHERE s.klasse=$1 AND ${ganzerTag ? 's.admin_id=$2 AND s.datum=$3::date AND NOT s.gruppenarbeit' : 's.id=$2'}
      ORDER BY s.uhrzeit, s.id FOR UPDATE OF s`,
      ganzerTag ? [req.session.klasse, adminId, datum] : [req.session.klasse, s.rows[0].id]);
    const bewertet = an ? r.rows.filter(x => x.bewertet).map(x => x.id) : [];
    const ids = r.rows.filter(x => !bewertet.includes(x.id)).map(x => x.id);
    if (!ganzerTag && bewertet.length)
      return await fehler(409, 'Hier ist schon jemand bewertet – erst die Bewertung zurücksetzen.');
    await client.query(
      `UPDATE talking_slots SET ausfall=$1, ausfall_am=$2, ausfall_von=$3 WHERE id = ANY($4::int[])`,
      an ? ['krank', new Date(), req.session.userId, ids] : [null, null, null, ids]);
    await client.query('COMMIT');
    res.json({ ok: true, anzahl: ids.length, uebersprungen: bewertet.length });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    res.status(500).json({ error: 'Serverfehler' });
  } finally { client.release(); }
});

app.post('/api/admin/talking-slots/:id/geschlossen', requireAdmin, async (req, res) => {
  try {
    const geschlossen = req.body.geschlossen === true;
    const slot = await pool.query(
      'SELECT id, typ FROM talking_slots WHERE id=$1 AND klasse=$2',
      [req.params.id, req.session.klasse]
    );
    if (!slot.rows.length) return res.status(404).json({ error: 'Nicht gefunden' });
    if ((slot.rows[0].typ || 'talk') !== 'input')
      return res.status(400).json({ error: 'Nur Fachbüro-Termine lassen sich schließen.' });
    const may = await mayManageSlot(req, slot.rows[0].id);
    if (!may.ok) return res.status(may.status).json({ error: may.error });
    await pool.query('UPDATE talking_slots SET geschlossen=$1 WHERE id=$2', [geschlossen, slot.rows[0].id]);
    res.json({ ok: true, geschlossen });
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

app.post('/api/admin/talking-sessions/:id/thema', requireAdmin, async (req, res) => {
  try {
    const thema = (req.body.thema || '').trim();
    if (!thema) return res.status(400).json({ error: 'Bitte ein Thema angeben.' });
    const sess = await pool.query(`
      SELECT ts.id, ts.slot_id AS "slotId"
      FROM talking_sessions ts JOIN talking_slots sl ON sl.id = ts.slot_id
      WHERE ts.id=$1 AND sl.klasse=$2
    `, [req.params.id, req.session.klasse]);
    if (!sess.rows.length) return res.status(404).json({ error: 'Nicht gefunden' });
    const may = await mayManageSlot(req, sess.rows[0].slotId);
    if (!may.ok) return res.status(may.status).json({ error: may.error });
    await pool.query(
      'UPDATE talking_sessions SET thema=$1, admin_id=$2, updated_at=NOW() WHERE id=$3',
      [thema, req.session.userId, sess.rows[0].id]
    );
    res.json({ ok: true });
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

app.post('/api/admin/talking-sessions/:id/assign', requireAdmin, async (req, res) => {
  try {
    const { studentIds } = req.body;
    const sess = await pool.query(
      `SELECT ts.id, ts.slot_id AS "slotId", ts.presenter_id AS "presenterId", sl.typ
       FROM talking_sessions ts
       JOIN talking_slots sl ON sl.id = ts.slot_id WHERE ts.id=$1 AND sl.klasse=$2`,
      [req.params.id, req.session.klasse]
    );
    if (!sess.rows.length) return res.status(404).json({ error: 'Nicht gefunden' });
    const istTalk = (sess.rows[0].typ || 'talk') === 'talk';
    const rolle = req.body.rolle === 'vortrag' ? 'vortrag' : 'zuhoeren';
    if (rolle === 'vortrag' && !istTalk) return res.status(400).json({ error: 'Vortragende gibt es nur bei Talks.' });

    if (istTalk) {
      // Talk: die Lernbegleitung legt nachtraeglich fest, wer vortraegt und wer zuhoert - die
      // Grenzen des Fachs gelten nur fuer Schueler:innen beim Buchen. Die buchende Person bleibt,
      // wer schon auf der Liste steht, bekommt die gewuenschte Rolle (und gilt als dabei) - ausser
      // an der Zeile haengt schon eine Bewertung; die wird nie still umgedeutet.
      const presenterId = sess.rows[0].presenterId;
      const ids = (Array.isArray(studentIds) ? studentIds : []).map(Number).filter(id => id && id !== presenterId);
      const { okIds, conflicts } = await assignStudentsToSlot(req.session.klasse, sess.rows[0].slotId, ids);
      let assigned = 0;
      for (const uid of okIds) {
        const alt = await pool.query(
          `SELECT ti.id, ti.status, ti.rolle, ti.attended_status, u.username FROM talking_invitations ti
           JOIN users u ON u.id = ti.listener_id WHERE ti.session_id=$1 AND ti.listener_id=$2`, [req.params.id, uid]);
        if (!alt.rows.length) {
          // ON CONFLICT: kommt dieselbe Zuweisung doppelt (Doppelklick), gewinnt die erste -
          // die zweite endete sonst an der UNIQUE-Sperre mit "Serverfehler".
          const ein = await pool.query(
            `INSERT INTO talking_invitations (session_id, listener_id, status, herkunft, rolle)
             VALUES ($1,$2,'angenommen','zugewiesen',$3)
             ON CONFLICT (session_id, listener_id) DO NOTHING`, [req.params.id, uid, rolle]);
          if (ein.rowCount) assigned++;
          continue;
        }
        const z = alt.rows[0];
        if (z.rolle === rolle && z.status === 'angenommen') continue;
        if (z.attended_status !== 'ausstehend') {
          conflicts.push({ userId: uid, username: z.username, reason: 'schon bewertet - erst die Bewertung auf "ausstehend" zurücksetzen' });
          continue;
        }
        // Neue Rolle oder bisher nicht dabei: als von der Lernbegleitung eingeteilt markieren, damit
        // die Person den Hinweis "Deine Lernbegleitung hat dich eingeladen" (neu) bekommt.
        await pool.query(
          `UPDATE talking_invitations SET rolle=$1, status='angenommen', herkunft='zugewiesen',
                  gesehen_am=NULL, updated_at=NOW() WHERE id=$2`, [rolle, z.id]);
        assigned++;
      }
      return res.json({ ok: true, assigned, conflicts });
    }

    // Die buchende Person steht schon an der Buchung - nicht zusaetzlich als Teilnahme.
    const ohneBuchende = (Array.isArray(studentIds) ? studentIds : []).map(Number)
      .filter(id => id && id !== sess.rows[0].presenterId);
    const { okIds, conflicts } = await assignStudentsToSlot(req.session.klasse, sess.rows[0].slotId, ohneBuchende);
    for (const uid of okIds) {
      await pool.query(
        `INSERT INTO talking_invitations (session_id, listener_id, status, herkunft)
         VALUES ($1,$2,'angenommen','zugewiesen')
         ON CONFLICT (session_id, listener_id) DO NOTHING`,
        [req.params.id, uid]
      );
    }
    res.json({ ok: true, assigned: okIds.length, conflicts });
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

// Lernbegleitung tauscht die buchende Person eines Talks aus. Die Bewertung des Vortrags haengt
// an der Buchung - ist sie schon eingetragen, wuerde sie still auf die neue Person uebergehen;
// deshalb dann erst zuruecksetzen. Die bisherige Person traegt auf Wunsch weiter mit vor.
app.post('/api/admin/talking-sessions/:id/presenter', requireAdmin, async (req, res) => {
  const neuId = parseInt(req.body.userId);
  const altBleibt = req.body.altBleibt !== false;
  if (!neuId) return res.status(400).json({ error: 'Fehlende Angaben' });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const sess = await client.query(
      `SELECT ts.id, ts.slot_id AS "slotId", ts.presenter_id AS "presenterId", ts.presented_status AS "presentedStatus", sl.typ
       FROM talking_sessions ts JOIN talking_slots sl ON sl.id = ts.slot_id
       WHERE ts.id=$1 AND sl.klasse=$2 FOR UPDATE OF ts`, [req.params.id, req.session.klasse]);
    // Immer mit "return await fehler(...)" - sonst liefe das finally (release) vor dem ROLLBACK,
    // und ein Fehler beim ROLLBACK ginge am catch vorbei (unbehandelt -> Server-Prozess weg).
    const fehler = async (code, text) => { await client.query('ROLLBACK'); return res.status(code).json({ error: text }); };
    if (!sess.rows.length) return await fehler(404, 'Nicht gefunden');
    const s = sess.rows[0];
    if ((s.typ || 'talk') !== 'talk') return await fehler(400, 'Nur bei Talks.');
    if (s.presenterId === neuId) { await client.query('ROLLBACK'); return res.json({ ok: true }); }
    if (s.presentedStatus !== 'ausstehend')
      return await fehler(409, 'Der Vortrag ist schon bewertet - erst die Bewertung auf "ausstehend" zurücksetzen, sonst ginge sie auf die neue Person über.');
    const neu = await client.query(`SELECT id FROM users WHERE id=$1 AND role='student' AND klasse=$2`, [neuId, req.session.klasse]);
    if (!neu.rows.length) return await fehler(400, 'Ungültige Person');
    const zeile = await client.query(
      `SELECT id, attended_status FROM talking_invitations WHERE session_id=$1 AND listener_id=$2`, [s.id, neuId]);
    if (zeile.rows.length && zeile.rows[0].attended_status !== 'ausstehend')
      return await fehler(409, 'Für diese Person ist hier schon eine Bewertung eingetragen - erst zurücksetzen.');
    const konflikt = !zeile.rows.length && await hasScheduleConflict(neuId, s.slotId);
    if (konflikt)
      return await fehler(409, konfliktText(konflikt, 'Zeitkonflikt: Die Person hat zu dieser Uhrzeit schon einen anderen Termin.', 'die Person'));
    // Die neue Person steht jetzt an der Buchung, nicht mehr auf der Liste.
    if (zeile.rows.length) await client.query('DELETE FROM talking_invitations WHERE id=$1', [zeile.rows[0].id]);
    await client.query('UPDATE talking_sessions SET presenter_id=$1 WHERE id=$2', [neuId, s.id]);
    if (s.presenterId && altBleibt) {
      await client.query(
        `INSERT INTO talking_invitations (session_id, listener_id, status, herkunft, rolle)
         VALUES ($1,$2,'angenommen','zugewiesen','vortrag')
         ON CONFLICT (session_id, listener_id) DO UPDATE SET rolle='vortrag', status='angenommen', updated_at=NOW()`,
        [s.id, s.presenterId]);
    }
    await client.query('COMMIT');
    res.json({ ok: true });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    res.status(500).json({ error: 'Serverfehler' });
  } finally { client.release(); }
});

// Die buchende Person eines Talks war krank/entschuldigt (🤒, Wunsch einer Kollegin 2026-11-18):
// die erste weitere vortragende Person uebernimmt die Buchung - mit IHRER Bewertung, die von
// der Einladung an die Buchung umzieht (sie gehoert ihr, es geht nichts verloren). Die bisherige
// Person faellt ohne Spur heraus, wie beim × am Fachbuero. Traegt sonst niemand vor, faellt der
// Talk aus: 409 mit keinVortrag - die Seite bietet dann das Loeschen an. Mit Flammen (oder ○)
// am Vortrag bleibt alles stehen.
app.post('/api/admin/talking-sessions/:id/entschuldigt', requireAdmin, async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Immer mit "return await fehler(...)" - wie beim Austauschen der buchenden Person.
    const fehler = async (code, text, extra) => { await client.query('ROLLBACK'); return res.status(code).json({ error: text, ...extra }); };
    const sess = await client.query(
      `SELECT ts.id, ts.presented_status AS "presentedStatus", ts.presenter_id AS "presenterId", ${NACHBUCHEN_TERMIN_FELDER}
       FROM talking_sessions ts JOIN talking_slots sl ON sl.id = ts.slot_id
       WHERE ts.id=$1 AND sl.klasse=$2 FOR UPDATE OF ts`, [req.params.id, req.session.klasse]);
    if (!sess.rows.length) return await fehler(404, 'Nicht gefunden');
    const s = sess.rows[0];
    if ((s.typ || 'talk') !== 'talk') return await fehler(400, 'Nur bei Talks.');
    if (s.presentedStatus === 'erledigt')
      return await fehler(409, 'Der Vortrag ist schon bewertet - erst die Bewertung zurücksetzen.');
    // Wer mit vortraegt: zugesagt oder schon bewertet (wie TALK_MITVORTRAG_JSON, ohne Absagen).
    const nach = await client.query(
      `SELECT id, listener_id AS uid, attended_status AS status, pokale, quality_emoji AS emoji
       FROM talking_invitations
       WHERE session_id=$1 AND rolle='vortrag' AND status <> 'abgelehnt'
         AND (status='angenommen' OR attended_status <> 'ausstehend')
       ORDER BY id LIMIT 1 FOR UPDATE`, [s.id]);
    if (!nach.rows.length) return await fehler(409, 'Sonst trägt niemand vor - der Talk fällt aus.', { keinVortrag: true });
    const n = nach.rows[0];
    await client.query('DELETE FROM talking_invitations WHERE id=$1', [n.id]);
    await client.query(
      `UPDATE talking_sessions SET presenter_id=$1, presented_status=$2, pokale=$3, quality_emoji=$4, updated_at=NOW()
       WHERE id=$5`, [n.uid, n.status, n.pokale || 0, n.emoji, s.id]);
    // Mit "Bitte neu buchen" (2026-11-25): die bisher buchende Person sucht sich einen anderen Talk.
    if (req.body && req.body.nachbuchen === true && s.presenterId)
      await nachbuchenAnlegen(client, s, [{ uid: s.presenterId, rolle: 'vortrag' }], 'entschuldigt', req.session.userId);
    await client.query('COMMIT');
    res.json({ ok: true, neuId: n.uid });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    res.status(500).json({ error: 'Serverfehler' });
  } finally { client.release(); }
});

// Lernbegleitung nimmt die buchende Person aus einem FACHBUERO (z.B. krank) - der Termin
// findet mit den anderen trotzdem statt, Thema und Teilnahmen bleiben. Ihr Anwesenheits-
// Eintrag haengt an der Buchung (presented_status) und faellt mit weg - wie das × bei einer
// Teilnahme ("ganz vom Termin nehmen, ohne Fehlzeit"). Bleibt niemand eingetragen, wird der
// Termin wieder frei (dropEmptySession). Bei Talks haengt am Vortrag die Bewertung - dort
// tauscht man die buchende Person aus (POST .../presenter).
app.delete('/api/admin/talking-sessions/:id/presenter', requireAdmin, async (req, res) => {
  try {
    const sess = await pool.query(
      `SELECT ts.id, ts.presenter_id AS "presenterId", sl.typ FROM talking_sessions ts
       JOIN talking_slots sl ON sl.id = ts.slot_id WHERE ts.id=$1 AND sl.klasse=$2`,
      [req.params.id, req.session.klasse]);
    if (!sess.rows.length) return res.status(404).json({ error: 'Nicht gefunden' });
    if ((sess.rows[0].typ || 'talk') !== 'input')
      return res.status(400).json({ error: 'Nur beim Fachbüro - bei einem Talk die buchende Person im Fenster "Beteiligte" austauschen.' });
    if (sess.rows[0].presenterId) {
      await pool.query(
        `UPDATE talking_sessions SET presenter_id=NULL, presented_status='ausstehend', pokale=0, quality_emoji=NULL
         WHERE id=$1`, [req.params.id]);
    }
    await dropEmptySession(Number(req.params.id));
    const bleibt = await pool.query('SELECT 1 FROM talking_sessions WHERE id=$1', [req.params.id]);
    res.json({ ok: true, frei: !bleibt.rows.length });
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

app.post('/api/admin/talking-sessions/:id/confirm-presented', requireAdmin, async (req, res) => {
  try {
    const { qualityEmoji } = req.body;
    if (!TALKING_STATUS_VALUES.includes(req.body.status)) return res.status(400).json({ error: 'Ungültiger Status' });
    if (qualityEmoji && !TALKING_QUALITY_EMOJIS.includes(qualityEmoji))
      return res.status(400).json({ error: 'Ungültiges Emoji' });
    const { status, pokale: pk } = talkErgebnis(req.body.status, req.body.pokale);
    // Das Emoji aendert sich nur, wenn es mitkommt: ein Klick auf die Flammen unter
    // "Noch zu bewerten" (oder ✗ in der Wochenleiste) laesst ein vergebenes Emoji stehen.
    // Am Fachbuero gibt es seit 2026-12-02 hoechstens EINE Flamme (besonders guter Beitrag), an
    // einer Gruppenarbeit keine (ohne Lernbegleitung, 2026-12-03); bei einem Format, das nicht
    // zaehlt, hoechstens die am Termin eingestellten (2026-12-04).
    const r = await pool.query(`
      UPDATE talking_sessions ts SET presented_status=$1,
        pokale = CASE WHEN sl.gruppenarbeit THEN 0 WHEN sl.typ = 'input' THEN LEAST($2::int, 1)
                      ELSE LEAST($2::int, ${SLOT_MAX_FLAMMEN_SQL('sl', true)}) END,
        quality_emoji = CASE WHEN $7 THEN $3 ELSE ts.quality_emoji END, admin_id=$4, updated_at=NOW()
      FROM talking_slots sl
      WHERE ts.slot_id = sl.id AND ts.id=$5 AND sl.klasse=$6
      RETURNING ts.id
    `, [status, pk, qualityEmoji || null, req.session.userId, req.params.id, req.session.klasse,
        talkFeldMit(req.body, 'qualityEmoji')]);
    if (!r.rows.length) return res.status(404).json({ error: 'Nicht gefunden' });
    res.json({ ok: true });
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

app.post('/api/admin/talking-invitations/:id/confirm-attended', requireAdmin, async (req, res) => {
  try {
    const { qualityEmoji } = req.body;
    if (!TALKING_STATUS_VALUES.includes(req.body.status)) return res.status(400).json({ error: 'Ungültiger Status' });
    if (qualityEmoji && !TALKING_QUALITY_EMOJIS.includes(qualityEmoji))
      return res.status(400).json({ error: 'Ungültiges Emoji' });
    // Zuhoeren bis 2 Flammen, ein Mit-Vortrag bis 4 (wie der Vortrag selbst) - bei einem Format, das
    // nicht zaehlt, bis zu den am Termin eingestellten. Flammen heissen "hat stattgefunden", das Emoji
    // aendert sich nur, wenn es mitkommt (siehe confirm-presented).
    const { status, pokale: pk } = talkErgebnis(req.body.status, req.body.pokale);
    const r = await pool.query(`
      UPDATE talking_invitations ti SET attended_status=$1,
        pokale=LEAST($2::int, CASE WHEN sl.gruppenarbeit THEN 0 WHEN sl.typ = 'input' THEN 1
                                   WHEN ti.rolle = 'vortrag' THEN ${SLOT_MAX_FLAMMEN_SQL('sl', true)}
                                   ELSE ${SLOT_MAX_FLAMMEN_SQL('sl', false)} END),
        quality_emoji = CASE WHEN $7 THEN $3 ELSE ti.quality_emoji END, admin_id=$4, updated_at=NOW()
      FROM talking_sessions ts, talking_slots sl
      WHERE ti.session_id = ts.id AND ts.slot_id = sl.id AND ti.id=$5 AND sl.klasse=$6
      RETURNING ti.id
    `, [status, pk, qualityEmoji || null, req.session.userId, req.params.id, req.session.klasse,
        talkFeldMit(req.body, 'qualityEmoji')]);
    if (!r.rows.length) return res.status(404).json({ error: 'Nicht gefunden' });
    res.json({ ok: true });
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

// Stornieren: die Buchung (samt Einladungen) ist weg, der Termin wird wieder frei. Seit 2026-11-25
// mit body.nachbuchen = [user-ids]: diese Beteiligten bekommen "Bitte neu buchen" (nur Talks).
// Als Transaktion, damit Stornieren und Aufforderung nur zusammen passieren.
app.delete('/api/admin/talking-sessions/:id', requireAdmin, async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Immer mit "return await fehler(...)" - siehe Presenter-Tausch.
    const fehler = async (code, text) => { await client.query('ROLLBACK'); return res.status(code).json({ error: text }); };
    const t = await client.query(`
      SELECT ${NACHBUCHEN_TERMIN_FELDER} FROM talking_sessions ts JOIN talking_slots sl ON sl.id = ts.slot_id
      WHERE ts.id=$1 AND sl.klasse=$2 FOR UPDATE OF ts`, [req.params.id, req.session.klasse]);
    if (!t.rows.length) return await fehler(404, 'Nicht gefunden');
    // Buchung gehört zum Slot - deshalb entscheidet dessen Lernbegleitung über das Stornieren.
    const may = await mayManageSlot(req, t.rows[0].slotId);
    if (!may.ok) return await fehler(may.status, may.error);
    const personen = await nachbuchenPersonen(client, t.rows[0], req.body && req.body.nachbuchen);
    await client.query('DELETE FROM talking_sessions WHERE id=$1', [t.rows[0].sessionId]);
    await nachbuchenAnlegen(client, t.rows[0], personen, 'storniert', req.session.userId);
    await client.query('COMMIT');
    res.json({ ok: true, nachbuchen: personen.length });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    res.status(500).json({ error: 'Serverfehler' });
  } finally { client.release(); }
});

// "Bitte neu buchen": Schueler:in hat das Fenster gesehen - es kommt nicht wieder; der Hinweis
// oben in Meine Woche bleibt, bis neu gebucht ist.
app.post('/api/nachbuchen/:id/gesehen', requireLogin, async (req, res) => {
  try {
    await pool.query('UPDATE talk_nachbuchen SET gesehen_am = COALESCE(gesehen_am, NOW()) WHERE id=$1 AND user_id=$2',
      [req.params.id, req.session.userId]);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: 'Serverfehler' }); }
});
// Offene Aufforderungen eines Fachs fuer den Talks-Reiter ("📅 Sollen neu buchen").
app.get('/api/admin/nachbuchen', requireAdmin, async (req, res) => {
  try {
    res.json(await offeneNachbuchen(req.session.klasse, { subjectKey: req.query.subject || null }));
  } catch (e) { res.status(500).json({ error: 'Serverfehler' }); }
});
// Zuruecknehmen - wie die Infos darf das jede Lernbegleitung des Tandems.
app.delete('/api/admin/nachbuchen/:id', requireAdmin, async (req, res) => {
  try {
    const r = await pool.query('DELETE FROM talk_nachbuchen WHERE id=$1 AND klasse=$2 RETURNING id',
      [req.params.id, req.session.klasse]);
    if (!r.rows.length) return res.status(404).json({ error: 'Nicht gefunden' });
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: 'Serverfehler' }); }
});

// ── Deadlines (Termine der Lernbegleitung, klassenweit) ────────────────────────
// ── Veranstaltungen (Nutzerwunsch 2026-11-18) ──────────────────────────────────
// Besondere Zeiten des Tandems (ILePs, Forumstheater, Laienreanimation ...). Wie die Infos fuer
// alle Lernbegleitungen des Tandems gemeinsam: jede darf jede eintragen, aendern und loeschen.
const VERANSTALTUNG_FELDER = `v.id, v.titel, to_char(v.datum_von,'YYYY-MM-DD') AS "datumVon",
  to_char(v.datum_bis,'YYYY-MM-DD') AS "datumBis", v.von, v.bis, v.alle`;

// Eingaben pruefen: { fehler } oder { v: {titel, datumVon, datumBis, von, bis, alle}, personen }.
function veranstaltungLesen(body) {
  const titel = String(body.titel || '').trim().slice(0, 80);
  if (!titel) return { fehler: 'Bitte einen Titel angeben.' };
  const iso = x => /^\d{4}-\d{2}-\d{2}$/.test(String(x || '')) && !isNaN(new Date(x)) ? String(x) : null;
  const datumVon = iso(body.datumVon), datumBis = iso(body.datumBis) || datumVon;
  if (!datumVon) return { fehler: 'Bitte ein Datum angeben.' };
  if (datumBis < datumVon) return { fehler: 'Das Ende liegt vor dem Anfang.' };
  if ((new Date(datumBis) - new Date(datumVon)) / 864e5 > 62) return { fehler: 'Höchstens zwei Monate am Stück.' };
  let von = null, bis = null;
  if (body.von || body.bis) {
    const a = parseUhrzeitMin(body.von), b = parseUhrzeitMin(body.bis);
    if (a === null || b === null || b <= a) return { fehler: 'Bitte eine gültige Zeit angeben (Ende nach Beginn).' };
    const hhmm = m => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
    von = hhmm(a); bis = hhmm(b);
  }
  const alle = body.alle !== false;
  const personen = alle ? [] : [...new Set((Array.isArray(body.personen) ? body.personen : []).map(Number))].filter(Boolean);
  if (!alle && !personen.length) return { fehler: 'Bitte wählen, wer dabei ist – oder „ganze Gruppe“.' };
  return { v: { titel, datumVon, datumBis, von, bis, alle }, personen };
}

// Was liegt schon in der Zeit? frei = Termine ohne Buchung (nur bei "ganze Gruppe" - die gibt
// es dann nicht mehr), gebucht = Termine mit Betroffenen (bei "ganze Gruppe" alle Beteiligten,
// sonst nur die ausgewaehlten). Gebuchte bleiben stehen, die Lernbegleitung klaert sie selbst.
async function veranstaltungKollisionen(db, klasse, v, personen) {
  const r = await db.query(`
    SELECT s.id, to_char(s.datum,'YYYY-MM-DD') AS datum, s.uhrzeit, s.dauer, s.typ, sub.name AS fach,
           ts.id AS "sessionId",
           COALESCE((SELECT json_agg(json_build_object('id', x.id, 'name', x.username) ORDER BY x.username) FROM (
             SELECT u.id, u.username FROM users u WHERE u.id = ts.presenter_id
             UNION SELECT u.id, u.username FROM talking_invitations ti JOIN users u ON u.id = ti.listener_id
               WHERE ti.session_id = ts.id AND ti.status <> 'abgelehnt') x), '[]') AS leute
    FROM talking_slots s LEFT JOIN subjects sub ON sub.id = s.subject_id
    LEFT JOIN talking_sessions ts ON ts.slot_id = s.id
    WHERE s.klasse=$1 AND s.datum BETWEEN $2 AND $3
    ORDER BY s.datum, s.uhrzeit, s.id`, [klasse, v.datumVon, v.datumBis]);
  const frei = [], gebucht = [];
  for (const s of r.rows) {
    if (!veranstaltungTrifft(v, parseUhrzeitMin(s.uhrzeit), s.dauer || 45)) continue;
    const zeile = { id: s.id, datum: s.datum, uhrzeit: s.uhrzeit, typ: s.typ, fach: s.fach };
    if (!s.sessionId) { if (v.alle) frei.push(zeile); continue; }
    const leute = v.alle ? s.leute : s.leute.filter(x => personen.includes(x.id));
    if (v.alle || leute.length) gebucht.push({ ...zeile, personen: leute.map(x => x.name) });
  }
  return { frei, gebucht };
}

// Anlegen (id null) oder aendern. pruefen:true sieht nur nach, was in der Zeit schon liegt (die
// Seite zeigt es vor dem Speichern). freieLoeschen:true loescht beim Speichern die freien Termine
// in der Zeit (nur "ganze Gruppe") - in derselben Transaktion, und nur, was dann noch frei ist.
async function veranstaltungSpeichern(req, res, id) {
  const e = veranstaltungLesen(req.body);
  if (e.fehler) return res.status(400).json({ error: e.fehler });
  const { v, personen } = e;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Immer mit "return await fehler(...)" - wie beim Austauschen der buchenden Person.
    const fehler = async (code, text) => { await client.query('ROLLBACK'); return res.status(code).json({ error: text }); };
    if (personen.length) {
      const da = await client.query(`SELECT count(*)::int AS n FROM users WHERE id = ANY($1::int[]) AND role='student' AND klasse=$2`,
        [personen, req.session.klasse]);
      if (da.rows[0].n !== personen.length) return await fehler(400, 'Ungültige Person');
    }
    if (id) {
      const alt = await client.query('SELECT id FROM veranstaltungen WHERE id=$1 AND klasse=$2 FOR UPDATE', [id, req.session.klasse]);
      if (!alt.rows.length) return await fehler(404, 'Nicht gefunden');
    }
    const kollisionen = await veranstaltungKollisionen(client, req.session.klasse, v, personen);
    if (req.body.pruefen) {
      await client.query('ROLLBACK');
      return res.json({ ok: true, kollisionen });
    }
    let vid = id;
    const werte = [v.titel, v.datumVon, v.datumBis, v.von, v.bis, v.alle, req.session.userId];
    if (id) {
      await client.query(`UPDATE veranstaltungen SET titel=$1, datum_von=$2, datum_bis=$3, von=$4, bis=$5, alle=$6,
        admin_id=$7, updated_at=NOW() WHERE id=$8`, [...werte, id]);
    } else {
      vid = (await client.query(`INSERT INTO veranstaltungen (titel, datum_von, datum_bis, von, bis, alle, admin_id, klasse)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`, [...werte, req.session.klasse])).rows[0].id;
    }
    await client.query('DELETE FROM veranstaltung_personen WHERE veranstaltung_id=$1', [vid]);
    for (const uid of personen)
      await client.query('INSERT INTO veranstaltung_personen (veranstaltung_id, user_id) VALUES ($1,$2)', [vid, uid]);
    let geloescht = 0;
    if (req.body.freieLoeschen && v.alle && kollisionen.frei.length) {
      const d = await client.query(`DELETE FROM talking_slots s WHERE s.id = ANY($1::int[]) AND s.klasse=$2
        AND NOT EXISTS (SELECT 1 FROM talking_sessions ts WHERE ts.slot_id = s.id)`,
        [kollisionen.frei.map(x => x.id), req.session.klasse]);
      geloescht = d.rowCount;
    }
    await client.query('COMMIT');
    res.json({ ok: true, id: Number(vid), geloescht, kollisionen });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    res.status(500).json({ error: 'Serverfehler' });
  } finally { client.release(); }
}
app.post('/api/admin/veranstaltungen', requireAdmin, (req, res) => veranstaltungSpeichern(req, res, null));
app.put('/api/admin/veranstaltungen/:id', requireAdmin, (req, res) => veranstaltungSpeichern(req, res, req.params.id));
app.delete('/api/admin/veranstaltungen/:id', requireAdmin, async (req, res) => {
  try {
    const r = await pool.query('DELETE FROM veranstaltungen WHERE id=$1 AND klasse=$2 RETURNING id', [req.params.id, req.session.klasse]);
    if (!r.rows.length) return res.status(404).json({ error: 'Nicht gefunden' });
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: 'Serverfehler' }); }
});

app.post('/api/admin/deadlines', requireAdmin, async (req, res) => {
  try {
    const { datum, titel } = req.body;
    if (!datum || !titel || !titel.trim()) return res.status(400).json({ error: 'Fehlende Angaben' });
    const r = await pool.query(
      'INSERT INTO math_deadlines (klasse, datum, titel, admin_id) VALUES ($1,$2,$3,$4) RETURNING id',
      [req.session.klasse, datum, titel.trim(), req.session.userId]
    );
    res.json({ ok: true, id: r.rows[0].id });
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

app.delete('/api/admin/deadlines/:id', requireAdmin, async (req, res) => {
  try {
    const r = await pool.query(
      'DELETE FROM math_deadlines WHERE id=$1 AND klasse=$2 RETURNING id',
      [req.params.id, req.session.klasse]
    );
    if (!r.rows.length) return res.status(404).json({ error: 'Nicht gefunden' });
    res.json({ ok: true });
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

// ── Wunschliste ───────────────────────────────────────────────────────────────
// Schüler:innen tragen Themen ein, die sie sich als Fachbüro wünschen, und stimmen
// bei fremden Wünschen mit "ich auch" zu. Die Lernbegleitung sieht die Nachfrage
// und macht daraus einen Termin, zu dem alle Interessierten eingeladen werden.
//
// Namen der Interessierten bekommen NUR Admins: für Schüler:innen zählt die Zahl.
// Das nimmt den sozialen Druck raus, bei etwas mitzustimmen, weil bestimmte
// Leute dabei sind - und niemand braucht die Liste, um selbst zuzustimmen.
const WUNSCH_STATUS = ['offen', 'geplant', 'erledigt', 'abgelehnt'];

app.get('/api/wuensche', requireLogin, async (req, res) => {
  try {
    const uid = req.session.userId;
    const istAdmin = req.session.role === 'admin';
    // Wer den Wunsch gestellt hat, gehoert immer dazu (Nutzerwunsch 2026-11-04) - in der Zahl,
    // bei "ich bin dabei" und in den Namen, auch wenn das eigene "ich auch" fehlt.
    const r = await pool.query(`
      SELECT w.id, w.titel, w.beschreibung, w.status, w.notiz, w.slot_id AS "slotId",
             to_char(w.created_at,'YYYY-MM-DD') AS erstellt,
             w.subject_id AS "subjectId", sub.name AS "subjectName", sub.color AS "subjectColor",
             u.username AS "vonUsername", (w.user_id = $2) AS "vonMir",
             (SELECT COUNT(*) FROM users iu
              WHERE iu.id = w.user_id
                 OR iu.id IN (SELECT wi.user_id FROM wunsch_interesse wi WHERE wi.wunsch_id = w.id))::int AS anzahl,
             (w.user_id = $2 OR EXISTS (SELECT 1 FROM wunsch_interesse wi WHERE wi.wunsch_id = w.id AND wi.user_id = $2)) AS "ichDabei",
             COALESCE((SELECT json_agg(iu.username ORDER BY iu.username) FROM users iu
                       WHERE iu.id = w.user_id
                          OR iu.id IN (SELECT wi.user_id FROM wunsch_interesse wi WHERE wi.wunsch_id = w.id)), '[]') AS interessierte,
             to_char(sl.datum,'YYYY-MM-DD') AS "terminDatum", sl.uhrzeit AS "terminUhrzeit"
      FROM wunsch w
      LEFT JOIN subjects sub ON sub.id = w.subject_id
      LEFT JOIN users u ON u.id = w.user_id
      LEFT JOIN talking_slots sl ON sl.id = w.slot_id
      WHERE w.klasse = $1
      ORDER BY (w.status = 'offen') DESC, anzahl DESC, w.created_at DESC
    `, [req.session.klasse, uid]);
    // Wer den Wunsch gestellt hat und wer zugestimmt hat, sieht nur die Lernbegleitung.
    res.json(r.rows.map(w => istAdmin ? w
      : { ...w, interessierte: undefined, vonUsername: w.vonMir ? w.vonUsername : undefined }));
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

app.post('/api/wuensche', requireLogin, async (req, res) => {
  try {
    const titel = (req.body.titel || '').trim();
    const beschreibung = (req.body.beschreibung || '').trim();
    if (!titel) return res.status(400).json({ error: 'Bitte einen Titel angeben.' });
    if (titel.length > 120) return res.status(400).json({ error: 'Bitte kürzer fassen (max. 120 Zeichen).' });
    let subjId = parseInt(req.body.subjectId) || null;
    if (subjId) {
      const check = await pool.query('SELECT id FROM subjects WHERE id=$1', [subjId]);
      if (!check.rows.length) return res.status(400).json({ error: 'Ungültiges Fach' });
    } else {
      const mathe = await pool.query("SELECT id FROM subjects WHERE key='mathe'");
      subjId = mathe.rows[0] && mathe.rows[0].id;
    }
    const r = await pool.query(
      `INSERT INTO wunsch (klasse, subject_id, titel, beschreibung, user_id) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
      [req.session.klasse, subjId, titel, beschreibung, req.session.userId]
    );
    // Wer etwas vorschlägt, will es auch - sonst stünde da eine 0.
    await pool.query(
      `INSERT INTO wunsch_interesse (wunsch_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`,
      [r.rows[0].id, req.session.userId]
    );
    res.json({ ok: true, id: r.rows[0].id });
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

// "Ich auch" an- und abwählen. Nur solange der Wunsch offen ist: hängt schon ein
// Termin dran, wird über die Einladung entschieden, nicht mehr über die Liste.
app.post('/api/wuensche/:id/interesse', requireLogin, async (req, res) => {
  try {
    const w = await pool.query('SELECT id, status, user_id FROM wunsch WHERE id=$1 AND klasse=$2',
      [req.params.id, req.session.klasse]);
    if (!w.rows.length) return res.status(404).json({ error: 'Nicht gefunden' });
    if (w.rows[0].status !== 'offen') return res.status(409).json({ error: 'Dieser Wunsch ist schon abgehakt.' });
    // Die anfragende Person ist immer dabei - wer nicht mehr will, zieht den Wunsch zurueck.
    if (w.rows[0].user_id === req.session.userId) {
      return res.status(409).json({ error: 'Das ist dein eigener Wunsch – du bist sowieso dabei.' });
    }
    const vorhanden = await pool.query(
      'SELECT 1 FROM wunsch_interesse WHERE wunsch_id=$1 AND user_id=$2', [req.params.id, req.session.userId]);
    if (vorhanden.rows.length) {
      await pool.query('DELETE FROM wunsch_interesse WHERE wunsch_id=$1 AND user_id=$2',
        [req.params.id, req.session.userId]);
    } else {
      await pool.query('INSERT INTO wunsch_interesse (wunsch_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING',
        [req.params.id, req.session.userId]);
    }
    const n = await pool.query('SELECT COUNT(*)::int AS n FROM wunsch_interesse WHERE wunsch_id=$1', [req.params.id]);
    res.json({ ok: true, dabei: !vorhanden.rows.length, anzahl: n.rows[0].n });
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

// Eigener Wunsch zurückziehen, solange er offen ist. Admins dürfen immer löschen.
app.delete('/api/wuensche/:id', requireLogin, async (req, res) => {
  try {
    const w = await pool.query('SELECT id, user_id, status FROM wunsch WHERE id=$1 AND klasse=$2',
      [req.params.id, req.session.klasse]);
    if (!w.rows.length) return res.status(404).json({ error: 'Nicht gefunden' });
    const meiner = w.rows[0].user_id === req.session.userId && w.rows[0].status === 'offen';
    if (!meiner && req.session.role !== 'admin') return res.status(403).json({ error: 'Kein Zugriff' });
    await pool.query('DELETE FROM wunsch WHERE id=$1', [req.params.id]);
    res.json({ ok: true });
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

app.post('/api/admin/wuensche/:id/status', requireAdmin, async (req, res) => {
  try {
    const { status, notiz } = req.body;
    if (!WUNSCH_STATUS.includes(status)) return res.status(400).json({ error: 'Ungültiger Status' });
    const r = await pool.query(
      `UPDATE wunsch SET status=$1, notiz=$2, admin_id=$3, updated_at=NOW()
       WHERE id=$4 AND klasse=$5 RETURNING id`,
      [status, (notiz || '').trim(), req.session.userId, req.params.id, req.session.klasse]);
    if (!r.rows.length) return res.status(404).json({ error: 'Nicht gefunden' });
    res.json({ ok: true });
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

// Aus einem Wunsch wird ein Termin: der Slot ist schon angelegt (neu oder vorhanden),
// hier entsteht die Buchung und alle Interessierten werden eingeladen. Zeitkonflikte
// werden pro Person gemeldet, der Rest wird trotzdem eingetragen - dieselbe Regel
// wie beim Zuweisen von Hand.
// Seit 2026-12-04 (Nutzerwunsch) auch an einen schon GEBUCHTEN Fachbuero-Termin: die Buchung
// bleibt, wie sie ist (Thema, buchende Person), die Interessierten kommen dazu. Wer schon drin
// ist, wird nicht doppelt eingetragen (schonDabei); wer diesen Termin abgesagt hat, bleibt
// draussen und wird gemeldet (abgesagt) - statt still zu fehlen.
app.post('/api/admin/wuensche/:id/termin', requireAdmin, async (req, res) => {
  try {
    const slotId = parseInt(req.body.slotId);
    if (!slotId) return res.status(400).json({ error: 'Fehlende Angaben' });
    const w = await pool.query('SELECT id, titel FROM wunsch WHERE id=$1 AND klasse=$2',
      [req.params.id, req.session.klasse]);
    if (!w.rows.length) return res.status(404).json({ error: 'Wunsch nicht gefunden' });
    const slot = await pool.query('SELECT id, typ, thema, gruppenarbeit FROM talking_slots WHERE id=$1 AND klasse=$2',
      [slotId, req.session.klasse]);
    if (!slot.rows.length) return res.status(404).json({ error: 'Termin nicht gefunden' });
    // Ein Wunsch ist ein Fachbuero-Thema. Ein Talk hat eine vortragende Person, Zusagen und
    // Grenzen fuer Zuhoerende - da passt "alle Interessierten rein" nicht.
    if (slot.rows[0].typ !== 'input')
      return res.status(409).json({ error: 'Ein Wunsch wird ein Fachbüro – nimm einen Fachbüro-Termin.' });
    // Eine Gruppenarbeit gehoert der Gruppe, die sie bucht - Interessierte dazuzuladen passt nicht.
    if (slot.rows[0].gruppenarbeit)
      return res.status(409).json({ error: 'An eine Gruppenarbeit lässt sich kein Wunsch hängen – nimm einen anderen Termin.' });
    // Ein Wunsch darf nur an einen Termin gehaengt werden, den man auch aendern
    // duerfte - sonst belegt man den Termin einer anderen Lernbegleitung.
    const may = await mayManageSlot(req, slotId);
    if (!may.ok) return res.status(may.status).json({ error: may.error });

    // Eingeladen werden alle mit "ich auch" UND die Person, die den Wunsch gestellt hat
    // (Nutzerwunsch 2026-11-04) - vorher fehlte sie, wenn ihr eigenes "ich auch" fehlte.
    const interessierte = await pool.query(
      `SELECT u.id, u.username FROM users u
       WHERE u.role='student' AND u.klasse=$2 AND u.aktiv=true
         AND (u.id = (SELECT user_id FROM wunsch WHERE id=$1)
              OR u.id IN (SELECT wi.user_id FROM wunsch_interesse wi WHERE wi.wunsch_id=$1))
       ORDER BY u.id`,
      [req.params.id, req.session.klasse]);

    // Buchung: entweder es gibt schon eine (dann nur ergänzen) oder sie entsteht hier.
    const vorhanden = await pool.query('SELECT id, presenter_id, thema FROM talking_sessions WHERE slot_id=$1', [slotId]);
    // Wer im gebuchten Termin schon steht (buchende Person, eingetragen) bzw. ihn abgesagt hat.
    const drin = new Set(), abgesagtIds = new Set();
    if (vorhanden.rows.length) {
      if (vorhanden.rows[0].presenter_id) drin.add(vorhanden.rows[0].presenter_id);
      const bisher = await pool.query('SELECT listener_id, status FROM talking_invitations WHERE session_id=$1', [vorhanden.rows[0].id]);
      bisher.rows.forEach(r => (r.status === 'abgelehnt' ? abgesagtIds : drin).add(r.listener_id));
    }
    const schonDabei = interessierte.rows.filter(r => drin.has(r.id)).map(r => r.username);
    const abgesagt = interessierte.rows.filter(r => !drin.has(r.id) && abgesagtIds.has(r.id)).map(r => r.username);
    const ids = interessierte.rows.filter(r => !drin.has(r.id) && !abgesagtIds.has(r.id)).map(r => r.id);
    const { okIds, conflicts } = await assignStudentsToSlot(req.session.klasse, slotId, ids);

    let sessionId;
    if (vorhanden.rows.length) {
      sessionId = vorhanden.rows[0].id;
      // Gebucht, aber ohne Thema (weder an der Buchung noch am Termin): dann traegt die Buchung
      // den Titel des Wunsches - sonst wuessten die Dazugekommenen nicht, worum es geht.
      if (!(vorhanden.rows[0].thema || '').trim() && !(slot.rows[0].thema || '').trim()) {
        await pool.query('UPDATE talking_sessions SET thema=$1 WHERE id=$2', [w.rows[0].titel, sessionId]);
      }
    } else {
      const thema = (slot.rows[0].thema || '').trim() || w.rows[0].titel;
      const neu = await pool.query(
        'INSERT INTO talking_sessions (slot_id, presenter_id, thema) VALUES ($1,NULL,$2) RETURNING id',
        [slotId, thema]);
      sessionId = neu.rows[0].id;
      // Haengt der Wunsch an einem Termin, der noch ohne Thema ausgeschrieben war,
      // bekommt der Termin selbst den Titel - sonst stuende er in der Wochenansicht
      // weiterhin ohne Thema da.
      if (!(slot.rows[0].thema || '').trim()) {
        await pool.query('UPDATE talking_slots SET thema=$1 WHERE id=$2', [w.rows[0].titel, slotId]);
      }
    }
    let eingeladen = 0;
    for (const uid of okIds) {
      const neuEin = await pool.query(
        `INSERT INTO talking_invitations (session_id, listener_id, status) VALUES ($1,$2,'angenommen')
         ON CONFLICT (session_id, listener_id) DO NOTHING RETURNING id`,
        [sessionId, uid]);
      eingeladen += neuEin.rows.length;
    }
    await pool.query(
      `UPDATE wunsch SET status='geplant', slot_id=$1, admin_id=$2, updated_at=NOW() WHERE id=$3`,
      [slotId, req.session.userId, req.params.id]);
    res.json({ ok: true, eingeladen, conflicts, schonDabei, abgesagt });
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

// ── Allgemeine Infos (Nutzerwunsch 2026-11-04) ────────────────────────────────────
// Zwei Arten in einer Tabelle: 'news' fuer "Aktuelles" (laeuft ab) und 'karte' fuer den Reiter
// "Allgemeine Infos" (bleibt). Jede Lernbegleitung des Tandems darf alles bearbeiten (Wahl des
// Users: ein gemeinsames Brett). Schueler:innen bekommen nur, was heute sichtbar ist.
// Texte bleiben reiner Text - die Seite setzt sie escaped ein und macht nur http(s)-Adressen
// klickbar. Dieselben Farbnamen stehen als INFO_FARBEN in public/js/infos.js.
const INFO_ARTEN = ['news', 'karte'];
const INFO_FARBEN = ['blau', 'tuerkis', 'gruen', 'gelb', 'orange', 'rot', 'lila', 'grau'];
const INFO_MAX_LINKS = 10;
const INFO_NEWS_TAGE = 7;      // Vorgabe "1 Woche": ab dem ersten Tag sieben Tage sichtbar
const istIsoTag = t => typeof t === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(t)
  && isoTagLokal(new Date(t + 'T00:00:00')) === t;
const tagPlus = (iso, n) => {
  const d = new Date(iso + 'T00:00:00');
  return isoTagLokal(new Date(d.getFullYear(), d.getMonth(), d.getDate() + n));
};
// Links pruefen: leere Zeilen fallen weg, "www.…" bekommt https://, alles andere als http(s)
// wird abgelehnt (kein javascript: o.ae.).
function infoLinks(liste) {
  if (liste === undefined || liste === null) return { links: [] };
  if (!Array.isArray(liste)) return { fehler: 'Ungültige Links' };
  const links = [];
  for (const l of liste) {
    const titel = String((l && l.titel) || '').trim();
    let url = String((l && l.url) || '').trim();
    if (!url) { if (titel) return { fehler: `Beim Link „${titel}“ fehlt die Adresse.` }; continue; }
    if (!/^[a-z][a-z0-9+.-]*:/i.test(url)) url = 'https://' + url;
    if (!/^https?:\/\/[^\s]+$/i.test(url)) return { fehler: 'Links müssen mit http:// oder https:// beginnen.' };
    if (url.length > 1000 || titel.length > 120) return { fehler: 'Ein Link ist zu lang.' };
    links.push({ titel, url });
  }
  if (links.length > INFO_MAX_LINKS) return { fehler: `Höchstens ${INFO_MAX_LINKS} Links je Eintrag.` };
  return { links };
}
// Vollstaendigen Eintrag pruefen (beim Aendern nach dem Zusammenfuehren mit dem Bestand).
async function infoPruefen(e) {
  if (!INFO_ARTEN.includes(e.art)) return 'Ungültige Art';
  e.titel = String(e.titel || '').trim();
  e.text = String(e.text || '').replace(/\r\n/g, '\n').trim();
  if (e.titel.length > 120) return 'Der Titel ist zu lang (höchstens 120 Zeichen).';
  if (e.text.length > 3000) return 'Der Text ist zu lang (höchstens 3000 Zeichen).';
  const l = infoLinks(e.links);
  if (l.fehler) return l.fehler;
  e.links = l.links;
  if (!e.titel && !e.text && !e.links.length) return 'Bitte einen Titel, Text oder Link angeben.';
  e.farbe = String(e.farbe || '');
  if (e.farbe && !INFO_FARBEN.includes(e.farbe)) return 'Ungültige Farbe';
  if (e.subjectId === '' || e.subjectId === undefined || e.subjectId === null) e.subjectId = null;
  else {
    e.subjectId = parseInt(e.subjectId);
    const f = await pool.query('SELECT id FROM subjects WHERE id=$1', [e.subjectId || 0]);
    if (!f.rows.length) return 'Ungültiges Fach';
  }
  if (e.art === 'news') {
    const heute = isoTagLokal(new Date());
    e.sichtbarAb = e.sichtbarAb || heute;
    e.sichtbarBis = e.sichtbarBis || tagPlus(e.sichtbarAb, INFO_NEWS_TAGE - 1);
    if (!istIsoTag(e.sichtbarAb) || !istIsoTag(e.sichtbarBis)) return 'Ungültiges Datum';
    if (e.sichtbarBis < e.sichtbarAb) return '„Sichtbar bis“ liegt vor „sichtbar ab“.';
    e.angeheftet = !!e.angeheftet;
  } else {
    e.sichtbarAb = null; e.sichtbarBis = null; e.angeheftet = false;
  }
  return '';
}
const INFO_SPALTEN = `i.id, i.art, i.subject_id AS "subjectId", i.titel, i.text, i.links, i.farbe,
  to_char(i.sichtbar_ab,'YYYY-MM-DD') AS "sichtbarAb", to_char(i.sichtbar_bis,'YYYY-MM-DD') AS "sichtbarBis",
  i.angeheftet, i.position`;
// Neue Karte (oder Karte, die in eine andere Spalte wandert): ans Ende ihrer Spalte.
const infoNaechstePosition = async (klasse, subjectId) => (await pool.query(
  `SELECT COALESCE(MAX(position), 0) + 1 AS p FROM infos
   WHERE klasse=$1 AND art='karte' AND subject_id IS NOT DISTINCT FROM $2`, [klasse, subjectId])).rows[0].p;

app.get('/api/infos', requireLogin, async (req, res) => {
  try {
    const heute = isoTagLokal(new Date());
    const istAdmin = req.session.role === 'admin';
    const r = await pool.query(`
      SELECT ${INFO_SPALTEN}${istAdmin ? `, u.username AS "vonUsername"` : ''}
      FROM infos i LEFT JOIN users u ON u.id = i.admin_id
      WHERE i.klasse = $1
        AND ($2 OR i.art = 'karte'
             OR ((i.sichtbar_ab IS NULL OR i.sichtbar_ab <= $3::date)
                 AND (i.sichtbar_bis IS NULL OR i.sichtbar_bis >= $3::date)))
      ORDER BY i.angeheftet DESC, i.position, i.sichtbar_ab DESC NULLS LAST, i.id DESC
    `, [req.session.klasse, istAdmin, heute]);
    res.json({ heute, news: r.rows.filter(x => x.art === 'news'), karten: r.rows.filter(x => x.art === 'karte') });
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

app.post('/api/admin/infos', requireAdmin, async (req, res) => {
  try {
    const b = req.body || {};
    const e = { art: b.art, subjectId: b.subjectId, titel: b.titel, text: b.text, links: b.links, farbe: b.farbe,
      sichtbarAb: b.sichtbarAb, sichtbarBis: b.sichtbarBis, angeheftet: b.angeheftet };
    const fehler = await infoPruefen(e);
    if (fehler) return res.status(400).json({ error: fehler });
    const position = e.art === 'karte' ? await infoNaechstePosition(req.session.klasse, e.subjectId) : 0;
    const r = await pool.query(
      `INSERT INTO infos (klasse, art, subject_id, titel, text, links, farbe, sichtbar_ab, sichtbar_bis, angeheftet, position, admin_id)
       VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,$10,$11,$12) RETURNING id`,
      [req.session.klasse, e.art, e.subjectId, e.titel, e.text, JSON.stringify(e.links), e.farbe,
       e.sichtbarAb, e.sichtbarBis, e.angeheftet, position, req.session.userId]);
    res.json({ ok: true, id: r.rows[0].id });
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

// Aendern: nur, was mitgeschickt wird - der Rest bleibt, wie er ist.
app.put('/api/admin/infos/:id', requireAdmin, async (req, res) => {
  try {
    const alt = await pool.query(`SELECT ${INFO_SPALTEN} FROM infos i WHERE i.id=$1 AND i.klasse=$2`,
      [req.params.id, req.session.klasse]);
    if (!alt.rows.length) return res.status(404).json({ error: 'Nicht gefunden' });
    const vorher = alt.rows[0];
    const b = req.body || {};
    const e = { art: vorher.art };
    for (const k of ['subjectId', 'titel', 'text', 'links', 'farbe', 'sichtbarAb', 'sichtbarBis', 'angeheftet']) {
      e[k] = b[k] !== undefined ? b[k] : vorher[k];
    }
    const fehler = await infoPruefen(e);
    if (fehler) return res.status(400).json({ error: fehler });
    const position = e.art === 'karte' && e.subjectId !== vorher.subjectId
      ? await infoNaechstePosition(req.session.klasse, e.subjectId) : vorher.position;
    await pool.query(
      `UPDATE infos SET subject_id=$1, titel=$2, text=$3, links=$4::jsonb, farbe=$5, sichtbar_ab=$6,
         sichtbar_bis=$7, angeheftet=$8, position=$9, updated_at=NOW() WHERE id=$10`,
      [e.subjectId, e.titel, e.text, JSON.stringify(e.links), e.farbe, e.sichtbarAb, e.sichtbarBis,
       e.angeheftet, position, vorher.id]);
    res.json({ ok: true });
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

app.delete('/api/admin/infos/:id', requireAdmin, async (req, res) => {
  try {
    const r = await pool.query('DELETE FROM infos WHERE id=$1 AND klasse=$2 RETURNING id',
      [req.params.id, req.session.klasse]);
    if (!r.rows.length) return res.status(404).json({ error: 'Nicht gefunden' });
    res.json({ ok: true });
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

// Karte in ihrer Spalte eins nach oben/unten. Die ganze Spalte wird in EINER Anweisung neu
// durchnummeriert - so bleibt die Reihenfolge eindeutig, auch wenn Positionen doppelt waren.
app.post('/api/admin/infos/:id/verschieben', requireAdmin, async (req, res) => {
  try {
    const richtung = req.body && req.body.richtung;
    if (richtung !== 'hoch' && richtung !== 'runter') return res.status(400).json({ error: 'Ungültige Richtung' });
    const k = await pool.query(`SELECT id, subject_id FROM infos WHERE id=$1 AND klasse=$2 AND art='karte'`,
      [req.params.id, req.session.klasse]);
    if (!k.rows.length) return res.status(404).json({ error: 'Nicht gefunden' });
    const spalte = (await pool.query(
      `SELECT id FROM infos WHERE klasse=$1 AND art='karte' AND subject_id IS NOT DISTINCT FROM $2
       ORDER BY position, id`, [req.session.klasse, k.rows[0].subject_id])).rows.map(x => x.id);
    const i = spalte.indexOf(k.rows[0].id);
    const j = richtung === 'hoch' ? i - 1 : i + 1;
    if (j < 0 || j >= spalte.length) return res.json({ ok: true, unveraendert: true });
    [spalte[i], spalte[j]] = [spalte[j], spalte[i]];
    await pool.query(
      `UPDATE infos AS i SET position = v.pos
       FROM (SELECT unnest($1::int[]) AS id, generate_subscripts($1::int[], 1) AS pos) v
       WHERE i.id = v.id`, [spalte]);
    res.json({ ok: true });
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

// ── Kalender: alle Mathe-Termine der Klasse (Talks + Input + Deadlines) ─────────
// Klassenweit sichtbar (Lernbegleitung A sieht Slots von Lernbegleitung B). Pro Slot markiert,
// in welcher Rolle der/die anfragende User beteiligt ist (für Buchungs-/Antwort-Aktionen).
app.get('/api/calendar', requireLogin, async (req, res) => {
  try {
    const uid = req.session.userId;
    const [slots, deadlines, nurZugewiesen, lzkRows, vstRows, nachbuchen] = await Promise.all([
      pool.query(`
        SELECT s.id, s.typ, s.subject_id AS "subjectId", to_char(s.datum,'YYYY-MM-DD') AS datum, s.uhrzeit, s.dauer, s.ort, s.halbjahr,
               s.thema AS "slotThema", s.geschlossen, s.gruppenarbeit, ${SLOT_FORMAT_FELDER('s')},
               ts.id AS session_id, ts.thema, ts.presenter_id AS "presenterId", ts.presented_status AS "presentedStatus",
               ts.pokale, pu.username AS "presenterUsername",
               -- Gruppenarbeit: nur der Raum, ohne Lernbegleitung (2026-12-03) - der Name stuende
               -- sonst ueberall als "Lernbegleitung: ...". teacherId bleibt: wer sie angelegt hat,
               -- darf sie verwalten.
               CASE WHEN s.gruppenarbeit THEN NULL ELSE tu.username END AS "teacherUsername",
               s.admin_id AS "teacherId", s.ausfall,
               (SELECT ti.id FROM talking_invitations ti WHERE ti.session_id = ts.id AND ti.listener_id = $2) AS "myInvitationId",
               (SELECT ti.status FROM talking_invitations ti WHERE ti.session_id = ts.id AND ti.listener_id = $2) AS "myInvitationStatus",
               (SELECT ti.herkunft FROM talking_invitations ti WHERE ti.session_id = ts.id AND ti.listener_id = $2) AS "myInvitationHerkunft",
               (SELECT ti.gesehen_am IS NOT NULL FROM talking_invitations ti WHERE ti.session_id = ts.id AND ti.listener_id = $2) AS "myInvitationGesehen",
               (SELECT ti.rolle FROM talking_invitations ti WHERE ti.session_id = ts.id AND ti.listener_id = $2) AS "myInvitationRolle",
               COALESCE(json_agg(json_build_object('id', inv.id, 'listenerId', lu.id, 'username', lu.username, 'status', inv.status,
                 'herkunft', inv.herkunft, 'gesehen', inv.gesehen_am IS NOT NULL, 'attendedStatus', inv.attended_status,
                 'pokale', inv.pokale))
                 FILTER (WHERE inv.id IS NOT NULL AND inv.rolle <> 'vortrag'), '[]') AS invitees,
               ${TALK_MITVORTRAG_JSON} AS "coPresenters"
        FROM talking_slots s
        LEFT JOIN talking_sessions ts ON ts.slot_id = s.id
        LEFT JOIN users pu ON pu.id = ts.presenter_id
        LEFT JOIN users tu ON tu.id = s.admin_id
        LEFT JOIN talking_invitations inv ON inv.session_id = ts.id
        LEFT JOIN users lu ON lu.id = inv.listener_id
        WHERE s.klasse = $1
        GROUP BY s.id, ts.id, pu.username, tu.username
        ORDER BY s.datum, s.uhrzeit
      `, [req.session.klasse, uid]),
      pool.query(
        `SELECT id, to_char(datum,'YYYY-MM-DD') AS datum, titel FROM math_deadlines WHERE klasse=$1 ORDER BY datum`,
        [req.session.klasse]
      ),
      pool.query('SELECT id FROM subjects WHERE nur_zugewiesen = true'),
      // LZK: Schueler:innen nur die eigenen, Lernbegleitungen die ganze Lerngruppe -
      // sie sollen sehen, wer an welchem Tag eine LZK schreibt.
      req.session.role === 'admin'
        ? pool.query(`SELECT ${LZK_FELDER}, u.username FROM lzk l JOIN users u ON u.id = l.user_id
                      WHERE u.klasse=$1 AND u.role='student' AND u.aktiv=true`, [req.session.klasse])
        : pool.query(`SELECT ${LZK_FELDER} FROM lzk l WHERE l.user_id=$1`, [uid]),
      // Veranstaltungen (2026-11-18): Lernbegleitungen sehen alle des Tandems mit den Betroffenen,
      // Schueler:innen nur die, die sie betreffen - ohne die Namen der anderen.
      req.session.role === 'admin'
        ? pool.query(`SELECT ${VERANSTALTUNG_FELDER},
            COALESCE((SELECT json_agg(json_build_object('id', u.id, 'username', u.username) ORDER BY u.username)
              FROM veranstaltung_personen vp JOIN users u ON u.id = vp.user_id WHERE vp.veranstaltung_id = v.id), '[]') AS personen
            FROM veranstaltungen v WHERE v.klasse=$1 ORDER BY v.datum_von, v.von NULLS FIRST, v.id`, [req.session.klasse])
        : pool.query(`SELECT ${VERANSTALTUNG_FELDER} FROM veranstaltungen v WHERE v.klasse=$1
            AND (v.alle OR EXISTS (SELECT 1 FROM veranstaltung_personen vp WHERE vp.veranstaltung_id = v.id AND vp.user_id = $2))
            ORDER BY v.datum_von, v.von NULLS FIRST, v.id`, [req.session.klasse, uid]),
      // "Bitte neu buchen" (2026-11-25): Schueler:innen ihre offenen - Hinweis oben in Meine Woche.
      req.session.role === 'admin' ? [] : offeneNachbuchen(req.session.klasse, { uid }),
    ]);
    const nurZugewiesenIds = new Set(nurZugewiesen.rows.map(r => r.id));
    // Flammen anderer sehen nur Lernbegleitungen (2026-12-02: Fachbuero-Flammen in der Wochenleiste).
    const admin = req.session.role === 'admin';
    const rows = slots.rows.map(({ pokale, ...s }) => ({
      ...s,
      ...(admin ? { pokale } : {}),
      invitees: admin ? s.invitees : (s.invitees || []).map(({ pokale: _p, ...iv }) => iv),
      booked: !!s.session_id,
      mineAsPresenter: s.presenterId === uid,
      mineAsListener: !!s.myInvitationId,
      // Traegt mit vor (Einladung mit rolle='vortrag', nicht abgesagt). mineAsListener bleibt dabei
      // wahr - der Termin gehoert ihr, wie jeder, zu dem sie eingeladen ist.
      mineAsCoPresenter: s.myInvitationRolle === 'vortrag' && s.myInvitationStatus !== 'abgelehnt',
    })).filter(s => {
      // Serverseitig gefiltert, damit solche Termine gar nicht erst beim Browser
      // ankommen. Admins sehen weiterhin alles.
      if (req.session.role === 'admin') return true;
      // Wer schon dabei ist, behaelt seinen Termin in jedem Fall.
      if (s.mineAsPresenter || s.mineAsListener) return true;
      // Geschlossene Termine werden bewusst WEITER ausgeliefert: sie sollen in der
      // Wochenuebersicht stehen bleiben (man sieht, dass da etwas laeuft), nur eben
      // ohne Anmeldemoeglichkeit. Aus dem Tagesdetail fallen sie ueber die dortige
      // Regel "kein Knopf -> nicht auflisten" heraus.
      // Termine eines "nur zugewiesen"-Fachs (Lernberatung) vergibt die Lernbegleitung.
      return !nurZugewiesenIds.has(s.subjectId);
    });
    res.json({ slots: rows, deadlines: deadlines.rows, lzk: lzkRows.rows, veranstaltungen: vstRows.rows, nachbuchen });
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

// ── Halbjahr-Übersicht (Aktivitäten/Erfolge je Schüler:in und Halbjahr) ────────
// Bucketet Talks/Input (nach Slot-Datum), LZK (nach lzk.datum) und Stationsabschlüsse
// (nach station_events.completed_at) ins Halbjahr. Stationen erst ab Einführung des
// Loggings vorhanden (kein Altbestand). Lerntheke-Gesamtstand kommt separat aus /api/admin/students.
async function halbjahrOverview(klasse, onlyUid) {
  const uidFilter = onlyUid ? ' AND u.id = $2' : '';
  const params = onlyUid ? [klasse, onlyUid] : [klasse];
  // In der Tandem-Übersicht auf passiv gesetzte Schüler:innen tauchen in dieser Übersicht
  // gar nicht auf - genau wie in der Lerntheken-Übersicht (Nutzer-Vorgabe, mehrfach bestätigt).
  // NICHT entfernen: ohne diesen Filter stehen passive Personen wieder in allen Halbjahren.
  // Der Selbst-Aufruf (/api/my-halbjahr, onlyUid gesetzt) bleibt bewusst ausgenommen, sonst
  // wäre die eigene Karte nach dem Passiv-Setzen leer.
  const aktivFilter = onlyUid ? '' : ' AND u.aktiv=true';
  const [students, presented, attended, lzkRows, stationRows, subjectsRows] = await Promise.all([
    // Kursung je Fach gleich mitnehmen: sie gehört zur Einordnung einer Auswertung
    // ("G-Kurs und noch nichts gemacht" liest sich anders als "E-Kurs").
    pool.query(`SELECT u.id, u.username, u.created_at, u.passiv_seit,
                       (SELECT json_object_agg(s.key, usk.kurs)
                        FROM user_subject_kurs usk JOIN subjects s ON s.id = usk.subject_id
                        WHERE usk.user_id = u.id) AS subject_kurs
                FROM users u WHERE u.role='student' AND u.klasse=$1${aktivFilter}${onlyUid ? ' AND u.id=$2' : ''} ORDER BY u.username`, params),
    pool.query(`
      SELECT ts.presenter_id AS uid, sl.typ, sl.halbjahr, sl.subject_id AS "subjectId", to_char(sl.datum,'YYYY-MM-DD') AS datum, ts.presented_status AS status, ts.thema, ts.pokale,
             sl.zaehlt, sl.bezeichnung,
             (SELECT string_agg(cu.username, ', ' ORDER BY ci.id) FROM talking_invitations ci JOIN users cu ON cu.id = ci.listener_id
               WHERE ci.session_id = ts.id AND ci.rolle = 'vortrag'
                 AND (ci.status = 'angenommen' OR ci.attended_status <> 'ausstehend')) AS mit
      FROM talking_sessions ts JOIN talking_slots sl ON sl.id = ts.slot_id
      JOIN users u ON u.id = ts.presenter_id
      -- Ausgefallene Termine (Lernbegleitung krank) zaehlen nicht (2026-11-19), eine Gruppenarbeit
      -- (nur der Raum, ohne Lernbegleitung) ist keine Fachbuero-Teilnahme (2026-12-03) - auch nicht
      -- im Tool, das seine FB-Besuchsliste hieraus baut. Ein anderes Format statt "Talk", das nicht
      -- zaehlt (2026-12-03), kommt mit (zaehlt = false), landet aber nur in "formate" (siehe unten).
      WHERE u.klasse = $1${uidFilter} AND sl.ausfall IS NULL AND NOT sl.gruppenarbeit
    `, params),
    pool.query(`
      SELECT ti.listener_id AS uid, sl.typ, sl.halbjahr, sl.subject_id AS "subjectId", to_char(sl.datum,'YYYY-MM-DD') AS datum, ti.attended_status AS status, ti.status AS einladung, ts.thema, pu.username AS presenter, ti.pokale, ti.rolle,
             sl.zaehlt, sl.bezeichnung,
             (SELECT string_agg(cu.username, ', ' ORDER BY ci.id) FROM talking_invitations ci JOIN users cu ON cu.id = ci.listener_id
               WHERE ci.session_id = ts.id AND ci.rolle = 'vortrag' AND ci.listener_id <> ti.listener_id
                 AND (ci.status = 'angenommen' OR ci.attended_status <> 'ausstehend')) AS mit_andere
      FROM talking_invitations ti
      JOIN talking_sessions ts ON ts.id = ti.session_id
      JOIN talking_slots sl ON sl.id = ts.slot_id
      JOIN users u ON u.id = ti.listener_id
      -- LEFT JOIN: ein von der Lernbegleitung angelegtes Fachbuero hat keine
      -- vortragende Person (presenter_id IS NULL). Mit INNER JOIN fielen genau
      -- diese Teilnahmen lautlos aus der Auswertung.
      LEFT JOIN users pu ON pu.id = ts.presenter_id
      WHERE u.klasse = $1${uidFilter} AND sl.ausfall IS NULL AND NOT sl.gruppenarbeit
    `, params),
    pool.query(`
      SELECT l.user_id AS uid, l.lerntheke, l.typ, l.status, l.pokale, to_char(l.datum,'YYYY-MM-DD') AS datum,
             l.subject_id AS "subjectId", l.thema
      FROM lzk l JOIN users u ON u.id = l.user_id
      WHERE u.klasse = $1 AND l.datum IS NOT NULL AND l.anfrage IS NULL${uidFilter}
    `, params),
    pool.query(`
      SELECT se.user_id AS uid, se.progress_key, to_char(se.completed_at,'YYYY-MM-DD') AS datum
      FROM station_events se JOIN users u ON u.id = se.user_id
      WHERE u.klasse = $1${uidFilter}
    `, params),
    pool.query(`SELECT id, key, name, color, COALESCE(nur_zugewiesen, false) AS "nurZugewiesen" FROM subjects ORDER BY id`),
  ]);

  const subjectById = {};
  subjectsRows.rows.forEach(s => { subjectById[s.id] = s; });

  // Talks/Input werden dem ZUGEWIESENEN Halbjahr des Slots zugeordnet (talking_slots.halbjahr,
  // von der Lernbegleitung gesetzt - so zählt auch das Pokale-System). Input-Slots haben kein Halbjahr
  // -> Fallback aufs Datum. LZK/Stationen haben kein Halbjahr-Feld -> immer aus dem Datum.
  const slotHj = (r) => (r.halbjahr && String(r.halbjahr).trim()) ? String(r.halbjahr).trim() : halbjahrForDate(r.datum);
  const maxD = (a, b) => (!a ? b : !b ? a : (a > b ? a : b));
  const byUser = {};
  // Talks/Input werden zusätzlich nach Fach getrennt (bySubject) - LZK/Stationen bleiben fach-
  // unabhängig auf HJ-Ebene (die Lerntheken/LZK gibt es aktuell nur für Mathe).
  const ensure = (uid, hj) => {
    if (!byUser[uid]) byUser[uid] = {};
    if (!byUser[uid][hj]) byUser[uid][hj] = {
      stationsCompleted: 0, lzk: [], stationDetails: [],
      lastLzk: null, lastStation: null, lastActivity: null,
      bySubject: {},
    };
    return byUser[uid][hj];
  };
  const ensureSubject = (uid, hj, subjectId) => {
    const hjRow = ensure(uid, hj);
    const subj = subjectById[subjectId];
    const key = subj ? subj.key : 'unbekannt';
    if (!hjRow.bySubject[key]) hjRow.bySubject[key] = {
      subjectName: subj ? subj.name : 'Unbekannt', subjectColor: subj ? subj.color : '#94a3b8',
      talksPresented: 0, talksListened: 0, inputParticipated: 0, pokalePresented: 0, pokaleListened: 0,
      // Flammen fuer besonders gute Fachbuero-Beitraege (2026-12-02) - getrennt von den Talk-Flammen
      // (pokalePresented/-Listened), auf die das Tool seine Spalte "Flammen" baut.
      pokaleInput: 0,
      // Anwesenheit im Fachbuero: teilgenommen (inputParticipated = bestaetigt),
      // gefehlt, offen = Termin vorbei aber noch nicht eingetragen, und
      // upcoming = Termin steht noch bevor (angemeldet, aber noch keine Teilnahme).
      inputMissed: 0, inputOpen: 0, inputUpcoming: 0,
      talkDetails: [], inputDetails: [], lastTalk: null, lastInput: null,
    };
    return hjRow.bySubject[key];
  };
  const halbjahre = new Set();

  const heuteIso = new Date().toISOString().slice(0, 10);
  // Fachbuero und Lernberatung (seit 2026-10-04): wer eingetragen ist, hat teilgenommen - ab
  // dem Termintag, ohne dass die Lernbegleitung etwas bestaetigt. Wer entschuldigt fehlt, wird
  // ausgetragen (dann gibt es die Zeile nicht mehr); "hat unentschuldigt gefehlt" vermerkt die
  // Lernbegleitung ausdruecklich (nicht_erledigt) - das zaehlt als gefehlt, nicht als Teilnahme.
  // Absagen sind keine Teilnahme und stehen nicht in der Liste (offene Einladungen/Anfragen gibt
  // es beim Fachbuero nicht mehr - initDB macht Altfaelle zu Teilnahmen). Gemeldet wird der
  // wirksame Stand ('erledigt' = teilgenommen) - darauf baut auch das Tool seine FB-Besuchsliste.
  const fachbueroEingetragen = r => r.einladung === undefined     // buchende Person
    || r.einladung === 'angenommen' || (r.status && r.status !== 'ausstehend');
  const fabueEintragen = (r, rolle, extra) => {
    const hj = slotHj(r); if (!hj) return;
    if (!r.datum || !fachbueroEingetragen(r)) return;
    const s = ensureSubject(r.uid, hj, r.subjectId);
    let status = r.status;
    if (r.datum > heuteIso) s.inputUpcoming++;                                   // steht noch an
    else if (r.status === 'nicht_erledigt') s.inputMissed++;                     // unentschuldigt gefehlt
    else { s.inputParticipated++; status = 'erledigt'; }                        // eingetragen = teilgenommen
    // 🔥 nur an einer Teilnahme, die zaehlt (nicht an einer bevorstehenden).
    const flamme = status === 'erledigt' && r.datum <= heuteIso ? Math.min(1, r.pokale || 0) : 0;
    s.pokaleInput += flamme;
    halbjahre.add(hj);
    s.inputDetails.push({ datum: r.datum, role: rolle, thema: r.thema, status, pokale: flamme, ...extra });
    // "Zuletzt" heisst: hat stattgefunden (Fix 2026-12-04) - wie lastTalk. Ein kommendes oder
    // unentschuldigt verpasstes Fachbuero ist keine Aktivitaet; sonst stand unter der Zahl und bei
    // "zuletzt aktiv" ein Datum in der Zukunft.
    if (status === 'erledigt' && r.datum <= heuteIso) s.lastInput = maxD(s.lastInput, r.datum);
  };

  // Talks (seit 2026-11-18): in talkDetails steht JEDER Talk, auf dem die Person steht, mit
  // status erledigt / nicht_erledigt / ausstehend - ob ein ausstehender noch kommt oder schon
  // vorbei ist, entscheidet die Seite am Datum. So zeigt die Halbjahr-Uebersicht auch ✗ und
  // schon angemeldete Talks. Gezaehlt (talksPresented/-Listened, Flammen, lastTalk) wird weiter
  // nur, was stattgefunden hat - darauf bauen Sortierung, "ohne Aktivitaet" und das Tool.
  const talkEintragen = (r, role, extra) => {
    const hj = slotHj(r); if (!hj) return;
    halbjahre.add(hj);
    const s = ensureSubject(r.uid, hj, r.subjectId);
    const status = TALKING_STATUS_VALUES.includes(r.status) ? r.status : 'ausstehend';
    s.talkDetails.push({ datum: r.datum, role, thema: r.thema, pokale: r.pokale, status, ...extra });
    if (status !== 'erledigt') return;
    if (role === 'gehalten') { s.talksPresented++; s.pokalePresented += r.pokale || 0; }
    else { s.talksListened++; s.pokaleListened += r.pokale || 0; }
    s.lastTalk = maxD(s.lastTalk, r.datum);
  };
  // Eingeladene stehen erst mit ihrer Zusage auf dem Talk - oder sobald die Lernbegleitung
  // sie bewertet hat. Offene Einladungen und Absagen sind keine Anmeldung.
  const talkEinladungDabei = r => r.einladung === 'angenommen' || (r.status && r.status !== 'ausstehend');

  // Andere Formate, die nicht als Talk zaehlen (z.B. "Checkout", Wunsch einer Kollegin 2026-12-03):
  // getrennt von allem anderen in formate[uid][hj][Fach] - wie talkDetails, mit der Bezeichnung.
  // Bewusst NICHT in byHalbjahr: dort zaehlt nichts davon (Zaehler, lastActivity), und das Tool
  // legt je Halbjahr in byHalbjahr eine Zeile an - ein Halbjahr nur mit Checkouts waere eine Nullzeile.
  const formate = {};
  const formatEintragen = (r, role, extra) => {
    const hj = slotHj(r); if (!hj) return;
    halbjahre.add(hj);
    const subj = subjectById[r.subjectId];
    const fach = subj ? subj.key : 'unbekannt';
    const proPerson = formate[r.uid] || (formate[r.uid] = {});
    const proHj = proPerson[hj] || (proPerson[hj] = {});
    const liste = proHj[fach] || (proHj[fach] = []);
    const status = TALKING_STATUS_VALUES.includes(r.status) ? r.status : 'ausstehend';
    liste.push({ bezeichnung: r.bezeichnung || 'Format', datum: r.datum, role, thema: r.thema,
                 pokale: status === 'erledigt' ? (r.pokale || 0) : 0, status, ...extra });
  };
  // Ein Termin, der nicht zaehlt, ist immer ein anderes Format - ein Fachbuero kennt das nicht
  // (und stand vorher wegen "AND sl.zaehlt" gar nicht in der Auswertung; so bleibt es).
  const nichtZaehlend = r => r.zaehlt === false;

  presented.rows.forEach(r => {
    if (nichtZaehlend(r)) return r.typ === 'input' ? undefined : formatEintragen(r, 'gehalten', r.mit ? { mit: r.mit } : {});
    if (r.typ === 'input') return fabueEintragen(r, 'selbst gebucht', {});
    talkEintragen(r, 'gehalten', r.mit ? { mit: r.mit } : {});
  });
  attended.rows.forEach(r => {
    if (nichtZaehlend(r)) {
      if (r.typ === 'input' || !talkEinladungDabei(r)) return;
      if (r.rolle === 'vortrag') {
        const mit = [r.presenter, r.mit_andere].filter(Boolean).join(', ');
        return formatEintragen(r, 'gehalten', mit ? { mit } : {});
      }
      return formatEintragen(r, 'zugehört', { presenter: r.presenter });
    }
    // Mit-Vortrag: ein gehaltener Talk der Person, kein Zuhoeren.
    if (r.typ !== 'input' && r.rolle === 'vortrag') {
      if (!talkEinladungDabei(r)) return;
      const mit = [r.presenter, r.mit_andere].filter(Boolean).join(', ');
      return talkEintragen(r, 'gehalten', mit ? { mit } : {});
    }
    // "angemeldet" statt "teilgenommen": die Rolle sagt nur, dass die Person auf der
    // Liste steht. Ob sie da war, steht daneben im Status - "teilgenommen · noch offen"
    // las sich wie ein Widerspruch.
    if (r.typ === 'input') return fabueEintragen(r, 'angemeldet', { presenter: r.presenter });
    if (!talkEinladungDabei(r)) return;
    talkEintragen(r, 'zugehört', { presenter: r.presenter });
  });
  lzkRows.rows.forEach(r => {
    const hj = halbjahrForDate(r.datum); if (!hj) return;
    halbjahre.add(hj);
    const b = ensure(r.uid, hj);
    b.lzk.push({ lerntheke: r.lerntheke, typ: r.typ, status: r.status, pokale: r.pokale, datum: r.datum,
                 subjectId: r.subjectId, thema: r.thema });
    // Nur geschriebene LZK (Termin heute oder vorbei, auch noch ohne Ergebnis) - eine kommende ist
    // noch keine Aktivitaet (Fix 2026-12-04, sonst "zuletzt aktiv" in der Zukunft).
    if (r.datum <= heuteIso) b.lastLzk = maxD(b.lastLzk, r.datum);
  });
  stationRows.rows.forEach(r => {
    const hj = halbjahrForDate(r.datum); if (!hj) return;
    halbjahre.add(hj);
    const b = ensure(r.uid, hj);
    b.stationsCompleted++;
    b.stationDetails.push({ datum: r.datum, progress_key: r.progress_key });
    b.lastStation = maxD(b.lastStation, r.datum);
  });

  Object.values(byUser).forEach(hjMap => Object.values(hjMap).forEach(b => {
    const subjDates = Object.values(b.bySubject).flatMap(s => [s.lastTalk, s.lastInput]);
    b.lastActivity = [...subjDates, b.lastLzk, b.lastStation].reduce((a, c) => maxD(a, c), null);
    b.lzk.sort((x, y) => (y.datum || '').localeCompare(x.datum || ''));
    b.stationDetails.sort((x, y) => y.datum.localeCompare(x.datum));
    Object.values(b.bySubject).forEach(s => {
      s.talkDetails.sort((x, y) => y.datum.localeCompare(x.datum));
      s.inputDetails.sort((x, y) => y.datum.localeCompare(x.datum));
    });
  }));
  Object.values(formate).forEach(hjMap => Object.values(hjMap).forEach(proFach =>
    Object.values(proFach).forEach(l => l.sort((x, y) => y.datum.localeCompare(x.datum)))));

  return {
    halbjahre: [...halbjahre].sort().reverse(),
    subjects: subjectsRows.rows.map(s => ({ key: s.key, name: s.name, color: s.color })),
    // firstHalbjahr = Halbjahr der Account-Erstellung, lastHalbjahr = Halbjahr des Passiv-Setzens
    // (null solange aktiv). Das Frontend zeigt die Person nur in diesem Zeitraum an, statt sie
    // davor/danach als "nichts los" zu werten bzw. rückwirkend ganz verschwinden zu lassen.
    students: students.rows.map(s => ({
      id: s.id, username: s.username,
      firstHalbjahr: halbjahrForDate(s.created_at),
      lastHalbjahr: s.passiv_seit ? halbjahrForDate(s.passiv_seit) : null,
      subjectKurs: s.subject_kurs || {},
      byHalbjahr: byUser[s.id] || {},
      formate: formate[s.id] || {},
    })),
  };
}

app.get('/api/admin/halbjahr-uebersicht', requireAdmin, async (req, res) => {
  try { res.json(await halbjahrOverview(req.session.klasse)); }
  catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

app.get('/api/my-halbjahr', requireLogin, async (req, res) => {
  try {
    const data = await halbjahrOverview(req.session.klasse, req.session.userId);
    const meRow = data.students[0] || { byHalbjahr: {}, subjectKurs: {} };
    res.json({ halbjahre: data.halbjahre, byHalbjahr: meRow.byHalbjahr,
               subjectKurs: meRow.subjectKurs || {}, formate: meRow.formate || {} });
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

// ── Öffentliche Wochenübersicht (Login-Seite, OHNE Auth) ──────────────────────
// Zeigt die Termine der laufenden Woche (Mo-So) je Fach: wann, wo, welcher Typ und
// ob noch frei oder schon gebucht. BEWUSST OHNE NAMEN - die Seite ist ohne Login
// erreichbar, deshalb werden weder Presenter noch Eingeladene ausgegeben (nur der
// Boolean `booked`). Beim Erweitern dieser Route unbedingt namensfrei halten.
// Tandem vorerst fest; ein Selector auf der Login-Seite kann diese Konstante
// später durch einen validierten Query-Parameter ersetzen.
const PUBLIC_WEEK_KLASSE = 'M3M4';
// Montag der angezeigten Woche als 'YYYY-MM-DD'. Ab Samstag schon die KOMMENDE Woche -
// identische Regel wie lwMonday() in public/js/woche.js und monday() in tag.html. Bewusst in JS
// gerechnet statt per date_trunc('week', CURRENT_DATE), damit die Regel an einer lesbaren
// Stelle steht und nicht zwischen SQL und Frontend auseinanderlaufen kann.
function publicWeekMonday() {
  const d = new Date(); d.setHours(0,0,0,0);
  const day = d.getDay();                       // 0 = So, 1 = Mo, ... 6 = Sa
  d.setDate(d.getDate() - ((day + 6) % 7));     // Montag dieser Woche
  if (day === 6 || day === 0) d.setDate(d.getDate() + 7);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
app.get('/api/public/week', async (req, res) => {
  try {
    const weekStart = publicWeekMonday();
    const [slots, deadlines] = await Promise.all([
      pool.query(`
        SELECT s.id, s.typ, to_char(s.datum,'YYYY-MM-DD') AS datum, s.uhrzeit, s.dauer, s.ort,
               sub.id AS "subjectId", sub.key AS "subjectKey", sub.name AS "subjectName",
               sub.color AS "subjectColor",
               (ts.id IS NOT NULL) AS booked, ts.thema, s.thema AS "slotThema",
               -- fuer "noch Plaetze frei" (Fachbuero, mitmachen): Termin-Einstellungen,
               -- ohne Personenbezug
               s.geschlossen, s.gruppenarbeit,
               -- anderes Format statt "Talk" (2026-12-03): steht an der Kachel
               s.bezeichnung
        FROM talking_slots s
        LEFT JOIN subjects sub ON sub.id = s.subject_id
        LEFT JOIN talking_sessions ts ON ts.slot_id = s.id
        -- Lernberatung & Co. betreffen einzelne Personen und haben auf einer
        -- oeffentlichen Seite nichts verloren - auch nicht ohne Namen.
        WHERE s.klasse = $1 AND COALESCE(sub.nur_zugewiesen, false) = false
          AND s.datum >= $2::date
          AND s.datum <  $2::date + INTERVAL '7 days'
          -- Ausgefallene Termine (Lernbegleitung krank) stehen dort nicht mehr (2026-11-19).
          AND s.ausfall IS NULL
        ORDER BY s.datum, s.uhrzeit
      `, [PUBLIC_WEEK_KLASSE, weekStart]),
      pool.query(`
        SELECT id, to_char(datum,'YYYY-MM-DD') AS datum, titel
        FROM math_deadlines
        WHERE klasse = $1
          AND datum >= $2::date
          AND datum <  $2::date + INTERVAL '7 days'
        ORDER BY datum
      `, [PUBLIC_WEEK_KLASSE, weekStart]),
    ]);
    res.json({ klasse: PUBLIC_WEEK_KLASSE, slots: slots.rows, deadlines: deadlines.rows });
  } catch(e) { res.status(500).json({ error: 'Serverfehler' }); }
});

// ── Öffentliche Tagesseiten (/montag … /freitag) ──────────────────────────────
// Eigenständige, einbettbare Ansicht eines Wochentags der laufenden Woche - gedacht
// als Webseiten-Karte in Taskcards. Muss VOR dem Catch-all stehen, sonst würde dort
// index.html (die Login-Seite) ausgeliefert. Daten kommen clientseitig aus
// /api/public/week, also ohne Login und ohne Namen.
// Titel/Beschreibung werden hier serverseitig eingesetzt: Link-Vorschauen (Taskcards,
// Messenger, ...) rendern kein JavaScript, sonst zeigten alle fünf Tage denselben
// generischen Titel. tag.html wird dafür einmal gelesen und im Speicher gehalten.
const TAG_LABELS = {
  montag: 'Montag', dienstag: 'Dienstag', mittwoch: 'Mittwoch',
  donnerstag: 'Donnerstag', freitag: 'Freitag',
};
let tagHtmlCache = null;
const escAttr = (s) => String(s == null ? '' : s)
  .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
  .replace(/"/g,'&quot;').replace(/'/g,'&#39;');

app.get(['/montag','/dienstag','/mittwoch','/donnerstag','/freitag'], (req, res) => {
  try {
    if (!tagHtmlCache) tagHtmlCache = fs.readFileSync(path.join(__dirname, 'public', 'tag.html'), 'utf8');
    const key = req.path.replace(/^\//, '').toLowerCase();
    const label = TAG_LABELS[key] || 'Tagesübersicht';
    const titel = `${label} · Tandem ${PUBLIC_WEEK_KLASSE}`;
    const beschreibung = `Talks und Fachbüro-Termine am ${label} der laufenden Woche – mit freien und schon gebuchten Terminen.`;
    // Host stammt aus dem Request-Header, deshalb wie alle Werte escaped.
    const url = `${req.protocol}://${req.get('host') || ''}${req.path}`;
    res.type('html').send(
      tagHtmlCache
        .split('__TITEL__').join(escAttr(titel))
        .split('__BESCHREIBUNG__').join(escAttr(beschreibung))
        .split('__URL__').join(escAttr(url))
    );
  } catch(e) {
    res.status(500).send('Tagesübersicht gerade nicht verfügbar.');
  }
});

// ── Catch-all ─────────────────────────────────────────────────────────────────
app.get('*', sendeIndexHtml);

// ── Start ─────────────────────────────────────────────────────────────────────
initDB().then(() => {
  app.listen(PORT, () => console.log(`✓ Lerntheke auf Port ${PORT}`));
}).catch(err => {
  console.error('DB Init fehlgeschlagen:', err);
  process.exit(1);
});
