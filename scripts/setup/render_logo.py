from pathlib import Path

from PIL import Image


ROOT = Path(__file__).resolve().parents[2]
SOURCE = ROOT / "public" / "brand" / "unite-mark-transparent.png"
WIDTH = 28
HEIGHT = 9
PIXEL_HEIGHT = HEIGHT * 2

image = Image.open(SOURCE).convert("RGBA")
bounds = image.getchannel("A").getbbox()
if bounds is None:
    raise SystemExit(f"No visible logo mark found in {SOURCE}")

resampling = getattr(Image, "Resampling", Image)
alpha = image.crop(bounds).getchannel("A").resize(
    (WIDTH, PIXEL_HEIGHT),
    resampling.LANCZOS,
)
mask = alpha.point(lambda value: 255 if value >= 128 else 0)
blocks = {
    (False, False): " ",
    (True, False): "▀",
    (False, True): "▄",
    (True, True): "█",
}

print("LOGO_ROWS=(")
for row in range(HEIGHT):
    cells = []
    for column in range(WIDTH):
        top = mask.getpixel((column, row * 2)) > 0
        bottom = mask.getpixel((column, row * 2 + 1)) > 0
        cells.append(blocks[(top, bottom)])
    print("  '" + "".join(cells) + "'")
print(")")
