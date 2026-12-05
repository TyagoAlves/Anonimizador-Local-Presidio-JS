#!/usr/bin/env python3
"""Sincroniza o núcleo JavaScript compartilhado com a extensão MV3.

A extensão reutiliza exatamente os mesmos arquivos da aplicação web. Este script
copia `js/*.js` para `extension/vendor/` e, com `--check`, falha se houver drift
(usado no CI para impedir que as duas interfaces divirjam).

Uso:
    python tools/sync_extension_core.py
    python tools/sync_extension_core.py --check
"""
from __future__ import annotations

import argparse
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CORE_DIR = ROOT / "js"
VENDOR_DIR = ROOT / "extension" / "vendor"

# Ordem de carregamento no manifest: dependências antes dos consumidores.
CORE_FILES = [
    "crypto.js",
    "detector.js",
    "risk-analyzer.js",
    "anonymizer.js",
    "output-validator.js",
    "pipeline.js",
]


def main() -> int:
    parser = argparse.ArgumentParser(description="Sincroniza o núcleo com extension/vendor.")
    parser.add_argument("--check", action="store_true", help="Apenas verifica drift; não copia.")
    args = parser.parse_args()

    if not CORE_DIR.is_dir():
        print(f"ERRO: diretório do núcleo não encontrado: {CORE_DIR}", file=sys.stderr)
        return 2

    VENDOR_DIR.mkdir(parents=True, exist_ok=True)

    drift: list[str] = []
    for name in CORE_FILES:
        src = CORE_DIR / name
        dst = VENDOR_DIR / name
        if not src.is_file():
            print(f"ERRO: arquivo do núcleo ausente: {src}", file=sys.stderr)
            return 2
        if args.check:
            if not dst.is_file() or dst.read_bytes() != src.read_bytes():
                drift.append(name)
        else:
            shutil.copyfile(src, dst)
            print(f"copiado: {name}")

    if args.check:
        if drift:
            print("ERRO: núcleo vendorizado dessincronizado: " + ", ".join(drift), file=sys.stderr)
            print("Rode: python tools/sync_extension_core.py", file=sys.stderr)
            return 1
        print(f"OK: {len(CORE_FILES)} arquivos do núcleo sincronizados em extension/vendor/.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
