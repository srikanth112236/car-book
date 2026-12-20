import { Body, Controller, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser, AuthUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/auth.decorators';
import {
  MarketplaceCapabilityGuard,
  RequireMarketplaceCapability,
} from '../../common/guards/marketplace-capability.guard';
import { MarketplaceLedgerService } from './marketplace-ledger.service';

/** Marketplace money console (Wave E): settlements, commission rules, reconciliation. */
@ApiTags('marketplace')
@ApiBearerAuth()
@UseGuards(MarketplaceCapabilityGuard)
@Controller('marketplace/settlements')
export class MarketplaceSettlementsController {
  constructor(private readonly ledger: MarketplaceLedgerService) {}

  @RequirePermissions('marketplace.settlements.view')
  @RequireMarketplaceCapability('marketplace.settlements.view')
  @Get()
  list(@CurrentUser() u: AuthUser) {
    return this.ledger.listSettlements(u);
  }

  @RequirePermissions('marketplace.settlements.manage')
  @RequireMarketplaceCapability('marketplace.settlements.view')
  @Post('generate')
  generate(@CurrentUser() u: AuthUser, @Body() body: { sellerId: string; from: string; to: string }) {
    return this.ledger.generateSettlement(u, body);
  }

  @RequirePermissions('marketplace.settlements.manage')
  @RequireMarketplaceCapability('marketplace.settlements.view')
  @Post(':id/approve')
  approve(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.ledger.approveSettlement(u, id);
  }

  @RequirePermissions('marketplace.settlements.manage')
  @RequireMarketplaceCapability('marketplace.settlements.view')
  @Get('reconciliation')
  reconciliation(@CurrentUser() u: AuthUser) {
    return this.ledger.reconciliation(u);
  }

  @RequirePermissions('marketplace.settlements.view')
  @RequireMarketplaceCapability('marketplace.settlements.view')
  @Get('report')
  report(@CurrentUser() u: AuthUser) {
    return this.ledger.marketplaceReport(u);
  }

  @RequirePermissions('marketplace.settlements.view')
  @RequireMarketplaceCapability('marketplace.settlements.view')
  @Get('commission-rules')
  rules(@CurrentUser() u: AuthUser) {
    return this.ledger.listCommissionRules(u);
  }

  @RequirePermissions('marketplace.settlements.manage')
  @RequireMarketplaceCapability('marketplace.settlements.view')
  @Post('commission-rules')
  createRule(@CurrentUser() u: AuthUser, @Body() body: Record<string, any>) {
    return this.ledger.createCommissionRule(u, body);
  }

  @RequirePermissions('marketplace.settlements.manage')
  @RequireMarketplaceCapability('marketplace.settlements.view')
  @Patch('commission-rules/:id')
  updateRule(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() body: Record<string, any>) {
    return this.ledger.updateCommissionRule(u, id, body);
  }
}
