import {
  CATEGORY_TO_COLOR,
  COLOR_TO_CATEGORY,
  VALID_COLORS as SWATCH_COLORS,
  addDaysIso,
  detectConflicts,
  doesEventOccurOnDate,
  expandEventsForWeek,
  findOpenSlots,
  getDateForDayInWeek,
  getDisplayDayOrder as engineDisplayDayOrder,
  getMondayIndex,
  getStartOfWeek,
  isValidIsoDate,
  normalizeEventRecord,
  parseIsoDate,
  snap15,
  toIsoDate
} from './calendar-engine.mjs';
import { parseIcsText, serializeIcsEvents } from './ics-codec.mjs';
import { matchEventsForDeleteCommand, parseDeleteCommand, parsePlannerCommand } from './parser.mjs';
import { createPlannerStorage } from './idb-store.mjs';

/* ==========================================================================
   Smart Week Planner — 15-Min Drag/Resize & AI Chat Terminal
   ========================================================================== */

const STORAGE_EVENTS = 'smart-planner-events';
const STORAGE_SETTINGS = 'smart-planner-settings';
const STORAGE_TASKS = 'smart-planner-tasks';
const STORAGE_NOTIFIED = 'smart-planner-notified';
const STORAGE_GUEST = 'smart-planner-guest';
const STORAGE_SYNC_USER = 'smart-planner-sync-user';
const STORAGE_SYNC_VERSION = 'smart-planner-sync-version';
const STORAGE_SYNC_DIRTY = 'smart-planner-sync-dirty';
const STORAGE_GUEST_EDITS = 'smart-planner-guest-edits';
const STORAGE_GUEST_BANNER_DISMISSED = 'smart-planner-guest-banner-dismissed';
const plannerStorage = createPlannerStorage();
const HOUR_HEIGHT = 56; // 14px per 15-minute increment
let suppressCloudSync = false;
let activeParseController = null;
let activeParseTimer = null;
let activeParseStartedAt = 0;
const loadedThemeFontKeys = new Set();

const THEME_FONT_STYLESHEETS = {
  n: 'https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500;600;700&display=swap',
  o: 'https://fonts.googleapis.com/css2?family=DM+Sans:wght@400..700&family=Newsreader:ital,opsz,wght@0,6..72,400..700;1,6..72,400..600&display=swap',
  q: 'https://fonts.googleapis.com/css2?family=Bodoni+Moda:opsz,wght@6..96,400..700&family=Jost:wght@300;400;500;600;700&display=swap',
  a: 'https://fonts.googleapis.com/css2?family=Chakra+Petch:wght@500;600;700&family=JetBrains+Mono:wght@400;500;600;700&family=Orbitron:wght@600;700;800&display=swap',
  b: 'https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;500;600;700&family=Space+Grotesk:wght@500;600;700&family=Syne:wght@700;800&display=swap',
  c: 'https://fonts.googleapis.com/css2?family=Chakra+Petch:wght@500;600;700&family=JetBrains+Mono:wght@400;500;600;700&display=swap',
  d: 'https://fonts.googleapis.com/css2?family=Cormorant+Garamond:ital,wght@0,600;0,700;1,600&family=Outfit:wght@400;500;600;700&display=swap',
  e: 'https://fonts.googleapis.com/css2?family=Archivo+Black&family=Bricolage+Grotesque:wght@400;500;600;700&family=Share+Tech+Mono&display=swap',
  f: 'https://fonts.googleapis.com/css2?family=Bungee+Shade&family=Sora:wght@400;500;600;700&family=Syne+Mono&display=swap',
  g: 'https://fonts.googleapis.com/css2?family=DM+Mono:wght@400;500&family=Shippori+Mincho:wght@600;700;800&family=Zen+Maru+Gothic:wght@400;500;700&display=swap',
  h: 'https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500;600;700&family=Silkscreen:wght@400;700&display=swap',
  i: 'https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;500;600;700&family=Newsreader:ital,opsz,wght@0,6..72,400..700;1,6..72,400..600&family=Plus+Jakarta+Sans:wght@300;400;500;600;700&display=swap',
  j: 'https://fonts.googleapis.com/css2?family=Geist+Mono:wght@400..700&family=Geist:wght@300..700&family=JetBrains+Mono:wght@400;500;600;700&display=swap',
  k: 'https://fonts.googleapis.com/css2?family=DM+Sans:wght@400..700&family=JetBrains+Mono:wght@400;500;600;700&family=Space+Grotesk:wght@500;600;700&display=swap',
  l: 'https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;500;600;700&family=Plus+Jakarta+Sans:wght@300;400;500;600;700&display=swap'
};

function ensureThemeFontsLoaded(styleKey) {
  const href = THEME_FONT_STYLESHEETS[styleKey];
  if (!href || loadedThemeFontKeys.has(styleKey) || typeof document === 'undefined') return;
  loadedThemeFontKeys.add(styleKey);
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = href;
  link.dataset.themeFont = styleKey;
  document.head.appendChild(link);
}

const DAYS = [
  { index: 0, short: 'MON', pill: 'Mo', full: 'Monday' },
  { index: 1, short: 'TUE', pill: 'Tu', full: 'Tuesday' },
  { index: 2, short: 'WED', pill: 'We', full: 'Wednesday' },
  { index: 3, short: 'THU', pill: 'Th', full: 'Thursday' },
  { index: 4, short: 'FRI', pill: 'Fr', full: 'Friday' },
  { index: 5, short: 'SAT', pill: 'Sa', full: 'Saturday' },
  { index: 6, short: 'SUN', pill: 'Su', full: 'Sunday' }
];

const CATEGORIES = [
  { id: 'all', label: 'All', color: 'mint', dot: '#216351' },
  { id: 'classes', label: 'Classes', color: 'lilac', dot: '#8568bd' },
  { id: 'study', label: 'Study', color: 'mint', dot: '#2d8a6e' },
  { id: 'work', label: 'Work', color: 'peach', dot: '#d98254' },
  { id: 'exercise', label: 'Exercise', color: 'blue', dot: '#558cc2' },
  { id: 'appointments', label: 'Appointments', color: 'rose', dot: '#c9627e' },
  { id: 'personal', label: 'Personal', color: 'slate', dot: '#6c837c' }
];

const BASE_WORLD_META = {
  m: {
    key: 'm',
    label: 'M · Cron Precision',
    shortLabel: 'M · Cron',
    dna: 'Cron / Linear Instrument · 5% Hairline Grid · Inter Tabular · Single Ember',
    lightBg: '#f7f7f6',
    darkBg: '#0b0c0e',
    dragSpring: { stiffness: 920, damping: 60, liftScale: 1.015, maxTilt: 0, tiltFactor: 0, settleMs: 140 }
  },
  n: {
    key: 'n',
    label: 'N · Braun / Rams Grid',
    shortLabel: 'N · Braun',
    dna: 'Dieter Rams · Ulm Functionalism · Zero Shadow · IBM Plex Mono',
    lightBg: '#f2f0ec',
    darkBg: '#161514',
    dragSpring: { stiffness: 1000, damping: 66, liftScale: 1.01, maxTilt: 0, tiltFactor: 0, settleMs: 120 }
  },
  o: {
    key: 'o',
    label: 'O · Paper & Ink Folio',
    shortLabel: 'O · Folio',
    dna: 'Hobonichi / Things 3 · Tomoe Paper · Newsreader & DM Sans · Quiet Ink',
    lightBg: '#f6f3ec',
    darkBg: '#16171b',
    dragSpring: { stiffness: 520, damping: 38, liftScale: 1.02, maxTilt: 0.6, tiltFactor: 0.0012, settleMs: 190 }
  },
  p: {
    key: 'p',
    label: 'P · Cupertino Native',
    shortLabel: 'P · Native',
    dna: 'macOS Sequoia / Apple HIG · Native SF Stack · Borderless Toolbar · Specular Pills',
    lightBg: '#f5f5f7',
    darkBg: '#1c1c1e',
    dragSpring: { stiffness: 720, damping: 46, liftScale: 1.02, maxTilt: 0, tiltFactor: 0, settleMs: 160 }
  },
  q: {
    key: 'q',
    label: 'Q · Atelier Teal',
    shortLabel: 'Q · Atelier',
    dna: 'UI/UX Pro Max · Flat Teal #0F766E · Bodoni Moda & Jost · Zero Shadow',
    lightBg: '#f0fdfa',
    darkBg: '#081617',
    dragSpring: { stiffness: 860, damping: 54, liftScale: 1.015, maxTilt: 0, tiltFactor: 0, settleMs: 150 }
  },
  e: { key: 'e', label: 'E · Solari Terminal', dna: 'Split-Flap Departure Board · Swiss Clockwork · Bricolage · Mechanical Detent', lightBg: '#efeae0', darkBg: '#111214' },
  f: { key: 'f', label: 'F · Liquid Chrome', dna: 'Iridescent Mercury Shader · Titanium Capsule · Bungee Shade · Surface Tension', lightBg: '#e8ecf2', darkBg: '#090a0f' },
  g: { key: 'g', label: 'G · Kintsugi Ink', dna: 'Sumi-e Wash & Gold Veins · Asymmetric Folio · Shippori Mincho · Calligraphy Silk', lightBg: '#f7f3eb', darkBg: '#121110' },
  h: { key: 'h', label: 'H · Vector CRT', dna: 'Zdog Gyroscope & Oscilloscope · Tektronix Bezel · Silkscreen · Beam Lock', lightBg: '#f5f0dc', darkBg: '#040b06' },
  i: {
    key: 'i',
    label: 'I · Claude Editorial',
    shortLabel: 'I · Claude',
    dna: 'Warm Parchment & Terracotta · Newsreader Serif · Starburst Ink-Wash · Literary Poise',
    lightBg: '#faf9f5',
    darkBg: '#141413',
    dragSpring: { stiffness: 420, damping: 30, liftScale: 1.03, maxTilt: 1.2, tiltFactor: 0.002, settleMs: 280 }
  },
  j: {
    key: 'j',
    label: 'J · Vercel Geist',
    shortLabel: 'J · Vercel',
    dna: 'Monochrome Blueprint Grid · Geist + Mono · Crosshair Packet Beams · Surgical Snap',
    lightBg: '#ffffff',
    darkBg: '#000000',
    dragSpring: { stiffness: 980, damping: 58, liftScale: 1.02, maxTilt: 0, tiltFactor: 0, settleMs: 150 }
  },
  k: {
    key: 'k',
    label: 'K · Figma Canvas',
    shortLabel: 'K · Figma',
    dna: 'Pastel Story Blocks · Multiplayer Bezier Cursors · Magenta Smart Guides · Elastic Vector',
    lightBg: '#ffffff',
    darkBg: '#1e1e1e',
    dragSpring: { stiffness: 480, damping: 24, liftScale: 1.05, maxTilt: 2.2, tiltFactor: 0.0024, settleMs: 310 }
  },
  l: {
    key: 'l',
    label: 'L · Stripe Mesh',
    shortLabel: 'L · Stripe',
    dna: 'Diagonal Blurple Mesh Shader · Financial Telemetry · Plus Jakarta Light · Fluid Lift',
    lightBg: '#f6f9fc',
    darkBg: '#071426',
    dragSpring: { stiffness: 540, damping: 34, liftScale: 1.035, maxTilt: 1.5, tiltFactor: 0.0022, settleMs: 260 }
  }
};

function resolveWorldStyleMeta(key) {
  const base = BASE_WORLD_META[key];
  const plugin = typeof window !== 'undefined' ? window.WORLD_PLUGINS?.[key] : null;
  return {
    key,
    label: plugin?.label || base.label,
    ...(plugin?.shortLabel || base.shortLabel ? { shortLabel: plugin?.shortLabel || base.shortLabel } : {}),
    dna: plugin?.dna || base.dna,
    lightBg: plugin?.lightBg || base.lightBg,
    darkBg: plugin?.darkBg || base.darkBg
  };
}

const UI_STYLES = [
  resolveWorldStyleMeta('m'),
  resolveWorldStyleMeta('n'),
  resolveWorldStyleMeta('o'),
  resolveWorldStyleMeta('p'),
  resolveWorldStyleMeta('q'),
  { key: 'a', label: 'A · Astral HUD', dna: 'Starfield Astrolabe · Octagonal Sci-Fi HUD · Orbitron · Zero-G Lock', lightBg: '#eaf1fb', darkBg: '#040711' },
  { key: 'b', label: 'B · Punk Zine', dna: 'Kinetic Marquee · Acid Risograph · Hard Ink Stamps · Sticker Slap', lightBg: '#fffdf2', darkBg: '#0b0b0d' },
  { key: 'c', label: 'C · OP-1 Synth', dna: 'CNC Aluminum Chassis · Left OLED Sequencer · 3D Keycaps · Detent Click', lightBg: '#c6cbc4', darkBg: '#0b0c0e' },
  { key: 'd', label: 'D · Biolume Dream', dna: 'Living Aurora Silk & Spores · Leaf Sea-Glass · Cormorant · Fluid Buoyancy', lightBg: '#eef6f0', darkBg: '#030f14' },
  resolveWorldStyleMeta('e'),
  resolveWorldStyleMeta('f'),
  resolveWorldStyleMeta('g'),
  resolveWorldStyleMeta('h'),
  resolveWorldStyleMeta('i'),
  resolveWorldStyleMeta('j'),
  resolveWorldStyleMeta('k'),
  resolveWorldStyleMeta('l')
];

const VALID_UI_STYLES = new Set(['organic', 'a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l', 'm', 'n', 'o', 'p', 'q']);

function getDragSpringProfile() {
  const styleKey = state.settings.uiStyle;
  const pluginSpring = typeof window !== 'undefined' ? window.WORLD_PLUGINS?.[styleKey]?.dragSpring : null;
  if (pluginSpring && typeof pluginSpring === 'object') {
    return pluginSpring;
  }
  const baseSpring = BASE_WORLD_META[styleKey]?.dragSpring;
  if (baseSpring && typeof baseSpring === 'object') {
    return baseSpring;
  }
  switch (styleKey) {
    case 'a':
      return { stiffness: 640, damping: 36, liftScale: 1.04, maxTilt: 1.4, tiltFactor: 0.002, settleMs: 240 };
    case 'b':
      return { stiffness: 430, damping: 18, liftScale: 1.075, maxTilt: 4.2, tiltFactor: 0.0038, settleMs: 340 };
    case 'c':
      return { stiffness: 1050, damping: 64, liftScale: 1.015, maxTilt: 0, tiltFactor: 0, settleMs: 140 };
    case 'd':
      return { stiffness: 300, damping: 22, liftScale: 1.055, maxTilt: 2.8, tiltFactor: 0.0028, settleMs: 380 };
    default:
      return { stiffness: 560, damping: 38, liftScale: 1.038, maxTilt: 1.8, tiltFactor: 0.0022, settleMs: 280 };
  }
}

const DEFAULT_SETTINGS = {
  name: 'Alex',
  initials: 'AM',
  theme: 'system', // 'system' | 'light' | 'dark'
  uiStyle: 'm', // 'm'..'p' | 'a'..'l' | 'organic'
  styleBarCollapsed: true,
  timeFormat: '12h', // '12h' | '24h'
  weekStart: 'mon', // 'mon' | 'sun'
  startHour: 8,
  endHour: 20,
  aiModel: 'auto'
};

const UI_ICONS = {
  sun: '<svg class="ui-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="8" r="3"/><path d="M8 1.5v1.5M8 13v1.5M1.5 8H3M13 8h1.5M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M12.6 3.4l-1.1 1.1M4.5 11.5l-1.1 1.1"/></svg>',
  moon: '<svg class="ui-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13.2 9.6A5.5 5.5 0 0 1 6.4 2.8a5.5 5.5 0 1 0 6.8 6.8Z"/></svg>',
  repeat: '<svg class="ui-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12.5 5.5H5a2.5 2.5 0 0 0-2.5 2.5v.5"/><path d="m10.5 3.5 2 2-2 2"/><path d="M3.5 10.5H11a2.5 2.5 0 0 0 2.5-2.5v-.5"/><path d="m5.5 12.5-2-2 2-2"/></svg>',
  bell: '<svg class="ui-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.5 7a3.5 3.5 0 0 1 7 0c0 3 1.2 4 1.5 4.5H3c.3-.5 1.5-1.5 1.5-4.5Z"/><path d="M6.8 13a1.3 1.3 0 0 0 2.4 0"/></svg>',
  calendar: '<svg class="ui-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2.5" y="3" width="11" height="10.5" rx="2"/><path d="M2.5 6.5h11M5.5 1.8v2.2M10.5 1.8v2.2"/></svg>',
  assistant: '<svg class="ui-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2.5" y="2.5" width="11" height="11" rx="2.5"/><path d="M5.5 6.5h5M5.5 9.5h3.5"/></svg>',
  autoplace: '<svg class="ui-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2.5" y="3" width="11" height="10.5" rx="2"/><path d="M2.5 6.5h11M8 8.5v3M6.5 10h3"/></svg>'
};

function createSampleEvents(refDate = new Date(), weekStartPref = DEFAULT_SETTINGS.weekStart) {
  const baseSamples = [
    { id: 'ev-1', title: 'Math class', day: 0, start: 9, duration: 1.25, color: 'lilac', category: 'classes', repeat: 'Weekly', location: 'Hall B · Room 204', notes: '' },
    { id: 'ev-2', title: 'Team project', day: 1, start: 13.5, duration: 1.5, color: 'peach', category: 'work', repeat: 'Weekly', location: 'Library Pod 3', notes: '' },
    { id: 'ev-3', title: 'Chemistry lab', day: 2, start: 14, duration: 2, color: 'lilac', category: 'classes', repeat: 'Weekly', location: 'Science Wing 110', notes: '' },
    { id: 'ev-4', title: 'Gym', day: 3, start: 17.5, duration: 1, color: 'blue', category: 'exercise', repeat: 'Weekly', location: 'Campus Rec', notes: '' },
    { id: 'ev-5', title: 'Study session', day: 4, start: 16, duration: 1.5, color: 'mint', category: 'study', repeat: 'Once', location: 'Quiet Desk', notes: '' }
  ];
  return baseSamples.map((ev, i) => normalizeEventRecord(ev, i, refDate, weekStartPref));
}

function createTemplateEvents(templateName, refDate = new Date(), weekStartPref = DEFAULT_SETTINGS.weekStart) {
  const key = String(templateName || '').trim().toLowerCase();
  if (key === 'student' || key === 'sample') {
    return createSampleEvents(refDate, weekStartPref);
  }
  if (key === 'work') {
    const workSamples = [
      { id: 'tpl-w1', title: 'Daily standup', day: 0, start: 9.5, duration: 0.5, color: 'peach', category: 'work', repeat: 'Weekdays', location: '', notes: '' },
      { id: 'tpl-w2', title: 'Deep work block', day: 0, start: 10.5, duration: 2, color: 'mint', category: 'work', repeat: 'Weekdays', location: 'Focus mode', notes: '' },
      { id: 'tpl-w3', title: '1:1 Sync', day: 1, start: 14, duration: 0.75, color: 'rose', category: 'appointments', repeat: 'Weekly', location: '', notes: '' },
      { id: 'tpl-w4', title: 'Workout', day: 2, start: 18, duration: 1, color: 'blue', category: 'exercise', repeat: 'Weekly', location: 'Gym', notes: '' },
      { id: 'tpl-w5', title: 'Weekly review & plan', day: 4, start: 15.5, duration: 1, color: 'lilac', category: 'personal', repeat: 'Weekly', location: '', notes: '' }
    ];
    return workSamples.map((ev, i) => normalizeEventRecord(ev, i, refDate, weekStartPref));
  }
  if (key === 'minimal') {
    const minimalSamples = [
      { id: 'tpl-m1', title: 'Morning focus', day: 0, start: 9, duration: 1.5, color: 'mint', category: 'study', repeat: 'Once', location: '', notes: '' },
      { id: 'tpl-m2', title: 'Afternoon block', day: 2, start: 14, duration: 1, color: 'peach', category: 'work', repeat: 'Once', location: '', notes: '' }
    ];
    return minimalSamples.map((ev, i) => normalizeEventRecord(ev, i, refDate, weekStartPref));
  }
  if (key === 'empty' || key === 'blank') {
    return [];
  }
  return null;
}

/* ==========================================================================
   Persistence & Migration
   ========================================================================== */

function loadSettings() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_SETTINGS) || 'null');
    const merged = { ...DEFAULT_SETTINGS, ...(raw && typeof raw === 'object' ? raw : {}) };
    if (!VALID_UI_STYLES.has(merged.uiStyle)) {
      merged.uiStyle = DEFAULT_SETTINGS.uiStyle;
    }
    if (typeof merged.aiModel !== 'string' || !merged.aiModel.trim()) {
      merged.aiModel = DEFAULT_SETTINGS.aiModel;
    }
    return merged;
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

function saveSettings() {
  localStorage.setItem(STORAGE_SETTINGS, JSON.stringify(state.settings));
  plannerStorage.writeKey('settings', state.settings).catch(() => {});
  if (!suppressCloudSync) scheduleCloudSync();
}

function makeId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `ev-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function loadEvents(settingsObj = DEFAULT_SETTINGS) {
  const refWeek = getStartOfWeek(new Date(), settingsObj.weekStart);
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_EVENTS) || 'null');
    if (!Array.isArray(raw)) return createSampleEvents(refWeek, settingsObj.weekStart);
    return raw.map((ev, i) => normalizeEventRecord(ev, i, refWeek, settingsObj.weekStart));
  } catch {
    return createSampleEvents(refWeek, settingsObj.weekStart);
  }
}

function normalizeTaskRecord(t, i = 0) {
  const done = Boolean(t?.done);
  const scheduledEventId = t?.scheduledEventId || null;
  const rawStatus = typeof t?.status === 'string' ? t.status : '';
  const status = ['backlog', 'scheduled', 'done'].includes(rawStatus)
    ? (done ? 'done' : rawStatus)
    : (done ? 'done' : (scheduledEventId ? 'scheduled' : 'backlog'));
  return {
    id: String(t?.id || `task-${i}-${Date.now()}`),
    title: String(t?.title || 'Untitled task'),
    durationMinutes: Number(t?.durationMinutes) || 60,
    category: CATEGORY_TO_COLOR[t?.category] ? t.category : 'study',
    done,
    status,
    scheduledEventId
  };
}

function loadTasks() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_TASKS) || '[]');
    if (!Array.isArray(raw)) return [];
    return raw.map((t, i) => normalizeTaskRecord(t, i));
  } catch {
    return [];
  }
}

function recordGuestEdit() {
  if (state.auth?.user || suppressCloudSync) return;
  const cur = Number(safeStorageGet(STORAGE_GUEST_EDITS) || 0) || 0;
  safeStorageSet(STORAGE_GUEST_EDITS, String(cur + 1));
  updateGuestSyncBanner();
}

function saveTasks(tasks = state.tasks) {
  localStorage.setItem(STORAGE_TASKS, JSON.stringify(tasks));
  plannerStorage.writeKey('tasks', tasks).catch(() => {});
  if (!suppressCloudSync) {
    recordGuestEdit();
    scheduleCloudSync();
  }
}

function saveEvents(events = state.events) {
  localStorage.setItem(STORAGE_EVENTS, JSON.stringify(events));
  plannerStorage.writeKey('events', events).catch(() => {});
  if (!suppressCloudSync) {
    recordGuestEdit();
    scheduleCloudSync();
  }
}

function cloneEventsList(list = state.events) {
  return list.map((ev) => ({
    ...ev,
    exdates: Array.isArray(ev.exdates) ? [...ev.exdates] : []
  }));
}

function cloneTasksList(list = state.tasks) {
  return (Array.isArray(list) ? list : []).map((t) => ({ ...t }));
}

function syncUndoButtons() {
  const undoBtn = document.getElementById('undoBtn');
  const redoBtn = document.getElementById('redoBtn');
  if (undoBtn) {
    undoBtn.disabled = state.undoStack.length === 0;
    undoBtn.title = state.undoStack.length
      ? `Undo: ${state.undoStack[state.undoStack.length - 1].label} (Ctrl+Z)`
      : 'Nothing to undo (Ctrl+Z)';
  }
  if (redoBtn) {
    redoBtn.disabled = state.redoStack.length === 0;
    redoBtn.title = state.redoStack.length
      ? `Redo: ${state.redoStack[state.redoStack.length - 1].label} (Ctrl+Shift+Z)`
      : 'Nothing to redo (Ctrl+Shift+Z)';
  }
}

function pushUndoState(label = 'change') {
  state.undoStack.push({
    label,
    events: cloneEventsList(state.events),
    tasks: cloneTasksList(state.tasks)
  });
  if (state.undoStack.length > 30) {
    state.undoStack.shift();
  }
  state.redoStack.length = 0;
  syncUndoButtons();
}

function performUndo() {
  if (!state.undoStack.length) return false;
  const entry = state.undoStack.pop();
  state.redoStack.push({
    label: entry.label,
    events: cloneEventsList(state.events),
    tasks: cloneTasksList(state.tasks)
  });
  state.events = cloneEventsList(entry.events);
  saveEvents();
  if (Array.isArray(entry.tasks)) {
    state.tasks = cloneTasksList(entry.tasks);
    saveTasks();
    renderTasksModal();
  }
  syncUndoButtons();
  renderAll();
  showToast(`Undid ${entry.label}`);
  return true;
}

function performRedo() {
  if (!state.redoStack.length) return false;
  const entry = state.redoStack.pop();
  state.undoStack.push({
    label: entry.label,
    events: cloneEventsList(state.events),
    tasks: cloneTasksList(state.tasks)
  });
  state.events = cloneEventsList(entry.events);
  saveEvents();
  if (Array.isArray(entry.tasks)) {
    state.tasks = cloneTasksList(entry.tasks);
    saveTasks();
    renderTasksModal();
  }
  syncUndoButtons();
  renderAll();
  showToast(`Redid ${entry.label}`);
  return true;
}

/* ==========================================================================
   Date, Time & 15-Minute Snap Utilities
   ========================================================================== */

function stepSpring(cur, target, vel, stiffness, damping, dt) {
  const clamped = Math.min(0.032, Math.max(0.001, dt));
  const steps = clamped > 0.016 ? 2 : 1;
  const subDt = clamped / steps;
  let x = cur;
  let v = vel;
  for (let i = 0; i < steps; i++) {
    const force = -stiffness * (x - target) - damping * v;
    v += force * subDt;
    x += v * subDt;
  }
  return [x, v];
}

function getDisplayDayOrder() {
  return engineDisplayDayOrder(state.settings.weekStart);
}

function getDateForDayIndex(dayIndex) {
  return getDateForDayInWeek(state.weekStart, dayIndex, state.settings.weekStart);
}

function getIsoWeekNumber(date) {
  const tmp = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const dayNum = tmp.getUTCDay() || 7;
  tmp.setUTCDate(tmp.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(tmp.getUTCFullYear(), 0, 1));
  return Math.ceil((((tmp - yearStart) / 86400000) + 1) / 7);
}

function fmtHourFloat(h, omitZeroMins = true) {
  const totalMins = Math.round(h * 60);
  const hr24 = Math.floor(totalMins / 60) % 24;
  const min = totalMins % 60;
  if (state.settings.timeFormat === '24h') {
    return `${String(hr24).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
  }
  const suffix = hr24 >= 12 ? 'PM' : 'AM';
  const hr12 = hr24 % 12 === 0 ? 12 : hr24 % 12;
  if (omitZeroMins && min === 0) return `${hr12} ${suffix}`;
  return `${hr12}:${String(min).padStart(2, '0')} ${suffix}`;
}

function fmtRange(start, duration) {
  return `${fmtHourFloat(start, false)} – ${fmtHourFloat(start + duration, false)}`;
}

function floatToTimeInput(h) {
  const totalMins = Math.max(0, Math.min(23 * 60 + 59, Math.round(h * 60)));
  const hh = String(Math.floor(totalMins / 60)).padStart(2, '0');
  const mm = String(totalMins % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

function timeInputToFloat(str) {
  if (!str || !str.includes(':')) return null;
  const [hh, mm] = str.split(':').map(Number);
  if (!Number.isFinite(hh) || !Number.isFinite(mm)) return null;
  return hh + mm / 60;
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[c]));
}

/* ==========================================================================
   Application State
   ========================================================================== */

const initialSettings = loadSettings();
const nowInit = new Date();
const isMobileInit = typeof window !== 'undefined' && window.innerWidth < 768;

function createWelcomeMessage() {
  return {
    id: 'msg-welcome',
    role: 'assistant',
    html: `<p>Schedule, move, or clear blocks for <strong>${escapeHtml(initialSettings.name || 'Alex')}</strong> in plain language.</p><p>Drag any event across days in <strong>15-minute</strong> steps, or drag its bottom edge to resize.</p>`,
    starters: [
      'Study chemistry Thursday at 4:15pm for 90 minutes',
      'Gym every Monday and Wednesday at 6pm for 1 hour',
      'Focus block Friday 9:30am to 11:15am',
      'Delete all Gym events'
    ]
  };
}

const state = {
  settings: initialSettings,
  events: loadEvents(initialSettings),
  tasks: loadTasks(),
  weekStart: getStartOfWeek(nowInit, initialSettings.weekStart),
  miniMonthDate: new Date(nowInit.getFullYear(), nowInit.getMonth(), 1),
  view: isMobileInit ? 'day' : 'week',
  selectedDay: getMondayIndex(nowInit),
  activeCategory: 'all',
  aiDraft: null, // Active ghost preview shown on calendar
  aiBatchDrafts: [], // Multi-event ghost previews
  pendingClarification: null, // Incomplete draft waiting on user follow-up
  chatMessages: [createWelcomeMessage()],
  modelCatalog: null,
  isSendingChat: false,
  inspectorMode: 'edit', // 'edit' | 'create'
  inspectorEventId: null,
  inspectorOccurrenceDate: null,
  inspectorScope: 'series', // 'series' | 'single'
  inspectorColor: 'mint',
  undoStack: [],
  redoStack: [],
  toastTimer: null,
  auth: {
    checked: false,
    user: null,
    dbConfigured: true,
    googleConfigured: false,
    mode: 'login',
    canDismissGate: false,
    busy: false,
    syncStatus: 'idle',
    syncVersion: 0,
    lastSyncedAt: null,
    syncTimer: null,
    syncInFlight: false,
    profileTimer: null,
    dirty: false
  }
};

/* ==========================================================================
   Theme Management
   ========================================================================== */

const systemDarkMedia = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
let activePluginKey = null;
let lastThemeDark = null;
const WORLD_POINTER_DEFAULT = { x: 0.5, y: 0.35 };
const worldPointerState = {
  x: WORLD_POINTER_DEFAULT.x,
  y: WORLD_POINTER_DEFAULT.y,
  smoothX: WORLD_POINTER_DEFAULT.x,
  smoothY: WORLD_POINTER_DEFAULT.y,
  lastSmoothAt: 0
};

function isReducedMotionActive() {
  return Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
}

function stepWorldPointerSmoothing() {
  const nowMs = typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();

  if (isReducedMotionActive()) {
    worldPointerState.smoothX = worldPointerState.x;
    worldPointerState.smoothY = worldPointerState.y;
    worldPointerState.lastSmoothAt = nowMs;
    return;
  }

  if (!worldPointerState.lastSmoothAt) {
    worldPointerState.lastSmoothAt = nowMs;
    return;
  }

  const dtMs = nowMs - worldPointerState.lastSmoothAt;
  if (dtMs < 4) {
    if (dtMs < 0) worldPointerState.lastSmoothAt = nowMs;
    return;
  }

  const clampedDt = Math.min(100, dtMs);
  const alpha = 1 - Math.pow(1 - 0.07, clampedDt / 16.6667);
  worldPointerState.smoothX += (worldPointerState.x - worldPointerState.smoothX) * alpha;
  worldPointerState.smoothY += (worldPointerState.y - worldPointerState.smoothY) * alpha;
  worldPointerState.lastSmoothAt = nowMs;
}

function getWorldContext() {
  return {
    worldStage: document.getElementById('worldStage'),
    worldCanvas: document.getElementById('worldCanvas'),
    isDark: isDarkActive,
    isReducedMotion: isReducedMotionActive,
    getPointer: () => {
      stepWorldPointerSmoothing();
      return {
        x: worldPointerState.x,
        y: worldPointerState.y,
        smoothX: worldPointerState.smoothX,
        smoothY: worldPointerState.smoothY
      };
    }
  };
}

function isDarkActive() {
  if (state.settings.theme === 'dark') return true;
  if (state.settings.theme === 'light') return false;
  return systemDarkMedia ? systemDarkMedia.matches : false;
}

function getActiveStyleMeta() {
  const found = UI_STYLES.find((s) => s.key === state.settings.uiStyle);
  if (found) {
    if (BASE_WORLD_META[found.key]) return resolveWorldStyleMeta(found.key);
    return found;
  }
  return { key: 'organic', label: 'Original · Organic Sage', dna: 'Sage Studio · Forest Obsidian', lightBg: '#f4f7f5', darkBg: '#0e1513' };
}

function applyUiStyle() {
  const styleKey = state.settings.uiStyle || 'm';
  ensureThemeFontsLoaded(styleKey);
  if (styleKey === 'organic') {
    delete document.body.dataset.style;
  } else {
    document.body.dataset.style = styleKey;
  }

  if (styleKey !== activePluginKey) {
    const worldCtx = getWorldContext();
    if (activePluginKey && window.WORLD_PLUGINS?.[activePluginKey]?.unmount) {
      try {
        window.WORLD_PLUGINS[activePluginKey].unmount(worldCtx);
      } catch (err) {
        console.error('[world-plugin] unmount failed:', err);
      }
    }
    if (worldCtx.worldStage) {
      worldCtx.worldStage.innerHTML = '';
    }
    activePluginKey = styleKey;
    lastThemeDark = null;
    if (window.WORLD_PLUGINS?.[styleKey]?.mount) {
      try {
        window.WORLD_PLUGINS[styleKey].mount(worldCtx);
      } catch (err) {
        console.error('[world-plugin] mount failed:', err);
      }
    }
  }

  const metaObj = getActiveStyleMeta();
  const idx = UI_STYLES.findIndex((s) => s.key === styleKey);
  const slider = document.getElementById('styleSlider');
  if (slider) {
    const sliderIdx = idx >= 0 ? idx : 0;
    slider.value = String(sliderIdx);
    const pct = idx >= 0 ? (sliderIdx / (UI_STYLES.length - 1)) * 100 : 0;
    slider.style.setProperty('--slider-pct', `${pct}%`);
  }

  const badge = document.getElementById('styleBadge');
  if (badge) badge.textContent = metaObj.label;

  const metaEl = document.getElementById('styleMeta');
  if (metaEl) metaEl.textContent = metaObj.dna;

  document.querySelectorAll('.style-stop').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.styleStop === styleKey);
  });

  const origBtn = document.getElementById('styleOriginalBtn');
  if (origBtn) origBtn.classList.toggle('active', styleKey === 'organic');

  const topSelect = document.getElementById('topbarStyleSelect');
  if (topSelect && topSelect.value !== styleKey) {
    topSelect.value = VALID_UI_STYLES.has(styleKey) ? styleKey : 'm';
  }

  const bar = document.getElementById('styleSwitcherBar');
  const toggleBtn = document.getElementById('styleToggleBarBtn');
  if (bar) bar.classList.toggle('collapsed', Boolean(state.settings.styleBarCollapsed));
  if (toggleBtn) toggleBtn.textContent = state.settings.styleBarCollapsed ? 'Show styles' : 'Hide';
  if (typeof requestWorldCanvasRedraw === 'function') requestWorldCanvasRedraw();
}

function applyTheme() {
  const dark = isDarkActive();
  document.body.classList.toggle('dark', dark);
  const styleMeta = getActiveStyleMeta();
  const meta = document.getElementById('themeColorMeta');
  if (meta) meta.setAttribute('content', dark ? styleMeta.darkBg : styleMeta.lightBg);
  const btn = document.getElementById('themeBtn');
  if (btn) {
    btn.innerHTML = dark ? UI_ICONS.sun : UI_ICONS.moon;
    btn.setAttribute('aria-label', dark ? 'Switch to light mode' : 'Switch to dark mode');
  }
  const authThemeBtn = document.getElementById('authThemeBtn');
  if (authThemeBtn) {
    authThemeBtn.innerHTML = dark ? UI_ICONS.sun : UI_ICONS.moon;
    authThemeBtn.setAttribute('aria-label', dark ? 'Switch to light mode' : 'Switch to dark mode');
  }
  if (lastThemeDark !== dark) {
    lastThemeDark = dark;
    const plugin = activePluginKey ? window.WORLD_PLUGINS?.[activePluginKey] : null;
    if (plugin && typeof plugin.onThemeChange === 'function') {
      try {
        plugin.onThemeChange(dark, getWorldContext());
      } catch (err) {
        console.error('[world-plugin] onThemeChange failed:', err);
      }
    }
  }
  if (typeof requestWorldCanvasRedraw === 'function') requestWorldCanvasRedraw();
}

if (systemDarkMedia) {
  systemDarkMedia.addEventListener('change', () => {
    if (state.settings.theme === 'system') applyTheme();
  });
}

/* ==========================================================================
   Overlap Layout Algorithm (Side-by-side clustering)
   ========================================================================== */

function layoutOverlappingEvents(dayEvents) {
  const sorted = [...dayEvents].sort((a, b) => a.start - b.start || b.duration - a.duration);
  const clusters = [];

  for (const ev of sorted) {
    const evEnd = ev.start + ev.duration;
    let placed = false;
    for (const cluster of clusters) {
      if (ev.start < cluster.maxEnd - 0.001) {
        cluster.events.push(ev);
        cluster.maxEnd = Math.max(cluster.maxEnd, evEnd);
        placed = true;
        break;
      }
    }
    if (!placed) {
      clusters.push({ events: [ev], maxEnd: evEnd });
    }
  }

  const positioned = [];
  for (const cluster of clusters) {
    const columnsEnd = [];
    const assignments = [];

    for (const ev of cluster.events) {
      let col = columnsEnd.findIndex((endTime) => endTime <= ev.start + 0.001);
      if (col === -1) {
        col = columnsEnd.length;
        columnsEnd.push(ev.start + ev.duration);
      } else {
        columnsEnd[col] = ev.start + ev.duration;
      }
      assignments.push({ ev, col });
    }

    const totalCols = Math.max(1, columnsEnd.length);
    for (const item of assignments) {
      positioned.push({
        ...item.ev,
        col: item.col,
        totalCols
      });
    }
  }

  return positioned;
}

/* ==========================================================================
   Live Greeting, Category Filters & Insights
   ========================================================================== */

function renderHeaderMeta() {
  const now = new Date();
  const hr = now.getHours();
  const greet = hr < 12 ? 'Good morning' : hr < 18 ? 'Good afternoon' : 'Good evening';
  const dateLabel = now.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
  const greetingEl = document.getElementById('liveGreeting');
  if (greetingEl) {
    greetingEl.textContent = `· ${dateLabel} · ${greet}, ${state.settings.name || 'Alex'}`;
  }
  const avatarBtn = document.getElementById('avatarBtn');
  if (avatarBtn) {
    const avatarUrl = state.auth?.user?.avatarUrl;
    const initials = (state.settings.initials || state.auth?.user?.initials || 'AM').slice(0, 3).toUpperCase();
    if (avatarUrl && /^https:\/\//i.test(avatarUrl)) {
      avatarBtn.innerHTML = `<img src="${escapeHtml(avatarUrl)}" alt="${escapeHtml(state.settings.name || 'Account')}" referrerpolicy="no-referrer" />`;
    } else {
      avatarBtn.textContent = initials;
    }
    avatarBtn.title = state.auth?.user
      ? `${state.auth.user.name} (${state.auth.user.email}) · Account & Settings`
      : 'Profile & Settings';
  }
}

function renderCategoryFilters() {
  const container = document.getElementById('categoryFilters');
  if (!container) return;
  container.innerHTML = CATEGORIES.map((cat) => {
    const active = state.activeCategory === cat.id ? 'active' : '';
    return `
      <button type="button" class="filter-pill ${active}" data-cat="${cat.id}">
        <span class="cat-dot" style="background:${cat.dot}"></span>
        ${cat.label}
      </button>
    `;
  }).join('');

  container.querySelectorAll('.filter-pill').forEach((btn) => {
    btn.onclick = () => {
      state.activeCategory = btn.dataset.cat;
      renderAll();
    };
  });
}

function getWeekOccurrences(filterCategory = true) {
  const expanded = expandEventsForWeek(state.events, state.weekStart, state.settings.weekStart);
  if (!filterCategory || state.activeCategory === 'all') return expanded;
  return expanded.filter((occ) => occ.category === state.activeCategory);
}

function renderInsights() {
  const visible = getWeekOccurrences(true);
  const totalHours = visible.reduce((sum, ev) => sum + ev.duration, 0);
  const roundedHours = Number.isInteger(totalHours) ? String(totalHours) : totalHours.toFixed(1);
  const summaryEl = document.getElementById('kpiSummary');
  if (summaryEl) {
    summaryEl.textContent = `${visible.length} ${visible.length === 1 ? 'event' : 'events'} · ${roundedHours}h`;
  }

  const nextEl = document.getElementById('kpiNextUp');
  if (!nextEl) return;

  const now = new Date();
  const todayIdx = getMondayIndex(now);
  const nowHour = now.getHours() + now.getMinutes() / 60;
  const order = getDisplayDayOrder();
  const todayPos = order.indexOf(todayIdx);
  const allWeekOccs = getWeekOccurrences(false);

  const upcoming = [...allWeekOccs]
    .map((ev) => {
      const evPos = order.indexOf(ev.day);
      let deltaDays = evPos - todayPos;
      if (deltaDays < 0 || (deltaDays === 0 && ev.start + ev.duration <= nowHour)) {
        deltaDays += 7;
      }
      return { ev, score: deltaDays * 24 + ev.start };
    })
    .sort((a, b) => a.score - b.score);

  if (!upcoming.length) {
    nextEl.textContent = 'All clear';
  } else {
    const next = upcoming[0].ev;
    const dayPrefix = next.day === todayIdx && next.start + next.duration > nowHour ? 'Today' : DAYS[next.day].short;
    nextEl.textContent = `${next.title} · ${dayPrefix} ${fmtHourFloat(next.start, false)}`;
  }
}

/* ==========================================================================
   Day Strip (Mobile & Day View)
   ========================================================================== */

function renderDayStrip() {
  const strip = document.getElementById('mobileDayStrip');
  if (!strip) return;

  const showStrip = state.view === 'day' || window.innerWidth < 768;
  strip.classList.toggle('visible', showStrip);
  if (!showStrip) return;

  const todayIso = toIsoDate(new Date());
  const order = getDisplayDayOrder();
  const filtered = getWeekOccurrences(true);

  strip.innerHTML = order.map((dayIndex) => {
    const meta = DAYS[dayIndex];
    const dateObj = getDateForDayIndex(dayIndex);
    const isToday = toIsoDate(dateObj) === todayIso;
    const isSelected = state.selectedDay === dayIndex;
    const hasEvents = filtered.some((e) => e.day === dayIndex);

    return `
      <button type="button" class="strip-day-btn ${isSelected ? 'selected' : ''} ${isToday ? 'today-marker' : ''} ${hasEvents ? 'has-events' : ''}" data-day="${dayIndex}">
        <span class="s-name">${meta.short[0]}</span>
        <span class="s-num tabular">${dateObj.getDate()}</span>
        <span class="s-dot"></span>
      </button>
    `;
  }).join('');

  strip.querySelectorAll('.strip-day-btn').forEach((btn) => {
    btn.onclick = () => {
      state.selectedDay = Number(btn.dataset.day);
      renderAll();
    };
  });
}

/* ==========================================================================
   Proportional Calendar Grid + 15-Min Drag & Resize
   ========================================================================== */

function getGridBounds(eventsList) {
  let minHour = state.settings.startHour;
  let maxHour = state.settings.endHour;

  for (const ev of eventsList) {
    minHour = Math.min(minHour, Math.floor(ev.start));
    maxHour = Math.max(maxHour, Math.ceil(ev.start + ev.duration));
  }
  const expandForDraft = (d) => {
    if (!d || d.start === null || d.start === undefined) return;
    const split = computeDraftMidnightSplit(d);
    minHour = Math.min(minHour, Math.floor(d.start));
    if (split.crossesMidnight && split.day2Duration > 0) {
      minHour = Math.min(minHour, 0);
      maxHour = 24;
    } else {
      const durHours = (d.durationMinutes || 60) / 60;
      maxHour = Math.max(maxHour, Math.ceil(d.start + durHours));
    }
  };
  expandForDraft(state.aiDraft);
  for (const bd of state.aiBatchDrafts || []) {
    if (bd.included) expandForDraft(bd);
  }

  return {
    gridStart: Math.max(0, minHour),
    gridEnd: Math.min(24, Math.max(minHour + 1, maxHour))
  };
}

function renderCalendar() {
  const container = document.getElementById('scheduleView');
  if (!container) return;

  const filtered = getWeekOccurrences(true);
  const { gridStart, gridEnd } = getGridBounds(filtered);
  const totalHours = gridEnd - gridStart;
  const totalHeight = totalHours * HOUR_HEIGHT;

  const isDayMode = state.view === 'day';
  const dayIndices = isDayMode ? [state.selectedDay] : getDisplayDayOrder();
  const todayIso = toIsoDate(new Date());
  const now = new Date();
  const nowHour = now.getHours() + now.getMinutes() / 60;
  const showNowLine = nowHour >= gridStart && nowHour <= gridEnd;
  const nowOffset = (nowHour - gridStart) * HOUR_HEIGHT;

  let todayVisible = false;
  const headerColsHtml = dayIndices.map((dayIndex) => {
    const dateObj = getDateForDayIndex(dayIndex);
    const isToday = toIsoDate(dateObj) === todayIso;
    if (isToday) todayVisible = true;
    const isWeekend = dayIndex >= 5;
    return `
      <div class="day-head ${isToday ? 'today' : ''} ${isWeekend ? 'weekend' : ''}" data-day-head="${dayIndex}">
        <div class="day-name">${DAYS[dayIndex].short}</div>
        <div class="day-num tabular">${dateObj.getDate()}</div>
      </div>
    `;
  }).join('');

  const tzLabel = Intl.DateTimeFormat().resolvedOptions().timeZone?.split('/').pop()?.replace(/_/g, ' ') || 'Local';
  const timeLabelsHtml = Array.from({ length: totalHours }, (_, i) => {
    const hr = gridStart + i;
    const topPx = i * HOUR_HEIGHT + 12;
    return `<div class="time-axis-label" style="top:${topPx}px">${fmtHourFloat(hr)}</div>`;
  }).join('');

  const nowPillHtml = todayVisible && showNowLine
    ? `<div class="now-pill" style="top:${nowOffset}px">${fmtHourFloat(nowHour, false)}</div>`
    : '';

  const dayColumnsHtml = dayIndices.map((dayIndex) => {
    const dateObj = getDateForDayIndex(dayIndex);
    const colDateIso = toIsoDate(dateObj);
    const isToday = colDateIso === todayIso;
    const isWeekend = dayIndex >= 5;

    const slotsHtml = Array.from({ length: totalHours }, () =>
      `<div class="hour-slot" style="height:${HOUR_HEIGHT}px"></div>`
    ).join('');

    const dayEvents = layoutOverlappingEvents(filtered.filter((e) => e.day === dayIndex));
    const eventsHtml = dayEvents.map((ev) => {
      const top = (ev.start - gridStart) * HOUR_HEIGHT + 2;
      const height = Math.max(26, ev.duration * HOUR_HEIGHT - 4);
      const widthPct = 100 / ev.totalCols;
      const leftPct = ev.col * widthPct;
      const isCompact = ev.duration <= 0.5;
      const repeatMark = ev.repeat && ev.repeat !== 'Once' ? `<span class="ev-repeat-icon" title="${escapeHtml(ev.repeat)}">${UI_ICONS.repeat}</span>` : '';
      const alertMark = ev.reminderMinutes !== null && ev.reminderMinutes !== undefined ? `<span class="ev-alert-icon" title="Reminder: ${ev.reminderMinutes}m before">${UI_ICONS.bell}</span>` : '';
      const locHtml = ev.location && height >= 64 ? `<span class="ev-loc">${escapeHtml(ev.location)}</span>` : '';

      return `
        <div
          role="button"
          tabindex="0"
          class="event ${escapeHtml(ev.color)}${isCompact ? ' event-compact' : ''}"
          data-event-id="${escapeHtml(ev.eventId || ev.id)}"
          data-occurrence-date="${escapeHtml(ev.dateIso)}"
          style="top:${top}px;height:${height}px;left:calc(${leftPct}% + 3px);width:calc(${widthPct}% - 6px);"
          title="${escapeHtml(ev.title)} (${fmtRange(ev.start, ev.duration)}) — Drag to move in 15m steps, click to edit"
        >
          <div class="event-top">
            <strong>${escapeHtml(ev.title)}</strong>
            <span style="display:inline-flex;align-items:center;gap:3px">${alertMark}${repeatMark}</span>
          </div>
          <span class="ev-time">${fmtRange(ev.start, ev.duration)}</span>
          ${locHtml}
          <div class="event-resize-handle" data-resize-id="${escapeHtml(ev.eventId || ev.id)}" title="Drag bottom edge to resize in 15m steps"></div>
        </div>
      `;
    }).join('');

    let ghostHtml = '';
    const ghostItems = [];
    if (state.aiDraft && state.aiDraft.start !== null) {
      ghostItems.push(...collectDayGhosts(state.aiDraft, dayIndex, colDateIso));
    }
    for (const bd of state.aiBatchDrafts || []) {
      if (bd.included && bd.start !== null) {
        ghostItems.push(...collectDayGhosts(bd, dayIndex, colDateIso));
      }
    }
    if (ghostItems.length) {
      ghostHtml = ghostItems.map((g) => {
        const durHours = g.durationHours;
        const top = (g.start - gridStart) * HOUR_HEIGHT + 2;
        const height = Math.max(26, durHours * HOUR_HEIGHT - 4);
        const ghostColor = CATEGORY_TO_COLOR[g.category] || 'mint';
        return `
          <div class="event event-ghost ${ghostColor}" style="top:${top}px;height:${height}px;left:3px;right:3px;">
            <div class="event-top">
              <strong>${escapeHtml(g.title || 'New event')}</strong>
            </div>
            <span class="ev-time">${fmtRange(g.start, durHours)} · Preview</span>
          </div>
        `;
      }).join('');
    }

    const nowLineHtml = isToday && showNowLine
      ? `<div class="current-line" style="top:${nowOffset}px"></div>`
      : '';

    return `
      <div class="day-column ${isToday ? 'today' : ''} ${isWeekend ? 'weekend' : ''}" data-day="${dayIndex}" data-grid-start="${gridStart}" data-grid-end="${gridEnd}" style="height:${totalHeight}px">
        ${slotsHtml}
        ${eventsHtml}
        ${ghostHtml}
        ${nowLineHtml}
      </div>
    `;
  }).join('');

  container.innerHTML = `
    <div class="calendar-scroll">
      <div class="calendar-frame ${isDayMode ? 'day-mode' : ''}">
        <div class="cal-header-row">
          <div class="tz-corner" title="Timezone">${escapeHtml(tzLabel)}</div>
          ${headerColsHtml}
        </div>
        <div class="cal-body">
          <div class="time-axis" style="height:${totalHeight}px">
            ${timeLabelsHtml}
            ${nowPillHtml}
          </div>
          ${dayColumnsHtml}
        </div>
      </div>
    </div>
  `;

  attachEventDragHandlers(container, gridStart, gridEnd);
}

function attachEventDragHandlers(container, gridStart, gridEnd) {
  const timeAxis = container.querySelector('.time-axis');

  const clearSettleArtifacts = () => {
    document.querySelectorAll('.ios-drag-floating').forEach((el) => el.remove());
  };

  const showAxisPill = (hourFloat, labelText) => {
    if (!timeAxis) return null;
    let pill = timeAxis.querySelector('.drag-axis-pill');
    if (!pill) {
      pill = document.createElement('div');
      pill.className = 'drag-axis-pill';
      timeAxis.appendChild(pill);
    }
    pill.style.top = `${(hourFloat - gridStart) * HOUR_HEIGHT}px`;
    pill.textContent = labelText;
    return pill;
  };

  const removeAxisPill = () => {
    timeAxis?.querySelector('.drag-axis-pill')?.remove();
  };

  // 1. Bottom-edge 15-minute smooth resize (60fps fluid height + 15m snap settle)
  container.querySelectorAll('.event-resize-handle').forEach((handle) => {
    handle.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      e.stopPropagation();
      e.preventDefault();

      const eventId = handle.dataset.resizeId;
      const ev = state.events.find((x) => x.id === eventId);
      const card = handle.closest('.event');
      if (!ev || !card) return;

      const startY = e.clientY;
      const origDuration = ev.duration;
      const maxDur = Math.max(0.25, Math.min(24, gridEnd) - ev.start);
      let snappedDuration = origDuration;
      let didResize = false;

      document.body.classList.add('is-resizing-event');
      card.classList.add('is-resizing');
      const timeLabelEl = card.querySelector('.ev-time');

      const onMove = (moveEvent) => {
        const deltaHours = (moveEvent.clientY - startY) / HOUR_HEIGHT;
        const fluidDuration = Math.max(0.25, Math.min(maxDur, origDuration + deltaHours));
        const nextSnap = Math.max(0.25, Math.min(maxDur, snap15(fluidDuration)));

        if (Math.abs(deltaHours) * HOUR_HEIGHT >= 3) didResize = true;
        card.style.height = `${Math.max(22, fluidDuration * HOUR_HEIGHT - 4)}px`;

        if (nextSnap !== snappedDuration) {
          snappedDuration = nextSnap;
          if (navigator.vibrate) navigator.vibrate(5);
        }
        if (timeLabelEl) {
          timeLabelEl.textContent = fmtRange(ev.start, snappedDuration);
        }
        showAxisPill(ev.start + snappedDuration, fmtHourFloat(ev.start + snappedDuration, false));
      };

      const cleanupListeners = () => {
        document.body.classList.remove('is-resizing-event');
        removeAxisPill();
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onCancel);
      };

      const onUp = () => {
        cleanupListeners();
        card.classList.remove('is-resizing');

        if (!didResize || Math.abs(snappedDuration - origDuration) <= 0.001) {
          card.classList.add('is-resizing-settling');
          card.style.height = `${Math.max(26, origDuration * HOUR_HEIGHT - 4)}px`;
          setTimeout(() => renderCalendar(), 250);
          return;
        }

        card.classList.add('is-resizing-settling');
        card.style.height = `${Math.max(26, snappedDuration * HOUR_HEIGHT - 4)}px`;
        setTimeout(() => {
          pushUndoState(`resize "${ev.title}"`);
          ev.duration = snappedDuration;
          saveEvents();
          renderAll();
          const mins = Math.round(snappedDuration * 60);
          showToast(`Resized "${ev.title}" to ${mins} min`, () => {
            ev.duration = origDuration;
            saveEvents();
            renderAll();
          });
        }, 230);
      };

      const onCancel = () => {
        cleanupListeners();
        card.classList.remove('is-resizing');
        renderCalendar();
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onCancel);
    });
  });

  // 2. Apple iOS Calendar Lift, 60fps Spring Follow, 15m Magnetic Snap & Spring Drop
  container.querySelectorAll('.event[data-event-id]').forEach((card) => {
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openInspectorEdit(card.dataset.eventId, card.dataset.occurrenceDate);
      }
    });

    card.addEventListener('pointerdown', (e) => {
      if (e.target.closest('.event-resize-handle')) return;
      if (e.button !== 0 && e.pointerType === 'mouse') return;

      const eventId = card.dataset.eventId;
      const occurrenceDate = card.dataset.occurrenceDate || null;
      const ev = state.events.find((x) => x.id === eventId);
      if (!ev) return;

      const cardRect = card.getBoundingClientRect();
      const pointerOffsetX = e.clientX - cardRect.left;
      const pointerOffsetY = e.clientY - cardRect.top;
      const startX = e.clientX;
      const startY = e.clientY;
      const origDay = ev.day;
      const origStart = ev.start;

      let pointerX = e.clientX;
      let pointerY = e.clientY;
      let isDragging = false;
      let targetDay = origDay;
      let targetStart = origStart;
      let matchedColEl = null;

      let floatingEl = null;
      let snapTargetEl = null;
      let rafId = null;
      let lastFrameTs = 0;
      let tickTimer = null;

      // Damped spring state for floating card
      let sx = cardRect.left;
      let sy = cardRect.top;
      let vx = 0;
      let vy = 0;
      let sScale = 1;
      let vScale = 0;
      let sTilt = 0;
      let vTilt = 0;

      const dayColumns = [...container.querySelectorAll('.day-column[data-day]')];

      const highlightDayHeader = (dayIdx) => {
        container.querySelectorAll('.day-head.drag-target-head').forEach((h) => h.classList.remove('drag-target-head'));
        if (dayIdx !== null) {
          container.querySelector(`.day-head[data-day-head="${dayIdx}"]`)?.classList.add('drag-target-head');
        }
      };

      const startDragVisuals = () => {
        clearSettleArtifacts();
        document.body.classList.add('is-dragging-event');
        card.classList.add('drag-origin');

        floatingEl = document.createElement('div');
        floatingEl.className = `ios-drag-floating ${ev.color}`;
        floatingEl.style.width = `${cardRect.width}px`;
        floatingEl.style.height = `${cardRect.height}px`;
        floatingEl.style.transform = `translate3d(${sx}px, ${sy}px, 0) scale(1)`;
        floatingEl.innerHTML = `
          <div class="event-top"><strong>${escapeHtml(ev.title)}</strong></div>
          <span class="drag-time-badge">${DAYS[origDay].short} · ${fmtRange(origStart, ev.duration)}</span>
        `;
        document.body.appendChild(floatingEl);

        snapTargetEl = document.createElement('div');
        snapTargetEl.className = 'ios-snap-target';
        snapTargetEl.style.height = `${Math.max(26, ev.duration * HOUR_HEIGHT - 4)}px`;

        lastFrameTs = performance.now();
        if (!isReducedMotionActive()) {
          const springProf = getDragSpringProfile();
          const tickFrame = (nowTs) => {
            if (!isDragging || !floatingEl) return;
            const dt = (nowTs - lastFrameTs) / 1000;
            lastFrameTs = nowTs;

            const destX = pointerX - pointerOffsetX;
            const destY = pointerY - pointerOffsetY;

            [sx, vx] = stepSpring(sx, destX, vx, springProf.stiffness, springProf.damping, dt);
            [sy, vy] = stepSpring(sy, destY, vy, springProf.stiffness, springProf.damping, dt);
            [sScale, vScale] = stepSpring(sScale, springProf.liftScale, vScale, springProf.stiffness * 0.78, springProf.damping * 0.78, dt);

            const rawTilt = vx * springProf.tiltFactor;
            const targetTilt = springProf.maxTilt > 0
              ? Math.max(-springProf.maxTilt, Math.min(springProf.maxTilt, rawTilt))
              : 0;
            [sTilt, vTilt] = stepSpring(sTilt, targetTilt, vTilt, 320, 24, dt);

            floatingEl.style.transform = `translate3d(${sx.toFixed(2)}px, ${sy.toFixed(2)}px, 0) scale(${sScale.toFixed(4)}) rotate(${sTilt.toFixed(2)}deg)`;
            rafId = requestAnimationFrame(tickFrame);
          };
          rafId = requestAnimationFrame(tickFrame);
        }
      };

      const updateDropTarget = (clientX, clientY) => {
        let matchedCol = dayColumns[0];
        for (const col of dayColumns) {
          const r = col.getBoundingClientRect();
          if (clientX >= r.left && clientX <= r.right) {
            matchedCol = col;
            break;
          }
          if (clientX > r.right) matchedCol = col;
        }
        if (!matchedCol) return;

        matchedColEl = matchedCol;
        const nextDay = Number(matchedCol.dataset.day);
        const colRect = matchedCol.getBoundingClientRect();
        const rawStart = gridStart + (clientY - colRect.top - pointerOffsetY) / HOUR_HEIGHT;
        const maxStart = Math.max(gridStart, gridEnd - ev.duration);
        const nextStart = Math.max(gridStart, Math.min(maxStart, snap15(rawStart)));

        const boundaryChanged = nextDay !== targetDay || Math.abs(nextStart - targetStart) > 0.001;
        targetDay = nextDay;
        targetStart = nextStart;

        if (snapTargetEl) {
          if (snapTargetEl.parentElement !== matchedCol) {
            matchedCol.appendChild(snapTargetEl);
          }
          snapTargetEl.style.top = `${(targetStart - gridStart) * HOUR_HEIGHT + 2}px`;

          if (boundaryChanged) {
            snapTargetEl.classList.add('detent-tick');
            clearTimeout(tickTimer);
            tickTimer = setTimeout(() => snapTargetEl?.classList.remove('detent-tick'), 115);
            if (navigator.vibrate) navigator.vibrate(5);
          }
        }

        const badge = floatingEl?.querySelector('.drag-time-badge');
        if (badge) {
          badge.textContent = `${DAYS[targetDay].short} · ${fmtRange(targetStart, ev.duration)}`;
        }
        showAxisPill(targetStart, fmtHourFloat(targetStart, false));
        highlightDayHeader(targetDay);
      };

      const stopTracking = () => {
        if (rafId) {
          cancelAnimationFrame(rafId);
          rafId = null;
        }
        clearTimeout(tickTimer);
        document.body.classList.remove('is-dragging-event');
        snapTargetEl?.remove();
        snapTargetEl = null;
        removeAxisPill();
        highlightDayHeader(null);
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onCancel);
      };

      const onMove = (moveEvent) => {
        pointerX = moveEvent.clientX;
        pointerY = moveEvent.clientY;
        const dist = Math.hypot(pointerX - startX, pointerY - startY);

        if (!isDragging && dist >= 5) {
          isDragging = true;
          startDragVisuals();
          updateDropTarget(pointerX, pointerY);
        } else if (isDragging) {
          if (isReducedMotionActive() && floatingEl) {
            floatingEl.style.transform = `translate3d(${(pointerX - pointerOffsetX).toFixed(2)}px, ${(pointerY - pointerOffsetY).toFixed(2)}px, 0) scale(1) rotate(0deg)`;
          }
          updateDropTarget(pointerX, pointerY);
        }
      };

      const onUp = () => {
        const wasDragging = isDragging;
        const finalDay = targetDay;
        const finalStart = targetStart;
        const dropCol = matchedColEl;
        stopTracking();

        if (!wasDragging) {
          openInspectorEdit(eventId, occurrenceDate);
          return;
        }

        const commitDropMove = () => {
          card.classList.remove('drag-origin');
          if (finalDay !== origDay || Math.abs(finalStart - origStart) > 0.001) {
            const origStartDate = ev.startDate;
            const nextDateIso = toIsoDate(getDateForDayIndex(finalDay));
            pushUndoState(`move "${ev.title}"`);
            ev.day = finalDay;
            ev.start = finalStart;
            if (ev.repeat === 'Once' || ev.repeat === 'Biweekly') {
              ev.startDate = nextDateIso;
            }
            saveEvents();
            renderAll();

            if (!isReducedMotionActive()) {
              const landed = [...container.querySelectorAll('.event[data-event-id]')].find((el) => el.dataset.eventId === eventId);
              if (landed) {
                landed.classList.add('just-dropped');
                setTimeout(() => landed.classList.remove('just-dropped'), 360);
              }
            }

            showToast(
              `Moved "${ev.title}" to ${DAYS[finalDay].short} · ${fmtHourFloat(finalStart, false)}`,
              () => {
                ev.day = origDay;
                ev.start = origStart;
                ev.startDate = origStartDate;
                saveEvents();
                renderAll();
              }
            );
          }
        };

        // Style-specific spring settle from lifted floating position into the exact slot rect
        if (floatingEl && dropCol && !isReducedMotionActive()) {
          const dropProf = getDragSpringProfile();
          const dropRect = dropCol.getBoundingClientRect();
          const destX = dropRect.left + 3;
          const destY = dropRect.top + (finalStart - gridStart) * HOUR_HEIGHT + 2;
          const destW = Math.max(40, dropRect.width - 6);
          const destH = Math.max(26, ev.duration * HOUR_HEIGHT - 4);

          const settlingCard = floatingEl;
          settlingCard.classList.add('settling');
          settlingCard.style.transitionDuration = `${dropProf.settleMs}ms`;
          void settlingCard.offsetWidth; // ensure transition triggers cleanly
          settlingCard.style.width = `${destW}px`;
          settlingCard.style.height = `${destH}px`;
          settlingCard.style.transform = `translate3d(${destX}px, ${destY}px, 0) scale(1) rotate(0deg)`;

          setTimeout(() => {
            settlingCard.remove();
            commitDropMove();
          }, dropProf.settleMs);
        } else {
          floatingEl?.remove();
          commitDropMove();
        }
      };

      const onCancel = () => {
        stopTracking();
        floatingEl?.remove();
        card.classList.remove('drag-origin');
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onCancel);
    });
  });

  // 3. Direct Click & Drag-to-Create on Empty 15-Minute Grid Slots
  container.querySelectorAll('.day-column[data-day]').forEach((colEl) => {
    colEl.addEventListener('pointerdown', (e) => {
      if (e.target.closest('.event, .event-resize-handle')) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;

      const dayIndex = Number(colEl.dataset.day);
      const colRect = colEl.getBoundingClientRect();
      const maxEnd = Math.min(24, gridEnd);
      const rawAnchor = gridStart + (e.clientY - colRect.top) / HOUR_HEIGHT;
      const anchorHour = Math.max(gridStart, Math.min(maxEnd - 0.25, snap15(rawAnchor)));
      const startY = e.clientY;
      let didDrag = false;
      let createStart = anchorHour;
      let createDuration = Math.min(1, maxEnd - anchorHour);

      const previewEl = document.createElement('div');
      previewEl.className = 'ios-snap-target create-slot-ghost';
      const syncPreview = () => {
        previewEl.style.top = `${(createStart - gridStart) * HOUR_HEIGHT + 2}px`;
        previewEl.style.height = `${Math.max(24, createDuration * HOUR_HEIGHT - 4)}px`;
        previewEl.textContent = `+ ${fmtRange(createStart, createDuration)}`;
      };
      syncPreview();
      colEl.appendChild(previewEl);

      const onMove = (moveEvent) => {
        if (Math.abs(moveEvent.clientY - startY) >= 8) didDrag = true;
        if (!didDrag) return;
        const curRaw = gridStart + (moveEvent.clientY - colRect.top) / HOUR_HEIGHT;
        const curHour = Math.max(gridStart, Math.min(maxEnd, snap15(curRaw)));
        const lo = Math.min(anchorHour, curHour);
        const hi = Math.max(anchorHour, curHour);
        createStart = Math.max(gridStart, Math.min(maxEnd - 0.25, lo));
        createDuration = Math.max(0.25, snap15(hi - createStart));
        syncPreview();
      };

      const cleanup = () => {
        previewEl.remove();
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onCancel);
      };

      const onUp = () => {
        cleanup();
        openInspectorCreate({
          day: dayIndex,
          dateIso: toIsoDate(getDateForDayIndex(dayIndex)),
          start: createStart,
          duration: createDuration
        });
      };

      const onCancel = () => cleanup();

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onCancel);
    });
  });
}

function renderAgenda() {
  const container = document.getElementById('agendaView');
  if (!container) return;

  const todayIso = toIsoDate(new Date());
  const order = getDisplayDayOrder();
  const filtered = getWeekOccurrences(true);

  container.innerHTML = order.map((dayIndex) => {
    const dateObj = getDateForDayIndex(dayIndex);
    const isToday = toIsoDate(dateObj) === todayIso;
    const dayEvents = filtered.filter((e) => e.day === dayIndex).sort((a, b) => a.start - b.start);
    const formattedDate = dateObj.toLocaleDateString([], { month: 'short', day: 'numeric' });

    return `
      <div class="agenda-day">
        <div class="agenda-day-head">
          <div class="agenda-day-title">
            <h3>${DAYS[dayIndex].full}, ${formattedDate}</h3>
            ${isToday ? '<span class="today-badge">Today</span>' : ''}
          </div>
        </div>
        ${dayEvents.length ? `
          <div class="agenda-events">
            ${dayEvents.map((ev) => `
              <button type="button" class="agenda-event event ${escapeHtml(ev.color)}" data-event-id="${escapeHtml(ev.eventId || ev.id)}" data-occurrence-date="${escapeHtml(ev.dateIso)}">
                <div>
                  <strong>${escapeHtml(ev.title)}</strong>
                  <div class="ev-meta">${fmtRange(ev.start, ev.duration)}${ev.location ? ` · ${escapeHtml(ev.location)}` : ''}</div>
                </div>
                <span class="agenda-repeat-tag">${escapeHtml(ev.repeat)}</span>
              </button>
            `).join('')}
          </div>
        ` : `<p class="muted">Nothing scheduled — drag on the grid or message Planner AI to add an event.</p>`}
      </div>
    `;
  }).join('');

  container.querySelectorAll('.agenda-event').forEach((btn) => {
    btn.onclick = () => openInspectorEdit(btn.dataset.eventId, btn.dataset.occurrenceDate);
  });
}

function updateWeekLabels() {
  const start = getDateForDayIndex(getDisplayDayOrder()[0]);
  const end = getDateForDayIndex(getDisplayDayOrder()[6]);
  const titleEl = document.getElementById('weekTitle');
  const countEl = document.getElementById('weekCount');

  if (titleEl) {
    const startText = start.toLocaleDateString([], { month: 'short', day: 'numeric' });
    const endText = end.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
    titleEl.textContent = `${startText} – ${endText}`;
  }
  if (countEl) {
    countEl.textContent = `Week ${getIsoWeekNumber(start)}`;
  }
}

function syncViewVisibility() {
  document.querySelectorAll('.view-btn').forEach((btn) => {
    const active = btn.dataset.view === state.view;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  });
  document.getElementById('scheduleView')?.classList.toggle('hidden', state.view === 'agenda');
  document.getElementById('agendaView')?.classList.toggle('hidden', state.view !== 'agenda');
}

function renderBentoRow() {
  const row = document.getElementById('bentoRow');
  if (!row) return;

  const weekOccs = getWeekOccurrences(false);
  const totalHours = weekOccs.reduce((sum, ev) => sum + ev.duration, 0);
  const roundedHours = Number.isInteger(totalHours) ? String(totalHours) : totalHours.toFixed(1);

  // Category share segments
  const catOrder = ['classes', 'study', 'work', 'exercise', 'appointments', 'personal'];
  const segmentsHtml = catOrder.map((catId) => {
    const hrs = weekOccs.filter((e) => e.category === catId).reduce((s, e) => s + e.duration, 0);
    if (!hrs || !totalHours) return '';
    const pct = Math.max(6, (hrs / totalHours) * 100);
    const meta = CATEGORIES.find((c) => c.id === catId);
    return `<span class="bento-bar-seg" style="width:${pct.toFixed(1)}%;background:${meta?.dot || '#6c837c'}" title="${meta?.label || catId}: ${hrs.toFixed(1)}h"></span>`;
  }).join('');

  // Scan Mon-Fri for open >= 90-minute focus blocks
  let openBlockCount = 0;
  let bestGapLabel = 'No 90m+ weekday gaps';
  let bestGapDur = 0;
  const startB = state.settings.startHour;
  const endB = state.settings.endHour;

  for (let d = 0; d < 5; d++) {
    const busy = weekOccs
      .filter((e) => e.day === d)
      .map((e) => [Math.max(startB, e.start), Math.min(endB, e.start + e.duration)])
      .filter(([s, e]) => e > s)
      .sort((a, b) => a[0] - b[0]);

    let cursor = startB;
    const gaps = [];
    for (const [s, e] of busy) {
      if (s - cursor >= 1.5) gaps.push([cursor, s]);
      cursor = Math.max(cursor, e);
    }
    if (endB - cursor >= 1.5) gaps.push([cursor, endB]);

    openBlockCount += gaps.length;
    for (const [gs, ge] of gaps) {
      if (ge - gs > bestGapDur) {
        bestGapDur = ge - gs;
        bestGapLabel = `${DAYS[d].short} · ${fmtHourFloat(gs, false)} – ${fmtHourFloat(ge, false)}`;
      }
    }
  }

  // Next up event
  const now = new Date();
  const todayIdx = getMondayIndex(now);
  const nowHour = now.getHours() + now.getMinutes() / 60;
  const order = getDisplayDayOrder();
  const todayPos = order.indexOf(todayIdx);
  const upcoming = [...weekOccs]
    .map((ev) => {
      let deltaDays = order.indexOf(ev.day) - todayPos;
      if (deltaDays < 0 || (deltaDays === 0 && ev.start + ev.duration <= nowHour)) deltaDays += 7;
      return { ev, score: deltaDays * 24 + ev.start };
    })
    .sort((a, b) => a.score - b.score);
  const nextEv = upcoming[0]?.ev || null;

  row.innerHTML = `
    <article class="bento-card">
      <div class="bento-top">
        <span class="eyebrow">WEEKLY LOAD</span>
        <span class="status-pill tabular">${weekOccs.length} events</span>
      </div>
      <div class="bento-value tabular">${roundedHours} hrs</div>
      <div class="bento-bar-track">${segmentsHtml || '<span class="bento-bar-seg" style="width:100%;background:var(--line)"></span>'}</div>
    </article>

    <article class="bento-card">
      <div class="bento-top">
        <span class="eyebrow">OPEN FOCUS WINDOWS</span>
        <span class="status-pill tabular">${openBlockCount} free (90m+)</span>
      </div>
      <div class="bento-value tabular">${bestGapDur ? `${bestGapDur.toFixed(1).replace(/\.0$/, '')}h longest` : 'Booked'}</div>
      <div class="bento-sub">${escapeHtml(bestGapLabel)}</div>
    </article>

    <article class="bento-card">
      <div class="bento-top">
        <span class="eyebrow">UP NEXT</span>
        <span class="pulse-dot" aria-hidden="true"></span>
      </div>
      ${nextEv ? `
        <button type="button" class="bento-next-btn" data-bento-ev="${escapeHtml(nextEv.eventId || nextEv.id)}" data-bento-date="${escapeHtml(nextEv.dateIso)}">
          <div style="font-size:13px;font-weight:750;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escapeHtml(nextEv.title)}</div>
          <div class="bento-sub">${DAYS[nextEv.day].short} · ${fmtRange(nextEv.start, nextEv.duration)}</div>
        </button>
      ` : `<div class="bento-sub">All clear for the week</div>`}
    </article>
  `;

  row.querySelector('.bento-next-btn')?.addEventListener('click', (e) => {
    openInspectorEdit(e.currentTarget.dataset.bentoEv, e.currentTarget.dataset.bentoDate);
  });
}

function renderEditorialRail() {
  const rail = document.getElementById('editorialRail');
  if (!rail) return;

  const viewDate = state.miniMonthDate || state.weekStart;
  const year = viewDate.getFullYear();
  const month = viewDate.getMonth();
  const monthLabel = viewDate.toLocaleDateString([], { month: 'long', year: 'numeric' });
  const firstOfMonth = new Date(year, month, 1);
  const startOffset = state.settings.weekStart === 'sun' ? firstOfMonth.getDay() : getMondayIndex(firstOfMonth);
  const gridOrigin = new Date(year, month, 1 - startOffset);

  const todayIso = toIsoDate(new Date());
  const weekStartIso = toIsoDate(getStartOfWeek(state.weekStart, state.settings.weekStart));
  const weekEndObj = new Date(state.weekStart.getFullYear(), state.weekStart.getMonth(), state.weekStart.getDate() + 6);
  const weekEndIso = toIsoDate(weekEndObj);

  const dayHeaders = state.settings.weekStart === 'sun'
    ? ['S', 'M', 'T', 'W', 'T', 'F', 'S']
    : ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

  const miniCells = Array.from({ length: 42 }, (_, i) => {
    const cellDate = new Date(gridOrigin.getFullYear(), gridOrigin.getMonth(), gridOrigin.getDate() + i);
    const iso = toIsoDate(cellDate);
    const outside = cellDate.getMonth() !== month;
    const isToday = iso === todayIso;
    const inWeek = iso >= weekStartIso && iso <= weekEndIso;
    const hasDot = state.events.some((ev) => doesEventOccurOnDate(ev, cellDate));
    return `
      <button type="button" class="mini-day-btn ${outside ? 'outside' : ''} ${inWeek ? 'in-week' : ''} ${isToday ? 'is-today' : ''} ${hasDot ? 'has-dot' : ''}" data-jump-iso="${iso}">
        ${cellDate.getDate()}
      </button>
    `;
  }).join('');

  const weekOccs = getWeekOccurrences(false);
  const catListHtml = CATEGORIES.map((cat) => {
    const hrs = cat.id === 'all'
      ? weekOccs.reduce((s, e) => s + e.duration, 0)
      : weekOccs.filter((e) => e.category === cat.id).reduce((s, e) => s + e.duration, 0);
    const active = state.activeCategory === cat.id ? 'active' : '';
    return `
      <button type="button" class="rail-cat-btn ${active}" data-rail-cat="${cat.id}">
        <span class="rail-cat-left"><span class="cat-dot" style="background:${cat.dot}"></span>${cat.label}</span>
        <span class="tabular">${hrs.toFixed(1).replace(/\.0$/, '')}h</span>
      </button>
    `;
  }).join('');

  rail.innerHTML = `
    <div class="rail-card">
      <div class="mini-month-head">
        <span class="mini-month-title">${escapeHtml(monthLabel)}</span>
        <div class="mini-nav-btns">
          <button type="button" class="mini-nav-btn" id="miniPrevMonth" aria-label="Previous month">‹</button>
          <button type="button" class="mini-nav-btn" id="miniNextMonth" aria-label="Next month">›</button>
        </div>
      </div>
      <div class="mini-weekdays">${dayHeaders.map((h) => `<span>${h}</span>`).join('')}</div>
      <div class="mini-days-grid">${miniCells}</div>
    </div>

    <div class="rail-card">
      <div class="eyebrow">CALENDAR INDEX</div>
      <div class="rail-cat-list">${catListHtml}</div>
    </div>
  `;

  rail.querySelector('#miniPrevMonth').onclick = () => {
    state.miniMonthDate = new Date(year, month - 1, 1);
    renderEditorialRail();
  };
  rail.querySelector('#miniNextMonth').onclick = () => {
    state.miniMonthDate = new Date(year, month + 1, 1);
    renderEditorialRail();
  };
  rail.querySelectorAll('.mini-day-btn').forEach((btn) => {
    btn.onclick = () => {
      const [y, m, d] = btn.dataset.jumpIso.split('-').map(Number);
      const picked = new Date(y, m - 1, d);
      state.weekStart = getStartOfWeek(picked, state.settings.weekStart);
      state.selectedDay = getMondayIndex(picked);
      state.miniMonthDate = new Date(y, m - 1, 1);
      renderAll();
    };
  });
  rail.querySelectorAll('.rail-cat-btn').forEach((btn) => {
    btn.onclick = () => {
      state.activeCategory = btn.dataset.railCat;
      renderAll();
    };
  });
}

function renderAll() {
  applyUiStyle();
  applyTheme();
  renderHeaderMeta();
  updateWeekLabels();
  renderCategoryFilters();
  renderInsights();
  renderBentoRow();
  renderEditorialRail();
  renderDayStrip();
  syncViewVisibility();
  renderCalendar();
  renderAgenda();
  const activePlugin = activePluginKey ? window.WORLD_PLUGINS?.[activePluginKey] : null;
  if (activePlugin && typeof activePlugin.onRender === 'function') {
    try {
      activePlugin.onRender(getWorldContext());
    } catch (err) {
      console.error('[world-plugin] onRender failed:', err);
    }
  }
}

/* ==========================================================================
   AI Model Catalog & Provider Status
   ========================================================================== */

const PROVIDER_SHORT_LABELS = {
  'workers-ai': 'Workers AI',
  gemini: 'Gemini',
  groq: 'Groq',
  openrouter: 'OpenRouter',
  sambanova: 'SambaNova',
  local: 'Local rules',
  'local-rules': 'Local rules',
  'local-fallback': 'Local rules'
};

const PROVIDER_BADGE_LABELS = {
  'workers-ai': 'Workers AI + Rules',
  gemini: 'Gemini + Rules',
  groq: 'Groq + Rules',
  openrouter: 'OpenRouter + Rules',
  sambanova: 'SambaNova + Rules',
  local: 'Local rules',
  'local-rules': 'Local rules',
  'local-fallback': 'Local rules'
};

function getProviderKeyFromSource(source) {
  const s = String(source || '').toLowerCase();
  if (s.startsWith('workers-ai')) return 'workers-ai';
  if (s.startsWith('gemini')) return 'gemini';
  if (s.startsWith('groq')) return 'groq';
  if (s.startsWith('openrouter')) return 'openrouter';
  if (s.startsWith('sambanova')) return 'sambanova';
  if (s.startsWith('local')) return 'local-rules';
  return '';
}

function formatSourcePill(source) {
  const key = getProviderKeyFromSource(source);
  return PROVIDER_SHORT_LABELS[key] || 'Smart AI';
}

function formatEngineBadge(source) {
  const key = getProviderKeyFromSource(source);
  return PROVIDER_BADGE_LABELS[key] || 'Local rules';
}

function getSelectedAiModelId() {
  return state.settings.aiModel || 'auto';
}

function getFallbackModelsCatalog() {
  return {
    defaultModelId: 'auto',
    resolvedAutoModelId: 'local/rules',
    providers: {
      local: {
        id: 'local',
        label: 'Local Deterministic Engine',
        configured: true,
        envVars: [],
        signupUrl: null,
        freeQuotaSummary: 'Unlimited · 0ms · 100% offline calendar rules'
      }
    },
    models: [
      {
        id: 'local/rules',
        provider: 'local',
        model: 'local-rules',
        label: 'Offline Local Rules',
        badge: '0ms · Offline',
        speedTier: 'instant',
        freeOnly: true,
        configured: true
      }
    ]
  };
}

function syncModelStatusUi() {
  const catalog = state.modelCatalog || getFallbackModelsCatalog();
  const models = Array.isArray(catalog.models) ? catalog.models : [];
  const providers = catalog.providers || {};
  const selectedId = getSelectedAiModelId();
  const effectiveId = selectedId === 'auto' ? (catalog.resolvedAutoModelId || 'local/rules') : selectedId;
  const model = models.find((m) => m.id === effectiveId) || models.find((m) => m.id === 'local/rules') || null;
  const provider = model ? providers[model.provider] : null;

  const pill = document.getElementById('chatModelStatusPill');
  const badge = document.getElementById('chatEngineBadge');

  if (!model || model.id === 'local/rules' || model.provider === 'local') {
    if (pill) {
      pill.textContent = 'Local rules';
      pill.classList.remove('is-ready');
      pill.title = provider?.freeQuotaSummary || '100% offline deterministic engine';
    }
    if (badge) badge.textContent = 'Local rules';
    return;
  }

  const shortProvider = PROVIDER_SHORT_LABELS[model.provider] || model.provider;
  if (model.configured === true) {
    if (pill) {
      pill.textContent = `${shortProvider} · Ready`;
      pill.classList.add('is-ready');
      pill.title = `${model.label} (${provider?.freeQuotaSummary || 'Ready'})`;
    }
    if (badge) badge.textContent = formatEngineBadge(model.provider);
  } else {
    const envHint = provider?.envVars?.[0] || 'API key';
    if (pill) {
      pill.textContent = `Needs ${envHint}`;
      pill.classList.remove('is-ready');
      pill.title = `Set ${provider?.envVars?.join(', ') || envHint} to enable ${model.label}; falls back to Local rules`;
    }
    if (badge) badge.textContent = 'Local rules';
  }
}

function populateModelSelect(catalog) {
  const select = document.getElementById('chatModelSelect');
  if (!select) return;
  const models = Array.isArray(catalog?.models) ? catalog.models : [];
  const providers = catalog?.providers || {};

  select.innerHTML = '';
  const autoOpt = document.createElement('option');
  autoOpt.value = 'auto';
  autoOpt.textContent = 'Auto (Best Free Available)';
  select.appendChild(autoOpt);

  const readyModels = models.filter((m) => m.configured === true);
  const unconfiguredModels = models.filter((m) => m.configured !== true);

  if (readyModels.length) {
    const readyGroup = document.createElement('optgroup');
    readyGroup.label = 'Ready Free Models';
    for (const m of readyModels) {
      const opt = document.createElement('option');
      opt.value = m.id;
      const pShort = PROVIDER_SHORT_LABELS[m.provider] || m.provider;
      opt.textContent = m.badge ? `${m.label} · ${pShort} (${m.badge})` : `${m.label} · ${pShort}`;
      readyGroup.appendChild(opt);
    }
    select.appendChild(readyGroup);
  }

  if (unconfiguredModels.length) {
    const needsKeyGroup = document.createElement('optgroup');
    needsKeyGroup.label = 'Needs API Key';
    for (const m of unconfiguredModels) {
      const opt = document.createElement('option');
      opt.value = m.id;
      const pShort = PROVIDER_SHORT_LABELS[m.provider] || m.provider;
      const keyHint = providers[m.provider]?.envVars?.[0] || 'API key';
      opt.textContent = `${m.label} · ${pShort} (needs ${keyHint})`;
      needsKeyGroup.appendChild(opt);
    }
    select.appendChild(needsKeyGroup);
  }

  const savedId = getSelectedAiModelId();
  const hasSaved = [...select.options].some((o) => o.value === savedId);
  select.value = hasSaved ? savedId : 'auto';
  if (!hasSaved && state.settings.aiModel !== 'auto') {
    state.settings.aiModel = 'auto';
    saveSettings();
  }
}

async function initAiModels() {
  let catalog = null;
  try {
    const resp = await fetch('/api/models', { cache: 'no-store' });
    if (!resp.ok) throw new Error('Models endpoint unavailable');
    const data = await resp.json();
    if (data && Array.isArray(data.models)) {
      catalog = data;
    }
  } catch {
    catalog = null;
  }
  state.modelCatalog = catalog || getFallbackModelsCatalog();
  populateModelSelect(state.modelCatalog);
  syncModelStatusUi();
}

/* ==========================================================================
   Natural-Language Parser & Multi-Turn Conversational AI Chatbox
   ========================================================================== */

function buildScheduleContext() {
  return getWeekOccurrences(false).slice(0, 120).map((o) => ({
    id: o.eventId || o.id,
    title: o.title,
    day: o.day,
    start: o.start,
    duration: o.duration,
    repeat: o.repeat,
    category: o.category,
    location: o.location || '',
    dateIso: o.dateIso
  }));
}

function buildSavedEventsContext() {
  return state.events.slice(0, 150).map((ev) => ({
    id: ev.id,
    title: ev.title,
    day: ev.day,
    start: ev.start,
    duration: ev.duration,
    repeat: ev.repeat,
    category: ev.category,
    color: ev.color || CATEGORY_TO_COLOR[ev.category] || 'mint',
    location: ev.location || '',
    notes: ev.notes || '',
    reminderMinutes: ev.reminderMinutes ?? null,
    startDate: ev.startDate || null,
    endDate: ev.endDate || null,
    exdates: Array.isArray(ev.exdates) ? [...ev.exdates] : []
  }));
}

function buildTasksContext() {
  return state.tasks.slice(0, 50).map((t) => ({
    id: t.id,
    title: t.title,
    durationMinutes: Number(t.durationMinutes) || 60,
    category: t.category || 'study',
    done: Boolean(t.done),
    status: t.status || (t.done ? 'done' : (t.scheduledEventId ? 'scheduled' : 'backlog')),
    scheduledEventId: t.scheduledEventId || null
  }));
}

function htmlToPlainText(html) {
  if (!html) return '';
  return String(html)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

function buildConversationHistory() {
  const turns = [];
  for (const m of state.chatMessages) {
    if (!m || m.id === 'msg-welcome' || m.typing) continue;
    const role = m.role === 'user' ? 'user' : 'assistant';
    let content = '';
    if (role === 'user') {
      content = String(m.text || '').trim();
    } else {
      const parts = [];
      const baseText = m.plainText ? String(m.plainText).trim() : htmlToPlainText(m.html);
      if (baseText) parts.push(baseText);
      if (m.draft?.status === 'added') parts.push(`[Added "${m.draft.title}"]`);
      else if (m.batchDraft?.status === 'added') parts.push(`[Added ${m.batchDraft.addedCount} events]`);
      else if (m.batchDraft?.status === 'draft') {
        const gCounts = new Map();
        for (const it of m.batchDraft.items || []) {
          const t = String(it?.title || 'Event').trim();
          gCounts.set(t, (gCounts.get(t) || 0) + 1);
        }
        const gDesc = [...gCounts.entries()].slice(0, 6).map(([t, c]) => `${t} x${c}`).join(', ');
        parts.push(`[Open batch proposal: ${m.batchDraft.items?.length || 0} events (${gDesc})]`);
      }
      else if (m.updateCard?.status === 'applied') parts.push('[Applied update]');
      else if (m.deletion?.status === 'deleted') parts.push(`[Deleted ${m.deletion.count || 1} event(s)]`);
      else if (m.compoundPlan?.status === 'applied') parts.push('[Applied compound plan]');
      else if (m.taskCard?.status === 'applied') parts.push(`[Applied task ${m.taskCard.op}]`);
      content = parts.join(' ').trim();
    }
    if (!content) continue;
    turns.push({ role, content: content.slice(0, 400) });
  }
  return turns.slice(-8);
}

function buildActiveProposal() {
  for (let i = state.chatMessages.length - 1; i >= 0; i--) {
    const m = state.chatMessages[i];
    if (!m || m.typing) continue;

    if (m.draft?.status === 'draft') {
      const d = m.draft;
      const summary = JSON.stringify({
        title: d.title,
        days: d.days,
        start: d.start,
        durationMinutes: d.durationMinutes,
        category: d.category,
        repeat: d.repeat,
        location: d.location || '',
        startDate: d.startDate || null
      }).slice(0, 1200);
      return { kind: 'draft', summary };
    }

    if (m.batchDraft?.status === 'draft') {
      const items = m.batchDraft.items || [];
      const groupMap = new Map();
      const daySet = new Set();
      let minDur = Infinity;
      let maxDur = 0;
      for (const it of items) {
        const title = String(it?.title || 'Event').trim();
        const category = it?.category || 'personal';
        const location = typeof it?.location === 'string' ? it.location.trim() : '';
        const key = `${title}::${category}::${location}`;
        const existing = groupMap.get(key);
        if (existing) {
          existing.count += 1;
        } else {
          groupMap.set(key, {
            title,
            category,
            ...(location ? { location } : {}),
            count: 1,
            recurrence: String(it?.repeat || 'Once').toLowerCase()
          });
        }
        for (const d of it?.days || []) {
          if (Number.isInteger(d)) daySet.add(d);
        }
        const dur = Number(it?.durationMinutes);
        if (Number.isFinite(dur) && dur > 0) {
          if (dur < minDur) minDur = dur;
          if (dur > maxDur) maxDur = dur;
        }
      }
      const allGroups = [...groupMap.values()];
      const payloadObj = {
        totalCount: items.length,
        groups: allGroups,
        days: [...daySet].sort((a, b) => a - b),
        durationRange: Number.isFinite(minDur) ? [minDur, maxDur] : [30, 90]
      };
      let summary = JSON.stringify(payloadObj);
      if (summary.length > 1180) {
        payloadObj.groups = allGroups.slice(0, 8).map((g) => ({ title: g.title, category: g.category, count: g.count }));
        summary = JSON.stringify(payloadObj).slice(0, 1200);
      }
      return { kind: 'batch', summary };
    }

    if (m.updateCard?.status === 'draft') {
      const items = (Array.isArray(m.updateCard.items) && m.updateCard.items.length
        ? m.updateCard.items
        : [m.updateCard]
      ).map((u) => ({
        targetId: u.targetId,
        targetTitle: u.targetTitle,
        scope: u.scope,
        occurrenceDate: u.occurrenceDate || null,
        afterTitle: u.afterTitle,
        after: u.after,
        changes: u.changes
      }));
      const summary = JSON.stringify({ count: items.length, items: items.slice(0, 8) }).slice(0, 1200);
      return { kind: 'update', summary };
    }

    if (m.deletion?.status === 'draft') {
      const d = m.deletion;
      const summary = JSON.stringify({
        mode: d.mode,
        occurrenceDate: d.occurrenceDate || null,
        all: d.all,
        events: (d.events || []).slice(0, 10).map((e) => ({ id: e.id, title: e.title, day: e.day, start: e.start }))
      }).slice(0, 1200);
      return { kind: 'delete', summary };
    }

    if (m.compoundPlan?.status === 'draft') {
      const steps = (m.compoundPlan.steps || []).map((s) => ({
        type: s.type,
        skipped: Boolean(s.skipped),
        op: s.op,
        count: s.items?.length ?? s.matched?.length ?? 0
      }));
      const summary = JSON.stringify({ steps }).slice(0, 1200);
      return { kind: 'compound', summary };
    }

    if (m.taskCard?.status === 'draft') {
      const t = m.taskCard;
      const summary = JSON.stringify({
        op: t.op,
        items: (t.items || []).slice(0, 10)
      }).slice(0, 1200);
      return { kind: 'task', summary };
    }
  }
  return null;
}

function normalizeLocalPlannerResponse(localRes, prompt, payload, meta = {}) {
  const source = meta.source || 'local-rules';
  const res = localRes && typeof localRes === 'object' ? { ...localRes } : { intent: 'create' };
  const intent = res.intent || 'create';

  const event = res.event ? { ...res.event, source } : null;
  const events = Array.isArray(res.events)
    ? res.events.map((ev) => ({ ...ev, source }))
    : (event ? [event] : []);
  const updates = Array.isArray(res.updates) && res.updates.length
    ? res.updates
    : (res.update ? [res.update] : []);
  const deleteCommand = res.deleteCommand
    || (intent === 'delete' ? parseDeleteCommand(prompt, { currentDate: payload.currentDate }) : null);
  const replyMessage = res.replyMessage ?? null;
  const suggestions = Array.isArray(res.suggestions) ? res.suggestions.filter((s) => typeof s === 'string' && s.trim()).slice(0, 4) : [];
  const taskAction = res.taskAction ?? null;

  let actions = Array.isArray(res.actions) && res.actions.length ? res.actions : null;
  if (!actions) {
    if (intent === 'delete') {
      actions = [{ type: 'delete', deleteCommand }];
    } else if (intent === 'update') {
      actions = [{ type: 'update', updates, clarificationNeeded: Boolean(res.clarificationNeeded), clarificationQuestion: res.clarificationQuestion || null }];
    } else if (intent === 'autofind') {
      actions = [{ type: 'autofind', autofind: res.autofind || null, event }];
    } else if (intent === 'query') {
      actions = [{
        type: 'query',
        queryType: res.queryType || 'agenda',
        answer: res.answer || '',
        suggestedSlots: res.suggestedSlots || [],
        matchedEvents: res.matchedEvents || []
      }];
    } else if (intent === 'reply') {
      actions = [{ type: 'reply', message: replyMessage || '', suggestions }];
    } else if (intent === 'task') {
      actions = [{ type: 'task', op: taskAction?.op || 'add', items: Array.isArray(taskAction?.items) ? taskAction.items : [] }];
    } else {
      actions = [{ type: 'create', items: events }];
    }
  }

  return {
    ...res,
    intent,
    actions,
    event,
    events,
    update: res.update || updates[0] || null,
    updates,
    deleteCommand,
    replyMessage,
    suggestions,
    taskAction,
    source,
    modelId: meta.modelId || 'local/rules',
    provider: meta.provider || 'local',
    fallbackUsed: Boolean(meta.fallbackUsed),
    fallbackReason: meta.fallbackReason ?? null,
    warning: meta.warning ?? null,
    attempts: Array.isArray(res.attempts) ? res.attempts : (Array.isArray(meta.attempts) ? meta.attempts : []),
    compilerNotes: Array.isArray(res.compilerNotes) ? res.compilerNotes : (Array.isArray(meta.compilerNotes) ? meta.compilerNotes : [])
  };
}

async function parseEventPrompt(prompt, options = {}) {
  const selectedModelId = getSelectedAiModelId();
  const conversationHistory = Array.isArray(options.conversationHistory) ? options.conversationHistory : [];
  const activeProposal = options.activeProposal ?? null;
  const payload = {
    prompt,
    modelId: selectedModelId,
    currentDate: toIsoDate(new Date()),
    weekStart: toIsoDate(state.weekStart),
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
    startHour: state.settings.startHour,
    endHour: state.settings.endHour,
    conversationHistory,
    activeProposal,
    scheduleContext: buildScheduleContext(),
    savedEventsContext: buildSavedEventsContext(),
    tasksContext: buildTasksContext()
  };

  if (selectedModelId === 'local/rules') {
    const badge = document.getElementById('chatEngineBadge');
    if (badge) badge.textContent = 'Local rules';
    const localRes = parsePlannerCommand(prompt, payload);
    return normalizeLocalPlannerResponse(localRes, prompt, payload, {
      source: 'local-rules',
      modelId: 'local/rules',
      provider: 'local',
      fallbackUsed: false,
      fallbackReason: null,
      warning: null,
      attempts: [],
      compilerNotes: []
    });
  }

  const fetchStartedAt = Date.now();
  let lastStatus = null;
  let lastErrorDetail = '';
  let lastFallbackReason = 'provider_error';
  let lastServerMessage = '';

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await fetch('/api/parse', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        ...(options.signal ? { signal: options.signal } : {})
      });
      if (!response.ok) {
        lastStatus = response.status;
        lastErrorDetail = `HTTP ${response.status}`;
        try {
          const errJson = await response.json();
          if (errJson?.error) lastServerMessage = String(errJson.error);
          if (errJson?.code === 'rate_limited') lastFallbackReason = 'rate_limited';
        } catch {
          // ignore non-JSON error bodies
        }
        if (response.status === 429) {
          lastFallbackReason = 'rate_limited';
          break;
        }
        if (response.status === 413) {
          break;
        }
        if (response.status >= 500 && attempt === 0) {
          await new Promise((resolve) => setTimeout(resolve, 350));
          continue;
        }
        throw new Error(lastErrorDetail);
      }
      const data = await response.json();
      const source = data.source || 'local-rules';
      const badge = document.getElementById('chatEngineBadge');
      if (badge) {
        badge.textContent = formatEngineBadge(source);
      }
      const event = data.event ? { ...data.event, source } : null;
      const events = Array.isArray(data.events) ? data.events.map((ev) => ({ ...ev, source })) : (event ? [event] : []);
      const updates = Array.isArray(data.updates) && data.updates.length
        ? data.updates
        : (data.update ? [data.update] : []);
      return {
        ...data,
        intent: data.intent || 'create',
        actions: Array.isArray(data.actions) ? data.actions : [],
        event,
        events,
        update: data.update || updates[0] || null,
        updates,
        replyMessage: data.replyMessage ?? null,
        suggestions: Array.isArray(data.suggestions) ? data.suggestions : [],
        taskAction: data.taskAction ?? null,
        attempts: Array.isArray(data.attempts) ? data.attempts : [],
        compilerNotes: Array.isArray(data.compilerNotes) ? data.compilerNotes : [],
        source
      };
    } catch (err) {
      if (err?.name === 'AbortError' || options.signal?.aborted) {
        return { cancelled: true };
      }
      if (!lastErrorDetail && err?.message) {
        lastErrorDetail = String(err.message);
      }
      if (attempt === 0 && !lastStatus) {
        await new Promise((resolve) => setTimeout(resolve, 350));
        continue;
      }
    }
  }

  const badge = document.getElementById('chatEngineBadge');
  if (badge) badge.textContent = 'Local rules';
  const localRes = parsePlannerCommand(prompt, payload);
  const elapsedMs = Date.now() - fetchStartedAt;
  const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
  const warningText = offline
    ? 'Browser is offline — used local rules.'
    : lastStatus === 429
      ? `${lastServerMessage || 'Rate limit reached'} Used local rules.`
      : lastStatus === 413
        ? 'Request was too large — used local rules.'
        : lastStatus
          ? `AI server returned HTTP ${lastStatus} — used local rules.`
          : `Could not reach AI server (${lastErrorDetail || 'network error'}) — used local rules.`;
  return normalizeLocalPlannerResponse(localRes, prompt, payload, {
    source: 'local-rules',
    modelId: 'local/rules',
    provider: 'local',
    fallbackUsed: true,
    fallbackReason: lastFallbackReason,
    warning: warningText,
    attempts: [{
      modelId: selectedModelId,
      provider: 'network',
      status: 'error',
      reason: offline ? 'offline' : (lastStatus ? `http_${lastStatus}` : 'network_error'),
      ms: elapsedMs
    }],
    compilerNotes: []
  });
}

function buildFallbackNoticeHtml(res) {
  if (!res || !res.fallbackUsed) return '';
  const reasonMap = {
    unconfigured_key: 'API key not configured for this provider — fell back to local rules.',
    rate_limited: 'Free-tier rate limit reached — fell back to local rules.',
    timeout: 'AI provider timed out — fell back to local rules.',
    invalid_json: 'AI provider returned invalid JSON — fell back to local rules.',
    provider_error: 'AI provider unavailable — fell back to local rules.',
    unknown_model: 'Selected model is unavailable — fell back to local rules.'
  };
  const text = res.warning || reasonMap[res.fallbackReason] || 'Fell back to local rules.';
  return `<div class="chat-fallback-notice" role="status">⚠ ${escapeHtml(text)}</div>`;
}

function normalizeRepeatLabel(rec) {
  const map = { once: 'Once', weekly: 'Weekly', biweekly: 'Biweekly', weekdays: 'Weekdays', daily: 'Daily' };
  return map[String(rec || 'once').toLowerCase()] || 'Once';
}

function computeDraftMidnightSplit(draft) {
  if (!draft || draft.start === null || draft.start === undefined) {
    return { crossesMidnight: false, overflowMinutes: 0, day1Duration: 1, day2Duration: 0 };
  }
  const totalHours = Math.max(0.25, (draft.durationMinutes || 60) / 60);
  const rawEnd = draft.start + totalHours;
  const computedOverflowMins = rawEnd > 24 + 0.001 ? Math.round((rawEnd - 24) * 60) : 0;
  const parsedOverflowMins = Number(draft.overflowMinutes) > 0 ? Number(draft.overflowMinutes) : 0;
  const overflowMinutes = computedOverflowMins > 0
    ? computedOverflowMins
    : (draft.crossesMidnight ? parsedOverflowMins : 0);
  const crossesMidnight = overflowMinutes > 0;
  if (!crossesMidnight) {
    return {
      crossesMidnight: false,
      overflowMinutes: 0,
      day1Duration: Math.min(Math.max(0.25, 24 - draft.start), totalHours),
      day2Duration: 0
    };
  }
  return {
    crossesMidnight: true,
    overflowMinutes,
    day1Duration: Math.max(0.25, snap15(24 - draft.start)),
    day2Duration: Math.max(0.25, snap15(overflowMinutes / 60))
  };
}

function collectDayGhosts(draft, dayIndex, colDateIso) {
  if (!draft || draft.start === null || draft.start === undefined || !Array.isArray(draft.days) || !draft.days.length) {
    return [];
  }
  const split = computeDraftMidnightSplit(draft);
  const ghosts = [];
  const titleBase = draft.title || 'New event';

  const hasExplicitDates = draft.repeat === 'Once'
    && ((Array.isArray(draft.dates) && draft.dates.length > 0) || (isValidIsoDate(draft.startDate) && draft.days.length === 1));

  if (hasExplicitDates && colDateIso) {
    draft.days.forEach((dIdx, idx) => {
      const targetIso = draft.dates?.[idx] || (draft.days.length === 1 ? draft.startDate : null) || toIsoDate(getDateForDayIndex(dIdx));
      if (targetIso === colDateIso) {
        ghosts.push({
          title: titleBase,
          start: draft.start,
          durationHours: split.crossesMidnight ? split.day1Duration : (draft.durationMinutes || 60) / 60,
          category: draft.category
        });
      }
      if (split.crossesMidnight && split.day2Duration > 0 && isValidIsoDate(targetIso) && addDaysIso(targetIso, 1) === colDateIso) {
        ghosts.push({
          title: `${titleBase} (cont.)`,
          start: 0,
          durationHours: split.day2Duration,
          category: draft.category
        });
      }
    });
    return ghosts;
  }

  if (draft.days.includes(dayIndex)) {
    ghosts.push({
      title: titleBase,
      start: draft.start,
      durationHours: split.crossesMidnight ? split.day1Duration : (draft.durationMinutes || 60) / 60,
      category: draft.category
    });
  }
  if (split.crossesMidnight && split.day2Duration > 0 && draft.days.includes((dayIndex + 6) % 7)) {
    ghosts.push({
      title: `${titleBase} (cont.)`,
      start: 0,
      durationHours: split.day2Duration,
      category: draft.category
    });
  }
  return ghosts;
}

function detectDraftConflicts(weekOccs, draft) {
  if (!draftIsReady(draft)) return [];
  const split = computeDraftMidnightSplit(draft);
  const hits = [];
  const seenKeys = new Set();
  const pushUnique = (list) => {
    for (const occ of list) {
      const key = occ.occurrenceKey || `${occ.id}::${occ.dateIso}`;
      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        hits.push(occ);
      }
    }
  };

  if (draft.repeat === 'Once' && Array.isArray(draft.dates) && draft.dates.length) {
    draft.days.forEach((dayIdx, idx) => {
      const dateIso = draft.dates[idx] || (draft.days.length === 1 ? draft.startDate : null);
      pushUnique(detectConflicts(weekOccs, {
        days: [dayIdx],
        dateIso: isValidIsoDate(dateIso) ? dateIso : undefined,
        start: draft.start,
        duration: split.crossesMidnight ? split.day1Duration : (draft.durationMinutes || 60) / 60
      }));
      if (split.crossesMidnight && split.day2Duration > 0) {
        pushUnique(detectConflicts(weekOccs, {
          days: [(dayIdx + 1) % 7],
          dateIso: isValidIsoDate(dateIso) ? addDaysIso(dateIso, 1) : undefined,
          start: 0,
          duration: split.day2Duration
        }));
      }
    });
    return hits;
  }

  pushUnique(detectConflicts(weekOccs, {
    days: draft.days,
    start: draft.start,
    duration: split.crossesMidnight ? split.day1Duration : (draft.durationMinutes || 60) / 60
  }));

  if (split.crossesMidnight && split.day2Duration > 0) {
    const day2Days = [...new Set(draft.days.map((x) => (x + 1) % 7))];
    pushUnique(detectConflicts(weekOccs, {
      days: day2Days,
      start: 0,
      duration: split.day2Duration
    }));
  }
  return hits;
}

function parsedToDraft(parsed) {
  const excludeDays = Array.isArray(parsed.excludeDays)
    ? [...new Set(parsed.excludeDays.filter((n) => Number.isInteger(n) && n >= 0 && n <= 6))]
    : [];

  let days = Array.isArray(parsed.recurrenceDays) && parsed.recurrenceDays.length
    ? [...new Set(parsed.recurrenceDays)].filter((n) => n >= 0 && n <= 6)
    : (parsed.dayOfWeek !== null && parsed.dayOfWeek !== undefined ? [parsed.dayOfWeek] : []);

  if (!days.length && parsed.recurrence === 'weekdays') days = [0, 1, 2, 3, 4];
  else if (!days.length && parsed.recurrence === 'daily') days = [0, 1, 2, 3, 4, 5, 6];

  if (excludeDays.length && days.length) {
    days = days.filter((d) => !excludeDays.includes(d));
  }

  const rawStart = parsed.startTime ? timeInputToFloat(parsed.startTime) : null;
  const start = rawStart !== null ? Math.min(23.75, snap15(rawStart)) : null;
  const isClampedStart = rawStart !== null && rawStart > 23.75;
  const durationMinutes = Math.max(15, Math.round((parsed.durationMinutes || 60) / 15) * 15);
  const dates = Array.isArray(parsed.dates)
    ? parsed.dates.filter(isValidIsoDate)
    : (isValidIsoDate(parsed.date) ? [parsed.date] : (isValidIsoDate(parsed.startDate) ? [parsed.startDate] : []));

  const computedOverflow = start !== null && start + durationMinutes / 60 > 24.001
    ? Math.round((start + durationMinutes / 60 - 24) * 60)
    : 0;
  const parsedOverflow = Number(parsed.overflowMinutes) > 0 ? Number(parsed.overflowMinutes) : 0;
  const overflowMinutes = computedOverflow > 0
    ? computedOverflow
    : (!isClampedStart && parsed.crossesMidnight ? parsedOverflow : 0);
  const crossesMidnight = overflowMinutes > 0;

  return {
    title: (parsed.title || '').trim() || 'New event',
    days: days.sort((a, b) => a - b),
    start,
    durationMinutes,
    category: CATEGORY_TO_COLOR[parsed.category] ? parsed.category : 'personal',
    repeat: normalizeRepeatLabel(parsed.recurrence),
    location: parsed.location || '',
    startDate: parsed.startDate || dates[0] || null,
    dates,
    excludeDays,
    crossesMidnight,
    overflowMinutes,
    reminderMinutes: parsed.reminderMinutes ?? null,
    source: parsed.source || 'local',
    status: 'draft' // 'draft' | 'added' | 'dismissed'
  };
}

function mergeFollowUpDraft(pending, parsed) {
  const next = parsedToDraft(parsed);
  const hasNewDays = next.days.length > 0;
  const hasNewStart = next.start !== null;
  const rawNextStart = parsed.startTime ? timeInputToFloat(parsed.startTime) : null;
  const isClampedStart = rawNextStart !== null && rawNextStart > 23.75;
  const meaningfulTitle = parsed.title && parsed.title.toLowerCase() !== 'new event' && parsed.title.trim().length > 1;
  const mergedStart = hasNewStart ? Math.min(23.75, next.start) : pending.start;
  const mergedDurationMinutes = parsed.durationMinutes ? next.durationMinutes : pending.durationMinutes;

  const computedOverflow = mergedStart !== null && mergedStart + mergedDurationMinutes / 60 > 24.001
    ? Math.round((mergedStart + mergedDurationMinutes / 60 - 24) * 60)
    : 0;
  const overflowMinutes = (parsed.durationMinutes || hasNewStart)
    ? (computedOverflow > 0
        ? computedOverflow
        : (!isClampedStart && parsed.durationMinutes && parsed.crossesMidnight && next.overflowMinutes > 0
            ? next.overflowMinutes
            : 0))
    : (computedOverflow > 0 ? computedOverflow : (pending.overflowMinutes || 0));

  return {
    ...pending,
    title: pending.title === 'New event' && meaningfulTitle ? next.title : pending.title,
    days: hasNewDays ? next.days : pending.days,
    start: mergedStart,
    durationMinutes: mergedDurationMinutes,
    repeat: parsed.recurrence && parsed.recurrence !== 'once' ? next.repeat : pending.repeat,
    category: parsed.category && parsed.category !== 'personal' ? next.category : pending.category,
    location: next.location || pending.location,
    startDate: (hasNewDays && next.startDate) ? next.startDate : (pending.startDate || next.startDate || null),
    dates: (hasNewDays && next.dates?.length) ? next.dates : (pending.dates || []),
    excludeDays: next.excludeDays?.length ? next.excludeDays : (pending.excludeDays || []),
    crossesMidnight: overflowMinutes > 0,
    overflowMinutes,
    reminderMinutes: next.reminderMinutes ?? pending.reminderMinutes ?? null,
    source: next.source,
    status: 'draft'
  };
}

function isSlotFollowUpReply(text, pending, parsedRes) {
  if (!pending) return false;
  if (parsedRes?.intent && parsedRes.intent !== 'create') return false;
  const trimmed = String(text || '').trim();
  if (/^(?:(?:please|can you|could you|would you)\s+)*(?:add|create|schedule|book|put|set up|make|plan|find|auto[-\s]?schedule|move|reschedule|shift|delete|remove|cancel|show|list|what|when|how)\b/i.test(trimmed)) {
    return false;
  }
  const parsedEvent = parsedRes?.event || parsedRes;
  const nextTitle = String(parsedEvent?.title || '').trim();
  const pendingTitle = String(pending.title || '').trim();
  if (
    nextTitle
    && nextTitle.toLowerCase() !== 'new event'
    && nextTitle.length > 1
    && pendingTitle.toLowerCase() !== 'new event'
    && nextTitle.toLowerCase() !== pendingTitle.toLowerCase()
  ) {
    return false;
  }
  return true;
}

function draftIsReady(draft) {
  return Boolean(draft && draft.title.trim() && draft.days.length > 0 && draft.start !== null);
}

function materializeDraftEvents(d) {
  if (!draftIsReady(d)) return [];
  const color = CATEGORY_TO_COLOR[d.category] || 'mint';
  const title = d.title.trim();
  const split = computeDraftMidnightSplit(d);
  const hasExclusions = Array.isArray(d.excludeDays) && d.excludeDays.length > 0;
  const isCanonicalDaily = d.repeat === 'Daily' && d.days.length === 7 && !hasExclusions;
  const isCanonicalWeekdays = d.repeat === 'Weekdays'
    && d.days.length === 5
    && [0, 1, 2, 3, 4].every((x) => d.days.includes(x))
    && !hasExclusions;

  const makeRec = ({ day, start, duration, repeat, startDate, recTitle }) => normalizeEventRecord({
    id: makeId(),
    title: recTitle,
    day,
    start,
    duration,
    color,
    category: d.category,
    repeat,
    startDate,
    boundedStart: repeat === 'Once' || repeat === 'Biweekly',
    location: (d.location || '').trim(),
    notes: '',
    reminderMinutes: d.reminderMinutes ?? null
  }, state.events.length, state.weekStart, state.settings.weekStart);

  const records = [];

  if (isCanonicalDaily) {
    const anchorDay = d.days[0] ?? 0;
    const day1Date = d.startDate || toIsoDate(getDateForDayIndex(anchorDay));
    records.push(makeRec({
      day: anchorDay,
      start: d.start,
      duration: split.crossesMidnight ? split.day1Duration : Math.max(0.25, d.durationMinutes / 60),
      repeat: 'Daily',
      startDate: day1Date,
      recTitle: title
    }));
    if (split.crossesMidnight && split.day2Duration > 0) {
      records.push(makeRec({
        day: (anchorDay + 1) % 7,
        start: 0,
        duration: split.day2Duration,
        repeat: 'Daily',
        startDate: isValidIsoDate(day1Date) ? addDaysIso(day1Date, 1) : toIsoDate(getDateForDayIndex((anchorDay + 1) % 7)),
        recTitle: `${title} (cont.)`
      }));
    }
    return records;
  }

  if (isCanonicalWeekdays) {
    const day1Date = d.startDate || toIsoDate(getDateForDayIndex(0));
    records.push(makeRec({
      day: 0,
      start: d.start,
      duration: split.crossesMidnight ? split.day1Duration : Math.max(0.25, d.durationMinutes / 60),
      repeat: 'Weekdays',
      startDate: day1Date,
      recTitle: title
    }));
    if (split.crossesMidnight && split.day2Duration > 0) {
      for (const spillDay of [1, 2, 3, 4, 5]) {
        records.push(makeRec({
          day: spillDay,
          start: 0,
          duration: split.day2Duration,
          repeat: 'Weekly',
          startDate: toIsoDate(getDateForDayIndex(spillDay)),
          recTitle: `${title} (cont.)`
        }));
      }
    }
    return records;
  }

  const effectiveRepeat = (d.repeat === 'Daily' || d.repeat === 'Weekdays') ? 'Weekly' : d.repeat;
  d.days.forEach((dayIdx, idx) => {
    const explicitDate = Array.isArray(d.dates) && isValidIsoDate(d.dates[idx]) ? d.dates[idx] : null;
    const dateIso = explicitDate
      || (d.days.length === 1 && isValidIsoDate(d.startDate) ? d.startDate : null)
      || toIsoDate(getDateForDayIndex(dayIdx));

    records.push(makeRec({
      day: dayIdx,
      start: d.start,
      duration: split.crossesMidnight ? split.day1Duration : Math.max(0.25, d.durationMinutes / 60),
      repeat: effectiveRepeat,
      startDate: dateIso,
      recTitle: title
    }));

    if (split.crossesMidnight && split.day2Duration > 0) {
      const nextDayIdx = (dayIdx + 1) % 7;
      const nextDateIso = isValidIsoDate(dateIso)
        ? addDaysIso(dateIso, 1)
        : toIsoDate(getDateForDayIndex(nextDayIdx));
      records.push(makeRec({
        day: nextDayIdx,
        start: 0,
        duration: split.day2Duration,
        repeat: effectiveRepeat,
        startDate: nextDateIso,
        recTitle: `${title} (cont.)`
      }));
    }
  });

  return records;
}

function ensureWeekVisibleForDraft(draft) {
  if (!draft || draft.repeat !== 'Once') return false;
  const targetIso = (Array.isArray(draft.dates) && draft.dates.find(isValidIsoDate))
    || (isValidIsoDate(draft.startDate) ? draft.startDate : null);
  if (!targetIso) return false;
  const targetDate = parseIsoDate(targetIso);
  if (!targetDate) return false;

  const targetWeekStart = getStartOfWeek(targetDate, state.settings.weekStart);
  if (toIsoDate(targetWeekStart) !== toIsoDate(state.weekStart)) {
    state.weekStart = targetWeekStart;
    state.selectedDay = getMondayIndex(targetDate);
    state.miniMonthDate = new Date(targetDate.getFullYear(), targetDate.getMonth(), 1);
    return true;
  }
  return false;
}

function buildAssistantSummaryHtml(draft) {
  const dayNames = draft.days.map((d) => DAYS[d].short).join(', ');
  const durHours = draft.durationMinutes / 60;

  if (!draftIsReady(draft)) {
    const missing = [];
    if (!draft.days.length) missing.push('which day(s)');
    if (draft.start === null) missing.push('what start time');
    return `<p>Got <strong>${escapeHtml(draft.title)}</strong> — ${missing.join(' and ')} should I put it on?</p><p>Reply here (for example <em>"Thursday at 3:30pm"</em>) or pick directly below.</p>`;
  }

  return `<p>Ready to schedule <strong>${escapeHtml(draft.title)}</strong> on <strong>${escapeHtml(dayNames)}</strong> from <strong>${fmtRange(draft.start, durHours)}</strong> (${draft.durationMinutes} min · ${escapeHtml(draft.category)}).</p><p>Previewing on your calendar — adjust anything below or click <strong>Add to schedule</strong>.</p>`;
}

function collectExcludeDatesFromCommand(command) {
  const dates = [];
  if (Array.isArray(command?.excludeDates)) dates.push(...command.excludeDates);
  if (Array.isArray(command?.targets)) {
    for (const t of command.targets) {
      if (Array.isArray(t?.excludeDates)) dates.push(...t.excludeDates);
    }
  }
  return [...new Set(dates.filter(isValidIsoDate))];
}

function collectExcludeDaysFromCommand(command) {
  const days = [];
  if (Array.isArray(command?.excludeDays)) days.push(...command.excludeDays);
  if (Array.isArray(command?.targets)) {
    for (const t of command.targets) {
      if (Array.isArray(t?.excludeDays)) days.push(...t.excludeDays);
    }
  }
  return [...new Set(days.filter((n) => Number.isInteger(n) && n >= 0 && n <= 6))];
}

function buildDeleteReply(command, extraMeta = {}) {
  const fallbackHtml = extraMeta.fallbackHtml || '';
  const traceProp = extraMeta.trace ? { trace: extraMeta.trace } : {};
  if (!command || command.question) {
    return {
      role: 'assistant',
      html: `<p>${escapeHtml(command?.question || 'Which event should I remove?')}</p>`,
      fallbackHtml,
      ...traceProp
    };
  }

  const { matched, unmatchedLabels, selectAll } = matchEventsForDeleteCommand(command, state.events);
  if (!matched.length) {
    return {
      role: 'assistant',
      html: `<p>No saved events match <strong>${escapeHtml(command.title || 'that request')}</strong> with those details.</p>`,
      fallbackHtml,
      ...traceProp
    };
  }

  const excludeDates = collectExcludeDatesFromCommand(command);
  if (excludeDates.length && matched.some((ev) => ev.repeat !== 'Once' && excludeDates.some((dt) => doesEventOccurOnDate(ev, dt)))) {
    return {
      role: 'assistant',
      html: `<p>One or more matching entries are recurring series, so excluding specific dates (${escapeHtml(excludeDates.join(', '))}) cannot be applied without splitting the series. Specify a single date to skip instead, for example “Delete Gym on ${escapeHtml(excludeDates[0])}”.</p>`,
      fallbackHtml,
      ...traceProp
    };
  }

  const events = matched.map((event) => ({
    ...event,
    exdates: Array.isArray(event.exdates) ? [...event.exdates] : []
  }));
  const partialNote = unmatchedLabels.length
    ? ` (no matches found for ${unmatchedLabels.map((l) => `<strong>${escapeHtml(l)}</strong>`).join(', ')})`
    : '';
  const mode = command.mode || (command.occurrenceDate ? 'single-occurrence' : 'series');
  const occurrenceDate = command.occurrenceDate || null;
  const excludeDays = collectExcludeDaysFromCommand(command);

  return {
    role: 'assistant',
    html: selectAll
      ? `<p>Review the saved entries below, then confirm deletion${partialNote}.</p>`
      : '<p>Several entries match. Choose the one you want to delete.</p>',
    fallbackHtml,
    ...traceProp,
    deletion: {
      events,
      all: selectAll,
      selectedIndex: selectAll ? 0 : null,
      mode,
      occurrenceDate,
      excludeDays,
      source: extraMeta.source || 'local-rules',
      status: 'draft'
    }
  };
}

function eventCountLabel(count) {
  return `${count} ${count === 1 ? 'event' : 'events'}`;
}

function renderDeleteCard(msg) {
  const deletion = msg.deletion;
  if (deletion.status !== 'draft') {
    const labels = {
      deleted: deletion.mode === 'single-occurrence' && deletion.occurrenceDate
        ? `Skipped ${eventCountLabel(deletion.count)} on ${escapeHtml(deletion.occurrenceDate)}`
        : `Deleted ${eventCountLabel(deletion.count)}`,
      dismissed: 'Deletion dismissed',
      changed: 'These entries changed. Send the delete command again to review them.',
      undone: 'Deletion undone'
    };
    return `<div class="chat-event-card settled"><div class="chat-settled-bar">${labels[deletion.status]}</div></div>`;
  }

  const chooseOne = !deletion.all && deletion.events.length > 1;
  const entries = deletion.events.map((event, index) => {
    const details = [DAYS[event.day].full, fmtRange(event.start, event.duration), event.repeat];
    if (event.location) details.push(event.location);
    if (deletion.mode === 'single-occurrence' && deletion.occurrenceDate) {
      details.push(`Skip ${deletion.occurrenceDate} only`);
    } else if (deletion.excludeDays?.length) {
      details.push(`Except ${deletion.excludeDays.map((d) => DAYS[d].short).join(', ')}`);
    }
    const body = `<span><strong>${escapeHtml(event.title)}</strong><small>${escapeHtml(details.join(' · '))}</small></span>`;
    if (!chooseOne) return `<li>${body}</li>`;
    return `<li><label>
      <input type="radio" name="${escapeHtml(msg.id)}" value="${index}" ${deletion.selectedIndex === index ? 'checked' : ''}>
      ${body}
    </label></li>`;
  }).join('');
  const count = deletion.all ? deletion.events.length : 1;
  const actionLabel = deletion.mode === 'single-occurrence' && deletion.occurrenceDate
    ? `Skip ${eventCountLabel(count)} on ${deletion.occurrenceDate}`
    : `Delete ${eventCountLabel(count)}`;

  return `
    <div class="chat-event-card" data-delete-msg="${escapeHtml(msg.id)}">
      <div class="chat-card-head">
        <span class="field-label">Review deletion</span>
        <span class="status-pill">${escapeHtml(formatSourcePill(deletion.source))}</span>
      </div>
      <ul class="chat-delete-list" aria-label="Matching calendar entries">${entries}</ul>
      <div class="chat-card-actions">
        <button type="button" class="secondary-btn chat-delete-dismiss">Dismiss</button>
        <button type="button" class="danger-btn chat-delete-confirm" ${deletion.selectedIndex === null ? 'disabled' : ''}>
          ${escapeHtml(actionLabel)}
        </button>
      </div>
    </div>`;
}

function applyDeleteExecution(selectedEvents, { mode = 'series', occurrenceDate = null, excludeDays = [] } = {}) {
  let touchedCount = 0;
  const excludeDaySet = new Set(Array.isArray(excludeDays) ? excludeDays : []);
  const toRemoveIds = new Set();
  const replacementRecords = [];

  for (const target of selectedEvents) {
    const live = state.events.find((e) => e.id === target.id);
    if (!live) continue;

    if (mode === 'single-occurrence' && isValidIsoDate(occurrenceDate)) {
      if (live.repeat && live.repeat !== 'Once') {
        live.exdates = [...new Set([...(live.exdates || []), occurrenceDate])];
        touchedCount++;
      } else {
        toRemoveIds.add(live.id);
        touchedCount++;
      }
      continue;
    }

    if (excludeDaySet.size > 0 && (live.repeat === 'Daily' || live.repeat === 'Weekdays')) {
      const baseDays = live.repeat === 'Daily' ? [0, 1, 2, 3, 4, 5, 6] : [0, 1, 2, 3, 4];
      const remainingDays = baseDays.filter((d) => !excludeDaySet.has(d));
      toRemoveIds.add(live.id);
      for (const remDay of remainingDays) {
        replacementRecords.push(normalizeEventRecord({
          ...live,
          id: makeId(),
          uid: undefined,
          day: remDay,
          repeat: 'Weekly',
          startDate: toIsoDate(getDateForDayIndex(remDay)),
          boundedStart: false,
          exdates: [...(live.exdates || [])]
        }, state.events.length, state.weekStart, state.settings.weekStart));
      }
      touchedCount++;
      continue;
    }

    toRemoveIds.add(live.id);
    touchedCount++;
  }

  if (toRemoveIds.size > 0 || replacementRecords.length > 0) {
    state.events = [
      ...state.events.filter((event) => !toRemoveIds.has(event.id)),
      ...replacementRecords
    ];
  }

  return { touchedCount };
}

function commitChatDeletion(deletion) {
  const singleEvent = deletion.events[deletion.selectedIndex];
  if (deletion.status !== 'draft' || (!deletion.all && !singleEvent)) return;

  const selected = deletion.all ? deletion.events : [singleEvent];
  const targets = new Map(selected.map((event) => [event.id, event]));
  const matchedLive = state.events.filter((event) => targets.has(event.id));
  const reviewedFields = ['title', 'day', 'start', 'duration', 'repeat', 'location'];
  if (matchedLive.length !== targets.size || matchedLive.some((event) =>
    reviewedFields.some((field) => event[field] !== targets.get(event.id)[field])
  )) {
    deletion.status = 'changed';
    renderChatMessages();
    return;
  }

  const previousSnapshot = cloneEventsList(state.events);
  pushUndoState(`delete ${eventCountLabel(selected.length)}`);

  const { touchedCount } = applyDeleteExecution(selected, {
    mode: deletion.mode,
    occurrenceDate: deletion.occurrenceDate,
    excludeDays: deletion.excludeDays
  });

  try {
    saveEvents(state.events);
  } catch {
    state.events = cloneEventsList(previousSnapshot);
    state.undoStack.pop();
    syncUndoButtons();
    showToast('Could not save the deletion. Try again.');
    return;
  }

  deletion.count = touchedCount;
  deletion.status = 'deleted';
  renderChatMessages();
  renderAll();
  const toastLabel = deletion.mode === 'single-occurrence' && deletion.occurrenceDate
    ? `Skipped ${eventCountLabel(touchedCount)} on ${deletion.occurrenceDate}`
    : `Deleted ${eventCountLabel(touchedCount)}`;
  showToast(toastLabel, () => {
    state.events = cloneEventsList(previousSnapshot);
    saveEvents();
    deletion.status = 'undone';
    renderChatMessages();
    renderAll();
  });
}

function normalizeUpdateItem(u) {
  const liveEv = state.events.find((x) => x.id === u.targetId);
  const before = {
    day: u.before?.day ?? liveEv?.day ?? 0,
    start: u.before?.start ?? liveEv?.start ?? 9,
    duration: u.before?.duration ?? liveEv?.duration ?? 1,
    title: u.before?.title ?? liveEv?.title ?? u.targetTitle ?? 'Event',
    repeat: normalizeRepeatLabel(u.before?.repeat ?? liveEv?.repeat ?? 'Once'),
    category: u.before?.category ?? liveEv?.category ?? 'personal',
    color: u.before?.color ?? liveEv?.color ?? CATEGORY_TO_COLOR[liveEv?.category] ?? 'mint',
    location: u.before?.location ?? liveEv?.location ?? '',
    notes: u.before?.notes ?? liveEv?.notes ?? '',
    reminderMinutes: u.before?.reminderMinutes !== undefined ? u.before.reminderMinutes : (liveEv?.reminderMinutes ?? null)
  };
  const changes = u.changes || {};
  const nextCategory = changes.category && CATEGORY_TO_COLOR[changes.category] ? changes.category : before.category;
  const nextColor = SWATCH_COLORS.includes(changes.color)
    ? changes.color
    : (changes.category && CATEGORY_TO_COLOR[changes.category] ? CATEGORY_TO_COLOR[changes.category] : before.color);
  const nextLocation = typeof changes.location === 'string' && changes.location.trim()
    ? changes.location.trim()
    : before.location;
  const nextNotes = typeof changes.notes === 'string' && changes.notes.trim()
    ? changes.notes.trim()
    : before.notes;
  const nextRepeat = changes.repeat ? normalizeRepeatLabel(changes.repeat) : before.repeat;
  const hasReminderChange = changes.reminderMinutes !== undefined && changes.reminderMinutes !== null
    && Number.isFinite(Number(changes.reminderMinutes)) && Number(changes.reminderMinutes) >= 0;
  const nextReminder = hasReminderChange ? Math.round(Number(changes.reminderMinutes)) : before.reminderMinutes;
  const afterTitle = (typeof changes.title === 'string' && changes.title.trim()) ? changes.title.trim() : (u.targetTitle || before.title);

  const after = {
    day: changes.day ?? before.day,
    start: changes.start ?? before.start,
    duration: changes.duration ?? before.duration,
    title: afterTitle,
    category: nextCategory,
    color: nextColor,
    location: nextLocation,
    notes: nextNotes,
    repeat: nextRepeat,
    reminderMinutes: nextReminder
  };
  return {
    targetId: u.targetId,
    targetTitle: u.targetTitle || before.title,
    scope: u.scope || 'series',
    occurrenceDate: u.occurrenceDate || null,
    before,
    changes,
    after,
    afterTitle
  };
}

function applyUpdatesList(items) {
  let appliedCount = 0;
  for (const u of items) {
    const ev = state.events.find((x) => x.id === u.targetId);
    if (!ev) continue;
    const nextCat = u.changes?.category && CATEGORY_TO_COLOR[u.changes.category] ? u.changes.category : ev.category;
    const nextColor = SWATCH_COLORS.includes(u.changes?.color)
      ? u.changes.color
      : (u.changes?.category && CATEGORY_TO_COLOR[u.changes.category] ? CATEGORY_TO_COLOR[u.changes.category] : ev.color);
    const nextLocation = typeof u.changes?.location === 'string' && u.changes.location.trim()
      ? u.changes.location.trim()
      : (ev.location || '');
    const nextNotes = typeof u.changes?.notes === 'string' && u.changes.notes.trim()
      ? u.changes.notes.trim()
      : (ev.notes || '');
    const hasReminderChange = u.changes?.reminderMinutes !== undefined && u.changes?.reminderMinutes !== null
      && Number.isFinite(Number(u.changes.reminderMinutes)) && Number(u.changes.reminderMinutes) >= 0;
    const nextReminder = hasReminderChange ? Math.round(Number(u.changes.reminderMinutes)) : (ev.reminderMinutes ?? null);
    const nextRepeat = u.changes?.repeat ? normalizeRepeatLabel(u.changes.repeat) : ev.repeat;

    if (u.scope === 'single-occurrence' && ev.repeat !== 'Once' && isValidIsoDate(u.occurrenceDate)) {
      ev.exdates = [...new Set([...(ev.exdates || []), u.occurrenceDate])];
      const occDateObj = parseIsoDate(u.occurrenceDate);
      const occWeekStart = occDateObj ? getStartOfWeek(occDateObj, state.settings.weekStart) : state.weekStart;
      const detachedStartDate = toIsoDate(getDateForDayInWeek(occWeekStart, u.after.day, state.settings.weekStart));
      const detached = normalizeEventRecord({
        id: makeId(),
        title: u.afterTitle,
        day: u.after.day,
        start: u.after.start,
        duration: u.after.duration,
        repeat: 'Once',
        category: nextCat,
        color: nextColor,
        location: nextLocation,
        notes: nextNotes,
        startDate: detachedStartDate,
        boundedStart: true,
        reminderMinutes: nextReminder
      }, state.events.length, state.weekStart, state.settings.weekStart);
      state.events.push(detached);
      appliedCount++;
      continue;
    }

    ev.day = u.after.day;
    ev.start = u.after.start;
    ev.duration = u.after.duration;
    ev.title = u.afterTitle;
    ev.category = nextCat;
    ev.color = nextColor;
    ev.location = nextLocation;
    ev.notes = nextNotes;
    ev.reminderMinutes = nextReminder;
    ev.repeat = nextRepeat;
    if (ev.repeat === 'Once' || ev.repeat === 'Biweekly') {
      ev.boundedStart = true;
      if (u.scope === 'single' && isValidIsoDate(u.occurrenceDate)) {
        const occDateObj = parseIsoDate(u.occurrenceDate);
        const occWeekStart = occDateObj ? getStartOfWeek(occDateObj, state.settings.weekStart) : state.weekStart;
        ev.startDate = toIsoDate(getDateForDayInWeek(occWeekStart, ev.day, state.settings.weekStart));
      } else {
        ev.startDate = toIsoDate(getDateForDayIndex(ev.day));
      }
    } else {
      ev.boundedStart = false;
    }
    appliedCount++;
  }
  return appliedCount;
}

function formatReminderText(rem) {
  if (rem === null || rem === undefined) return 'none';
  if (rem === 0) return 'at start';
  return `${rem}m before`;
}

function renderUpdateCard(msg) {
  const u = msg.updateCard;
  const items = Array.isArray(u.items) && u.items.length ? u.items : [u];
  if (u.status !== 'draft') {
    const label = u.status === 'applied'
      ? (items.length > 1 ? `✓ Updated ${items.length} events` : `✓ Updated "${escapeHtml(items[0].afterTitle)}"`)
      : u.status === 'undone'
        ? 'Update undone'
        : 'Update dismissed';
    return `<div class="chat-event-card settled"><div class="chat-settled-bar">${label}</div></div>`;
  }

  const diffsHtml = items.map((item) => {
    const beforeDay = DAYS[item.before.day]?.short || '';
    const afterDay = DAYS[item.after.day]?.short || '';
    const beforeRange = fmtRange(item.before.start, item.before.duration);
    const afterRange = fmtRange(item.after.start, item.after.duration);
    const scopeNote = item.scope === 'single-occurrence' && item.occurrenceDate
      ? ` <small class="muted">(Only ${escapeHtml(item.occurrenceDate)})</small>`
      : '';

    const metaDiffs = [];
    if (item.afterTitle !== item.before.title) {
      metaDiffs.push(`Title: "${item.before.title}" → "${item.afterTitle}"`);
    }
    if (item.after.category !== item.before.category) {
      metaDiffs.push(`Category: ${item.before.category} → ${item.after.category}`);
    }
    if (item.after.color !== item.before.color) {
      metaDiffs.push(`Color: ${item.before.color} → ${item.after.color}`);
    }
    if (item.after.location !== item.before.location) {
      metaDiffs.push(`Location: ${item.before.location || 'none'} → ${item.after.location || 'none'}`);
    }
    if (item.after.notes !== item.before.notes) {
      metaDiffs.push(`Notes: ${item.after.notes}`);
    }
    if (item.after.repeat !== item.before.repeat) {
      metaDiffs.push(`Repeat: ${item.before.repeat} → ${item.after.repeat}`);
    }
    if (item.after.reminderMinutes !== item.before.reminderMinutes) {
      metaDiffs.push(`Reminder: ${formatReminderText(item.before.reminderMinutes)} → ${formatReminderText(item.after.reminderMinutes)}`);
    }
    const metaHtml = metaDiffs.length
      ? `<div class="chat-update-meta-diff">${metaDiffs.map((m) => `<span>${escapeHtml(m)}</span>`).join('')}</div>`
      : '';

    return `
      <div class="chat-update-diff">
        <strong>${escapeHtml(item.targetTitle)}${scopeNote}</strong>
        <div class="diff-row">
          <span class="muted">Before: ${escapeHtml(beforeDay)} · ${beforeRange}</span>
          <span>→</span>
          <strong>After: ${escapeHtml(afterDay)} · ${afterRange}</strong>
        </div>
        ${metaHtml}
      </div>
    `;
  }).join('');

  return `
    <div class="chat-event-card" data-update-msg="${escapeHtml(msg.id)}">
      <div class="chat-card-head">
        <span class="field-label">${items.length > 1 ? `Review bulk update (${items.length})` : 'Review schedule update'}</span>
        <span class="status-pill">${escapeHtml(formatSourcePill(u.source))}</span>
      </div>
      <div class="chat-update-diff-list">${diffsHtml}</div>
      <div class="chat-card-actions">
        <button type="button" class="secondary-btn chat-update-dismiss">Dismiss</button>
        <button type="button" class="primary-btn chat-update-confirm">${items.length > 1 ? `Confirm ${items.length} updates` : 'Confirm update'}</button>
      </div>
    </div>
  `;
}

function normalizeTaskOp(op) {
  const s = String(op || 'add').toLowerCase();
  if (s === 'complete' || s === 'auto_place') return s;
  return 'add';
}

function normalizeTaskItems(rawItems) {
  if (!Array.isArray(rawItems)) return [];
  return rawItems
    .filter((it) => it && ((typeof it.title === 'string' && it.title.trim()) || it.id))
    .map((it) => ({
      id: typeof it.id === 'string' && it.id.trim() ? it.id.trim() : null,
      title: String(it.title || 'Task').trim(),
      durationMinutes: Math.max(15, Math.min(240, Math.round((Number(it.durationMinutes) || 60) / 15) * 15)),
      category: CATEGORY_TO_COLOR[it.category] ? it.category : 'study'
    }));
}

function formatTaskOpLabel(op) {
  if (op === 'complete') return 'Complete';
  if (op === 'auto_place') return 'Auto-place';
  return 'Add task';
}

function executeTaskAction(op, items) {
  let count = 0;
  const normOp = normalizeTaskOp(op);
  for (const item of items || []) {
    if (normOp === 'add') {
      state.tasks.push({
        id: item.id || makeId(),
        title: item.title,
        durationMinutes: item.durationMinutes || 60,
        category: CATEGORY_TO_COLOR[item.category] ? item.category : 'study',
        done: false,
        status: 'backlog',
        scheduledEventId: null
      });
      count++;
    } else if (normOp === 'complete') {
      const q = String(item.title || '').trim().toLowerCase();
      const target = (item.id && state.tasks.find((t) => t.id === item.id))
        || state.tasks.find((t) => !t.done && t.title.trim().toLowerCase() === q)
        || state.tasks.find((t) => !t.done && q && t.title.trim().toLowerCase().includes(q))
        || state.tasks.find((t) => t.title.trim().toLowerCase() === q);
      if (target) {
        target.done = true;
        target.status = 'done';
        count++;
      }
    } else if (normOp === 'auto_place') {
      const q = String(item.title || '').trim().toLowerCase();
      let target = (item.id && state.tasks.find((t) => t.id === item.id))
        || state.tasks.find((t) => !t.done && t.status !== 'scheduled' && t.title.trim().toLowerCase() === q)
        || state.tasks.find((t) => !t.done && t.status !== 'scheduled' && q && t.title.trim().toLowerCase().includes(q))
        || state.tasks.find((t) => !t.done && t.title.trim().toLowerCase() === q);
      let createdNew = false;
      if (!target) {
        target = {
          id: item.id || makeId(),
          title: item.title,
          durationMinutes: item.durationMinutes || 60,
          category: CATEGORY_TO_COLOR[item.category] ? item.category : 'study',
          done: false,
          status: 'backlog',
          scheduledEventId: null
        };
        state.tasks.push(target);
        createdNew = true;
      }
      const placed = autoPlaceSingleTask(target);
      if (placed || createdNew) {
        count++;
      }
    }
  }
  return count;
}

function renderTaskCard(msg) {
  const t = msg.taskCard;
  if (!t) return '';
  if (t.status !== 'draft') {
    const appliedN = t.appliedCount || t.items.length;
    const noun = appliedN === 1 ? 'task' : 'tasks';
    const doneVerb = t.op === 'complete' ? 'Completed' : (t.op === 'auto_place' ? 'Auto-placed' : 'Added');
    const label = t.status === 'applied'
      ? `✓ ${doneVerb} ${appliedN} ${noun}`
      : t.status === 'undone'
        ? 'Task action undone'
        : 'Task action dismissed';
    return `<div class="chat-event-card settled"><div class="chat-settled-bar">${label}</div></div>`;
  }

  const opLabel = formatTaskOpLabel(t.op);
  const confirmLabel = t.op === 'complete'
    ? `Complete ${t.items.length > 1 ? `${t.items.length} tasks` : 'task'}`
    : (t.op === 'auto_place'
        ? `Auto-place ${t.items.length > 1 ? `${t.items.length} tasks` : 'task'}`
        : `Add ${t.items.length > 1 ? `${t.items.length} tasks` : 'task'}`);

  return `
    <div class="chat-event-card" data-task-msg="${escapeHtml(msg.id)}">
      <div class="chat-card-head">
        <span class="field-label">Review task action · ${escapeHtml(opLabel)}</span>
        <span class="status-pill">${escapeHtml(formatSourcePill(t.source))}</span>
      </div>
      <ul class="chat-task-list">
        ${t.items.map((it) => `
          <li>
            <strong>${escapeHtml(it.title)}</strong>
            <small class="muted">${it.durationMinutes}m · ${escapeHtml(it.category)} · ${escapeHtml(opLabel)}</small>
          </li>
        `).join('')}
      </ul>
      <div class="chat-card-actions">
        <button type="button" class="secondary-btn chat-task-dismiss">Dismiss</button>
        <button type="button" class="primary-btn chat-task-confirm" ${t.items.length ? '' : 'disabled'}>${escapeHtml(confirmLabel)}</button>
      </div>
    </div>
  `;
}

function commitChatTask(msg) {
  const t = msg.taskCard;
  if (!t || t.status !== 'draft' || !t.items.length) return;

  const previousEvents = cloneEventsList(state.events);
  const previousTasks = cloneTasksList(state.tasks);
  pushUndoState(`task ${t.op}`);

  const appliedCount = executeTaskAction(t.op, t.items);
  if (!appliedCount) {
    state.events = cloneEventsList(previousEvents);
    state.tasks = cloneTasksList(previousTasks);
    state.undoStack.pop();
    syncUndoButtons();
    showToast('No matching open task or slot available.');
    return;
  }

  t.appliedCount = appliedCount;
  t.status = 'applied';
  state.aiDraft = null;
  state.aiBatchDrafts = [];
  saveEvents();
  saveTasks();
  renderTasksModal();
  renderChatMessages();
  renderAll();

  const verb = t.op === 'complete' ? 'Completed' : (t.op === 'auto_place' ? 'Auto-placed' : 'Added');
  showToast(`${verb} ${appliedCount} ${appliedCount === 1 ? 'task' : 'tasks'}`, () => {
    state.events = cloneEventsList(previousEvents);
    state.tasks = cloneTasksList(previousTasks);
    t.status = 'undone';
    saveEvents();
    saveTasks();
    renderTasksModal();
    renderChatMessages();
    renderAll();
  });
}

function renderBatchCard(msg) {
  const b = msg.batchDraft;
  if (b.status !== 'draft') {
    const label = b.status === 'added'
      ? `✓ Added ${b.addedCount} events`
      : b.status === 'undone'
        ? 'Batch add undone'
        : 'Batch draft dismissed';
    return `<div class="chat-event-card settled"><div class="chat-settled-bar">${label}</div></div>`;
  }
  const checkedCount = b.items.filter((it) => it.included && draftIsReady(it)).length;
  return `
    <div class="chat-event-card" data-batch-msg="${escapeHtml(msg.id)}">
      <div class="chat-card-head">
        <span class="field-label">Batch schedule preview (${b.items.length})</span>
        <span class="status-pill">${escapeHtml(formatSourcePill(b.source))}</span>
      </div>
      <ul class="chat-batch-list">
        ${b.items.map((it, idx) => {
          const dayLbl = it.days.map((d) => DAYS[d]?.short).join(', ') || 'No day';
          const timeLbl = it.start !== null ? fmtRange(it.start, it.durationMinutes / 60) : 'Time missing';
          return `
            <li>
              <label>
                <input type="checkbox" data-batch-idx="${idx}" ${it.included ? 'checked' : ''} ${draftIsReady(it) ? '' : 'disabled'} />
                <span><strong>${escapeHtml(it.title)}</strong> <small class="muted">${escapeHtml(dayLbl)} · ${escapeHtml(timeLbl)}</small></span>
              </label>
            </li>
          `;
        }).join('')}
      </ul>
      <div class="chat-card-actions">
        <button type="button" class="secondary-btn chat-batch-dismiss">Dismiss</button>
        <button type="button" class="primary-btn chat-batch-confirm" ${checkedCount ? '' : 'disabled'}>Add ${checkedCount} events</button>
      </div>
    </div>
  `;
}

function buildCompoundPlan(actions, source) {
  const steps = [];
  for (const act of actions || []) {
    if (!act || !act.type) continue;
    if (act.type === 'delete') {
      const cmd = act.deleteCommand;
      if (!cmd || cmd.question) {
        steps.push({
          type: 'delete',
          skipped: true,
          skipReason: cmd?.question || 'Unclear delete target (skipped)',
          command: cmd || null,
          matched: []
        });
        continue;
      }
      const { matched, selectAll } = matchEventsForDeleteCommand(cmd, state.events);
      const excludeDates = collectExcludeDatesFromCommand(cmd);
      if (excludeDates.length && matched.some((ev) => ev.repeat !== 'Once' && excludeDates.some((dt) => doesEventOccurOnDate(ev, dt)))) {
        steps.push({
          type: 'delete',
          skipped: true,
          skipReason: 'Date exclusion on recurring series requires explicit date delete (skipped)',
          command: cmd,
          matched: []
        });
        continue;
      }
      if (!matched.length) {
        steps.push({
          type: 'delete',
          skipped: true,
          skipReason: '0 matching events (skipped)',
          command: cmd,
          matched: []
        });
        continue;
      }
      steps.push({
        type: 'delete',
        skipped: false,
        command: cmd,
        mode: cmd.mode || (cmd.occurrenceDate ? 'single-occurrence' : 'series'),
        occurrenceDate: cmd.occurrenceDate || null,
        excludeDays: collectExcludeDaysFromCommand(cmd),
        matched: matched.map((ev) => ({ ...ev, exdates: Array.isArray(ev.exdates) ? [...ev.exdates] : [] })),
        all: selectAll,
        selectedIndex: selectAll ? 0 : null
      });
    } else if (act.type === 'update') {
      const rawList = Array.isArray(act.updates) && act.updates.length
        ? act.updates
        : (act.update ? [act.update] : []);
      if (act.clarificationNeeded || !rawList.length) {
        steps.push({
          type: 'update',
          skipped: true,
          skipReason: act.clarificationQuestion || 'No matching event found (skipped)',
          items: []
        });
      } else {
        steps.push({
          type: 'update',
          skipped: false,
          items: rawList.map(normalizeUpdateItem)
        });
      }
    } else if (act.type === 'create' || act.type === 'autofind') {
      const rawItems = act.type === 'autofind'
        ? (act.event ? [act.event] : [])
        : (Array.isArray(act.items) && act.items.length ? act.items : (act.event ? [act.event] : []));
      const drafts = rawItems.map((ev) => parsedToDraft({ ...ev, source }));
      const readyDrafts = drafts.filter(draftIsReady);
      if (!readyDrafts.length) {
        steps.push({
          type: act.type,
          skipped: true,
          skipReason: 'Missing day or start time (skipped)',
          items: drafts
        });
      } else {
        steps.push({
          type: act.type,
          skipped: false,
          items: readyDrafts
        });
      }
    } else if (act.type === 'query') {
      steps.push({
        type: 'query',
        skipped: true,
        answer: act.answer || ''
      });
    } else if (act.type === 'task') {
      const op = normalizeTaskOp(act.op);
      const items = normalizeTaskItems(act.items);
      steps.push({
        type: 'task',
        op,
        items,
        skipped: items.length === 0,
        skipReason: items.length ? '' : 'No task items specified (skipped)'
      });
    } else if (act.type === 'reply') {
      steps.push({
        type: 'reply',
        skipped: true,
        message: act.message || ''
      });
    }
  }
  return {
    status: 'draft',
    source,
    steps
  };
}

function renderCompoundCard(msg) {
  const c = msg.compoundPlan;
  if (!c) return '';
  if (c.status !== 'draft') {
    const label = c.status === 'applied'
      ? '✓ Executed compound actions'
      : c.status === 'undone'
        ? 'Compound actions undone'
        : 'Compound plan dismissed';
    return `<div class="chat-event-card settled"><div class="chat-settled-bar">${label}</div></div>`;
  }

  const executableSteps = c.steps.filter((s) => !s.skipped);
  const needsSelection = executableSteps.some((s) => s.type === 'delete' && !s.all && s.matched.length > 1 && s.selectedIndex === null);

  const stepsHtml = c.steps.map((step, sIdx) => {
    if (step.type === 'delete') {
      if (step.skipped) {
        return `<li class="chat-compound-item is-skipped">
          <div class="chat-compound-step-head"><strong>Delete "${escapeHtml(step.command?.title || 'event')}"</strong><span class="muted">${escapeHtml(step.skipReason)}</span></div>
        </li>`;
      }
      if (!step.all && step.matched.length > 1) {
        return `<li class="chat-compound-item">
          <div class="chat-compound-step-head"><strong>Choose event to delete</strong></div>
          <div class="chat-compound-choices">
            ${step.matched.map((ev, rIdx) => `
              <label>
                <input type="radio" name="${escapeHtml(msg.id)}-step-${sIdx}" data-compound-step="${sIdx}" value="${rIdx}" ${step.selectedIndex === rIdx ? 'checked' : ''} />
                <span>${escapeHtml(ev.title)} (${DAYS[ev.day].short} · ${fmtRange(ev.start, ev.duration)})</span>
              </label>
            `).join('')}
          </div>
        </li>`;
      }
      const names = step.matched.map((e) => e.title).join(', ');
      const scopeDesc = step.mode === 'single-occurrence' && step.occurrenceDate
        ? `Skip on ${step.occurrenceDate}`
        : (step.excludeDays?.length ? `Except ${step.excludeDays.map((d) => DAYS[d].short).join(', ')}` : '');
      return `<li class="chat-compound-item">
        <div class="chat-compound-step-head"><strong>Delete ${eventCountLabel(step.matched.length)}</strong>${scopeDesc ? `<small class="muted">${escapeHtml(scopeDesc)}</small>` : ''}</div>
        <span class="muted">${escapeHtml(names)}</span>
      </li>`;
    }

    if (step.type === 'update') {
      if (step.skipped) {
        return `<li class="chat-compound-item is-skipped"><strong>Update</strong><span class="muted">${escapeHtml(step.skipReason)}</span></li>`;
      }
      return step.items.map((u) => `
        <li class="chat-compound-item">
          <strong>Update "${escapeHtml(u.targetTitle)}"</strong>
          <span class="muted">${DAYS[u.before.day]?.short || ''} ${fmtRange(u.before.start, u.before.duration)} → ${DAYS[u.after.day]?.short || ''} ${fmtRange(u.after.start, u.after.duration)}</span>
        </li>
      `).join('');
    }

    if (step.type === 'create' || step.type === 'autofind') {
      if (step.skipped) {
        return `<li class="chat-compound-item is-skipped"><strong>Add event</strong><span class="muted">${escapeHtml(step.skipReason)}</span></li>`;
      }
      return step.items.map((d) => `
        <li class="chat-compound-item">
          <strong>Add "${escapeHtml(d.title)}"</strong>
          <span class="muted">${escapeHtml(d.days.map((idx) => DAYS[idx].short).join(', '))} · ${fmtRange(d.start, d.durationMinutes / 60)} · ${escapeHtml(d.repeat)}</span>
        </li>
      `).join('');
    }

    if (step.type === 'query' && step.answer) {
      return `<li class="chat-compound-item"><strong>Info</strong><span class="muted">${escapeHtml(step.answer)}</span></li>`;
    }

    if (step.type === 'task') {
      const opLbl = formatTaskOpLabel(step.op);
      if (step.skipped) {
        return `<li class="chat-compound-item is-skipped"><strong>${escapeHtml(opLbl)}</strong><span class="muted">${escapeHtml(step.skipReason)}</span></li>`;
      }
      return step.items.map((it) => `
        <li class="chat-compound-item">
          <strong>${escapeHtml(opLbl)}: "${escapeHtml(it.title)}"</strong>
          <span class="muted">${it.durationMinutes}m · ${escapeHtml(it.category)}</span>
        </li>
      `).join('');
    }

    if (step.type === 'reply' && step.message) {
      return `<li class="chat-compound-item"><strong>Reply</strong><span class="muted">${escapeHtml(step.message)}</span></li>`;
    }

    return '';
  }).join('');

  return `
    <div class="chat-event-card" data-compound-msg="${escapeHtml(msg.id)}">
      <div class="chat-card-head">
        <span class="field-label">Compound plan (${c.steps.length} steps)</span>
        <span class="status-pill">${escapeHtml(formatSourcePill(c.source))}</span>
      </div>
      <ul class="chat-compound-list">${stepsHtml}</ul>
      <div class="chat-card-actions">
        <button type="button" class="secondary-btn chat-compound-dismiss">Dismiss</button>
        <button type="button" class="primary-btn chat-compound-confirm" ${executableSteps.length && !needsSelection ? '' : 'disabled'}>Confirm all</button>
      </div>
    </div>
  `;
}

function commitChatCompound(msg) {
  const c = msg.compoundPlan;
  if (!c || c.status !== 'draft') return;
  const executableSteps = c.steps.filter((s) => !s.skipped);
  if (!executableSteps.length) return;

  const previousEvents = cloneEventsList(state.events);
  const previousTasks = cloneTasksList(state.tasks);
  pushUndoState('compound schedule action');

  for (const step of executableSteps) {
    if (step.type === 'delete') {
      const selected = step.all
        ? step.matched
        : (step.selectedIndex !== null ? [step.matched[step.selectedIndex]].filter(Boolean) : []);
      if (selected.length) {
        applyDeleteExecution(selected, {
          mode: step.mode,
          occurrenceDate: step.occurrenceDate,
          excludeDays: step.excludeDays
        });
      }
    } else if (step.type === 'update') {
      applyUpdatesList(step.items);
    } else if (step.type === 'create' || step.type === 'autofind') {
      for (const d of step.items) {
        ensureWeekVisibleForDraft(d);
        const recs = materializeDraftEvents(d);
        state.events.push(...recs);
      }
    } else if (step.type === 'task') {
      executeTaskAction(step.op, step.items);
    }
  }

  c.status = 'applied';
  state.aiDraft = null;
  state.aiBatchDrafts = [];
  state.pendingClarification = null;
  saveEvents();
  saveTasks();
  renderTasksModal();
  renderChatMessages();
  renderAll();

  showToast('Applied compound schedule changes', () => {
    state.events = cloneEventsList(previousEvents);
    state.tasks = cloneTasksList(previousTasks);
    c.status = 'undone';
    saveEvents();
    saveTasks();
    renderTasksModal();
    renderChatMessages();
    renderAll();
  });
}

function commitChatUpdate(msg) {
  const u = msg.updateCard;
  if (!u || u.status !== 'draft') return;
  const items = Array.isArray(u.items) && u.items.length ? u.items : [u];
  const anyExists = items.some((item) => state.events.some((x) => x.id === item.targetId));
  if (!anyExists) {
    u.status = 'dismissed';
    renderChatMessages();
    return;
  }

  const previousSnapshot = cloneEventsList(state.events);
  pushUndoState(items.length > 1 ? `update ${items.length} events` : `update "${items[0].targetTitle}"`);
  const appliedCount = applyUpdatesList(items);

  u.status = 'applied';
  state.aiDraft = null;
  state.aiBatchDrafts = [];
  saveEvents();
  renderChatMessages();
  renderAll();

  const first = items[0];
  const toastText = appliedCount > 1
    ? `Updated ${appliedCount} events`
    : `Updated "${first.afterTitle}" to ${DAYS[first.after.day].short} · ${fmtHourFloat(first.after.start, false)}`;
  showToast(toastText, () => {
    state.events = cloneEventsList(previousSnapshot);
    u.status = 'undone';
    saveEvents();
    renderChatMessages();
    renderAll();
  });
}

function commitChatBatch(msg) {
  const b = msg.batchDraft;
  if (!b || b.status !== 'draft') return;
  const readyItems = b.items.filter((it) => it.included && draftIsReady(it));
  if (!readyItems.length) return;

  const previousSnapshot = cloneEventsList(state.events);
  pushUndoState(`batch add ${readyItems.length} events`);
  let addedCount = 0;
  for (const d of readyItems) {
    ensureWeekVisibleForDraft(d);
    const records = materializeDraftEvents(d);
    state.events.push(...records);
    addedCount += records.length;
  }

  b.addedCount = addedCount;
  b.status = 'added';
  state.aiBatchDrafts = [];
  saveEvents();
  renderChatMessages();
  renderAll();

  showToast(`Added ${addedCount} ${addedCount === 1 ? 'event' : 'events'}`, () => {
    state.events = cloneEventsList(previousSnapshot);
    b.status = 'undone';
    saveEvents();
    renderChatMessages();
    renderAll();
  });
}

function renderChatMessages() {
  const list = document.getElementById('chatMessages');
  if (!list) return;

  const weekOccs = getWeekOccurrences(false);

  list.innerHTML = state.chatMessages.map((msg) => {
    if (msg.role === 'user') {
      return `
        <div class="chat-msg user">
          <div class="chat-user-bubble">${escapeHtml(msg.text)}</div>
        </div>
      `;
    }

    if (msg.typing) {
      const elapsedSec = activeParseStartedAt ? Math.max(0, Math.floor((Date.now() - activeParseStartedAt) / 1000)) : 0;
      return `
        <div class="chat-msg assistant">
          <div class="chat-ai-avatar" aria-hidden="true">${UI_ICONS.assistant}</div>
          <div class="chat-ai-content">
            <div class="chat-ai-bubble">
              <div class="typing-status-row">
                <div class="typing-dots" aria-label="Thinking"><span></span><span></span><span></span></div>
                <span class="typing-elapsed tabular" id="typingElapsed">${elapsedSec}s</span>
                <button type="button" class="secondary-btn typing-cancel-btn" id="typingCancelBtn">Cancel</button>
              </div>
            </div>
          </div>
        </div>
      `;
    }

    const startersHtml = msg.starters ? `
      <div class="chat-starters">
        ${msg.starters.map((s) => `<button type="button" class="starter-chip" data-starter="${escapeHtml(s)}">${escapeHtml(s)}</button>`).join('')}
      </div>
    ` : '';

    const replySuggestionsHtml = Array.isArray(msg.replySuggestions) && msg.replySuggestions.length ? `
      <div class="chat-reply-suggestions">
        ${msg.replySuggestions.map((s) => `<button type="button" class="chat-reply-chip" data-reply-suggestion="${escapeHtml(s)}">${escapeHtml(s)}</button>`).join('')}
      </div>
    ` : '';

    const querySlotsHtml = Array.isArray(msg.querySlots) && msg.querySlots.length ? `
      <div class="chat-slot-chips" data-query-msg="${escapeHtml(msg.id)}">
        ${msg.querySlots.map((slot, sIdx) => `
          <button type="button" class="chat-slot-chip" data-pick-query-slot="${sIdx}">
            + ${DAYS[slot.day].short} ${fmtRange(slot.start, slot.duration)}
          </button>
        `).join('')}
      </div>
    ` : '';

    const traceHtml = msg.trace ? (() => {
      const detailPart = msg.trace.detail ? `<div>${escapeHtml(msg.trace.detail)}</div>` : '';
      const notesPart = Array.isArray(msg.trace.compilerNotes) && msg.trace.compilerNotes.length
        ? msg.trace.compilerNotes.map((n) => `<div>solver: ${escapeHtml(n)}</div>`).join('')
        : '';
      const attemptsPart = Array.isArray(msg.trace.attempts) && msg.trace.attempts.length
        ? `<div class="cot-trace-attempts">${msg.trace.attempts.map((a) => {
            const parts = [
              a.modelId || a.provider || 'model',
              a.status || 'unknown',
              a.ms !== undefined && a.ms !== null ? `${a.ms}ms` : '',
              a.reason || '',
              a.repair ? 'repair' : ''
            ].filter(Boolean);
            return `<div class="cot-trace-attempt">${escapeHtml(parts.join(' · '))}</div>`;
          }).join('')}</div>`
        : '';
      return `
        <details class="cot-trace">
          <summary>${escapeHtml(msg.trace.summary)}</summary>
          <div class="cot-trace-body">${detailPart}${notesPart}${attemptsPart}</div>
        </details>
      `;
    })() : '';

    const fallbackHtml = msg.fallbackHtml || '';

    let cardHtml = msg.deletion ? renderDeleteCard(msg) : '';
    if (msg.compoundPlan) cardHtml = renderCompoundCard(msg);
    if (msg.updateCard) cardHtml = renderUpdateCard(msg);
    if (msg.batchDraft) cardHtml = renderBatchCard(msg);
    if (msg.taskCard) cardHtml = renderTaskCard(msg);
    if (msg.draft) {
      const d = msg.draft;
      if (d.status === 'added') {
        const dayNames = d.days.map((idx) => DAYS[idx].short).join(', ');
        cardHtml = `
          <div class="chat-event-card settled">
            <div class="chat-settled-bar">
              <span>✓ Added "${escapeHtml(d.title)}" (${escapeHtml(dayNames)} · ${fmtHourFloat(d.start, false)})</span>
            </div>
          </div>
        `;
      } else if (d.status === 'dismissed') {
        cardHtml = `
          <div class="chat-event-card settled">
            <div class="chat-settled-bar" style="color:var(--muted)">
              <span>Dismissed draft</span>
            </div>
          </div>
        `;
      } else {
        const ready = draftIsReady(d);
        const materializedCount = ready ? materializeDraftEvents(d).length : 0;
        const durStr = String(d.durationMinutes);
        const durOptions = [15, 30, 45, 60, 75, 90, 105, 120, 180, 240];
        if (!durOptions.includes(d.durationMinutes)) durOptions.push(d.durationMinutes);
        durOptions.sort((a, b) => a - b);

        const conflicts = ready ? detectDraftConflicts(weekOccs, d) : [];
        const firstConflict = conflicts[0] || null;
        const fitMins = firstConflict && d.start !== null && firstConflict.start > d.start + 0.24
          ? Math.max(15, Math.floor(((firstConflict.start - d.start) * 60) / 15) * 15)
          : 0;
        const conflictHtml = conflicts.length ? `
          <div class="chat-conflict-banner">
            <span>⚠ Overlaps with "${escapeHtml(firstConflict.title)}"</span>
            <div class="chat-conflict-actions">
              <button type="button" class="secondary-btn chat-conflict-plus30-btn">+30m</button>
              <button type="button" class="secondary-btn chat-shift-free-btn">Next open slot</button>
              ${fitMins >= 15 && fitMins < d.durationMinutes ? `<button type="button" class="secondary-btn chat-conflict-shorten-btn" data-fit-mins="${fitMins}">Shorten to ${fitMins}m</button>` : ''}
            </div>
          </div>
        ` : '';

        const slotChipsHtml = Array.isArray(msg.autofindSlots) && msg.autofindSlots.length ? `
          <div class="chat-slot-chips">
            ${msg.autofindSlots.map((s, sIdx) => {
              const isCur = d.days.includes(s.day) && Math.abs((d.start ?? -1) - s.start) < 0.01;
              return `<button type="button" class="chat-slot-chip ${isCur ? 'active' : ''}" data-autofind-idx="${sIdx}">${DAYS[s.day].short} ${fmtHourFloat(s.start, false)}</button>`;
            }).join('')}
          </div>
        ` : '';

        const weekBadgeHtml = d.repeat === 'Once' && (d.dates?.length || isValidIsoDate(d.startDate))
          ? `<span class="chat-week-badge">${UI_ICONS.calendar}${escapeHtml(d.dates?.length > 1 ? `${d.dates[0]} … ${d.dates[d.dates.length - 1]}` : (d.dates?.[0] || d.startDate))}</span>`
          : '';

        cardHtml = `
          <div class="chat-event-card" data-msg-id="${escapeHtml(msg.id)}">
            <div class="chat-card-head">
              <span class="field-label">${ready ? 'Live preview on grid' : 'Needs details'}</span>
              <span style="display:inline-flex;align-items:center;gap:5px">${weekBadgeHtml}<span class="status-pill">${escapeHtml(formatSourcePill(d.source))}</span></span>
            </div>

            ${slotChipsHtml}
            ${conflictHtml}

            <div class="chat-card-grid">
              <div class="field-group span-2">
                <label class="field-label">Title</label>
                <input type="text" class="field-control chat-field-title" value="${escapeHtml(d.title)}" />
              </div>

              <div class="field-group span-2">
                <span class="field-label">Days</span>
                <div class="day-pill-picker">
                  ${getDisplayDayOrder().map((idx) => `
                    <button type="button" class="day-pill-btn ${d.days.includes(idx) ? 'active' : ''}" data-day="${idx}">${DAYS[idx].pill}</button>
                  `).join('')}
                </div>
              </div>

              <div class="field-group">
                <label class="field-label">Start (15m)</label>
                <input type="time" step="900" class="field-control tabular chat-field-start ${d.start === null ? 'needs-attention' : ''}" value="${d.start !== null ? floatToTimeInput(d.start) : ''}" />
              </div>

              <div class="field-group">
                <label class="field-label">Duration</label>
                <select class="field-control tabular chat-field-dur">
                  ${durOptions.map((m) => `<option value="${m}" ${String(m) === durStr ? 'selected' : ''}>${m >= 60 ? `${(m / 60).toFixed(m % 60 ? 2 : 0).replace(/\.00$/, '')}h` : `${m}m`} (${m}m)</option>`).join('')}
                </select>
              </div>

              <div class="field-group">
                <label class="field-label">Category</label>
                <select class="field-control chat-field-cat">
                  ${['classes', 'study', 'work', 'exercise', 'appointments', 'personal'].map((c) => `
                    <option value="${c}" ${d.category === c ? 'selected' : ''}>${c[0].toUpperCase() + c.slice(1)}</option>
                  `).join('')}
                </select>
              </div>

              <div class="field-group">
                <label class="field-label">Repeat</label>
                <select class="field-control chat-field-rep">
                  ${['Once', 'Weekly', 'Biweekly', 'Weekdays', 'Daily'].map((r) => `
                    <option value="${r}" ${d.repeat === r ? 'selected' : ''}>${r}</option>
                  `).join('')}
                </select>
              </div>
            </div>

            <div class="chat-card-actions">
              <button type="button" class="secondary-btn chat-dismiss-btn">Dismiss</button>
              <button type="button" class="primary-btn chat-confirm-btn" ${ready ? '' : 'disabled'}>
                ${materializedCount > 1 ? `Add ${materializedCount} events` : 'Add to schedule'}
              </button>
            </div>
          </div>
        `;
      }
    }

    return `
      <div class="chat-msg assistant">
        <div class="chat-ai-avatar" aria-hidden="true">${UI_ICONS.assistant}</div>
        <div class="chat-ai-content">
          <div class="chat-ai-bubble">
            ${msg.html}
            ${fallbackHtml}
            ${replySuggestionsHtml}
            ${querySlotsHtml}
            ${traceHtml}
            ${startersHtml}
          </div>
          ${cardHtml}
        </div>
      </div>
    `;
  }).join('');

  // Wire cancel button for active AI request
  list.querySelector('#typingCancelBtn')?.addEventListener('click', () => {
    if (activeParseController) activeParseController.abort();
  });

  // Wire starter chips & reply suggestion chips
  list.querySelectorAll('.starter-chip').forEach((chip) => {
    chip.onclick = () => sendChatMessage(chip.dataset.starter);
  });
  list.querySelectorAll('.chat-reply-chip').forEach((chip) => {
    chip.onclick = () => sendChatMessage(chip.dataset.replySuggestion);
  });

  // Wire task cards
  list.querySelectorAll('[data-task-msg]').forEach((cardEl) => {
    const msg = state.chatMessages.find((m) => m.id === cardEl.dataset.taskMsg);
    if (!msg?.taskCard) return;
    cardEl.querySelector('.chat-task-dismiss').onclick = () => {
      msg.taskCard.status = 'dismissed';
      renderChatMessages();
    };
    cardEl.querySelector('.chat-task-confirm').onclick = () => commitChatTask(msg);
  });

  // Wire query open-slot quick-pick chips
  list.querySelectorAll('[data-query-msg]').forEach((wrap) => {
    const qMsg = state.chatMessages.find((m) => m.id === wrap.dataset.queryMsg);
    if (!qMsg?.querySlots) return;
    wrap.querySelectorAll('[data-pick-query-slot]').forEach((btn) => {
      btn.onclick = () => {
        const slot = qMsg.querySlots[Number(btn.dataset.pickQuerySlot)];
        if (!slot) return;
        const slotDate = slot.dateIso || toIsoDate(getDateForDayIndex(slot.day));
        const draft = {
          title: 'Focus session',
          days: [slot.day],
          start: slot.start,
          durationMinutes: Math.round(slot.duration * 60),
          category: 'study',
          repeat: 'Once',
          location: '',
          startDate: slotDate,
          dates: [slotDate],
          excludeDays: [],
          crossesMidnight: false,
          overflowMinutes: 0,
          reminderMinutes: 15,
          source: 'local-rules',
          status: 'draft'
        };
        state.aiDraft = draft;
        state.chatMessages.push({
          id: makeId(),
          role: 'assistant',
          html: buildAssistantSummaryHtml(draft),
          draft
        });
        renderChatMessages();
        renderCalendar();
      };
    });
  });

  // Wire update cards
  list.querySelectorAll('[data-update-msg]').forEach((cardEl) => {
    const msg = state.chatMessages.find((m) => m.id === cardEl.dataset.updateMsg);
    if (!msg?.updateCard) return;
    cardEl.querySelector('.chat-update-dismiss').onclick = () => {
      msg.updateCard.status = 'dismissed';
      state.aiDraft = null;
      state.aiBatchDrafts = [];
      renderChatMessages();
      renderCalendar();
    };
    cardEl.querySelector('.chat-update-confirm').onclick = () => commitChatUpdate(msg);
  });

  // Wire compound cards
  list.querySelectorAll('[data-compound-msg]').forEach((cardEl) => {
    const msg = state.chatMessages.find((m) => m.id === cardEl.dataset.compoundMsg);
    if (!msg?.compoundPlan) return;
    const c = msg.compoundPlan;
    const confirmBtn = cardEl.querySelector('.chat-compound-confirm');
    cardEl.querySelectorAll('input[type="radio"][data-compound-step]').forEach((radio) => {
      radio.onchange = () => {
        const step = c.steps[Number(radio.dataset.compoundStep)];
        if (step) step.selectedIndex = Number(radio.value);
        const execSteps = c.steps.filter((s) => !s.skipped);
        const needsChoice = execSteps.some((s) => s.type === 'delete' && !s.all && s.matched.length > 1 && s.selectedIndex === null);
        if (confirmBtn) confirmBtn.disabled = !execSteps.length || needsChoice;
      };
    });
    cardEl.querySelector('.chat-compound-dismiss').onclick = () => {
      c.status = 'dismissed';
      state.aiDraft = null;
      state.aiBatchDrafts = [];
      renderChatMessages();
      renderCalendar();
    };
    if (confirmBtn) {
      confirmBtn.onclick = () => commitChatCompound(msg);
    }
  });

  // Wire batch cards
  list.querySelectorAll('[data-batch-msg]').forEach((cardEl) => {
    const msg = state.chatMessages.find((m) => m.id === cardEl.dataset.batchMsg);
    if (!msg?.batchDraft) return;
    const b = msg.batchDraft;
    cardEl.querySelectorAll('[data-batch-idx]').forEach((cb) => {
      cb.onchange = () => {
        const item = b.items[Number(cb.dataset.batchIdx)];
        if (item) item.included = cb.checked;
        state.aiBatchDrafts = b.items.filter((x) => x.included);
        renderChatMessages();
        renderCalendar();
      };
    });
    cardEl.querySelector('.chat-batch-dismiss').onclick = () => {
      b.status = 'dismissed';
      state.aiBatchDrafts = [];
      renderChatMessages();
      renderCalendar();
    };
    cardEl.querySelector('.chat-batch-confirm').onclick = () => commitChatBatch(msg);
  });

  list.querySelectorAll('[data-delete-msg]').forEach((card) => {
    const deletion = state.chatMessages.find((msg) => msg.id === card.dataset.deleteMsg)?.deletion;
    if (!deletion) return;
    const confirm = card.querySelector('.chat-delete-confirm');
    card.querySelectorAll('input[type="radio"]').forEach((input) => {
      input.onchange = () => {
        deletion.selectedIndex = Number(input.value);
        confirm.disabled = false;
      };
    });
    card.querySelector('.chat-delete-dismiss').onclick = () => {
      deletion.status = 'dismissed';
      renderChatMessages();
    };
    confirm.onclick = () => commitChatDeletion(deletion);
  });

  // Wire active draft cards
  list.querySelectorAll('.chat-event-card[data-msg-id]').forEach((cardEl) => {
    const msg = state.chatMessages.find((m) => m.id === cardEl.dataset.msgId);
    if (!msg?.draft) return;
    const d = msg.draft;

    const syncDraftUi = (reRenderCard = false) => {
      state.aiDraft = draftIsReady(d) ? d : null;
      if (!draftIsReady(d)) state.pendingClarification = d;
      else state.pendingClarification = null;

      const btn = cardEl.querySelector('.chat-confirm-btn');
      if (btn) {
        const ready = draftIsReady(d);
        btn.disabled = !ready;
        const matCount = ready ? materializeDraftEvents(d).length : 0;
        btn.textContent = matCount > 1 ? `Add ${matCount} events` : 'Add to schedule';
      }
      if (reRenderCard) renderChatMessages();
      renderCalendar();
    };

    cardEl.querySelectorAll('[data-autofind-idx]').forEach((slotBtn) => {
      slotBtn.onclick = () => {
        const s = msg.autofindSlots?.[Number(slotBtn.dataset.autofindIdx)];
        if (!s) return;
        d.days = [s.day];
        d.start = s.start;
        if (isValidIsoDate(s.dateIso)) {
          d.startDate = s.dateIso;
          d.dates = [s.dateIso];
        }
        syncDraftUi(true);
      };
    });

    cardEl.querySelector('.chat-conflict-plus30-btn')?.addEventListener('click', () => {
      if (d.start === null) return;
      d.start = Math.min(23.75, snap15(d.start + 0.5));
      const split = computeDraftMidnightSplit({ ...d, overflowMinutes: 0, crossesMidnight: false });
      d.overflowMinutes = split.overflowMinutes;
      d.crossesMidnight = split.crossesMidnight;
      syncDraftUi(true);
    });

    cardEl.querySelector('.chat-conflict-shorten-btn')?.addEventListener('click', (e) => {
      const nextMins = Number(e.currentTarget?.dataset?.fitMins) || 0;
      if (nextMins < 15) return;
      d.durationMinutes = nextMins;
      const split = computeDraftMidnightSplit({ ...d, overflowMinutes: 0, crossesMidnight: false });
      d.overflowMinutes = split.overflowMinutes;
      d.crossesMidnight = split.crossesMidnight;
      syncDraftUi(true);
    });

    cardEl.querySelector('.chat-shift-free-btn')?.addEventListener('click', () => {
      const nextSlots = findOpenSlots(getWeekOccurrences(false), {
        weekStartPref: state.settings.weekStart,
        weekStartDate: state.weekStart,
        preferredDays: d.days.length ? d.days : null,
        startHour: state.settings.startHour,
        endHour: state.settings.endHour,
        durationHours: (d.durationMinutes || 60) / 60,
        maxResults: 1,
        excludeSlot: d.days.length && d.start !== null ? { day: d.days[0], start: d.start } : null
      });
      const fallbackAnyDay = nextSlots.length ? nextSlots : findOpenSlots(getWeekOccurrences(false), {
        weekStartPref: state.settings.weekStart,
        weekStartDate: state.weekStart,
        startHour: state.settings.startHour,
        endHour: state.settings.endHour,
        durationHours: (d.durationMinutes || 60) / 60,
        maxResults: 1
      });
      if (fallbackAnyDay[0]) {
        d.days = [fallbackAnyDay[0].day];
        d.start = fallbackAnyDay[0].start;
        if (isValidIsoDate(fallbackAnyDay[0].dateIso)) {
          d.startDate = fallbackAnyDay[0].dateIso;
          d.dates = [fallbackAnyDay[0].dateIso];
        }
        syncDraftUi(true);
      } else {
        showToast('No open window found in your day bounds.');
      }
    });

    cardEl.querySelector('.chat-field-title').oninput = (e) => {
      d.title = e.target.value;
      syncDraftUi(false);
    };
    cardEl.querySelectorAll('.day-pill-btn').forEach((btn) => {
      btn.onclick = () => {
        const idx = Number(btn.dataset.day);
        const pos = d.days.indexOf(idx);
        if (pos >= 0) d.days.splice(pos, 1);
        else d.days.push(idx);
        d.days.sort((a, b) => a - b);
        d.excludeDays = [];
        syncDraftUi(true);
      };
    });
    cardEl.querySelector('.chat-field-start').onchange = (e) => {
      const val = timeInputToFloat(e.target.value);
      d.start = val !== null ? Math.min(23.75, snap15(val)) : null;
      const split = computeDraftMidnightSplit({ ...d, overflowMinutes: 0, crossesMidnight: false });
      d.overflowMinutes = split.overflowMinutes;
      d.crossesMidnight = split.crossesMidnight;
      e.target.classList.toggle('needs-attention', d.start === null);
      syncDraftUi(true);
    };
    cardEl.querySelector('.chat-field-dur').onchange = (e) => {
      d.durationMinutes = Number(e.target.value) || 60;
      const split = computeDraftMidnightSplit({ ...d, overflowMinutes: 0, crossesMidnight: false });
      d.overflowMinutes = split.overflowMinutes;
      d.crossesMidnight = split.crossesMidnight;
      syncDraftUi(true);
    };
    cardEl.querySelector('.chat-field-cat').onchange = (e) => {
      d.category = e.target.value;
      syncDraftUi(false);
    };
    cardEl.querySelector('.chat-field-rep').onchange = (e) => {
      d.repeat = e.target.value;
      if (d.repeat === 'Daily' && d.days.length === 0) d.days = [0, 1, 2, 3, 4, 5, 6];
      if (d.repeat === 'Weekdays' && d.days.length === 0) d.days = [0, 1, 2, 3, 4];
      syncDraftUi(true);
    };
    cardEl.querySelector('.chat-dismiss-btn').onclick = () => {
      d.status = 'dismissed';
      if (state.aiDraft === d) state.aiDraft = null;
      if (state.pendingClarification === d) state.pendingClarification = null;
      renderChatMessages();
      renderCalendar();
    };
    cardEl.querySelector('.chat-confirm-btn').onclick = () => commitChatDraft(msg);
  });

  list.scrollTop = list.scrollHeight;
}

function formatReplyHtml(text) {
  const safe = escapeHtml(String(text || '').trim());
  if (!safe) return '<p>How can I help with your schedule?</p>';
  return safe
    .split(/\n{2,}/)
    .map((para) => `<p>${para.replace(/\n/g, '<br>')}</p>`)
    .join('');
}

function buildMsgTrace(res, summary, detail = '') {
  const attempts = Array.isArray(res?.attempts) ? res.attempts : [];
  const compilerNotes = Array.isArray(res?.compilerNotes) ? res.compilerNotes : [];
  const cleanDetail = String(detail || '').trim();
  if (!attempts.length && !compilerNotes.length && !cleanDetail) return null;
  return {
    summary: summary || 'Parse trace',
    detail: cleanDetail,
    attempts,
    compilerNotes
  };
}

async function sendChatMessage(overrideText) {
  if (state.isSendingChat) return;
  const input = document.getElementById('chatInput');
  const text = (overrideText ?? input.value).trim();
  if (!text) {
    input.focus();
    return;
  }

  if (!overrideText) {
    input.value = '';
    input.style.height = 'auto';
  }

  // Capture multi-turn memory & active proposal BEFORE pushing new user message
  const conversationHistory = buildConversationHistory();
  const activeProposal = buildActiveProposal();

  state.chatMessages.push({ id: makeId(), role: 'user', text });

  state.isSendingChat = true;
  document.getElementById('chatSendBtn').disabled = true;
  if (activeParseController) {
    try { activeParseController.abort(); } catch { /* ignore */ }
  }
  const controller = new AbortController();
  activeParseController = controller;
  activeParseStartedAt = Date.now();
  if (activeParseTimer) clearInterval(activeParseTimer);
  activeParseTimer = setInterval(() => {
    const el = document.getElementById('typingElapsed');
    if (el && activeParseStartedAt) {
      el.textContent = `${Math.max(0, Math.floor((Date.now() - activeParseStartedAt) / 1000))}s`;
    }
  }, 1000);

  const typingId = `typing-${Date.now()}`;
  state.chatMessages.push({ id: typingId, role: 'assistant', typing: true });
  renderChatMessages();

  let res;
  try {
    res = await parseEventPrompt(text, { conversationHistory, activeProposal, signal: controller.signal });
  } finally {
    if (activeParseTimer) {
      clearInterval(activeParseTimer);
      activeParseTimer = null;
    }
    if (activeParseController === controller) activeParseController = null;
    activeParseStartedAt = 0;
  }

  const typingIdx = state.chatMessages.findIndex((m) => m.id === typingId);
  const replaceTyping = (replyMsg) => {
    if (typingIdx >= 0) state.chatMessages.splice(typingIdx, 1, replyMsg);
    else state.chatMessages.push(replyMsg);
  };

  if (res?.cancelled) {
    replaceTyping({
      id: `a-${Date.now()}`,
      role: 'assistant',
      html: '<p class="muted">Request cancelled.</p>'
    });
    state.isSendingChat = false;
    document.getElementById('chatSendBtn').disabled = false;
    renderChatMessages();
    return;
  }
  const dismissOpenProposals = ({ includePendingClarification = false } = {}) => {
    for (const m of state.chatMessages) {
      if (m.draft?.status === 'draft' && (includePendingClarification || m.draft !== state.pendingClarification)) {
        m.draft.status = 'dismissed';
      }
      if (m.deletion?.status === 'draft') m.deletion.status = 'dismissed';
      if (m.updateCard?.status === 'draft') m.updateCard.status = 'dismissed';
      if (m.batchDraft?.status === 'draft') m.batchDraft.status = 'dismissed';
      if (m.compoundPlan?.status === 'draft') m.compoundPlan.status = 'dismissed';
      if (m.taskCard?.status === 'draft') m.taskCard.status = 'dismissed';
    }
    state.aiBatchDrafts = [];
    if (includePendingClarification) state.pendingClarification = null;
  };
  const dismissPendingCard = () => {
    if (!state.pendingClarification) return;
    for (const m of state.chatMessages) {
      if (m.draft === state.pendingClarification) m.draft.status = 'dismissed';
    }
    state.pendingClarification = null;
  };
  const fallbackHtml = buildFallbackNoticeHtml(res);
  let navigatedWeek = false;

  if (res.intent === 'reply') {
    const replyText = res.replyMessage || res.answer || 'Let me know how you would like to adjust your week.';
    const replySuggestions = Array.isArray(res.suggestions)
      ? res.suggestions.filter((s) => typeof s === 'string' && s.trim()).slice(0, 4)
      : [];
    replaceTyping({
      id: `a-${Date.now()}`,
      role: 'assistant',
      html: formatReplyHtml(replyText),
      plainText: String(replyText).trim(),
      fallbackHtml,
      replySuggestions,
      trace: buildMsgTrace(res, 'Parse trace · Reply', `engine=${res.source} | suggestions=${replySuggestions.length}`)
    });
  } else if (res.intent === 'task') {
    const taskOp = normalizeTaskOp(res.taskAction?.op);
    const taskItems = normalizeTaskItems(res.taskAction?.items);
    if (!taskItems.length) {
      replaceTyping({
        id: `a-${Date.now()}`,
        role: 'assistant',
        html: '<p>Tell me which task you want to add, complete, or auto-place.</p>',
        fallbackHtml,
        trace: buildMsgTrace(res, 'Parse trace · Task', `engine=${res.source} | op=${taskOp} | items=0`)
      });
    } else {
      dismissOpenProposals({ includePendingClarification: true });
      state.aiDraft = null;
      const opDesc = taskOp === 'complete' ? 'complete' : (taskOp === 'auto_place' ? 'auto-place' : 'add');
      replaceTyping({
        id: `a-${Date.now()}`,
        role: 'assistant',
        html: `<p>Ready to ${opDesc} <strong>${taskItems.length} ${taskItems.length === 1 ? 'task' : 'tasks'}</strong>. Review and confirm below:</p>`,
        fallbackHtml,
        taskCard: {
          status: 'draft',
          op: taskOp,
          items: taskItems,
          appliedCount: 0,
          source: res.source
        },
        trace: buildMsgTrace(res, `Parse trace · Task (${taskOp})`, `engine=${res.source} | items=${taskItems.length}`)
      });
    }
  } else if (res.intent === 'delete') {
    const deleteCmd = res.deleteCommand || parseDeleteCommand(text, { currentDate: toIsoDate(new Date()) });
    const deleteReply = buildDeleteReply(deleteCmd, {
      fallbackHtml,
      source: res.source,
      trace: buildMsgTrace(res, 'Parse trace · Delete', `engine=${res.source}`)
    });
    if (deleteReply.deletion) {
      dismissOpenProposals({ includePendingClarification: true });
      state.aiDraft = null;
    }
    replaceTyping({
      id: makeId(),
      ...deleteReply
    });
  } else if (res.intent === 'compound') {
    const plan = buildCompoundPlan(res.actions, res.source);
    const activeCount = plan.steps.filter((s) => !s.skipped).length;
    if (activeCount > 0) {
      dismissOpenProposals({ includePendingClarification: true });
      state.aiDraft = null;
    }
    const previewDrafts = [];
    for (const step of plan.steps) {
      if (step.skipped) continue;
      if (step.type === 'create' || step.type === 'autofind') {
        for (const d of step.items) {
          if (ensureWeekVisibleForDraft(d)) navigatedWeek = true;
          previewDrafts.push(d);
        }
      } else if (step.type === 'update') {
        for (const u of step.items) {
          previewDrafts.push({
            title: u.afterTitle,
            days: [u.after.day],
            start: u.after.start,
            durationMinutes: Math.round(u.after.duration * 60),
            category: u.after.category || 'personal',
            included: true
          });
        }
      }
    }
    if (activeCount > 0) {
      state.aiBatchDrafts = previewDrafts.map((d) => ({ ...d, included: true }));
    }
    replaceTyping({
      id: `a-${Date.now()}`,
      role: 'assistant',
      html: activeCount
        ? `<p>Prepared a <strong>${plan.steps.length}-step plan</strong>. Review below and click <strong>Confirm all</strong>.</p>`
        : '<p>None of the requested actions matched existing events or had enough details to apply.</p>',
      fallbackHtml,
      compoundPlan: plan,
      trace: buildMsgTrace(res, `Parse trace · Compound (${plan.steps.length} steps)`, `engine=${res.source} | steps=${plan.steps.map((s) => s.type).join(' -> ')}`)
    });
  } else if (res.intent === 'query') {
    const replySuggestions = Array.isArray(res.suggestions)
      ? res.suggestions.filter((s) => typeof s === 'string' && s.trim()).slice(0, 4)
      : [];
    replaceTyping({
      id: `a-${Date.now()}`,
      role: 'assistant',
      html: `<p>${escapeHtml(res.answer || 'Here is what I found on your schedule.')}</p>`,
      plainText: String(res.answer || '').trim(),
      fallbackHtml,
      replySuggestions,
      querySlots: Array.isArray(res.suggestedSlots) ? res.suggestedSlots : [],
      trace: buildMsgTrace(res, 'Parse trace · Schedule query', `engine=${res.source} | queryType=${res.queryType || 'agenda'} | hits=${res.suggestedSlots?.length || res.matchedEvents?.length || 0}`)
    });
  } else if (res.intent === 'update') {
    const rawUpdates = Array.isArray(res.updates) && res.updates.length
      ? res.updates
      : (res.update ? [res.update] : []);
    if (res.clarificationNeeded || !rawUpdates.length) {
      replaceTyping({
        id: `a-${Date.now()}`,
        role: 'assistant',
        html: `<p>${escapeHtml(res.clarificationQuestion || 'Tell me which event to update and the new time or day.')}</p>`,
        fallbackHtml,
        trace: buildMsgTrace(res, 'Parse trace · Update clarification', `engine=${res.source}`)
      });
    } else {
      dismissOpenProposals({ includePendingClarification: true });
      const normalizedItems = rawUpdates.map(normalizeUpdateItem);
      if (normalizedItems.length === 1) {
        const first = normalizedItems[0];
        state.aiDraft = {
          title: first.afterTitle,
          days: [first.after.day],
          start: first.after.start,
          durationMinutes: Math.round(first.after.duration * 60),
          category: first.after.category || state.events.find((e) => e.id === first.targetId)?.category || 'personal'
        };
      } else {
        state.aiDraft = null;
        state.aiBatchDrafts = normalizedItems.map((it) => ({
          title: it.afterTitle,
          days: [it.after.day],
          start: it.after.start,
          durationMinutes: Math.round(it.after.duration * 60),
          category: it.after.category || state.events.find((e) => e.id === it.targetId)?.category || 'personal',
          included: true
        }));
      }
      const first = normalizedItems[0];
      const summaryHtml = normalizedItems.length > 1
        ? `<p>Ready to update <strong>${normalizedItems.length} events</strong>. Review the changes below:</p>`
        : `<p>Ready to update <strong>${escapeHtml(first.targetTitle)}</strong> to <strong>${DAYS[first.after.day].short} · ${fmtRange(first.after.start, first.after.duration)}</strong>.</p>`;
      replaceTyping({
        id: `a-${Date.now()}`,
        role: 'assistant',
        html: summaryHtml,
        fallbackHtml,
        updateCard: {
          status: 'draft',
          items: normalizedItems,
          targetId: first.targetId,
          targetTitle: first.targetTitle,
          afterTitle: first.afterTitle,
          before: first.before,
          after: first.after,
          scope: first.scope,
          occurrenceDate: first.occurrenceDate,
          changes: first.changes,
          source: res.source
        },
        trace: buildMsgTrace(res, `Parse trace · Update (${normalizedItems.length})`, `engine=${res.source} | targets=${normalizedItems.map((i) => i.targetTitle).join(', ')}`)
      });
    }
  } else if (res.intent === 'create' && Array.isArray(res.events) && res.events.length > 1) {
    dismissOpenProposals({ includePendingClarification: true });
    state.aiDraft = null;
    const batchItems = res.events.map((ev) => ({ ...parsedToDraft(ev), included: true }));
    const readyBatch = batchItems.filter((x) => draftIsReady(x));
    for (const bd of readyBatch) {
      if (ensureWeekVisibleForDraft(bd)) {
        navigatedWeek = true;
        break;
      }
    }
    state.aiBatchDrafts = readyBatch;
    replaceTyping({
      id: `a-${Date.now()}`,
      role: 'assistant',
      html: `<p>Prepared <strong>${batchItems.length} events</strong> for batch scheduling. Previewing on your calendar:</p>`,
      fallbackHtml,
      batchDraft: {
        status: 'draft',
        items: batchItems,
        addedCount: 0,
        source: res.source
      },
      trace: buildMsgTrace(res, `Parse trace · Batch (${batchItems.length} items)`, `engine=${res.source} | count=${batchItems.length}`)
    });
  } else {
    const parsed = res.event || res;
    let draft;
    if (isSlotFollowUpReply(text, state.pendingClarification, res)) {
      const prevPending = state.pendingClarification;
      dismissPendingCard();
      draft = mergeFollowUpDraft(prevPending, parsed);
    } else {
      draft = parsedToDraft(parsed);
    }

    const willReplaceOpenProposals = draftIsReady(draft) || !state.chatMessages.some((m) => m.batchDraft?.status === 'draft');
    if (willReplaceOpenProposals) {
      dismissOpenProposals({ includePendingClarification: true });
    }

    if (draftIsReady(draft) && ensureWeekVisibleForDraft(draft)) {
      navigatedWeek = true;
    }

    const weekOccs = getWeekOccurrences(false);
    const conflicts = draftIsReady(draft) ? detectDraftConflicts(weekOccs, draft).length : 0;
    const trace = buildMsgTrace(
      res,
      draftIsReady(draft)
        ? `Parse trace · ${conflicts ? `${conflicts} overlap${conflicts > 1 ? 's' : ''}` : 'No conflicts'}`
        : 'Parse trace · Needs missing slot',
      `engine=${draft.source} | intent=${res.intent || 'create'} | days=[${draft.days.map((d) => DAYS[d].short).join(',') || 'none'}] | start=${draft.start !== null ? fmtHourFloat(draft.start, false) : 'missing'} | dur=${draft.durationMinutes}m | cat=${draft.category}`
    );

    const replyMsg = {
      id: `a-${Date.now()}`,
      role: 'assistant',
      html: res.intent === 'autofind' && res.autofind?.suggestedSlots?.length
        ? `<p>Found ${res.autofind.suggestedSlots.length} open ${draft.durationMinutes}-minute window${res.autofind.suggestedSlots.length > 1 ? 's' : ''} for <strong>${escapeHtml(draft.title)}</strong>. Pick a slot below or click <strong>Add to schedule</strong>.</p>`
        : buildAssistantSummaryHtml(draft),
      fallbackHtml,
      trace,
      autofindSlots: res.intent === 'autofind' ? (res.autofind?.suggestedSlots || []) : null,
      draft
    };
    replaceTyping(replyMsg);

    if (draftIsReady(draft)) {
      state.aiDraft = draft;
      state.pendingClarification = null;
    } else if (willReplaceOpenProposals) {
      state.aiDraft = null;
      state.pendingClarification = draft;
    }
  }

  state.isSendingChat = false;
  document.getElementById('chatSendBtn').disabled = false;

  renderChatMessages();
  if (navigatedWeek) renderAll();
  else renderCalendar();
}

function commitChatDraft(msg) {
  const d = msg.draft;
  if (!draftIsReady(d) || d.status !== 'draft') return;

  const previousSnapshot = cloneEventsList(state.events);
  pushUndoState(`add "${d.title.trim()}"`);

  ensureWeekVisibleForDraft(d);
  const records = materializeDraftEvents(d);
  state.events.push(...records);

  d.status = 'added';
  state.aiDraft = null;
  state.pendingClarification = null;
  saveEvents();
  renderChatMessages();
  renderAll();

  showToast(
    records.length > 1 ? `Added ${records.length} events for "${d.title.trim()}"` : `Added "${d.title.trim()}"`,
    () => {
      state.events = cloneEventsList(previousSnapshot);
      saveEvents();
      renderAll();
    }
  );
}

/* ==========================================================================
   Event Inspector (Edit / Duplicate / Delete + Undo Toast)
   ========================================================================== */

function populateInspectorDayOptions() {
  const select = document.getElementById('insDay');
  select.innerHTML = getDisplayDayOrder()
    .map((idx) => `<option value="${idx}">${DAYS[idx].full}</option>`)
    .join('');
}

function renderInspectorSwatches() {
  const wrap = document.getElementById('insSwatches');
  wrap.innerHTML = SWATCH_COLORS.map((c) => `
    <button
      type="button"
      class="swatch-btn ${state.inspectorColor === c ? 'active' : ''}"
      data-color="${c}"
      style="background:var(--ev-${c}-bar)"
      aria-label="Color ${c}"
    ></button>
  `).join('');

  wrap.querySelectorAll('.swatch-btn').forEach((btn) => {
    btn.onclick = () => {
      state.inspectorColor = btn.dataset.color;
      renderInspectorSwatches();
    };
  });
}

function ensureInspectorDurationOption(durMins) {
  const str = String(durMins);
  const durSelect = document.getElementById('insDuration');
  if (![...durSelect.options].some((o) => o.value === str)) {
    const opt = document.createElement('option');
    opt.value = str;
    opt.textContent = `${str} minutes`;
    durSelect.appendChild(opt);
  }
  durSelect.value = str;
}

function setInspectorScopeUi(scope = 'series') {
  state.inspectorScope = scope;
  document.querySelectorAll('#insScopeSeg .seg-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.scope === scope);
  });
}

function openInspectorCreate({ day = state.selectedDay, dateIso = null, start = 9, duration = 1, title = '', category = 'study' } = {}) {
  state.inspectorMode = 'create';
  state.inspectorEventId = null;
  state.inspectorOccurrenceDate = dateIso || toIsoDate(getDateForDayIndex(day));
  state.inspectorColor = CATEGORY_TO_COLOR[category] || 'mint';

  populateInspectorDayOptions();
  document.getElementById('inspectorEyebrow').textContent = 'NEW EVENT';
  document.getElementById('inspectorHeading').textContent = 'Create Event';
  document.getElementById('insSave').textContent = 'Create';
  document.getElementById('insDelete').classList.add('hidden');
  document.getElementById('insDuplicate').classList.add('hidden');
  document.getElementById('insScopeGroup').classList.add('hidden');

  document.getElementById('insTitle').value = title;
  document.getElementById('insDay').value = String(day);
  document.getElementById('insDate').value = state.inspectorOccurrenceDate;
  document.getElementById('insCategory').value = category;
  document.getElementById('insReminder').value = '15';
  document.getElementById('insStart').value = floatToTimeInput(snap15(start));
  document.getElementById('insRepeat').value = 'Once';
  document.getElementById('insLocation').value = '';
  document.getElementById('insNotes').value = '';
  ensureInspectorDurationOption(Math.max(15, Math.round(snap15(duration) * 60)));

  renderInspectorSwatches();
  document.getElementById('inspectorBackdrop').classList.remove('hidden');
  document.getElementById('insTitle').focus();
}

function openInspectorEdit(eventId, occurrenceDateIso = null) {
  const ev = state.events.find((e) => e.id === eventId);
  if (!ev) return;

  state.inspectorMode = 'edit';
  state.inspectorEventId = ev.id;
  state.inspectorOccurrenceDate = occurrenceDateIso || ev.startDate || toIsoDate(getDateForDayIndex(ev.day));
  state.inspectorColor = ev.color;

  populateInspectorDayOptions();
  document.getElementById('inspectorEyebrow').textContent = 'EVENT DETAILS';
  document.getElementById('inspectorHeading').textContent = 'Edit Event';
  document.getElementById('insSave').textContent = 'Save';
  document.getElementById('insDelete').classList.remove('hidden');
  document.getElementById('insDuplicate').classList.remove('hidden');

  const isRecurring = ev.repeat && ev.repeat !== 'Once';
  document.getElementById('insScopeGroup').classList.toggle('hidden', !isRecurring);
  setInspectorScopeUi('series');

  document.getElementById('insTitle').value = ev.title;
  document.getElementById('insDay').value = String(ev.day);
  document.getElementById('insDate').value = state.inspectorOccurrenceDate;
  document.getElementById('insCategory').value = ev.category || 'personal';
  document.getElementById('insReminder').value = ev.reminderMinutes !== null && ev.reminderMinutes !== undefined ? String(ev.reminderMinutes) : '';
  document.getElementById('insStart').value = floatToTimeInput(ev.start);
  document.getElementById('insRepeat').value = ev.repeat || 'Once';
  document.getElementById('insLocation').value = ev.location || '';
  document.getElementById('insNotes').value = ev.notes || '';
  ensureInspectorDurationOption(Math.round(ev.duration * 60));

  renderInspectorSwatches();
  document.getElementById('inspectorBackdrop').classList.remove('hidden');
  document.getElementById('insTitle').focus();
}

function closeInspector() {
  state.inspectorEventId = null;
  state.inspectorMode = 'edit';
  state.inspectorOccurrenceDate = null;
  document.getElementById('inspectorBackdrop').classList.add('hidden');
}

function showToast(message, undoHandler = null) {
  const toast = document.getElementById('toast');
  const msgEl = document.getElementById('toastMessage');
  const actionBtn = document.getElementById('toastAction');

  msgEl.textContent = message;
  if (undoHandler) {
    actionBtn.classList.remove('hidden');
    actionBtn.onclick = () => {
      undoHandler();
      toast.classList.add('hidden');
    };
  } else {
    actionBtn.classList.add('hidden');
    actionBtn.onclick = null;
  }

  toast.classList.remove('hidden');
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => {
    toast.classList.add('hidden');
  }, 5000);
}

/* ==========================================================================
   Settings Drawer & .ics Export
   ========================================================================== */

function syncNotificationButton() {
  const btn = document.getElementById('enableNotifBtn');
  if (!btn) return;
  if (typeof Notification === 'undefined') {
    btn.textContent = 'Alerts N/A';
    btn.disabled = true;
    return;
  }
  if (Notification.permission === 'granted') btn.textContent = 'Reminders: On';
  else if (Notification.permission === 'denied') btn.textContent = 'Reminders: Blocked';
  else btn.textContent = 'Enable Reminders';
}

function syncIosInstallHint() {
  const hint = document.getElementById('iosInstallHint');
  if (!hint) return;
  const ua = navigator.userAgent || '';
  const isIos = /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isStandalone = Boolean(window.matchMedia?.('(display-mode: standalone)')?.matches || navigator.standalone);
  hint.classList.toggle('hidden', !(isIos && !isStandalone));
}

function openSettings() {
  document.getElementById('setName').value = state.settings.name;
  document.getElementById('setInitials').value = state.settings.initials;
  document.getElementById('setStartHour').value = String(state.settings.startHour);
  document.getElementById('setEndHour').value = String(state.settings.endHour);

  document.querySelectorAll('#setThemeSeg .seg-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.theme === state.settings.theme);
  });
  document.querySelectorAll('#setFormatSeg .seg-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.format === state.settings.timeFormat);
  });
  document.querySelectorAll('#setWeekStartSeg .seg-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.weekstart === state.settings.weekStart);
  });
  syncNotificationButton();
  syncIosInstallHint();
  renderAccountUi();
  refreshWebCalStatus();
  refreshPushStatus();

  document.getElementById('settingsBackdrop').classList.remove('hidden');
}

function closeSettings() {
  document.getElementById('settingsBackdrop').classList.add('hidden');
}

function exportCalendarIcs() {
  const icsText = serializeIcsEvents(state.events, getDateForDayIndex);
  const blob = new Blob([icsText], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'smart-week-planner.ics';
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
  showToast('Exported smart-week-planner.ics');
}

function importIcsFromText(icsText) {
  const imported = parseIcsText(icsText, state.weekStart, state.settings.weekStart);
  if (!imported.length) {
    showToast('No calendar events found in .ics file.');
    return 0;
  }
  pushUndoState(`import ${imported.length} .ics events`);
  const byUid = new Map(state.events.map((ev, idx) => [ev.uid || `${ev.id}@smartweekplanner`, idx]));
  let added = 0;
  let updated = 0;
  for (const item of imported) {
    const existingIdx = byUid.get(item.uid);
    if (existingIdx !== undefined) {
      state.events[existingIdx] = { ...item, id: state.events[existingIdx].id };
      updated++;
    } else {
      state.events.push(item);
      byUid.set(item.uid, state.events.length - 1);
      added++;
    }
  }
  saveEvents();
  renderAll();
  showToast(`Imported ${added} new${updated ? ` · ${updated} updated` : ''} from .ics`);
  return imported.length;
}

function exportJsonBackup() {
  const payload = JSON.stringify({
    version: 2,
    exportedAt: new Date().toISOString(),
    settings: state.settings,
    events: state.events,
    tasks: state.tasks
  }, null, 2);
  const blob = new Blob([payload], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'smart-week-planner-backup.json';
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
  showToast('Exported JSON backup');
}

function importJsonFromText(jsonText) {
  try {
    const data = JSON.parse(jsonText);
    const list = Array.isArray(data?.events) ? data.events : (Array.isArray(data) ? data : null);
    if (!list) throw new Error('Invalid backup format');
    pushUndoState('import JSON backup');
    const refWeek = state.weekStart;
    state.events = list.map((ev, i) => normalizeEventRecord(ev, i, refWeek, state.settings.weekStart));
    if (Array.isArray(data?.tasks)) {
      state.tasks = data.tasks;
      saveTasks();
    }
    saveEvents();
    renderAll();
    showToast(`Restored ${state.events.length} events from JSON`);
    return state.events.length;
  } catch {
    showToast('Could not parse JSON backup file.');
    return 0;
  }
}

function dispatchBrowserNotification(title, options = {}) {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  const swOptions = {
    icon: './apple-touch-icon.png',
    badge: './apple-touch-icon.png',
    ...options
  };
  if (typeof navigator !== 'undefined' && navigator.serviceWorker?.ready) {
    navigator.serviceWorker.ready
      .then((reg) => {
        if (reg && typeof reg.showNotification === 'function') {
          return reg.showNotification(title, swOptions);
        }
        throw new Error('showNotification unavailable');
      })
      .catch(() => {
        try {
          new Notification(title, options);
        } catch {
          // ignore Notification construction errors in headless/sandbox environments
        }
      });
    return;
  }
  try {
    new Notification(title, options);
  } catch {
    // ignore Notification construction errors in headless/sandbox environments
  }
}

function checkUpcomingReminders() {
  const now = new Date();
  const todayIso = toIsoDate(now);
  const nowMins = now.getHours() * 60 + now.getMinutes();
  const todayWeek = expandEventsForWeek(state.events, now, state.settings.weekStart);

  let notifiedMap = {};
  try {
    notifiedMap = JSON.parse(sessionStorage.getItem(STORAGE_NOTIFIED) || '{}');
  } catch {
    notifiedMap = {};
  }

  let changed = false;
  for (const occ of todayWeek) {
    if (occ.dateIso !== todayIso) continue;
    if (occ.reminderMinutes === null || occ.reminderMinutes === undefined) continue;
    const startMins = Math.round(occ.start * 60);
    const minsLeft = startMins - nowMins;
    if (minsLeft >= 0 && minsLeft <= occ.reminderMinutes && !notifiedMap[occ.occurrenceKey]) {
      notifiedMap[occ.occurrenceKey] = true;
      changed = true;
      const msgText = minsLeft === 0
        ? `Starting now: ${occ.title}`
        : `In ${minsLeft}m: ${occ.title}`;
      showToast(msgText);
      dispatchBrowserNotification(occ.title, {
        body: `${minsLeft === 0 ? 'Starting now' : `Starts in ${minsLeft} minutes`} (${fmtRange(occ.start, occ.duration)})`
      });
    }
  }
  if (changed) {
    try {
      sessionStorage.setItem(STORAGE_NOTIFIED, JSON.stringify(notifiedMap));
    } catch {
      // ignore storage quota errors
    }
  }
}

/* ==========================================================================
   Cross-Week Quick Search (/) & Unscheduled Tasks Timeboxing
   ========================================================================== */

function openSearchModal() {
  const backdrop = document.getElementById('searchBackdrop');
  const input = document.getElementById('searchInput');
  if (!backdrop || !input) return;
  input.value = '';
  renderSearchResults('');
  backdrop.classList.remove('hidden');
  input.focus();
}

function closeSearchModal() {
  document.getElementById('searchBackdrop')?.classList.add('hidden');
}

function jumpToEvent(ev) {
  const targetDate = ev.startDate ? parseIsoDate(ev.startDate) : null;
  if (targetDate && (ev.repeat === 'Once' || ev.repeat === 'Biweekly' || ev.boundedStart)) {
    state.weekStart = getStartOfWeek(targetDate, state.settings.weekStart);
    state.miniMonthDate = new Date(targetDate.getFullYear(), targetDate.getMonth(), 1);
  }
  state.selectedDay = ev.day;
  closeSearchModal();
  renderAll();
  openInspectorEdit(ev.id, ev.startDate || toIsoDate(getDateForDayIndex(ev.day)));
}

function renderSearchResults(query = '') {
  const container = document.getElementById('searchResults');
  if (!container) return;
  const q = query.trim().toLowerCase();

  const matchedEvents = state.events.filter((ev) => {
    if (!q) return true;
    const hay = `${ev.title} ${ev.category} ${ev.location || ''} ${ev.notes || ''} ${ev.startDate || ''}`.toLowerCase();
    return hay.includes(q);
  });

  if (!matchedEvents.length) {
    container.innerHTML = '<p class="muted" style="padding:8px 0">No matching events found.</p>';
    return;
  }

  container.innerHTML = matchedEvents.slice(0, 12).map((ev) => `
    <button type="button" class="search-result-btn" data-search-ev="${escapeHtml(ev.id)}">
      <div>
        <strong>${escapeHtml(ev.title)}</strong>
        <div class="muted" style="font-size:11px">${DAYS[ev.day].short} · ${fmtRange(ev.start, ev.duration)} · ${escapeHtml(ev.repeat)}${ev.repeat === 'Once' && ev.startDate ? ` (${ev.startDate})` : ''}</div>
      </div>
      <span class="status-pill">${escapeHtml(ev.category)}</span>
    </button>
  `).join('');

  container.querySelectorAll('[data-search-ev]').forEach((btn) => {
    btn.onclick = () => {
      const found = state.events.find((x) => x.id === btn.dataset.searchEv);
      if (found) jumpToEvent(found);
    };
  });
}

function openTasksModal() {
  renderTasksModal();
  document.getElementById('tasksBackdrop')?.classList.remove('hidden');
  document.getElementById('taskTitleInput')?.focus();
}

function closeTasksModal() {
  document.getElementById('tasksBackdrop')?.classList.add('hidden');
}

function autoPlaceSingleTask(task) {
  const weekOccs = getWeekOccurrences(false);
  const slots = findOpenSlots(weekOccs, {
    weekStartPref: state.settings.weekStart,
    weekStartDate: state.weekStart,
    startHour: state.settings.startHour,
    endHour: state.settings.endHour,
    durationHours: Math.max(0.25, task.durationMinutes / 60),
    maxResults: 1
  });
  if (!slots.length) return null;

  const slot = slots[0];
  const color = CATEGORY_TO_COLOR[task.category] || 'mint';
  const newEv = normalizeEventRecord({
    id: makeId(),
    title: task.title,
    day: slot.day,
    start: slot.start,
    duration: slot.duration,
    color,
    category: task.category,
    repeat: 'Once',
    startDate: slot.dateIso || toIsoDate(getDateForDayIndex(slot.day)),
    boundedStart: true,
    reminderMinutes: 15
  }, state.events.length, state.weekStart, state.settings.weekStart);

  state.events.push(newEv);
  task.status = 'scheduled';
  task.done = false;
  task.scheduledEventId = newEv.id;
  return { newEv, slot };
}

function renderTasksModal() {
  const list = document.getElementById('taskList');
  if (!list) return;
  if (!state.tasks.length) {
    list.innerHTML = '<p class="muted" style="padding:8px 0">No unscheduled tasks yet — add one above to auto-place it into free slots.</p>';
    return;
  }

  list.innerHTML = state.tasks.map((t) => {
    const taskStatus = t.done ? 'done' : (t.status === 'scheduled' ? 'scheduled' : 'backlog');
    const linkedEv = t.scheduledEventId ? state.events.find((ev) => ev.id === t.scheduledEventId) : null;
    const statusPillHtml = taskStatus === 'scheduled'
      ? (linkedEv
        ? `<button type="button" class="task-status-pill task-jump-ev-btn" data-ev-id="${escapeHtml(linkedEv.id)}">Scheduled</button>`
        : '<span class="task-status-pill">Scheduled</span>')
      : '';
    return `
    <div class="task-row ${t.done ? 'is-done' : ''}" data-task-id="${escapeHtml(t.id)}">
      <label class="task-row-left">
        <input type="checkbox" class="task-check" ${t.done ? 'checked' : ''} />
        <div>
          <strong>${escapeHtml(t.title)}</strong>
          <div class="muted" style="font-size:11px">${t.durationMinutes}m · ${escapeHtml(t.category)}</div>
        </div>
      </label>
      <div class="task-row-actions">
        ${statusPillHtml}
        ${taskStatus === 'backlog' ? `<button type="button" class="secondary-btn task-autoplace-btn">${UI_ICONS.autoplace}Auto-place</button>` : ''}
        <button type="button" class="secondary-btn task-del-btn" aria-label="Remove task">×</button>
      </div>
    </div>
  `;
  }).join('');

  list.querySelectorAll('.task-row').forEach((row) => {
    const task = state.tasks.find((x) => x.id === row.dataset.taskId);
    if (!task) return;
    row.querySelector('.task-check').onchange = (e) => {
      task.done = e.target.checked;
      const hasLinked = task.scheduledEventId && state.events.some((ev) => ev.id === task.scheduledEventId);
      task.status = task.done ? 'done' : (hasLinked ? 'scheduled' : 'backlog');
      saveTasks();
      renderTasksModal();
    };
    row.querySelector('.task-jump-ev-btn')?.addEventListener('click', (e) => {
      const ev = state.events.find((x) => x.id === e.currentTarget.dataset.evId);
      if (ev) {
        closeTasksModal();
        jumpToEvent(ev);
      }
    });
    row.querySelector('.task-autoplace-btn')?.addEventListener('click', () => {
      pushUndoState(`schedule task "${task.title}"`);
      const placed = autoPlaceSingleTask(task);
      if (!placed) {
        state.undoStack.pop();
        syncUndoButtons();
        showToast('No open window fits this task in the current week.');
        return;
      }
      saveEvents();
      saveTasks();
      renderTasksModal();
      renderAll();
      showToast(`Scheduled "${task.title}" on ${DAYS[placed.slot.day].short} · ${fmtHourFloat(placed.slot.start, false)}`);
    });
    row.querySelector('.task-del-btn').onclick = () => {
      state.tasks = state.tasks.filter((x) => x.id !== task.id);
      saveTasks();
      renderTasksModal();
    };
  });
}

/* ==========================================================================
   Event Wiring & Keyboard Shortcuts
   ========================================================================== */

function openChatDrawer() {
  const panel = document.getElementById('aiChatPanel');
  panel.classList.add('chat-open');
  setTimeout(() => document.getElementById('chatInput').focus(), 100);
}

function closeChatDrawer() {
  document.getElementById('aiChatPanel').classList.remove('chat-open');
}

function bindEvents() {
  const isMac = /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent || '');
  const hint = document.getElementById('shortcutHint');
  if (hint) hint.textContent = isMac ? '⌘K' : 'Ctrl K';

  // Topbar actions
  document.getElementById('prevWeek').onclick = () => {
    state.weekStart.setDate(state.weekStart.getDate() - 7);
    state.miniMonthDate = new Date(state.weekStart.getFullYear(), state.weekStart.getMonth(), 1);
    renderAll();
  };
  document.getElementById('nextWeek').onclick = () => {
    state.weekStart.setDate(state.weekStart.getDate() + 7);
    state.miniMonthDate = new Date(state.weekStart.getFullYear(), state.weekStart.getMonth(), 1);
    renderAll();
  };
  document.getElementById('todayBtn').onclick = () => {
    const today = new Date();
    state.weekStart = getStartOfWeek(today, state.settings.weekStart);
    state.selectedDay = getMondayIndex(today);
    state.miniMonthDate = new Date(today.getFullYear(), today.getMonth(), 1);
    renderAll();
  };
  document.getElementById('themeBtn').onclick = () => {
    state.settings.theme = isDarkActive() ? 'light' : 'dark';
    saveSettings();
    applyTheme();
  };

  // Live A – L Style Switcher Slider
  const setStyle = (styleKey) => {
    state.settings.uiStyle = styleKey;
    saveSettings();
    applyUiStyle();
    applyTheme();
  };

  const styleSlider = document.getElementById('styleSlider');
  if (styleSlider) {
    const onSlide = () => {
      const idx = Math.max(0, Math.min(UI_STYLES.length - 1, Number(styleSlider.value)));
      setStyle(UI_STYLES[idx].key);
    };
    styleSlider.addEventListener('input', onSlide);
    styleSlider.addEventListener('change', onSlide);
  }

  document.querySelectorAll('.style-stop').forEach((btn) => {
    btn.onclick = () => setStyle(btn.dataset.styleStop);
  });

  document.getElementById('styleOriginalBtn').onclick = () => setStyle('organic');
  const topbarStyleSelect = document.getElementById('topbarStyleSelect');
  if (topbarStyleSelect) {
    topbarStyleSelect.addEventListener('change', (e) => {
      setStyle(e.target.value);
    });
  }
  document.getElementById('styleToggleBarBtn').onclick = () => {
    state.settings.styleBarCollapsed = !state.settings.styleBarCollapsed;
    saveSettings();
    applyUiStyle();
  };
  document.getElementById('openChatBtn').onclick = () => {
    const panel = document.getElementById('aiChatPanel');
    if (panel.classList.contains('chat-open')) closeChatDrawer();
    else openChatDrawer();
  };
  document.getElementById('chatCloseBtn').onclick = closeChatDrawer;
  document.getElementById('settingsBtn').onclick = openSettings;
  document.getElementById('avatarBtn').onclick = openSettings;

  // View toggles
  document.querySelectorAll('.view-btn').forEach((btn) => {
    btn.onclick = () => {
      state.view = btn.dataset.view;
      renderAll();
    };
  });

  // Mobile bottom navigation
  document.getElementById('navSchedule').onclick = () => {
    closeChatDrawer();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  document.getElementById('navAdd').onclick = () => {
    const panel = document.getElementById('aiChatPanel');
    if (panel.classList.contains('chat-open')) closeChatDrawer();
    else openChatDrawer();
  };
  document.getElementById('navSettings').onclick = openSettings;

  // AI Chat Composer
  const chatModelSelect = document.getElementById('chatModelSelect');
  if (chatModelSelect) {
    chatModelSelect.addEventListener('change', (e) => {
      state.settings.aiModel = e.target.value || 'auto';
      saveSettings();
      syncModelStatusUi();
    });
  }
  const chatInput = document.getElementById('chatInput');
  chatInput.addEventListener('input', () => {
    chatInput.style.height = 'auto';
    chatInput.style.height = `${Math.min(110, chatInput.scrollHeight)}px`;
  });
  chatInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendChatMessage();
    }
  });
  document.getElementById('chatSendBtn').onclick = () => sendChatMessage();
  document.getElementById('chatClearBtn').onclick = () => {
    state.aiDraft = null;
    state.aiBatchDrafts = [];
    state.pendingClarification = null;
    state.chatMessages = [createWelcomeMessage()];
    renderChatMessages();
    renderCalendar();
  };

  // Inspector Modal
  document.getElementById('inspectorClose').onclick = closeInspector;
  document.getElementById('insCancel').onclick = closeInspector;
  document.getElementById('inspectorBackdrop').onclick = (e) => {
    if (e.target.id === 'inspectorBackdrop') closeInspector();
  };
  document.getElementById('insCategory').onchange = (e) => {
    const mapped = CATEGORY_TO_COLOR[e.target.value];
    if (mapped) {
      state.inspectorColor = mapped;
      renderInspectorSwatches();
    }
  };
  document.querySelectorAll('#insScopeSeg .seg-btn').forEach((btn) => {
    btn.onclick = () => setInspectorScopeUi(btn.dataset.scope);
  });
  document.getElementById('insDate').onchange = (e) => {
    const val = e.target.value;
    if (!val) return;
    const [y, m, d] = val.split('-').map(Number);
    if (y && m && d) {
      document.getElementById('insDay').value = String(getMondayIndex(new Date(y, m - 1, d)));
    }
  };
  document.getElementById('insDay').onchange = (e) => {
    const dIdx = Number(e.target.value);
    document.getElementById('insDate').value = toIsoDate(getDateForDayIndex(dIdx));
  };
  document.getElementById('insDuplicate').onclick = () => {
    if (!state.inspectorEventId) return;
    const orig = state.events.find((e) => e.id === state.inspectorEventId);
    if (!orig) return;
    pushUndoState(`duplicate "${orig.title}"`);
    state.events.push({
      ...orig,
      id: makeId(),
      uid: `${makeId()}@smartweekplanner`,
      exdates: [...(orig.exdates || [])],
      title: `${orig.title} (copy)`
    });
    saveEvents();
    closeInspector();
    renderAll();
    showToast(`Duplicated "${orig.title}"`);
  };
  document.getElementById('insDelete').onclick = () => {
    if (!state.inspectorEventId) return;
    const idx = state.events.findIndex((e) => e.id === state.inspectorEventId);
    if (idx < 0) return;
    const target = state.events[idx];
    const occDate = state.inspectorOccurrenceDate;

    if (target.repeat !== 'Once' && state.inspectorScope === 'single' && occDate) {
      pushUndoState(`skip occurrence of "${target.title}"`);
      const prevEx = [...(target.exdates || [])];
      target.exdates = [...new Set([...prevEx, occDate])];
      saveEvents();
      closeInspector();
      renderAll();
      showToast(`Removed "${target.title}" on ${occDate}`, () => {
        target.exdates = prevEx;
        saveEvents();
        renderAll();
      });
      return;
    }

    pushUndoState(`delete "${target.title}"`);
    const removed = state.events[idx];
    state.events.splice(idx, 1);
    saveEvents();
    closeInspector();
    renderAll();
    showToast(`Deleted "${removed.title}"`, () => {
      state.events.splice(idx, 0, removed);
      saveEvents();
      renderAll();
    });
  };
  document.getElementById('inspectorForm').onsubmit = (e) => {
    e.preventDefault();
    const title = document.getElementById('insTitle').value.trim() || 'Untitled event';
    const day = Number(document.getElementById('insDay').value);
    const category = document.getElementById('insCategory').value;
    const parsedStart = timeInputToFloat(document.getElementById('insStart').value);
    const start = parsedStart !== null ? snap15(parsedStart) : 9;
    const duration = Math.max(0.25, Number(document.getElementById('insDuration').value) / 60);
    const repeat = document.getElementById('insRepeat').value;
    const location = document.getElementById('insLocation').value.trim();
    const notes = document.getElementById('insNotes').value.trim();
    const dateVal = document.getElementById('insDate').value || toIsoDate(getDateForDayIndex(day));
    const remRaw = document.getElementById('insReminder').value;
    const reminderMinutes = remRaw === '' ? null : Number(remRaw);

    if (state.inspectorMode === 'create' || !state.inspectorEventId) {
      pushUndoState(`create "${title}"`);
      const created = normalizeEventRecord({
        id: makeId(),
        title,
        day,
        start,
        duration,
        repeat,
        category,
        color: state.inspectorColor,
        location,
        notes,
        startDate: dateVal,
        boundedStart: repeat === 'Once' || repeat === 'Biweekly',
        reminderMinutes
      }, state.events.length, state.weekStart, state.settings.weekStart);
      state.events.push(created);
      saveEvents();
      closeInspector();
      renderAll();
      showToast(`Created "${title}"`);
      return;
    }

    const ev = state.events.find((x) => x.id === state.inspectorEventId);
    if (!ev) return;

    if (ev.repeat !== 'Once' && state.inspectorScope === 'single' && state.inspectorOccurrenceDate) {
      pushUndoState(`edit single "${ev.title}"`);
      ev.exdates = [...new Set([...(ev.exdates || []), state.inspectorOccurrenceDate])];
      const detached = normalizeEventRecord({
        id: makeId(),
        title,
        day,
        start,
        duration,
        repeat: 'Once',
        category,
        color: state.inspectorColor,
        location,
        notes,
        startDate: dateVal,
        boundedStart: true,
        reminderMinutes
      }, state.events.length, state.weekStart, state.settings.weekStart);
      state.events.push(detached);
      saveEvents();
      closeInspector();
      renderAll();
      showToast(`Updated single occurrence "${title}"`);
      return;
    }

    pushUndoState(`edit "${title}"`);
    Object.assign(ev, {
      title,
      day,
      category,
      start: parsedStart !== null ? snap15(parsedStart) : ev.start,
      duration,
      repeat,
      location,
      notes,
      color: state.inspectorColor,
      reminderMinutes,
      ...(repeat === 'Once' || repeat === 'Biweekly' ? { startDate: dateVal, boundedStart: true } : {})
    });
    saveEvents();
    closeInspector();
    renderAll();
    showToast(`Saved "${title}"`);
  };

  document.getElementById('newEventBtn')?.addEventListener('click', () => {
    openInspectorCreate({
      day: state.selectedDay,
      dateIso: toIsoDate(getDateForDayIndex(state.selectedDay)),
      start: 10,
      duration: 1
    });
  });
  document.getElementById('undoBtn')?.addEventListener('click', () => performUndo());
  document.getElementById('redoBtn')?.addEventListener('click', () => performRedo());

  // Settings Drawer
  document.getElementById('settingsClose').onclick = closeSettings;
  document.getElementById('settingsBackdrop').onclick = (e) => {
    if (e.target.id === 'settingsBackdrop') closeSettings();
  };
  document.getElementById('setName').oninput = (e) => {
    state.settings.name = e.target.value.trim() || 'Alex';
    saveSettings();
    renderHeaderMeta();
    scheduleProfileSync();
  };
  document.getElementById('setInitials').oninput = (e) => {
    state.settings.initials = e.target.value.trim().toUpperCase() || 'AM';
    saveSettings();
    renderHeaderMeta();
    scheduleProfileSync();
  };
  document.querySelectorAll('#setThemeSeg .seg-btn').forEach((btn) => {
    btn.onclick = () => {
      state.settings.theme = btn.dataset.theme;
      saveSettings();
      openSettings();
      applyTheme();
    };
  });
  document.querySelectorAll('#setFormatSeg .seg-btn').forEach((btn) => {
    btn.onclick = () => {
      state.settings.timeFormat = btn.dataset.format;
      saveSettings();
      openSettings();
      renderAll();
      renderChatMessages();
    };
  });
  document.querySelectorAll('#setWeekStartSeg .seg-btn').forEach((btn) => {
    btn.onclick = () => {
      state.settings.weekStart = btn.dataset.weekstart;
      const midWeek = new Date(state.weekStart.getFullYear(), state.weekStart.getMonth(), state.weekStart.getDate() + 3);
      state.weekStart = getStartOfWeek(midWeek, state.settings.weekStart);
      saveSettings();
      openSettings();
      renderAll();
      renderChatMessages();
    };
  });
  document.getElementById('setStartHour').onchange = (e) => {
    state.settings.startHour = Number(e.target.value);
    if (state.settings.endHour <= state.settings.startHour) {
      state.settings.endHour = Math.min(23, state.settings.startHour + 8);
    }
    saveSettings();
    renderCalendar();
  };
  document.getElementById('setEndHour').onchange = (e) => {
    state.settings.endHour = Number(e.target.value);
    if (state.settings.endHour <= state.settings.startHour) {
      state.settings.startHour = Math.max(6, state.settings.endHour - 8);
    }
    saveSettings();
    renderCalendar();
  };
  document.getElementById('exportIcsBtn').onclick = exportCalendarIcs;
  document.getElementById('importIcsBtn')?.addEventListener('click', () => {
    document.getElementById('importIcsInput')?.click();
  });
  document.getElementById('importIcsInput')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    importIcsFromText(await file.text());
    e.target.value = '';
    closeSettings();
  });
  document.getElementById('exportJsonBtn')?.addEventListener('click', exportJsonBackup);
  document.getElementById('importJsonBtn')?.addEventListener('click', () => {
    document.getElementById('importJsonInput')?.click();
  });
  document.getElementById('importJsonInput')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    importJsonFromText(await file.text());
    e.target.value = '';
    closeSettings();
  });
  document.getElementById('enableNotifBtn')?.addEventListener('click', async () => {
    if (typeof Notification === 'undefined') return;
    const perm = await Notification.requestPermission().catch(() => 'denied');
    syncNotificationButton();
    if (perm === 'granted') checkUpcomingReminders();
  });

  // Search Modal
  document.getElementById('searchBtn')?.addEventListener('click', openSearchModal);
  document.getElementById('copyFreeTimesBtn')?.addEventListener('click', copyFreeTimesToClipboard);
  document.getElementById('searchClose')?.addEventListener('click', closeSearchModal);
  document.getElementById('searchBackdrop')?.addEventListener('click', (e) => {
    if (e.target.id === 'searchBackdrop') closeSearchModal();
  });
  document.getElementById('searchInput')?.addEventListener('input', (e) => {
    renderSearchResults(e.target.value);
  });

  // Tasks & Timeboxing Modal
  document.getElementById('tasksBtn')?.addEventListener('click', openTasksModal);
  document.getElementById('tasksClose')?.addEventListener('click', closeTasksModal);
  document.getElementById('tasksBackdrop')?.addEventListener('click', (e) => {
    if (e.target.id === 'tasksBackdrop') closeTasksModal();
  });
  document.getElementById('taskForm')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const titleInput = document.getElementById('taskTitleInput');
    const title = titleInput.value.trim();
    if (!title) return;
    const durationMinutes = Number(document.getElementById('taskDurSelect').value) || 60;
    const category = document.getElementById('taskCatSelect').value || 'study';
    state.tasks.push({
      id: makeId(),
      title,
      durationMinutes,
      category,
      done: false,
      status: 'backlog',
      scheduledEventId: null
    });
    titleInput.value = '';
    saveTasks();
    renderTasksModal();
  });
  document.getElementById('autoPlaceAllBtn')?.addEventListener('click', () => {
    const pending = state.tasks.filter((t) => !t.done && t.status !== 'scheduled');
    if (!pending.length) {
      showToast('No open tasks to place.');
      return;
    }
    pushUndoState(`auto-place ${pending.length} tasks`);
    let count = 0;
    for (const t of pending) {
      if (autoPlaceSingleTask(t)) count++;
    }
    if (!count) {
      state.undoStack.pop();
      syncUndoButtons();
      showToast('No open windows available this week.');
      return;
    }
    saveEvents();
    saveTasks();
    renderTasksModal();
    renderAll();
    showToast(`Auto-placed ${count} task${count > 1 ? 's' : ''} onto this week`);
  });

  document.getElementById('resetSamplesBtn').onclick = () => {
    const previous = cloneEventsList(state.events);
    pushUndoState('reset sample week');
    state.events = createSampleEvents(state.weekStart, state.settings.weekStart);
    saveEvents();
    closeSettings();
    renderAll();
    showToast('Restored sample week', () => {
      state.events = previous;
      saveEvents();
      renderAll();
    });
  };

  // Global keyboard shortcuts
  document.addEventListener('keydown', (e) => {
    const authGateEl = document.getElementById('authGate');
    if (authGateEl && !authGateEl.classList.contains('hidden')) {
      if (e.key === 'Escape' && state.auth.canDismissGate) {
        hideAuthGate();
      }
      return;
    }
    const delAccEl = document.getElementById('deleteAccountBackdrop');
    if (delAccEl && !delAccEl.classList.contains('hidden')) {
      if (e.key === 'Escape') closeDeleteAccountModal();
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      openChatDrawer();
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      openSearchModal();
      return;
    }
    const tag = document.activeElement?.tagName;
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') {
      e.preventDefault();
      if (e.shiftKey) performRedo();
      else performUndo();
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'y' && tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') {
      e.preventDefault();
      performRedo();
      return;
    }
    if (e.key === 'Escape') {
      if (!document.getElementById('searchBackdrop')?.classList.contains('hidden')) closeSearchModal();
      else if (!document.getElementById('tasksBackdrop')?.classList.contains('hidden')) closeTasksModal();
      else if (!document.getElementById('inspectorBackdrop').classList.contains('hidden')) closeInspector();
      else if (!document.getElementById('settingsBackdrop').classList.contains('hidden')) closeSettings();
      else if (document.getElementById('aiChatPanel').classList.contains('chat-open')) closeChatDrawer();
      return;
    }
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

    if (e.key === '/') {
      e.preventDefault();
      openSearchModal();
    } else if (e.key === 'ArrowLeft') document.getElementById('prevWeek').click();
    else if (e.key === 'ArrowRight') document.getElementById('nextWeek').click();
    else if (e.key.toLowerCase() === 'n') {
      e.preventDefault();
      document.getElementById('newEventBtn')?.click();
    }
    else if (e.key.toLowerCase() === 't') document.getElementById('todayBtn').click();
    else if (e.key === '1') { state.view = 'week'; renderAll(); }
    else if (e.key === '2') { state.view = 'day'; renderAll(); }
    else if (e.key === '3') { state.view = 'agenda'; renderAll(); }
    else if (e.key === '[' || e.key === ']') {
      const curIdx = UI_STYLES.findIndex((s) => s.key === state.settings.uiStyle);
      const baseIdx = curIdx >= 0 ? curIdx : 0;
      const nextIdx = (baseIdx + (e.key === ']' ? 1 : -1) + UI_STYLES.length) % UI_STYLES.length;
      state.settings.uiStyle = UI_STYLES[nextIdx].key;
      saveSettings();
      applyUiStyle();
      applyTheme();
    }
  });

  window.addEventListener('resize', () => {
    renderDayStrip();
    const plugin = activePluginKey ? window.WORLD_PLUGINS?.[activePluginKey] : null;
    if (plugin && typeof plugin.onResize === 'function') {
      try {
        plugin.onResize(window.innerWidth, window.innerHeight, getWorldContext());
      } catch (err) {
        console.error('[world-plugin] onResize failed:', err);
      }
    }
  });

  window.addEventListener('pointermove', (e) => {
    const vw = window.innerWidth || 1;
    const vh = window.innerHeight || 1;
    worldPointerState.x = Math.max(0, Math.min(1, e.clientX / vw));
    worldPointerState.y = Math.max(0, Math.min(1, e.clientY / vh));
    if (isReducedMotionActive()) {
      worldPointerState.smoothX = worldPointerState.x;
      worldPointerState.smoothY = worldPointerState.y;
    }
  }, { passive: true });

  document.documentElement?.addEventListener('pointerleave', () => {
    worldPointerState.x = WORLD_POINTER_DEFAULT.x;
    worldPointerState.y = WORLD_POINTER_DEFAULT.y;
    if (isReducedMotionActive()) {
      worldPointerState.smoothX = WORLD_POINTER_DEFAULT.x;
      worldPointerState.smoothY = WORLD_POINTER_DEFAULT.y;
    }
  }, { passive: true });
}

/* ==========================================================================
   Generative Multi-World <canvas> Engine (Astral / Punk Zine / OP-1 / Biolume)
   ========================================================================== */

let requestWorldCanvasRedraw = null;

function initWorldCanvas() {
  const canvas = document.getElementById('worldCanvas');
  if (!canvas || typeof canvas.getContext !== 'function') return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const reducedMotionQuery = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  let width = 0;
  let height = 0;
  let smoothX = worldPointerState.smoothX;
  let smoothY = worldPointerState.smoothY;
  let rafId = null;

  const stars = Array.from({ length: 78 }, (_, i) => ({
    x: (Math.sin(i * 19.31) * 0.5 + 0.5),
    y: (Math.cos(i * 43.17) * 0.5 + 0.5),
    r: 0.7 + (i % 4) * 0.45,
    depth: 0.3 + (i % 5) * 0.25,
    phase: i * 0.7
  }));

  const zineShapes = Array.from({ length: 16 }, (_, i) => ({
    x: (Math.sin(i * 11.7) * 0.5 + 0.5),
    y: (Math.cos(i * 27.9) * 0.5 + 0.5),
    vx: ((i % 2 === 0 ? 1 : -1) * (0.008 + (i % 4) * 0.004)),
    vy: ((i % 3 === 0 ? 1 : -1) * (0.006 + (i % 3) * 0.003)),
    size: 16 + (i % 4) * 9,
    rot: i * 0.6,
    vRot: (i % 2 === 0 ? 1 : -1) * 0.25,
    kind: i % 4 // 0: cross, 1: ring, 2: triangle, 3: zigzag
  }));

  const spores = Array.from({ length: 44 }, (_, i) => ({
    x: (Math.sin(i * 31.1) * 0.5 + 0.5),
    y: (Math.cos(i * 17.7) * 0.5 + 0.5),
    speed: 0.012 + (i % 5) * 0.004,
    r: 1.6 + (i % 4) * 0.9,
    phase: i * 0.9
  }));

  const resize = () => {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    width = window.innerWidth;
    height = window.innerHeight;
    canvas.width = Math.max(1, Math.floor(width * dpr));
    canvas.height = Math.max(1, Math.floor(height * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };

  const drawAstral = (t, dark) => {
    const accent = dark ? '0, 240, 255' : '0, 119, 182';
    const gold = dark ? '255, 184, 0' : '232, 93, 4';
    const cx = width * 0.52 + (smoothX - 0.5) * 32;
    const cy = height * 0.46 + (smoothY - 0.5) * 24;

    // Astrolabe coordinate rings
    ctx.save();
    ctx.translate(cx, cy);
    for (let ring = 0; ring < 2; ring++) {
      const radius = Math.min(width, height) * (ring === 0 ? 0.34 : 0.48);
      ctx.save();
      ctx.rotate(t * (ring === 0 ? 0.045 : -0.028));
      ctx.strokeStyle = `rgba(${ring === 0 ? accent : gold}, ${dark ? 0.16 : 0.12})`;
      ctx.lineWidth = 1;
      ctx.setLineDash(ring === 0 ? [8, 10] : [2, 14]);
      ctx.beginPath();
      ctx.arc(0, 0, radius, 0, Math.PI * 2);
      ctx.stroke();

      // Degree ticks
      ctx.setLineDash([]);
      for (let a = 0; a < 24; a++) {
        const ang = (a / 24) * Math.PI * 2;
        const r1 = radius - 5;
        const r2 = radius + (a % 6 === 0 ? 9 : 4);
        ctx.beginPath();
        ctx.moveTo(Math.cos(ang) * r1, Math.sin(ang) * r1);
        ctx.lineTo(Math.cos(ang) * r2, Math.sin(ang) * r2);
        ctx.stroke();
      }
      ctx.restore();
    }
    ctx.restore();

    // Parallax starfield + pointer constellation filaments
    const px = smoothX * width;
    const py = smoothY * height;
    for (const s of stars) {
      const sx = ((s.x * width + (smoothX - 0.5) * -36 * s.depth) + width) % width;
      const sy = ((s.y * height + (smoothY - 0.5) * -28 * s.depth) + height) % height;
      const twinkle = 0.4 + 0.5 * Math.sin(t * 1.6 + s.phase);
      ctx.fillStyle = `rgba(${accent}, ${(dark ? 0.72 : 0.42) * twinkle})`;
      ctx.beginPath();
      ctx.arc(sx, sy, s.r, 0, Math.PI * 2);
      ctx.fill();

      const dist = Math.hypot(sx - px, sy - py);
      if (dist < 155) {
        ctx.strokeStyle = `rgba(${accent}, ${(1 - dist / 155) * (dark ? 0.28 : 0.18)})`;
        ctx.lineWidth = 0.9;
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(px, py);
        ctx.stroke();
      }
    }
  };

  const drawPunkZine = (t, dark) => {
    // Risograph halftone grid dots
    const dotCol = dark ? 'rgba(200, 255, 0, 0.1)' : 'rgba(17, 17, 17, 0.08)';
    ctx.fillStyle = dotCol;
    const step = 34;
    for (let x = 16; x < width; x += step) {
      for (let y = 16; y < height; y += step) {
        ctx.fillRect(x, y, 2, 2);
      }
    }

    const strokeA = dark ? '#c8ff00' : '#111111';
    const strokeB = dark ? '#ff2a85' : '#ff1f7a';
    const fillShadow = dark ? 'rgba(255, 42, 133, 0.32)' : 'rgba(217, 255, 0, 0.55)';

    for (let i = 0; i < zineShapes.length; i++) {
      const sh = zineShapes[i];
      const sx = ((sh.x + t * sh.vx) % 1 + 1) % 1 * width;
      const sy = ((sh.y + t * sh.vy) % 1 + 1) % 1 * height;
      const rot = sh.rot + t * sh.vRot;
      const sz = sh.size;

      ctx.save();
      ctx.translate(sx, sy);
      ctx.rotate(rot);
      ctx.lineWidth = 2;

      for (let pass = 0; pass < 2; pass++) {
        ctx.save();
        if (pass === 0) {
          ctx.translate(4, 4);
          ctx.strokeStyle = fillShadow;
        } else {
          ctx.strokeStyle = i % 2 === 0 ? strokeA : strokeB;
        }
        ctx.globalAlpha = dark ? 0.34 : 0.26;
        ctx.beginPath();
        if (sh.kind === 0) {
          ctx.moveTo(-sz * 0.5, 0); ctx.lineTo(sz * 0.5, 0);
          ctx.moveTo(0, -sz * 0.5); ctx.lineTo(0, sz * 0.5);
        } else if (sh.kind === 1) {
          ctx.arc(0, 0, sz * 0.45, 0, Math.PI * 2);
        } else if (sh.kind === 2) {
          ctx.moveTo(0, -sz * 0.5);
          ctx.lineTo(sz * 0.48, sz * 0.42);
          ctx.lineTo(-sz * 0.48, sz * 0.42);
          ctx.closePath();
        } else {
          ctx.moveTo(-sz * 0.5, -sz * 0.2);
          ctx.lineTo(-sz * 0.15, sz * 0.2);
          ctx.lineTo(sz * 0.15, -sz * 0.2);
          ctx.lineTo(sz * 0.5, sz * 0.2);
        }
        ctx.stroke();
        ctx.restore();
      }
      ctx.restore();
    }
  };

  const drawOp1Workbench = (dark) => {
    // Precision CNC pegboard pinholes + studio lamp highlight
    const gap = 28;
    ctx.fillStyle = dark ? 'rgba(255, 255, 255, 0.06)' : 'rgba(23, 24, 26, 0.08)';
    for (let x = 14; x < width; x += gap) {
      for (let y = 14; y < height; y += gap) {
        ctx.beginPath();
        ctx.arc(x, y, 1.3, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    const gx = smoothX * width;
    const gy = smoothY * height;
    const grad = ctx.createRadialGradient(gx, gy, 10, gx, gy, 340);
    grad.addColorStop(0, dark ? 'rgba(255, 94, 14, 0.11)' : 'rgba(255, 255, 255, 0.36)');
    grad.addColorStop(1, 'transparent');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);
  };

  const drawBiolume = (t, dark) => {
    const c1 = dark ? '0, 245, 212' : '20, 143, 104';
    const c2 = dark ? '241, 91, 181' : '14, 165, 233';

    // 3 flowing organic aurora silk ribbons
    for (let r = 0; r < 3; r++) {
      ctx.beginPath();
      const baseY = height * (0.28 + r * 0.24);
      const amp = 34 + r * 14;
      const freq = 0.0042 + r * 0.0014;
      ctx.moveTo(0, baseY);
      for (let x = 0; x <= width; x += 24) {
        const y = baseY + Math.sin(x * freq + t * (0.55 + r * 0.15) + r * 1.4) * amp + (smoothY - 0.5) * 35;
        ctx.lineTo(x, y);
      }
      ctx.strokeStyle = `rgba(${r % 2 === 0 ? c1 : c2}, ${dark ? 0.18 : 0.14})`;
      ctx.lineWidth = 26 - r * 5;
      ctx.lineCap = 'round';
      ctx.stroke();
    }

    // Floating bioluminescent firefly spores
    for (const sp of spores) {
      const sy = (((sp.y - t * sp.speed) % 1) + 1) % 1 * height;
      const sx = ((sp.x * width + Math.sin(t * 0.9 + sp.phase) * 26) + width) % width;
      const pulse = 0.45 + 0.55 * Math.sin(t * 2.1 + sp.phase);
      const col = sp.phase % 2 > 1 ? c2 : c1;
      const g = ctx.createRadialGradient(sx, sy, 0, sx, sy, sp.r * 5);
      g.addColorStop(0, `rgba(${col}, ${(dark ? 0.85 : 0.6) * pulse})`);
      g.addColorStop(1, 'transparent');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(sx, sy, sp.r * 5, 0, Math.PI * 2);
      ctx.fill();
    }
  };

  const renderFrame = (ts) => {
    const t = ts * 0.001;
    stepWorldPointerSmoothing();
    smoothX = worldPointerState.smoothX;
    smoothY = worldPointerState.smoothY;

    ctx.clearRect(0, 0, width, height);
    const styleKey = state.settings.uiStyle;
    const dark = isDarkActive();

    let shouldContinue = false;
    if (styleKey === 'a') {
      drawAstral(t, dark);
      shouldContinue = true;
    } else if (styleKey === 'b') {
      drawPunkZine(t, dark);
      shouldContinue = true;
    } else if (styleKey === 'c') {
      drawOp1Workbench(dark);
      shouldContinue = true;
    } else if (styleKey === 'd') {
      drawBiolume(t, dark);
      shouldContinue = true;
    } else if (styleKey !== 'organic') {
      const plugin = window.WORLD_PLUGINS?.[styleKey];
      if (plugin && typeof plugin.drawCanvas === 'function') {
        try {
          plugin.drawCanvas(ctx, { width, height, t, dark, smoothX, smoothY });
        } catch (err) {
          console.error('[world-plugin] drawCanvas failed:', err);
        }
        shouldContinue = true;
      }
    }

    const reduced = reducedMotionQuery && reducedMotionQuery.matches;
    if (!reduced && !document.hidden && shouldContinue) {
      rafId = requestAnimationFrame(renderFrame);
    } else {
      rafId = null;
    }
  };

  requestWorldCanvasRedraw = () => {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    rafId = requestAnimationFrame(renderFrame);
  };

  resize();
  window.addEventListener('resize', () => {
    resize();
    requestWorldCanvasRedraw();
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) requestWorldCanvasRedraw();
  });

  requestWorldCanvasRedraw();
}

if (typeof window !== 'undefined') {
  Object.defineProperty(window, '__PLANNER_DEBUG__', {
    value: Object.freeze({
      getActiveStyle: () => state.settings.uiStyle,
      getActivePluginKey: () => activePluginKey,
      getDragSpringProfile: () => getDragSpringProfile(),
      getUiStyles: () => UI_STYLES.map((s) => ({ ...s })),
      getEventCount: () => state.events.length,
      getWeekOccurrenceCount: () => getWeekOccurrences(false).length,
      getCalendarWeekStart: () => toIsoDate(state.weekStart),
      undo: performUndo,
      redo: performRedo,
      importIcsText: importIcsFromText,
      getTasks: () => [...state.tasks],
      checkReminders: checkUpcomingReminders,
      getView: () => state.view,
      getPointer: () => getWorldContext().getPointer()
    }),
    enumerable: false,
    configurable: true
  });
}

/* ==========================================================================
   Accounts, Login Gate & Cloudflare D1 Cloud Sync
   ========================================================================== */

const AUTH_ERROR_MESSAGES = {
  db_unconfigured: 'Cloud database is not connected yet. Continue as guest to use Planner locally.',
  google_unconfigured: 'Google Sign-In is not configured yet. Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in Cloudflare.',
  google_cancelled: 'Google Sign-In was cancelled.',
  google_failed: 'Google Sign-In failed. Please try again.',
  invalid_state: 'Sign-in session expired or mismatched. Please try again.',
  google_token_failed: 'Could not complete Google token exchange. Check your redirect URI and credentials.',
  google_profile_failed: 'Could not fetch your Google profile. Please try again.',
  google_email_unverified: 'Your Google account must have a verified email address to sign in.'
};

function safeStorageGet(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeStorageSet(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // ignore storage quota / privacy errors
  }
}

function safeStorageRemove(key) {
  try {
    localStorage.removeItem(key);
  } catch {
    // ignore
  }
}

function setAuthBanner(message = '', tone = 'info') {
  const el = document.getElementById('authBanner');
  if (!el) return;
  if (!message) {
    el.textContent = '';
    el.className = 'auth-banner hidden';
    return;
  }
  el.textContent = message;
  el.className = `auth-banner${tone === 'error' ? ' is-error' : tone === 'success' ? ' is-success' : ''}`;
}

function setAuthMode(mode) {
  const next = mode === 'register' ? 'register' : 'login';
  state.auth.mode = next;
  document.querySelectorAll('#authModeSeg .seg-btn').forEach((btn) => {
    const active = btn.dataset.authMode === next;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', active ? 'true' : 'false');
  });
  const titleEl = document.getElementById('authCardTitle');
  const subEl = document.getElementById('authCardSub');
  const nameGroup = document.getElementById('authNameGroup');
  const pwInput = document.getElementById('authPassword');
  const submitBtn = document.getElementById('authSubmitBtn');

  if (next === 'register') {
    if (titleEl) titleEl.textContent = 'Create your account';
    if (subEl) subEl.textContent = 'Sync your schedule, tasks, and preferences everywhere.';
    if (nameGroup) nameGroup.classList.remove('hidden');
    if (pwInput) pwInput.setAttribute('autocomplete', 'new-password');
    if (submitBtn && !state.auth.busy) submitBtn.textContent = 'Create account';
  } else {
    if (titleEl) titleEl.textContent = 'Welcome back';
    if (subEl) subEl.textContent = 'Sign in to load your synced schedule.';
    if (nameGroup) nameGroup.classList.add('hidden');
    if (pwInput) pwInput.setAttribute('autocomplete', 'current-password');
    if (submitBtn && !state.auth.busy) submitBtn.textContent = 'Sign in';
  }
  syncAuthFormAvailability();
}

function syncAuthFormAvailability() {
  const { dbConfigured, googleConfigured, busy } = state.auth;
  const submitBtn = document.getElementById('authSubmitBtn');
  const googleBtn = document.getElementById('authGoogleBtn');
  const googleLabel = document.getElementById('authGoogleLabel');
  const emailInput = document.getElementById('authEmail');
  const pwInput = document.getElementById('authPassword');
  const nameInput = document.getElementById('authName');

  if (submitBtn) {
    submitBtn.disabled = busy || !dbConfigured;
    submitBtn.textContent = busy
      ? (state.auth.mode === 'register' ? 'Creating account...' : 'Signing in...')
      : (state.auth.mode === 'register' ? 'Create account' : 'Sign in');
  }
  if (emailInput) emailInput.disabled = busy || !dbConfigured;
  if (pwInput) pwInput.disabled = busy || !dbConfigured;
  if (nameInput) nameInput.disabled = busy || !dbConfigured;

  if (googleBtn) {
    googleBtn.disabled = busy || !dbConfigured || !googleConfigured;
    googleBtn.title = !dbConfigured
      ? 'Cloud database not connected yet'
      : (!googleConfigured ? 'Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to enable Google Sign-In' : 'Continue with Google');
  }
  if (googleLabel) {
    googleLabel.textContent = (!googleConfigured && state.auth.checked)
      ? 'Google Sign-In (not configured)'
      : 'Continue with Google';
  }
}

let emailServiceConfigured = false;
let pendingResetToken = null;

function setAuthPanel(panel = 'auth') {
  const authForm = document.getElementById('authForm');
  const forgotForm = document.getElementById('authForgotForm');
  const resetForm = document.getElementById('authResetForm');
  const modeSeg = document.getElementById('authModeSeg');
  const googleBtn = document.getElementById('authGoogleBtn');
  const divider = document.querySelector('.auth-divider');
  const titleEl = document.getElementById('authCardTitle');
  const subEl = document.getElementById('authCardSub');

  authForm?.classList.toggle('hidden', panel !== 'auth');
  forgotForm?.classList.toggle('hidden', panel !== 'forgot');
  resetForm?.classList.toggle('hidden', panel !== 'reset');
  modeSeg?.classList.toggle('hidden', panel !== 'auth');
  googleBtn?.classList.toggle('hidden', panel !== 'auth');
  divider?.classList.toggle('hidden', panel !== 'auth');

  if (panel === 'forgot') {
    if (titleEl) titleEl.textContent = 'Reset your password';
    if (subEl) subEl.textContent = 'Enter your email and we will send a reset link.';
  } else if (panel === 'reset') {
    if (titleEl) titleEl.textContent = 'Choose a new password';
    if (subEl) subEl.textContent = 'This will sign out any other active sessions.';
  } else {
    setAuthMode(state.auth.mode || 'login');
  }
}

async function loadAuthConfig() {
  try {
    const resp = await fetch('/api/auth/config', { credentials: 'same-origin', cache: 'no-store' });
    if (!resp.ok) return;
    const data = await resp.json();
    emailServiceConfigured = Boolean(data?.emailConfigured);
    renderAccountUi();
  } catch {
    // ignore offline errors
  }
}

function showAuthGate({ mode = null, canDismiss = false, message = '', tone = 'info' } = {}) {
  state.auth.canDismissGate = Boolean(canDismiss);
  setAuthPanel('auth');
  if (mode) setAuthMode(mode);
  const gate = document.getElementById('authGate');
  const backBtn = document.getElementById('authBackBtn');
  if (backBtn) backBtn.classList.toggle('hidden', !state.auth.canDismissGate);
  if (message) setAuthBanner(message, tone);
  if (gate) gate.classList.remove('hidden');
  document.body.classList.add('auth-gate-open');
  syncAuthFormAvailability();
}

function hideAuthGate() {
  const gate = document.getElementById('authGate');
  if (gate) gate.classList.add('hidden');
  document.body.classList.remove('auth-gate-open');
  setAuthBanner('');
}

function formatSyncTimeLabel(iso) {
  if (!iso) return 'Synced';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return 'Synced';
  const diffSec = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (diffSec < 45) return 'Synced just now';
  if (diffSec < 3600) return `Synced ${Math.floor(diffSec / 60)}m ago`;
  return `Synced ${new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
}

function updateGuestSyncBanner() {
  const banner = document.getElementById('guestSyncBanner');
  if (!banner) return;
  const dismissed = safeStorageGet(STORAGE_GUEST_BANNER_DISMISSED) === '1';
  const edits = Number(safeStorageGet(STORAGE_GUEST_EDITS) || 0) || 0;
  const show = !state.auth.user
    && state.auth.checked
    && state.auth.dbConfigured
    && !dismissed
    && (edits >= 2 || hasCustomLocalGuestData(null));
  banner.classList.toggle('hidden', !show);
}

function renderAccountUi() {
  const user = state.auth.user;
  const openBtn = document.getElementById('authOpenBtn');
  const syncPill = document.getElementById('syncStatusPill');
  const guestView = document.getElementById('accountGuestView');
  const signedInView = document.getElementById('accountSignedInView');

  if (!user) {
    if (openBtn) openBtn.classList.remove('hidden');
    if (syncPill) syncPill.classList.add('hidden');
    if (guestView) guestView.classList.remove('hidden');
    if (signedInView) signedInView.classList.add('hidden');
    updateGuestSyncBanner();
    renderHeaderMeta();
    return;
  }

  updateGuestSyncBanner();

  if (openBtn) openBtn.classList.add('hidden');
  if (guestView) guestView.classList.add('hidden');
  if (signedInView) signedInView.classList.remove('hidden');

  if (syncPill) {
    syncPill.classList.remove('hidden', 'is-synced', 'is-error');
    const st = state.auth.syncStatus;
    if (st === 'saving') {
      syncPill.textContent = 'Saving...';
      syncPill.title = 'Saving changes to your account';
    } else if (st === 'offline') {
      syncPill.textContent = 'Offline';
      syncPill.title = 'Saved locally; will sync when back online';
    } else if (st === 'conflict') {
      syncPill.textContent = 'Sync conflict';
      syncPill.classList.add('is-error');
      syncPill.title = 'Updated on another device';
    } else if (st === 'error') {
      syncPill.textContent = 'Sync error';
      syncPill.classList.add('is-error');
      syncPill.title = 'Could not reach account server; saved locally';
    } else {
      syncPill.textContent = 'Synced';
      syncPill.classList.add('is-synced');
      syncPill.title = formatSyncTimeLabel(state.auth.lastSyncedAt);
    }
  }

  const avatarEl = document.getElementById('accountAvatar');
  if (avatarEl) {
    if (user.avatarUrl && /^https:\/\//i.test(user.avatarUrl)) {
      avatarEl.innerHTML = `<img src="${escapeHtml(user.avatarUrl)}" alt="${escapeHtml(user.name)}" referrerpolicy="no-referrer" />`;
    } else {
      avatarEl.textContent = (user.initials || 'U').slice(0, 3).toUpperCase();
    }
  }
  const nameEl = document.getElementById('accountName');
  if (nameEl) nameEl.textContent = user.name || 'User';
  const emailEl = document.getElementById('accountEmail');
  if (emailEl) emailEl.textContent = user.email || '';
  const provEl = document.getElementById('accountProviders');
  if (provEl) {
    const labels = (user.providers || []).map((p) => (p === 'google' ? 'Google' : p === 'password' ? 'Email' : p));
    provEl.textContent = labels.length ? labels.join(' + ') : 'Account';
  }
  const verifyBadge = document.getElementById('accountVerifyBadge');
  const resendBtn = document.getElementById('accountResendVerifyBtn');
  if (verifyBadge) {
    verifyBadge.classList.remove('hidden');
    verifyBadge.textContent = user.emailVerified ? 'Verified' : 'Unverified';
  }
  if (resendBtn) {
    resendBtn.classList.toggle('hidden', Boolean(user.emailVerified || !emailServiceConfigured));
  }
  const syncMetaEl = document.getElementById('accountSyncMeta');
  if (syncMetaEl) {
    const st = state.auth.syncStatus;
    syncMetaEl.textContent = st === 'saving'
      ? 'Saving...'
      : st === 'offline'
        ? 'Offline (local cache)'
        : st === 'error'
          ? 'Retry with Sync now'
          : st === 'conflict'
            ? 'Conflict — review in modal'
            : formatSyncTimeLabel(state.auth.lastSyncedAt);
  }

  const curPwGroup = document.getElementById('accCurrentPwGroup');
  const newPwLabel = document.getElementById('accNewPwLabel');
  const savePwBtn = document.getElementById('accPwSaveBtn');
  if (curPwGroup) curPwGroup.classList.toggle('hidden', !user.hasPassword);
  if (newPwLabel) newPwLabel.textContent = user.hasPassword ? 'New password' : 'Set a password (optional)';
  if (savePwBtn) savePwBtn.textContent = user.hasPassword ? 'Update password' : 'Set password';

  renderHeaderMeta();
}

function hasCustomLocalGuestData(targetUserId) {
  const previousOwner = safeStorageGet(STORAGE_SYNC_USER);
  if (previousOwner && previousOwner === targetUserId) return false;
  const rawEvents = safeStorageGet(STORAGE_EVENTS);
  const rawTasks = safeStorageGet(STORAGE_TASKS);
  const rawSettings = safeStorageGet(STORAGE_SETTINGS);
  if (rawEvents !== null) return true;
  if (rawSettings !== null) return true;
  if (rawTasks) {
    try {
      const parsed = JSON.parse(rawTasks);
      if (Array.isArray(parsed) && parsed.length > 0) return true;
    } catch {
      // ignore
    }
  }
  return false;
}

function normalizeSyncedSettings(raw, user = null) {
  const merged = { ...DEFAULT_SETTINGS, ...(raw && typeof raw === 'object' ? raw : {}) };
  if (!VALID_UI_STYLES.has(merged.uiStyle)) merged.uiStyle = DEFAULT_SETTINGS.uiStyle;
  if (typeof merged.aiModel !== 'string' || !merged.aiModel.trim()) merged.aiModel = DEFAULT_SETTINGS.aiModel;
  if (user && (!raw || !raw.name)) merged.name = user.name || merged.name;
  if (user && (!raw || !raw.initials)) merged.initials = user.initials || merged.initials;
  return merged;
}

function formatFreeTimesText() {
  const weekOccs = getWeekOccurrences(false);
  const startB = Number(state.settings.startHour) || 8;
  const endB = Number(state.settings.endHour) || 20;
  const order = getDisplayDayOrder();
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'local time';
  const lines = [];

  for (const dayIdx of order) {
    const busy = weekOccs
      .filter((e) => e.day === dayIdx)
      .map((e) => [Math.max(startB, e.start), Math.min(endB, e.start + e.duration)])
      .filter(([s, e]) => e > s)
      .sort((a, b) => a[0] - b[0]);

    const merged = [];
    for (const [s, e] of busy) {
      if (!merged.length || s > merged[merged.length - 1][1]) {
        merged.push([s, e]);
      } else {
        merged[merged.length - 1][1] = Math.max(merged[merged.length - 1][1], e);
      }
    }

    const gaps = [];
    let cursor = startB;
    for (const [s, e] of merged) {
      if (s - cursor >= 0.5) gaps.push(`${fmtHourFloat(cursor, false)}–${fmtHourFloat(s, false)}`);
      cursor = Math.max(cursor, e);
    }
    if (endB - cursor >= 0.5) gaps.push(`${fmtHourFloat(cursor, false)}–${fmtHourFloat(endB, false)}`);

    if (gaps.length) {
      const dateObj = getDateForDayIndex(dayIdx);
      const dateShort = dateObj.toLocaleDateString([], { month: 'short', day: 'numeric' });
      lines.push(`- ${DAYS[dayIdx].full.slice(0, 3)} ${dateShort}: ${gaps.join(', ')}`);
    }
  }

  if (!lines.length) return '';
  return `Available times (${tz}):\n${lines.join('\n')}`;
}

async function copyFreeTimesToClipboard() {
  const text = formatFreeTimesText();
  if (!text) {
    showToast('No open 30m+ windows this week.');
    return;
  }
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    showToast('Copied open times for this week');
  } catch {
    showToast('Could not copy automatically — please check clipboard permission.');
  }
}

function normalizeSyncedTasks(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.map((t, i) => normalizeTaskRecord(t, i));
}

function applyCloudSnapshot(snapshot, user) {
  suppressCloudSync = true;
  try {
    const nextSettings = normalizeSyncedSettings(snapshot.settings, user);
    const refWeek = getStartOfWeek(state.weekStart || new Date(), nextSettings.weekStart);
    const nextEvents = Array.isArray(snapshot.events)
      ? snapshot.events.map((ev, i) => normalizeEventRecord(ev, i, refWeek, nextSettings.weekStart))
      : [];
    const nextTasks = normalizeSyncedTasks(snapshot.tasks);

    state.settings = nextSettings;
    state.events = nextEvents;
    state.tasks = nextTasks;
    state.undoStack = [];
    state.redoStack = [];

    saveSettings();
    saveEvents();
    saveTasks();

    if (user?.id) safeStorageSet(STORAGE_SYNC_USER, user.id);
    const ver = Number(snapshot.version) || 0;
    state.auth.syncVersion = ver;
    state.auth.lastSyncedAt = snapshot.updatedAt || new Date().toISOString();
    state.auth.syncStatus = 'synced';
    state.auth.dirty = false;
    safeStorageSet(STORAGE_SYNC_VERSION, String(ver));
    safeStorageRemove(STORAGE_SYNC_DIRTY);
    plannerStorage.clearOutbox().catch(() => {});
  } finally {
    suppressCloudSync = false;
  }

  syncUndoButtons();
  populateModelSelect(state.modelCatalog || getFallbackModelsCatalog());
  syncModelStatusUi();
  renderAll();
  renderChatMessages();
  renderAccountUi();
}

function mergeEventLists(localEvents, cloudEvents) {
  const byId = new Map();
  for (const ev of cloudEvents) {
    if (ev?.id) byId.set(ev.id, ev);
  }
  for (const ev of localEvents) {
    if (ev?.id && !byId.has(ev.id)) byId.set(ev.id, ev);
  }
  return [...byId.values()];
}

function mergeTaskLists(localTasks, cloudTasks) {
  const byId = new Map();
  for (const t of cloudTasks) {
    if (t?.id) byId.set(t.id, t);
  }
  for (const t of localTasks) {
    if (t?.id && !byId.has(t.id)) byId.set(t.id, t);
  }
  return [...byId.values()];
}

function openSyncMigrationModal({ mode = 'migrate', cloudData, localEvents, localTasks, onChoice }) {
  const backdrop = document.getElementById('syncMigrationBackdrop');
  if (!backdrop) return;
  const eyebrow = document.getElementById('syncMigEyebrow');
  const heading = document.getElementById('syncMigHeading');
  const body = document.getElementById('syncMigBody');
  const counts = document.getElementById('syncMigCounts');
  const useCloudBtn = document.getElementById('syncMigUseCloudBtn');
  const mergeBtn = document.getElementById('syncMigMergeBtn');
  const useLocalBtn = document.getElementById('syncMigUseLocalBtn');

  const cloudEventsCount = Array.isArray(cloudData?.events) ? cloudData.events.length : 0;
  const cloudTasksCount = Array.isArray(cloudData?.tasks) ? cloudData.tasks.length : 0;

  if (mode === 'new_account') {
    if (eyebrow) eyebrow.textContent = 'IMPORT LOCAL DATA';
    if (heading) heading.textContent = 'Import your local schedule?';
    if (body) body.textContent = 'Your new account is empty, and you have a saved schedule in this browser. Import it into your account or start with a fresh week.';
    if (useCloudBtn) useCloudBtn.textContent = 'Start fresh (empty cloud)';
    if (mergeBtn) mergeBtn.classList.add('hidden');
    if (useLocalBtn) {
      useLocalBtn.textContent = 'Import local schedule';
      useLocalBtn.className = 'primary-btn';
    }
    if (useCloudBtn) useCloudBtn.className = 'secondary-btn';
  } else if (mode === 'conflict') {
    if (eyebrow) eyebrow.textContent = 'SYNC CONFLICT';
    if (heading) heading.textContent = 'Updated on another device';
    if (body) body.textContent = 'Your account changed elsewhere before these edits finished saving. Choose how to reconcile both copies.';
    if (useCloudBtn) {
      useCloudBtn.textContent = 'Use cloud schedule';
      useCloudBtn.className = 'primary-btn';
    }
    if (mergeBtn) mergeBtn.classList.remove('hidden');
    if (useLocalBtn) {
      useLocalBtn.textContent = 'Replace cloud with local';
      useLocalBtn.className = 'secondary-btn';
    }
  } else {
    if (eyebrow) eyebrow.textContent = 'EXISTING LOCAL DATA';
    if (heading) heading.textContent = 'Choose which schedule to keep';
    if (body) body.textContent = 'Both your cloud account and this browser have saved schedules. Pick which copy to load or combine them.';
    if (useCloudBtn) {
      useCloudBtn.textContent = 'Use cloud schedule';
      useCloudBtn.className = 'primary-btn';
    }
    if (mergeBtn) mergeBtn.classList.remove('hidden');
    if (useLocalBtn) {
      useLocalBtn.textContent = 'Replace cloud with local';
      useLocalBtn.className = 'secondary-btn';
    }
  }

  if (counts) {
    counts.innerHTML = `
      <div class="sync-mig-stat">
        <span>This browser</span>
        <strong>${localEvents.length} events · ${localTasks.length} tasks</strong>
      </div>
      <div class="sync-mig-stat">
        <span>Cloud account</span>
        <strong>${cloudEventsCount} events · ${cloudTasksCount} tasks</strong>
      </div>
    `;
  }

  const choose = async (choice) => {
    backdrop.classList.add('hidden');
    await onChoice(choice);
  };

  if (useCloudBtn) useCloudBtn.onclick = () => choose('cloud');
  if (mergeBtn) mergeBtn.onclick = () => choose('merge');
  if (useLocalBtn) useLocalBtn.onclick = () => choose('local');
  backdrop.classList.remove('hidden');
}

function scheduleCloudSync() {
  if (!state.auth.user || !state.auth.dbConfigured) return;
  state.auth.dirty = true;
  safeStorageSet(STORAGE_SYNC_DIRTY, state.auth.user.id);
  plannerStorage.markOutboxDirty({
    userId: state.auth.user.id,
    baseVersion: state.auth.syncVersion
  }).catch(() => {});
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    state.auth.syncStatus = 'offline';
    renderAccountUi();
    return;
  }
  state.auth.syncStatus = 'saving';
  renderAccountUi();
  clearTimeout(state.auth.syncTimer);
  state.auth.syncTimer = setTimeout(() => {
    pushCloudSync({ force: false });
  }, 1200);
}

async function pushCloudSync({ force = false } = {}) {
  const user = state.auth.user;
  if (!user || !state.auth.dbConfigured) return false;
  if (state.auth.syncInFlight) {
    state.auth.dirty = true;
    return false;
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    state.auth.syncStatus = 'offline';
    renderAccountUi();
    return false;
  }

  clearTimeout(state.auth.syncTimer);
  state.auth.syncInFlight = true;
  state.auth.dirty = false;
  state.auth.syncStatus = 'saving';
  renderAccountUi();

  try {
    const resp = await fetch('/api/account/data', {
      method: 'PUT',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        events: state.events,
        tasks: state.tasks,
        settings: {
          ...state.settings,
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || state.settings.timezone || 'UTC'
        },
        baseVersion: force ? null : state.auth.syncVersion,
        force
      })
    });

    if (resp.status === 401) {
      state.auth.user = null;
      state.auth.syncStatus = 'idle';
      safeStorageRemove(STORAGE_SYNC_USER);
      renderAccountUi();
      showToast('Session expired — please sign in again.');
      return false;
    }

    const data = await resp.json().catch(() => ({}));
    if (resp.status === 409 && data?.data) {
      state.auth.syncStatus = 'conflict';
      renderAccountUi();
      openSyncMigrationModal({
        mode: 'conflict',
        cloudData: data.data,
        localEvents: state.events,
        localTasks: state.tasks,
        onChoice: async (choice) => {
          if (choice === 'cloud') {
            applyCloudSnapshot(data.data, user);
            showToast('Loaded cloud schedule.');
          } else if (choice === 'merge') {
            const merged = {
              events: mergeEventLists(state.events, data.data.events || []),
              tasks: mergeTaskLists(state.tasks, data.data.tasks || []),
              settings: state.settings,
              version: data.data.version
            };
            applyCloudSnapshot(merged, user);
            await pushCloudSync({ force: true });
            showToast('Merged local and cloud schedules.');
          } else {
            await pushCloudSync({ force: true });
            showToast('Saved local schedule to cloud.');
          }
        }
      });
      return false;
    }

    if (!resp.ok) {
      state.auth.syncStatus = 'error';
      state.auth.dirty = true;
      renderAccountUi();
      return false;
    }

    state.auth.syncVersion = Number(data.version) || state.auth.syncVersion + 1;
    state.auth.lastSyncedAt = data.updatedAt || new Date().toISOString();
    state.auth.syncStatus = 'synced';
    safeStorageSet(STORAGE_SYNC_USER, user.id);
    safeStorageSet(STORAGE_SYNC_VERSION, String(state.auth.syncVersion));
    safeStorageRemove(STORAGE_SYNC_DIRTY);
    plannerStorage.clearOutbox().catch(() => {});
    renderAccountUi();
    return true;
  } catch {
    state.auth.syncStatus = (typeof navigator !== 'undefined' && navigator.onLine === false) ? 'offline' : 'error';
    state.auth.dirty = true;
    renderAccountUi();
    return false;
  } finally {
    state.auth.syncInFlight = false;
    if (state.auth.dirty && state.auth.user && state.auth.syncStatus !== 'conflict' && state.auth.syncStatus !== 'offline') {
      scheduleCloudSync();
    }
  }
}

function scheduleProfileSync() {
  if (!state.auth.user || !state.auth.dbConfigured) return;
  clearTimeout(state.auth.profileTimer);
  state.auth.profileTimer = setTimeout(async () => {
    if (!state.auth.user) return;
    try {
      const resp = await fetch('/api/account/profile', {
        method: 'PATCH',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: state.settings.name,
          initials: state.settings.initials
        })
      });
      if (resp.ok) {
        const data = await resp.json().catch(() => null);
        if (data?.user) {
          state.auth.user = data.user;
          renderAccountUi();
        }
      }
    } catch {
      // ignore offline profile sync errors
    }
  }, 900);
}

async function hydrateDurableLocalStore() {
  try {
    const { events, tasks, settings, outbox } = await plannerStorage.readAll();
    const dirtyMirror = safeStorageGet(STORAGE_SYNC_DIRTY);
    if (outbox?.pending || dirtyMirror) {
      suppressCloudSync = true;
      try {
        if (settings && typeof settings === 'object') {
          state.settings = normalizeSyncedSettings(settings);
        }
        if (Array.isArray(events)) {
          const refWeek = getStartOfWeek(state.weekStart || new Date(), state.settings.weekStart);
          state.events = events.map((ev, i) => normalizeEventRecord(ev, i, refWeek, state.settings.weekStart));
        }
        if (Array.isArray(tasks)) {
          state.tasks = normalizeSyncedTasks(tasks);
        }
      } finally {
        suppressCloudSync = false;
      }
      state.auth.dirty = true;
      state.auth.syncStatus = (typeof navigator !== 'undefined' && navigator.onLine === false) ? 'offline' : 'saving';
      renderAll();
    }
  } catch {
    // ignore IndexedDB errors
  }
}

async function hydrateAccountAfterAuth(user, { isFreshSignIn = false, isNewUser = false } = {}) {
  state.auth.user = user;
  safeStorageRemove(STORAGE_GUEST);
  hideAuthGate();
  renderAccountUi();

  const outbox = await plannerStorage.getOutbox().catch(() => ({ pending: false, userId: null }));
  const dirtyUserId = safeStorageGet(STORAGE_SYNC_DIRTY) || outbox.userId;
  if ((outbox.pending || Boolean(dirtyUserId)) && dirtyUserId === user.id) {
    state.auth.dirty = true;
    await pushCloudSync({ force: false });
    return;
  }

  const localHasCustom = isFreshSignIn && hasCustomLocalGuestData(user.id);
  const localEventsSnapshot = cloneEventsList(state.events);
  const localTasksSnapshot = state.tasks.map((t) => ({ ...t }));

  let cloudData = null;
  try {
    const resp = await fetch('/api/account/data', {
      method: 'GET',
      credentials: 'same-origin',
      cache: 'no-store'
    });
    if (resp.status === 401) {
      state.auth.user = null;
      renderAccountUi();
      showAuthGate({ mode: 'login', canDismiss: true });
      return;
    }
    if (resp.ok) {
      cloudData = await resp.json();
    }
  } catch {
    state.auth.syncStatus = 'offline';
    renderAccountUi();
    return;
  }

  if (!cloudData) {
    state.auth.syncStatus = 'error';
    renderAccountUi();
    return;
  }

  if (cloudData.hasData) {
    if (localHasCustom) {
      openSyncMigrationModal({
        mode: 'migrate',
        cloudData,
        localEvents: localEventsSnapshot,
        localTasks: localTasksSnapshot,
        onChoice: async (choice) => {
          if (choice === 'cloud') {
            applyCloudSnapshot(cloudData, user);
            showToast('Loaded your cloud schedule.');
          } else if (choice === 'merge') {
            const merged = {
              events: mergeEventLists(localEventsSnapshot, cloudData.events || []),
              tasks: mergeTaskLists(localTasksSnapshot, cloudData.tasks || []),
              settings: cloudData.settings || state.settings,
              version: cloudData.version
            };
            applyCloudSnapshot(merged, user);
            await pushCloudSync({ force: true });
            showToast('Merged local and cloud schedules.');
          } else {
            state.auth.syncVersion = cloudData.version;
            safeStorageSet(STORAGE_SYNC_USER, user.id);
            await pushCloudSync({ force: true });
            showToast('Replaced cloud schedule with local copy.');
          }
        }
      });
    } else {
      applyCloudSnapshot(cloudData, user);
    }
    return;
  }

  // Brand-new / empty cloud account (version === 0)
  if (localHasCustom && (localEventsSnapshot.length > 0 || localTasksSnapshot.length > 0)) {
    openSyncMigrationModal({
      mode: 'new_account',
      cloudData: { events: [], tasks: [], settings: {}, version: 0 },
      localEvents: localEventsSnapshot,
      localTasks: localTasksSnapshot,
      onChoice: async (choice) => {
        if (choice === 'local') {
          suppressCloudSync = true;
          try {
            state.settings = normalizeSyncedSettings({
              ...state.settings,
              name: user.name || state.settings.name,
              initials: user.initials || state.settings.initials
            }, user);
            saveSettings();
          } finally {
            suppressCloudSync = false;
          }
          state.auth.syncVersion = 0;
          safeStorageSet(STORAGE_SYNC_USER, user.id);
          await pushCloudSync({ force: true });
          renderAll();
          showToast('Imported your local schedule.');
        } else {
          applyCloudSnapshot({
            events: createSampleEvents(state.weekStart, DEFAULT_SETTINGS.weekStart),
            tasks: [],
            settings: { name: user.name, initials: user.initials },
            version: 0
          }, user);
          await pushCloudSync({ force: true });
          showToast('Started fresh with your new account.');
        }
      }
    });
    return;
  }

  // Brand-new empty browser -> seed initial profile & push version 1
  if (isNewUser || isFreshSignIn) {
    applyCloudSnapshot({
      events: state.events,
      tasks: state.tasks,
      settings: { ...state.settings, name: user.name, initials: user.initials },
      version: 0
    }, user);
    await pushCloudSync({ force: true });
  } else {
    state.auth.syncVersion = 0;
    state.auth.syncStatus = 'synced';
    safeStorageSet(STORAGE_SYNC_USER, user.id);
    renderAccountUi();
  }
}

function resetLocalWorkspaceForSignOut() {
  suppressCloudSync = true;
  try {
    safeStorageRemove(STORAGE_EVENTS);
    safeStorageRemove(STORAGE_TASKS);
    safeStorageRemove(STORAGE_SETTINGS);
    safeStorageRemove(STORAGE_SYNC_USER);
    safeStorageRemove(STORAGE_SYNC_VERSION);
    safeStorageRemove(STORAGE_SYNC_DIRTY);
    safeStorageRemove(STORAGE_GUEST);
    plannerStorage.clearOutbox().catch(() => {});
    plannerStorage.deleteKey('events').catch(() => {});
    plannerStorage.deleteKey('tasks').catch(() => {});
    plannerStorage.deleteKey('settings').catch(() => {});
    state.settings = { ...DEFAULT_SETTINGS };
    state.events = createSampleEvents(getStartOfWeek(new Date(), DEFAULT_SETTINGS.weekStart), DEFAULT_SETTINGS.weekStart);
    state.tasks = [];
    state.undoStack = [];
    state.redoStack = [];
    state.aiDraft = null;
    state.aiBatchDrafts = [];
    state.pendingClarification = null;
    state.chatMessages = [createWelcomeMessage()];
  } finally {
    suppressCloudSync = false;
  }
  syncUndoButtons();
  renderChatMessages();
  renderAll();
}

function openDeleteAccountModal() {
  const user = state.auth.user;
  if (!user) return;
  const backdrop = document.getElementById('deleteAccountBackdrop');
  const pwGroup = document.getElementById('delAccPasswordGroup');
  const confirmGroup = document.getElementById('delAccConfirmGroup');
  const pwInput = document.getElementById('delAccPassword');
  const confirmInput = document.getElementById('delAccConfirm');
  const errEl = document.getElementById('delAccError');
  if (pwInput) pwInput.value = '';
  if (confirmInput) confirmInput.value = '';
  if (errEl) {
    errEl.textContent = '';
    errEl.classList.add('hidden');
  }
  if (pwGroup) pwGroup.classList.toggle('hidden', !user.hasPassword);
  if (confirmGroup) confirmGroup.classList.toggle('hidden', user.hasPassword);
  if (backdrop) backdrop.classList.remove('hidden');
}

function closeDeleteAccountModal() {
  const backdrop = document.getElementById('deleteAccountBackdrop');
  if (backdrop) backdrop.classList.add('hidden');
}

function bindAuthEvents() {
  document.querySelectorAll('#authModeSeg .seg-btn').forEach((btn) => {
    btn.onclick = () => {
      setAuthBanner('');
      setAuthMode(btn.dataset.authMode);
    };
  });

  document.getElementById('authTogglePwBtn')?.addEventListener('click', () => {
    const pw = document.getElementById('authPassword');
    const btn = document.getElementById('authTogglePwBtn');
    if (!pw || !btn) return;
    const isHidden = pw.type === 'password';
    pw.type = isHidden ? 'text' : 'password';
    btn.textContent = isHidden ? 'Hide' : 'Show';
    btn.setAttribute('aria-label', isHidden ? 'Hide password' : 'Show password');
  });

  document.getElementById('authThemeBtn')?.addEventListener('click', () => {
    document.getElementById('themeBtn')?.click();
  });

  document.getElementById('authBackBtn')?.addEventListener('click', () => {
    hideAuthGate();
  });

  document.getElementById('authGuestBtn')?.addEventListener('click', () => {
    safeStorageSet(STORAGE_GUEST, '1');
    hideAuthGate();
    renderAccountUi();
    showToast('Continuing as guest — data stays in this browser.');
  });

  document.getElementById('authOpenBtn')?.addEventListener('click', () => {
    setAuthBanner('');
    showAuthGate({ mode: 'login', canDismiss: true });
  });

  document.getElementById('guestBannerSignInBtn')?.addEventListener('click', () => {
    setAuthBanner('');
    showAuthGate({ mode: 'login', canDismiss: true });
  });

  document.getElementById('guestBannerDismissBtn')?.addEventListener('click', () => {
    safeStorageSet(STORAGE_GUEST_BANNER_DISMISSED, '1');
    updateGuestSyncBanner();
  });

  document.getElementById('webcalGenerateBtn')?.addEventListener('click', generateWebCalFeed);
  document.getElementById('webcalRevokeBtn')?.addEventListener('click', revokeWebCalFeed);
  document.getElementById('pushToggleBtn')?.addEventListener('click', togglePushSubscription);
  document.getElementById('pushTestBtn')?.addEventListener('click', sendTestPushNotification);

  document.getElementById('authForgotBtn')?.addEventListener('click', () => {
    setAuthBanner('');
    const emailEl = document.getElementById('authEmail');
    const forgotEmail = document.getElementById('authForgotEmail');
    if (forgotEmail && emailEl?.value) forgotEmail.value = emailEl.value;
    setAuthPanel('forgot');
  });
  document.getElementById('authForgotBackBtn')?.addEventListener('click', () => {
    setAuthBanner('');
    setAuthPanel('auth');
  });
  document.getElementById('authResetCancelBtn')?.addEventListener('click', () => {
    pendingResetToken = null;
    setAuthBanner('');
    setAuthPanel('auth');
  });
  document.getElementById('authForgotForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = document.getElementById('authForgotEmail')?.value?.trim() || '';
    const btn = document.getElementById('authForgotSubmitBtn');
    if (!email) { setAuthBanner('Please enter your email address.', 'error'); return; }
    if (btn) btn.disabled = true;
    try {
      const resp = await fetch('/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email })
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        setAuthBanner(data?.error || 'Could not request a password reset.', 'error');
        return;
      }
      setAuthBanner(
        data?.emailConfigured === false
          ? 'Email delivery is not configured on this server yet. Contact the administrator or sign in with Google.'
          : (data?.message || 'If an account matches that email, a password reset link has been sent.'),
        'info'
      );
    } catch {
      setAuthBanner('Network error. Please try again.', 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  });
  document.getElementById('authResetForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const newPassword = document.getElementById('authResetPassword')?.value || '';
    const btn = document.getElementById('authResetSubmitBtn');
    if (!pendingResetToken) { setAuthBanner('Reset link is missing or expired.', 'error'); return; }
    if (newPassword.length < 8) { setAuthBanner('Password must be at least 8 characters.', 'error'); return; }
    if (btn) btn.disabled = true;
    try {
      const resp = await fetch('/api/auth/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: pendingResetToken, newPassword })
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        setAuthBanner(data?.error || 'Reset link is invalid or expired.', 'error');
        return;
      }
      pendingResetToken = null;
      document.getElementById('authResetPassword').value = '';
      setAuthPanel('auth');
      setAuthMode('login');
      setAuthBanner('Password updated. Please sign in with your new password.', 'info');
    } catch {
      setAuthBanner('Network error. Please try again.', 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  });
  document.getElementById('accountResendVerifyBtn')?.addEventListener('click', async () => {
    try {
      const resp = await fetch('/api/account/resend-verification', {
        method: 'POST',
        credentials: 'same-origin'
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        showToast(data?.error || 'Could not send verification email.');
        return;
      }
      showToast(data?.alreadyVerified ? 'Email is already verified.' : 'Verification email sent.');
    } catch {
      showToast('Network error sending verification email.');
    }
  });
  document.getElementById('webcalCopyBtn')?.addEventListener('click', async () => {
    const urlInput = document.getElementById('webcalUrlInput');
    const urlVal = urlInput?.value?.trim() || '';
    if (!urlVal) return;
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(urlVal);
      else { urlInput.select(); document.execCommand('copy'); }
      showToast('Copied WebCal subscription URL');
    } catch {
      showToast('Copy failed — select and copy the URL manually.');
    }
  });

  document.getElementById('settingsSignInBtn')?.addEventListener('click', () => {
    closeSettings();
    setAuthBanner('');
    showAuthGate({ mode: 'login', canDismiss: true });
  });

  document.getElementById('authGoogleBtn')?.addEventListener('click', () => {
    if (!state.auth.dbConfigured || !state.auth.googleConfigured || state.auth.busy) return;
    state.auth.busy = true;
    syncAuthFormAvailability();
    window.location.assign('/api/auth/google');
  });

  document.getElementById('authForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (state.auth.busy || !state.auth.dbConfigured) return;

    const email = (document.getElementById('authEmail')?.value || '').trim();
    const password = document.getElementById('authPassword')?.value || '';
    const name = (document.getElementById('authName')?.value || '').trim();
    const isRegister = state.auth.mode === 'register';

    if (!email || !email.includes('@')) {
      setAuthBanner('Please enter a valid email address.', 'error');
      return;
    }
    if (password.length < 8) {
      setAuthBanner('Password must be at least 8 characters long.', 'error');
      return;
    }

    state.auth.busy = true;
    setAuthBanner('');
    syncAuthFormAvailability();

    try {
      const endpoint = isRegister ? '/api/auth/register' : '/api/auth/login';
      const payload = isRegister ? { email, password, name } : { email, password };
      const resp = await fetch(endpoint, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data?.user) {
        setAuthBanner(data?.error || 'Authentication failed. Please try again.', 'error');
        return;
      }

      const pwInput = document.getElementById('authPassword');
      if (pwInput) pwInput.value = '';
      await hydrateAccountAfterAuth(data.user, {
        isFreshSignIn: true,
        isNewUser: Boolean(data.isNewUser || isRegister)
      });
      showToast(isRegister ? `Welcome, ${data.user.name}.` : `Signed in as ${data.user.name}.`);
    } catch {
      setAuthBanner('Could not reach the server. Check your connection or continue as guest.', 'error');
    } finally {
      state.auth.busy = false;
      syncAuthFormAvailability();
    }
  });

  document.getElementById('accountSyncNowBtn')?.addEventListener('click', async () => {
    const ok = await pushCloudSync({ force: false });
    if (ok) showToast('Schedule synced to cloud.');
  });

  document.getElementById('accountSignOutBtn')?.addEventListener('click', async () => {
    clearTimeout(state.auth.syncTimer);
    clearTimeout(state.auth.profileTimer);
    if (state.auth.dirty && state.auth.user) {
      await pushCloudSync({ force: false }).catch(() => {});
    }
    await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' }).catch(() => {});
    state.auth.user = null;
    state.auth.syncStatus = 'idle';
    state.auth.syncVersion = 0;
    state.auth.lastSyncedAt = null;
    state.auth.dirty = false;
    closeSettings();
    resetLocalWorkspaceForSignOut();
    renderAccountUi();
    showAuthGate({ mode: 'login', canDismiss: false, message: 'You have been signed out.', tone: 'success' });
  });

  document.getElementById('accountPasswordForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const user = state.auth.user;
    if (!user) return;
    const curPw = document.getElementById('accCurrentPw')?.value || '';
    const newPw = document.getElementById('accNewPw')?.value || '';
    const msgEl = document.getElementById('accPwMsg');
    const setMsg = (txt, isErr = false) => {
      if (!msgEl) return;
      msgEl.textContent = txt;
      msgEl.className = `account-inline-msg${isErr ? ' is-error' : ''}`;
    };
    if (newPw.length < 8) {
      setMsg('New password must be at least 8 characters.', true);
      return;
    }
    try {
      const resp = await fetch('/api/account/profile', {
        method: 'PATCH',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(user.hasPassword ? { currentPassword: curPw, newPassword: newPw } : { newPassword: newPw })
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        setMsg(data?.error || 'Could not update password.', true);
        return;
      }
      if (data?.user) state.auth.user = data.user;
      const curEl = document.getElementById('accCurrentPw');
      const newEl = document.getElementById('accNewPw');
      if (curEl) curEl.value = '';
      if (newEl) newEl.value = '';
      setMsg(user.hasPassword ? 'Password updated.' : 'Password added to your account.');
      renderAccountUi();
    } catch {
      setMsg('Network error while updating password.', true);
    }
  });

  document.getElementById('accountDeleteOpenBtn')?.addEventListener('click', openDeleteAccountModal);
  document.getElementById('delAccClose')?.addEventListener('click', closeDeleteAccountModal);
  document.getElementById('delAccCancelBtn')?.addEventListener('click', closeDeleteAccountModal);
  document.getElementById('deleteAccountBackdrop')?.addEventListener('click', (e) => {
    if (e.target.id === 'deleteAccountBackdrop') closeDeleteAccountModal();
  });

  document.getElementById('deleteAccountForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const user = state.auth.user;
    if (!user) return;
    const errEl = document.getElementById('delAccError');
    const setErr = (txt) => {
      if (!errEl) return;
      errEl.textContent = txt;
      errEl.classList.toggle('hidden', !txt);
    };
    const payload = user.hasPassword
      ? { password: document.getElementById('delAccPassword')?.value || '' }
      : { confirm: (document.getElementById('delAccConfirm')?.value || '').trim() };

    if (user.hasPassword && !payload.password) {
      setErr('Please enter your password.');
      return;
    }
    if (!user.hasPassword && payload.confirm !== 'DELETE') {
      setErr('Type DELETE to confirm.');
      return;
    }

    setErr('');
    try {
      const resp = await fetch('/api/account', {
        method: 'DELETE',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        setErr(data?.error || 'Could not delete account.');
        return;
      }
      closeDeleteAccountModal();
      closeSettings();
      state.auth.user = null;
      state.auth.syncStatus = 'idle';
      state.auth.syncVersion = 0;
      state.auth.dirty = false;
      resetLocalWorkspaceForSignOut();
      renderAccountUi();
      showAuthGate({ mode: 'register', canDismiss: false, message: 'Your account has been permanently deleted.', tone: 'info' });
    } catch {
      setErr('Network error while deleting account.');
    }
  });

  window.addEventListener('online', () => {
    if (state.auth.user && state.auth.dirty) {
      pushCloudSync({ force: false });
    } else if (state.auth.user && state.auth.syncStatus === 'offline') {
      state.auth.syncStatus = 'synced';
      renderAccountUi();
    }
  });

  const flushPendingOutbox = () => {
    if (state.auth.user && state.auth.dirty && navigator.onLine !== false) {
      pushCloudSync({ force: false });
    }
  };
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      if (typeof navigator !== 'undefined' && typeof navigator.clearAppBadge === 'function') {
        navigator.clearAppBadge().catch(() => {});
      }
      flushPendingOutbox();
    }
  });
  window.addEventListener('pageshow', () => {
    flushPendingOutbox();
  });

  window.addEventListener('offline', () => {
    if (state.auth.user) {
      state.auth.syncStatus = 'offline';
      renderAccountUi();
    }
  });
}

async function initAuth() {
  state.auth.syncVersion = Number(safeStorageGet(STORAGE_SYNC_VERSION) || 0) || 0;
  setAuthMode('login');

  const params = new URLSearchParams(window.location.search);
  const authStatusParam = params.get('auth');
  const authErrorParam = params.get('auth_error');
  const isNewUserParam = params.get('new_user') === '1';
  if (authStatusParam || authErrorParam || isNewUserParam) {
    params.delete('auth');
    params.delete('auth_error');
    params.delete('new_user');
    const cleanQuery = params.toString();
    const cleanUrl = `${window.location.pathname}${cleanQuery ? `?${cleanQuery}` : ''}${window.location.hash}`;
    window.history.replaceState({}, '', cleanUrl);
  }

  const isGuestSaved = safeStorageGet(STORAGE_GUEST) === '1';

  try {
    const resp = await fetch('/api/auth/me', {
      method: 'GET',
      credentials: 'same-origin',
      cache: 'no-store'
    });
    const data = resp.ok ? await resp.json() : null;
    state.auth.checked = true;
    state.auth.dbConfigured = Boolean(data?.dbConfigured);
    state.auth.googleConfigured = Boolean(data?.googleConfigured);

    if (data?.authenticated && data?.user) {
      await hydrateAccountAfterAuth(data.user, {
        isFreshSignIn: authStatusParam === 'google_ok',
        isNewUser: isNewUserParam
      });
      if (authStatusParam === 'google_ok') {
        showToast(`Signed in with Google as ${data.user.name}.`);
      }
      return;
    }

    state.auth.user = null;
    renderAccountUi();
    syncAuthFormAvailability();

    if (authErrorParam) {
      showAuthGate({
        mode: 'login',
        canDismiss: true,
        message: AUTH_ERROR_MESSAGES[authErrorParam] || 'Authentication failed. Please try again.',
        tone: 'error'
      });
    } else if (!isGuestSaved) {
      safeStorageSet(STORAGE_GUEST, '1');
    }
  } catch {
    state.auth.checked = true;
    state.auth.dbConfigured = false;
    state.auth.googleConfigured = false;
    state.auth.user = null;
    renderAccountUi();
    syncAuthFormAvailability();
    if (!isGuestSaved) {
      safeStorageSet(STORAGE_GUEST, '1');
    }
  }
}

async function refreshWebCalStatus() {
  const guestHint = document.getElementById('webcalGuestHint');
  const controls = document.getElementById('webcalControls');
  const pill = document.getElementById('webcalStatusPill');
  const meta = document.getElementById('webcalMeta');
  const genBtn = document.getElementById('webcalGenerateBtn');
  const revokeBtn = document.getElementById('webcalRevokeBtn');
  if (!guestHint || !controls) return;

  if (!state.auth.user || !state.auth.dbConfigured) {
    guestHint.classList.remove('hidden');
    controls.classList.add('hidden');
    return;
  }

  guestHint.classList.add('hidden');
  controls.classList.remove('hidden');
  try {
    const resp = await fetch('/api/account/feed', { credentials: 'same-origin', cache: 'no-store' });
    if (!resp.ok) return;
    const data = await resp.json();
    const enabled = Boolean(data?.enabled);
    if (pill) pill.textContent = enabled ? 'Active' : 'Not enabled';
    if (genBtn) genBtn.textContent = enabled ? 'Rotate link' : 'Create link';
    if (revokeBtn) revokeBtn.classList.toggle('hidden', !enabled);
    if (meta) {
      meta.textContent = enabled && data.lastAccessedAt
        ? `Last polled ${new Date(data.lastAccessedAt).toLocaleDateString()}`
        : (enabled ? 'Ready to subscribe' : '');
    }
  } catch {
    // ignore offline errors
  }
}

async function generateWebCalFeed() {
  if (!state.auth.user) return;
  try {
    const resp = await fetch('/api/account/feed', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ label: `${state.settings.name || 'Smart Week'} Schedule`.slice(0, 40) })
    });
    if (!resp.ok) {
      showToast('Could not generate subscription link.');
      return;
    }
    const data = await resp.json();
    const urlWrap = document.getElementById('webcalUrlWrap');
    const urlInput = document.getElementById('webcalUrlInput');
    const openLink = document.getElementById('webcalOpenLink');
    if (urlInput) urlInput.value = data.feedUrl || '';
    if (openLink) openLink.href = data.webcalUrl || '#';
    if (urlWrap) urlWrap.classList.remove('hidden');
    refreshWebCalStatus();
    showToast('WebCal link created — copy it before closing Settings.');
  } catch {
    showToast('Network error generating subscription link.');
  }
}

async function revokeWebCalFeed() {
  if (!state.auth.user) return;
  try {
    const resp = await fetch('/api/account/feed', {
      method: 'DELETE',
      credentials: 'same-origin'
    });
    if (!resp.ok) {
      showToast('Could not revoke subscription link.');
      return;
    }
    document.getElementById('webcalUrlWrap')?.classList.add('hidden');
    const urlInput = document.getElementById('webcalUrlInput');
    if (urlInput) urlInput.value = '';
    refreshWebCalStatus();
    showToast('Subscription link revoked.');
  } catch {
    showToast('Network error revoking subscription link.');
  }
}

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

let cachedVapidPublicKey = null;
let isPushSubscribedLocal = false;

async function refreshPushStatus() {
  const guestHint = document.getElementById('pushGuestHint');
  const controls = document.getElementById('pushControls');
  const pill = document.getElementById('pushStatusPill');
  const meta = document.getElementById('pushMeta');
  const hint = document.getElementById('pushHint');
  const toggleBtn = document.getElementById('pushToggleBtn');
  const testBtn = document.getElementById('pushTestBtn');
  if (!guestHint || !controls) return;

  if (!state.auth.user || !state.auth.dbConfigured) {
    guestHint.classList.remove('hidden');
    controls.classList.add('hidden');
    return;
  }

  guestHint.classList.add('hidden');
  controls.classList.remove('hidden');

  const supportsPush = typeof navigator !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window;
  try {
    const resp = await fetch('/api/account/push', { credentials: 'same-origin', cache: 'no-store' });
    if (!resp.ok) return;
    const data = await resp.json();
    cachedVapidPublicKey = data?.vapidPublicKey || null;

    if (!data?.pushConfigured) {
      if (pill) pill.textContent = 'Not configured';
      if (meta) meta.textContent = '';
      if (hint) {
        hint.textContent = 'Server VAPID keys are not set yet. Add VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY to enable background push.';
        hint.classList.remove('hidden');
      }
      if (toggleBtn) { toggleBtn.disabled = true; toggleBtn.textContent = 'Push unavailable'; }
      if (testBtn) testBtn.classList.add('hidden');
      return;
    }

    if (!supportsPush) {
      if (pill) pill.textContent = 'Unsupported';
      if (hint) {
        hint.textContent = 'On iPhone / iPad, add this site to your Home Screen first (Share → Add to Home Screen) to unlock Web Push.';
        hint.classList.remove('hidden');
      }
      if (toggleBtn) { toggleBtn.disabled = true; toggleBtn.textContent = 'Home Screen required'; }
      if (testBtn) testBtn.classList.add('hidden');
      return;
    }

    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    isPushSubscribedLocal = Boolean(sub);
    if (pill) pill.textContent = sub ? 'Active' : 'Off';
    if (meta) meta.textContent = data.subscriptionCount ? `${data.subscriptionCount} device${data.subscriptionCount > 1 ? 's' : ''}` : '';
    if (hint) hint.classList.add('hidden');
    if (toggleBtn) {
      toggleBtn.disabled = false;
      toggleBtn.textContent = sub ? 'Disable Push' : 'Enable Push';
    }
    if (testBtn) testBtn.classList.toggle('hidden', !sub && !data.subscriptionCount);
  } catch {
    // ignore offline errors
  }
}

async function togglePushSubscription() {
  if (!state.auth.user || !cachedVapidPublicKey) return;
  try {
    const reg = await navigator.serviceWorker.ready;
    const existing = await reg.pushManager.getSubscription();
    if (existing) {
      const endpoint = existing.endpoint;
      await existing.unsubscribe().catch(() => {});
      await fetch('/api/account/push/unsubscribe', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ endpoint })
      });
      isPushSubscribedLocal = false;
      showToast('Background push disabled for this device.');
      refreshPushStatus();
      return;
    }

    const perm = await Notification.requestPermission();
    if (perm !== 'granted') {
      showToast('Notification permission denied.');
      return;
    }
    const sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(cachedVapidPublicKey)
    });
    const jsonSub = sub.toJSON();
    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    const resp = await fetch('/api/account/push/subscribe', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ endpoint: jsonSub.endpoint, keys: jsonSub.keys, timezone })
    });
    if (!resp.ok) {
      showToast('Could not save push subscription.');
      return;
    }
    isPushSubscribedLocal = true;
    showToast('Background push reminders enabled.');
    refreshPushStatus();
  } catch {
    showToast('Could not enable Web Push on this browser.');
  }
}

async function sendTestPushNotification() {
  if (!state.auth.user) return;
  try {
    const resp = await fetch('/api/account/push/test', {
      method: 'POST',
      credentials: 'same-origin'
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      showToast(data?.error || 'Could not send test push.');
      return;
    }
    showToast(`Sent test push (${data.sent || 0} delivered${data.pruned ? `, ${data.pruned} pruned` : ''}).`);
    refreshPushStatus();
  } catch {
    showToast('Network error sending test push.');
  }
}

function handleStartupDeepLinks() {
  if (typeof window === 'undefined') return;
  const params = new URLSearchParams(window.location.search);
  const templateParam = params.get('template');
  const quickParam = params.get('quick');
  const resetTokenParam = params.get('reset_token');
  const verifyTokenParam = params.get('verify_token');
  const forgotParam = params.get('forgot');
  if (!templateParam && !quickParam && !resetTokenParam && !verifyTokenParam && !forgotParam) return;

  params.delete('template');
  params.delete('quick');
  params.delete('reset_token');
  params.delete('verify_token');
  params.delete('forgot');
  const cleanQuery = params.toString();
  const cleanUrl = `${window.location.pathname}${cleanQuery ? `?${cleanQuery}` : ''}${window.location.hash}`;
  window.history.replaceState({}, '', cleanUrl);

  if (resetTokenParam) {
    pendingResetToken = resetTokenParam.trim();
    showAuthGate({ mode: 'login', canDismiss: true });
    setAuthPanel('reset');
    return;
  }

  if (forgotParam) {
    showAuthGate({ mode: 'login', canDismiss: true });
    setAuthPanel('forgot');
    return;
  }

  if (verifyTokenParam) {
    fetch('/api/auth/verify-email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: verifyTokenParam.trim() })
    })
      .then(async (resp) => {
        if (resp.ok) {
          showToast('Email address verified.');
          if (state.auth.user) {
            state.auth.user.emailVerified = true;
            renderAccountUi();
          }
        } else {
          const data = await resp.json().catch(() => ({}));
          showToast(data?.error || 'Verification link is invalid or expired.');
        }
      })
      .catch(() => showToast('Could not verify email while offline.'));
  }

  if (templateParam) {
    const tplEvents = createTemplateEvents(templateParam, state.weekStart, state.settings.weekStart);
    if (tplEvents !== null) {
      const previous = cloneEventsList(state.events);
      pushUndoState(`load ${templateParam} template`);
      state.events = tplEvents;
      saveEvents();
      renderAll();
      showToast(`Loaded "${templateParam}" template`, () => {
        state.events = previous;
        saveEvents();
        renderAll();
      });
    }
  }

  if (quickParam && quickParam.trim()) {
    const clippedPrompt = quickParam.trim().slice(0, 500);
    openChatDrawer();
    setTimeout(() => {
      sendChatMessage(clippedPrompt);
    }, 150);
  }
}

/* ==========================================================================
   Boot
   ========================================================================== */

if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
if (typeof navigator !== 'undefined' && typeof navigator.clearAppBadge === 'function') {
  navigator.clearAppBadge().catch(() => {});
}
bindEvents();
bindAuthEvents();
syncUndoButtons();
initWorldCanvas();
renderChatMessages();
renderAll();
handleStartupDeepLinks();
hydrateDurableLocalStore().finally(() => {
  initAuth();
  loadAuthConfig();
});
initAiModels();
checkUpcomingReminders();
setInterval(checkUpcomingReminders, 20000);
setInterval(() => {
  renderHeaderMeta();
  renderInsights();
  renderCalendar();
}, 60000);
