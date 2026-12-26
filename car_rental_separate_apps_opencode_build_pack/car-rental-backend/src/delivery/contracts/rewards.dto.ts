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
import { COMMISSION_SLAB_MODES, type CommissionSlabMode } from '../rewards/commission-slabs.rules';
import { REWARD_PERIOD_TYPES, type RewardPeriodType } from '../rewards/reward-periods.rules';
import {
  REWARD_AUDIENCES,
  REWARD_METRICS,
  REWARD_SERVICE_SCOPES,
  REWARD_TYPES,
  type RewardAudience,
  type RewardMetric,
  type RewardServiceScope,
  type RewardType,
} from '../rewards/reward-eligibility.rules';

const REWARD_PROGRAM_CODE_RE = /^[A-Z0-9][A-Z0-9_-]{1,39}$/;
const REWARD_RULE_CODE_RE = /^[A-Z0-9][A-Z0-9_-]{1,47}$/;

// ---------------------------------------------------------------------------
// Request DTOs
// ---------------------------------------------------------------------------

export class CommissionSlabTierDto {
  @ApiProperty({ minimum: 1, example: 1 }) @Type(() => Number) @IsInt() @Min(1) fromRide: number;
  @ApiPropertyOptional({ nullable: true, example: 10, description: 'Null for the open-ended last tier' })
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) toRide?: number | null;
  @ApiProperty({ minimum: 0, maximum: 10000, example: 1500 }) @Type(() => Number) @IsInt() @Min(0) @Max(10000) rateBps: number;
}

export class RewardProgramUpsertDto {
  @ApiPropertyOptional({ example: 'WHEELHOUSE_REWARDS_V1' })
  @IsOptional() @IsString() @Matches(REWARD_PROGRAM_CODE_RE, {
    message: 'code must be 2-40 uppercase letters, digits, underscore or hyphen',
  })
  code?: string;
  @ApiPropertyOptional({ example: 'Kwiqdo Rewards' })
  @IsOptional() @IsString() @Length(2, 80) name?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) description?: string;
  @ApiPropertyOptional({ enum: ['captain', 'customer', 'both'], default: 'both' })
  @IsOptional() @IsIn(['captain', 'customer', 'both']) audience?: 'captain' | 'customer' | 'both';
  @ApiPropertyOptional({ enum: ['draft', 'active', 'paused', 'archived'] })
  @IsOptional() @IsIn(['draft', 'active', 'paused', 'archived']) status?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() effectiveFrom?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() effectiveTo?: string;
  @ApiPropertyOptional({ minimum: 0, maximum: 1000000000 })
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(1_000_000_000) monthlyBudgetCapPaise?: number;
  @ApiPropertyOptional({
    minimum: 0,
    maximum: 1000000000,
    description: 'Monthly customer cashback budget cap in paise. 0 = auto 35% of gross monthly commission.',
  })
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(1_000_000_000)
  monthlyCashbackBudgetCapPaise?: number;
  @ApiPropertyOptional({ minimum: 0, maximum: 1000000 })
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(1_000_000) parcelMinValuePaise?: number;
  @ApiPropertyOptional({ default: false, description: 'Settle unused monthly cashback remainder at month end. Default OFF: unused cashback expires.' })
  @IsOptional() @IsBoolean() settleRemainderAtMonthEnd?: boolean;
  @ApiPropertyOptional({ default: 90, minimum: 0, maximum: 3650, description: 'Default free-day credit expiry in days from grant date (0 = no expiry).' })
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(3650) creditExpiryDays?: number;
  @ApiPropertyOptional({ minimum: 0, maximum: 10000, default: 500, description: 'No-Pass customer instant discount rate in bps (500 = 5%)' })
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(10000) customerDiscountNoPassBps?: number;
  @ApiPropertyOptional({ minimum: 0, maximum: 10000, default: 1000, description: 'Pass customer instant discount rate in bps (1000 = 10%)' })
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(10000) customerDiscountPassBps?: number;
  @ApiPropertyOptional({ type: [Number], default: [1, 3, 5], description: 'Eligible completed-ride ordinals for No-Pass customers in the IST month' })
  @IsOptional() @IsArray() @ArrayMinSize(1) @ArrayMaxSize(20)
  @Type(() => Number) @IsInt({ each: true }) @Min(1, { each: true }) @Max(100, { each: true })
  customerDiscountNoPassRideOrdinals?: number[];
  @ApiPropertyOptional({ default: true, description: 'Pass customers receive the discount on every ride' })
  @IsOptional() @IsBoolean() customerDiscountPassAllRides?: boolean;
  @ApiPropertyOptional({ minimum: 0, maximum: 1000000000, default: 3000, description: 'No-Pass per-ride discount cap in paise (₹30)' })
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(1_000_000_000) customerDiscountNoPassPerRideCapPaise?: number;
  @ApiPropertyOptional({ minimum: 0, maximum: 1000000000, default: 19900, description: 'No-Pass monthly discount cap in paise (₹199)' })
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(1_000_000_000) customerDiscountNoPassMonthlyCapPaise?: number;
  @ApiPropertyOptional({ minimum: 0, maximum: 1000000000, default: 5000, description: 'Pass per-ride discount cap in paise (₹50)' })
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(1_000_000_000) customerDiscountPassPerRideCapPaise?: number;
  @ApiPropertyOptional({ minimum: 0, maximum: 1000000000, default: 39900, description: 'Pass monthly discount cap in paise (₹399)' })
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(1_000_000_000) customerDiscountPassMonthlyCapPaise?: number;
  @ApiPropertyOptional({ enum: ['platform'], default: 'platform' })
  @IsOptional() @IsIn(['platform']) customerDiscountFunding?: 'platform';
  @ApiPropertyOptional({ enum: ['fare_before_tax'], default: 'fare_before_tax' })
  @IsOptional() @IsIn(['fare_before_tax']) customerDiscountBase?: 'fare_before_tax';
  @ApiPropertyOptional({ default: true }) @IsOptional() @IsBoolean() active?: boolean;
}

export class SuperadminRewardProgramUpsertDto extends RewardProgramUpsertDto {
  @ApiProperty({ example: 'comp_demo_seed01', description: "Tenant companyId or 'platform' for default" })
  @IsString() @Length(2, 80) companyId: string;
}

export class RewardRuleUpsertDto {
  @ApiPropertyOptional({ example: 'WEEKLY_100_TRIPS' })
  @IsOptional() @IsString() @Matches(REWARD_RULE_CODE_RE, {
    message: 'code must be 2-48 uppercase letters, digits, underscore or hyphen',
  })
  code?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(2, 120) title?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) description?: string;
  @ApiPropertyOptional({ enum: [...REWARD_AUDIENCES] })
  @IsOptional() @IsIn([...REWARD_AUDIENCES]) audience?: RewardAudience;
  @ApiPropertyOptional({ enum: [...REWARD_METRICS] })
  @IsOptional() @IsIn([...REWARD_METRICS]) metric?: RewardMetric;
  @ApiPropertyOptional({ enum: [...REWARD_SERVICE_SCOPES] })
  @IsOptional() @IsIn([...REWARD_SERVICE_SCOPES]) serviceScope?: RewardServiceScope;
  @ApiPropertyOptional({ enum: [...REWARD_PERIOD_TYPES] })
  @IsOptional() @IsIn([...REWARD_PERIOD_TYPES]) periodType?: RewardPeriodType;
  @ApiPropertyOptional({ minimum: 0 }) @IsOptional() @Type(() => Number) @IsNumber() @Min(0) threshold?: number;
  @ApiPropertyOptional({ minimum: 0 }) @IsOptional() @Type(() => Number) @IsInt() @Min(0) minSample?: number;
  @ApiPropertyOptional({ minimum: 0 }) @IsOptional() @Type(() => Number) @IsInt() @Min(0) minRideFarePaise?: number;
  @ApiPropertyOptional({ enum: ['bike', 'auto', 'cab'] }) @IsOptional() @IsString() @IsIn(['bike', 'auto', 'cab']) vehicleCategory?: 'bike' | 'auto' | 'cab';
  @ApiPropertyOptional({ minimum: 0 }) @IsOptional() @Type(() => Number) @IsInt() @Min(0) minTripsPerDay?: number;
  @ApiPropertyOptional({ enum: [...REWARD_TYPES] })
  @IsOptional() @IsIn([...REWARD_TYPES]) rewardType?: RewardType;
  @ApiPropertyOptional({ minimum: 0 }) @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(10_000_000) rewardValuePaise?: number;
  @ApiPropertyOptional({ minimum: 0 }) @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(365) rewardDays?: number;
  @ApiPropertyOptional({ minimum: 0 }) @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(100) maxRides?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() requiresPass?: boolean;
  @ApiPropertyOptional({ minimum: 0, maximum: 10000, description: 'Anti-gaming minimum offer acceptance rate in bps (7000 = 70%)' })
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(10000) minAcceptanceRateBps?: number;
  @ApiPropertyOptional({ minimum: 0, maximum: 10000, description: 'Anti-gaming maximum pilot cancellation rate in bps (1000 = 10%)' })
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(10000) maxCancelRateBps?: number;
  @ApiPropertyOptional({ minimum: 0, maximum: 3650, description: 'Optional per-rule free-day credit expiry in days (overrides program default)' })
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(3650) creditExpiryDays?: number;
  @ApiPropertyOptional({ minimum: 1 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) maxPerPeriod?: number;
  @ApiPropertyOptional({ default: true }) @IsOptional() @IsBoolean() stackable?: boolean;
  @ApiPropertyOptional({ default: true }) @IsOptional() @IsBoolean() active?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsDateString() effectiveFrom?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() effectiveTo?: string;
  @ApiPropertyOptional({ minimum: 0 }) @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(9999) displayOrder?: number;
}

export class CommissionSlabConfigCreateDto {
  @ApiProperty({ enum: [...COMMISSION_SLAB_MODES], default: 'marginal_per_ride' })
  @IsOptional() @IsIn([...COMMISSION_SLAB_MODES]) mode?: CommissionSlabMode;
  @ApiProperty({ type: [CommissionSlabTierDto] })
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(12)
  @ValidateNested({ each: true }) @Type(() => CommissionSlabTierDto)
  slabs: CommissionSlabTierDto[];
  @ApiPropertyOptional() @IsOptional() @IsDateString() effectiveFrom?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() effectiveTo?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) notes?: string;
  @ApiPropertyOptional({ default: true }) @IsOptional() @IsBoolean() active?: boolean;
}

export class SuperadminCommissionSlabConfigCreateDto extends CommissionSlabConfigCreateDto {
  @ApiProperty({ example: 'comp_demo_seed01' }) @IsString() @Length(2, 80) companyId: string;
}

export class CommissionSlabConfigPatchDto {
  @ApiPropertyOptional() @IsOptional() @IsBoolean() active?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsDateString() effectiveTo?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) notes?: string;
}

export class RewardSimulateDto {
  @ApiPropertyOptional({ description: 'Program to simulate; defaults to the active program (or locked defaults)' })
  @IsOptional() @IsString() @MaxLength(80) programId?: string;
  @ApiPropertyOptional({ description: 'Superadmin only: tenant companyId to scope defaults/budget' })
  @IsOptional() @IsString() @Length(2, 80) companyId?: string;
  @ApiProperty({ enum: ['captain', 'customer'] }) @IsIn(['captain', 'customer']) audience: 'captain' | 'customer';
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) completedRides?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) completedJobs?: number;
  @ApiPropertyOptional({ description: 'Admin only: test the 35% gross-commission auto cashback cap' })
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) grossMonthlyCommissionPaise?: number;
  @ApiPropertyOptional({ description: 'Anti-gaming acceptance rate in bps (7000 = 70%)' })
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(10000) acceptanceRateBps?: number;
  @ApiPropertyOptional({ description: 'Anti-gaming pilot cancel rate in bps (1000 = 10%)' })
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(10000) cancelRateBps?: number;
  @ApiPropertyOptional({ type: [Number] }) @IsOptional() @IsArray() @IsNumber({}, { each: true }) parcelValuesPaise?: number[];
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) ratedTrips?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(5) ratingAvg?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) activeDays?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) streakDays?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) valueRides?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() passActive?: boolean;
  @ApiPropertyOptional({ minimum: 0 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) tripNumber?: number;
  @ApiPropertyOptional({ minimum: 0 }) @IsOptional() @Type(() => Number) @IsInt() @Min(0) commissionBasePaise?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() freeDayActive?: boolean;
  @ApiPropertyOptional({ minimum: 1, description: 'Customer simulator: completed ride ordinal in the IST month (1st, 3rd, 5th...)' })
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(1000) rideOrdinal?: number;
  @ApiPropertyOptional({ minimum: 0, description: 'Customer simulator: ride fare in paise before tax/fees' })
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(10_000_000) rideFarePaise?: number;
  @ApiPropertyOptional({ minimum: 0, description: 'Customer simulator: discount already used this IST month in paise' })
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(1_000_000_000) monthlyDiscountUsedPaise?: number;
  @ApiPropertyOptional() @IsOptional() @IsDateString() now?: string;
}

export class RewardGrantsQueryDto {
  @ApiPropertyOptional({ default: 1 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @ApiPropertyOptional({ default: 20 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
  @ApiPropertyOptional({ enum: ['captain', 'customer'] }) @IsOptional() @IsIn(['captain', 'customer']) audience?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(40) status?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(20) monthKey?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) programId?: string;
}

export class RewardBudgetQueryDto {
  @ApiPropertyOptional({ example: '2026-12', description: 'IST calendar month YYYY-MM (defaults to current month)' })
  @IsOptional() @Matches(/^\d{4}-\d{2}$/) monthKey?: string;
}

export class SuperadminRewardsQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(2, 80) companyId?: string;
  @ApiPropertyOptional({ example: '2026-12' }) @IsOptional() @Matches(/^\d{4}-\d{2}$/) monthKey?: string;
}

export class RewardRevokeGrantDto {
  @ApiProperty({ example: 'Duplicate grant detected during reconciliation' })
  @IsString() @Length(3, 500) reason: string;
}

// ---------------------------------------------------------------------------
// Response DTOs
// ---------------------------------------------------------------------------

export class RewardProgramDto {
  @ApiProperty() @IsString() programId: string;
  @ApiProperty() @IsString() companyId: string;
  @ApiProperty() @IsString() code: string;
  @ApiProperty() @IsString() name: string;
  @ApiPropertyOptional() @IsOptional() @IsString() description?: string;
  @ApiProperty({ enum: ['captain', 'customer', 'both'] }) @IsString() audience: string;
  @ApiProperty({ enum: ['draft', 'active', 'paused', 'archived'] }) @IsString() status: string;
  @ApiProperty({ example: 'INR' }) @IsString() currency: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() effectiveFrom?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() effectiveTo?: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) monthlyBudgetCapPaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) monthlyCashbackBudgetCapPaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) parcelMinValuePaise: number;
  @ApiProperty() @IsBoolean() settleRemainderAtMonthEnd: boolean;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) creditExpiryDays: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) @Max(10000) customerDiscountNoPassBps: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) @Max(10000) customerDiscountPassBps: number;
  @ApiProperty({ type: [Number] }) @IsArray() @IsInt({ each: true }) customerDiscountNoPassRideOrdinals: number[];
  @ApiProperty() @IsBoolean() customerDiscountPassAllRides: boolean;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) customerDiscountNoPassPerRideCapPaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) customerDiscountNoPassMonthlyCapPaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) customerDiscountPassPerRideCapPaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) customerDiscountPassMonthlyCapPaise: number;
  @ApiProperty({ enum: ['platform'] }) @IsString() customerDiscountFunding: string;
  @ApiProperty({ enum: ['fare_before_tax'] }) @IsString() customerDiscountBase: string;
  @ApiProperty() @IsBoolean() active: boolean;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(1) version: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) ruleCount?: number;
  @ApiPropertyOptional() @IsOptional() @IsDateString() createdAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() updatedAt?: string;
}

export class RewardRuleDto {
  @ApiProperty() @IsString() ruleId: string;
  @ApiProperty() @IsString() companyId: string;
  @ApiProperty() @IsString() programId: string;
  @ApiProperty() @IsString() code: string;
  @ApiProperty() @IsString() title: string;
  @ApiPropertyOptional() @IsOptional() @IsString() description?: string;
  @ApiProperty({ enum: [...REWARD_AUDIENCES] }) @IsString() audience: string;
  @ApiProperty({ enum: [...REWARD_METRICS] }) @IsString() metric: string;
  @ApiProperty({ enum: [...REWARD_SERVICE_SCOPES] }) @IsString() serviceScope: string;
  @ApiProperty({ enum: [...REWARD_PERIOD_TYPES] }) @IsString() periodType: string;
  @ApiProperty() @Type(() => Number) @IsNumber() @Min(0) threshold: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) minSample?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) minRideFarePaise?: number;
  @ApiPropertyOptional({ enum: ['bike', 'auto', 'cab'] }) @IsOptional() @IsString() vehicleCategory?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) minTripsPerDay?: number;
  @ApiProperty({ enum: [...REWARD_TYPES] }) @IsString() rewardType: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) rewardValuePaise?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) rewardDays?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) maxRides?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() requiresPass?: boolean;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(10000) minAcceptanceRateBps?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(10000) maxCancelRateBps?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(3650) creditExpiryDays?: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(1) maxPerPeriod: number;
  @ApiProperty() @IsBoolean() stackable: boolean;
  @ApiProperty() @IsBoolean() active: boolean;
  @ApiPropertyOptional() @IsOptional() @IsDateString() effectiveFrom?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() effectiveTo?: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) displayOrder: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(1) version: number;
  @ApiPropertyOptional() @IsOptional() @IsDateString() createdAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() updatedAt?: string;
}

export class CommissionSlabConfigDto {
  @ApiProperty() @IsString() configId: string;
  @ApiProperty() @IsString() companyId: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(1) version: number;
  @ApiProperty({ enum: [...COMMISSION_SLAB_MODES] }) @IsString() mode: string;
  @ApiProperty({ type: [CommissionSlabTierDto] }) @IsArray() slabs: CommissionSlabTierDto[];
  @ApiProperty() @IsDateString() effectiveFrom: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() effectiveTo?: string;
  @ApiProperty() @IsBoolean() active: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() notes?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() createdAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() updatedAt?: string;
}

export class RewardSimulationRuleDto {
  @ApiPropertyOptional() @IsOptional() @IsString() ruleId?: string;
  @ApiProperty() @IsString() code: string;
  @ApiProperty() @IsString() title: string;
  @ApiProperty() @IsString() audience: string;
  @ApiProperty() @IsString() metric: string;
  @ApiProperty() @IsString() periodType: string;
  @ApiProperty() @IsString() periodKey: string;
  @ApiProperty() @Type(() => Number) @IsNumber() current: number;
  @ApiProperty() @Type(() => Number) @IsNumber() target: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) minSample?: number;
  @ApiProperty() @IsBoolean() sampleMet: boolean;
  @ApiProperty() @Type(() => Number) @IsNumber() progressPct: number;
  @ApiProperty() @IsBoolean() achieved: boolean;
  @ApiProperty() @IsString() rewardType: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) rewardValuePaise?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) rewardDays?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) maxRides?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() requiresPass?: boolean;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) minAcceptanceRateBps?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) maxCancelRateBps?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) acceptanceRateBps?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) cancelRateBps?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() gateMet?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() gateFailureReason?: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) estimatedPayoutPaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) estimatedFreeDayCredits: number;
}

export class RewardSimulationSlabDto {
  @ApiProperty() @Type(() => Number) @IsInt() @Min(1) tripNumber: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) rateBps: number;
  @ApiPropertyOptional() @IsOptional() @IsObject() slab?: Record<string, any>;
  @ApiProperty() @IsString() mode: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() configVersion?: number;
  @ApiProperty() @IsBoolean() freeDayActive: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() overrideReason?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) estimatedCommissionPaise?: number;
}

export class RewardSimulationCashbackDto {
  @ApiProperty() @IsBoolean() passActive: boolean;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) rideCount: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) valueRideCount: number;
  @ApiPropertyOptional() @IsOptional() @IsString() eligibleTierCode?: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) totalCashbackPaise: number;
  @ApiProperty({ type: [Number] }) @IsArray() @IsNumber({}, { each: true }) installmentsPaise: number[];
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) unlockAfterRides?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) redemptionWindowStartRide?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) redemptionWindowEndRide?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) monthlyCashbackBudgetCapPaise?: number;
}

export class RewardSimulationDiscountDto {
  @ApiProperty() @IsBoolean() passActive: boolean;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) rideOrdinal: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) farePaise: number;
  @ApiProperty() @IsBoolean() eligible: boolean;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) rateBps: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) perRideCapPaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) monthlyCapPaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) monthlyUsedPaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) monthlyReservedPaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) monthlyRemainingPaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) appliedPaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) monthlyRemainingAfterPaise: number;
  @ApiProperty() @IsString() ruleLabel: string;
  @ApiProperty() @IsString() funding: string;
  @ApiProperty() @IsString() base: string;
}

export class RewardSimulationDto {
  @ApiProperty() @IsDateString() generatedAt: string;
  @ApiProperty({ enum: ['captain', 'customer'] }) @IsString() audience: string;
  @ApiPropertyOptional() @IsOptional() @IsString() programId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() programCode?: string;
  @ApiProperty({ enum: ['Asia/Kolkata'] }) @IsString() timezone: string;
  @ApiProperty({ type: [RewardSimulationRuleDto] }) @IsArray() rules: RewardSimulationRuleDto[];
  @ApiProperty() @IsObject() metrics: Record<string, any>;
  @ApiProperty() @IsObject() summary: Record<string, any>;
  @ApiPropertyOptional() @IsOptional() @IsObject() slab?: RewardSimulationSlabDto;
  @ApiPropertyOptional() @IsOptional() @IsObject() cashback?: RewardSimulationCashbackDto;
  @ApiPropertyOptional() @IsOptional() @IsObject() discount?: RewardSimulationDiscountDto;
  @ApiProperty() @IsObject() budget: Record<string, any>;
}

export class RewardGrantDto {
  @ApiProperty() @IsString() grantId: string;
  @ApiProperty() @IsString() companyId: string;
  @ApiProperty({ enum: ['captain', 'customer'] }) @IsString() audience: string;
  @ApiProperty() @IsString() subjectId: string;
  @ApiProperty() @IsString() ruleId: string;
  @ApiProperty() @IsString() ruleCode: string;
  @ApiPropertyOptional() @IsOptional() @IsString() programId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() periodType?: string;
  @ApiProperty() @IsString() periodKey: string;
  @ApiProperty() @IsString() monthKey: string;
  @ApiProperty() @IsString() rewardType: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) rewardValuePaise?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) rewardDays?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) maxRides?: number;
  @ApiProperty() @IsString() status: string;
  @ApiPropertyOptional() @IsOptional() @IsString() note?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() ledgerEntryId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() voucherId?: string;
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() creditIds?: string[];
  @ApiPropertyOptional() @IsOptional() @IsDateString() grantedAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() revokedAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() revokedBy?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() revokeReason?: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(1) version: number;
  @ApiPropertyOptional() @IsOptional() @IsDateString() createdAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() updatedAt?: string;
}

export class RewardGrantListDto {
  @ApiProperty({ type: [RewardGrantDto] }) @IsArray() items: RewardGrantDto[];
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) total: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(1) page: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(1) limit: number;
}

export class RewardBudgetDto {
  @ApiProperty() @IsString() companyId: string;
  @ApiProperty() @IsString() monthKey: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) capPaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) grantedPaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) pendingPaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) remainingPaise: number;
  @ApiProperty() @Type(() => Number) @IsNumber() @Min(0) @Max(100) usedPct: number;
  @ApiProperty() @IsBoolean() withinCap: boolean;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) grantsCount: number;
  @ApiPropertyOptional({ description: 'Monthly gross commission (ride financials + delivery commission) in paise' })
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) grossCommissionPaise?: number;
  @ApiPropertyOptional({ description: 'Pilot rewards cost (bonus grants + free-day commission saved) in paise' })
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) captainRewardsPaise?: number;
  @ApiPropertyOptional({ description: 'Pilot rewards as % of gross commission' })
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) captainRewardsPct?: number;
  @ApiPropertyOptional({ enum: ['ok', 'yellow', 'red'], description: 'Yellow at >=18%, red at >=22%' })
  @IsOptional() @IsIn(['ok', 'yellow', 'red']) captainRewardsAlert?: 'ok' | 'yellow' | 'red';
  @ApiProperty() @IsDateString() generatedAt: string;
}

export class SuperadminRewardBudgetCompanyDto {
  @ApiProperty() @IsString() companyId: string;
  @ApiPropertyOptional() @IsOptional() @IsString() programCode?: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) capPaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) grantedPaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) remainingPaise: number;
  @ApiProperty() @Type(() => Number) @IsNumber() @Min(0) @Max(100) usedPct: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) grantsCount: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) grossCommissionPaise?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) captainRewardsPaise?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() @Min(0) captainRewardsPct?: number;
  @ApiPropertyOptional({ enum: ['ok', 'yellow', 'red'] })
  @IsOptional() @IsIn(['ok', 'yellow', 'red']) captainRewardsAlert?: 'ok' | 'yellow' | 'red';
}

export class SuperadminRewardBudgetOverviewDto {
  @ApiProperty() @IsString() monthKey: string;
  @ApiProperty() @IsDateString() generatedAt: string;
  @ApiProperty({ type: [SuperadminRewardBudgetCompanyDto] })
  @IsArray() companies: SuperadminRewardBudgetCompanyDto[];
}

// ---------------------------------------------------------------------------
// Captain runtime: free-day credits + current commission (Phase 2)
// ---------------------------------------------------------------------------

export class FreeDayCreditDto {
  @ApiProperty() @IsString() creditId: string;
  @ApiProperty() @IsString() companyId: string;
  @ApiProperty() @IsString() riderId: string;
  @ApiPropertyOptional() @IsOptional() @IsString() sourceRuleId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() sourcePeriodKey?: string;
  @ApiProperty({ enum: ['available', 'used', 'expired'] }) @IsString() status: string;
  @ApiPropertyOptional() @IsOptional() @IsString() usedIstDate?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) commissionSavedPaise?: number;
  @ApiProperty() @IsDateString() grantedAt: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() expiresAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() usedAt?: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) version: number;
}

export class FreeDayActivationDto {
  @ApiProperty() @IsString() activationId: string;
  @ApiProperty() @IsString() companyId: string;
  @ApiProperty() @IsString() riderId: string;
  @ApiProperty() @IsString() istDate: string;
  @ApiProperty() @IsString() creditId: string;
  @ApiProperty({ enum: ['active', 'closed'] }) @IsString() status: string;
  @ApiProperty() @IsDateString() activatedAt: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() closedAt?: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) commissionSavedPaise: number;
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() coveredRideIds?: string[];
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() coveredJobIds?: string[];
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) version: number;
}

export class FreeDayWalletDto {
  @ApiProperty() @IsString() companyId: string;
  @ApiProperty() @IsString() riderId: string;
  @ApiProperty() @IsString() istDate: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) availableCount: number;
  @ApiProperty({ type: [FreeDayCreditDto] }) @IsArray() availableCredits: FreeDayCreditDto[];
  @ApiPropertyOptional() @IsOptional() @IsObject() activeToday?: FreeDayActivationDto;
  @ApiProperty({ type: [FreeDayActivationDto] }) @IsArray() activations: FreeDayActivationDto[];
  @ApiProperty({ type: [FreeDayCreditDto] }) @IsArray() history: FreeDayCreditDto[];
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) totalCommissionSavedPaise: number;
  @ApiProperty() @IsDateString() generatedAt: string;
}

export class FreeDayActivationResultDto {
  @ApiProperty() @IsBoolean() ok: boolean;
  @ApiProperty() @IsBoolean() replayed: boolean;
  @ApiProperty() @IsObject() activation: FreeDayActivationDto;
  @ApiProperty() @IsObject() credit: FreeDayCreditDto;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) retroRefundPaise: number;
  @ApiProperty() @IsObject() wallet: FreeDayWalletDto;
}

export class RiderCommissionSlabTierDto {
  @ApiProperty() @Type(() => Number) @IsInt() @Min(1) slab: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(1) fromRide: number;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @Type(() => Number) toRide?: number | null;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) rateBps: number;
  @ApiProperty() @Type(() => Number) @IsNumber() ratePercent: number;
  @ApiProperty() @IsBoolean() current: boolean;
}

export class RiderCommissionCurrentDto {
  @ApiProperty() @IsString() companyId: string;
  @ApiProperty() @IsString() riderId: string;
  @ApiProperty() @IsString() istDate: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) todayCount: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) todayRideCount: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) todayQualifyingJobCount: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(1) nextTripNumber: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) rateBps: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) baseRateBps: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(1) slabNumber: number;
  @ApiProperty() @IsObject() slab: Record<string, any>;
  @ApiProperty() @IsString() mode: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() configVersion?: number;
  @ApiProperty() @IsBoolean() freeDayActive: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() overrideReason?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() activationId?: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) freeDayCreditsAvailable: number;
  @ApiProperty({ type: [RiderCommissionSlabTierDto] }) @IsArray() slabs: RiderCommissionSlabTierDto[];
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() nextSlabFromRide?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) ridesToNextSlab?: number;
  @ApiProperty() @IsDateString() generatedAt: string;
}

// ---------------------------------------------------------------------------
// Captain runtime: rewards snapshot + history (Phase 3)
// ---------------------------------------------------------------------------

export class RiderRewardRuleProgressDto {
  @ApiProperty() @IsString() ruleId: string;
  @ApiProperty() @IsString() code: string;
  @ApiProperty() @IsString() title: string;
  @ApiPropertyOptional() @IsOptional() @IsString() description?: string;
  @ApiProperty() @IsString() metric: string;
  @ApiProperty() @IsString() serviceScope: string;
  @ApiProperty() @IsString() periodType: string;
  @ApiProperty() @IsString() periodKey: string;
  @ApiProperty() @IsDateString() periodStart: string;
  @ApiProperty() @IsDateString() periodEnd: string;
  @ApiProperty() @IsDateString() resetsAt: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) countdownSeconds: number;
  @ApiProperty() @Type(() => Number) @IsNumber() current: number;
  @ApiProperty() @Type(() => Number) @IsNumber() target: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) minSample?: number;
  @ApiProperty() @IsBoolean() sampleMet: boolean;
  @ApiProperty() @Type(() => Number) @IsNumber() progressPct: number;
  @ApiProperty() @IsBoolean() achieved: boolean;
  @ApiProperty() @IsString() rewardType: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) rewardValuePaise?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) rewardDays?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) maxRides?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() requiresPass?: boolean;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) estimatedPayoutPaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) estimatedFreeDayCredits: number;
  @ApiPropertyOptional() @IsOptional() @IsString() grantId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() grantStatus?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) minAcceptanceRateBps?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) maxCancelRateBps?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) acceptanceRateBps?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) cancelRateBps?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() gateMet?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() gateFailureReason?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) creditExpiryDays?: number;
}

export class RiderRewardsSnapshotDto {
  @ApiProperty() @IsString() companyId: string;
  @ApiProperty() @IsString() riderId: string;
  @ApiProperty() @IsDateString() asOf: string;
  @ApiProperty({ enum: ['Asia/Kolkata'] }) @IsString() timezone: string;
  @ApiPropertyOptional() @IsOptional() @IsString() programId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() programCode?: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(1) programVersion: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(1) ruleVersion: number;
  @ApiProperty({ type: RiderCommissionCurrentDto }) commission: RiderCommissionCurrentDto;
  @ApiProperty({ type: [RiderRewardRuleProgressDto] })
  @IsArray()
  rules: RiderRewardRuleProgressDto[];
  @ApiProperty({ type: [RiderRewardRuleProgressDto] })
  @IsArray()
  nextTargets: RiderRewardRuleProgressDto[];
  @ApiProperty({ type: FreeDayWalletDto }) freeDays: FreeDayWalletDto;
  @ApiProperty({ type: [RewardGrantDto] }) @IsArray() recentGrants: RewardGrantDto[];
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) bonusEarnedPaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) commissionSavedPaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) totalEarnedPaise: number;
  @ApiProperty() @IsBoolean() freeDayActive: boolean;
  @ApiPropertyOptional() @IsOptional() @IsDateString() nextResetAt?: string;
}
