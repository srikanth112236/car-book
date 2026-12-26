import {
  BadRequestException,
  Controller,
  ForbiddenException,
  Get,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser, type AuthUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/auth.decorators';
import { NotificationObservabilityService } from '../../push/notification-observability.service';

/**
 * Admin notification operations console API (Phase 6).
 *
 * GET /api/v1/admin/engagement/notifications/health
 *   Delivery health by event/channel + alerts/runbooks over a bounded window.
 * GET /api/v1/admin/engagement/notifications/deliveries
 *   Paginated, filterable read-only delivery log triage.
 * GET /api/v1/admin/engagement/notifications/rollout
 *   Read-only rollout diagnostics: flags, FCM readiness (no secrets),
 *   scheduler status and push-device coverage.
 *
 * Tenant admins are always scoped to their JWT company; platform
 * superadmins may optionally filter a companyId (or omit it for all tenants).
 * Reuses the existing `notifications.manage` permission (no new rides.*
 * permission).
 */
@ApiTags('engagement-admin')
@ApiBearerAuth()
@RequirePermissions('notifications.manage')
@Throttle({ default: { limit: 120, ttl: 60000 } })
@Controller('admin/engagement/notifications')
export class AdminNotificationOpsController {
  constructor(private readonly notifications: NotificationObservabilityService) {}

  private resolveScope(user: AuthUser, requestedCompanyId?: string): string | undefined {
    const tenant = String(user?.companyId ?? '').trim();
    if (!user?.isPlatformSuperAdmin) {
      if (!tenant) {
        throw new ForbiddenException({
          code: 'RIDE_FORBIDDEN',
          message: 'Tenant is required',
        });
      }
      return tenant;
    }
    const requested = String(requestedCompanyId ?? '').trim();
    return requested || undefined;
  }

  @Get('health')
  health(
    @CurrentUser() user: AuthUser,
    @Query('companyId') companyId?: string,
    @Query('windowMinutes') windowMinutes?: string,
    @Query('refresh') refresh?: string,
  ) {
    const scope = this.resolveScope(user, companyId);
    let parsedWindow: number | undefined;
    if (windowMinutes !== undefined && String(windowMinutes).trim() !== '') {
      parsedWindow = Number(windowMinutes);
      if (
        !Number.isFinite(parsedWindow) ||
        parsedWindow < 5 ||
        parsedWindow > 1440
      ) {
        throw new BadRequestException({
          code: 'NOTIFICATION_OPS_INVALID_QUERY',
          message: 'windowMinutes must be a number between 5 and 1440',
        });
      }
    }
    const refreshRequested =
      String(refresh ?? '').trim().toLowerCase() === 'true' ||
      String(refresh ?? '').trim() === '1';
    return this.notifications.getHealth({
      companyId: scope,
      ...(parsedWindow !== undefined ? { windowMinutes: parsedWindow } : {}),
      ...(refreshRequested ? { refresh: true } : {}),
    });
  }

  @Get('deliveries')
  deliveries(@CurrentUser() user: AuthUser, @Query() query: Record<string, any>) {
    const { companyId: requestedCompanyId, ...rest } = query ?? {};
    const scope = this.resolveScope(user, requestedCompanyId);
    return this.notifications.getDeliveries({
      ...rest,
      companyId: scope,
    });
  }

  @Get('rollout')
  rollout(@CurrentUser() user: AuthUser, @Query('companyId') companyId?: string) {
    const scope = this.resolveScope(user, companyId);
    return this.notifications.getRollout({ companyId: scope });
  }
}
