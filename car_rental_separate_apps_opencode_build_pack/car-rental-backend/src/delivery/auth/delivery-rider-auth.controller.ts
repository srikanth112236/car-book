import {
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  Query,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../../common/decorators/auth.decorators';
import { DeliveryContractHeadersInterceptor } from '../admin/delivery-contract-headers.interceptor';
import {
  RiderForgotPasswordDto,
  RiderLogoutDto,
  RiderOtpRequestDto,
  RiderOtpVerifyDto,
  RiderPasswordLoginDto,
  RiderPasswordRegisterDto,
  RiderRefreshDto,
  RiderResetPasswordDto,
} from '../contracts/rider.dto';
import { DeliveryIdempotencyInterceptor } from '../idempotency/delivery-idempotency.interceptor';
import {
  CurrentDeliveryRider,
  type DeliveryRiderPrincipal,
  RiderBearerGuard,
} from '../riders/rider-bearer.guard';
import { RiderAuthService } from './delivery-rider-auth.service';

/**
 * Separate rider authentication namespace (Chunk 5.1, Plan Section 11.2).
 *
 * - POST /api/v1/rider/auth/otp/request  -> 200 RiderOtpRequestResultDto (public, strict OTP throttle)
 * - POST /api/v1/rider/auth/otp/verify   -> 200 RiderAuthSessionDto (public, Idempotency-Key required)
 * - POST /api/v1/rider/auth/refresh      -> 200 RiderAuthSessionDto (public, opaque rotating refresh)
 * - POST /api/v1/rider/auth/logout       -> 200 DeliveryActionAckDto (riderBearer only)
 *
 * Rider auth never reads or sets staff cookies; staff tokens are rejected by
 * RiderBearerGuard and rider tokens are rejected by the staff JwtAuthGuard.
 */
@ApiTags('delivery-rider-auth')
@Public()
@UseInterceptors(DeliveryContractHeadersInterceptor)
@Controller('rider/auth')
export class DeliveryRiderAuthController {
  constructor(private readonly auth: RiderAuthService) {}

  @Post('otp/request')
  @HttpCode(200)
  @Throttle({
    default: { limit: 6, ttl: 60000 },
    auth: { limit: 6, ttl: 60000 },
  })
  async requestOtp(
    @Body() dto: RiderOtpRequestDto,
    @Query('companyId') companyId?: string,
  ) {
    return this.auth.requestOtp(dto, { ...(companyId ? { companyId } : {}) });
  }

  @Post('otp/verify')
  @HttpCode(200)
  @Throttle({
    default: { limit: 10, ttl: 60000 },
    auth: { limit: 10, ttl: 60000 },
  })
  @UseInterceptors(DeliveryIdempotencyInterceptor)
  async verifyOtp(
    @Body() dto: RiderOtpVerifyDto,
    @Query('companyId') companyId?: string,
  ) {
    return this.auth.verifyOtp(dto, { ...(companyId ? { companyId } : {}) });
  }

  @Post('register')
  @HttpCode(201)
  @Throttle({ default: { limit: 10, ttl: 60000 }, auth: { limit: 10, ttl: 60000 } })
  async registerWithPassword(
    @Body() dto: RiderPasswordRegisterDto,
    @Query('companyId') companyId?: string,
  ) {
    return this.auth.registerWithPassword(dto, { ...(companyId ? { companyId } : {}) });
  }

  @Post('login')
  @HttpCode(200)
  @Throttle({ default: { limit: 15, ttl: 60000 }, auth: { limit: 15, ttl: 60000 } })
  async loginWithPassword(
    @Body() dto: RiderPasswordLoginDto,
    @Query('companyId') companyId?: string,
  ) {
    return this.auth.loginWithPassword(dto, { ...(companyId ? { companyId } : {}) });
  }

  @Post('forgot-password')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60000 }, auth: { limit: 10, ttl: 60000 } })
  async forgotPassword(
    @Body() dto: RiderForgotPasswordDto,
    @Query('companyId') companyId?: string,
  ) {
    return this.auth.forgotPassword(dto, { ...(companyId ? { companyId } : {}) });
  }

  @Get('dev/reset-token')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  async devResetToken(@Query('email') email?: string) {
    return this.auth.getDevResetToken(email);
  }

  @Post('reset-password')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60000 }, auth: { limit: 10, ttl: 60000 } })
  async resetPassword(@Body() dto: RiderResetPasswordDto) {
    return this.auth.resetPassword(dto);
  }

  @Post('refresh')
  @HttpCode(200)
  @Throttle({
    default: { limit: 30, ttl: 60000 },
    auth: { limit: 30, ttl: 60000 },
  })
  async refresh(@Body() dto: RiderRefreshDto) {
    return this.auth.refresh(dto);
  }

  @Post('logout')
  @HttpCode(200)
  @ApiBearerAuth('riderBearer')
  @UseGuards(RiderBearerGuard)
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  async logout(
    @CurrentDeliveryRider() rider: DeliveryRiderPrincipal,
    @Body() dto: RiderLogoutDto,
  ) {
    return this.auth.logout(rider, dto);
  }
}
