#!/usr/bin/env python3
"""Gibt die CUPS-Warteschlange HA-Fax per mDNS/DNS-SD im LAN bekannt.

IPP Everywhere (_ipp._tcp) mit Untertyp _universal fuer AirPrint (iPhone/iPad/Mac)
und Mopria/Windows. Nutzt python3-zeroconf (Debian-Paket). Beim Beenden (SIGTERM)
wird die Bekanntgabe zurueckgezogen.
"""

import os
import signal
import socket
import sys
import threading
import uuid

from zeroconf import IPVersion, ServiceInfo, Zeroconf

PORT = int(os.environ.get("FAX_MDNS_PORT", "631"))
QUEUE = os.environ.get("FAX_MDNS_QUEUE", "HA-Fax")
HOST_IP = os.environ.get("FAX_MDNS_HOST_IP", "")
ROUTE_TO = os.environ.get("FAX_MDNS_ROUTE_TO", "") or "8.8.8.8"
UUID_FILE = os.path.join(os.environ.get("FAX_DATA_DIR", "/data/fax"), "printer-uuid")


def detect_ip():
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        s.connect((ROUTE_TO, 9))
        return s.getsockname()[0]


def printer_uuid():
    try:
        with open(UUID_FILE, encoding="ascii") as fh:
            return str(uuid.UUID(fh.read().strip()))
    except (OSError, ValueError):
        value = str(uuid.uuid4())
        try:
            os.makedirs(os.path.dirname(UUID_FILE), exist_ok=True)
            with open(UUID_FILE, "w", encoding="ascii") as fh:
                fh.write(value)
        except OSError:
            pass
        return value


def txt_records(ip):
    return {
        "txtvers": "1",
        "qtotal": "1",
        "rp": f"printers/{QUEUE}",
        "ty": "HA-Fax (Fax ueber Brother)",
        "note": "Home Assistant",
        "product": "(HA-Fax)",
        "adminurl": f"http://{ip}:{PORT}/printers/{QUEUE}",
        "pdl": "application/pdf,image/urf,image/pwg-raster,image/jpeg,application/postscript",
        "URF": "W8,SRGB24,CP1,RS200-300,DM1",
        "Color": "F",
        "Duplex": "F",
        "Copies": "F",
        "kind": "document",
        "PaperMax": "legal-A4",
        "UUID": printer_uuid(),
        "priority": "50",
    }


def main():
    ip = HOST_IP or detect_ip()
    host = "ha-fax-" + ip.replace(".", "-") + ".local."
    txt = txt_records(ip)
    addresses = [socket.inet_aton(ip)]
    instance = QUEUE
    main_info = ServiceInfo("_ipp._tcp.local.", f"{instance}._ipp._tcp.local.", addresses=addresses, port=PORT,
                            properties=txt, server=host)
    # AirPrint (iPhone/iPad/Mac) sucht ueber den Untertyp _universal._sub._ipp._tcp.
    # zeroconf 0.47 kennt Untertypen nicht direkt: ein zweiter Eintrag mit dem
    # Untertyp als Typ liefert den passenden PTR-Datensatz auf dieselbe Instanz.
    # Eigener Registry-Schluessel, sonst gilt der Name als doppelt.
    sub_info = ServiceInfo("_universal._sub._ipp._tcp.local.", f"{instance}._ipp._tcp.local.", addresses=addresses,
                           port=PORT, properties=txt, server=host)
    sub_info.key = sub_info.key + "#universal"
    infos = [(main_info, False), (sub_info, True)]
    zc = Zeroconf(ip_version=IPVersion.V4Only)
    stop = threading.Event()

    def shutdown(*_args):
        stop.set()

    signal.signal(signal.SIGTERM, shutdown)
    signal.signal(signal.SIGINT, shutdown)
    registered = []
    try:
        for info, cooperating in infos:
            try:
                zc.register_service(info, allow_name_change=False, cooperating_responders=cooperating)
                registered.append(info)
            except Exception as exc:  # noqa: BLE001 - Untertyp ist optional
                print(f"[fax-mdns] {info.type}: {type(exc).__name__} {exc}", file=sys.stderr, flush=True)
        if not registered:
            return 1
        print(f"[fax-mdns] {QUEUE} bekanntgegeben: ipp://{ip}:{PORT}/printers/{QUEUE}", flush=True)
        stop.wait()
    finally:
        for info in registered:
            try:
                zc.unregister_service(info)
            except Exception:  # noqa: BLE001
                pass
        zc.close()
        print("[fax-mdns] Bekanntgabe zurueckgezogen", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
