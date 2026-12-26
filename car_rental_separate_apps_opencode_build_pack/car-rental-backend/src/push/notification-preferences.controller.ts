import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Patch,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../common/decorators/auth.decorators';
import { PushDevicePrincipalGuard } from './push-devices.controller';
import type { PushDevicePrincipal } from './push-devices.service';
import { NotificationPreferencesService } from './notification-preferences.service';

/**
 * Notification preferences endpoints (P1.4).
 * GET/PATCH /api/v1/rider/notification-preferences   (captain bearer)
 * GET/PATCH /api/v1/portal/notification-preferences  (customer bearer)
 * Auth reuses the push-device principal guard (either namespace, strict
 * audience match per route).
 */

function assertAudience(req: any, expected: 'captain' | 'customer') {
  const principal = req?.pushPrincipal as PushDevicePrincipal | undefined;
  if (!principal || principal.principalType !== expected) {
    throw new ForbiddenException('Token audience does not match this route');
  }
  return principal;
}

@ApiTags('notification-preferences')
@ApiBearerAuth()
@Public()
@UseGuards(PushDevicePrincipalGuard)
@Throttle({ default: { limit: 60, ttl: 60000 } })
@Controller('rider/notification-preferences')
export class RiderNotificationPreferencesController {
  constructor(private readonly preferences: NotificationPreferencesService) {}

  @Get()
  getMine(@Req() req: any) {
    const principal = assertAudience(req, 'captain');
    return this.preferences.getMine(principal.companyId, 'captain', principal.principalId);
  }

  @Patch()
  patchMine(@Req() req: any, @Body() body: Record<string, any>) {
    const principal = assertAudience(req, 'captain');
    return this.preferences.patchMine(principal.companyId, 'captain', principal.principalId, body ?? {}, {
      actorId: principal.principalId,
    });
  }
}

@ApiTags('notification-preferences')
@ApiBearerAuth()
@Public()
@UseGuards(PushDevicePrincipalGuard)
@Throttle({ default: { limit: 60, ttl: 60000 } })
@Controller('portal/notification-preferences')
export class CustomerNotificationPreferencesController {
  constructor(private readonly preferences: NotificationPreferencesService) {}

  @Get()
  getMine(@Req() req: any) {
    const principal = assertAudience(req, 'customer');
    return this.preferences.getMine(principal.companyId, 'customer', principal.principalId);
  }

  @Patch()
  patchMine(@Req() req: any, @Body() body: Record<string, any>) {
    const principal = assertAudience(req, 'customer');
    return this.preferences.patchMine(principal.companyId, 'customer', principal.principalId, body ?? {}, {
      actorId: principal.principalId,
    });
  }
}
