import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsNumber, IsOptional, IsString, Length, Max, MaxLength, Min } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class SubmitMarketplaceReviewDto {
  @ApiProperty() @IsString() @Length(1, 40) bookingNumber: string;
  @ApiProperty() @IsString() @Length(3, 160) phone: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(1) @Max(5) rating: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) comment?: string;
}

export class MarketplaceReviewReplyDto {
  @ApiProperty() @IsString() @Length(1, 1000) reply: string;
}

export class ModerateMarketplaceReviewDto {
  @ApiProperty({ enum: ['publish', 'reject'] }) @IsIn(['publish', 'reject']) decision: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) reason?: string;
}

export class RaiseMarketplaceDisputeDto {
  @ApiProperty() @IsString() @Length(1, 40) bookingNumber: string;
  @ApiProperty() @IsString() @Length(3, 160) phone: string;
  @ApiProperty({ enum: ['damage', 'cleanliness', 'late_return', 'no_show', 'payment', 'other'] })
  @IsIn(['damage', 'cleanliness', 'late_return', 'no_show', 'payment', 'other'])
  type: string;
  @ApiProperty() @IsString() @Length(3, 2000) description: string;
  @ApiPropertyOptional() @Type(() => Number) @IsOptional() @IsNumber() @Min(0) claimedAmount?: number;
}

export class RespondMarketplaceDisputeDto {
  @ApiProperty() @IsString() @Length(1, 2000) message: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() accept?: boolean;
  @ApiPropertyOptional({ type: [String] }) @IsOptional() evidence?: string[];
}

export class DecideMarketplaceDisputeDto {
  @ApiProperty({ enum: ['deduct', 'refund', 'reject'] }) @IsIn(['deduct', 'refund', 'reject']) decision: string;
  @ApiPropertyOptional() @Type(() => Number) @IsOptional() @IsNumber() @Min(0) deductionAmount?: number;
  @ApiPropertyOptional() @Type(() => Number) @IsOptional() @IsNumber() @Min(0) refundAmount?: number;
  @ApiProperty() @IsString() @Length(3, 1000) resolution: string;
}
