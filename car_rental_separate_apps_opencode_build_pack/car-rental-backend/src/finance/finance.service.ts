import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { assertIndependentApprover } from '../common/approvals/maker-checker';
import { Payment, PaymentDocument } from './schemas/payment.schema';
import { Invoice, InvoiceDocument } from './schemas/invoice.schema';
import { Discount, DiscountDocument } from './schemas/discount.schema';
import { Offer, OfferDocument } from './schemas/offer.schema';
import { FinanceAudit, FinanceAuditDocument } from './schemas/finance-audit.schema';
import { CreditNote, CreditNoteDocument } from './schemas/credit-note.schema';
import { DepositTransaction, DepositTransactionDocument } from './schemas/deposit-transaction.schema';
import { RefundRequest, RefundRequestDocument } from './schemas/refund-request.schema';
import { Booking, BookingDocument } from '../bookings/schemas/booking.schema';
import { Referral, ReferralDocument } from '../rewards/schemas/referral.schema';
import { RewardTxn, RewardTxnDocument } from '../rewards/schemas/reward-txn.schema';
import { Branch, BranchDocument } from '../settings/schemas/branch.schema';
import { BranchConfigService } from '../settings/branch-config.service';
import { LocaleResolverService } from '../settings/locale-resolver.service';
import { CompanySettings, CompanySettingsDocument } from '../settings/schemas/company-settings.schema';
import { CreateDiscountDto, CreateOfferDto, CreatePaymentDto, ValidateCouponDto } from './dto/finance.dto';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { applyBranchFence, assertBranchAccess, assertResourceBranch, assertSameCompany, toPaged } from '../common/utils/scope.util';
import { CounterService } from '../common/utils/counter.service';
import { withTransaction } from '../common/utils/transaction.util';
import { EventsService } from '../events/events.service';
import { AuditLogService } from '../common/audit/audit-log.service';
import { round2 } from '../common/utils/money.util';
import { RazorpayService } from '../payments/razorpay.service';
import { QuotaService } from '../common/utils/quota.service';
import { BookingStateService } from '../bookings/booking-state.service';
import { CatalogueProjectionService } from '../catalogue/catalogue-projection.service';
import { Expense, ExpenseDocument } from './schemas/expense.schema';
import { Customer, CustomerDocument } from '../crm/schemas/customer.schema';
import { RidePassEntitlementService } from '../rides/pass/ride-pass-entitlement.service';
import { RIDE_PASS_RENTAL_COUPON_CODE } from '../rides/pass/ride-pass.rules';
import {
  billingPeriodForBooking,
  buildCorporateInvoiceDraft,
  corporateInvoiceDueDate,
  isBillableCorporateBooking,
  resolveBillingPeriod,
} from './corporate-billing';

@Injectable()
export class FinanceService {
  constructor(
    @InjectModel(Payment.name) private payments: Model<PaymentDocument>,
    @InjectModel(Invoice.name) private invoices: Model<InvoiceDocument>,
    @InjectModel(Discount.name) private discounts: Model<DiscountDocument>,
    @InjectModel(Offer.name) private offers: Model<OfferDocument>,
    @InjectModel(FinanceAudit.name) private audits: Model<FinanceAuditDocument>,
    @InjectModel(CreditNote.name) private creditNotes: Model<CreditNoteDocument>,
    @InjectModel(DepositTransaction.name) private deposits: Model<DepositTransactionDocument>,
    @InjectModel(Expense.name) private expenses: Model<ExpenseDocument>,
    @InjectModel(RefundRequest.name) private refundRequests: Model<RefundRequestDocument>,
    @InjectModel(Booking.name) private bookings: Model<BookingDocument>,
    @InjectModel(Referral.name) private referrals: Model<ReferralDocument>,
    @InjectModel(RewardTxn.name) private rewardTxns: Model<RewardTxnDocument>,
    @InjectModel(Branch.name) private branches: Model<BranchDocument>,
    @InjectModel(CompanySettings.name) private companySettings: Model<CompanySettingsDocument>,
    private counters: CounterService,
    private events: EventsService,
    private auditLog: AuditLogService,
    private razorpay: RazorpayService,
    private branchConfig: BranchConfigService,
    private quotas: QuotaService,
    private state: BookingStateService,
    private localeResolver: LocaleResolverService,
    private readonly catalogue: CatalogueProjectionService,
    @Optional() @InjectModel(Customer.name) private customers?: Model<CustomerDocument>,
    @Optional() private readonly passEntitlements?: RidePassEntitlementService,
  ) {}

  private audit(companyId: string, action: string, entityId?: string, entityType?: string, detail?: any, actor?: string) {
    return this.audits.create({ companyId, action, entityId, entityType, detail, actor });
  }

  /** Keep the invoice projection aligned with the booking payment summary. */
  private async syncInvoiceForBooking(booking: any, session?: any) {
    if (!booking?._id) return;
    const invoice: any = await this.invoices.findOne({
      companyId: booking.companyId,
      bookingId: String(booking._id),
    }).lean();
    if (!invoice) return;
    const snap = booking.pricingSnapshot ?? {};
    const invoiceTotal = round2(Number(snap.total ?? invoice.total ?? 0));
    const paid = round2(Math.min(Number(booking.paymentSummary?.paid ?? 0), invoiceTotal));
    const balance = round2(Math.max(0, invoiceTotal - paid));
    const status = paid >= invoiceTotal && invoiceTotal > 0 ? 'Paid' : paid > 0 ? 'Partially Paid' : 'Issued';
    const tax = round2(Number(snap.tax ?? invoice.tax ?? 0));
    const isInterstate = Boolean(snap.isInterstate ?? invoice.isInterstate);
    const damageLines = (Array.isArray(snap.lineItems) ? snap.lineItems : []).filter(
      (line: any) => line?.kind === 'damage',
    );
    const baseLines = (Array.isArray(invoice.lineItems) ? invoice.lineItems : []).filter(
      (line: any) => line?.kind !== 'damage' && line?.kind !== 'deposit',
    );
    const update: any = {
      branchId: booking.branchId,
      lineItems: [...baseLines, ...damageLines],
      subtotal: round2(Number(snap.subtotal ?? invoice.subtotal ?? 0)),
      discount: round2(Number(snap.discount ?? invoice.discount ?? 0)),
      taxableValue: round2(
        Math.max(0, Number(snap.subtotal ?? 0) - Number(snap.discount ?? 0)),
      ),
      damageTotal: round2(Number(snap.damageTotal ?? 0)),
      tax,
      cgst: isInterstate ? 0 : round2(tax / 2),
      sgst: isInterstate ? 0 : round2(tax / 2),
      igst: isInterstate ? round2(tax) : 0,
      total: invoiceTotal,
      paid,
      balance,
      status,
    };
    const deposit = round2(Number(booking.depositAmount || 0));
    if (deposit > 0) {
      const lines = Array.isArray(update.lineItems) ? [...update.lineItems] : [];
      const index = lines.findIndex((line: any) => line?.kind === 'deposit');
      const depositLine = {
        label: 'Refundable security deposit',
        amount: deposit,
        kind: 'deposit',
        refundable: true,
      };
      if (index >= 0) lines[index] = { ...lines[index], ...depositLine };
      else lines.push(depositLine);
      update.lineItems = lines;
      update.depositAmount = deposit;
      update.depositStatus = booking.depositStatus || 'none';
    }
    await this.invoices.updateOne(
      { _id: invoice._id, companyId: booking.companyId },
      { $set: update },
      session ? { session } : {},
    );
  }

  // ---- Payments (server owns amounts; idempotent, transactional) ----
  async recordPayment(user: AuthUser, dto: CreatePaymentDto) {
    // Phase 3: server clamps amount; UUID idempotency expected from client.
    const amount = Math.round(Number(dto.amount) * 100) / 100;
    if (!Number.isFinite(amount) || amount <= 0) throw new BadRequestException('Amount must be positive');
    if (!dto.bookingId) throw new BadRequestException('bookingId is required');
    await this.quotas.assertRevenue(user.companyId, amount);
    const idempotencyKey = (dto.idempotencyKey || '').trim();
    // idempotency: same key returns original (unique {companyId,idempotencyKey})
    if (idempotencyKey) {
      const existing = await this.payments
        .findOne({ companyId: user.companyId, idempotencyKey })
        .lean();
      if (existing) return existing;
    }

    const payment = await withTransaction(this.payments.db, async (session) => {
      const query = this.bookings.findById(dto.bookingId);
      const booking: any = session ? await query.session(session) : await query;
      if (!booking) throw new NotFoundException('Booking not found');
      assertSameCompany(user, booking.companyId);
      assertResourceBranch(user, booking.branchId);
      if (dto.branchId && dto.branchId !== 'all' && String(dto.branchId) !== String(booking.branchId)) {
        throw new BadRequestException('Payment branch must match the booking branch');
      }
      if (dto.customerId && booking.customerId && String(dto.customerId) !== String(booking.customerId)) {
        throw new BadRequestException('Payment customer must match the booking customer');
      }
      const total = Number(booking.pricingSnapshot?.total ?? 0);
      const paid = Number(booking.paymentSummary?.paid ?? 0);
      const balance = Math.max(0, Math.round((total - paid) * 100) / 100);
      if (amount - balance > 0.009) {
        throw new BadRequestException(`Amount exceeds balance (${balance})`);
      }
      // Coupon: the booking snapshot is authoritative; the payment body may
      // echo the code but can never invent one. Validate against the pre-tax
      // subtotal, then redeem atomically once per booking.
      const bookingCoupon = String(booking.discountSnapshot?.code || '').trim().toUpperCase();
      const bookingCouponSource = String(booking.discountSnapshot?.source || '').trim();
      const couponCode = String((dto as any).couponCode || bookingCoupon || '').trim().toUpperCase();
      // Phase 6.2: the WheelHouse Pass rental coupon is not a Discount row; its
      // quota was consumed once at booking creation and its snapshot is the
      // authority. Reject any payment-side attempt to apply it retroactively.
      const bookingHasPassCoupon =
        bookingCoupon === RIDE_PASS_RENTAL_COUPON_CODE && bookingCouponSource === 'wheelhouse_pass';
      if (couponCode === RIDE_PASS_RENTAL_COUPON_CODE && !bookingHasPassCoupon) {
        throw new BadRequestException('WheelHouse Pass rental coupon is not applied to this booking');
      }
      if (couponCode && !bookingHasPassCoupon) {
        const couponBase = Number(booking.discountSnapshot?.subtotal ?? total);
        await this.assertCouponUsable(
          user.companyId,
          couponCode,
          String(booking.customerId || dto.customerId || ''),
          couponBase,
        );
      }
      const couponAlreadyRedeemed = couponCode
        ? Boolean(
            await this.payments.exists({
              companyId: user.companyId,
              bookingId: dto.bookingId,
              couponCode,
              status: { $in: ['Paid', 'Partially Refunded'] },
            }),
          )
        : false;

      const paymentNumber = await this.counters.next(`payment:${user.companyId}`, 'PAY-', 6);
      const provider = (dto.provider || '').trim() || undefined;
      const providerReference = (dto.providerReference || '').trim() || undefined;
      let payment: any;
      try {
        [payment] = await this.payments.create([{
          paymentNumber,
          companyId: user.companyId,
          branchId: booking?.branchId,
          bookingId: dto.bookingId,
          customerId: booking?.customerId,
          amount,
          currency: booking?.currency || 'INR',
          method: dto.method,
          provider,
          providerReference,
          status: 'Paid',
          paidAt: new Date(),
          notes: dto.notes,
          proofUrl: dto.proofUrl,
          receiptUrl: dto.receiptUrl || dto.proofUrl,
          createdBy: user.sub,
          idempotencyKey: idempotencyKey || undefined,
          couponCode: couponCode || undefined,
        }], session ? { session } : {});
      } catch (e: any) {
        if (e?.code === 11000) {
          const dup = await this.payments.findOne({ companyId: user.companyId, idempotencyKey }).lean();
          if (dup) return dup;
        }
        throw e;
      }

      // Atomic paid/balance update inside the same transaction. Completion is
      // judged after commit by the shared state service so gates and release
      // semantics cannot drift from the staff/driver paths.
      const newPaid = Math.round((paid + payment.amount) * 100) / 100;
      const newBalance = Math.max(0, Math.round((total - newPaid) * 100) / 100);
      booking.paymentSummary = { paid: newPaid, balance: newBalance };
      if (session) {
        await booking.save({ session });
      } else {
        await booking.save();
      }
      await this.syncInvoiceForBooking(booking, session);
      if (couponCode && payment.customerId && !couponAlreadyRedeemed && !bookingHasPassCoupon) {
        const claimed = await this.bookings.updateOne(
          { _id: booking._id, couponRedeemedAt: { $exists: false } },
          { $set: { couponRedeemedAt: new Date(), couponCode } },
          session ? { session } : {},
        );
        if ((claimed.modifiedCount ?? 0) > 0) {
          await this.markCouponUsed(user.companyId, couponCode, String(payment.customerId), session);
        }
      }

      await this.audit(user.companyId, 'payment.recorded', String(payment._id), 'payment',
        { paymentNumber, amount: payment.amount, bookingId: dto.bookingId }, user.sub);
      await this.auditLog.write({ companyId: user.companyId, actorId: user.sub, action: 'payment.recorded', entity: 'payment', entityId: String(payment._id), after: { paymentNumber, amount: payment.amount, bookingId: dto.bookingId } });
      this.events.publish('payment.received', user.companyId, {
        paymentId: String(payment._id), paymentNumber, amount: payment.amount,
        branchId: booking.branchId,
        bookingId: dto.bookingId, customerId: booking.customerId,
        driverId: booking.driverId,
        summary: `Payment ${paymentNumber} received (${payment.amount})`,
      }, idempotencyKey ? `payment:${idempotencyKey}` : undefined);

      return payment;
    });
    await this.tryAutoCompleteBooking(String(dto.bookingId), user).catch(() => null);
    return payment;
  }

  /** After a payment settles the balance, let the state service close the trip. */
  private async tryAutoCompleteBooking(bookingId: string, user: AuthUser) {
    const booking: any = await this.bookings.findById(bookingId);
    if (!booking) return;
    if (!['Ride Started', 'Ride In Progress'].includes(String(booking.status))) return;
    if (Number(booking.paymentSummary?.balance ?? 1) > 0.009) return;
    try {
      await this.state.transition(booking, 'Completed', {
        actorId: user.sub,
        actorRole: user.role,
        source: 'payment.settled',
      });
    } catch {
      // A missing/return-not-approved gate must not fail the payment.
    }
  }

  /** Create a Razorpay order for a booking balance (online collection). */
  async createBookingPaymentOrder(user: AuthUser, bookingId: string, amount?: number) {
    const booking: any = await this.bookings.findById(bookingId);
    if (!booking) throw new NotFoundException('Booking not found');
    assertSameCompany(user, booking.companyId);
    assertResourceBranch(user, booking.branchId);
    const total = Number(booking.pricingSnapshot?.total ?? 0);
    const paid = Number(booking.paymentSummary?.paid ?? 0);
    const balance = Math.max(0, round2(total - paid));
    if (balance <= 0) throw new BadRequestException('Booking is already fully paid');
    const requested = amount === undefined ? balance : round2(Number(amount));
    if (!Number.isFinite(requested) || requested <= 0 || requested - balance > 0.009) {
      throw new BadRequestException(`Amount must be between 0 and the balance (${balance})`);
    }
    const resolved = await this.localeResolver.resolve(booking.companyId, booking.branchId);
    const currency = String(booking.currency || resolved.currency).toUpperCase();
    this.localeResolver.assertOnlinePaymentCurrency(currency);
    const order = await this.razorpay.createOrder(
      requested,
      `booking_${booking.bookingNumber}_${Date.now()}`,
      { bookingId: String(booking._id), companyId: booking.companyId, kind: 'booking_payment' },
    );
    booking.pendingPaymentOrders = [
      ...(booking.pendingPaymentOrders ?? []).filter((o: any) => o.orderId !== order.id),
      { orderId: order.id, amount: requested, createdAt: new Date(), createdBy: user.sub },
    ].slice(-20);
    await booking.save();
    return {
      orderId: order.id,
      amount: requested,
      currency,
      keyId: this.razorpay.getKeyId(),
      bookingId: String(booking._id),
      bookingNumber: booking.bookingNumber,
    };
  }

  async createDepositOrder(user: AuthUser, bookingId: string) {
    const booking: any = await this.bookings.findById(bookingId);
    if (!booking) throw new NotFoundException('Booking not found');
    assertSameCompany(user, booking.companyId);
    assertResourceBranch(user, booking.branchId);
    const amount = round2(Number(booking.depositAmount || 0));
    if (amount <= 0) throw new BadRequestException('This booking has no refundable security deposit');
    if (booking.depositStatus === 'held') throw new BadRequestException('Deposit is already held');
    const resolved = await this.localeResolver.resolve(booking.companyId, booking.branchId);
    const currency = String(booking.currency || resolved.currency).toUpperCase();
    this.localeResolver.assertOnlinePaymentCurrency(currency);
    const order = await this.razorpay.createOrder(
      amount,
      `deposit_${booking.bookingNumber}_${Date.now()}`,
      { bookingId: String(booking._id), companyId: booking.companyId, kind: 'deposit' },
    );
    booking.pendingPaymentOrders = [
      ...(booking.pendingPaymentOrders ?? []).filter((o: any) => o.orderId !== order.id),
      { orderId: order.id, amount, kind: 'deposit', createdAt: new Date(), createdBy: user.sub },
    ].slice(-20);
    await booking.save();
    return { orderId: order.id, amount, currency, keyId: this.razorpay.getKeyId(), bookingId: String(booking._id), kind: 'deposit' };
  }

  async verifyDepositPayment(
    user: AuthUser,
    dto: { bookingId: string; razorpayOrderId: string; razorpayPaymentId: string; razorpaySignature: string },
  ) {
    const booking: any = await this.bookings.findById(dto.bookingId);
    if (!booking) throw new NotFoundException('Booking not found');
    assertSameCompany(user, booking.companyId);
    assertResourceBranch(user, booking.branchId);
    const pending = (booking.pendingPaymentOrders ?? []).find(
      (o: any) => String(o.orderId) === String(dto.razorpayOrderId) && o.kind === 'deposit',
    );
    if (!pending) throw new BadRequestException('Unknown deposit order for this booking');
    if (!this.razorpay.verifySignature(dto.razorpayOrderId, dto.razorpayPaymentId, dto.razorpaySignature)) {
      throw new BadRequestException('Deposit payment signature verification failed');
    }
    const amount = round2(Number(pending.amount || 0));
    await this.deposits.create({
      companyId: booking.companyId,
      branchId: booking.branchId,
      bookingId: String(booking._id),
      type: 'hold',
      amount,
      method: 'razorpay',
      providerReference: dto.razorpayPaymentId,
      status: 'completed',
      notes: `Deposit order ${dto.razorpayOrderId}`,
      createdBy: user.sub,
    });
    booking.depositStatus = 'held';
    booking.depositHeldAt = new Date();
    booking.pendingPaymentOrders = (booking.pendingPaymentOrders ?? []).filter(
      (o: any) => String(o.orderId) !== String(dto.razorpayOrderId),
    );
    await booking.save();
    await this.auditLog.write({
      companyId: booking.companyId,
      branchId: booking.branchId,
      actorId: user.sub,
      action: 'booking.deposit.held',
      entity: 'booking',
      entityId: String(booking._id),
      after: { amount, providerReference: dto.razorpayPaymentId },
    });
    return { success: true, bookingId: String(booking._id), depositStatus: 'held', amount };
  }

  listDeposits(user: AuthUser, bookingId: string) {
    return this.deposits.find({ companyId: user.companyId, bookingId: String(bookingId) }).sort({ createdAt: -1 }).lean();
  }

  /** Verify the gateway signature and record the booking payment once. */
  async verifyBookingPayment(
    user: AuthUser,
    dto: { bookingId: string; razorpayOrderId: string; razorpayPaymentId: string; razorpaySignature: string },
  ) {
    const booking: any = await this.bookings.findById(dto.bookingId);
    if (!booking) throw new NotFoundException('Booking not found');
    assertSameCompany(user, booking.companyId);
    assertResourceBranch(user, booking.branchId);

    const pending = (booking.pendingPaymentOrders ?? []).find(
      (o: any) => String(o.orderId) === String(dto.razorpayOrderId),
    );
    if (!pending) throw new BadRequestException('Unknown payment order for this booking');
    if (!this.razorpay.verifySignature(dto.razorpayOrderId, dto.razorpayPaymentId, dto.razorpaySignature)) {
      throw new BadRequestException('Payment signature verification failed');
    }
    const payment = await this.recordPayment(user, {
      bookingId: dto.bookingId,
      amount: Number(pending.amount),
      method: 'Online gateway',
      provider: 'razorpay',
      providerReference: dto.razorpayPaymentId,
      idempotencyKey: `razorpay:${dto.razorpayOrderId}`,
      notes: `Razorpay order ${dto.razorpayOrderId}`,
    });
    await this.bookings.updateOne(
      { _id: booking._id, companyId: booking.companyId },
      { $pull: { pendingPaymentOrders: { orderId: dto.razorpayOrderId } } as any },
    );
    return { success: true, payment };
  }

  /**
   * Razorpay webhook reconciliation for booking balance and deposit orders.
   * The webhook signature is verified over the exact raw body; replay is
   * idempotent because the payment ledger uses `razorpay:<orderId>`.
   */
  async processBookingRazorpayWebhook(payload: any, signature?: string, rawBody?: Buffer | string) {
    if (!rawBody) {
      return { success: false, message: 'Raw webhook body is required for signature verification' };
    }
    if (!this.razorpay.verifyWebhookSignature(rawBody, signature)) {
      return { success: false, message: 'Invalid webhook signature' };
    }
    const event = String(payload?.event || '');
    if (!event.startsWith('payment.') && !event.startsWith('order.')) {
      return { success: true, message: 'Ignored event', event };
    }
    const entity = payload?.payload?.payment?.entity || payload?.payload?.order?.entity;
    if (!entity) return { success: true, message: 'Ignored empty payload', event };
    const orderId = String(entity.order_id || entity.id || '');
    const paymentId = String(entity.id || '');
    if (!orderId) return { success: true, message: 'No order id', event };

    const booking: any = await this.bookings.findOne({
      'pendingPaymentOrders.orderId': orderId,
    });
    if (!booking) return { success: true, message: 'Order not found for booking webhook', event };

    const pending = (booking.pendingPaymentOrders ?? []).find(
      (row: any) => String(row.orderId) === String(orderId),
    );
    if (!pending) return { success: true, message: 'Pending order already consumed', event };

    if (event === 'payment.failed') {
      await this.bookings.updateOne(
        { _id: booking._id, companyId: booking.companyId },
        { $pull: { pendingPaymentOrders: { orderId } } as any },
      );
      return { success: true, message: 'Payment failure recorded', event };
    }

    if (pending.kind === 'deposit') {
      if (booking.depositStatus === 'held') {
        return { success: true, message: 'Deposit already held', event, processed: false };
      }
      await this.deposits.create({
        companyId: booking.companyId,
        branchId: booking.branchId,
        bookingId: String(booking._id),
        type: 'hold',
        amount: Number(pending.amount || booking.depositAmount || 0),
        method: 'razorpay',
        providerReference: paymentId,
        status: 'completed',
        notes: `Deposit webhook ${orderId}`,
        createdBy: 'razorpay-webhook',
      });
      await this.bookings.updateOne(
        { _id: booking._id, companyId: booking.companyId },
        {
          $set: {
            depositStatus: 'held',
            depositHeldAt: new Date(),
            depositNotes: `Razorpay deposit ${paymentId}`,
          },
          $pull: { pendingPaymentOrders: { orderId } } as any,
        },
      );
      this.events.publish('booking.deposit.held', booking.companyId, {
        bookingId: String(booking._id),
        summary: `Deposit held for booking ${booking.bookingNumber}`,
      });
      return { success: true, message: 'Deposit held from webhook', event, processed: true };
    }

    const amountInr = Math.round(Number(entity.amount || 0) / 100 * 100) / 100;
    const systemUser: AuthUser = {
      sub: 'razorpay-webhook',
      email: 'payments@system.local',
      companyId: booking.companyId,
      branchIds: [],
      allBranches: true,
      roleIds: [],
      permissions: ['payments.manage'],
      isTenantAdmin: false,
    };
    const payment = await this.recordPayment(systemUser, {
      bookingId: String(booking._id),
      amount: amountInr > 0 ? amountInr : Number(pending.amount || 0),
      method: 'Online gateway',
      provider: 'razorpay',
      providerReference: paymentId,
      idempotencyKey: `razorpay:${orderId}`,
      notes: `Razorpay webhook ${event} ${orderId}`,
    });
    await this.bookings.updateOne(
      { _id: booking._id, companyId: booking.companyId },
      { $pull: { pendingPaymentOrders: { orderId } } as any },
    );
    return { success: true, message: 'Booking payment reconciled from webhook', event, processed: true, payment };
  }

  /** Three-way booking/payment/invoice reconciliation with exception queue. */
  async bookingReconciliation(user: AuthUser, date?: string) {
    const day = date ? new Date(date) : new Date();
    if (Number.isNaN(day.getTime())) throw new BadRequestException('Invalid reconciliation date');
    const from = new Date(day);
    from.setHours(0, 0, 0, 0);
    const to = new Date(from.getTime() + 86400000);
    const filter: any = { companyId: user.companyId, createdAt: { $gte: from, $lt: to } };
    applyBranchFence(filter, user);
    const bookings: any[] = await this.bookings.find(filter).lean();
    const bookingIds = bookings.map((b) => String(b._id));
    const [paymentRows, invoiceRows] = await Promise.all([
      this.payments.aggregate([
        { $match: { companyId: user.companyId, bookingId: { $in: bookingIds }, status: { $ne: 'Refunded' } } },
        { $group: { _id: '$bookingId', total: { $sum: '$amount' }, count: { $sum: 1 } } },
      ]),
      this.invoices.find({ companyId: user.companyId, bookingId: { $in: bookingIds } })
        .select('bookingId invoiceNumber total paid balance status')
        .lean(),
    ]);
    const paymentMap = new Map(paymentRows.map((row) => [String(row._id), Number(row.total || 0)]));
    const invoiceMap = new Map(invoiceRows.map((row) => [String(row.bookingId), row]));
    const exceptions: any[] = [];
    let bookingTotal = 0;
    let paymentTotal = 0;
    let invoiceTotal = 0;
    for (const booking of bookings) {
      const id = String(booking._id);
      const ledgerPaid = Math.round((paymentMap.get(id) || 0) * 100) / 100;
      const invoice: any = invoiceMap.get(id);
      const bookingPaid = Math.round(Number(booking.paymentSummary?.paid || 0) * 100) / 100;
      const total = Math.round(Number(booking.pricingSnapshot?.total || 0) * 100) / 100;
      bookingTotal += total;
      paymentTotal += ledgerPaid;
      invoiceTotal += Number(invoice?.total || 0);
      if (!invoice) {
        exceptions.push({
          bookingId: id,
          bookingNumber: booking.bookingNumber,
          type: 'missing_invoice',
          bookingPaid,
          ledgerPaid,
        });
      } else if (Math.abs(Number(invoice.paid || 0) - ledgerPaid) > 0.009) {
        exceptions.push({
          bookingId: id,
          bookingNumber: booking.bookingNumber,
          type: 'invoice_payment_mismatch',
          invoiceNumber: invoice.invoiceNumber,
          invoicePaid: Number(invoice.paid || 0),
          ledgerPaid,
        });
      }
      if (Math.abs(bookingPaid - ledgerPaid) > 0.009) {
        exceptions.push({
          bookingId: id,
          bookingNumber: booking.bookingNumber,
          type: 'booking_ledger_mismatch',
          bookingPaid,
          ledgerPaid,
        });
      }
    }
    const result = {
      date: from.toISOString().slice(0, 10),
      totals: {
        bookings: bookings.length,
        bookingValue: Math.round(bookingTotal * 100) / 100,
        payments: Math.round(paymentTotal * 100) / 100,
        invoices: Math.round(invoiceTotal * 100) / 100,
        exceptions: exceptions.length,
      },
      exceptions,
    };
    const insert = await (this.payments as any).db.collection('reconciliationruns').insertOne({
      companyId: user.companyId,
      branchId: user.branchIds?.length === 1 ? user.branchIds[0] : undefined,
      date: result.date,
      totals: result.totals,
      exceptions: result.exceptions,
      createdBy: user.email,
      createdAt: new Date(),
    });
    return { ...result, runId: String(insert.insertedId) };
  }

  async gstSummary(user: AuthUser, month?: string) {
    const period = /^\d{4}-\d{2}$/.test(String(month || ''))
      ? String(month)
      : new Date().toISOString().slice(0, 7);
    const from = new Date(`${period}-01T00:00:00.000Z`);
    const to = new Date(from);
    to.setUTCMonth(to.getUTCMonth() + 1);
    const filter: any = {
      companyId: user.companyId,
      issuedAt: { $gte: from, $lt: to },
    };
    applyBranchFence(filter, user);
    const [invoices, notes] = await Promise.all([
      this.invoices.find(filter).lean(),
      this.creditNotes.find({
        companyId: user.companyId,
        issuedAt: { $gte: from, $lt: to },
      }).lean(),
    ]);
    const byPlace = new Map<string, any>();
    const b2b: any[] = [];
    const b2c: any[] = [];
    const totals = { taxableValue: 0, cgst: 0, sgst: 0, igst: 0, tax: 0, invoiceValue: 0, creditNotes: 0 };
    for (const invoice of invoices as any[]) {
      const tax = Number(invoice.tax || 0);
      const taxableValue = Math.max(0, Number(invoice.total || 0) - tax);
      totals.taxableValue += taxableValue;
      totals.cgst += Number(invoice.cgst || 0);
      totals.sgst += Number(invoice.sgst || 0);
      totals.igst += Number(invoice.igst || 0);
      totals.tax += tax;
      totals.invoiceValue += Number(invoice.total || 0);
      const place = invoice.placeOfSupplyStateCode || invoice.placeOfSupply || 'unknown';
      const row = byPlace.get(place) || { placeOfSupply: place, invoices: 0, taxableValue: 0, cgst: 0, sgst: 0, igst: 0, total: 0 };
      row.invoices += 1;
      row.taxableValue += taxableValue;
      row.cgst += Number(invoice.cgst || 0);
      row.sgst += Number(invoice.sgst || 0);
      row.igst += Number(invoice.igst || 0);
      row.total += Number(invoice.total || 0);
      byPlace.set(place, row);
      const summaryRow = {
        invoiceNumber: invoice.invoiceNumber,
        invoiceId: String(invoice._id),
        gstin: invoice.gstin || null,
        placeOfSupply: place,
        taxableValue,
        cgst: Number(invoice.cgst || 0),
        sgst: Number(invoice.sgst || 0),
        igst: Number(invoice.igst || 0),
        total: Number(invoice.total || 0),
        status: invoice.status,
      };
      if (invoice.gstin) b2b.push(summaryRow);
      else b2c.push(summaryRow);
    }
    for (const note of notes as any[]) {
      totals.creditNotes += Number(note.amount || 0);
    }
    return {
      period,
      from: from.toISOString(),
      to: to.toISOString(),
      totals: {
        ...totals,
        invoices: invoices.length,
        b2bInvoices: b2b.length,
        b2cInvoices: b2c.length,
        creditNotesCount: notes.length,
      },
      byPlaceOfSupply: [...byPlace.values()].sort((a, b) => b.total - a.total),
      b2b,
      b2c,
      creditNotes: notes,
      adapter: {
        gstr1: 'local_summary_ready',
        irn: process.env.GST_EINVOICE_ENABLED === 'true' ? 'configured' : 'not_configured',
        eWayBill: process.env.GST_EWAY_ENABLED === 'true' ? 'configured' : 'not_configured',
        note: 'Summary is generated from locally issued invoices/credit notes. IRN and e-way bill submission require an external GSP/provider.',
      },
    };
  }

  async gstAdapterStatus(user: AuthUser) {
    const filter: any = { companyId: user.companyId };
    applyBranchFence(filter, user);
    const [total, queuedIrn, generatedIrn, queuedEway, generatedEway] = await Promise.all([
      this.invoices.countDocuments(filter),
      this.invoices.countDocuments({ ...filter, eInvoiceStatus: 'queued' }),
      this.invoices.countDocuments({ ...filter, eInvoiceStatus: 'generated' }),
      this.invoices.countDocuments({ ...filter, eWayBillStatus: 'queued' }),
      this.invoices.countDocuments({ ...filter, eWayBillStatus: 'generated' }),
    ]);
    return {
      irn: process.env.GST_EINVOICE_ENABLED === 'true' ? 'configured' : 'not_configured',
      eWayBill: process.env.GST_EWAY_ENABLED === 'true' ? 'configured' : 'not_configured',
      gspProvider: process.env.GST_GSP_PROVIDER || null,
      invoices: total,
      queuedIrn,
      generatedIrn,
      queuedEway,
      generatedEway,
      boundary: 'Requests can be queued locally. IRN/e-way generation requires an external GSP provider.',
    };
  }

  async requestGstDocument(user: AuthUser, invoiceId: string, kind: 'e_invoice' | 'eway') {
    const invoice: any = await this.invoices.findOne({ _id: invoiceId, companyId: user.companyId });
    if (!invoice) throw new NotFoundException('Invoice not found');
    assertResourceBranch(user, invoice.branchId);
    if (kind === 'eway' && Number(invoice.total || 0) < 50000) {
      throw new BadRequestException('E-way bill is generally not required below ₹50,000; override is not enabled');
    }
    if (kind === 'e_invoice' && !invoice.gstin) {
      throw new BadRequestException('B2C invoice has no buyer GSTIN; IRN e-invoice is not applicable');
    }
    if (kind === 'eway') {
      invoice.eWayBillStatus = 'queued';
    } else {
      invoice.eInvoiceStatus = 'queued';
      invoice.eInvoiceRequestedAt = new Date();
    }
    await invoice.save();
    await this.auditLog.write({
      companyId: user.companyId,
      branchId: invoice.branchId,
      actorId: user.sub,
      action: `gst.${kind}.queued`,
      entity: 'invoice',
      entityId: String(invoice._id),
      after: { kind, status: 'queued', providerPending: true },
    });
    return {
      success: true,
      invoiceId: String(invoice._id),
      kind,
      status: 'queued',
      message: 'Queued locally for the external GST/GSP provider. No IRN or e-way bill is claimed until provider acknowledgement.',
    };
  }

  async recordGstDocumentReference(
    user: AuthUser,
    invoiceId: string,
    dto: { kind: 'e_invoice' | 'eway'; reference?: string; status?: string; error?: string },
  ) {
    const invoice: any = await this.invoices.findOne({ _id: invoiceId, companyId: user.companyId });
    if (!invoice) throw new NotFoundException('Invoice not found');
    assertResourceBranch(user, invoice.branchId);
    const status = ['queued', 'generated', 'failed', 'not_required'].includes(String(dto?.status))
      ? String(dto.status)
      : 'generated';
    if (dto?.kind === 'eway') {
      invoice.eWayBillStatus = status;
      if (dto?.reference) invoice.eWayBillNo = String(dto.reference).slice(0, 80);
      if (status === 'generated') invoice.eWayBillGeneratedAt = new Date();
    } else {
      invoice.eInvoiceStatus = status;
      if (dto?.reference) invoice.eInvoiceIrn = String(dto.reference).slice(0, 120);
      if (status === 'generated') invoice.eInvoiceGeneratedAt = new Date();
    }
    if (dto?.error) invoice.eInvoiceLastError = String(dto.error).slice(0, 1000);
    await invoice.save();
    return invoice;
  }

  async listReconciliationRuns(user: AuthUser, limit = 30) {
    return (this.payments as any).db.collection('reconciliationruns')
      .find({ companyId: user.companyId })
      .sort({ createdAt: -1 })
      .limit(Math.min(Number(limit) || 30, 100))
      .toArray();
  }

  listPayments(user: AuthUser, q: any) {
    const page = parseInt(q.page ?? '1', 10) || 1;
    const limit = Math.min(parseInt(q.limit ?? '20', 10) || 20, 100);
    const filter: any = { companyId: user.companyId };
    if (q.bookingId) filter.bookingId = q.bookingId;
    if (q.customerId) filter.customerId = q.customerId;
    if (q.status) filter.status = q.status;
    if (q.branchId && q.branchId !== 'all') {
      assertBranchAccess(user, q.branchId);
      filter.branchId = q.branchId;
    } else {
      applyBranchFence(filter, user);
    }
    return Promise.all([
      this.payments.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      this.payments.countDocuments(filter),
    ]).then(([items, total]) => toPaged(items, total, page, limit));
  }

  async getPayment(user: AuthUser, id: string) {
    const p: any = await this.payments.findOne({ _id: id, companyId: user.companyId }).lean();
    if (!p) throw new NotFoundException('Payment not found');
    assertResourceBranch(user, p.branchId);
    return p;
  }

  async getInvoice(user: AuthUser, id: string) {
    const inv: any = await this.invoices.findOne({ _id: id, companyId: user.companyId }).lean();
    if (!inv) throw new NotFoundException('Invoice not found');
    assertResourceBranch(user, inv.branchId);
    return inv;
  }

  /** Refundable remaining after prior ledger/audit refunds. */
  private async refundedAmountForPayment(p: any, session?: any): Promise<number> {
    const stored = Number(p.refundedAmount ?? 0);
    const auditTotal = (Array.isArray(p.audit) ? p.audit : [])
      .filter((row: any) => row?.kind === 'refund')
      .reduce((sum: number, row: any) => sum + Math.max(0, Number(row.amount || 0)), 0);
    let ledgerTotal = 0;
    try {
      const agg = this.payments.aggregate([
        { $match: { companyId: p.companyId, refundOfPaymentId: String(p._id) } },
        { $group: { _id: null, total: { $sum: '$amount' } } },
      ]);
      if (session) agg.session(session);
      const rows: any[] = await agg;
      ledgerTotal = Math.abs(Number(rows?.[0]?.total || 0));
    } catch {
      /* legacy best-effort */
    }
    return round2(Math.max(stored, auditTotal, ledgerTotal));
  }

  private async addRefundAudit(request: any, entry: Record<string, any>) {
    request.audit = [...(Array.isArray(request.audit) ? request.audit : []), entry];
    request.markModified('audit');
  }

  /**
   * Refund requests require a second, distinct approver before any gateway or
   * ledger action. Request creation does not touch money.
   */
  async requestRefund(user: AuthUser, id: string, amount?: number, reason?: string, idempotencyKey?: string) {
    const rKey = (idempotencyKey || '').trim();
    if (!rKey) throw new BadRequestException('idempotencyKey is required for refunds');
    const duplicate = await this.refundRequests.findOne({ companyId: user.companyId, idempotencyKey: rKey }).lean();
    if (duplicate) return duplicate;

    const p: any = await this.payments.findOne({ _id: id, companyId: user.companyId });
    if (!p) throw new NotFoundException('Payment not found');
    assertSameCompany(user, p.companyId);
    assertResourceBranch(user, p.branchId);
    if (!['Paid', 'Partially Refunded'].includes(p.status)) {
      throw new BadRequestException(`Cannot request a refund for payment in status ${p.status}`);
    }

    const active = await this.refundRequests.findOne({
      companyId: user.companyId,
      paymentId: String(p._id),
      status: { $in: ['PendingApproval', 'Approved', 'Processing'] },
    }).lean();
    if (active) {
      throw new BadRequestException(`Refund request ${active.refundNumber} is already active for this payment`);
    }

    const refundAmt = Math.round(Number(amount ?? (Number(p.amount) - Number(p.refundedAmount || 0))) * 100) / 100;
    const alreadyRefunded = await this.refundedAmountForPayment(p);
    const remaining = round2(Math.max(0, Number(p.amount) - alreadyRefunded));
    if (!Number.isFinite(refundAmt) || refundAmt <= 0 || refundAmt - remaining > 0.009) {
      throw new BadRequestException(`Invalid refund amount; refundable balance is ₹${remaining.toFixed(2)}`);
    }

    const refundNumber = await this.counters.next(`refund:${user.companyId}`, 'RFD-', 6);
    try {
      const request = await this.refundRequests.create({
        refundNumber,
        companyId: user.companyId,
        branchId: p.branchId,
        paymentId: String(p._id),
        bookingId: p.bookingId ? String(p.bookingId) : undefined,
        customerId: p.customerId ? String(p.customerId) : undefined,
        amount: refundAmt,
        currency: p.currency || 'INR',
        reason: String(reason || '').slice(0, 500) || undefined,
        status: 'PendingApproval',
        requestedBy: String(user.sub),
        requestedAt: new Date(),
        idempotencyKey: rKey,
        audit: [{ kind: 'requested', by: user.sub, at: new Date(), amount: refundAmt }],
      });
      await this.audit(user.companyId, 'refund.requested', String(request._id), 'refund_request',
        { paymentId: String(p._id), amount: refundAmt, reason }, user.sub);
      await this.auditLog.write({
        companyId: user.companyId,
        branchId: p.branchId,
        actorId: user.sub,
        action: 'refund.requested',
        entity: 'refund_request',
        entityId: String(request._id),
        after: { paymentId: String(p._id), amount: refundAmt, reason, refundNumber },
      });
      this.events.publish('refund.requested', user.companyId, {
        refundRequestId: String(request._id),
        refundNumber,
        paymentId: String(p._id),
        amount: refundAmt,
        summary: `Refund ${refundNumber} awaiting approval`,
      });
      return request;
    } catch (e: any) {
      if (e?.code === 11000) {
        const existing = await this.refundRequests.findOne({ companyId: user.companyId, idempotencyKey: rKey }).lean();
        if (existing) return existing;
      }
      throw e;
    }
  }

  /** Backward-compatible endpoint name. It now creates an approval request. */
  async refundPayment(user: AuthUser, id: string, amount?: number, reason?: string, idempotencyKey?: string) {
    return this.requestRefund(user, id, amount, reason, idempotencyKey);
  }

  listRefundRequests(user: AuthUser, q: any = {}) {
    const page = parseInt(q.page ?? '1', 10) || 1;
    const limit = Math.min(parseInt(q.limit ?? '20', 10) || 20, 100);
    const filter: any = { companyId: user.companyId };
    if (q.paymentId) filter.paymentId = String(q.paymentId);
    if (q.bookingId) filter.bookingId = String(q.bookingId);
    if (q.status) filter.status = q.status;
    if (q.branchId && q.branchId !== 'all') {
      assertBranchAccess(user, q.branchId);
      filter.branchId = q.branchId;
    } else {
      applyBranchFence(filter, user);
    }
    return Promise.all([
      this.refundRequests.find(filter).sort({ requestedAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      this.refundRequests.countDocuments(filter),
    ]).then(([items, total]) => toPaged(items, total, page, limit));
  }

  async getRefundRequest(user: AuthUser, id: string) {
    const request: any = await this.refundRequests.findOne({ _id: id, companyId: user.companyId }).lean();
    if (!request) throw new NotFoundException('Refund request not found');
    assertResourceBranch(user, request.branchId);
    return request;
  }

  async approveRefund(user: AuthUser, id: string) {
    const request: any = await this.refundRequests.findOne({ _id: id, companyId: user.companyId });
    if (!request) throw new NotFoundException('Refund request not found');
    assertResourceBranch(user, request.branchId);
    if (request.status !== 'PendingApproval') {
      throw new BadRequestException(`Refund request is ${request.status}, not PendingApproval`);
    }
    assertIndependentApprover({
      actorId: user.sub,
      requesterId: request.requestedBy,
      forbiddenMessage:
        'The requester cannot approve their own refund; a second approver is required',
    });
    request.status = 'Approved';
    request.approvedBy = String(user.sub);
    request.approvedAt = new Date();
    await this.addRefundAudit(request, { kind: 'approved', by: user.sub, at: new Date() });
    await request.save();
    await this.audit(user.companyId, 'refund.approved', String(request._id), 'refund_request',
      { paymentId: request.paymentId, amount: request.amount }, user.sub);
    await this.auditLog.write({
      companyId: user.companyId,
      branchId: request.branchId,
      actorId: user.sub,
      action: 'refund.approved',
      entity: 'refund_request',
      entityId: String(request._id),
      after: { requestedBy: request.requestedBy, amount: request.amount },
    });
    this.events.publish('refund.approved', user.companyId, {
      refundRequestId: String(request._id),
      refundNumber: request.refundNumber,
      paymentId: request.paymentId,
      amount: request.amount,
      summary: `Refund ${request.refundNumber} approved`,
    });
    return request;
  }

  async rejectRefund(user: AuthUser, id: string, reason?: string) {
    const request: any = await this.refundRequests.findOne({ _id: id, companyId: user.companyId });
    if (!request) throw new NotFoundException('Refund request not found');
    assertResourceBranch(user, request.branchId);
    if (request.status !== 'PendingApproval') {
      throw new BadRequestException(`Refund request is ${request.status}, not PendingApproval`);
    }
    request.status = 'Rejected';
    request.rejectedBy = String(user.sub);
    request.rejectedAt = new Date();
    request.rejectionReason = String(reason || 'Rejected by approver').slice(0, 500);
    await this.addRefundAudit(request, { kind: 'rejected', by: user.sub, at: new Date(), reason: request.rejectionReason });
    await request.save();
    await this.audit(user.companyId, 'refund.rejected', String(request._id), 'refund_request',
      { paymentId: request.paymentId, amount: request.amount, reason: request.rejectionReason }, user.sub);
    await this.auditLog.write({
      companyId: user.companyId,
      branchId: request.branchId,
      actorId: user.sub,
      action: 'refund.rejected',
      entity: 'refund_request',
      entityId: String(request._id),
      after: { reason: request.rejectionReason },
    });
    return request;
  }

  async executeRefund(user: AuthUser, id: string) {
    const request: any = await this.refundRequests.findOne({ _id: id, companyId: user.companyId });
    if (!request) throw new NotFoundException('Refund request not found');
    assertResourceBranch(user, request.branchId);
    if (request.status === 'Completed') {
      const refundPayment = await this.payments.findOne({
        companyId: user.companyId,
        refundRequestId: String(request._id),
      }).lean();
      return { request, refundPayment };
    }
    if (!['Approved', 'Failed', 'Processing'].includes(request.status)) {
      throw new BadRequestException(`Refund request is ${request.status}; approve it before execution`);
    }
    if (request.providerRefundId) {
      return this.syncRefund(user, id);
    }

    const p: any = await this.payments.findOne({ _id: request.paymentId, companyId: user.companyId });
    if (!p) throw new NotFoundException('Payment not found');
    if (String(p.provider || '').toLowerCase() !== 'razorpay' || !p.providerReference) {
      throw new BadRequestException('Gateway refund execution requires a Razorpay payment with a provider reference');
    }

    request.status = 'Processing';
    request.executedBy = String(user.sub);
    request.executedAt = new Date();
    request.attempts = Number(request.attempts || 0) + 1;
    request.provider = 'razorpay';
    request.gatewayIdempotencyKey = `refund-request:${request._id}`;
    await this.addRefundAudit(request, { kind: 'execution-started', by: user.sub, at: new Date(), attempt: request.attempts });
    await request.save();

    try {
      const gateway = await this.razorpay.createRefund(
        p.providerReference,
        Number(request.amount),
        request.refundNumber,
        { refundRequestId: String(request._id), paymentId: String(p._id) },
        request.gatewayIdempotencyKey,
      );
      request.providerRefundId = gateway.id;
      request.providerStatus = gateway.status;
      request.providerResponse = gateway;
      if (gateway.status === 'failed') {
        request.status = 'Failed';
        request.lastError = 'Gateway returned failed';
        await this.addRefundAudit(request, { kind: 'gateway-failed', at: new Date(), response: gateway });
        await request.save();
        throw new ServiceUnavailableException('Razorpay reported the refund as failed');
      }
      if (gateway.status === 'processed') {
        const refundPayment = await this.applyRefundLedger(user, request, gateway);
        await this.releaseAfterRefund(request);
        return {
          request: await this.refundRequests.findOne({ _id: request._id, companyId: user.companyId }).lean(),
          refundPayment,
        };
      }
      request.status = 'Processing';
      await this.addRefundAudit(request, { kind: 'gateway-pending', at: new Date(), response: gateway });
      await request.save();
      return { request };
    } catch (error: any) {
      if (request.status !== 'Failed') request.status = 'Processing';
      request.lastError = String(error?.message || error).slice(0, 1000);
      await this.addRefundAudit(request, { kind: 'execution-error', at: new Date(), error: request.lastError });
      await request.save().catch(() => undefined);
      if (error instanceof ServiceUnavailableException) throw error;
      throw new ServiceUnavailableException(`Refund execution failed: ${request.lastError}`);
    }
  }

  async syncRefund(user: AuthUser, id: string) {
    const request: any = await this.refundRequests.findOne({ _id: id, companyId: user.companyId });
    if (!request) throw new NotFoundException('Refund request not found');
    assertResourceBranch(user, request.branchId);
    if (request.status === 'Completed') {
      return {
        request,
        refundPayment: await this.payments.findOne({
          companyId: user.companyId,
          refundRequestId: String(request._id),
        }).lean(),
      };
    }
    if (!request.providerRefundId) throw new BadRequestException('Refund has no provider refund id yet');
    const p: any = await this.payments.findOne({ _id: request.paymentId, companyId: user.companyId });
    if (!p?.providerReference) throw new BadRequestException('Original Razorpay payment reference is missing');

    const gateway: any = await this.razorpay.fetchRefund(p.providerReference, request.providerRefundId);
    request.providerStatus = gateway.status;
    request.providerResponse = gateway;
    if (gateway.status === 'failed') {
      request.status = 'Failed';
      request.lastError = 'Gateway returned failed';
      await this.addRefundAudit(request, { kind: 'sync-failed', at: new Date(), response: gateway });
      await request.save();
      return { request };
    }
    if (gateway.status === 'processed') {
      const refundPayment = await this.applyRefundLedger(user, request, gateway);
      await this.releaseAfterRefund(request);
      return {
        request: await this.refundRequests.findOne({ _id: request._id, companyId: user.companyId }).lean(),
        refundPayment,
      };
    }
    await this.addRefundAudit(request, { kind: 'sync-pending', at: new Date(), response: gateway });
    await request.save();
    return { request };
  }

  /**
   * Post the approved refund to the append-only payment ledger inside the
   * finance transaction. The refund-request id is the ledger unique key, so
   * retries cannot double-post money.
   */
  /** After a fully refunded booking commits, run the shared release matrix. */
  private async releaseAfterRefund(request: any) {
    if (!request?.bookingId) return;
    try {
      const booking: any = await this.bookings.findOne({
        _id: request.bookingId,
        companyId: request.companyId,
      });
      if (booking?.status === 'Refunded') {
        await this.state.release(booking, 'refund');
        if (booking.depositStatus === 'held') {
          const amount = round2(Number(booking.depositAmount || 0));
          await this.deposits.create({
            companyId: booking.companyId,
            branchId: booking.branchId,
            bookingId: String(booking._id),
            type: 'release',
            amount,
            method: 'refund',
            status: 'completed',
            notes: 'Deposit released with full booking refund',
            createdBy: 'system',
          }).catch(() => null);
          await this.bookings.updateOne(
            { _id: booking._id, companyId: booking.companyId },
            { $set: { depositStatus: 'released', depositReleasedAt: new Date() } },
          );
        }
      }
    } catch {
      // The reconciler will retry terminal rows that were not released.
    }
  }

  private async applyRefundLedger(user: AuthUser, request: any, gateway: any) {
    return withTransaction(this.payments.db, async (session) => {
      const existingQuery = this.payments.findOne({
        companyId: request.companyId,
        refundRequestId: String(request._id),
      });
      const existing: any = session ? await existingQuery.session(session) : await existingQuery;
      if (existing) {
        await this.refundRequests.updateOne(
          { _id: request._id, companyId: request.companyId },
          { $set: { status: 'Completed', ledgerPaymentId: String(existing._id), executedAt: new Date() } },
          session ? { session } : {},
        );
        return existing;
      }

      const paymentQuery = this.payments.findById(request.paymentId);
      const p: any = session ? await paymentQuery.session(session) : await paymentQuery;
      if (!p) throw new NotFoundException('Payment not found');
      const refundAmt = round2(Number(request.amount));
      const alreadyRefunded = await this.refundedAmountForPayment(p, session);
      const remaining = round2(Math.max(0, Number(p.amount) - alreadyRefunded));
      if (refundAmt > remaining + 0.009) {
        throw new BadRequestException(`Refund exceeds remaining balance ₹${remaining.toFixed(2)}`);
      }
      const fully = round2(alreadyRefunded + refundAmt) >= Number(p.amount) - 0.009;
      const previousAudit = Array.isArray(p.audit) ? p.audit : p.audit ? [p.audit] : [];
      p.status = fully ? 'Refunded' : 'Partially Refunded';
      p.refundedAmount = round2(alreadyRefunded + refundAmt);
      p.audit = [
        ...previousAudit,
        {
          kind: 'refund',
          amount: refundAmt,
          reason: request.reason,
          at: new Date(),
          by: user.sub,
          refundRequestId: String(request._id),
          providerRefundId: gateway?.id,
        },
      ];
      if (session) await p.save({ session });
      else await p.save();

      // A full refund releases the coupon redemption exactly once. Partial
      // refunds keep the coupon counted because the booking still used it.
      if (fully && p.couponCode) {
        await this.discounts.updateOne(
          { companyId: request.companyId, code: String(p.couponCode).toUpperCase(), usedCount: { $gt: 0 } },
          { $inc: { usedCount: -1 } },
          session ? { session } : {},
        );
      }

      const refundNumber = await this.counters.next(`payment:${request.companyId}`, 'PAY-', 6);
      let refundDoc: any;
      try {
        [refundDoc] = await this.payments.create([{
          paymentNumber: refundNumber,
          companyId: request.companyId,
          branchId: request.branchId,
          bookingId: request.bookingId,
          customerId: request.customerId,
          amount: -refundAmt,
          currency: request.currency || 'INR',
          method: p.method,
          provider: p.provider,
          providerReference: gateway?.id || undefined,
          status: 'Refunded',
          paidAt: new Date(),
          notes: request.reason ?? `Refund of ${p.paymentNumber}`,
          createdBy: user.sub,
          idempotencyKey: `refund-request:${request._id}`,
          refundOfPaymentId: String(p._id),
          refundRequestId: String(request._id),
        }], session ? { session } : {});
      } catch (e: any) {
        if (e?.code === 11000) {
          const duplicateQuery = this.payments.findOne({
            companyId: request.companyId,
            refundRequestId: String(request._id),
          });
          const duplicate: any = session ? await duplicateQuery.session(session) : await duplicateQuery;
          if (duplicate) return duplicate;
        }
        throw e;
      }

      if (request.bookingId) {
        const bookingQuery = this.bookings.findById(request.bookingId);
        const booking: any = session ? await bookingQuery.session(session) : await bookingQuery;
        if (booking) {
          const paid = Math.max(0, round2(Number(booking.paymentSummary?.paid ?? 0) - refundAmt));
          const total = booking.pricingSnapshot?.total ?? paid;
          booking.paymentSummary = { paid, balance: Math.max(0, round2(total - paid)) };
          if (fully) {
            booking.status = 'Refunded';
            booking.statusVersion = Number(booking.statusVersion ?? 0) + 1;
          }
          if (session) await booking.save({ session });
          else await booking.save();
          await this.syncInvoiceForBooking(booking, session);
        }
      }

      try {
        if (request.bookingId) {
          const refQuery = this.referrals.find({ companyId: request.companyId, qualifyingBookingId: request.bookingId });
          const refs: any[] = session ? await refQuery.session(session) : await refQuery;
          for (const ref of refs) {
            const txnQuery = this.rewardTxns.find({ companyId: request.companyId, referralId: String(ref._id) });
            const txns: any[] = session ? await txnQuery.session(session) : await txnQuery;
            for (const t of txns) {
              const alrQuery = this.rewardTxns.findOne({ companyId: request.companyId, description: `reversal:${t._id}` });
              const already = session ? await alrQuery.session(session) : await alrQuery;
              if (!already) {
                await this.rewardTxns.create([{
                  companyId: request.companyId,
                  customerId: t.customerId,
                  type: 'reversal',
                  points: -t.points,
                  balanceAfter: 0,
                  bookingId: request.bookingId,
                  referralId: String(ref._id),
                  description: `reversal:${t._id}`,
                  actor: user.sub,
                }], session ? { session } : {});
              }
            }
            ref.status = 'Rejected';
            if (session) await ref.save({ session });
            else await ref.save();
          }
        }
        const coupon = p.couponCode;
        if (coupon && p.customerId) {
          await this.discounts.updateOne(
            { companyId: request.companyId, code: String(coupon).toUpperCase() },
            { $inc: { usedCount: -1 } },
            session ? { session } : {},
          );
        }
      } catch {
        /* reversal best-effort inside txn */
      }

      await this.refundRequests.updateOne(
        { _id: request._id, companyId: request.companyId },
        {
          $set: {
            status: 'Completed',
            ledgerPaymentId: String(refundDoc._id),
            providerRefundId: gateway?.id || request.providerRefundId,
            providerStatus: gateway?.status || 'processed',
            executedBy: user.sub,
            executedAt: new Date(),
          },
          $push: {
            audit: {
              kind: 'completed',
              by: user.sub,
              at: new Date(),
              ledgerPaymentId: String(refundDoc._id),
              providerRefundId: gateway?.id,
            },
          },
        },
        session ? { session } : {},
      );
      await this.audit(request.companyId, 'payment.refunded', String(p._id), 'payment',
        { amount: refundAmt, reason: request.reason, refundRequestId: String(request._id) }, user.sub);
      await this.auditLog.write({
        companyId: request.companyId,
        branchId: request.branchId,
        actorId: user.sub,
        action: 'payment.refunded',
        entity: 'payment',
        entityId: String(p._id),
        after: {
          amount: refundAmt,
          refundRequestId: String(request._id),
          providerRefundId: gateway?.id,
          ledgerPaymentId: String(refundDoc._id),
        },
      });
      this.events.publish('payment.refunded', request.companyId, {
        paymentId: String(p._id),
        bookingId: request.bookingId,
        amount: refundAmt,
        refundRequestId: String(request._id),
        summary: `Refund ${request.refundNumber} completed`,
      });
      return refundDoc;
    });
  }

  // ---- Invoices (immutable snapshots, idempotent per booking, unique {companyId,bookingId}) ----
  async generateInvoice(user: AuthUser, bookingId: string) {
    const booking: any = await this.bookings.findById(bookingId);
    if (!booking) throw new NotFoundException('Booking not found');
    assertSameCompany(user, booking.companyId);
    assertResourceBranch(user, booking.branchId);

    const existing = await this.invoices.findOne({ companyId: user.companyId, bookingId }).lean();
    if (existing) {
      await this.syncInvoiceForBooking(booking);
      return this.invoices.findOne({ _id: (existing as any)._id, companyId: user.companyId }).lean();
    }

    const snap = booking.pricingSnapshot ?? {};
    const paid = round2(booking.paymentSummary?.paid ?? 0);
    const total = round2(snap.total ?? 0);
    const tax = round2(snap.tax ?? 0);
    const isInterstate = Boolean(snap.isInterstate);
    const cgst = isInterstate ? 0 : round2(tax / 2);
    const sgst = isInterstate ? 0 : round2(tax / 2);
    const igst = isInterstate ? round2(tax) : 0;

    // Branch-specific invoice sequence/series. Prefixes are validated against
    // the branch record, and the branch id is part of the counter key so two
    // branches can never share a sequence accidentally.
    const branch: any = booking.branchId
      ? await this.branches.findOne({ _id: booking.branchId, companyId: user.companyId }).select('code invoicePrefix gstin stateCode').lean()
      : null;
    const settings: any = await this.companySettings
      .findOne({ companyId: user.companyId })
      .select('gstin taxId stateCode')
      .lean();
    const branchCfg: any = booking.branchId
      ? await this.branchConfig.resolve(user.companyId, String(booking.branchId)).catch(() => null)
      : null;
    const effective = branchCfg?.effective ?? {};
    const rawPrefix = String(effective.invoicePrefix || branch?.invoicePrefix || branch?.code || 'INV')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9-]+/g, '-')
      .replace(/^-+|-+$/g, '');
    const seriesKey = branch?._id ? String(branch._id).slice(-6) : 'GLOBAL';
    const invoicePrefix = `${rawPrefix || 'INV'}-${seriesKey}-`;
    const invoiceNumber = await this.counters.next(
      `invoice:${user.companyId}:${seriesKey}`,
      invoicePrefix,
      6,
    );
    const invoiceLines = [...(snap.lineItems ?? [])];
    const refundableDeposit = round2(Number(booking.depositAmount || 0));
    if (refundableDeposit > 0) {
      invoiceLines.push({
        label: 'Refundable security deposit',
        amount: refundableDeposit,
        kind: 'deposit',
        refundable: true,
      } as any);
    }
    // Upsert on unique {companyId, bookingId} to survive races.
    try {
    const invoice = await this.invoices.create({
      invoiceNumber,
      currency: booking.currency || 'INR',
      locale: booking.locale || 'en-IN',
      companyId: user.companyId,
      branchId: booking.branchId,
      bookingId,
      customerId: booking.customerId,
      lineItems: invoiceLines,
      // Gross rental subtotal before discount. Never re-subtract the discount
      // for tax-inclusive snapshots: that double-counted the reduction.
      subtotal: round2(Number(snap.subtotal ?? (snap.taxInclusive ? total - tax : 0))),
      discount: round2(Number(snap.discount ?? 0)),
      taxableValue: round2(
        Math.max(0, Number(snap.subtotal ?? 0) - Number(snap.discount ?? 0)),
      ),
      damageTotal: round2(Number(snap.damageTotal ?? 0)),
      tax,
      cgst,
      sgst,
      igst,
      sacCode: '9966',
      isInterstate,
      gstin: effective.gstin || branch?.gstin || settings?.gstin || settings?.taxId || booking.customerSnapshot?.gstin,
      placeOfSupply: snap.placeOfSupplyStateCode || effective.stateCode || branch?.stateCode || settings?.stateCode,
      placeOfSupplyStateCode: snap.placeOfSupplyStateCode || effective.stateCode || branch?.stateCode || settings?.stateCode,
      total,
      paid,
      balance: Math.max(0, round2(total - paid)),
      depositAmount: Number(booking.depositAmount || 0),
      depositStatus: booking.depositStatus || 'none',
      status: paid >= total ? 'Paid' : paid > 0 ? 'Partially Paid' : 'Issued',
      issuedAt: new Date(),
      createdBy: user.sub,
    });
    await this.audit(user.companyId, 'invoice.created', String(invoice._id), 'invoice',
      { invoiceNumber, bookingId }, user.sub);
    await this.auditLog.write({ companyId: user.companyId, actorId: user.sub, action: 'invoice.created', entity: 'invoice', entityId: String(invoice._id), after: { invoiceNumber, bookingId, total } });
    this.events.publish('invoice.created', user.companyId, {
      invoiceId: String(invoice._id), invoiceNumber, bookingId, branchId: booking.branchId,
      customerId: booking.customerId,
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

  // ---- Corporate monthly billing (Phase 9) ----
  private async corporateBillingBookings(user: AuthUser, branchId?: string): Promise<any[]> {
    const filter: any = { companyId: user.companyId };
    if (branchId && branchId !== 'all') {
      assertBranchAccess(user, branchId);
      filter.branchId = String(branchId);
    } else {
      applyBranchFence(filter, user);
    }
    return this.bookings
      .find(filter)
      .select('bookingNumber customerId branchId rentalModel tripType status scheduledAt createdAt trip pricingSnapshot')
      .lean();
  }

  private async corporateMonthlyInvoices(companyId: string, period: string): Promise<any[]> {
    return this.invoices
      .find({ companyId, invoiceKind: 'corporate_monthly', billingPeriod: period })
      .lean();
  }

  /**
   * Month view for corporate monthly billing: eligible corporate bookings
   * grouped by customer, showing unbilled totals and already-issued invoices.
   */
  async corporateBillingSummary(user: AuthUser, periodRaw?: string, branchId?: string) {
    const period = resolveBillingPeriod(periodRaw);
    const [allBookings, invoices, settings] = await Promise.all([
      this.corporateBillingBookings(user, branchId),
      this.corporateMonthlyInvoices(user.companyId, period),
      this.companySettings
        .findOne({ companyId: user.companyId })
        .select('gstin taxId stateCode')
        .lean()
        .catch(() => null),
    ]);
    const periodBookings = (allBookings || []).filter(
      (booking) => isBillableCorporateBooking(booking) && billingPeriodForBooking(booking) === period,
    );
    const customerIds = Array.from(
      new Set(periodBookings.map((booking) => String(booking.customerId || '')).filter(Boolean)),
    );
    const customerDocs: any[] =
      this.customers && customerIds.length
        ? await this.customers
            .find({ companyId: user.companyId, _id: { $in: customerIds } })
            .select('name phone email corporateGst')
            .lean()
        : [];
    const customerMap = new Map(customerDocs.map((customer) => [String(customer._id), customer]));
    const billedByBooking = new Map<string, any>();
    for (const invoice of invoices || []) {
      for (const bookingId of Array.isArray(invoice.bookingIds) ? invoice.bookingIds : []) {
        billedByBooking.set(String(bookingId), invoice);
      }
    }
    const groups = new Map<string, any[]>();
    for (const booking of periodBookings) {
      const key = String(booking.customerId || 'unassigned');
      const list = groups.get(key) || [];
      list.push(booking);
      groups.set(key, list);
    }
    const customers = Array.from(groups.entries())
      .map(([customerKey, group]) => {
        const customer = customerKey === 'unassigned' ? null : customerMap.get(customerKey) || null;
        const unbilled = group.filter((booking) => !billedByBooking.has(String(booking._id)));
        const draft = buildCorporateInvoiceDraft(unbilled, customer, period, settings);
        const customerInvoices = (invoices || [])
          .filter((invoice) => String(invoice.customerId || '') === customerKey)
          .map((invoice) => ({
            _id: String(invoice._id),
            invoiceNumber: invoice.invoiceNumber,
            total: Number(invoice.total || 0),
            status: invoice.status,
            issuedAt: invoice.issuedAt,
            dueDate: invoice.dueDate,
            bookingCount: Array.isArray(invoice.bookingIds) ? invoice.bookingIds.length : 0,
          }))
          .sort((a, b) => new Date(String(b.issuedAt || 0)).getTime() - new Date(String(a.issuedAt || 0)).getTime());
        const billedTotal = round2(
          customerInvoices.reduce((sum, invoice) => sum + Number(invoice.total || 0), 0),
        );
        return {
          customerId: customerKey === 'unassigned' ? null : customerKey,
          customerName:
            customer?.name || (customerKey === 'unassigned' ? 'Unassigned bookings' : `Customer ${customerKey}`),
          gstin: draft.gstin || customer?.corporateGst?.gstin || null,
          bookingCount: group.length,
          unbilledCount: unbilled.length,
          billedCount: group.length - unbilled.length,
          unbilled: {
            subtotal: draft.subtotal,
            discount: draft.discount,
            tax: draft.tax,
            total: draft.total,
            lineItems: draft.lineItems,
          },
          billedTotal,
          invoices: customerInvoices,
        };
      })
      .sort((a, b) => a.customerName.localeCompare(b.customerName));
    return {
      period,
      customers,
      totals: {
        customers: customers.length,
        bookings: periodBookings.length,
        unbilledBookings: customers.reduce((sum, row) => sum + row.unbilledCount, 0),
        unbilledTotal: round2(customers.reduce((sum, row) => sum + row.unbilled.total, 0)),
        billedTotal: round2(customers.reduce((sum, row) => sum + row.billedTotal, 0)),
      },
    };
  }

  /**
   * Generate a consolidated monthly GST invoice for one customer's unbilled
   * corporate bookings in a billing period. Bookings already included in an
   * earlier corporate invoice are skipped, so repeating the call is safe.
   */
  async generateCorporateInvoice(user: AuthUser, dto: any) {
    const customerId = String(dto?.customerId ?? '').trim();
    if (!customerId) throw new BadRequestException('customerId is required');
    if (!/^[0-9a-fA-F]{24}$/.test(customerId)) {
      throw new BadRequestException('Invalid customerId');
    }
    const period = resolveBillingPeriod(dto?.period);
    const branchId = dto?.branchId && dto.branchId !== 'all' ? String(dto.branchId) : undefined;
    if (branchId) assertBranchAccess(user, branchId);
    if (!this.customers) throw new BadRequestException('Customer billing is not available');
    const customer: any = await this.customers
      .findOne({ _id: customerId, companyId: user.companyId })
      .lean();
    if (!customer) throw new NotFoundException('Customer not found');

    const allBookings = await this.corporateBillingBookings(user, branchId);
    const eligible = (allBookings || []).filter(
      (booking) =>
        String(booking.customerId || '') === customerId &&
        isBillableCorporateBooking(booking) &&
        billingPeriodForBooking(booking) === period,
    );
    if (!eligible.length) {
      throw new BadRequestException(`No corporate bookings found for this customer in ${period}`);
    }
    const existingInvoices = await this.corporateMonthlyInvoices(user.companyId, period);
    const billedIds = new Set<string>();
    for (const invoice of existingInvoices || []) {
      for (const bookingId of Array.isArray(invoice.bookingIds) ? invoice.bookingIds : []) {
        billedIds.add(String(bookingId));
      }
    }
    const unbilled = eligible.filter((booking) => !billedIds.has(String(booking._id)));
    if (!unbilled.length) {
      throw new BadRequestException(
        `All corporate bookings for this customer are already invoiced for ${period}`,
      );
    }
    const settings: any = await this.companySettings
      .findOne({ companyId: user.companyId })
      .select('gstin taxId stateCode')
      .lean()
      .catch(() => null);
    const draft = buildCorporateInvoiceDraft(unbilled, customer, period, settings);
    const invoiceNumber = await this.counters.next(
      `corporate-invoice:${user.companyId}:${period}`,
      `CORP-${period.replace('-', '')}-`,
      4,
    );
    const issuedAt = new Date();
    let dueDate = corporateInvoiceDueDate(period, issuedAt);
    if (dto?.dueDate !== undefined && dto.dueDate !== null && String(dto.dueDate).trim() !== '') {
      const parsed = new Date(String(dto.dueDate));
      if (Number.isNaN(parsed.getTime())) throw new BadRequestException('Invalid dueDate');
      dueDate = parsed;
    }
    const sameBranch = unbilled.every(
      (booking) => String(booking.branchId || '') === String(unbilled[0].branchId || ''),
    )
      ? unbilled[0].branchId
      : undefined;
    const invoice = await this.invoices.create({
      invoiceNumber,
      currency: 'INR',
      locale: 'en-IN',
      companyId: user.companyId,
      branchId: branchId || sameBranch,
      customerId,
      invoiceKind: 'corporate_monthly',
      billingPeriod: period,
      bookingIds: draft.bookingIds,
      lineItems: draft.lineItems,
      subtotal: draft.subtotal,
      discount: draft.discount,
      taxableValue: draft.taxableValue,
      damageTotal: 0,
      tax: draft.tax,
      cgst: draft.cgst,
      sgst: draft.sgst,
      igst: draft.igst,
      sacCode: draft.sacCode,
      isInterstate: draft.isInterstate,
      ...(draft.gstin ? { gstin: draft.gstin } : {}),
      ...(draft.placeOfSupply
        ? { placeOfSupply: draft.placeOfSupply, placeOfSupplyStateCode: draft.placeOfSupply }
        : {}),
      total: draft.total,
      paid: 0,
      balance: draft.total,
      depositAmount: 0,
      depositStatus: 'none',
      status: 'Issued',
      dueDate,
      issuedAt,
      createdBy: user.sub,
    });
    await this.audit(
      user.companyId,
      'invoice.created',
      String(invoice._id),
      'invoice',
      { invoiceNumber, customerId, period, bookingIds: draft.bookingIds, total: draft.total, corporate: true },
      user.sub,
    );
    await this.auditLog
      .write({
        companyId: user.companyId,
        branchId: branchId || sameBranch,
        actorId: user.sub,
        action: 'invoice.corporate_monthly_generated',
        entity: 'invoice',
        entityId: String(invoice._id),
        before: null,
        after: {
          invoiceNumber,
          customerId,
          period,
          bookingIds: draft.bookingIds,
          total: draft.total,
        },
      })
      .catch(() => undefined);
    this.events.publish('invoice.created', user.companyId, {
      invoiceId: String(invoice._id),
      invoiceNumber,
      customerId,
      branchId: branchId || sameBranch,
      total: draft.total,
      summary: `Corporate invoice ${invoiceNumber} issued for ${period} (${draft.total})`,
    });
    return invoice;
  }

  async issueCreditNote(user: AuthUser, invoiceId: string, amount?: number, reason?: string) {
    const invoice: any = await this.invoices.findOne({ _id: invoiceId, companyId: user.companyId });
    if (!invoice) throw new NotFoundException('Invoice not found');
    assertResourceBranch(user, invoice.branchId);
    const total = round2(Number(invoice.total || 0));
    const already = await this.creditNotes.aggregate([
      { $match: { companyId: user.companyId, invoiceId: String(invoice._id), status: { $ne: 'Void' } } },
      { $group: { _id: null, total: { $sum: '$amount' } } },
    ]);
    const credited = round2(Number(already?.[0]?.total || 0));
    const available = round2(Math.max(0, total - credited));
    const credit = round2(Number(amount ?? available) || 0);
    if (credit <= 0 || credit - available > 0.009) {
      throw new BadRequestException(`Credit amount must be between 0 and ${available}`);
    }
    const ratio = total > 0 ? credit / total : 0;
    const number = await this.counters.next(`credit-note:${user.companyId}`, 'CN-', 6);
    const note = await this.creditNotes.create({
      companyId: user.companyId,
      branchId: invoice.branchId,
      creditNoteNumber: number,
      invoiceId: String(invoice._id),
      invoiceNumber: invoice.invoiceNumber,
      bookingId: invoice.bookingId,
      customerId: invoice.customerId,
      amount: credit,
      cgst: round2(Number(invoice.cgst || 0) * ratio),
      sgst: round2(Number(invoice.sgst || 0) * ratio),
      igst: round2(Number(invoice.igst || 0) * ratio),
      tax: round2(Number(invoice.tax || 0) * ratio),
      reason: reason || 'Invoice adjustment',
      status: 'Issued',
      issuedAt: new Date(),
      createdBy: user.sub,
    });
    await this.audit(user.companyId, 'invoice.credit_note', String(note._id), 'creditNote',
      { invoiceId: String(invoice._id), amount: credit, reason }, user.sub);
    await this.auditLog.write({
      companyId: user.companyId,
      branchId: invoice.branchId,
      actorId: user.sub,
      action: 'invoice.credit_note',
      entity: 'creditNote',
      entityId: String(note._id),
      after: { invoiceId: String(invoice._id), amount: credit, reason },
    });
    this.events.publish('invoice.credit_note', user.companyId, {
      creditNoteId: String(note._id),
      invoiceId: String(invoice._id),
      amount: credit,
      summary: `Credit note ${number} issued`,
    });
    return note;
  }

  listCreditNotes(user: AuthUser, q: any) {
    const filter: any = { companyId: user.companyId };
    applyBranchFence(filter, user);
    if (q?.invoiceId) filter.invoiceId = String(q.invoiceId);
    return this.creditNotes.find(filter).sort({ createdAt: -1 }).limit(200).lean();
  }

  listInvoices(user: AuthUser, q: any) {
    const page = parseInt(q.page ?? '1', 10) || 1;
    const limit = Math.min(parseInt(q.limit ?? '20', 10) || 20, 100);
    const filter: any = { companyId: user.companyId };
    if (q.bookingId) filter.bookingId = q.bookingId;
    if (q.status) filter.status = q.status;
    if (q.branchId && q.branchId !== 'all') {
      assertBranchAccess(user, q.branchId);
      filter.branchId = q.branchId;
    } else {
      applyBranchFence(filter, user);
    }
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
      companyId,
      customerId,
      status: { $in: ['Paid', 'Partially Refunded'] },
      couponCode: code.toUpperCase(),
    });
  }

  async assertCouponUsable(companyId: string, code: string, customerId: string, amount: number): Promise<void> {
    const result = await this.validateCoupon(companyId, {
      code,
      amount,
      customerId,
    } as ValidateCouponDto);
    if (!result.eligible) throw new BadRequestException(result.reason);
  }

  /** Returns eligibility + reason + discount + final total. Never mutates. */
  async validateCoupon(companyId: string, dto: ValidateCouponDto) {
    const normalizedCode = String(dto.code || '').trim().toUpperCase();
    if (normalizedCode === RIDE_PASS_RENTAL_COUPON_CODE) {
      const amount = Number(dto.amount);
      if (!Number.isFinite(amount) || amount < 0) {
        return { eligible: false, reason: 'Invalid amount', discount: 0, total: amount };
      }
      const customerId = String(dto.customerId || '').trim();
      if (!this.passEntitlements || !customerId) {
        return {
          eligible: false,
          reason: 'WheelHouse Pass rental coupon requires a signed-in customer with an active pass',
          discount: 0,
          total: amount,
        };
      }
      const evaluation = await this.passEntitlements
        .evaluateRentalCoupon({
          companyId,
          customerId,
          bookingSubtotalPaise: Math.round(amount * 100),
          env: process.env,
        })
        .then((result) => result.evaluation)
        .catch(() => null);
      if (!evaluation || !evaluation.allowed) {
        return {
          eligible: false,
          reason: `WheelHouse Pass rental coupon is not eligible (${evaluation?.reasonCode || 'PASS_COUPON_NOT_ELIGIBLE'})`,
          discount: 0,
          total: amount,
        };
      }
      const discount = round2(evaluation.discountPaise / 100);
      return {
        eligible: true,
        reason: 'OK',
        discount,
        total: round2(amount - discount),
      };
    }
    const d: any = await this.discounts
      .findOne({ companyId, code: normalizedCode, active: true })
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
    const now = new Date();
    const q = this.discounts.updateOne(
      {
        companyId,
        code: code.toUpperCase(),
        active: true,
        $and: [
          { $or: [{ validFrom: { $exists: false } }, { validFrom: null }, { validFrom: { $lte: now } }] },
          { $or: [{ validTo: { $exists: false } }, { validTo: null }, { validTo: { $gte: now } }] },
          {
            $or: [
              { usageLimit: { $exists: false } },
              { usageLimit: null },
              { usageLimit: 0 },
              { $expr: { $lt: [{ $ifNull: ['$usedCount', 0] }, '$usageLimit'] } },
            ],
          },
        ],
      },
      {
        $inc: { usedCount: 1 },
        ...(customerId ? { $addToSet: { usedByCustomerIds: customerId } } : {}),
      },
      session ? { session } : {},
    );
    const result = await q;
    if (!result.matchedCount) {
      throw new BadRequestException('Coupon is no longer usable (expired or usage limit reached)');
    }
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
  private async refreshCatalogue(companyId: string) {
    // Public offers read the projection. Rebuild after the write so an
    // admin edit is visible immediately; a failure must not fail the write
    // (the 10-minute scheduler is the safety net).
    await this.catalogue.rebuild(companyId).catch(() => null);
  }

  async createOffer(companyId: string, dto: CreateOfferDto) {
    const offer = await this.offers.create({
      companyId,
      ...dto,
      validFrom: dto.validFrom ? new Date(dto.validFrom) : undefined,
      validTo: dto.validTo ? new Date(dto.validTo) : undefined,
      status: 'active',
    });
    await this.refreshCatalogue(companyId);
    return offer;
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
    await this.refreshCatalogue(companyId);
    return o;
  }

  // ---- Accounting export ----
  async accountingExport(user: AuthUser, q: any = {}) {
    const to = q.to ? new Date(q.to) : new Date();
    const from = q.from ? new Date(q.from) : new Date(to.getTime() - 30 * 86_400_000);
    if (!Number.isFinite(from.getTime()) || !Number.isFinite(to.getTime())) {
      throw new BadRequestException('from and to must be valid dates');
    }
    const [invoices, payments, expenses] = await Promise.all([
      this.invoices
        .find({ companyId: user.companyId, issuedAt: { $gte: from, $lte: to } })
        .sort({ issuedAt: 1 })
        .lean(),
      this.payments
        .find({
          companyId: user.companyId,
          $or: [
            { paidAt: { $gte: from, $lte: to } },
            { createdAt: { $gte: from, $lte: to } },
          ],
        })
        .sort({ paidAt: 1, createdAt: 1 })
        .lean(),
      this.expenses
        .find({ companyId: user.companyId, date: { $gte: from, $lte: to } })
        .sort({ date: 1 })
        .lean(),
    ]);
    const rows: any[] = [];
    for (const invoice of invoices as any[]) {
      rows.push({
        date: invoice.issuedAt || invoice.createdAt,
        type: 'invoice',
        reference: invoice.invoiceNumber,
        party: invoice.customerId || '',
        description: `Invoice ${invoice.invoiceNumber}`,
        debitAccount: 'Accounts Receivable',
        creditAccount: 'Service Revenue',
        amount: Number(invoice.subtotal || 0),
        tax: Number(invoice.tax || 0),
        total: Number(invoice.total || 0),
      });
    }
    for (const payment of payments as any[]) {
      const amount = Number(payment.amount || 0) - Number(payment.refundedAmount || 0);
      if (amount <= 0) continue;
      rows.push({
        date: payment.paidAt || payment.createdAt,
        type: 'payment',
        reference: payment.paymentNumber,
        party: payment.customerId || '',
        description: `Payment ${payment.paymentNumber} (${payment.method || 'payment'})`,
        debitAccount: 'Bank',
        creditAccount: 'Accounts Receivable',
        amount: round2(amount),
        tax: 0,
        total: round2(amount),
      });
    }
    for (const expense of expenses as any[]) {
      rows.push({
        date: expense.date || expense.createdAt,
        type: 'expense',
        reference: expense.expenseRef,
        party: expense.vendorName || '',
        description: `${expense.title} (${expense.category})`,
        debitAccount: `Expense: ${expense.category}`,
        creditAccount: 'Bank',
        amount: Number(expense.amount || 0),
        tax: 0,
        total: Number(expense.amount || 0),
      });
    }
    rows.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
    const header = ['date', 'type', 'reference', 'party', 'description', 'debitAccount', 'creditAccount', 'amount', 'tax', 'total'];
    const escape = (value: any) => {
      const text = value == null ? '' : String(value);
      return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
    };
    const csv = [
      header.join(','),
      ...rows.map((row) =>
        header.map((key) => escape(key === 'date' ? new Date(row.date).toISOString().slice(0, 10) : row[key])).join(','),
      ),
    ].join('\n');
    return {
      success: true,
      from: from.toISOString(),
      to: to.toISOString(),
      provider: String(q.provider || 'generic'),
      count: rows.length,
      rows,
      csv,
      filename: `accounting-${String(q.provider || 'generic')}-${from.toISOString().slice(0, 10)}-${to.toISOString().slice(0, 10)}.csv`,
    };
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
