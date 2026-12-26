import { createInMemoryModel } from './ride-test.models';
import { RideCreateService } from './ride-create.service';
import { toRideDto } from './ride-view';

const CUSTOMER = { companyId: 'comp_a', customerId: 'cust_1', userId: 'user_1' } as any;

function rideDoc(overrides: Record<string, any> = {}) {
  return {
    rideId: 'rd_1',
    companyId: 'comp_a',
    customerId: 'cust_1',
    zoneId: 'zone_a',
    vehicleClass: 'BIKE',
    paymentMode: 'online',
    status: 'driver_assigned',
    pickup: { lat: 12.97, lng: 77.59 },
    drop: { lat: 12.99, lng: 77.61 },
    fareSnapshot: { totalChargePaise: 6900, fareSubtotalPaise: 6600 },
    assignment: {
      riderId: 'rider_1',
      rider: {
        riderId: 'rider_1',
        displayName: 'Asha Rao',
        vehicleClass: 'BIKE',
        vehicleNumber: 'KA01AB1234',
        rating: 4.9,
      },
    },
    version: 0,
    ...overrides,
  };
}

describe('customer ride view — safe captain identityVerified trust flag (C7.1/C7.2)', () => {
  it('exposes only a boolean identityVerified on driver and never KYC/PII fields', () => {
    const verified = toRideDto(
      rideDoc({
        assignment: {
          riderId: 'rider_1',
          rider: {
            riderId: 'rider_1',
            displayName: 'Asha Rao',
            vehicleClass: 'BIKE',
            vehicleNumber: 'KA01AB1234',
            rating: 4.9,
            identityVerified: true,
          },
        },
      }),
    );
    expect(verified.driver).toMatchObject({
      riderId: 'rider_1',
      displayName: 'Asha Rao',
      identityVerified: true,
    });

    const unverified = toRideDto(rideDoc());
    expect(unverified.driver).toMatchObject({ identityVerified: false });

    const json = JSON.stringify(verified);
    for (const forbidden of [
      'dlNumber',
      'rcNumber',
      'dlMasked',
      'rcMasked',
      'bankOrUpiMasked',
      'dlHash',
      'rcHash',
      'bankOrUpiHash',
      'nameMatchScore',
      'consentPurposes',
      'consentGivenAt',
      'providerRefId',
      'bankDetails',
      'payoutDetails',
    ]) {
      expect(json).not.toContain(forbidden);
    }
  });

  it('hydrates the current Rider.identityVerified boolean in customer get/list ride views', async () => {
    const rides = createInMemoryModel({ name: 'rides' });
    const riders = createInMemoryModel({ name: 'riders' });
    const service = new RideCreateService(
      rides.model as any,
      {} as any,
      {} as any,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      riders.model as any,
    );

    await rides.model.create(rideDoc({ rideId: 'rd_verified' }));
    await rides.model.create(
      rideDoc({
        rideId: 'rd_snapshot_only',
        assignment: {
          riderId: 'rider_snapshot',
          rider: {
            riderId: 'rider_snapshot',
            displayName: 'Ravi Kumar',
            vehicleClass: 'BIKE',
            vehicleNumber: 'KA01XY9876',
            identityVerified: true,
          },
        },
      }),
    );
    await riders.model.create({
      companyId: 'comp_a',
      riderId: 'rider_1',
      identityVerified: true,
      fullName: 'Asha Rao',
      dlMasked: '******1234',
      bankOrUpiMasked: '******9012',
    });
    await riders.model.create({
      companyId: 'comp_a',
      riderId: 'rider_snapshot',
      identityVerified: false,
      fullName: 'Ravi Kumar',
    });

    const detail = await service.getMyRide(CUSTOMER, 'rd_verified');
    expect(detail.driver).toMatchObject({
      riderId: 'rider_1',
      displayName: 'Asha Rao',
      identityVerified: true,
    });
    const detailJson = JSON.stringify(detail);
    for (const raw of ['******1234', '******9012', 'dlMasked', 'bankOrUpiMasked', 'dlHash']) {
      expect(detailJson).not.toContain(raw);
    }

    // Current rider row (false) wins over a stale assignment snapshot (true).
    const stale = await service.getMyRide(CUSTOMER, 'rd_snapshot_only');
    expect(stale.driver).toMatchObject({ riderId: 'rider_snapshot', identityVerified: false });

    const list = await service.listMyRides(CUSTOMER, { page: 1, limit: 10 });
    const byId = Object.fromEntries(list.map((ride: any) => [ride.rideId, ride]));
    expect(byId.rd_verified.driver.identityVerified).toBe(true);
    expect(byId.rd_snapshot_only.driver.identityVerified).toBe(false);
  });
});
