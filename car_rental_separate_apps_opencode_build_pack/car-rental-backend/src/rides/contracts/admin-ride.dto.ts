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
import { RIDE_PINCODE_PATTERN } from './common.dto';
import { RideDto } from './ride.dto';
import { RiderLedgerEntryDto } from './rider-ride.dto';
import {
  RIDE_PAYMENT_MODES,
  RIDE_PAYOUT_SPEEDS,
  RIDE_SETTLEMENT_MODES,
  RIDE_VEHICLE_CLASSES,
} from './ride-domain';

const CITY_TIERS = ['tier_1', 'tier_2', 'tier_3'] as const;
const SETTLEMENT_STATUSES = ['pending', 'on_hold', 'processing', 'paid', 'failed', 'reversed', 'cancelled'] as const;
const REPORT_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

// ---------------------------------------------------------------------------
// Zones
// ---------------------------------------------------------------------------

export class RideZoneDto {
  @ApiProperty() @IsString() zoneId: string;
  @ApiProperty() @IsString() @MaxLength(120) name: string;
  @ApiProperty() @IsString() @MaxLength(80) city: string;
  @ApiProperty({ enum: [...CITY_TIERS] })
  @IsString() @IsIn([...CITY_TIERS]) tier: string;
  @ApiProperty({ type: [String] })
  @IsArray() @IsString({ each: true }) @Matches(RIDE_PINCODE_PATTERN, { each: true }) pincodes: string[];
  @ApiPropertyOptional({ type: Object, description: 'Optional GeoJSON Polygon/MultiPolygon coverage boundary' })
  @IsOptional() @IsObject() polygonGeoJson?: Record<string, any>;
  @ApiPropertyOptional({ type: Object, description: 'Derived bbox of polygonGeoJson' })
  @IsOptional() @IsObject() bbox?: Record<string, any>;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() @Min(1) maxRoadKm?: number;
  @ApiProperty({ enum: [...RIDE_VEHICLE_CLASSES], isArray: true })
  @IsArray() @IsIn([...RIDE_VEHICLE_CLASSES], { each: true }) enabledVehicleClasses: string[];
  @ApiProperty({ enum: [...RIDE_PAYMENT_MODES], isArray: true })
  @IsArray() @IsIn([...RIDE_PAYMENT_MODES], { each: true }) paymentMethods: string[];
  @ApiPropertyOptional() @IsOptional() @IsObject() serviceHours?: Record<string, any>;
  @ApiPropertyOptional() @IsOptional() @IsObject() supportCoverageWindow?: Record<string, any>;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() fallbackDistanceAllowed?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsObject() permitFlags?: Record<string, any>;
  @ApiPropertyOptional({
    type: Object,
    description:
      'Per-zone compliance-gated launch config: launchMode, cashAndPersonalQrEnabled, settlementFeatures (splitSettlement/instantPayout/manualBatchPayout), approvals refs and notes',
  })
  @IsOptional() @IsObject() launchConfig?: Record<string, any>;
  @ApiPropertyOptional() @IsOptional() @IsObject() cancellationPolicy?: Record<string, any>;
  @ApiPropertyOptional() @IsOptional() @IsString() commissionRuleRef?: string;
  @ApiPropertyOptional() @IsOptional() @IsObject() minimumSupply?: Record<string, any>;
  @ApiProperty() @IsBoolean() active: boolean;
  @ApiPropertyOptional() @IsOptional() @IsDateString() createdAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() updatedAt?: string;
}

export class RideZoneUpsertDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) name?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) city?: string;
  @ApiPropertyOptional({ enum: [...CITY_TIERS] })
  @IsOptional() @IsString() @IsIn([...CITY_TIERS]) tier?: string;
  @ApiPropertyOptional({ type: [String] })
  @IsOptional() @IsArray() @IsString({ each: true }) @Matches(RIDE_PINCODE_PATTERN, { each: true }) pincodes?: string[];
  @ApiPropertyOptional({ type: Object, description: 'Optional GeoJSON Polygon/MultiPolygon coverage boundary (null clears on update)' })
  @IsOptional() @IsObject() polygonGeoJson?: Record<string, any>;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() @Min(1) maxRoadKm?: number;
  @ApiPropertyOptional({ enum: [...RIDE_VEHICLE_CLASSES], isArray: true })
  @IsOptional() @IsArray() @IsIn([...RIDE_VEHICLE_CLASSES], { each: true }) enabledVehicleClasses?: string[];
  @ApiPropertyOptional({ enum: [...RIDE_PAYMENT_MODES], isArray: true })
  @IsOptional() @IsArray() @IsIn([...RIDE_PAYMENT_MODES], { each: true }) paymentMethods?: string[];
  @ApiPropertyOptional() @IsOptional() @IsObject() serviceHours?: Record<string, any>;
  @ApiPropertyOptional() @IsOptional() @IsObject() supportCoverageWindow?: Record<string, any>;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() fallbackDistanceAllowed?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsObject() permitFlags?: Record<string, any>;
  @ApiPropertyOptional({
    type: Object,
    description:
      'Per-zone compliance-gated launch config (omitted = leave unchanged; provided object is validated/normalized and snapshotted onto new rides)',
  })
  @IsOptional() @IsObject() launchConfig?: Record<string, any>;
  @ApiPropertyOptional() @IsOptional() @IsObject() cancellationPolicy?: Record<string, any>;
  @ApiPropertyOptional() @IsOptional() @IsString() commissionRuleRef?: string;
  @ApiPropertyOptional() @IsOptional() @IsObject() minimumSupply?: Record<string, any>;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() active?: boolean;
  @ApiPropertyOptional({ description: 'Notify waiting customers & active pilots when activating (default true)' })
  @IsOptional() @IsBoolean() notifyUsers?: boolean;
  @ApiPropertyOptional({ description: 'Bypass 30-minute anti-spam cooldown when notifying on activation' })
  @IsOptional() @IsBoolean() forceNotify?: boolean;
  @ApiPropertyOptional({ description: 'Notify waiting customers & pilots when pausing/deactivating (default false)' })
  @IsOptional() @IsBoolean() notifyPause?: boolean;
}

// ---------------------------------------------------------------------------
// Rate cards
// ---------------------------------------------------------------------------

export class RideRateCardDto {
  @ApiProperty() @IsString() rateCardId: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(1) version: number;
  @ApiPropertyOptional() @IsOptional() @IsString() zoneId?: string;
  @ApiPropertyOptional({ enum: [...CITY_TIERS] })
  @IsOptional() @IsString() @IsIn([...CITY_TIERS]) cityTier?: string;
  @ApiProperty({ enum: [...RIDE_VEHICLE_CLASSES] })
  @IsString() @IsIn([...RIDE_VEHICLE_CLASSES]) vehicleClass: string;
  @ApiPropertyOptional({ enum: ['INR'] }) @IsOptional() @IsString() @IsIn(['INR']) currency?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() effectiveFrom?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() effectiveTo?: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) baseFarePaise: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() @Min(0) includedKm?: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) perKmPaise: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) perMinPaise?: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) minFarePaise: number;
  @ApiPropertyOptional() @IsOptional() @IsObject() nightWindow?: Record<string, any>;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(10000) nightMultiplierBps?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() @Min(0) waitingFreeMinutes?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) waitingPerMinPaise?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() @Min(0) freePickupKm?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) pickupPerKmPaise?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) platformFeePaise?: number;
  @ApiPropertyOptional({ minimum: 0, maximum: 100 })
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(100) taxPct?: number;
  @ApiProperty() @IsBoolean() active: boolean;
}

export class RideRateCardQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsString() zoneId?: string;
  @ApiPropertyOptional({ enum: [...CITY_TIERS] })
  @IsOptional() @IsString() @IsIn([...CITY_TIERS]) cityTier?: string;
  @ApiPropertyOptional({ enum: [...RIDE_VEHICLE_CLASSES] })
  @IsOptional() @IsString() @IsIn([...RIDE_VEHICLE_CLASSES]) vehicleClass?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() active?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() rateCardId?: string;
}

export class RideRateCardUpsertDto {
  @ApiPropertyOptional({ description: 'Existing rateCardId to create a new version; omit to create a new rate card' })
  @IsOptional() @IsString() @MaxLength(120) rateCardId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() zoneId?: string;
  @ApiPropertyOptional({ enum: [...CITY_TIERS] })
  @IsOptional() @IsString() @IsIn([...CITY_TIERS]) cityTier?: string;
  @ApiPropertyOptional({ enum: [...RIDE_VEHICLE_CLASSES] })
  @IsOptional() @IsString() @IsIn([...RIDE_VEHICLE_CLASSES]) vehicleClass?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() effectiveFrom?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() effectiveTo?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) baseFarePaise?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() @Min(0) includedKm?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) perKmPaise?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) perMinPaise?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) minFarePaise?: number;
  @ApiPropertyOptional() @IsOptional() @IsObject() nightWindow?: Record<string, any>;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(10000) nightMultiplierBps?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() @Min(0) waitingFreeMinutes?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) waitingPerMinPaise?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() @Min(0) freePickupKm?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) pickupPerKmPaise?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) platformFeePaise?: number;
  @ApiPropertyOptional({ minimum: 0, maximum: 100 })
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(100) taxPct?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() active?: boolean;
}

// ---------------------------------------------------------------------------
// Live ops / ride detail / reassign
// ---------------------------------------------------------------------------

export class RideLiveOpsSnapshotDto {
  @ApiProperty() @IsDateString() generatedAt: string;
  @ApiProperty() @IsObject() counts: Record<string, any>;
  @ApiProperty({ type: [Object] })
  @IsArray() activeRides: Record<string, any>[];
  @ApiPropertyOptional({ type: [String] })
  @IsOptional() @IsArray() @ArrayMaxSize(1000) @IsString({ each: true }) staleLocationRiderIds?: string[];
}

// ---------------------------------------------------------------------------
// Settlements
// ---------------------------------------------------------------------------

export class RideSettlementTransferDto {
  @ApiProperty() @IsString() transferId: string;
  @ApiProperty() @IsString() rideId: string;
  @ApiProperty() @IsString() riderId: string;
  @ApiPropertyOptional({ enum: [...RIDE_PAYMENT_MODES] })
  @IsOptional() @IsString() @IsIn([...RIDE_PAYMENT_MODES]) paymentMode?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) grossChargePaise?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) commissionPaise?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) platformFeePaise?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) duesOffsetPaise?: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) platformSharePaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) riderTransferPaise: number;
  @ApiPropertyOptional({ enum: [...RIDE_SETTLEMENT_MODES] })
  @IsOptional() @IsString() @IsIn([...RIDE_SETTLEMENT_MODES]) settlementMode?: string;
  @ApiPropertyOptional({ enum: [...RIDE_PAYOUT_SPEEDS] })
  @IsOptional() @IsString() @IsIn([...RIDE_PAYOUT_SPEEDS]) payoutSpeed?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) payoutFeePaise?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) netPayoutPaise?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() freeInstantApplied?: boolean;
  @ApiProperty({ enum: [...SETTLEMENT_STATUSES] })
  @IsString() @IsIn([...SETTLEMENT_STATUSES]) status: string;
  @ApiPropertyOptional() @IsOptional() @IsString() providerReference?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() createdAt?: string;
}

export class RideSettlementQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsString() status?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() riderId?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() from?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() to?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) limit?: number;
}

export class RideSettlementExceptionDto {
  @ApiProperty() @IsString() exceptionId: string;
  @ApiProperty() @IsString() type: string;
  @ApiPropertyOptional() @IsOptional() @IsString() severity?: string;
  @ApiPropertyOptional({ description: 'IST report date (YYYY-MM-DD) for daily reconciliation exceptions' })
  @IsOptional() @IsString() @Matches(REPORT_DATE_PATTERN) date?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() rideId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() transferId?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() expectedPaise?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() actualPaise?: number;
  @ApiProperty() @IsString() @MaxLength(500) message: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() createdAt?: string;
}

// ---------------------------------------------------------------------------
// Settlement daily reconciliation (Phase 5.5)
// ---------------------------------------------------------------------------

export class RideProviderSettlementReportEntryInputDto {
  @ApiProperty({ maxLength: 120 }) @IsString() @Length(1, 120) providerEntryId: string;
  @ApiProperty({ maxLength: 160 }) @IsString() @Length(1, 160) providerReference: string;
  @ApiPropertyOptional({ maxLength: 160 }) @IsOptional() @IsString() @MaxLength(160) transferId?: string;
  @ApiPropertyOptional({ maxLength: 120 }) @IsOptional() @IsString() @MaxLength(120) rideId?: string;
  @ApiPropertyOptional({ maxLength: 120 }) @IsOptional() @IsString() @MaxLength(120) riderId?: string;
  @ApiProperty({ minimum: 0 }) @Type(() => Number) @IsInt() @Min(0) grossPaise: number;
  @ApiPropertyOptional({ minimum: 0 }) @IsOptional() @Type(() => Number) @IsInt() @Min(0) feePaise?: number;
  @ApiPropertyOptional({ minimum: 0 }) @IsOptional() @Type(() => Number) @IsInt() @Min(0) netPaise?: number;
  @ApiPropertyOptional({ enum: ['INR'] }) @IsOptional() @IsString() @IsIn(['INR']) currency?: string;
  @ApiPropertyOptional({ enum: ['settled', 'pending', 'failed', 'reversed'] })
  @IsOptional() @IsString() @MaxLength(40) status?: string;
  @ApiPropertyOptional({ maxLength: 120 }) @IsOptional() @IsString() @MaxLength(120) utr?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() settledAt?: string;
}

export class RideProviderSettlementReportImportDto {
  @ApiPropertyOptional({ maxLength: 40 }) @IsOptional() @IsString() @MaxLength(40) provider?: string;
  @ApiPropertyOptional({ maxLength: 120 }) @IsOptional() @IsString() @MaxLength(120) statementId?: string;
  @ApiProperty({ description: 'IST report date YYYY-MM-DD' })
  @IsString() @Matches(REPORT_DATE_PATTERN) reportDate: string;
  @ApiProperty({ type: [RideProviderSettlementReportEntryInputDto] })
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(5000)
  @ValidateNested({ each: true }) @Type(() => RideProviderSettlementReportEntryInputDto)
  entries: RideProviderSettlementReportEntryInputDto[];
}

export class RideProviderSettlementReportImportResultDto {
  @ApiProperty() @IsString() provider: string;
  @ApiPropertyOptional() @IsOptional() @IsString() statementId?: string;
  @ApiProperty() @IsString() @Matches(REPORT_DATE_PATTERN) reportDate: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) receivedCount: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) importedCount: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) duplicateCount: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) totalGrossPaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) totalFeePaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) totalNetPaise: number;
}

export class RideBankCreditEntryInputDto {
  @ApiProperty({ maxLength: 160 }) @IsString() @Length(1, 160) bankReference: string;
  @ApiProperty({ minimum: 1 }) @Type(() => Number) @IsInt() @Min(1) amountPaise: number;
  @ApiPropertyOptional({ maxLength: 160 }) @IsOptional() @IsString() @MaxLength(160) providerReference?: string;
  @ApiPropertyOptional({ maxLength: 200 }) @IsOptional() @IsString() @MaxLength(200) narration?: string;
  @ApiPropertyOptional({ enum: ['INR'] }) @IsOptional() @IsString() @IsIn(['INR']) currency?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() creditedAt?: string;
}

export class RideBankCreditImportDto {
  @ApiPropertyOptional({ maxLength: 120 }) @IsOptional() @IsString() @MaxLength(120) statementId?: string;
  @ApiProperty({ description: 'IST bank credit date YYYY-MM-DD' })
  @IsString() @Matches(REPORT_DATE_PATTERN) creditDate: string;
  @ApiProperty({ type: [RideBankCreditEntryInputDto] })
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(5000)
  @ValidateNested({ each: true }) @Type(() => RideBankCreditEntryInputDto)
  entries: RideBankCreditEntryInputDto[];
}

export class RideBankCreditImportResultDto {
  @ApiPropertyOptional() @IsOptional() @IsString() statementId?: string;
  @ApiProperty() @IsString() @Matches(REPORT_DATE_PATTERN) creditDate: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) receivedCount: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) importedCount: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) duplicateCount: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) totalAmountPaise: number;
}

export class RideSettlementDailyQueryDto {
  @ApiPropertyOptional({ description: 'IST report date YYYY-MM-DD (defaults to today IST)' })
  @IsOptional() @IsString() @Matches(REPORT_DATE_PATTERN) date?: string;
}

export class RideSettlementDailyExceptionQueryDto {
  @ApiPropertyOptional({ description: 'Single IST date YYYY-MM-DD' })
  @IsOptional() @IsString() @Matches(REPORT_DATE_PATTERN) date?: string;
  @ApiPropertyOptional({ description: 'Range start IST date YYYY-MM-DD (with to; max 31 days)' })
  @IsOptional() @IsString() @Matches(REPORT_DATE_PATTERN) from?: string;
  @ApiPropertyOptional({ description: 'Range end IST date YYYY-MM-DD (with from; max 31 days)' })
  @IsOptional() @IsString() @Matches(REPORT_DATE_PATTERN) to?: string;
}

export class RideSettlementVarianceDto {
  @ApiProperty() @IsString() code: string;
  @ApiProperty() @IsString() label: string;
  @ApiProperty() @Type(() => Number) @IsInt() expectedPaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() actualPaise: number;
  @ApiProperty({ description: 'Signed paise: actual - expected' })
  @Type(() => Number) @IsInt() variancePaise: number;
  @ApiProperty({ enum: ['low', 'medium', 'high'] }) @IsString() @IsIn(['low', 'medium', 'high']) severity: string;
}

export class RideSettlementDailyReconciliationDto {
  @ApiProperty() @IsString() @Matches(REPORT_DATE_PATTERN) date: string;
  @ApiProperty({ enum: ['INR'] }) @IsString() @IsIn(['INR']) currency: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() generatedAt?: string;
  @ApiProperty({ type: Object }) @IsObject() providerReport: Record<string, any>;
  @ApiProperty({ type: Object }) @IsObject() rideFinancials: Record<string, any>;
  @ApiProperty({ type: Object }) @IsObject() transfers: Record<string, any>;
  @ApiProperty({ type: Object }) @IsObject() ledger: Record<string, any>;
  @ApiProperty({ type: Object }) @IsObject() bankCredits: Record<string, any>;
  @ApiProperty({ type: [RideSettlementVarianceDto] })
  @IsArray() @ValidateNested({ each: true }) @Type(() => RideSettlementVarianceDto)
  variances: RideSettlementVarianceDto[];
  @ApiProperty({ type: [Object], description: 'Line-level matched/unmatched rows (CSV export rows)' })
  @IsArray() rows: Record<string, any>[];
  @ApiProperty({ type: [RideSettlementExceptionDto] })
  @IsArray() @ValidateNested({ each: true }) @Type(() => RideSettlementExceptionDto)
  exceptions: RideSettlementExceptionDto[];
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) exceptionCount: number;
  @ApiProperty({ description: 'Sum of absolute variance amounts; 0 for green reconciliation' })
  @Type(() => Number) @IsInt() @Min(0) unexplainedVariancePaise: number;
  @ApiProperty() @IsBoolean() matched: boolean;
}

export class RideSettlementDailyCsvDto {
  @ApiProperty() @IsString() filename: string;
  @ApiProperty() @IsString() contentType: string;
  @ApiProperty() @IsString() @Matches(REPORT_DATE_PATTERN) date: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) rowCount: number;
  @ApiProperty({ description: 'RFC-4180 CSV text (CRLF line endings)' }) @IsString() csv: string;
  @ApiProperty({ type: Object }) @IsObject() totals: Record<string, any>;
}

// ---------------------------------------------------------------------------
// Compliance-gated launch mode + manual batch payout (Phase 5.6)
// ---------------------------------------------------------------------------

export class RideLaunchGateDto {
  @ApiProperty() @IsString() zoneId: string;
  @ApiProperty() @IsString() name: string;
  @ApiProperty() @IsString() city: string;
  @ApiProperty() @IsBoolean() active: boolean;
  @ApiProperty() @IsBoolean() production: boolean;
  @ApiProperty() @IsBoolean() configured: boolean;
  @ApiProperty() @IsBoolean() enforced: boolean;
  @ApiProperty({ enum: [...RIDE_SETTLEMENT_MODES] })
  @IsString() @IsIn([...RIDE_SETTLEMENT_MODES]) launchMode: string;
  @ApiProperty() @IsBoolean() cashAndPersonalQrEnabled: boolean;
  @ApiProperty({ type: Object }) @IsObject() settlementFeatures: Record<string, any>;
  @ApiProperty({ type: Object }) @IsObject() approvals: Record<string, any>;
  @ApiProperty({ type: Object }) @IsObject() approvalFieldsPresent: Record<string, any>;
  @ApiProperty({ type: Object }) @IsObject() paymentModes: Record<string, any>;
  @ApiProperty({ type: Object }) @IsObject() features: Record<string, any>;
  @ApiProperty({ type: [String] })
  @IsArray() @IsString({ each: true }) blockers: string[];
  @ApiProperty() @IsString() disclosure: string;
}

export class RideManualPayoutBatchCreateDto {
  @ApiProperty({ maxLength: 120 }) @IsString() @Length(1, 120) zoneId: string;
  @ApiProperty({ enum: ['bank', 'upi'] }) @IsString() @IsIn(['bank', 'upi']) method: string;
  @ApiProperty({ type: [String], minItems: 1, maxItems: 200 })
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(200) @IsString({ each: true }) riderIds: string[];
  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional() @IsString() @MaxLength(500) notes?: string;
}

export class RideManualPayoutBatchItemDto {
  @ApiProperty() @IsString() itemId: string;
  @ApiProperty() @IsString() riderId: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) amountPaise: number;
  @ApiProperty() @IsString() status: string;
  @ApiPropertyOptional() @IsOptional() @IsString() providerReference?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() ledgerEntryId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() destinationMasked?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() ledgerError?: string;
}

export class RideManualPayoutBatchDto {
  @ApiProperty() @IsString() batchId: string;
  @ApiProperty() @IsString() zoneId: string;
  @ApiProperty({ enum: ['bank', 'upi'] }) @IsString() @IsIn(['bank', 'upi']) method: string;
  @ApiProperty() @IsString() status: string;
  @ApiProperty({ enum: ['INR'] }) @IsString() @IsIn(['INR']) currency: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) totalAmountPaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) riderCount: number;
  @ApiProperty() @IsString() provider: string;
  @ApiProperty() @IsString() providerReference: string;
  @ApiProperty() @IsBoolean() live: boolean;
  @ApiProperty() @IsBoolean() devMode: boolean;
  @ApiProperty() @IsString() disclosure: string;
  @ApiPropertyOptional() @IsOptional() @IsString() notes?: string;
  @ApiProperty({ type: [RideManualPayoutBatchItemDto] })
  @IsArray() @ValidateNested({ each: true }) @Type(() => RideManualPayoutBatchItemDto)
  items: RideManualPayoutBatchItemDto[];
  @ApiPropertyOptional() @IsOptional() @IsString() ledgerPostError?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() createdAt?: string;
}

export class RideSettlementReconcileRequestDto {
  @ApiProperty() @IsDateString() periodFrom: string;
  @ApiProperty() @IsDateString() periodTo: string;
}

export class RideSettlementReconcileResultDto {
  @ApiPropertyOptional() @IsOptional() @IsDateString() periodFrom?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() periodTo?: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) matchedCount: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) exceptionCount: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) totalCommissionPaise?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) totalPlatformFeePaise?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) totalDuesOffsetPaise?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) totalRiderTransferPaise?: number;
  @ApiProperty({ description: 'Signed paise drift; must be 0 for green reconciliation' })
  @Type(() => Number) @IsInt() ledgerDriftPaise: number;
}

export class RideDetailDto {
  @ApiProperty({ type: RideDto })
  @IsDefined() @ValidateNested() @Type(() => RideDto) ride: RideDto;

  @ApiPropertyOptional({ type: Object, description: 'Admin-only immutable financial snapshot (paise)' })
  @IsOptional() @IsObject() financial?: Record<string, any>;

  @ApiPropertyOptional({ type: [Object] })
  @IsOptional() @IsArray() offers?: Record<string, any>[];

  @ApiPropertyOptional({ type: [Object] })
  @IsOptional() @IsArray() assignments?: Record<string, any>[];

  @ApiPropertyOptional({ type: [RiderLedgerEntryDto] })
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => RiderLedgerEntryDto)
  ledgerEntries?: RiderLedgerEntryDto[];

  @ApiPropertyOptional({ type: RideSettlementTransferDto })
  @IsOptional() @ValidateNested() @Type(() => RideSettlementTransferDto) settlement?: RideSettlementTransferDto;

  @ApiPropertyOptional({ type: Object, description: 'Latest SOS/safety mirror snapshot (Phase 6.5)' })
  @IsOptional() @IsObject() safety?: Record<string, any>;

  @ApiPropertyOptional({ type: [Object], description: 'Stored smooth-driver signals (no enforcement yet)' })
  @IsOptional() @IsArray() smoothDriverSignals?: Record<string, any>[];

  @ApiPropertyOptional({ type: Object, description: 'Smooth-driver signal summary (no enforcement yet)' })
  @IsOptional() @IsObject() smoothDriverSummary?: Record<string, any>;
}

export class RideReassignDto {
  @ApiPropertyOptional() @IsOptional() @IsString() riderId?: string;
  @ApiProperty({ minLength: 2, maxLength: 200 })
  @IsString() @Length(2, 200) reason: string;
  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

export class RidePassAdminConfigDto {
  @ApiProperty({ enum: ['environment'] })
  @IsString() @IsIn(['environment']) source: string;
  @ApiProperty({ description: 'Always false: a read-only environment-managed configuration view' })
  @IsBoolean() editable: boolean;
  @ApiProperty({ description: 'Feature flag controlling pass purchase/renewal' })
  @IsString() @MaxLength(64) featureFlag: string;
  @ApiProperty() @IsBoolean() passEnabled: boolean;
  @ApiProperty() @IsBoolean() ridesEnabled: boolean;
  @ApiProperty({ type: Object, description: 'Resolved plan config (defaults + clamped RIDE_PASS_* env overrides)' })
  @IsObject() plan: Record<string, any>;
  @ApiProperty({ type: Object, description: 'Locked plan defaults' })
  @IsObject() defaults: Record<string, any>;
  @ApiProperty({ type: Object, description: 'Env key names mapped to plan fields' })
  @IsObject() envKeys: Record<string, any>;
  @ApiProperty({ type: Object, description: 'Safe clamp bounds for env overrides' })
  @IsObject() bounds: Record<string, any>;
  @ApiProperty({ maxLength: 500 })
  @IsString() @MaxLength(500) disclosure: string;
}

// ---------------------------------------------------------------------------
// Webhooks
// ---------------------------------------------------------------------------

/** Raw gateway payload; verified over raw body before parsing (schema is open object). */
// ---------------------------------------------------------------------------
// SOS ops queue (Phase 6.5)
// ---------------------------------------------------------------------------

export class RideSosQueueQueryDto {
  @ApiPropertyOptional({ enum: ['open', 'acknowledged', 'resolved'] })
  @IsOptional() @IsString() @IsIn(['open', 'acknowledged', 'resolved']) status?: string;
  @ApiPropertyOptional({ maxLength: 120 })
  @IsOptional() @IsString() @MaxLength(120) rideId?: string;
  @ApiPropertyOptional({ minimum: 1 })
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @ApiPropertyOptional({ minimum: 1, maximum: 200 })
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) limit?: number;
}

export class RideSafetyEventUpdateDto {
  @ApiProperty({ enum: ['acknowledged', 'resolved'] })
  @IsString() @IsIn(['acknowledged', 'resolved']) status: string;
  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

export class RidePaymentWebhookDto {
  @ApiPropertyOptional() @IsOptional() @IsString() event?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() eventId?: string;
  @ApiPropertyOptional() @IsOptional() @IsObject() payload?: Record<string, any>;
}

/** Raw gateway settlement/transfer payload; verified over raw body before parsing. */
export class RideSettlementWebhookDto {
  @ApiPropertyOptional() @IsOptional() @IsString() event?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() eventId?: string;
  @ApiPropertyOptional() @IsOptional() @IsObject() payload?: Record<string, any>;
}

export class RideWebhookAckDto {
  @ApiProperty() @IsBoolean() received: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() duplicate?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() eventId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() status?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) reason?: string;
}
