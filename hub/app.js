import { PdfChapterReader } from './pdf-reader.js';
import { ApmAiEngine } from './ai.js';

const STORAGE = {
  readProgress: 'apm_read_progress_v1',
  fcMastered: 'apm_fc_mastered_v1',
  lastRead: 'apm_last_read_v1',
};

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function shuffleArray(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function formatSimpleMarkdown(text) {
  const safe = escapeHtml(text);
  return safe
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/`([^`]+)`/g, '<code>$1</code>');
}

function loadJsonStorage(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

class ApmStudyHubApp {
  constructor() {
    this.ai = new ApmAiEngine();
    this.chapters = [];
    this.formulasData = { formulas: [], quickVarianceSheet: [], costSheet: [] };
    this.flashcards = [];
    this.discussions = [];
    this.questions = [];

    this.activeView = 'read';
    this.activeThinkTab = 'flashcards';

    // Read state
    this.readProgress = loadJsonStorage(STORAGE.readProgress, {});
    this.lastRead = loadJsonStorage(STORAGE.lastRead, null);
    this.currentChapterObj = null;
    this.currentDocKind = 'study'; // 'study' | 'babi'

    // Write state
    this.quizSession = [];
    this.quizAnswers = new Map();
    this.quizResults = new Map();

    // Flashcard state
    this.fcMastered = new Set(loadJsonStorage(STORAGE.fcMastered, []));
    this.fcDeck = [];
    this.fcIndex = 0;

    // AI chat state
    this.chatHistory = [];
    this.deferredInstallPrompt = null;

    this.reader = new PdfChapterReader(
      {
        prevBtn: document.getElementById('pdfPrevPage'),
        nextBtn: document.getElementById('pdfNextPage'),
        pageInput: document.getElementById('pdfPageInput'),
        pageTotal: document.getElementById('pdfPageTotal'),
        zoomInBtn: document.getElementById('pdfZoomIn'),
        zoomOutBtn: document.getElementById('pdfZoomOut'),
        zoomFitBtn: document.getElementById('pdfZoomFit'),
        loadingBox: document.getElementById('pdfLoading'),
        errorBox: document.getElementById('pdfError'),
        pagesContainer: document.getElementById('pdfPagesContainer'),
      },
      {
        onPageChange: (page, total) => {
          const modeLabel = this.currentDocKind === 'babi' ? 'Babi Notes' : 'Study Text';
          document.getElementById('pdfDocMeta').textContent = `${modeLabel} · Page ${page} of ${total}`;
        },
        onProgressSave: (page, total) => {
          if (!this.currentChapterObj) return;
          const ch = this.currentChapterObj.chapter;
          if (this.currentDocKind === 'study') {
            this.readProgress[ch] = { page, total, updatedAt: Date.now() };
            localStorage.setItem(STORAGE.readProgress, JSON.stringify(this.readProgress));
          }
          this.lastRead = { chapter: ch, page, total, kind: this.currentDocKind };
          localStorage.setItem(STORAGE.lastRead, JSON.stringify(this.lastRead));
        },
      }
    );
  }

  async init() {
    this._registerPwa();
    this._bindChrome();
    this._bindReadEvents();
    this._bindWriteEvents();
    this._bindThinkEvents();
    this._bindAiEvents();
    this._bindSettingsEvents();

    await this.ai.checkServerStatus();
    this._updateAiBadge();

    await this._loadData();
    this._populateChapterFilters();
    this._renderChapters();
    this._startNewQuizSession();
    this._initFlashcardDeck();
    this._renderFormulas();
    this._renderDiscussions();
    this._renderExplanations();
    this._renderStarterChips();
    this._addWelcomeMessage();
  }

  _registerPwa() {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      this.deferredInstallPrompt = e;
      document.getElementById('installBtn').classList.remove('hidden');
    });
    document.getElementById('installBtn').addEventListener('click', async () => {
      if (!this.deferredInstallPrompt) return;
      this.deferredInstallPrompt.prompt();
      await this.deferredInstallPrompt.userChoice;
      this.deferredInstallPrompt = null;
      document.getElementById('installBtn').classList.add('hidden');
    });
  }

  async _loadData() {
    const [chapters, formulasData, flashcards, discussions, questions] = await Promise.all([
      fetch('./hub/data/chapters.json').then((r) => r.json()),
      fetch('./hub/data/formulas.json').then((r) => r.json()),
      fetch('./hub/data/flashcards.json').then((r) => r.json()),
      fetch('./hub/data/discussions.json').then((r) => r.json()),
      fetch('./hub/data/questions.json').then((r) => r.json()),
    ]);
    this.chapters = chapters;
    this.formulasData = formulasData;
    this.flashcards = flashcards;
    this.discussions = discussions;
    this.questions = questions;
  }

  _bindChrome() {
    document.querySelectorAll('.dock-item').forEach((btn) => {
      btn.addEventListener('click', () => {
        const view = btn.dataset.view;
        this.switchView(view);
      });
    });
  }

  switchView(view) {
    const prevView = this.activeView;
    this.activeView = view;

    document.querySelectorAll('.dock-item').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.view === view);
    });
    document.querySelectorAll('.view').forEach((sec) => {
      sec.classList.toggle('active', sec.id === `view-${view}`);
    });

    // Whenever opening Write fresh (no active unsubmitted draft or all already validated), deal 10 fresh random questions
    if (view === 'write' && prevView !== 'write') {
      const hasDraft = this.quizAnswers.size > 0 && this.quizResults.size < this.quizAnswers.size;
      if (!hasDraft) {
        this._startNewQuizSession();
      }
    }

    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  _populateChapterFilters() {
    const writeSel = document.getElementById('writeChapterFilter');
    const fcSel = document.getElementById('fcChapterFilter');
    const discSel = document.getElementById('discChapterFilter');
    const formSel = document.getElementById('formulaChapterFilter');
    const expSel = document.getElementById('explainChapterFilter');

    for (const ch of this.chapters) {
      const label = `Ch ${ch.chapter}: ${ch.title}`;
      for (const sel of [writeSel, fcSel, discSel]) {
        const opt = document.createElement('option');
        opt.value = String(ch.chapter);
        opt.textContent = label;
        sel.appendChild(opt);
      }
    }

    const formulaChapters = [...new Set(this.formulasData.formulas.map((f) => f.chapter))].sort((a, b) => a - b);
    for (const chNum of formulaChapters) {
      const chObj = this.chapters.find((c) => c.chapter === chNum);
      const label = `Ch ${chNum}: ${chObj ? chObj.title : ''}`;
      for (const sel of [formSel, expSel]) {
        const opt = document.createElement('option');
        opt.value = String(chNum);
        opt.textContent = label;
        sel.appendChild(opt);
      }
    }
  }

  // ==================== READ MODULE ====================
  _bindReadEvents() {
    document.getElementById('chapterSearch').addEventListener('input', () => this._renderChapters());

    document.getElementById('pdfBackBtn').addEventListener('click', () => {
      this.reader.destroy();
      this.currentChapterObj = null;
      document.getElementById('read-pdf-view').classList.add('hidden');
      document.getElementById('read-chapters-view').classList.remove('hidden');
      this._renderChapters();
      this._renderStarterChips();
    });

    document.getElementById('pdfAskAiBtn').addEventListener('click', () => {
      const ch = this.currentChapterObj;
      this._openAiDrawer();
      if (ch) {
        document.getElementById('aiInput').value = `Key exam points and definitions in Chapter ${ch.chapter}: ${ch.title}`;
        document.getElementById('aiInput').focus();
      }
    });

    document.querySelectorAll('#pdfDocSourceToggle button').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!this.currentChapterObj) return;
        const kind = btn.dataset.docKind;
        if (kind === this.currentDocKind) return;
        this.currentDocKind = kind;
        this._openChapterPdf(this.currentChapterObj, 1, kind);
      });
    });
  }

  _renderChapters() {
    const query = document.getElementById('chapterSearch').value.trim().toLowerCase();
    const grid = document.getElementById('chaptersGrid');
    const contCard = document.getElementById('continueReadingCard');

    if (this.lastRead && !query) {
      const ch = this.chapters.find((c) => c.chapter === this.lastRead.chapter);
      if (ch) {
        contCard.classList.remove('hidden');
        contCard.innerHTML = `
          <div>
            <div class="eyebrow">Continue Reading</div>
            <strong>Chapter ${ch.chapter}: ${escapeHtml(ch.title)}</strong>
            <div class="chapter-objectives" style="padding:0;margin-top:2px;">Resume at page ${this.lastRead.page} of ${this.lastRead.total}</div>
          </div>
          <span class="pill-btn pill-btn-accent">Resume →</span>
        `;
        contCard.onclick = () => this._openChapterPdf(ch, this.lastRead.page, this.lastRead.kind || 'study');
      }
    } else {
      contCard.classList.add('hidden');
    }

    const filtered = this.chapters.filter((ch) => {
      if (!query) return true;
      const hay = `chapter ${ch.chapter} ${ch.title} ${ch.syllabusArea} ${ch.objectives.join(' ')}`.toLowerCase();
      return hay.includes(query);
    });

    grid.innerHTML = filtered
      .map((ch) => {
        const prog = this.readProgress[ch.chapter];
        const pct = prog ? Math.min(100, Math.round((prog.page / ch.pageCount) * 100)) : 0;
        const objs = ch.objectives.slice(0, 2).map((o) => `<li>${escapeHtml(o)}</li>`).join('');
        const babiBtn = ch.babiPdfUrl
          ? `<button class="babi-chip" type="button" data-babi-ch="${ch.chapter}">Babi Notes</button>`
          : '';
        return `
          <article class="chapter-block" data-open-ch="${ch.chapter}" tabindex="0" role="button" aria-label="Open Chapter ${ch.chapter}: ${escapeHtml(ch.title)}">
            <div>
              <div class="chapter-block-top">
                <span class="chapter-num-badge">CH ${String(ch.chapter).padStart(2, '0')}</span>
                <span class="syllabus-tag">${escapeHtml(ch.syllabusArea)}</span>
              </div>
              <h2 class="chapter-title" style="margin-top:10px;">${escapeHtml(ch.title)}</h2>
              <ul class="chapter-objectives" style="margin-top:8px;">${objs}</ul>
            </div>
            <div>
              ${
                prog
                  ? `<div class="progress-mini" style="margin-bottom:8px;"><div class="progress-mini-fill" style="width:${pct}%"></div></div>`
                  : ''
              }
              <div class="chapter-block-foot">
                <span>${ch.pageCount} pages · Book pp. ${ch.bookPageStart}–${ch.bookPageEnd}</span>
                <div style="display:flex;align-items:center;gap:6px;">
                  ${babiBtn}
                  <strong style="color:var(--accent-deep);">${prog ? `p.${prog.page}/${ch.pageCount}` : 'Open →'}</strong>
                </div>
              </div>
            </div>
          </article>
        `;
      })
      .join('');

    grid.querySelectorAll('[data-open-ch]').forEach((card) => {
      const chNum = Number(card.dataset.openCh);
      const chObj = this.chapters.find((c) => c.chapter === chNum);
      card.addEventListener('click', (e) => {
        if (e.target.closest('[data-babi-ch]')) return;
        const savedPage = this.readProgress[chNum]?.page || 1;
        this._openChapterPdf(chObj, savedPage, 'study');
      });
      card.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          const savedPage = this.readProgress[chNum]?.page || 1;
          this._openChapterPdf(chObj, savedPage, 'study');
        }
      });
    });

    grid.querySelectorAll('[data-babi-ch]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const chNum = Number(btn.dataset.babiCh);
        const chObj = this.chapters.find((c) => c.chapter === chNum);
        if (chObj?.babiPdfUrl) this._openChapterPdf(chObj, 1, 'babi');
      });
    });
  }

  _openChapterPdf(chapterObj, page = 1, kind = 'study') {
    this.currentChapterObj = chapterObj;
    this.currentDocKind = kind === 'babi' && chapterObj.babiPdfUrl ? 'babi' : 'study';

    const targetUrl = this.currentDocKind === 'babi' ? chapterObj.babiPdfUrl : chapterObj.pdfUrl;
    document.getElementById('read-chapters-view').classList.add('hidden');
    document.getElementById('read-pdf-view').classList.remove('hidden');

    document.getElementById('pdfDocTitle').textContent = `Ch ${chapterObj.chapter}: ${chapterObj.title}`;
    document.getElementById('pdfExternalLink').href = encodeURI(targetUrl);

    const toggleWrap = document.getElementById('pdfDocSourceToggle');
    if (chapterObj.babiPdfUrl) {
      toggleWrap.classList.remove('hidden');
      toggleWrap.querySelectorAll('button').forEach((b) => {
        b.classList.toggle('active', b.dataset.docKind === this.currentDocKind);
      });
    } else {
      toggleWrap.classList.add('hidden');
    }

    this._renderStarterChips();
    this.reader.load(targetUrl, page);
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  // ==================== WRITE MODULE ====================
  _bindWriteEvents() {
    document.getElementById('newQuizBtn').addEventListener('click', () => this._startNewQuizSession());
    document.getElementById('writeChapterFilter').addEventListener('change', () => this._startNewQuizSession());
    document.getElementById('validateAllBtn').addEventListener('click', () => this._validateAllQuestions());
  }

  _startNewQuizSession() {
    const filterVal = document.getElementById('writeChapterFilter').value;
    let pool = this.questions;
    if (filterVal !== 'all') {
      const ch = Number(filterVal);
      pool = this.questions.filter((q) => q.chapter === ch);
      if (pool.length < 10) {
        // Fill remaining slots with closely related questions if a single chapter has fewer than 10 items
        const extras = shuffleArray(this.questions.filter((q) => q.chapter !== ch));
        pool = [...pool, ...extras.slice(0, 10 - pool.length)];
      }
    }

    // Balanced random 10 across formats whenever full pool is used
    let picked = [];
    if (filterVal === 'all') {
      const byType = {
        mcq: shuffleArray(pool.filter((q) => q.type === 'mcq')),
        multi: shuffleArray(pool.filter((q) => q.type === 'multi')),
        blank: shuffleArray(pool.filter((q) => q.type === 'blank')),
        define: shuffleArray(pool.filter((q) => q.type === 'define')),
        paragraph: shuffleArray(pool.filter((q) => q.type === 'paragraph')),
      };
      for (const type of ['mcq', 'multi', 'blank', 'define', 'paragraph']) {
        picked.push(...byType[type].slice(0, 2));
      }
      if (picked.length < 10) {
        const usedIds = new Set(picked.map((q) => q.id));
        const rem = shuffleArray(pool.filter((q) => !usedIds.has(q.id)));
        picked.push(...rem.slice(0, 10 - picked.length));
      }
      picked = shuffleArray(picked);
    } else {
      picked = shuffleArray(pool).slice(0, 10);
    }

    this.quizSession = picked;
    this.quizAnswers = new Map();
    this.quizResults = new Map();
    this._renderQuiz();
    this._updateWriteSummary();
  }

  _typeLabel(type) {
    return (
      {
        mcq: 'Multiple Choice',
        multi: 'Multiple Select',
        blank: 'Fill in the Blank',
        define: 'Define',
        paragraph: '1–2 Paragraph Case',
      }[type] || type
    );
  }

  _renderQuiz() {
    const container = document.getElementById('quizContainer');
    container.innerHTML = this.quizSession
      .map((q, idx) => {
        let inputHtml = '';
        if (q.type === 'mcq') {
          inputHtml = `<div class="quiz-options">${q.options
            .map(
              (opt, oIdx) => `
              <label class="quiz-option">
                <input type="radio" name="q_${q.id}" value="${oIdx}" data-qid="${q.id}" data-qtype="mcq" />
                <span><strong>${String.fromCharCode(65 + oIdx)}.</strong> ${escapeHtml(opt)}</span>
              </label>`
            )
            .join('')}</div>`;
        } else if (q.type === 'multi') {
          inputHtml = `<div class="quiz-options">${q.options
            .map(
              (opt, oIdx) => `
              <label class="quiz-option">
                <input type="checkbox" name="q_${q.id}" value="${oIdx}" data-qid="${q.id}" data-qtype="multi" />
                <span>${escapeHtml(opt)}</span>
              </label>`
            )
            .join('')}</div>`;
        } else if (q.type === 'blank') {
          inputHtml = `<input type="text" class="quiz-text-input" placeholder="Type exact term or value..." data-qid="${q.id}" data-qtype="blank" />`;
        } else {
          const rows = q.type === 'paragraph' ? 6 : 4;
          const ph =
            q.type === 'paragraph'
              ? 'Write 1–2 concise ACCA APM paragraphs addressing the scenario, risks, and recommendation...'
              : 'Write your definition clearly covering the key APM elements...';
          inputHtml = `<textarea rows="${rows}" class="quiz-textarea" placeholder="${ph}" data-qid="${q.id}" data-qtype="${q.type}"></textarea>`;
        }

        return `
          <article class="quiz-card" id="card-${q.id}">
            <div class="quiz-card-head">
              <div class="quiz-tags">
                <span class="badge-pill">Q${idx + 1} · ${this._typeLabel(q.type)}</span>
                <span class="badge-pill badge-slate">Ch ${q.chapter} · ${escapeHtml(q.topic)}</span>
              </div>
              <span class="word-count" id="wc-${q.id}"></span>
            </div>
            <p class="quiz-prompt">${escapeHtml(q.prompt)}</p>
            ${inputHtml}
            <div class="quiz-actions">
              <span class="source-cite">Source: ${escapeHtml(q.source)}</span>
              <button class="pill-btn pill-btn-accent" type="button" data-validate-btn="${q.id}">Validate with AI</button>
            </div>
            <div id="val-${q.id}"></div>
          </article>
        `;
      })
      .join('');

    // Bind input tracking
    container.querySelectorAll('[data-qid]').forEach((el) => {
      const qid = el.dataset.qid;
      const qtype = el.dataset.qtype;
      const evt = el.tagName === 'INPUT' && (el.type === 'radio' || el.type === 'checkbox') ? 'change' : 'input';

      el.addEventListener(evt, () => {
        if (qtype === 'mcq') {
          this.quizAnswers.set(qid, Number(el.value));
        } else if (qtype === 'multi') {
          const checked = [...container.querySelectorAll(`input[name="q_${qid}"]:checked`)].map((c) => Number(c.value));
          if (checked.length) this.quizAnswers.set(qid, checked);
          else this.quizAnswers.delete(qid);
        } else {
          const val = el.value;
          if (val.trim()) this.quizAnswers.set(qid, val);
          else this.quizAnswers.delete(qid);

          const wcEl = document.getElementById(`wc-${qid}`);
          if (wcEl && (qtype === 'define' || qtype === 'paragraph')) {
            const words = val.trim() ? val.trim().split(/\s+/).length : 0;
            wcEl.textContent = `${words} words`;
          }
        }
        this._updateWriteSummary();
      });
    });

    container.querySelectorAll('[data-validate-btn]').forEach((btn) => {
      btn.addEventListener('click', () => this._validateSingleQuestion(btn.dataset.validateBtn, btn));
    });
  }

  async _validateSingleQuestion(qid, btnEl = null) {
    const q = this.quizSession.find((item) => item.id === qid);
    if (!q) return;
    if (btnEl) {
      btnEl.disabled = true;
      btnEl.textContent = 'Validating...';
    }
    const ans = this.quizAnswers.get(qid);
    const res = await this.ai.validateAnswer(q, ans);
    this.quizResults.set(qid, res);
    this._renderValidationResult(qid, res);
    this._updateWriteSummary();
    if (btnEl) {
      btnEl.disabled = false;
      btnEl.textContent = 'Re-validate';
    }
  }

  async _validateAllQuestions() {
    const btn = document.getElementById('validateAllBtn');
    btn.disabled = true;
    btn.textContent = 'Validating...';
    for (const q of this.quizSession) {
      if (this.quizAnswers.has(q.id) || !this.quizResults.has(q.id)) {
        const res = await this.ai.validateAnswer(q, this.quizAnswers.get(q.id));
        this.quizResults.set(q.id, res);
        this._renderValidationResult(q.id, res);
      }
    }
    this._updateWriteSummary();
    btn.disabled = false;
    btn.textContent = 'Validate All Answers';
  }

  _renderValidationResult(qid, res) {
    const box = document.getElementById(`val-${qid}`);
    if (!box) return;
    const matchedHtml = res.matchedPoints?.length
      ? `<ul class="rubric-list">${res.matchedPoints.map((p) => `<li>✓ ${escapeHtml(p)}</li>`).join('')}</ul>`
      : '';
    const missedHtml = res.missedPoints?.length
      ? `<ul class="rubric-list">${res.missedPoints.map((p) => `<li>○ ${escapeHtml(p)}</li>`).join('')}</ul>`
      : '';

    box.innerHTML = `
      <div class="validation-box ${res.status}">
        <div class="validation-head">
          <span>${escapeHtml(res.verdict)}</span>
          <span>${res.scorePct}%</span>
        </div>
        <div>${escapeHtml(res.feedback)}</div>
        ${matchedHtml}
        ${missedHtml}
        <div class="model-answer-box">
          <strong>Model Answer:</strong> ${escapeHtml(res.modelAnswer).replace(/\n/g, '<br/>')}
        </div>
      </div>
    `;
  }

  _updateWriteSummary() {
    document.getElementById('writeAnsweredCount').textContent = `${this.quizAnswers.size} / ${this.quizSession.length}`;
    document.getElementById('writeValidatedCount').textContent = `${this.quizResults.size} / ${this.quizSession.length}`;
    if (this.quizResults.size > 0) {
      let sum = 0;
      for (const r of this.quizResults.values()) sum += r.scorePct;
      document.getElementById('writeScorePct').textContent = `${Math.round(sum / this.quizResults.size)}%`;
    } else {
      document.getElementById('writeScorePct').textContent = '—';
    }
  }

  // ==================== THINK MODULE ====================
  _bindThinkEvents() {
    document.querySelectorAll('[data-think-tab]').forEach((tab) => {
      tab.addEventListener('click', () => this.switchThinkTab(tab.dataset.thinkTab));
    });

    // Flashcards
    const card = document.getElementById('flashcardCard');
    card.addEventListener('click', () => card.classList.toggle('flipped'));
    card.addEventListener('keydown', (e) => {
      if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault();
        card.classList.toggle('flipped');
      } else if (e.key === 'ArrowRight') {
        this._moveFlashcard(1);
      } else if (e.key === 'ArrowLeft') {
        this._moveFlashcard(-1);
      }
    });

    document.getElementById('fcPrevBtn').addEventListener('click', () => this._moveFlashcard(-1));
    document.getElementById('fcNextBtn').addEventListener('click', () => this._moveFlashcard(1));
    document.getElementById('fcShuffleBtn').addEventListener('click', () => {
      this.fcDeck = shuffleArray(this.fcDeck);
      this.fcIndex = 0;
      this._renderFlashcard();
    });
    document.getElementById('fcChapterFilter').addEventListener('change', () => this._initFlashcardDeck());
    document.getElementById('fcUnmasteredOnly').addEventListener('change', () => this._initFlashcardDeck());

    document.getElementById('fcKnowBtn').addEventListener('click', () => {
      const cur = this.fcDeck[this.fcIndex];
      if (!cur) return;
      this.fcMastered.add(cur.id);
      localStorage.setItem(STORAGE.fcMastered, JSON.stringify([...this.fcMastered]));
      this._updateFcMasteryCount();
      this._moveFlashcard(1);
    });

    document.getElementById('fcReviewBtn').addEventListener('click', () => {
      const cur = this.fcDeck[this.fcIndex];
      if (!cur) return;
      this.fcMastered.delete(cur.id);
      localStorage.setItem(STORAGE.fcMastered, JSON.stringify([...this.fcMastered]));
      this._updateFcMasteryCount();
      this._moveFlashcard(1);
    });

    // Formulas
    document.getElementById('formulaSearch').addEventListener('input', () => this._renderFormulas());
    document.getElementById('formulaChapterFilter').addEventListener('change', () => this._renderFormulas());
    document.getElementById('toggleVarianceSheetBtn').addEventListener('click', () => {
      const el = document.getElementById('quickVarianceCard');
      el.classList.toggle('hidden');
      if (!el.classList.contains('hidden')) this._renderQuickVarianceSheet();
    });

    // Discussions
    document.getElementById('discChapterFilter').addEventListener('change', () => this._renderDiscussions());
    document.getElementById('randomDiscBtn').addEventListener('click', () => this._pickRandomDiscussion());

    // Explanations
    document.getElementById('explainSearch').addEventListener('input', () => this._renderExplanations());
    document.getElementById('explainChapterFilter').addEventListener('change', () => this._renderExplanations());
  }

  switchThinkTab(tabName) {
    this.activeThinkTab = tabName;
    document.querySelectorAll('[data-think-tab]').forEach((b) => {
      const active = b.dataset.thinkTab === tabName;
      b.classList.toggle('active', active);
      b.setAttribute('aria-selected', String(active));
    });
    document.querySelectorAll('.think-panel').forEach((p) => {
      p.classList.toggle('active', p.id === `think-${tabName}`);
    });
  }

  _initFlashcardDeck() {
    const chVal = document.getElementById('fcChapterFilter').value;
    const unmasteredOnly = document.getElementById('fcUnmasteredOnly').checked;
    this.fcDeck = this.flashcards.filter((fc) => {
      if (chVal !== 'all' && fc.chapter !== Number(chVal)) return false;
      if (unmasteredOnly && this.fcMastered.has(fc.id)) return false;
      return true;
    });
    this.fcIndex = 0;
    this._updateFcMasteryCount();
    this._renderFlashcard();
  }

  _updateFcMasteryCount() {
    document.getElementById('fcMasteryCounter').textContent = `${this.fcMastered.size} / ${this.flashcards.length} Mastered`;
  }

  _moveFlashcard(delta) {
    if (!this.fcDeck.length) return;
    this.fcIndex = (this.fcIndex + delta + this.fcDeck.length) % this.fcDeck.length;
    document.getElementById('flashcardCard').classList.remove('flipped');
    this._renderFlashcard();
  }

  _renderFlashcard() {
    const card = document.getElementById('flashcardCard');
    card.classList.remove('flipped');
    if (!this.fcDeck.length) {
      document.getElementById('fcChapterBadge').textContent = 'Complete';
      document.getElementById('fcIndexLabel').textContent = '0 / 0';
      document.getElementById('fcTerm').textContent = 'All cards in this filter are mastered!';
      document.getElementById('fcHint').textContent = 'Uncheck "Review Only" or pick another chapter.';
      document.getElementById('fcDefinition').textContent = '';
      document.getElementById('fcSource').textContent = '';
      return;
    }
    const fc = this.fcDeck[this.fcIndex];
    const isKnown = this.fcMastered.has(fc.id);
    document.getElementById('fcChapterBadge').textContent = `Ch ${fc.chapter}${isKnown ? ' · ✓ Mastered' : ''}`;
    document.getElementById('fcChapterBadgeBack').textContent = `Ch ${fc.chapter} Definition`;
    document.getElementById('fcIndexLabel').textContent = `${this.fcIndex + 1} / ${this.fcDeck.length}`;
    document.getElementById('fcTerm').textContent = fc.term;
    document.getElementById('fcHint').textContent = fc.hint ? `Memory cue: ${fc.hint}` : '';
    document.getElementById('fcDefinition').textContent = fc.definition;
    document.getElementById('fcSource').textContent = fc.source;
  }

  _renderFormulas() {
    const q = document.getElementById('formulaSearch').value.trim().toLowerCase();
    const chFilter = document.getElementById('formulaChapterFilter').value;
    const list = this.formulasData.formulas.filter((f) => {
      if (chFilter !== 'all' && f.chapter !== Number(chFilter)) return false;
      if (!q) return true;
      return `${f.name} ${f.formula} ${f.chapterTitle}`.toLowerCase().includes(q);
    });

    const container = document.getElementById('formulasContainer');
    container.innerHTML = list
      .map(
        (f) => `
      <article class="formula-card">
        <div class="chapter-block-top">
          <span class="badge-pill">Ch ${f.chapter}</span>
          <span class="syllabus-tag">${escapeHtml(f.chapterLabel)}</span>
        </div>
        <h3 class="formula-name">${escapeHtml(f.name)}</h3>
        <div class="formula-expr">${escapeHtml(f.formula)}</div>
        <div class="formula-foot">
          <span class="source-cite" style="margin:0;">Master Formula Sheet</span>
          <button class="pill-btn pill-btn-accent" type="button" data-explain-id="${f.id}">Explain →</button>
        </div>
      </article>`
      )
      .join('');

    container.querySelectorAll('[data-explain-id]').forEach((btn) => {
      btn.addEventListener('click', () => this.jumpToExplanation(btn.dataset.explainId));
    });
  }

  _renderQuickVarianceSheet() {
    const box = document.getElementById('quickVarianceCard');
    const rowsHtml = this.formulasData.quickVarianceSheet
      .map(
        (v) => `
      <div class="qv-row">
        <span><strong>${v.num}. ${escapeHtml(v.name)}</strong> <small style="color:var(--ink-subtle)">(${escapeHtml(v.group)})</small></span>
        <code>${escapeHtml(v.shorthand)}</code>
      </div>`
      )
      .join('');
    const costHtml = this.formulasData.costSheet.map((line) => `<div>${escapeHtml(line)}</div>`).join('');
    box.innerHTML = `
      <div class="chapter-block-top">
        <strong>Master Formula Sheet — Tab 2: Variance &amp; Cost Sheet Shorthand</strong>
        <span class="badge-pill badge-slate">ASQ / BSP / BMQ / BR</span>
      </div>
      <div class="qv-grid">${rowsHtml}</div>
      <div class="explain-box" style="margin-top:12px;">
        <h4>Cost Sheet Flow</h4>
        <div style="font-family:var(--font-mono);font-size:0.8rem;">${costHtml}</div>
      </div>
    `;
  }

  jumpToExplanation(formulaId) {
    document.getElementById('explainSearch').value = '';
    document.getElementById('explainChapterFilter').value = 'all';
    this._renderExplanations(formulaId);
    this.switchThinkTab('explanations');
    requestAnimationFrame(() => {
      const target = document.getElementById(`exp-${formulaId}`);
      if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    });
  }

  _renderDiscussions(highlightId = null) {
    const chVal = document.getElementById('discChapterFilter').value;
    const list = this.discussions.filter((d) => chVal === 'all' || d.chapter === Number(chVal));
    const container = document.getElementById('discussionsContainer');

    container.innerHTML = list
      .map((d) => {
        const steps = d.maThinking.map((s) => `<li>${escapeHtml(s)}</li>`).join('');
        const isOpen = highlightId === d.id;
        return `
        <article class="discussion-card ${isOpen ? 'highlighted' : ''}" id="disc-${d.id}">
          <div class="quiz-tags">
            <span class="badge-pill">Ch ${d.chapter}</span>
            <span class="badge-pill badge-slate">${escapeHtml(d.topic)}</span>
          </div>
          <h3 class="chapter-title" style="margin-top:10px;">${escapeHtml(d.title)}</h3>
          <div class="case-scenario">${escapeHtml(d.scenario)}</div>
          <div class="case-prompt">${escapeHtml(d.promptQuestion)}</div>
          <textarea rows="2" class="quiz-textarea" placeholder="Jot down your management accountant angle before revealing..."></textarea>
          <div class="quiz-actions">
            <span class="source-cite">${escapeHtml(d.source)}</span>
            <button class="pill-btn pill-btn-emerald" type="button" data-toggle-disc="${d.id}">
              ${isOpen ? 'Hide Thinking' : 'Reveal Management Accountant Thinking'}
            </button>
          </div>
          <div class="ma-thinking ${isOpen ? '' : 'hidden'}" id="ma-${d.id}">
            <strong>How a Management Accountant Thinks Through This:</strong>
            <ol>${steps}</ol>
            <div style="margin-top:8px;"><strong>Exam Takeaway:</strong> ${escapeHtml(d.keyTakeaway)}</div>
          </div>
        </article>`;
      })
      .join('');

    container.querySelectorAll('[data-toggle-disc]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.toggleDisc;
        const box = document.getElementById(`ma-${id}`);
        const hidden = box.classList.toggle('hidden');
        btn.textContent = hidden ? 'Reveal Management Accountant Thinking' : 'Hide Thinking';
      });
    });
  }

  _pickRandomDiscussion() {
    document.getElementById('discChapterFilter').value = 'all';
    const picked = this.discussions[Math.floor(Math.random() * this.discussions.length)];
    this._renderDiscussions(picked.id);
    requestAnimationFrame(() => {
      const el = document.getElementById(`disc-${picked.id}`);
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
  }

  _renderExplanations(highlightId = null) {
    const q = document.getElementById('explainSearch').value.trim().toLowerCase();
    const chFilter = document.getElementById('explainChapterFilter').value;
    const list = this.formulasData.formulas.filter((f) => {
      if (chFilter !== 'all' && f.chapter !== Number(chFilter)) return false;
      if (!q) return true;
      return `${f.name} ${f.formula} ${f.measures} ${f.analyze}`.toLowerCase().includes(q);
    });

    const container = document.getElementById('explanationsContainer');
    container.innerHTML = list
      .map(
        (f) => `
      <article class="explain-card ${highlightId === f.id ? 'highlighted' : ''}" id="exp-${f.id}">
        <div class="chapter-block-top">
          <span class="badge-pill">Ch ${f.chapter}</span>
          <span class="source-cite" style="margin:0;">${escapeHtml(f.source)}</span>
        </div>
        <h3 class="chapter-title" style="margin-top:8px;">${escapeHtml(f.name)}</h3>
        <div class="formula-expr" style="margin-top:8px;">${escapeHtml(f.formula)}</div>
        <div class="explain-grid">
          <div class="explain-box">
            <h4>What It Measures</h4>
            <div>${escapeHtml(f.measures)}</div>
          </div>
          <div class="explain-box">
            <h4>How to Memorize It</h4>
            <div>${escapeHtml(f.memorize)}</div>
          </div>
          <div class="explain-box">
            <h4>How to Analyse &amp; Benchmark</h4>
            <div>${escapeHtml(f.analyze)}</div>
          </div>
          <div class="explain-box">
            <h4>What Changes It</h4>
            <div>${escapeHtml(f.whatChangesIt)}</div>
          </div>
          <div class="explain-box pos">
            <h4>If Positive / Rises (↑)</h4>
            <div>${escapeHtml(f.positiveEffect)}</div>
          </div>
          <div class="explain-box neg">
            <h4>If Negative / Falls (↓)</h4>
            <div>${escapeHtml(f.negativeEffect)}</div>
          </div>
        </div>
        <div class="explain-box pitfall" style="margin-top:10px;">
          <h4>Exam Pitfall &amp; Trap</h4>
          <div>${escapeHtml(f.examPitfall)}</div>
        </div>
      </article>`
      )
      .join('');
  }

  // ==================== AI CHAT MODULE ====================
  _bindAiEvents() {
    document.getElementById('aiFabBtn').addEventListener('click', () => this._openAiDrawer());
    document.getElementById('aiCloseBtn').addEventListener('click', () => this._closeAiDrawer());
    document.getElementById('aiBackdrop').addEventListener('click', () => this._closeAiDrawer());
    document.getElementById('aiClearBtn').addEventListener('click', () => {
      document.getElementById('aiMessages').innerHTML = '';
      this._addWelcomeMessage();
    });
    document.getElementById('aiOpenSettingsBtn').addEventListener('click', () => this._openSettings());

    const form = document.getElementById('aiForm');
    const input = document.getElementById('aiInput');

    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        form.requestSubmit();
      }
    });

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const q = input.value.trim();
      if (!q) return;
      input.value = '';
      await this._sendAiMessage(q);
    });
  }

  _openAiDrawer() {
    document.getElementById('aiBackdrop').classList.remove('hidden');
    document.getElementById('aiDrawer').classList.remove('hidden');
    this._renderStarterChips();
    this.ai.ensureCorpus().catch(() => {});
    setTimeout(() => document.getElementById('aiInput').focus(), 120);
  }

  _closeAiDrawer() {
    document.getElementById('aiBackdrop').classList.add('hidden');
    document.getElementById('aiDrawer').classList.add('hidden');
  }

  _renderStarterChips() {
    const chips = [
      'Compare Maximax, Maximin & Minimax Regret',
      'What are Kaplan EVA NOPAT adjustments?',
      'Mendelow matrix quadrants for ESG',
      'Fitzgerald & Moon Building Block Model',
    ];
    if (this.currentChapterObj) {
      chips.unshift(`Key concepts in Chapter ${this.currentChapterObj.chapter}`);
    }
    const wrap = document.getElementById('aiStarterChips');
    wrap.innerHTML = chips.map((c) => `<button type="button" class="starter-chip">${escapeHtml(c)}</button>`).join('');
    wrap.querySelectorAll('.starter-chip').forEach((btn) => {
      btn.addEventListener('click', () => this._sendAiMessage(btn.textContent));
    });
  }

  _addWelcomeMessage() {
    this._appendAiBubble(
      'assistant',
      'Ask anything about your ACCA APM Study Text (Chapters 1–16), Babi Notes, Master Formula Sheet, or Exam Kit Questions & Answers.\n\nQuestions outside those documents will be refused.'
    );
  }

  _appendAiBubble(role, text, citations = []) {
    const box = document.getElementById('aiMessages');
    const msg = document.createElement('div');
    msg.className = `ai-msg ${role}`;
    msg.innerHTML = formatSimpleMarkdown(text);

    if (citations.length) {
      const cites = document.createElement('div');
      cites.className = 'ai-citations';
      for (const c of citations) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'cite-chip';
        btn.textContent = c.label;
        if (c.pdfUrl && c.chapter && (c.sourceType === 'study_text' || c.sourceType === 'babi')) {
          btn.title = 'Jump to this page in Read viewer';
          btn.addEventListener('click', () => {
            const chObj = this.chapters.find((x) => x.chapter === c.chapter);
            if (chObj) {
              this._closeAiDrawer();
              this.switchView('read');
              this._openChapterPdf(chObj, c.page || 1, c.sourceType === 'babi' ? 'babi' : 'study');
            }
          });
        } else if (c.sourceType === 'formula_sheet') {
          btn.addEventListener('click', () => {
            this._closeAiDrawer();
            this.switchView('think');
            this.switchThinkTab('formulas');
          });
        }
        cites.appendChild(btn);
      }
      msg.appendChild(cites);
    }

    box.appendChild(msg);
    box.scrollTop = box.scrollHeight;
    return msg;
  }

  async _sendAiMessage(query) {
    this._appendAiBubble('user', query);
    const pending = this._appendAiBubble('assistant', 'Searching authorized APM sources...');
    const chapterHint = this.currentChapterObj ? this.currentChapterObj.chapter : null;
    try {
      const res = await this.ai.chat(query, { chapterHint });
      pending.remove();
      this._appendAiBubble('assistant', res.answer, res.citations);
    } catch (err) {
      pending.textContent = `Error: ${err.message}`;
    }
  }

  // ==================== SETTINGS MODULE ====================
  _bindSettingsEvents() {
    document.getElementById('settingsBtn').addEventListener('click', () => this._openSettings());
    document.getElementById('settingsCloseBtn').addEventListener('click', () => this._closeSettings());

    const providerSel = document.getElementById('settingProvider');
    providerSel.addEventListener('change', () => this._syncSettingsFormVisibility());

    document.getElementById('saveSettingsBtn').addEventListener('click', () => {
      this.ai.saveSettings({
        provider: providerSel.value,
        apiKey: document.getElementById('settingApiKey').value.trim(),
        model: document.getElementById('settingModel').value.trim(),
        baseUrl: document.getElementById('settingBaseUrl').value.trim(),
      });
      this._updateAiBadge();
      this._closeSettings();
    });

    document.getElementById('resetProgressBtn').addEventListener('click', () => {
      localStorage.removeItem(STORAGE.readProgress);
      localStorage.removeItem(STORAGE.fcMastered);
      localStorage.removeItem(STORAGE.lastRead);
      this.readProgress = {};
      this.fcMastered = new Set();
      this.lastRead = null;
      this._renderChapters();
      this._initFlashcardDeck();
      this._closeSettings();
    });
  }

  _openSettings() {
    const s = this.ai.settings;
    document.getElementById('settingProvider').value = s.provider || 'grounded';
    document.getElementById('settingApiKey').value = s.apiKey || '';
    document.getElementById('settingModel').value = s.model || (s.provider === 'openai' ? 'gpt-4o-mini' : 'gemini-2.5-flash');
    document.getElementById('settingBaseUrl').value = s.baseUrl || 'https://api.openai.com/v1';

    const hint = document.getElementById('serverKeyHint');
    if (this.ai.serverStatus.hasServerGeminiKey || this.ai.serverStatus.hasServerOpenAIKey) {
      hint.textContent = '(Server .env key detected — optional here)';
    } else {
      hint.textContent = '';
    }

    this._syncSettingsFormVisibility();
    document.getElementById('settingsModal').classList.remove('hidden');
  }

  _closeSettings() {
    document.getElementById('settingsModal').classList.add('hidden');
  }

  _syncSettingsFormVisibility() {
    const p = document.getElementById('settingProvider').value;
    document.getElementById('apiFieldsWrap').classList.toggle('hidden', p === 'grounded');
    document.getElementById('baseUrlWrap').classList.toggle('hidden', p !== 'openai');
    const modelInput = document.getElementById('settingModel');
    if (p === 'gemini' && (!modelInput.value || modelInput.value === 'gpt-4o-mini')) {
      modelInput.value = 'gemini-2.5-flash';
    } else if (p === 'openai' && (!modelInput.value || modelInput.value === 'gemini-2.5-flash')) {
      modelInput.value = 'gpt-4o-mini';
    }
  }

  _updateAiBadge() {
    const badge = document.getElementById('aiModeBadge');
    const dot = document.getElementById('aiStatusDot');
    if (this.ai.hasLiveLlmConfigured()) {
      badge.textContent = this.ai.settings.provider === 'gemini' ? 'Gemini AI' : 'OpenAI AI';
      dot.classList.add('live');
    } else {
      badge.textContent = 'Grounded AI';
      dot.classList.remove('live');
    }
  }
}

window.addEventListener('DOMContentLoaded', () => {
  const app = new ApmStudyHubApp();
  app.init();
});
