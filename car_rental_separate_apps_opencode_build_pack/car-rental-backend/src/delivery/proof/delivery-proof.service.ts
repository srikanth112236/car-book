import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { randomBytes } from 'node:crypto';
import { Model } from 'mongoose';
import { AuditLogService } from '../../common/audit/audit-log.service';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import type { PageQueryDto } from '../contracts/common.dto';
import type { ProofMediaCleanupDto, ProofMediaUploadDto } from '../contracts/rider.dto';
import type { ProofMediaCleanupResultDto, ProofMediaDto } from '../contracts/response.dto';
import { DeliveryJob, DeliveryJobDocument } from '../jobs/schemas/delivery-job.schema';
import type { DeliveryRiderPrincipal } from '../riders/rider-bearer.guard';
import { StorageProvider } from '../../uploads/storage.provider';
import { FraudAbuseService } from '../fraud/fraud-abuse.service';
import {
  buildProofWatermark,
  computeImageSha256,
  computeProofMediaHash,
  decodeProofMediaBase64,
  proofOrphanCutoff,
  resolveProofMaxBytes,
  resolveProofOrphanTtlHours,
  resolveProofUrlTtlSec,
  sanitizeProofFileName,
  validateProofGeo,
  validateProofMediaBytes,
  isProofStageAllowedForJobStatus,
} from './proof-media.rules';
import { ProofMedia, ProofMediaDocument } from './schemas/proof-media.schema';

function plain(value: any): any {
  if (!value) return value;
  return typeof value.toObject === 'function' ? value.toObject() : value;
}

function iso(value: unknown): string | undefined {
  if (!value) return undefined;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
}

function cleanId(value: unknown, label: string): string {
  const id = String(value ?? '').trim();
  if (!id) throw new BadRequestException(`${label} is required`);
  return id;
}

export interface ProofMediaUploadOptions {
  now?: Date;
  env?: NodeJS.ProcessEnv;
}

export interface ProofMediaCleanupOptions {
  companyId?: string;
  olderThanHours?: number;
  now?: Date;
  env?: NodeJS.ProcessEnv;
}

export interface LinkProofMediaInput {
  companyId: string;
  jobId: string;
  stage: string;
  proofId: string;
  refs: string[];
  now?: Date;
}

/**
 * Proof-of-delivery upload pipeline (Chunk 6.2).
 *
 * - Validates image magic bytes/type/name/size (JPEG/PNG/WebP only).
 * - Computes SHA-256 image hash + GPS/timestamp watermark metadata + chained
 *   proof hash, persists private media through `StorageProvider`, stores only
 *   metadata/hashes in `proofmedia`, writes an audit-chain entry and links the
 *   media to verified `proofofdelivery` records.
 * - Duplicate image hashes are rejected tenant-wide (`409
 *   PROOF_MEDIA_DUPLICATE`), flagged on the job risk list and audited; any DB
 *   failure deletes the just-written stored object so no orphan files remain.
 * - Role-scoped reads: riders can only access media for jobs assigned to
 *   them; admin/support (`settings.manage`) reads are tenant-scoped; a media
 *   id requested under another job id returns `404 PROOF_MEDIA_NOT_FOUND`.
 * - Orphaned unlinked uploads are purged after the orphan TTL (legal hold
 *   respected) by `cleanupOrphanedMedia` / the scheduled maintenance job.
 */
@Injectable()
export class DeliveryProofService {
  private readonly logger = new Logger(DeliveryProofService.name);

  constructor(
    @InjectModel(ProofMedia.name) private readonly proofMedia: Model<ProofMediaDocument>,
    @InjectModel(DeliveryJob.name) private readonly jobs: Model<DeliveryJobDocument>,
    private readonly storage: StorageProvider,
    @Optional() private readonly audit?: AuditLogService,
    @Optional() private readonly fraud?: FraudAbuseService,
  ) {}

  private companyScope(actor: DeliveryRiderPrincipal): { companyId: string; riderId: string } {
    const companyId = String(actor?.companyId ?? '').trim();
    const riderId = String(actor?.riderId ?? '').trim();
    if (!companyId || !riderId) {
      throw new ForbiddenException('Rider identity is required');
    }
    return { companyId, riderId };
  }

  private adminCompany(user: AuthUser): string {
    const companyId = String(user?.companyId ?? '').trim();
    if (!companyId) throw new ForbiddenException('No company scope');
    return companyId;
  }

  private async loadJob(companyId: string, jobId: string): Promise<any> {
    const job: any = plain(await this.jobs.findOne({ companyId, jobId }).lean());
    if (!job) {
      throw new NotFoundException({ code: 'JOB_NOT_FOUND', message: 'Delivery job not found', jobId });
    }
    return job;
  }

  private async requireRiderJobAccess(
    actor: DeliveryRiderPrincipal,
    jobIdInput: string,
  ): Promise<{ companyId: string; riderId: string; jobId: string; job: any }> {
    const { companyId, riderId } = this.companyScope(actor);
    const jobId = cleanId(jobIdInput, 'jobId');
    const job = await this.loadJob(companyId, jobId);
    if (String(job.assignment?.riderId ?? '') !== riderId) {
      throw new ForbiddenException({
        code: 'PROOF_ACCESS_DENIED',
        message: 'Proof media for this job is not accessible to this rider',
        jobId,
      });
    }
    return { companyId, riderId, jobId, job };
  }

  private async writeAudit(entry: Parameters<AuditLogService['write']>[0]): Promise<void> {
    if (!this.audit) return;
    try {
      await this.audit.write(entry);
    } catch (error: any) {
      this.logger.warn(`proof media audit write failed: ${error?.message || error}`);
    }
  }

  private async recordDuplicateFraud(input: {
    companyId: string;
    riderId: string;
    jobId: string;
    stage: string;
    existingMediaId?: string;
    existingJobId?: string;
    imageHash?: string;
    now: Date;
    env: NodeJS.ProcessEnv;
  }): Promise<void> {
    if (!this.fraud) return;
    try {
      await this.fraud.recordDuplicateProof({
        companyId: input.companyId,
        riderId: input.riderId,
        jobId: input.jobId,
        stage: input.stage,
        ...(input.existingMediaId ? { existingMediaId: input.existingMediaId } : {}),
        ...(input.existingJobId ? { existingJobId: input.existingJobId } : {}),
        ...(input.imageHash ? { imageHash: input.imageHash } : {}),
        now: input.now,
        env: input.env,
      });
    } catch (error: any) {
      this.logger.warn(`fraud duplicate proof record failed: ${error?.message || error}`);
    }
  }

  private signedUrl(row: any, now: Date, env: NodeJS.ProcessEnv): string | undefined {
    const fileRef = String(row?.fileRef ?? '').trim();
    if (!fileRef) return undefined;
    const storage: any = this.storage as any;
    if (storage && typeof storage.signedPrivateUrl === 'function') {
      const exp = Math.floor(now.getTime() / 1000) + resolveProofUrlTtlSec(env);
      try {
        return String(storage.signedPrivateUrl(fileRef, exp, String(row?.companyId ?? '')));
      } catch {
        return undefined;
      }
    }
    return row?.url ? String(row.url) : undefined;
  }

  private toDto(row: any, now: Date, env: NodeJS.ProcessEnv): ProofMediaDto {
    const url = this.signedUrl(row, now, env);
    return {
      mediaId: String(row.mediaId ?? ''),
      jobId: String(row.jobId ?? ''),
      stage: String(row.stage ?? ''),
      kind: String(row.kind ?? ''),
      mimeType: String(row.mimeType ?? ''),
      sizeBytes: Number(row.sizeBytes ?? 0),
      fileName: String(row.fileName ?? ''),
      fileRef: String(row.fileRef ?? ''),
      ...(url ? { url } : {}),
      imageHash: String(row.imageHash ?? ''),
      proofHash: String(row.proofHash ?? ''),
      watermark: row.watermark && typeof row.watermark === 'object' ? row.watermark : {},
      ...(row.geo && typeof row.geo === 'object' && Object.keys(row.geo).length ? { geo: row.geo } : {}),
      ...(row.accuracyM !== undefined && row.accuracyM !== null ? { accuracyM: Number(row.accuracyM) } : {}),
      ...(row.deviceId ? { deviceId: String(row.deviceId) } : {}),
      capturedAt: iso(row.capturedAt) ?? now.toISOString(),
      ...(iso(row.clientCapturedAt) ? { clientCapturedAt: iso(row.clientCapturedAt) } : {}),
      uploadedAt: iso(row.uploadedAt) ?? now.toISOString(),
      uploadedBy: String(row.uploadedBy ?? ''),
      ...(row.linkedProofId ? { linkedProofId: String(row.linkedProofId) } : {}),
      ...(iso(row.linkedAt) ? { linkedAt: iso(row.linkedAt) } : {}),
      ...(row.auditAction ? { auditAction: String(row.auditAction) } : {}),
      ...(row.storageProvider ? { storageProvider: String(row.storageProvider) } : {}),
    };
  }

  async uploadProofMedia(
    actor: DeliveryRiderPrincipal,
    jobIdInput: string,
    dto: ProofMediaUploadDto,
    options: ProofMediaUploadOptions = {},
  ): Promise<ProofMediaDto> {
    const { companyId, riderId, jobId, job } = await this.requireRiderJobAccess(actor, jobIdInput);
    if (!dto || typeof dto !== 'object') throw new BadRequestException('Proof media payload is required');
    const stage = String(dto.stage ?? '').trim();
    if (!['pickup', 'drop', 'rto'].includes(stage)) {
      throw new BadRequestException("stage must be 'pickup', 'drop' or 'rto'");
    }
    const kind = String(dto.kind ?? '').trim();
    if (!['photo', 'signature'].includes(kind)) {
      throw new BadRequestException("kind must be 'photo' or 'signature'");
    }
    const now = options.now instanceof Date && Number.isFinite(options.now.getTime()) ? options.now : new Date();
    const env = options.env ?? process.env;

    const leaseRevokedAt = job.assignment?.leaseRevokedAt
      ? new Date(String(job.assignment.leaseRevokedAt))
      : null;
    if (leaseRevokedAt && Number.isFinite(leaseRevokedAt.getTime())) {
      throw new ConflictException({
        code: 'ASSIGNMENT_LEASE_REVOKED',
        message: 'Delivery assignment lease has been revoked',
        jobId,
      });
    }
    const leaseExpiresAt = job.assignment?.leaseExpiresAt
      ? new Date(String(job.assignment.leaseExpiresAt))
      : null;
    if (leaseExpiresAt && Number.isFinite(leaseExpiresAt.getTime()) && leaseExpiresAt.getTime() <= now.getTime()) {
      throw new ConflictException({
        code: 'ASSIGNMENT_LEASE_EXPIRED',
        message: 'Delivery assignment lease has expired',
        jobId,
      });
    }
    const status = String(job.status ?? '');
    if (!isProofStageAllowedForJobStatus(stage, status)) {
      throw new ConflictException({
        code: 'PROOF_STAGE_NOT_ALLOWED',
        message: `Proof ${stage} upload is not allowed while job status is '${status}'`,
        jobId,
        stage,
        status,
      });
    }

    let clientCapturedAt: Date | undefined;
    if (dto.capturedAt !== undefined && dto.capturedAt !== null && String(dto.capturedAt).trim() !== '') {
      const parsed = new Date(String(dto.capturedAt));
      if (!Number.isFinite(parsed.getTime())) {
        throw new BadRequestException({ code: 'PROOF_CAPTURED_AT_INVALID', message: 'capturedAt must be a valid ISO date' });
      }
      if (parsed.getTime() > now.getTime() + 5 * 60_000) {
        throw new BadRequestException({
          code: 'PROOF_CAPTURED_AT_INVALID',
          message: 'capturedAt cannot be in the future',
        });
      }
      clientCapturedAt = parsed;
    }
    const capturedAt = clientCapturedAt ?? now;
    const geo = validateProofGeo(dto.geo);
    let accuracyM: number | undefined;
    if (dto.accuracyM !== undefined && dto.accuracyM !== null) {
      const parsed = Number(dto.accuracyM);
      if (!Number.isFinite(parsed) || parsed < 0 || parsed > 5000) {
        throw new BadRequestException('accuracyM must be between 0 and 5000');
      }
      accuracyM = Math.round(parsed);
    }
    const deviceId =
      dto.deviceId !== undefined && dto.deviceId !== null && String(dto.deviceId).trim() !== ''
        ? String(dto.deviceId).trim().slice(0, 120)
        : undefined;

    const buffer = decodeProofMediaBase64(dto.dataBase64, resolveProofMaxBytes(env));
    const mimeType = validateProofMediaBytes(buffer, dto.mimeType);
    const fileName = sanitizeProofFileName(dto.fileName, mimeType);
    const imageHash = computeImageSha256(buffer);

    // Duplicate image hash detection (tenant-wide unique image hash).
    const duplicate: any = plain(await this.proofMedia.findOne({ companyId, imageHash }).lean());
    if (duplicate) {
      try {
        await this.jobs.updateOne(
          { companyId, jobId },
          { $addToSet: { riskFlags: 'duplicate_proof_image' } },
        );
      } catch {
        /* additive risk flag */
      }
      await this.writeAudit({
        companyId,
        actorId: riderId,
        action: 'delivery.proof.duplicate_image',
        entity: 'proof.media',
        entityId: String(duplicate.mediaId ?? jobId),
        after: {
          jobId,
          stage,
          kind,
          existingMediaId: String(duplicate.mediaId ?? ''),
          existingJobId: String(duplicate.jobId ?? ''),
          reason: 'DUPLICATE_PROOF_IMAGE_HASH',
        },
      });
      await this.recordDuplicateFraud({
        companyId,
        riderId,
        jobId,
        stage,
        existingMediaId: String(duplicate.mediaId ?? ''),
        existingJobId: String(duplicate.jobId ?? ''),
        imageHash,
        now,
        env,
      });
      throw new ConflictException({
        code: 'PROOF_MEDIA_DUPLICATE',
        message: 'This image has already been used as proof',
        jobId,
        stage,
        existingMediaId: String(duplicate.mediaId ?? ''),
      });
    }

    const watermark = buildProofWatermark({
      jobId,
      stage: stage as any,
      kind: kind as any,
      capturedAt,
      now,
      geo,
      accuracyM,
      deviceId,
      imageHash,
    });
    const proofHash = computeProofMediaHash({
      companyId,
      jobId,
      stage,
      kind,
      imageHash,
      watermarkedAt: now.toISOString(),
      capturedAt: capturedAt.toISOString(),
      geo,
      accuracyM,
      deviceId,
    });

    const mediaId = `pmedia_${Date.now().toString(36)}_${randomBytes(6).toString('hex')}`;
    let stored: any;
    try {
      stored = await this.storage.savePrivate(
        buffer,
        fileName,
        mimeType,
        kind === 'signature' ? 'signature' : 'handover',
        7 * 24 * 3600,
        companyId,
      );
    } catch (error: any) {
      if (String(error?.message || '').includes('Invalid private media extension')) {
        throw new BadRequestException({ code: 'PROOF_FILE_NAME_INVALID', message: 'Invalid proof media file name' });
      }
      this.logger.warn(`proof media storage write failed for ${jobId}/${stage}: ${error?.message || error}`);
      throw new ServiceUnavailableException({
        code: 'PROOF_STORAGE_UNAVAILABLE',
        message: 'Proof media storage is temporarily unavailable; please retry',
      });
    }

    const doc: Record<string, any> = {
      mediaId,
      companyId,
      jobId,
      riderId,
      stage,
      kind,
      mimeType,
      sizeBytes: buffer.length,
      fileName,
      fileRef: String(stored?.fileRef ?? ''),
      storageProvider:
        typeof (this.storage as any)?.getProviderName === 'function'
          ? String((this.storage as any).getProviderName())
          : 'unknown',
      imageHash,
      proofHash,
      watermark,
      geo: geo ?? {},
      ...(accuracyM !== undefined ? { accuracyM } : {}),
      ...(deviceId ? { deviceId } : {}),
      capturedAt,
      ...(clientCapturedAt ? { clientCapturedAt } : {}),
      uploadedAt: now,
      uploadedBy: riderId,
      legalHold: false,
      auditAction: 'delivery.proof.media_uploaded',
      createdAt: now,
      updatedAt: now,
    };
    let created: any;
    try {
      created = plain(await this.proofMedia.create(doc as any));
    } catch (error: any) {
      // Storage cleanup: never leave an orphan file when metadata persistence fails.
      try {
        await this.storage.deleteFile(String(stored?.fileRef ?? ''));
      } catch (cleanupError: any) {
        this.logger.warn(`proof media cleanup after DB failure failed: ${cleanupError?.message || cleanupError}`);
      }
      if (error?.code === 11000) {
        try {
          await this.jobs.updateOne(
            { companyId, jobId },
            { $addToSet: { riskFlags: 'duplicate_proof_image' } },
          );
        } catch {
          /* additive risk flag */
        }
        await this.writeAudit({
          companyId,
          actorId: riderId,
          action: 'delivery.proof.duplicate_image',
          entity: 'proof.media',
          entityId: mediaId,
          after: { jobId, stage, kind, reason: 'DUPLICATE_PROOF_IMAGE_HASH' },
        });
        await this.recordDuplicateFraud({
          companyId,
          riderId,
          jobId,
          stage,
          existingMediaId: mediaId,
          imageHash,
          now,
          env,
        });
        throw new ConflictException({
          code: 'PROOF_MEDIA_DUPLICATE',
          message: 'This image has already been used as proof',
          jobId,
          stage,
        });
      }
      throw error;
    }

    await this.writeAudit({
      companyId,
      actorId: riderId,
      action: 'delivery.proof.media_uploaded',
      entity: 'proof.media',
      entityId: mediaId,
      after: {
        mediaId,
        jobId,
        riderId,
        stage,
        kind,
        mimeType,
        sizeBytes: buffer.length,
        imageHash,
        proofHash,
        capturedAt: capturedAt.toISOString(),
        uploadedAt: now.toISOString(),
        hasGeo: Boolean(geo),
        storageProvider: doc.storageProvider,
        auditAction: 'delivery.proof.media_uploaded',
      },
    });
    return this.toDto(created ?? doc, now, env);
  }

  async listRiderProofMedia(
    actor: DeliveryRiderPrincipal,
    jobIdInput: string,
    query: PageQueryDto = {},
    options: { now?: Date; env?: NodeJS.ProcessEnv } = {},
  ): Promise<ProofMediaDto[]> {
    const { companyId, jobId } = await this.requireRiderJobAccess(actor, jobIdInput);
    const now = options.now instanceof Date && Number.isFinite(options.now.getTime()) ? options.now : new Date();
    const env = options.env ?? process.env;
    const page = Math.max(1, Number(query?.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(query?.limit) || 20));
    const rows: any[] = (await this.proofMedia
      .find({ companyId, jobId })
      .sort({ uploadedAt: -1, createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean()) ?? [];
    return rows.map((row) => this.toDto(row, now, env));
  }

  async getRiderProofMedia(
    actor: DeliveryRiderPrincipal,
    jobIdInput: string,
    mediaIdInput: string,
    options: { now?: Date; env?: NodeJS.ProcessEnv } = {},
  ): Promise<ProofMediaDto> {
    const { companyId, jobId } = await this.requireRiderJobAccess(actor, jobIdInput);
    const mediaId = cleanId(mediaIdInput, 'mediaId');
    const row: any = plain(await this.proofMedia.findOne({ companyId, jobId, mediaId }).lean());
    if (!row) {
      throw new NotFoundException({
        code: 'PROOF_MEDIA_NOT_FOUND',
        message: 'Proof media not found for this job',
        jobId,
        mediaId,
      });
    }
    const now = options.now instanceof Date && Number.isFinite(options.now.getTime()) ? options.now : new Date();
    return this.toDto(row, now, options.env ?? process.env);
  }

  private async requireAdminJob(companyId: string, jobIdInput: string): Promise<{ jobId: string; job: any }> {
    const jobId = cleanId(jobIdInput, 'jobId');
    const job = await this.loadJob(companyId, jobId);
    return { jobId, job };
  }

  async listAdminProofMedia(
    user: AuthUser,
    jobIdInput: string,
    query: PageQueryDto = {},
    options: { now?: Date; env?: NodeJS.ProcessEnv } = {},
  ): Promise<ProofMediaDto[]> {
    const companyId = this.adminCompany(user);
    const { jobId } = await this.requireAdminJob(companyId, jobIdInput);
    const now = options.now instanceof Date && Number.isFinite(options.now.getTime()) ? options.now : new Date();
    const env = options.env ?? process.env;
    const page = Math.max(1, Number(query?.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(query?.limit) || 20));
    const rows: any[] = (await this.proofMedia
      .find({ companyId, jobId })
      .sort({ uploadedAt: -1, createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean()) ?? [];
    return rows.map((row) => this.toDto(row, now, env));
  }

  async getAdminProofMedia(
    user: AuthUser,
    jobIdInput: string,
    mediaIdInput: string,
    options: { now?: Date; env?: NodeJS.ProcessEnv } = {},
  ): Promise<ProofMediaDto> {
    const companyId = this.adminCompany(user);
    const { jobId } = await this.requireAdminJob(companyId, jobIdInput);
    const mediaId = cleanId(mediaIdInput, 'mediaId');
    const row: any = plain(await this.proofMedia.findOne({ companyId, jobId, mediaId }).lean());
    if (!row) {
      throw new NotFoundException({
        code: 'PROOF_MEDIA_NOT_FOUND',
        message: 'Proof media not found for this job',
        jobId,
        mediaId,
      });
    }
    const now = options.now instanceof Date && Number.isFinite(options.now.getTime()) ? options.now : new Date();
    return this.toDto(row, now, options.env ?? process.env);
  }

  /** Link uploaded media referenced by a verified pickup/drop/rto proof record. */
  async linkMediaToProof(input: LinkProofMediaInput): Promise<number> {
    const companyId = cleanId(input?.companyId, 'companyId');
    const jobId = cleanId(input?.jobId, 'jobId');
    const stage = cleanId(input?.stage, 'stage');
    const proofId = cleanId(input?.proofId, 'proofId');
    const refs = Array.isArray(input?.refs)
      ? [...new Set(input.refs.map((entry) => String(entry ?? '').trim()).filter(Boolean))]
      : [];
    if (!refs.length) return 0;
    const now = input.now instanceof Date && Number.isFinite(input.now.getTime()) ? input.now : new Date();
    try {
      const result: any = await this.proofMedia.updateMany(
        { companyId, jobId, stage, mediaId: { $in: refs } },
        { $set: { linkedProofId: proofId, linkedAt: now, updatedAt: now } },
      );
      return Number(result?.modifiedCount ?? result?.matchedCount ?? 0);
    } catch (error: any) {
      this.logger.warn(`proof media link failed for ${jobId}/${stage}: ${error?.message || error}`);
      return 0;
    }
  }

  /**
   * Purge orphaned proof media (unlinked uploads older than the orphan TTL)
   * and delete their stored objects. Legal-hold rows are never deleted.
   */
  async cleanupOrphanedMedia(
    options: ProofMediaCleanupOptions = {},
  ): Promise<ProofMediaCleanupResultDto> {
    const now = options.now instanceof Date && Number.isFinite(options.now.getTime()) ? options.now : new Date();
    const env = options.env ?? process.env;
    const requestedHours = Number(options.olderThanHours);
    const ttlHours =
      options.olderThanHours !== undefined &&
      options.olderThanHours !== null &&
      Number.isFinite(requestedHours)
        ? Math.min(720, Math.max(1, Math.trunc(requestedHours)))
        : resolveProofOrphanTtlHours(env);
    const cutoff = proofOrphanCutoff(now, ttlHours);
    const filter: Record<string, any> = {
      legalHold: { $ne: true },
      uploadedAt: { $lte: cutoff },
      $or: [
        { linkedProofId: { $exists: false } },
        { linkedProofId: null },
        { linkedProofId: '' },
      ],
      ...(options.companyId ? { companyId: options.companyId } : {}),
    };
    let rows: any[] = [];
    try {
      rows =
        (await this.proofMedia
          .find(filter)
          .sort({ uploadedAt: 1 })
          .limit(500)
          .lean()) ?? [];
    } catch (error: any) {
      this.logger.warn(`proof media cleanup scan failed: ${error?.message || error}`);
      return { scanned: 0, deleted: 0, filesDeleted: 0, failed: 0, generatedAt: now.toISOString() };
    }
    let deleted = 0;
    let filesDeleted = 0;
    let failed = 0;
    for (const row of rows) {
      try {
        await this.storage.deleteFile(String(row.fileRef ?? ''));
        filesDeleted += 1;
      } catch (error: any) {
        failed += 1;
        this.logger.warn(`proof media file delete failed for ${row.mediaId}: ${error?.message || error}`);
        continue; // keep row so the next sweep retries storage cleanup
      }
      try {
        await this.proofMedia.deleteOne({ companyId: row.companyId, mediaId: row.mediaId });
        deleted += 1;
      } catch (error: any) {
        failed += 1;
        this.logger.warn(`proof media row delete failed for ${row.mediaId}: ${error?.message || error}`);
      }
    }
    const result: ProofMediaCleanupResultDto = {
      scanned: rows.length,
      deleted,
      filesDeleted,
      failed,
      generatedAt: now.toISOString(),
    };
    await this.writeAudit({
      companyId: options.companyId || 'platform',
      action: 'delivery.proof.media_cleanup',
      entity: 'proof.media',
      entityId: options.companyId || 'platform',
      after: { ...result, orphanTtlHours: ttlHours, cutoff: cutoff.toISOString() },
    });
    return result;
  }

  /** Controller helper for admin cleanup endpoint. */
  async cleanupForAdmin(
    user: AuthUser,
    dto: ProofMediaCleanupDto = {},
    options: { now?: Date; env?: NodeJS.ProcessEnv } = {},
  ): Promise<ProofMediaCleanupResultDto> {
    const companyId = this.adminCompany(user);
    return this.cleanupOrphanedMedia({
      companyId,
      olderThanHours: dto?.olderThanHours,
      now: options.now,
      env: options.env,
    });
  }
}
