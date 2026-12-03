import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '../..');
const DATA_PATH = path.join(ROOT, 'hub/data/acca-articles.json');
const AUDIO_DIR = path.join(ROOT, 'hub/audio/articles');

const FFMPEG_CANDIDATES = [
  'C:/Users/plakk/.gemini/antigravity/bin/ffmpeg.exe',
  'ffmpeg',
];
const FFMPEG_BIN = FFMPEG_CANDIDATES.find((p) => p === 'ffmpeg' || fs.existsSync(p)) || 'ffmpeg';

function loadApiKey() {
  if (process.env.PODCAST_GEMINI_API_KEY) return process.env.PODCAST_GEMINI_API_KEY.trim();
  if (process.env.GEMINI_API_KEY) return process.env.GEMINI_API_KEY.trim();
  const envPath = path.join(ROOT, '.env');
  if (fs.existsSync(envPath)) {
    for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
      const m = /^GEMINI_API_KEY\s*=\s*(.+)$/.exec(line.trim());
      if (m) return m[1].trim().replace(/^['"]|['"]$/g, '');
    }
  }
  return '';
}

function parseArgs() {
  const args = process.argv.slice(2);
  const opts = {
    only: '',
    limit: Infinity,
    scriptsOnly: false,
    audioOnly: false,
    forceScripts: false,
    forceAudio: false,
    delayMs: 1200,
    concurrency: 4,
  };
  for (const a of args) {
    if (a.startsWith('--only=')) opts.only = a.slice(7);
    else if (a.startsWith('--limit=')) opts.limit = Number(a.slice(8)) || Infinity;
    else if (a === '--scripts-only') opts.scriptsOnly = true;
    else if (a === '--audio-only') opts.audioOnly = true;
    else if (a === '--force-scripts') opts.forceScripts = true;
    else if (a === '--force-audio') opts.forceAudio = true;
    else if (a.startsWith('--delay-ms=')) opts.delayMs = Number(a.slice(11)) || 1200;
    else if (a.startsWith('--concurrency=')) opts.concurrency = Math.max(1, Number(a.slice(14)) || 4);
  }
  return opts;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchJsonWithRetry(url, body, { retries = 4, label = 'API' } = {}) {
  let attempt = 0;
  while (true) {
    attempt++;
    const resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const text = await resp.text();
    let json = {};
    try {
      json = JSON.parse(text);
    } catch {
      json = { error: { message: text.slice(0, 300) } };
    }
    if (resp.ok) return json;

    const msg = json?.error?.message || `HTTP ${resp.status}`;
    const isDailyCap = /per[\s_]*day|daily|GenerateRequestsPerDay|generate_content_free_tier_requests|limit:\s*0\b/i.test(msg);
    const isRate = !isDailyCap && (resp.status === 429 || resp.status === 503 || /quota|rate|resource_exhausted|overloaded/i.test(msg));
    if (!isRate || attempt > retries) {
      const err = new Error(`${label} failed (${resp.status}): ${msg}`);
      err.status = resp.status;
      err.isQuota = resp.status === 429 || /quota|resource_exhausted/i.test(msg);
      err.isDailyCap = isDailyCap;
      throw err;
    }

    // Parse suggested retry delay if Gemini provides one (e.g. "Please retry in 28.4s")
    const retryMatch = /retry in\s+([\d.]+)s/i.exec(msg);
    const waitMs = retryMatch
      ? Math.ceil(Number(retryMatch[1]) * 1000) + 1500
      : Math.min(60000, 5000 * Math.pow(2, attempt - 1));
    console.log(`  [Rate limit/retry ${attempt}/${retries}] ${label}: waiting ${Math.round(waitMs / 1000)}s...`);
    await sleep(waitMs);
  }
}

async function generatePodcastScript(article, apiKey) {
  const cleanContent = (article.content || '')
    .replace(/<div\s*$/i, '')
    .trim()
    .slice(0, 26000);

  const systemPrompt = [
    'You are writing a hilarious, witty, deeply engaging 10-minute educational podcast script for ACCA Advanced Performance Management (APM) students.',
    'Hosts:',
    '- Dan: Enthusiastic, quick-witted, slightly dramatic finance nerd who loves roasting corporate buzzwords and relatable ACCA exam panic.',
    '- Denitta: Sharp, razor-smart senior APM tutor energy, deadpan comedic timing, brutally practical about how the ACCA examining team awards marks and catches lazy textbook answers.',
    '',
    'CRITICAL RULES:',
    '1. Target 1,450 to 1,650 spoken words total so it reads aloud as a ~10-minute episode.',
    '2. Output ONLY clean dialogue lines strictly starting with "Dan: " or "Denitta: " (alternate speakers briskly and naturally across ~32 to 44 punchy back-and-forth turns).',
    '3. Use natural English contractions and possessives (e.g., "let\'s", "it\'s", "don\'t", "organization\'s") — NEVER write awkward expansions like "let is" or "organization is".',
    '4. Do NOT include stage directions, asterisks, brackets, sound cues, or markdown formatting (NEVER write [laughs], *chuckles*, (sighs), **bold**, or ### headings — TTS reads symbols literally!). Express humor through snappy jokes, playful roasting, relatable ACCA exam nightmares, witty analogies, and conversational banter ("Wait, hold on—", "Ha! Classic APM trap!").',
    '5. Cover ALL major technical frameworks, definitions, examples, pros/cons, and exam pitfalls from the provided ACCA article accurately. Do not invent fake syllabus facts.',
    '6. Include a funny cold-open hook at the start and a rapid-fire "3 things to steal for exam day" wrap-up at the end.',
  ].join('\n');

  const userPrompt = [
    `Article Title: ${article.title}`,
    `Syllabus Area: ${article.sectionTitle}`,
    `Summary: ${article.blurb}`,
    '',
    'Full ACCA Technical Article Text:',
    cleanContent,
    '',
    'Write the complete 1,450-1,650 word podcast script between Dan and Denitta now.',
  ].join('\n');

  const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`;
  const json = await fetchJsonWithRetry(
    url,
    {
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
      generationConfig: {
        temperature: 0.85,
        maxOutputTokens: 8192,
      },
    },
    { retries: 4, label: `Script(${article.id})` }
  );

  const rawText = json?.candidates?.[0]?.content?.parts?.map((p) => p.text).join('') || '';
  const turns = parseDialogueTurns(rawText);
  if (turns.length < 6) {
    throw new Error(`Script parser returned only ${turns.length} turns for ${article.id}`);
  }
  return {
    rawScript: turns.map((t) => `${t.speaker}: ${t.text}`).join('\n\n'),
    turns,
    scriptWords: turns.reduce((sum, t) => sum + t.text.split(/\s+/).filter(Boolean).length, 0),
  };
}

function parseDialogueTurns(rawText) {
  const lines = String(rawText || '').split(/\r?\n/);
  const turns = [];
  let current = null;

  for (const rawLine of lines) {
    const line = rawLine
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/\*[^*]{1,30}\*/g, '')
      .replace(/\[[^\]]{1,40}\]/g, '')
      .trim();
    if (!line) continue;

    const m = /^(Dan|Denitta)\s*:\s*(.+)$/i.exec(line);
    if (m) {
      const speaker = m[1].toLowerCase() === 'dan' ? 'Dan' : 'Denitta';
      if (current) turns.push(current);
      current = { speaker, text: m[2].trim() };
    } else if (current) {
      current.text = `${current.text} ${line}`.replace(/\s+/g, ' ').trim();
    }
  }
  if (current && current.text) turns.push(current);
  return turns;
}

function chunkTurnsForTts(turns, maxChars = 3400) {
  const chunks = [];
  let cur = [];
  let curLen = 0;

  for (const t of turns) {
    const line = `${t.speaker}: ${t.text}`;
    if (cur.length > 0 && curLen + line.length + 1 > maxChars) {
      chunks.push(cur.join('\n'));
      cur = [line];
      curLen = line.length;
    } else {
      cur.push(line);
      curLen += line.length + 1;
    }
  }
  if (cur.length) chunks.push(cur.join('\n'));
  return chunks;
}

async function synthesizeMultiSpeakerChunk(chunkText, apiKey, label) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-tts:generateContent?key=${encodeURIComponent(apiKey)}`;
  const prompt = `Read this lively, funny, natural two-host educational podcast conversation with great comedic timing and warm energy:\n\n${chunkText}`;

  const json = await fetchJsonWithRetry(
    url,
    {
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          multiSpeakerVoiceConfig: {
            speakerVoiceConfigs: [
              {
                speaker: 'Dan',
                voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Puck' } },
              },
              {
                speaker: 'Denitta',
                voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Kore' } },
              },
            ],
          },
        },
      },
    },
    { retries: 4, label }
  );

  const parts = json?.candidates?.[0]?.content?.parts || [];
  const audioPart = parts.find((p) => p?.inlineData?.data);
  if (!audioPart?.inlineData?.data) {
    throw new Error(`No audio data returned for ${label}`);
  }
  return {
    pcmBuffer: Buffer.from(audioPart.inlineData.data, 'base64'),
    mimeType: audioPart.inlineData.mimeType || 'audio/L16;codec=pcm;rate=24000',
  };
}

function encodePcmToMp3(pcmBuffer, outPath, sampleRate = 24000) {
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const res = spawnSync(
    FFMPEG_BIN,
    [
      '-y',
      '-f', 's16le',
      '-ar', String(sampleRate),
      '-ac', '1',
      '-i', 'pipe:0',
      '-af', 'alimiter=limit=0.89:attack=5:release=50',
      '-codec:a', 'libmp3lame',
      '-b:a', '64k',
      outPath,
    ],
    {
      input: pcmBuffer,
      maxBuffer: 50 * 1024 * 1024,
    }
  );
  if (res.status !== 0) {
    throw new Error(`ffmpeg failed (${res.status}): ${(res.stderr || '').toString('utf8').slice(-400)}`);
  }
}

function buildTimedCues(turns) {
  const weights = turns.map((t) => Math.max(10, t.text.length));
  const total = weights.reduce((a, b) => a + b, 0) || 1;
  let acc = 0;
  return turns.map((t, idx) => {
    const startFraction = acc / total;
    acc += weights[idx];
    const endFraction = acc / total;
    return {
      speaker: t.speaker,
      text: t.text,
      startFraction: Number(startFraction.toFixed(5)),
      endFraction: Number(endFraction.toFixed(5)),
    };
  });
}

function saveCatalog(data) {
  fs.writeFileSync(DATA_PATH, JSON.stringify(data, null, 2), 'utf8');
}

async function processArticle(a, totalCount, opts, apiKey, data) {
  if (a.content) {
    a.content = a.content.replace(/\n*<div\s*$/i, '').trim();
  }

  if (!opts.audioOnly && (!a.podcastTurns?.length || opts.forceScripts)) {
    const scriptRes = await generatePodcastScript(a, apiKey);
    a.podcastTitle = `${a.title} — Dan & Denitta`;
    a.podcastScript = scriptRes.rawScript;
    a.podcastTurns = scriptRes.turns;
    a.podcastWords = scriptRes.scriptWords;
    a.podcastCues = buildTimedCues(scriptRes.turns);
    a.estDurationSec = Math.round((scriptRes.scriptWords / 150) * 60);
    saveCatalog(data);
    console.log(`[${a.index}/${totalCount}] Script saved: ${a.title} (${scriptRes.turns.length} turns, ${scriptRes.scriptWords} words, ~${(a.estDurationSec / 60).toFixed(1)} min)`);
    await sleep(opts.delayMs);
  } else if (a.podcastTurns?.length && opts.scriptsOnly) {
    console.log(`[${a.index}/${totalCount}] Script exists: ${a.title} (${a.podcastWords} words)`);
  }

  if (opts.scriptsOnly) return true;

  const mp3Rel = `./hub/audio/articles/${a.id}.mp3`;
  const mp3Abs = path.join(ROOT, 'hub/audio/articles', `${a.id}.mp3`);

  if (!opts.forceAudio && fs.existsSync(mp3Abs) && fs.statSync(mp3Abs).size > 20000 && a.audioUrl === mp3Rel) {
    console.log(`[${a.index}/${totalCount}] MP3 exists: ${a.title} (${(fs.statSync(mp3Abs).size / 1024 / 1024).toFixed(2)} MB, ${a.durationSec}s)`);
    return true;
  }

  if (!a.podcastTurns?.length) {
    console.log(`[${a.index}/${totalCount}] Skipping audio (no script): ${a.title}`);
    return false;
  }

  const ttsChunks = chunkTurnsForTts(a.podcastTurns, 3400);
  console.log(`[${a.index}/${totalCount}] Synthesizing ${ttsChunks.length} TTS chunk(s) for ${a.title}...`);
  const pcmParts = [];
  let sampleRate = 24000;

  for (let c = 0; c < ttsChunks.length; c++) {
    const res = await synthesizeMultiSpeakerChunk(
      ttsChunks[c],
      apiKey,
      `TTS(${a.id} ${c + 1}/${ttsChunks.length})`
    );
    const rateMatch = /rate=(\d+)/i.exec(res.mimeType);
    if (rateMatch) sampleRate = Number(rateMatch[1]);
    pcmParts.push(res.pcmBuffer);
    console.log(`  [${a.index}/${totalCount}] Chunk ${c + 1}/${ttsChunks.length}: ${(res.pcmBuffer.length / (sampleRate * 2)).toFixed(1)}s`);
    if (c + 1 < ttsChunks.length) await sleep(opts.delayMs);
  }

  const fullPcm = Buffer.concat(pcmParts);
  const durationSec = Math.round(fullPcm.length / (sampleRate * 2));
  encodePcmToMp3(fullPcm, mp3Abs, sampleRate);
  const sizeBytes = fs.statSync(mp3Abs).size;

  a.audioUrl = mp3Rel;
  a.durationSec = durationSec;
  a.audioSizeBytes = sizeBytes;
  saveCatalog(data);

  console.log(`[${a.index}/${totalCount}] Encoded ${mp3Rel}: ${durationSec}s (${(durationSec / 60).toFixed(2)} min), ${(sizeBytes / (1024 * 1024)).toFixed(2)} MB`);
  await sleep(opts.delayMs);
  return true;
}

async function main() {
  const opts = parseArgs();
  const apiKey = loadApiKey();
  if (!apiKey) {
    console.error('Missing Gemini API key (set PODCAST_GEMINI_API_KEY or GEMINI_API_KEY).');
    process.exit(1);
  }

  const data = JSON.parse(fs.readFileSync(DATA_PATH, 'utf8'));
  const articles = data.articles || [];
  const targets = [];

  for (const a of articles) {
    if (opts.only && a.id !== opts.only && String(a.index) !== opts.only) continue;
    targets.push(a);
    if (targets.length >= opts.limit) break;
  }

  let nextIdx = 0;
  let processed = 0;
  let abortedQuota = false;
  const failures = [];

  async function worker(workerId) {
    while (!abortedQuota) {
      const idx = nextIdx++;
      if (idx >= targets.length) break;
      const a = targets[idx];
      try {
        const ok = await processArticle(a, articles.length, opts, apiKey, data);
        if (ok) processed++;
      } catch (err) {
        console.error(`[Worker ${workerId}] ERROR on ${a.id}: ${err.message}`);
        failures.push({ id: a.id, error: err.message });
        if (err.isDailyCap || (err.isQuota && /per[\s_]*day|daily|GenerateRequestsPerDay|generate_content_free_tier_requests|limit:\s*0\b/i.test(err.message))) {
          abortedQuota = true;
          break;
        }
      }
    }
  }

  const workerCount = Math.min(opts.concurrency, Math.max(1, targets.length));
  await Promise.all(Array.from({ length: workerCount }, (_, i) => worker(i + 1)));

  console.log(`\nDone! Processed ${processed}/${targets.length} article(s). Failures: ${failures.length}.`);
  if (failures.length) {
    console.log('Failures:', JSON.stringify(failures, null, 2));
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error('\nERROR:', err.message);
  process.exit(1);
});
