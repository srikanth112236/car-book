import {
  Controller,
  Get,
  Post,
  Body,
  Query,
  UnauthorizedException,
  BadRequestException,
} from '@nestjs/common';
import { SubscriptionsService } from './subscriptions.service';
import { RequirePermissions } from '../common/decorators/auth.decorators';
import { CurrentUser, AuthUser } from '../common/decorators/current-user.decorator';

@Controller('subscriptions')
export class SubscriptionsController {
  constructor(private readonly subscriptionsService: SubscriptionsService) {}

  // Customer / Authenticated user: View active subscription plans for company
  @Get('plans')
  async getPlans(@CurrentUser() u: AuthUser) {
    if (!u?.companyId) throw new UnauthorizedException('Authentication required');
    return this.subscriptionsService.getPlans(u.companyId);
  }

  // Customer: View my subscription
  @Get('my-subscription')
  async getMySubscription(@CurrentUser() u: AuthUser) {
    if (!u?.companyId || !u?.sub) throw new UnauthorizedException('Authentication required');
    return this.subscriptionsService.getCustomerActiveSubscription(u.companyId, u.sub);
  }

  // Customer: View CaaS Lease Agreement & Invoice
  @Get('agreement')
  async getAgreement(@CurrentUser() u: AuthUser) {
    if (!u?.companyId || !u?.sub) throw new UnauthorizedException('Authentication required');
    return this.subscriptionsService.getCaasAgreement(u.companyId, u.sub);
  }

  // Customer: eSign CaaS Lease Agreement
  @Post('esign')
  async esignAgreement(@CurrentUser() u: AuthUser, @Body() body: { signatureHash?: string }) {
    if (!u?.companyId || !u?.sub) throw new UnauthorizedException('Authentication required');
    return this.subscriptionsService.esignCaasAgreement(u.companyId, u.sub, body.signatureHash || '');
  }

  // Customer: Subscribe to a plan
  @Post('subscribe')
  async subscribe(
    @CurrentUser() u: AuthUser,
    @Body() body: { planId: string; initialVehicleId?: string; durationMonths?: number },
  ) {
    if (!u?.companyId || !u?.sub) throw new UnauthorizedException('Authentication required');
    if (!body?.planId) throw new BadRequestException('planId is required');
    return this.subscriptionsService.subscribeCustomer(
      u.companyId,
      u.sub,
      body.planId,
      body.initialVehicleId,
      body.durationMonths || 1,
    );
  }

  // Customer: Request a vehicle swap
  @Post('request-swap')
  async requestSwap(@CurrentUser() u: AuthUser, @Body() body: { toVehicleId: string; notes?: string }) {
    if (!u?.companyId || !u?.sub) throw new UnauthorizedException('Authentication required');
    if (!body?.toVehicleId) throw new BadRequestException('toVehicleId is required');
    return this.subscriptionsService.requestVehicleSwap(u.companyId, u.sub, body.toVehicleId, body.notes);
  }

  // Staff: Verify QR Pass for CaaS Pickup / Handover
  @Post('qr-verify')
  @RequirePermissions('payments.view')
  async verifyQrPass(@CurrentUser() u: AuthUser, @Body() body: { qrPassCode: string }) {
    if (!u?.companyId) throw new UnauthorizedException('Authentication required');
    if (!body?.qrPassCode) throw new BadRequestException('qrPassCode is required');
    return this.subscriptionsService.verifyQrPass(u.companyId, body.qrPassCode);
  }

  // Admin: View all plans (including inactive)
  @Get('admin/plans')
  @RequirePermissions('payments.view')
  async getAdminPlans(@CurrentUser() u: AuthUser, @Query('branchId') branchId?: string) {
    if (!u?.companyId) throw new UnauthorizedException('Authentication required');
    return this.subscriptionsService.getAllPlansAdmin(u.companyId, branchId);
  }

  // Admin: Create subscription plan
  @Post('admin/plans')
  @RequirePermissions('payments.manage')
  async createPlan(@CurrentUser() u: AuthUser, @Body() dto: any) {
    if (!u?.companyId) throw new UnauthorizedException('Authentication required');
    return this.subscriptionsService.createPlan(u.companyId, dto);
  }

  // Admin: View all customer subscriptions
  @Get('admin/subscriptions')
  @RequirePermissions('payments.view')
  async getAdminSubscriptions(@CurrentUser() u: AuthUser, @Query('branchId') branchId?: string) {
    if (!u?.companyId) throw new UnauthorizedException('Authentication required');
    return this.subscriptionsService.getAllSubscriptionsAdmin(u.companyId, branchId);
  }

  // Admin: Directly Assign Subscription to Customer
  @Post('admin/assign')
  @RequirePermissions('payments.view')
  async assignSubscription(
    @CurrentUser() u: AuthUser,
    @Body() dto: { customerId: string; planId: string; vehicleId?: string; durationMonths: number; branchId?: string },
  ) {
    if (!u?.companyId) throw new UnauthorizedException('Authentication required');
    const sub = await this.subscriptionsService.assignSubscriptionAdmin(u.companyId, dto);
    return {
      success: true,
      subscription: sub,
    };
  }

  // Admin: Process vehicle swap request
  @Post('admin/process-swap')
  @RequirePermissions('payments.view')
  async processSwap(
    @CurrentUser() u: AuthUser,
    @Body() body: { subscriptionId: string; swapIndex: number; action: 'Approved' | 'Rejected'; overrideVehicleId?: string },
  ) {
    if (!u?.companyId) throw new UnauthorizedException('Authentication required');
    return this.subscriptionsService.processSwapAdmin(
      u.companyId,
      body.subscriptionId,
      body.swapIndex,
      body.action,
      body.overrideVehicleId,
    );
  }

  // Admin / Concierge: Record Vehicle Pickup & Handover Execution
  @Post('handover')
  @RequirePermissions('payments.view')
  async recordHandover(
    @CurrentUser() u: AuthUser,
    @Body() body: { subscriptionId: string; odometerReading?: number; fuelLevel?: string; conciergeAgent?: string; notes?: string },
  ) {
    if (!u?.companyId) throw new UnauthorizedException('Authentication required');
    return this.subscriptionsService.recordHandover(u.companyId, body);
  }

  // Customer: Request Vehicle Return & CaaS Lease Closure
  @Post('request-return')
  async requestReturn(@CurrentUser() u: AuthUser, @Body() body: { notes?: string }) {
    if (!u?.companyId || !u?.sub) throw new UnauthorizedException('Authentication required');
    return this.subscriptionsService.requestReturnVehicle(u.companyId, u.sub, body.notes);
  }

  // Admin: Clear Pending Payment & Settle Invoice
  @Post('clear-payment')
  @RequirePermissions('payments.view')
  async clearPayment(
    @CurrentUser() u: AuthUser,
    @Body() body: { customerId?: string },
  ) {
    if (!u?.companyId) throw new UnauthorizedException('Authentication required');
    const targetCustomer = body?.customerId || u.sub;
    return this.subscriptionsService.clearPendingPayment(u.companyId, targetCustomer);
  }

  // Customer: Submit payment (cash / upi / razorpay — razorpay needs server verification)
  @Post('submit-payment')
  async submitPayment(
    @CurrentUser() u: AuthUser,
    @Body() body: { subscriptionId?: string; method: 'cash' | 'upi' | 'razorpay'; transactionRef?: string; receiptUrl?: string },
  ) {
    if (!u?.companyId || !u?.sub) throw new UnauthorizedException('Authentication required');
    return this.subscriptionsService.submitPayment(u.companyId, u.sub, body);
  }

  // Admin: Approve subscription payment
  @Post('admin/approve-payment')
  @RequirePermissions('payments.view')
  async approvePayment(
    @CurrentUser() u: AuthUser,
    @Body() body: { subscriptionId: string },
  ) {
    if (!u?.companyId) throw new UnauthorizedException('Authentication required');
    return this.subscriptionsService.approvePaymentAdmin(u.companyId, body.subscriptionId);
  }

  // Admin: Process Vehicle Return & Damage Inspection
  @Post('admin/process-return')
  @RequirePermissions('payments.view')
  async processReturn(
    @CurrentUser() u: AuthUser,
    @Body()
    body: {
      subscriptionId: string;
      action: 'ApprovedFull' | 'ApprovedWithDamage' | 'Rejected';
      damageCharges?: number;
      damageDescription?: string;
      returnOdometer?: number;
      returnFuel?: string;
      notes?: string;
    },
  ) {
    if (!u?.companyId) throw new UnauthorizedException('Authentication required');
    return this.subscriptionsService.processReturnAdmin(u.companyId, body);
  }
}
