import base64
import io
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import wave
import numpy as np

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
SCRATCH_DIR = r"C:\Users\plakk\.gemini\antigravity\brain\2ff13de2-4a0c-4c32-8ec9-69a6251b3cef\scratch\ch13_tts"
PODCASTS_JSON = os.path.join(ROOT, "hub", "data", "chapter-podcasts.json")
OUT_MP3 = os.path.join(ROOT, "hub", "audio", "chapters", "ch13.mp3")
FFMPEG_BIN = r"C:\Users\plakk\.gemini\antigravity\bin\ffmpeg.exe"
if not os.path.exists(FFMPEG_BIN):
    FFMPEG_BIN = "ffmpeg"

FPS = 30
INTER_SCENE_GAP_SEC = 0.35


def load_gemini_key() -> str:
    env_path = os.path.join(ROOT, ".env")
    if os.path.exists(env_path):
        with open(env_path, encoding="utf-8") as f:
            for ln in f:
                m = re.match(r"^GEMINI_API_KEY\s*=\s*(.+)$", ln.strip())
                if m:
                    return m.group(1).strip().strip("\"'")
    return os.environ.get("GEMINI_API_KEY", "").strip()


def write_pcm16_wav(pcm_bytes: bytes, wav_path: str, sample_rate: int = 24000):
    os.makedirs(os.path.dirname(wav_path), exist_ok=True)
    with wave.open(wav_path, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(pcm_bytes)


def read_wav_float(wav_path: str) -> tuple[np.ndarray, int]:
    with wave.open(wav_path, "rb") as wf:
        sr = wf.getframerate()
        n = wf.getnframes()
        raw = wf.readframes(n)
    arr = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
    return arr, sr


def trim_edge_silence(arr: np.ndarray, sr: int, thresh: float = 0.006, pad_sec: float = 0.08) -> np.ndarray:
    win = max(1, int(0.015 * sr))
    abs_a = np.abs(arr)
    # Moving max/mean over 15ms
    active = np.where(abs_a > thresh)[0]
    if len(active) == 0:
        return arr
    pad = int(pad_sec * sr)
    start = max(0, int(active[0]) - pad)
    end = min(len(arr), int(active[-1]) + pad)
    return arr[start:end]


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
    arr = np.frombuffer(raw_bytes, dtype=np.int16).astype(np.float32) / 32768.0
    return arr, sr


def call_gemini_multispeaker(dan_text: str, denitta_text: str, api_key: str, scene_num: int) -> tuple[np.ndarray, int]:
    v3_payload = json.dumps({
        "contents": [{
            "role": "user",
            "parts": [
                {
                    "text": dan_text,
                    "speechMetadata": {
                        "speaker": "Dan",
                        "style": "upbeat, curious, expressive student podcast co-host",
                    },
                },
                {
                    "text": denitta_text,
                    "speechMetadata": {
                        "speaker": "Denitta",
                        "style": "warm, sharp, confident, engaging APM tutor",
                    },
                },
            ],
        }],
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
        "contents": [{"parts": [{"text": (
            "Perform a lively, expressive, warm ACCA study podcast dialogue. "
            "Dan sounds upbeat, curious, and natural; Denitta sounds sharp, confident, and engaging.\n"
            f"Dan: {dan_text}\nDenitta: {denitta_text}"
        )}]}],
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
        "gemini-2.5-flash-preview-tts",
        "gemini-2.5-pro-preview-tts",
    )
    for model in models:
        payload = v25_payload if model.startswith("gemini-2.5") else v3_payload
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={urllib.parse.quote(api_key)}"
        for attempt in range(1, 5):
            req = urllib.request.Request(url, data=payload, headers={"Content-Type": "application/json"}, method="POST")
            try:
                with urllib.request.urlopen(req, timeout=90) as resp:
                    obj = json.loads(resp.read().decode("utf-8"))
                parts = obj.get("candidates", [{}])[0].get("content", {}).get("parts", [])
                for p in parts:
                    inline = p.get("inlineData") or {}
                    b64 = inline.get("data")
                    if b64:
                        mime = inline.get("mimeType", "audio/wav")
                        raw_bytes = base64.b64decode(b64)
                        arr, sr = decode_inline_audio(raw_bytes, mime)
                        print(f"OK Scene {scene_num:02d} via {model}: {len(arr)/sr:.2f}s ({mime}) @ {sr}Hz", flush=True)
                        return arr, sr
                raise RuntimeError(f"Empty audio payload on {model} Scene {scene_num}")
            except urllib.error.HTTPError as e:
                body = e.read().decode("utf-8", errors="replace")
                if e.code == 404:
                    break
                if e.code == 400 and not model.startswith("gemini-2.5") and "speech_metadata" in body.lower():
                    payload = v25_payload
                    continue
                if e.code == 429:
                    if "perday" in body.lower():
                        print(f"Daily quota hit on {model}, trying next Gemini TTS model...", flush=True)
                        break
                    m_wait = re.search(r"retry in\s+([\d.]+)s", body, re.I)
                    wait_s = float(m_wait.group(1)) + 2.0 if m_wait else 24.0
                    print(f"RPM throttle on Scene {scene_num} ({model}), waiting {wait_s:.1f}s...", flush=True)
                    time.sleep(wait_s)
                    continue
                if e.code in (500, 503) and attempt < 4:
                    time.sleep(4 * attempt)
                    continue
                raise RuntimeError(f"Gemini TTS HTTP {e.code} ({model}): {body[:300]}")
    raise RuntimeError(f"All Gemini TTS models exhausted for Scene {scene_num}")


def find_speaker_switch_time(arr: np.ndarray, sr: int, dan_words: int, denitta_words: int) -> float:
    dur = len(arr) / sr
    expected_ratio = dan_words / max(1, dan_words + denitta_words)
    # RMS in 20ms windows
    hop = int(0.02 * sr)
    win = int(0.05 * sr)
    rms_vals = []
    times = []
    for pos in range(0, max(1, len(arr) - win), hop):
        seg = arr[pos:pos + win]
        rms_vals.append(float(np.sqrt(np.mean(seg * seg))))
        times.append((pos + win / 2) / sr)

    if not rms_vals:
        return dur * expected_ratio

    rms = np.array(rms_vals)
    t_arr = np.array(times)
    # Find quiet regions (rms < 0.014) inside [expected - 22% .. expected + 22%]
    low_t = max(0.8, dur * max(0.12, expected_ratio - 0.24))
    high_t = min(dur - 0.8, dur * min(0.88, expected_ratio + 0.24))
    silent = (rms < 0.012) & (t_arr >= low_t) & (t_arr <= high_t)

    # Group contiguous silent frames into pauses and pick best score = pause_len * proximity
    best_t = dur * expected_ratio
    best_score = -1.0
    i = 0
    while i < len(silent):
        if silent[i]:
            j = i
            while j < len(silent) and silent[j]:
                j += 1
            mid_t = float((t_arr[i] + t_arr[j - 1]) / 2.0)
            pause_len = float((j - i) * 0.02)
            prox = max(0.15, 1.0 - abs(mid_t / dur - expected_ratio) / 0.26)
            score = pause_len * prox
            if score > best_score:
                best_score = score
                best_t = mid_t
            i = j
        else:
            i += 1
    return round(best_t, 3)


def main():
    os.makedirs(SCRATCH_DIR, exist_ok=True)
    api_key = load_gemini_key()
    if not api_key:
        raise RuntimeError("Missing GEMINI_API_KEY in .env")

    force = "--force" in sys.argv
    with open(PODCASTS_JSON, encoding="utf-8") as f:
        all_pods = json.load(f)
    ch13 = next(p for p in all_pods if p["chapter"] == 13)
    turns = ch13["turns"]
    assert len(turns) == 14, f"Expected 14 turns, got {len(turns)}"

    pairs = [(turns[i], turns[i + 1]) for i in range(0, len(turns), 2)]
    scene_arrays = []
    scene_meta = []
    sr_global = 24000

    for idx, (dan_t, den_t) in enumerate(pairs, 1):
        wav_path = os.path.join(SCRATCH_DIR, f"scene_{idx:02d}.wav")
        if force or not os.path.exists(wav_path) or os.path.getsize(wav_path) < 10000:
            if idx > 1:
                # Pace requests cleanly against free-tier RPM limit
                time.sleep(10)
            arr, sr = call_gemini_multispeaker(dan_t["text"], den_t["text"], api_key, idx)
            arr = trim_edge_silence(arr, sr)
            pcm_clean = np.clip(arr * 32768.0, -32768, 32767).astype(np.int16).tobytes()
            write_pcm16_wav(pcm_clean, wav_path, sr)
        else:
            arr, sr = read_wav_float(wav_path)
            print(f"CACHED Scene {idx:02d}: {len(arr)/sr:.2f}s", flush=True)

        sr_global = sr
        dur = len(arr) / sr
        switch_t = find_speaker_switch_time(arr, sr, len(dan_t["text"].split()), len(den_t["text"].split()))
        scene_arrays.append(arr)
        scene_meta.append({
            "scene": idx,
            "durationSec": round(dur, 3),
            "switchOffsetSec": switch_t,
            "danText": dan_t["text"],
            "denittaText": den_t["text"],
        })

    # Concatenate into continuous 24kHz WAV with brief inter-scene gaps
    gap_samples = int(INTER_SCENE_GAP_SEC * sr_global)
    gap_zeros = np.zeros(gap_samples, dtype=np.float32)

    pieces = []
    cursor_sec = 0.0
    turns_timed = []
    for idx, (arr, meta) in enumerate(zip(scene_arrays, scene_meta)):
        s_start = cursor_sec
        s_switch = s_start + meta["switchOffsetSec"]
        s_end = s_start + len(arr) / sr_global
        meta["startSec"] = round(s_start, 3)
        meta["switchSec"] = round(s_switch, 3)
        meta["endSec"] = round(s_end, 3)

        turns_timed.append({"speaker": "Dan", "text": meta["danText"], "startSec": round(s_start, 3), "endSec": round(s_switch, 3)})
        turns_timed.append({"speaker": "Denitta", "text": meta["denittaText"], "startSec": round(s_switch, 3), "endSec": round(s_end, 3)})

        pieces.append(arr)
        cursor_sec = s_end
        if idx < len(scene_arrays) - 1:
            pieces.append(gap_zeros)
            cursor_sec += INTER_SCENE_GAP_SEC

    full_arr = np.concatenate(pieces)
    raw_wav = os.path.join(SCRATCH_DIR, "ch13_raw.wav")
    master_wav = os.path.join(SCRATCH_DIR, "ch13_master.wav")
    write_pcm16_wav(np.clip(full_arr * 32768.0, -32768, 32767).astype(np.int16).tobytes(), raw_wav, sr_global)

    # Loudness normalize (-16 LUFS, -1.5 dBTP) for clean balanced mobile + laptop voice playback
    subprocess.run(
        [
            FFMPEG_BIN, "-nostdin", "-y", "-i", raw_wav,
            "-af", "highpass=f=75,loudnorm=I=-16:TP=-1.5:LRA=9,aresample=24000",
            "-ac", "1", master_wav,
        ],
        stdin=subprocess.DEVNULL, check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
    )
    # Re-encode MP3 with Gemini TTS
    subprocess.run(
        [
            FFMPEG_BIN, "-nostdin", "-y", "-i", master_wav,
            "-codec:a", "libmp3lame", "-b:a", "96k", "-ar", "24000", "-ac", "1",
            OUT_MP3,
        ],
        stdin=subprocess.DEVNULL, check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
    )

    master_arr, master_sr = read_wav_float(master_wav)
    total_dur = len(master_arr) / master_sr

    # Compute 30fps vocal RMS envelope (0..1) per video frame
    n_frames = int(np.ceil(total_dur * FPS))
    spf = master_sr / FPS
    lip_env = []
    for f_i in range(n_frames):
        s0 = int(f_i * spf)
        s1 = min(len(master_arr), int((f_i + 1) * spf))
        if s1 <= s0:
            lip_env.append(0.0)
        else:
            seg = master_arr[s0:s1]
            rms = float(np.sqrt(np.mean(seg * seg)))
            # Smoothly map vocal RMS (0.01..0.22) -> mouth openness (0..1)
            norm = min(1.0, max(0.0, (rms - 0.012) / 0.16))
            lip_env.append(round(norm, 3))

    cues = []
    for t in turns_timed:
        cues.append({
            "speaker": t["speaker"],
            "text": t["text"],
            "startSec": t["startSec"],
            "endSec": t["endSec"],
            "startFraction": round(t["startSec"] / total_dur, 5),
            "endFraction": round(min(1.0, t["endSec"] / total_dur), 5),
        })

    timeline = {
        "totalDurationSec": round(total_dur, 3),
        "fps": FPS,
        "scenes": scene_meta,
        "cues": cues,
        "lipEnv": lip_env,
        "masterWav": master_wav,
    }
    timeline_path = os.path.join(SCRATCH_DIR, "ch13_timeline.json")
    with open(timeline_path, "w", encoding="utf-8") as f:
        json.dump(timeline, f, indent=2)

    print(f"\nMaster Gemini TTS audio ready: {total_dur:.2f}s ({total_dur/60:.2f} min), {n_frames} video frames @ {FPS}fps", flush=True)
    for m in scene_meta:
        print(f"  Scene {m['scene']:02d}: {m['startSec']:.2f}s -> switch {m['switchSec']:.2f}s -> {m['endSec']:.2f}s", flush=True)


if __name__ == "__main__":
    main()
