import {
  buildCombinedFareBreakdown,
  buildCombinedOfferSnapshot,
  buildCombinedSteps,
  combinedVehicleParcelCapacityKg,
  evaluateCombinedStatus,
  resolveCombinedMaxParcelWeightKg,
  validateCombinedParcelForVehicle,
} from './ride-combined.rules';

describe('ride combined Ride + Parcel rules (P2.2)', () => {
  it('enforces vehicle boot capacity, cold-chain rejection and normalized parcel snapshot', () => {
    const suv = validateCombinedParcelForVehicle({
      vehicleClass: 'CAB_SUV',
      parcel: { category: 'medium_parcel', weightKg: 18, description: 'Demo box', fragile: true },
      env: {},
    });
    expect(suv).toMatchObject({
      capacityKg: 35,
      deliveryVehicleClass: '3W',
      parcel: {
        category: 'medium_parcel',
        weightKg: 18,
        description: 'Demo box',
        fragile: true,
        quantity: 1,
      },
    });
    expect(combinedVehicleParcelCapacityKg('CAB_MINI')).toBe(12);
    expect(combinedVehicleParcelCapacityKg('BIKE')).toBeNull();
    expect(resolveCombinedMaxParcelWeightKg({ RIDE_COMBINED_MAX_PARCEL_WEIGHT_KG: '99' })).toBe(50);

    const err = (fn: () => unknown) => {
      try {
        fn();
        return null;
      } catch (error: any) {
        return error?.getResponse?.();
      }
    };
    expect(
      err(() =>
        validateCombinedParcelForVehicle({
          vehicleClass: 'BIKE',
          parcel: { weightKg: 2 },
          env: {},
        }),
      ),
    ).toMatchObject({ code: 'RIDE_COMBINED_VEHICLE_NOT_ELIGIBLE' });
    expect(
      err(() =>
        validateCombinedParcelForVehicle({
          vehicleClass: 'CAB_ECONOMY',
          parcel: { weightKg: 12 },
          env: {},
        }),
      ),
    ).toMatchObject({ code: 'RIDE_COMBINED_PARCEL_TOO_HEAVY', capacityKg: 10 });
    expect(
      err(() =>
        validateCombinedParcelForVehicle({
          vehicleClass: 'CAB_SUV',
          parcel: { weightKg: 3, category: 'cold_chain' },
          env: {},
        }),
      ),
    ).toMatchObject({ code: 'RIDE_COMBINED_VEHICLE_NOT_ELIGIBLE' });
    expect(
      err(() =>
        validateCombinedParcelForVehicle({
          vehicleClass: 'CAB_SUV',
          parcel: { weightKg: 0 },
          env: {},
        }),
      ),
    ).toMatchObject({ code: 'RIDE_COMBINED_INVALID' });
    expect(
      err(() =>
        validateCombinedParcelForVehicle({
          vehicleClass: 'CAB_SUV',
          parcel: { weightKg: 3, prohibitedAttestation: false },
          env: {},
        }),
      ),
    ).toMatchObject({ code: 'RIDE_COMBINED_INVALID' });
  });

  it('computes additive combined fare breakdown from both locked legs', () => {
    const breakdown = buildCombinedFareBreakdown({
      ridePayablePaise: 18500,
      fareBeforeDiscountPaise: 20000,
      rideDiscountPaise: 1500,
      parcelTotalPaise: 13924,
    });
    expect(breakdown).toMatchObject({
      currency: 'INR',
      ridePayablePaise: 18500,
      fareBeforeDiscountPaise: 20000,
      rideDiscountPaise: 1500,
      parcelTotalPaise: 13924,
      combinedTotalPaise: 32424,
      pricingRule: 'additive_locked_legs',
    });
  });

  it('completes only when both legs are verified and derives partial/ordered states', () => {
    expect(evaluateCombinedStatus({ rideStatus: 'completed', jobStatus: 'delivered' })).toBe(
      'completed',
    );
    expect(evaluateCombinedStatus({ rideStatus: 'completed', jobStatus: 'in_transit' })).toBe(
      'ride_completed_waiting_parcel',
    );
    expect(evaluateCombinedStatus({ rideStatus: 'in_progress', jobStatus: 'rider_assigned' })).toBe(
      'in_progress',
    );
    expect(evaluateCombinedStatus({ rideStatus: 'payment_pending', jobStatus: 'in_transit' })).toBe(
      'in_progress',
    );
    expect(evaluateCombinedStatus({ rideStatus: 'driver_assigned', jobStatus: 'rider_assigned' })).toBe(
      'assigned',
    );
    expect(evaluateCombinedStatus({ rideStatus: 'searching_driver', jobStatus: 'searching_rider' })).toBe(
      'searching_captain',
    );
    // Partial failure policies.
    expect(evaluateCombinedStatus({ rideStatus: 'completed', jobStatus: 'failed' })).toBe(
      'partially_completed',
    );
    expect(evaluateCombinedStatus({ rideStatus: 'completed', jobStatus: 'rto_completed' })).toBe(
      'partially_completed',
    );
    expect(evaluateCombinedStatus({ rideStatus: 'cancelled_by_customer', jobStatus: 'delivered' })).toBe(
      'partially_completed',
    );
    // Parcel continues standalone if ride is cancelled after parcel pickup.
    expect(evaluateCombinedStatus({ rideStatus: 'cancelled_by_customer', jobStatus: 'in_transit' })).toBe(
      'parcel_only_in_progress',
    );
    expect(evaluateCombinedStatus({ rideStatus: 'cancelled_by_customer', jobStatus: 'cancelled_by_customer' })).toBe(
      'cancelled',
    );
  });

  it('orders the sequential stops: ride pickup -> parcel pickup -> ride drop -> parcel delivery', () => {
    const steps = buildCombinedSteps({
      rideStatus: 'searching_driver',
      jobStatus: 'searching_rider',
    });
    expect(steps.map((step) => step.key)).toEqual([
      'ride_pickup',
      'parcel_pickup',
      'ride_drop',
      'parcel_delivery',
    ]);
    expect(steps[0].status).toBe('active');
    expect(steps[1].status).toBe('pending');

    const inProgress = buildCombinedSteps({
      rideStatus: 'in_progress',
      jobStatus: 'rider_assigned',
      startedAt: '2026-12-23T07:00:00.000Z',
    });
    expect(inProgress[0].status).toBe('completed');
    expect(inProgress[1].status).toBe('active');

    const parcelPicked = buildCombinedSteps({
      rideStatus: 'arrived_drop',
      jobStatus: 'in_transit',
      startedAt: '2026-12-23T07:00:00.000Z',
    });
    expect(parcelPicked[1].status).toBe('completed');
    expect(parcelPicked[2].status).toBe('active');

    const rideDone = buildCombinedSteps({
      rideStatus: 'completed',
      jobStatus: 'in_transit',
      completedAt: '2026-12-23T07:30:00.000Z',
    });
    expect(rideDone[2].status).toBe('completed');
    expect(rideDone[3].status).toBe('active');

    const done = buildCombinedSteps({ rideStatus: 'completed', jobStatus: 'delivered' });
    expect(done.every((step) => step.status === 'completed')).toBe(true);
  });

  it('builds combined offer snapshot with both payout previews and sequence', () => {
    const snapshot = buildCombinedOfferSnapshot({
      combinedId: 'rcb_1',
      jobId: 'job_1',
      rideId: 'rd_1',
      parcel: { category: 'small_parcel', weightKg: 3, description: 'Books' },
      pricingSnapshot: { payoutPreview: 68.5 },
      rideNetEarningsPaise: 15000,
      dropAreaLabel: 'Banjara Hills',
    });
    expect(snapshot).toMatchObject({
      combinedId: 'rcb_1',
      jobId: 'job_1',
      kind: 'ride_plus_parcel',
      parcel: { category: 'small_parcel', weightKg: 3, description: 'Books', dropAreaLabel: 'Banjara Hills' },
      payout: {
        rideNetEarningsPaise: 15000,
        parcelPayoutPreviewPaise: 6850,
        combinedPayoutPreviewPaise: 21850,
      },
    });
    expect(snapshot.sequence.map((s: any) => s.key)).toEqual([
      'ride_pickup',
      'parcel_pickup',
      'ride_drop',
      'parcel_delivery',
    ]);
    expect(snapshot.policy).toMatchObject({ completionRule: 'both_legs_verified' });
  });
});
