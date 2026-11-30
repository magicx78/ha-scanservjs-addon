#!/usr/bin/env bash
# Fasst einzelne Scan-Seiten zu EINER Datei zusammen, die Paperless annimmt.
#
# Aufruf: merge-pages.sh <ausgabe-ohne-endung> <seite1> [<seite2> ...]
#
# Ergebnis (Pfad auf stdout):
#   1. <ausgabe>.pdf  - mehrseitiges PDF (bevorzugt)
#   2. <ausgabe>.tif  - mehrseitige TIF, falls kein PDF erzeugt werden konnte
# Exit 1, wenn weder PDF noch TIF erzeugt werden konnte. Eingabedateien
# werden nie veraendert oder geloescht.
#
# Arbeitet seitenweise (tiffcp/tiff2pdf streamen), damit auch 600-dpi-Scans
# nicht an den ImageMagick-Ressourcengrenzen scheitern. ImageMagick wird nur
# fuer die Umwandlung einzelner Nicht-TIF-Seiten und als Rueckfall genutzt.
set -euo pipefail

log() {
  printf '[merge-pages] %s\n' "$*" >&2
}

if [[ $# -lt 2 ]]; then
  log "Aufruf: $0 <ausgabe-ohne-endung> <seite>..."
  exit 2
fi

out_base="$1"
shift

work="$(mktemp -d "${TMPDIR:-/tmp}/merge-pages-XXXXXX")"
trap 'rm -rf "${work}"' EXIT

tiffs=()
all_jpeg="true"
index=0
for page in "$@"; do
  index=$((index + 1))
  if [[ ! -s "${page}" ]]; then
    log "Seite fehlt oder ist leer: ${page}"
    exit 1
  fi
  lower="$(printf '%s' "${page}" | tr '[:upper:]' '[:lower:]')"
  case "${lower}" in
    *.tif|*.tiff)
      all_jpeg="false"
      tiffs+=("${page}")
      ;;
    *)
      case "${lower}" in
        *.jpg|*.jpeg) ;;
        *) all_jpeg="false" ;;
      esac
      converted="${work}/page-$(printf '%04d' "${index}").tif"
      if ! convert "${page}" -compress lzw "${converted}" >&2 || [[ ! -s "${converted}" ]]; then
        log "Konnte Seite nicht nach TIF wandeln: ${page}"
        exit 1
      fi
      tiffs+=("${converted}")
      ;;
  esac
done

merged_tif="${work}/merged.tif"
if command -v tiffcp >/dev/null 2>&1; then
  tiffcp -c lzw "${tiffs[@]}" "${merged_tif}" >&2 || rm -f "${merged_tif}"
fi
if [[ ! -s "${merged_tif}" ]]; then
  log "tiffcp nicht verfuegbar oder fehlgeschlagen, versuche ImageMagick"
  convert "${tiffs[@]}" -compress lzw "${merged_tif}" >&2 || rm -f "${merged_tif}"
fi
if [[ ! -s "${merged_tif}" ]]; then
  log "Konnte keine mehrseitige TIF erzeugen"
  exit 1
fi

pdf="${work}/merged.pdf"
if command -v tiff2pdf >/dev/null 2>&1; then
  if [[ "${all_jpeg}" == "true" ]]; then
    tiff2pdf -j -q 92 -o "${pdf}" "${merged_tif}" >&2 || rm -f "${pdf}"
  else
    tiff2pdf -z -o "${pdf}" "${merged_tif}" >&2 || rm -f "${pdf}"
  fi
fi
if [[ ! -s "${pdf}" ]]; then
  log "tiff2pdf nicht verfuegbar oder fehlgeschlagen, versuche ImageMagick"
  convert "${merged_tif}" -compress zip "${pdf}" >&2 || rm -f "${pdf}"
fi

if [[ -s "${pdf}" ]]; then
  mv -f "${pdf}" "${out_base}.pdf"
  printf '%s\n' "${out_base}.pdf"
  exit 0
fi

log "PDF fehlgeschlagen, liefere mehrseitige TIF"
mv -f "${merged_tif}" "${out_base}.tif"
printf '%s\n' "${out_base}.tif"
