import { test, expect } from '@playwright/test';
import { API_BASE, apiDelete, apiGet, apiPatch, apiPost, loginAs } from './helpers';

test.describe.configure({ timeout: 120_000 });

test.describe('Meta lead ads OAuth and page/form mapping', () => {
  test('maps a page/form, queues a webhook lead for token-gated retrieval and supports retry', async ({ request }) => {
    const tenant = await loginAs(request, 'tenant');
    const token = `e2e-meta-${Date.now()}`;
    const pageId = `${token}-page`;
    const formId = `${token}-form`;

    const start = await apiGet(request, tenant.token, '/meta/oauth/start');
    expect(start.status).toBe(200);
    expect(typeof start.body.configured).toBe('boolean');
    if (start.body.configured) {
      expect(String(start.body.authorizeUrl)).toContain('facebook.com');
    } else {
      expect(Array.isArray(start.body.missing)).toBe(true);
    }

    const saved = await apiPost(request, tenant.token, '/meta/connections', {
      pageId,
      formId,
      name: 'E2E Meta leads',
      fieldMap: { customer_name: 'name', phone_number: 'phone', ignored: 'drop-me' },
    });
    expect(saved.status, JSON.stringify(saved.body).slice(0, 300)).toBe(201);
    expect(saved.body).toMatchObject({
      pageId,
      formId,
      tokenStatus: 'missing',
      active: true,
    });
    expect(saved.body.fieldMap).toEqual({ customer_name: 'name', phone_number: 'phone' });
    const connectionId = String(saved.body._id);

    const patched = await apiPatch(request, tenant.token, `/meta/connections/${connectionId}`, {
      fieldMap: { full_name: 'name', phone_number: 'phone', email: 'email' },
      active: true,
    });
    expect(patched.status).toBe(200);
    expect(patched.body.fieldMap).toMatchObject({ full_name: 'name', email: 'email' });

    const syncBlocked = await apiPost(request, tenant.token, `/meta/connections/${connectionId}/sync`, {});
    expect(syncBlocked.status).toBe(400);

    const leadgenId = `${token}-leadgen`;
    const hook = await request.post(`${API_BASE.replace(/\/api\/v1\/?$/, '')}/webhook`, {
      data: {
        object: 'page',
        entry: [
          {
            id: pageId,
            changes: [
              {
                field: 'leadgen',
                value: { leadgen_id: leadgenId, form_id: formId, page_id: pageId },
              },
            ],
          },
        ],
      },
    });
    expect(hook.status(), await hook.text()).toBe(200);

    const events = await apiGet(request, tenant.token, '/meta/lead-events?limit=50');
    expect(events.status).toBe(200);
    const event = (events.body.data || []).find((row: any) => row.leadgenId === leadgenId);
    expect(event, 'webhook lead event is visible to the tenant').toBeTruthy();
    expect(['pending_token', 'failed']).toContain(event.status);
    expect(event.companyId).toBe(tenant.user.companyId);

    const retried = await apiPost(request, tenant.token, `/meta/lead-events/${event._id}/retry`, {});
    expect(retried.status).toBe(201);
    expect(['pending_token', 'failed']).toContain(retried.body.status);

    const list = await apiGet(request, tenant.token, '/meta/connections');
    expect(list.body.some((row: any) => String(row._id) === connectionId)).toBe(true);
    const listed = list.body.find((row: any) => String(row._id) === connectionId);
    expect(listed.pageAccessTokenEnc).toBeUndefined();

    const disabled = await apiDelete(request, tenant.token, `/meta/connections/${connectionId}`);
    expect(disabled.status).toBe(200);
    expect(disabled.body.active).toBe(false);
  });
});
