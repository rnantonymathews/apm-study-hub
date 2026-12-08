import { PdfChapterReader } from './pdf-reader.js';
import { ApmAiEngine } from './ai.js';
import { BlankNotebookModal } from './notebook.js';
import { GeminiLiveTutor } from './live-tutor.js';
import { FinaleSitcomPlayer } from './finale-player.js';
import { FinaleMasterFlowchart } from './finale-flowchart.js';

const STORAGE = {
  readProgress: 'apm_read_progress_v1',
  fcMastered: 'apm_fc_mastered_v1',
  lastRead: 'apm_last_read_v1',
  cbeDrafts: 'apm_cbe_drafts_v1',
  chapterNotes: 'apm_chapter_notes_v1',
  todoList: 'apm_todo_list_v1',
  theme: 'apm_theme_v1',
  roboReminders: 'apm_robo_reminders_v1',
};

const ROBO_REMINDERS = [
  { id: 'water', intervalMs: 120 * 60 * 1000, text: 'drink water and stay fresh' },
  { id: 'exam', intervalMs: 60 * 60 * 1000, text: '1 more week to exam - 9th' },
  { id: 'phone', intervalMs: 30 * 60 * 1000, text: 'dont use phone' },
];

const LONGBOOKS = [
  {
    id: 'lb-study-text',
    title: 'Kaplan APM Study Text 2026–27 (Full Book)',
    meta: '528 pages · Complete syllabus A–E',
    url: './00_Source_Materials/APM Study Text 2026-27 ISDC.pdf',
    tag: 'Full Study Text',
  },
  {
    id: 'lb-exam-q',
    title: 'Kaplan APM Exam Kit — Questions',
    meta: '177 pages · Section A, B & Specimen Questions',
    url: './00_Source_Materials/APM Exam Kit Questions.pdf',
    tag: 'Exam Kit Qs',
  },
  {
    id: 'lb-exam-a',
    title: 'Kaplan APM Exam Kit — Answers',
    meta: '307 pages · Official Answers, Tips & Marking Schemes',
    url: './00_Source_Materials/APM Exam Kit Answers.pdf',
    tag: 'Exam Kit Ans',
  },
  {
    id: 'lb-pocket-risk',
    title: 'Pocket Note: Managing Risk & Uncertainty',
    meta: '8 pages · Focused revision booklet · Chapter 3',
    url: './00_Source_Materials/Pocket note for Managing risk and uncertainty.pdf',
    tag: 'Pocket Note',
  },
  {
    id: 'lb-pocket-ch4',
    title: 'Pocket Note: Chapter 4 (ESG Factors)',
    meta: '14 pages · Detailed ESG & EMA companion notes',
    url: './PocketNote_Chapter 4.pdf',
    tag: 'Pocket Note',
  },
];

const GLANCE_DOCS = [
  {
    id: 'glance-examiners',
    kind: 'pdf',
    title: "APM Cumulative Examiner's Notes",
    meta: '5 pages · Consolidated recurring examiner warnings & mark-scheme insights',
    url: './newshyy/APM_Cumulative_Examiners_Notes.pdf',
    tag: 'Examiner Notes',
  },
  {
    id: 'glance-playbook',
    kind: 'pdf',
    title: 'APM Long-Answer Playbook (Exam Morning)',
    meta: '7 pages · How to turn a point into a full high-scoring Section A/B answer',
    url: './newshyy/APM_Long_Answer_Playbook_Exam_Morning.pdf',
    tag: 'Playbook',
  },
  {
    id: 'glance-keyterms',
    kind: 'pdf',
    title: 'Question Pattern, Key Terms & BS Audit',
    meta: '11 pages · Repeated requirements, Study Text chapter map & answer structures',
    url: './newshyy/keyterms_and_bs.pdf',
    tag: 'Key Terms & Patterns',
  },
  {
    id: 'glance-excel',
    kind: 'excel',
    title: 'ACCA APM Master Formula Sheet (Excel)',
    meta: '2 sheets · Master Formula Sheet (111 rows) + Chapter 13 Variance & Cost Sheet',
    url: './Babi/ACCA_APM_Master_Formula_Sheet.xlsx',
    tag: 'Excel Workbook',
  },
];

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

function formatInlineRich(raw) {
  const codeTokens = [];
  let safe = escapeHtml(raw).replace(/`([^`\n]+)`/g, (_, code) => {
    const idx = codeTokens.length;
    codeTokens.push(`<code class="fmt-code">${code}</code>`);
    return `\u0000CODE${idx}\u0000`;
  });

  safe = safe
    .replace(/\*\*\*(?!\s)(.+?)(?<!\s)\*\*\*/g, '<strong><em>$1</em></strong>')
    .replace(/\*\*(?!\s)(.+?)(?<!\s)\*\*/g, '<strong>$1</strong>')
    .replace(/__(?!\s)(.+?)(?<!\s)__/g, '<u>$1</u>')
    .replace(/~~(?!\s)(.+?)(?<!\s)~~/g, '<del>$1</del>')
    .replace(/(^|[^\w*])\*(?!\s)([^*\n]+?)(?<!\s)\*(?!\*)/g, '$1<em>$2</em>')
    .replace(/(^|[^\w_])_(?!\s)([^_\n]+?)(?<!\s)_(?![\w_])/g, '$1<em>$2</em>');

  return safe.replace(/\u0000CODE(\d+)\u0000/g, (_, idx) => codeTokens[Number(idx)] || '');
}

function formatSimpleMarkdown(text) {
  if (!text) return '';
  const lines = String(text).split(/\r?\n/);
  const out = [];
  let listType = null; // 'ul' | 'ol'
  let paraBuf = [];

  const flushPara = () => {
    if (!paraBuf.length) return;
    out.push(`<p>${paraBuf.map((l) => formatInlineRich(l)).join('<br/>')}</p>`);
    paraBuf = [];
  };

  const flushList = () => {
    if (!listType) return;
    out.push(listType === 'ol' ? '</ol>' : '</ul>');
    listType = null;
  };

  for (const line of lines) {
    const t = line.trim();
    if (!t) {
      flushPara();
      flushList();
      continue;
    }
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(t)) {
      flushPara();
      flushList();
      out.push('<hr class="fmt-hr" />');
      continue;
    }
    if (/^###\s+/.test(t)) {
      flushPara();
      flushList();
      out.push(`<h4 class="fmt-h3">${formatInlineRich(t.replace(/^###\s+/, ''))}</h4>`);
      continue;
    }
    if (/^##\s+/.test(t)) {
      flushPara();
      flushList();
      out.push(`<h3 class="fmt-h2">${formatInlineRich(t.replace(/^##\s+/, ''))}</h3>`);
      continue;
    }
    if (/^#\s+/.test(t)) {
      flushPara();
      flushList();
      out.push(`<h2 class="fmt-h1">${formatInlineRich(t.replace(/^#\s+/, ''))}</h2>`);
      continue;
    }
    if (/^>\s+/.test(t)) {
      flushPara();
      flushList();
      out.push(`<blockquote class="fmt-quote">${formatInlineRich(t.replace(/^>\s+/, ''))}</blockquote>`);
      continue;
    }
    const ulMatch = /^(?:[-*•])\s+(.+)$/.exec(t);
    if (ulMatch) {
      flushPara();
      if (listType !== 'ul') {
        flushList();
        out.push('<ul class="fmt-list">');
        listType = 'ul';
      }
      out.push(`<li>${formatInlineRich(ulMatch[1])}</li>`);
      continue;
    }
    const olMatch = /^\d+[.)]\s+(.+)$/.exec(t);
    if (olMatch) {
      flushPara();
      if (listType !== 'ol') {
        flushList();
        out.push('<ol class="fmt-olist">');
        listType = 'ol';
      }
      out.push(`<li>${formatInlineRich(olMatch[1])}</li>`);
      continue;
    }

    flushList();
    paraBuf.push(line);
  }

  flushPara();
  flushList();
  return out.join('');
}

function hasRichDraftTokens(text) {
  if (!text) return false;
  return /(\*\*[^*\n]+\*\*|__(?!\s)[^_\n]+__|~~[^~\n]+~~|`[^`\n]+`|(^|[^\w*])\*(?!\s)[^*\n]+\*|(^|[^\w_])_(?!\s)[^_\n]+_|^\s*(?:[-*•]|\d+[.)]|#{1,3}|>)\s+|^\s*---+\s*$)/m.test(text);
}

// Rich markdown-to-HTML renderer supporting headings, bold, italics, lists, and GitHub markdown tables (for CBE exhibits & official answers)
function renderMarkdownRich(md) {
  if (!md) return '';
  const lines = String(md).split(/\r?\n/);
  const out = [];
  let inTable = false;
  let tableRows = [];
  let inList = false;

  const flushTable = () => {
    if (!inTable || !tableRows.length) return;
    const rows = tableRows.filter((r) => !/^\|[\s\-:|]+\|$/.test(r.trim()));
    if (rows.length) {
      let html = '<table>';
      rows.forEach((row, idx) => {
        const cells = row
          .trim()
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split('|')
          .map((c) => c.trim());
        const tag = idx === 0 ? 'th' : 'td';
        html += `<tr>${cells.map((c) => `<${tag}>${inlineMd(c)}</${tag}>`).join('')}</tr>`;
      });
      html += '</table>';
      out.push(`<div class="table-scroll-wrap">${html}</div>`);
    }
    inTable = false;
    tableRows = [];
  };

  const flushList = () => {
    if (inList) {
      out.push('</ul>');
      inList = false;
    }
  };

  const inlineMd = (s) =>
    escapeHtml(s)
      .replace(/&lt;br\s*\/?&gt;/gi, '<br/>')
      .replace(/&lt;sup&gt;(.+?)&lt;\/sup&gt;/gi, '<sup>$1</sup>')
      .replace(/&lt;mark&gt;(.+?)&lt;\/mark&gt;/gi, '<mark>$1</mark>')
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/_(.+?)_/g, '<em>$1</em>')
      .replace(/`([^`]+)`/g, '<code>$1</code>');

  for (const raw of lines) {
    const t = raw.trim();
    if (t.startsWith('|') && t.endsWith('|')) {
      flushList();
      inTable = true;
      tableRows.push(t);
      continue;
    }
    flushTable();

    if (!t) {
      flushList();
      continue;
    }

    const hMatch = t.match(/^(#{1,6})\s+(.+)$/);
    if (hMatch) {
      flushList();
      const lvl = Math.min(4, Math.max(2, hMatch[1].length));
      out.push(`<h${lvl} style="margin:12px 0 6px;">${inlineMd(hMatch[2])}</h${lvl}>`);
      continue;
    }

    if (t.startsWith('- ') || t.startsWith('* ')) {
      if (!inList) {
        out.push('<ul style="margin:6px 0;padding-left:20px;">');
        inList = true;
      }
      out.push(`<li style="margin-bottom:4px;">${inlineMd(t.slice(2))}</li>`);
      continue;
    }

    flushList();
    out.push(`<p style="margin:7px 0;">${inlineMd(t)}</p>`);
  }

  flushTable();
  flushList();
  return out.join('\n');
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
    this.notebook = new BlankNotebookModal({ storageKey: 'apm_chapter_notebooks_v1' });
    this.liveTutor = null;
    this.liveTranscriptTurns = [];
    this.liveDraftStudentEl = null;
    this.liveDraftTutorEl = null;
    this.chapters = [];
    this.formulasData = { formulas: [], quickVarianceSheet: [], costSheet: [] };
    this.flashcards = [];
    this.discussions = [];
    this.questions = [];
    this.cbeCases = [];
    this.flowcharts = [];
    this.accaData = { articles: [], videos: [], lastModDate: '', sourceUrl: '' };
    this.chapterPodcasts = [];

    this.activeView = 'read';
    this.activeExamMode = 'rapid'; // 'rapid' | 'cbe'
    this.activeThinkTab = 'flashcards';
    this.eyesScope = 'all'; // 'all' | chapter number string

    // Read state
    this.readProgress = loadJsonStorage(STORAGE.readProgress, {});
    this.lastRead = loadJsonStorage(STORAGE.lastRead, null);
    this.currentChapterObj = null;
    this.currentDocKind = 'babi'; // 'babi' | 'pocket' | 'study' | 'longbook'
    this.openedFromLongbooks = false;
    this.openedFromGlance = false;
    this.glanceExcelData = null;
    this.glanceActiveSheetIdx = 0;

    // Rapid Write state
    this.quizSession = [];
    this.quizAnswers = new Map();
    this.quizResults = new Map();

    // CBE state
    this.currentCbeCase = null;
    this.cbeActiveTab = 'overview'; // 'overview' | 'ex-1'... | 'req' | 'word' | 'sheet'
    this.cbeSplitMode = false;
    this.cbeSplitLeftTab = 'ex-1';
    this.cbeSplitRightTab = 'word';
    this.cbeDrafts = loadJsonStorage(STORAGE.cbeDrafts, {});
    this.cbeSecondsRemaining = 3 * 3600;
    this.cbeTimerRunning = false;
    this.cbeTimerInterval = null;
    this.calcExpr = '';

    // Flashcard state
    this.fcMastered = new Set(loadJsonStorage(STORAGE.fcMastered, []));
    this.fcDeck = [];
    this.fcIndex = 0;

    // Audiobook state (Gemini TTS + device fallback synced player)
    this.audioTracks = [];
    this.audioTrackIdx = 0;
    this.audioOpenInPlayer = false;
    this.isSpeaking = false;
    this.audioMode = 'idle'; // 'idle' | 'loading' | 'gemini-playing' | 'gemini-paused' | 'speech' | 'speech-paused'
    this.audioRequestToken = 0;
    this.audioSeekDragging = false;
    this.audioActiveCueIdx = -1;
    this.audioSpeechState = null;
    this.audioSpeechTickInterval = null;
    this.geminiAudioCache = new Map();
    this.geminiAudioEl = typeof Audio !== 'undefined' ? new Audio() : null;
    if (this.geminiAudioEl) {
      this.geminiAudioEl.addEventListener('timeupdate', () => this._syncGeminiLyricsProgress());
      this.geminiAudioEl.addEventListener('loadedmetadata', () => this._syncGeminiLyricsProgress());
    }

    // ACCA Articles & Dan/Denitta Podcast state
    this.currentArticleIdx = 0;
    this.articleViewTab = 'podcast';
    this.articleAudioEl = typeof Audio !== 'undefined' ? new Audio() : null;
    this.articleAudioMode = 'idle'; // 'idle' | 'playing' | 'paused' | 'speech' | 'speech-paused'
    this.articleAudioActiveCue = -1;
    this.articleSeekDragging = false;
    this.articleSpeechTimer = null;
    this.articleSpeechCueIdx = 0;
    if (this.articleAudioEl) {
      this.articleAudioEl.addEventListener('timeupdate', () => this._syncArticleAudioProgress());
      this.articleAudioEl.addEventListener('loadedmetadata', () => this._syncArticleAudioProgress());
      this.articleAudioEl.addEventListener('ended', () => this._onArticleAudioEnded());
      this.articleAudioEl.addEventListener('error', () => this._onArticleAudioError());
    }

    // Chapter 3-min KapPok Podcast state
    this.chPodAudioEl = typeof Audio !== 'undefined' ? new Audio() : null;
    this.chPodMode = 'idle'; // 'idle' | 'playing' | 'paused'
    this.chPodActiveCue = -1;
    this.chPodSeekDragging = false;
    if (this.chPodAudioEl) {
      this.chPodAudioEl.addEventListener('timeupdate', () => this._syncChPodProgress());
      this.chPodAudioEl.addEventListener('loadedmetadata', () => this._syncChPodProgress());
      this.chPodAudioEl.addEventListener('ended', () => this._onChPodEnded());
    }

    this.deferredInstallPrompt = null;

    // Topbar Study Timer state
    this.studyTimerSeconds = 25 * 60;
    this.studyTimerPreset = 25 * 60;
    this.studyTimerRunning = false;
    this.studyTimerActive = false;
    this.studyTimerEndAt = null;
    this.studyTimerInterval = null;
    this.studyAudioCtx = null;

    // Robo cloud speech bubble reminders
    this.roboBubbleQueue = [];
    this.roboBubbleActive = false;
    this.roboBubbleHideTimer = null;
    this.roboBubbleNextTimer = null;
    this.roboReminderInterval = null;
    this.lastReaderPage = null;
    this.roboPageTurnTimer = null;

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
          const modeLabel =
            this.currentDocKind === 'babi'
              ? 'Babi Notes'
              : this.currentDocKind === 'pocket'
              ? 'Pocket notes'
              : this.currentDocKind === 'longbook'
              ? 'Longbook'
              : 'Study Text';
          document.getElementById('pdfDocMeta').textContent = `${modeLabel} · Page ${page} of ${total}`;
          if (this.lastReaderPage !== null && page !== this.lastReaderPage) {
            this._triggerRoboPageTurn(page > this.lastReaderPage ? 'next' : 'prev');
          }
          this.lastReaderPage = page;
        },
        onProgressSave: (page, total) => {
          if (!this.currentChapterObj || this.currentDocKind === 'longbook') return;
          const ch = this.currentChapterObj.chapter;
          this.readProgress[`${ch}-${this.currentDocKind}`] = { page, total, updatedAt: Date.now() };
          localStorage.setItem(STORAGE.readProgress, JSON.stringify(this.readProgress));
          this.lastRead = { chapter: ch, page, total, kind: this.currentDocKind };
          localStorage.setItem(STORAGE.lastRead, JSON.stringify(this.lastRead));
        },
      }
    );
  }

  async init() {
    this._applyTheme(localStorage.getItem(STORAGE.theme) || 'bright');
    this._registerPwa();
    this._bindChrome();
    this._bindTopbarTools();
    this._bindReadEvents();
    this._bindExamsEvents();
    this._bindThinkEvents();
    this._bindAiEvents();
    this._bindSettingsEvents();
    this._bindGenericModal();

    await this.ai.checkServerStatus();
    this._updateAiBadge();

    this.finalePlayer = new FinaleSitcomPlayer({
      onOpenCbeCase: (cbeId) => {
        const picked = this.cbeCases.find((c) => c.id === cbeId) || this.cbeCases[0];
        this.switchView('write');
        document.querySelector('[data-exam-mode="cbe"]')?.click();
        if (picked) this._loadCbeCase(picked);
      },
      onOpenChapterFormulas: (chNum) => {
        const chObj = this.chapters.find((c) => c.chapter === chNum);
        this._showChapterFormulasModal(chNum, chObj?.title || '');
      },
      onEpisodeProgress: () => this._renderChapters(),
    });

    this.finaleFlowchart = new FinaleMasterFlowchart({
      onWatchEpisodeAct: (epNum, actNum) => this.finalePlayer.openEpisode(epNum, actNum),
      onOpenChapterFormulas: (chNum) => {
        const chObj = this.chapters.find((c) => c.chapter === chNum);
        this._showChapterFormulasModal(chNum, chObj?.title || '');
      },
      onOpenCbeCase: (cbeId) => {
        const picked = this.cbeCases.find((c) => c.id === cbeId) || this.cbeCases[0];
        this.switchView('write');
        document.querySelector('[data-exam-mode="cbe"]')?.click();
        if (picked) this._loadCbeCase(picked);
      },
    });

    await this._loadData();
    await Promise.all([
      this.finalePlayer.loadSeriesData(),
      this.finaleFlowchart.loadData(),
    ]);
    this.finalePlayer.bindDom();
    this.finaleFlowchart.bindDom();
    this.finaleFlowchart.render();
    this._populateChapterFilters();
    this._renderChapters();
    this._renderLongbooks();
    this._renderGlance();
    this._renderArticles();
    this._startNewQuizSession();
    this._initCbeModule();
    this._initFlashcardDeck();
    this._renderFlowcharts();
    this._initAudiobooks();
    this._renderFormulas();
    this._renderExplanations();
    this._renderStarterChips();
    this._addWelcomeMessage();
    this._renderTimerButton();
    this._initRoboReminders();
  }

  _registerPwa() {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      this.deferredInstallPrompt = e;
      document.getElementById('installBtn').classList.add('active-ring');
    });
    document.getElementById('installBtn').addEventListener('click', async () => {
      if (this.deferredInstallPrompt) {
        this.deferredInstallPrompt.prompt();
        await this.deferredInstallPrompt.userChoice;
        this.deferredInstallPrompt = null;
        document.getElementById('installBtn').classList.remove('active-ring');
        return;
      }
      this._openModal(
        'Install StudyStation App',
        `<p>Install <strong>StudyStation</strong> as a standalone app on your phone or laptop for offline access:</p>
         <ul class="rubric-list">
           <li><strong>Chrome / Edge (Desktop):</strong> Click the <em>Install</em> icon in the address bar or browser menu → <em>Install StudyStation</em>.</li>
           <li><strong>Android Chrome:</strong> Open browser menu (⋮) → <em>Add to Home screen</em> / <em>Install app</em>.</li>
           <li><strong>iPhone / iPad Safari:</strong> Tap <em>Share</em> → <em>Add to Home Screen</em>.</li>
         </ul>`
      );
    });
  }

  _bindTopbarTools() {
    document.getElementById('themeToggleBtn').addEventListener('click', () => {
      const current = document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'bright';
      const next = current === 'dark' ? 'bright' : 'dark';
      this._applyTheme(next);
      localStorage.setItem(STORAGE.theme, next);
    });

    document.getElementById('studyTimerBtn').addEventListener('click', () => this._openStudyTimerModal());
    document.getElementById('todoListBtn').addEventListener('click', () => this._openTodoModal());
  }

  _applyTheme(mode) {
    const isDark = mode === 'dark';
    if (isDark) {
      document.documentElement.setAttribute('data-theme', 'dark');
    } else {
      document.documentElement.removeAttribute('data-theme');
    }
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', isDark ? '#0B1120' : '#F4F7FB');

    const icon = document.getElementById('themeIconSvg');
    if (icon) {
      icon.innerHTML = isDark
        ? '<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>'
        : '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>';
    }
  }

  _formatStudyTime(sec) {
    const m = String(Math.floor(sec / 60)).padStart(2, '0');
    const s = String(sec % 60).padStart(2, '0');
    return `${m}:${s}`;
  }

  _unlockAudioCtx() {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    if (!this.studyAudioCtx) {
      this.studyAudioCtx = new AudioCtx();
    }
    if (this.studyAudioCtx.state === 'suspended') {
      this.studyAudioCtx.resume().catch(() => {});
    }
    return this.studyAudioCtx;
  }

  _playTimerDoneSound() {
    try {
      const ctx = this._unlockAudioCtx();
      if (!ctx) return;
      const now = ctx.currentTime + 0.03;
      const notes = [
        { start: 0.0, dur: 0.11, freq: 659.25 },
        { start: 0.18, dur: 0.11, freq: 659.25 },
        { start: 0.36, dur: 0.11, freq: 659.25 },
        { start: 0.56, dur: 0.36, freq: 783.99 },
      ];
      for (const n of notes) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(n.freq, now + n.start);
        gain.gain.setValueAtTime(0.0001, now + n.start);
        gain.gain.exponentialRampToValueAtTime(0.18, now + n.start + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + n.start + n.dur);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + n.start);
        osc.stop(now + n.start + n.dur + 0.02);
      }
    } catch {
      // Ignore audio errors when blocked
    }
  }

  _renderTimerButton() {
    const btn = document.getElementById('studyTimerBtn');
    const icon = document.getElementById('studyTimerIcon');
    const badge = document.getElementById('studyTimerBadge');
    if (!btn || !icon || !badge) return;

    if (this.studyTimerActive && this.studyTimerSeconds > 0) {
      const sec = this.studyTimerSeconds;
      badge.textContent = sec >= 60 ? `${Math.ceil(sec / 60)}m` : `${sec}s`;
      icon.classList.add('hidden');
      badge.classList.remove('hidden');
      btn.classList.add('active-ring');
      btn.classList.toggle('timer-paused', !this.studyTimerRunning);
      btn.title = `Study Timer: ${this._formatStudyTime(sec)}${this.studyTimerRunning ? '' : ' (Paused)'}`;
    } else {
      icon.classList.remove('hidden');
      badge.classList.add('hidden');
      badge.textContent = '';
      btn.classList.remove('active-ring', 'timer-paused');
      btn.title = 'Study Timer';
    }
  }

  _tickStudyTimer() {
    if (!this.studyTimerRunning || !this.studyTimerEndAt) return;
    this.studyTimerSeconds = Math.max(0, Math.ceil((this.studyTimerEndAt - Date.now()) / 1000));
    const clock = document.getElementById('studyTimerClock');
    if (clock) clock.textContent = this._formatStudyTime(this.studyTimerSeconds);
    this._renderTimerButton();

    if (this.studyTimerSeconds <= 0) {
      clearInterval(this.studyTimerInterval);
      this.studyTimerInterval = null;
      this.studyTimerRunning = false;
      this.studyTimerActive = false;
      this.studyTimerEndAt = null;
      this._renderTimerButton();
      const sp = document.getElementById('studyTimerStartPause');
      if (sp) sp.textContent = 'Start';
      this._playTimerDoneSound();
    }
  }

  _openStudyTimerModal() {
    const renderTimerBody = () => `
      <div style="text-align:center;padding:8px 0;">
        <div id="studyTimerClock" style="font-family:var(--font-mono);font-size:2.6rem;font-weight:800;letter-spacing:0.04em;">${this._formatStudyTime(this.studyTimerSeconds)}</div>
        <div style="display:flex;justify-content:center;gap:8px;flex-wrap:wrap;margin:14px 0;">
          <button type="button" class="pill-btn" data-timer-min="1">1 min</button>
          <button type="button" class="pill-btn" data-timer-min="15">15 min</button>
          <button type="button" class="pill-btn" data-timer-min="25">25 min</button>
          <button type="button" class="pill-btn" data-timer-min="50">50 min</button>
        </div>
        <div style="display:flex;justify-content:center;align-items:center;gap:6px;flex-wrap:wrap;margin:0 0 14px;">
          <input id="studyTimerCustomMin" type="number" min="0" max="180" inputmode="numeric" placeholder="Min" aria-label="Custom minutes" style="width:68px;padding:7px 9px;border-radius:10px;border:1px solid var(--border-strong);background:var(--surface-soft);color:var(--ink);font-family:var(--font-mono);font-weight:700;text-align:center;" />
          <span style="font-size:0.82rem;font-weight:700;color:var(--ink-muted);">m</span>
          <input id="studyTimerCustomSec" type="number" min="0" max="59" inputmode="numeric" placeholder="Sec" aria-label="Custom seconds" style="width:68px;padding:7px 9px;border-radius:10px;border:1px solid var(--border-strong);background:var(--surface-soft);color:var(--ink);font-family:var(--font-mono);font-weight:700;text-align:center;" />
          <span style="font-size:0.82rem;font-weight:700;color:var(--ink-muted);">s</span>
          <button type="button" id="studyTimerSetCustom" class="pill-btn">Set</button>
        </div>
        <div style="display:flex;justify-content:center;gap:10px;margin-top:8px;">
          <button type="button" id="studyTimerStartPause" class="btn-primary">${this.studyTimerRunning ? 'Pause' : 'Start'}</button>
          <button type="button" id="studyTimerReset" class="pill-btn">Reset</button>
        </div>
      </div>
    `;
    this._openModal('Study Timer', renderTimerBody());

    const syncUi = () => {
      const clock = document.getElementById('studyTimerClock');
      const sp = document.getElementById('studyTimerStartPause');
      if (clock) clock.textContent = this._formatStudyTime(this.studyTimerSeconds);
      if (sp) sp.textContent = this.studyTimerRunning ? 'Pause' : 'Start';
      this._renderTimerButton();
    };

    const setTimerDuration = (totalSeconds) => {
      const clamped = Math.max(1, Math.min(180 * 60, Math.round(totalSeconds)));
      clearInterval(this.studyTimerInterval);
      this.studyTimerInterval = null;
      this.studyTimerRunning = false;
      this.studyTimerActive = false;
      this.studyTimerEndAt = null;
      this.studyTimerPreset = clamped;
      this.studyTimerSeconds = clamped;
      syncUi();
    };

    document.querySelectorAll('[data-timer-min]').forEach((btn) => {
      btn.addEventListener('click', () => {
        setTimerDuration(Number(btn.dataset.timerMin) * 60);
      });
    });

    const minInput = document.getElementById('studyTimerCustomMin');
    const secInput = document.getElementById('studyTimerCustomSec');
    const applyCustomDuration = () => {
      const mins = Math.max(0, Number(minInput?.value || 0));
      const secs = Math.max(0, Number(secInput?.value || 0));
      const total = Math.round(mins * 60 + secs);
      if (!Number.isFinite(total) || total <= 0) return;
      setTimerDuration(total);
    };

    document.getElementById('studyTimerSetCustom').addEventListener('click', applyCustomDuration);
    [minInput, secInput].forEach((inp) => {
      inp?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          applyCustomDuration();
        }
      });
    });

    document.getElementById('studyTimerStartPause').addEventListener('click', () => {
      this._unlockAudioCtx();
      if (this.studyTimerRunning) {
        this.studyTimerSeconds = Math.max(0, Math.ceil((this.studyTimerEndAt - Date.now()) / 1000));
        clearInterval(this.studyTimerInterval);
        this.studyTimerInterval = null;
        this.studyTimerRunning = false;
        this.studyTimerEndAt = null;
        syncUi();
      } else {
        if (this.studyTimerSeconds <= 0) {
          this.studyTimerSeconds = this.studyTimerPreset;
        }
        this.studyTimerRunning = true;
        this.studyTimerActive = true;
        this.studyTimerEndAt = Date.now() + this.studyTimerSeconds * 1000;
        syncUi();
        if (this.studyTimerInterval) clearInterval(this.studyTimerInterval);
        this.studyTimerInterval = setInterval(() => this._tickStudyTimer(), 500);
      }
    });

    document.getElementById('studyTimerReset').addEventListener('click', () => {
      clearInterval(this.studyTimerInterval);
      this.studyTimerInterval = null;
      this.studyTimerRunning = false;
      this.studyTimerActive = false;
      this.studyTimerEndAt = null;
      this.studyTimerSeconds = this.studyTimerPreset;
      syncUi();
    });
  }

  _initRoboReminders() {
    const bubble = document.getElementById('roboCloudBubble');
    if (bubble) {
      bubble.addEventListener('click', (e) => {
        e.stopPropagation();
        this._dismissRoboBubble();
      });
    }

    const now = Date.now();
    const saved = loadJsonStorage(STORAGE.roboReminders, null);
    if (!saved || typeof saved !== 'object') {
      const fresh = {};
      for (const r of ROBO_REMINDERS) fresh[r.id] = now;
      localStorage.setItem(STORAGE.roboReminders, JSON.stringify(fresh));
    } else {
      this._checkDueRoboReminders();
    }

    if (this.roboReminderInterval) clearInterval(this.roboReminderInterval);
    this.roboReminderInterval = setInterval(() => this._checkDueRoboReminders(), 15000);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) this._checkDueRoboReminders();
    });
  }

  _checkDueRoboReminders() {
    const now = Date.now();
    const state = loadJsonStorage(STORAGE.roboReminders, {});
    let updated = false;

    for (const r of ROBO_REMINDERS) {
      if (!state[r.id]) {
        state[r.id] = now;
        updated = true;
        continue;
      }
      if (now - state[r.id] >= r.intervalMs) {
        state[r.id] = now;
        updated = true;
        if (!this.roboBubbleQueue.some((q) => q.id === r.id)) {
          this.roboBubbleQueue.push({ id: r.id, text: r.text });
        }
      }
    }

    if (updated) {
      localStorage.setItem(STORAGE.roboReminders, JSON.stringify(state));
    }
    this._showNextRoboBubble();
  }

  _showNextRoboBubble() {
    if (this.activeView !== 'read' || this.roboBubbleActive || !this.roboBubbleQueue.length) {
      return;
    }
    const bubble = document.getElementById('roboCloudBubble');
    const textEl = document.getElementById('roboCloudText');
    const fab = document.getElementById('aiFabBtn');
    if (!bubble || !textEl) return;

    const next = this.roboBubbleQueue.shift();
    this.roboBubbleActive = true;
    textEl.textContent = next.text;
    bubble.classList.add('hidden');
    void bubble.offsetWidth;
    bubble.classList.remove('hidden');
    if (fab) fab.classList.add('speaking');

    if (this.roboBubbleHideTimer) clearTimeout(this.roboBubbleHideTimer);
    this.roboBubbleHideTimer = setTimeout(() => this._dismissRoboBubble(), 10000);
  }

  _triggerRoboPageTurn(direction = 'next') {
    const fab = document.getElementById('aiFabBtn');
    if (!fab) return;
    if (this.roboPageTurnTimer) {
      clearTimeout(this.roboPageTurnTimer);
      this.roboPageTurnTimer = null;
    }
    fab.classList.remove('turning-next', 'turning-prev');
    void fab.offsetWidth;
    fab.classList.add(direction === 'prev' ? 'turning-prev' : 'turning-next');
    this.roboPageTurnTimer = setTimeout(() => {
      fab.classList.remove('turning-next', 'turning-prev');
      this.roboPageTurnTimer = null;
    }, 740);
  }

  _dismissRoboBubble() {
    const bubble = document.getElementById('roboCloudBubble');
    const fab = document.getElementById('aiFabBtn');
    if (this.roboBubbleHideTimer) {
      clearTimeout(this.roboBubbleHideTimer);
      this.roboBubbleHideTimer = null;
    }
    if (bubble) bubble.classList.add('hidden');
    if (fab) fab.classList.remove('speaking');
    this.roboBubbleActive = false;

    if (this.roboBubbleQueue.length) {
      if (this.roboBubbleNextTimer) clearTimeout(this.roboBubbleNextTimer);
      this.roboBubbleNextTimer = setTimeout(() => this._showNextRoboBubble(), 450);
    }
  }

  _openTodoModal() {
    const loadItems = () => loadJsonStorage(STORAGE.todoList, [
      { id: 't1', text: 'Review Babi notes Ch 1–4', done: false },
      { id: 't2', text: 'Practice 10 Rapid Questions', done: false },
      { id: 't3', text: 'Attempt 1 full CBE Exam Kit case', done: false },
    ]);

    const renderList = () => {
      const items = loadItems();
      const rows = items.length
        ? items
            .map(
              (item) => `
          <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:9px 11px;border-radius:10px;background:var(--surface-soft);border:1px solid var(--border);">
            <label style="display:flex;align-items:center;gap:9px;flex:1;cursor:pointer;${item.done ? 'text-decoration:line-through;opacity:0.6;' : ''}">
              <input type="checkbox" data-todo-toggle="${item.id}" ${item.done ? 'checked' : ''} style="width:17px;height:17px;accent-color:var(--accent);" />
              <span>${escapeHtml(item.text)}</span>
            </label>
            <button type="button" class="pill-btn-mini" data-todo-del="${item.id}" aria-label="Delete item">✕</button>
          </div>`
            )
            .join('')
        : `<p class="section-desc">No study tasks yet. Add one below!</p>`;

      this._openModal(
        'Study Checklist',
        `
        <form id="todoAddForm" style="display:flex;gap:8px;margin-bottom:12px;">
          <input id="todoNewInput" type="text" class="field-input" style="flex:1;min-width:0;" placeholder="Add chapter, formula, or exam task..." required />
          <button type="submit" class="btn-primary">Add</button>
        </form>
        <div style="display:flex;flex-direction:column;gap:8px;">${rows}</div>
        `
      );

      document.getElementById('todoAddForm').addEventListener('submit', (e) => {
        e.preventDefault();
        const val = document.getElementById('todoNewInput').value.trim();
        if (!val) return;
        const next = [...loadItems(), { id: `t-${Date.now()}`, text: val, done: false }];
        localStorage.setItem(STORAGE.todoList, JSON.stringify(next));
        renderList();
      });

      document.querySelectorAll('[data-todo-toggle]').forEach((cb) => {
        cb.addEventListener('change', () => {
          const next = loadItems().map((it) => (it.id === cb.dataset.todoToggle ? { ...it, done: cb.checked } : it));
          localStorage.setItem(STORAGE.todoList, JSON.stringify(next));
          renderList();
        });
      });

      document.querySelectorAll('[data-todo-del]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const next = loadItems().filter((it) => it.id !== btn.dataset.todoDel);
          localStorage.setItem(STORAGE.todoList, JSON.stringify(next));
          renderList();
        });
      });
    };

    renderList();
  }

  async _loadData() {
    const [chapters, formulasData, flashcards, discussions, questions, cbeCases, flowcharts, accaData, chapterPodcasts, glanceExcelData] = await Promise.all([
      fetch('./hub/data/chapters.json').then((r) => r.json()),
      fetch('./hub/data/formulas.json').then((r) => r.json()),
      fetch('./hub/data/flashcards.json').then((r) => r.json()),
      fetch('./hub/data/discussions.json').then((r) => r.json()),
      fetch('./hub/data/questions.json').then((r) => r.json()),
      fetch('./hub/data/cbe-cases.json').then((r) => r.json()),
      fetch('./hub/data/flowcharts.json').then((r) => r.json()),
      fetch('./hub/data/acca-articles.json')
        .then((r) => (r.ok ? r.json() : { articles: [], videos: [] }))
        .catch(() => ({ articles: [], videos: [] })),
      fetch('./hub/data/chapter-podcasts.json')
        .then((r) => (r.ok ? r.json() : []))
        .catch(() => []),
      fetch('./hub/data/glance-excel.json')
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null),
    ]);
    this.chapters = chapters;
    this.formulasData = formulasData;
    this.flashcards = flashcards;
    this.discussions = discussions;
    this.questions = questions;
    this.cbeCases = cbeCases;
    this.flowcharts = flowcharts;
    this.accaData = accaData || { articles: [], videos: [] };
    this.chapterPodcasts = Array.isArray(chapterPodcasts) ? chapterPodcasts : [];
    this.glanceExcelData = glanceExcelData;
  }

  _bindChrome() {
    document.querySelectorAll('.dock-item').forEach((btn) => {
      btn.addEventListener('click', () => this.switchView(btn.dataset.view));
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
    document.querySelector('.ai-fab-slot').classList.toggle('hidden', view !== 'read');
    if (view === 'read' && this.roboBubbleQueue.length && !this.roboBubbleActive) {
      setTimeout(() => this._showNextRoboBubble(), 300);
    }

    if (view !== 'write' && this.liveTutor && this.liveTutor.state !== 'idle') {
      this._stopLiveSession();
    }
    if (view !== 'read') {
      this.finalePlayer?.stopPlayback();
    }

    if (view === 'write' && this.activeExamMode === 'rapid' && prevView !== 'write') {
      const hasDraft = this.quizAnswers.size > 0 && this.quizResults.size < this.quizAnswers.size;
      if (!hasDraft) this._startNewQuizSession();
    }

    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  _populateChapterFilters() {
    const writeSel = document.getElementById('writeChapterFilter');
    const eyesSel = document.getElementById('eyesScopeFilter');
    const liveSel = document.getElementById('liveChapterFilter');

    for (const ch of this.chapters) {
      const label = `Ch ${ch.chapter}: ${ch.title}`;
      for (const sel of [writeSel, eyesSel, liveSel]) {
        if (!sel) continue;
        const opt = document.createElement('option');
        opt.value = String(ch.chapter);
        opt.textContent = label;
        sel.appendChild(opt);
      }
    }
  }

  _bindGenericModal() {
    document.getElementById('genericModalClose').addEventListener('click', () => {
      document.getElementById('genericModal').classList.add('hidden');
    });
    document.getElementById('genericModal').addEventListener('click', (e) => {
      if (e.target.id === 'genericModal') {
        document.getElementById('genericModal').classList.add('hidden');
      }
    });
  }

  _openModal(title, bodyHtml) {
    document.getElementById('genericModalTitle').textContent = title;
    document.getElementById('genericModalBody').innerHTML = bodyHtml;
    document.getElementById('genericModal').classList.remove('hidden');
  }

  // ==================== 1. NOTES ICON MODULE ====================
  _bindReadEvents() {
    document.getElementById('chapterSearch').addEventListener('input', () => this._renderChapters());

    document.getElementById('longbooksBackBtn').addEventListener('click', () => {
      document.getElementById('read-longbooks-view').classList.add('hidden');
      document.getElementById('read-glance-view')?.classList.add('hidden');
      document.getElementById('read-chapters-view').classList.remove('hidden');
    });

    document.getElementById('glanceBackBtn')?.addEventListener('click', () => {
      document.getElementById('read-glance-view')?.classList.add('hidden');
      document.getElementById('read-longbooks-view')?.classList.remove('hidden');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });

    document.getElementById('glanceExcelBackBtn')?.addEventListener('click', () => {
      document.getElementById('glanceExcelWrap')?.classList.add('hidden');
      document.getElementById('glanceShelfWrap')?.classList.remove('hidden');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });

    document.getElementById('glanceExcelSearch')?.addEventListener('input', () => this._renderGlanceExcelSheet());

    this._bindArticleEvents();
    this._bindChapterPodcastEvents();

    document.getElementById('pdfBackBtn').addEventListener('click', () => {
      this._stopChapterPodcast();
      this.reader.destroy();
      this.lastReaderPage = null;
      this.currentChapterObj = null;
      document.getElementById('read-pdf-view').classList.add('hidden');
      if (this.openedFromGlance) {
        this.openedFromGlance = false;
        document.getElementById('read-glance-view')?.classList.remove('hidden');
      } else if (this.openedFromLongbooks) {
        this.openedFromLongbooks = false;
        document.getElementById('read-longbooks-view').classList.remove('hidden');
      } else {
        document.getElementById('read-chapters-view').classList.remove('hidden');
      }
      this._renderChapters();
      this._renderStarterChips();
    });

    document.getElementById('pdfNotepadBtn').addEventListener('click', () => {
      this._openReaderNotepad();
    });

    document.getElementById('pdfChapterFormulasBtn').addEventListener('click', () => {
      if (!this.currentChapterObj) return;
      this._showChapterFormulasModal(this.currentChapterObj.chapter, this.currentChapterObj.title);
    });

    document.querySelectorAll('#pdfDocSourceToggle button').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!this.currentChapterObj) return;
        const kind = btn.dataset.docKind;
        if (kind === this.currentDocKind) return;
        const savedPage = this.readProgress[`${this.currentChapterObj.chapter}-${kind}`]?.page || 1;
        this._openChapterPdf(this.currentChapterObj, savedPage, kind);
      });
    });
  }

  _openReaderNotepad() {
    const ch = this.currentChapterObj;
    const key = ch ? `ch-${ch.chapter}` : (document.getElementById('pdfDocTitle').textContent || 'general');
    const title = ch ? `Ch ${ch.chapter}: ${ch.title}` : (document.getElementById('pdfDocTitle').textContent || 'Notes');
    this.notebook.open(key, title, (mTitle, mHtml) => this._openModal(mTitle, mHtml));
  }

  _showChapterFormulasModal(chNum, chTitle = '') {
    const chFormulas = this.formulasData.formulas.filter((f) => f.chapter === chNum);
    if (!chFormulas.length) return;
    const html = chFormulas
      .map(
        (f) => `
      <div class="formula-card">
        <h3 class="formula-name">${escapeHtml(f.name)}</h3>
        <div class="formula-expr">${escapeHtml(f.formula)}</div>
        <div style="font-size:0.84rem;color:var(--ink-muted);"><strong>Measures:</strong> ${escapeHtml(f.measures)}</div>
        <div style="font-size:0.82rem;color:var(--amber);"><strong>Exam Trap:</strong> ${escapeHtml(f.examPitfall)}</div>
      </div>`
      )
      .join('');
    this._openModal(`Chapter ${chNum} Formulas${chTitle ? ` — ${chTitle}` : ''}`, `<div style="display:flex;flex-direction:column;gap:12px;">${html}</div>`);
  }

  _renderChapters() {
    const query = document.getElementById('chapterSearch').value.trim().toLowerCase();
    const grid = document.getElementById('chaptersGrid');
    const contCard = document.getElementById('continueReadingCard');

    if (this.lastRead && !query) {
      const ch = this.chapters.find((c) => c.chapter === this.lastRead.chapter);
      if (ch) {
        const label =
          this.lastRead.kind === 'babi'
            ? 'Babi Notes'
            : this.lastRead.kind === 'pocket'
            ? 'Pocket notes'
            : 'Study Text';
        contCard.classList.remove('hidden');
        contCard.innerHTML = `
          <div>
            <div class="eyebrow">Continue Reading · ${label}</div>
            <strong>Chapter ${ch.chapter}: ${escapeHtml(ch.title)}</strong>
            <div class="chapter-objectives" style="padding:0;margin-top:2px;">Resume at page ${this.lastRead.page} of ${this.lastRead.total}</div>
          </div>
          <span class="pill-btn pill-btn-accent">Resume →</span>
        `;
        contCard.onclick = () => this._openChapterPdf(ch, this.lastRead.page, this.lastRead.kind || 'babi');
      }
    } else {
      contCard.classList.add('hidden');
    }

    const filtered = this.chapters.filter((ch) => {
      if (!query) return true;
      const hay = `chapter ${ch.chapter} ${ch.title} ${ch.syllabusArea} ${ch.objectives.join(' ')}`.toLowerCase();
      return hay.includes(query);
    });

    const chaptersHtml = filtered
      .map((ch) => {
        const chFormulasCount = this.formulasData.formulas.filter((f) => f.chapter === ch.chapter).length;
        const prog =
          this.readProgress[`${ch.chapter}-babi`] ||
          this.readProgress[`${ch.chapter}-pocket`] ||
          this.readProgress[`${ch.chapter}-study`];
        const totalEst = prog?.total || ch.pageCount;
        const pct = prog ? Math.min(100, Math.round((prog.page / totalEst) * 100)) : 0;
        const objs = ch.objectives.slice(0, 2).map((o) => `<li>${escapeHtml(o)}</li>`).join('');
        const babiBadge = ch.babiPdfUrl
          ? `<span class="badge-pill badge-emerald">Babi First</span>`
          : `<span class="badge-pill badge-slate">Pocket + Study</span>`;
        const chPod = this.chapterPodcasts.find((p) => p.chapter === ch.chapter);
        const formulaChip = chFormulasCount
          ? `<button class="babi-chip" type="button" data-ch-formulas="${ch.chapter}">${chFormulasCount} Formulas</button>`
          : '';
        const podMins = chPod ? Math.max(1, Math.round((chPod.durationSec || 180) / 60)) : 3;
        const podChip = chPod
          ? `<button class="babi-chip" type="button" data-ch-podcast="${ch.chapter}">${chPod.videoUrl ? `🎬 ${podMins}m Video` : `🎙 ${podMins}m Pod`}</button>`
          : '';
        const sourceList = [
          ch.babiPdfUrl ? 'Babi' : null,
          ch.pocketPdfUrl ? 'Pocket' : null,
          'Study Text',
          chPod ? (chPod.videoUrl ? 'Video' : 'Podcast') : null,
        ]
          .filter(Boolean)
          .join(' · ');
        return `
          <article class="chapter-block" data-open-ch="${ch.chapter}" tabindex="0" role="button" aria-label="Open Chapter ${ch.chapter}: ${escapeHtml(ch.title)}">
            <div>
              <div class="chapter-block-top">
                <span class="chapter-num-badge">CH ${String(ch.chapter).padStart(2, '0')}</span>
                ${babiBadge}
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
                <span class="chapter-foot-meta">${sourceList} · ${ch.pageCount} pp</span>
                <div class="chapter-foot-actions">
                  ${podChip}
                  ${formulaChip}
                  <strong style="color:var(--accent-deep);">${prog ? `p.${prog.page}` : 'Open →'}</strong>
                </div>
              </div>
            </div>
          </article>
        `;
      })
      .join('');

    const longbooksCard =
      !query || 'longbooks study text exam kit questions answers pocket note'.includes(query)
        ? `
          <article class="chapter-block longbooks-block" id="openLongbooksCard" tabindex="0" role="button" aria-label="Open Longbooks library">
            <div>
              <div class="chapter-block-top">
                <span class="chapter-num-badge">LIBRARY</span>
                <span class="badge-pill badge-emerald">Full PDFs</span>
              </div>
              <h2 class="chapter-title" style="margin-top:10px;">Longbooks</h2>
              <p class="section-desc" style="font-size:0.83rem;">Full Kaplan Study Text (528 pp.), Exam Kit Questions &amp; Answers, and Pocket Notes.</p>
            </div>
            <div class="chapter-block-foot">
              <span>${LONGBOOKS.length} full books</span>
              <strong style="color:var(--accent-deep);">Open Library →</strong>
            </div>
          </article>
        `
        : '';

    const artList = this.accaData?.articles || [];
    const audioReadyCount = artList.filter((a) => Boolean(a.audioUrl)).length;
    const articlesCard =
      !query || 'articles acca technical podcast dan denitta explainer videos'.includes(query)
        ? `
          <article class="chapter-block articles-block" id="openArticlesCard" tabindex="0" role="button" aria-label="Open ACCA Articles and Podcasts">
            <div>
              <div class="chapter-block-top">
                <span class="chapter-num-badge">ACCA APM</span>
                <span class="badge-pill badge-amber">🎙 Podcasts</span>
              </div>
              <h2 class="chapter-title" style="margin-top:10px;">Articles</h2>
              <p class="section-desc" style="font-size:0.83rem;">Official ACCA technical articles with 10-min Dan &amp; Denitta comedy podcasts + live update check.</p>
            </div>
            <div class="chapter-block-foot">
              <span>${artList.length} articles · ${audioReadyCount} podcasts</span>
              <strong style="color:var(--accent-deep);">Open Articles →</strong>
            </div>
          </article>
        `
        : '';

    const finaleEps = this.finalePlayer?.episodes || [];
    const finaleStats = this.finalePlayer?.getSpotlightStats() || { total: 12, ready: 12, watched: 0 };
    const finaleMatchHay = [
      'the finale sitcom 2 hour 10 min master series all models niche formulas exam questions archetypes flowchart who are you management accountant',
      ...finaleEps.flatMap((e) => [e.title, e.tagline, ...(e.models || []), ...(e.questionTypes || [])]),
    ]
      .join(' ')
      .toLowerCase();
    const finaleCard =
      !query || finaleMatchHay.includes(query)
        ? `
          <article class="chapter-block finale-block" id="openFinaleCard" tabindex="0" role="button" aria-label="Open The Finale 2-Hour Stickman Sitcom and Master Flowchart">
            <div>
              <div class="chapter-block-top">
                <span class="chapter-num-badge" style="background:var(--amber-soft);color:var(--amber);border-color:rgba(217,119,6,0.3);">★ THE FINALE</span>
                <span class="badge-pill badge-emerald">${finaleStats.ready}/${finaleStats.total} eps · ~2 hrs</span>
              </div>
              <h2 class="chapter-title" style="margin-top:10px;">The Finale</h2>
              <p class="section-desc" style="font-size:0.83rem;">12 × 10-min Dan &amp; Denitta Stickman Sitcom episodes covering every model, formula &amp; exam type + interactive "Who Are You?" APM Flowchart.</p>
            </div>
            <div class="chapter-block-foot">
              <span>${finaleStats.watched} watched</span>
              <div class="chapter-foot-actions">
                <button class="babi-chip" type="button" id="openFinaleFlowChip">🧭 Flowchart</button>
                <strong style="color:var(--accent-deep);">Open Finale →</strong>
              </div>
            </div>
          </article>
        `
        : '';

    grid.innerHTML = chaptersHtml + longbooksCard + articlesCard + finaleCard;

    grid.querySelectorAll('[data-open-ch]').forEach((card) => {
      const chNum = Number(card.dataset.openCh);
      const chObj = this.chapters.find((c) => c.chapter === chNum);
      const defaultKind = chObj?.babiPdfUrl ? 'babi' : 'study';
      const openHandler = () => {
        const savedPage = this.readProgress[`${chNum}-${defaultKind}`]?.page || 1;
        this._openChapterPdf(chObj, savedPage, defaultKind);
      };
      card.addEventListener('click', (e) => {
        if (e.target.closest('[data-ch-formulas]') || e.target.closest('[data-ch-podcast]')) return;
        openHandler();
      });
      card.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          openHandler();
        }
      });
    });

    grid.querySelectorAll('[data-ch-podcast]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const chNum = Number(btn.dataset.chPodcast);
        const chObj = this.chapters.find((c) => c.chapter === chNum);
        if (chObj) this._openChapterPdf(chObj, 1, 'podcast');
      });
    });

    grid.querySelectorAll('[data-ch-formulas]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const chNum = Number(btn.dataset.chFormulas);
        const chObj = this.chapters.find((c) => c.chapter === chNum);
        this._showChapterFormulasModal(chNum, chObj?.title || '');
      });
    });

    const lbCard = document.getElementById('openLongbooksCard');
    if (lbCard) {
      const openLb = () => {
        this.finalePlayer?.stopPlayback();
        document.getElementById('read-chapters-view').classList.add('hidden');
        document.getElementById('read-articles-view').classList.add('hidden');
        document.getElementById('read-finale-view')?.classList.add('hidden');
        document.getElementById('read-longbooks-view').classList.remove('hidden');
        window.scrollTo({ top: 0, behavior: 'smooth' });
      };
      lbCard.addEventListener('click', openLb);
      lbCard.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          openLb();
        }
      });
    }

    const artCard = document.getElementById('openArticlesCard');
    if (artCard) {
      const openArt = () => {
        this.finalePlayer?.stopPlayback();
        document.getElementById('read-chapters-view').classList.add('hidden');
        document.getElementById('read-longbooks-view').classList.add('hidden');
        document.getElementById('read-glance-view')?.classList.add('hidden');
        document.getElementById('read-finale-view')?.classList.add('hidden');
        document.getElementById('read-articles-view').classList.remove('hidden');
        document.getElementById('articlesListWrap').classList.remove('hidden');
        document.getElementById('articleDetailWrap').classList.add('hidden');
        this._renderArticles();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      };
      artCard.addEventListener('click', openArt);
      artCard.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          openArt();
        }
      });
    }

    const finCard = document.getElementById('openFinaleCard');
    if (finCard) {
      const openFin = () => this.finalePlayer?.openSeriesShelf('episodes');
      finCard.addEventListener('click', (e) => {
        if (e.target.closest('#openFinaleFlowChip')) return;
        openFin();
      });
      finCard.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          openFin();
        }
      });
    }
    document.getElementById('openFinaleFlowChip')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.finalePlayer?.openSeriesShelf('flowchart');
    });
  }

  _bindArticleEvents() {
    document.getElementById('articlesBackBtn')?.addEventListener('click', () => {
      this._stopArticleAudio();
      document.getElementById('read-articles-view').classList.add('hidden');
      document.getElementById('read-chapters-view').classList.remove('hidden');
      this._renderChapters();
    });

    document.getElementById('articleSearch')?.addEventListener('input', () => this._renderArticles());
    document.getElementById('articleSectionFilter')?.addEventListener('change', () => this._renderArticles());
    document.getElementById('checkAccaArticlesBtn')?.addEventListener('click', () => this._checkAccaForNewArticles());

    document.getElementById('articleDetailBackBtn')?.addEventListener('click', () => {
      this._stopArticleAudio();
      document.getElementById('articleDetailWrap').classList.add('hidden');
      document.getElementById('articlesListWrap').classList.remove('hidden');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });

    document.querySelectorAll('#articleContentToggle [data-article-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.articleViewTab = btn.dataset.articleTab || 'podcast';
        document.querySelectorAll('#articleContentToggle [data-article-tab]').forEach((b) => {
          b.classList.toggle('active', b === btn);
        });
        this._renderArticleBodyStage();
      });
    });

    document.getElementById('articlePlayBtn')?.addEventListener('click', () => this._toggleArticlePlay());
    document.getElementById('articleStopBtn')?.addEventListener('click', () => this._stopArticleAudio());
    document.getElementById('articleRewBtn')?.addEventListener('click', () => this._seekArticleRelative(-15));
    document.getElementById('articleFwdBtn')?.addEventListener('click', () => this._seekArticleRelative(15));
    document.getElementById('articlePrevBtn')?.addEventListener('click', () => this._stepArticle(-1));
    document.getElementById('articleNextBtn')?.addEventListener('click', () => this._stepArticle(1));
    document.getElementById('articleAudioSpeed')?.addEventListener('change', (e) => {
      const rate = parseFloat(e.target.value || '1');
      if (this.articleAudioEl) this.articleAudioEl.playbackRate = rate;
    });

    const seekBar = document.getElementById('articleSeekBar');
    if (seekBar) {
      seekBar.addEventListener('input', () => {
        this.articleSeekDragging = true;
        const art = this._currentArticle();
        if (!art) return;
        const dur = this._getArticleDurationSec(art);
        const frac = Number(seekBar.value) / 1000;
        document.getElementById('articleTimeCurrent').textContent = this._formatMmSs(frac * dur);
      });
      seekBar.addEventListener('change', () => {
        this.articleSeekDragging = false;
        const frac = Number(seekBar.value) / 1000;
        this._seekArticleToFraction(frac);
      });
    }
  }

  _currentArticle() {
    const list = this.accaData?.articles || [];
    return list[this.currentArticleIdx] || null;
  }

  _getArticleDurationSec(art) {
    if (this.articleAudioEl && Number.isFinite(this.articleAudioEl.duration) && this.articleAudioEl.duration > 0) {
      return this.articleAudioEl.duration;
    }
    return art?.durationSec || art?.estDurationSec || 600;
  }

  _renderArticles() {
    const grid = document.getElementById('articlesGrid');
    const statusBadge = document.getElementById('articlesSyncStatus');
    if (!grid) return;

    const articles = this.accaData?.articles || [];
    const videos = this.accaData?.videos || [];
    const audioCount = articles.filter((a) => Boolean(a.audioUrl)).length;
    if (statusBadge && !statusBadge.dataset.checked) {
      const dateStr = this.accaData?.lastModDate ? ` · ACCA ${this.accaData.lastModDate.slice(0, 10)}` : '';
      statusBadge.textContent = `${articles.length} articles · ${audioCount} MP3s${dateStr}`;
    }

    const q = (document.getElementById('articleSearch')?.value || '').trim().toLowerCase();
    const sec = document.getElementById('articleSectionFilter')?.value || 'all';

    if (sec === 'videos') {
      const filteredVids = videos.filter((v) => !q || `${v.title} ${v.description} ${v.sectionTitle}`.toLowerCase().includes(q));
      grid.innerHTML = filteredVids.length
        ? filteredVids
            .map(
              (v) => `
          <a class="chapter-block" href="${escapeHtml(v.url)}" target="_blank" rel="noopener" style="text-decoration:none;color:inherit;">
            <div>
              <div class="chapter-block-top">
                <span class="chapter-num-badge">VIDEO · ${escapeHtml(v.sectionCode)}</span>
                <span class="badge-pill badge-slate">YouTube</span>
              </div>
              <h2 class="chapter-title" style="margin-top:10px;">${escapeHtml(v.title)}</h2>
              <p class="section-desc" style="font-size:0.82rem;">${escapeHtml(v.description)}</p>
            </div>
            <div class="chapter-block-foot">
              <span>${escapeHtml(v.sectionTitle)}</span>
              <strong style="color:var(--accent-deep);">Watch ↗</strong>
            </div>
          </a>`
            )
            .join('')
        : `<div class="quiz-card">No topic explainer videos match your filter.</div>`;
      return;
    }

    const filtered = articles.filter((a) => {
      if (sec !== 'all' && a.sectionCode !== sec) return false;
      if (!q) return true;
      return `${a.title} ${a.blurb} ${a.sectionTitle}`.toLowerCase().includes(q);
    });

    if (!filtered.length) {
      grid.innerHTML = `<div class="quiz-card">No ACCA articles match your search.</div>`;
      return;
    }

    grid.innerHTML = filtered
      .map((a) => {
        const hasAudio = Boolean(a.audioUrl);
        const hasScript = Boolean(a.podcastTurns?.length);
        const durMin = Math.max(1, Math.round((a.durationSec || a.estDurationSec || 600) / 60));
        const badgeHtml = hasAudio
          ? `<span class="badge-pill badge-emerald">🎙 ${durMin} min MP3</span>`
          : hasScript
          ? `<span class="badge-pill badge-amber">📝 Script (~${durMin} min)</span>`
          : `<span class="badge-pill badge-slate">📄 Article</span>`;

        return `
        <article class="chapter-block" data-article-id="${escapeHtml(a.id)}" tabindex="0" role="button">
          <div>
            <div class="chapter-block-top">
              <span class="chapter-num-badge">ART ${String(a.index).padStart(2, '0')} · ${escapeHtml(a.sectionCode)}</span>
              ${badgeHtml}
            </div>
            <h2 class="chapter-title" style="margin-top:10px;">${escapeHtml(a.title)}</h2>
            <p class="section-desc" style="font-size:0.82rem;">${escapeHtml(a.blurb || a.sectionTitle)}</p>
          </div>
          <div class="chapter-block-foot">
            <span>${hasAudio ? 'Dan &amp; Denitta Podcast' : `${a.wordCount || 0} words`}</span>
            <strong style="color:var(--accent-deep);">${hasAudio || hasScript ? 'Listen / Read →' : 'Read →'}</strong>
          </div>
        </article>`;
      })
      .join('');

    grid.querySelectorAll('[data-article-id]').forEach((card) => {
      const open = () => {
        const idx = (this.accaData?.articles || []).findIndex((x) => x.id === card.dataset.articleId);
        if (idx >= 0) this._openArticleDetail(idx);
      };
      card.addEventListener('click', open);
      card.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          open();
        }
      });
    });
  }

  async _checkAccaForNewArticles() {
    const btn = document.getElementById('checkAccaArticlesBtn');
    const statusBadge = document.getElementById('articlesSyncStatus');
    const banner = document.getElementById('articlesCheckBanner');
    if (!btn || !statusBadge || !banner) return;

    btn.disabled = true;
    btn.textContent = 'Checking ACCA...';
    try {
      const resp = await fetch('./api/acca/check');
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`);

      statusBadge.dataset.checked = '1';
      if (data.newArticles?.length) {
        statusBadge.textContent = `${data.newArticles.length} NEW on ACCA!`;
        statusBadge.className = 'badge-pill badge-amber';
        banner.classList.remove('hidden');
        banner.innerHTML = `
          <div>
            <span class="eyebrow">New Articles Detected on ACCA Global</span>
            <strong>${data.newArticles.length} new article(s) found (${escapeHtml(data.remoteLastModDate?.slice(0, 10) || '')})</strong>
            <div style="margin-top:6px;display:flex;flex-direction:column;gap:4px;">
              ${data.newArticles
                .map((n) => `<a href="${escapeHtml(n.url)}" target="_blank" rel="noopener">${escapeHtml(n.title)} ↗</a>`)
                .join('')}
            </div>
          </div>`;
      } else {
        statusBadge.textContent = `Up to date · ${data.remoteCount} on ACCA`;
        statusBadge.className = 'badge-pill badge-emerald';
        banner.classList.remove('hidden');
        banner.innerHTML = `
          <div>
            <span class="eyebrow">Checked Live Just Now</span>
            <strong>All ${data.remoteCount} ACCA APM technical articles are already in StudyStation</strong>
            <span class="badge-pill badge-slate" style="margin-left:8px;">ACCA updated: ${escapeHtml((data.remoteLastModDate || '').slice(0, 10) || 'Unknown')}</span>
          </div>`;
      }
    } catch (err) {
      statusBadge.dataset.checked = '1';
      statusBadge.textContent = 'Live check needs local server';
      statusBadge.className = 'badge-pill badge-slate';
      banner.classList.remove('hidden');
      banner.innerHTML = `
        <div>
          <span class="eyebrow">Static Mode Notice</span>
          <strong>Live ACCA scraping requires running StudyStation locally (<code>npm start</code>) due to browser CORS</strong>
          <p class="section-desc" style="margin-top:4px;font-size:0.82rem;">(${escapeHtml(err.message)}) — You can still open the <a href="https://www.accaglobal.com/gb/en/student/exam-support-resources/professional-exams-study-resources/p5/technical-articles.html" target="_blank" rel="noopener">live ACCA APM Articles page ↗</a> anytime.</p>
        </div>`;
    } finally {
      btn.disabled = false;
      btn.textContent = 'Check for New Articles';
    }
  }

  _openArticleDetail(idx) {
    const list = this.accaData?.articles || [];
    if (idx < 0 || idx >= list.length) return;
    this._stopAudio();
    this._stopArticleAudio();
    this.currentArticleIdx = idx;
    const art = list[idx];

    document.getElementById('articlesListWrap').classList.add('hidden');
    document.getElementById('articleDetailWrap').classList.remove('hidden');

    document.getElementById('articleDetailTitle').textContent = art.title;
    document.getElementById('articleDetailMeta').textContent = `${art.sectionTitle} · ${art.podcastWords || art.wordCount || 0} words`;
    document.getElementById('articleOriginalLink').href = art.url;

    const dlBtn = document.getElementById('articleDownloadMp3');
    if (art.audioUrl) {
      dlBtn.href = art.audioUrl;
      dlBtn.download = `${art.id}-dan-denitta.mp3`;
      dlBtn.classList.remove('hidden');
    } else {
      dlBtn.classList.add('hidden');
    }

    const totalSec = art.durationSec || art.estDurationSec || 600;
    document.getElementById('articleTimeCurrent').textContent = '0:00';
    document.getElementById('articleTimeTotal').textContent = this._formatMmSs(totalSec);
    document.getElementById('articleSeekBar').value = '0';
    document.getElementById('articleAudioStatus').textContent = art.audioUrl
      ? 'Pre-generated Dan & Denitta MP3 ready — tap Play.'
      : 'Script ready — tap Play for live voice playback.';

    this.articleViewTab = art.podcastTurns?.length ? 'podcast' : 'article';
    document.querySelectorAll('#articleContentToggle [data-article-tab]').forEach((b) => {
      b.classList.toggle('active', b.dataset.articleTab === this.articleViewTab);
    });
    this._renderArticleBodyStage();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  _renderArticleBodyStage() {
    const stage = document.getElementById('articleBodyStage');
    const art = this._currentArticle();
    if (!stage || !art) return;

    if (this.articleViewTab === 'article') {
      stage.innerHTML = `<div class="article-full-body">${formatSimpleMarkdown(art.content || art.blurb || 'Article text unavailable.')}</div>`;
      return;
    }

    const turns = art.podcastTurns || [];
    if (!turns.length) {
      stage.innerHTML = `<p class="section-desc">No podcast script generated for this article yet.</p>`;
      return;
    }

    stage.innerHTML = turns
      .map((t, i) => {
        const spClass = t.speaker.toLowerCase() === 'denitta' ? 'denitta' : 'dan';
        const activeCls = i === this.articleAudioActiveCue ? 'is-active' : '';
        return `
        <div class="podcast-turn ${activeCls}" data-turn-idx="${i}">
          <span class="podcast-speaker-pill ${spClass}">${escapeHtml(t.speaker)}</span>
          <div class="podcast-turn-text">${escapeHtml(t.text)}</div>
        </div>`;
      })
      .join('');

    stage.querySelectorAll('[data-turn-idx]').forEach((el) => {
      el.addEventListener('click', () => {
        const turnIdx = Number(el.dataset.turnIdx);
        const cue = art.podcastCues?.[turnIdx];
        if (cue) this._seekArticleToFraction(cue.startFraction, true);
      });
    });
  }

  _toggleArticlePlay() {
    const art = this._currentArticle();
    if (!art) return;
    const playBtn = document.getElementById('articlePlayBtn');
    const statusEl = document.getElementById('articleAudioStatus');

    if (this.articleAudioMode === 'playing' && this.articleAudioEl) {
      this.articleAudioEl.pause();
      this.articleAudioMode = 'paused';
      playBtn.textContent = '▶';
      statusEl.textContent = 'Paused.';
      return;
    }

    if (this.articleAudioMode === 'paused' && this.articleAudioEl && this.articleAudioEl.src) {
      const rate = parseFloat(document.getElementById('articleAudioSpeed')?.value || '1');
      this.articleAudioEl.playbackRate = rate;
      this.articleAudioEl.play().catch(() => {});
      this.articleAudioMode = 'playing';
      playBtn.textContent = '⏸';
      statusEl.textContent = `Playing Dan & Denitta (${rate}×)`;
      return;
    }

    if (this.articleAudioMode === 'speech') {
      if ('speechSynthesis' in window) window.speechSynthesis.cancel();
      this.articleAudioMode = 'speech-paused';
      playBtn.textContent = '▶';
      statusEl.textContent = 'Paused browser speech.';
      return;
    }

    this._startArticlePlayback(this.articleAudioMode === 'speech-paused' ? this.articleSpeechCueIdx : 0);
  }

  _startArticlePlayback(startTurnIdx = 0) {
    const art = this._currentArticle();
    if (!art) return;
    if (typeof this._stopChapterPodcast === 'function') this._stopChapterPodcast();
    const playBtn = document.getElementById('articlePlayBtn');
    const statusEl = document.getElementById('articleAudioStatus');
    const rate = parseFloat(document.getElementById('articleAudioSpeed')?.value || '1');

    if (art.audioUrl && this.articleAudioEl) {
      const targetUrl = new URL(art.audioUrl, window.location.href).href;
      if (this.articleAudioEl.src !== targetUrl) {
        this.articleAudioEl.src = art.audioUrl;
      }
      const seekFrac = art.podcastCues?.[startTurnIdx]?.startFraction || 0;
      const applySeek = () => {
        const dur = this._getArticleDurationSec(art);
        this.articleAudioEl.currentTime =
          seekFrac > 0 && Number.isFinite(dur) && dur > 0 ? seekFrac * dur : 0;
        this.articleAudioEl.playbackRate = rate;
        this.articleAudioEl.play().then(() => {
          this.articleAudioMode = 'playing';
          playBtn.textContent = '⏸';
          statusEl.textContent = `Playing Dan & Denitta (${rate}×)`;
        }).catch((err) => {
          statusEl.textContent = `Audio error: ${err.message}`;
        });
      };

      if (this.articleAudioEl.readyState >= 1) {
        applySeek();
      } else {
        statusEl.textContent = 'Loading MP3...';
        this.articleAudioEl.addEventListener('loadedmetadata', applySeek, { once: true });
        this.articleAudioEl.load();
      }
      return;
    }

    this._playArticleSpeechFallback(art, startTurnIdx);
  }

  _playArticleSpeechFallback(art, startIdx = 0) {
    const turns = art.podcastTurns || [];
    const statusEl = document.getElementById('articleAudioStatus');
    const playBtn = document.getElementById('articlePlayBtn');
    if (!turns.length || !('speechSynthesis' in window)) {
      statusEl.textContent = 'No MP3 or browser speech available for this article yet.';
      return;
    }

    window.speechSynthesis.cancel();
    this.articleAudioMode = 'speech';
    playBtn.textContent = '⏸';
    const rate = parseFloat(document.getElementById('articleAudioSpeed')?.value || '1');

    const speakTurn = (idx) => {
      if (this.articleAudioMode !== 'speech' || idx >= turns.length) {
        if (idx >= turns.length) this._stopArticleAudio();
        return;
      }
      this.articleSpeechCueIdx = idx;
      this._highlightArticleCue(idx);
      const t = turns[idx];
      statusEl.textContent = `Browser voice · ${t.speaker} (${idx + 1}/${turns.length})`;
      const utter = new SpeechSynthesisUtterance(`${t.text}`);
      utter.rate = rate;
      utter.pitch = t.speaker === 'Denitta' ? 1.12 : 0.94;
      utter.onend = () => {
        if (this.articleAudioMode === 'speech') speakTurn(idx + 1);
      };
      window.speechSynthesis.speak(utter);
    };

    speakTurn(startIdx);
  }

  _stopArticleAudio() {
    if (this.articleAudioEl) {
      this.articleAudioEl.pause();
      try {
        this.articleAudioEl.currentTime = 0;
      } catch {}
    }
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    this.articleAudioMode = 'idle';
    this.articleAudioActiveCue = -1;
    const playBtn = document.getElementById('articlePlayBtn');
    if (playBtn) playBtn.textContent = '▶';
    this._highlightArticleCue(-1);
    const bar = document.getElementById('articleSeekBar');
    if (bar) bar.value = '0';
    const curEl = document.getElementById('articleTimeCurrent');
    if (curEl) curEl.textContent = '0:00';
  }

  _onArticleAudioEnded() {
    this.articleAudioMode = 'idle';
    const playBtn = document.getElementById('articlePlayBtn');
    if (playBtn) playBtn.textContent = '▶';
    const statusEl = document.getElementById('articleAudioStatus');
    if (statusEl) statusEl.textContent = 'Episode finished!';
  }

  _onArticleAudioError() {
    const art = this._currentArticle();
    if (!art || this.articleAudioMode === 'idle') return;
    this._playArticleSpeechFallback(art, 0);
  }

  _syncArticleAudioProgress() {
    const art = this._currentArticle();
    if (!art || !this.articleAudioEl) return;
    const dur = this._getArticleDurationSec(art);
    const cur = this.articleAudioEl.currentTime || 0;
    if (!this.articleSeekDragging) {
      const curEl = document.getElementById('articleTimeCurrent');
      const totEl = document.getElementById('articleTimeTotal');
      const bar = document.getElementById('articleSeekBar');
      if (curEl) curEl.textContent = this._formatMmSs(cur);
      if (totEl) totEl.textContent = this._formatMmSs(dur);
      if (bar) bar.value = String(Math.round((cur / Math.max(1, dur)) * 1000));
    }
    const frac = cur / Math.max(1, dur);
    const cues = art.podcastCues || [];
    let cueIdx = cues.length - 1;
    for (let i = 0; i < cues.length; i++) {
      if (frac <= cues[i].endFraction) {
        cueIdx = i;
        break;
      }
    }
    this._highlightArticleCue(cueIdx);
  }

  _highlightArticleCue(idx) {
    if (idx === this.articleAudioActiveCue) return;
    this.articleAudioActiveCue = idx;
    const stage = document.getElementById('articleBodyStage');
    if (!stage || this.articleViewTab !== 'podcast') return;
    const items = stage.querySelectorAll('.podcast-turn');
    items.forEach((el, i) => el.classList.toggle('is-active', i === idx));
    if (idx >= 0 && items[idx]) {
      items[idx].scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }

  _seekArticleToFraction(frac, autoStart = false) {
    const art = this._currentArticle();
    if (!art) return;
    const f = Math.max(0, Math.min(0.995, frac));
    const cues = art.podcastCues || [];
    let cueIdx = 0;
    for (let i = 0; i < cues.length; i++) {
      if (f <= cues[i].endFraction) {
        cueIdx = i;
        break;
      }
    }

    if (art.audioUrl && this.articleAudioEl && (this.articleAudioMode === 'playing' || this.articleAudioMode === 'paused' || this.articleAudioEl.readyState >= 1)) {
      const dur = this._getArticleDurationSec(art);
      this.articleAudioEl.currentTime = f * dur;
      this._syncArticleAudioProgress();
      if (autoStart && this.articleAudioMode !== 'playing') {
        this._toggleArticlePlay();
      }
      return;
    }
    this._startArticlePlayback(cueIdx);
  }

  _seekArticleRelative(deltaSec) {
    const art = this._currentArticle();
    if (!art || !this.articleAudioEl) return;
    const dur = this._getArticleDurationSec(art);
    if (this.articleAudioMode === 'playing' || this.articleAudioMode === 'paused') {
      this.articleAudioEl.currentTime = Math.max(0, Math.min(dur - 0.5, (this.articleAudioEl.currentTime || 0) + deltaSec));
      this._syncArticleAudioProgress();
    }
  }

  _stepArticle(delta) {
    const list = this.accaData?.articles || [];
    if (!list.length) return;
    const nextIdx = (this.currentArticleIdx + delta + list.length) % list.length;
    this._openArticleDetail(nextIdx);
  }

  _renderLongbooks() {
    const grid = document.getElementById('longbooksGrid');
    const booksHtml = LONGBOOKS.map(
      (lb) => `
      <article class="chapter-block" data-longbook-id="${lb.id}" tabindex="0" role="button">
        <div>
          <div class="chapter-block-top">
            <span class="chapter-num-badge">${escapeHtml(lb.tag)}</span>
          </div>
          <h2 class="chapter-title" style="margin-top:10px;">${escapeHtml(lb.title)}</h2>
          <p class="section-desc" style="font-size:0.83rem;">${escapeHtml(lb.meta)}</p>
        </div>
        <div class="chapter-block-foot">
          <span>Full PDF</span>
          <strong style="color:var(--accent-deep);">Read →</strong>
        </div>
      </article>`
    ).join('');

    const glanceCard = `
      <article class="chapter-block glance-gold-card" id="openGlanceCard" tabindex="0" role="button" aria-label="Open Glance Revision Vault">
        <div>
          <div class="chapter-block-top">
            <span class="chapter-num-badge glance-gold-badge">★ GLANCE</span>
            <span class="badge-pill badge-amber">${GLANCE_DOCS.length} Files</span>
          </div>
          <h2 class="chapter-title" style="margin-top:10px;">Glance</h2>
          <p class="section-desc" style="font-size:0.83rem;">Exam-morning revision pack: Examiner's Notes, Long-Answer Playbook, Key Terms &amp; Master Formula Excel workbook.</p>
        </div>
        <div class="chapter-block-foot">
          <span>3 PDFs + Excel Sheet</span>
          <strong style="color:#B45309;">Open Glance →</strong>
        </div>
      </article>`;

    grid.innerHTML = booksHtml + glanceCard;

    grid.querySelectorAll('[data-longbook-id]').forEach((card) => {
      const openFn = () => {
        const lb = LONGBOOKS.find((x) => x.id === card.dataset.longbookId);
        if (lb) this._openLongbookPdf(lb);
      };
      card.addEventListener('click', openFn);
      card.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          openFn();
        }
      });
    });

    const gCard = document.getElementById('openGlanceCard');
    if (gCard) {
      gCard.addEventListener('click', () => this._openGlance());
      gCard.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          this._openGlance();
        }
      });
    }
  }

  _openGlance() {
    this.finalePlayer?.stopPlayback();
    document.getElementById('read-chapters-view')?.classList.add('hidden');
    document.getElementById('read-longbooks-view')?.classList.add('hidden');
    document.getElementById('read-articles-view')?.classList.add('hidden');
    document.getElementById('read-finale-view')?.classList.add('hidden');
    document.getElementById('read-pdf-view')?.classList.add('hidden');
    document.getElementById('read-glance-view')?.classList.remove('hidden');
    document.getElementById('glanceShelfWrap')?.classList.remove('hidden');
    document.getElementById('glanceExcelWrap')?.classList.add('hidden');
    this._renderGlance();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  _renderGlance() {
    const grid = document.getElementById('glanceGrid');
    if (!grid) return;
    grid.innerHTML = GLANCE_DOCS.map((doc) => `
      <article class="chapter-block ${doc.kind === 'excel' ? 'glance-gold-card' : ''}" data-glance-id="${doc.id}" tabindex="0" role="button">
        <div>
          <div class="chapter-block-top">
            <span class="chapter-num-badge ${doc.kind === 'excel' ? 'glance-gold-badge' : ''}">${escapeHtml(doc.tag)}</span>
            <span class="badge-pill ${doc.kind === 'excel' ? 'badge-amber' : 'badge-emerald'}">${doc.kind === 'excel' ? '.XLSX' : 'PDF'}</span>
          </div>
          <h2 class="chapter-title" style="margin-top:10px;">${escapeHtml(doc.title)}</h2>
          <p class="section-desc" style="font-size:0.83rem;">${escapeHtml(doc.meta)}</p>
        </div>
        <div class="chapter-block-foot">
          <a href="${encodeURI(doc.url)}" target="_blank" rel="noopener" class="babi-chip" onclick="event.stopPropagation()">${doc.kind === 'excel' ? '⬇ Download' : 'Open Raw ↗'}</a>
          <strong style="color:var(--accent-deep);">${doc.kind === 'excel' ? 'View Sheet →' : 'Read →'}</strong>
        </div>
      </article>
    `).join('');

    grid.querySelectorAll('[data-glance-id]').forEach((card) => {
      const openDoc = () => {
        const doc = GLANCE_DOCS.find((d) => d.id === card.dataset.glanceId);
        if (!doc) return;
        if (doc.kind === 'excel') this._openGlanceExcel();
        else this._openGlancePdf(doc);
      };
      card.addEventListener('click', openDoc);
      card.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          openDoc();
        }
      });
    });
  }

  _openGlancePdf(doc) {
    this._stopChapterPodcast();
    this.currentChapterObj = null;
    this.currentDocKind = 'glance';
    this.openedFromLongbooks = false;
    this.openedFromGlance = true;

    document.getElementById('read-glance-view')?.classList.add('hidden');
    document.getElementById('read-pdf-view').classList.remove('hidden');
    document.getElementById('chapterPodcastView')?.classList.add('hidden');
    document.getElementById('pdfControlsBar')?.classList.remove('hidden');
    document.getElementById('pdfPagesContainer')?.classList.remove('hidden');
    document.getElementById('pdfExternalLink')?.classList.remove('hidden');
    document.getElementById('pdfBackLabel').textContent = 'Glance';
    document.getElementById('pdfDocTitle').textContent = doc.title;
    document.getElementById('pdfExternalLink').href = encodeURI(doc.url);
    document.getElementById('pdfDocSourceToggle').classList.add('hidden');
    document.getElementById('pdfChapterFormulasBtn').classList.add('hidden');

    this.lastReaderPage = null;
    this.reader.load(doc.url, 1);
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  _openGlanceExcel() {
    document.getElementById('glanceShelfWrap')?.classList.add('hidden');
    document.getElementById('glanceExcelWrap')?.classList.remove('hidden');
    const tabsEl = document.getElementById('glanceExcelTabs');
    const sheets = this.glanceExcelData?.sheets || [];
    if (tabsEl) {
      tabsEl.innerHTML = sheets
        .map((s, idx) => `<button type="button" data-excel-sheet="${idx}" class="${idx === this.glanceActiveSheetIdx ? 'active' : ''}">${escapeHtml(s.name)} (${s.rows.length})</button>`)
        .join('');
      tabsEl.querySelectorAll('[data-excel-sheet]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.glanceActiveSheetIdx = Number(btn.dataset.excelSheet || 0);
          tabsEl.querySelectorAll('[data-excel-sheet]').forEach((b) => b.classList.toggle('active', b === btn));
          this._renderGlanceExcelSheet();
        });
      });
    }
    this._renderGlanceExcelSheet();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  _renderGlanceExcelSheet() {
    const wrap = document.getElementById('glanceExcelTableWrap');
    const meta = document.getElementById('glanceExcelMeta');
    if (!wrap) return;
    const sheets = this.glanceExcelData?.sheets || [];
    const sheet = sheets[this.glanceActiveSheetIdx];
    if (!sheet) {
      wrap.innerHTML = '<div style="padding:18px;">Workbook data not available. Use Download .xlsx above.</div>';
      return;
    }
    const q = (document.getElementById('glanceExcelSearch')?.value || '').trim().toLowerCase();
    const rows = (sheet.rows || []).filter((r) => !q || r.cells.join(' ').toLowerCase().includes(q));
    if (meta) {
      meta.textContent = `${sheet.name} · ${rows.length} of ${sheet.rows.length} rows`;
    }
    const bodyHtml = rows
      .map((r, idx) => {
        const nonEmpty = r.cells.filter(Boolean).length;
        const rowCls = idx === 0 || (r.bold && nonEmpty >= 2) ? 'glance-excel-row-hdr' : (nonEmpty === 1 && r.bold ? 'glance-excel-row-sec' : '');
        return `<tr class="${rowCls}">${r.cells.map((c) => `<td>${escapeHtml(c)}</td>`).join('')}</tr>`;
      })
      .join('');
    wrap.innerHTML = `<table class="glance-excel-table"><tbody>${bodyHtml || '<tr><td>No matching rows.</td></tr>'}</tbody></table>`;
  }

  _openLongbookPdf(lb) {
    this._stopChapterPodcast();
    this.currentChapterObj = null;
    this.currentDocKind = 'longbook';
    this.openedFromLongbooks = true;
    this.openedFromGlance = false;

    document.getElementById('read-longbooks-view').classList.add('hidden');
    document.getElementById('read-glance-view')?.classList.add('hidden');
    document.getElementById('read-pdf-view').classList.remove('hidden');
    document.getElementById('chapterPodcastView')?.classList.add('hidden');
    document.getElementById('pdfControlsBar')?.classList.remove('hidden');
    document.getElementById('pdfPagesContainer')?.classList.remove('hidden');
    document.getElementById('pdfExternalLink')?.classList.remove('hidden');
    document.getElementById('pdfBackLabel').textContent = 'Longbooks';
    document.getElementById('pdfDocTitle').textContent = lb.title;
    document.getElementById('pdfExternalLink').href = encodeURI(lb.url);
    document.getElementById('pdfDocSourceToggle').classList.add('hidden');
    document.getElementById('pdfChapterFormulasBtn').classList.add('hidden');

    this.lastReaderPage = null;
    this.reader.load(lb.url, 1);
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  _openChapterPdf(chapterObj, page = 1, kind = 'babi') {
    this.currentChapterObj = chapterObj;
    this.openedFromLongbooks = false;
    this.openedFromGlance = false;

    const chPod = this.chapterPodcasts.find((p) => p.chapter === chapterObj.chapter);

    if (kind === 'podcast' && chPod) {
      this.currentDocKind = 'podcast';
    } else if (kind === 'babi' && chapterObj.babiPdfUrl) {
      this.currentDocKind = 'babi';
    } else if (kind === 'pocket' && chapterObj.pocketPdfUrl) {
      this.currentDocKind = 'pocket';
    } else {
      this.currentDocKind = 'study';
    }

    const targetUrl =
      this.currentDocKind === 'babi'
        ? chapterObj.babiPdfUrl
        : this.currentDocKind === 'pocket'
        ? chapterObj.pocketPdfUrl
        : chapterObj.pdfUrl;

    document.getElementById('read-chapters-view').classList.add('hidden');
    document.getElementById('read-longbooks-view').classList.add('hidden');
    document.getElementById('read-glance-view')?.classList.add('hidden');
    document.getElementById('read-articles-view')?.classList.add('hidden');
    document.getElementById('read-finale-view')?.classList.add('hidden');
    this.finalePlayer?.stopPlayback();
    document.getElementById('read-pdf-view').classList.remove('hidden');
    document.getElementById('pdfBackLabel').textContent = 'Chapters';

    document.getElementById('pdfDocTitle').textContent = `Ch ${chapterObj.chapter}: ${chapterObj.title}`;
    if (targetUrl) document.getElementById('pdfExternalLink').href = encodeURI(targetUrl);

    const toggleWrap = document.getElementById('pdfDocSourceToggle');
    const availableCount = [chapterObj.babiPdfUrl, chapterObj.pocketPdfUrl, chapterObj.pdfUrl, chPod].filter(Boolean).length;
    if (availableCount > 1) {
      toggleWrap.classList.remove('hidden');
      toggleWrap.querySelectorAll('button').forEach((b) => {
        const k = b.dataset.docKind;
        const hasUrl =
          k === 'babi'
            ? Boolean(chapterObj.babiPdfUrl)
            : k === 'pocket'
            ? Boolean(chapterObj.pocketPdfUrl)
            : k === 'podcast'
            ? Boolean(chPod)
            : Boolean(chapterObj.pdfUrl);
        b.classList.toggle('hidden', !hasUrl);
        b.classList.toggle('active', k === this.currentDocKind);
      });
    } else {
      toggleWrap.classList.add('hidden');
    }

    const chFormulas = this.formulasData.formulas.filter((f) => f.chapter === chapterObj.chapter);
    const fBtn = document.getElementById('pdfChapterFormulasBtn');
    if (chFormulas.length) {
      fBtn.classList.remove('hidden');
      fBtn.querySelector('span').textContent = `Formulas (${chFormulas.length})`;
    } else {
      fBtn.classList.add('hidden');
    }

    this._renderStarterChips();
    this.lastReaderPage = null;

    if (this.currentDocKind === 'podcast' && chPod) {
      this.reader.destroy();
      document.getElementById('pdfControlsBar')?.classList.add('hidden');
      document.getElementById('pdfLoading')?.classList.add('hidden');
      document.getElementById('pdfError')?.classList.add('hidden');
      document.getElementById('pdfPagesContainer')?.classList.add('hidden');
      document.getElementById('pdfExternalLink')?.classList.add('hidden');
      document.getElementById('chapterPodcastView')?.classList.remove('hidden');
      document.getElementById('pdfDocMeta').textContent = chPod.videoUrl
        ? `Stickman Explainer Video · ~${Math.max(1, Math.round((chPod.durationSec || 180) / 60))} min`
        : `Kaplan Pocket Notes · ~${Math.max(1, Math.round((chPod.durationSec || 180) / 60))} min Podcast`;
      this._renderChapterPodcast(chPod);
      window.scrollTo({ top: 0, behavior: 'instant' });
      return;
    }

    this._stopChapterPodcast();
    document.getElementById('chapterPodcastView')?.classList.add('hidden');
    document.getElementById('pdfControlsBar')?.classList.remove('hidden');
    document.getElementById('pdfPagesContainer')?.classList.remove('hidden');
    document.getElementById('pdfExternalLink')?.classList.remove('hidden');
    this.reader.load(targetUrl, page);
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  _bindChapterPodcastEvents() {
    document.getElementById('chPodPlayBtn')?.addEventListener('click', () => this._toggleChPodPlay());
    document.getElementById('chPodStopBtn')?.addEventListener('click', () => this._stopChapterPodcast());
    document.getElementById('chPodRewBtn')?.addEventListener('click', () => this._seekChPodRelative(-10));
    document.getElementById('chPodFwdBtn')?.addEventListener('click', () => this._seekChPodRelative(10));
    document.getElementById('chPodSpeed')?.addEventListener('change', (e) => {
      const rate = parseFloat(e.target.value || '1');
      if (this.chPodAudioEl) this.chPodAudioEl.playbackRate = rate;
      if (this.chPodVideoEl) this.chPodVideoEl.playbackRate = rate;
    });

    this.chPodVideoEl = document.getElementById('chPodVideoEl');
    if (this.chPodVideoEl) {
      this.chPodVideoEl.addEventListener('play', () => {
        this._stopAudio();
        this._stopArticleAudio();
        if (this.chPodAudioEl && !this.chPodAudioEl.paused) this.chPodAudioEl.pause();
        const rate = parseFloat(document.getElementById('chPodSpeed')?.value || '1');
        this.chPodVideoEl.playbackRate = rate;
        this.chPodMode = 'playing';
      });
      this.chPodVideoEl.addEventListener('pause', () => {
        if (this.chPodMode === 'playing' && !this.chPodVideoEl.ended) {
          this.chPodMode = 'paused';
        }
      });
      this.chPodVideoEl.addEventListener('timeupdate', () => this._syncChPodProgress());
      this.chPodVideoEl.addEventListener('loadedmetadata', () => this._syncChPodProgress());
      this.chPodVideoEl.addEventListener('ended', () => this._onChPodEnded());
    }

    const bar = document.getElementById('chPodSeek');
    if (bar) {
      bar.addEventListener('input', () => {
        this.chPodSeekDragging = true;
        const chPod = this._currentChapterPodcast();
        const dur = this._getChPodDurationSec(chPod);
        const frac = Number(bar.value) / 1000;
        document.getElementById('chPodTimeCur').textContent = this._formatMmSs(frac * dur);
      });
      bar.addEventListener('change', () => {
        this.chPodSeekDragging = false;
        this._seekChPodToFraction(Number(bar.value) / 1000);
      });
    }
  }

  _currentChapterPodcast() {
    if (!this.currentChapterObj) return null;
    return this.chapterPodcasts.find((p) => p.chapter === this.currentChapterObj.chapter) || null;
  }

  _getChPodDurationSec(chPod) {
    if (chPod?.videoUrl && this.chPodVideoEl && Number.isFinite(this.chPodVideoEl.duration) && this.chPodVideoEl.duration > 0) {
      return this.chPodVideoEl.duration;
    }
    if (this.chPodAudioEl && Number.isFinite(this.chPodAudioEl.duration) && this.chPodAudioEl.duration > 0) {
      return this.chPodAudioEl.duration;
    }
    return chPod?.durationSec || 180;
  }

  _renderChapterPodcast(chPod) {
    this._stopAudio();
    this._stopArticleAudio();
    this._stopChapterPodcast();
    this.finalePlayer?.stopPlayback();

    const isVideo = Boolean(chPod.videoUrl && this.chPodVideoEl);
    document.getElementById('chPodEyebrow').textContent = isVideo
      ? 'Kaplan Pocket Notes · Stickman Video Explainer (Gemini TTS)'
      : 'Kaplan Pocket Notes · 3-Min Revision Podcast';
    document.getElementById('chPodTitle').textContent = `Ch ${chPod.chapter}: ${chPod.title}`;
    document.getElementById('chPodTimeCur').textContent = '0:00';
    document.getElementById('chPodTimeTot').textContent = this._formatMmSs(chPod.durationSec || 180);
    document.getElementById('chPodSeek').value = '0';

    const videoWrap = document.getElementById('chPodVideoWrap');
    const audioControls = document.getElementById('chPodAudioControls');
    if (isVideo) {
      videoWrap?.classList.remove('hidden');
      audioControls?.classList.add('hidden');
      const targetUrl = new URL(chPod.videoUrl, window.location.href).href;
      if (this.chPodVideoEl.src !== targetUrl) {
        this.chPodVideoEl.src = chPod.videoUrl;
        this.chPodVideoEl.load();
      }
      document.getElementById('chPodStatus').textContent =
        'Stickman explainer video with Gemini multi-speaker TTS — press Play or tap any transcript block below to jump.';
    } else {
      videoWrap?.classList.add('hidden');
      audioControls?.classList.remove('hidden');
      document.getElementById('chPodStatus').textContent = chPod.audioUrl
        ? 'Ready — tap Play to listen to Dan & Denitta (3-minute KapPok briefing).'
        : 'Transcript ready.';
    }

    const dl = document.getElementById('chPodDownload');
    if (isVideo) {
      dl.href = chPod.videoUrl;
      dl.download = `StudyStation-Ch${String(chPod.chapter).padStart(2, '0')}-Stickman.mp4`;
      dl.textContent = '⬇ MP4';
      dl.classList.remove('hidden');
    } else if (chPod.audioUrl) {
      dl.href = chPod.audioUrl;
      dl.download = `StudyStation-Ch${String(chPod.chapter).padStart(2, '0')}-Podcast.mp3`;
      dl.textContent = '⬇ MP3';
      dl.classList.remove('hidden');
    } else {
      dl.classList.add('hidden');
    }

    const badge = document.getElementById('chPodMetaBadge');
    if (badge) {
      badge.textContent = `${chPod.podcastWords || 0} words · ${this._formatMmSs(chPod.durationSec || 180)}`;
    }

    const body = document.getElementById('chPodTranscriptBody');
    const turns = chPod.turns || [];
    body.innerHTML = turns
      .map((t, idx) => {
        const spCls = t.speaker.toLowerCase() === 'denitta' ? 'denitta' : 'dan';
        return `
        <article class="ch-pod-turn ${spCls}" data-chpod-turn="${idx}">
          <span class="podcast-speaker-pill ${spCls}">${escapeHtml(t.speaker)}</span>
          <div class="ch-pod-turn-text">${escapeHtml(t.text)}</div>
        </article>`;
      })
      .join('');

    body.querySelectorAll('[data-chpod-turn]').forEach((el) => {
      el.addEventListener('click', () => {
        const idx = Number(el.dataset.chpodTurn);
        const cue = chPod.cues?.[idx];
        if (cue) this._seekChPodToFraction(cue.startFraction, true);
      });
    });
  }

  _toggleChPodPlay() {
    const chPod = this._currentChapterPodcast();
    if (!chPod || !this.chPodAudioEl) return;
    const playBtn = document.getElementById('chPodPlayBtn');
    const statusEl = document.getElementById('chPodStatus');
    const rate = parseFloat(document.getElementById('chPodSpeed')?.value || '1');

    if (this.chPodMode === 'playing') {
      this.chPodAudioEl.pause();
      this.chPodMode = 'paused';
      playBtn.textContent = '▶';
      statusEl.textContent = 'Paused.';
      return;
    }

    if (this.chPodMode === 'paused' && this.chPodAudioEl.src) {
      this.chPodAudioEl.playbackRate = rate;
      this.chPodAudioEl.play().catch(() => {});
      this.chPodMode = 'playing';
      playBtn.textContent = '⏸';
      statusEl.textContent = `Playing Chapter ${chPod.chapter} Podcast (${rate}×)`;
      return;
    }

    this._startChPodPlayback(0);
  }

  _startChPodPlayback(startTurnIdx = 0) {
    const chPod = this._currentChapterPodcast();
    if (!chPod || !chPod.audioUrl || !this.chPodAudioEl) return;
    this._stopAudio();
    this._stopArticleAudio();

    const playBtn = document.getElementById('chPodPlayBtn');
    const statusEl = document.getElementById('chPodStatus');
    const rate = parseFloat(document.getElementById('chPodSpeed')?.value || '1');
    const targetUrl = new URL(chPod.audioUrl, window.location.href).href;
    if (this.chPodAudioEl.src !== targetUrl) {
      this.chPodAudioEl.src = chPod.audioUrl;
    }

    const seekFrac = chPod.cues?.[startTurnIdx]?.startFraction || 0;
    const applySeek = () => {
      const dur = this._getChPodDurationSec(chPod);
      this.chPodAudioEl.currentTime = seekFrac > 0 && Number.isFinite(dur) && dur > 0 ? seekFrac * dur : 0;
      this.chPodAudioEl.playbackRate = rate;
      this.chPodAudioEl.play().then(() => {
        this.chPodMode = 'playing';
        playBtn.textContent = '⏸';
        statusEl.textContent = `Playing Chapter ${chPod.chapter} Podcast (${rate}×)`;
      }).catch((err) => {
        statusEl.textContent = `Audio error: ${err.message}`;
      });
    };

    if (this.chPodAudioEl.readyState >= 1) {
      applySeek();
    } else {
      statusEl.textContent = 'Loading MP3...';
      this.chPodAudioEl.addEventListener('loadedmetadata', applySeek, { once: true });
      this.chPodAudioEl.load();
    }
  }

  _stopChapterPodcast() {
    if (this.chPodVideoEl) {
      this.chPodVideoEl.pause();
      try {
        this.chPodVideoEl.currentTime = 0;
      } catch {}
    }
    if (this.chPodAudioEl) {
      this.chPodAudioEl.pause();
      try {
        this.chPodAudioEl.currentTime = 0;
      } catch {}
    }
    this.chPodMode = 'idle';
    this.chPodActiveCue = -1;
    const playBtn = document.getElementById('chPodPlayBtn');
    if (playBtn) playBtn.textContent = '▶';
    const curEl = document.getElementById('chPodTimeCur');
    if (curEl) curEl.textContent = '0:00';
    const bar = document.getElementById('chPodSeek');
    if (bar) bar.value = '0';
    this._highlightChPodCue(-1);
  }

  _onChPodEnded() {
    this.chPodMode = 'idle';
    const playBtn = document.getElementById('chPodPlayBtn');
    if (playBtn) playBtn.textContent = '▶';
    const statusEl = document.getElementById('chPodStatus');
    const chPod = this._currentChapterPodcast();
    if (statusEl) statusEl.textContent = chPod?.videoUrl ? 'Chapter 13 video briefing complete!' : 'Chapter briefing complete!';
  }

  _syncChPodProgress() {
    const chPod = this._currentChapterPodcast();
    if (!chPod) return;
    const isVideo = Boolean(chPod.videoUrl && this.chPodVideoEl);
    const mediaEl = isVideo ? this.chPodVideoEl : this.chPodAudioEl;
    if (!mediaEl) return;
    const dur = this._getChPodDurationSec(chPod);
    const cur = mediaEl.currentTime || 0;
    if (!isVideo && !this.chPodSeekDragging) {
      const curEl = document.getElementById('chPodTimeCur');
      const totEl = document.getElementById('chPodTimeTot');
      const bar = document.getElementById('chPodSeek');
      if (curEl) curEl.textContent = this._formatMmSs(cur);
      if (totEl) totEl.textContent = this._formatMmSs(dur);
      if (bar) bar.value = String(Math.round((cur / Math.max(1, dur)) * 1000));
    }
    const frac = cur / Math.max(1, dur);
    const cues = chPod.cues || [];
    let cueIdx = cues.length - 1;
    for (let i = 0; i < cues.length; i++) {
      if (frac <= cues[i].endFraction) {
        cueIdx = i;
        break;
      }
    }
    this._highlightChPodCue(cueIdx);
  }

  _highlightChPodCue(idx) {
    if (idx === this.chPodActiveCue) return;
    this.chPodActiveCue = idx;
    const body = document.getElementById('chPodTranscriptBody');
    if (!body) return;
    const items = body.querySelectorAll('.ch-pod-turn');
    items.forEach((el, i) => el.classList.toggle('is-active', i === idx));
    if (idx >= 0 && items[idx]) {
      items[idx].scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }

  _seekChPodToFraction(frac, autoStart = false) {
    const chPod = this._currentChapterPodcast();
    if (!chPod) return;
    const f = Math.max(0, Math.min(0.995, frac));
    if (chPod.videoUrl && this.chPodVideoEl) {
      const applyVideoSeek = () => {
        const dur = this._getChPodDurationSec(chPod);
        this.chPodVideoEl.currentTime = f * dur;
        this.chPodVideoEl.playbackRate = parseFloat(document.getElementById('chPodSpeed')?.value || '1');
        this._syncChPodProgress();
        if (autoStart) this.chPodVideoEl.play().catch(() => {});
      };
      if (this.chPodVideoEl.readyState >= 1) {
        applyVideoSeek();
      } else {
        this.chPodVideoEl.addEventListener('loadedmetadata', applyVideoSeek, { once: true });
        this.chPodVideoEl.load();
      }
      return;
    }
    if (!this.chPodAudioEl) return;
    const cues = chPod.cues || [];
    let cueIdx = 0;
    for (let i = 0; i < cues.length; i++) {
      if (f <= cues[i].endFraction) {
        cueIdx = i;
        break;
      }
    }
    if (this.chPodMode === 'playing' || this.chPodMode === 'paused' || this.chPodAudioEl.readyState >= 1) {
      const dur = this._getChPodDurationSec(chPod);
      this.chPodAudioEl.currentTime = f * dur;
      this._syncChPodProgress();
      if (autoStart && this.chPodMode !== 'playing') {
        this._toggleChPodPlay();
      }
      return;
    }
    this._startChPodPlayback(cueIdx);
  }

  _seekChPodRelative(deltaSec) {
    const chPod = this._currentChapterPodcast();
    if (!chPod || !this.chPodAudioEl) return;
    const dur = this._getChPodDurationSec(chPod);
    if (this.chPodMode === 'playing' || this.chPodMode === 'paused') {
      this.chPodAudioEl.currentTime = Math.max(0, Math.min(dur - 0.5, (this.chPodAudioEl.currentTime || 0) + deltaSec));
      this._syncChPodProgress();
    }
  }

  // ==================== 2. BRAIN ICON MODULE (RAPID + CBE + LIVE) ====================
  _bindExamsEvents() {
    document.querySelectorAll('[data-exam-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.activeExamMode = btn.dataset.examMode;
        document.querySelectorAll('[data-exam-mode]').forEach((b) => {
          const active = b.dataset.examMode === this.activeExamMode;
          b.classList.toggle('active', active);
          b.setAttribute('aria-selected', String(active));
        });
        document.getElementById('exam-panel-rapid').classList.toggle('active', this.activeExamMode === 'rapid');
        document.getElementById('exam-panel-cbe').classList.toggle('active', this.activeExamMode === 'cbe');
        document.getElementById('exam-panel-live')?.classList.toggle('active', this.activeExamMode === 'live');
        if (this.activeExamMode === 'cbe' && !this.cbeTimerRunning) {
          this._startCbeTimer();
        }
        if (this.activeExamMode === 'live') {
          this._startLiveSession();
        } else if (this.liveTutor && this.liveTutor.state !== 'idle') {
          this._stopLiveSession();
        }
      });
    });

    // Rapid bindings
    document.getElementById('newQuizBtn').addEventListener('click', () => this._startNewQuizSession());
    document.getElementById('writeChapterFilter').addEventListener('change', () => this._startNewQuizSession());
    document.getElementById('validateAllBtn').addEventListener('click', () => this._validateAllQuestions());

    this._bindLiveEvents();
  }

  _bindLiveEvents() {
    document.getElementById('liveConnectBtn')?.addEventListener('click', () => this._startLiveSession());
    document.getElementById('liveEndBtn')?.addEventListener('click', () => this._stopLiveSession());

    document.getElementById('liveMicBtn')?.addEventListener('click', () => {
      if (!this.liveTutor) return;
      this.liveTutor.setMicMuted(!this.liveTutor.micMuted);
    });

    document.getElementById('liveChapterFilter')?.addEventListener('change', () => {
      if (this.activeExamMode === 'live') this._startLiveSession();
    });
    document.getElementById('liveVoiceSelect')?.addEventListener('change', () => {
      if (this.activeExamMode === 'live') this._startLiveSession();
    });
    document.getElementById('liveThinkingSelect')?.addEventListener('change', () => {
      if (this.activeExamMode === 'live') this._startLiveSession();
    });

    document.querySelectorAll('#liveQuickChips [data-live-prompt]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const prompt = btn.dataset.livePrompt;
        if (!this.liveTutor || this.liveTutor.state !== 'ready') {
          this._startLiveSession().then(() => this.liveTutor?.sendTextTurn(prompt));
          return;
        }
        this.liveTutor.sendTextTurn(prompt);
      });
    });

    document.getElementById('liveTextForm')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const input = document.getElementById('liveTextInput');
      const text = input?.value.trim();
      if (!text) return;
      input.value = '';
      if (!this.liveTutor || this.liveTutor.state !== 'ready') {
        this._startLiveSession().then(() => this.liveTutor?.sendTextTurn(text));
        return;
      }
      this.liveTutor.sendTextTurn(text);
    });
  }

  _buildLiveSystemInstruction() {
    const scope = document.getElementById('liveChapterFilter')?.value || 'all';
    const chNum = scope === 'all' ? null : Number(scope);
    const ch = chNum ? this.chapters.find((c) => c.chapter === chNum) : null;

    const defs = (this.flashcards || [])
      .filter((f) => !chNum || f.chapter === chNum)
      .slice(0, 12)
      .map((f) => `- ${f.term}: ${f.definition}`)
      .join('\n');

    const forms = (this.formulasData?.formulas || [])
      .filter((f) => !chNum || f.chapter === chNum)
      .slice(0, 10)
      .map((f) => `- ${f.name}: ${f.formula} (Trap: ${f.examPitfall || 'apply to scenario'})`)
      .join('\n');

    return [
      'You are an expert, warm, sharp ACCA Advanced Performance Management (APM) tutor running a live interactive 1-on-1 oral coaching session.',
      ch ? `Current syllabus focus: Chapter ${ch.chapter} — ${ch.title} (${ch.syllabusArea || ''}).` : 'Current syllabus focus: Whole ACCA APM syllabus.',
      ch?.objectives?.length ? `Chapter objectives: ${ch.objectives.join('; ')}` : '',
      '',
      'SESSION WORKFLOW (STRICT):',
      '1. Start immediately by greeting the student in one short sentence and asking Question 1 (one focused, realistic ACCA APM question — conceptual or mini-scenario). Wait for the student to answer.',
      '2. When the student answers: evaluate their answer clearly and honestly. Tell them specifically what they got right, what APM point/application/caveat they missed, give an indicative mark (e.g. 3 out of 4 or 7 out of 10), and explain the examiner mindset.',
      '3. If the student asks a doubt or says they do not know: pause quizzing, clear up the doubt step-by-step with a crystal-clear real-world example and an exam memory hook, confirm it makes sense, then continue with the next question.',
      '4. Keep spoken turns concise, natural, and conversational (never read markdown symbols like asterisks or hashtags aloud).',
      '',
      defs ? `Key APM Concepts in scope:\n${defs}` : '',
      forms ? `\nKey APM Formulas & Traps:\n${forms}` : '',
    ]
      .filter(Boolean)
      .join('\n');
  }

  async _startLiveSession() {
    this._stopAudio();
    this._stopArticleAudio();

    const orb = document.getElementById('livePulseOrb');
    const titleEl = document.getElementById('liveStatusTitle');
    const subEl = document.getElementById('liveStatusSub');
    const micBtn = document.getElementById('liveMicBtn');
    const box = document.getElementById('liveTranscript');

    if (!this.liveTutor) {
      this.liveTutor = new GeminiLiveTutor(this.ai, {
        onStateChange: (state, detail) => {
          if (orb) {
            orb.className = `live-orb ${
              state === 'connecting'
                ? 'is-connecting'
                : state === 'ready'
                ? 'is-ready'
                : state === 'error'
                ? 'is-error'
                : ''
            }`;
          }
          if (titleEl) {
            titleEl.textContent =
              state === 'connecting'
                ? 'Connecting to Gemini 4 Live...'
                : state === 'ready'
                ? 'Live Tutor Active'
                : state === 'error'
                ? 'Connection Failed'
                : 'Session Ended';
          }
          if (subEl && detail) subEl.textContent = detail;
        },
        onSpeakingChange: (speaking) => {
          if (!orb || this.liveTutor?.state !== 'ready') return;
          orb.className = `live-orb ${speaking ? 'is-speaking' : 'is-ready'}`;
          if (titleEl) titleEl.textContent = speaking ? 'Gemini Tutor Speaking...' : 'Listening for Your Answer...';
        },
        onMicStatus: (available, msg) => {
          if (!micBtn) return;
          if (!available) {
            micBtn.textContent = '🎤 Mic Unavailable';
            micBtn.disabled = true;
          } else {
            micBtn.disabled = false;
            micBtn.textContent = this.liveTutor?.micMuted ? '🔇 Mic: Muted' : '🎤 Mic: On';
          }
          if (subEl && msg && this.liveTutor?.state === 'ready') subEl.textContent = msg;
        },
        onTranscriptChunk: (role, text, isFinal) => {
          this._renderLiveTranscriptChunk(role, text, isFinal);
        },
      });
    }

    if (box) {
      box.innerHTML = `<div class="live-msg system">Connecting to <strong>gemini-4-live</strong> and preparing your first APM question...</div>`;
    }
    this.liveDraftStudentEl = null;
    this.liveDraftTutorEl = null;

    const voiceName = document.getElementById('liveVoiceSelect')?.value || 'Kore';
    const thinkingLevel = document.getElementById('liveThinkingSelect')?.value || 'MINIMAL';
    const scopeSel = document.getElementById('liveChapterFilter');
    const scopeLabel = scopeSel?.options?.[scopeSel.selectedIndex]?.text || 'Whole APM Syllabus';

    try {
      await this.liveTutor.start({
        systemInstruction: this._buildLiveSystemInstruction(),
        voiceName,
        thinkingLevel,
        starterPrompt: `Start the live ACCA APM coaching session now on "${scopeLabel}". Greet briefly and ask Question 1.`,
      });
    } catch (err) {
      if (orb) orb.className = 'live-orb is-error';
      if (titleEl) titleEl.textContent = 'Could not start Live Tutor';
      if (subEl) subEl.textContent = err.message;
      if (box) {
        box.innerHTML = `
          <div class="live-msg system">
            <strong>Could not start Gemini 4 Live:</strong> ${escapeHtml(err.message)}
            <div style="margin-top:10px;">
              <button type="button" class="pill-btn pill-btn-accent" id="liveOpenSettingsBtn">Open API Settings ⚙</button>
            </div>
          </div>`;
        document.getElementById('liveOpenSettingsBtn')?.addEventListener('click', () => {
          document.getElementById('settingsBtn')?.click();
        });
      }
    }
  }

  async _stopLiveSession() {
    this.liveDraftStudentEl = null;
    this.liveDraftTutorEl = null;
    if (this.liveTutor) {
      await this.liveTutor.stop();
    }
  }

  _renderLiveTranscriptChunk(role, text, isFinal) {
    const box = document.getElementById('liveTranscript');
    if (!box) return;
    const isTutor = role === 'tutor';
    let el = isTutor ? this.liveDraftTutorEl : this.liveDraftStudentEl;

    if (!el) {
      const sysOnly = box.querySelector('.live-msg.system');
      if (sysOnly && box.children.length === 1) box.innerHTML = '';
      el = document.createElement('div');
      el.className = `live-msg ${isTutor ? 'tutor' : 'student'}`;
      el.innerHTML = `<span class="live-msg-role">${isTutor ? 'Gemini 4 Tutor' : 'You'}</span><div class="live-msg-body"></div>`;
      box.appendChild(el);
      if (isTutor) this.liveDraftTutorEl = el;
      else this.liveDraftStudentEl = el;
    }

    const body = el.querySelector('.live-msg-body');
    if (body) body.textContent = text;
    if (isFinal) {
      if (isTutor) this.liveDraftTutorEl = null;
      else this.liveDraftStudentEl = null;
    }
    box.scrollTop = box.scrollHeight;
  }

  _startNewQuizSession() {
    const filterVal = document.getElementById('writeChapterFilter').value;
    let pool = this.questions;
    if (filterVal !== 'all') {
      const ch = Number(filterVal);
      pool = this.questions.filter((q) => q.chapter === ch);
      if (pool.length < 10) {
        const extras = shuffleArray(this.questions.filter((q) => q.chapter !== ch));
        pool = [...pool, ...extras.slice(0, 10 - pool.length)];
      }
    }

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

  // ==================== 2B. CBE EXAM WORKSPACE ====================
  _initCbeModule() {
    const sel = document.getElementById('cbeCaseSelect');
    sel.innerHTML = this.cbeCases
      .map((c) => `<option value="${c.id}">Q${c.number} · ${escapeHtml(c.title)} (${c.section} · ${c.totalMarks}m)</option>`)
      .join('');

    sel.addEventListener('change', () => {
      const picked = this.cbeCases.find((c) => c.id === sel.value);
      if (picked) this._loadCbeCase(picked);
    });

    document.getElementById('cbeRandomBtn').addEventListener('click', () => {
      const picked = this.cbeCases[Math.floor(Math.random() * this.cbeCases.length)];
      if (picked) {
        sel.value = picked.id;
        this._loadCbeCase(picked);
      }
    });

    document.getElementById('cbeResetBtn').addEventListener('click', () => {
      if (!this.currentCbeCase) return;
      delete this.cbeDrafts[this.currentCbeCase.id];
      localStorage.setItem(STORAGE.cbeDrafts, JSON.stringify(this.cbeDrafts));
      this.cbeSecondsRemaining = 3 * 3600;
      this._updateCbeTimerDisplay();
      this._renderCbeWorkspace();
    });

    document.getElementById('cbeTimerBtn').addEventListener('click', () => {
      if (this.cbeTimerRunning) {
        clearInterval(this.cbeTimerInterval);
        this.cbeTimerRunning = false;
      } else {
        this._startCbeTimer();
      }
    });

    document.getElementById('cbeReqBtn').addEventListener('click', () => this._openCbeTab('req'));
    document.getElementById('cbeWordBtn').addEventListener('click', () => this._openCbeTab('word'));
    document.getElementById('cbeSheetBtn').addEventListener('click', () => this._openCbeTab('sheet'));

    document.getElementById('cbeCloseAllBtn').addEventListener('click', () => {
      this.cbeSplitMode = false;
      document.getElementById('cbeSplitToggleBtn').textContent = 'Split View: Off';
      this._openCbeTab('overview');
    });

    document.getElementById('cbeSplitToggleBtn').addEventListener('click', () => {
      this.cbeSplitMode = !this.cbeSplitMode;
      document.getElementById('cbeSplitToggleBtn').textContent = `Split View: ${this.cbeSplitMode ? 'On' : 'Off'}`;
      this._renderCbeStage();
    });

    const openFormulaSheet = () => {
      const itemsHtml = this.formulasData.formulas
        .map(
          (f) => `
        <div style="padding:8px 10px;border-bottom:1px solid var(--border);display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;">
          <strong>${escapeHtml(f.name)} <small style="color:var(--ink-subtle)">(Ch ${f.chapter})</small></strong>
          <code style="font-family:var(--font-mono);color:var(--accent-deep);">${escapeHtml(f.formula)}</code>
        </div>`
        )
        .join('');
      this._openModal('ACCA APM Master Formulae Sheet', itemsHtml);
    };

    document.getElementById('cbeFormulaSheetBtn').addEventListener('click', openFormulaSheet);
    document.getElementById('cbeBottomFormulaBtn').addEventListener('click', openFormulaSheet);

    document.getElementById('cbeScratchBtn').addEventListener('click', () => {
      const draft = this._getCbeDraft();
      this._openModal(
        'CBE Scratch Pad',
        `<p class="section-desc" style="margin-bottom:10px;">Rough notes (saved locally, not submitted for marking):</p>
         <textarea id="cbeScratchArea" rows="10" class="quiz-textarea" placeholder="Plan headings, CSF links, rough calculations...">${escapeHtml(draft.scratch || '')}</textarea>`
      );
      document.getElementById('cbeScratchArea').addEventListener('input', (e) => {
        draft.scratch = e.target.value;
        this._saveCbeDrafts();
      });
    });

    document.getElementById('cbeCalcBtn').addEventListener('click', () => this._openCalculatorModal());

    const checkOfficialAnswer = () => {
      if (!this.currentCbeCase) return;
      this._openModal(
        `Official Answer — Q${this.currentCbeCase.number}: ${this.currentCbeCase.title}`,
        `<div class="cbe-doc-content">${renderMarkdownRich(this.currentCbeCase.officialAnswerMd)}</div>`
      );
    };
    document.getElementById('cbeCheckAnsBtn').addEventListener('click', checkOfficialAnswer);
    document.getElementById('cbeBottomCheckBtn').addEventListener('click', checkOfficialAnswer);

    const endAndValidate = () => this._endAndValidateCbeExam();
    document.getElementById('cbeEndExamBtn').addEventListener('click', endAndValidate);
    document.getElementById('cbeBottomEndBtn').addEventListener('click', endAndValidate);

    if (this.cbeCases.length) {
      this._loadCbeCase(this.cbeCases[0]);
    }
  }

  _startCbeTimer() {
    if (this.cbeTimerInterval) clearInterval(this.cbeTimerInterval);
    this.cbeTimerRunning = true;
    this.cbeTimerInterval = setInterval(() => {
      if (this.cbeSecondsRemaining > 0) {
        this.cbeSecondsRemaining--;
        this._updateCbeTimerDisplay();
      }
    }, 1000);
  }

  _updateCbeTimerDisplay() {
    const s = this.cbeSecondsRemaining;
    const h = String(Math.floor(s / 3600)).padStart(2, '0');
    const m = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
    const sec = String(s % 60).padStart(2, '0');
    document.getElementById('cbeTimerText').textContent = `${h}:${m}:${sec}`;
  }

  _getCbeDraft() {
    const id = this.currentCbeCase?.id || 'default';
    if (!this.cbeDrafts[id]) {
      this.cbeDrafts[id] = { word: '', sheet: {}, scratch: '' };
    }
    return this.cbeDrafts[id];
  }

  _saveCbeDrafts() {
    localStorage.setItem(STORAGE.cbeDrafts, JSON.stringify(this.cbeDrafts));
  }

  _loadCbeCase(cbeCase) {
    this.currentCbeCase = cbeCase;
    this.cbeActiveTab = 'overview';
    this.cbeSplitLeftTab = cbeCase.exhibits[0]?.id || 'req';
    this.cbeSplitRightTab = 'word';

    document.getElementById('cbeCaseTitleBar').textContent = `APM CBE Exam · Q${cbeCase.number} ${cbeCase.title}`;
    document.getElementById('cbeReqLabel').textContent = `Requirements (${cbeCase.totalMarks} marks)`;
    this._renderCbeWorkspace();
  }

  _openCbeTab(tabId) {
    this.cbeActiveTab = tabId;
    if (this.cbeSplitMode) {
      if (tabId === 'word' || tabId === 'sheet') this.cbeSplitRightTab = tabId;
      else if (tabId !== 'overview') this.cbeSplitLeftTab = tabId;
    }
    this._renderCbeWorkspace();
  }

  _renderCbeWorkspace() {
    const c = this.currentCbeCase;
    if (!c) return;

    const exList = document.getElementById('cbeExhibitsList');
    exList.innerHTML = c.exhibits
      .map(
        (ex) => `
      <button type="button" class="cbe-rail-item ${this.cbeActiveTab === ex.id ? 'active' : ''}" data-cbe-ex="${ex.id}">
        <span class="cbe-item-icon">▤</span>
        <span>${escapeHtml(ex.title)}</span>
      </button>`
      )
      .join('');

    exList.querySelectorAll('[data-cbe-ex]').forEach((btn) => {
      btn.addEventListener('click', () => this._openCbeTab(btn.dataset.cbeEx));
    });

    document.getElementById('cbeReqBtn').classList.toggle('active', this.cbeActiveTab === 'req');
    document.getElementById('cbeWordBtn').classList.toggle('active', this.cbeActiveTab === 'word');
    document.getElementById('cbeSheetBtn').classList.toggle('active', this.cbeActiveTab === 'sheet');

    this._renderCbeStage();
  }

  _renderCbeStage() {
    const stage = document.getElementById('cbeStage');
    const p1 = document.getElementById('cbePrimaryPane');
    const p2 = document.getElementById('cbeSecondaryPane');

    if (this.cbeSplitMode) {
      stage.classList.add('split');
      p2.classList.remove('hidden');
      this._renderCbePaneContent(p1, this.cbeSplitLeftTab);
      this._renderCbePaneContent(p2, this.cbeSplitRightTab);
    } else {
      stage.classList.remove('split');
      p2.classList.add('hidden');
      this._renderCbePaneContent(p1, this.cbeActiveTab);
    }
  }

  _renderCbePaneContent(paneEl, tabId) {
    const c = this.currentCbeCase;
    if (!c) return;

    if (tabId === 'overview') {
      const listHtml = c.exhibits
        .map((ex, i) => `<li><strong>${escapeHtml(ex.title)}</strong></li>`)
        .join('');
      paneEl.innerHTML = `
        <div class="cbe-doc-content">
          <p>The following exhibits, available on the left-hand side of the screen, provide information relevant to the question:</p>
          <ol style="padding-left:20px;">${listHtml}</ol>
          <p>This information should be used to answer the question <strong>Requirements (${c.totalMarks} marks)</strong> within your chosen response option(s): <strong>Word Processor</strong> or <strong>Spreadsheet</strong>.</p>
          <div style="margin-top:16px;display:flex;flex-wrap:wrap;gap:8px;">
            <button class="pill-btn pill-btn-accent" type="button" data-quick-open="ex-1">Open Exhibit 1</button>
            <button class="pill-btn" type="button" data-quick-open="req">View Requirements</button>
            <button class="pill-btn pill-btn-emerald" type="button" data-quick-open="word">Open Word Processor</button>
          </div>
        </div>
      `;
      paneEl.querySelectorAll('[data-quick-open]').forEach((b) => {
        b.addEventListener('click', () => this._openCbeTab(b.dataset.quickOpen));
      });
      return;
    }

    if (tabId === 'req') {
      paneEl.innerHTML = `
        <div class="cbe-doc-header">
          <strong>Requirements (${c.totalMarks} marks)</strong>
          <button class="pill-btn-mini" type="button" id="cbeQuickWordBtn">Go to Word Processor →</button>
        </div>
        <div class="cbe-doc-content">${renderMarkdownRich(c.requirementsMd)}</div>
      `;
      paneEl.querySelector('#cbeQuickWordBtn')?.addEventListener('click', () => this._openCbeTab('word'));
      return;
    }

    if (tabId === 'word') {
      const draft = this._getCbeDraft();
      const words = draft.word?.trim() ? draft.word.trim().split(/\s+/).length : 0;
      paneEl.innerHTML = `
        <div class="cbe-doc-header">
          <strong>Word Processor — Response</strong>
          <span class="word-count" id="cbeWordCount">${words} words</span>
        </div>
        <div class="cbe-wp-toolbar">
          <button type="button" class="cbe-tool-btn" data-wp-insert="To: CEO\nFrom: A Management Accountant\nDate: 1 September 20X5\nSubject: ">Insert Report Header</button>
          <button type="button" class="cbe-tool-btn" data-wp-insert="\n### Heading\n">Heading</button>
          <button type="button" class="cbe-tool-btn" data-wp-insert="\n- ">• Bullet</button>
        </div>
        <textarea id="cbeWordEditor" class="cbe-wp-editor" placeholder="Write your short or full report answer here...">${escapeHtml(draft.word || '')}</textarea>
      `;
      const editor = paneEl.querySelector('#cbeWordEditor');
      const wc = paneEl.querySelector('#cbeWordCount');
      editor.addEventListener('input', () => {
        draft.word = editor.value;
        this._saveCbeDrafts();
        const cnt = editor.value.trim() ? editor.value.trim().split(/\s+/).length : 0;
        wc.textContent = `${cnt} words`;
      });
      paneEl.querySelectorAll('[data-wp-insert]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const snippet = btn.dataset.wpInsert;
          const pos = editor.selectionStart || editor.value.length;
          editor.value = editor.value.slice(0, pos) + snippet + editor.value.slice(pos);
          editor.dispatchEvent(new Event('input'));
          editor.focus();
        });
      });
      return;
    }

    if (tabId === 'sheet') {
      this._renderCbeSpreadsheet(paneEl);
      return;
    }

    const ex = c.exhibits.find((e) => e.id === tabId);
    if (ex) {
      paneEl.innerHTML = `
        <div class="cbe-doc-header">
          <strong>Exhibit ${escapeHtml(ex.title)}</strong>
        </div>
        <div class="cbe-doc-content">${renderMarkdownRich(ex.contentMd)}</div>
      `;
    }
  }

  _evalSheetCell(raw, sheetMap, visited = new Set()) {
    if (raw === undefined || raw === null) return '';
    const str = String(raw).trim();
    if (!str.startsWith('=')) return str;

    let expr = str.slice(1).trim();
    const getCellNum = (ref) => {
      if (visited.has(ref)) return 0;
      visited.add(ref);
      const val = this._evalSheetCell(sheetMap[ref] ?? '', sheetMap, visited);
      const n = parseFloat(val);
      return Number.isFinite(n) ? n : 0;
    };

    const expandRange = (a, b) => {
      const c1 = a.charCodeAt(0);
      const r1 = parseInt(a.slice(1), 10);
      const c2 = b.charCodeAt(0);
      const r2 = parseInt(b.slice(1), 10);
      const vals = [];
      for (let r = Math.min(r1, r2); r <= Math.max(r1, r2); r++) {
        for (let c = Math.min(c1, c2); c <= Math.max(c1, c2); c++) {
          vals.push(getCellNum(`${String.fromCharCode(c)}${r}`));
        }
      }
      return vals;
    };

    try {
      expr = expr.replace(/SUM\(([A-F]\d+):([A-F]\d+)\)/gi, (_, a, b) => {
        const vals = expandRange(a.toUpperCase(), b.toUpperCase());
        return String(vals.reduce((s, x) => s + x, 0));
      });
      expr = expr.replace(/AVERAGE\(([A-F]\d+):([A-F]\d+)\)/gi, (_, a, b) => {
        const vals = expandRange(a.toUpperCase(), b.toUpperCase());
        return String(vals.length ? vals.reduce((s, x) => s + x, 0) / vals.length : 0);
      });
      expr = expr.replace(/NPV\(([^,]+),\s*([A-F]\d+):([A-F]\d+)\)/gi, (_, rateRaw, a, b) => {
        const r = parseFloat(rateRaw);
        const vals = expandRange(a.toUpperCase(), b.toUpperCase());
        if (!Number.isFinite(r)) return '0';
        const npv = vals.reduce((acc, cf, i) => acc + cf / Math.pow(1 + r, i + 1), 0);
        return String(npv);
      });
      expr = expr.replace(/\b([A-F]\d+)\b/gi, (_, ref) => String(getCellNum(ref.toUpperCase())));
      if (!/^[0-9+\-*/().\s]+$/.test(expr)) return '#ERR';
      const result = Function(`"use strict"; return (${expr});`)();
      return Number.isFinite(result) ? String(Number(result.toFixed(4))) : '#ERR';
    } catch {
      return '#ERR';
    }
  }

  _renderCbeSpreadsheet(paneEl) {
    const draft = this._getCbeDraft();
    const cols = ['A', 'B', 'C', 'D', 'E', 'F'];
    const rows = 14;
    const sheet = draft.sheet || (draft.sheet = {});

    let headerHtml = '<tr><th></th>' + cols.map((c) => `<th>${c}</th>`).join('') + '</tr>';
    let bodyHtml = '';
    for (let r = 1; r <= rows; r++) {
      bodyHtml += `<tr><th>${r}</th>`;
      for (const c of cols) {
        const ref = `${c}${r}`;
        const rawVal = sheet[ref] ?? '';
        const disp = String(rawVal).startsWith('=') ? this._evalSheetCell(rawVal, sheet) : rawVal;
        bodyHtml += `<td><input class="cbe-sheet-input" data-cell="${ref}" value="${escapeHtml(disp)}" title="Cell ${ref}: ${escapeHtml(rawVal)}" /></td>`;
      }
      bodyHtml += '</tr>';
    }

    paneEl.innerHTML = `
      <div class="cbe-doc-header">
        <strong>Spreadsheet — Calculations</strong>
        <span style="font-size:0.75rem;color:var(--ink-subtle);">Supports =SUM(A1:A5), =AVERAGE(...), =NPV(0.1, B1:B4), + - * /</span>
      </div>
      <div class="cbe-sheet-wrap">
        <table class="cbe-sheet-table"><thead>${headerHtml}</thead><tbody>${bodyHtml}</tbody></table>
      </div>
    `;

    paneEl.querySelectorAll('.cbe-sheet-input').forEach((inp) => {
      const ref = inp.dataset.cell;
      inp.addEventListener('focus', () => {
        inp.value = sheet[ref] ?? '';
      });
      inp.addEventListener('blur', () => {
        sheet[ref] = inp.value;
        this._saveCbeDrafts();
        // Refresh evaluated values across grid
        paneEl.querySelectorAll('.cbe-sheet-input').forEach((cellInp) => {
          const r = cellInp.dataset.cell;
          const raw = sheet[r] ?? '';
          cellInp.value = String(raw).startsWith('=') ? this._evalSheetCell(raw, sheet) : raw;
          cellInp.title = `Cell ${r}: ${raw}`;
        });
      });
    });
  }

  _openCalculatorModal() {
    this.calcExpr = '';
    const keys = ['7', '8', '9', '/', '4', '5', '6', '*', '1', '2', '3', '-', '0', '.', '=', '+', 'C', '(', ')', '⌫'];
    const html = `
      <div class="calc-display" id="calcDisplay">0</div>
      <div class="calc-grid">
        ${keys
          .map((k) => {
            const cls = k === '=' ? 'calc-btn eq' : ['/', '*', '-', '+'].includes(k) ? 'calc-btn op' : 'calc-btn';
            return `<button type="button" class="${cls}" data-calc-key="${k}">${k}</button>`;
          })
          .join('')}
      </div>
    `;
    this._openModal('CBE Calculator', html);
    const disp = document.getElementById('calcDisplay');
    document.querySelectorAll('[data-calc-key]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const k = btn.dataset.calcKey;
        if (k === 'C') {
          this.calcExpr = '';
          disp.textContent = '0';
        } else if (k === '⌫') {
          this.calcExpr = this.calcExpr.slice(0, -1);
          disp.textContent = this.calcExpr || '0';
        } else if (k === '=') {
          try {
            if (!/^[0-9+\-*/().\s]+$/.test(this.calcExpr)) throw new Error();
            const val = Function(`"use strict"; return (${this.calcExpr});`)();
            this.calcExpr = String(Number(val.toFixed(6)));
            disp.textContent = this.calcExpr;
          } catch {
            disp.textContent = 'Error';
            this.calcExpr = '';
          }
        } else {
          this.calcExpr += k;
          disp.textContent = this.calcExpr;
        }
      });
    });
  }

  async _endAndValidateCbeExam() {
    if (!this.currentCbeCase) return;
    const draft = this._getCbeDraft();
    const sheetSummary = Object.entries(draft.sheet || {})
      .filter(([, v]) => String(v).trim())
      .map(([k, v]) => `${k}: ${String(v).startsWith('=') ? this._evalSheetCell(v, draft.sheet) : v}`)
      .join(' | ');

    this._openModal('Evaluating Exam Response...', `<div class="pdf-loading"><div class="spinner"></div><span>AI Examiner reviewing your response against ${escapeHtml(this.currentCbeCase.title)}...</span></div>`);

    const res = await this.ai.validateCbeExam(this.currentCbeCase, draft.word || '', sheetSummary);
    const matchedHtml = res.matchedPoints?.length
      ? `<ul class="rubric-list">${res.matchedPoints.map((p) => `<li>✓ ${escapeHtml(p)}</li>`).join('')}</ul>`
      : '';
    const missedHtml = res.missedPoints?.length
      ? `<ul class="rubric-list">${res.missedPoints.map((p) => `<li>○ ${escapeHtml(p)}</li>`).join('')}</ul>`
      : '';

    this._openModal(
      `Examiner Feedback — Q${this.currentCbeCase.number} ${this.currentCbeCase.title}`,
      `
      <div class="validation-box ${res.status}" style="margin-top:0;">
        <div class="validation-head">
          <span>${escapeHtml(res.verdict)}</span>
          <span>${res.scorePct}%</span>
        </div>
        <p>${escapeHtml(res.feedback)}</p>
        ${matchedHtml}
        ${missedHtml}
        ${res.professionalNote ? `<div class="explain-box pitfall" style="margin-top:10px;"><h4>Professional Skills Feedback</h4><div>${escapeHtml(res.professionalNote)}</div></div>` : ''}
      </div>
      <div style="margin-top:14px;display:flex;justify-content:flex-end;">
        <button class="btn-primary" type="button" id="cbeOpenOfficialFromResult">View Full Official Exam Kit Answer →</button>
      </div>
      `
    );

    document.getElementById('cbeOpenOfficialFromResult')?.addEventListener('click', () => {
      this._openModal(
        `Official Answer — Q${this.currentCbeCase.number}: ${this.currentCbeCase.title}`,
        `<div class="cbe-doc-content">${renderMarkdownRich(this.currentCbeCase.officialAnswerMd)}</div>`
      );
    });
  }

  // ==================== 3. EYES ICON MODULE ====================
  _bindThinkEvents() {
    document.querySelectorAll('[data-think-tab]').forEach((tab) => {
      tab.addEventListener('click', () => this.switchThinkTab(tab.dataset.thinkTab));
    });

    document.getElementById('eyesScopeFilter').addEventListener('change', (e) => {
      this.eyesScope = e.target.value;
      this._initFlashcardDeck();
      this._renderFlowcharts();
      this._renderAudioTrackList();
      this._renderFormulas();
      this._renderExplanations();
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

    // Audiobooks (Chapter Blocks -> Synced Lyrics Player)
    document.getElementById('audioBackBtn').addEventListener('click', () => this._closeAudioPlayer());
    document.getElementById('audioContinueCard').addEventListener('click', () => this._openAudioPlayer(this.audioTrackIdx, false));
    document.getElementById('audioContinueCard').addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        this._openAudioPlayer(this.audioTrackIdx, false);
      }
    });
    document.getElementById('audioPlayBtn').addEventListener('click', () => this._toggleAudioPlay());
    document.getElementById('audioStopBtn').addEventListener('click', () => this._stopAudio());
    document.getElementById('audioPrevBtn').addEventListener('click', () => this._stepAudioTrack(-1));
    document.getElementById('audioNextBtn').addEventListener('click', () => this._stepAudioTrack(1));
    document.getElementById('audioRewBtn').addEventListener('click', () => this._seekAudioRelative(-10));
    document.getElementById('audioFwdBtn').addEventListener('click', () => this._seekAudioRelative(10));

    const seekBar = document.getElementById('audioSeekBar');
    seekBar.addEventListener('input', () => {
      this.audioSeekDragging = true;
      this._previewSeekFraction(Number(seekBar.value) / 1000);
    });
    seekBar.addEventListener('change', () => {
      this.audioSeekDragging = false;
      this._seekAudioToFraction(Number(seekBar.value) / 1000);
    });

    document.getElementById('audioVoice').addEventListener('change', () => {
      if (this.audioMode !== 'idle') {
        this._stopAudio();
        this._playCurrentAudioTrack();
      }
    });
    document.getElementById('audioSpeed').addEventListener('change', () => {
      const rate = parseFloat(document.getElementById('audioSpeed').value || '1');
      if (this.geminiAudioEl && (this.audioMode === 'gemini-playing' || this.audioMode === 'gemini-paused')) {
        this.geminiAudioEl.playbackRate = rate;
        if (this.audioMode === 'gemini-playing') {
          const track = this.audioTracks[this.audioTrackIdx];
          const voice = document.getElementById('audioVoice')?.value || 'Kore';
          document.getElementById('audioTrackStatus').textContent = `Gemini TTS (${voice}) · ${track?.title || ''} at ${rate}× speed`;
        }
      } else if (this.audioMode === 'speech') {
        const resumeCue = Math.max(0, this.audioActiveCueIdx);
        this._playSpeechFallback(this.audioTracks[this.audioTrackIdx], '', resumeCue);
      }
    });

    // Formulas & Explanations
    document.getElementById('formulaSearch').addEventListener('input', () => this._renderFormulas());
    document.getElementById('toggleVarianceSheetBtn').addEventListener('click', () => {
      const el = document.getElementById('quickVarianceCard');
      el.classList.toggle('hidden');
      if (!el.classList.contains('hidden')) this._renderQuickVarianceSheet();
    });
    document.getElementById('explainSearch').addEventListener('input', () => this._renderExplanations());
  }

  switchThinkTab(tabName) {
    this.activeThinkTab = tabName;
    if (tabName !== 'audiobooks' && this.audioOpenInPlayer) {
      this._closeAudioPlayer();
    }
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
    const chVal = this.eyesScope;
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
      document.getElementById('fcTerm').textContent = 'No flashcards in this selection';
      document.getElementById('fcHint').textContent = 'Switch scope to Whole APM or uncheck Review Only.';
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

  _renderFlowcharts() {
    const scope = this.eyesScope;
    const list = this.flowcharts.filter((fc) => scope === 'all' || fc.chapter === Number(scope));
    const container = document.getElementById('flowchartsContainer');

    container.innerHTML = list
      .map((fc) => {
        const chObj = this.chapters.find((c) => c.chapter === fc.chapter);
        const secHtml = fc.sections
          .map(
            (sec) => `
          <div class="fc-node-sec">
            <div class="fc-node-title">${escapeHtml(sec.title)}</div>
            <div class="fc-branches">
              ${sec.branches
                .map(
                  (br) => `
                <div class="fc-branch-card">
                  <div class="fc-branch-label">${escapeHtml(br.label)}</div>
                  ${br.points?.length ? `<ul class="fc-branch-points">${br.points.map((pt) => `<li>${escapeHtml(pt)}</li>`).join('')}</ul>` : ''}
                </div>`
                )
                .join('')}
            </div>
          </div>`
          )
          .join('');

        return `
        <article class="flowchart-chapter-card">
          <div class="chapter-block-top">
            <span class="chapter-num-badge">CH ${String(fc.chapter).padStart(2, '0')} FLOWCHART</span>
            <span class="syllabus-tag">${escapeHtml(chObj?.syllabusArea || '')}</span>
          </div>
          <h3 class="chapter-title" style="margin-top:8px;">${escapeHtml(chObj?.title || `Chapter ${fc.chapter}`)}</h3>
          <div class="fc-tree">${secHtml}</div>
        </article>`;
      })
      .join('');
  }

  _formatMmSs(seconds) {
    const s = Math.max(0, Math.floor(seconds || 0));
    const m = Math.floor(s / 60);
    const rem = String(s % 60).padStart(2, '0');
    return `${m}:${rem}`;
  }

  _buildAudioCues(ch, defs, fcChart) {
    const rawCues = [
      {
        md: `# **Chapter ${ch.chapter}: ${ch.title}**`,
        speechText: `Chapter ${ch.chapter}: ${ch.title}.`,
      },
    ];
    if (ch.objectives?.length) {
      ch.objectives.forEach((obj, idx) => {
        rawCues.push({
          md: `- **Objective ${idx + 1}:** ${obj}`,
          speechText: `${idx === 0 ? 'Key objectives: ' : ''}${obj}.`,
        });
      });
    }
    if (fcChart?.sections?.length) {
      const titles = fcChart.sections.map((s) => s.title).join(', ');
      rawCues.push({
        md: `_Core Map:_ ${titles}`,
        speechText: `Core structure: ${titles}.`,
      });
    }
    for (const d of defs) {
      rawCues.push({
        md: `- **${d.term}** — ${d.definition}`,
        speechText: `${d.term}: ${d.definition}`,
      });
    }

    const totalWeight = rawCues.reduce((sum, c) => sum + Math.max(12, c.speechText.length), 0) || 1;
    let acc = 0;
    const cues = rawCues.map((c) => {
      const w = Math.max(12, c.speechText.length);
      const startFraction = acc / totalWeight;
      acc += w;
      const endFraction = acc / totalWeight;
      return { ...c, startFraction, endFraction };
    });

    const script = cues.map((c) => c.speechText).join('\n\n');
    const words = script.split(/\s+/).filter(Boolean).length;
    const estDuration = Math.max(25, Math.round(words / 2.35));
    return { cues, script, estDuration };
  }

  _initAudiobooks() {
    this.audioTracks = this.chapters.map((ch) => {
      const defs = this.flashcards.filter((f) => f.chapter === ch.chapter);
      const fcChart = this.flowcharts.find((f) => f.chapter === ch.chapter);
      const built = this._buildAudioCues(ch, defs, fcChart);
      return {
        chapter: ch.chapter,
        syllabusArea: ch.syllabusArea || '',
        conceptCount: defs.length,
        title: `Chapter ${ch.chapter}: ${ch.title}`,
        cues: built.cues,
        script: built.script,
        estDuration: built.estDuration,
      };
    });
    this._renderAudioTrackList();
  }

  _renderAudioTrackList() {
    const scope = this.eyesScope;
    const filtered = this.audioTracks.filter((t) => scope === 'all' || t.chapter === Number(scope));
    if (filtered.length && !filtered.some((t) => t.chapter === this.audioTracks[this.audioTrackIdx]?.chapter)) {
      this.audioTrackIdx = this.audioTracks.findIndex((t) => t.chapter === filtered[0].chapter);
    }

    const cur = this.audioTracks[this.audioTrackIdx];
    const contCard = document.getElementById('audioContinueCard');
    if (contCard) {
      const showBanner = Boolean(cur && (this.audioMode !== 'idle' || this.audioActiveCueIdx >= 0));
      contCard.classList.toggle('hidden', !showBanner);
      if (showBanner) {
        document.getElementById('audioContinueTitle').textContent = cur.title;
        document.getElementById('audioContinueMeta').textContent = this.isSpeaking ? 'Playing' : 'Paused';
      }
    }

    const listEl = document.getElementById('audioTrackList');
    listEl.innerHTML = filtered
      .map((t) => {
        const isCurrent = cur?.chapter === t.chapter;
        const mins = Math.max(1, Math.round(t.estDuration / 60));
        return `
      <article class="chapter-block ${isCurrent && this.isSpeaking ? 'active' : ''}" data-audio-ch="${t.chapter}" tabindex="0" role="button">
        <div>
          <div class="chapter-block-top">
            <span class="chapter-num-badge">CH ${String(t.chapter).padStart(2, '0')} AUDIO</span>
            <span class="syllabus-tag">${escapeHtml(t.syllabusArea)}</span>
          </div>
          <h2 class="chapter-title" style="margin-top:10px;">${escapeHtml(t.title.replace(/^Chapter \d+:\s*/, ''))}</h2>
          <p class="section-desc" style="font-size:0.82rem;">${t.conceptCount} synced concepts · ~${mins} min narration</p>
        </div>
        <div class="chapter-block-foot">
          <span>${isCurrent && this.isSpeaking ? '🔊 Playing now' : 'Gemini TTS + Lyrics'}</span>
          <strong style="color:var(--accent-deep);">Listen →</strong>
        </div>
      </article>`;
      })
      .join('');

    listEl.querySelectorAll('[data-audio-ch]').forEach((card) => {
      const openTrack = () => {
        const ch = Number(card.dataset.audioCh);
        const idx = this.audioTracks.findIndex((t) => t.chapter === ch);
        if (idx >= 0) this._openAudioPlayer(idx, true);
      };
      card.addEventListener('click', openTrack);
      card.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          openTrack();
        }
      });
    });

    if (this.audioOpenInPlayer && cur) {
      document.getElementById('audioTrackTitle').textContent = cur.title;
    }
  }

  _openAudioPlayer(trackIdx, autoPlay = true) {
    if (trackIdx < 0 || trackIdx >= this.audioTracks.length) return;
    const changedTrack = trackIdx !== this.audioTrackIdx;
    this.audioTrackIdx = trackIdx;
    this.audioOpenInPlayer = true;

    document.getElementById('audio-chapters-view').classList.add('hidden');
    document.getElementById('audio-player-view').classList.remove('hidden');
    document.getElementById('view-think').classList.add('ap-immersive');

    const track = this.audioTracks[this.audioTrackIdx];
    document.getElementById('audioTrackTitle').textContent = track.title;
    this._renderAudioLyrics(track);

    if (changedTrack) {
      this._stopAudio();
    } else {
      this._renderSeekDisplay(0, track.estDuration);
    }

    if (autoPlay && (changedTrack || this.audioMode === 'idle')) {
      this._playCurrentAudioTrack();
    } else if (this.audioActiveCueIdx >= 0) {
      this._setActiveLyricIdx(this.audioActiveCueIdx, true);
    }
    this._renderAudioTrackList();
  }

  _closeAudioPlayer() {
    this.audioOpenInPlayer = false;
    document.getElementById('view-think').classList.remove('ap-immersive');
    document.getElementById('audio-player-view').classList.add('hidden');
    document.getElementById('audio-chapters-view').classList.remove('hidden');
    this._renderAudioTrackList();
  }

  _renderAudioLyrics(track) {
    const box = document.getElementById('audioLyricsBox');
    if (!box || !track) return;
    box.innerHTML = track.cues
      .map((cue, idx) => `<div class="audio-lyric-line is-future" data-cue-idx="${idx}">${formatSimpleMarkdown(cue.md)}</div>`)
      .join('');

    this.audioActiveCueIdx = -1;
    box.querySelectorAll('.audio-lyric-line').forEach((el) => {
      el.addEventListener('click', () => {
        const idx = Number(el.dataset.cueIdx);
        if (track.cues[idx]) this._jumpToAudioCue(idx);
      });
    });
  }

  _jumpToAudioCue(cueIdx) {
    const track = this.audioTracks[this.audioTrackIdx];
    const cue = track?.cues?.[cueIdx];
    if (!cue) return;

    this._setActiveLyricIdx(cueIdx, true);
    if (this.geminiAudioEl && (this.audioMode === 'gemini-playing' || this.audioMode === 'gemini-paused')) {
      const dur = Number.isFinite(this.geminiAudioEl.duration) && this.geminiAudioEl.duration > 0 ? this.geminiAudioEl.duration : track.estDuration;
      this.geminiAudioEl.currentTime = cue.startFraction * dur;
      this._syncGeminiLyricsProgress();
    } else if (this.audioMode === 'speech' || this.audioMode === 'speech-paused') {
      this._playSpeechFallback(track, '', cueIdx);
    } else {
      this._playCurrentAudioTrack(cueIdx);
    }
  }

  _setActiveLyricIdx(idx, scroll = true) {
    if (idx === this.audioActiveCueIdx) return;
    this.audioActiveCueIdx = idx;
    const box = document.getElementById('audioLyricsBox');
    if (!box) return;
    const items = box.querySelectorAll('.audio-lyric-line');
    items.forEach((el, i) => {
      el.classList.toggle('is-active', i === idx);
      el.classList.toggle('is-past', idx >= 0 && i < idx);
      el.classList.toggle('is-future', idx < 0 || i > idx);
    });
    if (scroll && idx >= 0 && items[idx]) {
      items[idx].scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }

  _cueIndexForFraction(track, frac) {
    if (!track?.cues?.length) return -1;
    const f = Math.max(0, Math.min(0.9999, frac));
    for (let i = 0; i < track.cues.length; i++) {
      if (f <= track.cues[i].endFraction) return i;
    }
    return track.cues.length - 1;
  }

  _renderSeekDisplay(currentSec, totalSec) {
    const curEl = document.getElementById('audioTimeCurrent');
    const totEl = document.getElementById('audioTimeTotal');
    const bar = document.getElementById('audioSeekBar');
    const safeTot = Math.max(1, totalSec || 1);
    const safeCur = Math.max(0, Math.min(safeTot, currentSec || 0));
    if (curEl) curEl.textContent = this._formatMmSs(safeCur);
    if (totEl) totEl.textContent = this._formatMmSs(safeTot);
    if (bar && !this.audioSeekDragging) {
      bar.value = String(Math.round((safeCur / safeTot) * 1000));
    }
  }

  _syncGeminiLyricsProgress() {
    if (!this.geminiAudioEl || (this.audioMode !== 'gemini-playing' && this.audioMode !== 'gemini-paused')) return;
    const track = this.audioTracks[this.audioTrackIdx];
    if (!track) return;
    const dur = Number.isFinite(this.geminiAudioEl.duration) && this.geminiAudioEl.duration > 0 ? this.geminiAudioEl.duration : track.estDuration;
    const cur = this.geminiAudioEl.currentTime || 0;
    this._renderSeekDisplay(cur, dur);
    this._setActiveLyricIdx(this._cueIndexForFraction(track, cur / Math.max(1, dur)), true);
  }

  _previewSeekFraction(frac) {
    const track = this.audioTracks[this.audioTrackIdx];
    if (!track) return;
    const dur =
      this.geminiAudioEl && Number.isFinite(this.geminiAudioEl.duration) && this.geminiAudioEl.duration > 0 && (this.audioMode === 'gemini-playing' || this.audioMode === 'gemini-paused')
        ? this.geminiAudioEl.duration
        : track.estDuration;
    const curEl = document.getElementById('audioTimeCurrent');
    if (curEl) curEl.textContent = this._formatMmSs(frac * dur);
    this._setActiveLyricIdx(this._cueIndexForFraction(track, frac), false);
  }

  _seekAudioToFraction(frac) {
    const track = this.audioTracks[this.audioTrackIdx];
    if (!track) return;
    const f = Math.max(0, Math.min(0.995, frac));
    const idx = this._cueIndexForFraction(track, f);

    if (this.geminiAudioEl && (this.audioMode === 'gemini-playing' || this.audioMode === 'gemini-paused')) {
      const dur = Number.isFinite(this.geminiAudioEl.duration) && this.geminiAudioEl.duration > 0 ? this.geminiAudioEl.duration : track.estDuration;
      this.geminiAudioEl.currentTime = f * dur;
      this._syncGeminiLyricsProgress();
      return;
    }
    if (this.audioMode === 'speech') {
      this._playSpeechFallback(track, '', Math.max(0, idx));
      return;
    }
    if (this.audioMode === 'speech-paused') {
      this._setActiveLyricIdx(idx, true);
      this._renderSeekDisplay(f * track.estDuration, track.estDuration);
      return;
    }
    this._playCurrentAudioTrack(Math.max(0, idx));
  }

  _seekAudioRelative(deltaSec) {
    const track = this.audioTracks[this.audioTrackIdx];
    if (!track) return;

    if (this.geminiAudioEl && (this.audioMode === 'gemini-playing' || this.audioMode === 'gemini-paused')) {
      const dur = Number.isFinite(this.geminiAudioEl.duration) && this.geminiAudioEl.duration > 0 ? this.geminiAudioEl.duration : track.estDuration;
      this.geminiAudioEl.currentTime = Math.max(0, Math.min(dur - 0.5, (this.geminiAudioEl.currentTime || 0) + deltaSec));
      this._syncGeminiLyricsProgress();
      return;
    }
    const bar = document.getElementById('audioSeekBar');
    const curFrac = bar ? Number(bar.value) / 1000 : 0;
    const nextFrac = Math.max(0, Math.min(0.98, curFrac + deltaSec / Math.max(10, track.estDuration)));
    this._seekAudioToFraction(nextFrac);
  }

  _base64AudioToObjectUrl(base64, mimeType = 'audio/L16;codec=pcm;rate=24000') {
    const binStr = atob(base64);
    const bytes = new Uint8Array(binStr.length);
    for (let i = 0; i < binStr.length; i++) {
      bytes[i] = binStr.charCodeAt(i);
    }

    if (/wav|mp3|mpeg|ogg|mp4|aac/i.test(mimeType) && !/pcm|l16/i.test(mimeType)) {
      return URL.createObjectURL(new Blob([bytes], { type: mimeType }));
    }

    const rateMatch = /rate=(\d+)/i.exec(mimeType);
    const sampleRate = rateMatch ? Number(rateMatch[1]) : 24000;
    const wavBuffer = new ArrayBuffer(44 + bytes.byteLength);
    const view = new DataView(wavBuffer);
    const writeStr = (offset, str) => {
      for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
    };

    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + bytes.byteLength, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeStr(36, 'data');
    view.setUint32(40, bytes.byteLength, true);
    new Uint8Array(wavBuffer, 44).set(bytes);

    return URL.createObjectURL(new Blob([wavBuffer], { type: 'audio/wav' }));
  }

  _primeAudioElement() {
    if (!this.geminiAudioEl) return;
    try {
      this.geminiAudioEl.src = 'data:audio/wav;base64,UklGRiYAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQIAAAAAAA==';
      this.geminiAudioEl.play().catch(() => {});
    } catch {
      // Ignore unlock failures
    }
  }

  _toggleAudioPlay() {
    const playBtn = document.getElementById('audioPlayBtn');
    const statusEl = document.getElementById('audioTrackStatus');
    const track = this.audioTracks[this.audioTrackIdx];

    if (this.audioMode === 'loading') {
      this._stopAudio();
      return;
    }
    if (this.audioMode === 'gemini-playing' && this.geminiAudioEl) {
      this.geminiAudioEl.pause();
      this.audioMode = 'gemini-paused';
      this.isSpeaking = false;
      playBtn.textContent = '▶';
      statusEl.textContent = 'Paused Gemini TTS narration.';
      this._renderAudioTrackList();
      return;
    }
    if (this.audioMode === 'gemini-paused' && this.geminiAudioEl) {
      this.geminiAudioEl.play().catch(() => {});
      this.audioMode = 'gemini-playing';
      this.isSpeaking = true;
      const voice = document.getElementById('audioVoice')?.value || 'Kore';
      const rate = parseFloat(document.getElementById('audioSpeed').value || '1');
      playBtn.textContent = '⏸';
      statusEl.textContent = `Gemini TTS (${voice}) · ${track?.title || ''} at ${rate}× speed`;
      this._renderAudioTrackList();
      return;
    }
    if (this.audioMode === 'speech') {
      if (this.audioSpeechTickInterval) {
        clearInterval(this.audioSpeechTickInterval);
        this.audioSpeechTickInterval = null;
      }
      if ('speechSynthesis' in window) window.speechSynthesis.cancel();
      this.audioMode = 'speech-paused';
      this.isSpeaking = false;
      playBtn.textContent = '▶';
      statusEl.textContent = 'Paused device narration.';
      this._renderAudioTrackList();
      return;
    }
    if (this.audioMode === 'speech-paused') {
      this._playSpeechFallback(track, '', Math.max(0, this.audioActiveCueIdx));
      return;
    }
    this._playCurrentAudioTrack(0);
  }

  async _playCurrentAudioTrack(startCueIdx = 0) {
    const track = this.audioTracks[this.audioTrackIdx];
    if (!track) return;
    if (typeof this._stopChapterPodcast === 'function') this._stopChapterPodcast();

    const token = ++this.audioRequestToken;
    const voice = document.getElementById('audioVoice')?.value || 'Kore';
    const rate = parseFloat(document.getElementById('audioSpeed').value || '1');
    const cacheKey = `${track.chapter}-${voice}`;
    const playBtn = document.getElementById('audioPlayBtn');
    const statusEl = document.getElementById('audioTrackStatus');

    if (this.audioSpeechTickInterval) {
      clearInterval(this.audioSpeechTickInterval);
      this.audioSpeechTickInterval = null;
    }
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();

    if (!this.ai.hasGeminiTtsConfigured() || !this.geminiAudioEl) {
      this._playSpeechFallback(track, 'Device speech voice (configure Gemini API key in Settings ⚙️ for Gemini TTS).', startCueIdx);
      return;
    }

    try {
      let audioUrl = this.geminiAudioCache.get(cacheKey);
      if (!audioUrl) {
        this._primeAudioElement();
        this.audioMode = 'loading';
        this.isSpeaking = true;
        playBtn.textContent = '⏳';
        statusEl.textContent = `Generating Gemini TTS (${voice}) audio for ${track.title}...`;
        this._renderAudioTrackList();

        const res = await this.ai.synthesizeSpeech(track.script, {
          voiceName: voice,
          model: 'gemini-2.5-flash-preview-tts',
        });
        if (token !== this.audioRequestToken) return;

        audioUrl = this._base64AudioToObjectUrl(res.audioBase64, res.mimeType);
        this.geminiAudioCache.set(cacheKey, audioUrl);
      }

      if (token !== this.audioRequestToken) return;

      const el = this.geminiAudioEl;
      el.onended = null;
      el.onerror = null;
      el.src = audioUrl;
      el.playbackRate = rate;

      const cueStartFrac = track.cues[startCueIdx]?.startFraction || 0;
      const setStartSeek = () => {
        if (cueStartFrac > 0 && Number.isFinite(el.duration) && el.duration > 0) {
          el.currentTime = cueStartFrac * el.duration;
        } else {
          el.currentTime = 0;
        }
        this._syncGeminiLyricsProgress();
      };
      if (el.readyState >= 1) {
        setStartSeek();
      } else {
        el.addEventListener('loadedmetadata', setStartSeek, { once: true });
      }

      el.onended = () => {
        if (token !== this.audioRequestToken) return;
        this.audioMode = 'idle';
        this.isSpeaking = false;
        playBtn.textContent = '▶';
        statusEl.textContent = `Finished ${track.title} (Gemini TTS · ${voice}).`;
        this._setActiveLyricIdx(track.cues.length - 1, false);
        this._renderAudioTrackList();
      };

      el.onerror = () => {
        if (token !== this.audioRequestToken) return;
        this.audioMode = 'idle';
        this.isSpeaking = false;
        playBtn.textContent = '▶';
        statusEl.textContent = 'Audio playback error.';
        this._renderAudioTrackList();
      };

      await el.play();
      if (token !== this.audioRequestToken) return;
      this.audioMode = 'gemini-playing';
      this.isSpeaking = true;
      playBtn.textContent = '⏸';
      statusEl.textContent = `Gemini TTS (${voice}) · ${track.title} at ${rate}× speed`;
      this._setActiveLyricIdx(startCueIdx, true);
      this._renderAudioTrackList();
    } catch (err) {
      if (token !== this.audioRequestToken) return;
      this.audioMode = 'idle';
      this.isSpeaking = false;
      this._playSpeechFallback(track, `Gemini TTS fallback (${err.message}) — using device speech.`, startCueIdx);
    }
  }

  _playSpeechFallback(track, statusPrefix = '', startCueIdx = 0) {
    const playBtn = document.getElementById('audioPlayBtn');
    const statusEl = document.getElementById('audioTrackStatus');
    if (!track || !('speechSynthesis' in window)) {
      playBtn.textContent = '▶';
      statusEl.textContent = statusPrefix || 'Speech synthesis is not supported by this browser.';
      return;
    }

    if (this.audioSpeechTickInterval) {
      clearInterval(this.audioSpeechTickInterval);
      this.audioSpeechTickInterval = null;
    }
    window.speechSynthesis.cancel();

    const safeStart = Math.max(0, Math.min(startCueIdx, track.cues.length - 1));
    const sliceCues = track.cues.slice(safeStart);
    let offset = 0;
    const ranges = [];
    const speakText = sliceCues
      .map((cue, idx) => {
        const s = cue.speechText;
        ranges.push({ cueIdx: safeStart + idx, start: offset, end: offset + s.length });
        offset += s.length + 2;
        return s;
      })
      .join('\n\n');

    const token = ++this.audioRequestToken;
    const rate = parseFloat(document.getElementById('audioSpeed').value || '1');
    const utter = new SpeechSynthesisUtterance(speakText);
    utter.rate = rate;

    const baseFrac = track.cues[safeStart]?.startFraction || 0;
    const remainSec = Math.max(4, (track.estDuration * (1 - baseFrac)) / rate);
    const startMs = Date.now();
    let sawBoundary = false;

    utter.onstart = () => {
      if (token !== this.audioRequestToken) return;
      this.audioMode = 'speech';
      this.isSpeaking = true;
      playBtn.textContent = '⏸';
      statusEl.textContent = statusPrefix || `Narrating ${track.title} at ${rate}× speed...`;
      this._setActiveLyricIdx(safeStart, true);
      this._renderSeekDisplay(baseFrac * track.estDuration, track.estDuration);
      this._renderAudioTrackList();

      this.audioSpeechTickInterval = setInterval(() => {
        if (token !== this.audioRequestToken || this.audioMode !== 'speech') return;
        const elapsed = (Date.now() - startMs) / 1000;
        const estFrac = Math.min(0.99, baseFrac + (elapsed / remainSec) * (1 - baseFrac));
        const cueIdx = sawBoundary ? Math.max(safeStart, this.audioActiveCueIdx) : this._cueIndexForFraction(track, estFrac);
        this._setActiveLyricIdx(cueIdx, true);
        this._renderSeekDisplay(estFrac * track.estDuration, track.estDuration);
      }, 280);
    };

    utter.onboundary = (e) => {
      if (token !== this.audioRequestToken || typeof e.charIndex !== 'number') return;
      sawBoundary = true;
      const found = ranges.find((r) => e.charIndex >= r.start && e.charIndex <= r.end + 2);
      if (found) this._setActiveLyricIdx(found.cueIdx, true);
    };

    utter.onend = () => {
      if (token !== this.audioRequestToken) return;
      if (this.audioSpeechTickInterval) {
        clearInterval(this.audioSpeechTickInterval);
        this.audioSpeechTickInterval = null;
      }
      this.audioMode = 'idle';
      this.isSpeaking = false;
      playBtn.textContent = '▶';
      statusEl.textContent = 'Finished chapter track.';
      this._setActiveLyricIdx(track.cues.length - 1, false);
      this._renderSeekDisplay(track.estDuration, track.estDuration);
      this._renderAudioTrackList();
    };

    utter.onerror = () => {
      if (token !== this.audioRequestToken) return;
      if (this.audioSpeechTickInterval) {
        clearInterval(this.audioSpeechTickInterval);
        this.audioSpeechTickInterval = null;
      }
      this.audioMode = 'idle';
      this.isSpeaking = false;
      playBtn.textContent = '▶';
      this._renderAudioTrackList();
    };

    window.speechSynthesis.speak(utter);
  }

  _stopAudio() {
    this.audioRequestToken++;
    if (this.audioSpeechTickInterval) {
      clearInterval(this.audioSpeechTickInterval);
      this.audioSpeechTickInterval = null;
    }
    if (this.geminiAudioEl) {
      this.geminiAudioEl.onended = null;
      this.geminiAudioEl.onerror = null;
      this.geminiAudioEl.pause();
      try {
        this.geminiAudioEl.currentTime = 0;
      } catch {
        // Ignore if unloaded
      }
    }
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    this.audioMode = 'idle';
    this.isSpeaking = false;
    this.audioActiveCueIdx = -1;
    const playBtn = document.getElementById('audioPlayBtn');
    const statusEl = document.getElementById('audioTrackStatus');
    if (playBtn) playBtn.textContent = '▶';
    if (statusEl) statusEl.textContent = 'Stopped / Ready to play.';
    const cur = this.audioTracks[this.audioTrackIdx];
    this._setActiveLyricIdx(-1, false);
    this._renderSeekDisplay(0, cur?.estDuration || 0);
    this._renderAudioTrackList();
  }

  _stepAudioTrack(delta) {
    if (!this.audioTracks.length) return;
    const nextIdx = (this.audioTrackIdx + delta + this.audioTracks.length) % this.audioTracks.length;
    const wasActive = this.audioMode !== 'idle' || this.isSpeaking;
    this._openAudioPlayer(nextIdx, wasActive);
  }

  _renderFormulas() {
    const q = document.getElementById('formulaSearch').value.trim().toLowerCase();
    const chFilter = this.eyesScope;
    const list = this.formulasData.formulas.filter((f) => {
      if (chFilter !== 'all' && f.chapter !== Number(chFilter)) return false;
      if (!q) return true;
      return `${f.name} ${f.formula} ${f.chapterTitle}`.toLowerCase().includes(q);
    });

    const container = document.getElementById('formulasContainer');
    if (!list.length) {
      container.innerHTML = `<div class="quiz-card">No formulas mapped to this chapter filter. Switch scope to <strong>Whole APM</strong> to browse all 101 formulas.</div>`;
      return;
    }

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
    this._renderExplanations(formulaId);
    this.switchThinkTab('explanations');
    requestAnimationFrame(() => {
      const target = document.getElementById(`exp-${formulaId}`);
      if (target) target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
  }

  _renderExplanations(highlightId = null) {
    const q = document.getElementById('explainSearch').value.trim().toLowerCase();
    const chFilter = this.eyesScope;
    const list = this.formulasData.formulas.filter((f) => {
      if (chFilter !== 'all' && f.chapter !== Number(chFilter)) return false;
      if (!q) return true;
      return `${f.name} ${f.formula} ${f.measures} ${f.analyze}`.toLowerCase().includes(q);
    });

    const container = document.getElementById('explanationsContainer');
    if (!list.length) {
      container.innerHTML = `<div class="quiz-card">No formula explanations for this chapter filter. Switch scope to <strong>Whole APM</strong>.</div>`;
      return;
    }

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
    const preview = document.getElementById('aiDraftPreview');

    const syncDraftPreview = () => {
      if (!input) return;
      input.style.height = 'auto';
      input.style.height = `${Math.min(120, Math.max(42, input.scrollHeight))}px`;
      if (!preview) return;
      const val = input.value;
      if (val.trim() && hasRichDraftTokens(val)) {
        preview.innerHTML = formatSimpleMarkdown(val);
        preview.classList.remove('hidden');
      } else {
        preview.innerHTML = '';
        preview.classList.add('hidden');
      }
    };

    input.addEventListener('input', syncDraftPreview);

    document.querySelectorAll('[data-ai-fmt]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.aiFmt;
        const start = input.selectionStart ?? input.value.length;
        const end = input.selectionEnd ?? start;
        const sel = input.value.slice(start, end);
        const wrappers = {
          bold: ['**', '**'],
          italic: ['*', '*'],
          under: ['__', '__'],
          strike: ['~~', '~~'],
          code: ['`', '`'],
        };
        if (mode === 'bullet') {
          const lineStart = input.value.lastIndexOf('\n', Math.max(0, start - 1)) + 1;
          const prefix = input.value.slice(lineStart, start).startsWith('- ') ? '' : '- ';
          input.setRangeText(prefix, lineStart, lineStart, 'end');
          if (!prefix) {
            input.setSelectionRange(start, end);
          }
        } else if (wrappers[mode]) {
          const [open, close] = wrappers[mode];
          const inner = sel || mode;
          input.setRangeText(`${open}${inner}${close}`, start, end, 'select');
          if (!sel) {
            input.setSelectionRange(start + open.length, start + open.length + inner.length);
          } else {
            input.setSelectionRange(start + open.length, start + open.length + sel.length);
          }
        }
        input.focus();
        syncDraftPreview();
      });
    });

    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && e.shiftKey) {
        const pos = input.selectionStart ?? input.value.length;
        const lineStart = input.value.lastIndexOf('\n', Math.max(0, pos - 1)) + 1;
        const curLine = input.value.slice(lineStart, pos);
        const listMatch = /^(\s*(?:[-*•]|\d+[.)])\s+)/.exec(curLine);
        if (listMatch) {
          e.preventDefault();
          const numMatch = /^(\s*)(\d+)([.)]\s+)/.exec(listMatch[1]);
          const nextPrefix = numMatch ? `\n${numMatch[1]}${Number(numMatch[2]) + 1}${numMatch[3]}` : `\n${listMatch[1]}`;
          input.setRangeText(nextPrefix, pos, pos, 'end');
          syncDraftPreview();
          return;
        }
      }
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
      syncDraftPreview();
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
      'Hi, I\'m Stuby! Ask me anything about your ACCA APM Study Text (Chapters 1–16), Babi Notes, Master Formula Sheet, or Exam Kit Questions & Answers.\n\nQuestions outside those documents will be refused.'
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
          btn.title = 'Jump to this page in Notes reader';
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
    const pending = this._appendAiBubble('assistant', 'Stuby is searching your authorized APM sources...');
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
      localStorage.removeItem(STORAGE.cbeDrafts);
      this.readProgress = {};
      this.fcMastered = new Set();
      this.lastRead = null;
      this.cbeDrafts = {};
      this._renderChapters();
      this._initFlashcardDeck();
      this._renderCbeWorkspace();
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
    const dot = document.getElementById('aiStatusDot');
    const btn = document.getElementById('settingsBtn');
    const live = this.ai.hasLiveLlmConfigured();
    if (dot) dot.classList.toggle('live', live);
    if (btn) {
      const label = live ? (this.ai.settings.provider === 'gemini' ? 'Gemini AI' : 'OpenAI AI') : 'Grounded AI';
      btn.title = `Settings (${label})`;
    }
  }
}

window.addEventListener('DOMContentLoaded', () => {
  const app = new ApmStudyHubApp();
  app.init();
});
