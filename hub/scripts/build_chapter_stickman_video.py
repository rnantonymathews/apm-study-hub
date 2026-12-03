import base64
import concurrent.futures
import io
import json
import math
import os
import re
import subprocess
import sys
import tempfile
import textwrap
import time
import urllib.error
import urllib.parse
import urllib.request
import wave
import numpy as np
import pymupdf
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
CHAPTERS_PATH = os.path.join(ROOT, "hub", "data", "chapters.json")
FLOWCHARTS_PATH = os.path.join(ROOT, "hub", "data", "flowcharts.json")
FORMULAS_PATH = os.path.join(ROOT, "hub", "data", "formulas.json")
PODCASTS_JSON = os.path.join(ROOT, "hub", "data", "chapter-podcasts.json")
AUDIO_DIR = os.path.join(ROOT, "hub", "audio", "chapters")
VIDEO_DIR = os.path.join(ROOT, "hub", "video", "chapters")
SCRATCH_ROOT = r"C:\Users\plakk\.gemini\antigravity\brain\2ff13de2-4a0c-4c32-8ec9-69a6251b3cef\scratch\chapters_video"

FFMPEG_BIN = r"C:\Users\plakk\.gemini\antigravity\bin\ffmpeg.exe"
if not os.path.exists(FFMPEG_BIN):
    FFMPEG_BIN = "ffmpeg"

OUT_W, OUT_H = 1280, 720
SCALE = 1.5
CAN_W, CAN_H = int(OUT_W * SCALE), int(OUT_H * SCALE)
RENDER_FPS = 16
ENV_FPS = 24
INTER_CHUNK_GAP_SEC = 0.35

# Color Palette
BG_PAPER = (250, 248, 242)
DOT_GRID = (205, 213, 225)
INK = (26, 36, 54)
INK_MUTED = (71, 85, 105)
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

THEMES = {
    "blue": (BLUE_SOFT, BLUE, BLUE_BORDER),
    "emerald": (EMERALD_SOFT, EMERALD, EMERALD_BORDER),
    "rose": (ROSE_SOFT, ROSE, ROSE_BORDER),
    "amber": (AMBER_SOFT, AMBER, AMBER_BORDER),
    "indigo": (INDIGO_SOFT, INDIGO, INDIGO_BORDER),
}

_FONTS = {}


def safe_txt(s: str) -> str:
    if not s:
        return ""
    rep = {
        "\u2192": "->", "\u2794": "->", "\u27a1": "->",
        "\u2713": "", "\u2714": "", "\u2717": "", "\u2718": "",
        "\u2018": "'", "\u2019": "'", "\u201c": '"', "\u201d": '"',
        "\u2013": "-", "\u2014": "-", "\u2026": "...",
        "\u2212": "-", "\u00d7": "x", "\u00f7": "/",
        "\u2264": "<=", "\u2265": ">=", "\u2248": "~=",
    }
    for k, v in rep.items():
        s = s.replace(k, v)
    # Keep printable ASCII + common Latin-1 accents/currency supported by Calibri
    return "".join(ch if (32 <= ord(ch) <= 255 or ch == "\n") else " " for ch in s).strip()


def load_api_keys() -> list[tuple[str, str]]:
    keys = []
    env_path = os.path.join(ROOT, ".env")
    if os.path.exists(env_path):
        with open(env_path, encoding="utf-8") as f:
            for ln in f:
                m = re.match(r"^GEMINI_API_KEY\s*=\s*(.+)$", ln.strip())
                if m:
                    val = m.group(1).strip().strip("\"'")
                    if val:
                        keys.append(("env", val))
    for var in ("PODCAST_GEMINI_API_KEY", "GEMINI_API_KEY"):
        val = os.environ.get(var, "").strip()
        if val and not any(v == val for _, v in keys):
            keys.append((var, val))
    return keys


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


def sub_prog(p: float, start: float, span: float = 0.10) -> float:
    return ease_out((p - start) / max(0.01, span))


def lerp(a: float, b: float, t: float) -> float:
    return a + (b - a) * t


def draw_line_p(draw: ImageDraw.ImageDraw, x1, y1, x2, y2, fill=INK, width=3.5, prog=1.0):
    if prog <= 0.01:
        return
    p = clamp(prog)
    draw.line([(S(x1), S(y1)), (S(lerp(x1, x2, p)), S(lerp(y1, y2, p)))], fill=fill, width=max(1, Si(width)), joint="curve")


def draw_arrow_p(draw: ImageDraw.ImageDraw, x1, y1, x2, y2, fill=INK, width=3.2, head=11, prog=1.0):
    if prog <= 0.02:
        return
    p = clamp(prog)
    ex = lerp(x1, x2, p)
    ey = lerp(y1, y2, p)
    draw.line([(S(x1), S(y1)), (S(ex), S(ey))], fill=fill, width=max(1, Si(width)))
    if p > 0.35:
        ang = math.atan2(y2 - y1, x2 - x1)
        hs = head * clamp((p - 0.35) / 0.35)
        pts = [
            (S(ex + hs * math.cos(ang + math.pi * 0.8)), S(ey + hs * math.sin(ang + math.pi * 0.8))),
            (S(ex), S(ey)),
            (S(ex + hs * math.cos(ang - math.pi * 0.8)), S(ey + hs * math.sin(ang - math.pi * 0.8))),
        ]
        draw.line(pts, fill=fill, width=max(1, Si(width)), joint="curve")


def draw_card(draw: ImageDraw.ImageDraw, x, y, w, h, fill=WHITE, outline=INK, stroke=2.5, radius=16, prog=1.0, active=False):
    if prog <= 0.02:
        return
    p = ease_out(prog)
    cx, cy = x + w / 2, y + h / 2
    cw, ch = w * (0.86 + 0.14 * p), h * (0.86 + 0.14 * p)
    x0, y0 = cx - cw / 2, cy - ch / 2
    x1, y1 = cx + cw / 2, cy + ch / 2
    draw.rounded_rectangle([S(x0 + 4), S(y0 + 5), S(x1 + 4), S(y1 + 5)], radius=Si(radius), fill=(226, 232, 240))
    b_w = stroke + (1.4 if active else 0.0)
    draw.rounded_rectangle([S(x0), S(y0), S(x1), S(y1)], radius=Si(radius), fill=fill, outline=outline, width=max(1, Si(b_w)))


def draw_text(draw: ImageDraw.ImageDraw, x, y, text, fnt, fill=INK, anchor="lt", align="center"):
    t = safe_txt(text)
    if not t:
        return
    if "\n" in t:
        draw.multiline_text((S(x), S(y)), t, font=fnt, fill=fill, anchor=anchor, align=align)
    else:
        draw.text((S(x), S(y)), t, font=fnt, fill=fill, anchor=anchor)


def draw_wrapped(draw: ImageDraw.ImageDraw, x, y, text, fnt, width_chars=30, line_h=20, fill=INK, align="left", max_lines=3):
    lines = textwrap.wrap(safe_txt(text), width=width_chars)[:max_lines]
    for i, ln in enumerate(lines):
        anc = "mt" if align == "center" else "lt"
        draw.text((S(x), S(y + i * line_h)), ln, font=fnt, fill=fill, anchor=anc)
    return len(lines)


def draw_bullet_dot(draw: ImageDraw.ImageDraw, cx: float, cy: float, color=BLUE):
    draw.ellipse([S(cx - 3.2), S(cy - 3.2), S(cx + 3.2), S(cy + 3.2)], fill=color)


def strip_num_prefix(s: str) -> str:
    return re.sub(r"^\s*\d+[.)\-:]+\s*", "", safe_txt(s))


def strip_trap_prefix(s: str) -> str:
    return re.sub(r"^\s*(?:exam\s+trap|trap)\s*[:\-]\s*", "", safe_txt(s), flags=re.I)


def draw_check_icon(draw: ImageDraw.ImageDraw, cx: float, cy: float, size: float = 7.0, color=EMERALD):
    pts = [
        (S(cx - size * 0.7), S(cy + size * 0.05)),
        (S(cx - size * 0.15), S(cy + size * 0.6)),
        (S(cx + size * 0.75), S(cy - size * 0.55)),
    ]
    draw.line(pts, fill=color, width=max(2, Si(2.8)), joint="curve")


def draw_cross_icon(draw: ImageDraw.ImageDraw, cx: float, cy: float, size: float = 5.5, color=ROSE):
    draw.line([(S(cx - size), S(cy - size)), (S(cx + size), S(cy + size))], fill=color, width=max(2, Si(2.6)))
    draw.line([(S(cx - size), S(cy + size)), (S(cx + size), S(cy - size))], fill=color, width=max(2, Si(2.6)))


def extract_pdf_text(rel_url: str, max_chars: int = 16000) -> str:
    if not rel_url:
        return ""
    abs_p = os.path.join(ROOT, rel_url.lstrip("./"))
    if not os.path.exists(abs_p):
        return ""
    doc = pymupdf.open(abs_p)
    chunks = []
    total = 0
    for i, pg in enumerate(doc, 1):
        txt = re.sub(r"\s+\n", "\n", pg.get_text("text") or "").strip()
        if not txt:
            continue
        piece = f"[p.{i}]\n{txt}"
        if total + len(piece) > max_chars:
            remain = max(0, max_chars - total)
            if remain > 200:
                chunks.append(piece[:remain])
            break
        chunks.append(piece)
        total += len(piece)
    return "\n\n".join(chunks)


def build_chapter_source_bundle(ch_num: int) -> tuple[dict, str]:
    chapters = json.load(open(CHAPTERS_PATH, encoding="utf-8"))
    flowcharts = {f["chapter"]: f for f in json.load(open(FLOWCHARTS_PATH, encoding="utf-8"))}
    formulas = [x for x in json.load(open(FORMULAS_PATH, encoding="utf-8"))["formulas"] if x["chapter"] == ch_num]
    ch = next(c for c in chapters if c["chapter"] == ch_num)

    parts = [f"CHAPTER {ch['chapter']}: {ch['title']} ({ch.get('syllabusArea', '')})"]
    if ch.get("objectives"):
        parts.append("SYLLABUS OBJECTIVES:\n- " + "\n- ".join(ch["objectives"]))

    kappok = extract_pdf_text(ch.get("pocketPdfUrl"), 15000)
    if kappok:
        parts.append(f"KAPLAN POCKET NOTES (COMPLETE CHAPTER):\n{kappok}")

    babi = extract_pdf_text(ch.get("babiPdfUrl"), 13000)
    if babi:
        parts.append(f"BABI REVISION NOTES (KEY DETAILS & TABLES):\n{babi}")

    # For Ch 15-16 (1-page KapPok, no Babi) or thin KapPok (< 800w), pull Study Text details
    if len(kappok.split()) < 800:
        study = extract_pdf_text(ch.get("pdfUrl"), 14000)
        if study:
            parts.append(f"KAPLAN STUDY TEXT EXTRACTS:\n{study}")

    fc = flowcharts.get(ch_num)
    if fc and fc.get("sections"):
        fc_lines = []
        for s in fc["sections"]:
            fc_lines.append(f"* {s['title']}")
            for b in s.get("branches", []):
                pts = "; ".join(b.get("points", []))
                fc_lines.append(f"  - {b['label']}: {pts}" if pts else f"  - {b['label']}")
        parts.append("CHAPTER FLOWCHART STRUCTURE:\n" + "\n".join(fc_lines))

    if formulas:
        f_lines = [
            f"- {x['name']}: {x['formula']} | Measures: {x.get('measures', '')} | Pitfall: {x.get('examPitfall', '')}"
            for x in formulas
        ]
        parts.append("CHAPTER FORMULAS & EXAM PITFALLS:\n" + "\n".join(f_lines))

    return ch, "\n\n====================\n\n".join(parts)


def generate_storyboard_and_script(ch: dict, source_bundle: str, keys: list[tuple[str, str]], cache_path: str) -> dict:
    if os.path.exists(cache_path):
        cached = json.load(open(cache_path, encoding="utf-8"))
        words = sum(len(s["danText"].split()) + len(s["denittaText"].split()) for s in cached.get("scenes", []))
        if len(cached.get("scenes", [])) == 8 and words >= 720:
            print(f"CACHED Script Ch {ch['chapter']:02d}: 8 scenes, {words} words", flush=True)
            return cached

    system_prompt = """You are creating an authoritative, thorough, witty 5-to-7-minute Stickman Whiteboard Video Explainer for ACCA Advanced Performance Management (APM).
Hosts:
- Dan: sharp, energetic ACCA candidate who asks probing questions, spots real exam confusion, and connects points to scenarios.
- Denitta: expert, funny, ultra-clear APM tutor who explains EVERY key concept, framework, formula, worked logic, comparison, and examiner pitfall in rich detail.

CRITICAL REQUIREMENTS:
1. Cover ALL important content from the chapter thoroughly across EXACTLY 8 Scenes! Do not skip ANY major model, ratio, distinction, or exam trap in the Kaplan Pocket Notes, Babi Notes, or Chapter Formulas.
2. SPOKEN WORD TARGET: Strictly **760 to 870 total spoken words** across the 8 scenes (**100 to 118 words per scene**: **36-46 words in danText** across 2-3 lively sentences + **64-76 words in denittaText** across 4-5 rich teaching sentences). Do NOT write brief 1-2 sentence turns! At Gemini 3.8 TTS speed (~132 wpm), 760-870 words runs 5.5 to 6.6 minutes!
3. Plain natural spoken dialogue in `danText` and `denittaText` — NO speaker prefixes ("Dan:"), NO markdown, NO stage brackets/asterisks. Use natural contractions and punchy conversational rhythm.
4. Choose a diverse mix of `layout` templates across the 8 scenes so visuals look dynamic and tailor-made. Allowed `layout` values and their exact fields:
   - `"trap_list"`: `{highlightTitle, highlightSub, highlightFoot, highlightBadge, theme("amber"|"blue"|"rose"), listTitle, items:[{title, sub}] (4-5 items), bottomTitle, bottomSub}`
   - `"pillars"`: `{bannerTitle, pillars:[{title, theme("blue"|"emerald"|"indigo"|"amber"), prop("clock"|"star"|"megaphone"|"chart"|"gear"|"shield"|"bulb"), bullets:[3 short strings]}], footerArrow}` (3 pillars)
   - `"quadrant_hub"`: `{bannerTitle, hubLabel, quads:[{title, question, focus, theme("blue"|"emerald"|"amber"|"indigo")}]}` (exactly 4 quads)
   - `"pros_cons"`: `{bannerTitle, pros:[5 short strings], cons:[4 short strings], examTrap: string (<=55 chars)}`
   - `"steps_and_blocks"`: `{bannerTitle, stepsTitle, steps:[{title, sub}] (4 steps), blocksTitle, blocks:[{title, sub, theme("emerald"|"amber"|"indigo"|"blue")}] (3 blocks)}`
   - `"causal_split"`: `{bannerTitle, leftTitle, leftItems:[{title, sub}] (3-4 items), rightTitle, rightItems:[{title, sub}] (2-3 items), leftVerdict:{title, sub}, rightVerdict:{title, sub}}`
   - `"pyramid_tiers"`: `{bannerTitle, tiers:[{label, sub, theme}] (4 tiers apex to base), leftBadge, rightBadge}`
   - `"formula_lab"`: `{bannerTitle, formulas:[{name, equation, takeaway, theme("blue"|"emerald"|"indigo"|"amber")}] (2-4 formula cards), pitfallTitle, pitfallText}` (use this whenever the chapter has calculations/ratios/EVA/variances/risk rules!)
   - `"takeaway_finale"` (MUST BE SCENE 8): `{bannerTitle, leftBox:{title, bullets:[2 strings, each <=36 chars]}, rightBox:{title, bullets:[2 strings, each <=36 chars]}, goldenTitle, rules:[3 crisp takeaway strings]}`
5. Keep ALL on-screen `spec` strings concise (titles <= 34 chars, bullets/subs <= 40 chars, examTrap <= 55 chars) and ASCII-clean so nothing clips on screen."""

    best_doc = None
    best_dist = 99999

    user_msg = (
        f"Build the complete 8-scene Stickman Whiteboard Video script and visual specs for Chapter {ch['chapter']}.\n"
        f"Cover EVERY major concept, model, distinction, formula, and exam trap in the sources below in depth.\n"
        f"IMPORTANT LENGTH REQUIREMENT: Each scene MUST contain ~100-115 spoken words (danText ~40 words, denittaText ~68 words) so the 8 scenes total ~815 words (~6 minutes runtime).\n\n"
        f"{source_bundle[:32000]}\n\n"
        'Return strict JSON object: {"scenes": [{"scene": 1, "sceneTitle": "...", "layout": "...", "spec": {...}, "danText": "...", "denittaText": "..."}, ...]} with 8 scenes total.'
    )
    doc = _call_gemini_json(system_prompt, user_msg, keys)
    if isinstance(doc, list):
        doc = {"scenes": doc}
    if not isinstance(doc, dict) or len(doc.get("scenes", [])) != 8:
        raise RuntimeError(f"Failed generating 8-scene storyboard for Ch {ch['chapter']}")

    words = sum(len(s["danText"].split()) + len(s["denittaText"].split()) for s in doc["scenes"])
    print(f"  Script Ch {ch['chapter']:02d} initial: {words} words", flush=True)
    best_doc = doc
    best_dist = abs(words - 815)

    for round_i in range(4):
        if 725 <= words <= 915:
            break
        cur_turns = [
            {
                "scene": s["scene"],
                "sceneTitle": s["sceneTitle"],
                "currentWords": len(s["danText"].split()) + len(s["denittaText"].split()),
                "danText": s["danText"],
                "denittaText": s["denittaText"],
            }
            for s in best_doc["scenes"]
        ]
        if words < 725:
            need = max(120, 815 - words)
            targets = [t for t in cur_turns if t["currentWords"] < 105] or sorted(cur_turns, key=lambda x: x["currentWords"])[:5]
            exp_msg = (
                f"Total spoken words across the 8 scenes is ONLY {words} words. We NEED at least {need} MORE spoken words so the full 8-scene video hits ~815 words (5.5-6.5 min).\n"
                f"EXPAND the {len(targets)} listed scenes below. For EACH scene below, preserve its current points AND add 2-3 MORE concrete sentences of APM explanation, examples, calculations, or examiner pitfalls from the chapter source:\n"
                f"- Write 42-52 words in `danText` and 72-88 words in `denittaText` (so each expanded scene reaches 115-135 words!).\n"
                f"Plain natural spoken English only (NO speaker labels, NO markdown/brackets).\n\n"
                f"CHAPTER SOURCE HIGHLIGHTS:\n{source_bundle[:14000]}\n\n"
                f"SCENES TO EXPAND:\n{json.dumps(targets, ensure_ascii=False)}\n\n"
                'Return strict JSON: {"turns": [{"scene": <int>, "danText": "...", "denittaText": "..."}, ...]} for every listed scene.'
            )
        else:
            targets = sorted(cur_turns, key=lambda x: -x["currentWords"])[:4]
            exp_msg = (
                f"Total spoken words is {words} words (too long). Trim each listed scene below down to ~95-105 words without losing core concepts.\n\n"
                f"SCENES TO TRIM:\n{json.dumps(targets, ensure_ascii=False)}\n\n"
                'Return strict JSON: {"turns": [{"scene": <int>, "danText": "...", "denittaText": "..."}, ...]}'
            )
        exp_sys = "You refine spoken educational podcast scripts for ACCA APM (Dan = student co-host, Denitta = expert tutor). Hit exact target word counts cleanly. Output ONLY JSON."
        exp_doc = _call_gemini_json(exp_sys, exp_msg, keys)
        t_list = exp_doc if isinstance(exp_doc, list) else (exp_doc.get("turns", []) if isinstance(exp_doc, dict) else [])
        if t_list:
            by_sc = {tr.get("scene"): tr for tr in t_list if isinstance(tr, dict) and tr.get("scene")}
            merged = json.loads(json.dumps(best_doc))
            for idx, sc in enumerate(merged["scenes"]):
                tr = by_sc.get(sc["scene"])
                if tr and tr.get("danText") and tr.get("denittaText"):
                    merged["scenes"][idx]["danText"] = tr["danText"]
                    merged["scenes"][idx]["denittaText"] = tr["denittaText"]
            new_words = sum(len(s["danText"].split()) + len(s["denittaText"].split()) for s in merged["scenes"])
            print(f"  Script Ch {ch['chapter']:02d} adjust {round_i+1}: {new_words} words", flush=True)
            if abs(new_words - 815) < best_dist:
                best_dist = abs(new_words - 815)
                best_doc = merged
                words = new_words

    os.makedirs(os.path.dirname(cache_path), exist_ok=True)
    with open(cache_path, "w", encoding="utf-8") as f:
        json.dump(best_doc, f, ensure_ascii=False, indent=2)
    return best_doc


def _call_gemini_json(system_prompt: str, user_msg: str, keys: list[tuple[str, str]]) -> dict | None:
    payload = json.dumps({
        "systemInstruction": {"parts": [{"text": system_prompt}]},
        "contents": [{"role": "user", "parts": [{"text": user_msg}]}],
        "generationConfig": {"temperature": 0.72, "maxOutputTokens": 8192, "responseMimeType": "application/json"},
    }).encode("utf-8")

    for kname, api_key in keys:
        for model in ("gemini-2.5-flash", "gemini-3.5-flash-lite"):
            url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={urllib.parse.quote(api_key)}"
            for att in range(1, 4):
                req = urllib.request.Request(url, data=payload, headers={"Content-Type": "application/json"}, method="POST")
                try:
                    with urllib.request.urlopen(req, timeout=90) as r:
                        obj = json.loads(r.read().decode("utf-8"))
                    raw = "".join(p.get("text", "") for p in obj["candidates"][0]["content"]["parts"])
                    return json.loads(raw)
                except urllib.error.HTTPError as e:
                    body = e.read().decode("utf-8", "replace")
                    if e.code == 404 or (e.code == 429 and "perday" in body.lower()):
                        break
                    if e.code in (429, 503):
                        time.sleep(8 * att)
                        continue
                    raise RuntimeError(f"Text HTTP {e.code}: {body[:240]}")
                except Exception:
                    if att == 3:
                        break
    return None


# ==================== GEMINI MULTI-SPEAKER TTS SYNTHESIS ====================

_EXHAUSTED_DAILY = set()


def decode_inline_audio(raw_bytes: bytes, mime: str) -> tuple[np.ndarray, int]:
    if raw_bytes[:4] == b"RIFF" or "wav" in (mime or "").lower():
        with wave.open(io.BytesIO(raw_bytes), "rb") as wf:
            sr = wf.getframerate()
            frames = wf.readframes(wf.getnframes())
            n_ch = wf.getnchannels()
        arr = np.frombuffer(frames, dtype=np.int16).astype(np.float32) / 32768.0
        if n_ch > 1:
            arr = arr.reshape(-1, n_ch).mean(axis=1)
        return arr, sr
    m = re.search(r"rate=(\d+)", mime or "")
    sr = int(m.group(1)) if m else 24000
    return np.frombuffer(raw_bytes, dtype=np.int16).astype(np.float32) / 32768.0, sr


def trim_edge_silence(arr: np.ndarray, sr: int, thresh: float = 0.006, pad_sec: float = 0.07) -> np.ndarray:
    active = np.where(np.abs(arr) > thresh)[0]
    if len(active) == 0:
        return arr
    pad = int(pad_sec * sr)
    return arr[max(0, int(active[0]) - pad):min(len(arr), int(active[-1]) + pad)]


def synth_4turn_chunk(turns_4: list[dict], keys: list[tuple[str, str]], ch_num: int, chunk_idx: int) -> tuple[np.ndarray, int, str]:
    v3_parts = []
    v25_lines = [
        "Perform an engaging, lively, clear ACCA APM study podcast dialogue. "
        "Dan sounds upbeat and curious; Denitta sounds warm, confident, and incisive."
    ]
    for t in turns_4:
        sp = t["speaker"]
        style = (
            "upbeat, curious, relatable student podcast co-host"
            if sp == "Dan"
            else "warm, authoritative, witty ACCA tutor explaining clearly"
        )
        v3_parts.append({"text": t["text"], "speechMetadata": {"speaker": sp, "style": style}})
        v25_lines.append(f"{sp}: {t['text']}")

    v3_payload = json.dumps({
        "contents": [{"role": "user", "parts": v3_parts}],
        "generationConfig": {
            "responseModalities": ["AUDIO"],
            "speechConfig": {
                "multiSpeakerVoiceConfig": {
                    "speakerVoiceConfigs": [
                        {"speaker": "Dan", "voiceConfig": {"prebuiltVoiceConfig": {"voiceName": "Puck"}}},
                        {"speaker": "Denitta", "voiceConfig": {"prebuiltVoiceConfig": {"voiceName": "Kore"}}},
                    ]
                }
            },
        },
    }).encode("utf-8")

    v25_payload = json.dumps({
        "contents": [{"parts": [{"text": "\n".join(v25_lines)}]}],
        "generationConfig": {
            "responseModalities": ["AUDIO"],
            "speechConfig": {
                "multiSpeakerVoiceConfig": {
                    "speakerVoiceConfigs": [
                        {"speaker": "Dan", "voiceConfig": {"prebuiltVoiceConfig": {"voiceName": "Puck"}}},
                        {"speaker": "Denitta", "voiceConfig": {"prebuiltVoiceConfig": {"voiceName": "Kore"}}},
                    ]
                }
            },
        },
    }).encode("utf-8")

    models = (
        "gemini-3.8-flash-tts",
        "gemini-3.8-flash-lite-tts",
        "gemini-3.1-flash-tts-preview",
        "gemini-2.5-pro-preview-tts",
        "gemini-2.5-flash-preview-tts",
    )
    for model in models:
        pt_day = time.strftime("%Y-%m-%d", time.gmtime(time.time() - 8 * 3600))
        for kname, api_key in keys:
            if (kname, model, pt_day) in _EXHAUSTED_DAILY:
                continue
            payload = v25_payload if model.startswith(("gemini-2.5", "gemini-3.1")) else v3_payload
            url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={urllib.parse.quote(api_key)}"
            for att in range(1, 5):
                req = urllib.request.Request(url, data=payload, headers={"Content-Type": "application/json"}, method="POST")
                try:
                    with urllib.request.urlopen(req, timeout=120) as resp:
                        obj = json.loads(resp.read().decode("utf-8"))
                    parts = obj.get("candidates", [{}])[0].get("content", {}).get("parts", [])
                    for p in parts:
                        inline = p.get("inlineData") or {}
                        if inline.get("data"):
                            raw = base64.b64decode(inline["data"])
                            arr, sr = decode_inline_audio(raw, inline.get("mimeType", "audio/wav"))
                            print(f"  TTS Ch{ch_num:02d} Chunk{chunk_idx} ({kname}/{model}): {len(arr)/sr:.2f}s @ {sr}Hz", flush=True)
                            return arr, sr, model
                    raise RuntimeError("Empty audio response")
                except urllib.error.HTTPError as e:
                    body = e.read().decode("utf-8", "replace")
                    if e.code == 404:
                        _EXHAUSTED_DAILY.add((kname, model, pt_day))
                        break
                    if e.code == 400 and ("speech_metadata" in body.lower() or "speech metadata" in body.lower()) and payload != v25_payload:
                        payload = v25_payload
                        continue
                    if e.code == 429:
                        bl = body.lower()
                        if any(tok in bl for tok in ("perday", "per_day", "daily", '"limit": 0', '"limit":0')):
                            print(f"  Daily quota reached on {kname}/{model}, switching...", flush=True)
                            _EXHAUSTED_DAILY.add((kname, model, pt_day))
                            break
                        m_w = re.search(r"retry in\s+([\d.]+)s", body, re.I)
                        wait_s = float(m_w.group(1)) + 2.0 if m_w else 22.0
                        print(f"  RPM pause on {kname}/{model}: sleeping {wait_s:.1f}s...", flush=True)
                        time.sleep(wait_s)
                        continue
                    if e.code in (500, 503) and att < 4:
                        time.sleep(5 * att)
                        continue
                    raise RuntimeError(f"TTS HTTP {e.code} ({kname}/{model}): {body[:260]}")
    raise RuntimeError(f"All Gemini TTS models/keys exhausted for Ch {ch_num} Chunk {chunk_idx}")


def align_turns_in_chunk(arr: np.ndarray, sr: int, turns_k: list[dict]) -> list[float]:
    # Returns [0.0, sw1, sw2, ..., dur] timestamps via silence-gap DP matching expected word ratios
    dur = len(arr) / sr
    n = len(turns_k)
    if n <= 1:
        return [0.0, dur]

    hop = int(0.02 * sr)
    win = int(0.05 * sr)
    rms = []
    times = []
    for pos in range(0, max(1, len(arr) - win), hop):
        seg = arr[pos:pos + win]
        rms.append(float(np.sqrt(np.mean(seg * seg))))
        times.append((pos + win / 2) / sr)

    if not rms:
        wcs = [max(1, len(t["text"].split())) for t in turns_k]
        tot = sum(wcs)
        acc = 0
        out = [0.0]
        for w in wcs[:-1]:
            acc += w
            out.append(round(dur * acc / tot, 3))
        out.append(round(dur, 3))
        return out

    r_arr = np.array(rms)
    t_arr = np.array(times)
    silent = r_arr < 0.012
    pauses = []
    i = 0
    while i < len(silent):
        if silent[i]:
            j = i
            while j < len(silent) and silent[j]:
                j += 1
            plen = (j - i) * 0.02
            mid = float((t_arr[i] + t_arr[j - 1]) / 2.0)
            if plen >= 0.08 and 0.6 < mid < dur - 0.6:
                pauses.append((mid, plen))
            i = j
        else:
            i += 1

    wcs = [max(1, len(t["text"].split())) for t in turns_k]
    tot_w = sum(wcs)
    expected = []
    acc_w = 0
    for w in wcs[:-1]:
        acc_w += w
        expected.append(dur * acc_w / tot_w)

    # Match n-1 split boundaries greedily around monotonic windows near expected timestamps
    bounds = [0.0]
    prev_t = 0.0
    for k_i, exp_t in enumerate(expected):
        rem = (len(expected) - 1 - k_i)
        lo = max(prev_t + 1.5, exp_t - dur * 0.16)
        hi = min(dur - 1.5 * (rem + 1), exp_t + dur * 0.16)
        best_p = exp_t
        best_sc = -1.0
        for mid, plen in pauses:
            if lo <= mid <= hi:
                prox = 1.0 - abs(mid - exp_t) / max(1.0, dur * 0.18)
                sc = min(0.8, plen) * max(0.2, prox)
                if sc > best_sc:
                    best_sc = sc
                    best_p = mid
        # Ensure clean monotonicity
        split_t = max(prev_t + 1.2, min(dur - 1.2 * (rem + 1), best_p))
        bounds.append(round(split_t, 3))
        prev_t = split_t
    bounds.append(round(dur, 3))
    return bounds


def synthesize_chapter_audio(ch: dict, storyboard: dict, keys: list[tuple[str, str]], ch_scratch: str) -> dict:
    timeline_path = os.path.join(ch_scratch, "timeline.json")
    master_wav = os.path.join(ch_scratch, "master.wav")
    if os.path.exists(timeline_path) and os.path.exists(master_wav):
        tl = json.load(open(timeline_path, encoding="utf-8"))
        if len(tl.get("scenes", [])) == 8 and tl.get("totalDurationSec", 0) > 200:
            print(f"CACHED Master Audio Ch {ch['chapter']:02d}: {tl['totalDurationSec']:.2f}s", flush=True)
            return tl

    scenes = storyboard["scenes"]
    # Flatten 16 turns, synthesized in 4 sequential 4-turn chunks (2 scenes per Gemini TTS call!)
    all_turns = []
    for sc in scenes:
        all_turns.append({"scene": sc["scene"], "speaker": "Dan", "text": safe_txt(sc["danText"])})
        all_turns.append({"scene": sc["scene"], "speaker": "Denitta", "text": safe_txt(sc["denittaText"])})

    chunk_arrays = []
    chunk_bounds = []
    sr_global = 24000
    used_engines = []

    for c_i in range(4):
        sub_turns = all_turns[c_i * 4:(c_i + 1) * 4]
        c_wav = os.path.join(ch_scratch, f"chunk_{c_i + 1:02d}.wav")
        if os.path.exists(c_wav) and os.path.getsize(c_wav) > 10000:
            with wave.open(c_wav, "rb") as wf:
                sr = wf.getframerate()
                arr = np.frombuffer(wf.readframes(wf.getnframes()), dtype=np.int16).astype(np.float32) / 32768.0
            print(f"  CACHED Chunk {c_i + 1:02d}: {len(arr)/sr:.2f}s", flush=True)
        else:
            if c_i > 0:
                time.sleep(8)
            arr, sr, mod_used = synth_4turn_chunk(sub_turns, keys, ch["chapter"], c_i + 1)
            used_engines.append(mod_used)
            arr = trim_edge_silence(arr, sr)
            with wave.open(c_wav, "wb") as wf:
                wf.setnchannels(1)
                wf.setsampwidth(2)
                wf.setframerate(sr)
                wf.writeframes(np.clip(arr * 32768.0, -32768, 32767).astype(np.int16).tobytes())
        sr_global = sr
        chunk_arrays.append(arr)
        chunk_bounds.append(align_turns_in_chunk(arr, sr, sub_turns))

    gap_samples = int(INTER_CHUNK_GAP_SEC * sr_global)
    gap_zeros = np.zeros(gap_samples, dtype=np.float32)
    pieces = []
    cursor = 0.0
    timed_turns = []

    for c_i, (arr, bounds) in enumerate(zip(chunk_arrays, chunk_bounds)):
        sub_turns = all_turns[c_i * 4:(c_i + 1) * 4]
        for k_i, t_obj in enumerate(sub_turns):
            timed_turns.append({
                "scene": t_obj["scene"],
                "speaker": t_obj["speaker"],
                "text": t_obj["text"],
                "startSec": round(cursor + bounds[k_i], 3),
                "endSec": round(cursor + bounds[k_i + 1], 3),
            })
        pieces.append(arr)
        cursor += len(arr) / sr_global
        if c_i < 3:
            pieces.append(gap_zeros)
            cursor += INTER_CHUNK_GAP_SEC

    full_arr = np.concatenate(pieces)
    raw_wav = os.path.join(ch_scratch, "raw.wav")
    with wave.open(raw_wav, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sr_global)
        wf.writeframes(np.clip(full_arr * 32768.0, -32768, 32767).astype(np.int16).tobytes())

    subprocess.run(
        [
            FFMPEG_BIN, "-nostdin", "-y", "-i", raw_wav,
            "-af", "highpass=f=75,loudnorm=I=-16:TP=-1.5:LRA=9,aresample=24000",
            "-ac", "1", master_wav,
        ],
        stdin=subprocess.DEVNULL, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )

    os.makedirs(AUDIO_DIR, exist_ok=True)
    out_mp3 = os.path.join(AUDIO_DIR, f"ch{ch['chapter']:02d}.mp3")
    subprocess.run(
        [
            FFMPEG_BIN, "-nostdin", "-y", "-i", master_wav,
            "-codec:a", "libmp3lame", "-b:a", "80k", "-ar", "24000", "-ac", "1", out_mp3,
        ],
        stdin=subprocess.DEVNULL, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )

    with wave.open(master_wav, "rb") as wf:
        m_sr = wf.getframerate()
        m_arr = np.frombuffer(wf.readframes(wf.getnframes()), dtype=np.int16).astype(np.float32) / 32768.0
    total_dur = len(m_arr) / m_sr

    n_env = int(math.ceil(total_dur * ENV_FPS))
    spf = m_sr / ENV_FPS
    lip_env = []
    for i in range(n_env):
        s0, s1 = int(i * spf), min(len(m_arr), int((i + 1) * spf))
        if s1 <= s0:
            lip_env.append(0.0)
        else:
            seg = m_arr[s0:s1]
            rms_v = float(np.sqrt(np.mean(seg * seg)))
            lip_env.append(round(min(1.0, max(0.0, (rms_v - 0.012) / 0.16)), 3))

    scene_meta = []
    for idx, sc in enumerate(scenes):
        dan_t = timed_turns[idx * 2]
        den_t = timed_turns[idx * 2 + 1]
        scene_meta.append({
            "scene": idx + 1,
            "sceneTitle": safe_txt(sc["sceneTitle"]),
            "layout": sc["layout"],
            "spec": sc["spec"],
            "startSec": dan_t["startSec"],
            "switchSec": dan_t["endSec"],
            "endSec": den_t["endSec"],
        })

    cues = [
        {
            "speaker": t["speaker"],
            "text": t["text"],
            "startSec": t["startSec"],
            "endSec": t["endSec"],
            "startFraction": round(t["startSec"] / total_dur, 5),
            "endFraction": round(min(1.0, t["endSec"] / total_dur), 5),
        }
        for t in timed_turns
    ]

    tl = {
        "chapter": ch["chapter"],
        "chapterTitle": safe_txt(ch["title"]),
        "totalDurationSec": round(total_dur, 3),
        "envFps": ENV_FPS,
        "masterWav": master_wav,
        "ttsEngine": used_engines[0] if used_engines else "gemini-3.8-flash-tts",
        "scenes": scene_meta,
        "cues": cues,
        "lipEnv": lip_env,
    }
    with open(timeline_path, "w", encoding="utf-8") as f:
        json.dump(tl, f, ensure_ascii=False, indent=2)
    print(f"Master Audio Ch {ch['chapter']:02d}: {total_dur:.2f}s ({total_dur/60:.2f} min)", flush=True)
    return tl


# ==================== STICKMAN GRAPHICS ENGINE ====================

def make_paper_backdrop(ch_num: int, ch_title: str) -> Image.Image:
    img = Image.new("RGB", (CAN_W, CAN_H), BG_PAPER)
    d = ImageDraw.Draw(img)
    for gx in range(36, OUT_W - 20, 28):
        for gy in range(96, OUT_H - 92, 28):
            d.ellipse([S(gx - 1.1), S(gy - 1.1), S(gx + 1.1), S(gy + 1.1)], fill=DOT_GRID)

    d.rounded_rectangle([S(24), S(16), S(OUT_W - 24), S(78)], radius=Si(18), fill=WHITE, outline=(203, 213, 225), width=Si(2.2))
    d.rounded_rectangle([S(36), S(27), S(116), S(67)], radius=Si(12), fill=BLUE_SOFT, outline=BLUE, width=Si(2))
    d.text((S(76), S(47)), f"CH {ch_num:02d}", font=font("bold", 18), fill=BLUE, anchor="mm")
    d.text((S(134), S(33)), safe_txt(ch_title)[:44], font=font("bold", 20), fill=INK, anchor="lt")
    d.rounded_rectangle([S(224), S(94), S(OUT_W - 224), S(586)], radius=Si(22), fill=WHITE, outline=(203, 213, 225), width=Si(2.6))
    return img


def draw_stickman(draw: ImageDraw.ImageDraw, cx: float, base_y: float, role: str, t: float, speaking: bool, lip_open: float, pose: str = "idle", board_target: tuple[float, float] = (640, 320)):
    accent = BLUE if role == "dan" else EMERALD
    soft = BLUE_SOFT if role == "dan" else EMERALD_SOFT
    bob = math.sin(t * (3.6 if speaking else 2.0) + (0.0 if role == "dan" else 1.4)) * (3.5 if speaking else 2.0)
    blink = (t % 4.1) > 3.96

    if speaking:
        draw.ellipse([S(cx - 54), S(base_y - 12), S(cx + 54), S(base_y + 12)], fill=soft, outline=accent, width=Si(2))
    else:
        draw.ellipse([S(cx - 40), S(base_y - 7), S(cx + 40), S(base_y + 7)], fill=(226, 232, 240))

    hip_x, hip_y = cx, base_y - 72 + bob * 0.4
    sh_x, sh_y = cx + (4 if role == "dan" else -4) * (1 if speaking else 0.4), base_y - 144 + bob
    head_cx, head_cy = sh_x, sh_y - 38
    head_r = 30

    draw_line_p(draw, hip_x, hip_y, cx - 18, base_y - 34, fill=INK, width=4.6)
    draw_line_p(draw, cx - 18, base_y - 34, cx - 22, base_y, fill=INK, width=4.6)
    draw_line_p(draw, hip_x, hip_y, cx + 18, base_y - 34, fill=INK, width=4.6)
    draw_line_p(draw, cx + 18, base_y - 34, cx + 22, base_y, fill=INK, width=4.6)
    draw.ellipse([S(cx - 31), S(base_y - 5), S(cx - 12), S(base_y + 5)], fill=accent)
    draw.ellipse([S(cx + 12), S(base_y - 5), S(cx + 31), S(base_y + 5)], fill=accent)

    draw_line_p(draw, hip_x, hip_y, sh_x, sh_y, fill=INK, width=5.2)

    if role == "dan":
        tie = [(S(sh_x), S(sh_y + 6)), (S(sh_x - 6), S(sh_y + 34)), (S(sh_x), S(sh_y + 44)), (S(sh_x + 6), S(sh_y + 34))]
        draw.polygon(tie, fill=BLUE, outline=INK)
    else:
        draw.polygon([(S(sh_x - 10), S(sh_y + 4)), (S(sh_x + 10), S(sh_y + 4)), (S(sh_x + 4), S(sh_y + 32)), (S(sh_x - 4), S(sh_y + 32))], fill=EMERALD, outline=INK)

    gest = math.sin(t * 4.5) * 9 if speaking else math.sin(t * 1.8) * 3
    if role == "dan":
        if pose == "celebrate":
            draw_line_p(draw, sh_x, sh_y + 8, sh_x - 36, sh_y - 16 + gest * 0.5, fill=INK, width=4.2)
            draw_line_p(draw, sh_x - 36, sh_y - 16 + gest * 0.5, sh_x - 50, sh_y - 52 + gest, fill=INK, width=4.2)
            draw_line_p(draw, sh_x, sh_y + 8, sh_x + 36, sh_y - 16 - gest * 0.5, fill=INK, width=4.2)
            draw_line_p(draw, sh_x + 36, sh_y - 16 - gest * 0.5, sh_x + 50, sh_y - 52 - gest, fill=INK, width=4.2)
        else:
            draw_line_p(draw, sh_x, sh_y + 8, sh_x - 28, sh_y + 28, fill=INK, width=4.2)
            draw_line_p(draw, sh_x - 28, sh_y + 28, sh_x - 16, sh_y + 54, fill=INK, width=4.2)
            if pose == "point_board":
                hx, hy = sh_x + 74, sh_y + 2 + gest * 0.7
                draw_line_p(draw, sh_x, sh_y + 8, sh_x + 38, sh_y + 16, fill=INK, width=4.2)
                draw_line_p(draw, sh_x + 38, sh_y + 16, hx, hy, fill=INK, width=4.2)
                draw.ellipse([S(hx - 5), S(hy - 5), S(hx + 5), S(hy + 5)], fill=BLUE_SOFT, outline=INK, width=Si(2))
            elif pose == "ask":
                hx, hy = sh_x + 56, sh_y - 26 + gest * 0.8
                draw_line_p(draw, sh_x, sh_y + 8, sh_x + 32, sh_y - 2, fill=INK, width=4.2)
                draw_line_p(draw, sh_x + 32, sh_y - 2, hx, hy, fill=INK, width=4.2)
                draw.ellipse([S(hx - 5), S(hy - 5), S(hx + 5), S(hy + 5)], fill=BLUE_SOFT, outline=INK, width=Si(2))
            else:
                draw_line_p(draw, sh_x, sh_y + 8, sh_x + 28, sh_y + 20, fill=INK, width=4.2)
                draw_line_p(draw, sh_x + 28, sh_y + 20, sh_x + 14, sh_y - 8, fill=INK, width=4.2)
    else:
        if pose == "celebrate":
            draw_line_p(draw, sh_x, sh_y + 8, sh_x - 38, sh_y - 18 + gest * 0.5, fill=INK, width=4.2)
            draw_line_p(draw, sh_x - 38, sh_y - 18 + gest * 0.5, sh_x - 52, sh_y - 52 + gest, fill=INK, width=4.2)
            draw_line_p(draw, sh_x, sh_y + 8, sh_x + 36, sh_y - 16 - gest * 0.5, fill=INK, width=4.2)
            draw_line_p(draw, sh_x + 36, sh_y - 16 - gest * 0.5, sh_x + 48, sh_y - 50 - gest, fill=INK, width=4.2)
        else:
            hx, hy = sh_x - 66, sh_y + (2 if speaking else 26) + gest * 0.6
            draw_line_p(draw, sh_x, sh_y + 8, sh_x - 34, sh_y + 18, fill=INK, width=4.2)
            draw_line_p(draw, sh_x - 34, sh_y + 18, hx, hy, fill=INK, width=4.2)
            if speaking:
                tx = max(955, min(1050, board_target[0]))
                ty = max(140, min(520, board_target[1]))
                ang = math.atan2(ty - hy, tx - hx)
                rx_e, ry_e = hx + math.cos(ang) * 95, hy + math.sin(ang) * 95
                draw_line_p(draw, hx, hy, rx_e, ry_e, fill=EMERALD, width=3.0)
                draw.ellipse([S(rx_e - 4), S(ry_e - 4), S(rx_e + 4), S(ry_e + 4)], fill=AMBER)
            draw.ellipse([S(hx - 5), S(hy - 5), S(hx + 5), S(hy + 5)], fill=EMERALD_SOFT, outline=INK, width=Si(2))
            rx, ry = sh_x + 28, sh_y + (22 if not speaking else 6 - gest * 0.6)
            draw_line_p(draw, sh_x, sh_y + 8, sh_x + 26, sh_y + 28, fill=INK, width=4.2)
            draw_line_p(draw, sh_x + 26, sh_y + 28, rx, ry, fill=INK, width=4.2)

    draw.ellipse([S(head_cx - head_r), S(head_cy - head_r), S(head_cx + head_r), S(head_cy + head_r)], fill=WHITE, outline=INK, width=Si(4.2))
    if role == "dan":
        draw_line_p(draw, head_cx - 10, head_cy - head_r + 2, head_cx - 18, head_cy - head_r - 12, fill=INK, width=3.2)
        draw_line_p(draw, head_cx, head_cy - head_r, head_cx - 2, head_cy - head_r - 16, fill=INK, width=3.2)
        draw_line_p(draw, head_cx + 10, head_cy - head_r + 2, head_cx + 16, head_cy - head_r - 12, fill=INK, width=3.2)
        gx_off = 4
        draw.rectangle([S(head_cx - 16 + gx_off), S(head_cy - 11), S(head_cx - 2 + gx_off), S(head_cy + 1)], outline=BLUE, width=Si(2.4))
        draw.rectangle([S(head_cx + 3 + gx_off), S(head_cy - 11), S(head_cx + 17 + gx_off), S(head_cy + 1)], outline=BLUE, width=Si(2.4))
        draw_line_p(draw, head_cx - 2 + gx_off, head_cy - 5, head_cx + 3 + gx_off, head_cy - 5, fill=BLUE, width=2.2)
        eye_xs = [head_cx - 9 + gx_off, head_cx + 10 + gx_off]
    else:
        pony_sway = math.sin(t * 2.8) * 3
        draw.ellipse([S(head_cx + head_r - 4), S(head_cy - 22), S(head_cx + head_r + 16), S(head_cy - 4 + pony_sway)], fill=INK)
        draw.polygon([
            (S(head_cx + head_r + 4), S(head_cy - 14)),
            (S(head_cx + head_r + 24), S(head_cy + 8 + pony_sway)),
            (S(head_cx + head_r + 10), S(head_cy + 14 + pony_sway)),
        ], fill=INK)
        draw.ellipse([S(head_cx + head_r - 4), S(head_cy - 16), S(head_cx + head_r + 4), S(head_cy - 8)], fill=EMERALD)
        gx_off = -4
        draw.ellipse([S(head_cx - 17 + gx_off), S(head_cy - 12), S(head_cx - 3 + gx_off), S(head_cy + 2)], outline=EMERALD, width=Si(2.4))
        draw.ellipse([S(head_cx + 3 + gx_off), S(head_cy - 12), S(head_cx + 17 + gx_off), S(head_cy + 2)], outline=EMERALD, width=Si(2.4))
        draw_line_p(draw, head_cx - 3 + gx_off, head_cy - 5, head_cx + 3 + gx_off, head_cy - 5, fill=EMERALD, width=2.2)
        eye_xs = [head_cx - 10 + gx_off, head_cx + 10 + gx_off]

    for ex in eye_xs:
        if blink:
            draw_line_p(draw, ex - 3, head_cy - 5, ex + 3, head_cy - 5, fill=INK, width=2.2)
        else:
            draw.ellipse([S(ex - 2.6), S(head_cy - 7.6), S(ex + 2.6), S(head_cy - 2.4)], fill=INK)

    mx, my = head_cx + (3 if role == "dan" else -3), head_cy + 13
    if speaking and lip_open > 0.08:
        mw, mh = 8 + lip_open * 5, 3 + lip_open * 9
        draw.ellipse([S(mx - mw), S(my - mh * 0.55), S(mx + mw), S(my + mh * 0.75)], fill=ROSE if lip_open > 0.45 else INK, outline=INK, width=Si(2.2))
    else:
        draw.arc([S(mx - 9), S(my - 6), S(mx + 9), S(my + 6)], start=20, end=160, fill=INK, width=Si(2.4))

    pill_fill = accent if speaking else soft
    pill_txt = WHITE if speaking else accent
    draw.rounded_rectangle([S(cx - 56), S(base_y + 14), S(cx + 56), S(base_y + 44)], radius=Si(15), fill=pill_fill, outline=accent, width=Si(2))
    label = "DAN · Speaking" if (role == "dan" and speaking) else "DENITTA · Tutor" if (role == "denitta" and speaking) else ("DAN" if role == "dan" else "DENITTA")
    draw_text(draw, cx, base_y + 29, label, font("bold", 12 if speaking else 13), fill=pill_txt, anchor="mm")


def draw_mini_stickman(draw: ImageDraw.ImageDraw, cx, cy, scale=0.45, tint=BLUE, mood="happy", t=0.0, prop=None):
    r = 14 * scale
    hcy = cy - 32 * scale
    draw.ellipse([S(cx - r), S(hcy - r), S(cx + r), S(hcy + r)], fill=WHITE, outline=INK, width=max(1, Si(2.4)))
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

    px, py = cx + 24 * scale, cy - 26 * scale
    if prop == "clock":
        draw.ellipse([S(px - 10 * scale), S(py - 10 * scale), S(px + 10 * scale), S(py + 10 * scale)], fill=WHITE, outline=tint, width=Si(2.2))
        draw_line_p(draw, px, py, px, py - 6 * scale, fill=INK, width=2.0)
        draw_line_p(draw, px, py, px + 5 * scale, py + 2 * scale, fill=tint, width=2.0)
    elif prop == "star":
        pts = [(S(px + (12 if k % 2 == 0 else 5) * scale * math.cos(-math.pi / 2 + k * math.pi / 5)), S(py + (12 if k % 2 == 0 else 5) * scale * math.sin(-math.pi / 2 + k * math.pi / 5))) for k in range(10)]
        draw.polygon(pts, fill=AMBER_SOFT, outline=AMBER)
    elif prop == "megaphone":
        draw.polygon([(S(px - 4 * scale), S(py)), (S(px + 16 * scale), S(py - 9 * scale)), (S(px + 16 * scale), S(py + 9 * scale))], fill=tint, outline=INK)
    elif prop in ("chart", "bulb", "scale", "shield", "gear"):
        draw.rounded_rectangle([S(px - 11 * scale), S(py - 11 * scale), S(px + 11 * scale), S(py + 11 * scale)], radius=Si(5 * scale), fill=WHITE, outline=tint, width=Si(2))
        if prop == "chart":
            draw_line_p(draw, px - 6 * scale, py + 5 * scale, px, py - 2 * scale, fill=tint, width=2.0)
            draw_line_p(draw, px, py - 2 * scale, px + 6 * scale, py - 6 * scale, fill=EMERALD, width=2.0)
        elif prop == "bulb":
            draw.ellipse([S(px - 6 * scale), S(py - 6 * scale), S(px + 6 * scale), S(py + 6 * scale)], fill=AMBER_SOFT, outline=AMBER, width=Si(1.8))
        else:
            draw.ellipse([S(px - 5 * scale), S(py - 5 * scale), S(px + 5 * scale), S(py + 5 * scale)], fill=tint)


# ==================== GENERIC 9-LAYOUT WHITEBOARD RENDERERS ====================

def render_storyboard_scene(d: ImageDraw.ImageDraw, sc: dict, t: float, p: float):
    layout = sc.get("layout", "trap_list")
    spec = sc.get("spec") or {}
    title = sc.get("sceneTitle", "Chapter Overview")

    if layout == "trap_list":
        bg, accent, bdr = THEMES.get(spec.get("theme", "amber"), THEMES["amber"])
        draw_card(d, 248, 108, 784, 54, fill=BLUE_SOFT, outline=BLUE, radius=14, prog=sub_prog(p, 0.0, 0.08))
        draw_text(d, 640, 135, title, font("bold", 20), fill=BLUE, anchor="mm")

        p_left = sub_prog(p, 0.06, 0.14)
        if p_left > 0.04:
            draw_card(d, 252, 180, 298, 294, fill=bg, outline=accent, radius=18, prog=p_left)
            draw_text(d, 401, 200, safe_txt(spec.get("highlightTitle", "Key Concept"))[:30], font("bold", 16), fill=accent, anchor="mt")
            draw_mini_stickman(d, 355, 292, scale=1.22, tint=accent, mood="run", t=t)
            d.ellipse([S(424), S(248), S(502), S(308)], fill=WHITE, outline=accent, width=Si(2.4))
            draw_text(d, 463, 278, safe_txt(spec.get("highlightBadge", "Focus"))[:12], font("bold", 13), fill=accent, anchor="mm")
            draw_wrapped(d, 401, 358, spec.get("highlightSub", ""), font("bold", 13), width_chars=30, line_h=20, fill=INK, align="center", max_lines=2)
            draw_card(d, 272, 418, 258, 40, fill=WHITE, outline=bdr, radius=10, prog=sub_prog(p, 0.22, 0.12))
            draw_text(d, 401, 438, safe_txt(spec.get("highlightFoot", ""))[:36], font("bold", 12), fill=INK, anchor="mm")

        items = (spec.get("items") or [])[:5]
        draw_text(d, 795, 184, safe_txt(spec.get("listTitle", "Core Breakdown:"))[:38], font("bold", 15), fill=ROSE, anchor="mt")
        for idx, it in enumerate(items):
            st = 0.34 + idx * 0.09
            pr = sub_prog(p, st, 0.08)
            if pr > 0.04:
                ry = 216 + idx * 52
                draw_card(d, 568, ry, 448, 44, fill=ROSE_SOFT, outline=ROSE, stroke=2.0, radius=12, prog=pr, active=(st <= p < st + 0.12))
                draw_text(d, 584, ry + 12, f"{idx + 1}. {strip_num_prefix(it.get('title', ''))[:24]}", font("bold", 13), fill=ROSE, anchor="lt")
                draw_text(d, 1004, ry + 13, safe_txt(it.get("sub", ""))[:30], font("reg", 12), fill=INK_MUTED, anchor="rt")

        p_bot = sub_prog(p, 0.78, 0.12)
        if p_bot > 0.04:
            draw_card(d, 252, 492, 764, 74, fill=EMERALD_SOFT, outline=EMERALD, stroke=2.6, radius=16, prog=p_bot, active=True)
            draw_check_icon(d, 300, 517, size=7.5, color=EMERALD)
            draw_text(d, 642, 517, safe_txt(spec.get("bottomTitle", "Exam Takeaway"))[:58], font("bold", 17), fill=EMERALD, anchor="mm")
            draw_text(d, 634, 545, safe_txt(spec.get("bottomSub", ""))[:82], font("reg", 13), fill=INK, anchor="mm")

    elif layout == "pillars":
        draw_card(d, 248, 108, 784, 54, fill=BLUE_SOFT, outline=BLUE, radius=14, prog=sub_prog(p, 0.0, 0.08))
        draw_text(d, 640, 135, safe_txt(spec.get("bannerTitle", title))[:64], font("bold", 20), fill=BLUE, anchor="mm")
        pillars = (spec.get("pillars") or [])[:3]
        for idx, pl in enumerate(pillars):
            st = 0.08 + idx * 0.18
            pr = sub_prog(p, st, 0.12)
            if pr > 0.04:
                bg, bd, _ = THEMES.get(pl.get("theme", "blue"), THEMES["blue"])
                cx = 256 + idx * 260
                draw_card(d, cx, 182, 246, 286, fill=bg, outline=bd, radius=18, prog=pr, active=(st <= p < st + 0.22))
                draw_mini_stickman(d, cx + 116, 250, scale=0.88, tint=bd, mood="happy", t=t, prop=pl.get("prop", "star"))
                draw_wrapped(d, cx + 123, 294, pl.get("title", ""), font("bold", 15), width_chars=22, line_h=19, fill=bd, align="center", max_lines=2)
                for bi, b_txt in enumerate((pl.get("bullets") or [])[:3]):
                    draw_bullet_dot(d, cx + 22, 351 + bi * 38, color=bd)
                    draw_wrapped(d, cx + 32, 342 + bi * 38, safe_txt(b_txt), font("reg", 13), width_chars=24, line_h=17, fill=INK, align="left", max_lines=2)

        p_f = sub_prog(p, 0.72, 0.12)
        if p_f > 0.04 and spec.get("footerArrow"):
            draw_card(d, 270, 488, 740, 74, fill=INDIGO_SOFT, outline=INDIGO, stroke=2.4, radius=16, prog=p_f, active=True)
            draw_text(d, 640, 525, safe_txt(spec.get("footerArrow", ""))[:72], font("bold", 17), fill=INDIGO, anchor="mm")

    elif layout == "quadrant_hub":
        draw_card(d, 248, 106, 784, 50, fill=INDIGO_SOFT, outline=INDIGO, radius=14, prog=sub_prog(p, 0.0, 0.08))
        draw_text(d, 640, 131, safe_txt(spec.get("bannerTitle", title))[:64], font("bold", 19), fill=INDIGO, anchor="mm")
        coords = [(256, 168), (660, 168), (256, 404), (660, 404)]
        quads = (spec.get("quads") or [])[:4]
        for idx, q in enumerate(quads):
            qx, qy = coords[idx]
            st = 0.20 + idx * 0.17
            pr = sub_prog(p, st, 0.10)
            if pr > 0.04:
                bg, bd, _ = THEMES.get(q.get("theme", "blue"), THEMES["blue"])
                draw_arrow_p(d, 640, 366, qx + 182, qy + 79, fill=bd, width=2.8, prog=pr)
                draw_card(d, qx, qy, 364, 158, fill=bg, outline=bd, radius=18, prog=pr, active=(st <= p < st + 0.18))
                draw_text(d, qx + 182, qy + 20, safe_txt(q.get("title", ""))[:32], font("bold", 16), fill=bd, anchor="mt")
                draw_wrapped(d, qx + 182, qy + 52, q.get("question", ""), font("hand", 14), width_chars=32, line_h=20, fill=INK, align="center", max_lines=2)
                draw_text(d, qx + 182, qy + 124, safe_txt(q.get("focus", ""))[:42], font("reg", 12), fill=INK_MUTED, anchor="mt")

        draw_card(d, 548, 334, 184, 62, fill=WHITE, outline=INK, stroke=3.0, radius=22, prog=sub_prog(p, 0.08, 0.10))
        draw_text(d, 640, 365, safe_txt(spec.get("hubLabel", "CORE\nMODEL")), font("bold", 14), fill=INK, anchor="mm", align="center")

    elif layout == "pros_cons":
        draw_card(d, 248, 108, 784, 52, fill=INDIGO_SOFT, outline=INDIGO, radius=14, prog=sub_prog(p, 0.0, 0.08))
        draw_text(d, 640, 134, safe_txt(spec.get("bannerTitle", title))[:64], font("bold", 19), fill=INDIGO, anchor="mm")

        draw_card(d, 250, 178, 378, 390, fill=EMERALD_SOFT, outline=EMERALD, radius=18, prog=sub_prog(p, 0.08, 0.12), active=(0.12 <= p < 0.50))
        draw_text(d, 439, 202, "ADVANTAGES", font("bold", 18), fill=EMERALD, anchor="mt")
        draw_check_icon(d, 514, 211, size=7.5, color=EMERALD)
        for idx, line in enumerate((spec.get("pros") or [])[:5]):
            pr = sub_prog(p, 0.14 + idx * 0.07, 0.08)
            if pr > 0.04:
                ry = 238 + idx * 62
                draw_card(d, 268, ry, 342, 50, fill=WHITE, outline=EMERALD_BORDER, stroke=2, radius=11, prog=pr)
                draw_check_icon(d, 286, ry + 25, size=6.0, color=EMERALD)
                draw_wrapped(d, 304, ry + 11, line, font("bold", 13), width_chars=34, line_h=17, fill=INK, align="left", max_lines=2)

        p_con = sub_prog(p, 0.44, 0.10)
        if p_con > 0.04:
            draw_card(d, 650, 178, 380, 390, fill=ROSE_SOFT, outline=ROSE, radius=18, prog=p_con, active=(p >= 0.48))
            draw_text(d, 825, 202, "DISADVANTAGES", font("bold", 18), fill=ROSE, anchor="mt")
            draw_cross_icon(d, 914, 211, size=6.0, color=ROSE)
            draw_mini_stickman(d, 992, 220, scale=0.62, tint=ROSE, mood="panic", t=t)
            cons = (spec.get("cons") or [])[:4]
            for idx, line in enumerate(cons):
                pr = sub_prog(p, 0.48 + idx * 0.08, 0.08)
                if pr > 0.04:
                    ry = 238 + idx * 62
                    draw_card(d, 668, ry, 344, 50, fill=WHITE, outline=ROSE_BORDER, stroke=2.0, radius=11, prog=pr)
                    draw_cross_icon(d, 686, ry + 25, size=5.2, color=ROSE)
                    draw_wrapped(d, 704, ry + 11, line, font("bold", 13), width_chars=34, line_h=17, fill=INK, align="left", max_lines=2)
            trap = spec.get("examTrap", "")
            pr_t = sub_prog(p, 0.80, 0.10)
            if trap and pr_t > 0.04:
                ry = 238 + 4 * 62
                trap_msg = textwrap.shorten(f"TRAP: {strip_trap_prefix(trap)}", width=74, placeholder="...")
                draw_card(d, 668, ry, 344, 50, fill=AMBER_SOFT, outline=ROSE, stroke=2.4, radius=11, prog=pr_t)
                draw_text(d, 686, ry + 25, "!", font("bold", 17), fill=ROSE, anchor="mm")
                draw_wrapped(d, 704, ry + 11, trap_msg, font("bold", 12), width_chars=39, line_h=16, fill=ROSE, align="left", max_lines=2)

    elif layout == "steps_and_blocks":
        draw_card(d, 248, 108, 784, 52, fill=BLUE_SOFT if p < 0.49 else EMERALD_SOFT, outline=BLUE if p < 0.49 else EMERALD, radius=14, prog=1.0)
        draw_text(d, 640, 134, safe_txt(spec.get("bannerTitle", title))[:64], font("bold", 18), fill=BLUE if p < 0.49 else EMERALD, anchor="mm")
        draw_text(d, 412, 174, safe_txt(spec.get("stepsTitle", "Step-by-Step Sequence"))[:34], font("bold", 16), fill=BLUE, anchor="mt")
        steps = (spec.get("steps") or [])[:4]
        for idx, st_obj in enumerate(steps):
            st = 0.04 + idx * 0.10
            pr = sub_prog(p, st, 0.09)
            if pr > 0.04:
                y = 486 - idx * 80
                x = 256 + idx * 14
                draw_card(d, x, y, 310 - idx * 14, 66, fill=BLUE_SOFT, outline=BLUE, radius=12, prog=pr, active=(st <= p < st + 0.12))
                draw_text(d, x + 14, y + 16, f"{idx + 1}. {strip_num_prefix(st_obj.get('title', ''))[:26]}", font("bold", 14), fill=BLUE, anchor="lt")
                draw_text(d, x + 14, y + 40, safe_txt(st_obj.get("sub", ""))[:32], font("reg", 12), fill=INK_MUTED, anchor="lt")
        if p > 0.08:
            climb = min(max(0, len(steps) - 1), int(clamp(p / 0.45) * max(1, len(steps))))
            draw_mini_stickman(d, 524, 466 - climb * 80, scale=0.60, tint=BLUE, mood="happy", t=t)

        if p > 0.44:
            draw_arrow_p(d, 566, 355, 608, 355, fill=EMERALD, width=3.4, prog=sub_prog(p, 0.45, 0.06))
            draw_text(d, 816, 174, safe_txt(spec.get("blocksTitle", "Core Building Blocks"))[:34], font("bold", 16), fill=EMERALD, anchor="mt")
            blocks = (spec.get("blocks") or [])[:3]
            for idx, b in enumerate(blocks):
                st = 0.52 + idx * 0.13
                pr = sub_prog(p, st, 0.11)
                if pr > 0.04:
                    bg, bd, _ = THEMES.get(b.get("theme", "emerald"), THEMES["emerald"])
                    by = 212 + idx * 116
                    draw_card(d, 616, by, 400, 96, fill=bg, outline=bd, stroke=2.6, radius=16, prog=pr, active=(st <= p < st + 0.16))
                    draw_text(d, 816, by + 30, safe_txt(b.get("title", ""))[:36], font("bold", 16), fill=bd, anchor="mm")
                    draw_wrapped(d, 816, by + 56, b.get("sub", ""), font("bold", 13), width_chars=44, line_h=18, fill=INK, align="center", max_lines=2)

    elif layout == "causal_split":
        draw_card(d, 248, 108, 784, 52, fill=INDIGO_SOFT, outline=INDIGO, radius=14, prog=sub_prog(p, 0.0, 0.08))
        draw_text(d, 640, 134, safe_txt(spec.get("bannerTitle", title))[:64], font("bold", 19), fill=INDIGO, anchor="mm")

        draw_text(d, 424, 174, safe_txt(spec.get("leftTitle", "DRIVERS / INPUTS"))[:36], font("bold", 15), fill=BLUE, anchor="mt")
        for idx, it in enumerate((spec.get("leftItems") or [])[:4]):
            st = 0.08 + idx * 0.09
            pr = sub_prog(p, st, 0.09)
            if pr > 0.04:
                ry = 206 + idx * 66
                draw_card(d, 260, ry, 330, 56, fill=BLUE_SOFT, outline=BLUE, radius=13, prog=pr, active=(st <= p < st + 0.11))
                draw_text(d, 276, ry + 14, safe_txt(it.get("title", ""))[:32], font("bold", 14), fill=BLUE, anchor="lt")
                draw_text(d, 276, ry + 35, safe_txt(it.get("sub", ""))[:40], font("reg", 12), fill=INK_MUTED, anchor="lt")

        draw_arrow_p(d, 598, 335, 658, 335, fill=EMERALD, width=4.0, head=14, prog=sub_prog(p, 0.40, 0.10))

        draw_text(d, 840, 174, safe_txt(spec.get("rightTitle", "OUTCOMES / RESULTS"))[:36], font("bold", 15), fill=EMERALD, anchor="mt")
        r_items = (spec.get("rightItems") or [])[:3]
        gap_y = 92 if len(r_items) == 3 else 118
        for idx, it in enumerate(r_items):
            st = 0.45 + idx * 0.11
            pr = sub_prog(p, st, 0.10)
            if pr > 0.04:
                ry = 208 + idx * gap_y
                rh = 76 if len(r_items) == 3 else 96
                draw_card(d, 666, ry, 350, rh, fill=EMERALD_SOFT, outline=EMERALD, radius=15, prog=pr, active=(st <= p < st + 0.12))
                draw_text(d, 841, ry + rh * 0.34, safe_txt(it.get("title", ""))[:34], font("bold", 16), fill=EMERALD, anchor="mm")
                draw_wrapped(d, 841, ry + rh * 0.56, it.get("sub", ""), font("reg", 12), width_chars=38, line_h=16, fill=INK, align="center", max_lines=2)

        lv = spec.get("leftVerdict") or {}
        rv = spec.get("rightVerdict") or {}
        if sub_prog(p, 0.72, 0.12) > 0.04:
            draw_card(d, 260, 488, 370, 74, fill=BLUE_SOFT, outline=BLUE, radius=14, prog=sub_prog(p, 0.72, 0.12))
            draw_bullet_dot(d, 286, 513, color=BLUE)
            draw_text(d, 450, 513, safe_txt(lv.get("title", ""))[:34], font("bold", 14), fill=BLUE, anchor="mm")
            draw_text(d, 445, 540, safe_txt(lv.get("sub", ""))[:42], font("reg", 12), fill=INK, anchor="mm")

            rv_is_con = bool(re.search(r"\b(?:weak\w*|cons?|risk\w*|limit\w*|fail\w*|miss\w*|trap\w*|cost\w*|flaw\w*|drawback\w*)\b", f"{rv.get('title','')} {rv.get('sub','')}", re.I))
            rv_bg, rv_c = (ROSE_SOFT, ROSE) if rv_is_con else (EMERALD_SOFT, EMERALD)
            draw_card(d, 650, 488, 366, 74, fill=rv_bg, outline=rv_c, radius=14, prog=sub_prog(p, 0.80, 0.12))
            if rv_is_con:
                draw_cross_icon(d, 678, 513, size=5.5, color=ROSE)
            else:
                draw_bullet_dot(d, 678, 513, color=EMERALD)
            draw_text(d, 838, 513, safe_txt(rv.get("title", ""))[:34], font("bold", 14), fill=rv_c, anchor="mm")
            draw_text(d, 833, 540, safe_txt(rv.get("sub", ""))[:42], font("reg", 12), fill=INK, anchor="mm")

    elif layout == "pyramid_tiers":
        draw_card(d, 248, 108, 784, 52, fill=INDIGO_SOFT, outline=INDIGO, radius=14, prog=sub_prog(p, 0.0, 0.08))
        draw_text(d, 640, 134, safe_txt(spec.get("bannerTitle", title))[:64], font("bold", 19), fill=INDIGO, anchor="mm")
        if p > 0.10:
            draw_line_p(d, 640, 174, 290, 558, fill=INDIGO_BORDER, width=2.8, prog=sub_prog(p, 0.10, 0.25))
            draw_line_p(d, 640, 174, 990, 558, fill=INDIGO_BORDER, width=2.8, prog=sub_prog(p, 0.10, 0.25))

        widths = [220, 384, 544, 692]
        ys = [184, 272, 364, 460]
        hs = [76, 80, 84, 88]
        tiers = (spec.get("tiers") or [])[:4]
        for idx, tr in enumerate(tiers):
            st = 0.16 + idx * 0.14
            pr = sub_prog(p, st, 0.12)
            if pr > 0.04:
                bg, bd, _ = THEMES.get(tr.get("theme", "indigo"), THEMES["indigo"])
                tw, ty, th = widths[idx], ys[idx], hs[idx]
                draw_card(d, 640 - tw / 2, ty, tw, th, fill=bg, outline=bd, stroke=2.6, radius=14, prog=pr, active=(st <= p < st + 0.16))
                draw_text(d, 640, ty + th * 0.34, safe_txt(tr.get("label", ""))[:40], font("bold", 15), fill=bd, anchor="mm")
                draw_text(d, 640, ty + th * 0.70, safe_txt(tr.get("sub", ""))[:58], font("bold", 13), fill=INK, anchor="mm")

        p_sides = sub_prog(p, 0.72, 0.14)
        if p_sides > 0.05:
            draw_arrow_p(d, 300, 442, 300, 344, fill=BLUE, width=3.2, prog=p_sides)
            draw_card(d, 238, 260, 126, 68, fill=WHITE, outline=BLUE, radius=12, prog=p_sides)
            draw_text(d, 301, 294, safe_txt(spec.get("leftBadge", "EXTERNAL\nFit")).replace(" ", "\n", 1), font("bold", 12), fill=BLUE, anchor="mm", align="center")
            draw_arrow_p(d, 980, 442, 980, 344, fill=EMERALD, width=3.2, prog=p_sides)
            draw_card(d, 916, 260, 126, 68, fill=WHITE, outline=EMERALD, radius=12, prog=p_sides)
            draw_text(d, 979, 294, safe_txt(spec.get("rightBadge", "INTERNAL\nFit")).replace(" ", "\n", 1), font("bold", 12), fill=EMERALD, anchor="mm", align="center")

    elif layout == "formula_lab":
        draw_card(d, 248, 108, 784, 52, fill=INDIGO_SOFT, outline=INDIGO, radius=14, prog=sub_prog(p, 0.0, 0.08))
        draw_text(d, 640, 134, safe_txt(spec.get("bannerTitle", title))[:64], font("bold", 19), fill=INDIGO, anchor="mm")
        fms = (spec.get("formulas") or [])[:3]
        card_h = 84 if len(fms) == 3 else 124
        step_y = 98 if len(fms) == 3 else 142
        for idx, fm in enumerate(fms):
            st = 0.08 + idx * 0.20
            pr = sub_prog(p, st, 0.12)
            if pr > 0.04:
                bg, bd, _ = THEMES.get(fm.get("theme", "blue"), THEMES["blue"])
                fy = 176 + idx * step_y
                draw_card(d, 256, fy, 768, card_h, fill=bg, outline=bd, stroke=2.4, radius=15, prog=pr, active=(st <= p < st + 0.22))
                draw_text(d, 276, fy + 16, safe_txt(fm.get("name", ""))[:44], font("bold", 16), fill=bd, anchor="lt")
                draw_card(d, 274, fy + 40, 732, 34, fill=WHITE, outline=bd, stroke=1.6, radius=9, prog=pr)
                draw_text(d, 290, fy + 57, safe_txt(fm.get("equation", ""))[:74], font("bold", 14), fill=INK, anchor="lm")
                if len(fms) <= 2 and fm.get("takeaway"):
                    draw_text(d, 276, fy + 94, safe_txt(fm.get("takeaway", ""))[:78], font("reg", 13), fill=INK_MUTED, anchor="lt")
                elif fm.get("takeaway"):
                    draw_text(d, 1004, fy + 22, safe_txt(fm.get("takeaway", ""))[:36], font("reg", 12), fill=INK_MUTED, anchor="rt")

        p_pit = sub_prog(p, 0.72, 0.14)
        if p_pit > 0.04:
            draw_card(d, 256, 486, 768, 80, fill=AMBER_SOFT, outline=ROSE, stroke=2.6, radius=16, prog=p_pit, active=True)
            draw_text(d, 280, 508, f"!  {safe_txt(spec.get('pitfallTitle', 'EXAM PITFALL'))[:44]}", font("bold", 16), fill=ROSE, anchor="lt")
            draw_wrapped(d, 280, 533, spec.get("pitfallText", ""), font("bold", 13), width_chars=82, line_h=18, fill=INK, align="left", max_lines=2)

    else:  # "takeaway_finale"
        draw_card(d, 248, 108, 784, 54, fill=EMERALD_SOFT, outline=EMERALD, radius=14, prog=sub_prog(p, 0.0, 0.08))
        draw_text(d, 640, 135, safe_txt(spec.get("bannerTitle", title))[:64], font("bold", 19), fill=EMERALD, anchor="mm")
        lb = spec.get("leftBox") or {}
        rb = spec.get("rightBox") or {}
        draw_card(d, 258, 178, 372, 126, fill=BLUE_SOFT, outline=BLUE, radius=16, prog=sub_prog(p, 0.05, 0.14))
        draw_text(d, 444, 198, safe_txt(lb.get("title", "Core Concepts"))[:28], font("bold", 16), fill=BLUE, anchor="mt")
        for bi, b in enumerate((lb.get("bullets") or [])[:2]):
            by = 230 + bi * 35
            draw_bullet_dot(d, 276, by + 7, color=BLUE)
            draw_wrapped(d, 288, by, b, font("reg", 13), width_chars=40, line_h=15, fill=INK, align="left", max_lines=2)

        draw_card(d, 650, 178, 366, 126, fill=INDIGO_SOFT, outline=INDIGO, radius=16, prog=sub_prog(p, 0.16, 0.14))
        draw_text(d, 833, 198, safe_txt(rb.get("title", "Key Takeaways"))[:28], font("bold", 16), fill=INDIGO, anchor="mt")
        for bi, b in enumerate((rb.get("bullets") or [])[:2]):
            by = 230 + bi * 35
            draw_bullet_dot(d, 668, by + 7, color=INDIGO)
            draw_wrapped(d, 680, by, b, font("reg", 13), width_chars=39, line_h=15, fill=INK, align="left", max_lines=2)

        p_gold = sub_prog(p, 0.42, 0.14)
        if p_gold > 0.04:
            draw_card(d, 258, 322, 758, 246, fill=AMBER_SOFT, outline=AMBER, stroke=3.0, radius=20, prog=p_gold, active=True)
            draw_text(d, 637, 346, safe_txt(spec.get("goldenTitle", "GOLDEN APM EXAM BLUEPRINT"))[:48], font("bold", 18), fill=AMBER, anchor="mt")
            for idx, r_txt in enumerate((spec.get("rules") or [])[:3]):
                pr = sub_prog(p, 0.48 + idx * 0.14, 0.10)
                if pr > 0.04:
                    ry = 384 + idx * 54
                    draw_card(d, 282, ry, 710, 44, fill=WHITE, outline=EMERALD if idx == 2 else AMBER_BORDER, radius=12, prog=pr)
                    draw_text(d, 300, ry + 22, safe_txt(r_txt)[:74], font("bold", 14), fill=INK, anchor="lm")


def get_caption_segment(cue: dict, t: float) -> str:
    txt = cue["text"]
    s0, s1 = cue["startSec"], cue["endSec"]
    dur = max(0.5, s1 - s0)
    frac = clamp((t - s0) / dur)
    words = txt.split()
    if len(words) <= 14:
        return txt
    chunk_size = 14
    chunks = [" ".join(words[i:i + chunk_size]) for i in range(0, len(words), chunk_size)]
    return chunks[min(len(chunks) - 1, int(frac * len(chunks)))]


def render_single_frame(t: float, tl: dict, backdrop: Image.Image) -> Image.Image:
    env_fps = tl["envFps"]
    total_dur = tl["totalDurationSec"]
    scenes = tl["scenes"]
    cues = tl["cues"]
    lip_env = tl["lipEnv"]

    env_idx = min(len(lip_env) - 1, max(0, int(round(t * env_fps))))
    lip = lip_env[env_idx] if lip_env else 0.0

    cur_idx = 0
    for s_i, sc in enumerate(scenes):
        if t >= sc["startSec"]:
            cur_idx = s_i
    sc = scenes[cur_idx]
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

    if sc.get("layout") == "takeaway_finale" and p > 0.42:
        dan_pose, den_pose = "celebrate", "celebrate"
    else:
        dan_pose = "ask" if dan_speaking and p < 0.25 else ("point_board" if dan_speaking else "think")
        den_pose = "explain"

    bx = 780 + math.sin(p * math.pi * 2) * 140
    by = 230 + p * 240

    frame = backdrop.copy()
    d = ImageDraw.Draw(frame)

    draw_text(d, OUT_W - 40, 47, f"{cur_idx + 1:02d}/08 · {textwrap.shorten(sc['sceneTitle'], width=44, placeholder='...')}", font("bold", 15), fill=INK_MUTED, anchor="rm")
    draw_text(d, 134, 61, "Dan & Denitta · Gemini TTS Stickman Study Video", font("hand", 13), fill=BLUE, anchor="lm")

    prog_w = (OUT_W - 88) * clamp(t / max(1.0, total_dur))
    d.rounded_rectangle([S(44), S(82), S(OUT_W - 44), S(87)], radius=Si(3), fill=(226, 232, 240))
    if prog_w > 4:
        d.rounded_rectangle([S(44), S(82), S(44 + prog_w), S(87)], radius=Si(3), fill=BLUE if dan_speaking else EMERALD)

    render_storyboard_scene(d, sc, t, p)

    draw_stickman(d, 114, 520, "dan", t, dan_speaking, lip if dan_speaking else 0.0, pose=dan_pose)
    draw_stickman(d, OUT_W - 114, 520, "denitta", t, den_speaking, lip if den_speaking else 0.0, pose=den_pose, board_target=(bx, by))

    d.rounded_rectangle([S(40), S(602), S(OUT_W - 40), S(696)], radius=Si(18), fill=WHITE, outline=(203, 213, 225), width=Si(2.2))
    if active_cue:
        sp_c = BLUE if active_cue["speaker"] == "Dan" else EMERALD
        sp_bg = BLUE_SOFT if active_cue["speaker"] == "Dan" else EMERALD_SOFT
        d.rounded_rectangle([S(56), S(620), S(162), S(678)], radius=Si(12), fill=sp_bg, outline=sp_c, width=Si(2))
        draw_text(d, 109, 649, active_cue["speaker"].upper(), font("bold", 15), fill=sp_c, anchor="mm")
        lines = textwrap.wrap(get_caption_segment(active_cue, t), width=68)[:2]
        if len(lines) == 1:
            draw_text(d, 182, 649, lines[0], font("bold", 19), fill=INK, anchor="lm")
        else:
            draw_text(d, 182, 632, lines[0], font("bold", 18), fill=INK, anchor="lm")
            draw_text(d, 182, 664, lines[1], font("bold", 18), fill=INK, anchor="lm")
    else:
        draw_text(d, OUT_W / 2, 649, f"Chapter {tl['chapter']} · {tl['chapterTitle']}", font("hand", 18), fill=INK_MUTED, anchor="mm")

    return frame.resize((OUT_W, OUT_H), Image.Resampling.BILINEAR)


def render_chunk_task(args):
    c_idx, frame_start, frame_end, timeline_path, out_part_mp4, err_log_path = args
    tl = json.load(open(timeline_path, encoding="utf-8"))
    backdrop = make_paper_backdrop(tl["chapter"], tl["chapterTitle"])

    with open(err_log_path, "wb") as err_fh:
        ff_proc = subprocess.Popen(
            [
                FFMPEG_BIN, "-nostdin", "-y",
                "-f", "rawvideo", "-pix_fmt", "rgb24",
                "-s", f"{OUT_W}x{OUT_H}", "-r", str(RENDER_FPS), "-i", "-",
                "-c:v", "libx264", "-preset", "medium", "-crf", "24",
                "-tune", "stillimage", "-pix_fmt", "yuv420p", "-g", str(RENDER_FPS * 2),
                out_part_mp4,
            ],
            stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=err_fh,
        )
        total_chunk = frame_end - frame_start
        for offset, f_i in enumerate(range(frame_start, frame_end)):
            out_img = render_single_frame(f_i / RENDER_FPS, tl, backdrop)
            ff_proc.stdin.write(out_img.tobytes())
            if c_idx == 0 and offset > 0 and offset % 240 == 0:
                print(f"  Render progress: {offset}/{total_chunk} frames (Worker 0)", flush=True)
        ff_proc.stdin.close()
        rc = ff_proc.wait()

    if rc != 0:
        err_txt = open(err_log_path, encoding="utf-8", errors="replace").read()
        raise RuntimeError(f"Chunk {c_idx} failed ({rc}): {err_txt[-400:]}")
    return out_part_mp4


def render_video(tl: dict, ch_scratch: str) -> str:
    os.makedirs(VIDEO_DIR, exist_ok=True)
    ch_num = tl["chapter"]
    out_mp4 = os.path.join(VIDEO_DIR, f"ch{ch_num:02d}.mp4")
    total_frames = int(math.ceil(tl["totalDurationSec"] * RENDER_FPS))
    workers = min(8, max(2, os.cpu_count() or 4))
    chunk_len = math.ceil(total_frames / workers)
    tl_path = os.path.join(ch_scratch, "timeline.json")

    with tempfile.TemporaryDirectory() as tmpdir:
        tasks = []
        for idx in range(workers):
            f0, f1 = idx * chunk_len, min(total_frames, (idx + 1) * chunk_len)
            if f0 < f1:
                tasks.append((idx, f0, f1, tl_path, os.path.join(tmpdir, f"p_{idx:02d}.mp4"), os.path.join(tmpdir, f"p_{idx:02d}.log")))
        print(f"Rendering Ch {ch_num:02d}: {total_frames} frames @ {RENDER_FPS}fps ({len(tasks)} workers)...", flush=True)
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
                "-i", tl["masterWav"],
                "-c:v", "copy", "-c:a", "aac", "-b:a", "80k", "-ar", "24000",
                "-movflags", "+faststart", "-shortest", out_mp4,
            ],
            stdin=subprocess.DEVNULL, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )

    # Verify clean decode via ffmpeg -v error
    chk = subprocess.run(
        [FFMPEG_BIN, "-nostdin", "-v", "error", "-i", out_mp4, "-f", "null", "-"],
        stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
    )
    if chk.returncode != 0 or chk.stderr.strip():
        raise RuntimeError(f"MP4 verification failed for Ch {ch_num}: {chk.stderr[:300]}")
    return out_mp4


def update_chapter_podcasts_json(ch: dict, storyboard: dict, tl: dict, out_mp4: str):
    ch_num = ch["chapter"]
    out_mp3 = os.path.join(AUDIO_DIR, f"ch{ch_num:02d}.mp3")
    pods = json.load(open(PODCASTS_JSON, encoding="utf-8"))
    turns = []
    for sc in storyboard["scenes"]:
        turns.append({"speaker": "Dan", "text": safe_txt(sc["danText"])})
        turns.append({"speaker": "Denitta", "text": safe_txt(sc["denittaText"])})
    words = sum(len(t["text"].split()) for t in turns)

    new_entry = {
        "chapter": ch_num,
        "title": ch["title"],
        "syllabusArea": ch.get("syllabusArea", ""),
        "pocketPdfUrl": ch["pocketPdfUrl"],
        "sourceWordCount": next((p.get("sourceWordCount", 0) for p in pods if p["chapter"] == ch_num), 0),
        "turns": turns,
        "cues": [
            {
                "speaker": c["speaker"],
                "text": c["text"],
                "startFraction": c["startFraction"],
                "endFraction": c["endFraction"],
            }
            for c in tl["cues"]
        ],
        "podcastWords": words,
        "audioUrl": f"./hub/audio/chapters/ch{ch_num:02d}.mp3",
        "durationSec": round(tl["totalDurationSec"]),
        "audioSizeBytes": os.path.getsize(out_mp3),
        "videoUrl": f"./hub/video/chapters/ch{ch_num:02d}.mp4",
        "videoSizeBytes": os.path.getsize(out_mp4),
        "ttsEngine": tl.get("ttsEngine", "gemini-3.8-flash-tts"),
    }

    updated = [new_entry if p["chapter"] == ch_num else p for p in pods]
    with open(PODCASTS_JSON, "w", encoding="utf-8") as f:
        json.dump(updated, f, ensure_ascii=False, indent=2)


def bump_sw_cache():
    sw_path = os.path.join(ROOT, "sw.js")
    src = open(sw_path, encoding="utf-8").read()
    m = re.search(r"CACHE_NAME\s*=\s*'apm-study-hub-v(\d+)'", src)
    if m:
        nxt = int(m.group(1)) + 1
        src = re.sub(r"CACHE_NAME\s*=\s*'apm-study-hub-v\d+'", f"CACHE_NAME = 'apm-study-hub-v{nxt}'", src, count=1)
        open(sw_path, "w", encoding="utf-8").write(src)
        return f"apm-study-hub-v{nxt}"
    return ""


def git_commit_and_push(ch_num: int, ch_title: str):
    env = os.environ.copy()
    env["GIT_TERMINAL_PROMPT"] = "0"
    files = [
        f"hub/video/chapters/ch{ch_num:02d}.mp4",
        f"hub/audio/chapters/ch{ch_num:02d}.mp3",
        "hub/data/chapter-podcasts.json",
        "sw.js",
        "hub/scripts/build_chapter_stickman_video.py",
    ]
    if subprocess.check_output(["git", "status", "--porcelain", "hub/app.js"], cwd=ROOT, text=True).strip():
        files.append("hub/app.js")
    subprocess.run(["git", "add", *files], cwd=ROOT, check=True, env=env)
    msg = f"Add Ch {ch_num:02d} Gemini TTS Stickman explainer video ({ch_title})"
    subprocess.run(["git", "commit", "-m", msg], cwd=ROOT, check=True, env=env)
    subprocess.run(["git", "push", "origin", "main"], cwd=ROOT, check=True, env=env)
    rev = subprocess.check_output(["git", "rev-parse", "--short", "HEAD"], cwd=ROOT, text=True).strip()
    print(f"GIT PUSHED Ch {ch_num:02d}: commit {rev} -> origin/main", flush=True)


def process_chapter(ch_num: int, keys: list[tuple[str, str]], preview_only: bool = False, do_push: bool = True):
    ch_scratch = os.path.join(SCRATCH_ROOT, f"ch{ch_num:02d}")
    os.makedirs(ch_scratch, exist_ok=True)
    ch, bundle = build_chapter_source_bundle(ch_num)
    storyboard = generate_storyboard_and_script(ch, bundle, keys, os.path.join(ch_scratch, "storyboard.json"))

    if preview_only:
        p_dir = os.path.join(ch_scratch, "previews")
        os.makedirs(p_dir, exist_ok=True)
        backdrop = make_paper_backdrop(ch["chapter"], ch["title"])
        tl_mock = {
            "chapter": ch_num,
            "chapterTitle": ch["title"],
            "totalDurationSec": 360.0,
            "envFps": 1,
            "lipEnv": [0.6],
            "scenes": [
                {
                    "scene": s["scene"],
                    "sceneTitle": safe_txt(s["sceneTitle"]),
                    "layout": s["layout"],
                    "spec": s["spec"],
                    "startSec": (s["scene"] - 1) * 45.0,
                    "switchSec": (s["scene"] - 1) * 45.0 + 16.0,
                    "endSec": s["scene"] * 45.0,
                }
                for s in storyboard["scenes"]
            ],
            "cues": [
                {
                    "speaker": "Denitta",
                    "text": safe_txt(s["denittaText"]),
                    "startSec": (s["scene"] - 1) * 45.0 + 16.0,
                    "endSec": s["scene"] * 45.0,
                }
                for s in storyboard["scenes"]
            ],
        }
        for s in tl_mock["scenes"]:
            img = render_single_frame(s["startSec"] + 38.0, tl_mock, backdrop)
            img.save(os.path.join(p_dir, f"scene_{s['scene']:02d}.png"))
        print(f"Previews saved in {p_dir}", flush=True)
        return

    tl = synthesize_chapter_audio(ch, storyboard, keys, ch_scratch)
    out_mp4 = render_video(tl, ch_scratch)
    size_mb = os.path.getsize(out_mp4) / (1024 * 1024)
    print(f"READY Ch {ch_num:02d}: {out_mp4} ({size_mb:.2f} MB, {tl['totalDurationSec']/60:.2f} min)", flush=True)

    update_chapter_podcasts_json(ch, storyboard, tl, out_mp4)
    sw_ver = bump_sw_cache()
    print(f"Updated chapter-podcasts.json + sw.js ({sw_ver})", flush=True)
    if do_push:
        git_commit_and_push(ch_num, ch["title"])


def main():
    keys = load_api_keys()
    if not keys:
        raise RuntimeError("No Gemini API key configured.")
    preview_only = "--preview" in sys.argv
    no_push = "--no-push" in sys.argv
    target_chapters = [i for i in range(1, 17) if i != 13]
    for arg in sys.argv[1:]:
        if arg.startswith("--chapters="):
            target_chapters = [int(x) for x in arg.split("=", 1)[1].split(",") if x.strip().isdigit()]

    for ch_num in target_chapters:
        print(f"\n================ CHAPTER {ch_num:02d} ================", flush=True)
        process_chapter(ch_num, keys, preview_only=preview_only, do_push=(not no_push))


if __name__ == "__main__":
    main()
