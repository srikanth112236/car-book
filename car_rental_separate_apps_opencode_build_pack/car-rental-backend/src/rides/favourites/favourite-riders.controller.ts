import { IsOptional, IsString } from 'class-validator';
import { Body, Controller, Delete, Get, HttpCode, Param, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../../common/decorators/auth.decorators';
import { PushDevicePrincipalGuard } from '../../push/push-devices.controller';
import type { PushDevicePrincipal } from '../../push/push-devices.service';
import { FavouriteRidersService } from './favourite-riders.service';

class SaveFavouriteRiderDto {
  @IsOptional()
  @IsString()
  riderName?: string;

  @IsOptional()
  @IsString()
  vehicleClass?: string;
}

@ApiTags('rides-favourites')
@ApiBearerAuth()
@Public()
@UseGuards(PushDevicePrincipalGuard)
@Throttle({ default: { limit: 60, ttl: 60000 } })
@Controller('rides/favourites')
export class FavouriteRidersController {
  constructor(private readonly favourites: FavouriteRidersService) {}

  @Get()
  list(@Req() req: { pushPrincipal: PushDevicePrincipal }) {
    return this.favourites.listCustomerFavourites(req.pushPrincipal);
  }

  @Get('captain/stats')
  captainStats(@Req() req: { pushPrincipal: PushDevicePrincipal }) {
    return this.favourites.getCaptainStats(req.pushPrincipal);
  }

  @Post(':riderId')
  @HttpCode(200)
  save(
    @Req() req: { pushPrincipal: PushDevicePrincipal },
    @Param('riderId') riderId: string,
    @Body() body?: SaveFavouriteRiderDto,
  ) {
    return this.favourites.saveFavourite(req.pushPrincipal, riderId, body);
  }

  @Delete(':riderId')
  @HttpCode(200)
  remove(
    @Req() req: { pushPrincipal: PushDevicePrincipal },
    @Param('riderId') riderId: string,
  ) {
    return this.favourites.removeFavourite(req.pushPrincipal, riderId);
  }
}
