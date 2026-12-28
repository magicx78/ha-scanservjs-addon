"""
Watch-Folder: Überwacht einen oder mehrere Ordner auf neue Dokumente und indexiert sie automatisch.

Unterstützt:
- Paperless archive (/share/paperless/media/documents/archive) — rekursiv
- Eigener Inbox-Ordner (/share/rag-inbox) — flach
"""

import logging
import os
import threading
import time
from pathlib import Path

from watchdog.events import FileSystemEventHandler, FileCreatedEvent, FileMovedEvent
from watchdog.observers import Observer

from lib.chunker import DocumentChunker, SUPPORTED_EXTENSIONS, calculate_md5
from lib.embedder import OllamaEmbedder
from lib.vector_db import VectorDB

logger = logging.getLogger("watcher")


def index_document(
    file_path: Path,
    db: VectorDB,
    embedder: OllamaEmbedder,
    chunker: DocumentChunker,
    source_label: str,
) -> int | None:
    """Indexiert eine Datei. None = schon indexiert, 0 = kein Text gefunden.

    Fehlt ein Embedding (Ollama nicht erreichbar), wird nichts gespeichert. Sonst
    gaelte das Dokument per MD5 als indexiert und bliebe fuer immer unvollstaendig.
    """
    if db.is_indexed(calculate_md5(file_path)):
        return None

    chunks = chunker.chunk_file(file_path)
    embeddings = []
    for chunk in chunks:
        chunk["source_label"] = source_label
        chunk["source"] = str(file_path)
        embedding = embedder.embed(chunk["text"])
        if not embedding:
            raise RuntimeError("Embedding fehlgeschlagen, Dokument wird nicht indexiert")
        embeddings.append(embedding)

    return db.add_document(file_path.name, chunks, embeddings) if chunks else 0


class _DocumentHandler(FileSystemEventHandler):
    def __init__(
        self,
        db: VectorDB,
        embedder: OllamaEmbedder,
        chunker: DocumentChunker,
        source_label: str = "watch",
        on_indexed: callable = None,
    ):
        self._db = db
        self._embedder = embedder
        self._chunker = chunker
        self._source_label = source_label
        self._on_indexed = on_indexed
        self._processing: set[str] = set()
        self._lock = threading.Lock()

    def _should_process(self, path: str) -> bool:
        suffix = Path(path).suffix.lower()
        return suffix in SUPPORTED_EXTENSIONS

    def _wait_for_file(self, path: str, timeout: int = 30) -> bool:
        """Wartet bis Datei vollständig geschrieben wurde."""
        deadline = time.time() + timeout
        last_size = -1
        while time.time() < deadline:
            try:
                size = os.path.getsize(path)
                if size == last_size and size > 0:
                    return True
                last_size = size
                time.sleep(0.5)
            except OSError:
                time.sleep(0.5)
        return False

    def _index_file(self, path: str):
        with self._lock:
            if path in self._processing:
                return
            self._processing.add(path)

        try:
            file_path = Path(path)
            if not file_path.exists():
                return

            if not self._wait_for_file(path):
                logger.warning(f"Datei-Timeout: {path}")
                return

            logger.info(f"[{self._source_label}] Indexiere: {file_path.name}")
            added = index_document(file_path, self._db, self._embedder, self._chunker, self._source_label)
            if added is None:
                logger.info(f"Bereits indexiert (MD5): {file_path.name}")
                return
            if not added:
                logger.warning(f"Keine Chunks extrahiert: {file_path.name}")
                return

            logger.info(f"[{self._source_label}] Indexiert: {file_path.name} — {added} Chunks")

            if self._on_indexed:
                self._on_indexed(file_path.name, added, self._source_label)

        except Exception as exc:
            logger.error(f"Fehler beim Indexieren von {path}: {exc}", exc_info=True)
        finally:
            with self._lock:
                self._processing.discard(path)

    def on_created(self, event):
        if not event.is_directory and self._should_process(event.src_path):
            threading.Thread(
                target=self._index_file,
                args=(event.src_path,),
                daemon=True,
            ).start()

    def on_moved(self, event):
        if not event.is_directory and self._should_process(event.dest_path):
            threading.Thread(
                target=self._index_file,
                args=(event.dest_path,),
                daemon=True,
            ).start()


class FolderWatcher:
    """Überwacht einen Ordner und indexiert neue Dokumente automatisch."""

    def __init__(
        self,
        watch_folder: str,
        db: VectorDB,
        embedder: OllamaEmbedder,
        ocr_lang: str = "deu+eng",
        source_label: str = "watch",
        recursive: bool = False,
        on_indexed: callable = None,
    ):
        self._watch_folder = watch_folder
        self._db = db
        self._embedder = embedder
        self._chunker = DocumentChunker(ocr_lang=ocr_lang)
        self._source_label = source_label
        self._recursive = recursive
        self._on_indexed = on_indexed
        self._observer: Observer | None = None
        self._running = False

    def start(self):
        if self._running:
            return

        folder = Path(self._watch_folder)
        if not folder.exists():
            logger.warning(f"Watch-Ordner existiert nicht: {self._watch_folder}")
            return

        handler = _DocumentHandler(
            db=self._db,
            embedder=self._embedder,
            chunker=self._chunker,
            source_label=self._source_label,
            on_indexed=self._on_indexed,
        )
        self._observer = Observer()
        self._observer.schedule(handler, str(folder), recursive=self._recursive)
        self._observer.start()
        self._running = True
        logger.info(f"Watch aktiv [{self._source_label}]: {self._watch_folder} (rekursiv={self._recursive})")

    def stop(self):
        if self._observer and self._running:
            self._observer.stop()
            self._observer.join(timeout=5)
            self._running = False

    @property
    def is_running(self) -> bool:
        return self._running

    def index_existing(self):
        """Indexiert alle bereits vorhandenen Dateien im Watch-Ordner (Erstlauf)."""
        folder = Path(self._watch_folder)
        if not folder.exists():
            return

        glob = folder.rglob("*") if self._recursive else folder.iterdir()

        for file_path in sorted(glob):
            if file_path.is_file() and DocumentChunker.is_supported(file_path):
                try:
                    added = index_document(file_path, self._db, self._embedder, self._chunker, self._source_label)
                    if not added:
                        continue

                    logger.info(f"[{self._source_label}] Erstlauf: {file_path.name} — {added} Chunks")

                    if self._on_indexed:
                        self._on_indexed(file_path.name, added, self._source_label)

                except Exception as exc:
                    logger.error(f"Erstlauf Fehler {file_path.name}: {exc}")


class MultiWatcher:
    """Verwaltet mehrere FolderWatcher gleichzeitig."""

    def __init__(self, watchers: list[FolderWatcher]):
        self._watchers = watchers

    def start_all(self):
        for w in self._watchers:
            w.start()

    def index_all_existing(self):
        """Indexiert Bestandsdokumente aller Watcher (in separaten Threads)."""
        threads = []
        for w in self._watchers:
            t = threading.Thread(target=w.index_existing, daemon=True)
            t.start()
            threads.append(t)
        return threads

    def reindex(self) -> list:
        """Triggert index_existing() erneut auf allen Watchern (Background)."""
        return self.index_all_existing()

    def stop_all(self):
        for w in self._watchers:
            w.stop()

    @property
    def running_count(self) -> int:
        return sum(1 for w in self._watchers if w.is_running)

    @property
    def watchers(self) -> list[FolderWatcher]:
        return self._watchers
