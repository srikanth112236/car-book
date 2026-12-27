import { BadRequestException } from '@nestjs/common';
import { PushDevicesService } from './push-devices.service';

function makeInMemoryDeviceModel() {
  const rows: any[] = [];
  let seq = 1;
  const matches = (row: any, filter: any) => {
    for (const [k, v] of Object.entries(filter)) {
      if (k === '$or') {
        const anyMatch = (v as any[]).some((sub) => matches(row, sub));
        if (!anyMatch) return false;
        continue;
      }
      if (v && typeof v === 'object' && '$ne' in (v as any)) {
        if (row[k] === (v as any).$ne) return false;
        continue;
      }
      if (v && typeof v === 'object' && '$in' in (v as any)) {
        if (!(v as any).$in.includes(row[k])) return false;
        continue;
      }
      if (row[k] !== v) return false;
    }
    return true;
  };
  const wrapDoc = (row: any) => ({
    ...row,
    async save() {
      const idx = rows.findIndex((r) => r._id === row._id);
      if (idx >= 0) Object.assign(rows[idx], this);
      return this;
    },
  });
  return {
    rows,
    model: {
      findOne: jest.fn(async (filter: any) => {
        const found = rows.find((r) => matches(r, filter));
        return found ? wrapDoc(found) : null;
      }),
      find: jest.fn((filter: any) => {
        const found = rows.filter((r) => matches(r, filter));
        return {
          sort: () => ({
            lean: async () => [...found],
          }),
          lean: async () => [...found],
        };
      }),
      create: jest.fn(async (doc: any) => {
        const created = { ...doc, _id: `pd_${seq++}` };
        rows.push(created);
        return wrapDoc(created);
      }),
      findOneAndUpdate: jest.fn(async (filter: any, update: any, opts: any) => {
        let row = rows.find((r) => matches(r, filter));
        if (!row && opts?.upsert) {
          row = { ...(update?.$setOnInsert || {}), ...(update?.$set || {}), _id: `pd_${seq++}` };
          rows.push(row);
        } else if (row && update?.$set) {
          Object.assign(row, update.$set);
        }
        return row ? wrapDoc(row) : null;
      }),
      deleteOne: jest.fn(async (filter: any) => {
        const idx = rows.findIndex((r) => matches(r, filter));
        if (idx >= 0) rows.splice(idx, 1);
      }),
      updateOne: jest.fn(async (filter: any, update: any) => {
        const row = rows.find((r) => matches(r, filter));
        if (row && update.$set) Object.assign(row, update.$set);
      }),
      updateMany: jest.fn(async (filter: any, update: any) => {
        rows.filter((r) => matches(r, filter)).forEach((r) => {
          if (update.$set) Object.assign(r, update.$set);
        });
      }),
    } as any,
  };
}

describe('PushDevicesService (B0-1)', () => {
  const customer = { companyId: 'comp_1', principalType: 'customer' as const, principalId: 'cust_1' };
  const otherCustomer = { companyId: 'comp_1', principalType: 'customer' as const, principalId: 'cust_2' };

  it('registers and updates the same deviceId idempotently', async () => {
    const store = makeInMemoryDeviceModel();
    const svc = new PushDevicesService(store.model);

    const first = await svc.register(customer, {
      deviceId: 'device_uuid_001',
      platform: 'android',
      pushToken: 'fcm_token_value_1234567890',
    });
    expect(first.created).toBe(true);
    expect(store.rows).toHaveLength(1);

    const second = await svc.register(customer, {
      deviceId: 'device_uuid_001',
      platform: 'android',
      pushToken: 'fcm_token_value_updated_123',
    });
    expect(second.created).toBe(false);
    expect(store.rows).toHaveLength(1);
    expect(store.rows[0].pushToken).toBe('fcm_token_value_updated_123');
  });

  it('reassigns deviceId when another account signs in on the same device', async () => {
    const store = makeInMemoryDeviceModel();
    const svc = new PushDevicesService(store.model);

    await svc.register(customer, {
      deviceId: 'device_shared_01',
      platform: 'android',
      pushToken: 'fcm_token_account_one_123',
    });
    await svc.register(otherCustomer, {
      deviceId: 'device_shared_01',
      platform: 'android',
      pushToken: 'fcm_token_account_two_123',
    });

    expect(store.rows).toHaveLength(1);
    expect(store.rows[0].principalId).toBe('cust_2');
  });

  it('rejects invalid deviceId or short token', async () => {
    const store = makeInMemoryDeviceModel();
    const svc = new PushDevicesService(store.model);

    await expect(
      svc.register(customer, { deviceId: 'bad', platform: 'android', pushToken: 'fcm_token_value_1234567890' }),
    ).rejects.toBeInstanceOf(BadRequestException);

    await expect(
      svc.register(customer, { deviceId: 'device_valid_001', platform: 'ios', pushToken: 'short' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('revokes and marks invalid tokens cleanly', async () => {
    const store = makeInMemoryDeviceModel();
    const svc = new PushDevicesService(store.model);

    const reg = await svc.register(customer, {
      deviceId: 'device_revoke_01',
      platform: 'android',
      pushToken: 'fcm_token_value_1234567890',
    });
    await svc.markInvalid(reg.id, 'UNREGISTERED');
    expect(store.rows[0].status).toBe('invalid');
    expect(store.rows[0].pushToken).toBe('');

    await svc.revokeByDeviceId(customer, 'device_revoke_01');
    expect(store.rows[0].status).toBe('revoked');
  });
});
