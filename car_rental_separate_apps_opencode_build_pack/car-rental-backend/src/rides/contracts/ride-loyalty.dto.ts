import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  RIDE_LOYALTY_AUDIENCES,
  RIDE_LOYALTY_BADGE_KINDS,
  RIDE_LOYALTY_PERK_CODES,
} from '../loyalty/ride-loyalty.rules';

export class RideLoyaltyPerkDto {
  @ApiProperty({ enum: [...RIDE_LOYALTY_PERK_CODES] })
  @IsString() @IsIn([...RIDE_LOYALTY_PERK_CODES]) code: string;
  @ApiProperty() @IsString() label: string;
  @ApiProperty() @IsString() description: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() value?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() valueLabel?: string;
}

export class RideLoyaltyTierDto {
  @ApiProperty() @IsString() code: string;
  @ApiProperty() @IsString() name: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(1) rank: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) minCompletedTrips: number;
  @ApiPropertyOptional() @IsOptional() @IsString() badgeCode?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() badgeTitle?: string;
}

export class RideLoyaltyTierProgressDto {
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) completedTrips: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) currentTierMinTrips: number;
  @ApiPropertyOptional() @IsOptional() @IsString() nextTierCode?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() nextTierName?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) nextTierMinTrips?: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) tripsToNextTier: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) @Max(100) progressPct: number;
}

export class RideLoyaltyWeeklyStreakDto {
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) current: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) best: number;
  @ApiProperty() @IsString() weekKey: string;
  @ApiProperty() @IsBoolean() currentWeekQualified: boolean;
  @ApiProperty() @IsDateString() resetsAt: string;
}

export class RideLoyaltyMonthlyStreakDto {
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) current: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) best: number;
  @ApiProperty() @IsString() monthKey: string;
  @ApiProperty() @IsBoolean() currentMonthQualified: boolean;
  @ApiProperty() @IsDateString() resetsAt: string;
}

export class RideLoyaltyDailyStreakDto {
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) current: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) best: number;
  @ApiProperty() @IsString() dayKey: string;
  @ApiProperty() @IsBoolean() currentDayQualified: boolean;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(1) minTripsPerDay: number;
  @ApiProperty() @IsDateString() resetsAt: string;
}

export class RideLoyaltyStreaksDto {
  @ApiPropertyOptional({ type: RideLoyaltyWeeklyStreakDto })
  @IsOptional() @ValidateNested() @Type(() => RideLoyaltyWeeklyStreakDto)
  weekly?: RideLoyaltyWeeklyStreakDto;
  @ApiPropertyOptional({ type: RideLoyaltyMonthlyStreakDto })
  @IsOptional() @ValidateNested() @Type(() => RideLoyaltyMonthlyStreakDto)
  monthly?: RideLoyaltyMonthlyStreakDto;
  @ApiPropertyOptional({ type: RideLoyaltyDailyStreakDto })
  @IsOptional() @ValidateNested() @Type(() => RideLoyaltyDailyStreakDto)
  daily?: RideLoyaltyDailyStreakDto;
}

export class RideLoyaltyBadgeDto {
  @ApiProperty() @IsString() code: string;
  @ApiProperty() @IsString() title: string;
  @ApiProperty({ enum: [...RIDE_LOYALTY_BADGE_KINDS] })
  @IsString() @IsIn([...RIDE_LOYALTY_BADGE_KINDS]) kind: string;
  @ApiProperty() @IsDateString() grantedAt: string;
  @ApiPropertyOptional() @IsOptional() @IsString() grantId?: string;
}

export class RideLoyaltyGrantDto {
  @ApiProperty() @IsString() grantId: string;
  @ApiProperty() @IsString() ruleCode: string;
  @ApiProperty() @IsString() rewardType: string;
  @ApiProperty() @IsString() status: string;
  @ApiPropertyOptional() @IsOptional() @IsString() note?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() grantedAt?: string;
}

export class RideLoyaltySnapshotDto {
  @ApiProperty({ enum: [...RIDE_LOYALTY_AUDIENCES] })
  @IsString() @IsIn([...RIDE_LOYALTY_AUDIENCES]) audience: string;
  @ApiProperty() @IsString() companyId: string;
  @ApiProperty() @IsString() subjectId: string;
  @ApiProperty() @IsDateString() asOf: string;
  @ApiProperty({ enum: ['Asia/Kolkata'] }) @IsString() @IsIn(['Asia/Kolkata']) timezone: string;
  @ApiProperty({ type: RideLoyaltyTierDto })
  @ValidateNested() @Type(() => RideLoyaltyTierDto) tier: RideLoyaltyTierDto;
  @ApiProperty({ type: RideLoyaltyTierProgressDto })
  @ValidateNested() @Type(() => RideLoyaltyTierProgressDto) tierProgress: RideLoyaltyTierProgressDto;
  @ApiProperty({ type: [RideLoyaltyPerkDto] })
  @IsArray() @ValidateNested({ each: true }) @Type(() => RideLoyaltyPerkDto) perks: RideLoyaltyPerkDto[];
  @ApiProperty({ type: RideLoyaltyStreaksDto })
  @ValidateNested() @Type(() => RideLoyaltyStreaksDto) streaks: RideLoyaltyStreaksDto;
  @ApiProperty({ type: [RideLoyaltyBadgeDto] })
  @IsArray() @ValidateNested({ each: true }) @Type(() => RideLoyaltyBadgeDto) badges: RideLoyaltyBadgeDto[];
  @ApiProperty({ type: [RideLoyaltyGrantDto] })
  @IsArray() @ValidateNested({ each: true }) @Type(() => RideLoyaltyGrantDto) grants: RideLoyaltyGrantDto[];
  @ApiProperty() @IsString() disclosure: string;
}
