import {
  addDaysIso,
  doesEventOccurOnDate,
  findOpenSlots,
  getMondayIndex,
  getStartOfWeek,
  isValidIsoDate,
  normalizeRepeatLabel,
  parseIsoDate,
  snap15,
  toIsoDate
} from './calendar-engine.mjs';

const DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const SHORT_DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const MONTHS = {
  january: 0, jan: 0,
  february: 1, feb: 1,
  march: 2, mar: 2,
  april: 3, apr: 3,
  may: 4,
  june: 5, jun: 5,
  july: 6, jul: 6,
  august: 7, aug: 7,
  september: 8, sept: 8, sep: 8,
  october: 9, oct: 9,
  november: 10, nov: 10,
  december: 11, dec: 11
};

const NUMBER_WORDS = {
  zero: 0,
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8,
  nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14,
  fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70,
  eighty: 80, ninety: 90,
  half: 0.5, quarter: 0.25, a: 1, an: 1
};

const TENS_WORDS = {
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90
};
const ONES_WORDS = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9
};

function numberValue(value) {
  const raw = String(value || '').trim().toLowerCase();
  if (!raw) return NaN;
  if (raw in NUMBER_WORDS) return NUMBER_WORDS[raw];
  const compound = raw.match(/^([a-z]+)[\s-]+([a-z]+)$/);
  if (compound && compound[1] in TENS_WORDS && compound[2] in ONES_WORDS) {
    return TENS_WORDS[compound[1]] + ONES_WORDS[compound[2]];
  }
  return Number(raw);
}

function parseClock(hourText, minuteText = '0', meridiem = '', contextHint = '') {
  const token = String(hourText || '').trim().toLowerCase();
  if (token === 'noon' || token === 'midday') return 12 * 60;
  if (token === 'midnight') return 0;

  let hour = numberValue(token);
  const minute = Number(minuteText || 0);
  if (!Number.isFinite(hour) || !Number.isFinite(minute) || hour < 0 || hour > 23 || minute < 0 || minute > 59) {
    return null;
  }

  let period = String(meridiem || '').toLowerCase();
  if (!period && contextHint) {
    if (contextHint === 'morning' && hour >= 1 && hour <= 11) period = 'am';
    else if (contextHint === 'afternoon' && hour >= 1 && hour <= 11) period = 'pm';
    else if (contextHint === 'evening' && hour >= 1 && hour <= 11) period = 'pm';
  }

  if (period === 'pm' && hour < 12) hour += 12;
  else if (period === 'am' && hour === 12) hour = 0;
  else if (!period && hour >= 1 && hour <= 6) hour += 12;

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

function detectTimeOfDayHint(text) {
  const lower = String(text || '').toLowerCase();
  if (/\b(?:in\s+the\s+morning|morning)\b/.test(lower)) return 'morning';
  if (/\b(?:in\s+the\s+afternoon|afternoon)\b/.test(lower)) return 'afternoon';
  if (/\b(?:in\s+the\s+evening|evening|tonight|at\s+night)\b/.test(lower)) return 'evening';
  return '';
}

function resolveRangeEndpoints(rawStartToken, startMin, rawStartPeriod, rawEndToken, endMin, rawEndPeriod, hint = '') {
  const sTok = String(rawStartToken || '').toLowerCase();
  const eTok = String(rawEndToken || '').toLowerCase();
  const sNamed = sTok === 'noon' || sTok === 'midday' || sTok === 'midnight';
  const eNamed = eTok === 'noon' || eTok === 'midday' || eTok === 'midnight';
  let startPeriod = String(rawStartPeriod || '').toLowerCase();
  let endPeriod = String(rawEndPeriod || '').toLowerCase();

  const sNum = sNamed ? null : numberValue(sTok);
  const eNum = eNamed ? null : numberValue(eTok);

  if (!sNamed && !eNamed && Number.isFinite(sNum) && Number.isFinite(eNum)) {
    if (!startPeriod && endPeriod) {
      if (endPeriod === 'pm') {
        // e.g. "10 to 2pm" -> 10am to 2pm; "7 to 9pm" -> 7pm to 9pm; "12 to 2pm" -> 12pm to 2pm
        if (sNum > eNum && sNum >= 7 && sNum <= 11 && eNum <= 11) {
          startPeriod = 'am';
        } else {
          startPeriod = 'pm';
        }
      } else {
        startPeriod = endPeriod;
      }
    } else if (startPeriod && !endPeriod) {
      if (startPeriod === 'pm' && eNum <= 6 && sNum >= 7) {
        // e.g. "10pm to 2" -> 10pm to 2am
        endPeriod = 'am';
      } else if (startPeriod === 'am' && eNum < sNum && eNum <= 6) {
        // e.g. "10am to 2" -> 10am to 2pm
        endPeriod = 'pm';
      } else {
        endPeriod = startPeriod;
      }
    } else if (!startPeriod && !endPeriod) {
      if (hint === 'evening') {
        if (sNum >= 1 && sNum <= 11) startPeriod = 'pm';
        if (eNum >= 1 && eNum <= 11) endPeriod = eNum < sNum ? 'am' : 'pm';
      } else if (hint === 'morning') {
        if (sNum >= 1 && sNum <= 11) startPeriod = 'am';
        if (eNum >= 1 && eNum <= 11) endPeriod = 'am';
      } else if (sNum === 7 && eNum > 7 && eNum <= 11) {
        // Smart range disambiguation: "7 to 9" -> 07:00 - 09:00
        startPeriod = 'am';
        endPeriod = 'am';
      } else if (sNum >= 8 && sNum <= 11 && eNum >= 1 && eNum <= 6) {
        // e.g. "10 to 2" -> 10:00 - 14:00
        startPeriod = 'am';
        endPeriod = 'pm';
      } else if (sNum >= 8 && sNum <= 11 && eNum > sNum && eNum <= 12) {
        startPeriod = 'am';
        endPeriod = eNum === 12 ? 'pm' : 'am';
      } else if (sNum >= 1 && sNum <= 6 && eNum >= sNum && eNum <= 11) {
        // e.g. "1 to 3" -> 13:00 - 15:00
        startPeriod = 'pm';
        endPeriod = 'pm';
      }
    }
  } else if (sNamed && !eNamed && !endPeriod && Number.isFinite(eNum)) {
    if (sTok === 'noon' || sTok === 'midday') {
      endPeriod = eNum >= 1 && eNum <= 11 ? 'pm' : '';
    } else if (sTok === 'midnight') {
      endPeriod = eNum >= 1 && eNum <= 11 ? 'am' : '';
    }
  } else if (!sNamed && eNamed && !startPeriod && Number.isFinite(sNum)) {
    if (eTok === 'midnight') {
      startPeriod = sNum >= 7 && sNum <= 11 ? 'pm' : '';
    } else if (eTok === 'noon' || eTok === 'midday') {
      startPeriod = sNum >= 1 && sNum <= 11 ? 'am' : '';
    }
  }

  const start = parseClock(sTok, startMin, startPeriod, sNamed ? '' : hint);
  const end = parseClock(eTok, endMin, endPeriod, eNamed ? '' : hint);
  return { start, end };
}

function extractTimeRange(text, { allowVagueTimeOfDay = false } = {}) {
  const hint = detectTimeOfDayHint(text);
  const endpointPat = '(noon|midday|midnight|\\d{1,2}(?::\\d{2})?)';
  const rangeRegex = new RegExp(
    `\\b(?:from\\s+)?(noon|midday|midnight|\\d{1,2})(?::(\\d{2}))?\\s*(am|pm)?\\s*(?:-|–|—|to|until)\\s*(noon|midday|midnight|\\d{1,2})(?::(\\d{2}))?\\s*(am|pm)?\\b`,
    'i'
  );
  const range = text.match(rangeRegex);
  if (range) {
    const { start, end } = resolveRangeEndpoints(range[1], range[2], range[3], range[4], range[5], range[6], hint);
    if (start !== null && end !== null) {
      return { start, end, match: range[0], explicit: true };
    }
  }

  // Single explicit time with am/pm, 24h HH:MM, or named noon/midnight, or "at/around <hour> [morning/tonight]"
  const namedPrepSingle = text.match(/(?:^|\s)(?:at|around|by|from|starting\s+at|start\s+at)\s+(noon|midday|midnight)\b/i);
  const namedBareSingle = text.match(/(?:^|\s)(noon|midday|midnight)\b/i);
  const amPmSingle = text.match(/(?:^|\s|[^\d:])(?:(?:at|around|by|from|starting\s+at|start\s+at)\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i);
  const colon24Single = text.match(/(?:^|\s|[^\d:])(?:(?:at|around|by|from|starting\s+at|start\s+at)\s+)?([01]?\d|2[0-3]):([0-5]\d)\b/i);
  const bareAtSingle = text.match(/\b(?:at|around)\s+(\d{1,2})(?::(\d{2}))?(?=\s*(?:on|for|in\s+the|tonight|at\s+night|$))/i);

  const single = amPmSingle || colon24Single || namedPrepSingle || bareAtSingle || namedBareSingle;
  if (single) {
    const token = single[1];
    const min = single[2] && /^\d{2}$/.test(single[2]) ? single[2] : '0';
    const mer = single[3] || '';
    const start = parseClock(token, min, mer, hint);
    if (start !== null) {
      return { start, end: null, match: single[0], explicit: true };
    }
  }

  if (allowVagueTimeOfDay && hint) {
    const defaults = { morning: 9 * 60, afternoon: 14 * 60, evening: 18 * 60 };
    return { start: defaults[hint] ?? null, end: null, match: hint, explicit: false };
  }

  void endpointPat;
  return { start: null, end: null, match: '', explicit: false };
}

const DURATION_NUM_PATTERN = '(?:(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?:[\\s-]+(?:one|two|three|four|five|six|seven|eight|nine))?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|half(?:\\s+an)?|(?:a\\s+)?quarter(?:\\s+of\\s+an)?|an?|\\d+(?:\\.\\d+)?)';

function extractDuration(text) {
  const regex = new RegExp(`\\b(${DURATION_NUM_PATTERN})\\s*(hours?|hrs?|h|minutes?|mins?|m)\\b`, 'i');
  const match = text.match(regex);
  if (!match) return null;
  const rawNum = match[1]
    .replace(/\s+an$/i, '')
    .replace(/\s+of\s+an$/i, '')
    .replace(/^a\s+/i, '')
    .trim();
  const amount = numberValue(rawNum);
  if (!Number.isFinite(amount) || amount <= 0) return null;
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

function resolveCalendarDateWithRoll(monthIndex, dayNum, yearNum, now) {
  const targetYear = yearNum ?? now.getFullYear();
  let candidate = new Date(targetYear, monthIndex, dayNum);
  if (candidate.getMonth() !== monthIndex || candidate.getDate() !== dayNum) return null;
  if (yearNum === null) {
    const diffDays = Math.round((candidate - new Date(now.getFullYear(), now.getMonth(), now.getDate())) / 86400000);
    if (diffDays < -60) {
      candidate = new Date(targetYear + 1, monthIndex, dayNum);
    }
  }
  return candidate;
}

function extractDateAndDayInfo(text, now = new Date()) {
  const lower = String(text || '').toLowerCase();
  const todayIso = toIsoDate(now);
  const todayIdx = getMondayIndex(now);
  const weekStartIso = toIsoDate(getStartOfWeek(now, 'mon'));
  const dayToDate = new Map();
  const orderedDays = [];
  const consumedSpans = [];

  const addEntry = (dayIdx, iso = null) => {
    if (!Number.isInteger(dayIdx) || dayIdx < 0 || dayIdx > 6) return;
    if (!orderedDays.includes(dayIdx)) orderedDays.push(dayIdx);
    if (iso && !dayToDate.has(dayIdx)) dayToDate.set(dayIdx, iso);
  };

  // 1. Explicit ISO YYYY-MM-DD
  for (const m of text.matchAll(/\b(\d{4}-\d{2}-\d{2})\b/g)) {
    const parsed = parseIsoDate(m[1]);
    if (parsed) {
      addEntry(getMondayIndex(parsed), m[1]);
      consumedSpans.push(m[0]);
    }
  }

  // 2. MonthName D[, YYYY]
  const monthNamesPat = Object.keys(MONTHS).join('|');
  const monthRegex = new RegExp(`\\b(${monthNamesPat})\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s*(\\d{4}))?\\b`, 'gi');
  for (const m of text.matchAll(monthRegex)) {
    const monthIdx = MONTHS[m[1].toLowerCase()];
    const dayNum = Number(m[2]);
    const yrNum = m[3] ? Number(m[3]) : null;
    const resolved = resolveCalendarDateWithRoll(monthIdx, dayNum, yrNum, now);
    if (resolved) {
      addEntry(getMondayIndex(resolved), toIsoDate(resolved));
      consumedSpans.push(m[0]);
    }
  }

  // 3. MM/DD[/YYYY]
  for (const m of text.matchAll(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/g)) {
    const monthNum = Number(m[1]);
    const dayNum = Number(m[2]);
    if (monthNum >= 1 && monthNum <= 12 && dayNum >= 1 && dayNum <= 31) {
      let yrNum = null;
      if (m[3]) {
        const y = Number(m[3]);
        yrNum = y < 100 ? 2000 + y : y;
      }
      const resolved = resolveCalendarDateWithRoll(monthNum - 1, dayNum, yrNum, now);
      if (resolved) {
        addEntry(getMondayIndex(resolved), toIsoDate(resolved));
        consumedSpans.push(m[0]);
      }
    }
  }

  // 4. Relative day offsets: day after tomorrow, in <N> days, tomorrow, today / tonight
  if (/\bday\s+after\s+tomorrow\b/i.test(lower)) {
    const iso = addDaysIso(todayIso, 2);
    addEntry((todayIdx + 2) % 7, iso);
    consumedSpans.push('day after tomorrow');
  } else if (/\btomorrow\b/i.test(lower)) {
    const iso = addDaysIso(todayIso, 1);
    addEntry((todayIdx + 1) % 7, iso);
    consumedSpans.push('tomorrow');
  }

  const inDaysMatch = lower.match(/\bin\s+(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|\d+)\s+days?\b/i);
  if (inDaysMatch) {
    const n = numberValue(inDaysMatch[1]);
    if (Number.isFinite(n) && n >= 0) {
      const iso = addDaysIso(todayIso, n);
      addEntry((todayIdx + n) % 7, iso);
      consumedSpans.push(inDaysMatch[0]);
    }
  }

  if (/\b(?:today|tonight)\b/i.test(lower)) {
    addEntry(todayIdx, todayIso);
  }

  // 5. Weekends: this weekend / next weekend / weekend
  if (/\bnext\s+weekend\b/i.test(lower)) {
    addEntry(5, addDaysIso(weekStartIso, 12));
    addEntry(6, addDaysIso(weekStartIso, 13));
    consumedSpans.push('next weekend');
  } else if (/\bthis\s+weekend\b/i.test(lower) || /\bweekend\b/i.test(lower)) {
    addEntry(5, addDaysIso(weekStartIso, 5));
    addEntry(6, addDaysIso(weekStartIso, 6));
    consumedSpans.push('this weekend');
  }

  // 6. Explicit weekdays (with optional this/next modifier)
  const globalNextWeek = /\bnext\s+week\b/i.test(lower);
  DAYS.forEach((day, index) => {
    const fullPat = `(?:${day}|${SHORT_DAYS[index]})`;
    const nextModRegex = new RegExp(`\\bnext\\s+${fullPat}(?:'s|’s)?\\b`, 'i');
    const thisModRegex = new RegExp(`\\bthis\\s+${fullPat}(?:'s|’s)?\\b`, 'i');
    const bareRegex = new RegExp(`\\b${fullPat}(?:'s|’s)?\\b`, 'i');

    if (nextModRegex.test(lower)) {
      addEntry(index, addDaysIso(weekStartIso, 7 + index));
    } else if (thisModRegex.test(lower)) {
      addEntry(index, addDaysIso(weekStartIso, index));
    } else if (bareRegex.test(lower)) {
      const iso = globalNextWeek ? addDaysIso(weekStartIso, 7 + index) : addDaysIso(weekStartIso, index);
      addEntry(index, iso);
    }
  });

  // 7. Weekdays keyword
  if (/\b(?:weekdays|every\s+weekday)\b/i.test(lower)) {
    for (let i = 0; i < 5; i++) {
      addEntry(i, addDaysIso(weekStartIso, i));
    }
  }
  if (/\bevery\s+day\b|\bdaily\b/i.test(lower) && !orderedDays.length) {
    for (let i = 0; i < 7; i++) {
      addEntry(i, addDaysIso(weekStartIso, i));
    }
  }

  const dates = orderedDays.map((d) => dayToDate.get(d)).filter(Boolean);
  return {
    days: orderedDays,
    dates,
    startDate: dates[0] || null,
    consumedSpans
  };
}

function extractDays(text, now = new Date()) {
  return extractDateAndDayInfo(text, now).days;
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
  if (/basketball|gym|workout|exercise|run|running|sport|football|swim|yoga|cardio|fitness/.test(lower)) return 'exercise';
  if (/class|lecture|lab|lesson|seminar|tutorial|course|中文课/.test(lower)) return 'classes';
  if (/study|homework|revision|exam|focus|reading|prep/.test(lower)) return 'study';
  if (/work|meeting|shift|standup|project|sync/.test(lower)) return 'work';
  if (/doctor|dentist|appointment|clinic|checkup/.test(lower)) return 'appointments';
  return 'personal';
}

function resolveStartDate(text, now = new Date(), dayIndexes = []) {
  const info = extractDateAndDayInfo(text, now);
  if (info.startDate) return info.startDate;
  if (dayIndexes.length === 1) {
    const weekStartIso = toIsoDate(getStartOfWeek(now, 'mon'));
    return addDaysIso(weekStartIso, dayIndexes[0]);
  }
  return null;
}

function isNonLocationPhrase(candidate) {
  const c = String(candidate || '').trim().toLowerCase();
  if (!c) return true;
  if (/^\d{1,2}(?::\d{0,2})?\s*(?:am|pm)?$/.test(c)) return true;
  if (/^\d{1,2}(?::\d{2})?\s*(?:am|pm)\b/.test(c)) return true;
  if (/^(?:[01]?\d|2[0-3]):[0-5]\d\b/.test(c)) return true;
  if (/^\d{1,2}(?::\d{2})?\s*(?:am|pm)?\s*(?:-|–|—|to|until)\s*/.test(c)) return true;
  if (/^(?:noon|midday|midnight)\b/.test(c)) return true;
  if (/^\d{1,2}\s*(?:in\s+the\s+(?:morning|afternoon|evening)|at\s+night|tonight)\b/.test(c)) return true;
  if (/^(?:start|on\s+time|the\s+moment|night|morning|afternoon|evening)$/.test(c)) return true;
  if (/^(?:the\s+)?(?:morning|afternoon|evening|night|weekend|future|end|beginning)$/.test(c)) return true;
  if (/^(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|a|an|half|quarter)\s+(?:minutes?|mins?|m|hours?|hrs?|h|days?|weeks?|months?)$/.test(c)) return true;
  if (/^(?:a|an)\s+(?:\d+|half|quarter|hour|minute|day|week)\b/.test(c)) return true;
  if (/^(?:free|open)\s+(?:slot|window|time|block)\b/.test(c)) return true;
  if (/^(?:today|tomorrow|yesterday)$/.test(c)) return true;
  if (new RegExp(`^(?:this|next)\\s+(?:${DAYS.join('|')}|${SHORT_DAYS.join('|')}|week|weekend)$`, 'i').test(c)) return true;
  if (new RegExp(`^(?:${DAYS.join('|')}|${SHORT_DAYS.join('|')})$`, 'i').test(c)) return true;
  return false;
}

function extractLocation(text) {
  const wordStops = [
    `\\b(?:on|from|for|until|to|every|each|weekly|daily|biweekly|weekdays?|today|tomorrow|tonight|yesterday|this|next|with|remind(?:er)?|alert|notification|${DAYS.join('|')}|${SHORT_DAYS.join('|')}|${Object.keys(MONTHS).join('|')})\\b`,
    `\\b(?:${DURATION_NUM_PATTERN})\\s*(?:hours?|hrs?|h|minutes?|mins?|m)\\b`,
    '\\b(?:at\\s+)?\\d{1,2}(?::\\d{2})?\\s*(?:am|pm)\\b',
    '\\b\\d{1,2}:\\d{2}\\b',
    '\\b(?:at\\s+)?(?:noon|midday|midnight)\\b',
    '\\b\\d{4}-\\d{2}-\\d{2}\\b',
    '\\b\\d{1,2}\\/\\d{1,2}(?:\\/\\d{2,4})?\\b'
  ].join('|');

  const locRegex = new RegExp(`(?:^|\\s)(?:@|\\b(?:at|in))\\s+(.+?)(?=\\s*(?:,|;|\\n|$)|\\s+(?:${wordStops}))`, 'giu');
  let m;
  while ((m = locRegex.exec(text)) !== null) {
    const prefixStart = m.index;
    const before = text.slice(0, prefixStart).trim().toLowerCase();
    // Skip phrasal verbs like "slot in X" or "fit in X" or "fill in X"
    if (/(?:^|\s)(?:slot|fit|fill|put)\s*$/i.test(before) && /\bin\s+/i.test(m[0])) {
      locRegex.lastIndex = m.index + 1;
      continue;
    }
    const candidate = m[1].trim().replace(/^["“]|["”]$/g, '').trim();
    if (!isNonLocationPhrase(candidate) && /[\p{L}\p{N}]/u.test(candidate)) {
      const fullSpan = m[0].replace(/^\s+/, '');
      const spanStart = text.indexOf(fullSpan, m.index);
      return {
        location: candidate,
        remainingText: `${text.slice(0, spanStart)} ${text.slice(spanStart + fullSpan.length)}`.replace(/\s+/g, ' ').trim()
      };
    }
    locRegex.lastIndex = m.index + 1;
  }
  return { location: null, remainingText: text };
}

function stripEventTitle(text, { timeMatch = '', consumedDateSpans = [], locationRemovedText = null } = {}) {
  let out = locationRemovedText !== null ? locationRemovedText : String(text || '');

  // Strip leading command verb(s) ONLY at the start of the clause
  out = out.replace(
    /^(?:(?:please|can you|could you|would you|help me)\s+)*(?:add|create|generate|make|populate|fill|build|set\s+up|schedule|book(?!\s+club\b)|find|auto[-\s]?schedule|plan|put)\s+(?:(?:a|an|the|my)\s+)?/iu,
    ''
  );

  // Strip reminder clauses
  out = out.replace(
    /(?:with\s+(?:a\s+)?)?(?:remind(?:er)?|notification|alert)(?:\s+me)?(?:\s+about\s+it)?\s*(?:\d+\s*(?:minutes?|mins?|m|hours?|hrs?|h|days?)\s*(?:before)?|at\s+start|on\s+time)/gi,
    ' '
  );

  // Strip explicit consumed date spans & relative dates
  for (const span of consumedDateSpans) {
    if (!span) continue;
    const esc = span.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&');
    out = out.replace(new RegExp(`\\b(?:on|for)?\\s*${esc}\\b`, 'gi'), ' ');
  }
  out = out
    .replace(/\b\d{4}-\d{2}-\d{2}\b/g, ' ')
    .replace(/\b(?:day\s+after\s+tomorrow|tomorrow|today|tonight)\b/gi, ' ')
    .replace(/\bin\s+(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|\d+)\s+days?\b/gi, ' ')
    .replace(/\b(?:this|next)\s+weekend\b/gi, ' ');

  // Strip explicit time range / clock match
  if (timeMatch) {
    const escTime = timeMatch.trim().replace(/[.*+?^$(){}|[\]\\]/g, '\\$&');
    out = out.replace(new RegExp(`\\b(?:from|at|around|by|starting\\s+at|start\\s+at)?\\s*${escTime}\\b`, 'gi'), ' ');
  }
  out = out
    .replace(/\b(?:from\s+)?(?:noon|midday|midnight|\d{1,2}(?::\d{2})?)\s*(?:am|pm)?\s*(?:-|–|—|to|until)\s*(?:noon|midday|midnight|\d{1,2}(?::\d{2})?)\s*(?:am|pm)?\b/gi, ' ')
    .replace(/\b(?:at|around|by|from|starting\s+at|start\s+at)?\s*\d{1,2}(?::\d{2})?\s*(?:am|pm)\b/gi, ' ')
    .replace(/\b([01]?\d|2[0-3]):[0-5]\d\b/g, ' ')
    .replace(/\b(?:at|around)\s+(?:noon|midday|midnight)\b/gi, ' ')
    .replace(/\b(?:in\s+the\s+(?:morning|afternoon|evening)|at\s+night)\b/gi, ' ');

  // Strip duration phrases (including leading "for")
  const durRegex = new RegExp(`\\b(?:for\\s+)?${DURATION_NUM_PATTERN}\\s*(?:hours?|hrs?|h|minutes?|mins?|m)\\b`, 'gi');
  out = out.replace(durRegex, ' ');

  // Strip recurrence phrases
  out = out
    .replace(/\b(?:every\s+other\s+week|every\s+2\s+weeks|every\s+weekday|every\s+day|every\s+week|each\s+week|biweekly|fortnightly|weekdays|daily|weekly|recurring)\b/gi, ' ')
    .replace(/\b(?:every|each)\s+(?:${DAYS.join('|')}|${SHORT_DAYS.join('|')})\b/gi, ' ');

  // Strip weekday modifiers & standalone weekdays (preserving words inside hyphenated tokens like 1-on-1)
  const dayNames = `${DAYS.join('|')}|${SHORT_DAYS.join('|')}`;
  out = out
    .replace(new RegExp(`\\b(?:on\\s+)?(?:(?:this|next|every|each)\\s+)?(?:${dayNames})(?:'s|’s)?\\b`, 'gi'), ' ')
    .replace(/\b(?:this|next)\s+week\b/gi, ' ');
  if (!timeMatch || /^(?:morning|afternoon|evening)$/i.test(timeMatch.trim())) {
    out = out.replace(/\b(?:in\s+the\s+)?(?:morning|afternoon|evening)\b/gi, ' ');
  }

  // Unicode-aware character preservation (E10)
  out = out.replace(/[^\p{L}\p{N}&+'#/\-.:]+/gu, ' ').replace(/\s+/g, ' ').trim();

  // Strip dangling leading/trailing connectors/stopwords (never globally inside title!)
  let prev;
  do {
    prev = out;
    out = out
      .replace(/^(?:and|or|on|at|for|from|to|until|with|please|in|the|a|an|my|of|about|when|open|free)\s+/iu, '')
      .replace(/\s+(?:and|or|on|at|for|from|to|until|with|please|in|the|a|an|my|next|this|every|each)$/iu, '')
      .replace(/^[,.:;\-–—]+|[,.:;\-–—]+$/g, '')
      .trim();
  } while (out !== prev);

  return out;
}

export function parseNaturalLanguage(input, nowInput = new Date()) {
  const now = typeof nowInput === 'string' ? (parseIsoDate(nowInput) || new Date()) : nowInput;
  const original = String(input || '').trim();
  const text = original.replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim();
  const lower = text.toLowerCase();

  const { location, remainingText } = extractLocation(text);
  const dateInfo = extractDateAndDayInfo(text, now);
  const dayIndexes = dateInfo.days;
  const dayOfWeek = dayIndexes.length === 1 ? dayIndexes[0] : null;
  const times = extractTimeRange(remainingText, { allowVagueTimeOfDay: true });
  const duration = extractDuration(remainingText);
  let rangeDuration = null;
  if (times.start !== null && times.end !== null) {
    rangeDuration = (times.end - times.start + 1440) % 1440;
    if (rangeDuration === 0) rangeDuration = 1440;
  }
  const durationMinutes = rangeDuration ?? duration;
  const recurrence = extractRecurrence(text, dayOfWeek);
  const reminders = extractReminder(text);
  const category = inferCategory(lower);
  const title = stripEventTitle(remainingText, {
    timeMatch: times.match,
    consumedDateSpans: dateInfo.consumedSpans,
    locationRemovedText: remainingText
  });

  const endTotal = times.start !== null && durationMinutes !== null ? times.start + durationMinutes : null;
  const overflowMinutes = endTotal !== null && endTotal > 1440 ? endTotal - 1440 : 0;
  const crossesMidnight = overflowMinutes > 0;

  const issues = [];
  if (!title) issues.push('title');
  if (times.start === null) issues.push('start time');
  if (!dayIndexes.length) issues.push('day or date');
  if (durationMinutes === null) issues.push('duration or end time');

  const startDate = dateInfo.startDate || resolveStartDate(text, now, dayIndexes);
  const dates = dateInfo.dates.length
    ? dateInfo.dates
    : (startDate && dayIndexes.length === 1 ? [startDate] : []);

  return {
    title: title || 'New event',
    dayOfWeek,
    date: startDate,
    dates,
    startTime: formatClock(times.start),
    endTime: formatClock(times.end ?? endTotal),
    durationMinutes,
    crossesMidnight,
    overflowMinutes,
    recurrence,
    recurrenceDays: dayIndexes,
    excludeDays: [],
    exdates: [],
    startDate,
    endDate: null,
    location,
    notes: null,
    category,
    reminderMinutes: reminders,
    clarificationNeeded: issues.length > 0,
    clarificationQuestion: issues.length ? `Please specify the ${issues.slice(0, 2).join(' and ')}.` : null,
    issues
  };
}

function getMergedContextEvents(context = {}) {
  const schedule = Array.isArray(context.scheduleContext) ? context.scheduleContext : [];
  const saved = Array.isArray(context.savedEventsContext) ? context.savedEventsContext : [];
  const byId = new Map();
  for (const ev of schedule) {
    if (!ev || !ev.id) continue;
    byId.set(ev.id, { ...ev });
  }
  for (const ev of saved) {
    if (!ev || !ev.id) continue;
    if (byId.has(ev.id)) {
      const existing = byId.get(ev.id);
      byId.set(ev.id, { ...existing, ...ev });
    } else {
      byId.set(ev.id, { ...ev });
    }
  }
  return [...byId.values()];
}

function doesEventMatchDay(ev, dayIdx) {
  const repeat = normalizeRepeatLabel(ev.repeat);
  if (repeat === 'Daily') return true;
  if (repeat === 'Weekdays') return dayIdx >= 0 && dayIdx <= 4;
  return ev.day === dayIdx;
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
    if (score > 0 && preferredSourceDay !== null && doesEventMatchDay(ev, preferredSourceDay)) {
      score += 35;
    }
    if (score > 0) scored.push({ ev, score });
  }

  return scored
    .sort((a, b) => b.score - a.score)
    .map((x) => x.ev);
}

function buildUnifiedEnvelope(actions, fallbackEvent = null) {
  const normalizedActions = Array.isArray(actions) && actions.length
    ? actions
    : [{ type: 'create', items: fallbackEvent ? [fallbackEvent] : [] }];

  let finalActions = normalizedActions;
  let intent = normalizedActions[0].type;

  if (normalizedActions.length > 1) {
    const allCreate = normalizedActions.every((a) => a.type === 'create');
    if (allCreate) {
      const mergedItems = normalizedActions.flatMap((a) => a.items || []);
      finalActions = [{ type: 'create', items: mergedItems }];
      intent = 'create';
    } else {
      intent = 'compound';
    }
  }

  const primary = finalActions[0];
  const base = {
    intent,
    actions: finalActions,
    event: fallbackEvent,
    events: [],
    update: null,
    updates: [],
    deleteCommand: null,
    autofind: null,
    answer: null,
    queryType: null,
    suggestedSlots: [],
    matchedEvents: [],
    clarificationNeeded: false,
    clarificationQuestion: null,
    replyMessage: null,
    suggestions: []
  };

  if (primary.type === 'create') {
    const items = primary.items || [];
    base.events = items;
    base.event = items[0] || fallbackEvent;
    base.clarificationNeeded = items.some((e) => e.clarificationNeeded);
    base.clarificationQuestion = items.find((e) => e.clarificationQuestion)?.clarificationQuestion || null;
  } else if (primary.type === 'update') {
    const updates = primary.updates || [];
    base.updates = updates;
    base.update = updates[0] || null;
    base.clarificationNeeded = Boolean(primary.clarificationNeeded);
    base.clarificationQuestion = primary.clarificationQuestion || null;
    if (primary.event) base.event = primary.event;
  } else if (primary.type === 'delete') {
    base.deleteCommand = primary.deleteCommand || null;
    if (primary.deleteCommand?.question) {
      base.clarificationNeeded = true;
      base.clarificationQuestion = primary.deleteCommand.question;
    }
  } else if (primary.type === 'autofind') {
    base.autofind = primary.autofind || null;
    base.event = primary.event || fallbackEvent;
    base.suggestedSlots = primary.autofind?.suggestedSlots || [];
    if (primary.event?.clarificationNeeded) {
      base.clarificationNeeded = true;
      base.clarificationQuestion = primary.event.clarificationQuestion || null;
    }
  } else if (primary.type === 'query') {
    base.queryType = primary.queryType || 'agenda';
    base.answer = primary.answer || '';
    base.suggestedSlots = primary.suggestedSlots || [];
    base.matchedEvents = primary.matchedEvents || [];
  } else if (primary.type === 'reply') {
    base.replyMessage = primary.message || '';
    base.suggestions = Array.isArray(primary.suggestions) ? primary.suggestions : [];
  }

  return base;
}

function handleQueryIntent(text, now, context) {
  const lower = text.toLowerCase();
  const schedule = Array.isArray(context.scheduleContext) ? context.scheduleContext : [];
  const mergedSaved = getMergedContextEvents(context);
  const startHour = Number(context.startHour) || 8;
  const endHour = Number(context.endHour) || 20;
  const dateInfo = extractDateAndDayInfo(text, now);
  const days = dateInfo.days;
  const wantsFree = /\b(?:free|open|available|gap|gaps|window|windows)\b/i.test(lower);
  const fallbackEvent = parseNaturalLanguage(text, now);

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
    return buildUnifiedEnvelope([{
      type: 'query',
      queryType: 'free-slots',
      answer,
      suggestedSlots: slots,
      matchedEvents: []
    }], fallbackEvent);
  }

  let matched;
  if (dateInfo.dates.length === 1 && /\b(?:\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}|today|tomorrow|day after tomorrow|next\s+\w+)\b/i.test(lower)) {
    const targetIso = dateInfo.dates[0];
    const fromSchedule = schedule.filter((ev) => ev.dateIso === targetIso);
    const fromSaved = mergedSaved.filter((ev) => doesEventOccurOnDate(ev, targetIso));
    const byId = new Map();
    for (const ev of [...fromSchedule, ...fromSaved]) {
      if (!byId.has(ev.id)) byId.set(ev.id, ev);
    }
    matched = [...byId.values()].sort((a, b) => a.start - b.start);
  } else {
    matched = days.length
      ? schedule.filter((ev) => days.includes(ev.day)).sort((a, b) => a.start - b.start)
      : [...schedule].sort((a, b) => a.day - b.day || a.start - b.start);
  }

  const scopeLabel = days.length === 1 ? DAYS[days[0]][0].toUpperCase() + DAYS[days[0]].slice(1) : 'this week';
  if (!matched.length) {
    return buildUnifiedEnvelope([{
      type: 'query',
      queryType: 'agenda',
      answer: `Nothing scheduled on ${scopeLabel}.`,
      suggestedSlots: [],
      matchedEvents: []
    }], fallbackEvent);
  }

  const totalHrs = matched.reduce((s, e) => s + Number(e.duration || 1), 0);
  const itemsText = matched.slice(0, 6).map((e) =>
    `${e.title} (${SHORT_DAYS[e.day].toUpperCase()} ${fmtHourHuman(e.start)})`
  ).join(', ');

  return buildUnifiedEnvelope([{
    type: 'query',
    queryType: 'agenda',
    answer: `For ${scopeLabel}, you have ${matched.length} ${matched.length === 1 ? 'event' : 'events'} (${totalHrs.toFixed(1).replace(/\.0$/, '')}h): ${itemsText}.`,
    suggestedSlots: [],
    matchedEvents: matched
  }], fallbackEvent);
}

const UPDATE_CATEGORY_ALIASES = {
  class: 'classes',
  classes: 'classes',
  course: 'classes',
  courses: 'classes',
  lecture: 'classes',
  lectures: 'classes',
  study: 'study',
  'study session': 'study',
  'study sessions': 'study',
  work: 'work',
  meeting: 'work',
  meetings: 'work',
  exercise: 'exercise',
  exercises: 'exercise',
  workout: 'exercise',
  workouts: 'exercise',
  gym: 'exercise',
  appointment: 'appointments',
  appointments: 'appointments',
  personal: 'personal'
};

function matchesTimeOfDay(evStart, filter) {
  if (!filter) return true;
  if (filter === 'morning') return evStart < 12;
  if (filter === 'afternoon') return evStart >= 12 && evStart < 17;
  if (filter === 'evening' || filter === 'night') return evStart >= 17;
  return true;
}

function detectOccurrenceScopeDate(text, now) {
  const lower = String(text || '').toLowerCase();
  const hasSingleCue = /\b(?:only\s+this|just\s+this|this\s+occurrence)\b/i.test(lower)
    || /\b(?:today|tomorrow|day\s+after\s+tomorrow)\b/i.test(lower)
    || /\b\d{4}-\d{2}-\d{2}\b/.test(lower)
    || /\b\d{1,2}\/\d{1,2}\b/.test(lower)
    || /\b(?:this|next)\s+(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|wed|thu|fri|sat|sun)(?:'s|’s)?\b/i.test(lower)
    || new RegExp(`\\b(?:${Object.keys(MONTHS).join('|')})\\s+\\d{1,2}\\b`, 'i').test(lower);

  if (!hasSingleCue) return null;
  const info = extractDateAndDayInfo(text, now);
  return info.dates[0] || null;
}

function findUpdateTargets(targetPart, now, context) {
  const merged = getMergedContextEvents(context);
  const lower = targetPart.toLowerCase();
  const isBulk = /\b(?:all|every)\b/i.test(lower);
  const timeOfDay = detectTimeOfDayHint(targetPart);
  const sourceTime = extractTimeRange(targetPart, { allowVagueTimeOfDay: false });
  const dateInfo = extractDateAndDayInfo(targetPart, now);
  const sourceDays = dateInfo.days;
  const occurrenceDate = detectOccurrenceScopeDate(targetPart, now);

  let cleanQuery = targetPart
    .replace(/\b(?:all|every|only|just|my|the|back|forward|later|earlier|on|at|from|in)\b/gi, ' ')
    .replace(/\b(?:morning|afternoon|evening|night|tonight|today|tomorrow|this|next)\b/gi, ' ')
    .replace(/\b\d{4}-\d{2}-\d{2}\b/g, ' ')
    .replace(/\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/g, ' ')
    .replace(new RegExp(`\\b(?:${DAYS.join('|')}|${SHORT_DAYS.join('|')})(?:'s|’s)?\\b`, 'gi'), ' ')
    .replace(/\b\d{1,2}(?::\d{2})?\s*(?:am|pm)?\b/gi, ' ')
    .replace(/['’]s\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const candidatePool = merged.filter((ev) => {
    if (!matchesTimeOfDay(ev.start, timeOfDay)) return false;
    if (sourceTime.explicit && sourceTime.start !== null && Math.round(ev.start * 60) !== sourceTime.start) {
      return false;
    }
    if (occurrenceDate) {
      if (!doesEventOccurOnDate(ev, occurrenceDate)) return false;
    } else if (sourceDays.length) {
      if (!sourceDays.some((d) => doesEventMatchDay(ev, d))) return false;
    }
    return true;
  });

  const lowerClean = cleanQuery.toLowerCase();
  const isAllEvents = /^(?:events?|everything|entries|items|schedule)$/i.test(lowerClean) || (!lowerClean && isBulk);
  let matched = [];

  if (isAllEvents) {
    matched = candidatePool;
  } else if (UPDATE_CATEGORY_ALIASES[lowerClean]) {
    const targetCat = UPDATE_CATEGORY_ALIASES[lowerClean];
    const singularStem = lowerClean.replace(/\s+(?:sessions?|events?|classes?|meetings?|workouts?)$/i, '').replace(/s$/, '');
    matched = candidatePool.filter((ev) =>
      ev.category === targetCat ||
      String(ev.title || '').toLowerCase().includes(lowerClean) ||
      (singularStem.length > 2 && String(ev.title || '').toLowerCase().includes(singularStem))
    );
    if (!isBulk && matched.length > 1) matched = [matched[0]];
  } else {
    // Also check stripping trailing plural noun like "study sessions" -> "study"
    const strippedNoun = lowerClean.replace(/\s+(?:sessions?|events?|meetings?)$/i, '').trim();
    const preferredDay = sourceDays.length === 1 ? sourceDays[0] : null;
    const directMatches = findBestScheduleMatches(cleanQuery, candidatePool, preferredDay);
    if (directMatches.length) {
      matched = isBulk ? directMatches : [directMatches[0]];
    } else if (strippedNoun && strippedNoun !== lowerClean) {
      const nounMatches = findBestScheduleMatches(strippedNoun, candidatePool, preferredDay);
      matched = isBulk ? nounMatches : (nounMatches[0] ? [nounMatches[0]] : []);
    }
  }

  return {
    matched,
    cleanQuery,
    isBulk,
    occurrenceDate,
    sourceDays
  };
}

function handleUpdateIntent(text, now, context) {
  const lower = text.toLowerCase();
  const fallbackEvent = parseNaturalLanguage(text, now);

  const toMatch = text.match(/^(.*?)\s+\bto\b\s+(.+)$/i);
  const shiftRegexA = new RegExp(
    `^(.*?)\\s+\\b(?:by\\s+)?(${DURATION_NUM_PATTERN})\\s*(hours?|hrs?|h|minutes?|mins?|m)\\s+(later|earlier|back|forward)\\b`,
    'i'
  );
  const shiftRegexB = new RegExp(
    `^(.*?)\\s+\\b(back|forward|later|earlier)\\s+(?:by\\s+)?(${DURATION_NUM_PATTERN})\\s*(hours?|hrs?|h|minutes?|mins?|m)\\b`,
    'i'
  );
  const extendByRegex = new RegExp(
    `^(.*?)\\s+\\bby\\s+(${DURATION_NUM_PATTERN})\\s*(hours?|hrs?|h|minutes?|mins?|m)\\b`,
    'i'
  );

  const leadStrip = /^(?:(?:please|can you|could you|would you)\s+)*(?:move|reschedule|shift|push|delay|pull|bring|change|extend|shorten|rename)\s+/i;

  const shiftMatch = text.match(shiftRegexA) || text.match(shiftRegexB);
  const extendByMatch = !shiftMatch && /\b(?:extend|shorten)\b/i.test(lower) ? text.match(extendByRegex) : null;

  let targetPart = text.replace(leadStrip, '');
  let destPart = '';
  let shiftDirWord = '';
  let shiftAmountStr = '';
  let shiftUnitStr = '';

  if (shiftMatch) {
    targetPart = shiftMatch[1].replace(leadStrip, '');
    if (/^(?:back|forward|later|earlier)$/i.test(shiftMatch[2])) {
      shiftDirWord = shiftMatch[2];
      shiftAmountStr = shiftMatch[3];
      shiftUnitStr = shiftMatch[4];
    } else {
      shiftAmountStr = shiftMatch[2];
      shiftUnitStr = shiftMatch[3];
      shiftDirWord = shiftMatch[4];
    }
  } else if (extendByMatch) {
    targetPart = extendByMatch[1].replace(leadStrip, '');
    shiftAmountStr = extendByMatch[2];
    shiftUnitStr = extendByMatch[3];
  } else if (toMatch) {
    targetPart = toMatch[1].replace(leadStrip, '');
    destPart = toMatch[2];
  }

  const { matched, cleanQuery, occurrenceDate } = findUpdateTargets(targetPart, now, context);
  if (!matched.length) {
    return buildUnifiedEnvelope([{
      type: 'update',
      updates: [],
      clarificationNeeded: true,
      clarificationQuestion: `Which scheduled event would you like to update? Couldn't find a match for "${cleanQuery || targetPart}".`,
      event: fallbackEvent
    }], fallbackEvent);
  }

  const destDays = destPart ? extractDays(destPart, now) : [];
  const destTime = destPart ? extractTimeRange(destPart, { allowVagueTimeOfDay: true }) : { start: null };
  const destDur = destPart ? extractDuration(destPart) : null;
  const isRename = /\brename\b/i.test(lower) && Boolean(destPart);
  const renameTitle = isRename ? destPart.replace(/^["“]|["”]$/g, '').trim() : null;

  const updates = [];
  for (const target of matched) {
    const changes = {};
    if (shiftMatch) {
      const rawNum = numberValue(shiftAmountStr.replace(/^a\s+/i, '').trim());
      const rawAmt = rawNum * (/hour|hr|^h$/i.test(shiftUnitStr) ? 1 : 1 / 60);
      const dir = /earlier|forward/i.test(shiftDirWord) ? -1 : 1;
      changes.start = Math.max(0, Math.min(23.75, snap15(target.start + dir * rawAmt)));
    } else if (extendByMatch) {
      const rawNum = numberValue(shiftAmountStr.replace(/^a\s+/i, '').trim());
      const deltaHrs = rawNum * (/hour|hr|^h$/i.test(shiftUnitStr) ? 1 : 1 / 60);
      const dir = /\bshorten\b/i.test(lower) ? -1 : 1;
      changes.duration = Math.max(0.25, snap15((target.duration || 1) + dir * deltaHrs));
    } else if (/\b(?:extend|shorten)\b/i.test(lower)) {
      const newDur = extractDuration(destPart || text);
      if (newDur) changes.duration = Math.max(0.25, snap15(newDur / 60));
    } else if (isRename && renameTitle) {
      changes.title = renameTitle;
    }

    if (destPart && !isRename) {
      if (destDays.length) changes.day = destDays[0];
      if (destTime.start !== null) {
        changes.start = Math.min(23.75, snap15(destTime.start / 60));
        if (destTime.end !== null && !destDur) {
          const rangeMins = (destTime.end - destTime.start + 1440) % 1440 || 1440;
          changes.duration = Math.max(0.25, snap15(rangeMins / 60));
        }
      }
      if (destDur) changes.duration = Math.max(0.25, snap15(destDur / 60));
    }

    const isRecurring = target.repeat && target.repeat !== 'Once';
    const scope = isRecurring
      ? (occurrenceDate ? 'single-occurrence' : 'series')
      : 'single';

    updates.push({
      targetId: target.id,
      targetTitle: target.title,
      scope,
      occurrenceDate: scope === 'single-occurrence' ? occurrenceDate : null,
      before: {
        day: target.day,
        start: target.start,
        duration: target.duration,
        title: target.title,
        repeat: target.repeat || 'Once',
        category: target.category || 'personal'
      },
      changes
    });
  }

  const first = updates[0];
  const hasChanges = Object.keys(first.changes).length > 0;
  const repEvent = {
    ...fallbackEvent,
    title: first.changes.title || first.targetTitle,
    dayOfWeek: first.changes.day ?? first.before.day,
    recurrenceDays: [first.changes.day ?? first.before.day],
    startTime: formatClock(Math.round((first.changes.start ?? first.before.start) * 60)),
    durationMinutes: Math.round((first.changes.duration ?? first.before.duration) * 60),
    clarificationNeeded: !hasChanges
  };

  return buildUnifiedEnvelope([{
    type: 'update',
    updates,
    clarificationNeeded: !hasChanges,
    clarificationQuestion: hasChanges ? null : `What new day or time should I move "${first.targetTitle}" to?`,
    event: repEvent
  }], repEvent);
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
  const weekStartIso = toIsoDate(getStartOfWeek(now, 'mon'));
  const bestDate = best ? addDaysIso(weekStartIso, best.day) : base.startDate;
  const event = {
    ...base,
    title: base.title === 'New event' ? 'Focus session' : base.title,
    dayOfWeek: best ? best.day : base.dayOfWeek,
    date: bestDate,
    dates: bestDate ? [bestDate] : base.dates,
    startDate: bestDate,
    recurrenceDays: best ? [best.day] : base.recurrenceDays,
    startTime: best ? formatClock(Math.round(best.start * 60)) : base.startTime,
    durationMinutes: durMins,
    endTime: best ? formatClock(Math.round(best.start * 60 + durMins)) : base.endTime,
    crossesMidnight: false,
    overflowMinutes: 0,
    clarificationNeeded: !best,
    clarificationQuestion: best ? null : `No open ${durMins}-minute slot found for those days.`
  };

  return buildUnifiedEnvelope([{
    type: 'autofind',
    autofind: {
      title: event.title,
      durationMinutes: durMins,
      category: event.category,
      preferredDays,
      suggestedSlots
    },
    event
  }], event);
}

const ACTION_VERBS_PATTERN = [
  'add', 'create', 'generate', 'schedule', 'book(?!\\s+club\\b)',
  'delete', 'remove', 'cancel', 'skip',
  'move', 'reschedule', 'shift', 'push', 'delay', 'pull', 'bring', 'change', 'extend', 'shorten', 'rename',
  'find', 'auto[-\\s]?schedule',
  "what(?:'s| is| do i have)", 'show(?:\\s+me)?', 'list', 'when am i free', 'am i free'
].join('|');

function isDeleteClauseText(clause) {
  return /^(?:(?:please|can you|could you|would you)\s+)*(?:delete|remove|cancel|skip)\b/i.test(String(clause || '').trim());
}

function isQueryClauseText(clause) {
  const trimmed = String(clause || '').trim();
  const lower = trimmed.toLowerCase();
  return /^(?:what(?:'s| is| do i have)|show(?:\s+me)?|list|do i have|how busy|how many hours|when am i free|am i free|any free time)\b/i.test(lower)
    || (trimmed.endsWith('?') && /\b(?:schedule|free|busy|events?|classes?|today|tomorrow|week|mon|tue|wed|thu|fri|sat|sun)\b/i.test(lower));
}

function isUpdateClauseText(clause) {
  return /^(?:(?:please|can you|could you|would you)\s+)*(?:move|reschedule|shift|push|delay|pull|bring|change|extend|shorten|rename)\b/i.test(String(clause || '').trim());
}

function isAutofindClauseText(clause) {
  const lower = String(clause || '').toLowerCase();
  const hasExplicitClock = extractTimeRange(clause, { allowVagueTimeOfDay: false }).explicit;
  return !hasExplicitClock && /\b(?:find|auto[-\s]?schedule|fit|slot in|open slot|free window|free block|best time|whenever i(?:'m| am) free)\b/i.test(lower);
}

export function splitCompoundCommands(text, now = new Date()) {
  const normalized = String(text || '').replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim();
  if (!normalized) return [''];

  // 1. Hard separators: ';' or '\n'
  let segments = normalized.split(/[;\n]+/).map((s) => s.trim()).filter(Boolean);

  // 2. Sequence connectors: ", then", "and then", ", and then"
  segments = segments.flatMap((seg) =>
    seg.split(/,\s*(?:and\s+)?then\s+|\s+and\s+then\s+/i).map((s) => s.trim()).filter(Boolean)
  );

  // 3. ", and <action-verb>" or " and <action-verb>"
  const verbSplitRegex = new RegExp(`(?:,\\s*and|\\s+and|\\s*,)\\s+(?!schedule\\s+(?:them|it|those|each)\\b)(?=(?:${ACTION_VERBS_PATTERN})\\b)`, 'i');
  segments = segments.flatMap((seg) =>
    seg.split(verbSplitRegex).map((s) => s.trim()).filter(Boolean)
  );

  // 4. " and " or ", " separating two COMPLETE day+time+title create clauses (only if segment is NOT delete/query/update)
  segments = segments.flatMap((seg) => {
    if (isDeleteClauseText(seg) || isQueryClauseText(seg) || isUpdateClauseText(seg) || isGenerativeRandomPrompt(seg)) return [seg];
    const parts = seg.split(/\s+and\s+|,\s*/i).map((s) => s.trim()).filter(Boolean);
    if (parts.length <= 1) return [seg];
    const allCompleteCreates = parts.every((p) => {
      if (isDeleteClauseText(p) || isQueryClauseText(p) || isUpdateClauseText(p)) return false;
      const parsedPart = parseNaturalLanguage(p, now);
      return parsedPart.recurrenceDays.length > 0 && parsedPart.startTime !== null && !parsedPart.issues.includes('title');
    });
    return allCompleteCreates ? parts : [seg];
  });

  return segments.length ? segments : [normalized];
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
  meeting: 'work',
  meetings: 'work',
  exercise: 'exercise',
  exercises: 'exercise',
  workout: 'exercise',
  workouts: 'exercise',
  fitness: 'exercise',
  appointment: 'appointments',
  appointments: 'appointments',
  personal: 'personal'
};

const TRAILING_TYPE_NOUNS = ['events', 'classes', 'courses', 'lectures', 'sessions', 'meetings'];

function parseExclusionList(expr, now) {
  const excludeDays = [];
  const excludeDates = [];
  const parts = String(expr || '')
    .split(/\s*(?:,|;|&|\band\b|\bplus\b)\s*/i)
    .map((p) => p.trim())
    .filter(Boolean);

  for (const part of parts) {
    const clean = part.replace(/^(?:on|for|the)\s+/i, '').trim();
    if (!clean) continue;
    const lower = clean.toLowerCase();

    if (/^weekdays?$/i.test(lower)) {
      for (let i = 0; i < 5; i++) if (!excludeDays.includes(i)) excludeDays.push(i);
      continue;
    }
    if (/^weekends?$/i.test(lower)) {
      if (!excludeDays.includes(5)) excludeDays.push(5);
      if (!excludeDays.includes(6)) excludeDays.push(6);
      continue;
    }

    const dayIdx = DAYS.findIndex((full, idx) => full === lower || SHORT_DAYS[idx] === lower);
    if (dayIdx >= 0) {
      if (!excludeDays.includes(dayIdx)) excludeDays.push(dayIdx);
      continue;
    }

    const info = extractDateAndDayInfo(clean, now);
    if (info.dates.length) {
      for (const d of info.dates) {
        if (!excludeDates.includes(d)) excludeDates.push(d);
      }
    }
  }

  return { excludeDays, excludeDates };
}

function findWeekdayTokenIndex(token) {
  const lower = String(token || '').toLowerCase().replace(/['’]s$/i, '');
  return DAYS.findIndex((full, idx) => full === lower || SHORT_DAYS[idx] === lower);
}

function isWeekdayOnlyClause(clause) {
  const clean = String(clause || '')
    .replace(/^(?:only\s+)?(?:this|next|on)\s+/i, '')
    .replace(/['’]s$/i, '')
    .trim();
  return findWeekdayTokenIndex(clean) >= 0;
}

function isRecognizedDeleteRemainder(rem) {
  const r = String(rem || '').trim().toLowerCase().replace(/^["“]|["”]$/g, '');
  if (!r) return false;
  if (DELETE_CATEGORY_ALIASES[r]) return true;
  if (/^(?:everything|events?|items|entries|schedule)$/i.test(r)) return true;
  if (TRAILING_TYPE_NOUNS.includes(r)) return true;
  if (/^.+\s+(?:events?|items|entries|classes|courses|lectures|sessions|meetings)$/i.test(r)) return true;
  return false;
}

function parseSingleDeleteClause(rawClause, inheritedAll = false, { now = new Date(), forceSingleOccurrence = false, globalExclusions = { excludeDays: [], excludeDates: [] } } = {}) {
  let target = String(rawClause || '').replace(/\s+/g, ' ').replace(/[.!?]+$/, '').replace(/\s+please$/i, '').trim();
  const hasAll = /^(?:all|every)(?:\s|$)/i.test(target);
  if (hasAll) target = target.replace(/^(?:all|every)(?:\s+of(?=\s|$))?\s*/i, '');
  const hasOnlyThis = /^(?:only\s+this|just\s+this)\s+/i.test(target);
  target = target.replace(/^(?:only\s+this|just\s+this|my|the)\s+/i, '');

  // Check clause-level exclusion just in case
  let localExclusions = { excludeDays: [...globalExclusions.excludeDays], excludeDates: [...globalExclusions.excludeDates] };
  const exclMatch = target.match(/\s+(?:except|excluding)\s+(?:for\s+|on\s+)?(.+)$/i);
  if (exclMatch) {
    const parsed = parseExclusionList(exclMatch[1], now);
    for (const d of parsed.excludeDays) if (!localExclusions.excludeDays.includes(d)) localExclusions.excludeDays.push(d);
    for (const dt of parsed.excludeDates) if (!localExclusions.excludeDates.includes(dt)) localExclusions.excludeDates.push(dt);
    target = target.slice(0, exclMatch.index).trim();
  }

  const hasExclusions = localExclusions.excludeDays.length > 0 || localExclusions.excludeDates.length > 0;
  const all = inheritedAll || hasAll || hasExclusions;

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
    target = target.slice(0, time.index).trim();
  }

  // Extract date / occurrenceDate / dayIndex
  let dayIndex = -1;
  let occurrenceDate = null;
  let timeOfDay = null;
  let trailingTimeOfDay = false;
  const todayIso = toIsoDate(now);
  const weekStartIso = toIsoDate(getStartOfWeek(now, 'mon'));
  const monthNamesPat = Object.keys(MONTHS).join('|');

  // Check explicit "in the <tod>" or "this <tod>['s]" before weekday extraction
  const explicitTodMatch = target.match(/(?:^|\s)(?:in\s+the|this)\s+(morning|afternoon|evening|night)(?:'s|’s)?(?=\s|$)/i);
  if (explicitTodMatch) {
    timeOfDay = explicitTodMatch[1].toLowerCase();
    const afterSpan = target.slice(explicitTodMatch.index + explicitTodMatch[0].length).trim();
    trailingTimeOfDay = explicitTodMatch.index > 0 && !afterSpan;
    target = `${target.slice(0, explicitTodMatch.index)} ${afterSpan}`.replace(/\s+/g, ' ').trim();
  }

  // Check explicit trailing/leading ISO date, MM/DD, Month D, today, tomorrow, day after tomorrow
  const relDatePatterns = [
    { re: /\s+(?:on\s+)?(\d{4}-\d{2}-\d{2})$/i, fn: (m) => m[1] },
    { re: /\s+(?:on\s+)?day\s+after\s+tomorrow$/i, fn: () => addDaysIso(todayIso, 2) },
    { re: /\s+(?:on\s+)?tomorrow$/i, fn: () => addDaysIso(todayIso, 1) },
    { re: /\s+(?:on\s+)?today$/i, fn: () => todayIso },
    { re: new RegExp(`\\s+(?:on\\s+)?((?:${monthNamesPat})\\s+\\d{1,2}(?:st|nd|rd|th)?(?:,?\\s*\\d{4})?)$`, 'i'), fn: (m) => extractDateAndDayInfo(m[1], now).dates[0] },
    { re: /\s+(?:on\s+)?(\d{1,2}\/\d{1,2}(?:\/\d{2,4})?)$/i, fn: (m) => extractDateAndDayInfo(m[1], now).dates[0] }
  ];

  for (const pat of relDatePatterns) {
    const m = target.match(pat.re);
    if (m) {
      const iso = pat.fn(m);
      if (iso && isValidIsoDate(iso)) {
        occurrenceDate = iso;
        dayIndex = getMondayIndex(parseIsoDate(iso));
        target = target.slice(0, m.index).trim();
        break;
      }
    }
  }

  // Check leading date like "today's Gym" / "tomorrow's Gym"
  if (!occurrenceDate) {
    const leadRel = target.match(/^(today|tomorrow)(?:'s|’s)?\s+(.+)$/i);
    if (leadRel) {
      occurrenceDate = leadRel[1].toLowerCase() === 'tomorrow' ? addDaysIso(todayIso, 1) : todayIso;
      dayIndex = getMondayIndex(parseIsoDate(occurrenceDate));
      target = leadRel[2].trim();
    }
  }

  // Check trailing "<weekday> <morning|afternoon|evening|night>" when preceded by a recognized noun/category
  if (dayIndex < 0 && !timeOfDay) {
    const dayTodRegex = new RegExp(`^(.+?)\\s+(?:on\\s+)?(?:(this|next)\\s+)?(${DAYS.join('|')}|${SHORT_DAYS.join('|')})\\s+(morning|afternoon|evening|night)$`, 'i');
    const dayTodMatch = target.match(dayTodRegex);
    if (dayTodMatch && isRecognizedDeleteRemainder(dayTodMatch[1])) {
      const idx = findWeekdayTokenIndex(dayTodMatch[3]);
      if (idx >= 0) {
        dayIndex = idx;
        if (dayTodMatch[2] || hasOnlyThis || forceSingleOccurrence) {
          const offset = dayTodMatch[2]?.toLowerCase() === 'next' ? 7 + idx : idx;
          occurrenceDate = addDaysIso(weekStartIso, offset);
        }
        timeOfDay = dayTodMatch[4].toLowerCase();
        trailingTimeOfDay = true;
        target = dayTodMatch[1].trim();
      }
    }
  }

  // Check trailing "on [this|next] <weekday>" or bare trailing "<weekday>"
  if (dayIndex < 0) {
    const dayOnMatch = target.match(/\s+on\s+(?:(this|next)\s+)?([a-z]+)$/i);
    if (dayOnMatch) {
      const idx = findWeekdayTokenIndex(dayOnMatch[2]);
      if (idx >= 0) {
        dayIndex = idx;
        if (dayOnMatch[1] || hasOnlyThis || forceSingleOccurrence) {
          const offset = dayOnMatch[1]?.toLowerCase() === 'next' ? 7 + idx : idx;
          occurrenceDate = addDaysIso(weekStartIso, offset);
        }
        target = target.slice(0, dayOnMatch.index).trim();
      }
    }
  }

  // Trailing bare weekday e.g. "Math class Monday"
  if (dayIndex < 0) {
    const bareTrailingDay = target.match(/\s+(?:(this|next)\s+)?([a-z]+)$/i);
    if (bareTrailingDay) {
      const idx = findWeekdayTokenIndex(bareTrailingDay[2]);
      if (idx >= 0) {
        dayIndex = idx;
        if (bareTrailingDay[1] || hasOnlyThis || forceSingleOccurrence) {
          const offset = bareTrailingDay[1]?.toLowerCase() === 'next' ? 7 + idx : idx;
          occurrenceDate = addDaysIso(weekStartIso, offset);
        }
        target = target.slice(0, bareTrailingDay.index).trim();
      }
    }
  }

  // Leading "[this|next] <weekday>['s] <title>" e.g. "Thursday's Gym", "Wednesday gym"
  if (dayIndex < 0) {
    const leadingDay = target.match(/^(?:(this|next)\s+)?([a-z]+)(?:'s|’s)?\s+(.+)$/i);
    if (leadingDay) {
      const idx = findWeekdayTokenIndex(leadingDay[2]);
      if (idx >= 0) {
        dayIndex = idx;
        if (leadingDay[1] || hasOnlyThis || forceSingleOccurrence || /['’]s$/i.test(leadingDay[0].split(/\s+/)[0])) {
          const offset = leadingDay[1]?.toLowerCase() === 'next' ? 7 + idx : idx;
          occurrenceDate = addDaysIso(weekStartIso, offset);
        }
        target = leadingDay[3].trim();
      }
    }
  }

  // Bare time-of-day qualifier when stripping it leaves a recognized category/plural type noun
  if (!timeOfDay) {
    const leadBareTod = target.match(/^(morning|afternoon|evening|night)(?:'s|’s)?\s+(.+)$/i);
    if (leadBareTod && isRecognizedDeleteRemainder(leadBareTod[2])) {
      timeOfDay = leadBareTod[1].toLowerCase();
      target = leadBareTod[2].trim();
    } else {
      const trailBareTod = target.match(/^(.+?)\s+(morning|afternoon|evening|night)$/i);
      if (trailBareTod && isRecognizedDeleteRemainder(trailBareTod[1])) {
        timeOfDay = trailBareTod[2].toLowerCase();
        trailingTimeOfDay = true;
        target = trailBareTod[1].trim();
      }
    }
  }

  // Bare weekday only? (Handled in parseDeleteCommand propagation, or returns question if standalone)
  if (dayIndex < 0 && isWeekdayOnlyClause(target)) {
    const mod = target.match(/^(?:this|next)\s+/i)?.[0]?.trim().toLowerCase() || '';
    const idx = findWeekdayTokenIndex(target.replace(/^(?:this|next|on)\s+/i, ''));
    return {
      weekdayOnly: true,
      dayIndex: idx,
      occurrenceDate: mod || hasOnlyThis || forceSingleOccurrence
        ? addDaysIso(weekStartIso, mod === 'next' ? 7 + idx : idx)
        : null,
      startMinutes,
      timeOfDay,
      all,
      excludeDays: localExclusions.excludeDays,
      excludeDates: localExclusions.excludeDates
    };
  }

  if (/^everything$/i.test(target.trim()) || ((all || Boolean(timeOfDay)) && /^(?:events?|everything|entries|items|schedule)$/i.test(target.trim()))) {
    return {
      title: target.trim() || 'events',
      all: true,
      matchAllEvents: true,
      category: null,
      dayIndex,
      startMinutes,
      timeOfDay,
      occurrenceDate,
      excludeDays: localExclusions.excludeDays,
      excludeDates: localExclusions.excludeDates,
      _trailingTimeOfDay: trailingTimeOfDay
    };
  }

  const qualifiedEventsMatch = target.match(/^(.+?)\s+(?:types?\s+of\s+)?(?:even|events?|entries|items)$/i);
  const qualifiedWithEvents = Boolean(qualifiedEventsMatch);
  let cleaned = (qualifiedEventsMatch ? qualifiedEventsMatch[1] : target)
    .trim()
    .replace(/^["“]|["”]$/g, '');

  // Check trailing plural type noun (classes, courses, lectures, sessions, meetings) when preceded by a subject
  let trailingNounFound = null;
  const pluralNounMatch = cleaned.match(/^(.+?)\s+(classes|courses|lectures|sessions|meetings)$/i);
  if (pluralNounMatch) {
    trailingNounFound = pluralNounMatch[2].toLowerCase();
    cleaned = pluralNounMatch[1].trim();
  }

  if (!/[\p{L}\p{N}]/u.test(cleaned)) {
    return { question: 'Which event should I remove? Give me its title, for example “Delete all Gym events”.' };
  }

  const lowerTitle = cleaned.toLowerCase();
  let category = DELETE_CATEGORY_ALIASES[lowerTitle] || null;
  if (!category && lowerTitle === 'gym' && (qualifiedWithEvents || trailingNounFound === 'sessions')) {
    category = 'exercise';
  }

  const isPluralOrCategoryTod = Boolean(timeOfDay) && (
    Boolean(category)
    || qualifiedWithEvents
    || Boolean(trailingNounFound)
    || /^(?:events?|meetings|classes|courses|lectures|sessions|workouts|appointments|exercises)$/i.test(lowerTitle)
  );

  return {
    title: cleaned,
    all: all || isPluralOrCategoryTod,
    matchAllEvents: false,
    category,
    dayIndex,
    startMinutes,
    timeOfDay,
    occurrenceDate,
    excludeDays: localExclusions.excludeDays,
    excludeDates: localExclusions.excludeDates,
    _trailingNoun: qualifiedWithEvents ? 'events' : trailingNounFound,
    _trailingTimeOfDay: trailingTimeOfDay
  };
}

export function parseDeleteCommand(text, context = {}) {
  const now = context?.currentDate ? (parseIsoDate(context.currentDate) || new Date()) : new Date();
  const command = String(text || '').trim().match(/^(?:(?:please|can you|could you|would you)\s+)*(delete|remove|cancel|skip)\b\s*(.*)$/isu);
  if (!command) return null;

  const verb = command[1].toLowerCase();
  const forceSingleOccurrence = verb === 'skip';

  let body = command[2].replace(/\s+/g, ' ').replace(/[.!?]+$/, '').replace(/\s+please$/i, '').trim();
  const globalAll = /^all(?:\s|$)/i.test(body);

  // Extract trailing global except/excluding clause before splitting targets
  let globalExclusions = { excludeDays: [], excludeDates: [] };
  const globalExclMatch = body.match(/\s+(?:except|excluding)\s+(?:for\s+|on\s+)?(.+)$/i);
  if (globalExclMatch) {
    globalExclusions = parseExclusionList(globalExclMatch[1], now);
    body = body.slice(0, globalExclMatch.index).trim();
  }

  // Split multi-target lists like "all gym and all class", "gym, chemistry lab", "Monday and Wednesday gym"
  const rawClauses = body
    .split(/\s*(?:,|;|&|\band\b|\bplus\b)\s*/i)
    .map((c) => c.trim())
    .filter(Boolean);

  if (!rawClauses.length) {
    return { question: 'Which event should I remove? Give me its title, for example “Delete all Gym events”.' };
  }

  // Check if final clause has a trailing type noun (events/classes/courses/lectures/sessions/meetings) to propagate (E1)
  const lastRaw = rawClauses[rawClauses.length - 1];
  const trailingNounRegex = new RegExp(`\\b(${TRAILING_TYPE_NOUNS.join('|')})(?=\\s*(?:on\\s+|at\\s+|in\\s+the\\s+|this\\s+|$))`, 'i');
  const lastNounMatch = lastRaw.match(trailingNounRegex);
  const sharedTrailingNoun = lastNounMatch ? lastNounMatch[1].toLowerCase() : null;

  const parsedClauses = [];
  for (let i = 0; i < rawClauses.length; i++) {
    let clauseText = rawClauses[i];
    // Propagate trailing type noun to earlier clauses that are not weekday-only and don't already have a type noun
    if (sharedTrailingNoun && i < rawClauses.length - 1 && !isWeekdayOnlyClause(clauseText)) {
      const hasOwnNoun = /\b(?:event|events|class|classes|course|courses|lecture|lectures|session|sessions|meeting|meetings|everything|entries|items)\b/i.test(clauseText);
      if (!hasOwnNoun) {
        // Insert before trailing "on <day>" / "at <time>" / "in the <tod>" if present, else append
        const qualIdx = clauseText.search(/\s+(?:(?:on|at)\s+|(?:in\s+the|this)\s+(?:morning|afternoon|evening|night)\b)/i);
        clauseText = qualIdx >= 0
          ? `${clauseText.slice(0, qualIdx)} ${sharedTrailingNoun}${clauseText.slice(qualIdx)}`
          : `${clauseText} ${sharedTrailingNoun}`;
      }
    }

    const parsed = parseSingleDeleteClause(clauseText, globalAll, { now, forceSingleOccurrence, globalExclusions });
    if (parsed.question) return { question: parsed.question };
    parsedClauses.push(parsed);
  }

  // Propagate leading/trailing weekday-only clauses & trailing day/time qualifiers (E1)
  const resolvedTargets = [];
  for (let i = 0; i < parsedClauses.length; i++) {
    const cur = parsedClauses[i];
    if (cur.weekdayOnly) {
      // Find nearest following non-weekdayOnly clause first ("Monday and Wednesday gym"), else preceding ("gym on Monday and Wednesday")
      const template = parsedClauses.slice(i + 1).find((c) => !c.weekdayOnly)
        || parsedClauses.slice(0, i).reverse().find((c) => !c.weekdayOnly);
      if (!template) {
        return { question: 'Which event should I remove? Give me its title, for example “Delete Gym on Monday”.' };
      }
      resolvedTargets.push({
        title: template.title,
        all: template.all || cur.all,
        matchAllEvents: template.matchAllEvents,
        category: template.category,
        dayIndex: cur.dayIndex,
        startMinutes: cur.startMinutes ?? template.startMinutes,
        timeOfDay: cur.timeOfDay || template.timeOfDay || null,
        occurrenceDate: cur.occurrenceDate || template.occurrenceDate,
        excludeDays: cur.excludeDays.length ? cur.excludeDays : template.excludeDays,
        excludeDates: cur.excludeDates.length ? cur.excludeDates : template.excludeDates
      });
    } else {
      const { _trailingNoun, _trailingTimeOfDay, ...cleanTarget } = cur;
      void _trailingNoun;
      void _trailingTimeOfDay;
      resolvedTargets.push(cleanTarget);
    }
  }

  // Propagate trailing dayIndex / occurrenceDate / startMinutes / timeOfDay backward to earlier targets that lack them ("delete gym and study on Friday")
  const lastClause = parsedClauses[parsedClauses.length - 1];
  const lastTarget = resolvedTargets[resolvedTargets.length - 1];
  if (resolvedTargets.length > 1 && lastTarget) {
    for (let i = 0; i < resolvedTargets.length - 1; i++) {
      if (resolvedTargets[i].dayIndex < 0 && lastTarget.dayIndex >= 0 && !parsedClauses[i]?.weekdayOnly) {
        resolvedTargets[i].dayIndex = lastTarget.dayIndex;
      }
      if (!resolvedTargets[i].occurrenceDate && lastTarget.occurrenceDate && !parsedClauses[i]?.weekdayOnly) {
        resolvedTargets[i].occurrenceDate = lastTarget.occurrenceDate;
      }
      if (resolvedTargets[i].startMinutes === null && lastTarget.startMinutes !== null) {
        resolvedTargets[i].startMinutes = lastTarget.startMinutes;
      }
      if (!resolvedTargets[i].timeOfDay && lastTarget.timeOfDay && lastClause?._trailingTimeOfDay) {
        resolvedTargets[i].timeOfDay = lastTarget.timeOfDay;
      }
    }
  }

  const first = resolvedTargets[0];
  const anySingleOcc = forceSingleOccurrence || resolvedTargets.some((t) => Boolean(t.occurrenceDate));
  const mode = anySingleOcc ? 'single-occurrence' : 'series';
  const uniqueTitles = [...new Set(resolvedTargets.map((t) => t.title))];
  const hasExclusions = globalExclusions.excludeDays.length > 0
    || globalExclusions.excludeDates.length > 0
    || resolvedTargets.some((t) => (t.excludeDays?.length || 0) > 0 || (t.excludeDates?.length || 0) > 0);

  return {
    title: uniqueTitles.join(', '),
    all: resolvedTargets.length > 1 || resolvedTargets.some((t) => t.all) || hasExclusions,
    mode,
    occurrenceDate: first.occurrenceDate || resolvedTargets.find((t) => t.occurrenceDate)?.occurrenceDate || null,
    excludeDays: globalExclusions.excludeDays.length ? globalExclusions.excludeDays : (first.excludeDays || []),
    excludeDates: globalExclusions.excludeDates.length ? globalExclusions.excludeDates : (first.excludeDates || []),
    dayIndex: first.dayIndex,
    startMinutes: first.startMinutes,
    timeOfDay: first.timeOfDay || null,
    targets: resolvedTargets,
    question: null
  };
}

function passesDeleteScheduleFilters(event, target) {
  const repeat = normalizeRepeatLabel(event.repeat);
  const excludeDays = Array.isArray(target.excludeDays) ? target.excludeDays : [];
  const excludeDates = Array.isArray(target.excludeDates) ? target.excludeDates : [];

  if (target.timeOfDay) {
    if (!matchesTimeOfDay(event.start, target.timeOfDay)) return false;
  }

  if (target.startMinutes !== null && target.startMinutes !== undefined) {
    if (Math.round(event.start * 60) !== target.startMinutes) return false;
  }

  if (target.occurrenceDate) {
    if (excludeDates.includes(target.occurrenceDate)) return false;
    return doesEventOccurOnDate(event, target.occurrenceDate);
  }

  if (target.dayIndex >= 0) {
    if (!doesEventMatchDay(event, target.dayIndex)) return false;
  }

  if (excludeDays.length) {
    if (repeat !== 'Daily' && repeat !== 'Weekdays' && excludeDays.includes(event.day)) {
      return false;
    }
  }

  if (excludeDates.length) {
    if (repeat === 'Once' && event.startDate && excludeDates.includes(event.startDate)) {
      return false;
    }
  }

  return true;
}

function matchSingleDeleteTarget(target, events) {
  if (target.matchAllEvents) {
    return events.filter((event) => passesDeleteScheduleFilters(event, target));
  }

  const title = String(target.title || '').toLowerCase();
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
    if (!passesDeleteScheduleFilters(event, target)) return false;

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
    const normalizedTarget = {
      ...target,
      timeOfDay: target.timeOfDay !== undefined ? target.timeOfDay : (command?.timeOfDay ?? null),
      occurrenceDate: target.occurrenceDate ?? command?.occurrenceDate ?? null,
      excludeDays: target.excludeDays ?? command?.excludeDays ?? [],
      excludeDates: target.excludeDates ?? command?.excludeDates ?? []
    };
    const hits = matchSingleDeleteTarget(normalizedTarget, events);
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

export function detectDensityAdjustmentIntent(text) {
  const s = String(text || '').trim();
  if (!s || s.split(/\s+/).length > 8) return null;
  if (extractTimeRange(s).start !== null) return null;
  if (extractDateAndDayInfo(s, new Date()).days.length > 0) return null;
  if (/^(?:(?:please|make\s+it|add|need|give\s+me|a\s+bit|way|much|even)\s+)*(?:more\s+density|higher\s+density|increase\s+density|boost\s+density|more\s+dense|denser|busier|more\s+packed|fuller\s+(?:week|schedule))\b/i.test(s)) {
    return 'more';
  }
  if (/^(?:(?:please|make\s+it|a\s+bit|way|much)\s+)*(?:less\s+density|lower\s+density|reduce\s+density|less\s+dense|less\s+crowded|less\s+busy|lighter\s+(?:week|schedule)|sparser|too\s+(?:crowded|busy|packed|dense))\b/i.test(s)) {
    return 'less';
  }
  return null;
}

export function isGenerativeRandomPrompt(text) {
  const s = String(text || '').trim();
  if (!s) return false;
  if (
    extractTimeRange(s).start !== null &&
    !/\brandom(?:ly)?\s+(?:assigned\s+|chosen\s+|picked\s+)?(?:days?|dates?|times?|slots?|hours?|lengths?|durations?|events?|types?|kinds?)\b/i.test(s)
  ) {
    return false;
  }

  const hasGenericMoreOrBulkEvents =
    /^(?:(?:please|can you|could you|would you)\s+)*(?:add|create|generate|make|populate|fill|schedule|put)\b.*\b(?:more\s+events|(?:\d+|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty)\s+(?:more\s+)?(?:events?|activities|items?|blocks?|sessions?))\b/i.test(s)
    || /\b(?:add|generate|create|schedule)\s+(?:(?:\d+|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty)\s+)?more\b(?:\s+to\s+(?:the\s+|my\s+)?(?:schedule|week|calendar))?/i.test(s);
  if (hasGenericMoreOrBulkEvents && (extractDateAndDayInfo(s, new Date()).days.length === 0 || /\bmore\b/i.test(s))) {
    return true;
  }

  if (!/\b(?:random|randomly|arbitrary|mock|dummy|sample|varying|varied)\b/i.test(s)) return false;

  const hasTypedCount = /\b(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty)\s+(?:(?:random|different|various|varied|varying|distinct|unique|sample|mock|dummy|types?|kinds?|category|categories|of|[a-z]+)\s+){0,5}(?:events?|items?|activities|blocks?|sessions?|tasks?|classes|workouts?|meetings?|lectures?)\b/i.test(s);
  const hasRandomDimension = /\brandom(?:ly)?\s+(?:assigned\s+|chosen\s+|picked\s+|spread\s+)?(?:days?|dates?|times?|slots?|hours?|schedules?|lengths?|durations?)\b/i.test(s)
    || /\brandom\s+time\s+and\s+lengths?\b/i.test(s);
  const hasSpreadRandom = /\b(?:spread|scatter|distribute)\b[\s\S]*\b(?:random|varying|varied|around)\b/i.test(s)
    || /\b(?:random|varying|varied)\b[\s\S]*\b(?:spread|scatter|distribute)\b/i.test(s);
  const hasGenerateRandomVerb = /^(?:(?:please|can you|could you|would you)\s+)*(?:add|create|generate|make|schedule|populate|fill|build)\b.*\b(?:random|sample|mock|dummy)\s+(?:(?:types?|kinds?)\s+(?:of\s+)?)?(?:events?|schedule|week|timetable|calendar|activities|sessions?|blocks?|tasks?)\b/i.test(s);
  return hasTypedCount || hasRandomDimension || hasSpreadRandom || hasGenerateRandomVerb;
}

const RANDOM_EVENT_TEMPLATES = {
  classes: [
    { title: 'Calculus lecture', durationMinutes: 75, location: 'Hall B · 204' },
    { title: 'Chemistry lab', durationMinutes: 90, location: 'Science Wing 110' },
    { title: 'History seminar', durationMinutes: 60, location: 'Humanities 105' },
    { title: 'Computer architecture', durationMinutes: 75, location: 'Eng Room 302' }
  ],
  study: [
    { title: 'Deep study session', durationMinutes: 90, location: 'Quiet Desk' },
    { title: 'Flashcard review', durationMinutes: 45, location: 'Library Pod 2' },
    { title: 'Problem set practice', durationMinutes: 60, location: 'Study Lounge' },
    { title: 'Reading & notes', durationMinutes: 60, location: 'Desk' }
  ],
  work: [
    { title: 'Project sprint sync', durationMinutes: 45, location: 'Room 4B' },
    { title: 'Client deliverables', durationMinutes: 90, location: 'Studio' },
    { title: 'Design review', durationMinutes: 60, location: 'Boardroom' },
    { title: 'Inbox & planning', durationMinutes: 30, location: 'Workspace' }
  ],
  exercise: [
    { title: 'Strength & gym', durationMinutes: 60, location: 'Campus Rec' },
    { title: 'Evening run', durationMinutes: 45, location: 'River Trail' },
    { title: 'Mobility & yoga', durationMinutes: 45, location: 'Studio A' },
    { title: 'Lap swim', durationMinutes: 60, location: 'Aquatics Center' }
  ],
  appointments: [
    { title: 'Dental checkup', durationMinutes: 45, location: 'Health Clinic' },
    { title: 'Advisor check-in', durationMinutes: 30, location: 'Office 210' },
    { title: 'Optometrist visit', durationMinutes: 45, location: 'Downtown Care' },
    { title: 'Mentorship coffee', durationMinutes: 45, location: 'Campus Cafe' }
  ],
  personal: [
    { title: 'Grocery run & prep', durationMinutes: 60, location: 'Fresh Market' },
    { title: 'Reading break', durationMinutes: 45, location: 'Sunroom' },
    { title: 'Dinner with friends', durationMinutes: 90, location: 'Oak Bistro' },
    { title: 'Weekly reset', durationMinutes: 45, location: 'Home' }
  ]
};

const ALL_PLANNER_CATEGORIES = ['classes', 'study', 'work', 'exercise', 'appointments', 'personal'];

function detectRandomRequestedCategories(lower) {
  const found = [];
  if (/\b(?:class|classes|lecture|lectures|course|courses|lab|labs)\b/i.test(lower)) found.push('classes');
  if (/\b(?:study|studying|homework|revision|reading|focus)\b/i.test(lower)) found.push('study');
  if (/\b(?:work|meeting|meetings|shift|project|sync)\b/i.test(lower)) found.push('work');
  if (/\b(?:gym|workout|workouts|exercise|exercises|run|yoga|sport|sports)\b/i.test(lower)) found.push('exercise');
  if (/\b(?:appointment|appointments|doctor|dentist|clinic)\b/i.test(lower)) found.push('appointments');
  if (/\bpersonal\b/i.test(lower)) found.push('personal');
  return found.length ? found : ALL_PLANNER_CATEGORIES;
}

function shuffleWithRng(list, rng) {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function parseFrequencyToken(token) {
  const lower = String(token || '').trim().toLowerCase();
  if (lower === 'once') return 1;
  if (lower === 'twice') return 2;
  if (lower === 'thrice') return 3;
  const n = Math.round(numberValue(lower));
  return Number.isFinite(n) && n > 0 ? n : 1;
}

function handleGenerativeRandomCreate(text, now, context = {}) {
  const lower = text.toLowerCase();
  const rng = typeof context.randomFn === 'function' ? context.randomFn : Math.random;

  // 1. Extract per-event weekly multiplier (e.g. "each event occurs 10 time a week") BEFORE extracting typeCount
  const freqNumPat = '(\\d+|once|twice|thrice|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty)';
  const freqPatterns = [
    new RegExp(`\\beach(?:\\s+(?:event|type|kind|item|activity|one|of\\s+them))?\\s+(?:(?:occurs?|happens?|repeats?|scheduled|appears?|runs?|is)\\s+)?${freqNumPat}\\s*(?:x|times?)\\b(?:\\s*(?:a|per|each|every|in\\s+a|this)\\s+week)?`, 'i'),
    new RegExp(`\\b${freqNumPat}\\s*(?:x|times?)\\s*(?:(?:a|per|each|every)\\s+week\\s+)?(?:each|per\\s+(?:event|type|kind|activity))\\b`, 'i'),
    /\beach(?:\s+(?:event|type|kind|item|activity|one))?\s+(?:(?:occurs?|happens?|repeats?)\s+)?(once|twice|thrice)\b(?:\s*(?:a|per|each|every)\s+week)?/i
  ];
  let perEventOccurrences = 1;
  let textForTypeCount = text;
  for (const pat of freqPatterns) {
    const fm = text.match(pat);
    if (fm) {
      perEventOccurrences = Math.max(1, Math.min(21, parseFrequencyToken(fm[1])));
      textForTypeCount = text.replace(fm[0], ' ').replace(/\s+/g, ' ').trim();
      break;
    }
  }

  // 2. Extract number of distinct event types (K) from remaining text
  const isDensityMore = detectDensityAdjustmentIntent(text) === 'more';
  const countRegex = /\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty)\s+(?!minutes?|mins?|hours?|hrs?|days?|weeks?|times?\b)(?:(?:more|random|different|various|varied|varying|distinct|unique|sample|mock|dummy|types?|kinds?|categories|category|of|[a-z]+)\s+){0,5}(?:events?|items?|activities|blocks?|sessions?|tasks?|classes|workouts?|meetings?|lectures?)\b/i;
  const moreCountRegex = /\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty)\s+more\b/i;
  const countMatch = textForTypeCount.match(countRegex) || textForTypeCount.match(moreCountRegex);
  const parsedCount = countMatch ? Math.round(numberValue(countMatch[1])) : (perEventOccurrences > 1 ? 3 : (isDensityMore ? 10 : 5));
  const typeCount = Math.max(1, Math.min(30, Number.isFinite(parsedCount) && parsedCount > 0 ? parsedCount : 5));

  const MAX_GENERATIVE_ITEMS = 60;
  if (typeCount * perEventOccurrences > MAX_GENERATIVE_ITEMS) {
    perEventOccurrences = Math.max(1, Math.floor(MAX_GENERATIVE_ITEMS / typeCount));
  }
  const totalCount = typeCount * perEventOccurrences;

  const categories = detectRandomRequestedCategories(lower);
  const dateInfo = extractDateAndDayInfo(text, now);
  const candidateDays = dateInfo.days.length ? dateInfo.days : [0, 1, 2, 3, 4, 5, 6];
  const explicitDuration = extractDuration(text);
  const wantsRandomDuration = !explicitDuration && (
    isDensityMore
    || /\brandom(?:ly)?\s+(?:[a-z]+\s+(?:and|&)\s+)?(?:lengths?|durations?|spans?)\b/i.test(text)
    || /\b(?:varying|varied|different|arbitrary)\b[\s\S]{0,25}\b(?:lengths?|durations?|spans?)\b/i.test(text)
    || /\btime\s+and\s+lengths?\b/i.test(text)
  );
  const recurrence = perEventOccurrences > 1 ? 'once' : extractRecurrence(text, null);

  const startHour = Number.isFinite(Number(context.startHour)) ? Number(context.startHour) : 8;
  const endHour = Number.isFinite(Number(context.endHour)) ? Number(context.endHour) : 20;
  const anchorWeekObj = (typeof context.weekStart === 'string' && parseIsoDate(context.weekStart)) || getStartOfWeek(now, 'mon');
  const mondayIso = toIsoDate(getStartOfWeek(anchorWeekObj, 'mon'));

  // Seed working busy schedule from existing occurrences so generated items never collide
  const workingBusy = Array.isArray(context.scheduleContext)
    ? context.scheduleContext.map((ev) => ({
      day: ev.day,
      start: Number(ev.start),
      duration: Number(ev.duration) || 1,
      templateIdx: -1
    }))
    : [];

  // Select K distinct event templates across requested/shuffled categories
  const shuffledCats = shuffleWithRng(categories, rng);
  const shuffledPools = Object.fromEntries(
    shuffledCats.map((cat) => [cat, shuffleWithRng(RANDOM_EVENT_TEMPLATES[cat] || RANDOM_EVENT_TEMPLATES.personal, rng)])
  );
  const catCursor = Object.fromEntries(shuffledCats.map((c) => [c, 0]));
  const selectedTemplates = [];
  for (let k = 0; k < typeCount; k++) {
    const category = shuffledCats[k % shuffledCats.length];
    const pool = shuffledPools[category];
    const idx = catCursor[category];
    const baseTpl = pool[idx % pool.length];
    catCursor[category] = idx + 1;
    const suffix = idx >= pool.length ? ` #${Math.floor(idx / pool.length) + 1}` : '';
    selectedTemplates.push({
      title: `${baseTpl.title}${suffix}`,
      durationMinutes: baseTpl.durationMinutes || 60,
      location: baseTpl.location,
      category
    });
  }

  const baseDurPool = totalCount >= 20 ? [30, 45, 60, 75, 90] : [30, 45, 60, 75, 90, 105, 120];
  const shuffledDurs = shuffleWithRng(baseDurPool, rng);

  const perTemplateDayCounts = Array.from({ length: typeCount }, () => Array(7).fill(0));
  const dayBusyHours = Array(7).fill(0);
  for (const b of workingBusy) {
    if (b.day >= 0 && b.day < 7) dayBusyHours[b.day] += b.duration;
  }

  const pickRandomOpenStart = (day, boundStart, boundEnd, durHours, templateIdx) => {
    const first = snap15(boundStart);
    const last = snap15(boundEnd - durHours);
    if (last < first - 0.001) return null;

    const allFree = [];
    const spacedFromSameType = [];
    for (let s = first; s <= last + 0.001; s = Number((s + 0.25).toFixed(2))) {
      const clashes = workingBusy.some(
        (b) => b.day === day && b.start < s + durHours - 0.001 && b.start + b.duration > s + 0.001
      );
      if (clashes) continue;
      allFree.push(s);
      const sameTypeClose = workingBusy.some(
        (b) => b.day === day && b.templateIdx === templateIdx
          && b.start < s + durHours + 0.249 && b.start + b.duration > s - 0.249
      );
      if (!sameTypeClose) spacedFromSameType.push(s);
    }

    const candidates = spacedFromSameType.length ? spacedFromSameType : allFree;
    if (!candidates.length) return null;
    return candidates[Math.floor(rng() * candidates.length)];
  };

  const items = [];
  for (let m = 0; m < perEventOccurrences; m++) {
    for (let k = 0; k < typeCount; k++) {
      const tpl = selectedTemplates[k];
      const durMins = explicitDuration
        || (wantsRandomDuration
          ? shuffledDurs[(k * 2 + m + Math.floor(rng() * 2)) % shuffledDurs.length]
          : tpl.durationMinutes);
      const durHours = Math.max(0.25, snap15(durMins / 60));

      const dayOrder = candidateDays
        .map((d) => ({
          day: d,
          sameTpl: perTemplateDayCounts[k][d],
          load: dayBusyHours[d],
          jitter: rng()
        }))
        .sort((a, b) => (a.sameTpl - b.sameTpl) || (a.load - b.load) || (a.jitter - b.jitter))
        .map((x) => x.day);

      let pickedDay = dayOrder[0];
      let pickedStart = null;

      // 1. Try user day bounds [startHour, endHour] with balanced day distribution
      for (const d of dayOrder) {
        const s = pickRandomOpenStart(d, startHour, endHour, durHours, k);
        if (s !== null) {
          pickedDay = d;
          pickedStart = s;
          break;
        }
      }

      // 2. Widen bounds [7, 22] so high-count weeks (e.g. 30+ events) stay overlap-free
      if (pickedStart === null) {
        const wideStart = Math.min(7, startHour);
        const wideEnd = Math.max(22, endHour);
        for (const d of dayOrder) {
          const s = pickRandomOpenStart(d, wideStart, wideEnd, durHours, k);
          if (s !== null) {
            pickedDay = d;
            pickedStart = s;
            break;
          }
        }
      }

      // 3. Full 24h fallback [0, 23.75]
      if (pickedStart === null) {
        for (const d of dayOrder) {
          const s = pickRandomOpenStart(d, 0, 23.75, durHours, k);
          if (s !== null) {
            pickedDay = d;
            pickedStart = s;
            break;
          }
        }
      }

      if (pickedStart === null) {
        pickedDay = dayOrder[0];
        pickedStart = Math.max(0, Math.min(23.75 - durHours, startHour));
      }

      workingBusy.push({ day: pickedDay, start: pickedStart, duration: durHours, templateIdx: k });
      perTemplateDayCounts[k][pickedDay] += 1;
      dayBusyHours[pickedDay] += durHours;

      const startMinutes = Math.round(pickedStart * 60);
      const endMinutes = startMinutes + durMins;
      const dateIso = addDaysIso(mondayIso, pickedDay);

      items.push({
        title: tpl.title,
        dayOfWeek: pickedDay,
        date: dateIso,
        dates: [dateIso],
        startTime: formatClock(startMinutes),
        endTime: formatClock(endMinutes),
        durationMinutes: durMins,
        crossesMidnight: startMinutes + durMins > 1440,
        overflowMinutes: Math.max(0, startMinutes + durMins - 1440),
        recurrence,
        recurrenceDays: [pickedDay],
        excludeDays: [],
        exdates: [],
        startDate: dateIso,
        endDate: null,
        location: tpl.location,
        notes: null,
        category: tpl.category,
        reminderMinutes: null,
        clarificationNeeded: false,
        clarificationQuestion: null,
        issues: []
      });
    }
  }

  items.sort((a, b) => a.dayOfWeek - b.dayOfWeek || a.startTime.localeCompare(b.startTime));

  return {
    action: { type: 'create', items },
    fallbackEvent: items[0] || null
  };
}

function parseSingleCommandClause(clause, now, context) {
  const text = String(clause || '').trim();
  const densityDir = detectDensityAdjustmentIntent(text);
  if (densityDir === 'more') {
    return handleGenerativeRandomCreate(text, now, context);
  }
  if (densityDir === 'less') {
    return {
      action: {
        type: 'reply',
        message: 'Tell me how you would like to lighten your week, or pick a quick adjustment below.',
        suggestions: ['Clear Friday afternoon', 'Delete all personal events', 'Keep weekends free']
      },
      fallbackEvent: null
    };
  }
  if (isGenerativeRandomPrompt(text)) {
    return handleGenerativeRandomCreate(text, now, context);
  }
  const fallbackEvent = parseNaturalLanguage(text, now);

  if (isDeleteClauseText(text)) {
    const deleteCommand = parseDeleteCommand(text, { ...context, currentDate: toIsoDate(now) });
    return {
      action: { type: 'delete', deleteCommand },
      fallbackEvent
    };
  }

  if (isQueryClauseText(text)) {
    const queryRes = handleQueryIntent(text, now, context);
    return {
      action: queryRes.actions[0],
      fallbackEvent: queryRes.event
    };
  }

  if (isUpdateClauseText(text)) {
    const updateRes = handleUpdateIntent(text, now, context);
    return {
      action: updateRes.actions[0],
      fallbackEvent: updateRes.event
    };
  }

  if (isAutofindClauseText(text)) {
    const autoRes = handleAutofindIntent(text, now, context);
    return {
      action: autoRes.actions[0],
      fallbackEvent: autoRes.event
    };
  }

  return {
    action: { type: 'create', items: [fallbackEvent] },
    fallbackEvent
  };
}

export function parsePlannerCommand(input, context = {}) {
  const text = String(input || '').replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim();
  const now = context.currentDate ? (parseIsoDate(context.currentDate) || new Date()) : new Date();
  const clauses = splitCompoundCommands(text, now);

  if (clauses.length === 1) {
    const single = parseSingleCommandClause(clauses[0], now, context);
    return buildUnifiedEnvelope([single.action], single.fallbackEvent);
  }

  const parsedClauses = clauses.map((c) => parseSingleCommandClause(c, now, context));
  const actions = parsedClauses.map((p) => p.action);
  return buildUnifiedEnvelope(actions, parsedClauses[0]?.fallbackEvent || null);
}
