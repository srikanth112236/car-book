import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  DELIVERY_OTP_PATTERN,
  DELIVERY_PHONE_PATTERN,
  DELIVERY_VEHICLE_CLASSES,
  GeoPointDto,
  RIDER_DOCUMENT_TYPES,
  RIDER_PLAN_DURATION_TYPES,
  RIDER_PLAN_HOURS,
  RIDER_VEHICLE_CLASSES,
} from './common.dto';
import type {
  DeliveryVehicleClass,
  RiderDocumentType,
  RiderPlanDurationType,
  RiderVehicleClass,
} from './common.dto';

// ---------------------------------------------------------------------------
// Rider auth namespace (/rider/auth/*) - never shares staff cookies.
// ---------------------------------------------------------------------------

export class RiderOtpRequestDto {
  @ApiProperty({ example: '9876543210' })
  @IsString() @Matches(DELIVERY_PHONE_PATTERN, { message: 'phone must be a 10-digit Indian mobile number' })
  phone: string;

  @ApiProperty({ example: 'pwa-device-1' }) @IsString() @Length(4, 120) deviceId: string;

  @ApiPropertyOptional({ enum: ['sms', 'whatsapp'], default: 'sms' })
  @IsOptional() @IsIn(['sms', 'whatsapp']) channel?: 'sms' | 'whatsapp';
}

export class RiderOtpVerifyDto {
  @ApiProperty() @IsString() @Matches(DELIVERY_PHONE_PATTERN) phone: string;
  @ApiProperty({ example: '123456' }) @IsString() @Matches(DELIVERY_OTP_PATTERN) otp: string;
  @ApiProperty() @IsString() @Length(4, 120) deviceId: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) otpRequestId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) deviceInfo?: string;
}

export class RiderRefreshDto {
  @ApiProperty() @IsString() @Length(16, 4096) refreshToken: string;
  @ApiProperty() @IsString() @Length(4, 120) deviceId: string;
}

export class RiderLogoutDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(16, 4096) refreshToken?: string;
  @ApiPropertyOptional({ default: false }) @IsOptional() @IsBoolean() allDevices?: boolean;
}

export class RiderPasswordRegisterDto {
  @ApiProperty({ example: 'Vikram Singh' }) @IsString() @Length(2, 120) fullName: string;
  @ApiProperty({ example: '9876543210' })
  @IsString() @Matches(DELIVERY_PHONE_PATTERN, { message: 'phone must be a 10-digit Indian mobile number' })
  phone: string;
  @ApiPropertyOptional({ example: 'vikram@example.com' })
  @IsOptional() @IsString() @MaxLength(160) email?: string;
  @ApiProperty({ minLength: 8 }) @IsString() @Length(8, 128) password: string;
  @ApiPropertyOptional({ example: 'Hyderabad' })
  @IsOptional() @IsString() @MaxLength(80) city?: string;
  @ApiProperty({ example: 'captain-device-1' }) @IsString() @Length(4, 120) deviceId: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) companyId?: string;
}

export class RiderPasswordLoginDto {
  @ApiProperty({ example: 'vikram@example.com or 9876543210' })
  @IsString() @Length(3, 160) emailOrPhone: string;
  @ApiProperty() @IsString() @Length(1, 128) password: string;
  @ApiProperty({ example: 'captain-device-1' }) @IsString() @Length(4, 120) deviceId: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) companyId?: string;
}

export class RiderForgotPasswordDto {
  @ApiProperty({ example: 'vikram@example.com' })
  @IsString() @Length(3, 160) email: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) companyId?: string;
}

export class RiderResetPasswordDto {
  @ApiProperty() @IsString() @Length(16, 256) token: string;
  @ApiProperty({ minLength: 8 }) @IsString() @Length(8, 128) newPassword: string;
}

// ---------------------------------------------------------------------------
// Profile / documents / vehicles
// ---------------------------------------------------------------------------

export class RiderEmergencyContactDto {
  @ApiProperty() @IsString() @Length(2, 120) name: string;
  @ApiProperty() @IsString() @Matches(DELIVERY_PHONE_PATTERN) phone: string;
}

export class RiderPayoutDestinationDto {
  @ApiProperty({ enum: ['bank', 'upi'] }) @IsIn(['bank', 'upi']) method: 'bank' | 'upi';
  @ApiProperty() @IsString() @Length(2, 120) accountHolderName: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Matches(/^[0-9]{6,18}$/) accountNumber?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Matches(/^[A-Za-z]{4}0[A-Za-z0-9]{6}$/) ifscCode?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Matches(/^[A-Za-z0-9._-]{2,80}@[A-Za-z0-9.-]{2,80}$/) upiId?: string;
}

export class RiderProfileUpdateDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(2, 120) fullName?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(160) email?: string;
  @ApiPropertyOptional({ type: RiderEmergencyContactDto })
  @IsOptional() @ValidateNested() @Type(() => RiderEmergencyContactDto) emergencyContact?: RiderEmergencyContactDto;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) city?: string;
  @ApiPropertyOptional({ enum: ['en', 'hi', 'te', 'kn', 'ta'], default: 'en' })
  @IsOptional() @IsString() @IsIn(['en', 'hi', 'te', 'kn', 'ta']) preferredLanguage?: string;
  @ApiPropertyOptional({ type: [String], maxItems: 30 })
  @IsOptional() @IsArray() @ArrayMaxSize(30) @IsString({ each: true }) zoneIds?: string[];
  /** Chunk 8.1 payout destination onboarding (stored encrypted, masked in responses). */
  @ApiPropertyOptional({ type: RiderPayoutDestinationDto })
  @IsOptional() @ValidateNested() @Type(() => RiderPayoutDestinationDto) payoutDestination?: RiderPayoutDestinationDto;
}

export class RiderDocumentUploadDto {
  @ApiProperty({ enum: [...RIDER_DOCUMENT_TYPES] })
  @IsIn([...RIDER_DOCUMENT_TYPES]) type: RiderDocumentType;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(60) number?: string;
  @ApiProperty() @IsString() @Length(1, 4096) fileReference: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() expiresAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) vehicleId?: string;
}

export class RiderVehicleCreateDto {
  @ApiProperty({ enum: [...RIDER_VEHICLE_CLASSES] })
  @IsIn([...RIDER_VEHICLE_CLASSES]) vehicleClass: RiderVehicleClass;
  @ApiProperty({ example: 'KA01AB1234' }) @IsString() @Length(4, 20) registrationNumber: string;
  @ApiPropertyOptional({
    example: 25,
    minimum: 1,
    maximum: 3000,
    description:
      'Delivery vehicle payload capacity in kg. Required for delivery vehicle classes; omitted for passenger ride classes.',
  })
  @IsOptional() @Type(() => Number) @IsNumber() @Min(1) @Max(3000) capacityKg?: number;
  @ApiPropertyOptional({
    example: 0.25,
    minimum: 0,
    maximum: 100,
    description:
      'Delivery vehicle volume capacity in cubic metres (CBM). Required and greater than 0 for delivery vehicle classes; omitted for passenger ride classes.',
  })
  @IsOptional() @Type(() => Number) @IsNumber() @IsPositive() @Max(100) capacityCbm?: number;
  @ApiPropertyOptional({
    example: 4,
    minimum: 1,
    maximum: 20,
    description:
      'Passenger seat capacity. Required for passenger ride classes (BIKE/AUTO/CAB_MINI/CAB_PRIME/CAB_SUV) and must meet the class minimum.',
  })
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(20) seats?: number;
  @ApiPropertyOptional({
    default: false,
    description: 'Whether the passenger vehicle has working AC (rides classes).',
  })
  @IsOptional() @IsBoolean() isAC?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) make?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) model?: string;
  @ApiPropertyOptional({ type: [String], maxItems: 10 })
  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsString({ each: true }) documentIds?: string[];
}

export class RiderVehicleUpdateDto {
  @ApiPropertyOptional({ example: 25, minimum: 1, maximum: 3000 })
  @IsOptional() @Type(() => Number) @IsNumber() @Min(1) @Max(3000) capacityKg?: number;
  @ApiPropertyOptional({
    example: 0.25,
    minimum: 0,
    maximum: 100,
    description: 'Vehicle volume capacity in cubic metres (CBM); must be greater than 0.',
  })
  @IsOptional() @Type(() => Number) @IsNumber() @IsPositive() @Max(100) capacityCbm?: number;
  @ApiPropertyOptional({
    example: 4,
    minimum: 1,
    maximum: 20,
    description: 'Passenger seat capacity for rides vehicles (must meet the class minimum).',
  })
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(20) seats?: number;
  @ApiPropertyOptional({
    default: false,
    description: 'Whether the passenger vehicle has working AC (rides classes).',
  })
  @IsOptional() @IsBoolean() isAC?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) make?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) model?: string;
  @ApiPropertyOptional({ description: 'Set true to mark this vehicle as active for shifts.' })
  @IsOptional() @IsBoolean() active?: boolean;
}

// ---------------------------------------------------------------------------
// Availability / shift / location / selfie
// ---------------------------------------------------------------------------

export class RiderAvailabilityActionDto {
  @ApiPropertyOptional({ type: GeoPointDto })
  @IsOptional() @ValidateNested() @Type(() => GeoPointDto) geo?: GeoPointDto;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(10000) accuracyM?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) reason?: string;
}

export class RiderLocationPingDto {
  @ApiProperty({ example: 12.9716 }) @Type(() => Number) @IsNumber() @Min(-90) @Max(90) lat: number;
  @ApiProperty({ example: 77.5946 }) @Type(() => Number) @IsNumber() @Min(-180) @Max(180) lng: number;
  @ApiPropertyOptional({ minimum: 0, maximum: 360 }) @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(360) heading?: number;
  @ApiPropertyOptional({ minimum: 0, maximum: 300 }) @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(300) speedKph?: number;
  @ApiProperty({ example: 12, minimum: 0, maximum: 5000 })
  @Type(() => Number) @IsNumber() @Min(0) @Max(5000) accuracyM: number;
  @ApiPropertyOptional({ minimum: 0, maximum: 100 })
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(100) batteryPct?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) jobId?: string;
  @ApiProperty({ example: 42, minimum: 0 }) @Type(() => Number) @IsInt() @Min(0) seq: number;
  @ApiProperty() @IsDateString() ts: string;
  @ApiPropertyOptional({ default: false }) @IsOptional() @IsBoolean() mockLocationFlagged?: boolean;
  @ApiPropertyOptional({ enum: ['pwa', 'android', 'ios'], default: 'pwa' })
  @IsOptional() @IsIn(['pwa', 'android', 'ios']) platform?: 'pwa' | 'android' | 'ios';
  @ApiPropertyOptional({ maxLength: 120, description: 'Device id for mid-job device-change detection' })
  @IsOptional() @IsString() @MaxLength(120) deviceId?: string;
  @ApiPropertyOptional({ maxLength: 60 })
  @IsOptional() @IsString() @MaxLength(60) appVersion?: string;
}

export class RiderSelfieVerifyDto {
  @ApiProperty() @IsString() @Length(1, 4096) selfieReference: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) challengeNonce?: string;
  @ApiProperty() @IsString() @Length(4, 120) deviceId: string;
}

// ---------------------------------------------------------------------------
// Offers / jobs
// ---------------------------------------------------------------------------

export class RiderOfferDeclineDto {
  @ApiProperty({ enum: ['too_far', 'vehicle_issue', 'personal', 'fare_too_low', 'unsafe_item', 'other'] })
  @IsIn(['too_far', 'vehicle_issue', 'personal', 'fare_too_low', 'unsafe_item', 'other'])
  reason: 'too_far' | 'vehicle_issue' | 'personal' | 'fare_too_low' | 'unsafe_item' | 'other';
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) note?: string;
}

export class RiderArriveDto {
  @ApiProperty({ type: GeoPointDto })
  @ValidateNested() @Type(() => GeoPointDto) geo: GeoPointDto;
  @ApiProperty({ example: 15, minimum: 0, maximum: 5000 })
  @Type(() => Number) @IsNumber() @Min(0) @Max(5000) accuracyM: number;
}

export class RiderPickupVerifyDto {
  @ApiProperty({ example: '4821' }) @IsString() @Matches(DELIVERY_OTP_PATTERN) otp: string;
  @ApiProperty({ type: [String], minItems: 1, maxItems: 8 })
  @IsArray() @ArrayMaxSize(8) @IsString({ each: true }) photoIds: string[];
  @ApiPropertyOptional({ default: false }) @IsOptional() @IsBoolean() sealIntact?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) note?: string;
  @ApiPropertyOptional({ type: GeoPointDto })
  @IsOptional() @ValidateNested() @Type(() => GeoPointDto) geo?: GeoPointDto;
}

export class RiderDeliverVerifyDto {
  @ApiProperty({ example: '7319' }) @IsString() @Matches(DELIVERY_OTP_PATTERN) otp: string;
  @ApiProperty({ type: [String], minItems: 1, maxItems: 8 })
  @IsArray() @ArrayMaxSize(8) @IsString({ each: true }) photoIds: string[];
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) signatureId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) receiverName?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) note?: string;
}

export class RiderFailJobDto {
  @ApiProperty({ enum: ['customer_unreachable', 'wrong_address', 'prohibited_item', 'oversized_item', 'unsafe_condition', 'accident', 'vehicle_breakdown', 'other'] })
  @IsIn(['customer_unreachable', 'wrong_address', 'prohibited_item', 'oversized_item', 'unsafe_condition', 'accident', 'vehicle_breakdown', 'other'])
  reason:
    | 'customer_unreachable'
    | 'wrong_address'
    | 'prohibited_item'
    | 'oversized_item'
    | 'unsafe_condition'
    | 'accident'
    | 'vehicle_breakdown'
    | 'other';
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) note?: string;
  @ApiPropertyOptional({ type: [String], maxItems: 8 })
  @IsOptional() @IsArray() @ArrayMaxSize(8) @IsString({ each: true }) photoIds?: string[];
}

export class RiderHandoverOtpResendDto {
  @ApiProperty({ enum: ['pickup', 'drop'] })
  @IsIn(['pickup', 'drop']) stage: 'pickup' | 'drop';
  @ApiPropertyOptional({ enum: ['sms', 'whatsapp'], default: 'sms' })
  @IsOptional() @IsIn(['sms', 'whatsapp']) channel?: 'sms' | 'whatsapp';
}

export class ProofMediaUploadDto {
  @ApiProperty({ enum: ['pickup', 'drop', 'rto'] })
  @IsIn(['pickup', 'drop', 'rto']) stage: 'pickup' | 'drop' | 'rto';
  @ApiProperty({ enum: ['photo', 'signature'] })
  @IsIn(['photo', 'signature']) kind: 'photo' | 'signature';
  @ApiProperty({ example: 'pickup-seal.jpg' })
  @IsString() @Length(4, 160) fileName: string;
  @ApiProperty({ enum: ['image/jpeg', 'image/png', 'image/webp'] })
  @IsIn(['image/jpeg', 'image/png', 'image/webp']) mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  @ApiProperty({ description: 'Base64 encoded image bytes (optional data URL prefix accepted).' })
  @IsString() @Length(16, 9_900_000) dataBase64: string;
  @ApiPropertyOptional({ description: 'Client capture time; server timestamp is used for watermark.' })
  @IsOptional() @IsDateString() capturedAt?: string;
  @ApiPropertyOptional({ type: GeoPointDto })
  @IsOptional() @ValidateNested() @Type(() => GeoPointDto) geo?: GeoPointDto;
  @ApiPropertyOptional({ minimum: 0, maximum: 5000 })
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(5000) accuracyM?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) deviceId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) note?: string;
}

export class CodCollectDto {
  @ApiProperty({ enum: ['cash', 'upi_qr'] }) @IsIn(['cash', 'upi_qr']) method: 'cash' | 'upi_qr';
  @ApiProperty({ minimum: 1, maximum: 1000000, example: 139.24 })
  @Type(() => Number) @IsNumber() @Min(1) @Max(1000000) amount: number;
  @ApiProperty({ example: '4821' })
  @IsString() @Matches(DELIVERY_OTP_PATTERN, { message: 'otp must be 4-6 digits' }) otp: string;
  @ApiPropertyOptional({ description: 'UPI transaction reference when method=upi_qr' })
  @IsOptional() @IsString() @Length(4, 120) upiRef?: string;
  @ApiPropertyOptional({ description: 'UPI QR id generated for the job' })
  @IsOptional() @IsString() @Length(2, 120) qrId?: string;
}

export class ProofMediaCleanupDto {
  @ApiPropertyOptional({ minimum: 1, maximum: 720, description: 'Override orphan TTL hours (default env/24h).' })
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(720) olderThanHours?: number;
}

export class RiderRtoDto {
  @ApiProperty({ enum: ['customer_unreachable', 'customer_refused', 'wrong_address', 'payment_failed', 'other'] })
  @IsIn(['customer_unreachable', 'customer_refused', 'wrong_address', 'payment_failed', 'other'])
  reason: 'customer_unreachable' | 'customer_refused' | 'wrong_address' | 'payment_failed' | 'other';
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) note?: string;
  @ApiPropertyOptional({ type: [String], maxItems: 8 })
  @IsOptional() @IsArray() @ArrayMaxSize(8) @IsString({ each: true }) photoIds?: string[];
  @ApiPropertyOptional({ description: 'Return OTP required to complete RTO when a return OTP was issued' })
  @IsOptional()
  @IsString()
  @Matches(DELIVERY_OTP_PATTERN, { message: 'returnOtp must be a 4-6 digit numeric code' })
  returnOtp?: string;
}

// ---------------------------------------------------------------------------
// RTO / no-show / waiting timer workflows (Chunk 6.6)
// ---------------------------------------------------------------------------

export const UNREACHABLE_ATTEMPT_CHANNELS = ['call', 'chat'] as const;
export const UNREACHABLE_ATTEMPT_OUTCOMES = [
  'no_answer',
  'busy',
  'unreachable',
  'delivered_read',
  'no_response',
  'other',
] as const;

export class UnreachableAttemptDto {
  @ApiProperty({ enum: [...UNREACHABLE_ATTEMPT_CHANNELS] })
  @IsIn([...UNREACHABLE_ATTEMPT_CHANNELS])
  channel: 'call' | 'chat';
  @ApiPropertyOptional({ enum: [...UNREACHABLE_ATTEMPT_OUTCOMES] })
  @IsOptional()
  @IsIn([...UNREACHABLE_ATTEMPT_OUTCOMES])
  outcome?: string;
  @ApiPropertyOptional({ description: 'ISO timestamp of the masked contact attempt' })
  @IsOptional()
  @IsDateString()
  at?: string;
}

export class RiderWaitingTimerStartDto {
  @ApiProperty({ enum: ['customer_unreachable', 'wrong_address'] })
  @IsIn(['customer_unreachable', 'wrong_address'])
  reason: 'customer_unreachable' | 'wrong_address';
  @ApiProperty({ type: [UnreachableAttemptDto], minItems: 1, maxItems: 10 })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => UnreachableAttemptDto)
  attempts: UnreachableAttemptDto[];
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) stopId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) note?: string;
}

export class RiderWaitingTimerAttemptsDto {
  @ApiProperty({ type: [UnreachableAttemptDto], minItems: 1, maxItems: 10 })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => UnreachableAttemptDto)
  attempts: UnreachableAttemptDto[];
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) note?: string;
}

export class RiderWaitingTimerExpireDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) note?: string;
}

export class RiderRtoOtpResendDto {
  @ApiPropertyOptional({ enum: ['sms', 'whatsapp'], default: 'sms' })
  @IsOptional()
  @IsIn(['sms', 'whatsapp'])
  channel?: 'sms' | 'whatsapp';
}

// ---------------------------------------------------------------------------
// Subscriptions / earnings / safety / chat
// ---------------------------------------------------------------------------

export class RiderPlanPurchaseDto {
  @ApiPropertyOptional({ enum: ['razorpay', 'dev'], default: 'razorpay' })
  @IsOptional() @IsIn(['razorpay', 'dev']) gateway?: 'razorpay' | 'dev';
  @ApiPropertyOptional() @IsOptional() @IsBoolean() autoRenew?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) paymentReference?: string;
}

export class RiderSubscriptionCancelDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) reason?: string;
  @ApiPropertyOptional({ default: true, description: 'Keep plan active until period end.' })
  @IsOptional() @IsBoolean() atPeriodEnd?: boolean;
}

export class RiderSosDto {
  @ApiProperty({ type: GeoPointDto }) @ValidateNested() @Type(() => GeoPointDto) geo: GeoPointDto;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(5000) accuracyM?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) jobId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) note?: string;
}

export class RiderDeviceRegisterDto {
  @ApiProperty() @IsString() @Length(4, 120) deviceId: string;
  @ApiProperty({ enum: ['pwa', 'android', 'ios'] }) @IsIn(['pwa', 'android', 'ios']) platform: 'pwa' | 'android' | 'ios';
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(600) pushSubscription?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(60) appVersion?: string;
}

export class RiderChatMessageDto {
  @ApiProperty() @IsString() @Length(1, 1000) text: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) quickReply?: string;
  /** Server-assigned response metadata (ignored on request). */
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) messageId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(160) jobId?: string;
  @ApiPropertyOptional({ enum: ['rider', 'customer', 'support', 'system'] })
  @IsOptional()
  @IsIn(['rider', 'customer', 'support', 'system'])
  senderRole?: 'rider' | 'customer' | 'support' | 'system';
  @ApiPropertyOptional() @IsOptional() @IsDateString() createdAt?: string;
}

export class RiderCallSessionDto {
  @ApiPropertyOptional({ enum: ['pickup', 'drop', 'support'], default: 'pickup' })
  @IsOptional() @IsIn(['pickup', 'drop', 'support']) purpose?: 'pickup' | 'drop' | 'support';
}

export class RiderPlanDto {
  @ApiPropertyOptional() @IsOptional() @IsString() planId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() companyId?: string;
  @ApiProperty() @IsString() @Length(2, 40) code: string;
  @ApiProperty() @IsString() @Length(2, 80) name: string;
  @ApiProperty({ enum: [...RIDER_PLAN_DURATION_TYPES] }) @IsIn([...RIDER_PLAN_DURATION_TYPES]) durationType: RiderPlanDurationType;
  @ApiPropertyOptional({ description: 'Derived from durationType: daily=24, weekly=168, monthly=720 (D5).' })
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(8760) durationHours?: number;
  @ApiProperty() @Type(() => Number) @IsNumber() @Min(0) @Max(1000000) price: number;
  @ApiProperty() @Type(() => Number) @IsNumber() @Min(0) @Max(100) gstPct: number;
  @ApiPropertyOptional({ description: 'Derived GST amount in INR rupees (rounded to paise).' })
  @IsOptional() @Type(() => Number) @IsNumber() taxAmount?: number;
  @ApiPropertyOptional({ description: 'Derived total (price + GST) in INR rupees (rounded to paise).' })
  @IsOptional() @Type(() => Number) @IsNumber() totalPrice?: number;
  @ApiPropertyOptional({ enum: [...DELIVERY_VEHICLE_CLASSES], isArray: true })
  @IsOptional() @IsArray() vehicleClasses?: DeliveryVehicleClass[];
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @IsString({ each: true }) zoneIds?: string[];
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) jobQuotaFairUse?: number;
  @ApiPropertyOptional({ minimum: 0, maximum: 100 })
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(100) commissionRate?: number;
  @ApiPropertyOptional({ minimum: 0, maximum: 10 })
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(10) priorityDispatchWeight?: number;
  @ApiPropertyOptional({ default: false }) @IsOptional() @IsBoolean() autoRenewAllowed?: boolean;
  @ApiPropertyOptional({ default: 0 }) @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(720) gracePeriodHours?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) refundPolicy?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() activeFrom?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() activeTo?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() active?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsDateString() createdAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() updatedAt?: string;
}

export class RiderPenaltyAppealDto {
  @ApiProperty({ example: 'Pickup was delayed by customer; proof photos attached to job.' })
  @IsString() @Length(10, 500) reason: string;
  @ApiPropertyOptional({ type: [String], maxItems: 10 })
  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsString({ each: true }) evidenceRefs?: string[];
}

export { RIDER_PLAN_HOURS };
