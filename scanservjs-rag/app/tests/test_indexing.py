import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import MagicMock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from lib.chunker import DocumentChunker, _split_text
from lib.watcher import index_document


class TestSplitText(unittest.TestCase):
    def test_kein_chunk_nur_aus_ueberlappung(self):
        text = "".join(chr(97 + i % 26) for i in range(1450))
        chunks = _split_text(text)
        self.assertEqual([len(c) for c in chunks], [800, 800])
        self.assertTrue(chunks[-1].endswith(text[-20:]))

    def test_ganzer_text_bleibt_erhalten(self):
        text = "".join(chr(97 + i % 26) for i in range(5000))
        chunks = _split_text(text)
        self.assertEqual(chunks[0] + "".join(c[150:] for c in chunks[1:]), text)


class TestIndexDocument(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.file = Path(self.tmp.name) / "a.txt"
        self.file.write_text("x" * 2000)
        self.db = MagicMock()
        self.db.is_indexed.return_value = False
        self.db.add_document.side_effect = lambda name, chunks, embeddings: len(chunks)
        self.embedder = MagicMock()
        self.embedder.embed.return_value = [0.1]

    def index(self):
        return index_document(self.file, self.db, self.embedder, DocumentChunker(), "test")

    def test_indexiert_mit_quelle(self):
        self.assertEqual(self.index(), 3)
        chunks = self.db.add_document.call_args.args[1]
        self.assertEqual({c["source_label"] for c in chunks}, {"test"})

    def test_fehlendes_embedding_speichert_nichts(self):
        self.embedder.embed.side_effect = [[0.1], []]
        with self.assertRaises(RuntimeError):
            self.index()
        self.db.add_document.assert_not_called()

    def test_schon_indexiert_und_ohne_text(self):
        self.db.is_indexed.return_value = True
        self.assertIsNone(self.index())
        self.db.is_indexed.return_value = False
        self.file.write_text("")
        self.assertEqual(self.index(), 0)


if __name__ == "__main__":
    unittest.main()
