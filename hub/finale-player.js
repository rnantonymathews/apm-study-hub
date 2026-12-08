/**
 * Interactive 60fps HTML5 Canvas Stickman Sitcom Player for "The Finale" (~2-hr APM master series).
 * Renders Dan & Denitta at Study HQ, shifting comic whiteboard layouts, Trap Siren cues,
 * lightweight shared Sitcom SFX playback, clickable act jump pills, and formula/CBE drawers.
 */

const FINALE_STORAGE_KEY = 'apm_finale_progress_v1';

const PALETTE = {
  bgPaper: '#FAF8F2',
  bgWarm: '#FBF4E4',
  bgAlert: '#FFF3F4',
  dotGrid: '#CBD5E1',
  ink: '#1A2436',
  inkMuted: '#475569',
  blue: '#2563EB',
  blueSoft: '#DBEAFE',
  emerald: '#059669',
  emeraldSoft: '#D1FAE5',
  amber: '#D97706',
  amberSoft: '#FEF3C7',
  rose: '#E11D48',
  roseSoft: '#FFE4E6',
  indigo: '#4F46E5',
  indigoSoft: '#E0E7FF',
  white: '#FFFFFF',
};

const THEME_MAP = {
  blue: [PALETTE.blueSoft, PALETTE.blue],
  emerald: [PALETTE.emeraldSoft, PALETTE.emerald],
  amber: [PALETTE.amberSoft, PALETTE.amber],
  rose: [PALETTE.roseSoft, PALETTE.rose],
  indigo: [PALETTE.indigoSoft, PALETTE.indigo],
};

function clamp(v, lo = 0, hi = 1) {
  return Math.max(lo, Math.min(hi, v));
}

function easeOut(p) {
  const t = clamp(p);
  return 1 - (1 - t) * (1 - t) * (1 - t);
}

function subProg(p, start, span = 0.14) {
  return easeOut(clamp((p - start) / Math.max(0.01, span)));
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function roundRectPath(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function drawCard(ctx, x, y, w, h, { fill = PALETTE.white, stroke = PALETTE.ink, lineWidth = 2.4, radius = 14, prog = 1, active = false } = {}) {
  const pr = easeOut(prog);
  if (pr <= 0.03) return;
  ctx.save();
  ctx.globalAlpha = clamp(pr * 1.15);
  const offsetY = (1 - pr) * 14;
  ctx.translate(0, offsetY);

  // Drop shadow
  ctx.fillStyle = 'rgba(26, 36, 54, 0.07)';
  roundRectPath(ctx, x + 3, y + 4, w, h, radius);
  ctx.fill();

  ctx.fillStyle = fill;
  roundRectPath(ctx, x, y, w, h, radius);
  ctx.fill();

  ctx.strokeStyle = stroke;
  ctx.lineWidth = active ? lineWidth + 1.2 : lineWidth;
  ctx.stroke();
  ctx.restore();
}

function wrapLines(ctx, text, maxWidth, maxLines = 3) {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const lines = [];
  let cur = words[0];
  for (let i = 1; i < words.length; i++) {
    const candidate = `${cur} ${words[i]}`;
    if (ctx.measureText(candidate).width <= maxWidth) {
      cur = candidate;
    } else {
      lines.push(cur);
      if (lines.length >= maxLines) break;
      cur = words[i];
    }
  }
  if (lines.length < maxLines && cur) lines.push(cur);
  if (lines.length === maxLines && words.join(' ') !== lines.join(' ')) {
    let last = lines[maxLines - 1];
    while (last.length > 6 && ctx.measureText(`${last}…`).width > maxWidth) {
      last = last.slice(0, -1).trimEnd();
    }
    lines[maxLines - 1] = `${last}…`;
  }
  return lines;
}

function drawWrappedText(ctx, text, x, y, maxWidth, lineHeight, { font = '600 14px "Plus Jakarta Sans", sans-serif', color = PALETTE.ink, align = 'left', maxLines = 3 } = {}) {
  ctx.save();
  ctx.font = font;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'top';
  const lines = wrapLines(ctx, text, maxWidth, maxLines);
  for (let i = 0; i < lines.length; i++) {
    ctx.fillText(lines[i], x, y + i * lineHeight);
  }
  ctx.restore();
}

/**
 * Animated Stickman figure for Dan & Denitta with pose, prop, and speech lip-sync.
 */
function drawStickman(ctx, cx, baseY, role, timeSec, speaking, pose = 'idle', prop = '') {
  ctx.save();
  const accent = role === 'dan' ? PALETTE.blue : PALETTE.emerald;
  const soft = role === 'dan' ? PALETTE.blueSoft : PALETTE.emeraldSoft;
  const facing = role === 'dan' ? 1 : -1;
  const bounce = speaking ? Math.abs(Math.sin(timeSec * 8)) * 5 : Math.sin(timeSec * 2.2) * 1.6;
  const hipY = baseY - 56 - bounce;
  const shoulderY = hipY - 52;
  const headY = shoulderY - 30;
  const mouthOpen = speaking ? 2.5 + Math.abs(Math.sin(timeSec * 16)) * 5.5 : 0;

  // Floor shadow & speaker halo
  ctx.fillStyle = soft;
  ctx.beginPath();
  ctx.ellipse(cx, baseY + 2, speaking ? 42 : 30, 8, 0, 0, Math.PI * 2);
  ctx.fill();
  if (speaking) {
    ctx.strokeStyle = accent;
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  // Legs
  ctx.strokeStyle = PALETTE.ink;
  ctx.lineWidth = 4.2;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(cx, hipY);
  ctx.lineTo(cx - 18, baseY);
  ctx.moveTo(cx, hipY);
  ctx.lineTo(cx + 18, baseY);
  ctx.stroke();

  // Shoes
  ctx.fillStyle = accent;
  ctx.beginPath();
  ctx.ellipse(cx - 20, baseY + 1, 8, 4.5, 0, 0, Math.PI * 2);
  ctx.ellipse(cx + 20, baseY + 1, 8, 4.5, 0, 0, Math.PI * 2);
  ctx.fill();

  // Torso
  ctx.strokeStyle = PALETTE.ink;
  ctx.lineWidth = 4.6;
  ctx.beginPath();
  ctx.moveTo(cx, hipY);
  ctx.lineTo(cx, shoulderY);
  ctx.stroke();

  // Character outfit accent (Dan tie / Denitta vest + ponytail)
  if (role === 'dan') {
    ctx.fillStyle = PALETTE.blue;
    ctx.beginPath();
    ctx.moveTo(cx, shoulderY + 5);
    ctx.lineTo(cx - 6, shoulderY + 22);
    ctx.lineTo(cx, shoulderY + 34);
    ctx.lineTo(cx + 6, shoulderY + 22);
    ctx.closePath();
    ctx.fill();
  } else {
    ctx.fillStyle = PALETTE.emerald;
    ctx.beginPath();
    ctx.moveTo(cx - 11, shoulderY + 3);
    ctx.lineTo(cx + 11, shoulderY + 3);
    ctx.lineTo(cx + 6, shoulderY + 28);
    ctx.lineTo(cx - 6, shoulderY + 28);
    ctx.closePath();
    ctx.fill();
  }

  // Arms by pose
  const wave = speaking ? Math.sin(timeSec * 6.5) * 14 : Math.sin(timeSec * 1.8) * 3;
  ctx.strokeStyle = PALETTE.ink;
  ctx.lineWidth = 3.8;
  ctx.beginPath();
  if (pose === 'celebrate') {
    ctx.moveTo(cx, shoulderY + 5);
    ctx.lineTo(cx - 26, shoulderY - 26 - wave * 0.4);
    ctx.moveTo(cx, shoulderY + 5);
    ctx.lineTo(cx + 26, shoulderY - 26 + wave * 0.4);
  } else if (pose === 'panic') {
    ctx.moveTo(cx, shoulderY + 5);
    ctx.lineTo(cx - 24, headY - 8 + wave * 0.5);
    ctx.moveTo(cx, shoulderY + 5);
    ctx.lineTo(cx + 24, headY - 8 - wave * 0.5);
  } else if (pose === 'point_board') {
    ctx.moveTo(cx, shoulderY + 6);
    ctx.lineTo(cx + facing * 46, shoulderY - 12 + wave * 0.35);
    ctx.moveTo(cx, shoulderY + 6);
    ctx.lineTo(cx - facing * 18, shoulderY + 22);
  } else if (pose === 'coffee') {
    ctx.moveTo(cx, shoulderY + 6);
    ctx.lineTo(cx + facing * 24, shoulderY + 4);
    ctx.moveTo(cx, shoulderY + 6);
    ctx.lineTo(cx - facing * 16, shoulderY + 24);
  } else {
    ctx.moveTo(cx, shoulderY + 6);
    ctx.lineTo(cx + facing * 30, shoulderY - 4 + wave * 0.5);
    ctx.moveTo(cx, shoulderY + 6);
    ctx.lineTo(cx - facing * 18, shoulderY + 24);
  }
  ctx.stroke();

  // Sitcom Props!
  if (pose === 'coffee' || prop === 'coffee') {
    const mx = cx + facing * 26;
    const my = shoulderY - 3;
    ctx.fillStyle = PALETTE.amberSoft;
    ctx.strokeStyle = PALETTE.ink;
    ctx.lineWidth = 2;
    roundRectPath(ctx, mx - 7, my - 6, 14, 15, 3);
    ctx.fill();
    ctx.stroke();
    // Rising steam squiggles
    ctx.strokeStyle = '#94A3B8';
    ctx.lineWidth = 1.6;
    const steamOff = (timeSec * 16) % 10;
    ctx.beginPath();
    ctx.moveTo(mx - 2, my - 9 - steamOff * 0.4);
    ctx.lineTo(mx + 2, my - 16 - steamOff * 0.4);
    ctx.stroke();
  } else if (role === 'denitta' && (pose === 'point_board' || pose === 'explain' || speaking)) {
    const handX = cx - 44;
    const handY = shoulderY - 10 + wave * 0.35;
    ctx.strokeStyle = PALETTE.emerald;
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(handX, handY);
    ctx.lineTo(handX - 58, handY - 26);
    ctx.stroke();
    ctx.fillStyle = PALETTE.amber;
    ctx.beginPath();
    ctx.arc(handX - 58, handY - 26, 4.5, 0, Math.PI * 2);
    ctx.fill();
  }

  // Head
  ctx.fillStyle = PALETTE.white;
  ctx.strokeStyle = PALETTE.ink;
  ctx.lineWidth = 3.6;
  ctx.beginPath();
  ctx.arc(cx, headY, 24, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Hair / Ponytail
  if (role === 'dan') {
    ctx.strokeStyle = PALETTE.ink;
    ctx.lineWidth = 2.6;
    for (let i = -2; i <= 2; i++) {
      ctx.beginPath();
      ctx.moveTo(cx + i * 6, headY - 22);
      ctx.lineTo(cx + i * 7, headY - 31 - (pose === 'panic' ? 5 : 0));
      ctx.stroke();
    }
  } else {
    ctx.fillStyle = PALETTE.ink;
    ctx.beginPath();
    ctx.moveTo(cx + 21, headY - 7);
    ctx.lineTo(cx + 36, headY - 14);
    ctx.lineTo(cx + 39, headY + 4);
    ctx.lineTo(cx + 22, headY + 1);
    ctx.closePath();
    ctx.fill();
  }

  // Glasses & Eyes
  ctx.strokeStyle = accent;
  ctx.lineWidth = 2;
  ctx.strokeRect(cx - 13, headY - 9, 10, 8);
  ctx.strokeRect(cx + 3, headY - 9, 10, 8);
  ctx.fillStyle = PALETTE.ink;
  ctx.beginPath();
  ctx.arc(cx - 8, headY - 5, 2.1, 0, Math.PI * 2);
  ctx.arc(cx + 8, headY - 5, 2.1, 0, Math.PI * 2);
  ctx.fill();

  // Panic sweat drop
  if (pose === 'panic') {
    ctx.fillStyle = PALETTE.blue;
    ctx.beginPath();
    ctx.arc(cx - 28, headY - 10 + Math.sin(timeSec * 8) * 3, 3.5, 0, Math.PI * 2);
    ctx.fill();
  }

  // Mouth
  if (speaking) {
    ctx.fillStyle = PALETTE.rose;
    ctx.beginPath();
    ctx.ellipse(cx, headY + 10, 6.5, mouthOpen * 0.65 + 1.5, 0, 0, Math.PI * 2);
    ctx.fill();
  } else if (pose === 'panic') {
    ctx.strokeStyle = PALETTE.rose;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(cx - 8, headY + 11);
    ctx.lineTo(cx, headY + 7);
    ctx.lineTo(cx + 8, headY + 11);
    ctx.stroke();
  } else {
    ctx.strokeStyle = PALETTE.ink;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.arc(cx, headY + 6, 8, 0.25, Math.PI - 0.25);
    ctx.stroke();
  }

  // Nameplate pill
  const tagW = 104;
  drawCard(ctx, cx - tagW / 2, baseY + 16, tagW, 28, {
    fill: speaking ? accent : soft,
    stroke: accent,
    lineWidth: 2,
    radius: 14,
  });
  ctx.font = '800 12px "Plus Jakarta Sans", sans-serif';
  ctx.fillStyle = speaking ? PALETTE.white : accent;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(role === 'dan' ? (speaking ? 'DAN · LIVE' : 'DAN') : (speaking ? 'DENITTA · LIVE' : 'DENITTA'), cx, baseY + 30);

  ctx.restore();
}

function drawMiniExaminer(ctx, cx, cy, timeSec) {
  ctx.save();
  const bob = Math.sin(timeSec * 5) * 3;
  ctx.translate(cx, cy + bob);
  ctx.strokeStyle = PALETTE.rose;
  ctx.fillStyle = PALETTE.roseSoft;
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.arc(0, -14, 11, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(0, -3);
  ctx.lineTo(0, 14);
  ctx.moveTo(-10, 4);
  ctx.lineTo(10, 4);
  ctx.stroke();
  // Angry V-brows
  ctx.beginPath();
  ctx.moveTo(-5, -17);
  ctx.lineTo(-1, -15);
  ctx.moveTo(5, -17);
  ctx.lineTo(1, -15);
  ctx.stroke();
  ctx.restore();
}

/**
 * Draw sitcom act storyboard inside the center whiteboard area (x: 230..1050, y: 100..570).
 */
function drawActBoard(ctx, act, p, timeSec, episode) {
  const layout = act?.layout || 'chapter_summary';
  const spec = act?.spec || {};
  const bx = 228;
  const by = 100;
  const bw = 824;
  const bh = 472;

  // Main Whiteboard frame
  drawCard(ctx, bx, by, bw, bh, {
    fill: layout === 'exam_sketch' ? '#FFF8F8' : PALETTE.white,
    stroke: layout === 'exam_sketch' ? PALETTE.rose : '#CBD5E1',
    lineWidth: 2.5,
    radius: 22,
  });

  if (layout === 'cold_open') {
    drawCard(ctx, bx + 28, by + 24, bw - 56, 62, { fill: PALETTE.amberSoft, stroke: PALETTE.amber, radius: 14, prog: subProg(p, 0, 0.14) });
    ctx.font = '800 20px "Plus Jakarta Sans", sans-serif';
    ctx.fillStyle = PALETTE.amber;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`SITCOM COLD OPEN · ${spec.setting || episode.themeSetting || '2 AM STUDY HQ'}`, 640, by + 55);

    drawCard(ctx, bx + 48, by + 114, bw - 96, 200, { fill: PALETTE.blueSoft, stroke: PALETTE.blue, radius: 18, prog: subProg(p, 0.12, 0.18), active: true });
    drawWrappedText(ctx, spec.hookHeadline || episode.coldOpenGag || 'Emergency Exam Revision Tonight!', bx + 78, by + 138, bw - 156, 30, {
      font: '800 22px "Plus Jakarta Sans", sans-serif',
      color: PALETTE.ink,
      maxLines: 3,
    });
    drawWrappedText(ctx, spec.subLine || 'All Models, Niche Frameworks, 123 Formulas & Exam Blueprints Ahead...', bx + 78, by + 236, bw - 156, 22, {
      font: '600 15px "Plus Jakarta Sans", sans-serif',
      color: PALETTE.inkMuted,
      maxLines: 2,
    });

    const tags = (spec.starring || episode.models || []).slice(0, 4);
    tags.forEach((tg, i) => {
      const pr = subProg(p, 0.35 + i * 0.12, 0.14);
      const tx = bx + 48 + (i % 2) * 370;
      const ty = by + 340 + Math.floor(i / 2) * 56;
      drawCard(ctx, tx, ty, 350, 44, { fill: PALETTE.white, stroke: PALETTE.indigo, radius: 11, prog: pr });
      ctx.font = '700 13px "Plus Jakarta Sans", sans-serif';
      ctx.fillStyle = PALETTE.indigo;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(`★ ${String(tg).slice(0, 40)}`, tx + 14, ty + 22);
    });
    return;
  }

  if (layout === 'title_card') {
    const pulse = Math.sin(timeSec * 4) * 3;
    drawCard(ctx, bx + 44, by + 44, bw - 88, 384, { fill: PALETTE.indigoSoft, stroke: PALETTE.indigo, lineWidth: 3.5, radius: 24, prog: subProg(p, 0, 0.18), active: true });
    ctx.font = '800 15px "JetBrains Mono", monospace';
    ctx.fillStyle = PALETTE.indigo;
    ctx.textAlign = 'center';
    ctx.fillText(`THE FINALE · SEASON 1 · EPISODE ${String(episode.ep).padStart(2, '0')}`, 640, by + 98);

    drawWrappedText(ctx, `"${episode.title}"`, 640, by + 132 + pulse * 0.4, bw - 150, 38, {
      font: '800 30px "Plus Jakarta Sans", sans-serif',
      color: PALETTE.ink,
      align: 'center',
      maxLines: 2,
    });
    drawWrappedText(ctx, episode.tagline || '', 640, by + 232, bw - 160, 24, {
      font: '600 16px "Plus Jakarta Sans", sans-serif',
      color: PALETTE.inkMuted,
      align: 'center',
      maxLines: 2,
    });

    const cast = ['Starring: Dan (Panicked Candidate)', 'Denitta (Senior APM Tutor)', 'Special Guest: Examiner Trap Siren'];
    cast.forEach((c, idx) => {
      const pr = subProg(p, 0.28 + idx * 0.14, 0.16);
      drawCard(ctx, bx + 124, by + 292 + idx * 42, bw - 248, 34, { fill: PALETTE.white, stroke: idx === 2 ? PALETTE.rose : PALETTE.emerald, radius: 10, prog: pr });
      ctx.font = '700 13px "Plus Jakarta Sans", sans-serif';
      ctx.fillStyle = idx === 2 ? PALETTE.rose : PALETTE.emerald;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(c, 640, by + 309 + idx * 42);
    });
    return;
  }

  // Banner header for Acts 3..N
  const bannerColors = layout === 'micro_spotlight'
    ? [PALETTE.amberSoft, PALETTE.amber]
    : layout === 'exam_sketch'
    ? [PALETTE.roseSoft, PALETTE.rose]
    : layout === 'formula_lab'
    ? [PALETTE.indigoSoft, PALETTE.indigo]
    : [PALETTE.blueSoft, PALETTE.blue];

  drawCard(ctx, bx + 22, by + 18, bw - 44, 52, { fill: bannerColors[0], stroke: bannerColors[1], radius: 14 });
  ctx.font = '800 18px "Plus Jakarta Sans", sans-serif';
  ctx.fillStyle = bannerColors[1];
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(spec.bannerTitle || act.actLabel || episode.title).slice(0, 64), 640, by + 44);

  if (layout === 'exam_sketch') {
    // Rotating red Trap Siren badge
    const blink = Math.sin(timeSec * 9) > 0;
    drawCard(ctx, bx + bw - 196, by + 25, 166, 38, {
      fill: blink ? PALETTE.rose : PALETTE.amber,
      stroke: PALETTE.white,
      radius: 19,
    });
    ctx.font = '800 12px "JetBrains Mono", monospace';
    ctx.fillStyle = PALETTE.white;
    ctx.fillText('TRAP SIREN ON', bx + bw - 113, by + 44);
    drawMiniExaminer(ctx, bx + 54, by + 48, timeSec);
  }

  if (layout === 'models_atlas' || layout === 'micro_spotlight') {
    const cards = (spec.cards || []).slice(0, 6);
    const cols = cards.length <= 4 ? 2 : 3;
    const cardW = cols === 2 ? 372 : 244;
    const cardH = cards.length <= 2 ? 310 : 174;
    cards.forEach((c, idx) => {
      const st = 0.06 + idx * 0.13;
      const pr = subProg(p, st, 0.12);
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const cx = bx + 26 + col * (cardW + 16);
      const cy = by + 88 + row * (cardH + 16);
      const [bg, bd] = THEME_MAP[c.theme] || THEME_MAP.blue;
      const isActive = p >= st && p < st + 0.22;
      drawCard(ctx, cx, cy, cardW, cardH, { fill: bg, stroke: bd, radius: 15, prog: pr, active: isActive });
      drawWrappedText(ctx, c.title || '', cx + 14, cy + 14, cardW - 28, 19, {
        font: '800 15px "Plus Jakarta Sans", sans-serif',
        color: bd,
        maxLines: 2,
      });
      drawWrappedText(ctx, c.detail || c.sub || '', cx + 14, cy + 56, cardW - 28, 18, {
        font: '600 13px "Plus Jakarta Sans", sans-serif',
        color: PALETTE.ink,
        maxLines: 4,
      });
      if (c.trap) {
        drawWrappedText(ctx, `! ${c.trap}`, cx + 14, cy + cardH - 36, cardW - 28, 15, {
          font: '700 11px "Plus Jakarta Sans", sans-serif',
          color: PALETTE.rose,
          maxLines: 2,
        });
      }
    });
    return;
  }

  if (layout === 'formula_lab') {
    const fms = (spec.formulas || []).slice(0, 4);
    const cardH = fms.length <= 3 ? 110 : 82;
    const gap = fms.length <= 3 ? 14 : 10;
    fms.forEach((f, idx) => {
      const st = 0.08 + idx * 0.18;
      const pr = subProg(p, st, 0.14);
      const [bg, bd] = THEME_MAP[f.theme] || THEME_MAP.indigo;
      const fy = by + 86 + idx * (cardH + gap);
      drawCard(ctx, bx + 26, fy, bw - 52, cardH, { fill: bg, stroke: bd, radius: 14, prog: pr, active: p >= st && p < st + 0.22 });
      ctx.font = '800 15px "Plus Jakarta Sans", sans-serif';
      ctx.fillStyle = bd;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(String(f.name || '').slice(0, 44), bx + 42, fy + 10);

      drawCard(ctx, bx + 40, fy + 34, bw - 80, 34, { fill: PALETTE.white, stroke: bd, lineWidth: 1.5, radius: 8, prog: pr });
      ctx.font = '700 13px "JetBrains Mono", monospace';
      ctx.fillStyle = PALETTE.ink;
      ctx.textBaseline = 'middle';
      ctx.fillText(String(f.equation || '').slice(0, 68), bx + 52, fy + 51);

      if (cardH >= 100 && f.takeaway) {
        ctx.font = '600 12px "Plus Jakarta Sans", sans-serif';
        ctx.fillStyle = PALETTE.rose;
        ctx.textBaseline = 'top';
        ctx.fillText(`Tip: ${String(f.takeaway).slice(0, 74)}`, bx + 42, fy + 76);
      }
    });
    return;
  }

  if (layout === 'compare_split' || layout === 'pros_cons') {
    const leftItems = (spec.leftItems || spec.pros || []).slice(0, 4);
    const rightItems = (spec.rightItems || spec.cons || []).slice(0, 4);
    drawCard(ctx, bx + 24, by + 86, 376, 362, { fill: PALETTE.emeraldSoft, stroke: PALETTE.emerald, radius: 16, prog: subProg(p, 0.05, 0.14) });
    ctx.font = '800 16px "Plus Jakarta Sans", sans-serif';
    ctx.fillStyle = PALETTE.emerald;
    ctx.textAlign = 'center';
    ctx.fillText(String(spec.leftTitle || 'STRENGTHS / SIDE A').slice(0, 32), bx + 212, by + 110);
    leftItems.forEach((it, idx) => {
      const pr = subProg(p, 0.14 + idx * 0.1, 0.12);
      const ry = by + 138 + idx * 72;
      drawCard(ctx, bx + 40, ry, 344, 58, { fill: PALETTE.white, stroke: PALETTE.emerald, lineWidth: 1.8, radius: 11, prog: pr });
      drawWrappedText(ctx, `✓ ${it}`, bx + 54, ry + 10, 316, 18, { font: '600 13px "Plus Jakarta Sans", sans-serif', maxLines: 2 });
    });

    drawCard(ctx, bx + 424, by + 86, 376, 362, { fill: PALETTE.roseSoft, stroke: PALETTE.rose, radius: 16, prog: subProg(p, 0.4, 0.14) });
    ctx.font = '800 16px "Plus Jakarta Sans", sans-serif';
    ctx.fillStyle = PALETTE.rose;
    ctx.textAlign = 'center';
    ctx.fillText(String(spec.rightTitle || 'TRAPS / SIDE B').slice(0, 32), bx + 612, by + 110);
    rightItems.forEach((it, idx) => {
      const pr = subProg(p, 0.48 + idx * 0.1, 0.12);
      const ry = by + 138 + idx * 72;
      drawCard(ctx, bx + 440, ry, 344, 58, { fill: PALETTE.white, stroke: PALETTE.rose, lineWidth: 1.8, radius: 11, prog: pr });
      drawWrappedText(ctx, `! ${it}`, bx + 454, ry + 10, 316, 18, { font: '600 13px "Plus Jakarta Sans", sans-serif', maxLines: 2 });
    });
    return;
  }

  // Default: chapter_summary, exam_sketch, cliffhanger_tag -> clean stacked cards + hero callout
  const items = (spec.items || spec.archetypes || spec.rules || []).slice(0, 4);
  const topCallout = spec.summary || spec.scenario || spec.cliffhanger || '';
  if (topCallout) {
    drawCard(ctx, bx + 26, by + 86, bw - 52, 74, {
      fill: layout === 'cliffhanger_tag' ? PALETTE.amberSoft : PALETTE.blueSoft,
      stroke: layout === 'cliffhanger_tag' ? PALETTE.amber : PALETTE.blue,
      radius: 14,
      prog: subProg(p, 0.04, 0.14),
    });
    drawWrappedText(ctx, topCallout, bx + 44, by + 100, bw - 88, 22, {
      font: '700 15px "Plus Jakarta Sans", sans-serif',
      color: PALETTE.ink,
      maxLines: 2,
    });
  }
  const baseListY = topCallout ? by + 176 : by + 90;
  const rowH = topCallout ? 64 : 82;
  items.forEach((it, idx) => {
    const obj = typeof it === 'string' ? { title: it, sub: '' } : it;
    const st = 0.12 + idx * 0.16;
    const pr = subProg(p, st, 0.12);
    const ry = baseListY + idx * (rowH + 10);
    const isExam = layout === 'exam_sketch';
    drawCard(ctx, bx + 26, ry, bw - 52, rowH, {
      fill: PALETTE.white,
      stroke: isExam ? PALETTE.rose : PALETTE.indigo,
      radius: 13,
      prog: pr,
      active: p >= st && p < st + 0.2,
    });
    ctx.font = '800 14px "Plus Jakarta Sans", sans-serif';
    ctx.fillStyle = isExam ? PALETTE.rose : PALETTE.indigo;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(`${idx + 1}. ${String(obj.title || obj.verb || '').slice(0, 64)}`, bx + 42, ry + 10);
    if (obj.sub || obj.blueprint) {
      drawWrappedText(ctx, obj.sub || obj.blueprint, bx + 42, ry + 32, bw - 88, 17, {
        font: '600 12.5px "Plus Jakarta Sans", sans-serif',
        color: PALETTE.inkMuted,
        maxLines: 2,
      });
    }
  });
}

export class FinaleSitcomPlayer {
  constructor({ onOpenCbeCase, onOpenChapterFormulas, onEpisodeProgress } = {}) {
    this.onOpenCbeCase = onOpenCbeCase;
    this.onOpenChapterFormulas = onOpenChapterFormulas;
    this.onEpisodeProgress = onEpisodeProgress;

    this.series = null;
    this.episodes = [];
    this.activeEp = null;
    this.shelfMode = 'episodes'; // 'episodes' | 'flowchart'
    this.drawerTab = 'transcript'; // 'transcript' | 'vault'
    this.sfxEnabled = true;

    this.audioEl = null;
    this.isPlaying = false;
    this.rafId = null;
    this.lastCueIdx = -1;
    this.lastActIdx = -1;
    this.seekDragging = false;

    this.sfxCtx = null;
    this.sfxBuffers = new Map();
    this.sfxLastPlayedAt = 0;

    this.progress = this._loadProgress();
  }

  _loadProgress() {
    try {
      return JSON.parse(localStorage.getItem(FINALE_STORAGE_KEY) || '{}') || {};
    } catch {
      return {};
    }
  }

  _saveProgress(epNum, timeSec, durationSec) {
    if (!epNum || !durationSec) return;
    const prev = this.progress[epNum] || {};
    const pct = Math.min(100, Math.round((timeSec / durationSec) * 100));
    this.progress[epNum] = {
      timeSec: Math.round(timeSec),
      durationSec: Math.round(durationSec),
      pct: Math.max(prev.pct || 0, pct),
      completed: prev.completed || pct >= 92,
      updatedAt: Date.now(),
    };
    try {
      localStorage.setItem(FINALE_STORAGE_KEY, JSON.stringify(this.progress));
    } catch {
      // Ignore quota issues
    }
    this.onEpisodeProgress?.();
  }

  async loadSeriesData() {
    try {
      const res = await fetch('./hub/data/finale-series.json');
      if (!res.ok) return;
      this.series = await res.json();
      this.episodes = Array.isArray(this.series?.episodes) ? this.series.episodes : [];
    } catch {
      this.series = null;
      this.episodes = [];
    }
  }

  bindDom() {
    this.audioEl = document.getElementById('finaleAudioEl');
    document.getElementById('finaleBackBtn')?.addEventListener('click', () => {
      this.stopPlayback();
      document.getElementById('read-finale-view')?.classList.add('hidden');
      document.getElementById('read-chapters-view')?.classList.remove('hidden');
    });

    document.getElementById('finaleSearch')?.addEventListener('input', () => this.renderShelf());
    document.getElementById('finaleFilterSelect')?.addEventListener('change', () => this.renderShelf());
    document.getElementById('finaleOpenFlowBtn')?.addEventListener('click', () => this.setShelfMode('flowchart'));
    document.querySelectorAll('#finaleShelfModeToggle [data-finale-shelf-tab]').forEach((btn) => {
      btn.addEventListener('click', () => this.setShelfMode(btn.dataset.finaleShelfTab || 'episodes'));
    });

    document.getElementById('finalePlayerBackBtn')?.addEventListener('click', () => {
      this.stopPlayback();
      document.getElementById('finalePlayerWrap')?.classList.add('hidden');
      document.getElementById('finaleShelfWrap')?.classList.remove('hidden');
      this.renderShelf();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });

    document.getElementById('finalePlayBtn')?.addEventListener('click', () => this.togglePlay());
    document.getElementById('finaleRewBtn')?.addEventListener('click', () => this.seekRelative(-15));
    document.getElementById('finaleFwdBtn')?.addEventListener('click', () => this.seekRelative(15));
    document.getElementById('finalePrevEpBtn')?.addEventListener('click', () => this.stepEpisode(-1));
    document.getElementById('finaleNextEpBtn')?.addEventListener('click', () => this.stepEpisode(1));

    document.getElementById('finaleSpeedSelect')?.addEventListener('change', (e) => {
      const r = parseFloat(e.target.value || '1');
      if (this.audioEl) this.audioEl.playbackRate = r;
    });

    document.getElementById('finaleSfxToggle')?.addEventListener('click', () => {
      this.sfxEnabled = !this.sfxEnabled;
      const btn = document.getElementById('finaleSfxToggle');
      if (btn) {
        btn.textContent = this.sfxEnabled ? '🔊 SFX On' : '🔇 SFX Off';
        btn.classList.toggle('active', this.sfxEnabled);
      }
    });

    document.getElementById('finaleFullscreenBtn')?.addEventListener('click', () => {
      const stage = document.getElementById('finaleStageShell');
      if (!stage) return;
      if (document.fullscreenElement) {
        document.exitFullscreen().catch(() => {});
      } else if (stage.requestFullscreen) {
        stage.requestFullscreen().catch(() => {});
      }
    });

    document.querySelectorAll('#finaleDrawerToggle [data-finale-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.drawerTab = btn.dataset.finaleTab || 'transcript';
        document.querySelectorAll('#finaleDrawerToggle [data-finale-tab]').forEach((b) => {
          b.classList.toggle('active', b === btn);
        });
        this.renderDrawer();
      });
    });

    const seekEl = document.getElementById('finaleSeekBar');
    if (seekEl) {
      seekEl.addEventListener('input', () => {
        this.seekDragging = true;
        const dur = this._getDuration();
        const t = (Number(seekEl.value) / 1000) * dur;
        document.getElementById('finaleTimeCurrent').textContent = this._fmtTime(t);
        this.drawFrameAt(t);
      });
      seekEl.addEventListener('change', () => {
        const dur = this._getDuration();
        const t = (Number(seekEl.value) / 1000) * dur;
        this.seekDragging = false;
        this.seekTo(t);
      });
    }

    if (this.audioEl) {
      this.audioEl.addEventListener('loadedmetadata', () => {
        const dur = this._getDuration();
        document.getElementById('finaleTimeTotal').textContent = this._fmtTime(dur);
      });
      this.audioEl.addEventListener('ended', () => {
        if (this.activeEp) {
          this._saveProgress(this.activeEp.ep, this._getDuration(), this._getDuration());
          this._playSfx('celebrate');
        }
        this.isPlaying = false;
        const playBtn = document.getElementById('finalePlayBtn');
        if (playBtn) playBtn.textContent = '▶';
        cancelAnimationFrame(this.rafId);
      });
    }
  }

  getSpotlightStats() {
    const readyEps = this.episodes.filter((e) => Boolean(e.audioUrl));
    const watched = this.episodes.filter((e) => this.progress[e.ep]?.completed).length;
    const totalMins = Math.round(this.episodes.reduce((acc, e) => acc + (e.durationSec || 600), 0) / 60);
    return { total: this.episodes.length, ready: readyEps.length, watched, totalMins };
  }

  setShelfMode(mode = 'episodes') {
    this.shelfMode = mode === 'flowchart' ? 'flowchart' : 'episodes';
    document.querySelectorAll('#finaleShelfModeToggle [data-finale-shelf-tab]').forEach((b) => {
      b.classList.toggle('active', b.dataset.finaleShelfTab === this.shelfMode);
    });
    document.getElementById('finaleEpisodesSection')?.classList.toggle('hidden', this.shelfMode !== 'episodes');
    document.getElementById('finaleFlowchartSection')?.classList.toggle('hidden', this.shelfMode !== 'flowchart');
  }

  openSeriesShelf(mode = 'episodes') {
    document.getElementById('read-chapters-view')?.classList.add('hidden');
    document.getElementById('read-longbooks-view')?.classList.add('hidden');
    document.getElementById('read-glance-view')?.classList.add('hidden');
    document.getElementById('read-articles-view')?.classList.add('hidden');
    document.getElementById('read-pdf-view')?.classList.add('hidden');
    document.getElementById('read-finale-view')?.classList.remove('hidden');
    document.getElementById('finaleShelfWrap')?.classList.remove('hidden');
    document.getElementById('finalePlayerWrap')?.classList.add('hidden');
    this.setShelfMode(mode);
    this.renderShelf();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  renderShelf() {
    const grid = document.getElementById('finaleEpisodesGrid');
    const summaryEl = document.getElementById('finaleSeasonSummary');
    if (!grid) return;

    const query = (document.getElementById('finaleSearch')?.value || '').trim().toLowerCase();
    const filter = document.getElementById('finaleFilterSelect')?.value || 'all';
    const stats = this.getSpotlightStats();

    if (summaryEl) {
      summaryEl.textContent = `${stats.ready}/${stats.total || 12} episodes live · ${stats.watched} watched · ~${stats.totalMins || 120} min Stickman Sitcom`;
    }

    const filtered = this.episodes.filter((ep) => {
      if (filter === 'ready' && !ep.audioUrl) return false;
      if (filter === 'vault' && ep.ep < 11) return false;
      if (!query) return true;
      const hay = [
        `ep ${ep.ep} episode ${ep.ep}`,
        ep.title,
        ep.tagline,
        ...(ep.chapters || []).map((c) => `chapter ${c} ch ${c}`),
        ...(ep.models || []),
        ...(ep.questionTypes || []),
        ...(ep.formulasRefs || []),
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(query);
    });

    if (!filtered.length) {
      grid.innerHTML = `<div class="continue-card"><div><strong>No matching episodes yet</strong><p class="section-desc" style="margin:4px 0 0;">Episodes populate as they finish building, or try clearing the search filter.</p></div></div>`;
      return;
    }

    grid.innerHTML = filtered
      .map((ep) => {
        const pr = this.progress[ep.ep];
        const mins = Math.max(1, Math.round((ep.durationSec || 600) / 60));
        const chTag = ep.chapters?.length ? `Ch ${ep.chapters.join(', ')}` : 'Master Capstone';
        const badge = ep.audioUrl
          ? `<span class="badge-pill badge-emerald">${pr?.completed ? '✓ Watched' : `🎬 ${mins}m Sitcom`}</span>`
          : `<span class="badge-pill badge-slate">Coming Soon</span>`;
        const modelChips = (ep.models || []).slice(0, 4).map((m) => `<span class="finale-tag">${escapeHtml(m)}</span>`).join('');
        const extraCount = (ep.models?.length || 0) > 4 ? `<span class="finale-tag">+${ep.models.length - 4} more</span>` : '';
        return `
          <article class="chapter-block finale-ep-card ${ep.audioUrl ? '' : 'is-pending'}" data-open-finale-ep="${ep.ep}" tabindex="0" role="button">
            <div>
              <div class="chapter-block-top">
                <span class="chapter-num-badge">EP ${String(ep.ep).padStart(2, '0')} · ${escapeHtml(chTag)}</span>
                ${badge}
              </div>
              <h2 class="chapter-title" style="margin-top:10px;">${escapeHtml(ep.title)}</h2>
              <p class="section-desc" style="font-size:0.83rem;margin:6px 0 10px;">${escapeHtml(ep.tagline || '')}</p>
              <div class="finale-tag-row">${modelChips}${extraCount}</div>
            </div>
            <div>
              ${pr?.pct ? `<div class="progress-mini" style="margin-bottom:8px;"><div class="progress-mini-fill" style="width:${pr.pct}%"></div></div>` : ''}
              <div class="chapter-block-foot">
                <span>${ep.models?.length || 0} models · ${ep.questionTypes?.length || 0} exam Q types</span>
                <strong style="color:var(--accent-deep);">${ep.audioUrl ? (pr?.pct > 0 && !pr.completed ? `Resume ${pr.pct}% →` : 'Watch →') : 'Pending'}</strong>
              </div>
            </div>
          </article>
        `;
      })
      .join('');

    grid.querySelectorAll('[data-open-finale-ep]').forEach((card) => {
      const openFn = () => {
        const epNum = Number(card.dataset.openFinaleEp);
        this.openEpisode(epNum);
      };
      card.addEventListener('click', openFn);
      card.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          openFn();
        }
      });
    });

    const resumeBtn = document.getElementById('finaleResumeBtn');
    if (resumeBtn) {
      const readyEps = this.episodes.filter((e) => Boolean(e.audioUrl));
      const latestWatched = Object.entries(this.progress).sort((a, b) => (b[1].updatedAt || 0) - (a[1].updatedAt || 0))[0];
      const targetEp = latestWatched ? Number(latestWatched[0]) : (readyEps[0]?.ep || 1);
      resumeBtn.disabled = !readyEps.length;
      resumeBtn.textContent = latestWatched ? `▶ Resume Ep ${String(targetEp).padStart(2, '0')}` : '▶ Start Ep 01';
      resumeBtn.onclick = () => this.openEpisode(targetEp);
    }
  }

  openEpisode(epNum, startActNum = null) {
    const ep = this.episodes.find((e) => e.ep === epNum);
    if (!ep || !ep.audioUrl) return;
    this.stopPlayback();
    this.activeEp = ep;
    this.lastCueIdx = -1;
    this.lastActIdx = -1;

    document.getElementById('read-chapters-view')?.classList.add('hidden');
    document.getElementById('read-longbooks-view')?.classList.add('hidden');
    document.getElementById('read-glance-view')?.classList.add('hidden');
    document.getElementById('read-articles-view')?.classList.add('hidden');
    document.getElementById('read-pdf-view')?.classList.add('hidden');
    document.getElementById('read-finale-view')?.classList.remove('hidden');
    document.getElementById('finaleShelfWrap')?.classList.add('hidden');
    document.getElementById('finalePlayerWrap')?.classList.remove('hidden');
    document.getElementById('finaleEpTitle').textContent = `EP ${String(ep.ep).padStart(2, '0')} · ${ep.title}`;
    document.getElementById('finaleEpMeta').textContent = `${ep.tagline || ''} · ${Math.round((ep.durationSec || 600) / 60)} min`;

    const dl = document.getElementById('finaleDownloadMp3');
    if (dl) {
      dl.href = ep.audioUrl;
      dl.download = `The-Finale-Ep${String(ep.ep).padStart(2, '0')}.mp3`;
    }

    if (this.audioEl) {
      this.audioEl.src = ep.audioUrl;
      this.audioEl.load();
    }
    const dur = this._getDuration();
    document.getElementById('finaleTimeTotal').textContent = this._fmtTime(dur);
    const targetAct = startActNum ? (ep.acts || []).find((a) => a.act === startActNum) : null;
    const savedSec = targetAct ? targetAct.startSec : (this.progress[ep.ep]?.completed ? 0 : (this.progress[ep.ep]?.timeSec || 0));
    document.getElementById('finaleTimeCurrent').textContent = this._fmtTime(savedSec);
    const seekEl = document.getElementById('finaleSeekBar');
    if (seekEl) seekEl.value = dur > 0 ? Math.round((savedSec / dur) * 1000) : 0;

    this._renderActJumpPills();
    this.renderDrawer();
    this.drawFrameAt(savedSec);
    if (targetAct) {
      this._highlightActiveUi(Math.max(0, (ep.acts || []).indexOf(targetAct)), this._findCueIdx(savedSec));
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  stepEpisode(delta) {
    if (!this.activeEp) return;
    const ready = this.episodes.filter((e) => Boolean(e.audioUrl));
    const idx = ready.findIndex((e) => e.ep === this.activeEp.ep);
    const next = ready[idx + delta];
    if (next) this.openEpisode(next.ep);
  }

  _preloadSfx() {
    if (!this.series?.sfx) return;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    if (!this.sfxCtx) this.sfxCtx = new AudioCtx();
    if (this.sfxCtx.state === 'suspended') this.sfxCtx.resume().catch(() => {});
    for (const [name, url] of Object.entries(this.series.sfx)) {
      if (this.sfxBuffers.has(name)) continue;
      fetch(url)
        .then((r) => r.arrayBuffer())
        .then((buf) => this.sfxCtx.decodeAudioData(buf))
        .then((decoded) => this.sfxBuffers.set(name, decoded))
        .catch(() => {});
    }
  }

  _playSfx(sfxName) {
    if (!this.sfxEnabled || !sfxName || !this.sfxCtx) return;
    const nowMs = performance.now();
    if (nowMs - this.sfxLastPlayedAt < 650) return;
    const buffer = this.sfxBuffers.get(sfxName);
    if (!buffer) return;
    try {
      this.sfxLastPlayedAt = nowMs;
      const src = this.sfxCtx.createBufferSource();
      const gain = this.sfxCtx.createGain();
      gain.gain.value = 0.25;
      src.buffer = buffer;
      src.connect(gain);
      gain.connect(this.sfxCtx.destination);
      src.start();
    } catch {
      // Ignore Web Audio errors
    }
  }

  togglePlay() {
    if (!this.activeEp || !this.audioEl) return;
    this._preloadSfx();
    const btn = document.getElementById('finalePlayBtn');
    if (this.isPlaying) {
      this.audioEl.pause();
      this.isPlaying = false;
      if (btn) btn.textContent = '▶';
      cancelAnimationFrame(this.rafId);
      this._saveProgress(this.activeEp.ep, this.audioEl.currentTime || 0, this._getDuration());
      return;
    }

    const rate = parseFloat(document.getElementById('finaleSpeedSelect')?.value || '1');
    this.audioEl.playbackRate = rate;
    const saved = Number(document.getElementById('finaleSeekBar')?.value || 0);
    if (this.audioEl.currentTime < 0.5 && saved > 5) {
      this.audioEl.currentTime = (saved / 1000) * this._getDuration();
    }
    this.audioEl.play().then(() => {
      this.isPlaying = true;
      if (btn) btn.textContent = '⏸';
      this._startAnimationLoop();
    }).catch(() => {});
  }

  stopPlayback() {
    if (this.audioEl && !this.audioEl.paused) {
      this.audioEl.pause();
    }
    this.isPlaying = false;
    cancelAnimationFrame(this.rafId);
    const btn = document.getElementById('finalePlayBtn');
    if (btn) btn.textContent = '▶';
    if (this.activeEp && this.audioEl) {
      this._saveProgress(this.activeEp.ep, this.audioEl.currentTime || 0, this._getDuration());
    }
  }

  seekRelative(deltaSec) {
    if (!this.audioEl) return;
    this.seekTo(clamp((this.audioEl.currentTime || 0) + deltaSec, 0, this._getDuration()));
  }

  seekTo(timeSec, autoPlay = false) {
    if (!this.activeEp || !this.audioEl) return;
    const dur = this._getDuration();
    const target = clamp(timeSec, 0, dur);
    this.audioEl.currentTime = target;
    this.lastCueIdx = this._findCueIdx(target);
    this.lastActIdx = this._findActIdx(target);
    this._syncControlsAt(target);
    this.drawFrameAt(target);
    if (autoPlay && !this.isPlaying) this.togglePlay();
  }

  _getDuration() {
    const mediaDur = this.audioEl?.duration;
    if (Number.isFinite(mediaDur) && mediaDur > 10) return mediaDur;
    return this.activeEp?.durationSec || 600;
  }

  _fmtTime(sec) {
    const s = Math.max(0, Math.floor(sec));
    const m = Math.floor(s / 60);
    return `${m}:${String(s % 60).padStart(2, '0')}`;
  }

  _findActIdx(t) {
    const acts = this.activeEp?.acts || [];
    let idx = 0;
    for (let i = 0; i < acts.length; i++) {
      if (t >= (acts[i].startSec || 0)) idx = i;
    }
    return idx;
  }

  _findCueIdx(t) {
    const cues = this.activeEp?.cues || [];
    for (let i = 0; i < cues.length; i++) {
      if (t >= cues[i].startSec && t <= cues[i].endSec + 0.12) return i;
    }
    return Math.max(0, cues.findIndex((c) => t < c.startSec) - 1);
  }

  _startAnimationLoop() {
    cancelAnimationFrame(this.rafId);
    const tick = () => {
      if (!this.isPlaying || !this.audioEl) return;
      const t = this.audioEl.currentTime || 0;
      const aIdx = this._findActIdx(t);
      const cIdx = this._findCueIdx(t);

      if (aIdx !== this.lastActIdx && this.lastActIdx !== -1) {
        const sfx = this.activeEp?.acts?.[aIdx]?.sfxCue;
        if (sfx) this._playSfx(sfx);
      } else if (cIdx !== this.lastCueIdx && this.lastCueIdx !== -1) {
        const cSfx = this.activeEp?.cues?.[cIdx]?.sfx;
        if (cSfx) this._playSfx(cSfx);
      }

      if (cIdx !== this.lastCueIdx || aIdx !== this.lastActIdx) {
        this.lastCueIdx = cIdx;
        this.lastActIdx = aIdx;
        this._highlightActiveUi(aIdx, cIdx);
        if (Math.floor(t) % 10 === 0) {
          this._saveProgress(this.activeEp.ep, t, this._getDuration());
        }
      }

      if (!this.seekDragging) this._syncControlsAt(t);
      this.drawFrameAt(t);
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  _syncControlsAt(t) {
    const dur = this._getDuration();
    const curEl = document.getElementById('finaleTimeCurrent');
    const seekEl = document.getElementById('finaleSeekBar');
    if (curEl) curEl.textContent = this._fmtTime(t);
    if (seekEl && dur > 0) seekEl.value = Math.round((t / dur) * 1000);
  }

  _highlightActiveUi(aIdx, cIdx) {
    document.querySelectorAll('#finaleActPills [data-act-idx]').forEach((btn) => {
      btn.classList.toggle('active', Number(btn.dataset.actIdx) === aIdx);
    });
    document.querySelectorAll('#finaleDrawerBody [data-finale-cue]').forEach((card) => {
      const match = Number(card.dataset.finaleCue) === cIdx;
      card.classList.toggle('active-cue', match);
    });
  }

  _renderActJumpPills() {
    const wrap = document.getElementById('finaleActPills');
    if (!wrap || !this.activeEp) return;
    wrap.innerHTML = (this.activeEp.acts || [])
      .map(
        (a, i) => `
      <button type="button" class="pill-btn-mini ${i === 0 ? 'active' : ''}" data-act-idx="${i}" data-act-sec="${a.startSec}">
        ${escapeHtml(a.actLabel || `Act ${a.act}`)}
      </button>`
      )
      .join('');
    wrap.querySelectorAll('[data-act-sec]').forEach((btn) => {
      btn.addEventListener('click', () => this.seekTo(Number(btn.dataset.actSec || 0), true));
    });
  }

  renderDrawer() {
    const body = document.getElementById('finaleDrawerBody');
    if (!body || !this.activeEp) return;
    const ep = this.activeEp;

    if (this.drawerTab === 'vault') {
      const modelsHtml = (ep.models || [])
        .map((m) => `<span class="finale-tag finale-tag-lg">${escapeHtml(m)}</span>`)
        .join('');
      const qHtml = (ep.questionTypes || [])
        .map((q) => `<li>${escapeHtml(q)}</li>`)
        .join('');
      const fHtml = (ep.formulasRefs || [])
        .map((f) => `<span class="finale-tag">${escapeHtml(f)}</span>`)
        .join('');
      const cbeBtns = (ep.cbeIds || [])
        .map((cid) => `<button type="button" class="pill-btn pill-btn-emerald" data-open-cbe="${escapeHtml(cid)}">Open ${escapeHtml(cid.toUpperCase())} in CBE Simulator →</button>`)
        .join('');
      const chFormulaBtns = (ep.chapters || [])
        .map((c) => `<button type="button" class="pill-btn" data-open-ch-formulas="${c}">Ch ${c} Formulas</button>`)
        .join('');

      body.innerHTML = `
        <div class="finale-vault-grid">
          <div class="formula-card">
            <h3 class="formula-name">All Big &amp; Niche Models Covered (${ep.models?.length || 0})</h3>
            <div class="finale-tag-row">${modelsHtml}</div>
          </div>
          <div class="formula-card">
            <h3 class="formula-name">Exam Question Archetypes</h3>
            <ul style="margin:6px 0 0 18px;font-size:0.86rem;line-height:1.5;">${qHtml || '<li>Section A &amp; B strategic synthesis</li>'}</ul>
          </div>
          ${ep.formulasRefs?.length ? `<div class="formula-card"><h3 class="formula-name">Formulas Covered (${ep.formulasRefs.length})</h3><div class="finale-tag-row">${fHtml}</div><div style="margin-top:10px;display:flex;gap:8px;flex-wrap:wrap;">${chFormulaBtns}</div></div>` : ''}
          ${cbeBtns ? `<div class="formula-card"><h3 class="formula-name">Practice Real ACCA CBE Cases</h3><div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px;">${cbeBtns}</div></div>` : ''}
        </div>
      `;
      body.querySelectorAll('[data-open-cbe]').forEach((b) => {
        b.addEventListener('click', () => {
          this.stopPlayback();
          this.onOpenCbeCase?.(b.dataset.openCbe);
        });
      });
      body.querySelectorAll('[data-open-ch-formulas]').forEach((b) => {
        b.addEventListener('click', () => this.onOpenChapterFormulas?.(Number(b.dataset.openChFormulas)));
      });
      return;
    }

    const cues = ep.cues || [];
    body.innerHTML = cues
      .map((c, idx) => {
        const spColor = c.speaker === 'Dan' ? 'var(--accent)' : 'var(--emerald)';
        return `
          <div class="transcript-block" data-finale-cue="${idx}" data-seek-sec="${c.startSec}" style="cursor:pointer;">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;">
              <strong style="color:${spColor};font-size:0.82rem;">${escapeHtml(c.speaker)}${c.pose ? ` · ${escapeHtml(c.pose)}` : ''}</strong>
              <span class="ap-time" style="font-size:0.75rem;">${this._fmtTime(c.startSec)}</span>
            </div>
            <p style="margin:0;font-size:0.88rem;line-height:1.55;">${escapeHtml(c.text)}</p>
          </div>
        `;
      })
      .join('');

    body.querySelectorAll('[data-seek-sec]').forEach((el) => {
      el.addEventListener('click', () => this.seekTo(Number(el.dataset.seekSec || 0), true));
    });
  }

  /**
   * Draw full 1280x720 Stickman Sitcom frame onto canvas synced to audio playback time `t`.
   */
  drawFrameAt(t) {
    const canvas = document.getElementById('finaleCanvas');
    if (!canvas || !this.activeEp) return;
    const ctx = canvas.getContext('2d');
    const ep = this.activeEp;
    const dur = this._getDuration();

    const aIdx = this._findActIdx(t);
    const cIdx = this._findCueIdx(t);
    const act = ep.acts?.[aIdx] || {};
    const cue = ep.cues?.[cIdx] || null;
    const actDur = Math.max(1, (act.endSec || dur) - (act.startSec || 0));
    const p = clamp((t - (act.startSec || 0)) / actDur);

    const W = 1280;
    const H = 720;

    // 1. Studio paper backdrop + subtle dot grid
    ctx.fillStyle = act.layout === 'exam_sketch' ? PALETTE.bgAlert : PALETTE.bgPaper;
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = PALETTE.dotGrid;
    for (let x = 32; x < W; x += 36) {
      for (let y = 96; y < H - 108; y += 36) {
        ctx.fillRect(x, y, 2, 2);
      }
    }

    // 2. Top Sitcom Show Header Bar
    drawCard(ctx, 24, 14, W - 48, 60, { fill: PALETTE.white, stroke: '#CBD5E1', radius: 16 });
    drawCard(ctx, 38, 25, 118, 38, { fill: PALETTE.amberSoft, stroke: PALETTE.amber, radius: 12 });
    ctx.font = '800 13px "JetBrains Mono", monospace';
    ctx.fillStyle = PALETTE.amber;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`FINALE EP${String(ep.ep).padStart(2, '0')}`, 97, 44);

    ctx.font = '800 18px "Plus Jakarta Sans", sans-serif';
    ctx.fillStyle = PALETTE.ink;
    ctx.textAlign = 'left';
    ctx.fillText(String(ep.title || '').slice(0, 38), 172, 37);
    ctx.font = '600 12px "Plus Jakarta Sans", sans-serif';
    ctx.fillStyle = PALETTE.blue;
    ctx.fillText(`The Night Before APM · ${act.setName || 'Study HQ Sitcom'}`, 172, 56);

    ctx.font = '700 13px "Plus Jakarta Sans", sans-serif';
    ctx.fillStyle = PALETTE.inkMuted;
    ctx.textAlign = 'right';
    ctx.fillText(`${aIdx + 1}/${ep.acts?.length || 1} · ${act.actLabel || ''}`, W - 44, 44);

    // Overall progress track
    ctx.fillStyle = '#E2E8F0';
    roundRectPath(ctx, 40, 81, W - 80, 5, 3);
    ctx.fill();
    ctx.fillStyle = cue?.speaker === 'Denitta' ? PALETTE.emerald : PALETTE.blue;
    roundRectPath(ctx, 40, 81, Math.max(8, (W - 80) * clamp(t / Math.max(1, dur))), 5, 3);
    ctx.fill();

    // 3. Center Whiteboard Sitcom Act Visuals
    drawActBoard(ctx, act, p, t, ep);

    // 4. Left & Right Animated Stickmen
    const danSpeak = this.isPlaying && cue?.speaker === 'Dan';
    const denSpeak = this.isPlaying && cue?.speaker === 'Denitta';
    const danPose = cue?.speaker === 'Dan' ? (cue.pose || 'explain') : (act.layout === 'cold_open' ? 'coffee' : 'idle');
    const denPose = cue?.speaker === 'Denitta' ? (cue.pose || 'point_board') : 'idle';
    drawStickman(ctx, 114, 526, 'dan', t, danSpeak, danPose, act.layout === 'cold_open' ? 'coffee' : '');
    drawStickman(ctx, W - 114, 526, 'denitta', t, denSpeak, denPose);

    // 5. Bottom Sitcom Subtitle / Caption Pill
    drawCard(ctx, 28, 594, W - 56, 108, { fill: PALETTE.white, stroke: '#CBD5E1', radius: 18 });
    const sp = cue?.speaker || 'Dan';
    const spCol = sp === 'Dan' ? PALETTE.blue : PALETTE.emerald;
    const spBg = sp === 'Dan' ? PALETTE.blueSoft : PALETTE.emeraldSoft;
    drawCard(ctx, 44, 616, 112, 64, { fill: spBg, stroke: spCol, radius: 13 });
    ctx.font = '800 14px "Plus Jakarta Sans", sans-serif';
    ctx.fillStyle = spCol;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(sp.toUpperCase(), 100, 648);

    const capText = cue ? this._getCaptionChunk(cue, t) : (ep.tagline || 'Press Play to watch Dan & Denitta!');
    drawWrappedText(ctx, capText, 174, 618, W - 224, 28, {
      font: '700 19px "Plus Jakarta Sans", sans-serif',
      color: PALETTE.ink,
      maxLines: 2,
    });
  }

  _getCaptionChunk(cue, t) {
    const words = String(cue.text || '').trim().split(/\s+/).filter(Boolean);
    if (words.length <= 16) return words.join(' ');
    const dur = Math.max(0.5, (cue.endSec || 0) - (cue.startSec || 0));
    const frac = clamp((t - (cue.startSec || 0)) / dur);
    const chunks = [];
    for (let i = 0; i < words.length; i += 15) {
      chunks.push(words.slice(i, i + 15).join(' '));
    }
    return chunks[Math.min(chunks.length - 1, Math.floor(frac * chunks.length))];
  }
}
