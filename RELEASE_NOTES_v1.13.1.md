Erstes Release seit März 2026. Ab jetzt trägt jedes Release die Version des Haupt-Add-ons **scanservjs Scan Server**; deshalb folgt v1.13.1 auf v2.7.0 (das war die Nummer des KI-Add-ons).

| Add-on | Version |
| :--- | :--- |
| scanservjs Scan Server | 1.13.1 |
| scanservjs + KI (Paperless-AI) | 2.7.6 |
| scanservjs RAG Dokumentensuche | 1.0.27 |

## Neu seit v2.7.0

- **Schnellscan** fürs Handy mit gespeicherten Voreinstellungen, dazu ein **Verlauf** für Scans und Faxe
- **Drucker „HA-Scan“:** druckt nicht, sondern legt jeden Auftrag wie einen Scan ab (ab Werk aus)
- **Fax** über Brother-Geräte: senden, empfangen und als Netzwerkdrucker „HA-Fax“ (ab Werk aus)
- **Home Assistant:** Ereignisse und Sensoren für Scans und Faxe, Blueprint für die Fax-Benachrichtigung aufs Handy mit Vorschaubild
- **Einzelblatt-Stapel:** je Seite ein eigenes Dokument; kein Format erzeugt mehr eine ZIP-Datei
- **Design „IoT OWL“**, umschaltbar auf den Originallook
- **Schnellerer Start**, auch bei ausgeschaltetem Scanner; bei Papierstau bleiben die schon gescannten Seiten erhalten

## Behoben in 1.13.1

- Drucker „HA-Fax“: Steht hinter der Nummer ein Datum oder eine kurze Zahl, fragt das Add-on nach, statt an eine falsche Nummer zu senden.
- Faxnummern wie „+49 (0)521 …“ werden richtig gewählt.
- Bricht der Fax-Empfang ab, bleiben die schon übertragenen Seiten erhalten.
- Einzelne Einträge in `airscan_devices` und `saned_net_hosts` sowie `generic_scanner_ip` wirken wieder.
- Abgebrochene Downloads des Brother-Treibers werden erkannt und neu geladen.

## Update

In Home Assistant unter **Einstellungen → Apps** aktualisieren. Wer den Blueprint für Fax-Benachrichtigungen schon nutzt, importiert ihn einmal neu, damit das Vorschaubild erscheint.

Alle Änderungen: [scanservjs](https://github.com/magicx78/ha-scanservjs-addon/blob/main/scanservjs/CHANGELOG.md) · [KI-Add-on](https://github.com/magicx78/ha-scanservjs-addon/blob/main/scanservjs-ai/CHANGELOG.md) · [Dokumentensuche](https://github.com/magicx78/ha-scanservjs-addon/blob/main/scanservjs-rag/CHANGELOG.md)
