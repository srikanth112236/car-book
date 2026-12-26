import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  RIDE_ADVANCE_INSTALLMENT_STATUSES,
  RIDE_ADVANCE_REPAYMENT_METHODS,
  RIDE_ADVANCE_STATUSES,
} from '../advances/ride-advance.rules';

// ---------------------------------------------------------------------------
// Requests (P2.3 captain advances)
// ---------------------------------------------------------------------------

export class RideAdvanceCreateOfferRequestDto {
  @ApiPropertyOptional({
    description: 'Requested principal in paise; omit for the maximum eligible amount.',
    minimum: 1,
  })
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) amountPaise?: number;
}

export class RideAdvanceAcceptRequestDto {
  @ApiPropertyOptional({
    description: 'Explicit consent boolean; must be literal true. Missing/false returns RIDE_ADVANCE_CONSENT_REQUIRED.',
  })
  @IsOptional() @IsBoolean() consentGranted?: boolean;

  @ApiPropertyOptional({ description: 'Disclosure version the pilot consented to', maxLength: 64 })
  @IsOptional() @IsString() @MaxLength(64) disclosureVersion?: string;

  @ApiPropertyOptional({ enum: [...RIDE_ADVANCE_REPAYMENT_METHODS], description: 'Repayment rail; defaults payout_deduction' })
  @IsOptional() @IsString() @IsIn([...RIDE_ADVANCE_REPAYMENT_METHODS]) repaymentMethod?: string;
}

export class RideAdvanceRepayRequestDto {
  @ApiPropertyOptional({ description: 'Specific unpaid installment id; defaults to the next unpaid installment' })
  @IsOptional() @IsString() @MaxLength(120) installmentId?: string;

  @ApiPropertyOptional({ enum: [...RIDE_ADVANCE_REPAYMENT_METHODS], description: 'Override rail for this repayment' })
  @IsOptional() @IsString() @IsIn([...RIDE_ADVANCE_REPAYMENT_METHODS]) rail?: string;
}

// ---------------------------------------------------------------------------
// Views
// ---------------------------------------------------------------------------

export class RideAdvanceDisclosureDto {
  @ApiProperty() @IsString() code: string;
  @ApiProperty() @IsString() title: string;
  @ApiProperty() @IsString() text: string;
}

export class RideAdvanceConsentDto {
  @ApiProperty() @IsBoolean() granted: boolean;
  @ApiProperty() @IsString() disclosureVersion: string;
  @ApiProperty() @IsDateString() acceptedAt: string;
}

export class RideAdvanceInstallmentDto {
  @ApiProperty() @IsString() installmentId: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(1) sequence: number;
  @ApiProperty() @IsDateString() dueAt: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) amountPaise: number;
  @ApiProperty({ enum: [...RIDE_ADVANCE_INSTALLMENT_STATUSES] })
  @IsString() @IsIn([...RIDE_ADVANCE_INSTALLMENT_STATUSES]) status: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) attempts: number;
  @ApiPropertyOptional() @IsOptional() @IsDateString() paidAt?: string;
  @ApiPropertyOptional({ enum: [...RIDE_ADVANCE_REPAYMENT_METHODS] })
  @IsOptional() @IsString() @IsIn([...RIDE_ADVANCE_REPAYMENT_METHODS]) rail?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() providerReference?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() ledgerEntryId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() failureReason?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() lastAttemptAt?: string;
}

export class RideAdvanceRepaymentDto {
  @ApiProperty() @IsString() repaymentId: string;
  @ApiProperty() @IsString() installmentId: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(1) amountPaise: number;
  @ApiProperty({ enum: [...RIDE_ADVANCE_REPAYMENT_METHODS] })
  @IsString() @IsIn([...RIDE_ADVANCE_REPAYMENT_METHODS]) rail: string;
  @ApiPropertyOptional() @IsOptional() @IsString() providerReference?: string;
  @ApiProperty() @IsString() ledgerEntryId: string;
  @ApiPropertyOptional() @IsOptional() @IsString() ledgerOffsetEntryId?: string;
  @ApiProperty() @IsDateString() paidAt: string;
}

export class RideAdvanceQuoteDto {
  @ApiProperty() @Type(() => Number) @IsInt() @Min(1) principalPaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) feeBps: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) feePaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(1) totalRepayablePaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(1) installmentCount: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(1) intervalDays: number;
  @ApiProperty({ type: [Number], description: 'Per-installment paise amounts (largest-remainder allocation)' })
  @IsArray() @Type(() => Number) @IsInt({ each: true }) @Min(1, { each: true })
  installmentAmountsPaise: number[];
}

export class RideAdvanceDto {
  @ApiProperty() @IsString() advanceId: string;
  @ApiProperty() @IsString() riderId: string;
  @ApiProperty({ enum: [...RIDE_ADVANCE_STATUSES] })
  @IsString() @IsIn([...RIDE_ADVANCE_STATUSES]) status: string;
  @ApiProperty({ enum: ['INR'] }) @IsString() @IsIn(['INR']) currency: string;

  @ApiProperty() @Type(() => Number) @IsInt() @Min(1) principalPaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) feeBps: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) feePaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(1) totalRepayablePaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) repaidPaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) outstandingPaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(1) installmentCount: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(1) intervalDays: number;
  @ApiProperty({ enum: [...RIDE_ADVANCE_REPAYMENT_METHODS] })
  @IsString() @IsIn([...RIDE_ADVANCE_REPAYMENT_METHODS]) repaymentMethod: string;

  @ApiProperty() @IsDateString() expiresAt: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() acceptedAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() repaidAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() expiredAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() nextInstallmentDueAt?: string;

  @ApiProperty({ type: [RideAdvanceInstallmentDto] })
  @IsArray() @ValidateNested({ each: true }) @Type(() => RideAdvanceInstallmentDto)
  installments: RideAdvanceInstallmentDto[];
  @ApiProperty({ type: [RideAdvanceRepaymentDto] })
  @IsArray() @ValidateNested({ each: true }) @Type(() => RideAdvanceRepaymentDto)
  repayments: RideAdvanceRepaymentDto[];
  @ApiProperty({ type: RideAdvanceQuoteDto, description: 'Server-computed fee and installment amount preview' })
  @IsObject() quote: RideAdvanceQuoteDto;
  @ApiPropertyOptional({ type: RideAdvanceConsentDto })
  @IsOptional() @IsObject() consent?: RideAdvanceConsentDto;

  @ApiProperty({ type: [RideAdvanceDisclosureDto] })
  @IsArray() @ValidateNested({ each: true }) @Type(() => RideAdvanceDisclosureDto)
  disclosures: RideAdvanceDisclosureDto[];

  @ApiPropertyOptional() @IsOptional() @IsString() provider?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() providerReference?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() disbursementStatus?: string;
  @ApiPropertyOptional() @IsOptional() @IsObject() mandate?: Record<string, any>;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() live?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() devMode?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() disclosure?: string;
  @ApiPropertyOptional() @IsOptional() @IsObject() eligibilitySnapshot?: Record<string, any>;
  @ApiPropertyOptional() @IsOptional() @IsObject() ledgerEntryIds?: Record<string, any>;
  @ApiProperty({ description: 'True when ledger disbursement/repayment entries match the advance state' })
  @IsBoolean() ledgerReconciled: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() replayed?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsDateString() createdAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() updatedAt?: string;
}

export class RideAdvanceProviderInfoDto {
  @ApiProperty() @IsString() name: string;
  @ApiProperty() @IsBoolean() available: boolean;
  @ApiProperty() @IsBoolean() live: boolean;
  @ApiProperty() @IsBoolean() devMode: boolean;
}

export class RideAdvanceOverviewDto {
  @ApiProperty() @IsString() riderId: string;
  @ApiProperty({ enum: ['INR'] }) @IsString() @IsIn(['INR']) currency: string;
  @ApiProperty() @IsBoolean() eligible: boolean;
  @ApiProperty({ type: [String] }) @IsArray() blockers: string[];
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) maxEligiblePaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) minAmountPaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) maxAmountPaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) lookbackEarningsPaise: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(1) lookbackDays: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) earningsBps: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) feeBps: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(1) installmentCount: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(1) intervalDays: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(1) offerTtlSeconds: number;
  @ApiProperty() @IsString() disclosureVersion: string;
  @ApiProperty({ type: [RideAdvanceDisclosureDto] })
  @IsArray() @ValidateNested({ each: true }) @Type(() => RideAdvanceDisclosureDto)
  disclosures: RideAdvanceDisclosureDto[];
  @ApiPropertyOptional({ type: RideAdvanceQuoteDto, description: 'Preview quote for the maximum eligible principal' })
  @IsOptional() @IsObject() previewQuote?: RideAdvanceQuoteDto;
  @ApiPropertyOptional({ type: RideAdvanceDto })
  @IsOptional() @IsObject() activeAdvance?: RideAdvanceDto;
  @ApiProperty({ type: [RideAdvanceDto] })
  @IsArray() @ValidateNested({ each: true }) @Type(() => RideAdvanceDto)
  advances: RideAdvanceDto[];
  @ApiPropertyOptional({ type: RideAdvanceProviderInfoDto })
  @IsOptional() @IsObject() provider?: RideAdvanceProviderInfoDto;
  @ApiProperty() @IsDateString() asOf: string;
}
