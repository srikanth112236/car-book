import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import { API_BASE, apiGet, apiPost, loginAs } from './helpers';
import { customerLogin, staffGoto, staffLogin } from './helpers/ui';

const CUSTOMER = { name: 'Srikanth', phone: '+91 98765 49999', email: 'srikanth@gmail.com' };

async function dismissCookies(page: Page) {
  const accept = page.getByRole('button', { name: /Accept all/i });
  await accept.waitFor({ timeout: 3500 }).catch(() => undefined);
  if (await accept.isVisible().catch(() => false)) await accept.click();
}

async function resetSession(page: Page) {
  await page.context().clearCookies();
  await page
    .evaluate(() => {
      try {
        localStorage.clear();
        sessionStorage.clear();
      } catch {
        /* ignore */
      }
    })
    .catch(() => undefined);
}

const pad2 = (n: number) => String(n).padStart(2, '0');
const uiKey = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).toISOString().slice(0, 10);

async function pickRequestListing(request: APIRequestContext): Promise<any> {
  const vendor = await loginAs(request, 'vendor');
  const mine = await apiGet(request, vendor.token, '/marketplace/listings/mine');
  const rows = Array.isArray(mine.body) ? mine.body : mine.body?.rows ?? mine.body?.data ?? [];
  const listing =
    rows.find((r: any) => r.status === 'live' && r.instantBook === false && r.assetClass === 'bike') ??
    rows.find((r: any) => r.status === 'live' && r.instantBook === false);
  expect(listing, 'a live request-mode listing owned by the demo vendor').toBeTruthy();
  return listing;
}

async function quoteFreeWindow(request: APIRequestContext, listing: any): Promise<string> {
  const vendor = await loginAs(request, 'vendor');
  const inbox = await apiGet(request, vendor.token, '/marketplace/seller-bookings');
  const terminal = new Set(['Cancelled', 'No Show', 'Refunded']);
  const busy = (inbox.body ?? [])
    .filter((b: any) => b.marketplaceListingId === listing.listingId && !terminal.has(b.status) && b.scheduledAt)
    .map((b: any) => ({
      from: new Date(b.scheduledAt),
      to: new Date(new Date(b.scheduledAt).getTime() + (Number(b.estimatedHours) || 4) * 3_600_000),
    }));
  const blocked = new Set<string>(listing.blockedDates ?? []);
  const startOffset = 60 + Math.floor(Math.random() * 220);
  for (let offset = startOffset; offset <= startOffset + 900; offset += 1) {
    const start = new Date();
    start.setHours(12, 0, 0, 0);
    start.setDate(start.getDate() + offset);
    const end = new Date(start);
    end.setDate(start.getDate() + 2);
    const fromKey = uiKey(start);
    const toKey = uiKey(end);
    const fromT = new Date(`${fromKey}T00:00:00.000Z`);
    const toT = new Date(`${toKey}T00:00:00.000Z`);
    if (busy.some((b: any) => fromT.getTime() < b.to.getTime() && b.from.getTime() < toT.getTime())) continue;
    let blockedHit = false;
    for (let t = fromT.getTime(); t <= toT.getTime() && !blockedHit; t += 86_400_000) {
      if (blocked.has(new Date(t).toISOString().slice(0, 10))) blockedHit = true;
    }
    if (blockedHit) continue;
    const res = await request.post(`${API_BASE}/public/marketplace/quote`, {
      data: { listingId: listing._id, from: `${fromKey}T00:00:00.000Z`, to: `${toKey}T00:00:00.000Z` },
    });
    if (res.status() !== 201) continue;
    const quote = await res.json();
    return quote.quoteToken as string;
  }
  throw new Error('No free quote window found for the request-mode listing');
}

async function createRequestBooking(
  request: APIRequestContext,
  listing: any,
  notes = 'Phase 6 messaging E2E',
): Promise<{ bookingId: string; bookingNumber: string }> {
  const quoteToken = await quoteFreeWindow(request, listing);
  const book = await apiPost(request, undefined, '/public/marketplace/bookings', {
    quoteToken,
    customer: CUSTOMER,
    consent: true,
    notes,
  });
  expect(book.status, JSON.stringify(book.body)).toBe(201);
  expect(book.body.booking?.status).toBe('Pending');
  return { bookingId: String(book.body.booking.id), bookingNumber: String(book.body.booking.bookingNumber) };
}

async function cleanupBooking(request: APIRequestContext, bookingNumber: string) {
  await apiPost(request, undefined, '/public/marketplace/bookings/cancel', {
    bookingNumber,
    phone: CUSTOMER.phone,
    reason: 'Messaging E2E cleanup',
  }).catch(() => undefined);
}

test.describe.configure({ timeout: 240_000 });

test.describe('Phase 6 marketplace booking messaging', () => {
  test('guest, vendor and customer chat in one booking thread with unread badges, notifications and bell links', async ({
    page,
    request,
  }) => {
    const listing = await pickRequestListing(request);
    const { bookingId, bookingNumber } = await createRequestBooking(request, listing);
    const guestMessage = 'Hello, can we pick up a little earlier than scheduled?';
    const vendorReply = 'Yes, 8 AM pickup from Hitech City works for us.';
    const followUp = 'Helmets are included for both seats.';

    // 1) Public guest tracker: empty thread, send message, appears as own bubble.
    await resetSession(page);
    await page.goto(`/marketplace/booking?bookingNumber=${encodeURIComponent(bookingNumber)}`);
    await dismissCookies(page);
    await expect(page.getByRole('heading', { name: 'Track your booking' })).toBeVisible({ timeout: 25_000 });
    await page.locator('#booking-phone').fill(CUSTOMER.phone);
    await page.getByRole('button', { name: 'Track booking' }).click();
    await expect(page.getByTestId('booking-detail')).toBeVisible({ timeout: 20_000 });
    const guestChat = page.getByTestId('booking-chat');
    await expect(guestChat).toBeVisible({ timeout: 20_000 });
    await expect(guestChat.getByTestId('chat-empty')).toBeVisible({ timeout: 15_000 });
    await guestChat.getByRole('textbox', { name: 'Message', exact: true }).fill(guestMessage);
    await guestChat.getByRole('button', { name: 'Send message' }).click();
    const guestBubble = guestChat.getByTestId('chat-message').filter({ hasText: guestMessage });
    await expect(guestBubble).toBeVisible({ timeout: 20_000 });
    await expect(guestBubble).toHaveAttribute('data-mine', 'true');

    // 2) Vendor was notified and the inbox shows one unread message.
    const vendorSession = await loginAs(request, 'vendor');
    const vendorNotifs = await apiGet(request, vendorSession.token, '/notifications?limit=50');
    const vendorItems = vendorNotifs.body?.data ?? [];
    const vendorMessageNotif = vendorItems.find(
      (n: any) =>
        n.event === 'marketplace.message.sent' &&
        String(n.body || '').includes(bookingNumber) &&
        String(n.body || '').includes(guestMessage),
    );
    expect(vendorMessageNotif, 'vendor new-message notification').toBeTruthy();
    expect(vendorMessageNotif.data?.deepLink).toBe(`/vendor/bookings/${bookingId}`);

    const customerSession = await loginAs(request, 'customer');
    const ownNotifs = await apiGet(request, customerSession.token, '/portal/notifications?limit=50');
    const ownItems: any[] = Array.isArray(ownNotifs.body) ? ownNotifs.body : ownNotifs.body?.data ?? [];
    const ownMessageNotif = ownItems.find(
      (n: any) => n.event === 'marketplace.message.sent' && String(n.message || '').includes(bookingNumber),
    );
    expect(ownMessageNotif, 'sender must not be notified for their own message').toBeFalsy();

    const vendorInbox = await apiGet(request, vendorSession.token, '/marketplace/seller-bookings');
    const inboxRow = (vendorInbox.body ?? []).find((r: any) => r.bookingNumber === bookingNumber);
    expect(inboxRow?.unreadMessages).toBe(1);

    // 3) Vendor console: bell notification, unread badge, thread reply, read receipt.
    await resetSession(page);
    await staffLogin(page, 'vendor');
    await staffGoto(page, 'vendor', '/vendor/bookings');
    const row = page.locator('tr', { hasText: bookingNumber }).first();
    await expect(row).toBeVisible({ timeout: 20_000 });
    await expect(row.getByTestId('unread-messages')).toContainText('1 new message');
    await page.getByRole('button', { name: 'Notifications', exact: true }).first().click();
    await expect(page.getByText(new RegExp(`New message from Srikanth about booking ${bookingNumber}`)).first()).toBeVisible({
      timeout: 15_000,
    });
    await page.getByRole('button', { name: 'Notifications', exact: true }).first().click();

    await row.getByRole('link', { name: 'View', exact: true }).click();
    await page.waitForURL(new RegExp(`/vendor/bookings/${bookingId}`));
    await expect(page.getByTestId('booking-detail')).toBeVisible({ timeout: 20_000 });
    const vendorChat = page.getByTestId('booking-chat');
    await expect(vendorChat.getByTestId('chat-message').filter({ hasText: guestMessage })).toBeVisible({ timeout: 20_000 });
    await expect(vendorChat.getByTestId('chat-message').filter({ hasText: guestMessage })).toHaveAttribute('data-mine', 'false');
    await vendorChat.getByRole('textbox', { name: 'Message', exact: true }).fill(vendorReply);
    await vendorChat.getByRole('button', { name: 'Send message' }).click();
    const vendorBubble = vendorChat.getByTestId('chat-message').filter({ hasText: vendorReply });
    await expect(vendorBubble).toBeVisible({ timeout: 20_000 });
    await expect(vendorBubble).toHaveAttribute('data-mine', 'true');

    // Opening the thread marked the guest message read for the seller.
    const vendorInboxAfter = await apiGet(request, vendorSession.token, '/marketplace/seller-bookings');
    expect((vendorInboxAfter.body ?? []).find((r: any) => r.bookingNumber === bookingNumber)?.unreadMessages).toBe(0);

    // A follow-up arrives in the same thread while the seller detail is open;
    // Refresh pulls the latest conversation without a page reload.
    const secondSend = await apiPost(request, vendorSession.token, `/marketplace/seller-bookings/${bookingId}/messages`, {
      message: followUp,
    });
    expect(secondSend.status, JSON.stringify(secondSend.body)).toBe(201);
    await vendorChat.getByRole('button', { name: 'Refresh messages' }).click();
    await expect(vendorChat.getByTestId('chat-message').filter({ hasText: followUp })).toBeVisible({ timeout: 20_000 });

    // 4) Customer portal: notification with deep link, unread badge, thread reply + bell.
    const customerNotifs = await apiGet(request, customerSession.token, '/portal/notifications?limit=50');
    const customerItems: any[] = Array.isArray(customerNotifs.body) ? customerNotifs.body : customerNotifs.body?.data ?? [];
    const customerMessageNotif = customerItems.find(
      (n: any) =>
        n.event === 'marketplace.message.sent' &&
        String(n.message || '').includes(bookingNumber) &&
        String(n.message || '').includes(vendorReply),
    );
    expect(customerMessageNotif, 'customer new-message notification').toBeTruthy();
    expect(customerMessageNotif.link).toBe(`/customer/marketplace/${bookingId}`);

    const portalList = await apiGet(request, customerSession.token, '/portal/marketplace/bookings');
    expect((portalList.body ?? []).find((r: any) => r.bookingNumber === bookingNumber)?.unreadMessages).toBe(2);

    await resetSession(page);
    await customerLogin(page);
    await page.goto('/customer/marketplace', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: /marketplace bookings/i })).toBeVisible({ timeout: 25_000 });
    const card = page.locator('div.rounded-xl', { hasText: bookingNumber }).first();
    await expect(card).toBeVisible({ timeout: 20_000 });
    await expect(card.getByTestId('unread-messages')).toContainText('2 new messages');
    await card.getByRole('link', { name: bookingNumber, exact: true }).click();
    await page.waitForURL(new RegExp(`/customer/marketplace/${bookingId}`));
    await expect(page.getByTestId('booking-detail')).toBeVisible({ timeout: 20_000 });
    const portalChat = page.getByTestId('booking-chat');
    await expect(portalChat.getByTestId('chat-message').filter({ hasText: guestMessage })).toBeVisible({ timeout: 20_000 });
    await expect(portalChat.getByTestId('chat-message').filter({ hasText: vendorReply })).toBeVisible({ timeout: 20_000 });
    await expect(portalChat.getByTestId('chat-message').filter({ hasText: followUp })).toBeVisible();
    await expect(portalChat.getByTestId('chat-message').filter({ hasText: vendorReply })).toHaveAttribute('data-mine', 'false');
    await portalChat.getByRole('textbox', { name: 'Message', exact: true }).fill('Thanks, see you at 8 AM.');
    await portalChat.getByRole('button', { name: 'Send message' }).click();
    await expect(portalChat.getByTestId('chat-message').filter({ hasText: 'Thanks, see you at 8 AM.' })).toBeVisible({
      timeout: 20_000,
    });

    const portalListAfter = await apiGet(request, customerSession.token, '/portal/marketplace/bookings');
    expect((portalListAfter.body ?? []).find((r: any) => r.bookingNumber === bookingNumber)?.unreadMessages).toBe(0);

    await page.getByRole('button', { name: 'Open notifications' }).click();
    await expect(
      page.getByText(new RegExp(`New message from Demo Fleet Co about booking ${bookingNumber}`)).first(),
    ).toBeVisible({ timeout: 15_000 });

    await cleanupBooking(request, bookingNumber);
  });

  test('access control and read-only admin conversation view', async ({ page, request }) => {
    const listing = await pickRequestListing(request);
    const { bookingId, bookingNumber } = await createRequestBooking(request, listing, 'Phase 6 admin view E2E');
    const guestMessage = 'Admin visibility check message';
    const sent = await apiPost(request, undefined, '/public/marketplace/bookings/messages/send', {
      bookingNumber,
      phone: CUSTOMER.phone,
      message: guestMessage,
    });
    expect(sent.status, JSON.stringify(sent.body)).toBe(201);

    // Wrong phone cannot read the thread.
    const wrong = await apiPost(request, undefined, '/public/marketplace/bookings/messages/list', {
      bookingNumber,
      phone: '9000000000',
    });
    expect(wrong.status).toBe(404);

    // Platform admin can read any thread but cannot post as a party.
    const platform = await loginAs(request, 'platform');
    const adminThread = await apiGet(request, platform.token, `/marketplace/seller-bookings/${bookingId}/messages`);
    expect(adminThread.status).toBe(200);
    expect(adminThread.body.viewerRole).toBe('admin');
    expect(adminThread.body.canSend).toBe(false);
    expect(adminThread.body.messages.some((m: any) => m.body === guestMessage)).toBe(true);
    const adminPost = await apiPost(request, platform.token, `/marketplace/seller-bookings/${bookingId}/messages`, {
      message: 'admin should not send',
    });
    expect(adminPost.status).toBe(403);

    await resetSession(page);
    await staffLogin(page, 'platform');
    await staffGoto(page, 'platform', `/superadmin/marketplace/bookings/${bookingId}`);
    await expect(page.getByTestId('booking-detail')).toBeVisible({ timeout: 20_000 });
    const chat = page.getByTestId('booking-chat');
    await expect(chat.getByTestId('chat-message').filter({ hasText: guestMessage })).toBeVisible({ timeout: 20_000 });
    await expect(chat.getByTestId('chat-readonly')).toBeVisible();
    await expect(chat.getByRole('textbox', { name: 'Message', exact: true })).toHaveCount(0);
    await expect(chat.getByRole('button', { name: 'Send message' })).toHaveCount(0);

    await cleanupBooking(request, bookingNumber);
  });
});

