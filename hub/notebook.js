const COLORS = ['#0F172A', '#2563EB', '#059669', '#D97706', '#E11D48', '#7C3AED'];

export class BlankNotebookModal {
  constructor({ storageKey = 'apm_chapter_notebooks_v1' } = {}) {
    this.storageKey = storageKey;
    this.tool = 'pen'; // 'select' | 'pen' | 'text' | 'arrow' | 'rect' | 'diamond' | 'circle' | 'line' | 'eraser'
    this.color = COLORS[0];
    this.strokeWidth = 3;
    this.paper = 'blank'; // 'blank' | 'dots' | 'lines'
    this.items = [];
    this.redoStack = [];
    this.previewItem = null;
    this.draggingId = null;
    this.dragOffset = { x: 0, y: 0 };
    this.drawing = false;
    this.startPt = null;
    this.currentKey = 'general';
    this.canvas = null;
    this.ctx = null;
    this.textOverlay = null;
  }

  _loadAll() {
    try {
      const raw = localStorage.getItem(this.storageKey);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  }

  _saveCurrent() {
    const all = this._loadAll();
    all[this.currentKey] = { paper: this.paper, items: this.items };
    localStorage.setItem(this.storageKey, JSON.stringify(all));
  }

  open(docKey, title, openModalFn) {
    this.currentKey = docKey;
    const saved = this._loadAll()[docKey];
    this.items = Array.isArray(saved?.items) ? saved.items : [];
    this.paper = saved?.paper || 'blank';
    this.redoStack = [];
    this.previewItem = null;

    const tools = [
      { id: 'pen', label: '✎ Pen' },
      { id: 'text', label: 'T Text' },
      { id: 'arrow', label: '➔ Arrow' },
      { id: 'rect', label: '▭ Box' },
      { id: 'diamond', label: '◇ Decision' },
      { id: 'circle', label: '◯ Circle' },
      { id: 'line', label: '╱ Line' },
      { id: 'select', label: '✥ Move' },
      { id: 'eraser', label: '⌫ Erase' },
    ];

    const html = `
      <div class="nb-wrap">
        <div class="nb-toolbar">
          <div class="nb-group">
            ${tools.map((t) => `<button type="button" class="nb-btn ${this.tool === t.id ? 'active' : ''}" data-nb-tool="${t.id}">${t.label}</button>`).join('')}
          </div>
          <div class="nb-group">
            ${COLORS.map((c) => `<button type="button" class="nb-swatch ${this.color === c ? 'active' : ''}" data-nb-color="${c}" style="background:${c};" aria-label="Color ${c}"></button>`).join('')}
          </div>
          <div class="nb-group">
            <select id="nbStrokeSel" class="pill-btn-mini" aria-label="Stroke width">
              <option value="2">Fine</option>
              <option value="3" selected>Medium</option>
              <option value="6">Bold</option>
            </select>
            <select id="nbPaperSel" class="pill-btn-mini" aria-label="Paper style">
              <option value="blank" ${this.paper === 'blank' ? 'selected' : ''}>Blank</option>
              <option value="dots" ${this.paper === 'dots' ? 'selected' : ''}>Dotted</option>
              <option value="lines" ${this.paper === 'lines' ? 'selected' : ''}>Ruled</option>
            </select>
            <button type="button" class="pill-btn-mini" id="nbUndoBtn">Undo</button>
            <button type="button" class="pill-btn-mini" id="nbRedoBtn">Redo</button>
            <button type="button" class="pill-btn-mini" id="nbExportBtn">PNG</button>
            <button type="button" class="pill-btn-mini" id="nbClearBtn" style="color:var(--rose);">Clear</button>
          </div>
        </div>
        <div class="nb-canvas-stage" id="nbStage">
          <canvas id="nbCanvas" class="nb-canvas"></canvas>
          <input id="nbTextFloat" class="nb-text-float hidden" type="text" placeholder="Type text &amp; press Enter..." />
        </div>
      </div>
    `;

    openModalFn(`Notebook — ${title}`, html);

    this.canvas = document.getElementById('nbCanvas');
    this.ctx = this.canvas.getContext('2d');
    this.textOverlay = document.getElementById('nbTextFloat');

    this._resizeCanvas();
    this._bindToolbar();
    this._bindCanvasEvents();
    this._render();
  }

  _resizeCanvas() {
    const stage = document.getElementById('nbStage');
    if (!stage || !this.canvas) return;
    const rect = stage.getBoundingClientRect();
    const w = Math.max(260, Math.floor(rect.width || 760));
    const h = Math.max(220, Math.floor(rect.height || 380));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = w * dpr;
    this.canvas.height = h * dpr;
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.cssWidth = w;
    this.cssHeight = h;
  }

  _bindToolbar() {
    document.querySelectorAll('[data-nb-tool]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this._commitFloatingText();
        this.tool = btn.dataset.nbTool;
        document.querySelectorAll('[data-nb-tool]').forEach((b) => b.classList.toggle('active', b === btn));
        this.canvas.style.cursor = this.tool === 'text' ? 'text' : this.tool === 'select' ? 'grab' : 'crosshair';
      });
    });

    document.querySelectorAll('[data-nb-color]').forEach((sw) => {
      sw.addEventListener('click', () => {
        this.color = sw.dataset.nbColor;
        document.querySelectorAll('[data-nb-color]').forEach((s) => s.classList.toggle('active', s === sw));
      });
    });

    document.getElementById('nbStrokeSel').addEventListener('change', (e) => {
      this.strokeWidth = Number(e.target.value) || 3;
    });

    document.getElementById('nbPaperSel').addEventListener('change', (e) => {
      this.paper = e.target.value;
      this._saveCurrent();
      this._render();
    });

    document.getElementById('nbUndoBtn').addEventListener('click', () => {
      if (!this.items.length) return;
      this.redoStack.push(this.items.pop());
      this._saveCurrent();
      this._render();
    });

    document.getElementById('nbRedoBtn').addEventListener('click', () => {
      if (!this.redoStack.length) return;
      this.items.push(this.redoStack.pop());
      this._saveCurrent();
      this._render();
    });

    document.getElementById('nbClearBtn').addEventListener('click', () => {
      this.items = [];
      this.redoStack = [];
      this._saveCurrent();
      this._render();
    });

    document.getElementById('nbExportBtn').addEventListener('click', () => {
      const link = document.createElement('a');
      link.download = `StudyStation-${this.currentKey}.png`;
      link.href = this.canvas.toDataURL('image/png');
      link.click();
    });
  }

  _pt(e) {
    const r = this.canvas.getBoundingClientRect();
    return {
      x: Math.round(e.clientX - r.left),
      y: Math.round(e.clientY - r.top),
    };
  }

  _bindCanvasEvents() {
    const c = this.canvas;
    c.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      c.setPointerCapture(e.pointerId);
      const pt = this._pt(e);

      if (this.tool === 'text') {
        this._commitFloatingText();
        this._openFloatingText(pt.x, pt.y);
        return;
      }

      if (this.tool === 'eraser') {
        this.drawing = true;
        this._eraseNear(pt);
        return;
      }

      if (this.tool === 'select') {
        const hit = this._findHitItem(pt);
        if (hit) {
          this.draggingId = hit.id;
          this.dragOffset = { x: pt.x, y: pt.y };
        }
        return;
      }

      this.drawing = true;
      this.startPt = pt;
      this.redoStack = [];

      if (this.tool === 'pen') {
        this.previewItem = {
          id: `n-${Date.now()}`,
          type: 'pen',
          color: this.color,
          strokeWidth: this.strokeWidth,
          points: [pt],
        };
      } else {
        this.previewItem = {
          id: `n-${Date.now()}`,
          type: this.tool,
          color: this.color,
          strokeWidth: this.strokeWidth,
          x1: pt.x,
          y1: pt.y,
          x2: pt.x,
          y2: pt.y,
        };
      }
      this._render();
    });

    c.addEventListener('pointermove', (e) => {
      const pt = this._pt(e);
      if (this.tool === 'select' && this.draggingId) {
        const dx = pt.x - this.dragOffset.x;
        const dy = pt.y - this.dragOffset.y;
        this.dragOffset = pt;
        this._moveItem(this.draggingId, dx, dy);
        this._render();
        return;
      }
      if (!this.drawing) return;

      if (this.tool === 'eraser') {
        this._eraseNear(pt);
        return;
      }
      if (!this.previewItem) return;

      if (this.previewItem.type === 'pen') {
        this.previewItem.points.push(pt);
      } else {
        this.previewItem.x2 = pt.x;
        this.previewItem.y2 = pt.y;
      }
      this._render();
    });

    const finishPointer = () => {
      if (this.draggingId) {
        this.draggingId = null;
        this._saveCurrent();
        return;
      }
      if (!this.drawing) return;
      this.drawing = false;
      if (this.previewItem) {
        this.items.push(this.previewItem);
        this.previewItem = null;
        this._saveCurrent();
        this._render();
      }
    };

    c.addEventListener('pointerup', finishPointer);
    c.addEventListener('pointercancel', finishPointer);

    this.textOverlay.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        this._commitFloatingText();
      } else if (e.key === 'Escape') {
        this.textOverlay.value = '';
        this.textOverlay.classList.add('hidden');
      }
    });
    this.textOverlay.addEventListener('blur', () => this._commitFloatingText());
  }

  _openFloatingText(x, y) {
    this._pendingTextPos = { x, y };
    this.textOverlay.style.left = `${Math.min(x, (this.cssWidth || 300) - 180)}px`;
    this.textOverlay.style.top = `${Math.max(8, y - 16)}px`;
    this.textOverlay.style.color = this.color;
    this.textOverlay.value = '';
    this.textOverlay.classList.remove('hidden');
    setTimeout(() => this.textOverlay.focus(), 20);
  }

  _commitFloatingText() {
    if (!this.textOverlay || this.textOverlay.classList.contains('hidden')) return;
    const text = this.textOverlay.value.trim();
    this.textOverlay.classList.add('hidden');
    if (text && this._pendingTextPos) {
      this.items.push({
        id: `n-${Date.now()}`,
        type: 'text',
        color: this.color,
        fontSize: Math.max(15, 13 + this.strokeWidth * 1.4),
        x: this._pendingTextPos.x,
        y: this._pendingTextPos.y,
        text,
      });
      this.redoStack = [];
      this._saveCurrent();
      this._render();
    }
    this._pendingTextPos = null;
  }

  _itemBounds(item) {
    if (item.type === 'pen') {
      const xs = item.points.map((p) => p.x);
      const ys = item.points.map((p) => p.y);
      return { minX: Math.min(...xs) - 8, minY: Math.min(...ys) - 8, maxX: Math.max(...xs) + 8, maxY: Math.max(...ys) + 8 };
    }
    if (item.type === 'text') {
      const w = (item.text?.length || 4) * ((item.fontSize || 16) * 0.56);
      const h = item.fontSize || 16;
      return { minX: item.x - 6, minY: item.y - h, maxX: item.x + w + 6, maxY: item.y + 8 };
    }
    return {
      minX: Math.min(item.x1, item.x2) - 10,
      minY: Math.min(item.y1, item.y2) - 10,
      maxX: Math.max(item.x1, item.x2) + 10,
      maxY: Math.max(item.y1, item.y2) + 10,
    };
  }

  _findHitItem(pt) {
    for (let i = this.items.length - 1; i >= 0; i--) {
      const b = this._itemBounds(this.items[i]);
      if (pt.x >= b.minX && pt.x <= b.maxX && pt.y >= b.minY && pt.y <= b.maxY) {
        return this.items[i];
      }
    }
    return null;
  }

  _moveItem(id, dx, dy) {
    const it = this.items.find((x) => x.id === id);
    if (!it) return;
    if (it.type === 'pen') {
      it.points = it.points.map((p) => ({ x: p.x + dx, y: p.y + dy }));
    } else if (it.type === 'text') {
      it.x += dx;
      it.y += dy;
    } else {
      it.x1 += dx;
      it.y1 += dy;
      it.x2 += dx;
      it.y2 += dy;
    }
  }

  _eraseNear(pt) {
    const hit = this._findHitItem(pt);
    if (hit) {
      this.items = this.items.filter((x) => x.id !== hit.id);
      this._saveCurrent();
      this._render();
    }
  }

  _drawPaper() {
    const ctx = this.ctx;
    const w = this.cssWidth || 760;
    const h = this.cssHeight || 460;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, w, h);

    if (this.paper === 'dots') {
      ctx.fillStyle = '#CBD5E1';
      for (let x = 20; x < w; x += 22) {
        for (let y = 20; y < h; y += 22) {
          ctx.beginPath();
          ctx.arc(x, y, 1.1, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    } else if (this.paper === 'lines') {
      ctx.strokeStyle = '#E2E8F0';
      ctx.lineWidth = 1;
      for (let y = 28; y < h; y += 28) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
      }
      ctx.strokeStyle = '#FECDD3';
      ctx.beginPath();
      ctx.moveTo(48, 0);
      ctx.lineTo(48, h);
      ctx.stroke();
    }
  }

  _drawItem(item) {
    const ctx = this.ctx;
    ctx.save();
    ctx.strokeStyle = item.color || '#0F172A';
    ctx.fillStyle = item.color || '#0F172A';
    ctx.lineWidth = item.strokeWidth || 3;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    if (item.type === 'pen') {
      const pts = item.points || [];
      if (pts.length === 1) {
        ctx.beginPath();
        ctx.arc(pts[0].x, pts[0].y, (item.strokeWidth || 3) / 2, 0, Math.PI * 2);
        ctx.fill();
      } else if (pts.length > 1) {
        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y);
        for (let i = 1; i < pts.length - 1; i++) {
          const midX = (pts[i].x + pts[i + 1].x) / 2;
          const midY = (pts[i].y + pts[i + 1].y) / 2;
          ctx.quadraticCurveTo(pts[i].x, pts[i].y, midX, midY);
        }
        const last = pts[pts.length - 1];
        ctx.lineTo(last.x, last.y);
        ctx.stroke();
      }
    } else if (item.type === 'line') {
      ctx.beginPath();
      ctx.moveTo(item.x1, item.y1);
      ctx.lineTo(item.x2, item.y2);
      ctx.stroke();
    } else if (item.type === 'arrow') {
      const headLen = 11 + (item.strokeWidth || 3);
      const angle = Math.atan2(item.y2 - item.y1, item.x2 - item.x1);
      ctx.beginPath();
      ctx.moveTo(item.x1, item.y1);
      ctx.lineTo(item.x2, item.y2);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(item.x2, item.y2);
      ctx.lineTo(item.x2 - headLen * Math.cos(angle - Math.PI / 6), item.y2 - headLen * Math.sin(angle - Math.PI / 6));
      ctx.moveTo(item.x2, item.y2);
      ctx.lineTo(item.x2 - headLen * Math.cos(angle + Math.PI / 6), item.y2 - headLen * Math.sin(angle + Math.PI / 6));
      ctx.stroke();
    } else if (item.type === 'rect') {
      const x = Math.min(item.x1, item.x2);
      const y = Math.min(item.y1, item.y2);
      const w = Math.abs(item.x2 - item.x1);
      const h = Math.abs(item.y2 - item.y1);
      ctx.beginPath();
      ctx.roundRect ? ctx.roundRect(x, y, w, h, 8) : ctx.rect(x, y, w, h);
      ctx.stroke();
    } else if (item.type === 'diamond') {
      const cx = (item.x1 + item.x2) / 2;
      const cy = (item.y1 + item.y2) / 2;
      ctx.beginPath();
      ctx.moveTo(cx, item.y1);
      ctx.lineTo(item.x2, cy);
      ctx.lineTo(cx, item.y2);
      ctx.lineTo(item.x1, cy);
      ctx.closePath();
      ctx.stroke();
    } else if (item.type === 'circle') {
      const cx = (item.x1 + item.x2) / 2;
      const cy = (item.y1 + item.y2) / 2;
      const rx = Math.max(2, Math.abs(item.x2 - item.x1) / 2);
      const ry = Math.max(2, Math.abs(item.y2 - item.y1) / 2);
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
      ctx.stroke();
    } else if (item.type === 'text') {
      ctx.font = `600 ${item.fontSize || 16}px "Inter", -apple-system, BlinkMacSystemFont, sans-serif`;
      ctx.fillText(item.text || '', item.x, item.y);
    }
    ctx.restore();
  }

  _render() {
    if (!this.ctx) return;
    this._drawPaper();
    for (const item of this.items) this._drawItem(item);
    if (this.previewItem) this._drawItem(this.previewItem);
  }
}
