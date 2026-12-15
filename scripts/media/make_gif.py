#!/usr/bin/env python3
"""Encode a JSON manifest of PNG frames + durations into an optimized crisp GIF."""
import json
import sys
from pathlib import Path
from PIL import Image


def main():
    manifest_path = Path(sys.argv[1])
    out_gif = Path(sys.argv[2])
    max_width = int(sys.argv[3]) if len(sys.argv) > 3 else 960

    entries = json.loads(manifest_path.read_text(encoding="utf-8"))
    if not entries:
        raise SystemExit("No frames in manifest")

    images = []
    durations = []
    first = Image.open(entries[0]["path"]).convert("RGB")
    target_w = min(first.width, max_width)
    target_h = max(1, int(round(first.height * (target_w / first.width))))

    for entry in entries:
        img = Image.open(entry["path"]).convert("RGB")
        scale = min(target_w / img.width, target_h / img.height)
        nw = max(1, int(round(img.width * scale)))
        nh = max(1, int(round(img.height * scale)))
        resized = img.resize((nw, nh), Image.LANCZOS)
        canvas = Image.new("RGB", (target_w, target_h), (1, 22, 39))
        canvas.paste(resized, ((target_w - nw) // 2, (target_h - nh) // 2))
        pal = canvas.convert("P", palette=Image.ADAPTIVE, colors=256)
        images.append(pal)
        durations.append(max(40, int(entry["durationMs"])))

    out_gif.parent.mkdir(parents=True, exist_ok=True)
    images[0].save(
        out_gif,
        save_all=True,
        append_images=images[1:],
        duration=durations,
        loop=0,
        optimize=True,
    )
    print(f"Wrote GIF {out_gif} ({len(images)} frames, {out_gif.stat().st_size // 1024} KB)")


if __name__ == "__main__":
    main()
