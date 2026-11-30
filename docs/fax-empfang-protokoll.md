# Fax-Empfang über Brothers „PC-Fax Receive“ (Netzwerk): Befunde und Prototyp-Plan

Stand 2026-11-30. Gerät: **MFC-L2710DW** (10.10.10.224), Telefonleitung am analogen FON-Port der FRITZ!Box.

Was ich getan habe:
- am Gerät nur **SNMP GET/WALK** (Community `public`) und Lesen der Web-Oberfläche
- **kein SET**, keine Einstellung geändert
- kein Fax empfangen oder gesendet
- keine Brother-Windows-Software heruntergeladen

## 0. Nachtrag 2026-11-30: Protokoll aus der Brother-Windows-Software ermittelt

Quelle:
- Brother-Komplettpaket `Y17C_C1_ULWL_PP-inst-L1.exe` von download.brother.com: 520.431.320 Bytes, SHA256 `4a633a36026d7ce28d66e0db2b44ef87e904d1443c46c535e70171bddb7e9d6a`.
- Darin steckt `setup/Install/Msi/PCFaxReceive.msi`. Ich habe es nur entpackt, nichts ausgeführt.
- Die Programme sind .NET-Assemblies (`BRNETWORK.DLL`, `BRPCFAX.DLL`, `BRENGINEPROCESS.EXE`, `PCFAXRX.EXE`, Version 1.4.4.0). Ich habe sie mit ILSpy (`ilspycmd` 8.2, im Docker-Image des .NET SDK) dekompiliert.
- Am Gerät habe ich nichts geändert.

### Registrierung (SNMP)
- SNMP-**SET**, Community `internal` (Brother-Standard für SET; GET nutzt `public`). Auch brscan-skey arbeitet so.
- OID `1.3.6.1.4.1.2435.2.3.9.2.101.2.12.3.0` (brNetRegisterPcFaxInfo), Typ OctetString:
  `TYPE=BR;BUTTON=PCFAX;USER="<PC-Name>";HOST=<PC-IP>:54926;APPNUM=2;DURATION=360;`
- Die Windows-Software wiederholt den SET **alle 10 s**, solange sie gerade nicht empfängt.
- Abmelden: derselbe Text mit `DURATION=0`.
- Hinweis: Am Bedienfeld lassen sich mehrere registrierte PCs auswählen. Erkannt wird der PC an `USER`.

### Benachrichtigung (UDP)
- Der PC lauscht auf **UDP 54926**.
- Wenn ein Fax ansteht, schickt das Gerät dorthin ein UDP-Paket, das die IP des PCs enthält.
- Danach verbindet sich der PC per **TCP mit Port 54923** am Gerät.

### Datenübertragung (TCP 54923): Faxmodem Class 2 mit Brother-Erweiterungen
Das Gerät verhält sich wie ein Faxmodem nach EIA-578 (Class 2, `ClassType=Two`). Ablauf beim Netzwerkempfang, gekürzt aus `ClassTwo.cs` und `ClassTwoBr.cs`:

1. Auf das Netzwerk-OK des Geräts warten.
2. `AT+BRFAXCHARCODE` (Antwort MBS oder UTF8), dann `AT+BR2015APLISUPPORT` (Antwort OK1).
3. Kennung abfragen: `AT+BRSTATIONIDNAMECHARCODE`, `AT+BRSTATIONIDNAMEDATA`, `AT+BRSTATIONIDFAXNUMBER`.
4. `AT+BRFAXQUERY000`. Antwort OK1: es liegt nichts vor. Antwort OK2: es liegen Faxe vor. Dann `AT+BRFAXSTART000`.
5. Auf `RING` warten. Danach Datum und Zeit des Empfangs (`AT+BRFAXRECEIVEDATEANDTIME`, Antwort `OK[YYYYMMDDHHmm]`), `AT+BRTIMEZONE` und Absender (`AT+BRFAXFROMNAMECHARCODE`, `AT+BRFAXFROMDATA`).
6. Class-2-Empfang:
   - Vorbereitung: `AT+FCR=1`, `AT+FBOR=1`, `AT+FDIS=1,5,…,2,0,0,0,2`.
   - Annehmen: `ATA` (Antworten `+FCON`, `+FTSI:`, `+FDCS:`), dann `AT+FDR` bis `CONNECT`.
   - Der PC sendet DC2 (0x12). Danach kommen die Seitendaten: T.4 (MH/MR), DLE-maskiert, Ende mit DLE ETX.
   - `+FET:`/`+FPTS:` je Seite. Danach `AT+FDR` für die nächste Seite oder `+FHNG:` am Ende.
7. Abschluss: `ATH0`, dann wieder auf `RING` bzw. die nächste UDP-Benachrichtigung warten.
8. Abschalten: `AT+BRFAXRECEIVEOFF0000`.

Die Seiten lassen sich mit `fax2tiff` (libtiff-tools, schon im Image) in TIFF umwandeln und dann in PDF.

**Damit ist ein Nachbau ohne Windows-VM und ohne Mitschnitt möglich.** Weg A und Weg B (Abschnitt 5) braucht es nicht mehr. Offen bleibt nur die Prüfung am echten Gerät.

## 1. Ergebnis in Kürze (Stand vor dem Nachtrag)

- Das Gerät **unterstützt PC-Fax-Empfang über das Netzwerk**, und die Funktion ist eingeschaltet (SNMP, siehe Abschnitt 3).
- Der Mechanismus ähnelt dem der Scan-Tasten (brscan-skey). Ein PC meldet sich per **SNMP-SET** am Gerät an, es gibt dafür ein eigenes Register-OID. Für PC-Fax ist laut Brother **UDP-Port 54926** vorgesehen.
- **Unbekannt** ist alles Weitere: das Format des Registrierungstexts, die Benachrichtigung auf 54926 und vor allem, **wie das Gerät die Faxdaten überträgt** (Port, Befehle, Bildformat, vermutlich G3/G4- bzw. MH/MR/MMR-Daten). Es gibt dazu weder eine öffentliche Dokumentation noch eine offene Umsetzung.
- Für einen Nachbau muss man den Datenverkehr mitschneiden. Dafür gibt es zwei Wege (Abschnitt 5). Beide brauchen Freigaben.

## 2. Öffentliche Quellen

| Quelle | Inhalt |
|---|---|
| Brother-Firewall-Hinweis: [help.brother-usa.com a_id 52673](https://help.brother-usa.com/app/answers/detail/a_id/52673/~/firewall-ports-needed-to-allow-network-communication-with-the-brother-machine) | Network PC-Fax Receiving: **UDP 54926**. Network Scanning: UDP 54925. Teilweise zusätzlich Port 137. |
| [Microsoft Q&A zu PC-FAX Rx nach Windows-Update](https://learn.microsoft.com/en-us/answers/questions/5629248/after-a-windows-update-brother-mfc-l2900dw-or-mfc) | Windows-Firewall-Regel „PC-FAX Rx“, eingehend UDP 54926. Das bestätigt: Das **Gerät spricht den PC an**, nicht umgekehrt. |
| [brother-mfc.sourceforge.net/network.html](https://brother-mfc.sourceforge.net/network.html) | Nachbau des Scan-Tasten-Protokolls, Details unten. Für PC-Fax gibt es dort nichts. |
| [BROTHER-MIB bei Observium](https://mibs.observium.org/mib/BROTHER-MIB/) | OIDs `mcfNetPcFaxRx` (siehe Abschnitt 3) |
| [Brother-Handbuch „Memory Receive Options“ L2710DW](https://support.brother.com/g/s/id/htmldoc/mfc/cv_mfcl2750dw/uke/html/GUID-522BC265-AC95-4E17-9AC9-0F599FDBB888_129.html) | PC-Fax Receive ist eine Option des Speicherempfangs. Die Faxe bleiben im Gerätespeicher, bis der PC sie abholt. Nur Schwarzweiß. |
| GitHub-Suche „brother pc-fax receive linux“ | keine Repositories gefunden |

**Analogie zu den Scan-Tasten** (brother-mfc.sourceforge.net, im Addon über brscan-skey schon im Einsatz):
- Der PC sendet ein SNMP-SET auf `1.3.6.1.4.1.2435.2.3.9.2.11.1.1.0` (`brRegisterKeyInfo`) mit dem Text
  `TYPE=BR;BUTTON=SCAN;USER="name";FUNC=IMAGE;HOST=<ip>:54925;APPNUM=1;DURATION=360;`
- Nach einem Tastendruck schickt das Gerät ein UDP-Paket (`02 00 <len> …TYPE=BR;BUTTON=SCAN;…;REGID=…;SEQ=…`) an den PC.
- Der PC holt die Daten danach per TCP 54921 ab (ESC-Befehle, Ende jeweils 0x80).

Für PC-Fax ist zu vermuten: SET auf `brNetRegisterPcFaxInfo` mit einem ähnlichen Text und `HOST=<ip>:54926`, danach ein UDP-Hinweis an 54926 und eine TCP-Abholung. **Das ist nicht belegt.**

## 3. Befunde am Gerät (SNMP GET, v1, public)

| OID | Name (BROTHER-MIB) | Wert | Bedeutung |
|---|---|---|---|
| 1.3.6.1.2.1.1.1.0 | sysDescr | `Brother NC-9300h, Firmware Ver.Z` | Netzwerkmodul |
| …2.3.9.2.101.2.1.1.0 | brFaxSupported | 1 | Fax vorhanden |
| …2.3.9.2.101.2.1.3 | brIFaxSupported | (nicht vorhanden) | kein Internet-Fax |
| …2.3.9.2.101.2.11.1/.2 | brNetFaxShareSupported/Enable | 1 / 1 | |
| **…2.3.9.2.101.2.12.1.0** | **brNetPcFaxRxSupported** | **1** | Netzwerk-PC-Fax-Empfang von der Firmware unterstützt |
| **…2.3.9.2.101.2.12.2.0** | **brNetPcFaxRxEnable** (r/w) | **1** | Protokoll eingeschaltet |
| **…2.3.9.2.101.2.12.3.0** | **brNetRegisterPcFaxInfo** (r/w) | GET liefert `"TRUE"` | Registrier-Objekt, verhält sich wie `brRegisterKeyInfo` (GET liefert ebenfalls „TRUE“) |
| …2.3.9.2.101.2.101.1–3 | brPhoneNumberLastFax / brPagesSentLastFax / brTimestampLastFax | leer / 0 / 1980-01-01 | Es wurde noch nie ein Fax übertragen. |
| …2.3.9.2.1.2.1.0 | brFaxReceiveMode | 0 | Bedeutung des Werts nicht dokumentiert, Empfangsmodus unklar |
| …2.3.9.2.1.2.3.0 | brOwnFaxNumber | leer | Absenderkennung nicht gesetzt |
| …2.3.9.2.11.1.1.0 | brRegisterKeyInfo | `"TRUE"` | Scan-Tasten-Registrierung (zum Vergleich) |

(`…` = `1.3.6.1.4.1.2435`)

Nicht lesbar ohne Anmeldung an der Web-Oberfläche: der aktuell eingestellte **Speicherempfang** (Aus, Fax-Weiterleitung, Faxspeicher oder PC-Fax-Empfang).

## 4. Offene Punkte

1. Format des Registrierungstexts für `brNetRegisterPcFaxInfo`: Felder, Port, Dauer, Name im Display.
2. Inhalt des UDP-Hinweises an 54926 und ob der PC antworten muss.
3. Abholweg: TCP-Port (54921 wie Scan? oder eigener), Befehlsfolge, Quittung, Löschen der Faxe im Gerätespeicher.
4. Datenformat der Seiten (vermutlich Brother-eigener Rahmen um G3/G4-Rasterdaten, 200×100 oder 200×200 dpi) und wie daraus TIFF/PDF wird (`tiffcp`/`tiff2pdf` sind im Image schon vorhanden).
5. Verhalten bei mehreren registrierten PCs und nach einem Neustart des Geräts.
6. Wie die FRITZ!Box das Fax an den FON-Port zustellt (Klingelverzögerung, Faxweiche). Auf dem Gerät muss Fax-Empfang aktiv sein, nicht „Manuell/Telefon“.

## 5. Wege zum Nachbau und nötige Freigaben

### Weg A: Mitschnitt mit der originalen Windows-Software (zuverlässigster Weg)

- Download nötig, **Freigabe erforderlich**:
  - Datei: `Y17C_C1_ULWL_PP-inst-L1.exe` („Komplettes Softwarepaket“ für MFC-L2710DW, enthält PC-FAX Receive)
  - Quelle: `https://download.brother.com/welcome/dlf106865/Y17C_C1_ULWL_PP-inst-L1.exe` (offizielle Brother-Supportseite)
  - Größe: 520.431.320 Bytes (ca. 496 MB)
  - Zweck: in einer Windows-Test-VM installieren und dort PC-FAX Receive starten; den Netzwerkverkehr zwischen VM und Gerät mitschneiden (tcpdump/Wireshark). Optional die Programmdateien statisch untersuchen.
- Zusätzlich nötig: eine Windows-VM (Proxmox, braucht Freigabe zum Anlegen).
- Damit erfährt man Registrierung, UDP-Hinweis und Abholung im Original. Das Gerät wird dabei so registriert, wie es die Brother-Software normalerweise tut.

### Weg B: Nur mithören, ohne Windows-Software (unsicherer)

- Erst ein SNMP-SET auf `brNetRegisterPcFaxInfo` mit einem geratenen Text in der Art von `TYPE=BR;BUTTON=FAX;USER="HA";FUNC=FAX;HOST=10.10.10.165:54926;…`. **Freigabe erforderlich** (ändert die Registrierliste des Geräts).
- Dann auf UDP 54926 lauschen und den Speicherempfang auf „PC-Fax-Empfang“ stellen. **Freigabe erforderlich**, das ist eine Einstellung am Gerät.
- Ein Testfax senden, z. B. von einem Fax-Dienst oder intern über die FRITZ!Box. **Freigabe erforderlich**, je nach Weg können Kosten entstehen.
- Risiko: Ist das Format falsch, passiert nichts, oder Faxe bleiben im Speicher, bis „PC-Fax-Empfang“ wieder ausgeschaltet wird. Das Gerät druckt laut Handbuch zur Sicherheit einen Beleg aus.

## 6. Plan für einen Prototyp (nach Klärung über Weg A oder B)

1. **Mitschnitt** (Weg A) und Protokoll beschreiben: Registrierung, UDP-Hinweis, TCP-Abholung, Seitenformat.
2. **Empfänger als Python-Skript im Addon** (`/opt/scanservjs-fax/pcfax-rx.py`):
   - Beim Start und dann zyklisch: SNMP-SET auf `brNetRegisterPcFaxInfo` mit `HOST=<HA-IP>:54926`. Das Addon nutzt dafür Host-Netzwerk wie brscan-skey.
   - Auf UDP 54926 lauschen, Faxe per TCP abholen und Seiten als TIFF (G3/G4) speichern.
   - Mit `tiffcp`/`tiff2pdf` ein PDF erzeugen und es atomar nach `copy_scans_to` ablegen (`fax_<Absender>_<Zeit>.pdf`), danach dem Gerät quittieren.
   - Protokoll in `/data/fax-rx.log`. Die Seite „Fax“ zeigt die zuletzt empfangenen Faxe.
3. **Option** `fax_receive_enable` (Standard aus). Das Addon ändert die Empfangsart am Gerät **nicht** selbst; das stellt der Nutzer einmalig am Bedienfeld ein.
4. **Test:** ein Testfax, dann prüfen, dass das PDF in Paperless ankommt, das Gerät es aus dem Speicher löscht und nichts doppelt ankommt.
5. **Rückweg:** Option aus, Speicherempfang am Gerät auf „Aus“. Die Registrierung läuft über DURATION ab, oder man entfernt sie mit `brUnRegisterKeyInfo`-Analogie (falls es das für Fax gibt).

## 7. Nötige Freigaben (Übersicht)

| Aktion | Wo | Art |
|---|---|---|
| Download `Y17C_C1_ULWL_PP-inst-L1.exe` (496 MB) | download.brother.com | Download |
| Windows-Test-VM anlegen und starten | Proxmox | Änderung an Host/VM |
| PC-Fax-Registrierung per SNMP-SET | Gerät 10.10.10.224 | Änderung am Gerät |
| Speicherempfang auf „PC-Fax-Empfang“ | Gerät | Änderung am Gerät |
| Testfax senden oder empfangen | Telefonleitung/FRITZ!Box | Auftrag mit möglichen Kosten |
