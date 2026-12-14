import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { RewardAccount, RewardAccountDocument } from './schemas/reward-account.schema';
import { RewardTxn, RewardTxnDocument } from './schemas/reward-txn.schema';
import { RewardConfig, RewardConfigDocument } from './schemas/reward-config.schema';
import { Referral, ReferralDocument } from './schemas/referral.schema';
import { ReferralConfig, ReferralConfigDocument } from './schemas/referral-config.schema';
import { Booking, BookingDocument } from '../bookings/schemas/booking.schema';
import { Customer, CustomerDocument } from '../crm/schemas/customer.schema';
import { AdjustPointsDto, ApplyReferralDto, EarnPointsDto, RedeemPointsDto } from './dto/rewards.dto';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { applyBranchFence, assertBranchAccess, assertSameCompany } from '../common/utils/scope.util';
import { EventsService } from '../events/events.service';
import { AuditLogService } from '../common/audit/audit-log.service';

@Injectable()
export class RewardsService {
  constructor(
    @InjectModel(RewardAccount.name) private accounts: Model<RewardAccountDocument>,
    @InjectModel(RewardTxn.name) private txns: Model<RewardTxnDocument>,
    @InjectModel(RewardConfig.name) private configs: Model<RewardConfigDocument>,
    @InjectModel(Referral.name) private referrals: Model<ReferralDocument>,
    @InjectModel(ReferralConfig.name) private refConfigs: Model<ReferralConfigDocument>,
    @InjectModel(Booking.name) private bookings: Model<BookingDocument>,
    @InjectModel(Customer.name) private customers: Model<CustomerDocument>,
    private events: EventsService,
    private auditLog: AuditLogService,
  ) {}

  private async account(companyId: string, customerId: string) {
    let acc: any = await this.accounts.findOne({ companyId, customerId });
    if (!acc) acc = await this.accounts.create({ companyId, customerId });
    return acc;
  }

  private async config(companyId: string): Promise<any> {
    let c: any = await this.configs.findOne({ companyId }).lean();
    if (!c) {
      c = (await this.configs.create({ companyId })).toObject();
    }
    return c;
  }

  private async refConfig(companyId: string): Promise<any> {
    let c: any = await this.refConfigs.findOne({ companyId }).lean();
    if (!c) c = (await this.refConfigs.create({ companyId })).toObject();
    return c;
  }

  /** Ledger is source of truth: recompute balance from txns. */
  async balance(companyId: string, customerId: string) {
    const acc = await this.account(companyId, customerId);
    const agg: any[] = await this.txns.aggregate([
      { $match: { companyId, customerId } },
      { $group: { _id: null, balance: { $sum: '$points' }, earned: { $sum: { $cond: [{ $gt: ['$points', 0] }, '$points', 0] } }, redeemed: { $sum: { $cond: [{ $lt: ['$points', 0] }, { $abs: '$points' }, 0] } } } },
    ]);
    const computed = agg[0]?.balance ?? 0;
    if (acc.currentBalance !== computed) {
      acc.currentBalance = computed;
      acc.lifetimeEarned = agg[0]?.earned ?? 0;
      acc.lifetimeRedeemed = agg[0]?.redeemed ?? 0;
      await acc.save();
    }
    const txns = await this.txns.find({ companyId, customerId }).sort({ createdAt: -1 }).limit(50).lean();
    return { customerId, currentBalance: computed, lifetimeEarned: acc.lifetimeEarned, lifetimeRedeemed: acc.lifetimeRedeemed, recent: txns };
  }

  private async mutate(companyId: string, customerId: string, type: string, points: number, opts: any = {}) {
    if (opts.idempotencyKey) {
      const existing = await this.txns.findOne({ companyId, idempotencyKey: opts.idempotencyKey }).lean();
      if (existing) return existing;
    }
    const acc = await this.account(companyId, customerId);
    const after = acc.currentBalance + points;
    if (after < 0) throw new BadRequestException('Insufficient reward balance');
    let branchId = opts.branchId;
    if (!branchId) {
      const customer: any = await this.customers.findOne({ companyId, _id: customerId }).select('branchId').lean();
      branchId = customer?.branchId;
    }
    const txn = await this.txns.create({
      companyId, branchId, customerId, type, points, balanceAfter: after,
      bookingId: opts.bookingId, referralId: opts.referralId,
      expiresAt: opts.expiresAt, description: opts.description,
      actor: opts.actor, idempotencyKey: opts.idempotencyKey,
    });
    acc.currentBalance = after;
    if (points > 0) acc.lifetimeEarned += points;
    else acc.lifetimeRedeemed += Math.abs(points);
    await acc.save();
    return txn;
  }

  // ---- Earn (completed ride / paid booking; validated before save) ----
  async earn(user: AuthUser, dto: EarnPointsDto) {
    const cfg = await this.config(user.companyId);
    if (dto.amount < (cfg.minimumBooking ?? 0)) {
      throw new BadRequestException(`Minimum booking ${cfg.minimumBooking} for rewards`);
    }
    // Phase 3: validate-before-save — booking must exist, belong to company,
    // be Completed, and belong to the earning customer.
    if (dto.bookingId) {
      const b: any = await this.bookings.findById(dto.bookingId).lean();
      if (!b) throw new NotFoundException('Booking not found');
      assertSameCompany(user, b.companyId);
      if (b.status !== 'Completed') throw new BadRequestException('Rewards earn requires a Completed booking');
      if (dto.customerId && b.customerId && String(b.customerId) !== String(dto.customerId)) {
        throw new BadRequestException('Booking customer mismatch');
      }
    }
    const points = Math.floor(dto.amount / (cfg.spendRequired || 100)) * (cfg.pointsEarned || 10);
    if (points <= 0) throw new BadRequestException('Amount too low to earn points');
    const expiryDays = cfg.expiryDays ?? 365;
    const txn = await this.mutate(user.companyId, dto.customerId, 'ride_earned', points, {
      bookingId: dto.bookingId,
      branchId: dto.bookingId
        ? (await this.bookings.findById(dto.bookingId).select('branchId').lean() as any)?.branchId
        : undefined,
      expiresAt: new Date(Date.now() + expiryDays * 86400000),
      description: `Earned on booking spend ${dto.amount}`,
      actor: user.sub,
      idempotencyKey: dto.idempotencyKey ?? (dto.bookingId ? `earn:${dto.bookingId}` : undefined),
    });
    this.events.publish('reward.earned', user.companyId, {
      customerId: dto.customerId, points, bookingId: dto.bookingId,
    });
    return txn;
  }

  // ---- Redeem (validated: balance, max %, idempotent) ----
  async previewRedeem(companyId: string, points: number, bookingTotal: number) {
    const cfg = await this.config(companyId);
    if (!Number.isFinite(points) || points <= 0 || points % (cfg.redemptionUnit ?? 1) !== 0) {
      throw new BadRequestException(`Points must be a positive multiple of ${cfg.redemptionUnit ?? 1}`);
    }
    const value = points * (cfg.valuePerUnit ?? 0.5);
    const maxPct = cfg.maxRedemptionPct ?? 30;
    const maxValue = (bookingTotal * maxPct) / 100;
    if (value - maxValue > 0.009) {
      throw new BadRequestException(`Redemption capped at ${maxPct}% of booking (${maxValue})`);
    }
    return {
      points,
      value,
      maxPercent: maxPct,
      maxValue,
      maxPoints: Math.floor(maxValue / (cfg.valuePerUnit ?? 0.5)),
      valuePerUnit: cfg.valuePerUnit ?? 0.5,
    };
  }

  async redeem(user: AuthUser, dto: RedeemPointsDto) {
    const cfg = await this.config(user.companyId);
    if (dto.points <= 0 || dto.points % (cfg.redemptionUnit ?? 1) !== 0) {
      throw new BadRequestException(`Points must be a multiple of ${cfg.redemptionUnit ?? 1}`);
    }
    const value = dto.points * (cfg.valuePerUnit ?? 0.5);
    const maxPct = cfg.maxRedemptionPct ?? 30;
    if (value - (dto.bookingTotal * maxPct) / 100 > 0.009) {
      throw new BadRequestException(`Redemption capped at ${maxPct}% of booking (${(dto.bookingTotal * maxPct) / 100})`);
    }
    const txn: any = await this.mutate(user.companyId, dto.customerId, 'redeemed', -dto.points, {
      bookingId: dto.bookingId,
      branchId: dto.bookingId
        ? (await this.bookings.findById(dto.bookingId).select('branchId').lean() as any)?.branchId
        : undefined,
      description: `Redeemed ${dto.points} pts = ${value} off booking`,
      actor: user.sub,
      idempotencyKey: dto.idempotencyKey,
    });
    // redemption snapshot for booking
    return { ...txn.toObject(), value, bookingTotal: dto.bookingTotal, finalTotal: dto.bookingTotal - value };
  }

  async reverseForRefund(companyId: string, bookingId: string, actor?: string) {
    const cfg = await this.config(companyId);
    if (!cfg.reverseOnRefund) return { reversed: false };
    // Phase 3: reverse ALL txn types tied to the booking — earned (negative
    // reversal) and redeemed (re-credit spent points back to the customer).
    const earned = await this.txns.find({ companyId, bookingId, points: { $gt: 0 } }).lean();
    const redeemed = await this.txns.find({ companyId, bookingId, type: 'redeemed', points: { $lt: 0 } }).lean();
    let reversed = 0;
    let recredited = 0;
    for (const e of earned as any[]) {
      const already = await this.txns.findOne({ companyId, bookingId, type: 'reversal', description: `reversal:${e._id}` }).lean();
      if (already) continue;
      await this.mutate(companyId, e.customerId, 'reversal', -e.points, {
        bookingId, description: `reversal:${e._id}`, actor,
      });
      reversed += e.points;
    }
    for (const r of redeemed as any[]) {
      const already = await this.txns.findOne({ companyId, bookingId, type: 'refund_recredit', description: `recredit:${r._id}` }).lean();
      if (already) continue;
      await this.mutate(companyId, r.customerId, 'refund_recredit', Math.abs(r.points), {
        bookingId, description: `recredit:${r._id}`, actor,
      });
      recredited += Math.abs(r.points);
    }
    // Reverse referral rewards tied to this booking (via qualifyingBookingId) + mark Rejected
    const refs: any[] = await this.referrals.find({ companyId, qualifyingBookingId: bookingId }).lean();
    for (const ref of refs) {
      const refTxns: any[] = await this.txns.find({ companyId, referralId: String(ref._id) }).lean();
      for (const t of refTxns) {
        const done = await this.txns.findOne({ companyId, type: 'reversal', description: `reversal:${t._id}` }).lean();
        if (done) continue;
        try {
          await this.mutate(companyId, t.customerId, 'reversal', -t.points, {
            bookingId, referralId: String(ref._id), description: `reversal:${t._id}`, actor,
          });
          reversed += t.points;
        } catch { /* insufficient balance: skip */ }
      }
      await this.referrals.updateOne({ _id: ref._id }, { $set: { status: 'Rejected' } });
    }
    return { reversed: true, points: reversed, recredited };
  }

  async adjust(user: AuthUser, dto: AdjustPointsDto) {
    const txn = await this.mutate(user.companyId, dto.customerId, 'manual_adjustment', dto.points, {
      description: dto.description ?? 'Manual adjustment',
      actor: user.sub,
      branchId: !user.allBranches ? user.branchIds?.[0] : undefined,
    });
    await this.auditLog.write({ companyId: user.companyId, actorId: user.sub, action: 'rewards.adjust', entity: 'reward', entityId: dto.customerId, after: { points: dto.points, description: dto.description } });
    return txn;
  }

  async expirePoints(companyId: string) {
    const now = new Date();
    const expiring = await this.txns.find({
      companyId, points: { $gt: 0 }, expiresAt: { $lte: now },
    }).lean();
    // net unexpired-positive per customer already handled by mutate guard;
    // mark expiry adjustments for positive txns not yet expired-out
    let count = 0;
    for (const t of expiring as any[]) {
      const done = await this.txns.findOne({ companyId, type: 'expired', description: `expired:${t._id}` }).lean();
      if (done) continue;
      try {
        await this.mutate(companyId, t.customerId, 'expired', -t.points, { description: `expired:${t._id}` });
        count++;
      } catch { /* insufficient balance: skip */ }
    }
    return { expired: count };
  }

  // Phase 3: whitelist — only known numeric/boolean/date config fields can change.
  private readonly REWARD_CONFIG_FIELDS = [
    'spendRequired', 'pointsEarned', 'minimumBooking', 'redemptionUnit',
    'valuePerUnit', 'maxRedemptionPct', 'expiryDays', 'reverseOnRefund',
  ];
  private readonly REFERRAL_CONFIG_FIELDS = [
    'referrerPoints', 'referredPoints', 'minimumBooking', 'qualifyingStatus',
    'campaignFrom', 'campaignTo', 'maxPerReferrer',
  ];

  async updateRewardConfig(companyId: string, patch: any, actorId?: string) {
    const safe: Record<string, any> = {};
    for (const k of this.REWARD_CONFIG_FIELDS) if (patch[k] !== undefined) safe[k] = patch[k];
    const updated = await this.configs.findOneAndUpdate({ companyId }, { $set: safe }, { upsert: true, new: true });
    await this.auditLog.write({ companyId, actorId, action: 'reward.config_updated', entity: 'reward_config', after: safe });
    return updated;
  }

  async updateReferralConfig(companyId: string, patch: any, actorId?: string) {
    const safe: Record<string, any> = {};
    for (const k of this.REFERRAL_CONFIG_FIELDS) if (patch[k] !== undefined) safe[k] = patch[k];
    const updated = await this.refConfigs.findOneAndUpdate({ companyId }, { $set: safe }, { upsert: true, new: true });
    await this.auditLog.write({ companyId, actorId, action: 'referral.config_updated', entity: 'referral_config', after: safe });
    return updated;
  }

  // ---- Referrals ----
  async applyReferral(companyId: string, dto: ApplyReferralDto, actor?: string) {
    const cfg = await this.refConfig(companyId);
    const now = new Date();
    if (cfg.campaignFrom && now < new Date(cfg.campaignFrom)) throw new BadRequestException('Campaign not started');
    if (cfg.campaignTo && now > new Date(cfg.campaignTo)) throw new BadRequestException('Campaign ended');
    // Validate-before-save: code + referred customer must exist
    if (!dto.code?.trim() || !dto.referredCustomerId?.trim()) {
      throw new BadRequestException('Referral code and referredCustomerId are required');
    }
    // Phase 3: resolve referral code -> real customer; block self-referral.
    const referrer: any = await this.customers.findOne({ companyId, referralCode: dto.code }).lean();
    if (!referrer) throw new BadRequestException('Invalid referral code');
    let referredDoc: any = null;
    if (/^[0-9a-fA-F]{24}$/.test(dto.referredCustomerId)) {
      referredDoc = await this.customers.findOne({ companyId, _id: dto.referredCustomerId as any }).lean();
    }
    if (!referredDoc) {
      referredDoc = await this.customers.findOne({ companyId, customerNumber: dto.referredCustomerId }).lean();
    }
    if (!referredDoc) throw new BadRequestException('Referred customer not found');
    if (String(referrer._id) === String(referredDoc._id) || String(referrer._id) === String(dto.referredCustomerId) || referrer.customerNumber === dto.referredCustomerId) {
      throw new BadRequestException('Self-referral is not allowed');
    }
    const existing = await this.referrals.findOne({ companyId, code: dto.code, referredCustomerId: dto.referredCustomerId }).lean();
    if (existing) throw new BadRequestException('Referral already applied');
    if (cfg.maxPerReferrer) {
      const count = await this.referrals.countDocuments({ companyId, code: dto.code, status: { $ne: 'Rejected' } });
      if (count >= cfg.maxPerReferrer) throw new BadRequestException('Referrer limit reached');
    }
    return this.referrals.create({
      companyId, branchId: referrer.branchId, referrerCustomerId: String(referrer._id), code: dto.code,
      referredCustomerId: dto.referredCustomerId, status: 'SignedUp',
      meta: { appliedBy: actor },
    });
  }

  async advanceReferral(user: AuthUser, id: string, to: string, bookingId?: string) {
    const allowed: Record<string, string[]> = {
      Created: ['SignedUp', 'Rejected'],
      SignedUp: ['QualifyingBooking', 'Rejected', 'Expired'],
      QualifyingBooking: ['Paid', 'Rejected'],
      Paid: ['RideCompleted', 'Rejected'],
      RideCompleted: ['Rewarded', 'Rejected'],
      Rewarded: [], Expired: [], Rejected: [],
    };
    const r: any = await this.referrals.findById(id);
    if (!r) throw new NotFoundException('Referral not found');
    assertSameCompany(user, r.companyId);
    if (!(allowed[r.status] ?? []).includes(to)) {
      throw new BadRequestException(`Invalid referral transition ${r.status} -> ${to}`);
    }
    r.status = to;
    if (bookingId) r.qualifyingBookingId = bookingId;
    await r.save();

    // Rewards released ONLY at RideCompleted -> Rewarded (never on lead creation)
    if (to === 'Rewarded') {
      const cfg = await this.refConfig(r.companyId);
      const booking: any = r.qualifyingBookingId ? await this.bookings.findById(r.qualifyingBookingId).lean() : null;
      // Phase 3: qualifying booking must exist, belong to company, and be Completed.
      if (!booking) throw new BadRequestException('Qualifying booking is required for referral reward');
      assertSameCompany(user, booking.companyId);
      if (booking.status !== 'Completed') throw new BadRequestException('Referral reward requires a Completed booking');
      if (booking && (booking.total ?? booking.pricingSnapshot?.total ?? 0) < (cfg.minimumBooking ?? 0)) {
        throw new BadRequestException('Booking below referral minimum');
      }
      const referrerId = r.referrerCustomerId.startsWith('code:') ? undefined : r.referrerCustomerId;
      const out: any = { ...r.toObject() };
      if (referrerId && (cfg.referrerPoints ?? 0) > 0) {
        out.referrerTxn = await this.mutate(r.companyId, referrerId, 'referral_earned', cfg.referrerPoints, {
          referralId: String(r._id), description: `Referral reward for ${r.referredCustomerId}`, actor: user.sub,
          idempotencyKey: `ref:${r._id}:referrer`,
        });
      }
      if (r.referredCustomerId && (cfg.referredPoints ?? 0) > 0) {
        out.referredTxn = await this.mutate(r.companyId, r.referredCustomerId, 'referral_earned', cfg.referredPoints, {
          referralId: String(r._id), description: 'Referred customer bonus', actor: user.sub,
          idempotencyKey: `ref:${r._id}:referred`,
        });
      }
      this.events.publish('referral.rewarded', r.companyId, {
        referralId: String(r._id), code: r.code,
      });
      return out;
    }
    return r;
  }

  listReferrals(user: AuthUser, q: any) {
    const companyId = user.companyId;
    const filter: any = { companyId };
    if (q.branchId && q.branchId !== 'all') {
      assertBranchAccess(user, q.branchId);
      filter.branchId = q.branchId;
    } else {
      applyBranchFence(filter, user);
    }
    if (q.status) filter.status = q.status;
    if (q.code) filter.code = q.code;
    return this.referrals.find(filter).sort({ createdAt: -1 }).limit(100).lean();
  }
}
