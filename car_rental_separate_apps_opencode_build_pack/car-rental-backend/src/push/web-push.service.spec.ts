jest.mock('web-push', () => ({
  __esModule: true,
  default: {
    setVapidDetails: jest.fn(),
    sendNotification: jest.fn(),
  },
}));

import webpush from 'web-push';
import { WebPushService } from './web-push.service';

const mockedWebPush = webpush as unknown as {
  setVapidDetails: jest.Mock;
  sendNotification: jest.Mock;
};

function makeService(rows: any[] = []) {
  const model: any = {
    countDocuments: jest.fn().mockResolvedValue(rows.length),
    findOneAndUpdate: jest.fn().mockResolvedValue({ _id: 'sub_1' }),
    deleteOne: jest.fn().mockResolvedValue({ deletedCount: 1 }),
    find: jest.fn().mockResolvedValue(rows),
  };
  const service = new WebPushService(model);
  service.onModuleInit();
  return { service, model };
}

const user: any = { sub: 'user_1', companyId: 'comp_test' };

describe('WebPushService', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env.WEB_PUSH_VAPID_PUBLIC_KEY = 'public-key';
    process.env.WEB_PUSH_VAPID_PRIVATE_KEY = 'private-key';
    process.env.WEB_PUSH_VAPID_SUBJECT = 'mailto:test@example.com';
    mockedWebPush.setVapidDetails.mockReset();
    mockedWebPush.sendNotification.mockReset();
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('reports its public key only when VAPID keys are configured', async () => {
    const { service } = makeService([]);
    await expect(service.configFor(user)).resolves.toEqual({
      enabled: true,
      publicKey: 'public-key',
      subscribed: false,
    });
  });

  it('stores a validated subscription for the signed-in user', async () => {
    const { service, model } = makeService([]);
    await service.subscribe(user, {
      endpoint: 'https://push.example.com/subscription/1',
      keys: { p256dh: 'p256dh-key', auth: 'auth-key' },
      userAgent: 'test-agent',
    });
    expect(model.findOneAndUpdate).toHaveBeenCalledWith(
      { endpoint: 'https://push.example.com/subscription/1' },
      expect.objectContaining({
        $set: expect.objectContaining({
          companyId: 'comp_test',
          userId: 'user_1',
          status: 'active',
        }),
      }),
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );
  });

  it('rejects non-HTTPS endpoints', async () => {
    const { service } = makeService([]);
    await expect(
      service.subscribe(user, {
        endpoint: 'http://localhost/push',
        keys: { p256dh: 'p256dh-key', auth: 'auth-key' },
      }),
    ).rejects.toThrow('HTTPS');
  });

  it('prunes a subscription the push service reports as gone', async () => {
    const row: any = {
      endpoint: 'https://push.example.com/old',
      keys: { p256dh: 'p', auth: 'a' },
      status: 'active',
      failureCount: 0,
      save: jest.fn().mockResolvedValue(undefined),
    };
    mockedWebPush.sendNotification.mockRejectedValue({ statusCode: 410, message: 'Gone' });
    const { service } = makeService([row]);
    const result = await service.sendToUser('comp_test', 'user_1', {
      title: 'Saved handover needs attention',
      body: 'Open Kwiqdo to sync.',
      deepLink: '/admin/offline-queue',
    });
    expect(result.pruned).toBe(1);
    expect(row.status).toBe('disabled');
  });

  it('sends JSON with an absolute path the service worker can open', async () => {
    const row: any = {
      endpoint: 'https://push.example.com/active',
      keys: { p256dh: 'p', auth: 'a' },
      status: 'active',
      failureCount: 0,
      save: jest.fn().mockResolvedValue(undefined),
    };
    mockedWebPush.sendNotification.mockResolvedValue({});
    const { service } = makeService([row]);
    const result = await service.sendToUser('comp_test', 'user_1', {
      title: 'Approval overdue',
      deepLink: '/admin/approvals',
      event: 'approval.overdue',
    });
    expect(result.sent).toBe(1);
    const payload = JSON.parse(String(mockedWebPush.sendNotification.mock.calls[0][1]));
    expect(payload.deepLink).toBe('/admin/approvals');
    expect(payload.title).toBe('Approval overdue');
  });

  it('broadcasts critical ops alerts to all active company subscriptions', async () => {
    const row: any = {
      endpoint: 'https://push.example.com/ops',
      keys: { p256dh: 'p', auth: 'a' },
      status: 'active',
      failureCount: 0,
      save: jest.fn().mockResolvedValue(undefined),
    };
    mockedWebPush.sendNotification.mockResolvedValue({});
    const { service, model } = makeService([row]);
    const result = await service.sendToCompany('comp_test', {
      title: 'SOS alert',
      body: 'Ride needs immediate ops attention.',
      deepLink: '/admin/rides/sos',
      event: 'rides.safety.sos_raised',
    });
    expect(model.find).toHaveBeenCalledWith({ companyId: 'comp_test', status: 'active' });
    expect(result.sent).toBe(1);
    const payload = JSON.parse(String(mockedWebPush.sendNotification.mock.calls[0][1]));
    expect(payload.deepLink).toBe('/admin/rides/sos');
    expect(payload.event).toBe('rides.safety.sos_raised');
  });
});
