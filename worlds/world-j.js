/* ==========================================================================
   WORLD J — Vercel Geist Plugin
   Architectural Blueprint Crosshair Matrix, Geist Blue Data-Packet Beams
   & Edge Deployment Telemetry
   ========================================================================== */
(function () {
  'use strict';

  const CELL_SIZE = 64;
  const POINTER_RADIUS = 195;
  const MAX_BURSTS = 16;
  const PACKET_COUNT = 12;

  let mountToken = 0;
  let activeCtx = null;
  let canvasEl = null;
  let ctx2d = null;
  let stageWidth = 0;
  let stageHeight = 0;
  let rafId = null;
  let telemetryIntervalId = null;
  let abortCtrl = null;
  let chromeNodes = [];
  let regionEl = null;
  let currentDark = false;
  let lastTs = 0;

  let packets = [];
  let bursts = [];

  const EDGE_REGIONS = ['iad1 · 11ms', 'sfo1 · 14ms', 'fra1 · 18ms', 'hnd1 · 16ms'];
  let regionIdx = 0;

  function clearRuntime() {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (telemetryIntervalId !== null) {
      clearInterval(telemetryIntervalId);
      telemetryIntervalId = null;
    }
    if (abortCtrl) {
      try {
        abortCtrl.abort();
      } catch {}
      abortCtrl = null;
    }
    for (const node of chromeNodes) {
      try {
        node.remove();
      } catch {}
    }
    chromeNodes = [];
    regionEl = null;
    canvasEl = null;
    ctx2d = null;
    bursts = [];
  }

  function createPacket(idx, w, h) {
    const cols = Math.max(2, Math.floor((w || 1280) / CELL_SIZE));
    const rows = Math.max(2, Math.floor((h || 800) / CELL_SIZE));
    const horizontal = idx % 2 === 0;
    const dir = idx % 4 < 2 ? 1 : -1;
    const speed = 135 + (idx % 5) * 28;
    const tail = 76 + (idx % 3) * 24;

    if (horizontal) {
      const track = (1 + ((idx * 3) % Math.max(1, rows - 1))) * CELL_SIZE;
      const pos = ((idx * 173) % Math.max(200, w || 1280));
      return { horizontal: true, dir, track, pos, speed, tail };
    }
    const track = (1 + ((idx * 5) % Math.max(1, cols - 1))) * CELL_SIZE;
    const pos = ((idx * 139) % Math.max(200, h || 800));
    return { horizontal: false, dir, track, pos, speed, tail };
  }

  function initPackets() {
    const w = stageWidth || window.innerWidth || 1280;
    const h = stageHeight || window.innerHeight || 800;
    packets = Array.from({ length: PACKET_COUNT }, (_, i) => createPacket(i, w, h));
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

    const cols = Math.max(2, Math.floor(stageWidth / CELL_SIZE));
    const rows = Math.max(2, Math.floor(stageHeight / CELL_SIZE));
    for (let i = 0; i < packets.length; i++) {
      const p = packets[i];
      if (p.horizontal) {
        if (p.track >= stageHeight) {
          p.track = Math.max(CELL_SIZE, ((i % Math.max(1, rows - 1)) + 1) * CELL_SIZE);
        }
      } else if (p.track >= stageWidth) {
        p.track = Math.max(CELL_SIZE, ((i % Math.max(1, cols - 1)) + 1) * CELL_SIZE);
      }
    }
  }

  function mountTopbarTelemetry() {
    const topbar = document.querySelector('.topbar');
    const topActions = topbar?.querySelector('.top-actions');
    if (!topbar || !topActions) return;

    const pill = document.createElement('div');
    pill.className = 'world-j-deploy-pill';
    pill.setAttribute('aria-hidden', 'true');
    pill.innerHTML = `
      <span class="world-j-triangle">▲</span>
      <span class="world-j-deploy-status"><span class="world-j-deploy-dot"></span>EDGE · SYNC</span>
      <span class="world-j-deploy-sep">/</span>
      <span class="world-j-deploy-region">${EDGE_REGIONS[0]}</span>
    `;

    topbar.insertBefore(pill, topActions);
    chromeNodes.push(pill);
    regionEl = pill.querySelector('.world-j-deploy-region');
  }

  function spawnBurst(clientX, clientY) {
    if (!stageWidth || !stageHeight) return;
    const vx = Math.round(clientX / CELL_SIZE) * CELL_SIZE;
    const vy = Math.round(clientY / CELL_SIZE) * CELL_SIZE;
    if (bursts.length >= MAX_BURSTS) {
      bursts.shift();
    }
    bursts.push({
      x: vx,
      y: vy,
      age: 0,
      life: 0.72
    });
  }

  function stepSimulation(dt) {
    const w = stageWidth;
    const h = stageHeight;
    if (!w || !h) return;

    const cols = Math.max(2, Math.floor(w / CELL_SIZE));
    const rows = Math.max(2, Math.floor(h / CELL_SIZE));

    for (let i = 0; i < packets.length; i++) {
      const p = packets[i];
      p.pos += p.dir * p.speed * dt;
      const limit = p.horizontal ? w : h;
      if (p.dir > 0 && p.pos - p.tail > limit) {
        p.pos = -16;
        const maxTracks = p.horizontal ? rows : cols;
        const nextIdx = Math.max(1, Math.floor(((p.track / CELL_SIZE + i + 1) % Math.max(1, maxTracks - 1)) + 1));
        p.track = nextIdx * CELL_SIZE;
      } else if (p.dir < 0 && p.pos + p.tail < 0) {
        p.pos = limit + 16;
        const maxTracks = p.horizontal ? rows : cols;
        const nextIdx = Math.max(1, Math.floor(((p.track / CELL_SIZE + i + 2) % Math.max(1, maxTracks - 1)) + 1));
        p.track = nextIdx * CELL_SIZE;
      }
    }

    for (let i = bursts.length - 1; i >= 0; i--) {
      bursts[i].age += dt;
      if (bursts[i].age >= bursts[i].life) {
        bursts.splice(i, 1);
      }
    }
  }

  function drawFrame() {
    if (!ctx2d || !stageWidth || !stageHeight) return;
    const ctx = ctx2d;
    const w = stageWidth;
    const h = stageHeight;
    const dark = currentDark;

    const ptr = activeCtx?.getPointer ? activeCtx.getPointer() : { smoothX: 0.5, smoothY: 0.35 };
    const px = (ptr.smoothX ?? 0.5) * w;
    const py = (ptr.smoothY ?? 0.35) * h;

    const blueRgb = dark ? '50, 145, 255' : '0, 112, 243';
    const monoRgb = dark ? '255, 255, 255' : '0, 0, 0';

    ctx.clearRect(0, 0, w, h);

    // 1. Precision 1px architectural blueprint hairline grid
    ctx.lineWidth = 1;
    ctx.strokeStyle = `rgba(${monoRgb}, ${dark ? 0.055 : 0.045})`;
    ctx.beginPath();
    for (let x = CELL_SIZE; x < w; x += CELL_SIZE) {
      const sx = x + 0.5;
      ctx.moveTo(sx, 0);
      ctx.lineTo(sx, h);
    }
    for (let y = CELL_SIZE; y < h; y += CELL_SIZE) {
      const sy = y + 0.5;
      ctx.moveTo(0, sy);
      ctx.lineTo(w, sy);
    }
    ctx.stroke();

    // Major blueprint interval lines every 4 cells
    ctx.save();
    ctx.setLineDash([3, 5]);
    ctx.strokeStyle = `rgba(${monoRgb}, ${dark ? 0.095 : 0.075})`;
    ctx.beginPath();
    for (let x = CELL_SIZE * 4; x < w; x += CELL_SIZE * 4) {
      const sx = x + 0.5;
      ctx.moveTo(sx, 0);
      ctx.lineTo(sx, h);
    }
    for (let y = CELL_SIZE * 4; y < h; y += CELL_SIZE * 4) {
      const sy = y + 0.5;
      ctx.moveTo(0, sy);
      ctx.lineTo(w, sy);
    }
    ctx.stroke();
    ctx.restore();

    // 2. Highlighted grid cell frame closest to pointer
    const snapCellX = Math.floor(px / CELL_SIZE) * CELL_SIZE;
    const snapCellY = Math.floor(py / CELL_SIZE) * CELL_SIZE;
    ctx.fillStyle = `rgba(${blueRgb}, ${dark ? 0.045 : 0.032})`;
    ctx.fillRect(snapCellX, snapCellY, CELL_SIZE, CELL_SIZE);
    ctx.strokeStyle = `rgba(${blueRgb}, ${dark ? 0.24 : 0.16})`;
    ctx.strokeRect(snapCellX + 0.5, snapCellY + 0.5, CELL_SIZE, CELL_SIZE);

    // 3. Intersection + crosshairs (smoothly illuminate & scale near pointer)
    const rMaxSq = POINTER_RADIUS * POINTER_RADIUS;
    for (let x = CELL_SIZE; x < w; x += CELL_SIZE) {
      for (let y = CELL_SIZE; y < h; y += CELL_SIZE) {
        const dx = x - px;
        const dy = y - py;
        const distSq = dx * dx + dy * dy;

        let proximity = 0;
        if (distSq < rMaxSq) {
          const t = 1 - Math.sqrt(distSq) / POINTER_RADIUS;
          proximity = t * t * (3 - 2 * t);
        }

        const arm = 3.5 + proximity * 5;
        const sx = x + 0.5;
        const sy = y + 0.5;

        if (proximity > 0.02) {
          ctx.strokeStyle = `rgba(${blueRgb}, ${0.18 + proximity * (dark ? 0.78 : 0.72)})`;
          ctx.lineWidth = 1 + proximity * 0.6;
        } else {
          ctx.strokeStyle = `rgba(${monoRgb}, ${dark ? 0.16 : 0.13})`;
          ctx.lineWidth = 1;
        }

        ctx.beginPath();
        ctx.moveTo(sx - arm, sy);
        ctx.lineTo(sx + arm, sy);
        ctx.moveTo(sx, sy - arm);
        ctx.lineTo(sx, sy + arm);
        ctx.stroke();

        if (proximity > 0.55) {
          ctx.fillStyle = `rgba(${blueRgb}, ${(proximity - 0.55) * 1.4})`;
          ctx.beginPath();
          ctx.arc(sx, sy, 2, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    // 4. Traveling Geist Blue data-packet beams along grid tracks
    for (const p of packets) {
      if (p.horizontal) {
        const y = p.track + 0.5;
        if (y > h) continue;
        const headX = p.pos;
        const tailX = headX - p.dir * p.tail;
        const grad = ctx.createLinearGradient(tailX, y, headX, y);
        grad.addColorStop(0, `rgba(${blueRgb}, 0)`);
        grad.addColorStop(0.65, `rgba(${blueRgb}, ${dark ? 0.35 : 0.25})`);
        grad.addColorStop(1, `rgba(${blueRgb}, ${dark ? 0.95 : 0.85})`);

        ctx.strokeStyle = grad;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(tailX, y);
        ctx.lineTo(headX, y);
        ctx.stroke();

        ctx.fillStyle = `rgba(${blueRgb}, ${dark ? 0.95 : 0.9})`;
        ctx.beginPath();
        ctx.arc(headX, y, 2.2, 0, Math.PI * 2);
        ctx.fill();
      } else {
        const x = p.track + 0.5;
        if (x > w) continue;
        const headY = p.pos;
        const tailY = headY - p.dir * p.tail;
        const grad = ctx.createLinearGradient(x, tailY, x, headY);
        grad.addColorStop(0, `rgba(${blueRgb}, 0)`);
        grad.addColorStop(0.65, `rgba(${blueRgb}, ${dark ? 0.35 : 0.25})`);
        grad.addColorStop(1, `rgba(${blueRgb}, ${dark ? 0.95 : 0.85})`);

        ctx.strokeStyle = grad;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(x, tailY);
        ctx.lineTo(x, headY);
        ctx.stroke();

        ctx.fillStyle = `rgba(${blueRgb}, ${dark ? 0.95 : 0.9})`;
        ctx.beginPath();
        ctx.arc(x, headY, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 5. Interactive click node-pulse bursts snapped to grid vertices
    for (const b of bursts) {
      const k = Math.min(1, b.age / b.life);
      const ease = 1 - Math.pow(1 - k, 3);
      const alpha = (1 - k) * (dark ? 0.85 : 0.72);
      const radius = 8 + ease * 58;
      const sx = b.x + 0.5;
      const sy = b.y + 0.5;

      // Expanding architectural square reticle
      ctx.strokeStyle = `rgba(${blueRgb}, ${alpha * 0.75})`;
      ctx.lineWidth = 1.25;
      ctx.strokeRect(sx - radius * 0.65, sy - radius * 0.65, radius * 1.3, radius * 1.3);

      // 4 orthogonal track rays shooting out from vertex
      const rayStart = 6 + ease * 18;
      const rayEnd = 16 + ease * 84;
      ctx.strokeStyle = `rgba(${blueRgb}, ${alpha})`;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(sx + rayStart, sy); ctx.lineTo(sx + rayEnd, sy);
      ctx.moveTo(sx - rayStart, sy); ctx.lineTo(sx - rayEnd, sy);
      ctx.moveTo(sx, sy + rayStart); ctx.lineTo(sx, sy + rayEnd);
      ctx.moveTo(sx, sy - rayStart); ctx.lineTo(sx, sy - rayEnd);
      ctx.stroke();
    }
  }

  function startAnimationLoop(token) {
    if (token !== mountToken) return;
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    lastTs = performance.now();

    const tick = (ts) => {
      if (token !== mountToken) return;
      const dt = Math.min(0.05, Math.max(0.001, (ts - lastTs) / 1000));
      lastTs = ts;

      const reduced = activeCtx?.isReducedMotion ? activeCtx.isReducedMotion() : false;
      if (!reduced) {
        stepSimulation(dt);
      }
      drawFrame();

      if (!reduced && !document.hidden) {
        rafId = requestAnimationFrame(tick);
      } else {
        rafId = null;
      }
    };

    rafId = requestAnimationFrame(tick);
  }

  function buildStageDom(worldStage) {
    worldStage.innerHTML = '';
    const canvas = document.createElement('canvas');
    canvas.className = 'world-j-canvas';
    canvas.setAttribute('aria-hidden', 'true');
    worldStage.appendChild(canvas);
    canvasEl = canvas;
    ctx2d = canvas.getContext('2d');
  }

  const worldJPlugin = {
    key: 'j',
    label: 'J · Vercel Geist',
    shortLabel: 'J · Vercel',
    dna: 'Monochrome Blueprint Grid · Geist + Mono · Crosshair Packet Beams · Surgical Snap',
    lightBg: '#ffffff',
    darkBg: '#000000',
    dragSpring: {
      stiffness: 980,
      damping: 58,
      liftScale: 1.02,
      maxTilt: 0,
      tiltFactor: 0,
      settleMs: 150
    },

    mount(ctx) {
      const token = ++mountToken;
      clearRuntime();
      activeCtx = ctx || null;
      currentDark = ctx?.isDark ? Boolean(ctx.isDark()) : document.body.classList.contains('dark');

      const worldStage = ctx?.worldStage || document.getElementById('worldStage');
      if (!worldStage) return;

      buildStageDom(worldStage);
      mountTopbarTelemetry();
      initPackets();
      resizeCanvas();

      abortCtrl = new AbortController();
      const { signal } = abortCtrl;

      window.addEventListener('pointerdown', (e) => {
        if (token !== mountToken) return;
        const reduced = activeCtx?.isReducedMotion ? activeCtx.isReducedMotion() : false;
        if (reduced) return;
        spawnBurst(e.clientX, e.clientY);
      }, { passive: true, signal });

      document.addEventListener('visibilitychange', () => {
        if (token !== mountToken) return;
        const reduced = activeCtx?.isReducedMotion ? activeCtx.isReducedMotion() : false;
        if (!document.hidden && !reduced && rafId === null) {
          startAnimationLoop(token);
        }
      }, { signal });

      const reduced = activeCtx?.isReducedMotion ? activeCtx.isReducedMotion() : false;
      if (reduced) {
        drawFrame();
      } else {
        drawFrame();
        startAnimationLoop(token);
        telemetryIntervalId = setInterval(() => {
          if (token !== mountToken || document.hidden || !regionEl) return;
          regionIdx = (regionIdx + 1) % EDGE_REGIONS.length;
          regionEl.textContent = EDGE_REGIONS[regionIdx];
        }, 4500);
      }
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
      drawFrame();
    },

    onResize(_width, _height, ctx) {
      if (ctx) activeCtx = ctx;
      resizeCanvas();
      drawFrame();
    }
  };

  if (typeof window.registerWorldPlugin === 'function') {
    window.registerWorldPlugin('j', worldJPlugin);
  } else {
    window.WORLD_PLUGINS = window.WORLD_PLUGINS || {};
    window.WORLD_PLUGINS.j = worldJPlugin;
  }
})();
