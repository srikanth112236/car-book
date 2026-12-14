import { Body, Controller, Delete, Get, Header, Param, Patch, Post, Query, BadRequestException } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { SettingsService } from './settings.service';
import { LocaleResolverService } from './locale-resolver.service';
import { AuditLogService } from '../common/audit/audit-log.service';
import { IntegrationsService } from './integrations.service';
import { CurrentUser, AuthUser } from '../common/decorators/current-user.decorator';
import { Public, RequirePermissions } from '../common/decorators/auth.decorators';
import { RequireFeature } from '../common/decorators/feature.decorator';
import { assertBranchAccess } from '../common/utils/scope.util';

@ApiTags('settings')
@ApiBearerAuth()
@Controller()
export class SettingsController {
  constructor(
    private settings: SettingsService,
    private auditLog: AuditLogService,
    private integrations: IntegrationsService,
    private locale: LocaleResolverService,
  ) {}

  /** Public pricing/booking pages need the tenant display currency. */
  @Public()
  @SkipThrottle()
  @Get('public/locale')
  publicLocale(@Query('companyId') companyId?: string, @Query('branchId') branchId?: string) {
    if (!companyId) throw new BadRequestException('companyId is required');
    return this.locale.resolve(companyId, branchId);
  }

  /** Effective tenant/branch locale for the signed-in console. */
  @Get('settings/locale')
  effectiveLocale(@CurrentUser() u: AuthUser, @Query('branchId') branchId?: string) {
    const requested = branchId || u.activeBranchId || (!u.allBranches ? u.branchIds?.[0] : undefined);
    const target = requested && requested !== 'all' ? String(requested) : undefined;
    if (target && branchId && branchId !== 'all') assertBranchAccess(u, target);
    return this.locale.resolve(u.companyId, target);
  }

  @RequireFeature('apiWebhooks')
  @RequirePermissions('settings.manage')
  @Get('integrations/providers')
  providerGates() {
    return this.integrations.providerGates();
  }

  @RequireFeature('apiWebhooks')
  @RequirePermissions('settings.manage')
  @Get('api-keys')
  listApiKeys(@CurrentUser() u: AuthUser) {
    return this.integrations.listApiKeys(u.companyId);
  }

  @RequireFeature('apiWebhooks')
  @RequirePermissions('settings.manage')
  @Post('api-keys')
  createApiKey(@CurrentUser() u: AuthUser, @Body() body: { name?: string; scopes?: string[] }) {
    return this.integrations.createApiKey(u.companyId, u.email, body);
  }

  @RequireFeature('apiWebhooks')
  @RequirePermissions('settings.manage')
  @Post('api-keys/:id/rotate')
  rotateApiKey(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Body() body: { graceHours?: number },
  ) {
    return this.integrations.rotateApiKey(u.companyId, u.email, id, body?.graceHours);
  }

  @RequirePermissions('settings.manage')
  @Delete('api-keys/:id')
  revokeApiKey(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.integrations.revokeApiKey(u.companyId, id);
  }

  @RequireFeature('apiWebhooks')
  @RequirePermissions('settings.manage')
  @Get('webhooks')
  listWebhooks(@CurrentUser() u: AuthUser) {
    return this.integrations.listWebhooks(u.companyId);
  }

  @RequireFeature('apiWebhooks')
  @RequirePermissions('settings.manage')
  @Post('webhooks')
  createWebhook(@CurrentUser() u: AuthUser, @Body() body: { url?: string; events?: string[]; secret?: string }) {
    return this.integrations.createWebhook(u.companyId, u.email, body);
  }

  @RequirePermissions('settings.manage')
  @Delete('webhooks/:id')
  removeWebhook(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.integrations.removeWebhook(u.companyId, id);
  }

  @RequirePermissions('settings.manage')
  @Post('webhooks/:id/test')
  testWebhook(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.integrations.testWebhook(u.companyId, id);
  }

  @RequirePermissions('settings.manage')
  @Get('audit-logs')
  listAuditLogs(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.auditLog.list(u.companyId, q, { branchIds: u.branchIds, allBranches: u.allBranches });
  }

  @RequirePermissions('settings.manage')
  @Get('audit-logs/export')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="audit-log.csv"')
  async exportAuditLogs(@CurrentUser() u: AuthUser, @Query() q: any) {
    const result = await this.auditLog.exportCsv(
      u.companyId,
      q,
      { branchIds: u.branchIds, allBranches: u.allBranches },
    );
    return result.csv;
  }

  @RequirePermissions('settings.manage')
  @Post('audit-logs/verify')
  runFullAuditVerification(@CurrentUser() u: AuthUser) {
    return this.auditLog.verifyAndStore(u.companyId);
  }

  @RequirePermissions('settings.manage')
  @Get('audit-logs/verify/status')
  auditVerificationStatus(@CurrentUser() u: AuthUser) {
    return this.auditLog.verificationStatus(u.companyId);
  }

  @RequirePermissions('settings.manage')
  @Post('audit-logs/manifests')
  createAuditManifest(@CurrentUser() u: AuthUser, @Body() body: { from?: string; to?: string }) {
    return this.auditLog.createManifest(
      u.companyId,
      body || {},
      { branchIds: u.branchIds, allBranches: u.allBranches },
    );
  }

  @RequirePermissions('settings.manage')
  @Get('audit-logs/manifests/latest')
  latestAuditManifest(@CurrentUser() u: AuthUser) {
    return this.auditLog.latestManifest(u.companyId);
  }

  @RequirePermissions('settings.manage')
  @Get('audit-logs/verify')
  verifyAuditChain(@CurrentUser() u: AuthUser, @Query('limit') limit?: string) {
    return this.auditLog.verifyChain(u.companyId, Number(limit) || 1000);
  }

  @RequirePermissions('settings.manage')
  @Get('settings')
  get(@CurrentUser() u: AuthUser) {
    return this.settings.getSettings(u.companyId);
  }

  @RequirePermissions('settings.manage')
  @Patch('settings')
  async update(@CurrentUser() u: AuthUser, @Body() body: Record<string, any>) {
    await this.settings.assertSettingsAccess(u);
    return this.settings.updateSettings(u.companyId, body);
  }

  @RequireFeature('multiBranch')
  @RequirePermissions('settings.manage')
  @Post('branches')
  async createBranch(@CurrentUser() u: AuthUser, @Body() dto: any) {
    await this.settings.assertSettingsAccess(u);
    return this.settings.createBranch(u.companyId, dto);
  }

  @SkipThrottle()
  @RequirePermissions('branches.view')
  @Get('branches')
  listBranches(@CurrentUser() u: AuthUser) {
    return this.settings.listBranches(u.companyId, u);
  }

  @RequirePermissions('settings.manage')
  @Patch('branches/:id')
  async updateBranch(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: any) {
    await this.settings.assertSettingsAccess(u);
    return this.settings.updateBranch(u.companyId, id, dto, u.sub);
  }

  @RequirePermissions('settings.manage')
  @Get('branches/:id/config')
  async getBranchConfig(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    await this.settings.assertSettingsAccess(u);
    assertBranchAccess(u, id);
    return this.settings.getBranchConfig(u.companyId, id);
  }

  @RequirePermissions('settings.manage')
  @Patch('branches/:id/config')
  async updateBranchConfig(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Body() body: Record<string, any>,
  ) {
    await this.settings.assertSettingsAccess(u);
    assertBranchAccess(u, id);
    return this.settings.updateBranchConfig(u.companyId, id, body, u.sub);
  }

  @RequirePermissions('settings.manage')
  @Post('branches/:id/config/copy')
  async copyBranchConfig(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Body() body: { sourceBranchId: string },
  ) {
    await this.settings.assertSettingsAccess(u);
    assertBranchAccess(u, id);
    if (body?.sourceBranchId) assertBranchAccess(u, body.sourceBranchId);
    return this.settings.copyBranchConfig(u.companyId, id, String(body?.sourceBranchId || ''), u.sub);
  }

  @RequirePermissions('settings.manage')
  @Get('branch-transfers')
  async listBranchTransfers(@CurrentUser() u: AuthUser, @Query('status') status?: string) {
    await this.settings.assertSettingsAccess(u);
    return this.settings.listTransferRequests(u, status);
  }

  @RequirePermissions('settings.manage')
  @Get('branch-transfers/:id')
  async getBranchTransfer(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    await this.settings.assertSettingsAccess(u);
    return this.settings.getTransferRequest(u, id);
  }

  @RequirePermissions('settings.manage')
  @Post('branch-transfers/:id/approve')
  async approveBranchTransfer(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    await this.settings.assertSettingsAccess(u);
    return this.settings.approveTransferRequest(u, id);
  }

  @RequirePermissions('settings.manage')
  @Post('branch-transfers/:id/reject')
  async rejectBranchTransfer(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Body() body: { reason?: string },
  ) {
    await this.settings.assertSettingsAccess(u);
    return this.settings.rejectTransferRequest(u, id, body?.reason);
  }

  @RequirePermissions('settings.manage')
  @Post('branch-transfers/:id/cancel')
  async cancelBranchTransfer(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    await this.settings.assertSettingsAccess(u);
    return this.settings.cancelTransferRequest(u, id);
  }

  @RequireFeature('multiBranch')
  @RequirePermissions('settings.manage')
  @Post('branches/:id/transfer')
  async transferBranch(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Body() body: { targetBranchId: string; entities?: string[]; moveStaff?: boolean; dryRun?: boolean },
  ) {
    await this.settings.assertSettingsAccess(u);
    assertBranchAccess(u, id);
    if (body?.targetBranchId) assertBranchAccess(u, body.targetBranchId);
    return this.settings.transferBranchRecords(u, id, body);
  }

  @RequirePermissions('settings.manage')
  @Delete('branches/:id')
  async deleteBranch(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    await this.settings.assertSettingsAccess(u);
    return this.settings.deleteBranch(u.companyId, id, u.sub);
  }

  // Developer-controlled: separate permission, never granted to normal admins
  @RequirePermissions('features.manage')
  @Get('feature-flags')
  flags(@CurrentUser() u: AuthUser) {
    return this.settings.getFlags(u.companyId);
  }

  @RequirePermissions('features.manage')
  @Post('feature-flags/:key')
  setFlag(
    @CurrentUser() u: AuthUser,
    @Param('key') key: string,
    @Body() b: { enabled: boolean; reason?: string },
  ) {
    return this.settings.setFlag(u.companyId, key, b.enabled, u.sub, b.reason);
  }
}
