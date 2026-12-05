import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeEventRecord } from '../calendar-engine.mjs';
import { parseIcsText, serializeIcsEvents } from '../ics-codec.mjs';

test('serializeIcsEvents and parseIcsText round-trip recurrence, exdates, location, notes, and VALARM', () => {
  const week0 = new Date(2026, 10, 30);
  const inputEvents = [
    normalizeEventRecord({
      id: 'ev-ics-1',
      title: 'Organic Chemistry, Lab; Section B',
      day: 2,
      start: 14.5,
      duration: 2,
      repeat: 'Biweekly',
      startDate: '2026-12-02',
      endDate: '2026-12-30',
      exdates: ['2026-12-16'],
      location: 'Science Wing, 110',
      notes: 'Bring goggles\nLab coat',
      reminderMinutes: 15
    }, 0, week0),
    normalizeEventRecord({
      id: 'ev-ics-2',
      title: 'Gym session',
      day: 4,
      start: 18,
      duration: 1,
      repeat: 'Once',
      startDate: '2026-12-04',
      reminderMinutes: 30
    }, 1, week0)
  ];

  const ics = serializeIcsEvents(inputEvents, (dayIdx) => new Date(2026, 10, 30 + dayIdx));
  assert.match(ics, /BEGIN:VCALENDAR/);
  assert.match(ics, /BEGIN:VALARM/);
  assert.match(ics, /TRIGGER:-PT15M/);
  assert.match(ics, /RRULE:FREQ=WEEKLY;INTERVAL=2;UNTIL=20261230T235959/);
  assert.match(ics, /EXDATE:20261216T143000/);

  const restored = parseIcsText(ics, week0, 'mon');
  assert.equal(restored.length, 2);

  assert.equal(restored[0].title, 'Organic Chemistry, Lab; Section B');
  assert.equal(restored[0].start, 14.5);
  assert.equal(restored[0].duration, 2);
  assert.equal(restored[0].repeat, 'Biweekly');
  assert.equal(restored[0].endDate, '2026-12-30');
  assert.deepEqual(restored[0].exdates, ['2026-12-16']);
  assert.equal(restored[0].location, 'Science Wing, 110');
  assert.equal(restored[0].notes, 'Bring goggles\nLab coat');
  assert.equal(restored[0].reminderMinutes, 15);

  assert.equal(restored[1].title, 'Gym session');
  assert.equal(restored[1].repeat, 'Once');
  assert.equal(restored[1].reminderMinutes, 30);
});

test('parseIcsText unfolds wrapped lines and handles folded SUMMARY + PT1H VALARM', () => {
  const foldedIcs = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'BEGIN:VEVENT',
    'UID:folded-1@example.edu',
    'DTSTART:20261203T093000',
    'DTEND:20261203T110000',
    'SUMMARY:Algorithms ',
    ' & Data Structures',
    'RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR',
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    'TRIGGER:-PT1H',
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR'
  ].join('\r\n');

  const events = parseIcsText(foldedIcs, new Date(2026, 10, 30), 'mon');
  assert.equal(events.length, 1);
  assert.equal(events[0].title, 'Algorithms & Data Structures');
  assert.equal(events[0].start, 9.5);
  assert.equal(events[0].duration, 1.5);
  assert.equal(events[0].repeat, 'Weekdays');
  assert.equal(events[0].reminderMinutes, 60);
});
