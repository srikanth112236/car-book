import { Body, Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CampaignsService, DispatchCampaignDto } from './campaigns.service';
import { CurrentUser, AuthUser } from '../common/decorators/current-user.decorator';
import { RequirePermissions } from '../common/decorators/auth.decorators';
import { RequireFeature } from '../common/decorators/feature.decorator';

@ApiTags('promotions')
@ApiBearerAuth()
@RequireFeature('whatsappSms')
@Controller('promotions')
export class CampaignsController {
  constructor(private readonly campaignsService: CampaignsService) {}

  @RequirePermissions('offers.manage')
  @Get('preview-audience')
  previewAudience(
    @CurrentUser() u: AuthUser,
    @Query('targetType') targetType: string,
    @Query('destination') destination?: string,
    @Query('customerIds') customerIds?: string,
    @Query('vehicleCategory') vehicleCategory?: string,
    @Query('branchId') branchId?: string,
  ) {
    const ids = customerIds ? customerIds.split(',').map((id) => id.trim()).filter(Boolean) : undefined;
    return this.campaignsService.previewAudience(u, {
      targetType: targetType || 'all',
      destination,
      customerIds: ids,
      vehicleCategory,
      branchId,
    });
  }

  @RequireFeature('whatsappSms')
  @RequirePermissions('offers.manage')
  @Post('dispatch')
  dispatchCampaign(@CurrentUser() u: AuthUser, @Body() dto: DispatchCampaignDto) {
    return this.campaignsService.dispatchCampaign(u, dto);
  }

  @RequirePermissions('offers.manage')
  @Get('history')
  listCampaigns(@CurrentUser() u: AuthUser, @Query('branchId') branchId?: string) {
    return this.campaignsService.listCampaigns(u, branchId);
  }
}
