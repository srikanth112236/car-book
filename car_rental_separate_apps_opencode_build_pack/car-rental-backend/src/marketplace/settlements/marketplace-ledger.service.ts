import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { AuditLogService } from '../../common/audit/audit-log.service';
import { MarketplaceLedgerEntry, MarketplaceLedgerEntryDocument } from '../schemas/marketplace-ledger-entry.schema';
import { MarketplaceSeller, MarketplaceSellerDocument } from '../schemas/marketplace-seller.schema';
import { MarketplaceCommissionRule, MarketplaceCommissionRuleDocument } from '../schemas/marketplace-commission-rule.schema';
import { MarketplaceDisputeCase, MarketplaceDisputeCaseDocument } from '../schemas/marketplace-dispute-case.schema';
import { Booking, BookingDocument } from '../../bookings/schemas/booking.schema';
import { Settlement, SettlementDocument } from '../../superadmin/schemas/settlement.schema';
import { EventsService } from '../../events/events.service';

const round2 = (n: number) => Math.round(n * 100) / 100;
const net = (rows: { direction: string; amount: number }[]) =>
  round2(rows.reduce((sum, r) => sum + (r.direction === 'credit' ? r.amount : -r.amount), 0));

/**
 * Marketplace money (Wave E): append-only ledger, settlement batches,
 * commission rules and reconciliation. Provider transfers (Razorpay Route)
 * remain an external integration - nothing here claims money moved.
 */
@Injectable()
export class MarketplaceLedgerService {
  constructor(
    @InjectModel(MarketplaceLedgerEntry.name) private ledger: Model<MarketplaceLedgerEntryDocument>,
    @InjectModel(MarketplaceSeller.name) private sellers: Model<MarketplaceSellerDocument>,
    @InjectModel(MarketplaceCommissionRule.name) private rules: Model<MarketplaceCommissionRuleDocument>,
    @InjectModel(MarketplaceDisputeCase.name) private disputes: Model<MarketplaceDisputeCaseDocument>,
    @InjectModel(Booking.name) private bookings: Model<BookingDocument>,
    @InjectModel(Settlement.name) private settlements: Model<SettlementDocument>,
    private readonly events: EventsService,
    private readonly audit: AuditLogService,
  ) {}

  private isPlatform(user: AuthUser): boolean {
    return Boolean(user.isPlatformSuperAdmin) || String(user.companyId) === 'platform_global';
  }

  private entryId() {
    return `le_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  }

  // ---- posting -------------------------------------------------------------

  /**
   * Post ledger rows for a marketplace booking event.
   * - complete: rental credit + tax credit + commission debit + tax debit
   *   (net payable to the seller = rental - commission)
   * - cancel: one balancing refund row for the current net, if any.
   * Idempotent: replaying the same event posts nothing new.
   */
  async postBookingEntries(bookingId: string, event: 'complete' | 'cancel', actorId = 'system') {
    const booking: any = await this.bookings.findById(bookingId).lean().catch(() => null);
    if (!booking?.marketplace || !booking.sellerId) return { posted: 0, reason: 'not-marketplace' };
    const seller: any = await this.sellers.findOne({ sellerId: booking.sellerId }).lean();
    const ownerCompanyId = seller?.ownerCompanyId || booking.companyId;

    const existing: any[] = await this.ledger.find({ bookingId: String(booking._id) }).lean();
    const base = {
      ownerCompanyId,
      sellerId: booking.sellerId,
      bookingId: String(booking._id),
      bookingNumber: booking.bookingNumber,
      createdBy: actorId,
    };

    if (event === 'complete') {
      if (existing.length) return { posted: 0, reason: 'already-posted' };
      const subtotal = round2(Number(booking.pricingSnapshot?.subtotal || 0));
      const tax = round2(Number(booking.pricingSnapshot?.tax || 0));
      const commission = round2(Number(booking.commissionSnapshot?.commissionAmount || 0));
      const rows = [
        { ...base, type: 'rental', direction: 'credit', amount: subtotal },
        { ...base, type: 'tax', direction: 'credit', amount: tax },
        { ...base, type: 'commission', direction: 'debit', amount: commission },
        { ...base, type: 'tax', direction: 'debit', amount: tax },
      ].map((row) => ({ ...row, entryId: this.entryId() }));
      await this.ledger.insertMany(rows, { ordered: false });
      return { posted: rows.length, net: net(rows) };
    }

    // cancel: balance whatever is already posted
    const current = net(existing);
    if (current === 0) return { posted: 0, reason: 'nothing-to-reverse' };
    const reversal = {
      ...base,
      entryId: this.entryId(),
      type: 'refund',
      direction: current > 0 ? 'debit' : 'credit',
      amount: Math.abs(current),
      meta: { reversalOf: existing.map((e) => e.entryId) },
    };
    try {
      await this.ledger.create(reversal);
    } catch (err: any) {
      if (err?.code === 11000) return { posted: 0, reason: 'already-reversed' };
      throw err;
    }
    return { posted: 1, net: 0 };
  }

  /** Manual adjustment (dispute deduction/refund). Audited, append-only. */
  async postAdjustment(input: {
    sellerId: string;
    bookingId?: string;
    type: 'deposit' | 'refund' | 'adjustment';
    direction: 'credit' | 'debit';
    amount: number;
    meta?: Record<string, any>;
    actorId?: string;
  }) {
    const seller: any = await this.sellers.findOne({ sellerId: input.sellerId }).lean();
    if (!seller) throw new NotFoundException('Seller not found');
    const amount = round2(Number(input.amount) || 0);
    if (amount <= 0) throw new BadRequestException('Adjustment amount must be positive');
    const entry = await this.ledger.create({
      entryId: this.entryId(),
      ownerCompanyId: seller.ownerCompanyId,
      sellerId: input.sellerId,
      bookingId: input.bookingId || undefined,
      type: input.type,
      direction: input.direction,
      amount,
      meta: input.meta ?? {},
      createdBy: input.actorId || 'system',
    });
    return entry;
  }

  // ---- seller earnings / statement ----------------------------------------
  private async mySeller(user: AuthUser): Promise<any> {
    const rows: any[] = await this.sellers.find({ vendorUserIds: user.sub }).lean();
    if (rows.length) return rows[0];
    return this.sellers.findOne({ $or: [{ ownerCompanyId: user.companyId }, { tenantId: user.companyId }] }).lean();
  }

  async sellerEarnings(user: AuthUser) {
    const seller: any = await this.mySeller(user);
    if (!seller) throw new NotFoundException('Seller profile not found');
    const [entries, settlements, agg] = await Promise.all([
      this.ledger.find({ sellerId: seller.sellerId }).sort({ createdAt: -1 }).limit(100).lean(),
      this.settlements.find({ sellerId: seller.sellerId }).sort({ createdAt: -1 }).limit(20).lean(),
      this.ledger.aggregate([
        { $match: { sellerId: seller.sellerId } },
        {
          $group: {
            _id: { settled: { $cond: [{ $ifNull: ['$settlementId', false] }, 'settled', 'open'] }, direction: '$direction' },
            amount: { $sum: '$amount' },
          },
        },
      ]),
    ]);
    const bucket = (key: string) => {
      const credit = agg.find((a: any) => a._id.settled === key && a._id.direction === 'credit')?.amount ?? 0;
      const debit = agg.find((a: any) => a._id.settled === key && a._id.direction === 'debit')?.amount ?? 0;
      return round2(credit - debit);
    };
    const monthTotals: Record<string, number> = {};
    for (const entry of entries) {
      const month = new Date((entry as any).createdAt).toISOString().slice(0, 7);
      monthTotals[month] = round2((monthTotals[month] ?? 0) + (entry.direction === 'credit' ? entry.amount : -entry.amount));
    }
    return {
      seller: { sellerId: seller.sellerId, displayName: seller.displayName, status: seller.status, payoutMethod: seller.payoutMethod },
      openBalance: bucket('open'),
      settledNet: bucket('settled'),
      entries,
      settlements,
      monthTotals,
    };
  }

  // ---- settlement batches --------------------------------------------------

  async listSettlements(user: AuthUser) {
    const filter: Record<string, any> = { sellerId: { $exists: true } };
    if (!this.isPlatform(user)) filter.companyId = user.companyId;
    return this.settlements.find(filter).sort({ createdAt: -1 }).limit(200).lean();
  }

  async generateSettlement(actor: AuthUser, dto: { sellerId: string; from: string; to: string }) {
    const seller: any = await this.sellers.findOne({ sellerId: dto.sellerId }).lean();
    if (!seller) throw new NotFoundException('Seller not found');
    // Risk hold: a seller with unresolved disputes is not settled.
    const openDisputes = await this.disputes.countDocuments({ sellerId: dto.sellerId, status: { $nin: ['resolved', 'closed'] } });
    if (openDisputes > 0) {
      throw new BadRequestException(`${openDisputes} open dispute(s) for this seller - resolve them before settling`);
    }
    const from = new Date(dto.from);
    const to = new Date(dto.to);
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || to <= from) {
      throw new BadRequestException('from/to must be a valid range');
    }
    const entries: any[] = await this.ledger
      .find({ sellerId: dto.sellerId, settlementId: { $exists: false }, createdAt: { $gte: from, $lte: to } })
      .lean();
    if (!entries.length) throw new BadRequestException('No unsettled ledger entries in that period');
    const grossAmount = round2(entries.filter((e) => e.type === 'rental' && e.direction === 'credit').reduce((s, e) => s + e.amount, 0));
    const platformFee = round2(entries.filter((e) => e.type === 'commission' && e.direction === 'debit').reduce((s, e) => s + e.amount, 0));
    const netPayout = net(entries);
    const settlementId = `STL-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`;
    const settlement: any = await this.settlements.create({
      settlementId,
      companyId: seller.ownerCompanyId,
      tenantName: seller.displayName,
      sellerId: seller.sellerId,
      grossAmount,
      platformFee,
      netPayout,
      status: 'pending',
      periodFrom: from,
      periodTo: to,
      entryCount: entries.length,
    });
    await this.ledger.updateMany({ _id: { $in: entries.map((e) => e._id) } }, { $set: { settlementId } });
    await this.audit.write({
      companyId: actor.companyId,
      actorId: actor.sub,
      action: 'marketplace.settlement.generate',
      entity: 'settlement',
      entityId: String(settlement._id),
      after: { settlementId, sellerId: seller.sellerId, netPayout, entryCount: entries.length },
    });
    return settlement;
  }

  async approveSettlement(actor: AuthUser, id: string) {
    const settlement: any = await this.settlements.findById(id);
    if (!settlement || !settlement.sellerId) throw new NotFoundException('Marketplace settlement not found');
    if (settlement.status !== 'pending') throw new BadRequestException(`Settlement is '${settlement.status}'`);
    settlement.status = 'approved';
    settlement.approvedBy = actor.sub;
    settlement.approvedAt = new Date();
    await settlement.save();
    await this.audit.write({
      companyId: actor.companyId,
      actorId: actor.sub,
      action: 'marketplace.settlement.approve',
      entity: 'settlement',
      entityId: String(settlement._id),
      after: { settlementId: settlement.settlementId, netPayout: settlement.netPayout },
    });
    try {
      this.events.publish('marketplace.settlement.approved', String(settlement.companyId), {
        sellerId: settlement.sellerId,
        settlementId: settlement.settlementId,
        netPayout: settlement.netPayout,
      });
    } catch {
      /* realtime is best-effort */
    }
    return { success: true, status: settlement.status, providerTransfer: 'external' };
  }

  // ---- marketplace report (H1) --------------------------------------------

  /** Aggregate marketplace health for the admin dashboard. */
  async marketplaceReport(user: AuthUser) {
    const sellerScope: Record<string, any> = this.isPlatform(user) ? {} : { ownerCompanyId: user.companyId };
    const [sellersByType, sellersByStatus, ledgerAgg, settlementRows, openDisputes, bookingCount] = await Promise.all([
      this.sellers.aggregate([{ $match: sellerScope }, { $group: { _id: '$type', count: { $sum: 1 } } }]),
      this.sellers.aggregate([{ $match: sellerScope }, { $group: { _id: '$status', count: { $sum: 1 } } }]),
      this.ledger.aggregate([
        { $match: sellerScope },
        { $group: { _id: { type: '$type', direction: '$direction' }, amount: { $sum: '$amount' } } },
      ]),
      this.settlements.find({ sellerId: { $exists: true }, ...(this.isPlatform(user) ? {} : { companyId: user.companyId }) }).lean(),
      this.disputes.countDocuments({ ...sellerScope, status: { $nin: ['resolved', 'closed'] } }),
      this.bookings.countDocuments({ marketplace: true, ...(this.isPlatform(user) ? {} : { companyId: user.companyId }) }),
    ]);

    const sum = (type: string, direction: string) =>
      round2(ledgerAgg.find((r: any) => r._id.type === type && r._id.direction === direction)?.amount ?? 0);
    const gmv = sum('rental', 'credit');
    const commission = sum('commission', 'debit');
    const taxCollected = sum('tax', 'credit');
    const credits = round2(ledgerAgg.filter((r: any) => r._id.direction === 'credit').reduce((s: number, r: any) => s + r.amount, 0));
    const debits = round2(ledgerAgg.filter((r: any) => r._id.direction === 'debit').reduce((s: number, r: any) => s + r.amount, 0));
    const pending = settlementRows.filter((s: any) => s.status === 'pending' || s.status === 'approved');

    return {
      generatedAt: new Date().toISOString(),
      sellersByType: Object.fromEntries(sellersByType.map((r: any) => [r._id, r.count])),
      sellersByStatus: Object.fromEntries(sellersByStatus.map((r: any) => [r._id, r.count])),
      gmv,
      commission,
      takeRatePct: gmv > 0 ? round2((commission / gmv) * 100) : 0,
      taxCollected,
      sellerPayable: round2(credits - debits),
      settlements: {
        count: settlementRows.length,
        netTotal: round2(settlementRows.reduce((s: number, r: any) => s + Number(r.netPayout || 0), 0)),
        pendingCount: pending.length,
        pendingAmount: round2(pending.reduce((s: number, r: any) => s + Number(r.netPayout || 0), 0)),
        processedCount: settlementRows.filter((s: any) => s.status === 'processed').length,
      },
      marketplaceBookings: bookingCount,
      openDisputes,
    };
  }

  // ---- reconciliation ------------------------------------------------------
  async reconciliation(user: AuthUser) {
    const match: Record<string, any> = {};
    if (!this.isPlatform(user)) match.ownerCompanyId = user.companyId;
    const ledgerRows: any[] = await this.ledger.aggregate([
      { $match: match },
      { $group: { _id: { sellerId: '$sellerId', direction: '$direction' }, amount: { $sum: '$amount' } } },
    ]);
    const settlementFilter: Record<string, any> = { sellerId: { $exists: true } };
    if (!this.isPlatform(user)) settlementFilter.companyId = user.companyId;
    const settlementRows: any[] = await this.settlements.find(settlementFilter).lean();

    const sellers = new Set<string>([...ledgerRows.map((r) => r._id.sellerId), ...settlementRows.map((r) => r.sellerId)]);
    const rows = [...sellers].map((sellerId) => {
      const credit = ledgerRows.find((r) => r._id.sellerId === sellerId && r._id.direction === 'credit')?.amount ?? 0;
      const debit = ledgerRows.find((r) => r._id.sellerId === sellerId && r._id.direction === 'debit')?.amount ?? 0;
      const ledgerNet = round2(credit - debit);
      const settledNet = round2(
        settlementRows.filter((s) => s.sellerId === sellerId && ['approved', 'processed'].includes(String(s.status)))
          .reduce((sum, s) => sum + Number(s.netPayout || 0), 0),
      );
      return { sellerId, ledgerNet, settledNet, difference: round2(ledgerNet - settledNet), ok: Math.abs(ledgerNet - settledNet) < 0.01 };
    });
    return { generatedAt: new Date().toISOString(), rows, exceptions: rows.filter((r) => !r.ok).length };
  }

  // ---- commission rules ----------------------------------------------------

  async listCommissionRules(user: AuthUser) {
    const filter: Record<string, any> = this.isPlatform(user) ? {} : { ownerCompanyId: user.companyId };
    return this.rules.find(filter).sort({ createdAt: -1 }).limit(200).lean();
  }

  async createCommissionRule(actor: AuthUser, dto: Record<string, any>) {
    const type = ['percent', 'flat', 'tiered'].includes(String(dto.type)) ? String(dto.type) : 'percent';
    const value = Number(dto.value);
    if (!Number.isFinite(value) || value < 0) throw new BadRequestException('value must be a non-negative number');
    if (type === 'percent' && value > 100) throw new BadRequestException('A percent rule cannot exceed 100');
    const rule = await this.rules.create({
      ruleId: `cr_${Date.now().toString(36)}`,
      ownerCompanyId: this.isPlatform(actor) ? String(dto.ownerCompanyId || actor.companyId) : actor.companyId,
      sellerId: dto.sellerId || undefined,
      tenantId: dto.tenantId || undefined,
      categoryCode: dto.categoryCode || undefined,
      type,
      value,
      active: dto.active !== false,
      createdBy: actor.sub,
    });
    await this.audit.write({
      companyId: actor.companyId,
      actorId: actor.sub,
      action: 'marketplace.commission-rule.create',
      entity: 'marketplace.commission-rule',
      entityId: String((rule as any)._id),
      after: { type, value, sellerId: dto.sellerId },
    });
    return rule;
  }

  async updateCommissionRule(actor: AuthUser, id: string, dto: Record<string, any>) {
    const rule: any = await this.rules.findById(id);
    if (!rule) throw new NotFoundException('Commission rule not found');
    if (!this.isPlatform(actor) && String(rule.ownerCompanyId) !== String(actor.companyId)) {
      throw new NotFoundException('Commission rule not found');
    }
    if (dto.value !== undefined) {
      const value = Number(dto.value);
      if (!Number.isFinite(value) || value < 0) throw new BadRequestException('value must be a non-negative number');
      if (rule.type === 'percent' && value > 100) throw new BadRequestException('A percent rule cannot exceed 100');
      rule.value = value;
    }
    if (dto.active !== undefined) rule.active = Boolean(dto.active);
    await rule.save();
    return rule;
  }
}
