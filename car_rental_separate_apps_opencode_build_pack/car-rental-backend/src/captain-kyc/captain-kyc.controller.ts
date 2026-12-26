import { Body, Controller, Get, HttpCode, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../common/decorators/auth.decorators';
import {
  CurrentDeliveryRider,
  RiderBearerGuard,
  type DeliveryRiderPrincipal,
} from '../delivery/riders/rider-bearer.guard';
import { CaptainKycService } from './captain-kyc.service';
import {
  DigiLockerSessionDto,
  VerifyBankDto,
  VerifyDlOnlyDto,
  VerifyFaceDto,
  VerifyRcOnlyDto,
  VerifyVehicleDlDto,
} from './dto/captain-kyc.dto';

/**
 * Captain staged KYC endpoints (rider-namespace bearer only).
 *
 * - GET  /api/v1/captain/kyc/status
 * - POST /api/v1/captain/kyc/verify-vehicle-dl
 * - POST /api/v1/captain/kyc/digilocker/session
 */
@ApiTags('captain-kyc')
@ApiBearerAuth('riderBearer')
@Public()
@UseGuards(RiderBearerGuard)
@Controller('captain/kyc')
export class CaptainKycController {
  constructor(private readonly kyc: CaptainKycService) {}

  @Get('status')
  @Throttle({ default: { limit: 120, ttl: 60000 } })
  status(@CurrentDeliveryRider() rider: DeliveryRiderPrincipal) {
    return this.kyc.getStatus(rider);
  }

  @Post('verify-vehicle-dl')
  @HttpCode(200)
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  verifyVehicleDl(
    @CurrentDeliveryRider() rider: DeliveryRiderPrincipal,
    @Body() dto: VerifyVehicleDlDto,
  ) {
    return this.kyc.verifyVehicleDl(rider, dto);
  }

  @Post('digilocker/session')
  @HttpCode(200)
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  digilockerSession(
    @CurrentDeliveryRider() rider: DeliveryRiderPrincipal,
    @Body() dto: DigiLockerSessionDto,
  ) {
    return this.kyc.digilockerSession(rider, dto);
  }

  @Post('verify-bank')
  @HttpCode(200)
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  verifyBank(
    @CurrentDeliveryRider() rider: DeliveryRiderPrincipal,
    @Body() dto: VerifyBankDto,
  ) {
    return this.kyc.verifyBank(rider, dto);
  }

  @Post('verify-rc')
  @HttpCode(200)
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  verifyRcOnly(
    @CurrentDeliveryRider() rider: DeliveryRiderPrincipal,
    @Body() dto: VerifyRcOnlyDto,
  ) {
    return this.kyc.verifyRcOnly(rider, dto);
  }

  @Post('verify-dl')
  @HttpCode(200)
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  verifyDlOnly(
    @CurrentDeliveryRider() rider: DeliveryRiderPrincipal,
    @Body() dto: VerifyDlOnlyDto,
  ) {
    return this.kyc.verifyDlOnly(rider, dto);
  }

  @Post('verify-face')
  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  verifyFace(
    @CurrentDeliveryRider() rider: DeliveryRiderPrincipal,
    @Body() dto: VerifyFaceDto,
  ) {
    return this.kyc.verifyFace(rider, dto);
  }
}
