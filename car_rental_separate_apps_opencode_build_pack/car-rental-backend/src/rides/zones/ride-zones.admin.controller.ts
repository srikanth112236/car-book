import {
  Body,
  Controller,
  Get,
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
import { RideZoneUpsertDto } from '../contracts/admin-ride.dto';
import { RideContractHeadersInterceptor } from '../contracts/ride-contract-headers.interceptor';
import { RequireRideFlag, RidesFeatureGuard } from '../security/rides-feature-flags';
import { RideIdempotencyInterceptor } from '../idempotency/ride-idempotency.interceptor';
import { RideZonesService, type RideZoneListQuery } from './ride-zones.service';

/**
 * Local Rides admin zone CRUD (Phase 1.1).
 * Routes: GET/POST /api/v1/admin/rides/zones, GET/PATCH /api/v1/admin/rides/zones/:id
 * Guarded by: staff JWT (global) + rides.zones.manage permission + RIDES_ENABLED
 * feature flag. POST/PATCH require Idempotency-Key (RideIdempotencyInterceptor).
 */
@ApiTags('rides-admin')
@ApiBearerAuth()
@RequirePermissions('rides.zones.manage')
@RequireRideFlag(RIDES_FEATURE_FLAGS.ridesEnabled)
@UseGuards(RidesFeatureGuard)
@UseInterceptors(RideContractHeadersInterceptor)
@Throttle({ default: { limit: 120, ttl: 60000 } })
@Controller('admin/rides/zones')
export class RideZonesAdminController {
  constructor(private readonly zones: RideZonesService) {}

  @Get()
  listZones(@CurrentUser() user: AuthUser, @Query() query: RideZoneListQuery) {
    return this.zones.listZones(user, query);
  }

  @Post()
  @UseInterceptors(RideIdempotencyInterceptor)
  createZone(@CurrentUser() user: AuthUser, @Body() dto: RideZoneUpsertDto) {
    return this.zones.createZone(user, dto);
  }

  @Get(':id')
  getZone(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.zones.getZone(user, id);
  }

  @Patch(':id')
  @UseInterceptors(RideIdempotencyInterceptor)
  updateZone(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: RideZoneUpsertDto) {
    return this.zones.updateZone(user, id, dto);
  }

  @Post(':id/pincodes/bulk')
  @UseInterceptors(RideIdempotencyInterceptor)
  bulkUpdatePincodes(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body()
    dto: {
      pincodes?: string[] | string;
      mode?: 'add' | 'remove';
      dryRun?: boolean;
      onConflict?: 'skip' | 'block';
      allowEmpty?: boolean;
    },
  ) {
    return this.zones.bulkUpdatePincodes(user, id, dto);
  }
}
