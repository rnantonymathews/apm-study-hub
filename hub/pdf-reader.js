import * as pdfjsLib from './vendor/pdfjs/pdf.min.mjs';

pdfjsLib.GlobalWorkerOptions.workerSrc = './hub/vendor/pdfjs/pdf.worker.min.mjs';

export class PdfChapterReader {
  constructor(elements, { onPageChange, onProgressSave }) {
    this.el = elements;
    this.onPageChange = onPageChange || (() => {});
    this.onProgressSave = onProgressSave || (() => {});
    this.pdfDoc = null;
    this.loadingTask = null;
    this.currentPage = 1;
    this.numPages = 1;
    this.scaleMode = 'fit'; // 'fit' | number
    this.customScale = 1.0;
    this.currentUrl = null;
    this.observer = null;
    this.renderTokens = new Map();
    this.resizeTimer = null;

    this._bindEvents();
  }

  _bindEvents() {
    this.el.prevBtn.addEventListener('click', () => this.goToPage(this.currentPage - 1));
    this.el.nextBtn.addEventListener('click', () => this.goToPage(this.currentPage + 1));

    this.el.pageInput.addEventListener('change', () => {
      const val = parseInt(this.el.pageInput.value, 10);
      if (Number.isFinite(val)) this.goToPage(val);
    });

    this.el.zoomInBtn.addEventListener('click', () => {
      const base = this._effectiveBaseScale();
      this.scaleMode = 'custom';
      this.customScale = Math.min(2.6, Number((base + 0.2).toFixed(2)));
      this._recreateSlotsAndObserve(this.currentPage);
    });

    this.el.zoomOutBtn.addEventListener('click', () => {
      const base = this._effectiveBaseScale();
      this.scaleMode = 'custom';
      this.customScale = Math.max(0.55, Number((base - 0.2).toFixed(2)));
      this._recreateSlotsAndObserve(this.currentPage);
    });

    this.el.zoomFitBtn.addEventListener('click', () => {
      this.scaleMode = 'fit';
      this._recreateSlotsAndObserve(this.currentPage);
    });

    window.addEventListener('resize', () => {
      if (!this.pdfDoc || this.scaleMode !== 'fit') return;
      clearTimeout(this.resizeTimer);
      this.resizeTimer = setTimeout(() => {
        this._recreateSlotsAndObserve(this.currentPage);
      }, 220);
    });
  }

  _effectiveBaseScale() {
    if (this.scaleMode === 'custom') return this.customScale;
    const containerW = Math.max(280, (this.el.pagesContainer.clientWidth || window.innerWidth - 32) - 8);
    // Typical PDF page width ~ 595pt (A4)
    return Math.min(1.65, Math.max(0.55, containerW / 595));
  }

  async load(url, startPage = 1) {
    this.destroy();
    this.currentUrl = url;
    this.el.errorBox.classList.add('hidden');
    this.el.loadingBox.classList.remove('hidden');
    this.el.pagesContainer.innerHTML = '';

    try {
      const loadingTask = pdfjsLib.getDocument({
        url: encodeURI(url),
        cMapPacked: true,
      });
      this.loadingTask = loadingTask;
      const doc = await loadingTask.promise;
      if (this.loadingTask !== loadingTask) return;
      this.pdfDoc = doc;
      this.numPages = this.pdfDoc.numPages;
      this.currentPage = Math.max(1, Math.min(startPage || 1, this.numPages));
      this.el.pageTotal.textContent = `/ ${this.numPages}`;
      this.el.pageInput.max = String(this.numPages);
      this.el.pageInput.value = String(this.currentPage);
      this.el.loadingBox.classList.add('hidden');

      await this._recreateSlotsAndObserve(this.currentPage);
    } catch (err) {
      this.el.loadingBox.classList.add('hidden');
      this.el.errorBox.textContent = `Could not render PDF inline (${err.message}). Try "Open Raw PDF" above or ensure the local server is running.`;
      this.el.errorBox.classList.remove('hidden');
    }
  }

  async _recreateSlotsAndObserve(targetPage = 1) {
    if (!this.pdfDoc) return;
    if (this.observer) this.observer.disconnect();
    this.renderTokens.clear();
    this.el.pagesContainer.innerHTML = '';

    const firstPage = await this.pdfDoc.getPage(1);
    const containerW = Math.max(280, (this.el.pagesContainer.clientWidth || window.innerWidth - 32) - 8);
    const unscaledVp = firstPage.getViewport({ scale: 1 });
    const computedScale =
      this.scaleMode === 'fit'
        ? Math.min(1.8, Math.max(0.45, containerW / unscaledVp.width))
        : this.customScale;
    this.activeScale = computedScale;

    const estW = Math.round(unscaledVp.width * computedScale);
    const estH = Math.round(unscaledVp.height * computedScale);

    const frag = document.createDocumentFragment();
    for (let p = 1; p <= this.numPages; p++) {
      const slot = document.createElement('div');
      slot.className = 'pdf-page-slot';
      slot.dataset.page = String(p);
      slot.style.width = `${estW}px`;
      slot.style.minHeight = `${estH}px`;

      const badge = document.createElement('div');
      badge.className = 'pdf-page-badge';
      badge.textContent = `p. ${p}`;
      slot.appendChild(badge);
      frag.appendChild(slot);
    }
    this.el.pagesContainer.appendChild(frag);

    const visibleRatios = new Map();
    this.observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const pNum = Number(entry.target.dataset.page);
          if (entry.isIntersecting) {
            visibleRatios.set(pNum, entry.intersectionRatio);
            this._renderPageIntoSlot(entry.target, pNum);
          } else {
            visibleRatios.delete(pNum);
          }
        }
        if (visibleRatios.size > 0) {
          let bestPage = this.currentPage;
          let bestRatio = -1;
          for (const [pNum, ratio] of visibleRatios.entries()) {
            if (ratio > bestRatio) {
              bestRatio = ratio;
              bestPage = pNum;
            }
          }
          if (bestPage !== this.currentPage) {
            this.currentPage = bestPage;
            this.el.pageInput.value = String(bestPage);
            this.onPageChange(bestPage, this.numPages);
            this.onProgressSave(bestPage, this.numPages);
          }
        }
      },
      { root: null, rootMargin: '320px 0px', threshold: [0.05, 0.2, 0.4, 0.6, 0.8] }
    );

    for (const slot of this.el.pagesContainer.children) {
      this.observer.observe(slot);
    }

    if (targetPage > 1) {
      this.goToPage(targetPage, 'instant');
    } else {
      this.onPageChange(1, this.numPages);
    }
  }

  async _renderPageIntoSlot(slot, pageNum) {
    if (!this.pdfDoc || slot.dataset.rendered === '1' || slot.dataset.rendering === '1') return;
    slot.dataset.rendering = '1';
    const token = Symbol();
    this.renderTokens.set(pageNum, token);

    try {
      const page = await this.pdfDoc.getPage(pageNum);
      if (this.renderTokens.get(pageNum) !== token) return;

      const viewport = page.getViewport({ scale: this.activeScale || 1 });
      const dpr = Math.min(window.devicePixelRatio || 1, 2);

      const canvas = document.createElement('canvas');
      canvas.width = Math.floor(viewport.width * dpr);
      canvas.height = Math.floor(viewport.height * dpr);
      canvas.style.width = `${Math.floor(viewport.width)}px`;
      canvas.style.height = `${Math.floor(viewport.height)}px`;

      slot.style.width = `${Math.floor(viewport.width)}px`;
      slot.style.minHeight = `${Math.floor(viewport.height)}px`;

      const ctx = canvas.getContext('2d', { alpha: false });
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      await page.render({ canvasContext: ctx, viewport }).promise;
      if (this.renderTokens.get(pageNum) !== token) return;

      const existingCanvas = slot.querySelector('canvas');
      if (existingCanvas) existingCanvas.remove();
      slot.prepend(canvas);
      slot.dataset.rendered = '1';
    } catch {
      // Ignore canceled renders on quick page switches
    } finally {
      delete slot.dataset.rendering;
    }
  }

  goToPage(pageNum, behavior = 'smooth') {
    if (!this.pdfDoc) return;
    const target = Math.max(1, Math.min(pageNum, this.numPages));
    this.currentPage = target;
    this.el.pageInput.value = String(target);
    this.onPageChange(target, this.numPages);
    this.onProgressSave(target, this.numPages);

    const slot = this.el.pagesContainer.querySelector(`[data-page="${target}"]`);
    if (slot) {
      this._renderPageIntoSlot(slot, target);
      slot.scrollIntoView({ behavior, block: 'start' });
    }
  }

  destroy() {
    if (this.observer) {
      this.observer.disconnect();
      this.observer = null;
    }
    this.renderTokens.clear();
    if (this.loadingTask && typeof this.loadingTask.destroy === 'function') {
      try {
        Promise.resolve(this.loadingTask.destroy()).catch(() => {});
      } catch {}
    }
    this.loadingTask = null;
    if (this.pdfDoc) {
      try {
        if (typeof this.pdfDoc.destroy === 'function') {
          Promise.resolve(this.pdfDoc.destroy()).catch(() => {});
        } else if (typeof this.pdfDoc.cleanup === 'function') {
          Promise.resolve(this.pdfDoc.cleanup()).catch(() => {});
        }
      } catch {}
      this.pdfDoc = null;
    }
  }
}
