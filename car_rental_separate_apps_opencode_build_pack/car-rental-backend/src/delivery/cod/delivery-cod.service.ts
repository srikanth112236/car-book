import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { createHash, randomBytes } from 'node:crypto';
import { AuditLogService } from '../../common/audit/audit-log.service';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { assertResourceBranch } from '../../common/utils/scope.util';
import { DeliveryJob, DeliveryJobDocument } from '../jobs/schemas/delivery-job.schema';
import {
  resolveDeliveryJobOtpMaxAttempts,
  validateDeliveryJobOtpCode,
  verifyDeliveryJobOtpHash,
} from '../jobs/delivery-job-otp';
import type { DeliveryRiderPrincipal } from '../riders/rider-bearer.guard';
import {
  hashDeliveryTrackingToken,
  verifyDeliveryTrackingToken,
} from '../tracking/delivery-tracking-token.service';
import {
  COD_COLLECTION_METHODS,
  COD_REMITTANCE_METHODS,
  buildCodVarianceReport,
  computeCollectionVariance,
  isDeliveryCodEnabled,
  normalizeCodAmount,
  normalizeRemittancePeriod,
  resolveCodQrTtlSec,
  round2,
  toPaise,
} from './cod.rules';
import {
  UpiQrAdapter,
  resolveUpiQrAdapter,
} from './upi-qr.adapter';
import { CodCollection, CodCollectionDocument } from './schemas/cod-collection.schema';
import { CodRemittance, CodRemittanceDocument } from './schemas/cod-remittance.schema';

function plain(value: any): any {
  if (!value) return value;
  return typeof value.toObject === 'function' ? value.toObject() : value;
}

async function resolveQuery(value: any): Promise<any> {
  if (value && typeof value.lean === 'function') return value.lean();
  return value;
}

function iso(value: any): string | undefined {
  if (!value) return undefined;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
}

function validNow(value?: Date): Date {
  return value instanceof Date && Number.isFinite(value.getTime()) ? new Date(value.getTime()) : new Date();
}

function cleanId(value: unknown): string {
  return String(value ?? '').trim();
}

function collectionIdFor(companyId: string, jobId: string): string {
  const digest = createHash('sha256').update(`${companyId}:${jobId}`).digest('hex').slice(0, 24);
  return `codcol_${digest}`;
}

export interface DeliveryCodOptions {
  now?: Date;
  env?: NodeJS.ProcessEnv;
}

export interface CreatePendingCodCollectionInput {
  companyId: string;
  branchId?: string;
  jobId: string;
  jobNumber?: string;
  riderId?: string;
  customerId?: string;
  amountDue: number;
  now?: Date;
  session?: any;
}

export interface CodCollectInput {
  method?: string;
  amount?: number;
  otp?: string;
  upiRef?: string;
  qrId?: string;
}

export interface CodRemittanceCreateInput {
  riderId?: string;
  periodFrom?: string | Date;
  periodTo?: string | Date;
  amount?: number;
  remittanceRef?: string;
  method?: string;
  notes?: string;
}

const COD_JOB_STATUSES_FOR_COLLECTION = ['picked_up', 'in_transit', 'arrived_drop'];

/**
 * COD + UPI QR fallback + collection ledger + remittance reconciliation (Chunk 6.5).
 *
 * All public/rider/admin endpoints are gated by `DELIVERY_COD_ENABLED`
 * (default false, D7). COD is only available for `payment.mode='cod'` jobs and
 * collection confirmation requires the drop handover OTP (verified without
 * consuming it so deliver-verify still consumes it at completion). UPI QR uses
 * a provider adapter that is deterministic in dev and fails closed in
 * production (`UPI_QR_UNAVAILABLE`) until Track 8.1 live provider wiring.
 */
@Injectable()
export class DeliveryCodService {
  private readonly logger = new Logger(DeliveryCodService.name);

  constructor(
    @InjectModel(CodCollection.name) private readonly collections: Model<CodCollectionDocument>,
    @InjectModel(CodRemittance.name) private readonly remittances: Model<CodRemittanceDocument>,
    @InjectModel(DeliveryJob.name) private readonly jobs: Model<DeliveryJobDocument>,
    @Optional() private readonly auditLog?: AuditLogService,
    @Optional() private readonly upiQr?: UpiQrAdapter,
  ) {}

  private assertEnabled(env: NodeJS.ProcessEnv): void {
    if (!isDeliveryCodEnabled(env)) {
      throw new ForbiddenException({
        code: 'COD_DISABLED',
        message: 'COD is disabled (DELIVERY_COD_ENABLED=false)',
      });
    }
  }

  private upiAdapter(env: NodeJS.ProcessEnv): UpiQrAdapter {
    return this.upiQr ?? resolveUpiQrAdapter(env);
  }

  private async writeAudit(entry: any): Promise<void> {
    if (!this.auditLog) return;
    try {
      await this.auditLog.write(entry);
    } catch (error: any) {
      this.logger.warn(`COD audit write failed: ${error?.message || error}`);
    }
  }

  private scopeRider(actor: DeliveryRiderPrincipal): { companyId: string; riderId: string } {
    const companyId = String(actor?.companyId ?? '').trim();
    const riderId = String(actor?.riderId ?? '').trim();
    if (!companyId || !riderId) throw new ForbiddenException('Rider identity is required');
    return { companyId, riderId };
  }

  private async loadJob(companyId: string, jobIdInput: string): Promise<any> {
    const jobId = cleanId(jobIdInput);
    if (!jobId) throw new BadRequestException({ code: 'JOB_ID_REQUIRED', message: 'jobId is required' });
    const job: any = await resolveQuery(this.jobs.findOne({ companyId, jobId }));
    if (!job) {
      throw new NotFoundException({ code: 'JOB_NOT_FOUND', message: 'Delivery job not found', jobId });
    }
    return job;
  }

  private assertCodJob(job: any): void {
    if (String(job?.payment?.mode ?? 'prepaid') !== 'cod') {
      throw new BadRequestException({
        code: 'NOT_COD_JOB',
        message: 'This delivery job is not a Cash on Delivery job',
        jobId: job?.jobId,
      });
    }
  }

  private assertRiderCanCollect(job: any, riderId: string): void {
    if (String(job?.assignment?.riderId ?? '') !== riderId) {
      throw new ForbiddenException({
        code: 'COD_ACCESS_DENIED',
        message: 'COD collection is restricted to the assigned rider',
        jobId: job?.jobId,
      });
    }
    const status = String(job?.status ?? '');
    if (!COD_JOB_STATUSES_FOR_COLLECTION.includes(status)) {
      throw new ConflictException({
        code: 'INVALID_JOB_STATUS',
        message: `COD collection requires status picked_up, in_transit or arrived_drop (current '${status}')`,
        jobId: job?.jobId,
        status,
      });
    }
  }

  private async loadCollection(companyId: string, jobId: string): Promise<any> {
    const row: any = await resolveQuery(this.collections.findOne({ companyId, jobId }));
    if (!row) {
      throw new NotFoundException({
        code: 'COD_COLLECTION_NOT_FOUND',
        message: 'COD collection record not found for this job',
        jobId,
      });
    }
    return row;
  }

  private ensurePendingCollection(collection: any): void {
    if (String(collection?.status ?? 'pending') !== 'pending') {
      throw new ConflictException({
        code: 'COD_ALREADY_COLLECTED',
        message: `COD collection for this job is already ${String(collection?.status || 'collected')}`,
        jobId: collection?.jobId,
        collectionId: collection?.collectionId,
        status: collection?.status,
      });
    }
  }

  private async verifyDropOtpForCod(
    job: any,
    otpInput: unknown,
    now: Date,
    env: NodeJS.ProcessEnv,
    actorId: string,
  ): Promise<void> {
    const otp = validateDeliveryJobOtpCode(otpInput);
    const companyId = String(job.companyId);
    const jobId = String(job.jobId);
    if (job.dropOtpConsumedAt) {
      throw new ConflictException({
        code: 'COD_OTP_ALREADY_USED',
        message: 'Drop handover OTP has already been used',
        jobId,
      });
    }
    if (!job.dropOtpHash) {
      throw new ConflictException({
        code: 'COD_OTP_NOT_ISSUED',
        message: 'No drop handover OTP is stored for this job',
        jobId,
      });
    }
    const expiresAt = job.dropOtpExpiresAt ? new Date(job.dropOtpExpiresAt) : null;
    if (!expiresAt || !Number.isFinite(expiresAt.getTime()) || expiresAt.getTime() <= now.getTime()) {
      throw new BadRequestException({
        code: 'COD_OTP_EXPIRED',
        message: 'Drop handover OTP has expired',
        jobId,
      });
    }
    const maxAttempts = resolveDeliveryJobOtpMaxAttempts(env);
    const attempts = Number(job.dropOtpAttempts ?? 0);
    if (Number.isFinite(attempts) && attempts >= maxAttempts) {
      throw new HttpException(
        {
          code: 'COD_OTP_ATTEMPTS_EXCEEDED',
          message: 'Maximum COD OTP attempts exceeded',
          jobId,
          maxAttempts,
        },
        429,
      );
    }
    const valid = verifyDeliveryJobOtpHash(
      { companyId, jobId, stage: 'drop', otp },
      String(job.dropOtpHash),
      env,
    );
    if (valid) return;
    const nextAttempts = (Number.isFinite(attempts) ? attempts : 0) + 1;
    try {
      await this.jobs.updateOne(
        { companyId, jobId },
        { $inc: { dropOtpAttempts: 1 } },
      );
    } catch {
      /* attempt increment best-effort; rejection still applies */
    }
    await this.writeAudit({
      companyId,
      actorId,
      action: 'delivery.cod.otp_failed',
      entity: 'delivery.job',
      entityId: jobId,
      after: { stage: 'drop', attempts: nextAttempts, maxAttempts },
    });
    if (nextAttempts >= maxAttempts) {
      throw new HttpException(
        {
          code: 'COD_OTP_ATTEMPTS_EXCEEDED',
          message: 'Maximum COD OTP attempts exceeded',
          jobId,
          maxAttempts,
        },
        429,
      );
    }
    throw new UnauthorizedException({
      code: 'COD_OTP_INVALID',
      message: 'Invalid handover OTP for COD confirmation',
      jobId,
      remainingAttempts: maxAttempts - nextAttempts,
    });
  }

  private toCollectionDto(row: any) {
    const riskFlags = Array.isArray(row?.riskFlags) ? row.riskFlags.map(String) : [];
    return {
      collectionId: String(row?.collectionId ?? ''),
      companyId: String(row?.companyId ?? ''),
      ...(row?.branchId ? { branchId: String(row.branchId) } : {}),
      jobId: String(row?.jobId ?? ''),
      ...(row?.jobNumber ? { jobNumber: String(row.jobNumber) } : {}),
      ...(row?.riderId ? { riderId: String(row.riderId) } : {}),
      ...(row?.customerId ? { customerId: String(row.customerId) } : {}),
      currency: String(row?.currency ?? 'INR'),
      amountDue: round2(Number(row?.amountDue ?? 0)),
      amountCollected: round2(Number(row?.amountCollected ?? 0)),
      variance: round2(Number(row?.variance ?? 0)),
      mismatch: row?.mismatch === true,
      status: String(row?.status ?? 'pending'),
      ...(row?.method ? { method: String(row.method) } : {}),
      ...(row?.upiRef ? { upiRef: String(row.upiRef) } : {}),
      ...(row?.qrId ? { qrId: String(row.qrId) } : {}),
      ...(row?.upiUri ? { upiUri: String(row.upiUri) } : {}),
      ...(row?.qrProvider ? { qrProvider: String(row.qrProvider) } : {}),
      ...(row?.upiProvider ? { upiProvider: String(row.upiProvider) } : {}),
      ...(iso(row?.qrExpiresAt) ? { qrExpiresAt: iso(row.qrExpiresAt) } : {}),
      ...(row?.paymentVerified !== undefined ? { paymentVerified: row.paymentVerified === true } : {}),
      ...(row?.devMode !== undefined ? { devMode: row.devMode === true } : {}),
      ...(row?.live !== undefined ? { live: row.live === true } : {}),
      ...(row?.disclosure ? { disclosure: String(row.disclosure) } : {}),
      otpVerified: row?.otpVerified === true,
      ...(iso(row?.otpConfirmedAt) ? { otpConfirmedAt: iso(row.otpConfirmedAt) } : {}),
      ...(iso(row?.collectedAt) ? { collectedAt: iso(row.collectedAt) } : {}),
      ...(row?.collectedBy ? { collectedBy: String(row.collectedBy) } : {}),
      ...(iso(row?.remittedAt) ? { remittedAt: iso(row.remittedAt) } : {}),
      ...(row?.remittanceId ? { remittanceId: String(row.remittanceId) } : {}),
      ...(row?.remittanceRef ? { remittanceRef: String(row.remittanceRef) } : {}),
      ...(riskFlags.length ? { riskFlags } : {}),
      ...(iso(row?.createdAt) ? { createdAt: iso(row.createdAt) } : {}),
      ...(iso(row?.updatedAt) ? { updatedAt: iso(row.updatedAt) } : {}),
    };
  }

  private toRemittanceDto(row: any) {
    return {
      remittanceId: String(row?.remittanceId ?? ''),
      riderId: String(row?.riderId ?? ''),
      amount: round2(Number(row?.amount ?? 0)),
      remittanceRef: String(row?.remittanceRef ?? ''),
      ...(iso(row?.remittedAt ?? row?.recordedAt) ? { remittedAt: iso(row.remittedAt ?? row.recordedAt) } : {}),
      expectedAmount: round2(Number(row?.expectedAmount ?? 0)),
      variance: round2(Number(row?.variance ?? 0)),
      collectionCount: Number(row?.collectionCount ?? 0),
      ...(row?.status ? { status: String(row.status) } : {}),
      ...(row?.method ? { method: String(row.method) } : {}),
      ...(iso(row?.periodFrom) ? { periodFrom: iso(row.periodFrom) } : {}),
      ...(iso(row?.periodTo) ? { periodTo: iso(row.periodTo) } : {}),
      currency: String(row?.currency ?? 'INR'),
      ...(iso(row?.recordedAt) ? { recordedAt: iso(row.recordedAt) } : {}),
      ...(Array.isArray(row?.collectionIds) && row.collectionIds.length
        ? { collectionIds: row.collectionIds.map(String) }
        : {}),
    };
  }

  /** Create the pending collection ledger row for a COD booking (idempotent per job). */
  async createPendingCollection(input: CreatePendingCodCollectionInput) {
    const companyId = cleanId(input?.companyId);
    const jobId = cleanId(input?.jobId);
    if (!companyId || !jobId) {
      throw new BadRequestException({
        code: 'COD_COLLECTION_REQUIRED',
        message: 'companyId and jobId are required for a COD collection',
      });
    }
    const amountDue = normalizeCodAmount(input?.amountDue, 'amountDue', { min: 0.01 });
    const collectionId = collectionIdFor(companyId, jobId);
    const existing: any = await resolveQuery(this.collections.findOne({ collectionId }));
    if (existing) return this.toCollectionDto(existing);
    const now = validNow(input?.now);
    const doc: Record<string, any> = {
      collectionId,
      companyId,
      ...(input?.branchId ? { branchId: String(input.branchId) } : {}),
      jobId,
      ...(input?.jobNumber ? { jobNumber: String(input.jobNumber) } : {}),
      ...(input?.riderId ? { riderId: String(input.riderId) } : {}),
      ...(input?.customerId ? { customerId: String(input.customerId) } : {}),
      currency: 'INR',
      amountDue,
      amountCollected: 0,
      variance: 0,
      mismatch: false,
      status: 'pending',
      otpVerified: false,
      riskFlags: [],
      createdAt: now,
      updatedAt: now,
    };
    try {
      const created = input?.session
        ? await this.collections.create(doc as any, { session: input.session } as any)
        : await this.collections.create(doc as any);
      return this.toCollectionDto(plain(created));
    } catch (err: any) {
      if (err?.code === 11000) {
        const raced: any = await resolveQuery(this.collections.findOne({ collectionId }));
        if (raced) return this.toCollectionDto(raced);
      }
      throw err;
    }
  }

  async confirmCollection(
    actor: DeliveryRiderPrincipal,
    jobIdInput: string,
    dto: CodCollectInput,
    options: DeliveryCodOptions = {},
  ) {
    const env = options.env ?? process.env;
    this.assertEnabled(env);
    const now = validNow(options.now);
    const { companyId, riderId } = this.scopeRider(actor);
    const job = await this.loadJob(companyId, jobIdInput);
    this.assertCodJob(job);
    this.assertRiderCanCollect(job, riderId);
    if (!dto || typeof dto !== 'object') {
      throw new BadRequestException({
        code: 'COD_COLLECTION_PAYLOAD_REQUIRED',
        message: 'COD collection payload is required',
      });
    }
    const collection = await this.loadCollection(companyId, String(job.jobId));
    this.ensurePendingCollection(collection);
    const method = String(dto.method ?? '').trim().toLowerCase();
    if (!(COD_COLLECTION_METHODS as readonly string[]).includes(method)) {
      throw new BadRequestException({
        code: 'COD_METHOD_INVALID',
        message: `method must be one of ${COD_COLLECTION_METHODS.join(', ')}`,
        method: dto.method,
      });
    }
    const amountCollected = normalizeCodAmount(dto.amount, 'amount', { min: 1, max: 1_000_000 });
    let upiRef: string | undefined;
    let qrId: string | undefined = dto.qrId ? String(dto.qrId).trim().slice(0, 120) : undefined;
    let upiVerification: any;
    if (method === 'upi_qr') {
      upiRef = String(dto.upiRef ?? '').trim();
      if (!/^[A-Za-z0-9._:@/-]{4,120}$/.test(upiRef)) {
        throw new BadRequestException({
          code: 'COD_UPI_REF_INVALID',
          message: 'upiRef must be 4-120 characters (letters, digits, . _ : @ / -) when method=upi_qr',
        });
      }
      const adapter = this.upiAdapter(env);
      upiVerification = await adapter.verifyPayment({
        companyId,
        jobId: String(job.jobId),
        amountPaise: toPaise(amountCollected),
        upiRef,
        ...(qrId || collection.qrId ? { qrId: qrId || String(collection.qrId) } : {}),
        now,
      });
      if (!upiVerification?.verified) {
        throw new BadRequestException({
          code: 'COD_UPI_UNVERIFIED',
          message: 'UPI payment could not be verified by the provider',
          jobId: String(job.jobId),
          upiRef,
        });
      }
      if (Number(upiVerification.amountPaise) !== toPaise(amountCollected)) {
        throw new BadRequestException({
          code: 'COD_UPI_AMOUNT_MISMATCH',
          message: 'UPI verified amount does not match the submitted collection amount',
          jobId: String(job.jobId),
          expectedPaise: toPaise(amountCollected),
          actualPaise: Number(upiVerification.amountPaise),
        });
      }
      qrId = qrId || (collection.qrId ? String(collection.qrId) : upiVerification.qrId);
    }
    await this.verifyDropOtpForCod(job, dto.otp, now, env, riderId);
    const variance = computeCollectionVariance(Number(collection.amountDue), amountCollected);
    const setFields: Record<string, any> = {
      status: 'collected',
      method,
      amountCollected: variance.amountCollected,
      variance: variance.variance,
      mismatch: variance.mismatch,
      riderId,
      otpVerified: true,
      otpConfirmedAt: now,
      collectedAt: now,
      collectedBy: riderId,
      paymentVerified: method === 'cash' ? true : Boolean(upiVerification?.verified),
      disclosure:
        method === 'upi_qr'
          ? String(upiVerification?.disclosure || '')
          : 'Cash collected by rider; recorded in COD collection ledger.',
      updatedAt: now,
      ...(method === 'upi_qr'
        ? {
            upiRef,
            qrId,
            upiProvider: String(upiVerification?.provider || 'unknown'),
            devMode: Boolean(upiVerification?.devMode),
            live: Boolean(upiVerification?.live),
          }
        : {}),
    };
    const updateOp: Record<string, any> = {
      $set: setFields,
      ...(variance.mismatch ? { $addToSet: { riskFlags: 'cod_mismatch' } } : {}),
    };
    const updated: any = await resolveQuery(
      this.collections.findOneAndUpdate(
        { companyId, jobId: String(job.jobId), status: 'pending' },
        updateOp,
        { new: true },
      ),
    );
    if (!updated) {
      throw new ConflictException({
        code: 'COD_ALREADY_COLLECTED',
        message: 'COD collection for this job was already recorded',
        jobId: String(job.jobId),
      });
    }
    const jobUpdate: Record<string, any> = {
      $set: {
        'payment.status': 'cod_collected',
        'payment.collectedAt': now,
        'payment.collectedMethod': method,
        'payment.amountCollected': variance.amountCollected,
        'payment.collectionId': String(collection.collectionId),
        'payment.variance': variance.variance,
        'payment.mismatch': variance.mismatch,
        codOtpConfirmedAt: now,
        codCollectionStatus: 'collected',
        codCollectionId: String(collection.collectionId),
      },
      ...(variance.mismatch ? { $addToSet: { riskFlags: 'cod_mismatch' } } : {}),
    };
    try {
      await this.jobs.updateOne({ companyId, jobId: String(job.jobId) }, jobUpdate);
    } catch (error: any) {
      this.logger.warn(`COD job payment update failed for ${job.jobId}: ${error?.message || error}`);
    }
    await this.writeAudit({
      companyId,
      actorId: riderId,
      action: 'delivery.cod.collected',
      entity: 'delivery.job',
      entityId: String(job.jobId),
      after: {
        collectionId: String(collection.collectionId),
        jobId: String(job.jobId),
        riderId,
        method,
        amountDue: variance.amountDue,
        amountCollected: variance.amountCollected,
        variance: variance.variance,
        mismatch: variance.mismatch,
        otpVerified: true,
        ...(upiRef ? { upiRef, upiProvider: String(upiVerification?.provider || 'unknown') } : {}),
      },
    });
    return this.toCollectionDto(updated);
  }

  async createUpiQr(
    actor: DeliveryRiderPrincipal,
    jobIdInput: string,
    options: DeliveryCodOptions = {},
  ) {
    const env = options.env ?? process.env;
    this.assertEnabled(env);
    const now = validNow(options.now);
    const { companyId, riderId } = this.scopeRider(actor);
    const job = await this.loadJob(companyId, jobIdInput);
    this.assertCodJob(job);
    this.assertRiderCanCollect(job, riderId);
    const collection = await this.loadCollection(companyId, String(job.jobId));
    this.ensurePendingCollection(collection);
    const adapter = this.upiAdapter(env);
    const amountDue = round2(Number(collection.amountDue));
    const amountPaise = toPaise(amountDue);
    const qr = await adapter.createQr({
      companyId,
      jobId: String(job.jobId),
      ...(job.jobNumber ? { jobNumber: String(job.jobNumber) } : {}),
      amountPaise,
      currency: 'INR',
      reference: `COD-${String(job.jobNumber || job.jobId)}`,
      idempotencyKey: `cod-qr:${companyId}:${job.jobId}:${amountPaise}`,
      expiresInSec: resolveCodQrTtlSec(env),
      now,
    });
    const qrCreatedAt = now;
    const qrExpiresAt = qr.expiresAt ? new Date(qr.expiresAt) : new Date(now.getTime() + resolveCodQrTtlSec(env) * 1000);
    const updated: any = await resolveQuery(
      this.collections.findOneAndUpdate(
        { companyId, jobId: String(job.jobId), status: 'pending' },
        {
          $set: {
            qrId: String(qr.qrId),
            upiUri: String(qr.upiUri),
            qrProvider: String(qr.provider),
            qrCreatedAt,
            qrExpiresAt,
            devMode: Boolean(qr.devMode),
            live: Boolean(qr.live),
            disclosure: String(qr.disclosure || ''),
            updatedAt: now,
          },
        },
        { new: true },
      ),
    );
    if (!updated) {
      throw new ConflictException({
        code: 'COD_ALREADY_COLLECTED',
        message: 'COD collection for this job was already recorded',
        jobId: String(job.jobId),
      });
    }
    await this.writeAudit({
      companyId,
      actorId: riderId,
      action: 'delivery.cod.upi_qr_created',
      entity: 'delivery.job',
      entityId: String(job.jobId),
      after: {
        collectionId: String(collection.collectionId),
        qrId: String(qr.qrId),
        provider: String(qr.provider),
        amountDue,
        devMode: Boolean(qr.devMode),
        live: Boolean(qr.live),
      },
    });
    return {
      qrId: String(qr.qrId),
      jobId: String(job.jobId),
      amountDue,
      amountPaise,
      currency: 'INR',
      upiUri: String(qr.upiUri),
      qrPayload: String(qr.qrPayload),
      provider: String(qr.provider),
      expiresAt: qrExpiresAt.toISOString(),
      devMode: Boolean(qr.devMode),
      live: Boolean(qr.live),
      disclosure: String(qr.disclosure || ''),
      status: 'active',
    };
  }

  async confirmPublicUpi(
    jobIdInput: string,
    token: string | undefined,
    dto: { upiRef?: string; amount?: number; collectedAt?: string },
    options: DeliveryCodOptions = {},
  ) {
    const env = options.env ?? process.env;
    this.assertEnabled(env);
    const now = validNow(options.now);
    const jobId = cleanId(jobIdInput);
    if (!jobId) throw new BadRequestException({ code: 'JOB_ID_REQUIRED', message: 'jobId is required' });
    const rawToken = cleanId(token);
    if (!rawToken) {
      throw new BadRequestException({
        code: 'TRACKING_TOKEN_REQUIRED',
        message: 'A tracking token is required to confirm COD UPI payment',
      });
    }
    let payload: any;
    try {
      payload = verifyDeliveryTrackingToken(rawToken, { now, env });
    } catch {
      throw new BadRequestException({
        code: 'TRACKING_TOKEN_INVALID',
        message: 'Invalid or expired tracking token',
      });
    }
    if (String(payload?.jobId ?? '') !== jobId) {
      throw new BadRequestException({
        code: 'TRACKING_TOKEN_INVALID',
        message: 'Tracking token does not match this booking',
      });
    }
    const job: any = await resolveQuery(
      this.jobs.findOne({ companyId: payload.companyId, jobId }),
    );
    if (!job) {
      throw new NotFoundException({ code: 'JOB_NOT_FOUND', message: 'Delivery job not found', jobId });
    }
    const tracking = job.tracking && typeof job.tracking === 'object' ? job.tracking : {};
    if (tracking.revokedAt) {
      throw new BadRequestException({
        code: 'TRACKING_TOKEN_REVOKED',
        message: 'Tracking token has been revoked',
      });
    }
    if (
      String(tracking.tokenHash ?? '') !== hashDeliveryTrackingToken(rawToken) ||
      (tracking.expiresAt && new Date(tracking.expiresAt).getTime() <= now.getTime())
    ) {
      throw new BadRequestException({
        code: 'TRACKING_TOKEN_INVALID',
        message: 'Tracking token is no longer valid',
      });
    }
    this.assertCodJob(job);
    if (!dto || typeof dto !== 'object') {
      throw new BadRequestException({ code: 'COD_UPI_REF_INVALID', message: 'UPI confirmation payload is required' });
    }
    const upiRef = String(dto.upiRef ?? '').trim();
    if (!/^[A-Za-z0-9._:@/-]{4,120}$/.test(upiRef)) {
      throw new BadRequestException({
        code: 'COD_UPI_REF_INVALID',
        message: 'upiRef must be 4-120 characters (letters, digits, . _ : @ / -)',
      });
    }
    const amount = normalizeCodAmount(dto.amount, 'amount', { min: 1, max: 1_000_000 });
    const collection = await this.loadCollection(String(job.companyId), jobId);
    this.ensurePendingCollection(collection);
    const amountDue = round2(Number(collection.amountDue));
    if (Math.abs(amount - amountDue) >= 0.005) {
      throw new BadRequestException({
        code: 'COD_AMOUNT_MISMATCH',
        message: `UPI payment amount (${amount}) must equal the COD amount due (${amountDue})`,
        jobId,
        amountDue,
        amount,
      });
    }
    const adapter = this.upiAdapter(env);
    const verification = await adapter.verifyPayment({
      companyId: String(job.companyId),
      jobId,
      amountPaise: toPaise(amount),
      upiRef,
      ...(collection.qrId ? { qrId: String(collection.qrId) } : {}),
      now,
    });
    if (!verification?.verified || Number(verification.amountPaise) !== toPaise(amount)) {
      throw new BadRequestException({
        code: 'COD_UPI_UNVERIFIED',
        message: 'UPI payment could not be verified by the provider',
        jobId,
        upiRef,
      });
    }
    const updated: any = await resolveQuery(
      this.collections.findOneAndUpdate(
        { companyId: String(job.companyId), jobId, status: 'pending' },
        {
          $set: {
            status: 'collected',
            method: 'upi_qr',
            amountCollected: amount,
            variance: 0,
            mismatch: false,
            upiRef,
            ...(collection.qrId ? { qrId: String(collection.qrId) } : {}),
            upiProvider: String(verification.provider || 'unknown'),
            paymentVerified: true,
            devMode: Boolean(verification.devMode),
            live: Boolean(verification.live),
            disclosure: String(verification.disclosure || ''),
            otpVerified: false,
            collectedAt: now,
            collectedBy: 'public_upi',
            updatedAt: now,
          },
        },
        { new: true },
      ),
    );
    if (!updated) {
      throw new ConflictException({
        code: 'COD_ALREADY_COLLECTED',
        message: 'COD collection for this job was already recorded',
        jobId,
      });
    }
    try {
      await this.jobs.updateOne(
        { companyId: String(job.companyId), jobId },
        {
          $set: {
            'payment.status': 'cod_collected',
            'payment.collectedAt': now,
            'payment.collectedMethod': 'upi_qr',
            'payment.amountCollected': amount,
            'payment.collectionId': String(collection.collectionId),
            'payment.variance': 0,
            'payment.mismatch': false,
            codCollectionStatus: 'collected',
            codCollectionId: String(collection.collectionId),
          },
        },
      );
    } catch (error: any) {
      this.logger.warn(`COD UPI job update failed for ${jobId}: ${error?.message || error}`);
    }
    await this.writeAudit({
      companyId: String(job.companyId),
      actorId: 'public_upi',
      action: 'delivery.cod.upi_confirmed',
      entity: 'delivery.job',
      entityId: jobId,
      after: {
        collectionId: String(collection.collectionId),
        jobId,
        method: 'upi_qr',
        amountDue,
        amountCollected: amount,
        variance: 0,
        mismatch: false,
        upiRef,
        upiProvider: String(verification.provider || 'unknown'),
        devMode: Boolean(verification.devMode),
        live: Boolean(verification.live),
      },
    });
    return {
      ok: true,
      id: String(collection.collectionId),
      status: 'collected',
      message: 'COD UPI payment confirmed',
    };
  }

  async assertCollectedForDelivery(companyId: string, jobId: string): Promise<any> {
    const collection: any = await resolveQuery(
      this.collections.findOne({ companyId, jobId: String(jobId) }),
    );
    if (!collection || String(collection.status || 'pending') === 'pending') {
      throw new ConflictException({
        code: 'COD_COLLECTION_REQUIRED',
        message: 'Confirm COD collection before completing delivery',
        jobId,
        status: collection?.status ?? 'missing',
      });
    }
    return collection;
  }

  async listCollections(
    user: AuthUser,
    query: Record<string, any> = {},
    options: DeliveryCodOptions = {},
  ) {
    this.assertEnabled(options.env ?? process.env);
    const filter: Record<string, any> = { companyId: user.companyId };
    const status = String(query?.status ?? '').trim();
    if (status) filter.status = status;
    if (query?.branchId && query.branchId !== 'all') {
      assertResourceBranch(user, String(query.branchId));
      filter.branchId = String(query.branchId);
    }
    const q = String(query?.q ?? '').trim();
    if (q) {
      filter.$or = [
        { jobId: q },
        { jobNumber: q },
        { riderId: q },
        { remittanceRef: q },
        { remittanceId: q },
      ];
    }
    const page = Math.max(1, Number(query?.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(query?.limit) || 20));
    const queryBuilder: any = this.collections.find(filter);
    const chain = typeof queryBuilder.sort === 'function' ? queryBuilder.sort({ createdAt: -1 }) : queryBuilder;
    const rows = await resolveQuery(
      typeof chain.skip === 'function' ? chain.skip((page - 1) * limit).limit(limit) : chain,
    );
    return (rows || []).map((row: any) => this.toCollectionDto(plain(row)));
  }

  async listRemittances(
    user: AuthUser,
    query: Record<string, any> = {},
    options: DeliveryCodOptions = {},
  ) {
    this.assertEnabled(options.env ?? process.env);
    const filter: Record<string, any> = { companyId: user.companyId };
    const status = String(query?.status ?? '').trim();
    if (status) filter.status = status;
    const q = String(query?.q ?? '').trim();
    if (q) {
      filter.$or = [{ riderId: q }, { remittanceRef: q }, { remittanceId: q }];
    }
    if (query?.from || query?.to) {
      const recordedAt: Record<string, any> = {};
      const from = query?.from ? new Date(String(query.from)) : null;
      const to = query?.to ? new Date(String(query.to)) : null;
      if (from && Number.isFinite(from.getTime())) recordedAt.$gte = from;
      if (to && Number.isFinite(to.getTime())) recordedAt.$lte = to;
      if (Object.keys(recordedAt).length) filter.recordedAt = recordedAt;
    }
    const page = Math.max(1, Number(query?.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(query?.limit) || 20));
    const queryBuilder: any = this.remittances.find(filter);
    const chain = typeof queryBuilder.sort === 'function' ? queryBuilder.sort({ recordedAt: -1 }) : queryBuilder;
    const rows = await resolveQuery(
      typeof chain.skip === 'function' ? chain.skip((page - 1) * limit).limit(limit) : chain,
    );
    return (rows || []).map((row: any) => this.toRemittanceDto(plain(row)));
  }

  async createRemittance(
    user: AuthUser,
    dto: CodRemittanceCreateInput,
    options: DeliveryCodOptions = {},
  ) {
    const env = options.env ?? process.env;
    this.assertEnabled(env);
    const now = validNow(options.now);
    if (!dto || typeof dto !== 'object') {
      throw new BadRequestException({
        code: 'COD_REMITTANCE_REQUIRED',
        message: 'COD remittance payload is required',
      });
    }
    const riderId = cleanId(dto.riderId);
    if (riderId.length < 2 || riderId.length > 80) {
      throw new BadRequestException({
        code: 'COD_REMITTANCE_RIDER_INVALID',
        message: 'riderId must be 2-80 characters',
      });
    }
    const period = normalizeRemittancePeriod(dto.periodFrom, dto.periodTo);
    const amount = normalizeCodAmount(dto.amount, 'amount', { min: 1, max: 1_000_000 });
    const remittanceRef = cleanId(dto.remittanceRef);
    if (remittanceRef.length < 3 || remittanceRef.length > 120) {
      throw new BadRequestException({
        code: 'COD_REMITTANCE_REF_INVALID',
        message: 'remittanceRef must be 3-120 characters',
      });
    }
    const method = String(dto.method ?? 'bank').trim().toLowerCase();
    if (!(COD_REMITTANCE_METHODS as readonly string[]).includes(method)) {
      throw new BadRequestException({
        code: 'COD_REMITTANCE_METHOD_INVALID',
        message: `method must be one of ${COD_REMITTANCE_METHODS.join(', ')}`,
      });
    }
    const duplicate: any = await resolveQuery(
      this.remittances.findOne({ companyId: user.companyId, remittanceRef }),
    );
    if (duplicate) {
      throw new ConflictException({
        code: 'COD_REMITTANCE_DUPLICATE',
        message: 'A COD remittance with this remittanceRef already exists',
        remittanceRef,
        remittanceId: duplicate.remittanceId,
      });
    }
    const rows: any[] = await resolveQuery(
      this.collections.find({
        companyId: user.companyId,
        riderId,
        status: 'collected',
        collectedAt: { $gte: period.from, $lte: period.to },
      }),
    );
    const batch = (rows || []).map((row: any) => plain(row));
    if (!batch.length) {
      throw new BadRequestException({
        code: 'COD_NO_COLLECTIONS',
        message: 'No unremitted collected COD rows exist for this rider and period',
        riderId,
      });
    }
    const expectedAmount = round2(
      batch.reduce((sum, row) => sum + round2(Number(row.amountCollected ?? 0)), 0),
    );
    const variance = round2(amount - expectedAmount);
    const status = Math.abs(variance) < 0.005 ? 'matched' : 'variance';
    const remittanceId = `codrem_${now.getTime().toString(36)}_${randomBytes(4).toString('hex')}`;
    const collectionIds = batch.map((row) => String(row.collectionId));
    const jobIds = batch.map((row) => String(row.jobId));
    const doc: Record<string, any> = {
      remittanceId,
      companyId: user.companyId,
      ...(batch.find((row) => row.branchId)?.branchId
        ? { branchId: String(batch.find((row) => row.branchId)!.branchId) }
        : {}),
      riderId,
      periodFrom: period.from,
      periodTo: period.to,
      amount,
      expectedAmount,
      variance,
      currency: 'INR',
      collectionCount: batch.length,
      collectionIds,
      jobIds,
      method,
      remittanceRef,
      status,
      recordedBy: String(user.sub || 'admin'),
      source: 'admin_recorded',
      remittedAt: now,
      recordedAt: now,
      ...(dto.notes ? { notes: String(dto.notes).trim().slice(0, 500) } : {}),
    };
    let created: any;
    try {
      created = plain(await this.remittances.create(doc as any));
    } catch (err: any) {
      if (err?.code === 11000) {
        throw new ConflictException({
          code: 'COD_REMITTANCE_DUPLICATE',
          message: 'A COD remittance with this remittanceRef or remittanceId already exists',
          remittanceRef,
        });
      }
      throw err;
    }
    const updateResult: any = await this.collections.updateMany(
      {
        companyId: user.companyId,
        riderId,
        status: 'collected',
        jobId: { $in: jobIds },
      },
      {
        $set: {
          status: 'remitted',
          remittedAt: now,
          remittanceId,
          remittanceRef,
          updatedAt: now,
        },
      },
    );
    const modified = Number(updateResult?.modifiedCount ?? updateResult?.matchedCount ?? 0);
    if (modified < batch.length) {
      try {
        await (this.remittances as any).deleteOne({ companyId: user.companyId, remittanceId });
      } catch {
        /* rollback best-effort */
      }
      throw new ConflictException({
        code: 'COD_REMITTANCE_CONFLICT',
        message: 'COD collection rows changed while recording the remittance; retry',
        riderId,
        expectedCollections: batch.length,
        updatedCollections: modified,
      });
    }
    await this.writeAudit({
      companyId: user.companyId,
      actorId: user.sub,
      action: 'delivery.cod.remittance.recorded',
      entity: 'cod.remittance',
      entityId: remittanceId,
      after: {
        remittanceId,
        riderId,
        amount,
        expectedAmount,
        variance,
        status,
        collectionCount: batch.length,
        remittanceRef,
        method,
      },
    });
    return this.toRemittanceDto(created ?? doc);
  }

  async getVarianceReport(
    user: AuthUser,
    _query: Record<string, any> = {},
    options: DeliveryCodOptions = {},
  ) {
    const env = options.env ?? process.env;
    this.assertEnabled(env);
    const now = validNow(options.now);
    const collections: any[] = (await resolveQuery(this.collections.find({ companyId: user.companyId }))) || [];
    const remittances: any[] =
      (await resolveQuery(this.remittances.find({ companyId: user.companyId }))) || [];
    const collectionRows = collections.map((row) => plain(row));
    const remittanceRows = remittances.map((row) => plain(row));
    const report = buildCodVarianceReport({
      companyId: user.companyId,
      collections: collectionRows,
      remittances: remittanceRows,
      generatedAt: now,
      currency: 'INR',
    });
    return {
      ...report,
      collections: collectionRows.map((row) => this.toCollectionDto(row)),
      remittances: remittanceRows.map((row) => this.toRemittanceDto(row)),
    };
  }
}
