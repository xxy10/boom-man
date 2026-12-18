"""Generate the BLASTBOUND desktop icon (PNG + multi-size ICO) with Pillow."""
from PIL import Image, ImageDraw, ImageFilter
import math
import os

HERE = os.path.dirname(os.path.abspath(__file__))
DESKTOP = os.path.join(os.path.dirname(HERE), "desktop")

S = 2048
img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
d = ImageDraw.Draw(img)

# rounded dark tile
pad = int(S * 0.055)
radius = int(S * 0.21)
d.rounded_rectangle([pad, pad, S - pad, S - pad], radius=radius, fill=(8, 14, 24, 255))
# inner edge
d.rounded_rectangle(
    [pad + int(S * 0.012), pad + int(S * 0.012), S - pad - int(S * 0.012), S - pad - int(S * 0.012)],
    radius=radius - int(S * 0.012), outline=(44, 92, 124, 210), width=int(S * 0.009),
)

# teal glow behind the bomb
glow = Image.new("RGBA", (S, S), (0, 0, 0, 0))
gd = ImageDraw.Draw(glow)
gd.ellipse([S * 0.22, S * 0.24, S * 0.82, S * 0.84], fill=(34, 210, 255, 110))
glow = glow.filter(ImageFilter.GaussianBlur(int(S * 0.055)))
img.alpha_composite(glow)

# bomb body
bx, by, br = S * 0.51, S * 0.585, S * 0.255
# rim light
d.ellipse([bx - br - S * 0.012, by - br - S * 0.012, bx + br + S * 0.012, by + br + S * 0.012], fill=(64, 208, 244, 255))
d.ellipse([bx - br, by - br, bx + br, by + br], fill=(13, 20, 32, 255))
# body shading
d.ellipse([bx - br * 0.92, by - br * 0.92, bx + br * 0.92, by + br * 0.92], fill=(19, 29, 44, 255))
d.ellipse([bx - br * 0.58, by - br * 0.62, bx + br * 0.48, by + br * 0.35], fill=(30, 45, 65, 255))
# highlight
d.ellipse([bx - br * 0.55, by - br * 0.62, bx - br * 0.12, by - br * 0.22], fill=(178, 233, 250, 205))
# bottom shadow
d.ellipse([bx - br * 0.55, by + br * 0.38, bx + br * 0.55, by + br * 0.78], fill=(7, 11, 18, 255))

# collar and fuse
collar = [bx + br * 0.24, by - br * 0.82, bx + br * 0.62, by - br * 0.46]
d.rounded_rectangle(collar, radius=int(S * 0.025), fill=(78, 106, 128, 255))
d.rounded_rectangle([collar[0] + 7, collar[1] + 7, collar[2] - 7, collar[3] - 7], radius=int(S * 0.018), fill=(32, 47, 64, 255))

fuse_pts = []
for i in range(0, 41):
    t = i / 40
    x = bx + br * (0.50 + 0.52 * t) + math.sin(t * math.pi * 1.25) * S * 0.045
    y = by - br * (0.70 + 0.82 * t) - t * S * 0.04
    fuse_pts.append((x, y))
d.line(fuse_pts, fill=(255, 158, 64, 255), width=int(S * 0.038), joint="curve")
d.line(fuse_pts, fill=(255, 222, 150, 255), width=int(S * 0.014), joint="curve")

# spark
sx, sy = fuse_pts[-1]
for ang in range(0, 360, 45):
    a = math.radians(ang)
    r0, r1 = S * 0.024, S * 0.075 if ang % 90 == 0 else S * 0.052
    d.line([sx + math.cos(a) * r0, sy + math.sin(a) * r0, sx + math.cos(a) * r1, sy + math.sin(a) * r1],
           fill=(255, 226, 140, 255), width=int(S * 0.022))
d.ellipse([sx - S * 0.042, sy - S * 0.042, sx + S * 0.042, sy + S * 0.042], fill=(255, 250, 214, 255))
d.ellipse([sx - S * 0.022, sy - S * 0.022, sx + S * 0.022, sy + S * 0.022], fill=(255, 183, 72, 255))

# small embers
for ex, ey, er in [(bx - br * 1.05, by + br * 0.55, 0.018), (bx + br * 0.92, by + br * 0.15, 0.012), (bx - br * 0.15, by - br * 1.18, 0.010)]:
    d.ellipse([bx + ex * S - er * S, by + ey * S - er * S, bx + ex * S + er * S, by + ey * S + er * S],
              fill=(94, 231, 255, 220))

icon = img.resize((1024, 1024), Image.LANCZOS)
icon.save(os.path.join(DESKTOP, "icon.png"))
icon.save(os.path.join(DESKTOP, "icon.ico"), sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
print("icon written:", os.path.join(DESKTOP, "icon.png"), os.path.join(DESKTOP, "icon.ico"))
