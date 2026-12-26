import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  PRIVACY_CONSENT_PURPOSES,
  type PrivacyConsentPurpose,
} from '../../captain-kyc/captain-kyc.constants';

export class WithdrawConsentDto {
  @ApiProperty({
    enum: PRIVACY_CONSENT_PURPOSES,
    isArray: true,
    description: 'Purposes to stop processing for (forward-looking only).',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(PRIVACY_CONSENT_PURPOSES.length)
  @ArrayUnique()
  @IsIn(PRIVACY_CONSENT_PURPOSES as unknown as string[], { each: true })
  purposes: PrivacyConsentPurpose[];
}

export class CreateDeletionRequestDto {
  @ApiPropertyOptional({ description: 'Optional free-text note (stored safely, never logged with PII).' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}
