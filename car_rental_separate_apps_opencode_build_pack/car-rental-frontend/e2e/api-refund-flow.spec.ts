import { test, expect } from '@playwright/test';
import { apiGet, apiPost, loginAs, uniqueToken } from './helpers';

/**
 * Full money loop: paid payment → refund request → second-approver approval →
 * gateway execution (simulated in local/CI) → ledger + invoice reconciliation.
 *
 * Requires RAZORPAY_REFUND_SIMULATE=1 in non-production environments; the
 * service refuses simulated refunds when NODE_ENV=production.
 */
test.describe('Refund lifecycle', () => {
  test('request, second approval and execution settle the ledger exactly once', async ({ request }) => {
    const owner = await loginAs(request, 'tenant');
    const accountant = await loginAs(request, 'accountant');

    const bookings = await apiGet(request, owner.token, '/bookings?limit=100');
    expect(bookings.status).toBe(200);
    const rows: any[] = bookings.body?.data ?? bookings.body ?? [];
    const booking = rows.find((row) => Number(row.paymentSummary?.balance || 0) >= 20);
    expect(booking?._id, 'a seeded booking with an outstanding balance').toBeTruthy();

    const stamp = uniqueToken('refund');
    const paid = await apiPost(request, owner.token, '/payments', {
      bookingId: String(booking._id),
      amount: 20,
      method: 'Online gateway',
      provider: 'razorpay',
      providerReference: `pay_test_${stamp}`,
      idempotencyKey: `e2e-pay-${stamp}`,
    });
    expect(paid.status, JSON.stringify(paid.body).slice(0, 300)).toBe(201);
    const paymentId = String(paid.body?._id);
    expect(paid.body?.status).toBe('Paid');
    expect(paid.body?.currency).toBe('INR');

    const refund = await apiPost(request, owner.token, `/payments/${paymentId}/refund`, {
      amount: 10,
      reason: 'E2E full refund lifecycle',
      idempotencyKey: `e2e-refund-${stamp}`,
    });
    expect(refund.status, JSON.stringify(refund.body).slice(0, 300)).toBe(201);
    const refundId = String(refund.body?._id);
    expect(refund.body?.status).toBe('PendingApproval');

    // The requester cannot approve their own refund.
    const selfApprove = await apiPost(request, owner.token, `/refunds/${refundId}/approve`, {});
    expect(selfApprove.status).toBe(403);

    const approved = await apiPost(request, accountant.token, `/refunds/${refundId}/approve`, {});
    expect(approved.status, JSON.stringify(approved.body).slice(0, 300)).toBe(201);

    const executed = await apiPost(request, accountant.token, `/refunds/${refundId}/execute`, {});
    expect(executed.status, JSON.stringify(executed.body).slice(0, 500)).toBe(201);
    expect(executed.body?.request?.status).toBe('Completed');
    expect(String(executed.body?.request?.providerRefundId)).toMatch(/^rfnd_sim_/);
    expect(executed.body?.request?.providerStatus).toBe('processed');

    const replay = await apiPost(request, accountant.token, `/refunds/${refundId}/execute`, {});
    expect(replay.status).toBe(201);
    expect(replay.body?.request?.providerRefundId).toBe(executed.body?.request?.providerRefundId);

    const paymentAfter = await apiGet(request, owner.token, `/payments/${paymentId}`);
    expect(paymentAfter.status).toBe(200);
    expect(Number(paymentAfter.body?.refundedAmount || 0)).toBe(10);

    const ledger = await apiGet(request, owner.token, `/payments?bookingId=${encodeURIComponent(String(booking._id))}&limit=100`);
    expect(ledger.status).toBe(200);
    const ledgerRows: any[] = ledger.body?.data ?? ledger.body ?? [];
    const refundRow = ledgerRows.find((row) => String(row.refundOfPaymentId) === paymentId);
    expect(refundRow, 'refund ledger row').toBeTruthy();
    expect(Math.abs(Number(refundRow.amount))).toBe(10);
    expect(String(refundRow.providerRefundId || refundRow.providerReference || '')).toMatch(/rfnd_sim_/);

    const bookingAfter = await apiGet(request, owner.token, `/bookings/${booking._id}`);
    expect(bookingAfter.status).toBe(200);
    const bookingAfterBody = bookingAfter.body?.data ?? bookingAfter.body;
    expect(bookingAfterBody?.currency || 'INR').toBe('INR');

    const auditKinds = (executed.body?.request?.audit ?? []).map((row: any) => row.kind);
    expect(auditKinds).toEqual(expect.arrayContaining(['requested', 'approved', 'execution-started', 'completed']));
  });
});
