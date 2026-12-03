import asyncio
import json
import os
import subprocess
import sys
import tempfile
import edge_tts

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
DATA_PATH = os.path.join(ROOT, "hub", "data", "acca-articles.json")
AUDIO_DIR = os.path.join(ROOT, "hub", "audio", "articles")
FFMPEG_BIN = r"C:\Users\plakk\.gemini\antigravity\bin\ffmpeg.exe"
if not os.path.exists(FFMPEG_BIN):
    FFMPEG_BIN = "ffmpeg"

VOICE_DAN = "en-US-AndrewNeural"
VOICE_DENITTA = "en-US-EmmaNeural"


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
    import re
    m = re.search(r"Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)", res.stderr or "")
    if not m:
        return 0.0
    return int(m.group(1)) * 3600 + int(m.group(2)) * 60 + float(m.group(3))


async def synth_turn_with_retry(text: str, voice: str, out_path: str, rate: str = "+2%", retries: int = 4):
    for attempt in range(1, retries + 1):
        try:
            comm = edge_tts.Communicate(text, voice, rate=rate)
            await asyncio.wait_for(comm.save(out_path), timeout=45)
            if os.path.exists(out_path) and os.path.getsize(out_path) > 500:
                return
            raise RuntimeError("Empty audio file")
        except Exception as exc:
            if attempt == retries:
                raise
            await asyncio.sleep(1.5 * attempt)


async def synth_article(article: dict, force: bool = False) -> bool:
    aid = article["id"]
    turns = article.get("podcastTurns") or []
    if not turns:
        print(f"SKIP {aid}: no podcastTurns")
        return False

    out_rel = f"./hub/audio/articles/{aid}.mp3"
    out_abs = os.path.join(AUDIO_DIR, f"{aid}.mp3")
    if not force and os.path.exists(out_abs) and os.path.getsize(out_abs) > 50000 and article.get("audioUrl") == out_rel:
        print(f"EXISTS {aid}: {article.get('durationSec', 0)}s")
        return True

    os.makedirs(AUDIO_DIR, exist_ok=True)
    sem = asyncio.Semaphore(6)

    with tempfile.TemporaryDirectory() as tmpdir:
        async def run_one(idx: int, turn: dict):
            speaker = (turn.get("speaker") or "Dan").strip().lower()
            voice = VOICE_DENITTA if speaker == "denitta" else VOICE_DAN
            part_path = os.path.join(tmpdir, f"{idx:04d}.mp3")
            async with sem:
                await synth_turn_with_retry(turn["text"], voice, part_path)
            dur = await asyncio.to_thread(get_mp3_duration_sec, part_path)
            return part_path, dur

        print(f"  [{aid}] Synthesizing {len(turns)} turns via edge-tts...", flush=True)
        results = await asyncio.gather(*[run_one(i, t) for i, t in enumerate(turns)])
        print(f"  [{aid}] Concatenating & encoding MP3...", flush=True)

        # Build exact timed cues
        total_dur = sum(d for _, d in results) or 1.0
        acc = 0.0
        cues = []
        for idx, ((_, d), turn) in enumerate(zip(results, turns)):
            start_f = acc / total_dur
            acc += d
            end_f = acc / total_dur
            cues.append({
                "speaker": turn["speaker"],
                "text": turn["text"],
                "startFraction": round(start_f, 5),
                "endFraction": round(end_f, 5),
            })

        # Concatenate raw MP3 frames cleanly, then re-encode single uniform stream with ffmpeg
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
            timeout=120,
        )
        if proc.returncode != 0:
            raise RuntimeError(f"ffmpeg failed on {aid}: {(proc.stderr or '')[-400:]}")

    final_dur = round(get_mp3_duration_sec(out_abs) or total_dur)
    size_bytes = os.path.getsize(out_abs)
    article["podcastCues"] = cues
    article["audioUrl"] = out_rel
    article["durationSec"] = final_dur
    article["audioSizeBytes"] = size_bytes
    print(f"OK [{article.get('index', '?')}] {aid}: {final_dur}s ({final_dur/60:.2f} min), {size_bytes/(1024*1024):.2f} MB")
    return True


async def main():
    only = ""
    force = "--force" in sys.argv
    concurrency = 3
    for a in sys.argv[1:]:
        if a.startswith("--only="):
            only = a.split("=", 1)[1].strip()
        elif a.startswith("--concurrency="):
            concurrency = max(1, int(a.split("=", 1)[1]))

    with open(DATA_PATH, "r", encoding="utf-8") as f:
        data = json.load(f)

    articles = data.get("articles") or []
    targets = [a for a in articles if not only or a.get("id") == only or str(a.get("index")) == only]
    art_sem = asyncio.Semaphore(concurrency)
    failures = []

    async def process_one(a):
        async with art_sem:
            try:
                ok = await synth_article(a, force=force)
                if ok:
                    with open(DATA_PATH, "w", encoding="utf-8") as f:
                        json.dump(data, f, ensure_ascii=False, indent=2)
            except Exception as exc:
                print(f"ERROR [{a.get('index', '?')}] {a.get('id')}: {exc}", flush=True)
                failures.append({"id": a.get("id"), "error": str(exc)})

    await asyncio.gather(*[process_one(a) for a in targets])

    done_count = sum(1 for a in articles if a.get("audioUrl") and os.path.exists(os.path.join(ROOT, a["audioUrl"].lstrip("./"))))
    print(f"\nFinished! Total episodes with MP3 audio: {done_count}/{len(articles)}. Failures: {len(failures)}", flush=True)
    if failures:
        print("Failures:", json.dumps(failures, indent=2), flush=True)
        sys.exit(1)


if __name__ == "__main__":
    asyncio.run(main())
