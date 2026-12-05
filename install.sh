#!/usr/bin/env bash
#
# Einrichtung der Schichtplan-App (Dienstplan) auf dem Debian-LXC (einmalig, mehrfach aufrufbar):
#   1. Verzeichnisse anlegen: /var/lib/schichtplan (Daten: Nutzer, Dienstkürzel, Pläne,
#      Änderungshistorie, Sitzungen), /var/backups/schichtplan (Sicherungen), /etc/schichtplan (Konfiguration)
#   2. Konfiguration /etc/schichtplan/app.env erzeugen (eine vorhandene bleibt unverändert)
#   3. Optional: vorhandene Daten übernehmen (IMPORT_DATA=<Ordner>, z. B. der data-Ordner vom PC) –
#      nur, solange die Datenablage noch keine Nutzer hat
#   4. systemd-Dienst schichtplan-app anlegen und für den Systemstart anmelden
#   5. sudo-Regel /etc/sudoers.d/schichtplan-app: der Benutzer darf NUR den Dienst schichtplan-app
#      ohne Passwort starten, stoppen und neu starten – damit läuft ./update.sh ohne Passworteingabe
#      (auch per „ssh -t pve-node-container "cd /opt/schichtplan-app && ./update.sh"“ aus der Ferne)
#   6. Port prüfen und per UFW nur für den Reverse Proxy freigeben
#   7. ./update.sh ausführen (Sicherung, Abhängigkeiten, Tests, Start)
#   8. Ersten PDL-Admin anlegen, falls es noch keine Nutzer gibt (fragt Benutzername und Passwort)
#
# Das Skript ist mehrfach aufrufbar: vorhandene Konfiguration, Daten und Nutzer bleiben unverändert.
# Nach einem Update dieses Skripts:  cd /opt/schichtplan-app && git pull --ff-only && ./install.sh
#
# Vorher (als ralf):
#   sudo install -d -o ralf -g ralf /opt/schichtplan-app
#   git clone https://github.com/Def3nder/Schichtplan.git /opt/schichtplan-app
#   (Ist das Repository privat: Deploy-Key wie bei WebArchiv, siehe „LXC-container node.js Setup.md“,
#    Abschnitt „Zugang zu GitHub“, z. B. git@github-schichtplan:Def3nder/Schichtplan.git)
#
# Aufruf als normaler Benutzer (nicht root) aus dem Repository:  ./install.sh
# Optional:
#   PROXY_IP=192.168.1.14 PORT=3006 ./install.sh
#   IMPORT_DATA=/home/ralf/schichtplan-data ./install.sh   # Daten vom PC übernehmen (users.json, plans/ …)
#   SEED_ADMIN_USER=admin SEED_ADMIN_PASSWORD=… ./install.sh   # Admin ohne Rückfrage anlegen
#   SUDOERS=0 ./install.sh                                      # keine sudo-Regel anlegen (update.sh fragt dann nach dem Passwort)

set -Eeuo pipefail
IFS=$'\n\t'

readonly APP_DIR='/opt/schichtplan-app'
readonly SERVICE="${SERVICE:-schichtplan-app}"
readonly DEFAULT_PORT=3006
# Wurde PORT beim Aufruf ausdrücklich gesetzt, gilt er auch für eine vorhandene Konfiguration.
port_explicit="${PORT+x}"
initial_port="${PORT:-$DEFAULT_PORT}"
readonly DATA_DIR='/var/lib/schichtplan'
readonly BACKUP_DIR='/var/backups/schichtplan'
readonly CONF_DIR='/etc/schichtplan'
readonly ENV_FILE="${CONF_DIR}/app.env"
readonly DEFAULT_PROXY_IP='192.168.1.14'
readonly UNIT_FILE="/etc/systemd/system/${SERVICE}.service"
readonly SUDOERS_FILE="/etc/sudoers.d/${SERVICE}"
readonly SUDOERS="${SUDOERS:-1}"
readonly IMPORT_DATA="${IMPORT_DATA:-}"
# Daten, die aus IMPORT_DATA übernommen werden (Sitzungen und .session-secret bewusst nicht:
# auf dem Server gilt das SESSION_SECRET aus app.env, alle melden sich einmal neu an).
readonly IMPORT_ITEMS=(users.json shiftCodes.json plans audit)
readonly MIN_NODE_MAJOR=22

log() {
  printf '[%s] %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$*"
}

fail() {
  log "FEHLER: $*" >&2
  exit 1
}

on_error() {
  local exit_code=$?
  log "FEHLER: Schritt in Zeile ${BASH_LINENO[0]} fehlgeschlagen (Exit-Code ${exit_code})." >&2
  log 'Das Script ist wiederholbar: nach der Korrektur einfach erneut aufrufen.' >&2
  exit "$exit_code"
}
trap on_error ERR

# KEY=Wert aus einer systemd-Umgebungsdatei lesen (umschließende Anführungszeichen fallen weg).
env_value() {
  sed -n "s/^[[:space:]]*$1=//p" "$2" | tail -n 1 | sed 's/^"\(.*\)"$/\1/'
}

for command in git node npm sudo systemctl tar; do
  command -v "$command" >/dev/null 2>&1 || fail "Benötigtes Programm fehlt: $command"
done

[[ ${EUID} -ne 0 ]] || fail 'Bitte als normaler Benutzer (z. B. ralf) starten, nicht als root.'
[[ "$SUDOERS" =~ ^[01]$ ]] || fail 'SUDOERS muss 0 oder 1 sein.'
[[ -d "$APP_DIR/.git" ]] || fail "Kein Git-Repository unter $APP_DIR (siehe Kopf dieses Skripts)."
[[ -x "$APP_DIR/update.sh" ]] || fail "$APP_DIR/update.sh fehlt oder ist nicht ausführbar (chmod +x update.sh)."
[[ -d /run/systemd/system ]] || fail 'systemd ist auf diesem System nicht aktiv.'
[[ "$initial_port" =~ ^[0-9]+$ ]] || fail "Ungültiger Port: $initial_port"
if [[ -n "$IMPORT_DATA" ]]; then
  [[ -d "$IMPORT_DATA" ]] || fail "IMPORT_DATA=$IMPORT_DATA ist kein Verzeichnis."
  [[ -f "$IMPORT_DATA/users.json" ]] || fail "$IMPORT_DATA/users.json fehlt – ist das der data-Ordner der App?"
fi

run_user=$(id -un)
run_group=$(id -gn)
node_major=$(node -p 'process.versions.node.split(".")[0]')
(( node_major >= MIN_NODE_MAJOR )) || fail "Node.js ${MIN_NODE_MAJOR} oder neuer wird benötigt, gefunden: $(node --version)"
node_bin=$(readlink -f "$(command -v node)")
# Die Unit macht /home schreibgeschützt; ein per nvm installiertes Node ist dafür ungeeignet.
[[ "$node_bin" != /home/* ]] || fail "Node liegt unter $node_bin (nvm?). Bitte ein System-Node (/usr/bin/node) installieren."

cd "$APP_DIR"

proxy_ip="${PROXY_IP-}"
if [[ -z "${PROXY_IP+x}" ]]; then
  if [[ -t 0 ]]; then
    read -r -p "IP-Adresse des Reverse Proxys für die UFW-Freigabe des App-Ports ('-' = keine Regel) [$DEFAULT_PROXY_IP]: " proxy_ip
  fi
  proxy_ip="${proxy_ip:-$DEFAULT_PROXY_IP}"
fi
[[ "$proxy_ip" == '-' ]] && proxy_ip=''
if [[ -n "$proxy_ip" && ! "$proxy_ip" =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}(/[0-9]{1,2})?$ ]]; then
  fail "Ungültige IP-Adresse für den Reverse Proxy: $proxy_ip"
fi

# Sudo-Passwort jetzt abfragen, nicht mitten im Ablauf.
sudo -v

# --- Verzeichnisse --------------------------------------------------------
log "Lege $DATA_DIR, $BACKUP_DIR und $CONF_DIR an ..."
sudo install -d -o "$run_user" -g "$run_group" -m 750 "$DATA_DIR"
sudo install -d -o "$run_user" -g "$run_group" -m 700 "$BACKUP_DIR"
sudo install -d -o root -g "$run_group" -m 750 "$CONF_DIR"

# --- Konfiguration --------------------------------------------------------
# Außerhalb des Repositorys; systemd lädt sie per EnvironmentFile, update.sh liest dieselbe Datei
# (deshalb für die Gruppe lesbar).
if [[ ! -f "$ENV_FILE" ]]; then
  log 'Erzeuge ein neues SESSION_SECRET ...'
  session_secret=$(node -e 'process.stdout.write(require("crypto").randomBytes(32).toString("hex"))')
  if [[ -n "$proxy_ip" ]]; then
    trust_proxy_line="TRUST_PROXY=\"loopback, ${proxy_ip}\""
  else
    trust_proxy_line='# TRUST_PROXY="loopback, 192.168.1.14"'
  fi
  log "Erzeuge $ENV_FILE ..."
  sudo install -o root -g "$run_group" -m 640 /dev/null "$ENV_FILE"
  # Über stdin, damit das Secret nicht in der Prozessliste erscheint.
  sudo tee "$ENV_FILE" >/dev/null <<EOF
# Von install.sh erzeugt. Änderungen wirken nach: sudo systemctl restart ${SERVICE}
# Werte mit Leerzeichen in "..." setzen; update.sh liest die Datei auch.
NODE_ENV=production
PORT=${initial_port}
# Daten: Nutzer, Dienstkürzel, Pläne (plans/), Änderungshistorie (audit/), Sitzungen (sessions/)
DATA_DIR=${DATA_DIR}
# Mindestens 32 Zeichen; ein neues Secret meldet alle Nutzer ab.
SESSION_SECRET=${session_secret}
# Vertrauenswürdige Reverse Proxys (für HTTPS-Erkennung, Secure-Cookie und Login-Sperre je IP)
${trust_proxy_line}
# Sitzungsdauer ohne Aktivität in Stunden, Login-Versuche je 15 Minuten und IP
SESSION_MAX_AGE_HOURS=12
LOGIN_RATE_LIMIT=10
EOF
  unset session_secret
else
  log "$ENV_FILE existiert bereits."
  configured_port=$(env_value PORT "$ENV_FILE")
  if [[ -z "$configured_port" ]]; then
    log "Ergänze PORT=${initial_port} in $ENV_FILE ..."
    printf 'PORT=%s\n' "$initial_port" | sudo tee -a "$ENV_FILE" >/dev/null
  elif [[ "$configured_port" != "$initial_port" ]]; then
    if [[ -n "$port_explicit" ]]; then
      log "Ändere den Port in $ENV_FILE: ${configured_port} -> ${initial_port} ..."
      sudo sed -i "s/^PORT=.*/PORT=${initial_port}/" "$ENV_FILE"
    else
      log "Behalte den eingetragenen Port ${configured_port} (ändern: PORT=... ./install.sh)."
    fi
  fi
fi
[[ "$(env_value DATA_DIR "$ENV_FILE")" == "$DATA_DIR" ]] || fail "$ENV_FILE muss DATA_DIR=$DATA_DIR enthalten."
secret=$(env_value SESSION_SECRET "$ENV_FILE")
(( ${#secret} >= 32 )) || fail "$ENV_FILE enthält kein SESSION_SECRET mit mindestens 32 Zeichen."
unset secret
service_port=$(env_value PORT "$ENV_FILE")
[[ "$service_port" =~ ^[0-9]+$ ]] || fail "$ENV_FILE enthält keinen gültigen PORT."

# --- Daten übernehmen (optional) -------------------------------------------
if [[ -n "$IMPORT_DATA" ]]; then
  if [[ -f "$DATA_DIR/users.json" ]]; then
    log "Hinweis: $DATA_DIR enthält bereits Nutzer – IMPORT_DATA wird nicht übernommen (nichts überschrieben)."
  else
    log "Übernehme Daten aus $IMPORT_DATA nach $DATA_DIR ..."
    for item in "${IMPORT_ITEMS[@]}"; do
      origin="$IMPORT_DATA/$item"
      [[ -e "$origin" ]] || continue
      [[ -r "$origin" ]] || fail "$origin ist für $run_user nicht lesbar."
      rm -rf -- "${DATA_DIR:?}/$item"
      cp -a -- "$origin" "$DATA_DIR/$item"
      log "  übernommen: $item"
    done
    # Windows-Kopien bringen oft fremde Rechte mit: Eigentümer und Rechte angleichen.
    chown -R "$run_user:$run_group" -- "$DATA_DIR" 2>/dev/null || sudo chown -R "$run_user:$run_group" -- "$DATA_DIR"
    chmod -R u+rwX,g+rX,o-rwx -- "$DATA_DIR"
  fi
fi

# --- systemd-Dienst -------------------------------------------------------
log "Schreibe $UNIT_FILE ..."
unit=$(cat <<EOF
[Unit]
Description=Schichtplan - Dienstplan-App
After=network.target

[Service]
Type=simple
User=${run_user}
Group=${run_group}
WorkingDirectory=${APP_DIR}
EnvironmentFile=${ENV_FILE}
ExecStart=${node_bin} ${APP_DIR}/src/server.js
Restart=on-failure
RestartSec=5
TimeoutStopSec=20

# Einschränkungen: kein Rechtezuwachs, eigenes /tmp, Dateisystem schreibgeschützt.
# Schreiben darf der Dienst nur in die Datenablage; das App-Verzeichnis bleibt schreibgeschützt.
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=read-only
ReadWritePaths=${DATA_DIR}

[Install]
WantedBy=multi-user.target
EOF
)
if [[ -f "$UNIT_FILE" ]] && [[ "$(cat "$UNIT_FILE")" == "$unit" ]]; then
  log 'Die Dienstdatei ist bereits aktuell.'
else
  printf '%s\n' "$unit" | sudo tee "$UNIT_FILE" >/dev/null
  sudo chmod 644 "$UNIT_FILE"
fi
sudo systemctl daemon-reload
sudo systemctl enable "$SERVICE"
log "Dienst $SERVICE ist für den Systemstart angemeldet."

# --- sudo ohne Passwort, nur für den Dienst -------------------------------
# update.sh muss den Dienst stoppen und starten. Diese Regel erlaubt genau das (und nichts sonst)
# ohne Passwort, damit Updates auch aus der Ferne ohne Eingabe durchlaufen.
if [[ "$SUDOERS" == 1 ]]; then
  systemctl_bin=$(readlink -f "$(command -v systemctl)")
  # Debian (usrmerge): /bin/systemctl und /usr/bin/systemctl sind dieselbe Datei; sudo meldet sie
  # über secure_path als /usr/bin/systemctl. Beide Pfade erlauben, damit die Regel sicher greift.
  sudoers_bins=()
  for bin in "$systemctl_bin" /usr/bin/systemctl /bin/systemctl; do
    if [[ ! -x "$bin" ]]; then continue; fi
    seen=0
    for known in "${sudoers_bins[@]}"; do
      if [[ "$known" == "$bin" ]]; then seen=1; fi
    done
    if (( ! seen )); then sudoers_bins+=("$bin"); fi
  done
  sudoers_cmds=()
  for bin in "${sudoers_bins[@]}"; do
    for action in start stop restart; do
      sudoers_cmds+=("${bin} ${action} ${SERVICE}")
    done
  done
  (( ${#sudoers_cmds[@]} )) || fail 'systemctl nicht gefunden – sudo-Regel kann nicht angelegt werden.'
  sudoers_content="# Von install.sh erzeugt: ${run_user} darf den Dienst ${SERVICE} ohne Passwort steuern (für update.sh).
# Entfernen:  sudo rm ${SUDOERS_FILE}
${run_user} ALL=(root) NOPASSWD: $(IFS=','; printf '%s' "${sudoers_cmds[*]}" | sed 's/,/, /g')"
  if sudo test -f "$SUDOERS_FILE" && [[ "$(sudo cat "$SUDOERS_FILE")" == "$sudoers_content" ]]; then
    log "sudo-Regel $SUDOERS_FILE ist bereits aktuell."
  else
    sudoers_tmp=$(mktemp)
    printf '%s\n' "$sudoers_content" > "$sudoers_tmp"
    # Erst prüfen, dann installieren: eine fehlerhafte Datei in sudoers.d würde sudo komplett sperren.
    if ! sudo visudo -cqf "$sudoers_tmp"; then
      rm -f -- "$sudoers_tmp"
      fail 'Die erzeugte sudo-Regel ist ungültig und wurde NICHT installiert.'
    fi
    sudo install -o root -g root -m 440 "$sudoers_tmp" "$SUDOERS_FILE"
    rm -f -- "$sudoers_tmp"
    log "sudo-Regel angelegt: $SUDOERS_FILE ($run_user darf $SERVICE ohne Passwort starten/stoppen)."
  fi
else
  log "Keine sudo-Regel (SUDOERS=0): update.sh fragt nach dem sudo-Passwort."
fi

# --- Port und Firewall ----------------------------------------------------
if ! sudo systemctl is-active --quiet "$SERVICE" && command -v ss >/dev/null 2>&1; then
  if [[ -n $(ss -ltnH "sport = :${service_port}") ]]; then
    # Mit sudo zeigt ss auch Programme anderer Benutzer.
    sudo ss -ltnp "sport = :${service_port}" >&2 || true
    fail "Port $service_port wird bereits von einem anderen Programm benutzt (siehe oben). Anderen Port wählen: PORT=... ./install.sh"
  fi
fi

if [[ -n "$proxy_ip" ]]; then
  # ufw liegt in /usr/sbin, das für normale Benutzer nicht im PATH steht; sudo findet es.
  if sudo sh -c 'command -v ufw' >/dev/null 2>&1; then
    log "Gebe Port $service_port per UFW nur für $proxy_ip frei ..."
    sudo ufw allow from "$proxy_ip" to any port "$service_port" proto tcp
    if sudo ufw status | grep -Eq "^${service_port}(/tcp)?[[:space:]]+ALLOW[[:space:]]+Anywhere"; then
      log "WARNUNG: Es gibt eine allgemeine UFW-Regel für Port $service_port (ALLOW Anywhere). Bitte mit 'sudo ufw status numbered' prüfen und entfernen."
    fi
    sudo ufw status | grep -qi '^Status: active' || log 'Hinweis: UFW ist nicht aktiv, die Regel wirkt erst nach "sudo ufw enable" (vorher SSH freigeben: sudo ufw allow OpenSSH).'
  else
    log "Hinweis: ufw ist nicht installiert. Port $service_port bitte anderweitig auf $proxy_ip beschränken."
  fi
fi

# --- Abhängigkeiten, Tests, Start -----------------------------------------
log 'Starte update.sh (Sicherung, Abhängigkeiten, Tests, Dienststart) ...'
env SERVICE="$SERVICE" "$APP_DIR/update.sh"

# --- Erster Admin -----------------------------------------------------------
if [[ -f "$DATA_DIR/users.json" ]]; then
  log "Nutzer vorhanden ($DATA_DIR/users.json) – kein Admin angelegt."
else
  log 'Lege Standard-Dienstkürzel und den ersten PDL-Admin an ...'
  if [[ -t 0 || -n "${SEED_ADMIN_PASSWORD:-}" ]]; then
    # Läuft als ralf mit derselben Datenablage wie der Dienst; der Dienst liest neue Nutzer sofort.
    env DATA_DIR="$DATA_DIR" node "$APP_DIR/scripts/seed.js"
  else
    log "Hinweis: kein Terminal – Admin bitte anlegen mit:  DATA_DIR=$DATA_DIR node $APP_DIR/scripts/seed.js"
  fi
fi

cat <<EOF

Einrichtung abgeschlossen. Die Schichtplan-App lauscht auf Port ${service_port} (HTTP).

Testen:
  curl -s http://127.0.0.1:${service_port}/api/health     -> {"status":"ok"}
  NPMplus: Proxy Host (z. B. schichtplan.<deine-domain>) auf http://<IP-dieses-Servers>:${service_port}
  mit SSL anlegen, im Browser öffnen und mit dem eben angelegten Admin anmelden.

Konfiguration:     ${ENV_FILE}
Datenablage:       ${DATA_DIR}   (users.json, shiftCodes.json, plans/, audit/, sessions/)
Sicherungen:       ${BACKUP_DIR}
Spätere Updates:   ${APP_DIR}/update.sh
Weiterer Admin:    DATA_DIR=${DATA_DIR} node ${APP_DIR}/scripts/seed.js  (nur solange noch kein PDL existiert;
                   sonst in der App unter „Mitarbeiter“ anlegen)
Neustart:          sudo systemctl restart ${SERVICE}
Dienststatus:      sudo systemctl status ${SERVICE}
Protokoll:         journalctl -u ${SERVICE} -f
EOF
