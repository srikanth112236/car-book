import { afterEach, describe, expect, it, vi } from 'vitest';
import { deliveryApi } from './deliveryApi';

afterEach(() => {
  vi.unstubAllGlobals();
});

function jsonResponse(body: any, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('deliveryApi public tracking actions', () => {
  it('calls cancel/dispute/rate with tracking token, body and Idempotency-Key', async () => {
    const fetchMock = vi.fn(async (url: string, init: any) => {
      if (url.includes('/bookings/job_1/cancel')) {
        expect(url).toContain('token=trk_secret');
        expect(init.method).toBe('POST');
        expect(init.headers['Idempotency-Key']).toBe('idem-cancel-1');
        expect(JSON.parse(init.body)).toEqual({ reason: 'changed_plan', note: 'Plans changed' });
        return jsonResponse({
          jobId: 'job_1',
          jobNumber: 'DEL-1',
          status: 'cancelled_by_customer',
          cancellation: { cancellationFee: 0, refundableAmount: 139.24, refundExecution: 'not_executed' },
        });
      }
      if (url.includes('/bookings/job_1/dispute')) {
        expect(url).toContain('token=trk_secret');
        expect(init.headers['Idempotency-Key']).toBe('idem-dispute-1');
        expect(JSON.parse(init.body)).toEqual({
          reason: 'damaged',
          description: 'Box corner dented',
          evidenceIds: ['photo_1'],
        });
        return jsonResponse({ ok: true, id: 'disp_1', status: 'open', message: 'Dispute opened' }, 201);
      }
      if (url.includes('/bookings/job_1/rate')) {
        expect(url).toContain('token=trk_secret');
        expect(init.headers['Idempotency-Key']).toBe('idem-rate-1');
        expect(JSON.parse(init.body)).toEqual({ rating: 5, comment: 'Great', tags: ['On time'] });
        return jsonResponse({ ok: true, id: 'job_1', status: 'delivered', message: 'Rating submitted' }, 201);
      }
      throw new Error(`unexpected fetch ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    const cancelled = await deliveryApi.cancelBooking(
      'job_1',
      'trk_secret',
      { reason: 'changed_plan', note: 'Plans changed' },
      'idem-cancel-1',
    );
    expect(cancelled.status).toBe('cancelled_by_customer');

    const dispute = await deliveryApi.openDispute(
      'job_1',
      'trk_secret',
      { reason: 'damaged', description: 'Box corner dented', evidenceIds: ['photo_1'] },
      'idem-dispute-1',
    );
    expect(dispute.id).toBe('disp_1');

    const rated = await deliveryApi.rateBooking(
      'job_1',
      'trk_secret',
      { rating: 5, comment: 'Great', tags: ['On time'] },
      'idem-rate-1',
    );
    expect(rated.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('surfaces API error code/status for failed actions', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse(
          { code: 'JOB_ALREADY_RATED', message: 'This delivery has already been rated' },
          409,
        ),
      ),
    );
    await expect(
      deliveryApi.rateBooking('job_1', 'trk', { rating: 5 }, 'idem-2'),
    ).rejects.toMatchObject({
      name: 'DeliveryApiError',
      status: 409,
      code: 'JOB_ALREADY_RATED',
    });
  });
});
