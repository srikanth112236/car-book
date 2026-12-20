import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsMongoId,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  Validate,
  ValidateNested,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ASSET_CLASS_CODES } from '../../catalog/taxonomy';
import { AssetClassSpecsConstraint } from './asset-class-specs.validator';

export const LISTING_DOCUMENT_TYPES = ['rc', 'insurance', 'permit', 'puc', 'fitness', 'road_tax'] as const;

export class ListingLocationDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) city?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) area?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(240) address?: string;
  /** 6-digit India PIN; used to derive precise geo fields when lat/lng are absent. */
  @ApiPropertyOptional() @IsOptional() @IsString() @Matches(/^[1-9][0-9]{5}$/, { message: 'pincode must be a valid 6-digit Indian PIN' }) pincode?: string;
  @ApiPropertyOptional({ minimum: -90, maximum: 90 }) @IsOptional() @IsNumber() @Min(-90) @Max(90) lat?: number;
  @ApiPropertyOptional({ minimum: -180, maximum: 180 }) @IsOptional() @IsNumber() @Min(-180) @Max(180) lng?: number;
}

export class ListingVehicleSnapshotDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(60) make?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(60) model?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1980) @Max(2100) year?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(20) registrationNumber?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(100) seats?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(30) fuelType?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(30) transmission?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(30) color?: string;
}

export class ListingRatePlanDto {
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) hourlyRate?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) dailyRate?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) weeklyRate?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) monthlyRate?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) extraKmRate?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) tripRate?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() withDriver?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() selfDrive?: boolean;
  @ApiPropertyOptional({ type: Object }) @IsOptional() extras?: Record<string, number>;
}

export class ListingOneWayDto {
  @ApiPropertyOptional() @IsOptional() @IsBoolean() enabled?: boolean;
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @ArrayMaxSize(50) @IsString({ each: true }) dropOffBranches?: string[];
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) flatFee?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) feePerKm?: number;
}

export class ListingDocumentDto {
  @ApiProperty({ enum: LISTING_DOCUMENT_TYPES }) @IsIn(LISTING_DOCUMENT_TYPES as unknown as string[]) type: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) fileId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) number?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() expiry?: string;
}

export class CreateListingDto {
  @ApiProperty() @IsString() @MinLength(3) @MaxLength(120) title: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) description?: string;
  @ApiProperty({ enum: [...ASSET_CLASS_CODES] }) @IsIn([...ASSET_CLASS_CODES]) assetClass: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(60) categoryCode?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() branchId?: string;

  @ApiPropertyOptional() @IsOptional() @IsMongoId() vehicleId?: string;
  @ApiPropertyOptional({ type: ListingVehicleSnapshotDto })
  @IsOptional() @ValidateNested() @Type(() => ListingVehicleSnapshotDto) vehicleSnapshot?: ListingVehicleSnapshotDto;
  @ApiPropertyOptional({ type: Object, description: 'Asset-class specific specs (see /public/marketplace/asset-specs)' })
  @IsOptional() @IsObject() @Validate(AssetClassSpecsConstraint) specs?: Record<string, unknown>;

  @ApiProperty({ type: ListingLocationDto })
  @ValidateNested() @Type(() => ListingLocationDto) location: ListingLocationDto;

  @ApiPropertyOptional({ type: ListingRatePlanDto })
  @ValidateNested() @Type(() => ListingRatePlanDto) ratePlan: ListingRatePlanDto;
  @ApiPropertyOptional({ type: ListingOneWayDto })
  @IsOptional() @ValidateNested() @Type(() => ListingOneWayDto) oneWay?: ListingOneWayDto;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() instantBook?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) depositAmount?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) minDuration?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) maxDuration?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(72) minHours?: number;

  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) images?: string[];
  @ApiPropertyOptional({ type: [ListingDocumentDto] })
  @IsOptional() @IsArray() @ArrayMaxSize(20) @ValidateNested({ each: true }) @Type(() => ListingDocumentDto) documents?: ListingDocumentDto[];
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @ArrayMaxSize(370) @IsString({ each: true }) blockedDates?: string[];
}

export class UpdateListingDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MinLength(3) @MaxLength(120) title?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) description?: string;
  @ApiPropertyOptional({ enum: [...ASSET_CLASS_CODES] }) @IsOptional() @IsIn([...ASSET_CLASS_CODES]) assetClass?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(60) categoryCode?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() branchId?: string;
  @ApiPropertyOptional() @IsOptional() @IsMongoId() vehicleId?: string;
  @ApiPropertyOptional({ type: ListingVehicleSnapshotDto })
  @IsOptional() @ValidateNested() @Type(() => ListingVehicleSnapshotDto) vehicleSnapshot?: ListingVehicleSnapshotDto;
  @ApiPropertyOptional({ type: Object, description: 'Asset-class specific specs (see /public/marketplace/asset-specs)' })
  @IsOptional() @IsObject() @Validate(AssetClassSpecsConstraint) specs?: Record<string, unknown>;
  @ApiPropertyOptional({ type: ListingLocationDto })
  @IsOptional() @ValidateNested() @Type(() => ListingLocationDto) location?: ListingLocationDto;
  @ApiPropertyOptional({ type: ListingRatePlanDto })
  @IsOptional() @ValidateNested() @Type(() => ListingRatePlanDto) ratePlan?: ListingRatePlanDto;
  @ApiPropertyOptional({ type: ListingOneWayDto })
  @IsOptional() @ValidateNested() @Type(() => ListingOneWayDto) oneWay?: ListingOneWayDto;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) depositAmount?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() instantBook?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) minDuration?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) maxDuration?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(72) minHours?: number;
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) images?: string[];
  @ApiPropertyOptional({ type: [ListingDocumentDto] })
  @IsOptional() @IsArray() @ArrayMaxSize(20) @ValidateNested({ each: true }) @Type(() => ListingDocumentDto) documents?: ListingDocumentDto[];
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @ArrayMaxSize(370) @IsString({ each: true }) blockedDates?: string[];
}

export class ListingModerationDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) reason?: string;
}

export class ModerateListingDto {
  @ApiProperty({ enum: ['approve', 'reject', 'suspend', 'reinstate'] })
  @IsIn(['approve', 'reject', 'suspend', 'reinstate'])
  decision: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) reason?: string;
}

export class BlockedDatesDto {
  @ApiProperty({ type: [String] }) @IsArray() @ArrayMaxSize(370) @IsString({ each: true }) dates: string[];
  @ApiProperty({ enum: ['add', 'remove'] }) @IsIn(['add', 'remove']) action: string;
}

export class ListingAvailabilityQueryDto {
  @ApiProperty() @IsString() from: string;
  @ApiProperty() @IsString() to: string;
}
