#!/usr/bin/env python3
"""
Paperless-ngx Post-Consumption Script
Automatische KI-gestuetzte Dokumentenklassifikation via Claude API

Konfiguration: /config/scripts/config.yaml
Log:           /config/scripts/auto_consume.log
"""

import json
import logging
import logging.handlers
import os
import re
import sys
from datetime import datetime, timezone
from pathlib import Path

SCRIPT_DIR = Path(__file__).parent
sys.path.insert(0, str(SCRIPT_DIR))

DATENFRESSER_CACHE_DIR = Path("/share/datenfresser/cache")

import yaml  # noqa: E402 (nach sys.path-Setup)

from claude_namer import ClaudeNamer
from duplicate_check import DuplicateChecker
from ha_notify import HANotifier
from paperless_api import PaperlessAPI


# ---------------------------------------------------------------------------
# Hilfsfunktionen
# ---------------------------------------------------------------------------

_REQUIRED_KEYS = [
    "paperless_url",
    "paperless_token",
]

_ENV_OVERRIDES = {
    "paperless_url":      "PAPERLESS_URL",
    "paperless_token":    "PAPERLESS_TOKEN",
    "anthropic_api_key":  "ANTHROPIC_API_KEY",
    "ha_url":             "HA_URL",
    "ha_token":           "HA_TOKEN",
    "ha_notify_target":   "HA_NOTIFY_TARGET",
}


def load_config() -> dict:
    cfg_path = SCRIPT_DIR / "config.yaml"
    try:
        with open(cfg_path, "r", encoding="utf-8") as fh:
            cfg = yaml.safe_load(fh) or {}
    except FileNotFoundError:
        cfg = {}

    # Umgebungsvariablen ueberschreiben YAML-Werte (secrets-safe)
    for key, env_var in _ENV_OVERRIDES.items():
        val = os.environ.get(env_var)
        if val:
            cfg[key] = val

    # Pflichtfelder pruefen
    required = list(_REQUIRED_KEYS)
    if cfg.get("claude_access_type") != "ollama":
        required.append("anthropic_api_key")  # Ollama braucht keinen API-Key
    missing = [k for k in required if not cfg.get(k)]
    if missing:
        print(
            f"[CRITICAL] Fehlende Pflicht-Konfiguration: {', '.join(missing)}\n"
            f"  Setze in config.yaml oder als Umgebungsvariable "
            f"({', '.join(_ENV_OVERRIDES[k] for k in missing)}).",
            file=sys.stderr,
        )
        sys.exit(1)

    return cfg


def setup_logging(log_level: str) -> logging.Logger:
    logger = logging.getLogger("auto_consume")
    logger.setLevel(getattr(logging, log_level.upper(), logging.INFO))

    # Rolling-Logfile (5 MB, 3 Backups)
    file_handler = logging.handlers.RotatingFileHandler(
        Path("/data/auto_consume.log"),
        maxBytes=5 * 1024 * 1024,
        backupCount=3,
        encoding="utf-8",
    )
    file_handler.setFormatter(
        logging.Formatter(
            "%(asctime)s [%(levelname)s] %(message)s",
            datefmt="%Y-%m-%d %H:%M:%S",
        )
    )
    logger.addHandler(file_handler)

    # Zusaetzlich stderr, damit Paperless den Output ins Container-Log schreibt
    stderr_handler = logging.StreamHandler(sys.stderr)
    stderr_handler.setFormatter(logging.Formatter("[%(levelname)s] %(message)s"))
    logger.addHandler(stderr_handler)

    return logger


# Gleiche Datei wie datenfresser.py und reclassify.py; ha_sensors.py liest sie.
KI_STATUS_FILE = Path("/data/ki-status.json")


def _write_ki_status(title: str, tags: list, doc_id: str) -> None:
    payload = json.dumps(
        {
            "updated": datetime.now(timezone.utc).isoformat(),
            "last_doc": {"id": int(doc_id), "title": title, "tags": tags},
        },
        ensure_ascii=False,
    )
    try:
        KI_STATUS_FILE.write_text(payload, encoding="utf-8")
    except OSError:
        pass


def sanitize(text: str) -> str:
    """Entfernt Umlaute und Sonderzeichen fuer Dateinamen.

    Regeln:  ä→ae  ö→oe  ü→ue  ß→ss  Ä→Ae  Ö→Oe  Ü→Ue
             Leerzeichen → Bindestrich
             alle weiteren Nicht-Wortzeichen (ausser -.) entfernen
    """
    for src, dst in (
        ("ä", "ae"), ("ö", "oe"), ("ü", "ue"), ("ß", "ss"),
        ("Ä", "Ae"), ("Ö", "Oe"), ("Ü", "Ue"),
        (" ", "-"),
    ):
        text = text.replace(src, dst)
    text = re.sub(r"[^\w\-\.]", "", text)
    return text


def build_title(result: dict) -> str:
    """Baut Dokumententitel nach Schema:
    JJJJ-MM-TT_Kategorie_Beschreibung_[Tag1][Tag2]...[Tag10]
    """
    datum = result.get("datum") or "0000-00-00"
    kategorie = sanitize(result.get("kategorie") or "Sonstiges")
    beschreibung = sanitize(result.get("beschreibung") or "Unbekannt")
    tags = [t for t in (result.get("tags") or []) if t][:10]
    tag_str = "".join(f"[{sanitize(str(t))}]" for t in tags)

    parts = [datum, kategorie, beschreibung]
    if tag_str:
        parts.append(tag_str)
    return "_".join(parts)[:128]


def load_datenfresser_classification(filename: str, logger: logging.Logger) -> dict:
    """Lädt vorberechnete Classification aus Datenfresser-Cache (falls vorhanden).

    Returns: dict mit Klassifikation oder {} falls nicht vorhanden.
    """
    if not DATENFRESSER_CACHE_DIR.exists():
        return {}

    # Entferne .pdf/.jpg etc, füge .json hinzu
    base_name = Path(filename).stem
    json_name = f"{base_name}.json"
    json_path = DATENFRESSER_CACHE_DIR / json_name

    if not json_path.exists():
        return {}

    try:
        data = json.loads(json_path.read_text(encoding="utf-8"))
        logger.debug(f"Datenfresser-Cache geladen: {json_name}")
        # Nach Anwendung: JSON löschen
        try:
            json_path.unlink()
        except OSError as exc:
            logger.debug(f"Fehler beim Löschen von {json_name}: {exc}")
        return data
    except Exception as exc:
        logger.warning(f"Fehler beim Laden von {json_name}: {exc}")
        return {}


# ---------------------------------------------------------------------------
# Hauptlogik
# ---------------------------------------------------------------------------

def main() -> None:
    # Konfiguration laden
    try:
        config = load_config()
    except Exception as exc:
        print(f"[CRITICAL] config.yaml konnte nicht geladen werden: {exc}", file=sys.stderr)
        sys.exit(1)

    logger = setup_logging(config.get("log_level", "INFO"))

    # Paperless-Umgebungsvariablen
    doc_id = os.environ.get("DOCUMENT_ID")
    doc_filename = os.environ.get("DOCUMENT_FILE_NAME", "unknown.pdf")
    doc_source = os.environ.get("DOCUMENT_SOURCE_PATH", "")

    if not doc_id:
        logger.error("DOCUMENT_ID nicht gesetzt – Script wird beendet")
        sys.exit(1)

    logger.info(f"Verarbeite Dokument ID={doc_id} | Datei={doc_filename}")

    paperless = PaperlessAPI(config, logger)
    namer = ClaudeNamer(config, logger)
    notifier = HANotifier(config, logger)
    checker = DuplicateChecker(Path("/data/document_hashes.db"), logger)

    try:
        # --- 1. Duplikat-Erkennung ---
        md5 = None
        source_path = Path(doc_source) if doc_source else None

        if source_path and source_path.exists():
            md5 = checker.calculate_md5(source_path)
            is_dup, original = checker.is_duplicate(md5)
            if is_dup:
                logger.warning(f"Duplikat erkannt: {doc_filename!r} identisch mit {original!r}")
                paperless.add_tag(doc_id, "Duplikat")
                notifier.notify_duplicate(doc_filename, original)
                return
        else:
            if doc_source:
                logger.warning(f"Quelldatei nicht erreichbar: {doc_source!r}")
            else:
                logger.debug("Kein DOCUMENT_SOURCE_PATH gesetzt (Polling-Modus)")

        # --- 2. Datenfresser-Classification laden (falls vorhanden) ---
        datenfresser_result = load_datenfresser_classification(doc_filename, logger)

        # Spezialfall: Datenfresser-Duplikat erkannt
        if datenfresser_result and datenfresser_result.get("is_duplicate"):
            logger.info(f"Datenfresser-Duplikat erkannt: {doc_filename}")
            paperless.add_tag(doc_id, "Duplikat")
            notifier.notify_warning(
                f"Duplikat erkannt: {doc_filename} "
                f"(Original: {datenfresser_result.get('original', '?')})"
            )
            # Hash registrieren falls möglich
            if source_path and source_path.exists():
                try:
                    md5 = checker.calculate_md5(source_path)
                    checker.register_document(md5, doc_filename, doc_id)
                except OSError as exc:
                    logger.debug(f"MD5 konnte nicht berechnet werden: {exc}")
            return

        # Normale Klassifikation (wenn keine Duplikat)
        if datenfresser_result:
            logger.info(f"Verwende Datenfresser-Classification für {doc_filename}")
            result = datenfresser_result
        else:
            # --- 3. OCR-Text holen (nur falls Datenfresser-Classification nicht vorhanden) ---
            ocr_text = paperless.get_document_content(doc_id)

            if not ocr_text and source_path and source_path.exists():
                logger.info("Paperless-Content leer – versuche PDF-Direktextraktion")
                try:
                    from pdfminer.high_level import extract_text as pdf_extract  # type: ignore
                    ocr_text = pdf_extract(str(source_path), maxpages=2) or ""
                except Exception as exc:
                    logger.warning(f"PDF-Fallback fehlgeschlagen: {exc}")

            if not (ocr_text and ocr_text.strip()):
                logger.warning("Kein OCR-Text verfuegbar – Dokument wird mit [Pruefen] markiert")
                paperless.add_tag(doc_id, "Pruefen")
                notifier.notify_warning(
                    f"Kein OCR-Text fuer Dokument {doc_id} ({doc_filename}) – bitte manuell pruefen"
                )
                return

            # --- 4. Claude API: Klassifikation (fallback wenn kein Datenfresser-Cache) ---
            result = namer.classify(ocr_text[:5000])

        # --- 5. Paperless-Metadaten aktualisieren ---
        title = build_title(result)
        updated = paperless.update_document(
            doc_id=doc_id,
            title=title,
            correspondent=result.get("firma") or result.get("person"),
            document_type=result.get("kategorie"),
            tags=result.get("tags") or [],
            created=result.get("datum"),
        )
        if not updated:
            # Ohne Marker bleibt das Dokument fuer den naechsten Durchlauf offen.
            logger.error(f"Dokument {doc_id}: Metadaten nicht gespeichert – neuer Versuch beim naechsten Durchlauf")
            return

        # --- 6. Konfidenz-Check ---
        # 0.0 ist ein gueltiger Wert (KI-Fehler), nur ein fehlender Wert zaehlt als 1.0
        konfidenz: float = float(1.0 if result.get("konfidenz") is None else result["konfidenz"])
        min_konfidenz: float = float(config.get("min_konfidenz", 0.7))

        if konfidenz < min_konfidenz:
            logger.warning(
                f"Niedrige Konfidenz ({konfidenz:.0%}) fuer {title!r} – Tag [Pruefen] wird gesetzt"
            )
            paperless.add_tag(doc_id, "Pruefen")
            notifier.notify_warning(
                f"Konfidenz {konfidenz:.0%} fuer \u201e{title}\u201c – bitte manuell pruefen"
            )

        # --- 7. Hash registrieren ---
        if md5:
            checker.register_document(md5, doc_filename, doc_id)

        # --- 8. KI-Verarbeitet-Marker setzen (nur bei echter Klassifikation) ---
        is_fallback = (konfidenz == 0.0 and "KI-Fehler" in (result.get("tags") or []))
        if not is_fallback:
            paperless.add_tag(doc_id, "KI-Verarbeitet")

        # --- 9. KI-Status für scanservjs UI schreiben ---
        _write_ki_status(title, result.get("tags") or [], doc_id)

        # --- 10. Erfolgs-Benachrichtigung ---
        if is_fallback:
            notifier.notify_warning(
                f"KI-Klassifikation fehlgeschlagen fuer Dokument {doc_id} ({doc_filename}) "
                f"– bitte manuell pruefen"
            )
            logger.warning(f"Dokument {doc_id} mit KI-Fehler-Fallback verarbeitet: {title}")
        else:
            notifier.notify_success(title, result.get("kategorie", "?"), konfidenz)
            logger.info(f"Dokument {doc_id} erfolgreich verarbeitet: {title}")

    except Exception as exc:
        # Paperless laeuft weiter – kein sys.exit(1)
        logger.error(
            f"Unbehandelter Fehler bei Dokument {doc_id}: {exc}",
            exc_info=True,
        )


if __name__ == "__main__":
    main()
