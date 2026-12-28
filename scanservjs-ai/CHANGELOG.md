# Änderungsprotokoll

## 2.7.5

- Mehrseitige Scans aus der Oberfläche landen nicht mehr als ZIP im Paperless-Ordner: PDF-Einzelseiten kommen einzeln an, Bilder als ein PDF.

## 2.7.4

**Geändert**

- Weitere feste Vorgaben in den eingebauten KI-Prompts sind jetzt neutrale Platzhalter. Lohnabrechnungen bekommen immer den Tag `Lohn`. Eigene Angaben gehören in `custom_tags_rules`.

## 2.7.3

**Behoben**

- `upload_enabled`, `datenfresser_enabled`, `cache_enabled` und die `brother_*`-Schalter lassen sich jetzt wirklich abschalten.
- Betrieb mit Ollama verlangt keinen Anthropic-Schlüssel mehr.
- Gescheiterte KI-Klassifikation wird mit `Pruefen` markiert statt als Erfolg gemeldet.
- Der Datenfresser nutzt jetzt seine Konfiguration und die KI; bisher lief er immer mit Standardpfaden und ohne KI.
- PDF-Formate der Oberfläche und mehrseitige Tastenscans funktionieren wieder vollständig.

**Geändert**

- Die eingebauten KI-Prompts enthalten nur noch Platzhalter. Eigene Personen, Orte und Firmen gehören in `custom_tags_rules`. Vorhandene Prompt-Dateien bleiben unverändert.
- Der Datenfresser arbeitet mehrere Dateien schneller ab, Brother-Pakete werden zwischengespeichert.

## 2.7.2

- Behoben: Installation und Update brachen beim Bau des Images ab.

## 2.7.1

- Die Scan-Kopie in den Datenfresser-Ordner richtet sich nach `datenfresser_enabled`.
- `brother_button_scan_format` nimmt nur noch `jpeg`, `jpg`, `png`, `tiff`, `tif` und `pdf` an.

## 2.7.0

- Neu: **Re-Classify**, vorhandene Paperless-Dokumente nachträglich per KI neu einordnen (`reclassify_on_start`, `reclassify_filter`, `reclassify_max_docs`).

## 2.6.0

- Neu: **Ollama** als lokale KI (`claude_access_type: ollama`, `ollama_url`, `ollama_model`).

## 2.5.1

- Tastenscans landen zusätzlich immer im Datenfresser-Ordner.

## 2.5.0

- Neu: Upload-Server für Handy und Browser (`upload_enabled`, `upload_port`, `upload_auth`).
- Neu: `binary_sensor.scanservjs_ki_active` und der Zugangstyp `pro_plan`.

Ältere Versionen und technische Details: [vollständiges Änderungsprotokoll](https://github.com/magicx78/ha-scanservjs-addon/blob/main/CHANGELOG.md)
