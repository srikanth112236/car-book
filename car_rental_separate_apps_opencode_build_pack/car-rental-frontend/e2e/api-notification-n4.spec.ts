import { test, expect } from '@playwright/test';
import { apiGet, apiPatch, apiPost, loginAs, uniqueToken } from './helpers';

test.describe.configure({ timeout: 240_000 });

async function sendWithThrottleRetry(
  request: Parameters<typeof apiPost>[0],
  token: string,
  payload: Record<string, any>,
) {
  let last: any;
  for (let attempt = 0; attempt < 13; attempt += 1) {
    last = await apiPost(request, token, '/notifications/send', payload);
    if (last.status !== 429) return last;
    await new Promise((resolve) => setTimeout(resolve, 5000));
  }
  return last;
}

test.describe('Notification N4 notification centre API', () => {
  test('in-app feed supports search, category filters, read state and unread counts', async ({
    request,
  }) => {
    const tenant = await loginAs(request, 'tenant');
    const tag = uniqueToken('n4');
    const bookingTitle = `N4 booking ${tag}`;
    const paymentTitle = `N4 payment ${tag}`;

    const bookingSend = await sendWithThrottleRetry(request, tenant.token, {
      event: 'booking.status_changed',
      title: bookingTitle,
      body: `Searchable body ${tag}`,
      data: { bookingId: 'n4-booking' },
    });
    expect([200, 201], JSON.stringify(bookingSend.body).slice(0, 300)).toContain(bookingSend.status);
    const paymentSend = await sendWithThrottleRetry(request, tenant.token, {
      event: 'payment.received',
      title: paymentTitle,
      body: `Searchable body ${tag}`,
      data: { paymentId: 'n4-payment' },
    });
    expect([200, 201]).toContain(paymentSend.status);

    const bookingFeed = await apiGet(
      request,
      tenant.token,
      `/notifications?category=booking&search=${encodeURIComponent(tag)}&limit=50`,
    );
    expect(bookingFeed.status).toBe(200);
    const bookingRows = bookingFeed.body?.data ?? [];
    expect(bookingRows.some((row: any) => row.title === bookingTitle)).toBe(true);
    expect(bookingRows.some((row: any) => row.title === paymentTitle)).toBe(false);
    expect(bookingRows.every((row: any) => row.channel === 'in-app')).toBe(true);

    const allFeed = await apiGet(
      request,
      tenant.token,
      `/notifications?search=${encodeURIComponent(tag)}&limit=50`,
    );
    expect(allFeed.status).toBe(200);
    const allRows = allFeed.body?.data ?? [];
    const bookingRow = allRows.find((row: any) => row.title === bookingTitle);
    const paymentRow = allRows.find((row: any) => row.title === paymentTitle);
    expect(bookingRow?._id).toBeTruthy();
    expect(paymentRow?._id).toBeTruthy();
    expect(allRows.every((row: any) => row.channel === 'in-app')).toBe(true);

    const marked = await apiPatch(request, tenant.token, `/notifications/${bookingRow._id}/read`);
    expect(marked.status, JSON.stringify(marked.body).slice(0, 300)).toBe(200);
    expect(marked.body?.status).toBe('read');

    const readFeed = await apiGet(
      request,
      tenant.token,
      `/notifications?status=read&search=${encodeURIComponent(tag)}&limit=50`,
    );
    expect(readFeed.status).toBe(200);
    const readRows = readFeed.body?.data ?? [];
    expect(readRows.some((row: any) => row._id === bookingRow._id && row.status === 'read')).toBe(true);
    expect(readRows.some((row: any) => row._id === paymentRow._id)).toBe(false);
    // unreadCount reflects the base filter (still one unread row), not the
    // active status=read tab (which previously collapsed it to 0).
    const afterAllFeed = await apiGet(
      request,
      tenant.token,
      `/notifications?search=${encodeURIComponent(tag)}&limit=50`,
    );
    expect(typeof readFeed.body?.unreadCount).toBe('number');
    expect(readFeed.body.unreadCount).toBe(afterAllFeed.body?.unreadCount);
    expect(readFeed.body.unreadCount).toBeGreaterThan(0);
  });
});
