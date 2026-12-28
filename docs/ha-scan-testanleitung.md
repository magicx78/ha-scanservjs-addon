# Testanleitung: Drucker „HA-Scan“ (scanservjs 1.10.0)

HA-Scan druckt nie. Jeder Auftrag wird abgelegt, als wäre er gescannt worden. Diese Anleitung prüft das nach dem Update von einem PC aus. Es wird weder ein Fax gesendet noch auf einem echten Drucker gedruckt.

## 1. Vorbereitung im Add-on

1. Add-on auf 1.10.0 aktualisieren.
2. In der Konfiguration setzen (alles andere bleibt):
   ```yaml
   scan_printer_enable: true
   # optional, Standardwerte:
   scan_printer_format: pdf          # pdf | pdf_ocr | pdf_sheets | jpg | original
   scan_printer_mode: auto           # auto | color | gray | lineart
   scan_printer_resolution: 300
   scan_printer_copy_to_target: true
   ```
   Ist `fax_printer_enable` an, nutzt HA-Scan denselben Port (`fax_printer_port`, z. B. 631). Sonst gilt `scan_printer_port` (Standard 631).
3. Add-on neu starten. Im Protokoll müssen stehen:
   - `Scan-Drucker HA-Scan bereit: ipp://<HA-IP>:631/printers/HA-Scan`
   - `[fax-mdns] HA-Scan bekanntgegeben: ipp://<HA-IP>:631/printers/HA-Scan`
   - `[ha-scan] Netzwerkdrucker HA-Scan aktiv, Eingang /data/scanprinter/inbox`

## 2. Drucker am PC einrichten

Die Adresse ist immer `ipp://<HA-IP>:<Port>/printers/HA-Scan`, z. B. `ipp://10.10.10.165:631/printers/HA-Scan`.

- **Linux (CUPS, z. B. XFCE):**
  ```bash
  lpadmin -p HA-Scan -E -v ipp://10.10.10.165:631/printers/HA-Scan -m everywhere
  ```
  Oder in *Druckereinstellungen → Hinzufügen*: HA-Scan erscheint im Netz (mDNS).
- **Windows 10/11:** *Einstellungen → Bluetooth und Geräte → Drucker und Scanner → Gerät hinzufügen*. HA-Scan erscheint im Netz. Sonst *Manuell hinzufügen → TCP/IP oder Hostname → Protokoll IPP* und `http://10.10.10.165:631/printers/HA-Scan` eintragen.
- **macOS / iPhone / iPad:** HA-Scan erscheint im Druckdialog (AirPrint).

## 3. Testdrucke

Den Dokumentnamen bestimmt das Programm, meist der Dateiname. Für die Tests ein beliebiges Dokument unter dem jeweiligen Namen speichern und drucken, oder unter Linux:

```bash
lp -d HA-Scan -t "Test Rechnung OCR Grau" /usr/share/cups/data/testprint
```

| Nr. | Dokumentname | Erwartetes Ergebnis |
| :--- | :--- | :--- |
| 1 | `Test Brief` | `scan_<Datum Zeit>_Test Brief.pdf`, Farbe, 300 dpi, Kopie in `copy_scans_to` |
| 2 | `Test Rechnung OCR Grau` | `..._Test Rechnung.pdf`, durchsuchbar (Text markierbar), Graustufen |
| 3 | `Test Stapel Einzelblatt` | je Seite `..._Test Stapel_p01.pdf`, `..._p02.pdf`, im Dateien-Tab und in `copy_scans_to` |
| 4 | `Test Foto JPG 150dpi OhnePaperless` | `..._Test Foto.jpg` (bei mehreren Seiten `..._p01.jpg`, `..._p02.jpg`), **keine** Kopie in `copy_scans_to` |
| 5 | `Test Plan Original` | `..._Test Plan.pdf` unverändert (Vektor, Text wie im Original) |
| 6 | `Test Brief` mit „Schwarzweiß/Graustufen“ im Druckdialog | wie 1, aber Graustufen (nur bei `scan_printer_mode: auto`) |

## 4. Wo die Datei landet

1. **scanservjs, Tab „Dateien“** (Ordner `output_dir`, z. B. `/share/scanservjs/output`): Name `scan_<JJJJ-MM-TT HH.MM.SS>_<Dokumentname>.<Endung>`. Schlüsselwörter und Dateiendung sind aus dem Namen entfernt.
2. **Paperless-Eingang** (`copy_scans_to`, z. B. `/share/paperless/consume`), wenn `scan_printer_copy_to_target: true` und kein `OhnePaperless` im Namen.
3. **Verlauf** (`<Ingress>/verlauf/`, Tab Scans): Quelle „Drucker HA-Scan: <Dokumentname>“, Spalte Paperless „ja“.
4. **Home Assistant:** Ereignis `scanservjs_scan_completed` mit `source: HA-Scan` und `title`. Prüfen unter *Entwicklerwerkzeuge → Ereignisse → Ereignis abonnieren* `scanservjs_scan_completed`, dann drucken. `sensor.scanservjs_letzter_scan` zeigt die Datei.

## 5. Wenn nichts ankommt

- Add-on-Protokoll nach `[ha-scan]` durchsuchen. Fehlgeschlagene Aufträge liegen mit Fehlertext in `/data/scanprinter/failed`.
- Steht `Port 631 ist schon belegt`: auf dem HA-Rechner läuft ein anderer CUPS. `scan_printer_port` (bzw. `fax_printer_port`) auf z. B. 8631 setzen und die Adresse am PC anpassen.
- Der Auftrag hängt am PC in der Warteschlange: Ist der PC im selben LAN? Aufträge werden nur aus lokalen Netzen angenommen.
- Wird HA-Scan nicht gefunden (mDNS): Drucker mit der festen Adresse einrichten oder `scan_printer_host_ip` setzen.

## 6. Zurück

`scan_printer_enable: false` und Add-on neu starten. Die Warteschlange HA-Scan verschwindet, HA-Fax bleibt unverändert. Am PC den Drucker HA-Scan entfernen (Linux: `lpadmin -x HA-Scan`).
