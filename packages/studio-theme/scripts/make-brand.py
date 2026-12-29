"""Makes the sized logo files in ../brand from the 2048 px masters.
Run: python -I make-brand.py   (needs Pillow). Lanczos resize, transparency kept."""
from pathlib import Path
from PIL import Image

BRAND = Path(__file__).resolve().parent.parent / "brand"
SIZES = {
    "ur-retouch": (1024, 256, 180, 64),
    "ur-panel": (256, 64),
}

for name, sizes in SIZES.items():
    with Image.open(BRAND / f"{name}.png") as master:
        master = master.convert("RGBA")
        for side in sizes:
            master.resize((side, side), Image.Resampling.LANCZOS).save(BRAND / f"{name}-{side}.png", optimize=True)
            print(f"{name}-{side}.png")
