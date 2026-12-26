import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsLatitude,
  IsLongitude,
  IsNumber,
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
import { RIDE_VEHICLE_CLASSES } from '../../rides/contracts/ride-domain';

/** Phase 1 enables 2W + 3W in the pilot zone (D6); other classes exist in the schema. */
export const DELIVERY_VEHICLE_CLASSES = ['2W', '3W', 'TEMPO', 'MINI_TRUCK', 'TRUCK'] as const;
export type DeliveryVehicleClass = (typeof DELIVERY_VEHICLE_CLASSES)[number];
export const DELIVERY_LAUNCH_VEHICLE_CLASSES: DeliveryVehicleClass[] = ['2W', '3W'];

/**
 * Shared rider vehicle registry supports both delivery vehicle classes and
 * local passenger ride classes (Option A additive onboarding support).
 * Delivery-specific quote/plan DTOs keep using `DELIVERY_VEHICLE_CLASSES`.
 */
export const RIDER_VEHICLE_CLASSES = [
  ...DELIVERY_VEHICLE_CLASSES,
  ...RIDE_VEHICLE_CLASSES,
] as const;
export type RiderVehicleClass = (typeof RIDER_VEHICLE_CLASSES)[number];
export type PassengerRideVehicleClass = (typeof RIDE_VEHICLE_CLASSES)[number];

export function isRideVehicleClass(value: unknown): value is PassengerRideVehicleClass {
  return (RIDE_VEHICLE_CLASSES as readonly string[]).includes(
    String(value ?? '').trim().toUpperCase(),
  );
}

export const DELIVERY_PARCEL_CATEGORIES = [
  'documents',
  'small_parcel',
  'medium_parcel',
  'large_parcel',
  'food_safe',
  'fragile',
  'cold_chain',
  'other',
] as const;
export type DeliveryParcelCategory = (typeof DELIVERY_PARCEL_CATEGORIES)[number];

export const DELIVERY_PAYMENT_MODES = ['prepaid'] as const;
export type DeliveryPaymentMode = (typeof DELIVERY_PAYMENT_MODES)[number];

export const DELIVERY_JOB_STATUSES = [
  'quoted',
  'booked',
  'searching_rider',
  'rider_assigned',
  'en_route_pickup',
  'arrived_pickup',
  'picked_up',
  'in_transit',
  'arrived_drop',
  'delivered',
  'closed',
  'no_rider_found',
  'cancelled_by_customer',
  'cancelled_by_rider',
  'rto_in_progress',
  'rto_completed',
  'disputed',
  'failed',
  'refunded',
] as const;
export type DeliveryJobStatus = (typeof DELIVERY_JOB_STATUSES)[number];

export const RIDER_DOCUMENT_TYPES = [
  'aadhaar',
  'pan',
  'driving_licence',
  'rc',
  'insurance',
  'puc',
  'permit',
  'selfie',
  'bank_proof',
] as const;
export type RiderDocumentType = (typeof RIDER_DOCUMENT_TYPES)[number];

export const RIDER_PLAN_DURATION_TYPES = ['daily', 'weekly', 'monthly'] as const;
export type RiderPlanDurationType = (typeof RIDER_PLAN_DURATION_TYPES)[number];

export const RIDER_PLAN_HOURS: Record<RiderPlanDurationType, number> = {
  daily: 24,
  weekly: 168,
  monthly: 720,
};

export const DELIVERY_PINCODE_PATTERN = /^[1-9][0-9]{5}$/;
export const DELIVERY_PHONE_PATTERN = /^[6-9][0-9]{9}$/;
export const DELIVERY_OTP_PATTERN = /^[0-9]{4,6}$/;

export class GeoPointDto {
  @ApiProperty({ example: 12.9716, minimum: -90, maximum: 90 })
  @Type(() => Number)
  @IsNumber()
  @Min(-90)
  @Max(90)
  @IsLatitude()
  lat: number;

  @ApiProperty({ example: 77.5946, minimum: -180, maximum: 180 })
  @Type(() => Number)
  @IsNumber()
  @Min(-180)
  @Max(180)
  @IsLongitude()
  lng: number;
}

export class DeliveryAddressDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) line1?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) locality?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) city?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) state?: string;

  @ApiProperty({ example: '560001' })
  @IsString()
  @Matches(DELIVERY_PINCODE_PATTERN, { message: 'pincode must be a valid 6-digit Indian PIN' })
  pincode: string;

  @ApiPropertyOptional({ type: GeoPointDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => GeoPointDto)
  geo?: GeoPointDto;

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) contactName?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Matches(DELIVERY_PHONE_PATTERN, { message: 'contactPhone must be a 10-digit Indian mobile number' }) contactPhone?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) notes?: string;
}

export class ParcelDimensionsDto {
  @ApiProperty({ example: 30, minimum: 1, maximum: 500 })
  @Type(() => Number) @IsNumber() @Min(1) @Max(500) lengthCm: number;

  @ApiProperty({ example: 20, minimum: 1, maximum: 500 })
  @Type(() => Number) @IsNumber() @Min(1) @Max(500) widthCm: number;

  @ApiProperty({ example: 15, minimum: 1, maximum: 500 })
  @Type(() => Number) @IsNumber() @Min(1) @Max(500) heightCm: number;
}

export class DeliveryParcelDto {
  @ApiProperty({ enum: [...DELIVERY_PARCEL_CATEGORIES] })
  @IsIn([...DELIVERY_PARCEL_CATEGORIES])
  category: DeliveryParcelCategory;

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) description?: string;

  @ApiProperty({ example: 2.5, minimum: 0.01, maximum: 2000 })
  @Type(() => Number) @IsNumber() @Min(0.01) @Max(2000) weightKg: number;

  @ApiPropertyOptional({ example: 1, minimum: 1, maximum: 50, default: 1 })
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(50) quantity?: number;

  @ApiProperty({ type: ParcelDimensionsDto })
  @ValidateNested()
  @Type(() => ParcelDimensionsDto)
  dimensionsCm: ParcelDimensionsDto;

  @ApiPropertyOptional({ example: 2500, minimum: 0, maximum: 1000000 })
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(1000000) declaredValue?: number;

  @ApiPropertyOptional({ default: false }) @IsOptional() @IsBoolean() fragile?: boolean;
  @ApiPropertyOptional({ default: false }) @IsOptional() @IsBoolean() coldChain?: boolean;
  @ApiPropertyOptional({ default: false }) @IsOptional() @IsBoolean() loadingHelp?: boolean;

  /** Customer must explicitly attest the parcel is not prohibited (Section 6.4 / 9.2). */
  @ApiProperty({ example: true })
  @IsBoolean()
  @IsIn([true], { message: 'prohibitedAttestation must be accepted' })
  prohibitedAttestation: boolean;

  @ApiPropertyOptional({ type: [String], maxItems: 5 })
  @IsOptional() @IsArray() @ArrayMaxSize(5) @IsString({ each: true }) @MaxLength(300, { each: true })
  photoIds?: string[];
}

export class LineItemDto {
  @ApiProperty() @IsString() @MaxLength(60) code: string;
  @ApiProperty() @IsString() @MaxLength(160) label: string;
  @ApiProperty() @Type(() => Number) @IsNumber() amount: number;
}

export class DeliveryContactDto {
  @ApiProperty() @IsString() @Length(2, 120) name: string;
  @ApiProperty({ example: '9876543210' })
  @IsString()
  @Matches(DELIVERY_PHONE_PATTERN, { message: 'phone must be a 10-digit Indian mobile number' })
  phone: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(160) email?: string;
}

export class DeliveryZonePincodesDto {
  @ApiProperty({ type: [String], example: ['560001', '560002'], maxItems: 500 })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @IsString({ each: true })
  @Matches(DELIVERY_PINCODE_PATTERN, { each: true, message: 'each pincode must be a valid 6-digit Indian PIN' })
  pincodes: string[];
}

export class DeliveryProofInputDto {
  @ApiPropertyOptional({ type: [String], maxItems: 8 })
  @IsOptional() @IsArray() @ArrayMaxSize(8) @IsString({ each: true }) @MaxLength(300, { each: true })
  photoIds?: string[];

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) signatureId?: string;

  @ApiPropertyOptional({ type: GeoPointDto })
  @IsOptional() @ValidateNested() @Type(() => GeoPointDto) geo?: GeoPointDto;

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) note?: string;
}

export class DeliveryCancellationRuleDto {
  @ApiProperty({ enum: ['before_assign', 'after_assign_before_pickup', 'after_pickup'] })
  @IsIn(['before_assign', 'after_assign_before_pickup', 'after_pickup'])
  stage: 'before_assign' | 'after_assign_before_pickup' | 'after_pickup';

  @ApiProperty({ enum: ['none', 'flat', 'percent_base', 'not_allowed'] })
  @IsIn(['none', 'flat', 'percent_base', 'not_allowed'])
  feeType: 'none' | 'flat' | 'percent_base' | 'not_allowed';

  @ApiPropertyOptional({ example: 20 })
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(100000) feeValue?: number;
}

export class WeightSlabDto {
  @ApiProperty({ example: 5, minimum: 0, maximum: 2000 })
  @Type(() => Number) @IsNumber() @Min(0) @Max(2000) upToKg: number;
  @ApiProperty({ example: 40, minimum: 0 })
  @Type(() => Number) @IsNumber() @Min(0) @Max(1000000) fee: number;
}

export class IsoDateQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsDateString() from?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() to?: string;
}

export class PageQueryDto {
  @ApiPropertyOptional({ default: 1, minimum: 1 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 100 })
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
}

export class DeliveryActionAckDto {
  @ApiProperty() @IsBoolean() ok: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() id?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() status?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) message?: string;
}

