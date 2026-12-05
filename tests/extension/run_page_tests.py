#!/usr/bin/env python3
"""Carrega a extensao no Chrome headless e valida as paginas reais.

Diferente dos testes de adaptadores (fixtures DOM), este runner abre a extensao
descompactada, confirma que o service worker responde e verifica popup/options
renderizados. Nao acessa os sites de IA.

O ID de uma extensao descompactada e derivado do caminho absoluto. No Windows o
Chromium usa UTF-16LE; no Linux, UTF-8. O runner tenta os dois formatos.
"""
from __future__ import annotations

import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

TESTS_DIR = Path(__file__).resolve().parent.parent
ROOT_DIR = TESTS_DIR.parent
sys.path.insert(0, str(TESTS_DIR))

import run_tests as base  # noqa: E402

EXT_DIR = ROOT_DIR / "extension"


def extension_id(data: bytes) -> str:
    digest = hashlib.sha256(data).hexdigest()[:32]
    return "".join(chr(ord("a") + int(char, 16)) for char in digest)


def candidate_ids() -> list[str]:
    path = str(EXT_DIR.resolve())
    real = os.path.realpath(path)
    candidates = [
        extension_id(path.encode("utf-16-le")),
        extension_id(path.encode("utf-8")),
        extension_id(path.replace("\\", "/").encode("utf-8")),
        extension_id(real.encode("utf-8")),
    ]
    seen: list[str] = []
    for item in candidates:
        if item not in seen:
            seen.append(item)
    return seen


def evaluate(ws, expression: str, await_promise: bool = False):
    message = {
        "expression": expression,
        "returnByValue": True,
        "awaitPromise": await_promise,
    }
    response = ws.call("Runtime.evaluate", message)
    result = response.get("result", {})
    if result.get("exceptionDetails"):
        details = result["exceptionDetails"]
        raise RuntimeError(details.get("text") or "excecao no Runtime.evaluate")
    return result.get("result", {}).get("value")


def evaluate_json(ws, expression: str, await_promise: bool = False):
    value = evaluate(ws, expression, await_promise=await_promise)
    if value is None:
        return None
    return json.loads(value)


def wait_for(ws, expression: str, timeout: float = 8.0):
    deadline = time.time() + timeout
    last = None
    while time.time() < deadline:
        try:
            last = evaluate(ws, expression)
            if last:
                return last
        except Exception:
            pass
        time.sleep(0.15)
    return last


def main() -> int:
    tmp_dir = tempfile.mkdtemp(prefix="anon_ext_pages_")
    cdp_port = base.porta_livre()
    ext = str(EXT_DIR)

    flags = [
        base.find_browser(),
        f"--user-data-dir={tmp_dir}",
        "--no-first-run",
        "--no-default-browser-check",
        "--headless=new",
        f"--remote-debugging-port={cdp_port}",
        "--remote-allow-origins=*",
        "--disable-gpu",
        f"--disable-extensions-except={ext}",
        f"--load-extension={ext}",
        "about:blank",
    ]
    if os.environ.get("ANON_NO_SANDBOX") == "1":
        flags += ["--no-sandbox", "--disable-dev-shm-usage"]

    proc = subprocess.Popen(flags, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    ws = None
    results: list[dict] = []

    def test(name: str, fn) -> None:
        try:
            fn()
            results.append({"name": name, "ok": True})
        except Exception as exc:  # noqa: BLE001 - relatorio do runner
            results.append({"name": name, "ok": False, "error": str(exc)})

    try:
        for _ in range(60):
            try:
                targets = base.get_json(cdp_port, "/json/list")
                if targets:
                    break
            except PermissionError:
                raise
            except Exception:
                pass
            time.sleep(0.25)

        page = next((item for item in base.get_json(cdp_port, "/json/list") if item.get("type") == "page"), None)
        if page is None:
            print("ERRO: nenhuma pagina CDP encontrada.")
            return 2

        ws = base.SimpleWS(page["webSocketDebuggerUrl"])
        ws.call("Page.enable")
        ws.call("Runtime.enable")
        ws.call(
            "Page.addScriptToEvaluateOnNewDocument",
            {
                "source": (
                    "window.__pageErrors = [];"
                    "window.addEventListener('error', (e) => window.__pageErrors.push(String(e.message)));"
                    "window.addEventListener('unhandledrejection', (e) => window.__pageErrors.push(String(e.reason)));"
                )
            },
        )

        ext_id = None
        for candidate in candidate_ids():
            url = f"chrome-extension://{candidate}/options/index.html"
            ws.call("Page.navigate", {"url": url})
            loaded = wait_for(
                ws,
                "document.readyState === 'complete' && document.querySelectorAll('#entity-list input').length >= 15",
                timeout=5.0,
            )
            if loaded:
                ext_id = candidate
                break

        if not ext_id:
            print("ERRO: nao foi possivel determinar o ID/carregar a extensao descompactada.")
            print(f"  caminho: {EXT_DIR.resolve()}")
            print(f"  ids testados: {', '.join(candidate_ids())}")
            print(f"  alvos CDP: {[(t.get('type'), t.get('url')) for t in base.get_json(cdp_port, '/json/list')]}")
            print("  dica: o Chrome estavel ignora --load-extension desde a versao 137; use Chrome for Testing.")
            return 2

        def open_page(name: str) -> None:
            ws.call("Page.navigate", {"url": f"chrome-extension://{ext_id}/{name}"})
            wait_for(ws, "document.readyState === 'complete' && Boolean(document.getElementById('version'))")
            time.sleep(0.3)

        open_page("options/index.html")

        test("options renderiza sites, entidades e versao", lambda: _expect(
            evaluate_json(
                ws,
                "JSON.stringify({sites: document.querySelectorAll('#site-list input').length,"
                " entities: document.querySelectorAll('#entity-list input').length,"
                " modes: document.querySelectorAll('#mode option').length,"
                " version: document.getElementById('version').textContent})",
            ),
            {"sites": 3, "entities": 15, "modes": 5, "version": "v1.0.0"},
        ))

        test("options nao registra erro de pagina", lambda: _expect(
            evaluate_json(ws, "JSON.stringify(window.__pageErrors || [])"), []
        ))

        open_page("popup/index.html")

        test("popup renderiza controles e versao", lambda: _expect(
            evaluate_json(
                ws,
                "JSON.stringify({modes: document.querySelectorAll('#mode option').length,"
                " version: document.getElementById('version').textContent,"
                " site: document.getElementById('site-label').textContent.length > 0})",
            ),
            {"modes": 5, "version": "v1.0.0", "site": True},
        ))

        test("popup nao registra erro de pagina", lambda: _expect(
            evaluate_json(ws, "JSON.stringify(window.__pageErrors || [])"), []
        ))

        open_page("options/index.html")

        test("service worker responde get-settings", lambda: _expect(
            evaluate_json(
                ws,
                "(async () => JSON.stringify(await new Promise((resolve) => {"
                "chrome.runtime.sendMessage({type: 'anon:get-settings'}, (response) => {"
                "const err = chrome.runtime.lastError; resolve(err ? {error: err.message} : response);"
                "});})))()",
                await_promise=True,
            ).get("settings", {}).get("mode"),
            "tag",
        ))

        test("service worker responde versao do manifest", lambda: _expect(
            evaluate_json(
                ws,
                "(async () => JSON.stringify(await new Promise((resolve) => {"
                "chrome.runtime.sendMessage({type: 'anon:get-version'}, (response) => {"
                "const err = chrome.runtime.lastError; resolve(err ? {error: err.message} : response);"
                "});})))()",
                await_promise=True,
            ).get("version"),
            "1.0.0",
        ))

        def sanitize_probe() -> None:
            response = evaluate_json(
                ws,
                "(async () => JSON.stringify(await new Promise((resolve) => {"
                "chrome.runtime.sendMessage({type: 'anon:set-settings', settings: {"
                "mode: 'invalido', enabled: false, allowReversal: true, prompt: 'segredo', token: '<CPF_1>'"
                "}}, (r) => {const err = chrome.runtime.lastError; resolve(err ? {error: err.message} : r);});"
                "})))()",
                await_promise=True,
            )
            _expect(response.get("ok"), True)
            settings = response.get("settings") or {}
            _expect(settings.get("mode"), "tag")
            _expect(settings.get("enabled"), False)
            _expect(settings.get("allowReversal"), False)
            _expect("prompt" in settings, False)
            _expect("token" in settings, False)

        test("service worker sanitiza settings e descarta conteudo", sanitize_probe)

        def storage_probe() -> None:
            stored = evaluate_json(
                ws,
                "(async () => JSON.stringify(await new Promise((resolve) => {"
                "chrome.storage.local.get(null, (items) => resolve(items));})))()",
                await_promise=True,
            )
            _expect(sorted(stored.keys()), ["settings"])
            _expect("prompt" in stored["settings"], False)
            _expect("token" in stored["settings"], False)

        test("storage contem apenas a chave settings", storage_probe)

        def restore() -> None:
            response = evaluate_json(
                ws,
                "(async () => JSON.stringify(await new Promise((resolve) => {"
                "chrome.runtime.sendMessage({type: 'anon:set-settings', settings: {"
                "enabled: true, mode: 'tag', allowReversal: false"
                "}}, (r) => {const err = chrome.runtime.lastError; resolve(err ? {error: err.message} : r);});"
                "})))()",
                await_promise=True,
            )
            _expect(response.get("ok"), True)

        test("service worker restaura padroes", restore)

        failed = [item for item in results if not item["ok"]]
        print(f"TOTAL: {len(results)} | PASS: {len(results) - len(failed)} | FAIL: {len(failed)}")
        for item in results:
            status = "PASS" if item["ok"] else "FAIL"
            line = f"[{status}] {item['name']}"
            if not item["ok"]:
                line += f" -> {item.get('error')}"
            print(line)
        return 0 if not failed else 1
    finally:
        if ws is not None:
            try:
                ws.close()
            except Exception:
                pass
        proc.terminate()
        try:
            proc.wait(timeout=3)
        except Exception:
            proc.kill()
        time.sleep(0.3)
        shutil.rmtree(tmp_dir, ignore_errors=True)


def _expect(actual, expected) -> None:
    if actual != expected:
        raise AssertionError(f"esperado {expected!r}, recebido {actual!r}")


if __name__ == "__main__":
    raise SystemExit(main())
