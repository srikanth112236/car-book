import { Type } from 'class-transformer';
import {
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

export class MarketplaceCatalogQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsString() companyId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() instantBook?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() city?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) area?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) state?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) country?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(6) pincode?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() assetClass?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() from?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() to?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() @Min(0) minPrice?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() @Min(0) maxPrice?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() q?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() place?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) origin?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) destination?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) passengers?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() fuel?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() transmission?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) seats?: number;
  @ApiPropertyOptional({ enum: ['0', '1', 'true', 'false'] }) @IsOptional() @IsString() withDriver?: string;
  @ApiPropertyOptional({ enum: ['0', '1'] }) @IsOptional() @IsString() oneWay?: string;
  @ApiPropertyOptional({ enum: ['hourly', 'daily', 'weekly', 'monthly'] }) @IsOptional() @IsString() duration?: string;
  @ApiPropertyOptional({ enum: ['recommended', 'nearby', 'price_asc', 'price_desc', 'newest'] }) @IsOptional() @IsString() sort?: string;
  @ApiPropertyOptional() @IsOptional() @IsIn(['tenant', 'sub_vendor', 'independent']) sellerType?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(50) limit?: number;
  /** Geo radius filter (Chunk 1.3): requires lat + lng; PostGIS-free MongoDB 2dsphere. */
  @ApiPropertyOptional({ minimum: -90, maximum: 90 })
  @IsOptional() @Type(() => Number) @IsNumber() @Min(-90) @Max(90) lat?: number;
  @ApiPropertyOptional({ minimum: -180, maximum: 180 })
  @IsOptional() @Type(() => Number) @IsNumber() @Min(-180) @Max(180) lng?: number;
  @ApiPropertyOptional({ minimum: 1, maximum: 40, default: 10 })
  @IsOptional() @Type(() => Number) @IsNumber() @Min(1) @Max(40) radiusKm?: number;
  /** Schema-driven per-asset-class filters: `key:value,key:value` validated against ASSET_CLASS_FILTERS. */
  @ApiPropertyOptional({ example: 'tonnage:7.5,bodyType:Open', maxLength: 600 })
  @IsOptional() @IsString() @MaxLength(600) specs?: string;
  /** Display/filter price unit (Chunk 1.5); default day. */
  @ApiPropertyOptional({ enum: ['hour', 'day', 'week', 'month', 'trip'], default: 'day' })
  @IsOptional() @IsIn(['hour', 'day', 'week', 'month', 'trip']) priceUnit?: string;
  /** Include transparent all-in estimate (GST + estimated fuel + driver bata). */
  @ApiPropertyOptional({ enum: ['0', '1', 'true', 'false'], default: 'false' })
  @IsOptional() @IsIn(['0', '1', 'true', 'false']) allIn?: string;
  /** Trust/readiness filters (Chunk 1.7). */
  @ApiPropertyOptional({ enum: ['0', '1', 'true', 'false'] })
  @IsOptional() @IsIn(['0', '1', 'true', 'false']) rcVerified?: string;
  @ApiPropertyOptional({ enum: ['0', '1', 'true', 'false'] })
  @IsOptional() @IsIn(['0', '1', 'true', 'false']) zeroDeposit?: string;
  @ApiPropertyOptional({ enum: ['0', '1', 'true', 'false'] })
  @IsOptional() @IsIn(['0', '1', 'true', 'false']) freeCancellation?: string;
  @ApiPropertyOptional({ enum: ['0', '1', 'true', 'false'] })
  @IsOptional() @IsIn(['0', '1', 'true', 'false']) liveGps?: string;
}

export class MarketplacePincodesQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) q?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) state?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) district?: string;
  @ApiPropertyOptional({ enum: ['urban', 'semi-urban', 'rural'] })
  @IsOptional()
  @IsString()
  @IsIn(['urban', 'semi-urban', 'rural'])
  areaType?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
}

export class MarketplaceLocationsQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsString() companyId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) country?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) state?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) q?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(500) limit?: number;
}

export class LookupMarketplaceBookingDto {
  @ApiProperty() @IsString() @Length(1, 40) bookingNumber: string;
  @ApiProperty() @IsString() @Length(3, 30) phone: string;
}

export class SendMarketplaceMessageDto extends LookupMarketplaceBookingDto {
  @ApiProperty() @IsString() @Length(1, 2000) message: string;
}

export class MarketplaceMessageDto {
  @ApiProperty() @IsString() @Length(1, 2000) message: string;
}

export class MarketplaceQuoteDto {
  @ApiProperty() @IsString() listingId: string;
  @ApiProperty() @IsDateString() from: string;
  @ApiProperty() @IsDateString() to: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() withDriver?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() oneWay?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) dropOff?: string;
}

export class MarketplaceCustomerDto {
  @ApiProperty() @IsString() @Length(1, 120) name: string;
  @ApiProperty() @IsString() @Length(6, 24) phone: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(160) email?: string;
}

export class CreateMarketplaceBookingDto {
  @ApiProperty() @IsString() quoteToken: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(60) discountCode?: string;
  @ApiProperty({ type: MarketplaceCustomerDto })
  @ValidateNested()
  @Type(() => MarketplaceCustomerDto)
  customer: MarketplaceCustomerDto;
  @ApiProperty({ required: false }) @IsOptional() @IsString() @MaxLength(240) notes?: string;
  @ApiPropertyOptional({ type: Object, description: 'Class-specific trip details (truck consignor/consignee/loadType, bus manifest, site)' })
  @IsOptional() @IsObject() tripDetails?: Record<string, any>;
  @ApiProperty() @IsBoolean() consent: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() marketingConsent?: boolean;
}

/** Authenticated customer-portal booking (customer resolved from the token). */
export class CreateCustomerMarketplaceBookingDto {
  @ApiProperty() @IsString() quoteToken: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(240) notes?: string;
  @ApiPropertyOptional({ type: MarketplaceCustomerDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => MarketplaceCustomerDto)
  customer?: MarketplaceCustomerDto;
  @ApiPropertyOptional({ type: Object, description: 'Class-specific trip details (truck consignor/consignee/loadType, bus manifest, site)' })
  @IsOptional() @IsObject() tripDetails?: Record<string, any>;
  @ApiProperty() @IsBoolean() consent: boolean;
}

export class CancelMarketplaceBookingDto {
  @ApiProperty({ required: false }) @IsOptional() @IsString() @MaxLength(500) reason?: string;
}

/** Public phone-verified cancellation. */
export class PublicCancelMarketplaceBookingDto {
  @ApiProperty() @IsString() @Length(1, 40) bookingNumber: string;
  @ApiProperty() @IsString() @Length(3, 160) phone: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) reason?: string;
}

export class AssignMarketplaceDriverDto {
  @ApiProperty() @IsString() driverId: string;
}
