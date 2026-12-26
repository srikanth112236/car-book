import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../../common/decorators/auth.decorators';
import { DeliveryContractHeadersInterceptor } from '../admin/delivery-contract-headers.interceptor';
import { PageQueryDto } from '../contracts/common.dto';
import {
  DeliveryBookRequestDto,
  DeliveryCustomerBookingDto,
  DeliveryCustomerBookingListDto,
  DeliveryCustomerProfileDto,
} from '../contracts/delivery.dto';
import { DeliveryIdempotencyInterceptor } from '../idempotency/delivery-idempotency.interceptor';
import { CustomerPortalGuard } from './customer-portal.guard';
import { DeliveryCustomerService, type DeliveryCustomerPrincipal } from './delivery-customer.service';

/**
 * Authenticated customer delivery booking APIs (Phase 2 login-to-book).
 *
 * - GET  /api/v1/portal/marketplace/delivery/me
 * - POST /api/v1/portal/marketplace/delivery/book          (Idempotency-Key required, 201)
 * - GET  /api/v1/portal/marketplace/delivery/bookings      (own bookings, paginated)
 * - GET  /api/v1/portal/marketplace/delivery/bookings/:id  (own booking detail, 404 otherwise)
 *
 * Guarded by CustomerPortalGuard (customer-namespace bearer only, tenant and
 * lifecycle re-validated, CRM customer link required). @Public bypasses the
 * staff JwtAuthGuard only; the customer guard runs for every route here.
 */
@ApiTags('delivery-customer')
@ApiBearerAuth('customerBearer')
@Public()
@UseGuards(CustomerPortalGuard)
@UseInterceptors(DeliveryContractHeadersInterceptor)
@Controller('portal/marketplace/delivery')
export class DeliveryCustomerController {
  constructor(private readonly customerBookings: DeliveryCustomerService) {}

  private principal(req: any): DeliveryCustomerPrincipal {
    const customer = req?.portalCustomer ?? {};
    return {
      userId: String(req?.user?.sub ?? ''),
      customerId: String(customer.customerId ?? req?.user?.customerId ?? ''),
      companyId: String(customer.companyId ?? req?.user?.companyId ?? ''),
    };
  }

  @Get('me')
  @Throttle({ default: { limit: 120, ttl: 60000 } })
  me(@Req() req: any): DeliveryCustomerProfileDto {
    const customer = req.portalCustomer ?? {};
    return {
      customerId: String(customer.customerId ?? ''),
      name: String(customer.name ?? 'Customer'),
      ...(customer.email ? { email: String(customer.email) } : {}),
      phone: String(customer.phone ?? ''),
      companyId: String(customer.companyId ?? ''),
    };
  }

  @Post('book')
  @HttpCode(201)
  @Throttle({ default: { limit: 20, ttl: 60000 }, auth: { limit: 20, ttl: 60000 } })
  @UseInterceptors(DeliveryIdempotencyInterceptor)
  book(
    @Req() req: any,
    @Body() dto: DeliveryBookRequestDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.customerBookings.book(this.principal(req), dto, idempotencyKey);
  }

  @Get('bookings')
  @Throttle({ default: { limit: 120, ttl: 60000 } })
  list(@Req() req: any, @Query() query: PageQueryDto): Promise<DeliveryCustomerBookingListDto> {
    return this.customerBookings.list(this.principal(req), query);
  }

  @Get('bookings/:id')
  @Throttle({ default: { limit: 120, ttl: 60000 } })
  detail(@Req() req: any, @Param('id') id: string): Promise<DeliveryCustomerBookingDto> {
    return this.customerBookings.detail(this.principal(req), id);
  }
}
