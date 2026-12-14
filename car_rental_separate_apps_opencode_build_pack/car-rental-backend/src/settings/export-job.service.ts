import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ConfigService } from '@nestjs/config';
import { Model } from 'mongoose';
import { createHash, createHmac, timingSafeEqual } from 'crypto';
import { Readable } from 'stream';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { AuditLogService } from '../common/audit/audit-log.service';
import { CounterService } from '../common/utils/counter.service';
import { QueueService } from '../common/queue/queue.service';
import { applyBranchFence, assertBranchAccess, assertResourceBranch, toPaged } from '../common/utils/scope.util';
import { StorageProvider } from '../uploads/storage.provider';
import { ExportFilterQuery, ExportService } from './export.service';
import { ExportJob, ExportJobDocument } from './schemas/export-job.schema';

function sha256(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex');
}

function streamToBuffer(stream: NodeJS.ReadableStream): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    stream.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
    stream.on('end', () => resolve(Buffer.concat(chunks)));
    stream.on('error', reject);
  });
}

@Injectable()
export class ExportJobService {
  private readonly logger = new Logger(ExportJobService.name);

  constructor(
    @InjectModel(ExportJob.name) private jobs: Model<ExportJobDocument>,
    private readonly exportService: ExportService,
    private readonly storage: StorageProvider,
    private readonly queue: QueueService,
    private readonly counters: CounterService,
    private readonly auditLog: AuditLogService,
    private readonly config: ConfigService,
  ) {}

  private secret(): string {
    const configured = String(process.env.EXPORT_SIGNING_SECRET || '').trim();
    if (configured) return configured;
    const fallback = String(process.env.MEDIA_SIGNING_SECRET || '').trim();
    if (fallback) return fallback;
    if ((process.env.NODE_ENV || '').toLowerCase() === 'production') {
      throw new BadRequestException('EXPORT_SIGNING_SECRET is required in production');
    }
    return process.env.JWT_ACCESS_SECRET || 'dev-export-signing-secret';
  }

  private signaturePayload(job: any): string {
    const completed = job.completedAt instanceof Date ? job.completedAt : new Date(job.completedAt);
    return `${job.exportNumber}|${job.sha256}|${job.companyId}|${completed.toISOString()}`;
  }

  private sign(job: any): string {
    return createHmac('sha256', this.secret()).update(this.signaturePayload(job)).digest('hex');
  }

  async create(user: AuthUser, query: ExportFilterQuery) {
    const format = query.format === 'json' ? 'json' : 'xlsx';
    const exportNumber = await this.counters.next(`export:${user.companyId}`, 'EXP-', 6);
    const job = await this.jobs.create({
      exportNumber,
      companyId: user.companyId,
      branchId: query.branchId && query.branchId !== 'all' ? query.branchId : undefined,
      requestedBy: String(user.sub),
      requestedByEmail: user.email,
      scope: {
        branchIds: user.branchIds || [],
        allBranches: Boolean(user.allBranches),
        role: user.role,
        permissions: user.permissions || [],
        isTenantAdmin: Boolean(user.isTenantAdmin),
        activeBranchId: user.activeBranchId,
      },
      format,
      range: query.range || 'monthly',
      from: query.from,
      to: query.to,
      status: 'Pending',
      attempts: 0,
    });
    await this.auditLog.write({
      companyId: user.companyId,
      branchId: query.branchId && query.branchId !== 'all' ? query.branchId : undefined,
      actorId: user.sub,
      action: 'export.requested',
      entity: 'export_job',
      entityId: String(job._id),
      after: { exportNumber, format, range: query.range || 'monthly' },
    });

    const queued = await this.queue.enqueueExportJob(String(job._id));
    if (!queued) {
      // Development fallback. The job is still persisted and processed on the
      // server, never in the browser.
      setImmediate(() => {
        void this.processJob(String(job._id)).catch((error) =>
          this.logger.warn(`Export job ${exportNumber} failed: ${error.message}`),
        );
      });
    }
    return job;
  }

  async processJob(id: string) {
    if (!id) throw new BadRequestException('Export job id is required');
    const job: any = await this.jobs.findById(id);
    if (!job) throw new NotFoundException('Export job not found');
    if (job.status === 'Completed') return job;
    if (
      job.status === 'Running' &&
      job.startedAt &&
      Date.now() - new Date(job.startedAt).getTime() < 10 * 60_000
    ) {
      return job;
    }

    job.status = 'Running';
    job.attempts = Number(job.attempts || 0) + 1;
    job.startedAt = new Date();
    job.error = undefined;
    await job.save();

    try {
      const scope = job.scope || {};
      const user: AuthUser = {
        sub: String(job.requestedBy),
        email: job.requestedByEmail || 'export-job',
        companyId: job.companyId,
        branchIds: Array.isArray(scope.branchIds) ? scope.branchIds : [],
        allBranches: Boolean(scope.allBranches),
        role: scope.role,
        roleIds: [],
        permissions: Array.isArray(scope.permissions) ? scope.permissions : [],
        isTenantAdmin: Boolean(scope.isTenantAdmin),
        activeBranchId: scope.activeBranchId,
      };
      const query: ExportFilterQuery = {
        format: job.format === 'json' ? 'json' : 'xlsx',
        range: job.range || 'monthly',
        from: job.from,
        to: job.to,
        branchId: job.branchId,
      };
      const buffer =
        job.format === 'json'
          ? Buffer.from(JSON.stringify(await this.exportService.exportJson(user, query), null, 2), 'utf8')
          : await this.exportService.exportExcelBuffer(user, query);
      const hash = sha256(buffer);
      const completedAt = new Date();
      const ext = job.format === 'json' ? 'json' : 'xlsx';
      const mime =
        job.format === 'json'
          ? 'application/json'
          : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
      const fileName = `Company_Backup_${completedAt.toISOString().split('T')[0]}_${job.exportNumber}.${ext}`;
      const stored = await this.storage.savePrivate(
        buffer,
        fileName,
        mime,
        'export',
        24 * 3600,
        job.companyId,
      );
      job.fileName = fileName;
      job.mime = mime;
      job.fileRef = stored.fileRef;
      job.size = buffer.length;
      job.sha256 = hash;
      job.completedAt = completedAt;
      job.expiresAt = new Date(completedAt.getTime() + 7 * 24 * 3600 * 1000);
      job.signatureAlgorithm = 'HMAC-SHA256';
      job.signature = this.sign(job);
      job.status = 'Completed';
      await job.save();

      await this.auditLog.write({
        companyId: job.companyId,
        branchId: job.branchId,
        actorId: job.requestedBy,
        action: 'export.completed',
        entity: 'export_job',
        entityId: String(job._id),
        after: {
          exportNumber: job.exportNumber,
          fileName,
          sha256: hash,
          size: buffer.length,
          signature: job.signature,
        },
      });
      return job;
    } catch (error: any) {
      job.status = 'Failed';
      job.error = String(error?.message || error).slice(0, 2000);
      await job.save().catch(() => undefined);
      await this.auditLog.write({
        companyId: job.companyId,
        branchId: job.branchId,
        actorId: job.requestedBy,
        action: 'export.failed',
        entity: 'export_job',
        entityId: String(job._id),
        after: { exportNumber: job.exportNumber, error: job.error },
      }).catch(() => undefined);
      throw error;
    }
  }

  list(user: AuthUser, q: any = {}) {
    const page = parseInt(q.page ?? '1', 10) || 1;
    const limit = Math.min(parseInt(q.limit ?? '20', 10) || 20, 100);
    const filter: any = { companyId: user.companyId };
    if (q.status) filter.status = q.status;
    if (q.branchId && q.branchId !== 'all') {
      assertBranchAccess(user, q.branchId);
      filter.branchId = q.branchId;
    } else {
      applyBranchFence(filter, user);
    }
    return Promise.all([
      this.jobs.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      this.jobs.countDocuments(filter),
    ]).then(([items, total]) => toPaged(items, total, page, limit));
  }

  async get(user: AuthUser, id: string) {
    const job: any = await this.jobs.findOne({ _id: id, companyId: user.companyId }).lean();
    if (!job) throw new NotFoundException('Export job not found');
    assertResourceBranch(user, job.branchId);
    return job;
  }

  async download(user: AuthUser, id: string) {
    const job: any = await this.get(user, id);
    if (job.status !== 'Completed' || !job.fileRef) {
      throw new BadRequestException(`Export job is ${job.status}, not Completed`);
    }
    const exp = Math.floor(Date.now() / 1000) + 15 * 60;
    return {
      exportNumber: job.exportNumber,
      fileName: job.fileName,
      mime: job.mime,
      size: job.size,
      sha256: job.sha256,
      signature: job.signature,
      signatureAlgorithm: job.signatureAlgorithm,
      downloadUrl: this.storage.signedPrivateUrl(job.fileRef, exp, job.companyId),
      expiresAt: new Date(exp * 1000).toISOString(),
    };
  }

  async verify(user: AuthUser, id: string) {
    const job: any = await this.get(user, id);
    if (job.status !== 'Completed' || !job.fileRef || !job.sha256) {
      throw new BadRequestException(`Export job is ${job.status}, not Completed`);
    }
    const object = await this.storage.getFile(job.fileRef);
    if (!object) throw new NotFoundException('Export file is missing from storage');
    const buffer = await streamToBuffer(object.stream as unknown as Readable);
    const actualSha256 = sha256(buffer);
    const expected = this.sign(job);
    const signatureValid =
      expected.length === String(job.signature || '').length &&
      timingSafeEqual(Buffer.from(expected), Buffer.from(String(job.signature || '')));
    return {
      ok: actualSha256 === job.sha256 && signatureValid,
      exportNumber: job.exportNumber,
      expectedSha256: job.sha256,
      actualSha256,
      hashValid: actualSha256 === job.sha256,
      signatureValid,
      signature: job.signature,
      signatureAlgorithm: job.signatureAlgorithm,
      checkedAt: new Date().toISOString(),
    };
  }
}
