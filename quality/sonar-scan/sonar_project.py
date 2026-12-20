#!/usr/bin/env python3
import base64
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request

E = os.environ
HOST = E["SONAR_HOST_URL"].rstrip("/")
KEY = E["KEY"]
NAME = E["NAME"]
MAIN = E["MAIN_BRANCH"]
PROPERTY = E.get("QG_PROPERTY", "")
AUTH = "Basic " + base64.b64encode((E["SONAR_TOKEN"] + ":").encode()).decode()


def summary(line):
    path = E.get("GITHUB_STEP_SUMMARY")
    if path:
        with open(path, "a", encoding="utf-8") as f:
            f.write(line + "\n")


def fail(msg):
    print(f"::error::{msg}")
    sys.exit(1)


def sonar(method, path, **params):
    data = urllib.parse.urlencode(params)
    url = f"{HOST}/{path}" + (f"?{data}" if method == "GET" else "")
    headers = {"Authorization": AUTH, "Accept": "application/json"}
    body = None
    if method == "POST":
        body = data.encode()
        headers["Content-Type"] = "application/x-www-form-urlencoded"
    req = urllib.request.Request(url, data=body, method=method, headers=headers)
    with urllib.request.urlopen(req, timeout=30) as r:  # noqa: S310 (HOST validado en la action)
        raw = r.read()
        return json.loads(raw) if raw else {}


def http_fail(e, action):
    detail = ""
    try:
        detail = "; ".join(m.get("msg", "") for m in json.loads(e.read()).get("errors", []))
    except (ValueError, OSError, AttributeError):
        pass
    hint = {401: " (token inválido o vencido)", 403: " (el token no tiene el permiso necesario)"}.get(e.code, "")
    fail(f"SonarQube no pudo {action}: HTTP {e.code}{hint}{': ' + detail if detail else ''}")


def call(action, method, path, **params):
    try:
        return sonar(method, path, **params)
    except urllib.error.HTTPError as e:
        http_fail(e, action)
    except urllib.error.URLError as e:
        fail(f"SonarQube no responde en {HOST} ({action}): {e.reason}")


def exists():
    try:
        sonar("GET", "api/components/show", component=KEY)
        return True
    except urllib.error.HTTPError as e:
        if e.code == 404:
            return False
        http_fail(e, f"consultar el proyecto {KEY}")
    except urllib.error.URLError as e:
        fail(f"SonarQube no responde en {HOST}: {e.reason}")


def ensure_project():
    if not exists():
        call(f"crear el proyecto {KEY} (el token necesita el permiso global Create Projects)",
             "POST", "api/projects/create", project=KEY, name=NAME, mainBranch=MAIN)
        print(f"Proyecto {KEY} creado con la rama principal {MAIN}")
        summary(f"- Proyecto `{KEY}` creado en SonarQube (rama principal `{MAIN}`)")
        return
    branches = call(f"listar las ramas de {KEY}", "GET", "api/project_branches/list", project=KEY).get("branches", [])
    names = {b.get("name") for b in branches}
    current = next((b.get("name") for b in branches if b.get("isMain")), None)
    if MAIN in names or not current:
        print(f"Proyecto {KEY} existe con la rama {MAIN}")
        return
    call(f"renombrar la rama principal {current} a {MAIN} (el token necesita Administer en el proyecto)",
         "POST", "api/project_branches/rename", project=KEY, name=MAIN)
    print(f"Rama principal de {KEY} renombrada: {current} -> {MAIN}")
    summary(f"- Rama principal de `{KEY}` renombrada en SonarQube: `{current}` → `{MAIN}`")


def property_value():
    if not PROPERTY:
        return ""
    api = E.get("GITHUB_API_URL", "https://api.github.com").rstrip("/")
    req = urllib.request.Request(
        f"{api}/repos/{E['GITHUB_REPOSITORY']}/properties/values",
        headers={"Authorization": f"Bearer {E['GITHUB_TOKEN']}", "Accept": "application/vnd.github+json",
                 "X-GitHub-Api-Version": "2022-11-28"})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:  # noqa: S310 (API de GitHub)
            props = json.load(r)
    except (urllib.error.URLError, ValueError) as e:
        print(f"::warning::No se pudieron leer las custom properties del repositorio ({e}): se mantiene el Quality Gate del proyecto")
        return ""
    for p in props:
        if p.get("property_name") == PROPERTY:
            value = p.get("value")
            if isinstance(value, list):
                value = value[0] if value else ""
            return (value or "").strip()
    return ""


def ensure_gate():
    gate = property_value()
    if not gate:
        print(f"Sin custom property {PROPERTY}: el proyecto mantiene su Quality Gate")
        return
    try:
        sonar("GET", "api/qualitygates/show", name=gate)
    except urllib.error.HTTPError as e:
        if e.code in (400, 404):
            fail(f"El Quality Gate '{gate}' (custom property {PROPERTY}) no existe en SonarQube")
        http_fail(e, f"consultar el Quality Gate {gate}")
    current = call(f"leer el Quality Gate de {KEY}", "GET", "api/qualitygates/get_by_project",
                   project=KEY).get("qualityGate", {}).get("name")
    if current == gate:
        print(f"Quality Gate de {KEY}: {gate}")
        summary(f"- Quality Gate: `{gate}` (custom property `{PROPERTY}`)")
        return
    call(f"asignar el Quality Gate {gate} a {KEY} (el token necesita Administer Quality Gates o Administer en el proyecto)",
         "POST", "api/qualitygates/select", gateName=gate, projectKey=KEY)
    print(f"Quality Gate de {KEY}: {current} -> {gate}")
    summary(f"- Quality Gate asignado: `{gate}` (antes `{current}`, custom property `{PROPERTY}`)")


ensure_project()
ensure_gate()
