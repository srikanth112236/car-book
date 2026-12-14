import { test, expect } from '@playwright/test';
import {
  apiDelete,
  apiGet,
  apiPatch,
  apiPost,
  loginAs,
  uniqueToken,
} from './helpers';

test.describe('Branch transfer approval workflow', () => {
  test('requests stay pending until approved, then execute and audit once', async ({ request }) => {
    const owner = await loginAs(request, 'tenant');
    const token = uniqueToken('bt');
    const branchesRes = await apiGet(request, owner.token, '/branches');
    const branches = branchesRes.body?.data ?? branchesRes.body ?? [];
    expect(branches.length).toBeGreaterThanOrEqual(2);
    const target = branches[0];

    let sourceId: string | undefined;
    let vehicleId: string | undefined;
    let rejectedVehicleId: string | undefined;
    try {
      const source = await apiPost(request, owner.token, '/branches', {
        name: `Transfer Source ${token}`,
        code: `TS-${token.slice(-5).toUpperCase()}`,
        invoicePrefix: `TS${token.slice(-5).toUpperCase()}`,
        timezone: 'Asia/Kolkata',
        active: true,
      });
      expect([200, 201], JSON.stringify(source.body).slice(0, 500)).toContain(source.status);
      sourceId = String(source.body?._id || source.body?.data?._id);

      const vehicle = await apiPost(request, owner.token, '/vehicles', {
        registrationNumber: `TS09BT${token.slice(-5).toUpperCase()}`,
        assetClass: 'car',
        make: 'Transfer',
        model: 'UAT',
        categoryId: 'Sedan',
        branchId: sourceId,
        currentKm: 500,
      });
      expect([200, 201], JSON.stringify(vehicle.body).slice(0, 500)).toContain(vehicle.status);
      vehicleId = String(vehicle.body?._id || vehicle.body?.data?._id);

      const dryRun = await apiPost(request, owner.token, `/branches/${sourceId}/transfer`, {
        targetBranchId: target._id,
        entities: ['vehicles'],
        dryRun: true,
      });
      expect([200, 201]).toContain(dryRun.status);
      expect(dryRun.body?.dryRun).toBe(true);
      expect(dryRun.body?.counts?.vehicles).toBeGreaterThanOrEqual(1);

      const requested = await apiPost(request, owner.token, `/branches/${sourceId}/transfer`, {
        targetBranchId: target._id,
        entities: ['vehicles'],
        dryRun: false,
      });
      expect([200, 201]).toContain(requested.status);
      expect(requested.body?.approvalRequired).toBe(true);
      expect(requested.body?.request?.status).toBe('Pending');
      const requestId = String(requested.body?.request?._id);
      expect(requestId).toBeTruthy();

      // Request creation must not move the asset.
      const stillAtSource = await apiGet(request, owner.token, `/vehicles/${vehicleId}`);
      expect(String(stillAtSource.body?.branchId)).toBe(sourceId);

      const pending = await apiGet(request, owner.token, '/branch-transfers?status=Pending');
      const pendingRows = pending.body?.data ?? pending.body ?? [];
      expect(pendingRows.some((row: any) => String(row._id) === requestId)).toBe(true);

      const approved = await apiPost(request, owner.token, `/branch-transfers/${requestId}/approve`, {});
      expect([200, 201], JSON.stringify(approved.body).slice(0, 500)).toContain(approved.status);
      expect(approved.body?.status).toBe('Completed');
      expect(approved.body?.executedAt).toBeTruthy();
      expect(approved.body?.countsAtExecution?.vehicles).toBeGreaterThanOrEqual(1);

      const moved = await apiGet(request, owner.token, `/vehicles/${vehicleId}`);
      expect(String(moved.body?.branchId)).toBe(String(target._id));

      const replay = await apiPost(request, owner.token, `/branch-transfers/${requestId}/approve`, {});
      expect(replay.status).toBe(400);

      // A second request can be rejected without moving anything.
      const rejectedVehicle = await apiPost(request, owner.token, '/vehicles', {
        registrationNumber: `TS09BR${token.slice(-5).toUpperCase()}`,
        assetClass: 'car',
        make: 'Rejected',
        model: 'UAT',
        categoryId: 'Sedan',
        branchId: sourceId,
        currentKm: 600,
      });
      rejectedVehicleId = String(rejectedVehicle.body?._id || rejectedVehicle.body?.data?._id);
      const secondRequest = await apiPost(request, owner.token, `/branches/${sourceId}/transfer`, {
        targetBranchId: target._id,
        entities: ['vehicles'],
        dryRun: false,
      });
      const rejectId = String(secondRequest.body?.request?._id);
      expect(rejectId).toBeTruthy();
      const rejected = await apiPost(request, owner.token, `/branch-transfers/${rejectId}/reject`, {
        reason: 'Pilot rejection test',
      });
      expect([200, 201]).toContain(rejected.status);
      expect(rejected.body?.status).toBe('Rejected');
      expect(rejected.body?.rejectionReason).toBe('Pilot rejection test');
      const stayed = await apiGet(request, owner.token, `/vehicles/${rejectedVehicleId}`);
      expect(String(stayed.body?.branchId)).toBe(sourceId);
    } finally {
      // Move test assets out of the temporary source branch before deleting it.
      // deleteVehicle() retires rather than hard-deletes, so leaving them in the
      // source would correctly block branch deletion.
      for (const id of [rejectedVehicleId, vehicleId]) {
        if (!id) continue;
        await apiPatch(request, owner.token, `/vehicles/${id}`, { branchId: target._id }).catch(() => undefined);
        await apiDelete(request, owner.token, `/vehicles/${id}`).catch(() => undefined);
      }
      if (sourceId) {
        await apiDelete(request, owner.token, `/branches/${sourceId}`).catch(() => undefined);
      }
    }
  });
});
