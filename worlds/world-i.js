/* ==========================================================================
   WORLD I — Claude Editorial Plugin
   2D Canvas + SVG Literary Sunburst, Parchment Motes & Ink-Bloom Watercolor Stage
   ========================================================================== */
(function () {
  'use strict';

  const SVG_NS = 'http://www.w3.org/2000/svg';

  let mountToken = 0;
  let activeCtx = null;
  let stageRef = null;
  let canvasEl = null;
  let ctx2d = null;
  let svgElRef = null;
  let svgStarGroup = null;
  let svgRingsGroup = null;
  let abortController = null;
  let rafId = null;
  let clockIntervalId = null;
  let chromeNodes = [];
  let colophonClockEl = null;

  let viewportW = 1280;
  let viewportH = 720;
  let currentDark = false;

  // Smooth damped pointer state (0..1)
  let targetPtrX = 0.52;
  let targetPtrY = 0.42;
  let smoothPtrX = 0.52;
  let smoothPtrY = 0.42;
  let lastMoveX = 0.52;
  let lastMoveY = 0.42;
  let lastRippleTime = 0;

  // Bounded interactive watercolor ink-bloom ripples
  let inkRipples = [];

  // Deterministic warm parchment dust motes
  const PARCHMENT_MOTES = Array.from({ length: 34 }, (_, i) => ({
    x: Math.sin(i * 19.73) * 0.5 + 0.5,
    y: Math.cos(i * 37.41) * 0.5 + 0.5,
    vx: (i % 2 === 0 ? 1 : -1) * (0.0025 + (i % 5) * 0.0009),
    vy: -(0.0032 + (i % 4) * 0.0011),
    radius: 1.4 + (i % 4) * 0.75,
    phase: i * 0.94,
    tone: i % 3 // 0: terracotta, 1: oat amber, 2: warm sage-teal
  }));

  // Warm editorial ambient washes
  const EDITORIAL_WASHES = [
    { x: 0.78, y: 0.22, r: 0.3, speed: 0.22, phase: 0.4, tone: 'terracotta' },
    { x: 0.16, y: 0.76, r: 0.28, speed: 0.18, phase: 2.1, tone: 'oat' },
    { x: 0.5, y: 0.52, r: 0.24, speed: 0.15, phase: 4.0, tone: 'sage' }
  ];

  function createSvgEl(tag, attrs = {}) {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [key, val] of Object.entries(attrs)) {
      el.setAttribute(key, String(val));
    }
    return el;
  }

  function clearRuntime(ctx) {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (clockIntervalId !== null) {
      clearInterval(clockIntervalId);
      clockIntervalId = null;
    }
    if (abortController) {
      abortController.abort();
      abortController = null;
    }
    for (const node of chromeNodes) {
      try {
        node.remove();
      } catch {}
    }
    chromeNodes = [];
    colophonClockEl = null;
    inkRipples = [];

    const targetStage = ctx?.worldStage || stageRef;
    if (targetStage) {
      targetStage.innerHTML = '';
    }

    stageRef = null;
    canvasEl = null;
    ctx2d = null;
    svgElRef = null;
    svgStarGroup = null;
    svgRingsGroup = null;
  }

  function formatReadingClock() {
    const now = new Date();
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    return `${hh}:${mm}`;
  }

  function updateColophonClock() {
    if (colophonClockEl) {
      colophonClockEl.textContent = formatReadingClock();
    }
  }

  function mountTopbarColophon() {
    const topbar = document.querySelector('.topbar');
    const topActions = topbar?.querySelector('.top-actions');
    if (!topbar || !topActions) return;

    // Guard against duplicate widget mounting
    topbar.querySelectorAll('.world-i-colophon').forEach((el) => el.remove());

    const badge = document.createElement('div');
    badge.className = 'world-i-colophon';
    badge.setAttribute('aria-hidden', 'true');

    // 12-ray Claude-inspired literary starburst icon
    const rays = Array.from({ length: 12 }, (_, idx) => {
      const deg = idx * 30;
      const len = idx % 2 === 0 ? 6.8 : 5.2;
      const w = idx % 2 === 0 ? 1.55 : 1.15;
      return `<line x1="12" y1="12" x2="12" y2="${12 - len}" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" transform="rotate(${deg} 12 12)"/>`;
    }).join('');

    badge.innerHTML = `
      <svg class="world-i-colophon-star" viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">
        ${rays}
        <circle cx="12" cy="12" r="2.1" fill="currentColor"/>
      </svg>
      <span class="world-i-colophon-label">EDITION · FOCUS</span>
      <span class="world-i-colophon-sep"></span>
      <span class="world-i-colophon-clock">${formatReadingClock()}</span>
    `;

    topbar.insertBefore(badge, topActions);
    chromeNodes.push(badge);
    colophonClockEl = badge.querySelector('.world-i-colophon-clock');
  }

  function updateSvgPalette(dark) {
    if (!svgElRef) return;

    const grainRect = svgElRef.querySelector('.world-i-grain');
    if (grainRect) {
      grainRect.setAttribute('opacity', dark ? '0.036' : '0.028');
    }

    const rayColor = dark ? 'rgba(217, 130, 102, 0.24)' : 'rgba(169, 88, 62, 0.16)';
    const ringColor = dark ? 'rgba(245, 240, 232, 0.08)' : 'rgba(20, 20, 19, 0.07)';
    const axisColor = dark ? 'rgba(217, 130, 102, 0.11)' : 'rgba(169, 88, 62, 0.09)';

    svgElRef.querySelectorAll('.world-i-svg-ray').forEach((el) => {
      el.setAttribute('stroke', rayColor);
    });
    svgElRef.querySelectorAll('.world-i-svg-ring').forEach((el) => {
      el.setAttribute('stroke', ringColor);
    });
    svgElRef.querySelectorAll('.world-i-svg-axis').forEach((el) => {
      el.setAttribute('stroke', axisColor);
    });
  }

  function buildStageDom(stage, dark) {
    stage.innerHTML = '';

    const canvas = document.createElement('canvas');
    canvas.className = 'world-i-canvas';
    canvas.setAttribute('aria-hidden', 'true');
    stage.appendChild(canvas);
    canvasEl = canvas;
    ctx2d = canvas.getContext('2d');

    const svg = createSvgEl('svg', {
      class: 'world-i-svg',
      viewBox: '0 0 1440 900',
      preserveAspectRatio: 'xMidYMid slice',
      'aria-hidden': 'true'
    });

    const defs = createSvgEl('defs');
    const paperFilter = createSvgEl('filter', {
      id: 'worldI-paper-fiber',
      x: '0%',
      y: '0%',
      width: '100%',
      height: '100%'
    });
    paperFilter.appendChild(createSvgEl('feTurbulence', {
      type: 'fractalNoise',
      baseFrequency: '0.85',
      numOctaves: '2',
      seed: '42',
      stitchTiles: 'stitch',
      result: 'noise'
    }));
    paperFilter.appendChild(createSvgEl('feColorMatrix', {
      type: 'saturate',
      values: '0',
      in: 'noise',
      result: 'mono'
    }));
    defs.appendChild(paperFilter);
    svg.appendChild(defs);

    svg.appendChild(createSvgEl('rect', {
      class: 'world-i-grain',
      x: '0',
      y: '0',
      width: '1440',
      height: '900',
      filter: 'url(#worldI-paper-fiber)',
      opacity: dark ? '0.036' : '0.028'
    }));

    // Subtle editorial margin rule hairlines
    const marginGroup = createSvgEl('g', { class: 'world-i-svg-margins' });
    marginGroup.appendChild(createSvgEl('line', {
      class: 'world-i-svg-axis',
      x1: '0',
      y1: '112',
      x2: '1440',
      y2: '112',
      'stroke-width': '1',
      'stroke-dasharray': '3 7'
    }));
    marginGroup.appendChild(createSvgEl('line', {
      class: 'world-i-svg-axis',
      x1: '1220',
      y1: '0',
      x2: '1220',
      y2: '900',
      'stroke-width': '1',
      'stroke-dasharray': '3 7'
    }));
    svg.appendChild(marginGroup);

    // Concentric editorial compass rings
    const ringsGroup = createSvgEl('g', {
      class: 'world-i-svg-rings',
      transform: 'translate(1220 190)'
    });
    [118, 174, 238].forEach((r, idx) => {
      ringsGroup.appendChild(createSvgEl('circle', {
        class: 'world-i-svg-ring',
        cx: '0',
        cy: '0',
        r: String(r),
        fill: 'none',
        'stroke-width': idx === 1 ? '1.2' : '1',
        'stroke-dasharray': idx === 1 ? '6 10' : 'none'
      }));
    });
    svg.appendChild(ringsGroup);
    svgRingsGroup = ringsGroup;

    // 12-ray Literary Starburst emblem
    const starGroup = createSvgEl('g', {
      class: 'world-i-svg-star',
      transform: 'translate(1220 190)'
    });
    for (let i = 0; i < 12; i++) {
      const angle = (i * 30 * Math.PI) / 180;
      const innerR = i % 2 === 0 ? 18 : 26;
      const outerR = i % 2 === 0 ? 104 : 74;
      starGroup.appendChild(createSvgEl('line', {
        class: 'world-i-svg-ray',
        x1: (Math.cos(angle) * innerR).toFixed(2),
        y1: (Math.sin(angle) * innerR).toFixed(2),
        x2: (Math.cos(angle) * outerR).toFixed(2),
        y2: (Math.sin(angle) * outerR).toFixed(2),
        'stroke-width': i % 2 === 0 ? '2.4' : '1.4',
        'stroke-linecap': 'round'
      }));
    }
    svg.appendChild(starGroup);
    svgStarGroup = starGroup;

    stage.appendChild(svg);
    svgElRef = svg;
    updateSvgPalette(dark);
  }

  function resizeCanvas() {
    if (!canvasEl) return;
    const rect = canvasEl.getBoundingClientRect();
    viewportW = Math.max(1, Math.floor(rect.width || window.innerWidth || 1280));
    viewportH = Math.max(1, Math.floor(rect.height || window.innerHeight || 720));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvasEl.width = Math.floor(viewportW * dpr);
    canvasEl.height = Math.floor(viewportH * dpr);
    if (ctx2d) {
      ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
  }

  function spawnInkRipple(x, y, maxRadius, strength) {
    if (inkRipples.length >= 16) {
      inkRipples.shift();
    }
    inkRipples.push({
      x,
      y,
      born: performance.now() * 0.001,
      life: 1.65,
      maxR: maxRadius,
      strength,
      seed: (x * 0.013 + y * 0.029) % (Math.PI * 2)
    });
  }

  function drawStarburst(ctx, cx, cy, outerR, rotationRad, dark, alphaScale) {
    const rayMain = dark ? '217, 130, 102' : '169, 88, 62';
    const rayAmber = dark ? '232, 165, 90' : '204, 120, 92';
    const compassInk = dark ? '245, 240, 232' : '20, 20, 19';

    ctx.save();
    ctx.translate(cx, cy);

    // Concentric editorial compass rings
    ctx.strokeStyle = `rgba(${compassInk}, ${(dark ? 0.09 : 0.07) * alphaScale})`;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(0, 0, outerR * 1.18, 0, Math.PI * 2);
    ctx.stroke();

    ctx.setLineDash([4, 9]);
    ctx.strokeStyle = `rgba(${rayMain}, ${(dark ? 0.2 : 0.14) * alphaScale})`;
    ctx.beginPath();
    ctx.arc(0, 0, outerR * 0.86, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    // Rotating 12-ray Claude sunburst
    ctx.save();
    ctx.rotate(rotationRad);
    for (let i = 0; i < 12; i++) {
      const ang = (i / 12) * Math.PI * 2;
      const isMajor = i % 2 === 0;
      const rIn = outerR * (isMajor ? 0.16 : 0.22);
      const rOut = outerR * (isMajor ? 1.0 : 0.72);
      ctx.strokeStyle = `rgba(${isMajor ? rayMain : rayAmber}, ${(isMajor ? (dark ? 0.26 : 0.18) : (dark ? 0.18 : 0.13)) * alphaScale})`;
      ctx.lineWidth = isMajor ? 2.8 : 1.7;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(Math.cos(ang) * rIn, Math.sin(ang) * rIn);
      ctx.lineTo(Math.cos(ang) * rOut, Math.sin(ang) * rOut);
      ctx.stroke();
    }

    // Warm inner focal sun dot
    const coreGrad = ctx.createRadialGradient(0, 0, 1, 0, 0, outerR * 0.24);
    coreGrad.addColorStop(0, `rgba(${rayMain}, ${(dark ? 0.28 : 0.2) * alphaScale})`);
    coreGrad.addColorStop(1, 'transparent');
    ctx.fillStyle = coreGrad;
    ctx.beginPath();
    ctx.arc(0, 0, outerR * 0.24, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    ctx.restore();
  }

  function drawFrame(tSec, reduced) {
    if (!ctx2d || !viewportW || !viewportH) return;
    const ctx = ctx2d;
    const dark = currentDark;

    // Pull live pointer from host context when available, then smoothly damp
    if (activeCtx && typeof activeCtx.getPointer === 'function') {
      const ptr = activeCtx.getPointer();
      if (Number.isFinite(ptr?.smoothX)) targetPtrX = ptr.smoothX;
      if (Number.isFinite(ptr?.smoothY)) targetPtrY = ptr.smoothY;
    }
    const ease = reduced ? 1 : 0.085;
    smoothPtrX += (targetPtrX - smoothPtrX) * ease;
    smoothPtrY += (targetPtrY - smoothPtrY) * ease;

    const px = smoothPtrX;
    const py = smoothPtrY;
    const animT = reduced ? 0 : tSec;

    ctx.clearRect(0, 0, viewportW, viewportH);

    // 1. Warm Editorial Ink-Wash Ambient Blooms
    const washColors = {
      terracotta: dark ? '217, 130, 102' : '204, 120, 92',
      oat: dark ? '232, 165, 90' : '232, 165, 90',
      sage: dark ? '93, 184, 166' : '93, 184, 166'
    };

    for (let i = 0; i < EDITORIAL_WASHES.length; i++) {
      const b = EDITORIAL_WASHES[i];
      const bx = b.x * viewportW + (px - 0.5) * (i % 2 === 0 ? -36 : 28);
      const by = b.y * viewportH + (py - 0.5) * (i % 2 === 0 ? -24 : 22);
      const radius = Math.min(viewportW, viewportH) * b.r * (1 + 0.05 * Math.sin(animT * b.speed + b.phase));
      const rgb = washColors[b.tone];
      const peak = dark
        ? (b.tone === 'terracotta' ? 0.11 : 0.065)
        : (b.tone === 'terracotta' ? 0.12 : 0.075);

      const grad = ctx.createRadialGradient(bx, by, radius * 0.05, bx, by, radius);
      grad.addColorStop(0, `rgba(${rgb}, ${peak})`);
      grad.addColorStop(0.55, `rgba(${rgb}, ${peak * 0.36})`);
      grad.addColorStop(1, 'transparent');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(bx, by, radius, 0, Math.PI * 2);
      ctx.fill();
    }

    // 2. Primary & Margin Rotating 12-Ray Starbursts with Damped Parallax
    const primaryCx = viewportW * 0.82 + (px - 0.5) * 46;
    const primaryCy = viewportH * 0.24 + (py - 0.5) * 34;
    const primaryR = Math.min(viewportW, viewportH) * 0.16;
    drawStarburst(ctx, primaryCx, primaryCy, primaryR, animT * 0.09, dark, 1);

    const secondaryCx = viewportW * 0.14 - (px - 0.5) * 30;
    const secondaryCy = viewportH * 0.82 - (py - 0.5) * 24;
    const secondaryR = Math.min(viewportW, viewportH) * 0.11;
    drawStarburst(ctx, secondaryCx, secondaryCy, secondaryR, -animT * 0.065 + 0.4, dark, 0.72);

    // Sync SVG emblem parallax & gentle rotation
    if (svgStarGroup && svgRingsGroup) {
      const svgShiftX = 1220 + (px - 0.5) * 52;
      const svgShiftY = 190 + (py - 0.5) * 38;
      const deg = (animT * 5.2) % 360;
      svgRingsGroup.setAttribute('transform', `translate(${svgShiftX.toFixed(1)} ${svgShiftY.toFixed(1)})`);
      svgStarGroup.setAttribute('transform', `translate(${svgShiftX.toFixed(1)} ${svgShiftY.toFixed(1)}) rotate(${deg.toFixed(2)})`);
    }

    // 3. Gently Drifting Warm Parchment Motes
    const moteColors = dark
      ? ['217, 130, 102', '232, 165, 90', '93, 184, 166']
      : ['169, 88, 62', '186, 122, 46', '68, 138, 122'];

    for (const mote of PARCHMENT_MOTES) {
      const mx = (((mote.x + animT * mote.vx + (px - 0.5) * 0.03) % 1) + 1) % 1 * viewportW;
      const my = (((mote.y + animT * mote.vy + Math.sin(animT * 0.6 + mote.phase) * 0.012) % 1) + 1) % 1 * viewportH;
      const breathe = 0.42 + 0.58 * (0.5 + 0.5 * Math.sin(animT * 1.4 + mote.phase));
      const rgb = moteColors[mote.tone];

      ctx.fillStyle = `rgba(${rgb}, ${(dark ? 0.38 : 0.28) * breathe})`;
      ctx.beginPath();
      ctx.arc(mx, my, mote.radius, 0, Math.PI * 2);
      ctx.fill();
    }

    // 4. Interactive Terracotta Watercolor Ink-Bloom Ripples
    const rippleRgb = dark ? '217, 130, 102' : '169, 88, 62';
    const rippleHaloRgb = dark ? '232, 165, 90' : '204, 120, 92';
    const nowSec = performance.now() * 0.001;

    for (let i = inkRipples.length - 1; i >= 0; i--) {
      const rp = inkRipples[i];
      const age = nowSec - rp.born;
      if (age >= rp.life) {
        inkRipples.splice(i, 1);
        continue;
      }
      const p = age / rp.life;
      const easeOut = 1 - Math.pow(1 - p, 2.4);
      const r = 10 + easeOut * rp.maxR;
      const alpha = Math.pow(1 - p, 1.8) * rp.strength * (dark ? 0.34 : 0.24);

      // Soft watercolor pigment bloom fill
      const bloomGrad = ctx.createRadialGradient(rp.x, rp.y, r * 0.2, rp.x, rp.y, r);
      bloomGrad.addColorStop(0, 'transparent');
      bloomGrad.addColorStop(0.68, `rgba(${rippleHaloRgb}, ${alpha * 0.36})`);
      bloomGrad.addColorStop(1, 'transparent');
      ctx.fillStyle = bloomGrad;
      ctx.beginPath();
      ctx.arc(rp.x, rp.y, r, 0, Math.PI * 2);
      ctx.fill();

      // Organic ink edge ring with gentle harmonic contour
      ctx.strokeStyle = `rgba(${rippleRgb}, ${alpha})`;
      ctx.lineWidth = Math.max(0.8, 1.8 * (1 - p * 0.65));
      ctx.beginPath();
      const steps = 36;
      for (let s = 0; s <= steps; s++) {
        const theta = (s / steps) * Math.PI * 2;
        const wobble = 1 + 0.045 * Math.sin(theta * 5 + rp.seed + p * 2.5);
        const rx = rp.x + Math.cos(theta) * r * wobble;
        const ry = rp.y + Math.sin(theta) * r * wobble;
        if (s === 0) ctx.moveTo(rx, ry);
        else ctx.lineTo(rx, ry);
      }
      ctx.closePath();
      ctx.stroke();
    }

    // 5. Subtle Warm Pointer Lantern Glow
    const lantern = ctx.createRadialGradient(px * viewportW, py * viewportH, 8, px * viewportW, py * viewportH, 260);
    lantern.addColorStop(0, dark ? 'rgba(217, 130, 102, 0.06)' : 'rgba(204, 120, 92, 0.065)');
    lantern.addColorStop(1, 'transparent');
    ctx.fillStyle = lantern;
    ctx.fillRect(0, 0, viewportW, viewportH);
  }

  function scheduleLoop(token) {
    if (token !== mountToken || !stageRef) return;
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }

    const reduced = Boolean(activeCtx?.isReducedMotion?.());
    if (reduced) {
      drawFrame(performance.now() * 0.001, true);
      return;
    }

    const tick = (ts) => {
      if (token !== mountToken || !stageRef) {
        rafId = null;
        return;
      }
      drawFrame(ts * 0.001, false);
      const isReduced = Boolean(activeCtx?.isReducedMotion?.());
      if (!isReduced && !document.hidden) {
        rafId = requestAnimationFrame(tick);
      } else {
        rafId = null;
      }
    };

    rafId = requestAnimationFrame(tick);
  }

  const worldIPlugin = {
    key: 'i',
    label: 'I · Claude Editorial',
    shortLabel: 'I · Claude',
    dna: 'Warm Parchment & Terracotta · Newsreader Serif · Starburst Ink-Wash · Literary Poise',
    lightBg: '#faf9f5',
    darkBg: '#141413',
    dragSpring: {
      stiffness: 420,
      damping: 30,
      liftScale: 1.03,
      maxTilt: 1.2,
      tiltFactor: 0.002,
      settleMs: 280
    },

    mount(ctx) {
      if (!ctx || !ctx.worldStage) return;
      const token = ++mountToken;
      clearRuntime(ctx);

      activeCtx = ctx;
      stageRef = ctx.worldStage;
      currentDark = Boolean(ctx.isDark?.());
      abortController = new AbortController();

      buildStageDom(ctx.worldStage, currentDark);
      mountTopbarColophon();
      resizeCanvas();

      // Draw initial synchronous frame immediately (covers reduced-motion & instant paint)
      drawFrame(performance.now() * 0.001, Boolean(ctx.isReducedMotion?.()));

      const signal = abortController.signal;

      window.addEventListener('pointermove', (e) => {
        if (token !== mountToken || !viewportW || !viewportH) return;
        const nx = Math.max(0, Math.min(1, e.clientX / viewportW));
        const ny = Math.max(0, Math.min(1, e.clientY / viewportH));
        targetPtrX = nx;
        targetPtrY = ny;

        const dist = Math.hypot((nx - lastMoveX) * viewportW, (ny - lastMoveY) * viewportH);
        lastMoveX = nx;
        lastMoveY = ny;

        const nowSec = performance.now() * 0.001;
        if (dist > 26 && nowSec - lastRippleTime > 0.18 && !ctx.isReducedMotion?.()) {
          lastRippleTime = nowSec;
          spawnInkRipple(e.clientX, e.clientY, Math.min(84, 34 + dist * 0.4), 0.72);
        }
      }, { passive: true, signal });

      window.addEventListener('pointerdown', (e) => {
        if (token !== mountToken || ctx.isReducedMotion?.()) return;
        spawnInkRipple(e.clientX, e.clientY, 108, 1.0);
      }, { passive: true, signal });

      document.addEventListener('visibilitychange', () => {
        if (token !== mountToken) return;
        if (!document.hidden && !ctx.isReducedMotion?.() && rafId === null) {
          scheduleLoop(token);
        }
      }, { signal });

      clockIntervalId = setInterval(() => {
        if (token !== mountToken) return;
        updateColophonClock();
      }, 15000);

      scheduleLoop(token);
    },

    unmount(ctx) {
      mountToken += 1;
      clearRuntime(ctx);
      activeCtx = null;
    },

    onThemeChange(dark, ctx) {
      currentDark = Boolean(dark);
      if (ctx) activeCtx = ctx;
      updateSvgPalette(currentDark);
      drawFrame(performance.now() * 0.001, Boolean(activeCtx?.isReducedMotion?.()));
    },

    onResize(width, height, ctx) {
      if (ctx) activeCtx = ctx;
      viewportW = Math.max(1, Number(width) || window.innerWidth || 1280);
      viewportH = Math.max(1, Number(height) || window.innerHeight || 720);
      resizeCanvas();
      drawFrame(performance.now() * 0.001, Boolean(activeCtx?.isReducedMotion?.()));
    }
  };

  if (typeof window.registerWorldPlugin === 'function') {
    window.registerWorldPlugin('i', worldIPlugin);
  } else {
    window.WORLD_PLUGINS = window.WORLD_PLUGINS || {};
    window.WORLD_PLUGINS.i = worldIPlugin;
  }
})();
