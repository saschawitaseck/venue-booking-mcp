#!/usr/bin/env python3
"""Write square PNG icons for the ChatGPT plugin and Google Connected Apps."""

from __future__ import annotations

import struct
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def chunk(tag: bytes, data: bytes) -> bytes:
    return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)


def png(width: int, height: int, pixel) -> bytes:
    raw = bytearray()
    for y in range(height):
        raw.append(0)
        for x in range(width):
            raw.extend(pixel(x, y, width, height))
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0))
        + chunk(b"IDAT", zlib.compress(bytes(raw), 9))
        + chunk(b"IEND", b"")
    )


def mark(x: int, y: int, w: int, h: int, dark: bool) -> bytes:
    nx = (x + 0.5) / w
    ny = (y + 0.5) / h
    bg = (28, 25, 21, 255) if dark else (31, 77, 58, 255)
    ink = (231, 214, 176, 255) if dark else (246, 241, 231, 255)
    # Rounded square already filled by background; draw a simple arch and lantern.
    cx, cy = 0.5, 0.54
    arch = ((nx - cx) / 0.28) ** 2 + ((ny - 0.42) / 0.30) ** 2
    stem = abs(nx - 0.5) < 0.035 and 0.58 < ny < 0.78
    base = 0.76 < ny < 0.82 and abs(nx - 0.5) < 0.16
    lamp = (nx - 0.5) ** 2 + (ny - 0.40) ** 2 < 0.018
    if lamp or stem or base or (0.78 < arch < 1.05 and ny < 0.62):
        return bytes(ink)
    return bytes(bg)


def write(path: Path, size: int, dark: bool) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(png(size, size, lambda x, y, w, h: mark(x, y, w, h, dark)))


def main() -> None:
    write(ROOT / "chatgpt/assets/logo.png", 256, dark=False)
    write(ROOT / "chatgpt/assets/icon.png", 256, dark=False)
    write(ROOT / "chatgpt/assets/logo-dark.png", 256, dark=True)
    write(ROOT / "chatgpt/assets/icon-dark.png", 256, dark=True)
    write(ROOT / "google/icon-512.png", 512, dark=False)


if __name__ == "__main__":
    main()
