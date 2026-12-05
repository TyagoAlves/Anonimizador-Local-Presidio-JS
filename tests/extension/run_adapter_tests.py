#!/usr/bin/env python3
"""Executa tests/extension/adapters.html em Chromium headless via CDP.

Reutiliza o servidor HTTP local, a descoberta de navegador e o cliente
WebSocket minimo de tests/run_tests.py. Nao abre os sites reais: os adaptadores
sao exercitados contra fixtures DOM locais.
"""
from __future__ import annotations

import http.server
import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path

TESTS_DIR = Path(__file__).resolve().parent.parent
ROOT_DIR = TESTS_DIR.parent
sys.path.insert(0, str(TESTS_DIR))

import run_tests as base  # noqa: E402


def main() -> int:
    class QuietHandler(http.server.SimpleHTTPRequestHandler):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, directory=str(ROOT_DIR), **kwargs)

        def log_message(self, format, *args):  # noqa: A002 - assinatura da stdlib
            pass

    httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), QuietHandler)
    http_port = httpd.server_address[1]
    threading.Thread(target=httpd.serve_forever, daemon=True).start()

    browser = base.find_browser()
    tmp_dir = tempfile.mkdtemp(prefix="anon_ext_tests_")
    cdp_port = base.porta_livre()
    url = f"http://127.0.0.1:{http_port}/tests/extension/adapters.html"

    flags = [
        browser,
        f"--user-data-dir={tmp_dir}",
        "--no-first-run",
        "--no-default-browser-check",
        "--headless=new",
        f"--remote-debugging-port={cdp_port}",
        "--remote-allow-origins=*",
        "--disable-gpu",
        "--disable-extensions",
    ]
    if os.environ.get("ANON_NO_SANDBOX") == "1":
        flags += ["--no-sandbox", "--disable-dev-shm-usage"]
    flags.append(url)

    proc = subprocess.Popen(flags, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        for _ in range(40):
            try:
                base.get_json(cdp_port, "/json/list")
                break
            except PermissionError:
                raise
            except Exception:
                time.sleep(0.25)

        targets = base.get_json(cdp_port, "/json/list")
        page = next((x for x in targets if x.get("type") == "page"), None)
        if page is None:
            print("ERRO: nenhuma pagina CDP encontrada.")
            return 2

        ws = base.SimpleWS(page["webSocketDebuggerUrl"])
        ws.call("Runtime.enable")

        report = None
        expression = (
            "window.__ADAPTER_TEST_REPORT__ "
            "? JSON.stringify(window.__ADAPTER_TEST_REPORT__) : ''"
        )
        for _ in range(60):
            ev = ws.call("Runtime.evaluate", {"expression": expression, "returnByValue": True})
            val = ev.get("result", {}).get("result", {}).get("value", "")
            if val:
                report = json.loads(val)
                break
            time.sleep(0.25)
        ws.close()

        if not report:
            print("ERRO: relatorio de testes da extensao nao foi gerado.")
            return 2

        print(f"TOTAL: {report['total']} | PASS: {report['passed']} | FAIL: {report['failed']}")
        for item in report["results"]:
            status = "PASS" if item["ok"] else "FAIL"
            line = f"[{status}] {item['name']}"
            if not item["ok"]:
                line += f" -> {item.get('error')}"
            print(line)

        return 0 if report["failed"] == 0 else 1
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=3)
        except Exception:
            proc.kill()
        httpd.shutdown()
        time.sleep(0.4)
        shutil.rmtree(tmp_dir, ignore_errors=True)


if __name__ == "__main__":
    raise SystemExit(main())
