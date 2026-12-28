#!/usr/bin/env bashio
set -euo pipefail

CONFIG_PATH="/data/options.json"
DELIMITER="${DELIMITER:-;}"
APP_DIR="${APP_DIR:-}"
RUNTIME_REVISION="2026-12-28-r39"
DEVICE_CACHE_DIR="/data/scanservjs"
BROTHER_DEB_CACHE_DIR="/data/brother-cache"
AIRSCAN_CONF="${AIRSCAN_CONF:-/etc/sane.d/airscan.conf}"

log() {
  bashio::log.info "$*"
}

warn() {
  bashio::log.warning "$*"
}

err() {
  bashio::log.error "$*"
}

log_cmd_output() {
  local label="$1"
  shift
  local output

  if output="$("$@" 2>&1)"; then
    log "${label}: ${output:-<leer>}"
  else
    warn "${label} fehlgeschlagen: ${output:-<leer>}"
  fi
}

run_with_timeout() {
  local seconds="$1"
  shift

  if command -v timeout >/dev/null 2>&1; then
    timeout --foreground "${seconds}" "$@"
  else
    "$@"
  fi
}

log_cmd_output_timeout() {
  local label="$1"
  local seconds="$2"
  shift 2
  local output=""
  local status=0

  output="$(run_with_timeout "$seconds" "$@" 2>&1)" || status=$?
  if [[ "$status" -eq 0 ]]; then
    log "${label}: ${output:-<leer>}"
    return 0
  fi

  if [[ "$status" -eq 124 ]]; then
    warn "${label} Timeout nach ${seconds}s: ${output:-<leer>}"
  else
    warn "${label} fehlgeschlagen: ${output:-<leer>}"
  fi
}

# Alle Addon-Optionen einmal einlesen (ein jq-Aufruf statt einem je Option).
declare -gA OPTIONS=()
load_options() {
  local assignments
  assignments="$(jq -r 'to_entries[] | select(.value != null) | @sh "OPTIONS[\(.key)]=\(.value | tostring)"' "${CONFIG_PATH}")" || return 1
  OPTIONS=()
  eval "${assignments}"
}

# opt <name> [standard]: Wert der Option. Der Standard gilt nur, wenn die Option
# fehlt (oder null ist); ein gesetztes false bleibt false.
opt() {
  printf '%s\n' "${OPTIONS[$1]-${2:-}}"
}

route_interface_for_ip() {
  local ip="$1"
  # "|| true": ohne Route (Netz noch nicht da, Hostname) darf der Start nicht abbrechen.
  { ip route get "$ip" 2>/dev/null || true; } | awk '{for (i=1; i<=NF; i++) if ($i=="dev") {print $(i+1); exit}}'
}

route_source_for_ip() {
  local ip="$1"
  { ip route get "$ip" 2>/dev/null || true; } | awk '{for (i=1; i<=NF; i++) if ($i=="src") {print $(i+1); exit}}'
}

normalize_brother_model() {
  local model="$1"
  case "$model" in
    MFC-L2710DW|MFC-L2710DN|MFC-L2712DN)
      printf "MFC-L2700DW\n"
      ;;
    *)
      printf "%s\n" "$model"
      ;;
  esac
}

detect_app_dir() {
  local candidate

  if [[ -n "${APP_DIR}" && -f "${APP_DIR}/server/server.js" ]]; then
    printf "%s\n" "${APP_DIR}"
    return 0
  fi

  for candidate in /usr/lib/scanservjs /app; do
    if [[ -f "${candidate}/server/server.js" ]]; then
      printf "%s\n" "${candidate}"
      return 0
    fi
  done

  return 1
}

ensure_airscan_config() {
  local file="${AIRSCAN_CONF}"
  touch "$file"
  grep -Fqx "[devices]" "$file" || printf "[devices]\n" >> "$file"
}

# Traegt eine Zeile direkt unter [devices] ein. Am Dateiende stuende sie im
# letzten Abschnitt ([blacklist]) und airscan wuerde sie nicht als Geraet lesen.
add_airscan_device() {
  local line="$1"
  local file="${AIRSCAN_CONF}"
  local tmp

  tmp="$(mktemp)" || return 1
  LINE="$line" awk '
    $0 == ENVIRON["LINE"] { next }
    { print }
    $0 == "[devices]" && !done { print ENVIRON["LINE"]; done = 1 }
  ' "$file" > "$tmp" && cat "$tmp" > "$file"
  rm -f "$tmp"
}

ensure_generic_airscan_fallbacks() {
  local ip="$1"

  [[ -n "$ip" && "$ip" != "null" ]] || return 0

  ensure_airscan_config
  add_airscan_device "Generic eSCL = http://${ip}/eSCL, eSCL"
  add_airscan_device "Generic WSD = http://${ip}/WebServices/ScannerService, WSD"
}

ensure_snmp_runtime_dirs() {
  local cert_dir="/var/lib/snmp/cert_indexes"
  mkdir -p "${cert_dir}" 2>/dev/null || true
}

resolve_copy_scans_to() {
  local mode="$1"
  local custom_path="$2"
  local paperless_path="/share/paperless/consume"

  case "$mode" in
    auto|"")
      if [[ -d "$paperless_path" ]]; then
        printf "%s\n" "$paperless_path"
      else
        printf "%s\n" "$custom_path"
      fi
      ;;
    paperless)
      printf "%s\n" "$paperless_path"
      ;;
    custom)
      printf "%s\n" "$custom_path"
      ;;
    *)
      warn "Unbekannter copy_scans_to_mode=${mode}; verwende custom."
      printf "%s\n" "$custom_path"
      ;;
  esac
}

split_delim_lines() {
  # printf mit Zeilenende: "read" verwirft sonst den letzten (oder einzigen) Eintrag.
  printf "%s\n" "$1" | tr "${DELIMITER}" '\n' | sed -E 's/^[[:space:]]+//; s/[[:space:]]+$//; /^$/d'
}

# Brother-IDs enthalten selbst ein Semikolon (brother4:net1;dev0). Stehen sie in
# DEVICES neben anderen Geraeten, zerlegt scanservjs sie am DELIMITER. Dann auf
# '|' umstellen. Erst aufrufen, wenn alle Listen-Optionen gelesen sind.
protect_brother_devices() {
  [[ "${DELIMITER}" == ";" && "${DEVICES:-}" =~ brother[0-9]+:net[0-9]+\;dev[0-9]+ ]] || return 0
  DEVICES="$(printf '%s' "${DEVICES}" \
    | sed -E 's/(brother[0-9]+:net[0-9]+);(dev[0-9]+)/\1\x01\2/g' | tr ';\001' '|;')"
  DELIMITER="|"
  export DELIMITER
  log "Geraeteliste mit Trennzeichen '|': ${DEVICES}"
}

join_delim_lines() {
  local first="true"
  local line

  while IFS= read -r line; do
    [[ -n "$line" ]] || continue
    if [[ "$first" == "true" ]]; then
      printf "%s" "$line"
      first="false"
    else
      printf "%s%s" "${DELIMITER}" "$line"
    fi
  done
}

ensure_line() {
  local line="$1"
  local file="$2"

  touch "$file"
  grep -Fxq "$line" "$file" || echo "$line" >> "$file"
}

pad_ip() {
  local ip="$1"
  local a b c d
  IFS='.' read -r a b c d <<<"$ip"
  printf "%03d.%03d.%03d.%03d" "$a" "$b" "$c" "$d"
}

brsane_supports_q() {
  command -v brsaneconfig4 >/dev/null 2>&1 || return 1
  local help_out
  help_out="$(brsaneconfig4 --help 2>/dev/null)" || return 1
  grep -q -- ' -q' <<<"$help_out"
}

brother_cfg_file() {
  echo "/etc/opt/brother/scanner/brscan4/brsanenetdevice4.cfg"
}

brother_button_template_dir() {
  echo "/opt/scanservjs-brother-skey"
}

brother_button_target_dir() {
  echo "/opt/brother/scanner/brscan-skey/script"
}

first_delim_item() {
  split_delim_lines "$1" | sed -n '1p'
}

first_device_item() {
  local value="$1"
  local match=""

  match="$(printf "%s\n" "$value" | grep -Eo 'brother[0-9]+:net[0-9]+;dev[0-9]+' | head -n 1 || true)"
  if [[ -n "$match" ]]; then
    printf "%s\n" "$match"
    return 0
  fi

  first_delim_item "$value"
}

write_shell_var() {
  local name="$1"
  local value="$2"

  printf '%s=%q\n' "$name" "$value"
}

warmup_brother_device() {
  local device="$1"
  local attempts=0

  [[ -n "$device" && "$device" != "null" ]] || return 0
  command -v scanimage >/dev/null 2>&1 || return 0

  while (( attempts < 2 )); do
    if run_with_timeout 12 scanimage -A -d "$device" >/tmp/brother-device-warmup.log 2>&1; then
      log "Brother Device-Warmup erfolgreich: ${device}"
      return 0
    fi
    attempts=$((attempts + 1))
    sleep 1
  done

  warn "Brother Device-Warmup fehlgeschlagen: $(cat /tmp/brother-device-warmup.log 2>/dev/null || printf '<leer>')"
  return 0
}

configure_scanimage_discovery() {
  local ignore="$1"

  if [[ "$ignore" == "true" ]]; then
    export SCANIMAGE_LIST_IGNORE="true"
    log "scanservjs Discovery: scanimage -L deaktiviert"
  else
    unset SCANIMAGE_LIST_IGNORE
    log "scanservjs Discovery: scanimage -L aktiviert"
  fi
}

discover_brother_device_ids() {
  {
    command -v brscan-skey >/dev/null 2>&1 && run_with_timeout 5 brscan-skey -l 2>/dev/null || true
    command -v brsaneconfig4 >/dev/null 2>&1 && run_with_timeout 5 brsaneconfig4 -q 2>/dev/null || true
  } | grep -Eo 'brother[0-9]+:net[0-9]+;dev[0-9]+' | awk '!seen[$0]++' || true
}

# Gibt die erste antwortende Brother-ID aus und hoert dann auf zu suchen.
probe_brother_device_id() {
  local net_idx dev_idx candidate
  local output

  command -v scanimage >/dev/null 2>&1 || return 0

  for net_idx in 1 2 3 4; do
    for dev_idx in 0 1; do
      candidate="brother4:net${net_idx};dev${dev_idx}"
      if output="$(run_with_timeout 8 scanimage -A -d "$candidate" 2>&1)" && grep -Fq "All options specific to device" <<<"$output"; then
        printf "%s\n" "$candidate"
        return 0
      fi
    done
  done
}

ensure_brother_sane_links() {
  local src_dirs=("/usr/lib64/sane" "/opt/brother/scanner/brscan4")
  local dst_dirs=("/usr/lib/x86_64-linux-gnu/sane" "/usr/lib64/sane")
  local src_dir dst_dir
  local target
  local linked="false"

  for src_dir in "${src_dirs[@]}"; do
    [[ -d "$src_dir" ]] || continue
    for dst_dir in "${dst_dirs[@]}"; do
      [[ -d "$dst_dir" ]] || continue
      shopt -s nullglob
      for lib in "$src_dir"/libsane-brother*.so*; do
        target="$dst_dir/$(basename "$lib")"
        if [[ "$lib" == "$target" ]] || [[ -e "$target" && "$lib" -ef "$target" ]]; then
          continue
        fi
        ln -sf "$lib" "$target"
        linked="true"
      done
      shopt -u nullglob
    done
  done

  if [[ "$linked" == "true" ]]; then
    log "Brother libsane Links aktualisiert"
  fi
}

setup_brother_library_paths() {
  local base="${LD_LIBRARY_PATH:-}"
  local extras="/opt/brother/scanner/brscan4:/usr/lib64:/usr/lib64/sane:/usr/lib/x86_64-linux-gnu/sane"

  if [[ -n "$base" ]]; then
    export LD_LIBRARY_PATH="${extras}:${base}"
  else
    export LD_LIBRARY_PATH="${extras}"
  fi
  log "LD_LIBRARY_PATH fuer Brother gesetzt"
}

install_brother_button_scripts() {
  local src_dir dst_dir file

  src_dir="$(brother_button_template_dir)"
  dst_dir="$(brother_button_target_dir)"

  if [[ ! -d "$src_dir" ]]; then
    warn "Brother Button-Skriptquelle fehlt: ${src_dir}"
    return 0
  fi

  mkdir -p "$dst_dir"
  shopt -s nullglob
  for file in "$src_dir"/*.sh; do
    install -m 0755 "$file" "${dst_dir}/$(basename "$file")"
  done
  shopt -u nullglob

  log "Brother Button-Skripte installiert: ${dst_dir}"
}

# true, wenn die Suche das Geraet gerade erfolgreich abgefragt hat.
BROTHER_DEVICE_PROBED="false"

write_brother_button_env() {
  local scanner_name="$1"
  local env_file default_device output_dir app_dir_detected

  env_file="$(brother_button_target_dir)/scanservjs.env"
  mkdir -p "$(dirname "$env_file")"

  default_device="$(first_device_item "${DEVICES:-}")"
  if [[ -z "$default_device" ]]; then
    default_device="$(discover_brother_device_ids | head -n 1 || true)"
  fi
  if [[ -z "$default_device" ]]; then
    default_device="$(probe_brother_device_id)"
    [[ -z "$default_device" ]] || BROTHER_DEVICE_PROBED="true"
  fi

  output_dir="/data/output"
  if is_set "${SCANSERVJS_OUTPUT_DIR:-}"; then
    output_dir="${SCANSERVJS_OUTPUT_DIR}"
  elif app_dir_detected="$(detect_app_dir 2>/dev/null)"; then
    output_dir="${app_dir_detected}/data/output"
  fi
  if [[ -n "${BROTHER_BUTTON_OUTPUT_DIR_OVERRIDE:-}" && "${BROTHER_BUTTON_OUTPUT_DIR_OVERRIDE}" != "null" ]]; then
    output_dir="${BROTHER_BUTTON_OUTPUT_DIR_OVERRIDE}"
  fi

  {
    write_shell_var "COPY_SCANS_TO" "${COPY_SCANS_TO:-}"
    write_shell_var "BROTHER_BUTTON_OUTPUT_DIR" "${output_dir}"
    write_shell_var "BROTHER_SCAN_SOURCE" "${BROTHER_SCAN_SOURCE:-ADF}"
    write_shell_var "BROTHER_BUTTON_DEFAULT_RESOLUTION" "${BROTHER_BUTTON_DEFAULT_RESOLUTION:-300}"
    write_shell_var "BROTHER_BUTTON_SCAN_FORMAT" "${BROTHER_BUTTON_SCAN_FORMAT:-jpeg}"
    write_shell_var "BROTHER_IMAGE_OUTPUT_FORMAT" "${BROTHER_IMAGE_OUTPUT_FORMAT:-jpg}"
    write_shell_var "BROTHER_OCR_OUTPUT_FORMAT" "${BROTHER_OCR_OUTPUT_FORMAT:-pdf}"
    write_shell_var "BROTHER_COPY_FILE_TO_TARGET" "${BROTHER_COPY_FILE_TO_TARGET:-true}"
    write_shell_var "BROTHER_COPY_EMAIL_TO_TARGET" "${BROTHER_COPY_EMAIL_TO_TARGET:-true}"
    write_shell_var "BROTHER_COPY_IMAGE_TO_TARGET" "${BROTHER_COPY_IMAGE_TO_TARGET:-false}"
    write_shell_var "BROTHER_COPY_OCR_TO_TARGET" "${BROTHER_COPY_OCR_TO_TARGET:-false}"
    write_shell_var "BROTHER_BUTTON_SCAN_ARGS_FILE" "${BROTHER_BUTTON_SCAN_ARGS_FILE:-}"
    write_shell_var "BROTHER_BUTTON_SCAN_ARGS_EMAIL" "${BROTHER_BUTTON_SCAN_ARGS_EMAIL:-}"
    write_shell_var "BROTHER_TRIGGER_IMAGE_WEBHOOK_ID" "${BROTHER_TRIGGER_IMAGE_WEBHOOK_ID:-}"
    write_shell_var "BROTHER_TRIGGER_OCR_WEBHOOK_ID" "${BROTHER_TRIGGER_OCR_WEBHOOK_ID:-}"
    write_shell_var "BROTHER_DEFAULT_DEVICE" "${default_device}"
    write_shell_var "BROTHER_SCANNER_NAME" "${scanner_name}"
    write_shell_var "SUPERVISOR_TOKEN" "${SUPERVISOR_TOKEN:-}"
    write_shell_var "DATENFRESSER_ENABLED" "${DATENFRESSER_ENABLED:-false}"
    write_shell_var "DATENFRESSER_INBOX" "${DATENFRESSER_INBOX:-}"
  } > "$env_file"

  chmod 600 "$env_file"
  mkdir -p "${output_dir}" 2>/dev/null || true
  BROTHER_DEFAULT_DEVICE_RESOLVED="${default_device}"
  export BROTHER_DEFAULT_DEVICE_RESOLVED
  log "Brother Button-Umgebung geschrieben: ${env_file} (output=${output_dir})"
}

brother_is_registered() {
  local name="$1"
  local model="$2"
  local ip="$3"
  local nodename="$4"
  local cfg

  if brsane_supports_q; then
    local qout
    qout="$(brsaneconfig4 -q 2>/dev/null || true)"
    if [[ -n "$ip" && "$ip" != "null" ]] && grep -Fq "$name" <<<"$qout" && grep -Fq "$ip" <<<"$qout"; then
      return 0
    fi
    if [[ -n "$nodename" && "$nodename" != "null" ]] && grep -Fq "$name" <<<"$qout" && grep -Fq "$nodename" <<<"$qout"; then
      return 0
    fi
  fi

  cfg="$(brother_cfg_file)"
  [[ -f "$cfg" ]] || return 1

  if [[ -n "$ip" && "$ip" != "null" ]]; then
    local ip_padded
    ip_padded="$(pad_ip "$ip")"
    if grep -Eq "DEVICE=${name}[[:space:]]*," "$cfg" \
      && grep -Eq "IP-ADDRESS=${ip_padded}$" "$cfg" \
      && { [[ -z "$model" || "$model" == "null" ]] || grep -Fq "\"${model}\"" "$cfg"; }; then
      return 0
    fi
  fi

  if [[ -n "$nodename" && "$nodename" != "null" ]] && grep -Fq "$nodename" "$cfg" && grep -Eq "DEVICE=${name}[[:space:]]*," "$cfg"; then
    return 0
  fi

  return 1
}

resolve_brother_registered_ip() {
  local name="$1"
  local qout line

  command -v brsaneconfig4 >/dev/null 2>&1 || return 1
  qout="$(brsaneconfig4 -q 2>/dev/null || true)"

  while IFS= read -r line; do
    [[ -n "$name" && "$line" == *"$name"* ]] || continue
    if [[ "$line" =~ \[[[:space:]]*([0-9.]+)\] ]]; then
      printf "%s\n" "${BASH_REMATCH[1]}"
      return 0
    fi
  done <<<"$qout"

  return 1
}

# true, wenn das Paket vollstaendig lesbar ist (kein abgebrochener Download).
deb_ok() {
  [[ -s "$1" ]] && dpkg-deb --fsys-tarfile "$1" >/dev/null 2>&1
}

# Laedt ein .deb und legt nur ein vollstaendiges Paket im Zwischenspeicher ab.
download_deb() {
  local url="$1"
  local target="$2"
  local cache="${3:-}"

  if ! curl -fL --retry 3 --retry-delay 2 -o "$target" "$url"; then
    warn "Download fehlgeschlagen: ${url}"
    rm -f "$target"
    return 1
  fi
  if ! deb_ok "$target"; then
    warn "Download ist kein vollstaendiges .deb Paket: ${url}"
    rm -f "$target"
    return 1
  fi
  if [[ -n "$cache" ]]; then
    { cp -f "$target" "${cache}.part" && mv -f "${cache}.part" "$cache"; } 2>/dev/null || true
  fi
}

# Wird mit "|| err" aufgerufen: set -e gilt darin nicht, jeder Fehler braucht
# deshalb ein eigenes "return 1".
install_brscan4() {
  local accept="$1"
  local source="$2"
  local url="$3"
  local sha="$4"
  local local_path="$5"
  local deb="/tmp/brscan4.amd64.deb"
  local skey_deb="/tmp/brscan-skey.amd64.deb"
  local skey_url_legacy="https://download.brother.com/welcome/dlf006652/brscan-skey-0.3.2-0.amd64.deb"
  local skey_url_current="https://download.brother.com/pub/com/linux/linux/packages/brscan-skey-0.3.2-0.amd64.deb"
  local has_brscan4="false"
  local has_skey="false"

  if dpkg -s brscan4 >/dev/null 2>&1 || command -v brsaneconfig4 >/dev/null 2>&1; then
    has_brscan4="true"
  fi
  if dpkg -s brscan-skey >/dev/null 2>&1 || command -v brscan-skey >/dev/null 2>&1; then
    has_skey="true"
  fi

  if [[ "$accept" != "true" ]]; then
    warn "brother_enable=true, aber brother_accept_eula=false - Treiberinstallation uebersprungen."
    return 0
  fi

  if [[ "$has_brscan4" == "true" && "$has_skey" == "true" ]]; then
    log "brscan4 und brscan-skey scheinen bereits installiert - skip."
    ensure_line "brother4" "/etc/sane.d/dll.conf"
    return 0
  fi

  if [[ "$(id -u)" != "0" ]]; then
    err "brscan4 Installation erfordert root im Container."
    return 1
  fi

  log "Installiere brscan4 - Quelle: ${source}"
  # curl/ca-certificates sind im Image (Dockerfile); kein apt-get update noetig.
  # Heruntergeladene Pakete landen in ${BROTHER_DEB_CACHE_DIR}, damit nicht
  # jeder Addon-Start erneut bei Brother laedt.
  local cache_brscan4="${BROTHER_DEB_CACHE_DIR}/brscan4.amd64.deb"
  local cache_skey="${BROTHER_DEB_CACHE_DIR}/brscan-skey.amd64.deb"
  local dpkg_failed="false"
  mkdir -p "${BROTHER_DEB_CACHE_DIR}" 2>/dev/null || true

  if [[ "$has_brscan4" != "true" ]]; then
    if [[ "$source" == "auto" ]] && deb_ok "$cache_brscan4"; then
      log "brscan4 aus Cache: ${cache_brscan4}"
      cp -f "$cache_brscan4" "$deb" || return 1
    elif [[ "$source" == "local" ]]; then
      if [[ -z "$local_path" || "$local_path" == "null" || ! -f "$local_path" ]]; then
        err "Lokale .deb Datei fehlt: ${local_path}"
        return 1
      fi
      cp -f "$local_path" "$deb" || return 1
    elif [[ "$source" == "url" ]]; then
      if [[ -z "$url" || "$url" == "null" ]]; then
        err "brother_driver_source=url, aber brother_driver_url ist leer."
        return 1
      fi
      download_deb "$url" "$deb" || return 1
    else
      local lnk debname
      lnk="$(curl -fsSL "https://download.brother.com/pub/com/linux/linux/infs/brscan4.lnk")"
      debname="$(printf "%s" "$lnk" | tr ' ' '\n' | grep '^DEB64=' | cut -d= -f2)"
      if [[ -z "$debname" ]]; then
        err "Konnte DEB64 aus brscan4.lnk nicht parsen."
        return 1
      fi
      download_deb "https://download.brother.com/pub/com/linux/linux/packages/${debname}" "$deb" "$cache_brscan4" || return 1
    fi

    if [[ -n "$sha" && "$sha" != "null" ]]; then
      log "Pruefe SHA256 fuer brscan4 Paket"
      if ! echo "${sha}  ${deb}" | sha256sum -c -; then
        err "SHA256 stimmt nicht mit brother_driver_sha256 ueberein - brscan4 wird nicht installiert."
        rm -f "$deb" "$cache_brscan4"
        return 1
      fi
    fi

    dpkg -i "$deb" || dpkg_failed="true"
  else
    log "brscan4 bereits vorhanden - nur brscan-skey Pruefung."
  fi

  if [[ "$has_skey" != "true" ]]; then
    if deb_ok "$cache_skey"; then
      log "brscan-skey aus Cache: ${cache_skey}"
      cp -f "$cache_skey" "$skey_deb"
    elif ! download_deb "$skey_url_current" "$skey_deb" "$cache_skey"; then
      warn "Aktuelle brscan-skey URL fehlgeschlagen, versuche Legacy URL"
      download_deb "$skey_url_legacy" "$skey_deb" "$cache_skey" || true
    fi
    if [[ -s "$skey_deb" ]]; then
      dpkg -i "$skey_deb" || dpkg_failed="true"
    else
      # Scannen geht auch ohne brscan-skey, nur die Tasten am Geraet nicht.
      err "brscan-skey nicht ladbar - Scan-Tasten am Geraet ohne Funktion bis zum naechsten Start"
    fi
  fi

  if [[ "$dpkg_failed" == "true" ]]; then
    log "dpkg meldet fehlende Abhaengigkeiten - apt-get -f install"
    apt-get update
    apt-get -y -f install
    apt-get clean
    rm -rf /var/lib/apt/lists/*
  fi
  rm -f "$deb"
  rm -f "$skey_deb"
  ensure_line "brother4" "/etc/sane.d/dll.conf"
  ensure_brother_sane_links
}

configure_brscan_skey() {
  local target_ip="$1"
  local config="/opt/brother/scanner/brscan-skey/brscan-skey.config"
  local iface source_ip

  command -v brscan-skey >/dev/null 2>&1 || return 0
  [[ -f "$config" ]] || {
    warn "brscan-skey Konfiguration nicht gefunden: ${config}"
    return 0
  }

  iface="$(route_interface_for_ip "$target_ip")"
  source_ip="$(route_source_for_ip "$target_ip")"

  if [[ -z "$iface" ]]; then
    warn "Konnte Netzwerk-Interface fuer ${target_ip} nicht ermitteln."
  fi
  if [[ -z "$source_ip" ]]; then
    warn "Konnte Quell-IP fuer ${target_ip} nicht ermitteln."
  fi

  sed -i '/^eth=/d;/^ip_address=/d' "$config"
  [[ -n "$iface" ]] && printf "eth=%s\n" "$iface" >> "$config"
  [[ -n "$source_ip" ]] && printf "ip_address=%s\n" "$source_ip" >> "$config"

  log "brscan-skey config: eth=${iface:-<leer>} ip_address=${source_ip:-<leer>}"
}

# Laeuft der brscan-skey-Daemon? Ohne pgrep (procps fehlt im Image) ueber /proc.
brscan_skey_running() {
  local cmd pid_dir
  for pid_dir in /proc/[0-9]*; do
    cmd="$(tr '\0' ' ' < "${pid_dir}/cmdline" 2>/dev/null || true)"
    case "${cmd}" in
      *brscan-skey-exe*) return 0 ;;
    esac
  done
  return 1
}

start_brscan_skey() {
  local skey_bin=""
  if command -v brscan-skey >/dev/null 2>&1; then
    skey_bin="$(command -v brscan-skey)"
  elif [[ -x /opt/brother/scanner/brscan-skey/brscan-skey ]]; then
    skey_bin="/opt/brother/scanner/brscan-skey/brscan-skey"
  else
    warn "brscan-skey Binary nicht gefunden."
    return 0
  fi

  if brscan_skey_running; then
    log "brscan-skey laeuft bereits"
    return 0
  fi

  "${skey_bin}" >/tmp/brscan-skey.log 2>&1 &
  sleep 1

  if brscan_skey_running; then
    log "brscan-skey gestartet"
  else
    log "brscan-skey Prozesspruefung uneindeutig; Frontpanel-Funktion kann trotzdem verfuegbar sein"
    if [[ -s /tmp/brscan-skey.log ]]; then
      log "brscan-skey log: $(tail -n 20 /tmp/brscan-skey.log)"
    fi
  fi

  return 0
}

register_brother() {
  local do_reg="$1"
  local name="$2"
  local model="$3"
  local ip="$4"
  local nodename="$5"
  local overwrite="$6"
  local effective_model

  [[ "$do_reg" == "true" ]] || {
    log "Brother Registrierung deaktiviert"
    return 0
  }

  if ! command -v brsaneconfig4 >/dev/null 2>&1; then
    warn "brsaneconfig4 fehlt - Registrierung nicht moeglich."
    return 0
  fi

  if [[ -z "$name" || "$name" == "null" || -z "$model" || "$model" == "null" ]]; then
    err "brother_scanner_name und brother_scanner_model muessen gesetzt sein."
    return 1
  fi

  if [[ -z "$nodename" || "$nodename" == "null" ]] && [[ -z "$ip" || "$ip" == "null" ]]; then
    warn "brother_scanner_ip fehlt. Alternativ brother_scanner_nodename setzen. Brother-Registrierung wird uebersprungen."
    return 0
  fi

  effective_model="$(normalize_brother_model "$model")"
  if [[ "$effective_model" != "$model" ]]; then
    warn "Brother Modell-Mapping aktiv: ${model} -> ${effective_model}"
  fi

  if [[ "$overwrite" == "true" ]]; then
    log "overwrite=true - versuche vorhandenen Eintrag ${name} zu entfernen"
    brsaneconfig4 -r "$name" || true
  elif brother_is_registered "$name" "$effective_model" "$ip" "$nodename"; then
    log "Brother Scanner ${name} ist bereits registriert - skip."
    return 0
  fi

  if [[ -n "$nodename" && "$nodename" != "null" ]]; then
    log "Registriere Brother Scanner per nodename=${nodename}"
    brsaneconfig4 -a "name=${name}" "model=${effective_model}" "nodename=${nodename}"
  else
    log "Registriere Brother Scanner per ip=${ip}"
    brsaneconfig4 -a "name=${name}" "model=${effective_model}" "ip=${ip}"
  fi
}

is_set() {
  [[ -n "${1:-}" && "${1}" != "null" ]]
}

# Nur das brother4-Backend aktiv lassen. Jeder weitere Eintrag in dll.conf bzw.
# dll.d (net, airscan, hpaio, ...) verlaengert jedes "scanimage -L" um deren
# Netzwerk-/USB-Suche (mDNS, WSD, SNMP). Original wird einmalig gesichert.
restrict_sane_backends_to_brother() {
  local dll="/etc/sane.d/dll.conf"
  local dll_d="/etc/sane.d/dll.d"
  local disabled="/etc/sane.d/dll.d.disabled-by-addon"
  local file

  if [[ -f "$dll" && ! -f "${dll}.addon-orig" ]]; then
    cp -a "$dll" "${dll}.addon-orig"
  fi
  printf "# Vom Addon gesetzt (brother_fast_discovery=true). Original: %s.addon-orig\nbrother4\n" "$dll" > "$dll"

  if [[ -d "$dll_d" ]]; then
    shopt -s nullglob
    for file in "$dll_d"/*; do
      mkdir -p "$disabled"
      mv -f "$file" "$disabled/"
    done
    shopt -u nullglob
  fi
  log "SANE-Backends auf brother4 beschraenkt (net/airscan/weitere deaktiviert)"
}

# Fingerprint aller Einstellungen, die die Geraeteliste beeinflussen. Aendert
# sich etwas, wird der persistente devices.json-Cache verworfen.
device_cache_fingerprint() {
  {
    printf 'rev=%s\n' "${RUNTIME_REVISION}"
    printf 'devices=%s\n' "${DEVICES:-}"
    printf 'delimiter=%s\n' "${DELIMITER:-}"
    printf 'list_ignore=%s\n' "${SCANIMAGE_LIST_IGNORE:-}"
    cat /etc/sane.d/dll.conf /etc/sane.d/net.conf /etc/sane.d/airscan.conf 2>/dev/null || true
    ls -1 /etc/sane.d/dll.d 2>/dev/null || true
    if command -v brsaneconfig4 >/dev/null 2>&1; then
      run_with_timeout 5 brsaneconfig4 -q 2>/dev/null || true
    fi
  } | sha256sum | awk '{print $1}'
}

setup_device_cache() {
  local enabled="$1"
  local cache_file="${DEVICE_CACHE_DIR}/devices.json"
  local fp_file="${DEVICE_CACHE_DIR}/devices.fingerprint"
  local fingerprint old=""

  if [[ "$enabled" != "true" ]]; then
    unset SCANSERVJS_DEVICES_PATH
    log "Geraete-Cache: aus (scanservjs sucht nach jedem Neustart neu)"
    return 0
  fi

  mkdir -p "${DEVICE_CACHE_DIR}"
  fingerprint="$(device_cache_fingerprint)"
  [[ -f "$fp_file" ]] && old="$(cat "$fp_file" 2>/dev/null || true)"

  if [[ -f "$cache_file" && "$old" != "$fingerprint" ]]; then
    rm -f "$cache_file"
    log "Geraete-Cache verworfen (Konfiguration geaendert)"
  elif [[ -f "$cache_file" ]]; then
    log "Geraete-Cache wird genutzt: ${cache_file}"
  fi
  printf '%s\n' "$fingerprint" > "$fp_file"

  SCANSERVJS_DEVICES_PATH="$cache_file"
  export SCANSERVJS_DEVICES_PATH
}

setup_output_dir() {
  local dir="$1"

  if ! is_set "$dir"; then
    unset SCANSERVJS_OUTPUT_DIR
    log "scanservjs Ausgabeordner: Standard im Container (nicht dauerhaft)"
    return 0
  fi

  if mkdir -p "$dir"; then
    SCANSERVJS_OUTPUT_DIR="$dir"
    export SCANSERVJS_OUTPUT_DIR
    log "scanservjs Ausgabeordner: ${dir}"
  else
    unset SCANSERVJS_OUTPUT_DIR
    warn "Ausgabeordner ${dir} nicht anlegbar, nutze Standard im Container"
  fi
}

# Brother-IDs enthalten ein Semikolon (brother4:net1;dev0). scanservjs trennt
# DEVICES aber am DELIMITER (Standard ';'). Deshalb fuer feste Brother-IDs
# auf '|' umstellen.
brother_device_list() {
  local value="$1"
  printf "%s\n" "$value" | grep -Eo 'brother[0-9]+:net[0-9]+;dev[0-9]+' | awk '!seen[$0]++' || true
}

# --- Fax senden (Option fax_enable) -------------------------------------------
# CUPS laeuft nur im Container und hoert nur auf einen Unix-Socket; wegen
# host_network darf es keinen Netzwerk-Port oeffnen. Der Brother-PC-FAX-Treiber
# (brmfcfaxdrv) legt die Warteschlange BRFAX an; sie zeigt auf brother_scanner_ip.
FAX_DRIVER_URL_DEFAULT="https://download.brother.com/welcome/dlf105191/brmfcfaxdrv-2.0.2-3.amd64.deb"
FAX_DRIVER_SHA256_DEFAULT="386ce26f24f8e0b9589e8b622cc55b773aa0f200c24843d6b86b02fc5a13bdd9"
FAX_QUEUE="BRFAX"
FAX_DATA_DIR="/data/fax"
CUPS_SOCKET="/run/cups/cups.sock"

write_cupsd_conf() {
  mkdir -p /etc/cups /run/cups /var/spool/cups /var/log/cups /var/cache/cups
  if [[ -n "${CUPS_NET_PORT}" ]]; then
    write_cupsd_conf_printer
  else
    write_cupsd_conf_local
  fi
  # cups-files.conf: Root darf Warteschlangen anlegen, keine Systemgruppe noetig.
  if [[ -f /etc/cups/cups-files.conf ]]; then
    sed -i -E 's/^#?[[:space:]]*SystemGroup.*/SystemGroup root lpadmin/' /etc/cups/cups-files.conf
  fi
}

# Mit fax_printer_enable oder scan_printer_enable: zusaetzlich EIN TCP-Port fuer
# die Warteschlangen HA-Fax und HA-Scan. Zugriff nur aus lokalen Netzen (@LOCAL),
# BRFAX und alle Verwaltungsaktionen nur ueber den Unix-Socket (localhost).
# Bekanntgabe per mDNS macht fax-mdns.py.
write_cupsd_conf_printer() {
  cat > /etc/cups/cupsd.conf <<CUPSCONF
# Addon scanservjs: Unix-Socket + Netzwerkdrucker HA-Fax/HA-Scan (nur LAN).
Listen ${CUPS_SOCKET}
Port ${CUPS_NET_PORT}
ServerAlias *
DefaultEncryption Never
Browsing Off
BrowseLocalProtocols none
DefaultAuthType None
WebInterface No
LogLevel warn
MaxLogSize 1m
PreserveJobHistory 50
PreserveJobFiles No
MaxJobs 100
MaxJobsPerUser 20
<Location />
  Order allow,deny
  Allow localhost
  Allow @LOCAL
</Location>
<Location /printers/${FAX_QUEUE}>
  Order allow,deny
  Allow localhost
</Location>
<Location /admin>
  Order allow,deny
  Allow localhost
</Location>
<Location /admin/conf>
  Order allow,deny
  Allow localhost
</Location>
<Policy default>
  <Limit CUPS-Add-Modify-Printer CUPS-Delete-Printer CUPS-Add-Modify-Class CUPS-Delete-Class CUPS-Set-Default CUPS-Get-Devices CUPS-Get-PPDs CUPS-Get-PPD Pause-Printer Resume-Printer Enable-Printer Disable-Printer Pause-Printer-After-Current-Job Hold-New-Jobs Release-Held-New-Jobs Deactivate-Printer Activate-Printer Restart-Printer Shutdown-Printer Startup-Printer Promote-Job Schedule-Job-After Cancel-Jobs CUPS-Accept-Jobs CUPS-Reject-Jobs CUPS-Move-Job Purge-Jobs Set-Printer-Attributes>
    Order deny,allow
    Deny all
    Allow localhost
  </Limit>
  <Limit Cancel-Job Hold-Job Release-Job Restart-Job Set-Job-Attributes Cancel-My-Jobs Close-Job CUPS-Authenticate-Job>
    Order deny,allow
    Deny all
    Allow localhost
  </Limit>
  <Limit All>
    Order deny,allow
  </Limit>
</Policy>
CUPSCONF
}

write_cupsd_conf_local() {
  cat > /etc/cups/cupsd.conf <<CUPSCONF
# Addon scanservjs: nur Unix-Socket, kein Netzwerk-Port, kein Browsing.
Listen ${CUPS_SOCKET}
Browsing Off
BrowseLocalProtocols none
DefaultAuthType None
WebInterface No
LogLevel warn
MaxLogSize 1m
PreserveJobHistory 50
PreserveJobFiles No
<Location />
  Order allow,deny
  Allow localhost
</Location>
<Location /admin>
  Order allow,deny
  Allow localhost
</Location>
<Policy default>
  <Limit All>
    Order deny,allow
  </Limit>
</Policy>
CUPSCONF
}

cupsd_running() {
  local p
  for p in /proc/[0-9]*/comm; do
    [[ "$(cat "$p" 2>/dev/null)" == "cupsd" ]] && return 0
  done
  return 1
}

start_cupsd() {
  if ! command -v cupsd >/dev/null 2>&1; then
    err "cupsd fehlt im Image - Fax und HA-Scan nicht verfuegbar"
    return 1
  fi
  write_cupsd_conf
  if ! cupsd_running; then
    cupsd || { err "cupsd startet nicht"; return 1; }
  fi
  local _try
  for _try in 1 2 3 4 5 6 7 8 9 10; do
    if lpstat -r >/dev/null 2>&1; then
      if [[ -n "${CUPS_NET_PORT}" ]]; then
        log "CUPS laeuft (Socket ${CUPS_SOCKET}, Netzwerkdrucker auf Port ${CUPS_NET_PORT}, nur LAN)"
      else
        log "CUPS laeuft (Socket ${CUPS_SOCKET}, kein Netzwerk-Port)"
      fi
      return 0
    fi
    sleep 0.5
  done
  err "CUPS antwortet nicht auf ${CUPS_SOCKET}"
  return 1
}

install_fax_driver() {
  local url="$1" sha="$2"
  local cache="${BROTHER_DEB_CACHE_DIR}/brmfcfaxdrv.amd64.deb"
  if command -v brpcfax >/dev/null 2>&1; then
    log "brmfcfaxdrv bereits installiert"
    return 0
  fi
  mkdir -p "${BROTHER_DEB_CACHE_DIR}" 2>/dev/null || true
  local deb
  deb="$(mktemp /tmp/brmfcfaxdrv.XXXXXX.deb)"
  if [[ -s "$cache" ]]; then
    log "brmfcfaxdrv aus Cache: ${cache}"
    cp -f "$cache" "$deb"
  else
    log "Lade brmfcfaxdrv: ${url}"
    if ! curl -fL --retry 3 --retry-delay 2 -o "$deb" "$url"; then
      rm -f "$deb"
      err "Download brmfcfaxdrv fehlgeschlagen"
      return 1
    fi
  fi
  if [[ -n "$sha" && "$sha" != "null" ]]; then
    if ! echo "${sha}  ${deb}" | sha256sum -c - >/dev/null 2>&1; then
      rm -f "$deb" "$cache"
      err "SHA256 von brmfcfaxdrv stimmt nicht (erwartet ${sha}) - Paket verworfen"
      return 1
    fi
  else
    warn "Keine SHA256 fuer brmfcfaxdrv hinterlegt - Paket ungeprueft"
  fi
  if ! dpkg -i "$deb"; then
    rm -f "$deb"
    err "dpkg -i brmfcfaxdrv fehlgeschlagen"
    return 1
  fi
  cp -f "$deb" "$cache" 2>/dev/null || true
  rm -f "$deb"
  command -v brpcfax >/dev/null 2>&1 || { err "brpcfax fehlt nach der Installation"; return 1; }
}

fax_ppd_path() {
  local f
  for f in /opt/brother/fax/brmfcfax/cupswrapper/brfax_cups.ppd /usr/share/cups/model/brfax_cups.ppd /usr/share/ppd/brfax_cups.ppd; do
    [[ -f "$f" ]] && { printf "%s\n" "$f"; return 0; }
  done
  return 1
}

configure_fax_queue() {
  local uri="$1" ppd
  if ! ppd="$(fax_ppd_path)"; then
    if lpstat -p "${FAX_QUEUE}" >/dev/null 2>&1; then
      log "Fax-Warteschlange ${FAX_QUEUE} vom Treiber angelegt, setze nur das Ziel"
      lpadmin -p "${FAX_QUEUE}" -v "$uri" -E
      return $?
    fi
    err "Fax-PPD nicht gefunden und keine Warteschlange ${FAX_QUEUE} vorhanden"
    return 1
  fi
  lpadmin -p "${FAX_QUEUE}" -v "$uri" -P "$ppd" -E -o printer-error-policy=abort-job
}

setup_fax() {
  local scanner_ip="$1"
  local url sha uri
  url="$(opt fax_driver_url)"
  sha="$(opt fax_driver_sha256)"
  uri="$(opt fax_device_uri)"
  if ! is_set "$url"; then
    url="${FAX_DRIVER_URL_DEFAULT}"
    is_set "$sha" || sha="${FAX_DRIVER_SHA256_DEFAULT}"
  fi
  if ! is_set "$uri"; then
    if ! is_set "$scanner_ip"; then
      err "fax_enable: brother_scanner_ip (oder fax_device_uri) fehlt - Fax nicht verfuegbar"
      return 1
    fi
    uri="lpd://${scanner_ip}/BINARY_P1"
  fi
  mkdir -p "${FAX_DATA_DIR}/outbox"
  rm -f "${FAX_DATA_DIR}/outbox/"*.pdf 2>/dev/null || true
  # Treiber VOR cupsd installieren: sein postinst ruft "lpinfo -v" auf, das bei
  # laufendem CUPS das LAN nach Druckern absucht (SNMP/DNS-SD). Ohne cupsd
  # scheitert das sofort; die Warteschlange legt danach configure_fax_queue an.
  install_fax_driver "$url" "$sha" || return 1
  start_cupsd || return 1
  configure_fax_queue "$uri" || return 1
  # BRFAX ist nie im Netz freigegeben (CUPS lehnt fremde Auftraege an nicht
  # freigegebene Warteschlangen ab), auch wenn HA-Fax aktiv ist.
  lpadmin -p "${FAX_QUEUE}" -o printer-is-shared=false || true
  log "Fax-Warteschlange ${FAX_QUEUE} -> ${uri}"
  log_cmd_output_timeout "lpstat -p ${FAX_QUEUE} -v ${FAX_QUEUE}" 5 lpstat -p "${FAX_QUEUE}" -v "${FAX_QUEUE}"
}

install_addon_pages() {
  # Zusatzseiten Schnellscan und Verlauf (immer), Fax-Seite (nur mit Fax) und die
  # Knoepfe unten rechts in der scanservjs-Oberflaeche (web/nav.js). Nur im
  # Container, bei jedem Start neu; scanservjs-Logik und Bundle bleiben unveraendert.
  local app_dir="$1" fax_on="$2" index
  index="${app_dir}/client/index.html"
  [[ -f "$index" ]] || return 0
  # Reste aelterer Versionen (Fax-Knopf bis 1.8.0) und des letzten Starts entfernen
  sed -i -e 's|<style id="addon-fax-style">[^<]*</style>||' -e 's|<a id="addon-fax-link"[^>]*>Fax</a>||' -e '/data-addon-nav/d' "$index"
  rm -rf "${app_dir}/client/addon-web" "${app_dir}/client/schnellscan" "${app_dir}/client/verlauf"
  mkdir -p "${app_dir}/client/addon-web" "${app_dir}/client/schnellscan" "${app_dir}/client/verlauf"
  cp -f /opt/scanservjs-web/page.css /opt/scanservjs-web/labels.js /opt/scanservjs-web/nav.js "${app_dir}/client/addon-web/"
  cp -f /opt/scanservjs-web/schnellscan.html "${app_dir}/client/schnellscan/index.html"
  cp -f /opt/scanservjs-web/verlauf.html "${app_dir}/client/verlauf/index.html"
  sed -i "s|</body>|\n<script data-addon-nav src=\"./addon-web/nav.js\" data-fax=\"${fax_on}\"></script>\n</body>|" "$index"
  if [[ "$fax_on" == "true" ]]; then
    mkdir -p "${app_dir}/client/fax"
    cp -f /opt/scanservjs-fax/index.html "${app_dir}/client/fax/index.html"
  else
    rm -rf "${app_dir}/client/fax"
  fi
}

# --- Oberflaechen-Theme (Option ui_theme) ------------------------------------
# owl: zusaetzliche CSS-Dateien (und lokale Schriften) per <link> in die
# index.html von scanservjs und der Fax-Seite. Kein Eingriff in das gebuendelte
# JS. standard: alle Zusaetze entfernen, die Oberflaeche ist wie ausgeliefert.
apply_ui_theme() {
  local app_dir="$1" theme="$2" f
  local index="${app_dir}/client/index.html" page
  local subpages=("${app_dir}/client/fax/index.html" "${app_dir}/client/schnellscan/index.html" "${app_dir}/client/verlauf/index.html")
  for f in "$index" "${subpages[@]}"; do
    [[ -f "$f" ]] && sed -i '/data-addon-owl-theme/d' "$f"
  done
  rm -rf "${app_dir}/client/theme"
  if [[ "$theme" != "owl" ]]; then
    log "UI-Theme: standard"
    return 0
  fi
  if [[ ! -d /opt/scanservjs-theme ]]; then
    warn "UI-Theme owl fehlt im Image - verwende standard"
    return 0
  fi
  cp -R /opt/scanservjs-theme "${app_dir}/client/theme"
  # Marken-Vorlage (theme/owl-brand, unveraenderte Kopie) + Addon-Anpassungen (theme/addon).
  # owl-motion.js ohne defer im <head>: setzt .owl-js und merkt "Animationen aus" (owl-no-motion).
  local m='data-addon-owl-theme'
  if [[ -f "$index" ]]; then
    local b='./theme/owl-brand'
    sed -i "s|</head>|\\n<link $m rel=\"preload\" href=\"$b/fonts/barlow-latin-400.woff2\" as=\"font\" type=\"font/woff2\" crossorigin>\n<link $m rel=\"stylesheet\" href=\"$b/fonts/fonts.css\">\n<link $m rel=\"stylesheet\" href=\"$b/tokens/owl-tokens.css\">\n<link $m rel=\"stylesheet\" href=\"$b/css/owl-components.css\">\n<link $m rel=\"stylesheet\" href=\"$b/css/owl-motion.css\">\n<link $m rel=\"stylesheet\" href=\"./theme/addon/owl-app.css\">\n<script $m src=\"$b/js/owl-motion.js\"></script>\n</head>|" "$index"
    sed -i "s|</body>|\\n<div $m class=\"owl-grid-bg\" aria-hidden=\"true\"></div><div $m class=\"owl-blobs owl-blobs--page\" aria-hidden=\"true\"><i class=\"owl-blob b1\"></i><i class=\"owl-blob b2\"></i><i class=\"owl-blob b3\"></i></div>\n</body>|" "$index"
  fi
  local b='../theme/owl-brand'
  for page in "${subpages[@]}"; do
    [[ -f "$page" ]] || continue
    sed -i "s|</head>|\\n<link $m rel=\"preload\" href=\"$b/fonts/jetbrains-mono-latin-variable.woff2\" as=\"font\" type=\"font/woff2\" crossorigin>\n<link $m rel=\"stylesheet\" href=\"$b/fonts/fonts.css\">\n<link $m rel=\"stylesheet\" href=\"$b/tokens/owl-tokens.css\">\n<link $m rel=\"stylesheet\" href=\"$b/css/owl-base.css\">\n<link $m rel=\"stylesheet\" href=\"$b/css/owl-components.css\">\n<link $m rel=\"stylesheet\" href=\"$b/css/owl-motion.css\">\n<link $m rel=\"stylesheet\" href=\"../theme/addon/owl-fax.css\">\n<script $m src=\"$b/js/owl-motion.js\"></script>\n</head>|" "$page"
  done
  log "UI-Theme: owl"
}

# --- Fax-Drucker HA-Fax (Option fax_printer_enable) ----------------------------
# Netzwerkdrucker im LAN (IPP Everywhere/AirPrint). Die Warteschlange sendet
# nicht selbst: das Backend faxinbox legt den Auftrag als PDF fuer das
# Fax-Modul ab (Nummer im Titel -> senden, sonst Wartebereich).
FAX_PRINTER_QUEUE="HA-Fax"
# Gemeinsamer IPP-Port von HA-Fax und HA-Scan (leer = kein Netzwerk-Port).
CUPS_NET_PORT=""
FAX_MDNS_PID=""

# Prueft, ob der Port frei ist, und setzt CUPS_NET_PORT (vor start_cupsd).
# $1: Port, $2: Name der Option fuer die Meldung.
prepare_net_port() {
  local port="$1" option="$2"
  if [[ ! "$port" =~ ^[0-9]+$ ]] || (( port < 1 || port > 65535 )); then
    err "${option} '${port}' ungueltig - Netzwerkdrucker nicht aktiv"
    return 1
  fi
  local ss_out
  if ss_out="$(ss -Hltn "sport = :${port}" 2>/dev/null)" && grep -q . <<<"$ss_out"; then
    err "Port ${port} ist schon belegt (anderer CUPS?) - Netzwerkdrucker nicht aktiv. Anderen ${option} waehlen."
    return 1
  fi
  CUPS_NET_PORT="$port"
}

setup_fax_printer() {
  install -m 0700 /opt/scanservjs-fax/faxinbox /usr/lib/cups/backend/faxinbox || { err "Backend faxinbox nicht installiert"; return 1; }
  mkdir -p "${FAX_DATA_DIR}/printin" "${FAX_DATA_DIR}/waiting"
  # Uebergabedateien eines abgebrochenen Laufs verwerfen.
  rm -f "${FAX_DATA_DIR}/printin/".*.part 2>/dev/null || true
  # Neu gestartetes cupsd kennt das Backend erst nach dem Kopieren: Warteschlange danach anlegen.
  if ! lpadmin -p "${FAX_PRINTER_QUEUE}" -v "faxinbox:/" -P /opt/scanservjs-fax/ha-fax.ppd -E \
      -D "Fax ueber Brother - Nummer im Dokumentnamen, z. B. Fax 0521 123456 Rechnung" -L "Home Assistant" \
      -o printer-is-shared=true -o printer-error-policy=abort-job; then
    err "Warteschlange ${FAX_PRINTER_QUEUE} nicht angelegt"
    return 1
  fi
  log "Fax-Drucker ${FAX_PRINTER_QUEUE} bereit: ipp://<HA-IP>:${CUPS_NET_PORT}/printers/${FAX_PRINTER_QUEUE}"
}

# --- Scan-Drucker HA-Scan (Option scan_printer_enable) --------------------------
# Netzwerkdrucker im LAN, der nie druckt: das Backend scaninbox legt den Auftrag
# als PDF ab, scan-printer.js (im scanservjs-Prozess) behandelt ihn wie einen
# Scan (Pipeline, Ausgabeordner, copy_scans_to, Verlauf, HA-Ereignis).
SCAN_PRINTER_QUEUE="HA-Scan"
SCAN_PRINTER_DIR="/data/scanprinter"

setup_scan_printer() {
  install -m 0700 /opt/scanservjs-scanprinter/scaninbox /usr/lib/cups/backend/scaninbox || { err "Backend scaninbox nicht installiert"; return 1; }
  mkdir -p "${SCAN_PRINTER_DIR}/inbox"
  rm -f "${SCAN_PRINTER_DIR}/inbox/".*.part 2>/dev/null || true
  if ! lpadmin -p "${SCAN_PRINTER_QUEUE}" -v "scaninbox:/" -P /opt/scanservjs-scanprinter/ha-scan.ppd -E \
      -D "Druckt nicht - Ablage wie ein Scan (scanservjs). Optionen im Dokumentnamen, z. B. OCR, Grau, 300dpi" -L "Home Assistant" \
      -o printer-is-shared=true -o printer-error-policy=abort-job; then
    err "Warteschlange ${SCAN_PRINTER_QUEUE} nicht angelegt"
    return 1
  fi
  log "Scan-Drucker ${SCAN_PRINTER_QUEUE} bereit: ipp://<HA-IP>:${CUPS_NET_PORT}/printers/${SCAN_PRINTER_QUEUE}"
}

# $1: Brother-IP (nur fuer die Routenwahl), $2: Komma-Liste der Warteschlangen.
start_printer_mdns() {
  local ip="$1" queues="$2" host_ip
  host_ip="$(opt fax_printer_host_ip)"
  is_set "$host_ip" || host_ip="$(opt scan_printer_host_ip)"
  is_set "$host_ip" || host_ip=""
  export FAX_MDNS_PORT="${CUPS_NET_PORT}" FAX_MDNS_QUEUES="${queues}" FAX_MDNS_HOST_IP="${host_ip}" FAX_MDNS_ROUTE_TO="${ip}" SCAN_PRINTER_DIR
  python3 /opt/scanservjs-fax/fax-mdns.py &
  FAX_MDNS_PID=$!
  log "Netzwerkdrucker ${queues} per mDNS bekanntgegeben (PID ${FAX_MDNS_PID})"
}

# --- Fax empfangen (Option fax_receive_enable) --------------------------------
# pcfax-rx.py meldet sich per SNMP als PC-Fax-Empfaenger am Brother an und holt
# Faxe ueber TCP 54923 ab (UDP 54926 fuer die Benachrichtigung). Die
# Empfangsart am Geraet stellt das Addon NICHT um.
FAX_RX_PID=""
FAX_RX_MAX_RESTARTS=5

start_fax_receiver() {
  local ip="$1" name host_ip
  name="$(opt fax_receive_name "HA-Fax")"
  host_ip="$(opt fax_receive_host_ip)"
  if ! is_set "$ip"; then
    err "fax_receive_enable: brother_scanner_ip fehlt - Fax-Empfang nicht gestartet"
    return 1
  fi
  if [[ ! "$name" =~ ^[A-Za-z0-9_-]{1,15}$ ]]; then
    err "fax_receive_name '${name}' ungueltig (1-15 Zeichen A-Z, 0-9, _ oder -) - Fax-Empfang nicht gestartet"
    return 1
  fi
  mkdir -p "${FAX_DATA_DIR}"
  export FAX_RX_DEVICE_IP="$ip" FAX_RX_NAME="$name" FAX_RX_HOST_IP="$host_ip"
  (
    child=""
    stopping=0
    trap 'stopping=1; [[ -n "$child" ]] && kill -TERM "$child" 2>/dev/null' TERM INT
    restarts=0
    while (( stopping == 0 )); do
      python3 /opt/scanservjs-fax/pcfax-rx.py &
      child=$!
      while kill -0 "$child" 2>/dev/null; do wait "$child"; done
      child=""
      (( stopping == 1 )) && break
      restarts=$((restarts + 1))
      if (( restarts > FAX_RX_MAX_RESTARTS )); then
        echo "[fax-rx] Empfaenger ${FAX_RX_MAX_RESTARTS}x abgestuerzt - kein weiterer Neustart" >&2
        break
      fi
      echo "[fax-rx] Empfaenger beendet - Neustart ${restarts}/${FAX_RX_MAX_RESTARTS} in 30 s" >&2
      sleep 30 &
      wait $! || true
    done
  ) &
  FAX_RX_PID=$!
  log "Fax-Empfang gestartet: Name ${name}, Geraet ${ip} (PID ${FAX_RX_PID})"
}

main() {
  export SANED_NET_HOSTS AIRSCAN_DEVICES SCANIMAGE_LIST_IGNORE DEVICES OCR_LANG COPY_SCANS_TO
  export BROTHER_BUTTON_OUTPUT_DIR_OVERRIDE BROTHER_SCAN_SOURCE DATENFRESSER_ENABLED DATENFRESSER_INBOX
  export BROTHER_BUTTON_DEFAULT_RESOLUTION BROTHER_BUTTON_SCAN_FORMAT BROTHER_BUTTON_SCAN_ARGS_FILE BROTHER_BUTTON_SCAN_ARGS_EMAIL
  export BROTHER_IMAGE_OUTPUT_FORMAT BROTHER_OCR_OUTPUT_FORMAT
  export BROTHER_COPY_FILE_TO_TARGET BROTHER_COPY_EMAIL_TO_TARGET BROTHER_COPY_IMAGE_TO_TARGET BROTHER_COPY_OCR_TO_TARGET
  export BROTHER_TRIGGER_IMAGE_WEBHOOK_ID BROTHER_TRIGGER_OCR_WEBHOOK_ID

  if [[ ! -f "${CONFIG_PATH}" ]]; then
    err "Addon-Konfiguration fehlt: ${CONFIG_PATH}"
    return 1
  fi

  if ! load_options; then
    err "Addon-Konfiguration nicht lesbar: ${CONFIG_PATH}"
    return 1
  fi

  log "Runtime-Revision: ${RUNTIME_REVISION}"

  SANED_NET_HOSTS="$(opt saned_net_hosts)"
  AIRSCAN_DEVICES="$(opt airscan_devices)"
  SCANIMAGE_LIST_IGNORE="$(opt scanimage_list_ignore false)"
  DEVICES="$(opt devices)"
  OCR_LANG="$(opt ocr_lang "eng")"
  local copy_scans_to_mode copy_scans_to_custom
  copy_scans_to_mode="$(opt copy_scans_to_mode "custom")"
  copy_scans_to_custom="$(opt copy_scans_to)"
  COPY_SCANS_TO="$(resolve_copy_scans_to "$copy_scans_to_mode" "$copy_scans_to_custom")"
  local generic_scanner_ip
  generic_scanner_ip="$(opt generic_scanner_ip)"
  BROTHER_BUTTON_OUTPUT_DIR_OVERRIDE="$(opt brother_button_output_dir)"
  BROTHER_SCAN_SOURCE="$(opt brother_scan_source "ADF")"
  case "${BROTHER_SCAN_SOURCE}" in
    FB|ADF) ;;
    *) BROTHER_SCAN_SOURCE="ADF" ;;
  esac
  # Kopie der Tastenscans in die Datenfresser-Inbox nur auf ausdruecklichen
  # Wunsch (der Datenfresser gehoert zu scanservjs-ai).
  DATENFRESSER_ENABLED="$(opt datenfresser_enabled false)"
  DATENFRESSER_INBOX="$(opt datenfresser_path "/share/datenfresser/inbox")"
  BROTHER_BUTTON_DEFAULT_RESOLUTION="$(opt brother_button_default_resolution 300)"
  BROTHER_BUTTON_SCAN_FORMAT="$(opt brother_button_scan_format "jpeg")"
  BROTHER_IMAGE_OUTPUT_FORMAT="$(opt brother_image_output_format "jpg")"
  BROTHER_OCR_OUTPUT_FORMAT="$(opt brother_ocr_output_format "pdf")"
  BROTHER_COPY_FILE_TO_TARGET="$(opt brother_copy_file_to_target true)"
  BROTHER_COPY_EMAIL_TO_TARGET="$(opt brother_copy_email_to_target true)"
  BROTHER_COPY_IMAGE_TO_TARGET="$(opt brother_copy_image_to_target false)"
  BROTHER_COPY_OCR_TO_TARGET="$(opt brother_copy_ocr_to_target false)"
  BROTHER_BUTTON_SCAN_ARGS_FILE="$(opt brother_button_scan_args_file)"
  BROTHER_BUTTON_SCAN_ARGS_EMAIL="$(opt brother_button_scan_args_email)"
  BROTHER_TRIGGER_IMAGE_WEBHOOK_ID="$(opt brother_trigger_image_webhook_id)"
  BROTHER_TRIGGER_OCR_WEBHOOK_ID="$(opt brother_trigger_ocr_webhook_id)"
  local fallback_scanner_ip
  fallback_scanner_ip="${generic_scanner_ip}"
  if [[ -z "$fallback_scanner_ip" || "$fallback_scanner_ip" == "null" ]]; then
    fallback_scanner_ip="$(opt brother_scanner_ip)"
  fi
  local device_cache output_dir_opt
  device_cache="$(opt device_cache true)"
  output_dir_opt="$(opt output_dir)"
  SCANSERVJS_SINGLE_SHEET_PIPELINES="$(opt single_sheet_pipelines true)"
  export SCANSERVJS_SINGLE_SHEET_PIPELINES
  log "Einzelblatt-Pipelines (je Seite ein Paperless-Dokument): ${SCANSERVJS_SINGLE_SHEET_PIPELINES}"
  FAX_ENABLE="$(opt fax_enable false)"
  FAX_RX_ENABLE="$(opt fax_receive_enable false)"
  FAX_PRINTER_ENABLE="$(opt fax_printer_enable false)"
  FAX_PRINT_WAIT_HOURS="$(opt fax_printer_wait_hours 24)"
  # Addon-Slug fuer den Link in HA-Benachrichtigungen (Hostname 1234abcd-scanservjs).
  FAX_ADDON_SLUG="$(hostname 2>/dev/null | sed 's/-/_/')"
  export FAX_ENABLE FAX_RX_ENABLE FAX_PRINTER_ENABLE FAX_PRINT_WAIT_HOURS FAX_ADDON_SLUG FAX_DATA_DIR FAX_QUEUE
  # Scan-Drucker HA-Scan (Optionen scan_printer_*), ausgewertet in scan-printer.js.
  SCAN_PRINTER_ENABLE="$(opt scan_printer_enable false)"
  SCAN_PRINTER_FORMAT="$(opt scan_printer_format "pdf")"
  SCAN_PRINTER_MODE="$(opt scan_printer_mode "auto")"
  SCAN_PRINTER_RESOLUTION="$(opt scan_printer_resolution 300)"
  SCAN_PRINTER_COPY_TO_TARGET="$(opt scan_printer_copy_to_target true)"
  export SCAN_PRINTER_FORMAT SCAN_PRINTER_MODE SCAN_PRINTER_RESOLUTION SCAN_PRINTER_COPY_TO_TARGET SCAN_PRINTER_DIR
  # Home-Assistant-Anbindung (Ereignisse/Sensoren) und Verlauf (Optionen ha_integration,
  # fax_receive_notify, fax_receive_preview, history_keep). FAX_RX_KEEP: aufbewahrte empfangene Faxe.
  HA_INTEGRATION="$(opt ha_integration true)"
  FAX_RX_NOTIFY="$(opt fax_receive_notify true)"
  FAX_RX_PREVIEW="$(opt fax_receive_preview true)"
  FAX_HISTORY_KEEP="$(opt history_keep 50)"
  if [[ ! "${FAX_HISTORY_KEEP}" =~ ^[0-9]+$ ]] || (( FAX_HISTORY_KEEP > 1000 )); then
    warn "history_keep '${FAX_HISTORY_KEEP}' ungueltig - verwende 50"
    FAX_HISTORY_KEEP=50
  fi
  # Empfangene Faxe: mindestens das letzte behalten (pcfax-rx.py loescht bei 0 alles).
  FAX_RX_KEEP=$(( FAX_HISTORY_KEEP > 0 ? FAX_HISTORY_KEEP : 1 ))
  export HA_INTEGRATION FAX_RX_NOTIFY FAX_RX_PREVIEW FAX_HISTORY_KEEP FAX_RX_KEEP
  log "HA-Anbindung: ${HA_INTEGRATION}, Benachrichtigung bei Fax-Empfang: ${FAX_RX_NOTIFY}, Verlauf behaelt ${FAX_HISTORY_KEEP} Faxe"

  # Schnelle Brother-Erkennung: nur wenn ausschliesslich der Brother genutzt
  # wird (kein AirScan/saned/generische IP, keine fremden Eintraege in devices).
  local benable fast_brother="false" fast_requested
  benable="$(opt brother_enable false)"
  if [[ "${ENABLE_BROTHER_SUPPORT}" != "true" ]]; then
    benable="false"
    log "Brother Support per ENABLE_BROTHER_SUPPORT=false deaktiviert"
  fi
  fast_requested="$(opt brother_fast_discovery true)"
  if [[ "$benable" == "true" && "$fast_requested" == "true" ]]; then
    local other_devices
    other_devices="$(printf "%s" "${DEVICES:-}" | sed -E 's/brother[0-9]+:net[0-9]+;dev[0-9]+//g' | tr -d ';[:space:]')"
    if is_set "$AIRSCAN_DEVICES" || is_set "$SANED_NET_HOSTS" || is_set "$generic_scanner_ip" || [[ -n "$other_devices" && "$other_devices" != "null" ]]; then
      log "brother_fast_discovery: aus, weil AirScan/saned/generic_scanner_ip/weitere Geraete konfiguriert sind"
    else
      fast_brother="true"
      log "brother_fast_discovery: aktiv (nur brother4, keine Netzwerksuche)"
    fi
  fi

  configure_scanimage_discovery "$SCANIMAGE_LIST_IGNORE"

  if [[ "$fast_brother" != "true" ]]; then
    ensure_line "airscan" "/etc/sane.d/dll.conf"
  fi

  if [[ "$copy_scans_to_mode" == "auto" ]]; then
    if [[ "$COPY_SCANS_TO" == "/share/paperless/consume" && -d "/share/paperless/consume" ]]; then
      log "COPY_SCANS_TO auto: Paperless-Verzeichnis erkannt (${COPY_SCANS_TO})"
    else
      log "COPY_SCANS_TO auto: kein Paperless-Verzeichnis erkannt, verwende Wunschpfad (${COPY_SCANS_TO:-<leer>})"
    fi
  else
    log "COPY_SCANS_TO mode=${copy_scans_to_mode} pfad=${COPY_SCANS_TO:-<leer>}"
  fi

  if [[ -n "$COPY_SCANS_TO" && "$COPY_SCANS_TO" != "null" ]]; then
    mkdir -p "$COPY_SCANS_TO" || true
  fi

  if [[ -n "$SANED_NET_HOSTS" && "$SANED_NET_HOSTS" != "null" ]]; then
    while IFS= read -r host; do
      ensure_line "$host" "/etc/sane.d/net.conf"
    done < <(split_delim_lines "$SANED_NET_HOSTS")
  fi

  if [[ -n "$AIRSCAN_DEVICES" && "$AIRSCAN_DEVICES" != "null" ]]; then
    ensure_airscan_config
    while IFS= read -r devline; do
      add_airscan_device "$devline"
    done < <(split_delim_lines "$AIRSCAN_DEVICES")
  elif [[ "$fast_brother" == "true" ]]; then
    log "AirScan Fallback uebersprungen (brother_fast_discovery)"
  else
    if [[ -n "$fallback_scanner_ip" && "$fallback_scanner_ip" != "null" ]]; then
      log "AirScan Fallback aktiv fuer Scanner-IP: ${fallback_scanner_ip}"
    fi
    ensure_generic_airscan_fallbacks "$fallback_scanner_ip"
  fi

  setup_output_dir "$output_dir_opt"

  if [[ "$benable" == "true" ]]; then
    local baccept bsrc burl bsha blocal doreg bname bmodel bip bnode bow recovered_ip
    log "Brother Support aktiviert"
    baccept="$(opt brother_accept_eula false)"
    bsrc="$(opt brother_driver_source "auto")"
    burl="$(opt brother_driver_url)"
    bsha="$(opt brother_driver_sha256)"
    blocal="$(opt brother_driver_local_path)"
    doreg="$(opt brother_register_scanner true)"
    bname="$(opt brother_scanner_name "Brother")"
    bmodel="$(opt brother_scanner_model "MFC-L2700DW")"
    bip="$(opt brother_scanner_ip)"
    bnode="$(opt brother_scanner_nodename)"
    bow="$(opt brother_overwrite_existing false)"

    if [[ -z "$bip" || "$bip" == "null" ]] && [[ -z "$bnode" || "$bnode" == "null" ]]; then
      recovered_ip="$(resolve_brother_registered_ip "$bname" || true)"
      if [[ -n "$recovered_ip" ]]; then
        bip="$recovered_ip"
        log "Brother Scanner-IP aus bestehender Registrierung uebernommen: ${bip}"
      fi
    fi

    install_brscan4 "$baccept" "$bsrc" "$burl" "$bsha" "$blocal" \
      || err "brscan4/brscan-skey Installation fehlgeschlagen - scanservjs startet trotzdem"
    ensure_brother_sane_links
    setup_brother_library_paths
    register_brother "$doreg" "$bname" "$bmodel" "$bip" "$bnode" "$bow" \
      || err "Brother-Registrierung fehlgeschlagen - scanservjs startet trotzdem"
    if [[ -n "$bip" && "$bip" != "null" ]]; then
      configure_brscan_skey "$bip"
    fi
    install_brother_button_scripts
    write_brother_button_env "$bname"

    # "brscan-skey -l" listet nur, solange KEIN Daemon laeuft (Lockfile in
    # /tmp); nach dem Start ist die Liste immer leer. Daher vorher aufrufen.
    if command -v brscan-skey >/dev/null 2>&1 && ! brscan_skey_running; then
      log_cmd_output_timeout "brscan-skey -l" 5 brscan-skey -l
    fi
    start_brscan_skey
  else
    log "Brother Support deaktiviert"
  fi

  local primary_brother_device=""
  if [[ "$benable" == "true" ]]; then
    primary_brother_device="$(first_device_item "${DEVICES:-}")"
    if [[ -z "$primary_brother_device" && -n "${BROTHER_DEFAULT_DEVICE_RESOLVED:-}" ]]; then
      primary_brother_device="${BROTHER_DEFAULT_DEVICE_RESOLVED}"
    fi
  fi

  if [[ "$fast_brother" == "true" ]]; then
    restrict_sane_backends_to_brother
    local fixed_devices
    fixed_devices="$(brother_device_list "${DEVICES:-}")"
    if [[ -z "$fixed_devices" ]] && is_set "$primary_brother_device"; then
      fixed_devices="$primary_brother_device"
    fi
    if [[ -n "$fixed_devices" ]]; then
      DELIMITER="|"
      DEVICES="$(printf "%s\n" "$fixed_devices" | join_delim_lines)"
      export DELIMITER
      SCANIMAGE_LIST_IGNORE="true"
      configure_scanimage_discovery "true"
      log "Feste Brother-Geraete-ID fuer scanservjs: ${DEVICES}"
    else
      warn "Keine Brother-Geraete-ID ermittelt - scanservjs sucht per scanimage -L (nur brother4)"
    fi
  fi

  protect_brother_devices

  if command -v brsaneconfig4 >/dev/null 2>&1; then
    log_cmd_output_timeout "brsaneconfig4 -q" 5 brsaneconfig4 -q
  fi
  ensure_snmp_runtime_dirs
  if [[ "$fast_brother" == "true" ]]; then
    log "scanimage -L beim Start uebersprungen (brother_fast_discovery)"
  else
    log_cmd_output_timeout "scanimage -L" 10 scanimage -L
  fi

  setup_device_cache "$device_cache"

  # Mit gespeicherter Geraeteliste braucht scanservjs den Scanner beim Start
  # nicht: dann im Hintergrund abfragen, damit ein ausgeschalteter Scanner die
  # Oberflaeche nicht aufhaelt. Ohne Liste wie bisher vorher (nur ein Zugriff
  # auf den Scanner gleichzeitig).
  if [[ "${BROTHER_DEVICE_PROBED}" == "true" ]]; then
    log "Brother Device-Warmup uebersprungen: ${primary_brother_device} hat gerade geantwortet"
  elif [[ -n "${SCANSERVJS_DEVICES_PATH:-}" ]] && grep -qs '"id"' "${SCANSERVJS_DEVICES_PATH}"; then
    warmup_brother_device "$primary_brother_device" &
  else
    warmup_brother_device "$primary_brother_device"
  fi

  local app_dir
  if ! app_dir="$(detect_app_dir)"; then
    err "scanservjs Einstiegspunkt fehlt. Gepruefte Pfade: /usr/lib/scanservjs/server/server.js, /app/server/server.js"
    return 1
  fi

  log "Nutze scanservjs App-Verzeichnis: ${app_dir}"

  if [[ "${FAX_ENABLE}" != "true" && "${FAX_PRINTER_ENABLE}" == "true" ]]; then
    err "fax_printer_enable braucht fax_enable - Fax-Drucker nicht aktiv"
    FAX_PRINTER_ENABLE="false"
  fi
  # Ein gemeinsamer IPP-Port fuer HA-Fax und HA-Scan. Ist HA-Fax an, gilt fax_printer_port.
  if [[ "${FAX_PRINTER_ENABLE}" == "true" ]]; then
    if ! prepare_net_port "$(opt fax_printer_port 631)" "fax_printer_port"; then
      FAX_PRINTER_ENABLE="false"
      SCAN_PRINTER_ENABLE="false"
    fi
    local scan_port
    scan_port="$(opt scan_printer_port 631)"
    if [[ "${SCAN_PRINTER_ENABLE}" == "true" && -n "${CUPS_NET_PORT}" && "${scan_port}" != "${CUPS_NET_PORT}" ]]; then
      warn "scan_printer_port ${scan_port} ignoriert: HA-Scan nutzt den Port von HA-Fax (${CUPS_NET_PORT})"
    fi
  elif [[ "${SCAN_PRINTER_ENABLE}" == "true" ]]; then
    prepare_net_port "$(opt scan_printer_port 631)" "scan_printer_port" || SCAN_PRINTER_ENABLE="false"
  fi
  if [[ "${FAX_ENABLE}" == "true" ]]; then
    log "Fax senden aktiviert"
    if ! setup_fax "$(opt brother_scanner_ip)"; then
      err "Fax-Einrichtung fehlgeschlagen - Fax-Seite zeigt den Fehler, scanservjs startet trotzdem"
      FAX_PRINTER_ENABLE="false"
    fi
    if [[ "${FAX_PRINTER_ENABLE}" == "true" ]]; then
      setup_fax_printer || FAX_PRINTER_ENABLE="false"
    fi
  fi
  if [[ "${SCAN_PRINTER_ENABLE}" == "true" ]]; then
    log "Scan-Drucker HA-Scan aktiviert (Format ${SCAN_PRINTER_FORMAT}, Farbe ${SCAN_PRINTER_MODE}, ${SCAN_PRINTER_RESOLUTION} dpi, Kopie nach copy_scans_to: ${SCAN_PRINTER_COPY_TO_TARGET})"
    if ! { start_cupsd && setup_scan_printer; }; then
      err "Scan-Drucker HA-Scan nicht eingerichtet - scanservjs startet trotzdem"
      SCAN_PRINTER_ENABLE="false"
    fi
  fi
  local mdns_queues=""
  [[ "${FAX_PRINTER_ENABLE}" == "true" ]] && mdns_queues="${FAX_PRINTER_QUEUE}"
  [[ "${SCAN_PRINTER_ENABLE}" == "true" ]] && mdns_queues="${mdns_queues:+${mdns_queues},}${SCAN_PRINTER_QUEUE}"
  if [[ -n "${mdns_queues}" ]]; then
    start_printer_mdns "$(opt brother_scanner_ip)" "${mdns_queues}"
  fi
  export FAX_PRINTER_ENABLE SCAN_PRINTER_ENABLE
  if [[ "${FAX_RX_ENABLE}" == "true" ]]; then
    log "Fax empfangen aktiviert"
    start_fax_receiver "$(opt brother_scanner_ip)" || true
  fi
  local fax_on="false"
  if [[ "${FAX_ENABLE}" == "true" || "${FAX_RX_ENABLE}" == "true" ]]; then
    fax_on="true"
  fi
  install_addon_pages "${app_dir}" "${fax_on}"
  apply_ui_theme "${app_dir}" "$(opt ui_theme "owl")"
  cd "${app_dir}"
  log "Starte scanservjs"
  local helpers=()
  [[ -n "${FAX_RX_PID}" ]] && helpers+=("${FAX_RX_PID}")
  [[ -n "${FAX_MDNS_PID}" ]] && helpers+=("${FAX_MDNS_PID}")
  if (( ${#helpers[@]} == 0 )); then
    exec node ./server/server.js
  fi
  # Mit Hintergrund-Diensten bleibt run.sh PID 1: SIGTERM geht an scanservjs und
  # an die Dienste (Fax-Empfaenger meldet sich ab, mDNS zieht die Bekanntgabe zurueck).
  local node_pid rc=0
  node ./server/server.js &
  node_pid=$!
  trap 'kill -TERM "${node_pid}" "${helpers[@]}" 2>/dev/null' TERM INT
  while kill -0 "${node_pid}" 2>/dev/null; do
    wait "${node_pid}" || rc=$?
  done
  kill -TERM "${helpers[@]}" 2>/dev/null || true
  wait "${helpers[@]}" 2>/dev/null || true
  return "${rc}"
}

# Tests laden nur die Funktionen (scanservjs/tests/shell.test.js).
if [[ "${SCANSERVJS_RUN_LIB:-}" != "true" ]]; then
  main "$@"
fi
