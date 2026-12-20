import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  HttpCode,
  Param,
  Post,
  Query,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public, RequirePermissions } from '../../common/decorators/auth.decorators';
import { CurrentUser, type AuthUser } from '../../common/decorators/current-user.decorator';
import { DeliveryContractHeadersInterceptor } from '../admin/delivery-contract-headers.interceptor';
import { AdminListQueryDto, AdminRtoOverrideDto } from '../contracts/admin.dto';
import { DELIVERY_IDEMPOTENCY_KEY_PATTERN } from '../contracts/contract-headers';
import type {
  RiderRtoOtpResendDto,
  RiderWaitingTimerAttemptsDto,
  RiderWaitingTimerExpireDto,
  RiderWaitingTimerStartDto,
} from '../contracts/rider.dto';
import { DeliveryIdempotencyInterceptor } from '../idempotency/delivery-idempotency.interceptor';
import {
  CurrentDeliveryRider,
  RiderBearerGuard,
  type DeliveryRiderPrincipal,
} from '../riders/rider-bearer.guard';
import { DeliveryEdgeCasePolicyService } from './delivery-policy.service';

const IDEMPOTENCY_RE = new RegExp(DELIVERY_IDEMPOTENCY_KEY_PATTERN);

/**
 * Rider waiting-timer / RTO workflow APIs (Chunk 6.6).
 *
 * POST /api/v1/rider/jobs/:id/waiting-timer/start
 * POST /api/v1/rider/jobs/:id/waiting-timer/attempts
 * POST /api/v1/rider/jobs/:id/waiting-timer/expire
 * POST /api/v1/rider/jobs/:id/rto/otp/resend
 * GET  /api/v1/rider/jobs/:id/rto
 *
 * Rider-namespace bearer only; access is limited to the assigned rider's job.
 */
@ApiTags('delivery-rider')
@ApiBearerAuth('riderBearer')
@Public()
@UseGuards(RiderBearerGuard)
@UseInterceptors(DeliveryContractHeadersInterceptor)
@Controller('rider/jobs')
export class RiderPolicyController {
  constructor(private readonly policy: DeliveryEdgeCasePolicyService) {}

  private actor(rider: DeliveryRiderPrincipal): { type: 'rider'; id: string; companyId: string } {
    const companyId = String(rider?.companyId ?? '').trim();
    const riderId = String(rider?.riderId ?? '').trim();
    if (!companyId || !riderId) throw new ForbiddenException('Rider identity is required');
    return { type: 'rider', id: riderId, companyId };
  }

  @Get(':id/rto')
  @Throttle({ default: { limit: 120, ttl: 60000 } })
  async getRto(
    @CurrentDeliveryRider() rider: DeliveryRiderPrincipal,
    @Param('id') id: string,
  ) {
    const actor = this.actor(rider);
    return this.policy.getRtoCase({
      companyId: actor.companyId,
      jobId: id,
      actor,
      requireAssignment: true,
    });
  }

  @Post(':id/waiting-timer/start')
  @HttpCode(200)
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @UseInterceptors(DeliveryIdempotencyInterceptor)
  async startTimer(
    @CurrentDeliveryRider() rider: DeliveryRiderPrincipal,
    @Param('id') id: string,
    @Body() dto: RiderWaitingTimerStartDto,
  ) {
    const actor = this.actor(rider);
    return this.policy.startUnreachableTimer({
      jobId: id,
      companyId: actor.companyId,
      actor,
      reason: dto.reason,
      attempts: dto.attempts as unknown as Array<Record<string, any>>,
      stopId: dto.stopId,
      note: dto.note,
      requireAssignment: true,
    });
  }

  @Post(':id/waiting-timer/attempts')
  @HttpCode(200)
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @UseInterceptors(DeliveryIdempotencyInterceptor)
  async appendAttempts(
    @CurrentDeliveryRider() rider: DeliveryRiderPrincipal,
    @Param('id') id: string,
    @Body() dto: RiderWaitingTimerAttemptsDto,
  ) {
    const actor = this.actor(rider);
    return this.policy.appendUnreachableAttempts({
      jobId: id,
      companyId: actor.companyId,
      actor,
      attempts: dto.attempts as unknown as Array<Record<string, any>>,
      note: dto.note,
      requireAssignment: true,
    });
  }

  @Post(':id/waiting-timer/expire')
  @HttpCode(200)
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @UseInterceptors(DeliveryIdempotencyInterceptor)
  async expireTimer(
    @CurrentDeliveryRider() rider: DeliveryRiderPrincipal,
    @Param('id') id: string,
    @Body() dto: RiderWaitingTimerExpireDto,
  ) {
    const actor = this.actor(rider);
    return this.policy.expireUnreachableTimer({
      jobId: id,
      companyId: actor.companyId,
      actor,
      note: dto?.note,
      requireAssignment: true,
    });
  }

  @Post(':id/rto/otp/resend')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @UseInterceptors(DeliveryIdempotencyInterceptor)
  async resendRtoOtp(
    @CurrentDeliveryRider() rider: DeliveryRiderPrincipal,
    @Param('id') id: string,
    @Body() dto: RiderRtoOtpResendDto,
  ) {
    const actor = this.actor(rider);
    return this.policy.resendRtoOtp({
      jobId: id,
      companyId: actor.companyId,
      actor,
      channel: dto?.channel,
      requireAssignment: true,
    });
  }
}

/**
 * Admin RTO/no-show/waiting-timer list, detail and audited override APIs (Chunk 6.6).
 *
 * GET  /api/v1/admin/delivery/rto
 * GET  /api/v1/admin/delivery/rto/:id
 * POST /api/v1/admin/delivery/rto/:id/override (200, Idempotency-Key required)
 */
@ApiTags('delivery-admin')
@ApiBearerAuth()
@RequirePermissions('settings.manage')
@UseInterceptors(DeliveryContractHeadersInterceptor)
@Controller('admin/delivery')
export class DeliveryPolicyAdminController {
  constructor(private readonly policy: DeliveryEdgeCasePolicyService) {}

  private companyScope(user: AuthUser): string {
    const companyId = String(user?.companyId ?? '').trim();
    if (!companyId) throw new ForbiddenException('No company scope');
    return companyId;
  }

  private requireIdempotencyKey(key?: string): string {
    const value = String(key || '').trim();
    if (!value || !IDEMPOTENCY_RE.test(value)) {
      throw new BadRequestException(
        'Idempotency-Key header is required for admin RTO overrides (8-128 chars: letters, digits, . _ : -)',
      );
    }
    return value;
  }

  @Get('rto')
  async listRto(@CurrentUser() user: AuthUser, @Query() query: AdminListQueryDto) {
    const companyId = this.companyScope(user);
    return this.policy.listRtoCases({ companyId, query: (query ?? {}) as Record<string, any> });
  }

  @Get('rto/:id')
  async getRto(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    const companyId = this.companyScope(user);
    return this.policy.getRtoCase({ companyId, rtoId: id });
  }

  @Post('rto/:id/override')
  @HttpCode(200)
  @UseInterceptors(DeliveryIdempotencyInterceptor)
  async overrideRto(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: AdminRtoOverrideDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    this.requireIdempotencyKey(idempotencyKey);
    const companyId = this.companyScope(user);
    const jobId = await this.policy.resolveJobIdForRto(companyId, id);
    return this.policy.adminOverride({
      jobId,
      companyId,
      admin: {
        id: String(user.sub ?? '').trim(),
        role: user.role,
        permissions: user.permissions,
        isTenantAdmin: user.isTenantAdmin === true,
      },
      action: dto.action,
      reason: dto.reason,
      note: dto.note,
      amount: dto.amount,
      feeWaived: dto.feeWaived,
    });
  }
}
