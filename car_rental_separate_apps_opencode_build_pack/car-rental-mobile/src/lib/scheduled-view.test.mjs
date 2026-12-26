import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildScheduledStopsView,
  formatScheduledAt,
  scheduledCountdownLabel,
} from './scheduled-view.ts';

test('scheduled time formatting and countdown labels', () => {
  assert.match(formatScheduledAt('2026-12-24T04:15:00.000Z'), /09:45/);
  assert.equal(formatScheduledAt(''), '');
  assert.equal(formatScheduledAt('not-a-date'), '');
  const now = new Date('2026-12-23T04:15:00.000Z');
  assert.equal(scheduledCountdownLabel('2026-12-23T04:45:00.000Z', now), 'in 30 min');
  assert.equal(scheduledCountdownLabel('2026-12-23T06:15:00.000Z', now), 'in 2h');
  assert.equal(scheduledCountdownLabel('2026-12-23T06:45:00.000Z', now), 'in 2h 30m');
  assert.equal(scheduledCountdownLabel('2026-12-25T04:15:00.000Z', now), 'in 2d 0h');
  assert.equal(scheduledCountdownLabel('2026-12-23T04:00:00.000Z', now), 'Pickup time reached');
});

test('stop rows derive status from stopEvents then currentStopIndex', () => {
  const rows = buildScheduledStopsView({
    stops: [
      { lat: 17.44, lng: 78.44, addressLabel: 'Bakery' },
      { lat: 17.45, lng: 78.45 },
      { lat: 17.46, lng: 78.46, label: 'Office' },
    ],
    stopEvents: [
      { stopIndex: 0, action: 'depart', at: '2026-12-23T05:00:00.000Z' },
      { stopIndex: 1, action: 'arrive', at: '2026-12-23T05:10:00.000Z' },
    ],
    currentStopIndex: 1,
  });
  assert.deepEqual(
    rows.map((row) => [row.label, row.status, row.statusLabel]),
    [
      ['Bakery', 'departed', 'Completed'],
      ['Stop 2', 'arrived', 'Current stop'],
      ['Office', 'upcoming', 'Upcoming'],
    ],
  );
  assert.deepEqual(buildScheduledStopsView({ stops: null }), []);
});
