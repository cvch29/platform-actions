#!/usr/bin/env python3
import json
import re
import sys
from pathlib import Path

import yaml

SRC = Path(sys.argv[1])
OUT = Path(sys.argv[2])
TARGET_SDK_RULES = ["android_task_hijacking1", "android_task_hijacking2"]
MIN_SAFE_TARGET_SDK = 29
SKIP = {"build", ".gradle", "node_modules", ".git", "Pods"}

GRADLE_RX = re.compile(r"\btargetSdk(?:Version)?\s*(?:=|\s)\s*\(?\s*(\d+)\b")
GRADLE_ANY_RX = re.compile(r"\btargetSdk(?:Version)?\b")
CATALOG_RX = re.compile(r"(?im)^\s*[\w.-]*target[-_]?sdk[\w.-]*\s*=\s*\"?(\d+)\"?")


def files(pattern):
    for f in SRC.rglob(pattern):
        if not SKIP.intersection(f.relative_to(SRC).parts):
            yield f


def target_sdks():
    values, unresolved = [], []
    for f in list(files("build.gradle")) + list(files("build.gradle.kts")):
        text = f.read_text(encoding="utf-8", errors="ignore")
        found = [int(v) for v in GRADLE_RX.findall(text)]
        values += found
        if not found and GRADLE_ANY_RX.search(text):
            unresolved.append(str(f.relative_to(SRC)))
    for f in files("libs.versions.toml"):
        values += [int(v) for v in CATALOG_RX.findall(f.read_text(encoding="utf-8", errors="ignore"))]
    return values, unresolved


def repo_config():
    cfg = SRC / ".mobsf"
    if not cfg.is_file():
        return {}
    data = yaml.safe_load(cfg.read_text(encoding="utf-8")) or {}
    if isinstance(data, list):
        data = data[0] if data else {}
    return data if isinstance(data, dict) else {}


config = repo_config()
values, unresolved = target_sdks()
if values and not unresolved and min(values) >= MIN_SAFE_TARGET_SDK:
    rules = [r for r in config.get("ignore-rules") or [] if r]
    config["ignore-rules"] = sorted(set(rules + TARGET_SDK_RULES))
    print(f"targetSdk declarado en Gradle: {sorted(set(values))} (>= {MIN_SAFE_TARGET_SDK}): "
          f"{', '.join(TARGET_SDK_RULES)} no aplican (mobsfscan solo lee targetSdk del AndroidManifest)")
elif values or unresolved:
    print(f"::notice::No se pudo confirmar targetSdk >= {MIN_SAFE_TARGET_SDK} en Gradle "
          f"(valores: {sorted(set(values)) or 'ninguno'}; sin valor literal en: {', '.join(unresolved) or '-'}): "
          f"{', '.join(TARGET_SDK_RULES)} siguen activas")
if config:
    OUT.write_text(json.dumps(config), encoding="utf-8")
