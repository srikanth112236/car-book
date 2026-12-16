import * as crypto from 'crypto';
import { AuditLogService } from './audit-log.service';

function canonical(row: any, previousHash: string | null) {
  return JSON.stringify({
    companyId: row.companyId,
    branchId: row.branchId,
    actorId: row.actorId,
    action: row.action,
    entity: row.entity,
    entityId: row.entityId,
    before: row.before,
    after: row.after,
    at: new Date(row.at).toISOString(),
    previousHash,
  });
}

function buildChain(count: number) {
  const rows: any[] = [];
  let previousHash: string | null = null;
  for (let index = 0; index < count; index += 1) {
    const row: any = {
      _id: String(index),
      companyId: 'comp_test',
      actorId: 'user_1',
      action: `test.action.${index}`,
      entity: 'booking',
      entityId: `booking_${index}`,
      before: { status: 'Confirmed' },
      after: { status: 'Completed' },
      at: new Date(2026, 0, 1, 0, 0, index),
      previousHash,
    };
    row.hash = crypto.createHash('sha256').update(canonical(row, previousHash)).digest('hex');
    previousHash = row.hash;
    rows.push(row);
  }
  return rows;
}

function fakeService(rows: any[]) {
  const model: any = {
    find: () => ({
      sort: () => ({
        limit: () => ({
          lean: async () => rows,
        }),
      }),
    }),
  };
  return new AuditLogService(model, {} as any);
}

describe('Audit chain verification', () => {
  it('accepts a valid chain', async () => {
    const service = fakeService(buildChain(4));
    const result = await service.verifyChain('comp_test', 10);
    expect(result.valid).toBe(true);
    expect(result.checked).toBe(4);
  });

  it('rejects a changed content field', async () => {
    const rows = buildChain(4);
    rows[2].after = { status: 'Cancelled' };
    const service = fakeService(rows);
    const result = await service.verifyChain('comp_test', 10);
    expect(result.valid).toBe(false);
    expect(result.reason).toBe('content-hash');
    expect(result.brokenAt).toBe('2');
  });

  it('rejects a broken previous-hash link', async () => {
    const rows = buildChain(4);
    rows[3].previousHash = 'not-the-previous-hash';
    rows[3].hash = crypto.createHash('sha256').update(canonical(rows[3], rows[3].previousHash)).digest('hex');
    const service = fakeService(rows);
    const result = await service.verifyChain('comp_test', 10);
    expect(result.valid).toBe(false);
    expect(result.reason).toBe('chain-link');
    expect(result.brokenAt).toBe('3');
  });
});

describe('Audit append queue', () => {
  it('serializes concurrent writes across service instances so the chain does not fork', async () => {
    const rows: any[] = [];
    let seq = 0;
    const model: any = {
      findOne: () => {
        let selected: any = null;
        return {
          sort: () => ({
            select: () => ({
              lean: async () => {
                const hashed = rows.filter(
                  (row) => row.companyId === 'comp_queue' && row.hash !== undefined,
                );
                hashed.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || String(b._id).localeCompare(String(a._id)));
                return hashed[0] || null;
              },
            }),
          }),
        };
      },
      create: async (data: any) => {
        await new Promise((resolve) => setTimeout(resolve, 5));
        seq += 1;
        const row = {
          ...data,
          _id: String(seq),
          createdAt: new Date(Date.now() + seq),
        };
        rows.push(row);
        return row;
      },
      findById: (id: string) => ({
        lean: async () => rows.find((row) => row._id === id) || null,
      }),
      updateOne: async (filter: any, update: any) => {
        const row = rows.find((item) => item._id === filter._id);
        if (row) Object.assign(row, update.$set);
      },
    };
    const serviceA = new AuditLogService(model, {} as any);
    const serviceB = new AuditLogService(model, {} as any);
    const entry = (action: string) => ({
      companyId: 'comp_queue',
      actorId: 'u1',
      action,
      entity: 'booking',
      after: { status: 'Completed' },
    });
    await Promise.all([
      serviceA.write(entry('a1')),
      serviceB.write(entry('b1')),
      serviceA.write(entry('a2')),
      serviceB.write(entry('b2')),
    ]);

    const ordered = [...rows].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    expect(ordered).toHaveLength(4);
    let previous: string | null = null;
    for (const row of ordered) {
      expect(row.previousHash ?? null).toBe(previous);
      previous = row.hash;
    }
  });
});
