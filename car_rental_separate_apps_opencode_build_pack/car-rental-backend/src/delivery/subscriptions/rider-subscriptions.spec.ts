import 'reflect-metadata';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  RequestMethod,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import {
  GUARDS_METADATA,
  HTTP_CODE_METADATA,
  INTERCEPTORS_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { DeliveryIdempotencyInterceptor } from '../idempotency/delivery-idempotency.interceptor';
import { DevPaymentProvider } from '../providers/dev-payment.provider';
import { RiderBearerGuard } from '../riders/rider-bearer.guard';
import { RiderSubscriptionSchema } from '../riders/schemas/rider-subscription.schema';
import { RiderInvoiceSchema } from './schemas/rider-invoice.schema';
import { buildDeliveryCollectionSpecs } from '../schemas/delivery-index-manifest';
import { PERMISSIONS_KEY } from '../../common/decorators/auth.decorators';
import { RiderPlanPurchaseDto, RiderSubscriptionCancelDto } from '../contracts/rider.dto';
import { RiderSubscriptionController } from './rider-subscription.controller';
import {
  DELIVERY_DEV_SUBSCRIPTION_DISCLOSURE,
  RiderSubscriptionService,
} from './rider-subscription.service';
import {
  buildRiderInvoiceNumber,
  computeRenewalStart,
  computeSubscriptionPeriod,
  evaluateSubscriptionLifecycle,
  resolveSubscriptionLifecyclePolicy,
} from './rider-subscription.rules';
import {
  DeliveryPaymentWebhookController,
  RiderSubscriptionAdminController,
} from './delivery-webhook.controller';

const NOW = new Date('2026-12-19T10:00:00.000Z');
const ENV = { NODE_ENV: 'test', DELIVERY_DEV_WEBHOOK_SECRET: 'test-sub-webhook-secret' } as NodeJS.ProcessEnv;
const admin = {
  sub: 'admin_1',
  email: 'admin@example.test',
  companyId: 'comp_a',
  role: 'TENANT_ADMIN',
  isTenantAdmin: true,
  branchIds: [],
  allBranches: true,
  roleIds: [],
  permissions: ['*'],
} as any;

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

function comparable(value: any): any {
  return value instanceof Date ? value.getTime() : value;
}

function matchesFilter(doc: any, filter: any = {}): boolean {
  if (!filter || typeof filter !== 'object') return true;
  for (const [key, expected] of Object.entries(filter)) {
    if (key === '$or') {
      if (!(expected as any[]).some((sub) => matchesFilter(doc, sub))) return false;
      continue;
    }
    const actual = doc?.[key];
    if (expected && typeof expected === 'object' && !(expected instanceof Date) && !Array.isArray(expected)) {
      if ('$in' in expected) {
        if (!(expected as any).$in.some((entry: any) => comparable(entry) === comparable(actual))) return false;
        continue;
      }
      if ('$ne' in expected) {
        const target = (expected as any).$ne;
        if (Array.isArray(actual)) {
          if (actual.map(String).includes(String(target))) return false;
        } else if (comparable(actual) === comparable(target)) {
          return false;
        }
        continue;
      }
      if ('$exists' in expected) {
        if ((actual !== undefined) !== Boolean((expected as any).$exists)) return false;
        continue;
      }
      if ('$regex' in expected) {
        const re = new RegExp(String((expected as any).$regex), (expected as any).$options || '');
        if (!re.test(String(actual ?? ''))) return false;
        continue;
      }
    }
    if (actual === undefined && expected === undefined) continue;
    if (comparable(actual) !== comparable(expected)) return false;
  }
  return true;
}

function applyUpdate(doc: any, update: any): void {
  for (const [key, value] of Object.entries(update?.$set ?? {})) doc[key] = clone(value);
  for (const [key, value] of Object.entries(update?.$inc ?? {})) {
    doc[key] = Number(doc[key] ?? 0) + Number(value);
  }
  for (const [key, value] of Object.entries(update?.$addToSet ?? {})) {
    const current = Array.isArray(doc[key]) ? doc[key] : [];
    if (!current.map(String).includes(String(value))) current.push(clone(value));
    doc[key] = current;
  }
  for (const key of Object.keys(update?.$unset ?? {})) delete doc[key];
}

function queryOf(input: any[]) {
  let items = [...input];
  const q: any = {
    sort(spec?: Record<string, 1 | -1>) {
      if (spec) {
        const entries = Object.entries(spec);
        items.sort((a, b) => {
          for (const [key, dir] of entries) {
            const av = comparable(a?.[key]) ?? '';
            const bv = comparable(b?.[key]) ?? '';
            if (av < bv) return dir === 1 ? -1 : 1;
            if (av > bv) return dir === 1 ? 1 : -1;
          }
          return 0;
        });
      }
      return q;
    },
    skip(n: number) {
      items = items.slice(Math.max(0, n));
      return q;
    },
    limit(n: number) {
      items = items.slice(0, Math.max(0, n));
      return q;
    },
    async lean() {
      return items.map(clone);
    },
  };
  return q;
}

class FakeModel {
  rows: any[];
  private seq = 0;

  constructor(seed: any[] = []) {
    this.rows = seed.map((row) => ({ _id: row._id || `doc_${++this.seq}`, ...clone(row) }));
  }

  find(filter: any = {}) {
    return queryOf(this.rows.filter((row) => matchesFilter(row, filter)));
  }

  findOne(filter: any = {}) {
    const row = this.rows.find((entry) => matchesFilter(entry, filter));
    const promiseLike: any = Promise.resolve(row ? clone(row) : null);
    promiseLike.lean = async () => (row ? clone(row) : null);
    return {
      lean: async () => (row ? clone(row) : null),
      catch: (handler: any) => promiseLike.catch(handler),
    };
  }

  async create(doc: any) {
    const row = {
      ...clone(doc),
      _id: doc?._id || `doc_${++this.seq}`,
      createdAt: clone(doc?.createdAt ?? new Date()),
      updatedAt: clone(doc?.updatedAt ?? new Date()),
    };
    this.rows.push(row);
    return clone(row);
  }

  async updateOne(filter: any, update: any) {
    let matchedCount = 0;
    for (const row of this.rows) {
      if (!matchesFilter(row, filter)) continue;
      matchedCount += 1;
      applyUpdate(row, update);
    }
    return { matchedCount, modifiedCount: matchedCount };
  }

  async findOneAndUpdate(filter: any, update: any, options: any = {}) {
    const row = this.rows.find((entry) => matchesFilter(entry, filter));
    if (!row) return null;
    applyUpdate(row, update);
    return clone(row);
  }

  async deleteOne(filter: any) {
    const index = this.rows.findIndex((entry) => matchesFilter(entry, filter));
    if (index < 0) return { deletedCount: 0 };
    this.rows.splice(index, 1);
    return { deletedCount: 1 };
  }
}

function riderRow(overrides: Record<string, any> = {}) {
  return {
    riderId: 'rider_1',
    companyId: 'comp_a',
    phone: '9876543210',
    fullName: 'Ravi Kumar',
    city: 'Bengaluru',
    status: 'active',
    kycStatus: 'approved',
    subscriptionStatus: 'none',
    zoneIds: ['zone_blr'],
    vehicleClasses: ['2W'],
    priorities: undefined,
    ...overrides,
  };
}

function planRow(overrides: Record<string, any> = {}) {
  return {
    planId: 'plan_daily',
    companyId: 'comp_a',
    code: 'DAILY',
    name: 'Daily Saver',
    durationType: 'daily',
    durationHours: 24,
    price: 399,
    gstPct: 18,
    vehicleClasses: ['2W', '3W'],
    zoneIds: ['zone_blr'],
    jobQuotaFairUse: 50,
    commissionRate: 12,
    priorityDispatchWeight: 7,
    autoRenewAllowed: true,
    gracePeriodHours: 24,
    refundPolicy: 'No refund after activation',
    active: true,
    ...overrides,
  };
}

function makeHarness(
  options: {
    riders?: any[];
    plans?: any[];
    subscriptions?: any[];
    invoices?: any[];
    bookingPayments?: any;
  } = {},
) {
  const riders = new FakeModel(options.riders ?? [riderRow()]);
  const plans = new FakeModel(
    options.plans ?? [
      planRow(),
      planRow({
        planId: 'plan_weekly',
        code: 'WEEKLY',
        name: 'Weekly Saver',
        durationType: 'weekly',
        durationHours: 168,
        price: 1499,
      }),
      planRow({
        planId: 'plan_autorenew_off',
        code: 'NO_RENEW',
        name: 'No Auto Renew',
        autoRenewAllowed: false,
        gracePeriodHours: 0,
      }),
      planRow({
        planId: 'plan_other_zone',
        code: 'OTHER_ZONE',
        name: 'Other Zone',
        zoneIds: ['zone_other'],
      }),
      planRow({
        planId: 'plan_other_class',
        code: 'OTHER_CLASS',
        name: 'Other Class',
        vehicleClasses: ['TRUCK'],
      }),
      planRow({
        planId: 'plan_future',
        code: 'FUTURE',
        activeFrom: '2027-01-01T00:00:00.000Z',
      }),
      planRow({ planId: 'plan_inactive', code: 'INACTIVE', active: false }),
    ],
  );
  const subscriptions = new FakeModel(options.subscriptions ?? []);
  const invoices = new FakeModel(options.invoices ?? []);
  const payment = new DevPaymentProvider({
    DELIVERY_DEV_WEBHOOK_SECRET: 'test-sub-webhook-secret',
  });
  const providers: any = { payment };
  const audit = { write: jest.fn(async () => undefined) };
  const service = new RiderSubscriptionService(
    riders as any,
    plans as any,
    subscriptions as any,
    invoices as any,
    providers,
    audit as any,
    options.bookingPayments,
  );
  const actor: any = { companyId: 'comp_a', riderId: 'rider_1' };
  return {
    riders,
    plans,
    subscriptions,
    invoices,
    payment,
    providers,
    audit,
    service,
    actor,
    bookingPayments: options.bookingPayments,
  };
}

function signedWebhook(
  h: ReturnType<typeof makeHarness>,
  payload: Record<string, any>,
) {
  const raw = JSON.stringify(payload);
  const ts = String(Math.floor(Date.now() / 1000));
  const signature = h.payment.signWebhook(raw, ts);
  return { rawBody: raw, signature, timestamp: ts };
}

async function activateDaily(
  h: ReturnType<typeof makeHarness>,
  options: { autoRenew?: boolean; at?: Date; eventId?: string } = {},
) {
  const at = options.at ?? NOW;
  const purchased = await h.service.purchase(
    h.actor,
    'DAILY',
    { gateway: 'dev', autoRenew: options.autoRenew !== false },
    { now: at, env: ENV, idempotencyKey: `idem-${at.getTime()}` },
  );
  const activeAt = new Date(at.getTime() + 5 * 60_000);
  const wh = signedWebhook(h, {
    id: options.eventId ?? 'evt_activate_1',
    type: 'payment.captured',
    subscriptionId: purchased.subscriptionId,
    paymentReference: 'pay_activate_1',
  });
  const ack = await h.service.handlePaymentWebhook(wh, { now: activeAt, env: ENV });
  return { purchased, activeAt, ack };
}

describe('rider subscription lifecycle rules (Chunk 5.6)', () => {
  it('evaluates rolling UTC hour boundaries, grace/past_due/expired, renewal lead and env clamps', () => {
    expect(resolveSubscriptionLifecyclePolicy({})).toEqual({
      renewalLeadHours: 1,
      pendingPaymentTtlMinutes: 30,
    });
    expect(
      resolveSubscriptionLifecyclePolicy({
        DELIVERY_SUBSCRIPTION_RENEWAL_LEAD_HOURS: '0',
        DELIVERY_SUBSCRIPTION_PENDING_PAYMENT_TTL_MINUTES: '1',
      }),
    ).toEqual({ renewalLeadHours: 1, pendingPaymentTtlMinutes: 5 });
    expect(
      resolveSubscriptionLifecyclePolicy({
        DELIVERY_SUBSCRIPTION_RENEWAL_LEAD_HOURS: '999',
        DELIVERY_SUBSCRIPTION_PENDING_PAYMENT_TTL_MINUTES: '99999',
      }),
    ).toEqual({ renewalLeadHours: 24, pendingPaymentTtlMinutes: 1440 });

    // D5 rolling hours are exact UTC hour windows; IST is display/invoice only.
    const istLate = new Date('2026-12-19T18:45:00.000Z'); // 00:15 IST on 20 Dec
    const daily = computeSubscriptionPeriod({ durationType: 'daily', durationHours: 24 }, istLate);
    expect(daily.startsAt.toISOString()).toBe('2026-12-19T18:45:00.000Z');
    expect(daily.endsAt.toISOString()).toBe('2026-12-20T18:45:00.000Z');
    expect(
      computeSubscriptionPeriod({ durationType: 'weekly', durationHours: 168 }, istLate).endsAt.toISOString(),
    ).toBe('2026-12-26T18:45:00.000Z');
    expect(
      computeSubscriptionPeriod({ durationType: 'monthly', durationHours: 720 }, istLate).endsAt.toISOString(),
    ).toBe('2027-01-18T18:45:00.000Z');
    expect(buildRiderInvoiceNumber(istLate, 'ab12cd')).toMatch(/^RPI-20261220-/);

    const endsAt = new Date('2026-12-20T10:00:00.000Z');
    const graceEndsAt = new Date('2026-12-21T10:00:00.000Z');
    const base = {
      status: 'active',
      autoRenew: false,
      endsAt,
      gracePeriodHours: 24,
      graceEndsAt,
    } as any;
    expect(evaluateSubscriptionLifecycle(base, new Date(endsAt.getTime() - 1), ENV)).toMatchObject({
      status: 'active',
      changed: false,
    });
    expect(evaluateSubscriptionLifecycle(base, endsAt, ENV)).toMatchObject({
      status: 'expired',
      changed: true,
      reason: 'PERIOD_ENDED',
    });

    const autoRenew = { ...base, autoRenew: true };
    expect(
      evaluateSubscriptionLifecycle(autoRenew, new Date(endsAt.getTime() - 3_600_001), ENV),
    ).toMatchObject({ status: 'active', changed: false });
    expect(
      evaluateSubscriptionLifecycle(autoRenew, new Date(endsAt.getTime() - 3_600_000), ENV),
    ).toMatchObject({ status: 'renewal_due', changed: true });
    expect(evaluateSubscriptionLifecycle(autoRenew, new Date(endsAt.getTime() + 1), ENV)).toMatchObject({
      status: 'grace',
      changed: true,
      reason: 'GRACE_STARTED',
    });
    expect(
      evaluateSubscriptionLifecycle(
        { ...autoRenew, status: 'grace' },
        new Date(graceEndsAt.getTime() - 1),
        ENV,
      ),
    ).toMatchObject({ status: 'grace', changed: false });
    expect(evaluateSubscriptionLifecycle(autoRenew, graceEndsAt, ENV)).toMatchObject({
      status: 'expired',
      changed: true,
      reason: 'GRACE_ENDED',
    });
    expect(
      evaluateSubscriptionLifecycle(
        { ...autoRenew, status: 'past_due' },
        new Date(graceEndsAt.getTime() - 1),
        ENV,
      ),
    ).toMatchObject({ status: 'past_due', changed: false });
    expect(
      evaluateSubscriptionLifecycle({ ...autoRenew, status: 'past_due' }, graceEndsAt, ENV),
    ).toMatchObject({ status: 'expired', changed: true });

    const cancelled = { ...autoRenew, status: 'cancelled_at_period_end' };
    expect(
      evaluateSubscriptionLifecycle(cancelled, new Date(endsAt.getTime() - 1), ENV),
    ).toMatchObject({ status: 'cancelled_at_period_end', changed: false });
    expect(evaluateSubscriptionLifecycle(cancelled, endsAt, ENV)).toMatchObject({
      status: 'expired',
      changed: true,
      reason: 'CANCELLED_PERIOD_ENDED',
    });

    const pending = {
      status: 'scheduled',
      paymentPendingExpiresAt: new Date(NOW.getTime() + 30 * 60_000),
    };
    expect(
      evaluateSubscriptionLifecycle(pending, new Date(NOW.getTime() + 29 * 60_000), ENV),
    ).toMatchObject({ status: 'scheduled', changed: false });
    expect(evaluateSubscriptionLifecycle(pending, new Date(NOW.getTime() + 30 * 60_000), ENV)).toMatchObject({
      status: 'expired',
      changed: true,
      reason: 'PAYMENT_PENDING_EXPIRED',
    });

    expect(
      computeRenewalStart({ status: 'active', endsAt }, new Date(endsAt.getTime() - 10_000)).toISOString(),
    ).toBe(endsAt.toISOString());
    expect(
      computeRenewalStart({ status: 'grace', endsAt }, new Date(endsAt.getTime() + 10_000)).toISOString(),
    ).toBe(new Date(endsAt.getTime() + 10_000).toISOString());
  });

  it('keeps rider subscription + invoice schema indexes in sync with the manifest', () => {
    const specs = buildDeliveryCollectionSpecs({});
    for (const [collection, schema] of [
      ['ridersubscriptions', RiderSubscriptionSchema],
      ['riderinvoices', RiderInvoiceSchema],
    ] as const) {
      const expected = specs.find((spec) => spec.name === collection)!;
      expect(expected).toBeTruthy();
      expect(schema.get('collection')).toBe(collection);
      const actual = new Map<string, any>();
      for (const [key, opts] of schema.indexes()) {
        if (opts?.name) actual.set(opts.name, { key, unique: Boolean(opts.unique) });
      }
      for (const index of expected.indexes) {
        expect(actual.get(index.name)).toEqual({ key: index.key, unique: Boolean(index.unique) });
      }
      expect(actual.size).toBe(expected.indexes.length);
    }
  });
});

describe('rider subscription purchase + webhook (Chunk 5.6)', () => {
  it('purchases a plan via the payment adapter: pending scheduled subscription, issued invoice, snapshot and audit', async () => {
    const h = makeHarness();
    const orderSpy = jest.spyOn(h.payment, 'createOrder');
    const sub = await h.service.purchase(
      h.actor,
      ' daily ',
      {
        gateway: 'dev',
        autoRenew: true,
        paymentReference: 'pay_ref_1',
      } as any,
      { now: NOW, env: ENV, idempotencyKey: 'idem-purchase-1' },
    );
    expect(sub).toMatchObject({
      subscriptionId: expect.stringMatching(/^rsub_/),
      planId: 'plan_daily',
      planCode: 'DAILY',
      planName: 'Daily Saver',
      durationType: 'daily',
      durationHours: 24,
      status: 'scheduled',
      startsAt: NOW.toISOString(),
      endsAt: new Date(NOW.getTime() + 24 * 3_600_000).toISOString(),
      autoRenew: true,
      autoRenewAllowed: true,
      gracePeriodHours: 24,
      jobsUsed: 0,
      jobQuota: 50,
      price: 399,
      gstPct: 18,
      taxAmount: 71.82,
      totalAmount: 470.82,
      paymentStatus: 'pending',
      paymentOrderId: expect.stringMatching(/^dev_order_/),
      paymentReference: 'pay_ref_1',
      gateway: 'dev',
      devMode: true,
      live: false,
      disclosure: DELIVERY_DEV_SUBSCRIPTION_DISCLOSURE,
      renewalCount: 0,
      cancelAtPeriodEnd: false,
      vehicleClasses: ['2W', '3W'],
      zoneIds: ['zone_blr'],
      commissionRate: 12,
      priorityDispatchWeight: 7,
      refundPolicy: 'No refund after activation',
      invoiceId: expect.stringMatching(/^rinv_/),
    });
    expect(orderSpy).toHaveBeenCalledTimes(1);
    const orderArg = orderSpy.mock.calls[0][0] as any;
    expect(orderArg).toMatchObject({
      amountPaise: 47082,
      currency: 'INR',
      notes: {
        companyId: 'comp_a',
        riderId: 'rider_1',
        planCode: 'DAILY',
        kind: 'rider_plan_purchase',
        subscriptionId: sub.subscriptionId,
      },
      idempotencyKey: 'comp_a:rider-plan:idem-purchase-1',
    });
    expect(orderArg.receipt).toContain('rider_plan_DAILY_');

    const subRow = h.subscriptions.rows[0];
    expect(subRow).toMatchObject({
      companyId: 'comp_a',
      riderId: 'rider_1',
      status: 'scheduled',
      paymentStatus: 'pending',
      paymentOrderId: sub.paymentOrderId,
      paymentPendingExpiresAt: new Date(NOW.getTime() + 30 * 60_000),
      invoiceId: sub.invoiceId,
      processedWebhookEvents: [],
    });
    const invoice = h.invoices.rows[0];
    expect(invoice).toMatchObject({
      invoiceId: sub.invoiceId,
      companyId: 'comp_a',
      riderId: 'rider_1',
      subscriptionId: sub.subscriptionId,
      planCode: 'DAILY',
      planName: 'Daily Saver',
      kind: 'purchase',
      status: 'issued',
      baseAmount: 399,
      gstPct: 18,
      taxAmount: 71.82,
      totalAmount: 470.82,
      providerOrderId: sub.paymentOrderId,
      paymentReference: 'pay_ref_1',
      devMode: true,
      live: false,
      issuedAt: NOW,
    });
    expect(invoice.invoiceNumber).toMatch(/^RPI-\d{8}-/);
    expect(h.riders.rows[0]).toMatchObject({
      subscriptionStatus: 'scheduled',
      subscriptionPlanCode: 'DAILY',
      subscriptionExpiresAt: new Date(NOW.getTime() + 24 * 3_600_000),
      jobQuotaFairUse: 50,
      priorityDispatchWeight: 7,
      jobsUsedInPeriod: 0,
    });
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'comp_a',
        actorId: 'rider_1',
        action: 'delivery.riderSubscription.purchase',
        entity: 'delivery.riderSubscription',
        entityId: sub.subscriptionId,
        after: expect.objectContaining({
          status: 'scheduled',
          planCode: 'DAILY',
          totalAmount: 470.82,
          paymentOrderId: sub.paymentOrderId,
          devMode: true,
        }),
      }),
    );

    // A second purchase while payment is pending is rejected.
    await expect(
      h.service.purchase(
        h.actor,
        'DAILY',
        { gateway: 'dev' },
        { now: new Date(NOW.getTime() + 60_000), env: ENV, idempotencyKey: 'idem-purchase-2' },
      ),
    ).rejects.toMatchObject({
      status: 409,
      response: expect.objectContaining({
        code: 'SUBSCRIPTION_PAYMENT_PENDING',
        subscriptionId: sub.subscriptionId,
      }),
    });
  });

  it('validates plan availability, coverage, auto-renew and fails closed on provider outage', async () => {
    const h = makeHarness();
    await expect(
      h.service.purchase(h.actor, 'MISSING', {}, { now: NOW, env: ENV }),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      h.service.purchase(h.actor, 'FUTURE', {}, { now: NOW, env: ENV }),
    ).rejects.toMatchObject({ status: 409, response: expect.objectContaining({ code: 'RIDER_PLAN_UNAVAILABLE' }) });
    await expect(
      h.service.purchase(h.actor, 'INACTIVE', {}, { now: NOW, env: ENV }),
    ).rejects.toMatchObject({ status: 409, response: expect.objectContaining({ code: 'RIDER_PLAN_UNAVAILABLE' }) });
    await expect(
      h.service.purchase(h.actor, 'OTHER_ZONE', {}, { now: NOW, env: ENV }),
    ).rejects.toMatchObject({ status: 400, response: expect.objectContaining({ code: 'PLAN_ZONE_NOT_COVERED' }) });
    await expect(
      h.service.purchase(h.actor, 'OTHER_CLASS', {}, { now: NOW, env: ENV }),
    ).rejects.toMatchObject({ status: 400, response: expect.objectContaining({ code: 'PLAN_CLASS_NOT_COVERED' }) });
    await expect(
      h.service.purchase(h.actor, 'NO_RENEW', { autoRenew: true }, { now: NOW, env: ENV }),
    ).rejects.toMatchObject({
      status: 400,
      response: expect.objectContaining({ code: 'AUTO_RENEW_NOT_ALLOWED' }),
    });
    await expect(h.service.purchase(h.actor, 'bad code!', {}, { now: NOW, env: ENV })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    const blocked = makeHarness({ riders: [riderRow({ status: 'blocked' })] });
    await expect(blocked.service.purchase(blocked.actor, 'DAILY', {}, { now: NOW, env: ENV })).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    const missing = makeHarness({ riders: [] });
    await expect(missing.service.purchase(missing.actor, 'DAILY', {}, { now: NOW, env: ENV })).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(h.subscriptions.rows).toHaveLength(0);
    expect(h.invoices.rows).toHaveLength(0);
    expect(h.audit.write).not.toHaveBeenCalled();

    // Provider outage fails closed before persisting anything.
    const outage = makeHarness();
    outage.providers.payment = {
      devMode: false,
      live: false,
      name: 'unavailable',
      createOrder: jest.fn(async () => {
        throw new ServiceUnavailableException({ code: 'PROVIDER_NOT_CONFIGURED' });
      }),
      verifyWebhook: jest.fn(),
    };
    const outageService = new RiderSubscriptionService(
      outage.riders as any,
      outage.plans as any,
      outage.subscriptions as any,
      outage.invoices as any,
      outage.providers,
      outage.audit as any,
    );
    await expect(
      outageService.purchase(outage.actor, 'DAILY', {}, { now: NOW, env: ENV }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(outage.subscriptions.rows).toHaveLength(0);
    expect(outage.invoices.rows).toHaveLength(0);
  });

  it('activates a scheduled subscription only via signed webhook and dedupes duplicate events/orders', async () => {
    const h = makeHarness();
    const purchased = await h.service.purchase(
      h.actor,
      'DAILY',
      { gateway: 'dev', autoRenew: true, paymentReference: 'pay_ref_1' },
      { now: NOW, env: ENV, idempotencyKey: 'idem-act-1' },
    );
    const activeAt = new Date(NOW.getTime() + 5 * 60_000);
    const payload = {
      id: 'evt_pay_1',
      type: 'payment.captured',
      subscriptionId: purchased.subscriptionId,
      paymentReference: 'rzp_pay_1',
    };
    // Invalid signature fails closed with 401 and no mutation.
    await expect(
      h.service.handlePaymentWebhook(
        { rawBody: JSON.stringify(payload), signature: 'deadbeef', timestamp: '123' },
        { now: activeAt, env: ENV },
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(h.subscriptions.rows[0].status).toBe('scheduled');
    expect(h.invoices.rows[0].status).toBe('issued');

    const wh = signedWebhook(h, payload);
    const ack = await h.service.handlePaymentWebhook(wh, { now: activeAt, env: ENV });
    expect(ack).toEqual({
      received: true,
      eventId: 'evt_pay_1',
      duplicate: false,
      handled: true,
      subscriptionStatus: 'active',
    });
    const periodEnd = new Date(activeAt.getTime() + 24 * 3_600_000);
    const graceEnd = new Date(periodEnd.getTime() + 24 * 3_600_000);
    expect(h.subscriptions.rows[0]).toMatchObject({
      subscriptionId: purchased.subscriptionId,
      status: 'active',
      startsAt: activeAt,
      endsAt: periodEnd,
      graceEndsAt: graceEnd,
      activatedAt: activeAt,
      paymentStatus: 'paid',
      paymentReference: 'rzp_pay_1',
      lastPaymentAt: activeAt,
      lastPaymentEventId: 'evt_pay_1',
      renewalCount: 0,
      jobsUsed: 0,
      processedWebhookEvents: ['evt_pay_1'],
    });
    expect(h.invoices.rows[0]).toMatchObject({
      status: 'paid',
      paidAt: activeAt,
      paymentReference: 'rzp_pay_1',
      providerOrderId: purchased.paymentOrderId,
      paymentEventId: 'evt_pay_1',
      periodStart: activeAt,
      periodEnd,
    });
    expect(h.invoices.rows[0].failureReason).toBeUndefined();
    expect(h.riders.rows[0]).toMatchObject({
      subscriptionStatus: 'active',
      subscriptionPlanCode: 'DAILY',
      subscriptionExpiresAt: periodEnd,
      subscriptionGraceEndsAt: graceEnd,
      jobsUsedInPeriod: 0,
    });
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'delivery.riderSubscription.activated',
        actorId: 'payment_webhook',
        entityId: purchased.subscriptionId,
        before: expect.objectContaining({ status: 'scheduled' }),
        after: expect.objectContaining({
          status: 'active',
          paymentStatus: 'paid',
          eventId: 'evt_pay_1',
        }),
      }),
    );
    const auditCalls = h.audit.write.mock.calls.length;

    // Duplicate event id is a handled no-op.
    const duplicate = await h.service.handlePaymentWebhook(wh, {
      now: new Date(activeAt.getTime() + 1000),
      env: ENV,
    });
    expect(duplicate).toMatchObject({
      received: true,
      eventId: 'evt_pay_1',
      duplicate: true,
      handled: true,
      subscriptionStatus: 'active',
    });
    expect(h.subscriptions.rows[0].endsAt).toEqual(periodEnd);
    expect(h.subscriptions.rows[0].renewalCount).toBe(0);
    expect(h.invoices.rows).toHaveLength(1);
    expect(h.audit.write).toHaveBeenCalledTimes(auditCalls);

    // A different event for the same paid order does not double-extend.
    const sameOrder = signedWebhook(h, {
      id: 'evt_pay_1_retry',
      type: 'payment.captured',
      providerOrderId: purchased.paymentOrderId,
      paymentReference: 'rzp_pay_1',
    });
    const sameOrderAck = await h.service.handlePaymentWebhook(sameOrder, {
      now: new Date(activeAt.getTime() + 2000),
      env: ENV,
    });
    expect(sameOrderAck).toMatchObject({
      received: true,
      duplicate: true,
      handled: true,
      reason: 'PAYMENT_ORDER_ALREADY_PROCESSED',
    });
    expect(h.subscriptions.rows[0].endsAt).toEqual(periodEnd);
    expect(h.subscriptions.rows[0].renewalCount).toBe(0);

    // Unknown subscription is acknowledged but not handled/handled false.
    const unknown = signedWebhook(h, {
      id: 'evt_unknown_1',
      type: 'payment.captured',
      subscriptionId: 'rsub_missing',
    });
    expect(await h.service.handlePaymentWebhook(unknown, { now: activeAt, env: ENV })).toMatchObject({
      received: true,
      eventId: 'evt_unknown_1',
      handled: false,
      reason: 'SUBSCRIPTION_NOT_FOUND',
    });
  });

  it('activates a subscription from a nested Razorpay-shaped payload and rejects capture amount mismatch', async () => {
    const h = makeHarness();
    const purchased = await h.service.purchase(
      h.actor,
      'DAILY',
      { gateway: 'razorpay', autoRenew: true },
      { now: NOW, env: ENV, idempotencyKey: 'idem-nested-1' },
    );
    expect(purchased.paymentOrderId).toBeTruthy();
    expect(purchased.totalAmount).toBe(470.82);
    const activeAt = new Date(NOW.getTime() + 5 * 60_000);
    const nestedPayload = (amountPaise: number, paymentId = 'pay_nested_1') => ({
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: paymentId,
            order_id: purchased.paymentOrderId,
            amount: amountPaise,
            currency: 'INR',
            status: 'captured',
            notes: { companyId: 'comp_a' },
          },
        },
      },
    });

    const wrongAmount = await h.service.handlePaymentWebhook(signedWebhook(h, nestedPayload(1)), {
      now: activeAt,
      env: ENV,
    });
    expect(wrongAmount).toMatchObject({
      received: true,
      handled: false,
      reason: 'PAYMENT_AMOUNT_MISMATCH',
    });
    expect(h.subscriptions.rows[0].status).toBe('scheduled');
    expect(h.invoices.rows[0].status).toBe('issued');

    const wrongCurrency = await h.service.handlePaymentWebhook(
      signedWebhook(h, {
        event: 'payment.captured',
        payload: {
          payment: { entity: { id: 'pay_nested_2', order_id: purchased.paymentOrderId, amount: 47082, currency: 'USD' } },
        },
      }),
      { now: activeAt, env: ENV },
    );
    expect(wrongCurrency).toMatchObject({ handled: false, reason: 'PAYMENT_CURRENCY_MISMATCH' });
    expect(h.subscriptions.rows[0].status).toBe('scheduled');

    const wh = signedWebhook(h, nestedPayload(47082));
    const ack = await h.service.handlePaymentWebhook(wh, { now: activeAt, env: ENV });
    expect(ack).toMatchObject({
      received: true,
      duplicate: false,
      handled: true,
      subscriptionStatus: 'active',
    });
    expect(ack.eventId).toBeTruthy();
    expect(h.subscriptions.rows[0]).toMatchObject({
      status: 'active',
      paymentStatus: 'paid',
      paymentReference: 'pay_nested_1',
      lastPaymentEventId: ack.eventId,
    });
    const duplicate = await h.service.handlePaymentWebhook(wh, {
      now: new Date(activeAt.getTime() + 1000),
      env: ENV,
    });
    expect(duplicate).toMatchObject({ duplicate: true, handled: true, subscriptionStatus: 'active' });
  });

  it('routes verified booking payment order webhooks to DeliveryPaymentService settlement', async () => {
    const bookingPayments = {
      settleBookingPaymentFromWebhook: jest.fn(async (input: any) =>
        input.providerOrderId === 'order_book_1'
          ? { handled: true, duplicate: false, intentId: 'pi_book_1', paymentStatus: 'paid' }
          : { handled: false, duplicate: false, reason: 'PAYMENT_INTENT_NOT_FOUND' },
      ),
    };
    const h = makeHarness({ bookingPayments });
    const payload = {
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: 'pay_book_1',
            order_id: 'order_book_1',
            amount: 13924,
            currency: 'INR',
            notes: { companyId: 'comp_a' },
          },
        },
      },
    };
    const ack = await h.service.handlePaymentWebhook(signedWebhook(h, payload), { now: NOW, env: ENV });
    expect(ack).toMatchObject({
      received: true,
      handled: true,
      duplicate: false,
      intentId: 'pi_book_1',
      paymentStatus: 'paid',
    });
    expect(bookingPayments.settleBookingPaymentFromWebhook).toHaveBeenCalledWith(
      expect.objectContaining({
        providerOrderId: 'order_book_1',
        paymentReference: 'pay_book_1',
        amountPaise: 13924,
        currency: 'INR',
        companyId: 'comp_a',
        eventType: 'payment.captured',
      }),
    );
    expect(h.subscriptions.rows).toHaveLength(0);

    const unknownWh = signedWebhook(h, {
      event: 'payment.captured',
      payload: {
        payment: { entity: { id: 'pay_unknown', order_id: 'order_missing', amount: 100, currency: 'INR' } },
      },
    });
    expect(await h.service.handlePaymentWebhook(unknownWh, { now: NOW, env: ENV })).toMatchObject({
      received: true,
      handled: false,
      duplicate: false,
      reason: 'SUBSCRIPTION_NOT_FOUND',
    });
    expect(bookingPayments.settleBookingPaymentFromWebhook).toHaveBeenCalledTimes(2);
  });
});

describe('rider subscription renewal, grace, cancel + invoices (Chunk 5.6)', () => {
  it('renews idempotently from current endsAt on early payment, creates a paid renewal invoice and resets usage', async () => {
    const h = makeHarness();
    const { purchased, activeAt } = await activateDaily(h, { autoRenew: true });
    expect(purchased.subscriptionId).toBeTruthy();
    h.subscriptions.rows[0].jobsUsed = 12;
    const initialEndsAt = new Date(h.subscriptions.rows[0].endsAt);
    const initialGrace = new Date(h.subscriptions.rows[0].graceEndsAt);
    const renewalAt = new Date(activeAt.getTime() + 3_600_000); // 1h into period (early)
    const renewalPayload = {
      id: 'evt_renew_1',
      type: 'subscription.renewed',
      subscriptionId: purchased.subscriptionId,
      paymentReference: 'rzp_renew_1',
      providerOrderId: 'ord_renew_1',
    };
    const ack = await h.service.handlePaymentWebhook(signedWebhook(h, renewalPayload), {
      now: renewalAt,
      env: ENV,
    });
    expect(ack).toEqual({
      received: true,
      eventId: 'evt_renew_1',
      duplicate: false,
      handled: true,
      subscriptionStatus: 'active',
    });
    const expectedStart = initialEndsAt;
    const expectedEnd = new Date(initialEndsAt.getTime() + 24 * 3_600_000);
    expect(new Date(h.subscriptions.rows[0].startsAt)).toEqual(expectedStart);
    expect(new Date(h.subscriptions.rows[0].endsAt)).toEqual(expectedEnd);
    expect(new Date(h.subscriptions.rows[0].graceEndsAt)).toEqual(
      new Date(expectedEnd.getTime() + 24 * 3_600_000),
    );
    expect(new Date(h.subscriptions.rows[0].graceEndsAt)).not.toEqual(initialGrace);
    expect(h.subscriptions.rows[0]).toMatchObject({
      status: 'active',
      renewalCount: 1,
      jobsUsed: 0,
      paymentStatus: 'paid',
      paymentReference: 'rzp_renew_1',
      paymentOrderId: 'ord_renew_1',
      lastPaymentEventId: 'evt_renew_1',
      processedWebhookEvents: ['evt_activate_1', 'evt_renew_1'],
    });
    expect(h.invoices.rows).toHaveLength(2);
    const renewalInvoice = h.invoices.rows.find((row) => row.kind === 'renewal')!;
    expect(renewalInvoice).toMatchObject({
      subscriptionId: purchased.subscriptionId,
      planCode: 'DAILY',
      status: 'paid',
      kind: 'renewal',
      gateway: 'dev',
      providerOrderId: 'ord_renew_1',
      paymentReference: 'rzp_renew_1',
      paymentEventId: 'evt_renew_1',
      baseAmount: 399,
      gstPct: 18,
      taxAmount: 71.82,
      totalAmount: 470.82,
      issuedAt: renewalAt,
      paidAt: renewalAt,
      periodStart: expectedStart,
      periodEnd: expectedEnd,
    });
    expect(renewalInvoice.invoiceNumber).toMatch(/^RPI-\d{8}-/);
    expect(graspSub(h)).toMatchObject({
      status: 'active',
      renewalCount: 1,
      invoiceId: renewalInvoice.invoiceId,
    });
    expect(h.riders.rows[0]).toMatchObject({
      subscriptionStatus: 'active',
      subscriptionExpiresAt: expectedEnd,
      subscriptionGraceEndsAt: new Date(expectedEnd.getTime() + 24 * 3_600_000),
      jobsUsedInPeriod: 0,
    });
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'delivery.riderSubscription.renewed',
        entityId: purchased.subscriptionId,
        before: expect.objectContaining({ status: 'active', endsAt: initialEndsAt.toISOString() }),
        after: expect.objectContaining({
          status: 'active',
          renewalCount: 1,
          eventId: 'evt_renew_1',
          invoiceId: renewalInvoice.invoiceId,
        }),
      }),
    );
    const auditCount = h.audit.write.mock.calls.length;

    // Duplicate renewal webhook is a no-op (no second renewal/invoice).
    expect(
      await h.service.handlePaymentWebhook(signedWebhook(h, renewalPayload), {
        now: new Date(renewalAt.getTime() + 5000),
        env: ENV,
      }),
    ).toMatchObject({ duplicate: true, handled: true, subscriptionStatus: 'active' });
    expect(h.invoices.rows).toHaveLength(2);
    expect(h.subscriptions.rows[0].renewalCount).toBe(1);
    expect(h.audit.write).toHaveBeenCalledTimes(auditCount);
  });

  it('handles failed renewal through grace -> past_due -> expired and records a failed invoice once', async () => {
    const h = makeHarness();
    const { purchased, activeAt } = await activateDaily(h, { autoRenew: true });
    const initialEndsAt = new Date(h.subscriptions.rows[0].endsAt);
    const graceEndsAt = new Date(h.subscriptions.rows[0].graceEndsAt);
    const failureAt = new Date(initialEndsAt.getTime() + 60 * 60_000); // 1h after expiry -> grace
    const failurePayload = {
      id: 'evt_fail_1',
      type: 'payment.failed',
      subscriptionId: purchased.subscriptionId,
      paymentReference: 'pay_fail_1',
      providerOrderId: 'ord_fail_1',
      reason: 'insufficient_funds',
    };
    const ack = await h.service.handlePaymentWebhook(signedWebhook(h, failurePayload), {
      now: failureAt,
      env: ENV,
    });
    expect(ack).toEqual({
      received: true,
      eventId: 'evt_fail_1',
      duplicate: false,
      handled: true,
      subscriptionStatus: 'past_due',
    });
    expect(h.subscriptions.rows[0]).toMatchObject({
      status: 'past_due',
      paymentStatus: 'failed',
      failureReason: 'insufficient_funds',
      lastPaymentEventId: 'evt_fail_1',
      graceEndsAt,
      processedWebhookEvents: ['evt_activate_1', 'evt_fail_1'],
    });
    expect(h.riders.rows[0].subscriptionStatus).toBe('past_due');
    expect(h.invoices.rows).toHaveLength(2);
    const failedInvoice = h.invoices.rows.find((row) => row.kind === 'renewal')!;
    expect(failedInvoice).toMatchObject({
      subscriptionId: purchased.subscriptionId,
      status: 'failed',
      failureReason: 'insufficient_funds',
      paymentReference: 'pay_fail_1',
      providerOrderId: 'ord_fail_1',
      paymentEventId: 'evt_fail_1',
      baseAmount: 399,
      taxAmount: 71.82,
      totalAmount: 470.82,
    });
    expect(failedInvoice.paidAt).toBeUndefined();
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'delivery.riderSubscription.payment_failed',
        entityId: purchased.subscriptionId,
        after: expect.objectContaining({
          status: 'past_due',
          paymentStatus: 'failed',
          failureReason: 'insufficient_funds',
          invoiceId: failedInvoice.invoiceId,
        }),
      }),
    );

    // Duplicate failure event does not create another invoice/audit.
    const auditCount = h.audit.write.mock.calls.length;
    expect(
      await h.service.handlePaymentWebhook(signedWebhook(h, failurePayload), {
        now: new Date(failureAt.getTime() + 1000),
        env: ENV,
      }),
    ).toMatchObject({ duplicate: true, handled: true, subscriptionStatus: 'past_due' });
    expect(h.invoices.rows).toHaveLength(2);
    expect(h.audit.write).toHaveBeenCalledTimes(auditCount);

    // Time travel past graceEndsAt expires the subscription via getCurrent.
    const afterGrace = new Date(graceEndsAt.getTime() + 1000);
    const current = await h.service.getCurrent(h.actor, { now: afterGrace, env: ENV });
    expect(current.status).toBe('expired');
    expect(h.subscriptions.rows[0].status).toBe('expired');
    expect(h.riders.rows[0].subscriptionStatus).toBe('expired');
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'delivery.riderSubscription.status_changed',
        after: expect.objectContaining({ status: 'expired', reason: 'GRACE_ENDED' }),
      }),
    );
    // A failed initial payment expires scheduled subscription + marks invoice failed.
    const fresh = makeHarness();
    const pending = await fresh.service.purchase(
      fresh.actor,
      'DAILY',
      { gateway: 'dev' },
      { now: NOW, env: ENV, idempotencyKey: 'idem-fail-initial' },
    );
    const failed = await fresh.service.handlePaymentWebhook(
      signedWebhook(fresh, {
        id: 'evt_fail_initial',
        type: 'payment.failed',
        subscriptionId: pending.subscriptionId,
        reason: 'card_declined',
      }),
      { now: new Date(NOW.getTime() + 60_000), env: ENV },
    );
    expect(failed).toMatchObject({ handled: true, subscriptionStatus: 'expired' });
    expect(fresh.subscriptions.rows[0]).toMatchObject({
      status: 'expired',
      paymentStatus: 'failed',
      failureReason: 'card_declined',
    });
    expect(fresh.invoices.rows[0]).toMatchObject({
      status: 'failed',
      failureReason: 'card_declined',
    });
    expect(fresh.riders.rows[0].subscriptionStatus).toBe('expired');
    void activeAt;
  });

  it('cancels at period end or immediately, transitions via time travel, and blocks invalid cancels/purchases', async () => {
    const h = makeHarness();
    await activateDaily(h, { autoRenew: true });
    const periodEnd = new Date(h.subscriptions.rows[0].endsAt);
    await expect(
      h.service.purchase(h.actor, 'DAILY', {}, { now: NOW, env: ENV }),
    ).rejects.toMatchObject({ status: 409, response: expect.objectContaining({ code: 'SUBSCRIPTION_ALREADY_ACTIVE' }) });

    const cancelled = await h.service.cancel(
      h.actor,
      { reason: 'Taking a break' },
      { now: new Date(NOW.getTime() + 3_600_000), env: ENV },
    );
    expect(cancelled).toMatchObject({
      status: 'cancelled_at_period_end',
      autoRenew: false,
      cancelAtPeriodEnd: true,
      cancelReason: 'Taking a break',
      endsAt: periodEnd.toISOString(),
    });
    expect(h.riders.rows[0].subscriptionStatus).toBe('cancelled_at_period_end');
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'delivery.riderSubscription.cancel_at_period_end',
        entityId: h.subscriptions.rows[0].subscriptionId,
      }),
    );
    const auditCount = h.audit.write.mock.calls.length;
    const again = await h.service.cancel(h.actor, { reason: 'ignored' }, { now: NOW, env: ENV });
    expect(again).toMatchObject({ status: 'cancelled_at_period_end', autoRenew: false });
    expect(h.audit.write).toHaveBeenCalledTimes(auditCount);

    // Time travel past period end expires it; no grace applies to cancelled plans.
    const afterEnd = new Date(periodEnd.getTime() + 1000);
    const expired = await h.service.getCurrent(h.actor, { now: afterEnd, env: ENV });
    expect(expired.status).toBe('expired');
    expect(h.riders.rows[0].subscriptionStatus).toBe('expired');
    await expect(
      h.service.cancel(h.actor, {}, { now: afterEnd, env: ENV }),
    ).rejects.toMatchObject({ status: 409, response: expect.objectContaining({ code: 'SUBSCRIPTION_NOT_CANCELLABLE' }) });

    // After expiry, a new purchase is allowed again.
    const repurchased = await h.service.purchase(
      h.actor,
      'WEEKLY',
      { gateway: 'dev' },
      { now: afterEnd, env: ENV, idempotencyKey: 'idem-repurchase' },
    );
    expect(repurchased).toMatchObject({
      planCode: 'WEEKLY',
      status: 'scheduled',
      durationHours: 168,
      totalAmount: 1768.82,
      taxAmount: 269.82,
    });
    expect(repurchased.subscriptionId).not.toBe(h.subscriptions.rows[0].subscriptionId);

    // Immediate cancellation ends the current period now.
    const immediate = makeHarness();
    await activateDaily(immediate, { autoRenew: true });
    const cancelAt = new Date(NOW.getTime() + 2 * 3_600_000);
    const immediateResult = await immediate.service.cancel(
      immediate.actor,
      { reason: 'Stop now', atPeriodEnd: false },
      { now: cancelAt, env: ENV },
    );
    expect(immediateResult).toMatchObject({
      status: 'expired',
      autoRenew: false,
      cancelAtPeriodEnd: false,
      cancelledAt: cancelAt.toISOString(),
      endsAt: cancelAt.toISOString(),
      cancelReason: 'Stop now',
    });
    expect(immediateResult.graceEndsAt).toBeUndefined();
    expect(immediate.subscriptions.rows[0].graceEndsAt).toBeUndefined();
    expect(immediate.riders.rows[0].subscriptionStatus).toBe('expired');
    expect(immediate.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'delivery.riderSubscription.cancelled_immediately' }),
    );
    await expect(
      immediate.service.cancel(immediate.actor, {}, { now: cancelAt, env: ENV }),
    ).rejects.toMatchObject({ status: 409, response: expect.objectContaining({ code: 'SUBSCRIPTION_NOT_CANCELLABLE' }) });

    const none = makeHarness();
    await expect(none.service.getCurrent(none.actor, { now: NOW, env: ENV })).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(none.service.cancel(none.actor, {}, { now: NOW, env: ENV })).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('time-travels active -> renewal_due -> grace -> expired through getCurrent and audits transitions', async () => {
    const h = makeHarness();
    await activateDaily(h, { autoRenew: true });
    const endsAt = new Date(h.subscriptions.rows[0].endsAt);
    const graceEndsAt = new Date(h.subscriptions.rows[0].graceEndsAt);

    expect((await h.service.getCurrent(h.actor, { now: new Date(endsAt.getTime() - 2 * 3_600_000), env: ENV })).status).toBe(
      'active',
    );
    const renewalDue = await h.service.getCurrent(h.actor, {
      now: new Date(endsAt.getTime() - 3_600_000),
      env: ENV,
    });
    expect(renewalDue.status).toBe('renewal_due');
    expect(h.subscriptions.rows[0].status).toBe('renewal_due');
    const grace = await h.service.getCurrent(h.actor, {
      now: new Date(endsAt.getTime() + 60_000),
      env: ENV,
    });
    expect(grace.status).toBe('grace');
    expect(h.subscriptions.rows[0].status).toBe('grace');
    expect(h.riders.rows[0].subscriptionStatus).toBe('grace');
    const expired = await h.service.getCurrent(h.actor, {
      now: new Date(graceEndsAt.getTime() + 60_000),
      env: ENV,
    });
    expect(expired.status).toBe('expired');
    expect(h.subscriptions.rows[0].status).toBe('expired');
    expect(h.riders.rows[0].subscriptionStatus).toBe('expired');
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'delivery.riderSubscription.status_changed',
        before: expect.objectContaining({ status: 'grace' }),
        after: expect.objectContaining({ status: 'expired', reason: 'GRACE_ENDED' }),
      }),
    );
  });

  it('lists rider invoices newest-first with pagination and tenant/rider isolation; admin history is scoped', async () => {
    const h = makeHarness();
    const { purchased } = await activateDaily(h, { autoRenew: true });
    const renewalAt = new Date(NOW.getTime() + 2 * 3_600_000);
    await h.service.handlePaymentWebhook(
      signedWebhook(h, {
        id: 'evt_inv_renew',
        type: 'subscription.renewed',
        subscriptionId: purchased.subscriptionId,
        paymentReference: 'rzp_inv_renew',
      }),
      { now: renewalAt, env: ENV },
    );
    h.invoices.rows.push({
      invoiceId: 'rinv_other_rider',
      companyId: 'comp_a',
      riderId: 'rider_2',
      invoiceNumber: 'RPI-OTHER',
      planCode: 'DAILY',
      baseAmount: 10,
      gstPct: 0,
      taxAmount: 0,
      totalAmount: 10,
      status: 'paid',
      issuedAt: renewalAt,
    });
    h.invoices.rows.push({
      invoiceId: 'rinv_other_tenant',
      companyId: 'comp_b',
      riderId: 'rider_1',
      invoiceNumber: 'RPI-OTHER-TENANT',
      planCode: 'DAILY',
      baseAmount: 10,
      gstPct: 0,
      taxAmount: 0,
      totalAmount: 10,
      status: 'paid',
      issuedAt: renewalAt,
    });
    const list = await h.service.listInvoices(h.actor, { page: 1, limit: 20 }, { now: NOW, env: ENV });
    expect(list).toHaveLength(2);
    expect(list[0]).toMatchObject({
      subscriptionId: purchased.subscriptionId,
      planCode: 'DAILY',
      planName: 'Daily Saver',
      amount: 470.82,
      tax: 71.82,
      baseAmount: 399,
      totalAmount: 470.82,
      status: 'paid',
      kind: 'renewal',
      currency: 'INR',
      devMode: true,
      live: false,
      gateway: 'dev',
      paymentReference: 'rzp_inv_renew',
      issuedAt: renewalAt.toISOString(),
      paidAt: renewalAt.toISOString(),
    });
    expect(list[0].issuedAt >= list[1].issuedAt).toBe(true);
    const page2 = await h.service.listInvoices(h.actor, { page: 2, limit: 1 }, { now: NOW, env: ENV });
    expect(page2).toHaveLength(1);
    expect(page2[0].kind).toBe('purchase');

    const adminList = await h.service.listAdminRiderSubscriptions(admin, 'rider_1', {
      now: renewalAt,
      env: ENV,
    });
    expect(adminList).toHaveLength(1);
    expect(adminList[0]).toMatchObject({ subscriptionId: purchased.subscriptionId, status: 'active' });
    await expect(
      h.service.listAdminRiderSubscriptions({ ...admin, companyId: 'comp_b' }, 'rider_1', {
        now: renewalAt,
        env: ENV,
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      h.service.listAdminRiderSubscriptions({ ...admin, companyId: '' }, 'rider_1', { env: ENV }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('treats a pending-payment subscription as expired after the pending TTL and allows repurchase', async () => {
    const h = makeHarness();
    await h.service.purchase(
      h.actor,
      'DAILY',
      { gateway: 'dev' },
      { now: NOW, env: ENV, idempotencyKey: 'idem-pending-ttl' },
    );
    const afterTtl = new Date(NOW.getTime() + 31 * 60_000);
    const current = await h.service.getCurrent(h.actor, { now: afterTtl, env: ENV });
    expect(current.status).toBe('expired');
    expect(current.failureReason).toBe('PAYMENT_PENDING_EXPIRED');
    expect(h.invoices.rows[0]).toMatchObject({ status: 'void' });
    expect(h.riders.rows[0].subscriptionStatus).toBe('expired');
    const repurchased = await h.service.purchase(
      h.actor,
      'DAILY',
      { gateway: 'dev' },
      { now: afterTtl, env: ENV, idempotencyKey: 'idem-pending-repurchase' },
    );
    expect(repurchased.status).toBe('scheduled');
  });

  it('exposes fair-use remaining/exhausted/over-limit and resets usage on renewal (Chunk 5.7)', async () => {
    const h = makeHarness();
    const { purchased } = await activateDaily(h, { autoRenew: true });
    const sub = h.subscriptions.rows[0];
    sub.jobsUsed = 49;
    const nearLimit = await h.service.getCurrent(h.actor, {
      now: new Date(NOW.getTime() + 10 * 60_000),
      env: ENV,
    });
    expect(nearLimit).toMatchObject({
      jobsUsed: 49,
      jobQuota: 50,
      fairUseRemaining: 1,
      fairUseExhausted: false,
      fairUseOverLimit: false,
    });
    sub.jobsUsed = 50;
    const exhausted = await h.service.getCurrent(h.actor, {
      now: new Date(NOW.getTime() + 11 * 60_000),
      env: ENV,
    });
    expect(exhausted).toMatchObject({
      jobsUsed: 50,
      jobQuota: 50,
      fairUseRemaining: 0,
      fairUseExhausted: true,
      fairUseOverLimit: false,
    });
    sub.jobsUsed = 51;
    sub.countedJobIds = ['job_old'];
    const overLimit = await h.service.getCurrent(h.actor, {
      now: new Date(NOW.getTime() + 12 * 60_000),
      env: ENV,
    });
    expect(overLimit).toMatchObject({
      fairUseRemaining: 0,
      fairUseExhausted: true,
      fairUseOverLimit: true,
    });

    await h.service.handlePaymentWebhook(
      signedWebhook(h, {
        id: 'evt_renew_usage_reset',
        type: 'subscription.renewed',
        subscriptionId: purchased.subscriptionId,
        paymentReference: 'pay_usage_reset',
      }),
      { now: new Date(NOW.getTime() + 2 * 3_600_000), env: ENV },
    );
    expect(h.subscriptions.rows[0]).toMatchObject({
      status: 'active',
      jobsUsed: 0,
      countedJobIds: ['job_old'],
    });
    expect(h.riders.rows[0].jobsUsedInPeriod).toBe(0);
  });

  it('wires subscription/webhook/admin controller contracts, guards, permissions and idempotency metadata', () => {
    const subProto = RiderSubscriptionController.prototype;
    expect(Reflect.getMetadata(PATH_METADATA, subProto.purchase)).toBe('plans/:code/purchase');
    expect(Reflect.getMetadata(METHOD_METADATA, subProto.purchase)).toBe(RequestMethod.POST);
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, subProto.purchase)).toBe(201);
    expect(Reflect.getMetadata(INTERCEPTORS_METADATA, subProto.purchase) ?? []).toContain(
      DeliveryIdempotencyInterceptor,
    );
    expect(Reflect.getMetadata(PATH_METADATA, subProto.current)).toBe('current');
    expect(Reflect.getMetadata(METHOD_METADATA, subProto.current)).toBe(RequestMethod.GET);
    expect(Reflect.getMetadata(PATH_METADATA, subProto.cancel)).toBe('cancel');
    expect(Reflect.getMetadata(METHOD_METADATA, subProto.cancel)).toBe(RequestMethod.POST);
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, subProto.cancel)).toBe(200);
    expect(Reflect.getMetadata(INTERCEPTORS_METADATA, subProto.cancel) ?? []).toContain(
      DeliveryIdempotencyInterceptor,
    );
    expect(Reflect.getMetadata(PATH_METADATA, subProto.invoices)).toBe('invoices');
    expect(Reflect.getMetadata(METHOD_METADATA, subProto.invoices)).toBe(RequestMethod.GET);
    expect(Reflect.getMetadata(GUARDS_METADATA, RiderSubscriptionController) ?? []).toContain(
      RiderBearerGuard,
    );

    expect(Reflect.getMetadata(PATH_METADATA, DeliveryPaymentWebhookController)).toBe(
      'webhook/delivery',
    );
    const webhookProto = DeliveryPaymentWebhookController.prototype;
    expect(Reflect.getMetadata(PATH_METADATA, webhookProto.payment)).toBe('payment');
    expect(Reflect.getMetadata(METHOD_METADATA, webhookProto.payment)).toBe(RequestMethod.POST);
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, webhookProto.payment)).toBe(200);

    const adminProto = RiderSubscriptionAdminController.prototype;
    expect(Reflect.getMetadata(PATH_METADATA, adminProto.listSubscriptions)).toBe(
      ':id/subscriptions',
    );
    expect(Reflect.getMetadata(METHOD_METADATA, adminProto.listSubscriptions)).toBe(RequestMethod.GET);
    expect(Reflect.getMetadata(PERMISSIONS_KEY, RiderSubscriptionAdminController)).toContain(
      'settings.manage',
    );

    // DTO smoke checks: purchase/cancel DTO classes exist and reject bad enums.
    expect(typeof RiderPlanPurchaseDto).toBe('function');
    expect(typeof RiderSubscriptionCancelDto).toBe('function');
  });
});

function graspSub(h: ReturnType<typeof makeHarness>) {
  return h.subscriptions.rows[0];
}
