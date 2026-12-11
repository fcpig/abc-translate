#!/usr/bin/env python3
"""Generate the ABC Translate purple waveform icons for desktop platforms.

Requires Pillow. Run from any working directory with python scripts/generate-icon.py.
"""

import io
import struct
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).parent.parent
TAURI_ICONS = ROOT / "frontend" / "src-tauri" / "icons"
PUBLIC_ICONS = ROOT / "frontend" / "public" / "icons"

# The same five-bar mark is used in the floating ball and title bar.
BRAND_PURPLE = (109, 63, 207, 255)  # #6d3fcf
WHITE = (255, 255, 255, 255)
BAR_REL = [0.57, 1.0, 0.71, 1.0, 0.64]


def draw_icon(canvas_size: int, with_text: bool = False) -> Image.Image:
    """Render a legible, text-free mark at every size with supersampling."""
    size = canvas_size * 4
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle([0, 0, size - 1, size - 1], radius=int(size * 0.24), fill=BRAND_PURPLE)
    bar_w = size * 0.085
    gap = size * 0.055
    total_w = bar_w * len(BAR_REL) + gap * (len(BAR_REL) - 1)
    x0 = (size - total_w) / 2
    for i, rel in enumerate(BAR_REL):
        height = size * 0.48 * rel
        x = x0 + i * (bar_w + gap)
        y = (size - height) / 2
        d.rounded_rectangle([int(x), int(y), int(x + bar_w), int(y + height)],
                            radius=int(bar_w / 2), fill=WHITE)
    return img.resize((canvas_size, canvas_size), Image.Resampling.LANCZOS)


def bmp_frame(img: Image.Image) -> bytes:
    """Return a 32bpp BMP DIB suitable for an ICO entry (XOR + AND masks)."""
    w, h = img.size
    rgba = img.convert("RGBA").tobytes()
    row_len = w * 4
    xor = bytearray(w * h * 4)
    for y in range(h):
        src_row = rgba[y * row_len:(y + 1) * row_len]
        dst_y = h - 1 - y
        for x in range(w):
            r, g, b, a = src_row[x * 4:(x + 1) * 4]
            dst_off = dst_y * row_len + x * 4
            xor[dst_off] = b
            xor[dst_off + 1] = g
            xor[dst_off + 2] = r
            xor[dst_off + 3] = a
    stride = ((w + 31) // 32) * 4
    and_mask = bytes(stride * h)
    header = struct.pack(
        "<IiiHHIIiiIIII", 40, w, h * 2, 1, 32, 0, w * h * 4, 0, 0, 0, 0, 0, 0,
    )
    return header + bytes(xor) + and_mask


def png_frame(img: Image.Image) -> bytes:
    buf = io.BytesIO()
    img.convert("RGBA").save(buf, format="PNG")
    return buf.getvalue()


def build_ico(sizes: list[tuple[int, str]]) -> bytes:
    frames = []
    for size, fmt in sizes:
        img = draw_icon(size, with_text=size >= 128)
        data = bmp_frame(img) if fmt == "bmp" else png_frame(img)
        frames.append((size, data))

    count = len(frames)
    out = io.BytesIO()
    out.write(struct.pack("<HHH", 0, 1, count))
    data_offset = 6 + 16 * count
    for size, data in frames:
        w_byte = size if size < 256 else 0
        out.write(struct.pack("<BBBBHHII", w_byte, w_byte, 0, 0, 1, 32, len(data), data_offset))
        data_offset += len(data)
    for _, data in frames:
        out.write(data)
    return out.getvalue()


def write_png(name: str, size: int) -> None:
    img = draw_icon(size, with_text=size >= 128)
    path = TAURI_ICONS / name
    img.save(path, format="PNG")
    print(f"Wrote {path.name} ({size}px)")


def main() -> None:
    # Tauri bundle + window icons.
    write_png("icon.png", 1024)
    for base in (16, 32, 128, 256, 512):
        write_png(f"icon_{base}x{base}.png", base)
        write_png(f"icon_{base}x{base}@2x.png", base * 2)
    write_png("32x32.png", 32)
    write_png("64x64.png", 64)
    write_png("128x128.png", 128)
    write_png("128x128@2x.png", 256)
    write_png("StoreLogo.png", 50)
    for sq in (30, 44, 71, 89, 107, 142, 150, 284, 310):
        write_png(f"Square{sq}x{sq}Logo.png", sq)

    # Windows .ico (taskbar/explorer/window title).
    ico_sizes = [(16, "bmp"), (24, "bmp"), (32, "bmp"), (48, "bmp"), (64, "bmp"), (128, "bmp"), (256, "png")]
    data = build_ico(ico_sizes)
    for name in ("icon.ico", "app_icon.ico"):
        (TAURI_ICONS / name).write_bytes(data)
        print(f"Wrote {name} ({len(data)} bytes)")

    # macOS bundle icons, generated from the same source artwork.
    for name in ("icon.icns", "app_icon.icns"):
        draw_icon(1024).save(TAURI_ICONS / name, format="ICNS")
        print(f"Wrote {name}")

    # Public logo (used by docs/web fallbacks).
    PUBLIC_ICONS.mkdir(parents=True, exist_ok=True)
    draw_icon(512, with_text=True).save(PUBLIC_ICONS / "logo.png", format="PNG")
    print(f"Wrote {PUBLIC_ICONS / 'logo.png'} (512px)")


if __name__ == "__main__":
    main()
