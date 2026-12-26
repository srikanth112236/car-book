import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../../common/decorators/auth.decorators';
import { RIDES_FEATURE_FLAGS } from '../contracts/ride-domain';
import {
  RideSupportCreateTicketRequestDto,
  RideSupportListQueryDto,
  RideSupportMessageRequestDto,
} from '../contracts/ride-support.dto';
import { RideContractHeadersInterceptor } from '../contracts/ride-contract-headers.interceptor';
import { RideIdempotencyInterceptor } from '../idempotency/ride-idempotency.interceptor';
import { RequireRideFlag, RidesFeatureGuard } from '../security/rides-feature-flags';
import {
  CurrentRideRider,
  RideRiderBearerGuard,
  type RideRiderPrincipal,
} from '../security/ride-rider-auth';
import { RideSupportService } from './ride-support.service';

/**
 * Captain support center endpoints (P2.4).
 *
 * GET  /rider/rides/support/tickets             - my tickets
 * POST /rider/rides/support/tickets             - create ticket (+attachments)
 * GET  /rider/rides/support/tickets/:id         - timeline, SLA, attachments
 * POST /rider/rides/support/tickets/:id/messages - reply (+attachments, resumes SLA)
 */
@ApiTags('rides-support')
@ApiBearerAuth('riderBearer')
@Public()
@RequireRideFlag(RIDES_FEATURE_FLAGS.ridesEnabled)
@UseGuards(RidesFeatureGuard, RideRiderBearerGuard)
@UseInterceptors(RideContractHeadersInterceptor)
@Throttle({ default: { limit: 120, ttl: 60000 } })
@Controller('rider/rides/support/tickets')
export class RideSupportRiderController {
  constructor(private readonly support: RideSupportService) {}

  @Get()
  @RequireRideFlag(RIDES_FEATURE_FLAGS.supportSla)
  list(@CurrentRideRider() rider: RideRiderPrincipal, @Query() query: RideSupportListQueryDto) {
    return this.support.listMyTickets('rider', rider, query ?? {});
  }

  @Post()
  @HttpCode(201)
  @RequireRideFlag(RIDES_FEATURE_FLAGS.supportSla)
  @UseInterceptors(RideIdempotencyInterceptor)
  create(
    @CurrentRideRider() rider: RideRiderPrincipal,
    @Body() dto: RideSupportCreateTicketRequestDto,
  ) {
    return this.support.createTicket('rider', rider, dto ?? {});
  }

  @Get(':id')
  @RequireRideFlag(RIDES_FEATURE_FLAGS.supportSla)
  get(@CurrentRideRider() rider: RideRiderPrincipal, @Param('id') id: string) {
    return this.support.getMyTicket('rider', rider, id);
  }

  @Post(':id/messages')
  @HttpCode(200)
  @RequireRideFlag(RIDES_FEATURE_FLAGS.supportSla)
  @UseInterceptors(RideIdempotencyInterceptor)
  addMessage(
    @CurrentRideRider() rider: RideRiderPrincipal,
    @Param('id') id: string,
    @Body() dto: RideSupportMessageRequestDto,
  ) {
    return this.support.addMyMessage('rider', rider, id, dto ?? {});
  }
}
