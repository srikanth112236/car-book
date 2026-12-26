import {
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../../common/decorators/auth.decorators';
import { RIDES_FEATURE_FLAGS } from '../contracts/ride-domain';
import { RidePassSubscribeRequestDto } from '../contracts/ride.dto';
import { RideContractHeadersInterceptor } from '../contracts/ride-contract-headers.interceptor';
import { RideIdempotencyInterceptor } from '../idempotency/ride-idempotency.interceptor';
import { RequireRideFlag, RidesFeatureGuard } from '../security/rides-feature-flags';
import {
  CurrentRideCustomer,
  RideCustomerBearerGuard,
  type RideCustomerPrincipal,
} from '../security/ride-customer-auth';
import { RidePassService } from './ride-pass.service';

/**
 * Local Rides customer Kwiqdo Pass endpoints (Phase 6.1).
 *
 * GET  /api/v1/portal/pass           - status, plan config, IST-month usage/entitlements, pending order
 * GET  /api/v1/portal/pass/receipts  - deterministic receipts from verified payments
 * POST /api/v1/portal/pass/subscribe - purchase/renew (plan monthly|trial) via gateway (RIDES_PASS_ENABLED, idempotent 201)
 * POST /api/v1/portal/pass/cancel    - cancel auto-renew at period end (idempotent 200)
 * GET  /api/v1/portal/pass/autopay          - P1.5 UPI autopay status (mandate, retry/grace, charges)
 * POST /api/v1/portal/pass/autopay/start    - P1.5 start autopay mandate (RIDES_PASS_AUTOPAY_ENABLED, idempotent 201)
 * POST /api/v1/portal/pass/autopay/cancel   - P1.5 cancel autopay at period end (idempotent 200)
 *
 * Customer bearer only; tenant/customer scoped from JWT principal.
 */
@ApiTags('rides-pass')
@ApiBearerAuth('customerBearer')
@Public()
@RequireRideFlag(RIDES_FEATURE_FLAGS.ridesEnabled)
@UseGuards(RidesFeatureGuard, RideCustomerBearerGuard)
@UseInterceptors(RideContractHeadersInterceptor)
@Throttle({ default: { limit: 240, ttl: 60000 } })
@Controller('portal/pass')
export class RidePassController {
  constructor(private readonly passService: RidePassService) {}

  @Get()
  get(@CurrentRideCustomer() customer: RideCustomerPrincipal) {
    return this.passService.getStatus(customer);
  }

  @Get('receipts')
  receipts(@CurrentRideCustomer() customer: RideCustomerPrincipal) {
    return this.passService.listReceipts(customer);
  }

  @Post('subscribe')
  @HttpCode(201)
  @RequireRideFlag(RIDES_FEATURE_FLAGS.pass)
  @UseInterceptors(RideIdempotencyInterceptor)
  subscribe(
    @CurrentRideCustomer() customer: RideCustomerPrincipal,
    @Body() dto: RidePassSubscribeRequestDto,
  ) {
    return this.passService.subscribe(customer, dto);
  }

  @Post('cancel')
  @HttpCode(200)
  @UseInterceptors(RideIdempotencyInterceptor)
  cancel(@CurrentRideCustomer() customer: RideCustomerPrincipal) {
    return this.passService.cancel(customer);
  }

  /** P1.5: UPI autopay mandate status, verified charge history and disclosure. */
  @Get('autopay')
  autopayStatus(@CurrentRideCustomer() customer: RideCustomerPrincipal) {
    return this.passService.getAutopayStatus(customer);
  }

  /** P1.5: create a pending autopay mandate (activates only on verified webhook). */
  @Post('autopay/start')
  @HttpCode(201)
  @RequireRideFlag(RIDES_FEATURE_FLAGS.passAutopay)
  @UseInterceptors(RideIdempotencyInterceptor)
  autopayStart(@CurrentRideCustomer() customer: RideCustomerPrincipal) {
    return this.passService.startAutopay(customer);
  }

  /** P1.5: cancel autopay; benefits continue until period end, no further charges. */
  @Post('autopay/cancel')
  @HttpCode(200)
  @UseInterceptors(RideIdempotencyInterceptor)
  autopayCancel(@CurrentRideCustomer() customer: RideCustomerPrincipal) {
    return this.passService.cancelAutopay(customer);
  }
}
