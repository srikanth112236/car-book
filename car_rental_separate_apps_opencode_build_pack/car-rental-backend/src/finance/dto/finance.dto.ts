import { IsDateString, IsIn, IsNumber, IsOptional, IsString } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class CreatePaymentDto {
  @ApiProperty({ required: false }) @IsOptional() @IsString() bookingId?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() customerId?: string;
  @ApiProperty() @IsNumber() amount: number;
  @ApiProperty() @IsIn(['Cash', 'UPI', 'Card', 'Bank transfer', 'Online gateway', 'Other']) method: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() provider?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() providerReference?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() branchId?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() idempotencyKey?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() couponCode?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() notes?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() proofUrl?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() receiptUrl?: string;
}

export class CreateDiscountDto {
  @ApiProperty() @IsString() code: string;
  @ApiProperty() @IsIn(['fixed', 'percentage']) kind: string;
  @ApiProperty() @IsNumber() value: number;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() minAmount?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() maxDiscount?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() usageLimit?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() perCustomerLimit?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsString() customerId?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() vehicleCategory?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() packageId?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsDateString() validFrom?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsDateString() validTo?: string;
}

export class ValidateCouponDto {
  @ApiProperty() @IsString() code: string;
  @ApiProperty() @IsNumber() amount: number;
  @ApiProperty({ required: false }) @IsOptional() @IsString() customerId?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() vehicleCategory?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() packageId?: string;
}

export class CreateOfferDto {
  @ApiProperty() @IsString() title: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() description?: string;
  @ApiProperty({ required: false }) @IsOptional() eligibility?: Record<string, any>;
  @ApiProperty({ required: false }) @IsOptional() discount?: Record<string, any>;
  @ApiProperty({ required: false }) @IsOptional() @IsDateString() validFrom?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsDateString() validTo?: string;
}
