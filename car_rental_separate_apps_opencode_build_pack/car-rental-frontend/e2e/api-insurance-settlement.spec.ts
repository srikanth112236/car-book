import { test, expect } from '@playwright/test';
import { apiGet, apiPatch, apiPost, loginAs, uniqueToken } from './helpers';

test.describe.configure({ timeout: 120_000 });

test.describe('Insurance settlement ledger', () => {
  test('posts the approved amount once when a claim is settled', async ({ request }) => {
    const tenant = await loginAs(request, 'tenant');
    const vehicles = await apiGet(request, tenant.token, '/vehicles?limit=1');
    const vehicleId = vehicles.body?.data?.[0]?._id;
    test.skip(!vehicleId, 'No vehicle available for the insurance settlement test');

    const created = await apiPost(request, tenant.token, '/insurance-claims', {
      vehicleId: String(vehicleId),
      insurer: `E2E Insurer ${uniqueToken('ins')}`,
      claimedAmount: 20000,
      status: 'filed',
    });
    expect(created.status, JSON.stringify(created.body).slice(0, 300)).toBe(201);
    const claimId = String(created.body._id ?? created.body.data?._id);

    const settled = await apiPatch(request, tenant.token, `/insurance-claims/${claimId}`, {
      status: 'settled',
      approvedAmount: 15000,
      settlementRef: 'E2E-SETTLE-1',
    });
    expect(settled.status, JSON.stringify(settled.body).slice(0, 300)).toBe(200);
    expect(Number(settled.body.settledAmount)).toBe(15000);
    expect(settled.body.settlementId).toBeTruthy();

    const again = await apiPatch(request, tenant.token, `/insurance-claims/${claimId}`, {
      status: 'settled',
      approvedAmount: 15000,
      settlementRef: 'E2E-SETTLE-1',
    });
    expect(again.status).toBe(200);

    const ledger = await apiGet(request, tenant.token, `/insurance-settlements?claimId=${claimId}`);
    expect(ledger.status).toBe(200);
    expect(ledger.body).toHaveLength(1);
    expect(Number(ledger.body[0].amount)).toBe(15000);
    expect(String(ledger.body[0].claimId)).toBe(claimId);
  });
});
