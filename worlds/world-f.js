/* ==========================================================================
   WORLD F — Liquid Chrome (OGL WebGL Iridescent Mercury + Motion + Gooey SVG)
   ========================================================================== */
(function registerWorldF() {
  const OGL_URL = 'https://cdn.jsdelivr.net/npm/ogl@1.0.11/+esm';
  const MOTION_URL = 'https://cdn.jsdelivr.net/npm/motion@12.23.24/dist/motion.js';

  let mountToken = 0;
  let rafId = null;
  let activeCtx = null;
  let currentDark = false;
  let motionControls = [];
  let oglState = null;
  let fallbackState = null;
  let beads = [];
  let visibilityHandler = null;

  const VERTEX_SHADER = `
    attribute vec2 position;
    attribute vec2 uv;
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = vec4(position, 0.0, 1.0);
    }
  `;

  const FRAGMENT_SHADER = `
    precision highp float;
    varying vec2 vUv;
    uniform float uTime;
    uniform vec2 uRes;
    uniform vec2 uPointer;
    uniform float uDark;

    float hash(vec2 p) {
      return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
    }

    float noise(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      vec2 u = f * f * (3.0 - 2.0 * f);
      return mix(
        mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
        mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
        u.y
      );
    }

    float fbm(vec2 p) {
      float v = 0.55 * noise(p);
      p = mat2(0.8, 0.6, -0.6, 0.8) * p * 2.05 + vec2(1.7, 9.2);
      v += 0.30 * noise(p);
      return v;
    }

    float heightField(vec2 uv, vec2 warp, float t, vec2 ptr) {
      float base = fbm(uv * 2.3 + 1.45 * warp + t * 0.09);
      float wave = 0.08 * sin(uv.x * 7.5 + warp.y * 5.0 + t * 1.1)
                 + 0.06 * cos(uv.y * 6.5 - warp.x * 4.5 - t * 0.9);
      float d = length(uv - ptr);
      float ripple = sin(d * 20.0 - t * 3.2) * exp(-d * 3.5) * 0.14;
      return base + wave + ripple;
    }

    vec3 spectrum(float t) {
      vec3 a = vec3(0.5, 0.5, 0.5);
      vec3 b = vec3(0.5, 0.5, 0.5);
      vec3 c = vec3(1.0, 1.0, 1.0);
      vec3 d = vec3(0.18, 0.42, 0.72);
      return a + b * cos(6.28318 * (c * t + d));
    }

    void main() {
      float aspect = uRes.x / max(uRes.y, 1.0);
      vec2 uv = (vUv - 0.5) * vec2(aspect, 1.0) + 0.5;
      vec2 ptr = (uPointer - 0.5) * vec2(aspect, 1.0) + 0.5;
      float t = uTime * 0.85;

      vec2 warp = vec2(
        fbm(uv * 2.2 + vec2(t * 0.14, -t * 0.1)),
        0.5 + 0.5 * sin(uv.x * 3.2 - uv.y * 2.7 + t * 0.45)
      );

      float eps = 0.01;
      float hC = heightField(uv, warp, t, ptr);
      float hX = heightField(uv + vec2(eps, 0.0), warp, t, ptr);
      float hY = heightField(uv + vec2(0.0, eps), warp, t, ptr);

      vec3 normal = normalize(vec3((hC - hX) * 5.2, (hC - hY) * 5.2, 1.0));
      vec3 viewDir = vec3(0.0, 0.0, 1.0);
      float fresnel = pow(1.0 - max(dot(normal, viewDir), 0.0), 2.3);

      vec3 lightDir = normalize(vec3(ptr.x - 0.5, 0.5 - ptr.y, 0.85));
      float spec = pow(max(dot(reflect(-lightDir, normal), viewDir), 0.0), 22.0);
      float chromeBand = smoothstep(0.28, 0.74, 0.5 + 0.5 * sin(normal.x * 5.0 + normal.y * 4.0 + hC * 6.0));

      vec3 iri = spectrum(hC * 1.45 + fresnel * 0.9 + t * 0.08);

      // Light mode: Specular Titanium (#e8ecf2 / #f8faff / #2563eb / #a855f7)
      vec3 lightBase = mix(vec3(0.875, 0.898, 0.945), vec3(0.975, 0.982, 1.0), chromeBand);
      vec3 lightAccent = mix(vec3(0.145, 0.388, 0.922), vec3(0.659, 0.333, 0.969), iri.r);
      vec3 lightCol = mix(lightBase, lightAccent, fresnel * 0.28 + 0.06) + vec3(1.0) * spec * 0.38;

      // Dark mode: Obsidian Mercury (#090a0f / #141720 / #22d3ee / #c084fc / #f472b6)
      vec3 darkBase = mix(vec3(0.035, 0.039, 0.059), vec3(0.125, 0.145, 0.215), chromeBand * 0.85);
      vec3 darkIri = mix(vec3(0.133, 0.827, 0.933), vec3(0.753, 0.518, 0.988), iri.g);
      darkIri = mix(darkIri, vec3(0.957, 0.447, 0.714), smoothstep(0.45, 0.95, iri.b) * 0.55);
      vec3 darkCol = mix(darkBase, darkIri, fresnel * 0.46 + 0.08) + vec3(0.886, 0.910, 0.941) * spec * 0.52;

      vec3 color = mix(lightCol, darkCol, uDark);
      float alpha = mix(0.88, 0.94, uDark);
      gl_FragColor = vec4(color, alpha);
    }
  `;

  function buildStageDom(stage) {
    stage.innerHTML = `
      <canvas class="worldf-stage-canvas" aria-hidden="true"></canvas>
      <svg class="worldf-gooey-defs" aria-hidden="true">
        <defs>
          <filter id="worldF-gooey">
            <feGaussianBlur in="SourceGraphic" stdDeviation="14" result="blur" />
            <feColorMatrix in="blur" mode="matrix" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 22 -9" result="goo" />
            <feComposite in="SourceGraphic" in2="goo" operator="atop" />
          </filter>
        </defs>
      </svg>
      <div class="worldf-gooey-layer" aria-hidden="true"></div>
    `;

    const gooeyLayer = stage.querySelector('.worldf-gooey-layer');
    if (!gooeyLayer) {
      beads = [];
      return;
    }
    const specs = [
      { size: 128, bx: 0.14, by: 0.2, sx: 0.42, sy: 0.31, amp: 52, phase: 0.2 },
      { size: 92, bx: 0.22, by: 0.26, sx: 0.55, sy: 0.44, amp: 44, phase: 1.5 },
      { size: 152, bx: 0.82, by: 0.22, sx: 0.34, sy: 0.29, amp: 58, phase: 2.4 },
      { size: 104, bx: 0.76, by: 0.34, sx: 0.48, sy: 0.38, amp: 48, phase: 3.1 },
      { size: 136, bx: 0.52, by: 0.78, sx: 0.37, sy: 0.26, amp: 54, phase: 4.2 },
      { size: 84, bx: 0.46, by: 0.72, sx: 0.62, sy: 0.51, amp: 42, phase: 5.0 }
    ];

    beads = specs.map((spec) => {
      const el = document.createElement('div');
      el.className = 'worldf-bead';
      el.style.width = `${spec.size}px`;
      el.style.height = `${spec.size}px`;
      el.style.left = `${spec.bx * 100}%`;
      el.style.top = `${spec.by * 100}%`;
      el.style.marginLeft = `${-spec.size * 0.5}px`;
      el.style.marginTop = `${-spec.size * 0.5}px`;
      gooeyLayer.appendChild(el);
      return { el, ...spec };
    });
  }

  function start2DFallback(canvas) {
    const ctx2d = canvas.getContext('2d');
    if (!ctx2d) return null;

    const blobs = Array.from({ length: 7 }, (_, i) => ({
      x: 0.15 + ((i * 0.19) % 0.75),
      y: 0.18 + ((i * 0.27) % 0.68),
      r: 95 + (i % 3) * 48,
      vx: (i % 2 === 0 ? 1 : -1) * (0.28 + i * 0.04),
      vy: (i % 3 === 0 ? 1 : -1) * (0.22 + i * 0.03),
      phase: i * 1.15
    }));

    const resize = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = window.innerWidth;
      const h = window.innerHeight;
      canvas.width = Math.max(1, Math.floor(w * dpr));
      canvas.height = Math.max(1, Math.floor(h * dpr));
      ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const draw = (t, pointer, dark) => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      ctx2d.clearRect(0, 0, w, h);

      // Metallic base wash
      const bgGrad = ctx2d.createLinearGradient(0, 0, w, h);
      if (dark) {
        bgGrad.addColorStop(0, '#090a0f');
        bgGrad.addColorStop(0.5, '#111521');
        bgGrad.addColorStop(1, '#090a0f');
      } else {
        bgGrad.addColorStop(0, '#e8ecf2');
        bgGrad.addColorStop(0.5, '#f8faff');
        bgGrad.addColorStop(1, '#dce3ee');
      }
      ctx2d.fillStyle = bgGrad;
      ctx2d.fillRect(0, 0, w, h);

      // Liquid mercury specular ribbons
      for (let i = 0; i < 3; i++) {
        ctx2d.beginPath();
        const baseY = h * (0.22 + i * 0.28);
        ctx2d.moveTo(0, baseY);
        for (let x = 0; x <= w; x += 28) {
          const wave = Math.sin(x * 0.005 + t * (0.7 + i * 0.2) + i * 1.4) * (28 + i * 10);
          const pull = (pointer.smoothY - 0.5) * 42;
          ctx2d.lineTo(x, baseY + wave + pull);
        }
        const rib = ctx2d.createLinearGradient(0, baseY - 40, w, baseY + 40);
        if (dark) {
          rib.addColorStop(0, 'rgba(34, 211, 238, 0.14)');
          rib.addColorStop(0.5, 'rgba(192, 132, 252, 0.16)');
          rib.addColorStop(1, 'rgba(244, 114, 182, 0.14)');
        } else {
          rib.addColorStop(0, 'rgba(37, 99, 235, 0.12)');
          rib.addColorStop(0.5, 'rgba(168, 85, 247, 0.13)');
          rib.addColorStop(1, 'rgba(255, 255, 255, 0.45)');
        }
        ctx2d.strokeStyle = rib;
        ctx2d.lineWidth = 34 - i * 6;
        ctx2d.lineCap = 'round';
        ctx2d.stroke();
      }

      // Iridescent mercury metaball fields
      const px = pointer.smoothX * w;
      const py = pointer.smoothY * h;
      for (const b of blobs) {
        const cx = (b.x + Math.sin(t * b.vx + b.phase) * 0.09) * w + (px - w * 0.5) * 0.08;
        const cy = (b.y + Math.cos(t * b.vy + b.phase) * 0.08) * h + (py - h * 0.5) * 0.08;
        const grad = ctx2d.createRadialGradient(cx - b.r * 0.25, cy - b.r * 0.25, b.r * 0.08, cx, cy, b.r);
        if (dark) {
          grad.addColorStop(0, 'rgba(226, 232, 240, 0.34)');
          grad.addColorStop(0.35, 'rgba(34, 211, 238, 0.22)');
          grad.addColorStop(0.7, 'rgba(192, 132, 252, 0.14)');
          grad.addColorStop(1, 'rgba(9, 10, 15, 0)');
        } else {
          grad.addColorStop(0, 'rgba(255, 255, 255, 0.85)');
          grad.addColorStop(0.4, 'rgba(37, 99, 235, 0.16)');
          grad.addColorStop(0.72, 'rgba(168, 85, 247, 0.12)');
          grad.addColorStop(1, 'rgba(232, 236, 242, 0)');
        }
        ctx2d.fillStyle = grad;
        ctx2d.beginPath();
        ctx2d.arc(cx, cy, b.r, 0, Math.PI * 2);
        ctx2d.fill();
      }
    };

    resize();
    return { canvas, resize, draw };
  }

  function updateBeads(t, pointer) {
    if (!beads.length) return;
    const dx = (pointer.smoothX - 0.5) * 44;
    const dy = (pointer.smoothY - 0.5) * 34;
    for (let i = 0; i < beads.length; i++) {
      const b = beads[i];
      const ox = Math.sin(t * b.sx + b.phase) * b.amp + dx * (i % 2 === 0 ? 1 : -0.7);
      const oy = Math.cos(t * b.sy + b.phase) * (b.amp * 0.82) + dy * (i % 2 === 0 ? 0.8 : -0.9);
      b.el.style.transform = `translate3d(${ox.toFixed(1)}px, ${oy.toFixed(1)}px, 0)`;
    }
  }

  function renderOneFrame(ts) {
    if (!activeCtx) return;
    const t = ts * 0.001;
    const pointer = activeCtx.getPointer();

    if (oglState) {
      oglState.program.uniforms.uTime.value = t;
      oglState.program.uniforms.uPointer.value[0] = pointer.smoothX;
      oglState.program.uniforms.uPointer.value[1] = 1 - pointer.smoothY;
      oglState.program.uniforms.uDark.value = currentDark ? 1 : 0;
      oglState.renderer.render({ scene: oglState.mesh });
    } else if (fallbackState) {
      fallbackState.draw(t, pointer, currentDark);
    }

    if (!activeCtx.isReducedMotion()) {
      updateBeads(t, pointer);
    }
  }

  function scheduleLoop() {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (!activeCtx) return;

    const tick = (ts) => {
      if (!activeCtx) return;
      renderOneFrame(ts);
      if (!activeCtx.isReducedMotion() && !document.hidden) {
        rafId = requestAnimationFrame(tick);
      } else {
        rafId = null;
      }
    };

    rafId = requestAnimationFrame(tick);
  }

  function startMotionBeadSprings(ctx) {
    if (ctx.isReducedMotion()) return;
    const motionAnimate = window.Motion?.animate;
    if (typeof motionAnimate !== 'function') return;

    for (let i = 0; i < beads.length; i++) {
      const inner = beads[i].el;
      try {
        const ctrl = motionAnimate(
          inner,
          {
            borderRadius: ['50%', '44% 56% 52% 48% / 48% 42% 58% 52%', '50%'],
            opacity: [0.76, 0.96, 0.76]
          },
          {
            duration: 3.4 + (i % 3) * 0.9,
            repeat: Infinity,
            ease: 'easeInOut'
          }
        );
        if (ctrl) motionControls.push(ctrl);
      } catch {
        // Ignore if Motion signature differs; rAF orbit continues seamlessly
      }
    }
  }

  async function initOnlineEngines(token, ctx) {
    const loader = window.WorldAssetLoader;
    if (!loader) return;

    const [oglMod] = await Promise.all([
      typeof loader.loadModule === 'function' ? loader.loadModule(OGL_URL) : Promise.resolve(null),
      typeof loader.loadScript === 'function' ? loader.loadScript(MOTION_URL) : Promise.resolve(false)
    ]);

    if (token !== mountToken || !activeCtx) return;

    if (oglMod?.Renderer && oglMod?.Program && oglMod?.Mesh && oglMod?.Triangle) {
      try {
        const { Renderer, Program, Mesh, Triangle } = oglMod;
        const renderer = new Renderer({
          dpr: Math.min(window.devicePixelRatio || 1, 1.5),
          alpha: true,
          antialias: true
        });
        const gl = renderer.gl;
        if (gl) {
          const w = window.innerWidth;
          const h = window.innerHeight;
          renderer.setSize(w, h);
          gl.canvas.className = 'worldf-stage-canvas';
          gl.canvas.setAttribute('aria-hidden', 'true');

          const geometry = new Triangle(gl);
          const program = new Program(gl, {
            vertex: VERTEX_SHADER,
            fragment: FRAGMENT_SHADER,
            uniforms: {
              uTime: { value: 0 },
              uRes: { value: [w, h] },
              uPointer: { value: [0.5, 0.5] },
              uDark: { value: currentDark ? 1 : 0 }
            },
            transparent: true,
            depthTest: false,
            depthWrite: false
          });
          const mesh = new Mesh(gl, { geometry, program });

          if (token !== mountToken || !activeCtx) {
            gl.getExtension('WEBGL_lose_context')?.loseContext();
            return;
          }

          if (fallbackState?.canvas?.parentElement) {
            fallbackState.canvas.parentElement.replaceChild(gl.canvas, fallbackState.canvas);
          } else {
            ctx.worldStage.prepend(gl.canvas);
          }
          fallbackState = null;
          oglState = { renderer, gl, program, mesh };
          renderOneFrame(performance.now());
        }
      } catch {
        // WebGL unavailable or blocked; keep 2D Canvas metaball fallback active
      }
    }

    if (token !== mountToken || !activeCtx) return;
    startMotionBeadSprings(ctx);
  }

  window.registerWorldPlugin('f', {
    key: 'f',
    label: 'F · Liquid Chrome',
    shortLabel: 'F · Chrome',
    dna: 'Iridescent Mercury Shader · Chrome Bevel Capsules · Sora + Bungee Shade · Elastic Tension',
    lightBg: '#e8ecf2',
    darkBg: '#090a0f',
    dragSpring: {
      stiffness: 360,
      damping: 14,
      liftScale: 1.08,
      maxTilt: 3.6,
      tiltFactor: 0.0034,
      settleMs: 390
    },

    mount(ctx) {
      this.unmount(ctx);
      const token = ++mountToken;
      activeCtx = ctx;
      currentDark = Boolean(ctx?.isDark?.());

      if (!ctx?.worldStage) return;
      buildStageDom(ctx.worldStage);

      const canvas2d = ctx.worldStage.querySelector('.worldf-stage-canvas');
      if (canvas2d) {
        fallbackState = start2DFallback(canvas2d);
      }

      visibilityHandler = () => {
        if (!document.hidden && activeCtx) scheduleLoop();
      };
      document.addEventListener('visibilitychange', visibilityHandler);

      scheduleLoop();
      initOnlineEngines(token, ctx);
    },

    unmount(ctx) {
      mountToken += 1;
      activeCtx = null;

      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }

      if (visibilityHandler) {
        document.removeEventListener('visibilitychange', visibilityHandler);
        visibilityHandler = null;
      }

      for (const ctrl of motionControls) {
        try {
          ctrl?.stop?.();
          ctrl?.cancel?.();
        } catch {
          // ignore
        }
      }
      motionControls = [];

      if (oglState?.gl) {
        try {
          oglState.gl.getExtension('WEBGL_lose_context')?.loseContext();
        } catch {
          // ignore
        }
      }
      oglState = null;
      fallbackState = null;
      beads = [];

      if (ctx?.worldStage) {
        ctx.worldStage.innerHTML = '';
      }
    },

    onThemeChange(dark, ctx) {
      currentDark = Boolean(dark);
      if (oglState?.program?.uniforms?.uDark) {
        oglState.program.uniforms.uDark.value = currentDark ? 1 : 0;
      }
      if (ctx && (ctx.isReducedMotion?.() || !rafId)) {
        renderOneFrame(performance.now());
      }
    },

    onResize(width, height, ctx) {
      if (oglState) {
        oglState.renderer.setSize(width, height);
        oglState.program.uniforms.uRes.value[0] = width;
        oglState.program.uniforms.uRes.value[1] = height;
      } else if (fallbackState) {
        fallbackState.resize();
      }
      if (ctx && (ctx.isReducedMotion?.() || !rafId)) {
        renderOneFrame(performance.now());
      }
    }
  });
})();
