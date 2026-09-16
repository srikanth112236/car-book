import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Lead, LeadDocument } from './schemas/lead.schema';
import { Customer, CustomerDocument } from './schemas/customer.schema';
import { Booking, BookingDocument } from '../bookings/schemas/booking.schema';
import { Payment, PaymentDocument } from '../finance/schemas/payment.schema';
import { LeadActivity, LeadActivityDocument } from './schemas/lead-activity.schema';
import { FollowUp, FollowUpDocument } from './schemas/followup.schema';
import { CreateCustomerDto, CreateFollowUpDto, CreateLeadDto, PublicLeadDto, UpdateLeadDto } from './dto/crm.dto';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { assertBranchAccess, assertSameCompany, toPaged } from '../common/utils/scope.util';
import { CounterService } from '../common/utils/counter.service';
import { withTransaction } from '../common/utils/transaction.util';
import { generateDefaultPassword } from '../common/utils/password.util';
import { EventsService } from '../events/events.service';

import { User, UserDocument } from '../users/schemas/user.schema';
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
    private counters: CounterService,
    private events: EventsService,
  ) {}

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

  // ---- Leads ----
  async createLead(user: AuthUser, dto: CreateLeadDto) {
    const targetBranchId =
      dto.branchId && dto.branchId !== 'all'
        ? dto.branchId
        : !user.allBranches && user.branchIds?.length
          ? user.branchIds[0]
          : undefined;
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
      leadId: String(lead._id), leadNumber, name: lead.name,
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
    } else if (!user.allBranches && user.branchIds?.length) {
      filter.branchId = { $in: user.branchIds };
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
      .select('_id name email phone role')
      .lean();

    if (!salesExecutives.length) {
      throw new BadRequestException('No active Sales Executives found in company to assign leads to');
    }

    // 2. Identify leads to be assigned
    let targetLeads: any[] = [];
    if (dto.leadIds && dto.leadIds.length > 0) {
      targetLeads = await this.leads.find({
        _id: { $in: dto.leadIds },
        companyId: user.companyId,
      });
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
      const targetExec = salesExecutives.find((se) => String(se._id) === String(dto.assignedUserId));
      if (!targetExec) {
        throw new BadRequestException('Selected target user is not a valid active Sales Executive');
      }

      for (const lead of targetLeads) {
        lead.assignedUserId = String(targetExec._id);
        await lead.save();
        await this.log(user.companyId, String(lead._id), 'assigned', `Batch assigned to ${targetExec.name} (${targetExec.email})`, user.sub);
        this.events.publish('lead.assigned', user.companyId, {
          leadId: String(lead._id),
          leadNumber: lead.leadNumber,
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
      const execList = [...salesExecutives];
      if (mode === 'random') {
        execList.sort(() => Math.random() - 0.5);
      }

      for (let i = 0; i < targetLeads.length; i++) {
        const lead = targetLeads[i];
        const exec = execList[i % execList.length];
        lead.assignedUserId = String(exec._id);
        await lead.save();
        await this.log(user.companyId, String(lead._id), 'assigned', `Auto-assigned (${mode}) to ${exec.name} (${exec.email})`, user.sub);
        this.events.publish('lead.assigned', user.companyId, {
          leadId: String(lead._id),
          leadNumber: lead.leadNumber,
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
    // Target user must exist in the same company and be active.
    const target: any = await this.users.findById(assignedUserId).lean();
    if (!target) throw new NotFoundException('Target user not found');
    assertSameCompany(user, target.companyId);
    if (target.status !== 'active') {
      throw new BadRequestException('Target user is not active');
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
      return {
        ...custObj,
        customer: custObj,
        lead: lead.toObject ? lead.toObject() : lead,
      };
    });
  }

  // ---- Customers ----
  async createCustomer(user: AuthUser, dto: CreateCustomerDto) {
    const targetBranchId =
      dto.branchId && dto.branchId !== 'all'
        ? dto.branchId
        : !user.allBranches && user.branchIds?.length
          ? user.branchIds[0]
          : undefined;
    if (targetBranchId) assertBranchAccess(user, targetBranchId);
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
            status: 'active',
            allBranches: true,
            mustChangePassword: false,
          },
        },
        { upsert: true },
      );
    } catch (err) {
      console.warn('Customer user auto-sync notice:', err);
    }

    return customer;
  }

  async listCustomers(user: AuthUser, q: any) {
    const page = parseInt(q.page ?? '1', 10) || 1;
    const limit = Math.min(parseInt(q.limit ?? '20', 10) || 20, 100);
    const filter: any = { companyId: user.companyId };
    if (q.search) filter.$or = [
      { name: new RegExp(q.search, 'i') },
      { phone: new RegExp(q.search, 'i') },
      { customerNumber: new RegExp(q.search, 'i') },
    ];
    if (q.branchId && q.branchId !== 'all') {
      assertBranchAccess(user, q.branchId);
      filter.branchId = q.branchId;
    } else if (!user.allBranches && user.branchIds?.length) {
      filter.branchId = { $in: user.branchIds };
    }
    const [items, total] = await Promise.all([
      this.customers.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      this.customers.countDocuments(filter),
    ]);
    return toPaged(items, total, page, limit);
  }

  async getCustomer(user: AuthUser, id: string) {
    const c: any = await this.customers.findById(id).lean();
    if (!c) throw new NotFoundException('Customer not found');
    assertSameCompany(user, c.companyId);
    const leads = await this.leads.find({ customerId: id }).lean();
    return { ...c, leads };
  }

  async updateCustomer(user: AuthUser, id: string, dto: Partial<CreateCustomerDto>) {
    const c: any = await this.customers.findById(id);
    if (!c) throw new NotFoundException('Customer not found');
    assertSameCompany(user, c.companyId);
    Object.assign(c, dto);
    await c.save();

    if (dto.phone || dto.email || dto.name) {
      const cleanPhone = c.phone ? c.phone.trim() : '';
      const email = c.email ? c.email.trim().toLowerCase() : `${cleanPhone.replace(/\D/g, '')}@customer.local`;
      await this.users.updateOne(
        { companyId: user.companyId, $or: [{ phone: c.phone }, { email: c.email }] },
        { $set: { name: c.name, phone: cleanPhone, email } },
      );
    }
    return c;
  }

  async deleteCustomer(user: AuthUser, id: string) {
    const c: any = await this.customers.findById(id);
    if (!c) throw new NotFoundException('Customer not found');
    assertSameCompany(user, c.companyId);
    const [bookingRefs, paymentRefs] = await Promise.all([
      this.bookings.countDocuments({ customerId: id }),
      this.payments.countDocuments({ customerId: id }),
    ]);
    if (bookingRefs > 0 || paymentRefs > 0) {
      throw new BadRequestException(
        `Cannot delete customer: referenced by ${bookingRefs} booking(s) and ${paymentRefs} payment(s)`,
      );
    }
    // Soft-delete + cleanup user link
    c.status = 'deleted';
    await c.save();
    return { success: true };
  }

  // ---- Follow-ups ----
  async createFollowUp(user: AuthUser, dto: CreateFollowUpDto) {
    const lead: any = await this.leads.findById(dto.leadId).lean();
    if (!lead) throw new NotFoundException('Lead not found');
    assertSameCompany(user, lead.companyId);
    const fu = await this.followups.create({
      companyId: user.companyId,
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
          assignedUserId: lead.assignedUserId,
          status: dto.moveToStatus,
          summary: `Lead ${lead.leadNumber} moved to ${dto.moveToStatus} from follow-up`,
        });
      }
      this.events.publish('lead.followup_completed', user.companyId, {
        leadId: String(lead._id),
        leadNumber: lead.leadNumber,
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
    if (fu.status !== 'pending') {
      throw new BadRequestException(`Only pending follow-ups can be rescheduled (current: ${fu.status})`);
    }
    fu.status = 'rescheduled';
    await fu.save();
    const next = await this.followups.create({
      companyId: user.companyId,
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
    const pending: any[] = await this.followups
      .find({ companyId: user.companyId, status: 'pending' })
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

    const completedToday = await this.followups.countDocuments({
      companyId: user.companyId,
      status: 'completed',
      completedAt: { $gte: startOfToday },
    });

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
    if (dto.notes) extraNotes.push(dto.notes);

    const scoringRules = await this.getLeadScoringRules(effectiveCompanyId);
    const scoreResult = computeLeadScore({ ...dto, status: 'New', priority: 'medium' }, scoringRules);

    const lead = await this.leads.create({
      companyId: effectiveCompanyId,
      customerId: existingCustomer ? String(existingCustomer._id) : undefined,
      leadNumber,
      source: 'company website API',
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
      // Phase 5 harden: server recomputes pricing — never trust client estimatedValue.
      estimatedValue: 0,
      notes: extraNotes.length > 0 ? extraNotes.join('\n') : undefined,
      status: 'New',
      priority: 'medium',
      tags: ['Website Quote'],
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
      name: lead.name,
      summary: `New website quote ${leadNumber} (${lead.name}) - ${dto.tripType || 'Trip'}${routeText ? `: ${routeText}` : ''}`,
    });

    return { success: true, leadNumber, leadId: String(lead._id) };
  }
}
