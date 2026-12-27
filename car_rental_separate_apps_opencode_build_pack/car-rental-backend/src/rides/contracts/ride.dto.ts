import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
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
  RIDE_BOOKING_PAYMENT_MODES,
  RIDE_PAYMENT_MODES,
  RIDE_PAYMENT_STATUSES,
  RIDE_PAYOUT_SPEED_SLABS,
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

  @ApiPropertyOptional({
    enum: [...RIDE_BOOKING_PAYMENT_MODES],
    description: 'Booking split structure: split_70_30 (default) or online_100.',
  })
  @IsOptional() @IsString() @IsIn([...RIDE_BOOKING_PAYMENT_MODES]) bookingPaymentMode?: string;

  @ApiPropertyOptional() @IsOptional() @IsDateString() pickupAt?: string;

  @ApiPropertyOptional() @IsOptional() @IsDateString() scheduledAt?: string;
  @ApiPropertyOptional({ type: Object, description: 'P1.3 scheduling snapshot (disclosure, reminder stamps, promotedAt)' })
  @IsOptional() @IsObject() scheduling?: Record<string, any>;

  @ApiPropertyOptional({ type: [RideGeoPointDto], maxItems: 3 })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(3)
  @ValidateNested({ each: true })
  @Type(() => RideGeoPointDto)
  stops?: RideGeoPointDto[];
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) currentStopIndex?: number;
  @ApiPropertyOptional({ type: [Object] }) @IsOptional() @IsArray() stopEvents?: Record<string, any>[];
  @ApiPropertyOptional({ enum: ['standard', 'rental'] })
  @IsOptional() @IsString() @IsIn(['standard', 'rental']) rideType?: string;
  @ApiPropertyOptional({ enum: ['1H_10KM', '2H_20KM', '4H_40KM', '6H_60KM'] })
  @IsOptional() @IsString() @IsIn(['1H_10KM', '2H_20KM', '4H_40KM', '6H_60KM']) rentalPackageCode?: string;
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
  @ApiPropertyOptional({ type: Object, description: 'Tuned Kwiqdo transparent fare/slab/milestone/fee breakdown' })
  @IsOptional() @IsObject() fareBreakdown?: Record<string, any>;
  @ApiPropertyOptional({ enum: [...RIDE_BOOKING_PAYMENT_MODES] })
  @IsOptional() @IsString() @IsIn([...RIDE_BOOKING_PAYMENT_MODES]) bookingPaymentMode?: string;
  @ApiPropertyOptional({ type: Object, description: 'Booking split: company online share, pilot direct share and wallet credit' })
  @IsOptional() @IsObject() split?: Record<string, any>;
  @ApiProperty() @IsString() rateCardId: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(1) rateCardVersion: number;
  @ApiProperty() @IsBoolean() passApplied: boolean;
  @ApiPropertyOptional({
    description: 'Whether Kwiqdo Pass can be purchased (pass feature enabled and plan configured).',
  })
  @IsOptional() @IsBoolean() passAvailable?: boolean;
  @ApiPropertyOptional({
    description: 'Monthly Kwiqdo Pass price in paise (server plan config).',
  })
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) passPricePaise?: number;
  @ApiPropertyOptional({
    description: 'Platform-fee-waived rides included per IST month with Kwiqdo Pass.',
  })
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) passMonthlyCapRides?: number;
  @ApiPropertyOptional({ description: 'Phase 4: monthly cashback installment preview applied to this ride (paise)' })
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) cashbackAppliedPaise?: number;
  @ApiPropertyOptional({ type: [Object], description: 'Phase 4: itemized savings/discount lines (cashback etc.)' })
  @IsOptional() @IsArray() savingsLines?: RideSavingsLineDto[];
  @ApiPropertyOptional({ description: 'Phase 4: active cashback wallet id when an installment is applied' })
  @IsOptional() @IsString() cashbackWalletId?: string;
  @ApiPropertyOptional({ description: 'v3: instant ride discount applied to this quote (paise)' })
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) discountAppliedPaise?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() discountRuleLabel?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) discountMonthlyCapPaise?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) discountMonthlyUsedPaise?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) discountMonthlyRemainingPaise?: number;
  @ApiPropertyOptional({ description: 'Net payable after discounts/cashback (totalChargePaise - applied)' })
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) payableTotalPaise?: number;
  @ApiProperty({ enum: [...RIDE_PAYMENT_MODES], isArray: true })
  @IsArray() @IsIn([...RIDE_PAYMENT_MODES], { each: true }) allowedPaymentModes: string[];
  @ApiPropertyOptional() @IsOptional() @IsObject() cancellationPolicy?: Record<string, any>;
  @ApiPropertyOptional() @IsOptional() @IsString() contractVersion?: string;
  @ApiPropertyOptional({ type: [RideGeoPointDto], maxItems: 3 })
  @IsOptional() @IsArray() @ArrayMaxSize(3) @ValidateNested({ each: true }) @Type(() => RideGeoPointDto)
  stops?: RideGeoPointDto[];
  @ApiPropertyOptional({ type: [Object] })
  @IsOptional() @IsArray()
  legs?: Record<string, any>[];
  @ApiPropertyOptional({ description: 'P1.3: requested pickup time for scheduled rides' })
  @IsOptional() @IsDateString() scheduledAt?: string;
  @ApiPropertyOptional({ description: 'P1.3: scheduled-ride cancellation disclosure' })
  @IsOptional() @IsString() cancellationDisclosure?: string;
  @ApiPropertyOptional({ enum: ['standard', 'rental'] })
  @IsOptional() @IsString() @IsIn(['standard', 'rental']) rideType?: string;
  @ApiPropertyOptional({ enum: ['1H_10KM', '2H_20KM', '4H_40KM', '6H_60KM'] })
  @IsOptional() @IsString() @IsIn(['1H_10KM', '2H_20KM', '4H_40KM', '6H_60KM']) rentalPackageCode?: string;
  @ApiPropertyOptional({ type: Object })
  @IsOptional() @IsObject() rentalSnapshot?: Record<string, any>;
}

// ---------------------------------------------------------------------------
// Ride create / ride view
// ---------------------------------------------------------------------------

export class RideCreateRequestDto {
  @ApiProperty({ minLength: 16, maxLength: 4096 })
  @IsString() @Length(16, 4096) quoteToken: string;

  @ApiPropertyOptional({ enum: [...RIDE_PAYMENT_MODES] })
  @IsOptional() @IsString() @IsIn([...RIDE_PAYMENT_MODES]) paymentMode?: string;

  @ApiPropertyOptional({ enum: [...RIDE_BOOKING_PAYMENT_MODES], description: 'Optional booking split override (default from quote).' })
  @IsOptional() @IsString() @IsIn([...RIDE_BOOKING_PAYMENT_MODES]) bookingPaymentMode?: string;

  @ApiPropertyOptional() @IsOptional() @IsDateString() scheduledAt?: string;

  @ApiPropertyOptional({ type: [RideGeoPointDto], maxItems: 3 })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(3)
  @ValidateNested({ each: true })
  @Type(() => RideGeoPointDto)
  stops?: RideGeoPointDto[];
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) currentStopIndex?: number;
  @ApiPropertyOptional({ type: [Object] }) @IsOptional() @IsArray() stopEvents?: Record<string, any>[];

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
  @ApiPropertyOptional({ type: Object, description: 'Tuned Kwiqdo transparent fare/slab/milestone/fee breakdown' })
  @IsOptional() @IsObject() fareBreakdown?: Record<string, any>;
  @ApiPropertyOptional({ type: [RideFareLineItemDto], description: 'Transparent itemized fare lines including verified waiting and dead-mile pickup compensation' })
  @IsOptional() @IsArray() @ArrayMaxSize(30) @ValidateNested({ each: true }) @Type(() => RideFareLineItemDto)
  lineItems?: RideFareLineItemDto[];
  @ApiPropertyOptional({ type: RideWaitingMeterDto, description: 'Live/stopped geofence-verified waiting meter' })
  @IsOptional() @ValidateNested() @Type(() => RideWaitingMeterDto) waiting?: RideWaitingMeterDto;
  @ApiPropertyOptional({ type: RidePickupCompensationDto, description: 'Sanitized dead-mile pickup evidence and compensation' })
  @IsOptional() @ValidateNested() @Type(() => RidePickupCompensationDto) pickupCompensation?: RidePickupCompensationDto;
  @ApiPropertyOptional({ type: Object, description: 'Trip charge finalization summary (waiting + pickup compensation applied/locked)' })
  @IsOptional() @IsObject() fareFinalization?: Record<string, any>;
  @ApiPropertyOptional({ description: 'Whether mid-ride shared pool is enabled on this ride' })
  @IsOptional() @IsBoolean() poolEnabled?: boolean;
  @ApiPropertyOptional({ description: 'Parent ride ID if this is a co-rider sub-booking' })
  @IsOptional() @IsString() poolParentRideId?: string;
  @ApiPropertyOptional({ type: Object, description: 'Pending or resolved mid-ride pool consent request' })
  @IsOptional() @IsObject() poolConsent?: Record<string, any>;
  @ApiPropertyOptional({ type: [Object], description: 'Accepted isolated co-rider sub-bookings' })
  @IsOptional() @IsArray() poolCoRiders?: Record<string, any>[];
  @ApiPropertyOptional({
    description: 'Exact server-locked customer fare from the immutable ride fare snapshot (integer paise).',
  })
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) lockedFarePaise?: number;
  @ApiPropertyOptional({
    description: 'Gross fare before instant ride discount (alias of lockedFarePaise, integer paise).',
  })
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) fareBeforeDiscountPaise?: number;
  @ApiPropertyOptional({
    description: 'Net customer payable after instant ride discount/cashback (integer paise).',
  })
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) totalPayablePaise?: number;
  @ApiPropertyOptional({
    description: 'Customer warning against paying any driver personal QR/UPI; pay only the locked app amount.',
    maxLength: 500,
  })
  @IsOptional() @IsString() @MaxLength(500) personalQrWarning?: string;
  @ApiPropertyOptional({ description: 'Phase 4: server-applied monthly cashback installment on this ride (paise)' })
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) cashbackAppliedPaise?: number;
  @ApiPropertyOptional({ description: 'v3: instant ride discount applied to this ride (paise)' })
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) discountAppliedPaise?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() discountRuleLabel?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) discountMonthlyCapPaise?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) discountMonthlyUsedPaise?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) discountMonthlyRemainingPaise?: number;
  @ApiPropertyOptional({ type: [Object], description: 'Phase 4/v3: itemized savings lines applied to this ride' })
  @IsOptional() @IsArray() savingsLines?: RideSavingsLineDto[];
  @ApiPropertyOptional({ description: 'Phase 4: pass active on the ride date (stored snapshot)' })
  @IsOptional() @IsBoolean() passActive?: boolean;
  @ApiPropertyOptional({ enum: [...RIDE_PAYMENT_MODES] })
  @IsOptional() @IsString() @IsIn([...RIDE_PAYMENT_MODES]) paymentMode?: string;
  @ApiPropertyOptional({ enum: [...RIDE_BOOKING_PAYMENT_MODES] })
  @IsOptional() @IsString() @IsIn([...RIDE_BOOKING_PAYMENT_MODES]) bookingPaymentMode?: string;
  @ApiPropertyOptional({ type: Object, description: 'Booking split: company online share, pilot direct share and wallet credit' })
  @IsOptional() @IsObject() split?: Record<string, any>;

  @ApiPropertyOptional() @IsOptional() @IsDateString() scheduledAt?: string;
  @ApiPropertyOptional({ type: Object, description: 'P1.3 scheduling snapshot (disclosure, reminder stamps, promotedAt)' })
  @IsOptional() @IsObject() scheduling?: Record<string, any>;

  @ApiPropertyOptional({ type: [RideGeoPointDto], maxItems: 3 })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(3)
  @ValidateNested({ each: true })
  @Type(() => RideGeoPointDto)
  stops?: RideGeoPointDto[];
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) currentStopIndex?: number;
  @ApiPropertyOptional({ type: [Object] }) @IsOptional() @IsArray() stopEvents?: Record<string, any>[];
  @ApiPropertyOptional({ enum: ['standard', 'rental'] })
  @IsOptional() @IsString() @IsIn(['standard', 'rental']) rideType?: string;
  @ApiPropertyOptional({ enum: ['1H_10KM', '2H_20KM', '4H_40KM', '6H_60KM'] })
  @IsOptional() @IsString() @IsIn(['1H_10KM', '2H_20KM', '4H_40KM', '6H_60KM']) rentalPackageCode?: string;
  @ApiPropertyOptional({ type: Object })
  @IsOptional() @IsObject() rentalSnapshot?: Record<string, any>;
  @ApiPropertyOptional({ enum: ['owner_delivers', 'customer_pickup'] })
  @IsOptional() @IsString() @IsIn(['owner_delivers', 'customer_pickup']) handoverMode?: string;
  @ApiPropertyOptional({ type: Object })
  @IsOptional() @IsObject() odometer?: Record<string, any>;
  @ApiPropertyOptional({ type: Object })
  @IsOptional() @IsObject() rentalTimer?: Record<string, any>;
  @ApiPropertyOptional({ enum: [...RIDE_PAYMENT_STATUSES] })
  @IsOptional() @IsString() @IsIn([...RIDE_PAYMENT_STATUSES]) paymentStatus?: string;
  @ApiPropertyOptional({ enum: ['end_of_ride', 'prepaid'] })
  @IsOptional() @IsString() @IsIn(['end_of_ride', 'prepaid']) paymentStage?: string;
  @ApiPropertyOptional({ description: 'P2.1: this ride was paid via a split-fare plan (pilot payout unchanged)' })
  @IsOptional() @IsBoolean() splitFare?: boolean;
  @ApiPropertyOptional({ type: Object, description: 'P2.2: combined Ride + Parcel summary (parcel job, sequence, policy)' })
  @IsOptional() @IsObject() combined?: Record<string, any>;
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
  @ApiPropertyOptional({ description: 'v3: gross fare before instant ride discount/cashback (integer paise)' })
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) fareBeforeDiscountPaise?: number;
  @ApiPropertyOptional({ description: 'v3: net payable after instant ride discount/cashback (integer paise)' })
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) totalPayablePaise?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) taxPaise?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) platformFeePaise?: number;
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
  @ApiPropertyOptional({ type: Object, description: 'Booking split: company online share, pilot direct share and wallet credit' })
  @IsOptional() @IsObject() split?: Record<string, any>;
  @ApiPropertyOptional({ enum: [...RIDE_BOOKING_PAYMENT_MODES] })
  @IsOptional() @IsString() @IsIn([...RIDE_BOOKING_PAYMENT_MODES]) bookingPaymentMode?: string;
  @ApiPropertyOptional() @IsOptional() @IsObject() fareBreakdown?: Record<string, any>;
  @ApiPropertyOptional({ description: 'Phase 4: cashback applied to this ride (paise)' })
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) cashbackAppliedPaise?: number;
  @ApiPropertyOptional({ description: 'v3: instant ride discount applied to this ride (paise)' })
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) discountAppliedPaise?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() discountRuleLabel?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) discountMonthlyCapPaise?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) discountMonthlyUsedPaise?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) discountMonthlyRemainingPaise?: number;
  @ApiPropertyOptional({ type: [Object], description: 'Phase 4/v3: itemized savings lines' })
  @IsOptional() @IsArray() savingsLines?: RideSavingsLineDto[];
  @ApiPropertyOptional({ type: RideReceiptRefundDto })
  @IsOptional() @ValidateNested() @Type(() => RideReceiptRefundDto) refund?: RideReceiptRefundDto;
}

export class RideSavingsLineDto {
  @ApiProperty({ example: 'RIDE_DISCOUNT' }) @IsString() code: string;
  @ApiProperty({ example: 'Ride discount · 5% off on rides 1, 3, 5' }) @IsString() label: string;
  @ApiProperty({ minimum: 0, example: 750 }) @Type(() => Number) @IsInt() @Min(0) amountPaise: number;
  @ApiPropertyOptional({ example: 'customer_ride_discount' }) @IsOptional() @IsString() source?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() walletId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() discountId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() monthKey?: string;
  @ApiPropertyOptional({ minimum: 0 }) @IsOptional() @Type(() => Number) @IsInt() @Min(0) installmentIndex?: number;
  @ApiPropertyOptional({ minimum: 1 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) rideOrdinal?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() ruleLabel?: string;
}

export class RideCustomerCashbackRedemptionDto {
  @ApiProperty() @IsString() rideId: string;
  @ApiProperty({ minimum: 0 }) @Type(() => Number) @IsInt() @Min(0) amountPaise: number;
  @ApiProperty({ enum: ['reserved', 'redeemed', 'reversed'] }) @IsString() status: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() reservedAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() redeemedAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() reversedAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() reversedReason?: string;
}

export class RideCustomerCashbackWalletDto {
  @ApiProperty() @IsString() walletId: string;
  @ApiProperty() @IsString() companyId: string;
  @ApiProperty() @IsString() customerId: string;
  @ApiProperty() @IsString() monthKey: string;
  @ApiPropertyOptional() @IsOptional() @IsString() sourceRuleId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() tierCode?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() grantId?: string;
  @ApiProperty() @IsBoolean() passActive: boolean;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(1) maxRides: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) totalCashbackPaise: number;
  @ApiProperty({ type: [Number] }) @IsArray() @IsInt({ each: true }) @Min(0, { each: true }) installmentsPaise: number[];
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) ridesRemaining: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) usedPaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) settledPaise: number;
  @ApiProperty({ enum: ['locked', 'active', 'exhausted', 'settled', 'expired'] }) @IsString() status: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() unlockedAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() expiresAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() settledAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() note?: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) installmentsUsed: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) nextInstallmentPaise: number;
  @ApiProperty({ type: [RideCustomerCashbackRedemptionDto] })
  @IsArray() @ValidateNested({ each: true }) @Type(() => RideCustomerCashbackRedemptionDto)
  redemptions: RideCustomerCashbackRedemptionDto[];
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) version: number;
}

export class RideCustomerCashbackTierDto {
  @ApiProperty() @IsString() code: string;
  @ApiProperty() @IsString() title: string;
  @ApiPropertyOptional() @IsOptional() @IsString() description?: string;
  @ApiProperty() @IsBoolean() requiresPass: boolean;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) minRideFarePaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(1) minRides: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) rewardValuePaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(1) maxRides: number;
  @ApiProperty() @IsBoolean() eligible: boolean;
  @ApiProperty() @IsBoolean() current: boolean;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) qualifyingRides: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) ridesNeeded: number;
}

export class RideCustomerDiscountEntryDto {
  @ApiProperty() @IsString() discountId: string;
  @ApiProperty() @IsString() rideId: string;
  @ApiProperty({ enum: ['reserved', 'applied', 'reversed'] }) @IsString() status: string;
  @ApiProperty() @IsBoolean() passActive: boolean;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(1) rideOrdinal: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) farePaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) rateBps: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) appliedPaise: number;
  @ApiPropertyOptional({ minimum: 0, description: 'P1.2 referral bonus drawn on this ride (paise, outside monthly discount caps)' })
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) referralCreditPaise?: number;
  @ApiProperty() @IsString() ruleLabel: string;
  @ApiProperty() @IsString() monthKey: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() reservedAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() appliedAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() reversedAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() reversedReason?: string;
}

export class RideCustomerDiscountSnapshotDto {
  @ApiProperty() @IsString() companyId: string;
  @ApiProperty() @IsString() customerId: string;
  @ApiProperty() @IsDateString() asOf: string;
  @ApiProperty({ enum: ['Asia/Kolkata'] }) @IsString() timezone: string;
  @ApiProperty({ example: '2026-12' }) @IsString() monthKey: string;
  @ApiProperty() @IsDateString() monthStart: string;
  @ApiProperty() @IsDateString() monthEnd: string;
  @ApiProperty() @IsBoolean() passActive: boolean;
  @ApiProperty() @IsBoolean() programActive: boolean;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) completedRides: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(1) nextRideOrdinal: number;
  @ApiProperty() @IsBoolean() nextRideEligible: boolean;
  @ApiPropertyOptional({
    description: 'Next ride ordinal that will receive an instant discount this IST month (if any).',
  })
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) nextEligibleRideOrdinal?: number;
  @ApiProperty() @IsString() nextRideRuleLabel: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) rateBps: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) perRideCapPaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) monthlyCapPaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) monthlyUsedPaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) monthlyReservedPaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) monthlyRemainingPaise: number;
  @ApiPropertyOptional({ minimum: 0, description: 'Available P1.2 referral bonus credit balance (paise) drawable on rides' })
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) referralCreditPaise?: number;
  @ApiProperty() @IsString() funding: string;
  @ApiProperty() @IsString() base: string;
  @ApiProperty({ type: [RideCustomerDiscountEntryDto] })
  @IsArray() @ValidateNested({ each: true }) @Type(() => RideCustomerDiscountEntryDto)
  recentEntries: RideCustomerDiscountEntryDto[];
  @ApiProperty() @IsDateString() generatedAt: string;
}

export class RideCustomerDiscountHistoryDto {
  @ApiProperty({ type: [RideCustomerDiscountEntryDto] })
  @IsArray() @ValidateNested({ each: true }) @Type(() => RideCustomerDiscountEntryDto)
  items: RideCustomerDiscountEntryDto[];
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) total: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(1) page: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(1) limit: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) appliedTotalPaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) reversedTotalPaise: number;
  @ApiProperty() @IsDateString() asOf: string;
}

export class RideCustomerRewardsDto {
  @ApiProperty() @IsString() companyId: string;
  @ApiProperty() @IsString() customerId: string;
  @ApiProperty() @IsDateString() asOf: string;
  @ApiProperty({ enum: ['Asia/Kolkata'] }) @IsString() timezone: string;
  @ApiProperty({ example: '2026-12' }) @IsString() monthKey: string;
  @ApiProperty() @IsDateString() monthStart: string;
  @ApiProperty() @IsDateString() monthEnd: string;
  @ApiProperty() @IsBoolean() passActive: boolean;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) ridesCount: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) valueRideCount: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) passRideCount: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) passValueRideCount: number;
  @ApiPropertyOptional({ type: RideCustomerCashbackTierDto }) @IsOptional() currentTier?: RideCustomerCashbackTierDto;
  @ApiPropertyOptional({ type: RideCustomerCashbackTierDto }) @IsOptional() nextTier?: RideCustomerCashbackTierDto;
  @ApiProperty({ type: [RideCustomerCashbackTierDto] })
  @IsArray() tiers: RideCustomerCashbackTierDto[];
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) totalPotentialCashbackPaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) nextRideCashbackPaise: number;
  @ApiPropertyOptional({ type: RideCustomerCashbackWalletDto }) @IsOptional() wallet?: RideCustomerCashbackWalletDto;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) earnedTotalPaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) usedTotalPaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) settledTotalPaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) savedTotalPaise: number;
  @ApiPropertyOptional({ type: RideCustomerDiscountSnapshotDto })
  @IsOptional()
  discount?: RideCustomerDiscountSnapshotDto;
  @ApiProperty() @IsDateString() generatedAt: string;
}

export class RideCustomerCashbackHistoryDto {
  @ApiProperty({ type: [RideCustomerCashbackWalletDto] })
  @IsArray() items: RideCustomerCashbackWalletDto[];
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) total: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(1) page: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(1) limit: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) usedTotalPaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) settledTotalPaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) savedTotalPaise: number;
  @ApiProperty() @IsDateString() asOf: string;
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
  @ApiPropertyOptional({ enum: [...RIDE_PAYOUT_SPEEDS] })
  @IsOptional() @IsString() @IsIn([...RIDE_PAYOUT_SPEEDS]) payoutSpeed?: string;
  @ApiPropertyOptional({ enum: [...RIDE_BOOKING_PAYMENT_MODES] })
  @IsOptional() @IsString() @IsIn([...RIDE_BOOKING_PAYMENT_MODES]) bookingPaymentMode?: string;
  @ApiPropertyOptional({ enum: [...RIDE_PAYOUT_SPEED_SLABS] })
  @IsOptional() @IsString() @IsIn([...RIDE_PAYOUT_SPEED_SLABS]) speedSlab?: string;
  @ApiPropertyOptional({ enum: ['pending', 'confirmed'] })
  @IsOptional() @IsString() @IsIn(['pending', 'confirmed']) companyShareStatus?: string;
  @ApiPropertyOptional({ description: 'Company online collection share (paise)' })
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) companyCollectPaise?: number;
  @ApiPropertyOptional({ description: 'Pilot direct collection at drop-off (paise)' })
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) pilotDirectPaise?: number;
  @ApiPropertyOptional({ description: 'Net amount credited to the pilot Kwiqdo Wallet (paise)' })
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) pilotWalletCreditPaise?: number;
  @ApiPropertyOptional({ description: 'Commission + platform fee + tax retained by the company (paise)' })
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) companyRetainedPaise?: number;
  @ApiPropertyOptional({ type: Object, description: 'Booking split breakdown for rider/pilot surfaces' })
  @IsOptional() @IsObject() split?: Record<string, any>;
  @ApiPropertyOptional({ type: Object, description: 'NSF recovery plan for failed online payments' })
  @IsOptional() @IsObject() nsfRecovery?: Record<string, any>;
  @ApiPropertyOptional({ type: Object, description: 'Pilot-logged NSF carry-over marker' })
  @IsOptional() @IsObject() nsfCarryOver?: Record<string, any>;
  @ApiPropertyOptional({ enum: ['active', 'expired', 'paid', 'replaced'] })
  @IsOptional() @IsString() @IsIn(['active', 'expired', 'paid', 'replaced']) qrStatus?: string;
  @ApiPropertyOptional({
    description: 'Exact server-locked customer fare from the immutable ride fare snapshot/financial row.',
  })
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) lockedFarePaise?: number;
  @ApiPropertyOptional({ description: 'v3: gross fare before instant ride discount/cashback (integer paise)' })
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) fareBeforeDiscountPaise?: number;
  @ApiPropertyOptional({ description: 'v3: net payable after instant ride discount/cashback (integer paise)' })
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) totalPayablePaise?: number;
  @ApiPropertyOptional({ description: 'Tax/GST amount from the locked fare snapshot (integer paise)' })
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) taxPaise?: number;
  @ApiPropertyOptional({ description: 'Platform fee charged after any Pass waiver (integer paise)' })
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) platformFeePaise?: number;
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
  @ApiPropertyOptional({ description: 'Phase 4: cashback applied to this ride (paise)' })
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) cashbackAppliedPaise?: number;
  @ApiPropertyOptional({ description: 'v3: instant ride discount applied to this ride (paise)' })
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) discountAppliedPaise?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() discountRuleLabel?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) discountMonthlyCapPaise?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) discountMonthlyUsedPaise?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) discountMonthlyRemainingPaise?: number;
  @ApiPropertyOptional({ type: [Object], description: 'Phase 4/v3: itemized savings lines applied to this ride' })
  @IsOptional() @IsArray() savingsLines?: RideSavingsLineDto[];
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

export class RidePassTrialDto {
  @ApiProperty() @IsBoolean() eligible: boolean;
  @ApiProperty() @IsBoolean() claimed: boolean;
  @ApiProperty() @IsBoolean() active: boolean;
  @ApiProperty({
    enum: ['eligible', 'pending_payment', 'active', 'converted', 'expired', 'refunded'],
  })
  @IsString() @IsIn([
    'eligible',
    'pending_payment',
    'active',
    'converted',
    'expired',
    'refunded',
  ])
  status: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(1) trialDays: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) pricePaise: number;
  @ApiProperty() @IsBoolean() autoConvert: boolean;
  @ApiPropertyOptional({ enum: ['TRIAL_ALREADY_CLAIMED', 'ACTIVE_PASS_EXISTS'] })
  @IsOptional() @IsString() reasonCode?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() periodStart?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() periodEnd?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() passId?: string;
  @ApiProperty({ maxLength: 700 }) @IsString() @MaxLength(700) disclosure: string;
}

export class RidePassAutopayChargeDto {
  @ApiProperty() @IsString() chargeId: string;
  @ApiPropertyOptional() @IsOptional() @IsString() passId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() providerPaymentId?: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) amountPaise: number;
  @ApiPropertyOptional() @IsOptional() @IsString() receiptId?: string;
  @ApiProperty() @IsDateString() periodStart: string;
  @ApiProperty() @IsDateString() periodEnd: string;
  @ApiProperty() @IsDateString() chargedAt: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() renewal?: boolean;
}

export class RidePassAutopayDto {
  @ApiProperty({
    enum: [
      'none',
      'pending_authorization',
      'active',
      'cancel_at_period_end',
      'cancelled',
      'revoked',
      'failed',
    ],
  })
  @IsString() @IsIn([
    'none',
    'pending_authorization',
    'active',
    'cancel_at_period_end',
    'cancelled',
    'revoked',
    'failed',
  ])
  status: string;
  @ApiProperty() @IsBoolean() active: boolean;
  @ApiProperty() @IsBoolean() live: boolean;
  @ApiProperty() @IsBoolean() cancelAtPeriodEnd: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() autopayId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() provider?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() providerSubscriptionId?: string;
  @ApiProperty() @IsString() @MaxLength(64) planId: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) amountPaise: number;
  @ApiProperty({ enum: ['INR'] }) @IsString() @IsIn(['INR']) currency: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(1) maxCycles: number;
  @ApiPropertyOptional() @IsOptional() @IsDateString() startedAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() authorizedAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() cancelledAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() revokedAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() nextChargeAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() lastChargeAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() lastPaymentId?: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) retryCount: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(1) retryLimit: number;
  @ApiPropertyOptional() @IsOptional() @IsDateString() nextRetryAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() graceUntil?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() lastFailureReason?: string;
  @ApiPropertyOptional({ type: Object })
  @IsOptional() @IsObject() authorization?: Record<string, any>;
  @ApiPropertyOptional({ type: [RidePassAutopayChargeDto] })
  @IsOptional() @IsArray() @ValidateNested({ each: true })
  @Type(() => RidePassAutopayChargeDto) charges?: RidePassAutopayChargeDto[];
  @ApiProperty({ maxLength: 700 }) @IsString() @MaxLength(700) disclosure: string;
}

export class RidePassStatusDto {
  @ApiPropertyOptional() @IsOptional() @IsBoolean() enabled?: boolean;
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
  @ApiPropertyOptional({ type: RidePassTrialDto, description: 'P1.5 one-time trial eligibility/lifecycle' })
  @IsOptional() @ValidateNested() @Type(() => RidePassTrialDto) trial?: RidePassTrialDto;
  @ApiPropertyOptional({ type: RidePassAutopayDto, description: 'P1.5 UPI autopay mandate status' })
  @IsOptional() @ValidateNested() @Type(() => RidePassAutopayDto) autopay?: RidePassAutopayDto;
  @ApiPropertyOptional({ type: Object, description: 'P1.5 server-driven exact discount math' })
  @IsOptional() @IsObject() discountMath?: Record<string, any>;
  @ApiPropertyOptional({ type: Object, description: 'P1.5 server-driven trial/autopay disclosures' })
  @IsOptional() @IsObject() disclosures?: Record<string, any>;
}

export class RidePassSubscribeRequestDto {
  @ApiPropertyOptional() @IsOptional() @IsBoolean() autoRenew?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(128) paymentOrderId?: string;
  @ApiPropertyOptional({ enum: ['monthly', 'trial'], description: 'P1.5 plan choice (default monthly)' })
  @IsOptional() @IsString() @IsIn(['monthly', 'trial']) plan?: string;
  @ApiPropertyOptional({ description: 'P1.5 trial only: convert to monthly on verified autopay charge (default true)' })
  @IsOptional() @IsBoolean() autoConvert?: boolean;
}

// ---------------------------------------------------------------------------
// Combined Ride + Parcel (P2.2)
// ---------------------------------------------------------------------------

export class RideCombinedPointDto {
  @ApiProperty() @Type(() => Number) @IsNumber() @Min(-90) @Max(90) lat: number;
  @ApiProperty() @Type(() => Number) @IsNumber() @Min(-180) @Max(180) lng: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(160) label?: string;
  @ApiPropertyOptional({ description: '6-digit Indian pincode required for parcel pickup/drop' })
  @IsOptional() @IsString() @Matches(/^[1-9][0-9]{5}$/) pincode?: string;
}

export class RideCombinedParcelDto {
  @ApiPropertyOptional({ default: 'small_parcel' })
  @IsOptional() @IsString() @MaxLength(40) category?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(250) description?: string;
  @ApiProperty({ minimum: 0.01 })
  @Type(() => Number) @IsNumber() @Min(0.01) @Max(2000) weightKg: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(20) quantity?: number;
  @ApiPropertyOptional({ type: Object })
  @IsOptional() @IsObject() dimensionsCm?: Record<string, number>;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() fragile?: boolean;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() @Min(0) declaredValue?: number;
  @ApiPropertyOptional({ description: 'Must confirm no prohibited items when explicitly false is rejected' })
  @IsOptional() @IsBoolean() prohibitedAttestation?: boolean;
}

export class RideCombinedQuoteRequestDto {
  @ApiProperty({ type: RideCombinedPointDto })
  @ValidateNested() @Type(() => RideCombinedPointDto) pickup: RideCombinedPointDto;
  @ApiProperty({ type: RideCombinedPointDto })
  @ValidateNested() @Type(() => RideCombinedPointDto) drop: RideCombinedPointDto;
  @ApiPropertyOptional({ type: RideCombinedPointDto, description: 'Defaults to the ride drop' })
  @IsOptional() @ValidateNested() @Type(() => RideCombinedPointDto) parcelDrop?: RideCombinedPointDto;
  @ApiProperty({ enum: [...RIDE_VEHICLE_CLASSES] })
  @IsString() @IsIn([...RIDE_VEHICLE_CLASSES]) vehicleClass: string;
  @ApiPropertyOptional({ enum: [...RIDE_PAYMENT_MODES], default: 'online' })
  @IsOptional() @IsString() @IsIn([...RIDE_PAYMENT_MODES]) paymentMode?: string;
  @ApiProperty({ type: RideCombinedParcelDto })
  @ValidateNested() @Type(() => RideCombinedParcelDto) parcel: RideCombinedParcelDto;
  @ApiPropertyOptional() @IsOptional() @IsDateString() pickupSlotAt?: string;
}

export class RideCombinedContactDto {
  @ApiProperty() @IsString() @Length(2, 120) name: string;
  @ApiProperty({ example: '9876543210' })
  @IsString() @Matches(/^[6-9][0-9]{9}$/) phone: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) email?: string;
}

export class RideCombinedCreateRequestDto {
  @ApiProperty() @IsString() @Length(16, 4096) rideQuoteToken: string;
  @ApiProperty() @IsString() @Length(16, 4096) parcelQuoteToken: string;
  @ApiProperty({ type: RideCombinedContactDto })
  @ValidateNested() @Type(() => RideCombinedContactDto) contact: RideCombinedContactDto;
  @ApiProperty({ example: true }) @IsBoolean() termsAccepted: boolean;
  @ApiPropertyOptional({ enum: ['online', 'cash'], default: 'online' })
  @IsOptional() @IsString() @IsIn(['online', 'cash']) paymentMode?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) notes?: string;
}

export class RideCombinedFareBreakdownDto {
  @ApiProperty({ enum: ['INR'] }) @IsString() @IsIn(['INR']) currency: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) ridePayablePaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) fareBeforeDiscountPaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) rideDiscountPaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) parcelTotalPaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) combinedTotalPaise: number;
  @ApiProperty({ enum: ['additive_locked_legs'] })
  @IsString() @IsIn(['additive_locked_legs']) pricingRule: string;
  @ApiProperty() @IsString() @MaxLength(500) disclosure: string;
}

export class RideCombinedStepDto {
  @ApiProperty() @IsString() key: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(1) sequence: number;
  @ApiProperty({ enum: ['ride', 'parcel'] }) @IsString() @IsIn(['ride', 'parcel']) leg: string;
  @ApiProperty() @IsString() label: string;
  @ApiProperty() @IsString() otp: string;
  @ApiProperty() @IsBoolean() proof: boolean;
  @ApiProperty({ enum: ['completed', 'active', 'pending'] })
  @IsString() @IsIn(['completed', 'active', 'pending']) status: string;
}

export class RideCombinedDto {
  @ApiProperty() @IsString() combinedId: string;
  @ApiProperty() @IsString() rideId: string;
  @ApiProperty() @IsString() jobId: string;
  @ApiProperty({
    enum: [
      'searching_captain',
      'assigned',
      'in_progress',
      'ride_completed_waiting_parcel',
      'parcel_only_in_progress',
      'completed',
      'partially_completed',
      'cancelled',
    ],
  })
  @IsString() status: string;
  @ApiProperty() @IsString() rideStatus: string;
  @ApiProperty() @IsString() parcelStatus: string;
  @ApiProperty({ type: [RideCombinedStepDto] })
  @IsArray() @ValidateNested({ each: true }) @Type(() => RideCombinedStepDto)
  steps: RideCombinedStepDto[];
  @ApiProperty({ type: [Object] }) @IsArray() sequence: Record<string, any>[];
  @ApiProperty({ type: Object }) @IsObject() policy: Record<string, any>;
  @ApiProperty({ type: RideCombinedFareBreakdownDto })
  @ValidateNested() @Type(() => RideCombinedFareBreakdownDto) fareBreakdown: RideCombinedFareBreakdownDto;
  @ApiProperty() @IsString() @MaxLength(800) disclosure: string;
  @ApiProperty({ type: Object }) @IsObject() ride: Record<string, any>;
  @ApiProperty({ type: Object }) @IsObject() parcel: Record<string, any>;
  @ApiPropertyOptional() @IsOptional() @IsString() riderId?: string;
  @ApiPropertyOptional() @IsOptional() @IsObject() cancellation?: Record<string, any>;
  @ApiPropertyOptional() @IsOptional() @IsDateString() completedAt?: string;
  @ApiProperty() @IsDateString() createdAt: string;
  @ApiProperty() @IsDateString() updatedAt: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() replayed?: boolean;
}

export class RideCombinedQuoteResponseDto {
  @ApiProperty({ type: Object }) @IsObject() combinedQuote: Record<string, any>;
  @ApiProperty({ type: Object }) @IsObject() rideQuote: Record<string, any>;
  @ApiProperty({ type: Object }) @IsObject() parcelQuote: Record<string, any>;
  @ApiProperty() @Type(() => Number) @IsNumber() @Min(0) capacityKg: number;
  @ApiProperty({ enum: ['3W'] }) @IsString() deliveryVehicleClass: string;
  @ApiProperty({ type: RideCombinedFareBreakdownDto })
  @ValidateNested() @Type(() => RideCombinedFareBreakdownDto) breakdown: RideCombinedFareBreakdownDto;
  @ApiProperty({ type: [Object] }) @IsArray() sequence: Record<string, any>[];
  @ApiProperty({ type: Object }) @IsObject() policy: Record<string, any>;
  @ApiProperty() @IsString() @MaxLength(800) disclosure: string;
}

// ---------------------------------------------------------------------------
// Split fare (P2.1)
// ---------------------------------------------------------------------------

export class RideSplitInviteInputDto {
  @ApiPropertyOptional({ maxLength: 20, description: 'Invitee mobile number (hashed server-side; never stored raw)' })
  @IsOptional() @IsString() @MaxLength(20) phone?: string;
  @ApiPropertyOptional({ maxLength: 64, description: 'Pre-hashed invitee phone (SHA-256 hex)' })
  @IsOptional() @IsString() @MaxLength(64) phoneHash?: string;
  @ApiProperty({ minimum: 1 }) @Type(() => Number) @IsInt() @Min(1) sharePaise: number;
}

export class RideSplitCreateRequestDto {
  @ApiProperty({ type: [RideSplitInviteInputDto] })
  @IsArray() @ArrayMinSize(1) @ValidateNested({ each: true }) @Type(() => RideSplitInviteInputDto)
  invites: RideSplitInviteInputDto[];
}

export class RideSplitPayRequestDto {
  @ApiPropertyOptional({ description: 'Invite capability token from the shared split link' })
  @IsOptional() @IsString() @MaxLength(1024) inviteToken?: string;
}

export class RideSplitInviteViewDto {
  @ApiProperty() @IsString() inviteId: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(1) sharePaise: number;
  @ApiProperty({ enum: ['pending', 'paid', 'expired', 'failed', 'cancelled', 'refunded'] })
  @IsString() @IsIn(['pending', 'paid', 'expired', 'failed', 'cancelled', 'refunded']) status: string;
  @ApiProperty() @IsDateString() expiresAt: string;
  @ApiPropertyOptional() @IsOptional() @IsString() inviteToken?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() paymentLink?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() paymentId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() provider?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() providerOrderId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() providerPaymentId?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() paidAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() receiptId?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) refundedPaise?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() failureReason?: string;
}

export class RideSplitPaymentViewDto {
  @ApiProperty() @IsString() paymentId: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(1) amountPaise: number;
  @ApiProperty() @IsString() status: string;
  @ApiProperty() @IsString() provider: string;
  @ApiProperty() @IsString() providerOrderId: string;
  @ApiPropertyOptional() @IsOptional() @IsObject() checkout?: Record<string, any>;
  @ApiPropertyOptional() @IsOptional() @IsString() providerPaymentId?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() paidAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() receiptId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() failureReason?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) refundedPaise?: number;
}

export class RideSplitPlanDto {
  @ApiProperty() @IsString() splitId: string;
  @ApiProperty() @IsString() rideId: string;
  @ApiProperty({ enum: ['pending', 'paid', 'cancelled', 'failed'] })
  @IsString() @IsIn(['pending', 'paid', 'cancelled', 'failed']) status: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(1) totalPayablePaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) inviterSharePaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) inviterPaidPaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) inviterOutstandingPaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) invitedTotalPaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) invitedPaidPaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) collectedPaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) remainingPaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) totalRefundedPaise: number;
  @ApiProperty({ enum: ['inviter_covers'] }) @IsString() @IsIn(['inviter_covers']) failurePolicy: string;
  @ApiProperty({ enum: ['INR'] }) @IsString() @IsIn(['INR']) currency: string;
  @ApiProperty() @IsDateString() expiresAt: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() paidAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() cancelledAt?: string;
  @ApiProperty({ type: [RideSplitPaymentViewDto] })
  @IsArray() @ValidateNested({ each: true }) @Type(() => RideSplitPaymentViewDto)
  inviterPayments: RideSplitPaymentViewDto[];
  @ApiPropertyOptional({ type: RideSplitPaymentViewDto, nullable: true })
  @IsOptional() @IsObject() inviterPayment?: RideSplitPaymentViewDto | null;
  @ApiProperty({ type: [RideSplitInviteViewDto] })
  @IsArray() @ValidateNested({ each: true }) @Type(() => RideSplitInviteViewDto)
  invites: RideSplitInviteViewDto[];
  @ApiProperty({ type: [Object] }) @IsArray() refunds: Record<string, any>[];
  @ApiProperty({ maxLength: 700 }) @IsString() @MaxLength(700) disclosure: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() replayed?: boolean;
}

export class RideSplitInvitePaymentDto {
  @ApiProperty() @IsString() splitId: string;
  @ApiProperty() @IsString() rideId: string;
  @ApiPropertyOptional() @IsOptional() @IsString() inviteId?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) sharePaise?: number;
  @ApiProperty() @IsString() status: string;
  @ApiPropertyOptional() @IsOptional() @IsString() paymentId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() provider?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() providerOrderId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() providerPaymentId?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) amountPaise?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) outstandingPaise?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() currency?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() live?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() devMode?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsObject() checkout?: Record<string, any>;
  @ApiPropertyOptional() @IsOptional() @IsDateString() expiresAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() paidAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() receiptId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() disclosure?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() paid?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() replayed?: boolean;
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
