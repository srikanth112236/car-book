import { BadRequestException, ForbiddenException } from '@nestjs/common';
import {
  NotificationTemplateService,
  extractTemplateVariables,
  renderTemplateHtml,
  renderTemplateString,
  samplePayloadFor,
  sanitizeTemplateHtml,
  templateIsLocked,
} from './notification-template.service';
import { notificationEventFor } from './notification-events';

function matchDocs(docs: any[], filter: Record<string, any>) {
  return docs
    .filter((doc) => {
      for (const [key, value] of Object.entries(filter)) {
        if (key === '_id' && value?.$ne !== undefined) continue;
        if (value && typeof value === 'object' && !Array.isArray(value)) {
          continue;
        }
        if (doc[key] !== value) return false;
      }
      return true;
    })
    .sort((a, b) => Number(b.version || 0) - Number(a.version || 0))[0];
}

function makeService(docs: any[] = []) {
  const model: any = {
    findOne: jest.fn((filter: any) => ({
      sort: () => ({ select: () => ({ lean: async () => matchDocs(docs, filter) }), lean: async () => matchDocs(docs, filter) }),
    })),
    find: jest.fn((filter: any) => ({
      sort: () => ({ lean: async () => docs.filter((d) => !filter.key || d.key === filter.key) }),
    })),
    updateMany: jest.fn(async () => ({ modifiedCount: 0 })),
    create: jest.fn(async (doc: any) => ({ _id: 'created1', ...doc })),
  };
  const auditLog: any = { write: jest.fn(async () => undefined) };
  const moduleRef: any = { get: jest.fn() };
  const svc = new NotificationTemplateService(model, auditLog, moduleRef);
  return { svc, model, auditLog };
}

describe('NotificationTemplateService N2 template engine', () => {
  it('renders known variables, reports missing variables and escapes values in HTML', () => {
    const context = { name: 'Asha <Admin>', leadNumber: 'LD-1' };
    expect(renderTemplateString('Lead {{leadNumber}} for {{name}} {{missing}}', context)).toBe(
      'Lead LD-1 for Asha <Admin> ',
    );
    expect(renderTemplateString('{{name}}', context, { escapeValues: true })).toBe(
      'Asha &lt;Admin&gt;',
    );
    expect(renderTemplateHtml('<p onclick="x()">Hi {{name}}</p><script>alert(1)</script>', context)).toBe(
      '<p>Hi Asha &lt;Admin&gt;</p>',
    );
    expect(sanitizeTemplateHtml('<a href="javascript:alert(1)">Open</a>')).toBe('<a href="#">Open</a>');
  });

  it('extracts variables and rejects malformed or prototype variables', () => {
    expect(extractTemplateVariables('Hi {{name}} {{lead.owner}}')).toEqual(['name', 'lead.owner']);
    expect(() => extractTemplateVariables('{{{name}}}')).toThrow(BadRequestException);
    expect(() => extractTemplateVariables('{{__proto__.polluted}}')).toThrow(BadRequestException);
  });

  it('locks system categories from tenant customisation and validates limits', async () => {
    const { svc } = makeService();
    const approval = notificationEventFor('approval.overdue')!;
    expect(templateIsLocked(approval)).toBe(true);
    expect(templateIsLocked(notificationEventFor('lead.created'))).toBe(false);
    await expect(
      svc.saveTenantOverride(
        { companyId: 'comp1', sub: 'u1' } as any,
        'approval.overdue',
        { channel: 'in-app', title: 'Custom', body: 'Nope' },
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);

    const lead = notificationEventFor('lead.created')!;
    expect(() =>
      (svc as any).validateFields(lead, 'in-app', {
        title: 'Hi {{name}}',
        body: 'Unknown {{notInSample}}',
      }),
    ).toThrow(BadRequestException);
    expect(() =>
      (svc as any).validateFields(lead, 'in-app', { title: '', body: 'Body' }),
    ).toThrow(BadRequestException);
    expect(() =>
      (svc as any).validateFields(lead, 'sms', { title: 'Hi', body: 'x'.repeat(1001) }),
    ).toThrow(BadRequestException);
    expect(() =>
      (svc as any).validateFields(lead, 'in-app', {
        title: 'Hi',
        body: 'Body',
        htmlBody: '<p>not allowed</p>',
      }),
    ).toThrow(BadRequestException);
    expect(() =>
      (svc as any).validateFields(lead, 'in-app', {
        title: 'Hi',
        body: 'Body',
        deepLink: 'javascript:alert(1)',
      }),
    ).toThrow(BadRequestException);
    expect(
      (svc as any).validateFields(lead, 'email', {
        title: 'Hi {{name}}',
        body: 'Body {{leadNumber}}',
        htmlBody: '<p>Hi {{name}}</p><script>bad()</script>',
        deepLink: '/admin/leads/{{leadId}}',
      }),
    ).toEqual({
      title: 'Hi {{name}}',
      body: 'Body {{leadNumber}}',
      htmlBody: '<p>Hi {{name}}</p>',
      deepLink: '/admin/leads/{{leadId}}',
    });
  });

  it('resolves tenant override first and falls back to platform default then built-in', async () => {
    const lead = notificationEventFor('lead.created')!;
    const docs = [
      {
        _id: 'platform1',
        scope: 'platform',
        companyId: null,
        key: 'lead.created',
        channel: 'in-app',
        locale: 'en-IN',
        title: 'Platform lead',
        body: 'Platform body',
        status: 'published',
        active: true,
        version: 1,
      },
      {
        _id: 'tenantA1',
        scope: 'tenant',
        companyId: 'tenantA',
        key: 'lead.created',
        channel: 'in-app',
        locale: 'en-IN',
        title: 'Tenant A lead {{name}}',
        body: 'Tenant A body',
        status: 'published',
        active: true,
        version: 1,
      },
    ];
    const { svc } = makeService(docs);
    const resolvedA = await svc.resolve('tenantA', 'lead.created', 'in-app');
    expect(resolvedA?.source).toBe('tenant');
    expect(resolvedA?.fields.title).toBe('Tenant A lead {{name}}');
    const resolvedB = await svc.resolve('tenantB', 'lead.created', 'in-app');
    expect(resolvedB?.source).toBe('platform');
    expect(resolvedB?.fields.title).toBe('Platform lead');
    const renderedB = await svc.renderForEvent('tenantB', 'lead.created', 'in-app', {
      leadId: 'l1',
      name: 'Asha',
      summary: 'New lead Asha',
    });
    expect(renderedB?.title).toBe('Platform lead');
    expect(renderedB?.source).toBe('platform');

    const renderedA = await svc.renderForEvent('tenantA', 'lead.created', 'in-app', {
      leadId: 'l1',
      name: 'Asha Rao',
      summary: 'New lead Asha Rao',
    });
    expect(renderedA?.title).toBe('Tenant A lead Asha Rao');

    const builtin = await svc.resolve('tenantC', 'lead.created', 'sms', 'en-IN');
    expect(builtin?.source).toBe('builtin');
    expect(builtin?.fields).toEqual({ title: lead.title, body: '{{summary}}' });
  });

  it('renders htmlBody only for email and keeps sample payloads rich', async () => {
    const booking = notificationEventFor('booking.confirmed')!;
    const sample = samplePayloadFor(booking);
    expect(sample.bookingNumber).toBe('BK-2026-0001');
    expect(sample.pickup).toBe('Hyderabad');

    const { svc } = makeService([
      {
        _id: 'tpl-email',
        scope: 'platform',
        companyId: null,
        key: 'booking.confirmed',
        channel: 'email',
        locale: 'en-IN',
        title: 'Booking {{bookingNumber}} confirmed',
        body: 'Hi {{customerName}}',
        htmlBody: '<p>Hi {{customerName}}, {{bookingNumber}} is confirmed.</p>',
        status: 'published',
        active: true,
        version: 2,
      },
    ]);
    const rendered = await svc.renderForEvent('comp1', 'booking.confirmed', 'email', sample);
    expect(rendered?.title).toBe('Booking BK-2026-0001 confirmed');
    expect(rendered?.body).toBe('Hi Asha Rao');
    expect(rendered?.htmlBody).toBe('<p>Hi Asha Rao, BK-2026-0001 is confirmed.</p>');
    expect(rendered?.deepLink).toBe('/admin/bookings/sample-booking-id');
  });
});
