import test from 'node:test';
import assert from 'node:assert/strict';
import {
  captainActionRoute,
  inboxActionPlan,
  inboxItemActions,
  notificationActionCategory,
  planNotificationResponse,
  pushFeedbackTarget,
} from './engagement-view.ts';

test('pilot notification action plans map to feedback actions', () => {
  assert.deepEqual(planNotificationResponse(null), { action: 'opened', navigate: 'default' });
  assert.deepEqual(planNotificationResponse('GO_ONLINE'), {
    action: 'opened',
    navigate: 'default',
  });
  assert.deepEqual(planNotificationResponse('VIEW_PROGRESS'), {
    action: 'opened',
    navigate: 'default',
  });
  assert.deepEqual(planNotificationResponse('LATER'), {
    action: 'snoozed_15m',
    navigate: 'none',
  });
  assert.deepEqual(planNotificationResponse('SKIP_TODAY'), {
    action: 'skipped',
    navigate: 'none',
  });
  assert.deepEqual(inboxActionPlan('GO_ONLINE'), { action: 'opened', navigate: 'default' });
  assert.equal(captainActionRoute('GO_ONLINE'), '/(tabs)/home?goOnline=1');
  assert.equal(captainActionRoute('VIEW_PROGRESS'), '/milestones');
  assert.equal(captainActionRoute('LATER'), null);
});

test('pilot push feedback target, actions and action category parse safely', () => {
  assert.deepEqual(
    pushFeedbackTarget({ templateId: 'captain.slab_nudge', dedupeKey: 'rider:captain.slab_nudge:2026-12-23' }),
    { templateId: 'captain.slab_nudge', dedupeKey: 'rider:captain.slab_nudge:2026-12-23' },
  );
  assert.equal(pushFeedbackTarget({ templateId: 'captain.slab_nudge' }), null);
  assert.equal(pushFeedbackTarget({ dedupeKey: 'abc' }), null);
  assert.deepEqual(
    inboxItemActions({
      actions: [
        { identifier: 'GO_ONLINE', title: 'Go Online' },
        { identifier: 'VIEW_PROGRESS', title: 'View Progress' },
        { identifier: '', title: 'Bad' },
      ],
    }),
    [
      { identifier: 'GO_ONLINE', title: 'Go Online' },
      { identifier: 'VIEW_PROGRESS', title: 'View Progress' },
    ],
  );
  assert.equal(notificationActionCategory({ actionCategory: 'CAPTAIN_SLAB_NUDGE' }), 'CAPTAIN_SLAB_NUDGE');
  assert.equal(notificationActionCategory({ actionCategory: 'bad value!' }), null);
});
