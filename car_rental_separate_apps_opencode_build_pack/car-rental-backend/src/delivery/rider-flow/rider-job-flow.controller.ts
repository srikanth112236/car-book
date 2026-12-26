import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../../common/decorators/auth.decorators';
import { DeliveryContractHeadersInterceptor } from '../admin/delivery-contract-headers.interceptor';
import { PageQueryDto } from '../contracts/common.dto';
import {
  RiderCallSessionDto,
  RiderChatMessageDto,
  RiderDeliverVerifyDto,
  RiderFailJobDto,
  RiderHandoverOtpResendDto,
  RiderOfferDeclineDto,
  RiderPickupVerifyDto,
  RiderRtoDto,
} from '../contracts/rider.dto';
import { DeliveryIdempotencyInterceptor } from '../idempotency/delivery-idempotency.interceptor';
import {
  CurrentDeliveryRider,
  type DeliveryRiderPrincipal,
  RiderBearerGuard,
} from '../riders/rider-bearer.guard';
import { RiderCommunicationService } from './rider-communication.service';
import { RiderJobFlowService } from './rider-job-flow.service';

/**
 * Rider offer + active job flow APIs (Chunk 5.8).
 *
 * GET  /api/v1/rider/offers
 * POST /api/v1/rider/offers/:id/accept
 * POST /api/v1/rider/offers/:id/decline
 * GET  /api/v1/rider/jobs/active
 * GET  /api/v1/rider/jobs/:id
 * POST /api/v1/rider/jobs/:id/pickup-verify
 * POST /api/v1/rider/jobs/:id/deliver-verify
 * POST /api/v1/rider/jobs/:id/fail
 * POST /api/v1/rider/jobs/:id/rto
 * GET  /api/v1/rider/jobs/:id/chat
 * POST /api/v1/rider/jobs/:id/chat
 * POST /api/v1/rider/jobs/:id/call-session
 *
 * Rider-namespace bearer only; all offer/job mutations require Idempotency-Key.
 */
@ApiTags('delivery-rider')
@ApiBearerAuth('riderBearer')
@Public()
@UseGuards(RiderBearerGuard)
@UseInterceptors(DeliveryContractHeadersInterceptor)
@Controller('rider')
export class RiderJobFlowController {
  constructor(
    private readonly flow: RiderJobFlowService,
    private readonly communication: RiderCommunicationService,
  ) {}

  @Get('offers')
  @Throttle({ default: { limit: 120, ttl: 60000 } })
  async listOffers(@CurrentDeliveryRider() rider: DeliveryRiderPrincipal) {
    return this.flow.listOffers(rider);
  }

  @Post('offers/:id/accept')
  @HttpCode(200)
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @UseInterceptors(DeliveryIdempotencyInterceptor)
  async acceptOffer(
    @CurrentDeliveryRider() rider: DeliveryRiderPrincipal,
    @Param('id') id: string,
  ) {
    return this.flow.acceptOffer(rider, id);
  }

  @Post('offers/:id/decline')
  @HttpCode(200)
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @UseInterceptors(DeliveryIdempotencyInterceptor)
  async declineOffer(
    @CurrentDeliveryRider() rider: DeliveryRiderPrincipal,
    @Param('id') id: string,
    @Body() dto: RiderOfferDeclineDto,
  ) {
    return this.flow.declineOffer(rider, id, dto);
  }

  @Get('jobs/active')
  @Throttle({ default: { limit: 120, ttl: 60000 } })
  async activeJob(@CurrentDeliveryRider() rider: DeliveryRiderPrincipal) {
    return this.flow.getActiveJob(rider);
  }

  @Get('jobs')
  @Throttle({ default: { limit: 120, ttl: 60000 } })
  async listJobs(
    @CurrentDeliveryRider() rider: DeliveryRiderPrincipal,
    @Query() query: PageQueryDto,
  ) {
    return this.flow.listJobHistory(rider, query);
  }

  @Get('jobs/:id')
  @Throttle({ default: { limit: 120, ttl: 60000 } })
  async getJob(
    @CurrentDeliveryRider() rider: DeliveryRiderPrincipal,
    @Param('id') id: string,
  ) {
    return this.flow.getJob(rider, id);
  }

  @Post('jobs/:id/pickup-verify')
  @HttpCode(200)
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @UseInterceptors(DeliveryIdempotencyInterceptor)
  async pickupVerify(
    @CurrentDeliveryRider() rider: DeliveryRiderPrincipal,
    @Param('id') id: string,
    @Body() dto: RiderPickupVerifyDto,
  ) {
    return this.flow.pickupVerify(rider, id, dto);
  }

  @Post('jobs/:id/otp/resend')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @UseInterceptors(DeliveryIdempotencyInterceptor)
  async resendOtp(
    @CurrentDeliveryRider() rider: DeliveryRiderPrincipal,
    @Param('id') id: string,
    @Body() dto: RiderHandoverOtpResendDto,
  ) {
    return this.flow.resendHandoverOtp(rider, id, dto);
  }

  @Post('jobs/:id/deliver-verify')
  @HttpCode(200)
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @UseInterceptors(DeliveryIdempotencyInterceptor)
  async deliverVerify(
    @CurrentDeliveryRider() rider: DeliveryRiderPrincipal,
    @Param('id') id: string,
    @Body() dto: RiderDeliverVerifyDto,
  ) {
    return this.flow.deliverVerify(rider, id, dto);
  }

  @Post('jobs/:id/fail')
  @HttpCode(200)
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @UseInterceptors(DeliveryIdempotencyInterceptor)
  async failJob(
    @CurrentDeliveryRider() rider: DeliveryRiderPrincipal,
    @Param('id') id: string,
    @Body() dto: RiderFailJobDto,
  ) {
    return this.flow.failJob(rider, id, dto);
  }

  @Post('jobs/:id/rto')
  @HttpCode(200)
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @UseInterceptors(DeliveryIdempotencyInterceptor)
  async submitRto(
    @CurrentDeliveryRider() rider: DeliveryRiderPrincipal,
    @Param('id') id: string,
    @Body() dto: RiderRtoDto,
  ) {
    return this.flow.submitRto(rider, id, dto);
  }

  @Get('jobs/:id/chat')
  @Throttle({ default: { limit: 120, ttl: 60000 } })
  async getJobChat(
    @CurrentDeliveryRider() rider: DeliveryRiderPrincipal,
    @Param('id') id: string,
  ) {
    return this.communication.getChatThread(rider, id);
  }

  @Post('jobs/:id/chat')
  @HttpCode(201)
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @UseInterceptors(DeliveryIdempotencyInterceptor)
  async sendJobChatMessage(
    @CurrentDeliveryRider() rider: DeliveryRiderPrincipal,
    @Param('id') id: string,
    @Body() dto: RiderChatMessageDto,
  ) {
    return this.communication.sendChatMessage(rider, id, dto);
  }

  @Post('jobs/:id/call-session')
  @HttpCode(201)
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @UseInterceptors(DeliveryIdempotencyInterceptor)
  async createJobCallSession(
    @CurrentDeliveryRider() rider: DeliveryRiderPrincipal,
    @Param('id') id: string,
    @Body() dto: RiderCallSessionDto,
  ) {
    return this.communication.createCallSession(rider, id, dto);
  }
}
