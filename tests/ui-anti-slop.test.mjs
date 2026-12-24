import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const NEW_WORLDS = ['m', 'n', 'o', 'p', 'q'];
const ALL_SHOWCASE_WORLDS = ['m', 'n', 'o', 'p', 'q', 'a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l'];
const EVENT_CATEGORIES = ['mint', 'peach', 'lilac', 'blue', 'rose', 'slate'];

const BANNED_DISPLAY_FONTS = [
  'Orbitron',
  'Syne',
  'Space Grotesk',
  'Bungee Shade',
  'Silkscreen',
  'Chakra Petch'
];

const REQUIRED_THEME_TOKENS = [
  '--bg',
  '--surface',
  '--surface-2',
  '--surface-glass',
  '--ink',
  '--muted',
  '--line',
  '--line-subtle',
  '--accent',
  '--accent-hover',
  '--accent-soft',
  '--accent-ink',
  '--coral',
  '--btn-primary-bg',
  '--btn-primary-ink',
  '--now-bg',
  '--now-ink',
  '--danger',
  '--danger-soft',
  ...EVENT_CATEGORIES.flatMap((cat) => [`--ev-${cat}-bg`, `--ev-${cat}-ink`, `--ev-${cat}-bar`])
];

const EXPECTED_WORLD_META = {
  m: {
    label: 'M · Cron Precision',
    shortLabel: 'M · Cron',
    lightBg: '#f7f7f6',
    darkBg: '#0b0c0e',
    dragSpring: { stiffness: 920, damping: 60, liftScale: 1.015, maxTilt: 0, tiltFactor: 0, settleMs: 140 }
  },
  n: {
    label: 'N · Braun / Rams Grid',
    shortLabel: 'N · Braun',
    lightBg: '#f2f0ec',
    darkBg: '#161514',
    dragSpring: { stiffness: 1000, damping: 66, liftScale: 1.01, maxTilt: 0, tiltFactor: 0, settleMs: 120 }
  },
  o: {
    label: 'O · Paper & Ink Folio',
    shortLabel: 'O · Folio',
    lightBg: '#f6f3ec',
    darkBg: '#16171b',
    dragSpring: { stiffness: 520, damping: 38, liftScale: 1.02, maxTilt: 0.6, tiltFactor: 0.0012, settleMs: 190 }
  },
  p: {
    label: 'P · Cupertino Native',
    shortLabel: 'P · Native',
    lightBg: '#f5f5f7',
    darkBg: '#1c1c1e',
    dragSpring: { stiffness: 720, damping: 46, liftScale: 1.02, maxTilt: 0, tiltFactor: 0, settleMs: 160 }
  },
  q: {
    label: 'Q · Atelier Teal',
    shortLabel: 'Q · Atelier',
    lightBg: '#f0fdfa',
    darkBg: '#081617',
    dragSpring: { stiffness: 860, damping: 54, liftScale: 1.015, maxTilt: 0, tiltFactor: 0, settleMs: 150 }
  }
};

const FROZEN_EXACT_FILES = new Set([
  'calendar-engine.mjs',
  'ics-codec.mjs',
  'parser.mjs',
  'ai-providers.mjs',
  'schedule-solver.mjs',
  'worlds/registry.js',
  'tests/calendar-engine.test.mjs',
  'tests/ics-codec.test.mjs',
  'tests/parser-intents.test.mjs',
  'tests/parser-edge-cases.test.mjs',
  'tests/schedule-solver.test.mjs',
  'tests/ai-providers.test.mjs',
  'manifest.webmanifest',
  'icon.svg',
  'package.json'
]);

function readWorkspaceFile(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function stripCssComments(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

function stripJsComments(js) {
  // Strip block comments and line comments outside simple string literals where safe,
  // or strip block comments + standalone // lines for heuristic checks.
  return js
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');
}

function splitTopLevelCommas(text) {
  const parts = [];
  let depthParen = 0;
  let depthBracket = 0;
  let quote = null;
  let current = '';

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      current += ch;
      if (ch === '\\' && i + 1 < text.length) {
        current += text[i + 1];
        i += 1;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === '(') depthParen += 1;
    else if (ch === ')') depthParen = Math.max(0, depthParen - 1);
    else if (ch === '[') depthBracket += 1;
    else if (ch === ']') depthBracket = Math.max(0, depthBracket - 1);
    else if (ch === ',' && depthParen === 0 && depthBracket === 0) {
      if (current.trim()) parts.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

function findMatchingBrace(css, openIndex) {
  let depth = 0;
  let quote = null;
  for (let i = openIndex; i < css.length; i += 1) {
    const ch = css[i];
    if (quote) {
      if (ch === '\\' && i + 1 < css.length) {
        i += 1;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function parseCssRules(css, mediaQuery = null) {
  const rules = [];
  let i = 0;
  const len = css.length;

  while (i < len) {
    while (i < len && /\s/.test(css[i])) i += 1;
    if (i >= len) break;

    let quote = null;
    let braceIdx = -1;
    let semiIdx = -1;
    for (let j = i; j < len; j += 1) {
      const ch = css[j];
      if (quote) {
        if (ch === '\\' && j + 1 < len) {
          j += 1;
          continue;
        }
        if (ch === quote) quote = null;
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
        continue;
      }
      if (ch === '{') {
        braceIdx = j;
        break;
      }
      if (ch === ';') {
        semiIdx = j;
        break;
      }
    }

    if (semiIdx !== -1 && (braceIdx === -1 || semiIdx < braceIdx)) {
      i = semiIdx + 1;
      continue;
    }
    if (braceIdx === -1) break;

    const header = css.slice(i, braceIdx).trim();
    const closeIdx = findMatchingBrace(css, braceIdx);
    assert.notEqual(closeIdx, -1, `Unclosed CSS brace starting near: ${header}`);
    const body = css.slice(braceIdx + 1, closeIdx);

    if (header.startsWith('@')) {
      if (/^@(?:media|supports|layer)\b/i.test(header)) {
        const nestedQuery = mediaQuery ? `${mediaQuery} && ${header}` : header;
        rules.push(...parseCssRules(body, nestedQuery));
      } else {
        rules.push({ type: 'at', header, body, mediaQuery });
      }
    } else {
      rules.push({ type: 'style', selector: header, body, mediaQuery });
    }

    i = closeIdx + 1;
  }

  return rules;
}

function parseDeclarations(body) {
  const decls = [];
  let current = '';
  let depthParen = 0;
  let quote = null;

  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i];
    if (quote) {
      current += ch;
      if (ch === '\\' && i + 1 < body.length) {
        current += body[i + 1];
        i += 1;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === '(') depthParen += 1;
    else if (ch === ')') depthParen = Math.max(0, depthParen - 1);
    else if (ch === ';' && depthParen === 0) {
      const trimmed = current.trim();
      if (trimmed) {
        const colonIdx = trimmed.indexOf(':');
        if (colonIdx !== -1) {
          decls.push({
            prop: trimmed.slice(0, colonIdx).trim(),
            value: trimmed.slice(colonIdx + 1).trim()
          });
        }
      }
      current = '';
      continue;
    }
    current += ch;
  }

  const trimmed = current.trim();
  if (trimmed) {
    const colonIdx = trimmed.indexOf(':');
    if (colonIdx !== -1) {
      decls.push({
        prop: trimmed.slice(0, colonIdx).trim(),
        value: trimmed.slice(colonIdx + 1).trim()
      });
    }
  }
  return decls;
}

function normalizeSelector(sel) {
  return sel.replace(/\s+/g, ' ').trim();
}

function selectorSpecificity(sel) {
  const clean = sel.replace(/:not\(([^)]*)\)/g, ' $1 ');
  const ids = (clean.match(/#[a-zA-Z0-9_-]+/g) || []).length;
  const classesAttrs =
    (clean.match(/\.[a-zA-Z0-9_-]+/g) || []).length +
    (clean.match(/\[[^\]]+\]/g) || []).length +
    (clean.match(/:(?!:)([a-zA-Z0-9_-]+)/g) || []).length;
  const tags = (clean.replace(/#[a-zA-Z0-9_-]+|\.[a-zA-Z0-9_-]+|\[[^\]]+\]|::?[a-zA-Z0-9_-]+/g, ' ').match(/\b[a-zA-Z][a-zA-Z0-9-]*\b/g) || []).length;
  return [ids, classesAttrs, tags];
}

function cmpSpec(a, b) {
  for (let i = 0; i < 3; i += 1) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return 0;
}

function getSelectorSubject(selPart) {
  let depthParen = 0;
  let depthBracket = 0;
  let quote = null;
  let lastCombinatorEnd = 0;

  for (let i = 0; i < selPart.length; i += 1) {
    const ch = selPart[i];
    if (quote) {
      if (ch === '\\' && i + 1 < selPart.length) {
        i += 1;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === '(') depthParen += 1;
    else if (ch === ')') depthParen = Math.max(0, depthParen - 1);
    else if (ch === '[') depthBracket += 1;
    else if (ch === ']') depthBracket = Math.max(0, depthBracket - 1);
    else if (depthParen === 0 && depthBracket === 0 && (/\s/.test(ch) || ch === '>' || ch === '+' || ch === '~')) {
      lastCombinatorEnd = i + 1;
    }
  }
  return selPart.slice(lastCombinatorEnd).trim();
}

function classTokenRe(className) {
  const escaped = className.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`${escaped}(?![a-zA-Z0-9_-])`);
}

function excludesClassInNot(compoundSelector, className) {
  const classRe = classTokenRe(className);
  const notMatches = [...compoundSelector.matchAll(/:not\(([^)]*)\)/g)];
  return notMatches.some((m) => classRe.test(m[1]));
}

function extractThemeTokens(rules, targetSelector) {
  const normalizedTarget = normalizeSelector(targetSelector);
  const tokens = {};
  for (const rule of rules) {
    if (rule.type !== 'style' || rule.mediaQuery !== null) continue;
    const selectors = splitTopLevelCommas(rule.selector).map(normalizeSelector);
    if (!selectors.includes(normalizedTarget)) continue;
    for (const { prop, value } of parseDeclarations(rule.body)) {
      if (prop.startsWith('--')) {
        tokens[prop] = value.replace(/\s*!important\s*$/i, '').trim();
      }
    }
  }
  return tokens;
}

function resolveTokenValue(rawValue, tokens, seen = new Set()) {
  if (!rawValue) return null;
  let value = rawValue.trim();
  const varMatch = /^var\(\s*(--[\w-]+)(?:\s*,\s*([^)]+))?\s*\)$/.exec(value);
  if (varMatch) {
    const [, varName, fallback] = varMatch;
    if (seen.has(varName)) {
      throw new Error(`Circular CSS var() reference: ${varName}`);
    }
    seen.add(varName);
    if (tokens[varName] !== undefined) {
      return resolveTokenValue(tokens[varName], tokens, seen);
    }
    if (fallback !== undefined) {
      return resolveTokenValue(fallback, tokens, seen);
    }
    return null;
  }
  return value;
}

function parseColor(rawValue, tokens = {}) {
  const resolved = resolveTokenValue(rawValue, tokens);
  if (!resolved) return null;
  const v = resolved.trim().toLowerCase();

  if (v === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };
  if (v === 'white') return { r: 255, g: 255, b: 255, a: 1 };
  if (v === 'black') return { r: 0, g: 0, b: 0, a: 1 };

  const hex3 = /^#([0-9a-f]{3})$/i.exec(v);
  if (hex3) {
    const [r, g, b] = hex3[1].split('').map((c) => parseInt(c + c, 16));
    return { r, g, b, a: 1 };
  }
  const hex6 = /^#([0-9a-f]{6})$/i.exec(v);
  if (hex6) {
    const h = hex6[1];
    return {
      r: parseInt(h.slice(0, 2), 16),
      g: parseInt(h.slice(2, 4), 16),
      b: parseInt(h.slice(4, 6), 16),
      a: 1
    };
  }
  const hex8 = /^#([0-9a-f]{8})$/i.exec(v);
  if (hex8) {
    const h = hex8[1];
    return {
      r: parseInt(h.slice(0, 2), 16),
      g: parseInt(h.slice(2, 4), 16),
      b: parseInt(h.slice(4, 6), 16),
      a: parseInt(h.slice(6, 8), 16) / 255
    };
  }

  const rgbComma = /^rgba?\(\s*([0-9.]+)\s*,\s*([0-9.]+)\s*,\s*([0-9.]+)(?:\s*,\s*([0-9.]+%?))?\s*\)$/i.exec(v);
  if (rgbComma) {
    let a = 1;
    if (rgbComma[4] !== undefined) {
      a = rgbComma[4].endsWith('%') ? parseFloat(rgbComma[4]) / 100 : parseFloat(rgbComma[4]);
    }
    return {
      r: Number(rgbComma[1]),
      g: Number(rgbComma[2]),
      b: Number(rgbComma[3]),
      a
    };
  }

  const rgbSpace = /^rgba?\(\s*([0-9.]+)\s+([0-9.]+)\s+([0-9.]+)(?:\s*\/\s*([0-9.]+%?))?\s*\)$/i.exec(v);
  if (rgbSpace) {
    let a = 1;
    if (rgbSpace[4] !== undefined) {
      a = rgbSpace[4].endsWith('%') ? parseFloat(rgbSpace[4]) / 100 : parseFloat(rgbSpace[4]);
    }
    return {
      r: Number(rgbSpace[1]),
      g: Number(rgbSpace[2]),
      b: Number(rgbSpace[3]),
      a
    };
  }

  return null;
}

function compositeOver(fg, bg) {
  const a = Math.max(0, Math.min(1, fg.a ?? 1));
  if (a >= 1) return { r: fg.r, g: fg.g, b: fg.b, a: 1 };
  return {
    r: fg.r * a + bg.r * (1 - a),
    g: fg.g * a + bg.g * (1 - a),
    b: fg.b * a + bg.b * (1 - a),
    a: 1
  };
}

function relativeLuminance({ r, g, b }) {
  const toLinear = (c8) => {
    const s = c8 / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

function contrastRatio(fg, bg) {
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function assertContrastAtLeast(fgToken, bgToken, tokens, backdropTokens, minRatio, label) {
  const rawFg = tokens[fgToken];
  const rawBg = tokens[bgToken];
  assert.ok(rawFg, `${label}: missing ${fgToken}`);
  assert.ok(rawBg, `${label}: missing ${bgToken}`);

  const parsedBg = parseColor(rawBg, tokens);
  assert.ok(parsedBg, `${label}: unparseable ${bgToken}="${rawBg}"`);

  let effectiveBg = parsedBg;
  if (parsedBg.a < 1) {
    const backdropColor = parseColor(backdropTokens['--surface'] || backdropTokens['--bg'], tokens);
    assert.ok(backdropColor, `${label}: missing opaque backdrop for ${bgToken}`);
    effectiveBg = compositeOver(parsedBg, backdropColor);
  }

  const parsedFg = parseColor(rawFg, tokens);
  assert.ok(parsedFg, `${label}: unparseable ${fgToken}="${rawFg}"`);
  const effectiveFg = parsedFg.a < 1 ? compositeOver(parsedFg, effectiveBg) : parsedFg;

  const ratio = contrastRatio(effectiveFg, effectiveBg);
  assert.ok(
    ratio >= minRatio,
    `${label}: contrast ${fgToken} (${rawFg}) on ${bgToken} (${rawBg}) = ${ratio.toFixed(2)}:1, expected >= ${minRatio}:1`
  );
}

function extractElementOuterHtmlById(html, id) {
  const idPattern = new RegExp(`<([a-z0-9-]+)\\b[^>]*\\bid=["']${id}["'][^>]*>`, 'i');
  const match = idPattern.exec(html);
  if (!match) return null;
  const tag = match[1].toLowerCase();
  const start = match.index;
  if (/\/>$/.test(match[0]) || tag === 'input' || tag === 'link' || tag === 'meta') {
    return match[0];
  }
  const tagRe = new RegExp(`<(\\/)?${tag}\\b[^>]*>`, 'gi');
  tagRe.lastIndex = start;
  let depth = 0;
  let m;
  while ((m = tagRe.exec(html)) !== null) {
    if (m[1]) depth -= 1;
    else if (!/\/>$/.test(m[0])) depth += 1;
    if (depth === 0) {
      return html.slice(start, tagRe.lastIndex);
    }
  }
  return null;
}

/* ==========================================================================
   1. Slop Ban Check on Worlds M–P
   ========================================================================== */

test('Worlds M–P JS plugins enforce <= 40 lines and zero canvas/rAF/timer/DOM slop', () => {
  for (const k of NEW_WORLDS) {
    const relPath = `worlds/world-${k}.js`;
    assert.ok(fs.existsSync(path.join(ROOT, relPath)), `Missing ${relPath}`);
    const src = readWorkspaceFile(relPath);
    const lines = src.replace(/\r?\n$/, '').split(/\r?\n/);

    assert.ok(lines.length <= 40, `${relPath} must be <= 40 lines (found ${lines.length})`);
    assert.match(src, /'use strict';/, `${relPath} must contain 'use strict';`);
    assert.doesNotMatch(src, /\brequestAnimationFrame\b/, `${relPath} must not call requestAnimationFrame`);
    assert.doesNotMatch(src, /\bcancelAnimationFrame\b/, `${relPath} must not call cancelAnimationFrame`);
    assert.doesNotMatch(src, /<canvas\b|\bdrawCanvas\b|createElement\s*\(\s*['"]canvas['"]/i, `${relPath} must not reference <canvas>`);
    assert.doesNotMatch(src, /\b(setInterval|setTimeout)\b/, `${relPath} must not schedule telemetry timers`);
    assert.doesNotMatch(src, /\b(createElement|innerHTML|appendChild)\b/, `${relPath} must not inject DOM nodes`);
  }
});

test('Worlds M–P CSS files ban slop fonts, gradients, blur orbs, hover zoom, and unscoped rules', () => {
  const overlaySelectors = ['.modal', '.modal-backdrop', '.drawer', '.drawer-backdrop', '.toast', '.bottom-nav', '.popover'];
  const forbiddenOverlayTargets = ['.schedule-card', '.calendar-pane', '.cal-grid', '.cal-body', '.day-column'];

  for (const k of NEW_WORLDS) {
    const relPath = `worlds/world-${k}.css`;
    assert.ok(fs.existsSync(path.join(ROOT, relPath)), `Missing ${relPath}`);
    const rawCss = readWorkspaceFile(relPath);
    const css = stripCssComments(rawCss);

    for (const font of BANNED_DISPLAY_FONTS) {
      assert.ok(
        !new RegExp(font.replace(/\s+/g, '\\s+'), 'i').test(css),
        `${relPath} must not use banned display font "${font}"`
      );
    }

    assert.doesNotMatch(css, /linear-gradient\s*\(/i, `${relPath} must not contain linear-gradient(`);
    assert.doesNotMatch(css, /(?<![a-z-])filter\s*:\s*[^;}]*blur\s*\(/i, `${relPath} must not use filter: blur(`);

    const rules = parseCssRules(css);
    assert.ok(rules.length > 0, `${relPath} parsed 0 CSS rules`);

    for (const rule of rules) {
      if (rule.type !== 'style') continue;
      const selectorParts = splitTopLevelCommas(rule.selector).map(normalizeSelector);

      // Strict scoping under body[data-style="<k>"] or body.dark[data-style="<k>"]
      const scopeRe = new RegExp(`^body(?:\\.dark)?\\[data-style="${k}"\\](?:$|\\s|:|\\.|\\[|>|\\+|~)`);
      for (const part of selectorParts) {
        assert.match(part, scopeRe, `${relPath} contains unscoped selector "${part}"`);
      }

      // Zero scale(1. hover zooms
      if (selectorParts.some((p) => p.includes(':hover'))) {
        assert.doesNotMatch(
          rule.body,
          /\bscale(?:3d|X|Y)?\s*\(\s*1\./i,
          `${relPath} :hover rule "${rule.selector}" must not use bouncy scale(1.*)`
        );
      }

      // backdrop-filter restrictions
      const decls = parseDeclarations(rule.body);
      for (const { prop, value } of decls) {
        if (!/^(?:-webkit-)?backdrop-filter$/i.test(prop)) continue;
        const cleanVal = value.replace(/\s*!important\s*$/i, '').trim().toLowerCase();
        if (cleanVal === 'none') continue;

        if (k !== 'p') {
          assert.fail(`${relPath} must not use ${prop}: ${value} (only "none" allowed in Worlds M–O)`);
        }

        for (const part of selectorParts) {
          assert.ok(
            !forbiddenOverlayTargets.some((bad) => part.includes(bad)),
            `${relPath} must not apply ${prop} to calendar grid/pane selector "${part}"`
          );
          assert.ok(
            overlaySelectors.some((okSel) => part.includes(okSel)),
            `${relPath} ${prop} must be restricted to floating overlays, found "${part}"`
          );
        }
      }
    }
  }
});

/* ==========================================================================
   2. Programmatic WCAG 2.1 >= 4.5:1 Contrast Check (Light & Dark)
   ========================================================================== */

test('Worlds M–P define all required Light & Dark tokens and meet WCAG 2.1 >= 4.5:1 contrast', () => {
  const baseCss = stripCssComments(readWorkspaceFile('styles.css'));
  const baseRules = parseCssRules(baseCss);
  const baseLightTokens = extractThemeTokens(baseRules, ':root');
  const baseDarkTokens = extractThemeTokens(baseRules, 'body.dark');

  for (const k of NEW_WORLDS) {
    const relPath = `worlds/world-${k}.css`;
    const css = stripCssComments(readWorkspaceFile(relPath));
    const rules = parseCssRules(css);

    const modes = [
      { name: 'Light', selector: `body[data-style="${k}"]`, baseTokens: baseLightTokens, expectedBg: EXPECTED_WORLD_META[k].lightBg },
      { name: 'Dark', selector: `body.dark[data-style="${k}"]`, baseTokens: baseDarkTokens, expectedBg: EXPECTED_WORLD_META[k].darkBg }
    ];

    for (const mode of modes) {
      const tokens = extractThemeTokens(rules, mode.selector);
      const labelPrefix = `${relPath} [${mode.name}]`;

      for (const reqTok of REQUIRED_THEME_TOKENS) {
        assert.ok(tokens[reqTok], `${labelPrefix} missing required custom property ${reqTok}`);
      }

      assert.equal(
        tokens['--bg']?.toLowerCase(),
        mode.expectedBg,
        `${labelPrefix} --bg (${tokens['--bg']}) must match spec (${mode.expectedBg})`
      );

      // Primary & muted text on --bg and --surface
      assertContrastAtLeast('--ink', '--bg', tokens, tokens, 4.5, `${labelPrefix} --ink on --bg`);
      assertContrastAtLeast('--ink', '--surface', tokens, tokens, 4.5, `${labelPrefix} --ink on --surface`);
      assertContrastAtLeast('--muted', '--bg', tokens, tokens, 4.5, `${labelPrefix} --muted on --bg`);
      assertContrastAtLeast('--muted', '--surface', tokens, tokens, 4.5, `${labelPrefix} --muted on --surface`);

      // Solid primary buttons & now indicator
      assertContrastAtLeast('--btn-primary-ink', '--btn-primary-bg', tokens, tokens, 4.5, `${labelPrefix} --btn-primary-ink on --btn-primary-bg`);
      assertContrastAtLeast('--now-ink', '--now-bg', tokens, tokens, 4.5, `${labelPrefix} --now-ink on --now-bg`);

      // --danger on --surface and --danger-soft (composited over --surface)
      assertContrastAtLeast('--danger', '--surface', tokens, tokens, 4.5, `${labelPrefix} --danger on --surface`);
      assertContrastAtLeast('--danger', '--danger-soft', tokens, tokens, 4.5, `${labelPrefix} --danger on --danger-soft`);

      // All 6 semantic event categories (composited over --surface when rgba)
      for (const cat of EVENT_CATEGORIES) {
        assertContrastAtLeast(
          `--ev-${cat}-ink`,
          `--ev-${cat}-bg`,
          tokens,
          tokens,
          4.5,
          `${labelPrefix} --ev-${cat}-ink on --ev-${cat}-bg`
        );
      }
    }
  }
});

/* ==========================================================================
   3. Registration, Default & PWA Cache Parity Check
   ========================================================================== */

test('app.js registers M–P, defaults to uiStyle "m" + collapsed bar, and replaces raw emoji chrome', () => {
  const appSrc = readWorkspaceFile('app.js');
  const appCode = stripJsComments(appSrc);

  // DEFAULT_SETTINGS checks
  const defaultMatch = /const\s+DEFAULT_SETTINGS\s*=\s*\{([\s\S]*?)\};/.exec(appCode);
  assert.ok(defaultMatch, 'app.js must define DEFAULT_SETTINGS');
  assert.match(defaultMatch[1], /\buiStyle\s*:\s*['"]m['"]/, 'DEFAULT_SETTINGS.uiStyle must be "m"');
  assert.match(defaultMatch[1], /\bstyleBarCollapsed\s*:\s*true\b/, 'DEFAULT_SETTINGS.styleBarCollapsed must be true');

  // BASE_WORLD_META checks
  for (const k of NEW_WORLDS) {
    assert.match(
      appCode,
      new RegExp(`\\b${k}\\s*:\\s*\\{[\\s\\S]*?key\\s*:\\s*['"]${k}['"]`),
      `BASE_WORLD_META in app.js must include "${k}"`
    );
  }

  // UI_STYLES order and VALID_UI_STYLES coverage
  const uiStylesMatch = /const\s+UI_STYLES\s*=\s*\[([\s\S]*?)\];/.exec(appCode);
  assert.ok(uiStylesMatch, 'app.js must define UI_STYLES');
  const styleKeysInOrder = [];
  const itemRe = /resolveWorldStyleMeta\(\s*['"]([a-q])['"]\s*\)|key\s*:\s*['"]([a-q])['"]/g;
  let m;
  while ((m = itemRe.exec(uiStylesMatch[1])) !== null) {
    styleKeysInOrder.push(m[1] || m[2]);
  }
  assert.deepEqual(
    styleKeysInOrder,
    ALL_SHOWCASE_WORLDS,
    'UI_STYLES in app.js must follow canonical 17-style order [m..q, a..l]'
  );

  // VALID_UI_STYLES check
  assert.match(appCode, /\bVALID_UI_STYLES\b/, 'app.js must define VALID_UI_STYLES');
  assert.match(appCode, /['"]organic['"]/, 'app.js must support "organic"');

  // #topbarStyleSelect bidirectional wiring & .event-compact hook
  assert.match(appCode, /topbarStyleSelect/, 'app.js must wire #topbarStyleSelect');
  assert.match(appCode, /event-compact/, 'app.js must apply .event-compact for <= 30m events');

  // No raw Unicode/emoji crutches in JS UI rendering strings
  for (const bannedChar of ['✦', '☑', '↶', '↷', '☾', '☼', '🔔', '↻', '📅']) {
    assert.ok(
      !appCode.includes(bannedChar),
      `app.js must replace raw Unicode/emoji crutch "${bannedChar}" with inline SVG or clean text`
    );
  }
});

test('index.html and sw.js maintain exact smart-planner-v27 / ?v=27 parity across all core and world e–q assets', () => {
  const indexHtml = readWorkspaceFile('index.html');
  const swJs = readWorkspaceFile('sw.js');

  assert.match(swJs, /const\s+CACHE_NAME\s*=\s*['"]smart-planner-v27['"]\s*;/, 'sw.js must define CACHE_NAME = "smart-planner-v27"');

  for (const staleVer of ['15', '16', '17', '18', '19', '20', '21', '22', '23', '24', '25', '26']) {
    const staleRe = new RegExp(`\\?v=${staleVer}\\b`);
    assert.doesNotMatch(indexHtml, staleRe, `index.html must contain zero ?v=${staleVer} asset query strings`);
    assert.doesNotMatch(swJs, staleRe, `sw.js must contain zero ?v=${staleVer} asset query strings`);
  }

  const allWorldsEtoQ = ['e', 'f', 'g', 'h', 'i', 'j', 'k', 'l', ...NEW_WORLDS];
  const expectedAssets = [
    'styles.css',
    'app.js',
    'worlds/registry.js',
    ...allWorldsEtoQ.flatMap((k) => [`worlds/world-${k}.css`, `worlds/world-${k}.js`])
  ];

  for (const asset of expectedAssets) {
    const versioned = `${asset}?v=27`;
    assert.ok(indexHtml.includes(versioned), `index.html must reference ${versioned}`);
    assert.ok(swJs.includes(`./${versioned}`), `sw.js PRECACHE_URLS must include ./${versioned}`);
  }

  // #topbarStyleSelect options check
  const selectHtml = extractElementOuterHtmlById(indexHtml, 'topbarStyleSelect');
  assert.ok(selectHtml, 'index.html must contain #topbarStyleSelect');
  assert.ok(selectHtml.includes('value="organic"'), '#topbarStyleSelect must include option "organic"');
  for (const k of ALL_SHOWCASE_WORLDS) {
    assert.ok(selectHtml.includes(`value="${k}"`), `#topbarStyleSelect must include option "${k}"`);
  }

  // #styleSlider max="16" and 17 .style-stop buttons in canonical order
  const sliderHtml = extractElementOuterHtmlById(indexHtml, 'styleSlider');
  assert.ok(sliderHtml, 'index.html must contain #styleSlider');
  assert.match(sliderHtml, /\bmin=["']0["']/, '#styleSlider must have min="0"');
  assert.match(sliderHtml, /\bmax=["']16["']/, '#styleSlider must have max="16"');

  const stopMatches = [...indexHtml.matchAll(/<button\b[^>]*>/gi)]
    .map((m) => m[0])
    .filter((tag) => /\bclass=["'][^"']*\bstyle-stop\b/.test(tag))
    .map((tag) => {
      const attr = /\bdata-style-stop=["']([a-q])["']/.exec(tag);
      assert.ok(attr, `style-stop button missing data-style-stop: ${tag}`);
      return attr[1];
    });
  assert.deepEqual(
    stopMatches,
    ALL_SHOWCASE_WORLDS,
    'index.html .style-stops must contain all 17 stops in canonical order [m..q, a..l]'
  );

  // Zero raw Unicode/emoji crutches in primary toolbar/nav buttons
  const cleanButtonIds = [
    'openChatBtn',
    'themeBtn',
    'settingsBtn',
    'tasksBtn',
    'undoBtn',
    'redoBtn',
    'navSchedule',
    'navAdd',
    'navSettings',
    'autoPlaceAllBtn'
  ];
  const bannedGlyphs = ['✦', '☑', '↶', '↷', '☾', '⚙', '▦'];

  for (const id of cleanButtonIds) {
    const elHtml = extractElementOuterHtmlById(indexHtml, id);
    assert.ok(elHtml, `index.html missing button #${id}`);
    for (const glyph of bannedGlyphs) {
      assert.ok(!elHtml.includes(glyph), `index.html #${id} must not contain raw glyph "${glyph}"`);
    }
  }

  const sparkleBadgeMatch = /<div\b[^>]*\bclass="[^"]*\bsparkle-badge\b[^"]*"[^>]*>([\s\S]*?)<\/div>/i.exec(indexHtml);
  assert.ok(sparkleBadgeMatch, 'index.html missing .sparkle-badge');
  assert.ok(!sparkleBadgeMatch[1].includes('✦'), 'index.html .sparkle-badge must not contain raw "✦"');
});

test('worlds/registry.js + worlds/world-{m,n,o,p}.js register cleanly in vm sandbox', () => {
  const sandboxWindow = {
    WORLD_PLUGINS: {}
  };
  const context = vm.createContext({
    window: sandboxWindow,
    globalThis: sandboxWindow,
    document: {
      head: { appendChild() {} },
      documentElement: { appendChild() {} },
      querySelectorAll() { return []; }
    },
    navigator: { onLine: true }
  });

  vm.runInContext(readWorkspaceFile('worlds/registry.js'), context, { filename: 'worlds/registry.js' });
  assert.equal(typeof sandboxWindow.registerWorldPlugin, 'function', 'registry.js must expose window.registerWorldPlugin');

  for (const k of NEW_WORLDS) {
    vm.runInContext(readWorkspaceFile(`worlds/world-${k}.js`), context, { filename: `worlds/world-${k}.js` });
    const plugin = sandboxWindow.WORLD_PLUGINS[k];
    assert.ok(plugin && typeof plugin === 'object', `world-${k}.js must register window.WORLD_PLUGINS.${k}`);

    const expected = EXPECTED_WORLD_META[k];
    assert.equal(plugin.key, k);
    assert.equal(plugin.label, expected.label);
    assert.equal(plugin.shortLabel, expected.shortLabel);
    assert.equal(typeof plugin.dna, 'string');
    assert.ok(plugin.dna.trim().length > 0, `world-${k}.js dna must be non-empty`);
    assert.equal(plugin.lightBg, expected.lightBg);
    assert.equal(plugin.darkBg, expected.darkBg);
    assert.deepEqual(JSON.parse(JSON.stringify(plugin.dragSpring)), expected.dragSpring);
    assert.equal(typeof plugin.mount, 'function');
    assert.equal(typeof plugin.unmount, 'function');

    // Verify mount/unmount are safe no-ops
    assert.doesNotThrow(() => {
      plugin.mount({});
      plugin.unmount({});
    });
  }
});

test('.event-compact allows .ev-time to shrink/truncate so event titles remain visible in narrow and overlapping columns', () => {
  const stylesCss = stripCssComments(readWorkspaceFile('styles.css'));
  const rules = parseCssRules(stylesCss);

  const compactEventTopRules = rules.filter(
    (r) => r.type === 'style' && r.selector.includes('.event.event-compact .event-top') && !r.selector.includes('>')
  );
  assert.ok(compactEventTopRules.length > 0, 'styles.css must define .event.event-compact .event-top rule');
  const eventTopDecls = compactEventTopRules.flatMap((r) => parseDeclarations(r.body));
  assert.ok(
    eventTopDecls.some((d) => d.prop === 'overflow' && d.value.trim() === 'hidden'),
    '.event.event-compact .event-top must set overflow: hidden so title + badges clip cleanly'
  );

  const compactTimeRules = rules.filter(
    (r) => r.type === 'style' && r.selector.includes('.event.event-compact .ev-time')
  );
  assert.ok(compactTimeRules.length > 0, 'styles.css must define .event.event-compact .ev-time rule');
  const timeDecls = Object.fromEntries(
    compactTimeRules.flatMap((r) => parseDeclarations(r.body)).map((d) => [d.prop, d.value.trim()])
  );

  assert.equal(
    timeDecls['flex-shrink'],
    '1',
    '.event.event-compact .ev-time must use flex-shrink: 1 (not 0, which collapses event title to 0px)'
  );
  assert.equal(timeDecls['min-width'], '0', '.event.event-compact .ev-time must set min-width: 0');
  assert.ok(timeDecls['max-width'], '.event.event-compact .ev-time must cap max-width (e.g. 52%)');
  assert.equal(timeDecls.overflow, 'hidden', '.event.event-compact .ev-time must set overflow: hidden');
  assert.equal(timeDecls['text-overflow'], 'ellipsis', '.event.event-compact .ev-time must set text-overflow: ellipsis');
  assert.equal(timeDecls['white-space'], 'nowrap', '.event.event-compact .ev-time must set white-space: nowrap');

  for (const k of NEW_WORLDS) {
    const worldCss = stripCssComments(readWorkspaceFile(`worlds/world-${k}.css`));
    const worldRules = parseCssRules(worldCss);
    for (const rule of worldRules) {
      if (rule.type !== 'style') continue;
      if (!/\.event\b(?!-)/.test(rule.selector)) continue;
      const decls = parseDeclarations(rule.body);
      const overridesLayout = decls.some((d) => d.prop === 'padding' || d.prop === 'display');
      if (overridesLayout) {
        assert.ok(
          rule.selector.includes(':not(.event-compact)'),
          `worlds/world-${k}.css rule "${rule.selector}" overriding padding/display must scope with :not(.event-compact)`
        );
      }
    }
  }
});

test('Worlds M, P, and Q preserve border-left-color: var(--ev-<cat>-bar) across calendar, floating drag, and agenda events without Light/Dark shorthand resets', () => {
  for (const k of ['m', 'p', 'q']) {
    const relPath = `worlds/world-${k}.css`;
    const rules = parseCssRules(stripCssComments(readWorkspaceFile(relPath)));

    const targetBases = [
      {
        name: 'calendar #scheduleView .event',
        matchSel: (cat) => `body[data-style="${k}"] #scheduleView .event.${cat}`,
        basePattern: new RegExp(`^body(?:\\.dark)?\\[data-style="${k}"\\]\\s+(?:#scheduleView\\s+)?\\.event(?:\\.[a-z-]+)?$`)
      },
      {
        name: 'calendar .day-column .event',
        matchSel: (cat) => `body[data-style="${k}"] .day-column .event.${cat}`,
        basePattern: new RegExp(`^body(?:\\.dark)?\\[data-style="${k}"\\]\\s+(?:\\.day-column\\s+)?\\.event(?:\\.[a-z-]+)?$`)
      },
      {
        name: '.ios-drag-floating',
        matchSel: (cat) => `body[data-style="${k}"] .ios-drag-floating.${cat}`,
        basePattern: new RegExp(`^body(?:\\.dark)?\\[data-style="${k}"\\]\\s+\\.ios-drag-floating(?:\\.[a-z-]+)?$`)
      },
      {
        name: '.agenda-event',
        matchSel: (cat) => `body[data-style="${k}"] .agenda-event.${cat}`,
        basePattern: new RegExp(`^body(?:\\.dark)?\\[data-style="${k}"\\]\\s+\\.agenda-event(?:\\.[a-z-]+)?$`)
      }
    ];

    for (const cat of EVENT_CATEGORIES) {
      const expectedColor = `var(--ev-${cat}-bar)`;

      for (const target of targetBases) {
        const wantedSel = normalizeSelector(target.matchSel(cat));
        let catRuleIdx = -1;
        let catSpec = null;

        rules.forEach((rule, idx) => {
          if (rule.type !== 'style' || rule.mediaQuery !== null) return;
          const parts = splitTopLevelCommas(rule.selector).map(normalizeSelector);
          if (!parts.includes(wantedSel)) return;
          const decls = parseDeclarations(rule.body);
          if (decls.some((d) => d.prop === 'border-left-color' && d.value.trim() === expectedColor)) {
            catRuleIdx = idx;
            catSpec = selectorSpecificity(wantedSel);
          }
        });

        assert.notEqual(
          catRuleIdx,
          -1,
          `${relPath} must define "${wantedSel}" with border-left-color: ${expectedColor}`
        );

        // Verify no Light or Dark base rule overrides border-left-color via border/border-color/border-left shorthands
        // at higher specificity or equal specificity later in source order.
        rules.forEach((rule, idx) => {
          if (rule.type !== 'style') return;
          const decls = parseDeclarations(rule.body);
          const resetsLeftColor = decls.some((d) => {
            if (d.prop === 'border' || d.prop === 'border-color' || d.prop === 'border-left') {
              return true;
            }
            if (d.prop === 'border-left-color' && d.value.trim() !== expectedColor) {
              return true;
            }
            return false;
          });
          if (!resetsLeftColor) return;

          const parts = splitTopLevelCommas(rule.selector).map(normalizeSelector);
          for (const part of parts) {
            if (part.includes(':hover') || part.includes('.drag-origin')) continue;
            if (!target.basePattern.test(part)) continue;
            const otherCat = EVENT_CATEGORIES.find((c) => part.endsWith(`.${c}`));
            if (otherCat && otherCat !== cat) continue;

            const partSpec = selectorSpecificity(part);
            const specCmp = cmpSpec(partSpec, catSpec);
            const overridesCat = specCmp > 0 || (specCmp === 0 && idx > catRuleIdx);
            assert.equal(
              overridesCat,
              false,
              `${relPath} rule "${part}" must not reset border-left-color for ${target.name}.${cat}`
            );
          }
        });
      }
    }
  }
});

/* ==========================================================================
   4. Gate 2 Regression Locks (Hover Cascade, Mini-Calendar, Ghost Border, Compact Fallback)
   ========================================================================== */

test('Worlds M–P :hover rules setting background never override active/today/selected controls', () => {
  const guardedControls = [
    { baseClass: '.filter-pill', stateClass: '.active' },
    { baseClass: '.style-original-btn', stateClass: '.active' },
    { baseClass: '.mini-day-btn', stateClass: '.is-today' },
    { baseClass: '.rail-cat-btn', stateClass: '.active' },
    { baseClass: '.seg-btn', stateClass: '.active' },
    { baseClass: '.strip-day-btn', stateClass: '.selected' },
    { baseClass: '.day-pill-btn', stateClass: '.active' }
  ];

  for (const k of NEW_WORLDS) {
    const relPath = `worlds/world-${k}.css`;
    const rules = parseCssRules(stripCssComments(readWorkspaceFile(relPath)));

    rules.forEach((rule, ruleIdx) => {
      if (rule.type !== 'style') return;
      const decls = parseDeclarations(rule.body);
      const setsBg = decls.some((d) => /^(?:background|background-color)$/i.test(d.prop));
      if (!setsBg) return;

      const setsPrimaryInk = decls.some(
        (d) => d.prop.toLowerCase() === 'color' && d.value.replace(/\s*!important\s*$/i, '').trim() === 'var(--btn-primary-ink)'
      );
      if (setsPrimaryInk) return;

      const parts = splitTopLevelCommas(rule.selector).map(normalizeSelector);
      for (const part of parts) {
        const subject = getSelectorSubject(part);
        const subjectWithoutNot = subject.replace(/:not\([^)]*\)/g, '');
        if (!/:hover\b/.test(subjectWithoutNot)) continue;

        for (const { baseClass, stateClass } of guardedControls) {
          const baseRe = classTokenRe(baseClass);
          if (!baseRe.test(subjectWithoutNot)) continue;

          if (excludesClassInNot(subject, stateClass)) continue;

          const hoverIsDark = /^body\.dark\[/.test(part);
          const hoverSpec = selectorSpecificity(part);
          const stateRe = classTokenRe(stateClass);

          const overriddenByLaterActiveRule = rules.some((otherRule, otherIdx) => {
            if (otherRule.type !== 'style' || otherIdx <= ruleIdx) return false;
            if (otherRule.mediaQuery !== null && otherRule.mediaQuery !== rule.mediaQuery) return false;
            const otherDecls = parseDeclarations(otherRule.body);
            if (!otherDecls.some((d) => /^(?:background|background-color)$/i.test(d.prop))) return false;

            const otherParts = splitTopLevelCommas(otherRule.selector).map(normalizeSelector);
            return otherParts.some((otherPart) => {
              const otherIsDark = /^body\.dark\[/.test(otherPart);
              if (hoverIsDark && !otherIsDark) return false;
              const otherSubject = getSelectorSubject(otherPart).replace(/:not\([^)]*\)/g, '');
              if (/:hover\b/.test(otherSubject)) return false;
              if (!baseRe.test(otherSubject) || !stateRe.test(otherSubject)) return false;
              return cmpSpec(hoverSpec, selectorSpecificity(otherPart)) <= 0;
            });
          });

          assert.ok(
            overriddenByLaterActiveRule,
            `${relPath} :hover selector "${part}" sets background without excluding ${stateClass} or preceding ${baseClass}${stateClass} at <= specificity`
          );
        }
      }
    });
  }
});

test('Worlds M–P .mini-day-btn.in-week rules never override .mini-day-btn.is-today', () => {
  const miniDayRe = classTokenRe('.mini-day-btn');
  const inWeekRe = classTokenRe('.in-week');
  const isTodayRe = classTokenRe('.is-today');

  for (const k of NEW_WORLDS) {
    const relPath = `worlds/world-${k}.css`;
    const rules = parseCssRules(stripCssComments(readWorkspaceFile(relPath)));

    const isTodayOccurrences = [];
    rules.forEach((rule, idx) => {
      if (rule.type !== 'style') return;
      const parts = splitTopLevelCommas(rule.selector).map(normalizeSelector);
      for (const part of parts) {
        const subject = getSelectorSubject(part).replace(/:not\([^)]*\)/g, '');
        if (miniDayRe.test(subject) && isTodayRe.test(subject) && !/:hover\b/.test(subject)) {
          isTodayOccurrences.push({
            idx,
            isDark: /^body\.dark\[/.test(part),
            spec: selectorSpecificity(part),
            mediaQuery: rule.mediaQuery
          });
        }
      }
    });

    assert.ok(isTodayOccurrences.length > 0, `${relPath} must define .mini-day-btn.is-today`);

    rules.forEach((rule, idx) => {
      if (rule.type !== 'style') return;
      const parts = splitTopLevelCommas(rule.selector).map(normalizeSelector);
      for (const part of parts) {
        const subject = getSelectorSubject(part);
        const subjectWithoutNot = subject.replace(/:not\([^)]*\)/g, '');
        if (!miniDayRe.test(subjectWithoutNot) || !inWeekRe.test(subjectWithoutNot)) continue;
        if (excludesClassInNot(subject, '.is-today')) continue;

        const inWeekIsDark = /^body\.dark\[/.test(part);
        const inWeekSpec = selectorSpecificity(part);
        const precededTodaySafely = isTodayOccurrences.some(
          (t) =>
            t.idx > idx &&
            (t.mediaQuery === null || t.mediaQuery === rule.mediaQuery) &&
            (!inWeekIsDark || t.isDark) &&
            cmpSpec(inWeekSpec, t.spec) <= 0
        );

        assert.ok(
          precededTodaySafely,
          `${relPath} selector "${part}" must exclude :not(.is-today) or precede .mini-day-btn.is-today at <= specificity`
        );
      }
    });
  }
});

test('Worlds M–P preserve dashed border on .event-ghost preview blocks against solid .event rules', () => {
  const borderStylePropRe = /^(?:border|border-style|border-right|border-bottom|border-right-style|border-bottom-style)$/i;
  const eventGhostRe = classTokenRe('.event-ghost');
  const eventRe = classTokenRe('.event');
  const dragOriginRe = classTokenRe('.drag-origin');

  for (const k of NEW_WORLDS) {
    const relPath = `worlds/world-${k}.css`;
    const rules = parseCssRules(stripCssComments(readWorkspaceFile(relPath)));

    const ghostRules = [];
    rules.forEach((rule, idx) => {
      if (rule.type !== 'style' || rule.mediaQuery !== null) return;
      const decls = parseDeclarations(rule.body);
      const hasDashedBorder = decls.some(
        (d) => /^(?:border|border-style|border-top|border-right|border-bottom|border-left|border-top-style|border-right-style|border-bottom-style)$/i.test(d.prop) && /\bdashed\b/i.test(d.value)
      );
      if (!hasDashedBorder) return;

      const parts = splitTopLevelCommas(rule.selector).map(normalizeSelector);
      for (const part of parts) {
        const subject = getSelectorSubject(part).replace(/:not\([^)]*\)/g, '');
        if (!eventGhostRe.test(subject)) continue;
        ghostRules.push({
          idx,
          part,
          isDark: /^body\.dark\[/.test(part),
          hasScheduleScope: part.includes('#scheduleView') || part.includes('.day-column'),
          hasEventClass: eventRe.test(subject),
          spec: selectorSpecificity(part)
        });
      }
    });

    assert.ok(
      ghostRules.some((g) => g.hasScheduleScope && g.hasEventClass),
      `${relPath} must define high-specificity #scheduleView / .day-column .event.event-ghost rule with a dashed border`
    );

    // Ensure no solid .event rule overrides the dashed border on .event.event-ghost in light or dark mode
    rules.forEach((rule, idx) => {
      if (rule.type !== 'style' || rule.mediaQuery !== null) return;
      const decls = parseDeclarations(rule.body);
      const setsSolidBorder = decls.some(
        (d) => borderStylePropRe.test(d.prop) && /\bsolid\b/i.test(d.value) && !/\bdashed\b/i.test(d.value)
      );
      if (!setsSolidBorder) return;

      const parts = splitTopLevelCommas(rule.selector).map(normalizeSelector);
      for (const part of parts) {
        if (part.includes('.ios-drag-floating') || part.includes('.agenda-event')) continue;
        const subject = getSelectorSubject(part);
        if (excludesClassInNot(subject, '.event-ghost')) continue;
        const subjectWithoutNot = subject.replace(/:not\([^)]*\)/g, '');
        if (!eventRe.test(subjectWithoutNot)) continue;
        if (eventGhostRe.test(subjectWithoutNot) || dragOriginRe.test(subjectWithoutNot)) continue;
        if (/:hover\b/.test(subjectWithoutNot)) continue;

        const solidIsDark = /^body\.dark\[/.test(part);
        const solidSpec = selectorSpecificity(part);
        const beatenByGhost = ghostRules.some((g) => {
          if (solidIsDark && !g.isDark) return false;
          const cmp = cmpSpec(g.spec, solidSpec);
          return cmp > 0 || (cmp === 0 && g.idx > idx);
        });

        assert.ok(
          beatenByGhost,
          `${relPath} solid event rule "${part}" must exclude :not(.event-ghost) or be overridden by a higher-specificity/later dashed .event-ghost rule`
        );
      }
    });
  }
});

test('styles.css provides container-query fallback on .event.event-compact so <= 30m titles never collapse on narrow cards', () => {
  const stylesCss = stripCssComments(readWorkspaceFile('styles.css'));
  const rules = parseCssRules(stylesCss);

  const compactCardRules = rules.filter((r) => {
    if (r.type !== 'style' || r.mediaQuery !== null) return false;
    return splitTopLevelCommas(r.selector)
      .map(normalizeSelector)
      .some((part) => /\.event\.event-compact$/.test(getSelectorSubject(part)));
  });
  assert.ok(compactCardRules.length > 0, 'styles.css must define .event.event-compact rule');
  const compactCardDecls = compactCardRules.flatMap((r) => parseDeclarations(r.body));
  assert.ok(
    compactCardDecls.some((d) => d.prop === 'container-type' && d.value.trim() === 'inline-size'),
    'styles.css .event.event-compact must set container-type: inline-size'
  );

  const compactTopRules = rules.filter((r) => {
    if (r.type !== 'style' || r.mediaQuery !== null) return false;
    return splitTopLevelCommas(r.selector)
      .map(normalizeSelector)
      .some((part) => part.includes('.event.event-compact') && getSelectorSubject(part) === '.event-top');
  });
  assert.ok(compactTopRules.length > 0, 'styles.css must define .event.event-compact .event-top rule');
  const compactTopDecls = compactTopRules.flatMap((r) => parseDeclarations(r.body));
  const flexDecl = compactTopDecls.find((d) => d.prop === 'flex');
  assert.ok(flexDecl, 'styles.css .event.event-compact .event-top must set flex priority');
  assert.match(
    flexDecl.value.trim(),
    /^[1-9]\d*\s+\d+\s+[1-9]\d*(?:\.\d+)?%$/,
    `.event.event-compact .event-top flex must prioritize title container with non-zero grow & basis (found "${flexDecl.value}")`
  );

  const containerAtRules = rules.filter(
    (r) => r.type === 'at' && /^@container\b/i.test(r.header) && /\bmax-width\s*:/i.test(r.header)
  );
  assert.ok(containerAtRules.length > 0, 'styles.css must define a @container (max-width: ...) rule for narrow compact cards');

  const containerChildRules = containerAtRules.flatMap((at) => parseCssRules(at.body, at.header));
  const narrowTimeHidden = containerChildRules.some((r) => {
    if (r.type !== 'style') return false;
    const targetsTime = splitTopLevelCommas(r.selector)
      .map(normalizeSelector)
      .some((part) => part.includes('.event.event-compact') && getSelectorSubject(part) === '.ev-time');
    if (!targetsTime) return false;
    return parseDeclarations(r.body).some((d) => d.prop === 'display' && d.value.trim() === 'none');
  });
  assert.ok(
    narrowTimeHidden,
    'styles.css @container (max-width: ...) must hide .event.event-compact .ev-time with display: none'
  );

  const narrowTopExpanded = containerChildRules.some((r) => {
    if (r.type !== 'style') return false;
    const targetsTop = splitTopLevelCommas(r.selector)
      .map(normalizeSelector)
      .some((part) => part.includes('.event.event-compact') && getSelectorSubject(part) === '.event-top');
    if (!targetsTop) return false;
    return parseDeclarations(r.body).some((d) => d.prop === 'flex' && /\b100%/.test(d.value));
  });
  assert.ok(
    narrowTopExpanded,
    'styles.css @container (max-width: ...) must expand .event.event-compact .event-top to 100% flex basis'
  );
});

/* ==========================================================================
   5. Frozen File Integrity Check
   ========================================================================== */

test('Frozen core engine, API, legacy worlds (e–l), and existing test files are unmodified', () => {
  const diffFiles = execFileSync('git', ['diff', '--name-only'], { cwd: ROOT, encoding: 'utf8' })
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);

  const cachedFiles = execFileSync('git', ['diff', '--cached', '--name-only'], { cwd: ROOT, encoding: 'utf8' })
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);

  const porcelainFiles = execFileSync('git', ['status', '--porcelain'], { cwd: ROOT, encoding: 'utf8' })
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => line.slice(3).trim().replace(/^"|"$/g, ''));

  const touched = new Set([...diffFiles, ...cachedFiles, ...porcelainFiles]);

  for (const relPath of touched) {
    const normalized = relPath.replace(/\\/g, '/');
    const isFrozen =
      FROZEN_EXACT_FILES.has(normalized) ||
      normalized.startsWith('functions/') ||
      normalized.startsWith('api/') ||
      /^worlds\/world-[e-l]\./.test(normalized);

    assert.equal(isFrozen, false, `Frozen file must not be modified: ${normalized}`);
  }
});
