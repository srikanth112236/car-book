import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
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
  DELIVERY_OTP_PATTERN,
  DELIVERY_PAYMENT_MODES,
  DELIVERY_VEHICLE_CLASSES,
  DeliveryAddressDto,
  DeliveryCancellationRuleDto,
  DeliveryContactDto,
  DeliveryParcelDto,
  GeoPointDto,
  LineItemDto,
} from './common.dto';
import type { DeliveryVehicleClass, DeliveryPaymentMode } from './common.dto';

// ---------------------------------------------------------------------------
// Serviceability (POST /public/marketplace/delivery/serviceability)
// ---------------------------------------------------------------------------

export class DeliveryServiceabilityRequestDto {
  @ApiProperty({ type: DeliveryAddressDto })
  @ValidateNested() @Type(() => DeliveryAddressDto) pickup: DeliveryAddressDto;

  @ApiProperty({ type: DeliveryAddressDto })
  @ValidateNested() @Type(() => DeliveryAddressDto) drop: DeliveryAddressDto;

  @ApiProperty({ type: DeliveryParcelDto })
  @ValidateNested() @Type(() => DeliveryParcelDto) parcel: DeliveryParcelDto;

  @ApiPropertyOptional({ description: 'Requested pickup slot (ISO-8601). Omit for immediate.' })
  @IsOptional() @IsDateString() pickupSlotAt?: string;
}

export class DeliveryProhibitedCheckDto {
  @ApiProperty() @IsBoolean() allowed: boolean;
  @ApiProperty({ type: [String] }) @IsArray() @IsString({ each: true }) flags: string[];
}

export class DeliveryServiceabilityResponseDto {
  @ApiProperty() @IsBoolean() serviceable: boolean;
  @ApiPropertyOptional({ example: 'OUTSIDE_SERVICE_RADIUS' }) @IsOptional() @IsString() reasonCode?: string;
  @ApiPropertyOptional({ example: 12.4 }) @IsOptional() @Type(() => Number) @IsNumber() distanceKm?: number;
  @ApiPropertyOptional({ example: 38 }) @IsOptional() @Type(() => Number) @IsNumber() durationMin?: number;
  @ApiProperty() @IsBoolean() approximate: boolean;
  @ApiProperty({ example: 'routing-provider' }) @IsString() distanceSource: string;
  @ApiProperty({ enum: [...DELIVERY_VEHICLE_CLASSES], isArray: true })
  @IsArray() @IsIn([...DELIVERY_VEHICLE_CLASSES], { each: true }) eligibleVehicleClasses: DeliveryVehicleClass[];
  @ApiProperty({ type: DeliveryProhibitedCheckDto })
  @ValidateNested() @Type(() => DeliveryProhibitedCheckDto) prohibitedCheck: DeliveryProhibitedCheckDto;
  @ApiPropertyOptional() @IsOptional() @IsString() pickupZoneId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() dropZoneId?: string;
  @ApiPropertyOptional({ minimum: 0, maximum: 1 }) @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(1) addressConfidence?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() @Min(0) etaMinMinutes?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() @Min(0) etaMaxMinutes?: number;
}

// ---------------------------------------------------------------------------
// Quote (POST /public/marketplace/delivery/quote)
// ---------------------------------------------------------------------------

export class DeliveryQuoteRequestDto {
  @ApiProperty({ type: DeliveryAddressDto })
  @ValidateNested() @Type(() => DeliveryAddressDto) pickup: DeliveryAddressDto;

  @ApiProperty({ type: DeliveryAddressDto })
  @ValidateNested() @Type(() => DeliveryAddressDto) drop: DeliveryAddressDto;

  @ApiProperty({ type: DeliveryParcelDto })
  @ValidateNested() @Type(() => DeliveryParcelDto) parcel: DeliveryParcelDto;

  @ApiProperty({ enum: [...DELIVERY_VEHICLE_CLASSES] })
  @IsIn([...DELIVERY_VEHICLE_CLASSES]) vehicleClass: DeliveryVehicleClass;

  @ApiPropertyOptional() @IsOptional() @IsDateString() pickupSlotAt?: string;
}

export class DeliveryQuoteInsuranceDto {
  @ApiProperty({ example: false }) @IsBoolean() active: boolean;
  @ApiProperty() @IsString() @MaxLength(300) disclosure: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() @Min(0) declaredValue?: number;
}

export class DeliveryQuoteResponseDto {
  @ApiProperty() @IsString() quoteId: string;
  @ApiProperty() @IsString() quoteToken: string;
  @ApiProperty() @IsDateString() expiresAt: string;
  @ApiProperty({ enum: [...DELIVERY_VEHICLE_CLASSES] }) @IsIn([...DELIVERY_VEHICLE_CLASSES]) vehicleClass: DeliveryVehicleClass;
  @ApiProperty() @Type(() => Number) @IsNumber() distanceKm: number;
  @ApiProperty() @Type(() => Number) @IsNumber() durationMin: number;
  @ApiProperty() @IsBoolean() approximate: boolean;
  @ApiProperty() @IsString() distanceSource: string;
  @ApiProperty({ type: [LineItemDto] })
  @IsArray() @ValidateNested({ each: true }) @Type(() => LineItemDto) lineItems: LineItemDto[];
  @ApiProperty() @Type(() => Number) @IsNumber() subtotal: number;
  @ApiProperty() @Type(() => Number) @IsNumber() taxPct: number;
  @ApiProperty() @Type(() => Number) @IsNumber() tax: number;
  @ApiProperty() @Type(() => Number) @IsNumber() total: number;
  @ApiProperty({ type: [DeliveryCancellationRuleDto] })
  @IsArray() @ValidateNested({ each: true }) @Type(() => DeliveryCancellationRuleDto) cancellationSchedule: DeliveryCancellationRuleDto[];
  @ApiProperty({ type: DeliveryQuoteInsuranceDto })
  @ValidateNested() @Type(() => DeliveryQuoteInsuranceDto) insurance: DeliveryQuoteInsuranceDto;
  @ApiProperty() @IsBoolean() capacityFitConfirmed: boolean;
  @ApiPropertyOptional({ example: 68.5, description: 'Rider net payout preview (INR) after commission.' })
  @IsOptional() @Type(() => Number) @IsNumber() riderPayoutPreview?: number;
}

// ---------------------------------------------------------------------------
// Booking (POST /public/marketplace/delivery/book)
// ---------------------------------------------------------------------------

export class DeliveryBookRequestDto {
  @ApiProperty() @IsString() @Length(16, 4096) quoteToken: string;
  @ApiProperty({ type: DeliveryContactDto })
  @ValidateNested() @Type(() => DeliveryContactDto) contact: DeliveryContactDto;
  @ApiProperty({ example: true }) @IsBoolean() @IsIn([true], { message: 'termsAccepted must be true' }) termsAccepted: boolean;
  @ApiProperty({ enum: [...DELIVERY_PAYMENT_MODES], default: 'prepaid' })
  @IsIn([...DELIVERY_PAYMENT_MODES]) paymentMode: DeliveryPaymentMode;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) notes?: string;
}

export class DeliveryBookingResponseDto {
  @ApiProperty() @IsString() jobId: string;
  @ApiProperty() @IsString() jobNumber: string;
  @ApiProperty() @IsString() status: string;
  @ApiProperty() @IsString() quoteId: string;
  @ApiProperty() @Type(() => Number) @IsNumber() total: number;
  @ApiProperty() @IsString() paymentStatus: string;
  @ApiProperty() @IsBoolean() pickupOtpRequired: boolean;
  @ApiProperty() @IsBoolean() dropOtpRequired: boolean;
  @ApiProperty() @IsString() trackingToken: string;
  @ApiProperty() @IsString() trackingUrl: string;
  @ApiProperty() @IsDateString() createdAt: string;
}

export class DeliveryBookingLookupDto {
  @ApiProperty() @IsString() @Length(4, 40) reference: string;
  @ApiProperty({ example: '9876543210' })
  @IsString() @Matches(/^[6-9][0-9]{9}$/) phone: string;
}

export class DeliveryCancelDto {
  @ApiProperty({ enum: ['changed_plan', 'wrong_address', 'no_longer_needed', 'found_other', 'other'] })
  @IsIn(['changed_plan', 'wrong_address', 'no_longer_needed', 'found_other', 'other'])
  reason: 'changed_plan' | 'wrong_address' | 'no_longer_needed' | 'found_other' | 'other';
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) note?: string;
}

// ---------------------------------------------------------------------------
// Tracking
// ---------------------------------------------------------------------------

export class DeliveryTrackRiderDto {
  @ApiProperty() @IsString() name: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() rating?: number;
  @ApiProperty({ enum: [...DELIVERY_VEHICLE_CLASSES] }) @IsIn([...DELIVERY_VEHICLE_CLASSES]) vehicleClass: DeliveryVehicleClass;
  @ApiPropertyOptional({ example: 'KA01**1234' }) @IsOptional() @IsString() vehicleNumberMasked?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() phoneMasked?: string;
}

export class DeliveryTrackLocationDto {
  @ApiProperty() @Type(() => Number) @IsNumber() lat: number;
  @ApiProperty() @Type(() => Number) @IsNumber() lng: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() heading?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() accuracyM?: number;
  @ApiProperty() @IsDateString() updatedAt: string;
  @ApiProperty() @IsBoolean() stale: boolean;
}

export class DeliveryTrackEventDto {
  @ApiProperty() @IsString() status: string;
  @ApiProperty() @IsDateString() at: string;
  @ApiPropertyOptional() @IsOptional() @IsString() note?: string;
}

export class DeliveryRoutePolylineDto {
  @ApiProperty({ example: 'dev-straight-polyline' }) @IsString() source: string;
  @ApiPropertyOptional({ example: 'dev-haversine' }) @IsOptional() @IsString() provider?: string;
  @ApiProperty({ description: 'True when polyline is not exact road geometry' }) @IsBoolean() approximate: boolean;
  @ApiProperty({ type: [GeoPointDto] })
  @IsArray() @ValidateNested({ each: true }) @Type(() => GeoPointDto) points: GeoPointDto[];
}

export class DeliveryTrackProofStageDto {
  @ApiProperty({ enum: ['pickup', 'drop'] }) @IsIn(['pickup', 'drop']) stage: 'pickup' | 'drop';
  @ApiProperty({ enum: ['verified', 'pending'] }) @IsIn(['verified', 'pending']) status: 'verified' | 'pending';
  @ApiProperty() @IsBoolean() otpVerified: boolean;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() @Min(0) photoCount?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() hasSignature?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsDateString() capturedAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() arrivalVerified?: boolean;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() @Min(0) arrivalDistanceM?: number;
}

export class DeliveryTrackReceiptDto {
  @ApiProperty() @IsString() jobNumber: string;
  @ApiProperty() @Type(() => Number) @IsNumber() total: number;
  @ApiProperty({ example: 'INR' }) @IsString() currency: string;
  @ApiProperty({ example: 'prepaid' }) @IsString() paymentMode: string;
  @ApiProperty({ example: 'paid' }) @IsString() paymentStatus: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() deliveredAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() paymentDisclosure?: string;
}

export class DeliveryTrackResponseDto {
  @ApiProperty() @IsString() jobId: string;
  @ApiProperty() @IsString() jobNumber: string;
  @ApiProperty({ enum: [...DELIVERY_VEHICLE_CLASSES] }) @IsString() status: string;
  @ApiPropertyOptional({ type: DeliveryTrackRiderDto })
  @IsOptional() @ValidateNested() @Type(() => DeliveryTrackRiderDto) rider?: DeliveryTrackRiderDto;
  @ApiPropertyOptional({ type: DeliveryTrackLocationDto })
  @IsOptional() @ValidateNested() @Type(() => DeliveryTrackLocationDto) riderLocation?: DeliveryTrackLocationDto;
  @ApiProperty({ example: 'Indiranagar, Bengaluru' }) @IsString() pickupArea: string;
  @ApiProperty({ example: 'Koramangala, Bengaluru' }) @IsString() dropArea: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() etaSec?: number;
  @ApiProperty({ type: [DeliveryTrackEventDto] })
  @IsArray() @ValidateNested({ each: true }) @Type(() => DeliveryTrackEventDto) timeline: DeliveryTrackEventDto[];
  @ApiProperty() @IsBoolean() otpRequired: boolean;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() total?: number;
  @ApiPropertyOptional({ type: GeoPointDto })
  @IsOptional() @ValidateNested() @Type(() => GeoPointDto) pickupGeo?: GeoPointDto;
  @ApiPropertyOptional({ type: GeoPointDto })
  @IsOptional() @ValidateNested() @Type(() => GeoPointDto) dropGeo?: GeoPointDto;
  @ApiPropertyOptional({ type: DeliveryRoutePolylineDto })
  @IsOptional() @ValidateNested() @Type(() => DeliveryRoutePolylineDto) routePolyline?: DeliveryRoutePolylineDto;
  @ApiPropertyOptional({ type: DeliveryTrackProofStageDto })
  @IsOptional() @ValidateNested() @Type(() => DeliveryTrackProofStageDto) proofOfPickup?: DeliveryTrackProofStageDto;
  @ApiPropertyOptional({ type: DeliveryTrackProofStageDto })
  @IsOptional() @ValidateNested() @Type(() => DeliveryTrackProofStageDto) proofOfDrop?: DeliveryTrackProofStageDto;
  @ApiPropertyOptional({ type: DeliveryTrackReceiptDto })
  @IsOptional() @ValidateNested() @Type(() => DeliveryTrackReceiptDto) receipt?: DeliveryTrackReceiptDto;
  /** Customer actions state (Chunk 6.8): rating, cancellation snapshot, open/recent dispute. */
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() rating?: number;
  @ApiPropertyOptional() @IsOptional() @IsDateString() ratedAt?: string;
  @ApiPropertyOptional({ type: Object }) @IsOptional() @IsObject() cancellation?: Record<string, unknown>;
  @ApiPropertyOptional({ type: Object }) @IsOptional() @IsObject() dispute?: Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// Realtime resume buffer + SSE/polling fallback (Chunk 4.2)
// ---------------------------------------------------------------------------

export class DeliveryTrackResumeQueryDto {
  @ApiPropertyOptional({ minimum: 0, description: 'Last stream seq already received by the client' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  lastSeq?: number;
}

export class DeliveryRealtimeStreamDto {
  @ApiProperty({ enum: ['job', 'rider', 'zone'] }) @IsIn(['job', 'rider', 'zone']) type: string;
  @ApiProperty() @IsString() id: string;
}

export class DeliveryRealtimeEnvelopeDto {
  @ApiProperty({ example: 1 }) @IsInt() @Min(1) @Max(1) v: 1;
  @ApiProperty({ example: 'drt_7f3a9c1b2d4e6f80' }) @IsString() id: string;
  @ApiProperty({ example: 'job:state_changed' }) @IsString() type: string;
  @ApiProperty({ example: 'job:job_123' }) @IsString() room: string;
  @ApiProperty({ type: DeliveryRealtimeStreamDto })
  @ValidateNested()
  @Type(() => DeliveryRealtimeStreamDto)
  stream: DeliveryRealtimeStreamDto;
  @ApiProperty({ minimum: 1, example: 4 }) @IsInt() @Min(1) seq: number;
  @ApiProperty({ example: '2026-12-19T10:00:00.000Z' }) @IsDateString() ts: string;
  @ApiProperty({ type: Object }) @IsObject() data: Record<string, unknown>;
}

export class DeliveryTrackPollResponseDto {
  @ApiProperty() @IsString() jobId: string;
  @ApiProperty({ example: 'job:job_123' }) @IsString() room: string;
  @ApiProperty({ type: DeliveryRealtimeStreamDto })
  @ValidateNested()
  @Type(() => DeliveryRealtimeStreamDto)
  stream: DeliveryRealtimeStreamDto;
  @ApiProperty({ minimum: 0 }) @IsInt() @Min(0) fromSeq: number;
  @ApiProperty({ minimum: 0 }) @IsInt() @Min(0) latestSeq: number;
  @ApiPropertyOptional({ minimum: 1 }) @IsOptional() @IsInt() @Min(1) earliestSeq?: number;
  @ApiProperty() @IsBoolean() truncated: boolean;
  @ApiProperty({ type: [DeliveryRealtimeEnvelopeDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => DeliveryRealtimeEnvelopeDto)
  events: DeliveryRealtimeEnvelopeDto[];
  @ApiProperty() @IsInt() @Min(1000) heartbeatIntervalMs: number;
  @ApiProperty() @IsDateString() serverTime: string;
}

// ---------------------------------------------------------------------------
// Proof / dispute / rating / COD UPI fallback (contract only in Phase 1)
// ---------------------------------------------------------------------------

export class DeliveryProofVerifyDto {
  @ApiProperty({ enum: ['pickup', 'drop'] }) @IsIn(['pickup', 'drop']) stage: 'pickup' | 'drop';
  @ApiProperty({ example: '4821' })
  @IsString() @Matches(DELIVERY_OTP_PATTERN, { message: 'otp must be 4-6 digits' }) otp: string;
  @ApiPropertyOptional({ type: [String], maxItems: 8 })
  @IsOptional() @IsArray() @ArrayMaxSize(8) @IsString({ each: true }) photoIds?: string[];
  @ApiPropertyOptional() @IsOptional() @IsString() signatureId?: string;
  @ApiPropertyOptional({ type: GeoPointDto })
  @IsOptional() @ValidateNested() @Type(() => GeoPointDto) geo?: GeoPointDto;
}

export class DeliveryDisputeDto {
  @ApiProperty({ enum: ['damaged', 'missing_item', 'late_delivery', 'wrong_delivery', 'rider_behaviour', 'fare_issue', 'other'] })
  @IsIn(['damaged', 'missing_item', 'late_delivery', 'wrong_delivery', 'rider_behaviour', 'fare_issue', 'other'])
  reason: 'damaged' | 'missing_item' | 'late_delivery' | 'wrong_delivery' | 'rider_behaviour' | 'fare_issue' | 'other';
  @ApiProperty() @IsString() @Length(5, 2000) description: string;
  @ApiPropertyOptional({ type: [String], maxItems: 10 })
  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsString({ each: true }) evidenceIds?: string[];
}

export class DisputeEvidenceUploadDto {
  @ApiProperty({ example: 'damage-photo.jpg' })
  @IsString() @Length(4, 160) fileName: string;
  @ApiProperty({ enum: ['image/jpeg', 'image/png', 'image/webp'] })
  @IsIn(['image/jpeg', 'image/png', 'image/webp']) mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  @ApiProperty({ description: 'Base64 encoded image bytes (optional data URL prefix accepted).' })
  @IsString() @Length(16, 9_900_000) dataBase64: string;
  @ApiPropertyOptional({ description: 'Client capture time (ISO); cannot be in the future.' })
  @IsOptional() @IsDateString() capturedAt?: string;
  @ApiPropertyOptional({ maxLength: 300 })
  @IsOptional() @IsString() @MaxLength(300) note?: string;
}

export class DeliveryRateDto {
  @ApiProperty({ minimum: 1, maximum: 5 }) @Type(() => Number) @IsInt() @Min(1) @Max(5) rating: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000) comment?: string;
  @ApiPropertyOptional({ type: [String], maxItems: 10 })
  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsString({ each: true }) tags?: string[];
}

/** COD is disabled in Phase 1 (D7); the contract is reserved for chunk 6.5. */
export class CodUpiConfirmDto {
  @ApiProperty() @IsString() @Length(4, 120) upiRef: string;
  @ApiProperty() @Type(() => Number) @IsNumber() @Min(1) @Max(1000000) amount: number;
  @ApiPropertyOptional() @IsOptional() @IsDateString() collectedAt?: string;
}

export const DELIVERY_PUBLIC_DTO_NAMES = [
  'GeoPointDto',
  'DeliveryAddressDto',
  'ParcelDimensionsDto',
  'DeliveryParcelDto',
  'LineItemDto',
  'DeliveryContactDto',
  'DeliveryCancellationRuleDto',
  'DeliveryServiceabilityRequestDto',
  'DeliveryProhibitedCheckDto',
  'DeliveryServiceabilityResponseDto',
  'DeliveryQuoteRequestDto',
  'DeliveryQuoteInsuranceDto',
  'DeliveryQuoteResponseDto',
  'DeliveryBookRequestDto',
  'DeliveryBookingResponseDto',
  'DeliveryBookingLookupDto',
  'DeliveryCancelDto',
  'DeliveryTrackRiderDto',
  'DeliveryTrackLocationDto',
  'DeliveryTrackEventDto',
  'DeliveryTrackResponseDto',
  'DeliveryRoutePolylineDto',
  'DeliveryTrackProofStageDto',
  'DeliveryTrackReceiptDto',
  'DeliveryTrackResumeQueryDto',
  'DeliveryRealtimeStreamDto',
  'DeliveryRealtimeEnvelopeDto',
  'DeliveryTrackPollResponseDto',
  'DeliveryProofVerifyDto',
  'DeliveryDisputeDto',
  'DisputeEvidenceUploadDto',
  'DeliveryRateDto',
  'CodUpiConfirmDto',
] as const;

// ---------------------------------------------------------------------------
// Customer portal auth + delivery booking ownership (Phase 2)
// ---------------------------------------------------------------------------

export class CustomerRegisterDto {
  @ApiProperty({ example: 'Asha Rao', minLength: 2, maxLength: 120 })
  @IsString() @Length(2, 120) fullName: string;
  @ApiProperty({ example: 'asha@example.test', maxLength: 160 })
  @IsString() @MaxLength(160) @Matches(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, { message: 'email must be a valid email address' }) email: string;
  @ApiProperty({ example: '9876543210' })
  @IsString() @Matches(/^(\+?91)?[6-9][0-9]{9}$/, { message: 'phone must be a 10-digit Indian mobile number' }) phone: string;
  @ApiProperty({ minLength: 8, maxLength: 128 })
  @IsString() @Length(8, 128) password: string;
  @ApiProperty({ example: true })
  @IsBoolean() @IsIn([true], { message: 'termsAccepted must be true' }) termsAccepted: boolean;
  @ApiPropertyOptional({ description: 'Optional workspace slug when the signup page is opened from a tenant link.' })
  @IsOptional() @IsString() @MaxLength(80) companySlug?: string;
}

export class CustomerResendVerificationDto {
  @ApiProperty({ example: 'asha@example.test', maxLength: 160 })
  @IsString() @MaxLength(160) @Matches(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, { message: 'email must be a valid email address' }) email: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) companySlug?: string;
}

export class CustomerRegisterAckDto {
  @ApiProperty() @IsBoolean() success: boolean;
  @ApiProperty() @IsBoolean() verificationRequired: boolean;
  @ApiProperty() @IsString() @MaxLength(300) message: string;
}

export class CustomerDevVerificationDto {
  @ApiProperty() @IsString() email: string;
  @ApiProperty() @IsString() token: string;
  @ApiProperty() @IsString() verificationUrl: string;
  @ApiProperty() @IsDateString() expiresAt: string;
}

export class DeliveryCustomerProfileDto {
  @ApiProperty() @IsString() customerId: string;
  @ApiProperty() @IsString() name: string;
  @ApiPropertyOptional() @IsOptional() @IsString() email?: string;
  @ApiProperty() @IsString() phone: string;
  @ApiProperty() @IsString() companyId: string;
}

export class DeliveryCustomerBookingDto {
  @ApiProperty() @IsString() jobId: string;
  @ApiProperty() @IsString() jobNumber: string;
  @ApiProperty() @IsString() status: string;
  @ApiProperty() @IsString() vehicleClass: string;
  @ApiProperty() @Type(() => Number) @IsNumber() total: number;
  @ApiProperty() @IsString() paymentStatus: string;
  @ApiProperty() @IsDateString() createdAt: string;
  @ApiProperty({ type: Object, description: 'Safe pickup address summary (pincode, locality, city).' })
  @IsObject() pickup: Record<string, any>;
  @ApiProperty({ type: Object, description: 'Safe drop address summary (pincode, locality, city).' })
  @IsObject() drop: Record<string, any>;
  @ApiPropertyOptional() @IsOptional() @IsString() trackingToken?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() trackingUrl?: string;
  @ApiPropertyOptional({ type: [Object], description: 'Safe status timeline (no internal actor/contact data).' })
  @IsOptional() @IsArray() timeline?: Array<Record<string, any>>;
}

export class DeliveryCustomerBookingListDto {
  @ApiProperty({ type: [DeliveryCustomerBookingDto] })
  @IsArray() items: DeliveryCustomerBookingDto[];
  @ApiProperty() @Type(() => Number) @IsInt() @Min(1) page: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(1) limit: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) total: number;
}


