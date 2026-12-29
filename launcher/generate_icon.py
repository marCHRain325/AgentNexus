"""Generate crisp multi-resolution Windows .ico and .png icon for AgentNexus."""
from __future__ import annotations

import math
from pathlib import Path
from PIL import Image, ImageDraw

PROJECT_ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = PROJECT_ROOT / "data"
ICON_ICO = DATA_DIR / "agentnexus.ico"
ICON_PNG = DATA_DIR / "agentnexus.png"


def generate_icon() -> Path:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    size = 512
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)

    # Rounded obsidian-indigo background with subtle radial feel
    pad = 24
    radius = 112
    draw.rounded_rectangle([pad, pad, size - pad, size - pad], radius=radius, fill=(13, 20, 36, 255))
    draw.rounded_rectangle(
        [pad + 6, pad + 6, size - pad - 6, size - pad - 6],
        radius=radius - 4,
        outline=(56, 189, 248, 95),
        width=6,
    )

    cx, cy = size // 2, size // 2

    # Outer orbital ring
    outer_r = 152
    draw.ellipse(
        [cx - outer_r, cy - outer_r, cx + outer_r, cy + outer_r],
        outline=(99, 102, 241, 180),
        width=12,
    )

    # Connecting spokes to 4 AI ecosystem nodes
    nodes = [
        (0, (56, 189, 248, 255)),     # Sky (Antigravity)
        (90, (16, 185, 129, 255)),    # Emerald (Codex)
        (180, (245, 158, 11, 255)),   # Amber (Claude)
        (270, (167, 139, 250, 255)),  # Purple (OpenClaw)
    ]
    for deg, color in nodes:
        rad = math.radians(deg - 90)
        nx = int(cx + outer_r * math.cos(rad))
        ny = int(cy + outer_r * math.sin(rad))
        draw.line([(cx, cy), (nx, ny)], fill=(148, 163, 184, 110), width=8)
        nr = 28
        draw.ellipse([nx - nr, ny - nr, nx + nr, ny + nr], fill=color, outline=(13, 20, 36, 255), width=6)

    # Central glowing nexus core
    core_outer = 68
    draw.ellipse(
        [cx - core_outer, cy - core_outer, cx + core_outer, cy + core_outer],
        fill=(56, 189, 248, 55),
    )
    core_r = 46
    draw.ellipse(
        [cx - core_r, cy - core_r, cx + core_r, cy + core_r],
        fill=(56, 189, 248, 255),
        outline=(241, 245, 249, 230),
        width=6,
    )
    inner_r = 18
    draw.ellipse([cx - inner_r, cy - inner_r, cx + inner_r, cy + inner_r], fill=(241, 245, 249, 255))

    img.save(ICON_PNG, format="PNG")
    img.save(
        ICON_ICO,
        format="ICO",
        sizes=[(256, 256), (128, 128), (64, 64), (48, 48), (32, 32), (16, 16)],
    )
    return ICON_ICO


if __name__ == "__main__":
    p = generate_icon()
    print(f"Generated icon: {p}")
