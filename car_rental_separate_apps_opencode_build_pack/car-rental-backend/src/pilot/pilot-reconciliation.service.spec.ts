import { PilotReconciliationService } from './pilot-reconciliation.service';

function query(rows: any[]) {
  return {
    lean: jest.fn().mockResolvedValue(rows),
    limit: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue(rows) }),
  };
}

function service(overrides: Record<string, any> = {}) {
  const svc: any = Object.create(PilotReconciliationService.prototype);
  svc.logger = { log: jest.fn(), warn: jest.fn(), error: jest.fn() };
  Object.assign(svc, overrides);
  return svc;
}

const base = new Date('2026-12-01T10:00:00.000Z');

describe('PilotReconciliationService', () => {
  it('detects overlapping bookings on the same vehicle', async () => {
    const bookings = [
      { _id: 'b1', bookingNumber: 'B1', vehicleId: 'v1', status: 'Confirmed', scheduledAt: base, estimatedHours: 4 },
      { _id: 'b2', bookingNumber: 'B2', vehicleId: 'v1', status: 'Driver Assigned', scheduledAt: new Date(base.getTime() + 3600_000), estimatedHours: 4 },
    ];
    const svc = service({
      bookings: {
        find: jest.fn((filter: any) =>
          filter?.status?.$in?.includes('Completed') ? query([]) : query(bookings),
        ),
        db: {
          collection: jest.fn().mockReturnValue({
            find: jest.fn().mockReturnValue({
              project: jest.fn().mockReturnValue({ toArray: jest.fn().mockResolvedValue([]) }),
            }),
          }),
        },
      },
      vehicles: {
        find: jest.fn().mockReturnValue({
          select: jest.fn().mockReturnValue({
            lean: jest.fn().mockResolvedValue([{ _id: 'v1', registrationNumber: 'V1', status: 'Assigned' }]),
          }),
        }),
      },
      drivers: {
        find: jest.fn().mockReturnValue({
          select: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue([]) }),
        }),
      },
      allocations: {
        find: jest.fn().mockReturnValue({
          select: jest.fn().mockReturnValue({
            lean: jest.fn().mockResolvedValue([
              { sourceId: 'b1', assetId: 'v1' },
              { sourceId: 'b2', assetId: 'v1' },
            ]),
          }),
        }),
      },
    });
    const snapshot = await svc.snapshot('comp1');
    expect(snapshot.doubleBookings).toHaveLength(1);
    expect(snapshot.doubleBookings[0].vehicleId).toBe('v1');
  });

  it('reports a stuck vehicle with no booking or allocation', async () => {
    const svc = service({
      bookings: {
        find: jest.fn(() => query([])),
        db: {
          collection: jest.fn().mockReturnValue({
            find: jest.fn().mockReturnValue({
              project: jest.fn().mockReturnValue({ toArray: jest.fn().mockResolvedValue([]) }),
            }),
          }),
        },
      },
      vehicles: {
        find: jest.fn().mockReturnValue({
          select: jest.fn().mockReturnValue({
            lean: jest.fn().mockResolvedValue([{ _id: 'v9', registrationNumber: 'STUCK-1', status: 'On Trip' }]),
          }),
        }),
      },
      drivers: {
        find: jest.fn().mockReturnValue({
          select: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue([]) }),
        }),
      },
      allocations: {
        find: jest.fn().mockReturnValue({
          select: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue([]) }),
        }),
      },
    });
    const snapshot = await svc.snapshot('comp1');
    expect(snapshot.stuckVehicles).toEqual([
      expect.objectContaining({ vehicleId: 'v9', status: 'On Trip' }),
    ]);
  });

  it('passes when all pilot gates are green', async () => {
    const after = {
      doubleBookings: [],
      doubleSlots: [],
      allocationMismatches: [],
      vehicleMismatches: [],
      driverMismatches: [],
      slotMismatches: [],
      stuckVehicles: [],
      stuckDrivers: [],
      stuckTerminalBookings: [],
    };
    const svc = service({
      snapshot: jest.fn().mockResolvedValue(after),
      state: { reconcileCompany: jest.fn().mockResolvedValue({}) },
      realtimeMetrics: {
        snapshot: jest.fn().mockReturnValue({ sampleSize: 50, enoughSamples: true, p95Ms: 1200, thresholdMs: 2000 }),
      },
      latestPenTestEvidence: jest.fn().mockReturnValue({ fresh: true, passed: true, leaks: 0, checkedAt: new Date().toISOString() }),
      reports: {
        findOneAndUpdate: jest.fn().mockReturnValue({
          lean: jest.fn().mockResolvedValue({ passed: true, metrics: {} }),
        }),
      },
    });
    svc.logger = { log: jest.fn(), warn: jest.fn(), error: jest.fn() };
    const report = await svc.reconcile('comp1');
    expect(report.passed).toBe(true);
    const update = svc.reports.findOneAndUpdate.mock.calls[0][1].$set;
    expect(update.metrics.doubleBookings).toBe(0);
    expect(update.metrics.eventDelivery.p95Ms).toBe(1200);
    expect(update.metrics.crossTenant.leaks).toBe(0);
  });

  it('fails when a double booking or missing pen evidence exists', async () => {
    const after = {
      doubleBookings: [{ vehicleId: 'v1' }],
      doubleSlots: [],
      allocationMismatches: [],
      vehicleMismatches: [],
      driverMismatches: [],
      slotMismatches: [],
      stuckVehicles: [],
      stuckDrivers: [],
      stuckTerminalBookings: [],
    };
    const svc = service({
      snapshot: jest.fn().mockResolvedValue(after),
      state: { reconcileCompany: jest.fn().mockResolvedValue({}) },
      realtimeMetrics: {
        snapshot: jest.fn().mockReturnValue({ sampleSize: 50, enoughSamples: true, p95Ms: 500, thresholdMs: 2000 }),
      },
      latestPenTestEvidence: jest.fn().mockReturnValue(null),
      reports: {
        findOneAndUpdate: jest.fn().mockReturnValue({
          lean: jest.fn().mockResolvedValue({ passed: false, metrics: {} }),
        }),
      },
    });
    svc.logger = { log: jest.fn(), warn: jest.fn(), error: jest.fn() };
    await svc.reconcile('comp1');
    const update = svc.reports.findOneAndUpdate.mock.calls[0][1].$set;
    expect(update.passed).toBe(false);
    expect(update.metrics.doubleBookings).toBe(1);
    expect(update.metrics.crossTenant.ok).toBe(false);
  });
});
