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
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { RIDE_ERROR_CODES, RIDE_PAYMENT_MODES, RIDE_VEHICLE_CLASSES } from './ride-domain';

export const RIDE_PINCODE_PATTERN = /^[1-9][0-9]{5}$/;
export const RIDE_OTP_PATTERN = /^[0-9]{4,6}$/;

// ---------------------------------------------------------------------------
// Shared primitives
// ---------------------------------------------------------------------------

export class PageQueryDto {
  @ApiPropertyOptional({ minimum: 1 })
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 200 })
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) limit?: number;
}

export class RideGeoPointDto {
  @ApiProperty({ minimum: -90, maximum: 90 })
  @Type(() => Number) @IsNumber() @Min(-90) @Max(90) lat: number;

  @ApiProperty({ minimum: -180, maximum: 180 })
  @Type(() => Number) @IsNumber() @Min(-180) @Max(180) lng: number;

  @ApiPropertyOptional({ example: '500081' })
  @IsOptional() @IsString() @Matches(RIDE_PINCODE_PATTERN) pincode?: string;

  @ApiPropertyOptional({ maxLength: 200 })
  @IsOptional() @IsString() @MaxLength(200) addressLabel?: string;
}

export class RideActionAckDto {
  @ApiProperty({ example: true })
  @IsBoolean() @IsIn([true]) ok: boolean;

  @ApiPropertyOptional() @IsOptional() @IsString() rideId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() status?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) message?: string;
}

export class RideApiError {
  @ApiProperty() @IsInt() statusCode: number;
  @ApiProperty({ enum: Object.keys(RIDE_ERROR_CODES) })
  @IsString() @IsIn(Object.keys(RIDE_ERROR_CODES)) code: string;
  @ApiProperty() @IsString() @MaxLength(500) message: string;
  @ApiPropertyOptional() @IsOptional() @IsString() correlationId?: string;
  @ApiPropertyOptional() @IsOptional() @IsObject() details?: Record<string, any>;
}

// ---------------------------------------------------------------------------
// Money + ride snapshots
// ---------------------------------------------------------------------------

export class RideFareBreakdownDto {
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) baseFarePaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) distanceFarePaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) timeFarePaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) nightFarePaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) waitingFarePaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) pickupCompensationPaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) extraStopFarePaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) fareSubtotalPaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) platformFeePaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) platformFeeChargePaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) taxPaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) passThroughPaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) totalChargePaise: number;
  @ApiProperty({ enum: ['INR'] }) @IsString() @IsIn(['INR']) currency: string;
}

export class RideDriverSnapshotDto {
  @ApiProperty() @IsString() riderId: string;
  @ApiProperty() @IsString() displayName: string;
  @ApiProperty({ enum: [...RIDE_VEHICLE_CLASSES] })
  @IsString() @IsIn([...RIDE_VEHICLE_CLASSES]) vehicleClass: string;
  @ApiProperty() @IsString() @MaxLength(24) vehicleNumber: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) vehicleModel?: string;
  @ApiPropertyOptional({ minimum: 1, maximum: 5 })
  @IsOptional() @Type(() => Number) @IsNumber() @Min(1) @Max(5) rating?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) photoUrl?: string;
  /** Non-PII trust flag: true only when captain identity + vehicle KYC is verified. */
  @ApiPropertyOptional({ description: 'True when the assigned pilot has completed identity verification.' })
  @IsOptional()
  @IsBoolean()
  identityVerified?: boolean;
}

// ---------------------------------------------------------------------------
// Dynamic QR + ledger entry (shared between customer/rider responses)
// ---------------------------------------------------------------------------

export class RideDynamicQrDto {
  @ApiProperty() @IsString() qrId: string;
  @ApiProperty() @IsString() rideId: string;
  @ApiProperty() @IsString() provider: string;
  @ApiProperty() @IsString() @MaxLength(1024) upiUri: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2048) qrPayload?: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) amountPaise: number;
  @ApiProperty({ enum: ['INR'] }) @IsString() @IsIn(['INR']) currency: string;
  @ApiProperty() @IsDateString() expiresAt: string;
  @ApiPropertyOptional({ enum: ['active', 'expired', 'paid', 'replaced'] })
  @IsOptional() @IsString() @IsIn(['active', 'expired', 'paid', 'replaced']) status?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() createdAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() expiredAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() paidAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() live?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() devMode?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) disclosure?: string;
}

// ---------------------------------------------------------------------------
// Realtime / tracking
// ---------------------------------------------------------------------------

export class RideRealtimeEnvelopeDto {
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) seq: number;
  @ApiProperty() @IsString() rideId: string;
  @ApiProperty() @IsString() type: string;
  @ApiPropertyOptional() @IsOptional() @IsObject() data?: Record<string, any>;
  @ApiPropertyOptional() @IsOptional() @IsDateString() sentAt?: string;
}

export class RideTrackResumeQueryDto {
  @ApiPropertyOptional({ minimum: 0 })
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) lastSeq?: number;
}

export class RideTrackPollResponseDto {
  @ApiProperty({ type: [RideRealtimeEnvelopeDto] })
  @IsArray() @ArrayMaxSize(500) @ValidateNested({ each: true }) @Type(() => RideRealtimeEnvelopeDto)
  events: RideRealtimeEnvelopeDto[];

  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) nextSeq: number;

  @ApiPropertyOptional() @IsOptional() @IsBoolean() hasMore?: boolean;
}
