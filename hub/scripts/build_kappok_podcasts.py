import asyncio
import json
import os
import re
import subprocess
import sys
import tempfile
import urllib.error
import urllib.parse
import urllib.request
import edge_tts
import pymupdf

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
CHAPTERS_PATH = os.path.join(ROOT, "hub", "data", "chapters.json")
FLOWCHARTS_PATH = os.path.join(ROOT, "hub", "data", "flowcharts.json")
OUT_JSON_PATH = os.path.join(ROOT, "hub", "data", "chapter-podcasts.json")
AUDIO_DIR = os.path.join(ROOT, "hub", "audio", "chapters")

FFMPEG_BIN = r"C:\Users\plakk\.gemini\antigravity\bin\ffmpeg.exe"
if not os.path.exists(FFMPEG_BIN):
    FFMPEG_BIN = "ffmpeg"

VOICE_DAN = "en-US-AndrewNeural"
VOICE_DENITTA = "en-US-EmmaNeural"


def load_api_key() -> str:
    if os.environ.get("PODCAST_GEMINI_API_KEY"):
        return os.environ["PODCAST_GEMINI_API_KEY"].strip()
    if os.environ.get("GEMINI_API_KEY"):
        return os.environ["GEMINI_API_KEY"].strip()
    env_path = os.path.join(ROOT, ".env")
    if os.path.exists(env_path):
        with open(env_path, encoding="utf-8") as f:
            for ln in f:
                m = re.match(r"^GEMINI_API_KEY\s*=\s*(.+)$", ln.strip())
                if m:
                    return m.group(1).strip().strip("'\"")
    return ""


def get_mp3_duration_sec(path: str) -> float:
    res = subprocess.run(
        [FFMPEG_BIN, "-nostdin", "-i", path],
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    m = re.search(r"Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)", res.stderr or "")
    if not m:
        return 0.0
    return int(m.group(1)) * 3600 + int(m.group(2)) * 60 + float(m.group(3))


def extract_kappok_text(ch: dict, flowcharts_map: dict) -> str:
    pdf_path = os.path.join(ROOT, ch["pocketPdfUrl"].lstrip("./"))
    doc = pymupdf.open(pdf_path)
    pages = []
    for idx, page in enumerate(doc, 1):
        txt = re.sub(r"\s+\n", "\n", page.get_text("text") or "").strip()
        if txt:
            pages.append(f"[Page {idx}]\n{txt}")
    full = "\n\n".join(pages).strip()

    # Enrich Ch 15-16 (which are 1-page overviews) with chapter objectives & flowcharts
    extra = []
    if ch.get("objectives"):
        extra.append("Syllabus Objectives:\n- " + "\n- ".join(ch["objectives"]))
    fc = flowcharts_map.get(ch["chapter"])
    if fc and fc.get("sections") and len(full.split()) < 400:
        sec_lines = []
        for s in fc["sections"]:
            sec_lines.append(s["title"])
            for b in s.get("branches", []):
                pts = "; ".join(b.get("points", []))
                sec_lines.append(f"  - {b['label']}: {pts}" if pts else f"  - {b['label']}")
        extra.append("Core Revision Map:\n" + "\n".join(sec_lines))

    if extra:
        full = full + "\n\n" + "\n\n".join(extra)
    return full.strip()


def parse_turns(raw_text: str) -> list:
    turns = []
    current = None
    for raw_ln in (raw_text or "").splitlines():
        ln = re.sub(r"\*\*([^*]+)\*\*", r"\1", raw_ln)
        ln = re.sub(r"\*[^*]{1,30}\*", "", ln)
        ln = re.sub(r"\[[^\]]{1,40}\]", "", ln).strip()
        if not ln:
            continue
        m = re.match(r"^(Dan|Denitta)\s*:\s*(.+)$", ln, re.I)
        if m:
            sp = "Dan" if m.group(1).lower() == "dan" else "Denitta"
            if current:
                turns.append(current)
            current = {"speaker": sp, "text": m.group(2).strip()}
        elif current:
            current["text"] = re.sub(r"\s+", " ", f"{current['text']} {ln}").strip()
    if current and current["text"]:
        turns.append(current)
    return turns


def call_gemini_script(ch: dict, kappok_text: str, api_key: str) -> list:
    system_prompt = "\n".join([
        "You are creating a punchy, memorable, witty 3-minute audio revision podcast for ACCA Advanced Performance Management (APM) based strictly on Kaplan Pocket Notes.",
        "Hosts: Dan (energetic, relatable student vibe) and Denitta (sharp, funny APM tutor).",
        "CRITICAL RULES:",
        "1. Target 460 to 505 spoken words total so it plays as an exact ~3-minute (175-195 second) chapter revision podcast.",
        "2. Output ONLY dialogue lines starting with 'Dan: ' or 'Denitta: ' across 14 to 18 crisp turns.",
        "3. Use natural English contractions and possessives (let's, it's, don't, company's).",
        "4. Do NOT include stage directions, brackets, asterisks, or markdown (never [laughs], *sighs*, **bold**, or ###).",
        "5. Pack in ALL core models, formulas, distinctions, and exam traps from this chapter's Kaplan Pocket Notes accurately, ending with a fast 1-sentence exam takeaway.",
    ])
    base_user_prompt = (
        f"Chapter {ch['chapter']}: {ch['title']} ({ch.get('syllabusArea', '')})\n\n"
        f"Kaplan Pocket Notes Content:\n{kappok_text[:18000]}\n\n"
        "Write the 460-505 word Dan & Denitta 3-minute podcast script now (make sure it is at least 450 words)."
    )

    best_turns = []
    best_dist = 99999
    extra_hint = ""
    import time

    for round_idx in range(3):
        user_prompt = base_user_prompt + extra_hint
        payload = json.dumps({
            "systemInstruction": {"parts": [{"text": system_prompt}]},
            "contents": [{"role": "user", "parts": [{"text": user_prompt}]}],
            "generationConfig": {"temperature": 0.85, "maxOutputTokens": 4096},
        }).encode("utf-8")

        turns = []
        for model in ("gemini-2.5-flash", "gemini-3.5-flash-lite"):
            url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={urllib.parse.quote(api_key)}"
            for attempt in range(1, 5):
                req = urllib.request.Request(url, data=payload, headers={"Content-Type": "application/json"}, method="POST")
                try:
                    with urllib.request.urlopen(req, timeout=60) as resp:
                        obj = json.loads(resp.read().decode("utf-8"))
                    raw = "".join(p.get("text", "") for p in obj.get("candidates", [{}])[0].get("content", {}).get("parts", []))
                    parsed = parse_turns(raw)
                    if len(parsed) >= 6:
                        turns = parsed
                        break
                    raise RuntimeError(f"Too few turns ({len(parsed)})")
                except urllib.error.HTTPError as e:
                    body = e.read().decode("utf-8", errors="replace")
                    if e.code == 404:
                        break  # try fallback model
                    if e.code in (429, 503) and attempt < 4:
                        m = re.search(r"retry in\s+([\d.]+)s", body, re.I)
                        wait = float(m.group(1)) + 1.5 if m else 4 * attempt
                        print(f"  [Retry Ch {ch['chapter']}] waiting {wait:.1f}s...", flush=True)
                        time.sleep(wait)
                        continue
                    raise RuntimeError(f"Gemini HTTP {e.code}: {body[:260]}")
            if turns:
                break

        if not turns:
            continue
        wc = sum(len(t["text"].split()) for t in turns)
        dist = abs(wc - 478)
        if dist < best_dist:
            best_dist = dist
            best_turns = turns
        if 445 <= wc <= 525:
            return turns
        direction = "EXPAND with 2-4 more substantive syllabus turns/examples" if wc < 445 else "TRIM slightly"
        print(f"  [Length adjust Ch {ch['chapter']} round {round_idx + 1}: {wc}w -> retrying]", flush=True)
        extra_hint = f"\n\nIMPORTANT ADJUSTMENT: Your previous draft was {wc} words. Please {direction} so total spoken words across all turns is strictly 465-505 words."

    if len(best_turns) >= 6:
        return best_turns
    raise RuntimeError(f"Failed generating script for Ch {ch['chapter']}")


async def synth_turn_with_retry(text: str, voice: str, out_path: str, rate: str = "+2%", retries: int = 4):
    for attempt in range(1, retries + 1):
        try:
            comm = edge_tts.Communicate(text, voice, rate=rate)
            await asyncio.wait_for(comm.save(out_path), timeout=45)
            if os.path.exists(out_path) and os.path.getsize(out_path) > 400:
                return
            raise RuntimeError("Empty audio file")
        except Exception:
            if attempt == retries:
                raise
            await asyncio.sleep(1.5 * attempt)


async def synth_chapter_audio(entry: dict, force_audio: bool = False) -> bool:
    ch_num = entry["chapter"]
    turns = entry.get("turns") or []
    if not turns:
        return False

    out_rel = f"./hub/audio/chapters/ch{ch_num:02d}.mp3"
    out_abs = os.path.join(AUDIO_DIR, f"ch{ch_num:02d}.mp3")
    if not force_audio and os.path.exists(out_abs) and os.path.getsize(out_abs) > 40000 and entry.get("audioUrl") == out_rel:
        print(f"EXISTS Ch {ch_num:02d}: {entry.get('durationSec', 0)}s", flush=True)
        return True

    os.makedirs(AUDIO_DIR, exist_ok=True)
    sem = asyncio.Semaphore(5)

    with tempfile.TemporaryDirectory() as tmpdir:
        async def run_one(idx: int, turn: dict):
            voice = VOICE_DENITTA if turn["speaker"].lower() == "denitta" else VOICE_DAN
            part_path = os.path.join(tmpdir, f"{idx:04d}.mp3")
            async with sem:
                await synth_turn_with_retry(turn["text"], voice, part_path)
            dur = await asyncio.to_thread(get_mp3_duration_sec, part_path)
            return part_path, dur

        results = await asyncio.gather(*[run_one(i, t) for i, t in enumerate(turns)])

        total_dur = sum(d for _, d in results) or 1.0
        acc = 0.0
        cues = []
        for (_, d), turn in zip(results, turns):
            start_f = acc / total_dur
            acc += d
            end_f = acc / total_dur
            cues.append({
                "speaker": turn["speaker"],
                "text": turn["text"],
                "startFraction": round(start_f, 5),
                "endFraction": round(end_f, 5),
            })

        merged_raw = os.path.join(tmpdir, "merged_raw.mp3")
        with open(merged_raw, "wb") as mf:
            for p, _ in results:
                with open(p, "rb") as pf:
                    mf.write(pf.read())

        proc = subprocess.run(
            [
                FFMPEG_BIN,
                "-nostdin",
                "-y",
                "-i", merged_raw,
                "-af", "alimiter=limit=0.89:attack=5:release=50",
                "-codec:a", "libmp3lame",
                "-b:a", "64k",
                "-ar", "24000",
                "-ac", "1",
                out_abs,
            ],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=90,
        )
        if proc.returncode != 0:
            raise RuntimeError(f"ffmpeg failed on Ch {ch_num}: {(proc.stderr or '')[-400:]}")

    final_dur = round(get_mp3_duration_sec(out_abs) or total_dur)
    size_bytes = os.path.getsize(out_abs)
    entry["cues"] = cues
    entry["audioUrl"] = out_rel
    entry["durationSec"] = final_dur
    entry["audioSizeBytes"] = size_bytes
    print(f"OK Ch {ch_num:02d} ({entry['title']}): {final_dur}s ({final_dur/60:.2f} min), {size_bytes/(1024*1024):.2f} MB", flush=True)
    return True


async def main():
    api_key = load_api_key()
    force_scripts = "--force-scripts" in sys.argv
    force_audio = "--force-audio" in sys.argv
    target_chapters = None
    for arg in sys.argv[1:]:
        if arg.startswith("--chapters="):
            target_chapters = {int(x) for x in arg.split("=", 1)[1].split(",") if x.strip().isdigit()}

    with open(CHAPTERS_PATH, encoding="utf-8") as f:
        chapters = json.load(f)
    with open(FLOWCHARTS_PATH, encoding="utf-8") as f:
        fc_list = json.load(f)
    flowcharts_map = {x["chapter"]: x for x in fc_list}

    existing_map = {}
    if os.path.exists(OUT_JSON_PATH):
        with open(OUT_JSON_PATH, encoding="utf-8") as f:
            for item in json.load(f):
                existing_map[item["chapter"]] = item

    entries = []
    for ch in chapters:
        ch_num = ch["chapter"]
        in_scope = target_chapters is None or ch_num in target_chapters
        prev = existing_map.get(ch_num, {})
        kappok_text = extract_kappok_text(ch, flowcharts_map)
        entry = {
            "chapter": ch_num,
            "title": ch["title"],
            "syllabusArea": ch.get("syllabusArea", ""),
            "pocketPdfUrl": ch["pocketPdfUrl"],
            "sourceWordCount": len(kappok_text.split()),
            "turns": prev.get("turns") or [],
            "cues": prev.get("cues") or [],
            "podcastWords": prev.get("podcastWords") or 0,
            "audioUrl": prev.get("audioUrl") or "",
            "durationSec": prev.get("durationSec") or 0,
            "audioSizeBytes": prev.get("audioSizeBytes") or 0,
        }
        if (force_scripts and in_scope) or not entry["turns"]:
            if not api_key:
                raise RuntimeError("Missing Gemini API key for script generation.")
            turns = await asyncio.to_thread(call_gemini_script, ch, kappok_text, api_key)
            entry["turns"] = turns
            entry["podcastWords"] = sum(len(t["text"].split()) for t in turns)
            print(f"SCRIPT Ch {ch_num:02d}: {len(turns)} turns, {entry['podcastWords']} words", flush=True)
        else:
            print(f"SCRIPT EXISTS Ch {ch_num:02d}: {entry['podcastWords']} words", flush=True)
        entries.append(entry)
        with open(OUT_JSON_PATH, "w", encoding="utf-8") as f:
            json.dump(entries + [v for k, v in existing_map.items() if k > ch_num], f, ensure_ascii=False, indent=2)

    sem = asyncio.Semaphore(4)

    async def run_audio(ent):
        in_scope = target_chapters is None or ent["chapter"] in target_chapters
        async with sem:
            await synth_chapter_audio(ent, force_audio=(force_audio and in_scope))
            with open(OUT_JSON_PATH, "w", encoding="utf-8") as f:
                json.dump(entries, f, ensure_ascii=False, indent=2)

    await asyncio.gather(*[run_audio(e) for e in entries])
    with open(OUT_JSON_PATH, "w", encoding="utf-8") as f:
        json.dump(entries, f, ensure_ascii=False, indent=2)

    print(f"\nCompleted {len(entries)}/16 KapPok chapter podcasts!", flush=True)


if __name__ == "__main__":
    asyncio.run(main())
