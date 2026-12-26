import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../../common/decorators/auth.decorators';
import { PushDevicePrincipalGuard } from '../../push/push-devices.controller';
import type { PushDevicePrincipal } from '../../push/push-devices.service';
import { PageQueryDto } from '../contracts/common.dto';
import { RideEngagementService } from './ride-engagement.service';

/**
 * Unified mobile in-app inbox endpoints (Phase 2) for customer + captain
 * bearer tokens. Scoped by companyId + principalId from the verified token.
 *
 * GET  /api/v1/notifications/inbox
 * POST /api/v1/notifications/inbox/:id/read
 * POST /api/v1/notifications/inbox/read-all
 */
@ApiTags('notifications-inbox')
@ApiBearerAuth()
@Public()
@UseGuards(PushDevicePrincipalGuard)
@Throttle({ default: { limit: 120, ttl: 60000 } })
@Controller('notifications/inbox')
export class NotificationsInboxController {
  constructor(private readonly engagement: RideEngagementService) {}

  @Get()
  list(
    @Req() req: { pushPrincipal: PushDevicePrincipal },
    @Query() query: PageQueryDto,
  ) {
    return this.engagement.listInbox(req.pushPrincipal, query ?? {});
  }

  @Post('read-all')
  @HttpCode(200)
  readAll(@Req() req: { pushPrincipal: PushDevicePrincipal }, @Body() _body: Record<string, any> = {}) {
    return this.engagement.markAllInboxRead(req.pushPrincipal);
  }

  @Post(':id/read')
  @HttpCode(200)
  read(
    @Req() req: { pushPrincipal: PushDevicePrincipal },
    @Param('id') id: string,
    @Body() _body: Record<string, any> = {},
  ) {
    return this.engagement.markInboxRead(req.pushPrincipal, id);
  }
}
