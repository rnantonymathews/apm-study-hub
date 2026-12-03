import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const PORT = Number(process.env.PORT || 4173);

function loadEnvFile() {
  const envPath = path.join(ROOT, '.env');
  const vars = { ...process.env };
  if (fs.existsSync(envPath)) {
    const raw = fs.readFileSync(envPath, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq > 0) {
        const k = trimmed.slice(0, eq).trim();
        const v = trimmed.slice(eq + 1).trim().replace(/^['"]|['"]$/g, '');
        if (!vars[k]) vars[k] = v;
      }
    }
  }
  return vars;
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.pdf': 'application/pdf',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.mp4': 'video/mp4',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.md': 'text/markdown; charset=utf-8',
};

const ACCA_INDEX_URL =
  'https://www.accaglobal.com/gb/en/student/exam-support-resources/professional-exams-study-resources/p5/technical-articles.html';

function decodeEntities(str) {
  return String(str || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&rsquo;|&lsquo;/gi, "'")
    .replace(/&rdquo;|&ldquo;/gi, '"')
    .replace(/&ndash;/gi, '–')
    .replace(/&mdash;/gi, '—')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));
}

function stripHtmlTags(html) {
  return decodeEntities(String(html || '').replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

function resolveAccaUrl(href) {
  if (!href) return '';
  if (/^https?:\/\//i.test(href)) return href;
  if (href.startsWith('//')) return `https:${href}`;
  if (href.startsWith('/')) return `https://www.accaglobal.com${href}`;
  return `https://www.accaglobal.com/${href.replace(/^\.\//, '')}`;
}

async function checkAccaArticlesUpdates() {
  const resp = await fetch(ACCA_INDEX_URL, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
      Accept: 'text/html,application/xhtml+xml,*/*',
    },
  });
  if (!resp.ok) {
    throw new Error(`ACCA Global returned HTTP ${resp.status}`);
  }
  const html = await resp.text();
  const lastModMatch = /<meta\b[^>]*name=["']lastModDate["'][^>]*content=["']([^"']+)["']/i.exec(html);
  const remoteLastModDate = lastModMatch ? lastModMatch[1] : '';

  const mainMatch = /<main\b[^>]*>([\s\S]*?)<\/main>/i.exec(html);
  const scope = (mainMatch ? mainMatch[1] : html).replace(/<(script|style|noscript|svg)\b[^>]*>[\s\S]*?<\/\1>/gi, '');

  const anchorRe = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  const liveLinks = [];
  const seen = new Set();
  let m;
  while ((m = anchorRe.exec(scope)) !== null) {
    const url = resolveAccaUrl(m[1].trim());
    const title = stripHtmlTags(m[2]);
    if (!/technical-articles\//i.test(url) || !title || seen.has(url)) continue;
    seen.add(url);
    liveLinks.push({ url, title });
  }

  const localPath = path.join(ROOT, 'hub/data/acca-articles.json');
  const localData = fs.existsSync(localPath) ? JSON.parse(fs.readFileSync(localPath, 'utf8')) : { articles: [] };
  const localUrls = new Set((localData.articles || []).map((a) => a.url));

  const newArticles = liveLinks.filter((item) => !localUrls.has(item.url));
  return {
    checkedAt: new Date().toISOString(),
    remoteLastModDate,
    localLastModDate: localData.lastModDate || '',
    remoteCount: liveLinks.length,
    localCount: (localData.articles || []).length,
    newArticles,
  };
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

async function readBodyJson(req) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > 2_000_000) throw new Error('Payload too large');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}

async function callGemini({ apiKey, model, systemPrompt, userPrompt, temperature = 0.25 }) {
  const m = model || 'gemini-2.5-flash';
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
      generationConfig: { temperature },
    }),
  });
  const json = await resp.json();
  if (!resp.ok) {
    throw new Error(json?.error?.message || `Gemini HTTP ${resp.status}`);
  }
  return json?.candidates?.[0]?.content?.parts?.map((p) => p.text).join('') || '';
}

async function callOpenAICompatible({ baseUrl, apiKey, model, systemPrompt, userPrompt, temperature = 0.25 }) {
  const cleanBase = (baseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '');
  const resp = await fetch(`${cleanBase}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
    },
    body: JSON.stringify({
      model: model || 'gpt-4o-mini',
      temperature,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
    }),
  });
  const json = await resp.json();
  if (!resp.ok) {
    throw new Error(json?.error?.message || `LLM HTTP ${resp.status}`);
  }
  return json?.choices?.[0]?.message?.content || '';
}

async function callGeminiTts({ apiKey, model, text, voiceName = 'Kore' }) {
  const m = model || 'gemini-2.5-flash-preview-tts';
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const promptText = `Read clearly, warmly, and at a steady educational audiobook pace:\n\n${text}`;
  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: promptText }] }],
      generationConfig: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName: voiceName || 'Kore' },
          },
        },
      },
    }),
  });
  const json = await resp.json();
  if (!resp.ok) {
    throw new Error(json?.error?.message || `Gemini TTS HTTP ${resp.status}`);
  }
  const parts = json?.candidates?.[0]?.content?.parts || [];
  const audioPart = parts.find((p) => p?.inlineData?.data);
  if (!audioPart?.inlineData?.data) {
    throw new Error('Gemini TTS returned no audio data.');
  }
  return {
    audioBase64: audioPart.inlineData.data,
    mimeType: audioPart.inlineData.mimeType || 'audio/L16;codec=pcm;rate=24000',
    model: m,
    voiceName,
  };
}

async function runLlm(payload, systemPrompt, userPrompt) {
  const env = loadEnvFile();
  const provider = payload.provider || (env.GEMINI_API_KEY ? 'gemini' : env.OPENAI_API_KEY ? 'openai' : 'gemini');
  if (provider === 'openai' || provider === 'custom') {
    const apiKey = payload.apiKey || env.OPENAI_API_KEY || '';
    const baseUrl = payload.baseUrl || env.OPENAI_BASE_URL || 'https://api.openai.com/v1';
    if (!apiKey && !payload.baseUrl) {
      throw new Error('No OpenAI/custom API key configured');
    }
    return callOpenAICompatible({
      baseUrl,
      apiKey,
      model: payload.model || env.OPENAI_MODEL || 'gpt-4o-mini',
      systemPrompt,
      userPrompt,
    });
  }
  const apiKey = payload.apiKey || env.GEMINI_API_KEY || '';
  if (!apiKey) {
    throw new Error('No Gemini API key configured');
  }
  return callGemini({
    apiKey,
    model: payload.model || env.GEMINI_MODEL || 'gemini-2.5-flash',
    systemPrompt,
    userPrompt,
  });
}

function serveStaticFile(req, res, urlPath) {
  const decoded = decodeURIComponent(urlPath.split('?')[0]);
  const cleanRel = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '');
  const resolved = path.resolve(ROOT, cleanRel);

  if (!resolved.startsWith(ROOT)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  // Block exposing .env or scripts source unnecessarily
  if (cleanRel.startsWith('.env') || cleanRel.includes('/.git')) {
    res.writeHead(404);
    res.end('Not found');
    return;
  }

  let target = resolved;
  if (fs.existsSync(target) && fs.statSync(target).isDirectory()) {
    target = path.join(target, 'index.html');
  }
  if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
    res.writeHead(404);
    res.end('Not found');
    return;
  }

  const stat = fs.statSync(target);
  const ext = path.extname(target).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  const range = req.headers.range;

  if (range && (ext === '.pdf' || ext === '.mp3' || ext === '.wav' || ext === '.mp4')) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (!match) {
      res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
      res.end();
      return;
    }
    const start = match[1] ? Number(match[1]) : 0;
    const end = match[2] ? Math.min(Number(match[2]), stat.size - 1) : stat.size - 1;
    if (start > end || start >= stat.size) {
      res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
      res.end();
      return;
    }
    res.writeHead(206, {
      'Content-Range': `bytes ${start}-${end}/${stat.size}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': end - start + 1,
      'Content-Type': contentType,
      'Cache-Control': 'public, max-age=3600',
    });
    fs.createReadStream(target, { start, end }).pipe(res);
    return;
  }

  res.writeHead(200, {
    'Content-Type': contentType,
    'Content-Length': stat.size,
    'Accept-Ranges': 'bytes',
    'Cache-Control': ext === '.html' || ext === '.js' ? 'no-cache' : 'public, max-age=3600',
  });
  fs.createReadStream(target).pipe(res);
}

const server = http.createServer(async (req, res) => {
  const urlPath = req.url || '/';

  if (req.method === 'GET' && urlPath === '/api/acca/check') {
    try {
      const report = await checkAccaArticlesUpdates();
      return sendJson(res, 200, report);
    } catch (err) {
      return sendJson(res, 502, { error: err.message });
    }
  }

  if (req.method === 'GET' && urlPath === '/api/ai/status') {
    const env = loadEnvFile();
    return sendJson(res, 200, {
      serverOnline: true,
      hasServerGeminiKey: Boolean(env.GEMINI_API_KEY),
      hasServerOpenAIKey: Boolean(env.OPENAI_API_KEY),
    });
  }

  if (req.method === 'POST' && urlPath === '/api/ai/live-token') {
    try {
      const payload = await readBodyJson(req);
      const env = loadEnvFile();
      const apiKey = payload.apiKey || env.GEMINI_API_KEY || '';
      if (!apiKey) {
        return sendJson(res, 400, { error: 'No Gemini API key configured for Gemini Live.' });
      }
      const resp = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/auth_tokens?key=${encodeURIComponent(apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ uses: 1 }),
        }
      );
      const json = await resp.json();
      if (!resp.ok || !json?.name) {
        return sendJson(res, 400, { error: json?.error?.message || `Live token HTTP ${resp.status}` });
      }
      return sendJson(res, 200, { token: json.name, model: 'models/gemini-4-live' });
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }

  if (req.method === 'POST' && urlPath === '/api/ai/chat') {
    try {
      const payload = await readBodyJson(req);
      const text = await runLlm(payload, payload.systemPrompt || '', payload.userPrompt || '');
      return sendJson(res, 200, { text });
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }

  if (req.method === 'POST' && urlPath === '/api/ai/validate') {
    try {
      const payload = await readBodyJson(req);
      const text = await runLlm(payload, payload.systemPrompt || '', payload.userPrompt || '');
      return sendJson(res, 200, { text });
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }

  if (req.method === 'POST' && urlPath === '/api/ai/tts') {
    try {
      const payload = await readBodyJson(req);
      const env = loadEnvFile();
      const apiKey = payload.apiKey || env.GEMINI_API_KEY || '';
      if (!apiKey) {
        return sendJson(res, 400, { error: 'No Gemini API key configured for TTS.' });
      }
      const tts = await callGeminiTts({
        apiKey,
        model: payload.model || env.GEMINI_TTS_MODEL || 'gemini-2.5-flash-preview-tts',
        text: payload.text || '',
        voiceName: payload.voiceName || 'Kore',
      });
      return sendJson(res, 200, tts);
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }

  if (req.method === 'GET' || req.method === 'HEAD') {
    return serveStaticFile(req, res, urlPath);
  }

  res.writeHead(405);
  res.end('Method not allowed');
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`\n  APM Study Hub running!`);
  console.log(`  Local:   http://localhost:${PORT}`);
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal) {
        console.log(`  Network: http://${net.address}:${PORT}`);
      }
    }
  }
  console.log(`  Serving authorized ACCA APM workspace from: ${ROOT}\n`);
});
