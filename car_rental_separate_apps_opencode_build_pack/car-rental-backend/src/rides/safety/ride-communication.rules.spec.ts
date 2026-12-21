import { BadRequestException } from '@nestjs/common';
import {
  RIDE_CHAT_MAX_MESSAGES,
  RIDE_DEV_MASKED_CALL_NUMBER,
  assertRideCallPurpose,
  isRideCommunicationOpen,
  listPublicRideChatMessages,
  normalizeRideChatMessageInput,
  resolveRideCallSessionTtlSec,
  toPublicRideCallSession,
  toPublicRideChatMessage,
} from './ride-communication.rules';
import {
  NoneRideMaskedCallProvider,
  StubRideMaskedCallProvider,
  UnavailableRideMaskedCallProvider,
  resolveRideMaskedCallProvider,
} from './ride-masked-call.provider';

const NOW = new Date('2026-12-21T07:00:00.000Z');

describe('ride masked communication rules (Phase 6.5)', () => {
  it('normalizes chat input and strips control characters with length caps', () => {
    expect(normalizeRideChatMessageInput({ text: '  Hello\u0000 there  ', quickReply: ' On my way ' })).toEqual({
      ok: true,
      text: 'Hello there',
      quickReply: 'On my way',
    });
    expect(normalizeRideChatMessageInput({ text: '   ' })).toEqual({ ok: false, error: 'CHAT_TEXT_REQUIRED' });
    expect(normalizeRideChatMessageInput({ text: 'x'.repeat(1001) })).toEqual({
      ok: false,
      error: 'CHAT_TEXT_TOO_LONG',
    });
    expect(normalizeRideChatMessageInput({ text: 'hi', quickReply: 'q'.repeat(81) })).toEqual({
      ok: false,
      error: 'CHAT_QUICK_REPLY_TOO_LONG',
    });
  });

  it('projects public chat messages without internal sender ids and caps the window', () => {
    const raw = [
      {
        messageId: 'msg_2',
        rideId: 'rd_1',
        senderRole: 'rider',
        senderId: 'rider_secret',
        phone: '9999999999',
        text: ' Arriving now ',
        quickReply: 'On my way',
        createdAt: '2026-12-21T07:01:00.000Z',
      },
      {
        messageId: 'msg_1',
        rideId: 'rd_1',
        senderRole: 'customer',
        senderId: 'cust_secret',
        text: 'At gate 2',
        createdAt: '2026-12-21T07:00:00.000Z',
      },
      { messageId: 'bad', rideId: 'rd_1', text: '   ', createdAt: new Date() },
      { messageId: 'bad2', rideId: 'rd_1', senderRole: 'rider', text: 'no date' },
    ];
    const messages = listPublicRideChatMessages(raw);
    expect(messages).toEqual([
      {
        messageId: 'msg_1',
        rideId: 'rd_1',
        senderRole: 'customer',
        text: 'At gate 2',
        createdAt: '2026-12-21T07:00:00.000Z',
      },
      {
        messageId: 'msg_2',
        rideId: 'rd_1',
        senderRole: 'rider',
        text: 'Arriving now',
        quickReply: 'On my way',
        createdAt: '2026-12-21T07:01:00.000Z',
      },
    ]);
    const serialized = JSON.stringify(messages);
    expect(serialized).not.toContain('senderId');
    expect(serialized).not.toContain('9999999999');

    const capped = listPublicRideChatMessages(
      Array.from({ length: RIDE_CHAT_MAX_MESSAGES + 10 }, (_, index) => ({
        messageId: `msg_${String(index).padStart(3, '0')}`,
        rideId: 'rd_1',
        senderRole: 'customer',
        text: `m${index}`,
        createdAt: new Date(NOW.getTime() + index * 1000).toISOString(),
      })),
    );
    expect(capped).toHaveLength(RIDE_CHAT_MAX_MESSAGES);
    expect(capped[0].messageId).toBe('msg_010');
    expect(toPublicRideChatMessage({ messageId: 'x', text: 'missing ride', createdAt: NOW })).toBeNull();
  });

  it('checks open ride statuses/call purposes and clamps call-session TTL', () => {
    expect(isRideCommunicationOpen('driver_assigned')).toBe(true);
    expect(isRideCommunicationOpen('payment_pending')).toBe(true);
    expect(isRideCommunicationOpen('completed')).toBe(false);
    expect(isRideCommunicationOpen('cancelled_by_customer')).toBe(false);
    expect(assertRideCallPurpose(undefined)).toBe('pickup');
    expect(assertRideCallPurpose('support')).toBe('support');
    expect(() => assertRideCallPurpose('other')).toThrow(BadRequestException);

    expect(resolveRideCallSessionTtlSec({})).toBe(900);
    expect(resolveRideCallSessionTtlSec({ RIDES_MASKED_CALL_SESSION_TTL_SEC: '5' })).toBe(60);
    expect(resolveRideCallSessionTtlSec({ RIDES_MASKED_CALL_SESSION_TTL_SEC: '99999' })).toBe(3600);
    expect(resolveRideCallSessionTtlSec({ RIDES_MASKED_CALL_SESSION_TTL_SEC: 'bad' })).toBe(900);
    expect(resolveRideCallSessionTtlSec({}, 1200)).toBe(1200);
  });

  it('projects call sessions to relay-only public fields and never marks dev sessions live', () => {
    const session = toPublicRideCallSession({
      callSessionId: 'rcall_1',
      rideId: 'rd_1',
      actorRole: 'customer',
      actorId: 'cust_1',
      purpose: 'pickup',
      maskedNumber: RIDE_DEV_MASKED_CALL_NUMBER,
      provider: 'stub-masked-call',
      devMode: true,
      live: true,
      disclosure: 'Dev stub',
      createdAt: NOW,
      expiresAt: new Date(NOW.getTime() + 900_000),
    });
    expect(session).toMatchObject({
      callSessionId: 'rcall_1',
      rideId: 'rd_1',
      actorRole: 'customer',
      purpose: 'pickup',
      maskedNumber: RIDE_DEV_MASKED_CALL_NUMBER,
      devMode: true,
      live: false,
    });
    expect(JSON.stringify(session)).not.toContain('actorId');
    expect(
      toPublicRideCallSession({ callSessionId: '', rideId: 'rd_1' }),
    ).toBeNull();
  });

  it('fails closed by default, stubs only outside production and reuses delivery provider selection', async () => {
    const none = resolveRideMaskedCallProvider({ NODE_ENV: 'test' });
    expect(none).toBeInstanceOf(NoneRideMaskedCallProvider);
    expect(none.live).toBe(false);
    const noneErr = await none
      .createSession({
        companyId: 'comp_a',
        rideId: 'rd_1',
        actorRole: 'customer',
        purpose: 'pickup',
        ttlSec: 900,
        now: NOW,
        callSessionId: 'rcall_1',
      })
      .catch((error) => error);
    expect(noneErr.getResponse()).toMatchObject({
      code: 'RIDE_PROVIDER_NOT_CONFIGURED',
      reason: 'RIDE_MASKED_CALL_PROVIDER_DISABLED',
    });
    expect(noneErr.getStatus()).toBe(503);

    const stub = resolveRideMaskedCallProvider({
      NODE_ENV: 'test',
      RIDES_MASKED_CALL_PROVIDER: 'stub',
    });
    expect(stub).toBeInstanceOf(StubRideMaskedCallProvider);
    const created = await stub.createSession({
      companyId: 'comp_a',
      rideId: 'rd_1',
      actorRole: 'rider',
      purpose: 'drop',
      ttlSec: 900,
      now: NOW,
      callSessionId: 'rcall_2',
    });
    expect(created).toEqual({
      maskedNumber: RIDE_DEV_MASKED_CALL_NUMBER,
      provider: 'stub-masked-call',
      devMode: true,
    });

    const fallback = resolveRideMaskedCallProvider({
      NODE_ENV: 'test',
      DELIVERY_MASKED_CALL_PROVIDER: 'stub',
    });
    expect(fallback).toBeInstanceOf(StubRideMaskedCallProvider);

    const prodStub = resolveRideMaskedCallProvider({
      NODE_ENV: 'production',
      RIDES_MASKED_CALL_PROVIDER: 'stub',
    });
    expect(prodStub).toBeInstanceOf(UnavailableRideMaskedCallProvider);
    expect(prodStub.reason).toBe('DEV_ADAPTER_DISABLED_IN_PRODUCTION');

    const carrier = resolveRideMaskedCallProvider({
      NODE_ENV: 'test',
      RIDES_MASKED_CALL_PROVIDER: 'carrier',
    });
    expect(carrier).toBeInstanceOf(UnavailableRideMaskedCallProvider);
    expect(carrier.reason).toBe('LIVE_ADAPTER_NOT_IMPLEMENTED');
    const carrierErr = await carrier
      .createSession({
        companyId: 'comp_a',
        rideId: 'rd_1',
        actorRole: 'customer',
        purpose: 'support',
        ttlSec: 900,
        now: NOW,
        callSessionId: 'rcall_3',
      })
      .catch((error) => error);
    expect(carrierErr.getResponse()).toMatchObject({ reason: 'LIVE_ADAPTER_NOT_IMPLEMENTED' });
  });
});
