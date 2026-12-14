import { test, expect } from '@playwright/test';
import { apiGet, apiPost, loginAs } from './helpers';

/**
 * S4 surfaces: the reconciliation snapshot endpoints and refund guards.
 * The refund pipeline itself (approve -> execute -> ledger -> sync) is
 * covered by finance-refunds.spec.ts unit tests; a full money e2e needs a
 * paid Razorpay payment, which the local seed does not provide.
 */
test.describe.configure({ timeout: 180_000 });

test.describe('Money reconciliation surfaces', () => {
  test('reconciliation snapshot, runs, refunds list and guards respond', async ({ request }) => {
    const tenant = await loginAs(request, 'tenant');

    const reconciliation = await apiGet(request, tenant.token, '/payments/reconciliation');
    expect(reconciliation.status).toBe(200);
    expect(reconciliation.body).toBeTruthy();
    expect(JSON.stringify(reconciliation.body)).toMatch(/total|exception|booking/i);

    const runs = await apiGet(request, tenant.token, '/payments/reconciliation/runs?limit=5');
    expect(runs.status).toBe(200);
    const runRows = Array.isArray(runs.body) ? runs.body : runs.body?.data ?? [];
    expect(Array.isArray(runRows)).toBe(true);

    const refunds = await apiGet(request, tenant.token, '/refunds?limit=5');
    expect(refunds.status).toBe(200);

    // Refunds require an idempotency key and a real payment.
    const noKey = await apiPost(request, tenant.token, '/payments/6b0000000000000000000000/refund', { amount: 10 });
    expect([400, 404]).toContain(noKey.status);
    const badPayment = await apiPost(request, tenant.token, '/payments/6b0000000000000000000000/refund', {
      amount: 10,
      idempotencyKey: `e2e-refund-${Date.now()}`,
    });
    expect([400, 404]).toContain(badPayment.status);

    // Booking-level reconcile is scoped to a real booking.
    const bookings = await apiGet(request, tenant.token, '/bookings?limit=1');
    const bookingId = String((bookings.body?.data ?? bookings.body ?? [])[0]?._id || '');
    if (bookingId) {
      const reconcile = await apiPost(request, tenant.token, `/payments/reconcile/${bookingId}`, {});
      expect(reconcile.status).toBeLessThan(400);
    }
  });
});
