#!/usr/bin/env python3
"""Fax-Empfang ueber Brother "PC-Fax Receive" (Netzwerk) fuer das Addon scanservjs.

Eigene Umsetzung nach dem in docs/fax-empfang-protokoll.md beschriebenen Ablauf
(kein Brother-Code):

1. Registrierung: SNMP-SET (v1, Community "internal") auf brNetRegisterPcFaxInfo
   mit "TYPE=BR;BUTTON=PCFAX;USER=...;HOST=<ip>:54926;APPNUM=2;DURATION=360;",
   alle 10 s erneuert, beim Beenden DURATION=0.
2. Start-Sitzung (TCP 54923): Kennung, AT+BRFAXQUERY1<name>, AT+BRFAXSTART1.
3. Liegt ein Fax vor, schickt das Geraet ein UDP-Paket an Port 54926. Dann
   Empfangs-Sitzung (TCP 54923): Brother-Kopf (Zeit, Absender), danach
   Class-2-Empfang (AT+FCR/FBOR/FDIS, ATA, AT+FDR, DC2, Seitendaten bis DLE ETX).
4. Seiten -> fax2tiff -> tiffcp -> tiff2pdf -> atomar nach copy_scans_to.

Nur Standardbibliothek. Laeuft als eigener Prozess neben scanservjs.
"""

import datetime as _dt
import json
import os
import re
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import threading
import time

# --- Einstellungen (Umgebung) -------------------------------------------------

DEVICE_IP = os.environ.get("FAX_RX_DEVICE_IP", "")
USER_NAME = os.environ.get("FAX_RX_NAME", "HA-Fax")
HOST_IP = os.environ.get("FAX_RX_HOST_IP", "")
COPY_TO = os.environ.get("COPY_SCANS_TO", "")
DATA_DIR = os.environ.get("FAX_DATA_DIR", "/data/fax")
COMMUNITY = os.environ.get("FAX_RX_SNMP_COMMUNITY", "internal")
SNMP_PORT = int(os.environ.get("FAX_RX_SNMP_PORT", "161"))
UDP_PORT = int(os.environ.get("FAX_RX_UDP_PORT", "54926"))
TCP_PORT = int(os.environ.get("FAX_RX_TCP_PORT", "54923"))
REGISTER_INTERVAL = float(os.environ.get("FAX_RX_REGISTER_INTERVAL", "10"))
INIT_RETRY = float(os.environ.get("FAX_RX_INIT_RETRY", "600"))
DURATION = int(os.environ.get("FAX_RX_DURATION", "360"))
STEP_TIMEOUT = float(os.environ.get("FAX_RX_STEP_TIMEOUT", "30"))
DATA_TIMEOUT = float(os.environ.get("FAX_RX_DATA_TIMEOUT", "120"))
SESSION_TIMEOUT = float(os.environ.get("FAX_RX_SESSION_TIMEOUT", "1200"))
MAX_PAGES = int(os.environ.get("FAX_RX_MAX_PAGES", "100"))
MAX_PAGE_BYTES = int(os.environ.get("FAX_RX_MAX_PAGE_BYTES", str(8 * 1024 * 1024)))
KEEP_RECEIVED = int(os.environ.get("FAX_RX_KEEP", "30"))

OID_REGISTER = "1.3.6.1.4.1.2435.2.3.9.2.101.2.12.3.0"
LOG_FILE = os.path.join(DATA_DIR, "fax-log.jsonl")
STATUS_FILE = os.path.join(DATA_DIR, "rx-status.json")
RECEIVED_DIR = os.path.join(DATA_DIR, "received")
FAILED_DIR = os.path.join(DATA_DIR, "failed")

DLE, ETX, DC2, SUB = 0x10, 0x03, 0x12, 0x1A


class FaxError(Exception):
    pass


class Skip(Exception):
    """Geraet meldet: nichts zu tun (ERROR2/Jump). Kein Fehler."""


# --- Protokoll / Status -------------------------------------------------------

_log_lock = threading.Lock()
_status = {"registered": False, "lastRegister": None, "registerError": "", "init": "", "initTime": None,
           "lastReceive": None, "receiving": False, "device": DEVICE_IP, "name": USER_NAME}


def now_iso():
    return _dt.datetime.now().astimezone().isoformat(timespec="seconds")


def log(event, **fields):
    entry = {"time": now_iso(), "event": event, **fields}
    line = json.dumps(entry, ensure_ascii=False)
    with _log_lock:
        try:
            os.makedirs(DATA_DIR, exist_ok=True)
            with open(LOG_FILE, "a", encoding="utf-8") as fh:
                fh.write(line + "\n")
        except OSError:
            pass
    msg = fields.get("message", "")
    print(f"[fax-rx] {event}: {msg}".rstrip(": "), flush=True)


def set_status(**fields):
    _status.update(fields)
    try:
        os.makedirs(DATA_DIR, exist_ok=True)
        tmp = STATUS_FILE + ".part"
        with open(tmp, "w", encoding="utf-8") as fh:
            json.dump(_status, fh, ensure_ascii=False)
        os.replace(tmp, STATUS_FILE)
    except OSError:
        pass


# --- SNMP v1 (nur das Noetigste: SET mit OctetString, GET) --------------------

def _ber_len(n):
    if n < 0x80:
        return bytes([n])
    out = n.to_bytes((n.bit_length() + 7) // 8, "big")
    return bytes([0x80 | len(out)]) + out


def _tlv(tag, payload):
    return bytes([tag]) + _ber_len(len(payload)) + payload


def _ber_int(value):
    length = max(1, (value.bit_length() + 8) // 8)
    return _tlv(0x02, value.to_bytes(length, "big", signed=True))


def _ber_oid(oid):
    parts = [int(p) for p in oid.split(".")]
    body = bytes([parts[0] * 40 + parts[1]])
    for p in parts[2:]:
        chunk = [p & 0x7F]
        p >>= 7
        while p:
            chunk.insert(0, 0x80 | (p & 0x7F))
            p >>= 7
        body += bytes(chunk)
    return _tlv(0x06, body)


def _ber_read(buf, pos):
    tag = buf[pos]
    length = buf[pos + 1]
    pos += 2
    if length & 0x80:
        n = length & 0x7F
        length = int.from_bytes(buf[pos:pos + n], "big")
        pos += n
    return tag, buf[pos:pos + length], pos + length


def snmp_request(ip, community, oid, value=None, timeout=3.0, port=None):
    """value=None -> GET, sonst SET (OctetString). Liefert (error_status, value_bytes)."""
    req_id = int(time.time() * 1000) & 0x7FFFFFFF
    val = _tlv(0x05, b"") if value is None else _tlv(0x04, value)
    varbind = _tlv(0x30, _tlv(0x30, _ber_oid(oid) + val))
    pdu_tag = 0xA0 if value is None else 0xA3
    pdu = _tlv(pdu_tag, _ber_int(req_id) + _ber_int(0) + _ber_int(0) + varbind)
    msg = _tlv(0x30, _ber_int(0) + _tlv(0x04, community.encode()) + pdu)
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        s.settimeout(timeout)
        s.sendto(msg, (ip, port or SNMP_PORT))
        deadline = time.time() + timeout
        while True:
            s.settimeout(max(0.1, deadline - time.time()))
            data, _ = s.recvfrom(4096)
            _, seq, _ = _ber_read(data, 0)
            p = 0
            _, _ver, p = _ber_read(seq, p)
            _, _comm, p = _ber_read(seq, p)
            tag, resp, _ = _ber_read(seq, p)
            if tag != 0xA2:
                continue
            q = 0
            _, rid, q = _ber_read(resp, q)
            if int.from_bytes(rid, "big", signed=True) != req_id:
                continue
            _, err, q = _ber_read(resp, q)
            _, _idx, q = _ber_read(resp, q)
            _, vbl, _ = _ber_read(resp, q)
            _, vb, _ = _ber_read(vbl, 0)
            _, _oid, r = _ber_read(vb, 0)
            _, v, _ = _ber_read(vb, r)
            return int.from_bytes(err, "big"), v


def register_text(duration):
    return f'TYPE=BR;BUTTON=PCFAX;USER="{USER_NAME}";HOST={HOST_IP}:{UDP_PORT};APPNUM=2;DURATION={duration};'


def snmp_register(duration):
    err, _ = snmp_request(DEVICE_IP, COMMUNITY, OID_REGISTER, register_text(duration).encode("ascii"))
    if err:
        raise FaxError(f"SNMP-SET abgelehnt (error-status {err})")


# --- TCP-Sitzung mit dem Geraet ----------------------------------------------

class Conn:
    def __init__(self, ip, port, deadline):
        self.deadline = deadline
        self.sock = socket.create_connection((ip, port), timeout=STEP_TIMEOUT)
        self.buf = b""
        self.lines = []

    def close(self):
        try:
            self.sock.shutdown(socket.SHUT_RDWR)
        except OSError:
            pass
        self.sock.close()

    def send(self, data):
        if isinstance(data, str):
            data = data.encode("ascii")
        self.sock.sendall(data)

    def _recv(self, timeout):
        limit = min(timeout, self.deadline - time.time())
        if limit <= 0:
            raise FaxError("Sitzung dauert zu lange (Gesamt-Timeout)")
        self.sock.settimeout(limit)
        try:
            chunk = self.sock.recv(65536)
        except socket.timeout as exc:
            raise FaxError("keine Antwort vom Geraet (Timeout)") from exc
        if not chunk:
            raise FaxError("Verbindung vom Geraet geschlossen")
        return chunk

    def readline(self, timeout=STEP_TIMEOUT):
        """Naechste nicht leere Zeile (ohne CRLF) als bytes."""
        end = time.time() + timeout
        while True:
            while b"\r\n" in self.buf:
                line, self.buf = self.buf.split(b"\r\n", 1)
                if line:
                    return line
            if len(self.buf) > 65536:
                raise FaxError("Antwortzeile zu lang")
            self.buf += self._recv(max(0.1, end - time.time()))

    def expect(self, matcher, timeout=STEP_TIMEOUT, what=""):
        """Liest Zeilen, bis matcher(text) einen Wert liefert. ERRORx -> Fehler."""
        end = time.time() + timeout
        while True:
            remaining = end - time.time()
            if remaining <= 0:
                raise FaxError(f"Timeout beim Warten auf {what}")
            raw = self.readline(remaining)
            text = raw.decode("utf-8", errors="replace")
            result = matcher(text)
            if result is not None:
                return result
            if text == "ERROR2":
                raise Skip(f"{what}: Geraet meldet ERROR2")
            if re.fullmatch(r"ERROR\d?", text):
                raise FaxError(f"{what}: Geraet meldet {text}")
            if text.startswith("ERROR") and what.startswith("AT+BRFAXSTART"):
                raise FaxError(f"{what}: Geraet meldet ERROR (Code {ord(text[5]) if len(text) > 5 else '?'})")

    def command(self, cmd, matcher, timeout=STEP_TIMEOUT):
        self.send(cmd if isinstance(cmd, bytes) else cmd + "\r")
        label = cmd.decode("latin-1") if isinstance(cmd, bytes) else cmd
        return self.expect(matcher, timeout, label.strip())

    def read_page(self):
        """Seitendaten nach DC2 bis DLE ETX, DLE-Maskierung entfernt."""
        out = bytearray()
        dle = False
        end = time.time() + DATA_TIMEOUT
        while True:
            if not self.buf:
                self.buf = self._recv(max(0.1, end - time.time()))
                end = time.time() + DATA_TIMEOUT
            data, self.buf = self.buf, b""
            for i, b in enumerate(data):
                if dle:
                    dle = False
                    if b == ETX:
                        self.buf = data[i + 1:]
                        return bytes(out)
                    if b == DLE:
                        out.append(DLE)
                    elif b == SUB:
                        out += bytes([DLE, DLE])
                    # andere DLE-Folgen werden verworfen
                elif b == DLE:
                    dle = True
                else:
                    out.append(b)
            if len(out) > MAX_PAGE_BYTES:
                raise FaxError("Seite zu gross")


def m_exact(*values):
    return lambda t: t if t in values else None


def m_prefix(prefix):
    return lambda t: t[len(prefix):] if t.startswith(prefix) else None


def m_ok_or_nodata(t):
    if t.startswith("NODATA"):
        return ""
    if t.startswith("OK"):
        return t[2:]
    return None


def name_bytes():
    return USER_NAME.encode("utf-8")


def station_header(conn):
    conn.command("AT+BRSTATIONIDNAMECHARCODE", m_exact("OK1", "OK2", "OK3", "NODATA"))
    name = conn.command("AT+BRSTATIONIDNAMEDATA", m_ok_or_nodata)
    number = conn.command("AT+BRSTATIONIDFAXNUMBER", m_ok_or_nodata)
    return name, number


def init_session():
    """Meldet diesen Empfaenger beim Geraet an (Start-Sitzung)."""
    conn = Conn(DEVICE_IP, TCP_PORT, time.time() + 120)
    try:
        conn.expect(m_exact("+OK 200"), what="+OK 200")
        conn.command("AT+BRFAXCHARCODE", m_exact("MBS", "UTF8"))
        conn.command("AT+BR2015APLISUPPORT", m_exact("OK1"))
        station_header(conn)
        answer = conn.command(b"AT+BRFAXQUERY1" + name_bytes() + b"\r", m_exact("OK1", "OK2"))
        if answer == "OK1":
            return "Geraet sendet nicht an diesen Empfaenger. Am Geraet Speicherempfang 'PC-Fax-Empfang' einstellen und " \
                   f"'{USER_NAME}' als PC waehlen."
        length = len(name_bytes())
        conn.command(b"AT+BRFAXSTART1" + bytes([125 if length == 13 else length]) + name_bytes() + b"\r",
                     m_exact("OK"))
        return "ok"
    finally:
        conn.close()


def parse_fdcs(text):
    """+FDCS:vr,br,wd,ln,df,ec,bf,st -> dict."""
    vals = text.split(":", 1)[1].split(",")
    nums = [int(v) if v.strip().isdigit() else 0 for v in vals] + [0] * 8
    width = {0: 1728, 1: 2048, 2: 2432}.get(nums[2], 1728)
    return {"fine": nums[0] >= 1, "width": width, "twoD": nums[4] == 1}


def receive_session():
    """Holt ein anstehendes Fax ab. Liefert dict mit Seiten oder None (nichts da)."""
    conn = Conn(DEVICE_IP, TCP_PORT, time.time() + SESSION_TIMEOUT)
    pages = []
    try:
        conn.expect(m_exact("+OK 200"), what="+OK 200")
        when = conn.command("AT+BRFAXRECEIVEDATEANDTIME", m_prefix("OK"))
        conn.command("AT+BRTIMEZONE", lambda t: t if t.startswith("OKUTC") or t == "NODATA" else None)
        station, number = station_header(conn)
        conn.command("AT+BRFAXFROMNAMECHARCODE", lambda t: t[:3] if t[:3] in ("OK1", "OK2", "OK3") else None)
        sender = conn.command("AT+BRFAXFROMDATA", m_ok_or_nodata)
        conn.command("AT+FCR=1", m_exact("OK"))
        conn.command("AT+FBOR=1", m_exact("OK"))
        conn.command("AT+FDIS=1,5,0,2,0,0,0,2", m_exact("OK"))

        fdcs = {"fine": True, "width": 1728, "twoD": False}
        tsi = {"id": ""}

        def ata_match(t):
            if t.startswith("+FDCS:"):
                fdcs.update(parse_fdcs(t))
            if t.startswith("+FTSI:"):
                tsi["id"] = t[6:].strip().strip('"').strip()
            return t if t == "OK" else None

        conn.command("ATA", ata_match, timeout=90)
        while True:
            state = {"hng": None}

            def fdr_match(t):
                if t.startswith("+FDCS:"):
                    fdcs.update(parse_fdcs(t))
                if t.startswith("+FHNG:"):
                    state["hng"] = int(re.sub(r"\D", "", t) or "0")
                if t == "CONNECT":
                    return "CONNECT"
                if t == "OK" and state["hng"] is not None:
                    return "END"
                return None

            result = conn.command("AT+FDR", fdr_match, timeout=90)
            if result == "END":
                if state["hng"] != 0:
                    raise FaxError(f"Uebertragung abgebrochen (+FHNG:{state['hng']})")
                break
            if len(pages) >= MAX_PAGES:
                raise FaxError("zu viele Seiten")
            conn.send(bytes([DC2]))
            data = conn.read_page()
            pages.append({"data": data, **fdcs})
            conn.expect(m_exact("OK"), what="OK nach Seite")
        return {"time": when, "sender": sender.strip(), "tsi": tsi["id"], "station": station, "number": number,
                "pages": pages}
    except (OSError, FaxError, ValueError) as exc:
        exc.pages = pages  # schon uebertragene Seiten nicht verwerfen
        raise
    finally:
        conn.close()


# --- Umwandlung in PDF --------------------------------------------------------

def _run(args, timeout=120):
    return subprocess.run(args, capture_output=True, text=True, timeout=timeout, check=False)


def page_to_tiff(page, workdir, index):
    raw = os.path.join(workdir, f"p{index:03d}.raw")
    with open(raw, "wb") as fh:
        fh.write(page["data"])
    best = None
    # Bitreihenfolge haengt von AT+FBOR ab; beide pruefen, die mit weniger Fehlzeilen nehmen.
    for order in ("-M", "-L"):
        out = os.path.join(workdir, f"p{index:03d}{order}.tif")
        args = ["fax2tiff", "-v", order, "-2" if page["twoD"] else "-1", "-X", str(page["width"]),
                "-R", "196" if page["fine"] else "98", "-o", out, raw]
        res = _run(args)
        if res.returncode != 0 or not os.path.exists(out):
            continue
        text = res.stdout + res.stderr
        found = re.search(r"(\d+) rows in input", text)
        rows = int(found[1]) if found else 0
        found = re.search(r"(\d+) total bad rows", text)
        bad = (int(found[1]) if found else 0) + len(re.findall(r"Bad code word|Premature EOL", text))
        score = bad * 4 - rows
        if best is None or score < best[0]:
            best = (score, out, rows, bad)
    # echte Seiten haben >1000 Zeilen; sehr wenige Zeilen oder viele Fehler = keine T.4-Daten
    if best is None or best[2] < 20 or best[3] * 2 > best[2]:
        raise FaxError(f"Seite {index + 1} nicht lesbar")
    return best[1]


def build_pdf(fax, workdir):
    tiffs = [page_to_tiff(p, workdir, i) for i, p in enumerate(fax["pages"])]
    combined = os.path.join(workdir, "fax.tif")
    res = _run(["tiffcp", *tiffs, combined])
    if res.returncode != 0:
        raise FaxError(f"tiffcp: {res.stderr.strip()}")
    pdf = os.path.join(workdir, "fax.pdf")
    res = _run(["tiff2pdf", "-o", pdf, combined])
    if res.returncode != 0 or not os.path.getsize(pdf):
        raise FaxError(f"tiff2pdf: {res.stderr.strip()}")
    return pdf


def safe_name(text):
    text = re.sub(r"[^0-9A-Za-z+_-]+", "_", text or "").strip("_")
    return text[:40] or "unbekannt"


def file_stamp(device_time):
    if device_time and re.fullmatch(r"\d{12}", device_time):
        d = device_time
        return f"{d[0:4]}-{d[4:6]}-{d[6:8]}_{d[8:10]}{d[10:12]}00"
    return _dt.datetime.now().strftime("%Y-%m-%d_%H%M%S")


def copy_atomic(source, directory, name):
    os.makedirs(directory, exist_ok=True)
    target = os.path.join(directory, name)
    base, ext = os.path.splitext(name)
    n = 1
    while os.path.exists(target):
        n += 1
        target = os.path.join(directory, f"{base}_{n}{ext}")
    temp = os.path.join(directory, f".{os.path.basename(target)}.part")
    try:
        shutil.copyfile(source, temp)
        os.replace(temp, target)
    except OSError:
        try:
            os.remove(temp)
        except OSError:
            pass
        raise
    return target


def prune(directory, keep):
    try:
        files = sorted((os.path.join(directory, f) for f in os.listdir(directory)), key=os.path.getmtime)
    except OSError:
        return
    for old in files[:-keep] if keep > 0 else files:
        try:
            os.remove(old)
        except OSError:
            pass


def store_fax(fax):
    sender = fax["sender"] or fax["tsi"]
    name = f"fax_empfangen_{file_stamp(fax['time'])}_{safe_name(sender)}.pdf"
    with tempfile.TemporaryDirectory(prefix="fax-rx-") as work:
        pdf = build_pdf(fax, work)
        kept = copy_atomic(pdf, RECEIVED_DIR, name)
        prune(RECEIVED_DIR, KEEP_RECEIVED)
        copied = ""
        if COPY_TO:
            try:
                copied = copy_atomic(pdf, COPY_TO, os.path.basename(kept))
            except OSError as exc:
                log("rx-copy-error", message=str(exc), file=kept)
        return kept, copied


def save_failed(fax_pages, reason):
    try:
        os.makedirs(FAILED_DIR, exist_ok=True)
        stamp = _dt.datetime.now().strftime("%Y%m%d-%H%M%S")
        for i, page in enumerate(fax_pages):
            with open(os.path.join(FAILED_DIR, f"{stamp}_p{i + 1:02d}.raw"), "wb") as fh:
                fh.write(page["data"])
        with open(os.path.join(FAILED_DIR, f"{stamp}.txt"), "w", encoding="utf-8") as fh:
            fh.write(reason + "\n")
        prune(FAILED_DIR, 60)
    except OSError:
        pass


# --- Ablaufsteuerung ----------------------------------------------------------

class Receiver:
    def __init__(self):
        self.stop = threading.Event()
        self.trigger = threading.Event()
        self.session_lock = threading.Lock()
        self.last_init = 0.0
        self.init_ok = False
        self.snmp_lock = threading.Lock()

    def register_loop(self):
        failures = 0
        while not self.stop.is_set():
            if not _status["receiving"]:
                try:
                    with self.snmp_lock:
                        if self.stop.is_set():
                            break
                        snmp_register(DURATION)
                    if not _status["registered"]:
                        log("rx-registered", message=f"{USER_NAME} @ {HOST_IP}:{UDP_PORT} bei {DEVICE_IP}")
                    failures = 0
                    set_status(registered=True, lastRegister=now_iso(), registerError="")
                except (OSError, FaxError, IndexError, ValueError) as exc:
                    failures += 1
                    if failures in (1, 10) or failures % 360 == 0:
                        log("rx-register-error", message=str(exc))
                    set_status(registered=False, registerError=str(exc))
            self.stop.wait(REGISTER_INTERVAL)

    def udp_loop(self):
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        sock.bind(("0.0.0.0", UDP_PORT))
        sock.settimeout(1.0)
        while not self.stop.is_set():
            try:
                data, addr = sock.recvfrom(2048)
            except socket.timeout:
                continue
            except OSError:
                time.sleep(1)
                continue
            if addr[0] != DEVICE_IP:
                continue
            text = data.decode("latin-1", errors="replace")
            if HOST_IP and HOST_IP not in text:
                log("rx-udp-ignored", message=f"Paket ohne eigene IP: {text[:80]!r}")
                continue
            self.trigger.set()
        sock.close()

    def run_init(self):
        try:
            result = init_session()
        except Skip as exc:
            result = str(exc)
        except (OSError, FaxError, ValueError) as exc:
            result = f"Fehler: {exc}"
        self.init_ok = result == "ok"
        self.last_init = time.time()
        set_status(init=result, initTime=now_iso())
        log("rx-init", message=result)

    def run_receive(self):
        set_status(receiving=True)
        fax = None
        try:
            fax = receive_session()
            if not fax["pages"]:
                log("rx-empty", message="Geraet meldete Fax ohne Seiten")
                return
            kept, copied = store_fax(fax)
            log("received", number=fax["tsi"], sender=fax["sender"],
                pages=len(fax["pages"]), file=os.path.basename(kept), copied=copied, deviceTime=fax["time"])
            set_status(lastReceive=now_iso())
        except Skip as exc:
            log("rx-nothing", message=str(exc))
        except (OSError, FaxError, ValueError, subprocess.SubprocessError) as exc:
            pages = fax["pages"] if fax else getattr(exc, "pages", [])
            save_failed(pages, str(exc))
            log("rx-error", message=str(exc))
        finally:
            set_status(receiving=False)

    def main_loop(self):
        while not self.stop.is_set():
            if not self.init_ok and time.time() - self.last_init > INIT_RETRY:
                with self.session_lock:
                    self.run_init()
            if self.trigger.wait(1.0):
                self.trigger.clear()
                with self.session_lock:
                    self.run_receive()
                    # danach erneut anmelden, wie die Original-Software nach jeder Sitzung
                    self.run_init()

    def shutdown(self, *_args):
        if self.stop.is_set():
            return
        self.stop.set()
        try:
            with self.snmp_lock:
                snmp_register(0)
            log("rx-unregistered", message=USER_NAME)
        except (OSError, FaxError, IndexError, ValueError) as exc:
            log("rx-unregister-error", message=str(exc))


def detect_host_ip(device_ip):
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        s.connect((device_ip, 9))
        return s.getsockname()[0]


def main():
    global HOST_IP
    if not DEVICE_IP:
        print("[fax-rx] FAX_RX_DEVICE_IP fehlt", file=sys.stderr)
        return 2
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,15}", USER_NAME):
        print("[fax-rx] Name muss 1-15 Zeichen A-Z, 0-9, _ oder - haben", file=sys.stderr)
        return 2
    if not HOST_IP:
        HOST_IP = detect_host_ip(DEVICE_IP)
    os.makedirs(DATA_DIR, exist_ok=True)
    rx = Receiver()
    signal.signal(signal.SIGTERM, rx.shutdown)
    signal.signal(signal.SIGINT, rx.shutdown)
    set_status(registered=False, receiving=False, host=HOST_IP)
    log("rx-start", message=f"Empfaenger {USER_NAME}, Geraet {DEVICE_IP}, eigene IP {HOST_IP}")
    threading.Thread(target=rx.udp_loop, daemon=True).start()
    threading.Thread(target=rx.register_loop, daemon=True).start()
    try:
        rx.main_loop()
    finally:
        rx.shutdown()
    return 0


if __name__ == "__main__":
    sys.exit(main())
