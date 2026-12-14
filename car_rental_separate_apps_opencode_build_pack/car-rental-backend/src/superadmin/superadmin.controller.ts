import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, Param, Patch, Post, Put, Query, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { SuperadminService } from './superadmin.service';
import { SuperAdminGuard } from '../common/guards/superadmin.guard';
import { CurrentUser, AuthUser } from '../common/decorators/current-user.decorator';

@ApiTags('superadmin')
@ApiBearerAuth()
@UseGuards(SuperAdminGuard)
@Controller('superadmin')
export class SuperadminController {
  constructor(private readonly superadminService: SuperadminService) {}

  @Post('tenants')
  createTenant(
    @Body()
    body: {
      name: string;
      adminEmail: string;
      adminName: string;
      adminPhone: string;
      planCode?: string;
      locationAccessMode?: 'single' | 'multi';
      locationLimit?: number;
    },
  ) {
    return this.superadminService.createTenantAndAdmin(body);
  }

  @Get('tenants')
  listTenants(): Promise<any[]> {
    return this.superadminService.listTenants();
  }

  @Patch('tenants/:id')
  updateTenant(
    @Param('id') id: string,
    @Body() body: { name?: string; adminEmail?: string; adminPhone?: string; planCode?: string; locationAccessMode?: 'single' | 'multi'; locationLimit?: number },
  ) {
    return this.superadminService.updateTenantDetails(id, body);
  }

  @Delete('tenants/:id')
  deleteTenant(@Param('id') id: string) {
    return this.superadminService.deleteTenant(id);
  }

  @Patch('tenants/:id/location-access')
  updateLocationAccess(
    @Param('id') id: string,
    @Body() body: { planCode?: string; locationAccessMode?: 'single' | 'multi'; locationLimit?: number },
  ) {
    return this.superadminService.updateTenantLocationAccess(id, body);
  }

  @Patch('tenants/:id/status')
  updateStatus(@Param('id') id: string, @Body() body: { status: string }) {
    return this.superadminService.updateTenantStatus(id, body.status);
  }

  @Patch('tenants/:id/activate-subscription')
  manualActivateSubscription(
    @Param('id') id: string,
    @Body() body: { days?: number; planId?: string },
  ) {
    return this.superadminService.manualActivateTenantSubscription(id, body.days, body.planId);
  }

  @Get('revenue-snapshots')
  listRevenueSnapshots(@Query('limit') limit?: string) {
    return this.superadminService.listRevenueSnapshots(Number(limit) || 24);
  }

  @Post('revenue-snapshots')
  generateRevenueSnapshot(@CurrentUser() u: AuthUser, @Body() body: { period?: string }) {
    return this.superadminService.generateRevenueSnapshot(body?.period, u.sub);
  }

  @Get('analytics')
  getAnalytics() {
    return this.superadminService.getAnalytics();
  }

  @Get('subscription-roster')
  getSubscriptionRoster() {
    return this.superadminService.getSubscriptionRoster();
  }

  @Get('billing/invoices')
  platformBillingInvoices(@Query('limit') limit?: string) {
    return this.superadminService.listPlatformInvoices(Number(limit) || 100);
  }

  @Get('billing/dunning')
  platformBillingDunning(@Query('limit') limit?: string) {
    return this.superadminService.listPlatformDunning(Number(limit) || 100);
  }

  @Get('billing/change-orders')
  platformBillingChangeOrders(@Query('limit') limit?: string) {
    return this.superadminService.listPlatformChangeOrders(Number(limit) || 100);
  }

  @Get('billing/plans')
  platformBillingPlans() {
    return this.superadminService.getPlatformBillingPlans();
  }

  @Get('billing/payments')
  platformBillingPayments(@Query('limit') limit?: string) {
    return this.superadminService.listPlatformPayments(Number(limit) || 100);
  }

  @Get('tenants/:id/billing/invoices/:invoiceId')
  platformTenantInvoice(@Param('id') id: string, @Param('invoiceId') invoiceId: string) {
    return this.superadminService.getTenantBillingInvoice(id, invoiceId);
  }

  @Post('tenants/:id/billing/invoices/:invoiceId/mark-paid')
  platformMarkTenantInvoicePaid(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Param('invoiceId') invoiceId: string,
    @Body() body: { reference?: string },
  ) {
    return this.superadminService.markTenantInvoicePaid(id, invoiceId, body?.reference, u);
  }

  @Post('tenants/:id/billing/dunning/retry')
  platformRetryTenantDunning(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Body() body: { invoiceId?: string; reason?: string },
  ) {
    return this.superadminService.retryTenantDunning(id, body?.invoiceId, body?.reason, u);
  }

  @Post('tenants/:id/billing/change-orders/preview')
  platformPreviewTenantPlanChange(
    @Param('id') id: string,
    @Body() body: { planId: string; billingCycle?: 'monthly' | 'yearly' },
  ) {
    return this.superadminService.previewTenantPlanChange(id, body.planId, body.billingCycle || 'monthly');
  }

  @Post('tenants/:id/billing/change-orders')
  platformCreateTenantChangeOrder(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Body() body: { planId: string; billingCycle?: 'monthly' | 'yearly' },
  ) {
    return this.superadminService.createTenantChangeOrder(id, body.planId, body.billingCycle || 'monthly', u);
  }

  @Post('tenants/:id/billing/change-orders/:orderId/apply')
  platformApplyTenantChangeOrder(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Param('orderId') orderId: string,
  ) {
    return this.superadminService.applyTenantChangeOrder(id, orderId, u);
  }

  @Get('broadcast-offers')
  getBroadcastOffers() {
    return this.superadminService.getBroadcastOffers();
  }

  @Post('broadcast-offers')
  broadcastOffer(@Body() body: any) {
    return this.superadminService.broadcastOffer(body);
  }

  @Patch('broadcast-offers/:id')
  updateBroadcastOffer(@Param('id') id: string, @Body() body: any) {
    return this.superadminService.updateBroadcastOffer(id, body);
  }

  @Delete('broadcast-offers/:id')
  deleteBroadcastOffer(@Param('id') id: string) {
    return this.superadminService.deleteBroadcastOffer(id);
  }

  @Get('audit-logs')
  getAuditLogs() {
    return this.superadminService.getAuditLogs();
  }

  @Get('system-health')
  getSystemHealth() {
    return this.superadminService.getSystemHealth();
  }

  @Post('tenants/:id/unlock-admin')
  unlockTenantAdmin(@Param('id') id: string) {
    return this.superadminService.unlockTenantAdmin(id);
  }

  @Get('tenants/:id/360')
  tenant360(@Param('id') id: string) {
    return this.superadminService.getTenant360(id);
  }

  @Post('tenants/:id/impersonate')
  async impersonateTenantAdmin(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Body() body: { reason?: string; minutes?: number },
  ) {
    // Platform SuperAdmin is not a tenant owner. Only an assigned support
    // engineer may open an audited tenant session.
    if (u.isPlatformSuperAdmin) {
      throw new ForbiddenException('Platform SuperAdmin cannot access tenant business data');
    }
    if (u.role !== 'SUPPORT_ENGINEER') {
      throw new ForbiddenException('Tenant impersonation requires platform support access');
    }
    await this.superadminService.assertSupportTenantAccess(u, id);
    return this.superadminService.impersonateTenantAdmin(id, u, body || {});
  }

  @Get('tenants/:id/saas-invoice')
  generateSaaSInvoice(@Param('id') id: string) {
    return this.superadminService.generateSaaSInvoice(id);
  }

  @Get('webhook-logs')
  getWebhookLogs() {
    return this.superadminService.getWebhookLogs();
  }

  @Post('webhook-logs/:id/retry')
  retryWebhook(@Param('id') id: string) {
    return this.superadminService.retryWebhook(id);
  }

  @Get('feature-matrix')
  getFeatureMatrix() {
    return this.superadminService.getFeatureMatrix();
  }

  @Patch('feature-matrix')
  updateFeatureMatrix(@Body() body: { planCode: string; features: any }) {
    return this.superadminService.updateFeatureMatrix(body.planCode, body.features);
  }

  @Get('gateway-health')
  getGatewayHealth() {
    return this.superadminService.getGatewayHealth();
  }

  @Get('team')
  getSuperadminTeam(): Promise<any[]> {
    return this.superadminService.getSuperadminTeam();
  }

  @Post('team')
  createSuperadminTeamMember(@Body() body: any) {
    return this.superadminService.createSuperadminTeamMember(body);
  }

  @Post('team/:id/assign-tenant')
  assignReferredTenant(@Param('id') id: string, @Body() body: { tenantId: string }) {
    return this.superadminService.assignReferredTenant(id, body.tenantId);
  }

  @Post('team/:id/activate')
  activateTeamMember(@Param('id') id: string) {
    return this.superadminService.activateTeamMember(id);
  }

  @Patch('team/:id/compliance')
  updatePartnerCompliance(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() body: any) {
    return this.superadminService.updatePartnerCompliance(id, body, u?.email);
  }

  @Post('team/:id/clawback')
  recordPartnerClawback(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() body: any) {
    return this.superadminService.recordPartnerClawback(id, body, u?.email);
  }

  @Get('team/:id/statement')
  getPartnerStatement(@Param('id') id: string) {
    return this.superadminService.getPartnerStatement(id);
  }

  @Get('support-tickets')
  getSupportTickets(@CurrentUser() u: AuthUser): Promise<any[]> {
    return this.superadminService.getSupportTicketsForUser(u);
  }

  @Get('support-tickets/:id/360')
  getSupportTicket360(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.superadminService.getSupportTicket360ForUser(u, id);
  }

  @Get('support-csat')
  getSupportCsat(@CurrentUser() u: AuthUser) {
    return this.superadminService.getSupportCsatQueueForUser(u);
  }

  @Post('support-tickets')
  createSupportTicket(@CurrentUser() u: AuthUser, @Body() body: any) {
    return this.superadminService.createSupportTicketForUser(u, body);
  }

  @Patch('support-tickets/:id')
  updateTicketStatus(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() body: { status: string; assignedTo?: string; priority?: string }) {
    return this.superadminService.updateTicketStatusForUser(u, id, body);
  }

  @Delete('support-tickets/:id')
  deleteSupportTicket(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.superadminService.deleteSupportTicketForUser(u, id);
  }

  @Post('support-tickets/:id/comments')
  addTicketComment(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() body: { text: string }) {
    return this.superadminService.addTicketCommentForUser(u, id, body?.text || '');
  }

  @Post('support-tickets/:id/escalate')
  escalateTicket(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() body: { reason?: string }) {
    return this.superadminService.escalateTicketForUser(u, id, body || {});
  }

  @Post('support-tickets/:id/redact')
  redactSupportTicket(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() body: { reason?: string }) {
    return this.superadminService.redactSupportTicketForUser(u, id, body || {});
  }

  @Post('support-tickets/:id/csat')
  submitTicketCsat(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Body() body: { rating: number; comment?: string },
  ) {
    return this.superadminService.submitTicketCsatForUser(u, id, body);
  }

  @Get('cost-governance')
  costGovernance() {
    return this.superadminService.costGovernance();
  }

  @Patch('tenants/:id/cost-governance')
  updateTenantCostGovernance(@Param('id') id: string, @Body() body: any) {
    return this.superadminService.updateTenantCostGovernance(id, body);
  }

  @Get('tenants/:id/cost-usage')
  tenantCostUsage(@Param('id') id: string) {
    return this.superadminService.getTenantCostUsage(id);
  }

  @Get('enterprise-contracts')
  getEnterpriseContracts() {
    return this.superadminService.getEnterpriseContracts();
  }

  @Get('enterprise-contracts/:id')
  getEnterpriseContract(@Param('id') id: string) {
    return this.superadminService.getEnterpriseContract(id);
  }

  @Post('enterprise-contracts')
  createEnterpriseContract(@Body() body: any) {
    return this.superadminService.createEnterpriseContract(body);
  }

  @Post('enterprise-contracts/run-reminders')
  runContractReminders() {
    return this.superadminService.runContractRenewalReminders();
  }

  @Post('enterprise-contracts/:id/link-invoice')
  linkContractInvoice(@Param('id') id: string, @Body() body: { invoiceId: string }) {
    return this.superadminService.linkContractInvoice(id, body?.invoiceId);
  }

  @Get('enterprise-contracts/:id/sla-credit/preview')
  previewContractSlaCredit(@Param('id') id: string, @Query('invoiceId') invoiceId?: string) {
    return this.superadminService.previewContractSlaCredit(id, invoiceId);
  }

  @Post('enterprise-contracts/:id/sla-credit/issue')
  issueContractSlaCredit(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Body() body: { invoiceId: string; reason?: string },
  ) {
    return this.superadminService.issueContractSlaCredit(id, body?.invoiceId, body?.reason, u);
  }

  @Delete('enterprise-contracts/:id')
  deleteEnterpriseContract(@Param('id') id: string) {
    return this.superadminService.deleteEnterpriseContract(id);
  }

  @Post('enterprise-contracts/:id/renew')
  renewEnterpriseContract(@Param('id') id: string, @Body() body: { months?: number; contractValueINR?: number; accountManager?: string }) {
    return this.superadminService.renewEnterpriseContract(id, body);
  }

  @Post('enterprise-contracts/:id/terminate')
  terminateEnterpriseContract(@Param('id') id: string, @Body() body: { reason?: string; slaCreditINR?: number }) {
    return this.superadminService.terminateEnterpriseContract(id, body);
  }

  @Get('payouts-settlements')
  getPayoutSettlements() {
    return this.superadminService.getPayoutSettlements();
  }

  @Get('payouts-settlements/reconciliation')
  getSettlementReconciliation() {
    return this.superadminService.getSettlementReconciliation();
  }

  @Post('payouts-settlements/:id/process')
  processVendorSettlement(@Param('id') id: string) {
    return this.superadminService.processVendorSettlement(id);
  }

  @Get('tenant-support/:tenantId')
  getTenantSupportTickets(@CurrentUser() u: AuthUser, @Param('tenantId') tenantId: string): Promise<any[]> {
    return this.superadminService.getTenantSupportTicketsForUser(u, tenantId);
  }

  @Post('tenant-support')
  createTenantSupportTicket(@CurrentUser() u: AuthUser, @Body() body: any) {
    const tenantId = u?.companyId || body?.tenantId;
    if (!tenantId) throw new BadRequestException('tenantId is required');
    return this.superadminService.createTenantSupportTicket(tenantId, body);
  }

  @Get('tenant-payouts/:tenantId')
  getTenantPayoutSettlements(@CurrentUser() u: AuthUser, @Param('tenantId') tenantId: string) {
    return this.superadminService.getTenantPayoutsForUser(u, tenantId);
  }

  @Get('partner-dashboard')
  getPartnerDashboard(@CurrentUser() u: AuthUser) {
    return this.superadminService.getPartnerDashboard(u.email);
  }

  @Get('partner-statement')
  getPartnerStatementForUser(@CurrentUser() u: AuthUser) {
    return this.superadminService.getPartnerStatementForUser(u.email);
  }

  @Patch('partner/kyc')
  submitPartnerKyc(@CurrentUser() u: AuthUser, @Body() body: { kycDocumentRef?: string }) {
    return this.superadminService.updatePartnerKycForUser(u.email, body || {});
  }

  @Post('partner/kyc-upload')
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } } } })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }))
  uploadPartnerKyc(@CurrentUser() u: AuthUser, @UploadedFile() file: Express.Multer.File) {
    return this.superadminService.uploadPartnerKycDocument(u.email, file);
  }

  @Patch('partner/payout-method')
  updatePartnerPayoutMethod(@CurrentUser() u: AuthUser, @Body() body: any) {
    return this.superadminService.updatePartnerPayoutMethodForUser(u.email, body || {});
  }

  @Get('partner-analytics')
  getPartnerAnalyticsData(@CurrentUser() u: AuthUser) {
    return this.superadminService.getPartnerAnalyticsData(u.email);
  }

  @Get('partner-commissions-analytics')
  getPartnerCommissionsAnalytics(
    @CurrentUser() u: AuthUser,
    @Query('timeframe') timeframe: 'weekly' | 'monthly' | 'all',
  ) {
    if (!u.isPlatformSuperAdmin && u.role !== 'BILLING_MANAGER') {
      throw new ForbiddenException('Partner commission administration requires platform finance access');
    }
    return this.superadminService.getPartnerCommissionsAnalytics(timeframe);
  }

  @Get('partner-payouts')
  getPartnerPayoutLedger(@CurrentUser() u: AuthUser) {
    return this.superadminService.getPartnerPayoutLedger(u.email);
  }

  @Post('partner-payouts/withdraw')
  requestPartnerPayout(@CurrentUser() u: AuthUser, @Body() body: any, @Query('email') qEmail?: string) {
    const targetEmail = u.isPlatformSuperAdmin && (qEmail || body?.partnerEmail || body?.email)
      ? (qEmail || body?.partnerEmail || body?.email)
      : u.email;
    return this.superadminService.requestPartnerPayout(targetEmail, body);
  }

  @Post('partner-payouts/:id/approve')
  approvePartnerPayout(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    if (!u.isPlatformSuperAdmin && u.role !== 'BILLING_MANAGER') {
      throw new ForbiddenException('Only platform finance can approve partner payouts');
    }
    return this.superadminService.approvePartnerPayout(id);
  }

  @Post('partner-payouts/:id/reject')
  rejectPartnerPayout(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() body: any) {
    if (!u.isPlatformSuperAdmin && u.role !== 'BILLING_MANAGER') {
      throw new ForbiddenException('Only platform finance can reject partner payouts');
    }
    return this.superadminService.rejectPartnerPayout(id, body);
  }

  @Post('partner/tenants')
  createTenantByPartner(
    @CurrentUser() u: AuthUser,
    @Body()
    body: {
      name: string;
      adminEmail: string;
      adminName: string;
      adminPhone: string;
      planCode?: string;
      locationAccessMode?: 'single' | 'multi';
      locationLimit?: number;
    },
  ) {
    return this.superadminService.createTenantByPartner(u.email, body);
  }

  @Get('support-workspace')
  getSupportEngineerWorkspace(@CurrentUser() u: AuthUser) {
    return this.superadminService.getSupportEngineerWorkspaceForUser(u);
  }

  @Get('support-analytics')
  getSupportAnalytics(@CurrentUser() u: AuthUser) {
    return this.superadminService.getSupportAnalyticsForUser(u);
  }

  @Get('support-diagnostics/:tenantId')
  runSupportDiagnostics(@CurrentUser() u: AuthUser, @Param('tenantId') tenantId: string) {
    return this.superadminService.runSupportDiagnosticsForUser(u, tenantId);
  }

  @Get('knowledge-base/search')
  searchKnowledgeBase(
    @CurrentUser() u: AuthUser,
    @Query('q') q?: string,
    @Query('category') category?: string,
  ) {
    return this.superadminService.searchKnowledgeArticlesForUser(u, q, category);
  }

  @Get('knowledge-base')
  listKnowledgeBase() {
    return this.superadminService.listKnowledgeArticles(true);
  }

  @Post('knowledge-base')
  upsertKnowledgeBase(@CurrentUser() u: AuthUser, @Body() body: any) {
    return this.superadminService.upsertKnowledgeArticle(body, u?.email);
  }

  @Get('dlt-templates')
  getDltTemplates() {
    return this.superadminService.getDltTemplates();
  }

  @Post('dlt-templates')
  upsertDltTemplate(@CurrentUser() u: AuthUser, @Body() body: any) {
    return this.superadminService.upsertDltTemplate(body, u?.email);
  }

  @Get('platform-settings')
  getPlatformSettings() {
    return this.superadminService.getPlatformSettings();
  }

  @Put('platform-settings')
  updatePlatformSettings(@CurrentUser() u: AuthUser, @Body() body: any) {
    return this.superadminService.updatePlatformSettings(body, u?.email);
  }

  @Get('tenants/:id/entitlements')
  getTenantEntitlements(@Param('id') id: string) {
    return this.superadminService.getTenantEntitlements(id);
  }

  @Patch('tenants/:id/entitlements')
  updateTenantEntitlements(
    @Param('id') id: string,
    @Body() body: { limitOverrides?: Record<string, number | null>; featureOverrides?: Record<string, boolean | null> },
  ) {
    return this.superadminService.updateTenantEntitlements(id, body);
  }

  @Post('tenants/:id/credit-notes')
  issueTenantCreditNote(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Body() body: { invoiceId: string; amount?: number; reason?: string },
  ) {
    return this.superadminService.issueTenantCreditNote(id, body.invoiceId, body.amount, body.reason, u);
  }

  @Patch('tenants/:id/trial-limits')
  updateTenantTrialLimits(
    @Param('id') id: string,
    @Body()
    body: {
      customTrialBookingLimit?: number | null;
      customTrialVehicleLimit?: number | null;
      customTrialDriverLimit?: number | null;
      customTrialBranchLimit?: number | null;
      customTrialStaffLimit?: number | null;
      extendTrialDays?: number;
      unfreeze?: boolean;
      bypassLockout?: boolean;
    },
  ) {
    return this.superadminService.updateTenantTrialOverrides(id, body);
  }
}

