/* ==========================================================================
   WORLD E — Solari Terminal Plugin
   Split-Flap Departure Board + Swiss Railway Sweep-Hand Chronometer
   ========================================================================== */
(function () {
  'use strict';

  const GSAP_URL = 'https://cdnjs.cloudflare.com/ajax/libs/gsap/3.15.1/gsap.min.js';
  const SPLITTING_JS_URL = 'https://cdn.jsdelivr.net/npm/splitting@1.1.0/dist/splitting.min.js';
  const SPLITTING_CSS_URL = 'https://cdn.jsdelivr.net/npm/splitting@1.1.0/dist/splitting.min.css';

  let mountToken = 0;
  let activeCtx = null;
  let canvasEl = null;
  let ctx2d = null;
  let stageWidth = 0;
  let stageHeight = 0;
  let rafId = null;
  let clockIntervalId = null;
  let visibilityHandler = null;
  let gsapTimelines = [];
  let waapiAnims = [];
  let chromeNodes = [];
  let currentDark = false;
  let smoothClockSweep = 0;

  // SVG Swiss clock hand refs (plugin-owned inside .topbar)
  let svgHourHand = null;
  let svgMinHand = null;
  let svgSecHand = null;
  let gateTimeEl = null;

  function clearRuntime() {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (clockIntervalId !== null) {
      clearInterval(clockIntervalId);
      clockIntervalId = null;
    }
    if (visibilityHandler) {
      document.removeEventListener('visibilitychange', visibilityHandler);
      visibilityHandler = null;
    }
    for (const tl of gsapTimelines) {
      try {
        if (tl && typeof tl.kill === 'function') tl.kill();
      } catch {}
    }
    gsapTimelines = [];

    for (const anim of waapiAnims) {
      try {
        if (anim && typeof anim.cancel === 'function') anim.cancel();
      } catch {}
    }
    waapiAnims = [];

    for (const node of chromeNodes) {
      try {
        node.remove();
      } catch {}
    }
    chromeNodes = [];

    svgHourHand = null;
    svgMinHand = null;
    svgSecHand = null;
    gateTimeEl = null;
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

  function updateGateClockHands() {
    const now = new Date();
    const ms = now.getMilliseconds();
    const sec = now.getSeconds() + ms / 1000;
    // Swiss SBB railway clock signature: smooth sweep that pauses briefly at 58.5s before top-of-minute tick
    const sbbSec = sec < 58.5 ? (sec / 58.5) * 60 : 60;
    const min = now.getMinutes() + Math.floor(now.getSeconds() / 60);
    const hr = (now.getHours() % 12) + now.getMinutes() / 60;

    if (svgHourHand) svgHourHand.setAttribute('transform', `rotate(${(hr * 30).toFixed(2)} 16 16)`);
    if (svgMinHand) svgMinHand.setAttribute('transform', `rotate(${(min * 6).toFixed(2)} 16 16)`);
    if (svgSecHand) svgSecHand.setAttribute('transform', `rotate(${(sbbSec * 6).toFixed(2)} 16 16)`);

    if (gateTimeEl) {
      const hh = String(now.getHours()).padStart(2, '0');
      const mm = String(now.getMinutes()).padStart(2, '0');
      const ss = String(now.getSeconds()).padStart(2, '0');
      gateTimeEl.textContent = `${hh}:${mm}:${ss}`;
    }
  }

  function drawStageFrame(ts) {
    if (!ctx2d || !stageWidth || !stageHeight) return;
    const ctx = ctx2d;
    const dark = currentDark;
    const ptr = activeCtx?.getPointer ? activeCtx.getPointer() : { smoothX: 0.5, smoothY: 0.5 };
    const px = ptr.smoothX ?? 0.5;
    const py = ptr.smoothY ?? 0.5;
    const t = ts * 0.001;

    ctx.clearRect(0, 0, stageWidth, stageHeight);

    // 1. Subtle architectural travertine / midnight concourse grid
    const gridGap = 44;
    ctx.strokeStyle = dark ? 'rgba(255, 190, 46, 0.045)' : 'rgba(32, 34, 38, 0.055)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = (gridGap * 0.5); x < stageWidth; x += gridGap) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, stageHeight);
    }
    for (let y = (gridGap * 0.5); y < stageHeight; y += gridGap) {
      ctx.moveTo(0, y);
      ctx.lineTo(stageWidth, y);
    }
    ctx.stroke();

    // 2. Split-flap horizontal mechanical slot seams across background
    ctx.strokeStyle = dark ? 'rgba(9, 10, 12, 0.45)' : 'rgba(199, 189, 168, 0.25)';
    ctx.beginPath();
    for (let y = 88; y < stageHeight; y += 88) {
      ctx.moveTo(0, y);
      ctx.lineTo(stageWidth, y);
    }
    ctx.stroke();

    // 3. Pointer-reactive Swiss railway chronometer rings
    const cx = stageWidth * 0.72 + (px - 0.5) * 44;
    const cy = stageHeight * 0.48 + (py - 0.5) * 32;
    const baseR = Math.min(stageWidth, stageHeight) * 0.31;

    const ringPrimary = dark ? 'rgba(255, 190, 46, 0.14)' : 'rgba(32, 34, 38, 0.11)';
    const ringSecondary = dark ? 'rgba(255, 90, 38, 0.2)' : 'rgba(214, 54, 38, 0.14)';
    const tickStrong = dark ? 'rgba(255, 190, 46, 0.24)' : 'rgba(32, 34, 38, 0.2)';

    ctx.save();
    ctx.translate(cx, cy);

    // Outer railway bezel ring
    ctx.strokeStyle = ringPrimary;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(0, 0, baseR, 0, Math.PI * 2);
    ctx.stroke();

    ctx.setLineDash([4, 8]);
    ctx.beginPath();
    ctx.arc(0, 0, baseR * 0.78, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    // 60 precision minute/second ticks
    for (let i = 0; i < 60; i++) {
      const ang = (i / 60) * Math.PI * 2 - Math.PI / 2;
      const isHour = i % 5 === 0;
      const rIn = baseR * (isHour ? 0.87 : 0.93);
      const rOut = baseR * 0.985;
      ctx.strokeStyle = isHour ? tickStrong : ringPrimary;
      ctx.lineWidth = isHour ? 2.4 : 1;
      ctx.beginPath();
      ctx.moveTo(Math.cos(ang) * rIn, Math.sin(ang) * rIn);
      ctx.lineTo(Math.cos(ang) * rOut, Math.sin(ang) * rOut);
      ctx.stroke();
    }

    // Sweeping Swiss railway paddle hand synced to wall clock
    const now = new Date();
    const sec = now.getSeconds() + now.getMilliseconds() / 1000;
    const targetSweep = (sec / 60) * Math.PI * 2 - Math.PI / 2;
    smoothClockSweep = targetSweep;

    ctx.save();
    ctx.rotate(smoothClockSweep);
    ctx.strokeStyle = ringSecondary;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(-baseR * 0.18, 0);
    ctx.lineTo(baseR * 0.82, 0);
    ctx.stroke();

    // Signature red/orange circular paddle tip
    ctx.fillStyle = dark ? 'rgba(255, 90, 38, 0.34)' : 'rgba(214, 54, 38, 0.24)';
    ctx.beginPath();
    ctx.arc(baseR * 0.78, 0, 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Rotating subtle radar sweep arc
    ctx.save();
    ctx.rotate(t * 0.18);
    ctx.strokeStyle = dark ? 'rgba(255, 190, 46, 0.1)' : 'rgba(245, 184, 0, 0.18)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(0, 0, baseR * 0.62, 0, Math.PI * 0.42);
    ctx.stroke();
    ctx.restore();

    ctx.restore();

    // 4. Subtle pointer-reactive concourse light vignette
    const grad = ctx.createRadialGradient(px * stageWidth, py * stageHeight, 10, px * stageWidth, py * stageHeight, 360);
    grad.addColorStop(0, dark ? 'rgba(255, 190, 46, 0.06)' : 'rgba(245, 184, 0, 0.09)');
    grad.addColorStop(1, 'transparent');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, stageWidth, stageHeight);
  }

  function startAnimationLoop(token) {
    if (token !== mountToken) return;
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }

    const tick = (ts) => {
      if (token !== mountToken) return;
      drawStageFrame(ts);
      updateGateClockHands();

      const reduced = activeCtx?.isReducedMotion ? activeCtx.isReducedMotion() : false;
      if (!reduced && !document.hidden) {
        rafId = requestAnimationFrame(tick);
      } else {
        rafId = null;
      }
    };

    rafId = requestAnimationFrame(tick);
  }

  function mountTopbarChronometer() {
    const topbar = document.querySelector('.topbar');
    const topActions = topbar?.querySelector('.top-actions');
    if (!topbar || !topActions) return;

    const widget = document.createElement('div');
    widget.className = 'world-e-gate-widget';
    widget.setAttribute('aria-hidden', 'true');
    widget.innerHTML = `
      <svg class="world-e-clock-svg" viewBox="0 0 32 32" width="28" height="28">
        <circle cx="16" cy="16" r="14.5" fill="#f7f4ec" stroke="#090a0c" stroke-width="1.5"/>
        <g stroke="#17181b" stroke-width="1.2">
          <line x1="16" y1="2.8" x2="16" y2="5.4"/>
          <line x1="29.2" y1="16" x2="26.6" y2="16"/>
          <line x1="16" y1="29.2" x2="16" y2="26.6"/>
          <line x1="2.8" y1="16" x2="5.4" y2="16"/>
        </g>
        <g data-hand="hour">
          <rect x="15" y="7.5" width="2" height="10" rx="0.5" fill="#17181b"/>
        </g>
        <g data-hand="min">
          <rect x="15.2" y="4.2" width="1.6" height="13.2" rx="0.5" fill="#17181b"/>
        </g>
        <g data-hand="sec">
          <line x1="16" y1="20" x2="16" y2="6.2" stroke="#d63626" stroke-width="1.2"/>
          <circle cx="16" cy="6.2" r="2.1" fill="#d63626"/>
        </g>
        <circle cx="16" cy="16" r="1.4" fill="#17181b"/>
      </svg>
      <div class="world-e-gate-readout">
        <span class="world-e-gate-code">GATE E4 · ON TIME</span>
        <span class="world-e-gate-time tabular">00:00:00</span>
      </div>
    `;

    topbar.insertBefore(widget, topActions);
    chromeNodes.push(widget);

    svgHourHand = widget.querySelector('[data-hand="hour"]');
    svgMinHand = widget.querySelector('[data-hand="min"]');
    svgSecHand = widget.querySelector('[data-hand="sec"]');
    gateTimeEl = widget.querySelector('.world-e-gate-time');
    updateGateClockHands();
  }

  function buildStageDom(worldStage) {
    worldStage.innerHTML = '';

    const canvas = document.createElement('canvas');
    canvas.className = 'world-e-canvas';
    canvas.setAttribute('aria-hidden', 'true');
    worldStage.appendChild(canvas);
    canvasEl = canvas;
    ctx2d = canvas.getContext('2d');

    const ticker = document.createElement('div');
    ticker.className = 'world-e-stage-ticker';
    ticker.setAttribute('aria-hidden', 'true');

    const items = [
      'SOLARI UDINE TERMINAL · TRACK 04',
      '15M RATCHET DETENT ACTIVE',
      'DEPARTURES ON SCHEDULE',
      'DISPATCH TELEGRAPH LINK READY'
    ];
    const lineHtml = items
      .map((txt) => `<span class="world-e-ticker-badge">E4</span><span class="world-e-split-target">${txt}</span>`)
      .join('');

    ticker.innerHTML = `<div class="world-e-ticker-track">${lineHtml}${lineHtml}</div>`;
    worldStage.appendChild(ticker);
    return ticker;
  }

  function applyTickerEnhancements(tickerEl, token) {
    if (token !== mountToken || !tickerEl) return;
    const reduced = activeCtx?.isReducedMotion ? activeCtx.isReducedMotion() : false;
    if (reduced) return;

    const splitTargets = [...tickerEl.querySelectorAll('.world-e-split-target')];
    if (typeof window.Splitting === 'function' && splitTargets.length) {
      try {
        window.Splitting({ target: splitTargets, by: 'chars' });
      } catch {}
    }

    if (window.gsap && typeof window.gsap.timeline === 'function') {
      try {
        const chars = tickerEl.querySelectorAll('.char');
        const badges = tickerEl.querySelectorAll('.world-e-ticker-badge');
        const tl = window.gsap.timeline({ repeat: -1, repeatDelay: 3.5 });
        if (chars.length) {
          tl.fromTo(
            chars,
            { rotateX: -75, opacity: 0.45 },
            {
              rotateX: 0,
              opacity: 1,
              duration: 0.24,
              stagger: { each: 0.015, from: 'start' },
              ease: 'power2.out'
            }
          );
        } else if (badges.length) {
          tl.to(badges, { scaleY: 0.2, duration: 0.12, stagger: 0.1, yoyo: true, repeat: 1 });
        }
        gsapTimelines.push(tl);
        return;
      } catch {}
    }

    // Native WAAPI fallback when GSAP is unavailable or offline
    const badges = tickerEl.querySelectorAll('.world-e-ticker-badge');
    badges.forEach((badge, idx) => {
      if (typeof badge.animate === 'function') {
        const anim = badge.animate(
          [
            { transform: 'scaleY(1)' },
            { transform: 'scaleY(0.25)' },
            { transform: 'scaleY(1)' }
          ],
          {
            duration: 320,
            delay: idx * 750,
            iterations: Infinity,
            endDelay: 4200
          }
        );
        waapiAnims.push(anim);
      }
    });
  }

  const worldEPlugin = {
    key: 'e',
    label: 'E · Solari Terminal',
    shortLabel: 'E · Solari',
    dna: 'Split-Flap Departure Board · Swiss Chronometer · Bricolage & Archivo Black · Ratchet Detent',
    lightBg: '#efeae0',
    darkBg: '#111214',
    dragSpring: {
      stiffness: 920,
      damping: 48,
      liftScale: 1.02,
      maxTilt: 0,
      tiltFactor: 0,
      settleMs: 160
    },

    async mount(ctx) {
      const token = ++mountToken;
      clearRuntime();
      activeCtx = ctx || null;
      currentDark = ctx?.isDark ? Boolean(ctx.isDark()) : document.body.classList.contains('dark');

      const worldStage = ctx?.worldStage || document.getElementById('worldStage');
      if (!worldStage) return;

      const tickerEl = buildStageDom(worldStage);
      mountTopbarChronometer();
      resizeCanvas();
      drawStageFrame(performance.now());
      startAnimationLoop(token);

      // Keep clock readout ticking even in reduced-motion mode
      clockIntervalId = setInterval(() => {
        if (token !== mountToken) return;
        updateGateClockHands();
      }, 1000);

      visibilityHandler = () => {
        if (token !== mountToken) return;
        if (!document.hidden && rafId === null) {
          startAnimationLoop(token);
        }
      };
      document.addEventListener('visibilitychange', visibilityHandler);

      const loader = window.WorldAssetLoader;
      if (loader) {
        if (typeof loader.loadStylesheet === 'function') {
          await loader.loadStylesheet(SPLITTING_CSS_URL);
          if (token !== mountToken) return;
        }
        if (typeof loader.loadScript === 'function') {
          await loader.loadScript(GSAP_URL);
          if (token !== mountToken) return;
          await loader.loadScript(SPLITTING_JS_URL);
          if (token !== mountToken) return;
        }
      }

      applyTickerEnhancements(tickerEl, token);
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

    onThemeChange(dark) {
      currentDark = Boolean(dark);
      drawStageFrame(performance.now());
    },

    onResize() {
      resizeCanvas();
      drawStageFrame(performance.now());
    }
  };

  if (typeof window.registerWorldPlugin === 'function') {
    window.registerWorldPlugin('e', worldEPlugin);
  } else {
    window.WORLD_PLUGINS = window.WORLD_PLUGINS || {};
    window.WORLD_PLUGINS.e = worldEPlugin;
  }
})();
