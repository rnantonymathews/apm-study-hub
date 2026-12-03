import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '../..');
const OUT_PATH = path.join(ROOT, 'hub/data/acca-articles.json');

const INDEX_URL =
  'https://www.accaglobal.com/gb/en/student/exam-support-resources/professional-exams-study-resources/p5/technical-articles.html';

const EXTRA_ACCA_ARTICLES = [
  {
    sectionCode: 'A',
    sectionTitle: 'Strategic management and value creation (A)',
    title: 'Beyond budgeting',
    url: 'https://www.accaglobal.com/gb/en/student/exam-support-resources/professional-exams-study-resources/p5/technical-articles/beyond-budgeting.html',
    blurb: 'How beyond budgeting replaces rigid annual budgets with rolling forecasts, relative targets, and decentralised empowerment.',
  },
  {
    sectionCode: 'A',
    sectionTitle: 'Strategic management and value creation (A)',
    title: 'The performance prism',
    url: 'https://www.accaglobal.com/gb/en/student/exam-support-resources/professional-exams-study-resources/p5/technical-articles/performance-prism.html',
    blurb: 'Neely and Adams Performance Prism: stakeholder satisfaction, stakeholder contribution, strategies, processes, and capabilities.',
  },
  {
    sectionCode: 'A',
    sectionTitle: 'Strategic management and value creation (A)',
    title: 'Environmental management accounting',
    url: 'https://www.accaglobal.com/gb/en/student/exam-support-resources/fundamentals-exams-study-resources/f5/technical-articles/Env-MA.html',
    blurb: 'Environmental management accounting (EMA), Hansen & Mendoza cost categories, input-output analysis, flow cost accounting, and lifecycle costing.',
  },
  {
    sectionCode: 'B',
    sectionTitle: 'Performance optimisation (B)',
    title: 'Transfer pricing',
    url: 'https://www.accaglobal.com/gb/en/student/exam-support-resources/professional-exams-study-resources/p5/technical-articles/transfer-pricing.html',
    blurb: 'Divisional transfer pricing mechanisms, goal congruence, autonomy, and international tax/strategic considerations.',
  },
  {
    sectionCode: 'B',
    sectionTitle: 'Performance optimisation (B)',
    title: 'Building blocks of performance management',
    url: 'https://www.accaglobal.com/gb/en/student/exam-support-resources/fundamentals-exams-study-resources/f5/technical-articles/buildblocks.html',
    blurb: 'Fitzgerald and Moon building block model for service businesses: dimensions (results & determinants), standards, and rewards.',
  },
  {
    sectionCode: 'A',
    sectionTitle: 'Strategic management and value creation (A)',
    title: 'Balanced scorecard',
    url: 'https://www.accaglobal.com/gb/en/student/exam-support-resources/fundamentals-exams-study-resources/f5/technical-articles/balanced-scorecard.html',
    blurb: 'Kaplan and Norton balanced scorecard across financial, customer, internal business process, and learning & growth perspectives.',
  },
  {
    sectionCode: 'B',
    sectionTitle: 'Performance optimisation (B)',
    title: 'Target costing and life-cycle costing',
    url: 'https://www.accaglobal.com/gb/en/student/exam-support-resources/fundamentals-exams-study-resources/f5/technical-articles/target-lifestyle.html',
    blurb: 'Target costing steps, closing cost gaps, service-sector application, and life-cycle costing across development to decline.',
  },
  {
    sectionCode: 'B',
    sectionTitle: 'Performance optimisation (B)',
    title: 'Throughput accounting and the theory of constraints – part 1',
    url: 'https://www.accaglobal.com/gb/en/student/exam-support-resources/fundamentals-exams-study-resources/f5/technical-articles/throughput-constraints1.html',
    blurb: 'Goldratt theory of constraints, bottlenecks, and throughput accounting ratios (TPAR) for operational optimisation.',
  },
  {
    sectionCode: 'D',
    sectionTitle: 'Data science and technology for performance and insights (D)',
    title: 'Regression and correlation',
    url: 'https://www.accaglobal.com/gb/en/student/exam-support-resources/fundamentals-exams-study-resources/f5/technical-articles/regression.html',
    blurb: 'Linear regression forecasting, correlation coefficient r, coefficient of determination r-squared, and forecasting limitations.',
  },
  {
    sectionCode: 'D',
    sectionTitle: 'Data science and technology for performance and insights (D)',
    title: 'Time series and moving averages',
    url: 'https://www.accaglobal.com/gb/en/student/exam-support-resources/fundamentals-exams-study-resources/f5/technical-articles/time-series.html',
    blurb: 'Time series trend, seasonal variations (additive vs multiplicative), moving averages, and forecasting caveats.',
  },
];

const SECTION_META = [
  { heading: 'Strategic management and value creation (A)', code: 'A' },
  { heading: 'Performance optimisation (B)', code: 'B' },
  { heading: 'Performance reporting (C)', code: 'C' },
  { heading: 'Data science and technology for performance and insights (D)', code: 'D' },
  { heading: 'Covers multiple areas', code: 'M' },
];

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

function stripTags(html) {
  return decodeEntities(String(html || '').replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

function resolveUrl(href) {
  if (!href) return '';
  if (/^https?:\/\//i.test(href)) return href;
  if (href.startsWith('//')) return `https:${href}`;
  if (href.startsWith('/')) return `https://www.accaglobal.com${href}`;
  return `https://www.accaglobal.com/${href.replace(/^\.\//, '')}`;
}

function slugify(url, title) {
  const m = /\/([^\/?#]+?)(?:\.html)?(?:[?#]|$)/i.exec(url);
  if (m && m[1]) {
    return m[1]
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-+|-+$/g, '');
  }
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

async function fetchHtml(url) {
  const resp = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
      Accept: 'text/html,application/xhtml+xml,*/*',
    },
  });
  if (!resp.ok) {
    throw new Error(`HTTP ${resp.status} for ${url}`);
  }
  return {
    contentType: resp.headers.get('content-type') || '',
    html: await resp.text(),
  };
}

function parseIndex(html) {
  const lastModMatch = /<meta\b[^>]*name=["']lastModDate["'][^>]*content=["']([^"']+)["']/i.exec(html);
  const lastModDate = lastModMatch ? lastModMatch[1] : '';

  const mainMatch = /<main\b[^>]*>([\s\S]*?)<\/main>/i.exec(html);
  const mainHtml = mainMatch ? mainMatch[1] : html;

  // Locate each section H3
  const h3Re = /<h3\b[^>]*>([\s\S]*?)<\/h3>/gi;
  const headings = [];
  let hm;
  while ((hm = h3Re.exec(mainHtml)) !== null) {
    const title = stripTags(hm[1]);
    const meta = SECTION_META.find((s) => s.heading.toLowerCase() === title.toLowerCase());
    headings.push({
      title,
      code: meta?.code || '',
      startIdx: hm.index,
      contentStart: hm.index + hm[0].length,
    });
  }

  const articles = [];
  const videos = [];
  const seenUrls = new Set();

  for (let i = 0; i < headings.length; i++) {
    const h = headings[i];
    if (!h.code) continue;
    const endIdx = i + 1 < headings.length ? headings[i + 1].startIdx : mainHtml.length;
    const chunk = mainHtml.slice(h.contentStart, endIdx);

    // Split around Back to top or inspect <p> blocks
    const cleanedChunk = chunk
      .replace(/<(script|style|noscript|svg)\b[^>]*>[\s\S]*?<\/\1>/gi, '');

    // Extract paragraphs/blocks in order
    const blockRe = /<(p|div|li)\b[^>]*>([\s\S]*?)<\/\1>/gi;
    // Better: find all <a> tags inside cleanedChunk along with nearby text
    const anchorRe = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
    const anchors = [];
    let am;
    while ((am = anchorRe.exec(cleanedChunk)) !== null) {
      const href = am[1].trim();
      const text = stripTags(am[2]);
      if (!href || href.startsWith('#')) continue;
      anchors.push({
        href,
        url: resolveUrl(href),
        text,
        index: am.index,
        endIndex: am.index + am[0].length,
      });
    }

    // Merge split anchor like [T](the-pyramids.html) [he pyramids...](the-pyramids.html)
    const merged = [];
    for (const a of anchors) {
      const prev = merged[merged.length - 1];
      if (prev && prev.url === a.url && a.index - prev.endIndex < 15) {
        prev.text = `${prev.text}${a.text}`.replace(/\s+/g, ' ').trim();
        prev.endIndex = a.endIndex;
      } else {
        merged.push({ ...a });
      }
    }

    for (let j = 0; j < merged.length; j++) {
      const item = merged[j];
      if (/itunes\.apple\.com|podcasts\.apple\.com/i.test(item.url)) {
        if (articles.length > 0) {
          articles[articles.length - 1].podcastUrl = item.url;
        }
        continue;
      }

      const nextIdx = j + 1 < merged.length ? merged[j + 1].index : cleanedChunk.length;
      const betweenHtml = cleanedChunk.slice(item.endIndex, nextIdx);
      let blurb = stripTags(betweenHtml)
        .replace(/^Also available as a podcast on iTunes\s*/i, '')
        .replace(/Back to top$/i, '')
        .trim();

      if (/youtu\.be|youtube\.com/i.test(item.url)) {
        videos.push({
          id: `vid-${videos.length + 1}`,
          sectionCode: h.code,
          sectionTitle: h.title,
          title: item.text.replace(/^Topic explainer video:\s*/i, '').trim(),
          url: item.url,
          description: blurb,
        });
        continue;
      }

      if (/technical-articles\//i.test(item.url) && !seenUrls.has(item.url)) {
        seenUrls.add(item.url);
        articles.push({
          id: slugify(item.url, item.text),
          index: articles.length + 1,
          sectionCode: h.code,
          sectionTitle: h.title,
          title: item.text,
          url: item.url,
          blurb,
          podcastUrl: '',
        });
      }
    }
  }

  // Handle shared descriptions where Part 1 and Part 2 are back-to-back
  for (let i = 0; i < articles.length - 1; i++) {
    if (!articles[i].blurb && articles[i + 1].blurb) {
      articles[i].blurb = articles[i + 1].blurb;
    }
  }

  return { lastModDate, articles, videos };
}

function extractArticleText(html) {
  let scope = html;
  const mainMatch = /<main\b[^>]*>([\s\S]*?)<\/main>/i.exec(html);
  if (mainMatch) scope = mainMatch[1];

  // Cut off standard ACCA footer / feedback / sidebar promos if inside <main>
  const cutMarkers = [
    /<h3\b[^>]*>\s*Tell us what you think/i,
    /Tell us what you think/i,
    /<footer\b/i,
    /class=["'][^"']*footer/i,
    /Our sites\s*<\/h/i,
  ];
  for (const re of cutMarkers) {
    const m = re.exec(scope);
    if (m && m.index > 300) {
      scope = scope.slice(0, m.index);
    }
  }

  // Drop breadcrumb list & Section Menu nav noise before H1/H2 article body
  scope = scope
    .replace(/<(script|style|noscript|svg|nav|form|iframe)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<ul\b[^>]*class=["'][^"']*breadcrumb[^"']*["'][^>]*>[\s\S]*?<\/ul>/gi, '')
    .replace(/<div\b[^>]*class=["'][^"']*(?:breadcrumb|section-menu|share|social|related|advertisement)[^"']*["'][^>]*>[\s\S]*?<\/div>/gi, '');

  // Convert structural tags to newlines
  scope = scope
    .replace(/<(h[1-6])\b[^>]*>([\s\S]*?)<\/\1>/gi, (_, tag, inner) => `\n\n## ${stripTags(inner)}\n`)
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<(p|tr|div|section|article|br|blockquote|dt|dd)\b[^>]*>/gi, '\n')
    .replace(/<\/(p|tr|li|blockquote|td|th)>/gi, ' ');

  const rawText = decodeEntities(scope.replace(/<[^>]+>/g, ' '));
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter((l) => l && !/^(Home|Students|Study resources|Section Menu|Close|Back to top|Print|Share|Advertisement)$/i.test(l));

  // Trim leading navigation crumbs up to the main heading or first substantial paragraph
  const cleanedLines = [];
  let started = false;
  for (const l of lines) {
    if (!started) {
      if (l.startsWith('## ') || l.length > 55) {
        started = true;
      } else {
        continue;
      }
    }
    if (/^(Tell us what you think|Give feedback|Related articles|Related links)$/i.test(l)) break;
    cleanedLines.push(l);
  }

  const text = (cleanedLines.length ? cleanedLines : lines).join('\n\n').replace(/\n{3,}/g, '\n\n').trim();
  return text;
}

async function main() {
  console.log('Fetching ACCA APM Technical Articles index...');
  const { html: indexHtml } = await fetchHtml(INDEX_URL);
  const { lastModDate, articles, videos } = parseIndex(indexHtml);
  console.log(`Found ${articles.length} articles and ${videos.length} topic explainer videos (lastModDate: ${lastModDate}).`);

  // Preserve existing scripts/audio metadata for all articles (including extras)
  const existing = fs.existsSync(OUT_PATH)
    ? JSON.parse(fs.readFileSync(OUT_PATH, 'utf8'))
    : { articles: [] };
  const prevByUrl = new Map((existing.articles || []).map((a) => [a.url, a]));
  const indexUrls = new Set(articles.map((a) => a.url));

  for (const extra of EXTRA_ACCA_ARTICLES) {
    if (!indexUrls.has(extra.url)) {
      indexUrls.add(extra.url);
      articles.push({
        id: slugify(extra.url, extra.title),
        index: articles.length + 1,
        sectionCode: extra.sectionCode,
        sectionTitle: extra.sectionTitle,
        title: extra.title,
        url: extra.url,
        blurb: extra.blurb,
        podcastUrl: '',
      });
    }
  }

  for (let i = 0; i < articles.length; i++) {
    const a = articles[i];
    const prev = prevByUrl.get(a.url);
    if (prev && prev.content && prev.content.length > 400) {
      a.content = prev.content;
      a.wordCount = prev.wordCount;
      for (const k of ['podcastTitle', 'podcastScript', 'podcastTurns', 'podcastWords', 'podcastCues', 'estDurationSec', 'audioUrl', 'durationSec', 'audioSizeBytes']) {
        if (prev[k] !== undefined) a[k] = prev[k];
      }
      console.log(`[${i + 1}/${articles.length}] Cached text: ${a.title} (${a.wordCount} words)`);
      continue;
    }

    try {
      const { contentType, html } = await fetchHtml(a.url);
      if (/pdf/i.test(contentType)) {
        a.content = `[PDF resource at ${a.url}] ${a.blurb}`;
        a.wordCount = a.content.split(/\s+/).length;
      } else {
        a.content = extractArticleText(html);
        a.wordCount = a.content ? a.content.split(/\s+/).length : 0;
      }
      console.log(`[${i + 1}/${articles.length}] Fetched: ${a.title} -> ${a.wordCount} words`);
    } catch (err) {
      console.error(`[${i + 1}/${articles.length}] FAILED ${a.url}: ${err.message}`);
      a.content = a.blurb || '';
      a.wordCount = a.content.split(/\s+/).length;
      a.fetchError = err.message;
    }
  }

  const out = {
    sourceUrl: INDEX_URL,
    lastModDate,
    fetchedAt: new Date().toISOString(),
    articleCount: articles.length,
    videoCount: videos.length,
    articles,
    videos,
  };

  fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
  fs.writeFileSync(OUT_PATH, JSON.stringify(out, null, 2), 'utf8');
  console.log(`Saved ${OUT_PATH}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
