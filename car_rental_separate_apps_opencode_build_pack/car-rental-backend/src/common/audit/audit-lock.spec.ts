import { withAuditCompanyLock } from './audit-lock';

function fakeConnection() {
  let lock: any = null;
  let active = 0;
  let maxConcurrent = 0;
  const events: string[] = [];
  const locks = {
    createIndex: jest.fn(async () => undefined),
    findOneAndUpdate: jest.fn(async (filter: any, update: any) => {
      const now = new Date();
      const expired = !lock?.lockedUntil || new Date(lock.lockedUntil).getTime() < now.getTime();
      if (!lock || expired) {
        lock = { _id: 'lock1', ...update.$set };
        return lock;
      }
      if (lock.companyId !== filter.companyId) return null;
      return null;
    }),
    updateOne: jest.fn(async (filter: any, update: any) => {
      if (lock && lock.companyId === filter.companyId && lock.owner === filter.owner) {
        if (update.$unset) {
          delete lock.lockedUntil;
          delete lock.owner;
        }
        return { modifiedCount: 1 };
      }
      return { modifiedCount: 0 };
    }),
  };
  const db = { collection: (name: string) => (name === 'audit_write_locks' ? locks : null) };
  return {
    connection: { db },
    events,
    get maxConcurrent() {
      return maxConcurrent;
    },
    work: (name: string) => async () => {
      active += 1;
      maxConcurrent = Math.max(maxConcurrent, active);
      events.push(`start:${name}`);
      await new Promise((resolve) => setTimeout(resolve, 35));
      events.push(`end:${name}`);
      active -= 1;
      return name;
    },
  };
}

describe('audit distributed company lock', () => {
  it('serializes concurrent appends across instances and releases the lease', async () => {
    const fake = fakeConnection();
    const results = await Promise.all([
      withAuditCompanyLock(fake.connection, 'comp1', fake.work('a')),
      withAuditCompanyLock(fake.connection, 'comp1', fake.work('b')),
      withAuditCompanyLock(fake.connection, 'comp1', fake.work('c')),
    ]);
    expect(results).toEqual(['a', 'b', 'c']);
    expect(fake.maxConcurrent).toBe(1);
    expect(fake.events).toEqual([
      'start:a',
      'end:a',
      'start:b',
      'end:b',
      'start:c',
      'end:c',
    ]);
    // Lock released between entries (same lock doc reused, not left owned).
    const locks = (fake.connection.db as any).collection('audit_write_locks');
    expect(locks.findOneAndUpdate.mock.calls.length).toBeGreaterThanOrEqual(3);
    expect(locks.updateOne).toHaveBeenCalledTimes(3);
  });

  it('runs work directly when no Mongo connection is available', async () => {
    const work = jest.fn(async () => 'ok');
    await expect(withAuditCompanyLock({} as any, 'comp1', work)).resolves.toBe('ok');
    expect(work).toHaveBeenCalledTimes(1);
  });
});
