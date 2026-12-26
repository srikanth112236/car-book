import test from 'node:test';
import assert from 'node:assert/strict';
import {
  dedupeShiftWindows,
  isValidShiftWindow,
  shiftDayLabel,
  shiftWindowLabel,
  suggestionToWindow,
  suggestionWindowLabel,
} from './shift-view.ts';

test('shift window labels, validation and dedupe', () => {
  assert.equal(shiftDayLabel(1), 'Monday');
  assert.equal(shiftDayLabel(0), 'Sunday');
  assert.equal(
    shiftWindowLabel({ dayOfWeek: 3, startHour: 6, endHour: 9 }),
    'Wednesday 06:00–09:00',
  );
  assert.equal(isValidShiftWindow({ dayOfWeek: 1, startHour: 8, endHour: 12 }), true);
  assert.equal(isValidShiftWindow({ dayOfWeek: 1, startHour: 12, endHour: 8 }), false);
  assert.equal(isValidShiftWindow({ dayOfWeek: 7, startHour: 8, endHour: 12 }), false);
  const windows = dedupeShiftWindows([
    { dayOfWeek: 1, startHour: 8, endHour: 12 },
    { dayOfWeek: 1, startHour: 8, endHour: 12 },
    { dayOfWeek: 2, startHour: 8, endHour: 12 },
  ]);
  assert.equal(windows.length, 2);
  const suggestion = {
    dayOfWeek: 5,
    hourIst: 21,
    windowLabel: '21:00–24:00',
    demandCount: 9,
    completedCount: 7,
    avgNetEarningsPaise: 45000,
    expectedEarningsPaise: 405000,
    score: 405000,
  };
  assert.equal(suggestionWindowLabel(suggestion), 'Friday · 21:00–24:00 IST');
  assert.deepEqual(suggestionToWindow(suggestion), { dayOfWeek: 5, startHour: 21, endHour: 24 });
});
