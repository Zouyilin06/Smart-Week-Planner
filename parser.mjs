import { findOpenSlots, getMondayIndex, parseIsoDate, snap15, toIsoDate } from './calendar-engine.mjs';

const DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const SHORT_DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const NUMBER_WORDS = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8,
  nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14,
  fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20,
  half: 0.5
};

function numberValue(value) {
  const normalized = String(value).toLowerCase();
  return NUMBER_WORDS[normalized] ?? Number(normalized);
}

function parseClock(hourText, minuteText = '0', meridiem = '') {
  let hour = numberValue(hourText);
  const minute = Number(minuteText || 0);
  if (!Number.isFinite(hour) || !Number.isFinite(minute) || hour > 23 || minute > 59) return null;
  const period = String(meridiem || '').toLowerCase();
  if (period === 'pm' && hour < 12) hour += 12;
  if (period === 'am' && hour === 12) hour = 0;
  if (!period && hour >= 1 && hour <= 7) hour += 12;
  return hour * 60 + minute;
}

function formatClock(totalMinutes) {
  if (totalMinutes === null || totalMinutes === undefined) return null;
  const value = ((totalMinutes % 1440) + 1440) % 1440;
  return `${String(Math.floor(value / 60)).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`;
}

function fmtHourHuman(hourFloat) {
  const mins = Math.round(Number(hourFloat) * 60);
  const hr24 = Math.floor(mins / 60) % 24;
  const min = mins % 60;
  const suffix = hr24 >= 12 ? 'PM' : 'AM';
  const hr12 = hr24 % 12 === 0 ? 12 : hr24 % 12;
  return `${hr12}:${String(min).padStart(2, '0')} ${suffix}`;
}

function extractTimeRange(text) {
  const range = text.match(/\b(?:from\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*(?:-|–|—|to|until)\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b/i);
  if (range) {
    const startPeriod = range[3] || range[6] || '';
    const endPeriod = range[6] || range[3] || '';
    return {
      start: parseClock(range[1], range[2], startPeriod),
      end: parseClock(range[4], range[5], endPeriod),
      match: range[0]
    };
  }
  const single =
    text.match(/\b(?:at|around|by|from|starting\s+at|start\s+at)?\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i)
    || text.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/)
    || text.match(/\b(?:at|around|to)\s+(\d{1,2})(?::(\d{2}))?\b/i);
  return single
    ? { start: parseClock(single[1], single[2], single[3] || ''), end: null, match: single[0] }
    : { start: null, end: null, match: '' };
}

function extractDuration(text) {
  const match = text.match(/\b(one|two|three|four|five|six|seven|eight|nine|ten|half|\d+(?:\.\d+)?)\s*(hours?|hrs?|h|minutes?|mins?|m)\b/i);
  if (!match) return null;
  const amount = numberValue(match[1]);
  return /hour|hr|\bh$/i.test(match[2]) ? Math.round(amount * 60) : Math.round(amount);
}

function extractRecurrence(text, dayOfWeek) {
  const lower = text.toLowerCase();
  if (/every\s+other\s+week|every\s+2\s+weeks|biweekly|fortnightly/.test(lower)) return 'biweekly';
  if (/every\s+weekday|weekdays/.test(lower)) return 'weekdays';
  if (/every\s+day|daily/.test(lower)) return 'daily';
  if (/every\s+week|weekly|each\s+week/.test(lower) || (dayOfWeek !== null && /\b(?:every|each|recurring|repeat)\b/.test(lower))) return 'weekly';
  return 'once';
}

function extractDays(text, now = new Date()) {
  const lower = text.toLowerCase();
  const days = [];
  DAYS.forEach((day, index) => {
    if (new RegExp(`\\b${day}\\b`, 'i').test(lower) || new RegExp(`\\b${SHORT_DAYS[index]}\\b`, 'i').test(lower)) {
      days.push(index);
    }
  });
  if (/\b(?:weekdays|every weekday)\b/i.test(lower)) days.push(0, 1, 2, 3, 4);
  if (/\btoday\b/i.test(lower)) days.push(getMondayIndex(now));
  if (/\btomorrow\b/i.test(lower)) days.push((getMondayIndex(now) + 1) % 7);
  return [...new Set(days)];
}

function extractReminder(text) {
  const lower = text.toLowerCase();
  const match = lower.match(/(?:remind(?:er)?|notification|alert)(?:\s+me)?\s*(?:about\s+it\s*)?(\d+)\s*(minute|minutes|min|mins|m|hour|hours|hr|hrs|h|day|days)\s*(?:before)?/);
  if (!match) {
    if (/(?:remind(?:er)?|notification|alert)\s*(?:at\s+start|on\s+time)/i.test(lower)) return 0;
    return null;
  }
  const amount = Number(match[1]);
  if (/hour|hr|\bh$/i.test(match[2])) return amount * 60;
  if (/day/i.test(match[2])) return amount * 1440;
  return amount;
}

function inferCategory(lower) {
  if (/basketball|gym|workout|exercise|run|sport|football|swim|yoga|cardio/.test(lower)) return 'exercise';
  if (/class|lecture|lab|lesson|seminar|tutorial/.test(lower)) return 'classes';
  if (/study|homework|revision|exam|focus|reading|prep/.test(lower)) return 'study';
  if (/work|meeting|shift|standup|project|sync/.test(lower)) return 'work';
  if (/doctor|dentist|appointment|clinic|checkup/.test(lower)) return 'appointments';
  return 'personal';
}

function resolveStartDate(text, now = new Date(), dayIndexes = []) {
  const lower = text.toLowerCase();
  const explicitIso = text.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (explicitIso) return explicitIso[1];
  if (/\btomorrow\b/.test(lower)) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    return toIsoDate(d);
  }
  if (/\btoday\b/.test(lower)) {
    return toIsoDate(now);
  }
  if (dayIndexes.length === 1) {
    const todayIdx = getMondayIndex(now);
    let delta = dayIndexes[0] - todayIdx;
    if (/\bnext\s+(?:week|mon|tue|wed|thu|fri|sat|sun)/i.test(lower) && delta <= 0) {
      delta += 7;
    } else if (delta < 0 && /\bnext\b/i.test(lower)) {
      delta += 7;
    }
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + delta);
    return toIsoDate(d);
  }
  return null;
}

function stripEventTitle(text) {
  return text
    .replace(/(?:with\s+(?:a\s+)?)?(?:remind(?:er)?|notification|alert)(?:\s+me)?(?:\s+about\s+it)?\s*(?:\d+\s*(?:minutes?|mins?|m|hours?|hrs?|h|days?)\s*(?:before)?|at\s+start|on\s+time)/gi, '')
    .replace(/\b\d{4}-\d{2}-\d{2}\b/g, '')
    .replace(/\b(?:from\s+)?\d{1,2}(?::\d{2})?\s*(?:am|pm)?\s*(?:-|–|—|to|until)\s*\d{1,2}(?::\d{2})?\s*(?:am|pm)?\b/gi, '')
    .replace(/\b(?:at|around|by|from|starting\s+at|start\s+at)?\s*\d{1,2}(?::\d{2})?\s*(?:am|pm)\b/gi, '')
    .replace(/\b([01]?\d|2[0-3]):[0-5]\d\b/g, '')
    .replace(/\b(?:one|two|three|four|five|six|seven|eight|nine|ten|half|\d+(?:\.\d+)?)\s*(?:hours?|hrs?|h|minutes?|mins?|m)\b/gi, '')
    .replace(/\b(?:add|create|schedule|book|find|auto[-\s]?schedule|fit|slot|block|every|each|week|weekly|weekday|weekdays|other|biweekly|daily|fortnightly|tomorrow|today|next|this|at|around|from|until|to|for|on|and|a|an|the|my|please|starting|start|remind|me|about|before|after|when|open|free|window)\b/gi, '')
    .replace(new RegExp(`\\b(?:${DAYS.join('|')}|${SHORT_DAYS.join('|')})\\b`, 'gi'), '')
    .replace(/[^a-zA-Z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseNaturalLanguage(input, nowInput = new Date()) {
  const now = typeof nowInput === 'string' ? (parseIsoDate(nowInput) || new Date()) : nowInput;
  const original = String(input || '').trim();
  const text = original.replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim();
  const lower = text.toLowerCase();
  const dayIndexes = extractDays(text, now);
  const dayOfWeek = dayIndexes.length === 1 ? dayIndexes[0] : null;
  const times = extractTimeRange(text);
  const duration = extractDuration(text);
  const rangeDuration = times.start !== null && times.end !== null ? (times.end - times.start + 1440) % 1440 : null;
  const durationMinutes = rangeDuration ?? duration;
  const recurrence = extractRecurrence(text, dayOfWeek);
  const reminders = extractReminder(text);
  const category = inferCategory(lower);
  const title = stripEventTitle(text);
  const issues = [];
  if (!title) issues.push('title');
  if (times.start === null) issues.push('start time');
  if (!dayIndexes.length) issues.push('day or date');
  if (dayIndexes.length > 1 && recurrence === 'once') issues.push('whether this applies to all listed days');
  if (durationMinutes === null) issues.push('duration or end time');
  const startDate = resolveStartDate(text, now, dayIndexes);

  return {
    title: title || 'New event',
    dayOfWeek,
    date: startDate,
    startTime: formatClock(times.start),
    endTime: formatClock(times.end ?? (times.start !== null && durationMinutes !== null ? times.start + durationMinutes : null)),
    durationMinutes,
    recurrence,
    recurrenceDays: dayIndexes,
    startDate,
    endDate: null,
    location: null,
    notes: null,
    category,
    reminderMinutes: reminders,
    clarificationNeeded: issues.length > 0,
    clarificationQuestion: issues.length ? `Please specify the ${issues.slice(0, 2).join(' and ')}.` : null,
    issues
  };
}

function findBestScheduleMatches(queryText, scheduleContext = [], preferredSourceDay = null) {
  const q = String(queryText || '').trim().toLowerCase();
  if (!q || !scheduleContext.length) return [];

  const words = q.split(/\s+/).filter((w) => w.length > 1);
  const scored = [];
  for (const ev of scheduleContext) {
    const title = String(ev.title || '').toLowerCase();
    let score = 0;
    if (title === q) score += 100;
    else if (title.includes(q)) score += 60;
    else if (q.includes(title) && title.length > 2) score += 45;
    else {
      const hits = words.filter((w) => title.includes(w)).length;
      if (hits > 0) score += hits * 20;
    }
    if (score > 0 && preferredSourceDay !== null && ev.day === preferredSourceDay) {
      score += 35;
    }
    if (score > 0) scored.push({ ev, score });
  }

  return scored
    .sort((a, b) => b.score - a.score)
    .map((x) => x.ev);
}

function handleQueryIntent(text, now, context) {
  const lower = text.toLowerCase();
  const schedule = Array.isArray(context.scheduleContext) ? context.scheduleContext : [];
  const startHour = Number(context.startHour) || 8;
  const endHour = Number(context.endHour) || 20;
  const days = extractDays(text, now);
  const wantsFree = /\b(?:free|open|available|gap|gaps|window|windows)\b/i.test(lower);

  if (wantsFree) {
    const durMins = extractDuration(text) || 60;
    const slots = findOpenSlots(schedule, {
      preferredDays: days.length ? days : null,
      startHour,
      endHour,
      durationHours: durMins / 60,
      maxResults: 3
    });
    const answer = slots.length
      ? `Open ${durMins}-minute windows: ${slots.map((s) => `${SHORT_DAYS[s.day].toUpperCase()} ${fmtHourHuman(s.start)} – ${fmtHourHuman(s.start + s.duration)}`).join(', ')}.`
      : `No open ${durMins}-minute windows found between ${fmtHourHuman(startHour)} and ${fmtHourHuman(endHour)}.`;
    return {
      intent: 'query',
      queryType: 'free-slots',
      answer,
      suggestedSlots: slots,
      matchedEvents: [],
      event: parseNaturalLanguage(text, now)
    };
  }

  const matched = days.length
    ? schedule.filter((ev) => days.includes(ev.day)).sort((a, b) => a.start - b.start)
    : [...schedule].sort((a, b) => a.day - b.day || a.start - b.start);

  const scopeLabel = days.length === 1 ? DAYS[days[0]][0].toUpperCase() + DAYS[days[0]].slice(1) : 'this week';
  if (!matched.length) {
    return {
      intent: 'query',
      queryType: 'agenda',
      answer: `Nothing scheduled on ${scopeLabel}.`,
      suggestedSlots: [],
      matchedEvents: [],
      event: parseNaturalLanguage(text, now)
    };
  }

  const totalHrs = matched.reduce((s, e) => s + Number(e.duration || 1), 0);
  const itemsText = matched.slice(0, 6).map((e) =>
    `${e.title} (${SHORT_DAYS[e.day].toUpperCase()} ${fmtHourHuman(e.start)})`
  ).join(', ');

  return {
    intent: 'query',
    queryType: 'agenda',
    answer: `For ${scopeLabel}, you have ${matched.length} ${matched.length === 1 ? 'event' : 'events'} (${totalHrs.toFixed(1).replace(/\.0$/, '')}h): ${itemsText}.`,
    suggestedSlots: [],
    matchedEvents: matched,
    event: parseNaturalLanguage(text, now)
  };
}

function handleUpdateIntent(text, now, context) {
  const schedule = Array.isArray(context.scheduleContext) ? context.scheduleContext : [];
  const lower = text.toLowerCase();

  // Split around " to " or relative shift phrases
  const toMatch = text.match(/^(.*?)\s+\bto\b\s+(.+)$/i);
  const shiftMatch =
    text.match(/^(.*?)\s+\b(?:by\s+)?(\d+(?:\.\d+)?)\s*(hours?|hrs?|h|minutes?|mins?|m)\s+(later|earlier|back|forward)\b/i)
    || text.match(/^(.*?)\s+\b(back|forward|later|earlier)\s+(?:by\s+)?(\d+(?:\.\d+)?)\s*(hours?|hrs?|h|minutes?|mins?|m)\b/i);

  let targetPart = text.replace(/^(?:(?:please|can you|could you)\s+)*(?:move|reschedule|shift|push|delay|pull|bring|change|extend|shorten|rename)\s+/i, '');
  let destPart = '';
  let shiftDirWord = '';
  let shiftAmountStr = '';
  let shiftUnitStr = '';

  if (shiftMatch) {
    targetPart = shiftMatch[1].replace(/^(?:(?:please|can you|could you)\s+)*(?:move|reschedule|shift|push|delay|pull|bring|change|extend|shorten)\s+/i, '');
    if (/^(?:back|forward|later|earlier)$/i.test(shiftMatch[2])) {
      shiftDirWord = shiftMatch[2];
      shiftAmountStr = shiftMatch[3];
      shiftUnitStr = shiftMatch[4];
    } else {
      shiftAmountStr = shiftMatch[2];
      shiftUnitStr = shiftMatch[3];
      shiftDirWord = shiftMatch[4];
    }
    destPart = '';
  } else if (toMatch) {
    targetPart = toMatch[1].replace(/^(?:(?:please|can you|could you)\s+)*(?:move|reschedule|shift|push|delay|pull|bring|change|extend|shorten|rename)\s+/i, '');
    destPart = toMatch[2];
  }

  const sourceDays = extractDays(targetPart, now);
  const cleanTargetQuery = targetPart
    .replace(/\b(?:back|forward|later|earlier|on|at)\b/gi, ' ')
    .replace(new RegExp(`\\b(?:${DAYS.join('|')}|${SHORT_DAYS.join('|')})\\b`, 'gi'), ' ')
    .replace(/\b\d{1,2}(?::\d{2})?\s*(?:am|pm)?\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const matches = findBestScheduleMatches(cleanTargetQuery, schedule, sourceDays.length === 1 ? sourceDays[0] : null);
  const target = matches[0] || null;

  if (!target) {
    return {
      intent: 'update',
      update: null,
      clarificationNeeded: true,
      clarificationQuestion: `Which scheduled event would you like to update? Couldn't find a match for "${cleanTargetQuery || targetPart}".`,
      event: parseNaturalLanguage(text, now)
    };
  }

  const changes = {};
  if (shiftMatch) {
    const rawAmt = Number(shiftAmountStr) * (/hour|hr|^h$/i.test(shiftUnitStr) ? 1 : 1 / 60);
    const dir = /earlier|forward/i.test(shiftDirWord) ? -1 : 1;
    changes.start = Math.max(0, Math.min(23.5, snap15(target.start + dir * rawAmt)));
  }

  if (/\b(?:extend|shorten)\b/i.test(lower) && !shiftMatch) {
    const newDur = extractDuration(destPart || text);
    if (newDur) changes.duration = Math.max(0.25, snap15(newDur / 60));
  } else if (/\brename\b/i.test(lower) && destPart) {
    changes.title = destPart.replace(/^["“]|["”]$/g, '').trim();
  }

  if (destPart) {
    const destDays = extractDays(destPart, now);
    if (destDays.length) changes.day = destDays[0];
    const destTime = extractTimeRange(destPart);
    if (destTime.start !== null) changes.start = snap15(destTime.start / 60);
    const destDur = extractDuration(destPart);
    if (destDur) changes.duration = Math.max(0.25, snap15(destDur / 60));
  }

  const hasChanges = Object.keys(changes).length > 0;
  return {
    intent: 'update',
    update: {
      targetId: target.id,
      targetTitle: target.title,
      scope: target.repeat && target.repeat !== 'Once' ? 'series' : 'single',
      before: {
        day: target.day,
        start: target.start,
        duration: target.duration,
        title: target.title,
        repeat: target.repeat || 'Once'
      },
      changes
    },
    clarificationNeeded: !hasChanges,
    clarificationQuestion: hasChanges ? null : `What new day or time should I move "${target.title}" to?`,
    event: {
      ...parseNaturalLanguage(text, now),
      title: changes.title || target.title,
      dayOfWeek: changes.day ?? target.day,
      recurrenceDays: [changes.day ?? target.day],
      startTime: formatClock(Math.round((changes.start ?? target.start) * 60)),
      durationMinutes: Math.round((changes.duration ?? target.duration) * 60),
      clarificationNeeded: !hasChanges
    }
  };
}

function handleAutofindIntent(text, now, context) {
  const schedule = Array.isArray(context.scheduleContext) ? context.scheduleContext : [];
  const startHour = Number(context.startHour) || 8;
  const endHour = Number(context.endHour) || 20;
  const base = parseNaturalLanguage(text, now);
  const durMins = base.durationMinutes || 60;
  const preferredDays = base.recurrenceDays.length ? base.recurrenceDays : null;

  const suggestedSlots = findOpenSlots(schedule, {
    preferredDays,
    startHour,
    endHour,
    durationHours: durMins / 60,
    maxResults: 3
  });

  const best = suggestedSlots[0] || null;
  const event = {
    ...base,
    title: base.title === 'New event' ? 'Focus session' : base.title,
    dayOfWeek: best ? best.day : base.dayOfWeek,
    recurrenceDays: best ? [best.day] : base.recurrenceDays,
    startTime: best ? formatClock(Math.round(best.start * 60)) : base.startTime,
    durationMinutes: durMins,
    endTime: best ? formatClock(Math.round(best.start * 60 + durMins)) : base.endTime,
    clarificationNeeded: !best,
    clarificationQuestion: best ? null : `No open ${durMins}-minute slot found for those days.`
  };

  return {
    intent: 'autofind',
    autofind: {
      title: event.title,
      durationMinutes: durMins,
      category: event.category,
      preferredDays,
      suggestedSlots
    },
    event
  };
}

function splitBatchClauses(text) {
  if (/[;\n]/.test(text)) {
    return text.split(/[;\n]+/).map((s) => s.trim()).filter(Boolean);
  }
  const andThen = text.split(/,\s*(?:and\s+)?then\s+|\s+and\s+then\s+/i).map((s) => s.trim()).filter(Boolean);
  if (andThen.length > 1) return andThen;
  return [text];
}

const DELETE_CATEGORY_ALIASES = {
  class: 'classes',
  classes: 'classes',
  course: 'classes',
  courses: 'classes',
  lecture: 'classes',
  lectures: 'classes',
  study: 'study',
  studying: 'study',
  work: 'work',
  exercise: 'exercise',
  exercises: 'exercise',
  workout: 'exercise',
  workouts: 'exercise',
  appointment: 'appointments',
  appointments: 'appointments',
  personal: 'personal'
};

function parseSingleDeleteClause(rawClause, inheritedAll = false) {
  let target = String(rawClause || '').replace(/\s+/g, ' ').replace(/[.!?]+$/, '').replace(/\s+please$/i, '').trim();
  const hasAll = /^(?:all|every)(?:\s|$)/i.test(target);
  const all = inheritedAll || hasAll;
  if (hasAll) target = target.replace(/^(?:all|every)(?:\s+of(?=\s|$))?\s*/i, '');
  target = target.replace(/^(?:my|the)\s+/i, '');

  if (/\b(?:except|excluding|today|tomorrow|yesterday|occurrences?)\b|\b(?:this|next|last)\s+(?:week|\w+day)\b|\b\d{4}-\d{2}-\d{2}\b/i.test(target)) {
    return { question: 'I can remove saved calendar entries. To select one, give its title and weekday, for example “Delete Gym on Monday”.' };
  }

  let startMinutes = null;
  const time = target.match(/\s+at\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i);
  if (time) {
    const hour = Number(time[1]);
    const minute = Number(time[2] ?? 0);
    const period = time[3]?.toLowerCase();
    if (minute > 59 || (period ? hour < 1 || hour > 12 : hour > 23)) {
      return { question: 'What start time should I match? Use a time like 6 PM or 18:00.' };
    }
    if (!period && !time[2] && hour >= 1 && hour <= 12) {
      return { question: 'Which start time should I match, AM or PM? Try “Delete Gym at 6 PM”.' };
    }
    startMinutes = (period ? hour % 12 + (period === 'pm' ? 12 : 0) : hour) * 60 + minute;
    target = target.slice(0, time.index);
  }

  const day = target.match(/\s+on\s+([a-z]+)$/i);
  const dayIndex = day ? DAYS.findIndex((full, idx) => full === day[1].toLowerCase() || SHORT_DAYS[idx] === day[1].toLowerCase()) : -1;
  if (dayIndex >= 0) target = target.slice(0, day.index);

  if (/^everything$/i.test(target.trim()) || (all && /^(?:events?|everything|entries|items|schedule)$/i.test(target.trim()))) {
    return { title: target.trim() || 'events', all: true, matchAllEvents: true, category: null, dayIndex, startMinutes };
  }

  const title = target
    .replace(/\s+(?:types?\s+of\s+)?(?:even|events?|entries|items)$/i, '')
    .trim()
    .replace(/^["“]|["”]$/g, '');
  if (!/[\p{L}\p{N}]/u.test(title)) {
    return { question: 'Which event should I remove? Give me its title, for example “Delete all Gym events”.' };
  }

  const lowerTitle = title.toLowerCase();
  const category = DELETE_CATEGORY_ALIASES[lowerTitle] || null;
  return { title, all, matchAllEvents: false, category, dayIndex, startMinutes };
}

export function parseDeleteCommand(text) {
  const command = String(text || '').trim().match(/^(?:(?:please|can you|could you|would you)\s+)*(?:delete|remove|cancel)\b\s*(.*)$/isu);
  if (!command) return null;

  const body = command[1].replace(/\s+/g, ' ').replace(/[.!?]+$/, '').replace(/\s+please$/i, '').trim();
  const globalAll = /^all(?:\s|$)/i.test(body);

  // Split multi-target lists like "all gym and all class", "gym, chemistry lab", "classes and work"
  const rawClauses = body
    .split(/\s*(?:,|;|&|\band\b|\bplus\b)\s*/i)
    .map((c) => c.trim())
    .filter(Boolean);

  if (!rawClauses.length) {
    return { question: 'Which event should I remove? Give me its title, for example “Delete all Gym events”.' };
  }

  const targets = [];
  for (let i = 0; i < rawClauses.length; i++) {
    const clause = parseSingleDeleteClause(rawClauses[i], globalAll);
    if (clause.question) return { question: clause.question };
    targets.push(clause);
  }

  const first = targets[0];
  return {
    title: targets.map((t) => t.title).join(', '),
    all: targets.length > 1 || targets.some((t) => t.all),
    dayIndex: first.dayIndex,
    startMinutes: first.startMinutes,
    targets
  };
}

function matchSingleDeleteTarget(target, events) {
  if (target.matchAllEvents) {
    return events.filter((event) =>
      (target.dayIndex < 0 || target.dayIndex === event.day) &&
      (target.startMinutes === null || Math.round(event.start * 60) === target.startMinutes)
    );
  }

  const title = target.title.toLowerCase();
  const escapedTitle = title.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&');
  const titlePattern = new RegExp(`(?:^|[^\\p{L}\\p{N}])${escapedTitle}(?=$|[^\\p{L}\\p{N}])`, 'u');

  // Optional singular stem for plural queries like "gyms" or "labs"
  const singular = title.length > 3 && title.endsWith('s')
    ? title.replace(/(?:es|s)$/, '')
    : null;
  const singularPattern = singular
    ? new RegExp(`(?:^|[^\\p{L}\\p{N}])${singular.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&')}(?=$|[^\\p{L}\\p{N}])`, 'u')
    : null;

  const matches = events.filter((event) => {
    if (target.dayIndex >= 0 && target.dayIndex !== event.day) return false;
    if (target.startMinutes !== null && Math.round(event.start * 60) !== target.startMinutes) return false;

    const eventTitleLower = String(event.title || '').toLowerCase();
    if (titlePattern.test(eventTitleLower)) return true;
    if (target.category && event.category === target.category) return true;
    if (singularPattern && singularPattern.test(eventTitleLower)) return true;
    return false;
  });

  const exact = matches.filter((event) => String(event.title || '').trim().toLowerCase() === title);
  return !target.all && exact.length ? exact : matches;
}

export function matchEventsForDeleteCommand(command, events = []) {
  const targets = Array.isArray(command?.targets) && command.targets.length
    ? command.targets
    : (command?.title ? [command] : []);

  const matchedById = new Map();
  const unmatchedLabels = [];

  for (const target of targets) {
    const hits = matchSingleDeleteTarget(target, events);
    if (!hits.length) {
      unmatchedLabels.push(target.title);
    } else {
      for (const ev of hits) {
        if (!matchedById.has(ev.id)) matchedById.set(ev.id, ev);
      }
    }
  }

  // Preserve original array order
  const matched = events.filter((ev) => matchedById.has(ev.id));
  const selectAll = targets.length > 1 || targets.some((t) => t.all) || matched.length === 1;
  return { matched, unmatchedLabels, selectAll };
}

export function parsePlannerCommand(input, context = {}) {
  const text = String(input || '').replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim();
  const now = context.currentDate ? (parseIsoDate(context.currentDate) || new Date()) : new Date();
  const lower = text.toLowerCase();

  if (/^(?:(?:please|can you|could you|would you)\s+)*(?:delete|remove|cancel)\b/i.test(lower)) {
    return {
      intent: 'delete',
      deleteCommand: parseDeleteCommand(text),
      event: parseNaturalLanguage(text, now)
    };
  }

  const isQuestion = /^(?:what(?:'s| is| do i have)|show(?:\s+me)?|list|do i have|how busy|how many hours|when am i free|am i free|any free time)\b/i.test(lower)
    || (text.endsWith('?') && /\b(?:schedule|free|busy|events?|classes?|today|tomorrow|week|mon|tue|wed|thu|fri|sat|sun)\b/i.test(lower));
  if (isQuestion) {
    return handleQueryIntent(text, now, context);
  }

  if (/^(?:(?:please|can you|could you)\s+)*(?:move|reschedule|shift|push|delay|pull|bring|change|extend|shorten|rename)\b/i.test(lower)) {
    return handleUpdateIntent(text, now, context);
  }

  const hasClockTime = extractTimeRange(text).start !== null;
  if (!hasClockTime && /\b(?:find|auto[-\s]?schedule|fit|slot in|open slot|free window|free block|best time|whenever i(?:'m| am) free)\b/i.test(lower)) {
    return handleAutofindIntent(text, now, context);
  }

  const clauses = splitBatchClauses(text);
  const events = clauses.map((c) => parseNaturalLanguage(c, now));
  return {
    intent: 'create',
    events,
    event: events[0]
  };
}
