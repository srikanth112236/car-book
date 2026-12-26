import { describe, expect, it } from 'vitest';
import {
  canCancelDelivery,
  canOpenDeliveryDispute,
  canRateDelivery,
  parseDeliveryEvidenceRefs,
  validateDeliveryCancelForm,
  validateDeliveryDisputeForm,
  validateDeliveryRateForm,
  buildDeliveryStatusStepper,
  formatDeliveryEta,
  isDeliveryExceptionStatus,
  isDeliveryTerminalStatus,
} from './delivery-tracking-view';

describe('delivery status stepper (Chunk 4.6)', () => {
  it('maps pre-assignment statuses to the first stage and advances through the journey', () => {
    const searching = buildDeliveryStatusStepper('searching_rider', []);
    expect(searching.steps.map((step) => step.key)).toEqual([
      'booked',
      'rider_assigned',
      'en_route_pickup',
      'arrived_pickup',
      'picked_up',
      'in_transit',
      'arrived_drop',
      'delivered',
    ]);
    expect(searching.currentKey).toBe('booked');
    expect(searching.steps[0].state).toBe('current');
    expect(searching.steps.slice(1).every((step) => step.state === 'upcoming')).toBe(true);

    const inTransit = buildDeliveryStatusStepper('in_transit', []);
    expect(inTransit.currentKey).toBe('in_transit');
    expect(inTransit.steps.find((step) => step.key === 'picked_up')?.state).toBe('done');
    expect(inTransit.steps.find((step) => step.key === 'in_transit')?.state).toBe('current');
    expect(inTransit.steps.find((step) => step.key === 'arrived_drop')?.state).toBe('upcoming');

    const arrivedDrop = buildDeliveryStatusStepper('arrived_drop', []);
    expect(arrivedDrop.currentKey).toBe('arrived_drop');
    expect(arrivedDrop.steps.find((step) => step.key === 'in_transit')?.state).toBe('done');
    expect(arrivedDrop.steps.find((step) => step.key === 'delivered')?.state).toBe('upcoming');
  });

  it('marks delivered/closed as completed without a current step', () => {
    for (const status of ['delivered', 'closed']) {
      const done = buildDeliveryStatusStepper(status, []);
      expect(done.completed).toBe(true);
      expect(done.exception).toBe(false);
      expect(done.currentKey).toBeNull();
      expect(done.steps.every((step) => step.state === 'done')).toBe(true);
    }
    expect(isDeliveryTerminalStatus('delivered')).toBe(true);
    expect(isDeliveryTerminalStatus('in_transit')).toBe(false);
  });

  it('treats cancel/RTO/dispute/failed statuses as exceptions and only marks timeline-proven stages done', () => {
    expect(isDeliveryExceptionStatus('cancelled_by_customer')).toBe(true);
    expect(isDeliveryExceptionStatus('rto_in_progress')).toBe(true);
    expect(isDeliveryExceptionStatus('in_transit')).toBe(false);

    const cancelled = buildDeliveryStatusStepper('cancelled_by_customer', [
      { status: 'booked', at: '2026-12-19T10:00:00.000Z' },
      { status: 'rider_assigned', at: '2026-12-19T10:01:00.000Z' },
    ]);
    expect(cancelled.exception).toBe(true);
    expect(cancelled.currentKey).toBeNull();
    expect(cancelled.steps.find((step) => step.key === 'booked')?.state).toBe('done');
    expect(cancelled.steps.find((step) => step.key === 'rider_assigned')?.state).toBe('done');
    expect(cancelled.steps.find((step) => step.key === 'delivered')?.state).toBe('upcoming');

    const rto = buildDeliveryStatusStepper('rto_in_progress', [
      { status: 'booked', at: '2026-12-19T10:00:00.000Z' },
      { status: 'picked_up', at: '2026-12-19T10:05:00.000Z' },
    ]);
    expect(rto.exception).toBe(true);
    expect(rto.steps.find((step) => step.key === 'picked_up')?.state).toBe('done');
    expect(rto.steps.find((step) => step.key === 'delivered')?.state).toBe('upcoming');
  });

  it('uses timeline entries as proof of skipped stages and handles unknown statuses honestly', () => {
    const withSkipped = buildDeliveryStatusStepper('arrived_drop', [
      { status: 'booked', at: '2026-12-19T10:00:00.000Z' },
      { status: 'picked_up', at: '2026-12-19T10:05:00.000Z' },
    ]);
    expect(withSkipped.steps.find((step) => step.key === 'picked_up')?.state).toBe('done');

    const unknown = buildDeliveryStatusStepper('mystery_state', []);
    expect(unknown.exception).toBe(true);
    expect(unknown.currentKey).toBeNull();
    expect(unknown.steps.every((step) => step.state === 'upcoming')).toBe(true);
  });
});

describe('delivery customer actions policy (cancel / dispute / rate)', () => {
  it('gates cancel, dispute and rate by job status and existing state', () => {
    for (const status of ['booked', 'searching_rider', 'no_rider_found', 'rider_assigned', 'en_route_pickup', 'arrived_pickup']) {
      expect(canCancelDelivery(status)).toBe(true);
    }
    for (const status of ['picked_up', 'in_transit', 'arrived_drop', 'delivered', 'cancelled_by_customer']) {
      expect(canCancelDelivery(status)).toBe(false);
    }
    expect(canOpenDeliveryDispute('in_transit')).toBe(true);
    expect(canOpenDeliveryDispute('delivered')).toBe(true);
    expect(canOpenDeliveryDispute('booked')).toBe(false);
    expect(canOpenDeliveryDispute('disputed')).toBe(false);
    expect(canOpenDeliveryDispute('delivered', { status: 'open' })).toBe(false);
    expect(canOpenDeliveryDispute('delivered', { status: 'resolved_rejected' })).toBe(true);
    expect(canRateDelivery('delivered')).toBe(true);
    expect(canRateDelivery('closed')).toBe(true);
    expect(canRateDelivery('delivered', 5)).toBe(false);
    expect(canRateDelivery('in_transit')).toBe(false);
  });

  it('parses evidence refs and validates cancel/dispute/rate forms client-side', () => {
    expect(parseDeliveryEvidenceRefs('photo_1, photo_2\nphoto_1, , receipt_3')).toEqual([
      'photo_1',
      'photo_2',
      'receipt_3',
    ]);
    expect(validateDeliveryCancelForm({ reason: 'changed_plan' })).toBeNull();
    expect(validateDeliveryCancelForm({ reason: 'bogus' })).toMatch(/reason/i);
    expect(validateDeliveryCancelForm({ reason: 'other', note: 'x'.repeat(501) })).toMatch(/500/);
    expect(validateDeliveryDisputeForm({ reason: 'damaged', description: 'short' })).toBeNull();
    expect(validateDeliveryDisputeForm({ reason: 'damaged', description: 'no' })).toMatch(/5 characters/);
    expect(validateDeliveryDisputeForm({ reason: 'bogus', description: 'valid description' })).toMatch(/reason/i);
    expect(
      validateDeliveryDisputeForm({
        reason: 'damaged',
        description: 'valid description',
        evidenceIds: Array.from({ length: 11 }, (_, index) => `ref_${index}`),
      }),
    ).toMatch(/at most 10/);
    expect(validateDeliveryDisputeForm({ reason: 'damaged', description: 'x'.repeat(2001) })).toMatch(/2000/);
    expect(validateDeliveryRateForm({ rating: 5, comment: 'Great', tags: ['On time'] })).toBeNull();
    expect(validateDeliveryRateForm({ rating: null })).toMatch(/1 to 5/);
    expect(validateDeliveryRateForm({ rating: 6 })).toMatch(/1 to 5/);
    expect(validateDeliveryRateForm({ rating: 4, comment: 'x'.repeat(1001) })).toMatch(/1000/);
    expect(validateDeliveryRateForm({ rating: 4, tags: ['x'.repeat(41)] })).toMatch(/1-40/);
  });
});

describe('delivery ETA formatting', () => {
  it('formats seconds honestly and returns null when missing or invalid', () => {
    expect(formatDeliveryEta(undefined)).toBeNull();
    expect(formatDeliveryEta(null)).toBeNull();
    expect(formatDeliveryEta(-5)).toBeNull();
    expect(formatDeliveryEta(Number.NaN)).toBeNull();
    expect(formatDeliveryEta(0)).toBe('Under 1 min');
    expect(formatDeliveryEta(30)).toBe('Under 1 min');
    expect(formatDeliveryEta(60)).toBe('1 min');
    expect(formatDeliveryEta(600)).toBe('10 min');
    expect(formatDeliveryEta(3600)).toBe('1 hr');
    expect(formatDeliveryEta(3900)).toBe('1 hr 5 min');
  });
});
