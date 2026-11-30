# scanservjs Home Assistant Add-on

`scanservjs` provides a web UI for SANE-compatible scanners on Home Assistant OS. This repository packages scanservjs as a custom Home Assistant add-on for `amd64` systems and optionally supports Brother devices through `brscan4`.

[![Add this repository to your Home Assistant instance](https://my.home-assistant.io/badges/supervisor_add_addon_repository.svg)](https://my.home-assistant.io/redirect/supervisor_add_addon_repository/?repository_url=https%3A%2F%2Fgithub.com%2Fmagicx78%2Fha-scanservjs-addon)
[![Open this add-on in your Home Assistant instance](https://my.home-assistant.io/badges/supervisor_addon.svg)](https://my.home-assistant.io/redirect/supervisor_addon/?addon=9ca70578_scanservjs&repository_url=https%3A%2F%2Fgithub.com%2Fmagicx78%2Fha-scanservjs-addon)
[![HACS Custom](https://img.shields.io/badge/HACS-Custom-orange.svg)](https://hacs.xyz)
[![Build](https://github.com/magicx78/ha-scanservjs-addon/actions/workflows/build.yml/badge.svg)](https://github.com/magicx78/ha-scanservjs-addon/actions/workflows/build.yml)

## Purpose

This add-on targets a stable, maintainable `scanservjs` deployment for Home Assistant OS with:

- ingress-enabled web access
- reproducible Docker builds
- semantically versioned releases
- optional Brother `brscan4` integration behind explicit opt-in controls

## Supported Architecture

- Primary target: `amd64`
- Not currently released: `aarch64`

## Installation

### Quick install

1. Click `Add this repository to your Home Assistant instance`.
2. Confirm the repository URL: `https://github.com/magicx78/ha-scanservjs-addon`
3. Click `Open this add-on in your Home Assistant instance`.
4. Install `scanservjs Scan Server`.
5. Configure the add-on and start it.

### Manual install

1. In Home Assistant, open `Settings` -> `Add-ons` -> `Add-on Store`.
2. Open the repository menu and choose `Repositories`.
3. Add `https://github.com/magicx78/ha-scanservjs-addon`.
4. Refresh the add-on store if needed.
5. Open `scanservjs Scan Server`.
6. Click `Install`, then configure and start the add-on.

Repository URLs:

- Release repository: [https://github.com/magicx78/ha-scanservjs-addon](https://github.com/magicx78/ha-scanservjs-addon)
- Upstream base repository: [https://github.com/hoenas/ha-scanservjs-addon](https://github.com/hoenas/ha-scanservjs-addon)

### Recommended first start

Generic SANE mode is the recommended default:

- install the add-on
- leave `brother_enable: false` unless you explicitly need Brother proprietary tooling
- start the add-on
- verify detection through `/api/v1/context`

## Configuration

### Generic SANE mode

```yaml
saned_net_hosts: "192.168.1.10;192.168.1.11"
airscan_devices: ""
scanimage_list_ignore: false
devices: ""
ocr_lang: "deu+eng"
copy_scans_to_mode: custom
copy_scans_to: "/share/paperless/consume"
generic_scanner_ip: "192.168.1.50"
brother_enable: false
```

### Brother-enabled mode

```yaml
saned_net_hosts: ""
airscan_devices: ""
scanimage_list_ignore: false
devices: ""
ocr_lang: "deu+eng"
copy_scans_to_mode: custom
copy_scans_to: "/share/paperless/consume"
generic_scanner_ip: ""
brother_enable: true
brother_accept_eula: true
brother_driver_source: auto
brother_driver_url: ""
brother_driver_sha256: ""
brother_driver_local_path: "/share/brscan4.amd64.deb"
brother_register_scanner: true
brother_scanner_name: "MFC_L2700DW"
brother_scanner_model: "MFC-L2700DW"
brother_scanner_ip: "192.168.1.50"
brother_scanner_nodename: ""
brother_overwrite_existing: false
brother_button_output_dir: ""
brother_button_default_resolution: 300
brother_image_output_format: "jpg"
brother_ocr_output_format: "pdf"
brother_copy_file_to_target: true
brother_copy_email_to_target: true
brother_copy_image_to_target: false
brother_copy_ocr_to_target: false
```

### Option reference

- `saned_net_hosts`: semicolon-separated hosts appended idempotently to `/etc/sane.d/net.conf`
- `airscan_devices`: semicolon-separated device lines inserted into `/etc/sane.d/airscan.conf`
- `scanimage_list_ignore`: optional scanservjs environment toggle
- `devices`: optional device filter forwarded to scanservjs
- `ocr_lang`: Tesseract OCR language selection such as `deu+eng`
- `copy_scans_to_mode`: `auto`, `paperless`, or `custom`
- `copy_scans_to`: custom target directory for completed scans, also used as fallback in `auto` mode
- `generic_scanner_ip`: optional generic AirScan fallback IP, used to generate eSCL/WSD entries when `airscan_devices` is empty
- `device_cache` (default `true`): keep the scanservjs device list (`devices.json`) under `/data/scanservjs`, so no new `scanimage -L` search runs after an addon restart. It is discarded automatically when scanner-related settings change; the refresh button in the web UI still forces a new search
- `output_dir` (default `/share/scanservjs/output`): persistent folder for finished scans (web UI file list and Brother button scans). Empty = container default, which is lost on every restart
- `single_sheet_pipelines` (default `true`): adds the formats `PDF Einzelblaetter (JPG | je Seite ein Dokument)` and `PDF Einzelblaetter (verlustfrei | je Seite ein Dokument)` to the web UI. Each scanned page becomes its own Paperless document (see "Single-sheet stacks" below)
- `brother_fast_discovery` (default `true`): in Brother mode, load only the `brother4` SANE backend, skip the AirScan eSCL/WSD fallback and pass a fixed device ID to scanservjs (no `scanimage -L`, no mDNS/WSD search). Applies only if `airscan_devices`, `saned_net_hosts` and `generic_scanner_ip` are empty and `devices` contains only Brother IDs
- `brother_enable`: enables Brother setup logic
- `brother_accept_eula`: required before proprietary Brother download or install
- `brother_driver_source`: `auto`, `url`, or `local`
- `brother_driver_url`: direct `.deb` URL for `url` mode
- `brother_driver_sha256`: optional integrity check for downloaded package
- `brother_driver_local_path`: local `.deb` path for `local` mode
- `brother_register_scanner`: runs `brsaneconfig4` during startup
- `brother_scanner_name`: registration name used by `brsaneconfig4`
- `brother_scanner_model`: Brother model string
- `brother_scanner_ip`: scanner IP for network registration
- `brother_scanner_nodename`: optional nodename instead of IP
- `brother_overwrite_existing`: removes existing Brother registration before adding a new one
- `brother_button_output_dir`: optional Brother button output directory; empty uses scanservjs `data/output` (shown in Files tab)
- `brother_button_default_resolution`: default Brother frontpanel DPI fallback, recommended `300` for OCR
- `brother_image_output_format`: output format for Brother `Scan to Image` (`native`, `jpg`, `pdf`, `tiff`)
- `brother_ocr_output_format`: output format for Brother `Scan to OCR` (`native`, `jpg`, `pdf`, `tiff`)
- `brother_copy_file_to_target`: copy `Scan to File` result to `copy_scans_to`
- `brother_copy_email_to_target`: copy `Scan to Email` result to `copy_scans_to`
- `brother_copy_image_to_target`: copy `Scan to Image` result to `copy_scans_to`
- `brother_copy_ocr_to_target`: copy `Scan to OCR` result to `copy_scans_to`

### Paperless format recommendation

For `paperless-ngx`, this setup works well in practice:

- standard documents: `PDF (JPG | @:pipeline.medium-quality)` with `300 dpi`
- mostly text: grayscale at `300 dpi` (or black/white for very small files)
- photos or color-heavy pages: color scans only when needed

Recommended Brother frontpanel settings for OCR-heavy workflows:

- `brother_button_default_resolution: 300` (usually the best quality/size tradeoff; use `600` only for very small print)
- `brother_image_output_format: "jpg"`
- `brother_ocr_output_format: "pdf"`
- `brother_copy_file_to_target: true` (File button goes to Paperless target)
- `brother_copy_image_to_target: false` and `brother_copy_ocr_to_target: false` (Image/OCR remain in add-on `/data/output`)

Brother frontpanel scans in this add-on currently use `skey-scanimage` and produce `TIFF` files. `paperless-ngx` can ingest them reliably, but they are usually larger than medium-quality PDF/JPG pipelines.
When `copy_scans_to` points to `/share/paperless...`, Brother button `TIFF` files are automatically converted to `JPG` before copying to improve Paperless ingest compatibility.

Only file types Paperless accepts (PDF, TIF, JPG, PNG, GIF, WebP, TXT) are copied to `copy_scans_to`. Multi-page scans never arrive as ZIP: when a scanservjs pipeline returns several files (JPG/PNG/TIF pipelines in batch mode), the pages are merged into one multi-page PDF (fallback: one multi-page TIF) before copying. The ZIP itself stays only in the scanservjs output folder. Brother ADF batch scans are merged the same way; if merging fails, all pages are kept in `<name>_pages/` and nothing is copied.

### Single-sheet stacks (one document per page)

To scan a stack of unrelated single pages through the ADF in one go:

1. Put the stack into the document feeder.
2. In the web UI choose source `Automatic Document Feeder` and batch mode `Auto (Collate standard)` or plain `Auto`.
3. As format choose `PDF Einzelblaetter (JPG | je Seite ein Dokument)` (or the lossless variant).
4. Scan. Every page arrives as its own PDF in `copy_scans_to`: `scan_<time>_p01.pdf`, `scan_<time>_p02.pdf`, ... Paperless creates one document per file.

The scanservjs file list keeps one ZIP with all pages; only the single PDFs are copied to Paperless. All other formats keep merging pages into one document. Blank back sides are not removed automatically, so use simplex scanning for one-sided pages.

### Sending faxes (Brother MFC, optional)

With `fax_enable: true` (default off) the add-on installs CUPS (unix socket only, no network port) and Brother's official PC-FAX driver `brmfcfaxdrv` (cached in `/data/brother-cache`). It creates the CUPS queue `BRFAX` pointing at `lpd://<brother_scanner_ip>/BINARY_P1` (override with `fax_device_uri`). The MFC needs a working phone line.

1. In the web UI click the round **Fax** button (bottom right), or open `<ingress>/fax/`.
2. Choose a file from the scanservjs file list or upload a PDF/TIF/JPG/PNG (max. 25 MB, 50 pages).
3. Enter the fax number. Allowed: digits, a leading `+` (becomes `00`) and separators. Emergency and service numbers (110, 112, 115, ...) are blocked.
4. Confirm the dialog "Fax an ... mit N Seiten senden?". Each click sends exactly once; a second request with the same confirmation is refused.

The page shows the queue status, recent CUPS jobs and the add-on fax log (`/data/fax/fax-log.jsonl`). A copy of every sent PDF goes to `copy_scans_to` as `fax_gesendet_<time>_<number>.pdf`, so Paperless archives it.

### Fax as a network printer "HA-Fax" (optional)

With `fax_enable: true` and `fax_printer_enable: true` (default off) the add-on offers a printer **HA-Fax** in the LAN (IPP Everywhere / AirPrint, no driver needed on Windows 10/11, macOS, iPhone/iPad, Android). It is announced via mDNS/DNS-SD on port `fax_printer_port` (default 631; the add-on refuses to start the printer if the port is taken).

- The printer never sends by itself. Each print job is handed to the fax module as PDF.
- **Number in the document name:** if the job/document name contains `Fax <number>` (also `Telefax`, `Fax-Nr.`, `Faxnummer:`, `Fax an`; the number starts with `0` or `+`, at least 6 digits, separators space - / ( ) allowed), exactly one fax is sent to it, e.g. `Fax 0521 9323713 Rechnung`. Without the word "Fax" nothing is sent automatically. Dots are not separators, so dates are never taken as numbers.
- **No, several or an invalid number:** the job waits under **Wartende Faxe** on the Fax page (preview, number field, confirm, send or discard) and Home Assistant shows a notification. Waiting jobs are deleted after `fax_printer_wait_hours` (default 24).
- A copy of every sent fax goes to `copy_scans_to` as before.
- Access: only from local networks; the internal queue `BRFAX`, administration and cancelling jobs are only possible inside the add-on.

### Receiving faxes (Brother MFC, optional)

With `fax_receive_enable: true` (default off) the add-on acts as a Brother "PC-Fax Receive" client on the network (own implementation of the protocol, see `docs/fax-empfang-protokoll.md`; no Brother software is used for receiving). It needs `brother_scanner_ip` and works independently of `fax_enable`.

- It registers itself on the device every 10 s via SNMP as `fax_receive_name` (default `HA-Fax`, 1-15 characters) and deregisters on stop.
- When a fax is waiting, the device notifies the add-on (UDP 54926) and the add-on fetches the pages over TCP 54923.
- The pages are converted to one PDF and placed atomically in `copy_scans_to` as `fax_empfangen_<time>_<sender>.pdf`. The last 30 are also kept in `/data/fax/received` and listed on the **Fax** page.
- Broken transfers never land in `copy_scans_to`; their raw data goes to `/data/fax/failed` and the error to the fax log.

The add-on does **not** change the receive mode on the device. Set it once on the MFC: in the fax receive settings choose *PC-Fax Receive* (on many models under *Memory Receive*), then choose `fax_receive_name` as the PC (it appears there while the add-on runs). Leave *Backup Print* on if the device should still print a copy. `fax_receive_host_ip` is only needed if the automatically detected IP of the HA host is wrong.

### Design "IoT OWL" (optional, default on)

`ui_theme` (default `owl`) switches the look of the web UI and the **Fax** page to the IoT OWL brand design (dark background, acid/teal/pink accents, fonts Syncopate, Barlow and JetBrains Mono, slanted buttons). `standard` restores the original look.

- Based on the shared brand template `owl-brand` 1.0.0 (commit `4680adf`), copied unchanged to `scanservjs/ui/owl-brand/` (see `VERSION` and `SHA256SUMS` there). Add-on specific overrides only live in `scanservjs/ui/addon/` (Vuetify variables for the scanservjs UI, built-in styles of the Fax page).
- Only CSS plus the small optional `owl-motion.js` of the template: the add-on adds `<link>`/`<script>` tags to the scanservjs page and the Fax page at startup. No scanservjs logic or bundled JavaScript is changed. `owl-base.css` is loaded on the Fax page only, because its element rules would interfere with the Vuetify layout.
- Animations use only `transform`/`opacity` (background blobs, fade-in, blinking status dots). They stop with the system setting *reduce motion* (`prefers-reduced-motion`) and with the switch **Animationen aus** on the Fax page (stored in the browser, also applies to the scanservjs page).
- Background effects never catch clicks (`pointer-events: none`, behind the content).
- Fonts are served locally (no external requests); the browser only loads the subsets it needs. Licenses: Barlow and JetBrains Mono under SIL OFL 1.1, Syncopate under Apache 2.0 (`scanservjs/ui/owl-brand/fonts/`).
- In both themes, scanservjs messages (bottom right) are shown above the floating **Fax** button so the button stays visible and clickable.

### Presets (quick start)

Preset A: Paperless for File/Email, Image/OCR in scanservjs Files (recommended)

```yaml
copy_scans_to_mode: auto
copy_scans_to: "/share/paperless/consume"
brother_button_output_dir: ""            # empty = scanservjs data/output (Files tab)
brother_button_default_resolution: 300
brother_image_output_format: "jpg"
brother_ocr_output_format: "pdf"
brother_copy_file_to_target: true
brother_copy_email_to_target: true
brother_copy_image_to_target: false
brother_copy_ocr_to_target: false
```

Preset B: everything to target directory

```yaml
copy_scans_to_mode: custom
copy_scans_to: "/share/scans-all"
brother_button_output_dir: ""
brother_button_default_resolution: 300
brother_image_output_format: "jpg"
brother_ocr_output_format: "pdf"
brother_copy_file_to_target: true
brother_copy_email_to_target: true
brother_copy_image_to_target: true
brother_copy_ocr_to_target: true
```

## USB vs Network

USB devices:

- require the scanner to be attached before add-on start
- depend on Home Assistant device passthrough and permissions

Network devices:

- are preferred for Home Assistant OS deployments
- can be configured through `saned_net_hosts`, `airscan_devices`, or Brother registration
- work best with static DHCP reservations or stable hostnames

## Other Vendors (HP, Epson, Canon, Xerox)

For non-Brother devices, keep the add-on in generic SANE mode:

- set `brother_enable: false`
- prefer `airscan_devices` if you already know the exact eSCL/WSD endpoints
- if autodiscovery is flaky, set `generic_scanner_ip` to create fallback entries automatically
- validate in `scanservjs` with `/api/v1/context` and then run a Web/API scan

Example (generic network MFP):

```yaml
brother_enable: false
saned_net_hosts: ""
airscan_devices: ""
generic_scanner_ip: "192.168.1.60"
```

## Brother Notes

Brother support is optional and disabled by default.

Variant A: stable generic add-on

- leave `brother_enable: false`
- keep `ENABLE_BROTHER_SUPPORT=false`
- rely on generic SANE backends only

Variant B: optional Brother mode

- set `brother_enable: true`
- set `brother_accept_eula: true`
- choose `auto`, `url`, or `local` package source
- verify registration with `brsaneconfig4 -q`

Brother Web/API scanning is validated for `MFC-L2710DW` via `brother4:net1;dev0`. `brscan-skey` remains optional and is not required for generic scanning through the add-on UI or API.

The container-level fallback remains available through `ENABLE_BROTHER_SUPPORT=false`, which forces generic SANE mode even if Brother options are set.

## Troubleshooting

Scanner not detected:

- inspect add-on logs
- run `scanimage -L` inside the container
- confirm `saned_net_hosts` and `airscan_devices`
- if using a non-Brother network scanner, set `generic_scanner_ip` as fallback

Ingress or Web UI unavailable:

- verify the add-on reached the `started` state
- confirm ingress is enabled
- test direct port `8080` if ingress debugging is needed

Brother registration issues:

- confirm EULA acceptance
- validate the package source or local `.deb` path
- run `brsaneconfig4 -q`
- fall back to generic mode if Brother tooling fails

Known limits:

- `amd64` is the only release target at the moment
- Brother `auto` download still depends on Brother-hosted metadata and package availability
- `brscan-skey` may remain unavailable in some environments without blocking generic SANE scanning

## Legal and Community Sharing

This repository is an unofficial community project.

- sharing setup guides, examples, and sanitized logs is fine
- do not mirror or re-upload proprietary Brother driver packages
- use an explicit disclaimer in forum posts:
  - `Unofficial community add-on. Not affiliated with Home Assistant or Brother.`

Reference files in this repository:

- `LICENSE`
- `LEGAL_FORUM_SHARING.md`
- `FORUM_POST_TEMPLATE_DE.md`
- `FORUM_POST_TEMPLATE_HA_COMMUNITY_DE.md`

## CI and Validation

Automated CI currently covers:

- `yamllint`
- `bash -n scanservjs/run.sh`
- `shellcheck`
- `node --check scanservjs/config.local.js`
- `docker build --build-arg BUILD_FROM=sbs20/scanservjs:v3.0.3 ./scanservjs`
- Trivy SARIF upload for vulnerability review

## Upgrade Notes

- `config.yml` was replaced by `config.yaml`
- `build.json` was replaced by `build.yaml`
- Brother support stays opt-in and disabled by default
- users upgrading from older snapshots should re-check add-on options after installation
