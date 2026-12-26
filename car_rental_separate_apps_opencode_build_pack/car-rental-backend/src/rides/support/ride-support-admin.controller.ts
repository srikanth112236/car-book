import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser, type AuthUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/auth.decorators';
import { RIDES_FEATURE_FLAGS } from '../contracts/ride-domain';
import {
  RideSupportAdminQueueQueryDto,
  RideSupportEscalateRequestDto,
  RideSupportMessageRequestDto,
  RideSupportUpdateTicketRequestDto,
} from '../contracts/ride-support.dto';
import { RideContractHeadersInterceptor } from '../contracts/ride-contract-headers.interceptor';
import { RideIdempotencyInterceptor } from '../idempotency/ride-idempotency.interceptor';
import { RequireRideFlag, RidesFeatureGuard } from '../security/rides-feature-flags';
import { RideSupportService } from './ride-support.service';

/**
 * Admin support queue (P2.4).
 *
 * GET   /admin/rides/support/tickets              - tenant queue with SLA badges/filters
 * GET   /admin/rides/support/tickets/:id          - ticket timeline/detail
 * GET   /admin/rides/support/metrics              - metrics by tenant/category
 * PATCH /admin/rides/support/tickets/:id          - assign/status/priority updates
 * POST  /admin/rides/support/tickets/:id/messages - staff reply (+attachments)
 * POST  /admin/rides/support/tickets/:id/escalate - escalate with reason
 */
@ApiTags('rides-support')
@ApiBearerAuth()
@RequirePermissions('rides.support.manage')
@RequireRideFlag(RIDES_FEATURE_FLAGS.ridesEnabled)
@UseGuards(RidesFeatureGuard)
@UseInterceptors(RideContractHeadersInterceptor)
@Throttle({ default: { limit: 180, ttl: 60000 } })
@Controller('admin/rides/support')
export class RideSupportAdminController {
  constructor(private readonly support: RideSupportService) {}

  @Get('tickets')
  @RequireRideFlag(RIDES_FEATURE_FLAGS.supportSla)
  list(@CurrentUser() user: AuthUser, @Query() query: RideSupportAdminQueueQueryDto) {
    return this.support.listAdminTickets(user, query ?? {});
  }

  @Get('metrics')
  @RequireRideFlag(RIDES_FEATURE_FLAGS.supportSla)
  metrics(@CurrentUser() user: AuthUser, @Query() query: Record<string, any>) {
    return this.support.getMetrics(user, query ?? {});
  }

  @Get('tickets/:id')
  @RequireRideFlag(RIDES_FEATURE_FLAGS.supportSla)
  get(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.support.getAdminTicket(user, id);
  }

  @Patch('tickets/:id')
  @HttpCode(200)
  @RequireRideFlag(RIDES_FEATURE_FLAGS.supportSla)
  @UseInterceptors(RideIdempotencyInterceptor)
  update(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: RideSupportUpdateTicketRequestDto,
  ) {
    return this.support.updateTicket(user, id, dto ?? {});
  }

  @Post('tickets/:id/messages')
  @HttpCode(200)
  @RequireRideFlag(RIDES_FEATURE_FLAGS.supportSla)
  @UseInterceptors(RideIdempotencyInterceptor)
  addMessage(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: RideSupportMessageRequestDto,
  ) {
    return this.support.addStaffMessage(user, id, dto ?? {});
  }

  @Post('tickets/:id/escalate')
  @HttpCode(200)
  @RequireRideFlag(RIDES_FEATURE_FLAGS.supportSla)
  @UseInterceptors(RideIdempotencyInterceptor)
  escalate(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: RideSupportEscalateRequestDto,
  ) {
    return this.support.escalateTicket(user, id, dto ?? {});
  }
}
