import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser, type AuthUser } from '../../common/decorators/current-user.decorator';
import { SuperAdminGuard } from '../../common/guards/superadmin.guard';
import { DELIVERY_IDEMPOTENCY_KEY_PATTERN } from '../contracts/contract-headers';
import {
  CommissionSlabConfigPatchDto,
  RewardBudgetQueryDto,
  RewardProgramUpsertDto,
  RewardRuleUpsertDto,
  RewardSimulateDto,
  SuperadminCommissionSlabConfigCreateDto,
  SuperadminRewardProgramUpsertDto,
  SuperadminRewardsQueryDto,
} from '../contracts/rewards.dto';
import { DeliveryIdempotencyInterceptor } from '../idempotency/delivery-idempotency.interceptor';
import { RewardProgramAdminService } from './reward-program-admin.service';

const IDEMPOTENCY_RE = new RegExp(DELIVERY_IDEMPOTENCY_KEY_PATTERN);

/**
 * Platform SuperAdmin reward program APIs (Phase 1): platform defaults,
 * per-tenant overrides, slab versions, simulation and budget overview.
 *
 * All programs are addressed by programId globally here; creating a program
 * requires `companyId` in the body (use "platform" for platform defaults).
 */
@ApiTags('superadmin')
@ApiBearerAuth()
@UseGuards(SuperAdminGuard)
@Controller('superadmin/rewards')
export class SuperadminRewardsController {
  constructor(private readonly rewards: RewardProgramAdminService) {}

  private requireIdempotencyKey(key?: string): string {
    const value = String(key || '').trim();
    if (!value || !IDEMPOTENCY_RE.test(value)) {
      throw new BadRequestException(
        'Idempotency-Key header is required on mutations (8-128 chars: letters, digits, . _ : -)',
      );
    }
    return value;
  }

  @Get('programs')
  listPrograms(@CurrentUser() user: AuthUser, @Query() query: SuperadminRewardsQueryDto) {
    return this.rewards.listPrograms(user, { all: true, companyId: query?.companyId });
  }

  @Post('programs')
  @HttpCode(201)
  @UseInterceptors(DeliveryIdempotencyInterceptor)
  createProgram(
    @CurrentUser() user: AuthUser,
    @Body() dto: SuperadminRewardProgramUpsertDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    this.requireIdempotencyKey(idempotencyKey);
    return this.rewards.createProgram(user, dto, { all: true });
  }

  @Patch('programs/:id')
  @HttpCode(200)
  @UseInterceptors(DeliveryIdempotencyInterceptor)
  updateProgram(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: RewardProgramUpsertDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    this.requireIdempotencyKey(idempotencyKey);
    return this.rewards.updateProgram(user, id, dto, { all: true });
  }

  @Get('programs/:id/rules')
  listRules(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.rewards.listRules(user, id, { all: true });
  }

  @Post('programs/:id/rules')
  @HttpCode(201)
  @UseInterceptors(DeliveryIdempotencyInterceptor)
  createRule(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: RewardRuleUpsertDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    this.requireIdempotencyKey(idempotencyKey);
    return this.rewards.createRule(user, id, dto, { all: true });
  }

  @Patch('programs/:id/rules/:ruleId')
  @HttpCode(200)
  @UseInterceptors(DeliveryIdempotencyInterceptor)
  updateRule(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Param('ruleId') ruleId: string,
    @Body() dto: RewardRuleUpsertDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    this.requireIdempotencyKey(idempotencyKey);
    return this.rewards.updateRule(user, id, ruleId, dto, { all: true });
  }

  @Get('commission-slabs')
  listSlabConfigs(@CurrentUser() user: AuthUser, @Query() query: SuperadminRewardsQueryDto) {
    return this.rewards.listSlabConfigs(user, { all: true, companyId: query?.companyId });
  }

  @Post('commission-slabs')
  @HttpCode(201)
  @UseInterceptors(DeliveryIdempotencyInterceptor)
  createSlabConfig(
    @CurrentUser() user: AuthUser,
    @Body() dto: SuperadminCommissionSlabConfigCreateDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    this.requireIdempotencyKey(idempotencyKey);
    return this.rewards.createSlabConfig(user, dto, { all: true });
  }

  @Patch('commission-slabs/:id')
  @HttpCode(200)
  @UseInterceptors(DeliveryIdempotencyInterceptor)
  patchSlabConfig(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: CommissionSlabConfigPatchDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    this.requireIdempotencyKey(idempotencyKey);
    return this.rewards.patchSlabConfig(user, id, dto, { all: true });
  }

  @Post('simulate')
  @HttpCode(200)
  simulate(@CurrentUser() user: AuthUser, @Body() dto: RewardSimulateDto) {
    return this.rewards.simulate(user, dto, { all: true, companyId: dto?.companyId });
  }

  @Get('budget')
  budgetOverview(@CurrentUser() user: AuthUser, @Query() query: RewardBudgetQueryDto) {
    return this.rewards.getBudgetOverview(user, query);
  }
}
