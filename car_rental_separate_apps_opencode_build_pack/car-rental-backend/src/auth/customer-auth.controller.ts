import { IsOptional, IsString } from 'class-validator';
import { Body, Controller, Get, HttpCode, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../common/decorators/auth.decorators';
import {
  CustomerDevVerificationDto,
  CustomerRegisterAckDto,
  CustomerRegisterDto,
  CustomerResendVerificationDto,
} from '../delivery/contracts/delivery.dto';
import { CustomerAuthService } from './customer-auth.service';

/**
 * Customer-portal self-signup endpoints (Phase 2 login-to-book).
 *
 * - POST /api/v1/portal/auth/register            public, strict throttle
 * - POST /api/v1/portal/auth/resend-verification public, strict throttle
 * - GET  /api/v1/portal/auth/dev/verification    dev/test-only outbox reader (404 in production)
 *
 * Email verification itself reuses POST /api/v1/auth/verify-email; customer
 * sign-in reuses POST /api/v1/auth/login with role=CUSTOMER.
 */
class CustomerOtpCheckDto {
  @IsOptional()
  @IsString()
  phone?: string;

  @IsOptional()
  @IsString()
  companyId?: string;
}

class CustomerOtpRequestDto {
  @IsOptional()
  @IsString()
  phone?: string;

  @IsOptional()
  @IsString()
  companyId?: string;
}

class CustomerOtpVerifyDto {
  @IsOptional()
  @IsString()
  phone?: string;

  @IsOptional()
  @IsString()
  otp?: string;

  @IsOptional()
  @IsString()
  companyId?: string;
}

@ApiTags('delivery-customer')
@Public()
@Controller('portal/auth')
export class CustomerAuthController {
  constructor(private readonly customerAuth: CustomerAuthService) {}

  @Post('register')
  @HttpCode(201)
  @Throttle({ default: { limit: 10, ttl: 60000 }, auth: { limit: 10, ttl: 60000 } })
  register(@Body() dto: CustomerRegisterDto): Promise<CustomerRegisterAckDto> {
    return this.customerAuth.register(dto);
  }

  @Post('resend-verification')
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 60000 }, auth: { limit: 5, ttl: 60000 } })
  resendVerification(@Body() dto: CustomerResendVerificationDto): Promise<CustomerRegisterAckDto> {
    return this.customerAuth.resendVerification(dto);
  }

  @Get('dev/verification')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  devVerification(@Query('email') email?: string): Promise<CustomerDevVerificationDto> {
    return this.customerAuth.getDevVerification(email);
  }

  @Post('otp/check')
  @HttpCode(200)
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  checkOtpPhone(@Body() body: CustomerOtpCheckDto) {
    return this.customerAuth.checkPhoneRegistered(body?.phone ?? '', body?.companyId);
  }

  @Post('otp/request')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60000 }, auth: { limit: 10, ttl: 60000 } })
  requestOtp(@Body() body: CustomerOtpRequestDto) {
    return this.customerAuth.requestPhoneOtp(body?.phone ?? '', body?.companyId);
  }

  @Post('otp/verify')
  @HttpCode(200)
  @Throttle({ default: { limit: 15, ttl: 60000 }, auth: { limit: 15, ttl: 60000 } })
  verifyOtp(@Body() body: CustomerOtpVerifyDto) {
    return this.customerAuth.verifyPhoneOtp(body?.phone ?? '', body?.otp ?? '', body?.companyId);
  }
}
