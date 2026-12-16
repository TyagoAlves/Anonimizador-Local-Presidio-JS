#!/usr/bin/env python3
"""Valida a extensao MV3 sem abrir o navegador.

Checagens:
- manifest: MV3, permissoes minimas, CSP restritiva, ordem dos content scripts.
- arquivos referenciados existem; nenhum script/estilo remoto nas paginas.
- ausencia de APIs de rede, storage alternativo, eval e rastreadores.
- listas de entidades/modos batem com o nucleo em js/.
- icones PNG existem e tem as dimensoes esperadas.

Uso:
    python tools/validate_extension.py
"""
from __future__ import annotations

import json
import re
import struct
import sys
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
EXT = ROOT / "extension"
sys.path.insert(0, str(ROOT / "tools"))

from sync_extension_core import CORE_FILES  # noqa: E402

ALLOWED_MATCHES = {
    "https://chatgpt.com/*",
    "https://chat.openai.com/*",
    "https://claude.ai/*",
    "https://gemini.google.com/*",
}
ALLOWED_PERMISSIONS = {"storage"}
FORBIDDEN_PERMISSIONS = {
    "activeTab",
    "clipboardRead",
    "cookies",
    "declarativeNetRequest",
    "downloads",
    "history",
    "management",
    "scripting",
    "tabs",
    "webNavigation",
    "webRequest",
}
EXPECTED_CONTENT_SCRIPTS = [
    *[f"vendor/{name}" for name in CORE_FILES],
    "shared/settings.js",
    "content/guard.js",
    "content/session.js",
    "content/response-audit.js",
    "content/adapters/chatgpt.js",
    "content/adapters/claude.js",
    "content/adapters/gemini.js",
    "content/content.js",
]

JS_FORBIDDEN = [
    (re.compile(r"\bfetch\s*\("), "fetch()"),
    (re.compile(r"\bXMLHttpRequest\b"), "XMLHttpRequest"),
    (re.compile(r"\bWebSocket\b"), "WebSocket"),
    (re.compile(r"\bEventSource\b"), "EventSource"),
    (re.compile(r"sendBeacon\s*\("), "sendBeacon"),
    (re.compile(r"\beval\s*\("), "eval()"),
    (re.compile(r"\bnew\s+Function\b"), "new Function"),
    (re.compile(r"document\.write\s*\("), "document.write"),
    (re.compile(r"\blocalStorage\b"), "localStorage"),
    (re.compile(r"\bsessionStorage\b"), "sessionStorage"),
    (re.compile(r"\bindexedDB\b"), "indexedDB"),
    (re.compile(r"chrome\.storage\.sync\b"), "chrome.storage.sync"),
    (re.compile(r"chrome\.cookies\b"), "chrome.cookies"),
    (re.compile(r"chrome\.history\b"), "chrome.history"),
    (re.compile(r"https?://(?!www\.w3\.org/)"), "URL remota em JavaScript"),
    (re.compile(r"\.innerHTML\s*="), "innerHTML (bloqueado por Trusted Types em alguns sites)"),
    (re.compile(r"\.outerHTML\s*="), "outerHTML"),
    (re.compile(r"insertAdjacentHTML\s*\("), "insertAdjacentHTML"),
]

failures: list[str] = []


def check(condition: bool, message: str) -> None:
    if not condition:
        failures.append(message)


def read_text(path: Path) -> str:
    return path.read_text(encoding="utf-8")


def parse_entity_ids() -> list[str]:
    detector = read_text(ROOT / "js" / "detector.js")
    return re.findall(r'\{\s*id:\s*"([A-Z_]+)",\s*label:', detector)


def parse_mode_ids() -> list[str]:
    anonymizer = read_text(ROOT / "js" / "anonymizer.js")
    block = re.search(r"const MODES = \{(.*?)\n  \};", anonymizer, re.S)
    if not block:
        return []
    return re.findall(r"\n\s{4}([a-z_]+):\s*\{\s*id:", block.group(1))


def parse_settings_ids() -> tuple[list[str], list[str]]:
    settings = read_text(EXT / "shared" / "settings.js")
    entity_block = re.search(r"const ENTITY_IDS = \[(.*?)\];", settings, re.S)
    mode_block = re.search(r"const MODE_IDS = \[(.*?)\];", settings, re.S)
    entities = re.findall(r'"([A-Z_]+)"', entity_block.group(1)) if entity_block else []
    modes = re.findall(r'"([a-z_]+)"', mode_block.group(1)) if mode_block else []
    return entities, modes


class PageResources(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.scripts: list[tuple[str | None, bool]] = []
        self.styles: list[str] = []
        self.images: list[str] = []
        self.inline_script = False

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        values = dict(attrs)
        if tag == "script":
            src = values.get("src")
            self.scripts.append((src, src is not None))
            if not src:
                self.inline_script = True
        elif tag == "link" and values.get("rel") == "stylesheet":
            href = values.get("href")
            if href:
                self.styles.append(href)
        elif tag == "img" and values.get("src"):
            self.images.append(values["src"])


def resolve_local(base: Path, reference: str) -> Path | None:
    if re.match(r"^(https?:)?//", reference) or reference.startswith("data:"):
        return None
    return (base.parent / reference).resolve()


def validate_manifest() -> dict:
    path = EXT / "manifest.json"
    check(path.exists(), "manifest.json ausente")
    if not path.exists():
        return {}

    try:
        manifest = json.loads(read_text(path))
    except json.JSONDecodeError as exc:
        failures.append(f"manifest.json invalido: {exc}")
        return {}

    check(manifest.get("manifest_version") == 3, "manifest_version deve ser 3")
    check(isinstance(manifest.get("version"), str) and re.fullmatch(r"\d+\.\d+\.\d+", manifest["version"]) is not None,
          "version deve ser semver (ex.: 1.0.0)")
    check(manifest.get("minimum_chrome_version") == "102", "minimum_chrome_version deve ser 102")

    permissions = set(manifest.get("permissions") or [])
    check(permissions <= ALLOWED_PERMISSIONS, f"permissoes nao permitidas: {sorted(permissions - ALLOWED_PERMISSIONS)}")
    check(not (permissions & FORBIDDEN_PERMISSIONS), "permissao sensivel declarada")
    check("host_permissions" not in manifest, "host_permissions nao deve existir")

    background = manifest.get("background") or {}
    check(background.get("service_worker") == "background/service-worker.js", "service_worker inesperado")
    check((EXT / "background" / "service-worker.js").exists(), "service-worker.js ausente")

    action = manifest.get("action") or {}
    check(action.get("default_popup") == "popup/index.html", "default_popup inesperado")
    check((EXT / "popup" / "index.html").exists(), "popup/index.html ausente")

    options = manifest.get("options_ui") or {}
    check(options.get("page") == "options/index.html", "options_ui.page inesperado")
    check(options.get("open_in_tab") is True, "options_ui.open_in_tab deve ser true")
    check((EXT / "options" / "index.html").exists(), "options/index.html ausente")

    icons = manifest.get("icons") or {}
    for size in (16, 32, 48, 128):
        rel = icons.get(str(size))
        check(rel == f"icons/icon-{size}.png", f"icone {size} inesperado: {rel}")

    scripts = manifest.get("content_scripts") or []
    check(len(scripts) == 1, "deve existir exatamente um content_script")
    if scripts:
        script = scripts[0]
        check(set(script.get("matches") or []) == ALLOWED_MATCHES, "matches do content script inesperados")
        check(script.get("run_at") == "document_idle", "run_at deve ser document_idle")
        check(script.get("js") == EXPECTED_CONTENT_SCRIPTS, "ordem/lista dos content scripts divergente")
        for rel in script.get("js") or []:
            check((EXT / rel).exists(), f"content script ausente: {rel}")

    war = manifest.get("web_accessible_resources") or []
    check(len(war) == 1, "deve haver exatamente um bloco web_accessible_resources")
    if war:
        resources = war[0].get("resources") or []
        check(resources == ["content/overlay.css"], "apenas content/overlay.css deve ser web-accessible")
        check(set(war[0].get("matches") or []) == ALLOWED_MATCHES, "matches de web_accessible_resources inesperados")
        check((EXT / "content" / "overlay.css").exists(), "overlay.css ausente")

    csp = ((manifest.get("content_security_policy") or {}).get("extension_pages") or "")
    for directive in ("script-src 'self'", "object-src 'none'", "connect-src 'none'"):
        check(directive in csp, f"CSP ausente: {directive}")

    check(not (EXT / "content" / "overlay.js").exists(), "overlay.js antigo ainda existe")
    return manifest


def validate_pages() -> None:
    pages = [
        EXT / "popup" / "index.html",
        EXT / "options" / "index.html",
    ]
    for page in pages:
        check(page.exists(), f"pagina ausente: {page.relative_to(ROOT)}")
        if not page.exists():
            continue
        parser = PageResources()
        parser.feed(read_text(page))
        check(not parser.inline_script, f"script inline bloqueado pela CSP: {page.relative_to(ROOT)}")
        for src, has_src in parser.scripts:
            if not has_src or not src:
                continue
            target = resolve_local(page, src)
            check(target is not None and target.exists(), f"script remoto ou ausente em {page.name}: {src}")
        for href in parser.styles:
            target = resolve_local(page, href)
            check(target is not None and target.exists(), f"estilo remoto ou ausente em {page.name}: {href}")
        for src in parser.images:
            target = resolve_local(page, src)
            check(target is not None and target.exists(), f"imagem remota ou ausente em {page.name}: {src}")


def validate_javascript() -> None:
    files = sorted(EXT.rglob("*.js"))
    check(len(files) > 0, "nenhum JavaScript encontrado na extensao")
    for path in files:
        text = read_text(path)
        relative = path.relative_to(ROOT)
        for pattern, label in JS_FORBIDDEN:
            if pattern.search(text):
                failures.append(f"{relative}: uso proibido de {label}")

    worker = read_text(EXT / "background" / "service-worker.js")
    check(worker.count("importScripts(") == 1, "service worker deve usar exatamente um importScripts")
    check(
        'importScripts(chrome.runtime.getURL("shared/settings.js"));' in worker,
        "importScripts deve ser local",
    )
    check('"settings"' in worker, "service worker deve persistir apenas a chave settings")
    for key in re.findall(r"chrome\.storage\.local\.set\(\{\s*\[?\s*([A-Za-z_]+)", worker):
        check(key == "STORAGE_KEY", f"chave de storage inesperada: {key}")

    content = read_text(EXT / "content" / "content.js")
    created_ids = set(re.findall(r'\bid:\s*"([^"]+)"', content))
    queried_ids = set(re.findall(r'querySelector\("#([^"]+)"\)', content))
    missing = sorted(queried_ids - created_ids)
    check(not missing, f"content.js consulta IDs que nao constroi: {missing}")


def validate_settings_lists() -> None:
    entity_ids, mode_ids = parse_settings_ids()
    check(entity_ids == parse_entity_ids(), "ENTITY_IDS divergente de Detector.ENTITIES")
    check(mode_ids == parse_mode_ids(), "MODE_IDS divergente de Anonymizer.MODES")
    check(len(entity_ids) == len(set(entity_ids)), "ENTITY_IDS contem duplicatas")
    check(len(mode_ids) == 5, "MODE_IDS deve conter 5 modos")


def validate_icons() -> None:
    for size in (16, 32, 48, 128):
        path = EXT / "icons" / f"icon-{size}.png"
        check(path.exists(), f"icone ausente: {path.relative_to(ROOT)}")
        if not path.exists():
            continue
        data = path.read_bytes()
        check(data[:8] == b"\x89PNG\r\n\x1a\n", f"icone {size} nao e PNG")
        if len(data) >= 24:
            width, height = struct.unpack(">II", data[16:24])
            check((width, height) == (size, size), f"icone {size} tem dimensoes {width}x{height}")


def main() -> int:
    validate_manifest()
    validate_pages()
    validate_javascript()
    validate_settings_lists()
    validate_icons()

    if failures:
        print(f"FALHAS: {len(failures)}", file=sys.stderr)
        for item in failures:
            print(f"- {item}", file=sys.stderr)
        return 1

    print("Extensao valida: manifest, paginas, JavaScript, listas e icones.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
