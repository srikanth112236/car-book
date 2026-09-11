import { Body, Controller, Get, Headers, HttpCode, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { SaasTenantBillingService } from './saas-tenant-billing.service';
import { CurrentUser, AuthUser } from '../common/decorators/current-user.decorator';
import { Public } from '../common/decorators/auth.decorators';

@ApiTags('saas-billing')
@ApiBearerAuth()
@Controller('saas')
export class SaasTenantBillingController {
  constructor(private readonly saasTenantBillingService: SaasTenantBillingService) {}

  @Public()
  @Post('webhook')
  @HttpCode(200)
  handleWebhook(@Body() payload: any, @Headers('x-razorpay-signature') signature?: string) {
    return this.saasTenantBillingService.processRazorpayWebhook(payload, signature);
  }

  @Get('my-subscription')
  getMySubscription(@CurrentUser() u: AuthUser) {
    return this.saasTenantBillingService.getMySubscription(u);
  }

  @Get('plans')
  getActivePlans() {
    return this.saasTenantBillingService.getActivePlans();
  }

  @Post('initiate-trial-fee')
  @HttpCode(200)
  initiateTrialFee(@CurrentUser() u: AuthUser) {
    return this.saasTenantBillingService.initiateTrialFeeOrder(u);
  }

  @Post('verify-trial-fee')
  @HttpCode(200)
  verifyTrialFee(
    @CurrentUser() u: AuthUser,
    @Body() body: { razorpayOrderId: string; razorpayPaymentId: string; razorpaySignature?: string },
  ) {
    return this.saasTenantBillingService.verifyTrialFeePayment(u, body);
  }

  @Post('validate-promo')
  @HttpCode(200)
  validatePromo(
    @CurrentUser() u: AuthUser,
    @Body() body: { code: string; planId: string; billingCycle: 'monthly' | 'yearly' },
  ) {
    return this.saasTenantBillingService.validatePromoCode(u, body.code, body.planId, body.billingCycle);
  }

  @Post('create-plan-checkout')
  @HttpCode(200)
  createPlanCheckout(
    @CurrentUser() u: AuthUser,
    @Body() body: { planId: string; billingCycle: 'monthly' | 'yearly'; promoCode?: string },
  ) {
    return this.saasTenantBillingService.createPlanCheckoutOrder(u, body);
  }

  @Post('verify-plan-payment')
  @HttpCode(200)
  verifyPlanPayment(
    @CurrentUser() u: AuthUser,
    @Body() body: { razorpayOrderId: string; razorpayPaymentId: string; razorpaySignature?: string },
  ) {
    return this.saasTenantBillingService.verifyPlanPayment(u, body);
  }

  @Post('onboarding-complete')
  @HttpCode(200)
  completeOnboarding(@CurrentUser() u: AuthUser, @Body() body?: any) {
    return this.saasTenantBillingService.completeOnboarding(u, body);
  }

  @Post('check-lifecycle')
  @HttpCode(200)
  checkLifecycle(@CurrentUser() u: AuthUser) {
    return this.saasTenantBillingService.checkAndEnforceTenantLifecycle(u);
  }
}
