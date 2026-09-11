import { IsNumber, IsOptional, IsString } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class EarnPointsDto {
  @ApiProperty() @IsString() customerId: string;
  @ApiProperty() @IsNumber() amount: number; // booking spend
  @ApiProperty({ required: false }) @IsOptional() @IsString() bookingId?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() idempotencyKey?: string;
}

export class RedeemPointsDto {
  @ApiProperty() @IsString() customerId: string;
  @ApiProperty() @IsNumber() points: number;
  @ApiProperty() @IsNumber() bookingTotal: number;
  @ApiProperty({ required: false }) @IsOptional() @IsString() bookingId?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() idempotencyKey?: string;
}

export class AdjustPointsDto {
  @ApiProperty() @IsString() customerId: string;
  @ApiProperty() @IsNumber() points: number; // signed
  @ApiProperty({ required: false }) @IsOptional() @IsString() description?: string;
}

export class ApplyReferralDto {
  @ApiProperty() @IsString() code: string;
  @ApiProperty() @IsString() referredCustomerId: string;
}
