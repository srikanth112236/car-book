import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { createHmac, timingSafeEqual } from 'crypto';
import { CrmService } from '../crm/crm.service';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { decryptValue } from '../common/security/field-encryption';
import { MetaConnection, MetaConnectionDocument } from './schemas/meta-connection.schema';
import { MetaLeadEvent, MetaLeadEventDocument } from './schemas/meta-lead-event.schema';

interface WebhookReceiveOptions {
  /** Raw request bytes captured by the JSON parser verify callback. */
  rawBody?: Buffer;
  /** Value of X-Hub-Signature-256 (or legacy X-Hub-Signature) header, if present. Never logged. */
  signature?: string;
}

interface ProcessLeadgenInput {
  pageId: string;
  formId?: string;
  leadgenId: string;
  value: any;
}

interface ProcessLeadgenOptions {
  retry?: boolean;
  connection?: any;
}

const GRAPH_BASE = 'https://graph.facebook.com/v20.0';

function normalizePhone(raw: string): string {
  const digits = String(raw || '').replace(/\D/g, '');
  return digits.length > 10 ? digits.slice(-10) : digits;
}

/** Map Meta lead field names to CRM lead fields using the connection map + safe defaults. */
export function mapMetaLeadFields(
  fields: Record<string, string>,
  fieldMap: Record<string, string> = {},
) {
  const mapped: Record<string, string> = {};
  for (const [source, target] of Object.entries(fieldMap || {})) {
    if (fields[source] !== undefined && !mapped[target]) mapped[target] = String(fields[source]);
  }
  const name =
    mapped.name ||
    fields.full_name ||
    fields.name ||
    [fields.first_name, fields.last_name].filter(Boolean).join(' ') ||
    'Meta lead';
  const phoneRaw = mapped.phone || fields.phone_number || fields.phone || fields.mobile || '';
  const email = String(mapped.email || fields.email || fields.email_address || '').trim();
  const city = String(mapped.city || fields.city || fields.city_name || '').trim();
  const campaign = String(mapped.campaign || fields.campaign_name || fields.campaign || '').trim();
  const notesExtra = String(mapped.notes || fields.notes || '').trim();
  return {
    name,
    phone: normalizePhone(phoneRaw),
    email,
    city,
    campaign,
    notesExtra,
    source: mapped.source || 'meta',
  };
}

/**
 * Receiver and processor for Meta platform webhooks (Page leadgen, WhatsApp).
 *
 * Tenant ownership is resolved only through trusted Meta asset identifiers
 * (page ID + form ID) mapped server-side in MetaConnection; company/branch ids
 * in the webhook payload are never trusted. Page access tokens come from the
 * OAuth connection when present, otherwise the legacy META_ACCESS_TOKEN env.
 */
@Injectable()
export class MetaWebhookService {
  private readonly logger = new Logger(MetaWebhookService.name);

  constructor(
    private readonly config: ConfigService,
    @InjectModel(MetaConnection.name) private readonly connections: Model<MetaConnectionDocument>,
    @InjectModel(MetaLeadEvent.name) private readonly leadEvents: Model<MetaLeadEventDocument>,
    private readonly crm: CrmService,
  ) {}

  verifySubscription(mode?: string, verifyToken?: string, challenge?: string): string {
    const expected = this.config.get<string>('app.metaWebhookVerifyToken') ?? '';

    if (!mode || !verifyToken || !challenge) {
      this.logger.warn(
        `Meta webhook verification failed: missing params (mode=${mode ? 'present' : 'missing'}, challenge=${challenge ? 'present' : 'missing'})`,
      );
      throw new ForbiddenException('Webhook verification failed');
    }

    if (mode !== 'subscribe') {
      this.logger.warn('Meta webhook verification failed: unsupported hub.mode');
      throw new ForbiddenException('Webhook verification failed');
    }

    if (!expected) {
      this.logger.error('META_WEBHOOK_VERIFY_TOKEN is not configured');
      throw new ForbiddenException('Webhook verification failed');
    }

    const a = Buffer.from(verifyToken, 'utf8');
    const b = Buffer.from(expected, 'utf8');
    const match = a.length === b.length && timingSafeEqual(a, b);
    if (!match) {
      this.logger.warn('Meta webhook verification failed: token mismatch');
      throw new ForbiddenException('Webhook verification failed');
    }

    this.logger.log('Meta webhook verification succeeded');
    return challenge;
  }

  async handleEvent(payload: any, opts: WebhookReceiveOptions = {}): Promise<{ success: boolean; ignored?: boolean; message?: string }> {
    if (!this.verifySignature(opts.rawBody, opts.signature)) {
      this.logger.warn('Meta webhook rejected: invalid or missing signature');
      throw new ForbiddenException('Invalid webhook signature');
    }

    if (!payload || typeof payload !== 'object') {
      this.logger.warn('Meta webhook: ignored non-object payload');
      return { success: true, ignored: true, message: 'Ignored non-object payload' };
    }

    const objectType = typeof payload.object === 'string' ? payload.object : 'unknown';
    const entries = Array.isArray(payload.entry) ? payload.entry : [];

    this.logger.log(`Meta webhook received: object=${objectType} entries=${entries.length}`);

    if (objectType === 'page') {
      await this.handlePageEvent(payload, entries);
    } else if (objectType === 'whatsapp_business_account') {
      this.handleWhatsappEvent(entries);
    } else {
      this.logger.log(`Meta webhook: no handler for object=${objectType}; acknowledged`);
    }

    return { success: true };
  }

  private async handlePageEvent(_payload: any, entries: any[]): Promise<void> {
    let leadgenCount = 0;
    for (const entry of entries) {
      const pageId = typeof entry?.id === 'string' ? entry.id : '';
      const changes = Array.isArray(entry?.changes) ? entry.changes : [];
      for (const change of changes) {
        if (change?.field !== 'leadgen') continue;
        leadgenCount += 1;
        const value = change?.value ?? {};
        const leadgenId = String(value?.leadgen_id || '');
        const formId = value?.form_id ? String(value.form_id) : undefined;
        if (!leadgenId) continue;
        await this.processLeadgen({ pageId, formId, leadgenId, value }).catch((err: any) => {
          this.logger.warn(`Meta leadgen ${leadgenId} processing failed: ${err?.message || err}`);
        });
      }
    }
    this.logger.log(`Meta webhook page event: entries=${entries.length} leadgenChanges=${leadgenCount}`);
  }

  private async saveEvent(leadgenId: string, fields: Record<string, any>) {
    try {
      return await this.leadEvents.findOneAndUpdate(
        { leadgenId },
        { $set: fields },
        { upsert: true, new: true, setDefaultsOnInsert: true },
      );
    } catch (err: any) {
      if (err?.code === 11000) {
        await this.leadEvents.updateOne({ leadgenId }, { $set: fields });
        return this.leadEvents.findOne({ leadgenId });
      }
      throw err;
    }
  }

  private async resolveConnection(pageId: string, formId?: string): Promise<any> {
    const pageWide = { $or: [{ formId: { $exists: false } }, { formId: null }] };
    if (formId) {
      const exact = await this.connections
        .findOne({ pageId, formId, active: true })
        .lean();
      if (exact) return exact;
      const fallback = await this.connections
        .findOne({ pageId, active: true, ...pageWide })
        .lean();
      if (fallback) return fallback;
    }
    const anyPage = await this.connections
      .findOne({ pageId, active: true })
      .sort({ formId: 1 })
      .lean();
    return anyPage || null;
  }

  /** Safely fetch a leadgen record from Graph for a given token. */
  async fetchLeadgen(leadgenId: string, token: string): Promise<Record<string, any>> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const res = await fetch(
        `${GRAPH_BASE}/${encodeURIComponent(leadgenId)}?fields=${encodeURIComponent('field_data,created_time,form_id,page_id')}`,
        {
          headers: { authorization: `Bearer ${token}` },
          signal: controller.signal,
        },
      );
      if (!res.ok) throw new Error(`Meta lead fetch failed (${res.status})`);
      return (await res.json()) as Record<string, any>;
    } finally {
      clearTimeout(timer);
    }
  }

  private async processLeadgen(
    input: ProcessLeadgenInput,
    opts: ProcessLeadgenOptions = {},
  ): Promise<{ status: string; leadId?: string }> {
    const existing: any = await this.leadEvents.findOne({ leadgenId: input.leadgenId }).lean();
    if (existing?.status === 'created') {
      return { status: 'created', leadId: existing.leadId };
    }
    if (existing && !opts.retry) return { status: existing.status, leadId: existing.leadId };

    const connection =
      opts.connection || (await this.resolveConnection(input.pageId, input.formId));
    if (!connection) {
      await this.saveEvent(input.leadgenId, {
        pageId: input.pageId,
        formId: input.formId,
        status: 'unmapped',
        payload: input.value,
        error: 'No Meta page/form mapping for this tenant',
      });
      return { status: 'unmapped' };
    }

    const storedToken = connection.pageAccessTokenEnc
      ? String(decryptValue(connection.pageAccessTokenEnc) || '')
      : '';
    const token = storedToken || String(process.env.META_ACCESS_TOKEN || '').trim();
    if (!token) {
      await this.saveEvent(input.leadgenId, {
        companyId: connection.companyId,
        pageId: input.pageId,
        formId: input.formId,
        status: 'pending_token',
        payload: input.value,
        error: connection.pageAccessTokenEnc
          ? 'Stored Meta token could not be used; reconnect the page'
          : 'Connect the page with Meta OAuth or configure META_ACCESS_TOKEN',
      });
      return { status: 'pending_token' };
    }

    try {
      let fieldData = Array.isArray(input.value?.field_data) ? input.value.field_data : null;
      let createdTime = input.value?.created_time;
      if (!fieldData) {
        const body = await this.fetchLeadgen(input.leadgenId, token);
        fieldData = Array.isArray(body?.field_data) ? body.field_data : [];
        createdTime = body?.created_time || createdTime;
      }
      const fields: Record<string, string> = {};
      for (const item of fieldData || []) {
        const key = String(item?.name || '').trim();
        if (!key) continue;
        const raw = Array.isArray(item?.values)
          ? item.values.map((v: any) => String(v ?? '')).filter(Boolean).join(', ')
          : String(item?.values ?? '');
        fields[key] = raw;
      }
      const mapped = mapMetaLeadFields(fields, connection.fieldMap || {});
      if (!mapped.phone || !/^[6-9]\d{9}$/.test(mapped.phone)) {
        throw new Error('Meta lead has no valid Indian phone number');
      }
      const system: AuthUser = {
        sub: 'system:meta-webhook',
        email: 'meta@system.local',
        role: 'SYSTEM',
        companyId: connection.companyId,
        branchIds: [],
        allBranches: true,
        permissions: ['leads.create'],
        isTenantAdmin: true,
      } as AuthUser;
      const noteParts = [
        `Meta leadgen ${input.leadgenId} / page ${connection.pageName || input.pageId} / form ${connection.formName || input.formId || 'n/a'}`,
      ];
      if (mapped.city) noteParts.push(`City: ${mapped.city}`);
      if (mapped.campaign) noteParts.push(`Campaign: ${mapped.campaign}`);
      if (mapped.notesExtra) noteParts.push(mapped.notesExtra);
      if (createdTime) noteParts.push(`Meta created: ${createdTime}`);
      const lead: any = await this.crm.createLead(system, {
        name: mapped.name,
        phone: mapped.phone,
        email: mapped.email || undefined,
        pickup: mapped.city || undefined,
        source: mapped.source || 'meta',
        notes: noteParts.join('\n'),
        tags: ['meta', ...(mapped.campaign ? [mapped.campaign.slice(0, 40)] : [])],
      } as any);
      await this.saveEvent(input.leadgenId, {
        companyId: connection.companyId,
        pageId: input.pageId || connection.pageId,
        formId: input.formId || connection.formId || undefined,
        status: 'created',
        leadId: String(lead._id),
        error: undefined,
        payload: input.value,
        processedAt: new Date(),
      });
      await this.connections
        .updateOne(
          { _id: connection._id },
          { $set: { lastLeadAt: new Date() }, $inc: { leadCount: 1 } },
        )
        .catch(() => undefined);
      return { status: 'created', leadId: String(lead._id) };
    } catch (err: any) {
      const message = String(err?.message || 'Meta lead processing failed').slice(0, 500);
      await this.saveEvent(input.leadgenId, {
        companyId: connection.companyId,
        pageId: input.pageId,
        formId: input.formId,
        status: 'failed',
        error: message,
        payload: input.value,
        processedAt: new Date(),
      }).catch(() => null);
      return { status: 'failed', leadId: undefined };
    }
  }

  /** Pulls recent leads for a connection's form(s) and imports them through the same path. */
  async pullConnectionLeads(connection: any, token: string) {
    if (!token) throw new BadRequestException('Meta page token is required');
    const graphGet = async (path: string, params: Record<string, string> = {}) => {
      const url = new URL(`${GRAPH_BASE}${path}`);
      for (const [key, value] of Object.entries(params)) url.searchParams.set(key, String(value));
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      try {
        const res = await fetch(url.toString(), {
          headers: { authorization: `Bearer ${token}` },
          signal: controller.signal,
        });
        if (!res.ok) {
          const text = await res.text();
          throw new Error(`Meta Graph ${res.status}: ${text.slice(0, 200)}`);
        }
        return res.json();
      } finally {
        clearTimeout(timer);
      }
    };
    let forms: Array<{ id: string; name?: string }> = [];
    if (connection.formId) {
      forms = [{ id: String(connection.formId), name: connection.formName }];
    } else {
      const listed: any = await graphGet(
        `/${encodeURIComponent(connection.pageId)}/leadgen_forms`,
        { fields: 'id,name,status', limit: '25' },
      );
      forms = (Array.isArray(listed?.data) ? listed.data : []).map((form: any) => ({
        id: String(form.id),
        name: form.name,
      }));
    }
    let pulled = 0;
    let created = 0;
    let skipped = 0;
    let failed = 0;
    for (const form of forms.slice(0, 25)) {
      const body: any = await graphGet(`/${encodeURIComponent(form.id)}/leads`, {
        fields: 'id,created_time,field_data',
        limit: '100',
      });
      for (const lead of Array.isArray(body?.data) ? body.data : []) {
        const leadgenId = String(lead?.id || '');
        if (!leadgenId) continue;
        pulled += 1;
        const result = await this.processLeadgen(
          {
            pageId: String(connection.pageId),
            formId: form.id,
            leadgenId,
            value: {
              leadgen_id: leadgenId,
              form_id: form.id,
              page_id: connection.pageId,
              created_time: lead.created_time,
              field_data: Array.isArray(lead.field_data) ? lead.field_data : [],
            },
          },
          { retry: true, connection },
        );
        if (result.status === 'created') created += 1;
        else if (result.status === 'failed') failed += 1;
        else skipped += 1;
      }
    }
    return { forms: forms.length, pulled, created, skipped, failed };
  }

  async retryEvent(user: AuthUser, id: string) {
    const event: any = await this.leadEvents.findOne({ _id: id, companyId: user.companyId });
    if (!event) throw new NotFoundException('Meta lead event not found');
    if (event.status === 'created') return event;
    if (!event.pageId) throw new BadRequestException('Meta lead event has no page mapping context');
    await this.processLeadgen(
      {
        pageId: String(event.pageId),
        formId: event.formId ? String(event.formId) : undefined,
        leadgenId: String(event.leadgenId),
        value: event.payload || {},
      },
      { retry: true },
    );
    return this.leadEvents.findOne({ _id: event._id, companyId: user.companyId }).lean();
  }

  /** Scheduler sweep for failed / previously unmapped lead events (bounded). */
  async retryPendingAllCompanies(limit = 100) {
    const cutoff = new Date(Date.now() - 7 * 24 * 3600_000);
    const rows: any[] = await this.leadEvents
      .find({
        status: { $in: ['failed', 'pending_token', 'unmapped', 'received'] },
        createdAt: { $gte: cutoff },
      })
      .sort({ createdAt: 1 })
      .limit(limit)
      .lean();
    let retried = 0;
    let created = 0;
    for (const row of rows) {
      if (!row.pageId || !row.leadgenId) continue;
      const result = await this.processLeadgen(
        {
          pageId: String(row.pageId),
          formId: row.formId ? String(row.formId) : undefined,
          leadgenId: String(row.leadgenId),
          value: row.payload || {},
        },
        { retry: true },
      );
      retried += 1;
      if (result.status === 'created') created += 1;
    }
    return { retried, created };
  }

  private handleWhatsappEvent(entries: any[]): void {
    this.logger.log(`Meta webhook whatsapp event: entries=${entries.length} (not processed by lead handler)`);
  }

  private verifySignature(rawBody?: Buffer, signature?: string): boolean {
    const secret = (process.env.META_APP_SECRET || this.config.get('app.metaAppSecret') || '').trim();
    if (!secret) {
      return process.env.NODE_ENV !== 'production';
    }
    if (!rawBody || !signature) return false;
    const clean = signature.startsWith('sha256=') ? signature.slice(7) : signature;
    const expected = createHmac('sha256', secret).update(rawBody).digest('hex');
    try {
      return clean.length === expected.length && timingSafeEqual(Buffer.from(clean), Buffer.from(expected));
    } catch {
      return false;
    }
  }
}
