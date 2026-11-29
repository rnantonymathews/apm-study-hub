import json
import os
import re
import glob
import pypdf

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
MD_PATH = os.path.join(ROOT, "00_Source_Materials", "APM Exam Kit 2026-27 ISDC.md")
DATA_DIR = os.path.join(ROOT, "hub", "data")

TARGET_Q_NUMS = {1, 2, 3, 4, 5, 6, 7, 18, 19, 20, 21, 22, 25, 32, 40, 58, 59}


def clean_md_block(lines):
    cleaned = []
    for ln in lines:
        s = ln.strip()
        if s in ("KAPLAN PUBLISHING", "**APM** : ADVANCED PERFORMANCE MANAGEMENT"):
            continue
        if re.match(r"^(PRACTICE QUESTIONS|ANSWERS TO PRACTICE QUESTIONS)\s+[–-]\s+SECTION", s):
            continue
        if re.match(r"^\*\*\d+\*\*$", s):
            continue
        if re.match(r"^P\.\d+$", s):
            continue
        cleaned.append(ln.rstrip())
    txt = "\n".join(cleaned)
    txt = re.sub(r"\n{3,}", "\n\n", txt).strip()
    return txt


def parse_cbe_cases():
    with open(MD_PATH, "r", encoding="utf-8") as f:
        lines = f.read().splitlines()

    # Locate question section (before line 6800), answer section, and stop before Specimen Exam
    ans_start = next(i for i, l in enumerate(lines) if "ANSWERS TO PRACTICE QUESTIONS" in l and i > 6000)
    spec_start = next((i for i, l in enumerate(lines) if "SPECIMEN EXAM" in l and i > ans_start), len(lines))

    def split_blocks(slice_lines):
        blocks = {}
        cur_num = None
        cur_title = ""
        buf = []
        hdr_re = re.compile(r"^#{1,6}\s+\*\*(\d+)\s+([A-Z][A-Z0-9\s,\(\)&'\/\-]{3,})\*\*\s*$")
        for ln in slice_lines:
            m = hdr_re.match(ln.strip())
            if m:
                qnum = int(m.group(1))
                if 1 <= qnum <= 63:
                    if cur_num is not None:
                        blocks[cur_num] = (cur_title, buf)
                    cur_num = qnum
                    cur_title = m.group(2).strip()
                    buf = []
                    continue
            if cur_num is not None:
                buf.append(ln)
        if cur_num is not None:
            blocks[cur_num] = (cur_title, buf)
        return blocks

    q_blocks = split_blocks(lines[750:ans_start])
    a_blocks = split_blocks(lines[ans_start:spec_start])

    cases = []
    for qnum in sorted(TARGET_Q_NUMS):
        if qnum not in q_blocks or qnum not in a_blocks:
            continue
        raw_title, q_lines = q_blocks[qnum]
        _, a_lines = a_blocks[qnum]

        # Extract Exhibits & Required inside q_lines
        exhibit_re = re.compile(r"^(?:#{1,6}\s+)?\*\*(Exhibit\s+\d+\s*[–-]\s*[^*]+)\*\*\s*$", re.IGNORECASE)
        req_re = re.compile(r"^(?:#{1,6}\s+)?\*\*Required:?\*\*\s*$", re.IGNORECASE)

        exhibits = []
        req_lines = []
        intro_lines = []
        mode = "intro"
        cur_ex_title = None
        cur_ex_buf = []

        for ln in q_lines:
            s = ln.strip()
            if req_re.match(s):
                if mode == "exhibit" and cur_ex_title:
                    exhibits.append({"title": cur_ex_title, "contentMd": clean_md_block(cur_ex_buf)})
                    cur_ex_title = None
                    cur_ex_buf = []
                mode = "req"
                continue
            em = exhibit_re.match(s)
            if em:
                if mode == "exhibit" and cur_ex_title:
                    exhibits.append({"title": cur_ex_title, "contentMd": clean_md_block(cur_ex_buf)})
                elif mode == "req":
                    # Appendices after Required!
                    pass
                cur_ex_title = em.group(1).strip()
                cur_ex_buf = []
                mode = "exhibit"
                continue

            if mode == "intro":
                intro_lines.append(ln)
            elif mode == "exhibit":
                cur_ex_buf.append(ln)
            elif mode == "req":
                req_lines.append(ln)

        if mode == "exhibit" and cur_ex_title:
            exhibits.append({"title": cur_ex_title, "contentMd": clean_md_block(cur_ex_buf)})

        # For Section B questions without explicit "Exhibit 1" headers, treat whole scenario before Required as Exhibit 1
        if not exhibits:
            scenario_txt = clean_md_block(intro_lines)
            if scenario_txt:
                exhibits.append({"title": "Exhibit 1 – Scenario Information", "contentMd": scenario_txt})

        req_md = clean_md_block(req_lines)
        ans_md = clean_md_block(a_lines)
        section = "Section A" if qnum <= 21 else "Section B"
        total_marks = 50 if qnum <= 21 else 25

        # Normalize exhibit titles nicely
        clean_exhibits = []
        for idx, ex in enumerate(exhibits, 1):
            t = re.sub(r"^Exhibit\s+\d+\s*[–-]\s*", "", ex["title"], flags=re.I).strip()
            clean_exhibits.append({
                "id": f"ex-{idx}",
                "title": f"{idx}. {t}",
                "contentMd": ex["contentMd"],
            })

        cases.append({
            "id": f"cbe-q{qnum}",
            "number": qnum,
            "title": raw_title,
            "section": section,
            "totalMarks": total_marks,
            "exhibits": clean_exhibits,
            "requirementsMd": req_md,
            "officialAnswerMd": ans_md,
            "source": f"APM Exam Kit · Q{qnum} {raw_title}",
        })

    return cases


def parse_babi_flowcharts():
    babi_files = sorted(glob.glob(os.path.join(ROOT, "Babi", "Chapter*.pdf")))
    charts = []

    def ch_sort(p):
        m = re.search(r"Chapter(\d+)_", os.path.basename(p))
        return int(m.group(1)) if m else 999

    babi_files = sorted(babi_files, key=ch_sort)

    for path in babi_files:
        m = re.search(r"Chapter(\d+)_", os.path.basename(path))
        ch_num = int(m.group(1)) if m else 0
        reader = pypdf.PdfReader(path)
        full_lines = []
        for pg in reader.pages:
            txt = pg.extract_text() or ""
            full_lines.extend(txt.splitlines())

        # Parse hierarchical sections (e.g. "+-- 1. TITLE" or "├── 2.1 SUBTITLE" and key leaf bullets)
        sections = []
        cur_sec = None
        cur_sub = None
        seen_sec = set()

        for raw in full_lines:
            # Normalize tree drawing chars
            clean = raw.replace("│", "|").replace("├", "+").replace("└", "+").replace("──", "--").strip()
            if not clean or clean.startswith("CHAPTER ") or clean in ("|", "+--", "--"):
                continue

            # Top numbered section: e.g. "+-- 3. RISK AND UNCERTAINTY"
            m_top = re.match(r"^(?:\+--\s*)?(\d+)\.\s+(.+)$", clean.lstrip("| "))
            if m_top and not re.match(r"^\d+\.\d+", clean.lstrip("| ")):
                title = m_top.group(2).strip()
                key = f"{m_top.group(1)}.{title[:25]}"
                if key not in seen_sec and len(title) < 90:
                    seen_sec.add(key)
                    cur_sec = {"title": f"{m_top.group(1)}. {title}", "branches": []}
                    sections.append(cur_sec)
                    cur_sub = None
                continue

            # Subsection: e.g. "3.2 ...", "A. ...", "STEP 1: ..."
            stripped = re.sub(r"^[|+\-\s]+", "", clean).strip()
            if not stripped:
                continue

            m_sub = re.match(r"^(\d+\.\d+|[A-Z]\.|STEP\s+\d+:)\s+(.+)$", stripped)
            if m_sub and cur_sec is not None and len(stripped) < 95:
                cur_sub = {"label": stripped, "points": []}
                cur_sec["branches"].append(cur_sub)
                continue

            # Meaningful point / definition leaf
            if cur_sec is not None and len(stripped) > 8 and len(stripped) < 160:
                if cur_sub is not None:
                    if len(cur_sub["points"]) < 5:
                        cur_sub["points"].append(stripped)
                else:
                    if len(cur_sec["branches"]) < 6:
                        cur_sec["branches"].append({"label": stripped, "points": []})

        charts.append({
            "chapter": ch_num,
            "sections": sections[:10],
        })

    # Add concise flowcharts for Ch 15 & Ch 16
    charts.append({
        "chapter": 15,
        "sections": [
            {"title": "1. Section A & B Exam Mark Split", "branches": [
                {"label": "80 Technical Marks", "points": ["Section A (40) + Two Section B questions (20 each)"]},
                {"label": "20 Professional Skills Marks", "points": ["Section A (10) + Section B Q1 (5) + Section B Q2 (5)"]},
            ]},
            {"title": "2. The 4 APM Professional Skills", "branches": [
                {"label": "Communication", "points": ["Report heading, clear structure, tailored tone for CEO/Board"]},
                {"label": "Analysis & Evaluation", "points": ["Calculate accurately + weigh pros/cons in scenario context"]},
                {"label": "Scepticism", "points": ["Challenge biased assumptions, optimistic forecasts, and missing data"]},
                {"label": "Commercial Acumen", "points": ["Practical business reality, competitor shifts, cash & risk impact"]},
            ]},
        ],
    })
    charts.append({
        "chapter": 16,
        "sections": [
            {"title": "1. ACCA CBE Workspace Tools", "branches": [
                {"label": "Word Processor", "points": ["Use headings, bullet points, clear narrative commentary"]},
                {"label": "Spreadsheet", "points": ["Use formulas (=SUM, =NPV(r, CF1:CFn)+CF0), clear labels"]},
                {"label": "Exhibits & Scratch Pad", "points": ["Highlight numbers, plan structure before writing"]},
            ]},
        ],
    })

    return charts


def main():
    os.makedirs(DATA_DIR, exist_ok=True)
    cbe_cases = parse_cbe_cases()
    with open(os.path.join(DATA_DIR, "cbe-cases.json"), "w", encoding="utf-8") as f:
        json.dump(cbe_cases, f, ensure_ascii=False, indent=2)
    print(f"Wrote {len(cbe_cases)} CBE cases to cbe-cases.json")

    flowcharts = parse_babi_flowcharts()
    with open(os.path.join(DATA_DIR, "flowcharts.json"), "w", encoding="utf-8") as f:
        json.dump(flowcharts, f, ensure_ascii=False, indent=2)
    print(f"Wrote {len(flowcharts)} chapter flowcharts to flowcharts.json")


if __name__ == "__main__":
    main()
