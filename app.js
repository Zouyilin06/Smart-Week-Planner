/* ==========================================================================
   Smart Week Planner — Application Logic
   ========================================================================== */

const STORAGE_EVENTS = 'smart-planner-events';
const STORAGE_SETTINGS = 'smart-planner-settings';
const HOUR_HEIGHT = 56;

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

const SWATCH_COLORS = ['mint', 'peach', 'lilac', 'blue', 'rose', 'slate'];

const COLOR_TO_CATEGORY = {
  mint: 'study',
  peach: 'work',
  lilac: 'classes',
  blue: 'exercise',
  rose: 'appointments',
  slate: 'personal'
};

const CATEGORY_TO_COLOR = {
  classes: 'lilac',
  study: 'mint',
  work: 'peach',
  exercise: 'blue',
  appointments: 'rose',
  personal: 'slate'
};

const DEFAULT_SETTINGS = {
  name: 'Alex',
  initials: 'AM',
  theme: 'system', // 'system' | 'light' | 'dark'
  timeFormat: '12h', // '12h' | '24h'
  weekStart: 'mon', // 'mon' | 'sun'
  startHour: 8,
  endHour: 20
};

function createSampleEvents() {
  return [
    { id: 'ev-1', title: 'Math class', day: 0, start: 9, duration: 1.25, color: 'lilac', category: 'classes', repeat: 'Weekly', location: 'Hall B · Room 204', notes: '' },
    { id: 'ev-2', title: 'Team project', day: 1, start: 13.5, duration: 1.5, color: 'peach', category: 'work', repeat: 'Weekly', location: 'Library Pod 3', notes: '' },
    { id: 'ev-3', title: 'Chemistry lab', day: 2, start: 14, duration: 2, color: 'lilac', category: 'classes', repeat: 'Weekly', location: 'Science Wing 110', notes: '' },
    { id: 'ev-4', title: 'Gym', day: 3, start: 17.5, duration: 1, color: 'blue', category: 'exercise', repeat: 'Weekly', location: 'Campus Rec', notes: '' },
    { id: 'ev-5', title: 'Study session', day: 4, start: 16, duration: 1.5, color: 'mint', category: 'study', repeat: 'Once', location: 'Quiet Desk', notes: '' }
  ];
}

/* ==========================================================================
   Persistence & Migration
   ========================================================================== */

function loadSettings() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_SETTINGS) || 'null');
    return { ...DEFAULT_SETTINGS, ...(raw && typeof raw === 'object' ? raw : {}) };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

function saveSettings() {
  localStorage.setItem(STORAGE_SETTINGS, JSON.stringify(state.settings));
}

function makeId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `ev-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function loadEvents() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_EVENTS) || 'null');
    if (!Array.isArray(raw)) return createSampleEvents();
    return raw.map((ev, i) => ({
      id: ev.id || `ev-migrated-${i}-${Date.now()}`,
      title: String(ev.title || 'Untitled event'),
      day: Number.isInteger(ev.day) ? Math.max(0, Math.min(6, ev.day)) : 0,
      start: Number.isFinite(Number(ev.start)) ? Number(ev.start) : 9,
      duration: Number.isFinite(Number(ev.duration)) && Number(ev.duration) > 0 ? Number(ev.duration) : 1,
      color: SWATCH_COLORS.includes(ev.color) ? ev.color : 'mint',
      category: ev.category || COLOR_TO_CATEGORY[ev.color] || 'personal',
      repeat: ev.repeat || 'Once',
      location: ev.location || '',
      notes: ev.notes || ''
    }));
  } catch {
    return createSampleEvents();
  }
}

function saveEvents() {
  localStorage.setItem(STORAGE_EVENTS, JSON.stringify(state.events));
}

/* ==========================================================================
   Date & Time Utilities
   ========================================================================== */

function toIsoDate(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getMondayIndex(date) {
  return (date.getDay() + 6) % 7; // Mon=0 .. Sun=6
}

function getStartOfWeek(date, weekStartPref) {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  if (weekStartPref === 'sun') {
    d.setDate(d.getDate() - d.getDay());
  } else {
    d.setDate(d.getDate() - getMondayIndex(d));
  }
  return d;
}

function getDisplayDayOrder() {
  return state.settings.weekStart === 'sun' ? [6, 0, 1, 2, 3, 4, 5] : [0, 1, 2, 3, 4, 5, 6];
}

function getDateForDayIndex(dayIndex) {
  const order = getDisplayDayOrder();
  const offset = order.indexOf(dayIndex);
  const d = new Date(state.weekStart.getFullYear(), state.weekStart.getMonth(), state.weekStart.getDate());
  d.setDate(d.getDate() + (offset >= 0 ? offset : dayIndex));
  return d;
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

const state = {
  settings: initialSettings,
  events: loadEvents(),
  weekStart: getStartOfWeek(nowInit, initialSettings.weekStart),
  view: isMobileInit ? 'day' : 'week',
  selectedDay: getMondayIndex(nowInit),
  activeCategory: 'all',
  aiDraft: null,
  inspector: null, // { mode: 'edit'|'create', eventId?: string }
  inspectorColor: 'mint',
  undoSnapshot: null,
  toastTimer: null
};

/* ==========================================================================
   Theme Management
   ========================================================================== */

const systemDarkMedia = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

function isDarkActive() {
  if (state.settings.theme === 'dark') return true;
  if (state.settings.theme === 'light') return false;
  return systemDarkMedia ? systemDarkMedia.matches : false;
}

function applyTheme() {
  const dark = isDarkActive();
  document.body.classList.toggle('dark', dark);
  const meta = document.getElementById('themeColorMeta');
  if (meta) meta.setAttribute('content', dark ? '#0e1513' : '#f4f7f5');
  const btn = document.getElementById('themeBtn');
  if (btn) {
    btn.textContent = dark ? '☼' : '☾';
    btn.setAttribute('aria-label', dark ? 'Switch to light mode' : 'Switch to dark mode');
  }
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
    avatarBtn.textContent = (state.settings.initials || 'AM').slice(0, 3).toUpperCase();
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

function getFilteredEvents() {
  if (state.activeCategory === 'all') return state.events;
  return state.events.filter((e) => e.category === state.activeCategory);
}

function renderInsights() {
  const visible = getFilteredEvents();
  const totalHours = visible.reduce((sum, ev) => sum + ev.duration, 0);
  const roundedHours = Number.isInteger(totalHours) ? String(totalHours) : totalHours.toFixed(1);
  const summaryEl = document.getElementById('kpiSummary');
  if (summaryEl) {
    summaryEl.textContent = `${visible.length} ${visible.length === 1 ? 'event' : 'events'} · ${roundedHours}h scheduled`;
  }

  const nextEl = document.getElementById('kpiNextUp');
  if (!nextEl) return;

  const now = new Date();
  const todayIdx = getMondayIndex(now);
  const nowHour = now.getHours() + now.getMinutes() / 60;
  const order = getDisplayDayOrder();
  const todayPos = order.indexOf(todayIdx);

  const upcoming = [...state.events]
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
  const filtered = getFilteredEvents();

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
   Proportional Calendar Grid & Agenda Renderer
   ========================================================================== */

function getGridBounds(eventsList) {
  let minHour = state.settings.startHour;
  let maxHour = state.settings.endHour;

  for (const ev of eventsList) {
    minHour = Math.min(minHour, Math.floor(ev.start));
    maxHour = Math.max(maxHour, Math.ceil(ev.start + ev.duration));
  }
  if (state.aiDraft && state.aiDraft.start !== null) {
    const durHours = (state.aiDraft.durationMinutes || 60) / 60;
    minHour = Math.min(minHour, Math.floor(state.aiDraft.start));
    maxHour = Math.max(maxHour, Math.ceil(state.aiDraft.start + durHours));
  }

  return {
    gridStart: Math.max(0, minHour),
    gridEnd: Math.min(24, Math.max(minHour + 1, maxHour))
  };
}

function renderCalendar() {
  const container = document.getElementById('scheduleView');
  if (!container) return;

  const filtered = getFilteredEvents();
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
      <div class="day-head ${isToday ? 'today' : ''} ${isWeekend ? 'weekend' : ''}">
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
    const isToday = toIsoDate(dateObj) === todayIso;
    const isWeekend = dayIndex >= 5;

    const slotsHtml = Array.from({ length: totalHours }, (_, i) => {
      const hr = gridStart + i;
      return `<div class="hour-slot" style="height:${HOUR_HEIGHT}px" data-day="${dayIndex}" data-hour="${hr}"></div>`;
    }).join('');

    const dayEvents = layoutOverlappingEvents(filtered.filter((e) => e.day === dayIndex));
    const eventsHtml = dayEvents.map((ev) => {
      const top = (ev.start - gridStart) * HOUR_HEIGHT + 2;
      const height = Math.max(34, ev.duration * HOUR_HEIGHT - 4);
      const widthPct = 100 / ev.totalCols;
      const leftPct = ev.col * widthPct;
      const repeatMark = ev.repeat && ev.repeat !== 'Once' ? `<span class="ev-repeat-icon" title="${escapeHtml(ev.repeat)}">↻</span>` : '';
      const locHtml = ev.location && height >= 64 ? `<span class="ev-loc">${escapeHtml(ev.location)}</span>` : '';

      return `
        <button
          type="button"
          class="event ${escapeHtml(ev.color)}"
          data-event-id="${escapeHtml(ev.id)}"
          style="top:${top}px;height:${height}px;left:calc(${leftPct}% + 4px);width:calc(${widthPct}% - 8px);"
          title="${escapeHtml(ev.title)} (${fmtRange(ev.start, ev.duration)})"
        >
          <div class="event-top">
            <strong>${escapeHtml(ev.title)}</strong>
            ${repeatMark}
          </div>
          <span class="ev-time">${fmtRange(ev.start, ev.duration)}</span>
          ${locHtml}
        </button>
      `;
    }).join('');

    let ghostHtml = '';
    if (state.aiDraft && state.aiDraft.start !== null && state.aiDraft.days.includes(dayIndex)) {
      const durHours = (state.aiDraft.durationMinutes || 60) / 60;
      const top = (state.aiDraft.start - gridStart) * HOUR_HEIGHT + 2;
      const height = Math.max(34, durHours * HOUR_HEIGHT - 4);
      const ghostColor = CATEGORY_TO_COLOR[state.aiDraft.category] || 'mint';
      ghostHtml = `
        <div class="event event-ghost ${ghostColor}" style="top:${top}px;height:${height}px;left:4px;right:4px;">
          <div class="event-top">
            <strong>✦ ${escapeHtml(state.aiDraft.title || 'New event')}</strong>
          </div>
          <span class="ev-time">${fmtRange(state.aiDraft.start, durHours)} · Preview</span>
        </div>
      `;
    }

    const nowLineHtml = isToday && showNowLine
      ? `<div class="current-line" style="top:${nowOffset}px"></div>`
      : '';

    return `
      <div class="day-column ${isToday ? 'today' : ''} ${isWeekend ? 'weekend' : ''}" style="height:${totalHeight}px">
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

  container.querySelectorAll('.hour-slot').forEach((slot) => {
    slot.onclick = () => {
      openInspectorCreate(Number(slot.dataset.day), Number(slot.dataset.hour));
    };
  });

  container.querySelectorAll('.event[data-event-id]').forEach((btn) => {
    btn.onclick = (e) => {
      e.stopPropagation();
      openInspectorEdit(btn.dataset.eventId);
    };
  });
}

function renderAgenda() {
  const container = document.getElementById('agendaView');
  if (!container) return;

  const todayIso = toIsoDate(new Date());
  const order = getDisplayDayOrder();
  const filtered = getFilteredEvents();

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
          <button type="button" class="secondary-btn agenda-add-btn" data-day="${dayIndex}" style="padding:5px 10px;font-size:11px">＋ Add</button>
        </div>
        ${dayEvents.length ? `
          <div class="agenda-events">
            ${dayEvents.map((ev) => `
              <button type="button" class="agenda-event event ${escapeHtml(ev.color)}" data-event-id="${escapeHtml(ev.id)}">
                <div>
                  <strong>${escapeHtml(ev.title)}</strong>
                  <div class="ev-meta">${fmtRange(ev.start, ev.duration)}${ev.location ? ` · ${escapeHtml(ev.location)}` : ''}</div>
                </div>
                <span class="agenda-repeat-tag">${escapeHtml(ev.repeat)}</span>
              </button>
            `).join('')}
          </div>
        ` : `
          <div class="agenda-empty-row">
            <p class="muted">Nothing scheduled — click ＋ Add or use the AI bar above.</p>
          </div>
        `}
      </div>
    `;
  }).join('');

  container.querySelectorAll('.agenda-event').forEach((btn) => {
    btn.onclick = () => openInspectorEdit(btn.dataset.eventId);
  });

  container.querySelectorAll('.agenda-add-btn').forEach((btn) => {
    btn.onclick = () => openInspectorCreate(Number(btn.dataset.day), 9);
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

function renderAll() {
  applyTheme();
  renderHeaderMeta();
  updateWeekLabels();
  renderCategoryFilters();
  renderInsights();
  renderDayStrip();
  syncViewVisibility();
  renderCalendar();
  renderAgenda();
}

/* ==========================================================================
   AI Parsing, Editable Review Panel & Ghost Preview
   ========================================================================== */

function localParse(prompt) {
  const lower = prompt.toLowerCase();
  const names = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
  const shortNames = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

  const matchedDays = [];
  names.forEach((full, idx) => {
    if (lower.includes(full) || new RegExp(`\\b${shortNames[idx]}\\b`).test(lower)) {
      matchedDays.push(idx);
    }
  });
  if (/\bweekdays\b/.test(lower)) matchedDays.push(0, 1, 2, 3, 4);
  if (/\btoday\b/.test(lower)) matchedDays.push(getMondayIndex(new Date()));
  if (/\btomorrow\b/.test(lower)) matchedDays.push((getMondayIndex(new Date()) + 1) % 7);
  const recurrenceDays = [...new Set(matchedDays)];
  const dayOfWeek = recurrenceDays.length === 1 ? recurrenceDays[0] : null;

  const rangeMatch = lower.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*(?:-|–|to|until)\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b/i);
  let startMin = null;
  let durationMinutes = null;

  const toMinutes = (hStr, mStr, mer) => {
    let h = Number(hStr);
    const m = mStr ? Number(mStr) : 0;
    if (mer === 'pm' && h < 12) h += 12;
    if (mer === 'am' && h === 12) h = 0;
    if (!mer && h >= 1 && h <= 7) h += 12;
    return h * 60 + m;
  };

  if (rangeMatch) {
    const startMer = rangeMatch[3] || rangeMatch[6] || '';
    const endMer = rangeMatch[6] || rangeMatch[3] || '';
    startMin = toMinutes(rangeMatch[1], rangeMatch[2], startMer);
    const endMin = toMinutes(rangeMatch[4], rangeMatch[5], endMer);
    durationMinutes = (endMin - startMin + 1440) % 1440 || 60;
  } else {
    const single = lower.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i) || lower.match(/(?:at|from)\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i);
    if (single) startMin = toMinutes(single[1], single[2], single[3]?.toLowerCase() || '');
  }

  if (durationMinutes === null) {
    const dm = lower.match(/(\d+(?:\.\d+)?)\s*(hour|hours|hr|hrs|h|minute|minutes|min|mins|m)\b/i);
    durationMinutes = dm ? Math.round(Number(dm[1]) * (/hour|hr|^h$/i.test(dm[2]) ? 60 : 1)) : 60;
  }

  const recurrence = /every\s+other\s+week|biweekly/i.test(lower)
    ? 'biweekly'
    : /weekdays/i.test(lower)
      ? 'weekdays'
      : /every\s+day|daily/i.test(lower)
        ? 'daily'
        : /every|weekly|each\s+week/i.test(lower)
          ? 'weekly'
          : 'once';

  const category = /gym|run|workout|basketball|sport/i.test(lower)
    ? 'exercise'
    : /class|lecture|lab|lesson/i.test(lower)
      ? 'classes'
      : /study|homework|revision|exam/i.test(lower)
        ? 'study'
        : /work|meeting|project|shift/i.test(lower)
          ? 'work'
          : /doctor|dentist|appointment/i.test(lower)
            ? 'appointments'
            : 'personal';

  const title = prompt
    .replace(/\b(?:every|each|on|at|from|to|until|for|tomorrow|today|this|next|week|weekly|other|and)\b/gi, '')
    .replace(/\b\d{1,2}(?::\d{2})?\s*(?:am|pm)?\s*(?:-|–)?\s*(?:\d{1,2}(?::\d{2})?\s*(?:am|pm))?\b/gi, '')
    .replace(/\b\d+(?:\.\d+)?\s*(?:hours?|hrs?|h|minutes?|mins?|m)\b/gi, '')
    .replace(new RegExp(`\\b(${names.join('|')}|${shortNames.join('|')})\\b`, 'gi'), '')
    .replace(/[^a-zA-Z0-9\s]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim() || 'New event';

  const startTime = startMin === null
    ? null
    : `${String(Math.floor(startMin / 60) % 24).padStart(2, '0')}:${String(startMin % 60).padStart(2, '0')}`;

  return {
    title,
    dayOfWeek,
    recurrenceDays,
    startTime,
    durationMinutes,
    recurrence,
    category,
    location: null,
    clarificationNeeded: startMin === null || recurrenceDays.length === 0,
    clarificationQuestion: startMin === null
      ? 'Choose a start time below to preview and add this event.'
      : recurrenceDays.length === 0
        ? 'Select one or more days below to schedule this event.'
        : null
  };
}

async function parseEventPrompt(prompt) {
  try {
    const response = await fetch('/api/parse', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt })
    });
    if (!response.ok) throw new Error('Parser unavailable');
    const data = await response.json();
    return { ...data.event, source: data.source || 'AI' };
  } catch {
    return { ...localParse(prompt), source: 'local-fallback' };
  }
}

function normalizeRepeatLabel(rec) {
  const map = { once: 'Once', weekly: 'Weekly', biweekly: 'Biweekly', weekdays: 'Weekdays', daily: 'Daily' };
  return map[String(rec || 'once').toLowerCase()] || 'Once';
}

function renderAiReviewPanel() {
  const panel = document.getElementById('aiReviewPanel');
  if (!panel) return;
  if (!state.aiDraft) {
    panel.classList.add('hidden');
    return;
  }
  panel.classList.remove('hidden');

  const d = state.aiDraft;
  const sourceBadge = document.getElementById('aiSourceBadge');
  if (sourceBadge) {
    sourceBadge.textContent = d.source?.startsWith('gemini') ? 'Gemini + Rules' : 'Local Parser';
  }

  document.getElementById('revTitle').value = d.title;
  document.getElementById('revStart').value = d.start !== null ? floatToTimeInput(d.start) : '';
  document.getElementById('revStart').classList.toggle('needs-attention', d.start === null);

  const durSelect = document.getElementById('revDuration');
  const durStr = String(d.durationMinutes || 60);
  if (![...durSelect.options].some((o) => o.value === durStr)) {
    const opt = document.createElement('option');
    opt.value = durStr;
    opt.textContent = `${durStr} min`;
    durSelect.appendChild(opt);
  }
  durSelect.value = durStr;

  document.getElementById('revCategory').value = d.category || 'personal';
  document.getElementById('revRepeat').value = d.repeat || 'Once';
  document.getElementById('revLocation').value = d.location || '';

  const daysWrap = document.getElementById('revDays');
  daysWrap.innerHTML = getDisplayDayOrder().map((idx) => {
    const active = d.days.includes(idx) ? 'active' : '';
    return `<button type="button" class="day-pill-btn ${active}" data-day="${idx}">${DAYS[idx].pill}</button>`;
  }).join('');

  daysWrap.querySelectorAll('.day-pill-btn').forEach((btn) => {
    btn.onclick = () => {
      const idx = Number(btn.dataset.day);
      const pos = d.days.indexOf(idx);
      if (pos >= 0) d.days.splice(pos, 1);
      else d.days.push(idx);
      d.days.sort((a, b) => a - b);
      syncAiReviewValidation();
      renderAiReviewPanel();
      renderCalendar();
    };
  });

  syncAiReviewValidation();
}

function syncAiReviewValidation() {
  const d = state.aiDraft;
  if (!d) return;

  const missing = [];
  if (!d.title.trim()) missing.push('title');
  if (!d.days.length) missing.push('at least one day');
  if (d.start === null) missing.push('start time');

  const banner = document.getElementById('aiClarificationBanner');
  const confirmBtn = document.getElementById('revConfirm');
  const ghostBadge = document.getElementById('ghostStatusBadge');

  if (missing.length) {
    banner.textContent = d.clarificationQuestion || `Please set ${missing.join(' and ')} below.`;
    banner.classList.remove('hidden');
    confirmBtn.disabled = true;
    confirmBtn.textContent = 'Add to schedule';
    if (ghostBadge) ghostBadge.textContent = 'Waiting for time/day';
  } else {
    banner.classList.add('hidden');
    confirmBtn.disabled = false;
    confirmBtn.textContent = d.days.length > 1 ? `Add ${d.days.length} events` : 'Add to schedule';
    if (ghostBadge) ghostBadge.textContent = 'Ghost preview live on grid';
  }
}

async function runAiCommand(overridePrompt) {
  const input = document.getElementById('aiCommandInput');
  const prompt = (overridePrompt ?? input.value).trim();
  if (!prompt) {
    input.focus();
    return;
  }
  input.value = prompt;

  const btn = document.getElementById('aiReviewBtn');
  btn.disabled = true;
  btn.textContent = 'Parsing…';

  const parsed = await parseEventPrompt(prompt);
  btn.disabled = false;
  btn.textContent = 'Review & Add';

  let days = Array.isArray(parsed.recurrenceDays) && parsed.recurrenceDays.length
    ? [...new Set(parsed.recurrenceDays)].filter((n) => n >= 0 && n <= 6)
    : (parsed.dayOfWeek !== null && parsed.dayOfWeek !== undefined ? [parsed.dayOfWeek] : []);

  if (!days.length && parsed.recurrence === 'weekdays') {
    days = [0, 1, 2, 3, 4];
  } else if (!days.length && parsed.recurrence === 'daily') {
    days = [0, 1, 2, 3, 4, 5, 6];
  }

  const startFloat = parsed.startTime ? timeInputToFloat(parsed.startTime) : null;

  state.aiDraft = {
    title: parsed.title || 'New event',
    days,
    start: startFloat,
    durationMinutes: parsed.durationMinutes || 60,
    category: CATEGORY_TO_COLOR[parsed.category] ? parsed.category : 'personal',
    repeat: normalizeRepeatLabel(parsed.recurrence),
    location: parsed.location || '',
    source: parsed.source || 'local',
    clarificationQuestion: parsed.clarificationQuestion
  };

  renderAiReviewPanel();
  renderCalendar();
}

function commitAiDraft() {
  const d = state.aiDraft;
  if (!d || !d.title.trim() || !d.days.length || d.start === null) return;

  const color = CATEGORY_TO_COLOR[d.category] || 'mint';
  const duration = Math.max(0.25, (d.durationMinutes || 60) / 60);

  for (const dayIdx of d.days) {
    state.events.push({
      id: makeId(),
      title: d.title.trim(),
      day: dayIdx,
      start: d.start,
      duration,
      color,
      category: d.category,
      repeat: d.repeat,
      location: d.location.trim(),
      notes: ''
    });
  }

  const count = d.days.length;
  state.aiDraft = null;
  document.getElementById('aiCommandInput').value = '';
  saveEvents();
  renderAiReviewPanel();
  renderAll();
  showToast(count > 1 ? `Added ${count} events to schedule` : `Added "${d.title.trim()}"`);
}

/* ==========================================================================
   Event Inspector (Create / Edit / Duplicate / Delete + Undo Toast)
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

function openInspectorEdit(eventId) {
  const ev = state.events.find((e) => e.id === eventId);
  if (!ev) return;

  state.inspector = { mode: 'edit', eventId: ev.id };
  state.inspectorColor = ev.color;

  populateInspectorDayOptions();
  document.getElementById('inspectorEyebrow').textContent = 'EVENT DETAILS';
  document.getElementById('inspectorHeading').textContent = 'Edit Event';
  document.getElementById('insTitle').value = ev.title;
  document.getElementById('insDay').value = String(ev.day);
  document.getElementById('insCategory').value = ev.category || 'personal';
  document.getElementById('insStart').value = floatToTimeInput(ev.start);
  document.getElementById('insRepeat').value = ev.repeat || 'Once';
  document.getElementById('insLocation').value = ev.location || '';
  document.getElementById('insNotes').value = ev.notes || '';

  const durMins = String(Math.round(ev.duration * 60));
  const durSelect = document.getElementById('insDuration');
  if (![...durSelect.options].some((o) => o.value === durMins)) {
    const opt = document.createElement('option');
    opt.value = durMins;
    opt.textContent = `${durMins} minutes`;
    durSelect.appendChild(opt);
  }
  durSelect.value = durMins;

  document.getElementById('insDelete').classList.remove('hidden');
  document.getElementById('insDuplicate').classList.remove('hidden');
  document.getElementById('insUseAi').classList.add('hidden');
  renderInspectorSwatches();
  document.getElementById('inspectorBackdrop').classList.remove('hidden');
  document.getElementById('insTitle').focus();
}

function openInspectorCreate(dayIndex, hour) {
  state.inspector = { mode: 'create' };
  state.inspectorColor = 'mint';

  populateInspectorDayOptions();
  document.getElementById('inspectorEyebrow').textContent = 'NEW EVENT';
  document.getElementById('inspectorHeading').textContent = `Schedule on ${DAYS[dayIndex].full}`;
  document.getElementById('insTitle').value = '';
  document.getElementById('insDay').value = String(dayIndex);
  document.getElementById('insCategory').value = 'study';
  document.getElementById('insStart').value = floatToTimeInput(hour);
  document.getElementById('insDuration').value = '60';
  document.getElementById('insRepeat').value = 'Once';
  document.getElementById('insLocation').value = '';
  document.getElementById('insNotes').value = '';

  document.getElementById('insDelete').classList.add('hidden');
  document.getElementById('insDuplicate').classList.add('hidden');
  document.getElementById('insUseAi').classList.remove('hidden');
  renderInspectorSwatches();
  document.getElementById('inspectorBackdrop').classList.remove('hidden');
  document.getElementById('insTitle').focus();
}

function closeInspector() {
  state.inspector = null;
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

  document.getElementById('settingsBackdrop').classList.remove('hidden');
}

function closeSettings() {
  document.getElementById('settingsBackdrop').classList.add('hidden');
}

function formatIcsDateTime(dateObj, floatHour) {
  const mins = Math.round(floatHour * 60);
  const d = new Date(dateObj.getFullYear(), dateObj.getMonth(), dateObj.getDate(), Math.floor(mins / 60), mins % 60, 0);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}T${pad(d.getHours())}${pad(d.getMinutes())}00`;
}

function escapeIcsText(val) {
  return String(val || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
}

function exportCalendarIcs() {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Smart Week Planner//EN',
    'CALSCALE:GREGORIAN'
  ];

  const stamp = formatIcsDateTime(new Date(), new Date().getHours() + new Date().getMinutes() / 60);

  for (const ev of state.events) {
    const dateObj = getDateForDayIndex(ev.day);
    lines.push('BEGIN:VEVENT');
    lines.push(`UID:${ev.id}@smartweekplanner`);
    lines.push(`DTSTAMP:${stamp}`);
    lines.push(`DTSTART:${formatIcsDateTime(dateObj, ev.start)}`);
    lines.push(`DTEND:${formatIcsDateTime(dateObj, ev.start + ev.duration)}`);
    lines.push(`SUMMARY:${escapeIcsText(ev.title)}`);
    if (ev.location) lines.push(`LOCATION:${escapeIcsText(ev.location)}`);
    if (ev.notes) lines.push(`DESCRIPTION:${escapeIcsText(ev.notes)}`);
    if (ev.repeat === 'Weekly') lines.push('RRULE:FREQ=WEEKLY');
    else if (ev.repeat === 'Biweekly') lines.push('RRULE:FREQ=WEEKLY;INTERVAL=2');
    else if (ev.repeat === 'Daily') lines.push('RRULE:FREQ=DAILY');
    else if (ev.repeat === 'Weekdays') lines.push('RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR');
    lines.push('END:VEVENT');
  }

  lines.push('END:VCALENDAR');
  const blob = new Blob([lines.join('\r\n')], { type: 'text/calendar;charset=utf-8' });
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

/* ==========================================================================
   Event Wiring & Keyboard Shortcuts
   ========================================================================== */

function bindEvents() {
  // Platform-appropriate shortcut badge
  const isMac = /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent || '');
  const hint = document.getElementById('shortcutHint');
  if (hint) hint.textContent = isMac ? '⌘K' : 'Ctrl K';

  // Topbar actions
  document.getElementById('prevWeek').onclick = () => {
    state.weekStart.setDate(state.weekStart.getDate() - 7);
    renderAll();
  };
  document.getElementById('nextWeek').onclick = () => {
    state.weekStart.setDate(state.weekStart.getDate() + 7);
    renderAll();
  };
  document.getElementById('todayBtn').onclick = () => {
    const today = new Date();
    state.weekStart = getStartOfWeek(today, state.settings.weekStart);
    state.selectedDay = getMondayIndex(today);
    renderAll();
  };
  document.getElementById('themeBtn').onclick = () => {
    state.settings.theme = isDarkActive() ? 'light' : 'dark';
    saveSettings();
    applyTheme();
  };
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
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  document.getElementById('navAdd').onclick = () => {
    const input = document.getElementById('aiCommandInput');
    window.scrollTo({ top: 0, behavior: 'smooth' });
    setTimeout(() => input.focus(), 180);
  };
  document.getElementById('navSettings').onclick = openSettings;

  // AI Command Bar
  const aiInput = document.getElementById('aiCommandInput');
  aiInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      runAiCommand();
    }
  });
  document.getElementById('aiReviewBtn').onclick = () => runAiCommand();
  document.querySelectorAll('.chip-btn').forEach((chip) => {
    chip.onclick = () => runAiCommand(chip.dataset.prompt);
  });

  // Inline AI Review Panel controls (live-updates ghost preview)
  document.getElementById('revTitle').oninput = (e) => {
    if (!state.aiDraft) return;
    state.aiDraft.title = e.target.value;
    syncAiReviewValidation();
    renderCalendar();
  };
  document.getElementById('revStart').onchange = (e) => {
    if (!state.aiDraft) return;
    state.aiDraft.start = timeInputToFloat(e.target.value);
    syncAiReviewValidation();
    renderCalendar();
  };
  document.getElementById('revDuration').onchange = (e) => {
    if (!state.aiDraft) return;
    state.aiDraft.durationMinutes = Number(e.target.value) || 60;
    renderCalendar();
  };
  document.getElementById('revCategory').onchange = (e) => {
    if (!state.aiDraft) return;
    state.aiDraft.category = e.target.value;
    renderCalendar();
  };
  document.getElementById('revRepeat').onchange = (e) => {
    if (!state.aiDraft) return;
    state.aiDraft.repeat = e.target.value;
  };
  document.getElementById('revLocation').oninput = (e) => {
    if (!state.aiDraft) return;
    state.aiDraft.location = e.target.value;
  };
  document.getElementById('revCancel').onclick = () => {
    state.aiDraft = null;
    renderAiReviewPanel();
    renderCalendar();
  };
  document.getElementById('revConfirm').onclick = commitAiDraft;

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
  document.getElementById('insUseAi').onclick = () => {
    const dayIdx = Number(document.getElementById('insDay').value);
    const startFloat = timeInputToFloat(document.getElementById('insStart').value) ?? 9;
    closeInspector();
    const input = document.getElementById('aiCommandInput');
    input.value = `on ${DAYS[dayIdx].full} at ${fmtHourFloat(startFloat, false)} for 1 hour `;
    input.focus();
  };
  document.getElementById('insDuplicate').onclick = () => {
    if (!state.inspector?.eventId) return;
    const orig = state.events.find((e) => e.id === state.inspector.eventId);
    if (!orig) return;
    state.events.push({ ...orig, id: makeId(), title: `${orig.title} (copy)` });
    saveEvents();
    closeInspector();
    renderAll();
    showToast(`Duplicated "${orig.title}"`);
  };
  document.getElementById('insDelete').onclick = () => {
    if (!state.inspector?.eventId) return;
    const idx = state.events.findIndex((e) => e.id === state.inspector.eventId);
    if (idx < 0) return;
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
    const start = timeInputToFloat(document.getElementById('insStart').value) ?? 9;
    const duration = Math.max(0.25, Number(document.getElementById('insDuration').value) / 60);
    const repeat = document.getElementById('insRepeat').value;
    const location = document.getElementById('insLocation').value.trim();
    const notes = document.getElementById('insNotes').value.trim();

    if (state.inspector?.mode === 'edit') {
      const ev = state.events.find((x) => x.id === state.inspector.eventId);
      if (ev) {
        Object.assign(ev, { title, day, category, start, duration, repeat, location, notes, color: state.inspectorColor });
      }
      showToast(`Saved "${title}"`);
    } else {
      state.events.push({ id: makeId(), title, day, category, start, duration, repeat, location, notes, color: state.inspectorColor });
      showToast(`Added "${title}"`);
    }

    saveEvents();
    closeInspector();
    renderAll();
  };

  // Settings Drawer
  document.getElementById('settingsClose').onclick = closeSettings;
  document.getElementById('settingsBackdrop').onclick = (e) => {
    if (e.target.id === 'settingsBackdrop') closeSettings();
  };
  document.getElementById('setName').oninput = (e) => {
    state.settings.name = e.target.value.trim() || 'Alex';
    saveSettings();
    renderHeaderMeta();
  };
  document.getElementById('setInitials').oninput = (e) => {
    state.settings.initials = e.target.value.trim().toUpperCase() || 'AM';
    saveSettings();
    renderHeaderMeta();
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
  document.getElementById('resetSamplesBtn').onclick = () => {
    const previous = [...state.events];
    state.events = createSampleEvents();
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
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      document.getElementById('aiCommandInput').focus();
      return;
    }
    if (e.key === 'Escape') {
      if (!document.getElementById('inspectorBackdrop').classList.contains('hidden')) closeInspector();
      else if (!document.getElementById('settingsBackdrop').classList.contains('hidden')) closeSettings();
      else if (state.aiDraft) {
        state.aiDraft = null;
        renderAiReviewPanel();
        renderCalendar();
      }
      return;
    }
    const tag = document.activeElement?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

    if (e.key === 'ArrowLeft') document.getElementById('prevWeek').click();
    else if (e.key === 'ArrowRight') document.getElementById('nextWeek').click();
    else if (e.key.toLowerCase() === 't') document.getElementById('todayBtn').click();
    else if (e.key === '1') { state.view = 'week'; renderAll(); }
    else if (e.key === '2') { state.view = 'day'; renderAll(); }
    else if (e.key === '3') { state.view = 'agenda'; renderAll(); }
  });

  window.addEventListener('resize', renderDayStrip);
}

/* ==========================================================================
   Boot
   ========================================================================== */

bindEvents();
renderAll();
setInterval(() => {
  renderHeaderMeta();
  renderInsights();
  renderCalendar();
}, 60000);
