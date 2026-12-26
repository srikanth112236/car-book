import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildVoiceText,
  voiceEventForPush,
  voiceLanguageBcp47,
} from './voice-alerts.ts';

test('voice templates localize amounts and slab rates', () => {
  assert.equal(
    buildVoiceText({ kind: 'offer', netPaise: 60350 }, 'en'),
    'New ride offer. You earn ₹604.',
  );
  assert.equal(buildVoiceText({ kind: 'offer' }, 'en'), 'New ride offer received.');
  assert.equal(
    buildVoiceText({ kind: 'slab', rateBps: 1200 }, 'en'),
    'Commission updated to 12%.',
  );
  assert.equal(buildVoiceText({ kind: 'slab' }, 'en'), 'Commission slab updated.');
  assert.equal(
    buildVoiceText({ kind: 'payout', amountPaise: 49500 }, 'en'),
    'Payout credited. ₹495 sent to your account.',
  );
  const hindi = buildVoiceText({ kind: 'offer', netPaise: 10000 }, 'hi');
  assert.match(hindi, /₹100/);
  assert.equal(voiceLanguageBcp47('te'), 'te-IN');
  assert.equal(voiceLanguageBcp47('en'), 'en-IN');
});

test('push event mapping dedupes payouts and slabs', () => {
  const payout = voiceEventForPush('payout.credited', { payoutId: 'rpo_1', amountPaise: 50000 });
  assert.deepEqual(payout?.event, { kind: 'payout', amountPaise: 50000 });
  assert.equal(payout?.dedupeKey, 'payout:rpo_1');
  const slab = voiceEventForPush('commission.slab_changed', { rateBps: 1000, asOf: 't1' });
  assert.deepEqual(slab?.event, { kind: 'slab', rateBps: 1000 });
  assert.equal(voiceEventForPush('free_day.expiry_reminder', { creditId: 'c1' })?.event.kind, 'freeDayExpiry');
  assert.equal(voiceEventForPush('ride.state_changed', {}), null);
});
