import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../../common/decorators/auth.decorators';
import { DeliveryContractHeadersInterceptor } from '../admin/delivery-contract-headers.interceptor';
import {
  RiderDocumentUploadDto,
  RiderProfileUpdateDto,
  RiderVehicleCreateDto,
  RiderVehicleUpdateDto,
} from '../contracts/rider.dto';
import { DeliveryIdempotencyInterceptor } from '../idempotency/delivery-idempotency.interceptor';
import {
  CurrentDeliveryRider,
  type DeliveryRiderPrincipal,
  RiderBearerGuard,
} from './rider-bearer.guard';
import { RiderProfileService } from './rider-profile.service';

/**
 * Rider profile / documents / vehicles onboarding API (Chunk 5.2).
 *
 * - GET/PATCH /api/v1/rider/me
 * - GET/POST      /api/v1/rider/documents   (POST requires Idempotency-Key -> 201)
 * - GET/POST      /api/v1/rider/vehicles    (POST requires Idempotency-Key -> 201)
 * - PATCH         /api/v1/rider/vehicles/:vehicleId (requires Idempotency-Key -> 200)
 *
 * Rider-namespace Bearer JWT only.
 */
@ApiTags('delivery-rider')
@ApiBearerAuth('riderBearer')
@Public()
@UseGuards(RiderBearerGuard)
@UseInterceptors(DeliveryContractHeadersInterceptor)
@Controller('rider')
export class RiderProfileController {
  constructor(private readonly profile: RiderProfileService) {}

  @Get('me')
  @Throttle({ default: { limit: 120, ttl: 60000 } })
  async getMe(@CurrentDeliveryRider() rider: DeliveryRiderPrincipal) {
    return this.profile.getMe(rider);
  }

  @Patch('me')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  async updateMe(
    @CurrentDeliveryRider() rider: DeliveryRiderPrincipal,
    @Body() dto: RiderProfileUpdateDto,
  ) {
    return this.profile.updateMe(rider, dto);
  }

  @Post('documents/upload')
  @HttpCode(201)
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 10 * 1024 * 1024 },
    }),
  )
  async uploadDocumentFile(
    @CurrentDeliveryRider() rider: DeliveryRiderPrincipal,
    @UploadedFile() file?: { originalname?: string; mimetype?: string; size?: number; buffer?: Buffer },
  ) {
    if (!file || !file.buffer) {
      throw new BadRequestException('Document file is required');
    }
    return this.profile.saveUploadedDocumentFile(rider, file);
  }

  @Post('documents')
  @HttpCode(201)
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @UseInterceptors(DeliveryIdempotencyInterceptor)
  async uploadDocument(
    @CurrentDeliveryRider() rider: DeliveryRiderPrincipal,
    @Body() dto: RiderDocumentUploadDto,
  ) {
    return this.profile.submitDocument(rider, dto);
  }

  @Get('documents')
  @Throttle({ default: { limit: 120, ttl: 60000 } })
  async listDocuments(@CurrentDeliveryRider() rider: DeliveryRiderPrincipal) {
    return this.profile.listDocuments(rider);
  }

  @Post('vehicles')
  @HttpCode(201)
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @UseInterceptors(DeliveryIdempotencyInterceptor)
  async createVehicle(
    @CurrentDeliveryRider() rider: DeliveryRiderPrincipal,
    @Body() dto: RiderVehicleCreateDto,
  ) {
    return this.profile.createVehicle(rider, dto);
  }

  @Get('vehicles')
  @Throttle({ default: { limit: 120, ttl: 60000 } })
  async listVehicles(@CurrentDeliveryRider() rider: DeliveryRiderPrincipal) {
    return this.profile.listVehicles(rider);
  }

  @Patch('vehicles/:vehicleId')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @UseInterceptors(DeliveryIdempotencyInterceptor)
  async updateVehicle(
    @CurrentDeliveryRider() rider: DeliveryRiderPrincipal,
    @Param('vehicleId') vehicleId: string,
    @Body() dto: RiderVehicleUpdateDto,
  ) {
    return this.profile.updateVehicle(rider, vehicleId, dto);
  }

  @Post('dev/kyc-approve')
  @HttpCode(200)
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  async devApproveKyc(@CurrentDeliveryRider() rider: DeliveryRiderPrincipal) {
    return this.profile.devApproveKyc(rider);
  }
}
