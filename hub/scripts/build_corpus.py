import glob
import json
import os
import re
import openpyxl
import pypdf

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
DATA_DIR = os.path.join(ROOT, "hub", "data")
os.makedirs(DATA_DIR, exist_ok=True)

CHAPTER_TITLES = {
    1: "Introduction to Performance Management",
    2: "Strategy and Performance",
    3: "Managing Risk and Uncertainty",
    4: "Environmental, Social and Governance Factors",
    5: "Budgeting and Control",
    6: "Business Structure and Performance Management",
    7: "Information Systems and Developments in Technology",
    8: "Performance Reports for Management",
    9: "Human Resource Aspects of Performance Management",
    10: "Financial Performance Measures in the Private Sector",
    11: "Divisional Performance Appraisal",
    12: "Performance Management in Not-for-Profit Organisations",
    13: "Non-Financial Performance Indicators",
    14: "The Role of Quality in Performance Measurement",
    15: "Professional Skills",
    16: "Employability and Technology Skills",
}

SYLLABUS_AREA = {
    1: "A · Strategic Management & Value Creation",
    2: "A · Strategic Management & Value Creation",
    3: "A · Strategic Management & Value Creation",
    4: "A · Strategic Management & Value Creation",
    5: "B · Performance Optimisation",
    6: "B · Performance Optimisation",
    7: "D · Data Science & Technology",
    8: "C · Performance Measurement & Control",
    9: "C · Performance Measurement & Control",
    10: "C · Performance Measurement & Control",
    11: "C · Performance Measurement & Control",
    12: "C · Performance Measurement & Control",
    13: "C · Performance Measurement & Control",
    14: "C · Performance Measurement & Control",
    15: "E · Professional Skills",
    16: "E · Employability & Technology",
}


def clean_text(txt: str) -> str:
    if not txt:
        return ""
    txt = txt.replace("\x00", "")
    # Collapse excessive spaces/newlines while keeping paragraph readability
    lines = [re.sub(r"[ \t]+", " ", ln).strip() for ln in txt.splitlines()]
    out = "\n".join(ln for ln in lines if ln)
    return out.strip()


def extract_learning_objectives(page_text: str) -> list[str]:
    objs = []
    # Match bullet lines starting with •
    capture = False
    current = []
    for raw in page_text.splitlines():
        ln = raw.strip()
        if "Chapter learning objectives" in ln:
            capture = True
            continue
        if capture:
            if ln in ("PER", "Chapter", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12", "13", "14", "15", "16"):
                break
            if ln.startswith("One of the PER") or ln.startswith("Three of the PER") or ln.startswith("Two of the PER"):
                break
            if ln.startswith("•"):
                if current:
                    objs.append(" ".join(current).strip())
                current = [ln.lstrip("•").strip()]
            elif ln.startswith("–"):
                if current:
                    current.append(ln)
            elif current and not ln.startswith("Upon completion"):
                current.append(ln)
            elif ln.startswith("This chapter contains"):
                objs.append(ln)
    if current:
        objs.append(" ".join(current).strip())
    return [re.sub(r"\s+", " ", o) for o in objs[:6]]


def find_babi_pdf(ch_num: int):
    pattern = os.path.join(ROOT, "Babi", f"Chapter{ch_num}_*.pdf")
    matches = glob.glob(pattern)
    if matches:
        rel = os.path.relpath(matches[0], ROOT).replace("\\", "/")
        return "./" + rel
    return None


def main():
    split_dir = os.path.join(ROOT, "00_Source_Materials", "ilovepdf_split-range")
    split_files = glob.glob(os.path.join(split_dir, "*.pdf"))

    def sort_key(p):
        m = re.search(r"-(\d+)-(\d+)\.pdf$", p)
        return (int(m.group(1)), int(m.group(2))) if m else (9999, 9999)

    split_files = sorted(split_files, key=sort_key)

    chapters = []
    chunks = []

    # 1. Split range Study Text Chapters 1-16
    for idx, fpath in enumerate(split_files, 1):
        fname = os.path.basename(fpath)
        m = re.search(r"-(\d+)-(\d+)\.pdf$", fname)
        pdf_start = int(m.group(1)) if m else 1
        pdf_end = int(m.group(2)) if m else 1
        reader = pypdf.PdfReader(fpath)
        num_pages = len(reader.pages)
        first_txt = reader.pages[0].extract_text() or ""
        objectives = extract_learning_objectives(first_txt)
        babi_url = find_babi_pdf(idx)
        rel_url = "./00_Source_Materials/ilovepdf_split-range/" + fname

        chapters.append({
            "chapter": idx,
            "title": CHAPTER_TITLES.get(idx, f"Chapter {idx}"),
            "syllabusArea": SYLLABUS_AREA.get(idx, "APM Syllabus"),
            "filename": fname,
            "pdfUrl": rel_url,
            "babiPdfUrl": babi_url,
            "pageCount": num_pages,
            "bookPageStart": max(1, pdf_start - 29),
            "bookPageEnd": max(1, pdf_end - 29),
            "pdfRangeLabel": f"PDF pp. {pdf_start}–{pdf_end}",
            "objectives": objectives,
        })

        for p_idx, page in enumerate(reader.pages, 1):
            txt = clean_text(page.extract_text() or "")
            if len(txt) < 30:
                continue
            chunks.append({
                "id": f"st-ch{idx}-p{p_idx}",
                "sourceType": "study_text",
                "sourceLabel": f"Study Text Ch {idx} · p.{p_idx}",
                "chapter": idx,
                "page": p_idx,
                "pdfUrl": rel_url,
                "text": txt,
            })

    # 2. Study Text Front Matter (pages 1-29 of full Study Text)
    full_st = os.path.join(ROOT, "00_Source_Materials", "APM Study Text 2026-27 ISDC.pdf")
    if os.path.exists(full_st):
        st_reader = pypdf.PdfReader(full_st)
        for p_idx in range(1, min(30, len(st_reader.pages) + 1)):
            txt = clean_text(st_reader.pages[p_idx - 1].extract_text() or "")
            if len(txt) < 40:
                continue
            chunks.append({
                "id": f"st-intro-p{p_idx}",
                "sourceType": "study_text_intro",
                "sourceLabel": f"Study Text Syllabus & Intro · p.{p_idx}",
                "chapter": 0,
                "page": p_idx,
                "pdfUrl": "./00_Source_Materials/APM Study Text 2026-27 ISDC.pdf",
                "text": txt,
            })

    # 3. Babi Chapter PDFs
    babi_files = sorted(glob.glob(os.path.join(ROOT, "Babi", "*.pdf")))
    for bpath in babi_files:
        bname = os.path.basename(bpath)
        m = re.match(r"Chapter(\d+)_", bname)
        ch_num = int(m.group(1)) if m else 0
        rel_babi = "./Babi/" + bname
        reader = pypdf.PdfReader(bpath)
        for p_idx, page in enumerate(reader.pages, 1):
            txt = clean_text(page.extract_text() or "")
            if len(txt) < 25:
                continue
            chunks.append({
                "id": f"babi-ch{ch_num}-p{p_idx}",
                "sourceType": "babi",
                "sourceLabel": f"Babi Notes Ch {ch_num} · p.{p_idx}",
                "chapter": ch_num,
                "page": p_idx,
                "pdfUrl": rel_babi,
                "text": txt,
            })

    # 4. Babi Master Formula Sheet Excel
    xlsx_path = os.path.join(ROOT, "Babi", "ACCA_APM_Master_Formula_Sheet.xlsx")
    if os.path.exists(xlsx_path):
        wb = openpyxl.load_workbook(xlsx_path, data_only=True)
        ws = wb["Formula Sheet"]
        grouped = {}
        for r in range(4, ws.max_row + 1):
            c1, c2, c3 = ws.cell(r, 1).value, ws.cell(r, 2).value, ws.cell(r, 3).value
            if c1 and c2:
                ch_str = str(c1).strip()
                m = re.search(r"(\d+)", ch_str)
                ch_num = int(m.group(1)) if m else 0
                grouped.setdefault(ch_num, []).append(f"{str(c2).strip()}: {str(c3 or '').strip()}")
        for ch_num, lines in grouped.items():
            chunks.append({
                "id": f"formula-ch{ch_num}",
                "sourceType": "formula_sheet",
                "sourceLabel": f"Master Formula Sheet · Ch {ch_num}",
                "chapter": ch_num,
                "page": 1,
                "pdfUrl": None,
                "text": "\n".join(lines),
            })

        ws2 = wb["Chapter 13"]
        var_lines = []
        for r in range(4, ws2.max_row + 1):
            vals = [str(ws2.cell(r, c).value).strip() for c in range(1, ws2.max_column + 1) if ws2.cell(r, c).value is not None]
            if vals:
                var_lines.append(" ".join(vals))
        chunks.append({
            "id": "formula-ch13-variances",
            "sourceType": "formula_sheet",
            "sourceLabel": "Master Formula Sheet · Variance Quick Sheet",
            "chapter": 5,
            "page": 1,
            "pdfUrl": None,
            "text": "\n".join(var_lines),
        })

    # 5. Exam Kit Questions & Answers PDFs
    for fname, stype, slabel in [
        ("APM Exam Kit Questions.pdf", "exam_kit_q", "Exam Kit Questions"),
        ("APM Exam Kit Answers.pdf", "exam_kit_a", "Exam Kit Answers"),
    ]:
        epath = os.path.join(ROOT, "00_Source_Materials", fname)
        if os.path.exists(epath):
            rel_url = "./00_Source_Materials/" + fname
            reader = pypdf.PdfReader(epath)
            for p_idx, page in enumerate(reader.pages, 1):
                txt = clean_text(page.extract_text() or "")
                if len(txt) < 30:
                    continue
                chunks.append({
                    "id": f"{stype}-p{p_idx}",
                    "sourceType": stype,
                    "sourceLabel": f"{slabel} · p.{p_idx}",
                    "chapter": None,
                    "page": p_idx,
                    "pdfUrl": rel_url,
                    "text": txt,
                })

    with open(os.path.join(DATA_DIR, "chapters.json"), "w", encoding="utf-8") as f:
        json.dump(chapters, f, ensure_ascii=False, indent=2)

    with open(os.path.join(DATA_DIR, "corpus-chunks.json"), "w", encoding="utf-8") as f:
        json.dump(chunks, f, ensure_ascii=False)

    print(f"Wrote {len(chapters)} chapters and {len(chunks)} corpus chunks.")
    print("corpus-chunks.json size (MB):", round(os.path.getsize(os.path.join(DATA_DIR, "corpus-chunks.json")) / (1024 * 1024), 2))


if __name__ == "__main__":
    main()
