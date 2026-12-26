import 'reflect-metadata';
import {
  BadRequestException,
  ConflictException,
  UnauthorizedException,
} from '@nestjs/common';
import {
  HTTP_CODE_METADATA,
  INTERCEPTORS_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { IS_PUBLIC_KEY } from '../../common/decorators/auth.decorators';
import { DeliveryContractHeadersInterceptor } from '../admin/delivery-contract-headers.interceptor';
import { DeliveryIdempotencyInterceptor } from '../idempotency/delivery-idempotency.interceptor';
import { DeliveryPublicActionsController } from './delivery-public-actions.controller';
import { DeliveryPublicActionsService } from './delivery-public-actions.service';

const NOW = new Date('2026-12-20T10:00:00.000Z');
const ENV = {
  DELIVERY_TRACKING_BASE_URL: 'https://track.example.test/',
} as NodeJS.ProcessEnv;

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

function baseJob(overrides: Record<string, any> = {}) {
  return {
    jobId: 'job_1',
    jobNumber: 'DEL-20261220-ABC123',
    companyId: 'comp_a',
    customerId: 'cust_1',
    status: 'searching_rider',
    createdAt: new Date('2026-12-20T09:00:00.000Z'),
    quoteId: 'quote_1',
    assignment: {},
    payment: {
      intentId: 'pi_1',
      provider: 'razorpay',
      providerOrderId: 'order_1',
      amount: 100,
      amountPaise: 10000,
      currency: 'INR',
      mode: 'prepaid',
      status: 'paid',
      devMode: false,
      live: true,
      disclosure: 'Live payment gateway order created; capture confirmed by webhook.',
    },
    pricingSnapshot: {
      total: 100,
      lineItems: [{ code: 'base_fare', amount: 50 }],
      cancellationSchedule: [
        { stage: 'before_assign', feeType: 'none' },
        { stage: 'after_assign_before_pickup', feeType: 'percent_base', feeValue: 20 },
        { stage: 'after_pickup', feeType: 'not_allowed' },
      ],
    },
    ...overrides,
  };
}

function queryResult(value: any) {
  return { lean: async () => clone(value) };
}

function makeHarness(jobOverrides: Record<string, any> = {}, options: {
  rider?: any;
  availability?: any;
  otp?: any;
  authorize?: any;
} = {}) {
  const jobs: any[] = [baseJob(jobOverrides)];
  const riders: any[] = options.rider ? [clone(options.rider)] : [
    { companyId: 'comp_a', riderId: 'rider_1', rating: 4.5, ratingCount: 2 },
  ];
  const availabilities: any[] = options.availability
    ? [clone(options.availability)]
    : [{ companyId: 'comp_a', riderId: 'rider_1', status: 'BUSY', acceptingJobs: true, activeJobId: 'job_1', activeAssignmentId: 'asgn_1' }];
  const jobsModel = {
    findOne: jest.fn((filter: Record<string, any>) => {
      const row = jobs.find((entry) =>
        Object.entries(filter).every(([key, value]) => {
          if (value && typeof value === 'object' && '$in' in value) return value.$in.includes(entry[key]);
          if (value && typeof value === 'object' && '$exists' in value) {
            return value.$exists === (entry[key] !== undefined);
          }
          return entry[key] === value;
        }),
      );
      return queryResult(row ?? null);
    }),
    findOneAndUpdate: jest.fn(async (filter: Record<string, any>, update: any, opts?: any) => {
      const row = jobs.find((entry) =>
        Object.entries(filter).every(([key, value]) => {
          if (value && typeof value === 'object' && '$in' in value) return value.$in.includes(entry[key]);
          if (value && typeof value === 'object' && '$exists' in value) {
            return value.$exists === (entry[key] !== undefined);
          }
          return entry[key] === value;
        }),
      );
      if (!row) return null;
      Object.assign(row, clone(update.$set ?? {}));
      return opts?.new ? clone(row) : row;
    }),
  };
  const ridersModel = {
    findOne: jest.fn(() => queryResult(riders[0] ?? null)),
    updateOne: jest.fn(async () => ({ modifiedCount: 1 })),
  };
  const assignmentsModel = { updateMany: jest.fn(async () => ({ modifiedCount: 1 })) };
  const availabilitiesModel = {
    findOne: jest.fn(() => queryResult(availabilities[0] ?? null)),
    updateOne: jest.fn(async () => ({ modifiedCount: 1 })),
  };
  const tracking = {
    authorize: jest.fn(async (token: string) => {
      if (options.authorize) return options.authorize(token, jobs[0]);
      if (token !== 'valid-token') throw new BadRequestException('Invalid tracking token');
      return {
        payload: { jobId: jobs[0].jobId, companyId: jobs[0].companyId },
        job: clone(jobs[0]),
      };
    }),
  };
  const jobsState = {
    transitionJob: jest.fn(async (input: any) => {
      const row = jobs[0];
      Object.assign(row, clone(input.patch ?? {}));
      row.status = input.to;
      row.version = Number(row.version ?? 0) + 1;
      row.eventSequence = Number(row.eventSequence ?? 0) + 1;
      if (input.note) row.timeline = [...(row.timeline ?? []), { status: input.to, note: input.note, at: input.now }];
      return clone(row);
    }),
  };
  const otp = {
    verifyWithoutConsume: jest.fn(async () => ({
      verified: true,
      consumed: false,
      verifiedAt: NOW,
    })),
    ...(options.otp ?? {}),
  };
  const wave = { cancelOpenOffersForJob: jest.fn(async () => ({ cancelled: [], expired: [] })) };
  const realtime = { publishToJob: jest.fn(async () => ({ seq: 1 })) };
  const audit = { write: jest.fn(async () => undefined) };
  const service = new DeliveryPublicActionsService(
    jobsModel as any,
    ridersModel as any,
    assignmentsModel as any,
    availabilitiesModel as any,
    jobsState as any,
    tracking as any,
    otp as any,
    wave as any,
    realtime as any,
    audit as any,
  );
  return {
    service,
    jobs,
    riders,
    availabilities,
    jobsModel,
    ridersModel,
    assignmentsModel,
    availabilitiesModel,
    tracking,
    jobsState,
    otp,
    wave,
    realtime,
    audit,
  };
}

describe('public customer booking actions: cancel + proof verify + rate (Chunk 6.8)', () => {
  it('cancels before assignment with fee/refund snapshot, offer cleanup, realtime event and audit', async () => {
    const h = makeHarness();
    const res: any = await h.service.cancelBooking(
      'job_1',
      'valid-token',
      { reason: 'changed_plan', note: 'Plan changed' },
      { now: NOW, env: ENV },
    );
    expect(h.tracking.authorize).toHaveBeenCalledWith('valid-token', expect.objectContaining({ now: NOW, env: ENV }));
    expect(h.jobsState.transitionJob).toHaveBeenCalledWith(
      expect.objectContaining({
        jobId: 'job_1',
        companyId: 'comp_a',
        from: 'searching_rider',
        to: 'cancelled_by_customer',
        reason: 'customer_cancelled:changed_plan',
        note: 'Plan changed',
        actor: { type: 'customer', id: 'cust_1' },
        patch: expect.objectContaining({
          cancellation: expect.objectContaining({
            cancelledBy: 'customer',
            reason: 'changed_plan',
            note: 'Plan changed',
            stage: 'before_assign',
            totalAmount: 100,
            cancellationFee: 0,
            refundableAmount: 100,
            refundExecution: 'not_executed',
          }),
        }),
      }),
    );
    expect(h.wave.cancelOpenOffersForJob).toHaveBeenCalledWith(
      expect.objectContaining({ companyId: 'comp_a', jobId: 'job_1', reason: 'cancelled_by_customer' }),
    );
    expect(h.assignmentsModel.updateMany).not.toHaveBeenCalled();
    expect(h.realtime.publishToJob).toHaveBeenCalledWith(
      'job_1',
      'job:state_changed',
      expect.objectContaining({
        jobId: 'job_1',
        prevState: 'searching_rider',
        nextState: 'cancelled_by_customer',
        status: 'cancelled_by_customer',
        reason: 'changed_plan',
        seq: 1,
      }),
    );
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'delivery.job.cancelled_by_customer',
        after: expect.objectContaining({
          status: 'cancelled_by_customer',
          stage: 'before_assign',
          reason: 'changed_plan',
          cancellationFee: 0,
          refundableAmount: 100,
          refundExecution: 'not_executed',
        }),
      }),
    );
    expect(res).toMatchObject({
      jobId: 'job_1',
      status: 'cancelled_by_customer',
      trackingToken: 'valid-token',
      trackingUrl: 'https://track.example.test/delivery/track/valid-token',
      cancellation: expect.objectContaining({
        cancellationFee: 0,
        refundableAmount: 100,
        refundExecution: 'not_executed',
      }),
    });
    expect(h.jobs[0].status).toBe('cancelled_by_customer');
  });

  it('cancels after assignment before pickup: policy fee snapshot, assignment/availability release, no raw token stored', async () => {
    const h = makeHarness({
      status: 'en_route_pickup',
      assignment: {
        assignmentId: 'asgn_1',
        riderId: 'rider_1',
        status: 'en_route_pickup',
        isActive: true,
        leaseToken: 'lease-secret',
        leaseExpiresAt: new Date(NOW.getTime() + 60_000),
      },
    });
    const res: any = await h.service.cancelBooking(
      'job_1',
      'valid-token',
      { reason: 'found_other' },
      { now: NOW, env: ENV },
    );
    expect(h.jobsState.transitionJob).toHaveBeenCalledWith(
      expect.objectContaining({
        from: 'en_route_pickup',
        patch: expect.objectContaining({
          cancellation: expect.objectContaining({
            stage: 'after_assign_before_pickup',
            cancellationFee: 10,
            refundableAmount: 90,
            feeBreakdown: expect.objectContaining({ feeType: 'percent_base', feeValue: 20, baseFare: 50 }),
          }),
          assignment: expect.objectContaining({
            assignmentId: 'asgn_1',
            riderId: 'rider_1',
            status: 'cancelled',
            isActive: false,
          }),
        }),
      }),
    );
    const patch = h.jobsState.transitionJob.mock.calls[0][0].patch;
    expect(patch.assignment.leaseToken).toBeUndefined();
    expect(h.assignmentsModel.updateMany).toHaveBeenCalledWith(
      { companyId: 'comp_a', jobId: 'job_1', isActive: true },
      expect.objectContaining({ $set: expect.objectContaining({ status: 'cancelled', isActive: false }) }),
    );
    expect(h.availabilitiesModel.updateOne).toHaveBeenCalledWith(
      { companyId: 'comp_a', riderId: 'rider_1' },
      expect.objectContaining({
        $set: { status: 'IDLE' },
        $unset: { activeJobId: 1, activeAssignmentId: 1 },
      }),
    );
    expect(res.cancellation).toMatchObject({ cancellationFee: 10, refundableAmount: 90 });
    const storedJob = JSON.stringify(h.jobs[0]);
    expect(storedJob).not.toContain('lease-secret');
    expect(storedJob).not.toContain('valid-token');
  });

  it('rejects cancellation for policy-disallowed/terminal statuses without mutation', async () => {
    const h = makeHarness({ status: 'arrived_drop' });
    await expect(
      h.service.cancelBooking('job_1', 'valid-token', { reason: 'changed_plan' }, { now: NOW, env: ENV }),
    ).rejects.toMatchObject({ response: { code: 'CANCELLATION_NOT_ALLOWED', stage: 'after_pickup' } });
    expect(h.jobsState.transitionJob).not.toHaveBeenCalled();

    const already = makeHarness({ status: 'cancelled_by_customer' });
    await expect(
      already.service.cancelBooking('job_1', 'valid-token', { reason: 'changed_plan' }, { now: NOW, env: ENV }),
    ).rejects.toMatchObject({ response: { code: 'JOB_ALREADY_CANCELLED' } });

    const delivered = makeHarness({ status: 'delivered' });
    await expect(
      delivered.service.cancelBooking('job_1', 'valid-token', { reason: 'changed_plan' }, { now: NOW, env: ENV }),
    ).rejects.toMatchObject({ response: { code: 'JOB_NOT_CANCELLABLE' } });
    expect(delivered.wave.cancelOpenOffersForJob).not.toHaveBeenCalled();
    expect(delivered.audit.write).not.toHaveBeenCalled();
  });

  it('validates token, booking match and cancel payload before any mutation', async () => {
    const h = makeHarness();
    await expect(
      h.service.cancelBooking('job_1', undefined, { reason: 'changed_plan' }, { now: NOW, env: ENV }),
    ).rejects.toMatchObject({ response: { code: 'TRACKING_TOKEN_REQUIRED' } });
    await expect(
      h.service.cancelBooking('job_1', 'bad-token', { reason: 'changed_plan' }, { now: NOW, env: ENV }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      h.service.cancelBooking('job_other', 'valid-token', { reason: 'changed_plan' }, { now: NOW, env: ENV }),
    ).rejects.toMatchObject({ response: { code: 'TRACKING_TOKEN_INVALID' } });
    await expect(
      h.service.cancelBooking('job_1', 'valid-token', { reason: 'bogus' }, { now: NOW, env: ENV }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      h.service.cancelBooking(
        'job_1',
        'valid-token',
        { reason: 'changed_plan', note: 'x'.repeat(501) },
        { now: NOW, env: ENV },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(h.jobsState.transitionJob).not.toHaveBeenCalled();
    expect(h.jobs[0].status).toBe('searching_rider');
  });

  it('verifies handover OTP without consuming it and audits customer proof context', async () => {
    const h = makeHarness({ status: 'arrived_pickup' });
    const res: any = await h.service.verifyProof(
      'job_1',
      'valid-token',
      {
        stage: 'pickup',
        otp: '4821',
        photoIds: ['pm_1', 'pm_2'],
        signatureId: 'pm_sig',
        geo: { lat: 12.9716, lng: 77.5946 },
      },
      { now: NOW, env: ENV },
    );
    expect(h.otp.verifyWithoutConsume).toHaveBeenCalledWith({
      companyId: 'comp_a',
      jobId: 'job_1',
      stage: 'pickup',
      otp: '4821',
      now: NOW,
      env: ENV,
    });
    expect(res).toEqual({
      verified: true,
      stage: 'pickup',
      jobStatus: 'arrived_pickup',
      message: 'Handover OTP verified (customer proof check; handover status unchanged)',
    });
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'delivery.proof.customer_otp_verified',
        after: expect.objectContaining({
          stage: 'pickup',
          consumed: false,
          photoCount: 2,
          hasSignature: true,
          hasGeo: true,
        }),
      }),
    );
    expect(h.jobs[0].pickupOtpConsumedAt).toBeUndefined();
    expect(h.jobs[0].status).toBe('arrived_pickup');
  });

  it('rejects proof verify on wrong status, already-used OTP and invalid payload; OTP errors propagate', async () => {
    const wrongStatus = makeHarness({ status: 'rider_assigned' });
    await expect(
      wrongStatus.service.verifyProof('job_1', 'valid-token', { stage: 'pickup', otp: '4821' }, { now: NOW, env: ENV }),
    ).rejects.toMatchObject({ response: { code: 'INVALID_JOB_STATUS', expectedStatus: 'arrived_pickup' } });

    const consumed = makeHarness({
      status: 'arrived_drop',
      dropOtpConsumedAt: new Date('2026-12-20T09:50:00.000Z'),
    });
    await expect(
      consumed.service.verifyProof('job_1', 'valid-token', { stage: 'drop', otp: '1234' }, { now: NOW, env: ENV }),
    ).rejects.toMatchObject({ response: { code: 'DROP_OTP_ALREADY_USED' } });

    const bad = makeHarness({ status: 'arrived_pickup' });
    await expect(
      bad.service.verifyProof('job_1', 'valid-token', { stage: 'pickup', otp: '12' }, { now: NOW, env: ENV }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      bad.service.verifyProof(
        'job_1',
        'valid-token',
        { stage: 'pickup', otp: '4821', photoIds: new Array(9).fill('p') },
        { now: NOW, env: ENV },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      bad.service.verifyProof(
        'job_1',
        'valid-token',
        { stage: 'pickup', otp: '4821', geo: { lat: 999, lng: 77 } },
        { now: NOW, env: ENV },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    const otpError = new UnauthorizedException({ code: 'PICKUP_OTP_INVALID', remainingAttempts: 2 });
    const failed = makeHarness(
      { status: 'arrived_pickup' },
      { otp: { verifyWithoutConsume: jest.fn(async () => { throw otpError; }) } },
    );
    await expect(
      failed.service.verifyProof('job_1', 'valid-token', { stage: 'pickup', otp: '000000' }, { now: NOW, env: ENV }),
    ).rejects.toBe(otpError);
    expect(failed.audit.write).not.toHaveBeenCalled();
  });

  it('rates a completed delivery once and updates rider aggregate without storing raw comment twice', async () => {
    const h = makeHarness({
      status: 'delivered',
      assignment: { riderId: 'rider_1', assignmentId: 'asgn_1', status: 'delivered', isActive: false },
    });
    const res = await h.service.rateBooking(
      'job_1',
      'valid-token',
      { rating: 5, comment: '  Great rider  ', tags: ['careful', 'careful', 'on_time'] },
      { now: NOW, env: ENV },
    );
    expect(h.jobsModel.findOneAndUpdate).toHaveBeenCalledWith(
      {
        companyId: 'comp_a',
        jobId: 'job_1',
        status: { $in: ['delivered', 'closed'] },
        rating: { $exists: false },
      },
      {
        $set: {
          rating: 5,
          ratedAt: NOW,
          updatedAt: NOW,
          ratingComment: 'Great rider',
          ratingTags: ['careful', 'on_time'],
        },
      },
      { new: true },
    );
    expect(h.ridersModel.updateOne).toHaveBeenCalledWith(
      { companyId: 'comp_a', riderId: 'rider_1' },
      { $set: { rating: 4.67, ratingCount: 3 } },
    );
    expect(res).toEqual({ ok: true, id: 'job_1', status: 'delivered', message: 'Rating submitted' });
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'delivery.job.rated',
        after: expect.objectContaining({ rating: 5, hasComment: true, tagCount: 2 }),
      }),
    );
    const auditJson = JSON.stringify(h.audit.write.mock.calls);
    expect(auditJson).not.toContain('Great rider');
  });

  it('rejects rating for non-delivered/already-rated bookings and invalid rating payloads', async () => {
    const notDelivered = makeHarness({ status: 'in_transit' });
    await expect(
      notDelivered.service.rateBooking('job_1', 'valid-token', { rating: 5 }, { now: NOW, env: ENV }),
    ).rejects.toMatchObject({ response: { code: 'JOB_NOT_RATEABLE' } });

    const already = makeHarness({ status: 'delivered', rating: 4 });
    await expect(
      already.service.rateBooking('job_1', 'valid-token', { rating: 5 }, { now: NOW, env: ENV }),
    ).rejects.toMatchObject({ response: { code: 'JOB_ALREADY_RATED' } });
    expect(already.jobsModel.findOneAndUpdate).not.toHaveBeenCalled();

    const invalid = makeHarness({ status: 'delivered' });
    for (const dto of [
      { rating: 0 },
      { rating: 6 },
      { rating: 4.5 },
      { rating: 4, comment: 'x'.repeat(1001) },
      { rating: 4, tags: new Array(11).fill('tag') },
      { rating: 4, tags: [''] },
    ]) {
      await expect(
        invalid.service.rateBooking('job_1', 'valid-token', dto, { now: NOW, env: ENV }),
      ).rejects.toBeInstanceOf(BadRequestException);
    }
    expect(invalid.jobsModel.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('controller registers public contract + idempotency metadata for the three routes', () => {
    const cancelFn = DeliveryPublicActionsController.prototype.cancel as any;
    const verifyFn = DeliveryPublicActionsController.prototype.verifyProof as any;
    const rateFn = DeliveryPublicActionsController.prototype.rate as any;
    expect(Reflect.getMetadata(PATH_METADATA, cancelFn)).toBe('bookings/:id/cancel');
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, cancelFn)).toBe(200);
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, cancelFn)).toBe(true);
    expect(Reflect.getMetadata(INTERCEPTORS_METADATA, cancelFn)).toEqual([
      DeliveryContractHeadersInterceptor,
      DeliveryIdempotencyInterceptor,
    ]);
    expect(Reflect.getMetadata(PATH_METADATA, verifyFn)).toBe('bookings/:id/proof/verify');
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, verifyFn)).toBe(200);
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, verifyFn)).toBe(true);
    expect(Reflect.getMetadata(INTERCEPTORS_METADATA, verifyFn)).toEqual([
      DeliveryContractHeadersInterceptor,
      DeliveryIdempotencyInterceptor,
    ]);
    expect(Reflect.getMetadata(PATH_METADATA, rateFn)).toBe('bookings/:id/rate');
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, rateFn)).toBe(201);
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, rateFn)).toBe(true);
    expect(Reflect.getMetadata(INTERCEPTORS_METADATA, rateFn)).toEqual([
      DeliveryContractHeadersInterceptor,
      DeliveryIdempotencyInterceptor,
    ]);
    expect(Reflect.getMetadata(METHOD_METADATA, rateFn)).toBe(1); // POST
  });
});
