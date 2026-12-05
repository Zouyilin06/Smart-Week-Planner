import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addDaysIso,
  detectConflicts,
  doesEventOccurOnDate,
  expandEventsForWeek,
  findOpenSlots,
  normalizeEventRecord,
  toIsoDate
} from '../calendar-engine.mjs';

test('Once events appear only on their anchored week while Weekly events repeat', () => {
  const week0 = new Date(2026, 10, 30); // Mon Nov 30, 2026
  const week1 = new Date(2026, 11, 7);  // Mon Dec 7, 2026
  const weekPrev = new Date(2026, 10, 23);

  const events = [
    normalizeEventRecord({ id: 'w1', title: 'Math class', day: 0, start: 9, duration: 1.25, repeat: 'Weekly' }, 0, week0),
    normalizeEventRecord({ id: 'o1', title: 'Study session', day: 4, start: 16, duration: 1.5, repeat: 'Once' }, 1, week0)
  ];

  const occ0 = expandEventsForWeek(events, week0, 'mon');
  assert.deepEqual(occ0.map((o) => o.title), ['Math class', 'Study session']);
  assert.equal(occ0[1].dateIso, '2026-12-04');

  const occ1 = expandEventsForWeek(events, week1, 'mon');
  assert.deepEqual(occ1.map((o) => o.title), ['Math class']);

  const occPrev = expandEventsForWeek(events, weekPrev, 'mon');
  assert.deepEqual(occPrev.map((o) => o.title), ['Math class']);
});

test('Biweekly honors 14-day parity, Weekdays expands 5x, Daily expands 7x', () => {
  const week0 = new Date(2026, 10, 30); // Mon Nov 30, 2026
  const week1 = new Date(2026, 11, 7);
  const week2 = new Date(2026, 11, 14);

  const biweekly = normalizeEventRecord({
    id: 'b1',
    title: 'Lab',
    day: 2,
    start: 14,
    duration: 2,
    repeat: 'Biweekly',
    startDate: '2026-12-02',
    boundedStart: true
  }, 0, week0);

  assert.equal(expandEventsForWeek([biweekly], week0).length, 1);
  assert.equal(expandEventsForWeek([biweekly], week1).length, 0);
  assert.equal(expandEventsForWeek([biweekly], week2).length, 1);

  const weekdays = normalizeEventRecord({ id: 'wd', title: 'Standup', day: 0, start: 9, duration: 0.5, repeat: 'Weekdays' }, 1, week0);
  const wdOcc = expandEventsForWeek([weekdays], week0);
  assert.deepEqual(wdOcc.map((o) => o.day), [0, 1, 2, 3, 4]);

  const daily = normalizeEventRecord({ id: 'dl', title: 'Walk', day: 0, start: 7, duration: 0.5, repeat: 'Daily' }, 2, week0);
  assert.equal(expandEventsForWeek([daily], week0).length, 7);
});

test('exdates suppress single occurrences and endDate stops series', () => {
  const week0 = new Date(2026, 10, 30);
  const week1 = new Date(2026, 11, 7);
  const week2 = new Date(2026, 11, 14);

  const ev = normalizeEventRecord({
    id: 'ex1',
    title: 'Sync',
    day: 1,
    start: 11,
    duration: 1,
    repeat: 'Weekly',
    startDate: '2026-12-01',
    boundedStart: true,
    exdates: ['2026-12-08'],
    endDate: '2026-12-10'
  }, 0, week0);

  assert.equal(doesEventOccurOnDate(ev, '2026-12-01'), true);
  assert.equal(doesEventOccurOnDate(ev, '2026-12-08'), false);
  assert.equal(doesEventOccurOnDate(ev, '2026-12-15'), false);
  assert.equal(expandEventsForWeek([ev], week1).length, 0);
  assert.equal(expandEventsForWeek([ev], week2).length, 0);
  assert.equal(addDaysIso('2026-12-01', 7), '2026-12-08');
  assert.equal(toIsoDate(week0), '2026-11-30');
});

test('detectConflicts and findOpenSlots find non-overlapping 15m windows', () => {
  const week0 = new Date(2026, 10, 30);
  const occs = expandEventsForWeek([
    normalizeEventRecord({ id: 'm1', title: 'Morning block', day: 0, start: 8, duration: 2, repeat: 'Weekly' }, 0, week0),
    normalizeEventRecord({ id: 'm2', title: 'Midday block', day: 0, start: 11, duration: 1.5, repeat: 'Weekly' }, 1, week0)
  ], week0);

  const hit = detectConflicts(occs, { day: 0, start: 9.5, duration: 1 });
  assert.equal(hit.length, 1);
  assert.equal(hit[0].title, 'Morning block');

  const slots = findOpenSlots(occs, {
    preferredDays: [0],
    startHour: 8,
    endHour: 14,
    durationHours: 1,
    maxResults: 2
  });
  assert.equal(slots.length, 2);
  assert.equal(slots[0].start, 10);
  assert.equal(slots[1].start, 12.5);
});
