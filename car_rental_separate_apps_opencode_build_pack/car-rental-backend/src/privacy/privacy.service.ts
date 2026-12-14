import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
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
import { Customer, CustomerDocument } from '../crm/schemas/customer.schema';
import { Upload, UploadDocument } from '../uploads/schemas/upload.schema';
import { AuditLogService } from '../common/audit/audit-log.service';
import { AuthUser } from '../common/decorators/current-user.decorator';
import {
  CreatePrivacyRequestDto,
  RunRetentionDto,
  UpdatePrivacyRequestDto,
} from './dto/privacy.dto';

@Injectable()
export class PrivacyService {
  constructor(
    @InjectModel(PrivacyRequest.name)
    private readonly requests: Model<PrivacyRequestDocument>,
    @InjectModel(PrivacyRetentionRun.name)
    private readonly retentionRuns: Model<PrivacyRetentionRunDocument>,
    @InjectModel(Customer.name) private readonly customers: Model<CustomerDocument>,
    @InjectModel(Upload.name) private readonly uploads: Model<UploadDocument>,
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

  async runRetention(user: AuthUser, dto: RunRetentionDto = {}) {
    const preview = await this.retentionPreview(user);
    const run = await this.retentionRuns.create({
      companyId: user.companyId,
      dryRun: true,
      runAt: new Date(),
      total: preview.total,
      bytes: preview.bytes,
      legalHoldSkipped: preview.legalHoldSkipped,
      categories: preview.categories,
      createdBy: user.email,
      notes:
        dto.notes ||
        'Dry run only. Deletion requires explicit owner sign-off; legal-hold records are excluded.',
    });
    return {
      success: true,
      run,
      preview,
      deletionRequiresOwnerApproval: true,
      deleted: 0,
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
    } as AuthUser;
    return this.runRetention(user, { notes: 'Scheduled dry run' });
  }
}
