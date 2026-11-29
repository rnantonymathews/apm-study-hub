// Strictly grounded APM AI Engine (Client RAG + Optional Live LLM + Offline Rubric Grader)

const STOPWORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'been', 'being', 'by', 'can', 'could',
  'did', 'do', 'does', 'doing', 'for', 'from', 'had', 'has', 'have', 'how', 'i', 'if',
  'in', 'into', 'is', 'it', 'its', 'may', 'might', 'more', 'most', 'my', 'not', 'of',
  'on', 'or', 'our', 'out', 'should', 'so', 'some', 'such', 'than', 'that', 'the',
  'their', 'them', 'then', 'there', 'these', 'they', 'this', 'to', 'up', 'use', 'used',
  'using', 'very', 'was', 'we', 'were', 'what', 'when', 'where', 'which', 'who', 'why',
  'will', 'with', 'would', 'you', 'your', 'about', 'explain', 'define', 'tell', 'me',
  'please', 'give', 'example', 'acca', 'apm', 'chapter'
]);

const APM_DOMAIN_HINTS = new Set([
  'apm', 'acca', 'minimax', 'maximax', 'maximin', 'payoff', 'stakeholder', 'stakeholders',
  'mendelow', 'sustainability', 'esg', 'ema', 'pema', 'mema', 'budget', 'budgeting',
  'zbb', 'abb', 'variance', 'variances', 'regression', 'high-low', 'bpr', 're-engineering',
  'sla', 'erp', 'silos', 'analytics', 'predictive', 'prescriptive', 'gdpr', 'cdr',
  'hopwood', 'dysfunctional', 'myopia', 'ossification', 'roce', 'roe', 'eps', 'tsr',
  'ebitda', 'npv', 'gearing', 'liquidity', 'receivables', 'payables', 'divisional',
  'roi', 'eva', 'nopat', 'wacc', 'mva', 'vbm', 'nfpo', 'nfpi', 'vfm', 'scorecard',
  'fitzgerald', 'nps', 'paf', 'tqm', 'kaizen', 'costing', 'jit', 'dmaic', 'wastage',
  'scepticism', 'acumen', 'swot', 'pest', 'pestel', 'porter', 'csf', 'csfs', 'kpi', 'kpis',
  'benchmarking', 'controllable', 'traceable', 'sensitivity', 'overtrading',
  'amortisation', 'depreciation', 'dividends', 'shareholder', 'shareholders', 'profitability',
  'absorption', 'marginal', 'throughput', 'lifecycle', 'life-cycle',
  'remediation', 'contingent', 'reputational', 'simultaneity', 'heterogeneity',
  'intangibility', 'perishability', 'congruence', 'sub-optimisation', 'fixation',
  'appraisal', 'conformance', 'remuneration', 'esos', 'telematics',
  // Exam Kit named cases
  'soulseat', 'belivat', 'neaty', 'freuchie', 'fiag', 'achilty', 'arkaig', 'folt',
  'rezillos', 'fearties', 'chiven', 'thyme', 'dargeboard', 'flack', 'monza', 'boltzman',
  'ehas', 'chairn', 'vatten', 'jmr', 'morlich', 'sgoltaire', 'chicory', 'meikle', 'harray',
  'veyatie', 'daldorn', 'cicely', 'roan', 'saugh', 'avich', 'cuthbert', 'framiltone',
  'alflonnso', 'cortinas', 'vunderg', 'zones', 'pattack', 'assynt', 'tosemary', 'eck',
  'gricey', 'booxe', 'posie', 'teeland', 'breac', 'ruard', 'gare', 'spiggie', 'scye',
  'bazeele', 'dibble', 'borralan', 'ghaill', 'barscobe', 'curra', 'luvij', 'bluefin',
  'trool', 'quark'
]);

const APM_PHRASE_HINTS = [
  'performance management', 'performance measurement', 'strategic planning', 'risk and uncertainty',
  'expected value', 'standard deviation', 'capital employed', 'cost of capital', 'six capitals',
  'integrated reporting', 'triple bottom line', 'input-output', 'mass balance', 'flow cost',
  'beyond budgeting', 'rolling budget', 'zero-based', 'zero based', 'activity-based', 'activity based',
  'learning curve', 'planning gap', 'value chain', 'business structure', 'network structure',
  'joint venture', 'strategic alliance', 'data silo', 'big data', '5 vs', 'five vs', '5 ss', 'five ss',
  'explainable ai', 'black box', 'information overload', 'performance report', 'tunnel vision',
  'measure fixation', 'what gets measured', 'residual income', 'transfer price', 'transfer pricing',
  'value for money', 'league table', 'not-for-profit', 'not for profit', 'cost-benefit',
  'balanced scorecard', 'building block', 'performance pyramid', 'net promoter', 'cost of quality',
  'target cost', 'cost gap', 'six sigma', 'just-in-time', 'just in time', '7 wastes',
  'professional skills', 'quick ratio', 'acid test', 'current ratio', 'interest cover',
  'operational gearing', 'financial gearing', 'gross profit', 'operating profit', 'dividend yield',
  'dividend cover', 'p/e ratio', 'asset turnover', 'inventory holding', 'idle time', 'value-based'
];

export function tokenize(text) {
  return (text || '')
    .toLowerCase()
    .replace(/[^a-z0-9²\-]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 1 && !STOPWORDS.has(w));
}

export class ApmAiEngine {
  constructor() {
    this.chunks = null;
    this.loadingPromise = null;
    this.df = new Map();
    this.avgDocLen = 180;
    this.serverStatus = { serverOnline: false, hasServerGeminiKey: false, hasServerOpenAIKey: false };
    this.settings = this.loadSettings();
  }

  loadSettings() {
    try {
      const raw = localStorage.getItem('apm_ai_settings_v1');
      if (raw) return JSON.parse(raw);
    } catch {}
    return {
      provider: 'grounded',
      apiKey: '',
      model: 'gemini-2.5-flash',
      baseUrl: 'https://api.openai.com/v1',
    };
  }

  saveSettings(next) {
    this.settings = { ...this.settings, ...next };
    localStorage.setItem('apm_ai_settings_v1', JSON.stringify(this.settings));
  }

  async checkServerStatus() {
    if (typeof location !== 'undefined' && location.hostname.endsWith('github.io')) {
      this.serverStatus = { serverOnline: false, hasServerGeminiKey: false, hasServerOpenAIKey: false };
      return this.serverStatus;
    }
    try {
      const resp = await fetch('./api/ai/status');
      if (resp.ok) {
        this.serverStatus = await resp.json();
      }
    } catch {
      this.serverStatus = { serverOnline: false, hasServerGeminiKey: false, hasServerOpenAIKey: false };
    }
    return this.serverStatus;
  }

  hasLiveLlmConfigured() {
    if (this.settings.provider === 'gemini') {
      return Boolean(this.settings.apiKey || this.serverStatus.hasServerGeminiKey);
    }
    if (this.settings.provider === 'openai') {
      return Boolean(this.settings.apiKey || this.settings.baseUrl?.includes('localhost') || this.serverStatus.hasServerOpenAIKey);
    }
    return false;
  }

  _getGeminiTtsKey() {
    if (this.settings.provider === 'gemini' && this.settings.apiKey) return this.settings.apiKey;
    if (this.settings.apiKey && String(this.settings.apiKey).startsWith('AIza')) return this.settings.apiKey;
    return '';
  }

  hasGeminiTtsConfigured() {
    return Boolean(this.serverStatus.hasServerGeminiKey || this._getGeminiTtsKey());
  }

  async synthesizeSpeech(text, { voiceName = 'Kore', model = 'gemini-2.5-flash-preview-tts' } = {}) {
    const cleanText = String(text || '').trim();
    if (!cleanText) throw new Error('No narration text provided.');
    const userGeminiKey = this._getGeminiTtsKey();

    // 1. Local dev server proxy (supports server .env GEMINI_API_KEY or client key)
    if (this.serverStatus.serverOnline && (this.serverStatus.hasServerGeminiKey || userGeminiKey)) {
      const resp = await fetch('./api/ai/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: cleanText,
          voiceName,
          model,
          apiKey: userGeminiKey,
        }),
      });
      const json = await resp.json();
      if (!resp.ok) throw new Error(json.error || `TTS HTTP ${resp.status}`);
      return json;
    }

    // 2. Direct browser call when hosted statically (e.g. GitHub Pages PWA)
    if (!userGeminiKey) {
      throw new Error('No Gemini API key configured');
    }

    const promptText = `Read clearly, warmly, and at a steady educational audiobook pace:\n\n${cleanText}`;
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(userGeminiKey)}`;
    const resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: promptText }] }],
        generationConfig: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName },
            },
          },
        },
      }),
    });
    const json = await resp.json();
    if (!resp.ok) throw new Error(json?.error?.message || `Gemini TTS HTTP ${resp.status}`);
    const parts = json?.candidates?.[0]?.content?.parts || [];
    const audioPart = parts.find((p) => p?.inlineData?.data);
    if (!audioPart?.inlineData?.data) {
      throw new Error('Gemini TTS returned no audio data.');
    }
    return {
      audioBase64: audioPart.inlineData.data,
      mimeType: audioPart.inlineData.mimeType || 'audio/L16;codec=pcm;rate=24000',
      model,
      voiceName,
    };
  }

  async ensureCorpus() {
    if (this.chunks) return this.chunks;
    if (this.loadingPromise) return this.loadingPromise;

    this.loadingPromise = fetch('./hub/data/corpus-chunks.json')
      .then((r) => {
        if (!r.ok) throw new Error('Failed to load authorized APM corpus');
        return r.json();
      })
      .then((data) => {
        this.chunks = data;
        let totalLen = 0;
        const df = new Map();
        for (const chunk of data) {
          const toks = tokenize(chunk.text);
          chunk._toks = toks;
          chunk._tf = new Map();
          for (const t of toks) {
            chunk._tf.set(t, (chunk._tf.get(t) || 0) + 1);
          }
          totalLen += toks.length;
          for (const uniq of chunk._tf.keys()) {
            df.set(uniq, (df.get(uniq) || 0) + 1);
          }
        }
        this.df = df;
        this.avgDocLen = data.length ? totalLen / data.length : 180;
        return this.chunks;
      });

    return this.loadingPromise;
  }

  retrieve(query, { chapterHint = null, topK = 6 } = {}) {
    if (!this.chunks || !this.chunks.length) return [];
    const qToks = tokenize(query);
    if (!qToks.length) return [];

    const qLower = query.toLowerCase();
    const N = this.chunks.length;
    const k1 = 1.4;
    const b = 0.7;

    const scored = [];
    for (const doc of this.chunks) {
      let score = 0;
      const docLen = doc._toks.length || 1;
      for (const term of qToks) {
        const tf = doc._tf.get(term) || 0;
        if (!tf) continue;
        const df = this.df.get(term) || 1;
        const idf = Math.log((N - df + 0.5) / (df + 0.5) + 1);
        const num = tf * (k1 + 1);
        const den = tf + k1 * (1 - b + b * (docLen / this.avgDocLen));
        score += idf * (num / den);
      }
      if (score <= 0) continue;

      // Exact phrase boost
      const docLower = doc.text.toLowerCase();
      if (qLower.length > 5 && docLower.includes(qLower)) {
        score *= 1.45;
      }
      // Prefer structured Babi / Formula Sheet / Study Text slightly over raw exam answers unless question name matches
      if (doc.sourceType === 'babi' || doc.sourceType === 'formula_sheet') score *= 1.15;
      if (chapterHint && doc.chapter === chapterHint) score *= 1.3;

      scored.push({ doc, score });
    }

    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, topK);
  }

  isInAuthorizedScope(query, hits) {
    if (!hits || hits.length === 0) return false;
    const qLower = (query || '').toLowerCase();
    const qToks = tokenize(query);
    if (qToks.some((t) => APM_DOMAIN_HINTS.has(t))) return true;
    if (APM_PHRASE_HINTS.some((p) => qLower.includes(p))) return true;
    if (/\b(ch|chapter)\s*\d{1,2}\b/i.test(query)) return true;
    return false;
  }

  async _callLlm(endpoint, systemPrompt, userPrompt) {
    // 1. Try local server proxy first if server is running
    if (this.serverStatus.serverOnline) {
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: this.settings.provider,
          apiKey: this.settings.apiKey,
          model: this.settings.model,
          baseUrl: this.settings.baseUrl,
          systemPrompt,
          userPrompt,
        }),
      });
      const json = await resp.json();
      if (!resp.ok) throw new Error(json.error || 'Server AI request failed');
      return json.text;
    }

    // 2. Direct browser call when hosted statically (PWA offline/static host)
    if (this.settings.provider === 'gemini' && this.settings.apiKey) {
      const m = this.settings.model || 'gemini-2.5-flash';
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent?key=${encodeURIComponent(this.settings.apiKey)}`;
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          generationConfig: { temperature: 0.2 },
        }),
      });
      const json = await resp.json();
      if (!resp.ok) throw new Error(json?.error?.message || `Gemini HTTP ${resp.status}`);
      return json?.candidates?.[0]?.content?.parts?.map((p) => p.text).join('') || '';
    }

    if (this.settings.provider === 'openai') {
      const base = (this.settings.baseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '');
      const resp = await fetch(`${base}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(this.settings.apiKey ? { Authorization: `Bearer ${this.settings.apiKey}` } : {}),
        },
        body: JSON.stringify({
          model: this.settings.model || 'gpt-4o-mini',
          temperature: 0.2,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
        }),
      });
      const json = await resp.json();
      if (!resp.ok) throw new Error(json?.error?.message || `OpenAI HTTP ${resp.status}`);
      return json?.choices?.[0]?.message?.content || '';
    }

    throw new Error('No live LLM configured');
  }

  async chat(query, { chapterHint = null } = {}) {
    await this.ensureCorpus();
    const hits = this.retrieve(query, { chapterHint, topK: 6 });

    if (!this.isInAuthorizedScope(query, hits) || hits.length === 0) {
      return {
        outOfScope: true,
        answer:
          'Outside authorized sources: I can ONLY answer questions grounded in your ACCA APM Study Text (Chapters 1–16), Babi Chapter Notes, ACCA APM Master Formula Sheet, and Exam Kit Questions & Answers.\n\nTry asking about an APM topic, formula, framework (e.g. EVA, Minimax Regret, Mendelow Matrix, Building Block Model), or Exam Kit case.',
        citations: [],
      };
    }

    const citations = hits.slice(0, 4).map(({ doc }) => ({
      id: doc.id,
      label: doc.sourceLabel,
      chapter: doc.chapter,
      page: doc.page,
      pdfUrl: doc.pdfUrl,
      sourceType: doc.sourceType,
    }));

    if (this.hasLiveLlmConfigured()) {
      try {
        const contextBlock = hits
          .map(({ doc }, i) => `[Source ${i + 1}: ${doc.sourceLabel}]\n${doc.text.slice(0, 1500)}`)
          .join('\n\n---\n\n');

        const systemPrompt =
          'You are Stuby, the ACCA APM StudyStation tutor. Answer the user STRICTLY and EXCLUSIVELY using the provided source excerpts from the ACCA APM Study Text (2026-27), Babi Chapter Notes, Master Formula Sheet, and Exam Kit. ' +
          'Never use external facts unrelated to those excerpts. If the excerpts do not contain the answer or the question falls outside these ACCA APM documents, clearly say so and refuse. ' +
          'Cite sources inline like [Study Text Ch 3 · p.5] or [Babi Notes Ch 4]. Keep explanations clear, exam-focused, and well-structured.';

        const userPrompt = `Authorized Source Excerpts:\n\n${contextBlock}\n\nStudent Question: ${query}`;
        const text = await this._callLlm('/api/ai/chat', systemPrompt, userPrompt);
        return { outOfScope: false, answer: text.trim(), citations, engine: 'live-llm' };
      } catch (err) {
        // Gracefully fall back to grounded local synthesis with a short notice
        const local = this._synthesizeLocalAnswer(query, hits);
        return {
          outOfScope: false,
          answer: `${local}\n\n(Live LLM fallback note: ${err.message})`,
          citations,
          engine: 'grounded-fallback',
        };
      }
    }

    return {
      outOfScope: false,
      answer: this._synthesizeLocalAnswer(query, hits),
      citations,
      engine: 'grounded-local',
    };
  }

  _synthesizeLocalAnswer(query, hits) {
    const qToks = new Set(tokenize(query));
    const blocks = [];

    for (const { doc } of hits.slice(0, 3)) {
      const lines = doc.text
        .split(/\n+/)
        .map((l) => l.trim())
        .filter((l) => l.length > 15 && !/^KAPLAN PUBLISHING/i.test(l));

      // Score individual lines/sentences for crispest excerpt
      const ranked = lines
        .map((line) => {
          const lToks = tokenize(line);
          let overlap = 0;
          for (const t of lToks) if (qToks.has(t)) overlap++;
          return { line, overlap };
        })
        .sort((a, b) => b.overlap - a.overlap);

      const bestLines = ranked
        .slice(0, 5)
        .filter((x) => x.overlap > 0 || ranked[0].overlap === 0)
        .map((x) => `• ${x.line.replace(/^[|+│├└─\-\s]+/, '')}`);

      if (bestLines.length) {
        blocks.push(`**${doc.sourceLabel}**\n${bestLines.join('\n')}`);
      }
    }

    if (!blocks.length) {
      return 'No strong match found in the authorized APM sources. Try phrasing your question with specific APM terms, chapter numbers, or formulas.';
    }

    return (
      `From your authorized APM sources:\n\n${blocks.join('\n\n')}\n\n` +
      `Tip: Tap any source pill below to jump straight to that chapter PDF, or add a Gemini/OpenAI key in Settings for conversational synthesis.`
    );
  }

  async validateAnswer(question, userAnswer) {
    // 1. Deterministic grading for MCQ
    if (question.type === 'mcq') {
      const chosen = Number(userAnswer);
      const isRight = Number.isInteger(chosen) && chosen === question.correctIndex;
      return {
        status: isRight ? 'pass' : 'fail',
        scorePct: isRight ? 100 : 0,
        verdict: isRight ? 'Correct!' : 'Incorrect',
        feedback: isRight
          ? 'Exact match with the source answer.'
          : `You selected option ${String.fromCharCode(65 + chosen)}, whereas option ${String.fromCharCode(65 + question.correctIndex)} is correct.`,
        matchedPoints: isRight ? ['Selected the accurate APM concept/calculation'] : [],
        missedPoints: isRight ? [] : [`Correct option: ${question.options[question.correctIndex]}`],
        modelAnswer: question.modelAnswer,
        source: question.source,
      };
    }

    // 2. Deterministic + partial-credit grading for Multi-Select
    if (question.type === 'multi') {
      const selected = Array.isArray(userAnswer) ? userAnswer.map(Number).sort((a, b) => a - b) : [];
      const expected = [...question.correctIndices].sort((a, b) => a - b);
      const expSet = new Set(expected);
      const selSet = new Set(selected);

      let hits = 0;
      let wrong = 0;
      for (const s of selSet) {
        if (expSet.has(s)) hits++;
        else wrong++;
      }
      const rawScore = Math.max(0, (hits - wrong * 0.5) / expected.length);
      const scorePct = Math.round(rawScore * 100);
      const status = scorePct === 100 ? 'pass' : scorePct >= 50 ? 'partial' : 'fail';

      const missed = expected
        .filter((i) => !selSet.has(i))
        .map((i) => `Missed: ${question.options[i]}`);
      const extraWrong = selected
        .filter((i) => !expSet.has(i))
        .map((i) => `Not applicable: ${question.options[i]}`);

      return {
        status,
        scorePct,
        verdict: scorePct === 100 ? 'All Correct!' : `${hits}/${expected.length} matched (${scorePct}%)`,
        feedback:
          scorePct === 100
            ? 'You identified every required element accurately.'
            : 'Review the missed and incorrectly included items below.',
        matchedPoints: selected.filter((i) => expSet.has(i)).map((i) => `Correctly included: ${question.options[i]}`),
        missedPoints: [...missed, ...extraWrong],
        modelAnswer: question.modelAnswer,
        source: question.source,
      };
    }

    // 3. Fill in the Blank
    if (question.type === 'blank') {
      const cleaned = String(userAnswer || '')
        .trim()
        .toLowerCase()
        .replace(/[%$£,]/g, '')
        .replace(/\s+/g, ' ');

      const accepted = (question.acceptedAnswers || []).map((a) =>
        a.toLowerCase().replace(/[%$£,]/g, '').replace(/\s+/g, ' ').trim()
      );
      const exact = accepted.some((a) => cleaned === a || (cleaned.length >= 3 && a.includes(cleaned) && cleaned.length >= a.length * 0.7));

      if (exact) {
        return {
          status: 'pass',
          scorePct: 100,
          verdict: 'Correct!',
          feedback: 'Exact terminology/value from the APM source materials.',
          matchedPoints: [`Answered "${userAnswer}"`],
          missedPoints: [],
          modelAnswer: question.modelAnswer,
          source: question.source,
        };
      }

      // If live LLM configured, allow semantic check for slight phrasing differences
      if (this.hasLiveLlmConfigured() && cleaned.length > 0) {
        return this._validateWithLlm(question, userAnswer);
      }

      return {
        status: 'fail',
        scorePct: 0,
        verdict: 'Not quite',
        feedback: `Expected "${question.acceptedAnswers[0]}".`,
        matchedPoints: [],
        missedPoints: [`Expected term/value: ${question.acceptedAnswers[0]}`],
        modelAnswer: question.modelAnswer,
        source: question.source,
      };
    }

    // 4. Define & 1-2 Paragraph Answers
    const answerText = String(userAnswer || '').trim();
    if (!answerText) {
      return {
        status: 'fail',
        scorePct: 0,
        verdict: 'No answer entered',
        feedback: 'Please write your response first before validating.',
        matchedPoints: [],
        missedPoints: question.rubricPoints || [],
        modelAnswer: question.modelAnswer,
        source: question.source,
      };
    }

    if (this.hasLiveLlmConfigured()) {
      try {
        return await this._validateWithLlm(question, answerText);
      } catch (err) {
        const local = this._validateWithLocalRubric(question, answerText);
        local.feedback = `${local.feedback} (Fallback rubric used: ${err.message})`;
        return local;
      }
    }

    return this._validateWithLocalRubric(question, answerText);
  }

  _validateWithLocalRubric(question, answerText) {
    const lower = answerText.toLowerCase();
    const groups = question.keyConceptGroups || [];
    const rubric = question.rubricPoints || [];
    const matchedPoints = [];
    const missedPoints = [];

    groups.forEach((synonyms, idx) => {
      const hit = synonyms.some((term) => lower.includes(term.toLowerCase()));
      const label = rubric[idx] || `Key concept ${idx + 1} (${synonyms[0]})`;
      if (hit) matchedPoints.push(label);
      else missedPoints.push(label);
    });

    const total = Math.max(1, groups.length);
    let scorePct = Math.round((matchedPoints.length / total) * 100);

    // Light length sanity check for paragraph answers so single-word dumps don't score 100%
    if (question.type === 'paragraph' && answerText.split(/\s+/).length < 18 && scorePct > 65) {
      scorePct = 65;
      missedPoints.push('Develop your explanation further (aim for 1–2 developed APM paragraphs linking cause, effect, and commercial recommendation).');
    }

    const status = scorePct >= 75 ? 'pass' : scorePct >= 40 ? 'partial' : 'fail';
    const verdict =
      status === 'pass'
        ? `Strong Answer (${scorePct}%)`
        : status === 'partial'
        ? `Partially Covered (${scorePct}%)`
        : `Needs Improvement (${scorePct}%)`;

    const feedback =
      status === 'pass'
        ? 'Great coverage of the core ACCA APM marking points.'
        : status === 'partial'
        ? 'You covered key ideas, but missed important syllabus links shown below.'
        : 'Compare your draft against the marking points and model answer below.';

    return {
      status,
      scorePct,
      verdict,
      feedback,
      matchedPoints,
      missedPoints,
      modelAnswer: question.modelAnswer,
      source: question.source,
    };
  }

  async _validateWithLlm(question, userAnswer) {
    await this.ensureCorpus();
    const hits = this.retrieve(`${question.topic} ${question.prompt}`, {
      chapterHint: question.chapter,
      topK: 3,
    });
    const sourceCtx = hits
      .map(({ doc }) => `[${doc.sourceLabel}]\n${doc.text.slice(0, 1000)}`)
      .join('\n\n');

    const systemPrompt =
      'You are an ACCA Strategic Professional APM Examiner grading a student response strictly against the provided ACCA APM source excerpts and marking rubric. ' +
      'Respond ONLY with valid JSON (no markdown fences) matching: ' +
      '{"status":"pass"|"partial"|"fail","scorePct":number(0-100),"verdict":string,"feedback":string,"matchedPoints":string[],"missedPoints":string[]}';

    const userPrompt =
      `Question (${question.type}): ${question.prompt}\n` +
      `Official Marking Points:\n- ${(question.rubricPoints || [question.modelAnswer]).join('\n- ')}\n` +
      `Model Answer: ${question.modelAnswer}\n` +
      `Source Excerpts:\n${sourceCtx}\n\n` +
      `Student Answer:\n${userAnswer}`;

    const raw = await this._callLlm('/api/ai/validate', systemPrompt, userPrompt);
    const cleaned = raw.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
    const parsed = JSON.parse(cleaned);
    return {
      status: parsed.status || (parsed.scorePct >= 75 ? 'pass' : parsed.scorePct >= 40 ? 'partial' : 'fail'),
      scorePct: Math.max(0, Math.min(100, Number(parsed.scorePct) || 0)),
      verdict: parsed.verdict || `AI Evaluated (${parsed.scorePct || 0}%)`,
      feedback: parsed.feedback || '',
      matchedPoints: Array.isArray(parsed.matchedPoints) ? parsed.matchedPoints : [],
      missedPoints: Array.isArray(parsed.missedPoints) ? parsed.missedPoints : [],
      modelAnswer: question.modelAnswer,
      source: question.source,
    };
  }

  async validateCbeExam(cbeCase, wordText, spreadsheetText = '') {
    const combined = `${wordText || ''}\n${spreadsheetText || ''}`.trim();
    if (!combined) {
      return {
        status: 'fail',
        scorePct: 0,
        estimatedMarks: 0,
        totalMarks: cbeCase.totalMarks || 50,
        verdict: 'No Response Entered',
        feedback: 'Write your answer in the Word Processor or Spreadsheet before ending the exam.',
        matchedPoints: [],
        missedPoints: ['Complete the exam requirements using the exhibits on the left.'],
        professionalNote: 'Use a Report header (To/From/Date/Subject) and clear sub-headings for Professional Communication marks.',
      };
    }

    if (this.hasLiveLlmConfigured()) {
      try {
        const systemPrompt =
          'You are a Senior ACCA APM Examiner marking a CBE response strictly against the official Kaplan Exam Kit Answer & Marking Scheme. ' +
          'Respond ONLY with valid JSON (no markdown fences): ' +
          '{"status":"pass"|"partial"|"fail","scorePct":number(0-100),"estimatedMarks":number,"verdict":string,"feedback":string,"matchedPoints":string[],"missedPoints":string[],"professionalNote":string}';

        const userPrompt =
          `Case: ${cbeCase.title} (${cbeCase.totalMarks} marks)\n` +
          `Requirements:\n${cbeCase.requirementsMd.slice(0, 1800)}\n\n` +
          `Official Exam Kit Answer:\n${cbeCase.officialAnswerMd.slice(0, 5500)}\n\n` +
          `Candidate Word Processor Answer:\n${(wordText || '').slice(0, 5000)}\n\n` +
          `Candidate Spreadsheet Workings:\n${(spreadsheetText || '').slice(0, 1500)}`;

        const raw = await this._callLlm('/api/ai/validate', systemPrompt, userPrompt);
        const cleaned = raw.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
        const parsed = JSON.parse(cleaned);
        return {
          status: parsed.status || (parsed.scorePct >= 50 ? 'pass' : parsed.scorePct >= 30 ? 'partial' : 'fail'),
          scorePct: Math.max(0, Math.min(100, Number(parsed.scorePct) || 0)),
          estimatedMarks: Number(parsed.estimatedMarks) || Math.round(((Number(parsed.scorePct) || 0) / 100) * (cbeCase.totalMarks || 50)),
          totalMarks: cbeCase.totalMarks || 50,
          verdict: parsed.verdict || `Examiner Estimate: ${parsed.scorePct || 0}%`,
          feedback: parsed.feedback || '',
          matchedPoints: Array.isArray(parsed.matchedPoints) ? parsed.matchedPoints : [],
          missedPoints: Array.isArray(parsed.missedPoints) ? parsed.missedPoints : [],
          professionalNote: parsed.professionalNote || '',
        };
      } catch (err) {
        // Fall through to grounded rubric evaluation
      }
    }

    // Grounded offline CBE rubric grader
    const ansToks = new Set(tokenize(combined));
    const officialHeadings = [];
    for (const line of cbeCase.officialAnswerMd.split('\n')) {
      const m = line.match(/^#{1,6}\s+\*\*(.+?)\*\*/);
      if (m) {
        const h = m[1].replace(/<[^>]+>/g, '').trim();
        if (!/^(Report|Key answer tips|Tutorial note|ACCA marking scheme)/i.test(h) && h.length > 4 && h.length < 80) {
          officialHeadings.push(h);
        }
      }
    }
    const targetTopics = officialHeadings.slice(0, 8);
    const matchedPoints = [];
    const missedPoints = [];
    for (const topic of targetTopics) {
      const tToks = tokenize(topic);
      const hit = tToks.length > 0 && tToks.some((t) => ansToks.has(t));
      if (hit) matchedPoints.push(`Addressed section: ${topic}`);
      else missedPoints.push(`Check coverage of: ${topic}`);
    }

    const officialKeyTerms = [...new Set(tokenize(cbeCase.officialAnswerMd))].slice(0, 65);
    let termHits = 0;
    for (const t of officialKeyTerms) {
      if (ansToks.has(t)) termHits++;
    }
    const conceptRatio = officialKeyTerms.length ? termHits / Math.min(30, officialKeyTerms.length) : 0;
    const wordCount = combined.split(/\s+/).length;
    const lengthFactor = Math.min(1, wordCount / (cbeCase.totalMarks >= 50 ? 280 : 140));
    const hasReportFormat = /\b(to:|from:|subject:|report)\b/i.test(wordText || '');
    const commBonus = hasReportFormat ? 8 : 0;

    const scorePct = Math.min(96, Math.round(conceptRatio * 55 + lengthFactor * 37 + commBonus));
    const estimatedMarks = Math.round((scorePct / 100) * (cbeCase.totalMarks || 50));
    const status = scorePct >= 50 ? 'pass' : scorePct >= 30 ? 'partial' : 'fail';

    return {
      status,
      scorePct,
      estimatedMarks,
      totalMarks: cbeCase.totalMarks || 50,
      verdict: `Estimated ${estimatedMarks} / ${cbeCase.totalMarks || 50} marks (${scorePct}%)`,
      feedback: `Evaluated ${wordCount} words${spreadsheetText ? ' + spreadsheet workings' : ''} against ${cbeCase.title} official marking areas.`,
      matchedPoints,
      missedPoints: missedPoints.slice(0, 5),
      professionalNote: hasReportFormat
        ? 'Good use of formal report formatting (To/From/Subject) for Communication marks.'
        : 'Tip: Include a Report header (To / From / Date / Subject) and sub-headings to earn full Professional Communication marks.',
    };
  }
}
