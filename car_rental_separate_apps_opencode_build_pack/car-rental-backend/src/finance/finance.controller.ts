import { BadRequestException, Body, Controller, Get, Headers, HttpCode, Param, Patch, Post, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { FinanceService } from './finance.service';
import { CreateDiscountDto, CreateOfferDto, CreatePaymentDto, ValidateCouponDto } from './dto/finance.dto';
import { CurrentUser, AuthUser } from '../common/decorators/current-user.decorator';
import { RequirePermissions } from '../common/decorators/auth.decorators';
import { ApprovalsService } from '../common/approvals/approvals.service';
import { Public } from '../common/decorators/auth.decorators';
import { RequireFeature } from '../common/decorators/feature.decorator';

@ApiTags('finance')
@ApiBearerAuth()
@RequireFeature('gstInvoices')
@Controller()
export class FinanceController {
  constructor(
    private finance: FinanceService,
    private approvals: ApprovalsService,
  ) {}

  @RequirePermissions('payments.view')
  @Get('payments')
  listPayments(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.finance.listPayments(u, q);
  }

  @Public()
  @Post('payments/razorpay/webhook')
  @HttpCode(200)
  razorpayWebhook(
    @Body() payload: any,
    @Headers('x-razorpay-signature') signature?: string,
    @Req() req?: any,
  ) {
    return this.finance.processBookingRazorpayWebhook(payload, signature, req?.rawBody);
  }

  @RequirePermissions('payments.view')
  @Get('payments/reconciliation')
  reconciliation(@CurrentUser() u: AuthUser, @Query('date') date?: string) {
    return this.finance.bookingReconciliation(u, date);
  }

  @RequirePermissions('payments.view')
  @Get('payments/reconciliation/runs')
  reconciliationRuns(@CurrentUser() u: AuthUser, @Query('limit') limit?: string) {
    return this.finance.listReconciliationRuns(u, Number(limit) || 30);
  }

  @RequirePermissions('payments.view')
  @Get('gst/summary')
  gstSummary(@CurrentUser() u: AuthUser, @Query('month') month?: string) {
    return this.finance.gstSummary(u, month);
  }

  @RequirePermissions('invoices.view')
  @Get('gst/adapter-status')
  gstAdapterStatus(@CurrentUser() u: AuthUser) {
    return this.finance.gstAdapterStatus(u);
  }

  @RequirePermissions('invoices.manage')
  @Post('invoices/:id/e-invoice/request')
  requestEInvoice(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.finance.requestGstDocument(u, id, 'e_invoice');
  }

  @RequirePermissions('invoices.manage')
  @Post('invoices/:id/e-invoice/reference')
  recordEInvoice(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() b: any) {
    return this.finance.recordGstDocumentReference(u, id, { ...b, kind: 'e_invoice' });
  }

  @RequirePermissions('invoices.manage')
  @Post('invoices/:id/eway/request')
  requestEWay(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.finance.requestGstDocument(u, id, 'eway');
  }

  @RequirePermissions('invoices.manage')
  @Post('invoices/:id/eway/reference')
  recordEWay(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() b: any) {
    return this.finance.recordGstDocumentReference(u, id, { ...b, kind: 'eway' });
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
    return this.finance.requestRefund(u, id, b?.amount, b?.reason, b?.idempotencyKey);
  }

  @RequirePermissions('payments.refund')
  @Post('payments/:id/refunds')
  requestRefund(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() b: { amount?: number; reason?: string; idempotencyKey?: string }) {
    return this.finance.requestRefund(u, id, b?.amount, b?.reason, b?.idempotencyKey);
  }

  @RequirePermissions('payments.view')
  @Get('payments/:id/refunds')
  listPaymentRefunds(@CurrentUser() u: AuthUser, @Param('id') id: string, @Query() q: any) {
    return this.finance.listRefundRequests(u, { ...q, paymentId: id });
  }

  @RequirePermissions('payments.view')
  @Get('refunds')
  listRefunds(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.finance.listRefundRequests(u, q);
  }

  @RequirePermissions('payments.view')
  @Get('refunds/:id')
  getRefund(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.finance.getRefundRequest(u, id);
  }

  @RequirePermissions('payments.refund')
  @Post('refunds/:id/approve')
  approveRefund(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.finance.approveRefund(u, id);
  }

  @RequirePermissions('payments.refund')
  @Post('refunds/:id/reject')
  rejectRefund(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() b: { reason?: string }) {
    return this.finance.rejectRefund(u, id, b?.reason);
  }

  @RequirePermissions('payments.refund')
  @Post('refunds/:id/execute')
  executeRefund(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.finance.executeRefund(u, id);
  }

  @RequirePermissions('payments.refund')
  @Post('refunds/:id/sync')
  syncRefund(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.finance.syncRefund(u, id);
  }

  @RequirePermissions('payments.view')
  @Post('payments/reconcile/:bookingId')
  reconcile(@CurrentUser() u: AuthUser, @Param('bookingId') bookingId: string) {
    return this.finance.reconcileBookingPayments(u, bookingId);
  }

  @RequireFeature('onlinePayments')
  @RequirePermissions('payments.manage')
  @Post('payments/razorpay/order')
  createRazorpayOrder(
    @CurrentUser() u: AuthUser,
    @Body() b: { bookingId: string; amount?: number },
  ) {
    return this.finance.createBookingPaymentOrder(u, b.bookingId, b.amount);
  }

  @RequireFeature('onlinePayments')
  @RequirePermissions('payments.manage')
  @Post('payments/razorpay/verify')
  verifyRazorpayPayment(
    @CurrentUser() u: AuthUser,
    @Body() b: { bookingId: string; razorpayOrderId: string; razorpayPaymentId: string; razorpaySignature: string },
  ) {
    return this.finance.verifyBookingPayment(u, b);
  }

  @RequireFeature('onlinePayments')
  @RequirePermissions('payments.manage')
  @Post('bookings/:id/deposit/order')
  createDepositOrder(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.finance.createDepositOrder(u, id);
  }

  @RequirePermissions('payments.manage')
  @Post('bookings/:id/deposit/verify')
  verifyDeposit(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Body() b: { razorpayOrderId: string; razorpayPaymentId: string; razorpaySignature: string },
  ) {
    return this.finance.verifyDepositPayment(u, { bookingId: id, ...b });
  }

  @RequirePermissions('payments.view')
  @Get('bookings/:id/deposits')
  listDeposits(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.finance.listDeposits(u, id);
  }

  @RequirePermissions('reports.export')
  @Get('accounting-export')
  accountingExport(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.finance.accountingExport(u, q || {});
  }

  @RequirePermissions('invoices.view')
  @Get('corporate-billing/summary')
  corporateBillingSummary(
    @CurrentUser() u: AuthUser,
    @Query('period') period?: string,
    @Query('branchId') branchId?: string,
  ) {
    return this.finance.corporateBillingSummary(u, period, branchId);
  }

  @RequirePermissions('invoices.manage')
  @Post('corporate-billing/generate')
  generateCorporateInvoice(@CurrentUser() u: AuthUser, @Body() body: any) {
    return this.finance.generateCorporateInvoice(u, body || {});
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

  @RequirePermissions('invoices.manage')
  @Get('credit-notes')
  listCreditNotes(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.finance.listCreditNotes(u, q);
  }

  @RequirePermissions('invoices.manage')
  @Post('invoices/:id/credit-note')
  issueCreditNote(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Body() b: { amount?: number; reason?: string },
  ) {
    return this.finance.issueCreditNote(u, id, b?.amount, b?.reason);
  }

  @RequirePermissions('invoices.manage')
  @Post('invoices/:id/credit-note-request')
  async requestCreditNote(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Body() b: { amount?: number; reason?: string },
  ) {
    const amount = Number(b?.amount) || 0;
    if (amount <= 0) {
      throw new BadRequestException('A positive credit-note amount is required');
    }
    return this.approvals.create(u, {
      entityType: 'credit_note',
      entityId: id,
      action: 'issue',
      amount,
      reason: b?.reason || 'Invoice adjustment',
    });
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
