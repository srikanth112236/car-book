import { Controller, Get, Query, UseInterceptors } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/auth.decorators';
import { DeliveryContractHeadersInterceptor } from '../admin/delivery-contract-headers.interceptor';
import { AdminListQueryDto } from '../contracts/admin.dto';
import { DeliverySellerService } from './delivery-seller.service';

/**
 * Seller delivery jobs (Chunk 7.3 security scope).
 *
 * GET /api/v1/seller/delivery/jobs
 * Staff bearer JWT + `marketplace.listings.view`; the service resolves the
 * seller strictly inside the active workspace and returns only that seller's
 * (or tenant seller's own) job summaries.
 */
@ApiTags('delivery-seller')
@ApiBearerAuth()
@RequirePermissions('marketplace.listings.view')
@UseInterceptors(DeliveryContractHeadersInterceptor)
@Controller('seller/delivery')
export class DeliverySellerController {
  constructor(private readonly seller: DeliverySellerService) {}

  @Get('jobs')
  listJobs(@CurrentUser() user: AuthUser, @Query() query: AdminListQueryDto) {
    return this.seller.listJobs(user, query);
  }
}
