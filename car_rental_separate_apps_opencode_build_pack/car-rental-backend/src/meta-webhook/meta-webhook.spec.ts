import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { MetaOAuthService } from './meta-oauth.service';
import { MetaWebhookService, mapMetaLeadFields } from './meta-webhook.service';
import { encryptValue } from '../common/security/field-encryption';

function chainRows(value: any) {
  const query: any = {
    lean: async () => value,
    sort: () => query,
    limit: () => query,
  };
  return query;
}

function oauthService(overrides: { connection?: any; session?: any } = {}) {
  const connections: any = {
    findOne: jest.fn(() => chainRows(overrides.connection ?? null)),
    findOneAndUpdate: jest.fn(async () => ({ _id: 'c1', ...(overrides.connection || {}) })),
    updateOne: jest.fn(async () => ({ modifiedCount: 1 })),
  };
  const sessions: any = {
    create: jest.fn(async (row: any) => row),
    findOne: jest.fn(() => chainRows(overrides.session ?? null)),
  };
  const leadEvents: any = { find: jest.fn(() => chainRows([])) };
  const audit: any = { write: jest.fn(async () => undefined) };
  const webhook: any = {
    pullConnectionLeads: jest.fn(async () => ({ forms: 1, pulled: 1, created: 1, skipped: 0, failed: 0 })),
    retryEvent: jest.fn(async () => ({ _id: 'e1', status: 'created' })),
  };
  const svc = new MetaOAuthService(
    { get: () => undefined } as any,
    connections,
    sessions,
    leadEvents,
    audit,
    webhook,
  );
  return { svc, connections, sessions, audit, webhook };
}

function webhookService(connection: any = null) {
  const connections: any = {
    findOne: jest.fn(() => chainRows(connection)),
    updateOne: jest.fn(async () => ({ modifiedCount: 1 })),
  };
  const leadEvents: any = {
    findOne: jest.fn(() => chainRows(null)),
    findOneAndUpdate: jest.fn(async () => ({ _id: 'e1', status: 'created' })),
  };
  const crm: any = { createLead: jest.fn(async () => ({ _id: 'lead1' })) };
  const svc = new MetaWebhookService(
    {
      get: (key: string) =>
        key === 'app.metaWebhookVerifyToken' ? process.env.META_WEBHOOK_VERIFY_TOKEN : undefined,
    } as any,
    connections,
    leadEvents,
    crm,
  );
  return { svc, connections, leadEvents, crm };
}

const user: any = {
  sub: 'u1',
  email: 'owner@example.com',
  companyId: 'comp1',
  branchIds: [],
  allBranches: true,
  permissions: ['settings.manage'],
  roleIds: [],
  isTenantAdmin: true,
};

describe('Meta lead field mapping', () => {
  it('applies configured field maps over defaults and normalises Indian phones', () => {
    const mapped = mapMetaLeadFields(
      {
        full_name: 'Default Name',
        customer_name: 'Asha Rao',
        phone_number: '+91 98765 43210',
        email: 'asha@example.com',
        city_name: 'Bengaluru',
        campaign_name: 'Monsoon',
      },
      { customer_name: 'name', email: 'notes' },
    );
    expect(mapped).toMatchObject({
      name: 'Asha Rao',
      phone: '9876543210',
      city: 'Bengaluru',
      campaign: 'Monsoon',
      notesExtra: 'asha@example.com',
    });
  });
});

describe('MetaOAuthService', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('reports missing app credentials instead of returning a broken OAuth URL', async () => {
    delete process.env.META_APP_ID;
    delete process.env.META_APP_SECRET;
    const { svc } = oauthService();
    await expect(svc.oauthStart(user)).resolves.toMatchObject({
      configured: false,
      authorizeUrl: null,
      missing: ['META_APP_ID', 'META_APP_SECRET'],
    });
  });

  it('signs OAuth state, rejects tampering and accepts a valid state', async () => {
    process.env.META_APP_ID = 'app1';
    process.env.META_APP_SECRET = 'secret1';
    process.env.META_OAUTH_STATE_SECRET = 'state-secret';
    const { svc, audit } = oauthService();
    const started: any = await svc.oauthStart(user);
    expect(started.configured).toBe(true);
    const url = new URL(started.authorizeUrl);
    expect(url.searchParams.get('scope')).toContain('leads_retrieval');
    const state = String(url.searchParams.get('state'));
    expect(svc.verifyState(state)).toMatchObject({ companyId: 'comp1', userId: 'u1' });
    expect(() => svc.verifyState(`${state}x`)).toThrow(BadRequestException);
    expect(audit.write).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'meta.oauth_started' }),
    );
  });

  it('returns OAuth session pages without leaking page tokens', async () => {
    const { svc } = oauthService({
      session: {
        sessionId: 's1',
        companyId: 'comp1',
        userId: 'u1',
        expiresAt: new Date(Date.now() + 60_000),
        oauthUserName: 'Owner',
        pages: [{ id: 'p1', name: 'Page One', accessTokenEnc: encryptValue('page-token') }],
      },
    });
    const result: any = await svc.getSession(user, 's1');
    expect(result.pages).toEqual([{ id: 'p1', name: 'Page One' }]);
    expect(JSON.stringify(result)).not.toContain('page-token');
  });

  it('rejects a session owned by another user', async () => {
    const { svc } = oauthService({
      session: {
        sessionId: 's1',
        companyId: 'comp1',
        userId: 'other',
        expiresAt: new Date(Date.now() + 60_000),
        pages: [],
      },
    });
    await expect(svc.getSession(user, 's1')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('connects a manual page/form mapping with sanitized field map', async () => {
    const { svc, connections, audit } = oauthService();
    const saved: any = await svc.connect(user, {
      pageId: 'page1',
      formId: 'form1',
      name: 'Facebook leads',
      fieldMap: { customer_name: 'name', phone_number: 'phone', evil: 'dropped' },
    });
    const [filter, update] = connections.findOneAndUpdate.mock.calls[0];
    expect(filter).toMatchObject({ companyId: 'comp1', pageId: 'page1', formId: 'form1' });
    expect(update.$set.tokenStatus).toBe('missing');
    expect(update.$set.fieldMap).toEqual({ customer_name: 'name', phone_number: 'phone' });
    expect(saved.tokenConfigured).toBe(false);
    expect(audit.write).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'meta.connection_saved' }),
    );
  });

  it('syncs a connected page through the lead retrieval path', async () => {
    const { svc, connections, webhook } = oauthService({
      connection: {
        _id: 'c1',
        companyId: 'comp1',
        pageId: 'page1',
        formId: 'form1',
        pageAccessTokenEnc: encryptValue('page-token'),
      },
    });
    const result = await svc.syncConnection(user, 'c1');
    expect(result).toMatchObject({ created: 1 });
    expect(webhook.pullConnectionLeads).toHaveBeenCalledWith(
      expect.objectContaining({ pageId: 'page1' }),
      'page-token',
    );
    expect(connections.updateOne).toHaveBeenCalled();
  });

  it('refuses to sync a connection that has no OAuth token', async () => {
    const { svc } = oauthService({
      connection: { _id: 'c1', companyId: 'comp1', pageId: 'page1', formId: 'form1' },
    });
    await expect(svc.syncConnection(user, 'c1')).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('MetaWebhookService lead retrieval', () => {
  const originalEnv = { ...process.env };
  afterEach(() => {
    process.env = { ...originalEnv };
    jest.restoreAllMocks();
  });

  it('verifies webhook subscriptions with the configured verify token', () => {
    process.env.META_WEBHOOK_VERIFY_TOKEN = 'verify-me';
    const { svc } = webhookService();
    expect(svc.verifySubscription('subscribe', 'verify-me', 'challenge-1')).toBe('challenge-1');
    expect(() => svc.verifySubscription('subscribe', 'wrong', 'c')).toThrow(ForbiddenException);
  });

  it('retrieves a lead with the connection page token, maps fields and creates a CRM lead', async () => {
    process.env.META_APP_SECRET = 'app-secret';
    const connection = {
      _id: 'c1',
      companyId: 'comp1',
      pageId: 'page1',
      formId: 'form1',
      pageName: 'Page One',
      pageAccessTokenEnc: encryptValue('page-token'),
      fieldMap: { customer_name: 'name' },
    };
    const { svc, crm, leadEvents } = webhookService(connection);
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        created_time: '2026-12-15T10:00:00+0000',
        field_data: [
          { name: 'customer_name', values: ['Asha Rao'] },
          { name: 'phone_number', values: ['+91 9876543210'] },
          { name: 'email', values: ['asha@example.com'] },
          { name: 'city_name', values: ['Bengaluru'] },
        ],
      }),
    } as any);
    const payload = {
      object: 'page',
      entry: [
        {
          id: 'page1',
          changes: [
            { field: 'leadgen', value: { leadgen_id: 'leadgen-1', form_id: 'form1', page_id: 'page1' } },
          ],
        },
      ],
    };
    const rawBody = Buffer.from(JSON.stringify(payload));
    const crypto = require('crypto');
    const signature = `sha256=${crypto.createHmac('sha256', 'app-secret').update(rawBody).digest('hex')}`;
    const result = await svc.handleEvent(payload, { rawBody, signature });
    expect(result.success).toBe(true);
    expect(fetchMock).toHaveBeenCalled();
    expect(String(fetchMock.mock.calls[0][0])).toContain('/leadgen-1');
    expect(crm.createLead).toHaveBeenCalledWith(
      expect.objectContaining({ companyId: 'comp1', permissions: ['leads.create'] }),
      expect.objectContaining({
        name: 'Asha Rao',
        phone: '9876543210',
        email: 'asha@example.com',
        pickup: 'Bengaluru',
        source: 'meta',
      }),
    );
    expect(leadEvents.findOneAndUpdate).toHaveBeenCalledWith(
      { leadgenId: 'leadgen-1' },
      expect.objectContaining({
        $set: expect.objectContaining({ status: 'created', leadId: 'lead1' }),
      }),
      expect.objectContaining({ upsert: true }),
    );
  });

  it('rejects a webhook with an invalid signature', async () => {
    process.env.META_APP_SECRET = 'app-secret';
    const { svc } = webhookService();
    const payload = { object: 'page', entry: [] };
    await expect(
      svc.handleEvent(payload, { rawBody: Buffer.from('{}'), signature: 'sha256=bad' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('records unmapped leadgen events for later retry', async () => {
    const { svc, leadEvents, crm } = webhookService(null);
    await svc.handleEvent({
      object: 'page',
      entry: [
        {
          id: 'unknown-page',
          changes: [{ field: 'leadgen', value: { leadgen_id: 'leadgen-2', form_id: 'f2' } }],
        },
      ],
    });
    expect(crm.createLead).not.toHaveBeenCalled();
    expect(leadEvents.findOneAndUpdate).toHaveBeenCalledWith(
      { leadgenId: 'leadgen-2' },
      expect.objectContaining({
        $set: expect.objectContaining({ status: 'unmapped', pageId: 'unknown-page' }),
      }),
      expect.objectContaining({ upsert: true }),
    );
  });
});
