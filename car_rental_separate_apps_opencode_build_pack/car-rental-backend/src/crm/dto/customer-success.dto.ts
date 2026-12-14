import { IsIn, IsNumber, IsOptional, IsString, MaxLength, Min } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export const CHURN_REASONS = [
  'price',
  'service',
  'availability',
  'competitor',
  'no_need',
  'payment_issue',
  'other',
] as const;

export type ChurnReason = (typeof CHURN_REASONS)[number];

export class ChurnReasonDto {
  @ApiProperty({ enum: CHURN_REASONS })
  @IsIn(CHURN_REASONS as unknown as string[])
  reason: ChurnReason;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export const LIFECYCLE_SEGMENTS = ['at-risk', 'win-back', 'watch', 'healthy'] as const;
export type LifecycleSegment = (typeof LIFECYCLE_SEGMENTS)[number];

export class LifecycleCampaignDto {
  @ApiProperty({ enum: LIFECYCLE_SEGMENTS })
  @IsIn(LIFECYCLE_SEGMENTS as unknown as string[])
  segment: LifecycleSegment;

  @ApiProperty()
  @IsString()
  @MaxLength(160)
  title: string;

  @ApiProperty()
  @IsString()
  @MaxLength(200)
  subject: string;

  @ApiProperty()
  @IsString()
  @MaxLength(20000)
  htmlContent: string;

  @ApiProperty()
  @IsString()
  @MaxLength(40)
  discountCode: string;

  @ApiProperty({ required: false, enum: ['percentage', 'flat'] })
  @IsOptional()
  @IsIn(['percentage', 'flat'])
  discountType?: 'percentage' | 'flat';

  @ApiProperty()
  @IsNumber()
  @Min(0)
  discountValue: number;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  validUntil?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  branchId?: string;
}
