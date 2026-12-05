/* ==========================================================================
   Smart Week Planner — Pure Date, Recurrence, Conflict & Slot Engine
   ========================================================================== */

export const VALID_REPEATS = ['Once', 'Weekly', 'Biweekly', 'Weekdays', 'Daily'];
export const VALID_COLORS = ['mint', 'peach', 'lilac', 'blue', 'rose', 'slate'];

export const COLOR_TO_CATEGORY = {
  mint: 'study',
  peach: 'work',
  lilac: 'classes',
  blue: 'exercise',
  rose: 'appointments',
  slate: 'personal'
};

export const CATEGORY_TO_COLOR = {
  classes: 'lilac',
  study: 'mint',
  work: 'peach',
  exercise: 'blue',
  appointments: 'rose',
  personal: 'slate'
};

export function snap15(hoursFloat) {
  return Math.round(Number(hoursFloat) * 4) / 4;
}

export function isValidIsoDate(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

export function toIsoDate(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function parseIsoDate(isoStr) {
  if (!isValidIsoDate(isoStr)) return null;
  const [y, m, d] = isoStr.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function addDaysIso(isoStr, deltaDays) {
  const [y, m, d] = isoStr.split('-').map(Number);
  const utc = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return utc.toISOString().slice(0, 10);
}

export function diffDaysIso(isoA, isoB) {
  const [ya, ma, da] = isoA.split('-').map(Number);
  const [yb, mb, db] = isoB.split('-').map(Number);
  const utcA = Date.UTC(ya, ma - 1, da);
  const utcB = Date.UTC(yb, mb - 1, db);
  return Math.round((utcB - utcA) / 86400000);
}

export function getMondayIndex(date) {
  return (date.getDay() + 6) % 7; // Mon=0 .. Sun=6
}

export function getStartOfWeek(date, weekStartPref = 'mon') {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  if (weekStartPref === 'sun') {
    d.setDate(d.getDate() - d.getDay());
  } else {
    d.setDate(d.getDate() - getMondayIndex(d));
  }
  return d;
}

export function getDisplayDayOrder(weekStartPref = 'mon') {
  return weekStartPref === 'sun' ? [6, 0, 1, 2, 3, 4, 5] : [0, 1, 2, 3, 4, 5, 6];
}

export function getDateForDayInWeek(weekStartDate, dayIndex, weekStartPref = 'mon') {
  const order = getDisplayDayOrder(weekStartPref);
  const offset = order.indexOf(dayIndex);
  const d = new Date(weekStartDate.getFullYear(), weekStartDate.getMonth(), weekStartDate.getDate());
  d.setDate(d.getDate() + (offset >= 0 ? offset : dayIndex));
  return d;
}

export function normalizeRepeatLabel(repeat) {
  const raw = String(repeat || 'Once').trim().toLowerCase();
  if (raw === 'weekly') return 'Weekly';
  if (raw === 'biweekly') return 'Biweekly';
  if (raw === 'weekdays') return 'Weekdays';
  if (raw === 'daily') return 'Daily';
  return 'Once';
}

export function normalizeEventRecord(ev, index = 0, fallbackWeekStart = new Date(), weekStartPref = 'mon') {
  const id = String(ev?.id || `ev-migrated-${index}-${Date.now()}`);
  const repeat = normalizeRepeatLabel(ev?.repeat);
  const day = Number.isInteger(ev?.day) ? Math.max(0, Math.min(6, ev.day)) : 0;
  const start = Number.isFinite(Number(ev?.start)) ? Math.max(0, Math.min(23.75, snap15(Number(ev.start)))) : 9;
  const duration = Number.isFinite(Number(ev?.duration)) && Number(ev.duration) > 0
    ? Math.max(0.25, Math.min(24 - start, snap15(Number(ev.duration))))
    : 1;
  const color = VALID_COLORS.includes(ev?.color)
    ? ev.color
    : (CATEGORY_TO_COLOR[ev?.category] || 'mint');
  const category = CATEGORY_TO_COLOR[ev?.category]
    ? ev.category
    : (COLOR_TO_CATEGORY[color] || 'personal');

  const weekStartObj = getStartOfWeek(fallbackWeekStart, weekStartPref);
  const fallbackIso = toIsoDate(getDateForDayInWeek(weekStartObj, day, weekStartPref));
  const hasExplicitStart = isValidIsoDate(ev?.startDate);
  const startDate = hasExplicitStart ? ev.startDate : fallbackIso;

  // Preserve open past/future visibility for legacy Weekly/Weekdays/Daily unless boundedStart is true
  const boundedStart = typeof ev?.boundedStart === 'boolean'
    ? ev.boundedStart
    : (repeat === 'Once' || (repeat === 'Biweekly' && hasExplicitStart));

  const endDate = isValidIsoDate(ev?.endDate) ? ev.endDate : null;
  const exdates = Array.isArray(ev?.exdates)
    ? [...new Set(ev.exdates.filter(isValidIsoDate))]
    : [];

  const remRaw = ev?.reminderMinutes;
  const reminderMinutes = remRaw !== null && remRaw !== undefined && remRaw !== '' && Number.isFinite(Number(remRaw))
    ? Math.max(0, Math.round(Number(remRaw)))
    : null;

  return {
    id,
    uid: String(ev?.uid || `${id}@smartweekplanner`),
    title: String(ev?.title || 'Untitled event'),
    day,
    start,
    duration,
    color,
    category,
    repeat,
    startDate,
    boundedStart,
    endDate,
    exdates,
    location: String(ev?.location || ''),
    notes: String(ev?.notes || ''),
    reminderMinutes
  };
}

export function doesEventOccurOnDate(ev, dateOrIso) {
  const dateObj = typeof dateOrIso === 'string' ? parseIsoDate(dateOrIso) : dateOrIso;
  if (!dateObj) return false;
  const dateIso = typeof dateOrIso === 'string' ? dateOrIso : toIsoDate(dateObj);
  const dayIdx = getMondayIndex(dateObj);

  if (Array.isArray(ev.exdates) && ev.exdates.includes(dateIso)) {
    return false;
  }
  if (isValidIsoDate(ev.endDate) && dateIso > ev.endDate) {
    return false;
  }

  const repeat = normalizeRepeatLabel(ev.repeat);
  const anchorIso = isValidIsoDate(ev.startDate) ? ev.startDate : null;

  if (repeat === 'Once') {
    if (!anchorIso) return dayIdx === ev.day;
    return dateIso === anchorIso;
  }

  if (ev.boundedStart && anchorIso && dateIso < anchorIso) {
    return false;
  }

  if (repeat === 'Daily') {
    return true;
  }
  if (repeat === 'Weekdays') {
    return dayIdx >= 0 && dayIdx <= 4;
  }
  if (repeat === 'Weekly') {
    return dayIdx === ev.day;
  }
  if (repeat === 'Biweekly') {
    if (dayIdx !== ev.day) return false;
    if (!anchorIso) return true;
    const diffDays = diffDaysIso(anchorIso, dateIso);
    const diffWeeks = Math.floor(diffDays / 7);
    return ((diffWeeks % 2) + 2) % 2 === 0;
  }

  return dayIdx === ev.day;
}

export function expandEventsForWeek(events, weekStartDate, weekStartPref = 'mon') {
  const weekStartObj = getStartOfWeek(weekStartDate, weekStartPref);
  const order = getDisplayDayOrder(weekStartPref);
  const occurrences = [];

  for (let offset = 0; offset < 7; offset++) {
    const dateObj = new Date(weekStartObj.getFullYear(), weekStartObj.getMonth(), weekStartObj.getDate() + offset);
    const dateIso = toIsoDate(dateObj);
    const dayIndex = order[offset] ?? getMondayIndex(dateObj);

    for (const ev of events) {
      if (doesEventOccurOnDate(ev, dateObj)) {
        occurrences.push({
          ...ev,
          eventId: ev.id,
          sourceDay: ev.day,
          day: dayIndex,
          dateIso,
          occurrenceKey: `${ev.id}::${dateIso}`,
          isRecurring: ev.repeat !== 'Once'
        });
      }
    }
  }

  return occurrences;
}

export function detectConflicts(weekOccurrences, candidate, ignoreEventId = null) {
  if (!candidate || candidate.start === null || candidate.start === undefined) return [];
  const dur = Number.isFinite(Number(candidate.duration)) && Number(candidate.duration) > 0
    ? Number(candidate.duration)
    : ((candidate.durationMinutes || 60) / 60);
  const cStart = Number(candidate.start);
  const cEnd = cStart + dur;

  const days = Array.isArray(candidate.days) && candidate.days.length
    ? candidate.days
    : (Number.isInteger(candidate.day) ? [candidate.day] : []);

  const matches = [];
  for (const occ of weekOccurrences) {
    const occId = occ.eventId || occ.id;
    if (ignoreEventId && occId === ignoreEventId) continue;

    const sameTarget = candidate.dateIso
      ? occ.dateIso === candidate.dateIso
      : days.includes(occ.day);
    if (!sameTarget) continue;

    if (occ.start < cEnd - 0.001 && occ.start + occ.duration > cStart + 0.001) {
      matches.push(occ);
    }
  }
  return matches;
}

export function findOpenSlots(weekOccurrences, options = {}) {
  const {
    weekStartPref = 'mon',
    weekStartDate = null,
    preferredDays = null,
    startHour = 8,
    endHour = 20,
    durationHours = 1,
    maxResults = 4,
    excludeSlot = null
  } = options;

  const dur = Math.max(0.25, snap15(durationHours));
  const step = 0.25;
  const order = getDisplayDayOrder(weekStartPref);
  const candidateDays = Array.isArray(preferredDays) && preferredDays.length
    ? order.filter((d) => preferredDays.includes(d))
    : order;

  // Prefer weekdays first when no explicit preferredDays was passed
  const sortedDays = Array.isArray(preferredDays) && preferredDays.length
    ? candidateDays
    : [...candidateDays].sort((a, b) => (a < 5 ? 0 : 1) - (b < 5 ? 0 : 1));

  const results = [];

  for (const dayIdx of sortedDays) {
    const dayBusy = weekOccurrences
      .filter((o) => o.day === dayIdx)
      .map((o) => [o.start, o.start + o.duration])
      .sort((a, b) => a[0] - b[0]);

    const dateIso = weekStartDate
      ? toIsoDate(getDateForDayInWeek(getStartOfWeek(weekStartDate, weekStartPref), dayIdx, weekStartPref))
      : null;

    for (let t = startHour; t + dur <= endHour + 0.001; ) {
      const slotStart = snap15(t);
      const slotEnd = snap15(slotStart + dur);

      if (excludeSlot && excludeSlot.day === dayIdx && Math.abs(excludeSlot.start - slotStart) < 0.001) {
        t += step;
        continue;
      }

      const conflict = dayBusy.find(([bs, be]) => bs < slotEnd - 0.001 && be > slotStart + 0.001);
      if (!conflict) {
        results.push({
          day: dayIdx,
          dateIso,
          start: slotStart,
          duration: dur
        });
        // Jump ahead by at least 1 hour (or duration) within the same day so suggestions stay diverse
        t = snap15(slotStart + Math.max(1, dur));
        if (results.length >= maxResults * 3) break;
      } else {
        t = snap15(Math.max(slotStart + step, conflict[1]));
      }
    }
  }

  // Score nicely: prefer whole hours / half hours and daytime (9..18)
  return results
    .sort((a, b) => {
      const aPreferredIdx = Array.isArray(preferredDays) && preferredDays.length ? preferredDays.indexOf(a.day) : (a.day < 5 ? 0 : 1);
      const bPreferredIdx = Array.isArray(preferredDays) && preferredDays.length ? preferredDays.indexOf(b.day) : (b.day < 5 ? 0 : 1);
      if (aPreferredIdx !== bPreferredIdx) return aPreferredIdx - bPreferredIdx;

      const aPenalty = (a.start % 0.5 === 0 ? 0 : 2) + (a.start >= 9 && a.start <= 18 ? 0 : 1);
      const bPenalty = (b.start % 0.5 === 0 ? 0 : 2) + (b.start >= 9 && b.start <= 18 ? 0 : 1);
      if (aPenalty !== bPenalty) return aPenalty - bPenalty;
      return a.start - b.start;
    })
    .slice(0, maxResults);
}
