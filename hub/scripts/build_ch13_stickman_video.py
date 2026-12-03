import concurrent.futures
import json
import math
import os
import subprocess
import sys
import tempfile
import textwrap
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
SCRATCH_DIR = r"C:\Users\plakk\.gemini\antigravity\brain\2ff13de2-4a0c-4c32-8ec9-69a6251b3cef\scratch\ch13_tts"
PREVIEW_DIR = r"C:\Users\plakk\.gemini\antigravity\brain\2ff13de2-4a0c-4c32-8ec9-69a6251b3cef\scratch\ch13_previews"
TIMELINE_PATH = os.path.join(SCRATCH_DIR, "ch13_timeline.json")
OUT_VIDEO_DIR = os.path.join(ROOT, "hub", "video", "chapters")
OUT_MP4 = os.path.join(OUT_VIDEO_DIR, "ch13.mp4")

RENDER_FPS = 24

FFMPEG_BIN = r"C:\Users\plakk\.gemini\antigravity\bin\ffmpeg.exe"
if not os.path.exists(FFMPEG_BIN):
    FFMPEG_BIN = "ffmpeg"

# Render at 1.5x supersampled resolution (1920x1080) and downscale LANCZOS to 1280x720 for ultra-clean ink edges
OUT_W, OUT_H = 1280, 720
SCALE = 1.5
CAN_W, CAN_H = int(OUT_W * SCALE), int(OUT_H * SCALE)

# Color Palette
BG_PAPER = (250, 248, 242)
DOT_GRID = (205, 213, 225)
INK = (26, 36, 54)
INK_MUTED = (71, 85, 105)
INK_LIGHT = (148, 163, 184)
WHITE = (255, 255, 255)

BLUE = (37, 99, 235)
BLUE_SOFT = (219, 234, 254)
BLUE_BORDER = (147, 197, 253)

EMERALD = (5, 150, 105)
EMERALD_SOFT = (209, 250, 229)
EMERALD_BORDER = (110, 231, 183)

ROSE = (225, 29, 72)
ROSE_SOFT = (255, 228, 230)
ROSE_BORDER = (253, 164, 175)

AMBER = (217, 119, 6)
AMBER_SOFT = (254, 243, 199)
AMBER_BORDER = (252, 211, 77)

INDIGO = (79, 70, 229)
INDIGO_SOFT = (224, 231, 255)
INDIGO_BORDER = (165, 180, 252)

SCENE_TITLES = [
    "01 · Why Financials Aren't Enough (FPIs vs NFPIs)",
    "02 · NFPI Domains & Kaplan-Norton Balanced Scorecard",
    "03 · Balanced Scorecard Exam Critique (Pros vs Cons)",
    "04 · BSC Implementation & Fitzgerald-Moon Building Blocks",
    "05 · Building Block: 6 Dimensions (Results vs Drivers)",
    "06 · Lynch & Cross Performance Pyramid (4 Levels)",
    "07 · Pyramid Critique & Golden APM Exam Blueprint",
]

_FONTS = {}


def font(name: str, pt: int) -> ImageFont.FreeTypeFont:
    key = (name, pt)
    if key in _FONTS:
        return _FONTS[key]
    px = max(10, int(round(pt * SCALE)))
    candidates = {
        "ink": [r"C:\Windows\Fonts\Inkfree.ttf", r"C:\Windows\Fonts\segoepr.ttf", r"C:\Windows\Fonts\arialbd.ttf"],
        "hand": [r"C:\Windows\Fonts\segoepr.ttf", r"C:\Windows\Fonts\Inkfree.ttf", r"C:\Windows\Fonts\arial.ttf"],
        "bold": [r"C:\Windows\Fonts\calibrib.ttf", r"C:\Windows\Fonts\arialbd.ttf"],
        "reg": [r"C:\Windows\Fonts\calibri.ttf", r"C:\Windows\Fonts\arial.ttf"],
    }[name]
    for path in candidates:
        if os.path.exists(path):
            f = ImageFont.truetype(path, px)
            _FONTS[key] = f
            return f
    f = ImageFont.load_default()
    _FONTS[key] = f
    return f


def S(v: float) -> float:
    return v * SCALE


def Si(v: float) -> int:
    return int(round(v * SCALE))


def clamp(v: float, lo: float = 0.0, hi: float = 1.0) -> float:
    return max(lo, min(hi, v))


def ease_out(p: float) -> float:
    p = clamp(p)
    return 1.0 - (1.0 - p) ** 3


def sub_prog(p: float, start: float, span: float = 0.12) -> float:
    return ease_out((p - start) / max(0.01, span))


def lerp(a: float, b: float, t: float) -> float:
    return a + (b - a) * t


def draw_line_p(draw: ImageDraw.ImageDraw, x1, y1, x2, y2, fill=INK, width=3.5, prog=1.0):
    if prog <= 0.01:
        return
    p = clamp(prog)
    ex = lerp(x1, x2, p)
    ey = lerp(y1, y2, p)
    draw.line([(S(x1), S(y1)), (S(ex), S(ey))], fill=fill, width=max(1, Si(width)), joint="curve")


def draw_arrow_p(draw: ImageDraw.ImageDraw, x1, y1, x2, y2, fill=INK, width=3.2, head=11, prog=1.0):
    if prog <= 0.02:
        return
    p = clamp(prog)
    ex = lerp(x1, x2, p)
    ey = lerp(y1, y2, p)
    draw.line([(S(x1), S(y1)), (S(ex), S(ey))], fill=fill, width=max(1, Si(width)))
    if p > 0.35:
        ang = math.atan2(y2 - y1, x2 - x1)
        a1 = ang + math.pi * 0.80
        a2 = ang - math.pi * 0.80
        hs = head * clamp((p - 0.35) / 0.35)
        pts = [
            (S(ex + hs * math.cos(a1)), S(ey + hs * math.sin(a1))),
            (S(ex), S(ey)),
            (S(ex + hs * math.cos(a2)), S(ey + hs * math.sin(a2))),
        ]
        draw.line(pts, fill=fill, width=max(1, Si(width)), joint="curve")


def draw_card(draw: ImageDraw.ImageDraw, x, y, w, h, fill=WHITE, outline=INK, stroke=2.6, radius=16, prog=1.0, active=False):
    if prog <= 0.02:
        return
    p = ease_out(prog)
    cx, cy = x + w / 2, y + h / 2
    cw, ch = w * (0.86 + 0.14 * p), h * (0.86 + 0.14 * p)
    x0, y0 = cx - cw / 2, cy - ch / 2
    x1, y1 = cx + cw / 2, cy + ch / 2
    # Subtle sketch drop shadow
    draw.rounded_rectangle([S(x0 + 4), S(y0 + 5), S(x1 + 4), S(y1 + 5)], radius=Si(radius), fill=(226, 232, 240))
    b_w = stroke + (1.4 if active else 0.0)
    draw.rounded_rectangle([S(x0), S(y0), S(x1), S(y1)], radius=Si(radius), fill=fill, outline=outline, width=max(1, Si(b_w)))


def draw_text(draw: ImageDraw.ImageDraw, x, y, text, fnt, fill=INK, anchor="lt", align="center"):
    if "\n" in text:
        draw.multiline_text((S(x), S(y)), text, font=fnt, fill=fill, anchor=anchor, align=align)
    else:
        draw.text((S(x), S(y)), text, font=fnt, fill=fill, anchor=anchor)


def draw_check_icon(draw: ImageDraw.ImageDraw, cx: float, cy: float, size: float = 8.0, color=EMERALD):
    pts = [
        (S(cx - size * 0.7), S(cy + size * 0.05)),
        (S(cx - size * 0.15), S(cy + size * 0.6)),
        (S(cx + size * 0.75), S(cy - size * 0.55)),
    ]
    draw.line(pts, fill=color, width=max(2, Si(3.0)), joint="curve")


def draw_cross_icon(draw: ImageDraw.ImageDraw, cx: float, cy: float, size: float = 6.5, color=ROSE):
    draw.line([(S(cx - size), S(cy - size)), (S(cx + size), S(cy + size))], fill=color, width=max(2, Si(2.8)))
    draw.line([(S(cx - size), S(cy + size)), (S(cx + size), S(cy - size))], fill=color, width=max(2, Si(2.8)))


def draw_wrapped(draw: ImageDraw.ImageDraw, x, y, text, fnt, width_chars=30, line_h=24, fill=INK, align="left"):
    lines = textwrap.wrap(text, width=width_chars)
    for i, ln in enumerate(lines):
        anc = "mt" if align == "center" else "lt"
        draw.text((S(x), S(y + i * line_h)), ln, font=fnt, fill=fill, anchor=anc)
    return len(lines)


def make_paper_backdrop() -> Image.Image:
    img = Image.new("RGB", (CAN_W, CAN_H), BG_PAPER)
    d = ImageDraw.Draw(img)
    # Faint dot-grid notebook texture
    for gx in range(36, OUT_W - 20, 28):
        for gy in range(96, OUT_H - 92, 28):
            d.ellipse([S(gx - 1.1), S(gy - 1.1), S(gx + 1.1), S(gy + 1.1)], fill=DOT_GRID)

    # Top header banner bar
    d.rounded_rectangle([S(24), S(16), S(OUT_W - 24), S(78)], radius=Si(18), fill=WHITE, outline=(203, 213, 225), width=Si(2.2))
    d.rounded_rectangle([S(36), S(27), S(116), S(67)], radius=Si(12), fill=BLUE_SOFT, outline=BLUE, width=Si(2))
    d.text((S(76), S(47)), "CH 13", font=font("bold", 18), fill=BLUE, anchor="mm")
    d.text((S(134), S(35)), "Non-Financial Performance Indicators (NFPIs)", font=font("bold", 20), fill=INK, anchor="lt")

    # Central whiteboard sketch frame
    d.rounded_rectangle([S(224), S(94), S(OUT_W - 224), S(586)], radius=Si(22), fill=WHITE, outline=(203, 213, 225), width=Si(2.6))
    return img


def draw_stickman(
    draw: ImageDraw.ImageDraw,
    cx: float,
    base_y: float,
    role: str,  # 'dan' | 'denitta'
    t: float,
    speaking: bool,
    lip_open: float,
    pose: str = "idle",
    board_target: tuple[float, float] = (640, 320),
):
    accent = BLUE if role == "dan" else EMERALD
    soft = BLUE_SOFT if role == "dan" else EMERALD_SOFT
    bob = math.sin(t * (3.6 if speaking else 2.0) + (0.0 if role == "dan" else 1.4)) * (3.5 if speaking else 2.0)
    blink = (t % 4.1) > 3.96

    # Ground shadow & active spotlight halo
    if speaking:
        draw.ellipse([S(cx - 54), S(base_y - 12), S(cx + 54), S(base_y + 12)], fill=soft, outline=accent, width=Si(2))
    else:
        draw.ellipse([S(cx - 40), S(base_y - 7), S(cx + 40), S(base_y + 7)], fill=(226, 232, 240))

    # Skeleton coordinates
    hip_x, hip_y = cx, base_y - 72 + bob * 0.4
    sh_x, sh_y = cx + (4 if role == "dan" else -4) * (1 if speaking else 0.4), base_y - 144 + bob
    head_cx, head_cy = sh_x, sh_y - 38
    head_r = 30

    # Legs
    knee_spread = 22
    draw_line_p(draw, hip_x, hip_y, cx - 18, base_y - 34, fill=INK, width=4.6)
    draw_line_p(draw, cx - 18, base_y - 34, cx - knee_spread, base_y, fill=INK, width=4.6)
    draw_line_p(draw, hip_x, hip_y, cx + 18, base_y - 34, fill=INK, width=4.6)
    draw_line_p(draw, cx + 18, base_y - 34, cx + knee_spread, base_y, fill=INK, width=4.6)
    # Shoes
    draw.ellipse([S(cx - knee_spread - 9), S(base_y - 5), S(cx - knee_spread + 10), S(base_y + 5)], fill=accent)
    draw.ellipse([S(cx + knee_spread - 10), S(base_y - 5), S(cx + knee_spread + 9), S(base_y + 5)], fill=accent)

    # Torso
    draw_line_p(draw, hip_x, hip_y, sh_x, sh_y, fill=INK, width=5.2)

    # Role signature outfit touch on stick torso
    if role == "dan":
        # Stylish blue necktie!
        tie = [(S(sh_x), S(sh_y + 6)), (S(sh_x - 6), S(sh_y + 34)), (S(sh_x), S(sh_y + 44)), (S(sh_x + 6), S(sh_y + 34))]
        draw.polygon(tie, fill=BLUE, outline=INK)
    else:
        # Emerald tutor scarf / collar accent
        draw.polygon([(S(sh_x - 10), S(sh_y + 4)), (S(sh_x + 10), S(sh_y + 4)), (S(sh_x + 4), S(sh_y + 32)), (S(sh_x - 4), S(sh_y + 32))], fill=EMERALD, outline=INK)

    # Arms + gesture animations
    gest = math.sin(t * 4.5) * 9 if speaking else math.sin(t * 1.8) * 3
    if role == "dan":
        # Left arm (outer)
        if pose == "celebrate":
            draw_line_p(draw, sh_x, sh_y + 8, sh_x - 36, sh_y - 16 + gest * 0.5, fill=INK, width=4.2)
            draw_line_p(draw, sh_x - 36, sh_y - 16 + gest * 0.5, sh_x - 50, sh_y - 52 + gest, fill=INK, width=4.2)
        else:
            draw_line_p(draw, sh_x, sh_y + 8, sh_x - 28, sh_y + 28, fill=INK, width=4.2)
            draw_line_p(draw, sh_x - 28, sh_y + 28, sh_x - 16, sh_y + 54, fill=INK, width=4.2)

        # Right arm (toward board or questioning)
        if pose == "point_board":
            hx = sh_x + 74
            hy = sh_y + 2 + gest * 0.7
            draw_line_p(draw, sh_x, sh_y + 8, sh_x + 38, sh_y + 16, fill=INK, width=4.2)
            draw_line_p(draw, sh_x + 38, sh_y + 16, hx, hy, fill=INK, width=4.2)
            draw.ellipse([S(hx - 5), S(hy - 5), S(hx + 5), S(hy + 5)], fill=BLUE_SOFT, outline=INK, width=Si(2))
        elif pose == "ask":
            hx = sh_x + 56
            hy = sh_y - 26 + gest * 0.8
            draw_line_p(draw, sh_x, sh_y + 8, sh_x + 32, sh_y - 2, fill=INK, width=4.2)
            draw_line_p(draw, sh_x + 32, sh_y - 2, hx, hy, fill=INK, width=4.2)
            draw.ellipse([S(hx - 5), S(hy - 5), S(hx + 5), S(hy + 5)], fill=BLUE_SOFT, outline=INK, width=Si(2))
        elif pose == "celebrate":
            draw_line_p(draw, sh_x, sh_y + 8, sh_x + 36, sh_y - 16 - gest * 0.5, fill=INK, width=4.2)
            draw_line_p(draw, sh_x + 36, sh_y - 16 - gest * 0.5, sh_x + 50, sh_y - 52 - gest, fill=INK, width=4.2)
        else:
            # Thinking / listening hand near chin
            draw_line_p(draw, sh_x, sh_y + 8, sh_x + 28, sh_y + 20, fill=INK, width=4.2)
            draw_line_p(draw, sh_x + 28, sh_y + 20, sh_x + 14, sh_y - 8, fill=INK, width=4.2)
    else:
        # Denitta (right side of stage): Left arm points to board with tutor rod!
        if pose == "celebrate":
            draw_line_p(draw, sh_x, sh_y + 8, sh_x - 38, sh_y - 18 + gest * 0.5, fill=INK, width=4.2)
            draw_line_p(draw, sh_x - 38, sh_y - 18 + gest * 0.5, sh_x - 52, sh_y - 52 + gest, fill=INK, width=4.2)
            draw_line_p(draw, sh_x, sh_y + 8, sh_x + 36, sh_y - 16 - gest * 0.5, fill=INK, width=4.2)
            draw_line_p(draw, sh_x + 36, sh_y - 16 - gest * 0.5, sh_x + 48, sh_y - 50 - gest, fill=INK, width=4.2)
        else:
            # Pointer arm aimed toward board_target
            hx = sh_x - 66
            hy = sh_y + (2 if speaking else 26) + gest * 0.6
            draw_line_p(draw, sh_x, sh_y + 8, sh_x - 34, sh_y + 18, fill=INK, width=4.2)
            draw_line_p(draw, sh_x - 34, sh_y + 18, hx, hy, fill=INK, width=4.2)
            if speaking:
                # Wooden/emerald pointer stick reaching edge of whiteboard
                tx = max(955, min(1050, board_target[0]))
                ty = max(140, min(520, board_target[1]))
                # Point gracefully toward board frame
                ang = math.atan2(ty - hy, tx - hx)
                rod_end_x = hx + math.cos(ang) * 95
                rod_end_y = hy + math.sin(ang) * 95
                draw_line_p(draw, hx, hy, rod_end_x, rod_end_y, fill=EMERALD, width=3.0)
                draw.ellipse([S(rod_end_x - 4), S(rod_end_y - 4), S(rod_end_x + 4), S(rod_end_y + 4)], fill=AMBER)
            draw.ellipse([S(hx - 5), S(hy - 5), S(hx + 5), S(hy + 5)], fill=EMERALD_SOFT, outline=INK, width=Si(2))

            # Right outer hand
            rx = sh_x + 28
            ry = sh_y + (22 if not speaking else 6 - gest * 0.6)
            draw_line_p(draw, sh_x, sh_y + 8, sh_x + 26, sh_y + 28, fill=INK, width=4.2)
            draw_line_p(draw, sh_x + 26, sh_y + 28, rx, ry, fill=INK, width=4.2)

    # Head circle
    draw.ellipse([S(head_cx - head_r), S(head_cy - head_r), S(head_cx + head_r), S(head_cy + head_r)], fill=WHITE, outline=INK, width=Si(4.2))

    # Hair & Glasses
    if role == "dan":
        # Spiky hair tuft
        draw_line_p(draw, head_cx - 10, head_cy - head_r + 2, head_cx - 18, head_cy - head_r - 12, fill=INK, width=3.2)
        draw_line_p(draw, head_cx, head_cy - head_r, head_cx - 2, head_cy - head_r - 16, fill=INK, width=3.2)
        draw_line_p(draw, head_cx + 10, head_cy - head_r + 2, head_cx + 16, head_cy - head_r - 12, fill=INK, width=3.2)
        # Square glasses looking slightly right toward board
        gx_off = 4
        draw.rectangle([S(head_cx - 16 + gx_off), S(head_cy - 11), S(head_cx - 2 + gx_off), S(head_cy + 1)], outline=BLUE, width=Si(2.4))
        draw.rectangle([S(head_cx + 3 + gx_off), S(head_cy - 11), S(head_cx + 17 + gx_off), S(head_cy + 1)], outline=BLUE, width=Si(2.4))
        draw_line_p(draw, head_cx - 2 + gx_off, head_cy - 5, head_cx + 3 + gx_off, head_cy - 5, fill=BLUE, width=2.2)
        eye_xs = [head_cx - 9 + gx_off, head_cx + 10 + gx_off]
    else:
        # Bouncy ponytail on right back of head
        pony_sway = math.sin(t * 2.8) * 3
        draw.ellipse([S(head_cx + head_r - 4), S(head_cy - 22), S(head_cx + head_r + 16), S(head_cy - 4 + pony_sway)], fill=INK)
        draw.polygon([
            (S(head_cx + head_r + 4), S(head_cy - 14)),
            (S(head_cx + head_r + 24), S(head_cy + 8 + pony_sway)),
            (S(head_cx + head_r + 10), S(head_cy + 14 + pony_sway)),
        ], fill=INK)
        draw.ellipse([S(head_cx + head_r - 4), S(head_cy - 16), S(head_cx + head_r + 4), S(head_cy - 8)], fill=EMERALD)
        # Round glasses looking left toward board
        gx_off = -4
        draw.ellipse([S(head_cx - 17 + gx_off), S(head_cy - 12), S(head_cx - 3 + gx_off), S(head_cy + 2)], outline=EMERALD, width=Si(2.4))
        draw.ellipse([S(head_cx + 3 + gx_off), S(head_cy - 12), S(head_cx + 17 + gx_off), S(head_cy + 2)], outline=EMERALD, width=Si(2.4))
        draw_line_p(draw, head_cx - 3 + gx_off, head_cy - 5, head_cx + 3 + gx_off, head_cy - 5, fill=EMERALD, width=2.2)
        eye_xs = [head_cx - 10 + gx_off, head_cx + 10 + gx_off]

    # Eyes
    for ex in eye_xs:
        if blink:
            draw_line_p(draw, ex - 3, head_cy - 5, ex + 3, head_cy - 5, fill=INK, width=2.2)
        else:
            draw.ellipse([S(ex - 2.6), S(head_cy - 7.6), S(ex + 2.6), S(head_cy - 2.4)], fill=INK)

    # Lip-synced Mouth
    mx = head_cx + (3 if role == "dan" else -3)
    my = head_cy + 13
    if speaking and lip_open > 0.08:
        mw = 8 + lip_open * 5
        mh = 3 + lip_open * 9
        draw.ellipse([S(mx - mw), S(my - mh * 0.55), S(mx + mw), S(my + mh * 0.75)], fill=ROSE if lip_open > 0.45 else INK, outline=INK, width=Si(2.2))
    else:
        # Friendly closed smile arc
        draw.arc([S(mx - 9), S(my - 6), S(mx + 9), S(my + 6)], start=20, end=160, fill=INK, width=Si(2.4))

    # Name badge pill under feet
    pill_fill = accent if speaking else soft
    pill_txt = WHITE if speaking else accent
    draw.rounded_rectangle([S(cx - 56), S(base_y + 14), S(cx + 56), S(base_y + 44)], radius=Si(15), fill=pill_fill, outline=accent, width=Si(2))
    label = "DAN · Speaking" if (role == "dan" and speaking) else "DENITTA · Tutor" if (role == "denitta" and speaking) else ("DAN" if role == "dan" else "DENITTA")
    draw_text(draw, cx, base_y + 29, label, font("bold", 12 if speaking else 13), fill=pill_txt, anchor="mm")


def draw_mini_stickman(draw: ImageDraw.ImageDraw, cx, cy, scale=0.45, tint=BLUE, mood="happy", t=0.0, prop=None):
    r = 14 * scale
    hcy = cy - 32 * scale
    draw.ellipse([S(cx - r), S(hcy - r), S(cx + r), S(hcy + r)], fill=WHITE, outline=INK, width=max(1, Si(2.4)))
    # Cute mini eyes
    er = max(1.4, 2.0 * scale)
    draw.ellipse([S(cx - 4.5 * scale - er), S(hcy - 2 * scale - er), S(cx - 4.5 * scale + er), S(hcy - 2 * scale + er)], fill=INK)
    draw.ellipse([S(cx + 4.5 * scale - er), S(hcy - 2 * scale - er), S(cx + 4.5 * scale + er), S(hcy - 2 * scale + er)], fill=INK)
    draw_line_p(draw, cx, hcy + r, cx, cy + 6 * scale, fill=INK, width=2.4)
    draw_line_p(draw, cx, cy + 6 * scale, cx - 12 * scale, cy + 28 * scale, fill=INK, width=2.4)
    draw_line_p(draw, cx, cy + 6 * scale, cx + 12 * scale, cy + 28 * scale, fill=INK, width=2.4)
    if mood == "panic":
        wag = math.sin(t * 10) * 6 * scale
        draw_line_p(draw, cx, cy - 12 * scale, cx - 22 * scale, cy - 28 * scale + wag, fill=tint, width=2.4)
        draw_line_p(draw, cx, cy - 12 * scale, cx + 22 * scale, cy - 28 * scale - wag, fill=tint, width=2.4)
    elif mood == "run":
        draw_line_p(draw, cx, cy - 12 * scale, cx + 20 * scale, cy - 18 * scale, fill=INK, width=2.4)
        draw_line_p(draw, cx, cy - 12 * scale, cx - 18 * scale, cy - 4 * scale, fill=INK, width=2.4)
    else:
        draw_line_p(draw, cx, cy - 12 * scale, cx - 18 * scale, cy - 2 * scale, fill=INK, width=2.4)
        draw_line_p(draw, cx, cy - 12 * scale, cx + 18 * scale, cy - 22 * scale, fill=tint, width=2.4)

    if prop == "clock":
        px, py = cx + 24 * scale, cy - 26 * scale
        draw.ellipse([S(px - 10 * scale), S(py - 10 * scale), S(px + 10 * scale), S(py + 10 * scale)], fill=WHITE, outline=tint, width=Si(2.2))
        draw_line_p(draw, px, py, px, py - 6 * scale, fill=INK, width=2.0)
        draw_line_p(draw, px, py, px + 5 * scale, py + 2 * scale, fill=tint, width=2.0)
    elif prop == "star":
        px, py = cx + 24 * scale, cy - 26 * scale
        pts = []
        for k in range(10):
            ang = -math.pi / 2 + k * math.pi / 5
            rad = (12 if k % 2 == 0 else 5) * scale
            pts.append((S(px + rad * math.cos(ang)), S(py + rad * math.sin(ang))))
        draw.polygon(pts, fill=AMBER_SOFT, outline=AMBER)
    elif prop == "megaphone":
        px, py = cx + 18 * scale, cy - 22 * scale
        draw.polygon([(S(px), S(py)), (S(px + 20 * scale), S(py - 9 * scale)), (S(px + 20 * scale), S(py + 9 * scale))], fill=tint, outline=INK)


# ==================== SCENE ARTWORK RENDERERS ====================

def draw_scene_1(d: ImageDraw.ImageDraw, t: float, p: float):
    # FPIs vs NFPIs: Why Financials Alone Fail
    draw_card(d, 248, 110, 784, 58, fill=BLUE_SOFT, outline=BLUE, radius=14, prog=sub_prog(p, 0.0, 0.08))
    if sub_prog(p, 0.02, 0.08) > 0.2:
        draw_text(d, 640, 139, "Why Pure Financials Aren't Enough (FPIs vs NFPIs)", font("bold", 21), fill=BLUE, anchor="mm")

    # Left: stickman chasing short-term $ bonus
    p_left = sub_prog(p, 0.10, 0.14)
    if p_left > 0.05:
        draw_card(d, 252, 186, 300, 290, fill=AMBER_SOFT, outline=AMBER, radius=18, prog=p_left)
        draw_text(d, 402, 206, "The Pure FPI Trap", font("bold", 17), fill=AMBER, anchor="mt")
        draw_mini_stickman(d, 355, 296, scale=1.25, tint=AMBER, mood="run", t=t)
        # Money bag target right
        d.ellipse([S(430), S(254), S(495), S(308)], fill=WHITE, outline=AMBER, width=Si(2.4))
        draw_text(d, 462, 281, "$$ Now", font("bold", 15), fill=AMBER, anchor="mm")
        draw_text(d, 402, 368, "Chases quick ROI/ROCE bonus", font("bold", 14), fill=INK, anchor="mt")
        draw_text(d, 402, 392, "Skips R&D & training!", font("reg", 14), fill=INK_MUTED, anchor="mt")
        draw_card(d, 276, 424, 252, 38, fill=WHITE, outline=AMBER_BORDER, radius=10, prog=sub_prog(p, 0.25, 0.12))
        draw_text(d, 402, 443, "FPIs = Results of PAST actions", font("bold", 13), fill=INK, anchor="mm")

    # Right: 5 FPI Limitations sequentially popping in
    items = [
        (0.42, "1. Backward-looking", "Only reports past transactions"),
        (0.50, "2. Short-termism", "Managers delay future investment"),
        (0.58, "3. Manipulation", "Cost deferral / creative numbers"),
        (0.66, "4. Internal Focus", "Misses rivals & customers"),
        (0.74, "5. Not Whole Picture", "Ignores quality & innovation"),
    ]
    draw_text(d, 795, 192, "5 FPI Limitations (Exam List):", font("bold", 16), fill=ROSE, anchor="mt")
    for idx, (st, title, sub) in enumerate(items):
        pr = sub_prog(p, st, 0.08)
        if pr > 0.05:
            ry = 222 + idx * 52
            draw_card(d, 574, ry, 440, 44, fill=ROSE_SOFT, outline=ROSE, stroke=2.0, radius=12, prog=pr)
            draw_text(d, 590, ry + 13, title, font("bold", 14), fill=ROSE, anchor="lt")
            draw_text(d, 1002, ry + 14, sub, font("reg", 13), fill=INK_MUTED, anchor="rt")

    # Bottom synthesis pill
    p_bot = sub_prog(p, 0.80, 0.10)
    if p_bot > 0.05:
        draw_card(d, 252, 494, 762, 74, fill=EMERALD_SOFT, outline=EMERALD, stroke=2.8, radius=16, prog=p_bot, active=True)
        draw_check_icon(d, 388, 518, size=8.5, color=EMERALD)
        draw_text(d, 643, 518, "SOLUTION: Combine FPIs + NFPIs Together", font("bold", 18), fill=EMERALD, anchor="mm")
        draw_text(d, 633, 546, "NFPIs reflect long-term viability and drive future financial performance!", font("reg", 14), fill=INK, anchor="mm")


def draw_scene_2(d: ImageDraw.ImageDraw, t: float, p: float):
    # Part A: NFPI 3 Business Areas (0.0 -> 0.44), Part B: Balanced Scorecard 4 Perspectives (0.44 -> 1.0)
    if p < 0.44:
        draw_card(d, 248, 110, 784, 56, fill=BLUE_SOFT, outline=BLUE, radius=14, prog=sub_prog(p, 0.0, 0.08))
        draw_text(d, 640, 138, "Key Business Areas Where NFPIs Drive Value", font("bold", 21), fill=BLUE, anchor="mm")

        cards = [
            (0.05, "1. Human Resources", BLUE_SOFT, BLUE, ["Time to fill vacancies", "Training & development", "Employee satisfaction"], "clock"),
            (0.16, "2. Product & Service Quality", EMERALD_SOFT, EMERALD, ["Incoming supply checks", "Completed output quality", "Customer NPS & repeats"], "star"),
            (0.27, "3. Brand & Profile", INDIGO_SOFT, INDIGO, ["Brand awareness level", "Customer brand loyalty", "Attracting new buyers"], "megaphone"),
        ]
        for idx, (st, title, bg, bd, pts, prop_name) in enumerate(cards):
            pr = sub_prog(p, st, 0.10)
            if pr > 0.05:
                cx = 256 + idx * 260
                draw_card(d, cx, 186, 246, 270, fill=bg, outline=bd, radius=18, prog=pr)
                draw_mini_stickman(d, cx + 116, 256, scale=0.92, tint=bd, mood="happy", t=t, prop=prop_name)
                draw_text(d, cx + 123, 304, title, font("bold", 16), fill=bd, anchor="mt")
                for bi, pt in enumerate(pts):
                    draw_text(d, cx + 20, 342 + bi * 32, f"• {pt}", font("reg", 14), fill=INK, anchor="lt")

        p_enter = sub_prog(p, 0.34, 0.08)
        if p_enter > 0.05:
            draw_card(d, 270, 482, 740, 74, fill=INDIGO_SOFT, outline=INDIGO, stroke=2.6, radius=16, prog=p_enter, active=True)
            draw_text(d, 640, 519, "Next Framework -> Kaplan & Norton's Balanced Scorecard", font("bold", 19), fill=INDIGO, anchor="mm")
    else:
        draw_card(d, 248, 108, 784, 50, fill=INDIGO_SOFT, outline=INDIGO, radius=14, prog=sub_prog(p, 0.44, 0.06))
        draw_text(d, 640, 133, "Kaplan & Norton's Balanced Scorecard (4 Perspectives)", font("bold", 20), fill=INDIGO, anchor="mm")

        # 4 Quadrants neatly spaced around central Vision & Strategy hub (zero box overlap!)
        quads = [
            (0.55, 256, 170, "FINANCIAL Perspective", '"How do we look to shareholders?"', "Focus: Growth, survival & cash", BLUE_SOFT, BLUE),
            (0.67, 660, 170, "CUSTOMER Perspective", '"How do customers see us?"', "Focus: Quality, speed, loyalty", EMERALD_SOFT, EMERALD),
            (0.79, 256, 404, "INTERNAL BUSINESS", '"What must we excel at?"', "Focus: Operational excellence & staff", AMBER_SOFT, AMBER),
            (0.89, 660, 404, "INNOVATION & LEARNING", '"Can we keep creating value?"', "Focus: Skills, R&D & future capability", INDIGO_SOFT, INDIGO),
        ]
        for qst, qx, qy, qt, qq, qf, bg, bd in quads:
            pr = sub_prog(p, qst, 0.09)
            active_now = qst <= p < (qst + 0.13)
            if pr > 0.04:
                draw_arrow_p(d, 640, 366, qx + 182, qy + 80, fill=bd, width=2.8, prog=pr)
                draw_card(d, qx, qy, 364, 158, fill=bg, outline=bd, radius=18, prog=pr, active=active_now)
                draw_text(d, qx + 182, qy + 20, qt, font("bold", 17), fill=bd, anchor="mt")
                draw_wrapped(d, qx + 182, qy + 52, qq, font("hand", 15), width_chars=30, line_h=21, fill=INK, align="center")
                draw_text(d, qx + 182, qy + 124, qf, font("reg", 13), fill=INK_MUTED, anchor="mt")

        # Center Vision & Strategy hub floating cleanly in the crosshair
        draw_card(d, 554, 336, 172, 60, fill=WHITE, outline=INK, stroke=3.0, radius=22, prog=sub_prog(p, 0.46, 0.08))
        draw_text(d, 640, 366, "VISION &\nSTRATEGY", font("bold", 15), fill=INK, anchor="mm", align="center")


def draw_scene_3(d: ImageDraw.ImageDraw, t: float, p: float):
    # Balanced Scorecard Exam Critique: Pros vs Cons
    draw_card(d, 248, 110, 784, 54, fill=INDIGO_SOFT, outline=INDIGO, radius=14, prog=sub_prog(p, 0.0, 0.08))
    draw_text(d, 640, 137, "Balanced Scorecard — APM Exam Critique (Pros vs Cons)", font("bold", 20), fill=INDIGO, anchor="mm")

    # Left Pros Card
    p_pro = sub_prog(p, 0.14, 0.12)
    draw_card(d, 250, 180, 378, 386, fill=EMERALD_SOFT, outline=EMERALD, radius=18, prog=p_pro, active=0.15 <= p < 0.48)
    draw_text(d, 439, 206, "ADVANTAGES", font("bold", 19), fill=EMERALD, anchor="mt")
    draw_check_icon(d, 520, 215, size=8.0, color=EMERALD)
    pros = [
        (0.18, "Mixes FPIs (past) + NFPIs (future)"),
        (0.24, "Harder to distort/manipulate"),
        (0.30, "Balances Internal + External views"),
        (0.36, "Flexible as strategy evolves"),
        (0.41, "'What gets measured gets done'"),
    ]
    for st, line in pros:
        pr = sub_prog(p, st, 0.08)
        if pr > 0.05:
            ry = 240 + pros.index((st, line)) * 58
            draw_card(d, 268, ry, 342, 46, fill=WHITE, outline=EMERALD_BORDER, stroke=2, radius=11, prog=pr)
            draw_check_icon(d, 286, ry + 23, size=6.5, color=EMERALD)
            draw_text(d, 304, ry + 23, line, font("bold", 14), fill=INK, anchor="lm")

    # Right Cons Card
    p_con = sub_prog(p, 0.45, 0.10)
    if p_con > 0.04:
        draw_card(d, 650, 180, 380, 386, fill=ROSE_SOFT, outline=ROSE, radius=18, prog=p_con, active=p >= 0.48)
        draw_text(d, 825, 206, "DISADVANTAGES", font("bold", 19), fill=ROSE, anchor="mt")
        draw_cross_icon(d, 916, 216, size=6.5, color=ROSE)
        draw_mini_stickman(d, 992, 222, scale=0.65, tint=ROSE, mood="panic", t=t)
        cons = [
            (0.48, "Information overload (too many KPIs)"),
            (0.56, "Conflicting measures across teams"),
            (0.64, "Qualitative data hard to process"),
            (0.72, "Needs senior leadership buy-in"),
            (0.82, "EXAM TRAP: Often omits ESG!"),
        ]
        for idx, (st, line) in enumerate(cons):
            pr = sub_prog(p, st, 0.08)
            if pr > 0.05:
                is_trap = idx == 4
                ry = 244 + idx * 58
                draw_card(d, 668, ry, 344, 46, fill=AMBER_SOFT if is_trap else WHITE, outline=ROSE if is_trap else ROSE_BORDER, stroke=2.4 if is_trap else 2.0, radius=11, prog=pr)
                if is_trap:
                    draw_text(d, 686, ry + 23, "!", font("bold", 17), fill=ROSE, anchor="mm")
                else:
                    draw_cross_icon(d, 686, ry + 23, size=5.5, color=ROSE)
                draw_text(d, 704, ry + 23, line, font("bold", 14), fill=ROSE if is_trap else INK, anchor="lm")


def draw_scene_4(d: ImageDraw.ImageDraw, t: float, p: float):
    # Implementing BSC (Dan 0..0.49) & Fitzgerald-Moon Building Blocks (Denitta 0.49..1.0)
    draw_card(d, 248, 108, 784, 52, fill=BLUE_SOFT if p < 0.49 else EMERALD_SOFT, outline=BLUE if p < 0.49 else EMERALD, radius=14, prog=1.0)
    title_txt = "4 Steps to Implement BSC   ->   Service Sector: Building Block Model"
    draw_text(d, 640, 134, title_txt, font("bold", 18), fill=BLUE if p < 0.49 else EMERALD, anchor="mm")

    # Left Column: 4 BSC Implementation Steps Staircase
    steps = [
        (0.04, "1. Explicit Strategy", "Draw Strategy Map"),
        (0.14, "2. Choose Measures", "Align & link KPIs"),
        (0.24, "3. Define & Refine", "Make BSC company language"),
        (0.34, "4. Deal with People", "Manage change & rewards"),
    ]
    draw_text(d, 412, 174, "Implementing BSC (4 Steps)", font("bold", 16), fill=BLUE, anchor="mt")
    for idx, (st, s_title, s_sub) in enumerate(steps):
        pr = sub_prog(p, st, 0.09)
        if pr > 0.05:
            y = 486 - idx * 80
            x = 256 + idx * 14
            draw_card(d, x, y, 310 - idx * 14, 66, fill=BLUE_SOFT, outline=BLUE, radius=12, prog=pr, active=(st <= p < st + 0.11))
            draw_text(d, x + 16, y + 18, s_title, font("bold", 15), fill=BLUE, anchor="lt")
            draw_text(d, x + 16, y + 42, s_sub, font("reg", 13), fill=INK_MUTED, anchor="lt")
    if p > 0.10:
        climb_step = min(3, int(clamp(p / 0.45) * 4))
        # Stand cleanly on top-right ledge of current step (feet above card top!)
        draw_mini_stickman(d, 524, 466 - climb_step * 80, scale=0.62, tint=BLUE, mood="happy", t=t)

    # Right Column: Fitzgerald & Moon's 3 Building Blocks
    if p > 0.44:
        draw_arrow_p(d, 566, 355, 608, 355, fill=EMERALD, width=3.4, prog=sub_prog(p, 0.45, 0.06))
        draw_text(d, 816, 174, "Fitzgerald & Moon (Services)", font("bold", 16), fill=EMERALD, anchor="mt")
        blocks = [
            (0.54, "STANDARDS (KPI Targets)", "Ownership · Achievability · Fairness", EMERALD_SOFT, EMERALD),
            (0.68, "REWARDS (Motivation)", "Clear (SMART) · Controllable · Desirable", AMBER_SOFT, AMBER),
            (0.82, "DIMENSIONS (6 CSFs)", "2 Results + 4 Upstream Determinants", INDIGO_SOFT, INDIGO),
        ]
        for idx, (st, b_t, b_s, bg, bd) in enumerate(blocks):
            pr = sub_prog(p, st, 0.12)
            if pr > 0.04:
                by = 212 + idx * 116
                draw_card(d, 616, by, 400, 96, fill=bg, outline=bd, stroke=2.8, radius=16, prog=pr, active=(st <= p < st + 0.16))
                draw_text(d, 816, by + 30, b_t, font("bold", 17), fill=bd, anchor="mm")
                draw_text(d, 816, by + 64, b_s, font("bold", 14), fill=INK, anchor="mm")


def draw_scene_5(d: ImageDraw.ImageDraw, t: float, p: float):
    # Building Block 6 Dimensions: Determinants (4) -> Results (2) + Service Critique
    draw_card(d, 248, 108, 784, 54, fill=INDIGO_SOFT, outline=INDIGO, radius=14, prog=sub_prog(p, 0.0, 0.08))
    draw_text(d, 640, 135, "Building Block Model: 6 Dimensions (Drivers -> Results)", font("bold", 20), fill=INDIGO, anchor="mm")

    # Left: 4 Upstream Determinants
    draw_text(d, 424, 176, "UPSTREAM DETERMINANTS (Drivers)", font("bold", 15), fill=BLUE, anchor="mt")
    dets = [
        (0.32, "3. Quality of Service", "Reliability, care, defect-free"),
        (0.40, "4. Flexibility", "Speed, spec & volume agility"),
        (0.48, "5. Resource Utilisation", "Capacity, staff/asset productivity"),
        (0.56, "6. Innovation", "New services & process design"),
    ]
    for idx, (st, title, sub) in enumerate(dets):
        pr = sub_prog(p, st, 0.09)
        if pr > 0.04:
            ry = 208 + idx * 66
            draw_card(d, 260, ry, 330, 56, fill=BLUE_SOFT, outline=BLUE, radius=13, prog=pr, active=(st <= p < st + 0.10))
            draw_text(d, 276, ry + 16, title, font("bold", 15), fill=BLUE, anchor="lt")
            draw_text(d, 276, ry + 36, sub, font("reg", 12), fill=INK_MUTED, anchor="lt")

    # Causal Drive Arrow in center
    draw_arrow_p(d, 598, 335, 658, 335, fill=EMERALD, width=4.0, head=14, prog=sub_prog(p, 0.16, 0.14))

    # Right: 2 Downstream Results
    draw_text(d, 840, 176, "DOWNSTREAM RESULTS (Outcomes)", font("bold", 15), fill=EMERALD, anchor="mt")
    res_cards = [
        (0.18, "1. Financial Performance", "Profitability, liquidity, ROCE, cash flow"),
        (0.25, "2. Competitiveness", "Market share, sales growth, repeat orders"),
    ]
    for idx, (st, title, sub) in enumerate(res_cards):
        pr = sub_prog(p, st, 0.10)
        if pr > 0.04:
            ry = 226 + idx * 110
            draw_card(d, 666, ry, 350, 92, fill=EMERALD_SOFT, outline=EMERALD, radius=15, prog=pr, active=(st <= p < st + 0.10))
            draw_text(d, 841, ry + 32, title, font("bold", 17), fill=EMERALD, anchor="mm")
            draw_text(d, 841, ry + 64, sub, font("reg", 13), fill=INK, anchor="mm")

    # Bottom Pro vs Con Bar
    p_eval = sub_prog(p, 0.68, 0.12)
    if p_eval > 0.04:
        draw_card(d, 260, 488, 370, 74, fill=EMERALD_SOFT, outline=EMERALD, radius=14, prog=p_eval)
        draw_check_icon(d, 316, 513, size=6.8, color=EMERALD)
        draw_text(d, 456, 513, "Tailor-made for Service Sector", font("bold", 15), fill=EMERALD, anchor="mm")
        draw_text(d, 445, 540, "Clear controllable motivation!", font("reg", 13), fill=INK, anchor="mm")

        draw_card(d, 650, 488, 366, 74, fill=ROSE_SOFT, outline=ROSE, radius=14, prog=sub_prog(p, 0.78, 0.12))
        draw_cross_icon(d, 704, 513, size=5.5, color=ROSE)
        draw_text(d, 843, 513, "No Explicit Vision/Mission Link", font("bold", 15), fill=ROSE, anchor="mm")
        draw_text(d, 833, 540, "Less suited to pure manufacturing", font("reg", 13), fill=INK, anchor="mm")


def draw_scene_6(d: ImageDraw.ImageDraw, t: float, p: float):
    # Lynch & Cross Performance Pyramid (4 Tiers)
    draw_card(d, 248, 108, 784, 52, fill=INDIGO_SOFT, outline=INDIGO, radius=14, prog=sub_prog(p, 0.0, 0.08))
    draw_text(d, 640, 134, "Lynch & Cross' Performance Pyramid (4 Organisational Levels)", font("bold", 19), fill=INDIGO, anchor="mm")

    # Outer slanted triangle silhouette linking pyramid slope
    if p > 0.15:
        draw_line_p(d, 640, 174, 290, 558, fill=INDIGO_BORDER, width=2.8, prog=sub_prog(p, 0.12, 0.25))
        draw_line_p(d, 640, 174, 990, 558, fill=INDIGO_BORDER, width=2.8, prog=sub_prog(p, 0.12, 0.25))

    # Pyramid Tiers from Level 1 (top) to Level 4 (bottom)
    tiers = [
        (0.18, 184, 214, 76, "LEVEL 1 · Vision", "Corporate strategy apex", INDIGO_SOFT, INDIGO),
        (0.32, 272, 376, 80, "LEVEL 2 · Divisions / SBUs", "Market   |   Financial", BLUE_SOFT, BLUE),
        (0.46, 364, 536, 84, "LEVEL 3 · Operating Systems", "Customer Sat. · Flexibility · Productivity", EMERALD_SOFT, EMERALD),
        (0.60, 460, 686, 88, "LEVEL 4 · Departments (Daily Ops)", "Quality   ·   Delivery   ·   Cycle Time   ·   Waste", AMBER_SOFT, AMBER),
    ]
    for st, ty, tw, th, t_lbl, t_sub, bg, bd in tiers:
        pr = sub_prog(p, st, 0.12)
        if pr > 0.04:
            tx = 640 - tw / 2
            draw_card(d, tx, ty, tw, th, fill=bg, outline=bd, stroke=2.6, radius=14, prog=pr, active=(st <= p < st + 0.16))
            draw_text(d, 640, ty + th * 0.34, t_lbl, font("bold", 16), fill=bd, anchor="mm")
            draw_text(d, 640, ty + th * 0.70, t_sub, font("bold", 14), fill=INK, anchor="mm")

    # Left & Right side arrows positioned cleanly outside the cards
    p_sides = sub_prog(p, 0.72, 0.14)
    if p_sides > 0.05:
        draw_arrow_p(d, 300, 442, 300, 344, fill=BLUE, width=3.2, prog=p_sides)
        draw_card(d, 238, 260, 126, 68, fill=WHITE, outline=BLUE, radius=12, prog=p_sides)
        draw_text(d, 301, 294, "EXTERNAL\nEffectiveness", font("bold", 13), fill=BLUE, anchor="mm", align="center")

        draw_arrow_p(d, 980, 442, 980, 344, fill=EMERALD, width=3.2, prog=p_sides)
        draw_card(d, 916, 260, 126, 68, fill=WHITE, outline=EMERALD, radius=12, prog=p_sides)
        draw_text(d, 979, 294, "INTERNAL\nEfficiency", font("bold", 13), fill=EMERALD, anchor="mm", align="center")


def draw_scene_7(d: ImageDraw.ImageDraw, t: float, p: float):
    # Pyramid Pros/Cons + Golden Exam Takeaway
    draw_card(d, 248, 108, 784, 54, fill=EMERALD_SOFT, outline=EMERALD, radius=14, prog=sub_prog(p, 0.0, 0.08))
    draw_text(d, 640, 135, "Performance Pyramid Critique & Golden Exam Takeaway", font("bold", 20), fill=EMERALD, anchor="mm")

    # Top row: Pyramid Pros vs Cons
    p_top = sub_prog(p, 0.04, 0.14)
    draw_card(d, 258, 178, 372, 126, fill=BLUE_SOFT, outline=BLUE, radius=16, prog=p_top)
    draw_text(d, 434, 200, "Pyramid Strengths", font("bold", 16), fill=BLUE, anchor="mt")
    draw_check_icon(d, 514, 209, size=6.5, color=EMERALD)
    draw_text(d, 274, 232, "• Process-focused across units", font("reg", 14), fill=INK, anchor="lt")
    draw_text(d, 274, 258, "• Horizontal & vertical links", font("reg", 14), fill=INK, anchor="lt")

    draw_card(d, 650, 178, 366, 126, fill=ROSE_SOFT, outline=ROSE, radius=16, prog=sub_prog(p, 0.16, 0.14))
    draw_text(d, 823, 200, "Pyramid Weakness", font("bold", 16), fill=ROSE, anchor="mt")
    draw_cross_icon(d, 902, 209, size=5.5, color=ROSE)
    draw_text(d, 668, 232, "• Quite complicated to maintain", font("reg", 14), fill=INK, anchor="lt")
    draw_text(d, 668, 258, "• High time & resource cost", font("reg", 14), fill=INK, anchor="lt")

    # Bottom giant Golden Takeaway Card
    p_gold = sub_prog(p, 0.42, 0.14)
    if p_gold > 0.04:
        draw_card(d, 258, 322, 758, 246, fill=AMBER_SOFT, outline=AMBER, stroke=3.0, radius=20, prog=p_gold, active=True)
        draw_text(d, 637, 348, "GOLDEN APM EXAM RULE (CHAPTER 13)", font("bold", 19), fill=AMBER, anchor="mt")
        rules = [
            (0.46, "1. Never rely on Financial KPIs alone — integrate NFPIs!"),
            (0.60, "2. Pick the right frame: BSC · Building Block · Pyramid"),
            (0.76, "3. Always critique data reliability & strategic alignment"),
        ]
        for idx, (st, r_txt) in enumerate(rules):
            pr = sub_prog(p, st, 0.10)
            if pr > 0.04:
                ry = 386 + idx * 54
                draw_card(d, 282, ry, 710, 44, fill=WHITE, outline=EMERALD if idx == 2 else AMBER_BORDER, radius=12, prog=pr)
                draw_text(d, 302, ry + 22, r_txt, font("bold", 15), fill=INK, anchor="lm")


SCENE_FNS = [
    draw_scene_1,
    draw_scene_2,
    draw_scene_3,
    draw_scene_4,
    draw_scene_5,
    draw_scene_6,
    draw_scene_7,
]


def get_caption_segment(cue: dict, t: float) -> str:
    txt = cue["text"]
    s0, s1 = cue["startSec"], cue["endSec"]
    dur = max(0.5, s1 - s0)
    frac = clamp((t - s0) / dur)
    words = txt.split()
    if len(words) <= 15:
        return txt
    # Chunk into ~14-word caption pages synced progressively across the turn
    chunk_size = 14
    chunks = [" ".join(words[i:i + chunk_size]) for i in range(0, len(words), chunk_size)]
    idx = min(len(chunks) - 1, int(frac * len(chunks)))
    return chunks[idx]


def render_single_frame(t: float, tl: dict, backdrop: Image.Image) -> Image.Image:
    env_fps = tl["fps"]
    total_dur = tl["totalDurationSec"]
    scenes = tl["scenes"]
    cues = tl["cues"]
    lip_env = tl["lipEnv"]

    env_idx = min(len(lip_env) - 1, max(0, int(round(t * env_fps))))
    lip = lip_env[env_idx] if lip_env else 0.0

    cur_scene_idx = 0
    for s_i, sc in enumerate(scenes):
        if t >= sc["startSec"]:
            cur_scene_idx = s_i
    sc = scenes[cur_scene_idx]
    s_dur = max(0.5, sc["endSec"] - sc["startSec"])
    p = clamp((t - sc["startSec"]) / s_dur)

    active_cue = None
    for cue in cues:
        if cue["startSec"] <= t <= cue["endSec"] + 0.15:
            active_cue = cue
            break
    speaker = active_cue["speaker"] if active_cue else ("Dan" if t < sc["switchSec"] else "Denitta")
    dan_speaking = (speaker == "Dan") and (t <= sc["endSec"])
    den_speaking = (speaker == "Denitta") and (t <= sc["endSec"])

    if cur_scene_idx == 6 and p > 0.42:
        dan_pose = "celebrate"
        den_pose = "celebrate"
    else:
        dan_pose = "ask" if dan_speaking and p < 0.25 else ("point_board" if dan_speaking else "think")
        den_pose = "explain"

    bx = 780 + math.sin(p * math.pi * 2) * 140
    by = 230 + clamp(p) * 240

    frame = backdrop.copy()
    d = ImageDraw.Draw(frame)

    draw_text(d, OUT_W - 40, 47, SCENE_TITLES[cur_scene_idx], font("bold", 15), fill=INK_MUTED, anchor="rm")
    draw_text(d, 134, 62, "Dan & Denitta · Gemini TTS Stickman Visual Guide", font("hand", 13), fill=BLUE, anchor="lm")

    prog_w = (OUT_W - 88) * clamp(t / max(1.0, total_dur))
    d.rounded_rectangle([S(44), S(82), S(OUT_W - 44), S(87)], radius=Si(3), fill=(226, 232, 240))
    if prog_w > 4:
        d.rounded_rectangle([S(44), S(82), S(44 + prog_w), S(87)], radius=Si(3), fill=BLUE if dan_speaking else EMERALD)

    SCENE_FNS[cur_scene_idx](d, t, p)

    draw_stickman(d, 114, 520, "dan", t, dan_speaking, lip if dan_speaking else 0.0, pose=dan_pose)
    draw_stickman(d, OUT_W - 114, 520, "denitta", t, den_speaking, lip if den_speaking else 0.0, pose=den_pose, board_target=(bx, by))

    d.rounded_rectangle([S(40), S(602), S(OUT_W - 40), S(696)], radius=Si(18), fill=WHITE, outline=(203, 213, 225), width=Si(2.2))
    if active_cue:
        sp_c = BLUE if active_cue["speaker"] == "Dan" else EMERALD
        sp_bg = BLUE_SOFT if active_cue["speaker"] == "Dan" else EMERALD_SOFT
        d.rounded_rectangle([S(56), S(620), S(162), S(678)], radius=Si(12), fill=sp_bg, outline=sp_c, width=Si(2))
        draw_text(d, 109, 649, active_cue["speaker"].upper(), font("bold", 15), fill=sp_c, anchor="mm")
        cap = get_caption_segment(active_cue, t)
        lines = textwrap.wrap(cap, width=68)[:2]
        if len(lines) == 1:
            draw_text(d, 182, 649, lines[0], font("bold", 19), fill=INK, anchor="lm")
        else:
            draw_text(d, 182, 632, lines[0], font("bold", 18), fill=INK, anchor="lm")
            draw_text(d, 182, 664, lines[1], font("bold", 18), fill=INK, anchor="lm")
    else:
        draw_text(d, OUT_W / 2, 649, "Chapter 13 · Non-Financial Performance Indicators", font("hand", 18), fill=INK_MUTED, anchor="mm")

    return frame.resize((OUT_W, OUT_H), Image.Resampling.BILINEAR)


def render_chunk_task(args):
    c_idx, frame_start, frame_end, timeline_path, out_part_mp4, err_log_path = args
    with open(timeline_path, encoding="utf-8") as f:
        tl = json.load(f)

    backdrop = make_paper_backdrop()
    with open(err_log_path, "wb") as err_fh:
        ff_proc = subprocess.Popen(
            [
                FFMPEG_BIN, "-nostdin", "-y",
                "-f", "rawvideo",
                "-pix_fmt", "rgb24",
                "-s", f"{OUT_W}x{OUT_H}",
                "-r", str(RENDER_FPS),
                "-i", "-",
                "-c:v", "libx264",
                "-preset", "fast",
                "-crf", "20",
                "-pix_fmt", "yuv420p",
                "-g", str(RENDER_FPS),
                out_part_mp4,
            ],
            stdin=subprocess.PIPE,
            stdout=subprocess.DEVNULL,
            stderr=err_fh,
        )

        total_chunk = frame_end - frame_start
        for offset, f_i in enumerate(range(frame_start, frame_end)):
            out_img = render_single_frame(f_i / RENDER_FPS, tl, backdrop)
            ff_proc.stdin.write(out_img.tobytes())
            if c_idx == 0 and offset > 0 and offset % 150 == 0:
                print(f"  Worker 0 progress: {offset}/{total_chunk} frames", flush=True)

        ff_proc.stdin.close()
        rc = ff_proc.wait()

    if rc != 0:
        err_txt = open(err_log_path, encoding="utf-8", errors="replace").read()
        raise RuntimeError(f"Chunk {c_idx} ffmpeg failed ({rc}): {err_txt[-400:]}")
    print(f"  Worker {c_idx} finished ({total_chunk} frames)", flush=True)
    return out_part_mp4


def generate_previews():
    os.makedirs(PREVIEW_DIR, exist_ok=True)
    with open(TIMELINE_PATH, encoding="utf-8") as f:
        tl = json.load(f)
    backdrop = make_paper_backdrop()
    # Pick moments near end of each scene so full diagram & Dan/Denitta states are visible!
    for sc in tl["scenes"]:
        dur = sc["endSec"] - sc["startSec"]
        # Render two views for Scene 2 (Part A & Part B), 85% through for others
        sample_ts = (
            [(sc["startSec"] + dur * 0.32, "a"), (sc["startSec"] + dur * 0.90, "b")]
            if sc["scene"] == 2
            else [(sc["startSec"] + dur * 0.88, "")]
        )
        for sample_t, suf in sample_ts:
            out_p = os.path.join(PREVIEW_DIR, f"scene_{sc['scene']:02d}{suf}.png")
            img = render_single_frame(sample_t, tl, backdrop)
            img.save(out_p)
            print(f"Preview saved: {out_p}", flush=True)


def main():
    if "--preview" in sys.argv:
        generate_previews()
        return

    os.makedirs(OUT_VIDEO_DIR, exist_ok=True)
    with open(TIMELINE_PATH, encoding="utf-8") as f:
        tl = json.load(f)

    total_frames = int(math.ceil(tl["totalDurationSec"] * RENDER_FPS))
    master_wav = tl["masterWav"]
    workers = min(8, max(2, os.cpu_count() or 4))
    chunk_len = math.ceil(total_frames / workers)

    with tempfile.TemporaryDirectory() as tmpdir:
        tasks = []
        for idx in range(workers):
            f0 = idx * chunk_len
            f1 = min(total_frames, (idx + 1) * chunk_len)
            if f0 >= f1:
                continue
            part_mp4 = os.path.join(tmpdir, f"part_{idx:02d}.mp4")
            err_log = os.path.join(tmpdir, f"part_{idx:02d}.log")
            tasks.append((idx, f0, f1, TIMELINE_PATH, part_mp4, err_log))

        print(f"Rendering {total_frames} frames @ {RENDER_FPS}fps across {len(tasks)} parallel workers...", flush=True)
        with concurrent.futures.ProcessPoolExecutor(max_workers=len(tasks)) as ex:
            part_paths = list(ex.map(render_chunk_task, tasks))

        concat_list = os.path.join(tmpdir, "concat.txt")
        with open(concat_list, "w", encoding="utf-8") as cf:
            for p_path in part_paths:
                esc = p_path.replace("\\", "/")
                cf.write(f"file '{esc}'\n")

        subprocess.run(
            [
                FFMPEG_BIN, "-nostdin", "-y",
                "-f", "concat", "-safe", "0", "-i", concat_list,
                "-i", master_wav,
                "-c:v", "copy",
                "-c:a", "aac", "-b:a", "128k", "-ar", "44100",
                "-movflags", "+faststart",
                "-shortest",
                OUT_MP4,
            ],
            stdin=subprocess.DEVNULL, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )

    size_mb = os.path.getsize(OUT_MP4) / (1024 * 1024)
    print(f"OK Stickman Video built: {OUT_MP4} ({size_mb:.2f} MB)", flush=True)


if __name__ == "__main__":
    main()
