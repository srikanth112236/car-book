import { BadRequestException, Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser, AuthUser } from '../common/decorators/current-user.decorator';
import { Public, RequirePermissions } from '../common/decorators/auth.decorators';
import { RequireFeature } from '../common/decorators/feature.decorator';
import { marketplaceCapabilityMatrix, capabilitiesForRole } from '../common/access/marketplace-capabilities';
import { normalizeRole } from '../common/auth/roles';
import {
  MarketplaceCapabilityGuard,
  RequireMarketplaceCapability,
} from '../common/guards/marketplace-capability.guard';
import { MarketplaceService } from './marketplace.service';
import { RolesService } from '../roles/roles.service';
import {
  CreateSubVendorDto,
  ListingQueryDto,
  ListSellersQueryDto,
  PayoutMethodDto,
  RegisterSellerDto,
  ReviewKycDto,
  SellerLifecycleDto,
  SubmitKycDto,
  SyncRolesDto,
  TenantMarketplaceSettingsDto,
  UpdateSubVendorDto,
} from './dto/marketplace.dto';

/**
 * Marketplace lifecycle surface (Waves A-B).
 *
 * Every authenticated handler is permission- and capability-guarded; the
 * service additionally enforces seller/tenant scope. Literal routes are
 * declared before `:id` routes so Express never resolves "sub-vendors" or
 * "kyc-queue" as an id.
 */
@ApiTags('marketplace')
@ApiBearerAuth()
@UseGuards(MarketplaceCapabilityGuard)
@Controller('marketplace')
export class MarketplaceController {
  constructor(
    private readonly marketplace: MarketplaceService,
    private readonly roles: RolesService,
  ) {}

  // ---- current role capabilities (Phase 8) ---------------------------------

  @RequirePermissions('bookings.view')
  @RequireMarketplaceCapability('marketplace.browse')
  @Get('me/capabilities')
  meCapabilities(@CurrentUser() u: AuthUser) {
    return {
      role: normalizeRole(u.role, u.isPlatformSuperAdmin === true),
      capabilities: capabilitiesForRole(u.role),
      isPlatformSuperAdmin: u.isPlatformSuperAdmin === true,
    };
  }

  // ---- public signup -------------------------------------------------------

  @Public()
  @Throttle({ auth: { limit: 10, ttl: 60000 } })
  @Post('sellers/register')
  registerSeller(@Body() dto: RegisterSellerDto) {
    return this.marketplace.registerIndependentSeller(dto);
  }

  // ---- seller self-service -------------------------------------------------

  @RequirePermissions('marketplace.listings.view')
  @RequireMarketplaceCapability('marketplace.listings.edit_own')
  @Get('sellers/me')
  mySeller(@CurrentUser() u: AuthUser) {
    return this.marketplace.getMySeller(u);
  }

  @RequirePermissions('marketplace.listings.manage')
  @RequireMarketplaceCapability('marketplace.listings.edit_own')
  @Patch('sellers/me')
  updateMySeller(@CurrentUser() u: AuthUser, @Body() body: Record<string, any>) {
    this.marketplace.assertVendorWorkspace(u);
    return this.marketplace.updateMySeller(u, body);
  }

  @RequirePermissions('marketplace.settlements.view')
  @RequireMarketplaceCapability('marketplace.settlements.view')
  @Post('sellers/me/payout-method')
  requestPayoutMethod(@CurrentUser() u: AuthUser, @Body() dto: PayoutMethodDto) {
    return this.marketplace.requestPayoutMethod(u, dto);
  }

  @RequirePermissions('marketplace.listings.view')
  @RequireMarketplaceCapability('marketplace.listings.edit_own')
  @Get('sellers/me/overview')
  overview(@CurrentUser() u: AuthUser) {
    return this.marketplace.overview(u);
  }

  @RequirePermissions('marketplace.settlements.view')
  @RequireMarketplaceCapability('marketplace.settlements.view')
  @Get('sellers/me/earnings')
  earnings(@CurrentUser() u: AuthUser) {
    return this.marketplace.earnings(u);
  }

  @RequirePermissions('marketplace.listings.view')
  @RequireMarketplaceCapability('marketplace.listings.edit_own')
  @Get('sellers/me/kyc')
  myKyc(@CurrentUser() u: AuthUser) {
    return this.marketplace.getMyKyc(u);
  }

  @RequirePermissions('marketplace.listings.manage')
  @RequireMarketplaceCapability('marketplace.listings.edit_own')
  @Post('sellers/me/kyc')
  submitKyc(@CurrentUser() u: AuthUser, @Body() dto: SubmitKycDto) {
    return this.marketplace.submitKyc(u, dto);
  }

  /** Tenant opt-in. Plan-gated: the marketplace feature must be enabled. */
  @RequireFeature('marketplace')
  @RequirePermissions('settings.manage')
  @RequireMarketplaceCapability('marketplace.sellers.manage')
  @Post('sellers/tenant-enable')
  enableTenantSeller(@CurrentUser() u: AuthUser, @Body() body: { displayName?: string; slug?: string }) {
    return this.marketplace.enableTenantSeller(u, body);
  }

  @RequireFeature('marketplace')
  @RequirePermissions('settings.manage')
  @RequireMarketplaceCapability('marketplace.sellers.manage')
  @Patch('sellers/tenant-settings')
  updateTenantSellerSettings(@CurrentUser() u: AuthUser, @Body() dto: TenantMarketplaceSettingsDto) {
    return this.marketplace.updateTenantSellerSettings(u, dto);
  }

  // ---- sub-vendors (tenant admin) ------------------------------------------

  @RequirePermissions('marketplace.sellers.manage')
  @RequireMarketplaceCapability('marketplace.sellers.manage')
  @Post('sellers/sub-vendors')
  createSubVendor(@CurrentUser() u: AuthUser, @Body() dto: CreateSubVendorDto) {
    return this.marketplace.createSubVendor(u, dto);
  }

  @RequirePermissions('marketplace.sellers.manage')
  @RequireMarketplaceCapability('marketplace.sellers.manage')
  @Get('sellers/sub-vendors')
  listSubVendors(@CurrentUser() u: AuthUser) {
    return this.marketplace.listSubVendors(u);
  }

  @RequirePermissions('marketplace.sellers.manage')
  @RequireMarketplaceCapability('marketplace.sellers.manage')
  @Patch('sellers/sub-vendors/:id')
  updateSubVendor(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: UpdateSubVendorDto) {
    return this.marketplace.updateSubVendor(u, id, dto);
  }

  // ---- admin console -------------------------------------------------------

  @RequirePermissions('marketplace.sellers.manage')
  @RequireMarketplaceCapability('marketplace.sellers.manage')
  @Get('sellers/kyc-queue')
  kycQueue(@CurrentUser() u: AuthUser) {
    return this.marketplace.getKycQueue(u);
  }

  @RequirePermissions('marketplace.sellers.manage')
  @RequireMarketplaceCapability('marketplace.sellers.manage')
  @Get('sellers')
  listSellers(@CurrentUser() u: AuthUser, @Query() query: ListSellersQueryDto) {
    return this.marketplace.listSellers(u, query);
  }

  @RequirePermissions('marketplace.sellers.manage')
  @RequireMarketplaceCapability('marketplace.sellers.manage')
  @Get('sellers/:id/360')
  seller360(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.marketplace.getSeller360(u, id);
  }

  @RequirePermissions('marketplace.sellers.manage')
  @RequireMarketplaceCapability('marketplace.sellers.manage')
  @Get('sellers/:id')
  getSeller(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.marketplace.getSeller(u, id);
  }

  @RequirePermissions('marketplace.settlements.manage')
  @RequireMarketplaceCapability('marketplace.settlements.view')
  @Post('sellers/:id/payout-method/review')
  reviewPayoutMethod(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Body() body: { decision?: string; reason?: string },
  ) {
    if (!['approve', 'reject'].includes(String(body?.decision))) {
      throw new BadRequestException('decision must be approve or reject');
    }
    return this.marketplace.reviewPayoutMethod(u, id, body.decision as 'approve' | 'reject', body.reason);
  }

  @RequirePermissions('marketplace.sellers.manage')
  @RequireMarketplaceCapability('marketplace.sellers.manage')
  @Post('sellers/:id/kyc/review')
  reviewKyc(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: ReviewKycDto) {
    return this.marketplace.reviewKyc(u, id, dto);
  }

  @RequirePermissions('marketplace.sellers.manage')
  @RequireMarketplaceCapability('marketplace.sellers.manage')
  @Post('sellers/:id/approve')
  approveSeller(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.marketplace.approveSeller(u, id);
  }

  @RequirePermissions('marketplace.sellers.manage')
  @RequireMarketplaceCapability('marketplace.sellers.manage')
  @Post('sellers/:id/reject')
  rejectSeller(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: SellerLifecycleDto) {
    return this.marketplace.rejectSeller(u, id, dto?.reason);
  }

  @RequirePermissions('marketplace.sellers.manage')
  @RequireMarketplaceCapability('marketplace.sellers.manage')
  @Post('sellers/:id/suspend')
  suspendSeller(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: SellerLifecycleDto) {
    return this.marketplace.suspendSeller(u, id, dto?.reason);
  }

  @RequirePermissions('marketplace.sellers.manage')
  @RequireMarketplaceCapability('marketplace.sellers.manage')
  @Post('sellers/:id/reactivate')
  reactivateSeller(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.marketplace.reactivateSeller(u, id);
  }

  // ---- listings ------------------------------------------------------------

  @RequirePermissions('marketplace.listings.view')
  @RequireMarketplaceCapability('marketplace.listings.view_all')
  @Get('listings')
  listListings(@CurrentUser() u: AuthUser, @Query() query: ListingQueryDto) {
    return this.marketplace.listListings(u, query);
  }

  // ---- access matrix + role sync (Phase 0 / Phase 8) ----------------------

  @RequirePermissions('roles.view')
  @RequireMarketplaceCapability('marketplace.sellers.manage')
  @Get('access-matrix')
  accessMatrix() {
    return marketplaceCapabilityMatrix();
  }

  @RequirePermissions('roles.view')
  @RequireMarketplaceCapability('marketplace.sellers.manage')
  @Get('access-sync')
  async accessSync(@CurrentUser() u: AuthUser) {
    return this.roles.systemRoleSyncStatus(u.companyId);
  }

  @RequirePermissions('roles.manage')
  @RequireMarketplaceCapability('marketplace.sellers.manage')
  @Post('access-sync')
  async syncAccess(@CurrentUser() u: AuthUser, @Body() dto: SyncRolesDto) {
    const isPlatform = Boolean(u.isPlatformSuperAdmin) || String(u.companyId) === 'platform_global';
    const target = isPlatform ? String(dto?.companyId || '').trim() : u.companyId;
    if (isPlatform && !target) {
      throw new BadRequestException('companyId is required when syncing roles as a platform admin');
    }
    return this.roles.syncSystemRoles(target, u.sub);
  }
}
