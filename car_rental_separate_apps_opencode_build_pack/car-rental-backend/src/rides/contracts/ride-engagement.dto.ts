import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Length,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { RIDE_PAYMENT_MODES, RIDE_VEHICLE_CLASSES } from './ride-domain';
import { REPEAT_DAYS } from '../engagement/scheduling.rules';
import {
  ENGAGEMENT_CHANNEL_POLICIES,
  ENGAGEMENT_FEEDBACK_ACTIONS,
  ENGAGEMENT_TEMPLATE_IDS,
} from '../engagement/engagement-push.rules';

// ---------------------------------------------------------------------------
// Last completed route (1-tap Rebook / Return Trip)
// ---------------------------------------------------------------------------

export class RideEngagementPointDto {
  @ApiProperty({ minimum: -90, maximum: 90 })
  @Type(() => Number) @IsNumber() @Min(-90) @Max(90) lat: number;

  @ApiProperty({ minimum: -180, maximum: 180 })
  @Type(() => Number) @IsNumber() @Min(-180) @Max(180) lng: number;

  @ApiPropertyOptional({ maxLength: 200 })
  @IsOptional() @IsString() @MaxLength(200) label?: string;

  @ApiPropertyOptional({ maxLength: 200 })
  @IsOptional() @IsString() @MaxLength(200) addressLabel?: string;

  @ApiPropertyOptional({ maxLength: 10 })
  @IsOptional() @IsString() @MaxLength(10) pincode?: string;
}

export class RideLastRoutePointDto {
  @ApiProperty({ minimum: -90, maximum: 90 })
  @Type(() => Number) @IsNumber() @Min(-90) @Max(90) lat: number;

  @ApiProperty({ minimum: -180, maximum: 180 })
  @Type(() => Number) @IsNumber() @Min(-180) @Max(180) lng: number;

  @ApiPropertyOptional({ maxLength: 200 })
  @IsOptional() @IsString() @MaxLength(200) label?: string;

  @ApiPropertyOptional({ maxLength: 200 })
  @IsOptional() @IsString() @MaxLength(200) addressLabel?: string;

  @ApiPropertyOptional({ maxLength: 10 })
  @IsOptional() @IsString() @MaxLength(10) pincode?: string;
}

export class RideLastRoutePairDto {
  @ApiProperty({ type: RideLastRoutePointDto })
  @ValidateNested() @Type(() => RideLastRoutePointDto) pickup: RideLastRoutePointDto;

  @ApiProperty({ type: RideLastRoutePointDto })
  @ValidateNested() @Type(() => RideLastRoutePointDto) drop: RideLastRoutePointDto;
}

export class RideLastRouteResponseDto {
  @ApiProperty({ type: RideLastRoutePointDto })
  @ValidateNested() @Type(() => RideLastRoutePointDto) pickup: RideLastRoutePointDto;

  @ApiProperty({ type: RideLastRoutePointDto })
  @ValidateNested() @Type(() => RideLastRoutePointDto) drop: RideLastRoutePointDto;

  @ApiProperty() @IsString() vehicleType: string;
  @ApiPropertyOptional() @IsOptional() @IsString() vehicleClass?: string;

  @ApiPropertyOptional({ minimum: 0 })
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) estimatedFarePaise?: number;

  @ApiProperty({ type: RideLastRoutePairDto })
  @ValidateNested() @Type(() => RideLastRoutePairDto) reverseRoute: RideLastRoutePairDto;
}

// ---------------------------------------------------------------------------
// Schedule ride (future pickup + optional Mon-Fri/custom repeat)
// ---------------------------------------------------------------------------

export class RideEngagementScheduleRequestDto {
  @ApiProperty({ type: RideEngagementPointDto })
  @ValidateNested() @Type(() => RideEngagementPointDto) pickup: RideEngagementPointDto;

  @ApiProperty({ type: RideEngagementPointDto })
  @ValidateNested() @Type(() => RideEngagementPointDto) drop: RideEngagementPointDto;

  @ApiProperty({ description: 'Vehicle class or customer-facing vehicle type (e.g. AUTO, CAB_ECONOMY)' })
  @IsString() @MaxLength(32) vehicleType: string;

  @ApiProperty({ description: 'Future pickup time (ISO timestamp, 15 min..7 days; existing scheduled-ride window)' })
  @IsDateString() scheduledAt: string;

  @ApiPropertyOptional({ enum: [...REPEAT_DAYS], isArray: true, maxItems: 7 })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(7)
  @IsIn([...REPEAT_DAYS], { each: true })
  repeatDays?: string[];

  @ApiPropertyOptional({ enum: [...RIDE_PAYMENT_MODES] })
  @IsOptional() @IsString() @IsIn([...RIDE_PAYMENT_MODES]) paymentMode?: string;
}

export class RideScheduleResponseDto {
  @ApiProperty() @IsString() rideId: string;
  @ApiProperty() @IsString() status: string;
  @ApiProperty() @IsDateString() scheduledAt: string;
  @ApiProperty() @IsString() vehicleType: string;
  @ApiProperty() @IsBoolean() recurring: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() scheduleId?: string;

  @ApiProperty({ enum: [...REPEAT_DAYS], isArray: true })
  @IsArray() @IsIn([...REPEAT_DAYS], { each: true }) repeatDays: string[];

  @ApiPropertyOptional() @IsOptional() @IsDateString() nextOccurrenceAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) cancellationDisclosure?: string;
}

// ---------------------------------------------------------------------------
// Engagement feedback
// ---------------------------------------------------------------------------

export class RideEngagementFeedbackRequestDto {
  @ApiProperty({ enum: [...ENGAGEMENT_TEMPLATE_IDS] })
  @IsString() @Length(1, 80) templateId: string;

  @ApiProperty({ description: 'Deterministic push dedupe key from the notification payload/log' })
  @IsString() @Length(4, 200) dedupeKey: string;

  @ApiProperty({ enum: [...ENGAGEMENT_FEEDBACK_ACTIONS] })
  @IsString() @IsIn([...ENGAGEMENT_FEEDBACK_ACTIONS]) action: string;
}

export class RideEngagementFeedbackResponseDto {
  @ApiProperty() @IsBoolean() ok: boolean;
  @ApiProperty() @IsString() templateId: string;
  @ApiProperty() @IsString() dedupeKey: string;
  @ApiProperty({ enum: [...ENGAGEMENT_FEEDBACK_ACTIONS] })
  @IsString() @IsIn([...ENGAGEMENT_FEEDBACK_ACTIONS]) action: string;
  @ApiProperty() @IsBoolean() logged: boolean;
  @ApiProperty() @IsBoolean() replayed: boolean;
  @ApiProperty() @IsBoolean() muted: boolean;
  @ApiProperty() @IsBoolean() mutedNow: boolean;
  @ApiPropertyOptional() @IsOptional() @IsDateString() mutedUntil?: string;
}

// ---------------------------------------------------------------------------
// Unified customer/captain in-app inbox
// ---------------------------------------------------------------------------

export class InAppNotificationItemDto {
  @ApiProperty() @IsString() notificationId: string;
  @ApiPropertyOptional() @IsOptional() @IsString() templateId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() eventType?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() category?: string;
  @ApiProperty() @IsString() @MaxLength(200) title: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) body?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1024) deepLink?: string;
  @ApiPropertyOptional({ type: Object }) @IsOptional() data?: Record<string, any>;
  @ApiProperty() @IsBoolean() read: boolean;
  @ApiPropertyOptional() @IsOptional() @IsDateString() readAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() deliveredAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() createdAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() expiresAt?: string;
}

export class InAppNotificationListDto {
  @ApiProperty({ type: [InAppNotificationItemDto] })
  @IsArray() @ValidateNested({ each: true }) @Type(() => InAppNotificationItemDto)
  items: InAppNotificationItemDto[];

  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) total: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(1) page: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(1) limit: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) unreadCount: number;
  @ApiProperty() @IsBoolean() hasMore: boolean;
}

export class InAppInboxActionResponseDto {
  @ApiProperty() @IsBoolean() ok: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() notificationId?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() read?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsDateString() readAt?: string;
  @ApiPropertyOptional() @Type(() => Number) @IsOptional() @IsInt() @Min(0) updated?: number;
  @ApiPropertyOptional() @Type(() => Number) @IsOptional() @IsInt() @Min(0) unreadCount?: number;
}

// ---------------------------------------------------------------------------
// Admin template config + engagement metrics
// ---------------------------------------------------------------------------

export class EngagementTemplateConfigViewDto {
  @ApiProperty() @IsString() templateId: string;
  @ApiProperty({ enum: ['customer', 'captain'] })
  @IsString() @IsIn(['customer', 'captain']) audience: string;
  @ApiProperty({ enum: ['commuteReminders', 'offersAndSavings', 'milestoneAlerts'] })
  @IsString() @IsIn(['commuteReminders', 'offersAndSavings', 'milestoneAlerts']) topic: string;
  @ApiProperty() @IsString() category: string;
  @ApiPropertyOptional() @IsOptional() @IsString() notificationCategory?: string;
  @ApiProperty() @IsBoolean() enabled: boolean;
  @ApiProperty() @IsBoolean() smsFallbackEnabled: boolean;
  @ApiProperty({ enum: [...ENGAGEMENT_CHANNEL_POLICIES] })
  @IsString() @IsIn([...ENGAGEMENT_CHANNEL_POLICIES]) channelPolicy: string;
}

export class EngagementTemplateConfigUpdateDto {
  @ApiPropertyOptional() @IsOptional() @IsBoolean() enabled?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() smsFallbackEnabled?: boolean;
  @ApiPropertyOptional({ enum: [...ENGAGEMENT_CHANNEL_POLICIES] })
  @IsOptional() @IsString() @IsIn([...ENGAGEMENT_CHANNEL_POLICIES]) channelPolicy?: string;
}

export class EngagementTemplateMetricDto {
  @ApiProperty() @IsString() templateId: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) sends: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) inApp: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) fcm: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) sms: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) opened: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) booked: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) snoozed15m: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) skipped: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) dismissed: number;
  @ApiProperty({ minimum: 0, maximum: 100 }) @Type(() => Number) @IsNumber() @Min(0) @Max(100) openRatePct: number;
  @ApiProperty({ minimum: 0, maximum: 100 }) @Type(() => Number) @IsNumber() @Min(0) @Max(100) bookingRatePct: number;
}

export class EngagementDailyMetricDto {
  @ApiProperty() @IsString() istDate: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) sends: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) inApp: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) fcm: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) sms: number;
}

export class EngagementMetricsDto {
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) inAppCount: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) fcmCount: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) smsCount: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) smsBlockedByPolicyCount: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) prunedTokensCount: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) capHits: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) quietHoursBlocks: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) mutedBlocks: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) dailySendCount: number;
  @ApiProperty({ type: [EngagementTemplateMetricDto] })
  @IsArray() @ValidateNested({ each: true }) @Type(() => EngagementTemplateMetricDto)
  byTemplate: EngagementTemplateMetricDto[];
  @ApiProperty({ type: [EngagementDailyMetricDto] })
  @IsArray() @ValidateNested({ each: true }) @Type(() => EngagementDailyMetricDto)
  daily: EngagementDailyMetricDto[];
}
