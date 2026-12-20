import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RiderApiError, riderAppApi } from '../api/rider-app.api';
import { RiderAuthScreen } from '../components/RiderAuthScreen';
import {
  clearRiderSession,
  documentExpiryLabel,
  documentExpiryTone,
  documentStatusLabel,
  documentTypeLabel,
  formatRiderDate,
  formatRiderMoney,
  formatRiderRelativeTime,
  getOrCreateRiderDeviceId,
  isValidRiderOtp,
  isValidRiderPhone,
  ledgerTypeLabel,
  notificationDeepLink,
  notificationTypeLabel,
  penaltyStatusLabel,
  penaltyTypeLabel,
  planDurationLabel,
  planStatusLabel,
  readRiderOfflineSnapshot,
  readRiderRefreshToken,
  readRiderToken,
  riderAppNavItems,
  saveRiderOfflineSnapshot,
  saveRiderSession,
  validateAppealForm,
  validateDocumentForm,
  validateVehicleForm,
} from './rider-app-view';

const NOW_MS = Date.parse('2026-12-19T10:00:00.000Z');

function memoryStorage() {
  const store = new Map<string, string>();
  return {
    getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
    setItem: (key: string, value: string) => void store.set(key, String(value)),
    removeItem: (key: string) => void store.delete(key),
    clear: () => store.clear(),
  };
}

describe('rider PWA view helpers (Chunk 5.10)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('formats labels, dates, money, document expiry and notification deep links', () => {
    expect(planStatusLabel('renewal_due')).toBe('Renewal due');
    expect(planStatusLabel('cancelled_at_period_end')).toBe('Cancels at period end');
    expect(planStatusLabel('unknown_status')).toBe('unknown status');
    expect(planDurationLabel('daily')).toBe('Daily');
    expect(planDurationLabel('weekly')).toBe('Weekly');
    expect(planDurationLabel('monthly')).toBe('Monthly');
    expect(planDurationLabel('custom')).toBe('Custom');

    expect(documentTypeLabel('driving_licence')).toBe('Driving licence');
    expect(documentTypeLabel('custom_doc')).toBe('custom doc');
    expect(documentStatusLabel('approved')).toBe('Approved');
    expect(documentStatusLabel('weird')).toBe('weird');
    expect(documentExpiryLabel({ expiryState: 'valid', daysUntilExpiry: 3, expiresAt: '2026-12-22T00:00:00.000Z' })).toContain(
      'Expires in 3 days',
    );
    expect(documentExpiryLabel({ expiryState: 'expiring_soon', daysUntilExpiry: 1, expiresAt: '2026-12-20T00:00:00.000Z' })).toContain(
      'Expires in 1 day',
    );
    expect(documentExpiryLabel({ expiryState: 'expired', expiresAt: '2026-12-01T00:00:00.000Z' })).toBe('Expired');
    expect(documentExpiryLabel({})).toBe('No expiry recorded');
    expect(documentExpiryTone('expired')).toBe('danger');
    expect(documentExpiryTone('expiring_soon')).toBe('warn');
    expect(documentExpiryTone('valid')).toBe('ok');
    expect(documentExpiryTone(undefined)).toBe('muted');

    expect(formatRiderMoney(1234.5)).toBe('₹1234.50');
    expect(formatRiderMoney('bad')).toBe('—');
    expect(formatRiderDate(undefined)).toBe('—');
    expect(formatRiderDate('not-a-date')).toBe('—');
    expect(formatRiderDate('2026-12-19T10:00:00.000Z')).toMatch(/19/);
    expect(formatRiderRelativeTime(new Date(NOW_MS - 10_000).toISOString(), NOW_MS)).toBe('just now');
    expect(formatRiderRelativeTime(new Date(NOW_MS - 5 * 60_000).toISOString(), NOW_MS)).toBe('5m ago');
    expect(formatRiderRelativeTime(new Date(NOW_MS - 2 * 3600_000).toISOString(), NOW_MS)).toBe('2h ago');
    expect(formatRiderRelativeTime(new Date(NOW_MS - 2 * 86400_000).toISOString(), NOW_MS)).toBe('2d ago');
    expect(formatRiderRelativeTime('nope', NOW_MS)).toBe('—');

    expect(ledgerTypeLabel('job_earning')).toBe('Job earning');
    expect(ledgerTypeLabel('reversal')).toBe('Penalty reversal');
    expect(penaltyStatusLabel('appealed')).toBe('Appeal pending');
    expect(penaltyTypeLabel('post_accept_cancel')).toBe('Cancellation after accept');
    expect(notificationTypeLabel('delivery.rider.document_expiring')).toBe('Document reminder');
    expect(notificationTypeLabel('delivery.something_new')).toBe('something new');
    expect(notificationDeepLink({ deepLink: '/rider/documents' })).toBe('/rider/documents');
    expect(notificationDeepLink({ deepLink: '/admin/delivery' })).toBeUndefined();
    expect(notificationDeepLink(null)).toBeUndefined();

    expect(riderAppNavItems().map((item) => item.to)).toEqual([
      '/rider',
      '/rider/jobs',
      '/rider/earnings',
      '/rider/plan',
      '/rider/shift',
      '/rider/documents',
      '/rider/inbox',
      '/rider/support',
    ]);
  });

  it('validates phone/OTP, document, vehicle and appeal forms honestly', () => {
    expect(isValidRiderPhone('9876543210')).toBe(true);
    expect(isValidRiderPhone('5876543210')).toBe(false);
    expect(isValidRiderPhone('98765')).toBe(false);
    expect(isValidRiderOtp('123456')).toBe(true);
    expect(isValidRiderOtp('1234')).toBe(true);
    expect(isValidRiderOtp('123')).toBe(false);
    expect(isValidRiderOtp('12ab')).toBe(false);

    expect(validateDocumentForm({ type: 'aadhaar', fileReference: 'upload:a.jpg' })).toBeNull();
    expect(validateDocumentForm({ type: 'aadhaar', fileReference: 'upload:a.jpg', expiresAt: '2099-12-31' })).toBeNull();
    expect(validateDocumentForm({ type: 'bad', fileReference: 'upload:a.jpg' })).toContain('document type');
    expect(validateDocumentForm({ type: 'pan', fileReference: '' })).toContain('reference');
    expect(validateDocumentForm({ type: 'pan', fileReference: 'upload:a.jpg', expiresAt: 'nope' })).toContain('Expiry');
    expect(validateDocumentForm({ type: 'pan', fileReference: 'upload:a.jpg', expiresAt: '2000-01-01' })).toContain('future');

    expect(validateVehicleForm({ vehicleClass: '2W', registrationNumber: 'ka01ab1234', capacityKg: '25' })).toBeNull();
    expect(validateVehicleForm({ vehicleClass: 'JCB', registrationNumber: 'KA01AB1234', capacityKg: '25' })).toContain('vehicle class');
    expect(validateVehicleForm({ vehicleClass: '2W', registrationNumber: 'AB', capacityKg: '25' })).toContain('Registration');
    expect(validateVehicleForm({ vehicleClass: '2W', registrationNumber: 'KA01AB1234', capacityKg: '0' })).toContain('Capacity');
    expect(validateVehicleForm({ vehicleClass: '2W', registrationNumber: 'KA01AB1234', capacityKg: '5000' })).toContain('Capacity');

    expect(validateAppealForm({ reason: 'Customer changed address after I arrived' })).toBeNull();
    expect(validateAppealForm({ reason: 'too short' })).toContain('10 characters');
    expect(validateAppealForm({ reason: 'x'.repeat(501) })).toContain('500 characters');
  });

  it('persists rider session tokens, device id and offline snapshot safely', () => {
    const localStorage = memoryStorage();
    const dispatchEvent = vi.fn();
    vi.stubGlobal('window', { localStorage, dispatchEvent });
    expect(readRiderToken()).toBe('');
    expect(readRiderRefreshToken()).toBe('');
    saveRiderSession({ accessToken: 'rider-token-1', refreshToken: 'refresh-1' });
    expect(readRiderToken()).toBe('rider-token-1');
    expect(readRiderRefreshToken()).toBe('refresh-1');
    expect(dispatchEvent).toHaveBeenCalled();

    const deviceId = getOrCreateRiderDeviceId();
    expect(deviceId).toMatch(/^rider-pwa-/);
    expect(getOrCreateRiderDeviceId()).toBe(deviceId);

    saveRiderOfflineSnapshot({ fullName: 'Asha', today: 120.5, planStatus: 'active', unreadCount: 2 });
    const snapshot = readRiderOfflineSnapshot();
    expect(snapshot).toMatchObject({ fullName: 'Asha', today: 120.5, planStatus: 'active', unreadCount: 2 });
    expect(Number.isFinite(Date.parse(snapshot!.savedAt))).toBe(true);

    clearRiderSession();
    expect(readRiderToken()).toBe('');
    expect(readRiderRefreshToken()).toBe('');
  });

  it('renders the rider OTP sign-in screen with accessible fields', () => {
    const html = renderToStaticMarkup(createElement(RiderAuthScreen, { onSession: () => undefined }));
    expect(html).toContain('data-testid="rider-auth-screen"');
    expect(html).toContain('aria-label="Rider mobile number"');
    expect(html).toContain('data-testid="rider-request-otp"');
    expect(html).toContain('data-testid="rider-verify-otp"');
    expect(html).toContain('Sign in with phone OTP');
  });

  it('rider app API client sends auth/idempotency headers and maps selected errors', async () => {
    const fetchMock = vi.fn(async (url: string, init: any) => {
      if (url.endsWith('/rider/auth/otp/request')) {
        expect(JSON.parse(init.body)).toMatchObject({ phone: '9876543210', deviceId: 'dev_1' });
        return new Response(
          JSON.stringify({ requestId: 'rotp_1', expiresAt: '2026-12-19T10:05:00.000Z', channel: 'sms', resendAfterSec: 60 }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/rider/auth/otp/verify')) {
        expect(init.headers['Idempotency-Key']).toBe('idem-verify-1');
        return new Response(
          JSON.stringify({ accessToken: 'at_1', refreshToken: 'rt_1', expiresIn: 900, riderId: 'rider_1' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/rider/subscription/current')) {
        return new Response(JSON.stringify({ code: 'SUBSCRIPTION_NOT_FOUND', message: 'none' }), {
          status: 404,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/rider/penalties/pen_1/appeal')) {
        expect(init.headers.Authorization).toBe('Bearer at_1');
        expect(init.headers['Idempotency-Key']).toBe('idem-appeal-1');
        expect(JSON.parse(init.body)).toEqual({ reason: 'Customer changed address', evidenceRefs: ['photo:1'] });
        return new Response(
          JSON.stringify({ penaltyId: 'pen_1', riderId: 'rider_1', type: 'no_show', amount: 20, status: 'appealed' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/rider/notifications/read-all')) {
        expect(init.headers.Authorization).toBe('Bearer at_1');
        expect(init.headers['Idempotency-Key']).toBe('idem-read-all');
        return new Response(JSON.stringify({ ok: true, status: 'read' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/rider/me')) {
        return new Response(JSON.stringify({ code: 'RIDER_SUSPENDED', message: 'Rider suspended' }), {
          status: 403,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({}), { status: 200, headers: { 'Content-Type': 'application/json' } });
    });
    vi.stubGlobal('fetch', fetchMock);

    const otp = await riderAppApi.requestOtp({ phone: '9876543210', deviceId: 'dev_1', channel: 'sms' });
    expect(otp.requestId).toBe('rotp_1');
    const session = await riderAppApi.verifyOtp(
      { phone: '9876543210', otp: '123456', deviceId: 'dev_1', otpRequestId: 'rotp_1' },
      'idem-verify-1',
    );
    expect(session).toMatchObject({ accessToken: 'at_1', refreshToken: 'rt_1', riderId: 'rider_1' });
    await expect(riderAppApi.getCurrentSubscription('at_1')).resolves.toBeNull();
    await expect(
      riderAppApi.appealPenalty(
        'at_1',
        'pen_1',
        { reason: 'Customer changed address', evidenceRefs: ['photo:1'] },
        'idem-appeal-1',
      ),
    ).resolves.toMatchObject({ status: 'appealed' });
    await expect(riderAppApi.markAllNotificationsRead('at_1', 'idem-read-all')).resolves.toMatchObject({
      ok: true,
      status: 'read',
    });
    await expect(riderAppApi.getMe('at_1')).rejects.toMatchObject({
      name: 'RiderApiError',
      status: 403,
      code: 'RIDER_SUSPENDED',
      message: 'Rider suspended',
    });
    await expect(riderAppApi.getMe('at_1')).rejects.toBeInstanceOf(RiderApiError);
  });
});
