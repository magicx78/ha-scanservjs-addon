# Änderungsprotokoll

## 1.13.2

**Behoben**

- Die Links „Verlauf öffnen“ und „scanservjs öffnen“ in den Fax-Benachrichtigungen führten in aktuellen Home-Assistant-Versionen ins Leere. Sie öffnen jetzt wieder die App (ab Home Assistant 2026.2).

## 1.13.1

**Behoben**

- Drucker „HA-Fax“: Steht direkt hinter der Nummer ein Datum oder eine Zahl („Fax 0521 123456 05.12.2026“), wird nicht mehr gesendet, sondern im Wartebereich nachgefragt. Bisher konnten diese Ziffern an die Nummer geraten.
- Faxnummern wie „+49 (0)521 …“ werden richtig gewählt, ohne die 0 in Klammern.
- Bricht der Fax-Empfang mittendrin ab, bleiben die schon übertragenen Seiten in `/data/fax/failed` erhalten.
- Ein einzelner Eintrag in `airscan_devices` oder `saned_net_hosts` wurde ignoriert, bei mehreren der letzte. Auch `generic_scanner_ip` wirkt jetzt.
- Ein abgebrochener Download des Brother-Treibers blieb gespeichert und verhinderte die Installation dauerhaft. Er wird jetzt erkannt und neu geladen; eine falsche Prüfsumme stoppt die Installation.
- Netzwerk noch nicht bereit oder Brother-Registrierung fehlgeschlagen: Die App startet trotzdem.
- Brother-IDs neben anderen Geräten in `devices` funktionieren jetzt.
- Drucker „HA-Scan“: Ein Datum am Ende des Namens („Rechnung 05.12.2026“) wird nicht mehr abgeschnitten.

**Geändert**

- Mit `datenfresser_enabled` landet ein Tastenscan, der schon im Paperless-Ordner liegt, nicht noch einmal in der Datenfresser-Inbox.

## 1.13.0

- Fax empfangen: Die Benachrichtigung aufs Handy zeigt jetzt ein Vorschaubild der ersten Seite; Antippen öffnet die App. Dafür den Blueprint „scanservjs – Fax empfangen“ einmal neu importieren.
- Neue Option `fax_receive_preview` (Standard an). Das Bild ist nur mit HA-Anmeldung abrufbar und wird nach 48 Stunden gelöscht.

## 1.12.0

- Kein Format erzeugt mehr eine ZIP-Datei, auch nicht in der Dateiliste und beim Drucker „HA-Scan“. Mehrere Seiten liegen einzeln als `…_p01`, `…_p02` usw.
- In Paperless kommt bei „PDF Einzelblaetter“ je Seite ein Dokument an, bei JPG, PNG und TIF der ganze Scan als ein PDF.
- Schnellscan und Verlauf verlinken jede Seite; das Ereignis `scanservjs_scan_completed` nennt alle Dateien (`files`).
- Schon vorhandene ZIP-Dateien im Ausgabeordner bleiben unverändert.

## 1.11.1

**Behoben**

- Die Knöpfe unten rechts (Schnellscan, Verlauf, Fax) verdecken am Seitenende nichts mehr, z. B. das Blättern in der Dateiliste.
- Handy: Verlauf, Faxe und Fax-Protokoll zeigen jeden Eintrag als Karte, statt Spalten rechts abzuschneiden. Auch die Dateiliste passt jetzt in die Breite.
- Links auf der Seite „Über“ waren im Owl-Design dunkelblau auf schwarz und nicht lesbar.
- Schnellscan rollt nach dem Scan zu Ergebnis, Fehlermeldung oder „Nächste Seite“. Bisher blieb das am Handy oft unterhalb des Bildschirms.
- Doppelte Namen für Voreinstellungen werden abgelehnt.
- Die angezeigte Schnellscan-Adresse zum Verlinken funktioniert jetzt auch außerhalb der aktuellen Sitzung.

**Geändert**

- Hinweistexte im Owl-Design sind heller und besser lesbar.
- „Vorschau an/aus“ erscheint nur noch auf der Scan-Seite.
- Das Fax-Protokoll zeigt deutsche Bezeichnungen, der Statuspunkt „Drucker“ sieht nicht mehr wie ein Fehler aus.

## 1.11.0

**Behoben**

- Papierstau oder offener Deckel beim Tastenscan über den Vorlageneinzug: Die schon gescannten Seiten bleiben erhalten (`button_…_unvollstaendig.pdf`), statt gelöscht zu werden.
- `brother_copy_file_to_target`, `brother_copy_email_to_target` und `brother_register_scanner` lassen sich jetzt wirklich abschalten.
- Schnellscan und Scan per Voreinstellung brechen bei großen Stapeln oder OCR nicht mehr nach 5 Minuten ab (jetzt 15 Minuten).
- `sensor.scanservjs_letzter_scan`: `scans_heute` zählt nach einem Neustart weiter.

**Schneller**

- Ein ausgeschalteter Scanner hält den Start der Oberfläche nicht mehr auf (bisher bis zu 26 Sekunden), sofern die Geräteliste schon gespeichert ist.
- Tastenscans starten schneller.

**Sicherheit**

- Fax-PDFs aus dem Netzwerk (Upload, Drucker „HA-Fax“) werden beim Zählen der Seiten abgeschottet verarbeitet.

## 1.10.0

- Neu: Netzwerkdrucker **„HA-Scan“** (`scan_printer_enable`, ab Werk aus). Er druckt nie, sondern legt jeden Auftrag wie einen Scan ab: PDF, PDF mit OCR, Einzelblätter, JPG oder Original, mit Auflösung und Farbmodus. Schlüsselwörter im Dokumentnamen steuern einzelne Aufträge, z. B. `Rechnung OCR Grau 300dpi`.
- „HA-Fax“ und „HA-Scan“ teilen sich einen Port.
- Verlauf und Ereignis `scanservjs_scan_completed` nennen jetzt Quelle (`source`) und Titel (`title`).

## 1.9.0

- Neu: **Schnellscan**, eine Scan-Seite fürs Handy mit gespeicherten Voreinstellungen, die sich auch ohne Browser starten lassen (z. B. per `rest_command`).
- Neu: **Verlauf** für Scans sowie gesendete und empfangene Faxe (`history_keep`, Standard 50).
- Neu: Scanvorschau lässt sich ausblenden.
- Neu: Ereignisse und Sensoren in Home Assistant (`ha_integration`, ab Werk an), Benachrichtigung bei Fax-Empfang (`fax_receive_notify`) und ein Blueprint fürs Handy.

## 1.8.0

- Neu: Design „IoT OWL“ (`ui_theme`: `owl` oder `standard`). Animationen lassen sich abschalten.
- Behoben: Meldungen unten rechts verdecken den Fax-Knopf nicht mehr.

## 1.7.0

- Neu: Netzwerkdrucker **„HA-Fax“** (`fax_printer_enable`, ab Werk aus). Steht `Fax <Nummer>` im Dokumentnamen, wird genau einmal gesendet; sonst wartet der Auftrag auf deine Bestätigung.

## 1.6.0

- Neu: **Fax empfangen** über den Brother-MFC (`fax_receive_enable`, ab Werk aus). Faxe landen als PDF in `copy_scans_to`. Die Empfangsart stellst du selbst am Gerät ein.

## 1.5.0

- Neu: **Fax senden** über den Brother-MFC (`fax_enable`, ab Werk aus), mit Nummernprüfung, Bestätigung und Protokoll.

## 1.4.0

- Neu: Formate „PDF Einzelblaetter“: Aus einem Stapel im Einzug wird je Seite ein eigenes Dokument (`single_sheet_pipelines`).
- Behoben: Alle Standard-PDF-Formate der Oberfläche scheiterten an einer ImageMagick-Regel.

## 1.3.2

- Neu: `brother_scan_source` (`ADF` oder `FB`). Tastenscans nutzen wieder den Vorlageneinzug.
- Behoben: Die Kopie nach `/share/datenfresser/inbox` läuft nur noch mit `datenfresser_enabled`.
- `brother_button_scan_format` nimmt nur noch `jpeg`, `jpg`, `png`, `tiff`, `tif` und `pdf` an.

## 1.3.1

- Behoben: Installation und Update brachen beim Bau des Images ab.

## 1.3.0

- Mehrseitige Scans gehen als ein PDF an Paperless, nie mehr als ZIP. Bei Brother-Stapeln gehen keine Seiten mehr verloren.
- Neu: `output_dir`, fertige Scans überstehen einen Neustart.
- Neu: `device_cache` und `brother_fast_discovery` für einen schnelleren Start.
- Behoben: Ein Abbruch beim Schreiben (EPIPE) oder eine gescheiterte Treiberinstallation beendet das Add-on nicht mehr.

Ältere Versionen und technische Details: [vollständiges Änderungsprotokoll](https://github.com/magicx78/ha-scanservjs-addon/blob/main/CHANGELOG.md)
