import { BadRequestException, Body, Controller, Delete, Get, Param, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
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

  @Get('analytics')
  getAnalytics() {
    return this.superadminService.getAnalytics();
  }

  @Get('subscription-roster')
  getSubscriptionRoster() {
    return this.superadminService.getSubscriptionRoster();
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

  @Post('tenants/:id/impersonate')
  impersonateTenantAdmin(@Param('id') id: string) {
    return this.superadminService.impersonateTenantAdmin(id);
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

  @Get('support-tickets')
  getSupportTickets(): Promise<any[]> {
    return this.superadminService.getSupportTickets();
  }

  @Post('support-tickets')
  createSupportTicket(@Body() body: any) {
    return this.superadminService.createSupportTicket(body);
  }

  @Patch('support-tickets/:id')
  updateTicketStatus(@Param('id') id: string, @Body() body: { status: string; assignedTo?: string; priority?: string }) {
    return this.superadminService.updateTicketStatus(id, body.status, body.assignedTo, body.priority);
  }

  @Delete('support-tickets/:id')
  deleteSupportTicket(@Param('id') id: string) {
    return this.superadminService.deleteSupportTicket(id);
  }

  @Post('support-tickets/:id/comments')
  addTicketComment(@Param('id') id: string, @Body() body: { senderName: string; senderRole: any; text: string }) {
    return this.superadminService.addTicketComment(id, body.senderName, body.senderRole, body.text);
  }

  @Get('enterprise-contracts')
  getEnterpriseContracts() {
    return this.superadminService.getEnterpriseContracts();
  }

  @Post('enterprise-contracts')
  createEnterpriseContract(@Body() body: any) {
    return this.superadminService.createEnterpriseContract(body);
  }

  @Get('payouts-settlements')
  getPayoutSettlements() {
    return this.superadminService.getPayoutSettlements();
  }

  @Post('payouts-settlements/:id/process')
  processVendorSettlement(@Param('id') id: string) {
    return this.superadminService.processVendorSettlement(id);
  }

  @Get('tenant-support/:tenantId')
  getTenantSupportTickets(@Param('tenantId') tenantId: string): Promise<any[]> {
    return this.superadminService.getTenantSupportTickets(tenantId);
  }

  @Post('tenant-support')
  createTenantSupportTicket(@CurrentUser() u: AuthUser, @Body() body: any) {
    const tenantId = u?.companyId || body?.tenantId;
    if (!tenantId) throw new BadRequestException('tenantId is required');
    return this.superadminService.createTenantSupportTicket(tenantId, body);
  }

  @Get('tenant-payouts/:tenantId')
  getTenantPayoutSettlements(@Param('tenantId') tenantId: string) {
    return this.superadminService.getTenantPayoutSettlements(tenantId);
  }

  @Get('partner-dashboard')
  getPartnerDashboard(@CurrentUser() u: AuthUser) {
    return this.superadminService.getPartnerDashboard(u.email);
  }

  @Get('partner-analytics')
  getPartnerAnalyticsData(@CurrentUser() u: AuthUser) {
    return this.superadminService.getPartnerAnalyticsData(u.email);
  }

  @Get('partner-commissions-analytics')
  getPartnerCommissionsAnalytics(@Query('timeframe') timeframe: 'weekly' | 'monthly' | 'all') {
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
  approvePartnerPayout(@Param('id') id: string) {
    return this.superadminService.approvePartnerPayout(id);
  }

  @Post('partner-payouts/:id/reject')
  rejectPartnerPayout(@Param('id') id: string, @Body() body: any) {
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
  getSupportEngineerWorkspace() {
    return this.superadminService.getSupportEngineerWorkspace();
  }

  @Get('dlt-templates')
  getDltTemplates() {
    return this.superadminService.getDltTemplates();
  }

  @Get('platform-settings')
  getPlatformSettings() {
    return this.superadminService.getPlatformSettings();
  }

  @Put('platform-settings')
  updatePlatformSettings(@CurrentUser() u: AuthUser, @Body() body: any) {
    return this.superadminService.updatePlatformSettings(body, u?.email);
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

