"""Draws the Popup Shield toolbar icons (a blue shield with a check mark) as PNG files.

Standard library only: python3 scripts/make-icons.py
"""

import math
import struct
import zlib
from pathlib import Path

SIZES = (16, 32, 48, 128)
SHIELD = (37, 99, 235)  # #2563EB
CHECK = (255, 255, 255)
SUPERSAMPLE = 4
OUT_DIR = Path(__file__).resolve().parent.parent / "extension" / "icons"


def inside_shield(x: float, y: float) -> bool:
    """Shield silhouette in unit coordinates (0..1, y pointing down)."""
    half_width = 0.38
    if y < 0.08 or y > 0.95:
        return False
    if y <= 0.52:
        # Flat top with softly rounded corners.
        corner = 0.06
        dx = abs(x - 0.5) - (half_width - corner)
        dy = 0.08 + corner - y
        if dx > 0 and dy > 0:
            return math.hypot(dx, dy) <= corner
        return abs(x - 0.5) <= half_width
    # Lower part narrows into a point.
    t = (y - 0.52) / (0.95 - 0.52)
    return abs(x - 0.5) <= half_width * (1 - t**1.6)


def near_check(x: float, y: float) -> bool:
    """Thick check mark made of two segments."""
    points = ((0.31, 0.50), (0.45, 0.65), (0.70, 0.36))
    width = 0.095
    for (x1, y1), (x2, y2) in zip(points, points[1:]):
        vx, vy = x2 - x1, y2 - y1
        t = max(0.0, min(1.0, ((x - x1) * vx + (y - y1) * vy) / (vx * vx + vy * vy)))
        if math.hypot(x - (x1 + t * vx), y - (y1 + t * vy)) <= width / 2:
            return True
    return False


def render(size: int) -> bytes:
    rows = []
    for py in range(size):
        row = bytearray([0])  # PNG filter type: none
        for px in range(size):
            shield = check = 0
            for sy in range(SUPERSAMPLE):
                for sx in range(SUPERSAMPLE):
                    x = (px + (sx + 0.5) / SUPERSAMPLE) / size
                    y = (py + (sy + 0.5) / SUPERSAMPLE) / size
                    if inside_shield(x, y):
                        shield += 1
                        if near_check(x, y):
                            check += 1
            samples = SUPERSAMPLE * SUPERSAMPLE
            alpha = round(255 * shield / samples)
            mix = check / shield if shield else 0
            rgb = [round(s * (1 - mix) + c * mix) for s, c in zip(SHIELD, CHECK)]
            row += bytes(rgb + [alpha])
        rows.append(bytes(row))
    return b"".join(rows)


def png(size: int) -> bytes:
    def chunk(kind: bytes, data: bytes) -> bytes:
        body = kind + data
        return struct.pack(">I", len(data)) + body + struct.pack(">I", zlib.crc32(body))

    header = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)  # 8-bit RGBA
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", header)
        + chunk(b"IDAT", zlib.compress(render(size), 9))
        + chunk(b"IEND", b"")
    )


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    for size in SIZES:
        path = OUT_DIR / f"icon-{size}.png"
        path.write_bytes(png(size))
        print(f"wrote {path.relative_to(OUT_DIR.parent.parent)}")


if __name__ == "__main__":
    main()
