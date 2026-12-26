import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDiscountStampDots,
  buildRebookConfirmParams,
  buildRebookSummary,
  buildScheduleRidePayload,
  inboxActionPlan,
  inboxItemActions,
  planNotificationResponse,
  pushFeedbackTarget,
  quickScheduleAt,
} from './engagement-view.ts';

const ROUTE = {
  pickup: { lat: 17.44, lng: 78.35, label: 'Home', addressLabel: 'Madhapur' },
  drop: { lat: 17.45, lng: 78.39, label: 'Office' },
  vehicleType: 'AUTO',
  vehicleClass: 'AUTO',
  estimatedFarePaise: 8500,
  reverseRoute: {
    pickup: { lat: 17.45, lng: 78.39, label: 'Office' },
    drop: { lat: 17.44, lng: 78.35, label: 'Home' },
  },
};

test('rebook confirm params mirror last/reverse route and vehicle prefill', () => {
  assert.deepEqual(buildRebookConfirmParams(ROUTE, 'last'), {
    pickupLat: '17.44',
    pickupLng: '78.35',
    pickupLabel: 'Home',
    dropLat: '17.45',
    dropLng: '78.39',
    dropLabel: 'Office',
    vehicleClass: 'AUTO',
    vehicleType: 'AUTO',
  });
  assert.deepEqual(buildRebookConfirmParams(ROUTE, 'reverse'), {
    pickupLat: '17.45',
    pickupLng: '78.39',
    pickupLabel: 'Office',
    dropLat: '17.44',
    dropLng: '78.35',
    dropLabel: 'Home',
    vehicleClass: 'AUTO',
    vehicleType: 'AUTO',
  });
  assert.equal(buildRebookConfirmParams(null), null);
  assert.deepEqual(buildRebookSummary(ROUTE, 'reverse'), {
    mode: 'reverse',
    pickupLabel: 'Office',
    dropLabel: 'Home',
    vehicleClass: 'AUTO',
    vehicleLabel: 'Auto',
    estimatedFarePaise: 8500,
    routeLabel: 'Office -> Home',
  });
  assert.deepEqual(
    buildRebookConfirmParams(
      { ...ROUTE, pickup: { lat: 1, lng: 2, addressLabel: 'Pickup address' } },
      'last',
      { scheduledAt: '2026-12-23T05:00:00.000Z' },
    ),
    {
      pickupLat: '1',
      pickupLng: '2',
      pickupLabel: 'Pickup address',
      dropLat: '17.45',
      dropLng: '78.39',
      dropLabel: 'Office',
      vehicleClass: 'AUTO',
      vehicleType: 'AUTO',
      scheduledAt: '2026-12-23T05:00:00.000Z',
    },
  );
});

test('quick schedule payload computes now + 15 minutes and validates vehicle/route', () => {
  assert.equal(quickScheduleAt('2026-12-23T04:15:00.000Z'), '2026-12-23T04:30:00.000Z');
  const payload = buildScheduleRidePayload({
    route: ROUTE,
    mode: 'last',
    scheduledAt: quickScheduleAt('2026-12-23T04:15:00.000Z'),
  });
  assert.deepEqual(payload, {
    pickup: { lat: 17.44, lng: 78.35, label: 'Home' },
    drop: { lat: 17.45, lng: 78.39, label: 'Office' },
    vehicleType: 'AUTO',
    scheduledAt: '2026-12-23T04:30:00.000Z',
  });
  assert.equal(buildScheduleRidePayload({ route: null, scheduledAt: 'x' }), null);
});

test('5-dot discount stamp card marks discounted/completed/next/upcoming states', () => {
  const noPass = buildDiscountStampDots({ completedRides: 3, passActive: false });
  assert.equal(noPass.eligibleOrdinals.join(','), '1,3,5');
  assert.equal(noPass.nextEligibleOrdinal, 5);
  assert.deepEqual(
    noPass.dots.map((dot) => dot.state),
    ['discounted', 'completed', 'discounted', 'next', 'upcoming'],
  );
  const pass = buildDiscountStampDots({ completedRides: 2, passActive: true });
  assert.equal(pass.eligibleOrdinals.length, 5);
  assert.deepEqual(
    pass.dots.map((dot) => dot.state),
    ['discounted', 'discounted', 'next', 'upcoming', 'upcoming'],
  );
  const allDone = buildDiscountStampDots({ completedRides: 9, passActive: false });
  assert.equal(allDone.completedRides, 5);
  assert.equal(allDone.nextEligibleOrdinal, null);
});

test('notification/inbox action plans map to backend feedback actions', () => {
  assert.deepEqual(planNotificationResponse(null), { action: 'opened', navigate: 'default' });
  assert.deepEqual(planNotificationResponse('BOOK_NOW'), { action: 'booked', navigate: 'default' });
  assert.deepEqual(planNotificationResponse('IN_15_MINS'), {
    action: 'snoozed_15m',
    navigate: 'quick15',
  });
  assert.deepEqual(planNotificationResponse('SKIP_TODAY'), {
    action: 'skipped',
    navigate: 'none',
  });
  assert.deepEqual(inboxActionPlan('REQUEST_RIDE'), {
    action: 'booked',
    navigate: 'default',
  });
  assert.deepEqual(pushFeedbackTarget({ templateId: 'commute.morning', dedupeKey: 'cust:commute.morning:2026-12-23' }), {
    templateId: 'commute.morning',
    dedupeKey: 'cust:commute.morning:2026-12-23',
  });
  assert.equal(pushFeedbackTarget({ templateId: 'commute.morning' }), null);
  assert.equal(pushFeedbackTarget({ dedupeKey: 'abc' }), null);
  assert.deepEqual(
    inboxItemActions({
      actions: [
        { identifier: 'BOOK_NOW', title: 'Book Now' },
        { identifier: '', title: 'Bad' },
      ],
    }),
    [{ identifier: 'BOOK_NOW', title: 'Book Now' }],
  );
});
