const DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const NUMBER_WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, half: 0.5 };

function numberValue(value) {
  const normalized = String(value).toLowerCase();
  return NUMBER_WORDS[normalized] ?? Number(normalized);
}

function parseClock(hourText, minuteText = '0', meridiem = '') {
  let hour = numberValue(hourText);
  const minute = Number(minuteText);
  if (!Number.isFinite(hour) || !Number.isFinite(minute) || hour > 23 || minute > 59) return null;
  const period = meridiem.toLowerCase();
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

function extractTimeRange(text) {
  const range = text.match(/\b(?:from\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*(?:-|–|—|to|until)\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b/i);
  if (range) {
    const endPeriod = range[6] || range[3] || '';
    return { start: parseClock(range[1], range[2], range[3]), end: parseClock(range[4], range[5], endPeriod), match: range[0] };
  }
  const single = text.match(/\b(?:at|around|by|from|starting\s+at|start\s+at)?\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i) || text.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/);
  return single ? { start: parseClock(single[1], single[2], single[3]), end: null, match: single[0] } : { start: null, end: null, match: '' };
}

function extractDuration(text) {
  const match = text.match(/\b(one|two|three|four|five|six|seven|eight|nine|ten|\d+(?:\.\d+)?)\s*(hours?|hrs?|h|minutes?|mins?|m)\b/i);
  if (!match) return null;
  const amount = numberValue(match[1]);
  return /hour|hr|\bh$/i.test(match[2]) ? Math.round(amount * 60) : Math.round(amount);
}

function extractRecurrence(text, dayOfWeek) {
  const lower = text.toLowerCase();
  if (/every\s+other\s+week|every\s+2\s+weeks|biweekly|fortnightly/.test(lower)) return 'biweekly';
  if (/every\s+weekday|weekdays/.test(lower)) return 'weekdays';
  if (/every\s+day|daily/.test(lower)) return 'daily';
  if (/every\s+week|weekly|each\s+week/.test(lower) || dayOfWeek !== null && /every|each|recurring|repeat/.test(lower)) return 'weekly';
  return 'once';
}

function extractDays(text) {
  const lower = text.toLowerCase();
  const days = DAYS.map((day, index) => lower.includes(day) ? index : -1).filter(index => index >= 0);
  if (/weekdays|every weekday/.test(lower)) return [0, 1, 2, 3, 4];
  return [...new Set(days)];
}

function extractReminder(text) {
  const match = text.toLowerCase().match(/(?:remind|notification|alert).*?(\d+)\s*(minute|minutes|min|hour|hours|day|days)\s*before/);
  if (!match) return null;
  const amount = Number(match[1]);
  return /hour/.test(match[2]) ? amount * 60 : /day/.test(match[2]) ? amount * 1440 : amount;
}

export function parseNaturalLanguage(input, now = new Date()) {
  const original = String(input || '').trim();
  const text = original.replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim();
  const lower = text.toLowerCase();
  const dayIndexes = extractDays(text);
  const dayOfWeek = dayIndexes.length === 1 ? dayIndexes[0] : null;
  const times = extractTimeRange(text);
  const duration = extractDuration(text);
  const rangeDuration = times.start !== null && times.end !== null ? (times.end - times.start + 1440) % 1440 : null;
  const durationMinutes = rangeDuration ?? duration;
  const recurrence = extractRecurrence(text, dayOfWeek);
  const reminders = extractReminder(text);
  const category = /basketball|gym|workout|exercise|run|sport|football|swim/.test(lower) ? 'exercise' : /class|lecture|lab|lesson/.test(lower) ? 'classes' : /study|homework|revision|exam/.test(lower) ? 'study' : /work|meeting|shift/.test(lower) ? 'work' : /doctor|dentist|appointment/.test(lower) ? 'appointments' : 'personal';
  const title = text.replace(/\b\d{1,2}(?::\d{2}|\s+\d{2})(?:\s*(?:am|pm))?\b|\b\d{1,2}\s*(?:am|pm)\b/gi, '').replace(/\b\d+(?:\.\d+)?\s*(?:hours?|hrs?|h|minutes?|mins?|m)\b/gi, '').replace(/\b(?:every|each|week|weekly|weekday|weekdays|other|biweekly|daily|tomorrow|today|at|around|from|until|to|for|starting|start|remind|me|about|before|after|hour|hours|hr|hrs|minute|minutes|min|mins)\b/gi, '').replace(/\b(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/gi, '').replace(/[^a-zA-Z0-9]+/g, ' ').trim();
  const issues = [];
  if (!title) issues.push('title');
  if (times.start === null) issues.push('start time');
  if (!dayIndexes.length && !/today|tomorrow/.test(lower)) issues.push('day or date');
  if (dayIndexes.length > 1 && recurrence === 'once') issues.push('whether this applies to all listed days');
  if (durationMinutes === null) issues.push('duration or end time');
  const startDate = /tomorrow/.test(lower) ? new Date(now.getTime() + 86400000).toISOString().slice(0, 10) : /today/.test(lower) ? now.toISOString().slice(0, 10) : null;
  return { title: title || 'New event', dayOfWeek, date: startDate, startTime: formatClock(times.start), endTime: formatClock(times.end ?? (times.start !== null && durationMinutes !== null ? times.start + durationMinutes : null)), durationMinutes, recurrence, recurrenceDays: dayIndexes, startDate, endDate: null, location: null, notes: null, category, reminderMinutes: reminders, clarificationNeeded: issues.length > 0, clarificationQuestion: issues.length ? `Please specify the ${issues.slice(0, 2).join(' and ')}.` : null, issues };
}
