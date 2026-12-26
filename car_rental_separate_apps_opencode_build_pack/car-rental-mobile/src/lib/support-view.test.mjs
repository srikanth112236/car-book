import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMobileSupportSlaBadge,
  formatSupportDuration,
  supportCategoryLabel,
  supportEventLabel,
  supportPriorityLabel,
  supportSenderLabel,
  supportStatusLabel,
  supportStatusTone,
  validateSupportMessageDraft,
  validateSupportTicketDraft,
} from './support-view.ts';

const NOW = Date.parse('2026-12-23T07:30:00.000Z');

function ticket(overrides = {}) {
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
      state: 'on_track',
      remainingMs: 1_800_000,
    },
    ...overrides,
  };
}

test('support labels, tones and input validation', () => {
  assert.equal(supportStatusLabel('waiting_on_customer'), 'Waiting on you');
  assert.equal(supportStatusTone('escalated'), 'danger');
  assert.equal(supportCategoryLabel('ride'), 'Ride issue');
  assert.equal(supportPriorityLabel('urgent'), 'Urgent');
  assert.equal(supportSenderLabel({ senderType: 'support' }), 'Kwiqdo Support');
  assert.equal(supportEventLabel({ type: 'status_changed', fromStatus: 'open', toStatus: 'resolved' }), 'Status changed: Open -> Resolved');
  assert.equal(validateSupportTicketDraft({ subject: 'no', description: 'x' }).ok, false);
  assert.deepEqual(validateSupportTicketDraft({ subject: 'Ride delay', description: 'Was late' }), { ok: true });
  assert.equal(validateSupportMessageDraft('').ok, false);
  assert.equal(validateSupportMessageDraft('', 1).ok, true);
  assert.equal(validateSupportMessageDraft('hello').ok, true);
});

test('mobile SLA badges handle on track, due soon, breached, paused and resolved', () => {
  assert.equal(buildMobileSupportSlaBadge(ticket(), NOW).label, 'SLA on track');
  assert.equal(buildMobileSupportSlaBadge(ticket(), Date.parse('2026-12-23T07:50:00.000Z')).label, 'SLA due soon');
  assert.equal(buildMobileSupportSlaBadge(ticket(), Date.parse('2026-12-23T08:05:00.000Z')).label, 'SLA breached');
  const paused = buildMobileSupportSlaBadge(
    ticket({ status: 'waiting_on_customer', slaPaused: true, sla: { ...ticket().sla, paused: true, pausedTotalMs: 900_000 } }),
    NOW,
  );
  assert.equal(paused.label, 'SLA paused');
  assert.ok(paused.detail.includes('15m paused'));
  assert.equal(buildMobileSupportSlaBadge(ticket({ status: 'resolved' }), NOW).label, 'SLA met');
  assert.equal(formatSupportDuration(3_900_000), '1h 5m');
});
