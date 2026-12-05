/* ==========================================================================
   WORLD G — Kintsugi Ink (Washi & Celadon Porcelain · Raku Gold Lacquer)
   Libraries: Rough.js 4.6.6 + Anime.js 4.5.0 via WorldAssetLoader
   Fallback : Procedural Sumi-e Ink-Wash Canvas + SVG feTurbulence & Kintsugi Veins
   ========================================================================== */

(function () {
  const ROUGH_URL = 'https://cdn.jsdelivr.net/npm/roughjs@4.6.6/bundled/rough.js';
  const ANIME_URL = 'https://cdn.jsdelivr.net/npm/animejs@4.5.0/dist/bundles/anime.umd.min.js';
  const SVG_NS = 'http://www.w3.org/2000/svg';

  let mountToken = 0;
  let rafId = null;
  let activeAnims = [];
  let stageAbort = null;
  let stageRef = null;
  let canvasRef = null;
  let ctx2d = null;
  let svgRef = null;
  let roughLayerRef = null;
  let isDarkState = false;
  let viewportW = 1280;
  let viewportH = 720;
  let lastPtrX = 0.5;
  let lastPtrY = 0.4;
  let rippleCooldown = 0;
  let activeRipples = [];

  const INK_BLOOMS = [
    { x: 0.12, y: 0.18, r: 0.22, phase: 0.2, speed: 0.28, lobes: 5 },
    { x: 0.86, y: 0.16, r: 0.19, phase: 1.7, speed: 0.22, lobes: 6 },
    { x: 0.78, y: 0.82, r: 0.25, phase: 3.1, speed: 0.24, lobes: 5 },
    { x: 0.18, y: 0.78, r: 0.17, phase: 4.4, speed: 0.31, lobes: 4 },
    { x: 0.48, y: 0.52, r: 0.15, phase: 2.5, speed: 0.19, lobes: 5 }
  ];

  const GOLD_FLECKS = Array.from({ length: 30 }, (_, i) => ({
    x: (Math.sin(i * 23.17) * 0.5 + 0.5),
    y: (Math.cos(i * 41.89) * 0.5 + 0.5),
    vx: 0.004 + (i % 5) * 0.0018,
    vy: 0.006 + (i % 4) * 0.0022,
    size: 3.2 + (i % 5) * 1.4,
    rot: i * 0.85,
    spin: (i % 2 === 0 ? 1 : -1) * (0.45 + (i % 4) * 0.22),
    tumble: 0.9 + (i % 6) * 0.25,
    phase: i * 1.13,
    skew: 0.35 + (i % 3) * 0.2
  }));

  const KINTSUGI_PATHS = [
    {
      id: 'vein-tl-main',
      d: 'M -10 135 Q 92 122 152 178 T 290 228 Q 368 258 430 222 T 535 256',
      width: 2.4,
      delay: 0
    },
    {
      id: 'vein-tl-branch',
      d: 'M 152 178 Q 186 238 164 302 T 198 415',
      width: 1.5,
      delay: 450
    },
    {
      id: 'vein-br-main',
      d: 'M 1460 725 Q 1320 698 1240 622 T 1068 575 Q 982 544 926 594 T 812 560',
      width: 2.5,
      delay: 250
    },
    {
      id: 'vein-br-branch',
      d: 'M 1240 622 Q 1272 542 1335 486 T 1412 375',
      width: 1.5,
      delay: 700
    },
    {
      id: 'vein-tr-seam',
      d: 'M 1110 -12 Q 1138 68 1212 104 T 1358 188',
      width: 1.7,
      delay: 550
    }
  ];

  const BLOSSOM_PETALS = [
    { cx: 195, cy: 148, rx: 9, ry: 4.5, rot: -24 },
    { cx: 245, cy: 192, rx: 7, ry: 3.6, rot: 38 },
    { cx: 1210, cy: 175, rx: 8.5, ry: 4.2, rot: -42 },
    { cx: 1150, cy: 615, rx: 10, ry: 4.8, rot: 19 },
    { cx: 1290, cy: 565, rx: 7.5, ry: 3.8, rot: -65 },
    { cx: 155, cy: 690, rx: 8, ry: 4, rot: 28 }
  ];

  function stopAnimations() {
    for (const anim of activeAnims) {
      try {
        if (anim && typeof anim.pause === 'function') anim.pause();
        if (anim && typeof anim.cancel === 'function') anim.cancel();
        if (anim && typeof anim.revert === 'function') anim.revert();
      } catch {
        // Ignore cleanup errors on disposed animation handles
      }
    }
    activeAnims = [];
  }

  function cancelLoop() {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
  }

  function svgEl(tag, attrs = {}) {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) {
      el.setAttribute(k, String(v));
    }
    return el;
  }

  function updateSvgTheme(dark) {
    if (!svgRef) return;
    const stop1 = svgRef.querySelector('#worldG-stop-1');
    const stop2 = svgRef.querySelector('#worldG-stop-2');
    const stop3 = svgRef.querySelector('#worldG-stop-3');
    const stop4 = svgRef.querySelector('#worldG-stop-4');
    if (stop1 && stop2 && stop3 && stop4) {
      stop1.setAttribute('stop-color', dark ? '#a67521' : '#9c7121');
      stop2.setAttribute('stop-color', dark ? '#f0c45a' : '#d6a844');
      stop3.setAttribute('stop-color', dark ? '#ffebb3' : '#fff0ba');
      stop4.setAttribute('stop-color', dark ? '#d49b35' : '#b8882c');
    }

    const grainRect = svgRef.querySelector('.worldG-grain-rect');
    if (grainRect) {
      grainRect.setAttribute('opacity', dark ? '0.055' : '0.042');
    }

    svgRef.querySelectorAll('.worldG-vein-shadow').forEach((p) => {
      p.setAttribute('stroke', dark ? 'rgba(0, 0, 0, 0.55)' : 'rgba(30, 29, 27, 0.16)');
    });

    svgRef.querySelectorAll('.worldG-vein-base').forEach((p) => {
      p.setAttribute('opacity', dark ? '0.46' : '0.38');
    });

    svgRef.querySelectorAll('.worldG-vein-shimmer').forEach((p) => {
      p.setAttribute('opacity', dark ? '0.92' : '0.82');
    });

    svgRef.querySelectorAll('.worldG-blossom').forEach((p, idx) => {
      const isHanko = idx % 3 === 0;
      p.setAttribute(
        'fill',
        isHanko
          ? (dark ? 'rgba(232, 83, 66, 0.34)' : 'rgba(201, 59, 43, 0.24)')
          : (dark ? 'rgba(240, 196, 90, 0.28)' : 'rgba(30, 29, 27, 0.16)')
      );
    });
  }

  function renderRoughOverlay(dark) {
    if (!svgRef || !roughLayerRef) return;
    roughLayerRef.innerHTML = '';
    if (!window.rough || typeof window.rough.svg !== 'function') return;

    try {
      const rc = window.rough.svg(svgRef);
      const inkStroke = dark ? 'rgba(242, 236, 225, 0.11)' : 'rgba(30, 29, 27, 0.1)';
      const goldStroke = dark ? 'rgba(240, 196, 90, 0.38)' : 'rgba(200, 155, 60, 0.34)';
      const redStroke = dark ? 'rgba(232, 83, 66, 0.34)' : 'rgba(201, 59, 43, 0.28)';

      // Hand-drawn Ensō brush circle in upper-right gallery space
      const enso = rc.arc(1240, 158, 220, 210, 0.35, Math.PI * 1.88, false, {
        stroke: inkStroke,
        strokeWidth: 2.2,
        roughness: 2.4,
        bowing: 1.8
      });
      roughLayerRef.appendChild(enso);

      // Secondary subtle ceramic bowl rim arc bottom-left
      const rim = rc.arc(160, 740, 290, 270, -Math.PI * 0.45, Math.PI * 0.18, false, {
        stroke: goldStroke,
        strokeWidth: 1.4,
        roughness: 1.7,
        bowing: 1.5
      });
      roughLayerRef.appendChild(rim);

      // Kintsugi kasugai staple stitches along primary fracture lines
      const staples = [
        [102, 128, 120, 154],
        [218, 192, 232, 220],
        [1140, 588, 1152, 616],
        [980, 558, 996, 584]
      ];
      for (const [x1, y1, x2, y2] of staples) {
        const stitch = rc.line(x1, y1, x2, y2, {
          stroke: goldStroke,
          strokeWidth: 1.35,
          roughness: 1.1
        });
        roughLayerRef.appendChild(stitch);
      }

      // Delicate vermilion hanko ring stamp impression in corner
      const sealRing = rc.circle(1346, 796, 46, {
        stroke: redStroke,
        strokeWidth: 1.4,
        roughness: 1.9
      });
      roughLayerRef.appendChild(sealRing);
    } catch {
      // Fallback cleanly to SVG veins if Rough.js encounters an unexpected issue
    }
  }

  function startAnimeChoreography(ctx) {
    stopAnimations();
    if (!svgRef || ctx.isReducedMotion()) return;
    const animeLib = window.anime;
    if (!animeLib) return;

    const runAnime = typeof animeLib.animate === 'function'
      ? (targets, params) => animeLib.animate(targets, params)
      : typeof animeLib === 'function'
        ? (targets, params) => animeLib({ targets, ...params })
        : null;

    if (!runAnime) return;

    try {
      const shimmerPaths = svgRef.querySelectorAll('.worldG-vein-shimmer');
      shimmerPaths.forEach((path, idx) => {
        const anim = runAnime(path, {
          strokeDashoffset: [1000, -1000],
          opacity: [0.35, 0.95, 0.35],
          duration: 7600 + idx * 1100,
          delay: idx * 380,
          ease: 'inOutSine',
          easing: 'easeInOutSine',
          loop: true
        });
        if (anim) activeAnims.push(anim);
      });

      const blossoms = svgRef.querySelectorAll('.worldG-blossom');
      blossoms.forEach((petal, idx) => {
        const driftX = (idx % 2 === 0 ? 1 : -1) * (14 + idx * 3);
        const driftY = 18 + (idx % 3) * 8;
        const anim = runAnime(petal, {
          translateX: [0, driftX, 0],
          translateY: [0, driftY, 0],
          rotate: [0, (idx % 2 === 0 ? 18 : -18), 0],
          opacity: [0.3, 0.72, 0.3],
          duration: 6400 + idx * 950,
          delay: idx * 420,
          ease: 'inOutQuad',
          easing: 'easeInOutQuad',
          alternate: true,
          direction: 'alternate',
          loop: true
        });
        if (anim) activeAnims.push(anim);
      });
    } catch {
      // Procedural canvas + CSS still animates gracefully
    }
  }

  function buildStageDom(stage, dark) {
    stage.innerHTML = '';

    const canvas = document.createElement('canvas');
    canvas.id = 'worldG-canvas';
    canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block;pointer-events:none;';
    stage.appendChild(canvas);
    canvasRef = canvas;
    ctx2d = canvas.getContext('2d');

    const svg = svgEl('svg', {
      id: 'worldG-svg',
      viewBox: '0 0 1440 900',
      preserveAspectRatio: 'xMidYMid slice',
      style: 'position:absolute;inset:0;width:100%;height:100%;display:block;pointer-events:none;'
    });

    const defs = svgEl('defs');

    // Washi paper / stoneware glaze grain filter
    const grainFilter = svgEl('filter', {
      id: 'worldG-washi-grain',
      x: '0%',
      y: '0%',
      width: '100%',
      height: '100%'
    });
    grainFilter.appendChild(svgEl('feTurbulence', {
      type: 'fractalNoise',
      baseFrequency: '0.72',
      numOctaves: '3',
      seed: '17',
      stitchTiles: 'stitch',
      result: 'noise'
    }));
    grainFilter.appendChild(svgEl('feColorMatrix', {
      type: 'saturate',
      values: '0',
      in: 'noise',
      result: 'monoNoise'
    }));
    defs.appendChild(grainFilter);

    // Molten gold luminescence filter
    const glowFilter = svgEl('filter', {
      id: 'worldG-gold-glow',
      x: '-15%',
      y: '-15%',
      width: '130%',
      height: '130%'
    });
    glowFilter.appendChild(svgEl('feGaussianBlur', {
      stdDeviation: '2.6',
      result: 'blur'
    }));
    const merge = svgEl('feMerge');
    merge.appendChild(svgEl('feMergeNode', { in: 'blur' }));
    merge.appendChild(svgEl('feMergeNode', { in: 'SourceGraphic' }));
    glowFilter.appendChild(merge);
    defs.appendChild(glowFilter);

    // 24k Urushi gold gradient
    const goldGrad = svgEl('linearGradient', {
      id: 'worldG-gold-grad',
      x1: '0%',
      y1: '0%',
      x2: '100%',
      y2: '100%'
    });
    goldGrad.appendChild(svgEl('stop', { id: 'worldG-stop-1', offset: '0%', 'stop-color': '#9c7121' }));
    goldGrad.appendChild(svgEl('stop', { id: 'worldG-stop-2', offset: '36%', 'stop-color': '#d6a844' }));
    goldGrad.appendChild(svgEl('stop', { id: 'worldG-stop-3', offset: '60%', 'stop-color': '#fff0ba' }));
    goldGrad.appendChild(svgEl('stop', { id: 'worldG-stop-4', offset: '100%', 'stop-color': '#b8882c' }));
    defs.appendChild(goldGrad);

    svg.appendChild(defs);

    // Full-bleed Washi Paper Grain
    svg.appendChild(svgEl('rect', {
      class: 'worldG-grain-rect',
      x: '0',
      y: '0',
      width: '1440',
      height: '900',
      filter: 'url(#worldG-washi-grain)',
      opacity: dark ? '0.055' : '0.042'
    }));

    // Rough.js organic ceramic layer
    const roughLayer = svgEl('g', { class: 'worldG-rough-layer' });
    svg.appendChild(roughLayer);
    roughLayerRef = roughLayer;

    // Molten-gold kintsugi crack veins
    const veinsGroup = svgEl('g', { class: 'worldG-veins' });
    for (const vein of KINTSUGI_PATHS) {
      veinsGroup.appendChild(svgEl('path', {
        class: 'worldG-vein-shadow',
        d: vein.d,
        fill: 'none',
        'stroke-width': vein.width + 2.2,
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round'
      }));
      veinsGroup.appendChild(svgEl('path', {
        class: 'worldG-vein-base',
        d: vein.d,
        fill: 'none',
        stroke: 'url(#worldG-gold-grad)',
        'stroke-width': vein.width,
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round'
      }));
      veinsGroup.appendChild(svgEl('path', {
        class: 'worldG-vein-shimmer',
        d: vein.d,
        fill: 'none',
        stroke: 'url(#worldG-gold-grad)',
        filter: 'url(#worldG-gold-glow)',
        'stroke-width': vein.width + 0.5,
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
        pathLength: '1000',
        'stroke-dasharray': '220 780',
        'stroke-dashoffset': '1000'
      }));
    }
    svg.appendChild(veinsGroup);

    // Floating sumi-e ink-blossom petals
    const blossomsGroup = svgEl('g', { class: 'worldG-blossoms' });
    for (const p of BLOSSOM_PETALS) {
      blossomsGroup.appendChild(svgEl('ellipse', {
        class: 'worldG-blossom',
        cx: p.cx,
        cy: p.cy,
        rx: p.rx,
        ry: p.ry,
        transform: `rotate(${p.rot} ${p.cx} ${p.cy})`,
        opacity: '0.45'
      }));
    }
    svg.appendChild(blossomsGroup);

    stage.appendChild(svg);
    svgRef = svg;

    updateSvgTheme(dark);
  }

  function resizeCanvas() {
    if (!canvasRef || !ctx2d) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    viewportW = Math.max(1, window.innerWidth || 1280);
    viewportH = Math.max(1, window.innerHeight || 720);
    canvasRef.width = Math.floor(viewportW * dpr);
    canvasRef.height = Math.floor(viewportH * dpr);
    ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function drawProceduralFrame(t, ctxObj) {
    if (!ctx2d || !canvasRef) return;
    const w = viewportW;
    const h = viewportH;
    const dark = isDarkState;
    const ptr = typeof ctxObj?.getPointer === 'function'
      ? ctxObj.getPointer()
      : { x: 0.5, y: 0.4, smoothX: 0.5, smoothY: 0.4 };

    const sx = Number.isFinite(ptr.smoothX) ? ptr.smoothX : 0.5;
    const sy = Number.isFinite(ptr.smoothY) ? ptr.smoothY : 0.4;

    ctx2d.clearRect(0, 0, w, h);

    // 1. Sumi-e ink-wash diffusion blooms
    const inkRgb = dark ? '240, 196, 90' : '30, 29, 27';
    const celadonRgb = dark ? '114, 176, 144' : '116, 152, 134';
    const hankoRgb = dark ? '232, 83, 66' : '201, 59, 43';

    for (let i = 0; i < INK_BLOOMS.length; i++) {
      const b = INK_BLOOMS[i];
      const bx = b.x * w + (sx - 0.5) * (i % 2 === 0 ? -24 : 20);
      const by = b.y * h + (sy - 0.5) * (i % 2 === 0 ? -18 : 16);
      const baseR = Math.min(w, h) * b.r * (1 + 0.06 * Math.sin(t * b.speed + b.phase));

      const col = i === 1 ? celadonRgb : i === 3 ? hankoRgb : inkRgb;
      const peakAlpha = dark
        ? (i === 1 ? 0.065 : i === 3 ? 0.045 : 0.055)
        : (i === 1 ? 0.095 : i === 3 ? 0.045 : 0.055);

      for (let lobe = 0; lobe < 3; lobe++) {
        const ang = t * 0.08 + b.phase + lobe * ((Math.PI * 2) / 3);
        const lx = bx + Math.cos(ang) * baseR * 0.14;
        const ly = by + Math.sin(ang) * baseR * 0.12;
        const lr = baseR * (0.72 + lobe * 0.14);
        const grad = ctx2d.createRadialGradient(lx, ly, lr * 0.08, lx, ly, lr);
        grad.addColorStop(0, `rgba(${col}, ${peakAlpha})`);
        grad.addColorStop(0.58, `rgba(${col}, ${peakAlpha * 0.42})`);
        grad.addColorStop(1, 'transparent');
        ctx2d.fillStyle = grad;
        ctx2d.beginPath();
        ctx2d.arc(lx, ly, lr, 0, Math.PI * 2);
        ctx2d.fill();
      }
    }

    // 2. Pointer-velocity sumi-e ink ripples
    for (let i = activeRipples.length - 1; i >= 0; i--) {
      const rp = activeRipples[i];
      const age = t - rp.born;
      if (age > rp.life) {
        activeRipples.splice(i, 1);
        continue;
      }
      const p = age / rp.life;
      const radius = 8 + p * rp.maxR;
      const alpha = (1 - p) * (1 - p) * (dark ? 0.24 : 0.16);
      ctx2d.strokeStyle = `rgba(${rp.gold ? (dark ? '240, 196, 90' : '200, 155, 60') : inkRgb}, ${alpha})`;
      ctx2d.lineWidth = 1.4 * (1 - p * 0.6);
      ctx2d.beginPath();
      ctx2d.arc(rp.x, rp.y, radius, 0, Math.PI * 2);
      ctx2d.stroke();
    }

    // 3. Offline/fallback gentle pulse along SVG shimmer paths when Anime.js isn't loaded
    if (!window.anime && svgRef && !ctxObj?.isReducedMotion?.()) {
      const shimmers = svgRef.querySelectorAll('.worldG-vein-shimmer');
      shimmers.forEach((path, idx) => {
        const offset = 1000 - (((t * (95 + idx * 14) + idx * 180) % 2000));
        path.setAttribute('stroke-dashoffset', offset.toFixed(1));
      });
    }

    // 4. Drifting 24k gold-leaf flecks (Kinpaku)
    const goldMain = dark ? '240, 196, 90' : '200, 155, 60';
    const goldShine = dark ? '255, 236, 179' : '255, 241, 184';

    for (const f of GOLD_FLECKS) {
      const fx = (((f.x + t * f.vx + (sx - 0.5) * 0.035) % 1) + 1) % 1 * w;
      const fy = (((f.y + t * f.vy + Math.sin(t * 0.55 + f.phase) * 0.014) % 1) + 1) % 1 * h;
      const tumbleScale = Math.cos(t * f.tumble + f.phase);
      const glint = 0.45 + 0.55 * Math.abs(tumbleScale);

      ctx2d.save();
      ctx2d.translate(fx, fy);
      ctx2d.rotate(f.rot + t * f.spin);
      ctx2d.scale(1, Math.max(0.22, Math.abs(tumbleScale)));

      const s = f.size;
      ctx2d.beginPath();
      ctx2d.moveTo(-s * 0.65, -s * 0.4);
      ctx2d.lineTo(s * 0.55, -s * 0.25 * f.skew);
      ctx2d.lineTo(s * 0.72, s * 0.48);
      ctx2d.lineTo(-s * 0.4, s * 0.58 * f.skew);
      ctx2d.closePath();

      ctx2d.fillStyle = `rgba(${glint > 0.82 ? goldShine : goldMain}, ${(dark ? 0.52 : 0.44) * glint})`;
      ctx2d.fill();
      ctx2d.restore();
    }
  }

  function cleanupRuntime(ctx) {
    mountToken += 1;
    cancelLoop();
    stopAnimations();
    if (stageAbort) {
      stageAbort.abort();
      stageAbort = null;
    }
    activeRipples = [];
    const targetStage = ctx?.worldStage || stageRef;
    if (targetStage) {
      targetStage.innerHTML = '';
    }
    stageRef = null;
    canvasRef = null;
    ctx2d = null;
    svgRef = null;
    roughLayerRef = null;
  }

  const worldGPlugin = {
    key: 'g',
    label: 'G · Kintsugi Ink',
    shortLabel: 'G · Kintsugi',
    dna: 'Washi & Celadon Porcelain · Sumi-e Ink & Molten Gold · Shippori Mincho · Brush Silk',
    lightBg: '#f7f3eb',
    darkBg: '#121110',
    dragSpring: {
      stiffness: 320,
      damping: 28,
      liftScale: 1.03,
      maxTilt: 1.6,
      tiltFactor: 0.002,
      settleMs: 360
    },

    async mount(ctx) {
      if (!ctx || !ctx.worldStage) return;
      cleanupRuntime(ctx);
      const token = ++mountToken;

      stageRef = ctx.worldStage;
      isDarkState = Boolean(ctx.isDark?.());
      stageAbort = new AbortController();

      buildStageDom(ctx.worldStage, isDarkState);
      resizeCanvas();

      const scheduleTick = () => {
        const tick = (ts) => {
          if (token !== mountToken || !stageRef) {
            rafId = null;
            return;
          }
          const t = ts * 0.001;
          drawProceduralFrame(t, ctx);
          const reduced = Boolean(ctx.isReducedMotion?.());
          if (!reduced && !document.hidden) {
            rafId = requestAnimationFrame(tick);
          } else {
            rafId = null;
          }
        };
        cancelLoop();
        rafId = requestAnimationFrame(tick);
      };

      // Track pointer velocity for subtle sumi-e ink ripples
      window.addEventListener('pointermove', (e) => {
        if (token !== mountToken || !viewportW || !viewportH) return;
        const nx = e.clientX / viewportW;
        const ny = e.clientY / viewportH;
        const speed = Math.hypot((nx - lastPtrX) * viewportW, (ny - lastPtrY) * viewportH);
        lastPtrX = nx;
        lastPtrY = ny;

        const nowSec = performance.now() * 0.001;
        if (speed > 18 && nowSec > rippleCooldown && !ctx.isReducedMotion?.()) {
          rippleCooldown = nowSec + 0.14;
          if (activeRipples.length >= 18) activeRipples.shift();
          activeRipples.push({
            x: e.clientX,
            y: e.clientY,
            born: nowSec,
            life: 1.5,
            maxR: Math.min(95, 38 + speed * 0.55),
            gold: activeRipples.length % 3 === 0
          });
        }
      }, { passive: true, signal: stageAbort.signal });

      document.addEventListener('visibilitychange', () => {
        if (token !== mountToken) return;
        if (!document.hidden && !ctx.isReducedMotion?.()) {
          scheduleTick();
        }
      }, { signal: stageAbort.signal });

      scheduleTick();

      // Progressive enhancement with Rough.js 4.6.6 and Anime.js 4.5.0
      if (window.WorldAssetLoader && typeof window.WorldAssetLoader.loadScript === 'function') {
        const [roughOk, animeOk] = await Promise.all([
          window.WorldAssetLoader.loadScript(ROUGH_URL),
          window.WorldAssetLoader.loadScript(ANIME_URL)
        ]);
        if (token !== mountToken || !stageRef) return;

        if (roughOk && window.rough) {
          renderRoughOverlay(isDarkState);
        }
        if (animeOk && window.anime) {
          startAnimeChoreography(ctx);
        }
      }
    },

    unmount(ctx) {
      cleanupRuntime(ctx);
    },

    onThemeChange(dark, ctx) {
      isDarkState = Boolean(dark);
      updateSvgTheme(isDarkState);
      if (window.rough) {
        renderRoughOverlay(isDarkState);
      }
      drawProceduralFrame(performance.now() * 0.001, ctx);
    },

    onResize(width, height, ctx) {
      viewportW = Math.max(1, width || window.innerWidth || 1280);
      viewportH = Math.max(1, height || window.innerHeight || 720);
      resizeCanvas();
      drawProceduralFrame(performance.now() * 0.001, ctx);
    }
  };

  if (typeof window.registerWorldPlugin === 'function') {
    window.registerWorldPlugin('g', worldGPlugin);
  } else {
    window.WORLD_PLUGINS = window.WORLD_PLUGINS || {};
    window.WORLD_PLUGINS.g = worldGPlugin;
  }
})();
