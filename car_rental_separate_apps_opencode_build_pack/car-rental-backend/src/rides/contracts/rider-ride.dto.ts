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
  RIDE_BOOKING_PAYMENT_MODES,
  RIDE_LEDGER_ENTRY_TYPES,
  RIDE_LINKED_ACCOUNT_KYC_VIEW_STATUSES,
  RIDE_LINKED_ACCOUNT_METHODS,
  RIDE_LINKED_ACCOUNT_STATUSES,
  RIDE_PAYMENT_MODES,
  RIDE_PAYOUT_SPEED_SLABS,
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
  @ApiPropertyOptional({ description: 'Alias of roadKm: trip distance in km.' })
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) tripDistanceKm?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() @Min(0) estimatedDurationMin?: number;
  @ApiProperty({ enum: [...RIDE_PAYMENT_MODES] })
  @IsString() @IsIn([...RIDE_PAYMENT_MODES]) paymentMode: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) fareSubtotalPaise?: number;
  @ApiPropertyOptional({ description: 'Gross fare before commission (alias of fareSubtotalPaise).' })
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) grossFarePaise?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) pickupCompensationPaise?: number;
  @ApiPropertyOptional({ description: 'Effective commission rate bps for this offer (e.g. 1500 = 15%).' })
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(10000) commissionBps?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) commissionPaise?: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) netEarningsPaise: number;
  @ApiPropertyOptional() @IsOptional() @IsObject() slabPreview?: Record<string, any>;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() approximate?: boolean;
  @ApiPropertyOptional({ enum: ['standard', 'rental'] })
  @IsOptional() @IsString() @IsIn(['standard', 'rental']) rideType?: string;
  @ApiPropertyOptional() @IsOptional() @IsObject() rentalSnapshot?: Record<string, any>;
  @ApiPropertyOptional({ type: Object, description: 'P2.2 combined Ride + Parcel offer summary (both legs, sequence, payout preview)' })
  @IsOptional() @IsObject() combined?: Record<string, any>;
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

export class RideNsfCarryOverRequestDto {
  @ApiPropertyOptional({ maxLength: 300, description: 'Optional pilot note for the NSF carry-over log.' })
  @IsOptional() @IsString() @MaxLength(300) note?: string;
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
  @ApiPropertyOptional({ description: 'Alias of todayEarningsPaise (net after commission).' })
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) todayNetEarningsPaise?: number;
  @ApiPropertyOptional({ description: 'Gross commission base fare for today IST completed trips.' })
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) todayGrossFarePaise?: number;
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

// ---------------------------------------------------------------------------
// Rider demand heatmap (coarse aggregated cells; no raw GPS/customer ids)
// ---------------------------------------------------------------------------

export class RiderDemandHeatmapPointDto {
  @ApiProperty() @Type(() => Number) @IsNumber() latitude: number;
  @ApiProperty() @Type(() => Number) @IsNumber() longitude: number;
}

export class RiderDemandHeatmapCellDto {
  @ApiProperty() @IsString() cellId: string;
  @ApiProperty({ enum: ['low', 'medium', 'high'] })
  @IsString() @IsIn(['low', 'medium', 'high']) demandLevel: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) demandCount: number;
  @ApiPropertyOptional({ minimum: 0, description: 'P1.3: projected pilot earnings in this cell for the window (paise)' })
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) projectedEarningsPaise?: number;
  @ApiPropertyOptional({ enum: ['low', 'medium', 'high'], description: 'P1.3: earnings tercile band across visible cells' })
  @IsOptional() @IsString() @IsIn(['low', 'medium', 'high']) earningsBand?: string;
  @ApiProperty({ type: [RiderDemandHeatmapPointDto] })
  @IsArray() @ValidateNested({ each: true }) @Type(() => RiderDemandHeatmapPointDto)
  polygon: RiderDemandHeatmapPointDto[];
}

export class RideHeatmapZoneSummaryDto {
  @ApiProperty() @IsString() zoneId: string;
  @ApiPropertyOptional() @IsOptional() @IsString() label?: string;
  @ApiPropertyOptional({ enum: ['low', 'medium', 'high'] })
  @IsOptional() @IsString() @IsIn(['low', 'medium', 'high']) demandLevel?: string;
  @ApiPropertyOptional({ type: RiderDemandHeatmapPointDto })
  @IsOptional() @ValidateNested() @Type(() => RiderDemandHeatmapPointDto)
  center?: RiderDemandHeatmapPointDto;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) demandCount: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) completedCount: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) avgNetEarningsPaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) projectedEarningsPaise: number;
}

export class RiderDemandHeatmapDto {
  @ApiProperty() @Type(() => Number) @IsInt() @Min(1) ttlSec: number;
  @ApiProperty({ type: [RiderDemandHeatmapCellDto] })
  @IsArray() @ValidateNested({ each: true }) @Type(() => RiderDemandHeatmapCellDto)
  cells: RiderDemandHeatmapCellDto[];
  @ApiPropertyOptional({ type: [RideHeatmapZoneSummaryDto] })
  @IsOptional() @IsArray() zoneSummaries?: RideHeatmapZoneSummaryDto[];
  @ApiPropertyOptional({ description: 'P1.3: k-anonymity minimum cell demand applied' })
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) minCellCount?: number;
  @ApiPropertyOptional({ description: 'P1.3: cells suppressed below the k-anonymity threshold' })
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) suppressedCellCount?: number;
}

// ---------------------------------------------------------------------------
// Rider instant payout + schedule + earnings statement (P1.1)
// ---------------------------------------------------------------------------

export class RidePayoutInstantRequestDto {
  @ApiPropertyOptional({
    description:
      'Gross amount in paise to withdraw from settled payable balance. Omit to withdraw the full available balance.',
    minimum: 1,
  })
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) amountPaise?: number;

  @ApiPropertyOptional({
    enum: [...RIDE_PAYOUT_SPEED_SLABS],
    description:
      'Payout speed slab: instant_15m (priority ~15 minutes, flat configured fee), t_plus_1 (next day, free) or t_plus_2 (standard, free). Max 1 request per IST day.',
  })
  @IsOptional() @IsString() @IsIn([...RIDE_PAYOUT_SPEED_SLABS]) speedSlab?: string;

  @ApiPropertyOptional({
    enum: ['standard', 'same_day', 'instant', ...RIDE_PAYOUT_SPEED_SLABS],
    description: 'Legacy alias accepted for backwards compatibility (standard -> t_plus_1, instant/same_day -> instant_15m).',
  })
  @IsOptional() @IsString() @IsIn(['standard', 'same_day', 'instant', ...RIDE_PAYOUT_SPEED_SLABS]) payoutSpeed?: string;
}

export class RidePayoutSlabOptionDto {
  @ApiProperty({ enum: [...RIDE_PAYOUT_SPEED_SLABS] }) @IsString() speedSlab: string;
  @ApiProperty() @IsString() label: string;
  @ApiProperty() @IsString() arrivalLabel: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) feePaise: number;
  @ApiProperty() @IsBoolean() available: boolean;
  @ApiPropertyOptional({ enum: [...RIDE_PAYOUT_SPEEDS] }) @IsOptional() @IsString() providerSpeed?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() disclosure?: string;
}

export class RidePayoutScheduleRequestDto {
  @ApiProperty({ enum: ['manual', 'daily', 'weekly'] })
  @IsString() @IsIn(['manual', 'daily', 'weekly']) schedule: string;

  @ApiPropertyOptional({ description: 'Enable auto payout (default true for daily/weekly; manual always disabled)' })
  @IsOptional() @IsBoolean() enabled?: boolean;

  @ApiPropertyOptional({ minimum: 0, maximum: 6, description: 'IST weekday for weekly schedules (0=Sunday..6=Saturday)' })
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(6) weeklyDay?: number;

  @ApiPropertyOptional({ minimum: 0, description: 'Only auto-pay when available balance reaches this paise amount' })
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) minAmountPaise?: number;
}

export class RidePayoutScheduleDto {
  @ApiProperty() @IsString() riderId: string;
  @ApiProperty({ enum: ['manual', 'daily', 'weekly'] }) @IsString() @IsIn(['manual', 'daily', 'weekly']) schedule: string;
  @ApiProperty() @IsBoolean() enabled: boolean;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(6) weeklyDay?: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) minAmountPaise: number;
  @ApiPropertyOptional() @IsOptional() @IsDateString() nextRunAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() lastRunAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() lastPayoutId?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() updatedAt?: string;
}

export class RidePayoutRequestDto {
  @ApiProperty() @IsString() payoutId: string;
  @ApiProperty() @IsString() riderId: string;
  @ApiProperty({ description: 'Gross withdrawable amount reserved from settled payable balance (paise)' })
  @Type(() => Number) @IsInt() @Min(0) amountPaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) feePaise: number;
  @ApiProperty({ description: 'Amount actually transferred by the provider (amount - fee)' })
  @Type(() => Number) @IsInt() @Min(0) netPayoutPaise: number;
  @ApiProperty({ enum: ['INR'] }) @IsString() @IsIn(['INR']) currency: string;
  @ApiProperty({ enum: ['requested', 'processing', 'paid', 'failed', 'cancelled'] })
  @IsString() @IsIn(['requested', 'processing', 'paid', 'failed', 'cancelled']) status: string;
  @ApiProperty() @IsString() payoutSpeed: string;
  @ApiPropertyOptional({ enum: [...RIDE_PAYOUT_SPEED_SLABS] })
  @IsOptional() @IsString() @IsIn([...RIDE_PAYOUT_SPEED_SLABS]) speedSlab?: string;
  @ApiPropertyOptional({ description: 'Earliest release time for T+1/T+2 slabs (ISO datetime)' })
  @IsOptional() @IsDateString() eligibleAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() freeInstantApplied?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) provider?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(160) providerReference?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() live?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() devMode?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) disclosure?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) failureReason?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() ledgerEntryId?: string;
  @ApiProperty() @IsDateString() requestedAt: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() settledAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() updatedAt?: string;
}

export class RidePayoutListDto {
  @ApiProperty({ type: [RidePayoutRequestDto] })
  @IsArray() items: RidePayoutRequestDto[];
  @ApiProperty({ type: RidePayoutScheduleDto })
  schedule: RidePayoutScheduleDto;
  @ApiProperty({ description: 'Settled payable minus pending payout reservations (paise)' })
  @Type(() => Number) @IsInt() @Min(0) availablePaise: number;
  @Type(() => Number) @IsInt() @Min(0) pendingPaise: number;
  @Type(() => Number) @IsInt() @Min(0) payablePaise: number;
  @Type(() => Number) @IsInt() @Min(0) minAmountPaise: number;
  @Type(() => Number) @IsInt() @Min(0) maxAmountPaise: number;
  @Type(() => Number) @IsInt() @Min(0) maxPerDay: number;
  @Type(() => Number) @IsInt() @Min(0) payoutsToday: number;
  @Type(() => Number) @IsInt() @Min(0) estimatedFeePaise: number;
  @Type(() => Number) @IsInt() @Min(0) estNetPayoutPaise: number;
  @IsBoolean() freeInstantApplied: boolean;
  @IsBoolean() instantPayoutEnabled: boolean;
  @ApiPropertyOptional({ enum: [...RIDE_PAYOUT_SPEED_SLABS] })
  @IsOptional() @IsString() @IsIn([...RIDE_PAYOUT_SPEED_SLABS]) defaultSlab?: string;
  @ApiPropertyOptional({ description: 'Next IST midnight when the daily quota resets (ISO datetime with offset)' })
  @IsOptional() @IsDateString() nextAllowedAt?: string;
  @ApiPropertyOptional({ type: Object, description: 'Daily request quota snapshot (used, max, remaining, resetsAt)' })
  @IsOptional() @IsObject() dailyQuota?: Record<string, any>;
  @ApiPropertyOptional({ type: [RidePayoutSlabOptionDto] })
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => RidePayoutSlabOptionDto)
  speedSlabs?: RidePayoutSlabOptionDto[];
  @ApiPropertyOptional({ description: 'Configured flat instant-payout fee (paise)' })
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) instantPayoutFeePaise?: number;
  @ApiProperty({ type: [String] })
  @IsArray() @IsString({ each: true }) blockers: string[];
}

export class RideStatementQueryDto {
  @ApiPropertyOptional({ description: 'Inclusive start ISO datetime (default start of current IST month)' })
  @IsOptional() @IsDateString() from?: string;
  @ApiPropertyOptional({ description: 'Exclusive end ISO datetime (default tomorrow IST)' })
  @IsOptional() @IsDateString() to?: string;
  @ApiPropertyOptional({ enum: ['json', 'csv'], default: 'json' })
  @IsOptional() @IsString() @IsIn(['json', 'csv']) format?: string;
}

export class RideStatementEntryDto {
  @ApiProperty() @IsString() entryId: string;
  @ApiProperty() @IsString() type: string;
  @ApiProperty() @IsString() label: string;
  @Type(() => Number) @IsInt() amountPaise: number;
  @Type(() => Number) @IsInt() balanceAfterPaise: number;
  @ApiPropertyOptional() @IsOptional() @IsString() rideId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) description?: string;
  @ApiProperty() @IsDateString() occurredAt: string;
}

export class RideStatementTotalsDto {
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) grossFarePaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) commissionPaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() netRideEarningsPaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() bonusesPaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) freeDayCommissionSavedPaise: number;
  @ApiProperty({ description: 'Signed saving vs flat 15% commission (positive = pilot saved)' })
  @Type(() => Number) @IsInt() slabSavingsVs15Paise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) penaltiesPaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() adjustmentsPaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) payoutFeesPaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) payoutsPaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) rideCount: number;
}

export class RideStatementDto {
  @ApiProperty() @IsString() riderId: string;
  @ApiProperty({ enum: ['INR'] }) @IsString() @IsIn(['INR']) currency: string;
  @ApiProperty() @IsDateString() from: string;
  @ApiProperty() @IsDateString() to: string;
  @ApiProperty() @IsDateString() generatedAt: string;
  @Type(() => Number) @IsInt() openingBalancePaise: number;
  @Type(() => Number) @IsInt() closingBalancePaise: number;
  @Type(() => Number) @IsInt() ledgerNetChangePaise: number;
  @ApiProperty({ type: RideStatementTotalsDto })
  totals: RideStatementTotalsDto;
  @ApiProperty({ type: [RideStatementEntryDto] })
  @IsArray() entries: RideStatementEntryDto[];
  @ApiPropertyOptional() @IsOptional() @IsString() filename?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() contentType?: string;
  @ApiPropertyOptional({ type: 'number' }) @IsOptional() @Type(() => Number) @IsInt() @Min(0) rowCount?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() csv?: string;
}

// ---------------------------------------------------------------------------
// Referrals + joining bonus (P1.2)
// ---------------------------------------------------------------------------

export class RideReferralApplyRequestDto {
  @ApiProperty({ maxLength: 32, description: 'Referrer code (8 chars; dashes/spaces tolerated)' })
  @IsString() @MaxLength(32) code: string;

  @ApiPropertyOptional({ maxLength: 200, description: 'Device fingerprint (hashed server-side, never stored raw)' })
  @IsOptional() @IsString() @MaxLength(200) deviceFingerprint?: string;

  @ApiPropertyOptional({ maxLength: 20, description: 'Referee phone (hashed server-side, never stored raw)' })
  @IsOptional() @IsString() @MaxLength(20) phone?: string;

  @ApiPropertyOptional({ enum: [...RIDE_VEHICLE_CLASSES], description: 'Pilot referee vehicle class (drives vehicle-type referral tier)' })
  @IsOptional() @IsString() @IsIn([...RIDE_VEHICLE_CLASSES]) vehicleClass?: string;

  @ApiPropertyOptional({ enum: [...RIDE_VEHICLE_CLASSES], description: 'Alias of vehicleClass' })
  @IsOptional() @IsString() @IsIn([...RIDE_VEHICLE_CLASSES]) vehicleType?: string;

  @ApiPropertyOptional({ enum: [...RIDE_VEHICLE_CLASSES], isArray: true, description: 'Pilot referee vehicle classes; first recognised class selects the tier' })
  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsString({ each: true }) @IsIn([...RIDE_VEHICLE_CLASSES], { each: true }) vehicleClasses?: string[];
}

export class RideReferralEventDto {
  @ApiProperty() @IsString() eventId: string;
  @ApiProperty() @IsString() code: string;
  @ApiProperty({ enum: ['captain', 'customer'] }) @IsString() @IsIn(['captain', 'customer']) referrerType: string;
  @ApiProperty({ enum: ['captain', 'customer'] }) @IsString() @IsIn(['captain', 'customer']) refereeType: string;
  @ApiProperty({ enum: ['referrer', 'referee'] }) @IsString() @IsIn(['referrer', 'referee']) relation: string;
  @ApiProperty({ enum: ['pending', 'qualified', 'rewarded', 'rejected'] })
  @IsString() @IsIn(['pending', 'qualified', 'rewarded', 'rejected']) status: string;
  @ApiProperty() @IsString() qualificationRule: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) qualificationProgress: number;
  @ApiProperty({ description: 'Qualifying trips (pilot) or paid rides (customer) required' })
  @Type(() => Number) @IsInt() @Min(0) qualificationRequired: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) referrerRewardPaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) refereeRewardPaise: number;
  @ApiPropertyOptional() @IsOptional() @IsDateString() qualifiedAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() rewardedAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) rejectionReason?: string;
  @ApiPropertyOptional({ type: 'boolean' }) @IsOptional() @IsBoolean() replayed?: boolean;
  @ApiProperty() @IsDateString() createdAt: string;
}

export class RideReferralShareDto {
  @ApiProperty() @IsString() code: string;
  @ApiProperty() @IsString() deepLink: string;
  @ApiProperty() @IsString() message: string;
}

export class RideReferralSummaryDto {
  @ApiProperty() @IsString() code: string;
  @ApiProperty() @IsString() deepLink: string;
  @ApiProperty() @IsString() shareMessage: string;
  @ApiProperty({ type: RideReferralShareDto })
  share: RideReferralShareDto;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) invitedCount: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) pendingCount: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) qualifiedCount: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) rewardedCount: number;
  @ApiProperty({ description: 'Total referral/joining rewards credited to the viewer (paise)' })
  @Type(() => Number) @IsInt() @Min(0) totalRewardedPaise: number;
  @ApiProperty({ description: 'Joining bonuses credited to the viewer as referee (paise)' })
  @Type(() => Number) @IsInt() @Min(0) joiningBonusPaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) captainQualifyTrips: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) captainQualifyWindowDays: number;
  @ApiProperty({ type: [RideReferralEventDto] })
  @IsArray() events: RideReferralEventDto[];
}

// ---------------------------------------------------------------------------
// Scheduled rides + shift planner (P1.3)
// ---------------------------------------------------------------------------

export class RideScheduledPreviewDto {
  @ApiProperty() @IsString() rideId: string;
  @ApiProperty() @IsDateString() scheduledAt: string;
  @ApiProperty() @IsString() status: string;
  @ApiProperty({ enum: [...RIDE_VEHICLE_CLASSES] }) @IsString() @IsIn([...RIDE_VEHICLE_CLASSES]) vehicleClass: string;
  @ApiProperty() @IsString() pickupAreaLabel: string;
  @ApiPropertyOptional() @IsOptional() @IsString() dropAreaLabel?: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) stopsCount: number;
  @ApiPropertyOptional({ description: 'Locked customer fare total (paise) from the quote snapshot' })
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) estimatedTotalPaise?: number;
}

export class RideShiftWindowDto {
  @ApiProperty({ minimum: 0, maximum: 6, description: 'IST weekday 0=Sunday..6=Saturday' })
  @Type(() => Number) @IsInt() @Min(0) @Max(6) dayOfWeek: number;
  @ApiProperty({ minimum: 0, maximum: 23 }) @Type(() => Number) @IsInt() @Min(0) @Max(23) startHour: number;
  @ApiProperty({ minimum: 1, maximum: 24 }) @Type(() => Number) @IsInt() @Min(1) @Max(24) endHour: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) zoneId?: string;
}

export class RideShiftPlanDto {
  @ApiProperty() @IsString() riderId: string;
  @ApiProperty({ type: [RideShiftWindowDto] })
  @IsArray() @ValidateNested({ each: true }) @Type(() => RideShiftWindowDto)
  windows: RideShiftWindowDto[];
  @IsBoolean() remindersEnabled: boolean;
  @ApiPropertyOptional() @IsOptional() @IsDateString() lastReminderAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() updatedAt?: string;
}

export class RideShiftPlanUpsertDto {
  @ApiProperty({ type: [RideShiftWindowDto], maxItems: 14 })
  @IsArray() @ArrayMaxSize(14) @ValidateNested({ each: true }) @Type(() => RideShiftWindowDto)
  windows: RideShiftWindowDto[];

  @ApiPropertyOptional() @IsOptional() @IsBoolean() remindersEnabled?: boolean;
}

export class RideShiftSuggestionDto {
  @ApiProperty({ minimum: 0, maximum: 6 }) @Type(() => Number) @IsInt() @Min(0) @Max(6) dayOfWeek: number;
  @ApiProperty({ minimum: 0, maximum: 23 }) @Type(() => Number) @IsInt() @Min(0) @Max(23) hourIst: number;
  @ApiProperty() @IsString() windowLabel: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) demandCount: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) completedCount: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) avgNetEarningsPaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) expectedEarningsPaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() score: number;
}

export class RideShiftSuggestionsDto {
  @ApiProperty() @IsDateString() generatedAt: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(1) windowDays: number;
  @ApiProperty({ type: [RideShiftSuggestionDto] })
  @IsArray() suggestions: RideShiftSuggestionDto[];
}
