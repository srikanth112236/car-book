import {
  computeUsageSettlement,
  evaluateVehicleFit,
  opsProfile,
  resolveHandoverMeter,
} from './asset-class-operations';

describe('asset class operations', () => {
  describe('operational profiles', () => {
    it('uses engine hours for site equipment and odometer for road vehicles', () => {
      expect(opsProfile('jcb').meterType).toBe('hours');
      expect(opsProfile('crane').meterType).toBe('hours');
      expect(opsProfile('equipment').meterType).toBe('hours');
      expect(opsProfile('car').meterType).toBe('km');
      expect(opsProfile('bus').siteRequired).toBe(false);
      expect(opsProfile('bus').manifestRequired).toBe(true);
    });
  });

  describe('vehicle fit', () => {
    const busVehicle = (seats: number) => ({
      assetClass: 'bus',
      attrs: { seats },
      seats,
    });

    it('blocks a vehicle from another asset class', () => {
      const result = evaluateVehicleFit(
        { assetClass: 'bus', trip: { pickup: 'A', drop: 'B' } },
        { assetClass: 'car', attrs: { seats: 4 } },
      );
      expect(result.allowed).toBe(false);
      expect(result.reasons.join(' ')).toContain('Selected vehicle is a car');
    });

    it('blocks a bus manifest larger than the vehicle seats', () => {
      const booking = {
        assetClass: 'bus',
        trip: { pickup: 'A', drop: 'B', passengers: 12 },
        manifest: Array.from({ length: 12 }, (_, i) => ({ name: `P${i + 1}` })),
      };
      const blocked = evaluateVehicleFit(booking, busVehicle(10));
      expect(blocked.allowed).toBe(false);
      expect(blocked.reasons.join(' ')).toMatch(/cannot carry 12 passenger/);
      expect(blocked.reasons.join(' ')).toMatch(/manifest \(12\) exceeds vehicle seats \(10\)/);

      const ok = evaluateVehicleFit(
        { ...booking, trip: { pickup: 'A', drop: 'B', passengers: 2 }, manifest: [{ name: 'P1' }, { name: 'P2' }] },
        busVehicle(10),
      );
      expect(ok.allowed).toBe(true);
    });

    it('blocks truck loads over tonnage or payload', () => {
      const truck = { assetClass: 'truck', attrs: { tonnage: 5, payloadKg: 4500 } };
      const heavy = { assetClass: 'truck', loadDetails: { weightT: 7 } };
      const light = { assetClass: 'truck', loadDetails: { weightKg: 3200 } };
      expect(evaluateVehicleFit(heavy, truck).allowed).toBe(false);
      expect(evaluateVehicleFit(light, truck).allowed).toBe(true);
      const payload = evaluateVehicleFit({ assetClass: 'truck', loadDetails: { weightT: 4.8 } }, truck);
      expect(payload.allowed).toBe(false);
    });

    it('blocks crane lifts over lifting capacity and requires a site', () => {
      const crane = { assetClass: 'crane', attrs: { liftingCapacityT: 25 } };
      const lift = {
        assetClass: 'crane',
        projectSiteId: 'site-1',
        loadDetails: { weightT: 30 },
      };
      const blocked = evaluateVehicleFit(lift, crane);
      expect(blocked.allowed).toBe(false);
      expect(blocked.reasons.join(' ')).toContain('lifting capacity (25 T)');

      const noSite = evaluateVehicleFit({ assetClass: 'crane', loadDetails: { weightT: 10 } }, crane);
      expect(noSite.reasons.join(' ')).toContain('Project site is required');
    });
  });

  describe('handover meters', () => {
    it('accepts engine-hour readings for hourly equipment and rejects wrong units', () => {
      const ok = resolveHandoverMeter({
        meterType: 'hours',
        handoverType: 'pickup',
        meterReading: 1250,
        meterUnit: 'hours',
        vehicleReading: 1200,
      });
      expect(ok.error).toBeUndefined();
      expect(ok.reading).toBe(1250);
      expect(ok.odometer).toBeUndefined();

      const wrongUnit = resolveHandoverMeter({
        meterType: 'hours',
        handoverType: 'pickup',
        meterReading: 1250,
        meterUnit: 'km',
      });
      expect(wrongUnit.error).toContain('metered in engine hours');
    });

    it('rejects pickup rollback and return rollback', () => {
      const pickup = resolveHandoverMeter({
        meterType: 'km',
        handoverType: 'pickup',
        meterReading: 100,
        vehicleReading: 500,
      });
      expect(pickup.error).toContain("cannot be lower than the vehicle's recorded");

      const ret = resolveHandoverMeter({
        meterType: 'hours',
        handoverType: 'return',
        meterReading: 100,
        pickupReading: 120,
      });
      expect(ret.error).toContain('cannot be lower than the starting engine hours');
    });
  });

  describe('usage settlement', () => {
    it('prices excess km against package included km', () => {
      const settlement = computeUsageSettlement({
        meterType: 'km',
        startReading: 1000,
        endReading: 1120,
        usageTerms: {
          source: 'package',
          includedKm: 100,
          extraKmRate: 12,
        },
        now: new Date('2026-12-15T00:00:00Z'),
      });
      expect(settlement).toMatchObject({
        usedUnits: 120,
        includedUnits: 100,
        extraUnits: 20,
        extraRate: 12,
        extraAmount: 240,
        status: 'pending_review',
      });
    });

    it('records engine-hour usage without inventing a charge when there are no terms', () => {
      const settlement = computeUsageSettlement({
        meterType: 'hours',
        startReading: 100,
        endReading: 106.5,
        usageTerms: { source: 'rate_card', unit: 'day', includedUnits: 8 },
      });
      expect(settlement).toMatchObject({
        usedUnits: 6.5,
        includedUnits: null,
        extraUnits: 0,
        extraAmount: 0,
        status: 'settled',
      });
    });

    it('uses hour allowance and overtime rate for hourly equipment', () => {
      const settlement = computeUsageSettlement({
        meterType: 'hours',
        startReading: 100,
        endReading: 112,
        usageTerms: { source: 'rate_card', unit: 'hour', includedUnits: 8, extraHourRate: 900 },
      });
      expect(settlement?.extraUnits).toBe(4);
      expect(settlement?.extraAmount).toBe(3600);
    });

    it('returns null for missing or reversed readings', () => {
      expect(
        computeUsageSettlement({ meterType: 'km', startReading: 100, endReading: 90 }),
      ).toBeNull();
      expect(
        computeUsageSettlement({ meterType: 'km', startReading: null, endReading: 90 }),
      ).toBeNull();
    });

    it('records usage without inventing an excess when a rate card has no included allowance', () => {
      const settlement = computeUsageSettlement({
        meterType: 'km',
        startReading: 100,
        endReading: 160,
        usageTerms: { source: 'rate_card', unit: 'km', includedUnits: 0, extraKmRate: 15 },
      });
      expect(settlement).toMatchObject({
        usedUnits: 60,
        includedUnits: null,
        extraUnits: 0,
        extraAmount: 0,
        status: 'settled',
      });
    });
  });
});
