import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  Post,
  Query,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/auth.decorators';
import { DELIVERY_IDEMPOTENCY_KEY_PATTERN } from '../contracts/contract-headers';
import {
  AdminListQueryDto,
  DeliveryCandidatesQueryDto,
  ReassignJobDto,
  RedispatchJobDto,
} from '../contracts/admin.dto';
import { DeliveryContractHeadersInterceptor } from '../admin/delivery-contract-headers.interceptor';
import { DeliveryIdempotencyInterceptor } from '../idempotency/delivery-idempotency.interceptor';
import { DeliveryDispatchOpsService } from './delivery-dispatch-ops.service';

const IDEMPOTENCY_RE = new RegExp(DELIVERY_IDEMPOTENCY_KEY_PATTERN);

/**
 * Delivery dispatch ops / support hooks (Chunk 3.7).
 *
 * Implements manifest routes:
 *   GET  /admin/delivery/ops/live                  (live ops board, Chunk 7.1)
 *   GET  /admin/delivery/jobs
 *   GET  /admin/delivery/jobs/:id
 *   POST /admin/delivery/jobs/:id/reassign        (Idempotency-Key required)
 *   GET  /admin/delivery/jobs/:id/candidates      (candidate preview/control)
 *   POST /admin/delivery/jobs/:id/redispatch      (Idempotency-Key required)
 */
@ApiTags('delivery-admin')
@ApiBearerAuth()
@RequirePermissions('settings.manage')
@UseInterceptors(DeliveryContractHeadersInterceptor)
@Controller('admin/delivery')
export class DeliveryDispatchOpsController {
  constructor(private readonly ops: DeliveryDispatchOpsService) {}

  private requireIdempotencyKey(key?: string): string {
    const value = String(key || '').trim();
    if (!value || !IDEMPOTENCY_RE.test(value)) {
      throw new BadRequestException(
        'Idempotency-Key header is required on dispatch mutations (8-128 chars: letters, digits, . _ : -)',
      );
    }
    return value;
  }

  @Get('ops/live')
  opsLive(@CurrentUser() user: AuthUser) {
    return this.ops.opsLive(user);
  }

  @Get('jobs')
  listJobs(@CurrentUser() user: AuthUser, @Query() query: AdminListQueryDto) {
    return this.ops.listJobs(user, query);
  }

  @Get('jobs/:id')
  getJob(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.ops.getJobDetail(user, id);
  }

  @Post('jobs/:id/reassign')
  @HttpCode(200)
  @UseInterceptors(DeliveryIdempotencyInterceptor)
  reassign(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: ReassignJobDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    this.requireIdempotencyKey(idempotencyKey);
    return this.ops.reassignJob(user, id, dto);
  }

  @Get('jobs/:id/candidates')
  candidates(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Query() query: DeliveryCandidatesQueryDto,
  ) {
    return this.ops.previewCandidates(user, id, query);
  }

  @Post('jobs/:id/redispatch')
  @HttpCode(200)
  @UseInterceptors(DeliveryIdempotencyInterceptor)
  redispatch(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: RedispatchJobDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    this.requireIdempotencyKey(idempotencyKey);
    return this.ops.redispatchJob(user, id, dto);
  }
}
