"""Build ../icon.icns from icon-1024.png, the finished icon on its transparent macOS canvas.
Run: uv run --with pillow python build.py

../icon.ico (Windows: the exe, Start menu, taskbar and Explorer icon) is the full-bleed art at every size the shell
asks for, BMP below 256 px and PNG at 256: magick art-512.png -define icon:auto-resize=256,128,96,64,48,40,32,24,20,16 ../icon.ico

linux/<size>.png (Linux hicolor icon theme sizes below 512; 512x512 uses art-512.png directly) is the full-bleed art
downscaled with Lanczos."""
import os, subprocess, tempfile
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
MAC_ICON = Image.open(os.path.join(HERE, "icon-1024.png")).convert("RGBA")
ART = Image.open(os.path.join(HERE, "art-512.png")).convert("RGBA")


slots = {"16x16": 16, "16x16@2x": 32, "32x32": 32, "32x32@2x": 64, "128x128": 128, "128x128@2x": 256,
         "256x256": 256, "256x256@2x": 512, "512x512": 512, "512x512@2x": 1024}
with tempfile.TemporaryDirectory() as t:
    d = os.path.join(t, "icon.iconset")
    os.mkdir(d)
    for name, s in slots.items():
        MAC_ICON.resize((s, s), Image.Resampling.LANCZOS).save(os.path.join(d, f"icon_{name}.png"))
    subprocess.run(["iconutil", "-c", "icns", d, "-o", os.path.join(HERE, "..", "icon.icns")], check=True)
linux_dir = os.path.join(HERE, "linux")
os.makedirs(linux_dir, exist_ok=True)
for s in (16, 22, 24, 32, 48, 64, 128, 256):
    ART.resize((s, s), Image.LANCZOS).save(os.path.join(linux_dir, f"{s}.png"), optimize=True)
