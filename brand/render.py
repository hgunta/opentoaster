"""Renders every OpenToaster icon PNG from brand/toaster.svg.

Needs google-chrome (headless) and Pillow: python3 brand/render.py
"""
import pathlib, subprocess, tempfile
from PIL import Image

ROOT = pathlib.Path(__file__).resolve().parent.parent
SVG = (ROOT / "brand" / "toaster.svg").read_text()
FULL = "0 0 32 32"
TIGHT = "2.6 0.4 29 29"  # small sizes: crop the padding so the toaster fills the icon

OUTPUTS = [
    ("extension/icons/icon16.png", 16, TIGHT),
    ("extension/icons/icon32.png", 32, TIGHT),
    ("extension/icons/icon48.png", 48, FULL),
    ("extension/icons/icon128.png", 128, FULL),
    ("widget/assets/tray.png", 32, TIGHT),
    ("widget/assets/icon.png", 512, FULL),
    ("store/assets/logo-300.png", 300, FULL),
]
RENDER = 1024


def render(view_box, out):
    svg = SVG.replace(f'viewBox="{FULL}"', f'viewBox="{view_box}" width="{RENDER}" height="{RENDER}"')
    with tempfile.TemporaryDirectory() as tmp:
        page = pathlib.Path(tmp, "icon.html")
        page.write_text(f"<style>html,body{{margin:0;background:transparent}}svg{{display:block}}</style>{svg}")
        subprocess.run(
            ["google-chrome", "--headless=new", "--disable-gpu", "--hide-scrollbars",
             "--default-background-color=00000000", f"--window-size={RENDER},{RENDER}",
             f"--screenshot={out}", page.as_uri()],
            check=True, capture_output=True)


with tempfile.TemporaryDirectory() as tmp:
    big = {}
    for vb in {vb for _, _, vb in OUTPUTS}:
        big[vb] = pathlib.Path(tmp, f"{len(big)}.png")
        render(vb, big[vb])
    for rel, size, vb in OUTPUTS:
        Image.open(big[vb]).convert("RGBA").resize((size, size), Image.LANCZOS).save(ROOT / rel, optimize=True)
        print(rel, size)
