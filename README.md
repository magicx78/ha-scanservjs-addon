<p align="center">
  <img src="docs/images/readme-banner.svg" alt="scanservjs Scan Server – Scannen. Faxen. Paperless." width="100%">
</p>

<p align="center">
  <strong>Dein Scanner und dein Brother-Multifunktionsgerät – direkt in Home Assistant.</strong><br>
  Ein Community-Add-on mit scanservjs-Web-Oberfläche, Scan-Weiterleitung an Paperless-ngx und optionalem Fax.
</p>

<p align="center">
  <a href="https://github.com/magicx78/ha-scanservjs-addon/releases/latest"><img src="https://img.shields.io/github/v/release/magicx78/ha-scanservjs-addon?label=RELEASE&amp;color=aaff00&amp;labelColor=060412" alt="Aktueller Release"></a>
  <a href="scanservjs/config.yaml"><img src="https://img.shields.io/badge/ADD--ON-1.11.1-aaff00?labelColor=060412" alt="Add-on-Version 1.11.1"></a>
  <a href="https://github.com/magicx78/ha-scanservjs-addon/actions/workflows/build.yml"><img src="https://img.shields.io/github/actions/workflow/status/magicx78/ha-scanservjs-addon/build.yml?branch=main&amp;label=BUILD&amp;labelColor=060412&amp;color=00ffaa" alt="Build"></a>
  <a href="https://github.com/magicx78/ha-scanservjs-addon/issues"><img src="https://img.shields.io/badge/COMMUNITY-WELCOME-ff0088?labelColor=060412" alt="Community willkommen"></a>
</p>

<p align="center">
  <a href="#01--auf-einen-blick">Übersicht</a> ·
  <a href="#03--installation">Installation</a> ·
  <a href="#installation-mit-einem-ki-assistenten">KI-Installation</a> ·
  <a href="#04--projektstand">Projektstand</a> ·
  <a href="#05--mitmachen">Mitmachen</a> ·
  <a href="scanservjs/DOCS.md">Dokumentation</a>
</p>

---

> [!IMPORTANT]
> **Inoffizielles Community-Projekt.** Nicht verbunden mit Home Assistant oder Brother. Proprietäre Brother-Treiber werden nicht mitgeliefert, sondern nur auf deinen ausdrücklichen Wunsch (EULA-Zustimmung) geladen. Zielsystem ist Home Assistant OS auf `amd64`.

## `01 /` Auf einen Blick

Dieses Repository ist ein **Home-Assistant-Add-on-Repository**. Das Haupt-Add-on **scanservjs Scan Server** (Version 1.11.1) bringt [scanservjs](https://github.com/sbs20/scanservjs) für SANE-kompatible Scanner nach Home Assistant, mit Ingress-Zugriff, reproduzierbarem Docker-Build und optionaler Brother-Unterstützung.

| | Was dich erwartet |
| :--- | :--- |
| 🖨️ **Scan-Weboberfläche** | scanservjs über Home-Assistant-Ingress; USB-, Netzwerk- (SANE/AirScan eSCL/WSD) und Brother-Geräte. |
| 📂 **Paperless-ngx** | Fertige Scans landen in `copy_scans_to` (z. B. `/share/paperless/consume`); mehrseitige Scans nie als ZIP. |
| 📄 **Einzelblatt-Stapel** | Ein ADF-Stapel wird zu einem Dokument je Seite statt zu einem langen PDF (ab 1.4.0). |
| 🔘 **Brother-Gerätetasten** | „Scan to File/Email/Image/OCR“ am Gerät, mit wählbarem Format und Ziel (`brscan4`, optional). |
| 📠 **Fax senden** | Über den Brother-MFC, mit Rufnummernprüfung und Bestätigung (ab 1.5.0, optional). |
| 📥 **Fax empfangen** | Als „PC-Fax Receive“-Client, Ablage als PDF (ab 1.6.0, optional). |
| 🖨️ **Fax als Netzwerkdrucker** | Drucker „HA-Fax“ per AirPrint/IPP im LAN (ab 1.7.0, optional). |
| 🖨️ **Drucker „HA-Scan“** | Druckt nicht, sondern legt jeden Auftrag wie einen Scan ab, mit PDF/OCR/Einzelblatt/JPG, Auflösung und Farbe (ab 1.10.0, optional). |
| 📱 **Schnellscan** | Scannen vom Handy oder PC mit denselben Einstellungen wie die Oberfläche und gespeicherten Voreinstellungen (ab 1.9.0). |
| 🗂️ **Verlauf** | Scan-Liste sowie gesendete und empfangene Faxe mit PDF-Links (ab 1.9.0). |
| 🏠 **Home Assistant** | Ereignisse und Sensoren für Scans und Faxe, Benachrichtigung bei Fax-Empfang, Blueprint fürs Handy (ab 1.9.0). |
| 🦉 **Design „IoT OWL“** | Dunkles Markendesign für Oberfläche und Fax-Seite, mit lokalen Schriften (ab 1.8.0). |
| 🤖 **KI-Varianten** | Eigene Add-ons für Dokumentenklassifikation und lokale Dokumentensuche. |

Welche Funktionen laufen, hängt vom Scanner, vom Netzwerk und von den Add-on-Optionen ab. Alles Optionale ist standardmäßig ausgeschaltet; an sind nur Design, Verlauf und die Meldungen an Home Assistant.

## `02 /` Ein Add-on. Mehr Papierkram erledigt.

### 🖨️ Scannen mit scanservjs

Das Add-on startet scanservjs mit Ingress (Seitenleiste „scanservjs“) und zusätzlich auf Port `8080`. Geräte werden über SANE gefunden: per `saned_net_hosts`, per `airscan_devices` oder, wenn die Autoerkennung unzuverlässig ist, über `generic_scanner_ip` (erzeugt eSCL/WSD-Einträge). Die Geräteliste wird auf Wunsch zwischengespeichert (`device_cache`), fertige Scans liegen dauerhaft unter `output_dir` (Standard `/share/scanservjs/output`). OCR läuft mit Tesseract (`ocr_lang`, Standard `deu+eng`).

➡️ [Alle Optionen in der Dokumentation](scanservjs/DOCS.md)

### 📂 Weiterleitung an Paperless-ngx

`copy_scans_to_mode` (`auto`, `paperless`, `custom`) und `copy_scans_to` bestimmen das Zielverzeichnis. Kopiert werden nur Dateitypen, die Paperless annimmt. Mehrseitige Ergebnisse werden zu **einem** mehrseitigen PDF (Rückfall: mehrseitiges TIF) zusammengefügt, nie als ZIP geliefert. Die Kopie erfolgt atomar; schlägt das Zusammenfügen fehl, bleiben alle Seiten erhalten und nichts wird kopiert.

Die zwei Formate **„PDF Einzelblaetter (JPG | je Seite ein Dokument)“** und die verlustfreie Variante (Option `single_sheet_pipelines`, Standard an) legen jede Seite eines ADF-Stapels als eigene Datei `scan_<Zeit>_p01.pdf`, `_p02.pdf`, … ab; Paperless macht daraus je ein Dokument.

### 🔘 Brother-Unterstützung (optional)

Mit `brother_enable: true` und `brother_accept_eula: true` richtet das Add-on `brscan4` ein (Quelle `auto`, `url` oder `local`) und registriert das Gerät per `brsaneconfig4`. Die Gerätetasten werden über `brscan-skey` bedient: Ausgabeformat, Auflösung, Quelle (`ADF`/`FB`) und Ziel je Taste sind einstellbar, für Image und OCR gibt es optionale Webhook-Auslöser für Home Assistant. Mit `brother_fast_discovery` (Standard an) wird nur das Brother-Backend geladen und die Netzwerksuche übersprungen.

Für HP, Epson, Canon, Xerox & Co. bleibt `brother_enable: false`; der generische SANE-Modus ist der empfohlene Standard.

### 📠 Fax senden (ab 1.5.0, optional)

Mit `fax_enable: true` (Standard aus) installiert das Add-on CUPS (nur Unix-Socket, kein Netzwerk-Port) und den offiziellen Brother-PC-FAX-Treiber. Die Seite **Fax** (runder Knopf unten rechts in der Oberfläche) sendet eine Datei aus der Scan-Liste oder einen Upload (PDF/TIF/JPG/PNG, max. 25 MB, 50 Seiten). Notruf- und Sondernummern sind gesperrt, jede Sendung braucht eine Bestätigung und wird nur einmal ausgeführt. Eine Kopie des gesendeten PDFs geht nach `copy_scans_to`. Das Gerät braucht eine funktionierende Telefonleitung.

### 📥 Fax empfangen (ab 1.6.0, optional)

Mit `fax_receive_enable: true` meldet sich das Add-on per SNMP als „PC-Fax Receive“-Client am Brother-MFC an (eigene Umsetzung des Protokolls, siehe [`docs/fax-empfang-protokoll.md`](docs/fax-empfang-protokoll.md)), holt eingehende Faxe ab und legt sie als `fax_empfangen_<Zeit>_<Absender>.pdf` in `copy_scans_to` ab. Fehlerhafte Übertragungen landen nie dort, sondern als Rohdaten in `/data/fax/failed`. **Die Empfangsart am Gerät stellst du selbst einmal ein** (PC-Fax-Empfang, Name aus `fax_receive_name`); das Add-on ändert sie nicht.

### 🖨️ Fax als Netzwerkdrucker „HA-Fax“ (ab 1.7.0, optional)

Mit `fax_printer_enable: true` (braucht `fax_enable`) erscheint im LAN der Drucker **HA-Fax** (IPP Everywhere/AirPrint, keine Treiber nötig, Bekanntgabe per mDNS). Er sendet nie von selbst: Steht im Dokumentnamen `Fax <Nummer>`, wird genau einmal gesendet; sonst wartet der Auftrag unter **Wartende Faxe** auf deine Bestätigung. Zugriff nur aus lokalen Netzen.

### 🖨️ Drucker „HA-Scan“: drucken statt scannen (ab 1.10.0, optional)

Mit `scan_printer_enable: true` erscheint im LAN ein zweiter Drucker **HA-Scan** (IPP Everywhere/AirPrint, keine Treiber, Bekanntgabe per mDNS, derselbe CUPS und Port wie HA-Fax). Er druckt nie: Jeder Auftrag landet wie ein Scan in der scanservjs-Dateiliste, im Verlauf, als Ereignis `scanservjs_scan_completed` in Home Assistant und auf Wunsch in `copy_scans_to` (Paperless). Er nutzt dieselben Pipelines wie die Oberfläche: PDF, PDF mit OCR, PDF-Einzelblätter, JPG oder das Original-PDF, dazu Auflösung und Farbe/Grau/Schwarzweiß. Vorgaben stehen in den Optionen `scan_printer_*`, pro Auftrag reichen Schlüsselwörter im Dokumentnamen, z. B. `Rechnung OCR Grau 300dpi`. Details in [`DOCS.md`](scanservjs/DOCS.md#netzwerkdrucker-ha-scan-ab-1100-scan_printer_enable-aus), Test nach dem Update: [`docs/ha-scan-testanleitung.md`](docs/ha-scan-testanleitung.md).

### 📱 Schnellscan, Scanvorschau und Verlauf (ab 1.9.0)

Unten rechts in der Oberfläche sitzt eine Knopfleiste: **Vorschau an/aus** blendet die Scanvorschau aus (praktisch auf dem Handy, je Browser gemerkt), **Schnellscan** öffnet eine handytaugliche Scan-Seite mit denselben Feldern wie die Oberfläche (Gerät, Quelle, Auflösung, Modus, Mehrseitig, Filter, Format) und **Voreinstellungen**, die auf Handy und PC gleich sind. **Verlauf** zeigt alle Scans sowie gesendete und empfangene Faxe mit PDF-Links. Voreinstellungen lassen sich auch ohne Browser starten, z. B. per `rest_command` aus einer Automation.

### 🏠 Home-Assistant-Anbindung (ab 1.9.0)

Mit `ha_integration` (Standard an) meldet das Add-on jeden Scan und jedes Fax als Ereignis (`scanservjs_scan_completed`, `scanservjs_fax_received`, `scanservjs_fax_sent`, `scanservjs_fax_failed`) und als Sensor (`sensor.scanservjs_letzter_scan`, `sensor.scanservjs_fax_empfangen`, `sensor.scanservjs_fax_gesendet`). Eingehende Faxe erzeugen eine Benachrichtigung in HA (`fax_receive_notify`); fürs Handy gibt es den Blueprint [`fax_empfangen_benachrichtigen.yaml`](blueprints/automation/scanservjs/fax_empfangen_benachrichtigen.yaml).

### 🦉 Design „IoT OWL“ (ab 1.8.0)

`ui_theme: owl` (Standard) gibt der scanservjs-Oberfläche, der Fax-Seite, dem Schnellscan und dem Verlauf das IoT-OWL-Design (dunkel, Acid-Grün, Syncopate, Barlow, JetBrains Mono, schräge Knöpfe); `standard` stellt den Originallook wieder her. Grundlage ist die Marken-Vorlage `owl-brand` 1.0.0, unverändert nach [`scanservjs/ui/owl-brand/`](scanservjs/ui/owl-brand/) kopiert. Die Schriften werden lokal ausgeliefert, es gibt keine externen Anfragen. Animationen nutzen nur `transform`/`opacity` und lassen sich per Systemeinstellung *Bewegung reduzieren* oder über den Schalter **Animationen aus** abschalten.

### 🤖 Weitere Add-ons in diesem Repository

| Add-on | Version | Wofür |
| :--- | :--- | :--- |
| **scanservjs Scan Server** (`scanservjs`) | 1.11.1 | Das Haupt-Add-on, ohne KI. |
| **scanservjs + KI (Paperless-AI)** (`scanservjs_ai`) | 2.7.3 | Scanner-Web-UI mit automatischer Klassifikation per Claude oder lokal mit Ollama (Titel, Tags, Korrespondenten für Paperless-ngx). Eigener Stand, ohne die Funktionen, die das Haupt-Add-on seit 1.4.0 dazubekommen hat (Einzelblatt-Stapel, Fax, Design, Schnellscan, Verlauf, Drucker „HA-Scan“). |
| **scanservjs RAG Dokumentensuche** (`scanservjs-rag`) | 1.0.26 | Lokale KI-Dokumentensuche mit Ollama und ChromaDB. |
| **Paperless-AI** (Ordner `paperless-ai/`) | – | Kein Add-on, sondern ein Post-Consumption-Script für Paperless-ngx; siehe [`paperless-ai/README.md`](paperless-ai/README.md). |

## `03 /` Installation

**Voraussetzungen**

- Home Assistant OS (oder Supervised) auf **`amd64`**; `aarch64` wird derzeit nicht veröffentlicht
- Ein SANE-kompatibler Scanner (USB vor dem Add-on-Start anschließen oder im Netzwerk erreichbar)
- Für Fax: ein Brother-MFC mit Telefonleitung und `brother_scanner_ip`
- Für Paperless: ein erreichbares Consume-Verzeichnis, z. B. `/share/paperless/consume`

### Über den Add-on-Store

[![Repository zu Home Assistant hinzufügen](https://my.home-assistant.io/badges/supervisor_add_addon_repository.svg)](https://my.home-assistant.io/redirect/supervisor_add_addon_repository/?repository_url=https%3A%2F%2Fgithub.com%2Fmagicx78%2Fha-scanservjs-addon)
[![Add-on in Home Assistant öffnen](https://my.home-assistant.io/badges/supervisor_addon.svg)](https://my.home-assistant.io/redirect/supervisor_addon/?addon=9ca70578_scanservjs&repository_url=https%3A%2F%2Fgithub.com%2Fmagicx78%2Fha-scanservjs-addon)

1. Öffne den ersten Button oder füge `https://github.com/magicx78/ha-scanservjs-addon` unter **Einstellungen → Apps → App installieren → Menü (⋮) → Repositories** hinzu (vor Home Assistant 2026.2: **Einstellungen → Add-ons → Add-on-Store**).
2. Öffne **scanservjs Scan Server** und klicke auf **Installieren**.
3. Passe die Optionen an und starte das Add-on.
4. Prüfe die Geräteerkennung über `/api/v1/context` und scanne einmal zur Probe.

**Empfohlener Start:** Lass `brother_enable: false`, solange du die Brother-Werkzeuge nicht ausdrücklich brauchst, und richte Netzwerkscanner über `saned_net_hosts`, `airscan_devices` oder `generic_scanner_ip` ein. Beispiele für beide Modi und alle Optionen stehen in der [Dokumentation](scanservjs/DOCS.md).

### Installation mit einem KI-Assistenten

Du nutzt Claude, ChatGPT oder einen anderen Assistenten mit Zugriff auf deine Home-Assistant-Instanz (z. B. über einen HA-MCP-Server) oder möchtest dich Schritt für Schritt anleiten lassen? Kopiere diesen Prompt, ersetze die Werte in `<…>` und schicke ihn ab:

```text
Hilf mir, die Home-Assistant-App (früher Add-on) "scanservjs Scan Server" aus
https://github.com/magicx78/ha-scanservjs-addon zu installieren und einzurichten.
Lies zuerst README.md und scanservjs/DOCS.md aus dem Repository.

Meine Umgebung:
- Home Assistant OS auf amd64, Version: <z. B. 2026.12>
- Scanner: <Hersteller/Modell>, angeschlossen per <USB | Netzwerk, IP <IP>>
- Brother-MFC mit Faxleitung: <ja/nein>; falls ja: Fax senden <ja/nein>,
  Fax empfangen <ja/nein>, Netzwerkdrucker "HA-Fax" <ja/nein>
- Drucker "HA-Scan" (Drucken wird wie ein Scan abgelegt): <ja/nein>
- Paperless-ngx Consume-Ordner: <z. B. /share/paperless/consume oder keiner>
- Benachrichtigung bei Fax-Empfang aufs Handy: <ja/nein, Name des Handys>

Vorgehen:
1. Erkläre, welche Optionen ich brauche, und zeige mir die fertige
   Options-YAML (nur Optionen, die von den Standardwerten abweichen).
2. Brother-Treiber nur mit brother_accept_eula: true und erst nach meinem
   ausdrücklichen OK. Keine Passwörter oder Tokens in Optionen eintragen.
3. Ändere nichts an Home Assistant, ohne mir die Änderung vorher zu zeigen
   und mein OK abzuwarten (Repository hinzufügen, App installieren, Optionen
   setzen, App starten).
4. Prüfe nach dem Start das App-Log und die Geräteerkennung
   (<Ingress>/api/v1/context), dann einen Probe-Scan über "Schnellscan".
5. Lege mit mir zwei Voreinstellungen an (z. B. "Brief ADF 300 dpi Grau" und
   "Foto Flachbett 600 dpi Farbe").
6. Falls Fax-Empfang gewünscht: erkläre die Einstellung am Gerät
   (PC-Fax-Empfang, Name aus fax_receive_name) und richte den Blueprint
   blueprints/automation/scanservjs/fax_empfangen_benachrichtigen.yaml für
   mein Handy ein.
7. Fasse am Ende zusammen, was eingerichtet ist und was ich selbst noch tun muss.
```

Der Assistent soll jede Änderung vorher zeigen; Treiber-Lizenz (EULA), Passwörter und Zugangsdaten bestätigst bzw. gibst du immer selbst ein.

## `04 /` Projektstand

> [!NOTE]
> **Aktiv in Entwicklung.** Das Haupt-Add-on steht bei Version 1.11.1, die Repository-Releases bei v2.7.0 (siehe [Änderungsprotokoll](CHANGELOG.md)).

**Bereits umgesetzt:** Scan-Weboberfläche, Paperless-Weiterleitung ohne ZIP, Einzelblatt-Stapel, Brother-Gerätetasten, Fax senden, Fax empfangen, Fax als Netzwerkdrucker, der Drucker „HA-Scan“ (Drucken als Scan), das Design „IoT OWL“, Schnellscan mit Voreinstellungen, Scanvorschau an/aus, Verlauf für Scans und Faxe sowie Ereignisse und Sensoren in Home Assistant. Jede Änderung und zusätzlich einmal täglich wird automatisch gegen die aktuelle Home-Assistant-Version geprüft (täglich auch gegen die Beta).

**Bekannte Grenzen:**

- Nur `amd64`.
- Der automatische Brother-Download hängt an den Metadaten und Paketen von Brother; `brscan-skey` kann in manchen Umgebungen fehlen, ohne das generische Scannen zu blockieren.
- Brother-Web-/API-Scans sind für das `MFC-L2710DW` über `brother4:net1;dev0` geprüft. Das Fax-Modul wurde für Brother-MFCs gebaut; der Empfang folgt dem aus der Brother-Software ermittelten Protokoll und ist laut [Protokolldokument](docs/fax-empfang-protokoll.md) noch am echten Gerät zu prüfen.
- Leere Rückseiten werden nicht automatisch entfernt; für einseitige Vorlagen Simplex-Scan nutzen.

➡️ [Änderungsprotokoll](CHANGELOG.md) · [Fortschritt](PROGRESS.md) · [Releases](https://github.com/magicx78/ha-scanservjs-addon/releases)

## `05 /` Mitmachen

**Du kennst dich mit Home Assistant, SANE, Docker oder Paperless aus – oder möchtest mit uns lernen?** Wir freuen uns über Unterstützung jeder Art.

- 🐛 **Fehler gefunden?** [Erstelle ein Issue](https://github.com/magicx78/ha-scanservjs-addon/issues/new) und hänge bereinigte Logs an (keine Rufnummern, keine IP-Adressen).
- 💡 **Eine Idee oder Verbesserung?** Teile sie in einem [Issue](https://github.com/magicx78/ha-scanservjs-addon/issues).
- 🔧 **Du möchtest Code oder Dokumentation beitragen?** Ein [Pull Request](https://github.com/magicx78/ha-scanservjs-addon/pulls) ist willkommen.
- 🧪 **Du testest mit anderem Scanner oder Faxgerät?** Deine Erfahrungen helfen uns, das Projekt besser zu machen.

Beim Teilen in Foren: bitte den Hinweis „Inoffizielles Community-Add-on. Nicht verbunden mit Home Assistant oder Brother.“ verwenden und keine proprietären Brother-Treiberpakete hochladen. Vorlagen: [`LEGAL_FORUM_SHARING.md`](LEGAL_FORUM_SHARING.md), [`FORUM_POST_TEMPLATE_DE.md`](FORUM_POST_TEMPLATE_DE.md), [`FORUM_POST_TEMPLATE_HA_COMMUNITY_DE.md`](FORUM_POST_TEMPLATE_HA_COMMUNITY_DE.md). 💚

## `06 /` Links

| | |
| :--- | :--- |
| 📖 **Dokumentation und Optionen** | [scanservjs/DOCS.md](scanservjs/DOCS.md) |
| 🏠 **Blueprint Fax-Empfang** | [blueprints/automation/scanservjs/fax_empfangen_benachrichtigen.yaml](blueprints/automation/scanservjs/fax_empfangen_benachrichtigen.yaml) |
| 📠 **Fax-Empfangsprotokoll** | [docs/fax-empfang-protokoll.md](docs/fax-empfang-protokoll.md) · [Machbarkeit](docs/fax-machbarkeit.md) |
| 🗺️ **Fortschritt** | [PROGRESS.md](PROGRESS.md) |
| 📝 **Was sich geändert hat** | [CHANGELOG.md](CHANGELOG.md) |
| 🔒 **Sicherheit** | [SECURITY.md](SECURITY.md) |
| 🐛 **Fehler & Ideen** | [GitHub Issues](https://github.com/magicx78/ha-scanservjs-addon/issues) |
| 📦 **Versionen** | [GitHub Releases](https://github.com/magicx78/ha-scanservjs-addon/releases) |
| ⚖️ **Lizenz** | [LICENSE](LICENSE) |
| 🔗 **Ursprung** | [hoenas/ha-scanservjs-addon](https://github.com/hoenas/ha-scanservjs-addon) (Basis dieses Forks) |

---

<p align="center"><strong>OPEN SOURCE · HOME ASSISTANT · COMMUNITY</strong><br>Mit Neugier entwickelt. Gemeinsam besser gemacht. 💚</p>
