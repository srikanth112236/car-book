import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../common/decorators/auth.decorators';
import { RequireFeature } from '../common/decorators/feature.decorator';
import { RelayService } from './relay.service';

@ApiTags('relay')
@RequireFeature('crmBookings')
@Controller('public/relay')
export class RelayPublicController {
  constructor(private readonly relay: RelayService) {}

  @Public()
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Get('legs/:legId/tracking')
  legTracking(@Param('legId') legId: string, @Query('token') token?: string) {
    return this.relay.publicLegTracking(legId, token);
  }
}
