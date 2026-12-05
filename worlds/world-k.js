/* ==========================================================================
   WORLD K — Figma Canvas Plugin
   20px Dot Grid + Rulers · 3 Multiplayer Bezier Cursors · Smart Guides
   ========================================================================== */
(function () {
  'use strict';

  let mountToken = 0;
  let activeCtx = null;
  let currentDark = false;
  let stageWidth = 0;
  let stageHeight = 0;

  let canvasEl = null;
  let ctx2d = null;
  let cursorsLayer = null;
  let rafId = null;
  let abortCtrl = null;
  let lastFrameTime = 0;

  // 3 multiplayer collaborators matching figma/DESIGN.md accents
  const COLLABORATORS = [
    {
      id: 'maya',
      name: 'Maya',
      color: '#ff3d8b',
      ink: '#000000',
      speed: 0.11,
      phase: 0.05,
      marqueePhase: 0.2,
      avoidX: 0,
      avoidY: 0,
      el: null,
      waypoints: [
        [0.16, 0.24], [0.34, 0.18], [0.46, 0.36],
        [0.28, 0.48], [0.14, 0.40]
      ]
    },
    {
      id: 'leo',
      name: 'Leo',
      color: '#0d99ff',
      ink: '#000000',
      speed: 0.085,
      phase: 0.41,
      marqueePhase: 0.55,
      avoidX: 0,
      avoidY: 0,
      el: null,
      waypoints: [
        [0.68, 0.20], [0.84, 0.28], [0.78, 0.54],
        [0.58, 0.48], [0.60, 0.30]
      ]
    },
    {
      id: 'kai',
      name: 'Kai',
      color: '#1ea64a',
      ink: '#000000',
      speed: 0.095,
      phase: 0.74,
      marqueePhase: 0.85,
      avoidX: 0,
      avoidY: 0,
      el: null,
      waypoints: [
        [0.24, 0.72], [0.48, 0.82], [0.74, 0.76],
        [0.64, 0.62], [0.38, 0.60]
      ]
    }
  ];

  // Evaluate closed Catmull-Rom-to-Cubic-Bezier spline for smooth organic cursor paths
  function sampleClosedSpline(waypoints, tNorm) {
    const n = waypoints.length;
    const u = ((tNorm % 1) + 1) % 1;
    const scaled = u * n;
    const idx = Math.floor(scaled);
    const f = scaled - idx;

    const p0 = waypoints[(idx - 1 + n) % n];
    const p1 = waypoints[idx % n];
    const p2 = waypoints[(idx + 1) % n];
    const p3 = waypoints[(idx + 2) % n];

    // Convert Catmull-Rom segment [p1 -> p2] to cubic Bezier control points
    const c1x = p1[0] + (p2[0] - p0[0]) / 6;
    const c1y = p1[1] + (p2[1] - p0[1]) / 6;
    const c2x = p2[0] - (p3[0] - p1[0]) / 6;
    const c2y = p2[1] - (p3[1] - p1[1]) / 6;

    const inv = 1 - f;
    const inv2 = inv * inv;
    const f2 = f * f;

    const x =
      inv2 * inv * p1[0] +
      3 * inv2 * f * c1x +
      3 * inv * f2 * c2x +
      f2 * f * p2[0];
    const y =
      inv2 * inv * p1[1] +
      3 * inv2 * f * c1y +
      3 * inv * f2 * c2y +
      f2 * f * p2[1];

    return { x, y };
  }

  function clearRuntime() {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (abortCtrl) {
      try {
        abortCtrl.abort();
      } catch {}
      abortCtrl = null;
    }
    for (const c of COLLABORATORS) {
      c.avoidX = 0;
      c.avoidY = 0;
      c.el = null;
    }
    cursorsLayer = null;
    canvasEl = null;
    ctx2d = null;
  }

  function resizeCanvas() {
    if (!canvasEl) return;
    const rect = canvasEl.getBoundingClientRect();
    stageWidth = Math.max(1, Math.floor(rect.width || window.innerWidth));
    stageHeight = Math.max(1, Math.floor(rect.height || window.innerHeight));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvasEl.width = Math.floor(stageWidth * dpr);
    canvasEl.height = Math.floor(stageHeight * dpr);
    if (ctx2d) {
      ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
  }

  function getPointerNormalized() {
    try {
      const p = activeCtx?.getPointer ? activeCtx.getPointer() : null;
      if (p && Number.isFinite(p.smoothX) && Number.isFinite(p.smoothY)) {
        return { x: p.smoothX, y: p.smoothY };
      }
    } catch {}
    return { x: 0.5, y: 0.35 };
  }

  function buildStageDom(worldStage) {
    worldStage.innerHTML = '';

    const canvas = document.createElement('canvas');
    canvas.className = 'world-k-canvas';
    canvas.setAttribute('aria-hidden', 'true');
    worldStage.appendChild(canvas);
    canvasEl = canvas;
    ctx2d = canvas.getContext('2d');

    const layer = document.createElement('div');
    layer.className = 'world-k-cursors';
    layer.setAttribute('aria-hidden', 'true');

    for (const collab of COLLABORATORS) {
      const cursorEl = document.createElement('div');
      cursorEl.className = 'world-k-cursor';
      cursorEl.innerHTML = `
        <svg class="world-k-cursor-arrow" viewBox="0 0 18 20" width="16" height="18" aria-hidden="true">
          <path d="M1.5 1.5L15.5 8.5L9.2 10.6L6.8 17.2L1.5 1.5Z" fill="${collab.color}" stroke="#ffffff" stroke-width="1.35" stroke-linejoin="round"/>
        </svg>
        <span class="world-k-cursor-pill" style="background:${collab.color};color:${collab.ink}">${collab.name}</span>
      `;
      layer.appendChild(cursorEl);
      collab.el = cursorEl;
    }

    worldStage.appendChild(layer);
    cursorsLayer = layer;
  }

  function drawDotGridAndRulers(c, w, h, pxPx, pyPx, dark) {
    const step = 20;
    const dotCol = dark ? 'rgba(255, 255, 255, 0.13)' : 'rgba(0, 0, 0, 0.11)';

    // 1. 20px Infinite Canvas Dot Grid (skip top/left 18px ruler gutter)
    c.fillStyle = dotCol;
    for (let x = step; x < w; x += step) {
      for (let y = step; y < h; y += step) {
        c.fillRect(x, y, 1.25, 1.25);
      }
    }

    // 2. Subtle Figma Top & Left Coordinate Rulers
    const rulerBg = dark ? 'rgba(30, 30, 30, 0.72)' : 'rgba(255, 255, 255, 0.78)';
    const rulerLine = dark ? 'rgba(255, 255, 255, 0.14)' : 'rgba(0, 0, 0, 0.1)';
    const tickCol = dark ? 'rgba(255, 255, 255, 0.34)' : 'rgba(0, 0, 0, 0.34)';

    c.fillStyle = rulerBg;
    c.fillRect(0, 0, w, 16);
    c.fillRect(0, 16, 16, h - 16);

    c.strokeStyle = rulerLine;
    c.lineWidth = 1;
    c.beginPath();
    c.moveTo(0, 16.5);
    c.lineTo(w, 16.5);
    c.moveTo(16.5, 0);
    c.lineTo(16.5, h);
    c.stroke();

    // Pointer position highlight band on rulers
    c.fillStyle = dark ? 'rgba(13, 153, 255, 0.24)' : 'rgba(13, 153, 255, 0.16)';
    c.fillRect(Math.max(16, pxPx - 12), 0, 24, 16);
    c.fillRect(0, Math.max(16, pyPx - 12), 16, 24);

    c.strokeStyle = tickCol;
    c.fillStyle = tickCol;
    c.font = '500 9px "JetBrains Mono", ui-monospace, monospace';
    c.textBaseline = 'top';

    c.beginPath();
    for (let x = 100; x < w; x += 20) {
      const major = x % 100 === 0;
      c.moveTo(x + 0.5, major ? 4 : 11);
      c.lineTo(x + 0.5, 16);
      if (major && x + 28 < w) {
        c.fillText(String(x), x + 3, 2);
      }
    }
    for (let y = 100; y < h; y += 20) {
      const major = y % 100 === 0;
      c.moveTo(major ? 4 : 11, y + 0.5);
      c.lineTo(16, y + 0.5);
      if (major && y + 16 < h) {
        c.save();
        c.translate(2, y + 3);
        c.fillText(String(y), 0, 0);
        c.restore();
      }
    }
    c.stroke();
  }

  function drawVectorBeziers(c, w, h, t, dark) {
    // Two gentle ambient vector curves with editable control handles
    const driftA = Math.sin(t * 0.55) * 22;
    const driftB = Math.cos(t * 0.45) * 18;

    const curves = [
      {
        p0: [w * 0.08, h * 0.34],
        c1: [w * 0.22, h * 0.16 + driftA],
        c2: [w * 0.38, h * 0.48 - driftB],
        p1: [w * 0.54, h * 0.26],
        stroke: dark ? 'rgba(13, 153, 255, 0.30)' : 'rgba(13, 153, 255, 0.24)',
        handle: '#0d99ff'
      },
      {
        p0: [w * 0.48, h * 0.78],
        c1: [w * 0.62, h * 0.62 - driftA],
        c2: [w * 0.78, h * 0.88 + driftB],
        p1: [w * 0.92, h * 0.68],
        stroke: dark ? 'rgba(255, 61, 139, 0.26)' : 'rgba(255, 61, 139, 0.20)',
        handle: '#ff3d8b'
      }
    ];

    for (const cv of curves) {
      // Main cubic Bezier path
      c.save();
      c.strokeStyle = cv.stroke;
      c.lineWidth = 1.6;
      c.beginPath();
      c.moveTo(cv.p0[0], cv.p0[1]);
      c.bezierCurveTo(cv.c1[0], cv.c1[1], cv.c2[0], cv.c2[1], cv.p1[0], cv.p1[1]);
      c.stroke();

      // Tangent handle arms
      c.strokeStyle = dark ? 'rgba(255, 255, 255, 0.2)' : 'rgba(0, 0, 0, 0.18)';
      c.lineWidth = 1;
      c.setLineDash([3, 3]);
      c.beginPath();
      c.moveTo(cv.p0[0], cv.p0[1]);
      c.lineTo(cv.c1[0], cv.c1[1]);
      c.moveTo(cv.p1[0], cv.p1[1]);
      c.lineTo(cv.c2[0], cv.c2[1]);
      c.stroke();
      c.setLineDash([]);

      // Square vertex nodes at endpoints
      const nodeFill = dark ? '#2c2c2c' : '#ffffff';
      for (const pt of [cv.p0, cv.p1]) {
        c.fillStyle = nodeFill;
        c.strokeStyle = cv.handle;
        c.lineWidth = 1.4;
        c.fillRect(pt[0] - 3.5, pt[1] - 3.5, 7, 7);
        c.strokeRect(pt[0] - 3.5, pt[1] - 3.5, 7, 7);
      }

      // Circular Bezier handle knobs
      for (const hPt of [cv.c1, cv.c2]) {
        c.fillStyle = nodeFill;
        c.strokeStyle = cv.handle;
        c.lineWidth = 1.3;
        c.beginPath();
        c.arc(hPt[0], hPt[1], 3.5, 0, Math.PI * 2);
        c.fill();
        c.stroke();
      }
      c.restore();
    }
  }

  function drawPointerSmartGuides(c, w, h, pxPx, pyPx, dark) {
    const guideColor = dark ? 'rgba(255, 61, 139, 0.34)' : 'rgba(255, 61, 139, 0.28)';
    const strongGuide = '#ff3d8b';

    c.save();
    c.strokeStyle = guideColor;
    c.lineWidth = 1;
    c.setLineDash([4, 4]);
    c.beginPath();
    c.moveTo(16, Math.round(pyPx) + 0.5);
    c.lineTo(w, Math.round(pyPx) + 0.5);
    c.moveTo(Math.round(pxPx) + 0.5, 16);
    c.lineTo(Math.round(pxPx) + 0.5, h);
    c.stroke();
    c.setLineDash([]);

    // Small magenta crosshair ticks at intersection
    c.strokeStyle = strongGuide;
    c.lineWidth = 1.4;
    c.beginPath();
    c.moveTo(pxPx - 6, pyPx);
    c.lineTo(pxPx + 6, pyPx);
    c.moveTo(pxPx, pyPx - 6);
    c.lineTo(pxPx, pyPx + 6);
    c.stroke();

    // Crisp coordinate pill near top-left ruler corner (never overflows mobile)
    const coordText = `X ${Math.round(pxPx)} · Y ${Math.round(pyPx)}`;
    c.font = '600 10px "JetBrains Mono", ui-monospace, monospace';
    const textW = c.measureText(coordText).width;
    const boxW = textW + 14;
    const boxX = Math.min(w - boxW - 12, Math.max(24, pxPx + 14));
    const boxY = Math.min(h - 28, Math.max(24, pyPx + 14));

    c.fillStyle = dark ? 'rgba(44, 44, 44, 0.9)' : 'rgba(255, 255, 255, 0.92)';
    c.strokeStyle = strongGuide;
    c.lineWidth = 1;
    c.beginPath();
    if (typeof c.roundRect === 'function') {
      c.roundRect(boxX, boxY, boxW, 18, 9);
    } else {
      c.rect(boxX, boxY, boxW, 18);
    }
    c.fill();
    c.stroke();

    c.fillStyle = dark ? '#ffffff' : '#000000';
    c.textBaseline = 'middle';
    c.fillText(coordText, boxX + 7, boxY + 9.5);
    c.restore();
  }

  function updateAndDrawCollaborators(c, w, h, pxPx, pyPx, t, dt, dark, reduced) {
    const safeDt = Math.min(0.05, Math.max(0.001, dt));
    const compact = w < 768;

    for (let i = 0; i < COLLABORATORS.length; i++) {
      const collab = COLLABORATORS[i];
      const u = collab.phase + (reduced ? 0 : t * collab.speed);
      const pt = sampleClosedSpline(collab.waypoints, u);
      const baseX = pt.x * w;
      const baseY = pt.y * h;

      // Gentle pointer avoidance physics (smooth spring-like steering around live user pointer)
      let targetAvoidX = 0;
      let targetAvoidY = 0;
      if (!reduced) {
        const dx = baseX - pxPx;
        const dy = baseY - pyPx;
        const dist = Math.hypot(dx, dy);
        const radius = compact ? 95 : 155;
        if (dist > 0.5 && dist < radius) {
          const push = ((radius - dist) / radius) * (compact ? 42 : 76);
          targetAvoidX = (dx / dist) * push;
          targetAvoidY = (dy / dist) * push;
        }
      }

      const blend = reduced ? 1 : 1 - Math.exp(-8 * safeDt);
      collab.avoidX += (targetAvoidX - collab.avoidX) * blend;
      collab.avoidY += (targetAvoidY - collab.avoidY) * blend;

      const cx = Math.max(22, Math.min(w - 78, baseX + collab.avoidX));
      const cy = Math.max(22, Math.min(h - 36, baseY + collab.avoidY));

      // Draw periodic temporary dashed selection marquee & anchor points behind cursor
      const cycle = ((reduced ? 0.35 : t * 0.22) + collab.marqueePhase) % 1;
      if (cycle < 0.62) {
        const local = cycle / 0.62;
        const envelope = local < 0.2 ? local / 0.2 : local > 0.8 ? (1 - local) / 0.2 : 1;
        const mw = (compact ? 64 : 112) * (0.45 + 0.55 * Math.min(1, local * 1.4));
        const mh = (compact ? 36 : 56) * (0.45 + 0.55 * Math.min(1, local * 1.4));
        const mx = Math.max(20, cx - mw);
        const my = Math.max(20, cy - mh);

        c.save();
        c.globalAlpha = envelope * (dark ? 0.48 : 0.38);
        c.strokeStyle = i === 1 ? '#0d99ff' : collab.color;
        c.fillStyle = i === 1
          ? (dark ? 'rgba(13, 153, 255, 0.14)' : 'rgba(13, 153, 255, 0.08)')
          : (dark ? 'rgba(255, 255, 255, 0.05)' : 'rgba(0, 0, 0, 0.03)');
        c.lineWidth = 1.25;
        c.setLineDash([4, 3]);
        c.fillRect(mx, my, mw, mh);
        c.strokeRect(mx, my, mw, mh);
        c.setLineDash([]);

        // 4 corner anchor squares on marquee
        const anchorStroke = i === 1 ? '#0d99ff' : collab.color;
        c.fillStyle = dark ? '#2c2c2c' : '#ffffff';
        c.strokeStyle = anchorStroke;
        c.lineWidth = 1.2;
        const corners = [
          [mx, my],
          [mx + mw, my],
          [mx, my + mh],
          [mx + mw, my + mh]
        ];
        for (const [ax, ay] of corners) {
          c.fillRect(ax - 2.5, ay - 2.5, 5, 5);
          c.strokeRect(ax - 2.5, ay - 2.5, 5, 5);
        }
        c.restore();
      }

      if (collab.el) {
        collab.el.style.transform = `translate3d(${cx.toFixed(1)}px, ${cy.toFixed(1)}px, 0)`;
      }
    }
  }

  function drawFrame(ts, dt) {
    if (!ctx2d || !stageWidth || !stageHeight) return;
    const c = ctx2d;
    const w = stageWidth;
    const h = stageHeight;
    const dark = currentDark;
    const t = ts * 0.001;
    const reduced = activeCtx?.isReducedMotion ? activeCtx.isReducedMotion() : false;

    const ptr = getPointerNormalized();
    const pxPx = Math.max(18, Math.min(w - 4, ptr.x * w));
    const pyPx = Math.max(18, Math.min(h - 4, ptr.y * h));

    c.clearRect(0, 0, w, h);

    drawDotGridAndRulers(c, w, h, pxPx, pyPx, dark);
    drawVectorBeziers(c, w, h, reduced ? 0 : t, dark);
    drawPointerSmartGuides(c, w, h, pxPx, pyPx, dark);
    updateAndDrawCollaborators(c, w, h, pxPx, pyPx, t, dt, dark, reduced);
  }

  function startLoop(token) {
    if (token !== mountToken) return;
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }

    lastFrameTime = performance.now();
    const tick = (ts) => {
      if (token !== mountToken) return;
      const dt = (ts - lastFrameTime) * 0.001;
      lastFrameTime = ts;

      drawFrame(ts, dt);

      const reduced = activeCtx?.isReducedMotion ? activeCtx.isReducedMotion() : false;
      if (!reduced && !document.hidden) {
        rafId = requestAnimationFrame(tick);
      } else {
        rafId = null;
      }
    };

    const reduced = activeCtx?.isReducedMotion ? activeCtx.isReducedMotion() : false;
    if (reduced) {
      drawFrame(performance.now(), 0.016);
      return;
    }
    if (!document.hidden) {
      rafId = requestAnimationFrame(tick);
    }
  }

  const worldKPlugin = {
    key: 'k',
    label: 'K · Figma Canvas',
    shortLabel: 'K · Figma',
    dna: 'Pastel Story Blocks · Multiplayer Bezier Cursors · Magenta Smart Guides · Elastic Vector',
    lightBg: '#ffffff',
    darkBg: '#1e1e1e',
    dragSpring: {
      stiffness: 480,
      damping: 24,
      liftScale: 1.05,
      maxTilt: 2.2,
      tiltFactor: 0.0024,
      settleMs: 310
    },

    mount(ctx) {
      const token = ++mountToken;
      clearRuntime();
      activeCtx = ctx || null;
      currentDark = ctx?.isDark ? Boolean(ctx.isDark()) : document.body.classList.contains('dark');

      const worldStage = ctx?.worldStage || document.getElementById('worldStage');
      if (!worldStage) return;

      buildStageDom(worldStage);
      resizeCanvas();

      abortCtrl = new AbortController();
      document.addEventListener(
        'visibilitychange',
        () => {
          if (token !== mountToken) return;
          if (!document.hidden && rafId === null) {
            startLoop(token);
          } else if (document.hidden && rafId !== null) {
            cancelAnimationFrame(rafId);
            rafId = null;
          }
        },
        { signal: abortCtrl.signal }
      );

      drawFrame(performance.now(), 0.016);
      startLoop(token);
    },

    unmount(ctx) {
      mountToken += 1;
      clearRuntime();
      activeCtx = null;
      const worldStage = ctx?.worldStage || document.getElementById('worldStage');
      if (worldStage) {
        worldStage.innerHTML = '';
      }
    },

    onThemeChange(dark, ctx) {
      if (ctx) activeCtx = ctx;
      currentDark = Boolean(dark);
      drawFrame(performance.now(), 0.016);
    },

    onResize(width, height, ctx) {
      if (ctx) activeCtx = ctx;
      resizeCanvas();
      drawFrame(performance.now(), 0.016);
    }
  };

  if (typeof window.registerWorldPlugin === 'function') {
    window.registerWorldPlugin('k', worldKPlugin);
  } else {
    window.WORLD_PLUGINS = window.WORLD_PLUGINS || {};
    window.WORLD_PLUGINS.k = worldKPlugin;
  }
})();
