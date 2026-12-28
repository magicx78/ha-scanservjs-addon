"""Tests für datenfresser.py und auto_consume.py: Konfiguration, Status, Fehlerfälle."""

import json
import sys
import time
from pathlib import Path
from unittest.mock import MagicMock, patch

import pytest
import yaml

SCRIPTS = Path(__file__).parent.parent
sys.path.insert(0, str(SCRIPTS))

import auto_consume  # noqa: E402
import datenfresser  # noqa: E402
from claude_namer import ClaudeNamer  # noqa: E402

RESULT = {
    "datum": "2024-01-31", "kategorie": "Rechnung", "beschreibung": "Telekom-Rechnung",
    "tags": ["Telekom"], "person": None, "firma": "Telekom", "konfidenz": 0.9,
}


@pytest.fixture
def dirs(tmp_path, monkeypatch):
    monkeypatch.setattr(datenfresser, "STATUS_FILE", tmp_path / "status.json")
    monkeypatch.setattr(datenfresser, "DATENFRESSER_CACHE_DIR", tmp_path / "cache")
    monkeypatch.setattr(datenfresser, "write_ki_status", lambda **kwargs: None)
    result = {}
    for name in ("inbox", "consume", "dup", "errors", "unsupported"):
        result[name] = tmp_path / name
        result[name].mkdir()
    return result


def poll(dirs, logger, tmp_path, namer=None):
    def fake_ocr(src, dest, lang, log):
        out = dest / f"{src.stem}.pdf"
        out.write_bytes(src.read_bytes())
        return out

    checker = datenfresser.DuplicateChecker(tmp_path / "hashes.db", logger)
    with patch.object(datenfresser, "run_ocr", fake_ocr), \
            patch.object(datenfresser, "extract_text_from_pdf", return_value="Text"):
        datenfresser.watch_once(
            dirs["inbox"], dirs["consume"], dirs["dup"], dirs["errors"], dirs["unsupported"],
            checker, "deu", set(), {}, logger, namer, MagicMock() if namer else None,
        )


@pytest.mark.parametrize("module", [datenfresser, auto_consume])
def test_config_neben_den_scripts(module, tmp_path, monkeypatch):
    """run.sh schreibt /opt/paperless-ai/config.yaml, genau dort muss gelesen werden."""
    monkeypatch.setattr(module, "SCRIPT_DIR", tmp_path)
    (tmp_path / "config.yaml").write_text(yaml.safe_dump({
        "paperless_url": "http://x", "paperless_token": "t", "claude_access_type": "ollama",
    }))
    assert module.load_config()["claude_access_type"] == "ollama"


def test_api_key_nur_ohne_ollama_pflicht(tmp_path, monkeypatch):
    monkeypatch.setattr(auto_consume, "SCRIPT_DIR", tmp_path)
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    (tmp_path / "config.yaml").write_text(yaml.safe_dump({"paperless_url": "http://x", "paperless_token": "t"}))
    with pytest.raises(SystemExit):
        auto_consume.load_config()


def test_wartet_einmal_fuer_alle_dateien(tmp_path, dirs, mock_logger):
    for i in range(5):
        (dirs["inbox"] / f"scan{i}.pdf").write_text(f"Inhalt {i}")
    (dirs["inbox"] / "leer.pdf").touch()
    (dirs["inbox"] / "tabelle.xlsx").write_text("x")
    started = time.monotonic()
    poll(dirs, mock_logger, tmp_path)
    assert time.monotonic() - started < 4
    assert len(list(dirs["consume"].iterdir())) == 5
    assert [p.name for p in dirs["inbox"].iterdir()] == ["leer.pdf"]
    assert [p.name for p in dirs["unsupported"].iterdir()] == ["tabelle.xlsx"]


def test_cache_enthaelt_beschreibung(tmp_path, dirs, mock_logger):
    (dirs["inbox"] / "a.pdf").write_text("a")
    namer = MagicMock()
    namer.classify.return_value = dict(RESULT)
    poll(dirs, mock_logger, tmp_path, namer)
    cached = json.loads((tmp_path / "cache" / "a.json").read_text())
    assert auto_consume.build_title(cached) == "2024-01-31_Rechnung_Telekom-Rechnung_[Telekom]"


def test_ki_fehler_landet_nicht_im_cache(tmp_path, dirs, mock_logger):
    (dirs["inbox"] / "a.pdf").write_text("a")
    namer = MagicMock()
    namer.classify.return_value = {**RESULT, "tags": ["KI-Fehler"], "konfidenz": 0.0}
    poll(dirs, mock_logger, tmp_path, namer)
    assert not (tmp_path / "cache" / "a.json").exists()
    assert (dirs["consume"] / "a.pdf").exists()


def test_status_behaelt_letztes_dokument(tmp_path, dirs, mock_logger):
    (dirs["inbox"] / "a.pdf").write_text("a")
    poll(dirs, mock_logger, tmp_path)
    poll(dirs, mock_logger, tmp_path)
    status = json.loads((tmp_path / "status.json").read_text())
    assert status["last_document"] == "a.pdf"
    written = time.strptime(status["updated"], "%Y-%m-%dT%H:%M:%SZ")
    assert abs(time.mktime(written) - time.mktime(time.gmtime())) < 60


def _run_auto_consume(tmp_path, monkeypatch, result):
    paperless, notifier = MagicMock(), MagicMock()
    paperless.get_document_content.return_value = "Text"
    namer = MagicMock()
    namer.classify.return_value = result
    monkeypatch.setenv("DOCUMENT_ID", "7")
    monkeypatch.delenv("DOCUMENT_SOURCE_PATH", raising=False)
    monkeypatch.setattr(auto_consume, "load_config", lambda: {"min_konfidenz": 0.7})
    monkeypatch.setattr(auto_consume, "setup_logging", lambda level: MagicMock())
    monkeypatch.setattr(auto_consume, "KI_STATUS_FILE", tmp_path / "ki.json")
    monkeypatch.setattr(auto_consume, "DATENFRESSER_CACHE_DIR", tmp_path / "nichts")
    monkeypatch.setattr(auto_consume, "PaperlessAPI", lambda *a: paperless)
    monkeypatch.setattr(auto_consume, "ClaudeNamer", lambda *a: namer)
    monkeypatch.setattr(auto_consume, "HANotifier", lambda *a: notifier)
    monkeypatch.setattr(auto_consume, "DuplicateChecker", lambda *a: MagicMock())
    auto_consume.main()
    return [c.args[1] for c in paperless.add_tag.call_args_list], notifier


def test_ki_fehler_gilt_nicht_als_erfolg(tmp_path, monkeypatch):
    tags, notifier = _run_auto_consume(tmp_path, monkeypatch, {**RESULT, "tags": ["KI-Fehler"], "konfidenz": 0.0})
    assert tags == ["Pruefen"]
    notifier.notify_success.assert_not_called()


def test_erfolg_schreibt_ki_status(tmp_path, monkeypatch):
    tags, notifier = _run_auto_consume(tmp_path, monkeypatch, dict(RESULT))
    assert tags == ["KI-Verarbeitet"]
    notifier.notify_success.assert_called_once()
    assert json.loads((tmp_path / "ki.json").read_text())["last_doc"]["id"] == 7


@pytest.mark.parametrize("failing", ["Tags", "Dateiname"])
def test_halbes_ergebnis_ist_ki_fehler_und_nicht_im_cache(tmp_path, mock_logger, failing):
    namer = ClaudeNamer({"claude_access_type": "ollama", "cache_db_path": str(tmp_path / "c.db")}, mock_logger)
    with patch.object(namer, "_call_with_retry",
                      side_effect=lambda t, p, f, context: None if context == failing else {k: RESULT[k] for k in f}):
        result = namer.classify("Text")
    assert result["konfidenz"] == 0.0
    assert "KI-Fehler" in result["tags"]
    with patch.object(namer, "_call_with_retry", side_effect=lambda t, p, f, context: {k: RESULT[k] for k in f}) as call:
        assert namer.classify("Text")["konfidenz"] == 0.9
        assert call.call_count == 2


def test_gleicher_dateiname_wird_wieder_erkannt(tmp_path, dirs, mock_logger):
    """Gleicher Name in derselben Laufzeit: beide kommen an, keine ueberschreibt die andere."""
    checker = datenfresser.DuplicateChecker(tmp_path / "hashes.db", mock_logger)
    seen: set = set()

    def fake_ocr(src, dest, lang, log):
        (dest / f"{src.stem}.pdf").write_bytes(src.read_bytes())
        return dest / f"{src.stem}.pdf"

    with patch.object(datenfresser, "run_ocr", fake_ocr), \
            patch.object(datenfresser, "stable_files", lambda paths: set(paths)):
        for content in ("eins", "zwei"):
            (dirs["inbox"] / "Scan.pdf").write_text(content)
            datenfresser.watch_once(
                dirs["inbox"], dirs["consume"], dirs["dup"], dirs["errors"], dirs["unsupported"],
                checker, "deu", seen, {}, mock_logger,
            )
    assert {p.name: p.read_text() for p in dirs["consume"].iterdir()} == {"Scan.pdf": "eins", "Scan_2.pdf": "zwei"}
    assert list(dirs["inbox"].iterdir()) == []


def test_fehlgeschlagene_ablage_behaelt_das_original(tmp_path, dirs, mock_logger):
    (dirs["inbox"] / "a.pdf").write_text("a")
    namer = MagicMock()
    namer.classify.return_value = dict(RESULT)
    with patch.object(datenfresser.os, "replace", side_effect=OSError("voll")):
        poll(dirs, mock_logger, tmp_path, namer)
    assert (dirs["inbox"] / "a.pdf").exists()
    assert list(dirs["consume"].iterdir()) == []
    assert not (tmp_path / "cache" / "a.json").exists()


def test_gescheitertes_update_bekommt_keinen_marker(tmp_path, monkeypatch):
    monkeypatch.setattr(MagicMock, "update_document", MagicMock(return_value=False), raising=False)
    tags, notifier = _run_auto_consume(tmp_path, monkeypatch, dict(RESULT))
    assert tags == []
    notifier.notify_success.assert_not_called()
