"""Executa anonimizador/tests/tests.html em Edge headless via servidor HTTP local (contexto seguro para Web Crypto)."""
import base64
import http.client
import http.server
import json
import os
import re
import shutil
import socket
import struct
import subprocess
import sys
import tempfile
import threading
import time


class SimpleWS:
    def __init__(self, url):
        m = re.match(r"ws://([^:/]+):(\d+)(/.*)", url)
        host, port, path = m.group(1), int(m.group(2)), m.group(3)
        self.sock = socket.create_connection((host, port), timeout=10)
        key = base64.b64encode(os.urandom(16)).decode()
        req = (
            f"GET {path} HTTP/1.1\r\n"
            f"Host: {host}:{port}\r\n"
            f"Upgrade: websocket\r\n"
            f"Connection: Upgrade\r\n"
            f"Sec-WebSocket-Key: {key}\r\n"
            f"Sec-WebSocket-Version: 13\r\n\r\n"
        )
        self.sock.sendall(req.encode())
        buf = b""
        while b"\r\n\r\n" not in buf:
            chunk = self.sock.recv(4096)
            if not chunk:
                raise RuntimeError("WS handshake failed")
            buf += chunk
        self.extra = buf.split(b"\r\n\r\n", 1)[1]
        self.msg_id = 0

    def _recv_exact(self, n):
        data = bytearray()
        if self.extra:
            take = min(n, len(self.extra))
            data.extend(self.extra[:take])
            self.extra = self.extra[take:]
        while len(data) < n:
            chunk = self.sock.recv(n - len(data))
            if not chunk:
                raise EOFError("WS closed")
            data.extend(chunk)
        return bytes(data)

    def send_text(self, text):
        payload = text.encode("utf-8")
        frame = bytearray([0x81])
        length = len(payload)
        if length < 126:
            frame.append(0x80 | length)
        elif length < 65536:
            frame.append(0x80 | 126)
            frame.extend(struct.pack("!H", length))
        else:
            frame.append(0x80 | 127)
            frame.extend(struct.pack("!Q", length))
        mask = os.urandom(4)
        frame.extend(mask)
        frame.extend(bytes(b ^ mask[i % 4] for i, b in enumerate(payload)))
        self.sock.sendall(frame)

    def recv_frame(self):
        while True:
            b1, b2 = self._recv_exact(2)
            opcode = b1 & 0x0F
            masked = (b2 & 0x80) != 0
            length = b2 & 0x7F
            if length == 126:
                length = struct.unpack("!H", self._recv_exact(2))[0]
            elif length == 127:
                length = struct.unpack("!Q", self._recv_exact(8))[0]
            mask = self._recv_exact(4) if masked else b""
            payload = self._recv_exact(length)
            if masked:
                payload = bytes(b ^ mask[i % 4] for i, b in enumerate(payload))
            if opcode == 0x8:
                raise EOFError("WS close")
            if opcode == 0x9:
                self.sock.sendall(bytearray([0x8A, 0x80 | len(payload)]) + os.urandom(4) + payload)
                continue
            if opcode in (0x1, 0x2):
                return payload.decode("utf-8", errors="replace")

    def call(self, method, params=None, timeout=10.0):
        self.msg_id += 1
        cid = self.msg_id
        self.send_text(json.dumps({"id": cid, "method": method, "params": params or {}}))
        deadline = time.time() + timeout
        self.sock.settimeout(max(0.1, deadline - time.time()))
        while time.time() < deadline:
            msg = json.loads(self.recv_frame())
            if msg.get("id") == cid:
                return msg
        raise TimeoutError(method)

    def close(self):
        self.sock.close()


def get_json(port, path):
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=2)
    conn.request("GET", path)
    resp = conn.getresponse()
    data = resp.read().decode("utf-8")
    conn.close()
    return json.loads(data)


def find_browser():
    """Localiza Edge/Chrome/Chromium (permite sobrescrever com ANON_BROWSER)."""
    candidates = [
        os.environ.get("ANON_BROWSER"),
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
        "/usr/bin/microsoft-edge",
        "/usr/bin/google-chrome",
        "/usr/bin/chromium",
        "/usr/bin/chromium-browser",
        "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    ]
    for candidate in candidates:
        if candidate and os.path.isfile(candidate):
            return candidate
    for name in ("msedge", "microsoft-edge", "google-chrome", "chrome", "chromium", "chromium-browser"):
        found = shutil.which(name)
        if found:
            return found
    raise SystemExit(
        "ERRO: navegador Chromium/Edge não encontrado. Defina ANON_BROWSER com o caminho do executável."
    )


def porta_livre():
    sock = socket.socket()
    try:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]
    finally:
        sock.close()


def main():
    root_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

    class QuietHandler(http.server.SimpleHTTPRequestHandler):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, directory=root_dir, **kwargs)
        def log_message(self, format, *args):
            pass

    httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), QuietHandler)
    http_port = httpd.server_address[1]
    t = threading.Thread(target=httpd.serve_forever, daemon=True)
    t.start()

    browser = find_browser()
    tmp_dir = tempfile.mkdtemp(prefix="anon_tests_")
    cdp_port = porta_livre()
    url = f"http://127.0.0.1:{http_port}/tests/tests.html"

    flags = [
        browser,
        f"--user-data-dir={tmp_dir}",
        "--no-first-run",
        "--no-default-browser-check",
        "--headless=new",
        f"--remote-debugging-port={cdp_port}",
        "--remote-allow-origins=*",
        "--disable-gpu",
    ]
    # Ambientes de CI/contêiner (execução como root) exigem desativar o sandbox.
    if os.environ.get("ANON_NO_SANDBOX") == "1":
        flags += ["--no-sandbox", "--disable-dev-shm-usage"]
    flags.append(url)

    proc = subprocess.Popen(
        flags,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    try:
        for _ in range(40):
            try:
                get_json(cdp_port, "/json/list")
                break
            except PermissionError:
                raise
            except Exception:
                time.sleep(0.25)

        targets = get_json(cdp_port, "/json/list")
        page = next(x for x in targets if x.get("type") == "page")
        ws = SimpleWS(page["webSocketDebuggerUrl"])
        ws.call("Runtime.enable")

        report = None
        for _ in range(40):
            ev = ws.call(
                "Runtime.evaluate",
                {"expression": "window.__TEST_REPORT__ ? JSON.stringify(window.__TEST_REPORT__) : ''", "returnByValue": True},
            )
            val = ev.get("result", {}).get("result", {}).get("value", "")
            if val:
                report = json.loads(val)
                break
            time.sleep(0.25)
        ws.close()

        if not report:
            print("ERRO: Relatório de testes não foi gerado.")
            sys.exit(2)

        print(f"TOTAL: {report['total']} | PASS: {report['passed']} | FAIL: {report['failed']}")
        for r in report["results"]:
            status = "PASS" if r["ok"] else "FAIL"
            line = f"[{status}] {r['name']}"
            if not r["ok"]:
                line += f" -> {r.get('error')}"
            print(line)
        sys.exit(0 if report["failed"] == 0 else 1)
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
    main()
