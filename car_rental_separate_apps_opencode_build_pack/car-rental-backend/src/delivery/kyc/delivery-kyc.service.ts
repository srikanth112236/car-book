import {
  BadRequestException,
  Injectable,
  Logger,
  Optional,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AuditLogService } from '../../common/audit/audit-log.service';
import { DeliveryProvidersService } from '../providers/delivery-providers.service';
import { RiderProfileService } from '../riders/rider-profile.service';
import { effectiveDocumentStatus } from '../riders/rider-profile.rules';
import {
  RiderDocumentRecord,
  RiderDocumentRecordDocument,
} from '../riders/schemas/rider-document.schema';
import {
  buildKycDocumentVerificationUpdate,
  normalizeKycResultStatus,
  normalizeKycWebhookPayload,
  resolveKycRecheckBatchSize,
  resolveKycRecheckWindowDays,
} from './kyc.rules';

export interface KycWebhookInput {
  rawBody: string | Buffer;
  signature?: string;
  timestamp?: string;
  eventId?: string;
}

export interface KycServiceOptions {
  now?: Date;
  env?: NodeJS.ProcessEnv;
}

export interface KycWebhookAck {
  received: boolean;
  eventId: string;
  duplicate: boolean;
  handled: boolean;
  reason?: string;
  documentId?: string;
  riderId?: string;
  documentStatus?: string;
}

export interface KycMaintenanceResult {
  job: 'delivery-kyc-maintenance';
  manualReviewDue: number;
  manualReviewBreached: number;
  recheckScanned: number;
  rechecked: number;
  rejected: number;
  manualReview: number;
  failed: number;
  checkedAt: string;
}

function iso(value: unknown): string | undefined {
  if (!value) return undefined;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
}

function sanitizeRecheckError(error: any): string {
  const response = typeof error?.getResponse === 'function' ? error.getResponse() : error?.response;
  const reason =
    (response && typeof response === 'object' && (response.reason || response.code)) ||
    error?.code ||
    error?.message ||
    'RECHECK_FAILED';
  const text = String(reason).trim().slice(0, 200);
  return text || 'RECHECK_FAILED';
}

/**
 * Delivery KYC/KYB provider integration (Chunk 8.2).
 *
 * - Verifies provider webhooks through the configured KycProvider adapter,
 *   applies idempotent document result updates and refreshes rider readiness.
 * - Tracks manual-review SLA breaches and performs bounded provider rechecks
 *   for verified/expiring documents; provider outages leave status unchanged.
 * - Raw document numbers/file references are never emitted in responses or
 *   audits; only status/reason/provider metadata is stored/audited.
 */
@Injectable()
export class DeliveryKycService {
  private readonly logger = new Logger(DeliveryKycService.name);

  constructor(
    @InjectModel(RiderDocumentRecord.name)
    private readonly documents: Model<RiderDocumentRecordDocument>,
    private readonly providers: DeliveryProvidersService,
    private readonly profiles: RiderProfileService,
    @Optional() private readonly audit?: AuditLogService,
  ) {}

  private now(options: KycServiceOptions = {}): Date {
    return options.now instanceof Date && Number.isFinite(options.now.getTime()) ? options.now : new Date();
  }

  private env(options: KycServiceOptions = {}): NodeJS.ProcessEnv {
    return options.env ?? process.env;
  }

  private async writeAudit(entry: Parameters<AuditLogService['write']>[0]): Promise<void> {
    if (!this.audit) return;
    try {
      await this.audit.write(entry);
    } catch (error: any) {
      this.logger.warn(`delivery KYC audit write failed: ${error?.message || error}`);
    }
  }

  private async refreshReadiness(companyId: string, riderId: string, now: Date, env: NodeJS.ProcessEnv): Promise<void> {
    try {
      await this.profiles.refreshReadinessSnapshot(companyId, riderId, now, env);
    } catch (error: any) {
      this.logger.warn(`delivery KYC readiness refresh failed for ${riderId}: ${error?.message || error}`);
    }
  }

  async handleWebhook(input: KycWebhookInput, options: KycServiceOptions = {}): Promise<KycWebhookAck> {
    if (!input || input.rawBody === undefined || input.rawBody === null) {
      throw new BadRequestException({
        code: 'KYC_WEBHOOK_INVALID_PAYLOAD',
        message: 'KYC webhook raw body is required',
      });
    }
    const verification = await this.providers.kyc.verifyWebhook({
      rawBody: input.rawBody,
      signature: input.signature,
      timestamp: input.timestamp,
      ...(input.eventId ? { eventId: input.eventId } : {}),
    });
    if (!verification?.valid) {
      const reason = String(verification?.reason ?? 'INVALID_SIGNATURE');
      if (reason.startsWith('PROVIDER_NOT_CONFIGURED')) {
        throw new ServiceUnavailableException({
          code: 'PROVIDER_NOT_CONFIGURED',
          provider: 'kyc',
          reason,
          message: 'Delivery KYC provider is not configured for webhooks',
        });
      }
      throw new UnauthorizedException({
        code: 'KYC_WEBHOOK_SIGNATURE_INVALID',
        reason,
        message: 'Delivery KYC webhook signature verification failed',
      });
    }
    const rawBody = Buffer.isBuffer(input.rawBody) ? input.rawBody.toString('utf8') : String(input.rawBody);
    let payload: any;
    try {
      payload = JSON.parse(rawBody);
    } catch {
      throw new BadRequestException({
        code: 'KYC_WEBHOOK_INVALID_PAYLOAD',
        message: 'KYC webhook payload must be valid JSON',
      });
    }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new BadRequestException({
        code: 'KYC_WEBHOOK_INVALID_PAYLOAD',
        message: 'KYC webhook payload must be a JSON object',
      });
    }
    const normalized = normalizeKycWebhookPayload(payload);
    const eventId = String(verification.eventId || normalized.eventId || input.eventId || '').trim();
    if (!eventId) {
      throw new BadRequestException({
        code: 'KYC_WEBHOOK_EVENT_ID_REQUIRED',
        message: 'KYC webhook event id is required',
      });
    }
    if (normalized.eventKind !== 'document_result' || !normalized.status) {
      return {
        received: true,
        eventId,
        duplicate: false,
        handled: false,
        reason: 'UNSUPPORTED_KYC_EVENT',
      };
    }
    const companyId = normalized.companyId;
    const riderId = normalized.riderId;
    const documentId = normalized.documentId;
    if (!companyId || !riderId || !documentId) {
      throw new BadRequestException({
        code: 'KYC_WEBHOOK_REFERENCE_REQUIRED',
        message: 'companyId, riderId and documentId are required for KYC result events',
      });
    }
    const now = this.now(options);
    const env = this.env(options);
    let expiresAt: Date | undefined;
    if (normalized.expiresAt) {
      const parsed = new Date(normalized.expiresAt);
      if (!Number.isFinite(parsed.getTime())) {
        throw new BadRequestException({
          code: 'KYC_WEBHOOK_EXPIRES_AT_INVALID',
          message: 'expiresAt must be a valid date',
        });
      }
      expiresAt = parsed;
    }
    const existing: any = await this.documents.findOne({ companyId, riderId, documentId }).lean();
    if (!existing) {
      return {
        received: true,
        eventId,
        duplicate: false,
        handled: false,
        reason: 'KYC_DOCUMENT_NOT_FOUND',
        documentId,
        riderId,
      };
    }
    if (Array.isArray(existing.processedWebhookEvents) && existing.processedWebhookEvents.includes(eventId)) {
      return {
        received: true,
        eventId,
        duplicate: true,
        handled: true,
        documentId,
        riderId,
        documentStatus: effectiveDocumentStatus(existing, now),
      };
    }
    const update = buildKycDocumentVerificationUpdate({
      status: normalized.status,
      providerName: this.providers.kyc.name,
      ...(normalized.provider ? { provider: normalized.provider } : {}),
      ...(normalized.reasonCode ? { reasonCode: normalized.reasonCode } : {}),
      ...(normalized.providerReference ? { providerReference: normalized.providerReference } : {}),
      ...(expiresAt ? { expiresAt } : {}),
      now,
      env,
    });
    const updated: any = await this.documents
      .findOneAndUpdate(
        { companyId, riderId, documentId, processedWebhookEvents: { $ne: eventId } },
        {
          $set: update.set,
          ...(Object.keys(update.unset).length ? { $unset: update.unset } : {}),
          $push: { processedWebhookEvents: { $each: [eventId], $slice: -20 } },
        },
        { new: true },
      )
      .lean();
    if (!updated) {
      const raced: any = await this.documents.findOne({ companyId, riderId, documentId }).lean();
      if (raced && Array.isArray(raced.processedWebhookEvents) && raced.processedWebhookEvents.includes(eventId)) {
        return {
          received: true,
          eventId,
          duplicate: true,
          handled: true,
          documentId,
          riderId,
          documentStatus: effectiveDocumentStatus(raced, now),
        };
      }
      return {
        received: true,
        eventId,
        duplicate: false,
        handled: false,
        reason: raced ? 'KYC_DOCUMENT_STATE_CONFLICT' : 'KYC_DOCUMENT_NOT_FOUND',
        ...(raced ? { documentId, riderId, documentStatus: effectiveDocumentStatus(raced, now) } : {}),
      };
    }
    await this.refreshReadiness(companyId, riderId, now, env);
    await this.writeAudit({
      companyId,
      actorId: 'kyc_webhook',
      action: 'delivery.kyc.webhook_processed',
      entity: 'rider.document',
      entityId: documentId,
      before: {
        status: effectiveDocumentStatus(existing, now),
        manualReview: existing.manualReview === true,
      },
      after: {
        eventId,
        eventType: normalized.eventType,
        provider: String(updated.verificationProvider || this.providers.kyc.name),
        documentId,
        riderId,
        status: String(updated.status || ''),
        reasonCode: normalized.reasonCode ?? null,
        ...(iso(updated.expiresAt) ? { expiresAt: iso(updated.expiresAt) } : {}),
      },
    });
    return {
      received: true,
      eventId,
      duplicate: false,
      handled: true,
      documentId,
      riderId,
      documentStatus: effectiveDocumentStatus(updated, now),
    };
  }

  /**
   * Scheduled maintenance: flags manual-review SLA breaches once and rechecks
   * due/expiring verified documents with the configured provider. Provider
   * errors are recorded without changing document status (fail safe).
   */
  async runMaintenance(options: KycServiceOptions = {}): Promise<KycMaintenanceResult> {
    const now = this.now(options);
    const env = this.env(options);
    const limit = resolveKycRecheckBatchSize(env);
    const result: KycMaintenanceResult = {
      job: 'delivery-kyc-maintenance',
      manualReviewDue: 0,
      manualReviewBreached: 0,
      recheckScanned: 0,
      rechecked: 0,
      rejected: 0,
      manualReview: 0,
      failed: 0,
      checkedAt: now.toISOString(),
    };

    let reviewRows: any[] = [];
    try {
      reviewRows =
        (await this.documents
          .find({
            manualReview: true,
            manualReviewDueAt: { $lte: now },
            manualReviewSlaBreachedAt: { $exists: false },
          })
          .limit(limit)
          .lean()) ?? [];
    } catch (error: any) {
      this.logger.warn(`KYC manual-review SLA scan failed: ${error?.message || error}`);
    }
    result.manualReviewDue = reviewRows.length;
    for (const row of reviewRows) {
      const companyId = String(row?.companyId ?? '').trim();
      const riderId = String(row?.riderId ?? '').trim();
      const documentId = String(row?.documentId ?? '').trim();
      if (!companyId || !riderId || !documentId) continue;
      try {
        const marked: any = await this.documents
          .findOneAndUpdate(
            {
              companyId,
              riderId,
              documentId,
              manualReview: true,
              manualReviewSlaBreachedAt: { $exists: false },
            },
            { $set: { manualReviewSlaBreachedAt: now } },
            { new: true },
          )
          .lean();
        if (!marked) continue;
        result.manualReviewBreached += 1;
        await this.writeAudit({
          companyId,
          actorId: 'scheduler',
          action: 'delivery.kyc.manual_review_sla_breached',
          entity: 'rider.document',
          entityId: documentId,
          after: {
            documentId,
            riderId,
            type: String(marked.type ?? ''),
            manualReviewDueAt: iso(marked.manualReviewDueAt) ?? null,
            provider: marked.verificationProvider ? String(marked.verificationProvider) : null,
          },
        });
      } catch (error: any) {
        this.logger.warn(`KYC manual-review SLA mark failed for ${documentId}: ${error?.message || error}`);
      }
    }

    const horizon = new Date(now.getTime() + resolveKycRecheckWindowDays(env) * 86_400_000);
    let recheckRows: any[] = [];
    try {
      recheckRows =
        (await this.documents
          .find({
            status: { $in: ['verified', 'approved'] },
            $or: [
              { recheckAt: { $lte: now } },
              { recheckAt: { $exists: false }, expiresAt: { $lte: horizon, $gte: now } },
            ],
          })
          .limit(limit)
          .lean()) ?? [];
    } catch (error: any) {
      this.logger.warn(`KYC recheck scan failed: ${error?.message || error}`);
    }
    result.recheckScanned = recheckRows.length;
    for (const row of recheckRows) {
      const companyId = String(row?.companyId ?? '').trim();
      const riderId = String(row?.riderId ?? '').trim();
      const documentId = String(row?.documentId ?? '').trim();
      const type = String(row?.type ?? '').trim();
      const fileReference = String(row?.fileReference ?? '').trim();
      if (!companyId || !riderId || !documentId || !type) continue;
      let verification: any;
      try {
        verification = await this.providers.kyc.verifyDocument({
          riderId,
          documentType: type,
          documentNumber: '',
          ...(fileReference ? { documentRef: fileReference } : {}),
          ...(row?.providerReference ? { providerReference: String(row.providerReference) } : {}),
        });
      } catch (error: any) {
        result.failed += 1;
        try {
          await this.documents.updateOne(
            { companyId, riderId, documentId },
            { $set: { lastRecheckAt: now, lastRecheckError: sanitizeRecheckError(error) } },
          );
        } catch {
          /* best-effort failure metadata */
        }
        continue;
      }
      const status = normalizeKycResultStatus(verification?.status);
      if (!status) {
        result.failed += 1;
        try {
          await this.documents.updateOne(
            { companyId, riderId, documentId },
            { $set: { lastRecheckAt: now, lastRecheckError: 'INVALID_PROVIDER_RESPONSE' } },
          );
        } catch {
          /* best-effort failure metadata */
        }
        continue;
      }
      const update = buildKycDocumentVerificationUpdate({
        status,
        providerName: this.providers.kyc.name,
        ...(verification?.provider ? { provider: String(verification.provider) } : {}),
        ...(verification?.reasonCode ? { reasonCode: String(verification.reasonCode) } : {}),
        ...(verification?.providerReference
          ? { providerReference: String(verification.providerReference) }
          : {}),
        now,
        env,
      });
      const unset = { ...update.unset, lastRecheckError: 1 };
      try {
        const updated: any = await this.documents
          .findOneAndUpdate(
            { companyId, riderId, documentId },
            { $set: { ...update.set, lastRecheckAt: now }, $unset: unset },
            { new: true },
          )
          .lean();
        if (!updated) continue;
        result.rechecked += 1;
        if (status === 'rejected') result.rejected += 1;
        if (status === 'manual_review') result.manualReview += 1;
        await this.refreshReadiness(companyId, riderId, now, env);
        await this.writeAudit({
          companyId,
          actorId: 'scheduler',
          action: 'delivery.kyc.document_rechecked',
          entity: 'rider.document',
          entityId: documentId,
          before: {
            status: effectiveDocumentStatus(row, now),
            manualReview: row?.manualReview === true,
          },
          after: {
            documentId,
            riderId,
            type,
            status: String(updated.status || status),
            provider: String(updated.verificationProvider || this.providers.kyc.name),
            reasonCode: verification?.reasonCode ? String(verification.reasonCode) : null,
            recheckAt: iso(updated.recheckAt) ?? null,
          },
        });
      } catch (error: any) {
        result.failed += 1;
        this.logger.warn(`KYC recheck update failed for ${documentId}: ${error?.message || error}`);
      }
    }

    if (
      result.manualReviewBreached > 0 ||
      result.rechecked > 0 ||
      result.failed > 0
    ) {
      await this.writeAudit({
        companyId: 'platform',
        actorId: 'scheduler',
        action: 'delivery.kyc.maintenance_run',
        entity: 'delivery.kyc',
        entityId: now.toISOString(),
        after: { ...result },
      });
    }
    return result;
  }
}
