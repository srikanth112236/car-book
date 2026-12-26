import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDefined,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  KYC_CONSENT_PURPOSES,
  KYC_STATUSES,
  type KycConsentPurpose,
  type KycStatus,
} from '../captain-kyc.constants';

export const DIGILOCKER_SESSION_ACTIONS = ['start', 'complete'] as const;
export type DigiLockerSessionAction = (typeof DIGILOCKER_SESSION_ACTIONS)[number];

export const BANK_VERIFICATION_METHODS = ['bank', 'upi'] as const;
export type BankVerificationMethod = (typeof BANK_VERIFICATION_METHODS)[number];

/** Shared shape for consent flags on verification mutations. */
class ConsentFieldsDto {
  /**
   * Must be literal true. Optional at DTO level so the service can reject
   * missing/false input with `CONSENT_REQUIRED` instead of a generic 400.
   */
  @ApiPropertyOptional({
    description: 'Explicit affirmative consent; literal true required or CONSENT_REQUIRED is returned.',
  })
  @IsOptional()
  @IsBoolean()
  consentGiven?: boolean;

  @ApiPropertyOptional({ enum: KYC_CONSENT_PURPOSES, isArray: true })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(KYC_CONSENT_PURPOSES.length)
  @IsIn(KYC_CONSENT_PURPOSES as unknown as string[], { each: true })
  consentPurposes?: KycConsentPurpose[];
}

export class VerifyVehicleDlDto extends ConsentFieldsDto {
  @ApiProperty({ description: 'Driving licence number (validated by KYC Stage 0 rules; never stored raw).' })
  @IsDefined()
  @IsString()
  @MaxLength(32)
  @Matches(/\S/, { message: 'dlNumber must not be blank' })
  dlNumber: string;

  @ApiProperty({ description: 'Vehicle registration certificate number (never stored raw).' })
  @IsDefined()
  @IsString()
  @MaxLength(32)
  @Matches(/\S/, { message: 'rcNumber must not be blank' })
  rcNumber: string;

  @ApiProperty({ description: 'Holder name as printed on the DL (used in-memory for cross-match only).' })
  @IsDefined()
  @IsString()
  @MaxLength(120)
  @Matches(/\S/, { message: 'dlHolderName must not be blank' })
  dlHolderName: string;

  @ApiProperty({ description: 'Holder name as printed on the RC (used in-memory for cross-match only).' })
  @IsDefined()
  @IsString()
  @MaxLength(120)
  @Matches(/\S/, { message: 'rcHolderName must not be blank' })
  rcHolderName: string;

  @ApiPropertyOptional({
    description: 'Date of birth on the driving licence (DD/MM/YYYY), required by live Sarathi/API Sathi checks.',
    example: '15/01/1990',
  })
  @IsOptional()
  @IsString()
  @Matches(/^[0-3][0-9]\/[01][0-9]\/[12][0-9]{3}$/, {
    message: 'dlDob must be DD/MM/YYYY',
  })
  dlDob?: string;
}

export class DigiLockerSessionDto extends ConsentFieldsDto {
  @ApiPropertyOptional({ enum: DIGILOCKER_SESSION_ACTIONS, default: 'start' })
  @IsOptional()
  @IsIn(DIGILOCKER_SESSION_ACTIONS as unknown as string[])
  action?: DigiLockerSessionAction;

  @ApiPropertyOptional({ description: 'Provider session id returned by the start call.' })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  @Matches(/\S/, { message: 'sessionId must not be blank' })
  sessionId?: string;

  @ApiPropertyOptional({ description: 'Opaque provider consent/callback code (not stored raw).' })
  @IsOptional()
  @IsString()
  @MaxLength(512)
  code?: string;
}

export class VerifyBankDto extends ConsentFieldsDto {
  @ApiProperty({ enum: BANK_VERIFICATION_METHODS })
  @IsDefined()
  @IsIn(BANK_VERIFICATION_METHODS as unknown as string[])
  method: BankVerificationMethod;

  @ApiProperty({ description: 'Payout account holder name (used in-memory for verification only).' })
  @IsDefined()
  @IsString()
  @MaxLength(120)
  @Matches(/\S/, { message: 'accountHolderName must not be blank' })
  accountHolderName: string;

  @ApiPropertyOptional({ description: 'Bank account number for method=bank (never stored raw).' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  accountNumber?: string;

  @ApiPropertyOptional({ description: 'IFSC for method=bank (never stored raw).' })
  @IsOptional()
  @IsString()
  @MaxLength(16)
  ifscCode?: string;

  @ApiPropertyOptional({ description: 'UPI VPA for method=upi (never stored raw).' })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  upiId?: string;
}

export class VerifyFaceDto extends ConsentFieldsDto {
  @ApiPropertyOptional({ description: 'Selfie image as base64 (JPEG/PNG/WebP, max 8 MB). Never stored or logged.' })
  @IsOptional()
  @IsString()
  @MaxLength(12_000_000)
  selfieBase64?: string;

  @ApiPropertyOptional({ description: 'Selfie image HTTPS URL.' })
  @IsOptional()
  @IsString()
  @MaxLength(1024)
  selfieUrl?: string;

  @ApiPropertyOptional({ description: 'Optional DL/Aadhaar photo as base64 for 1:1 face match.' })
  @IsOptional()
  @IsString()
  @MaxLength(12_000_000)
  referenceImageBase64?: string;

  @ApiPropertyOptional({ description: 'Optional DL/Aadhaar photo HTTPS URL for 1:1 face match.' })
  @IsOptional()
  @IsString()
  @MaxLength(1024)
  referenceImageUrl?: string;

  @ApiPropertyOptional({ description: 'Run passive face liveness check (default true).' })
  @IsOptional()
  @IsBoolean()
  checkLiveness?: boolean;

  @ApiPropertyOptional({ description: 'Confidence threshold 0-100 (default 50).' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100)
  threshold?: number;
}

export class VerifyRcOnlyDto {
  @ApiProperty({ description: 'Vehicle registration certificate number (never stored raw).' })
  @IsDefined()
  @IsString()
  @MaxLength(32)
  @Matches(/\S/, { message: 'rcNumber must not be blank' })
  rcNumber: string;
}

export class VerifyDlOnlyDto {
  @ApiProperty({ description: 'Driving licence number (never stored raw).' })
  @IsDefined()
  @IsString()
  @MaxLength(32)
  @Matches(/\S/, { message: 'dlNumber must not be blank' })
  dlNumber: string;

  @ApiProperty({ description: 'Date of birth as DD/MM/YYYY.', example: '15/01/1990' })
  @IsDefined()
  @IsString()
  @Matches(/^[0-3][0-9]\/[01][0-9]\/[12][0-9]{3}$/, {
    message: 'dob must be DD/MM/YYYY',
  })
  dob: string;
}

export interface VerifyRcOnlyResponseDto {
  status: 'valid' | 'needs_review' | 'invalid';
  verified: boolean;
  provider: string;
  reasonCode?: string;
  details?: Record<string, any> | null;
}

export interface VerifyFaceResponseDto {
  verified: boolean;
  provider: string;
  live: boolean | null;
  livenessScore: number | null;
  match: boolean | null;
  matchScore: number | null;
  confidence: string | null;
  reasonCode?: string;
}

export interface CaptainKycStatusResponse {
  kycStatus: KycStatus;
  identityVerified: boolean;
  bankVerified: boolean;
  nameMatchScore: number | null;
  consentGivenAt: string | null;
  canClaimPayouts: boolean;
  dlMasked?: string;
  rcMasked?: string;
  bankOrUpiMasked?: string;
  consentVersion?: string;
  consentPurposes?: KycConsentPurpose[];
  consentWithdrawnAt?: string | null;
  lastVerifiedAt?: string | null;
  expiresAt?: string | null;
}

export const CAPTAIN_KYC_STATUS_KEYS = [
  'kycStatus',
  'identityVerified',
  'bankVerified',
  'nameMatchScore',
  'consentGivenAt',
  'canClaimPayouts',
] as const;

export function isKnownKycStatus(value: unknown): value is KycStatus {
  return (KYC_STATUSES as readonly string[]).includes(String(value ?? ''));
}
