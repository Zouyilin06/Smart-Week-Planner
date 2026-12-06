import test from 'node:test';
import assert from 'node:assert/strict';
import { matchEventsForDeleteCommand, parseDeleteCommand, parseNaturalLanguage, parsePlannerCommand } from '../parser.mjs';

const sampleSchedule = [
  { id: 'ev-1', title: 'Math class', day: 0, start: 9, duration: 1.25, repeat: 'Weekly', category: 'classes' },
  { id: 'ev-2', title: 'Team project', day: 1, start: 13.5, duration: 1.5, repeat: 'Weekly', category: 'work' },
  { id: 'ev-4', title: 'Gym', day: 3, start: 17.5, duration: 1, repeat: 'Weekly', category: 'exercise' }
];

test('single create preserves explicit day, start time, duration, and reminder', () => {
  const res = parsePlannerCommand('Study chemistry Thursday at 4:15pm for 90 minutes remind me 15 minutes before', {
    currentDate: '2026-12-06',
    scheduleContext: sampleSchedule
  });
  assert.equal(res.intent, 'create');
  assert.equal(res.actions[0].type, 'create');
  assert.equal(res.event.dayOfWeek, 3);
  assert.equal(res.event.startTime, '16:15');
  assert.equal(res.event.durationMinutes, 90);
  assert.equal(res.event.reminderMinutes, 15);
  assert.equal(res.event.clarificationNeeded, false);
});

test('batch create splits multiple semicolon-delimited events', () => {
  const res = parsePlannerCommand('Math review Monday at 11am for 60m; Physics lab Wednesday at 2pm for 90m', {
    currentDate: '2026-12-06'
  });
  assert.equal(res.intent, 'create');
  assert.equal(res.events.length, 2);
  assert.equal(res.events[0].dayOfWeek, 0);
  assert.equal(res.events[0].startTime, '11:00');
  assert.equal(res.events[1].dayOfWeek, 2);
  assert.equal(res.events[1].startTime, '14:00');
});

test('update intent supports move and relative time shift against scheduleContext', () => {
  const moved = parsePlannerCommand('Move Gym to Friday at 6pm', {
    currentDate: '2026-12-06',
    scheduleContext: sampleSchedule
  });
  assert.equal(moved.intent, 'update');
  assert.equal(moved.actions[0].type, 'update');
  assert.equal(moved.clarificationNeeded, false);
  assert.equal(moved.update.targetId, 'ev-4');
  assert.equal(moved.update.changes.day, 4);
  assert.equal(moved.update.changes.start, 18);

  const shifted = parsePlannerCommand('Push Math class back by 30 minutes later', {
    currentDate: '2026-12-06',
    scheduleContext: sampleSchedule
  });
  assert.equal(shifted.intent, 'update');
  assert.equal(shifted.update.targetId, 'ev-1');
  assert.equal(shifted.update.changes.start, 9.5);
});

test('autofind locates conflict-free open slot respecting existing events', () => {
  const res = parsePlannerCommand('Find a 90 minute study block on Monday', {
    currentDate: '2026-12-06',
    scheduleContext: sampleSchedule,
    startHour: 8,
    endHour: 20
  });
  assert.equal(res.intent, 'autofind');
  assert.ok(res.autofind.suggestedSlots.length >= 1);
  const first = res.autofind.suggestedSlots[0];
  assert.equal(first.day, 0);
  // 8-9 is only 60m (Math class 9-10:15), so 90m slot starts at 10.25 or 10.5
  assert.ok(first.start >= 10.25);
});

test('query intent answers day agenda and free-time questions', () => {
  const dayAns = parsePlannerCommand('What do I have on Monday?', {
    currentDate: '2026-12-06',
    scheduleContext: sampleSchedule
  });
  assert.equal(dayAns.intent, 'query');
  assert.match(dayAns.answer, /Math class/);

  const freeAns = parsePlannerCommand('When am I free on Tuesday for 2 hours?', {
    currentDate: '2026-12-06',
    scheduleContext: sampleSchedule,
    startHour: 8,
    endHour: 20
  });
  assert.equal(freeAns.intent, 'query');
  assert.ok(freeAns.suggestedSlots.length >= 1);
  assert.equal(parseNaturalLanguage('Team sync today at 3pm for 30m', '2026-12-06').date, '2026-12-06');
});

test('delete command supports multiple event titles and category types at once', () => {
  const fullEvents = [
    { id: 'ev-1', title: 'Math class', day: 0, start: 9, duration: 1.25, category: 'classes' },
    { id: 'ev-2', title: 'Team project', day: 1, start: 13.5, duration: 1.5, category: 'work' },
    { id: 'ev-3', title: 'Chemistry lab', day: 2, start: 14, duration: 2, category: 'classes' },
    { id: 'ev-4', title: 'Gym', day: 3, start: 17.5, duration: 1, category: 'exercise' },
    { id: 'ev-5', title: 'Study session', day: 4, start: 16, duration: 1.5, category: 'study' }
  ];

  const cmd1 = parseDeleteCommand('delete all gym and all class');
  assert.equal(cmd1.targets.length, 2);
  const res1 = matchEventsForDeleteCommand(cmd1, fullEvents);
  assert.equal(res1.selectAll, true);
  assert.deepEqual(res1.matched.map((e) => e.id), ['ev-1', 'ev-3', 'ev-4']);

  const cmd2 = parseDeleteCommand('delete gym, work and study');
  const res2 = matchEventsForDeleteCommand(cmd2, fullEvents);
  assert.deepEqual(res2.matched.map((e) => e.id), ['ev-2', 'ev-4', 'ev-5']);

  const cmd3 = parseDeleteCommand('delete everything');
  const res3 = matchEventsForDeleteCommand(cmd3, fullEvents);
  assert.equal(res3.matched.length, 5);
});
