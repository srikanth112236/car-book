import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { Connection, Model, Types } from 'mongoose';
import { ApprovalRequest, ApprovalRequestDocument } from './approval-request.schema';
import { assertIndependentApprover } from './maker-checker';
import { AuthUser } from '../decorators/current-user.decorator';
import { applyBranchFence, assertBranchAccess, assertResourceBranch } from '../utils/scope.util';
import { AuditLogService } from '../audit/audit-log.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { QueueService } from '../queue/queue.service';
import { WebPushService } from '../../push/web-push.service';

type InboxKind = 'handover' | 'kyc' | 'damage_claim' | 'refund' | 'credit_note' | 'expense';

type InboxStatus = 'pending' | 'decided' | 'all';

@Injectable()
export class ApprovalsService {
  private readonly logger = new Logger(ApprovalsService.name);

  constructor(
    @InjectModel(ApprovalRequest.name) private readonly model: Model<ApprovalRequestDocument>,
    @InjectConnection() private readonly connection: Connection,
    private readonly moduleRef: ModuleRef,
    private readonly auditLog: AuditLogService,
    private readonly notifications: NotificationsService,
    private readonly queue: QueueService,
    private readonly webPush: WebPushService,
  ) {}

  create(user: AuthUser, dto: any) {
    const entityType = String(dto?.entityType || '').trim();
    const entityId = String(dto?.entityId || '').trim();
    const action = String(dto?.action || '').trim();
    if (!entityType || !entityId || !action) {
      throw new BadRequestException('entityType, entityId and action are required');
    }
    return this.model.create({
      companyId: user.companyId,
      branchId: dto?.branchId && dto.branchId !== 'all' ? String(dto.branchId) : undefined,
      entityType,
      entityId,
      action,
      amount: Math.max(0, Number(dto?.amount) || 0),
      reason: dto?.reason ? String(dto.reason).slice(0, 2000) : undefined,
      status: 'pending',
      requestedBy: user.sub,
      metadata: dto?.metadata && typeof dto.metadata === 'object' ? dto.metadata : {},
    });
  }

  list(user: AuthUser, q: any = {}) {
    const filter: any = { companyId: user.companyId };
    applyBranchFence(filter, user);
    if (q.status) filter.status = q.status;
    if (q.entityType) filter.entityType = q.entityType;
    return this.model.find(filter).sort({ createdAt: -1 }).limit(200).lean();
  }

  async decide(user: AuthUser, id: string, approve: boolean, note?: string) {
    const request: any = await this.model.findOne({ _id: id, companyId: user.companyId });
    if (!request) throw new NotFoundException('Approval request not found');
    if (request.branchId) assertResourceBranch(user, request.branchId);
    if (request.status !== 'pending') throw new BadRequestException('Approval request is already decided');
    assertIndependentApprover({
      actorId: user.sub,
      requesterId: user.isPlatformSuperAdmin ? undefined : request.requestedBy,
      forbiddenMessage: 'The requester cannot approve their own request',
    });
    request.status = approve ? 'approved' : 'rejected';
    request.decidedBy = user.sub;
    request.decidedAt = new Date();
    request.decisionNote = note ? String(note).slice(0, 1000) : undefined;

    if (approve && request.entityType === 'credit_note') {
      const canIssueInvoice = user.isTenantAdmin || user.isPlatformSuperAdmin ||
        (user.permissions || []).includes('invoices.manage');
      if (!canIssueInvoice) {
        throw new ForbiddenException('invoices.manage is required to approve a credit note');
      }
      try {
        const { FinanceService } = await import('../../finance/finance.service');
        const finance = this.moduleRef.get(FinanceService, { strict: false });
        await finance.issueCreditNote(user, request.entityId, request.amount, request.reason);
        request.status = 'executed';
        request.executedAt = new Date();
      } catch (err: any) {
        request.status = 'failed';
        request.executionError = String(err?.message || err).slice(0, 1000);
      }
    }

    await request.save();
    await this.auditLog.write({
      companyId: user.companyId,
      branchId: request.branchId,
      actorId: user.sub,
      action: `approval.${request.entityType}.${approve ? 'approved' : 'rejected'}`,
      entity: 'approval_request',
      entityId: String(request._id),
      after: {
        entityType: request.entityType,
        entityId: request.entityId,
        amount: request.amount,
        status: request.status,
        note: request.decisionNote,
      },
    });
    return request;
  }

  private has(user: AuthUser, ...permissions: string[]) {
    if (user.isPlatformSuperAdmin || user.isTenantAdmin) return true;
    return permissions.some((permission) => (user.permissions || []).includes(permission));
  }

  private scope(user: AuthUser, branchId?: string) {
    const filter: any = { companyId: user.companyId };
    if (branchId && branchId !== 'all') {
      assertBranchAccess(user, branchId);
      filter.branchId = branchId;
    } else {
      applyBranchFence(filter, user);
    }
    return filter;
  }

  private ids(values: Array<string | undefined>) {
    return [
      ...new Set(
        values
          .filter((value): value is string => Boolean(value) && Types.ObjectId.isValid(String(value)))
          .map((value) => String(value)),
      ),
    ].map((value) => new Types.ObjectId(value));
  }

  private async loadRelated(user: AuthUser, items: any[]) {
    const db = this.connection.db;
    const bookingIds = this.ids(items.map((item) => item.bookingId));
    const userIds = this.ids(items.map((item) => item.requestedById));
    const invoiceIds = this.ids(
      items.filter((item) => item.kind === 'credit_note').map((item) => item.entityId),
    );

    const bookings = bookingIds.length
      ? await db
          .collection('bookings')
          .find({ companyId: user.companyId, _id: { $in: bookingIds } })
          .project({ bookingNumber: 1, customerId: 1, branchId: 1, scheduledAt: 1 })
          .toArray()
      : [];
    const customerIds = this.ids([
      ...items.map((item) => item.customerId),
      ...bookings.map((row: any) => (row.customerId ? String(row.customerId) : undefined)),
    ]);

    const [customers, users, invoices] = await Promise.all([
      customerIds.length
        ? db
            .collection('customers')
            .find({ companyId: user.companyId, _id: { $in: customerIds } })
            .project({ name: 1 })
            .toArray()
        : [],
      userIds.length
        ? db
            .collection('users')
            .find({ _id: { $in: userIds }, companyId: user.companyId })
            .project({ name: 1, email: 1 })
            .toArray()
        : [],
      invoiceIds.length
        ? db
            .collection('invoices')
            .find({ companyId: user.companyId, _id: { $in: invoiceIds } })
            .project({ invoiceNumber: 1 })
            .toArray()
        : [],
    ]);

    return {
      bookings: new Map<string, any>(
        bookings.map((row: any): [string, any] => [String(row._id), row]),
      ),
      customers: new Map<string, any>(
        customers.map((row: any): [string, any] => [String(row._id), row]),
      ),
      users: new Map<string, any>(
        users.map((row: any): [string, any] => [String(row._id), row]),
      ),
      invoices: new Map<string, any>(
        invoices.map((row: any): [string, any] => [String(row._id), row]),
      ),
    };
  }

  private stringField(field: any) {
    return { $convert: { input: field, to: 'string', onError: null, onNull: null } };
  }

  private objectIdField(field: any) {
    return { $convert: { input: field, to: 'objectId', onError: null, onNull: null } };
  }

  async inbox(user: AuthUser, q: any = {}) {
    const status: InboxStatus =
      q.status === 'decided' || q.status === 'all' ? q.status : 'pending';
    const kinds: InboxKind[] = [];
    if (this.has(user, 'inspection.manage')) kinds.push('handover', 'kyc', 'damage_claim');
    if (this.has(user, 'payments.refund', 'payments.manage')) kinds.push('refund');
    if (this.has(user, 'payments.manage')) kinds.push('expense');
    if (this.has(user, 'invoices.manage', 'settings.manage')) kinds.push('credit_note');

    const requestedKind = q.kind && q.kind !== 'all' ? String(q.kind) : null;
    if (requestedKind && !kinds.includes(requestedKind as InboxKind)) {
      return {
        data: [],
        meta: {
          total: 0,
          page: 1,
          limit: 25,
          pages: 1,
          counts: { pending: 0, byKind: {} },
        },
      };
    }

    const db = this.connection.db;
    const scope = this.scope(user, q.branchId);
    const settings = await db.collection('companysettings').findOne({ companyId: user.companyId });
    const policy = settings?.approvals || {};
    const allowOwnerOverride = policy.selfApproval !== 'never';
    const sla = {
      handover: Math.max(1, Number(policy.handoverSlaHours ?? 12) || 12),
      kyc: Math.max(1, Number(policy.handoverSlaHours ?? 12) || 12),
      refund: Math.max(1, Number(policy.refundSlaHours ?? 24) || 24),
      credit_note: Math.max(1, Number(policy.creditNoteSlaHours ?? 24) || 24),
      expense: Math.max(1, Number(policy.expenseSlaHours ?? 24) || 24),
      damage_claim: Math.max(1, Number(policy.damageSlaHours ?? 24) || 24),
    };
    const page = Math.max(1, Number(q.page) || 1);
    const limit = Math.min(50, Math.max(1, Number(q.limit) || 25));
    const search = String(q.search || '').trim();
    const rx = search ? new RegExp(search.replace(/[^a-zA-Z0-9 _@.-]/g, '').slice(0, 80), 'i') : null;

    const andMatch = (...parts: any[]) => {
      const filtered = parts.filter((part) => part && Object.keys(part).length > 0);
      return filtered.length ? { $and: filtered } : {};
    };

    const projectCommon = {
      sourceId: { $toString: '$_id' },
      amount: { $ifNull: ['$amount', 0] },
      requestedAt: { $ifNull: ['$requestedAt', '$createdAt'] },
      branchId: 1,
      customerId: 1,
    };

    const inspectionStatusGroup = {
      $switch: {
        branches: [
          { case: { $eq: ['$status', 'submitted'] }, then: 'pending' },
          { case: { $eq: ['$status', 'approved'] }, then: 'approved' },
          { case: { $eq: ['$status', 'rejected'] }, then: 'rejected' },
        ],
        default: 'approved',
      },
    };

    const pipeline: any[] = [
      { $match: { ...scope, entityType: 'credit_note' } },
      {
        $project: {
          ...projectCommon,
          kind: 'credit_note',
          title: 'Credit note',
          description: { $ifNull: ['$reason', 'Invoice adjustment requested'] },
          rawStatus: '$status',
          requestedById: this.stringField('$requestedBy'),
          requestedByObjectId: this.objectIdField('$requestedBy'),
          bookingObjectId: this.objectIdField('$metadata.bookingId'),
          customerObjectId: this.objectIdField('$metadata.customerId'),
          invoiceObjectId: this.objectIdField('$entityId'),
          entityId: { $toString: '$entityId' },
          expenseRef: null,
          inspectionType: null,
          decidedAt: '$decidedAt',
        },
      },
      {
        $unionWith: {
          coll: 'refundrequests',
          pipeline: [
            { $match: scope },
            {
              $project: {
                ...projectCommon,
                kind: 'refund',
                title: { $concat: ['Refund ', { $ifNull: ['$refundNumber', ''] }] },
                description: { $ifNull: ['$reason', 'Refund requested'] },
                rawStatus: '$status',
                requestedById: this.stringField('$requestedBy'),
                requestedByObjectId: this.objectIdField('$requestedBy'),
                bookingObjectId: this.objectIdField('$bookingId'),
                customerObjectId: this.objectIdField('$customerId'),
                invoiceObjectId: null,
                entityId: null,
                expenseRef: null,
                inspectionType: null,
                decidedAt: { $ifNull: ['$approvedAt', '$rejectedAt', '$executedAt', '$createdAt'] },
              },
            },
          ],
        },
      },
      {
        $unionWith: {
          coll: 'inspections',
          pipeline: [
            { $match: { ...scope, status: { $in: ['submitted', 'approved', 'rejected'] }, type: { $in: ['pickup', 'return', 'kyc'] } } },
            {
              $project: {
                ...projectCommon,
                kind: { $cond: [{ $eq: ['$type', 'kyc'] }, 'kyc', 'handover'] },
                title: {
                  $switch: {
                    branches: [
                      { case: { $eq: ['$type', 'kyc'] }, then: 'Customer documents' },
                      { case: { $eq: ['$type', 'pickup'] }, then: 'Pickup handover' },
                    ],
                    default: 'Return handover',
                  },
                },
                description: {
                  $cond: [
                    { $eq: ['$type', 'kyc'] },
                    'Customer documents submitted for approval',
                    'Inspection submitted for approval',
                  ],
                },
                rawStatus: '$status',
                requestedById: this.stringField('$submittedById'),
                requestedByObjectId: this.objectIdField('$submittedById'),
                bookingObjectId: this.objectIdField('$bookingId'),
                customerObjectId: null,
                invoiceObjectId: null,
                entityId: null,
                expenseRef: null,
                inspectionType: '$type',
                statusGroup: inspectionStatusGroup,
                decidedAt: { $ifNull: ['$approvedAt', '$rejectedAt', '$createdAt'] },
              },
            },
          ],
        },
      },
      {
        $unionWith: {
          coll: 'inspections',
          pipeline: [
            { $match: { ...scope, 'damageClaim.status': { $in: ['proposed', 'approved', 'rejected'] } } },
            {
              $project: {
                ...projectCommon,
                kind: 'damage_claim',
                title: 'Damage claim',
                description: { $ifNull: ['$damageClaim.description', 'Damage claim submitted for review'] },
                amount: { $ifNull: ['$damageClaim.amount', 0] },
                rawStatus: '$damageClaim.status',
                requestedById: this.stringField('$damageClaim.proposedBy'),
                requestedByObjectId: this.objectIdField('$damageClaim.proposedBy'),
                bookingObjectId: this.objectIdField('$bookingId'),
                customerObjectId: null,
                invoiceObjectId: null,
                entityId: null,
                expenseRef: null,
                inspectionType: '$type',
                decidedAt: {
                  $ifNull: ['$damageClaim.approvedAt', '$damageClaim.rejectedAt', '$damageClaim.proposedAt', '$createdAt'],
                },
              },
            },
          ],
        },
      },
      {
        $unionWith: {
          coll: 'expenses',
          pipeline: [
            { $match: scope },
            {
              $project: {
                ...projectCommon,
                kind: 'expense',
                title: { $ifNull: ['$title', 'Expense'] },
                description: {
                  $trim: {
                    input: {
                      $concat: [
                        { $ifNull: ['$category', ''] },
                        ' · ',
                        { $ifNull: ['$vendorName', ''] },
                      ],
                    },
                  },
                },
                rawStatus: '$status',
                requestedById: this.stringField({ $ifNull: ['$createdBy', '$loggedByStaff'] }),
                requestedByObjectId: this.objectIdField({ $ifNull: ['$createdBy', '$loggedByStaff'] }),
                bookingObjectId: null,
                customerObjectId: null,
                invoiceObjectId: null,
                entityId: null,
                expenseRef: '$expenseRef',
                inspectionType: null,
                decidedAt: { $ifNull: ['$decidedAt', '$createdAt'] },
              },
            },
          ],
        },
      },
      {
        $lookup: {
          from: 'bookings',
          localField: 'bookingObjectId',
          foreignField: '_id',
          as: 'booking',
        },
      },
      { $unwind: { path: '$booking', preserveNullAndEmptyArrays: true } },
      {
        $addFields: {
          resolvedCustomerId: { $ifNull: ['$customerObjectId', '$booking.customerId'] },
        },
      },
      {
        $lookup: {
          from: 'customers',
          localField: 'resolvedCustomerId',
          foreignField: '_id',
          as: 'customer',
        },
      },
      { $unwind: { path: '$customer', preserveNullAndEmptyArrays: true } },
      {
        $lookup: {
          from: 'users',
          localField: 'requestedByObjectId',
          foreignField: '_id',
          as: 'person',
        },
      },
      { $unwind: { path: '$person', preserveNullAndEmptyArrays: true } },
      {
        $lookup: {
          from: 'invoices',
          localField: 'invoiceObjectId',
          foreignField: '_id',
          as: 'invoice',
        },
      },
      { $unwind: { path: '$invoice', preserveNullAndEmptyArrays: true } },
      {
        $addFields: {
          statusGroup: {
            $switch: {
              branches: [
                { case: { $in: ['$rawStatus', ['pending', 'PendingApproval', 'Pending Audit', 'submitted', 'proposed']] }, then: 'pending' },
                { case: { $in: ['$rawStatus', ['rejected', 'Rejected', 'Declined']] }, then: 'rejected' },
                { case: { $in: ['$rawStatus', ['failed', 'Failed']] }, then: 'failed' },
                { case: { $in: ['$rawStatus', ['executed', 'Completed', 'Reimbursed']] }, then: 'done' },
                { case: { $in: ['$rawStatus', ['Cancelled']] }, then: 'cancelled' },
              ],
              default: 'approved',
            },
          },
          slaHours: {
            $switch: {
              branches: [
                { case: { $eq: ['$kind', 'credit_note'] }, then: sla.credit_note },
                { case: { $eq: ['$kind', 'expense'] }, then: sla.expense },
                { case: { $eq: ['$kind', 'damage_claim'] }, then: sla.damage_claim },
                { case: { $eq: ['$kind', 'refund'] }, then: sla.refund },
              ],
              default: sla.handover,
            },
          },
          ageHours: {
            $divide: [{ $subtract: [new Date(), '$requestedAt'] }, 3600000],
          },
          bookingNumber: '$booking.bookingNumber',
          customerName: '$customer.name',
          requestedByName: { $ifNull: ['$person.name', '$person.email'] },
          entityLabel: '$invoice.invoiceNumber',
        },
      },
      {
        $addFields: {
          overdue: {
            $and: [
              { $eq: ['$statusGroup', 'pending'] },
              { $gt: ['$ageHours', '$slaHours'] },
            ],
          },
        },
      },
    ];

    const statusMatch =
      status === 'pending'
        ? { statusGroup: 'pending' }
        : status === 'decided'
          ? { statusGroup: { $in: ['approved', 'rejected', 'done', 'failed', 'cancelled'] } }
          : {};
    const kindMatch = requestedKind ? { kind: requestedKind } : {};
    const searchMatch = rx
      ? {
          $or: [
            { title: rx },
            { description: rx },
            { bookingNumber: rx },
            { customerName: rx },
            { requestedByName: rx },
            { entityLabel: rx },
            { expenseRef: rx },
          ],
        }
      : {};
    const overdueMatch = q.overdue === 'true' || q.overdue === true ? { overdue: true } : {};
    const dataMatch = andMatch(statusMatch, kindMatch, searchMatch, overdueMatch);
    const pendingMatch = andMatch({ statusGroup: 'pending' }, searchMatch);

    pipeline.push({
      $facet: {
        data: [
          { $match: dataMatch },
          { $sort: { requestedAt: -1, sourceId: 1 } },
          { $skip: (page - 1) * limit },
          { $limit: limit },
        ],
        total: [{ $match: dataMatch }, { $count: 'value' }],
        pendingByKind: [
          { $match: pendingMatch },
          { $group: { _id: '$kind', count: { $sum: 1 } } },
        ],
        pendingTotal: [{ $match: pendingMatch }, { $count: 'value' }],
      },
    });

    const [facet] = await db.collection('approvalrequests').aggregate(pipeline).toArray();
    const total = facet?.total?.[0]?.value || 0;
    const byKind: Record<string, number> = {};
    for (const kind of kinds) byKind[kind] = 0;
    for (const row of facet?.pendingByKind || []) byKind[row._id] = row.count;
    const pending = facet?.pendingTotal?.[0]?.value || 0;

    const data = (facet?.data || []).map((row: any) => {
      const item: any = {
        id: String(row.sourceId),
        kind: row.kind,
        title: row.title || 'Request',
        description: row.description || '',
        amount: Number(row.amount) || 0,
        status: row.statusGroup,
        requestedById: row.requestedById || undefined,
        requestedByName: row.requestedByName || 'A team member',
        requestedAt: row.requestedAt,
        branchId: row.branchId,
        bookingId: row.bookingObjectId ? String(row.bookingObjectId) : undefined,
        bookingNumber: row.bookingNumber || undefined,
        customerName: row.customerName || undefined,
        entityId: row.entityId || undefined,
        entityLabel: row.entityLabel || undefined,
        expenseRef: row.expenseRef || undefined,
        inspectionType: row.inspectionType || undefined,
        decidedAt: row.decidedAt || undefined,
        ageHours: Math.round(Number(row.ageHours) || 0),
        slaHours: Number(row.slaHours) || 0,
        overdue: Boolean(row.overdue),
      };
      const self = Boolean(item.requestedById && String(item.requestedById) === String(user.sub));
      const owner = Boolean((user.isTenantAdmin || user.isPlatformSuperAdmin) && allowOwnerOverride);
      item.selfRequested = self;
      if (item.kind === 'expense') {
        item.canApprove = this.has(user, 'payments.manage') && (!self || owner);
        item.canDecline = item.canApprove;
        item.requiresReason = self && owner;
      } else if (item.kind === 'refund') {
        item.canApprove = this.has(user, 'payments.refund', 'payments.manage') && !self;
        item.canDecline = item.canApprove;
        item.requiresReason = false;
      } else if (item.kind === 'credit_note') {
        item.canApprove = this.has(user, 'invoices.manage') && !self;
        item.canDecline = item.canApprove;
        item.requiresReason = false;
      } else if (item.kind === 'damage_claim') {
        item.canApprove = this.has(user, 'inspection.manage') && !self;
        item.canDecline = item.canApprove;
        item.requiresReason = false;
      } else {
        item.canApprove = this.has(user, 'inspection.manage') && (!self || owner);
        item.canDecline = item.canApprove;
        item.requiresReason = self && owner;
      }
      item.deepLink =
        item.kind === 'credit_note' && item.entityId
          ? `/admin/invoices/${item.entityId}`
          : item.kind === 'refund'
            ? '/admin/finance/revenue'
            : item.kind === 'expense'
              ? '/admin/finance/expenses'
              : item.bookingId
                ? `/admin/handover/${item.bookingId}`
                : undefined;
      return item;
    });

    return {
      data,
      meta: {
        total,
        page,
        limit,
        pages: Math.ceil(total / limit) || 1,
        counts: { pending, byKind },
      },
    };
  }

  async pendingCount(user: AuthUser) {
    const result = await this.inbox(user, { status: 'pending', page: 1, limit: 1 });
    return { pending: result.meta.counts.pending, byKind: result.meta.counts.byKind };
  }

  private systemUser(companyId: string): AuthUser {
    return {
      sub: 'system',
      email: 'system@wheelhouse.local',
      companyId,
      branchIds: [],
      allBranches: true,
      roleIds: [],
      permissions: ['*'],
      isTenantAdmin: true,
    };
  }

  /**
   * Approvers hold `settings.manage`. Escalations deliberately narrow that set
   * to owners, admins and manager roles so an overdue item moves above the
   * person or team that was already reminded. If no manager exists, the normal
   * approver set is used rather than dropping the escalation.
   */
  private async approvalRecipients(companyId: string, escalationOnly = false) {
    const db = this.connection.db;
    const roles = await db
      .collection('roles')
      .find({
        companyId,
        status: { $ne: 'deleted' },
        $or: [{ permissions: 'settings.manage' }, { permissions: '*' }],
      })
      .project({ _id: 1, name: 1, isSystem: 1 })
      .toArray();
    const eligibleRoles = escalationOnly
      ? roles.filter(
          (row: any) =>
            row.isSystem === true || /admin|owner|manager/i.test(String(row.name || '')),
        )
      : roles;
    const roleIds = eligibleRoles.map((row: any) => String(row._id));
    // Legacy staff rows can carry role='TENANT_ADMIN' even when a custom role
    // is assigned, so the owner fallback only applies to users with no roleIds.
    const ownerFallback = {
      role: 'TENANT_ADMIN',
      $or: [{ roleIds: { $exists: false } }, { roleIds: { $size: 0 } }],
    };
    const users = await db
      .collection('users')
      .find({
        companyId,
        status: 'active',
        $or: [
          ownerFallback,
          ...(roleIds.length ? [{ roleIds: { $in: roleIds } }] : []),
        ],
      })
      .project({ _id: 1, name: 1, email: 1, role: 1 })
      .limit(200)
      .toArray();
    const recipients = users
      .filter((row: any, index: number, rows: any[]) => {
        const id = String(row._id);
        return rows.findIndex((other: any) => String(other._id) === id) === index;
      })
      .map((row: any) => ({
        id: String(row._id),
        name: row.name || row.email || 'Approver',
        email: row.email,
        role: row.role,
      }));
    if (!recipients.length && escalationOnly) {
      return this.approvalRecipients(companyId, false);
    }
    return recipients;
  }

  private async companiesWithPending() {
    const db = this.connection.db;
    const lists = await Promise.all([
      db.collection('approvalrequests').distinct('companyId', { status: 'pending' }),
      db.collection('refundrequests').distinct('companyId', { status: 'PendingApproval' }),
      db.collection('inspections').distinct('companyId', { status: 'submitted' }),
      db.collection('inspections').distinct('companyId', { 'damageClaim.status': 'proposed' }),
      db.collection('expenses').distinct('companyId', { status: 'Pending Audit' }),
    ]);
    return [...new Set(lists.flat().filter(Boolean).map(String))];
  }

  private dayKey(date = new Date()) {
    return date.toISOString().slice(0, 10);
  }

  private wasJustCreated(notification: any) {
    const createdAt = notification?.createdAt ? new Date(notification.createdAt).getTime() : 0;
    return Boolean(createdAt && Date.now() - createdAt < 120_000);
  }

  private async sendPush(
    companyId: string,
    userId: string,
    payload: { title: string; body?: string; deepLink?: string; event?: string; tag?: string },
  ) {
    try {
      const queued = await this.queue.enqueueWebPush(companyId, userId, payload);
      if (!queued) await this.webPush.sendToUser(companyId, userId, payload);
    } catch (error: any) {
      this.logger.warn(`Approval push skipped: ${error?.message || error}`);
    }
  }

  /**
   * Hourly overdue reminder and escalation pass. One notification per item per
   * recipient per day. Items more than twice past SLA use the escalated event.
   */
  async sendOverdueReminders() {
    const companies = await this.companiesWithPending();
    let sent = 0;
    let escalated = 0;
    let emailSent = 0;
    let skipped = 0;

    for (const companyId of companies) {
      const recipients = await this.approvalRecipients(companyId);
      if (!recipients.length) {
        skipped += 1;
        continue;
      }
      const escalationRecipients = await this.approvalRecipients(companyId, true);
      const inbox = await this.inbox(this.systemUser(companyId), {
        status: 'pending',
        overdue: 'true',
        page: 1,
        limit: 200,
      });
      for (const item of inbox.data || []) {
        const isEscalated = Number(item.ageHours) > Number(item.slaHours) * 2;
        const event = isEscalated ? 'approval.escalated' : 'approval.overdue';
        const targets = isEscalated ? escalationRecipients : recipients;
        for (const recipient of targets) {
          const idempotencyKey = event + ':' + companyId + ':' + item.kind + ':' + item.id + ':' + recipient.id + ':' + this.dayKey();
          const title = (isEscalated ? 'Escalated approval' : 'Overdue approval') + ': ' + item.title;
          const body = 'Waiting for ' + item.ageHours + 'h (SLA ' + item.slaHours + 'h). ' + (item.bookingNumber || '');
          try {
            const notification = await this.notifications.notify(companyId, {
              event,
              channel: 'in-app',
              internal: true,
              userId: recipient.id,
              title,
              body,
              data: {
                kind: item.kind,
                id: item.id,
                bookingId: item.bookingId,
                deepLink: item.deepLink,
                ageHours: item.ageHours,
                slaHours: item.slaHours,
                escalated: isEscalated,
              },
              idempotencyKey,
            });
            sent += 1;
            if (isEscalated) escalated += 1;
            if (this.wasJustCreated(notification)) {
              await this.sendPush(companyId, recipient.id, {
                title,
                body,
                deepLink: item.deepLink || '/admin/approvals',
                event,
                tag: `${event}:${item.kind}:${item.id}`,
              });
            }
          } catch {
            skipped += 1;
          }
          if (recipient.email) {
            try {
              await this.notifications.notify(companyId, {
                event,
                channel: 'email',
                internal: true,
                userId: recipient.id,
                to: recipient.email,
                title: (isEscalated ? 'Escalated approval' : 'Overdue approval') + ': ' + item.title,
                body: 'Waiting for ' + item.ageHours + 'h (SLA ' + item.slaHours + 'h). Open the approvals inbox.',
                data: { kind: item.kind, id: item.id, deepLink: item.deepLink, escalated: isEscalated },
                idempotencyKey: idempotencyKey + ':email',
              });
              emailSent += 1;
            } catch {
              skipped += 1;
            }
          }
        }
      }
    }
    return { companies: companies.length, notifications: sent, escalated, emailNotifications: emailSent, skipped };
  }

  /** Daily pending-approval digest, one per recipient per day. */
  async sendApprovalDigest() {
    const companies = await this.companiesWithPending();
    let digests = 0;
    let emailDigests = 0;
    let skipped = 0;

    for (const companyId of companies) {
      const recipients = await this.approvalRecipients(companyId);
      if (!recipients.length) {
        skipped += 1;
        continue;
      }
      const pending = await this.inbox(this.systemUser(companyId), {
        status: 'pending',
        page: 1,
        limit: 1,
      });
      const overdue = await this.inbox(this.systemUser(companyId), {
        status: 'pending',
        overdue: 'true',
        page: 1,
        limit: 1,
      });
      const pendingCount = Number(pending.meta?.counts?.pending || 0);
      if (!pendingCount) continue;
      const overdueCount = Number(overdue.meta?.total || 0);
      const byKind = pending.meta?.counts?.byKind || {};
      const parts = Object.entries(byKind)
        .filter(([, count]) => Number(count) > 0)
        .map(([kind, count]) => String(count) + ' ' + kind.replace('_', ' '));
      const body = String(pendingCount) + ' approval' + (pendingCount === 1 ? '' : 's') + ' waiting, ' + overdueCount + ' overdue. ' + parts.join(', ') + '.';

      for (const recipient of recipients) {
        const idempotencyKey = 'approval.digest:' + companyId + ':' + recipient.id + ':' + this.dayKey();
        try {
          const notification = await this.notifications.notify(companyId, {
            event: 'approval.digest',
            channel: 'in-app',
            internal: true,
            userId: recipient.id,
            title: 'Daily approvals digest',
            body,
            data: { pending: pendingCount, overdue: overdueCount, byKind, deepLink: '/admin/approvals' },
            idempotencyKey,
          });
          digests += 1;
          if (this.wasJustCreated(notification)) {
            await this.sendPush(companyId, recipient.id, {
              title: 'Daily approvals digest',
              body,
              deepLink: '/admin/approvals',
              event: 'approval.digest',
              tag: 'approval.digest',
            });
          }
        } catch {
          skipped += 1;
        }
        if (recipient.email) {
          try {
            await this.notifications.notify(companyId, {
              event: 'approval.digest',
              channel: 'email',
              internal: true,
              userId: recipient.id,
              to: recipient.email,
              title: 'Daily approvals digest',
              body,
              data: { pending: pendingCount, overdue: overdueCount, byKind, deepLink: '/admin/approvals' },
              idempotencyKey: idempotencyKey + ':email',
            });
            emailDigests += 1;
          } catch {
            skipped += 1;
          }
        }
      }
    }
    return { companies: companies.length, digests, emailDigests, skipped };
  }

  async decideBulk(
    user: AuthUser,
    items: Array<{ kind: string; id: string }>,
    approve: boolean,
    note?: string,
  ) {
    const results: any[] = [];
    for (const item of items.slice(0, 100)) {
      try {
        await this.decideInbox(user, item.kind, item.id, approve, note);
        results.push({ kind: item.kind, id: item.id, ok: true });
      } catch (err: any) {
        results.push({ kind: item.kind, id: item.id, ok: false, message: String(err?.message || err) });
      }
    }
    return { decision: approve ? 'approved' : 'declined', results };
  }

  async decideInbox(
    user: AuthUser,
    kind: string,
    id: string,
    approve: boolean,
    note?: string,
  ) {
    const normalized = String(kind || '').toLowerCase();
    if (normalized === 'refund') {
      if (!this.has(user, 'payments.refund', 'payments.manage')) {
        throw new ForbiddenException('payments.refund is required to decide a refund');
      }
      const { FinanceService } = await import('../../finance/finance.service');
      const finance = this.moduleRef.get(FinanceService, { strict: false });
      return approve ? finance.approveRefund(user, id) : finance.rejectRefund(user, id, note);
    }
    if (normalized === 'expense') {
      if (!this.has(user, 'payments.manage')) {
        throw new ForbiddenException('payments.manage is required to approve an expense');
      }
      if (!approve) {
        throw new BadRequestException('Expenses cannot be declined here. Edit the expense instead.');
      }
      const { ExpensesService } = await import('../../finance/expenses.service');
      const expenses = this.moduleRef.get(ExpensesService, { strict: false });
      return approve ? expenses.approve(user, id, note) : expenses.decline(user, id, note);
    }
    if (normalized === 'handover' || normalized === 'kyc') {
      if (!this.has(user, 'inspection.manage')) {
        throw new ForbiddenException('inspection.manage is required to approve this record');
      }
      const { InspectionsService } = await import('../../inspections/inspections.service');
      const inspections = this.moduleRef.get(InspectionsService, { strict: false });
      return approve
        ? inspections.approve(user, id, note)
        : inspections.reject(user, id, note);
    }
    if (normalized === 'damage_claim') {
      if (!this.has(user, 'inspection.manage')) {
        throw new ForbiddenException('inspection.manage is required to decide a damage claim');
      }
      const { InspectionsService } = await import('../../inspections/inspections.service');
      const inspections = this.moduleRef.get(InspectionsService, { strict: false });
      return approve
        ? inspections.approveDamageClaim(user, id)
        : inspections.rejectDamageClaim(user, id, note);
    }
    if (normalized === 'credit_note') {
      if (!this.has(user, 'invoices.manage', 'settings.manage')) {
        throw new ForbiddenException('invoices.manage is required to approve a credit note');
      }
      return this.decide(user, id, approve, note);
    }
    throw new BadRequestException('Unknown approval type');
  }
}
