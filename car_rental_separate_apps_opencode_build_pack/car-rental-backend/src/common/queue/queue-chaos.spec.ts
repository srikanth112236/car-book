import { QueueService } from './queue.service';
import { MAINTENANCE_JOBS } from '../scheduler/maintenance-jobs';

function service(overrides: Record<string, any> = {}) {
  const svc: any = Object.create(QueueService.prototype);
  svc.logger = { log: jest.fn(), warn: jest.fn(), error: jest.fn() };
  svc.lastError = null;
  svc.enabled = false;
  svc.queue = null;
  svc.worker = null;
  svc.schedulerParity = null;
  Object.assign(svc, overrides);
  return svc;
}

describe('queue resilience + scheduler parity', () => {
  it('detects a missing BullMQ scheduler', async () => {
    const svc = service({
      enabled: true,
      queue: {
        getJobSchedulers: jest.fn().mockResolvedValue([{ name: 'outbox' }]),
      },
    });
    const parity = await svc.verifySchedulerParity();
    expect(parity.registered).toEqual(['outbox']);
    expect(parity.missing).toContain('asset-reconcile');
    expect(parity.missing).not.toContain('outbox');
    expect(svc.getSchedulerParity()).toBe(parity);
  });

  it('reports full parity when every registry job is registered', async () => {
    const svc = service({
      enabled: true,
      queue: {
        getJobSchedulers: jest
          .fn()
          .mockResolvedValue(MAINTENANCE_JOBS.map((job) => ({ name: job.name }))),
      },
    });
    const parity = await svc.verifySchedulerParity();
    expect(parity.missing).toEqual([]);
  });

  it('degrades to the in-process scheduler when Redis is not ready', async () => {
    const previous = process.env.BULLMQ_ENABLED;
    process.env.BULLMQ_ENABLED = 'true';
    try {
      const svc = service({
        redis: { ready: false },
      });
      await svc.onModuleInit();
      expect(svc.enabled).toBe(false);
      expect(svc.lastError).toBe('Redis is not ready');
    } finally {
      if (previous === undefined) delete process.env.BULLMQ_ENABLED;
      else process.env.BULLMQ_ENABLED = previous;
    }
  });

  it('reports workerRunning=false when the queue is disabled', async () => {
    const svc = service({
      enabled: false,
      redis: { ready: false },
      queue: null,
    });
    const status = await svc.status();
    expect(status.enabled).toBe(false);
    expect(status.workerRunning).toBe(false);
    expect(status.parity).toBeNull();
  });

  it('uses a deterministic notification job id so retries dedupe', async () => {
    const getJob = jest.fn().mockResolvedValue(null);
    const add = jest.fn().mockResolvedValue({});
    const svc = service({
      enabled: true,
      queue: { getJob, add },
    });
    await svc.enqueueNotification('notif1');
    expect(add.mock.calls[0][2].jobId).toBe('notification-notif1');
    expect(add.mock.calls[0][2].attempts).toBe(5);
  });
});
