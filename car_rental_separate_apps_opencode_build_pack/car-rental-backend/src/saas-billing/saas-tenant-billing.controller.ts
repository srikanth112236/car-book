import { Body, Controller, Get, Headers, HttpCode, Param, Patch, Post, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { SaasTenantBillingService } from './saas-tenant-billing.service';
import { CurrentUser, AuthUser } from '../common/decorators/current-user.decorator';
import { Public, RequirePermissions } from '../common/decorators/auth.decorators';

@ApiTags('saas-billing')
@ApiBearerAuth()
@Controller('saas')
export class SaasTenantBillingController {
  constructor(private readonly saasTenantBillingService: SaasTenantBillingService) {}

  @Public()
  @Post('webhook')
  @HttpCode(200)
  handleWebhook(
    @Body() payload: any,
    @Headers('x-razorpay-signature') signature?: string,
    @Req() req?: any,
  ) {
    return this.saasTenantBillingService.processRazorpayWebhook(payload, signature, req?.rawBody);
  }

  @RequirePermissions('settings.manage')
  @Get('my-subscription')
  getMySubscription(@CurrentUser() u: AuthUser) {
    return this.saasTenantBillingService.getMySubscription(u);
  }

  @RequirePermissions('settings.manage')
  @Get('onboarding')
  getOnboarding(@CurrentUser() u: AuthUser) {
    return this.saasTenantBillingService.getOnboardingState(u);
  }

  @RequirePermissions('settings.manage')
  @Patch('onboarding')
  updateOnboarding(@CurrentUser() u: AuthUser, @Body() body: { step?: number; checklist?: Record<string, any> }) {
    return this.saasTenantBillingService.updateOnboardingState(u, body);
  }

  @Get('plans')
  getActivePlans() {
    return this.saasTenantBillingService.getActivePlans();
  }

  // Any authenticated staff member needs their own tenant's feature map so
  // role portals can enforce plan gates consistently (not only settings admins).
  @Get('entitlements')
  getEntitlements(
    @CurrentUser() u: AuthUser,
    @Query('branchId') branchId?: string,
    @Headers('x-branch-id') headerBranchId?: string,
  ) {
    return this.saasTenantBillingService.getEntitlements(u, branchId || headerBranchId);
  }

  @RequirePermissions('settings.manage')
  @Get('change-plan/preview')
  previewPlanChange(
    @CurrentUser() u: AuthUser,
    @Query('planId') planId: string,
    @Query('billingCycle') billingCycle: 'monthly' | 'yearly',
  ) {
    return this.saasTenantBillingService.previewPlanChange(u, planId, billingCycle === 'yearly' ? 'yearly' : 'monthly');
  }

  @RequirePermissions('settings.manage')
  @Post('change-plan')
  @HttpCode(200)
  createChangeOrder(
    @CurrentUser() u: AuthUser,
    @Body() body: { planId: string; billingCycle: 'monthly' | 'yearly' },
  ) {
    return this.saasTenantBillingService.createChangeOrder(u, body.planId, body.billingCycle === 'yearly' ? 'yearly' : 'monthly');
  }

  @RequirePermissions('settings.manage')
  @Get('change-orders')
  listChangeOrders(@CurrentUser() u: AuthUser) {
    return this.saasTenantBillingService.listChangeOrders(u);
  }

  @RequirePermissions('settings.manage')
  @Post('change-orders/:id/apply')
  @HttpCode(200)
  applyChangeOrder(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.saasTenantBillingService.applyChangeOrder(u, id);
  }

  @RequirePermissions('settings.manage')
  @Get('dunning')
  listDunning(@CurrentUser() u: AuthUser) {
    return this.saasTenantBillingService.listDunning(u);
  }

  @RequirePermissions('settings.manage')
  @Post('dunning/attempt')
  @HttpCode(200)
  recordDunning(@CurrentUser() u: AuthUser, @Body() body: { reason?: string; invoiceId?: string }) {
    return this.saasTenantBillingService.recordDunning(u, body?.reason || 'Payment failed', body?.invoiceId);
  }

  @RequirePermissions('settings.manage')
  @Get('invoices')
  getInvoices(@CurrentUser() u: AuthUser) {
    return this.saasTenantBillingService.getInvoices(u);
  }

  @RequirePermissions('settings.manage')
  @Get('invoices/:id')
  getInvoice(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.saasTenantBillingService.getInvoice(u, id);
  }

  @Get('trial-config')
  trialConfig() {
    return this.saasTenantBillingService.trialConfig();
  }

  @RequirePermissions('settings.manage')
  @Post('initiate-trial-fee')
  @HttpCode(200)
  initiateTrialFee(@CurrentUser() u: AuthUser) {
    return this.saasTenantBillingService.initiateTrialFeeOrder(u);
  }

  @RequirePermissions('settings.manage')
  @Post('verify-trial-fee')
  @HttpCode(200)
  verifyTrialFee(
    @CurrentUser() u: AuthUser,
    @Body() body: { razorpayOrderId: string; razorpayPaymentId: string; razorpaySignature?: string },
  ) {
    return this.saasTenantBillingService.verifyTrialFeePayment(u, body);
  }

  @RequirePermissions('settings.manage')
  @Post('validate-promo')
  @HttpCode(200)
  validatePromo(
    @CurrentUser() u: AuthUser,
    @Body() body: { code: string; planId: string; billingCycle: 'monthly' | 'yearly' },
  ) {
    return this.saasTenantBillingService.validatePromoCode(u, body.code, body.planId, body.billingCycle);
  }

  @RequirePermissions('settings.manage')
  @Post('create-plan-checkout')
  @HttpCode(200)
  createPlanCheckout(
    @CurrentUser() u: AuthUser,
    @Body() body: { planId: string; billingCycle: 'monthly' | 'yearly'; promoCode?: string },
  ) {
    return this.saasTenantBillingService.createPlanCheckoutOrder(u, body);
  }

  @RequirePermissions('settings.manage')
  @Post('verify-plan-payment')
  @HttpCode(200)
  verifyPlanPayment(
    @CurrentUser() u: AuthUser,
    @Body() body: { razorpayOrderId: string; razorpayPaymentId: string; razorpaySignature?: string },
  ) {
    return this.saasTenantBillingService.verifyPlanPayment(u, body);
  }

  @RequirePermissions('settings.manage')
  @Post('onboarding-complete')
  @HttpCode(200)
  completeOnboarding(@CurrentUser() u: AuthUser, @Body() body?: any) {
    return this.saasTenantBillingService.completeOnboarding(u, body);
  }

  @RequirePermissions('settings.manage')
  @Post('check-lifecycle')
  @HttpCode(200)
  checkLifecycle(@CurrentUser() u: AuthUser) {
    return this.saasTenantBillingService.checkAndEnforceTenantLifecycle(u);
  }
}
