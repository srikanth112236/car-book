import { Type } from 'class-transformer';
import {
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
import { RIDE_OTP_PATTERN } from './common.dto';
import { RideDto } from './ride.dto';
import {
  RIDE_LEDGER_ENTRY_TYPES,
  RIDE_PAYMENT_MODES,
  RIDE_VEHICLE_CLASSES,
} from './ride-domain';

// ---------------------------------------------------------------------------
// Offers / assignment
// ---------------------------------------------------------------------------

export class RideOfferDto {
  @ApiProperty() @IsString() offerId: string;
  @ApiProperty() @IsString() rideId: string;
  @ApiProperty({ enum: [...RIDE_VEHICLE_CLASSES] })
  @IsString() @IsIn([...RIDE_VEHICLE_CLASSES]) vehicleClass: string;
  @ApiProperty() @IsDateString() expiresAt: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) pickupAreaLabel?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) dropAreaLabel?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() @Min(0) pickupDistanceKm?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() @Min(0) roadKm?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() @Min(0) estimatedDurationMin?: number;
  @ApiProperty({ enum: [...RIDE_PAYMENT_MODES] })
  @IsString() @IsIn([...RIDE_PAYMENT_MODES]) paymentMode: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) fareSubtotalPaise?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) pickupCompensationPaise?: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) netEarningsPaise: number;
  @ApiPropertyOptional() @IsOptional() @IsObject() slabPreview?: Record<string, any>;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() approximate?: boolean;
}

export class RideOfferDeclineDto {
  @ApiProperty({ maxLength: 64 }) @IsString() @MaxLength(64) reasonCode: string;
}

export class RideAssignmentDto {
  @ApiProperty() @IsString() assignmentId: string;
  @ApiProperty() @IsString() rideId: string;
  @ApiProperty() @IsString() @Length(16, 512) leaseToken: string;
  @ApiProperty() @IsDateString() leaseExpiresAt: string;
  @ApiPropertyOptional({ type: RideDto })
  @IsOptional() @ValidateNested() @Type(() => RideDto) ride?: RideDto;
}

// ---------------------------------------------------------------------------
// Trip actions
// ---------------------------------------------------------------------------

export class RideArrivalDto {
  @ApiProperty() @Type(() => Number) @IsNumber() @Min(-90) @Max(90) lat: number;
  @ApiProperty() @Type(() => Number) @IsNumber() @Min(-180) @Max(180) lng: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() @Min(0) accuracyM?: number;
  @ApiPropertyOptional() @IsOptional() @IsDateString() capturedAt?: string;
}

export class RideOtpVerifyDto {
  @ApiProperty({ pattern: '^[0-9]{4,6}$' })
  @IsString() @Matches(RIDE_OTP_PATTERN) otp: string;

  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() @Min(-90) @Max(90) lat?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() @Min(-180) @Max(180) lng?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) photoRef?: string;
}

// ---------------------------------------------------------------------------
// End-of-ride payment
// ---------------------------------------------------------------------------

export class RidePaymentModeSelectDto {
  @ApiProperty({ enum: [...RIDE_PAYMENT_MODES] })
  @IsString() @IsIn([...RIDE_PAYMENT_MODES]) mode: string;

  @ApiPropertyOptional()
  @IsOptional() @IsBoolean() confirmedCashReceived?: boolean;
}

export class RidePaymentQrRequestDto {
  @ApiPropertyOptional({ minimum: 60, maximum: 3600 })
  @IsOptional() @Type(() => Number) @IsInt() @Min(60) @Max(3600) ttlSeconds?: number;

  @ApiPropertyOptional({
    default: false,
    description: 'Force replacement of the active QR (old QR is expired provider-side).',
  })
  @IsOptional() @IsBoolean() regenerate?: boolean;

  @ApiPropertyOptional({ default: false, description: 'Expire the current QR instead of creating one.' })
  @IsOptional() @IsBoolean() expire?: boolean;

  @ApiPropertyOptional({ enum: ['create', 'regenerate', 'expire'], default: 'create' })
  @IsOptional() @IsString() @IsIn(['create', 'regenerate', 'expire']) action?: string;
}

export class RideCashCollectionConfirmDto {
  @ApiPropertyOptional({
    description:
      'Optional driver note about cash handover. The collected amount is always server-derived from the locked fare snapshot; client amount fields are rejected.',
    maxLength: 300,
  })
  @IsOptional() @IsString() @MaxLength(300) note?: string;
}

// ---------------------------------------------------------------------------
// Rider finance / compliance
// ---------------------------------------------------------------------------

export class RiderFinanceSummaryDto {
  @ApiPropertyOptional({ enum: ['INR'] }) @IsOptional() @IsString() @IsIn(['INR']) currency?: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) payablePaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) duesPaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) todayEarningsPaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) todayRideCount: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) todayCommissionPaise?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) slabNumber?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) rateBps?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) nextSlabRidesRemaining?: number;
  @ApiPropertyOptional({ minimum: 0, maximum: 100 })
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(100) onlineSharePct?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) rollingWindowRides?: number;
  @ApiProperty({ enum: ['standard', 'online_only'] })
  @IsString() @IsIn(['standard', 'online_only']) paymentPolicy: string;
  @ApiPropertyOptional({ enum: ['FULL', 'ONLINE_ONLY'] })
  @IsOptional() @IsString() @IsIn(['FULL', 'ONLINE_ONLY']) paymentPolicyLabel?: string;
  @ApiPropertyOptional() @IsOptional() @IsObject() duesCaps?: Record<string, any>;
  @ApiPropertyOptional() @IsOptional() @IsObject() instantPayout?: Record<string, any>;
  @ApiPropertyOptional({ type: [Object] })
  @IsOptional() @IsArray() commissionSlabs?: Record<string, any>[];
  @ApiPropertyOptional() @IsOptional() @IsObject() onlinePolicy?: Record<string, any>;
}

export class RiderLedgerEntryDto {
  @ApiProperty() @IsString() entryId: string;
  @ApiProperty() @IsString() riderId: string;
  @ApiProperty({ enum: [...RIDE_LEDGER_ENTRY_TYPES] })
  @IsString() @IsIn([...RIDE_LEDGER_ENTRY_TYPES]) type: string;
  @ApiProperty({ description: 'Signed integer paise: positive credit (payable), negative debit.' })
  @Type(() => Number) @IsInt() amountPaise: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() balanceAfterPaise?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() rideId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() referenceType?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() referenceId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) description?: string;
  @ApiProperty() @IsDateString() occurredAt: string;
}

export class RiderComplianceDto {
  @ApiProperty() @IsString() riderId: string;
  @ApiProperty({ enum: ['standard', 'online_only'] })
  @IsString() @IsIn(['standard', 'online_only']) paymentPolicy: string;
  @ApiPropertyOptional({ enum: ['FULL', 'ONLINE_ONLY'] })
  @IsOptional() @IsString() @IsIn(['FULL', 'ONLINE_ONLY']) paymentPolicyLabel?: string;
  @ApiPropertyOptional({ enum: ['standard', 'online_only'] })
  @IsOptional() @IsString() @IsIn(['standard', 'online_only']) rollingPaymentPolicy?: string;
  @ApiPropertyOptional({ minimum: 0, maximum: 100 })
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(100) onlineSharePct?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) rollingWindowRides?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) payablePaise?: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) duesPaise: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(10000) slabOverrideRateBps?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() onlineOnlyOverride?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsObject() duesCaps?: Record<string, any>;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) reason?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() updatedAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() cooldownUntil?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() cooldownActive?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() cooldownReason?: string;
}

export class RiderComplianceUpdateDto {
  @ApiPropertyOptional({ minimum: 0, maximum: 10000 })
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(10000) slabOverrideRateBps?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() onlineOnlyOverride?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() clearOverrides?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsDateString() cooldownUntil?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() clearCooldown?: boolean;
  @ApiProperty({ minLength: 5, maxLength: 500 })
  @IsString() @Length(5, 500) reason: string;
}

export class RiderLedgerAdjustmentDto {
  @ApiProperty({ enum: ['incentive', 'penalty', 'adjustment'] })
  @IsString() @IsIn(['incentive', 'penalty', 'adjustment']) type: string;
  @ApiProperty({ description: 'Signed integer paise; positive credit, negative debit.' })
  @Type(() => Number) @IsInt() amountPaise: number;
  @ApiProperty({ minLength: 5, maxLength: 500 })
  @IsString() @Length(5, 500) reason: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) referenceId?: string;
}
