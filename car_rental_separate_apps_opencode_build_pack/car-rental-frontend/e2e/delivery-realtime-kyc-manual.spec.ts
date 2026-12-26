import { test, expect } from '@playwright/test';
import {
  API_BASE,
  BLR,
  RIDERS,
  adminAuthHeaders,
  apiRiderOffline,
  assertNoHorizontalOverflow,
  assertNoPageErrors,
  attachErrorMonitor,
  riderLoginViaUi,
  riderTokenFromPage,
} from './helpers/realtime-e2e';

test.describe.configure({ mode: 'serial' });

test('manual-entry KYC: format-checked numbers, vehicle format, manual-entry bypass onboarding, admin-visible provider label, go online', async ({
  page,
  request,
}) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 390, height: 844 });
  const monitor = attachErrorMonitor(page, 'manual-kyc');
  let token = '';
  try {
    token = await riderLoginViaUi(page, RIDERS.onboard.phone, BLR.pickup);
    await page.getByTestId('rider-nav-documents').click();
    await expect(page.getByTestId('rider-documents-page')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('rider-onboarding-status')).toHaveAttribute('data-can-go-online', 'false');
    await expect(page.getByTestId('rider-vehicle-form')).toBeVisible();

    // Server-side format authority (client validation cannot be bypassed with a raw API call).
    const badDocRes = await request.post(`${API_BASE}/rider/documents`, {
      headers: {
        Authorization: `Bearer ${token}`,
        'Idempotency-Key': `e2e-bad-doc-${Date.now().toString(36)}`,
      },
      data: { type: 'aadhaar', number: '123', fileReference: 'upload:rider/bad-aadhaar.jpg' },
    });
    expect(badDocRes.status()).toBe(400);
    expect((await badDocRes.json())?.code).toBe('INVALID_DOCUMENT_NUMBER');

    const badVehicleRes = await request.post(`${API_BASE}/rider/vehicles`, {
      headers: {
        Authorization: `Bearer ${token}`,
        'Idempotency-Key': `e2e-bad-veh-${Date.now().toString(36)}`,
      },
      data: { vehicleClass: '2W', registrationNumber: 'KA01AB12', capacityKg: 25, capacityCbm: 0.12 },
    });
    expect(badVehicleRes.status()).toBe(400);
    expect((await badVehicleRes.json())?.code).toBe('INVALID_VEHICLE_REGISTRATION');

    // Volume capacity (CBM) is mandatory on new vehicles and validated server-side.
    const badCbmRes = await request.post(`${API_BASE}/rider/vehicles`, {
      headers: {
        Authorization: `Bearer ${token}`,
        'Idempotency-Key': `e2e-bad-veh-cbm-${Date.now().toString(36)}`,
      },
      data: { vehicleClass: '2W', registrationNumber: 'KA01AB1234', capacityKg: 25 },
    });
    expect(badCbmRes.status()).toBe(400);
    expect(JSON.stringify(await badCbmRes.json())).toMatch(/capacityCbm/i);
    const zeroCbmRes = await request.post(`${API_BASE}/rider/vehicles`, {
      headers: {
        Authorization: `Bearer ${token}`,
        'Idempotency-Key': `e2e-zero-veh-cbm-${Date.now().toString(36)}`,
      },
      data: { vehicleClass: '2W', registrationNumber: 'KA01AB1234', capacityKg: 25, capacityCbm: 0 },
    });
    expect(zeroCbmRes.status()).toBe(400);
    expect(JSON.stringify(await zeroCbmRes.json())).toMatch(/capacityCbm/i);
    await expect(page.getByTestId('rider-vehicle-item')).toHaveCount(0);

    // Vehicle registration format and volume capacity are validated on the client before submit.
    await page.getByTestId('rider-vehicle-registration').fill('KA01AB12');
    await page.getByTestId('rider-vehicle-capacity-cbm').fill('0.25');
    await page.getByTestId('rider-vehicle-submit').click();
    await expect(page.getByTestId('rider-documents-error')).toContainText(/Registration number must be a valid Indian format/i);
    await page.getByTestId('rider-vehicle-registration').fill('KA08E9118');
    await page.getByTestId('rider-vehicle-capacity-cbm').fill('');
    await page.getByTestId('rider-vehicle-submit').click();
    await expect(page.getByTestId('rider-documents-error')).toContainText(/Volume capacity.*required/i);
    await page.getByTestId('rider-vehicle-capacity-cbm').fill('0.25');
    await page.getByTestId('rider-vehicle-submit').click();
    await expect(page.getByTestId('rider-documents-notice')).toContainText('KA08E9118 registered', {
      timeout: 20_000,
    });
    await expect(page.getByTestId('rider-vehicle-item')).toContainText('KA08E9118');
    await expect(page.getByTestId('rider-vehicle-item')).toContainText('0.25 cbm');

    // Existing vehicle capacity can be corrected through the ownership-scoped, idempotent PATCH route.
    const vehiclesRes = await request.get(`${API_BASE}/rider/vehicles`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(vehiclesRes.status()).toBe(200);
    const [ownedVehicle] = await vehiclesRes.json();
    expect(ownedVehicle).toMatchObject({ registrationNumber: 'KA08E9118', capacityCbm: 0.25 });
    const patchRes = await request.patch(`${API_BASE}/rider/vehicles/${ownedVehicle.vehicleId}`, {
      headers: {
        Authorization: `Bearer ${token}`,
        'Idempotency-Key': `e2e-veh-cbm-patch-${Date.now().toString(36)}`,
      },
      data: { capacityCbm: 0.35 },
    });
    expect(patchRes.status()).toBe(200);
    expect(await patchRes.json()).toMatchObject({ vehicleId: ownedVehicle.vehicleId, capacityCbm: 0.35 });
    const badPatchRes = await request.patch(`${API_BASE}/rider/vehicles/${ownedVehicle.vehicleId}`, {
      headers: {
        Authorization: `Bearer ${token}`,
        'Idempotency-Key': `e2e-veh-cbm-patch-bad-${Date.now().toString(36)}`,
      },
      data: { capacityCbm: 0 },
    });
    expect(badPatchRes.status()).toBe(400);

    // Document number format validation + manual-entry bypass for the first document.
    await page.getByTestId('rider-doc-type-aadhaar').click();
    await page.getByTestId('rider-doc-number').fill('123');
    await page.getByTestId('rider-doc-ref').fill('upload:rider/aadhaar.jpg');
    await page.getByTestId('rider-doc-submit').click();
    await expect(page.getByTestId('rider-documents-error')).toContainText(/Aadhaar number must be 12 digits/i);
    await expect(page.getByTestId('rider-doc-item')).toHaveCount(0);

    await page.getByTestId('rider-doc-number').fill('1234 5678 9012');
    await page.getByTestId('rider-doc-submit').click();
    await expect(page.getByTestId('rider-documents-notice')).toContainText(/Aadhaar submitted \(Verified\)/i, {
      timeout: 20_000,
    });
    const firstDoc = page.getByTestId('rider-doc-item').first();
    await expect(firstDoc).toContainText('Aadhaar');
    await expect(firstDoc).toContainText('********9012');
    await expect(firstDoc).toContainText('Manual entry accepted - registry/API verification pending.');

    // Remaining KYC + vehicle documents entered manually with valid formats.
    const docs = [
      { type: 'pan', label: 'PAN', number: 'ABCDE1234F', ref: 'upload:rider/pan.jpg', expiry: '' },
      { type: 'driving_licence', label: 'Driving licence', number: 'ka0120110001234', ref: 'upload:rider/dl.jpg', expiry: '2030-12-31' },
      { type: 'rc', label: 'Vehicle RC', number: 'KA08E9118', ref: 'upload:rider/rc.jpg', expiry: '2030-12-31' },
      { type: 'insurance', label: 'Vehicle insurance', number: 'POL-2026-001', ref: 'upload:rider/insurance.jpg', expiry: '2030-12-31' },
      { type: 'puc', label: 'PUC certificate', number: 'PUC-2026-001', ref: 'upload:rider/puc.jpg', expiry: '2030-12-31' },
      { type: 'selfie', label: 'Selfie', number: '', ref: 'upload:rider/selfie.jpg', expiry: '' },
    ];
    for (const doc of docs) {
      await page.getByTestId(`rider-doc-type-${doc.type}`).click();
      if (doc.number) await page.getByTestId('rider-doc-number').fill(doc.number);
      await page.getByTestId('rider-doc-ref').fill(doc.ref);
      if (doc.expiry) await page.getByTestId('rider-doc-expiry').fill(doc.expiry);
      await page.getByTestId('rider-doc-submit').click();
      await expect(page.getByTestId('rider-documents-notice')).toContainText(
        new RegExp(`${doc.label} submitted \\(Verified\\)`, 'i'),
        { timeout: 20_000 },
      );
      await expect(page.getByTestId('rider-documents-error')).toHaveCount(0);
    }

    await expect(page.getByTestId('rider-doc-item')).toHaveCount(7);
    await page.getByRole('button', { name: /Refresh/i }).click();
    await expect(page.getByTestId('rider-onboarding-status')).toHaveAttribute('data-can-go-online', 'true', {
      timeout: 20_000,
    });
    await expect(page.getByTestId('rider-onboarding-status')).not.toContainText(/Complete these before going online/i);

    // Everything is persisted as manual-entry records (visible to admin/ops; not a live registry check).
    const adminRes = await request.get(`${API_BASE}/admin/riders/${RIDERS.onboard.riderId}`, {
      headers: await adminAuthHeaders(request),
    });
    expect(adminRes.status()).toBe(200);
    const adminRider = await adminRes.json();
    expect(adminRider.kycStatus).toBe('approved');
    expect(adminRider.vehicles).toEqual([
      expect.objectContaining({ registrationNumber: 'KA08E9118', vehicleClass: '2W', capacityCbm: 0.35 }),
    ]);
    expect(adminRider.documents.length).toBe(7);
    const manualDocs = adminRider.documents.filter(
      (doc: any) => doc.verificationProvider === 'manual-entry-kyc',
    );
    expect(manualDocs.length).toBeGreaterThanOrEqual(6);
    expect(JSON.stringify(adminRider)).not.toContain('123456789012');

    // Manual-entry KYC bypass unlocks shift online (offline cleanup immediately after).
    await page.getByTestId('rider-nav-shift').click();
    await expect(page.getByTestId('rider-shift-page')).toBeVisible({ timeout: 20_000 });
    const availability = page.getByTestId('rider-availability-panel');
    await expect(availability).toHaveAttribute('data-can-go-online', 'true', { timeout: 20_000 });
    await page.getByTestId('rider-go-online').click();
    await expect(availability).toHaveAttribute('data-status', /ONLINE|IDLE/, { timeout: 20_000 });
    await page.getByTestId('rider-go-offline').click();
    await expect(availability).toHaveAttribute('data-status', 'OFFLINE', { timeout: 15_000 });
    await assertNoHorizontalOverflow(page, 'rider manual KYC shift');
    assertNoPageErrors(monitor);
  } finally {
    if (token) await apiRiderOffline(request, token).catch(() => undefined);
  }
});
