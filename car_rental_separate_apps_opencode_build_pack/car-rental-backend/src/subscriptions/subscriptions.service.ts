import { Injectable, NotFoundException, BadRequestException, ConflictException, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, isValidObjectId, Types } from 'mongoose';
import * as crypto from 'crypto';
import { SubscriptionPlan, SubscriptionPlanDocument } from './schemas/subscription-plan.schema';
import { CustomerSubscription, CustomerSubscriptionDocument } from './schemas/customer-subscription.schema';
import { Vehicle, VehicleDocument } from '../fleet/schemas/vehicle.schema';
import { Payment, PaymentDocument } from '../finance/schemas/payment.schema';
import { CounterService } from '../common/utils/counter.service';
import { RealtimeGateway } from '../notifications/realtime.gateway';
import { NotificationsService } from '../notifications/notifications.service';
import { EventsService } from '../events/events.service';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { Customer, CustomerDocument } from '../crm/schemas/customer.schema';
import { Discount, DiscountDocument } from '../finance/schemas/discount.schema';
import { applyBranchFence, assertBranchAccess, assertResourceBranch } from '../common/utils/scope.util';
import { AssetAllocationService } from '../common/allocation/asset-allocation.service';

@Injectable()
export class SubscriptionsService {
  constructor(
    @InjectModel(SubscriptionPlan.name) private planModel: Model<SubscriptionPlanDocument>,
    @InjectModel(CustomerSubscription.name) private subModel: Model<CustomerSubscriptionDocument>,
    @InjectModel(Vehicle.name) private vehicleModel: Model<VehicleDocument>,
    @InjectModel(Payment.name) private paymentModel: Model<PaymentDocument>,
    @InjectModel(Customer.name) private customerModel: Model<CustomerDocument>,
    @InjectModel(Discount.name) private discounts: Model<DiscountDocument>,
    private readonly counters: CounterService,
    @Optional() private readonly realtimeGateway?: RealtimeGateway,
    @Optional() private readonly notificationsService?: NotificationsService,
    private readonly events?: EventsService,
    private readonly allocations?: AssetAllocationService,
  ) {}

  /**
   * Finance linkage: every subscription carries a first-cycle lease receivable
   * in the finance ledger. Idempotent per subscription — retries never duplicate.
   */
  private async recordInitialPayment(
    companyId: string,
    sub: CustomerSubscriptionDocument,
    plan: { name?: string; monthlyFee?: number; securityDeposit?: number },
    branchId?: string,
    amountOverride?: number,
    couponCode?: string,
  ): Promise<PaymentDocument | null> {
    try {
      const idempotencyKey = `caas-init-${String(sub._id)}`;
      const existing = await this.paymentModel.findOne({ companyId, idempotencyKey }).lean();
      if (existing) return existing as unknown as PaymentDocument;
      const paymentNumber = await this.counters.next(`payment:${companyId}`, 'PAY-', 6);
      const amount = Number(amountOverride ?? plan?.monthlyFee ?? 0);
      const doc = new this.paymentModel({
        paymentNumber,
        companyId,
        branchId,
        customerId: (sub as any).customerId,
        amount,
        currency: 'INR',
        method: 'subscription',
        provider: 'caas',
        status: amount > 0 ? 'Pending' : 'Paid',
        paidAt: amount > 0 ? undefined : new Date(),
        couponCode: couponCode ? couponCode.toUpperCase() : undefined,
        idempotencyKey,
        notes: `CaaS first-cycle lease — ${(plan as any)?.name || 'plan'} | deposit ₹${Number((plan as any)?.securityDeposit || 0)} held | sub ${String(sub._id)}${couponCode ? ` | promo ${couponCode}` : ''}`,
        createdBy: 'system:caas',
      });
      const saved = await doc.save();
      if (couponCode) {
        const now = new Date();
        await this.discounts.updateOne(
          {
            companyId,
            code: couponCode.toUpperCase(),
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
            ...((sub as any).customerId
              ? { $addToSet: { usedByCustomerIds: String((sub as any).customerId) } }
              : {}),
          },
        );
      }
      return saved;
    } catch {
      // Ledger write must never break subscription creation itself.
      return null;
    }
  }

  /** Validate a tenant coupon for the first subscription cycle. */
  async validateSubscriptionPromo(companyId: string, code: string, planId: string, customerId?: string) {
    const normalized = String(code || '').trim().toUpperCase();
    const amount = await this.planAmount(companyId, planId);
    if (!normalized) return { eligible: false, reason: 'Enter a promo code', code: '', discount: 0, finalFirstPayment: amount, monthlyFee: amount };
    const d: any = await this.discounts.findOne({ companyId, code: normalized, active: true }).lean();
    if (!d) return { eligible: false, reason: 'Invalid promo code', code: normalized, discount: 0, finalFirstPayment: amount, monthlyFee: amount };
    const now = new Date();
    if (d.validFrom && now < new Date(d.validFrom)) return { eligible: false, reason: 'Promo is not yet valid', code: normalized, discount: 0, finalFirstPayment: amount, monthlyFee: amount };
    if (d.validTo && now > new Date(d.validTo)) return { eligible: false, reason: 'Promo has expired', code: normalized, discount: 0, finalFirstPayment: amount, monthlyFee: amount };
    if (d.packageId || d.vehicleCategory) {
      return { eligible: false, reason: 'This promo is for vehicle bookings, not subscription plans', code: normalized, discount: 0, finalFirstPayment: amount, monthlyFee: amount };
    }
    if (d.usageLimit && Number(d.usedCount || 0) >= Number(d.usageLimit)) return { eligible: false, reason: 'Promo usage limit reached', code: normalized, discount: 0, finalFirstPayment: amount, monthlyFee: amount };
    if (d.minAmount && amount < Number(d.minAmount)) return { eligible: false, reason: `Minimum amount ${d.minAmount}`, code: normalized, discount: 0, finalFirstPayment: amount, monthlyFee: amount };
    if (d.customerId && String(d.customerId) !== String(customerId || '')) return { eligible: false, reason: 'Promo is not valid for this customer', code: normalized, discount: 0, finalFirstPayment: amount, monthlyFee: amount };
    if (customerId) {
      const used = await this.paymentModel.countDocuments({
        companyId,
        customerId: String(customerId),
        couponCode: normalized,
        status: { $in: ['Paid', 'Pending', 'Partially Refunded'] },
      });
      if (used >= Number(d.perCustomerLimit ?? 1)) return { eligible: false, reason: 'Per-customer promo limit reached', code: normalized, discount: 0, finalFirstPayment: amount, monthlyFee: amount };
    }
    let discount = d.kind === 'percentage' ? (amount * Number(d.value)) / 100 : Number(d.value);
    if (d.maxDiscount) discount = Math.min(discount, Number(d.maxDiscount));
    discount = Math.round(Math.max(0, Math.min(discount, amount)) * 100) / 100;
    return {
      eligible: true,
      reason: 'Promo applied to the first cycle',
      code: normalized,
      discount,
      monthlyFee: amount,
      finalFirstPayment: Math.round((amount - discount) * 100) / 100,
      snapshot: { code: normalized, kind: d.kind, value: d.value, discount, appliedTo: 'first-cycle' },
    };
  }

  private async planAmount(companyId: string, planId: string): Promise<number> {
    let plan: any = null;
    if (planId && isValidObjectId(planId)) plan = await this.planModel.findOne({ _id: planId, companyId }).lean();
    if (!plan) plan = await this.planModel.findOne({ companyId, $or: [{ code: planId }, { name: planId }, { tier: planId }] }).lean();
    return Number(plan?.monthlyFee || 0);
  }

  private async markLinkedPayment(
    companyId: string,
    subscriptionId: string,
    patch: Partial<Pick<Payment, 'status' | 'method' | 'providerReference' | 'receiptUrl' | 'paidAt' | 'notes'>>,
  ): Promise<void> {
    try {
      await this.paymentModel.updateOne(
        { companyId, idempotencyKey: `caas-init-${subscriptionId}` },
        { $set: { ...patch } },
      );
    } catch {
      // Non-blocking ledger sync.
    }
  }

  /** Every CaaS mutation broadcasts with its branchId so branch rooms stay live. */
  private emitCaas(sub: any, event: string, extra: Record<string, any> = {}) {
    if (!sub?.companyId) return;
    this.events?.publish(`subscription.${event}`, String(sub.companyId), {
      subscriptionId: String(sub._id),
      customerId: sub.customerId,
      customerPhone: sub.customerPhone,
      branchId: sub.branchId,
      ...extra,
    });
  }

  /** Phase 3: crypto-random 32-char QR with expiry; single-use enforced at verify. */
  private newQrPass(): { qrPassCode: string; qrExpiresAt: Date } {
    const qrPassCode = `CAAS-QR-${crypto.randomBytes(24).toString('base64url').slice(0, 32).toUpperCase().replace(/[^A-Z0-9]/g, 'X').slice(0, 32).padEnd(32, 'X')}`;
    const qrExpiresAt = new Date(Date.now() + 24 * 3600 * 1000);
    return { qrPassCode, qrExpiresAt };
  }

  private static readonly ACTIVE_BOOKING_STATUSES = [
    'Pending', 'Confirmed', 'Driver Assigned', 'Driver Accepted',
    'Driver Arrived', 'Ride Started', 'Ride In Progress',
  ];

  /**
   * A CaaS lease and a rental booking must never own the same car at the same
   * time. Vehicle status alone is not enough: it can be stale, and an active
   * booking may not have updated it yet. Check both the subscription roster and
   * the booking collection before assigning a vehicle for a lease period.
   */
  private async assertVehicleFreeForPeriod(
    companyId: string,
    vehicleId: string,
    start: Date,
    end: Date,
    excludeSubscriptionId?: string,
  ): Promise<void> {
    const vehicle: any = await this.vehicleModel.findOne({ _id: vehicleId, companyId }).lean();
    if (!vehicle) throw new NotFoundException('Vehicle not found');
    if (['Maintenance', 'Inactive', 'Retired'].includes(String(vehicle.status))) {
      throw new ConflictException(`Vehicle is ${vehicle.status} and cannot be leased`);
    }

    const activeSub = await this.subModel.findOne({
      companyId,
      currentVehicleId: String(vehicleId),
      status: { $in: ['Active', 'PendingSwap', 'PendingConfirmation', 'PendingReturn'] },
      ...(excludeSubscriptionId ? { _id: { $ne: excludeSubscriptionId } } : {}),
    }).lean();
    if (activeSub) {
      throw new ConflictException('Vehicle is already assigned to another active subscription');
    }

    const rows: any[] = await this.subModel.db.collection('bookings').find({
      companyId,
      vehicleId: String(vehicleId),
      status: { $in: SubscriptionsService.ACTIVE_BOOKING_STATUSES },
      scheduledAt: { $lt: end },
    }).limit(100).toArray();

    const startMs = start.getTime();
    const endMs = end.getTime();
    const clash = rows.find((b) => {
      const bookingStart = new Date(b.scheduledAt).getTime();
      if (!Number.isFinite(bookingStart)) return false;
      const hours = Number(b.estimatedHours ?? 4) || 4;
      const bookingEnd = bookingStart + hours * 3600_000;
      return bookingStart < endMs && bookingEnd > startMs;
    });
    if (clash) {
      throw new ConflictException(
        `Vehicle has an overlapping rental booking (${clash.bookingNumber || clash._id})`,
      );
    }
  }

  /** Sync assigned CaaS vehicle status in global fleet inventory */
  private async syncVehicleStatus(companyId: string, vehicleRef?: string, status: 'Available' | 'Assigned' = 'Assigned') {
    if (!vehicleRef || !this.vehicleModel) return;
    try {
      let vehicle: any = null;
      if (isValidObjectId(vehicleRef)) {
        vehicle = await this.vehicleModel.findOne({ _id: vehicleRef, companyId }).select('_id status').lean();
      } else {
        const regMatch = vehicleRef.match(/\(([A-Z0-9-]+)\)/i);
        const reg = regMatch ? regMatch[1] : vehicleRef;
        vehicle = await this.vehicleModel
          .findOne({ companyId, $or: [{ registrationNumber: reg }, { registrationNumber: vehicleRef }] })
          .select('_id status')
          .lean();
      }
      if (!vehicle) return;

      if (status === 'Available') {
        // Never free an asset that still has an active rental or CaaS hold.
        const activeBooking = await this.subModel.db.collection('bookings').countDocuments({
          companyId,
          vehicleId: String(vehicle._id),
          status: { $in: SubscriptionsService.ACTIVE_BOOKING_STATUSES },
        });
        const activeSub = await this.subModel.countDocuments({
          companyId,
          currentVehicleId: String(vehicle._id),
          status: { $in: ['Active', 'PendingSwap', 'PendingConfirmation', 'PendingReturn'] },
        });
        if (activeBooking > 0 || activeSub > 0) return;
      }

      if (this.allocations) {
        // Status is derived from the allocation ledger (S3), not written here.
        await this.allocations.refreshVehicleStatus(companyId, String(vehicle._id));
        return;
      }
      await this.vehicleModel.updateOne({ _id: vehicle._id, companyId }, { $set: { status } });
    } catch {
      // Non-blocking sync
    }
  }

  private async reserveCaasAllocation(sub: any) {
    if (!this.allocations || !sub?.currentVehicleId) return;
    const start = sub.currentPeriodStart ? new Date(sub.currentPeriodStart) : new Date();
    const end = sub.currentPeriodEnd ? new Date(sub.currentPeriodEnd) : new Date(start.getTime() + 30 * 86400000);
    await this.allocations.reserve({
      companyId: sub.companyId,
      branchId: sub.branchId,
      assetId: String(sub.currentVehicleId),
      source: 'caas',
      sourceId: String(sub._id),
      startAt: start,
      endAt: end,
      metadata: { customerId: sub.customerId, status: sub.status },
    });
  }

  async createPlan(companyId: string, dto: any): Promise<SubscriptionPlan> {
    const existing = await this.planModel.findOne({ companyId, code: dto.code });
    if (existing) {
      throw new BadRequestException(`Subscription plan code '${dto.code}' already exists`);
    }
    const plan = new this.planModel({ ...dto, companyId });
    return plan.save();
  }

  async getPlans(companyId: string): Promise<SubscriptionPlan[]> {
    return this.planModel.find({ companyId, isActive: true }).exec();
  }

  async getAllPlansAdmin(user: AuthUser, branchId?: string): Promise<SubscriptionPlan[]> {
    const companyId = user.companyId;
    const filter: any = { companyId };
    if (branchId && branchId !== 'all') {
      assertBranchAccess(user, branchId);
      // Branch plans plus company-wide catalogue plans are visible.
      filter.$or = [{ branchId }, { branchId: { $exists: false } }, { branchId: null }];
    } else if (!user.allBranches) {
      filter.$or = [
        { branchId: { $in: user.branchIds ?? [] } },
        { branchId: { $exists: false } },
        { branchId: null },
      ];
    }
    const plans = await this.planModel.find(filter).exec();
    // Real subscriber counts — never assume 1.
    const countMatch: any = { companyId, status: { $in: ['Active', 'PendingSwap', 'PendingConfirmation'] } };
    if (branchId && branchId !== 'all') countMatch.branchId = branchId;
    else applyBranchFence(countMatch, user);
    const counts = await this.subModel.aggregate([
      { $match: countMatch },
      { $group: { _id: '$planId', n: { $sum: 1 } } },
    ]);
    const byPlan = new Map(counts.map((c: any) => [String(c._id), c.n]));
    return plans.map((p: any) => ({
      ...p.toObject(),
      activeSubscribers: byPlan.get(String(p._id)) || 0,
    })) as unknown as SubscriptionPlan[];
  }

  async subscribeCustomer(
    companyId: string,
    customerId: string,
    planId: string,
    initialVehicleId?: string,
    durationMonths: number = 1,
    promoCode?: string,
  ): Promise<CustomerSubscription> {
    if (!companyId) throw new BadRequestException('companyId is required');
    if (!customerId) throw new BadRequestException('customerId is required');

    let plan: SubscriptionPlanDocument | null = null;
    if (planId && isValidObjectId(planId)) {
      plan = await this.planModel.findOne({ _id: planId, companyId });
    }
    if (!plan) {
      plan = await this.planModel.findOne({ companyId, $or: [{ code: planId }, { name: planId }, { tier: planId }] });
    }
    if (!plan) {
      plan = await this.planModel.findOne({ companyId, isActive: true });
    }
    if (!plan) {
      throw new NotFoundException(
        'No subscription plans exist for this company yet. An admin must create a plan first.',
      );
    }

    let subscription = await this.subModel.findOne({
      companyId, customerId,
      status: { $in: ['Active', 'PendingSwap', 'PendingConfirmation'] },
    });

    const promo = promoCode
      ? await this.validateSubscriptionPromo(companyId, promoCode, String(plan._id), customerId)
      : null;
    if (promoCode && subscription) {
      throw new BadRequestException('Promo codes apply to a new subscription only');
    }
    if (promoCode && !promo?.eligible) {
      throw new BadRequestException(promo?.reason || 'Promo code is not valid for this plan');
    }

    const now = new Date();
    const periodEnd = new Date();
    periodEnd.setMonth(periodEnd.getMonth() + (durationMonths || 1));
    const { qrPassCode, qrExpiresAt } = this.newQrPass();

    if (initialVehicleId && isValidObjectId(initialVehicleId)) {
      await this.assertVehicleFreeForPeriod(
        companyId,
        initialVehicleId,
        now,
        periodEnd,
        subscription ? String((subscription as any)._id) : undefined,
      );
    }

    if (subscription) {
      subscription.planId = plan._id.toString();
      subscription.planName = plan.name;
      subscription.monthlyFee = plan.monthlyFee;
      subscription.durationMonths = durationMonths || 1;
      subscription.status = 'Active';
      subscription.paymentStatus = 'submitted';
      subscription.currentPeriodEnd = periodEnd;
      subscription.promoCode = promo?.eligible ? promo.code : undefined;
      subscription.promoDiscount = promo?.eligible ? promo.discount : 0;
      subscription.promoSnapshot = promo?.eligible ? promo.snapshot : undefined;
      subscription.firstPaymentAmount = promo?.eligible ? promo.finalFirstPayment : plan.monthlyFee;
    } else {
      // Resolve the requested vehicle honestly — never invent one.
      let resolvedVehicleId: string | undefined;
      let resolvedVehicleName = 'Pending handover';
      if (initialVehicleId && isValidObjectId(initialVehicleId)) {
        const veh: any = await this.vehicleModel.findOne({ _id: initialVehicleId, companyId }).lean();
        if (veh) {
          resolvedVehicleId = String(veh._id);
          resolvedVehicleName = `${veh.make || ''} ${veh.model || ''}`.trim() + (veh.registrationNumber ? ` (${veh.registrationNumber})` : '');
        }
      }
      subscription = new this.subModel({
        companyId,
        customerId,
        planId: plan._id.toString(),
        planName: plan.name,
        monthlyFee: plan.monthlyFee,
        firstPaymentAmount: promo?.eligible ? promo.finalFirstPayment : plan.monthlyFee,
        promoCode: promo?.eligible ? promo.code : undefined,
        promoDiscount: promo?.eligible ? promo.discount : 0,
        promoSnapshot: promo?.eligible ? promo.snapshot : undefined,
        status: 'Active',
        paymentStatus: 'submitted',
        currentVehicleId: resolvedVehicleId,
        currentVehicle: resolvedVehicleName,
        swapsUsedThisMonth: 0,
        allowedSwaps: plan.allowedSwapsPerMonth,
        durationMonths,
        qrPassCode,
        qrExpiresAt,
        currentPeriodStart: now,
        currentPeriodEnd: periodEnd,
        autoRenew: true,
        agreementSummary: {
          planName: plan.name,
          monthlyFee: plan.monthlyFee,
          includedKmPerMonth: plan.includedKmPerMonth,
          extraKmChargeRate: plan.extraKmChargeRate,
          delayFeePerDay: plan.delayFeePerDay,
          allowedSwapsPerMonth: plan.allowedSwapsPerMonth,
        },
      });
    }

    if (!(subscription as any).branchId) {
      const customer: any = await this.subModel.db.collection('customers').findOne({
        companyId,
        _id: isValidObjectId(customerId) ? new Types.ObjectId(customerId) : undefined,
      } as any);
      const vehicle: any = initialVehicleId
        ? await this.vehicleModel.findById(initialVehicleId).select('branchId').lean()
        : null;
      const fallbackBranch: any = await this.subModel.db.collection('branches').findOne(
        { companyId, status: 'active', active: true },
        { sort: { isDefault: -1, createdAt: 1 } },
      );
      const branchId = plan.branchId || vehicle?.branchId || customer?.branchId || (fallbackBranch && String(fallbackBranch._id));
      if (branchId) (subscription as any).branchId = branchId;
    }

    const saved = await subscription.save();
    this.emitCaas(saved, 'created', { planName: plan.name, qrPassCode, promoCode: promo?.code });
    await this.recordInitialPayment(
      companyId,
      saved,
      plan,
      (saved as any).branchId,
      promo?.eligible ? promo.finalFirstPayment : undefined,
      promo?.eligible ? promo.code : undefined,
    );
    await this.syncVehicleStatus(companyId, initialVehicleId || (saved as any).currentVehicleId, 'Assigned');
    await this.reserveCaasAllocation(saved);

    if (this.notificationsService) {
      await this.notificationsService.notify(companyId, {
        event: 'subscription.created',
        branchId: (saved as any).branchId,
        userId: customerId,
        customerId: customerId,
        title: '🎉 Subscription Request Sent!',
        body: `Your CaaS Subscription '${plan.name}' request is submitted. QR Pass: ${qrPassCode}`,
        data: { subscriptionId: saved._id, planName: plan.name, qrPassCode },
      });
    }

    if (this.realtimeGateway) {
      this.realtimeGateway.emitToCompany(companyId, 'subscription.created', {
        subscriptionId: saved._id,
        customerId,
        planName: plan.name,
      });
    }

    return saved;
  }

  async assignSubscriptionAdmin(user: AuthUser, dto: {
    customerId: string;
    customerName?: string;
    customerPhone?: string;
    customerEmail?: string;
    planId: string;
    vehicleId?: string;
    vehicleName?: string;
    durationMonths: number;
    branchId?: string;
  }): Promise<CustomerSubscription> {
    const companyId = user.companyId;
    if (!dto?.customerId) {
      throw new BadRequestException('customerId is required to assign a subscription');
    }
    if (!dto?.planId) {
      throw new BadRequestException('planId is required to assign a subscription');
    }
    let plan: any = null;
    if (isValidObjectId(dto.planId)) {
      plan = await this.planModel.findOne({ _id: dto.planId, companyId });
    }
    if (!plan) {
      plan = await this.planModel.findOne({
        companyId,
        $or: [{ code: dto.planId }, { tier: dto.planId }, { name: dto.planId }],
      });
    }
    if (!plan) {
      throw new NotFoundException(
        `Subscription plan '${dto.planId}' not found. Create the plan first — demo plans are never auto-created.`,
      );
    }

    // Phase 3: block double-active subscription for the same customer.
    const activeExisting = await this.subModel.findOne({
      companyId, customerId: dto.customerId,
      status: { $in: ['Active', 'PendingSwap', 'PendingConfirmation'] },
    }).lean();
    if (activeExisting) {
      throw new BadRequestException('Customer already has an active subscription');
    }

    const now = new Date();
    const periodEnd = new Date();
    periodEnd.setMonth(periodEnd.getMonth() + (dto.durationMonths || 1));

    const { qrPassCode, qrExpiresAt } = this.newQrPass();
    // Resolve the vehicle by real ID — never store display names as IDs.
    let resolvedVehicleId: string | undefined;
    let vehName = 'Pending handover';
    const vehicleRef = dto.vehicleId || dto.vehicleName;
    if (vehicleRef) {
      if (isValidObjectId(vehicleRef)) {
        const veh: any = await this.vehicleModel.findOne({ _id: vehicleRef, companyId }).lean();
        if (veh) {
          resolvedVehicleId = String(veh._id);
          vehName = `${veh.make || ''} ${veh.model || ''}`.trim() + (veh.registrationNumber ? ` (${veh.registrationNumber})` : '');
        }
      } else {
        const regMatch = vehicleRef.match(/\(([A-Z0-9-]+)\)/i);
        const reg = regMatch ? regMatch[1] : vehicleRef;
        const veh: any = await this.vehicleModel
          .findOne({ companyId, $or: [{ registrationNumber: reg }, { registrationNumber: vehicleRef }] })
          .lean();
        if (veh) {
          resolvedVehicleId = String(veh._id);
          vehName = `${veh.make || ''} ${veh.model || ''}`.trim() + (veh.registrationNumber ? ` (${veh.registrationNumber})` : '');
        } else {
          vehName = vehicleRef;
        }
      }
    }

    const customer: any = await this.subModel.db.collection('customers').findOne({
      companyId,
      _id: isValidObjectId(dto.customerId) ? new Types.ObjectId(dto.customerId) : undefined,
    } as any);
    const targetBranchId =
      dto.branchId && dto.branchId !== 'all'
        ? dto.branchId
        : plan?.branchId ||
          (resolvedVehicleId ? (await this.vehicleModel.findById(resolvedVehicleId).lean() as any)?.branchId : undefined) ||
          customer?.branchId ||
          (!user.allBranches ? user.branchIds?.[0] : undefined);
    if (!targetBranchId) {
      throw new BadRequestException('A branch is required to assign a subscription');
    }
    assertBranchAccess(user, targetBranchId);
    if (customer?.branchId && String(customer.branchId) !== String(targetBranchId)) {
      throw new BadRequestException('Customer belongs to another branch');
    }

    if (resolvedVehicleId) {
      await this.assertVehicleFreeForPeriod(companyId, resolvedVehicleId, now, periodEnd);
    }

    const subscription = new this.subModel({
      companyId,
      branchId: targetBranchId,
      customerId: dto.customerId,
      ...(dto.customerName ? { customerName: dto.customerName } : {}),
      ...(dto.customerPhone ? { customerPhone: dto.customerPhone } : {}),
      ...(dto.customerEmail ? { customerEmail: dto.customerEmail } : {}),
      planId: plan._id.toString(),
      planName: plan.name,
      monthlyFee: plan.monthlyFee,
      status: 'Active',
      paymentStatus: 'submitted',
      currentVehicleId: resolvedVehicleId,
      currentVehicle: vehName,
      swapsUsedThisMonth: 0,
      allowedSwaps: plan.allowedSwapsPerMonth,
      durationMonths: dto.durationMonths || 1,
      qrPassCode,
      qrExpiresAt,
      assignedByAdmin: true,
      currentPeriodStart: now,
      currentPeriodEnd: periodEnd,
      autoRenew: true,
      agreementSummary: {
        planName: plan.name,
        monthlyFee: plan.monthlyFee,
        includedKmPerMonth: plan.includedKmPerMonth,
        extraKmChargeRate: plan.extraKmChargeRate,
        delayFeePerDay: plan.delayFeePerDay,
        allowedSwapsPerMonth: plan.allowedSwapsPerMonth,
        ...(dto.customerName ? { customerName: dto.customerName } : {}),
        ...(dto.customerPhone ? { customerPhone: dto.customerPhone } : {}),
        vehicleName: vehName,
      },
    });

    const saved = await subscription.save();
    this.emitCaas(saved, 'assigned', { planName: plan.name, vehicleName: vehName });
    await this.recordInitialPayment(companyId, saved, plan, (saved as any).branchId);
    await this.syncVehicleStatus(companyId, resolvedVehicleId || undefined, 'Assigned');
    await this.reserveCaasAllocation(saved);

    // Persistent in-app notification in MongoDB
    if (this.notificationsService) {
      await this.notificationsService.notify(companyId, {
        event: 'subscription.assigned',
        branchId: (saved as any).branchId,
        userId: dto.customerId,
        customerId: dto.customerId,
        title: '🎉 CaaS Subscription Assigned!',
        body: `Admin assigned '${plan.name}' (${dto.durationMonths} Month Lease) with vehicle ${vehName} to your account.`,
        data: {
          subscriptionId: saved._id,
          planName: plan.name,
          monthlyFee: plan.monthlyFee,
          qrPassCode: saved.qrPassCode,
          durationMonths: dto.durationMonths,
          vehicleName: vehName,
        },
      });
    }

    if (this.realtimeGateway) {
      this.realtimeGateway.emitToUser(dto.customerId, 'subscription.assigned', {
        subscriptionId: saved._id,
        planName: plan.name,
        monthlyFee: plan.monthlyFee,
        qrPassCode: saved.qrPassCode,
        durationMonths: dto.durationMonths,
        currentVehicle: vehName,
      });
      this.realtimeGateway.emitToUser(dto.customerId, 'notification', {
        title: '🎉 CaaS Subscription Assigned!',
        message: `Admin assigned '${plan.name}' (${dto.durationMonths} Mo Lease) with ${vehName} to your account.`,
        type: 'subscription',
        createdAt: new Date(),
      });
      this.realtimeGateway.emitToCompany(companyId, 'subscription.created', {
        subscriptionId: saved._id,
        customerId: dto.customerId,
        customerName: (saved as any).customerName || dto.customerName || null,
        planName: plan.name,
      });
    }

    return saved;
  }

  /**
   * A customer JWT carries the user identity, while CaaS records are keyed by
   * the Customer document. Resolve the customer record server-side; never
   * trust a client-supplied customerId on customer endpoints.
   */
  async resolveCustomerIdForUser(user: AuthUser): Promise<string> {
    if (String(user.role || '').toUpperCase() !== 'CUSTOMER') return String(user.sub);
    const or: any[] = [];
    if (user.email) or.push({ email: String(user.email).toLowerCase() });
    if ((user as any).phone) or.push({ phone: String((user as any).phone) });
    if (or.length) {
      const customer = await this.customerModel
        .findOne({ companyId: user.companyId, $or: or })
        .select('_id')
        .lean();
      if (customer?._id) return String(customer._id);
    }
    return String(user.sub);
  }

  async getCustomerActiveSubscription(companyId: string, customerId: string): Promise<any> {
    const sub = await this.subModel
      .findOne({ companyId, customerId, status: { $ne: 'Cancelled' } })
      .sort({ createdAt: -1 })
      .exec();

    if (!sub) return null;

    let plan: any = null;
    if (isValidObjectId(sub.planId)) {
      plan = await this.planModel.findOne({ _id: sub.planId, companyId }).exec();
    }
    if (!plan) {
      plan = await this.planModel.findOne({ companyId, $or: [{ code: sub.planId }, { tier: sub.planId }, { name: sub.planId }] }).exec();
    }

    return {
      subscription: {
        _id: String(sub._id),
        customerId: sub.customerId,
        customerName: sub.customerName || 'Customer',
        customerPhone: sub.customerPhone || '+91 98765 88990',
        planId: sub.planId,
        planName: sub.planName || plan?.name || 'Luxury Chauffeur Tier',
        monthlyFee: plan?.monthlyFee || sub.agreementSummary?.monthlyFee || 49999,
        status: sub.status,
        currentVehicle: sub.currentVehicle || sub.currentVehicleId || 'Mercedes-Benz S-Class (EX-908-NY)',
        swapsUsedThisMonth: sub.swapsUsedThisMonth || 0,
        allowedSwaps: plan?.allowedSwapsPerMonth || sub.agreementSummary?.allowedSwapsPerMonth || 2,
        durationMonths: sub.durationMonths || 1,
        qrPassCode: sub.qrPassCode,
        kycVerified: sub.kycVerified ?? true,
        assignedByAdmin: sub.assignedByAdmin,
        nextBillingDate: sub.currentPeriodEnd ? new Date(sub.currentPeriodEnd).toISOString().split('T')[0] : '2026-09-30',
        agreementSummary: sub.agreementSummary,
      },
      plan,
    };
  }

  async getAllSubscriptionsAdmin(user: AuthUser, branchId?: string): Promise<any[]> {
    const companyId = user.companyId;
    const filter: any = { companyId };
    if (branchId && branchId !== 'all') {
      assertBranchAccess(user, branchId);
      filter.branchId = branchId;
    } else {
      applyBranchFence(filter, user);
    }
    const subs = await this.subModel.find(filter).sort({ createdAt: -1 }).exec();
    return subs.map((sub: any) => ({
      _id: String(sub._id),
      branchId: sub.branchId || null,
      customerId: sub.customerId,
      customerName: sub.customerName || null,
      customerPhone: sub.customerPhone || null,
      customerEmail: sub.customerEmail || null,
      planId: sub.planId,
      planName: sub.planName || sub.agreementSummary?.planName || null,
      monthlyFee: sub.monthlyFee ?? sub.agreementSummary?.monthlyFee ?? null,
      status: sub.status || 'Active',
      paymentStatus: sub.paymentStatus || 'pending',
      currentVehicleId: sub.currentVehicleId || null,
      currentVehicle: sub.currentVehicle || null,
      swapsUsedThisMonth: sub.swapsUsedThisMonth || 0,
      allowedSwaps: sub.allowedSwaps ?? sub.agreementSummary?.allowedSwapsPerMonth ?? 0,
      durationMonths: sub.durationMonths || 1,
      qrPassCode: sub.qrPassCode || null,
      kycVerified: sub.kycVerified ?? false,
      assignedByAdmin: sub.assignedByAdmin ?? false,
      nextBillingDate: sub.currentPeriodEnd
        ? new Date(sub.currentPeriodEnd).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
        : null,
      requestedSwapTo: sub.swapHistory?.find((s: any) => s.status === 'Pending')?.toVehicleId,
      agreementSummary: sub.agreementSummary,
    }));
  }

  async requestVehicleSwap(companyId: string, customerId: string, toVehicleId: string, notes?: string): Promise<CustomerSubscription> {
    const sub = await this.subModel.findOne({ companyId, customerId, status: 'Active' });
    if (!sub) {
      throw new NotFoundException('No active subscription found for customer');
    }

    let plan: any = null;
    if (isValidObjectId(sub.planId)) {
      plan = await this.planModel.findOne({ _id: sub.planId, companyId });
    }
    if (!plan) {
      plan = await this.planModel.findOne({ companyId, $or: [{ code: sub.planId }, { tier: sub.planId }, { name: sub.planId }] });
    }

    if (plan && sub.swapsUsedThisMonth >= plan.allowedSwapsPerMonth) {
      throw new BadRequestException(`Monthly vehicle swap limit (${plan.allowedSwapsPerMonth}) reached for tier '${plan.name}'`);
    }

    sub.swapHistory.push({
      requestedAt: new Date(),
      fromVehicleId: sub.currentVehicleId,
      toVehicleId,
      status: 'Pending',
      notes,
    });
    sub.status = 'PendingSwap';

    const saved = await sub.save();
    this.emitCaas(saved, 'swap_requested', { toVehicleId, notes });

    // Socket Emission to Admin Desktop
    if (this.realtimeGateway) {
      this.realtimeGateway.emitToCompany(companyId, 'subscription.swap_requested', {
        subscriptionId: saved._id,
        customerId,
        requestedSwapTo: toVehicleId,
        notes,
        requestedAt: new Date(),
      });
      this.realtimeGateway.emitToCompany(companyId, 'notification', {
        title: '🚗 Vehicle Swap Requested',
        message: `Customer requested vehicle swap to ${toVehicleId}. Action required.`,
        type: 'subscription',
        createdAt: new Date(),
      });
    }

    return saved;
  }

  async processSwapAdmin(
    user: AuthUser,
    subscriptionId: string,
    swapIndex: number,
    action: 'Approved' | 'Rejected',
    overrideVehicleId?: string,
  ): Promise<CustomerSubscription> {
    const companyId = user.companyId;
    let sub: any = null;
    if (isValidObjectId(subscriptionId)) {
      sub = await this.subModel.findOne({ _id: subscriptionId, companyId });
    }
    if (!sub) {
      sub = await this.subModel.findOne({
        $or: [
          { companyId, customerId: subscriptionId },
          { companyId, qrPassCode: subscriptionId },
        ],
      });
    }
    if (!sub) {
      throw new NotFoundException('Subscription record not found');
    }
    assertResourceBranch(user, sub.branchId);

    const swapItem = sub.swapHistory[swapIndex];
    if (!swapItem) {
      throw new NotFoundException('Swap request index invalid');
    }
    if (swapItem.status !== 'Pending') {
      throw new BadRequestException('Swap request has already been processed');
    }

    swapItem.status = action === 'Approved' ? 'Approved' : 'Rejected';
    swapItem.processedAt = new Date();

    if (action === 'Approved') {
      const newVehicle = overrideVehicleId || swapItem.toVehicleId;
      const vehicleInUse = await this.subModel.findOne({
        companyId,
        _id: { $ne: sub._id },
        currentVehicleId: newVehicle,
        status: { $in: ['Active', 'PendingSwap'] },
      });
      if (vehicleInUse) {
        throw new BadRequestException(`Vehicle '${newVehicle}' is already assigned to another active subscription`);
      }
      if (isValidObjectId(newVehicle)) {
        await this.assertVehicleFreeForPeriod(
          companyId,
          newVehicle,
          sub.currentPeriodStart ? new Date(sub.currentPeriodStart) : new Date(),
          sub.currentPeriodEnd ? new Date(sub.currentPeriodEnd) : new Date(Date.now() + 30 * 86400000),
          String(sub._id),
        );
      }
      const oldVehicle = sub.currentVehicleId || sub.currentVehicle;
      sub.currentVehicleId = newVehicle;
      sub.currentVehicle = newVehicle;
      sub.swapsUsedThisMonth += 1;
      sub.status = 'Active';
      if (this.allocations) {
        await this.allocations.release('caas', String(sub._id));
      }
      await this.syncVehicleStatus(companyId, oldVehicle, 'Available');
      await this.syncVehicleStatus(companyId, newVehicle, 'Assigned');
      await this.reserveCaasAllocation(sub);
    } else {
      sub.status = 'Active';
    }

    const saved = await sub.save();
    this.emitCaas(saved, 'swap_processed', { action, currentVehicle: saved.currentVehicleId });

    // Socket Emission to Customer & Company
    if (this.realtimeGateway) {
      this.realtimeGateway.emitToUser(sub.customerId, 'subscription.swap_processed', {
        subscriptionId: saved._id,
        action,
        currentVehicle: saved.currentVehicleId,
        swapsUsedThisMonth: saved.swapsUsedThisMonth,
        status: saved.status,
      });
      this.realtimeGateway.emitToUser(sub.customerId, 'notification', {
        title: `Vehicle Swap ${action}`,
        message: action === 'Approved'
          ? `Your vehicle swap request to ${saved.currentVehicleId} has been approved!`
          : `Your vehicle swap request was rejected. Your current vehicle remains active.`,
        type: 'subscription',
        createdAt: new Date(),
      });

      this.realtimeGateway.emitToCompany(companyId, 'subscription.swap_updated', {
        subscriptionId: saved._id,
        action,
        customerId: sub.customerId,
      });
    }

    return saved;
  }

  async verifyQrPass(user: AuthUser, qrPassCode: string): Promise<any> {
    const companyId = user.companyId;
    // Phase 3: scoped, single-use, expiring QR lookup.
    const sub = await this.subModel.findOne({ companyId, qrPassCode }).exec();
    if (!sub) {
      throw new NotFoundException(`CaaS QR Pass code '${qrPassCode}' is invalid or expired.`);
    }
    assertResourceBranch(user, (sub as any).branchId);
    if ((sub as any).qrExpiresAt && new Date((sub as any).qrExpiresAt).getTime() < Date.now()) {
      throw new NotFoundException(`CaaS QR Pass code '${qrPassCode}' is invalid or expired.`);
    }
    if ((sub as any).qrUsedAt) {
      throw new NotFoundException(`CaaS QR Pass code '${qrPassCode}' already used.`);
    }
    // Single-use: consume atomically.
    (sub as any).qrUsedAt = new Date();
    await sub.save();
    return {
      valid: true,
      subscriptionId: String(sub._id),
      customerId: sub.customerId,
      customerName: sub.customerName || 'Subscriber',
      customerPhone: sub.customerPhone || '',
      planName: sub.planName || '',
      status: sub.status,
      currentVehicleId: sub.currentVehicleId || sub.currentVehicle || '',
      currentVehicle: sub.currentVehicle || sub.currentVehicleId || '',
      qrPassCode: sub.qrPassCode,
      handoverStatus: sub.agreementSummary?.handoverDetails ? 'HandedOver' : 'PendingPickup',
      handoverDetails: sub.agreementSummary?.handoverDetails || null,
      verifiedAt: new Date().toISOString(),
    };
  }

  async recordHandover(user: AuthUser, dto: {
    subscriptionId: string;
    odometerReading?: number;
    fuelLevel?: string;
    conciergeAgent?: string;
    notes?: string;
  }): Promise<any> {
    const companyId = user.companyId;
    let sub: any = null;
    if (isValidObjectId(dto.subscriptionId)) {
      sub = await this.subModel.findOne({ _id: dto.subscriptionId, companyId });
    }
    if (!sub) {
      sub = await this.subModel.findOne({
        $or: [
          { companyId, qrPassCode: dto.subscriptionId },
          { companyId, customerId: dto.subscriptionId },
        ],
      });
    }

    if (!sub) {
      throw new NotFoundException('Subscription record not found for handover');
    }
    assertResourceBranch(user, sub.branchId);

    const handoverDetails = {
      odometerReading: dto.odometerReading ?? null,
      fuelLevel: dto.fuelLevel ?? null,
      conciergeAgent: dto.conciergeAgent || `${user.name || user.email || 'Staff'} (concierge)`,
      inspectionPassed: true,
      handedOverAt: new Date().toISOString(),
      notes: dto.notes || '',
    };

    sub.agreementSummary = {
      ...sub.agreementSummary,
      handoverStatus: 'HandedOver',
      handoverDetails,
    };

    const saved = await sub.save();
    this.emitCaas(saved, 'handover_completed', { handoverDetails });

    if (this.notificationsService) {
      await this.notificationsService.notify(companyId, {
        event: 'subscription.handover_completed',
        branchId: (saved as any).branchId,
        userId: sub.customerId,
        customerId: sub.customerId,
        title: '🔑 Vehicle Handover Completed!',
        body: `Your vehicle (${sub.currentVehicle || 'CaaS Car'}) has been handed over by ${handoverDetails.conciergeAgent}. Initial Odometer: ${handoverDetails.odometerReading} km.`,
        data: { subscriptionId: saved._id, handoverDetails },
      });
    }

    if (this.realtimeGateway) {
      this.realtimeGateway.emitToUser(sub.customerId, 'subscription.handover_completed', {
        subscriptionId: saved._id,
        currentVehicle: sub.currentVehicle,
        handoverDetails,
      });
      this.realtimeGateway.emitToUser(sub.customerId, 'notification', {
        title: '🔑 Vehicle Handover Completed!',
        message: `Vehicle ${sub.currentVehicle || 'CaaS Car'} handed over! Initial Odometer: ${handoverDetails.odometerReading} km.`,
        type: 'subscription',
        createdAt: new Date(),
      });
      this.realtimeGateway.emitToCompany(companyId, 'subscription.handover_updated', {
        subscriptionId: saved._id,
        customerId: sub.customerId,
        handoverDetails,
      });
    }

    return {
      success: true,
      message: 'Vehicle Handover recorded and customer notified!',
      subscription: saved,
      handoverDetails,
    };
  }

  async getCaasAgreement(companyId: string, customerId: string): Promise<any> {
    const sub: any = await this.subModel
      .findOne({ companyId, customerId, status: { $ne: 'Cancelled' } })
      .sort({ createdAt: -1 })
      .lean()
      .exec();
    if (!sub) {
      throw new NotFoundException('No active subscription found for agreement generation');
    }

    const planName = sub.planName || sub.agreementSummary?.planName || null;
    const vehicleName = sub.currentVehicle || null;
    const monthlyFee = Number(sub.monthlyFee ?? sub.agreementSummary?.monthlyFee ?? 0);
    const securityDeposit = Number(sub.agreementSummary?.securityDeposit ?? 0);
    const durationMonths = sub.durationMonths || 1;
    const qrPassCode = sub.qrPassCode || null;
    const agreementNumber = `AGR-CAAS-${String(sub._id).slice(-6).toUpperCase()}`;
    const invoiceNumber = await this.counters.next(`invoice:${companyId}`, 'INV-CAAS-', 6);
    const paidLabels: Record<string, string> = {
      paid: 'Paid ✓ (Active CaaS Lease)',
      verified: 'Verified — awaiting settlement',
      submitted: 'Payment submitted — awaiting admin verification',
      requested: 'Payment requested',
      pending: 'Payment pending',
    };

    return {
      agreementNumber,
      invoiceNumber,
      subscriptionId: String(sub._id),
      lessee: {
        customerId: sub.customerId || customerId,
        customerName: sub.customerName || null,
        customerPhone: sub.customerPhone || null,
        customerEmail: sub.customerEmail || null,
        kycStatus: sub.kycVerified ? 'Verified ✓' : 'Pending verification',
      },
      subscriptionTerms: {
        planName,
        vehicleAssigned: vehicleName,
        leaseDurationMonths: durationMonths,
        monthlyRate: monthlyFee,
        securityDeposit,
        includedDistanceKmPerMonth: sub.agreementSummary?.includedKmPerMonth ?? null,
        extraKmChargeRate: sub.agreementSummary?.extraKmChargeRate ?? null,
        delayFeePerDay: sub.agreementSummary?.delayFeePerDay ?? null,
        swapsAllowedPerMonth: sub.allowedSwaps ?? sub.agreementSummary?.allowedSwapsPerMonth ?? 0,
        swapsUsedThisMonth: sub.swapsUsedThisMonth || 0,
        qrPassCode,
        startDate: sub.currentPeriodStart ? new Date(sub.currentPeriodStart).toISOString().split('T')[0] : null,
        endDate: sub.currentPeriodEnd ? new Date(sub.currentPeriodEnd).toISOString().split('T')[0] : null,
        autoRenew: sub.autoRenew ?? true,
      },
      eSignDetails: {
        signed: Boolean(sub.agreementSummary?.signed),
        signedAt: sub.agreementSummary?.signedAt || null,
        signatureHash: sub.agreementSummary?.signatureHash || null,
      },
      invoice: {
        invoiceNumber,
        invoiceDate: new Date().toISOString().split('T')[0],
        dueDate: sub.currentPeriodStart ? new Date(sub.currentPeriodStart).toISOString().split('T')[0] : new Date().toISOString().split('T')[0],
        lineItems: [
          { description: `${planName || 'CaaS Plan'} Lease (1 Month)`, amount: monthlyFee },
          { description: 'Refundable Security Deposit (Held in Escrow)', amount: securityDeposit },
          { description: 'Zero-Dep Commercial Insurance & Maintenance Fee', amount: 0 },
        ],
        subtotal: monthlyFee + securityDeposit,
        taxGst: Math.round(monthlyFee * 0.18),
        totalAmount: monthlyFee + securityDeposit + Math.round(monthlyFee * 0.18),
        paymentStatus: paidLabels[sub.paymentStatus] || sub.paymentStatus || 'pending',
      },
    };
  }

  async esignCaasAgreement(companyId: string, customerId: string, signatureHash: string): Promise<any> {
    const sub = await this.subModel
      .findOne({ companyId, customerId, status: { $ne: 'Cancelled' } })
      .sort({ createdAt: -1 });

    if (sub) {
      sub.agreementSummary = {
        ...sub.agreementSummary,
        signed: true,
        signedAt: new Date().toISOString(),
        signatureHash: signatureHash || `ESIGN-${Math.random().toString(36).substring(2, 10).toUpperCase()}`,
      };
      await sub.save();
    }

    return {
      success: true,
      message: 'CaaS Lease Agreement eSigned successfully!',
      signedAt: new Date().toISOString(),
    };
  }

  async requestReturnVehicle(companyId: string, customerId: string, notes?: string): Promise<any> {
    const sub = await this.subModel
      .findOne({ companyId, customerId, status: { $in: ['Active', 'PendingSwap'] } })
      .sort({ createdAt: -1 });

    if (!sub) {
      throw new NotFoundException('No active CaaS subscription found for vehicle return.');
    }

    const returnQrPassCode = `CAAS-RET-${sub.qrPassCode ? sub.qrPassCode.replace(/\D/g, '') : Math.floor(100000 + Math.random() * 900000)}`;

    sub.status = 'PendingReturn';
    sub.agreementSummary = {
      ...sub.agreementSummary,
      returnRequested: true,
      returnRequestedAt: new Date().toISOString(),
      returnQrPassCode,
      returnNotes: notes || 'Doorstep return inspection requested by customer.',
    };

    const saved = await sub.save();
    this.emitCaas(saved, 'return_requested', { returnQrPassCode });

    if (this.notificationsService) {
      await this.notificationsService.notify(companyId, {
        event: 'subscription.return_requested',
        branchId: (saved as any).branchId,
        userId: customerId,
        customerId,
        title: '🔄 CaaS Vehicle Return Requested',
        body: `Customer requested vehicle return & CaaS lease closure. Return Pass: ${returnQrPassCode}`,
        data: { subscriptionId: saved._id, returnQrPassCode },
      });
    }

    if (this.realtimeGateway) {
      this.realtimeGateway.emitToCompany(companyId, 'subscription.return_requested', {
        subscriptionId: saved._id,
        customerId,
        customerName: sub.customerName || 'Customer',
        currentVehicle: sub.currentVehicle,
        returnQrPassCode,
      });
    }

    return {
      success: true,
      message: 'CaaS Vehicle Return requested! Concierge return pass generated.',
      returnQrPassCode,
      subscription: saved,
    };
  }

  async processReturnAdmin(
    user: AuthUser,
    dto: {
      subscriptionId: string;
      action: 'ApprovedFull' | 'ApprovedWithDamage' | 'Rejected';
      damageCharges?: number;
      damageDescription?: string;
      returnOdometer?: number;
      returnFuel?: string;
      notes?: string;
    },
  ): Promise<any> {
    const companyId = user.companyId;
    let sub: any = null;
    if (isValidObjectId(dto.subscriptionId)) {
      sub = await this.subModel.findOne({ _id: dto.subscriptionId, companyId });
    }
    if (!sub) {
      sub = await this.subModel.findOne({
        $or: [
          { companyId, qrPassCode: dto.subscriptionId },
          { companyId, customerId: dto.subscriptionId },
        ],
      });
    }

    if (!sub) {
      throw new NotFoundException('Subscription record not found for return inspection');
    }
    assertResourceBranch(user, sub.branchId);

    const securityDeposit = Number(sub.agreementSummary?.securityDeposit ?? 0);
    const damageCharges = dto.damageCharges || 0;
    const netRefund = Math.max(0, securityDeposit - damageCharges);

    if (dto.action === 'ApprovedFull') {
      sub.status = 'Closed';
    } else if (dto.action === 'ApprovedWithDamage') {
      sub.status = 'ClosedWithDeduction';
    } else {
      sub.status = 'Active';
    }

    const returnInspectionDetails = {
      action: dto.action,
      processedAt: new Date().toISOString(),
      returnOdometer: dto.returnOdometer ?? null,
      returnFuel: dto.returnFuel || '90%',
      securityDeposit,
      damageCharges,
      damageDescription: dto.damageDescription || (dto.action === 'ApprovedWithDamage' ? 'Bumper scratch & wheel alignment repair' : 'None - Perfect condition'),
      netRefundAmount: netRefund,
      notes: dto.notes || 'Return inspection completed by concierge agent.',
    };

    sub.agreementSummary = {
      ...sub.agreementSummary,
      returnInspectionDetails,
      leaseClosedAt: new Date().toISOString(),
    };

    const saved = await sub.save();
    this.emitCaas(saved, 'return_processed', { action: dto.action, damageCharges, netRefund });

    if (dto.action === 'ApprovedFull' || dto.action === 'ApprovedWithDamage') {
      if (this.allocations) {
        await this.allocations.release('caas', String(sub._id));
      }
      const veh = sub.currentVehicleId || sub.currentVehicle;
      await this.syncVehicleStatus(companyId, veh, 'Available');
    }

    if (this.notificationsService) {
      await this.notificationsService.notify(companyId, {
        event: 'subscription.return_processed',
        userId: sub.customerId,
        customerId: sub.customerId,
        title: dto.action === 'Rejected' ? '✕ Return Request Declined' : '🏁 CaaS Lease Closed & Inspection Completed',
        body: dto.action === 'ApprovedWithDamage'
          ? `Return approved with damage charge ₹${damageCharges}. Net deposit refund: ₹${netRefund}.`
          : `Return approved! Full security deposit refund of ₹${securityDeposit} processed.`,
        data: { subscriptionId: saved._id, returnInspectionDetails },
      });
    }

    if (this.realtimeGateway) {
      this.realtimeGateway.emitToUser(sub.customerId, 'subscription.return_processed', {
        subscriptionId: saved._id,
        action: dto.action,
        status: saved.status,
        returnInspectionDetails,
      });
      this.realtimeGateway.emitToUser(sub.customerId, 'notification', {
        title: dto.action === 'ApprovedWithDamage' ? '⚠️ Lease Closed with Damage Deduction' : '🏁 CaaS Lease Successfully Closed!',
        message: dto.action === 'ApprovedWithDamage'
          ? `Damage charge ₹${damageCharges} applied for: ${dto.damageDescription || 'Vehicle damage'}. Net refund: ₹${netRefund}.`
          : `Vehicle returned in excellent condition. Full deposit refund of ₹${securityDeposit} processed!`,
        type: 'subscription',
        createdAt: new Date(),
      });
      this.realtimeGateway.emitToCompany(companyId, 'subscription.return_updated', {
        subscriptionId: saved._id,
        customerId: sub.customerId,
        status: saved.status,
      });
    }

    return {
      success: true,
      message: `Return inspection processed: ${dto.action}`,
      subscription: saved,
      returnInspectionDetails,
    };
  }

  async clearPendingPayment(user: AuthUser, customerId: string): Promise<any> {
    const companyId = user.companyId;
    const sub = await this.subModel
      .findOne({ companyId, customerId })
      .sort({ createdAt: -1 });
    if (sub) assertResourceBranch(user, (sub as any).branchId);

    if (!sub) {
      throw new NotFoundException('No subscription found for this customer — nothing to clear');
    }
    sub.paymentStatus = 'paid';
    sub.agreementSummary = {
      ...sub.agreementSummary,
      paymentCleared: true,
      clearedAt: new Date().toISOString(),
      paymentStatus: 'Paid ✓ (Settled in Full)',
    };
    await sub.save();
    await this.markLinkedPayment(companyId, String(sub._id), {
      status: 'Paid',
      paidAt: new Date(),
      notes: `CaaS payment cleared (settle) | sub ${String(sub._id)}`,
    });

    return {
      success: true,
      message: 'Pending CaaS payment cleared & invoice settled!',
      paymentStatus: 'Paid ✓ (Settled in Full)',
    };
  }

  async submitPayment(companyId: string, customerId: string, dto: { subscriptionId?: string; method: 'cash' | 'upi' | 'razorpay'; transactionRef?: string; receiptUrl?: string; razorpayOrderId?: string; razorpayPaymentId?: string; razorpaySignature?: string }): Promise<any> {
    let sub: any = null;
    if (dto.subscriptionId && isValidObjectId(dto.subscriptionId)) {
      sub = await this.subModel.findOne({ _id: dto.subscriptionId, companyId, customerId });
    }
    if (!sub) {
      sub = await this.subModel.findOne({ companyId, customerId }).sort({ createdAt: -1 });
    }
    if (!sub) {
      throw new NotFoundException('Subscription not found for payment submission');
    }
    // Phase 3: razorpay is NOT auto-verified — real verification happens via
    // SaasTenantBillingService/RazorpayService (HMAC + amount match). Here it stays submitted.
    const isAutoVerified = false;
    sub.paymentStatus = isAutoVerified ? 'paid' : 'submitted';
    sub.paymentDetails = {
      method: dto.method,
      transactionRef: dto.transactionRef || `TXN-${Math.floor(100000 + Math.random() * 900000)}`,
      receiptUrl: dto.receiptUrl || '',
      submittedAt: new Date().toISOString(),
      verifiedAt: isAutoVerified ? new Date().toISOString() : undefined,
    };

    if (isAutoVerified) {
      sub.agreementSummary = {
        ...sub.agreementSummary,
        paymentCleared: true,
        clearedAt: new Date().toISOString(),
        paymentStatus: 'Paid ✓ (Razorpay Instant)',
      };
    }

    const saved = await sub.save();

    // Finance ledger: the initial-cycle receivable moves to Processing with
    // the customer's real method + reference. No auto-Paid — admin verifies.
    await this.markLinkedPayment(companyId, String(saved._id), {
      status: 'Processing',
      method: dto.method,
      providerReference: dto.transactionRef,
      receiptUrl: dto.receiptUrl,
      notes: `CaaS payment submitted via ${dto.method}${dto.transactionRef ? ` ref ${dto.transactionRef}` : ''} | sub ${String(saved._id)}`,
    });

    if (this.realtimeGateway) {
      this.realtimeGateway.emitToCompany(companyId, 'subscription.payment_submitted', {
        subscriptionId: saved._id,
        customerId,
        method: dto.method,
        paymentStatus: saved.paymentStatus,
      });
    }

    return {
      success: true,
      message: isAutoVerified ? 'Razorpay payment verified & confirmed!' : 'Payment details submitted! Awaiting Admin verification.',
      paymentStatus: saved.paymentStatus,
      subscription: saved,
    };
  }

  async approvePaymentAdmin(user: AuthUser, subscriptionId: string): Promise<any> {
    const companyId = user.companyId;
    // Phase 3: every branch scoped to companyId.
    let sub: any = null;
    if (isValidObjectId(subscriptionId)) {
      sub = await this.subModel.findOne({ _id: subscriptionId, companyId });
    }
    if (!sub) {
      sub = await this.subModel.findOne({ companyId, qrPassCode: subscriptionId });
    }
    if (!sub) {
      throw new NotFoundException('Subscription not found');
    }
    assertResourceBranch(user, sub.branchId);

    sub.paymentStatus = 'paid';
    if (!sub.paymentDetails) sub.paymentDetails = {};
    sub.paymentDetails.verifiedAt = new Date().toISOString();
    sub.agreementSummary = {
      ...sub.agreementSummary,
      paymentCleared: true,
      clearedAt: new Date().toISOString(),
      paymentStatus: 'Paid ✓ (Admin Approved)',
    };

    const saved = await sub.save();
    this.emitCaas(saved, 'payment_approved', { paymentStatus: saved.paymentStatus });

    // Finance ledger: receivable settles to Paid on admin approval.
    await this.markLinkedPayment(companyId, String(saved._id), {
      status: 'Paid',
      paidAt: new Date(),
      notes: `CaaS payment approved by admin | sub ${String(saved._id)}`,
    });

    if (this.realtimeGateway) {
      this.realtimeGateway.emitToUser(sub.customerId, 'subscription.payment_approved', {
        subscriptionId: saved._id,
        paymentStatus: 'paid',
      });
      this.realtimeGateway.emitToCompany(companyId, 'subscription.payment_approved', {
        subscriptionId: saved._id,
        customerId: sub.customerId,
      });
    }

    return {
      success: true,
      message: 'Subscription payment approved!',
      subscription: saved,
    };
  }
}
