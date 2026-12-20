#!/usr/bin/env python3
"""Generate PWA icons: navy rounded square, vermillion ball with 六, plus six dots."""
import os
from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(os.path.dirname(HERE), "icons")
FONT = "/opt/data/.local/share/fonts/NotoSansTC.ttf"
NAVY = (20, 33, 61)
WHITE = (255, 253, 247)


def make(size, maskable=False, path="icon-512.png"):
    S = 4
    im = Image.new("RGBA", (size * S, size * S), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    pad = int(size * S * (0.14 if maskable else 0.055))
    r = int(size * S * 0.22)
    d.rounded_rectangle([pad, pad, size * S - pad, size * S - pad], radius=r, fill=NAVY + (255,))
    cx = cy = size * S // 2
    br = int(size * S * (0.30 if maskable else 0.34))
    # vermillion ball with soft top-left highlight
    d.ellipse([cx - br, cy - br, cx + br, cy + br], fill=(200, 16, 46, 255))
    hl = int(br * 0.9)
    d.ellipse([cx - br + hl // 3, cy - br + hl // 5, cx - br + hl // 3 + hl, cy - br + hl // 5 + int(hl * 0.62)], fill=(240, 120, 130, 110))
    font = ImageFont.truetype(FONT, int(br * 1.05))
    d.text((cx, cy + br // 22), "六", font=font, fill=WHITE + (255,), anchor="mm")
    # six small white dots arc along the bottom inside the safe zone
    import math
    for i in range(6):
        a = math.radians(200 + i * 28)
        rr = int(br * 1.62)
        x, y = cx + int(rr * math.cos(a)), cy + int(rr * math.sin(a)) * 0.62
        dr_ = max(4, int(size * S * 0.016))
        d.ellipse([x - dr_, y - dr_, x + dr_, y + dr_], fill=(255, 215, 94, 255))
    im = im.resize((size, size), Image.LANCZOS)
    im.save(os.path.join(OUT, path))
    print(path, size)


os.makedirs(OUT, exist_ok=True)
make(192, path="icon-192.png")
make(512, path="icon-512.png")
make(512, maskable=True, path="icon-maskable-512.png")
make(180, path="apple-touch-icon.png")
