/* ==========================================================================
   WORLD H — Vector CRT (Tektronix P31 · Lissajous Scope · Zdog · tsParticles)
   ========================================================================== */

(function () {
  const ZDOG_URL = 'https://cdn.jsdelivr.net/npm/zdog@1.1.3/dist/zdog.dist.min.js';
  const TSPARTICLES_URL = 'https://cdn.jsdelivr.net/npm/@tsparticles/slim@4.4.0/tsparticles.slim.bundle.min.js';

  let mountToken = 0;
  let particlesToken = 0;
  let activeCtx = null;
  let currentDark = false;

  let stageRoot = null;
  let scopeCanvas = null;
  let scope2d = null;
  let zdogCanvas = null;

  let scopeRafId = null;
  let zdogRafId = null;
  let particlesContainer = null;
  let visibilityHandler = null;

  let zdogIllo = null;
  let zdogOuterRing = null;
  let zdogInnerRing = null;
  let zdogCoreAnchor = null;
  let zdogCoreShapes = [];
  let zdogAxisShapes = [];

  let viewW = 0;
  let viewH = 0;

  function getPalette(dark) {
    if (dark) {
      return {
        gridMajor: 'rgba(51, 255, 102, 0.14)',
        gridMinor: 'rgba(51, 255, 102, 0.24)',
        primary: '#33ff66',
        primaryGlow: 'rgba(51, 255, 102, 0.34)',
        secondary: '#00e5ff',
        secondaryGlow: 'rgba(0, 229, 255, 0.26)',
        amber: '#ffb000',
        magenta: '#ff3898',
        label: 'rgba(51, 255, 102, 0.44)',
        particleColor: '#33ff66',
        linkColor: '#00e5ff',
        particleOpacity: 0.36,
        linkOpacity: 0.16
      };
    }
    return {
      gridMajor: 'rgba(16, 124, 107, 0.13)',
      gridMinor: 'rgba(16, 124, 107, 0.24)',
      primary: '#107c6b',
      primaryGlow: 'rgba(16, 124, 107, 0.18)',
      secondary: '#1d4ed8',
      secondaryGlow: 'rgba(29, 78, 216, 0.16)',
      amber: '#d41c67',
      magenta: '#d41c67',
      label: 'rgba(20, 38, 33, 0.4)',
      particleColor: '#107c6b',
      linkColor: '#1d4ed8',
      particleOpacity: 0.3,
      linkOpacity: 0.14
    };
  }

  function safePointer(ctx) {
    try {
      const p = ctx?.getPointer?.();
      if (p && Number.isFinite(p.smoothX) && Number.isFinite(p.smoothY)) {
        return p;
      }
    } catch {
      // Ignore pointer read failures
    }
    return { x: 0.5, y: 0.35, smoothX: 0.5, smoothY: 0.35 };
  }

  function resizeScopeCanvas() {
    if (!scopeCanvas || !scope2d) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    viewW = window.innerWidth || 1280;
    viewH = window.innerHeight || 720;
    scopeCanvas.width = Math.max(1, Math.floor(viewW * dpr));
    scopeCanvas.height = Math.max(1, Math.floor(viewH * dpr));
    scope2d.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function resizeZdogCanvas() {
    if (!zdogCanvas) return;
    const w = window.innerWidth || 1280;
    const h = window.innerHeight || 720;
    if (zdogIllo && typeof zdogIllo.setSize === 'function') {
      zdogIllo.setSize(w, h);
    } else {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      zdogCanvas.width = Math.max(1, Math.floor(w * dpr));
      zdogCanvas.height = Math.max(1, Math.floor(h * dpr));
    }
  }

  function drawGraticule(c, w, h, pal) {
    const cols = 10;
    const rows = 8;
    const dx = w / cols;
    const dy = h / rows;

    c.save();
    c.strokeStyle = pal.gridMajor;
    c.lineWidth = 1;
    c.beginPath();
    for (let i = 1; i < cols; i++) {
      const x = Math.round(i * dx) + 0.5;
      c.moveTo(x, 0);
      c.lineTo(x, h);
    }
    for (let j = 1; j < rows; j++) {
      const y = Math.round(j * dy) + 0.5;
      c.moveTo(0, y);
      c.lineTo(w, y);
    }
    c.stroke();

    // Center crosshair axes with 0.2-div Tektronix calibration ticks
    const midX = Math.round(w * 0.5) + 0.5;
    const midY = Math.round(h * 0.5) + 0.5;
    c.strokeStyle = pal.gridMinor;
    c.beginPath();
    c.moveTo(midX, 0);
    c.lineTo(midX, h);
    c.moveTo(0, midY);
    c.lineTo(w, midY);

    const subCols = cols * 5;
    const subRows = rows * 5;
    for (let i = 1; i < subCols; i++) {
      const x = (i / subCols) * w;
      c.moveTo(x, midY - 4);
      c.lineTo(x, midY + 4);
    }
    for (let j = 1; j < subRows; j++) {
      const y = (j / subRows) * h;
      c.moveTo(midX - 4, y);
      c.lineTo(midX + 4, y);
    }
    c.stroke();

    c.font = '600 10px "IBM Plex Mono", monospace';
    c.fillStyle = pal.label;
    c.fillText('CH1 1V/DIV   X-Y LISSAJOUS', 18, h - 18);
    c.fillText('P31 VECTOR // TRIG AUTO', Math.max(18, w - 168), 22);
    c.restore();
  }

  function drawProceduralWireframeGyroFallback(c, w, h, t, ptr, pal) {
    const cx = w * 0.82;
    const cy = h * 0.26;
    const radius = Math.min(w, h) * 0.13;
    const rx = t * 0.45 + (ptr.smoothY - 0.5) * 1.1;
    const ry = t * 0.68 + (ptr.smoothX - 0.5) * 1.3;

    const verts = [
      [0, -1, 0],
      [1, 0, 0],
      [0, 0, 1],
      [-1, 0, 0],
      [0, 0, -1],
      [0, 1, 0]
    ];
    const edges = [
      [0, 1], [0, 2], [0, 3], [0, 4],
      [5, 1], [5, 2], [5, 3], [5, 4],
      [1, 2], [2, 3], [3, 4], [4, 1]
    ];

    const project = ([x, y, z]) => {
      const cosY = Math.cos(ry);
      const sinY = Math.sin(ry);
      const x1 = x * cosY - z * sinY;
      const z1 = x * sinY + z * cosY;

      const cosX = Math.cos(rx);
      const sinX = Math.sin(rx);
      const y2 = y * cosX - z1 * sinX;
      const z2 = y * sinX + z1 * cosX;

      const scale = 2.6 / (2.6 - z2 * 0.55);
      return [cx + x1 * radius * scale, cy + y2 * radius * scale];
    };

    const pts = verts.map(project);
    c.save();
    c.globalAlpha = currentDark ? 0.55 : 0.4;
    c.strokeStyle = pal.secondary;
    c.lineWidth = 1.4;
    c.beginPath();
    for (const [a, b] of edges) {
      c.moveTo(pts[a][0], pts[a][1]);
      c.lineTo(pts[b][0], pts[b][1]);
    }
    c.stroke();

    c.strokeStyle = pal.primary;
    c.lineWidth = 1.1;
    c.beginPath();
    c.ellipse(cx, cy, radius * 1.28, radius * 0.44, t * 0.3, 0, Math.PI * 2);
    c.stroke();
    c.restore();
  }

  function drawScopeFrame(ts) {
    if (!scope2d || !viewW || !viewH) return;
    const t = ts * 0.001;
    const pal = getPalette(currentDark);
    const ptr = safePointer(activeCtx);

    scope2d.clearRect(0, 0, viewW, viewH);
    drawGraticule(scope2d, viewW, viewH, pal);

    // 1. Live Lissajous Parametric Phosphor Beam
    const lissCx = viewW * 0.28 + (ptr.smoothX - 0.5) * 28;
    const lissCy = viewH * 0.52 + (ptr.smoothY - 0.5) * 22;
    const ampX = Math.min(viewW, viewH) * 0.22;
    const ampY = Math.min(viewW, viewH) * 0.2;
    const phaseX = t * 0.55 + (ptr.smoothX - 0.5) * 2.8;
    const phaseY = t * 0.32 + (ptr.smoothY - 0.5) * 2.2;
    const steps = 260;

    scope2d.save();
    scope2d.lineJoin = 'round';
    scope2d.lineCap = 'round';

    const traceLissajous = () => {
      scope2d.beginPath();
      for (let i = 0; i <= steps; i++) {
        const u = (i / steps) * Math.PI * 2;
        const x = lissCx + Math.sin(3 * u + phaseX) * ampX;
        const y = lissCy + Math.sin(2 * u + phaseY) * ampY;
        if (i === 0) scope2d.moveTo(x, y);
        else scope2d.lineTo(x, y);
      }
    };

    traceLissajous();
    scope2d.strokeStyle = pal.primaryGlow;
    scope2d.lineWidth = 6;
    scope2d.globalAlpha = currentDark ? 0.55 : 0.45;
    scope2d.stroke();

    traceLissajous();
    scope2d.strokeStyle = pal.primary;
    scope2d.lineWidth = 1.6;
    scope2d.globalAlpha = currentDark ? 0.46 : 0.34;
    scope2d.stroke();

    // Moving Phosphor Electron-Beam Head Dot
    const headU = (t * 1.45) % (Math.PI * 2);
    const hx = lissCx + Math.sin(3 * headU + phaseX) * ampX;
    const hy = lissCy + Math.sin(2 * headU + phaseY) * ampY;
    scope2d.fillStyle = pal.amber;
    scope2d.globalAlpha = currentDark ? 0.85 : 0.7;
    scope2d.beginPath();
    scope2d.arc(hx, hy, 3.2, 0, Math.PI * 2);
    scope2d.fill();

    // 2. Dual-Channel Timebase Sine Sweep along Lower Graticule Band
    const waveY = viewH * 0.78;
    const waveAmp = 24 + (ptr.smoothY - 0.5) * 20;
    const waveFreq = 0.011 + (ptr.smoothX - 0.5) * 0.004;

    scope2d.beginPath();
    for (let x = 0; x <= viewW; x += 14) {
      const y = waveY + Math.sin(x * waveFreq - t * 2.2) * waveAmp * Math.cos(x * 0.002 + t * 0.4);
      if (x === 0) scope2d.moveTo(x, y);
      else scope2d.lineTo(x, y);
    }
    scope2d.strokeStyle = pal.secondary;
    scope2d.lineWidth = 1.4;
    scope2d.globalAlpha = currentDark ? 0.34 : 0.25;
    scope2d.stroke();
    scope2d.restore();

    // 3. Offline Fallback Wireframe Polyhedron if Zdog is not active
    if (!zdogIllo) {
      drawProceduralWireframeGyroFallback(scope2d, viewW, viewH, t, ptr, pal);
    }
  }

  function startScopeLoop() {
    if (scopeRafId) {
      cancelAnimationFrame(scopeRafId);
      scopeRafId = null;
    }
    const reduced = Boolean(activeCtx?.isReducedMotion?.());
    if (reduced) {
      drawScopeFrame(0);
      return;
    }
    const tick = (ts) => {
      if (!scope2d || !stageRoot) {
        scopeRafId = null;
        return;
      }
      drawScopeFrame(ts);
      if (!document.hidden && !activeCtx?.isReducedMotion?.()) {
        scopeRafId = requestAnimationFrame(tick);
      } else {
        scopeRafId = null;
      }
    };
    scopeRafId = requestAnimationFrame(tick);
  }

  function buildZdogScene() {
    if (!window.Zdog || !zdogCanvas) return;
    const Zdog = window.Zdog;
    const pal = getPalette(currentDark);
    const w = window.innerWidth || 1280;
    const h = window.innerHeight || 720;
    const baseRadius = Math.max(54, Math.min(w, h) * 0.125);

    zdogIllo = new Zdog.Illustration({
      element: zdogCanvas,
      resize: false,
      dragRotate: false,
      zoom: 1,
      translate: { x: w * 0.32, y: -h * 0.22 }
    });
    zdogIllo.setSize(w, h);

    zdogOuterRing = new Zdog.Ellipse({
      addTo: zdogIllo,
      diameter: baseRadius * 2.25,
      quarters: 4,
      stroke: 2,
      color: pal.primary,
      rotate: { x: 0.45, y: 0.25 }
    });

    zdogInnerRing = new Zdog.Ellipse({
      addTo: zdogOuterRing,
      diameter: baseRadius * 1.65,
      quarters: 4,
      stroke: 1.75,
      color: pal.secondary,
      rotate: { x: Math.PI / 2, y: 0.35 }
    });

    zdogCoreAnchor = new Zdog.Anchor({
      addTo: zdogIllo
    });

    const r = baseRadius * 0.72;
    const v = [
      { x: 0, y: -r, z: 0 },
      { x: r, y: 0, z: 0 },
      { x: 0, y: 0, z: r },
      { x: -r, y: 0, z: 0 },
      { x: 0, y: 0, z: -r },
      { x: 0, y: r, z: 0 }
    ];
    const edges = [
      [0, 1], [0, 2], [0, 3], [0, 4],
      [5, 1], [5, 2], [5, 3], [5, 4],
      [1, 2], [2, 3], [3, 4], [4, 1]
    ];

    zdogCoreShapes = edges.map(([a, b]) =>
      new Zdog.Shape({
        addTo: zdogCoreAnchor,
        path: [v[a], v[b]],
        closed: false,
        stroke: 1.8,
        color: pal.amber
      })
    );

    const ax = baseRadius * 1.32;
    zdogAxisShapes = [
      new Zdog.Shape({
        addTo: zdogCoreAnchor,
        path: [{ x: -ax, y: 0, z: 0 }, { x: ax, y: 0, z: 0 }],
        closed: false,
        stroke: 1,
        color: pal.secondary
      }),
      new Zdog.Shape({
        addTo: zdogCoreAnchor,
        path: [{ x: 0, y: -ax, z: 0 }, { x: 0, y: ax, z: 0 }],
        closed: false,
        stroke: 1,
        color: pal.secondary
      })
    ];

    zdogIllo.updateRenderGraph();
  }

  function updateZdogTheme(dark) {
    if (!zdogIllo) return;
    const pal = getPalette(dark);
    if (zdogOuterRing) zdogOuterRing.color = pal.primary;
    if (zdogInnerRing) zdogInnerRing.color = pal.secondary;
    zdogCoreShapes.forEach((s) => { s.color = pal.amber; });
    zdogAxisShapes.forEach((s) => { s.color = pal.secondary; });
    zdogIllo.updateRenderGraph();
  }

  function startZdogLoop() {
    if (zdogRafId) {
      cancelAnimationFrame(zdogRafId);
      zdogRafId = null;
    }
    if (!zdogIllo) return;

    const reduced = Boolean(activeCtx?.isReducedMotion?.());
    if (reduced) {
      zdogIllo.updateRenderGraph();
      return;
    }

    const tick = (ts) => {
      if (!zdogIllo || !stageRoot) {
        zdogRafId = null;
        return;
      }
      const t = ts * 0.001;
      const ptr = safePointer(activeCtx);
      const tiltX = (ptr.smoothY - 0.5) * 0.9;
      const tiltY = (ptr.smoothX - 0.5) * 1.1;

      if (zdogOuterRing) {
        zdogOuterRing.rotate.x = 0.45 + t * 0.35 + tiltX;
        zdogOuterRing.rotate.y = 0.25 + t * 0.48 + tiltY;
      }
      if (zdogInnerRing) {
        zdogInnerRing.rotate.z = t * 0.55;
      }
      if (zdogCoreAnchor) {
        zdogCoreAnchor.rotate.y = -t * 0.72 + tiltY * 1.2;
        zdogCoreAnchor.rotate.x = Math.sin(t * 0.5) * 0.35 + tiltX;
      }

      zdogIllo.updateRenderGraph();

      if (!document.hidden && !activeCtx?.isReducedMotion?.()) {
        zdogRafId = requestAnimationFrame(tick);
      } else {
        zdogRafId = null;
      }
    };
    zdogRafId = requestAnimationFrame(tick);
  }

  function buildParticlesOptions(dark, reducedMotion) {
    const pal = getPalette(dark);
    return {
      fullScreen: { enable: false },
      fpsLimit: 60,
      detectRetina: true,
      pauseOnBlur: true,
      particles: {
        number: {
          value: 34,
          density: { enable: true, area: 900 }
        },
        color: { value: pal.particleColor },
        shape: { type: 'square' },
        opacity: { value: pal.particleOpacity },
        size: { value: { min: 1.2, max: 2.6 } },
        links: {
          enable: true,
          distance: 135,
          color: pal.linkColor,
          opacity: pal.linkOpacity,
          width: 1
        },
        move: {
          enable: !reducedMotion,
          speed: 0.45,
          direction: 'none',
          random: false,
          straight: false,
          outModes: { default: 'bounce' }
        }
      },
      interactivity: {
        detectsOn: 'window',
        events: {
          onHover: { enable: false },
          onClick: { enable: false },
          resize: { enable: true }
        }
      }
    };
  }

  async function initParticles(token) {
    const pToken = ++particlesToken;
    if (!window.tsParticles || typeof window.tsParticles.load !== 'function') return;
    if (!document.getElementById('worldH-particles')) return;

    if (particlesContainer) {
      try { particlesContainer.destroy(); } catch { /* ignore */ }
      particlesContainer = null;
    }

    const opts = buildParticlesOptions(currentDark, Boolean(activeCtx?.isReducedMotion?.()));
    try {
      let container = null;
      try {
        container = await window.tsParticles.load({ id: 'worldH-particles', options: opts });
      } catch {
        container = await window.tsParticles.load('worldH-particles', opts);
      }
      if (token !== mountToken || pToken !== particlesToken) {
        try { container?.destroy?.(); } catch { /* ignore */ }
        return;
      }
      if (particlesContainer) {
        try { particlesContainer.destroy(); } catch { /* ignore */ }
      }
      particlesContainer = container || null;
    } catch {
      if (pToken === particlesToken) {
        particlesContainer = null;
      }
    }
  }

  function teardownStage(ctx) {
    ++particlesToken;
    if (scopeRafId) {
      cancelAnimationFrame(scopeRafId);
      scopeRafId = null;
    }
    if (zdogRafId) {
      cancelAnimationFrame(zdogRafId);
      zdogRafId = null;
    }
    if (visibilityHandler) {
      document.removeEventListener('visibilitychange', visibilityHandler);
      visibilityHandler = null;
    }
    if (particlesContainer) {
      try { particlesContainer.destroy(); } catch { /* ignore */ }
      particlesContainer = null;
    }
    zdogIllo = null;
    zdogOuterRing = null;
    zdogInnerRing = null;
    zdogCoreAnchor = null;
    zdogCoreShapes = [];
    zdogAxisShapes = [];
    scopeCanvas = null;
    scope2d = null;
    zdogCanvas = null;
    stageRoot = null;

    if (ctx?.worldStage) {
      ctx.worldStage.innerHTML = '';
    }
  }

  window.registerWorldPlugin?.('h', {
    key: 'h',
    label: 'H · Vector CRT',
    shortLabel: 'H · CRT',
    dna: 'Tektronix P31 CRT · Lissajous + Zdog 3D Wireframe · Silkscreen · Beam Lock',
    lightBg: '#f5f0dc',
    darkBg: '#040b06',
    dragSpring: {
      stiffness: 1200,
      damping: 72,
      liftScale: 1.01,
      maxTilt: 0,
      tiltFactor: 0,
      settleMs: 105
    },

    async mount(ctx) {
      const token = ++mountToken;
      teardownStage(ctx);
      activeCtx = ctx;
      currentDark = Boolean(ctx?.isDark?.());

      if (!ctx?.worldStage) return;

      stageRoot = document.createElement('div');
      stageRoot.className = 'worldH-stage-root';

      const particlesDiv = document.createElement('div');
      particlesDiv.id = 'worldH-particles';
      particlesDiv.className = 'worldH-particles-layer';

      scopeCanvas = document.createElement('canvas');
      scopeCanvas.className = 'worldH-scope-canvas';
      scope2d = scopeCanvas.getContext('2d');

      zdogCanvas = document.createElement('canvas');
      zdogCanvas.className = 'worldH-zdog-canvas';

      const crtOverlay = document.createElement('div');
      crtOverlay.className = 'worldH-crt-overlay';

      stageRoot.appendChild(particlesDiv);
      stageRoot.appendChild(scopeCanvas);
      stageRoot.appendChild(zdogCanvas);
      stageRoot.appendChild(crtOverlay);
      ctx.worldStage.appendChild(stageRoot);

      resizeScopeCanvas();
      startScopeLoop();

      visibilityHandler = () => {
        if (!document.hidden && token === mountToken) {
          startScopeLoop();
          if (zdogIllo) startZdogLoop();
        }
      };
      document.addEventListener('visibilitychange', visibilityHandler);

      const loader = window.WorldAssetLoader;
      if (!loader || typeof loader.loadScript !== 'function') return;

      const [zdogOk, particlesOk] = await Promise.all([
        loader.loadScript(ZDOG_URL),
        loader.loadScript(TSPARTICLES_URL)
      ]);
      if (token !== mountToken) return;

      if (zdogOk && window.Zdog) {
        buildZdogScene();
        startZdogLoop();
      }

      if (particlesOk && window.tsParticles) {
        await initParticles(token);
      }
    },

    unmount(ctx) {
      ++mountToken;
      teardownStage(ctx);
      activeCtx = null;
    },

    onThemeChange(dark, ctx) {
      currentDark = Boolean(dark);
      if (ctx) activeCtx = ctx;
      drawScopeFrame(performance.now());
      updateZdogTheme(currentDark);
      if (window.tsParticles && document.getElementById('worldH-particles')) {
        initParticles(mountToken);
      }
    },

    onResize(width, height, ctx) {
      if (ctx) activeCtx = ctx;
      resizeScopeCanvas();
      drawScopeFrame(performance.now());
      if (zdogIllo && zdogCanvas) {
        const w = width || window.innerWidth || 1280;
        const h = height || window.innerHeight || 720;
        zdogIllo.translate = { x: w * 0.32, y: -h * 0.22 };
        resizeZdogCanvas();
        zdogIllo.updateRenderGraph();
      }
    }
  });
})();
