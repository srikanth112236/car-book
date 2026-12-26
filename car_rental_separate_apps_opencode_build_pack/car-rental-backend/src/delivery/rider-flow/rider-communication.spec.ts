import 'reflect-metadata';
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
  RequestMethod,
} from '@nestjs/common';
import {
  GUARDS_METADATA,
  HTTP_CODE_METADATA,
  INTERCEPTORS_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { DeliveryContractHeadersInterceptor } from '../admin/delivery-contract-headers.interceptor';
import { DELIVERY_ROUTES } from '../contracts/delivery-route-manifest';
import { DeliveryJobSchema } from '../jobs/schemas/delivery-job.schema';
import { DeliveryIdempotencyInterceptor } from '../idempotency/delivery-idempotency.interceptor';
import { RiderBearerGuard } from '../riders/rider-bearer.guard';
import {
  DEV_MASKED_CALL_NUMBER,
  RIDER_CHAT_MAX_MESSAGES,
  isJobChatOpen,
  listPublicChatMessages,
  normalizeRiderChatMessageInput,
  resolveMaskedCallSessionTtlSec,
} from './rider-communication.rules';
import { resolveMaskedCallProvider } from '../providers/masked-call.provider';
import { RiderCommunicationService } from './rider-communication.service';
import { RiderJobFlowController } from './rider-job-flow.controller';

const NOW = new Date('2026-12-20T10:00:00.000Z');
const RIDER_A = { companyId: 'comp_a', riderId: 'rider_a' } as any;
const RIDER_B = { companyId: 'comp_a', riderId: 'rider_b' } as any;
const OTHER_TENANT = { companyId: 'comp_b', riderId: 'rider_a' } as any;
const CUSTOMER_PHONE = '9876543210';
const RIDER_PHONE = '9123456780';

function clone<T>(value: T): T {
  if (value instanceof Date) return new Date(value.getTime()) as any;
  if (Array.isArray(value)) return value.map(clone) as any;
  if (value && typeof value === 'object') {
    const out: Record<string, any> = {};
    for (const [key, item] of Object.entries(value as Record<string, any>)) out[key] = clone(item);
    return out as T;
  }
  return value;
}

function getPath(doc: any, path: string): any {
  return String(path)
    .split('.')
    .reduce((acc, part) => (acc === undefined || acc === null ? undefined : acc[part]), doc);
}

function matches(doc: any, filter: Record<string, any>): boolean {
  if (!doc) return false;
  for (const [key, expected] of Object.entries(filter ?? {})) {
    const actual = getPath(doc, key);
    if (expected && typeof expected === 'object' && !(expected instanceof Date) && '$in' in expected) {
      if (!(expected.$in as any[]).includes(actual)) return false;
    } else if (actual !== expected) {
      return false;
    }
  }
  return true;
}

function baseJob(overrides: Record<string, any> = {}) {
  return {
    companyId: 'comp_a',
    jobId: 'job_1',
    jobNumber: 'DEL-20261220-000001',
    status: 'en_route_pickup',
    customerContact: { name: 'Asha', phone: CUSTOMER_PHONE },
    pickup: { contactName: 'Asha', contactPhone: CUSTOMER_PHONE },
    drop: { contactName: 'Ravi', contactPhone: RIDER_PHONE },
    assignment: {
      riderId: 'rider_a',
      rider: { name: 'Ravi', phone: RIDER_PHONE, phoneMasked: '91******80' },
    },
    chatMessages: [] as any[],
    callSessions: [] as any[],
    ...overrides,
  };
}

function makeHarness(options: { job?: any; assignment?: any } = {}) {
  const state = { job: clone(options.job ?? baseJob()) };
  const assignment =
    options.assignment === undefined
      ? { companyId: 'comp_a', jobId: state.job.jobId, riderId: 'rider_a', isActive: true }
      : options.assignment;
  const audit = { write: jest.fn(async (entry: any) => entry) };
  const realtime = {
    publishToJob: jest.fn(async () => ({})),
    publishToRider: jest.fn(async () => ({})),
    publishToZone: jest.fn(async () => ({})),
  };
  const applyPush = (update: Record<string, any>) => {
    for (const [field, spec] of Object.entries(update.$push ?? {})) {
      const arr: any[] = Array.isArray(state.job[field]) ? [...state.job[field]] : [];
      if (spec && typeof spec === 'object' && Array.isArray((spec as any).$each)) {
        arr.push(...clone((spec as any).$each));
        const slice = (spec as any).$slice;
        if (typeof slice === 'number' && slice < 0) arr.splice(0, Math.max(0, arr.length + slice));
      } else {
        arr.push(clone(spec));
      }
      state.job[field] = arr;
    }
  };
  const jobs = {
    findOne: jest.fn((filter: Record<string, any>) => ({
      lean: async () => (matches(state.job, filter) ? clone(state.job) : null),
    })),
    findOneAndUpdate: jest.fn(async (filter: Record<string, any>, update: Record<string, any>) => {
      if (!matches(state.job, filter)) return null;
      applyPush(update);
      return clone(state.job);
    }),
  };
  const assignments = {
    findOne: jest.fn((filter: Record<string, any>) => ({
      lean: async () => (matches(assignment, filter) ? clone(assignment) : null),
    })),
  };
  const service = new RiderCommunicationService(
    jobs as any,
    assignments as any,
    audit as any,
    realtime as any,
  );
  return { service, jobs, assignments, audit, realtime, state };
}

describe('rider masked communication rules', () => {
  it('normalizes chat input and rejects blank/oversized payloads', () => {
    expect(normalizeRiderChatMessageInput({ text: '  Hello\u0000 there  ', quickReply: ' On my way ' })).toEqual({
      ok: true,
      text: 'Hello there',
      quickReply: 'On my way',
    });
    expect(normalizeRiderChatMessageInput({ text: '   ' })).toEqual({
      ok: false,
      error: 'CHAT_TEXT_REQUIRED',
    });
    expect(normalizeRiderChatMessageInput({ text: 'x'.repeat(1001) })).toEqual({
      ok: false,
      error: 'CHAT_TEXT_TOO_LONG',
    });
    expect(normalizeRiderChatMessageInput({ text: 'hi', quickReply: 'q'.repeat(81) })).toEqual({
      ok: false,
      error: 'CHAT_QUICK_REPLY_TOO_LONG',
    });
  });

  it('projects persisted messages to safe public fields only', () => {
    const messages = listPublicChatMessages([
      {
        messageId: 'msg_2',
        jobId: 'job_1',
        senderRole: 'rider',
        senderId: 'rider_a',
        text: 'Second',
        createdAt: new Date('2026-12-20T10:01:00.000Z'),
      },
      {
        messageId: 'msg_1',
        jobId: 'job_1',
        senderRole: 'customer',
        senderId: 'customer_1',
        text: 'First',
        quickReply: 'Thanks',
        createdAt: new Date('2026-12-20T10:00:00.000Z'),
      },
      { messageId: 'bad', jobId: 'job_1', text: '   ', createdAt: new Date() },
      { messageId: 'bad2', jobId: 'job_1', senderRole: 'rider', text: 'no date' },
    ]);
    expect(messages).toEqual([
      {
        messageId: 'msg_1',
        jobId: 'job_1',
        senderRole: 'customer',
        text: 'First',
        quickReply: 'Thanks',
        createdAt: '2026-12-20T10:00:00.000Z',
      },
      {
        messageId: 'msg_2',
        jobId: 'job_1',
        senderRole: 'rider',
        text: 'Second',
        createdAt: '2026-12-20T10:01:00.000Z',
      },
    ]);
    expect(JSON.stringify(messages)).not.toContain('senderId');
  });

  it('resolves masked-call provider selection and TTL bounds honestly', () => {
    expect(isJobChatOpen('en_route_pickup')).toBe(true);
    expect(isJobChatOpen('rto_in_progress')).toBe(true);
    expect(isJobChatOpen('delivered')).toBe(false);
    expect(isJobChatOpen('failed')).toBe(false);

    expect(RIDER_CHAT_MAX_MESSAGES).toBe(100);

    const stub = resolveMaskedCallProvider({
      NODE_ENV: 'test',
      DELIVERY_MASKED_CALL_PROVIDER: 'stub',
    });
    expect(stub).toMatchObject({
      name: 'stub-masked-call',
      selection: 'stub',
      devMode: true,
      live: false,
      ready: true,
    });
    const defaultProvider = resolveMaskedCallProvider({ NODE_ENV: 'test' });
    expect(defaultProvider).toMatchObject({
      name: 'none-masked-call',
      selection: 'none',
      devMode: false,
      ready: false,
    });

    expect(resolveMaskedCallSessionTtlSec({})).toBe(900);
    expect(resolveMaskedCallSessionTtlSec({ DELIVERY_MASKED_CALL_SESSION_TTL_SEC: '10' })).toBe(60);
    expect(resolveMaskedCallSessionTtlSec({ DELIVERY_MASKED_CALL_SESSION_TTL_SEC: '99999' })).toBe(3600);
    expect(resolveMaskedCallSessionTtlSec({ DELIVERY_MASKED_CALL_SESSION_TTL_SEC: 'abc' })).toBe(900);
  });
});

describe('RiderCommunicationService masked chat (GET/POST /rider/jobs/:id/chat)', () => {
  it('returns an empty/sanitized thread only for the assigned rider and tenant', async () => {
    const h = makeHarness({
      job: baseJob({
        chatMessages: [
          {
            messageId: 'msg_prev',
            jobId: 'job_1',
            companyId: 'comp_a',
            senderRole: 'rider',
            senderId: 'rider_a',
            text: 'At the gate',
            createdAt: new Date('2026-12-20T09:59:00.000Z'),
          },
        ],
      }),
    });
    const thread = await h.service.getChatThread(RIDER_A, 'job_1');
    expect(thread).toEqual({
      messages: [
        {
          messageId: 'msg_prev',
          jobId: 'job_1',
          senderRole: 'rider',
          text: 'At the gate',
          createdAt: '2026-12-20T09:59:00.000Z',
        },
      ],
    });
    expect(JSON.stringify(thread)).not.toContain('senderId');

    await expect(h.service.getChatThread(RIDER_B, 'job_1')).rejects.toBeInstanceOf(NotFoundException);
    await expect(h.service.getChatThread(OTHER_TENANT, 'job_1')).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      h.service.getChatThread({ companyId: '', riderId: '' } as any, 'job_1'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(h.service.getChatThread(RIDER_A, 'job_missing')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('sends a trimmed message atomically, audits without content/phones and publishes chat:message', async () => {
    const h = makeHarness();
    const message = await h.service.sendChatMessage(
      RIDER_A,
      'job_1',
      { text: '  Please share the gate code  ', quickReply: ' At gate ' },
      { now: NOW },
    );
    expect(message).toMatchObject({
      jobId: 'job_1',
      senderRole: 'rider',
      text: 'Please share the gate code',
      quickReply: 'At gate',
      createdAt: NOW.toISOString(),
    });
    expect(message.messageId).toMatch(/^msg_/);
    expect(h.state.job.chatMessages).toHaveLength(1);
    expect(h.state.job.chatMessages[0]).toMatchObject({
      senderRole: 'rider',
      senderId: 'rider_a',
      text: 'Please share the gate code',
    });

    const thread = await h.service.getChatThread(RIDER_A, 'job_1');
    expect(thread.messages).toEqual([message]);
    expect(JSON.stringify(thread)).not.toContain('rider_a');

    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'comp_a',
        actorId: 'rider_a',
        action: 'delivery.rider.chat_message_sent',
        entity: 'delivery.job',
        entityId: 'job_1',
        after: expect.objectContaining({
          textLength: 26,
          quickReplyPresent: true,
          senderRole: 'rider',
        }),
      }),
    );
    const auditJson = JSON.stringify(h.audit.write.mock.calls);
    expect(auditJson).not.toContain(CUSTOMER_PHONE);
    expect(auditJson).not.toContain(RIDER_PHONE);
    expect(auditJson).not.toContain('Please share the gate code');

    expect(h.realtime.publishToJob).toHaveBeenCalledWith(
      'job_1',
      'chat:message',
      expect.objectContaining({
        messageId: message.messageId,
        senderRole: 'rider',
        text: 'Please share the gate code',
      }),
    );
    const realtimeJson = JSON.stringify(h.realtime.publishToJob.mock.calls);
    expect(realtimeJson).not.toContain(CUSTOMER_PHONE);
    expect(realtimeJson).not.toContain(RIDER_PHONE);
  });

  it('caps stored chat history at 100 messages using atomic $slice', async () => {
    const existing = Array.from({ length: RIDER_CHAT_MAX_MESSAGES }, (_, index) => ({
      messageId: `msg_${String(index).padStart(3, '0')}`,
      jobId: 'job_1',
      companyId: 'comp_a',
      senderRole: 'rider',
      senderId: 'rider_a',
      text: `old-${index}`,
      createdAt: new Date(NOW.getTime() - (RIDER_CHAT_MAX_MESSAGES - index) * 1000),
    }));
    const h = makeHarness({ job: baseJob({ chatMessages: existing }) });
    const sent = await h.service.sendChatMessage(RIDER_A, 'job_1', { text: 'newest' }, { now: NOW });
    expect(sent.text).toBe('newest');
    const call = h.jobs.findOneAndUpdate.mock.calls[0] as any[];
    expect(call[1]).toMatchObject({
      $push: { chatMessages: { $slice: -RIDER_CHAT_MAX_MESSAGES } },
    });
    expect(h.state.job.chatMessages).toHaveLength(RIDER_CHAT_MAX_MESSAGES);
    expect(h.state.job.chatMessages[0].messageId).toBe('msg_001');
    expect(h.state.job.chatMessages[h.state.job.chatMessages.length - 1].text).toBe('newest');
  });

  it('rejects invalid input, closed jobs and reassigned riders', async () => {
    const open = makeHarness();
    await expect(open.service.sendChatMessage(RIDER_A, 'job_1', { text: '   ' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(
      open.service.sendChatMessage(RIDER_A, 'job_1', { text: 'x'.repeat(1001) }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      open.service.sendChatMessage(RIDER_A, 'job_1', { text: 'ok', quickReply: 'q'.repeat(81) }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(open.jobs.findOneAndUpdate).not.toHaveBeenCalled();

    const delivered = makeHarness({ job: baseJob({ status: 'delivered' }) });
    await expect(
      delivered.service.sendChatMessage(RIDER_A, 'job_1', { text: 'Hello' }),
    ).rejects.toMatchObject({ status: 409, response: expect.objectContaining({ code: 'JOB_CHAT_CLOSED' }) });

    const reassigned = makeHarness({
      job: baseJob({ assignment: { riderId: 'rider_b' } }),
      assignment: { companyId: 'comp_a', jobId: 'job_1', riderId: 'rider_a', isActive: false },
    });
    await expect(
      reassigned.service.sendChatMessage(RIDER_A, 'job_1', { text: 'Hello' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(reassigned.jobs.findOneAndUpdate).not.toHaveBeenCalled();
  });
});

describe('RiderCommunicationService masked call session (POST /rider/jobs/:id/call-session)', () => {
  it('creates a stub masked call session without exposing raw customer/rider phones', async () => {
    const h = makeHarness();
    const result = await h.service.createCallSession(
      RIDER_A,
      'job_1',
      { purpose: 'pickup' },
      { now: NOW, env: { NODE_ENV: 'test', DELIVERY_MASKED_CALL_PROVIDER: 'stub' } },
    );
    expect(result).toMatchObject({
      maskedNumber: DEV_MASKED_CALL_NUMBER,
      expiresAt: new Date(NOW.getTime() + 900_000).toISOString(),
      purpose: 'pickup',
      provider: 'stub-masked-call',
      devMode: true,
    });
    expect(result.callSessionId).toMatch(/^call_/);
    expect(h.state.job.callSessions).toHaveLength(1);
    expect(h.state.job.callSessions[0]).toMatchObject({
      callSessionId: result.callSessionId,
      riderId: 'rider_a',
      maskedNumber: DEV_MASKED_CALL_NUMBER,
      provider: 'stub-masked-call',
      devMode: true,
    });
    const serialized = JSON.stringify({
      result,
      calls: h.state.job.callSessions,
      audit: h.audit.write.mock.calls,
      realtime: h.realtime.publishToJob.mock.calls,
    });
    expect(serialized).not.toContain(CUSTOMER_PHONE);
    expect(serialized).not.toContain(RIDER_PHONE);

    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'delivery.rider.call_session_created',
        entityId: 'job_1',
        after: expect.objectContaining({
          callSessionId: result.callSessionId,
          purpose: 'pickup',
          provider: 'stub-masked-call',
          devMode: true,
        }),
      }),
    );
    expect(h.realtime.publishToJob).toHaveBeenCalledWith(
      'job_1',
      'call:session_created',
      expect.objectContaining({
        callSessionId: result.callSessionId,
        maskedNumber: DEV_MASKED_CALL_NUMBER,
        purpose: 'pickup',
        provider: 'stub-masked-call',
        devMode: true,
      }),
    );
  });

  it('applies TTL bounds and fails closed in production for unset, stub, carrier and relay-only config', async () => {
    const h = makeHarness();
    const configured = await h.service.createCallSession(
      RIDER_A,
      'job_1',
      { purpose: 'support' },
      {
        now: NOW,
        env: {
          NODE_ENV: 'test',
          DELIVERY_MASKED_CALL_PROVIDER: 'stub',
          DELIVERY_MASKED_CALL_SESSION_TTL_SEC: '120',
        },
      },
    );
    expect(configured.provider).toBe('stub-masked-call');
    expect(configured.devMode).toBe(true);
    expect(configured.maskedNumber).toBe(DEV_MASKED_CALL_NUMBER);
    expect(configured.expiresAt).toBe(new Date(NOW.getTime() + 120_000).toISOString());

    const prodEnvs: Array<Record<string, string>> = [
      { NODE_ENV: 'production' },
      { NODE_ENV: 'production', DELIVERY_MASKED_CALL_PROVIDER: 'stub' },
      { NODE_ENV: 'production', DELIVERY_MASKED_CALL_PROVIDER: 'carrier' },
      {
        NODE_ENV: 'production',
        DELIVERY_MASKED_CALL_RELAY_NUMBERS: '+918040001111,+918040002222',
      },
    ];
    for (const env of prodEnvs) {
      const missing = makeHarness();
      await expect(
        missing.service.createCallSession(
          RIDER_A,
          'job_1',
          { purpose: 'drop' },
          { now: NOW, env },
        ),
      ).rejects.toMatchObject({
        status: 503,
        response: expect.objectContaining({ code: 'MASKED_CALL_PROVIDER_NOT_CONFIGURED' }),
      });
      expect(missing.state.job.callSessions).toHaveLength(0);
      expect(missing.audit.write).not.toHaveBeenCalled();
      expect(missing.realtime.publishToJob).not.toHaveBeenCalled();
    }

    const devDefault = makeHarness();
    await expect(
      devDefault.service.createCallSession(
        RIDER_A,
        'job_1',
        {},
        { now: NOW, env: { NODE_ENV: 'test' } },
      ),
    ).rejects.toMatchObject({ status: 503 });
    expect(devDefault.state.job.callSessions).toHaveLength(0);
  });

  it('passes only internal identifiers to the provider port and rejects invalid provider responses', async () => {
    const h = makeHarness();
    const createSession = jest.fn(async () => ({
      maskedNumber: '+918040001111',
      provider: 'fake-carrier',
      devMode: false,
    }));
    const port = {
      name: 'fake-carrier',
      selection: 'carrier',
      mode: 'live',
      live: true,
      devMode: false,
      ready: true,
      missingEnv: [],
      createSession,
    };
    const result = await h.service.createCallSession(
      RIDER_A,
      'job_1',
      { purpose: 'drop' },
      { now: NOW, env: { NODE_ENV: 'test' }, maskedCallProvider: port as any },
    );
    expect(result).toMatchObject({
      maskedNumber: '+918040001111',
      provider: 'fake-carrier',
      devMode: false,
      purpose: 'drop',
      expiresAt: new Date(NOW.getTime() + 900_000).toISOString(),
    });
    expect(createSession).toHaveBeenCalledTimes(1);
    const providerInput = (createSession.mock.calls[0] as any[])[0];
    expect(providerInput).toMatchObject({
      companyId: 'comp_a',
      jobId: 'job_1',
      riderId: 'rider_a',
      purpose: 'drop',
      ttlSec: 900,
      callSessionId: result.callSessionId,
    });
    expect(Object.keys(providerInput).sort()).toEqual([
      'callSessionId',
      'companyId',
      'jobId',
      'now',
      'purpose',
      'riderId',
      'ttlSec',
    ]);
    const providerInputJson = JSON.stringify(providerInput);
    expect(providerInputJson).not.toContain(CUSTOMER_PHONE);
    expect(providerInputJson).not.toContain(RIDER_PHONE);

    const invalid = makeHarness();
    const badPort = {
      ...port,
      createSession: jest.fn(async () => ({ maskedNumber: '', provider: '', devMode: false })),
    };
    await expect(
      invalid.service.createCallSession(
        RIDER_A,
        'job_1',
        { purpose: 'pickup' },
        { now: NOW, env: { NODE_ENV: 'test' }, maskedCallProvider: badPort as any },
      ),
    ).rejects.toMatchObject({
      status: 503,
      response: expect.objectContaining({
        code: 'MASKED_CALL_PROVIDER_NOT_CONFIGURED',
        reason: 'INVALID_PROVIDER_RESPONSE',
      }),
    });
    expect(invalid.state.job.callSessions).toHaveLength(0);
    expect(invalid.audit.write).not.toHaveBeenCalled();
  });

  it('caps call sessions, validates purpose and rejects closed jobs/reassigned riders', async () => {
    const existing = Array.from({ length: 20 }, (_, index) => ({
      callSessionId: `call_old_${index}`,
      jobId: 'job_1',
      createdAt: new Date(NOW.getTime() - 1000 * index),
      expiresAt: new Date(NOW.getTime() - 1000 * index + 900_000),
    }));
    const h = makeHarness({ job: baseJob({ callSessions: existing }) });
    await h.service.createCallSession(
      RIDER_A,
      'job_1',
      { purpose: 'drop' },
      { now: NOW, env: { NODE_ENV: 'test', DELIVERY_MASKED_CALL_PROVIDER: 'stub' } },
    );
    const call = h.jobs.findOneAndUpdate.mock.calls[0] as any[];
    expect(call[1]).toMatchObject({ $push: { callSessions: { $slice: -20 } } });
    expect(h.state.job.callSessions).toHaveLength(20);

    const fresh = makeHarness();
    await expect(
      fresh.service.createCallSession(RIDER_A, 'job_1', { purpose: 'bogus' } as any, {
        env: { NODE_ENV: 'test' },
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    const delivered = makeHarness({ job: baseJob({ status: 'delivered' }) });
    await expect(
      delivered.service.createCallSession(RIDER_A, 'job_1', { purpose: 'pickup' }, {
        env: { NODE_ENV: 'test' },
      }),
    ).rejects.toMatchObject({ status: 409, response: expect.objectContaining({ code: 'JOB_CALL_CLOSED' }) });

    const wrongRider = makeHarness();
    await expect(
      wrongRider.service.createCallSession(RIDER_B, 'job_1', {}, { env: { NODE_ENV: 'test' } }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(wrongRider.jobs.findOneAndUpdate).not.toHaveBeenCalled();
  });
});

describe('masked chat/call controller + schema wiring', () => {
  it('exposes GET/POST chat and POST call-session with rider guard, contract headers and idempotency', () => {
    const proto = RiderJobFlowController.prototype as any;
    expect(Reflect.getMetadata(GUARDS_METADATA, RiderJobFlowController) ?? []).toContain(RiderBearerGuard);
    expect(Reflect.getMetadata(INTERCEPTORS_METADATA, RiderJobFlowController) ?? []).toContain(
      DeliveryContractHeadersInterceptor,
    );
    expect(Reflect.getMetadata(PATH_METADATA, proto.getJobChat)).toBe('jobs/:id/chat');
    expect(Reflect.getMetadata(METHOD_METADATA, proto.getJobChat)).toBe(RequestMethod.GET);
    expect(Reflect.getMetadata(PATH_METADATA, proto.sendJobChatMessage)).toBe('jobs/:id/chat');
    expect(Reflect.getMetadata(METHOD_METADATA, proto.sendJobChatMessage)).toBe(RequestMethod.POST);
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, proto.sendJobChatMessage)).toBe(201);
    expect(Reflect.getMetadata(INTERCEPTORS_METADATA, proto.sendJobChatMessage) ?? []).toContain(
      DeliveryIdempotencyInterceptor,
    );
    expect(Reflect.getMetadata(PATH_METADATA, proto.createJobCallSession)).toBe('jobs/:id/call-session');
    expect(Reflect.getMetadata(METHOD_METADATA, proto.createJobCallSession)).toBe(RequestMethod.POST);
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, proto.createJobCallSession)).toBe(201);
    expect(Reflect.getMetadata(INTERCEPTORS_METADATA, proto.createJobCallSession) ?? []).toContain(
      DeliveryIdempotencyInterceptor,
    );
    const ops = DELIVERY_ROUTES.map((route) => route.operationId);
    expect(ops).toEqual(expect.arrayContaining(['riderJobChatGet', 'riderJobChatSend', 'riderJobCallSession']));
    expect(DeliveryJobSchema.path('chatMessages')).toBeTruthy();
    expect(DeliveryJobSchema.path('callSessions')).toBeTruthy();
  });
});
