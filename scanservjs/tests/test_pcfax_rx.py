"""Tests fuer fax/pcfax-rx.py gegen ein simuliertes Brother-Geraet.

Aufruf (im Addon-Image, dort gibt es fax2tiff/tiffcp/tiff2pdf):
  docker run --rm -v "$PWD/scanservjs:/src" --entrypoint python3 test-scanservjs:1.6.0 \
      -m unittest discover -s /src/tests -v
"""

import importlib.util
import os
import shutil
import socket
import tempfile
import threading
import time
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
SPEC = importlib.util.spec_from_file_location("pcfax_rx", os.path.join(HERE, "..", "fax", "pcfax-rx.py"))
rx = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(rx)

HAVE_TOOLS = all(shutil.which(t) for t in ("fax2tiff", "tiffcp", "tiff2pdf"))


def mh_page(lines=100, lsb_first=False):
    """Kleine T.4-Seite (MH): obere Haelfte weiss, untere mit schwarzem Balken."""
    w0, w1728, w768, w32 = "00110101", "010011011", "011001101", "00011011"
    b128, b0, eol = "000011001000", "0000110111", "000000000001"
    bits = ""
    for i in range(lines):
        bits += eol + ((w1728 + w0) if i < lines // 2 else (w768 + w32 + b128 + b0 + w768 + w32))
    bits += eol * 6
    bits += "0" * ((-len(bits)) % 8)
    data = int(bits, 2).to_bytes(len(bits) // 8, "big")
    if lsb_first:
        data = bytes(int(f"{b:08b}"[::-1], 2) for b in data)
    return data


def stuff(data):
    return data.replace(b"\x10", b"\x10\x10") + b"\x10\x03"


class FakeDevice:
    """TCP-Server, der die AT-Antworten eines Brother-Geraets nachspielt."""

    def __init__(self, pages=(), sender="0521123456", date="202611301405", fail=None, port=0):
        self.pages = list(pages)
        self.sender = sender
        self.date = date
        self.fail = fail          # None | "drop-in-second-page" | "silent-after-ata" | "drop-in-page" | "date-error2" | "hangup"
        self.query_answer = "OK2"
        self.commands = []
        self.srv = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        self.srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        self.srv.bind(("127.0.0.1", port))
        self.srv.listen(4)
        self.port = self.srv.getsockname()[1]
        self.stop = False
        threading.Thread(target=self._serve, daemon=True).start()

    def close(self):
        self.stop = True
        self.srv.close()

    def _serve(self):
        while not self.stop:
            try:
                conn, _ = self.srv.accept()
            except OSError:
                return
            threading.Thread(target=self._session, args=(conn,), daemon=True).start()

    def _session(self, conn):
        conn.settimeout(10)
        buf = b""
        page_index = 0
        try:
            conn.sendall(b"+OK 200\r\n")
            while True:
                while b"\r" not in buf:
                    chunk = conn.recv(4096)
                    if not chunk:
                        return
                    buf += chunk
                raw, buf = buf.split(b"\r", 1)
                cmd = raw.decode("latin-1")
                self.commands.append(cmd)
                reply = self._answer(cmd)
                if reply == "SILENT":
                    time.sleep(5)
                    return
                if cmd == "AT+FDR" and page_index < len(self.pages):
                    conn.sendall(b"+FCFR\r\n+FDCS:0,3,0,2,0,0,0,0\r\nCONNECT\r\n")
                    while not buf:
                        buf = conn.recv(4096)
                    assert buf[:1] == b"\x12", buf[:10]
                    buf = buf[1:]
                    data = stuff(self.pages[page_index])
                    if self.fail == "drop-in-page" or (self.fail == "drop-in-second-page" and page_index == 1):
                        conn.sendall(data[: len(data) // 2])
                        return
                    page_index += 1
                    last = page_index == len(self.pages)
                    conn.sendall(data + f"\r\n+FPTS:1\r\n+FET:{2 if last else 0}\r\nOK\r\n".encode())
                    continue
                if cmd == "AT+FDR":
                    conn.sendall(b"+FHNG:0\r\nOK\r\n" if self.fail != "hangup" else b"+FHNG:70\r\nOK\r\n")
                    continue
                conn.sendall(reply.encode("latin-1") + b"\r\n")
        except OSError:
            pass
        finally:
            conn.close()

    def _answer(self, cmd):
        if cmd == "AT+BRFAXCHARCODE":
            return "UTF8"
        if cmd == "AT+BR2015APLISUPPORT":
            return "OK1"
        if cmd in ("AT+BRSTATIONIDNAMECHARCODE", "AT+BRFAXFROMNAMECHARCODE"):
            return "OK1"
        if cmd == "AT+BRSTATIONIDNAMEDATA":
            return "OKBrother MFC"
        if cmd == "AT+BRSTATIONIDFAXNUMBER":
            return "OK05211111"
        if cmd.startswith("AT+BRFAXQUERY1"):
            return self.query_answer
        if cmd.startswith("AT+BRFAXSTART1"):
            return "OK"
        if cmd == "AT+BRFAXRECEIVEDATEANDTIME":
            return "ERROR2" if self.fail == "date-error2" else "OK" + self.date
        if cmd == "AT+BRTIMEZONE":
            return "OKUTC+01:00"
        if cmd == "AT+BRFAXFROMDATA":
            return "OK" + self.sender if self.sender else "NODATA"
        if cmd == "ATA":
            if self.fail == "silent-after-ata":
                return "SILENT"
            return "+FCON\r\n+FTSI:\"0521123456\"\r\n+FDCS:1,3,0,2,0,0,0,0\r\nOK"
        if cmd.startswith("AT+F"):
            return "OK"
        return "ERROR"


class FakeSnmp:
    """UDP-Agent, der SET/GET auf beliebige OIDs mit noError beantwortet."""

    def __init__(self, port=0):
        self.sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        self.sock.bind(("127.0.0.1", port))
        self.port = self.sock.getsockname()[1]
        self.values = []
        threading.Thread(target=self._serve, daemon=True).start()

    def _serve(self):
        while True:
            try:
                data, addr = self.sock.recvfrom(4096)
            except OSError:
                return
            _, seq, _ = rx._ber_read(data, 0)
            p = 0
            _, _ver, p = rx._ber_read(seq, p)
            _, comm, p = rx._ber_read(seq, p)
            tag, pdu, _ = rx._ber_read(seq, p)
            q = 0
            _, rid, q = rx._ber_read(pdu, q)
            _, _e, q = rx._ber_read(pdu, q)
            _, _i, q = rx._ber_read(pdu, q)
            _, vbl, _ = rx._ber_read(pdu, q)
            _, vb, _ = rx._ber_read(vbl, 0)
            _, oid, r = rx._ber_read(vb, 0)
            _, val, _ = rx._ber_read(vb, r)
            self.values.append((comm.decode(), tag, val))
            body = (rx._tlv(0x02, rid) + rx._ber_int(0) + rx._ber_int(0)
                    + rx._tlv(0x30, rx._tlv(0x30, rx._tlv(0x06, oid) + rx._tlv(0x04, val))))
            self.sock.sendto(rx._tlv(0x30, rx._ber_int(0) + rx._tlv(0x04, comm) + rx._tlv(0xA2, body)), addr)

    def close(self):
        self.sock.close()


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        rx.DATA_DIR = os.path.join(self.tmp, "data")
        rx.LOG_FILE = os.path.join(rx.DATA_DIR, "fax-log.jsonl")
        rx.STATUS_FILE = os.path.join(rx.DATA_DIR, "rx-status.json")
        rx.RECEIVED_DIR = os.path.join(rx.DATA_DIR, "received")
        rx.FAILED_DIR = os.path.join(rx.DATA_DIR, "failed")
        rx.COPY_TO = os.path.join(self.tmp, "consume")
        rx.DEVICE_IP = "127.0.0.1"
        rx.HOST_IP = "127.0.0.1"
        rx.USER_NAME = "HA-Fax"
        rx.STEP_TIMEOUT = 2
        rx.DATA_TIMEOUT = 2
        rx.SESSION_TIMEOUT = 20

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def device(self, **kw):
        dev = FakeDevice(**kw)
        rx.TCP_PORT = dev.port
        self.addCleanup(dev.close)
        return dev

    def consume(self):
        return sorted(os.listdir(rx.COPY_TO)) if os.path.isdir(rx.COPY_TO) else []


class TestProtocol(Base):
    def test_snmp_register_and_unregister(self):
        agent = FakeSnmp()
        self.addCleanup(agent.close)
        rx.SNMP_PORT = agent.port
        rx.snmp_register(360)
        rx.snmp_register(0)
        self.assertEqual(len(agent.values), 2)
        comm, tag, val = agent.values[0]
        self.assertEqual((comm, tag), ("internal", 0xA3))
        self.assertEqual(val.decode(), 'TYPE=BR;BUTTON=PCFAX;USER="HA-Fax";HOST=127.0.0.1:54926;APPNUM=2;DURATION=360;')
        self.assertTrue(agent.values[1][2].decode().endswith("DURATION=0;"))

    def test_snmp_get(self):
        agent = FakeSnmp()
        self.addCleanup(agent.close)
        err, _ = rx.snmp_request("127.0.0.1", "public", rx.OID_REGISTER, port=agent.port)
        self.assertEqual(err, 0)
        self.assertEqual(agent.values[0][:2], ("public", 0xA0))

    def test_ber_oid(self):
        self.assertEqual(rx._ber_oid("1.3.6.1.4.1.2435"), bytes.fromhex("06072b060104019303"))

    def test_init_session_ok(self):
        dev = self.device()
        self.assertEqual(rx.init_session(), "ok")
        self.assertIn("AT+BRFAXQUERY1HA-Fax", dev.commands)
        self.assertIn("AT+BRFAXSTART1\x06HA-Fax", dev.commands)

    def test_init_session_not_selected(self):
        dev = self.device()
        dev.query_answer = "OK1"
        self.assertIn("PC-Fax-Empfang", rx.init_session())
        self.assertFalse(any(c.startswith("AT+BRFAXSTART") for c in dev.commands))

    def test_unstuffing(self):
        class Dummy(rx.Conn):
            def __init__(self, data):
                self.buf = data
                self.deadline = time.time() + 5
        payload = bytes([0x01, 0x10, 0x02, 0x10, 0x10, 0xFF])
        conn = Dummy(stuff(payload) + b"\r\nOK\r\n")
        self.assertEqual(conn.read_page(), payload)
        self.assertEqual(conn.buf, b"\r\nOK\r\n")

    def test_receive_session_two_pages(self):
        dev = self.device(pages=[mh_page(), mh_page(40)])
        fax = rx.receive_session()
        self.assertEqual(len(fax["pages"]), 2)
        self.assertEqual(fax["pages"][0]["data"], mh_page())
        self.assertEqual(fax["sender"], "0521123456")
        self.assertEqual(fax["time"], "202611301405")
        self.assertFalse(fax["pages"][0]["fine"])
        self.assertIn("AT+FDIS=1,5,0,2,0,0,0,2", dev.commands)
        self.assertEqual(dev.commands.count("AT+FDR"), 3)

    def test_error2_means_nothing_to_do(self):
        self.device(fail="date-error2")
        with self.assertRaises(rx.Skip):
            rx.receive_session()

    def test_timeout_when_device_silent(self):
        self.device(pages=[mh_page()], fail="silent-after-ata")
        rx.STEP_TIMEOUT = 1
        start = time.time()
        with self.assertRaises(rx.FaxError):
            # ATA hat eigenes Timeout (90 s) -> Gesamt-Timeout begrenzt
            rx.SESSION_TIMEOUT = 3
            rx.receive_session()
        self.assertLess(time.time() - start, 8)

    def test_hangup_error(self):
        self.device(pages=[], fail="hangup")
        with self.assertRaises(rx.FaxError):
            rx.receive_session()

    def test_received_pages_survive_a_dropped_connection(self):
        self.device(pages=[mh_page(), mh_page(40)], fail="drop-in-second-page")
        rx.Receiver().run_receive()
        self.assertEqual(self.consume(), [])
        raw = [f for f in os.listdir(rx.FAILED_DIR) if f.endswith(".raw")]
        self.assertEqual(len(raw), 1)
        with open(os.path.join(rx.FAILED_DIR, raw[0]), "rb") as fh:
            self.assertEqual(fh.read(), mh_page())

    def test_unexpected_data_does_not_kill_the_receiver(self):
        original = rx.receive_session
        self.addCleanup(setattr, rx, "receive_session", original)

        def broken():
            raise ValueError("kaputt")
        rx.receive_session = broken
        rx.Receiver().run_receive()
        self.assertIn('"event": "rx-error"', open(rx.LOG_FILE, encoding="utf-8").read())


@unittest.skipUnless(HAVE_TOOLS, "fax2tiff/tiffcp/tiff2pdf fehlen")
class TestStore(Base):
    def test_full_receive_creates_pdf(self):
        self.device(pages=[mh_page(), mh_page(60)])
        r = rx.Receiver()
        r.run_receive()
        files = self.consume()
        self.assertEqual(files, ["fax_empfangen_2026-11-30_140500_0521123456.pdf"])
        with open(os.path.join(rx.COPY_TO, files[0]), "rb") as fh:
            pdf = fh.read()
        self.assertTrue(pdf.startswith(b"%PDF"))
        self.assertEqual(pdf.count(b"/Type /Page\n") + pdf.count(b"/Type /Page "), 2)
        log = open(rx.LOG_FILE, encoding="utf-8").read()
        self.assertIn('"event": "received"', log)
        self.assertIn('"pages": 2', log)
        self.assertTrue(os.listdir(rx.RECEIVED_DIR))

    def test_lsb_first_page_is_detected(self):
        self.device(pages=[mh_page(lsb_first=True)])
        rx.Receiver().run_receive()
        self.assertEqual(len(self.consume()), 1)

    def test_no_sender_and_duplicate_name(self):
        self.device(pages=[mh_page()], sender="")
        rx.Receiver().run_receive()
        rx.Receiver().run_receive()
        files = self.consume()
        self.assertEqual(len(files), 2)
        self.assertEqual(files, ["fax_empfangen_2026-11-30_140500_0521123456.pdf",
                                 "fax_empfangen_2026-11-30_140500_0521123456_2.pdf"])

    def test_broken_transfer_leaves_nothing_in_consume(self):
        self.device(pages=[mh_page()], fail="drop-in-page")
        rx.Receiver().run_receive()
        self.assertEqual(self.consume(), [])
        self.assertFalse(os.path.exists(rx.RECEIVED_DIR) and os.listdir(rx.RECEIVED_DIR))
        self.assertIn('"event": "rx-error"', open(rx.LOG_FILE, encoding="utf-8").read())

    def test_garbage_page_is_kept_for_analysis(self):
        self.device(pages=[bytes(range(256)) * 4])
        rx.Receiver().run_receive()
        self.assertEqual(self.consume(), [])
        self.assertTrue(any(f.endswith(".raw") for f in os.listdir(rx.FAILED_DIR)))

    def test_udp_trigger_runs_receive(self):
        self.device(pages=[mh_page()])
        agent = FakeSnmp()
        self.addCleanup(agent.close)
        rx.SNMP_PORT = agent.port
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as probe:
            probe.bind(("127.0.0.1", 0))
            rx.UDP_PORT = probe.getsockname()[1]
        rx.REGISTER_INTERVAL = 0.2
        rx.INIT_RETRY = 600
        r = rx.Receiver()
        threads = [threading.Thread(target=f, daemon=True) for f in (r.udp_loop, r.register_loop, r.main_loop)]
        for t in threads:
            t.start()
        time.sleep(0.5)
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.sendto(b"BR PCFAX 127.0.0.1", ("127.0.0.1", rx.UDP_PORT))
        deadline = time.time() + 15
        while time.time() < deadline and not self.consume():
            time.sleep(0.2)
        r.shutdown()
        for t in threads:
            t.join(5)
        self.assertEqual(len(self.consume()), 1)
        self.assertTrue(agent.values[-1][2].decode().endswith("DURATION=0;"))
        self.assertTrue(any(v[2].decode().endswith("DURATION=360;") for v in agent.values))


if __name__ == "__main__":
    unittest.main()
