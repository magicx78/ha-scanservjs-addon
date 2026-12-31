# scanservjs Scan Server – Dokumentation

Stand: App-Version 1.13.2 (Home Assistant nennt Add-ons seit 2026.2 „Apps“). Alle Optionen stehen in `config.yaml`; hier sind sie nach Thema geordnet. Optionales ist standardmäßig aus; an sind nur Design, Verlauf und die Meldungen an Home Assistant.

## Erster Start

1. Add-on installieren, `brother_enable` auf `false` lassen, starten.
2. Geräteerkennung über `/api/v1/context` prüfen, dann einen Probe-Scan machen.
3. Brother-Werkzeuge nur einschalten, wenn du sie wirklich brauchst.

## Scanner finden

| Option | Bedeutung |
| :--- | :--- |
| `saned_net_hosts` | Hosts, durch `;` getrennt, werden in `/etc/sane.d/net.conf` ergänzt. |
| `airscan_devices` | Geräteeinträge, durch `;` getrennt, für `/etc/sane.d/airscan.conf`. |
| `generic_scanner_ip` | Fallback: erzeugt eSCL/WSD-Einträge, wenn `airscan_devices` leer ist (HP, Epson, Canon, Xerox). |
| `scanimage_list_ignore` | Schalter für die scanservjs-Umgebung. |
| `devices` | Optionaler Gerätefilter für scanservjs. |
| `device_cache` (an) | Geräteliste unter `/data/scanservjs` merken; wird bei geänderten Scanner-Optionen verworfen. |
| `ocr_lang` | Tesseract-Sprachen, z. B. `deu+eng`. |

USB-Geräte müssen vor dem Add-on-Start angeschlossen sein und hängen an der Geräte-Durchreichung von Home Assistant. Netzwerkgeräte sind für Home Assistant OS vorzuziehen, am besten mit fester IP-Reservierung.

```yaml
# Generischer Netzwerkscanner
brother_enable: false
saned_net_hosts: ""
airscan_devices: ""
generic_scanner_ip: "<IP-DES-SCANNERS>"
```

## Ziel der Scans (Paperless-ngx)

| Option | Bedeutung |
| :--- | :--- |
| `copy_scans_to_mode` | `auto`, `paperless` oder `custom`. |
| `copy_scans_to` | Zielverzeichnis, z. B. `/share/paperless/consume`; in `auto` der Rückfall. |
| `output_dir` (`/share/scanservjs/output`) | Dauerhafter Ordner für fertige Scans; leer = im Container, nach Neustart weg. |
| `single_sheet_pipelines` (an) | Ergänzt die Formate „PDF Einzelblaetter (JPG \| je Seite ein Dokument)“ und die verlustfreie Variante. |

Nur Dateitypen, die Paperless annimmt (PDF, TIF, JPG, PNG, GIF, WebP, TXT), werden nach `copy_scans_to` kopiert. Es entsteht bei keiner Einstellung ein ZIP: Mehrere Seiten als JPG, PNG oder TIF liegen in der Dateiliste einzeln (`scan_<Zeit>_p01.jpg`, `_p02.jpg`, …) und kommen in `copy_scans_to` als ein mehrseitiges PDF an (Rückfall: TIF); die Kopie ist atomar. Schlägt das Zusammenfügen bei Brother-ADF-Scans fehl, bleiben alle Seiten in `<name>_pages/` und nichts wird kopiert. Brother-Tastenscans nach `/share/paperless…` werden von TIFF nach JPG gewandelt.

Empfehlung für Paperless: Standarddokumente als `PDF (JPG | @:pipeline.medium-quality)` mit 300 dpi, Text in Graustufen, Farbe nur bei Bedarf.

**Einzelblatt-Stapel:** Stapel in den Einzug legen, Quelle `Automatic Document Feeder`, Batch-Modus `Auto (Collate standard)` oder `Auto`, Format „PDF Einzelblaetter …“. Jede Seite kommt als `scan_<Zeit>_p01.pdf`, `_p02.pdf`, … an. Dieselben einzelnen Dateien stehen in der scanservjs-Dateiliste. Leere Rückseiten werden nicht entfernt.

## Brother (optional)

| Option | Bedeutung |
| :--- | :--- |
| `brother_enable` | Schaltet die Brother-Einrichtung ein. |
| `brother_accept_eula` | Pflicht vor Download oder Installation proprietärer Brother-Pakete. |
| `brother_driver_source` | `auto`, `url` oder `local`. |
| `brother_driver_url`, `brother_driver_sha256` | Direkte `.deb`-URL und optionale Prüfsumme. |
| `brother_driver_local_path` | Lokale `.deb`-Datei für `local`. |
| `brother_register_scanner` | Führt beim Start `brsaneconfig4` aus. |
| `brother_scanner_name`, `brother_scanner_model`, `brother_scanner_ip`, `brother_scanner_nodename` | Registrierung (IP oder Nodename). |
| `brother_overwrite_existing` | Entfernt eine vorhandene Registrierung vor dem Neueintrag. |
| `brother_fast_discovery` (an) | Nur das Backend `brother4`, feste Geräte-ID, keine `scanimage -L`-/mDNS-/WSD-Suche. Gilt nur, wenn `airscan_devices`, `saned_net_hosts` und `generic_scanner_ip` leer sind und `devices` nur Brother-IDs enthält. |

Geräte-Tasten:

| Option | Bedeutung |
| :--- | :--- |
| `brother_scan_source` (`ADF`) | `ADF`: erst Vorlageneinzug, alle Seiten als ein PDF, bei leerem Einzug eine Seite vom Flachbett. Bricht der Einzug mitten im Stapel ab (Papierstau), werden die schon gescannten Seiten als `…_unvollstaendig.pdf` gespeichert; `FB`: immer Flachbett. |
| `brother_button_output_dir` | Ausgabeordner; leer = scanservjs `data/output` (Reiter „Files“). |
| `brother_button_default_resolution` (300) | Auflösung der Tasten; 300 ist für OCR meist der beste Kompromiss. |
| `brother_button_scan_format` | `jpeg`, `jpg`, `png`, `tiff`, `tif` oder `pdf`. |
| `brother_image_output_format`, `brother_ocr_output_format` | `native`, `jpg`, `pdf` oder `tiff` für „Scan to Image“ bzw. „Scan to OCR“. |
| `brother_copy_file_to_target`, `brother_copy_email_to_target`, `brother_copy_image_to_target`, `brother_copy_ocr_to_target` | Ob das Ergebnis der jeweiligen Taste nach `copy_scans_to` kopiert wird. |
| `brother_button_scan_args_file`, `brother_button_scan_args_email` | Zusätzliche `scanimage`-Argumente. |
| `brother_trigger_image_webhook_id`, `brother_trigger_ocr_webhook_id` | Home-Assistant-Webhooks für Image bzw. OCR. |
| `datenfresser_enabled` (aus), `datenfresser_path` | Zusätzliche Kopie in einen Eingangsordner (Standard `/share/datenfresser/inbox`). Entfällt, wenn der Scan schon unter `/share/paperless…` liegt. |

```yaml
# Brother-Modus (Beispiel)
brother_enable: true
brother_accept_eula: true
brother_driver_source: auto
brother_register_scanner: true
brother_scanner_name: "Brother"
brother_scanner_model: "MFC-L2700DW"
brother_scanner_ip: "<IP-DES-GERAETS>"
```

**Voreinstellung A (empfohlen):** `copy_scans_to_mode: auto`, Datei und E-Mail nach Paperless, Image und OCR bleiben im Reiter „Files“ (`brother_copy_image_to_target: false`, `brother_copy_ocr_to_target: false`).
**Voreinstellung B:** `copy_scans_to_mode: custom`, alle vier Tasten kopieren in einen gemeinsamen Ordner.

`ENABLE_BROTHER_SUPPORT=false` erzwingt auf Container-Ebene den generischen Modus, auch wenn Brother-Optionen gesetzt sind.

## Fax (optional, Brother-MFC mit Telefonleitung)

### Senden (`fax_enable`, aus)

Installiert CUPS (nur Unix-Socket) und den Brother-Treiber `brmfcfaxdrv` (Cache `/data/brother-cache`); Warteschlange `BRFAX` auf `lpd://<brother_scanner_ip>/BINARY_P1`. Optional: `fax_device_uri`, `fax_driver_url`, `fax_driver_sha256`.

1. In der Oberfläche den runden **Fax**-Knopf wählen (oder `<Ingress>/fax/` öffnen).
2. Datei aus der Liste oder Upload (PDF/TIF/JPG/PNG, max. 25 MB, 50 Seiten).
3. Faxnummer eingeben: Ziffern, führendes `+` (wird `00`), Trennzeichen. Notruf- und Sondernummern sind gesperrt.
4. Bestätigen. Jeder Klick sendet genau einmal.

Status, letzte Aufträge und Protokoll (`/data/fax/fax-log.jsonl`) stehen auf der Seite. Eine Kopie jedes gesendeten Faxes liegt als `fax_gesendet_<Zeit>_<Nummer>.pdf` in `copy_scans_to`.

### Empfangen (`fax_receive_enable`, aus)

Eigene Umsetzung von Brother „PC-Fax Receive“ (siehe [`docs/fax-empfang-protokoll.md`](../docs/fax-empfang-protokoll.md)), unabhängig von `fax_enable`, braucht `brother_scanner_ip`. Optionen: `fax_receive_name` (Standard `HA-Fax`, 1 bis 15 Zeichen), `fax_receive_host_ip` (nur nötig, wenn die automatisch erkannte IP des HA-Hosts falsch ist).

Das Add-on meldet sich alle 10 s per SNMP am Gerät an, wird per UDP 54926 benachrichtigt und holt die Seiten über TCP 54923. Ergebnis: `fax_empfangen_<Zeit>_<Absender>.pdf` in `copy_scans_to`; die letzten 30 liegen zusätzlich in `/data/fax/received`. Fehlerhafte Übertragungen landen als Rohdaten in `/data/fax/failed`.

**Einmal am Gerät einstellen:** Faxempfang auf *PC-Fax-Empfang* (bei vielen Modellen unter *Speicherempfang*), als PC `fax_receive_name` wählen. „Backup-Druck“ an lassen, wenn das Gerät weiter eine Kopie drucken soll. Das Add-on ändert die Empfangsart nicht.

### Netzwerkdrucker „HA-Fax“ (`fax_printer_enable`, aus; braucht `fax_enable`)

IPP Everywhere/AirPrint, Bekanntgabe per mDNS/DNS-SD auf `fax_printer_port` (Standard 631; ist er belegt, startet der Drucker nicht). Optional `fax_printer_host_ip`. Der Drucker sendet nie von selbst:

- Enthält der Dokumentname `Fax <Nummer>` (auch `Telefax`, `Fax-Nr.`, `Faxnummer:`, `Fax an`; Nummer beginnt mit `0` oder `+`, mindestens 6 Ziffern), wird genau einmal gesendet, z. B. `Fax 0521 1234567 Rechnung`. Punkte sind keine Trennzeichen, damit Datumsangaben nicht als Nummer gelten.
- Ohne, mit mehreren oder mit ungültiger Nummer, oder wenn direkt hinter der Nummer ein Datum oder eine kurze Zahl steht (`Fax 0521 1234567 05.12.2026`), wartet der Auftrag unter **Wartende Faxe** (Vorschau, Nummer, Bestätigen, Senden oder Verwerfen) und Home Assistant zeigt eine Benachrichtigung. Nach `fax_printer_wait_hours` (Standard 24) wird er gelöscht.
- Zugriff nur aus lokalen Netzen; `BRFAX`, Verwaltung und Abbrechen nur im Add-on.

## Netzwerkdrucker „HA-Scan“ (ab 1.10.0, `scan_printer_enable`, aus)

Ein zweiter Drucker im LAN, der **nie druckt**: Jeder Auftrag wird abgelegt, als wäre er gescannt worden. Er braucht weder Fax noch Brother. Beide Netzwerkdrucker teilen sich einen CUPS und einen Port: Ist HA-Fax an, gilt `fax_printer_port`, sonst `scan_printer_port` (Standard 631). Bekanntgabe per mDNS wie bei HA-Fax, Zugriff nur aus lokalen Netzen.

Ablauf je Auftrag:

1. CUPS wandelt den Auftrag in ein PDF, das Backend `scaninbox` legt es in `/data/scanprinter/inbox`.
2. Ghostscript rastert das PDF mit Auflösung und Farbmodus wie ein Scanner (Format `original` behält das PDF).
3. Dieselbe scanservjs-Pipeline wie in der Oberfläche erzeugt das Ergebnis; mehrere Dateien werden einzeln abgelegt (`_p01`, `_p02`, …).
4. Die Datei liegt im scanservjs-Ausgabeordner (`output_dir`, Tab **Dateien**) als `scan_<Datum Zeit>_<Dokumentname>.<Endung>`.
5. Wie bei einem Scan: Kopie nach `copy_scans_to` (wenn `scan_printer_copy_to_target`), Eintrag im **Verlauf** (Quelle „Drucker HA-Scan“) und Ereignis `scanservjs_scan_completed` mit `source: HA-Scan` und `title`.

| Option | Standard | Werte |
| :--- | :--- | :--- |
| `scan_printer_format` | `pdf` | `pdf` = „PDF (JPG, hohe Qualität)“, `pdf_ocr` = „OCR, PDF (JPG, hohe Qualität)“ mit `ocr_lang`, `pdf_sheets` = „PDF Einzelblätter“ (je Seite ein Dokument), `jpg` = „JPG, hohe Qualität“, `original` = PDF unverändert |
| `scan_printer_mode` | `auto` | `auto` (Druckdialog: Schwarzweiß/Graustufen → `gray`, sonst Farbe), `color`, `gray`, `lineart` |
| `scan_printer_resolution` | `300` | 75 bis 600, gerundet auf 75, 100, 150, 200, 300, 400, 600 |
| `scan_printer_copy_to_target` | `true` | Kopie nach `copy_scans_to` |
| `scan_printer_port` | `631` | nur ohne HA-Fax |
| `scan_printer_host_ip` | leer | eigene IP für mDNS, falls die Automatik falsch liegt (sonst `fax_printer_host_ip`) |

**Pro Auftrag** gelten Schlüsselwörter im Dokumentnamen (eigene Wörter, Groß-/Kleinschreibung egal; eine Dateiendung wie `.pdf` zählt nicht). Sie gehen den Optionen und dem Druckdialog vor und werden aus dem Dateinamen entfernt:

| Schlüsselwort | Wirkung |
| :--- | :--- |
| `PDF`, `OCR`, `Einzelblatt`/`Einzelblaetter`/`Einzeln`, `JPG`, `Original` | Format (OCR vor Einzelblatt vor JPG vor Original vor PDF) |
| `Farbe`/`Color`, `Grau`/`Graustufen`/`Gray`, `SW`/`Schwarzweiss`/`Lineart` | Farbmodus |
| `150dpi`, `300 dpi` … | Auflösung |
| `Paperless`, `OhnePaperless` | Kopie nach `copy_scans_to` ja/nein |

Beispiel: Dokument `Rechnung Stadtwerke OCR Grau` → `scan_2026-12-07 10.15.03_Rechnung Stadtwerke.pdf`, durchsuchbar, Graustufen, 300 dpi, Kopie an Paperless. Fehlerhafte Aufträge liegen in `/data/scanprinter/failed` (die letzten 20, mit Fehlertext), nie im Ausgabeordner. Testanleitung: [`docs/ha-scan-testanleitung.md`](../docs/ha-scan-testanleitung.md).

## Schnellscan vom Handy oder PC (ab 1.9.0)

Knopf **Schnellscan** unten rechts in der Oberfläche oder `<Ingress>/schnellscan/` (im LAN auch `http://<HA-IP>:8080/schnellscan/`). Die Seite ist fürs Handy gebaut und bietet dieselben Felder wie die scanservjs-Oberfläche: Gerät, Quelle, ADF-Modus, Auflösung, Modus, Mehrseitiges Scannen, Filter und Format.

- **Voreinstellungen:** Einstellungen wählen, „Als neue Voreinstellung …“, Namen vergeben. Sie liegen in `/data/scan-presets.json` und gelten für alle Geräte (Handy und PC). ★ markiert die Voreinstellung, die beim Öffnen gewählt ist; `…/schnellscan/?preset=<id>` öffnet direkt eine bestimmte (gut als Lesezeichen auf dem Handy-Startbildschirm).
- **Mehrseitig:** „Automatisch“ scannt den Einzug in einem Rutsch; „Sortiert“ fragt nach dem Umdrehen des Stapels; „Manuell“ fragt nach jeder Seite (Nächste Seite, Seite wiederholen, Fertig).
- Das Ergebnis lässt sich direkt herunterladen oder (mit Fax) als Fax senden. Die Kopie nach `copy_scans_to` läuft wie bei jedem anderen Scan.
- Es läuft immer nur ein Schnellscan gleichzeitig.

**Ohne Browser (Home Assistant):** Voreinstellungen mit „Mehrseitiges Scannen“ *Aus* oder *Automatisch* starten auch per HTTP. Die Seite zeigt unter „Ohne Browser scannen“ den passenden Aufruf:

```yaml
# configuration.yaml (rest_command ist eine reine YAML-Integration)
rest_command:
  scan_brief:
    url: "http://<HA-IP>:8080/addon-api/presets/<id>/scan"
    method: post
    timeout: 900
```

Port 8080 ist (wie die scanservjs-API selbst) ohne Anmeldung im LAN erreichbar; nicht ins Internet freigeben.

## Scanvorschau an/aus (ab 1.9.0)

Der Knopf **Vorschau an/aus** unten rechts blendet die Vorschau-Spalte der Scan-Seite aus, z. B. auf dem Handy. Die Wahl merkt sich jeder Browser selbst. Derselbe Schalter („Scanvorschau anzeigen“) steuert im Schnellscan das Vorschaubild nach dem Scan und im Verlauf die Miniaturen.

## Verlauf (ab 1.9.0)

Knopf **Verlauf** oder `<Ingress>/verlauf/`, drei Reiter:

| Reiter | Inhalt |
| :--- | :--- |
| Scans | Jeder Scan aus Oberfläche, Schnellscan und API (`/data/scan-history.jsonl`, die letzten 500): Zeit, Datei (Link, solange sie im Ausgabeordner liegt), Größe, Voreinstellung, ob nach Paperless kopiert. Scans der Brother-Gerätetasten laufen an scanservjs vorbei und fehlen hier. |
| Faxe gesendet | Sendungen und Sendefehler aus dem Fax-Protokoll; die letzten `history_keep` PDFs liegen in `/data/fax/sent`. Nur mit `fax_enable`. |
| Faxe empfangen | Empfangene Faxe und Empfangsfehler; die letzten `history_keep` PDFs liegen in `/data/fax/received`. Nur mit `fax_receive_enable`. |

`history_keep` (Standard 50, 0 bis 1000) begrenzt nur die Kopien für den Verlauf (bei 0 bleibt vom Empfang trotzdem das letzte Fax liegen); die Ablage in `copy_scans_to` bleibt davon unberührt.

## Home Assistant (ab 1.9.0, `ha_integration`, Standard an)

Die App meldet über die Supervisor-API (kein Token nötig):

| Ereignis | Daten |
| :--- | :--- |
| `scanservjs_scan_completed` | `file`, `size`, `preset`, `copied`, `time`, `source` (`scan` oder `HA-Scan`), `title` (Dokumentname beim Drucker HA-Scan) |
| `scanservjs_fax_received` | `sender`, `number`, `pages`, `file`, `copied`, `time`, `image` (Vorschaubild oder leer), `link` (Seite der App) |
| `scanservjs_fax_sent` | `number`, `pages`, `source`, `time` |
| `scanservjs_fax_failed` | `number`, `pages`, `source`, `message`, `time` (beim Empfang `direction: receive`) |

| Sensor | Zustand | Attribute |
| :--- | :--- | :--- |
| `sensor.scanservjs_letzter_scan` | Zeitpunkt (timestamp) | `datei`, `groesse_kb`, `voreinstellung`, `scans_heute` |
| `sensor.scanservjs_fax_empfangen` | Zeitpunkt des letzten Faxes | `absender`, `nummer`, `seiten`, `datei` |
| `sensor.scanservjs_fax_gesendet` | Zeitpunkt der letzten Sendung | `ergebnis` (gesendet/fehler), `nummer`, `seiten`, `quelle`, `meldung` |

Die Sensoren werden von der App gesetzt (nicht über eine Integration); nach einem HA-Neustart sind sie spätestens nach 10 Minuten wieder da. Für Automationen deshalb die **Ereignisse** als Auslöser nehmen.

`fax_receive_notify` (Standard an) zeigt zusätzlich eine Benachrichtigung in HA je empfangenem Fax.

**Aufs Handy:** Blueprint [`blueprints/automation/scanservjs/fax_empfangen_benachrichtigen.yaml`](../blueprints/automation/scanservjs/fax_empfangen_benachrichtigen.yaml) importieren (Einstellungen → Automationen & Szenen → Blueprints → Blueprint importieren, URL der Datei auf GitHub), Handy wählen, fertig. Antippen öffnet die App. Wer den Blueprint schon nutzt: im Menü des Blueprints *Erneut importieren* wählen, damit das Vorschaubild erscheint. Ohne Blueprint im Automationseditor: Auslöser *Manuelles Ereignis* `scanservjs_fax_received`, Aktion *Benachrichtigung über die Companion-App*.

**Vorschaubild (ab 1.13.0, `fax_receive_preview`, Standard an):** Die App legt die erste Seite jedes empfangenen Faxes als Bild unter `/media/.scanservjs-fax/` ab, der Blueprint zeigt es in der Benachrichtigung. Das Bild ist nur mit einer HA-Anmeldung abrufbar, hat einen zufälligen Namen, erscheint nicht im Medienbrowser und wird nach 48 Stunden gelöscht (in dieser Zeit ist es in HA-Backups mit dem Ordner `media` enthalten). Lässt sich das Bild nicht erzeugen, kommt die Benachrichtigung ohne Bild. Auf dem iPhone steuert *Einstellungen → Mitteilungen → Vorschauen zeigen*, ob es auf dem Sperrbildschirm zu sehen ist.

## Design „IoT OWL“ (`ui_theme`, Standard `owl`)

`owl` oder `standard`. Grundlage ist `owl-brand` 1.0.0 (Commit `4680adf`), unverändert in `ui/owl-brand/` (Prüfung mit `sha256sum -c SHA256SUMS`); eigene Anpassungen nur in `ui/addon/`. Das Add-on ergänzt beim Start `<link>`/`<script>`-Tags in der scanservjs- und der Fax-Seite; scanservjs-Logik und Bundle bleiben unverändert. Schriften lokal, Lizenzen: Barlow und JetBrains Mono SIL OFL 1.1, Syncopate Apache 2.0. Gilt auch für Schnellscan und Verlauf. Animationen stoppen bei *Bewegung reduzieren* und mit dem Schalter **Animationen aus** auf den Zusatzseiten.

## Fehlersuche

- **Scanner nicht erkannt:** Add-on-Log prüfen, im Container `scanimage -L` ausführen, `saned_net_hosts`/`airscan_devices` prüfen, bei Netzwerkgeräten `generic_scanner_ip` setzen.
- **Weboberfläche nicht erreichbar:** Status „started“ prüfen, Ingress muss aktiv sein, zur Fehlersuche direkt Port `8080` testen.
- **Brother-Registrierung:** EULA-Zustimmung, Paketquelle bzw. lokalen Pfad prüfen, `brsaneconfig4 -q`; notfalls zurück in den generischen Modus.
- **Grenzen:** nur `amd64`; der automatische Brother-Download hängt an Brother-Metadaten; `brscan-skey` kann fehlen, ohne das generische Scannen zu blockieren.

## Rechtliches

Inoffizielles Community-Projekt, nicht verbunden mit Home Assistant oder Brother. Brother-Treiberpakete nicht erneut hochladen. Siehe `LICENSE` und `LEGAL_FORUM_SHARING.md` im Repository.
