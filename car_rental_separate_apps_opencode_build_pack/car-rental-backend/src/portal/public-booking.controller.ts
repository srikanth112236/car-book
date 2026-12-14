import { Body, Controller, Get, Param, Post, Query, Req } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../common/decorators/auth.decorators';
import { TurnstileService } from '../common/security/turnstile.service';
import { PublicBookingService } from './public-booking.service';
import {
  CreateGuestSupportTicketDto,
  CreatePublicBookingDto,
  RecoverPublicBookingDto,
  RequestGuestRefundDto,
  RetryPublicPaymentDto,
  VerifyPublicPaymentDto,
} from './dto/public-booking.dto';

@ApiTags('public-booking')
@Controller('public/booking')
export class PublicBookingController {
  constructor(
    private readonly publicBooking: PublicBookingService,
    private readonly turnstile: TurnstileService,
  ) {}

  @Public()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get('availability')
  availability(
    @Query('companyId') companyId?: string,
    @Query('branchId') branchId?: string,
    @Query('assetClass') assetClass?: string,
    @Query('withDriver') withDriver?: string,
  ) {
    return this.publicBooking.availability({
      companyId,
      branchId,
      assetClass,
      withDriver: withDriver === 'true',
    });
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post()
  async create(@Body() body: CreatePublicBookingDto, @Req() req: any) {
    await this.turnstile.verify(body['cf-turnstile-response'], 'booking', req?.ip);
    return this.publicBooking.create(body);
  }

  @Public()
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('payment/verify')
  verifyPayment(@Body() body: VerifyPublicPaymentDto) {
    return this.publicBooking.verifyPayment(body);
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('recover')
  recover(@Body() body: RecoverPublicBookingDto) {
    return this.publicBooking.recover(body);
  }

  @Public()
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('payment/retry')
  retryPayment(@Body() body: RetryPublicPaymentDto) {
    return this.publicBooking.retryPayment(body?.token);
  }

  @Public()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get(':id/receipt')
  receipt(@Param('id') id: string, @Query('token') token: string) {
    return this.publicBooking.receipt({ id, token });
  }

  @Public()
  @Throttle({ default: { limit: 45, ttl: 60_000 } })
  @Get('support')
  guestSupportTickets(@Query('token') token: string) {
    return this.publicBooking.guestSupportTickets(token);
  }

  @Public()
  @Throttle({ default: { limit: 15, ttl: 60_000 } })
  @Post('support')
  createGuestSupportTicket(@Body() body: CreateGuestSupportTicketDto) {
    return this.publicBooking.createGuestSupportTicket(body?.token, body || {});
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('refund')
  requestGuestRefund(@Body() body: RequestGuestRefundDto) {
    return this.publicBooking.requestGuestRefund(body?.token, body || {});
  }

  @Public()
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Get(':id/tracking')
  tracking(@Param('id') id: string, @Query('token') token: string) {
    return this.publicBooking.tracking({ id, token });
  }

  @Public()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get(':id')
  status(@Param('id') id: string, @Query('token') token: string) {
    return this.publicBooking.status({ id, token });
  }
}
