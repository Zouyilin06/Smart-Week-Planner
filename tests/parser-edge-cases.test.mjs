import test from 'node:test';
import assert from 'node:assert/strict';
import {
  matchEventsForDeleteCommand,
  parseDeleteCommand,
  parseNaturalLanguage,
  parsePlannerCommand,
  splitCompoundCommands
} from '../parser.mjs';

const CURRENT_DATE = '2026-12-06'; // Sunday (weekStart Mon 2026-11-30)

const richSchedule = [
  { id: 'ev-1', title: 'Math class', day: 0, start: 9, duration: 1.25, repeat: 'Weekly', category: 'classes', startDate: '2026-11-30' },
  { id: 'ev-2', title: 'Physics class', day: 2, start: 10.5, duration: 1, repeat: 'Weekly', category: 'classes', startDate: '2026-12-02' },
  { id: 'ev-3', title: 'Chemistry lab', day: 2, start: 14, duration: 2, repeat: 'Weekly', category: 'classes', startDate: '2026-12-02' },
  { id: 'ev-4', title: 'Gym', day: 3, start: 17.5, duration: 1, repeat: 'Weekly', category: 'exercise', startDate: '2026-12-03' },
  { id: 'ev-5', title: 'Study session', day: 4, start: 16, duration: 1.5, repeat: 'Weekly', category: 'study', startDate: '2026-12-04' },
  { id: 'ev-6', title: 'Deep study', day: 1, start: 15, duration: 1, repeat: 'Weekly', category: 'study', startDate: '2026-12-01' },
  { id: 'ev-7', title: 'Afternoon run', day: 1, start: 15, duration: 1, repeat: 'Weekly', category: 'exercise', startDate: '2026-12-01' }
];

// ============================================================================
// Unified actions[] Contract
// ============================================================================

test('Unified contract: every intent populates non-empty actions[] and mirrors legacy fields', () => {
  const createRes = parsePlannerCommand('Add Yoga Friday 6pm for 1h', { currentDate: CURRENT_DATE });
  assert.equal(createRes.intent, 'create');
  assert.equal(createRes.actions.length, 1);
  assert.equal(createRes.actions[0].type, 'create');
  assert.equal(createRes.actions[0].items.length, 1);
  assert.equal(createRes.event.title, 'Yoga');

  const updateRes = parsePlannerCommand('Move Gym to Friday at 6pm', { currentDate: CURRENT_DATE, scheduleContext: richSchedule });
  assert.equal(updateRes.intent, 'update');
  assert.equal(updateRes.actions[0].type, 'update');
  assert.equal(updateRes.updates.length, 1);
  assert.deepEqual(updateRes.update, updateRes.updates[0]);

  const deleteRes = parsePlannerCommand('Delete Gym on Thursday', { currentDate: CURRENT_DATE });
  assert.equal(deleteRes.intent, 'delete');
  assert.equal(deleteRes.actions[0].type, 'delete');
  assert.ok(deleteRes.deleteCommand);

  const autoRes = parsePlannerCommand('Find a 60 minute study block on Monday', { currentDate: CURRENT_DATE, scheduleContext: richSchedule });
  assert.equal(autoRes.intent, 'autofind');
  assert.equal(autoRes.actions[0].type, 'autofind');
  assert.ok(autoRes.suggestedSlots.length >= 1);

  const queryRes = parsePlannerCommand('What do I have on Monday?', { currentDate: CURRENT_DATE, scheduleContext: richSchedule });
  assert.equal(queryRes.intent, 'query');
  assert.equal(queryRes.actions[0].type, 'query');
  assert.equal(queryRes.queryType, 'agenda');
});

// ============================================================================
// E1: Multi-Type & Shared-Qualifier Delete
// ============================================================================

test('E1: propagates trailing type noun "events" across coordinated delete clauses', () => {
  const events = [
    ...richSchedule,
    { id: 'ev-yoga', title: 'Yoga', day: 5, start: 10, duration: 1, repeat: 'Weekly', category: 'exercise' }
  ];
  const cmd = parseDeleteCommand('delete all gym and study events', { currentDate: CURRENT_DATE });
  assert.equal(cmd.targets.length, 2);
  assert.equal(cmd.targets[0].category, 'exercise');
  assert.equal(cmd.targets[1].category, 'study');
  const res = matchEventsForDeleteCommand(cmd, events);
  assert.deepEqual(res.matched.map((e) => e.id), ['ev-4', 'ev-5', 'ev-6', 'ev-7', 'ev-yoga']);
});

test('E1: propagates trailing "classes" across subject modifiers without matching unrelated classes', () => {
  const events = [
    { id: 'c-1', title: 'Math class', day: 0, start: 9, duration: 1, category: 'classes' },
    { id: 'c-2', title: 'Chemistry lab', day: 2, start: 14, duration: 2, category: 'classes' },
    { id: 'c-3', title: 'Biology class', day: 3, start: 11, duration: 1, category: 'classes' }
  ];
  const cmd = parseDeleteCommand('delete all math and chemistry classes', { currentDate: CURRENT_DATE });
  assert.equal(cmd.targets.length, 2);
  const res = matchEventsForDeleteCommand(cmd, events);
  assert.deepEqual(res.matched.map((e) => e.id), ['c-1', 'c-2']);
});

test('E1: propagates leading weekday-only clauses sharing trailing title ("delete Monday and Wednesday gym")', () => {
  const events = [
    { id: 'g-mon', title: 'Gym', day: 0, start: 18, duration: 1, category: 'exercise' },
    { id: 'g-wed', title: 'Gym', day: 2, start: 18, duration: 1, category: 'exercise' },
    { id: 'g-fri', title: 'Gym', day: 4, start: 18, duration: 1, category: 'exercise' }
  ];
  const cmd = parseDeleteCommand('delete Monday and Wednesday gym', { currentDate: CURRENT_DATE });
  assert.equal(cmd.targets.length, 2);
  assert.equal(cmd.targets[0].dayIndex, 0);
  assert.equal(cmd.targets[1].dayIndex, 2);
  const res = matchEventsForDeleteCommand(cmd, events);
  assert.deepEqual(res.matched.map((e) => e.id), ['g-mon', 'g-wed']);
});

test('E1: propagates trailing weekday qualifier backward ("delete gym and study on Friday")', () => {
  const cmd = parseDeleteCommand('delete gym and study on Friday', { currentDate: CURRENT_DATE });
  assert.equal(cmd.targets.length, 2);
  assert.equal(cmd.targets[0].dayIndex, 4);
  assert.equal(cmd.targets[1].dayIndex, 4);

  const res = matchEventsForDeleteCommand(cmd, richSchedule);
  assert.deepEqual(res.matched.map((e) => e.id), ['ev-5']);
});

test('E1: trailing weekday-only clause inherits preceding title ("delete gym on Monday and Wednesday")', () => {
  const cmd = parseDeleteCommand('delete gym on Monday and Wednesday', { currentDate: CURRENT_DATE });
  assert.equal(cmd.targets.length, 2);
  assert.equal(cmd.targets[0].title.toLowerCase(), 'gym');
  assert.equal(cmd.targets[0].dayIndex, 0);
  assert.equal(cmd.targets[1].title.toLowerCase(), 'gym');
  assert.equal(cmd.targets[1].dayIndex, 2);
});

test('E1: bare "delete all gym and all class" matches Gym without matching Yoga', () => {
  const events = [
    ...richSchedule,
    { id: 'ev-yoga', title: 'Yoga', day: 5, start: 10, duration: 1, category: 'exercise' }
  ];
  const cmd = parseDeleteCommand('delete all gym and all class', { currentDate: CURRENT_DATE });
  const res = matchEventsForDeleteCommand(cmd, events);
  assert.deepEqual(res.matched.map((e) => e.id), ['ev-1', 'ev-2', 'ev-3', 'ev-4']);
});

// ============================================================================
// E5: Compound / Chained Commands
// ============================================================================

test('E5: splitCompoundCommands separates chained actions without breaking multi-target deletes or multi-day creates', () => {
  assert.equal(splitCompoundCommands('delete all gym and study events').length, 1);
  assert.equal(splitCompoundCommands('Add Gym Monday at 6pm and Wednesday at 6pm for 1h').length, 1);
  assert.equal(
    splitCompoundCommands('Delete Math class Monday and add Study group Monday 9am to 11am').length,
    2
  );
  assert.equal(
    splitCompoundCommands('Delete all gym and study events except Friday, then add Yoga Friday 6pm for 1h').length,
    2
  );
  assert.equal(
    splitCompoundCommands('Math Monday 9am to 10am and Physics Wednesday 2pm to 3pm').length,
    2
  );
});

test('E5: mixed delete + create emits intent="compound" with ordered actions[]', () => {
  const res = parsePlannerCommand(
    'Delete Math class Monday and add Study group Monday 9am to 11am',
    { currentDate: CURRENT_DATE, scheduleContext: richSchedule }
  );
  assert.equal(res.intent, 'compound');
  assert.equal(res.actions.length, 2);
  assert.equal(res.actions[0].type, 'delete');
  assert.equal(res.actions[0].deleteCommand.targets[0].dayIndex, 0);
  assert.equal(res.actions[1].type, 'create');
  assert.equal(res.actions[1].items[0].title, 'Study group');
  assert.equal(res.actions[1].items[0].startTime, '09:00');
  assert.equal(res.actions[1].items[0].durationMinutes, 120);
  // Legacy top-level fields reflect actions[0]
  assert.ok(res.deleteCommand);
});

test('E5: delete-with-exception followed by ", then add ..." parses both steps cleanly', () => {
  const res = parsePlannerCommand(
    'Delete all gym and study events except Friday, then add Yoga Friday 6pm for 1h',
    { currentDate: CURRENT_DATE, scheduleContext: richSchedule }
  );
  assert.equal(res.intent, 'compound');
  assert.equal(res.actions.length, 2);
  assert.equal(res.actions[0].type, 'delete');
  assert.deepEqual(res.actions[0].deleteCommand.excludeDays, [4]);
  assert.equal(res.actions[1].type, 'create');
  assert.equal(res.actions[1].items[0].title, 'Yoga');
  assert.equal(res.actions[1].items[0].dayOfWeek, 4);
  assert.equal(res.actions[1].items[0].startTime, '18:00');
});

test('E5: multiple chained create clauses collapse into intent="create" with events[]', () => {
  const res = parsePlannerCommand(
    'Add Math Monday 9am for 1h and Gym Wednesday 6pm for 1h',
    { currentDate: CURRENT_DATE }
  );
  assert.equal(res.intent, 'create');
  assert.equal(res.actions.length, 1);
  assert.equal(res.actions[0].type, 'create');
  assert.equal(res.events.length, 2);
  assert.equal(res.events[0].title, 'Math');
  assert.equal(res.events[1].title, 'Gym');
});

test('E5: multiple update clauses emit intent="compound" with ordered update actions', () => {
  const res = parsePlannerCommand(
    'Move Gym to Friday 7pm, then move Math class to 10am',
    { currentDate: CURRENT_DATE, scheduleContext: richSchedule }
  );
  assert.equal(res.intent, 'compound');
  assert.equal(res.actions.length, 2);
  assert.equal(res.actions[0].type, 'update');
  assert.equal(res.actions[1].type, 'update');
  assert.equal(res.actions[0].updates[0].targetId, 'ev-4');
  assert.equal(res.actions[1].updates[0].targetId, 'ev-1');
});

// ============================================================================
// E6 & E13: Bulk Edit / Move / Shift, single-occurrence & Cross-Week Context
// ============================================================================

test('E6: bulk move filters by time-of-day ("all morning classes to 11am")', () => {
  const res = parsePlannerCommand('Move all morning classes to 11am', {
    currentDate: CURRENT_DATE,
    scheduleContext: richSchedule
  });
  assert.equal(res.intent, 'update');
  assert.equal(res.updates.length, 2);
  assert.deepEqual(res.updates.map((u) => u.targetId), ['ev-1', 'ev-2']);
  assert.equal(res.updates[0].changes.start, 11);
  assert.equal(res.updates[1].changes.start, 11);
  assert.equal(res.update.targetId, 'ev-1');
});

test('E6: bulk shift filters by plural category + weekday ("Push all Tuesday study sessions 30 minutes later")', () => {
  const res = parsePlannerCommand('Push all Tuesday study sessions 30 minutes later', {
    currentDate: CURRENT_DATE,
    scheduleContext: richSchedule
  });
  assert.equal(res.intent, 'update');
  assert.equal(res.updates.length, 1);
  assert.equal(res.updates[0].targetId, 'ev-6');
  assert.equal(res.updates[0].changes.start, 15.5);
});

test('E6: bulk move filters afternoon workouts ("Move all afternoon workouts to Friday")', () => {
  const res = parsePlannerCommand('Move all afternoon workouts to Friday', {
    currentDate: CURRENT_DATE,
    scheduleContext: richSchedule
  });
  assert.equal(res.intent, 'update');
  assert.equal(res.updates.length, 1);
  assert.equal(res.updates[0].targetId, 'ev-7');
  assert.equal(res.updates[0].changes.day, 4);
});

test('E6: "Move only this Thursday\'s Gym to 7pm" emits scope="single-occurrence" with occurrenceDate', () => {
  const res = parsePlannerCommand("Move only this Thursday's Gym to 7pm", {
    currentDate: CURRENT_DATE,
    scheduleContext: richSchedule
  });
  assert.equal(res.intent, 'update');
  assert.equal(res.updates.length, 1);
  assert.equal(res.updates[0].targetId, 'ev-4');
  assert.equal(res.updates[0].scope, 'single-occurrence');
  assert.equal(res.updates[0].occurrenceDate, '2026-12-03');
  assert.equal(res.updates[0].changes.start, 19);
});

test('E13: matches future Once events in savedEventsContext and deduplicates by id across contexts', () => {
  const savedEvents = [
    ...richSchedule,
    { id: 'ev-future', title: 'Dentist', day: 3, start: 10, duration: 1, repeat: 'Once', startDate: '2026-12-17', category: 'appointments' }
  ];
  const duplicatedSchedule = [
    ...richSchedule,
    { id: 'ev-daily', title: 'Standup', day: 0, start: 9.5, duration: 0.5, repeat: 'Daily', category: 'work' },
    { id: 'ev-daily', title: 'Standup', day: 1, start: 9.5, duration: 0.5, repeat: 'Daily', category: 'work' }
  ];
  const futureMove = parsePlannerCommand('Move Dentist to 2pm', {
    currentDate: CURRENT_DATE,
    scheduleContext: duplicatedSchedule,
    savedEventsContext: savedEvents
  });
  assert.equal(futureMove.intent, 'update');
  assert.equal(futureMove.update.targetId, 'ev-future');
  assert.equal(futureMove.update.scope, 'single');
  assert.equal(futureMove.update.changes.start, 14);

  const dedupedBulk = parsePlannerCommand('Move all morning events to 10am', {
    currentDate: CURRENT_DATE,
    scheduleContext: duplicatedSchedule,
    savedEventsContext: [...savedEvents, { id: 'ev-daily', title: 'Standup', day: 0, start: 9.5, duration: 0.5, repeat: 'Daily', category: 'work' }]
  });
  const standups = dedupedBulk.updates.filter((u) => u.targetId === 'ev-daily');
  assert.equal(standups.length, 1);

  const futureQuery = parsePlannerCommand('What do I have on 2026-12-17?', {
    currentDate: CURRENT_DATE,
    scheduleContext: duplicatedSchedule,
    savedEventsContext: savedEvents
  });
  assert.equal(futureQuery.intent, 'query');
  assert.ok(futureQuery.matchedEvents.some((e) => e.id === 'ev-future'));
});

// ============================================================================
// E7: Recurring Exceptions & Date-Scoped Deletes
// ============================================================================

test('E7: "Delete all gym and study events except Friday" excludes Weekly Friday and keeps Daily', () => {
  const events = [
    { id: 'd-gym', title: 'Daily Gym', day: 0, start: 18, duration: 1, repeat: 'Daily', category: 'exercise', startDate: '2026-11-30' },
    { id: 'w-study-fri', title: 'Study session', day: 4, start: 16, duration: 1.5, repeat: 'Weekly', category: 'study', startDate: '2026-12-04' },
    { id: 'w-study-tue', title: 'Deep study', day: 1, start: 15, duration: 1, repeat: 'Weekly', category: 'study', startDate: '2026-12-01' }
  ];
  const cmd = parseDeleteCommand('Delete all gym and study events except Friday', { currentDate: CURRENT_DATE });
  assert.deepEqual(cmd.excludeDays, [4]);
  assert.equal(cmd.mode, 'series');
  const res = matchEventsForDeleteCommand(cmd, events);
  assert.deepEqual(res.matched.map((e) => e.id), ['d-gym', 'w-study-tue']);
});

test('E7: "Delete all events except Monday and Wednesday" keeps Daily/Weekdays while skipping Mon/Wed Weekly/Once', () => {
  const events = [
    { id: 'e-wd', title: 'Standup', day: 0, start: 9, duration: 0.5, repeat: 'Weekdays', category: 'work', startDate: '2026-11-30' },
    { id: 'e-mon', title: 'Math', day: 0, start: 10, duration: 1, repeat: 'Weekly', category: 'classes', startDate: '2026-11-30' },
    { id: 'e-thu', title: 'Gym', day: 3, start: 17, duration: 1, repeat: 'Weekly', category: 'exercise', startDate: '2026-12-03' }
  ];
  const cmd = parseDeleteCommand('Delete all events except Monday and Wednesday', { currentDate: CURRENT_DATE });
  assert.deepEqual(cmd.excludeDays, [0, 2]);
  const res = matchEventsForDeleteCommand(cmd, events);
  assert.deepEqual(res.matched.map((e) => e.id), ['e-wd', 'e-thu']);
});

test('E7: "Delete all events excluding 2026-12-10" skips Once on that ISO date and keeps others', () => {
  const events = [
    { id: 'o-10', title: 'Doctor', day: 3, start: 10, duration: 1, repeat: 'Once', startDate: '2026-12-10' },
    { id: 'o-11', title: 'Lunch', day: 4, start: 12, duration: 1, repeat: 'Once', startDate: '2026-12-11' },
    { id: 'w-thu', title: 'Gym', day: 3, start: 17, duration: 1, repeat: 'Weekly', category: 'exercise', startDate: '2026-12-03' }
  ];
  const cmd = parseDeleteCommand('Delete all events excluding 2026-12-10', { currentDate: CURRENT_DATE });
  assert.deepEqual(cmd.excludeDates, ['2026-12-10']);
  const res = matchEventsForDeleteCommand(cmd, events);
  assert.deepEqual(res.matched.map((e) => e.id), ['o-11', 'w-thu']);
});

test('E7: "Delete Gym today" and "Skip only this Thursday\'s Gym" set mode="single-occurrence" and filter via doesEventOccurOnDate', () => {
  const events = [
    { id: 'd-gym', title: 'Gym', day: 0, start: 18, duration: 1, repeat: 'Daily', category: 'exercise', startDate: '2026-11-30' },
    { id: 'w-gym', title: 'Gym', day: 3, start: 17.5, duration: 1, repeat: 'Weekly', category: 'exercise', startDate: '2026-12-03' }
  ];

  const cmdToday = parseDeleteCommand('Delete Gym today', { currentDate: CURRENT_DATE });
  assert.equal(cmdToday.mode, 'single-occurrence');
  assert.equal(cmdToday.occurrenceDate, '2026-12-06');
  const resToday = matchEventsForDeleteCommand(cmdToday, events);
  assert.deepEqual(resToday.matched.map((e) => e.id), ['d-gym']);

  const cmdSkipThu = parseDeleteCommand("Skip only this Thursday's Gym", { currentDate: CURRENT_DATE });
  assert.equal(cmdSkipThu.mode, 'single-occurrence');
  assert.equal(cmdSkipThu.occurrenceDate, '2026-12-03');
  const resSkipThu = matchEventsForDeleteCommand(cmdSkipThu, events);
  assert.deepEqual(resSkipThu.matched.map((e) => e.id), ['d-gym', 'w-gym']);

  const cmdIso = parseDeleteCommand('Delete Gym on 2026-12-10', { currentDate: CURRENT_DATE });
  assert.equal(cmdIso.mode, 'single-occurrence');
  assert.equal(cmdIso.occurrenceDate, '2026-12-10');
});

test('E7: weekday delete without occurrenceDate matches Daily and Weekdays events', () => {
  const events = [
    { id: 'd-1', title: 'Gym', day: 0, start: 18, duration: 1, repeat: 'Daily', category: 'exercise' },
    { id: 'wd-1', title: 'Gym', day: 0, start: 8, duration: 1, repeat: 'Weekdays', category: 'exercise' },
    { id: 'w-fri', title: 'Gym', day: 4, start: 18, duration: 1, repeat: 'Weekly', category: 'exercise' }
  ];
  const cmd = parseDeleteCommand('Delete all gym on Wednesday', { currentDate: CURRENT_DATE });
  assert.equal(cmd.mode, 'series');
  assert.equal(cmd.occurrenceDate, null);
  const res = matchEventsForDeleteCommand(cmd, events);
  assert.deepEqual(res.matched.map((e) => e.id), ['d-1', 'wd-1']);
});

// ============================================================================
// E9: Midnight-Crossing & Clock Edge Cases
// ============================================================================

test('E9: noon, midnight, midnight-crossing overflowMinutes, and smart range disambiguation', () => {
  const noon = parseNaturalLanguage('Add Lunch at noon on Friday for 1h', CURRENT_DATE);
  assert.equal(noon.startTime, '12:00');
  assert.equal(noon.endTime, '13:00');
  assert.equal(noon.durationMinutes, 60);
  assert.equal(noon.crossesMidnight, false);
  assert.equal(noon.overflowMinutes, 0);

  const toMidnight = parseNaturalLanguage('Add Night Shift Friday 10pm to midnight', CURRENT_DATE);
  assert.equal(toMidnight.startTime, '22:00');
  assert.equal(toMidnight.endTime, '00:00');
  assert.equal(toMidnight.durationMinutes, 120);
  assert.equal(toMidnight.overflowMinutes, 0);
  assert.equal(toMidnight.crossesMidnight, false);

  const pastMidnight = parseNaturalLanguage('Add Night Shift Friday 10pm to 2am at Lab 3', CURRENT_DATE);
  assert.equal(pastMidnight.title, 'Night Shift');
  assert.equal(pastMidnight.location, 'Lab 3');
  assert.equal(pastMidnight.startTime, '22:00');
  assert.equal(pastMidnight.endTime, '02:00');
  assert.equal(pastMidnight.durationMinutes, 240);
  assert.equal(pastMidnight.overflowMinutes, 120);
  assert.equal(pastMidnight.crossesMidnight, true);

  const late2355 = parseNaturalLanguage('Add Late deploy Friday at 23:55 for 30m', CURRENT_DATE);
  assert.equal(late2355.startTime, '23:55');
  assert.equal(late2355.endTime, '00:25');
  assert.equal(late2355.durationMinutes, 30);
  assert.equal(late2355.overflowMinutes, 25);
  assert.equal(late2355.crossesMidnight, true);

  const sevenToNine = parseNaturalLanguage('Add Morning run Monday 7 to 9', CURRENT_DATE);
  assert.equal(sevenToNine.startTime, '07:00');
  assert.equal(sevenToNine.endTime, '09:00');
  assert.equal(sevenToNine.durationMinutes, 120);
});

test('E9: expanded number words and time-of-day hints', () => {
  const ninety = parseNaturalLanguage('Study Monday at 3pm for ninety minutes', CURRENT_DATE);
  assert.equal(ninety.durationMinutes, 90);
  assert.equal(ninety.endTime, '16:30');

  const fortyFive = parseNaturalLanguage('Standup Tuesday at 9am for forty-five minutes', CURRENT_DATE);
  assert.equal(fortyFive.durationMinutes, 45);

  const halfHour = parseNaturalLanguage('Coffee Wednesday at 2pm for half an hour', CURRENT_DATE);
  assert.equal(halfHour.durationMinutes, 30);

  const quarterHour = parseNaturalLanguage('Sync Thursday at 10am for a quarter hour', CURRENT_DATE);
  assert.equal(quarterHour.durationMinutes, 15);

  const tonight = parseNaturalLanguage('Dinner at 7 tonight for 1h', CURRENT_DATE);
  assert.equal(tonight.startTime, '19:00');
  assert.equal(tonight.date, CURRENT_DATE);

  const morning = parseNaturalLanguage('Run at 8 in the morning on Monday for 1h', CURRENT_DATE);
  assert.equal(morning.startTime, '08:00');
});

// ============================================================================
// E10: Unicode, Leading-Only Verb Stripping, & Location Extraction
// ============================================================================

test('E10: preserves Unicode titles, internal "Book"/"block", and extracts non-clock location', () => {
  const bookClub = parseNaturalLanguage('Add Café Book Club Friday at 4pm for 1h', CURRENT_DATE);
  assert.equal(bookClub.title, 'Café Book Club');
  assert.equal(bookClub.location, null);

  const cjk = parseNaturalLanguage('Add 中文课 Monday 9am for 1h at Room 305', CURRENT_DATE);
  assert.equal(cjk.title, '中文课');
  assert.equal(cjk.location, 'Room 305');
  assert.equal(cjk.category, 'classes');

  const focusBlock = parseNaturalLanguage('Schedule 1-on-1 Focus block Wednesday 2pm for 45m in Library Pod 3', CURRENT_DATE);
  assert.equal(focusBlock.title, '1-on-1 Focus block');
  assert.equal(focusBlock.location, 'Library Pod 3');

  const relNoLoc = parseNaturalLanguage('Add Team sync in 2 days at 3pm for 30m', CURRENT_DATE);
  assert.equal(relNoLoc.title, 'Team sync');
  assert.equal(relNoLoc.location, null);

  const morningNoLoc = parseNaturalLanguage('Add Yoga in the morning on Friday for 1h', CURRENT_DATE);
  assert.equal(morningNoLoc.title, 'Yoga');
  assert.equal(morningNoLoc.location, null);
  assert.equal(morningNoLoc.startTime, '09:00');
});

// ============================================================================
// E11: Relative Dates & Multi-Day Once dates[]
// ============================================================================

test('E11: resolves relative dates, month names, MM/DD, and multi-day Once dates[]', () => {
  const midWeek = '2026-12-02'; // Wednesday

  const dat = parseNaturalLanguage('Team sync day after tomorrow at 3pm for 30m', CURRENT_DATE);
  assert.equal(dat.date, '2026-12-08');
  assert.equal(dat.dayOfWeek, 1);

  const in3 = parseNaturalLanguage('Dentist in 3 days at 10am for 1h', CURRENT_DATE);
  assert.equal(in3.date, '2026-12-09');
  assert.equal(in3.dayOfWeek, 2);

  const thisWknd = parseNaturalLanguage('Hiking this weekend at 9am for 3h', midWeek);
  assert.deepEqual(thisWknd.recurrenceDays, [5, 6]);
  assert.deepEqual(thisWknd.dates, ['2026-12-05', '2026-12-06']);
  assert.equal(thisWknd.clarificationNeeded, false);

  const nextWknd = parseNaturalLanguage('Hiking next weekend at 9am for 3h', midWeek);
  assert.deepEqual(nextWknd.recurrenceDays, [5, 6]);
  assert.deepEqual(nextWknd.dates, ['2026-12-12', '2026-12-13']);
  assert.equal(nextWknd.clarificationNeeded, false);

  const thisFri = parseNaturalLanguage('Review this Friday at 2pm for 1h', midWeek);
  const nextFri = parseNaturalLanguage('Review next Friday at 2pm for 1h', midWeek);
  assert.equal(thisFri.date, '2026-12-04');
  assert.equal(nextFri.date, '2026-12-11');

  const monthDay = parseNaturalLanguage('Exam Dec 15 at 9am for 2h', CURRENT_DATE);
  assert.equal(monthDay.date, '2026-12-15');
  assert.equal(monthDay.dayOfWeek, 1);

  const slashDate = parseNaturalLanguage('Flight 12/18 at 8am for 2h', CURRENT_DATE);
  assert.equal(slashDate.date, '2026-12-18');
  assert.equal(slashDate.dayOfWeek, 4);

  const rolloverDate = parseNaturalLanguage('Kickoff 01/05 at 10am for 1h', CURRENT_DATE);
  assert.equal(rolloverDate.date, '2027-01-05');
});

// ============================================================================
// Gate 2 Regression Tests: Bug 1 (extractLocation), Bug 2 (delete timeOfDay/except), Bug 3 (title words)
// ============================================================================

test('Bug 1 regression: extractLocation never swallows "at <time> <duration>" or "at <time> at <place>"', () => {
  const cases = [
    {
      prompt: 'Dentist day after tomorrow at 3pm 1h',
      title: 'Dentist',
      date: '2026-12-08',
      startTime: '15:00',
      durationMinutes: 60,
      location: null
    },
    {
      prompt: 'Review in 3 days at 10am 45m',
      title: 'Review',
      date: '2026-12-09',
      startTime: '10:00',
      durationMinutes: 45,
      location: null
    },
    {
      prompt: 'Hiking this weekend at 9am 3h',
      title: 'Hiking',
      startTime: '09:00',
      durationMinutes: 180,
      location: null
    },
    {
      prompt: 'Conference Dec 15 at 2pm 2h',
      title: 'Conference',
      date: '2026-12-15',
      startTime: '14:00',
      durationMinutes: 120,
      location: null
    },
    {
      prompt: 'Yoga Tuesday at 6pm 1h',
      title: 'Yoga',
      dayOfWeek: 1,
      startTime: '18:00',
      durationMinutes: 60,
      location: null
    },
    {
      prompt: 'Study at 10:30am 90m Friday',
      title: 'Study',
      dayOfWeek: 4,
      startTime: '10:30',
      durationMinutes: 90,
      location: null
    },
    {
      prompt: 'Gym at 6pm at Campus Rec Monday',
      title: 'Gym',
      dayOfWeek: 0,
      startTime: '18:00',
      location: 'Campus Rec'
    },
    {
      prompt: 'Standup at 14:00 1h Monday',
      title: 'Standup',
      dayOfWeek: 0,
      startTime: '14:00',
      durationMinutes: 60,
      location: null
    },
    {
      prompt: 'Lunch at noon 1h Friday',
      title: 'Lunch',
      dayOfWeek: 4,
      startTime: '12:00',
      durationMinutes: 60,
      location: null
    }
  ];

  for (const tc of cases) {
    const res = parseNaturalLanguage(tc.prompt, CURRENT_DATE);
    assert.equal(res.title, tc.title, `title mismatch for "${tc.prompt}"`);
    assert.equal(res.location, tc.location, `location mismatch for "${tc.prompt}"`);
    assert.equal(res.startTime, tc.startTime, `startTime mismatch for "${tc.prompt}"`);
    if (tc.durationMinutes !== undefined) {
      assert.equal(res.durationMinutes, tc.durationMinutes, `duration mismatch for "${tc.prompt}"`);
    }
    if (tc.date !== undefined) {
      assert.equal(res.date, tc.date, `date mismatch for "${tc.prompt}"`);
    }
    if (tc.dayOfWeek !== undefined) {
      assert.equal(res.dayOfWeek, tc.dayOfWeek, `dayOfWeek mismatch for "${tc.prompt}"`);
    }
  }
});

test('Bug 2 regression: delete supports time-of-day qualifiers, preserves literal titles, and sets all=true for exclusions', () => {
  const workEvents = [
    { id: 'w1', title: 'Morning Standup', day: 0, start: 9.5, duration: 0.5, repeat: 'Weekly', category: 'work' },
    { id: 'w2', title: 'Team Sync', day: 1, start: 14, duration: 1, repeat: 'Weekly', category: 'work' },
    { id: 'w3', title: 'Client Review', day: 3, start: 15.5, duration: 1, repeat: 'Weekly', category: 'work' },
    { id: 'w4', title: 'Evening Deploy', day: 4, start: 19, duration: 1, repeat: 'Weekly', category: 'work' }
  ];

  const cmdAfternoon = parseDeleteCommand('cancel my afternoon meetings', { currentDate: CURRENT_DATE });
  assert.equal(cmdAfternoon.all, true);
  assert.equal(cmdAfternoon.targets[0].timeOfDay, 'afternoon');
  assert.equal(cmdAfternoon.targets[0].category, 'work');
  assert.equal(cmdAfternoon.targets[0].all, true);
  const resAfternoon = matchEventsForDeleteCommand(cmdAfternoon, workEvents);
  assert.equal(resAfternoon.selectAll, true);
  assert.deepEqual(resAfternoon.matched.map((e) => e.id), ['w2', 'w3']);

  const cmdLiteral = parseDeleteCommand('delete Morning Standup', { currentDate: CURRENT_DATE });
  assert.equal(cmdLiteral.targets[0].timeOfDay, null);
  assert.equal(cmdLiteral.targets[0].title, 'Morning Standup');
  const resLiteral = matchEventsForDeleteCommand(cmdLiteral, workEvents);
  assert.deepEqual(resLiteral.matched.map((e) => e.id), ['w1']);

  const cmdEvening = parseDeleteCommand('delete work events in the evening', { currentDate: CURRENT_DATE });
  assert.equal(cmdEvening.targets[0].timeOfDay, 'evening');
  const resEvening = matchEventsForDeleteCommand(cmdEvening, workEvents);
  assert.deepEqual(resEvening.matched.map((e) => e.id), ['w4']);

  const cmdMultiTod = parseDeleteCommand('delete gym and study events in the afternoon', { currentDate: CURRENT_DATE });
  assert.equal(cmdMultiTod.targets.length, 2);
  assert.equal(cmdMultiTod.targets[0].timeOfDay, 'afternoon');
  assert.equal(cmdMultiTod.targets[1].timeOfDay, 'afternoon');

  const gymEvents = [
    { id: 'g1', title: 'Gym', day: 0, start: 18, duration: 1, repeat: 'Weekly', category: 'exercise' },
    { id: 'g2', title: 'Gym', day: 2, start: 18, duration: 1, repeat: 'Weekly', category: 'exercise' },
    { id: 'g3', title: 'Gym', day: 3, start: 18, duration: 1, repeat: 'Weekly', category: 'exercise' },
    { id: 'g4', title: 'Gym', day: 4, start: 18, duration: 1, repeat: 'Weekly', category: 'exercise' }
  ];
  const cmdExcept = parseDeleteCommand('delete gym except Monday and Wednesday', { currentDate: CURRENT_DATE });
  assert.equal(cmdExcept.all, true);
  assert.equal(cmdExcept.targets[0].all, true);
  assert.deepEqual(cmdExcept.excludeDays, [0, 2]);
  const resExcept = matchEventsForDeleteCommand(cmdExcept, gymEvents);
  assert.equal(resExcept.selectAll, true);
  assert.deepEqual(resExcept.matched.map((e) => e.id), ['g3', 'g4']);
});

test('Bug 3 regression: preserves Morning/Afternoon/Evening/Midnight in titles when explicit time is present', () => {
  const midnightSnack = parseNaturalLanguage('Midnight snack Saturday at midnight for 30m', CURRENT_DATE);
  assert.equal(midnightSnack.title, 'Midnight snack');
  assert.equal(midnightSnack.startTime, '00:00');
  assert.equal(midnightSnack.durationMinutes, 30);
  assert.equal(midnightSnack.dayOfWeek, 5);

  const midnightBare = parseNaturalLanguage('Midnight snack at midnight', CURRENT_DATE);
  assert.equal(midnightBare.title, 'Midnight snack');
  assert.equal(midnightBare.startTime, '00:00');

  const morningWalk = parseNaturalLanguage('Morning walk Tuesday 7 to 9', CURRENT_DATE);
  assert.equal(morningWalk.title, 'Morning walk');
  assert.equal(morningWalk.startTime, '07:00');
  assert.equal(morningWalk.endTime, '09:00');
  assert.equal(morningWalk.durationMinutes, 120);

  const afternoonTea = parseNaturalLanguage('Afternoon tea Friday at 3pm for 1h', CURRENT_DATE);
  assert.equal(afternoonTea.title, 'Afternoon tea');
  assert.equal(afternoonTea.startTime, '15:00');
  assert.equal(afternoonTea.durationMinutes, 60);

  const eveningRun = parseNaturalLanguage('Evening run Monday at 6pm for 45m', CURRENT_DATE);
  assert.equal(eveningRun.title, 'Evening run');
  assert.equal(eveningRun.startTime, '18:00');
  assert.equal(eveningRun.durationMinutes, 45);
});

test('Generative random batch prompts generate N non-overlapping varied events cleanly', () => {
  const res10 = parsePlannerCommand('create 10 type random event ad assign random days and time', {
    currentDate: '2026-12-07',
    weekStart: '2026-12-07',
    startHour: 8,
    endHour: 20,
    scheduleContext: [
      { id: 'ex-1', title: 'Existing Monday morning', day: 0, start: 9, duration: 1.5, repeat: 'Weekly', category: 'classes' }
    ]
  });

  assert.equal(res10.intent, 'create');
  assert.equal(res10.events.length, 10);
  assert.equal(res10.clarificationNeeded, false);

  const distinctCats = new Set(res10.events.map((e) => e.category));
  const distinctDays = new Set(res10.events.map((e) => e.dayOfWeek));
  assert.ok(distinctCats.size >= 4, `Expected >= 4 categories, got ${distinctCats.size}`);
  assert.ok(distinctDays.size >= 4, `Expected >= 4 weekdays, got ${distinctDays.size}`);

  // Verify zero pairwise overlap among all 10 events and no collision with ex-1 (Mon 9:00-10:30)
  const slots = res10.events.map((e) => {
    assert.ok(e.title && e.title !== 'New event');
    assert.match(e.startTime, /^\d{2}:\d{2}$/);
    assert.ok(e.durationMinutes >= 30);
    assert.equal(e.clarificationNeeded, false);
    const [hh, mm] = e.startTime.split(':').map(Number);
    const start = hh + mm / 60;
    return { day: e.dayOfWeek, start, end: start + e.durationMinutes / 60 };
  });

  for (const s of slots) {
    if (s.day === 0) {
      assert.ok(s.end <= 9 + 0.001 || s.start >= 10.5 - 0.001, 'Collided with existing Monday class');
    }
  }
  for (let i = 0; i < slots.length; i++) {
    for (let j = i + 1; j < slots.length; j++) {
      if (slots[i].day === slots[j].day) {
        const overlaps = slots[i].start < slots[j].end - 0.001 && slots[i].end > slots[j].start + 0.001;
        assert.equal(overlaps, false, `Generated events ${i} and ${j} overlap on day ${slots[i].day}`);
      }
    }
  }

  // Category-constrained random events ("4 random study sessions")
  const resStudy4 = parsePlannerCommand('generate 4 random study sessions', {
    currentDate: '2026-12-07',
    weekStart: '2026-12-07'
  });
  assert.equal(resStudy4.intent, 'create');
  assert.equal(resStudy4.events.length, 4);
  assert.equal(resStudy4.clarificationNeeded, false);
  for (const ev of resStudy4.events) {
    assert.equal(ev.category, 'study');
  }

  // Specific event with "Random" in its title and an explicit clock time must NOT trigger random batch generation
  const literalRandom = parsePlannerCommand('Add Random coffee catch-up Friday at 3pm for 1h', {
    currentDate: '2026-12-07'
  });
  assert.equal(literalRandom.events.length, 1);
  assert.equal(literalRandom.event.dayOfWeek, 4);
  assert.equal(literalRandom.event.startTime, '15:00');
});

test('Generative K types x M weekly occurrences with random time and length produces K*M non-overlapping events', () => {
  const res = parsePlannerCommand(
    'generate 3 random type of event and spread them accross with random time and length, each event occurs 10 time a week',
    {
      currentDate: '2026-12-07',
      weekStart: '2026-12-07',
      startHour: 8,
      endHour: 20,
      scheduleContext: [
        { id: 'ex-1', title: 'Math class', day: 0, start: 9, duration: 1.5, repeat: 'Weekly', category: 'classes' }
      ]
    }
  );

  assert.equal(res.intent, 'create');
  assert.equal(res.events.length, 30);
  assert.equal(res.clarificationNeeded, false);

  const titleCounts = new Map();
  const durations = new Set();
  const days = new Set();
  const slots = [];

  for (const ev of res.events) {
    assert.equal(ev.clarificationNeeded, false);
    assert.ok(ev.title && !/^generate\s/i.test(ev.title), `Unexpected title: ${ev.title}`);
    assert.match(ev.startTime, /^\d{2}:\d{2}$/);
    assert.ok(ev.durationMinutes >= 30 && ev.durationMinutes <= 120);
    titleCounts.set(ev.title, (titleCounts.get(ev.title) || 0) + 1);
    durations.add(ev.durationMinutes);
    days.add(ev.dayOfWeek);

    const [hh, mm] = ev.startTime.split(':').map(Number);
    const start = hh + mm / 60;
    slots.push({ day: ev.dayOfWeek, start, end: start + ev.durationMinutes / 60 });
  }

  assert.equal(titleCounts.size, 3, `Expected 3 distinct event types, got ${titleCounts.size}`);
  for (const [title, count] of titleCounts.entries()) {
    assert.equal(count, 10, `Expected 10 occurrences for "${title}", got ${count}`);
  }
  assert.ok(durations.size >= 3, `Expected varied random lengths, got ${durations.size}`);
  assert.ok(days.size >= 6, `Expected spread across the week (>=6 days), got ${days.size}`);

  // Zero collision with existing Monday class and zero pairwise overlaps across all 30 events
  for (const s of slots) {
    if (s.day === 0) {
      assert.ok(s.end <= 9 + 0.001 || s.start >= 10.5 - 0.001, 'Collided with existing Monday class');
    }
  }
  for (let i = 0; i < slots.length; i++) {
    for (let j = i + 1; j < slots.length; j++) {
      if (slots[i].day === slots[j].day) {
        const overlaps = slots[i].start < slots[j].end - 0.001 && slots[i].end > slots[j].start + 0.001;
        assert.equal(overlaps, false, `Generated events ${i} and ${j} overlap on day ${slots[i].day}`);
      }
    }
  }

  // Non-random explicit command starting with "Generate" must strip "Generate" from title
  const explicitGen = parsePlannerCommand('Generate design review Friday at 3pm for 45m', {
    currentDate: '2026-12-07'
  });
  assert.equal(explicitGen.intent, 'create');
  assert.equal(explicitGen.events.length, 1);
  assert.equal(explicitGen.event.title.toLowerCase(), 'design review');
  assert.equal(explicitGen.event.dayOfWeek, 4);
  assert.equal(explicitGen.event.startTime, '15:00');
  assert.equal(explicitGen.event.durationMinutes, 45);
});

test('Generative varying lengths, generic "10 more" fallback, and short density adjustments', () => {
  // 1. "varying time start and length" generates 10 events with varied lengths
  const resVarying = parsePlannerCommand(
    'generate 10 random types of event with varying time start and length scatter them around the schedule',
    { currentDate: '2026-12-10', weekStart: '2026-12-07', startHour: 8, endHour: 20 }
  );
  assert.equal(resVarying.intent, 'create');
  assert.equal(resVarying.events.length, 10);
  assert.equal(resVarying.clarificationNeeded, false);
  const varyingDurs = new Set(resVarying.events.map((e) => e.durationMinutes));
  assert.ok(varyingDurs.size >= 3, `Expected varied durations, got ${varyingDurs.size}`);

  // Build existing schedule from first 10 events
  const existingOccs = resVarying.events.map((ev, i) => {
    const [hh, mm] = ev.startTime.split(':').map(Number);
    return {
      id: `ex-${i}`,
      title: ev.title,
      day: ev.dayOfWeek,
      start: hh + mm / 60,
      duration: ev.durationMinutes / 60,
      repeat: 'Once',
      category: ev.category
    };
  });

  // 2. "add more events to the schedule 10 more to be exact" works offline without word "random" and avoids existing 10 events
  const resMore10 = parsePlannerCommand(
    'add more events to the schedule 10 more to be exact',
    {
      currentDate: '2026-12-10',
      weekStart: '2026-12-07',
      startHour: 8,
      endHour: 20,
      scheduleContext: existingOccs
    }
  );
  assert.equal(resMore10.intent, 'create');
  assert.equal(resMore10.events.length, 10);
  assert.equal(resMore10.clarificationNeeded, false);
  for (const ev of resMore10.events) {
    assert.equal(/to be exact/i.test(ev.title), false);
    const [hh, mm] = ev.startTime.split(':').map(Number);
    const s = hh + mm / 60;
    const e = s + ev.durationMinutes / 60;
    const clashes = existingOccs.some((o) => o.day === ev.dayOfWeek && o.start < e - 0.001 && o.start + o.duration > s + 0.001);
    assert.equal(clashes, false, 'Generated event collided with existing schedule');
  }

  // 3. "more density" locally generates 10 varied non-overlapping events (never NEEDS DETAILS card)
  const resDensityMore = parsePlannerCommand(
    'more density',
    {
      currentDate: '2026-12-10',
      weekStart: '2026-12-07',
      startHour: 8,
      endHour: 20,
      scheduleContext: existingOccs
    }
  );
  assert.equal(resDensityMore.intent, 'create');
  assert.equal(resDensityMore.events.length, 10);
  assert.equal(resDensityMore.clarificationNeeded, false);
  assert.equal(resDensityMore.events.some((ev) => /more density/i.test(ev.title)), false);

  // 4. "less crowded" produces reply intent with clickable suggestions
  const resDensityLess = parsePlannerCommand(
    'less crowded',
    { currentDate: '2026-12-10', weekStart: '2026-12-07' }
  );
  assert.equal(resDensityLess.intent, 'reply');
  assert.ok(resDensityLess.replyMessage);
  assert.ok(Array.isArray(resDensityLess.suggestions) && resDensityLess.suggestions.length >= 2);
});
