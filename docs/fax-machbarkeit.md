# Machbarkeit: Fax senden und empfangen über den Brother-MFC im Addon scanservjs

Stand 2026-11-30. Reine Untersuchung: kein Code geändert, am Gerät nichts geändert, kein Fax- oder Druckauftrag ausgelöst.

## Kurzfassung

| | Bewertung | Aufwand |
|---|---|---|
| **Fax senden** | **geht mit Einschränkung**: offizieller Linux-PC-FAX-Treiber von Brother (`brmfcfaxdrv`, CUPS, nur i386) | mittel (2–3 Tage inkl. Test) |
| **Fax empfangen** | **geht nicht direkt**: Das Modell kann Faxe nicht an E-Mail, Netzwerkordner oder FTP weiterleiten. PC-Fax-Empfang gibt es nur für Windows, ein offenes Protokoll ist nicht bekannt. | Workaround möglich, siehe unten |
| **Telefonleitung** | **unbekannt**. Seitenzähler „Fax 0 Page(s)“: Das Gerät hat noch nie ein Fax gedruckt. Die Faxeinstellungen in der Web-Oberfläche brauchen eine Anmeldung, die ich nicht genutzt habe. | Nutzer muss prüfen |

## Wichtiger Befund: Das Gerät ist ein MFC-L2710DW

Die Web-Oberfläche (`http://10.10.10.224/general/information.html`, nur gelesen) meldet:

- Modellname: **Brother MFC-L2710DW series**. Im Addon ist `brother_scanner_model: MFC-L2700DW` eingetragen. Für brscan4 ist das egal, weil beide Modelle denselben Treiber nutzen. Für Fax-Doku und Treiber ist aber der **L2710DW** maßgeblich.
- Seitenzähler: Print 749, Copy 217, **Fax 0**. Gescannt wurden ADF 472 und Flachbett 169 Seiten.
- Fehlerliste: zuletzt „Fehler:Scan“ und „Dokument prüfen“ bei Seite 967, außerdem 5 ADF-Papierstaus insgesamt. Das ist ein möglicher Zusammenhang mit den abgebrochenen ADF-Scans.
- Die Seiten zu Fax und Netzwerk (`/fax/…`, `/net/…`) leiten auf die Anmeldung um (HTTP 302). Ohne Passwort ist nicht erkennbar, ob eine Leitung angeschlossen ist oder welcher Empfangsmodus eingestellt ist.

## 1. Senden

**Quelle:** Brother-FAQ „Configure and use PC-FAX (CUPS) (Linux)“ für den MFC-L2710DW
(https://support.brother.com/g/b/faqend.aspx?c=gb&lang=en&prod=mfcl2710dw_us_eu_as&faqid=faq00100716_000):

- Paket: `brmfcfaxdrv-2.0.0-1.i386.deb` (auch als rpm). Es wird in der Linux-Downloadliste für den L2710DW angeboten, Stand 22.10.2026 (https://support.brother.com/g/b/downloadtop.aspx?c=de&lang=de&prod=mfcl2710dw_us_eu_as).
- Der Treiber legt eine CUPS-Warteschlange `BRFAX` an. Gesendet wird per Befehlszeile:
  `brpcfax -o fax-number=<Nummer> -o PaperType=A4 dokument.pdf`
  Weitere Optionen sind Qualität und Papier.
- Laut der FAQ zu Fedora 40 (faq00100831_000, gilt auch für den L2710DW) sind die Binärdateien **32-bit**. Sie brauchen `libc.so.6 (GLIBC_2.0)` und `libstdc++` in i686.

**Im Container (Debian 12 amd64, Basis sbs20/scanservjs):**

- Nötig ist `dpkg --add-architecture i386` und `libc6:i386 libstdc++6:i386`. Unter Debian 12 ist das möglich, macht das Image aber etwa 15–20 MB größer.
- Nötig ist außerdem ein **CUPS-Dienst** im Container (`cups`, `cups-client`), weil `brpcfax` an die Warteschlange `BRFAX` druckt. Die Warteschlange zeigt per Netzwerk auf das Gerät, typisch `lpd://10.10.10.224/BINARY_P1` oder `socket://10.10.10.224:9100`. Der Faxauftrag geht dabei denselben Weg wie ein Druckauftrag, mit der Faxnummer im Auftrag.
- **Nicht geprüft:** ob `brmfcfaxdrv` ohne die Brother-cupswrapper-Eigenheiten in einem Container ohne systemd sauber installiert. Ich habe das Paket nicht heruntergeladen, weil dafür eine Freigabe nötig ist.

**Bewertung:** geht mit Einschränkung.

**Risiken:**
- 32-Bit-Altlast.
- Zusätzlicher CUPS-Dienst im Addon.
- Ein falsch eingegebener Auftrag kostet Telefongebühren oder erreicht den falschen Empfänger.
- Senden funktioniert nur, wenn eine Leitung angeschlossen ist.

## 2. Empfangen

**Quelle:** Online-Handbuch „Memory Receive Options“, gilt für MFC-L2710DN/L2710DW/L2730DW/L2750DW
(https://support.brother.com/g/s/id/htmldoc/mfc/cv_mfcl2750dw/uke/html/GUID-522BC265-AC95-4E17-9AC9-0F599FDBB888_129.html):

Speicherempfang kann genau eine dieser Optionen sein:
- **Fax Forwarding:** Weiterleitung an eine **andere Faxnummer**, nicht an E-Mail.
- **Fax Storage:** Speicherung im Gerät, abrufbar per Fernabfrage über Telefon/Tonwahl oder durch Ausdruck.
- **PC-Fax Receive:** Laut Brother nur unter **Windows** mit der Brother-Software, nur Schwarzweiß.
- **Off**

Was der L2710DW **nicht** hat (die „Forward to Network/Cloud/E-Mail“-Optionen gibt es nur bei größeren Modellen):
- Weiterleitung an E-Mail oder Internet-Fax.
- Weiterleitung an einen Netzwerkordner (CIFS/FTP/SFTP).

**Abholen unter Linux:**
- Das Netzwerkprotokoll von PC-Fax Receive ist nicht dokumentiert. Eine GitHub-Suche nach einer Linux-Umsetzung brachte keine Treffer.
- Laut Handbuch gibt es keinen Download empfangener Faxe über die Web-Oberfläche.
- Per SNMP lassen sich nur Status und Zähler abfragen, keine Dokumente.

**Bewertung:** geht nicht direkt.

**Mögliche Umwege (jeweils mit Einschränkung):**
1. **Ausdruck plus Einscannen:** Das Gerät druckt eingehende Faxe wie bisher. Der Nutzer legt sie in den ADF und scannt mit „PDF Einzelblaetter“ (1.4.0) nach Paperless. Kein Aufwand, aber manuell.
2. **Weiterleitung an einen Fax-zu-E-Mail-Dienst:** „Fax Forwarding“ an eine Faxnummer eines Anbieters (z. B. die Fax-Funktion der FRITZ!Box oder einen SIP-Faxdienst). Von dort kommt das Fax als PDF per E-Mail, und Paperless holt es per Mail-Abruf. Gebühren hängen vom Tarif ab. Am Gerät ist eine Einstellungsänderung nötig, die der Nutzer selbst freigeben müsste.
3. **Fax direkt ohne den Brother empfangen:** Ist ohnehin eine FRITZ!Box oder ein SIP-Anschluss vorhanden, sind deren Faxempfang mit PDF-Ablage oder E-Mail der zuverlässigste Weg. Der Brother wird dann gar nicht gebraucht.
4. PC-Fax Receive über eine Windows-VM: technisch möglich, aber unverhältnismäßig. Nicht empfohlen.

## 3. Vorschlag zur Umsetzung (falls gewünscht)

**Phase 1, Fax senden aus dem Addon:**
- Neue Option `fax_enable` (Standard aus). Wenn an:
  - i386-Multiarch und CUPS installieren.
  - Das Paket `brmfcfaxdrv` beim Start herunterladen und unter `/data/brother-cache` zwischenspeichern, wie es brscan4 heute schon macht.
  - Die Warteschlange `BRFAX` auf `brother_scanner_ip` anlegen.
- Kleine Web-Seite „Fax“ unter Ingress:
  - Eingabe: Datei hochladen oder eine Datei aus der scanservjs-Liste wählen, dazu die Faxnummer.
  - Vor dem Senden fragt die Seite nach: „Fax an … mit N Seiten senden?“
  - Danach ruft sie `brpcfax` auf.
  - Status und Protokoll kommen aus `lpstat` bzw. dem Fax-Journal des Geräts.
- Kopie jedes gesendeten Fax-PDFs mit Nummer und Zeit nach Paperless, optional mit Tag „Fax gesendet“.
- Schutz: keine Sammel- oder Mehrfachsendung, eine Sendung pro Klick, Nummernformat prüfen.
- **Vorher zu klären:** Hängt der MFC an einer Telefonleitung? Funktioniert ein Testfax vom Bedienfeld?

**Phase 2, Empfang:** Nur über Umweg 2 oder 3. Wenn eine FRITZ!Box vorhanden ist, empfehle ich deren Faxempfang (PDF per E-Mail an den Mail-Abruf von Paperless) statt des Brother.

## Quellen

- Brother-FAQ PC-FAX (CUPS) Linux, MFC-L2710DW: https://support.brother.com/g/b/faqend.aspx?c=gb&lang=en&prod=mfcl2710dw_us_eu_as&faqid=faq00100716_000
- Brother-FAQ brmfcfaxdrv (32-bit-Abhängigkeiten): https://support.brother.com/g/b/faqend.aspx?c=gb&lang=en&prod=mfcl2710dw_us_eu_as&faqid=faq00100831_000
- Linux-Downloads MFC-L2710DW (PC-FAX-Treiber deb/rpm): https://support.brother.com/g/b/downloadtop.aspx?c=de&lang=de&prod=mfcl2710dw_us_eu_as
- Handbuch Memory Receive Options (L2710DW): https://support.brother.com/g/s/id/htmldoc/mfc/cv_mfcl2750dw/uke/html/GUID-522BC265-AC95-4E17-9AC9-0F599FDBB888_129.html und …/use/html/GUID-522BC265-AC95-4E17-9AC9-0F599FDBB888_130.html
- PC-Fax Receive nur Windows: Brother-Handbuch der L2700/L2750-Familie, Abschnitt „PC-FAX Receive (Windows only)“ (über die Brother-Suche gefunden; die Seite für den L2710DW selbst nicht direkt geöffnet)
- Gerät: `http://10.10.10.224/general/information.html` (Modell, Zähler, Fehlerliste; nur gelesen)

## Nicht geprüft

- Ob am Gerät eine Telefonleitung angeschlossen ist und welcher Empfangsmodus eingestellt ist. Dafür ist eine Anmeldung an der Web-Oberfläche nötig.
- Ob `brmfcfaxdrv` im Addon-Container installiert und läuft. Das Paket wurde nicht heruntergeladen.
- SNMP-Abfragen. Sie sind für die Bewertung nicht nötig und wurden nicht ausgeführt.
