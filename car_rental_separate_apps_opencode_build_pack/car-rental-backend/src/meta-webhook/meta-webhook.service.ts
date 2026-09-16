import { ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { timingSafeEqual } from 'crypto';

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

  constructor(private readonly config: ConfigService) {}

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
  handleEvent(payload: any, opts: WebhookReceiveOptions = {}): { success: boolean; ignored?: boolean; message?: string } {
    // Future: webhook signature validation (X-Hub-Signature-256 over opts.rawBody
    // with the Meta App Secret). Hook is ready — opts.rawBody is preserved in
    // main.ts for /webhook requests. Not enforced yet.
    this.noteSignatureHook(opts);

    if (!payload || typeof payload !== 'object') {
      this.logger.warn('Meta webhook: ignored non-object payload');
      return { success: true, ignored: true, message: 'Ignored non-object payload' };
    }

    const objectType = typeof payload.object === 'string' ? payload.object : 'unknown';
    const entries = Array.isArray(payload.entry) ? payload.entry : [];

    // Safe diagnostics only: object type + counts. Never log tokens/secrets/bodies.
    this.logger.log(`Meta webhook received: object=${objectType} entries=${entries.length}`);

    if (objectType === 'page') {
      this.handlePageEvent(payload, entries);
    } else if (objectType === 'whatsapp_business_account') {
      this.handleWhatsappEvent(entries);
    } else {
      this.logger.log(`Meta webhook: no handler for object=${objectType}; acknowledged`);
    }

    // Future extension points (not implemented yet):
    // - idempotency/deduplication: persist a key such as leadgenId/message ID
    //   (e.g. Redis via RedisModule) and skip already-processed events.
    // - asynchronous processing/queueing: hand structured leadgen items to a
    //   queue/worker (e.g. via EventsModule) instead of awaiting CRM work here.
    // - tenant resolution: map trusted Meta asset IDs (page/form/WABA IDs) to a
    //   company via the MetaConnection/company mapping. Never trust
    //   company_id/branch_id from the webhook request.
    return { success: true };
  }

  /** Structured handling for future Page `leadgen` events (logs IDs, no CRM writes yet). */
  private handlePageEvent(_payload: any, entries: any[]): void {
    let leadgenCount = 0;
    for (const entry of entries) {
      const pageId = typeof entry?.id === 'string' ? entry.id : 'unknown';
      const changes = Array.isArray(entry?.changes) ? entry.changes : [];
      for (const change of changes) {
        if (change?.field !== 'leadgen') continue;
        leadgenCount += 1;
        // Safe identifiers only (page/form/lead IDs + timestamp). No tokens.
        const value = change?.value ?? {};
        this.logger.log(
          `Meta leadgen event: pageId=${pageId} formId=${String(value?.form_id ?? 'unknown')} leadgenId=${String(value?.leadgen_id ?? 'unknown')} createdTime=${String(value?.created_time ?? entry?.time ?? 'unknown')}`,
        );
        // Future: enqueue { pageId, formId, leadgenId, createdTime } for async
        // lead retrieval + CRM creation. NOT implemented in this task.
      }
    }
    this.logger.log(`Meta webhook page event: entries=${entries.length} leadgenChanges=${leadgenCount}`);
  }

  /** Placeholder for future WhatsApp Business Account webhooks (acknowledge only). */
  private handleWhatsappEvent(entries: any[]): void {
    this.logger.log(`Meta webhook whatsapp event: entries=${entries.length} (not processed yet)`);
    // Future: handle WABA message/status payloads here.
  }

  /** Documents the future signature-validation hook without logging secrets. */
  private noteSignatureHook(opts: WebhookReceiveOptions): void {
    if (opts.signature && !opts.rawBody) {
      this.logger.warn('Meta webhook: signature header present but rawBody unavailable; skipping validation (hook ready)');
    }
    // Future: compute HMAC-SHA256(opts.rawBody, META_APP_SECRET) and compare
    // against opts.signature with timingSafeEqual. Never log either value.
  }
}
