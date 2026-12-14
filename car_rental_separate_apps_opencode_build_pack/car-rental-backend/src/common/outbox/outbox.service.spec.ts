import { NotFoundException } from '@nestjs/common';
import { OutboxService } from './outbox.service';

function makeService(events: any, webhooks: any = { find: jest.fn().mockResolvedValue([]), updateOne: jest.fn() }) {
  return new OutboxService(events, webhooks);
}

describe('OutboxService', () => {
  const originalFetch = global.fetch;
  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('claims without incrementing attempts (attempts counts failures only)', async () => {
    const events = { findOneAndUpdate: jest.fn().mockResolvedValue(null) };
    await makeService(events).processBatch(1);
    const update = events.findOneAndUpdate.mock.calls[0][1];
    expect(update.$set.lockedAt).toBeInstanceOf(Date);
    expect(update.$inc).toBeUndefined();
  });

  it('records one failure per delivery attempt with exponential backoff', async () => {
    const event = {
      _id: 'e1',
      eventId: 'evt-1',
      type: 'lead.created',
      companyId: 'comp_test',
      payload: {},
      createdAt: new Date(),
    };
    const events = {
      findOneAndUpdate: jest.fn().mockResolvedValue(event),
      findOne: jest.fn().mockReturnValue({ lean: async () => ({ eventId: 'evt-1', attempts: 0 }) }),
      updateOne: jest.fn().mockResolvedValue({}),
    };
    const webhooks = {
      find: jest.fn().mockReturnValue({
        lean: async () => [{ _id: 'hook1', url: 'https://127.0.0.1:1/hook', secret: 's' }],
      }),
      updateOne: jest.fn().mockResolvedValue({}),
    };
    global.fetch = jest.fn().mockRejectedValue(new Error('ECONNREFUSED')) as any;

    const result = await makeService(events, webhooks).processBatch(1);

    expect(result).toMatchObject({ processed: 1, published: 0, failed: 1 });
    const failureUpdate = events.updateOne.mock.calls.at(-1)![1];
    expect(failureUpdate.$set.status).toBe('failed');
    expect(failureUpdate.$inc).toEqual({ attempts: 1 });
    expect(failureUpdate.$set.deliveryResults[0].ok).toBe(false);
    const availableAt = failureUpdate.$set.availableAt.getTime();
    expect(availableAt).toBeGreaterThan(Date.now() + 1_000);
  });

  it('dead-letters on the 8th failure', async () => {
    const events = {
      findOne: jest.fn().mockReturnValue({ lean: async () => ({ eventId: 'evt-8', attempts: 7 }) }),
      updateOne: jest.fn().mockResolvedValue({}),
    };
    await makeService(events).markFailed('evt-8', 'still failing');
    const update = events.updateOne.mock.calls[0][1];
    expect(update.$set.status).toBe('dead');
    expect(update.$set.deadLetteredAt).toBeInstanceOf(Date);
  });

  it('replays a dead event back to pending with attempts reset', async () => {
    const doc = { _id: 'e1', status: 'pending', attempts: 0 };
    const events = { findOneAndUpdate: jest.fn().mockResolvedValue(doc) };
    await expect(makeService(events).replay('e1', 'comp_test')).resolves.toBe(doc);
    const [filter, update] = events.findOneAndUpdate.mock.calls[0];
    expect(filter).toMatchObject({ _id: 'e1', companyId: 'comp_test' });
    expect(update.$set).toMatchObject({ status: 'pending', attempts: 0 });
  });

  it('replay rejects unknown or cross-company events', async () => {
    const events = { findOneAndUpdate: jest.fn().mockResolvedValue(null) };
    await expect(makeService(events).replay('nope', 'comp_test')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
