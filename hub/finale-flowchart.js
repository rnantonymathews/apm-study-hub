/**
 * Interactive Click-to-Expand "Who Are You as a Management Accountant?" APM-Wide Flowchart.
 * Connects Strategy, Risk/ESG, Budgeting/Structure, IS/Big Data, Measurement/Behaviour,
 * Quality/Lean & Exam Craft with deep links into Finale episodes, chapter formulas, and CBEs.
 */

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export class FinaleMasterFlowchart {
  constructor({ onWatchEpisodeAct, onOpenChapterFormulas, onOpenCbeCase } = {}) {
    this.onWatchEpisodeAct = onWatchEpisodeAct;
    this.onOpenChapterFormulas = onOpenChapterFormulas;
    this.onOpenCbeCase = onOpenCbeCase;

    this.data = null;
    this.rootExpanded = true;
    this.openPillars = new Set(['pillar-a']);
    this.openNodes = new Set();
    this.filterMode = 'all'; // 'all' | 'little' | 'traps' | 'formulas'
    this.query = '';
  }

  async loadData() {
    try {
      const res = await fetch('./hub/data/finale-flowchart.json');
      if (!res.ok) return;
      this.data = await res.json();
    } catch {
      this.data = null;
    }
  }

  bindDom() {
    document.getElementById('finaleFlowSearch')?.addEventListener('input', (e) => {
      this.query = (e.target.value || '').trim().toLowerCase();
      if (this.query) {
        this._autoExpandMatches();
      }
      this.render();
    });

    document.querySelectorAll('#finaleFlowFilters [data-flow-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.filterMode = btn.dataset.flowFilter || 'all';
        document.querySelectorAll('#finaleFlowFilters [data-flow-filter]').forEach((b) => {
          b.classList.toggle('active', b === btn);
        });
        if (this.filterMode !== 'all') {
          (this.data?.pillars || []).forEach((p) => this.openPillars.add(p.id));
        }
        this.render();
      });
    });

    document.getElementById('finaleFlowExpandAllBtn')?.addEventListener('click', () => {
      if (!this.data) return;
      this.rootExpanded = true;
      this.data.pillars.forEach((p) => {
        this.openPillars.add(p.id);
        p.nodes.forEach((n) => this.openNodes.add(n.id));
      });
      this.render();
    });

    document.getElementById('finaleFlowCollapseAllBtn')?.addEventListener('click', () => {
      this.openPillars.clear();
      this.openNodes.clear();
      this.render();
    });
  }

  _nodeMatchesQuery(node, pillar) {
    if (!this.query) return true;
    const hay = [
      pillar.title,
      pillar.code,
      node.title,
      ...(node.models || []),
      ...(node.littleThings || []),
      node.examTrap || '',
      ...(node.formulas || []),
      ...(node.chapters || []).map((c) => `ch ${c} chapter ${c}`),
    ]
      .join(' ')
      .toLowerCase();
    return hay.includes(this.query);
  }

  _autoExpandMatches() {
    if (!this.data) return;
    for (const p of this.data.pillars) {
      let matched = false;
      for (const n of p.nodes) {
        if (this._nodeMatchesQuery(n, p)) {
          this.openNodes.add(n.id);
          matched = true;
        }
      }
      if (matched) this.openPillars.add(p.id);
    }
  }

  render() {
    const mount = document.getElementById('finaleFlowTreeMount');
    if (!mount || !this.data) return;

    const root = this.data.root;
    const rootHtml = `
      <div class="ff-root-wrap">
        <div class="ff-root-card ${this.rootExpanded ? 'is-open' : ''}" id="ffRootToggle" role="button" tabindex="0" aria-expanded="${this.rootExpanded}">
          <div class="ff-card-head">
            <div>
              <span class="chapter-num-badge" style="background:var(--amber-soft);color:var(--amber);border-color:rgba(217,119,6,0.35);">${esc(root.badge)}</span>
              <h2 class="ff-root-title">${esc(root.title)}</h2>
            </div>
            <span class="ff-chevron">${this.rootExpanded ? '▾ Expanded' : '▸ Click to Expand'}</span>
          </div>
          <p class="ff-root-summary">${esc(root.summary)}</p>
          ${
            this.rootExpanded
              ? `
            <div class="ff-root-details">
              <div class="ff-detail-col">
                <strong class="ff-sublabel">Core ACCA APM Mandate</strong>
                <ul class="ff-bullet-list">${(root.coreMandate || []).map((m) => `<li>${esc(m)}</li>`).join('')}</ul>
              </div>
              <div class="ff-detail-col ff-little-box">
                <strong class="ff-sublabel">💎 Identity Reminders Often Missed</strong>
                <ul class="ff-bullet-list">${(root.littleThings || []).map((l) => `<li>${esc(l)}</li>`).join('')}</ul>
              </div>
            </div>`
              : ''
          }
        </div>
        <div class="ff-trunk-connector" aria-hidden="true">
          <div class="ff-trunk-stem"></div>
          <div class="ff-trunk-label">Connects across all 6 APM Pillars (Click any Pillar or Model below)</div>
        </div>
      </div>
    `;

    const visiblePillars = (this.data.pillars || []).filter((p) => {
      if (this.filterMode === 'formulas' && !p.nodes.some((n) => (n.formulas || []).length)) return false;
      if (!this.query) return true;
      return p.nodes.some((n) => this._nodeMatchesQuery(n, p)) || p.title.toLowerCase().includes(this.query);
    });

    const pillarsHtml = visiblePillars
      .map((p) => {
        const isOpen = this.openPillars.has(p.id);
        const visibleNodes = p.nodes.filter((n) => {
          if (this.filterMode === 'formulas' && !(n.formulas || []).length) return false;
          if (this.filterMode === 'traps' && !n.examTrap) return false;
          return this._nodeMatchesQuery(n, p);
        });

        const nodesHtml = isOpen
          ? `
          <div class="ff-nodes-branch">
            ${visibleNodes
              .map((n) => {
                const nodeOpen = this.openNodes.has(n.id) || this.filterMode !== 'all';
                const modelChips = (n.models || []).map((m) => `<span class="finale-tag">${esc(m)}</span>`).join('');
                const littleHtml = (n.littleThings || [])
                  .map((l) => `<li>${esc(l)}</li>`)
                  .join('');
                const formulaChips = (n.formulas || []).length
                  ? `<div class="ff-formula-row"><strong>📐 Key Formulas:</strong> ${(n.formulas || []).map((f) => `<span class="finale-tag finale-tag-lg">${esc(f)}</span>`).join('')}</div>`
                  : '';
                const chBtn = (n.formulas || []).length && n.chapters?.length
                  ? `<button type="button" class="pill-btn-mini" data-ff-formulas="${n.chapters[0]}">📐 Ch ${n.chapters[0]} Formulas</button>`
                  : '';
                const cbeBtn = n.cbeId
                  ? `<button type="button" class="pill-btn-mini" data-ff-cbe="${esc(n.cbeId)}">📝 Practice ${esc(n.cbeId.toUpperCase())}</button>`
                  : '';
                const epBtn = n.finaleEp
                  ? `<button type="button" class="pill-btn-mini ff-watch-btn" data-ff-ep="${n.finaleEp}" data-ff-act="${n.finaleAct || 1}">▶ Watch Ep ${String(n.finaleEp).padStart(2, '0')} (Act ${n.finaleAct || 1})</button>`
                  : '';

                return `
                <div class="ff-node-item ${nodeOpen ? 'is-open' : ''}">
                  <div class="ff-node-header" data-ff-node-toggle="${esc(n.id)}" role="button" tabindex="0" aria-expanded="${nodeOpen}">
                    <div>
                      <div class="ff-node-meta">Ch ${(n.chapters || []).join(', ')} · ${(n.models || []).length} models · ${(n.littleThings || []).length} little gems</div>
                      <h4 class="ff-node-title">${esc(n.title)}</h4>
                    </div>
                    <span class="ff-chevron-sm">${nodeOpen ? '▾' : '▸'}</span>
                  </div>
                  ${
                    !nodeOpen
                      ? `<div class="finale-tag-row" style="margin-top:8px;">${modelChips}</div>`
                      : `
                    <div class="ff-node-body">
                      <div class="finale-tag-row" style="margin-bottom:10px;">${modelChips}</div>
                      ${
                        this.filterMode !== 'traps'
                          ? `<div class="ff-little-box">
                              <strong class="ff-sublabel">💎 Little Things You Could Miss</strong>
                              <ul class="ff-bullet-list">${littleHtml}</ul>
                            </div>`
                          : ''
                      }
                      ${n.examTrap ? `<div class="ff-trap-box"><strong>⚠ Examiner Trap:</strong> ${esc(n.examTrap)}</div>` : ''}
                      ${formulaChips}
                      <div class="ff-action-bar">${epBtn}${chBtn}${cbeBtn}</div>
                    </div>`
                  }
                </div>`;
              })
              .join('')}
          </div>`
          : '';

        return `
        <section class="ff-pillar-card ff-theme-${esc(p.theme || 'blue')} ${isOpen ? 'is-open' : ''}">
          <div class="ff-pillar-head" data-ff-pillar-toggle="${esc(p.id)}" role="button" tabindex="0" aria-expanded="${isOpen}">
            <div>
              <div class="ff-pillar-code">${esc(p.code)}</div>
              <h3 class="ff-pillar-title">${esc(p.title)}</h3>
              <p class="ff-pillar-conn">${esc(p.connection)}</p>
            </div>
            <div class="ff-pillar-right">
              <span class="badge-pill badge-slate">${visibleNodes.length} branches</span>
              <span class="ff-chevron">${isOpen ? '▾' : '▸ Expand'}</span>
            </div>
          </div>
          <p class="ff-pillar-summary">${esc(p.summary)}</p>
          ${nodesHtml}
        </section>`;
      })
      .join('');

    mount.innerHTML = `${rootHtml}<div class="ff-pillars-grid">${pillarsHtml || '<div class="continue-card"><strong>No matching nodes found — try another model keyword.</strong></div>'}</div>`;

    // Attach listeners cleanly
    const rootToggle = document.getElementById('ffRootToggle');
    if (rootToggle) {
      const fn = () => {
        this.rootExpanded = !this.rootExpanded;
        this.render();
      };
      rootToggle.addEventListener('click', fn);
      rootToggle.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          fn();
        }
      });
    }

    mount.querySelectorAll('[data-ff-pillar-toggle]').forEach((el) => {
      const toggleFn = () => {
        const pid = el.dataset.ffPillarToggle;
        if (this.openPillars.has(pid)) this.openPillars.delete(pid);
        else this.openPillars.add(pid);
        this.render();
      };
      el.addEventListener('click', toggleFn);
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          toggleFn();
        }
      });
    });

    mount.querySelectorAll('[data-ff-node-toggle]').forEach((el) => {
      const toggleFn = () => {
        const nid = el.dataset.ffNodeToggle;
        if (this.openNodes.has(nid)) this.openNodes.delete(nid);
        else this.openNodes.add(nid);
        this.render();
      };
      el.addEventListener('click', toggleFn);
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          toggleFn();
        }
      });
    });

    mount.querySelectorAll('[data-ff-ep]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.onWatchEpisodeAct?.(Number(btn.dataset.ffEp), Number(btn.dataset.ffAct || 1));
      });
    });
    mount.querySelectorAll('[data-ff-formulas]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.onOpenChapterFormulas?.(Number(btn.dataset.ffFormulas));
      });
    });
    mount.querySelectorAll('[data-ff-cbe]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.onOpenCbeCase?.(btn.dataset.ffCbe);
      });
    });
  }
}
