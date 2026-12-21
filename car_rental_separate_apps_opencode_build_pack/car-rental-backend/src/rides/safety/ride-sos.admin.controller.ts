import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Query,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser, type AuthUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/auth.decorators';
import { RIDES_FEATURE_FLAGS } from '../contracts/ride-domain';
import { RideSafetyEventUpdateDto, RideSosQueueQueryDto } from '../contracts/admin-ride.dto';
import { RideContractHeadersInterceptor } from '../contracts/ride-contract-headers.interceptor';
import { RideIdempotencyInterceptor } from '../idempotency/ride-idempotency.interceptor';
import { RequireRideFlag, RidesFeatureGuard } from '../security/rides-feature-flags';
import { RideSafetyService } from './ride-safety.service';

/**
 * Local Rides ops SOS queue (Phase 6.5).
 *
 * GET   /api/v1/admin/rides/sos       - tenant SOS alerts queue
 * PATCH /api/v1/admin/rides/sos/:id   - acknowledge or resolve (audited)
 *
 * Staff JWT + rides.ops.manage + RIDES_ENABLED; PATCH is idempotent.
 */
@ApiTags('rides-admin')
@ApiBearerAuth()
@RequirePermissions('rides.ops.manage')
@RequireRideFlag(RIDES_FEATURE_FLAGS.ridesEnabled)
@UseGuards(RidesFeatureGuard)
@UseInterceptors(RideContractHeadersInterceptor)
@Throttle({ default: { limit: 120, ttl: 60000 } })
@Controller('admin/rides/sos')
export class RideSosAdminController {
  constructor(private readonly safety: RideSafetyService) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @Query() query: RideSosQueueQueryDto & Record<string, any>) {
    return this.safety.listSos(user, query);
  }

  @Patch(':id')
  @HttpCode(200)
  @UseInterceptors(RideIdempotencyInterceptor)
  update(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: RideSafetyEventUpdateDto,
  ) {
    return this.safety.updateSos(user, id, dto);
  }
}
