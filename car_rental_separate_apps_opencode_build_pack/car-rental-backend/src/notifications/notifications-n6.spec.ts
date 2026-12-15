import { BadRequestException } from '@nestjs/common';
import { NotificationsService } from './notifications.service';

const USER_ID = '507f1f77bcf86cd799439011';
const NOTIFICATION_ID = '507f1f77bcf86cd799439012';

function chain(value: any) {
  const obj: any = {
    sort: () => obj,
    skip: () => obj,
    limit: () => obj,
    select: () => obj,
    lean: async () => value,
  };
  return obj;
}

function makeService(overrides: {
  aggregate?: jest.Mock;
  find?: jest.Mock;
  findOne?: jest.Mock;
  countDocuments?: jest.Mock;
  deleteMany?: jest.Mock;
  rows?: any[];
} = {}) {
  const defaultFind = jest.fn((filter: any) =>
    chain(
      String(filter?.status) === 'failed' || (filter?.status?.$eq === 'failed')
        ? [{ _id: 'failed1', status: 'failed', title: 'Failed' }]
        : overrides.rows || [{ _id: 'n1', title: 'Hello', channel: 'in-app' }],
    ),
  );
  const model: any = {
    find: overrides.find || defaultFind,
    findOne: overrides.findOne || jest.fn(async () => null),
    countDocuments: overrides.countDocuments || jest.fn(async () => 3),
    deleteMany: overrides.deleteMany || jest.fn(async () => ({ deletedCount: 5 })),
    aggregate:
      overrides.aggregate ||
      jest.fn(async (pipeline: any[]) => {
        const group = pipeline.find((stage) => stage.$group)?.$group;
        if (!group) return [];
        if (group._id === '$status') {
          return [
            { _id: 'sent', count: 6 },
            { _id: 'failed', count: 2 },
            { _id: 'pending', count: 1 },
            { _id: 'read', count: 1 },
          ];
        }
        if (group._id === '$channel') {
          return [
            { _id: 'email', total: 5, sent: 4, failed: 1, pending: 0, attempts: 7 },
            { _id: 'in-app', total: 5, sent: 3, failed: 1, pending: 1, attempts: 5 },
          ];
        }
        if (group._id === '$event') {
          return [{ _id: 'booking.confirmed', count: 4, failed: 1 }];
        }
        if (group._id === '$companyId') {
          return [{ _id: 'comp1', total: 12, sent: 8, failed: 3 }];
        }
        if (group._id?.$dateToString) {
          const today = new Date().toISOString().slice(0, 10);
          return [{ _id: today, total: 4, sent: 3, failed: 1 }];
        }
        if (group._id?.$ifNull) {
          return [{ _id: 'booking', count: 4, failed: 1 }];
        }
        return [];
      }),
  };
  const auditLog = { write: jest.fn(async () => undefined) };
  const queueService = { enabled: true, enqueueNotification: jest.fn(async () => undefined) };
  const svc: any = Object.create(NotificationsService.prototype);
  svc.model = model;
  svc.auditLog = auditLog;
  svc.queueService = queueService;
  svc.memoryQueue = [];
  svc.draining = false;
  svc.logger = { log: jest.fn(), warn: jest.fn() };
  return { svc, model, auditLog, queueService };
}

const tenantUser: any = {
  sub: USER_ID,
  companyId: 'comp1',
  allBranches: true,
  branchIds: [],
  permissions: ['notifications.manage'],
};

describe('Notification N6 operations and analytics', () => {
  it('scopes ops delivery lists to the tenant and escapes search filters', async () => {
    const { svc, model } = makeService();
    const result = await svc.opsDeliveries(tenantUser, {
      companyId: 'other-company',
      channel: 'email',
      status: 'failed',
      search: 'a.b*C',
      page: '2',
      limit: '10',
    });
    expect(result.success).toBe(true);
    expect(result.meta).toMatchObject({ page: 2, limit: 10, total: 3 });
    const filter = model.find.mock.calls[0][0];
    expect(filter.companyId).toBe('comp1');
    expect(filter.channel).toBe('email');
    expect(filter.status).toBe('failed');
    expect(filter.$or[0].title.$regex).toBe('a\\.b\\*C');
  });

  it('computes tenant analytics totals, channel success and filled trend days', async () => {
    const { svc } = makeService();
    const result = await svc.opsAnalytics(tenantUser, { days: 14 });
    expect(result.scope).toBe('tenant');
    expect(result.windowDays).toBe(14);
    expect(result.totals).toMatchObject({
      total: 10,
      sent: 7,
      failed: 2,
      pending: 1,
      read: 1,
    });
    expect(result.totals.deliveryRate).toBeCloseTo(77.8, 1);
    expect(result.byChannel[0]).toMatchObject({
      channel: 'email',
      total: 5,
      sent: 4,
      failed: 1,
      successRate: 80,
    });
    expect(result.byCategory[0]).toMatchObject({ category: 'booking', count: 4 });
    expect(result.topEvents[0]).toMatchObject({ event: 'booking.confirmed', count: 4 });
    expect(result.trend).toHaveLength(14);
    const today = result.trend[result.trend.length - 1];
    expect(today).toMatchObject({ total: 4, sent: 3, failed: 1 });
    expect(result.recentFailures[0]._id).toBe('failed1');
    // days are clamped to a sane maximum
    const clamped = await svc.opsAnalytics(tenantUser, { days: 5000 });
    expect(clamped.windowDays).toBe(90);
  });

  it('computes platform-wide analytics with top companies', async () => {
    const { svc, model } = makeService();
    const result = await svc.platformOpsAnalytics({ days: 7 });
    expect(result.scope).toBe('platform');
    expect(result.topCompanies[0]).toMatchObject({ companyId: 'comp1', total: 12 });
    const findFilter = model.find.mock.calls[0][0];
    expect(findFilter.companyId).toBeUndefined();
    expect(findFilter.status).toBe('failed');
  });

  it('retries only failed/pending rows with validation, audit and queue enqueue', async () => {
    const save = jest.fn(async () => undefined);
    const failedDoc: any = {
      _id: NOTIFICATION_ID,
      companyId: 'comp1',
      channel: 'email',
      event: 'booking.confirmed',
      status: 'failed',
      attempts: 5,
      lastError: 'provider 500',
      save,
    };
    const { svc, auditLog, queueService } = makeService({
      findOne: jest.fn(async () => failedDoc),
    });
    await expect(svc.retry('not-an-object-id', 'comp1')).resolves.toBeNull();
    const retried = await svc.retry(NOTIFICATION_ID, 'comp1', USER_ID);
    expect(retried.status).toBe('pending');
    expect(retried.attempts).toBe(0);
    expect(retried.lastError).toBeUndefined();
    expect(save).toHaveBeenCalled();
    expect(queueService.enqueueNotification).toHaveBeenCalledWith(NOTIFICATION_ID);
    expect(auditLog.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'notification.retried',
        entity: 'notification',
        entityId: NOTIFICATION_ID,
        before: { status: 'failed', attempts: 5, lastError: 'provider 500' },
      }),
    );

    const sentDoc: any = { _id: NOTIFICATION_ID, status: 'sent', attempts: 1 };
    const second = makeService({ findOne: jest.fn(async () => sentDoc) });
    await expect(second.svc.retry(NOTIFICATION_ID, 'comp1', USER_ID)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('prunes only old non-pending rows and records an audit row', async () => {
    const { svc, model, auditLog } = makeService();
    const result = await svc.pruneOldNotifications(30, {
      companyId: 'comp1',
      userId: USER_ID,
    });
    expect(result).toMatchObject({ deleted: 5, retentionDays: 30 });
    const filter = model.deleteMany.mock.calls[0][0];
    expect(filter.status).toEqual({ $in: ['sent', 'failed', 'read'] });
    expect(filter.createdAt.$lt).toBeInstanceOf(Date);
    expect(auditLog.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'notification.retention_pruned',
        after: expect.objectContaining({ deleted: 5, retentionDays: 30 }),
      }),
    );
    const clamped = await svc.pruneOldNotifications(9999);
    expect(clamped.retentionDays).toBe(365);
  });
});
