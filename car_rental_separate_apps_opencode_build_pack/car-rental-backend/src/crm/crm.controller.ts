import { Body, Controller, Delete, Get, Param, Patch, Post, Query, Headers, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { ConfigService } from '@nestjs/config';
import { Throttle } from '@nestjs/throttler';
import { CrmService } from './crm.service';
import { CustomerSuccessService } from './customer-success.service';
import { ChurnReasonDto, LifecycleCampaignDto } from './dto/customer-success.dto';
import { CompleteFollowUpDto, CreateCustomerDto, CreateFollowUpDto, CreateLeadDto, PublicLeadDto, RescheduleFollowUpDto, UpdateLeadDto } from './dto/crm.dto';
import { CurrentUser, AuthUser } from '../common/decorators/current-user.decorator';
import { Public, RequirePermissions } from '../common/decorators/auth.decorators';
import { TurnstileService } from '../common/security/turnstile.service';
import { RequireFeature } from '../common/decorators/feature.decorator';

@ApiTags('crm')
@RequireFeature('crmBookings')
@Controller()
export class CrmController {
  constructor(
    private crm: CrmService,
    private readonly success: CustomerSuccessService,
    private config: ConfigService,
    private readonly turnstile: TurnstileService,
  ) {}

  @ApiBearerAuth()
  @RequirePermissions('leads.create')
  @Post('leads')
  createLead(@CurrentUser() u: AuthUser, @Body() dto: CreateLeadDto) {
    return this.crm.createLead(u, dto);
  }

  @ApiBearerAuth()
  @RequirePermissions('leads.view')
  @Get('leads')
  listLeads(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.crm.listLeads(u, q);
  }

  @ApiBearerAuth()
  @RequirePermissions('leads.view')
  @Get('leads/:id')
  getLead(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.crm.getLead(u, id);
  }

  @ApiBearerAuth()
  @RequirePermissions('leads.edit')
  @Patch('leads/:id')
  updateLead(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: UpdateLeadDto) {
    return this.crm.updateLead(u, id, dto);
  }

  @ApiBearerAuth()
  @RequirePermissions('leads.assign')
  @Post('leads/batch-assign')
  batchAssign(
    @CurrentUser() u: AuthUser,
    @Body()
    body: {
      leadIds?: string[];
      assignedUserId?: string;
      mode?: 'specific' | 'round-robin' | 'random';
      unassignedOnly?: boolean;
      status?: string;
    },
  ) {
    return this.crm.batchAssignLeads(u, body);
  }

  @ApiBearerAuth()
  @RequirePermissions('leads.assign')
  @Post('leads/:id/assign')
  assign(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() b: { assignedUserId: string }) {
    return this.crm.assignLead(u, id, b.assignedUserId);
  }

  @ApiBearerAuth()
  @RequirePermissions('leads.edit')
  @Post('leads/:id/notes')
  note(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() b: { note: string }) {
    return this.crm.addNote(u, id, b.note);
  }

  @ApiBearerAuth()
  @RequirePermissions('leads.edit')
  @Post('leads/:id/convert')
  convert(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.crm.convertToCustomer(u, id);
  }

  @ApiBearerAuth()
  @RequirePermissions('customers.create')
  @Post('customers')
  createCustomer(@CurrentUser() u: AuthUser, @Body() dto: CreateCustomerDto) {
    return this.crm.createCustomer(u, dto);
  }

  @ApiBearerAuth()
  @RequirePermissions('customers.view')
  @Get('customers')
  listCustomers(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.crm.listCustomers(u, q);
  }

  @RequirePermissions('customers.view')
  @Get('reviews')
  listReviews(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.crm.listReviews(u, q);
  }

  @RequirePermissions('customers.edit')
  @Patch('reviews/:id')
  updateReview(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.crm.updateReview(u, id, dto);
  }

  @ApiBearerAuth()
  @RequirePermissions('customers.view')
  @Get('customers/success/summary')
  successSummary(@CurrentUser() u: AuthUser) {
    return this.success.summary(u.companyId);
  }

  @ApiBearerAuth()
  @RequirePermissions('customers.view')
  @Get('customers/success/audience')
  successAudience(@CurrentUser() u: AuthUser, @Query('segment') segment: any) {
    return this.success.audience(u, segment || 'at-risk');
  }

  @ApiBearerAuth()
  @RequirePermissions('customers.view')
  @Get('customers/success')
  successList(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.success.list(u, q);
  }

  @ApiBearerAuth()
  @RequirePermissions('customers.edit')
  @Post('customers/success/recompute')
  successRecompute(@CurrentUser() u: AuthUser, @Query('customerId') customerId?: string) {
    return customerId
      ? this.success.recomputeCustomer(u.companyId, customerId)
      : this.success.recomputeCompany(u.companyId);
  }

  @ApiBearerAuth()
  @RequirePermissions('offers.manage')
  @Post('customers/success/campaign')
  successCampaign(@CurrentUser() u: AuthUser, @Body() dto: LifecycleCampaignDto) {
    return this.success.dispatchCampaign(u, dto);
  }

  @ApiBearerAuth()
  @RequirePermissions('customers.view')
  @Get('customers/:id/success')
  customerHealth(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.success.getHealth(u.companyId, id);
  }

  @ApiBearerAuth()
  @RequirePermissions('customers.edit')
  @Post('customers/:id/churn')
  setChurn(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: ChurnReasonDto) {
    return this.success.setChurnReason(u, id, dto);
  }

  @ApiBearerAuth()
  @RequirePermissions('customers.edit')
  @Delete('customers/:id/churn')
  clearChurn(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.success.clearChurn(u, id);
  }

  @ApiBearerAuth()
  @RequirePermissions('customers.view')
  @Get('customers/:id')
  getCustomer(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.crm.getCustomer(u, id);
  }

  @ApiBearerAuth()
  @RequirePermissions('customers.view')
  @Get('customers/:id/portal-access')
  getCustomerPortalAccess(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.crm.getCustomerPortalAccess(u, id);
  }

  @ApiBearerAuth()
  @RequirePermissions('customers.edit')
  @Post('customers/:id/portal-access/resend-invite')
  resendCustomerPortalInvite(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.crm.resendCustomerPortalInvite(u, id);
  }

  @ApiBearerAuth()
  @RequirePermissions('customers.edit')
  @Post('customers/:id/portal-access/reset-password')
  resetCustomerPortalPassword(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.crm.resetCustomerPortalPassword(u, id);
  }

  @ApiBearerAuth()
  @RequirePermissions('customers.create')
  @Patch('customers/:id')
  updateCustomer(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: Partial<CreateCustomerDto>) {
    return this.crm.updateCustomer(u, id, dto);
  }

  @ApiBearerAuth()
  @RequirePermissions('customers.create')
  @Delete('customers/:id')
  deleteCustomer(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.crm.deleteCustomer(u, id);
  }

  @ApiBearerAuth()
  @RequirePermissions('leads.edit')
  @Post('followups')
  createFu(@CurrentUser() u: AuthUser, @Body() dto: CreateFollowUpDto) {
    return this.crm.createFollowUp(u, dto);
  }

  @ApiBearerAuth()
  @RequirePermissions('leads.view')
  @Get('followups')
  listFu(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.crm.listFollowUps(u, q);
  }

  @ApiBearerAuth()
  @RequirePermissions('leads.view')
  @Get('followups/board')
  boardFu(@CurrentUser() u: AuthUser) {
    return this.crm.followUpBoard(u);
  }

  @ApiBearerAuth()
  @RequirePermissions('leads.edit')
  @Post('followups/:id/complete')
  completeFu(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: CompleteFollowUpDto) {
    return this.crm.completeFollowUp(u, id, dto ?? {});
  }

  @ApiBearerAuth()
  @RequirePermissions('leads.edit')
  @Post('followups/:id/reschedule')
  rescheduleFu(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: RescheduleFollowUpDto) {
    return this.crm.rescheduleFollowUp(u, id, dto);
  }

  @ApiBearerAuth()
  @RequirePermissions('leads.edit')
  @Post('followups/:id/cancel')
  cancelFu(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.crm.cancelFollowUp(u, id);
  }

  @Public()
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @Post('public/leads')
  async publicLead(
    @Body() dto: PublicLeadDto,
    @Headers('x-api-key') apiKey: string,
    @Query('companyId') companyId: string,
    @Req() req?: any,
  ) {
    const expected = this.config.get<string>('app.publicLeadApiKey') || '';
    const isApiKeyOk = Boolean(expected && apiKey && apiKey === expected);
    await this.turnstile.verify(dto['cf-turnstile-response'], 'lead', req?.ip);
    const targetCompany = companyId || this.config.get<string>('app.seedCompanyId') || 'COMP-101';
    return this.crm.publicCreateLead(targetCompany, dto, isApiKeyOk);
  }
}
