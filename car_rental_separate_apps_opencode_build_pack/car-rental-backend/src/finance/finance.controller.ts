import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { FinanceService } from './finance.service';
import { CreateDiscountDto, CreateOfferDto, CreatePaymentDto, ValidateCouponDto } from './dto/finance.dto';
import { CurrentUser, AuthUser } from '../common/decorators/current-user.decorator';
import { RequirePermissions } from '../common/decorators/auth.decorators';

@ApiTags('finance')
@ApiBearerAuth()
@Controller()
export class FinanceController {
  constructor(private finance: FinanceService) {}

  @RequirePermissions('payments.view')
  @Get('payments')
  listPayments(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.finance.listPayments(u, q);
  }

  @RequirePermissions('payments.view')
  @Get('payments/:id')
  getPayment(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.finance.getPayment(u, id);
  }

  @RequirePermissions('payments.view')
  @Post('payments')
  record(@CurrentUser() u: AuthUser, @Body() dto: CreatePaymentDto) {
    return this.finance.recordPayment(u, dto);
  }

  @RequirePermissions('payments.refund')
  @Post('payments/:id/refund')
  refund(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() b: { amount?: number; reason?: string; idempotencyKey?: string }) {
    return this.finance.refundPayment(u, id, b?.amount, b?.reason, b?.idempotencyKey);
  }

  @RequirePermissions('payments.view')
  @Post('payments/reconcile/:bookingId')
  reconcile(@CurrentUser() u: AuthUser, @Param('bookingId') bookingId: string) {
    return this.finance.reconcileBookingPayments(u, bookingId);
  }

  @RequirePermissions('invoices.view')
  @Get('invoices')
  listInvoices(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.finance.listInvoices(u, q);
  }

  @RequirePermissions('invoices.view')
  @Get('invoices/:id')
  getInvoice(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.finance.getInvoice(u, id);
  }

  @RequirePermissions('invoices.create')
  @Post('invoices/from-booking/:bookingId')
  invoice(@CurrentUser() u: AuthUser, @Param('bookingId') bookingId: string) {
    return this.finance.generateInvoice(u, bookingId);
  }

  @RequirePermissions('discounts.manage')
  @Post('discounts')
  createDiscount(@CurrentUser() u: AuthUser, @Body() dto: CreateDiscountDto) {
    return this.finance.createDiscount(u.companyId, dto);
  }

  @RequirePermissions('discounts.manage')
  @Get('discounts')
  listDiscounts(@CurrentUser() u: AuthUser) {
    return this.finance.listDiscounts(u.companyId);
  }

  @RequirePermissions('discounts.manage')
  @Patch('discounts/:id')
  updateDiscount(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() body: Record<string, any>) {
    return this.finance.updateDiscount(u.companyId, id, body);
  }

  @RequirePermissions('bookings.create')
  @Post('discounts/validate')
  validate(@CurrentUser() u: AuthUser, @Body() dto: ValidateCouponDto) {
    return this.finance.validateCoupon(u.companyId, dto);
  }

  @RequirePermissions('offers.manage')
  @Post('offers')
  createOffer(@CurrentUser() u: AuthUser, @Body() dto: CreateOfferDto) {
    return this.finance.createOffer(u.companyId, dto);
  }

  @RequirePermissions('offers.manage')
  @Get('offers')
  listOffers(@CurrentUser() u: AuthUser, @Query('active') active?: string) {
    return this.finance.listOffers(u.companyId, active !== 'false');
  }

  @RequirePermissions('offers.manage')
  @Patch('offers/:id')
  offerStatus(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() b: { status: string }) {
    return this.finance.setOfferStatus(u.companyId, id, b.status);
  }
}
