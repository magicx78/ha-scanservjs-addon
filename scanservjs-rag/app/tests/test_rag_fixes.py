import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from PIL import Image

from lib import chunker
from lib.rag import REFINE_PROMPT, RAGEngine
from lib.vector_db import VectorDB


def chunks(source, texts, md5):
    return [{"text": t, "page": 1, "chunk_index": i, "filename": Path(source).name, "source": source, "md5": md5}
            for i, t in enumerate(texts)]


class TestVectorDB(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(tmp.cleanup)
        self.db = VectorDB(tmp.name)

    def add(self, source, texts, md5):
        self.db.add_document(Path(source).name, chunks(source, texts, md5), [[0.1, 0.2]] * len(texts))

    def texts(self):
        return sorted(self.db._collection.get()["documents"])

    def test_kuerzere_neue_fassung_hinterlaesst_keine_reste(self):
        self.add("/a/x.pdf", ["alt1", "alt2", "alt3"], "m1")
        self.add("/a/x.pdf", ["neu1"], "m2")
        self.assertEqual(self.texts(), ["neu1"])

    def test_gleicher_name_in_zwei_ordnern(self):
        self.add("/a/x.pdf", ["A"], "m1")
        self.add("/b/x.pdf", ["B"], "m2")
        self.assertEqual(self.texts(), ["A", "B"])


class TestRest(unittest.TestCase):
    def test_mehrseitiges_tiff_wird_ganz_gelesen(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "s.tif"
            pages = [Image.new("L", (10, 10), c) for c in (0, 100, 200)]
            pages[0].save(path, save_all=True, append_images=pages[1:])
            with patch.object(chunker.pytesseract, "image_to_string", side_effect=lambda img, lang: f"Ton {img.getpixel((0, 0))}"):
                result = chunker.DocumentChunker().chunk_file(path)
        self.assertEqual([(c["page"], c["text"]) for c in result], [(1, "Ton 0"), (2, "Ton 100"), (3, "Ton 200")])

    def test_claude_bekommt_den_passenden_prompt(self):
        engine = RAGEngine("http://x", use_claude=True, anthropic_api_key="k")
        with patch.object(engine, "_answer_claude", return_value="ok") as call:
            list(engine.answer_stream("F", [{"text": "t"}], mode="refine", current_answer="alt"))
        self.assertEqual(call.call_args.args[1], REFINE_PROMPT)


if __name__ == "__main__":
    unittest.main()
