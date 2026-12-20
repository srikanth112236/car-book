import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Public } from '../../common/decorators/auth.decorators';
import { DeliveryGeoService } from './delivery-geo.service';
import { NearbyPincodesQueryDto } from './nearby-pincodes.dto';

/**
 * Public geo lookup infrastructure for advanced marketplace search (Chunk 1.1).
 * Read-only reference data; no booking/job state is touched.
 */
@ApiTags('marketplace-geo')
@Controller('public/marketplace/geo')
export class DeliveryGeoController {
  constructor(private readonly geo: DeliveryGeoService) {}

  @Public()
  @Get('pincodes/meta')
  meta() {
    return this.geo.meta();
  }

  @Public()
  @Get('pincodes/near')
  nearby(@Query() query: NearbyPincodesQueryDto) {
    return this.geo.findNearbyPincodes(query);
  }

  @Public()
  @Get('pincodes/:pincode')
  pincode(@Param('pincode') pincode: string) {
    return this.geo.lookupPincode(pincode);
  }
}
