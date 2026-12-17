import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import * as crypto from 'crypto';
import { Lead, LeadDocument } from './schemas/lead.schema';
import { Customer, CustomerDocument } from './schemas/customer.schema';
import { Booking, BookingDocument } from '../bookings/schemas/booking.schema';
import { Payment, PaymentDocument } from '../finance/schemas/payment.schema';
import { LeadActivity, LeadActivityDocument } from './schemas/lead-activity.schema';
import { FollowUp, FollowUpDocument } from './schemas/followup.schema';
import { CreateCustomerDto, CreateFollowUpDto, CreateLeadDto, PublicLeadDto, UpdateLeadDto } from './dto/crm.dto';
import { AuthUser } from '../common/decorators/current-user.decorator';
import {
  applyBranchFence,
  assertBranchAccess,
  assertResourceBranch,
  assertSameCompany,
  canAccessAnyBranch,
  toPaged,
} from '../common/utils/scope.util';
import { CounterService } from '../common/utils/counter.service';
import { QuotaService } from '../common/utils/quota.service';
import { withTransaction } from '../common/utils/transaction.util';
import { generateDefaultPassword } from '../common/utils/password.util';
import { EventsService } from '../events/events.service';

import { User, UserDocument } from '../users/schemas/user.schema';
import { CustomerReview, CustomerReviewDocument } from '../portal/schemas/customer-review.schema';
import * as bcrypt from 'bcryptjs';
import { computeLeadScore } from './utils/lead-scoring.util';

const TRANSITIONS: Record<string, string[]> = {
  New: ['Contacted', 'Lost', 'Cancelled'],
  Contacted: ['Qualified', 'Lost', 'Cancelled', 'New'],
  Qualified: ['Quote Sent', 'Negotiation', 'Lost', 'Cancelled'],
  'Quote Sent': ['Negotiation', 'Confirmed', 'Lost', 'Cancelled'],
  Negotiation: ['Confirmed', 'Quote Sent', 'Lost', 'Cancelled'],
  Confirmed: ['Lost', 'Cancelled'],
  Lost: ['New', 'Cancelled'],
  Cancelled: ['New'],
};

@Injectable()
export class CrmService {
  constructor(
    @InjectModel(Lead.name) private leads: Model<LeadDocument>,
    @InjectModel(Customer.name) private customers: Model<CustomerDocument>,
    @InjectModel(LeadActivity.name) private activities: Model<LeadActivityDocument>,
    @InjectModel(FollowUp.name) private followups: Model<FollowUpDocument>,
    @InjectModel(User.name) private users: Model<UserDocument>,
    @InjectModel(Booking.name) private bookings: Model<BookingDocument>,
    @InjectModel(Payment.name) private payments: Model<PaymentDocument>,
    @InjectModel(CustomerReview.name) private reviews: Model<CustomerReviewDocument>,
    private counters: CounterService,
    private events: EventsService,
    private quotas: QuotaService,
  ) {}

  private async linkCustomerToUser(companyId: string, customerId: any, phone?: string, email?: string) {
    const or: any[] = [];
    if (email) or.push({ email: String(email).toLowerCase() });
    if (phone) or.push({ phone });
    if (!or.length) return;
    const user: any = await this.users
      .findOne({ companyId, role: 'CUSTOMER', $or: or })
      .select('_id')
      .lean();
    if (!user) return;
    await Promise.all([
      this.customers.updateOne(
        { _id: customerId, companyId },
        { $set: { userId: String(user._id) } },
      ),
      this.users.updateOne(
        { _id: user._id, companyId },
        { $set: { customerId: String(customerId) } },
      ),
    ]);
  }

  private async log(companyId: string, leadId: string, type: string, message?: string, createdBy?: string, meta?: any) {
    return this.activities.create({ companyId, leadId, type, message, createdBy, meta });
  }

  private async getLeadScoringRules(companyId: string) {
    try {
      const settings = await this.leads.db.collection('companysettings').findOne({ companyId });
      return settings?.leadScoringRules || null;
    } catch {
      return null;
    }
  }

  private isSalesOnly(user: AuthUser) {
    if (user.isTenantAdmin === true || (user.permissions || []).includes('*')) return false;
    return /sales/i.test(String(user.role || '')) || user.role === 'SALES_EXECUTIVE';
  }

  private assertLeadOwnership(user: AuthUser, lead: any) {
    if (!this.isSalesOnly(user)) return;
    if (String(lead?.assignedUserId || '') !== String(user.sub)) {
      throw new NotFoundException('Lead not found');
    }
  }

  private assertFollowUpOwnership(user: AuthUser, followUp: any) {
    if (!this.isSalesOnly(user)) return;
    if (String(followUp?.assignedUserId || '') !== String(user.sub)) {
      throw new NotFoundException('Follow-up not found');
    }
  }

  private hasPermission(user: AuthUser, permission: string) {
    return (
      user.isTenantAdmin === true ||
      (user.permissions || []).includes('*') ||
      (user.permissions || []).includes(permission)
    );
  }

  private canSeeCustomerKyc(user: AuthUser) {
    return this.hasPermission(user, 'kyc.view');
  }

  private sanitizeCustomer(user: AuthUser, customer: any) {
    if (!customer) return customer;
    const out = { ...customer };
    if (!this.canSeeCustomerKyc(user)) {
      delete out.savedKyc;
      delete out.kycDocuments;
      delete out.aadhaarNumber;
      delete out.panNumber;
      delete out.passportNumber;
    }
    return out;
  }

  /** A deterministic branch for public/unassigned intake. */
  private async defaultBranchId(companyId: string): Promise<string | undefined> {
    try {
      const branch: any = await this.leads.db.collection('branches').findOne(
        { companyId, status: 'active', active: true },
        { sort: { isDefault: -1, createdAt: 1 } },
      );
      return branch ? String(branch._id) : undefined;
    } catch {
      return undefined;
    }
  }

  // ---- Leads ----
  async createLead(user: AuthUser, dto: CreateLeadDto) {
    await this.quotas.assertCanAdd(user.companyId, 'lead');
    const targetBranchId =
      dto.branchId && dto.branchId !== 'all'
        ? dto.branchId
        : !user.allBranches && user.branchIds?.length
          ? user.branchIds[0]
          : await this.defaultBranchId(user.companyId);
    if (targetBranchId) assertBranchAccess(user, targetBranchId);
    const leadNumber = await this.counters.next(`lead:${user.companyId}`, 'LD-', 6);

    const scoringRules = await this.getLeadScoringRules(user.companyId);
    const scoreResult = computeLeadScore({ ...dto, status: 'New' }, scoringRules);

    const lead = await this.leads.create({
      companyId: user.companyId,
      branchId: targetBranchId,
      leadNumber,
      source: dto.source ?? 'manual',
      name: dto.name,
      phone: dto.phone,
      email: dto.email,
      pickup: dto.pickup,
      drop: dto.drop,
      travelDate: dto.travelDate ? new Date(dto.travelDate) : undefined,
      pickupTime: dto.pickupTime,
      passengers: dto.passengers,
      vehicleCategory: dto.vehicleCategory,
      tripType: dto.tripType,
      estimatedValue: dto.estimatedValue ?? 0,
      priority: dto.priority ?? 'medium',
      status: 'New',
      tags: dto.tags ?? [],
      notes: dto.notes,
      score: scoreResult.score,
      scoreGrade: scoreResult.scoreGrade,
      scoreBreakdown: scoreResult.breakdown,
    });
    await this.log(user.companyId, String(lead._id), 'created', `Lead ${leadNumber} created`, user.sub);
    this.events.publish('lead.created', user.companyId, {
      leadId: String(lead._id), leadNumber, branchId: lead.branchId, name: lead.name,
      phone: lead.phone, source: lead.source, status: lead.status,
      assignedUserId: lead.assignedUserId, summary: `New lead ${leadNumber} (${lead.name})`,
    });
    return lead;
  }

  async listLeads(user: AuthUser, q: any) {
    const page = parseInt(q.page ?? '1', 10) || 1;
    const limit = Math.min(parseInt(q.limit ?? '20', 10) || 20, 200);
    const filter: any = { companyId: user.companyId };
    if (q.status && q.status !== 'all' && q.status !== 'ALL') {
      filter.status = q.status;
    }
    if (q.unassigned === 'true' || q.assignedUserId === 'unassigned') {
      filter.$or = [
        { assignedUserId: { $exists: false } },
        { assignedUserId: null },
        { assignedUserId: '' },
      ];
    } else if (q.assignedUserId) {
      filter.assignedUserId = q.assignedUserId;
    }
    if (q.search) {
      const esc = String(q.search).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const searchMatch = [
        { name: new RegExp(esc, 'i') },
        { phone: new RegExp(esc, 'i') },
        { leadNumber: new RegExp(esc, 'i') },
      ];
      if (filter.$or) {
        filter.$and = [{ $or: filter.$or }, { $or: searchMatch }];
        delete filter.$or;
      } else {
        filter.$or = searchMatch;
      }
    }
    if (q.branchId && q.branchId !== 'all') {
      assertBranchAccess(user, q.branchId);
      filter.branchId = q.branchId;
    } else {
      applyBranchFence(filter, user);
    }
    if (this.isSalesOnly(user)) {
      filter.$and = [...(filter.$and || []), { assignedUserId: String(user.sub) }];
    }
    const sort: any = q.sortBy === 'score' ? { score: -1, createdAt: -1 } : { createdAt: -1 };
    const [items, total] = await Promise.all([
      this.leads.find(filter).sort(sort).skip((page - 1) * limit).limit(limit).lean(),
      this.leads.countDocuments(filter),
    ]);

    const scoringRules = await this.getLeadScoringRules(user.companyId);
    const userIds = [...new Set(items.map((i: any) => i.assignedUserId).filter(Boolean))];
    const users = userIds.length
      ? await this.users.find({ _id: { $in: userIds } }).select('_id name email phone role').lean()
      : [];
    const userMap = new Map(users.map((u: any) => [String(u._id), u]));
    const enriched = items.map((item: any) => {
      const scoreResult = computeLeadScore(item, scoringRules);
      return {
        ...item,
        score: typeof item.score === 'number' && item.score > 0 ? item.score : scoreResult.score,
        scoreGrade: item.scoreGrade || scoreResult.scoreGrade,
        scoreBreakdown: item.scoreBreakdown && Object.keys(item.scoreBreakdown).length > 0 ? item.scoreBreakdown : scoreResult.breakdown,
        assignedUser: item.assignedUserId ? userMap.get(String(item.assignedUserId)) || null : null,
      };
    });
    return toPaged(enriched, total, page, limit);
  }

  async batchAssignLeads(
    user: AuthUser,
    dto: {
      leadIds?: string[];
      assignedUserId?: string;
      mode?: 'specific' | 'round-robin' | 'random';
      unassignedOnly?: boolean;
      status?: string;
    },
  ) {
    assertSameCompany(user, user.companyId);

    // 1. Fetch eligible Sales Executives in the company
    const roles = await this.users.db.collection('roles').find({
      $or: [{ companyId: user.companyId }, { isGlobal: true }],
      name: { $regex: /sales\s*(?:executive|rep)/i },
    }).toArray();
    const roleIds = roles.map((r: any) => String(r._id));

    const salesExecutives: any[] = await this.users
      .find({
        companyId: user.companyId,
        status: 'active',
        role: { $ne: 'SALES_PARTNER' },
        $or: [
          { role: { $in: ['SALES_EXECUTIVE', 'Sales Executive', 'SALES_REP', 'Sales Representative'] } },
          { roleIds: { $in: roleIds } },
        ],
      })
      .select('_id name email phone role branchIds allBranches')
      .lean();

    if (!salesExecutives.length) {
      throw new BadRequestException('No active Sales Executives found in company to assign leads to');
    }
    const accessibleExecutives = user.allBranches
      ? salesExecutives
      : salesExecutives.filter(
          (se: any) =>
            se.allBranches ||
            (se.branchIds ?? []).some((id: string) => (user.branchIds ?? []).includes(String(id))),
        );
    if (!accessibleExecutives.length) {
      throw new BadRequestException('No active Sales Executives found in your assigned branch(es)');
    }
    const execCanTakeLead = (exec: any, lead: any) =>
      Boolean(exec.allBranches) ||
      !lead.branchId ||
      (exec.branchIds ?? []).map(String).includes(String(lead.branchId));

    // 2. Identify leads to be assigned
    let targetLeads: any[] = [];
    if (dto.leadIds && dto.leadIds.length > 0) {
      targetLeads = await this.leads.find({
        _id: { $in: dto.leadIds },
        companyId: user.companyId,
      });
      targetLeads = targetLeads.filter((lead: any) => canAccessAnyBranch(user, [lead.branchId]));
      if (targetLeads.length !== dto.leadIds.length) {
        throw new BadRequestException('One or more selected leads are outside your branch access');
      }
    } else if (dto.unassignedOnly) {
      const filter: any = {
        companyId: user.companyId,
        $or: [
          { assignedUserId: { $exists: false } },
          { assignedUserId: null },
          { assignedUserId: '' },
        ],
      };
      if (dto.status && dto.status !== 'all' && dto.status !== 'ALL') {
        filter.status = dto.status;
      }
      applyBranchFence(filter, user);
      targetLeads = await this.leads.find(filter).limit(150);
    }

    if (!targetLeads.length) {
      throw new BadRequestException('No matching leads selected or found for assignment');
    }

    // 3. Resolve target executive(s) based on mode
    const assignments: { leadId: string; leadNumber: string; assignedUserId: string; assignedUserName: string }[] = [];
    const mode = dto.mode || (dto.assignedUserId ? 'specific' : 'round-robin');

    if (mode === 'specific') {
      if (!dto.assignedUserId) {
        throw new BadRequestException('assignedUserId is required for specific assignment mode');
      }
      const targetExec = accessibleExecutives.find((se) => String(se._id) === String(dto.assignedUserId));
      if (!targetExec) {
        throw new BadRequestException('Selected target user is not a valid active Sales Executive in your branch scope');
      }

      for (const lead of targetLeads) {
        if (!execCanTakeLead(targetExec, lead)) {
          throw new BadRequestException(`Sales Executive ${targetExec.name} is not assigned to lead branch ${lead.branchId || 'unassigned'}`);
        }
        lead.assignedUserId = String(targetExec._id);
        await lead.save();
        await this.log(user.companyId, String(lead._id), 'assigned', `Batch assigned to ${targetExec.name} (${targetExec.email})`, user.sub);
        this.events.publish('lead.assigned', user.companyId, {
          leadId: String(lead._id),
          leadNumber: lead.leadNumber,
          branchId: lead.branchId,
          assignedUserId: String(targetExec._id),
          summary: `Lead ${lead.leadNumber} assigned to ${targetExec.name}`,
        });
        assignments.push({
          leadId: String(lead._id),
          leadNumber: lead.leadNumber,
          assignedUserId: String(targetExec._id),
          assignedUserName: targetExec.name,
        });
      }
    } else {
      // round-robin or random distribution
      const execList = [...accessibleExecutives];
      if (mode === 'random') {
        execList.sort(() => Math.random() - 0.5);
      }

      for (let i = 0; i < targetLeads.length; i++) {
        const lead = targetLeads[i];
        const eligible = execList.filter((exec) => execCanTakeLead(exec, lead));
        if (!eligible.length) {
          throw new BadRequestException(`No Sales Executive is assigned to lead branch ${lead.branchId || 'unassigned'}`);
        }
        const exec = eligible[i % eligible.length];
        lead.assignedUserId = String(exec._id);
        await lead.save();
        await this.log(user.companyId, String(lead._id), 'assigned', `Auto-assigned (${mode}) to ${exec.name} (${exec.email})`, user.sub);
        this.events.publish('lead.assigned', user.companyId, {
          leadId: String(lead._id),
          leadNumber: lead.leadNumber,
          branchId: lead.branchId,
          assignedUserId: String(exec._id),
          summary: `Lead ${lead.leadNumber} auto-assigned to ${exec.name}`,
        });
        assignments.push({
          leadId: String(lead._id),
          leadNumber: lead.leadNumber,
          assignedUserId: String(exec._id),
          assignedUserName: exec.name,
        });
      }
    }

    return {
      success: true,
      mode,
      assignedCount: assignments.length,
      assignments,
    };
  }

  async getLead(user: AuthUser, id: string) {
    const lead: any = await this.leads.findById(id).lean();
    if (!lead) throw new NotFoundException('Lead not found');
    assertSameCompany(user, lead.companyId);
    assertBranchAccess(user, lead.branchId);
    this.assertLeadOwnership(user, lead);
    let assignedUser: any = null;
    if (lead.assignedUserId) {
      assignedUser = await this.users.findById(lead.assignedUserId).select('_id name email phone role').lean();
    }
    const timeline = await this.activities.find({ leadId: id }).sort({ createdAt: 1 }).lean();

    const scoringRules = await this.getLeadScoringRules(user.companyId);
    const scoreResult = computeLeadScore(lead, scoringRules);

    return {
      ...lead,
      score: typeof lead.score === 'number' && lead.score > 0 ? lead.score : scoreResult.score,
      scoreGrade: lead.scoreGrade || scoreResult.scoreGrade,
      scoreBreakdown: lead.scoreBreakdown && Object.keys(lead.scoreBreakdown).length > 0 ? lead.scoreBreakdown : scoreResult.breakdown,
      assignedUser,
      timeline,
    };
  }

  async updateLead(user: AuthUser, id: string, dto: UpdateLeadDto) {
    const lead: any = await this.leads.findById(id);
    if (!lead) throw new NotFoundException('Lead not found');
    assertSameCompany(user, lead.companyId);
    assertResourceBranch(user, lead.branchId);
    this.assertLeadOwnership(user, lead);
    if (dto.branchId && dto.branchId !== 'all' && String(dto.branchId) !== String(lead.branchId)) {
      assertBranchAccess(user, dto.branchId);
    }
    const oldStatus = lead.status;
    if (dto.status && dto.status !== lead.status) {
      const allowed = TRANSITIONS[lead.status] ?? [];
      if (!allowed.includes(dto.status)) {
        throw new BadRequestException(`Invalid transition ${lead.status} -> ${dto.status}`);
      }
    }
    Object.assign(lead, {
      ...dto,
      travelDate: dto.travelDate ? new Date(dto.travelDate) : lead.travelDate,
      nextFollowUpAt: dto.nextFollowUpAt ? new Date(dto.nextFollowUpAt) : lead.nextFollowUpAt,
      lastContactedAt: dto.status === 'Contacted' ? new Date() : lead.lastContactedAt,
    });

    const scoringRules = await this.getLeadScoringRules(user.companyId);
    const scoreResult = computeLeadScore(lead, scoringRules);
    lead.score = scoreResult.score;
    lead.scoreGrade = scoreResult.scoreGrade;
    lead.scoreBreakdown = scoreResult.breakdown;

    await lead.save();
    await this.log(user.companyId, id, 'status_changed', `Updated lead`, user.sub, dto);

    if (dto.status && dto.status !== oldStatus) {
      this.events.publish('lead.status_changed', user.companyId, {
        leadId: id,
        leadNumber: lead.leadNumber,
        branchId: lead.branchId,
        assignedUserId: lead.assignedUserId,
        status: dto.status,
        summary: `Lead ${lead.leadNumber} status changed to ${dto.status}`,
      });
    }
    return lead;
  }

  async assignLead(user: AuthUser, id: string, assignedUserId: string) {
    const lead: any = await this.leads.findById(id);
    if (!lead) throw new NotFoundException('Lead not found');
    assertSameCompany(user, lead.companyId);
    assertResourceBranch(user, lead.branchId);
    // Target user must exist in the same company and be active.
    const target: any = await this.users.findById(assignedUserId).lean();
    if (!target) throw new NotFoundException('Target user not found');
    assertSameCompany(user, target.companyId);
    if (target.status !== 'active') {
      throw new BadRequestException('Target user is not active');
    }
    const targetBranchOk =
      target.allBranches ||
      !lead.branchId ||
      (target.branchIds ?? []).map(String).includes(String(lead.branchId));
    if (!targetBranchOk) {
      throw new BadRequestException('Sales Executive is not assigned to this lead branch');
    }

    // Verify target user is a sales executive
    let isSalesExec =
      target.role !== 'SALES_PARTNER' &&
      ['SALES_EXECUTIVE', 'Sales Executive', 'SALES_REP', 'Sales Representative'].includes(target.role);

    if (!isSalesExec && Array.isArray(target.roleIds) && target.roleIds.length > 0) {
      const roleIds = target.roleIds.map((rid: string) => {
        try {
          return new Types.ObjectId(rid);
        } catch {
          return rid;
        }
      });
      const matchingRoleCount = await this.users.db.collection('roles').countDocuments({
        _id: { $in: roleIds },
        name: { $regex: /sales\s*(?:executive|rep)/i },
      });
      if (matchingRoleCount > 0) {
        isSalesExec = true;
      }
    }

    if (!isSalesExec) {
      throw new BadRequestException('Leads can only be assigned to Sales Executives');
    }

    lead.assignedUserId = assignedUserId;
    await lead.save();
    await this.log(user.companyId, id, 'assigned', `Assigned to ${target.name} (${target.email || assignedUserId})`, user.sub);
    this.events.publish('lead.assigned', user.companyId, {
      leadId: id,
      leadNumber: lead.leadNumber,
      branchId: lead.branchId,
      assignedUserId,
      summary: `Lead ${lead.leadNumber} assigned to ${target.name}`,
    });
    return {
      ...lead.toObject(),
      assignedUser: { _id: String(target._id), name: target.name, email: target.email, role: target.role },
    };
  }

  async addNote(user: AuthUser, id: string, note: string) {
    const lead = await this.leads.findById(id);
    if (!lead) throw new NotFoundException('Lead not found');
    assertSameCompany(user, (lead as any).companyId);
    assertResourceBranch(user, (lead as any).branchId);
    await this.log(user.companyId, id, 'note', note, user.sub);

    this.events.publish('lead.note_added', user.companyId, {
      leadId: id,
      leadNumber: (lead as any).leadNumber,
      assignedUserId: (lead as any).assignedUserId,
      note,
      summary: `Note on ${(lead as any).leadNumber}: "${note.length > 40 ? note.slice(0, 40) + '...' : note}"`,
    });
    return { success: true };
  }

  async convertToCustomer(user: AuthUser, id: string) {
    return withTransaction(this.leads.db, async (session) => {
      const query = this.leads.findById(id);
      const lead: any = session ? await query.session(session) : await query;
      if (!lead) throw new NotFoundException('Lead not found');
      assertSameCompany(user, lead.companyId);
      assertResourceBranch(user, lead.branchId);
      if (lead.companyId === 'company_default') {
        lead.companyId = user.companyId;
      }
      const cleanPhone = lead.phone ? lead.phone.trim() : '';

      if (lead.customerId) {
        const existing = await this.customers.findById(lead.customerId).lean();
        if (existing) {
          return {
            ...existing,
            customer: existing,
            lead: lead.toObject ? lead.toObject() : lead,
          };
        }
      }

      // Check if a customer with the same phone already exists in this company
      if (cleanPhone) {
        // Customer identity is company-wide; bookings and leads keep their own
        // branch. This prevents duplicate customer records for the same phone.
        const matchingCustomer: any = await this.customers.findOne({
          companyId: user.companyId,
          phone: cleanPhone,
        }).lean();
        if (matchingCustomer) {
          lead.customerId = String(matchingCustomer._id);
          lead.status = 'Confirmed';
          if (session) await lead.save({ session });
          else await lead.save();
          await this.log(user.companyId, id, 'booking_created', `Linked to existing customer ${matchingCustomer.customerNumber}`, user.sub);
          return {
            ...matchingCustomer,
            customer: matchingCustomer,
            lead: lead.toObject ? lead.toObject() : lead,
          };
        }
      }

      const customerNumber = await this.counters.next(`customer:${user.companyId}`, 'CU-', 6);
      const [customer] = await this.customers.create(
        [
          {
            companyId: user.companyId,
            customerNumber,
            branchId: lead.branchId,
            name: lead.name,
            phone: lead.phone,
            email: lead.email,
            referralCode: `REF-${customerNumber}`,
          },
        ],
        session ? { session } : {},
      );
      lead.customerId = String(customer._id);
      lead.status = 'Confirmed';
      if (session) {
        await lead.save({ session });
      } else {
        await lead.save();
      }
      await this.log(user.companyId, id, 'booking_created', `Converted to customer ${customerNumber}`, user.sub);

      // Auto-create/sync user login credentials for Customer Portal
      const email =
        lead.email && lead.email.trim()
          ? lead.email.trim().toLowerCase()
          : `${cleanPhone.replace(/\D/g, '')}@customer.local`;
      const tempPassword = generateDefaultPassword(lead.name, lead.phone, 'CUSTOMER');
      const passwordHash = await bcrypt.hash(tempPassword, 10);
      const customerRole: any = await this.users.db.collection('roles').findOne({
        companyId: user.companyId,
        name: 'Customer',
      });

      try {
        await this.users.updateOne(
          { companyId: user.companyId, $or: [{ phone: cleanPhone }, { email }] },
          {
            $setOnInsert: {
              companyId: user.companyId,
              name: lead.name,
              email,
              phone: cleanPhone,
              passwordHash,
              role: 'CUSTOMER',
              roleIds: customerRole ? [String(customerRole._id)] : [],
              status: 'active',
              allBranches: true,
              mustChangePassword: true,
            },
          },
          { upsert: true, ...(session ? { session } : {}) },
        );
      } catch (err) {
        console.warn('Customer user auto-sync notice:', err);
      }

      const custObj = customer.toObject ? customer.toObject() : customer;
      await this.linkCustomerToUser(user.companyId, customer._id, cleanPhone, email);
      return {
        ...custObj,
        customer: custObj,
        lead: lead.toObject ? lead.toObject() : lead,
      };
    });
  }

  // ---- Customers ----
  async createCustomer(user: AuthUser, dto: CreateCustomerDto) {
    await this.quotas.assertCanAdd(user.companyId, 'customer');
    const targetBranchId =
      dto.branchId && dto.branchId !== 'all'
        ? dto.branchId
        : !user.allBranches && user.branchIds?.length
          ? user.branchIds[0]
          : await this.defaultBranchId(user.companyId);
    if (targetBranchId) assertBranchAccess(user, targetBranchId);
    const duplicate = await this.customers.findOne({
      companyId: user.companyId,
      $or: [
        { phone: dto.phone },
        ...(dto.email ? [{ email: dto.email.trim().toLowerCase() }] : []),
      ],
    }).lean();
    if (duplicate) {
      throw new BadRequestException(`A customer with this phone/email already exists (${(duplicate as any).customerNumber})`);
    }
    const customerNumber = await this.counters.next(`customer:${user.companyId}`, 'CU-', 6);
    const customer = await this.customers.create({
      companyId: user.companyId,
      customerNumber,
      ...dto,
      branchId: targetBranchId,
      tags: dto.tags ?? [],
      referralCode: `REF-${customerNumber}`,
    });

    // Auto-create/sync user login credentials for Customer Portal
    const cleanPhone = dto.phone ? dto.phone.trim() : '';
    const email = dto.email && dto.email.trim() ? dto.email.trim().toLowerCase() : `${cleanPhone.replace(/\D/g, '')}@customer.local`;
    const tempPassword = generateDefaultPassword(dto.name, dto.phone, 'CUSTOMER');
    const passwordHash = await bcrypt.hash(tempPassword, 10);
    const customerRole: any = await this.users.db.collection('roles').findOne({
      companyId: user.companyId,
      name: 'Customer',
    });

    try {
      await this.users.updateOne(
        { companyId: user.companyId, $or: [{ phone: cleanPhone }, { email }] },
        {
          $setOnInsert: {
            companyId: user.companyId,
            name: dto.name,
            email,
            phone: cleanPhone,
            passwordHash,
            role: 'CUSTOMER',
            roleIds: customerRole ? [String(customerRole._id)] : [],
            status: 'active',
            allBranches: true,
            mustChangePassword: true,
            isTemporaryPassword: true,
          },
        },
        { upsert: true },
      );
    } catch (err) {
      console.warn('Customer user auto-sync notice:', err);
    }

    const portalInviteUrl = await this.issuePortalInvite(user.companyId, email);
    await this.linkCustomerToUser(user.companyId, customer._id, cleanPhone, email);
    const out: any = customer.toObject ? customer.toObject() : customer;
    out.portalInviteUrl = portalInviteUrl;
    return out;
  }

  /** One-time portal activation link for a customer account. */
  private async issuePortalInvite(companyId: string, email: string): Promise<string | undefined> {
    try {
      const account: any = await this.users
        .findOne({ companyId, email: String(email).toLowerCase(), role: 'CUSTOMER' })
        .select('_id')
        .lean();
      if (!account) return undefined;
      const token = crypto.randomBytes(32).toString('hex');
      const hash = crypto.createHash('sha256').update(token).digest('hex');
      await this.users.updateOne(
        { _id: account._id, companyId },
        {
          $set: {
            inviteTokenHash: hash,
            inviteExpiresAt: new Date(Date.now() + 7 * 24 * 3600 * 1000),
            mustChangePassword: true,
          },
        },
      );
      return this.portalInviteUrl(companyId, token);
    } catch {
      return undefined;
    }
  }

  /** Activation link with the tenant slug so the portal login lands on the right workspace. */
  private async portalInviteUrl(companyId: string, token: string): Promise<string> {
    const tenant: any = await this.users.db
      .collection('tenants')
      .findOne({ companyId }, { projection: { slug: 1 } });
    const company = tenant?.slug ? `&company=${encodeURIComponent(String(tenant.slug))}` : '';
    const base = (process.env.WEB_URL || 'http://localhost:5173').split(',')[0].trim();
    return `${base}/accept-invite?token=${token}${company}`;
  }

  // ---- Customer portal access (status / resend invite / reset temporary password) ----

  private async customerForPortalAccess(user: AuthUser, id: string): Promise<any> {
    if (!Types.ObjectId.isValid(String(id))) throw new NotFoundException('Customer not found');
    const customer: any = await this.customers.findOne({ _id: id, companyId: user.companyId }).lean();
    if (!customer) throw new NotFoundException('Customer not found');
    assertResourceBranch(user, customer.branchId);
    return customer;
  }

  /** The portal login linked to a customer (explicit userId first, then email/phone). */
  private async findPortalUser(companyId: string, customer: any): Promise<any | null> {
    const or: any[] = [];
    const linkedUserId = customer?.userId ? String(customer.userId) : '';
    if (linkedUserId && Types.ObjectId.isValid(linkedUserId)) or.push({ _id: new Types.ObjectId(linkedUserId) });
    const email = customer?.email ? String(customer.email).trim().toLowerCase() : '';
    const phone = customer?.phone ? String(customer.phone).trim() : '';
    if (email) or.push({ email });
    if (phone) or.push({ phone });
    if (!or.length) return null;
    return this.users
      .findOne({ companyId, role: 'CUSTOMER', $or: or })
      .select('_id name email phone status mustChangePassword isTemporaryPassword inviteExpiresAt lastLoginAt createdAt')
      .lean();
  }

  private async portalAccessView(companyId: string, customer: any) {
    const portalUser: any = await this.findPortalUser(companyId, customer);
    const inviteActive = Boolean(
      portalUser?.inviteExpiresAt && new Date(portalUser.inviteExpiresAt).getTime() > Date.now(),
    );
    const needsPasswordChange = Boolean(
      portalUser && (portalUser.mustChangePassword === true || portalUser.isTemporaryPassword === true),
    );
    const status = !portalUser
      ? 'not_provisioned'
      : portalUser.status !== 'active'
        ? 'inactive'
        : needsPasswordChange
          ? inviteActive
            ? 'invite_sent'
            : 'temporary_password'
          : 'active';
    const labels: Record<string, string> = {
      not_provisioned: 'No portal login yet',
      invite_sent: 'Invite sent — waiting for activation',
      temporary_password: 'Temporary password issued',
      active: 'Active',
      inactive: 'Inactive',
    };
    return {
      customerId: String(customer._id),
      customerName: customer.name || '',
      email: portalUser?.email || customer.email || '',
      userId: portalUser?._id ? String(portalUser._id) : null,
      hasLogin: Boolean(portalUser),
      status,
      statusLabel: labels[status],
      mustChangePassword: needsPasswordChange,
      invitePending: inviteActive,
      inviteExpiresAt: portalUser?.inviteExpiresAt || null,
      lastLoginAt: portalUser?.lastLoginAt || null,
      loginPath: '/customer/login',
    };
  }

  /** Create the CUSTOMER login for a customer that has none (e.g. legacy records). */
  private async ensurePortalUser(user: AuthUser, customer: any): Promise<{ portalUser: any; created: boolean }> {
    const existing: any = await this.findPortalUser(user.companyId, customer);
    if (existing) return { portalUser: existing, created: false };
    const email = customer.email && String(customer.email).trim()
      ? String(customer.email).trim().toLowerCase()
      : `${String(customer.phone || '').replace(/\D/g, '')}@customer.local`;
    const conflicting: any = await this.users
      .findOne({ companyId: user.companyId, email })
      .select('_id role')
      .lean();
    if (conflicting) {
      throw new BadRequestException(
        'This email is already used by a staff login in this workspace. Change the customer email to enable customer portal access.',
      );
    }
    const customerRole: any = await this.users.db.collection('roles').findOne({
      companyId: user.companyId,
      name: { $regex: /^customer$/i },
      status: { $ne: 'deleted' },
    });
    const tempPassword = generateDefaultPassword(customer.name, customer.phone, 'CUSTOMER');
    const passwordHash = await bcrypt.hash(tempPassword, 10);
    const created: any = await this.users.create({
      companyId: user.companyId,
      name: customer.name || 'Customer',
      email,
      phone: customer.phone || '',
      passwordHash,
      role: 'CUSTOMER',
      roleIds: customerRole ? [String(customerRole._id)] : [],
      status: 'active',
      allBranches: true,
      mustChangePassword: true,
      isTemporaryPassword: true,
    });
    await Promise.all([
      this.customers.updateOne({ _id: customer._id, companyId: user.companyId }, { $set: { userId: String(created._id) } }),
      this.users.updateOne({ _id: created._id, companyId: user.companyId }, { $set: { customerId: String(customer._id) } }),
    ]);
    return {
      portalUser: {
        _id: created._id,
        email,
        phone: customer.phone || '',
        status: 'active',
        mustChangePassword: true,
        isTemporaryPassword: true,
      },
      created: true,
    };
  }

  /** Portal access status for the admin "Portal access" card. */
  async getCustomerPortalAccess(user: AuthUser, id: string) {
    const customer = await this.customerForPortalAccess(user, id);
    return this.portalAccessView(user.companyId, customer);
  }

  /** Re-issue a one-time portal activation link (provisions the login if missing). */
  async resendCustomerPortalInvite(user: AuthUser, id: string) {
    const customer = await this.customerForPortalAccess(user, id);
    const { portalUser } = await this.ensurePortalUser(user, customer);
    if (portalUser.status !== 'active') {
      throw new BadRequestException('The portal login is inactive. Reset the temporary password or reactivate the user first.');
    }
    const token = crypto.randomBytes(32).toString('hex');
    const hash = crypto.createHash('sha256').update(token).digest('hex');
    const expiresAt = new Date(Date.now() + 7 * 24 * 3600 * 1000);
    await this.users.updateOne(
      { _id: portalUser._id, companyId: user.companyId },
      { $set: { inviteTokenHash: hash, inviteExpiresAt: expiresAt } },
    );
    return {
      success: true,
      inviteUrl: await this.portalInviteUrl(user.companyId, token),
      expiresAt,
      portalAccess: await this.portalAccessView(user.companyId, customer),
    };
  }

  /** Issue a fresh temporary password (returned once); portal forces a change on next login. */
  async resetCustomerPortalPassword(user: AuthUser, id: string) {
    const customer = await this.customerForPortalAccess(user, id);
    const { portalUser } = await this.ensurePortalUser(user, customer);
    if (portalUser.status !== 'active') {
      throw new BadRequestException('The portal login is inactive. Reactivate the user before resetting the password.');
    }
    const tempPassword = generateDefaultPassword(customer.name, customer.phone, 'CUSTOMER');
    const passwordHash = await bcrypt.hash(tempPassword, 10);
    await this.users.updateOne(
      { _id: portalUser._id, companyId: user.companyId },
      {
        $set: {
          passwordHash,
          mustChangePassword: true,
          isTemporaryPassword: true,
          failedLoginAttempts: 0,
          isLocked: false,
        },
        $unset: { lockedAt: 1, inviteTokenHash: 1, inviteExpiresAt: 1 },
        $inc: { tokenVersion: 1 },
      },
    );
    return {
      success: true,
      tempPassword,
      email: portalUser.email || customer.email || '',
      loginPath: '/customer/login',
      portalAccess: await this.portalAccessView(user.companyId, customer),
    };
  }

  async listCustomers(user: AuthUser, q: any) {
    const page = parseInt(q.page ?? '1', 10) || 1;
    const limit = Math.min(parseInt(q.limit ?? '20', 10) || 20, 100);
    const filter: any = { companyId: user.companyId };
    if (q.search) {
      // Escape user input: unescaped regex allows ReDoS and query injection.
      const term = String(q.search).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').slice(0, 100);
      const rx = new RegExp(term, 'i');
      filter.$or = [
        { name: rx },
        { phone: rx },
        { customerNumber: rx },
      ];
    }
    if (q.branchId && q.branchId !== 'all') {
      assertBranchAccess(user, q.branchId);
      filter.branchId = q.branchId;
    } else {
      applyBranchFence(filter, user);
    }
    const [items, total] = await Promise.all([
      this.customers.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      this.customers.countDocuments(filter),
    ]);
    return toPaged(items.map((c: any) => this.sanitizeCustomer(user, c)), total, page, limit);
  }

  async getCustomer(user: AuthUser, id: string) {
    const c: any = await this.customers.findById(id).lean();
    if (!c) throw new NotFoundException('Customer not found');
    assertSameCompany(user, c.companyId);
    assertResourceBranch(user, c.branchId);
    const leadFilter: any = { companyId: user.companyId, customerId: id };
    applyBranchFence(leadFilter, user);
    if (this.isSalesOnly(user)) leadFilter.assignedUserId = String(user.sub);
    const db = this.customers.db;
    const canSeeFinance = this.hasPermission(user, 'payments.view') || this.hasPermission(user, 'invoices.view');
    const canSeeInspections = this.hasPermission(user, 'inspection.view');
    const bookingFilter: any = { companyId: user.companyId, customerId: id };
    if (!user.allBranches && user.branchIds?.length) bookingFilter.branchId = { $in: user.branchIds };
    const [leads, bookings, payments, invoices, inspections] = await Promise.all([
      this.leads.find(leadFilter).lean(),
      db.collection('bookings')
        .find(bookingFilter, {
          projection: {
            bookingNumber: 1, status: 1, scheduledAt: 1, branchId: 1,
            pricingSnapshot: 1, paymentSummary: 1, trip: 1, createdAt: 1,
          },
        })
        .sort({ createdAt: -1 })
        .limit(100)
        .toArray(),
      canSeeFinance
        ? db.collection('payments')
            .find({ companyId: user.companyId, customerId: id }, {
              projection: { paymentNumber: 1, amount: 1, method: 1, status: 1, bookingId: 1, paidAt: 1, createdAt: 1 },
            })
            .sort({ createdAt: -1 })
            .limit(100)
            .toArray()
        : [],
      canSeeFinance
        ? db.collection('invoices')
            .find({ companyId: user.companyId, customerId: id }, {
              projection: { invoiceNumber: 1, total: 1, status: 1, bookingId: 1, dueDate: 1, createdAt: 1 },
            })
            .sort({ createdAt: -1 })
            .limit(100)
            .toArray()
        : [],
      canSeeInspections
        ? db.collection('inspections')
            .find({ companyId: user.companyId, customerId: id }, {
              projection: {
                bookingId: 1, type: 1, status: 1, templateVersion: 1,
                odometer: 1, fuelLevel: 1, damageClaim: 1, dispute: 1, createdAt: 1,
              },
            })
            .sort({ createdAt: -1 })
            .limit(100)
            .toArray()
        : [],
    ]);
    const timeline = [
      ...bookings.map((b: any) => ({ at: b.createdAt, type: 'booking', title: `Booking ${b.bookingNumber}`, status: b.status, id: String(b._id) })),
      ...payments.map((p: any) => ({ at: p.createdAt, type: 'payment', title: `Payment ${p.paymentNumber}`, status: p.status, amount: p.amount, id: String(p._id) })),
      ...invoices.map((i: any) => ({ at: i.createdAt, type: 'invoice', title: `Invoice ${i.invoiceNumber}`, status: i.status, id: String(i._id) })),
      ...inspections.map((i: any) => ({ at: i.createdAt, type: 'inspection', title: `${i.type} inspection`, status: i.status, id: String(i._id) })),
    ].sort((a: any, b: any) => new Date(b.at).getTime() - new Date(a.at).getTime());
    return {
      ...this.sanitizeCustomer(user, c),
      leads,
      bookings,
      payments,
      invoices,
      inspections,
      timeline,
    };
  }

  async updateCustomer(user: AuthUser, id: string, dto: Partial<CreateCustomerDto>) {
    const c: any = await this.customers.findById(id);
    if (!c) throw new NotFoundException('Customer not found');
    assertSameCompany(user, c.companyId);
    assertResourceBranch(user, c.branchId);
    if (dto.branchId && dto.branchId !== 'all' && String(dto.branchId) !== String(c.branchId)) {
      assertBranchAccess(user, dto.branchId);
    }
    const oldPhone = c.phone;
    const oldEmail = c.email;
    Object.assign(c, dto);
    await c.save();

    if (dto.phone || dto.email || dto.name) {
      const cleanPhone = c.phone ? c.phone.trim() : '';
      const email = c.email ? c.email.trim().toLowerCase() : `${cleanPhone.replace(/\D/g, '')}@customer.local`;
      await this.users.updateOne(
        {
          companyId: user.companyId,
          $or: [
            ...(oldPhone ? [{ phone: oldPhone }] : []),
            ...(oldEmail ? [{ email: oldEmail }] : []),
            { phone: cleanPhone },
            { email },
          ],
        },
        { $set: { name: c.name, phone: cleanPhone, email } },
      );
    }
    return c;
  }

  async listReviews(user: AuthUser, q: any = {}) {
    const filter: any = { companyId: user.companyId };
    if (q.status) filter.status = String(q.status);
    if (q.rating) filter.rating = Number(q.rating);
    if (q.driverId) filter.driverId = String(q.driverId);
    const rows: any[] = await this.reviews
      .find(filter)
      .sort({ createdAt: -1 })
      .limit(Math.min(Number(q.limit) || 200, 500))
      .lean();
    const bookingIds = Array.from(new Set(rows.map((row) => String(row.bookingId)).filter(Boolean)));
    const customerIds = Array.from(new Set(rows.map((row) => String(row.customerId)).filter(Boolean)));
    const [bookings, customers] = await Promise.all([
      bookingIds.length
        ? this.bookings.find({ _id: { $in: bookingIds }, companyId: user.companyId }).select('bookingNumber').lean()
        : [],
      customerIds.length
        ? this.customers
            .find({ _id: { $in: customerIds }, companyId: user.companyId })
            .select('name phone customerNumber')
            .lean()
        : [],
    ]);
    const bookingMap = new Map((bookings as any[]).map((row) => [String(row._id), row.bookingNumber]));
    const customerMap = new Map((customers as any[]).map((row) => [String(row._id), row]));
    return rows.map((row) => ({
      ...row,
      bookingNumber: bookingMap.get(String(row.bookingId)) || null,
      customerName: customerMap.get(String(row.customerId))?.name || null,
      customerNumber: customerMap.get(String(row.customerId))?.customerNumber || null,
    }));
  }

  async updateReview(user: AuthUser, id: string, dto: any) {
    const review: any = await this.reviews.findOne({ _id: id, companyId: user.companyId });
    if (!review) throw new NotFoundException('Review not found');
    if (dto?.status !== undefined) {
      if (!['pending', 'published', 'rejected'].includes(String(dto.status))) {
        throw new BadRequestException('Invalid review status');
      }
      review.status = dto.status;
    }
    if (dto?.staffResponse !== undefined) {
      review.staffResponse = dto.staffResponse ? String(dto.staffResponse).slice(0, 2000) : undefined;
    }
    if (dto?.disputeStatus !== undefined) {
      if (!['open', 'resolved', 'rejected'].includes(String(dto.disputeStatus))) {
        throw new BadRequestException('Invalid dispute status');
      }
      review.driverDispute = {
        ...(review.driverDispute || {}),
        status: dto.disputeStatus,
        ...(dto.disputeStatus !== 'open' ? { resolvedAt: new Date() } : {}),
      };
    }
    await review.save();
    return review;
  }

  async deleteCustomer(user: AuthUser, id: string) {
    const c: any = await this.customers.findById(id);
    if (!c) throw new NotFoundException('Customer not found');
    assertSameCompany(user, c.companyId);
    assertResourceBranch(user, c.branchId);
    const [bookingRefs, paymentRefs] = await Promise.all([
      this.bookings.countDocuments({ customerId: id }),
      this.payments.countDocuments({ customerId: id }),
    ]);
    if (bookingRefs > 0 || paymentRefs > 0) {
      throw new BadRequestException(
        `Cannot delete customer: referenced by ${bookingRefs} booking(s) and ${paymentRefs} payment(s)`,
      );
    }
    // Soft-delete + deactivate the linked portal login so a deleted customer
    // cannot keep accessing the customer portal.
    c.status = 'deleted';
    await c.save();
    await this.users.updateMany(
      {
        companyId: user.companyId,
        role: 'CUSTOMER',
        $or: [
          ...(c.phone ? [{ phone: c.phone }] : []),
          ...(c.email ? [{ email: c.email }] : []),
        ],
      },
      { $set: { status: 'inactive' } },
    );
    return { success: true };
  }

  // ---- Follow-ups ----
  async createFollowUp(user: AuthUser, dto: CreateFollowUpDto) {
    const lead: any = await this.leads.findById(dto.leadId).lean();
    if (!lead) throw new NotFoundException('Lead not found');
    assertSameCompany(user, lead.companyId);
    assertResourceBranch(user, lead.branchId);
    this.assertLeadOwnership(user, lead);
    const fu = await this.followups.create({
      companyId: user.companyId,
      branchId: lead.branchId,
      leadId: dto.leadId,
      customerId: lead.customerId,
      assignedUserId: dto.assignedUserId ?? lead.assignedUserId,
      dueAt: new Date(dto.dueAt),
      reminderAt: dto.reminderAt ? new Date(dto.reminderAt) : undefined,
      note: dto.note,
    });
    await this.leads.updateOne({ _id: dto.leadId }, { $set: { nextFollowUpAt: new Date(dto.dueAt) } });
    await this.log(user.companyId, dto.leadId, 'followup', dto.note ?? 'Follow-up scheduled', user.sub);
    return fu;
  }

  async listFollowUps(user: AuthUser, q: any) {
    const filter: any = { companyId: user.companyId };
    if (q.status) filter.status = q.status;
    if (q.leadId) filter.leadId = q.leadId;
    if (q.assignedUserId) filter.assignedUserId = q.assignedUserId;
    if (q.leadIds) {
      const ids = Array.isArray(q.leadIds) ? q.leadIds : String(q.leadIds).split(',').map((s: string) => s.trim()).filter(Boolean);
      filter.leadId = { $in: ids };
    }
    if (q.branchId && q.branchId !== 'all') {
      assertBranchAccess(user, q.branchId);
      filter.branchId = q.branchId;
    } else {
      applyBranchFence(filter, user);
    }
    if (this.isSalesOnly(user)) {
      filter.assignedUserId = String(user.sub);
    }
    const items: any[] = await this.followups.find(filter).sort({ dueAt: 1 }).limit(100).lean();
    if (!items.length) return items;

    const leadIds = Array.from(new Set(items.map((i) => i.leadId).filter(Boolean)));
    const leads = await this.leads
      .find({ _id: { $in: leadIds } }, 'leadNumber name phone email status priority estimatedValue vehicleCategory tripType pickup drop')
      .lean();
    const leadMap = new Map(leads.map((l: any) => [String(l._id), l]));

    return items.map((i) => ({
      ...i,
      lead: leadMap.get(String(i.leadId)) || null,
    }));
  }

  async completeFollowUp(
    user: AuthUser,
    id: string,
    dto: { outcome?: string; note?: string; nextDueAt?: string; moveToStatus?: string } = {},
  ) {
    const fu: any = await this.followups.findById(id);
    if (!fu) throw new NotFoundException('Follow-up not found');
    assertSameCompany(user, fu.companyId);
    assertResourceBranch(user, fu.branchId);
    this.assertFollowUpOwnership(user, fu);
    if (fu.status === 'rescheduled' || fu.status === 'cancelled') {
      throw new BadRequestException(`Follow-up is already ${fu.status}`);
    }
    // Re-apply path: an already-completed follow-up (e.g. recorded while the
    // lead-sync code wasn't deployed) can be re-applied to push its outcome
    // and stage onto the lead. No duplicate chaining on re-apply.
    const isReapply = fu.status === 'completed';

    // Validate EVERYTHING before mutating anything — a rejected stage move must
    // never leave the follow-up marked done while the lead stays behind (LD-000005).
    const lead: any = await this.leads.findById(fu.leadId);
    if (lead) assertSameCompany(user, lead.companyId);
    if (dto.moveToStatus && lead && dto.moveToStatus !== lead.status) {
      const allowed = TRANSITIONS[lead.status] ?? [];
      if (!allowed.includes(dto.moveToStatus)) {
        throw new BadRequestException(`Invalid transition ${lead.status} -> ${dto.moveToStatus}`);
      }
    }

    const now = new Date();
    fu.status = 'completed';
    fu.completedAt = fu.completedAt ?? now;
    if (dto.outcome) fu.outcome = dto.outcome;
    if (dto.note !== undefined) fu.resultNote = dto.note;
    fu.completedBy = user.sub;
    await fu.save();

    if (lead) {
      const oldStatus = lead.status;
      lead.lastContactedAt = now;

      // Optional stage move — pre-validated above against the same state machine as PATCH /leads/:id.
      if (dto.moveToStatus && dto.moveToStatus !== lead.status) {
        lead.status = dto.moveToStatus;
      }

      // Optional chained next follow-up keeps the rhythm without a second call.
      // Skipped on re-apply unless an explicit new date is given.
      if (dto.nextDueAt && !isReapply) {
        const next = await this.followups.create({
          companyId: user.companyId,
          branchId: fu.branchId || lead.branchId,
          leadId: String(lead._id),
          customerId: lead.customerId,
          assignedUserId: fu.assignedUserId ?? lead.assignedUserId,
          dueAt: new Date(dto.nextDueAt),
          note: dto.note,
        });
        lead.nextFollowUpAt = next.dueAt;
        await this.log(user.companyId, String(lead._id), 'followup', `Next follow-up scheduled for ${next.dueAt.toISOString()}`, user.sub);
      } else {
        const nextPending: any = await this.followups
          .findOne({ companyId: user.companyId, leadId: String(lead._id), status: 'pending' })
          .sort({ dueAt: 1 })
          .lean();
        lead.nextFollowUpAt = nextPending ? nextPending.dueAt : undefined;
      }
      await lead.save();

      const outcomeLabel = (dto.outcome ?? fu.outcome) ? ` [${dto.outcome ?? fu.outcome}]` : '';
      const noteText = dto.note ?? fu.resultNote;
      await this.log(
        user.companyId,
        String(lead._id),
        'followup_completed',
        `Follow-up ${isReapply ? 're-applied' : 'completed'}${outcomeLabel}${noteText ? `: ${noteText}` : ''}`,
        user.sub,
        { followUpId: String(fu._id), outcome: (dto.outcome ?? fu.outcome) ?? null, reapply: isReapply },
      );
      if (dto.moveToStatus && dto.moveToStatus !== oldStatus) {
        await this.log(user.companyId, String(lead._id), 'status_changed', `Stage ${oldStatus} -> ${dto.moveToStatus} via follow-up`, user.sub, { via: 'followup', followUpId: String(fu._id) });
        this.events.publish('lead.status_changed', user.companyId, {
          leadId: String(lead._id),
          leadNumber: lead.leadNumber,
          branchId: lead.branchId,
          assignedUserId: lead.assignedUserId,
          status: dto.moveToStatus,
          summary: `Lead ${lead.leadNumber} moved to ${dto.moveToStatus} from follow-up`,
        });
      }
      this.events.publish('lead.followup_completed', user.companyId, {
        leadId: String(lead._id),
        leadNumber: lead.leadNumber,
        branchId: lead.branchId,
        assignedUserId: lead.assignedUserId ?? fu.assignedUserId,
        outcome: dto.outcome ?? null,
        summary: `Follow-up done for ${lead.leadNumber}${outcomeLabel}`,
      });
    }
    return fu;
  }

  async rescheduleFollowUp(user: AuthUser, id: string, dto: { dueAt: string; note?: string }) {
    const fu: any = await this.followups.findById(id);
    if (!fu) throw new NotFoundException('Follow-up not found');
    assertSameCompany(user, fu.companyId);
    assertResourceBranch(user, fu.branchId);
    this.assertFollowUpOwnership(user, fu);
    if (fu.status !== 'pending') {
      throw new BadRequestException(`Only pending follow-ups can be rescheduled (current: ${fu.status})`);
    }
    fu.status = 'rescheduled';
    await fu.save();
    const next = await this.followups.create({
      companyId: user.companyId,
      branchId: fu.branchId,
      leadId: fu.leadId,
      customerId: fu.customerId,
      assignedUserId: fu.assignedUserId,
      dueAt: new Date(dto.dueAt),
      note: dto.note ?? fu.note,
      rescheduledFromId: String(fu._id),
    });
    await this.leads.updateOne({ _id: fu.leadId }, { $set: { nextFollowUpAt: next.dueAt } });
    await this.log(user.companyId, fu.leadId, 'followup_rescheduled', `Follow-up moved to ${next.dueAt.toISOString()}${dto.note ? `: ${dto.note}` : ''}`, user.sub, {
      fromId: String(fu._id),
      toId: String(next._id),
    });
    return next;
  }

  async cancelFollowUp(user: AuthUser, id: string) {
    const fu: any = await this.followups.findById(id);
    if (!fu) throw new NotFoundException('Follow-up not found');
    assertSameCompany(user, fu.companyId);
    assertResourceBranch(user, fu.branchId);
    this.assertFollowUpOwnership(user, fu);
    if (fu.status !== 'pending') {
      throw new BadRequestException(`Only pending follow-ups can be cancelled (current: ${fu.status})`);
    }
    fu.status = 'cancelled';
    await fu.save();
    const nextPending: any = await this.followups
      .findOne({ companyId: user.companyId, leadId: fu.leadId, status: 'pending' })
      .sort({ dueAt: 1 })
      .lean();
    await this.leads.updateOne(
      { _id: fu.leadId },
      { $set: { nextFollowUpAt: nextPending ? nextPending.dueAt : undefined } as any },
    );
    await this.log(user.companyId, fu.leadId, 'followup_cancelled', 'Follow-up cancelled', user.sub, {
      followUpId: String(fu._id),
    });
    return fu;
  }

  /**
   * Communication board: pending follow-ups joined with lead snapshots + attempt counts + day buckets.
   */
  async followUpBoard(user: AuthUser) {
    const boardFilter: any = { companyId: user.companyId, status: 'pending' };
    applyBranchFence(boardFilter, user);
    if (this.isSalesOnly(user)) boardFilter.assignedUserId = String(user.sub);
    const pending: any[] = await this.followups
      .find(boardFilter)
      .sort({ dueAt: 1 })
      .limit(200)
      .lean();
    const leadIds = [...new Set(pending.map((f) => String(f.leadId)))];
    const leads: any[] = leadIds.length
      ? await this.leads.find({ _id: { $in: leadIds }, companyId: user.companyId }).lean()
      : [];
    const leadById = new Map(leads.map((l: any) => [String(l._id), l]));
    const counts: any[] = leadIds.length
      ? await this.followups.aggregate([
          { $match: { companyId: user.companyId, leadId: { $in: leadIds } } },
          { $group: { _id: '$leadId', total: { $sum: 1 }, done: { $sum: { $cond: [{ $eq: ['$status', 'completed'] }, 1, 0] } } } },
        ])
      : [];
    const countByLead = new Map(counts.map((c: any) => [String(c._id), c]));

    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const startOfTomorrow = new Date(startOfToday.getTime() + 24 * 3600 * 1000);

    const completedFilter: any = {
      companyId: user.companyId,
      status: 'completed',
      completedAt: { $gte: startOfToday },
    };
    applyBranchFence(completedFilter, user);
    const completedToday = await this.followups.countDocuments(completedFilter);

    const items = pending.map((f: any) => {
      const lead: any = leadById.get(String(f.leadId)) ?? null;
      const due = new Date(f.dueAt).getTime();
      const bucket = due < startOfToday.getTime() ? 'overdue' : due < startOfTomorrow.getTime() ? 'today' : 'upcoming';
      const c = countByLead.get(String(f.leadId));
      return {
        ...f,
        bucket,
        attemptCount: (c?.total ?? 0) + 1,
        completedCount: c?.done ?? 0,
        lead: lead
          ? {
              _id: String(lead._id),
              leadNumber: lead.leadNumber,
              name: lead.name,
              phone: lead.phone,
              status: lead.status,
              priority: lead.priority,
              pickup: lead.pickup,
              drop: lead.drop,
              branchId: lead.branchId,
              assignedUserId: lead.assignedUserId,
              nextFollowUpAt: lead.nextFollowUpAt,
              lastContactedAt: lead.lastContactedAt,
            }
          : null,
      };
    });

    const summary = {
      overdue: items.filter((i) => i.bucket === 'overdue').length,
      today: items.filter((i) => i.bucket === 'today').length,
      upcoming: items.filter((i) => i.bucket === 'upcoming').length,
      completedToday,
      total: items.length,
    };
    return { summary, items };
  }

  // ---- Public website lead (no auth, API key + rate limit handled at controller/guard level) ----
  async publicCreateLead(companyId: string, dto: PublicLeadDto, apiKeyOk: boolean) {
    if (!apiKeyOk) throw new ForbiddenException('Invalid API key');
    if (companyId) await this.quotas.assertCanAdd(companyId, 'lead');

    // Phase 5 harden: strict phone + date validation; server always ignores client estimatedValue.
    const digits = (dto.phone || '').replace(/\D/g, '').slice(-10);
    if (!/^[6-9]\d{9}$/.test(digits)) {
      throw new BadRequestException('Valid 10-digit Indian mobile number required');
    }
    const cleanPhone = (dto.phone || '').trim();
    if (dto.travelDate) {
      const t = new Date(dto.travelDate);
      if (isNaN(t.getTime())) throw new BadRequestException('Invalid travel date');
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      if (t < today) throw new BadRequestException('Travel date must be today or in the future');
    }
    if (dto.returnDate) {
      const r = new Date(dto.returnDate);
      if (isNaN(r.getTime())) throw new BadRequestException('Invalid return date');
      if (dto.travelDate && r <= new Date(dto.travelDate)) {
        throw new BadRequestException('Return date must be after travel date');
      }
    }
    if (dto.passengers !== undefined && (dto.passengers < 1 || dto.passengers > 30)) {
      throw new BadRequestException('Passengers must be between 1 and 30');
    }
    const targetCompanyId = companyId || 'COMP-101';
    const existingCustomer: any = await this.customers.findOne({
      companyId: targetCompanyId,
      $or: [
        { phone: cleanPhone },
        ...(dto.email ? [{ email: dto.email.trim().toLowerCase() }] : []),
      ],
    }).lean();

    const effectiveCompanyId = targetCompanyId;

    const leadNumber = await this.counters.next(`lead:${effectiveCompanyId}`, 'LD-', 6);

    const extraNotes: string[] = [];
    if (dto.returnDate) {
      const rd = new Date(dto.returnDate).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
      extraNotes.push(`Return Date: ${rd}`);
    }
    if (dto.pickupTime) extraNotes.push(`Pickup Time: ${dto.pickupTime}`);
    if (dto.vehicleModel) extraNotes.push(`Specific vehicle: ${dto.vehicleModel}`);
    if (dto.notes) extraNotes.push(dto.notes);

    const scoringRules = await this.getLeadScoringRules(effectiveCompanyId);
    const scoreResult = computeLeadScore({ ...dto, status: 'New', priority: 'medium' }, scoringRules);
    const intakeBranchId = await this.defaultBranchId(effectiveCompanyId);

    const lead = await this.leads.create({
      companyId: effectiveCompanyId,
      branchId: intakeBranchId,
      customerId: existingCustomer ? String(existingCustomer._id) : undefined,
      leadNumber,
      source: dto.source ? `website:${dto.source}` : 'company website API',
      name: dto.name,
      phone: dto.phone,
      email: dto.email,
      pickup: dto.pickup,
      drop: dto.drop,
      travelDate: dto.travelDate ? new Date(dto.travelDate) : undefined,
      pickupTime: dto.pickupTime,
      passengers: dto.passengers,
      vehicleCategory: dto.vehicleCategory,
      vehicleModel: dto.vehicleModel,
      tripType: dto.tripType,
      // Phase 5 harden: server recomputes pricing - never trust client estimatedValue.
      estimatedValue: 0,
      notes: extraNotes.length > 0 ? extraNotes.join('\n') : undefined,
      status: 'New',
      priority: 'medium',
      tags: ['Website Quote', ...(dto.vehicleModel ? [`Vehicle: ${dto.vehicleModel}`] : [])],
      score: scoreResult.score,
      scoreGrade: scoreResult.scoreGrade,
      scoreBreakdown: scoreResult.breakdown,
    });

    const routeText = [dto.pickup, dto.drop].filter(Boolean).join(' → ');
    const logMsg = `Website quote lead ${leadNumber} created${routeText ? ` (${routeText})` : ''}`;

    await this.log(effectiveCompanyId, String(lead._id), 'created', logMsg);

    this.events.publish('lead.created', effectiveCompanyId, {
      leadId: String(lead._id),
      leadNumber,
      branchId: lead.branchId,
      name: lead.name,
      phone: lead.phone,
      source: lead.source,
      status: lead.status,
      summary: `New website quote ${leadNumber} (${lead.name}) - ${dto.tripType || 'Trip'}${routeText ? `: ${routeText}` : ''}`,
    });

    return { success: true, leadNumber, leadId: String(lead._id) };
  }
}
