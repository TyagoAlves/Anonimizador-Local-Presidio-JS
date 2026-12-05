#!/usr/bin/env python3
"""Gera os icones da extensao de forma reproduzivel, sem dependencias.

Desenha um escudo simples sobre um fundo arredondado roxo e grava PNGs RGBA
em `extension/icons/`. A saida e deterministica: rodar novamente produz os
mesmos bytes, o que permite versionar os icones e checar drift no CI.

Uso:
    python tools/make_extension_icons.py
    python tools/make_extension_icons.py --check
"""
from __future__ import annotations

import argparse
import io
import struct
import sys
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ICON_DIR = ROOT / "extension" / "icons"
SIZES = [16, 32, 48, 128]
SUPERSAMPLE = 4

# Cores base (RGBA 0-255).
BG_TOP = (139, 124, 232, 255)
BG_BOTTOM = (90, 77, 158, 255)
SHIELD = (255, 255, 255, 255)
KEYHOLE = (90, 77, 158, 255)


def _blend(dst, src):
    sa = src[3] / 255.0
    da = dst[3] / 255.0
    out_a = sa + da * (1 - sa)
    if out_a <= 0:
        return (0, 0, 0, 0)
    out = []
    for i in range(3):
        out.append(round((src[i] * sa + dst[i] * da * (1 - sa)) / out_a))
    out.append(round(out_a * 255))
    return tuple(out)


def _inside_rounded_rect(x, y, size, radius):
    if x < 0 or y < 0 or x >= size or y >= size:
        return False
    cx = min(max(x, radius), size - radius)
    cy = min(max(y, radius), size - radius)
    dx = x - cx
    dy = y - cy
    return dx * dx + dy * dy <= radius * radius


def _inside_polygon(x, y, points):
    inside = False
    n = len(points)
    for i in range(n):
        x1, y1 = points[i]
        x2, y2 = points[(i + 1) % n]
        if (y1 > y) != (y2 > y):
            xin = (x2 - x1) * (y - y1) / (y2 - y1) + x1
            if x < xin:
                inside = not inside
    return inside


def _inside_circle(x, y, cx, cy, r):
    return (x - cx) ** 2 + (y - cy) ** 2 <= r * r


def _shield_points(size, inset=0.20):
    """Escudo com topo reto e ponta inferior."""
    left = size * inset
    right = size * (1 - inset)
    top = size * (inset + 0.02)
    shoulder = size * 0.38
    bottom = size * (1 - inset + 0.03)
    mid = size * 0.5
    return [
        (mid, top),
        (right, shoulder * 0.86),
        (right, size * 0.48),
        (mid, bottom),
        (left, size * 0.48),
        (left, shoulder * 0.86),
    ]


def _sample(x, y, size):
    """Cor RGBA de um ponto continuo (coordenadas do supersample)."""
    radius = size * 0.22
    if not _inside_rounded_rect(x, y, size, radius):
        return (0, 0, 0, 0)

    t = max(0.0, min(1.0, (x + y) / (2 * size)))
    bg = tuple(round(BG_TOP[i] + (BG_BOTTOM[i] - BG_TOP[i]) * t) for i in range(4))

    shield = _shield_points(size)
    if _inside_polygon(x, y, shield):
        cx = size * 0.5
        if _inside_circle(x, y, cx, size * 0.43, size * 0.072):
            return KEYHOLE
        if abs(x - cx) <= size * 0.028 and size * 0.46 <= y <= size * 0.60:
            return KEYHOLE
        return SHIELD

    return bg


def render(size):
    hi = size * SUPERSAMPLE
    pixels = []
    for y in range(size):
        row = []
        for x in range(size):
            acc = [0, 0, 0, 0]
            for sy in range(SUPERSAMPLE):
                for sx in range(SUPERSAMPLE):
                    px = x * SUPERSAMPLE + sx + 0.5
                    py = y * SUPERSAMPLE + sy + 0.5
                    color = _sample(px, py, hi)
                    acc[0] += color[0]
                    acc[1] += color[1]
                    acc[2] += color[2]
                    acc[3] += color[3]
            total = SUPERSAMPLE * SUPERSAMPLE
            row.append(tuple(round(c / total) for c in acc))
        pixels.append(row)
    return pixels


def main() -> int:
    parser = argparse.ArgumentParser(description="Gera os icones da extensao.")
    parser.add_argument("--check", action="store_true", help="Falha se os icones estiverem ausentes ou diferentes.")
    args = parser.parse_args()

    ICON_DIR.mkdir(parents=True, exist_ok=True)
    drift = []

    for size in SIZES:
        path = ICON_DIR / f"icon-{size}.png"
        pixels = render(size)
        buffer = io.BytesIO()
        write_png_to_buffer(buffer, pixels)
        data = buffer.getvalue()

        if args.check:
            if not path.exists() or path.read_bytes() != data:
                drift.append(path.name)
        else:
            path.write_bytes(data)
            print(f"gerado {path.relative_to(ROOT)}")

    if args.check and drift:
        print("ERRO: icones ausentes ou desatualizados: " + ", ".join(drift), file=sys.stderr)
        print("Rode: python tools/make_extension_icons.py", file=sys.stderr)
        return 1

    if args.check:
        print("Icones sincronizados.")
    return 0


def write_png_to_buffer(buffer, pixels):
    size = len(pixels)
    raw = bytearray()
    for row in pixels:
        raw.append(0)
        for r, g, b, a in row:
            raw.extend((r, g, b, a))

    def chunk(kind, data):
        body = kind + data
        return (
            struct.pack(">I", len(data))
            + body
            + struct.pack(">I", zlib.crc32(body) & 0xFFFFFFFF)
        )

    header = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    buffer.write(
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", header)
        + chunk(b"IDAT", zlib.compress(bytes(raw), 9))
        + chunk(b"IEND", b"")
    )


if __name__ == "__main__":
    raise SystemExit(main())
