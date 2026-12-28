# Änderungsprotokoll

## 1.0.27

- Behoben: Gleichnamige Dateien aus verschiedenen Ordnern überschrieben sich im Index. Von geänderten Dateien blieben alte Textstellen zurück.
- Behoben: Hochgeladene Dateien blieben unvollständig im Index, wenn Ollama währenddessen nicht erreichbar war.
- Mehrseitige TIFF-Dateien werden ganz gelesen, nicht nur die erste Seite.
- Ist die Claude-Schnittstelle nicht nutzbar, steht der Grund jetzt im Protokoll.

## 1.0.26

- Behoben: War Ollama beim Indexieren nicht erreichbar, blieb ein Dokument dauerhaft unvollständig im Index. Es wird jetzt beim nächsten Lauf wiederholt.
- Weniger Rechenaufwand beim Indexieren: ein überflüssiger letzter Textabschnitt entfällt.

## 1.0.25

- Ungeeignete Modelle sind in der Auswahl gekennzeichnet, die Suche startet erst auf Knopfdruck.

## 1.0.24

- Behoben: Start und Zugriff über Home Assistant sind zuverlässiger; Fehler von Ollama werden mit Modell und Hinweis angezeigt.

Ältere Versionen: [Fortschritt](https://github.com/magicx78/ha-scanservjs-addon/blob/main/PROGRESS.md)
