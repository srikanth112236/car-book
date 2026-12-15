import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Headers,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UnauthorizedException,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import { PortalService } from './portal.service';
import { Public } from '../common/decorators/auth.decorators';
import { RequireFeature } from '../common/decorators/feature.decorator';

@ApiTags('portal')
@RequireFeature('customerPortal')
@Controller(['public', 'portal'])
export class PortalController {
  constructor(
    private portal: PortalService,
    private jwt: JwtService,
    private config: ConfigService,
  ) {}

  private async portalUser(authHeader?: string, write = false) {
    if (!authHeader) throw new UnauthorizedException('Sign in to access the customer portal');
    const token = authHeader.replace(/^Bearer\s+/i, '').trim();
    if (!token) throw new UnauthorizedException('Sign in to access the customer portal');
    try {
      const payload = await this.jwt.verifyAsync(token, {
        secret: this.config.get<string>('app.jwtAccessSecret'),
      });
      // Public route ≠ unvalidated session: re-check user status, tokenVersion
      // and tenant lifecycle before any customer data is returned.
      await this.portal.assertPortalSession(payload, { write });
      return payload;
    } catch (err: any) {
      if (err instanceof UnauthorizedException || err instanceof ForbiddenException) throw err;
      throw new UnauthorizedException('Invalid or expired session');
    }
  }

  private contactMatches(payload: any, input: string) {
    const value = (input || '').trim().toLowerCase();
    if (!value) return false;
    const email = String(payload.email || '').toLowerCase();
    const phone = String(payload.phone || '').replace(/\D/g, '');
    const inputDigits = value.replace(/\D/g, '');
    if (email && value === email) return true;
    if (phone && inputDigits && inputDigits.endsWith(phone.slice(-10))) return true;
    return false;
  }

  @Public()
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @Post('track')
  async track(
    @Body() dto: { phone: string; bookingNumber?: string; companyId?: string },
    @Headers('authorization') authHeader?: string,
  ) {
    const payload = await this.portalUser(authHeader);
    if (!this.contactMatches(payload, dto.phone)) {
      throw new ForbiddenException('You can only view your own bookings');
    }
    return this.portal.track({
      ...dto,
      companyId: payload.companyId,
      userId: String(payload.sub || ''),
    });
  }

  @Public()
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @Get('notifications')
  async notifications(
    @Headers('authorization') authHeader?: string,
    @Query('limit') limit?: string,
  ) {
    const payload = await this.portalUser(authHeader);
    return this.portal.customerNotifications(payload, Number(limit) || 50);
  }

  @Public()
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @Post('notifications/:id/read')
  async readNotification(
    @Headers('authorization') authHeader: string | undefined,
    @Param('id') id: string,
  ) {
    const payload = await this.portalUser(authHeader);
    return this.portal.markCustomerNotificationRead(payload, id);
  }

  @Public()
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @Post('notifications/read-all')
  async readAllNotifications(@Headers('authorization') authHeader?: string) {
    const payload = await this.portalUser(authHeader);
    return this.portal.markAllCustomerNotificationsRead(payload);
  }

  @Get('notification-preferences')
  async getNotificationPreferences(@Headers('authorization') authHeader?: string) {
    const payload = await this.portalUser(authHeader);
    return this.portal.getNotificationPreferences(payload);
  }

  @Patch('notification-preferences')
  async updateNotificationPreferences(
    @Body() dto: { preferences?: Record<string, any> },
    @Headers('authorization') authHeader?: string,
  ) {
    const payload = await this.portalUser(authHeader, true);
    return this.portal.updateNotificationPreferences(
      payload,
      dto?.preferences ?? (dto as any) ?? {},
    );
  }

  @Public()
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @Get('offers')
  async offers(
    @Query('companyId') companyId?: string,
    @Headers('authorization') authHeader?: string,
  ) {
    let resolvedCompanyId = companyId;
    if (authHeader) {
      try {
        const payload = await this.portalUser(authHeader);
        resolvedCompanyId = payload.companyId;
      } catch {
        /* public request without a valid portal session */
      }
    }
    return this.portal.publicOffers(resolvedCompanyId);
  }

  @Public()
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @Get('company')
  async company(
    @Query('companyId') companyId?: string,
    @Headers('authorization') authHeader?: string,
  ) {
    let resolvedCompanyId = companyId;
    if (authHeader) {
      try {
        const payload = await this.portalUser(authHeader);
        resolvedCompanyId = payload.companyId;
      } catch {
        /* public request without a valid portal session */
      }
    }
    return this.portal.publicCompany(resolvedCompanyId);
  }

  @Public()
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @Post('profile')
  async updateProfile(
    @Body() dto: {
      phone?: string;
      customerId?: string;
      name?: string;
      email?: string;
      emergencyContact?: any;
      savedAddresses?: any[];
      corporateGst?: any;
      preferences?: any;
      savedKyc?: any;
      companyId?: string;
    },
    @Headers('authorization') authHeader?: string,
  ) {
    const payload = await this.portalUser(authHeader, true);
    const customer = await this.portal.customerForUser(payload);
    return this.portal.updateProfile({
      ...dto,
      customerId: String(customer._id),
      companyId: payload.companyId,
    });
  }

  @Public()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get('p2/saved-options')
  async savedOptions(@Headers('authorization') authHeader?: string) {
    const payload = await this.portalUser(authHeader);
    return this.portal.savedDriverVehicleOptions(payload);
  }

  @Public()
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('p2/preferences')
  async savePreferences(
    @Body() dto: { savedDriverIds?: string[]; preferredVehicleIds?: string[] },
    @Headers('authorization') authHeader?: string,
  ) {
    const payload = await this.portalUser(authHeader, true);
    return this.portal.savePortalPreferences(payload, dto || {});
  }

  @Public()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get('analytics')
  async analytics(@Headers('authorization') authHeader?: string) {
    const payload = await this.portalUser(authHeader);
    return this.portal.customerAnalytics(payload);
  }

  @Public()
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Get('bookings/:bookingId/messages')
  async bookingMessages(
    @Param('bookingId') bookingId: string,
    @Headers('authorization') authHeader?: string,
  ) {
    const payload = await this.portalUser(authHeader);
    return this.portal.bookingMessages(payload, bookingId);
  }

  @Public()
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('bookings/:bookingId/messages')
  async sendBookingMessage(
    @Param('bookingId') bookingId: string,
    @Body() dto: { message?: string },
    @Headers('authorization') authHeader?: string,
  ) {
    const payload = await this.portalUser(authHeader, true);
    return this.portal.sendBookingMessage(payload, bookingId, dto?.message || '');
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Get('privacy/export')
  async privacyExport(@Headers('authorization') authHeader?: string) {
    const payload = await this.portalUser(authHeader);
    return this.portal.exportPrivacy(payload);
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('privacy/request')
  async privacyRequest(
    @Body() dto: { type: 'erasure' | 'rectification'; notes?: string },
    @Headers('authorization') authHeader?: string,
  ) {
    const payload = await this.portalUser(authHeader, true);
    if (!['erasure', 'rectification'].includes(String(dto?.type))) {
      throw new ForbiddenException('Invalid privacy request type');
    }
    return this.portal.requestPrivacy(payload, dto.type, dto.notes);
  }

  @Public()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get('privacy/requests')
  async privacyRequests(@Headers('authorization') authHeader?: string) {
    const payload = await this.portalUser(authHeader);
    return this.portal.listPrivacyRequests(payload);
  }

  @Public()
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @Get('bookings/:bookingId/tracking')
  async bookingTracking(
    @Param('bookingId') bookingId: string,
    @Headers('authorization') authHeader?: string,
  ) {
    const payload = await this.portalUser(authHeader);
    return this.portal.customerBookingTracking(payload, bookingId);
  }

  @Public()
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @Get('bookings/:bookingId/relay')
  async bookingRelay(
    @Param('bookingId') bookingId: string,
    @Headers('authorization') authHeader?: string,
  ) {
    const payload = await this.portalUser(authHeader);
    return this.portal.customerRelayJourney(payload, bookingId);
  }

  @Public()
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @Get('bookings/:bookingId/share')
  async shareBooking(
    @Param('bookingId') bookingId: string,
    @Headers('authorization') authHeader?: string,
  ) {
    const payload = await this.portalUser(authHeader);
    return this.portal.customerBookingShare(payload, bookingId);
  }

  @Public()
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @Get('bookings/:bookingId/cancellation-preview')
  async cancellationPreview(
    @Param('bookingId') bookingId: string,
    @Headers('authorization') authHeader?: string,
  ) {
    const payload = await this.portalUser(authHeader);
    return this.portal.cancellationPreview(payload, bookingId);
  }

  @Public()
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @Get('bookings/:bookingId/reschedule-options')
  async rescheduleOptions(
    @Param('bookingId') bookingId: string,
    @Query('start') start: string | undefined,
    @Headers('authorization') authHeader?: string,
  ) {
    const payload = await this.portalUser(authHeader);
    return this.portal.rescheduleOptions(payload, bookingId, start);
  }

  @Public()
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @Get('bookings/:bookingId/money')
  async bookingMoney(
    @Param('bookingId') bookingId: string,
    @Headers('authorization') authHeader?: string,
  ) {
    const payload = await this.portalUser(authHeader);
    return this.portal.bookingMoney(payload, bookingId);
  }

  @Public()
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @Post('bookings/:bookingId/payment')
  async bookingPayment(
    @Param('bookingId') bookingId: string,
    @Body() dto: { method?: string; reference?: string; savedMethodId?: string; notes?: string },
    @Headers('authorization') authHeader?: string,
  ) {
    const payload = await this.portalUser(authHeader, true);
    return this.portal.requestCustomerBookingPayment(payload, bookingId, dto || {});
  }

  @Public()
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @Post('bookings/:bookingId/payment/order')
  async createBookingPaymentOrder(
    @Param('bookingId') bookingId: string,
    @Body() dto: { amount?: number },
    @Headers('authorization') authHeader?: string,
  ) {
    const payload = await this.portalUser(authHeader, true);
    return this.portal.createCustomerBookingPaymentOrder(payload, bookingId, dto?.amount);
  }

  @Public()
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @Post('bookings/:bookingId/payment/verify')
  async verifyBookingPayment(
    @Param('bookingId') bookingId: string,
    @Body() dto: { razorpayOrderId: string; razorpayPaymentId: string; razorpaySignature: string },
    @Headers('authorization') authHeader?: string,
  ) {
    const payload = await this.portalUser(authHeader, true);
    return this.portal.verifyCustomerBookingPayment(payload, bookingId, dto || ({} as any));
  }

  @Public()
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @Get('receipts')
  async customerReceipts(@Headers('authorization') authHeader?: string) {
    const payload = await this.portalUser(authHeader);
    return this.portal.customerReceipts(payload);
  }

  @Public()
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @Post('bookings/:bookingId/reschedule')
  async rescheduleBooking(
    @Param('bookingId') bookingId: string,
    @Body() dto: { scheduledAt: string; reason?: string },
    @Headers('authorization') authHeader?: string,
  ) {
    const payload = await this.portalUser(authHeader, true);
    return this.portal.rescheduleCustomerBooking(payload, bookingId, dto?.scheduledAt, dto?.reason);
  }

  @Public()
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @Post('bookings/:bookingId/cancel')
  async cancelBooking(
    @Param('bookingId') bookingId: string,
    @Body() dto: { reason?: string },
    @Headers('authorization') authHeader?: string,
  ) {
    const payload = await this.portalUser(authHeader, true);
    return this.portal.cancelCustomerBooking(payload, bookingId, dto?.reason);
  }

  @Public()
  @Throttle({ default: { limit: 45, ttl: 60000 } })
  @Get('support/tickets')
  async supportTickets(@Headers('authorization') authHeader?: string) {
    const payload = await this.portalUser(authHeader);
    return this.portal.listCustomerSupportTickets(payload);
  }

  @Public()
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @Post('support/tickets')
  async createSupportTicket(
    @Body() dto: { subject?: string; description?: string; category?: string; priority?: string },
    @Headers('authorization') authHeader?: string,
  ) {
    const payload = await this.portalUser(authHeader, true);
    return this.portal.createCustomerSupportTicket(payload, dto);
  }

  @Public()
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @Get('support/tickets/:id')
  async supportTicket(
    @Param('id') id: string,
    @Headers('authorization') authHeader?: string,
  ) {
    const payload = await this.portalUser(authHeader);
    return this.portal.getCustomerSupportTicket(payload, id);
  }

  @Public()
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @Post('support/tickets/:id/messages')
  async supportTicketMessage(
    @Param('id') id: string,
    @Body() dto: { text?: string },
    @Headers('authorization') authHeader?: string,
  ) {
    const payload = await this.portalUser(authHeader, true);
    return this.portal.addCustomerSupportMessage(payload, id, dto?.text || '');
  }

  @Public()
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @Get('payment-methods')
  async paymentMethods(@Headers('authorization') authHeader?: string) {
    const payload = await this.portalUser(authHeader);
    return this.portal.listCustomerPaymentMethods(payload);
  }

  @Public()
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @Post('payment-methods')
  async addPaymentMethod(
    @Body() dto: { type?: string; label?: string; last4?: string; upiId?: string },
    @Headers('authorization') authHeader?: string,
  ) {
    const payload = await this.portalUser(authHeader, true);
    return this.portal.addCustomerPaymentMethod(payload, dto);
  }

  @Public()
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @Delete('payment-methods/:id')
  async removePaymentMethod(
    @Param('id') id: string,
    @Headers('authorization') authHeader?: string,
  ) {
    const payload = await this.portalUser(authHeader, true);
    return this.portal.removeCustomerPaymentMethod(payload, id);
  }

  @Public()
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @Post('handover')
  async saveHandover(
    @Body() dto: {
      bookingId: string;
      type: 'kyc' | 'pickup' | 'return';
      kycData?: any;
      handoverData?: any;
      companyId?: string;
      customerId?: string;
    },
    @Headers('authorization') authHeader?: string,
  ) {
    const payload = await this.portalUser(authHeader, true);
    const customer = await this.portal.customerForUser(payload);
    await this.portal.assertBookingOwned(dto.bookingId, String(customer._id), payload.companyId);
    return this.portal.saveHandover({
      ...dto,
      customerId: String(customer._id),
      companyId: payload.companyId,
    });
  }

  @Public()
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @Post('handover/video')
  @UseInterceptors(FileInterceptor('video', { limits: { fileSize: 50 * 1024 * 1024 } }))
  async saveHandoverVideo(
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body() dto: { bookingId?: string; type?: 'pickup' | 'return'; companyId?: string },
    @Headers('authorization') authHeader?: string,
  ) {
    const payload = await this.portalUser(authHeader, true);
    if (!dto.bookingId) {
      throw new BadRequestException('bookingId is required for a handover video');
    }
    const customer = await this.portal.customerForUser(payload);
    await this.portal.assertBookingOwned(dto.bookingId, String(customer._id), payload.companyId);
    return this.portal.saveHandoverVideo({ ...dto, companyId: payload.companyId }, file);
  }

  @Public()
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @Post('bookings/qr-verify')
  async verifyCustomerBookingQr(
    @Body() dto: { qrPassCode: string; purpose?: 'pickup' | 'return' },
    @Headers('authorization') authHeader?: string,
  ) {
    const payload = await this.portalUser(authHeader);
    return this.portal.verifyCustomerBookingQr(payload, dto?.qrPassCode, dto?.purpose);
  }

  @Public()
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @Get('bookings/:bookingId/contract')
  async customerContract(
    @Param('bookingId') bookingId: string,
    @Headers('authorization') authHeader?: string,
  ) {
    const payload = await this.portalUser(authHeader);
    return this.portal.customerContract(payload, bookingId);
  }

  @Public()
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @Post('bookings/:bookingId/contract/sign')
  async signCustomerContract(
    @Param('bookingId') bookingId: string,
    @Body() dto: { signatureDataUrl: string },
    @Headers('authorization') authHeader?: string,
    @Req() req?: any,
  ) {
    const payload = await this.portalUser(authHeader, true);
    return this.portal.signCustomerContract(
      payload,
      bookingId,
      dto?.signatureDataUrl,
      String(req?.ip || req?.headers?.['x-forwarded-for'] || ''),
      String(req?.headers?.['user-agent'] || ''),
    );
  }

  @Public()
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @Get('bookings/:bookingId/contract/archive')
  async customerContractArchive(
    @Param('bookingId') bookingId: string,
    @Headers('authorization') authHeader?: string,
  ) {
    const payload = await this.portalUser(authHeader);
    return this.portal.customerContractArchive(payload, bookingId);
  }

  @Public()
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @Get('bookings/:bookingId/contract/archive/verify')
  async verifyCustomerContractArchive(
    @Param('bookingId') bookingId: string,
    @Headers('authorization') authHeader?: string,
  ) {
    const payload = await this.portalUser(authHeader);
    return this.portal.verifyCustomerContractArchive(payload, bookingId);
  }

  @Public()
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @Get('bookings/:bookingId/inspections')
  async customerInspections(
    @Param('bookingId') bookingId: string,
    @Headers('authorization') authHeader?: string,
  ) {
    const payload = await this.portalUser(authHeader);
    return this.portal.customerInspections(payload, bookingId);
  }

  @Public()
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @Post('inspections/:id/dispute')
  async disputeInspectionDamage(
    @Param('id') id: string,
    @Body() dto: { reason: string },
    @Headers('authorization') authHeader?: string,
  ) {
    const payload = await this.portalUser(authHeader, true);
    return this.portal.disputeInspectionDamage(payload, id, dto?.reason);
  }

  @Public()
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @Get('reviews')
  async customerReviews(@Headers('authorization') authHeader?: string) {
    const payload = await this.portalUser(authHeader);
    return this.portal.customerReviews(payload);
  }

  @Public()
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @Post('reviews/:bookingId')
  async submitCustomerReview(
    @Param('bookingId') bookingId: string,
    @Body() dto: { rating?: number; comment?: string },
    @Headers('authorization') authHeader?: string,
  ) {
    const payload = await this.portalUser(authHeader, true);
    return this.portal.submitCustomerReview(payload, bookingId, dto || {});
  }

  @Public()
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @Get('offers/claims')
  async customerOfferClaims(@Headers('authorization') authHeader?: string) {
    const payload = await this.portalUser(authHeader);
    return this.portal.customerOfferClaims(payload);
  }

  @Public()
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @Post('offers/:offerId/claim')
  async claimCustomerOffer(
    @Param('offerId') offerId: string,
    @Headers('authorization') authHeader?: string,
  ) {
    const payload = await this.portalUser(authHeader, true);
    return this.portal.claimCustomerOffer(payload, offerId);
  }

  @Public()
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @Post('rewards/redeem')
  async redeemCustomerRewards(
    @Body() dto: { bookingId: string; points: number; idempotencyKey?: string },
    @Headers('authorization') authHeader?: string,
  ) {
    const payload = await this.portalUser(authHeader, true);
    return this.portal.redeemCustomerRewards(
      payload,
      dto?.bookingId,
      Number(dto?.points),
      dto?.idempotencyKey,
    );
  }

  @Public()
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @Get('vehicles')
  async vehicles(@Headers('authorization') authHeader?: string) {
    const payload = await this.portalUser(authHeader);
    return this.portal.customerVehicles(payload);
  }

  @Public()
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @Get('subscriptions/plans')
  async caasPlans(@Headers('authorization') authHeader?: string) {
    const payload = await this.portalUser(authHeader);
    return this.portal.caasPlans(payload);
  }

  @Public()
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @Get('subscriptions/my-subscription')
  async caasSubscription(@Headers('authorization') authHeader?: string) {
    const payload = await this.portalUser(authHeader);
    return this.portal.caasSubscription(payload);
  }

  @Public()
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @Get('subscriptions/agreement')
  async caasAgreement(@Headers('authorization') authHeader?: string) {
    const payload = await this.portalUser(authHeader);
    return this.portal.caasAgreement(payload);
  }

  @Public()
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @Post('subscriptions/esign')
  async caasEsign(
    @Body() dto: { signatureHash?: string },
    @Headers('authorization') authHeader?: string,
  ) {
    const payload = await this.portalUser(authHeader, true);
    return this.portal.caasEsign(payload, dto?.signatureHash);
  }

  @Public()
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @Post('subscriptions/subscribe')
  async caasSubscribe(
    @Body() dto: { planId: string; initialVehicleId?: string; durationMonths?: number; promoCode?: string },
    @Headers('authorization') authHeader?: string,
  ) {
    const payload = await this.portalUser(authHeader, true);
    if (!dto?.planId) throw new ForbiddenException('planId is required');
    return this.portal.caasSubscribe(
      payload,
      dto.planId,
      dto.initialVehicleId,
      dto.durationMonths || 1,
      dto.promoCode,
    );
  }

  @Public()
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @Post('subscriptions/validate-promo')
  async validateSubscriptionPromo(
    @Body() dto: { code: string; planId: string },
    @Headers('authorization') authHeader?: string,
  ) {
    const payload = await this.portalUser(authHeader);
    if (!dto?.code || !dto?.planId) throw new ForbiddenException('code and planId are required');
    return this.portal.caasValidatePromo(payload, dto.code, dto.planId);
  }

  @Public()
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @Post('subscriptions/request-swap')
  async caasSwap(
    @Body() dto: { toVehicleId: string; notes?: string },
    @Headers('authorization') authHeader?: string,
  ) {
    const payload = await this.portalUser(authHeader, true);
    if (!dto?.toVehicleId) throw new ForbiddenException('toVehicleId is required');
    return this.portal.caasSwap(payload, dto.toVehicleId, dto.notes);
  }

  @Public()
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @Post('subscriptions/submit-payment')
  async caasSubmitPayment(
    @Body() dto: { subscriptionId?: string; method: 'cash' | 'upi' | 'razorpay'; transactionRef?: string; receiptUrl?: string },
    @Headers('authorization') authHeader?: string,
  ) {
    const payload = await this.portalUser(authHeader, true);
    return this.portal.caasSubmitPayment(payload, dto);
  }

  @Public()
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @Post('subscriptions/request-return')
  async caasReturn(
    @Body() dto: { notes?: string },
    @Headers('authorization') authHeader?: string,
  ) {
    const payload = await this.portalUser(authHeader, true);
    return this.portal.caasRequestReturn(payload, dto?.notes);
  }

  @Public()
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @Post('kyc/upload')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 15 * 1024 * 1024 } }))
  async uploadKycFile(
    @UploadedFile() file: Express.Multer.File | undefined,
    @Headers('authorization') authHeader?: string,
  ) {
    const payload = await this.portalUser(authHeader, true);
    const role = String(payload.role || '').toUpperCase();
    const perms: string[] = Array.isArray(payload.permissions) ? payload.permissions : [];
    const kycStaff = perms.includes('*') || perms.includes('kyc.verify') || perms.includes('kyc.manage');
    if (role !== 'CUSTOMER' && !kycStaff) {
      throw new ForbiddenException('Only customers or KYC reviewers can upload identity documents');
    }
    return this.portal.uploadKycFile(file, payload.companyId);
  }
}
