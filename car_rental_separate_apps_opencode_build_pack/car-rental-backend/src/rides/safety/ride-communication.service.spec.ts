import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { RideCommunicationService } from './ride-communication.service';
import { RIDE_CHAT_MAX_MESSAGES, RIDE_DEV_MASKED_CALL_NUMBER } from './ride-communication.rules';
import { StubRideMaskedCallProvider } from './ride-masked-call.provider';
import { createInMemoryModel } from '../rides/ride-test.models';

const NOW = new Date('2026-12-21T07:00:00.000Z');
const CUSTOMER = { companyId: 'comp_a', customerId: 'cust_1' } as any;
const OTHER_CUSTOMER = { companyId: 'comp_a', customerId: 'cust_2' } as any;
const RIDER = { companyId: 'comp_a', riderId: 'rider_1' } as any;
const OTHER_RIDER = { companyId: 'comp_a', riderId: 'rider_2' } as any;
const ENV = { NODE_ENV: 'test', RIDES_MASKED_CALL_PROVIDER: 'stub' };

function buildHarness() {
  const rides = createInMemoryModel({ name: 'rides', unique: [{ fields: ['rideId'] }] });
  const audit = { write: jest.fn(async () => undefined) };
  const service = new RideCommunicationService(rides.model, audit as any);
  return { service, rides, audit };
}

async function seedRide(h: ReturnType<typeof buildHarness>, overrides: Record<string, any> = {}) {
  return h.rides.model.create({
    rideId: 'rd_1',
    companyId: 'comp_a',
    customerId: 'cust_1',
    zoneId: 'zone_a',
    vehicleClass: 'BIKE',
    status: 'in_progress',
    pickup: { lat: 17.44, lng: 78.44 },
    drop: { lat: 17.45, lng: 78.46 },
    assignment: { assignmentId: 'asg_1', riderId: 'rider_1', isActive: true },
    chatMessages: [],
    callSessions: [],
    pickupOtpHash: 'secret_otp_hash',
    version: 2,
    ...overrides,
  });
}

function responseOf(error: any): any {
  return error?.getResponse?.() ?? {};
}

describe('RideCommunicationService masked chat/call (Phase 6.5)', () => {
  it('persists customer/rider masked chat only for participants and audits without content or phones', async () => {
    const h = buildHarness();
    await seedRide(h);
    expect(await h.service.getCustomerThread(CUSTOMER, 'rd_1')).toEqual({ messages: [] });

    const customerMsg = await h.service.sendCustomerMessage(
      CUSTOMER,
      'rd_1',
      { text: '  At gate 2  ', quickReply: 'At pickup' },
      { now: NOW },
    );
    expect(customerMsg).toMatchObject({
      rideId: 'rd_1',
      senderRole: 'customer',
      text: 'At gate 2',
      quickReply: 'At pickup',
      createdAt: NOW.toISOString(),
    });
    expect(customerMsg.messageId).toMatch(/^rmsg_/);
    expect(JSON.stringify(customerMsg)).not.toContain('senderId');
    expect(JSON.stringify(customerMsg)).not.toContain('cust_1');

    const riderMsg = await h.service.sendRiderMessage(
      RIDER,
      'rd_1',
      { text: 'Coming in 2 min' },
      { now: new Date(NOW.getTime() + 1000) },
    );
    expect(riderMsg).toMatchObject({ senderRole: 'rider', text: 'Coming in 2 min' });

    const thread = await h.service.getCustomerThread(CUSTOMER, 'rd_1');
    expect(thread.messages).toHaveLength(2);
    expect(thread.messages.map((m: any) => m.senderRole)).toEqual(['customer', 'rider']);
    const riderThread = await h.service.getRiderThread(RIDER, 'rd_1');
    expect(riderThread.messages).toEqual(thread.messages);

    const stored = h.rides.rows[0];
    expect(stored.chatMessages).toHaveLength(2);
    expect(stored.chatMessages[0]).toMatchObject({
      rideId: 'rd_1',
      senderRole: 'customer',
      senderId: 'cust_1',
    });
    expect(JSON.stringify(h.audit.write.mock.calls)).not.toContain('At gate 2');
    expect(JSON.stringify(h.audit.write.mock.calls)).not.toContain('9876543210');
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'rides.chat.message_sent',
        entity: 'rides.ride',
        entityId: 'rd_1',
        after: expect.objectContaining({ senderRole: 'rider', textLength: 15 }),
      }),
    );

    await expect(h.service.getCustomerThread(OTHER_CUSTOMER, 'rd_1')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(h.service.getRiderThread(OTHER_RIDER, 'rd_1')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(h.service.sendRiderMessage(OTHER_RIDER, 'rd_1', { text: 'hi' })).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(h.service.getCustomerThread(CUSTOMER, 'missing')).rejects.toBeInstanceOf(NotFoundException);
    await expect(h.service.getCustomerThread({ companyId: '', customerId: '' } as any, 'rd_1')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(h.service.sendCustomerMessage(CUSTOMER, 'rd_1', { text: '   ' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(
      h.service.sendCustomerMessage(CUSTOMER, 'rd_1', { text: 'x'.repeat(1001) }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('closes chat/call for non-active rides and caps stored history at 100', async () => {
    const closed = buildHarness();
    await seedRide(closed, { status: 'completed' });
    const chatErr = await closed.service
      .sendCustomerMessage(CUSTOMER, 'rd_1', { text: 'hello' }, { now: NOW })
      .catch((error) => error);
    expect(chatErr).toBeInstanceOf(ConflictException);
    expect(responseOf(chatErr)).toMatchObject({
      code: 'RIDE_INVALID_TRANSITION',
      reasonCode: 'RIDE_CHAT_CLOSED',
    });
    const callErr = await closed.service
      .createRiderCallSession(RIDER, 'rd_1', {}, { now: NOW, env: ENV })
      .catch((error) => error);
    expect(callErr).toBeInstanceOf(ConflictException);
    expect(responseOf(callErr)).toMatchObject({ reasonCode: 'RIDE_CALL_CLOSED' });

    const h = buildHarness();
    const existing = Array.from({ length: RIDE_CHAT_MAX_MESSAGES }, (_, index) => ({
      messageId: `msg_${String(index).padStart(3, '0')}`,
      rideId: 'rd_1',
      senderRole: 'rider',
      text: `old-${index}`,
      createdAt: new Date(NOW.getTime() - (RIDE_CHAT_MAX_MESSAGES - index) * 1000),
    }));
    await seedRide(h, { chatMessages: existing });
    await h.service.sendCustomerMessage(CUSTOMER, 'rd_1', { text: 'newest' }, { now: NOW });
    expect(h.rides.rows[0].chatMessages).toHaveLength(RIDE_CHAT_MAX_MESSAGES);
    expect(h.rides.rows[0].chatMessages[0].messageId).toBe('msg_001');
    expect(h.rides.rows[0].chatMessages.at(-1)).toMatchObject({ text: 'newest', senderRole: 'customer' });
  });

  it('creates masked call sessions via provider port and fails closed without a provider', async () => {
    const h = buildHarness();
    await seedRide(h);
    const session = await h.service.createCustomerCallSession(
      CUSTOMER,
      'rd_1',
      { purpose: 'pickup' },
      { now: NOW, env: ENV, maskedCallProvider: new StubRideMaskedCallProvider() },
    );
    expect(session).toMatchObject({
      rideId: 'rd_1',
      actorRole: 'customer',
      purpose: 'pickup',
      maskedNumber: RIDE_DEV_MASKED_CALL_NUMBER,
      provider: 'stub-masked-call',
      devMode: true,
      live: false,
      expiresAt: new Date(NOW.getTime() + 900_000).toISOString(),
      createdAt: NOW.toISOString(),
    });
    expect(session.callSessionId).toMatch(/^rcall_/);
    expect(session.disclosure).toContain('non-dialable');
    expect(JSON.stringify(session)).not.toContain('actorId');
    expect(h.rides.rows[0].callSessions).toHaveLength(1);
    expect(h.rides.rows[0].callSessions[0]).toMatchObject({
      maskedNumber: RIDE_DEV_MASKED_CALL_NUMBER,
      provider: 'stub-masked-call',
      devMode: true,
    });
    expect(JSON.stringify(h.rides.rows[0])).not.toContain('9876543210');
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'rides.call_session.created',
        after: expect.objectContaining({ actorRole: 'customer', devMode: true, live: false }),
      }),
    );

    const none = buildHarness();
    await seedRide(none);
    const failed = await none.service
      .createRiderCallSession(RIDER, 'rd_1', { purpose: 'drop' }, { now: NOW, env: { NODE_ENV: 'test' } })
      .catch((error) => error);
    expect(failed).toBeInstanceOf(ServiceUnavailableException);
    expect(responseOf(failed)).toMatchObject({
      code: 'RIDE_PROVIDER_NOT_CONFIGURED',
      reason: 'RIDE_MASKED_CALL_PROVIDER_DISABLED',
    });
    expect(none.rides.rows[0].callSessions).toHaveLength(0);
    expect(none.audit.write).not.toHaveBeenCalled();

    const prod = await none.service
      .createCustomerCallSession(
        CUSTOMER,
        'rd_1',
        {},
        { now: NOW, env: { NODE_ENV: 'production', RIDES_MASKED_CALL_PROVIDER: 'stub' } },
      )
      .catch((error) => error);
    expect(prod.getResponse()).toMatchObject({ reason: 'DEV_ADAPTER_DISABLED_IN_PRODUCTION' });

    await expect(
      h.service.createCustomerCallSession(CUSTOMER, 'rd_1', { purpose: 'other' }, { now: NOW, env: ENV }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      h.service.createCustomerCallSession(OTHER_CUSTOMER, 'rd_1', {}, { now: NOW, env: ENV }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
