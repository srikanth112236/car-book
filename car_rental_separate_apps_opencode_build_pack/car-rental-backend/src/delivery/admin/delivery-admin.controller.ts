import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Patch,
  Post,
  Query,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser, AuthUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/auth.decorators';
import {
  AdminListQueryDto,
  DeliveryPricingRuleUpsertDto,
  DeliverySlotCreateDto,
  ServiceZoneCreateDto,
  ServiceZoneUpdateDto,
} from '../contracts/admin.dto';
import { DELIVERY_IDEMPOTENCY_KEY_PATTERN } from '../contracts/contract-headers';
import { DeliveryAdminService } from './delivery-admin.service';
import { DeliveryContractHeadersInterceptor } from './delivery-contract-headers.interceptor';
import { DeliveryIdempotencyInterceptor } from '../idempotency/delivery-idempotency.interceptor';

const IDEMPOTENCY_RE = new RegExp(DELIVERY_IDEMPOTENCY_KEY_PATTERN);

/**
 * Delivery admin configuration API (Chunk 2.1). Implements the manifest
 * routes under /api/v1/admin/delivery: service zones, pricing rules and slots.
 *
 * POST creates require the contract Idempotency-Key header: format validated
 * here and full hash/replay/TTL handling applied by DeliveryIdempotencyInterceptor
 * (Chunk 2.6).
 */
@ApiTags('delivery-admin')
@ApiBearerAuth()
@RequirePermissions('settings.manage')
@UseInterceptors(DeliveryContractHeadersInterceptor)
@Controller('admin/delivery')
export class DeliveryAdminController {
  constructor(private readonly admin: DeliveryAdminService) {}

  private requireIdempotencyKey(key?: string): string {
    const value = String(key || '').trim();
    if (!value || !IDEMPOTENCY_RE.test(value)) {
      throw new BadRequestException(
        'Idempotency-Key header is required on create operations (8-128 chars: letters, digits, . _ : -)',
      );
    }
    return value;
  }

  // ---- service zones -------------------------------------------------------

  @Get('zones')
  listZones(@CurrentUser() user: AuthUser, @Query() query: AdminListQueryDto) {
    return this.admin.listZones(user, query);
  }

  @Post('zones')
  @UseInterceptors(DeliveryIdempotencyInterceptor)
  createZone(
    @CurrentUser() user: AuthUser,
    @Body() dto: ServiceZoneCreateDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    this.requireIdempotencyKey(idempotencyKey);
    return this.admin.createZone(user, dto);
  }

  @Get('zones/:id')
  getZone(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.admin.getZone(user, id);
  }

  @Patch('zones/:id')
  updateZone(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: ServiceZoneUpdateDto) {
    return this.admin.updateZone(user, id, dto);
  }

  // ---- pricing rules -------------------------------------------------------

  @Get('pricing-rules')
  listPricingRules(@CurrentUser() user: AuthUser, @Query() query: AdminListQueryDto) {
    return this.admin.listPricingRules(user, query);
  }

  @Post('pricing-rules')
  @UseInterceptors(DeliveryIdempotencyInterceptor)
  createPricingRule(
    @CurrentUser() user: AuthUser,
    @Body() dto: DeliveryPricingRuleUpsertDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    this.requireIdempotencyKey(idempotencyKey);
    return this.admin.createPricingRule(user, dto);
  }

  @Patch('pricing-rules/:id')
  updatePricingRule(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: DeliveryPricingRuleUpsertDto,
  ) {
    return this.admin.updatePricingRule(user, id, dto);
  }

  // ---- slots ---------------------------------------------------------------

  @Get('slots')
  listSlots(@CurrentUser() user: AuthUser, @Query() query: AdminListQueryDto) {
    return this.admin.listSlots(user, query);
  }

  @Post('slots')
  @UseInterceptors(DeliveryIdempotencyInterceptor)
  createSlot(
    @CurrentUser() user: AuthUser,
    @Body() dto: DeliverySlotCreateDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    this.requireIdempotencyKey(idempotencyKey);
    return this.admin.createSlot(user, dto);
  }

  @Patch('slots/:id')
  updateSlot(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: DeliverySlotCreateDto) {
    return this.admin.updateSlot(user, id, dto);
  }
}
