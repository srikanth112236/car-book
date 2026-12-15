import { IsBoolean, IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export const PRIVACY_TYPES = ['erasure', 'rectification', 'export'] as const;
export const PRIVACY_STATUSES = ['pending', 'in_progress', 'completed', 'rejected'] as const;

export class CreatePrivacyRequestDto {
  @ApiProperty()
  @IsString()
  customerId: string;

  @ApiProperty({ enum: PRIVACY_TYPES })
  @IsIn(PRIVACY_TYPES as unknown as string[])
  type: (typeof PRIVACY_TYPES)[number];

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;
}

export class UpdatePrivacyRequestDto {
  @ApiProperty({ required: false, enum: PRIVACY_STATUSES })
  @IsOptional()
  @IsIn(PRIVACY_STATUSES as unknown as string[])
  status?: (typeof PRIVACY_STATUSES)[number];

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  ownerEmail?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsBoolean()
  legalHold?: boolean;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  resolutionNote?: string;
}

export class RunRetentionDto {
  @ApiProperty({ required: false, default: true })
  @IsOptional()
  @IsBoolean()
  dryRun?: boolean;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}

export class ApproveRetentionDeletionDto {
  @ApiProperty({
    enum: ['DELETE'],
    description: 'Type DELETE to confirm destructive retention deletion.',
  })
  @IsIn(['DELETE'])
  confirmation: 'DELETE';

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}
