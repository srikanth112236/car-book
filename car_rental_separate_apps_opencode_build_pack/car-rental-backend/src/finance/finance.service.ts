import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Payment, PaymentDocument } from './schemas/payment.schema';
import { Invoice, InvoiceDocument } from './schemas/invoice.schema';
import { Discount, DiscountDocument } from './schemas/discount.schema';
import { Offer, OfferDocument } from './schemas/offer.schema';
import { FinanceAudit, FinanceAuditDocument } from './schemas/finance-audit.schema';
import { Booking, BookingDocument } from '../bookings/schemas/booking.schema';
import { Referral, ReferralDocument } from '../rewards/schemas/referral.schema';
import { RewardTxn, RewardTxnDocument } from '../rewards/schemas/reward-txn.schema';
import { CreateDiscountDto, CreateOfferDto, CreatePaymentDto, ValidateCouponDto } from './dto/finance.dto';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { assertSameCompany, toPaged } from '../common/utils/scope.util';
import { CounterService } from '../common/utils/counter.service';
import { withTransaction } from '../common/utils/transaction.util';
import { EventsService } from '../events/events.service';
import { AuditLogService } from '../common/audit/audit-log.service';
import { round2 } from '../common/utils/money.util';

@Injectable()
export class FinanceService {
  constructor(
    @InjectModel(Payment.name) private payments: Model<PaymentDocument>,
    @InjectModel(Invoice.name) private invoices: Model<InvoiceDocument>,
    @InjectModel(Discount.name) private discounts: Model<DiscountDocument>,
    @InjectModel(Offer.name) private offers: Model<OfferDocument>,
    @InjectModel(FinanceAudit.name) private audits: Model<FinanceAuditDocument>,
    @InjectModel(Booking.name) private bookings: Model<BookingDocument>,
    @InjectModel(Referral.name) private referrals: Model<ReferralDocument>,
    @InjectModel(RewardTxn.name) private rewardTxns: Model<RewardTxnDocument>,
    private counters: CounterService,
    private events: EventsService,
    private auditLog: AuditLogService,
  ) {}

  private audit(companyId: string, action: string, entityId?: string, entityType?: string, detail?: any, actor?: string) {
    return this.audits.create({ companyId, action, entityId, entityType, detail, actor });
  }

  // ---- Payments (server owns amounts; idempotent, transactional) ----
  async recordPayment(user: AuthUser, dto: CreatePaymentDto) {
    // Phase 3: server clamps amount; UUID idempotency expected from client.
    const amount = Math.round(Number(dto.amount) * 100) / 100;
    if (!Number.isFinite(amount) || amount <= 0) throw new BadRequestException('Amount must be positive');
    if (!dto.bookingId) throw new BadRequestException('bookingId is required');
    const idempotencyKey = (dto.idempotencyKey || '').trim();
    // idempotency: same key returns original (unique {companyId,idempotencyKey})
    if (idempotencyKey) {
      const existing = await this.payments
        .findOne({ companyId: user.companyId, idempotencyKey })
        .lean();
      if (existing) return existing;
    }

    return withTransaction(this.payments.db, async (session) => {
      const query = this.bookings.findById(dto.bookingId);
      const booking: any = session ? await query.session(session) : await query;
      if (!booking) throw new NotFoundException('Booking not found');
      assertSameCompany(user, booking.companyId);
      const total = Number(booking.pricingSnapshot?.total ?? 0);
      const paid = Number(booking.paymentSummary?.paid ?? 0);
      const balance = Math.max(0, Math.round((total - paid) * 100) / 100);
      if (amount - balance > 0.009) {
        throw new BadRequestException(`Amount exceeds balance (${balance})`);
      }
      // Coupon: validate per-customer usage before applying discount credit.
      if ((dto as any).couponCode && dto.customerId) {
        await this.assertCouponUsable(user.companyId, String((dto as any).couponCode), String(dto.customerId), total);
      }

      const paymentNumber = await this.counters.next(`payment:${user.companyId}`, 'PAY-', 6);
      let payment: any;
      try {
        [payment] = await this.payments.create([{
          paymentNumber,
          companyId: user.companyId,
          branchId: dto.branchId ?? booking?.branchId,
          bookingId: dto.bookingId,
          customerId: dto.customerId ?? booking?.customerId,
          amount,
          currency: 'INR',
          method: dto.method,
          provider: dto.provider,
          providerReference: dto.providerReference,
          status: 'Paid',
          paidAt: new Date(),
          notes: dto.notes,
          proofUrl: dto.proofUrl,
          receiptUrl: dto.receiptUrl || dto.proofUrl,
          createdBy: user.sub,
          idempotencyKey: idempotencyKey || undefined,
          couponCode: (dto as any).couponCode ? String((dto as any).couponCode).toUpperCase() : undefined,
        }], session ? { session } : {});
      } catch (e: any) {
        if (e?.code === 11000) {
          const dup = await this.payments.findOne({ companyId: user.companyId, idempotencyKey }).lean();
          if (dup) return dup;
        }
        throw e;
      }

      // Atomic paid/balance update inside the same transaction.
      const newPaid = Math.round((paid + payment.amount) * 100) / 100;
      const newBalance = Math.max(0, Math.round((total - newPaid) * 100) / 100);
      booking.paymentSummary = { paid: newPaid, balance: newBalance };
      if (newBalance === 0 && (booking.status === 'Ride Started' || booking.status === 'Ride In Progress')) {
        booking.status = 'Completed';
        booking.completedAt = new Date();
      }
      if (session) {
        await booking.save({ session });
      } else {
        await booking.save();
      }
      if ((dto as any).couponCode && payment.customerId) {
        await this.markCouponUsed(user.companyId, String((dto as any).couponCode), String(payment.customerId), session);
      }

      await this.audit(user.companyId, 'payment.recorded', String(payment._id), 'payment',
        { paymentNumber, amount: payment.amount, bookingId: dto.bookingId }, user.sub);
      await this.auditLog.write({ companyId: user.companyId, actorId: user.sub, action: 'payment.recorded', entity: 'payment', entityId: String(payment._id), after: { paymentNumber, amount: payment.amount, bookingId: dto.bookingId } });
      this.events.publish('payment.received', user.companyId, {
        paymentId: String(payment._id), paymentNumber, amount: payment.amount,
        bookingId: dto.bookingId, summary: `Payment ${paymentNumber} received (${payment.amount})`,
      }, idempotencyKey ? `payment:${idempotencyKey}` : undefined);

      return payment;
    });
  }

  listPayments(user: AuthUser, q: any) {
    const page = parseInt(q.page ?? '1', 10) || 1;
    const limit = Math.min(parseInt(q.limit ?? '20', 10) || 20, 100);
    const filter: any = { companyId: user.companyId };
    if (q.bookingId) filter.bookingId = q.bookingId;
    if (q.customerId) filter.customerId = q.customerId;
    if (q.status) filter.status = q.status;
    if (q.branchId && q.branchId !== 'all') filter.branchId = q.branchId;
    return Promise.all([
      this.payments.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      this.payments.countDocuments(filter),
    ]).then(([items, total]) => toPaged(items, total, page, limit));
  }

  async getPayment(user: AuthUser, id: string) {
    const p: any = await this.payments.findOne({ _id: id, companyId: user.companyId }).lean();
    if (!p) throw new NotFoundException('Payment not found');
    return p;
  }

  async getInvoice(user: AuthUser, id: string) {
    const inv: any = await this.invoices.findOne({ _id: id, companyId: user.companyId }).lean();
    if (!inv) throw new NotFoundException('Invoice not found');
    return inv;
  }

  async refundPayment(user: AuthUser, id: string, amount?: number, reason?: string, idempotencyKey?: string) {
    // Refund requires payments.refund (enforced at controller)
    // Phase 3: refund idempotency key REQUIRED, transactional.
    const rKey = (idempotencyKey || '').trim();
    if (!rKey) throw new BadRequestException('idempotencyKey is required for refunds');
    const dup = await this.payments.findOne({ companyId: user.companyId, idempotencyKey: rKey }).lean();
    if (dup) return dup;
    return withTransaction(this.payments.db, async (session) => {
      const query = this.payments.findById(id);
      const p: any = session ? await query.session(session) : await query;
      if (!p) throw new NotFoundException('Payment not found');
      assertSameCompany(user, p.companyId);
      if (!['Paid', 'Partially Refunded'].includes(p.status)) {
        throw new BadRequestException(`Cannot refund payment in status ${p.status}`);
      }
      const refundAmt = Math.round(Number(amount ?? p.amount) * 100) / 100;
      if (!Number.isFinite(refundAmt) || refundAmt <= 0 || refundAmt - p.amount > 0.009) {
        throw new BadRequestException('Invalid refund amount');
      }
      const fully = Math.abs(refundAmt - p.amount) < 0.009;
      p.status = fully ? 'Refunded' : 'Partially Refunded';
      // Append-only audit array (push, never overwrite)
      const auditEntry = { kind: 'refund', amount: refundAmt, reason, at: new Date(), by: user.sub, idempotencyKey: rKey };
      p.audit = [...(Array.isArray(p.audit) ? p.audit : p.audit ? [p.audit] : []), auditEntry];
      p.idempotencyKey = p.idempotencyKey ?? undefined;
      if (session) {
        await p.save({ session });
      } else {
        await p.save();
      }
      // Record the refund as its own idempotent ledger entry.
      const refundNumber = await this.counters.next(`payment:${user.companyId}`, 'PAY-', 6);
      let refundDoc: any = null;
      try {
        [refundDoc] = await this.payments.create([{
          paymentNumber: refundNumber,
          companyId: user.companyId,
          branchId: p.branchId,
          bookingId: p.bookingId,
          customerId: p.customerId,
          amount: -refundAmt,
          currency: 'INR',
          method: p.method,
          provider: p.provider,
          providerReference: p.providerReference,
          status: 'Refunded',
          paidAt: new Date(),
          notes: reason ?? `Refund of ${p.paymentNumber}`,
          createdBy: user.sub,
          idempotencyKey: rKey,
        }], session ? { session } : {});
      } catch (e: any) {
        if (e?.code === 11000) {
          const existing = await this.payments.findOne({ companyId: user.companyId, idempotencyKey: rKey }).lean();
          if (existing) return existing;
        }
        throw e;
      }

      if (p.bookingId) {
        const bQuery = this.bookings.findById(p.bookingId);
        const booking: any = session ? await bQuery.session(session) : await bQuery;
        if (booking) {
          const paid = Math.max(0, round2((booking.paymentSummary?.paid ?? 0) - refundAmt));
          const total = booking.pricingSnapshot?.total ?? paid;
          booking.paymentSummary = { paid, balance: Math.max(0, round2(total - paid)) };
          if (fully) booking.status = 'Refunded';
          if (session) {
            await booking.save({ session });
          } else {
            await booking.save();
          }
        }
      }
      // Reverse referral + promo on refund
      try {
        if (p.bookingId) {
          const refQuery = this.referrals.find({ companyId: user.companyId, qualifyingBookingId: p.bookingId });
          const refs: any[] = session ? await refQuery.session(session) : await refQuery;
          for (const ref of refs) {
            const txnQuery = this.rewardTxns.find({ companyId: user.companyId, referralId: String(ref._id) });
            const txns: any[] = session ? await txnQuery.session(session) : await txnQuery;
            for (const t of txns) {
              const alrQuery = this.rewardTxns.findOne({ companyId: user.companyId, description: `reversal:${t._id}` });
              const already = session ? await alrQuery.session(session) : await alrQuery;
              if (!already) {
                await this.rewardTxns.create([{
                  companyId: user.companyId, customerId: t.customerId, type: 'reversal',
                  points: -t.points, balanceAfter: 0, bookingId: p.bookingId,
                  referralId: String(ref._id), description: `reversal:${t._id}`, actor: user.sub,
                }], session ? { session } : {});
              }
            }
            ref.status = 'Rejected';
            if (session) {
              await ref.save({ session });
            } else {
              await ref.save();
            }
          }
        }
        // Reverse promo usage
        const coupon = (p as any).couponCode || (refundDoc as any)?.couponCode;
        const custId = (p as any).customerId;
        if (coupon && custId) {
          await this.discounts.updateOne(
            { companyId: user.companyId, code: String(coupon).toUpperCase() },
            { $inc: { usedCount: -1 } },
            session ? { session } : {},
          );
        }
      } catch { /* reversal best-effort inside txn */ }
      await this.audit(user.companyId, 'payment.refunded', String(p._id), 'payment',
        { amount: refundAmt, reason }, user.sub);
      await this.auditLog.write({ companyId: user.companyId, actorId: user.sub, action: 'payment.refunded', entity: 'payment', entityId: String(p._id), after: { amount: refundAmt, reason } });
      return refundDoc ?? p;
    });
  }

  // ---- Invoices (immutable snapshots, idempotent per booking, unique {companyId,bookingId}) ----
  async generateInvoice(user: AuthUser, bookingId: string) {
    const booking: any = await this.bookings.findById(bookingId);
    if (!booking) throw new NotFoundException('Booking not found');
    assertSameCompany(user, booking.companyId);

    const existing = await this.invoices.findOne({ companyId: user.companyId, bookingId }).lean();
    if (existing) return existing;

    const snap = booking.pricingSnapshot ?? {};
    const paid = round2(booking.paymentSummary?.paid ?? 0);
    const total = round2(snap.total ?? 0);
    const tax = round2(snap.tax ?? 0);
    const isInterstate = Boolean(snap.isInterstate);
    const cgst = isInterstate ? 0 : round2(tax / 2);
    const sgst = isInterstate ? 0 : round2(tax / 2);
    const igst = isInterstate ? round2(tax) : 0;

    const invoiceNumber = await this.counters.next(`invoice:${user.companyId}`, 'INV-', 6);
    // Upsert on unique {companyId, bookingId} to survive races.
    try {
    const invoice = await this.invoices.create({
      invoiceNumber,
      companyId: user.companyId,
      bookingId,
      customerId: booking.customerId,
      lineItems: snap.lineItems ?? [],
      subtotal: snap.subtotal ?? 0,
      discount: snap.discount ?? 0,
      tax,
      cgst,
      sgst,
      igst,
      sacCode: '9966',
      isInterstate,
      total,
      paid,
      balance: Math.max(0, round2(total - paid)),
      status: paid >= total ? 'Paid' : paid > 0 ? 'Partially Paid' : 'Issued',
      issuedAt: new Date(),
      createdBy: user.sub,
    });
    await this.audit(user.companyId, 'invoice.created', String(invoice._id), 'invoice',
      { invoiceNumber, bookingId }, user.sub);
    await this.auditLog.write({ companyId: user.companyId, actorId: user.sub, action: 'invoice.created', entity: 'invoice', entityId: String(invoice._id), after: { invoiceNumber, bookingId, total } });
    this.events.publish('invoice.created', user.companyId, {
      invoiceId: String(invoice._id), invoiceNumber, bookingId,
      total, summary: `Invoice ${invoiceNumber} issued (${total})`,
    });
    return invoice;
    } catch (e: any) {
      if (e?.code === 11000) {
        const raced = await this.invoices.findOne({ companyId: user.companyId, bookingId }).lean();
        if (raced) return raced;
      }
      throw e;
    }
  }

  listInvoices(user: AuthUser, q: any) {
    const page = parseInt(q.page ?? '1', 10) || 1;
    const limit = Math.min(parseInt(q.limit ?? '20', 10) || 20, 100);
    const filter: any = { companyId: user.companyId };
    if (q.bookingId) filter.bookingId = q.bookingId;
    if (q.status) filter.status = q.status;
    if (q.branchId && q.branchId !== 'all') filter.branchId = q.branchId;
    return Promise.all([
      this.invoices.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      this.invoices.countDocuments(filter),
    ]).then(([items, total]) => toPaged(items, total, page, limit));
  }

  // ---- Discounts / coupons ----
  createDiscount(companyId: string, dto: CreateDiscountDto) {
    return this.discounts.create({
      companyId,
      ...dto,
      code: dto.code.toUpperCase(),
      validFrom: dto.validFrom ? new Date(dto.validFrom) : undefined,
      validTo: dto.validTo ? new Date(dto.validTo) : undefined,
    });
  }

  listDiscounts(companyId: string) {
    return this.discounts.find({ companyId }).lean();
  }

  /** Per-customer coupon usage: count paid payments carrying this coupon for the customer. */
  async couponUsageForCustomer(companyId: string, code: string, customerId: string): Promise<number> {
    return this.payments.countDocuments({
      companyId, customerId, status: 'Paid', couponCode: code.toUpperCase(),
    });
  }

  async assertCouponUsable(companyId: string, code: string, customerId: string, amount: number): Promise<void> {
    const d: any = await this.discounts.findOne({ companyId, code: code.toUpperCase(), active: true }).lean();
    if (!d) throw new BadRequestException('Invalid coupon');
    const perLimit = d.perCustomerLimit ?? 1;
    const used = await this.couponUsageForCustomer(companyId, code, customerId);
    if (used >= perLimit) throw new BadRequestException('Per-customer coupon limit reached');
    if (d.usageLimit && (d.usedCount ?? 0) >= d.usageLimit) throw new BadRequestException('Coupon usage limit reached');
    if (d.minAmount && amount < d.minAmount) throw new BadRequestException(`Minimum amount ${d.minAmount}`);
  }

  /** Returns eligibility + reason + discount + final total. Never mutates. */
  async validateCoupon(companyId: string, dto: ValidateCouponDto) {
    const d: any = await this.discounts
      .findOne({ companyId, code: dto.code.toUpperCase(), active: true })
      .lean();
    if (!d) return { eligible: false, reason: 'Invalid coupon', discount: 0, total: dto.amount };
    const now = new Date();
    if (d.validFrom && now < new Date(d.validFrom)) return { eligible: false, reason: 'Not yet valid', discount: 0, total: dto.amount };
    if (d.validTo && now > new Date(d.validTo)) return { eligible: false, reason: 'Expired', discount: 0, total: dto.amount };
    if (d.usageLimit && (d.usedCount ?? 0) >= d.usageLimit) return { eligible: false, reason: 'Usage limit reached', discount: 0, total: dto.amount };
    if (d.minAmount && dto.amount < d.minAmount) return { eligible: false, reason: `Minimum amount ${d.minAmount}`, discount: 0, total: dto.amount };
    if (d.customerId && d.customerId !== dto.customerId) return { eligible: false, reason: 'Not valid for this customer', discount: 0, total: dto.amount };
    if (d.vehicleCategory && d.vehicleCategory !== dto.vehicleCategory) return { eligible: false, reason: 'Not valid for this vehicle category', discount: 0, total: dto.amount };
    if (d.packageId && d.packageId !== dto.packageId) return { eligible: false, reason: 'Not valid for this package', discount: 0, total: dto.amount };
    // Phase 3: real per-customer counting (not the old `<= 0` stub).
    if (dto.customerId) {
      const used = await this.couponUsageForCustomer(companyId, dto.code, dto.customerId);
      const limit = d.perCustomerLimit ?? 1;
      if (used >= limit) return { eligible: false, reason: 'Per-customer limit reached', discount: 0, total: dto.amount };
    }

    let discount = d.kind === 'percentage' ? (dto.amount * d.value) / 100 : d.value;
    if (d.maxDiscount) discount = Math.min(discount, d.maxDiscount);
    discount = Math.min(discount, dto.amount);
    discount = Math.round(discount * 100) / 100;
    return { eligible: true, reason: 'OK', discount, total: Math.round((dto.amount - discount) * 100) / 100 };
  }

  async markCouponUsed(companyId: string, code: string, customerId?: string, session?: any) {
    const q = this.discounts.updateOne(
      { companyId, code: code.toUpperCase() },
      {
        $inc: { usedCount: 1 },
        ...(customerId ? { $addToSet: { usedByCustomerIds: customerId } } : {}),
      },
    );
    if (session) q.setOptions({ session });
    await q;
  }

  async updateDiscount(companyId: string, id: string, patch: Record<string, any>) {
    const allowed = [
      'active', 'value', 'minAmount', 'maxDiscount', 'usageLimit',
      'perCustomerLimit', 'validFrom', 'validTo',
    ];
    const safe: Record<string, any> = {};
    for (const k of allowed) if (patch[k] !== undefined) safe[k] = patch[k];
    if (safe.validFrom) safe.validFrom = new Date(safe.validFrom);
    if (safe.validTo) safe.validTo = new Date(safe.validTo);
    const d = await this.discounts.findOneAndUpdate({ _id: id, companyId }, { $set: safe }, { new: true });
    if (!d) throw new NotFoundException('Discount not found');
    return d;
  }

  // ---- Offers ----
  createOffer(companyId: string, dto: CreateOfferDto) {
    return this.offers.create({
      companyId,
      ...dto,
      validFrom: dto.validFrom ? new Date(dto.validFrom) : undefined,
      validTo: dto.validTo ? new Date(dto.validTo) : undefined,
      status: 'active',
    });
  }

  listOffers(companyId: string, activeOnly = true) {
    const filter: any = { companyId };
    if (activeOnly) {
      const now = new Date();
      filter.status = 'active';
      filter.$and = [
        { $or: [{ validFrom: { $exists: false } }, { validFrom: null }, { validFrom: { $lte: now } }] },
        { $or: [{ validTo: { $exists: false } }, { validTo: null }, { validTo: { $gte: now } }] },
      ];
    }
    return this.offers.find(filter).lean();
  }

  async setOfferStatus(companyId: string, id: string, status: string) {
    if (!['active', 'inactive', 'expired'].includes(status)) throw new BadRequestException('Invalid status');
    const o = await this.offers.findOneAndUpdate({ _id: id, companyId }, { $set: { status } }, { new: true });
    if (!o) throw new NotFoundException('Offer not found');
    return o;
  }

  // finance audit acted-by guard helper
  assertCanRefund(user: AuthUser) {
    if (!user.permissions.includes('payments.refund')) {
      throw new ForbiddenException('Missing payments.refund permission');
    }
  }

  async reconcileBookingPayments(user: AuthUser, bookingId: string) {
    const booking: any = await this.bookings.findById(bookingId);
    if (!booking) throw new NotFoundException('Booking not found');
    assertSameCompany(user, booking.companyId);

    const payments = await this.payments.find({
      companyId: user.companyId,
      bookingId,
    }).lean();

    let totalPaid = 0;
    for (const p of payments as any[]) {
      if (p.status === 'Paid') {
        totalPaid = round2(totalPaid + (p.amount || 0));
      }
    }

    const total = round2(booking.pricingSnapshot?.total ?? totalPaid);
    const balance = Math.max(0, round2(total - totalPaid));
    booking.paymentSummary = { paid: totalPaid, balance };
    await booking.save();

    await this.auditLog.write({
      companyId: user.companyId,
      actorId: user.sub,
      action: 'booking.reconcile_payments',
      entity: 'booking',
      entityId: bookingId,
      after: { paid: totalPaid, balance },
    });

    return { success: true, bookingId, paymentSummary: booking.paymentSummary };
  }
}
