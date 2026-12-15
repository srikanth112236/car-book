import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  PrivacyRequest,
  PrivacyRequestDocument,
} from '../portal/schemas/privacy-request.schema';
import {
  PrivacyRetentionRun,
  PrivacyRetentionRunDocument,
} from './schemas/privacy-retention-run.schema';
import {
  PrivacyRetentionPolicy,
  PrivacyRetentionPolicyDocument,
} from './schemas/privacy-retention-policy.schema';
import { Customer, CustomerDocument } from '../crm/schemas/customer.schema';
import { Upload, UploadDocument } from '../uploads/schemas/upload.schema';
import { StorageProvider } from '../uploads/storage.provider';
import { AuditLogService } from '../common/audit/audit-log.service';
import { AuthUser } from '../common/decorators/current-user.decorator';
import {
  ApproveRetentionDeletionDto,
  CreatePrivacyRequestDto,
  RunRetentionDto,
  UpdatePrivacyRequestDto,
} from './dto/privacy.dto';

/** Owner sign-off validity window for automated destructive retention. */
const APPROVAL_DAYS = Math.min(Math.max(Number(process.env.PRIVACY_RETENTION_APPROVAL_DAYS || 90), 1), 365);

/** Maximum items deleted by one sweep; the next daily run picks up the rest. */
const MAX_DELETE_BATCH = Math.min(
  Math.max(Number(process.env.PRIVACY_RETENTION_MAX_DELETE || 500), 1),
  5000,
);

@Injectable()
export class PrivacyService {
  constructor(
    @InjectModel(PrivacyRequest.name)
    private readonly requests: Model<PrivacyRequestDocument>,
    @InjectModel(PrivacyRetentionRun.name)
    private readonly retentionRuns: Model<PrivacyRetentionRunDocument>,
    @InjectModel(PrivacyRetentionPolicy.name)
    private readonly retentionPolicies: Model<PrivacyRetentionPolicyDocument>,
    @InjectModel(Customer.name) private readonly customers: Model<CustomerDocument>,
    @InjectModel(Upload.name) private readonly uploads: Model<UploadDocument>,
    private readonly storage: StorageProvider,
    private readonly auditLog: AuditLogService,
  ) {}

  async list(user: AuthUser, q: { status?: string; type?: string; limit?: any } = {}) {
    const filter: any = { companyId: user.companyId };
    if (q.status) filter.status = String(q.status);
    if (q.type) filter.type = String(q.type);
    const rows: any[] = await this.requests
      .find(filter)
      .sort({ dueAt: 1, createdAt: -1 })
      .limit(Math.min(Number(q.limit) || 200, 500))
      .lean();
    const customerIds = Array.from(new Set(rows.map((row) => String(row.customerId)).filter(Boolean)));
    const customers: any[] = customerIds.length
      ? await this.customers
          .find({ _id: { $in: customerIds }, companyId: user.companyId })
          .select('customerNumber name phone email status')
          .lean()
      : [];
    const byId = new Map(customers.map((customer) => [String(customer._id), customer]));
    return rows.map((row) => ({
      ...row,
      customer: byId.get(String(row.customerId)) || null,
      overdue: row.dueAt ? new Date(row.dueAt).getTime() < Date.now() : false,
    }));
  }

  async summary(user: AuthUser) {
    const [rows, retentionDue] = await Promise.all([
      this.requests.aggregate([
        { $match: { companyId: user.companyId } },
        { $group: { _id: '$status', count: { $sum: 1 } } },
      ]),
      this.uploads.countDocuments({
        companyId: user.companyId,
        retentionUntil: { $lt: new Date() },
        legalHold: { $ne: true },
      }),
    ]);
    const counts: Record<string, number> = {};
    let total = 0;
    for (const row of rows) {
      counts[String(row._id)] = Number(row.count || 0);
      total += Number(row.count || 0);
    }
    const overdue = await this.requests.countDocuments({
      companyId: user.companyId,
      status: { $in: ['pending', 'processing', 'in_progress'] },
      dueAt: { $lt: new Date() },
    });
    const legalHold = await this.requests.countDocuments({
      companyId: user.companyId,
      legalHold: true,
    });
    return {
      total,
      pending: counts.pending || 0,
      inProgress: (counts.in_progress || 0) + (counts.processing || 0),
      completed: counts.completed || 0,
      rejected: counts.rejected || 0,
      overdue,
      legalHold,
      retentionDue,
    };
  }

  async create(user: AuthUser, dto: CreatePrivacyRequestDto) {
    const customer: any = await this.customers.findOne({
      _id: dto.customerId,
      companyId: user.companyId,
    });
    if (!customer) throw new NotFoundException('Customer not found');
    const request = await this.requests.create({
      companyId: user.companyId,
      customerId: String(customer._id),
      type: dto.type,
      status: 'pending',
      notes: dto.notes ? String(dto.notes).slice(0, 2000) : undefined,
      dueAt: new Date(Date.now() + 30 * 24 * 3600 * 1000),
      audit: [{ at: new Date(), by: user.email, action: 'request.created' }],
    });
    await this.auditLog.write({
      companyId: user.companyId,
      actorId: user.sub,
      action: 'privacy.request.created',
      entity: 'privacy_request',
      entityId: String(request._id),
      after: { type: dto.type, customerId: String(customer._id) },
    });
    return request;
  }

  async update(user: AuthUser, id: string, dto: UpdatePrivacyRequestDto) {
    const request: any = await this.requests.findOne({ _id: id, companyId: user.companyId });
    if (!request) throw new NotFoundException('Privacy request not found');
    if (dto.status !== undefined) {
      request.status = dto.status;
      if (dto.status === 'completed') request.completedAt = new Date();
    }
    if (dto.ownerEmail !== undefined) request.ownerEmail = dto.ownerEmail || undefined;
    if (dto.legalHold !== undefined) request.legalHold = Boolean(dto.legalHold);
    if (dto.resolutionNote !== undefined) {
      request.resolutionNote = dto.resolutionNote ? String(dto.resolutionNote).slice(0, 2000) : undefined;
    }
    request.audit = [
      ...(request.audit || []),
      { at: new Date(), by: user.email, action: 'request.updated', status: request.status },
    ];
    await request.save();
    return request;
  }

  async execute(user: AuthUser, id: string) {
    const request: any = await this.requests.findOne({ _id: id, companyId: user.companyId });
    if (!request) throw new NotFoundException('Privacy request not found');
    if (request.legalHold) {
      throw new BadRequestException('This request is under legal hold and cannot be executed');
    }
    if (request.status === 'completed') {
      throw new BadRequestException('This request is already completed');
    }
    if (request.type === 'erasure') {
      const customer: any = await this.customers.findOne({
        _id: request.customerId,
        companyId: user.companyId,
      });
      if (!customer) throw new NotFoundException('Customer not found');
      customer.name = 'Deleted customer';
      customer.phone = `deleted-${String(customer._id)}`;
      customer.email = undefined;
      customer.address = undefined;
      customer.notes = undefined;
      customer.savedKyc = undefined;
      customer.savedAddresses = [];
      customer.corporateGst = undefined;
      customer.emergencyContact = undefined;
      customer.preferences = {};
      customer.status = 'deleted';
      await customer.save();
    }
    request.status = 'completed';
    request.completedAt = new Date();
    request.executedAt = new Date();
    request.handledBy = user.email;
    request.resolutionNote =
      request.type === 'erasure'
        ? 'Customer identity anonymised; statutory financial records retained.'
        : request.resolutionNote || 'Request completed';
    request.audit = [
      ...(request.audit || []),
      { at: new Date(), by: user.email, action: 'request.executed', type: request.type },
    ];
    await request.save();
    await this.auditLog.write({
      companyId: user.companyId,
      actorId: user.sub,
      action: 'privacy.request.executed',
      entity: 'privacy_request',
      entityId: String(request._id),
      after: { type: request.type, customerId: request.customerId },
    });
    return request;
  }

  private isTenantOwner(user: AuthUser): boolean {
    return user.isTenantAdmin === true || String(user.role || '').toUpperCase() === 'TENANT_ADMIN';
  }

  private assertOwner(user: AuthUser) {
    if (!this.isTenantOwner(user)) {
      throw new ForbiddenException('Owner sign-off requires a tenant administrator');
    }
  }

  private hasActiveApproval(policy: any): boolean {
    if (!policy?.destructiveDeletionApproved) return false;
    if (!policy.expiresAt) return true;
    return new Date(policy.expiresAt).getTime() > Date.now();
  }

  async retentionPolicy(user: AuthUser) {
    const policy: any = await this.retentionPolicies
      .findOne({ companyId: user.companyId })
      .lean();
    const approved = this.hasActiveApproval(policy);
    return {
      companyId: user.companyId,
      destructiveDeletionApproved: approved,
      deletionRequiresOwnerApproval: !approved,
      approvedBy: policy?.approvedBy,
      approvedAt: policy?.approvedAt,
      approvalNote: policy?.approvalNote,
      expiresAt: policy?.expiresAt,
      revokedBy: policy?.revokedBy,
      revokedAt: policy?.revokedAt,
      lastExecutedAt: policy?.lastExecutedAt,
      lastDeleted: Number(policy?.lastDeleted || 0),
      totalDeleted: Number(policy?.totalDeleted || 0),
      approvalDays: APPROVAL_DAYS,
      maxDeleteBatch: MAX_DELETE_BATCH,
    };
  }

  async approveRetentionDeletion(user: AuthUser, dto: ApproveRetentionDeletionDto) {
    this.assertOwner(user);
    if (String(dto?.confirmation || '').toUpperCase() !== 'DELETE') {
      throw new BadRequestException('Type DELETE to confirm destructive retention deletion');
    }
    const now = new Date();
    const expiresAt = new Date(now.getTime() + APPROVAL_DAYS * 24 * 3600 * 1000);
    const policy: any = await this.retentionPolicies.findOneAndUpdate(
      { companyId: user.companyId },
      {
        $set: {
          destructiveDeletionApproved: true,
          approvedBy: user.email,
          approvedAt: now,
          approvalNote: dto.notes ? String(dto.notes).slice(0, 500) : undefined,
          expiresAt,
          revokedBy: undefined,
          revokedAt: undefined,
        },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );
    await this.auditLog.write({
      companyId: user.companyId,
      actorId: user.sub,
      action: 'privacy.retention.approved',
      entity: 'privacy_retention_policy',
      entityId: String(policy?._id || user.companyId),
      after: { approvedBy: user.email, expiresAt, note: dto.notes },
    });
    return this.retentionPolicy(user);
  }

  async revokeRetentionDeletion(user: AuthUser) {
    this.assertOwner(user);
    const now = new Date();
    const policy: any = await this.retentionPolicies.findOneAndUpdate(
      { companyId: user.companyId },
      {
        $set: {
          destructiveDeletionApproved: false,
          revokedBy: user.email,
          revokedAt: now,
        },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );
    await this.auditLog.write({
      companyId: user.companyId,
      actorId: user.sub,
      action: 'privacy.retention.revoked',
      entity: 'privacy_retention_policy',
      entityId: String(policy?._id || user.companyId),
      after: { revokedBy: user.email },
    });
    return this.retentionPolicy(user);
  }

  async retentionPreview(user: AuthUser) {
    const rows: any[] = await this.uploads
      .find({
        companyId: user.companyId,
        retentionUntil: { $lt: new Date() },
      })
      .select('purpose size legalHold retentionUntil createdAt')
      .lean();
    const categories = new Map<string, { category: string; count: number; bytes: number; legalHoldSkipped: number }>();
    let legalHoldSkipped = 0;
    for (const row of rows) {
      const category = String(row.purpose || 'general');
      const entry =
        categories.get(category) || { category, count: 0, bytes: 0, legalHoldSkipped: 0 };
      if (row.legalHold) {
        entry.legalHoldSkipped += 1;
        legalHoldSkipped += 1;
        categories.set(category, entry);
        continue;
      }
      entry.count += 1;
      entry.bytes += Number(row.size || 0);
      categories.set(category, entry);
    }
    return {
      total: Array.from(categories.values()).reduce((sum, row) => sum + row.count, 0),
      bytes: Array.from(categories.values()).reduce((sum, row) => sum + row.bytes, 0),
      legalHoldSkipped,
      categories: Array.from(categories.values()).sort((a, b) => b.count - a.count),
      generatedAt: new Date(),
    };
  }

  /**
   * Destructive sweep: removes expired, non-legal-hold media objects and their
   * metadata rows. Bounded per run; remaining items are handled by the next run.
   */
  private async deleteExpiredUploads(user: AuthUser) {
    const rows: any[] = await this.uploads
      .find({
        companyId: user.companyId,
        retentionUntil: { $lt: new Date() },
        legalHold: { $ne: true },
      })
      .select('fileRef size purpose')
      .limit(MAX_DELETE_BATCH)
      .lean();
    let deleted = 0;
    let bytes = 0;
    for (const row of rows) {
      if (row.fileRef) await this.storage.deleteFile(row.fileRef);
      const result = await this.uploads.deleteOne({
        _id: row._id,
        companyId: user.companyId,
        legalHold: { $ne: true },
      });
      if (result?.deletedCount) {
        deleted += 1;
        bytes += Number(row.size || 0);
      }
    }
    return { deleted, bytes, attempted: rows.length };
  }

  async runRetention(user: AuthUser, dto: RunRetentionDto = {}) {
    const dryRun = dto.dryRun !== false;
    const policy: any = await this.retentionPolicies
      .findOne({ companyId: user.companyId })
      .lean();
    const approved = this.hasActiveApproval(policy);
    if (!dryRun && !approved) {
      throw new BadRequestException(
        'Destructive retention deletion requires tenant owner sign-off',
      );
    }
    if (!dryRun) this.assertOwner(user);

    const preview = await this.retentionPreview(user);
    let deleted = 0;
    let bytes = dryRun ? preview.bytes : 0;
    if (!dryRun) {
      const result = await this.deleteExpiredUploads(user);
      deleted = result.deleted;
      bytes = result.bytes;
    }
    const run = await this.retentionRuns.create({
      companyId: user.companyId,
      dryRun,
      runAt: new Date(),
      total: preview.total,
      bytes,
      legalHoldSkipped: preview.legalHoldSkipped,
      deleted,
      remaining: Math.max(0, preview.total - deleted),
      approvedBy: dryRun ? undefined : policy?.approvedBy || user.email,
      categories: preview.categories,
      createdBy: user.email,
      notes:
        dto.notes ||
        (dryRun
          ? 'Dry run only. Deletion requires explicit owner sign-off; legal-hold records are excluded.'
          : 'Destructive retention deletion executed under tenant owner sign-off.'),
    });
    if (!dryRun) {
      await this.retentionPolicies.updateOne(
        { companyId: user.companyId },
        {
          $set: { lastExecutedAt: new Date(), lastDeleted: deleted },
          $inc: { totalDeleted: deleted },
        },
      );
      await this.auditLog.write({
        companyId: user.companyId,
        actorId: user.sub,
        action: 'privacy.retention.executed',
        entity: 'privacy_retention_run',
        entityId: String((run as any)._id),
        before: { candidates: preview.total, legalHoldSkipped: preview.legalHoldSkipped },
        after: { deleted, bytes, remaining: Math.max(0, preview.total - deleted) },
      });
    }
    return {
      success: true,
      run,
      preview,
      deletionRequiresOwnerApproval: !approved,
      deleted,
    };
  }

  async listRetentionRuns(user: AuthUser) {
    return this.retentionRuns
      .find({ companyId: user.companyId })
      .sort({ runAt: -1 })
      .limit(50)
      .lean();
  }

  async runRetentionForCompany(companyId: string) {
    const user = {
      sub: 'scheduler',
      email: 'scheduler@system.local',
      companyId,
      branchIds: [],
      allBranches: true,
      roleIds: [],
      permissions: [],
      isTenantAdmin: true,
    } as AuthUser;
    const policy: any = await this.retentionPolicies.findOne({ companyId }).lean();
    const dryRun = !this.hasActiveApproval(policy);
    return this.runRetention(user, {
      dryRun,
      notes: dryRun
        ? 'Scheduled dry run; no owner sign-off on file'
        : 'Scheduled destructive retention sweep under owner sign-off',
    });
  }
}
