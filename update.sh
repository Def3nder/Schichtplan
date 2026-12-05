#!/usr/bin/env bash
#
# Aktualisiert die Schichtplan-App auf dem Server: holt den neuesten Stand aus Git (Branch main),
# sichert die Datenablage (Nutzer, Dienstkürzel, Pläne, Änderungshistorie), installiert die
# Abhängigkeiten, testet (Node-Tests) und startet den Dienst neu.
#
# Aufruf als normaler Benutzer (nicht root):  ./update.sh
# Einstellbar über Umgebungsvariablen:  SERVICE=schichtplan-app SKIP_TESTS=1 ./update.sh

set -Eeuo pipefail
IFS=$'\n\t'

readonly APP_DIR='/opt/schichtplan-app'
readonly BRANCH='main'
readonly SERVICE="${SERVICE:-schichtplan-app}"
readonly ENV_FILE='/etc/schichtplan/app.env'
readonly BACKUP_DIR="${BACKUP_DIR:-/var/backups/schichtplan}"
readonly BACKUPS_KEEP=10
readonly DEFAULT_PORT=3006
readonly MIN_NODE_MAJOR=22
# Nur Laufzeitdaten ohne Wert für eine Wiederherstellung: nicht sichern.
readonly BACKUP_EXCLUDES=(sessions)

previous_commit=''
backup=''
service_stopped=0
data_dir=''

# Farben nur im Terminal; in eine Datei umgeleitet bleibt die Ausgabe ohne Steuerzeichen.
if [[ -t 1 && -t 2 ]]; then
  readonly RED=$'\e[31m' GREEN=$'\e[32m' YELLOW=$'\e[33m' RESET=$'\e[0m'
else
  readonly RED='' GREEN='' YELLOW='' RESET=''
fi

log() {
  printf '[%s] %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$*"
}

# Fehler rot (auf stderr), Warnungen gelb, Erfolg grün.
log_color() {
  local color=$1
  shift
  printf '%s[%s] %s%s\n' "$color" "$(date '+%Y-%m-%d %H:%M:%S')" "$*" "$RESET"
}
log_error() { log_color "$RED" "$@" >&2; }
log_warn() { log_color "$YELLOW" "$@"; }
log_ok() { log_color "$GREEN" "$@"; }

fail() {
  log_error "FEHLER: $*"
  exit 1
}

on_error() {
  local exit_code=$?
  log_error "FEHLER: Schritt in Zeile ${BASH_LINENO[0]} fehlgeschlagen (Exit-Code ${exit_code})."
  if (( service_stopped )); then
    log_error "Der Dienst $SERVICE ist gestoppt und wurde NICHT neu gestartet."
  fi
  if [[ -n "$previous_commit" ]]; then
    log_error "Vorheriger Stand: ${previous_commit:0:12}. Zurück mit:"
    log_error "  cd $APP_DIR && git reset --hard $previous_commit && npm ci && sudo systemctl start $SERVICE"
  fi
  if [[ -n "$backup" ]]; then
    log_error "Sicherung vor diesem Update: $backup"
    log_error "Wiederherstellung (Dienst gestoppt):  tar -C $(dirname "$data_dir") -xzf $backup"
  fi
  exit "$exit_code"
}
trap on_error ERR

# Liest KEY=Wert aus der Konfiguration, ohne sie als Shell-Code auszuführen (wie systemd:
# umschließende Anführungszeichen fallen weg; TRUST_PROXY enthält z. B. Leerzeichen).
env_value() {
  sed -n "s/^[[:space:]]*$1=//p" "$ENV_FILE" | tail -n 1 | sed 's/^"\(.*\)"$/\1/'
}

for command in git node npm sudo systemctl tar; do
  command -v "$command" >/dev/null 2>&1 || fail "Benötigtes Programm fehlt: $command"
done

[[ ${EUID} -ne 0 ]] || fail 'Bitte als Benutzer ralf starten, nicht als root.'
[[ -d "$APP_DIR" ]] || fail "Anwendungsverzeichnis fehlt: $APP_DIR"

cd "$APP_DIR"
git rev-parse --is-inside-work-tree >/dev/null 2>&1 || fail "$APP_DIR ist kein Git-Repository."

[[ -r "$ENV_FILE" ]] || fail "Konfiguration fehlt oder ist nicht lesbar: $ENV_FILE (./install.sh ausführen)."
data_dir=$(env_value DATA_DIR)
[[ "$data_dir" == /* ]] || fail "DATA_DIR in $ENV_FILE fehlt oder ist kein absoluter Pfad."
[[ "$data_dir" != "$APP_DIR"* ]] || fail "DATA_DIR darf nicht im Repository liegen."
[[ -d "$data_dir" ]] || fail "Datenablage fehlt: $data_dir (./install.sh ausführen)."
port=$(env_value PORT)
readonly port="${port:-$DEFAULT_PORT}"

node_major=$(node -p 'process.versions.node.split(".")[0]')
(( node_major >= MIN_NODE_MAJOR )) || fail "Node.js ${MIN_NODE_MAJOR} oder neuer wird benötigt, gefunden: $(node --version)"

current_branch=$(git branch --show-current)
[[ "$current_branch" == "$BRANCH" ]] || fail "Aktiver Branch ist '$current_branch', erwartet wird '$BRANCH'."

# Nur Änderungen an verfolgten Dateien blockieren; Unverfolgtes stört nicht.
if [[ -n $(git status --porcelain --untracked-files=no) ]]; then
  git status --short --untracked-files=no >&2
  fail 'Das Arbeitsverzeichnis enthält lokale Änderungen. Update wurde nicht gestartet.'
fi

# sudo: Hat install.sh die Regel /etc/sudoers.d/schichtplan-app angelegt, darf der Dienst ohne
# Passwort gestoppt und gestartet werden – dann wird nichts abgefragt (Update aus der Ferne möglich).
# Sonst das Passwort jetzt abfragen, nicht mitten im Update.
if sudo -n -l systemctl stop "$SERVICE" >/dev/null 2>&1 && sudo -n -l systemctl start "$SERVICE" >/dev/null 2>&1; then
  log "sudo ohne Passwort für $SERVICE (sudo-Regel aus install.sh)."
else
  log "Hinweis: keine sudo-Regel für $SERVICE – bitte das sudo-Passwort eingeben (einrichten: ./install.sh)."
  sudo -v
fi

previous_commit=$(git rev-parse HEAD)

log "Aktualisiere $BRANCH ..."
# Scheitert der Pull, läuft der Dienst unverändert weiter.
git pull --ff-only origin "$BRANCH" \
  || fail "git pull fehlgeschlagen ($(git remote get-url origin)). Netzwerk bzw. Zugang zu GitHub prüfen."

local_commit=$(git rev-parse HEAD)
remote_commit=$(git rev-parse "origin/$BRANCH")
[[ "$local_commit" == "$remote_commit" ]] || fail 'Lokaler Stand entspricht nach dem Pull nicht dem Remote-Branch.'
log "Git-Stand bestätigt: ${local_commit:0:12} (vorher ${previous_commit:0:12})"
# Wurde update.sh selbst aktualisiert, läuft ab hier noch die alte Fassung; die neue wirkt beim nächsten Aufruf.

# Der Dienst wird vor der Sicherung gestoppt: So sind Pläne und Historie in einem konsistenten
# Zustand, und npm ci ersetzt node_modules nicht unter dem laufenden Server.
if systemctl is-active --quiet "$SERVICE"; then
  log "Stoppe systemd-Dienst $SERVICE ..."
  sudo systemctl stop "$SERVICE"
fi
service_stopped=1

if [[ -n $(ls -A -- "$data_dir") ]]; then
  if [[ ! -w "$BACKUP_DIR" ]]; then
    sudo install -d -o "$(id -un)" -g "$(id -gn)" -m 700 "$BACKUP_DIR"
  fi
  data_name=$(basename "$data_dir")
  excludes=()
  for item in "${BACKUP_EXCLUDES[@]}"; do excludes+=("--exclude=${data_name}/${item}"); done
  backup="$BACKUP_DIR/schichtplan-$(date '+%Y%m%d-%H%M%S')-${previous_commit:0:7}.tar.gz"
  tar -C "$(dirname "$data_dir")" "${excludes[@]}" -czf "$backup" "$data_name"
  chmod 600 -- "$backup"
  log "Datenablage gesichert: $backup ($(du -h -- "$backup" | cut -f1))"
  # Nur die neuesten Sicherungen behalten.
  ls -1t -- "$BACKUP_DIR"/schichtplan-[0-9]*.tar.gz | tail -n +"$((BACKUPS_KEEP + 1))" | xargs -r rm --
else
  log "Hinweis: $data_dir ist noch leer, keine Sicherung nötig."
fi

log 'Installiere exakt die Abhängigkeiten aus package-lock.json ...'
npm ci --no-audit --no-fund

if [[ "${SKIP_TESTS:-0}" == 1 ]]; then
  log_warn 'Tests übersprungen (SKIP_TESTS=1).'
else
  # Ohne Produktivkonfiguration (env -i): Kein Test darf je die echte Datenablage berühren
  # (die Tests arbeiten in eigenen temporären Ordnern). Durchgereicht wird nur, was die
  # Farben brauchen: bestandene Tests grün, fehlgeschlagene rot.
  test_env=(PATH="$PATH" HOME="$HOME" LANG=C.UTF-8)
  if [[ -n "${TERM:-}" ]]; then test_env+=(TERM="$TERM"); fi
  if [[ -n "$RESET" ]]; then test_env+=(FORCE_COLOR=1); fi
  log 'Führe die Node-Tests aus ...'
  env -i "${test_env[@]}" npm test
  log_ok 'Tests bestanden.'
fi

log 'Prüfe Laufzeit-Abhängigkeiten auf bekannte Sicherheitslücken ...'
npm audit --omit=dev || log_warn 'WARNUNG: npm audit meldet Befunde (siehe oben). Das Update wird trotzdem fortgesetzt.'

log "Starte systemd-Dienst $SERVICE ..."
sudo systemctl start "$SERVICE"
service_stopped=0

if ! systemctl is-active --quiet "$SERVICE"; then
  systemctl status "$SERVICE" --no-pager >&2 || true
  fail "Dienst $SERVICE ist nach dem Start nicht aktiv."
fi

# /api/health antwortet ohne Anmeldung mit 200, sobald der Server läuft. Höchstens 30 s warten.
if command -v curl >/dev/null 2>&1; then
  health=''
  for _ in $(seq 1 15); do
    health=$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:${port}/api/health" || true)
    [[ "$health" == 200 ]] && break
    sleep 2
  done
  if [[ "$health" == 200 ]]; then
    log_ok "Die App antwortet auf Port $port."
  else
    log_warn "WARNUNG: /api/health auf Port $port meldet nach 30 s '${health}' statt 200 (journalctl -u $SERVICE -n 50)."
  fi
fi

systemctl status "$SERVICE" --no-pager --lines=5 || true
log_ok "Update erfolgreich abgeschlossen. $SERVICE läuft mit Commit ${local_commit:0:12}."
