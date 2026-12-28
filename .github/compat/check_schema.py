"""Prueft Apps mit dem echten Schema des Home-Assistant-Supervisors.

Laeuft im offiziellen Supervisor-Image (siehe ha-compat.yml), damit immer die
Regeln der aktuell ausgelieferten Version gelten. Auch Warnungen des Supervisors
(z. B. veraltete Optionen) lassen die Pruefung scheitern.
"""

import json
import logging
from pathlib import Path
import re
import sys

import yaml

from supervisor.apps.validate import SCHEMA_APP_CONFIG, SCHEMA_APP_TRANSLATIONS
from supervisor.store.validate import SCHEMA_REPOSITORY_CONFIG

ROOT = Path(sys.argv[1] if len(sys.argv) > 1 else "/repo")
problems: list[str] = []
current = ""


class Collector(logging.Handler):
    def emit(self, record: logging.LogRecord) -> None:
        problems.append(f"{current}: {record.getMessage()}")


logging.getLogger().addHandler(Collector(level=logging.WARNING))


def check(path: Path, schema, load) -> dict:
    global current
    current = str(path.relative_to(ROOT))
    try:
        data = load(path.read_text(encoding="utf-8-sig"))
        schema(data)
    except Exception as err:  # jede Ablehnung ist ein Befund
        problems.append(f"{current}: {err}")
        return {}
    print(f"geprueft: {current}")
    return data


check(ROOT / "repository.json", SCHEMA_REPOSITORY_CONFIG, json.loads)
apps = sorted(ROOT.glob("*/config.yaml"))
if not apps:
    problems.append("keine App gefunden")

for config in apps:
    app = config.parent
    data = check(config, SCHEMA_APP_CONFIG, yaml.safe_load)
    for translation in sorted(app.glob("translations/*.yaml")):
        check(translation, SCHEMA_APP_TRANSLATIONS, yaml.safe_load)
    for old in app.glob("build.*"):
        problems.append(f"{app.name}/{old.name}: veraltet, Angaben gehoeren ins Dockerfile")
    # Home Assistant zeigt im Update-Dialog <App>/CHANGELOG.md und sucht darin
    # genau die Zeile "## <Version>" (ohne Datum oder Klammern).
    changelog = app / "CHANGELOG.md"
    if not changelog.is_file():
        problems.append(f"{app.name}/CHANGELOG.md fehlt")
    elif f"## {data.get('version')}" not in changelog.read_text(encoding="utf-8").splitlines():
        problems.append(f"{app.name}/CHANGELOG.md: Zeile '## {data.get('version')}' fehlt")
    dockerfile = (app / "Dockerfile").read_text(encoding="utf-8")
    # Ohne build.yaml uebergibt der Supervisor kein BUILD_FROM mehr.
    if re.search(r"^ARG\s+BUILD_FROM\s*$", dockerfile, re.M):
        problems.append(f"{app.name}/Dockerfile: BUILD_FROM ohne Standardwert")
    # Pflichtoptionen ohne Vorgabe wuerden den Start blockieren.
    for key in set(data.get("options") or {}) - set(data.get("schema") or {}):
        problems.append(f"{config.relative_to(ROOT)}: Option {key} fehlt im Schema")

for problem in problems:
    print(f"::error::{problem}")
sys.exit(1 if problems else 0)
