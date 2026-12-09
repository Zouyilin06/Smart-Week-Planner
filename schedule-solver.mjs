/* ==========================================================================
   Smart Week Planner — Pure Deterministic Schedule Compiler (ESM)
   Zero Node builtins, zero browser globals, imports only ./calendar-engine.mjs
   ========================================================================== */

import {
  CATEGORY_TO_COLOR,
  VALID_COLORS,
  getDateForDayInWeek,
  getMondayIndex,
  getStartOfWeek,
  normalizeRepeatLabel,
  parseIsoDate,
  snap15,
  toIsoDate
} from './calendar-engine.mjs';

export const MAX_BATCH_ITEMS = 60;

const VALID_CATEGORIES = ['classes', 'study', 'work', 'exercise', 'appointments', 'personal'];
const VALID_TIMES_OF_DAY = ['morning', 'afternoon', 'evening', 'night'];
const VALID_STRATEGIES = [
  'shift_delta',
  'move_to_open_slots',
  'pack_morning',
  'pack_afternoon',
  'clear_window'
];

const WEEKDAY_ALIASES = {
  mon: 0, monday: 0,
  tue: 1, tues: 1, tuesday: 1,
  wed: 2, wednesday: 2,
  thu: 3, thur: 3, thurs: 3, thursday: 3,
  fri: 4, friday: 4,
  sat: 5, saturday: 5,
  sun: 6, sunday: 6
};

function coerceDay(val) {
  if (val === null || val === undefined || val === '' || typeof val === 'boolean') return null;
  if (typeof val === 'number') {
    return Number.isInteger(val) && val >= 0 && val <= 6 ? val : null;
  }
  if (typeof val === 'string') {
    const trimmed = val.trim().toLowerCase();
    if (!trimmed) return null;
    if (/^[0-6]$/.test(trimmed)) return Number(trimmed);
    if (trimmed in WEEKDAY_ALIASES) return WEEKDAY_ALIASES[trimmed];
  }
  return null;
}

function coerceDaysArray(val) {
  if (!Array.isArray(val)) return [];
  const out = [];
  for (const item of val) {
    const d = coerceDay(item);
    if (d !== null && !out.includes(d)) out.push(d);
  }
  return out;
}

function coerceCategory(val, fallback = 'personal') {
  if (typeof val !== 'string') return fallback;
  const lower = val.trim().toLowerCase();
  if (VALID_CATEGORIES.includes(lower)) return lower;
  if (lower === 'class' || lower === 'course' || lower === 'lecture') return 'classes';
  if (lower === 'gym' || lower === 'fitness' || lower === 'workout' || lower === 'sport') return 'exercise';
  if (lower === 'appointment' || lower === 'medical') return 'appointments';
  return fallback;
}

function coerceNonNegativeInt(val) {
  if (val === null || val === undefined || val === '' || typeof val === 'boolean') return null;
  const num = Number(val);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(num);
}

function coerceTimeOfDay(val) {
  if (typeof val !== 'string') return null;
  const lower = val.trim().toLowerCase();
  return VALID_TIMES_OF_DAY.includes(lower) ? lower : null;
}

function formatMinutesHHmm(totalMinutes) {
  const wrapped = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
  const hh = String(Math.floor(wrapped / 60)).padStart(2, '0');
  const mm = String(wrapped % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

function resolveWeekAnchor(context = {}) {
  const parsedWeekStart = parseIsoDate(context?.weekStart);
  const weekDate = parsedWeekStart || parseIsoDate(context?.currentDate) || new Date();
  const weekStartPref = (parsedWeekStart && getMondayIndex(weekDate) === 6) ? 'sun' : 'mon';
  const weekStartObj = getStartOfWeek(weekDate, weekStartPref);
  return { weekStartPref, weekStartObj };
}

function tokenizeTitle(str) {
  const raw = String(str || '').toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
  return [...new Set(raw)];
}

function computePrefixAwareJaccard(qTokens, tTokens) {
  if (!qTokens.length || !tTokens.length) return 0;

  const usedQ = new Set();
  const usedT = new Set();
  let matchedCount = 0;

  // Pass 1: exact token matches first so exact tokens aren't stolen by prefixes
  for (let qi = 0; qi < qTokens.length; qi++) {
    for (let ti = 0; ti < tTokens.length; ti++) {
      if (usedT.has(ti)) continue;
      if (qTokens[qi] === tTokens[ti]) {
        usedQ.add(qi);
        usedT.add(ti);
        matchedCount++;
        break;
      }
    }
  }

  // Pass 2: prefix-aware matches (minLen >= 3)
  for (let qi = 0; qi < qTokens.length; qi++) {
    if (usedQ.has(qi)) continue;
    const qt = qTokens[qi];
    for (let ti = 0; ti < tTokens.length; ti++) {
      if (usedT.has(ti)) continue;
      const tt = tTokens[ti];
      if (Math.min(qt.length, tt.length) >= 3 && (tt.startsWith(qt) || qt.startsWith(tt))) {
        usedQ.add(qi);
        usedT.add(ti);
        matchedCount++;
        break;
      }
    }
  }

  const union = qTokens.length + tTokens.length - matchedCount;
  return union > 0 ? matchedCount / union : 0;
}

function scoreTitleMatch(q, qTokens, evTitle, preferredDay, evDay) {
  const t = String(evTitle || '').trim().toLowerCase();
  if (!t) return 0;

  let score = 0;
  if (t === q) {
    score = 100;
  } else if (t.includes(q)) {
    score = 60 + (q.length / Math.max(1, t.length)) * 10;
  } else if (q.includes(t) && t.length > 2) {
    score = 45 + (t.length / Math.max(1, q.length)) * 10;
  } else {
    const tTokens = tokenizeTitle(t);
    if (qTokens.length && tTokens.length) {
      const jaccard = computePrefixAwareJaccard(qTokens, tTokens);
      if (jaccard >= 0.5) {
        score = jaccard * 50;
      }
    }
  }

  if (score > 0 && preferredDay !== null && evDay === preferredDay) {
    score += 30;
  }
  return score;
}

/* ==========================================================================
   1. Fuzzy & Indexed Event Target Resolution
   ========================================================================== */

export function resolveFuzzyEventTarget(ref, allEvents = []) {
  if (!ref || !Array.isArray(allEvents) || allEvents.length === 0) return null;

  const isObj = typeof ref === 'object' && !Array.isArray(ref);
  const rawId = typeof ref === 'string'
    ? ref.trim()
    : (isObj ? String(ref?.targetId ?? ref?.id ?? '').trim() : '');

  const hashMatch = rawId.match(/^#(\d+)$/);
  const hasObjIndex = isObj && Number.isInteger(ref?.index);
  const aliasIdx = hashMatch ? Number(hashMatch[1]) : (hasObjIndex ? ref.index : null);

  if (aliasIdx !== null) {
    if (aliasIdx >= 1 && aliasIdx <= allEvents.length) {
      return allEvents[aliasIdx - 1];
    }
    const separateTitle = isObj ? String(ref?.targetTitle ?? ref?.title ?? '').trim() : '';
    if (!separateTitle || /^#\d+$/.test(separateTitle)) {
      return null;
    }
  }

  if (rawId && !/^#\d+$/.test(rawId)) {
    const byId = allEvents.find((ev) => ev && (ev.id === rawId || ev.eventId === rawId));
    if (byId) return byId;
  }

  const rawTitle = typeof ref === 'string'
    ? ref.trim()
    : (isObj ? String(ref?.targetTitle ?? ref?.title ?? ref?.before?.title ?? '').trim() : '');
  if (!rawTitle || /^#\d+$/.test(rawTitle)) return null;

  const preferredDay = isObj
    ? coerceDay(ref?.day ?? ref?.dayOfWeek ?? ref?.before?.day ?? ref?.before?.dayOfWeek)
    : null;
  const q = rawTitle.toLowerCase();
  const qTokens = tokenizeTitle(q);

  let best = null;
  let bestScore = 0;

  for (const ev of allEvents) {
    if (!ev || typeof ev !== 'object') continue;
    const score = scoreTitleMatch(q, qTokens, ev.title, preferredDay, coerceDay(ev.day));
    if (score > bestScore) {
      bestScore = score;
      best = ev;
    }
  }

  return bestScore > 0 ? best : null;
}

/* ==========================================================================
   2. Batch Generation Compiler (generate_batch -> create.items[])
   ========================================================================== */

function sanitizeBatchGroups(rawGroups) {
  const input = Array.isArray(rawGroups) && rawGroups.length > 0
    ? rawGroups
    : [{ title: 'Focus session', category: 'personal', count: 1 }];

  const sanitized = input.map((g) => {
    const title = typeof g?.title === 'string' && g.title.trim() ? g.title.trim() : 'Focus session';
    const category = coerceCategory(g?.category, 'personal');
    const location = typeof g?.location === 'string' && g.location.trim() ? g.location.trim() : null;
    const notes = typeof g?.notes === 'string' && g.notes.trim() ? g.notes.trim() : null;
    const reminderMinutes = coerceNonNegativeInt(g?.reminderMinutes);

    const rawCount = Number(g?.count);
    const count = Math.max(1, Number.isFinite(rawCount) && rawCount > 0 ? Math.round(rawCount) : 1);

    let durationMinutes = null;
    if (g?.durationMinutes !== null && g?.durationMinutes !== undefined && g?.durationMinutes !== '' && typeof g?.durationMinutes !== 'boolean') {
      const dm = Number(g.durationMinutes);
      if (Number.isFinite(dm) && dm > 0) {
        durationMinutes = Math.max(15, Math.min(240, Math.round(dm / 15) * 15));
      }
    }

    return { title, category, location, notes, reminderMinutes, count, durationMinutes };
  });

  const totalRequested = sanitized.reduce((sum, g) => sum + g.count, 0);
  if (totalRequested <= MAX_BATCH_ITEMS && sanitized.length <= MAX_BATCH_ITEMS) {
    return sanitized;
  }

  const active = sanitized.slice(0, MAX_BATCH_ITEMS);
  const activeTotal = active.reduce((sum, g) => sum + g.count, 0);
  const ideals = active.map((g) => (g.count * MAX_BATCH_ITEMS) / activeTotal);
  const counts = ideals.map((ideal) => Math.max(1, Math.floor(ideal)));

  let allocated = counts.reduce((sum, c) => sum + c, 0);
  while (allocated < MAX_BATCH_ITEMS) {
    let bestIdx = -1;
    let bestRem = -Infinity;
    for (let i = 0; i < active.length; i++) {
      const rem = ideals[i] - counts[i];
      if (rem > bestRem) {
        bestRem = rem;
        bestIdx = i;
      }
    }
    if (bestIdx === -1) break;
    counts[bestIdx]++;
    allocated++;
  }

  while (allocated > MAX_BATCH_ITEMS) {
    let bestIdx = -1;
    let maxCount = 1;
    for (let i = 0; i < active.length; i++) {
      if (counts[i] > maxCount) {
        maxCount = counts[i];
        bestIdx = i;
      }
    }
    if (bestIdx === -1) break;
    counts[bestIdx]--;
    allocated--;
  }

  return active.map((g, i) => ({ ...g, count: counts[i] }));
}

function buildDurationPool(rawRange) {
  const arr = Array.isArray(rawRange) && rawRange.length >= 2 ? rawRange : [30, 90];
  const n0 = Number(arr[0]);
  const n1 = Number(arr[1]);
  const r0 = Number.isFinite(n0) && n0 > 0 ? Math.max(15, Math.min(240, Math.round(n0 / 15) * 15)) : 30;
  const r1 = Number.isFinite(n1) && n1 > 0 ? Math.max(15, Math.min(240, Math.round(n1 / 15) * 15)) : 90;
  const minM = Math.min(r0, r1);
  const maxM = Math.max(r0, r1);
  const pool = [];
  for (let m = minM; m <= maxM; m += 15) {
    pool.push(m);
  }
  return pool.length ? pool : [60];
}

function normalizeWindowBounds(rawWindow, fallbackStart, fallbackEnd) {
  const fbStart = Math.max(0, Math.min(23.75, snap15(Number.isFinite(Number(fallbackStart)) ? Number(fallbackStart) : 8)));
  const fbEnd = Math.max(fbStart + 0.25, Math.min(24, snap15(Number.isFinite(Number(fallbackEnd)) ? Number(fallbackEnd) : 20)));
  if (!Array.isArray(rawWindow) || rawWindow.length < 2) {
    return [fbStart, fbEnd];
  }
  const s = snap15(Number(rawWindow[0]));
  const e = snap15(Number(rawWindow[1]));
  if (!Number.isFinite(s) || !Number.isFinite(e)) return [fbStart, fbEnd];
  const cs = Math.max(0, Math.min(24, s));
  const ce = Math.max(0, Math.min(24, e));
  return ce - cs >= 0.25 ? [cs, ce] : [fbStart, fbEnd];
}

function getPreferredSpreadWindow(spreadMode, wStart, wEnd) {
  if (spreadMode === 'morning') {
    const s = Math.max(wStart, 7);
    const e = Math.min(wEnd, 12);
    return e - s >= 0.5 ? [s, e] : [7, 12];
  }
  if (spreadMode === 'afternoon') {
    const s = Math.max(wStart, 12);
    const e = Math.min(wEnd, 17);
    return e - s >= 0.5 ? [s, e] : [12, 17];
  }
  if (spreadMode === 'evening') {
    const s = Math.max(wStart, 17);
    const e = Math.min(wEnd, 22);
    return e - s >= 0.5 ? [s, e] : [17, 22];
  }
  return [wStart, wEnd];
}

function windowsEqual(a, b) {
  return Math.abs(a[0] - b[0]) < 0.001 && Math.abs(a[1] - b[1]) < 0.001;
}

function collectBatchCandidateStarts(workingBusy, day, boundStart, boundEnd, durHours, groupIdx, avoidConflicts) {
  const candidates = [];
  const gappedCandidates = [];
  const minS = Math.max(0, snap15(boundStart));
  const maxS = Math.min(23.75, snap15(boundEnd - durHours), snap15(24 - durHours));
  const dayBusy = workingBusy.filter((b) => b.day === day);

  for (let s = minS; s <= maxS + 0.001; s = snap15(s + 0.25)) {
    if (s + durHours > 24 + 0.001) break;
    if (avoidConflicts) {
      const hasConflict = dayBusy.some((b) => b.start < s + durHours - 0.001 && b.start + b.duration > s + 0.001);
      if (hasConflict) continue;
    }
    candidates.push(s);
    const tooCloseSameGroup = dayBusy.some(
      (b) => b.groupIdx === groupIdx && b.start < s + durHours + 0.249 && b.start + b.duration > s - 0.249
    );
    if (!tooCloseSameGroup) {
      gappedCandidates.push(s);
    }
  }

  return gappedCandidates.length ? gappedCandidates : candidates;
}

export function compileGenerateBatch(spec = {}, context = {}) {
  const rng = typeof context?.randomFn === 'function'
    ? context.randomFn
    : (typeof spec?.randomFn === 'function' ? spec.randomFn : Math.random);

  const groups = sanitizeBatchGroups(spec?.groups);
  const rawDays = coerceDaysArray(spec?.days);
  const days = rawDays.length ? rawDays : [0, 1, 2, 3, 4, 5, 6];
  const durationMode = spec?.durationMode === 'random' ? 'random' : 'fixed';
  const durPool = buildDurationPool(spec?.durationRange);

  const [wStart, wEnd] = normalizeWindowBounds(spec?.timeWindow, context?.startHour, context?.endHour);
  const spreadMode = ['balanced', 'morning', 'afternoon', 'evening'].includes(spec?.spreadMode)
    ? spec.spreadMode
    : 'balanced';
  const preferredWindow = getPreferredSpreadWindow(spreadMode, wStart, wEnd);

  const recurrence = String(spec?.recurrence || '').toLowerCase() === 'weekly' ? 'weekly' : 'once';
  const avoidConflicts = spec?.avoidConflicts !== false;
  const { weekStartPref, weekStartObj } = resolveWeekAnchor(context);

  const workingBusy = [];
  const dayBusyHours = Array(7).fill(0);
  if (Array.isArray(context?.scheduleContext)) {
    for (const occ of context.scheduleContext) {
      const d = coerceDay(occ?.day ?? occ?.dayOfWeek);
      const s = Number(occ?.start);
      const dur = Number(occ?.duration);
      if (d !== null && Number.isFinite(s) && Number.isFinite(dur) && dur > 0) {
        workingBusy.push({ day: d, start: s, duration: dur, groupIdx: -1 });
        dayBusyHours[d] += dur;
      }
    }
  }

  const perGroupDayCounts = Array.from({ length: groups.length }, () => Array(7).fill(0));
  const tiers = [
    { bounds: preferredWindow, widened: false }
  ];
  if (!windowsEqual(preferredWindow, [wStart, wEnd])) {
    tiers.push({ bounds: [wStart, wEnd], widened: false });
  }
  const widenedTier = [Math.min(7, wStart), Math.max(22, wEnd)];
  if (!tiers.some((t) => windowsEqual(t.bounds, widenedTier))) {
    tiers.push({ bounds: widenedTier, widened: true });
  }
  const fullDayTier = [0, 24];
  if (!tiers.some((t) => windowsEqual(t.bounds, fullDayTier))) {
    tiers.push({ bounds: fullDayTier, widened: true });
  }

  // Round-robin queue across groups so days remain balanced
  const queue = [];
  const remaining = groups.map((g) => g.count);
  let hasMore = true;
  while (hasMore) {
    hasMore = false;
    for (let gIdx = 0; gIdx < groups.length; gIdx++) {
      if (remaining[gIdx] > 0) {
        queue.push(gIdx);
        remaining[gIdx]--;
        if (remaining[gIdx] > 0) hasMore = true;
      }
    }
  }

  const items = [];
  let widenedCount = 0;
  let unplacedCount = 0;

  for (const gIdx of queue) {
    const group = groups[gIdx];

    let durMinutes;
    if (group.durationMinutes !== null) {
      durMinutes = group.durationMinutes;
    } else if (durationMode === 'random') {
      const poolIdx = Math.min(durPool.length - 1, Math.max(0, Math.floor(rng() * durPool.length)));
      durMinutes = durPool[poolIdx];
    } else {
      durMinutes = 60;
    }
    const durHours = Math.max(0.25, snap15(durMinutes / 60));
    const finalDurMinutes = Math.round(durHours * 60);

    const jitter = new Map(days.map((d) => [d, rng()]));
    const sortedDays = [...days].sort((a, b) => {
      const groupDiff = perGroupDayCounts[gIdx][a] - perGroupDayCounts[gIdx][b];
      if (groupDiff !== 0) return groupDiff;
      const busyDiff = dayBusyHours[a] - dayBusyHours[b];
      if (Math.abs(busyDiff) > 0.001) return busyDiff;
      return jitter.get(a) - jitter.get(b);
    });

    let pickedDay = null;
    let pickedStart = null;
    let wasWidened = false;

    const activeTiers = avoidConflicts ? tiers : tiers.slice(0, 2);
    for (const tier of activeTiers) {
      const [bStart, bEnd] = tier.bounds;
      for (const d of sortedDays) {
        const starts = collectBatchCandidateStarts(workingBusy, d, bStart, bEnd, durHours, gIdx, avoidConflicts);
        if (starts.length > 0) {
          const pickIdx = Math.min(starts.length - 1, Math.max(0, Math.floor(rng() * starts.length)));
          pickedDay = d;
          pickedStart = starts[pickIdx];
          wasWidened = tier.widened;
          break;
        }
      }
      if (pickedDay !== null) break;
    }

    if (pickedDay === null || pickedStart === null) {
      unplacedCount++;
      continue;
    }

    if (wasWidened) widenedCount++;

    workingBusy.push({ day: pickedDay, start: pickedStart, duration: durHours, groupIdx: gIdx });
    perGroupDayCounts[gIdx][pickedDay]++;
    dayBusyHours[pickedDay] += durHours;

    const dateIso = toIsoDate(getDateForDayInWeek(weekStartObj, pickedDay, weekStartPref));
    const startMins = Math.round(pickedStart * 60);
    const endMins = startMins + finalDurMinutes;

    items.push({
      title: group.title,
      dayOfWeek: pickedDay,
      date: dateIso,
      dates: [dateIso],
      startTime: formatMinutesHHmm(startMins),
      endTime: formatMinutesHHmm(endMins),
      durationMinutes: finalDurMinutes,
      crossesMidnight: false,
      overflowMinutes: 0,
      recurrence,
      recurrenceDays: [pickedDay],
      excludeDays: [],
      exdates: [],
      startDate: dateIso,
      endDate: null,
      location: group.location,
      notes: group.notes,
      category: group.category,
      reminderMinutes: group.reminderMinutes,
      clarificationNeeded: false,
      clarificationQuestion: null,
      issues: []
    });
  }

  items.sort((a, b) => a.dayOfWeek - b.dayOfWeek || a.startTime.localeCompare(b.startTime));

  const compilerNote = `Compiled generate_batch: ${groups.length} group(s) -> ${items.length} conflict-free slot(s)`
    + (widenedCount ? ` (${widenedCount} widened)` : '')
    + (unplacedCount ? ` (${unplacedCount} skipped: week full)` : '');

  return {
    items,
    widenedCount,
    unplacedCount,
    compilerNote
  };
}

/* ==========================================================================
   3. Bulk Reschedule Compiler (reschedule_bulk -> update.updates[])
   ========================================================================== */

function matchesTimeOfDay(startHourFloat, tod) {
  if (!tod) return true;
  if (tod === 'morning') return startHourFloat < 12;
  if (tod === 'afternoon') return startHourFloat >= 12 && startHourFloat < 17;
  if (tod === 'evening' || tod === 'night') return startHourFloat >= 17;
  return true;
}

function deriveTimeOfDayBounds(tod) {
  if (tod === 'morning') return [0, 12];
  if (tod === 'afternoon') return [12, 17];
  if (tod === 'evening' || tod === 'night') return [17, 24];
  return [0, 24];
}

function clampEventDuration(raw) {
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return 1;
  return Math.max(0.25, Math.min(24, snap15(num)));
}

function dedupeUniqueEvents(allEvents = []) {
  const byId = new Map();
  for (let i = 0; i < allEvents.length; i++) {
    const ev = allEvents[i];
    if (!ev || typeof ev !== 'object') continue;
    const rawId = ev.id || ev.eventId;
    const key = rawId ? String(rawId) : `anon-${i}`;
    if (!byId.has(key)) {
      const baseDay = coerceDay(ev.sourceDay ?? ev.day) ?? 0;
      const baseStart = Number.isFinite(Number(ev.start))
        ? Math.max(0, Math.min(23.75, snap15(Number(ev.start))))
        : 9;
      byId.set(key, {
        ...ev,
        id: rawId || key,
        day: baseDay,
        start: baseStart,
        duration: clampEventDuration(ev.duration),
        repeat: normalizeRepeatLabel(ev.repeat),
        category: coerceCategory(ev.category, 'personal')
      });
    } else {
      const existing = byId.get(key);
      // Overlay rich metadata (e.g. savedEventsContext after scheduleContext) without overwriting base day
      const merged = { ...existing };
      if (!merged.location && ev.location) merged.location = ev.location;
      if (!merged.notes && ev.notes) merged.notes = ev.notes;
      if (merged.reminderMinutes === undefined || merged.reminderMinutes === null) {
        const rem = coerceNonNegativeInt(ev.reminderMinutes);
        if (rem !== null) merged.reminderMinutes = rem;
      }
      if (!merged.color && VALID_COLORS.includes(ev.color)) merged.color = ev.color;
      if (ev.sourceDay === undefined && Number.isInteger(ev.day) && ev.day >= 0 && ev.day <= 6) {
        merged.day = ev.day;
      }
      byId.set(key, merged);
    }
  }
  return [...byId.values()];
}

function matchesTitleSelector(ev, titleRefs, uniqueEvents) {
  const evTitle = String(ev?.title || '').trim().toLowerCase();
  const evTokens = tokenizeTitle(evTitle);

  for (const ref of titleRefs) {
    const raw = String(ref || '').trim();
    if (!raw) continue;
    if (/^#\d+$/.test(raw)) {
      const resolved = resolveFuzzyEventTarget(raw, uniqueEvents);
      if (resolved && (resolved.id || resolved.eventId) === (ev.id || ev.eventId)) return true;
      continue;
    }
    const q = raw.toLowerCase();
    const qTokens = tokenizeTitle(q);
    if (scoreTitleMatch(q, qTokens, evTitle, null, ev.day) > 0) {
      return true;
    }
  }
  return false;
}

function getSeriesOccurrenceDays(repeatLabel, baseDay) {
  if (repeatLabel === 'Daily') return [0, 1, 2, 3, 4, 5, 6];
  if (repeatLabel === 'Weekdays') return [0, 1, 2, 3, 4];
  return [baseDay];
}

function isSlotAllowedForMove(day, start, dur, repeatLabel, scope, busyIntervals, forbiddenWindows, avoidConflicts) {
  if (start < -0.001 || start > 23.75 + 0.001 || start + dur > 24 + 0.001) return false;
  const checkDays = scope === 'series' ? getSeriesOccurrenceDays(repeatLabel, day) : [day];

  for (const d of checkDays) {
    for (const fw of forbiddenWindows) {
      if (fw.day === d && fw.start < start + dur - 0.001 && fw.end > start + 0.001) {
        return false;
      }
    }
    if (avoidConflicts) {
      for (const b of busyIntervals) {
        if (b.day === d && b.start < start + dur - 0.001 && b.start + b.duration > start + 0.001) {
          return false;
        }
      }
    }
  }
  return true;
}

function findNearestSlotInTiers(day, idealStart, origStart, deltaMinutes, dur, repeatLabel, scope, tiers, busyIntervals, forbiddenWindows, avoidConflicts) {
  for (const [bStart, bEnd] of tiers) {
    const minS = Math.max(0, snap15(bStart));
    const maxS = Math.min(23.75, snap15(bEnd - dur), snap15(24 - dur));
    const candidates = [];
    for (let s = minS; s <= maxS + 0.001; s = snap15(s + 0.25)) {
      if (isSlotAllowedForMove(day, s, dur, repeatLabel, scope, busyIntervals, forbiddenWindows, avoidConflicts)) {
        candidates.push(s);
      }
    }
    if (candidates.length > 0) {
      candidates.sort((a, b) => {
        const distDiff = Math.abs(a - idealStart) - Math.abs(b - idealStart);
        if (Math.abs(distDiff) > 0.001) return distDiff;
        if (deltaMinutes !== 0) {
          const aSame = Math.abs(a - origStart) < 0.001 ? 1 : 0;
          const bSame = Math.abs(b - origStart) < 0.001 ? 1 : 0;
          if (aSame !== bSame) return aSame - bSame;
          const aDir = deltaMinutes > 0 ? (a >= idealStart ? 0 : 1) : (a <= idealStart ? 0 : 1);
          const bDir = deltaMinutes > 0 ? (b >= idealStart ? 0 : 1) : (b <= idealStart ? 0 : 1);
          if (aDir !== bDir) return aDir - bDir;
        }
        return a - b;
      });
      return candidates[0];
    }
  }
  return null;
}

function findFirstSlotInTiers(candidateDays, dur, repeatLabel, scope, tiers, busyIntervals, forbiddenWindows, avoidConflicts) {
  for (const [bStart, bEnd] of tiers) {
    const minS = Math.max(0, snap15(bStart));
    const maxS = Math.min(23.75, snap15(bEnd - dur), snap15(24 - dur));
    for (const d of candidateDays) {
      for (let s = minS; s <= maxS + 0.001; s = snap15(s + 0.25)) {
        if (isSlotAllowedForMove(d, s, dur, repeatLabel, scope, busyIntervals, forbiddenWindows, avoidConflicts)) {
          return { day: d, start: s };
        }
      }
    }
  }
  return null;
}

export function compileRescheduleBulk(spec = {}, allEvents = [], context = {}) {
  const selector = spec?.selector && typeof spec.selector === 'object' ? spec.selector : {};
  const strategy = VALID_STRATEGIES.includes(spec?.strategy) ? spec.strategy : 'move_to_open_slots';
  const deltaMinutes = Number(spec?.deltaMinutes) || 0;
  const startHour = Number.isFinite(Number(context?.startHour)) ? Math.max(0, Math.min(23.75, snap15(Number(context.startHour)))) : 8;
  const endHour = Number.isFinite(Number(context?.endHour)) ? Math.max(startHour + 0.25, Math.min(24, snap15(Number(context.endHour)))) : 20;

  const rawTargetDays = coerceDaysArray(spec?.targetDays);
  const targetDays = rawTargetDays.length ? rawTargetDays : [0, 1, 2, 3, 4, 5, 6];
  const selDays = coerceDaysArray(selector?.days);
  const selTod = coerceTimeOfDay(selector?.timeOfDay);

  let clearWindow = null;
  if (spec?.clearWindow && typeof spec.clearWindow === 'object') {
    const cwDays = coerceDaysArray(spec.clearWindow.days);
    const effectiveDays = cwDays.length ? cwDays : selDays;
    const [todS, todE] = deriveTimeOfDayBounds(selTod);
    const rawS = spec.clearWindow.start !== undefined && spec.clearWindow.start !== null ? Number(spec.clearWindow.start) : todS;
    const rawE = spec.clearWindow.end !== undefined && spec.clearWindow.end !== null ? Number(spec.clearWindow.end) : todE;
    const cwStart = Number.isFinite(rawS) ? Math.max(0, Math.min(24, snap15(rawS))) : null;
    const cwEnd = Number.isFinite(rawE) ? Math.max(0, Math.min(24, snap15(rawE))) : null;
    if (effectiveDays.length > 0 && cwStart !== null && cwEnd !== null && cwEnd > cwStart) {
      clearWindow = { days: effectiveDays, start: cwStart, end: cwEnd };
    }
  } else if (strategy === 'clear_window' && selDays.length > 0) {
    const [cwStart, cwEnd] = deriveTimeOfDayBounds(selTod);
    clearWindow = { days: selDays, start: cwStart, end: cwEnd };
  }

  if (strategy === 'clear_window' && !clearWindow) {
    return {
      updates: [],
      matchedCount: 0,
      movedCount: 0,
      skippedCount: 0,
      compilerNote: 'Compiled reschedule_bulk (clear_window): no target window specified'
    };
  }

  const avoidConflicts = spec?.avoidConflicts !== false;
  const { weekStartPref, weekStartObj } = resolveWeekAnchor(context);

  const uniqueEvents = dedupeUniqueEvents(Array.isArray(allEvents) ? allEvents : []);
  const scheduleCtx = Array.isArray(context?.scheduleContext) ? context.scheduleContext : [];

  // Index scheduleContext occurrences by event id
  const schedOccsById = new Map();
  for (const occ of scheduleCtx) {
    if (!occ || typeof occ !== 'object') continue;
    const occId = occ.eventId || occ.id;
    if (!occId) continue;
    const d = coerceDay(occ.day ?? occ.dayOfWeek);
    if (d === null) continue;
    const s = Number.isFinite(Number(occ.start)) ? Math.max(0, Math.min(23.75, snap15(Number(occ.start)))) : null;
    if (s === null) continue;
    const dur = clampEventDuration(occ.duration);
    const dateIso = parseIsoDate(occ.dateIso) ? occ.dateIso : toIsoDate(getDateForDayInWeek(weekStartObj, d, weekStartPref));
    if (!schedOccsById.has(occId)) schedOccsById.set(occId, []);
    schedOccsById.get(occId).push({ day: d, start: s, duration: dur, dateIso });
  }

  function expandEventCandidateDays(ev) {
    const evId = ev.id || ev.eventId;
    if (evId && schedOccsById.has(evId)) {
      return schedOccsById.get(evId);
    }
    const repeatLabel = normalizeRepeatLabel(ev.repeat);
    const days = getSeriesOccurrenceDays(repeatLabel, ev.day);
    const exdates = Array.isArray(ev.exdates) ? ev.exdates : [];
    const out = [];
    for (const d of days) {
      const dateIso = toIsoDate(getDateForDayInWeek(weekStartObj, d, weekStartPref));
      if (exdates.includes(dateIso)) continue;
      out.push({ day: d, start: ev.start, duration: ev.duration, dateIso });
    }
    return out;
  }

  const selIds = Array.isArray(selector?.ids) ? selector.ids.map(String).filter(Boolean) : [];
  const selTitles = Array.isArray(selector?.titles) ? selector.titles.map(String).filter(Boolean) : [];
  const selCats = Array.isArray(selector?.categories)
    ? selector.categories.map((c) => coerceCategory(c, null)).filter(Boolean)
    : [];

  const matchedIdSet = new Set();
  for (const idRef of selIds) {
    const found = resolveFuzzyEventTarget(idRef, uniqueEvents);
    if (found) matchedIdSet.add(found.id || found.eventId);
  }

  const selectedUnits = [];

  for (const ev of uniqueEvents) {
    const evId = ev.id || ev.eventId;
    const hasIdOrTitleFilter = selIds.length > 0 || selTitles.length > 0;
    const idMatch = selIds.length > 0 && matchedIdSet.has(evId);
    const titleMatch = selTitles.length > 0 && matchesTitleSelector(ev, selTitles, uniqueEvents);
    if (hasIdOrTitleFilter && !idMatch && !titleMatch) continue;

    const evCat = coerceCategory(ev.category, 'personal');
    if (selCats.length > 0 && !selCats.includes(evCat)) continue;

    const repeatLabel = normalizeRepeatLabel(ev.repeat);
    const isRecurring = repeatLabel !== 'Once';
    const isSingleOcc = isRecurring && (
      strategy === 'clear_window'
      || (selDays.length > 0 && (repeatLabel === 'Daily' || repeatLabel === 'Weekdays' || selDays.length === 1))
    );

    const candidateOccs = expandEventCandidateDays(ev);
    let seriesEmitted = false;

    for (const occ of candidateOccs) {
      if (selDays.length > 0 && !selDays.includes(occ.day)) continue;
      if (selTod && !matchesTimeOfDay(occ.start, selTod)) continue;
      if (strategy === 'clear_window' && clearWindow) {
        if (!clearWindow.days.includes(occ.day)) continue;
        if (!(occ.start < clearWindow.end - 0.001 && occ.start + occ.duration > clearWindow.start + 0.001)) {
          continue;
        }
      }

      if (isSingleOcc) {
        selectedUnits.push({
          ev,
          evId,
          repeatLabel,
          scope: 'single-occurrence',
          occurrenceDate: occ.dateIso || toIsoDate(getDateForDayInWeek(weekStartObj, occ.day, weekStartPref)),
          occDay: occ.day,
          occStart: occ.start,
          occDur: clampEventDuration(occ.duration)
        });
      } else if (!seriesEmitted) {
        seriesEmitted = true;
        selectedUnits.push({
          ev,
          evId,
          repeatLabel,
          scope: isRecurring ? 'series' : 'single',
          occurrenceDate: null,
          occDay: isRecurring ? ev.day : occ.day,
          occStart: isRecurring ? ev.start : occ.start,
          occDur: clampEventDuration(isRecurring ? ev.duration : occ.duration)
        });
        break;
      }
    }
  }

  selectedUnits.sort((a, b) => a.occDay - b.occDay || a.occStart - b.occStart || String(a.evId).localeCompare(String(b.evId)));

  // Seed busyIntervals from scheduleContext when non-empty, else fallback to uniqueEvents
  const seriesMovedIds = new Set();
  const singleOccMoved = [];
  for (const u of selectedUnits) {
    if (u.scope === 'single-occurrence') {
      singleOccMoved.push(u);
    } else {
      seriesMovedIds.add(u.evId);
    }
  }

  const busyIntervals = [];
  const dayLoadHours = Array(7).fill(0);

  const pushBusyIfNotMoved = (bId, bDay, bStart, bDur) => {
    if (bDay === null || !Number.isFinite(bStart) || !Number.isFinite(bDur) || bDur <= 0) return;
    if (bId && seriesMovedIds.has(bId)) return;
    const excludedSingle = singleOccMoved.some(
      (u) => u.evId === bId && u.occDay === bDay && Math.abs(u.occStart - bStart) < 0.001
    );
    if (excludedSingle) return;
    busyIntervals.push({ id: bId, day: bDay, start: bStart, duration: bDur });
    dayLoadHours[bDay] += bDur;
  };

  if (scheduleCtx.length > 0) {
    for (const occ of scheduleCtx) {
      if (!occ || typeof occ !== 'object') continue;
      const bId = occ.eventId || occ.id;
      const bDay = coerceDay(occ.day ?? occ.dayOfWeek);
      const bStart = Number(occ.start);
      const bDur = clampEventDuration(occ.duration);
      pushBusyIfNotMoved(bId, bDay, bStart, bDur);
    }
  } else {
    for (const ev of uniqueEvents) {
      const bId = ev.id || ev.eventId;
      const occs = expandEventCandidateDays(ev);
      for (const occ of occs) {
        pushBusyIfNotMoved(bId, occ.day, occ.start, occ.duration);
      }
    }
  }

  const forbiddenWindows = [];
  if (strategy === 'clear_window' && clearWindow) {
    for (const d of clearWindow.days) {
      forbiddenWindows.push({ day: d, start: clearWindow.start, end: clearWindow.end });
    }
  }

  const [specTWStart, specTWEnd] = normalizeWindowBounds(spec?.targetWindow, startHour, endHour);
  const hasExplicitTargetWin = Array.isArray(spec?.targetWindow) && spec.targetWindow.length >= 2;

  const updates = [];

  for (const unit of selectedUnits) {
    const dur = Math.max(0.25, Math.min(24, snap15(unit.occDur)));
    let nextDay = null;
    let nextStart = null;

    if (strategy === 'shift_delta') {
      const idealStart = Math.max(0, Math.min(24 - dur, snap15(unit.occStart + deltaMinutes / 60)));
      if (isSlotAllowedForMove(unit.occDay, idealStart, dur, unit.repeatLabel, unit.scope, busyIntervals, forbiddenWindows, avoidConflicts)) {
        nextDay = unit.occDay;
        nextStart = idealStart;
      } else {
        const shiftTiers = [
          hasExplicitTargetWin ? [specTWStart, specTWEnd] : [startHour, endHour],
          [Math.min(7, startHour), Math.max(22, endHour)],
          [0, 24]
        ];
        const candidateStart = findNearestSlotInTiers(
          unit.occDay,
          idealStart,
          unit.occStart,
          deltaMinutes,
          dur,
          unit.repeatLabel,
          unit.scope,
          shiftTiers,
          busyIntervals,
          forbiddenWindows,
          avoidConflicts
        );
        if (candidateStart !== null) {
          nextDay = unit.occDay;
          nextStart = candidateStart;
        }
      }
    } else if (strategy === 'pack_morning') {
      const defaultMorningEnd = 12;
      const defaultMorningStart = Math.min(startHour, 8);
      const t1 = hasExplicitTargetWin
        ? [specTWStart, specTWEnd]
        : [defaultMorningStart, defaultMorningEnd];
      const tiers = [t1, [7, 13], [startHour, endHour], [0, 24]];
      const orderedDays = targetDays.includes(unit.occDay)
        ? [unit.occDay, ...targetDays.filter((d) => d !== unit.occDay).sort((a, b) => dayLoadHours[a] - dayLoadHours[b])]
        : [...targetDays].sort((a, b) => dayLoadHours[a] - dayLoadHours[b]);
      const found = findFirstSlotInTiers(orderedDays, dur, unit.repeatLabel, unit.scope, tiers, busyIntervals, forbiddenWindows, avoidConflicts);
      if (found) {
        nextDay = found.day;
        nextStart = found.start;
      }
    } else if (strategy === 'pack_afternoon') {
      const t1 = hasExplicitTargetWin
        ? [specTWStart, specTWEnd]
        : [12, Math.max(endHour, 17)];
      const tiers = [t1, [12, 19], [startHour, endHour], [0, 24]];
      const orderedDays = targetDays.includes(unit.occDay)
        ? [unit.occDay, ...targetDays.filter((d) => d !== unit.occDay).sort((a, b) => dayLoadHours[a] - dayLoadHours[b])]
        : [...targetDays].sort((a, b) => dayLoadHours[a] - dayLoadHours[b]);
      const found = findFirstSlotInTiers(orderedDays, dur, unit.repeatLabel, unit.scope, tiers, busyIntervals, forbiddenWindows, avoidConflicts);
      if (found) {
        nextDay = found.day;
        nextStart = found.start;
      }
    } else {
      // move_to_open_slots | clear_window
      const t1 = hasExplicitTargetWin ? [specTWStart, specTWEnd] : [startHour, endHour];
      const tiers = [t1, [Math.min(7, startHour), Math.max(22, endHour)], [0, 24]];
      const originalOrder = new Map(targetDays.map((d, idx) => [d, idx]));
      const balancedDays = [...targetDays].sort((a, b) => {
        const loadDiff = dayLoadHours[a] - dayLoadHours[b];
        if (Math.abs(loadDiff) > 0.001) return loadDiff;
        return originalOrder.get(a) - originalOrder.get(b);
      });
      const found = findFirstSlotInTiers(balancedDays, dur, unit.repeatLabel, unit.scope, tiers, busyIntervals, forbiddenWindows, avoidConflicts);
      if (found) {
        nextDay = found.day;
        nextStart = found.start;
      }
    }

    if (nextDay === null || nextStart === null) {
      // Unplaceable across all tiers: skip without emitting overlapping move
      continue;
    }

    // Lock placed slot immediately before solving next item
    const lockDays = unit.scope === 'series' ? getSeriesOccurrenceDays(unit.repeatLabel, nextDay) : [nextDay];
    for (const ld of lockDays) {
      busyIntervals.push({ id: unit.evId, day: ld, start: nextStart, duration: dur });
      dayLoadHours[ld] += dur;
    }

    if (nextDay !== unit.occDay || Math.abs(nextStart - unit.occStart) >= 0.001) {
      const ev = unit.ev;
      const evCat = coerceCategory(ev.category, 'personal');
      const evColor = VALID_COLORS.includes(ev.color) ? ev.color : (CATEGORY_TO_COLOR[evCat] || 'mint');
      updates.push({
        targetId: unit.evId,
        targetTitle: ev.title,
        scope: unit.scope,
        occurrenceDate: unit.occurrenceDate,
        before: {
          day: unit.occDay,
          start: unit.occStart,
          duration: dur,
          title: ev.title,
          repeat: unit.repeatLabel,
          category: evCat,
          color: evColor,
          location: String(ev.location || ''),
          notes: String(ev.notes || ''),
          reminderMinutes: coerceNonNegativeInt(ev.reminderMinutes)
        },
        changes: {
          day: nextDay,
          start: nextStart
        }
      });
    }
  }

  return {
    updates,
    matchedCount: selectedUnits.length,
    movedCount: updates.length,
    skippedCount: selectedUnits.length - updates.length,
    compilerNote: `Compiled reschedule_bulk (${strategy}): matched ${selectedUnits.length}, moved ${updates.length} conflict-free`
  };
}
