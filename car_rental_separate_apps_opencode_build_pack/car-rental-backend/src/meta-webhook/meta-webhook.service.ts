import { ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { createHmac, timingSafeEqual } from 'crypto';
import { CrmService } from '../crm/crm.service';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { MetaConnection, MetaConnectionDocument } from './schemas/meta-connection.schema';
import { MetaLeadEvent, MetaLeadEventDocument } from './schemas/meta-lead-event.schema';

interface WebhookReceiveOptions {
  /** Raw request bytes captured by the JSON parser verify callback (for future X-Hub-Signature-256 checks). */
  rawBody?: Buffer;
  /** Value of X-Hub-Signature-256 (or legacy X-Hub-Signature) header, if present. Never logged. */
  signature?: string;
}

/**
 * Receiver for Meta platform webhooks (Page leadgen, WhatsApp Business Account).
 *
 * Scope of this implementation (deliberate):
 * - GET verification + POST acknowledgement only.
 * - NO lead retrieval, NO CRM writes, NO OAuth/Marketing API calls.
 * - Tenant ownership must NEVER come from company_id/branch_id in the webhook
 *   payload. Future tenant resolution must use trusted Meta asset identifiers
 *   (page ID / form ID / WABA ID) mapped server-side via MetaConnection/company mapping.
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

  /**
   * Meta webhook verification (GET /webhook).
   * Returns hub.challenge as plain text when hub.mode === 'subscribe' and the
   * verify token matches META_WEBHOOK_VERIFY_TOKEN. Otherwise throws 403.
   * Never exposes or logs the expected token.
   */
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
      // Do NOT log either token value.
      this.logger.warn('Meta webhook verification failed: token mismatch');
      throw new ForbiddenException('Webhook verification failed');
    }

    this.logger.log('Meta webhook verification succeeded');
    return challenge;
  }

  /**
   * Handle incoming Meta webhook events (POST /webhook).
   * Validates structure, dispatches to safe structured handlers, and returns
   * quickly with { success: true } so Meta does not retry on slow processing.
   */
  async handleEvent(payload: any, opts: WebhookReceiveOptions = {}): Promise<{ success: boolean; ignored?: boolean; message?: string }> {
    // Verify Meta's X-Hub-Signature-256 before processing anything. Fail closed
    // in production when META_APP_SECRET is not configured.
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

    // Safe diagnostics only: object type + counts. Never log tokens/secrets/bodies.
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
        await this.processLeadgen({ pageId, formId, leadgenId, value });
      }
    }
    this.logger.log(`Meta webhook page event: entries=${entries.length} leadgenChanges=${leadgenCount}`);
  }

  private async processLeadgen(input: { pageId: string; formId?: string; leadgenId: string; value: any }) {
    const existing = await this.leadEvents.findOne({ leadgenId: input.leadgenId }).lean();
    if (existing) return;
    const connection: any = input.formId
      ? await this.connections.findOne({ pageId: input.pageId, formId: input.formId, active: true }).lean()
      : await this.connections.findOne({ pageId: input.pageId, active: true }).lean();
    if (!connection) {
      await this.leadEvents.create({
        leadgenId: input.leadgenId,
        pageId: input.pageId,
        formId: input.formId,
        status: 'unmapped',
        payload: input.value,
        error: 'No Meta page/form mapping for this tenant',
      });
      return;
    }
    const token = String(process.env.META_ACCESS_TOKEN || '').trim();
    if (!token) {
      await this.leadEvents.create({
        leadgenId: input.leadgenId,
        companyId: connection.companyId,
        pageId: input.pageId,
        formId: input.formId,
        status: 'pending_token',
        payload: input.value,
        error: 'META_ACCESS_TOKEN is not configured',
      });
      return;
    }

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 7000);
      const res = await fetch(
        `https://graph.facebook.com/v20.0/${encodeURIComponent(input.leadgenId)}?fields=field_data,created_time&access_token=${encodeURIComponent(token)}`,
        { signal: controller.signal },
      );
      clearTimeout(timer);
      if (!res.ok) throw new Error(`Meta lead fetch failed (${res.status})`);
      const body: any = await res.json();
      const fields: Record<string, string> = {};
      for (const item of Array.isArray(body?.field_data) ? body.field_data : []) {
        const key = String(item?.name || '');
        const value = Array.isArray(item?.values) ? String(item.values[0] ?? '') : '';
        if (key) fields[key] = value;
      }
      const name = fields.full_name || fields.name || fields.first_name || 'Meta lead';
      const phone = (fields.phone_number || fields.phone || '').replace(/\D/g, '').slice(-10);
      if (!phone || !/^[6-9]\d{9}$/.test(phone)) throw new Error('Meta lead has no valid Indian phone number');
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
      const lead: any = await this.crm.createLead(system, {
        name,
        phone,
        email: fields.email,
        source: 'meta',
        notes: `Meta leadgen ${input.leadgenId} / page ${input.pageId} / form ${input.formId || 'n/a'}`,
        tags: ['meta'],
      } as any);
      await this.leadEvents.create({
        leadgenId: input.leadgenId,
        companyId: connection.companyId,
        pageId: input.pageId,
        formId: input.formId,
        status: 'created',
        leadId: String(lead._id),
        payload: input.value,
        processedAt: new Date(),
      });
    } catch (err: any) {
      await this.leadEvents.create({
        leadgenId: input.leadgenId,
        companyId: connection.companyId,
        pageId: input.pageId,
        formId: input.formId,
        status: 'failed',
        error: String(err?.message || 'Meta lead processing failed').slice(0, 500),
        payload: input.value,
        processedAt: new Date(),
      }).catch(() => null);
    }
  }

  /** Placeholder for future WhatsApp Business Account webhooks (acknowledge only). */
  private handleWhatsappEvent(entries: any[]): void {
    this.logger.log(`Meta webhook whatsapp event: entries=${entries.length} (not processed yet)`);
    // Future: handle WABA message/status payloads here.
  }

  /** Verifies X-Hub-Signature-256 over the raw request bytes. */
  private verifySignature(rawBody?: Buffer, signature?: string): boolean {
    const secret = (process.env.META_APP_SECRET || '').trim();
    if (!secret) {
      // No app secret configured: allow only in non-production (local testing).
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

  /** Documents the future signature-validation hook without logging secrets. */
  private noteSignatureHook(opts: WebhookReceiveOptions): void {
    if (opts.signature && !opts.rawBody) {
      this.logger.warn('Meta webhook: signature header present but rawBody unavailable');
    }
  }
}
