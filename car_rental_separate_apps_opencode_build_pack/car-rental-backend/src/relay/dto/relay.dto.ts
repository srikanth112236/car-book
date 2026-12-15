import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class CreateRelayHubDto {
  @ApiProperty() @IsString() @MaxLength(120) name: string;
  @ApiProperty() @IsString() @MaxLength(40) code: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() branchId?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() city?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() state?: string;
  @ApiProperty() @IsString() @MaxLength(500) address: string;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() lat?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() lng?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsString() contactName?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() contactPhone?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() @Min(0) @Max(720) bufferMinutes?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsBoolean() active?: boolean;
  @ApiProperty({ required: false }) @IsOptional() @IsString() @MaxLength(1000) notes?: string;
}

export class UpdateRelayHubDto {
  @ApiProperty({ required: false }) @IsOptional() @IsString() @MaxLength(120) name?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() @MaxLength(40) code?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() branchId?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() city?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() state?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() @MaxLength(500) address?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() lat?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() lng?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsString() contactName?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() contactPhone?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() @Min(0) @Max(720) bufferMinutes?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsBoolean() active?: boolean;
  @ApiProperty({ required: false }) @IsOptional() @IsString() @MaxLength(1000) notes?: string;
}

export class RelayLegInputDto {
  @ApiProperty({ required: false }) @IsOptional() @IsString() fromHubId?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() toHubId?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() @MaxLength(500) pickupAddress?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() @MaxLength(500) dropoffAddress?: string;
  @ApiProperty() @IsDateString() scheduledAt: string;
  @ApiProperty({ required: false, default: 4 }) @IsOptional() @IsNumber() @Min(0.25) @Max(72) estimatedHours?: number;
  @ApiProperty({ required: false, default: 0 }) @IsOptional() @IsNumber() @Min(0) estimatedKm?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsString() @MaxLength(500) notes?: string;
}

export class CreateRelayBookingDto {
  @ApiProperty({ required: false }) @IsOptional() @IsString() branchId?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() customerId?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() leadId?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() packageId?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() rateCardId?: string;
  @ApiProperty({ required: false, default: 'car' }) @IsOptional() @IsString() assetClass?: string;
  @ApiProperty({ required: false, default: true }) @IsOptional() @IsBoolean() withDriver?: boolean;
  @ApiProperty({ required: false }) @IsOptional() @IsObject() trip?: Record<string, any>;
  @ApiProperty({ required: false }) @IsOptional() @IsArray() manifest?: any[];
  @ApiProperty({ required: false }) @IsOptional() @IsString() projectSiteId?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsObject() loadDetails?: Record<string, any>;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() @Min(0) estimatedKm?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() @Min(0) estimatedHours?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() @Min(0) units?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() @Min(0) driverDays?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() @Min(0) discount?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsString() discountCode?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() taxRate?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsString() @MaxLength(1000) notes?: string;
  @ApiProperty({ required: false, default: 30 }) @IsOptional() @IsNumber() @Min(0) @Max(720) handoffBufferMinutes?: number;
  @ApiProperty({ type: [RelayLegInputDto] })
  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(8)
  @ValidateNested({ each: true })
  @Type(() => RelayLegInputDto)
  legs: RelayLegInputDto[];
}

export class AssignRelayLegDto {
  @ApiProperty({ required: false }) @IsOptional() @IsString() vehicleId?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() driverId?: string;
  @ApiProperty({ required: false, default: false }) @IsOptional() @IsBoolean() force?: boolean;
}

export class TransitionRelayLegDto {
  @ApiProperty() @IsString() to: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() @MaxLength(1000) reason?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() @MaxLength(1000) note?: string;
}

export class EscalateRelayLegDto {
  @ApiProperty() @IsString() @MaxLength(1000) reason: string;
  @ApiProperty({ required: false, default: 'operations' })
  @IsOptional()
  @IsIn(['breakdown', 'driver', 'vehicle', 'traffic', 'customer', 'weather', 'operations', 'other'])
  category?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() @MaxLength(1000) note?: string;
}

export class VerifyRelayQrDto {
  @ApiProperty({ enum: ['pickup', 'dropoff'] }) @IsIn(['pickup', 'dropoff']) type: 'pickup' | 'dropoff';
  @ApiProperty() @IsString() @MaxLength(300) token: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() @MaxLength(500) note?: string;
}

export class ReplaceRelayLegDto {
  @ApiProperty() @IsString() @MaxLength(1000) reason: string;
  @ApiProperty({ required: false }) @IsOptional() @IsDateString() scheduledAt?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() @Min(0.25) @Max(72) estimatedHours?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() @Min(0) estimatedKm?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsString() @MaxLength(500) pickupAddress?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() @MaxLength(500) dropoffAddress?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() @MaxLength(1000) notes?: string;
}

export class CancelRelayJourneyDto {
  @ApiProperty({ required: false }) @IsOptional() @IsString() @MaxLength(1000) reason?: string;
}

export class SettleRelayLegDto {
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() @Min(0) driverPayable?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsString() @MaxLength(1000) note?: string;
}
