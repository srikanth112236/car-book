import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { RidePreferencesService } from './ride-preferences.service';
import { RIDE_PREFERENCES_DISCLOSURE } from './ride-preferences.rules';
import { createInMemoryModel } from '../rides/ride-test.models';

const NOW = new Date('2026-12-21T07:00:00.000Z');
const CUSTOMER = { companyId: 'comp_a', customerId: 'cust_1' } as any;
const OTHER_CUSTOMER = { companyId: 'comp_a', customerId: 'cust_2' } as any;
const OTHER_TENANT = { companyId: 'comp_b', customerId: 'cust_1' } as any;

function buildHarness() {
  const preferences = createInMemoryModel({
    name: 'ride_customer_preferences',
    unique: [{ fields: ['companyId', 'customerId'] }],
  });
  const audit = { write: jest.fn(async () => undefined) };
  const service = new RidePreferencesService(preferences.model, audit as any);
  return { service, preferences, audit };
}

describe('RidePreferencesService minimal preference profile (Phase 6.5)', () => {
  it('returns default preferences with stored-for-later disclosure and persists updates/upserts', async () => {
    const h = buildHarness();
    expect(await h.service.getPreferences(CUSTOMER)).toEqual({
      quietRide: false,
      acPreferred: false,
      extraLuggage: false,
      tags: [],
      disclosure: RIDE_PREFERENCES_DISCLOSURE,
    });

    const updated = await h.service.updatePreferences(
      CUSTOMER,
      { tags: ['quiet', 'ac'] },
      { now: NOW },
    );
    expect(updated).toMatchObject({
      quietRide: true,
      acPreferred: true,
      extraLuggage: false,
      tags: ['quiet', 'ac'],
      disclosure: RIDE_PREFERENCES_DISCLOSURE,
      updatedAt: expect.any(String),
    });
    expect(h.preferences.rows).toHaveLength(1);
    expect(h.preferences.rows[0]).toMatchObject({
      companyId: 'comp_a',
      customerId: 'cust_1',
      quietRide: true,
      acPreferred: true,
      extraLuggage: false,
      tags: ['quiet', 'ac'],
      updatedBy: 'cust_1',
    });
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'rides.preferences.updated',
        entity: 'rides.customer_preferences',
        entityId: 'cust_1',
        after: expect.objectContaining({
          quietRide: true,
          acPreferred: true,
          extraLuggage: false,
          tags: ['quiet', 'ac'],
          appliedToMatching: false,
        }),
      }),
    );

    const partial = await h.service.updatePreferences(
      CUSTOMER,
      { extraLuggage: true },
      { now: new Date(NOW.getTime() + 5000) },
    );
    expect(partial).toMatchObject({
      quietRide: true,
      acPreferred: true,
      extraLuggage: true,
      tags: ['quiet', 'ac', 'extra_luggage'],
    });
    expect(h.preferences.rows).toHaveLength(1);

    const replaced = await h.service.updatePreferences(
      CUSTOMER,
      { tags: ['ac'], quietRide: false },
      { now: new Date(NOW.getTime() + 10_000) },
    );
    expect(replaced).toMatchObject({
      quietRide: false,
      acPreferred: true,
      extraLuggage: false,
      tags: ['ac'],
    });
    const fetched = await h.service.getPreferences(CUSTOMER);
    expect(fetched).toMatchObject({
      quietRide: false,
      acPreferred: true,
      extraLuggage: false,
      tags: ['ac'],
    });

    // Preferences are per customer/tenant and stored only; other principals stay default.
    expect(await h.service.getPreferences(OTHER_CUSTOMER)).toMatchObject({
      quietRide: false,
      acPreferred: false,
      extraLuggage: false,
      tags: [],
    });
    expect(await h.service.getPreferences(OTHER_TENANT)).toMatchObject({
      quietRide: false,
      acPreferred: false,
      extraLuggage: false,
      tags: [],
    });
  });

  it('validates updates and rejects incomplete identities', async () => {
    const h = buildHarness();
    await expect(h.service.updatePreferences(CUSTOMER, {})).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      h.service.updatePreferences(CUSTOMER, { quietRide: 'yes' as any }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      h.service.updatePreferences(CUSTOMER, { tags: ['smoking'] }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      h.service.updatePreferences(CUSTOMER, { tags: ['quiet', 'ac', 'extra_luggage', 'quiet'] }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(h.service.getPreferences({ companyId: '', customerId: '' } as any)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(h.preferences.rows).toHaveLength(0);
  });
});
