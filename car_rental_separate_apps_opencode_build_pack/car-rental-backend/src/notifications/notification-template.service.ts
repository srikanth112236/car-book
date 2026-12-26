import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ModuleRef } from '@nestjs/core';
import { Model } from 'mongoose';
import {
  NotificationTemplate,
  NotificationTemplateDocument,
} from './schemas/notification-template.schema';
import {
  NOTIFICATION_EVENTS,
  notificationBodyFor,
  notificationDeepLinkFor,
  notificationEventFor,
  type NotificationChannel,
  type NotificationEventDefinition,
} from './notification-events';
import {
  localizedBuiltInTitle,
  normalizeNotificationLocale,
} from './notification-i18n';
import {
  validateRichPushConfig,
  type RichPushConfig,
} from '../../../wheelhouse-shared/notifications/rich-push';
import { AuditLogService } from '../common/audit/audit-log.service';
import { AuthUser } from '../common/decorators/current-user.decorator';

export const TEMPLATE_CHANNELS: NotificationChannel[] = [
  'in-app',
  'email',
  'sms',
  'whatsapp',
  'push',
];
export const DEFAULT_TEMPLATE_LOCALE = 'en-IN';
const CHANNEL_BODY_LIMITS: Record<NotificationChannel, number> = {
  'in-app': 2000,
  email: 2000,
  sms: 1000,
  whatsapp: 2000,
  push: 500,
};
const VARIABLE_TOKEN = /\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g;
const FORBIDDEN_VARIABLE_SEGMENTS = new Set(['__proto__', 'prototype', 'constructor']);

/** Security/approval/platform/support templates are managed by SuperAdmin only. */
export function templateIsLocked(def?: NotificationEventDefinition | null): boolean {
  if (!def) return true;
  return ['security', 'approval', 'platform', 'support'].includes(def.category);
}

export function normalizeTemplateLocale(value?: any): string {
  const locale = String(value || DEFAULT_TEMPLATE_LOCALE).trim();
  if (!/^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8})?$/.test(locale)) {
    throw new BadRequestException('locale must be a valid language tag such as en-IN');
  }
  return locale;
}

export function normalizeTemplateChannel(value?: any): NotificationChannel {
  const channel = String(value || 'in-app').trim() as NotificationChannel;
  if (!TEMPLATE_CHANNELS.includes(channel)) {
    throw new BadRequestException(
      `channel must be one of: ${TEMPLATE_CHANNELS.join(', ')}`,
    );
  }
  return channel;
}

export function extractTemplateVariables(template: string): string[] {
  const out = new Set<string>();
  const raw = String(template || '');
  let match: RegExpExecArray | null;
  const regex = new RegExp(VARIABLE_TOKEN.source, 'g');
  while ((match = regex.exec(raw))) {
    const name = match[1];
    if (name.split('.').some((part) => FORBIDDEN_VARIABLE_SEGMENTS.has(part))) {
      throw new BadRequestException(`Unsupported template variable: ${name}`);
    }
    out.add(name);
  }
  if (/{{{/.test(raw)) {
    throw new BadRequestException('Template contains malformed variable syntax');
  }
  return [...out];
}

export function sanitizeTemplateHtml(input: string): string {
  return String(input || '')
    .replace(/<\s*(script|style|iframe|object|embed|form)[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, '')
    .replace(/<\s*(script|iframe|object|embed|form)[^>]*\/?\s*>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(href|src)\s*=\s*(["'])\s*javascript:[^"']*\2/gi, '$1="#"')
    .trim();
}

function escapeHtml(value: unknown): string {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function contextValue(context: Record<string, any>, path: string): unknown {
  const parts = path.split('.');
  let current: any = context;
  for (const part of parts) {
    if (FORBIDDEN_VARIABLE_SEGMENTS.has(part) || current === null || current === undefined) {
      return undefined;
    }
    current = current[part];
  }
  return current;
}

export function renderTemplateString(
  template: string,
  context: Record<string, any>,
  opts: { escapeValues?: boolean } = {},
): string {
  return String(template || '').replace(VARIABLE_TOKEN, (_full, name: string) => {
    const value = contextValue(context, name);
    if (value === undefined || value === null) return '';
    return opts.escapeValues ? escapeHtml(value) : String(value);
  });
}

export function renderTemplateHtml(template: string, context: Record<string, any>): string {
  return renderTemplateString(sanitizeTemplateHtml(template), context, { escapeValues: true }).trim();
}

export function templateVariablesFor(def: NotificationEventDefinition): string[] {
  const sample = samplePayloadFor(def);
  return [...new Set(Object.keys(sample))];
}

/** Rich sample payload for previews and variable hints. */
export function samplePayloadFor(def: NotificationEventDefinition): Record<string, any> {
  const base: Record<string, any> = {
    summary: `Sample: ${def.title}`,
    companyName: 'Kwiqdo Demo',
    customerName: 'Asha Rao',
    name: 'Asha Rao',
    phone: '+91 98765 43210',
    email: 'asha@example.com',
    amount: '2500',
  };
  const key = def.key;
  if (key.startsWith('lead.') || key === 'followup.due') {
    return {
      ...base,
      leadId: 'sample-lead-id',
      leadNumber: 'LD-2026-0001',
      source: 'Website',
      status: 'Contacted',
      assignedTo: 'Sales Team',
      followupAt: '15 Dec 2026, 10:00',
    };
  }
  if (key.startsWith('quote.')) {
    return { ...base, quoteId: 'sample-quote-id', quoteNumber: 'QT-2026-0001', total: '2500' };
  }
  if (key.startsWith('subscription.')) {
    return {
      ...base,
      subscriptionId: 'sample-sub-id',
      planName: 'Executive Plan',
      qrPassCode: 'CAAS-QR-SAMPLE',
      vehicleName: 'Toyota Innova',
      returnQrPassCode: 'CAAS-QR-RETURN',
      currentPeriodEnd: '31 Dec 2026',
      daysLeft: '5',
      monthlyFee: '25000',
    };
  }
  if (key.startsWith('support.') || key.startsWith('ticket.')) {
    return {
      ...base,
      ticketId: 'TK-1001',
      subject: 'Unable to dispatch booking',
      status: 'IN PROGRESS',
      priority: 'HIGH',
    };
  }
  if (key.startsWith('approval.')) {
    return { ...base, approvalTitle: 'Refund request RF-1001', ageHours: '8', slaHours: '4' };
  }
  if (key.startsWith('partner.') || key.startsWith('superadmin.')) {
    return {
      ...base,
      offerTitle: 'Festive Offer',
      code: 'FEST20',
      discountPercent: '20',
      tenantName: 'Demo City Rentals',
      daysLeft: '3',
      referralCode: 'AMIT10',
    };
  }
  if (key.startsWith('billing.') || key === 'tenant.created') {
    return {
      ...base,
      tenantName: 'Demo City Rentals',
      daysLeft: '3',
      expiresAt: '31 Dec 2026',
      planName: 'Growth',
    };
  }
  if (key.startsWith('document.') || key.startsWith('contract.')) {
    return {
      ...base,
      bookingId: 'sample-booking-id',
      bookingNumber: 'BK-2026-0001',
      registrationNumber: 'TS09AB1234',
      documentType: 'Insurance',
      expiry: '31 Dec 2026',
      driverName: 'Ramesh Kumar',
      ...(key === 'contract.renewal_due'
        ? {
            contractId: 'sample-contract-id',
            contractNumber: 'ENT-2026-0001',
            tenantName: 'Demo City Rentals',
            endDate: '31 Dec 2026',
            daysBefore: '15',
          }
        : {}),
    };
  }
  if (key === 'maintenance.due') {
    return {
      ...base,
      workOrderId: 'sample-work-order-id',
      planId: 'sample-plan-id',
      vehicleId: 'sample-vehicle-id',
      registrationNumber: 'TS09AB1234',
      planName: 'Periodic service',
      summary: 'Preventive maintenance due for TS09AB1234: Periodic service',
    };
  }
  if (key === 'incident.sla_breached') {
    return {
      ...base,
      incidentId: 'sample-incident-id',
      ticketNumber: 'INC-000001',
      vehicleId: 'sample-vehicle-id',
      registrationNumber: 'TS09AB1234',
      driverId: 'sample-driver-id',
      driverName: 'Ramesh Kumar',
      location: 'Outer Ring Road, Bengaluru',
      summary: 'Incident INC-000001 breached its response SLA',
    };
  }
  if (key.startsWith('inspection.') || key.includes('damage') || key.startsWith('contract.')) {
    return {
      ...base,
      bookingId: 'sample-booking-id',
      bookingNumber: 'BK-2026-0001',
      inspectionId: 'sample-inspection-id',
      inspectionType: 'pickup',
      notes: 'Minor scratch on rear bumper',
    };
  }
  if (
    key.startsWith('payment.') ||
    key.startsWith('invoice.') ||
    key.startsWith('refund.') ||
    key.startsWith('booking.deposit') ||
    key.startsWith('reward.') ||
    key.startsWith('referral.') ||
    key.startsWith('marketing.')
  ) {
    return {
      ...base,
      bookingId: 'sample-booking-id',
      bookingNumber: 'BK-2026-0001',
      paymentId: 'sample-payment-id',
      paymentNumber: 'PAY-2026-0001',
      invoiceId: 'sample-invoice-id',
      invoiceNumber: 'INV-2026-0001',
      refundNumber: 'RF-2026-0001',
      points: '120',
      expiresAt: '31 Dec 2026',
      balance: '2500',
      overdueDays: '10',
      discountCode: 'FEST20',
      discountValue: '20%',
    };
  }
  if (key.startsWith('driver.') || key.startsWith('ride.')) {
    return {
      ...base,
      bookingId: 'sample-booking-id',
      bookingNumber: 'BK-2026-0001',
      driverId: 'sample-driver-id',
      driverName: 'Ramesh Kumar',
      vehicleName: 'Toyota Innova',
      registrationNumber: 'TS09AB1234',
    };
  }
  if (key.startsWith('booking.') || key === 'driver.assigned') {
    return {
      ...base,
      bookingId: 'sample-booking-id',
      bookingNumber: 'BK-2026-0001',
      pickup: 'Hyderabad',
      drop: 'Bengaluru',
      scheduledAt: '15 Dec 2026, 10:00',
      status: 'Confirmed',
      vehicleName: 'Toyota Innova',
      driverName: 'Ramesh Kumar',
      total: '2500',
    };
  }
  return { ...base, reference: 'REF-1001' };
}

export interface TemplateFields {
  title: string;
  body: string;
  htmlBody?: string;
  deepLink?: string;
  dltTemplateId?: string;
  whatsappTemplateName?: string;
  whatsappLanguage?: string;
  pushConfig?: RichPushConfig;
}

export function builtInTemplate(
  def: NotificationEventDefinition,
  channel: NotificationChannel,
  locale = DEFAULT_TEMPLATE_LOCALE,
): TemplateFields {
  void channel;
  return {
    title: localizedBuiltInTitle(def.key, def.title, locale),
    body: '{{summary}}',
  };
}

function isSafeDeepLink(value: string): boolean {
  if (!value) return false;
  if (value.length > 500 || /\s/.test(value)) return false;
  return value.startsWith('/') || /^https?:\/\//i.test(value);
}

@Injectable()
export class NotificationTemplateService implements OnModuleInit {
  private readonly logger = new Logger(NotificationTemplateService.name);
  private seeded = false;

  constructor(
    @InjectModel(NotificationTemplate.name)
    private readonly templates: Model<NotificationTemplateDocument>,
    private readonly auditLog: AuditLogService,
    private readonly moduleRef: ModuleRef,
  ) {}

  async onModuleInit() {
    try {
      const created = await this.ensurePlatformDefaults();
      if (created > 0) this.logger.log(`Seeded ${created} platform notification template(s)`);
    } catch (error: any) {
      this.logger.warn(`Notification template seeding skipped: ${error?.message || error}`);
    }
  }

  /** Idempotently seeds platform default templates for every catalog key/channel. */
  async ensurePlatformDefaults(): Promise<number> {
    const existing = await this.templates
      .find({ scope: 'platform', companyId: null, locale: DEFAULT_TEMPLATE_LOCALE })
      .select('key channel')
      .lean();
    const have = new Set(existing.map((row: any) => `${row.key}:${row.channel}`));
    let created = 0;
    for (const def of NOTIFICATION_EVENTS) {
      const channels = [...new Set<NotificationChannel>(['in-app', ...def.defaultChannels])];
      for (const channel of channels) {
        const tuple = `${def.key}:${channel}`;
        if (have.has(tuple)) continue;
        const fields = builtInTemplate(def, channel, DEFAULT_TEMPLATE_LOCALE);
        try {
          await this.templates.create({
            scope: 'platform',
            companyId: null,
            key: def.key,
            channel,
            locale: DEFAULT_TEMPLATE_LOCALE,
            title: fields.title,
            body: fields.body,
            status: 'published',
            active: true,
            version: 1,
            locked: templateIsLocked(def),
            createdBy: 'system',
            updatedBy: 'system',
          });
          created += 1;
          have.add(tuple);
        } catch (error: any) {
          if (error?.code !== 11000) throw error;
        }
      }
    }
    this.seeded = true;
    return created;
  }

  private async nextVersion(
    scope: 'platform' | 'tenant',
    companyId: string | null,
    key: string,
    channel: string,
    locale: string,
  ): Promise<number> {
    const last: any = await this.templates
      .findOne({ scope, companyId, key, channel, locale })
      .sort({ version: -1 })
      .select('version')
      .lean();
    return (Number(last?.version) || 0) + 1;
  }

  private async archiveActive(
    scope: 'platform' | 'tenant',
    companyId: string | null,
    key: string,
    channel: string,
    locale: string,
    exceptId?: string,
  ) {
    const filter: any = {
      scope,
      companyId,
      key,
      channel,
      locale,
      active: true,
    };
    if (exceptId) filter._id = { $ne: exceptId };
    await this.templates.updateMany(filter, {
      $set: { active: false, status: 'archived' },
    });
  }

  private validateFields(
    def: NotificationEventDefinition,
    channel: NotificationChannel,
    input: Record<string, any>,
  ): TemplateFields {
    const title = String(input?.title ?? '').trim();
    const body = String(input?.body ?? '').trim();
    if (!title) throw new BadRequestException('Template title is required');
    if (title.length > 200) throw new BadRequestException('Template title exceeds 200 characters');
    if (!body) throw new BadRequestException('Template body is required');
    const limit = CHANNEL_BODY_LIMITS[channel];
    if (body.length > limit) {
      throw new BadRequestException(`Template body exceeds ${limit} characters for ${channel}`);
    }
    let htmlBody: string | undefined;
    if (input?.htmlBody !== undefined && input.htmlBody !== null) {
      const rawHtml = String(input.htmlBody).trim();
      if (rawHtml) {
        if (channel !== 'email') {
          throw new BadRequestException('htmlBody is only supported for email templates');
        }
        const sanitized = sanitizeTemplateHtml(rawHtml);
        if (sanitized.length > 50000) {
          throw new BadRequestException('Template htmlBody exceeds 50000 characters');
        }
        htmlBody = sanitized || undefined;
      }
    }
    let deepLink: string | undefined;
    if (input?.deepLink !== undefined && input.deepLink !== null) {
      const rawLink = String(input.deepLink).trim();
      if (rawLink) {
        if (rawLink.length > 500) throw new BadRequestException('Template deepLink exceeds 500 characters');
        if (!rawLink.startsWith('/') && !/^https?:\/\//i.test(rawLink)) {
          throw new BadRequestException('Template deepLink must start with / or http(s)://');
        }
        if (/\s/.test(rawLink)) throw new BadRequestException('Template deepLink cannot contain spaces');
        deepLink = rawLink;
      }
    }
    let dltTemplateId: string | undefined;
    if (input?.dltTemplateId !== undefined && input.dltTemplateId !== null) {
      const rawDlt = String(input.dltTemplateId).trim();
      if (rawDlt) {
        if (channel !== 'sms') {
          throw new BadRequestException('dltTemplateId is only supported for sms templates');
        }
        if (rawDlt.length > 128 || !/^[A-Za-z0-9_-]+$/.test(rawDlt)) {
          throw new BadRequestException(
            'Template dltTemplateId must contain only letters, numbers, underscore or hyphen (max 128)',
          );
        }
        dltTemplateId = rawDlt;
      }
    }
    let whatsappTemplateName: string | undefined;
    let whatsappLanguage: string | undefined;
    if (input?.whatsappTemplateName !== undefined && input.whatsappTemplateName !== null) {
      const rawName = String(input.whatsappTemplateName).trim();
      if (rawName) {
        if (channel !== 'whatsapp') {
          throw new BadRequestException(
            'whatsappTemplateName is only supported for whatsapp templates',
          );
        }
        if (!/^[a-z0-9_]{1,128}$/.test(rawName)) {
          throw new BadRequestException(
            'Template whatsappTemplateName must be lowercase letters, numbers or underscore (max 128)',
          );
        }
        whatsappTemplateName = rawName;
      }
    }
    if (input?.whatsappLanguage !== undefined && input.whatsappLanguage !== null) {
      const rawLang = String(input.whatsappLanguage).trim();
      if (rawLang) {
        if (channel !== 'whatsapp') {
          throw new BadRequestException(
            'whatsappLanguage is only supported for whatsapp templates',
          );
        }
        if (!/^[a-z]{2}(_[A-Z]{2})?$/.test(rawLang)) {
          throw new BadRequestException(
            'Template whatsappLanguage must be a code such as en_US',
          );
        }
        whatsappLanguage = rawLang;
      }
    }
    if (whatsappTemplateName && !whatsappLanguage) whatsappLanguage = 'en_US';
    let pushConfig: RichPushConfig | undefined;
    if (input?.pushConfig !== undefined && input.pushConfig !== null) {
      if (channel !== 'push') {
        throw new BadRequestException('pushConfig is only supported for push templates');
      }
      const checked = validateRichPushConfig(input.pushConfig);
      if (!checked.ok || !checked.value) {
        throw new BadRequestException(`Invalid pushConfig: ${checked.errors.join('; ')}`);
      }
      pushConfig = checked.value;
    }
    for (const text of [title, body, htmlBody, deepLink]) {
      if (text) extractTemplateVariables(text);
    }
    // Preview-time sanity: variables referenced must at least be syntactically valid.
    const sample = samplePayloadFor(def);
    const missing = this.collectVariables({
      title,
      body,
      htmlBody,
      deepLink,
      dltTemplateId,
      whatsappTemplateName,
      whatsappLanguage,
    }).filter((name) => contextValue(sample, name) === undefined);
    if (missing.length) {
      throw new BadRequestException(
        `Unknown template variable(s) for ${def.key}: ${missing.join(', ')}`,
      );
    }
    return {
      title,
      body,
      ...(htmlBody !== undefined ? { htmlBody } : {}),
      ...(deepLink !== undefined ? { deepLink } : {}),
      ...(dltTemplateId !== undefined ? { dltTemplateId } : {}),
      ...(whatsappTemplateName !== undefined ? { whatsappTemplateName } : {}),
      ...(whatsappLanguage !== undefined ? { whatsappLanguage } : {}),
      ...(pushConfig !== undefined ? { pushConfig } : {}),
    };
  }

  private collectVariables(fields: Partial<TemplateFields>): string[] {
    const names = new Set<string>();
    for (const text of [
      fields.title,
      fields.body,
      fields.htmlBody,
      fields.deepLink,
      fields.dltTemplateId,
      fields.whatsappTemplateName,
      fields.whatsappLanguage,
    ]) {
      if (!text) continue;
      for (const name of extractTemplateVariables(String(text))) names.add(name);
    }
    return [...names];
  }

  private renderFields(
    def: NotificationEventDefinition,
    fields: Partial<TemplateFields>,
    payload: Record<string, any>,
    meta: {
      channel: NotificationChannel;
      locale: string;
      source: string;
      templateId?: string | null;
      version?: number;
    },
  ) {
    const context: Record<string, any> = {
      ...payload,
      summary: payload.summary ?? notificationBodyFor(def, payload),
    };
    const title = renderTemplateString(fields.title || def.title, context).trim() || def.title;
    const body =
      renderTemplateString(fields.body || '{{summary}}', context).trim() ||
      notificationBodyFor(def, payload);
    const htmlBody =
      meta.channel === 'email' && fields.htmlBody
        ? renderTemplateHtml(fields.htmlBody, context)
        : undefined;
    let deepLink: string | undefined;
    if (fields.deepLink) {
      const rendered = renderTemplateString(fields.deepLink, context).trim();
      if (isSafeDeepLink(rendered)) deepLink = rendered;
    }
    if (!deepLink) {
      deepLink = notificationDeepLinkFor(def, context);
    }
    const refs = this.collectVariables(fields);
    const missingVariables = refs.filter((name) => contextValue(context, name) === undefined);
    return {
      key: def.key,
      channel: meta.channel,
      locale: meta.locale,
      title,
      body,
      ...(htmlBody ? { htmlBody } : {}),
      ...(deepLink ? { deepLink } : {}),
      ...(fields.dltTemplateId ? { dltTemplateId: fields.dltTemplateId } : {}),
      ...(fields.whatsappTemplateName
        ? { whatsappTemplateName: fields.whatsappTemplateName }
        : {}),
      ...(fields.whatsappLanguage ? { whatsappLanguage: fields.whatsappLanguage } : {}),
      variablesUsed: refs,
      missingVariables,
      source: meta.source,
      templateId: meta.templateId ?? null,
      version: meta.version ?? 0,
    };
  }

  private async resolveInternal(
    companyId: string | null | undefined,
    key: string,
    channel: NotificationChannel,
    locale: string,
  ) {
    const def = notificationEventFor(key);
    if (!def) return null;
    const loc = normalizeNotificationLocale(normalizeTemplateLocale(locale));
    const platform: any = await this.templates
      .findOne({
        scope: 'platform',
        companyId: null,
        key,
        channel,
        locale: loc,
        active: true,
        status: 'published',
      })
      .sort({ version: -1 })
      .lean();
    let tenant: any = null;
    if (companyId && companyId !== 'platform_global') {
      tenant = await this.templates
        .findOne({
          scope: 'tenant',
          companyId,
          key,
          channel,
          locale: loc,
          active: true,
          status: 'published',
        })
        .sort({ version: -1 })
        .lean();
    }
    const doc = tenant || platform;
    if (doc) {
      return {
        def,
        source: tenant ? ('tenant' as const) : ('platform' as const),
        templateId: String(doc._id),
        version: Number(doc.version) || 1,
        fields: {
          title: doc.title,
          body: doc.body,
          ...(doc.htmlBody ? { htmlBody: doc.htmlBody } : {}),
          ...(doc.deepLink ? { deepLink: doc.deepLink } : {}),
          ...(doc.dltTemplateId ? { dltTemplateId: doc.dltTemplateId } : {}),
          ...(doc.whatsappTemplateName
            ? { whatsappTemplateName: doc.whatsappTemplateName }
            : {}),
          ...(doc.whatsappLanguage ? { whatsappLanguage: doc.whatsappLanguage } : {}),
        } as TemplateFields,
        locked: templateIsLocked(def),
        locale: loc,
      };
    }
    return {
      def,
      source: 'builtin' as const,
      templateId: null,
      version: 0,
      fields: builtInTemplate(def, channel, loc),
      locked: templateIsLocked(def),
      locale: loc,
    };
  }

  /** Resolve active tenant override -> platform default -> built-in template. */
  async resolve(companyId: string | null | undefined, key: string, channel: string, locale = DEFAULT_TEMPLATE_LOCALE) {
    return this.resolveInternal(companyId, key, normalizeTemplateChannel(channel), locale);
  }

  /** Resolve and render an event template for runtime notification delivery. */
  async renderForEvent(
    companyId: string,
    key: string,
    channel: string,
    payload: Record<string, any>,
    locale = DEFAULT_TEMPLATE_LOCALE,
  ) {
    const ch = normalizeTemplateChannel(channel);
    const resolved = await this.resolveInternal(companyId, key, ch, locale);
    if (!resolved) return null;
    return this.renderFields(resolved.def, resolved.fields, payload || {}, {
      channel: ch,
      locale: resolved.locale,
      source: resolved.source,
      templateId: resolved.templateId,
      version: resolved.version,
    });
  }

  private serializeDoc(doc: any) {
    const def = notificationEventFor(doc.key);
    return {
      _id: String(doc._id),
      id: String(doc._id),
      scope: doc.scope,
      companyId: doc.companyId ?? null,
      key: doc.key,
      category: def?.category || 'platform',
      channel: doc.channel,
      locale: doc.locale,
      title: doc.title,
      body: doc.body,
      htmlBody: doc.htmlBody,
      deepLink: doc.deepLink,
      dltTemplateId: doc.dltTemplateId,
      whatsappTemplateName: doc.whatsappTemplateName,
      whatsappLanguage: doc.whatsappLanguage,
      status: doc.status,
      active: Boolean(doc.active),
      version: Number(doc.version) || 1,
      locked: templateIsLocked(def),
      updatedBy: doc.updatedBy,
      createdAt: doc.createdAt,
      updatedAt: doc.updatedAt,
    };
  }

  private decoratedRow(doc: any, def: NotificationEventDefinition | undefined) {
    const sample = def ? samplePayloadFor(def) : {};
    const variables = def ? templateVariablesFor(def) : [];
    return {
      ...this.serializeDoc(doc),
      titleFallback: def?.title || doc.title,
      priority: def?.priority || 'normal',
      audiences: def?.audiences || [],
      defaultChannels: def ? [...new Set(['in-app', ...def.defaultChannels])] : [],
      sampleData: sample,
      variables,
    };
  }

  private async writeAudit(
    user: AuthUser,
    action: string,
    template: any,
    before?: any,
    after?: any,
  ) {
    try {
      await this.auditLog.write({
        companyId: user.companyId,
        actorId: user.sub,
        action,
        entity: 'notificationTemplate',
        entityId: String(template?._id || template?.id || ''),
        before: before
          ? {
              title: before.title,
              body: before.body,
              htmlBody: before.htmlBody,
              deepLink: before.deepLink,
              status: before.status,
              version: before.version,
            }
          : undefined,
        after: after
          ? {
              key: after.key,
              channel: after.channel,
              locale: after.locale,
              title: after.title,
              body: after.body,
              htmlBody: after.htmlBody,
              deepLink: after.deepLink,
              status: after.status,
              version: after.version,
              scope: after.scope,
            }
          : undefined,
      });
    } catch (error: any) {
      this.logger.warn(`Template audit write failed: ${error?.message || error}`);
    }
  }

  listCatalog() {
    return NOTIFICATION_EVENTS.map((def) => ({
      key: def.key,
      category: def.category,
      title: def.title,
      priority: def.priority,
      audiences: def.audiences,
      defaultChannels: [...new Set(['in-app', ...def.defaultChannels])],
      locked: templateIsLocked(def),
      sampleData: samplePayloadFor(def),
      variables: templateVariablesFor(def),
    }));
  }

  // ---- SuperAdmin platform templates ----

  async listPlatform(q: Record<string, any> = {}) {
    const where: any = { scope: 'platform' };
    if (q.key) where.key = String(q.key);
    if (q.channel) where.channel = normalizeTemplateChannel(q.channel);
    if (q.locale) where.locale = normalizeTemplateLocale(q.locale);
    if (q.status && q.status !== 'all') where.status = String(q.status);
    const docs: any[] = await this.templates
      .find(where)
      .sort({ version: -1, updatedAt: -1 })
      .lean();
    const latest = new Map<string, any>();
    for (const doc of docs) {
      if (q.category && notificationEventFor(doc.key)?.category !== q.category) continue;
      const tuple = `${doc.key}:${doc.channel}:${doc.locale}`;
      if (!latest.has(tuple)) latest.set(tuple, doc);
    }
    return [...latest.values()]
      .map((doc) => this.decoratedRow(doc, notificationEventFor(doc.key)))
      .sort((a, b) =>
        `${a.key}:${a.channel}`.localeCompare(`${b.key}:${b.channel}`),
      );
  }

  async getPlatformTemplate(id: string) {
    const doc: any = await this.templates.findById(id).lean();
    if (!doc || doc.scope !== 'platform') throw new NotFoundException('Template not found');
    return this.decoratedRow(doc, notificationEventFor(doc.key));
  }

  async listPlatformVersions(id: string) {
    const doc: any = await this.templates.findById(id).lean();
    if (!doc || doc.scope !== 'platform') throw new NotFoundException('Template not found');
    const rows: any[] = await this.templates
      .find({
        scope: 'platform',
        companyId: null,
        key: doc.key,
        channel: doc.channel,
        locale: doc.locale,
      })
      .sort({ version: -1 })
      .lean();
    return rows.map((row) => this.decoratedRow(row, notificationEventFor(row.key)));
  }

  async createPlatformTemplate(user: AuthUser, dto: Record<string, any>) {
    const def = notificationEventFor(String(dto?.key || ''));
    if (!def) throw new BadRequestException('Unknown notification template key');
    const channel = normalizeTemplateChannel(dto?.channel);
    const locale = normalizeTemplateLocale(dto?.locale);
    const fields = this.validateFields(def, channel, dto);
    const status = dto?.status === 'draft' ? 'draft' : 'published';
    const version = await this.nextVersion('platform', null, def.key, channel, locale);
    if (status === 'published') {
      await this.archiveActive('platform', null, def.key, channel, locale);
    }
    const doc = await this.templates.create({
      scope: 'platform',
      companyId: null,
      key: def.key,
      channel,
      locale,
      ...fields,
      status,
      active: status === 'published',
      version,
      locked: templateIsLocked(def),
      createdBy: user.sub,
      updatedBy: user.sub,
    });
    await this.writeAudit(user, 'notification_template.created', doc, undefined, doc);
    return this.decoratedRow(doc.toObject ? doc.toObject() : doc, def);
  }

  async updateTemplate(
    user: AuthUser,
    id: string,
    dto: Record<string, any>,
    scope: 'platform' | 'tenant' = 'platform',
  ) {
    const existing: any = await this.templates.findById(id);
    if (!existing || existing.scope !== scope) throw new NotFoundException('Template not found');
    if (scope === 'tenant' && String(existing.companyId) !== String(user.companyId)) {
      throw new NotFoundException('Template not found');
    }
    if (existing.status === 'archived') {
      throw new BadRequestException('Archived templates cannot be edited; restore or publish a new version');
    }
    if (dto?.key && String(dto.key) !== String(existing.key)) {
      throw new BadRequestException('Template key cannot be changed');
    }
    if (dto?.channel && String(dto.channel) !== String(existing.channel)) {
      throw new BadRequestException('Template channel cannot be changed; create a new template instead');
    }
    if (dto?.locale && String(dto.locale) !== String(existing.locale)) {
      throw new BadRequestException('Template locale cannot be changed; create a new template instead');
    }
    const def = notificationEventFor(existing.key);
    if (!def) throw new BadRequestException('Unknown notification template key');
    const channel = normalizeTemplateChannel(existing.channel);
    const fields = this.validateFields(def, channel, {
      title: dto?.title ?? existing.title,
      body: dto?.body ?? existing.body,
      htmlBody: dto?.htmlBody !== undefined ? dto.htmlBody : existing.htmlBody,
      deepLink: dto?.deepLink !== undefined ? dto.deepLink : existing.deepLink,
      dltTemplateId:
        dto?.dltTemplateId !== undefined ? dto.dltTemplateId : existing.dltTemplateId,
      whatsappTemplateName:
        dto?.whatsappTemplateName !== undefined
          ? dto.whatsappTemplateName
          : existing.whatsappTemplateName,
      whatsappLanguage:
        dto?.whatsappLanguage !== undefined ? dto.whatsappLanguage : existing.whatsappLanguage,
    });
    const status =
      dto?.status === 'draft'
        ? 'draft'
        : dto?.status === 'published'
          ? 'published'
          : existing.status === 'draft'
            ? 'draft'
            : 'published';
    const before = existing.toObject();

    if (existing.status === 'draft') {
      Object.assign(existing, fields, {
        dltTemplateId: fields.dltTemplateId,
        whatsappTemplateName: fields.whatsappTemplateName,
        whatsappLanguage: fields.whatsappLanguage,
        updatedBy: user.sub,
        status,
        active: status === 'published',
      });
      if (status === 'published') {
        await this.archiveActive(scope, existing.companyId ?? null, existing.key, existing.channel, existing.locale, String(existing._id));
      }
      await existing.save();
      await this.writeAudit(
        user,
        status === 'published'
          ? 'notification_template.published'
          : 'notification_template.updated',
        existing,
        before,
        existing.toObject(),
      );
      return this.decoratedRow(existing.toObject(), def);
    }

    const version = await this.nextVersion(
      scope,
      existing.companyId ?? null,
      existing.key,
      existing.channel,
      existing.locale,
    );
    if (status === 'published') {
      await this.archiveActive(scope, existing.companyId ?? null, existing.key, existing.channel, existing.locale);
    }
    const created: any = await this.templates.create({
      scope,
      companyId: existing.companyId ?? null,
      key: existing.key,
      channel: existing.channel,
      locale: existing.locale,
      ...fields,
      status,
      active: status === 'published',
      version,
      locked: templateIsLocked(def),
      createdBy: before.createdBy || user.sub,
      updatedBy: user.sub,
    });
    await this.writeAudit(
      user,
      status === 'published'
        ? 'notification_template.updated'
        : 'notification_template.draft_created',
      created,
      before,
      created.toObject ? created.toObject() : created,
    );
    return this.decoratedRow(created.toObject ? created.toObject() : created, def);
  }

  async publishTemplate(user: AuthUser, id: string, scope: 'platform' | 'tenant' = 'platform') {
    const doc: any = await this.templates.findById(id);
    if (!doc || doc.scope !== scope) throw new NotFoundException('Template not found');
    if (scope === 'tenant' && String(doc.companyId) !== String(user.companyId)) {
      throw new NotFoundException('Template not found');
    }
    const def = notificationEventFor(doc.key);
    if (!def) throw new BadRequestException('Unknown notification template key');
    if (doc.status === 'published' && doc.active) {
      return this.decoratedRow(doc.toObject(), def);
    }
    if (doc.status === 'archived' && !doc.active) {
      // Publishing an archived version is allowed only by cloning it as a new version.
      const version = await this.nextVersion(scope, doc.companyId ?? null, doc.key, doc.channel, doc.locale);
      await this.archiveActive(scope, doc.companyId ?? null, doc.key, doc.channel, doc.locale);
      const created: any = await this.templates.create({
        scope,
        companyId: doc.companyId ?? null,
        key: doc.key,
        channel: doc.channel,
        locale: doc.locale,
        title: doc.title,
        body: doc.body,
        ...(doc.htmlBody ? { htmlBody: doc.htmlBody } : {}),
        ...(doc.deepLink ? { deepLink: doc.deepLink } : {}),
        ...(doc.dltTemplateId ? { dltTemplateId: doc.dltTemplateId } : {}),
        ...(doc.whatsappTemplateName
          ? { whatsappTemplateName: doc.whatsappTemplateName }
          : {}),
        ...(doc.whatsappLanguage ? { whatsappLanguage: doc.whatsappLanguage } : {}),
        status: 'published',
        active: true,
        version,
        locked: templateIsLocked(def),
        createdBy: doc.createdBy || user.sub,
        updatedBy: user.sub,
      });
      await this.writeAudit(user, 'notification_template.published', created, doc.toObject(), created.toObject());
      return this.decoratedRow(created.toObject(), def);
    }
    const before = doc.toObject();
    await this.archiveActive(scope, doc.companyId ?? null, doc.key, doc.channel, doc.locale, String(doc._id));
    doc.status = 'published';
    doc.active = true;
    doc.updatedBy = user.sub;
    await doc.save();
    await this.writeAudit(user, 'notification_template.published', doc, before, doc.toObject());
    return this.decoratedRow(doc.toObject(), def);
  }

  async restorePlatformDefault(user: AuthUser, id: string) {
    const doc: any = await this.templates.findById(id);
    if (!doc || doc.scope !== 'platform') throw new NotFoundException('Template not found');
    const def = notificationEventFor(doc.key);
    if (!def) throw new BadRequestException('Unknown notification template key');
    const channel = normalizeTemplateChannel(doc.channel);
    const fields = builtInTemplate(def, channel, doc.locale);
    const before = doc.toObject();
    if (doc.status === 'draft' && !doc.active) {
      doc.title = fields.title;
      doc.body = fields.body;
      doc.htmlBody = undefined;
      doc.deepLink = undefined;
      doc.status = 'published';
      doc.active = true;
      doc.updatedBy = user.sub;
      await this.archiveActive('platform', null, doc.key, doc.channel, doc.locale, String(doc._id));
      await doc.save();
      await this.writeAudit(user, 'notification_template.restored_default', doc, before, doc.toObject());
      return this.decoratedRow(doc.toObject(), def);
    }
    const version = await this.nextVersion('platform', null, doc.key, doc.channel, doc.locale);
    await this.archiveActive('platform', null, doc.key, doc.channel, doc.locale);
    const created: any = await this.templates.create({
      scope: 'platform',
      companyId: null,
      key: doc.key,
      channel: doc.channel,
      locale: doc.locale,
      title: fields.title,
      body: fields.body,
      status: 'published',
      active: true,
      version,
      locked: templateIsLocked(def),
      createdBy: before.createdBy || user.sub,
      updatedBy: user.sub,
    });
    await this.writeAudit(user, 'notification_template.restored_default', created, before, created.toObject());
    return this.decoratedRow(created.toObject(), def);
  }

  async previewPlatformTemplate(user: AuthUser, id: string, body: Record<string, any> = {}) {
    void user;
    const doc: any = await this.templates.findById(id).lean();
    if (!doc || doc.scope !== 'platform') throw new NotFoundException('Template not found');
    const def = notificationEventFor(doc.key);
    if (!def) throw new BadRequestException('Unknown notification template key');
    const channel = normalizeTemplateChannel(body?.channel || doc.channel);
    const fields = this.validateFields(def, channel, {
      title: body?.title ?? doc.title,
      body: body?.body ?? doc.body,
      htmlBody: body?.htmlBody !== undefined ? body.htmlBody : doc.htmlBody,
      deepLink: body?.deepLink !== undefined ? body.deepLink : doc.deepLink,
      dltTemplateId:
        body?.dltTemplateId !== undefined ? body.dltTemplateId : doc.dltTemplateId,
      whatsappTemplateName:
        body?.whatsappTemplateName !== undefined
          ? body.whatsappTemplateName
          : doc.whatsappTemplateName,
      whatsappLanguage:
        body?.whatsappLanguage !== undefined ? body.whatsappLanguage : doc.whatsappLanguage,
    });
    const sampleData = { ...samplePayloadFor(def), ...(body?.sampleData || {}) };
    const rendered = this.renderFields(def, fields, sampleData, {
      channel,
      locale: doc.locale,
      source: 'preview',
      templateId: String(doc._id),
      version: Number(doc.version) || 1,
    });
    return {
      ...rendered,
      fields,
      sampleData,
      variables: templateVariablesFor(def),
    };
  }

  async testSendPlatformTemplate(user: AuthUser, id: string, body: Record<string, any> = {}) {
    const doc: any = await this.templates.findById(id).lean();
    if (!doc || doc.scope !== 'platform') throw new NotFoundException('Template not found');
    const def = notificationEventFor(doc.key);
    if (!def) throw new BadRequestException('Unknown notification template key');
    const channel = normalizeTemplateChannel(body?.channel || doc.channel);
    const fields = this.validateFields(def, channel, {
      title: body?.title ?? doc.title,
      body: body?.body ?? doc.body,
      htmlBody: body?.htmlBody !== undefined ? body.htmlBody : doc.htmlBody,
      deepLink: body?.deepLink !== undefined ? body.deepLink : doc.deepLink,
      dltTemplateId:
        body?.dltTemplateId !== undefined ? body.dltTemplateId : doc.dltTemplateId,
      whatsappTemplateName:
        body?.whatsappTemplateName !== undefined
          ? body.whatsappTemplateName
          : doc.whatsappTemplateName,
      whatsappLanguage:
        body?.whatsappLanguage !== undefined ? body.whatsappLanguage : doc.whatsappLanguage,
    });
    return this.dispatchTest(user, def, channel, doc.locale, fields, body?.sampleData);
  }

  // ---- Tenant admin overrides ----

  async listForTenant(user: AuthUser, q: Record<string, any> = {}) {
    const locale = q.locale ? normalizeTemplateLocale(q.locale) : DEFAULT_TEMPLATE_LOCALE;
    const channelFilter = q.channel ? normalizeTemplateChannel(q.channel) : null;
    const defs = NOTIFICATION_EVENTS.filter((def) => {
      if (q.key && def.key !== String(q.key)) return false;
      if (q.category && def.category !== String(q.category)) return false;
      return true;
    });
    const [platformDocs, tenantDocs]: any[] = await Promise.all([
      this.templates
        .find({
          scope: 'platform',
          companyId: null,
          active: true,
          status: 'published',
          locale,
        })
        .sort({ version: -1 })
        .lean(),
      this.templates
        .find({
          scope: 'tenant',
          companyId: user.companyId,
          locale,
          status: { $ne: 'archived' },
        })
        .sort({ version: -1, updatedAt: -1 })
        .lean(),
    ]);
    const platformMap = new Map<string, any>();
    for (const doc of platformDocs) {
      const tuple = `${doc.key}:${doc.channel}:${doc.locale}`;
      if (!platformMap.has(tuple)) platformMap.set(tuple, doc);
    }
    const tenantLatest = new Map<string, any>();
    const tenantActive = new Map<string, any>();
    for (const doc of tenantDocs) {
      const tuple = `${doc.key}:${doc.channel}:${doc.locale}`;
      if (!tenantLatest.has(tuple)) tenantLatest.set(tuple, doc);
      if (doc.active && doc.status === 'published' && !tenantActive.has(tuple)) {
        tenantActive.set(tuple, doc);
      }
    }
    const rows: any[] = [];
    for (const def of defs) {
      const channels = channelFilter
        ? [channelFilter]
        : ([...new Set<NotificationChannel>(['in-app', ...def.defaultChannels])] as NotificationChannel[]);
      for (const channel of channels) {
        const tuple = `${def.key}:${channel}:${locale}`;
        const platformDoc = platformMap.get(tuple);
        const built = builtInTemplate(def, channel, locale);
        const platform = platformDoc
          ? {
              templateId: String(platformDoc._id),
              version: Number(platformDoc.version) || 1,
              title: platformDoc.title,
              body: platformDoc.body,
              htmlBody: platformDoc.htmlBody,
              deepLink: platformDoc.deepLink,
              dltTemplateId: platformDoc.dltTemplateId,
              whatsappTemplateName: platformDoc.whatsappTemplateName,
              whatsappLanguage: platformDoc.whatsappLanguage,
            }
          : { templateId: null, version: 0, ...built };
        const latestOverride = tenantLatest.get(tuple);
        const activeOverride = tenantActive.get(tuple);
        const override = latestOverride
          ? {
              ...this.serializeDoc(latestOverride),
              active: Boolean(latestOverride.active && latestOverride.status === 'published'),
            }
          : null;
        const effectiveDoc = activeOverride || platformDoc;
        const effectiveFields = effectiveDoc
          ? {
              title: effectiveDoc.title,
              body: effectiveDoc.body,
              ...(effectiveDoc.htmlBody ? { htmlBody: effectiveDoc.htmlBody } : {}),
              ...(effectiveDoc.deepLink ? { deepLink: effectiveDoc.deepLink } : {}),
              ...(effectiveDoc.dltTemplateId
                ? { dltTemplateId: effectiveDoc.dltTemplateId }
                : {}),
              ...(effectiveDoc.whatsappTemplateName
                ? { whatsappTemplateName: effectiveDoc.whatsappTemplateName }
                : {}),
              ...(effectiveDoc.whatsappLanguage
                ? { whatsappLanguage: effectiveDoc.whatsappLanguage }
                : {}),
            }
          : built;
        rows.push({
          key: def.key,
          category: def.category,
          titleFallback: def.title,
          priority: def.priority,
          audiences: def.audiences,
          locked: templateIsLocked(def),
          channel,
          locale,
          platform,
          override,
          effective: {
            ...effectiveFields,
            source: activeOverride ? 'tenant' : platformDoc ? 'platform' : 'builtin',
            version: Number(effectiveDoc?.version) || 0,
            active: Boolean(activeOverride),
          },
          sampleData: samplePayloadFor(def),
          variables: templateVariablesFor(def),
        });
      }
    }
    return rows;
  }

  async saveTenantOverride(user: AuthUser, key: string, dto: Record<string, any> = {}) {
    const def = notificationEventFor(key);
    if (!def) throw new BadRequestException('Unknown notification template key');
    if (templateIsLocked(def)) {
      throw new ForbiddenException(
        `The '${key}' template is a system template and cannot be customised by tenants`,
      );
    }
    const channel = normalizeTemplateChannel(dto?.channel || 'in-app');
    const locale = normalizeTemplateLocale(dto?.locale);
    const fields = this.validateFields(def, channel, dto);
    const status = dto?.status === 'draft' ? 'draft' : 'published';
    const existingDraft: any =
      status === 'draft'
        ? await this.templates
            .findOne({
              scope: 'tenant',
              companyId: user.companyId,
              key,
              channel,
              locale,
              status: 'draft',
              active: false,
            })
            .sort({ version: -1 })
        : null;
    if (existingDraft) {
      const before = existingDraft.toObject();
      Object.assign(existingDraft, fields, {
        dltTemplateId: fields.dltTemplateId,
        whatsappTemplateName: fields.whatsappTemplateName,
        whatsappLanguage: fields.whatsappLanguage,
        updatedBy: user.sub,
      });
      await existingDraft.save();
      await this.writeAudit(user, 'notification_template.updated', existingDraft, before, existingDraft.toObject());
      return {
        template: this.serializeDoc(existingDraft.toObject()),
        effective: await this.resolveForTenant(user.companyId, key, channel, locale, fields, status),
      };
    }
    const version = await this.nextVersion('tenant', user.companyId, key, channel, locale);
    if (status === 'published') {
      await this.archiveActive('tenant', user.companyId, key, channel, locale);
    }
    const created: any = await this.templates.create({
      scope: 'tenant',
      companyId: user.companyId,
      key,
      channel,
      locale,
      ...fields,
      status,
      active: status === 'published',
      version,
      locked: false,
      createdBy: user.sub,
      updatedBy: user.sub,
    });
    await this.writeAudit(
      user,
      status === 'published'
        ? 'notification_template.override_saved'
        : 'notification_template.draft_created',
      created,
      undefined,
      created.toObject ? created.toObject() : created,
    );
    return {
      template: this.serializeDoc(created.toObject ? created.toObject() : created),
      effective: await this.resolveForTenant(user.companyId, key, channel, locale, fields, status),
    };
  }

  private async resolveForTenant(
    companyId: string,
    key: string,
    channel: NotificationChannel,
    locale: string,
    fields: TemplateFields,
    status: string,
  ) {
    if (status === 'published') {
      const def = notificationEventFor(key)!;
      const sample = samplePayloadFor(def);
      return {
        ...this.renderFields(def, fields, sample, {
          channel,
          locale,
          source: 'tenant',
        }),
        preview: true,
      };
    }
    const active = await this.resolveInternal(companyId, key, channel, locale);
    return active
      ? {
          ...this.renderFields(active.def, active.fields, samplePayloadFor(active.def), {
            channel,
            locale: active.locale,
            source: active.source,
            templateId: active.templateId,
            version: active.version,
          }),
          preview: true,
        }
      : null;
  }

  async previewTenantTemplate(user: AuthUser, key: string, body: Record<string, any> = {}) {
    const def = notificationEventFor(key);
    if (!def) throw new BadRequestException('Unknown notification template key');
    const channel = normalizeTemplateChannel(body?.channel || 'in-app');
    const locale = normalizeTemplateLocale(body?.locale);
    const resolved = await this.resolveInternal(user.companyId, key, channel, locale);
    const base = resolved?.fields || builtInTemplate(def, channel, locale);
    const fields = this.validateFields(def, channel, {
      title: body?.title ?? base.title,
      body: body?.body ?? base.body,
      htmlBody: body?.htmlBody !== undefined ? body.htmlBody : base.htmlBody,
      deepLink: body?.deepLink !== undefined ? body.deepLink : base.deepLink,
      dltTemplateId:
        body?.dltTemplateId !== undefined ? body.dltTemplateId : base.dltTemplateId,
      whatsappTemplateName:
        body?.whatsappTemplateName !== undefined
          ? body.whatsappTemplateName
          : base.whatsappTemplateName,
      whatsappLanguage:
        body?.whatsappLanguage !== undefined ? body.whatsappLanguage : base.whatsappLanguage,
    });
    const sampleData = { ...samplePayloadFor(def), ...(body?.sampleData || {}) };
    const rendered = this.renderFields(def, fields, sampleData, {
      channel,
      locale,
      source: 'preview',
      templateId: resolved?.templateId ?? null,
      version: resolved?.version ?? 0,
    });
    return { ...rendered, fields, sampleData, variables: templateVariablesFor(def) };
  }

  async testSendTenantTemplate(user: AuthUser, key: string, body: Record<string, any> = {}) {
    const def = notificationEventFor(key);
    if (!def) throw new BadRequestException('Unknown notification template key');
    const channel = normalizeTemplateChannel(body?.channel || 'in-app');
    const locale = normalizeTemplateLocale(body?.locale);
    const resolved = await this.resolveInternal(user.companyId, key, channel, locale);
    const base = resolved?.fields || builtInTemplate(def, channel, locale);
    const fields = this.validateFields(def, channel, {
      title: body?.title ?? base.title,
      body: body?.body ?? base.body,
      htmlBody: body?.htmlBody !== undefined ? body.htmlBody : base.htmlBody,
      deepLink: body?.deepLink !== undefined ? body.deepLink : base.deepLink,
      dltTemplateId:
        body?.dltTemplateId !== undefined ? body.dltTemplateId : base.dltTemplateId,
      whatsappTemplateName:
        body?.whatsappTemplateName !== undefined
          ? body.whatsappTemplateName
          : base.whatsappTemplateName,
      whatsappLanguage:
        body?.whatsappLanguage !== undefined ? body.whatsappLanguage : base.whatsappLanguage,
    });
    return this.dispatchTest(user, def, channel, locale, fields, body?.sampleData);
  }

  async publishTenantDraft(user: AuthUser, key: string, body: Record<string, any> = {}) {
    const channel = normalizeTemplateChannel(body?.channel || 'in-app');
    const locale = normalizeTemplateLocale(body?.locale);
    const draft: any = await this.templates
      .findOne({
        scope: 'tenant',
        companyId: user.companyId,
        key,
        channel,
        locale,
        status: 'draft',
      })
      .sort({ version: -1 });
    if (!draft) throw new NotFoundException('No draft template to publish');
    return this.publishTemplate(user, String(draft._id), 'tenant');
  }

  async resetTenantOverride(user: AuthUser, key: string, q: Record<string, any> = {}) {
    const def = notificationEventFor(key);
    if (!def) throw new BadRequestException('Unknown notification template key');
    const channel = normalizeTemplateChannel(q?.channel || 'in-app');
    const locale = normalizeTemplateLocale(q?.locale);
    const before: any[] = await this.templates
      .find({
        scope: 'tenant',
        companyId: user.companyId,
        key,
        channel,
        locale,
        status: { $ne: 'archived' },
      })
      .lean();
    const result = await this.templates.updateMany(
      {
        scope: 'tenant',
        companyId: user.companyId,
        key,
        channel,
        locale,
        status: { $ne: 'archived' },
      },
      { $set: { status: 'archived', active: false, updatedBy: user.sub } },
    );
    await this.writeAudit(
      user,
      'notification_template.reset',
      { _id: `${key}:${channel}:${locale}` },
      before[0],
      { key, channel, locale, status: 'reset' },
    );
    const resolved = await this.resolveInternal(user.companyId, key, channel, locale);
    const rendered = resolved
      ? this.renderFields(resolved.def, resolved.fields, samplePayloadFor(resolved.def), {
          channel,
          locale: resolved.locale,
          source: resolved.source,
          templateId: resolved.templateId,
          version: resolved.version,
        })
      : null;
    return {
      success: true,
      key,
      channel,
      locale,
      archived: result.modifiedCount || 0,
      effective: rendered,
    };
  }

  async listTenantVersions(user: AuthUser, key: string, q: Record<string, any> = {}) {
    const def = notificationEventFor(key);
    if (!def) throw new BadRequestException('Unknown notification template key');
    const channel = normalizeTemplateChannel(q?.channel || 'in-app');
    const locale = normalizeTemplateLocale(q?.locale);
    const rows: any[] = await this.templates
      .find({ scope: 'tenant', companyId: user.companyId, key, channel, locale })
      .sort({ version: -1 })
      .lean();
    return rows.map((row) => this.decoratedRow(row, def));
  }

  // ---- Test send ----

  private async dispatchTest(
    user: AuthUser,
    def: NotificationEventDefinition,
    channel: NotificationChannel,
    locale: string,
    fields: TemplateFields,
    sampleOverride?: Record<string, any>,
  ) {
    const sampleData = { ...samplePayloadFor(def), ...(sampleOverride || {}) };
    const rendered = this.renderFields(def, fields, sampleData, {
      channel,
      locale,
      source: 'test',
    });
    const to =
      channel === 'email'
        ? user.email
        : channel === 'in-app'
          ? undefined
          : user.phone || user.email || user.sub;
    const { NotificationsService } = await import('./notifications.service');
    const notifications = this.moduleRef.get(NotificationsService, { strict: false });
    const notification = await notifications.notify(user.companyId, {
      event: def.key,
      channel,
      userId: user.sub,
      ...(to ? { to } : {}),
      title: rendered.title,
      body: rendered.body,
      ...(rendered.htmlBody ? { htmlBody: rendered.htmlBody } : {}),
      ...(rendered.dltTemplateId ? { dltTemplateId: rendered.dltTemplateId } : {}),
      ...(rendered.whatsappTemplateName
        ? { whatsappTemplateName: rendered.whatsappTemplateName }
        : {}),
      ...(rendered.whatsappLanguage ? { whatsappLanguage: rendered.whatsappLanguage } : {}),
      data: {
        ...sampleData,
        ...(rendered.deepLink ? { deepLink: rendered.deepLink } : {}),
        testSend: true,
      },
      internal: true,
    });
    await this.writeAudit(
      user,
      'notification_template.test_sent',
      { _id: rendered.templateId || def.key },
      undefined,
      {
        key: def.key,
        channel,
        locale,
        status: 'test_sent',
        title: rendered.title,
      },
    );
    return { success: true, rendered, notification };
  }
}
