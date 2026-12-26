import 'reflect-metadata';
import { NotFoundException, RequestMethod } from '@nestjs/common';
import { GUARDS_METADATA, HTTP_CODE_METADATA, INTERCEPTORS_METADATA, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { DeliveryContractHeadersInterceptor } from '../admin/delivery-contract-headers.interceptor';
import { DELIVERY_ROUTES } from '../contracts/delivery-route-manifest';
import { DeliveryIdempotencyInterceptor } from '../idempotency/delivery-idempotency.interceptor';
import { RiderBearerGuard } from '../riders/rider-bearer.guard';
import { buildDeliveryCollectionSpecs } from '../schemas/delivery-index-manifest';
import { MAINTENANCE_JOBS } from '../../common/scheduler/maintenance-jobs';
import { DeliveryNotificationService } from './delivery-notification.service';
import { DevDeliveryMessagingTransport } from './delivery-messaging.transport';
import { DeliveryRiderReminderService } from './delivery-rider-reminder.service';
import { RiderNotificationController } from './rider-notification.controller';
import {
  RIDER_DOCUMENT_REMINDER_THRESHOLDS,
  RIDER_SUBSCRIPTION_REMINDER_THRESHOLDS,
  buildDocumentReminderMessage,
  buildSubscriptionExpiredMessage,
  buildSubscriptionReminderMessage,
  daysUntilExpiry,
  documentReminderNotificationId,
  documentTypeLabel,
  resolveDocumentReminderThreshold,
  resolveSubscriptionReminderThreshold,
  subscriptionExpiredNotificationId,
  subscriptionReminderNotificationId,
} from './rider-reminder.rules';
import {
  RiderNotificationSchema,
} from './schemas/rider-notification.schema';

const NOW = new Date('2026-12-19T10:00:00.000Z');
const ENV = { NODE_ENV: 'test' } as NodeJS.ProcessEnv;
const RIDER_1 = { companyId: 'comp_a', riderId: 'rider_1' } as any;
const RIDER_2 = { companyId: 'comp_a', riderId: 'rider_2' } as any;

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
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'string') {
    const date = new Date(value);
    if (/^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(date.getTime())) return date.getTime();
    return value;
  }
  return value;
}

function getPath(doc: any, path: string): any {
  return String(path).split('.').reduce((acc, part) => (acc === undefined || acc === null ? undefined : acc[part]), doc);
}

function setPath(doc: any, path: string, value: any): void {
  const parts = String(path).split('.');
  let target = doc;
  for (let i = 0; i < parts.length - 1; i += 1) {
    if (!target[parts[i]] || typeof target[parts[i]] !== 'object') target[parts[i]] = {};
    target = target[parts[i]];
  }
  target[parts[parts.length - 1]] = value;
}

function valuesEqual(actual: any, expected: any): boolean {
  if (expected === null || expected === undefined) return actual === null || actual === undefined;
  if (expected instanceof Date || actual instanceof Date) {
    const a = actual instanceof Date ? actual : new Date(actual);
    const b = expected instanceof Date ? expected : new Date(expected);
    return Number.isFinite(a.getTime()) && Number.isFinite(b.getTime()) && a.getTime() === b.getTime();
  }
  if (typeof expected === 'number' || typeof actual === 'number') return Number(actual) === Number(expected);
  return actual === expected || String(actual) === String(expected);
}

function matchesCondition(actual: any, expected: any): boolean {
  if (expected && typeof expected === 'object' && !(expected instanceof Date) && !Array.isArray(expected)) {
    for (const [op, value] of Object.entries(expected)) {
      if (op === '$in') {
        if (!(value as any[]).some((entry) => valuesEqual(actual, entry))) return false;
      } else if (op === '$gte') {
        if (!(comparable(actual) >= comparable(value))) return false;
      } else if (op === '$lte') {
        if (!(comparable(actual) <= comparable(value))) return false;
      } else if (op === '$gt') {
        if (!(comparable(actual) > comparable(value))) return false;
      } else if (op === '$lt') {
        if (!(comparable(actual) < comparable(value))) return false;
      } else if (op === '$ne') {
        if (valuesEqual(actual, value)) return false;
      } else if (op === '$exists') {
        if (Boolean(value) !== (actual !== undefined)) return false;
      } else {
        return false;
      }
    }
    return true;
  }
  return valuesEqual(actual, expected);
}

function matchesFilter(doc: any, filter: Record<string, any>): boolean {
  for (const [key, expected] of Object.entries(filter ?? {})) {
    if (key === '$or') {
      if (!(expected as any[]).some((sub) => matchesFilter(doc, sub))) return false;
      continue;
    }
    if (!matchesCondition(getPath(doc, key), expected)) return false;
  }
  return true;
}

function applyUpdate(doc: any, update: Record<string, any>): void {
  for (const [key, value] of Object.entries(update.$set ?? {})) setPath(doc, key, clone(value));
  for (const key of Object.keys(update.$unset ?? {})) delete doc[key];
  for (const [key, value] of Object.entries(update.$inc ?? {})) {
    setPath(doc, key, Number(getPath(doc, key) ?? 0) + Number(value));
  }
}

class FakeModel {
  rows: any[] = [];
  private seq = 0;

  constructor(seed: any[] = []) {
    this.rows = seed.map((row) => ({ _id: row._id || `doc_${++this.seq}`, ...clone(row) }));
  }

  private query(items: any[]) {
    let list = [...items];
    const q: any = {
      sort(spec?: Record<string, 1 | -1>) {
        if (spec) {
          const entries = Object.entries(spec);
          list.sort((a, b) => {
            for (const [key, dir] of entries) {
              const av = comparable(getPath(a, key));
              const bv = comparable(getPath(b, key));
              if (av === bv) continue;
              if (av === undefined) return 1;
              if (bv === undefined) return -1;
              return (av < bv ? -1 : 1) * dir;
            }
            return 0;
          });
        }
        return q;
      },
      skip(n: number) {
        list = list.slice(Math.max(0, n));
        return q;
      },
      limit(n: number) {
        list = list.slice(0, Math.max(0, n));
        return q;
      },
      session() {
        return q;
      },
      lean: async () => list.map(clone),
    };
    q.then = (resolve: any, reject: any) => Promise.resolve(list.map(clone)).then(resolve, reject);
    return q;
  }

  find(filter: Record<string, any> = {}) {
    return this.query(this.rows.filter((row) => matchesFilter(row, filter)));
  }

  findOne(filter: Record<string, any> = {}) {
    const row = this.rows.find((entry) => matchesFilter(entry, filter)) ?? null;
    const q: any = {
      session() {
        return q;
      },
      lean: async () => (row ? clone(row) : null),
      then(resolve: any, reject: any) {
        return Promise.resolve(row ? clone(row) : null).then(resolve, reject);
      },
    };
    return q;
  }

  async create(input: any) {
    const make = (doc: any) => {
      this.seq += 1;
      const row = { _id: doc._id || `doc_${this.seq}`, ...clone(doc) };
      this.rows.push(row);
      return clone(row);
    };
    if (Array.isArray(input)) return input.map(make);
    return make(input);
  }

  async findOneAndUpdate(filter: Record<string, any>, update: any, options: any = {}) {
    let row = this.rows.find((entry) => matchesFilter(entry, filter));
    if (!row) {
      if (!options?.upsert) return null;
      row = {};
      for (const [key, value] of Object.entries(filter ?? {})) {
        if (!key.startsWith('$')) row[key] = clone(value);
      }
      applyUpdate(row, { $set: clone(update?.$setOnInsert ?? {}) });
      this.seq += 1;
      row._id = `doc_${this.seq}`;
      if (!row.createdAt) row.createdAt = row.deliveredAt ?? new Date();
      if (!row.updatedAt) row.updatedAt = row.createdAt;
      this.rows.push(row);
    }
    applyUpdate(row, update);
    return clone(row);
  }

  async updateOne(filter: Record<string, any>, update: any) {
    const row = this.rows.find((entry) => matchesFilter(entry, filter));
    if (!row) return { matchedCount: 0, modifiedCount: 0 };
    applyUpdate(row, update);
    return { matchedCount: 1, modifiedCount: 1 };
  }

  async updateMany(filter: Record<string, any>, update: any) {
    let count = 0;
    for (const row of this.rows) {
      if (!matchesFilter(row, filter)) continue;
      applyUpdate(row, update);
      count += 1;
    }
    return { matchedCount: count, modifiedCount: count };
  }
}

function makeNotificationHarness(seedNotifications: any[] = []) {
  const notifications = new FakeModel(seedNotifications);
  const devices = { listActivePushDevices: jest.fn(async () => []) };
  const providers = {
    push: {
      name: 'dev-push',
      live: false,
      devMode: true,
      send: jest.fn(async () => ({
        delivered: true,
        provider: 'dev-push',
        messageId: 'dev-push-1',
        devMode: true,
      })),
    },
  };
  const messaging = new DevDeliveryMessagingTransport();
  const realtime = {
    publishToRider: jest.fn(async (..._args: any[]) => ({})),
    publishToJob: jest.fn(async (..._args: any[]) => ({})),
    publishToZone: jest.fn(async (..._args: any[]) => ({})),
  };
  const service = new DeliveryNotificationService(
    providers as any,
    devices as any,
    messaging,
    realtime as any,
    notifications as any,
  );
  return { service, notifications, devices, providers, realtime };
}

describe('rider notification inbox + persistence (Chunk 5.10)', () => {
  it('persists rider in-app notifications idempotently, lists scoped inbox and marks read', async () => {
    const h = makeNotificationHarness();
    const first = await h.service.dispatch(
      {
        companyId: 'comp_a',
        event: 'delivery.rider.document_expiring',
        notificationId: 'ntf_rem_1',
        title: 'Insurance expiring soon',
        body: 'Your vehicle insurance expires in 7 days.',
        payload: { documentId: 'doc_1', documentType: 'insurance', thresholdDays: 7 },
        recipient: { audience: 'rider', riderId: 'rider_1' },
      },
      { now: NOW, env: ENV },
    );
    expect(first.duplicate).toBe(false);
    expect(first.deliveredChannels).toContain('in_app');
    expect(h.notifications.rows).toHaveLength(1);
    expect(h.notifications.rows[0]).toMatchObject({
      notificationId: 'ntf_rem_1',
      companyId: 'comp_a',
      riderId: 'rider_1',
      type: 'delivery.rider.document_expiring',
      title: 'Insurance expiring soon',
      body: 'Your vehicle insurance expires in 7 days.',
      read: false,
      data: expect.objectContaining({ deepLink: '/rider/documents', documentId: 'doc_1' }),
    });

    // Duplicate dispatch across service instances (restart) is suppressed by persisted inbox row.
    const restarted = makeNotificationHarness(h.notifications.rows);
    const replay = await restarted.service.dispatch(
      {
        companyId: 'comp_a',
        event: 'delivery.rider.document_expiring',
        notificationId: 'ntf_rem_1',
        title: 'Insurance expiring soon',
        recipient: { audience: 'rider', riderId: 'rider_1' },
      },
      { now: NOW, env: ENV },
    );
    expect(replay.duplicate).toBe(true);
    expect(restarted.notifications.rows.filter((r) => r.notificationId === 'ntf_rem_1')).toHaveLength(1);

    // Later notification + another rider + non-in_app route.
    await h.service.dispatch(
      {
        companyId: 'comp_a',
        event: 'delivery.rider.subscription_expiring',
        notificationId: 'ntf_rem_2',
        title: 'Plan expiring soon',
        body: 'Your plan expires in 1 day.',
        payload: { subscriptionId: 'rsub_1' },
        recipient: { audience: 'rider', riderId: 'rider_1' },
      },
      { now: new Date(NOW.getTime() + 60_000), env: ENV },
    );
    await h.service.dispatch(
      {
        companyId: 'comp_a',
        event: 'delivery.rider.document_expiring',
        notificationId: 'ntf_other_rider',
        title: 'Other rider notice',
        recipient: { audience: 'rider', riderId: 'rider_2' },
      },
      { now: NOW, env: ENV },
    );
    await h.service.dispatch(
      {
        companyId: 'comp_a',
        event: 'delivery.rider.assigned',
        notificationId: 'ntf_push_only',
        title: 'Assigned',
        payload: { jobId: 'job_1' },
        recipient: { audience: 'rider', riderId: 'rider_1' },
      },
      { now: NOW, env: ENV },
    );
    expect(h.notifications.rows.some((r) => r.notificationId === 'ntf_push_only')).toBe(false);

    const list1 = await h.service.listRiderNotifications(RIDER_1, { page: 1, limit: 20 } as any);
    expect(list1).toHaveLength(2);
    expect(list1[0]).toMatchObject({
      notificationId: 'ntf_rem_2',
      type: 'delivery.rider.subscription_expiring',
      title: 'Plan expiring soon',
      read: false,
    });
    expect(list1[1]).toMatchObject({ notificationId: 'ntf_rem_1', read: false });
    expect(await h.service.listRiderNotifications(RIDER_2)).toHaveLength(1);
    expect(await h.service.listRiderNotifications({ companyId: 'comp_b', riderId: 'rider_1' } as any)).toEqual([]);
    const paged = await h.service.listRiderNotifications(RIDER_1, { page: 2, limit: 1 } as any);
    expect(paged).toHaveLength(1);
    expect(paged[0].notificationId).toBe('ntf_rem_1');

    const read = await h.service.markRiderNotificationRead(RIDER_1, 'ntf_rem_1');
    expect(read).toMatchObject({ ok: true, id: 'ntf_rem_1', status: 'read' });
    expect(h.notifications.rows.find((r) => r.notificationId === 'ntf_rem_1')).toMatchObject({ read: true });
    expect(h.notifications.rows.find((r) => r.notificationId === 'ntf_rem_1')!.readAt).toBeInstanceOf(Date);
    await expect(h.service.markRiderNotificationRead(RIDER_2, 'ntf_rem_1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(h.service.markRiderNotificationRead(RIDER_1, 'missing')).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'NOTIFICATION_NOT_FOUND' }),
    });

    const readAll = await h.service.markAllRiderNotificationsRead(RIDER_1);
    expect(readAll).toMatchObject({ ok: true, status: 'read' });
    expect(readAll.message).toContain('1 notification');
    expect(h.notifications.rows.filter((r) => r.riderId === 'rider_1').every((r) => r.read === true)).toBe(true);
    expect(h.notifications.rows.find((r) => r.riderId === 'rider_2')!.read).toBe(false);
  });

  it('declares notification controller metadata + manifest routes and schema/index parity', () => {
    expect(Reflect.getMetadata(PATH_METADATA, RiderNotificationController)).toBe('rider');
    expect(Reflect.getMetadata(GUARDS_METADATA, RiderNotificationController)).toContain(RiderBearerGuard);
    expect(Reflect.getMetadata(INTERCEPTORS_METADATA, RiderNotificationController)).toContain(
      DeliveryContractHeadersInterceptor,
    );
    const proto = RiderNotificationController.prototype as any;
    expect(Reflect.getMetadata(PATH_METADATA, proto.list)).toBe('notifications');
    expect(Reflect.getMetadata(METHOD_METADATA, proto.list)).toBe(RequestMethod.GET);
    expect(Reflect.getMetadata(PATH_METADATA, proto.markAll)).toBe('notifications/read-all');
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, proto.markAll)).toBe(200);
    expect(Reflect.getMetadata(INTERCEPTORS_METADATA, proto.markAll)).toContain(DeliveryIdempotencyInterceptor);
    expect(Reflect.getMetadata(PATH_METADATA, proto.markRead)).toBe('notifications/:id/read');
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, proto.markRead)).toBe(200);
    expect(Reflect.getMetadata(INTERCEPTORS_METADATA, proto.markRead)).toContain(DeliveryIdempotencyInterceptor);

    for (const [method, path, idempotency] of [
      ['GET', '/api/v1/rider/notifications', 'none'],
      ['POST', '/api/v1/rider/notifications/read-all', 'required'],
      ['POST', '/api/v1/rider/notifications/{id}/read', 'required'],
    ] as const) {
      const route = DELIVERY_ROUTES.find((r) => r.method === method && r.path === path);
      expect(route).toBeTruthy();
      expect(route!.auth).toBe('riderBearer');
      expect(route!.idempotency).toBe(idempotency);
    }

    const specs = buildDeliveryCollectionSpecs({});
    const expected = specs.find((spec) => spec.name === 'ridernotifications');
    expect(expected).toBeTruthy();
    expect(RiderNotificationSchema.get('collection')).toBe('ridernotifications');
    const actual = new Map<string, any>();
    for (const [key, opts] of RiderNotificationSchema.indexes()) {
      if (opts?.name) actual.set(opts.name, { key, unique: Boolean(opts.unique) });
    }
    for (const index of expected!.indexes) {
      expect(actual.get(index.name)).toEqual({ key: index.key, unique: Boolean(index.unique) });
    }
    expect(actual.size).toBe(expected!.indexes.length);
  });
});

describe('rider reminder rules + job (Chunk 5.10)', () => {
  it('maps document D-30/D-7/D-1 and subscription D-3/D-1/D0 thresholds deterministically', () => {
    expect(RIDER_DOCUMENT_REMINDER_THRESHOLDS).toEqual([30, 7, 1]);
    expect(RIDER_SUBSCRIPTION_REMINDER_THRESHOLDS).toEqual([3, 1, 0]);
    expect(daysUntilExpiry(new Date(NOW.getTime() + 30.5 * 86400_000), NOW)).toBe(31);
    expect(daysUntilExpiry(new Date(NOW.getTime() + 29.2 * 86400_000), NOW)).toBe(30);
    expect(daysUntilExpiry(new Date(NOW.getTime() - 3600_000), NOW)).toBe(0);
    expect(daysUntilExpiry('not-a-date', NOW)).toBeUndefined();

    expect(resolveDocumentReminderThreshold(30)).toBe(30);
    expect(resolveDocumentReminderThreshold(29)).toBe(30);
    expect(resolveDocumentReminderThreshold(8)).toBe(30);
    expect(resolveDocumentReminderThreshold(7)).toBe(7);
    expect(resolveDocumentReminderThreshold(2)).toBe(7);
    expect(resolveDocumentReminderThreshold(1)).toBe(1);
    expect(resolveDocumentReminderThreshold(0)).toBe(1);
    expect(resolveDocumentReminderThreshold(31)).toBeUndefined();
    expect(resolveDocumentReminderThreshold(-1)).toBeUndefined();

    expect(resolveSubscriptionReminderThreshold(3)).toBe(3);
    expect(resolveSubscriptionReminderThreshold(2)).toBe(3);
    expect(resolveSubscriptionReminderThreshold(1)).toBe(1);
    expect(resolveSubscriptionReminderThreshold(0)).toBe(0);
    expect(resolveSubscriptionReminderThreshold(-1)).toBe(0);
    expect(resolveSubscriptionReminderThreshold(4)).toBeUndefined();

    const id1 = documentReminderNotificationId('comp_a', 'rider_1', 'doc_1', 30);
    const id2 = documentReminderNotificationId('comp_a', 'rider_1', 'doc_1', 7);
    expect(id1).toMatch(/^rem_doc_[a-f0-9]{24}$/);
    expect(id1).not.toBe(id2);
    expect(id1).toBe(documentReminderNotificationId('comp_a', 'rider_1', 'doc_1', 30));
    expect(subscriptionReminderNotificationId('comp_a', 'rider_1', 'rsub_1', 3)).toMatch(
      /^rem_sub_[a-f0-9]{24}$/,
    );
    expect(subscriptionExpiredNotificationId('comp_a', 'rider_1', 'rsub_1')).toMatch(
      /^rem_subx_[a-f0-9]{24}$/,
    );

    expect(documentTypeLabel('rc')).toBe('Vehicle RC');
    expect(documentTypeLabel('custom_doc')).toBe('custom doc');
    expect(
      buildDocumentReminderMessage({
        documentType: 'insurance',
        expiresAt: NOW,
        daysUntilExpiry: 1,
        thresholdDays: 1,
      }),
    ).toMatchObject({
      title: 'Vehicle insurance expiring soon',
      body: expect.stringContaining('expires in 1 day'),
    });
    expect(
      buildSubscriptionReminderMessage({
        planCode: 'WEEKLY',
        endsAt: NOW,
        daysUntilExpiry: 0,
        thresholdDays: 0,
      }),
    ).toMatchObject({ title: 'Plan expires today' });
    expect(
      buildSubscriptionExpiredMessage({ planCode: 'DAILY', endsAt: NOW }),
    ).toMatchObject({
      title: 'Plan expired',
      body: expect.stringContaining('New offers are blocked'),
    });
    const job = MAINTENANCE_JOBS.find((entry) => entry.name === 'delivery-rider-reminders');
    expect(job).toBeTruthy();
    expect(job!.every).toBe(6 * 3600_000);
  });

  it('dispatches document + subscription reminders once, persists inbox rows and reports duplicates on re-run', async () => {
    const docs = new FakeModel([
      // D-30 bucket
      { companyId: 'comp_a', riderId: 'rider_1', documentId: 'doc_30', type: 'aadhaar', status: 'verified', expiresAt: new Date(NOW.getTime() + 29 * 86400_000) },
      // D-7 bucket
      { companyId: 'comp_a', riderId: 'rider_1', documentId: 'doc_7', type: 'rc', status: 'approved', expiresAt: new Date(NOW.getTime() + 6.2 * 86400_000) },
      // D-1 bucket
      { companyId: 'comp_a', riderId: 'rider_2', documentId: 'doc_1', type: 'insurance', status: 'approved', expiresAt: new Date(NOW.getTime() + 0.5 * 86400_000) },
      // beyond D-30 (scanned, not due)
      { companyId: 'comp_a', riderId: 'rider_2', documentId: 'doc_far', type: 'puc', status: 'pending', expiresAt: new Date(NOW.getTime() + 35 * 86400_000) },
      // rejected skipped
      { companyId: 'comp_a', riderId: 'rider_1', documentId: 'doc_rejected', type: 'pan', status: 'rejected', expiresAt: new Date(NOW.getTime() + 3 * 86400_000) },
      // already expired (excluded by scan window)
      { companyId: 'comp_a', riderId: 'rider_1', documentId: 'doc_expired', type: 'pan', status: 'approved', expiresAt: new Date(NOW.getTime() - 86400_000) },
    ]);
    const subs = new FakeModel([
      // D-3 bucket
      { companyId: 'comp_a', riderId: 'rider_1', subscriptionId: 'rsub_3', planCode: 'DAILY', status: 'active', endsAt: new Date(NOW.getTime() + 2.2 * 86400_000) },
      // D-1 bucket
      { companyId: 'comp_a', riderId: 'rider_2', subscriptionId: 'rsub_1', planCode: 'WEEKLY', status: 'active', endsAt: new Date(NOW.getTime() + 0.4 * 86400_000) },
      // D0 bucket (expires within the hour, still active)
      { companyId: 'comp_a', riderId: 'rider_2', subscriptionId: 'rsub_0', planCode: 'DAILY', status: 'renewal_due', endsAt: new Date(NOW.getTime() - 30 * 60_000) },
      // beyond D-3 (excluded by scan window)
      { companyId: 'comp_a', riderId: 'rider_1', subscriptionId: 'rsub_far', planCode: 'MONTHLY', status: 'active', endsAt: new Date(NOW.getTime() + 5 * 86400_000) },
      // recent expired notice
      { companyId: 'comp_a', riderId: 'rider_1', subscriptionId: 'rsub_x', planCode: 'DAILY', status: 'expired', endsAt: new Date(NOW.getTime() - 2 * 86400_000) },
      // old expired (outside 7-day notice window)
      { companyId: 'comp_a', riderId: 'rider_2', subscriptionId: 'rsub_old', planCode: 'DAILY', status: 'expired', endsAt: new Date(NOW.getTime() - 10 * 86400_000) },
    ]);
    const h = makeNotificationHarness();
    const audits: any[] = [];
    const audit = { write: jest.fn(async (entry: any) => { audits.push(entry); return entry; }) };
    const service = new DeliveryRiderReminderService(docs as any, subs as any, h.service, audit as any);

    const result = await service.run({ now: NOW, env: ENV });
    expect(result).toMatchObject({
      documentsScanned: 4,
      documentsDue: 3,
      documentNotifications: 3,
      documentDuplicates: 0,
      subscriptionsScanned: 3,
      subscriptionsDue: 3,
      subscriptionNotifications: 3,
      subscriptionDuplicates: 0,
      expiredScanned: 1,
      expiredNotifications: 1,
      expiredDuplicates: 0,
      dispatched: 7,
      duplicates: 0,
    });
    expect(h.notifications.rows).toHaveLength(7);
    const byType = (type: string) => h.notifications.rows.filter((r) => r.type === type);
    expect(byType('delivery.rider.document_expiring')).toHaveLength(3);
    expect(byType('delivery.rider.subscription_expiring')).toHaveLength(3);
    expect(byType('delivery.rider.subscription_expired')).toHaveLength(1);

    const docReminder = h.notifications.rows.find((r) => r.notificationId === documentReminderNotificationId('comp_a', 'rider_1', 'doc_30', 30));
    expect(docReminder).toMatchObject({
      companyId: 'comp_a',
      riderId: 'rider_1',
      type: 'delivery.rider.document_expiring',
      title: 'Aadhaar expiring soon',
      read: false,
      data: expect.objectContaining({ documentId: 'doc_30', thresholdDays: '30', deepLink: '/rider/documents' }),
    });
    expect(docReminder.body).toContain('29 days');
    const subD0 = h.notifications.rows.find((r) => r.notificationId === subscriptionReminderNotificationId('comp_a', 'rider_2', 'rsub_0', 0));
    expect(subD0).toMatchObject({
      type: 'delivery.rider.subscription_expiring',
      title: 'Plan expires today',
      data: expect.objectContaining({ subscriptionId: 'rsub_0', thresholdDays: '0', deepLink: '/rider/subscription' }),
    });
    const expiredNotice = h.notifications.rows.find((r) => r.notificationId === subscriptionExpiredNotificationId('comp_a', 'rider_1', 'rsub_x'));
    expect(expiredNotice).toMatchObject({
      type: 'delivery.rider.subscription_expired',
      title: 'Plan expired',
      data: expect.objectContaining({ subscriptionId: 'rsub_x' }),
    });
    // Rider inbox listing sees their reminder rows.
    expect(await h.service.listRiderNotifications(RIDER_1)).toHaveLength(4);
    expect(await h.service.listRiderNotifications(RIDER_2)).toHaveLength(3);

    // Re-running the sweep is idempotent: no new rows, all duplicates.
    const replay = await service.run({ now: NOW, env: ENV });
    expect(replay).toMatchObject({
      documentsDue: 3,
      documentNotifications: 0,
      documentDuplicates: 3,
      subscriptionsDue: 3,
      subscriptionNotifications: 0,
      subscriptionDuplicates: 3,
      expiredNotifications: 0,
      expiredDuplicates: 1,
      dispatched: 0,
      duplicates: 7,
    });
    expect(h.notifications.rows).toHaveLength(7);
    expect(audits.filter((a) => a.action === 'delivery.rider.reminders.run')).toHaveLength(2);
    expect(JSON.stringify(audits)).not.toContain('9876543210');
  });
});
