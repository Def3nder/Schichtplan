# Schichtplan – Dienstplan-App

Web-App für Dienstplanung, Mehrarbeit, Saldo und Übertrag (Node.js, Express 5, EJS, JSON-Dateien).
Fachlogik entspricht der Excel-Vorlage „Dienstplan 2026“ (siehe `Schichtplan - Übergabe an Code.md`).

## Start

Voraussetzung: Node.js ≥ 22.9

```powershell
npm install
copy .env.example .env      # SESSION_SECRET eintragen
npm run seed                # Dienstkürzel + PDL-Admin anlegen (fragt Benutzername/Passwort ab)
npm run dev                 # http://localhost:3000
```

- `npm run seed:demo` legt zusätzlich den Mitarbeiter `demo` mit dem Referenzplan September 2026 an.
- `npm test` startet alle Tests (Feiertage, Saldo-Berechnung, API/Berechtigungen).
- `npm start` für den Betrieb (`NODE_ENV=production` → Secure-Cookie, `SESSION_SECRET` Pflicht, HTTPS vorausgesetzt;
  hinter einem Reverse-Proxy `TRUST_PROXY=1`).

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

| Zeile | Kürzel (Standard) | Zählt für Saldo |
|---|---|---|
| Plan | F6 Früh, S6 Spät, U Urlaub, WF Wunschfrei, F Frei | ja |
| Mehrarbeit | Stunden je Tag | ja |
| Baumschulenstraße (2. Arbeitsplatz) | FKK, SKK, FDW, SDW, FDWM, SDWM | nein – eigene Summe (Anzahl Dienste, Stunden) |
| Nacht (2. Arbeitsplatz) | NM, NDW, NKK, NS | nein – eigene Summe (Anzahl Dienste, Stunden) |

Kürzel, Uhrzeiten, Stunden und Farben pflegt die PDL unter „Dienstkürzel“. Beim 2. Arbeitsplatz sind Stunden optional
(leer = es wird nur die Anzahl gezählt). Neue Standardkürzel werden bei bestehenden Daten automatisch ergänzt.

## Berechnung

```
Soll       = Arbeitstage (Mo–Fr ohne Berliner Feiertage) × Wochenstunden / 5
Plan       = Σ Stunden der Dienstkürzel (U = tägliche Arbeitszeit, WF = 0)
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
