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
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser, type AuthUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/auth.decorators';
import { DeliveryContractHeadersInterceptor } from '../admin/delivery-contract-headers.interceptor';
import { RiderPlanUpsertDto } from '../contracts/admin.dto';
import { DELIVERY_IDEMPOTENCY_KEY_PATTERN } from '../contracts/contract-headers';
import { DeliveryIdempotencyInterceptor } from '../idempotency/delivery-idempotency.interceptor';
import { RiderPlanAdminService } from './rider-plan-admin.service';

const IDEMPOTENCY_RE = new RegExp(DELIVERY_IDEMPOTENCY_KEY_PATTERN);

/**
 * Rider plan catalog admin API (Chunk 5.5).
 *
 * - GET   /api/v1/admin/rider-plans
 * - POST  /api/v1/admin/rider-plans      (required Idempotency-Key, 201)
 * - PATCH /api/v1/admin/rider-plans/:id
 */
@ApiTags('delivery-admin')
@ApiBearerAuth()
@RequirePermissions('settings.manage')
@UseInterceptors(DeliveryContractHeadersInterceptor)
@Controller('admin/rider-plans')
export class RiderPlanAdminController {
  constructor(private readonly plans: RiderPlanAdminService) {}

  private requireIdempotencyKey(key?: string): string {
    const value = String(key || '').trim();
    if (!value || !IDEMPOTENCY_RE.test(value)) {
      throw new BadRequestException(
        'Idempotency-Key header is required on create operations (8-128 chars: letters, digits, . _ : -)',
      );
    }
    return value;
  }

  @Get()
  listPlans(@CurrentUser() user: AuthUser) {
    return this.plans.listPlans(user);
  }

  @Post()
  @HttpCode(201)
  @UseInterceptors(DeliveryIdempotencyInterceptor)
  createPlan(
    @CurrentUser() user: AuthUser,
    @Body() dto: RiderPlanUpsertDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    this.requireIdempotencyKey(idempotencyKey);
    return this.plans.createPlan(user, dto);
  }

  @Patch(':id')
  updatePlan(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: RiderPlanUpsertDto,
  ) {
    return this.plans.updatePlan(user, id, dto);
  }
}
