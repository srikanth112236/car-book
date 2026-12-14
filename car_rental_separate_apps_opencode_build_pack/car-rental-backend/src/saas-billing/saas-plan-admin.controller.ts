import { Body, Controller, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { SaasPlanAdminService } from './saas-plan-admin.service';
import { CurrentUser, AuthUser } from '../common/decorators/current-user.decorator';
import { SuperAdminGuard } from '../common/guards/superadmin.guard';

@ApiTags('superadmin')
@ApiBearerAuth()
@UseGuards(SuperAdminGuard)
@Controller('superadmin')
export class SaasPlanAdminController {
  constructor(private readonly saasPlanAdminService: SaasPlanAdminService) {}

  // ---- SaaS Plans CRUD ----
  @Post('saas-plans')
  createPlan(@Body() body: any) {
    return this.saasPlanAdminService.createPlan(body);
  }

  @Get('saas-plans')
  listPlans(): Promise<any[]> {
    return this.saasPlanAdminService.listPlansAdmin();
  }

  @Get('subscription-matrix')
  subscriptionMatrix() {
    return this.saasPlanAdminService.getSubscriptionMatrix();
  }

  @Post('subscription-matrix/apply-recommended')
  applyRecommendedMatrix(@Body() body: { codes?: string[] }) {
    return this.saasPlanAdminService.applyRecommendedMatrix(body?.codes);
  }

  @Patch('saas-plans/:id')
  updatePlan(@Param('id') id: string, @Body() body: Record<string, any>) {
    return this.saasPlanAdminService.updatePlan(id, body);
  }

  // ---- Promotional Codes CRUD ----
  @Post('promotions')
  createPromo(@Body() body: any) {
    return this.saasPlanAdminService.createPromo(body);
  }

  @Get('promotions')
  listPromos(): Promise<any[]> {
    return this.saasPlanAdminService.listPromosAdmin();
  }

  @Patch('promotions/:id')
  updatePromo(@Param('id') id: string, @Body() body: Record<string, any>) {
    return this.saasPlanAdminService.updatePromo(id, body);
  }

  // ---- Person-Specific Targeted Custom Discounts CRUD ----
  @Post('custom-discounts')
  createCustomDiscount(@CurrentUser() u: AuthUser, @Body() body: any) {
    return this.saasPlanAdminService.createCustomDiscount({
      ...body,
      createdBy: u?.email || 'superadmin',
    });
  }

  @Get('custom-discounts')
  listCustomDiscounts(): Promise<any[]> {
    return this.saasPlanAdminService.listCustomDiscountsAdmin();
  }
}
