import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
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
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ASSET_CLASS_CODES } from '../../catalog/taxonomy';
import { MarketplaceCustomerDto } from './marketplace-catalog.dto';

export class RideRouteDto {
  @ApiProperty() @IsString() @Length(1, 80) start: string;
  @ApiProperty() @IsString() @Length(1, 80) end: string;
}

export class RideStopDto {
  @ApiProperty() @IsString() @Length(1, 80) place: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(40) arriveAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) @Max(100000) cost?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(720) breakMinutes?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) note?: string;
}

export class RideLuggageDto {
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) @Max(500) allowanceKg?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() carryOn?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) note?: string;
}

export class RideExtraDto {
  @ApiProperty() @IsString() @Length(1, 80) name: string;
  @ApiProperty() @IsNumber() @Min(0) @Max(100000) price: number;
}

export class RideCancellationDto {
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(720) freeHours?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(720) partialHours?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(100) partialPct?: number;
}

export class CreateOneWayRideDto {
  @ApiProperty() @IsString() @Length(3, 120) title: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) description?: string;
  @ApiPropertyOptional({ enum: [...ASSET_CLASS_CODES] }) @IsOptional() @IsIn([...ASSET_CLASS_CODES]) assetClass?: string;
  @ApiProperty({ type: RideRouteDto })
  @ValidateNested()
  @Type(() => RideRouteDto)
  route: RideRouteDto;
  @ApiProperty() @IsDateString() departureAt: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(1) @Max(60) seats: number;
  @ApiProperty() @Type(() => Number) @IsNumber() @Min(0) @Max(1000000) basePrice: number;
  @ApiPropertyOptional({ type: [RideStopDto] })
  @IsOptional() @IsArray() @ArrayMaxSize(20) @ValidateNested({ each: true }) @Type(() => RideStopDto) stops?: RideStopDto[];
  @ApiPropertyOptional({ type: RideLuggageDto })
  @IsOptional() @ValidateNested() @Type(() => RideLuggageDto) luggage?: RideLuggageDto;
  @ApiPropertyOptional({ type: [RideExtraDto] })
  @IsOptional() @IsArray() @ArrayMaxSize(10) @ValidateNested({ each: true }) @Type(() => RideExtraDto) extras?: RideExtraDto[];
  @ApiPropertyOptional({ type: RideCancellationDto })
  @IsOptional() @ValidateNested() @Type(() => RideCancellationDto) cancellationPolicy?: RideCancellationDto;
  @ApiPropertyOptional({ enum: ['draft', 'published'] }) @IsOptional() @IsIn(['draft', 'published']) status?: string;
  /** Moderator / tenant admin creating on behalf of a specific seller. */
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) sellerId?: string;
}

export class UpdateOneWayRideDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(3, 120) title?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) description?: string;
  @ApiPropertyOptional({ enum: [...ASSET_CLASS_CODES] }) @IsOptional() @IsIn([...ASSET_CLASS_CODES]) assetClass?: string;
  @ApiPropertyOptional({ type: RideRouteDto })
  @IsOptional() @ValidateNested() @Type(() => RideRouteDto) route?: RideRouteDto;
  @ApiPropertyOptional() @IsOptional() @IsDateString() departureAt?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(60) seats?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(1000000) basePrice?: number;
  @ApiPropertyOptional({ type: [RideStopDto] })
  @IsOptional() @IsArray() @ArrayMaxSize(20) @ValidateNested({ each: true }) @Type(() => RideStopDto) stops?: RideStopDto[];
  @ApiPropertyOptional({ type: RideLuggageDto })
  @IsOptional() @ValidateNested() @Type(() => RideLuggageDto) luggage?: RideLuggageDto;
  @ApiPropertyOptional({ type: [RideExtraDto] })
  @IsOptional() @IsArray() @ArrayMaxSize(10) @ValidateNested({ each: true }) @Type(() => RideExtraDto) extras?: RideExtraDto[];
  @ApiPropertyOptional({ type: RideCancellationDto })
  @IsOptional() @ValidateNested() @Type(() => RideCancellationDto) cancellationPolicy?: RideCancellationDto;
}

export class RideBookingDto {
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(20) seats?: number;
  @ApiProperty({ type: MarketplaceCustomerDto })
  @ValidateNested()
  @Type(() => MarketplaceCustomerDto)
  customer: MarketplaceCustomerDto;
  @ApiPropertyOptional({ type: [String] })
  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsString({ each: true }) extras?: string[];
  @ApiPropertyOptional({ type: Object }) @IsOptional() @IsObject() tripDetails?: Record<string, any>;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(240) notes?: string;
  @ApiProperty() @IsBoolean() consent: boolean;
}

/** Authenticated customer-portal ride booking (identity resolved from the token). */
export class CreateCustomerRideBookingDto {
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(20) seats?: number;
  @ApiPropertyOptional({ type: MarketplaceCustomerDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => MarketplaceCustomerDto)
  customer?: MarketplaceCustomerDto;
  @ApiPropertyOptional({ type: [String] })
  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsString({ each: true }) extras?: string[];
  @ApiPropertyOptional({ type: Object }) @IsOptional() @IsObject() tripDetails?: Record<string, any>;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(240) notes?: string;
  @ApiProperty() @IsBoolean() consent: boolean;
}

export class RidePublicQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsString() companyId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) origin?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) destination?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(10) date?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(60) passengers?: number;
}
