#!/usr/bin/env python3
"""Gibt die CUPS-Warteschlangen HA-Fax und HA-Scan per mDNS/DNS-SD im LAN bekannt.

FAX_MDNS_QUEUES: Komma-Liste der Warteschlangen (Standard: FAX_MDNS_QUEUE bzw. HA-Fax).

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
QUEUES = [q.strip() for q in os.environ.get("FAX_MDNS_QUEUES", QUEUE).split(",") if q.strip()]
HOST_IP = os.environ.get("FAX_MDNS_HOST_IP", "")
ROUTE_TO = os.environ.get("FAX_MDNS_ROUTE_TO", "") or "8.8.8.8"
UUID_FILE = os.path.join(os.environ.get("FAX_DATA_DIR", "/data/fax"), "printer-uuid")
SCAN_UUID_FILE = os.path.join(os.environ.get("SCAN_PRINTER_DIR", "/data/scanprinter"), "printer-uuid")

# Je Warteschlange: Anzeige, Farbe, UUID-Datei. HA-Fax behaelt seine bisherige UUID.
PROFILES = {
    "HA-Scan": {
        "ty": "HA-Scan (Ablage wie ein Scan)",
        "product": "(HA-Scan)",
        "urf": "W8,SRGB24,CP1,RS150-300-600,DM1",
        "color": "T",
        "uuid_file": SCAN_UUID_FILE,
        "host": "ha-scan",
    },
}
DEFAULT_PROFILE = {
    "ty": "HA-Fax (Fax ueber Brother)",
    "product": "(HA-Fax)",
    "urf": "W8,SRGB24,CP1,RS200-300,DM1",
    "color": "F",
    "uuid_file": UUID_FILE,
    "host": "ha-fax",
}


def detect_ip():
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        s.connect((ROUTE_TO, 9))
        return s.getsockname()[0]


def printer_uuid(uuid_file=UUID_FILE):
    try:
        with open(uuid_file, encoding="ascii") as fh:
            return str(uuid.UUID(fh.read().strip()))
    except (OSError, ValueError):
        value = str(uuid.uuid4())
        try:
            os.makedirs(os.path.dirname(uuid_file), exist_ok=True)
            with open(uuid_file, "w", encoding="ascii") as fh:
                fh.write(value)
        except OSError:
            pass
        return value


def profile(queue):
    return PROFILES.get(queue, DEFAULT_PROFILE)


def txt_records(ip, queue=QUEUE):
    prof = profile(queue)
    return {
        "txtvers": "1",
        "qtotal": "1",
        "rp": f"printers/{queue}",
        "ty": prof["ty"],
        "note": "Home Assistant",
        "product": prof["product"],
        "adminurl": f"http://{ip}:{PORT}/printers/{queue}",
        "pdl": "application/pdf,image/urf,image/pwg-raster,image/jpeg,application/postscript",
        "URF": prof["urf"],
        "Color": prof["color"],
        "Duplex": "F",
        "Copies": "F",
        "kind": "document",
        "PaperMax": "legal-A4",
        "UUID": printer_uuid(prof["uuid_file"]),
        "priority": "50",
    }


def service_infos(ip, queue):
    """Haupteintrag _ipp._tcp und Untertyp _universal fuer eine Warteschlange."""
    host = profile(queue)["host"] + "-" + ip.replace(".", "-") + ".local."
    txt = txt_records(ip, queue)
    addresses = [socket.inet_aton(ip)]
    main_info = ServiceInfo("_ipp._tcp.local.", f"{queue}._ipp._tcp.local.", addresses=addresses, port=PORT,
                            properties=txt, server=host)
    # AirPrint (iPhone/iPad/Mac) sucht ueber den Untertyp _universal._sub._ipp._tcp.
    # zeroconf 0.47 kennt Untertypen nicht direkt: ein zweiter Eintrag mit dem
    # Untertyp als Typ liefert den passenden PTR-Datensatz auf dieselbe Instanz.
    # Eigener Registry-Schluessel, sonst gilt der Name als doppelt.
    sub_info = ServiceInfo("_universal._sub._ipp._tcp.local.", f"{queue}._ipp._tcp.local.", addresses=addresses,
                           port=PORT, properties=txt, server=host)
    sub_info.key = sub_info.key + "#universal"
    return [(main_info, False), (sub_info, True)]


def main():
    ip = HOST_IP or detect_ip()
    infos = [pair for queue in QUEUES for pair in service_infos(ip, queue)]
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
        for queue in QUEUES:
            print(f"[fax-mdns] {queue} bekanntgegeben: ipp://{ip}:{PORT}/printers/{queue}", flush=True)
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
