import { IsArray, IsBoolean, IsDateString, IsIn, IsNumber, IsObject, IsOptional, IsString, MaxLength, Min } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class CreatePackageDto {
  @ApiProperty({ required: false }) @IsOptional() @IsString() branchId?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() city?: string;
  @ApiProperty() @IsString() name: string;
  @ApiProperty() @IsString() vehicleCategory: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() assetClass?: string;
  @ApiProperty({ required: false, description: 'Rental model code (catalog), e.g. selfDrive, airportTransfer.' })
  @IsOptional() @IsString() rentalModel?: string;
  @ApiProperty({ required: false, enum: ['hour', 'day', 'month', 'km', 'ton', 'lift'] }) @IsOptional() @IsIn(['hour', 'day', 'month', 'km', 'ton', 'lift']) rateUnit?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() @Min(0) minUnits?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() @Min(0) mobilisationFee?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() @Min(0) securityDeposit?: number;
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
  @ApiProperty({ required: false }) @IsOptional() @IsString() bookingType?: string;
  @ApiProperty() @IsObject() trip: Record<string, any>;
  @ApiProperty() @IsString() vehicleCategory: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() assetClass?: string;
  @ApiProperty({ required: false, description: 'Rental model code (catalog).' }) @IsOptional() @IsString() rentalModel?: string;
  @ApiProperty({ required: false, description: 'Trip type code or legacy label.' }) @IsOptional() @IsString() tripType?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() rateCardId?: string;
  @ApiProperty({ required: false, enum: ['hour', 'day', 'week', 'month', 'km', 'ton', 'lift', 'trip'] }) @IsOptional() @IsIn(['hour', 'day', 'week', 'month', 'km', 'ton', 'lift', 'trip']) rateUnit?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsArray() stops?: any[];
  @ApiProperty({ required: false }) @IsOptional() @IsArray() manifest?: any[];
  @ApiProperty({ required: false }) @IsOptional() @IsString() projectSiteId?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsObject() loadDetails?: Record<string, any>;
  @ApiProperty({ required: false }) @IsOptional() @IsString() packageId?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() estimatedKm?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() estimatedHours?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() @Min(0) units?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() driverCharge?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsBoolean() withDriver?: boolean;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() driverDays?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() toll?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() parking?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() airportFee?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() nightCharge?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsArray() customCharges?: { label: string; amount: number }[];
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() discount?: number;
  @ApiProperty({ required: false, description: 'Server-validated coupon code. The discount amount is computed server-side.' })
  @IsOptional() @IsString() discountCode?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() taxRate?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsDateString() validityUntil?: string;
}

export class CreateBookingDto {
  @ApiProperty() @IsString() bookingType: string;
  @ApiProperty() @IsObject() trip: Record<string, any>;
  @ApiProperty({ required: false }) @IsOptional() @IsString() assetClass?: string;
  @ApiProperty({ required: false, description: 'Rental model code (catalog).' }) @IsOptional() @IsString() rentalModel?: string;
  @ApiProperty({ required: false, description: 'Trip type code or legacy label.' }) @IsOptional() @IsString() tripType?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() rateCardId?: string;
  @ApiProperty({ required: false, enum: ['hour', 'day', 'week', 'month', 'km', 'ton', 'lift', 'trip'] }) @IsOptional() @IsIn(['hour', 'day', 'week', 'month', 'km', 'ton', 'lift', 'trip']) rateUnit?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsArray() stops?: any[];
  @ApiProperty({ required: false }) @IsOptional() @IsArray() manifest?: any[];
  @ApiProperty({ required: false }) @IsOptional() @IsString() projectSiteId?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsObject() loadDetails?: Record<string, any>;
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
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() @Min(0) units?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() driverDays?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() discount?: number;
  @ApiProperty({ required: false, description: 'Server-validated coupon code. The discount amount is computed server-side.' })
  @IsOptional() @IsString() discountCode?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() taxRate?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsDateString() scheduledAt?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() notes?: string;
  @ApiProperty({ required: false, description: 'Internal: guest self-service booking, held Pending until payment' })
  @IsOptional() @IsBoolean() publicBooking?: boolean;
  @ApiProperty({ required: false, enum: ['hub', 'doorstep'] })
  @IsOptional() @IsIn(['hub', 'doorstep']) handoverMode?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() deliveryAddress?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsDateString() deliveryWindowStart?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsDateString() deliveryWindowEnd?: string;
  @ApiProperty({ required: false, enum: ['basic', 'plus', 'premium'] })
  @IsOptional() @IsIn(['basic', 'plus', 'premium']) damageWaiverTier?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsBoolean() damageWaiverAccepted?: boolean;
}

export class TransitionBookingDto {
  @ApiProperty() @IsString() to: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() reason?: string;
  /** Client-generated key so offline replays of the same action are idempotent. */
  @ApiProperty({ required: false }) @IsOptional() @IsString() @MaxLength(120) clientActionId?: string;
}
