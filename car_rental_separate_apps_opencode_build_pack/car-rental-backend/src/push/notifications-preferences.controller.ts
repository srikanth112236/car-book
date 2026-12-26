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
 * Combined customer/captain notification preferences endpoint (Phase 2).
 * GET/PATCH /api/v1/notifications/preferences
 *
 * Accepts either customer or captain bearer via PushDevicePrincipalGuard and
 * resolves the audience from the verified principal. Legacy audience-scoped
 * routes (/portal/notification-preferences, /rider/notification-preferences)
 * remain unchanged.
 */
@ApiTags('notification-preferences')
@ApiBearerAuth()
@Public()
@UseGuards(PushDevicePrincipalGuard)
@Throttle({ default: { limit: 60, ttl: 60000 } })
@Controller('notifications/preferences')
export class UnifiedNotificationPreferencesController {
  constructor(private readonly preferences: NotificationPreferencesService) {}

  private resolve(req: any): { principal: PushDevicePrincipal; audience: 'customer' | 'captain' } {
    const principal = req?.pushPrincipal as PushDevicePrincipal | undefined;
    if (!principal || (principal.principalType !== 'customer' && principal.principalType !== 'captain')) {
      throw new ForbiddenException('Push token audience is not supported');
    }
    return { principal, audience: principal.principalType };
  }

  @Get()
  getMine(@Req() req: any) {
    const { principal, audience } = this.resolve(req);
    return this.preferences.getMine(principal.companyId, audience, principal.principalId);
  }

  @Patch()
  patchMine(@Req() req: any, @Body() body: Record<string, any>) {
    const { principal, audience } = this.resolve(req);
    return this.preferences.patchMine(principal.companyId, audience, principal.principalId, body ?? {}, {
      actorId: principal.principalId,
    });
  }
}
