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
  @ApiPropertyOptional() @IsOptional() @IsObject() cancellationPolicy?: Record<string, any>;
  @ApiPropertyOptional() @IsOptional() @IsString() commissionRuleRef?: string;
  @ApiPropertyOptional() @IsOptional() @IsObject() minimumSupply?: Record<string, any>;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() active?: boolean;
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
  @ApiPropertyOptional() @IsOptional() @IsString() rideId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() transferId?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() expectedPaise?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() actualPaise?: number;
  @ApiProperty() @IsString() @MaxLength(500) message: string;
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
}

export class RideReassignDto {
  @ApiPropertyOptional() @IsOptional() @IsString() riderId?: string;
  @ApiProperty({ minLength: 2, maxLength: 200 })
  @IsString() @Length(2, 200) reason: string;
  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

// ---------------------------------------------------------------------------
// Webhooks
// ---------------------------------------------------------------------------

/** Raw gateway payload; verified over raw body before parsing (schema is open object). */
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
