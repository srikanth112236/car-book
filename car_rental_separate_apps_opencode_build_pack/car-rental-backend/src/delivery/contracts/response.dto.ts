import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  DELIVERY_VEHICLE_CLASSES,
  RIDER_DOCUMENT_TYPES,
  RIDER_VEHICLE_CLASSES,
} from './common.dto';
import type {
  DeliveryVehicleClass,
  RiderDocumentType,
  RiderVehicleClass,
} from './common.dto';
import { FRAUD_IDENTIFIER_TYPES } from '../fraud/fraud.rules';

// ---------------------------------------------------------------------------
// Rider auth / profile / onboarding responses
// ---------------------------------------------------------------------------

export class RiderOtpRequestResultDto {
  @ApiProperty() @IsString() requestId: string;
  @ApiProperty() @IsDateString() expiresAt: string;
  @ApiProperty({ enum: ['sms', 'whatsapp'] }) @IsIn(['sms', 'whatsapp']) channel: 'sms' | 'whatsapp';
  @ApiProperty() @Type(() => Number) @IsNumber() resendAfterSec: number;
}

export class RiderAuthSessionDto {
  @ApiProperty() @IsString() accessToken: string;
  @ApiProperty() @IsString() refreshToken: string;
  @ApiProperty() @Type(() => Number) @IsNumber() expiresIn: number;
  @ApiProperty() @IsString() riderId: string;
  @ApiProperty() @IsBoolean() isNewRider: boolean;
  @ApiProperty({ example: 'pending_kyc' }) @IsString() onboardingStatus: string;
}

export class RiderOnboardingSummaryDto {
  @ApiProperty() @IsBoolean() profileComplete: boolean;
  @ApiProperty() @IsBoolean() vehicleComplete: boolean;
  @ApiProperty() @IsBoolean() documentsComplete: boolean;
  @ApiProperty() @IsBoolean() kycComplete: boolean;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) completedSteps: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) totalSteps: number;
  @ApiPropertyOptional({ type: [String] })
  @IsOptional() @IsArray() @IsString({ each: true }) blockers?: string[];
}

export class RiderZoneOptionDto {
  @ApiProperty() @IsString() zoneId: string;
  @ApiProperty() @IsString() name: string;
  @ApiPropertyOptional() @IsOptional() @IsString() city?: string;
  @ApiPropertyOptional({ type: [String] })
  @IsOptional() @IsArray() @IsString({ each: true }) pincodes?: string[];
  @ApiPropertyOptional({ type: [String] })
  @IsOptional() @IsArray() @IsString({ each: true }) vehicleClasses?: string[];
}

export class RiderMeDto {
  @ApiProperty() @IsString() riderId: string;
  @ApiPropertyOptional() @IsOptional() @IsString() fullName?: string;
  @ApiProperty({ example: '98765**210' }) @IsString() phoneMasked: string;
  @ApiPropertyOptional() @IsOptional() @IsString() email?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() onboardingStatus?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() kycStatus?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() availabilityStatus?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() canGoOnline?: boolean;
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @IsString({ each: true }) blockingReasons?: string[];
  @ApiPropertyOptional() @IsOptional() @IsString() city?: string;
  @ApiPropertyOptional({ enum: ['en', 'hi', 'te', 'kn', 'ta'] })
  @IsOptional() @IsString() @IsIn(['en', 'hi', 'te', 'kn', 'ta']) preferredLanguage?: string;
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @IsString({ each: true }) zoneIds?: string[];
  @ApiPropertyOptional({ type: [RiderZoneOptionDto] })
  @IsOptional() @IsArray() @IsObject({ each: true }) availableZones?: RiderZoneOptionDto[];
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @IsString({ each: true }) vehicleClasses?: string[];
  @ApiPropertyOptional() @IsOptional() @IsString() emergencyContactName?: string;
  @ApiPropertyOptional({ example: '90******10' }) @IsOptional() @IsString() emergencyContactPhoneMasked?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() documentsVerified?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsDateString() documentsExpireAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() kycVerifiedAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() activeVehicleId?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() shiftSelfieVerified?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsDateString() shiftSelfieVerifiedAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() shiftSelfieExpiresAt?: string;
  /** Chunk 8.1 payout destination onboarding (masked only; raw details never returned). */
  @ApiPropertyOptional({ enum: ['bank', 'upi'] }) @IsOptional() @IsString() payoutMethod?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() payoutDestinationMasked?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() payoutDestinationOnboarded?: boolean;
  @ApiPropertyOptional({ type: RiderOnboardingSummaryDto })
  @IsOptional() @IsObject() onboarding?: RiderOnboardingSummaryDto;
}

export class RiderDocumentDto {
  @ApiProperty() @IsString() documentId: string;
  @ApiProperty({ enum: [...RIDER_DOCUMENT_TYPES] }) @IsIn([...RIDER_DOCUMENT_TYPES]) type: RiderDocumentType;
  @ApiProperty({ example: 'pending' }) @IsString() status: string;
  @ApiProperty({ description: 'Whether this document type is required for onboarding eligibility.' })
  @IsBoolean() required: boolean;
  @ApiPropertyOptional() @IsOptional() @IsDateString() expiresAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() numberMasked?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() rejectionReason?: string;
  @ApiPropertyOptional({ enum: ['valid', 'expiring_soon', 'expired', 'not_applicable'] })
  @IsOptional() @IsIn(['valid', 'expiring_soon', 'expired', 'not_applicable']) expiryState?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() daysUntilExpiry?: number;
  @ApiPropertyOptional() @IsOptional() @IsDateString() verifiedAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() uploadedAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() manualReview?: boolean;
  @ApiPropertyOptional({ description: 'KYC adapter that produced the result (e.g. manual-entry-kyc, dev-kyc, live provider).' })
  @IsOptional() @IsString() verificationProvider?: string;
}

export class RiderVehicleDto {
  @ApiProperty() @IsString() vehicleId: string;
  @ApiProperty({ enum: [...RIDER_VEHICLE_CLASSES] }) @IsIn([...RIDER_VEHICLE_CLASSES]) vehicleClass: RiderVehicleClass;
  @ApiProperty() @IsString() registrationNumber: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() @Min(1) @Max(3000) capacityKg?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() capacityCbm?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(20) seats?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isAC?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() documentsVerified?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsDateString() documentsExpireAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() verifiedAt?: string;
  @ApiProperty({ example: 'active' }) @IsString() status: string;
}

export class RiderAvailabilityStateDto {
  @ApiProperty({ enum: ['ONLINE', 'BUSY', 'IDLE', 'OFFLINE', 'PAUSED'] }) @IsString() status: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() since?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() heartbeatAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() acceptingJobs?: boolean;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() version?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() stale?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsDateString() offlineAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() pausedAt?: string;
}

export class RiderLocationAckDto {
  @ApiProperty() @IsBoolean() accepted: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() stale?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() reasonCode?: string;
  @ApiProperty() @Type(() => Number) @IsNumber() nextPingAfterSec: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() seq?: number;
}

export class RiderSelfieResultDto {
  @ApiProperty() @IsBoolean() verified: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() reasonCode?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() challengeNonce?: string;
}

// ---------------------------------------------------------------------------
// Rider offers / jobs
// ---------------------------------------------------------------------------

export class RiderOfferDto {
  @ApiProperty() @IsString() offerId: string;
  @ApiProperty() @IsString() jobId: string;
  @ApiProperty() @IsString() pickupArea: string;
  @ApiProperty() @IsString() dropArea: string;
  @ApiProperty() @Type(() => Number) @IsNumber() distanceKm: number;
  @ApiProperty() @Type(() => Number) @IsNumber() fare: number;
  @ApiProperty() @Type(() => Number) @IsNumber() earnings: number;
  @ApiProperty() @Type(() => Number) @IsNumber() weightKg: number;
  @ApiProperty() @IsString() itemType: string;
  @ApiProperty({ enum: ['prepaid', 'cod'] }) @IsIn(['prepaid', 'cod']) paymentMode: string;
  @ApiProperty() @IsDateString() expiresAt: string;
  @ApiPropertyOptional() @IsOptional() @IsString() vehicleClass?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() durationMin?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() roadDistanceApproximate?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() pickupZoneId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() dropZoneId?: string;
}

export class RiderOfferAcceptResultDto {
  @ApiProperty() @IsString() assignmentId: string;
  @ApiProperty() @IsString() jobId: string;
  @ApiProperty() @IsString() leaseToken: string;
  @ApiProperty() @IsDateString() leaseExpiresAt: string;
  @ApiProperty() @IsString() status: string;
  @ApiProperty() @IsString() pickupOtpHint: string;
}

export class RiderJobActionAckDto {
  @ApiProperty() @IsBoolean() ok: boolean;
  @ApiProperty() @IsString() jobId: string;
  @ApiProperty() @IsString() status: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() otpRequired?: boolean;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() etaSec?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) message?: string;
}

export class RiderJobDetailDto {
  @ApiProperty() @IsString() jobId: string;
  @ApiProperty() @IsString() jobNumber: string;
  @ApiProperty() @IsString() status: string;
  @ApiPropertyOptional() @IsOptional() @IsString() assignmentId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() leaseToken?: string;
  @ApiProperty({ enum: [...DELIVERY_VEHICLE_CLASSES] }) @IsIn([...DELIVERY_VEHICLE_CLASSES]) vehicleClass: DeliveryVehicleClass;
  @ApiProperty() @Type(() => Number) @IsNumber() distanceKm: number;
  @ApiPropertyOptional() @IsOptional() @IsString() pickupAddress?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() dropAddress?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() pickupOtpHint?: string;
  @ApiPropertyOptional() @Type(() => Number) @IsOptional() @IsNumber() earnings?: number;
  @ApiPropertyOptional() @IsOptional() @IsDateString() scheduledAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() itemCategory?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() weightKg?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() paymentMode?: string;
  @ApiPropertyOptional({ enum: ['pending', 'collected', 'remitted'] }) @IsOptional() @IsString() codCollectionStatus?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() pickupLat?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() pickupLng?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() dropLat?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() dropLng?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() pickupContactName?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() pickupContactPhone?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() dropContactName?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() dropContactPhone?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() itemDescription?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() fragile?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() coldChain?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() loadingHelp?: boolean;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() declaredValue?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() insuranceActive?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() insuranceDisclosure?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() total?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() paymentDisclosure?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() leaseExpiresAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() assignmentStatus?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() pickupOtpRequired?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() dropOtpRequired?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsDateString() pickupVerifiedAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() dropVerifiedAt?: string;
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @IsString({ each: true })
  pickupPhotos?: string[];
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @IsString({ each: true })
  dropPhotos?: string[];
  @ApiPropertyOptional({ type: Object, description: 'P2.2 combined Ride + Parcel summary (sequential stops/policy)' })
  @IsOptional() @IsObject() combined?: Record<string, any>;
}

export class RiderJobHistoryItemDto {
  @ApiProperty() @IsString() jobId: string;
  @ApiProperty() @IsString() status: string;
  @ApiPropertyOptional() @IsOptional() @IsString() packageSize?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() payoutPaise?: number;
  @ApiPropertyOptional() @IsOptional() @IsDateString() completedAt?: string;
}

export class RiderDocumentFileUploadDto {
  @ApiProperty() @IsString() fileReference: string;
  @ApiProperty() @IsString() fileName: string;
  @ApiProperty() @IsString() mimeType: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) sizeBytes: number;
}

export class RiderChatThreadDto {
  @ApiProperty({ type: [Object] }) @IsArray() messages: Array<Record<string, unknown>>;
  @ApiPropertyOptional() @IsOptional() @IsString() nextCursor?: string;
}

export class RiderCallSessionResultDto {
  @ApiProperty() @IsString() callSessionId: string;
  @ApiProperty() @IsString() maskedNumber: string;
  @ApiProperty() @IsDateString() expiresAt: string;
  @ApiPropertyOptional({ enum: ['pickup', 'drop', 'support'] })
  @IsOptional()
  @IsIn(['pickup', 'drop', 'support'])
  purpose?: 'pickup' | 'drop' | 'support';
  @ApiPropertyOptional() @IsOptional() @IsString() provider?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() devMode?: boolean;
}

// ---------------------------------------------------------------------------
// Rider notifications / subscriptions / earnings
// ---------------------------------------------------------------------------

export class RiderNotificationDto {
  @ApiProperty() @IsString() notificationId: string;
  @ApiProperty() @IsString() type: string;
  @ApiProperty() @IsString() title: string;
  @ApiPropertyOptional() @IsOptional() @IsString() body?: string;
  @ApiProperty() @IsDateString() createdAt: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() eventSeq?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() read?: boolean;
}

export class RiderSubscriptionDto {
  @ApiProperty() @IsString() subscriptionId: string;
  @ApiProperty() @IsString() planCode: string;
  @ApiProperty({ enum: ['scheduled', 'active', 'renewal_due', 'grace', 'past_due', 'expired', 'cancelled_at_period_end', 'admin_suspended'] })
  @IsString() status: string;
  @ApiProperty() @IsDateString() startsAt: string;
  @ApiProperty() @IsDateString() endsAt: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() graceEndsAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() autoRenew?: boolean;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() jobsUsed?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() jobQuota?: number;
  @ApiPropertyOptional({ description: 'Remaining fair-use jobs before new offers are blocked (finite quota only)' })
  @IsOptional() @Type(() => Number) @IsNumber() fairUseRemaining?: number;
  @ApiPropertyOptional({ description: 'True when jobsUsed >= jobQuota (new offers blocked)' })
  @IsOptional() @IsBoolean() fairUseExhausted?: boolean;
  @ApiPropertyOptional({ description: 'True when jobsUsed > jobQuota' })
  @IsOptional() @IsBoolean() fairUseOverLimit?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() planId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() planName?: string;
  @ApiPropertyOptional({ enum: ['daily', 'weekly', 'monthly'] }) @IsOptional() @IsString() durationType?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() durationHours?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() price?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() gstPct?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() taxAmount?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() totalAmount?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() paymentStatus?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() paymentOrderId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() provider?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() gateway?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() paymentReference?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() devMode?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() live?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() disclosure?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() renewalCount?: number;
  @ApiPropertyOptional() @IsOptional() @IsDateString() activatedAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() lastPaymentAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() cancelAtPeriodEnd?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsDateString() cancelledAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() cancelReason?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() failureReason?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() invoiceId?: string;
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @IsString({ each: true }) vehicleClasses?: string[];
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @IsString({ each: true }) zoneIds?: string[];
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() commissionRate?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() priorityDispatchWeight?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() autoRenewAllowed?: boolean;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() gracePeriodHours?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() refundPolicy?: string;
}

export class RiderInvoiceDto {
  @ApiProperty() @IsString() invoiceId: string;
  @ApiProperty() @IsString() invoiceNumber: string;
  @ApiProperty() @Type(() => Number) @IsNumber() amount: number;
  @ApiProperty() @Type(() => Number) @IsNumber() tax: number;
  @ApiProperty({ example: 'paid' }) @IsString() status: string;
  @ApiProperty() @IsDateString() issuedAt: string;
  @ApiPropertyOptional() @IsOptional() @IsString() subscriptionId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() planCode?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() planName?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() currency?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() baseAmount?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() totalAmount?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() gateway?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() providerOrderId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() paymentReference?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() periodStart?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() periodEnd?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() paidAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() failureReason?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() kind?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() devMode?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() live?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() disclosure?: string;
}

export class RiderEarningsSummaryDto {
  @ApiProperty() @Type(() => Number) @IsNumber() today: number;
  @ApiProperty() @Type(() => Number) @IsNumber() week: number;
  @ApiProperty() @Type(() => Number) @IsNumber() month: number;
  @ApiProperty() @Type(() => Number) @IsNumber() completedJobs: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() rating?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() acceptanceRate?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() completionRate?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() planStatus?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() nextRenewalAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() currency?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() availableBalance?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() lifetimeEarnings?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() lifetimePenalties?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() totalPaidOut?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() planCode?: string;
}

export class RiderLedgerEntryDto {
  @ApiProperty() @IsString() entryId: string;
  @ApiProperty() @IsString() type: string;
  @ApiProperty() @Type(() => Number) @IsNumber() amount: number;
  @ApiProperty() @Type(() => Number) @IsNumber() balanceAfter: number;
  @ApiPropertyOptional() @IsOptional() @IsString() jobId?: string;
  @ApiProperty() @IsDateString() createdAt: string;
  @ApiPropertyOptional() @IsOptional() @IsString() direction?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() currency?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() referenceType?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() referenceId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() penaltyId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() payoutId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() reversalOfEntryId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() description?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() createdBy?: string;
  @ApiPropertyOptional({ type: Object }) @IsOptional() @IsObject() snapshot?: Record<string, any>;
}

export class RiderMilestoneDto {
  @ApiProperty() @IsString() id: string;
  @ApiProperty({ enum: ['lifetime', 'weekly', 'quality'] }) @IsString() category: string;
  @ApiProperty() @IsString() title: string;
  @ApiProperty() @IsString() description: string;
  @ApiProperty({ enum: ['completed_jobs', 'weekly_jobs', 'rating'] }) @IsString() metric: string;
  @ApiProperty() @IsString() unit: string;
  @ApiProperty() @Type(() => Number) @IsNumber() current: number;
  @ApiProperty() @Type(() => Number) @IsNumber() target: number;
  @ApiProperty({ description: 'Completion percentage 0-100 (clamped).' }) @Type(() => Number) @IsNumber() progressPct: number;
  @ApiProperty() @IsBoolean() achieved: boolean;
  @ApiProperty() @IsString() badge: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() currentRating?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() ratingCount?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() ratingsRequired?: number;
}

export class RiderMilestonesSummaryDto {
  @ApiProperty() @Type(() => Number) @IsNumber() total: number;
  @ApiProperty() @Type(() => Number) @IsNumber() achieved: number;
  @ApiProperty() @Type(() => Number) @IsNumber() completedJobs: number;
  @ApiProperty() @Type(() => Number) @IsNumber() weeklyJobs: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() rating?: number;
  @ApiProperty() @Type(() => Number) @IsNumber() ratingCount: number;
  @ApiPropertyOptional() @IsOptional() @IsString() nextMilestoneId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() nextMilestoneTitle?: string;
}

export class RiderMilestonesDto {
  @ApiProperty() @IsDateString() generatedAt: string;
  @ApiProperty({ example: 'Asia/Kolkata' }) @IsString() timezone: string;
  @ApiProperty({ type: RiderMilestonesSummaryDto }) summary: RiderMilestonesSummaryDto;
  @ApiProperty({ type: [RiderMilestoneDto] }) milestones: RiderMilestoneDto[];
}

export class RiderPayoutDto {
  @ApiProperty() @IsString() payoutId: string;
  @ApiProperty() @Type(() => Number) @IsNumber() amount: number;
  @ApiProperty() @IsString() status: string;
  @ApiProperty() @IsDateString() createdAt: string;
  @ApiPropertyOptional() @IsOptional() @IsString() reference?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() batchId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() method?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() periodFrom?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() periodTo?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() provider?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() devMode?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() disclosure?: string;
}

// ---------------------------------------------------------------------------
// Admin delivery / rider responses
// ---------------------------------------------------------------------------

export class ServiceZoneDto {
  @ApiProperty() @IsString() zoneId: string;
  @ApiProperty() @IsString() name: string;
  @ApiProperty() @IsString() city: string;
  @ApiProperty({ type: [String] }) @IsArray() @IsString({ each: true }) pincodes: string[];
  @ApiProperty() @Type(() => Number) @IsNumber() maxRoadKm: number;
  @ApiProperty({ enum: [...DELIVERY_VEHICLE_CLASSES], isArray: true })
  @IsArray() @IsIn([...DELIVERY_VEHICLE_CLASSES], { each: true }) vehicleClasses: DeliveryVehicleClass[];
  @ApiProperty() @IsBoolean() active: boolean;
  @ApiProperty() @IsBoolean() allowApproximateDistance: boolean;
}

export class DeliveryPricingRuleDto {
  @ApiProperty() @IsString() ruleId: string;
  @ApiProperty() @IsString() zoneId: string;
  @ApiProperty({ enum: [...DELIVERY_VEHICLE_CLASSES] }) @IsIn([...DELIVERY_VEHICLE_CLASSES]) vehicleClass: DeliveryVehicleClass;
  @ApiProperty() @Type(() => Number) @IsNumber() baseFare: number;
  @ApiProperty() @Type(() => Number) @IsNumber() perKm: number;
  @ApiProperty() @Type(() => Number) @IsNumber() waitingFeePerMin: number;
  @ApiProperty() @Type(() => Number) @IsNumber() taxPct: number;
  @ApiProperty() @IsBoolean() active: boolean;
}

export class DeliverySlotDto {
  @ApiProperty() @IsString() slotId: string;
  @ApiProperty() @IsString() zoneId: string;
  @ApiProperty() @IsString() date: string;
  @ApiProperty() @IsString() startTime: string;
  @ApiProperty() @IsString() endTime: string;
  @ApiProperty() @Type(() => Number) @IsNumber() capacity: number;
  @ApiProperty() @Type(() => Number) @IsNumber() booked: number;
}

export class DeliveryJobSummaryDto {
  @ApiProperty() @IsString() jobId: string;
  @ApiProperty() @IsString() jobNumber: string;
  @ApiProperty() @IsString() status: string;
  @ApiProperty({ enum: [...DELIVERY_VEHICLE_CLASSES] }) @IsIn([...DELIVERY_VEHICLE_CLASSES]) vehicleClass: DeliveryVehicleClass;
  @ApiProperty() @Type(() => Number) @IsNumber() total: number;
  @ApiPropertyOptional() @IsOptional() @IsString() riderId?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() createdAt?: string;
}

export class DeliveryJobDetailDto {
  @ApiProperty() @IsString() jobId: string;
  @ApiProperty() @IsString() jobNumber: string;
  @ApiProperty() @IsString() status: string;
  @ApiProperty() @Type(() => Number) @IsNumber() version: number;
  @ApiProperty({ enum: [...DELIVERY_VEHICLE_CLASSES] }) @IsIn([...DELIVERY_VEHICLE_CLASSES]) vehicleClass: DeliveryVehicleClass;
  @ApiPropertyOptional() @IsOptional() @IsString() riderId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() assignmentId?: string;
  @ApiProperty({ type: [Object] }) @IsArray() timeline: Array<Record<string, unknown>>;
  @ApiPropertyOptional({ type: [Object] }) @IsOptional() @IsArray() offers?: Array<Record<string, unknown>>;
  @ApiPropertyOptional({ type: [Object] }) @IsOptional() @IsArray() proof?: Array<Record<string, unknown>>;
}

export class DeliveryCandidateListDto {
  @ApiProperty() @IsString() jobId: string;
  @ApiProperty() @IsString() companyId: string;
  @ApiProperty() @Type(() => Number) @IsNumber() wave: number;
  @ApiProperty() @Type(() => Number) @IsNumber() radiusKm: number;
  @ApiProperty() @Type(() => Number) @IsNumber() maxEtaMin: number;
  @ApiProperty() @Type(() => Number) @IsNumber() generatedAt: number;
  @ApiProperty({ type: [Object] }) @IsArray() eligible: Array<Record<string, unknown>>;
  @ApiProperty({ type: [Object] }) @IsArray() waveFiltered: Array<Record<string, unknown>>;
  @ApiProperty({ type: [Object] }) @IsArray() excluded: Array<Record<string, unknown>>;
  @ApiProperty({ type: [Object] }) @IsArray() priorOffers: Array<Record<string, unknown>>;
  @ApiProperty({ type: [String] }) @IsArray() manuallyExcluded: string[];
}

export class DeliveryRedispatchResultDto {
  @ApiProperty() @IsString() jobId: string;
  @ApiProperty() @IsString() status: string;
  @ApiProperty() @IsString() reason: string;
  @ApiProperty() @IsBoolean() resetWave: boolean;
  @ApiProperty() @IsBoolean() cancelOpenOffers: boolean;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() wave?: number | null;
  @ApiProperty() @IsBoolean() exhausted: boolean;
  @ApiProperty({ type: [Object] }) @IsArray() dispatchedOffers: Array<Record<string, unknown>>;
  @ApiProperty({ type: [Object] }) @IsArray() activeOffers: Array<Record<string, unknown>>;
  @ApiProperty({ type: [Object] }) @IsArray() expiredOffers: Array<Record<string, unknown>>;
  @ApiProperty({ type: [Object] }) @IsArray() cancelledOffers: Array<Record<string, unknown>>;
  @ApiProperty({ type: [Object] }) @IsArray() alreadyOffered: Array<Record<string, unknown>>;
  @ApiProperty({ type: [Object] }) @IsArray() adminExcluded: Array<Record<string, unknown>>;
  @ApiProperty({ type: [Object] }) @IsArray() excluded: Array<Record<string, unknown>>;
  @ApiProperty({ type: [Object] }) @IsArray() backhaulExcluded: Array<Record<string, unknown>>;
  @ApiPropertyOptional({ type: Object }) @IsOptional() policy?: Record<string, unknown>;
}

export class DeliveryOpsLiveDto {
  @ApiProperty({ type: [Object] }) @IsArray() onlineRiders: Array<Record<string, unknown>>;
  @ApiProperty({ type: [Object] }) @IsArray() pendingJobs: Array<Record<string, unknown>>;
  @ApiProperty({ type: [Object] }) @IsArray() staleGpsAlerts: Array<Record<string, unknown>>;
  @ApiProperty({ type: [Object], description: 'Zone demand heatmap: pending jobs, SLA breaches, rider counts and bbox/centroid' })
  @IsArray()
  zoneHeatmap: Array<Record<string, unknown>>;
  @ApiProperty({ type: Object, description: 'Aggregate counts for the live board header' })
  @IsObject()
  summary: Record<string, unknown>;
  @ApiProperty({ type: Object, description: 'Effective freshness/SLA thresholds used for this projection' })
  @IsObject()
  thresholds: Record<string, unknown>;
  @ApiProperty() @Type(() => Number) @IsNumber() generatedAt: number;
}

export class DeliveryDisputeViewDto {
  @ApiProperty() @IsString() disputeId: string;
  @ApiProperty() @IsString() jobId: string;
  @ApiPropertyOptional() @IsOptional() @IsString() companyId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() jobNumber?: string;
  @ApiProperty() @IsString() reason: string;
  @ApiProperty() @IsString() status: string;
  @ApiPropertyOptional() @IsOptional() @IsString() description?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() openedByRole?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() openedByActorId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() openedAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() resolution?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() reviewNote?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() resolvedBy?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() resolvedAt?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() refundAmount?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() reserveAmount?: number;
  @ApiPropertyOptional({ type: Object }) @IsOptional() resolutionQuote?: Record<string, unknown>;
  @ApiPropertyOptional() @IsOptional() @IsString() penaltyId?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() slaDeadline?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() slaHours?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() slaBreached?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsDateString() slaBreachedAt?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() slaRemainingMs?: number;
  @ApiPropertyOptional({ type: [Object] }) @IsOptional() @IsArray() evidence?: Array<Record<string, unknown>>;
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @IsString({ each: true }) evidenceRefs?: string[];
  @ApiPropertyOptional({ type: [Object] }) @IsOptional() @IsArray() timeline?: Array<Record<string, unknown>>;
  @ApiPropertyOptional() @IsOptional() @IsString() jobStatusBefore?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() jobStatusAfter?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() createdAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() updatedAt?: string;
}

export class DisputeEvidenceDto {
  @ApiProperty() @IsString() evidenceId: string;
  @ApiPropertyOptional() @IsOptional() @IsString() disputeId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() jobId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() sourceRole?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() kind?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() ref?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() fileName?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() mimeType?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() sizeBytes?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() fileRef?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() url?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() imageHash?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() uploadedBy?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() note?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() capturedAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() uploadedAt?: string;
}

export class RtoCaseDto {
  @ApiProperty() @IsString() rtoId: string;
  @ApiProperty() @IsString() jobId: string;
  @ApiPropertyOptional() @IsOptional() @IsString() companyId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() stopId?: string;
  @ApiProperty() @IsString() status: string;
  @ApiProperty() @IsString() reason: string;
  @ApiPropertyOptional({ enum: ['pickup', 'drop'] }) @IsOptional() @IsString() stage?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() timerStartedAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() timerDeadlineAt?: string;
  @ApiPropertyOptional({ type: [Object] }) @IsOptional() @IsArray() attempts?: Array<Record<string, unknown>>;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() returnFare?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() noShowFee?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() waitingFee?: number;
  @ApiPropertyOptional({ type: Object }) @IsOptional() waiver?: Record<string, unknown>;
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @IsString({ each: true }) proofRefs?: string[];
  @ApiPropertyOptional({ type: Object }) @IsOptional() feeBreakdown?: Record<string, unknown>;
  @ApiPropertyOptional({ type: Object }) @IsOptional() refundQuote?: Record<string, unknown>;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() returnOtpRequired?: boolean;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() returnOtpAttempts?: number;
  @ApiPropertyOptional() @IsOptional() @IsDateString() returnOtpExpiresAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() returnOtpSentAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() returnOtpConsumedAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() returnOtpChannel?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() notes?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() resolvedAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() completedAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() overriddenBy?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() overrideReason?: string;
  @ApiPropertyOptional({ type: [Object] }) @IsOptional() @IsArray() timeline?: Array<Record<string, unknown>>;
  @ApiPropertyOptional() @IsOptional() @IsDateString() createdAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() updatedAt?: string;
}

export class RtoActionAckDto {
  @ApiProperty() @IsString() jobId: string;
  @ApiPropertyOptional() @IsOptional() @IsString() companyId?: string;
  @ApiProperty() @IsString() status: string;
  @ApiPropertyOptional() @IsOptional() @IsString() event?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() action?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() auditAction?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() rtoId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() rtoStatus?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() stage?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() reason?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() timerMinutes?: number;
  @ApiPropertyOptional() @IsOptional() @IsDateString() startedAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() deadlineAt?: string;
  @ApiPropertyOptional({ type: [Object] }) @IsOptional() @IsArray() attempts?: Array<Record<string, unknown>>;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() returnOtpRequired?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsDateString() returnOtpExpiresAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() returnOtpSent?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() returnOtpChannel?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() attemptsReset?: boolean;
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @IsString({ each: true }) proofRefs?: string[];
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() returnFare?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() noShowFee?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() waitingFee?: number;
  @ApiPropertyOptional({ type: Object }) @IsOptional() fee?: Record<string, unknown>;
  @ApiPropertyOptional({ type: Object }) @IsOptional() waiver?: Record<string, unknown>;
  @ApiPropertyOptional({ type: Object }) @IsOptional() feeOverride?: Record<string, unknown>;
  @ApiPropertyOptional({ type: Object }) @IsOptional() feeBreakdown?: Record<string, unknown>;
  @ApiPropertyOptional({ type: Object }) @IsOptional() refundQuote?: Record<string, unknown>;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() customerCancellationFee?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() fullRefundEligible?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() adminId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() beforeStatus?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() afterStatus?: string;
}

export class CodCollectionDto {
  @ApiProperty() @IsString() collectionId: string;
  @ApiProperty() @IsString() companyId: string;
  @ApiPropertyOptional() @IsOptional() @IsString() branchId?: string;
  @ApiProperty() @IsString() jobId: string;
  @ApiPropertyOptional() @IsOptional() @IsString() jobNumber?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() riderId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() customerId?: string;
  @ApiProperty({ enum: ['INR'], default: 'INR' }) @IsString() currency: string;
  @ApiProperty() @Type(() => Number) @IsNumber() amountDue: number;
  @ApiProperty() @Type(() => Number) @IsNumber() amountCollected: number;
  @ApiProperty({ description: 'amountCollected - amountDue (negative = short collection)' })
  @Type(() => Number) @IsNumber() variance: number;
  @ApiProperty() @IsBoolean() mismatch: boolean;
  @ApiProperty({ enum: ['pending', 'collected', 'remitted'] }) @IsString() status: string;
  @ApiPropertyOptional({ enum: ['cash', 'upi_qr'] }) @IsOptional() @IsString() method?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() upiRef?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() qrId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() upiUri?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() qrProvider?: string;
  @ApiPropertyOptional({ description: 'Verification provider for upi_qr collections' })
  @IsOptional() @IsString() upiProvider?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() qrExpiresAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() paymentVerified?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() devMode?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() live?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() disclosure?: string;
  @ApiProperty() @IsBoolean() otpVerified: boolean;
  @ApiPropertyOptional() @IsOptional() @IsDateString() otpConfirmedAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() collectedAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() collectedBy?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() remittedAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() remittanceId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() remittanceRef?: string;
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @IsString({ each: true })
  riskFlags?: string[];
  @ApiPropertyOptional() @IsOptional() @IsDateString() createdAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() updatedAt?: string;
}

export class CodUpiQrDto {
  @ApiProperty() @IsString() qrId: string;
  @ApiProperty() @IsString() jobId: string;
  @ApiProperty() @Type(() => Number) @IsNumber() amountDue: number;
  @ApiProperty() @Type(() => Number) @IsNumber() amountPaise: number;
  @ApiProperty({ enum: ['INR'] }) @IsString() currency: string;
  @ApiProperty() @IsString() upiUri: string;
  @ApiProperty() @IsString() qrPayload: string;
  @ApiProperty() @IsString() provider: string;
  @ApiProperty() @IsDateString() expiresAt: string;
  @ApiProperty() @IsBoolean() devMode: boolean;
  @ApiProperty() @IsBoolean() live: boolean;
  @ApiProperty() @IsString() disclosure: string;
  @ApiProperty({ enum: ['active'] }) @IsString() status: string;
}

export class CodRemittanceDto {
  @ApiProperty() @IsString() remittanceId: string;
  @ApiProperty() @IsString() riderId: string;
  @ApiProperty() @Type(() => Number) @IsNumber() amount: number;
  @ApiProperty() @IsString() remittanceRef: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() remittedAt?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() expectedAmount?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() variance?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() collectionCount?: number;
  @ApiPropertyOptional({ enum: ['matched', 'variance'] }) @IsOptional() @IsString() status?: string;
  @ApiPropertyOptional({ enum: ['cash', 'upi', 'bank'] }) @IsOptional() @IsString() method?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() periodFrom?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() periodTo?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() currency?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() recordedAt?: string;
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @IsString({ each: true })
  collectionIds?: string[];
}

export class CodVarianceReportDto {
  @ApiProperty() @IsDateString() generatedAt: string;
  @ApiProperty() @IsString() companyId: string;
  @ApiProperty() @IsString() currency: string;
  @ApiProperty({ type: Object }) @IsObject() totals: Record<string, any>;
  @ApiProperty({ type: [Object] }) @IsArray() riders: Array<Record<string, any>>;
  @ApiProperty({ type: [Object] }) @IsArray() collections: Array<Record<string, any>>;
  @ApiProperty({ type: [Object] }) @IsArray() remittances: Array<Record<string, any>>;
}

export class AdminRiderSummaryDto {
  @ApiProperty() @IsString() riderId: string;
  @ApiPropertyOptional() @IsOptional() @IsString() fullName?: string;
  @ApiProperty() @IsString() phoneMasked: string;
  @ApiProperty() @IsString() status: string;
  @ApiPropertyOptional() @IsOptional() @IsString() onboardingStatus?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() kycStatus?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() subscriptionStatus?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() rating?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() availabilityStatus?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() suspended?: boolean;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() completedJobs?: number;
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @IsString({ each: true }) zoneIds?: string[];
  @ApiPropertyOptional() @IsOptional() @IsDateString() createdAt?: string;
}

export class AdminRiderDetailDto {
  @ApiProperty() @IsString() riderId: string;
  @ApiPropertyOptional() @IsOptional() @IsString() fullName?: string;
  @ApiProperty() @IsString() phoneMasked: string;
  @ApiProperty() @IsString() status: string;
  @ApiPropertyOptional() @IsOptional() @IsString() onboardingStatus?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() kycStatus?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() kycVerifiedAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() kycRejectionReason?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() kycReviewNote?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() kycReviewedAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() kycReviewedBy?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() email?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() city?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() suspended?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsDateString() suspendedAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() suspendedUntil?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() suspensionReason?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() supportBlocked?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsDateString() cooldownUntil?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() penaltyHoldUntil?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() activeVehicleId?: string;
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @IsString({ each: true }) vehicleClasses?: string[];
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @IsString({ each: true }) zoneIds?: string[];
  @ApiPropertyOptional() @IsOptional() @IsString() subscriptionStatus?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() subscriptionPlanCode?: string;
  @ApiPropertyOptional({ type: [Object] }) @IsOptional() @IsArray() documents?: Array<Record<string, unknown>>;
  @ApiPropertyOptional({ type: [Object] }) @IsOptional() @IsArray() vehicles?: Array<Record<string, unknown>>;
  @ApiPropertyOptional({ type: [Object] }) @IsOptional() @IsArray() subscriptions?: Array<Record<string, unknown>>;
  @ApiPropertyOptional({ type: [Object] }) @IsOptional() @IsArray() devices?: Array<Record<string, unknown>>;
  @ApiPropertyOptional({ type: [Object] }) @IsOptional() @IsArray() penalties?: Array<Record<string, unknown>>;
  @ApiPropertyOptional({ type: Object }) @IsOptional() @IsObject() performance?: Record<string, unknown>;
  @ApiPropertyOptional({ type: Object }) @IsOptional() @IsObject() finance?: Record<string, unknown>;
  @ApiPropertyOptional({ type: Object }) @IsOptional() @IsObject() availability?: Record<string, unknown>;
  @ApiPropertyOptional() @IsOptional() @IsDateString() createdAt?: string;
}

export class RiderPenaltyDto {
  @ApiProperty() @IsString() penaltyId: string;
  @ApiProperty() @IsString() riderId: string;
  @ApiProperty() @IsString() type: string;
  @ApiProperty() @Type(() => Number) @IsNumber() amount: number;
  @ApiProperty() @IsString() status: string;
  @ApiPropertyOptional() @IsOptional() @IsString() reason?: string;
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @IsString({ each: true }) evidenceRefs?: string[];
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() cooldownMinutes?: number;
  @ApiPropertyOptional() @IsOptional() @IsDateString() cooldownUntil?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() appealReason?: string;
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @IsString({ each: true }) appealEvidenceRefs?: string[];
  @ApiPropertyOptional() @IsOptional() @IsDateString() appealSubmittedAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() appealResolvedAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() appealResolvedBy?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() appealResolutionNote?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() ledgerEntryId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() reversalEntryId?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() createdAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() updatedAt?: string;
}

export class RiderPayoutBatchDto {
  @ApiProperty() @IsString() batchId: string;
  @ApiProperty() @IsString() status: string;
  @ApiProperty() @Type(() => Number) @IsNumber() totalAmount: number;
  @ApiProperty() @Type(() => Number) @IsNumber() riderCount: number;
  @ApiPropertyOptional() @IsOptional() @IsString() payoutId?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() periodFrom?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() periodTo?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() method?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() providerReference?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() provider?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() devMode?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() live?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() disclosure?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() notes?: string;
  @ApiPropertyOptional({ type: [Object] }) @IsOptional() @IsArray() items?: Array<Record<string, unknown>>;
  @ApiPropertyOptional() @IsOptional() @IsDateString() createdAt?: string;
}

export class RiderPayoutCsvDto {
  @ApiProperty() @IsString() batchId: string;
  @ApiProperty() @IsString() filename: string;
  @ApiProperty() @IsString() contentType: string;
  @ApiProperty() @Type(() => Number) @IsNumber() rowCount: number;
  @ApiProperty() @IsString() csv: string;
  @ApiProperty() @IsDateString() generatedAt: string;
}

export class RiderPayoutReconciliationDto {
  @ApiProperty() @IsString() batchId: string;
  @ApiProperty() @IsString() payoutId: string;
  @ApiProperty() @IsString() status: string;
  @ApiProperty() @IsDateString() periodFrom: string;
  @ApiProperty() @IsDateString() periodTo: string;
  @ApiProperty() @Type(() => Number) @IsNumber() totalAmount: number;
  @ApiProperty() @Type(() => Number) @IsNumber() riderCount: number;
  @ApiProperty() @Type(() => Number) @IsNumber() ledgerEntryCount: number;
  @ApiProperty() @Type(() => Number) @IsNumber() matchedCount: number;
  @ApiProperty() @Type(() => Number) @IsNumber() mismatchCount: number;
  @ApiProperty({ type: [String] }) @IsArray() @IsString({ each: true }) mismatches: string[];
  @ApiProperty() @IsBoolean() balanced: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() providerReference?: string;
  @ApiProperty() @IsDateString() generatedAt: string;
}

export class ProofMediaDto {
  @ApiProperty() @IsString() mediaId: string;
  @ApiProperty() @IsString() jobId: string;
  @ApiProperty({ enum: ['pickup', 'drop', 'rto'] }) @IsString() stage: string;
  @ApiProperty({ enum: ['photo', 'signature'] }) @IsString() kind: string;
  @ApiProperty() @IsString() mimeType: string;
  @ApiProperty() @Type(() => Number) @IsNumber() sizeBytes: number;
  @ApiProperty() @IsString() fileName: string;
  @ApiProperty() @IsString() fileRef: string;
  @ApiPropertyOptional() @IsOptional() @IsString() url?: string;
  @ApiProperty() @IsString() imageHash: string;
  @ApiProperty() @IsString() proofHash: string;
  @ApiProperty({ type: Object }) @IsObject() watermark: Record<string, any>;
  @ApiPropertyOptional({ type: Object }) @IsOptional() @IsObject() geo?: Record<string, any>;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() accuracyM?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() deviceId?: string;
  @ApiProperty() @IsDateString() capturedAt: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() clientCapturedAt?: string;
  @ApiProperty() @IsDateString() uploadedAt: string;
  @ApiProperty() @IsString() uploadedBy: string;
  @ApiPropertyOptional() @IsOptional() @IsString() linkedProofId?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() linkedAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() auditAction?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() storageProvider?: string;
}

export class ProofMediaCleanupResultDto {
  @ApiProperty() @Type(() => Number) @IsNumber() scanned: number;
  @ApiProperty() @Type(() => Number) @IsNumber() deleted: number;
  @ApiProperty() @Type(() => Number) @IsNumber() filesDeleted: number;
  @ApiProperty() @Type(() => Number) @IsNumber() failed: number;
  @ApiProperty() @IsDateString() generatedAt: string;
}

export class WebhookAckDto {
  @ApiProperty() @IsBoolean() received: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() eventId?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() duplicate?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() handled?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() subscriptionStatus?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() reason?: string;
  /** Chunk 8.1: booking payment capture/failure webhook acknowledgement. */
  @ApiPropertyOptional() @IsOptional() @IsString() paymentStatus?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() intentId?: string;
  /** Chunk 8.2: KYC provider result webhook acknowledgement. */
  @ApiPropertyOptional() @IsOptional() @IsString() documentStatus?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() documentId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() riderId?: string;
}

export class DeliveryProofVerifyResultDto {
  @ApiProperty() @IsBoolean() verified: boolean;
  @ApiProperty({ enum: ['pickup', 'drop'] }) @IsIn(['pickup', 'drop']) stage: 'pickup' | 'drop';
  @ApiProperty() @IsString() jobStatus: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) message?: string;
}

// ---------------------------------------------------------------------------
// Fraud / abuse admin surfaces (Chunk 7.4)
// ---------------------------------------------------------------------------

export class FraudBlacklistEntryDto {
  @ApiProperty() @IsString() entryId: string;
  @ApiProperty({ enum: [...FRAUD_IDENTIFIER_TYPES] }) @IsString() type: string;
  @ApiProperty({ description: 'Masked identifier only; raw value is never stored or returned.' })
  @IsString()
  maskedValue: string;
  @ApiProperty() @IsString() reason: string;
  @ApiProperty() @IsBoolean() active: boolean;
  @ApiPropertyOptional() @IsOptional() @IsDateString() expiresAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() createdBy?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() createdAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() updatedAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() deactivatedAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() deactivatedBy?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() deactivationReason?: string;
}

export class FraudRiskEventDto {
  @ApiProperty() @IsString() eventId: string;
  @ApiProperty() @IsString() eventType: string;
  @ApiProperty() @IsString() action: string;
  @ApiPropertyOptional() @IsOptional() @IsString() riderId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() jobId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() offerId?: string;
  @ApiProperty({ type: [String] }) @IsArray() @IsString({ each: true }) riskFlags: string[];
  @ApiProperty() @IsString() severity: string;
  @ApiProperty() @IsBoolean() blocked: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() reasonCode?: string;
  @ApiProperty({ type: [String] }) @IsArray() @IsString({ each: true }) reasons: string[];
  @ApiPropertyOptional({ type: Object }) @IsOptional() @IsObject() metadata?: Record<string, unknown>;
  @ApiProperty() @IsDateString() createdAt: string;
}

// ---------------------------------------------------------------------------
// Delivery observability + SLO dashboard (Chunk 7.5)
// ---------------------------------------------------------------------------

export class DeliveryObservabilityRunbookDto {
  @ApiProperty() @IsString() id: string;
  @ApiProperty() @IsString() title: string;
  @ApiProperty() @IsString() summary: string;
  @ApiProperty({ type: [String] }) @IsArray() @IsString({ each: true }) steps: string[];
}

export class DeliverySloStatusDto {
  @ApiProperty() @IsString() key: string;
  @ApiProperty() @IsString() title: string;
  @ApiProperty() @IsString() description: string;
  @ApiProperty() @Type(() => Number) @IsNumber() target: number;
  @ApiProperty() @Type(() => Number) @IsNumber() current: number;
  @ApiProperty({ enum: ['pct', 'ms', 'count'] }) @IsString() targetUnit: string;
  @ApiProperty({ enum: ['pct', 'ms', 'count'] }) @IsString() currentUnit: string;
  @ApiProperty() @IsBoolean() ok: boolean;
  @ApiProperty({ enum: ['healthy', 'warning', 'breached'] }) @IsString() status: string;
}

export class DeliveryAlertDto {
  @ApiProperty() @IsString() code: string;
  @ApiProperty({ enum: ['warning', 'critical'] }) @IsString() severity: string;
  @ApiProperty() @IsString() title: string;
  @ApiProperty() @IsString() message: string;
  @ApiProperty() @IsString() metric: string;
  @ApiProperty() @Type(() => Number) @IsNumber() value: number;
  @ApiProperty() @Type(() => Number) @IsNumber() threshold: number;
  @ApiProperty() @IsString() runbookId: string;
  @ApiPropertyOptional() @IsOptional() @IsString() runbookTitle?: string;
  @ApiProperty() @IsDateString() detectedAt: string;
}

export class DeliveryTraceSpanDto {
  @ApiProperty() @IsString() traceId: string;
  @ApiProperty() @IsString() spanId: string;
  @ApiPropertyOptional() @IsOptional() @IsString() parentSpanId?: string;
  @ApiProperty() @IsString() name: string;
  @ApiProperty() @IsString() operation: string;
  @ApiProperty() @IsString() correlationId: string;
  @ApiPropertyOptional() @IsOptional() @IsString() companyId?: string;
  @ApiProperty() @IsDateString() startedAt: string;
  @ApiProperty() @IsDateString() endedAt: string;
  @ApiProperty() @Type(() => Number) @IsNumber() durationMs: number;
  @ApiProperty({ enum: ['ok', 'error'] }) @IsString() status: string;
  @ApiPropertyOptional({ type: Object }) @IsOptional() @IsObject() attributes?: Record<string, unknown>;
}

export class DeliveryObservabilityDto {
  @ApiProperty() @IsDateString() generatedAt: string;
  @ApiProperty() @IsString() instance: string;
  @ApiProperty({ enum: ['healthy', 'warning', 'critical'] }) @IsString() overallStatus: string;
  @ApiProperty({ type: [DeliverySloStatusDto] }) @IsArray() slos: DeliverySloStatusDto[];
  @ApiProperty({ type: [DeliveryAlertDto] }) @IsArray() alerts: DeliveryAlertDto[];
  @ApiProperty({ type: [DeliveryObservabilityRunbookDto] }) @IsArray() runbooks: DeliveryObservabilityRunbookDto[];
  @ApiProperty({ type: Object }) @IsObject() telemetry: Record<string, unknown>;
  @ApiProperty({ type: Object }) @IsObject() http: Record<string, unknown>;
  @ApiProperty({ type: Object }) @IsObject() realtime: Record<string, unknown>;
  @ApiProperty({ type: Object }) @IsObject() outbox: Record<string, unknown>;
  @ApiPropertyOptional({ type: Object }) @IsOptional() @IsObject() rewards?: Record<string, unknown>;
  @ApiProperty({ type: Object }) @IsObject() notifications: Record<string, unknown>;
  @ApiProperty({ type: [DeliveryTraceSpanDto] }) @IsArray() traces: DeliveryTraceSpanDto[];
  @ApiProperty({ type: Object }) @IsObject() thresholds: Record<string, unknown>;
}


