import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {
  MAX_BATCH_ITEMS,
  compileGenerateBatch,
  compileRescheduleBulk,
  resolveFuzzyEventTarget
} from '../schedule-solver.mjs';

function makeSeededRng(seed = 123456789) {
  let s = seed >>> 0;
  return () => {
    s = (1664525 * s + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function hhmmToHours(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  return h + m / 60;
}

function assertNoOverlaps(intervals) {
  const byDay = new Map();
  for (const iv of intervals) {
    if (!byDay.has(iv.day)) byDay.set(iv.day, []);
    byDay.get(iv.day).push(iv);
  }
  for (const [day, list] of byDay.entries()) {
    const sorted = [...list].sort((a, b) => a.start - b.start);
    for (let i = 1; i < sorted.length; i++) {
      const prev = sorted[i - 1];
      const curr = sorted[i];
      assert.ok(
        prev.start + prev.duration <= curr.start + 0.001,
        `Overlap on day ${day}: [${prev.start}, ${prev.start + prev.duration}] vs [${curr.start}, ${curr.start + curr.duration}]`
      );
    }
  }
}

test('schedule-solver.mjs is pure ESM importing only ./calendar-engine.mjs with zero Node builtins or browser globals', async () => {
  const source = await fs.readFile(new URL('../schedule-solver.mjs', import.meta.url), 'utf8');
  const importMatches = [...source.matchAll(/^\s*import\s+[\s\S]*?\s+from\s+['"]([^'"]+)['"]/gm)].map((m) => m[1]);
  assert.deepEqual(importMatches, ['./calendar-engine.mjs']);
  assert.equal(/\bnode:/.test(source), false);
  const codeOnly = source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '')
    .replace(/(['"`])(?:\\.|(?!\1).)*\1/g, '""');
  assert.equal(/\b(?:fetch|window|document|process|require)\b/.test(codeOnly), false);
  assert.equal(MAX_BATCH_ITEMS, 60);
});

test('resolveFuzzyEventTarget handles #N aliases, out-of-range #N, exact IDs, prefix Jaccard, punctuation, and day tie-breaking', () => {
  const events = [
    { id: 'ev-1', title: 'Math class', day: 0, start: 9, duration: 1 },
    { id: 'ev-2', title: 'Chemistry lab', day: 1, start: 14, duration: 2 },
    { id: 'ev-3', eventId: 'evt-alias-3', title: 'Team sync', day: 0, start: 11, duration: 0.5 },
    { id: 'ev-4', title: 'Team sync', day: 3, start: 11, duration: 0.5 },
    { id: 'ev-5', title: 'Abacus club', day: 4, start: 16, duration: 1 }
  ];

  // #2 alias (string, object targetId, object index)
  assert.equal(resolveFuzzyEventTarget('#2', events)?.id, 'ev-2');
  assert.equal(resolveFuzzyEventTarget({ targetId: '#2' }, events)?.id, 'ev-2');
  assert.equal(resolveFuzzyEventTarget({ index: 2 }, events)?.id, 'ev-2');

  // Out-of-range #99 and #0 return null immediately unless non-#N title is given
  assert.equal(resolveFuzzyEventTarget('#99', events), null);
  assert.equal(resolveFuzzyEventTarget('#0', events), null);
  assert.equal(resolveFuzzyEventTarget({ targetId: '#99', targetTitle: '#99' }, events), null);
  assert.equal(resolveFuzzyEventTarget({ targetId: '#99', targetTitle: 'Math class' }, events)?.id, 'ev-1');

  // Exact ID (id and eventId)
  assert.equal(resolveFuzzyEventTarget('ev-1', events)?.id, 'ev-1');
  assert.equal(resolveFuzzyEventTarget({ targetId: 'evt-alias-3' }, events)?.id, 'ev-3');

  // Prefix-aware Jaccard ("chem lab" -> "Chemistry lab")
  assert.equal(resolveFuzzyEventTarget('chem lab', events)?.id, 'ev-2');

  // Prefix minLen >= 3 guard ("ab xyz" must not match "Abacus club")
  assert.equal(resolveFuzzyEventTarget('ab xyz', events), null);

  // Punctuation-only query returns null (no 0/0 NaN match)
  assert.equal(resolveFuzzyEventTarget('???', events), null);
  assert.equal(resolveFuzzyEventTarget('...', events), null);

  // Day tie-breaker (+30) distinguishes duplicate titles on different days
  assert.equal(resolveFuzzyEventTarget({ title: 'Team sync', day: 3 }, events)?.id, 'ev-4');
  assert.equal(resolveFuzzyEventTarget({ targetTitle: 'Team sync', before: { day: 0 } }, events)?.id, 'ev-3');
});

test('compileGenerateBatch places 3 groups x 10 = 30 random-length slots with 0 overlaps', () => {
  const existing = [
    { id: 'busy-1', day: 0, start: 9, duration: 2 },
    { id: 'busy-2', day: 2, start: 13, duration: 1.5 },
    { id: 'busy-3', day: 4, start: 10, duration: 3 }
  ];

  const res = compileGenerateBatch(
    {
      groups: [
        { title: 'Pottery Studio', category: 'personal', location: 'Clay Lab', count: 10, durationMinutes: null },
        { title: 'Piano Practice', category: 'study', reminderMinutes: 0, count: 10, durationMinutes: null },
        { title: 'Strength Training', category: 'exercise', count: 10, durationMinutes: null }
      ],
      days: [0, 1, 2, 3, 4, 5, 6],
      durationMode: 'random',
      durationRange: [30, 90],
      timeWindow: [8, 20],
      spreadMode: 'balanced',
      recurrence: 'once',
      avoidConflicts: true
    },
    {
      weekStart: '2026-11-30',
      scheduleContext: existing,
      randomFn: makeSeededRng(42)
    }
  );

  assert.equal(res.items.length, 30);
  assert.equal(res.unplacedCount, 0);
  assert.match(res.compilerNote, /3 group\(s\) -> 30 conflict-free slot\(s\)/);

  const countsByTitle = new Map();
  const generatedIntervals = [];
  for (const item of res.items) {
    countsByTitle.set(item.title, (countsByTitle.get(item.title) || 0) + 1);
    assert.ok(item.durationMinutes >= 30 && item.durationMinutes <= 90);
    assert.equal(item.durationMinutes % 15, 0);
    assert.equal(item.crossesMidnight, false);
    assert.equal(item.overflowMinutes, 0);
    assert.equal(item.clarificationNeeded, false);
    assert.deepEqual(item.issues, []);
    if (item.title === 'Piano Practice') {
      assert.equal(item.reminderMinutes, 0);
    }
    if (item.title === 'Pottery Studio') {
      assert.equal(item.location, 'Clay Lab');
    }
    generatedIntervals.push({
      day: item.dayOfWeek,
      start: hhmmToHours(item.startTime),
      duration: item.durationMinutes / 60
    });
  }

  assert.equal(countsByTitle.get('Pottery Studio'), 10);
  assert.equal(countsByTitle.get('Piano Practice'), 10);
  assert.equal(countsByTitle.get('Strength Training'), 10);
  assertNoOverlaps([...existing, ...generatedIntervals]);
});

test('compileGenerateBatch honors duration precedence, 60-item cap, Sunday week anchor, widening, and full-week guard', () => {
  // 1. Duration precedence & Sunday-start week anchor
  const sunRes = compileGenerateBatch(
    {
      groups: [
        { title: 'Fixed 45m', count: 2, durationMinutes: 45 },
        { title: 'Random Pool', count: 2, durationMinutes: null }
      ],
      days: [6, 0], // Sun (6), Mon (0)
      durationMode: 'random',
      durationRange: [30, 90]
    },
    {
      weekStart: '2026-11-29', // Sunday!
      randomFn: makeSeededRng(7)
    }
  );
  assert.equal(sunRes.items.length, 4);
  for (const it of sunRes.items) {
    if (it.title === 'Fixed 45m') assert.equal(it.durationMinutes, 45);
    if (it.dayOfWeek === 6) assert.equal(it.date, '2026-11-29');
    if (it.dayOfWeek === 0) assert.equal(it.date, '2026-11-30');
  }

  // Fixed mode fallback to 60m when durationMinutes is null
  const fixedRes = compileGenerateBatch(
    {
      groups: [{ title: 'Default Hour', count: 2, durationMinutes: null }],
      durationMode: 'fixed'
    },
    { weekStart: '2026-11-30', randomFn: makeSeededRng(1) }
  );
  assert.ok(fixedRes.items.every((it) => it.durationMinutes === 60));

  // 2. 60-item proportional cap
  const capped = compileGenerateBatch(
    {
      groups: [
        { title: 'A', count: 40 },
        { title: 'B', count: 40 },
        { title: 'C', count: 40 }
      ]
    },
    { weekStart: '2026-11-30', randomFn: makeSeededRng(9) }
  );
  assert.equal(capped.items.length, 60);
  assert.equal(capped.items.filter((i) => i.title === 'A').length, 20);
  assert.equal(capped.items.filter((i) => i.title === 'B').length, 20);
  assert.equal(capped.items.filter((i) => i.title === 'C').length, 20);

  // 3. Tier 1-4 auto-widening when [8, 20] is full on Monday
  const widened = compileGenerateBatch(
    {
      groups: [{ title: 'Late Slot', count: 1, durationMinutes: 60 }],
      days: [0],
      timeWindow: [8, 20]
    },
    {
      weekStart: '2026-11-30',
      scheduleContext: [{ id: 'block', day: 0, start: 8, duration: 12 }],
      randomFn: makeSeededRng(3)
    }
  );
  assert.equal(widened.items.length, 1);
  assert.equal(widened.widenedCount, 1);
  assert.equal(widened.unplacedCount, 0);
  assert.match(widened.compilerNote, /1 widened/);

  // 4. Full-week unplaceable guard skips without overlap
  const fullWeekBusy = [0, 1, 2, 3, 4, 5, 6].map((d) => ({
    id: `full-${d}`,
    day: d,
    start: 0,
    duration: 24
  }));
  const fullRes = compileGenerateBatch(
    { groups: [{ title: 'Impossible', count: 3, durationMinutes: 60 }] },
    { weekStart: '2026-11-30', scheduleContext: fullWeekBusy, randomFn: makeSeededRng(5) }
  );
  assert.equal(fullRes.items.length, 0);
  assert.equal(fullRes.unplacedCount, 3);
  assert.match(fullRes.compilerNote, /3 skipped: week full/);
});

test('compileRescheduleBulk clear_window clears Friday afternoon including Daily/Weekdays recurring occurrences without collisions', () => {
  const allEvents = [
    {
      id: 'daily-standup',
      title: 'Daily Check-in',
      day: 0,
      start: 14,
      duration: 0.5,
      repeat: 'Daily',
      category: 'work',
      color: 'peach',
      location: 'Zoom',
      notes: 'Quick sync',
      reminderMinutes: 10
    },
    {
      id: 'weekdays-study',
      title: 'Afternoon Drill',
      day: 0,
      start: 15,
      duration: 1,
      repeat: 'Weekdays',
      category: 'study'
    },
    {
      id: 'fri-dentist',
      title: 'Dentist',
      day: 4,
      start: 16,
      duration: 1,
      repeat: 'Once',
      category: 'appointments'
    },
    // Future-week Once event NOT in scheduleContext must not block active week slots
    {
      id: 'future-once',
      title: 'Future Conference',
      day: 0,
      start: 8,
      duration: 12,
      repeat: 'Once',
      startDate: '2026-12-21'
    }
  ];

  // Active week scheduleContext (Mon Nov 30 .. Sun Dec 6, 2026)
  const scheduleContext = [
    ...[0, 1, 2, 3, 4, 5, 6].map((d) => ({
      id: 'daily-standup',
      eventId: 'daily-standup',
      title: 'Daily Check-in',
      day: d,
      sourceDay: 0,
      start: 14,
      duration: 0.5,
      repeat: 'Daily',
      dateIso: `2026-12-0${d === 0 ? '0' : ''}`.replace('2026-12-00', '2026-11-30')
    })),
    ...[0, 1, 2, 3, 4].map((d) => ({
      id: 'weekdays-study',
      eventId: 'weekdays-study',
      title: 'Afternoon Drill',
      day: d,
      sourceDay: 0,
      start: 15,
      duration: 1,
      repeat: 'Weekdays'
    })),
    {
      id: 'fri-dentist',
      eventId: 'fri-dentist',
      title: 'Dentist',
      day: 4,
      start: 16,
      duration: 1,
      repeat: 'Once',
      dateIso: '2026-12-04'
    }
  ];
  // Fix exact ISO dates for scheduleContext
  const weekIsos = ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06'];
  for (const occ of scheduleContext) {
    occ.dateIso = weekIsos[occ.day];
  }

  const res = compileRescheduleBulk(
    {
      selector: { ids: [], titles: [], categories: [], days: [], timeOfDay: null },
      strategy: 'clear_window',
      clearWindow: { days: [4], start: 13, end: 18 },
      targetDays: [0, 1, 2, 3, 4]
    },
    allEvents,
    {
      weekStart: '2026-11-30',
      startHour: 8,
      endHour: 20,
      scheduleContext
    }
  );

  assert.equal(res.matchedCount, 3);
  assert.equal(res.movedCount, 3);
  assert.equal(res.skippedCount, 0);

  const byId = new Map(res.updates.map((u) => [u.targetId, u]));
  const standupUpd = byId.get('daily-standup');
  assert.equal(standupUpd.scope, 'single-occurrence');
  assert.equal(standupUpd.occurrenceDate, '2026-12-04');
  assert.equal(standupUpd.before.day, 4);
  assert.equal(standupUpd.before.color, 'peach');
  assert.equal(standupUpd.before.location, 'Zoom');
  assert.equal(standupUpd.before.notes, 'Quick sync');
  assert.equal(standupUpd.before.reminderMinutes, 10);

  const drillUpd = byId.get('weekdays-study');
  assert.equal(drillUpd.scope, 'single-occurrence');
  assert.equal(drillUpd.occurrenceDate, '2026-12-04');

  const dentistUpd = byId.get('fri-dentist');
  assert.equal(dentistUpd.scope, 'single');
  assert.equal(dentistUpd.occurrenceDate, null);

  // None of the moved updates land inside Friday [13, 18]
  for (const u of res.updates) {
    if (u.changes.day === 4) {
      assert.ok(u.changes.start + u.before.duration <= 13 || u.changes.start >= 18);
    }
  }

  // Moved slots do not overlap remaining non-moved occurrences in scheduleContext
  const remainingBusy = scheduleContext.filter((o) => {
    const u = byId.get(o.eventId);
    if (!u) return true;
    if (u.scope === 'single-occurrence') return o.day !== 4;
    return false;
  });
  const movedIntervals = res.updates.map((u) => ({
    day: u.changes.day,
    start: u.changes.start,
    duration: u.before.duration
  }));
  assertNoOverlaps([...remainingBusy, ...movedIntervals]);
});

test('compileRescheduleBulk handles clear_window fallback, pack_morning, pack_afternoon, shift_delta, move_to_open_slots, and unplaceable guard', () => {
  // 1. clear_window fallback from selector.days + selector.timeOfDay, plus empty clear_window guard
  const missingCw = compileRescheduleBulk({ strategy: 'clear_window', selector: {} }, []);
  assert.equal(missingCw.updates.length, 0);
  assert.match(missingCw.compilerNote, /no target window specified/);

  const fallbackCw = compileRescheduleBulk(
    {
      strategy: 'clear_window',
      selector: { days: [4], timeOfDay: 'afternoon' },
      targetDays: [0, 1]
    },
    [{ id: 'ev-fri', title: 'Review', day: 4, start: 14, duration: 1, repeat: 'Once' }],
    { weekStart: '2026-11-30' }
  );
  assert.equal(fallbackCw.movedCount, 1);
  assert.notEqual(fallbackCw.updates[0].changes.day, 4);

  // 2. pack_morning
  const morningRes = compileRescheduleBulk(
    {
      strategy: 'pack_morning',
      selector: { days: [0] },
      targetDays: [0]
    },
    [
      { id: 'm1', title: 'Afternoon Lecture', day: 0, start: 15, duration: 1, repeat: 'Once' },
      { id: 'm2', title: 'Evening Study', day: 0, start: 18, duration: 1, repeat: 'Once' }
    ],
    { weekStart: '2026-11-30', startHour: 8, endHour: 20 }
  );
  assert.equal(morningRes.movedCount, 2);
  assert.ok(morningRes.updates.every((u) => u.changes.day === 0 && u.changes.start >= 8 && u.changes.start < 12));

  // 3. pack_afternoon
  const afternoonRes = compileRescheduleBulk(
    {
      strategy: 'pack_afternoon',
      selector: { days: [1] },
      targetDays: [1]
    },
    [{ id: 'a1', title: 'Early Task', day: 1, start: 8, duration: 1, repeat: 'Once' }],
    { weekStart: '2026-11-30', startHour: 8, endHour: 20 }
  );
  assert.equal(afternoonRes.movedCount, 1);
  assert.ok(afternoonRes.updates[0].changes.start >= 12 && afternoonRes.updates[0].changes.start < 17);

  // 4. shift_delta with conflict avoidance falling back to nearest open 15m slot
  const shiftRes = compileRescheduleBulk(
    {
      strategy: 'shift_delta',
      deltaMinutes: 60,
      selector: { ids: ['s1'] }
    },
    [
      { id: 's1', title: 'Shift Me', day: 2, start: 10, duration: 1, repeat: 'Once' },
      { id: 's2', title: 'Blocker', day: 2, start: 11, duration: 1, repeat: 'Once' }
    ],
    { weekStart: '2026-11-30', startHour: 8, endHour: 20 }
  );
  assert.equal(shiftRes.movedCount, 1);
  // Ideal 11:00 is blocked by s2 [11, 12]; nearest open slot that actually moves forward is 12:00
  assert.equal(shiftRes.updates[0].changes.day, 2);
  assert.equal(shiftRes.updates[0].changes.start, 12);

  // 5. move_to_open_slots balancing across targetDays
  const openRes = compileRescheduleBulk(
    {
      strategy: 'move_to_open_slots',
      selector: { titles: ['Move'] },
      targetDays: [0, 1]
    },
    [
      { id: 'o1', title: 'Move A', day: 4, start: 14, duration: 2, repeat: 'Once' },
      { id: 'o2', title: 'Move B', day: 4, start: 16, duration: 2, repeat: 'Once' }
    ],
    { weekStart: '2026-11-30', startHour: 8, endHour: 20 }
  );
  assert.equal(openRes.movedCount, 2);
  assert.notEqual(openRes.updates[0].changes.day, openRes.updates[1].changes.day);

  // 6. Unplaceable-week guard skips instead of forcing overlapping move
  const fullWeek = [0, 1, 2, 3, 4, 5, 6].map((d) => ({
    id: `blk-${d}`,
    title: 'Booked',
    day: d,
    start: 0,
    duration: 24,
    repeat: 'Once'
  }));
  const targetEv = { id: 'mv-1', title: 'Need Slot', day: 0, start: 9, duration: 1, repeat: 'Once' };
  const unplaceable = compileRescheduleBulk(
    {
      strategy: 'clear_window',
      clearWindow: { days: [0], start: 8, end: 12 }
    },
    [targetEv, ...fullWeek.slice(1)],
    {
      weekStart: '2026-11-30',
      scheduleContext: [
        { id: 'mv-1', eventId: 'mv-1', day: 0, start: 9, duration: 1 },
        { id: 'blk-0a', day: 0, start: 0, duration: 9 },
        { id: 'blk-0b', day: 0, start: 10, duration: 14 },
        ...fullWeek.slice(1)
      ]
    }
  );
  assert.equal(unplaceable.matchedCount, 1);
  assert.equal(unplaceable.movedCount, 0);
  assert.equal(unplaceable.skippedCount, 1);
  assert.deepEqual(unplaceable.updates, []);
});
