import json
import math
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.sax.saxutils as xml_esc

import pymupdf
from reportlab.lib.colors import HexColor
from reportlab.lib.enums import TA_LEFT, TA_CENTER
from reportlab.lib.styles import ParagraphStyle
from reportlab.pdfgen import canvas
from reportlab.platypus import (
    BaseDocTemplate,
    Flowable,
    Frame,
    KeepTogether,
    NextPageTemplate,
    PageBreak,
    PageTemplate,
    Paragraph,
    Spacer,
    Table,
    TableStyle,
)

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
SOURCES_JSON = r"C:\Users\plakk\.gemini\antigravity\brain\2ff13de2-4a0c-4c32-8ec9-69a6251b3cef\scratch\runthrough\sources_extracted.json"
CACHE_DIR = r"C:\Users\plakk\.gemini\antigravity\brain\2ff13de2-4a0c-4c32-8ec9-69a6251b3cef\scratch\runthrough\sections"
OUT_PDF = os.path.join(ROOT, "newshyy", "RunThrough.pdf")
CHAPTERS_PATH = os.path.join(ROOT, "hub", "data", "chapters.json")
FORMULAS_PATH = os.path.join(ROOT, "hub", "data", "formulas.json")

# Exact Kaplan Pocket Notes (KapPok) landscape geometry & colors
W, H = 461.528, 339.638
CYAN = HexColor("#00A6DC")
CYAN_LIGHT = HexColor("#33BBE8")
CYAN_SOFT = HexColor("#D8F3FC")
NAVY = HexColor("#25296E")
LAVENDER = HexColor("#ECEEF6")
SPINE = HexColor("#C6CAE3")
WHITE = HexColor("#FFFFFF")
AMBER_BG = HexColor("#FEF3C7")
AMBER_BD = HexColor("#D97706")
ROSE_BG = HexColor("#FFE4E6")
ROSE_BD = HexColor("#E11D48")
SLATE_MUTED = HexColor("#475569")

SAFE_REPLACE = {
    "\u2014": "-", "\u2013": "-", "\u2018": "'", "\u2019": "'",
    "\u201c": '"', "\u201d": '"', "\u2192": "->", "\u2190": "<-",
    "\u00d7": "x", "\u00f7": "/", "\u2212": "-", "\u00b2": "^2",
    "\u2264": "<=", "\u2265": ">=", "\u2260": "!=", "\u2248": "~",
    "\u2022": "-", "\u00ae": "", "\u2122": "", "\u221a": "sqrt ",
    "\u03a3": "Sum", "\u00a3": "GBP ",
}


def clean_txt(s: str) -> str:
    out = str(s or "")
    for k, v in SAFE_REPLACE.items():
        out = out.replace(k, v)
    out = out.encode("latin-1", "replace").decode("latin-1")
    return re.sub(r"\s+", " ", out).strip()


def esc_xml(s: str) -> str:
    return xml_esc.escape(clean_txt(s))


def clean_rich_xml(s: str) -> str:
    txt = clean_txt(s)
    # Convert accidental Markdown emphasis to inline XML before protecting tags
    txt = re.sub(r"\*\*(.+?)\*\*", r"<b>\1</b>", txt)
    txt = re.sub(r"(?<![<\w])\*([^*\n]+?)\*(?![>\w])", r"<i>\1</i>", txt)
    # Protect only <b>, </b>, <i>, </i> tags cleanly, escape everything else, then balance tags
    tokens = []
    def _keep(m):
        tokens.append(m.group(0).lower())
        return f"\x00TAG{len(tokens) - 1}\x00"
    protected = re.sub(r"</?(?:b|i)>", _keep, txt, flags=re.I)
    escaped = xml_esc.escape(protected)
    def _restore(m):
        return tokens[int(m.group(1))]
    restored = re.sub(r"\x00TAG(\d+)\x00", _restore, escaped)
    # Strip unbalanced tags safely using simple stack
    for tag in ("b", "i"):
        opens = len(re.findall(fr"<{tag}>", restored))
        closes = len(re.findall(fr"</{tag}>", restored))
        if opens != closes:
            restored = re.sub(fr"</?{tag}>", "", restored)
    return restored


def safe_paragraph(markup: str, style: ParagraphStyle) -> Paragraph:
    try:
        return Paragraph(markup, style)
    except Exception:
        return Paragraph(xml_esc.escape(re.sub(r"<[^>]+>", "", markup)), style)


def load_api_keys() -> list[tuple[str, str]]:
    keys = []
    for var in ("PODCAST_GEMINI_API_KEY", "GEMINI_API_KEY"):
        val = os.environ.get(var, "").strip()
        if val and not any(v == val for _, v in keys):
            keys.append((var, val))
    env_path = os.path.join(ROOT, ".env")
    if os.path.exists(env_path):
        with open(env_path, encoding="utf-8") as f:
            for ln in f:
                m = re.match(r"^GEMINI_API_KEY\s*=\s*(.+)$", ln.strip())
                if m:
                    val = m.group(1).strip().strip("\"'")
                    if val and not any(v == val for _, v in keys):
                        keys.append(("env", val))
    return keys


def polish_continuity(sec_doc: dict) -> dict:
    """Replace isolated 'chapter' phrasing, strip Stage prefix duplication, fix headings & formulas."""
    def _fix(s: str) -> str:
        s = re.sub(r"\b([Tt])his chapter\b", lambda m: ("This" if m.group(1) == "T" else "this") + " stage", s)
        s = re.sub(r"\b([Tt])he chapter\b", lambda m: ("This" if m.group(1) == "T" else "this") + " stage", s)
        s = re.sub(r"\b([Ii])n earlier chapters\b", lambda m: ("Earlier" if m.group(1) == "I" else "earlier") + " in our RunThrough", s)
        s = re.sub(r"\b([Pp])revious chapter\b", lambda m: ("Previous" if m.group(1) == "P" else "previous") + " stage", s)
        s = re.sub(r"\b([Nn])ext chapter\b", lambda m: ("Next" if m.group(1) == "N" else "next") + " stage", s)
        return s
    for k in ("bridgeHook", "examFocus", "runningHeader"):
        if sec_doc.get(k):
            sec_doc[k] = _fix(sec_doc[k])
    if sec_doc.get("runningHeader"):
        sec_doc["runningHeader"] = re.sub(r"^(?:Stage|Part|Chapter)\s*\d+\s*[:\.\-\u00b7]*\s*", "", sec_doc["runningHeader"], flags=re.I).strip()
    seen_fm = set()
    clean_blocks = []
    for b in sec_doc.get("blocks", []):
        if not isinstance(b, dict):
            continue
        b.pop("bridgeHook", None)
        if not b.get("heading"):
            m_b = re.search(r"<b>([^<]{3,40})</b>", " ".join(str(x) for x in b.get("paragraphs", [])))
            b["heading"] = m_b.group(1).strip(" .:") if m_b else "Further Application & Extensions"
        b["heading"] = _fix(str(b["heading"]))
        b["paragraphs"] = [_fix(str(p)) for p in (b.get("paragraphs") or [])]
        b["bullets"] = [_fix(str(x)) for x in (b.get("bullets") or [])]
        if b.get("examTrap"):
            b["examTrap"] = _fix(str(b["examTrap"]))
        dedup_fm = []
        for fm in (b.get("formulas") or []):
            if isinstance(fm, str):
                fm = {"name": "Key Formula", "expr": fm.strip(), "note": ""} if fm.strip() else None
            if not isinstance(fm, dict):
                continue
            key_n = clean_txt(fm.get("name", "")).lower() or clean_txt(fm.get("expr", "")).lower()
            if key_n and key_n not in seen_fm:
                seen_fm.add(key_n)
                dedup_fm.append({
                    "name": str(fm.get("name", "Key Formula")),
                    "expr": str(fm.get("expr", "")),
                    "note": str(fm.get("note", "")),
                })
        b["formulas"] = dedup_fm
        clean_blocks.append(b)
    sec_doc["blocks"] = clean_blocks
    return sec_doc


def call_gemini_json(system_prompt: str, user_msg: str, keys: list[tuple[str, str]]) -> dict | None:
    def _build_body(include_thinking: bool) -> bytes:
        gc = {
            "temperature": 0.4,
            "maxOutputTokens": 12288,
            "responseMimeType": "application/json",
        }
        if include_thinking:
            gc["thinkingConfig"] = {"thinkingBudget": 512}
        return json.dumps({
            "systemInstruction": {"parts": [{"text": system_prompt}]},
            "contents": [{"role": "user", "parts": [{"text": user_msg}]}],
            "generationConfig": gc,
        }).encode("utf-8")

    # Fast candidate rotation across healthy keys & preview/latest endpoints
    candidates = []
    for kname, api_key in keys:
        if kname != "env":
            candidates.append((kname, api_key, "gemini-2.5-flash", True))
    for kname, api_key in keys:
        candidates.append((kname, api_key, "gemini-3-flash-preview", True))
    for kname, api_key in keys:
        candidates.append((kname, api_key, "gemini-3.1-flash-lite-preview", False))
    for kname, api_key in keys:
        candidates.append((kname, api_key, "gemini-flash-latest", True))

    dead = set()
    for round_idx in range(5):
        for kname, api_key, model, use_think in candidates:
            if (kname, model) in dead:
                continue
            url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={urllib.parse.quote(api_key)}"
            req = urllib.request.Request(url, data=_build_body(use_think), headers={"Content-Type": "application/json"}, method="POST")
            try:
                with urllib.request.urlopen(req, timeout=75) as resp:
                    obj = json.loads(resp.read().decode("utf-8"))
                raw = "".join(p.get("text", "") for p in obj["candidates"][0]["content"]["parts"])
                return json.loads(raw)
            except urllib.error.HTTPError as e:
                body = e.read().decode("utf-8", "replace")
                if e.code in (400, 404) or (e.code == 429 and any(k in body.lower() for k in ("perday", "daily", '"limit":0', '"limit": 0'))):
                    dead.add((kname, model))
                    continue
                if e.code in (429, 500, 503):
                    print(f"    [{kname}/{model} HTTP {e.code}, rotating]", flush=True)
                    time.sleep(2)
                    continue
                raise RuntimeError(f"Gemini HTTP {e.code} ({kname}/{model}): {body[:260]}")
            except Exception as ex:
                print(f"    [{kname}/{model} err: {ex}]", flush=True)
                time.sleep(2)
        wait_s = min(30, 6 * (round_idx + 1))
        print(f"    [all endpoints busy round {round_idx+1}/5, pausing {wait_s}s]", flush=True)
        time.sleep(wait_s)
    return None


def enrich_ch15_16(item: dict) -> str:
    if item["chapter"] not in (15, 16):
        return ""
    chapters = json.load(open(CHAPTERS_PATH, encoding="utf-8"))
    ch = next((c for c in chapters if c["chapter"] == item["chapter"]), {})
    rel = (ch.get("pdfUrl") or "").lstrip("./").replace("/", os.sep)
    p = os.path.join(ROOT, rel) if rel else ""
    if p and os.path.exists(p):
        d = pymupdf.open(p)
        return "\n".join(pg.get_text("text") for pg in d)[:9000]
    return ""


def count_section_words(sec_doc: dict) -> int:
    w = len(str(sec_doc.get("bridgeHook", "")).split()) + len(str(sec_doc.get("examFocus", "")).split())
    for b in sec_doc.get("blocks", []):
        if not isinstance(b, dict):
            continue
        w += len(str(b.get("heading", "")).split())
        w += sum(len(str(p).split()) for p in (b.get("paragraphs") or []))
        w += sum(len(str(x).split()) for x in (b.get("bullets") or []))
        w += len(str(b.get("examTrap", "")).split())
        for f in (b.get("formulas") or []):
            if isinstance(f, dict):
                w += len(str(f.get("name", "")).split()) + len(str(f.get("expr", "")).split()) + len(str(f.get("note", "")).split())
            elif isinstance(f, str):
                w += len(f.split())
    return w


def author_section(idx: int, item: dict, prev_title: str, next_title: str, keys: list[tuple[str, str]]) -> dict:
    cnum = item["chapter"]
    cache_path = os.path.join(CACHE_DIR, f"stage_{cnum:02d}.json")
    min_words = 850 if cnum <= 14 else 550
    if os.path.exists(cache_path):
        cached = polish_continuity(json.load(open(cache_path, encoding="utf-8")))
        wc = count_section_words(cached)
        if wc >= min_words and cached.get("blocks"):
            with open(cache_path, "w", encoding="utf-8") as f:
                json.dump(cached, f, ensure_ascii=False, indent=2)
            print(f"CACHED Stage {cnum:02d}: {wc} words, {len(cached['blocks'])} blocks", flush=True)
            return cached

    extra_study = enrich_ch15_16(item)
    target_band = "950 to 1,250 words (~8 minutes comfortable study reading)" if cnum <= 14 else "600 to 850 words (~5 minutes reading)"
    block_count = "5 to 7 focused blocks" if cnum <= 14 else "3 to 5 focused blocks"

    system_prompt = """You are distilling Babi Notes and Kaplan Pocket Notes into ONE continuous, flowing, ultra-readable ACCA APM master revision book ("The RunThrough") written in the crisp, friendly, authoritative style of Kaplan Pocket Notes.

CRITICAL GOALS:
1. NOT SEPARATE CHAPTERS: Write this section as a seamless continuation of ONE single unified narrative (like reading one unbroken book). NEVER use the word "chapter" ("this chapter", "previous chapter", etc.). Start `bridgeHook` by picking up directly from the previous topic, and guide the logic smoothly toward the next topic!
2. ~8-MINUTE READ WITH ZERO MISSING POINTS: Simple, clear, plain English so a candidate absorbs every idea smoothly in ~8 minutes, while preserving ALL necessary syllabus models, classifications, distinctions, formulas, advantages/disadvantages, steps, and examiner traps from BOTH Babi Notes and KapPok!
3. CRISP TEACHING VALUE: Bold key terms with `<b>...</b>` inside `paragraphs` and `bullets` (valid inline tags ONLY: `<b>`, `<i>`, nothing else). Keep paragraphs 2-4 crisp sentences.
4. FORMULAS & TRAPS: Preserve EVERY key formula from FORMULAS FOR THIS TOPIC inside `formulas` arrays of relevant blocks, plus concrete `examTrap` insights.
5. DIAGRAM CARD: Design ONE `diagram` object (KapPok cyan hub-and-spokes box) with a concise `title` (<=32 chars), `hubLabel` (<=28 chars), and 4 to 6 outer `spokes` (each <=16 words)."""

    prev_txt = f"Previous topic just completed: \"{prev_title}\"" if prev_title else "Opening stage of the unified ACCA APM RunThrough."
    next_txt = f"Next topic immediately following: \"{next_title}\"" if next_title else "Final closing synthesis of the entire exam."

    user_msg = (
        f"Author Stage {cnum:02d} of 16: \"{item['title']}\" ({item['syllabusArea']})\n"
        f"{prev_txt}\n{next_txt}\n"
        f"TARGET WORD COUNT: {target_band} organized into {block_count}.\n\n"
        f"OBJECTIVES:\n{json.dumps(item.get('objectives', []), ensure_ascii=False)}\n\n"
        f"FORMULAS FOR THIS TOPIC ({len(item.get('formulas', []))}):\n{json.dumps(item.get('formulas', []), ensure_ascii=False)}\n\n"
        + (f"QUICK VARIANCES / COST SHEET:\n{json.dumps(item.get('quickVarianceSheet', []), ensure_ascii=False)[:2600]}\n\n" if item.get("quickVarianceSheet") else "")
        + f"--- BABI NOTES SOURCE ({item['babiWords']} words) ---\n{item.get('babiText', '')[:11500]}\n\n"
        + f"--- KAPLAN POCKET NOTES (KAPPOK) SOURCE ({item['kappokWords']} words) ---\n{item.get('kappokText', '')[:11500]}\n\n"
        + (f"--- ADDITIONAL OFFICIAL NOTES ---\n{extra_study}\n\n" if extra_study else "")
        + 'Return strict JSON: {\n'
        '  "stage": <int>,\n'
        '  "runningHeader": "short <=38 chars breadcrumb title",\n'
        '  "bridgeHook": "2 sentences smoothly linking from previous topic into this stage...",\n'
        '  "examFocus": "2-3 crisp sentences in Kaplan Exam Focus tone...",\n'
        '  "diagram": {"title": "<=32 chars", "hubLabel": "<=28 chars", "spokes": ["...", "..."]},\n'
        f'  "blocks": [ /* {block_count} */\n'
        '    {\n'
        '      "heading": "Clear Cyan Section Heading",\n'
        '      "paragraphs": ["concise crystal-clear teaching paragraph...", ...],\n'
        '      "bullets": ["<b>Key point:</b> concise actionable explanation...", ...],\n'
        '      "formulas": [{"name": "...", "expr": "...", "note": "when to use / trap"}],\n'
        '      "examTrap": "optional concise examiner pitfall string"\n'
        '    }\n'
        '  ]\n'
        '}'
    )

    doc = call_gemini_json(system_prompt, user_msg, keys)
    if not isinstance(doc, dict) or not doc.get("blocks"):
        raise RuntimeError(f"Failed authoring Stage {cnum}")
    doc = polish_continuity(doc)
    wc = count_section_words(doc)
    print(f"  Stage {cnum:02d} initial: {wc} words, {len(doc['blocks'])} blocks", flush=True)

    # If genuinely too brief, request 2-3 new supplementary blocks and append them cleanly
    if wc < min_words:
        existing_headings = [b.get("heading", "") for b in doc["blocks"]]
        exp_msg = (
            f"Stage {cnum:02d} ({item['title']}) has {wc} words covering {existing_headings}, which is below {min_words} words.\n"
            f"Write ONLY 2 to 3 NEW supplementary blocks (300-450 words total) covering important Babi Notes / KapPok details or formulas NOT yet covered.\n"
            f"Return JSON: {{\"blocks\": [{{...}}, ...]}}\n\n"
            f"BABI + KAPPOK SOURCE:\n{item.get('babiText', '')[:9000]}\n{item.get('kappokText', '')[:9000]}\n"
            f"FORMULAS:\n{json.dumps(item.get('formulas', []), ensure_ascii=False)}"
        )
        add_doc = call_gemini_json(system_prompt, exp_msg, keys)
        if isinstance(add_doc, dict) and add_doc.get("blocks"):
            doc["blocks"].extend(add_doc["blocks"])
            doc = polish_continuity(doc)
            wc = count_section_words(doc)
            print(f"  Stage {cnum:02d} enriched (+blocks): {wc} words, {len(doc['blocks'])} blocks", flush=True)

    os.makedirs(CACHE_DIR, exist_ok=True)
    with open(cache_path, "w", encoding="utf-8") as f:
        json.dump(doc, f, ensure_ascii=False, indent=2)
    return doc


# ==================== KAPPOK REPORTLAB FLOWABLES ====================

class ExamFocusBanner(Flowable):
    """Exact KapPok-style Target Bullseye Icon + Cyan-Gradient 'Exam focus' bar."""
    def __init__(self, width: float, title: str = "Exam focus"):
        super().__init__()
        self.width = width
        self.height = 17
        self.title = clean_txt(title)

    def draw(self):
        c = self.canv
        c.saveState()
        # Cyan icon square on left
        c.setFillColor(CYAN)
        c.rect(0, 1, 15, 15, fill=1, stroke=0)
        c.setStrokeColor(WHITE)
        c.setLineWidth(0.95)
        cx, cy = 7.5, 8.5
        c.circle(cx, cy, 4.8, stroke=1, fill=0)
        c.circle(cx, cy, 2.0, stroke=1, fill=0)
        c.line(cx - 6.0, cy, cx + 6.0, cy)
        c.line(cx, cy - 6.0, cx, cy + 6.0)

        # Label bar (guaranteed inside col width)
        c.setFillColor(CYAN_SOFT)
        c.setStrokeColor(CYAN)
        c.setLineWidth(1.0)
        c.rect(20, 1, self.width - 20, 15, fill=1, stroke=1)
        c.setFillColor(NAVY)
        c.setFont("Helvetica-Bold", 8.4)
        c.drawString(26, 5.5, self.title[:26])
        c.restoreState()


class BridgeRibbon(Flowable):
    """Subtle seamless connection banner showing how the narrative flows from previous topic."""
    def __init__(self, width: float, text: str, label: str = "CONTINUOUS LINK"):
        super().__init__()
        self.width = width
        self.label = clean_txt(label)
        self.style = ParagraphStyle(
            "bridge_p", fontName="Helvetica-Oblique", fontSize=7.4, leading=9.4, textColor=NAVY
        )
        self.para = Paragraph(f"<b>{esc_xml(self.label)}:</b> {esc_xml(text)}", self.style)
        _, ph = self.para.wrap(width - 14, 200)
        self.height = ph + 10

    def draw(self):
        c = self.canv
        c.saveState()
        c.setFillColor(WHITE)
        c.setStrokeColor(CYAN)
        c.setLineWidth(1.2)
        c.roundRect(0, 2, self.width, self.height - 4, 4, fill=1, stroke=1)
        c.setFillColor(CYAN)
        c.rect(0, 2, 3.5, self.height - 4, fill=1, stroke=0)
        self.para.drawOn(c, 8, 6)
        c.restoreState()


class TrapCallout(Flowable):
    """Warm amber/rose examiner pitfall callout matching Pocket Notes readability."""
    def __init__(self, width: float, text: str):
        super().__init__()
        self.width = width
        self.style = ParagraphStyle(
            "trap_p", fontName="Helvetica", fontSize=7.4, leading=9.3, textColor=NAVY
        )
        self.para = Paragraph(f"<b>EXAM TRAP:</b> {esc_xml(text)}", self.style)
        _, ph = self.para.wrap(width - 14, 200)
        self.height = ph + 9

    def draw(self):
        c = self.canv
        c.saveState()
        c.setFillColor(AMBER_BG)
        c.setStrokeColor(AMBER_BD)
        c.setLineWidth(0.9)
        c.roundRect(0, 2, self.width, self.height - 4, 4, fill=1, stroke=1)
        self.para.drawOn(c, 7, 6)
        c.restoreState()


class FormulaCardFlowable(Flowable):
    """Crisp KapPok formula strip inside column."""
    def __init__(self, width: float, name: str, expr: str, note: str = ""):
        super().__init__()
        self.width = width
        self.style = ParagraphStyle(
            "fm_p", fontName="Helvetica", fontSize=7.3, leading=9.2, textColor=NAVY
        )
        note_part = f"<br/><i>{esc_xml(note)}</i>" if note else ""
        self.para = Paragraph(
            f"<b>{esc_xml(name)}:</b> <font color='#007BA7'><b>{esc_xml(expr)}</b></font>{note_part}",
            self.style,
        )
        _, ph = self.para.wrap(width - 12, 200)
        self.height = ph + 8

    def draw(self):
        c = self.canv
        c.saveState()
        c.setFillColor(WHITE)
        c.setStrokeColor(SPINE)
        c.setLineWidth(1.0)
        c.roundRect(0, 2, self.width, self.height - 4, 3, fill=1, stroke=1)
        self.para.drawOn(c, 6, 5)
        c.restoreState()


class KapPokDiagramCard(Flowable):
    """Column-width KapPok rounded cyan node diagram matching Pocket Notes rounded cyan boxes."""
    def __init__(self, width: float, title: str, hub_label: str, spokes: list[str]):
        super().__init__()
        self.width = width
        self.spokes = [clean_txt(s) for s in (spokes or [])[:6]]
        self.st_title = ParagraphStyle("d_t", fontName="Helvetica-Bold", fontSize=8.0, leading=9.6, textColor=CYAN, alignment=TA_LEFT)
        self.st_hub = ParagraphStyle("d_h", fontName="Helvetica-Bold", fontSize=7.4, leading=9.0, textColor=NAVY, alignment=TA_CENTER)
        self.st_p = ParagraphStyle("spk", fontName="Helvetica", fontSize=7.1, leading=8.8, textColor=NAVY, alignment=TA_LEFT)

        self.title_p = safe_paragraph(esc_xml(title), self.st_title)
        _, self.title_h = self.title_p.wrap(width - 14, 40)

        self.hub_p = safe_paragraph(esc_xml(hub_label), self.st_hub)
        _, self.hub_ph = self.hub_p.wrap(width - 32, 40)
        self.hub_box_h = max(18, self.hub_ph + 8)

        self.card_heights = []
        self.paras = []
        for s in self.spokes:
            p = safe_paragraph(clean_rich_xml(s[:140]), self.st_p)
            _, ph = p.wrap(width - 22, 120)
            ch = max(18, ph + 8)
            self.paras.append(p)
            self.card_heights.append(ch)
        self.height = (
            12 + self.title_h + 6 + self.hub_box_h + 7
            + sum(self.card_heights) + max(0, len(self.spokes) - 1) * 4.5 + 8
        )

    def draw(self):
        c = self.canv
        c.saveState()
        c.setFillColor(WHITE)
        c.setStrokeColor(CYAN)
        c.setLineWidth(1.4)
        c.roundRect(0, 2, self.width, self.height - 4, 7, fill=1, stroke=1)

        # Auto-wrapped Diagram heading
        ty = self.height - 7 - self.title_h
        self.title_p.drawOn(c, 7, ty)

        # Center hub rounded box
        hub_w, hub_h = self.width - 20, self.hub_box_h
        hx, hy = 10, ty - 5 - hub_h
        c.setFillColor(CYAN)
        c.roundRect(hx, hy, hub_w, hub_h, 6, fill=1, stroke=0)
        c.setFillColor(CYAN_SOFT)
        c.roundRect(hx + 2, hy + 2, hub_w - 4, hub_h - 4, 4.5, fill=1, stroke=0)
        self.hub_p.drawOn(c, hx + 6, hy + max(3, (hub_h - self.hub_ph) / 2))

        # Dotted central spine stopping inside bottom card
        if self.spokes:
            c.setStrokeColor(CYAN)
            c.setLineWidth(1.2)
            c.setDash([1.6, 2.4])
            c.line(self.width / 2, hy, self.width / 2, 18)
            c.setDash([])

        cur_y = hy - 5.5
        for p, ch in zip(self.paras, self.card_heights):
            sy = cur_y - ch
            sx, sw = 6, self.width - 12
            c.setFillColor(CYAN)
            c.roundRect(sx, sy, sw, ch, 6, fill=1, stroke=0)
            c.setFillColor(WHITE)
            c.roundRect(sx + 2, sy + 2, sw - 4, ch - 4, 4.5, fill=1, stroke=0)
            _, ph = p.wrap(sw - 10, ch)
            p.drawOn(c, sx + 5, sy + max(3, (ch - ph) / 2))
            cur_y = sy - 4.5

        c.restoreState()


class RunThroughDoc(BaseDocTemplate):
    def __init__(self, filename: str, **kwargs):
        super().__init__(filename, **kwargs)
        self.current_running_header = "1 · Performance Management Foundations"

    def handle_flowable(self, flowables):
        if flowables and getattr(flowables[0], "_running_header", None):
            self.current_running_header = flowables[0]._running_header
        super().handle_flowable(flowables)


class HeaderMarker(Flowable):
    def __init__(self, running_header: str, bookmark_key: str = "", bookmark_title: str = ""):
        super().__init__()
        self._running_header = clean_txt(running_header)
        self.bookmark_key = bookmark_key
        self.bookmark_title = clean_txt(bookmark_title)
        self.width = 1
        self.height = 0.01
        self._doc_ref = None

    def draw(self):
        if self._doc_ref is not None:
            self._doc_ref.current_running_header = self._running_header
        if self.bookmark_key and self.bookmark_title:
            self.canv.bookmarkPage(self.bookmark_key)
            self.canv.addOutlineEntry(self.bookmark_title, self.bookmark_key, level=0, closed=False)


def draw_cover_page(canv: canvas.Canvas, doc):
    canv.saveState()
    # Clean sweeping KapPok title waves (matching Chapte_p1.png)
    canv.setFillColor(WHITE)
    canv.rect(0, 0, W, H, fill=1, stroke=0)
    canv.setFillColor(CYAN_SOFT)
    p1 = canv.beginPath()
    p1.moveTo(W * 0.62, H)
    p1.curveTo(W * 0.85, H * 0.62, W * 0.72, H * 0.16, 0, 0)
    p1.lineTo(W * 0.28, 0)
    p1.curveTo(W * 0.82, H * 0.22, W * 0.94, H * 0.66, W * 0.76, H)
    p1.close()
    canv.drawPath(p1, fill=1, stroke=0)

    canv.setFillColor(HexColor("#E8F8FD"))
    p2 = canv.beginPath()
    p2.moveTo(W * 0.78, H)
    p2.curveTo(W * 0.98, H * 0.56, W * 0.84, H * 0.12, W * 0.34, 0)
    p2.lineTo(W * 0.56, 0)
    p2.curveTo(W * 0.92, H * 0.20, W * 1.02, H * 0.60, W * 0.88, H)
    p2.close()
    canv.drawPath(p2, fill=1, stroke=0)

    canv.setFillColor(NAVY)
    canv.setFont("Helvetica", 7.5)
    canv.drawRightString(W - 24, 16, "UNIFIED REVISION SERIES · BABI + KAPPOK")
    canv.restoreState()


def draw_spread_bg(canv: canvas.Canvas, doc: RunThroughDoc):
    """Draw soft lavender spread panels behind columns onPage."""
    canv.saveState()
    canv.setFillColor(LAVENDER)
    canv.rect(22, 22, W - 44, H - 70, fill=1, stroke=0)
    canv.setFillColor(SPINE)
    canv.rect(22, 22, 14, H - 70, fill=1, stroke=0)
    canv.rect(W / 2 - 5, 22, 10, H - 70, fill=1, stroke=0)
    canv.restoreState()


def draw_spread_chrome(canv: canvas.Canvas, doc: RunThroughDoc):
    """Draw cyan header ribbon & exact synced running header onPageEnd."""
    canv.saveState()
    canv.setFillColor(CYAN)
    canv.rect(0, H - 30, W, 30, fill=1, stroke=0)
    canv.setFillColor(CYAN_LIGHT)
    p = canv.beginPath()
    p.moveTo(W - 65, H - 30)
    p.curveTo(W - 35, H - 22, W - 24, H - 10, W - 18, H)
    p.lineTo(W - 8, H)
    p.curveTo(W - 14, H - 14, W - 26, H - 24, W - 52, H - 30)
    p.close()
    canv.drawPath(p, fill=1, stroke=0)

    canv.setFillColor(WHITE)
    canv.rect(0, H - 46, W, 16, fill=1, stroke=0)
    canv.setStrokeColor(SPINE)
    canv.setLineWidth(1.1)
    canv.line(22, H - 47, W - 22, H - 47)

    canv.setFillColor(CYAN)
    canv.setFont("Helvetica-Bold", 8.0)
    canv.drawString(24, H - 41, clean_txt(doc.current_running_header)[:56])
    canv.drawRightString(W - 24, H - 41, "ACCA APM · Unified RunThrough")

    canv.setFillColor(NAVY)
    canv.setFont("Helvetica", 7.2)
    canv.drawString(22, 10, str(doc.page))
    canv.drawRightString(W - 22, 10, "BABI NOTES + KAPLAN POCKET NOTES")
    canv.restoreState()


def build_pdf(sections: list[dict], out_pdf: str):
    doc = RunThroughDoc(out_pdf, pagesize=(W, H))

    # Page templates: Cover (full) + 2-Column Continuous KapPok Spread
    cover_frame = Frame(34, 28, W - 68, H - 56, leftPadding=0, rightPadding=0, topPadding=0, bottomPadding=0)
    col_top = 24
    col_h = H - 76
    left_frame = Frame(40, col_top, (W / 2 - 9) - 40, col_h, leftPadding=0, rightPadding=0, topPadding=2, bottomPadding=2, id="col_l")
    right_frame = Frame(W / 2 + 9, col_top, (W - 26) - (W / 2 + 9), col_h, leftPadding=0, rightPadding=0, topPadding=2, bottomPadding=2, id="col_r")

    doc.addPageTemplates([
        PageTemplate(id="Cover", frames=[cover_frame], onPage=draw_cover_page),
        PageTemplate(id="TwoCol", frames=[left_frame, right_frame], onPage=draw_spread_bg, onPageEnd=draw_spread_chrome),
    ])

    st_cover_eyebrow = ParagraphStyle("ce", fontName="Helvetica", fontSize=11, leading=14, textColor=CYAN)
    st_cover_big = ParagraphStyle("cb", fontName="Helvetica-Bold", fontSize=24, leading=28, textColor=CYAN)
    st_cover_sub = ParagraphStyle("cs", fontName="Helvetica-Bold", fontSize=12.5, leading=16, textColor=NAVY)
    st_cover_li = ParagraphStyle("cl", fontName="Helvetica", fontSize=8.6, leading=12.2, textColor=NAVY)

    st_stage_kicker = ParagraphStyle("sk", fontName="Helvetica-Bold", fontSize=9.2, leading=11.4, textColor=NAVY, spaceBefore=2, spaceAfter=2, keepWithNext=True)
    st_h2 = ParagraphStyle("h2", fontName="Helvetica-Bold", fontSize=9.4, leading=11.5, textColor=CYAN, spaceBefore=5, spaceAfter=2.2, keepWithNext=True)
    st_body = ParagraphStyle("bd", fontName="Helvetica", fontSize=7.7, leading=9.8, textColor=NAVY, spaceAfter=3.0)
    st_bullet = ParagraphStyle("bl", fontName="Helvetica", fontSize=7.5, leading=9.5, textColor=NAVY, leftIndent=9, firstLineIndent=-7, spaceAfter=2.0)

    col_w = (W / 2 - 9) - 40
    story = []

    # 1. Unified KapPok Cover Page
    story.append(Spacer(1, 14))
    story.append(Paragraph("complete syllabus guide", st_cover_eyebrow))
    story.append(Paragraph("ACCA APM<br/>The RunThrough", st_cover_big))
    story.append(Spacer(1, 8))
    story.append(Paragraph("One Seamless Narrative from Babi Notes &amp; Kaplan Pocket Notes", st_cover_sub))
    story.append(Spacer(1, 8))
    story.append(Paragraph("- Crafted as a single connected journey (~8 min reading pace per topic arc) with zero siloed jumps.", st_cover_li))
    story.append(Paragraph("- Integrates Strategic Planning, Risk, ESG, Budgeting, Tech, Reports, HR, Divisions, NFPO, Quality &amp; Exam Craft.", st_cover_li))
    story.append(Paragraph("- Covers EVERY essential model, distinction, formula rule, and Babi examiner trap in KapPok style.", st_cover_li))
    story.append(NextPageTemplate("TwoCol"))
    story.append(PageBreak())

    # 2. Continuous Flow Across All 16 Linked Stages
    for idx, sec in enumerate(sections):
        sec = polish_continuity(sec)
        stage_num = sec.get("stage", idx + 1)
        run_hdr = sec.get("runningHeader") or f"Part {stage_num}"
        if idx == 0:
            doc.current_running_header = f"{stage_num}. {run_hdr}"
        hm = HeaderMarker(f"{stage_num}. {run_hdr}", bookmark_key=f"stage_{stage_num}", bookmark_title=f"{stage_num}. {run_hdr}")
        hm._doc_ref = doc

        opener = [hm]
        if idx > 0 and sec.get("bridgeHook"):
            opener.append(BridgeRibbon(col_w, sec["bridgeHook"], label=f"SEAMLESS BRIDGE -> PART {stage_num}"))
            opener.append(Spacer(1, 3))
        opener.append(safe_paragraph(f"<font color='#00A6DC'>PART {stage_num:02d}:</font> <b>{esc_xml(run_hdr)}</b>", st_stage_kicker))
        opener.append(ExamFocusBanner(col_w, title="Exam focus"))
        opener.append(Spacer(1, 3))
        story.append(KeepTogether(opener))

        if sec.get("examFocus"):
            story.append(safe_paragraph(clean_rich_xml(sec["examFocus"]), st_body))

        for b in sec.get("blocks", []):
            if b.get("heading"):
                story.append(safe_paragraph(esc_xml(b["heading"]), st_h2))
            for p_txt in b.get("paragraphs", []):
                story.append(safe_paragraph(clean_rich_xml(p_txt), st_body))
            for bul in b.get("bullets", []):
                story.append(safe_paragraph(f"<font color='#00A6DC'>-</font> {clean_rich_xml(bul)}", st_bullet))
            for fm in b.get("formulas", []):
                story.append(FormulaCardFlowable(col_w, fm.get("name", ""), fm.get("expr", ""), fm.get("note", "")))
            if b.get("examTrap"):
                story.append(TrapCallout(col_w, b["examTrap"]))
                story.append(Spacer(1, 2))

        diag = sec.get("diagram") or {}
        if diag.get("spokes"):
            story.append(KapPokDiagramCard(col_w, diag.get("title", run_hdr), diag.get("hubLabel", run_hdr[:24]), diag["spokes"]))
            story.append(Spacer(1, 5))

        if idx < len(sections) - 1:
            story.append(Spacer(1, 6))

    os.makedirs(os.path.dirname(out_pdf), exist_ok=True)
    doc.multiBuild(story)
    print(f"BUILT PDF: {out_pdf} ({os.path.getsize(out_pdf)/1024:.1f} KB)", flush=True)


def main():
    keys = load_api_keys()
    if not keys:
        raise RuntimeError("No Gemini API key configured.")
    sources = json.load(open(SOURCES_JSON, encoding="utf-8"))
    target_chs = [item["chapter"] for item in sources]
    for arg in sys.argv[1:]:
        if arg.startswith("--stages="):
            target_chs = [int(x) for x in arg.split("=", 1)[1].split(",") if x.strip().isdigit()]

    all_sections = []
    for i, item in enumerate(sources):
        if item["chapter"] not in target_chs:
            continue
        prev_t = sources[i - 1]["title"] if i > 0 else ""
        next_t = sources[i + 1]["title"] if i + 1 < len(sources) else ""
        sec = author_section(i, item, prev_t, next_t, keys)
        all_sections.append(sec)

    if "--no-pdf" not in sys.argv and len(all_sections) > 0:
        build_pdf(all_sections, OUT_PDF)
        d = pymupdf.open(OUT_PDF)
        words = sum(len(p.get_text("text").split()) for p in d)
        print(f"PDF VERIFIED: {len(d)} pages, {words} words", flush=True)


if __name__ == "__main__":
    main()
