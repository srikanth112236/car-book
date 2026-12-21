import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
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
  RIDE_LINKED_ACCOUNT_KYC_VIEW_STATUSES,
  RIDE_LINKED_ACCOUNT_METHODS,
  RIDE_LINKED_ACCOUNT_STATUSES,
  RIDE_PAYMENT_MODES,
  RIDE_PAYOUT_SPEEDS,
  RIDE_VEHICLE_CLASSES,
} from './ride-domain';
import {
  RIDE_PENALTY_DECISIONS,
  RIDE_PENALTY_STATUSES,
  RIDE_PENALTY_TYPES,
} from '../penalties/ride-penalty.rules';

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

  @ApiPropertyOptional({
    enum: [...RIDE_PAYOUT_SPEEDS],
    description:
      'Optional rider payout speed for online/company_qr: standard (gateway cycle T+1/T+2, free, default), same_day or instant (fee/free-instant policy applies; requires RIDES_INSTANT_PAYOUT_ENABLED and provider gates).',
  })
  @IsOptional() @IsString() @IsIn([...RIDE_PAYOUT_SPEEDS]) payoutSpeed?: string;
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
  @ApiPropertyOptional({
    type: Object,
    description:
      'Per-rider dues cap override in integer paise: { softPaise?, hardPaise? } (non-negative safe integers, softPaise <= hardPaise; replaces the previous override).',
  })
  @IsOptional() @IsObject() duesCaps?: Record<string, any>;
  @ApiPropertyOptional({
    description: 'Clear the rider dues cap override (restores vehicle-class default caps).',
  })
  @IsOptional() @IsBoolean() clearDuesCaps?: boolean;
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

// ---------------------------------------------------------------------------
// Rider driver penalties + appeal (Phase 6.3)
// ---------------------------------------------------------------------------

export class RidePenaltyDto {
  @ApiProperty() @IsString() penaltyId: string;
  @ApiProperty() @IsString() riderId: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) rideId?: string;
  @ApiProperty({ enum: [...RIDE_PENALTY_TYPES] })
  @IsString() @IsIn([...RIDE_PENALTY_TYPES]) type: string;
  @ApiProperty({ enum: [...RIDE_PENALTY_STATUSES] })
  @IsString() @IsIn([...RIDE_PENALTY_STATUSES]) status: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) amountPaise: number;
  @ApiProperty({ enum: ['INR'] }) @IsString() @IsIn(['INR']) currency: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(64) reasonCode?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(64) rideStatus?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) cooldownMinutes?: number;
  @ApiPropertyOptional() @IsOptional() @IsDateString() cooldownUntil?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() ledgerEntryId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() reversalEntryId?: string;
  @ApiPropertyOptional({ type: [String] })
  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsString({ each: true }) evidenceRefs?: string[];
  @ApiPropertyOptional() @IsOptional() @IsObject() policySnapshot?: Record<string, any>;
  @ApiPropertyOptional() @IsOptional() @IsDateString() appealDeadlineAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) appealReason?: string;
  @ApiPropertyOptional({ type: [String] })
  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsString({ each: true }) appealEvidenceRefs?: string[];
  @ApiPropertyOptional() @IsOptional() @IsDateString() appealSubmittedAt?: string;
  @ApiPropertyOptional({ enum: [...RIDE_PENALTY_DECISIONS] })
  @IsOptional() @IsString() @IsIn([...RIDE_PENALTY_DECISIONS]) appealDecision?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() appealResolvedAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() appealResolvedBy?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) appealResolutionNote?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() upheldAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() waivedAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() createdAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() updatedAt?: string;
}

export class RidePenaltyListQueryDto {
  @ApiPropertyOptional({ enum: [...RIDE_PENALTY_STATUSES] })
  @IsOptional() @IsString() @IsIn([...RIDE_PENALTY_STATUSES]) status?: string;
  @ApiPropertyOptional({ enum: [...RIDE_PENALTY_TYPES] })
  @IsOptional() @IsString() @IsIn([...RIDE_PENALTY_TYPES]) type?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) riderId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) rideId?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) limit?: number;
}

export class RidePenaltyAppealDto {
  @ApiProperty({ minLength: 10, maxLength: 500 })
  @IsString() @Length(10, 500) reason: string;
  @ApiPropertyOptional({ type: [String] })
  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsString({ each: true }) evidenceRefs?: string[];
}

export class RidePenaltyResolveDto {
  @ApiProperty({ enum: [...RIDE_PENALTY_DECISIONS] })
  @IsString() @IsIn([...RIDE_PENALTY_DECISIONS]) decision: string;
  @ApiProperty({ minLength: 5, maxLength: 500 })
  @IsString() @Length(5, 500) note: string;
}

// ---------------------------------------------------------------------------
// Rider linked account / KYC (Phase 5.1)
// ---------------------------------------------------------------------------

export class RiderLinkedAccountOnboardDto {
  @ApiProperty({ enum: [...RIDE_LINKED_ACCOUNT_METHODS], description: 'Payout destination method' })
  @IsString() @IsIn([...RIDE_LINKED_ACCOUNT_METHODS]) method: string;

  @ApiProperty({ minLength: 2, maxLength: 120 })
  @IsString() @Length(2, 120) accountHolderName: string;

  @ApiPropertyOptional({ description: 'Bank account number (bank method only; 6-18 digits)' })
  @IsOptional() @IsString() @Matches(/^[0-9]{6,18}$/) accountNumber?: string;

  @ApiPropertyOptional({ description: 'IFSC code (bank method only)' })
  @IsOptional() @IsString() @Matches(/^[A-Za-z]{4}0[A-Za-z0-9]{6}$/) ifscCode?: string;

  @ApiPropertyOptional({ description: 'UPI id (upi method only)' })
  @IsOptional() @IsString() @Matches(/^[A-Za-z0-9._-]{2,80}@[A-Za-z0-9.-]{2,80}$/) upiId?: string;
}

export class RiderLinkedAccountDto {
  @ApiProperty() @IsString() riderId: string;
  @ApiProperty({ enum: [...RIDE_LINKED_ACCOUNT_STATUSES] })
  @IsString() @IsIn([...RIDE_LINKED_ACCOUNT_STATUSES]) status: string;
  @ApiProperty({ enum: [...RIDE_LINKED_ACCOUNT_KYC_VIEW_STATUSES] })
  @IsString() @IsIn([...RIDE_LINKED_ACCOUNT_KYC_VIEW_STATUSES]) kycStatus: string;
  @ApiProperty({ description: 'True only when a live provider-verified linked account is ready for payouts' })
  @IsBoolean() payoutReady: boolean;
  @ApiProperty({ type: [String], description: 'Fail-closed payout blockers (empty only when payoutReady=true)' })
  @IsArray() @IsString({ each: true }) blockers: string[];
  @ApiPropertyOptional({ enum: [...RIDE_LINKED_ACCOUNT_METHODS] })
  @IsOptional() @IsString() @IsIn([...RIDE_LINKED_ACCOUNT_METHODS]) method?: string;
  @ApiPropertyOptional({ description: 'Masked payout destination (never raw bank/UPI details)' })
  @IsOptional() @IsString() @MaxLength(160) destinationMasked?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(160) accountHolderNameMasked?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) provider?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(160) providerAccountId?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() live?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() devMode?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) disclosure?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() kycVerifiedAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) kycRejectionReason?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() createdAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() updatedAt?: string;
}

// ---------------------------------------------------------------------------
// Smooth-driver signal ingestion (Phase 6.5; stored only, no enforcement)
// ---------------------------------------------------------------------------

export class RideSmoothDriverSignalItemDto {
  @ApiProperty({ enum: ['harsh_brake', 'harsh_acceleration', 'sharp_turn', 'speeding', 'smooth'] })
  @IsString() @IsIn(['harsh_brake', 'harsh_acceleration', 'sharp_turn', 'speeding', 'smooth']) type: string;
  @ApiProperty() @IsDateString() occurredAt: string;
  @ApiPropertyOptional({ minimum: 0, maximum: 300 })
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(300) speedKmh?: number;
  @ApiPropertyOptional({ minimum: 0, maximum: 100 })
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(100) magnitude?: number;
}

export class RideSmoothDriverSignalRequestDto {
  @ApiProperty({ type: [RideSmoothDriverSignalItemDto], minItems: 1, maxItems: 50 })
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(50)
  @ValidateNested({ each: true }) @Type(() => RideSmoothDriverSignalItemDto)
  signals: RideSmoothDriverSignalItemDto[];
}

export class RideSmoothDriverSignalAckDto {
  @ApiProperty() @IsBoolean() ok: boolean;
  @ApiProperty() @IsString() rideId: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) acceptedCount: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) receivedCount: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) duplicateCount: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) storedCount: number;
  @ApiProperty({ enum: ['none'] }) @IsString() @IsIn(['none']) enforcement: string;
  @ApiProperty({ maxLength: 500 }) @IsString() @MaxLength(500) disclosure: string;
}
