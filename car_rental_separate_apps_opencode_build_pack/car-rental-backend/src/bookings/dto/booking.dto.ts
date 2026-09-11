import { IsArray, IsBoolean, IsDateString, IsNumber, IsObject, IsOptional, IsString } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class CreatePackageDto {
  @ApiProperty({ required: false }) @IsOptional() @IsString() branchId?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() city?: string;
  @ApiProperty() @IsString() name: string;
  @ApiProperty() @IsString() vehicleCategory: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() tripType?: string;
  @ApiProperty() @IsNumber() hours: number;
  @ApiProperty() @IsNumber() km: number;
  @ApiProperty() @IsNumber() basePrice: number;
  @ApiProperty() @IsNumber() extraKmRate: number;
  @ApiProperty() @IsNumber() extraHourRate: number;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() driverAllowance?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() driverPerDay?: number;
  @ApiProperty({ required: false, default: true }) @IsOptional() @IsBoolean() active?: boolean;
}

export class CreateQuoteDto {
  @ApiProperty({ required: false }) @IsOptional() @IsString() customerId?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() leadId?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() branchId?: string;
  @ApiProperty() @IsObject() trip: Record<string, any>;
  @ApiProperty() @IsString() vehicleCategory: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() packageId?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() estimatedKm?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() estimatedHours?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() driverCharge?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsBoolean() withDriver?: boolean;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() driverDays?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() toll?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() parking?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() airportFee?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() nightCharge?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsArray() customCharges?: { label: string; amount: number }[];
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() discount?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() taxRate?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsDateString() validityUntil?: string;
}

export class CreateBookingDto {
  @ApiProperty() @IsString() bookingType: string;
  @ApiProperty() @IsObject() trip: Record<string, any>;
  @ApiProperty({ required: false }) @IsOptional() @IsString() customerId?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() leadId?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() quoteId?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() branchId?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() packageId?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() vehicleId?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() driverId?: string;
  @ApiProperty({ required: false, default: true }) @IsOptional() @IsBoolean() withDriver?: boolean;
  @ApiProperty({
    required: false,
    default: false,
    description: 'Override availability conflicts after explicit confirmation. Audited.',
  })
  @IsOptional() @IsBoolean() force?: boolean;
  // pricing inputs echoed from quote flow (server recomputes)
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() estimatedKm?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() estimatedHours?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() discount?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() taxRate?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsDateString() scheduledAt?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() notes?: string;
}

export class TransitionBookingDto {
  @ApiProperty() @IsString() to: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() reason?: string;
}
