"""Tests für paperless_api.py, poll_new_docs.py und reclassify.py gegen ein nachgestelltes Paperless."""

import sys
from pathlib import Path
from unittest.mock import MagicMock

import pytest

sys.path.insert(0, str(Path(__file__).parent.parent))

import poll_new_docs  # noqa: E402
import reclassify  # noqa: E402
from paperless_api import PaperlessAPI  # noqa: E402

TAGS = {"Telekom": 1, "Wichtig": 2, "Pruefen": 3, "KI-Fehler": 4, "KI-Verarbeitet": 5, "Re-Klassifiziert": 6}


class FakeSession:
    def __init__(self, doc_tags=()):
        self.headers = {}
        self.doc_tags = list(doc_tags)
        self.patched = []
        self.queries = []

    def get(self, url, params=None, timeout=None):
        if url.endswith("/tags/"):
            name = (params or {}).get("name__iexact")
            payload = {"results": [{"id": TAGS[name]}] if name in TAGS else []}
        elif url.endswith("/documents/"):
            self.queries.append(dict(params))
            payload = {"results": []}
        else:
            payload = {"tags": self.doc_tags}
        return MagicMock(json=lambda: payload)

    def patch(self, url, json=None, timeout=None):
        self.patched.append(json)
        return MagicMock()


def update(session, logger, **kwargs):
    api = PaperlessAPI({"paperless_url": "http://x", "paperless_token": "t"}, logger)
    api.session = session
    values = {"title": "T", "correspondent": None, "document_type": None, "tags": ["Telekom"], "created": None}
    assert api.update_document("7", **{**values, **kwargs})
    return session.patched[-1]


def test_eigene_tags_bleiben_alte_meldungen_verschwinden(mock_logger):
    assert update(FakeSession([2, 3, 4]), mock_logger)["tags"] == [2, 1]


@pytest.mark.parametrize("created", ["2024-02-30", "2024-13-01", "gestern", "0000-00-00"])
def test_ungueltiges_datum_verhindert_das_update_nicht(mock_logger, created):
    assert "created" not in update(FakeSession(), mock_logger, created=created)


def test_teildatum_wird_ergaenzt(mock_logger):
    assert update(FakeSession(), mock_logger, created="2024-08-00")["created"].startswith("2024-08-01T")


def test_abfrage_schliesst_erledigte_dokumente_aus(monkeypatch):
    session = FakeSession()
    monkeypatch.setattr(poll_new_docs.requests, "Session", lambda: session)
    monkeypatch.setattr(poll_new_docs, "load_config", lambda: {"paperless_url": "http://x", "paperless_token": "t"})
    poll_new_docs._run()
    assert session.queries[0]["tags__id__none"] == "3,5"


@pytest.mark.parametrize("filter_str, excluded", [("", "5,6"), ("all", "6"), ("tag:Wichtig", "6"), ("older_than:30d", "6")])
def test_neuklassifizierung_laeuft_nicht_doppelt(mock_logger, filter_str, excluded):
    session = FakeSession()
    reclassify.get_documents_to_reclassify(session, "http://x/api", filter_str, 10, mock_logger)
    assert session.queries[0]["tags__id__none"] == excluded
