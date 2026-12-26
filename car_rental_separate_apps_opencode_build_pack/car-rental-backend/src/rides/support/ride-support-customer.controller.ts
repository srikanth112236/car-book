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
  CurrentRideCustomer,
  RideCustomerBearerGuard,
  type RideCustomerPrincipal,
} from '../security/ride-customer-auth';
import { RideSupportService } from './ride-support.service';

/**
 * Customer support center endpoints (P2.4).
 *
 * GET  /portal/rides/support/tickets             - my tickets
 * POST /portal/rides/support/tickets             - create ticket (+attachments)
 * GET  /portal/rides/support/tickets/:id         - timeline, SLA, attachments
 * POST /portal/rides/support/tickets/:id/messages - reply (+attachments, resumes SLA)
 */
@ApiTags('rides-support')
@ApiBearerAuth('customerBearer')
@Public()
@RequireRideFlag(RIDES_FEATURE_FLAGS.ridesEnabled)
@UseGuards(RidesFeatureGuard, RideCustomerBearerGuard)
@UseInterceptors(RideContractHeadersInterceptor)
@Throttle({ default: { limit: 120, ttl: 60000 } })
@Controller('portal/rides/support/tickets')
export class RideSupportCustomerController {
  constructor(private readonly support: RideSupportService) {}

  @Get()
  @RequireRideFlag(RIDES_FEATURE_FLAGS.supportSla)
  list(@CurrentRideCustomer() customer: RideCustomerPrincipal, @Query() query: RideSupportListQueryDto) {
    return this.support.listMyTickets('customer', customer, query ?? {});
  }

  @Post()
  @HttpCode(201)
  @RequireRideFlag(RIDES_FEATURE_FLAGS.supportSla)
  @UseInterceptors(RideIdempotencyInterceptor)
  create(
    @CurrentRideCustomer() customer: RideCustomerPrincipal,
    @Body() dto: RideSupportCreateTicketRequestDto,
  ) {
    return this.support.createTicket('customer', customer, dto ?? {});
  }

  @Get(':id')
  @RequireRideFlag(RIDES_FEATURE_FLAGS.supportSla)
  get(@CurrentRideCustomer() customer: RideCustomerPrincipal, @Param('id') id: string) {
    return this.support.getMyTicket('customer', customer, id);
  }

  @Post(':id/messages')
  @HttpCode(200)
  @RequireRideFlag(RIDES_FEATURE_FLAGS.supportSla)
  @UseInterceptors(RideIdempotencyInterceptor)
  addMessage(
    @CurrentRideCustomer() customer: RideCustomerPrincipal,
    @Param('id') id: string,
    @Body() dto: RideSupportMessageRequestDto,
  ) {
    return this.support.addMyMessage('customer', customer, id, dto ?? {});
  }
}
