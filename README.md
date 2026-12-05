# Schichtplan – Dienstplan-App

Web-App für Dienstplanung, Mehrarbeit, Saldo und Übertrag (Node.js, Express 5, EJS, JSON-Dateien).
Fachlogik entspricht der Excel-Vorlage „Dienstplan 2026“ (siehe `Schichtplan - Übergabe an Code.md`).

## Start

Voraussetzung: Node.js ≥ 22.9

```powershell
npm install
copy .env.example .env      # optional: Port, Datenverzeichnis usw.
npm run seed                # Dienstkürzel + PDL-Admin anlegen (fragt Benutzername/Passwort ab)
npm run dev                 # http://localhost:3000
```

- `npm run seed:demo` legt zusätzlich den Mitarbeiter `demo` mit dem Referenzplan September 2026 an.
- `npm test` startet alle Tests (Feiertage, Saldo-Berechnung, API/Berechtigungen).
- Anmeldungen überleben einen Neustart: Sitzungen liegen in `data/sessions`, der Schlüssel in `data/.session-secret`
  (oder per `SESSION_SECRET`). Sitzungen laufen nach 12 Stunden ohne Aktivität ab (`SESSION_MAX_AGE_HOURS`).
- `npm start` für den Betrieb (`NODE_ENV=production` → Secure-Cookie, HTTPS vorausgesetzt;
  hinter einem Reverse-Proxy `TRUST_PROXY=1`).

## Deployment (Debian-LXC mit systemd)

```bash
sudo install -d -o ralf -g ralf /opt/schichtplan-app
git clone https://github.com/Def3nder/Schichtplan.git /opt/schichtplan-app
cd /opt/schichtplan-app && ./install.sh        # einmalig; fragt Proxy-IP und ersten Admin
./update.sh                                     # spätere Updates
```

| | |
|---|---|
| App | `/opt/schichtplan-app` (Dienst `schichtplan-app`, Port 3006) |
| Daten | `/var/lib/schichtplan` (users.json, shiftCodes.json, plans/, audit/, sessions/) |
| Konfiguration | `/etc/schichtplan/app.env` (NODE_ENV, PORT, DATA_DIR, SESSION_SECRET, TRUST_PROXY) |
| Sicherungen | `/var/backups/schichtplan` (vor jedem Update, die letzten 10) |

- `install.sh` legt Verzeichnisse, Konfiguration und systemd-Dienst an, gibt den Port per UFW nur für den
  Reverse Proxy frei, ruft `update.sh` auf und legt den ersten PDL-Admin an. Mehrfach aufrufbar.
- Vorhandene Daten vom PC übernehmen: den `data`-Ordner auf den Server kopieren und
  `IMPORT_DATA=/pfad/zum/data ./install.sh` (nur solange auf dem Server noch keine Nutzer existieren).
- `update.sh` holt `main`, sichert die Daten, installiert mit `npm ci`, testet, startet den Dienst neu und
  prüft `/api/health`. Bei einem Fehler nennt es den Befehl zum Zurückgehen.
- Updates ohne Passworteingabe (auch aus der Ferne): `install.sh` legt `/etc/sudoers.d/schichtplan-app` an,
  die nur `systemctl start|stop|restart schichtplan-app` ohne Passwort erlaubt. Danach genügt
  `ssh -t pve-node-container "cd /opt/schichtplan-app && ./update.sh"`. Abschalten: `SUDOERS=0 ./install.sh`
  und `sudo rm /etc/sudoers.d/schichtplan-app`.
- `install.sh` ist mehrfach aufrufbar. Nach einer Änderung an `install.sh`:
  `cd /opt/schichtplan-app && git pull --ff-only && ./install.sh`.
- Statuscheck ohne Anmeldung: `curl -s http://127.0.0.1:3006/api/health` → `{"status":"ok"}`.

## Rollen

| | Mitarbeiter | PDL (Admin) |
|---|---|---|
| Plan sehen | nur eigenen | alle |
| Dienste und Mehrarbeit eintragen/ändern | nur eigene | alle |
| Ausgezahlte Stunden | nur Anzeige | eintragen |
| Änderungshistorie | eigene | alle |
| Mitarbeiter, Wochenstunden, Startwert, Dienstkürzel | – | verwalten |

Jede Änderung wird mit Zeitpunkt, Person, alt → neu und optionalem Grund in `data/audit/<JJJJ-MM>.jsonl` protokolliert.

## Zeilen im Monatsraster

| Zeile | Eingabe | Zählt für Saldo |
|---|---|---|
| Plan | F6 Früh, S6 Spät, U Urlaub, WF Wunschfrei, F Frei | ja |
| Mehrarbeit | ganze Minuten je Tag (z. B. 30) – Summe in Stunden | ja |
| Baumschulenstr. früh | FKK, FDW, FDWM | nein – Anzahl Dienste |
| Baumschulenstr. spät | SKK, SDW, SDWM | nein – Anzahl Dienste |
| ↳ Stunden | Stunden je Tag (z. B. 6,5) | nein – eigene Summe |
| Kreuzberg früh | FMM | nein – Anzahl Dienste |
| Kreuzberg spät | SMM | nein – Anzahl Dienste |
| ↳ Stunden | Stunden je Tag | nein – eigene Summe |
| Nacht | NM, NDW, NKK, NST | nein – Anzahl Nächte |

Baumschulenstraße, Kreuzberg und Nacht sind der 2. Arbeitsplatz und werden separat zusammengezählt.
Je Standort gibt es eine Früh- und eine Spät-Zeile, damit an einem Tag beides möglich ist.
Kürzel mit Medikamentengabe (FDWM, SDWM, FMM, SMM) zählen beim Auswählen automatisch 2 Stunden zur Stundenzeile
des Standorts dazu (früh + spät = 4 h) und ziehen sie beim Entfernen wieder ab („Auto-Std.“, unter „Dienstkürzel“
änderbar). Ältere Einträge in den früheren Zeilen „Baumschulenstraße“/„Kreuzberg“ werden nach Kürzel (S… = spät)
zugeordnet.
Ist ein Tag mit „F“ oder „WF“ markiert und sonst nichts eingetragen, wird die ganze Tagesspalte kräftig gelb.
Ein Klick auf „Dienstplan <Monat>“ oben links öffnet eine Monatsauswahl (Jahr mit ‹ › wechseln, Monat anklicken).
Kürzel, Uhrzeiten und Farben pflegt die PDL unter „Dienstkürzel“. Neue Standardkürzel werden bei bestehenden
Daten automatisch ergänzt; ältere Daten (Mehrarbeit in Stunden, Kürzel NS) werden beim Lesen umgerechnet.

## Berechnung

```
Soll       = Arbeitstage (Mo–Fr ohne Berliner Feiertage) × Wochenstunden / 5
Plan       = Σ Stunden der Dienstkürzel der Planzeile (U = tägliche Arbeitszeit, WF/F = 0)
Saldo      = Übertrag + (Plan − Soll) + Mehrarbeit − Ausgezahlt
Übertrag   = Saldo des Vormonats (bzw. Startwert im Startmonat), auch über den Jahreswechsel
```

Gerechnet wird intern in ganzen Minuten. Ergebnisse werden nie gespeichert, sondern immer aus den Rohdaten abgeleitet.
Wochenstunden-Änderungen gelten ab einem gewählten Monat, damit frühere Monate unverändert bleiben.

## Struktur

```
src/domain/        Feiertage, Kalender, Saldo (reine Funktionen)
src/repositories/  JSON-Dateien: atomisches Schreiben, Mutex, Session-Store
src/services/      Planänderungen + Audit + Versionierung, Übertrag-Kette, Stammdaten
src/middleware/    Login, Rollen, CSRF, Fehler
src/routes/        Seiten (EJS) und /api (Inline-Bearbeitung)
src/views/         EJS-Templates; src/public/ CSS (inkl. Druckansicht) und JS
data/              Daten (nicht im Git, Pfad per DATA_DIR)
```

## Offene Punkte

- Uhrzeit für S6 (Spätdienst) festlegen – unter „Dienstkürzel“ pflegbar.
- Monatssperre durch PDL, Export (CSV/PDF), Import der Excel-Daten, Backup von `data/`.
- Teilzeitmodelle mit ≠ 5 Arbeitstagen pro Woche.
