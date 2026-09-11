import { IsArray, IsBoolean, IsDateString, IsNumber, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

const IFSC_RE = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const AADHAAR_RE = /^\d{12}$/;

export class CreateVehicleDto {
  @ApiProperty() @IsString() registrationNumber: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() branchId?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() make?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() model?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() variant?: string;
  // Phase 5 harden: model year range 2000–2030.
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() @Min(2000) @Max(2030) year?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsString() color?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() fuelType?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() transmission?: string;
  // Phase 5 harden: seats 1–60.
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() @Min(1) @Max(60) seats?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() luggageCapacity?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsString() categoryId?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsArray() featureIds?: string[];
  // Phase 5 harden: odometer never negative.
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() @Min(0) currentKm?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsString() notes?: string;
}

export class CreateDriverDto {
  @ApiProperty() @IsString() name: string;
  @ApiProperty() @IsString() phone: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() email?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() dob?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() gender?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() address?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() emergencyContactName?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() emergencyContactPhone?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() branchId?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsArray() branchIds?: string[];
  @ApiProperty({ required: false }) @IsOptional() @IsString() city?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() licenseNumber?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() licenseType?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsDateString() licenseExpiry?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() @Min(0) @Max(60) drivingExperienceYears?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsString() preferredShift?: string;
  // Phase 5 harden: Aadhaar strict 12 digits.
  @ApiProperty({ required: false }) @IsOptional() @IsString() @Matches(AADHAAR_RE, { message: 'Aadhaar must be 12 digits' }) aadhaarNumber?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() policeVerificationStatus?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() policeVerificationRef?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() backgroundCheckStatus?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() status?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() payStructure?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() @Min(0) baseSalary?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() @Min(0) hourlyRate?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsString() bankAccountNumber?: string;
  // Phase 5 harden: IFSC format ABCD0XXXXXX.
  @ApiProperty({ required: false }) @IsOptional() @IsString() @Matches(IFSC_RE, { message: 'Invalid IFSC code' }) ifscCode?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() notes?: string;
}

export class UpdateDriverDto {
  @ApiProperty({ required: false }) @IsOptional() @IsString() name?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() phone?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() email?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() dob?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() gender?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() address?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() emergencyContactName?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() emergencyContactPhone?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() branchId?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsArray() branchIds?: string[];
  @ApiProperty({ required: false }) @IsOptional() @IsString() city?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() licenseNumber?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() licenseType?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsDateString() licenseExpiry?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() @Min(0) @Max(60) drivingExperienceYears?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsString() preferredShift?: string;
  // Phase 5 harden: Aadhaar strict 12 digits.
  @ApiProperty({ required: false }) @IsOptional() @IsString() @Matches(AADHAAR_RE, { message: 'Aadhaar must be 12 digits' }) aadhaarNumber?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() policeVerificationStatus?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() policeVerificationRef?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() backgroundCheckStatus?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() status?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() payStructure?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() @Min(0) baseSalary?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() @Min(0) hourlyRate?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsString() bankAccountNumber?: string;
  // Phase 5 harden: IFSC format ABCD0XXXXXX.
  @ApiProperty({ required: false }) @IsOptional() @IsString() @Matches(IFSC_RE, { message: 'Invalid IFSC code' }) ifscCode?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() notes?: string;
}

export class CreateRideDto {
  @ApiProperty() @IsString() bookingId: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() driverId?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() vehicleId?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsDateString() scheduledPickup?: string;
}

export class RideActionDto {
  @ApiProperty() @IsString() action: string; // Accept|Reject|Arrived|Start|Complete
  @ApiProperty({ required: false }) @IsOptional() @IsString() reason?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() otp?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() startKm?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() endKm?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() toll?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() parking?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() waitingMinutes?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsString() notes?: string;
}
