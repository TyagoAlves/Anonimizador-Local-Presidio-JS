#!/usr/bin/env python3
"""Gera as capturas de tela usadas no README.

Sobe um servidor HTTP local, abre a aplicação em Chrome/Edge headless via CDP,
processa um cenário fictício e salva três imagens em docs/images/:
  - interface-principal.png (tema escuro, página inteira)
  - analise-de-risco.png (recorte da seção de risco)
  - tema-claro.png (tema claro, página inteira)

Uso:
    python tools/capture_screenshots.py
    ANON_BROWSER=/caminho/do/chrome python tools/capture_screenshots.py
"""
from __future__ import annotations

import base64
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

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from tests.run_tests import SimpleWS, find_browser, get_json, porta_livre  # noqa: E402

VIEWPORT_WIDTH = 1280
VIEWPORT_HEIGHT = 1000
SCENARIO = "atendimento"
IMAGES_DIR = ROOT / "docs" / "images"


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def log_message(self, format, *args):
        pass


def avaliar(ws: SimpleWS, expressao: str, await_promise: bool = False):
    resposta = ws.call(
        "Runtime.evaluate",
        {
            "expression": expressao,
            "returnByValue": True,
            "awaitPromise": await_promise,
        },
        timeout=30,
    )
    return resposta.get("result", {}).get("result", {})


def capturar(ws: SimpleWS, caminho: Path, pagina_inteira: bool) -> None:
    params = {"format": "png", "captureBeyondViewport": pagina_inteira}
    if pagina_inteira:
        metricas = ws.call("Page.getLayoutMetrics")["result"]["cssContentSize"]
        altura = min(3200, max(VIEWPORT_HEIGHT, int(metricas["height"]) + 1))
        params["clip"] = {
            "x": 0,
            "y": 0,
            "width": VIEWPORT_WIDTH,
            "height": altura,
            "scale": 1,
        }
    resposta = ws.call("Page.captureScreenshot", params, timeout=30)
    dados = base64.b64decode(resposta["result"]["data"])
    caminho.write_bytes(dados)
    print(f"salvo: {caminho.relative_to(ROOT)} ({len(dados)} bytes)")


def capturar_elemento(ws: SimpleWS, caminho: Path, seletor: str, margem: int = 12) -> None:
    """Captura apenas um elemento, com pequena margem, em coordenadas da página."""
    expressao = (
        "(() => { const el = document.querySelector(%s); if (!el) return null; "
        "const r = el.getBoundingClientRect(); "
        "return { x: r.left + window.scrollX, y: r.top + window.scrollY, "
        "width: r.width, height: r.height }; })()" % json.dumps(seletor)
    )
    rect = avaliar(ws, expressao).get("value")
    if not rect:
        raise RuntimeError(f"elemento não encontrado: {seletor}")
    params = {
        "format": "png",
        "captureBeyondViewport": True,
        "clip": {
            "x": max(0, rect["x"] - margem),
            "y": max(0, rect["y"] - margem),
            "width": rect["width"] + margem * 2,
            "height": rect["height"] + margem * 2,
            "scale": 1,
        },
    }
    resposta = ws.call("Page.captureScreenshot", params, timeout=30)
    dados = base64.b64decode(resposta["result"]["data"])
    caminho.write_bytes(dados)
    print(f"salvo: {caminho.relative_to(ROOT)} ({len(dados)} bytes)")


def main() -> int:
    httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), QuietHandler)
    porta_http = httpd.server_address[1]
    threading.Thread(target=httpd.serve_forever, daemon=True).start()

    browser = find_browser()
    cdp_port = porta_livre()
    tmp_dir = Path(tempfile.mkdtemp(prefix="anon_shots_"))
    url = f"http://127.0.0.1:{porta_http}/index.html"

    flags = [
        browser,
        f"--user-data-dir={tmp_dir}",
        "--no-first-run",
        "--no-default-browser-check",
        "--headless=new",
        f"--remote-debugging-port={cdp_port}",
        "--remote-allow-origins=*",
        "--disable-gpu",
        "--hide-scrollbars",
        f"--window-size={VIEWPORT_WIDTH},{VIEWPORT_HEIGHT}",
        "--force-device-scale-factor=1",
    ]
    if os.environ.get("ANON_NO_SANDBOX") == "1":
        flags += ["--no-sandbox", "--disable-dev-shm-usage"]
    flags.append(url)

    proc = subprocess.Popen(flags, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        for _ in range(60):
            try:
                get_json(cdp_port, "/json/list")
                break
            except Exception:
                time.sleep(0.25)

        alvos = get_json(cdp_port, "/json/list")
        alvo = None
        for _ in range(80):
            alvos = get_json(cdp_port, "/json/list")
            alvo = next(
                (
                    x
                    for x in alvos
                    if x.get("type") == "page" and x.get("url", "").startswith(url)
                ),
                None,
            )
            if alvo:
                break
            time.sleep(0.25)
        if not alvo:
            raise RuntimeError("aba da aplicação não encontrada no navegador headless")

        ws = SimpleWS(alvo["webSocketDebuggerUrl"])
        try:
            ws.call("Page.enable")
            ws.call("Runtime.enable")
            ws.call("Page.navigate", {"url": url})
            ws.call(
                "Emulation.setDeviceMetricsOverride",
                {
                    "width": VIEWPORT_WIDTH,
                    "height": VIEWPORT_HEIGHT,
                    "deviceScaleFactor": 1,
                    "mobile": False,
                },
            )

            # Aguarda o app, seleciona o cenário fictício e espera a validação.
            estado = avaliar(
                ws,
                """new Promise((resolve) => {
                    const inicio = Date.now();
                    const tentar = () => {
                        const sel = document.getElementById('sampleSelect');
                        const pronto = document.readyState === 'complete' && sel && sel.options.length >= 5;
                        if (!pronto) {
                            if (Date.now() - inicio > 15000) { resolve('sem-select'); return; }
                            setTimeout(tentar, 100);
                            return;
                        }
                        sel.value = %s;
                        sel.dispatchEvent(new Event('change', { bubbles: true }));
                        const timer = setInterval(() => {
                            const banner = document.getElementById('validationBanner');
                            const aprovado = banner && banner.classList.contains('banner-ok');
                            if (aprovado || Date.now() - inicio > 15000) {
                                clearInterval(timer);
                                resolve((aprovado ? 'ok' : 'timeout') + ' sel=' + sel.value +
                                    ' input=' + document.getElementById('inputText').value.length);
                            }
                        }, 100);
                    };
                    tentar();
                })""" % json.dumps(SCENARIO),
                await_promise=True,
            ).get("value")
            print("cenário:", estado)
            if not str(estado).startswith("ok"):
                raise RuntimeError(f"cenário não processado: {estado}")
            avaliar(ws, "window.scrollTo(0, 0); document.body.getAttribute('data-theme')")

            IMAGES_DIR.mkdir(parents=True, exist_ok=True)
            capturar(ws, IMAGES_DIR / "interface-principal.png", pagina_inteira=True)
            capturar_elemento(ws, IMAGES_DIR / "analise-de-risco.png", "#riskCard")

            avaliar(
                ws,
                """(() => {
                    document.getElementById('btnTheme').click();
                    window.scrollTo(0, 0);
                    return document.body.getAttribute('data-theme');
                })()""",
            )
            avaliar(ws, "new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))", await_promise=True)
            capturar(ws, IMAGES_DIR / "tema-claro.png", pagina_inteira=True)
        finally:
            ws.close()
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=3)
        except Exception:
            proc.kill()
        httpd.shutdown()
        shutil.rmtree(tmp_dir, ignore_errors=True)

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
