import { test, expect } from '@playwright/test';
import { API_BASE, COMPANY_ID, apiDelete, apiGet, auth, loginAs } from './helpers';

const ORIGIN = API_BASE.replace(/\/api\/v1\/?$/, '');
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

test.describe('C1 media storage and signed delivery', () => {
  test('public image and private KYC media round-trip through the media routes', async ({ request }) => {
    const tenant = await loginAs(request, 'tenant');

    const publicRes = await request.post(`${API_BASE}/uploads/public-image`, {
      headers: auth(tenant.token),
      multipart: {
        file: { name: 'e2e-public.png', mimeType: 'image/png', buffer: PNG },
        purpose: 'e2e-media',
      },
    });
    expect(publicRes.status()).toBe(201);
    const publicBody = await publicRes.json();
    expect(publicBody.url).toContain('/api/v1/media/public/');
    const publicFetch = await request.get(`${ORIGIN}${publicBody.url}`);
    expect(publicFetch.status()).toBe(200);
    expect(publicFetch.headers()['content-type']).toContain('image/png');
    expect(await publicFetch.body()).toEqual(PNG);

    const privateRes = await request.post(`${API_BASE}/uploads`, {
      headers: auth(tenant.token),
      multipart: {
        file: { name: 'e2e-kyc.png', mimeType: 'image/png', buffer: PNG },
        purpose: 'e2e-media',
      },
    });
    expect(privateRes.status()).toBe(201);
    const privateBody = await privateRes.json();
    expect(privateBody.url).toContain('/api/v1/media/private/vehicle/');
    expect(privateBody.url).toContain('token=');

    try {
      const privateFetch = await request.get(`${ORIGIN}${privateBody.url}`);
      expect(privateFetch.status()).toBe(200);
      expect(privateFetch.headers()['content-type']).toContain('image/png');
      expect(await privateFetch.body()).toEqual(PNG);

      const noToken = await request.get(`${ORIGIN}${privateBody.url.split('?')[0]}`);
      expect(noToken.status()).toBe(401);
      const tampered = await request.get(`${ORIGIN}${privateBody.url.replace(/token=[^&]+/, 'token=tampered')}`);
      expect(tampered.status()).toBe(401);

      const metadata = await apiGet(request, tenant.token, `/uploads/${encodeURIComponent(privateBody.id)}`);
      expect(metadata.status).toBe(200);
      expect(metadata.body?.companyId).toBe(COMPANY_ID);
    } finally {
      if (privateBody?.id) {
        const removed = await apiDelete(request, tenant.token, `/uploads/${encodeURIComponent(privateBody.id)}`);
        expect(removed.status).toBe(200);
        expect(removed.body?.deleted).toBe(true);
        const afterDelete = await request.get(`${ORIGIN}${privateBody.url}`);
        expect(afterDelete.status()).toBe(404);
      }
    }
  });
});
