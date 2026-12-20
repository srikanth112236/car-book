import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsMongoId,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

const SELLER_STATUS_FILTERS = ['draft', 'pending_kyc', 'under_review', 'approved', 'suspended', 'rejected'];

export class CancellationPolicyDto {
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) freeHours?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) partialHours?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) @Max(100) partialPct?: number;
}

export class TenantMarketplaceSettingsDto {
  @ApiPropertyOptional() @IsOptional() @IsBoolean() marketplaceEnabled?: boolean;
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @ArrayMaxSize(50) @IsString({ each: true }) pickupBranches?: string[];
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) displayName?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(60) slug?: string;
  @ApiPropertyOptional({ type: CancellationPolicyDto })
  @IsOptional() @ValidateNested() @Type(() => CancellationPolicyDto) cancellationPolicy?: CancellationPolicyDto;
}

export class CreateSubVendorDto {
  @ApiProperty() @IsString() @MinLength(2) @MaxLength(120) displayName: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(160) legalName?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(20) gstin?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(20) pan?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) contactName?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(20) phone?: string;
  @ApiPropertyOptional() @IsOptional() @IsEmail() email?: string;
  /** When set, a VENDOR_ADMIN invite is created for this email. */
  @ApiPropertyOptional() @IsOptional() @IsEmail() inviteEmail?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) inviteName?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(20) invitePhone?: string;
}

export class UpdateSubVendorDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) displayName?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) contactName?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(20) phone?: string;
  @ApiPropertyOptional() @IsOptional() @IsEmail() email?: string;
  @ApiPropertyOptional({ enum: ['approved', 'suspended', 'rejected'] })
  @IsOptional() @IsIn(['approved', 'suspended', 'rejected']) status?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) statusReason?: string;
}

export class RegisterSellerDto {
  @ApiProperty() @IsString() @MinLength(2) @MaxLength(80) name: string;
  @ApiProperty() @IsEmail() email: string;
  @ApiProperty() @IsString() @MinLength(8) @MaxLength(15) phone: string;
  @ApiProperty() @IsString() @MinLength(8) @MaxLength(128) password: string;
  @ApiProperty() @IsString() @MinLength(2) @MaxLength(120) companyName: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(20) gstin?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(20) pan?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() turnstileToken?: string;
}

export class KycDocumentDto {
  @ApiProperty({ example: 'gstin' }) @IsString() @MaxLength(40) type: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) fileId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) reference?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(40) number?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() expiry?: string;
}

export class SubmitKycDto {
  @ApiProperty({ type: [KycDocumentDto] })
  @IsArray() @ArrayMaxSize(20) @ValidateNested({ each: true }) @Type(() => KycDocumentDto)
  docs: KycDocumentDto[];
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(20) gstin?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(20) pan?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() agreementAccepted?: boolean;
  /** Drawn signature (data URL) verified through the e-sign gateway when accepting. */
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(700000) agreementSignatureDataUrl?: string;
}

export class ReviewKycDto {
  @ApiProperty({ enum: ['approve', 'reject'] }) @IsIn(['approve', 'reject']) decision: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) reason?: string;
}

export class SellerLifecycleDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) reason?: string;
}

export class PayoutMethodDto {
  @ApiProperty({ enum: ['bank', 'upi'] }) @IsIn(['bank', 'upi']) method: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(40) accountNumber?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(20) ifsc?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) accountHolder?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(60) vpa?: string;
}

export class ListSellersQueryDto {
  @ApiPropertyOptional({ enum: SELLER_STATUS_FILTERS })
  @IsOptional() @IsIn(SELLER_STATUS_FILTERS) status?: string;
  @ApiPropertyOptional({ enum: ['tenant', 'sub_vendor', 'independent'] })
  @IsOptional() @IsIn(['tenant', 'sub_vendor', 'independent']) type?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) search?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) limit?: number;
}

export class ListingQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsString() sellerId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() status?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() assetClass?: string;
}

export class SyncRolesDto {
  @ApiPropertyOptional() @IsOptional() @IsString() companyId?: string;
}

