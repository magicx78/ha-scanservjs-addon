# Changelog

## [Unreleased]

### Added
- Workflow `ha-compat.yml`: prueft jeden Pull Request, `main` und taeglich die aktuelle Home-Assistant-Version (stable, taeglich auch beta). Konfiguration gegen das Schema des Supervisors, HA-Anbindung und Blueprint gegen ein echtes Home Assistant Core, Start aller drei Apps mit den Rechten, die neue Installationen seit Supervisor 2026.12.0 vergeben.

### Fixed
- Update-Dialog von Home Assistant zeigte „No changelog found“: Jede App hat jetzt eine eigene `CHANGELOG.md`. `ha-compat.yml` prueft, dass die aktuelle Version darin steht.
- **scanservjs-ai 2.7.2:** Installation und Update schlugen beim Bau des Images fehl (Rueckfrage von dpkg zu `/etc/ImageMagick-6/policy.xml`). Gleiche Loesung wie in scanservjs, einschliesslich der Freigabe von `convert @-` fuer die PDF-Pipelines.
- `build.yaml` entfernt, Basis-Images stehen jetzt im Dockerfile. Der Supervisor meldet `build.yaml` seit 2026.04.0 als veraltet und wird die Datei spaeter nicht mehr lesen. An den gebauten Images aendert sich nichts.

### Changed
- Releases auf GitHub tragen ab v1.13.1 die Version des Haupt-Add-ons. `release.yml` prueft den Tag nur noch gegen `scanservjs/config.yaml` und nimmt den Text aus `RELEASE_NOTES_<Tag>.md` oder `scanservjs/CHANGELOG.md`. Die Datei `VERSION` entfaellt.
- Dokumentation: Haupt-README auf Deutsch neu gestaltet (Banner `docs/images/readme-banner.svg`, Badge-Zeile, Abschnitte 01 bis 06) und an den Stand von scanservjs 1.8.0 angeglichen. Die ausfuehrliche Optionsreferenz steht neu in `scanservjs/DOCS.md`. Kein Code, keine Konfiguration und keine Version geaendert.

## [scanservjs 1.13.2] - 2026-12-31

### Fixed
- Links in den Fax-Benachrichtigungen (`ha-bridge.js`, `fax-api.js`) zeigen auf `/app/<slug>` statt auf `/hassio/ingress/<slug>`. Die alte Adresse hat Home Assistant im Lauf von 2026 entfernt, die neue gibt es seit 2026.2. `ha-compat.yml` prueft die Adresse mit.

## [scanservjs 1.13.1 / scanservjs-ai 2.7.6 / scanservjs-rag 1.0.27] - 2026-12-28

### Fixed (scanservjs)
- HA-Fax: Datum, Jahr oder eine kurze Zahl direkt hinter der Nummer im Dokumentnamen fuehrt in den Wartebereich. Vorher wurden die Ziffern teils angehaengt („Fax 0521 123456 05.12.2026“ ergab 052112345605) und das Fax ging an eine falsche Nummer.
- `normalizeNumber`: „(0)“ entfaellt hinter der Laendervorwahl.
- `pcfax-rx.py`: Bricht eine Sitzung ab, werden die schon empfangenen Seiten als Rohdaten in `/data/fax/failed` abgelegt. Unerwartete Antworten des Geraets beenden den Empfaenger nicht mehr.
- HA-Scan: Nur bekannte Dateiendungen werden aus dem Namen entfernt.

### Fixed (scanservjs, scanservjs-ai)
- `split_delim_lines` verlor den letzten Eintrag, ein einzelner Eintrag in `saned_net_hosts` oder `airscan_devices` blieb wirkungslos.
- `generic_scanner_ip`: Die Zeilen landeten in `airscan.conf` unter `[blacklist]` statt `[devices]`.
- Brother-Treiber: Downloads werden mit `dpkg-deb` geprueft, bevor sie installiert oder in `/data/brother-cache` gespeichert werden. `brother_driver_sha256` bricht bei Abweichung jetzt wirklich ab (die Pruefung lief in einem `||`-Aufruf ohne Wirkung).
- `ip route get` ohne Route und eine fehlgeschlagene Registrierung beendeten das Addon beim Start.
- Brother-IDs in gemischten Geraetelisten: Trennzeichen wechselt auf `|`.
- Tastenscans liegen nicht mehr zugleich im Paperless-Ordner und in der Datenfresser-Inbox (doppelte Dokumente).

### Fixed (scanservjs-ai)
- Datenfresser: gleiche Dateinamen werden wieder erkannt, die Ausgabe wird bei Bedarf nummeriert, OCR laeuft in einem Arbeitsordner und das fertige PDF kommt in einem Schritt nach consume. Das Original wird erst danach geloescht. Laeuft auch ohne KI-Zugang.
- `update_document` behaelt vorhandene Tags (ausser alten `Pruefen` und `KI-Fehler`), prueft das Datum, und `auto_consume.py` setzt `KI-Verarbeitet` nur noch nach erfolgreichem Speichern.
- `poll_new_docs.py` schliesst `KI-Verarbeitet`, `Pruefen` und `Duplikat` schon in der Abfrage aus.
- `reclassify.py` schliesst `Re-Klassifiziert` bei jedem Filter aus.
- `ai_poll_interval` wird auf 1 bis 59 begrenzt.

### Fixed (scanservjs-rag)
- Abschnitte sind nach Pfad statt Dateiname eindeutig; Reste einer frueheren Fassung werden entfernt. Uploads ohne vollstaendige Embeddings werden nicht gespeichert. Mehrseitige TIFF werden ganz gelesen. Claude bekommt beim Verfeinern den passenden Prompt, Fehler stehen im Protokoll.

### Tests
- Neue Tests zu fast allen Punkten oben. Die Tests von scanservjs-rag laufen jetzt in der CI.

## [scanservjs 1.13.0] - 2026-12-28

### Added (scanservjs)
- Option `fax_receive_preview` (Standard an): Vorschaubild der ersten Seite je empfangenem Fax unter `/media/.scanservjs-fax/` (nur mit HA-Anmeldung abrufbar, zufaelliger Name, nach 48 h geloescht). Das Ereignis `scanservjs_fax_received` nennt es als `image`, dazu `link` zur App.
- Blueprint `fax_empfangen_benachrichtigen.yaml`: Vorschaubild (abschaltbar), Antippen oeffnet die App. Funktioniert weiter mit aelteren Versionen, dann ohne Bild.

## [scanservjs 1.12.0 / scanservjs-ai 2.7.5] - 2026-12-28

### Changed
- Kein ZIP mehr, bei keinem Format: `afterScan` loest das ZIP, in das scanservjs mehrere Ausgabedateien packt, sofort in `<scan>_p01.<endung>`, `<scan>_p02.<endung>` usw. auf und loescht es. HA-Scan legt mehrere Dateien direkt einzeln ab. Laesst sich ein ZIP nicht lesen, bleibt es im Ausgabeordner (kein Scan geht verloren), wird aber nie kopiert.
- Paperless-Kopie wie bisher: PDF-Einzelblaetter je Seite ein Dokument, mehrere Bildseiten als ein PDF. Ist `output_dir` zugleich `copy_scans_to`, liegt dort nur das PDF, nichts doppelt.
- Gemeinsames Modul `paperless/scan-files.js`, identisch in scanservjs und scanservjs-ai.

### Added
- Verlauf, Schnellscan, `POST /addon-api/presets/:id/scan` und das Ereignis `scanservjs_scan_completed` nennen alle Dateien eines Scans (`files`).

### Fixed (scanservjs-ai)
- Mehrseitige Web-Scans mit JPG/PNG/TIF wurden als ZIP in den Paperless-Ordner kopiert.

## [scanservjs-ai 2.7.4] - 2026-12-28

### Changed (scanservjs-ai)
- KI-Prompts, Beispiele und Tests: weitere feste Vorgaben durch neutrale Platzhalter ersetzt (auch in `paperless-ai`). Pflicht-Tag bei Lohnabrechnungen ist jetzt `Lohn`.

## [scanservjs 1.11.1] - 2026-12-28

### Fixed (scanservjs)
- Oberflaeche im Browser geprueft (Desktop und Handy, beide Themes): Die Knopfleiste (`web/nav.js`) verdeckt am Seitenende nichts mehr, Tabellen werden auf schmalen Bildschirmen zu Karten statt abgeschnitten, Links auf der Seite "Ueber" sind im Owl-Theme lesbar, im dunklen Standard-Theme auch die Links der Fax-Seite und die Beschriftung der Knoepfe.
- Schnellscan rollt zu Ergebnis, Fehler und Rueckfrage ("Naechste Seite"), lehnt doppelte Namen ab und zeigt statt der sitzungsgebundenen Ingress-Adresse die LAN-Adresse.
- Verlauf: Antworten eines schon verlassenen Reiters ueberschreiben die Anzeige nicht mehr; die Aktualisierung alle 30 s zeichnet nur bei Aenderungen neu.
- Knopf "Vorschau an/aus" zeigt den richtigen Stand, wenn er in einem anderen Tab umgeschaltet wurde.

### Changed (scanservjs)
- Knopf "Vorschau an/aus" nur noch auf der Scan-Seite; deutsche Ereignisnamen im Fax-Protokoll; Umlaute in den Meldungen; hellere Hinweistexte im Owl-Theme.

## [scanservjs 1.11.0 / scanservjs-ai 2.7.3 / scanservjs-rag 1.0.26] - 2026-12-28

### Fixed (scanservjs)
- `brother_copy_file_to_target`, `brother_copy_email_to_target` und `brother_register_scanner` liessen sich nicht abschalten: ein gesetztes `false` wurde wie `true` behandelt.
- Tastenscan mit Vorlageneinzug: Bricht der Einzug mitten im Stapel ab (Papierstau, Deckel offen), bleiben die schon gescannten Seiten erhalten. Die Datei heisst `button_..._unvollstaendig.pdf`. Bisher wurden die Seiten geloescht und stattdessen das Flachbett gescannt.
- Schnellscan und Scan per Voreinstellung brachen nach 5 Minuten mit einem Fehler ab, obwohl 15 Minuten vorgesehen sind (grosse Stapel, OCR).
- Sensor `sensor.scanservjs_letzter_scan`: `scans_heute` zaehlt nach einem Neustart weiter statt wieder bei 1.

### Security (scanservjs)
- Ghostscript zaehlt die Seiten eines Fax-PDFs jetzt in der Sandbox (`-dSAFER`) und darf nur diese eine Datei lesen. Vorher lief Ghostscript dabei ohne Schutz (`-dNOSAFER`), auch fuer PDFs aus dem LAN (Upload, Drucker HA-Fax).

### Changed (scanservjs)
- Schnellerer Start: Ist die Geraeteliste schon gespeichert, laeuft die Probeabfrage des Scanners im Hintergrund. Ein ausgeschalteter Scanner haelt die Oberflaeche nicht mehr auf (bisher bis zu 26 s). Die Ersatzsuche nach der Geraete-ID endet beim ersten Treffer, die doppelte Abfrage danach entfaellt.
- Schnellerer Tastenscan: Der Name des Vorlageneinzugs wird einmal je Start abgefragt, nicht mehr vor jedem Scan.
- `run.sh` liest alle Optionen mit einem `jq`-Aufruf statt mit rund 60. `opt <name> <standard>` ersetzt die einzelnen jq-Ausdruecke.
- `@llamaindex/liteparse` ist auf 2.26.0 festgelegt. BOM am Anfang von `config.yaml` entfernt.

### Fixed (scanservjs-ai)
- `upload_enabled`, `datenfresser_enabled`, `cache_enabled` und die `brother_*`-Schalter liessen sich nicht abschalten.
- Ollama-Betrieb: `auto_consume.py` verlangte immer einen Anthropic-Schluessel und brach ab.
- Gescheiterte KI-Klassifikation wurde als Erfolg gemeldet und mit `KI-Verarbeitet` markiert. Jetzt bekommt das Dokument `Pruefen`; halbe Ergebnisse werden nicht mehr zwischengespeichert.
- Der Datenfresser las seine Konfiguration am falschen Ort und lief deshalb immer ohne KI und mit Standardpfaden. Die vorbereitete Klassifikation enthaelt jetzt auch die Beschreibung (Titel endeten sonst auf „Unbekannt“).
- KI-Status fuer die HA-Sensoren liegt einheitlich in `/data/ki-status.json`; Zeitstempel sind UTC.
- PDF-Formate von scanservjs scheiterten an der ImageMagick-Regel `@*`; mehrseitige Tastenscans fielen bei Fehlern auf die erste Seite zurueck. Beides wie im Haupt-Addon geloest (`common.sh` und `merge-pages.sh` sind jetzt identisch, ein Test prueft das).

### Changed (scanservjs-ai)
- Eingebaute KI-Prompts, Beispiele und Tests enthalten nur noch Platzhalter statt persoenlicher Namen und Orte. Eigene Personen, Orte und Firmen gehoeren in `custom_tags_rules`. Schon vorhandene Prompt-Dateien bleiben unveraendert.
- Datenfresser wartet einmal je Durchlauf statt 2 s je Datei. Brother-Pakete kommen aus dem Cache unter `/data/brother-cache`, `apt-get update` laeuft nur noch bei Bedarf.

### Fixed (scanservjs-rag)
- War Ollama beim Indexieren nicht erreichbar, blieb ein Dokument dauerhaft unvollstaendig im Index. Es wird jetzt erst vollstaendig gespeichert und sonst beim naechsten Lauf wiederholt.
- Ueberfluessiger letzter Textabschnitt, der nur aus Ueberlappung bestand, entfaellt (weniger Embeddings).

### Tests
- `scanservjs/tests/shell.test.js` (Optionen, Geraetesuche, Vorlageneinzug), Tests fuer Datenfresser, `auto_consume.py` und RAG-Indexierung. Die Tests des KI-Addons laufen jetzt in der CI.

## [scanservjs 1.10.0] - 2026-12-07

### Added
- **Netzwerkdrucker „HA-Scan“** (Option `scan_printer_enable`, Standard aus): zweite CUPS-Warteschlange neben HA-Fax, die nie druckt. Das Backend `scaninbox` legt jeden Auftrag als PDF in `/data/scanprinter/inbox`; `scanprinter/scan-printer.js` rastert ihn mit Ghostscript wie einen Scan (Aufloesung, Farbe/Grau/Schwarzweiss), fuehrt dieselbe scanservjs-Pipeline aus (PDF, OCR, Einzelblaetter, JPG; `original` behaelt das PDF) und legt das Ergebnis im Ausgabeordner ab. Danach wie bei jedem Scan: Kopie nach `copy_scans_to` (abschaltbar), Eintrag im Verlauf, Ereignis `scanservjs_scan_completed`. Neue Optionen `scan_printer_port`, `scan_printer_format`, `scan_printer_mode`, `scan_printer_resolution`, `scan_printer_copy_to_target`, `scan_printer_host_ip`. Schluesselwoerter im Dokumentnamen (`OCR`, `Einzelblatt`, `JPG`, `Original`, `PDF`, `Farbe`, `Grau`, `SW`, `300dpi`, `Paperless`, `OhnePaperless`) steuern einzelne Auftraege.
- Testanleitung `docs/ha-scan-testanleitung.md`, Node-Tests `scanservjs/tests/scan-printer.test.js`.

### Changed
- HA-Fax und HA-Scan teilen sich einen CUPS und einen IPP-Port (`fax_printer_port`, ohne HA-Fax `scan_printer_port`). `fax-mdns.py` gibt mehrere Warteschlangen bekannt (`FAX_MDNS_QUEUES`); HA-Fax behaelt seine UUID.
- Verlauf und Ereignis `scanservjs_scan_completed` haben die Felder `source` (`scan` oder `HA-Scan`) und `title`.

## [scanservjs 1.9.0] - 2026-12-07

### Added
- **Schnellscan** (`<Ingress>/schnellscan/`): handytaugliche Scan-Seite mit denselben Feldern wie die scanservjs-Oberflaeche (Geraet, Quelle, ADF-Modus, Aufloesung, Modus, Mehrseitiges Scannen, Filter, Format) und gespeicherten **Voreinstellungen** (`/data/scan-presets.json`, fuer alle Geraete gleich, Standard per ★, Direktlink `?preset=<id>`). Alle Stapel-Modi inkl. Sortiert und Manuell.
- **Scan per Voreinstellung ohne Browser:** `POST /addon-api/presets/<id>/scan` (z. B. `rest_command` aus HA), nur fuer Stapel-Modus Aus oder Automatisch.
- **Scanvorschau an/aus:** Knopf unten rechts blendet die Vorschau-Spalte der Scan-Seite aus (je Browser gemerkt); derselbe Schalter steuert Vorschaubilder in Schnellscan und Verlauf.
- **Verlauf** (`<Ingress>/verlauf/`): Scans (`/data/scan-history.jsonl`), gesendete Faxe und empfangene Faxe mit PDF-Links. Gesendete Faxe werden dafuer in `/data/fax/sent` aufbewahrt. Neue Option `history_keep` (Standard 50).
- **Home-Assistant-Anbindung** (Option `ha_integration`, Standard an): Ereignisse `scanservjs_scan_completed`, `scanservjs_fax_received`, `scanservjs_fax_sent`, `scanservjs_fax_failed` und Sensoren `sensor.scanservjs_letzter_scan`, `sensor.scanservjs_fax_empfangen`, `sensor.scanservjs_fax_gesendet`. Option `fax_receive_notify` (Standard an): HA-Benachrichtigung je empfangenem Fax.
- Blueprint `blueprints/automation/scanservjs/fax_empfangen_benachrichtigen.yaml`: Handy-Benachrichtigung bei Fax-Empfang.
- CI-Workflow `scanservjs-tests.yml` (Syntax, Node-Tests, Python-Tests der App).

### Changed
- Die Knoepfe unten rechts in der Oberflaeche sind jetzt eine Leiste (Vorschau, Schnellscan, Verlauf, Fax). Sie erscheinen auch ohne Fax.

## [scanservjs 1.8.0] - 2026-11-30

### Added
- **Design „IoT OWL“:** Neue Option `ui_theme` (`owl` oder `standard`, Standard `owl`). Grundlage ist die Marken-Vorlage `owl-brand` 1.0.0 (Commit 4680adf), unveraendert kopiert nach `scanservjs/ui/owl-brand/` (Tokens, Schriften mit Lizenzen, Base/Components/Motion, `owl-motion.js`). Addon-eigen sind nur die Anpassungen in `scanservjs/ui/addon/`.
- Fax-Seite mit den Bausteinen der Vorlage: Kopfleiste, Abschnittskoepfe „01 · …“, Karten, schraege Buttons (btn-primary/btn-ghost), Felder, Tabellen, Status-Punkte, Blobs, Schalter „Animationen aus“. Die scanservjs-Oberflaeche bekommt Farben, Schriften und schraege Knoepfe ueber die Vuetify-Variablen, ohne Aenderung an Logik oder Bundle.
- Animationen nur per CSS (transform/opacity), abschaltbar ueber `prefers-reduced-motion` und den Schalter. Hintergrund-Effekte fangen keine Klicks ab.

### Fixed
- Die Meldungen von scanservjs unten rechts lagen ueber dem schwebenden Fax-Knopf. Sie erscheinen jetzt darueber, der Knopf bleibt sichtbar und klickbar (beide Themes).

## [scanservjs 1.7.0] - 2026-11-30

### Added
- **Fax als Netzwerkdrucker „HA-Fax“:** Neue Option `fax_printer_enable` (Standard aus, braucht `fax_enable`), dazu `fax_printer_port` (Standard 631), `fax_printer_wait_hours` (Standard 24) und `fax_printer_host_ip` (optional). CUPS stellt die Warteschlange HA-Fax im LAN bereit (IPP Everywhere/AirPrint, Bekanntgabe per mDNS mit `python3-zeroconf`, Untertyp `_universal` fuer iPhone/iPad). Das Backend `faxinbox` sendet nicht selbst, sondern uebergibt das PDF an das Fax-Modul.
- Steht im Dokumentnamen `Fax <Nummer>`, wird genau einmal an diese Nummer gesendet (gleiche Pruefung wie auf der Fax-Seite, Kopie nach `copy_scans_to`). Ohne, mit mehreren oder mit ungueltiger Nummer wartet der Auftrag unter „Wartende Faxe“ auf der Fax-Seite (Vorschau, Nummer, Bestaetigung, Senden oder Verwerfen) und HA zeigt eine Benachrichtigung. Nach Ablauf der Wartezeit wird er geloescht.
- Zugriff nur aus lokalen Netzen; `BRFAX`, Verwaltung und Abbrechen von Auftraegen nur innerhalb des Addons. Ist der Port belegt, bleibt der Drucker aus.

## [scanservjs 1.6.0] - 2026-11-30

### Added
- **Fax empfangen ueber den Brother-MFC:** Neue Option `fax_receive_enable` (Standard aus), dazu `fax_receive_name` (Standard `HA-Fax`) und `fax_receive_host_ip` (optional). Eigene Umsetzung des Brother-Protokolls „PC-Fax Receive“ (`/opt/scanservjs-fax/pcfax-rx.py`, nur Python-Standardbibliothek): SNMP-Anmeldung alle 10 s (beim Beenden Abmeldung), Benachrichtigung ueber UDP 54926, Abholung per Class-2 ueber TCP 54923, Umwandlung mit fax2tiff/tiffcp/tiff2pdf und atomare Ablage als `fax_empfangen_<Zeit>_<Absender>.pdf` in `copy_scans_to`. Zeitlimits fuer jeden Schritt und die ganze Sitzung, begrenzte Neustarts. Fehlerhafte Uebertragungen landen nie in `copy_scans_to`, sondern als Rohdaten in `/data/fax/failed`. Die Fax-Seite zeigt Empfangsstatus und die letzten empfangenen Faxe.
- Die Empfangsart am Geraet wird vom Addon nicht geaendert.

## [scanservjs 1.5.0] - 2026-11-30

### Added
- **Fax senden ueber den Brother-MFC:** Neue Option `fax_enable` (Standard aus). Installiert CUPS (nur Unix-Socket, kein Netzwerk-Port) und den offiziellen Brother-PC-FAX-Treiber `brmfcfaxdrv` (Cache `/data/brother-cache`) und legt die Warteschlange `BRFAX` auf `brother_scanner_ip` an. Neue Seite „Fax“ in der Web-UI: Datei aus der Liste waehlen oder hochladen, Nummer pruefen (Notruf- und Sondernummern gesperrt), Bestaetigung „Fax an … mit N Seiten senden?“, eine Sendung pro Klick (Einmal-Token), Status, Protokoll und Kopie des gesendeten PDFs nach `copy_scans_to`. Optionale Felder `fax_device_uri`, `fax_driver_url`, `fax_driver_sha256`.

## [scanservjs 1.4.0] - 2026-11-30

### Added
- **Einzelblatt-Stapel:** Zwei neue Formate in der Web-UI, `PDF Einzelblaetter (JPG | je Seite ein Dokument)` und `PDF Einzelblaetter (verlustfrei | je Seite ein Dokument)`. Ein ADF-Stapel aus Einzelblaettern landet als einzelne PDFs (`scan_<Zeit>_p01.pdf`, `_p02.pdf`, ...) in `copy_scans_to`, Paperless legt je Seite ein Dokument an. Alle Seiten werden erst ausgepackt, dann einzeln atomar kopiert. Alle anderen Formate fuegen wie bisher zu einem Dokument zusammen, nie ZIP. Neue Option `single_sheet_pipelines` (Standard an).

### Fixed
- **Alle Standard-PDF-Pipelines der Web-UI scheiterten (ab 1.3.0 / jedem Neubau):** Beim Image-Build kommt ImageMagick `6.9.11.60+dfsg-1.6+deb12u15`, das die Regel `<policy domain="path" rights="none" pattern="@*"/>` durchsetzt. `convert @- scan-0000.pdf` (Dateiliste von stdin, in allen scanservjs-PDF-Pipelines) bricht dann mit "not allowed by the security policy" ab. Das Dockerfile schaltet genau diese Regel ab und prueft `convert @-` beim Build.
- Atomare Kopie raeumt bei einem Fehler die `.name.part`-Datei im Zielordner weg.

## [scanservjs 1.3.2 / scanservjs-ai 2.7.1] - 2026-11-30

### Fixed
- **ADF bei Brother-Tasten war tot (scanservjs):** `BROTHER_SCAN_SOURCE` wurde nie gesetzt, Tastenscans liefen immer als Einzelseite vom Flachbett. Neue Option `brother_scan_source` (`ADF`/`FB`, Standard `ADF`): erst Vorlageneinzug, alle Seiten als ein PDF; ist der Einzug leer, eine Seite vom Flachbett.
- **Kopie nach `/share/datenfresser/inbox`:** lief bei jedem Tastenscan und legte den Ordner an, auch ohne Datenfresser. Jetzt nur mit `datenfresser_enabled`. scanservjs: neue Optionen `datenfresser_enabled` (Standard aus) und `datenfresser_path`. scanservjs-ai: richtet sich nach dem vorhandenen `datenfresser_enabled` (Standard an, Verhalten unveraendert).
- **`brscan-skey -l` im Log immer leer:** Der Befehl listet nur, solange kein brscan-skey-Daemon laeuft (Lockfile). Er wird jetzt vor dem Daemon-Start aufgerufen. Die Pruefung, ob der Daemon laeuft, nutzte `pgrep`, das im Image fehlt; jetzt ueber `/proc`.

### Changed
- `brother_button_scan_format` nimmt nur noch `jpeg`, `jpg`, `png`, `tiff`, `tif`, `pdf` an (vorher beliebiger Text). Unbekannte Werte fallen im Skript auf `jpeg` zurueck.

## [scanservjs 1.3.1] - 2026-11-30

### Fixed
- **Image-Build auf Home Assistant schlug fehl:** `apt-get install` aktualisiert ImageMagick aus dem Basis-Image und blieb an der Rueckfrage zur geaenderten `policy.xml` haengen (dpkg exit 1). Jetzt mit `--force-confdef --force-confold`; die vorhandene `policy.xml` bleibt und wird wie bisher angepasst.

## [scanservjs 1.3.0] - 2026-11-30

### Fixed
- **Nie mehr ZIP nach Paperless:** Mehrseitige Web-Scans mit JPG/PNG/TIF-Pipeline wurden als ZIP mit Einzelseiten nach `copy_scans_to` kopiert, das Paperless ignoriert. `afterScan` fuegt die Seiten jetzt zu einem mehrseitigen PDF zusammen (Rueckfall: mehrseitige TIF) und kopiert nur Dateitypen, die Paperless annimmt. Kopie atomar ueber `.name.part` + rename.
- **Brother-ADF-Stapel verlieren keine Seiten mehr:** Schlug das Zusammenfuegen fehl, wurde bisher nur Seite 1 behalten. Jetzt gemeinsames Skript `merge-pages.sh` (tiffcp/tiff2pdf, seitenweise); bei Fehler bleiben alle Seiten erhalten und nichts wird kopiert. Mehrseitige TIFs werden fuer Paperless zu PDF statt zu `name-0.jpg`, `name-1.jpg`.
- **scanservjs-Absturz durch EPIPE** (unbehandelter Fehler beim Schreiben an eine Pipeline) beendet den Server nicht mehr.
- Fehlgeschlagene Treiberinstallation bricht den Addon-Start nicht mehr ab.
- Timeout-Erkennung in `log_cmd_output_timeout` (Status war immer 0).

### Changed
- **Schnelleres Scannen/Neu-Scannen:** Neue Option `device_cache` (Standard an) haelt `devices.json` unter `/data/scanservjs`; verworfen bei Konfigurationsaenderung. Neue Option `brother_fast_discovery` (Standard an): im Brother-Modus nur `brother4`-Backend, kein AirScan-Fallback, feste Geraete-ID (`DELIMITER=|`), kein `scanimage -L`.
- Neue Option `output_dir` (Standard `/share/scanservjs/output`): Scans und Dateiliste ueberleben Neustarts; Brother-Tastenscans landen im selben Ordner.
- brscan4/brscan-skey-Pakete werden unter `/data/brother-cache` zwischengespeichert; kein `apt-get update` mehr bei jedem Start.
- Image: `libtiff-tools`; ImageMagick-Grenzen (memory 1GiB, map 2GiB, disk 8GiB) fuer grosse PDF-Pipelines.

## [2.7.0] - 2026-03-25

### Added
- **Re-Classify:** Bestehende Paperless-Dokumente nachtraeglich per KI neu klassifizieren (Titel, Tags, Korrespondent, Dokumenttyp). Flexibler Filter: alle, ohne Tags, bestimmter Tag, aelter als N Tage.
  - Neues Config-Feld `reclassify_on_start` (Standard: false — laeuft beim Addon-Start)
  - Neues Config-Feld `reclassify_filter` (leer, "all", "untagged", "tag:NAME", "older_than:30d")
  - Neues Config-Feld `reclassify_max_docs` (Standard: 50 — Kostenschutz)
  - Setzt Tag "Re-Klassifiziert" zur Nachverfolgung
  - Rate-Limiting (2s Pause), Cache-Nutzung, HA-Benachrichtigung

## [2.6.0] - 2026-03-25

### Added
- **Ollama-Support (lokale KI):** Neuer Zugangstyp `ollama` — Dokumentenklassifikation ueber lokale Ollama-Instanz statt Cloud-API. Kein API-Key noetig, Daten bleiben lokal.
  - Neues Config-Feld `ollama_url` (Standard: http://localhost:11434)
  - Neues Config-Feld `ollama_model` (Standard: llama3.1, auch mistral, gemma2 etc.)
  - Verwendet Ollama Chat API mit JSON-Format-Erzwingung
  - Gleiche Prompts, Cache und Fehlerbehandlung wie Claude-Backend

## [2.5.1] - 2026-03-25

### Fixed
- **Brother-Scans immer in Datenfresser-Inbox:** Button-Scans (OCR/File/Email/Image) werden jetzt zusaetzlich immer in die Datenfresser-Inbox kopiert. Kein Scan geht mehr verloren, auch wenn `copy_scans_to` leer oder `copy_to_target` deaktiviert ist.

## [2.5.0] - 2026-03-25

### Added
- **Upload-Server (dufs):** Handy-Browser oeffnen, Datei hochladen, landet direkt in der Datenfresser-Inbox. Kein Pairing, keine App noetig.
  - Neues Config-Feld `upload_enabled` (Standard: aktiviert)
  - Neues Config-Feld `upload_port` (Standard: 1000)
  - Neues Config-Feld `upload_auth` (optional, Format `user:passwort`)
  - dufs Binary (Rust, ~5 MB) im Docker-Image enthalten
  - Port 1000 im Addon freigegeben
- **KI-Status Sensor:** Neuer `binary_sensor.scanservjs_ki_active` in Home Assistant — zeigt ob Claude-Klassifikation laeuft, inkl. letztes Dokument und Konfidenz als Attribute.
- **Claude Pro Plan:** Neuer Zugangstyp `pro_plan` — Claude Pro/Team Nutzer koennen ihren API-Key aus console.anthropic.com verwenden (im Abo enthalten).

## [2.4.0] - 2026-03-25

### Added
- **DOC/DOCX-Support im Datenfresser:** Word-Dokumente (.doc, .docx) werden jetzt automatisch verarbeitet. LibreOffice (headless) konvertiert sie nach PDF, danach normaler Workflow (Klassifikation, Paperless).
- `libreoffice-writer-nogui` im Docker-Image installiert

## [2.3.5] - 2026-03-25

### Added
- **Scan-Rescue beim Start:** Verwaiste Scan-Dateien (TIFF/JPG/PDF) in `/data/output` werden beim Addon-Neustart automatisch in die Datenfresser-Inbox verschoben. Scans gehen bei Updates nicht mehr verloren.

## [2.3.4] - 2026-03-25

### Fixed
- **Scans nicht umgewandelt/kopiert:** ImageMagick (`convert`) fehlte im Docker-Image. TIFF→PDF-Konvertierung und Multi-Page-Merge schlugen still fehl. ImageMagick jetzt in beiden Dockerfiles (AI + non-AI) installiert.
- **ImageMagick PDF-Policy:** Standard-Policy blockiert PDF-Erzeugung — `policy.xml` wird im Dockerfile entsperrt.

## [2.3.3] - 2026-03-25

### Fixed
- **Scan-Button tat nichts:** ADF-Fallback auf Single-Page setzte `--source ADF` statt `--source FB` — skey-scanimage versuchte vom nicht-vorhandenen ADF zu scannen und scheiterte still. Jetzt wird `BROTHER_SCAN_SOURCE=FB` erzwungen bevor der Flachbett-Pfad ausgefuehrt wird.

## [2.3.2] - 2026-03-25

### Fixed
- **Flachbett Multi-Page entfernt:** Brother-Scanner blockiert Tasten waehrend brscan-skey laeuft — Multi-Page per Button-Druck nicht moeglich. Flachbett scannt jetzt zuverlaessig eine Einzelseite.
- **Signal-Datei-Logik entfernt:** `/tmp/brother_scan_waiting` und `/tmp/brother_scan_continue` Mechanismus aus allen 4 Button-Scripts entfernt (funktionierte nicht, da Scanner-Display "Scannen" zeigt und Tasten sperrt)
- **ADF Fallback verbessert:** Bei ADF-Fehler oder fehlendem ADF wird jetzt sauber auf eine Einzelseite Flachbett zurueckgefallen

## [2.3.1] - 2026-03-25

### Fixed
- **ADF-Scan Exit-Code 1 behoben:** `detect_adf_source()` erkennt jetzt den korrekten ADF-Source-Namen automatisch (z.B. "Automatic Document Feeder(left aligned)" statt nur "ADF")
- **Flachbett Multi-Page wiederhergestellt:** Wenn kein ADF erkannt wird oder ADF fehlschlaegt, scannt vom Flachbett mit Wartezeit (30s Standard). Naechsten Button druecken = naechste Seite scannen. Kein Button = fertig, alle Seiten zu PDF mergen.
- **Alle 4 Button-Scripts** (OCR/File/Email/Image) erkennen laufenden Multi-Page-Scan und senden "weiter"-Signal statt neuen Scan zu starten

### Added
- Neue Config-Option `brother_multipage_wait` (Sekunden, Standard: 30) fuer Flachbett-Wartezeit

## [2.3.0] - 2026-03-25

### Added
- **Multi-Page ADF-Scan:** Brother OCR/File/Email-Button scannt jetzt alle Seiten vom ADF und fasst sie automatisch zu einem PDF zusammen
  - Neue Config-Option `brother_scan_source: "ADF"` (Standard) vs. `"FB"` (Flachbett)
  - `scanimage --batch` mit automatischer Exit-Code-7-Erkennung ("ADF leer")
  - ImageMagick-Merge: Einzelseiten-TIFFs → ein Multi-Page-PDF
  - Fallback bei 1 Seite: normales Single-Page-Verhalten
  - MFC-L2700DW ADF fasst bis zu 35 Seiten

## [2.2.1] - 2026-03-25

### Fixed
- **HA-Sensoren erschienen nicht:** `ha_sensors.py` las config.yaml aus falschem Pfad (`/opt/` statt `/opt/paperless-ai/`)
- **SUPERVISOR_TOKEN** wurde nicht an den Sensor-Daemon durchgereicht — jetzt wird es direkt als Env-Var gelesen
- **Sensor-Daemon startete nicht** wenn Claude-API-Key fehlte — Sensoren laufen jetzt unabhaengig von der KI-Konfiguration

## [2.2.0] - 2026-03-25

### Added
- **Editierbare KI-Prompts:**
  - Prompt-Dateien unter `/share/scanservjs-ai/` (prompt_tags.txt, prompt_dateiname.txt)
  - Addon-Config Felder "Zusaetzliche Tag-Regeln" und "Zusaetzliche Dateinamen-Regeln"
  - Reset-Toggle zum Zuruecksetzen auf Default-Prompts
  - Prompts koennen per HA File Editor oder SSH angepasst werden

- **HA-Sensoren fuer Datenfresser-Status (NEU):**
  - `sensor.datenfresser_inbox_count` — Dateien in der Inbox-Queue
  - `sensor.datenfresser_error_count` — Fehlgeschlagene Dateien
  - `sensor.datenfresser_duplicate_count` — Duplikate
  - `sensor.datenfresser_unsupported_count` — Inkompatible Formate
  - `sensor.datenfresser_last_document` — Letztes verarbeitetes Dokument
  - `binary_sensor.datenfresser_running` — Prozess-Status mit 5-Min-Timeout
  - Neues Script `ha_sensors.py` als Hintergrund-Daemon (60s Intervall)

- **Fehlerbehandlung und Error-Ordner (NEU):**
  - `/share/datenfresser/errors` — OCR-Fehler nach 3 Versuchen
  - `/share/datenfresser/unsupported` — Inkompatible Dateiformate (.docx, .xlsx etc.)
  - Max-Retry-Counter pro Datei (3 Versuche, dann nach errors/)
  - HA-Notifications bei inkompatiblen Dateien und OCR-Fehlern
  - Status-Datei `/data/datenfresser-status.json` fuer HA-Sensoren

### Improved
- **KI-Beschriftung deutlich verbessert:**
  - Tags-Prompt: 4 Positiv- + 2 Negativbeispiele, 8 Pflicht-Tag-Regeln (vorher 4)
  - Dateiname-Prompt: 8 Referenzbeispiele (vorher 2), Kategorie-Zuordnungstabelle
  - Firmen-Stammdaten erweitert: Telekom, Vodafone, E.ON, Stadtwerke, ADAC
  - Beschreibung muss jetzt Absender/Firma und Dokumenttyp enthalten
  - Negativbeispiele verhindern generische Tags wie "Scan", "Dokument", "Brief"
  - OCR-Text-Limit von 3000 auf 5000 Zeichen erhoeht

### Fixed
- YAML-Injection in `write_ai_config()` durch `yaml_escape()` Funktion behoben
- Versteckte Dateien (`.scan_temp.pdf`) werden jetzt immer ignoriert (Check vor Extension-Pruefung)
- KI-Fallback-Dokumente bekommen nicht mehr faelschlicherweise `[KI-Verarbeitet]` Tag
- Doppelte MD5-Berechnung in `classify()` entfernt
- `retry_counts` Memory-Leak bei langem Betrieb behoben (Cleanup bei >1000 Eintraegen)
- Fallback-Tag von `[Pruefen]` auf `[KI-Fehler]` geaendert (klar unterscheidbar)

## [2.1.0] - 2026-03-22

### Testing
- **Unit-Tests für HybridCache (PERF-501 Validation):**
  - 12 Unit-Tests für SQLite-Cache + Redis-Mock
  - 8 SQLite-Tests: init, get/set, TTL-Expiry, cleanup, invalidate
  - 4 Redis-Tests: HIT, Fallback, Error-Handling, no-Redis-mode
  - @pytest.mark.unit, @pytest.mark.slow, @pytest.mark.mock Markers
  - Alle kritischen Branches abgedeckt für >80% Coverage-Target

- **conftest.py Erweiterung:**
  - Neue Fixture `mock_redis_client` für Cache-Tests
  - Wiederverwendet: `mock_logger`, `temp_db_path`

### Changed
- Version: 2.0.0 → 2.1.0 (Test-Suite hinzugefügt)

## [2.0.0] - 2026-03-22

### Added
- **HA-Integration (HA-501):**
  - Native Home Assistant Notifications für KI-Klassifikationen
  - Automation-Trigger bei neuen Dokumenten (`ha_automation_entity_id`)
  - Konfigurierbare Benachrichtigungs-Targets (notify.* Services)
  - Graceful Error-Handling (Benachrichtigungen blockieren nicht den Hauptfluss)

- **KI-Status Real-time Widget (UI-501):**
  - Live-Dashboard für letzte klassifizierte Dokumente
  - Echtzeit-Anzeige: Titel, Tags, Kategorie, Konfidenz (%)
  - `/ki-status.json` API-Endpoint (statisch von datenfresser.py geschrieben)
  - custom.js erweitert mit neuer Kategorie/Konfidenz-Panel
  - 30s Polling-Interval (konfigurierbar)

- **Performance: Classification-Cache (PERF-501):**
  - Hybrid-Cache für Claude-Klassifikationen (SQLite + optional Redis)
  - Basis: SQLite mit WAL, Indexes für schnelle Lookups
  - Optional: Redis als L1-Cache für verteilte Systeme
  - TTL-Management (24h Standard, konfigurierbar)
  - MD5-basierte Input-Hashing (für Duplikat-Erkennung auf Klassifikationsebene)
  - Cache-Cleanup-Utility für abgelaufene Einträge

### Improved
- **datenfresser.py:**
  - HANotifier Integration für HA-Benachrichtigungen
  - `write_ki_status()` für Echtzeit-UI-Updates
  - Bessere Fehlerbehandlung bei Cache-Operationen

- **claude_namer.py:**
  - HybridCache vor/nach API-Calls
  - Graceful Fallback bei fehlender Redis
  - Reduzierte API-Calls durch intelligentes Caching

- **config.yaml:**
  - 12 neue Optionen (HA + Cache)
  - `cache_enabled` (deaktivierbar für minimale Footprint)
  - `redis_url` optional (nur für Enterprise-Setups)

### Changed
- Version: 1.5.0 → 2.0.0

## [1.5.0] - 2026-03-22

### Added
- **Datenfresser Duplikat-Tagging (DF-501):**
  - Duplikate werden nun auch zu consume/ verarbeitet (nicht nur zu duplicates/)
  - JSON-Marker mit `is_duplicate: true` + Original-Referenz
  - auto_consume.py erkennt Duplikate und setzt nur [Duplikat]-Tag
  - Duplikate jetzt in Paperless trackbar und taggbar

### Improved
- **poll_new_docs.py Error-Handling (PW-501):**
  - Intelligente Retry-Logik mit exponential backoff (15s → 30s → 60s → 120s max)
  - Spezifisches Exception-Handling für verschiedene Fehlertypen:
    - Timeout: Retry mit Backoff
    - Connection Error: Retry mit Backoff
    - Auth Error (401/403): Kein Retry (permanent)
    - Server Error (5xx): Retry mit Backoff
  - Konfigurierbare Max-Retries + Request-Timeout
  - Strukturiertes Logging für HA-Integration
  - Graceful Degradation bei permanenten Fehlern

### Testing
- **Unit-Tests Setup (TEST-501):**
  - 23 Unit-Tests für 3 Kern-Module (claude_namer, paperless_api, duplicate_check)
  - >80% Code-Coverage Ziel
  - 100% Mocked (keine echten API-Calls)
  - pytest + Coverage-Konfiguration
  - Makefile für Test-Kommandos
  - CI/CD Ready (GitHub Actions prepared)

### Changed
- poll_new_docs.py: Strukturiertes Logging statt print()
- Tests sind produktionsreif für Docker-Integration

## [1.4.0] - 2026-03-22

### Added
- **Datenfresser Claude-Klassifikation** — Erweiterte Dokumentenverarbeitung mit KI-gestütztem Tagging:
  - Automatische OCR-Text-Klassifikation via Claude API (optional)
  - Kategorie-, Tag-, Person-, Firma-Extraktion
  - Vorberechnete Classifications werden in Cache-Verzeichnis gespeichert
  - auto_consume.py nutzt Datenfresser-Classifications wenn verfügbar (fallback zu Live-Claude)
  - Konfidenz-Tracking für manuelle Validierung (Prüfen-Tag bei niedriger Konfidenz)

### Improved
- **Klassifikations-Workflow optimiert:**
  - Duplicate-Check zuerst (spart OCR für Duplikate)
  - Paperless-Kontext vor OCR abrufbar (vorbereitet für zukünftige Erweiterungen)
  - Intelligentes Fallback: Datenfresser-Cache vor Live-Claude API
  - Strukturierte JSON-Metadata in `/share/datenfresser/cache/` für inter-process Kommunikation

### Changed
- Datenfresser jetzt mit optionaler Claude-Klassifikation (deaktivierbar via `claude_access_type: none`)
- auto_consume.py: Erweiterte Logik zum Laden und Anwenden von Datenfresser-Classifications

## [1.3.0] - 2026-03-22

### Added
- **Datenfresser** — Folder watcher for automatic document processing:
  - Monitors inbox folder for new documents (PDF, JPG, PNG, TIFF)
  - MD5-based duplicate detection (reuses existing hash database)
  - Automatic OCR with ocrmypdf (PDFs) and tesseract (images)
  - German+English language support (configurable)
  - Automatic file organization: non-duplicates → consume folder
- Configurable poll interval (default: 30s)
- Configurable inbox/duplicates paths

### Improved
- **Stability & Error Handling:**
  - Exclusive lock file prevents parallel instances
  - Retry logic for OCR operations (2 retries with backoff)
  - Improved timeout handling (180s for large PDFs)
  - Memory leak prevention: seen-set auto-cleanup
  - Exception handling with error counter (auto-recovery)
  - Graceful degradation on failures
  - Comprehensive logging and error reporting
  - Keyboard interrupt handling
- Docker dependencies: added tesseract-ocr, ocrmypdf, poppler-utils

## [1.2.8] - 2026-03-21

### Added
- Claude access type selection in config: `api_key`, `subscription`, or `none`
- UX improvement for users with different Claude subscription types
- Config option `claude_access_type` to differentiate API usage patterns

### Changed
- VERSION file now synced with addon version (1.2.8)
- AI config generation now respects `claude_access_type` setting

### Fixed
- When `claude_access_type` is set to `none`, KI-Klassifikation is gracefully disabled

## [1.0.13] - 2026-03-16

### Fixed
- Startup now pre-creates `/var/lib/snmp/cert_indexes` before `scanimage -L`, reducing the one-time warning:
  - `scanimage -L fehlgeschlagen: Created directory: /var/lib/snmp/cert_indexes`

### Changed
- Runtime revision bumped to `2026-03-16-r29`.

## [1.0.12] - 2026-03-16

### Added
- Generic scanner fallback option `generic_scanner_ip` for non-Brother network MFPs.
- Extended documentation for HP/Epson/Canon/Xerox-style generic SANE/AirScan setups.

### Changed
- Runtime revision bumped to `2026-03-16-r28`.
- Startup fallback now prefers `generic_scanner_ip` and still falls back to `brother_scanner_ip` for compatibility.

### Validation
- HAOS validation passed for `v1.0.12` / `Runtime-Revision: 2026-03-16-r28`.
- Add-on starts without restart loop and reaches `Starte scanservjs`.
- `/api/v1/context` resolves Brother device `brother4:net1;dev0`.
- Brother frontpanel `File/Email/Image/OCR` runs end-to-end.
- Generic SANE path remains unchanged; only fallback selection was extended (`generic_scanner_ip` first, then legacy Brother IP fallback).

## [1.0.11] - 2026-03-16

### Added
- Brother frontpanel runtime options in add-on config:
  - per-button copy routing (`brother_copy_*_to_target`)
  - output format controls for image/ocr (`brother_image_output_format`, `brother_ocr_output_format`)
  - default Brother button DPI fallback (`brother_button_default_resolution`)
  - optional Brother button output directory (`brother_button_output_dir`)
- `copy_scans_to_mode` (`auto|paperless|custom`) for clearer scan target selection.
- Preset documentation for common HA/Paperless workflows.

### Changed
- Brother button scans now default to scanservjs `data/output`, making them visible in the scanservjs `Files` tab.
- Brother `brscan-skey` package download now tries the current URL first and only falls back to legacy URL if needed.
- Add-on app/store icon updated.

### Fixed
- Resolved restart loop caused by non-fatal `brscan-skey` process check under `set -e`.
- `Scan to Image` and `Scan to OCR` now run a real scan before webhook trigger.
- Paperless ingest compatibility improved by auto-converting Brother TIFF copies to JPG when target is `/share/paperless...`.

### Validation
- HAOS smoke validation passed for `v1.0.11` / `Runtime-Revision: 2026-03-16-r27`:
  - add-on starts without restart loop
  - `Starte scanservjs` reached
  - `/api/v1/context` returns Brother device (`brother4:net1;dev0`)
  - generic Web/API scanning works
  - Brother frontpanel `File/Email/Image/OCR` verified end-to-end

## [1.0.0] - 2026-03-16

### Added
- Optional Brother `brscan4` installation with explicit EULA gating.
- Optional Brother network scanner registration for devices such as the MFC-L2700DW.
- Fallback feature flag `ENABLE_BROTHER_SUPPORT=false` for generic SANE-only startup.
- GitHub Actions CI for YAML linting, shell validation, Node syntax checks, Docker build, and Trivy scanning.
- Repository maintenance files: issue templates, pull request template, security policy, and Dependabot.

### Changed
- Migrated Home Assistant addon metadata to `config.yaml` and `build.yaml`.
- Limited the supported architecture to `amd64` for a predictable release target.
- Fixed copy destination handling so `copy_scans_to` is honored.
- Improved startup idempotency for `saned_net_hosts`, `airscan_devices`, and Brother registration.
- Added LF enforcement through `.gitattributes`.

### Fixed
- Removed deprecated Debian Stretch based addon build metadata.
- Cleaned package management steps in the Docker image and at Brother driver install time.
