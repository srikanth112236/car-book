import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { AllowApiKey, ApiKeyGuard } from '../common/guards/api-key.guard';
import { CurrentUser, AuthUser } from '../common/decorators/current-user.decorator';
import { BookingsService } from '../bookings/bookings.service';
import { RequireFeature } from '../common/decorators/feature.decorator';

@ApiTags('external')
@AllowApiKey()
@UseGuards(ApiKeyGuard)
@RequireFeature('apiWebhooks')
@Controller('external/v1')
export class ExternalController {
  constructor(private readonly bookings: BookingsService) {}

  @Get('me')
  me(@CurrentUser() u: AuthUser) {
    return {
      companyId: u.companyId,
      role: u.role,
      scopes: u.permissions,
      keyId: u.sub,
    };
  }

  @Get('bookings')
  listBookings(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.bookings.listBookings(u, { ...q, limit: Math.min(Number(q.limit) || 20, 50) });
  }
}
