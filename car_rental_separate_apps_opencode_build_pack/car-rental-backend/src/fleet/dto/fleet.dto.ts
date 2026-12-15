import { IsArray, IsBoolean, IsDateString, IsIn, IsNumber, IsObject, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

const IFSC_RE = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const AADHAAR_RE = /^\d{12}$/;
const ASSET_CLASSES = ['car', 'bike', 'threeWheeler', 'tempo', 'bus', 'truck', 'trailer', 'jcb', 'crane', 'equipment'] as const;

export class CreateVehicleDto {
  @ApiProperty() @IsString() registrationNumber: string;
  @ApiProperty({ required: false, enum: ASSET_CLASSES }) @IsOptional() @IsIn(ASSET_CLASSES as unknown as string[]) assetClass?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() assetType?: string;
  @ApiProperty({ required: false, enum: ['owned', 'leased', 'vendor'] }) @IsOptional() @IsIn(['owned', 'leased', 'vendor']) ownership?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() vendorId?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() vendorName?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() projectSiteId?: string;
  @ApiProperty({ required: false, enum: ['km', 'hours'] }) @IsOptional() @IsIn(['km', 'hours']) meterType?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() @Min(0) engineHours?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsObject() attrs?: Record<string, any>;
  @ApiProperty({ required: false }) @IsOptional() @IsObject() compliance?: Record<string, any>;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() @Min(0) depositAmount?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsObject() financials?: Record<string, any>;
  @ApiProperty({ required: false }) @IsOptional() @IsObject() telematics?: Record<string, any>;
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
  @ApiProperty({ required: false }) @IsOptional() @IsString() mainImage?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsArray() images?: string[];
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() @Min(0) pricePerDay?: number;
}

export class UpdateVehicleDto {
  @ApiProperty({ required: false }) @IsOptional() @IsString() registrationNumber?: string;
  @ApiProperty({ required: false, enum: ASSET_CLASSES }) @IsOptional() @IsIn(ASSET_CLASSES as unknown as string[]) assetClass?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() assetType?: string;
  @ApiProperty({ required: false, enum: ['owned', 'leased', 'vendor'] }) @IsOptional() @IsIn(['owned', 'leased', 'vendor']) ownership?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() vendorId?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() vendorName?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() projectSiteId?: string;
  @ApiProperty({ required: false, enum: ['km', 'hours'] }) @IsOptional() @IsIn(['km', 'hours']) meterType?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() @Min(0) engineHours?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsObject() attrs?: Record<string, any>;
  @ApiProperty({ required: false }) @IsOptional() @IsObject() compliance?: Record<string, any>;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() @Min(0) depositAmount?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsObject() financials?: Record<string, any>;
  @ApiProperty({ required: false }) @IsOptional() @IsObject() telematics?: Record<string, any>;
  @ApiProperty({ required: false }) @IsOptional() @IsString() branchId?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() make?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() model?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() variant?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() @Min(2000) @Max(2030) year?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsString() color?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() fuelType?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() transmission?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() @Min(1) @Max(60) seats?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() luggageCapacity?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsString() categoryId?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsArray() featureIds?: string[];
  @ApiProperty({ required: false }) @IsOptional() @IsString() status?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() @Min(0) currentKm?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsString() notes?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() mainImage?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsArray() images?: string[];
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() @Min(0) pricePerDay?: number;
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
  @ApiProperty({ required: false }) @IsOptional() @IsString() licenseClass?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsDateString() licenseExpiry?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() badgeNumber?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsDateString() badgeExpiry?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsDateString() medicalExpiry?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsDateString() policeVerificationExpiry?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsArray() assetClasses?: string[];
  @ApiProperty({ required: false }) @IsOptional() @IsArray() operatorCertifications?: any[];
  @ApiProperty({ required: false }) @IsOptional() @IsObject() compliance?: Record<string, any>;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() @Min(0) @Max(60) drivingExperienceYears?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsString() preferredShift?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() shiftStart?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() shiftEnd?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() @Min(1) @Max(24) maxDutyHours?: number;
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
  @ApiProperty({ required: false }) @IsOptional() @IsString() licenseClass?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsDateString() licenseExpiry?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() badgeNumber?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsDateString() badgeExpiry?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsDateString() medicalExpiry?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsDateString() policeVerificationExpiry?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsArray() assetClasses?: string[];
  @ApiProperty({ required: false }) @IsOptional() @IsArray() operatorCertifications?: any[];
  @ApiProperty({ required: false }) @IsOptional() @IsObject() compliance?: Record<string, any>;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() @Min(0) @Max(60) drivingExperienceYears?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsString() preferredShift?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() shiftStart?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() shiftEnd?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() @Min(1) @Max(24) maxDutyHours?: number;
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
  @ApiProperty({ required: false }) @IsOptional() @IsString() clientActionId?: string;
}
