import { BadRequestException } from '@nestjs/common';
import {
  RIDE_ZONE_DEFAULT_CANCELLATION_POLICY,
  RIDE_ZONE_DEFAULT_COMMISSION_RULE_REF,
  RIDE_ZONE_DEFAULT_MAX_ROAD_KM,
  RIDE_ZONE_DEFAULT_SCHEDULE,
  RIDE_ZONE_DEFAULT_SUPPLY_THRESHOLDS,
  findServiceableRideZone,
  haversineKm,
  resolveRideZoneForLocations,
  normalizeRideZoneCancellationPolicy,
  normalizeRideZoneClasses,
  normalizeRideZoneCommissionRuleRef,
  normalizeRideZoneMaxRoadKm,
  normalizeRideZonePaymentMethods,
  normalizeRideZonePermitFlags,
  normalizeRideZonePincodes,
  normalizeRideZonePolygon,
  normalizeRideZoneSchedule,
  normalizeRideZoneSupplyThresholds,
  normalizeRideZoneTier,
  rideZonesOverlap,
  zoneCoversLocation,
} from './ride-zone.rules';

const square = {
  type: 'Polygon',
  coordinates: [
    [
      [78.38, 17.4],
      [78.5, 17.4],
      [78.5, 17.5],
      [78.38, 17.5],
      [78.38, 17.4],
    ],
  ],
};

describe('local rides zone rules (Phase 1.1)', () => {
  it('normalizes tier, pincodes and polygon boundary', () => {
    expect(normalizeRideZoneTier('TIER_2')).toBe('tier_2');
    expect(() => normalizeRideZoneTier('tier_9')).toThrow(BadRequestException);
    expect(normalizeRideZonePincodes(['500081', '500032', '500081'])).toEqual(['500032', '500081']);
    expect(() => normalizeRideZonePincodes([])).toThrow(BadRequestException);
    expect(() => normalizeRideZonePincodes(['012345'])).toThrow(BadRequestException);
    const polygon = normalizeRideZonePolygon(square);
    expect(polygon?.polygonGeoJson).toMatchObject({ type: 'Polygon' });
    expect(polygon?.bbox).toEqual({ minLng: 78.38, minLat: 17.4, maxLng: 78.5, maxLat: 17.5 });
    expect(normalizeRideZonePolygon(undefined)).toBeNull();
    expect(() => normalizeRideZonePolygon({ type: 'Point', coordinates: [78.4, 17.4] })).toThrow(BadRequestException);
  });

  it('normalizes vehicle classes, payment methods, distance cap and commission rule ref', () => {
    expect(normalizeRideZoneClasses(undefined)).toEqual(['BIKE', 'AUTO']);
    expect(normalizeRideZoneClasses(['cab_mini', 'CAB_MINI', 'AUTO'])).toEqual(['CAB_MINI', 'AUTO']);
    expect(() => normalizeRideZoneClasses([])).toThrow(BadRequestException);
    expect(() => normalizeRideZoneClasses(['TRUCK'])).toThrow(BadRequestException);

    expect(normalizeRideZonePaymentMethods(undefined)).toEqual(['online']);
    expect(normalizeRideZonePaymentMethods(['cash', 'online', 'cash'])).toEqual(['cash', 'online']);
    expect(() => normalizeRideZonePaymentMethods([])).toThrow(BadRequestException);
    expect(() => normalizeRideZonePaymentMethods(['card'])).toThrow(BadRequestException);

    expect(normalizeRideZoneMaxRoadKm(undefined)).toBe(RIDE_ZONE_DEFAULT_MAX_ROAD_KM);
    expect(normalizeRideZoneMaxRoadKm(1)).toBe(1);
    expect(normalizeRideZoneMaxRoadKm(200)).toBe(200);
    expect(() => normalizeRideZoneMaxRoadKm(0)).toThrow(BadRequestException);
    expect(() => normalizeRideZoneMaxRoadKm(201)).toThrow(BadRequestException);

    expect(normalizeRideZoneCommissionRuleRef(undefined)).toBe(RIDE_ZONE_DEFAULT_COMMISSION_RULE_REF);
    expect(normalizeRideZoneCommissionRuleRef('  custom_v2 ')).toBe('custom_v2');
    expect(() => normalizeRideZoneCommissionRuleRef('x'.repeat(121))).toThrow(BadRequestException);
  });

  it('normalizes service hours and support coverage windows', () => {
    expect(normalizeRideZoneSchedule(undefined, 'serviceHours')).toEqual(RIDE_ZONE_DEFAULT_SCHEDULE);
    expect(
      normalizeRideZoneSchedule({ start: '06:00', end: '23:00', timezone: 'Asia/Kolkata' }, 'serviceHours'),
    ).toEqual({ allDay: false, start: '06:00', end: '23:00', timezone: 'Asia/Kolkata' });
    expect(normalizeRideZoneSchedule({ allDay: true }, 'supportCoverageWindow')).toEqual({
      allDay: true,
      start: '00:00',
      end: '23:59',
      timezone: 'Asia/Kolkata',
    });
    expect(() => normalizeRideZoneSchedule({ allDay: false, start: '22:00' }, 'serviceHours')).toThrow(BadRequestException);
    expect(() =>
      normalizeRideZoneSchedule({ allDay: false, start: '09:00', end: '09:00' }, 'serviceHours'),
    ).toThrow(BadRequestException);
    expect(() =>
      normalizeRideZoneSchedule({ allDay: false, start: '25:00', end: '23:00' }, 'serviceHours'),
    ).toThrow(BadRequestException);
    expect(() => normalizeRideZoneSchedule({ start: '08:00', end: '20:00', extra: true }, 'serviceHours')).toThrow(
      BadRequestException,
    );
    expect(() => normalizeRideZoneSchedule({ allDay: true, timezone: '' }, 'serviceHours')).toThrow(BadRequestException);
  });

  it('normalizes permit flags, cancellation policy and supply thresholds', () => {
    expect(normalizeRideZonePermitFlags(undefined)).toEqual({});
    expect(normalizeRideZonePermitFlags({ bikeTaxi: true, auto: false })).toEqual({ bikeTaxi: true, auto: false });
    expect(() => normalizeRideZonePermitFlags({ bikeTaxi: 'yes' })).toThrow(BadRequestException);
    expect(() => normalizeRideZonePermitFlags({ 'bad key': true })).toThrow(BadRequestException);
    expect(() => normalizeRideZonePermitFlags([true])).toThrow(BadRequestException);

    expect(normalizeRideZoneCancellationPolicy(undefined)).toEqual(RIDE_ZONE_DEFAULT_CANCELLATION_POLICY);
    expect(
      normalizeRideZoneCancellationPolicy({
        freeWindowMinutes: 5,
        freeIfDriverNotMovedMinutes: 3,
        customerFeePaise: 2000,
        driverPenaltyPaise: 1500,
        noShowFeePaise: 5000,
      }),
    ).toEqual({
      freeWindowMinutes: 5,
      freeIfDriverNotMovedMinutes: 3,
      customerFeePaise: 2000,
      driverPenaltyPaise: 1500,
      noShowFeePaise: 5000,
      wrongWayWaiverEnabled: true,
      wrongWayHeadingThresholdDegrees: 120,
      wrongWayMinSpeedKmh: 5,
      customerFeeMatrix: {
        afterAssignBeforeArrivalPaise: 2000,
        arrivedPickupNoShowPaise: 5000,
        perVehicleClass: {},
      },
      driverPenaltyPolicy: {
        postAcceptCancelPenaltyPaise: 0,
        postAcceptCancelCooldownMinutes: 0,
        noShowPenaltyPaise: 0,
        noShowCooldownMinutes: 0,
        appealWindowHours: 48,
        exemptReasonCodes: [],
      },
    });
    expect(() => normalizeRideZoneCancellationPolicy({ customerFeePaise: -1 })).toThrow(BadRequestException);
    expect(() => normalizeRideZoneCancellationPolicy({ customerFeePaise: 10.5 })).toThrow(BadRequestException);
    expect(() => normalizeRideZoneCancellationPolicy({ unknown: 1 })).toThrow(BadRequestException);

    expect(normalizeRideZoneSupplyThresholds(undefined)).toEqual(RIDE_ZONE_DEFAULT_SUPPLY_THRESHOLDS);
    expect(
      normalizeRideZoneSupplyThresholds({
        minOnlineRiders: 25,
        minVerifiedVehicles: 20,
        minRidersPerPincode: 2,
        minVerifiedVehiclesPerPincode: 3,
      }),
    ).toEqual({
      minOnlineRiders: 25,
      minVerifiedVehicles: 20,
      minRidersPerPincode: 2,
      minVerifiedVehiclesPerPincode: 3,
    });
    expect(() => normalizeRideZoneSupplyThresholds({ minOnlineRiders: -1 })).toThrow(BadRequestException);
    expect(() => normalizeRideZoneSupplyThresholds({ minOnlineRiders: 1.5 })).toThrow(BadRequestException);
    expect(() => normalizeRideZoneSupplyThresholds({ extra: 1 })).toThrow(BadRequestException);
  });

  it('checks pincode + polygon coverage honestly (cannot verify coords without polygon/pincode)', () => {
    const zone = { zoneId: 'zone_a', pincodes: ['500081', '500032'], polygonGeoJson: square, active: true };
    expect(zoneCoversLocation(zone, { pincode: '500081' })).toBe(true);
    expect(zoneCoversLocation(zone, { pincode: '500001' })).toBe(false);
    expect(zoneCoversLocation(zone, { lat: 17.44, lng: 78.44 })).toBe(true);
    expect(zoneCoversLocation(zone, { lat: 17.6, lng: 78.44 })).toBe(false);
    expect(zoneCoversLocation(zone, { pincode: '500081', lat: 17.44, lng: 78.44 })).toBe(true);
    // Pincode matches but coords fall outside the polygon -> not covered (both constraints).
    expect(zoneCoversLocation(zone, { pincode: '500081', lat: 17.6, lng: 78.44 })).toBe(false);
    // Coordinates without polygon cannot be verified -> not covered.
    const pincodeOnlyZone = { zoneId: 'zone_b', pincodes: ['500081'], active: true };
    expect(zoneCoversLocation(pincodeOnlyZone, { lat: 17.44, lng: 78.44 })).toBe(false);
    expect(zoneCoversLocation(pincodeOnlyZone, { pincode: '500081', lat: 17.44, lng: 78.44 })).toBe(true);
    expect(zoneCoversLocation(zone, {})).toBe(false);
  });

  it('finds one active zone covering both pickup and drop and rejects cross-zone pairs', () => {
    const zoneA = { zoneId: 'zone_a', pincodes: ['500081', '500032'], polygonGeoJson: square, active: true };
    const zoneB = { zoneId: 'zone_b', pincodes: ['500001'], active: true };
    const inactive = { zoneId: 'zone_old', pincodes: ['500081'], active: false };
    const pickup = { pincode: '500081', lat: 17.44, lng: 78.44 };
    const drop = { pincode: '500032', lat: 17.45, lng: 78.46 };
    expect(findServiceableRideZone([zoneB, zoneA, inactive], pickup, drop)).toBe(zoneA);
    expect(findServiceableRideZone([zoneA, zoneB], pickup, { pincode: '500001' })).toBeNull();
    expect(findServiceableRideZone([inactive], pickup, drop)).toBeNull();

    // Explicit resolution reason codes for the route/zone resolver (Phase 1.5).
    expect(resolveRideZoneForLocations([zoneA, zoneB], pickup, drop)).toMatchObject({ ok: true });
    expect(resolveRideZoneForLocations([zoneA, zoneB], { pincode: '560001' }, drop)).toMatchObject({
      ok: false,
      reasonCode: 'PICKUP_OUTSIDE_ZONE',
    });
    expect(resolveRideZoneForLocations([zoneA, zoneB], pickup, { pincode: '500001' })).toMatchObject({
      ok: false,
      reasonCode: 'DIFFERENT_ZONES',
    });
    expect(resolveRideZoneForLocations([zoneA, zoneB], pickup, { pincode: '560001' })).toMatchObject({
      ok: false,
      reasonCode: 'DROP_OUTSIDE_ZONE',
    });
    expect(resolveRideZoneForLocations([], pickup, drop)).toMatchObject({
      ok: false,
      reasonCode: 'PICKUP_OUTSIDE_ZONE',
    });
  });

  it('detects active zone overlap on pincodes and computes symmetric haversine distance', () => {
    const a = { zoneId: 'zone_a', pincodes: ['500081'], polygonGeoJson: square };
    const b = { zoneId: 'zone_b', pincodes: ['500081'] };
    const c = { zoneId: 'zone_c', pincodes: ['560001'] };
    expect(rideZonesOverlap(a, b).overlap).toBe(true);
    expect(rideZonesOverlap(a, b).reason).toContain('500081');
    expect(rideZonesOverlap(a, c).overlap).toBe(false);

    const hitech = { lat: 17.4435, lng: 78.3772 };
    const secunderabad = { lat: 17.4399, lng: 78.4983 };
    const km = haversineKm(hitech, secunderabad);
    expect(km).toBeGreaterThan(12);
    expect(km).toBeLessThan(14);
    expect(haversineKm(hitech, secunderabad)).toBe(haversineKm(secunderabad, hitech));
    expect(haversineKm(hitech, hitech)).toBe(0);
  });

  it('normalizes the Phase 6.3 customer fee matrix, wrong-way evidence config and driver penalty policy', () => {
    const policy = normalizeRideZoneCancellationPolicy({
      freeWindowMinutes: 5,
      customerFeePaise: 500,
      noShowFeePaise: 700,
      wrongWayWaiverEnabled: true,
      wrongWayHeadingThresholdDegrees: 135,
      wrongWayMinSpeedKmh: 8,
      customerFeeMatrix: {
        afterAssignBeforeArrivalPaise: 600,
        arrivedPickupNoShowPaise: 800,
        perVehicleClass: {
          bike: { afterAssignBeforeArrivalPaise: 300 },
          CAB_SUV: { arrivedPickupNoShowPaise: 1200, afterAssignBeforeArrivalPaise: 900 },
        },
      },
      driverPenaltyPolicy: {
        postAcceptCancelPenaltyPaise: 2000,
        postAcceptCancelCooldownMinutes: 30,
        noShowPenaltyPaise: 4000,
        noShowCooldownMinutes: 120,
        appealWindowHours: 72,
        exemptReasonCodes: ['Vehicle_Breakdown', 'vehicle_breakdown', '  medical_emergency '],
      },
    });
    expect(policy).toMatchObject({
      freeWindowMinutes: 5,
      customerFeePaise: 500,
      noShowFeePaise: 700,
      wrongWayWaiverEnabled: true,
      wrongWayHeadingThresholdDegrees: 135,
      wrongWayMinSpeedKmh: 8,
      customerFeeMatrix: {
        afterAssignBeforeArrivalPaise: 600,
        arrivedPickupNoShowPaise: 800,
        perVehicleClass: {
          BIKE: { afterAssignBeforeArrivalPaise: 300, arrivedPickupNoShowPaise: 800 },
          CAB_SUV: { afterAssignBeforeArrivalPaise: 900, arrivedPickupNoShowPaise: 1200 },
        },
      },
      driverPenaltyPolicy: {
        postAcceptCancelPenaltyPaise: 2000,
        postAcceptCancelCooldownMinutes: 30,
        noShowPenaltyPaise: 4000,
        noShowCooldownMinutes: 120,
        appealWindowHours: 72,
        exemptReasonCodes: ['vehicle_breakdown', 'medical_emergency'],
      },
    });
    // Legacy fields still derive the matrix when omitted.
    expect(
      normalizeRideZoneCancellationPolicy({ customerFeePaise: 450, noShowFeePaise: 0 }).customerFeeMatrix,
    ).toEqual({
      afterAssignBeforeArrivalPaise: 450,
      arrivedPickupNoShowPaise: 450,
      perVehicleClass: {},
    });
    expect(() => normalizeRideZoneCancellationPolicy({ wrongWayWaiverEnabled: 'yes' } as any)).toThrow(
      BadRequestException,
    );
    expect(() =>
      normalizeRideZoneCancellationPolicy({ wrongWayHeadingThresholdDegrees: 45 }),
    ).toThrow(BadRequestException);
    expect(() =>
      normalizeRideZoneCancellationPolicy({ customerFeeMatrix: { unknown: 1 } } as any),
    ).toThrow(BadRequestException);
    expect(() =>
      normalizeRideZoneCancellationPolicy({
        customerFeeMatrix: { perVehicleClass: { TRUCK: { afterAssignBeforeArrivalPaise: 100 } } },
      }),
    ).toThrow(BadRequestException);
    expect(() =>
      normalizeRideZoneCancellationPolicy({
        customerFeeMatrix: {
          perVehicleClass: { BIKE: { arrivedPickupNoShowPaise: -1 } },
        },
      }),
    ).toThrow(BadRequestException);
    expect(() =>
      normalizeRideZoneCancellationPolicy({
        driverPenaltyPolicy: { postAcceptCancelPenaltyPaise: 10.5 },
      }),
    ).toThrow(BadRequestException);
    expect(() =>
      normalizeRideZoneCancellationPolicy({
        driverPenaltyPolicy: { appealWindowHours: 0 },
      }),
    ).toThrow(BadRequestException);
    expect(() =>
      normalizeRideZoneCancellationPolicy({
        driverPenaltyPolicy: { exemptReasonCodes: 'vehicle_breakdown' as any },
      }),
    ).toThrow(BadRequestException);
    expect(() =>
      normalizeRideZoneCancellationPolicy({
        driverPenaltyPolicy: { unknown: true } as any,
      }),
    ).toThrow(BadRequestException);
  });
});
