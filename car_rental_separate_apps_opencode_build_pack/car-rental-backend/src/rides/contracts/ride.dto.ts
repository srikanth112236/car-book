import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsDefined,
  IsIn,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  RideActionAckDto,
  RideDriverSnapshotDto,
  RideDynamicQrDto,
  RideFareBreakdownDto,
  RideGeoPointDto,
  RIDE_OTP_PATTERN,
} from './common.dto';
import {
  RIDE_PAYMENT_MODES,
  RIDE_PAYMENT_STATUSES,
  RIDE_PAYOUT_SPEEDS,
  RIDE_STATUSES,
  RIDE_VEHICLE_CLASSES,
} from './ride-domain';

// ---------------------------------------------------------------------------
// Serviceability
// ---------------------------------------------------------------------------

export class RideServiceabilityRequestDto {
  @ApiProperty({ type: RideGeoPointDto })
  @IsDefined() @ValidateNested() @Type(() => RideGeoPointDto) pickup: RideGeoPointDto;

  @ApiProperty({ type: RideGeoPointDto })
  @IsDefined() @ValidateNested() @Type(() => RideGeoPointDto) drop: RideGeoPointDto;

  @ApiPropertyOptional({ enum: [...RIDE_VEHICLE_CLASSES] })
  @IsOptional() @IsString() @IsIn([...RIDE_VEHICLE_CLASSES]) vehicleClass?: string;
}

export class RideServiceabilityResponseDto {
  @ApiProperty() @IsBoolean() serviceable: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() zoneId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() reasonCode?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() @Min(0) distanceKm?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() @Min(0) durationMin?: number;
  @ApiProperty({ enum: ['road', 'haversine_approx', 'routing-unavailable', 'not-evaluated'] })
  @IsString() @IsIn(['road', 'haversine_approx', 'routing-unavailable', 'not-evaluated']) distanceSource: string;
  @ApiProperty() @IsBoolean() approximate: boolean;
  @ApiPropertyOptional({ enum: ['INR'] }) @IsOptional() @IsString() @IsIn(['INR']) currency?: string;
  @ApiProperty({ enum: [...RIDE_VEHICLE_CLASSES], isArray: true })
  @IsArray() @IsIn([...RIDE_VEHICLE_CLASSES], { each: true }) enabledVehicleClasses: string[];
  @ApiPropertyOptional({ type: [Object] })
  @IsOptional() @IsArray() classes?: Record<string, any>[];
}

// ---------------------------------------------------------------------------
// Quote
// ---------------------------------------------------------------------------

export class RideQuoteRequestDto {
  @ApiProperty({ type: RideGeoPointDto })
  @IsDefined() @ValidateNested() @Type(() => RideGeoPointDto) pickup: RideGeoPointDto;

  @ApiProperty({ type: RideGeoPointDto })
  @IsDefined() @ValidateNested() @Type(() => RideGeoPointDto) drop: RideGeoPointDto;

  @ApiProperty({ enum: [...RIDE_VEHICLE_CLASSES] })
  @IsString() @IsIn([...RIDE_VEHICLE_CLASSES]) vehicleClass: string;

  @ApiPropertyOptional({ enum: [...RIDE_PAYMENT_MODES] })
  @IsOptional() @IsString() @IsIn([...RIDE_PAYMENT_MODES]) paymentMode?: string;

  @ApiPropertyOptional() @IsOptional() @IsDateString() pickupAt?: string;
}

export class RideQuoteResponseDto {
  @ApiProperty() @IsString() quoteId: string;
  @ApiProperty() @IsString() @Length(16, 4096) quoteToken: string;
  @ApiProperty() @IsDateString() expiresAt: string;
  @ApiProperty() @IsString() zoneId: string;
  @ApiProperty({ enum: [...RIDE_VEHICLE_CLASSES] })
  @IsString() @IsIn([...RIDE_VEHICLE_CLASSES]) vehicleClass: string;
  @ApiProperty() @Type(() => Number) @IsNumber() @Min(0) distanceKm: number;
  @ApiProperty() @Type(() => Number) @IsNumber() @Min(0) durationMin: number;
  @ApiProperty() @IsBoolean() approximate: boolean;
  @ApiProperty({ type: RideFareBreakdownDto })
  @IsDefined() @ValidateNested() @Type(() => RideFareBreakdownDto) fare: RideFareBreakdownDto;
  @ApiProperty() @IsString() rateCardId: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(1) rateCardVersion: number;
  @ApiProperty() @IsBoolean() passApplied: boolean;
  @ApiProperty({ enum: [...RIDE_PAYMENT_MODES], isArray: true })
  @IsArray() @IsIn([...RIDE_PAYMENT_MODES], { each: true }) allowedPaymentModes: string[];
  @ApiPropertyOptional() @IsOptional() @IsObject() cancellationPolicy?: Record<string, any>;
  @ApiPropertyOptional() @IsOptional() @IsString() contractVersion?: string;
}

// ---------------------------------------------------------------------------
// Ride create / ride view
// ---------------------------------------------------------------------------

export class RideCreateRequestDto {
  @ApiProperty({ minLength: 16, maxLength: 4096 })
  @IsString() @Length(16, 4096) quoteToken: string;

  @ApiPropertyOptional({ enum: [...RIDE_PAYMENT_MODES] })
  @IsOptional() @IsString() @IsIn([...RIDE_PAYMENT_MODES]) paymentMode?: string;

  @ApiPropertyOptional({ maxLength: 200 })
  @IsOptional() @IsString() @MaxLength(200) pickupNote?: string;

  @ApiPropertyOptional({ maxLength: 200 })
  @IsOptional() @IsString() @MaxLength(200) dropNote?: string;
}

export class RideWaitingMeterDto {
  @ApiProperty({ enum: ['running', 'stopped', 'unverified'] })
  @IsString() @IsIn(['running', 'stopped', 'unverified']) status: string;
  @ApiProperty() @IsBoolean() running: boolean;
  @ApiProperty() @IsBoolean() arrivalVerified: boolean;
  @ApiPropertyOptional() @IsOptional() @IsDateString() arrivedAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() endedAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() computedAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() graceEndsAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() timerStartedAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() stoppedAt?: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) waitedSeconds: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) waitedMinutes: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) freeMinutes: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) billableMinutes: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) perMinutePaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) billablePaise: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) source?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) reason?: string;
  @ApiPropertyOptional({ type: Object, description: 'Sanitized geofence/GPS arrival evidence' })
  @IsOptional() @IsObject() evidence?: Record<string, any>;
}

export class RidePickupCompensationDto {
  @ApiProperty() @IsBoolean() verified: boolean;
  @ApiPropertyOptional() @IsOptional() @IsDateString() capturedAt?: string;
  @ApiProperty() @Type(() => Number) @IsNumber() @Min(0) pickupRoadKm: number;
  @ApiProperty() @Type(() => Number) @IsNumber() @Min(0) freePickupKm: number;
  @ApiProperty() @Type(() => Number) @IsNumber() @Min(0) chargeableKm: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) perKmPaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) compensationPaise: number;
  @ApiProperty({ enum: ['INR'] }) @IsString() @IsIn(['INR']) currency: string;
  @ApiProperty() @IsString() @MaxLength(120) source: string;
  @ApiProperty() @IsBoolean() approximate: boolean;
  @ApiProperty() @IsBoolean() zoneFallbackAllowed: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) reason?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) basis?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) provider?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() @Min(0) straightLineKm?: number;
  @ApiPropertyOptional() @IsOptional() @IsObject() baseline?: Record<string, any>;
  @ApiPropertyOptional() @IsOptional() @IsObject() pickup?: Record<string, any>;
}

export class RideFareLineItemDto {
  @ApiProperty() @IsString() @MaxLength(64) code: string;
  @ApiProperty() @IsString() @MaxLength(160) label: string;
  @ApiProperty({ enum: ['fare', 'fee', 'tax', 'pass_through'] })
  @IsString() @IsIn(['fare', 'fee', 'tax', 'pass_through']) kind: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) amountPaise: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() @Min(0) quantity?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) unitPaise?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() verified?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) basis?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) reason?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) note?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() waived?: boolean;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) listPaise?: number;
}

export class RideDto {
  @ApiProperty() @IsString() rideId: string;
  @ApiPropertyOptional() @IsOptional() @IsString() companyId?: string;
  @ApiProperty({ enum: [...RIDE_STATUSES] })
  @IsString() @IsIn([...RIDE_STATUSES]) status: string;
  @ApiProperty({ enum: [...RIDE_VEHICLE_CLASSES] })
  @IsString() @IsIn([...RIDE_VEHICLE_CLASSES]) vehicleClass: string;
  @ApiPropertyOptional() @IsOptional() @IsString() zoneId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() quoteId?: string;
  @ApiPropertyOptional({ type: RideGeoPointDto })
  @IsOptional() @ValidateNested() @Type(() => RideGeoPointDto) pickup?: RideGeoPointDto;
  @ApiPropertyOptional({ type: RideGeoPointDto })
  @IsOptional() @ValidateNested() @Type(() => RideGeoPointDto) drop?: RideGeoPointDto;
  @ApiProperty({ type: RideFareBreakdownDto })
  @IsDefined() @ValidateNested() @Type(() => RideFareBreakdownDto) fare: RideFareBreakdownDto;
  @ApiPropertyOptional({ type: [RideFareLineItemDto], description: 'Transparent itemized fare lines including verified waiting and dead-mile pickup compensation' })
  @IsOptional() @IsArray() @ArrayMaxSize(30) @ValidateNested({ each: true }) @Type(() => RideFareLineItemDto)
  lineItems?: RideFareLineItemDto[];
  @ApiPropertyOptional({ type: RideWaitingMeterDto, description: 'Live/stopped geofence-verified waiting meter' })
  @IsOptional() @ValidateNested() @Type(() => RideWaitingMeterDto) waiting?: RideWaitingMeterDto;
  @ApiPropertyOptional({ type: RidePickupCompensationDto, description: 'Sanitized dead-mile pickup evidence and compensation' })
  @IsOptional() @ValidateNested() @Type(() => RidePickupCompensationDto) pickupCompensation?: RidePickupCompensationDto;
  @ApiPropertyOptional({ type: Object, description: 'Trip charge finalization summary (waiting + pickup compensation applied/locked)' })
  @IsOptional() @IsObject() fareFinalization?: Record<string, any>;
  @ApiPropertyOptional({
    description: 'Exact server-locked customer fare from the immutable ride fare snapshot (integer paise).',
  })
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) lockedFarePaise?: number;
  @ApiPropertyOptional({
    description: 'Customer warning against paying any driver personal QR/UPI; pay only the locked app amount.',
    maxLength: 500,
  })
  @IsOptional() @IsString() @MaxLength(500) personalQrWarning?: string;
  @ApiPropertyOptional({ enum: [...RIDE_PAYMENT_MODES] })
  @IsOptional() @IsString() @IsIn([...RIDE_PAYMENT_MODES]) paymentMode?: string;
  @ApiPropertyOptional({ enum: [...RIDE_PAYMENT_STATUSES] })
  @IsOptional() @IsString() @IsIn([...RIDE_PAYMENT_STATUSES]) paymentStatus?: string;
  @ApiPropertyOptional({ enum: ['end_of_ride', 'prepaid'] })
  @IsOptional() @IsString() @IsIn(['end_of_ride', 'prepaid']) paymentStage?: string;
  @ApiPropertyOptional({ enum: ['active', 'expired', 'paid', 'replaced'] })
  @IsOptional() @IsString() @IsIn(['active', 'expired', 'paid', 'replaced']) qrStatus?: string;
  @ApiPropertyOptional({ type: RideDynamicQrDto })
  @IsOptional() @ValidateNested() @Type(() => RideDynamicQrDto) qr?: RideDynamicQrDto;
  @ApiPropertyOptional({ type: RideDriverSnapshotDto })
  @IsOptional() @ValidateNested() @Type(() => RideDriverSnapshotDto) driver?: RideDriverSnapshotDto;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() @Min(0) distanceKm?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() @Min(0) durationMin?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() @Min(0) etaMin?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() approximate?: boolean;
  @ApiPropertyOptional({ description: 'Returned to customer only while pickup handover is pending' })
  @IsOptional() @IsString() @Matches(RIDE_OTP_PATTERN) pickupOtp?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() createdAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() assignedAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() arrivedPickupAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() startedAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() arrivedDropAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() completedAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() cancelledAt?: string;
  @ApiPropertyOptional({ minimum: 1, maximum: 5, description: 'Customer rating after ride completion (Phase 6.5)' })
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(5) rating?: number;
  @ApiPropertyOptional() @IsOptional() @IsDateString() ratedAt?: string;
  @ApiPropertyOptional({ maxLength: 500 }) @IsOptional() @IsString() @MaxLength(500) ratingComment?: string;
  @ApiPropertyOptional({ type: [String], description: 'Normalized rating tags' })
  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsString({ each: true }) ratingTags?: string[];
}

// ---------------------------------------------------------------------------
// Cancel / rate / dispute / share
// ---------------------------------------------------------------------------

export class RideCancelRequestDto {
  @ApiProperty({ maxLength: 64 }) @IsString() @MaxLength(64) reasonCode: string;
  @ApiPropertyOptional({ maxLength: 500 }) @IsOptional() @IsString() @MaxLength(500) note?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() @Min(-90) @Max(90) lat?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() @Min(-180) @Max(180) lng?: number;
}

export class RideCancellationResultDto {
  @ApiProperty({ type: RideDto })
  @IsDefined() @ValidateNested() @Type(() => RideDto) ride: RideDto;
  @ApiProperty({ enum: ['customer', 'driver', 'ops', 'system'] })
  @IsString() @IsIn(['customer', 'driver', 'ops', 'system']) cancelledBy: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) feePaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) refundDuePaise: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) driverCompensationPaise?: number;
  @ApiPropertyOptional() @IsOptional() @IsObject() policySnapshot?: Record<string, any>;
  @ApiPropertyOptional() @IsOptional() @IsObject() chargeBreakdown?: Record<string, any>;
  @ApiPropertyOptional() @IsOptional() @IsObject() evidenceSnapshot?: Record<string, any>;
  @ApiPropertyOptional() @IsOptional() @IsObject() refund?: Record<string, any>;
  @ApiPropertyOptional({
    description: 'Driver penalty created for a post-accept cancel or confirmed driver no-show (Phase 6.3)',
  })
  @IsOptional() @IsObject() driverPenalty?: Record<string, any>;
}



export class RideRateRequestDto {
  @ApiProperty({ minimum: 1, maximum: 5 })
  @Type(() => Number) @IsInt() @Min(1) @Max(5) rating: number;
  @ApiPropertyOptional({ type: [String] })
  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsString({ each: true }) tags?: string[];
  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional() @IsString() @MaxLength(500) comment?: string;
}

// ---------------------------------------------------------------------------
// Phase 6.5 safety: masked chat/call, SOS, preferences
// ---------------------------------------------------------------------------

export class RideChatMessageRequestDto {
  @ApiProperty({ minLength: 1, maxLength: 1000 })
  @IsString() @Length(1, 1000) text: string;
  @ApiPropertyOptional({ maxLength: 80 })
  @IsOptional() @IsString() @MaxLength(80) quickReply?: string;
}

export class RideChatMessageDto {
  @ApiProperty() @IsString() messageId: string;
  @ApiProperty() @IsString() rideId: string;
  @ApiProperty({ enum: ['customer', 'rider', 'support', 'system'] })
  @IsString() @IsIn(['customer', 'rider', 'support', 'system']) senderRole: string;
  @ApiProperty({ maxLength: 1000 }) @IsString() @MaxLength(1000) text: string;
  @ApiPropertyOptional({ maxLength: 80 }) @IsOptional() @IsString() @MaxLength(80) quickReply?: string;
  @ApiProperty() @IsDateString() createdAt: string;
}

export class RideChatThreadDto {
  @ApiProperty({ type: [RideChatMessageDto] })
  @IsArray() @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => RideChatMessageDto)
  messages: RideChatMessageDto[];
}

export class RideCallSessionRequestDto {
  @ApiPropertyOptional({ enum: ['pickup', 'drop', 'support'], default: 'pickup' })
  @IsOptional() @IsString() @IsIn(['pickup', 'drop', 'support']) purpose?: string;
}

export class RideCallSessionDto {
  @ApiProperty() @IsString() callSessionId: string;
  @ApiProperty() @IsString() rideId: string;
  @ApiProperty({ enum: ['customer', 'rider'] })
  @IsString() @IsIn(['customer', 'rider']) actorRole: string;
  @ApiProperty({ enum: ['pickup', 'drop', 'support'] })
  @IsString() @IsIn(['pickup', 'drop', 'support']) purpose: string;
  @ApiProperty({ maxLength: 40 }) @IsString() @MaxLength(40) maskedNumber: string;
  @ApiProperty({ maxLength: 80 }) @IsString() @MaxLength(80) provider: string;
  @ApiProperty() @IsBoolean() devMode: boolean;
  @ApiProperty() @IsBoolean() live: boolean;
  @ApiProperty({ maxLength: 300 }) @IsString() @MaxLength(300) disclosure: string;
  @ApiProperty() @IsDateString() expiresAt: string;
  @ApiProperty() @IsDateString() createdAt: string;
}

export class RideSosRequestDto {
  @ApiPropertyOptional({ minimum: -90, maximum: 90 })
  @IsOptional() @Type(() => Number) @IsNumber() @Min(-90) @Max(90) lat?: number;
  @ApiPropertyOptional({ minimum: -180, maximum: 180 })
  @IsOptional() @Type(() => Number) @IsNumber() @Min(-180) @Max(180) lng?: number;
  @ApiPropertyOptional({ minimum: 0, maximum: 5000 })
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(5000) accuracyM?: number;
  @ApiPropertyOptional() @IsOptional() @IsDateString() capturedAt?: string;
  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

export class RideSafetyEventDto {
  @ApiProperty() @IsString() eventId: string;
  @ApiProperty() @IsString() rideId: string;
  @ApiProperty({ enum: ['sos'] }) @IsString() @IsIn(['sos']) type: string;
  @ApiProperty({ enum: ['open', 'acknowledged', 'resolved'] })
  @IsString() @IsIn(['open', 'acknowledged', 'resolved']) status: string;
  @ApiProperty() @IsString() priority: string;
  @ApiProperty({ enum: ['customer', 'rider', 'ops', 'system'] })
  @IsString() @IsIn(['customer', 'rider', 'ops', 'system']) actorRole: string;
  @ApiPropertyOptional() @IsOptional() @IsString() rideStatus?: string;
  @ApiProperty({ type: Object, description: 'Honest SOS location snapshot (reported/server/unavailable flags)' })
  @IsObject() locationSnapshot: Record<string, any>;
  @ApiPropertyOptional({ maxLength: 500 }) @IsOptional() @IsString() @MaxLength(500) note?: string;
  @ApiPropertyOptional({ maxLength: 500 }) @IsOptional() @IsString() @MaxLength(500) resolutionNote?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() createdAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() acknowledgedAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() acknowledgedBy?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() resolvedAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() resolvedBy?: string;
  @ApiPropertyOptional({ maxLength: 300 }) @IsOptional() @IsString() @MaxLength(300) message?: string;
}

export class RidePreferencesDto {
  @ApiProperty() @IsBoolean() quietRide: boolean;
  @ApiProperty() @IsBoolean() acPreferred: boolean;
  @ApiProperty() @IsBoolean() extraLuggage: boolean;
  @ApiProperty({ enum: ['quiet', 'ac', 'extra_luggage'], isArray: true })
  @IsArray() @ArrayMaxSize(3) @IsIn(['quiet', 'ac', 'extra_luggage'], { each: true }) tags: string[];
  @ApiProperty({ maxLength: 500 }) @IsString() @MaxLength(500) disclosure: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() updatedAt?: string;
}

export class RidePreferencesUpdateDto {
  @ApiPropertyOptional() @IsOptional() @IsBoolean() quietRide?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() acPreferred?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() extraLuggage?: boolean;
  @ApiPropertyOptional({ enum: ['quiet', 'ac', 'extra_luggage'], isArray: true })
  @IsOptional() @IsArray() @ArrayMaxSize(3) @IsIn(['quiet', 'ac', 'extra_luggage'], { each: true })
  tags?: string[];
}

export class RideDisputeRequestDto {
  @ApiProperty({ maxLength: 64 }) @IsString() @MaxLength(64) reasonCode: string;
  @ApiProperty({ maxLength: 1000 }) @IsString() @MaxLength(1000) description: string;
  @ApiPropertyOptional({ type: [String] })
  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsString({ each: true }) evidenceRefs?: string[];
}

export class RideDisputeResolveDto {
  @ApiProperty({ enum: ['reject', 'refund', 'adjust', 'close'] })
  @IsString() @IsIn(['reject', 'refund', 'adjust', 'close']) action: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) refundPaise?: number;
  @ApiPropertyOptional({ description: 'Signed integer paise adjustment' })
  @IsOptional() @Type(() => Number) @IsInt() adjustmentPaise?: number;
  @ApiPropertyOptional({ maxLength: 500 }) @IsOptional() @IsString() @MaxLength(500) note?: string;
}

export class RideDisputeDto {
  @ApiProperty() @IsString() disputeId: string;
  @ApiProperty() @IsString() rideId: string;
  @ApiProperty({ enum: ['open', 'under_review', 'resolved', 'rejected'] })
  @IsString() @IsIn(['open', 'under_review', 'resolved', 'rejected']) status: string;
  @ApiPropertyOptional() @IsOptional() @IsString() reasonCode?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() resolution?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) refundPaise?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() adjustmentPaise?: number;
  @ApiPropertyOptional() @IsOptional() @IsDateString() createdAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() resolvedAt?: string;
  @ApiPropertyOptional({ type: Object, description: 'Sanitized immutable evidence snapshot captured when the dispute was opened' })
  @IsOptional() @IsObject() evidenceSnapshot?: Record<string, any>;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(128) evidenceSnapshotHash?: string;
  @ApiPropertyOptional({ type: Object, description: 'Immutable resolution decision snapshot captured when the dispute was resolved' })
  @IsOptional() @IsObject() resolutionSnapshot?: Record<string, any>;
}

export class RideShareLinkDto {
  @ApiProperty() @IsString() @MaxLength(1000) url: string;
  @ApiProperty() @IsString() token: string;
  @ApiProperty() @IsDateString() expiresAt: string;
}

// ---------------------------------------------------------------------------
// Payments
// ---------------------------------------------------------------------------

export class RidePaymentOrderRequestDto {
  @ApiPropertyOptional({ enum: [...RIDE_PAYMENT_MODES], default: 'online' })
  @IsOptional() @IsString() @IsIn([...RIDE_PAYMENT_MODES]) mode?: string;

  @ApiPropertyOptional({
    default: false,
    description:
      'Create a prepaid order before drop while the ride is active/searching; server locks amount from the ride snapshot.',
  })
  @IsOptional() @IsBoolean() prepaid?: boolean;
}

export class RidePaymentOrderDto {
  @ApiProperty() @IsString() paymentId: string;
  @ApiPropertyOptional() @IsOptional() @IsString() intentId?: string;
  @ApiProperty() @IsString() rideId: string;
  @ApiProperty() @IsString() provider: string;
  @ApiProperty() @IsString() providerOrderId: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) amountPaise: number;
  @ApiProperty({ enum: ['INR'] }) @IsString() @IsIn(['INR']) currency: string;
  @ApiProperty({ enum: [...RIDE_PAYMENT_STATUSES] })
  @IsString() @IsIn([...RIDE_PAYMENT_STATUSES]) status: string;
  @ApiPropertyOptional({ enum: ['end_of_ride', 'prepaid'] })
  @IsOptional() @IsString() @IsIn(['end_of_ride', 'prepaid']) paymentStage?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() live?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() devMode?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) disclosure?: string;
  @ApiPropertyOptional() @IsOptional() @IsObject() checkout?: Record<string, any>;
}

export class RidePaymentGuardrailsDto {
  @ApiProperty({ enum: ['disabled'], description: 'Tips are never prompted before/after drop.' })
  @IsString() @IsIn(['disabled']) tipPromptPolicy: string;
  @ApiProperty({ description: 'Always false: no advance tip prompts.' })
  @IsBoolean() advanceTipPrompts: boolean;
  @ApiProperty({ description: 'Always false: no post-booking fee prompts.' })
  @IsBoolean() postBookingFeePrompts: boolean;
  @ApiProperty({ description: 'Always false: no mid-checkout price changes.' })
  @IsBoolean() midCheckoutPriceChanges: boolean;
  @ApiProperty({ description: 'True when an immutable locked fare snapshot exists at start.' })
  @IsBoolean() fareLockedAtStart: boolean;
  @ApiProperty({ description: 'True when the exact locked fare is shown at end/drop.' })
  @IsBoolean() fareLockedAtEnd: boolean;
  @ApiProperty() @IsBoolean() showExactLockedFare: boolean;
  @ApiProperty({ maxLength: 500 })
  @IsString() @MaxLength(500) personalQrWarning: string;
  @ApiProperty({ maxLength: 500 })
  @IsString() @MaxLength(500) policyCopy: string;
}

export class RidePaymentModeAvailabilityDto {
  @ApiProperty({ enum: [...RIDE_PAYMENT_MODES] })
  @IsString() @IsIn([...RIDE_PAYMENT_MODES]) mode: string;
  @ApiProperty() @IsBoolean() available: boolean;
  @ApiPropertyOptional({ maxLength: 100 })
  @IsOptional() @IsString() @MaxLength(100) reasonCode?: string;
  @ApiProperty({ maxLength: 120 })
  @IsString() @MaxLength(120) label: string;
}

export class RidePaymentFailureGuidanceDto {
  @ApiProperty() @IsBoolean() failed: boolean;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) failedAttempts: number;
  @ApiProperty() @IsBoolean() retryAllowed: boolean;
  @ApiProperty() @IsBoolean() changeModeAllowed: boolean;
  @ApiProperty({ enum: ['retry', 'change_mode'], isArray: true })
  @IsArray() @IsIn(['retry', 'change_mode'], { each: true }) recommendedActions: string[];
  @ApiPropertyOptional({ maxLength: 300 })
  @IsOptional() @IsString() @MaxLength(300) lastFailureReason?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() lastFailedAt?: string;
  @ApiProperty({ maxLength: 500 })
  @IsString() @MaxLength(500) message: string;
}

export class RideReceiptRefundDto {
  @ApiProperty() @IsString() refundId: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) amountPaise: number;
  @ApiProperty({ maxLength: 80 }) @IsString() @MaxLength(80) status: string;
  @ApiPropertyOptional({ maxLength: 40 })
  @IsOptional() @IsString() @MaxLength(40) providerRefundStatus?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() processedAt?: string;
}

export class RideReceiptDto {
  @ApiProperty() @IsString() receiptId: string;
  @ApiProperty({ enum: ['ride'] }) @IsString() @IsIn(['ride']) kind: string;
  @ApiProperty() @IsString() rideId: string;
  @ApiProperty() @IsDateString() issuedAt: string;
  @ApiProperty({ enum: [...RIDE_STATUSES] })
  @IsString() @IsIn([...RIDE_STATUSES]) rideStatus: string;
  @ApiProperty({ enum: [...RIDE_PAYMENT_STATUSES] })
  @IsString() @IsIn([...RIDE_PAYMENT_STATUSES]) paymentStatus: string;
  @ApiPropertyOptional({ enum: [...RIDE_PAYMENT_MODES] })
  @IsOptional() @IsString() @IsIn([...RIDE_PAYMENT_MODES]) mode?: string;
  @ApiProperty({ enum: ['INR'] }) @IsString() @IsIn(['INR']) currency: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) totalChargePaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) amountPaidPaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) amountDuePaise: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) lockedFarePaise?: number;
  @ApiPropertyOptional() @IsOptional() @IsDateString() paidAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) paymentReference?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(128) paymentId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) provider?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() live?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() devMode?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) disclosure?: string;
  @ApiProperty({ description: 'Always 0: no tips are added to the locked fare.' })
  @Type(() => Number) @IsInt() @Min(0) tipPaise: number;
  @ApiProperty({ description: 'Always false: no tip prompts.' })
  @IsBoolean() tipPrompted: boolean;
  @ApiProperty({ maxLength: 500 })
  @IsString() @MaxLength(500) personalQrWarning: string;
  @ApiProperty({ type: RidePaymentGuardrailsDto })
  @ValidateNested() @Type(() => RidePaymentGuardrailsDto) guardrails: RidePaymentGuardrailsDto;
  @ApiPropertyOptional() @IsOptional() @IsObject() fareBreakdown?: Record<string, any>;
  @ApiPropertyOptional({ type: RideReceiptRefundDto })
  @IsOptional() @ValidateNested() @Type(() => RideReceiptRefundDto) refund?: RideReceiptRefundDto;
}

export class RidePassReceiptDto {
  @ApiProperty() @IsString() receiptId: string;
  @ApiProperty({ enum: ['pass'] }) @IsString() @IsIn(['pass']) kind: string;
  @ApiProperty() @IsString() @MaxLength(64) planId: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) amountPaise: number;
  @ApiProperty({ enum: ['INR'] }) @IsString() @IsIn(['INR']) currency: string;
  @ApiProperty() @IsDateString() periodStart: string;
  @ApiProperty() @IsDateString() periodEnd: string;
  @ApiProperty({ enum: ['paid', 'pending', 'failed', 'refunded'] })
  @IsString() @IsIn(['paid', 'pending', 'failed', 'refunded']) status: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) paymentReference?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) provider?: string;
  @ApiProperty() @IsBoolean() live: boolean;
  @ApiProperty() @IsBoolean() devMode: boolean;
  @ApiProperty({ maxLength: 500 })
  @IsString() @MaxLength(500) disclosure: string;
  @ApiProperty({ description: 'Always 0: no tips are added to the pass price.' })
  @Type(() => Number) @IsInt() @Min(0) tipPaise: number;
  @ApiProperty() @IsDateString() issuedAt: string;
}

export class RidePaymentStatusDto {
  @ApiProperty() @IsString() rideId: string;
  @ApiPropertyOptional({ enum: [...RIDE_PAYMENT_MODES] })
  @IsOptional() @IsString() @IsIn([...RIDE_PAYMENT_MODES]) mode?: string;
  @ApiProperty({ enum: [...RIDE_PAYMENT_STATUSES] })
  @IsString() @IsIn([...RIDE_PAYMENT_STATUSES]) status: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) amountDuePaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) amountPaidPaise: number;
  @ApiPropertyOptional() @IsOptional() @IsString() paymentReference?: string;
  @ApiPropertyOptional({ enum: ['end_of_ride', 'prepaid'] })
  @IsOptional() @IsString() @IsIn(['end_of_ride', 'prepaid']) paymentStage?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() intentId?: string;
  @ApiPropertyOptional({ type: RideDynamicQrDto })
  @IsOptional() @ValidateNested() @Type(() => RideDynamicQrDto) qr?: RideDynamicQrDto;
  @ApiPropertyOptional() @IsOptional() @IsDateString() paidAt?: string;
  @ApiPropertyOptional({
    enum: [...RIDE_PAYOUT_SPEEDS],
    description: 'Rider-selected payout speed for the ride settlement transfer (default standard).',
  })
  @IsOptional() @IsString() @IsIn([...RIDE_PAYOUT_SPEEDS]) payoutSpeed?: string;
  @ApiPropertyOptional({ enum: ['active', 'expired', 'paid', 'replaced'] })
  @IsOptional() @IsString() @IsIn(['active', 'expired', 'paid', 'replaced']) qrStatus?: string;
  @ApiPropertyOptional({
    description: 'Exact server-locked customer fare from the immutable ride fare snapshot/financial row.',
  })
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) lockedFarePaise?: number;
  @ApiPropertyOptional({
    description: 'Customer warning against paying any driver personal QR/UPI; pay only the locked app amount.',
    maxLength: 500,
  })
  @IsOptional() @IsString() @MaxLength(500) personalQrWarning?: string;
  @ApiPropertyOptional({ minimum: 500, maximum: 10000 })
  @IsOptional() @Type(() => Number) @IsInt() @Min(500) @Max(10000) pollIntervalMs?: number;
  @ApiPropertyOptional({
    minimum: 500,
    maximum: 10000,
    description: 'Alias of pollIntervalMs for clients that poll as a fallback to chime/realtime pushes.',
  })
  @IsOptional() @Type(() => Number) @IsInt() @Min(500) @Max(10000) pollAfterMs?: number;
  @ApiPropertyOptional({
    type: RidePaymentGuardrailsDto,
    description: 'No-tip/no-hidden-fee/no-mid-checkout-change guardrails and exact locked fare flags.',
  })
  @IsOptional() @ValidateNested() @Type(() => RidePaymentGuardrailsDto) guardrails?: RidePaymentGuardrailsDto;
  @ApiPropertyOptional({
    type: [RidePaymentModeAvailabilityDto],
    description: 'Per-mode availability derived only from zone config + real provider/flag configuration.',
  })
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => RidePaymentModeAvailabilityDto)
  paymentModeAvailability?: RidePaymentModeAvailabilityDto[];
  @ApiPropertyOptional({
    type: RidePaymentFailureGuidanceDto,
    description: 'Retry/change-mode guidance derived from the verified-webhook failure snapshot.',
  })
  @IsOptional() @ValidateNested() @Type(() => RidePaymentFailureGuidanceDto)
  failureGuidance?: RidePaymentFailureGuidanceDto;
}

// ---------------------------------------------------------------------------
// Passenger pass
// ---------------------------------------------------------------------------

export class RidePassPaymentOrderDto {
  @ApiProperty() @IsString() paymentId: string;
  @ApiProperty() @IsString() passId: string;
  @ApiProperty() @IsString() @MaxLength(64) planId: string;
  @ApiProperty() @IsString() provider: string;
  @ApiProperty() @IsString() providerOrderId: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(1) amountPaise: number;
  @ApiProperty({ enum: ['INR'] }) @IsString() @IsIn(['INR']) currency: string;
  @ApiProperty({ enum: ['pending', 'paid', 'failed', 'cancelled'] })
  @IsString() @IsIn(['pending', 'paid', 'failed', 'cancelled']) status: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() periodStart?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() periodEnd?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() renewal?: boolean;
  @ApiProperty() @IsBoolean() live: boolean;
  @ApiProperty() @IsBoolean() devMode: boolean;
  @ApiProperty() @IsString() @MaxLength(500) disclosure: string;
  @ApiPropertyOptional() @IsOptional() @IsObject() checkout?: Record<string, any>;
  @ApiPropertyOptional() @IsOptional() @IsDateString() createdAt?: string;
}

export class RidePassStatusDto {
  @ApiProperty() @IsBoolean() active: boolean;
  @ApiProperty({ enum: ['none', 'active', 'cancelled_at_period_end', 'expired'] })
  @IsString() @IsIn(['none', 'active', 'cancelled_at_period_end', 'expired']) status: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) pricePaise: number;
  @ApiPropertyOptional() @IsOptional() @IsDateString() periodStart?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() periodEnd?: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) feeWaivedRidesUsed: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) feeWaivedRidesLimit: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) freeCancellationsUsed?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) freeCancellationsLimit?: number;
  @ApiPropertyOptional() @IsOptional() @IsObject() entitlements?: Record<string, any>;
  @ApiPropertyOptional({ type: RidePassReceiptDto })
  @IsOptional() @ValidateNested() @Type(() => RidePassReceiptDto) latestReceipt?: RidePassReceiptDto;
  @ApiPropertyOptional({ description: 'Plan id (default wheelhouse_pass_monthly)' })
  @IsOptional() @IsString() @MaxLength(64) planId?: string;
  @ApiPropertyOptional({ type: Object, description: 'Resolved pass plan config snapshot/pricing/benefits' })
  @IsOptional() @IsObject() plan?: Record<string, any>;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() autoRenew?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsDateString() cancelledAt?: string;
  @ApiPropertyOptional({
    type: RidePassPaymentOrderDto,
    description: 'Pending gateway payment order for a purchase or renewal',
  })
  @IsOptional() @ValidateNested() @Type(() => RidePassPaymentOrderDto)
  pendingPayment?: RidePassPaymentOrderDto;
}

export class RidePassSubscribeRequestDto {
  @ApiPropertyOptional() @IsOptional() @IsBoolean() autoRenew?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(128) paymentOrderId?: string;
}

// ---------------------------------------------------------------------------
// Share-link tracking read model
// ---------------------------------------------------------------------------

export class RideTrackResponseDto {
  @ApiProperty() @IsString() rideId: string;
  @ApiProperty({ enum: [...RIDE_STATUSES] })
  @IsString() @IsIn([...RIDE_STATUSES]) status: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() @Min(0) etaMin?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() approximate?: boolean;
  @ApiPropertyOptional({ type: RideDriverSnapshotDto })
  @IsOptional() @ValidateNested() @Type(() => RideDriverSnapshotDto) driver?: RideDriverSnapshotDto;
  @ApiPropertyOptional({ type: RideGeoPointDto })
  @IsOptional() @ValidateNested() @Type(() => RideGeoPointDto) pickup?: RideGeoPointDto;
  @ApiPropertyOptional({ type: RideGeoPointDto })
  @IsOptional() @ValidateNested() @Type(() => RideGeoPointDto) drop?: RideGeoPointDto;
  @ApiPropertyOptional({ type: [Object] })
  @IsOptional() @IsArray() timeline?: Record<string, any>[];
}
