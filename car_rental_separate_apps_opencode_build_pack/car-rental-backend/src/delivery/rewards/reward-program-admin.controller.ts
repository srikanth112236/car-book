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
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser, type AuthUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/auth.decorators';
import { DeliveryContractHeadersInterceptor } from '../admin/delivery-contract-headers.interceptor';
import { DELIVERY_IDEMPOTENCY_KEY_PATTERN } from '../contracts/contract-headers';
import {
  CommissionSlabConfigCreateDto,
  CommissionSlabConfigPatchDto,
  RewardBudgetQueryDto,
  RewardGrantsQueryDto,
  RewardProgramUpsertDto,
  RewardRevokeGrantDto,
  RewardRuleUpsertDto,
  RewardSimulateDto,
} from '../contracts/rewards.dto';
import { DeliveryIdempotencyInterceptor } from '../idempotency/delivery-idempotency.interceptor';
import { RewardProgramAdminService } from './reward-program-admin.service';

const IDEMPOTENCY_RE = new RegExp(DELIVERY_IDEMPOTENCY_KEY_PATTERN);

/**
 * Tenant admin reward program configuration API (Phase 1).
 *
 * - GET   /api/v1/admin/rewards/programs
 * - POST  /api/v1/admin/rewards/programs                 (Idempotency-Key required)
 * - PATCH /api/v1/admin/rewards/programs/{id}            (Idempotency-Key required)
 * - GET   /api/v1/admin/rewards/programs/{id}/rules
 * - POST  /api/v1/admin/rewards/programs/{id}/rules      (Idempotency-Key required)
 * - PATCH /api/v1/admin/rewards/programs/{id}/rules/{ruleId} (Idempotency-Key required)
 * - GET   /api/v1/admin/rewards/commission-slabs
 * - POST  /api/v1/admin/rewards/commission-slabs         (Idempotency-Key required)
 * - PATCH /api/v1/admin/rewards/commission-slabs/{id}    (Idempotency-Key required)
 * - POST  /api/v1/admin/rewards/simulate
 * - GET   /api/v1/admin/rewards/budget
 * - GET   /api/v1/admin/rewards/grants
 * - POST  /api/v1/admin/rewards/grants/{id}/revoke       (Idempotency-Key required)
 *
 * Tenant scoped by the staff bearer token's companyId. Audit written for
 * every mutation; no grants are fabricated here (runtime engine is Phase 3+).
 */
@ApiTags('delivery-admin')
@ApiBearerAuth()
@UseInterceptors(DeliveryContractHeadersInterceptor)
@Controller('admin/rewards')
export class RewardProgramAdminController {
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
  @RequirePermissions('rewards.view')
  listPrograms(@CurrentUser() user: AuthUser) {
    return this.rewards.listPrograms(user);
  }

  @Post('programs')
  @HttpCode(201)
  @RequirePermissions('rewards.manage')
  @UseInterceptors(DeliveryIdempotencyInterceptor)
  createProgram(
    @CurrentUser() user: AuthUser,
    @Body() dto: RewardProgramUpsertDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    this.requireIdempotencyKey(idempotencyKey);
    return this.rewards.createProgram(user, dto);
  }

  @Patch('programs/:id')
  @HttpCode(200)
  @RequirePermissions('rewards.manage')
  @UseInterceptors(DeliveryIdempotencyInterceptor)
  updateProgram(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: RewardProgramUpsertDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    this.requireIdempotencyKey(idempotencyKey);
    return this.rewards.updateProgram(user, id, dto);
  }

  @Get('programs/:id/rules')
  @RequirePermissions('rewards.view')
  listRules(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.rewards.listRules(user, id);
  }

  @Post('programs/:id/rules')
  @HttpCode(201)
  @RequirePermissions('rewards.manage')
  @UseInterceptors(DeliveryIdempotencyInterceptor)
  createRule(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: RewardRuleUpsertDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    this.requireIdempotencyKey(idempotencyKey);
    return this.rewards.createRule(user, id, dto);
  }

  @Patch('programs/:id/rules/:ruleId')
  @HttpCode(200)
  @RequirePermissions('rewards.manage')
  @UseInterceptors(DeliveryIdempotencyInterceptor)
  updateRule(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Param('ruleId') ruleId: string,
    @Body() dto: RewardRuleUpsertDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    this.requireIdempotencyKey(idempotencyKey);
    return this.rewards.updateRule(user, id, ruleId, dto);
  }

  @Get('commission-slabs')
  @RequirePermissions('rewards.view')
  listSlabConfigs(@CurrentUser() user: AuthUser) {
    return this.rewards.listSlabConfigs(user);
  }

  @Post('commission-slabs')
  @HttpCode(201)
  @RequirePermissions('rewards.manage')
  @UseInterceptors(DeliveryIdempotencyInterceptor)
  createSlabConfig(
    @CurrentUser() user: AuthUser,
    @Body() dto: CommissionSlabConfigCreateDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    this.requireIdempotencyKey(idempotencyKey);
    return this.rewards.createSlabConfig(user, dto);
  }

  @Patch('commission-slabs/:id')
  @HttpCode(200)
  @RequirePermissions('rewards.manage')
  @UseInterceptors(DeliveryIdempotencyInterceptor)
  patchSlabConfig(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: CommissionSlabConfigPatchDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    this.requireIdempotencyKey(idempotencyKey);
    return this.rewards.patchSlabConfig(user, id, dto);
  }

  @Post('simulate')
  @HttpCode(200)
  @RequirePermissions('rewards.view')
  simulate(@CurrentUser() user: AuthUser, @Body() dto: RewardSimulateDto) {
    return this.rewards.simulate(user, dto);
  }

  @Get('budget')
  @RequirePermissions('rewards.view')
  budget(@CurrentUser() user: AuthUser, @Query() query: RewardBudgetQueryDto) {
    return this.rewards.getBudget(user, query);
  }

  @Get('grants')
  @RequirePermissions('rewards.view')
  grants(@CurrentUser() user: AuthUser, @Query() query: RewardGrantsQueryDto) {
    return this.rewards.listGrants(user, query);
  }

  @Post('grants/:id/revoke')
  @HttpCode(200)
  @RequirePermissions('rewards.grants.adjust')
  @UseInterceptors(DeliveryIdempotencyInterceptor)
  revokeGrant(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: RewardRevokeGrantDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    this.requireIdempotencyKey(idempotencyKey);
    return this.rewards.revokeGrant(user, id, dto?.reason);
  }
}
