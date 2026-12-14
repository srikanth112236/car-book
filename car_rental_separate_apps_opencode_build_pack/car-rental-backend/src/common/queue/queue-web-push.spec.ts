import { QueueService } from './queue.service';

describe('QueueService Web Push worker', () => {
  it('enqueues a web-push-user job when BullMQ is enabled', async () => {
    const add = jest.fn().mockResolvedValue({ id: 'job_1' });
    const service: any = new QueueService({} as any, {} as any);
    service.enabled = true;
    service.queue = { add };

    const queued = await service.enqueueWebPush('comp_test', 'user_1', {
      title: 'Saved handover needs attention',
      body: 'Open WheelHouse to sync.',
      deepLink: '/admin/offline-queue',
    });

    expect(queued).toBe(true);
    expect(add).toHaveBeenCalledWith(
      'web-push-user',
      {
        companyId: 'comp_test',
        userId: 'user_1',
        payload: expect.objectContaining({
          title: 'Saved handover needs attention',
          deepLink: '/admin/offline-queue',
        }),
      },
      expect.objectContaining({ attempts: 3 }),
    );
  });

  it('dispatches the job to the Web Push service', async () => {
    const sendToUser = jest.fn().mockResolvedValue({ enabled: true, sent: 1, pruned: 0, failed: 0 });
    const moduleRef = { get: jest.fn().mockReturnValue({ sendToUser }) };
    const service: any = new QueueService({} as any, moduleRef as any);

    const result = await service.process({
      name: 'web-push-user',
      data: {
        companyId: 'comp_test',
        userId: 'user_1',
        payload: { title: 'Test', body: 'Body' },
      },
    });

    expect(sendToUser).toHaveBeenCalledWith('comp_test', 'user_1', {
      title: 'Test',
      body: 'Body',
    });
    expect(result).toMatchObject({ sent: 1 });
  });
});
