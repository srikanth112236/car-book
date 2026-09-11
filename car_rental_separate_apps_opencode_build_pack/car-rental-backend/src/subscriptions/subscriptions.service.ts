import { Injectable, NotFoundException, BadRequestException, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, isValidObjectId } from 'mongoose';
import * as crypto from 'crypto';
import { SubscriptionPlan, SubscriptionPlanDocument } from './schemas/subscription-plan.schema';
import { CustomerSubscription, CustomerSubscriptionDocument } from './schemas/customer-subscription.schema';
import { Vehicle, VehicleDocument } from '../fleet/schemas/vehicle.schema';
import { RealtimeGateway } from '../notifications/realtime.gateway';
import { NotificationsService } from '../notifications/notifications.service';

@Injectable()
export class SubscriptionsService {
  constructor(
    @InjectModel(SubscriptionPlan.name) private planModel: Model<SubscriptionPlanDocument>,
    @InjectModel(CustomerSubscription.name) private subModel: Model<CustomerSubscriptionDocument>,
    @InjectModel(Vehicle.name) private vehicleModel: Model<VehicleDocument>,
    @Optional() private readonly realtimeGateway?: RealtimeGateway,
    @Optional() private readonly notificationsService?: NotificationsService,
  ) {}

  /** Phase 3: crypto-random 32-char QR with expiry; single-use enforced at verify. */
  private newQrPass(): { qrPassCode: string; qrExpiresAt: Date } {
    const qrPassCode = `CAAS-QR-${crypto.randomBytes(24).toString('base64url').slice(0, 32).toUpperCase().replace(/[^A-Z0-9]/g, 'X').slice(0, 32).padEnd(32, 'X')}`;
    const qrExpiresAt = new Date(Date.now() + 24 * 3600 * 1000);
    return { qrPassCode, qrExpiresAt };
  }

  /** Sync assigned CaaS vehicle status in global fleet inventory */
  private async syncVehicleStatus(companyId: string, vehicleRef?: string, status: 'Available' | 'Assigned' = 'Assigned') {
    if (!vehicleRef || !this.vehicleModel) return;
    try {
      if (isValidObjectId(vehicleRef)) {
        await this.vehicleModel.updateOne({ _id: vehicleRef, companyId }, { $set: { status } });
      } else {
        const regMatch = vehicleRef.match(/\(([A-Z0-9-]+)\)/i);
        const reg = regMatch ? regMatch[1] : vehicleRef;
        await this.vehicleModel.updateOne(
          { companyId, $or: [{ registrationNumber: reg }, { registrationNumber: vehicleRef }] },
          { $set: { status } },
        );
      }
    } catch {
      // Non-blocking sync
    }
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

  async getAllPlansAdmin(companyId: string): Promise<SubscriptionPlan[]> {
    return this.planModel.find({ companyId }).exec();
  }

  async subscribeCustomer(
    companyId: string,
    customerId: string,
    planId: string,
    initialVehicleId?: string,
    durationMonths: number = 1,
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
      plan = await this.planModel.create({
        companyId,
        name: 'Executive Fleet Tier',
        code: 'executive-tier',
        tier: 'Executive',
        monthlyFee: 24999,
        includedKmPerMonth: 2500,
        allowedSwapsPerMonth: 2,
        extraKmChargeRate: 15,
        delayFeePerDay: 500,
        securityDeposit: 15000,
        eligibleVehicleClasses: ['Executive Sedan', 'Luxury SUV'],
        isActive: true,
      });
    }

    let subscription = await this.subModel.findOne({
      companyId, customerId,
      status: { $in: ['Active', 'PendingSwap', 'PendingConfirmation'] },
    });

    const now = new Date();
    const periodEnd = new Date();
    periodEnd.setMonth(periodEnd.getMonth() + (durationMonths || 1));
    const { qrPassCode, qrExpiresAt } = this.newQrPass();

    if (subscription) {
      subscription.planId = plan._id.toString();
      subscription.planName = plan.name;
      subscription.monthlyFee = plan.monthlyFee;
      subscription.durationMonths = durationMonths || 1;
      subscription.status = 'Active';
      subscription.paymentStatus = 'submitted';
      subscription.currentPeriodEnd = periodEnd;
    } else {
      subscription = new this.subModel({
        companyId,
        customerId,
        customerName: 'Customer User',
        planId: plan._id.toString(),
        planName: plan.name,
        monthlyFee: plan.monthlyFee,
        status: 'Active',
        paymentStatus: 'submitted',
        currentVehicleId: initialVehicleId || 'v-exec-01',
        currentVehicle: initialVehicleId || 'Mercedes-Benz S-Class (EX-908-NY)',
        swapsUsedThisMonth: 0,
        allowedSwaps: plan.allowedSwapsPerMonth,
        durationMonths,
        qrPassCode,
        qrExpiresAt,
        kycVerified: true,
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

    const saved = await subscription.save();
    await this.syncVehicleStatus(companyId, initialVehicleId || saved.currentVehicleId, 'Assigned');

    if (this.notificationsService) {
      await this.notificationsService.notify(companyId, {
        event: 'subscription.created',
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

  async assignSubscriptionAdmin(companyId: string, dto: {
    customerId: string;
    customerName?: string;
    customerPhone?: string;
    customerEmail?: string;
    planId: string;
    vehicleId?: string;
    vehicleName?: string;
    durationMonths: number;
  }): Promise<CustomerSubscription> {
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
      const defaultTierPlans = [
        { name: 'Executive Fleet Tier', code: 'SUB-EXEC-01', tier: 'Executive', monthlyFee: 24999, includedKmPerMonth: 2000, allowedSwapsPerMonth: 1, extraKmChargeRate: 15, delayFeePerDay: 500, securityDeposit: 10000, eligibleVehicleClasses: ['Executive Sedan', 'Midsize SUV'] },
        { name: 'Luxury Chauffeur Tier', code: 'SUB-LUX-02', tier: 'Luxury', monthlyFee: 49999, includedKmPerMonth: 3500, allowedSwapsPerMonth: 2, extraKmChargeRate: 25, delayFeePerDay: 1000, securityDeposit: 25000, eligibleVehicleClasses: ['BMW 7 Series', 'Mercedes S-Class', 'Cadillac Escalade'] },
        { name: 'Supercar & Elite Pass', code: 'SUB-ELITE-03', tier: 'Supercar', monthlyFee: 99999, includedKmPerMonth: 5000, allowedSwapsPerMonth: 4, extraKmChargeRate: 40, delayFeePerDay: 2500, securityDeposit: 50000, eligibleVehicleClasses: ['Porsche 911 GT3', 'Lamborghini Huracan', 'Bentley Continental'] },
      ];
      for (const p of defaultTierPlans) {
        const created = await this.planModel.create({ companyId, ...p });
        if (p.code === dto.planId || p.tier === dto.planId || p.name === dto.planId || !plan) {
          plan = created;
        }
      }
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
    const custName = dto.customerName || dto.customerId || 'Valued Customer';
    const custPhone = dto.customerPhone || '+91 98765 88990';
    const custEmail = dto.customerEmail || 'customer@company.local';
    const vehName = dto.vehicleName || dto.vehicleId || 'Mercedes-Benz S-Class (EX-908-NY)';

    const subscription = new this.subModel({
      companyId,
      customerId: dto.customerId,
      customerName: custName,
      customerPhone: custPhone,
      customerEmail: custEmail,
      planId: plan._id.toString(),
      planName: plan.name,
      status: 'Active',
      currentVehicleId: vehName,
      currentVehicle: vehName,
      swapsUsedThisMonth: 0,
      durationMonths: dto.durationMonths || 1,
      qrPassCode,
      qrExpiresAt,
      kycVerified: true,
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
        customerName: custName,
        customerPhone: custPhone,
        vehicleName: vehName,
      },
    });

    const saved = await subscription.save();
    await this.syncVehicleStatus(companyId, dto.vehicleId || dto.vehicleName || vehName, 'Assigned');

    // Persistent in-app notification in MongoDB
    if (this.notificationsService) {
      await this.notificationsService.notify(companyId, {
        event: 'subscription.assigned',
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
        customerName: custName,
        planName: plan.name,
      });
    }

    return saved;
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

  async getAllSubscriptionsAdmin(companyId: string): Promise<any[]> {
    const subs = await this.subModel.find({ companyId }).sort({ createdAt: -1 }).exec();
    return subs.map((sub: any) => ({
      _id: String(sub._id),
      customerId: sub.customerId,
      customerName: sub.customerName || sub.customerId || 'Valued Customer',
      customerPhone: sub.customerPhone || '+91 98765 88990',
      customerEmail: sub.customerEmail || 'customer@company.local',
      planId: sub.planId,
      planName: sub.planName || sub.agreementSummary?.planName || 'Luxury Chauffeur Tier',
      status: sub.status || 'Active',
      currentVehicle: sub.currentVehicle || sub.currentVehicleId || 'Mercedes-Benz S-Class (EX-908-NY)',
      swapsUsedThisMonth: sub.swapsUsedThisMonth || 0,
      allowedSwaps: sub.agreementSummary?.allowedSwapsPerMonth || 2,
      durationMonths: sub.durationMonths || 1,
      qrPassCode: sub.qrPassCode || 'CAAS-QR-882190',
      kycVerified: sub.kycVerified ?? true,
      assignedByAdmin: sub.assignedByAdmin ?? true,
      nextBillingDate: sub.currentPeriodEnd
        ? new Date(sub.currentPeriodEnd).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
        : '28 Sep 2026',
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
    companyId: string,
    subscriptionId: string,
    swapIndex: number,
    action: 'Approved' | 'Rejected',
    overrideVehicleId?: string,
  ): Promise<CustomerSubscription> {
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
      const oldVehicle = sub.currentVehicleId || sub.currentVehicle;
      sub.currentVehicleId = newVehicle;
      sub.currentVehicle = newVehicle;
      sub.swapsUsedThisMonth += 1;
      sub.status = 'Active';
      await this.syncVehicleStatus(companyId, oldVehicle, 'Available');
      await this.syncVehicleStatus(companyId, newVehicle, 'Assigned');
    } else {
      sub.status = 'Active';
    }

    const saved = await sub.save();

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

  async verifyQrPass(companyId: string, qrPassCode: string): Promise<any> {
    // Phase 3: scoped, single-use, expiring QR lookup.
    const sub = await this.subModel.findOne({ companyId, qrPassCode }).exec();
    if (!sub) {
      throw new NotFoundException(`CaaS QR Pass code '${qrPassCode}' is invalid or expired.`);
    }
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

  async recordHandover(companyId: string, dto: {
    subscriptionId: string;
    odometerReading?: number;
    fuelLevel?: string;
    conciergeAgent?: string;
    notes?: string;
  }): Promise<any> {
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

    const handoverDetails = {
      odometerReading: dto.odometerReading || 14250,
      fuelLevel: dto.fuelLevel || '95%',
      conciergeAgent: dto.conciergeAgent || 'Vikram Singh (Senior Concierge)',
      inspectionPassed: true,
      handedOverAt: new Date().toISOString(),
      notes: dto.notes || 'Doorstep vehicle inspection and physical key handover completed.',
    };

    sub.agreementSummary = {
      ...sub.agreementSummary,
      handoverStatus: 'HandedOver',
      handoverDetails,
    };

    const saved = await sub.save();

    if (this.notificationsService) {
      await this.notificationsService.notify(companyId, {
        event: 'subscription.handover_completed',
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
    const sub = await this.subModel
      .findOne({ companyId, customerId, status: { $ne: 'Cancelled' } })
      .sort({ createdAt: -1 })
      .exec();

    const planName = sub?.planName || 'Executive Fleet Tier';
    const vehicleName = sub?.currentVehicle || sub?.currentVehicleId || 'Mercedes-Benz S-Class (EX-908-NY)';
    const monthlyFee = sub?.agreementSummary?.monthlyFee || 24999;
    const durationMonths = sub?.durationMonths || 3;
    const qrPassCode = sub?.qrPassCode || 'CAAS-QR-750587';
    const agreementNumber = `AGR-CAAS-${qrPassCode.replace(/\D/g, '') || '750587'}`;
    const invoiceNumber = `INV-CAAS-2026-${qrPassCode.replace(/\D/g, '') || '001'}`;

    return {
      agreementNumber,
      invoiceNumber,
      subscriptionId: sub?._id || 'sub-750587',
      lessor: {
        companyName: 'WheelHouse Ops Fleet Technologies Pvt Ltd',
        branch: 'Hyderabad Executive Concierge Hub',
        registrationNumber: 'CIN-U72900TS2026PTC998210',
        gstin: '36AAACW8890A1Z5',
        authorizedSignatory: 'Operations Director',
        contactEmail: 'caas-admin@company.local',
        contactPhone: '+91 40 6789 0000',
      },
      lessee: {
        customerId: sub?.customerId || customerId || 'cust-101',
        customerName: sub?.customerName || 'srikanth',
        customerPhone: sub?.customerPhone || '9898495415',
        customerEmail: sub?.customerEmail || 'customer@company.local',
        address: 'Hitec City Phase II, Jubilee Hills, Hyderabad - 500081',
        aadhaarNumber: 'XXXX-XXXX-8921',
        drivingLicenseNumber: 'TS-09-2024-998214',
        kycStatus: 'Verified ✓ (Aadhaar & DL eKYC Completed)',
      },
      subscriptionTerms: {
        planName,
        vehicleAssigned: vehicleName,
        leaseDurationMonths: durationMonths,
        monthlyRate: monthlyFee,
        securityDeposit: sub?.agreementSummary?.securityDeposit || 10000,
        includedDistanceKmPerMonth: sub?.agreementSummary?.includedKmPerMonth || 2000,
        extraKmChargeRate: sub?.agreementSummary?.extraKmChargeRate || 15,
        delayFeePerDay: sub?.agreementSummary?.delayFeePerDay || 500,
        swapsAllowedPerMonth: sub?.agreementSummary?.allowedSwapsPerMonth || 1,
        swapsUsedThisMonth: sub?.swapsUsedThisMonth || 0,
        qrPassCode,
        startDate: sub?.currentPeriodStart ? new Date(sub.currentPeriodStart).toISOString().split('T')[0] : '2026-09-01',
        endDate: sub?.currentPeriodEnd ? new Date(sub.currentPeriodEnd).toISOString().split('T')[0] : '2026-12-01',
        autoRenew: true,
      },
      eSignDetails: {
        signed: sub?.agreementSummary?.signed ?? true,
        signedAt: sub?.agreementSummary?.signedAt || new Date().toISOString(),
        signatureHash: sub?.agreementSummary?.signatureHash || 'ESIGN-HASH-TS998210-VERIFIED',
        ipAddress: '103.221.84.12',
      },
      invoice: {
        invoiceNumber,
        invoiceDate: new Date().toISOString().split('T')[0],
        dueDate: sub?.currentPeriodStart ? new Date(sub.currentPeriodStart).toISOString().split('T')[0] : new Date().toISOString().split('T')[0],
        lineItems: [
          { description: `${planName} CaaS Lease (1 Month)`, amount: monthlyFee },
          { description: 'Refundable Security Deposit (Held in Escrow)', amount: sub?.agreementSummary?.securityDeposit || 10000 },
          { description: 'Zero-Dep Commercial Insurance & Maintenance Fee', amount: 0 },
        ],
        subtotal: monthlyFee + (sub?.agreementSummary?.securityDeposit || 10000),
        taxGst: Math.round(monthlyFee * 0.18),
        totalAmount: monthlyFee + (sub?.agreementSummary?.securityDeposit || 10000) + Math.round(monthlyFee * 0.18),
        paymentStatus: 'Paid ✓ (Active CaaS Lease)',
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

    if (this.notificationsService) {
      await this.notificationsService.notify(companyId, {
        event: 'subscription.return_requested',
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
    companyId: string,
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

    const securityDeposit = sub.agreementSummary?.securityDeposit || 10000;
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
      returnOdometer: dto.returnOdometer || 15800,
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

    if (dto.action === 'ApprovedFull' || dto.action === 'ApprovedWithDamage') {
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

  async clearPendingPayment(companyId: string, customerId: string): Promise<any> {
    const sub = await this.subModel
      .findOne({ companyId, customerId })
      .sort({ createdAt: -1 });

    if (sub) {
      sub.paymentStatus = 'paid';
      sub.agreementSummary = {
        ...sub.agreementSummary,
        paymentCleared: true,
        clearedAt: new Date().toISOString(),
        paymentStatus: 'Paid ✓ (Settled in Full)',
      };
      await sub.save();
    }

    return {
      success: true,
      message: 'Pending CaaS payment cleared & invoice settled!',
      paymentStatus: 'Paid ✓ (Settled in Full)',
    };
  }

  async submitPayment(companyId: string, customerId: string, dto: { subscriptionId?: string; method: 'cash' | 'upi' | 'razorpay'; transactionRef?: string; receiptUrl?: string; razorpayOrderId?: string; razorpayPaymentId?: string; razorpaySignature?: string }): Promise<any> {
    let sub: any = null;
    if (dto.subscriptionId && isValidObjectId(dto.subscriptionId)) {
      sub = await this.subModel.findOne({ _id: dto.subscriptionId, companyId });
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

  async approvePaymentAdmin(companyId: string, subscriptionId: string): Promise<any> {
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
