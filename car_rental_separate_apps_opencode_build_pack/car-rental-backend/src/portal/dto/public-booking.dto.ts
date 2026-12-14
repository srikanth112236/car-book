import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsDefined,
  IsIn,
  IsNotEmpty,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Length,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

/** Guest details submitted by the public booking and customer portal flows. */
export class PublicBookingCustomerDto {
  @ApiProperty() @IsString() @Length(1, 120) name: string;
  @ApiProperty() @IsString() @Length(6, 24) phone: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() @MaxLength(160) email?: string;
}

export class CreatePublicBookingDto {
  @ApiProperty({ required: false }) @IsOptional() @IsString() companyId?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() branchId?: string;
  @ApiProperty() @IsString() @IsNotEmpty() vehicleId: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() packageId?: string;

  @ApiProperty({ type: PublicBookingCustomerDto })
  @IsDefined()
  @ValidateNested()
  @Type(() => PublicBookingCustomerDto)
  customer: PublicBookingCustomerDto;

  @ApiProperty() @IsObject() trip: Record<string, any>;
  @ApiProperty({ required: false }) @IsOptional() @IsDateString() scheduledAt?: string;
  @ApiProperty({ required: false })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  @Max(24 * 30)
  estimatedHours?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsBoolean() withDriver?: boolean;
  @ApiProperty({ required: false }) @IsOptional() @IsString() @MaxLength(40) bookingType?: string;
  @ApiProperty() @IsBoolean() consent: boolean;
  @ApiProperty({ required: false }) @IsOptional() @IsBoolean() marketingConsent?: boolean;
  @ApiProperty({ required: false, enum: ['hub', 'doorstep'] })
  @IsOptional()
  @IsIn(['hub', 'doorstep'])
  handoverMode?: 'hub' | 'doorstep';
  @ApiProperty({ required: false }) @IsOptional() @IsString() @MaxLength(240) deliveryAddress?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsDateString() deliveryWindowStart?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsDateString() deliveryWindowEnd?: string;
  @ApiProperty({ required: false, enum: ['basic', 'plus', 'premium'] })
  @IsOptional()
  @IsIn(['basic', 'plus', 'premium'])
  damageWaiverTier?: 'basic' | 'plus' | 'premium';
  @ApiProperty({ required: false }) @IsOptional() @IsBoolean() damageWaiverAccepted?: boolean;
  @ApiProperty({ required: false }) @IsOptional() @IsString() @MaxLength(60) discountCode?: string;

  // Cloudflare Turnstile token (field name matches the widget response).
  @ApiProperty({ required: false }) @IsOptional() @IsString() @MaxLength(2048)
  'cf-turnstile-response'?: string;
}

export class VerifyPublicPaymentDto {
  @ApiProperty() @IsString() @IsNotEmpty() token: string;
  @ApiProperty() @IsString() razorpayOrderId: string;
  @ApiProperty() @IsString() razorpayPaymentId: string;
  @ApiProperty() @IsString() razorpaySignature: string;
}

export class RecoverPublicBookingDto {
  @ApiProperty() @IsString() @Length(1, 40) bookingNumber: string;
  @ApiProperty({ description: 'Phone number or email used for the booking' })
  @IsString()
  @Length(3, 160)
  phone: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() companyId?: string;
}

export class RetryPublicPaymentDto {
  @ApiProperty() @IsString() @IsNotEmpty() token: string;
}

export class CreateGuestSupportTicketDto {
  @ApiProperty() @IsString() @IsNotEmpty() token: string;
  @ApiProperty() @IsString() @Length(1, 200) subject: string;
  @ApiProperty() @IsString() @Length(1, 4000) description: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() @MaxLength(60) category?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() @MaxLength(20) priority?: string;
}

export class RequestGuestRefundDto {
  @ApiProperty() @IsString() @IsNotEmpty() token: string;
  @ApiProperty({ required: false })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  amount?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsString() @MaxLength(500) reason?: string;
}
