import { Controller, Get, UseInterceptors } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/auth.decorators';
import { DeliveryContractHeadersInterceptor } from '../admin/delivery-contract-headers.interceptor';
import { DeliveryObservabilityService } from './delivery-observability.service';

/**
 * Admin delivery observability + SLO dashboard (Chunk 7.5).
 *
 * GET /api/v1/admin/delivery/observability
 * Tenant-scoped, read-only (`settings.manage`): SLO statuses, alert rules
 * with runbook ids, telemetry summaries (dispatch/WS/push/outbox/ledger/errors),
 * recent sanitized traces for this tenant, thresholds and runbook steps.
 */
@ApiTags('delivery-admin')
@ApiBearerAuth()
@RequirePermissions('settings.manage')
@UseInterceptors(DeliveryContractHeadersInterceptor)
@Controller('admin/delivery/observability')
export class DeliveryObservabilityController {
  constructor(private readonly observability: DeliveryObservabilityService) {}

  @Get()
  getDashboard(@CurrentUser() user: AuthUser) {
    return this.observability.getDashboard(user);
  }
}
