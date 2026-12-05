/* ==========================================================================
   Smart Week Planner — RFC 5545 .ics Import / Export Codec
   ========================================================================== */

import {
  CATEGORY_TO_COLOR,
  getMondayIndex,
  isValidIsoDate,
  normalizeEventRecord,
  snap15,
  toIsoDate
} from './calendar-engine.mjs';

function escapeIcsText(val) {
  return String(val || '')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

function unescapeIcsText(val) {
  return String(val || '')
    .replace(/\\n/gi, '\n')
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .replace(/\\\\/g, '\\');
}

function formatIcsDateTime(dateObj, floatHour) {
  const mins = Math.round(floatHour * 60);
  const d = new Date(dateObj.getFullYear(), dateObj.getMonth(), dateObj.getDate(), Math.floor(mins / 60), mins % 60, 0);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}T${pad(d.getHours())}${pad(d.getMinutes())}00`;
}

function formatIsoAsIcsDateTime(isoStr, floatHour) {
  const [y, m, d] = isoStr.split('-').map(Number);
  return formatIcsDateTime(new Date(y, m - 1, d), floatHour);
}

function parseIcsDateTime(valueStr) {
  const clean = String(valueStr || '').trim();
  // YYYYMMDDTHHMMSSZ or YYYYMMDDTHHMMSS
  const dtMatch = clean.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?(Z)?$/i);
  if (dtMatch) {
    const [, y, m, d, hh, mm, ss = '00', isUtc] = dtMatch;
    const dateObj = isUtc
      ? new Date(Date.UTC(Number(y), Number(m) - 1, Number(d), Number(hh), Number(mm), Number(ss)))
      : new Date(Number(y), Number(m) - 1, Number(d), Number(hh), Number(mm), Number(ss));
    return {
      dateIso: toIsoDate(dateObj),
      hourFloat: dateObj.getHours() + dateObj.getMinutes() / 60,
      dayIndex: getMondayIndex(dateObj),
      isAllDay: false,
      ms: dateObj.getTime()
    };
  }
  // All-day YYYYMMDD
  const dMatch = clean.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (dMatch) {
    const [, y, m, d] = dMatch;
    const dateObj = new Date(Number(y), Number(m) - 1, Number(d), 9, 0, 0);
    return {
      dateIso: toIsoDate(dateObj),
      hourFloat: 9,
      dayIndex: getMondayIndex(dateObj),
      isAllDay: true,
      ms: dateObj.getTime()
    };
  }
  return null;
}

function parseAlarmTriggerMinutes(triggerVal) {
  const str = String(triggerVal || '').trim().toUpperCase();
  // Negative offset before event: -PT15M, -PT1H, -PT1H30M, -P1D
  const m = str.match(/^-P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?/);
  if (m && (m[1] || m[2] || m[3])) {
    const days = Number(m[1] || 0);
    const hours = Number(m[2] || 0);
    const mins = Number(m[3] || 0);
    return days * 1440 + hours * 60 + mins;
  }
  if (/^-?PT?0+[MS]?$/.test(str)) return 0;
  return null;
}

function parseRrule(rruleStr) {
  const parts = Object.fromEntries(
    String(rruleStr || '').split(';').map((seg) => {
      const idx = seg.indexOf('=');
      return idx > 0 ? [seg.slice(0, idx).toUpperCase(), seg.slice(idx + 1).toUpperCase()] : [seg.toUpperCase(), ''];
    })
  );
  let repeat = 'Once';
  if (parts.FREQ === 'DAILY') {
    repeat = 'Daily';
  } else if (parts.FREQ === 'WEEKLY') {
    if (parts.INTERVAL === '2') repeat = 'Biweekly';
    else if (parts.BYDAY && parts.BYDAY.includes('MO') && parts.BYDAY.includes('TU') && parts.BYDAY.includes('WE') && parts.BYDAY.includes('TH') && parts.BYDAY.includes('FR') && !parts.BYDAY.includes('SA') && !parts.BYDAY.includes('SU')) {
      repeat = 'Weekdays';
    } else {
      repeat = 'Weekly';
    }
  }

  let endDate = null;
  if (parts.UNTIL) {
    const parsedUntil = parseIcsDateTime(parts.UNTIL);
    if (parsedUntil) endDate = parsedUntil.dateIso;
  }
  return { repeat, endDate };
}

function inferCategory(summary, categories) {
  const text = `${summary} ${categories}`.toLowerCase();
  if (/gym|run|workout|basketball|sport|yoga|swim|exercise/.test(text)) return 'exercise';
  if (/class|lecture|lab|lesson|math|chemistry|physics|seminar/.test(text)) return 'classes';
  if (/study|homework|revision|exam|focus|reading/.test(text)) return 'study';
  if (/work|meeting|project|standup|shift|sync/.test(text)) return 'work';
  if (/doctor|dentist|appointment|clinic/.test(text)) return 'appointments';
  return 'personal';
}

export function parseIcsText(icsText, fallbackWeekStart = new Date(), weekStartPref = 'mon') {
  const unfolded = String(icsText || '')
    .replace(/\r\n/g, '\n')
    .replace(/\n[ \t]/g, '');
  const lines = unfolded.split('\n');

  const parsedEvents = [];
  let inEvent = false;
  let inAlarm = false;
  let cur = null;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    if (line === 'BEGIN:VEVENT') {
      inEvent = true;
      inAlarm = false;
      cur = { exdates: [], reminderMinutes: null };
      continue;
    }
    if (line === 'END:VEVENT') {
      if (inEvent && cur && cur.dtStart) {
        const dtStart = cur.dtStart;
        const dtEnd = cur.dtEnd;
        let durationHours = 1;
        if (dtEnd && !dtStart.isAllDay) {
          const diffHrs = (dtEnd.ms - dtStart.ms) / 3600000;
          if (diffHrs > 0 && diffHrs <= 16) {
            durationHours = Math.max(0.25, snap15(diffHrs));
          }
        }
        const category = inferCategory(cur.summary || '', cur.categories || '');
        const repeat = cur.repeat || 'Once';
        const ev = normalizeEventRecord({
          id: cur.uid ? cur.uid.replace(/@smartweekplanner$/i, '') : `ics-${parsedEvents.length}-${Date.now()}`,
          uid: cur.uid || undefined,
          title: cur.summary || 'Imported event',
          day: dtStart.dayIndex,
          start: snap15(dtStart.hourFloat),
          duration: durationHours,
          color: CATEGORY_TO_COLOR[category] || 'mint',
          category,
          repeat,
          startDate: dtStart.dateIso,
          boundedStart: repeat === 'Once' || repeat === 'Biweekly',
          endDate: cur.endDate || null,
          exdates: cur.exdates,
          location: cur.location || '',
          notes: cur.description || '',
          reminderMinutes: cur.reminderMinutes
        }, parsedEvents.length, fallbackWeekStart, weekStartPref);
        parsedEvents.push(ev);
      }
      inEvent = false;
      inAlarm = false;
      cur = null;
      continue;
    }
    if (!inEvent || !cur) continue;

    if (line === 'BEGIN:VALARM') {
      inAlarm = true;
      continue;
    }
    if (line === 'END:VALARM') {
      inAlarm = false;
      continue;
    }

    const colonIdx = line.indexOf(':');
    if (colonIdx <= 0) continue;
    const rawKey = line.slice(0, colonIdx);
    const propName = rawKey.split(';')[0].toUpperCase();
    const val = line.slice(colonIdx + 1);

    if (inAlarm) {
      if (propName === 'TRIGGER') {
        const mins = parseAlarmTriggerMinutes(val);
        if (mins !== null && cur.reminderMinutes === null) {
          cur.reminderMinutes = mins;
        }
      }
      continue;
    }

    if (propName === 'UID') cur.uid = val.trim();
    else if (propName === 'SUMMARY') cur.summary = unescapeIcsText(val);
    else if (propName === 'LOCATION') cur.location = unescapeIcsText(val);
    else if (propName === 'DESCRIPTION') cur.description = unescapeIcsText(val);
    else if (propName === 'CATEGORIES') cur.categories = unescapeIcsText(val);
    else if (propName === 'DTSTART') cur.dtStart = parseIcsDateTime(val);
    else if (propName === 'DTEND') cur.dtEnd = parseIcsDateTime(val);
    else if (propName === 'RRULE') {
      const rr = parseRrule(val);
      cur.repeat = rr.repeat;
      cur.endDate = rr.endDate;
    } else if (propName === 'EXDATE') {
      for (const item of val.split(',')) {
        const parsedEx = parseIcsDateTime(item);
        if (parsedEx) cur.exdates.push(parsedEx.dateIso);
      }
    }
  }

  return parsedEvents;
}

export function serializeIcsEvents(events, resolveDateForDayFn) {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Smart Week Planner//EN',
    'CALSCALE:GREGORIAN'
  ];

  const now = new Date();
  const stamp = formatIcsDateTime(now, now.getHours() + now.getMinutes() / 60);

  for (const ev of events) {
    const startStr = isValidIsoDate(ev.startDate)
      ? formatIsoAsIcsDateTime(ev.startDate, ev.start)
      : formatIcsDateTime(resolveDateForDayFn(ev.day), ev.start);
    const endStr = isValidIsoDate(ev.startDate)
      ? formatIsoAsIcsDateTime(ev.startDate, ev.start + ev.duration)
      : formatIcsDateTime(resolveDateForDayFn(ev.day), ev.start + ev.duration);

    lines.push('BEGIN:VEVENT');
    lines.push(`UID:${ev.uid || `${ev.id}@smartweekplanner`}`);
    lines.push(`DTSTAMP:${stamp}`);
    lines.push(`DTSTART:${startStr}`);
    lines.push(`DTEND:${endStr}`);
    lines.push(`SUMMARY:${escapeIcsText(ev.title)}`);
    if (ev.location) lines.push(`LOCATION:${escapeIcsText(ev.location)}`);
    if (ev.notes) lines.push(`DESCRIPTION:${escapeIcsText(ev.notes)}`);

    const untilSuffix = isValidIsoDate(ev.endDate)
      ? `;UNTIL=${ev.endDate.replace(/-/g, '')}T235959`
      : '';

    if (ev.repeat === 'Weekly') lines.push(`RRULE:FREQ=WEEKLY${untilSuffix}`);
    else if (ev.repeat === 'Biweekly') lines.push(`RRULE:FREQ=WEEKLY;INTERVAL=2${untilSuffix}`);
    else if (ev.repeat === 'Daily') lines.push(`RRULE:FREQ=DAILY${untilSuffix}`);
    else if (ev.repeat === 'Weekdays') lines.push(`RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR${untilSuffix}`);

    if (Array.isArray(ev.exdates) && ev.exdates.length) {
      const formattedEx = ev.exdates.filter(isValidIsoDate).map((d) => formatIsoAsIcsDateTime(d, ev.start));
      if (formattedEx.length) lines.push(`EXDATE:${formattedEx.join(',')}`);
    }

    if (ev.reminderMinutes !== null && ev.reminderMinutes !== undefined && Number.isFinite(Number(ev.reminderMinutes))) {
      lines.push('BEGIN:VALARM');
      lines.push('ACTION:DISPLAY');
      lines.push(`DESCRIPTION:${escapeIcsText(ev.title)}`);
      lines.push(`TRIGGER:-PT${Math.max(0, Math.round(Number(ev.reminderMinutes)))}M`);
      lines.push('END:VALARM');
    }

    lines.push('END:VEVENT');
  }

  lines.push('END:VCALENDAR');
  return lines.join('\r\n');
}
