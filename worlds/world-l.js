/* ==========================================================================
   WORLD L — Stripe Mesh (Original WebGL Mesh Gradient + 2D Telemetry Fallback)
   ========================================================================== */
(function registerWorldL() {
  let mountToken = 0;
  let rafId = null;
  let activeCtx = null;
  let currentDark = false;
  let abortCtrl = null;
  let webglState = null;
  let fallbackState = null;
  let clipContainer = null;
  let isTearingDown = false;

  const VERTEX_SHADER_SRC = `
    attribute vec2 aPos;
    varying vec2 vUv;
    void main() {
      vUv = aPos * 0.5 + 0.5;
      gl_Position = vec4(aPos, 0.0, 1.0);
    }
  `;

  const FRAGMENT_SHADER_SRC = `
    precision highp float;
    varying vec2 vUv;
    uniform float uTime;
    uniform vec2 uResolution;
    uniform vec2 uPointer;
    uniform float uDark;

    float hash21(vec2 p) {
      p = fract(p * vec2(234.34, 435.345));
      p += dot(p, p + 34.23);
      return fract(p.x * p.y);
    }

    float valueNoise(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      vec2 u = f * f * (3.0 - 2.0 * f);
      float a = hash21(i);
      float b = hash21(i + vec2(1.0, 0.0));
      float c = hash21(i + vec2(0.0, 1.0));
      float d = hash21(i + vec2(1.0, 1.0));
      return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
    }

    float layeredFlow(vec2 p, float t) {
      float v = 0.0;
      v += 0.54 * valueNoise(p + vec2(t * 0.14, -t * 0.09));
      mat2 rot = mat2(0.82, -0.57, 0.57, 0.82);
      p = rot * p * 1.85 + vec2(3.1, 7.4);
      v += 0.31 * valueNoise(p + vec2(-t * 0.11, t * 0.13));
      p = rot * p * 1.9 + vec2(5.7, 1.9);
      v += 0.15 * valueNoise(p + vec2(t * 0.08, t * 0.06));
      return v;
    }

    vec3 stripeLightPalette(float band, float crest, float ptrGlow) {
      vec3 blurple = vec3(0.388, 0.357, 1.000);   // #635bff
      vec3 indigo  = vec3(0.325, 0.227, 0.992);   // #533afd
      vec3 cyan    = vec3(0.000, 0.831, 1.000);   // #00d4ff
      vec3 coral   = vec3(1.000, 0.420, 0.545);   // #ff6b8b
      vec3 gold    = vec3(1.000, 0.796, 0.341);   // #ffcb57
      vec3 ice     = vec3(0.965, 0.976, 0.988);   // #f6f9fc

      vec3 col = mix(blurple, cyan, smoothstep(0.15, 0.65, band));
      col = mix(col, coral, smoothstep(0.45, 0.88, crest) * 0.68);
      col = mix(col, gold, smoothstep(0.68, 1.0, band * 0.6 + crest * 0.55) * 0.52);
      col = mix(col, indigo, ptrGlow * 0.42);
      return mix(col, ice, 0.12);
    }

    vec3 stripeDarkPalette(float band, float crest, float ptrGlow) {
      vec3 midnight = vec3(0.039, 0.145, 0.251);  // #0a2540
      vec3 deepNavy = vec3(0.027, 0.078, 0.149);  // #071426
      vec3 indigo   = vec3(0.325, 0.227, 0.992);  // #533afd
      vec3 blurple  = vec3(0.478, 0.451, 1.000);  // #7a73ff
      vec3 cyan     = vec3(0.000, 0.831, 1.000);  // #00d4ff
      vec3 coral    = vec3(1.000, 0.420, 0.545);  // #ff6b8b

      vec3 col = mix(deepNavy, midnight, smoothstep(0.0, 0.45, band));
      col = mix(col, indigo, smoothstep(0.22, 0.72, band) * 0.88);
      col = mix(col, blurple, smoothstep(0.42, 0.88, crest) * 0.68);
      col = mix(col, cyan, smoothstep(0.55, 0.96, band * 0.55 + crest * 0.55) * 0.62);
      col = mix(col, coral, smoothstep(0.75, 1.0, crest) * 0.38);
      col += cyan * ptrGlow * 0.18;
      return col;
    }

    void main() {
      float aspect = uResolution.x / max(uResolution.y, 1.0);
      vec2 uv = vUv;
      vec2 st = (uv - 0.5) * vec2(aspect, 1.0);
      vec2 ptr = (uPointer - 0.5) * vec2(aspect, 1.0);

      float t = uTime * 0.72;
      float diag = st.x * 0.72 - st.y * 0.64;

      // Smooth pointer magnetic deflection
      float ptrDist = length(st - ptr);
      float ptrGlow = exp(-ptrDist * 2.4);
      vec2 ptrPush = (st - ptr) * exp(-ptrDist * 2.1) * 0.22;

      vec2 flowUv = st * 1.45 + ptrPush;
      float n1 = layeredFlow(flowUv, t);
      float n2 = layeredFlow(flowUv * 1.35 + vec2(4.2, -2.8), -t * 0.8);

      float waveA = 0.5 + 0.5 * cos(diag * 4.2 + n1 * 4.8 - t * 0.55);
      float waveB = 0.5 + 0.5 * sin((st.x * 0.45 + st.y * 0.85) * 3.8 + n2 * 4.4 + t * 0.42);

      float band = clamp(0.56 * waveA + 0.44 * n1, 0.0, 1.0);
      float crest = clamp(0.62 * waveB + 0.38 * n2, 0.0, 1.0);

      vec3 lightCol = stripeLightPalette(band, crest, ptrGlow);
      vec3 darkCol  = stripeDarkPalette(band, crest, ptrGlow);
      vec3 color = mix(lightCol, darkCol, uDark);

      // Specular silk ribbon sheen
      float ribbon = pow(smoothstep(0.45, 0.95, sin((diag + n1 * 0.55) * 6.5 - t * 0.6) * 0.5 + 0.5), 2.4);
      color += mix(vec3(1.0), vec3(0.45, 0.88, 1.0), uDark) * ribbon * mix(0.16, 0.12, uDark);

      // Soft bottom feather inside the diagonal clip
      float edgeFade = smoothstep(0.0, 0.22, uv.y);
      gl_FragColor = vec4(color, edgeFade);
    }
  `;

  function getClipDimensions(fallbackW, fallbackH) {
    if (clipContainer) {
      const rect = clipContainer.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        return { width: rect.width, height: rect.height };
      }
    }
    const w = fallbackW || window.innerWidth || 1280;
    const h = Math.min((fallbackH || window.innerHeight || 800) * 0.62, 540);
    return { width: w, height: Math.max(180, h) };
  }

  function compileShader(gl, type, source) {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      gl.deleteShader(shader);
      return null;
    }
    return shader;
  }

  function createWebGLState(canvas, signal) {
    if (!canvas || typeof canvas.getContext !== 'function') return null;

    const attrs = {
      alpha: true,
      antialias: true,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: false
    };

    let gl = null;
    try {
      gl = canvas.getContext('webgl2', attrs) || canvas.getContext('webgl', attrs) || canvas.getContext('experimental-webgl', attrs);
    } catch {
      gl = null;
    }
    if (!gl) return null;

    const vs = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER_SRC);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER_SRC);
    if (!vs || !fs) {
      if (vs) gl.deleteShader(vs);
      if (fs) gl.deleteShader(fs);
      return null;
    }

    const program = gl.createProgram();
    if (!program) {
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      return null;
    }
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);

    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      gl.deleteProgram(program);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      return null;
    }

    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      gl.STATIC_DRAW
    );

    const aPos = gl.getAttribLocation(program, 'aPos');
    const uTime = gl.getUniformLocation(program, 'uTime');
    const uResolution = gl.getUniformLocation(program, 'uResolution');
    const uPointer = gl.getUniformLocation(program, 'uPointer');
    const uDark = gl.getUniformLocation(program, 'uDark');

    let dims = { width: 1, height: 1 };
    const resize = (wHint, hHint) => {
      dims = getClipDimensions(wHint, hHint);
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const pw = Math.max(1, Math.floor(dims.width * dpr));
      const ph = Math.max(1, Math.floor(dims.height * dpr));
      if (canvas.width !== pw || canvas.height !== ph) {
        canvas.width = pw;
        canvas.height = ph;
      }
      gl.viewport(0, 0, pw, ph);
    };

    const draw = (t, pointer, dark) => {
      if (gl.isContextLost()) return;
      gl.useProgram(program);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      if (aPos >= 0) {
        gl.enableVertexAttribArray(aPos);
        gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);
      }
      if (uTime) gl.uniform1f(uTime, t);
      if (uResolution) gl.uniform2f(uResolution, dims.width, dims.height);
      if (uPointer) gl.uniform2f(uPointer, pointer.smoothX, 1 - pointer.smoothY);
      if (uDark) gl.uniform1f(uDark, dark ? 1.0 : 0.0);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    };

    const destroy = () => {
      try {
        gl.bindBuffer(gl.ARRAY_BUFFER, null);
        gl.useProgram(null);
        if (buffer) gl.deleteBuffer(buffer);
        if (program) gl.deleteProgram(program);
        if (vs) gl.deleteShader(vs);
        if (fs) gl.deleteShader(fs);
        gl.getExtension('WEBGL_lose_context')?.loseContext();
      } catch {
        // ignore cleanup errors
      }
    };

    canvas.addEventListener(
      'webglcontextlost',
      (e) => {
        e.preventDefault();
        if (isTearingDown || !activeCtx) return;
        // Seamlessly replace with synchronous 2D Canvas gradient-ribbon fallback
        const replacement = document.createElement('canvas');
        replacement.className = 'worldL-mesh-canvas';
        replacement.setAttribute('aria-hidden', 'true');
        if (canvas.parentNode) {
          canvas.parentNode.replaceChild(replacement, canvas);
        }
        webglState = null;
        fallbackState = create2DFallback(replacement);
        renderOneFrame(performance.now());
      },
      { signal }
    );

    resize();
    return { canvas, gl, resize, draw, destroy };
  }

  function create2DFallback(canvas) {
    const ctx2d = canvas.getContext('2d');
    if (!ctx2d) return null;

    let width = 1;
    let height = 1;

    const resize = (wHint, hHint) => {
      const dims = getClipDimensions(wHint, hHint);
      width = dims.width;
      height = dims.height;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.max(1, Math.floor(width * dpr));
      canvas.height = Math.max(1, Math.floor(height * dpr));
      ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const draw = (t, pointer, dark) => {
      ctx2d.clearRect(0, 0, width, height);

      // Multi-stop diagonal mesh base
      const base = ctx2d.createLinearGradient(0, 0, width, height);
      if (dark) {
        base.addColorStop(0, '#0a2540');
        base.addColorStop(0.38, '#533afd');
        base.addColorStop(0.72, '#00d4ff');
        base.addColorStop(1, '#071426');
      } else {
        base.addColorStop(0, '#635bff');
        base.addColorStop(0.36, '#00d4ff');
        base.addColorStop(0.7, '#ff6b8b');
        base.addColorStop(1, '#ffcb57');
      }
      ctx2d.fillStyle = base;
      ctx2d.fillRect(0, 0, width, height);

      // Flowing Stripe cosine gradient ribbons
      const px = (pointer.smoothX - 0.5) * 56;
      const py = (pointer.smoothY - 0.5) * 34;

      const ribbonSpecs = dark
        ? [
            { y: 0.24, amp: 34, freq: 0.0044, speed: 0.6, color: 'rgba(122, 115, 255, 0.42)', lw: 84 },
            { y: 0.48, amp: 42, freq: 0.0036, speed: -0.45, color: 'rgba(0, 212, 255, 0.34)', lw: 68 },
            { y: 0.72, amp: 28, freq: 0.0052, speed: 0.52, color: 'rgba(255, 107, 139, 0.24)', lw: 52 }
          ]
        : [
            { y: 0.22, amp: 36, freq: 0.0044, speed: 0.6, color: 'rgba(99, 91, 255, 0.44)', lw: 92 },
            { y: 0.48, amp: 44, freq: 0.0036, speed: -0.45, color: 'rgba(0, 212, 255, 0.40)', lw: 76 },
            { y: 0.72, amp: 30, freq: 0.0052, speed: 0.52, color: 'rgba(255, 203, 87, 0.36)', lw: 60 }
          ];

      for (let i = 0; i < ribbonSpecs.length; i++) {
        const rb = ribbonSpecs[i];
        ctx2d.beginPath();
        const baseY = height * rb.y + py * (i % 2 === 0 ? 0.65 : -0.5);
        for (let x = -20; x <= width + 20; x += 24) {
          const wave = Math.sin(x * rb.freq + t * rb.speed + i * 1.4 + px * 0.01) * rb.amp;
          const y = baseY + wave;
          if (x === -20) ctx2d.moveTo(x, y);
          else ctx2d.lineTo(x, y);
        }
        ctx2d.strokeStyle = rb.color;
        ctx2d.lineWidth = rb.lw;
        ctx2d.lineCap = 'round';
        ctx2d.stroke();
      }

      // Isometric telemetry arcs & subtle nodes
      const cx = width * 0.74 + px * 0.45;
      const cy = height * 0.46 + py * 0.45;
      ctx2d.save();
      ctx2d.translate(cx, cy);
      ctx2d.rotate(-0.24);
      for (let r = 0; r < 3; r++) {
        const rx = 120 + r * 68;
        const ry = rx * 0.42;
        ctx2d.strokeStyle = dark ? 'rgba(0, 212, 255, 0.28)' : 'rgba(255, 255, 255, 0.42)';
        ctx2d.lineWidth = 1.25;
        ctx2d.setLineDash([6, 8]);
        ctx2d.beginPath();
        ctx2d.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
        ctx2d.stroke();

        const ang = t * (0.45 - r * 0.1) + r * 1.9;
        const nx = Math.cos(ang) * rx;
        const ny = Math.sin(ang) * ry;
        ctx2d.setLineDash([]);
        ctx2d.fillStyle = dark ? '#00d4ff' : '#ffffff';
        ctx2d.beginPath();
        ctx2d.arc(nx, ny, 3.2, 0, Math.PI * 2);
        ctx2d.fill();
      }
      ctx2d.restore();
    };

    resize();
    return { canvas, resize, draw };
  }

  function renderOneFrame(ts) {
    if (!activeCtx) return;
    const t = ts * 0.001;
    const pointer = activeCtx.getPointer();

    if (webglState) {
      webglState.draw(t, pointer, currentDark);
    } else if (fallbackState) {
      fallbackState.draw(t, pointer, currentDark);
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

    renderOneFrame(performance.now());
    if (!activeCtx.isReducedMotion() && !document.hidden) {
      rafId = requestAnimationFrame(tick);
    }
  }

  function clearRuntime(ctx) {
    isTearingDown = true;
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (abortCtrl) {
      abortCtrl.abort();
      abortCtrl = null;
    }
    if (webglState) {
      webglState.destroy();
      webglState = null;
    }
    fallbackState = null;
    clipContainer = null;
    if (ctx?.worldStage) {
      ctx.worldStage.innerHTML = '';
    }
    isTearingDown = false;
  }

  window.registerWorldPlugin('l', {
    key: 'l',
    label: 'L · Stripe Mesh',
    shortLabel: 'L · Stripe',
    dna: 'Diagonal Blurple Mesh Shader · Financial Telemetry · Plus Jakarta Light · Fluid Lift',
    lightBg: '#f6f9fc',
    darkBg: '#071426',
    dragSpring: {
      stiffness: 540,
      damping: 34,
      liftScale: 1.035,
      maxTilt: 1.5,
      tiltFactor: 0.0022,
      settleMs: 260
    },

    mount(ctx) {
      mountToken += 1;
      clearRuntime(ctx);
      activeCtx = ctx;
      currentDark = Boolean(ctx?.isDark?.());

      if (!ctx?.worldStage) return;

      ctx.worldStage.innerHTML = `
        <div class="worldL-stage-root" aria-hidden="true">
          <div class="worldL-mesh-clip">
            <canvas class="worldL-mesh-canvas" aria-hidden="true"></canvas>
          </div>
          <div class="worldL-grid-overlay" aria-hidden="true"></div>
        </div>
      `;

      clipContainer = ctx.worldStage.querySelector('.worldL-mesh-clip');
      const canvas = ctx.worldStage.querySelector('.worldL-mesh-canvas');
      abortCtrl = new AbortController();

      if (canvas) {
        webglState = createWebGLState(canvas, abortCtrl.signal);
        if (!webglState) {
          fallbackState = create2DFallback(canvas);
        }
      }

      document.addEventListener(
        'visibilitychange',
        () => {
          if (!document.hidden && activeCtx) {
            scheduleLoop();
          }
        },
        { signal: abortCtrl.signal }
      );

      scheduleLoop();
    },

    unmount(ctx) {
      mountToken += 1;
      activeCtx = null;
      clearRuntime(ctx);
    },

    onThemeChange(dark, ctx) {
      currentDark = Boolean(dark);
      if (ctx && (ctx.isReducedMotion?.() || !rafId)) {
        renderOneFrame(performance.now());
      }
    },

    onResize(width, height, ctx) {
      if (webglState) {
        webglState.resize(width, height);
      } else if (fallbackState) {
        fallbackState.resize(width, height);
      }
      if (ctx && (ctx.isReducedMotion?.() || !rafId)) {
        renderOneFrame(performance.now());
      }
    }
  });
})();
