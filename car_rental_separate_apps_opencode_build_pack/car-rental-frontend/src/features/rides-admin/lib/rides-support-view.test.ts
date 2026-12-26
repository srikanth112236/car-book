import { describe, expect, it } from 'vitest';
import {
  buildRideSupportQueueQuery,
  newRidesSupportIdempotencyKey,
} from '../api/rides-support.api';
import {
  buildSupportSlaBadge,
  formatSupportDuration,
  supportEscalationLabel,
  supportPriorityBadgeTone,
  supportRequesterLabel,
  supportSlaStateLabel,
  supportStatusBadgeTone,
  supportStatusLabel,
  validateSupportEscalationReason,
  validateSupportReply,
} from './rides-support-view';

function summary(overrides: Record<string, any> = {}) {
  return {
    status: 'open',
    slaPaused: false,
    slaBreached: false,
    firstResponseBreached: false,
    resolutionBreached: false,
    slaDueAt: '2026-12-23T08:00:00.000Z',
    sla: {
      dueAt: '2026-12-23T08:00:00.000Z',
      paused: false,
      pausedTotalMs: 0,
      breached: false,
      firstResponseBreached: false,
      resolutionBreached: false,
      state: 'on_track',
      remainingMs: 3_600_000,
    },
    ...overrides,
  };
}

describe('rides support queue view helpers (P2.4)', () => {
  it('maps statuses, priorities and requester labels honestly', () => {
    expect(supportStatusLabel('waiting_on_customer')).toBe('Waiting on customer');
    expect(supportStatusLabel('in_progress')).toBe('In progress');
    expect(supportStatusBadgeTone('escalated')).toBe('danger');
    expect(supportStatusBadgeTone('resolved')).toBe('ok');
    expect(supportPriorityBadgeTone('urgent')).toBe('danger');
    expect(supportPriorityBadgeTone('low')).toBe('neutral');
    expect(supportSlaStateLabel('due_soon')).toBe('Due soon');
    expect(supportRequesterLabel({ requesterType: 'rider', requesterId: 'rider_1' })).toBe('Captain rider_1');
    expect(supportRequesterLabel({ requesterType: 'customer', requesterId: 'cust_1' })).toBe('Customer cust_1');
    expect(supportEscalationLabel(0)).toBe('Not escalated');
    expect(supportEscalationLabel(2)).toBe('Level 2/3 escalation');
  });

  it('builds live SLA badges from server due/breach/pause state', () => {
    const now = Date.parse('2026-12-23T07:30:00.000Z');
    expect(buildSupportSlaBadge(summary(), now)).toMatchObject({ label: 'SLA on track', tone: 'ok' });
    expect(buildSupportSlaBadge(summary(), now).detail).toContain('30m');
    const dueSoon = buildSupportSlaBadge(summary(), Date.parse('2026-12-23T07:50:00.000Z'));
    expect(dueSoon).toMatchObject({ label: 'SLA due soon', tone: 'warn' });
    const breached = buildSupportSlaBadge(summary(), Date.parse('2026-12-23T08:05:00.000Z'));
    expect(breached).toMatchObject({ label: 'SLA breached', tone: 'danger' });
    expect(breached.detail).toContain('5m');
    const paused = buildSupportSlaBadge(
      summary({
        status: 'waiting_on_customer',
        slaPaused: true,
        sla: { ...summary().sla, paused: true, pausedTotalMs: 1_800_000 },
      }),
      now,
    );
    expect(paused).toMatchObject({ label: 'SLA paused', tone: 'info' });
    expect(paused.detail).toContain('30m paused');
    const met = buildSupportSlaBadge(summary({ status: 'resolved' }), now);
    expect(met).toMatchObject({ label: 'SLA met', tone: 'ok' });
    const storedBreach = buildSupportSlaBadge(
      summary({ status: 'resolved', resolutionBreached: true, sla: { ...summary().sla, breached: true } }),
      now,
    );
    expect(storedBreach).toMatchObject({ label: 'SLA breached', tone: 'danger' });
    expect(formatSupportDuration(900_000)).toBe('15m');
    expect(formatSupportDuration(3_900_000)).toBe('1h 5m');
    expect(formatSupportDuration(90_000_000)).toBe('1d 1h');
  });

  it('validates escalation/reply inputs and builds queue query/idempotency values', () => {
    expect(validateSupportEscalationReason('no')).toMatchObject({ ok: false });
    expect(validateSupportEscalationReason('Customer impact')).toEqual({ ok: true });
    expect(validateSupportReply('')).toMatchObject({ ok: false });
    expect(validateSupportReply('', 1)).toEqual({ ok: true });
    expect(validateSupportReply('x'.repeat(4001))).toMatchObject({ ok: false });
    expect(
      buildRideSupportQueueQuery({
        status: 'open',
        category: 'ride',
        assignee: 'unassigned',
        breached: 'true',
        priority: '',
        page: 2,
      }),
    ).toBe('?page=2&status=open&category=ride&assignee=unassigned&breached=true');
    expect(buildRideSupportQueueQuery({})).toBe('');
    expect(newRidesSupportIdempotencyKey('rides-support')).toMatch(/^rides-support-/);
  });
});
