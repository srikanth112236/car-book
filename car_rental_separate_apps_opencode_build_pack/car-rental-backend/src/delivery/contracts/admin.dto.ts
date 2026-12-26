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
import {
  DELIVERY_PINCODE_PATTERN,
  DELIVERY_VEHICLE_CLASSES,
  DeliveryCancellationRuleDto,
  WeightSlabDto,
} from './common.dto';
import type { DeliveryVehicleClass } from './common.dto';
import { FRAUD_IDENTIFIER_TYPES, type FraudIdentifierType } from '../fraud/fraud.rules';

// ---------------------------------------------------------------------------
// Service zones
// ---------------------------------------------------------------------------

export class ServiceZoneCreateDto {
  @ApiProperty({ example: 'Bengaluru Urban (pilot)' }) @IsString() @Length(2, 120) name: string;
  @ApiProperty({ example: 'Bengaluru' }) @IsString() @Length(2, 80) city: string;
  @ApiProperty({ type: [String], example: ['560001', '560002'] })
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(500) @IsString({ each: true })
  @Matches(DELIVERY_PINCODE_PATTERN, { each: true }) pincodes: string[];
  @ApiPropertyOptional({ description: 'GeoJSON Polygon/MultiPolygon boundary.' })
  @IsOptional() @IsObject() polygonGeoJson?: Record<string, unknown>;
  @ApiPropertyOptional({ default: 40, maximum: 40 })
  @IsOptional() @Type(() => Number) @IsNumber() @Min(1) @Max(40) maxRoadKm?: number;
  @ApiPropertyOptional({ enum: [...DELIVERY_VEHICLE_CLASSES], isArray: true, example: ['2W', '3W'] })
  @IsOptional() @IsArray() @IsIn([...DELIVERY_VEHICLE_CLASSES], { each: true }) vehicleClasses?: DeliveryVehicleClass[];
  @ApiPropertyOptional({ example: '21:00' }) @IsOptional() @IsString() @Matches(/^([01][0-9]|2[0-3]):[0-5][0-9]$/) cutoffTime?: string;
  @ApiPropertyOptional({ default: 'Asia/Kolkata' }) @IsOptional() @IsString() @MaxLength(60) timezone?: string;
  @ApiPropertyOptional({ default: true }) @IsOptional() @IsBoolean() active?: boolean;
  @ApiPropertyOptional({ default: false, description: 'D2: non-dispatch approximate estimates only; never enables production dispatch.' })
  @IsOptional() @IsBoolean() allowApproximateDistance?: boolean;
}

export class ServiceZoneUpdateDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(2, 120) name?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(2, 80) city?: string;
  @ApiPropertyOptional({ type: [String], example: ['560001', '560002'] })
  @IsOptional() @IsArray() @ArrayMinSize(1) @ArrayMaxSize(500) @IsString({ each: true })
  @Matches(DELIVERY_PINCODE_PATTERN, { each: true }) pincodes?: string[];
  @ApiPropertyOptional() @IsOptional() @IsObject() polygonGeoJson?: Record<string, unknown>;
  @ApiPropertyOptional({ maximum: 40 }) @IsOptional() @Type(() => Number) @IsNumber() @Min(1) @Max(40) maxRoadKm?: number;
  @ApiPropertyOptional({ enum: [...DELIVERY_VEHICLE_CLASSES], isArray: true })
  @IsOptional() @IsArray() @IsIn([...DELIVERY_VEHICLE_CLASSES], { each: true }) vehicleClasses?: DeliveryVehicleClass[];
  @ApiPropertyOptional() @IsOptional() @IsString() @Matches(/^([01][0-9]|2[0-3]):[0-5][0-9]$/) cutoffTime?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(60) timezone?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() active?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() allowApproximateDistance?: boolean;
}

// ---------------------------------------------------------------------------
// Pricing rules
// ---------------------------------------------------------------------------

export class DeliveryPricingRuleUpsertDto {
  @ApiProperty() @IsString() @Length(2, 80) zoneId: string;
  @ApiProperty({ enum: [...DELIVERY_VEHICLE_CLASSES] }) @IsIn([...DELIVERY_VEHICLE_CLASSES]) vehicleClass: DeliveryVehicleClass;
  @ApiProperty() @Type(() => Number) @IsNumber() @Min(0) @Max(1000000) baseFare: number;
  @ApiProperty() @Type(() => Number) @IsNumber() @Min(0) @Max(10000) perKm: number;
  @ApiPropertyOptional({ default: 1 }) @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(40) minKm?: number;
  @ApiPropertyOptional({ type: [WeightSlabDto] })
  @IsOptional() @IsArray() @ArrayMaxSize(20) @ValidateNested({ each: true }) @Type(() => WeightSlabDto) weightSlabs?: WeightSlabDto[];
  @ApiPropertyOptional({ type: [WeightSlabDto], description: 'Volume slabs (upToKg field holds upToCbm).' })
  @IsOptional() @IsArray() @ArrayMaxSize(20) @ValidateNested({ each: true }) @Type(() => WeightSlabDto) volumeSlabs?: WeightSlabDto[];
  @ApiPropertyOptional({ default: 0 }) @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(100000) loadingFee?: number;
  @ApiPropertyOptional({ default: 0 }) @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(100000) helperFee?: number;
  @ApiPropertyOptional({ default: 0 }) @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(10000) waitingFeePerMin?: number;
  @ApiPropertyOptional({ default: 0 }) @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(100000) fragileFee?: number;
  @ApiPropertyOptional({ default: 0 }) @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(100000) coldChainFee?: number;
  @ApiPropertyOptional({ default: 0 }) @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(100000) nightFee?: number;
  @ApiPropertyOptional({ default: 0 }) @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(100) taxPct?: number;
  @ApiPropertyOptional({ type: [DeliveryCancellationRuleDto] })
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => DeliveryCancellationRuleDto) cancellationPolicy?: DeliveryCancellationRuleDto[];
  @ApiPropertyOptional({ default: 0, minimum: 0, maximum: 100 })
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(100) commissionPct?: number;
  @ApiPropertyOptional() @IsOptional() @IsDateString() activeFrom?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() activeTo?: string;
  @ApiPropertyOptional({ default: true }) @IsOptional() @IsBoolean() active?: boolean;
}

// ---------------------------------------------------------------------------
// Slots
// ---------------------------------------------------------------------------

export class DeliverySlotCreateDto {
  @ApiProperty() @IsString() @Length(2, 80) zoneId: string;
  @ApiProperty({ example: '2026-12-20' }) @IsString() @Matches(/^\d{4}-\d{2}-\d{2}$/) date: string;
  @ApiProperty({ example: '10:00' }) @IsString() @Matches(/^([01][0-9]|2[0-3]):[0-5][0-9]$/) startTime: string;
  @ApiProperty({ example: '12:00' }) @IsString() @Matches(/^([01][0-9]|2[0-3]):[0-5][0-9]$/) endTime: string;
  @ApiProperty({ example: 20, minimum: 1, maximum: 10000 }) @Type(() => Number) @IsInt() @Min(1) @Max(10000) capacity: number;
  @ApiPropertyOptional({ enum: [...DELIVERY_VEHICLE_CLASSES], isArray: true })
  @IsOptional() @IsArray() @IsIn([...DELIVERY_VEHICLE_CLASSES], { each: true }) vehicleClasses?: DeliveryVehicleClass[];
}

// ---------------------------------------------------------------------------
// Jobs / ops
// ---------------------------------------------------------------------------

export class ReassignJobDto {
  @ApiProperty() @IsString() @Length(2, 80) riderId: string;
  @ApiProperty({ example: 'Rider unreachable, customer waiting' }) @IsString() @Length(5, 500) reason: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() revokeOldLease?: boolean;
}

export class RedispatchJobDto {
  @ApiProperty({ example: 'Rider unreachable; re-dispatch excluding stale-GPS rider' })
  @IsString()
  @Length(5, 500)
  reason: string;
  @ApiPropertyOptional({ type: [String], maxItems: 20, description: 'Rider ids to exclude from future offers for this job' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @Length(2, 80, { each: true })
  excludeRiderIds?: string[];
  @ApiPropertyOptional({ default: true }) @IsOptional() @IsBoolean() cancelOpenOffers?: boolean;
  @ApiPropertyOptional({ default: true }) @IsOptional() @IsBoolean() resetWave?: boolean;
}

export class DeliveryCandidatesQueryDto {
  @ApiPropertyOptional({ minimum: 1, maximum: 3, default: 3 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(3)
  wave?: number;
  @ApiPropertyOptional({ minimum: 1, maximum: 200, default: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;
}

export class ResolveDisputeDto {
  @ApiProperty({ enum: ['under_review', 'resolved_refund', 'resolved_rejected'] })
  @IsIn(['under_review', 'resolved_refund', 'resolved_rejected'])
  status: 'under_review' | 'resolved_refund' | 'resolved_rejected';
  @ApiProperty() @IsString() @Length(5, 2000) resolution: string;
  @ApiPropertyOptional({ default: 0 }) @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(1000000) refundAmount?: number;
  @ApiPropertyOptional({ default: 0, description: 'Optional explicit reserve hold; defaults to provisional refund × reserve pct.' })
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(1000000) reserveAmount?: number;
  @ApiPropertyOptional({ default: false }) @IsOptional() @IsBoolean() penalizeRider?: boolean;
  @ApiPropertyOptional({ enum: ['post_accept_cancel', 'no_show', 'policy_violation', 'cod_variance', 'other'], default: 'policy_violation' })
  @IsOptional() @IsIn(['post_accept_cancel', 'no_show', 'policy_violation', 'cod_variance', 'other'])
  penaltyType?: 'post_accept_cancel' | 'no_show' | 'policy_violation' | 'cod_variance' | 'other';
  @ApiPropertyOptional({ minimum: 0, maximum: 100000, default: 0 })
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(100000) penaltyAmount?: number;
  @ApiPropertyOptional({ minimum: 0, maximum: 10080, default: 0 })
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(10080) penaltyCooldownMinutes?: number;
}

export class CodRemittanceCreateDto {
  @ApiProperty() @IsString() @Length(2, 80) riderId: string;
  @ApiProperty() @IsDateString() periodFrom: string;
  @ApiProperty() @IsDateString() periodTo: string;
  @ApiProperty() @Type(() => Number) @IsNumber() @Min(1) @Max(1000000) amount: number;
  @ApiProperty() @IsString() @Length(3, 120) remittanceRef: string;
  @ApiPropertyOptional({ enum: ['cash', 'upi', 'bank'] }) @IsOptional() @IsIn(['cash', 'upi', 'bank']) method?: 'cash' | 'upi' | 'bank';
}

// ---------------------------------------------------------------------------
// Riders / plans / payouts / penalties
// ---------------------------------------------------------------------------

export class VerifyRiderDto {
  @ApiProperty({ enum: ['approve', 'reject', 'request_more_info'] })
  @IsIn(['approve', 'reject', 'request_more_info']) decision: 'approve' | 'reject' | 'request_more_info';
  @ApiProperty() @IsString() @Length(3, 1000) note: string;
}

export class SuspendRiderDto {
  @ApiProperty() @IsBoolean() suspended: boolean;
  @ApiProperty() @IsString() @Length(3, 500) reason: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() until?: string;
}

export class RiderPenaltyCreateDto {
  @ApiProperty({ enum: ['post_accept_cancel', 'no_show', 'policy_violation', 'cod_variance', 'other'] })
  @IsIn(['post_accept_cancel', 'no_show', 'policy_violation', 'cod_variance', 'other'])
  type: 'post_accept_cancel' | 'no_show' | 'policy_violation' | 'cod_variance' | 'other';
  @ApiProperty() @Type(() => Number) @IsNumber() @Min(0) @Max(100000) amount: number;
  @ApiProperty() @IsString() @Length(3, 500) reason: string;
  @ApiPropertyOptional({ type: [String], maxItems: 10 })
  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsString({ each: true }) evidenceRefs?: string[];
  @ApiPropertyOptional({ minimum: 0, maximum: 10080 })
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(10080) cooldownMinutes?: number;
}

export class RiderPlanUpsertDto {
  @ApiProperty({ example: 'DAILY' }) @IsString() @Length(2, 40) code: string;
  @ApiProperty({ example: 'Daily Saver' }) @IsString() @Length(2, 80) name: string;
  @ApiProperty({ enum: ['daily', 'weekly', 'monthly'] }) @IsIn(['daily', 'weekly', 'monthly']) durationType: 'daily' | 'weekly' | 'monthly';
  @ApiProperty({ example: 399 }) @Type(() => Number) @IsNumber() @Min(0) @Max(1000000) price: number;
  @ApiProperty({ example: 18 }) @Type(() => Number) @IsNumber() @Min(0) @Max(100) gstPct: number;
  @ApiPropertyOptional({ enum: [...DELIVERY_VEHICLE_CLASSES], isArray: true })
  @IsOptional() @IsArray() @IsIn([...DELIVERY_VEHICLE_CLASSES], { each: true }) vehicleClasses?: DeliveryVehicleClass[];
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @IsString({ each: true }) zoneIds?: string[];
  @ApiPropertyOptional({ example: 50 }) @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(1000) jobQuotaFairUse?: number;
  @ApiPropertyOptional({ example: 12, minimum: 0, maximum: 100 })
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(100) commissionRate?: number;
  @ApiPropertyOptional({ minimum: 0, maximum: 10 })
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(10) priorityDispatchWeight?: number;
  @ApiPropertyOptional({ default: false }) @IsOptional() @IsBoolean() autoRenewAllowed?: boolean;
  @ApiPropertyOptional({ default: 0 }) @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(720) gracePeriodHours?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) refundPolicy?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() activeFrom?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() activeTo?: string;
  @ApiPropertyOptional({ default: true }) @IsOptional() @IsBoolean() active?: boolean;
}

export class RiderPayoutBatchCreateDto {
  @ApiProperty({ type: [String] }) @IsArray() @ArrayMaxSize(500) @IsString({ each: true }) riderIds: string[];
  @ApiProperty() @IsDateString() periodFrom: string;
  @ApiProperty() @IsDateString() periodTo: string;
  @ApiProperty({ enum: ['bank', 'upi'] }) @IsIn(['bank', 'upi']) method: 'bank' | 'upi';
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) notes?: string;
}

export class RiderPenaltyResolveDto {
  @ApiProperty({ enum: ['uphold', 'waive'] })
  @IsIn(['uphold', 'waive']) decision: 'uphold' | 'waive';
  @ApiProperty() @IsString() @Length(3, 500) note: string;
}

export class RiderIncentiveCreateDto {
  @ApiProperty({
    enum: [
      'zone',
      'streak',
      'peak',
      'goodwill',
      'other',
      'milestone_weekly',
      'milestone_rating',
      'milestone_monthly',
      'milestone_streak',
      'milestone_other',
    ],
  })
  @IsIn([
    'zone',
    'streak',
    'peak',
    'goodwill',
    'other',
    'milestone_weekly',
    'milestone_rating',
    'milestone_monthly',
    'milestone_streak',
    'milestone_other',
  ])
  type:
    | 'zone'
    | 'streak'
    | 'peak'
    | 'goodwill'
    | 'other'
    | 'milestone_weekly'
    | 'milestone_rating'
    | 'milestone_monthly'
    | 'milestone_streak'
    | 'milestone_other';
  @ApiProperty({ minimum: 0.01, maximum: 100000 })
  @Type(() => Number) @IsNumber() @Min(0.01) @Max(100000) amount: number;
  @ApiProperty() @IsString() @Length(3, 500) reason: string;
  @ApiPropertyOptional({ description: 'Optional campaign/reference id; duplicate rider+reference returns the existing entry.' })
  @IsOptional() @IsString() @Length(3, 80) referenceId?: string;
}

export class AdminListQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) status?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) zoneId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) q?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() from?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() to?: string;
  @ApiPropertyOptional({ default: 1 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @ApiPropertyOptional({ default: 20, maximum: 100 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
}

export const ADMIN_RTO_OVERRIDE_ACTIONS = [
  'waive_fee',
  'override_fee',
  'force_no_show',
  'force_rto_in_progress',
  'force_rto_completed',
  'cancel_job',
  'reinstate_search',
] as const;
export type AdminRtoOverrideAction = (typeof ADMIN_RTO_OVERRIDE_ACTIONS)[number];

export class AdminRtoOverrideDto {
  @ApiProperty({ enum: [...ADMIN_RTO_OVERRIDE_ACTIONS] })
  @IsIn([...ADMIN_RTO_OVERRIDE_ACTIONS])
  action: AdminRtoOverrideAction;
  @ApiProperty() @IsString() @Length(3, 500) reason: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) note?: string;
  @ApiPropertyOptional({ minimum: 0, maximum: 1000000 })
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(1000000) amount?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() feeWaived?: boolean;
}

// ---------------------------------------------------------------------------
// Fraud / abuse blacklist + risk events (Chunk 7.4)
// ---------------------------------------------------------------------------

export class FraudBlacklistCreateDto {
  @ApiProperty({ enum: [...FRAUD_IDENTIFIER_TYPES] })
  @IsIn([...FRAUD_IDENTIFIER_TYPES])
  type: FraudIdentifierType;
  @ApiProperty({
    description: 'Raw identifier (phone/customerId/riderId/deviceId/email); hashed with HMAC-SHA256 and never returned or logged.',
    minLength: 3,
    maxLength: 160,
  })
  @IsString()
  @Length(3, 160)
  value: string;
  @ApiProperty({ minLength: 3, maxLength: 300 })
  @IsString()
  @Length(3, 300)
  reason: string;
  @ApiPropertyOptional({ description: 'Optional ISO expiry; must be in the future. Omit for no expiry.' })
  @IsOptional()
  @IsDateString()
  expiresAt?: string;
}

export class FraudBlacklistRevokeDto {
  @ApiProperty({ minLength: 3, maxLength: 300 })
  @IsString()
  @Length(3, 300)
  reason: string;
}

export class FraudBlacklistListQueryDto {
  @ApiPropertyOptional({ enum: [...FRAUD_IDENTIFIER_TYPES] })
  @IsOptional()
  @IsIn([...FRAUD_IDENTIFIER_TYPES])
  type?: FraudIdentifierType;
  @ApiPropertyOptional({ enum: ['true', 'false'] })
  @IsOptional()
  @IsIn(['true', 'false'])
  active?: 'true' | 'false';
  @ApiPropertyOptional({ maxLength: 80, description: 'Search entryId/masked value/reason' })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  q?: string;
  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;
  @ApiPropertyOptional({ default: 20, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class FraudEventListQueryDto {
  @ApiPropertyOptional({ maxLength: 80, example: 'location_abuse' })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  eventType?: string;
  @ApiPropertyOptional({ enum: ['low', 'medium', 'high', 'critical'] })
  @IsOptional()
  @IsIn(['low', 'medium', 'high', 'critical'])
  severity?: 'low' | 'medium' | 'high' | 'critical';
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) riderId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) jobId?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() from?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() to?: string;
  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;
  @ApiPropertyOptional({ default: 20, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}
