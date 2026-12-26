import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  RIDE_SUPPORT_ATTACHMENT_MIME_TYPES,
  RIDE_SUPPORT_CATEGORIES,
  RIDE_SUPPORT_EVENT_TYPES,
  RIDE_SUPPORT_PRIORITIES,
  RIDE_SUPPORT_REQUESTER_TYPES,
  RIDE_SUPPORT_STATUSES,
} from '../support/ride-support.rules';

// ---------------------------------------------------------------------------
// Requests (P2.4 Support SLA & ticketing)
// ---------------------------------------------------------------------------

export class RideSupportAttachmentUploadDto {
  @ApiProperty({ description: 'File name with extension matching mimeType', maxLength: 120 })
  @IsString() @MinLength(1) @MaxLength(120) fileName: string;

  @ApiProperty({ enum: [...RIDE_SUPPORT_ATTACHMENT_MIME_TYPES] })
  @IsString() @IsIn([...RIDE_SUPPORT_ATTACHMENT_MIME_TYPES]) mimeType: string;

  @ApiProperty({ description: 'Base64 (or data URL) file bytes; server validates size, magic bytes and scans' })
  @IsString() @MinLength(1) @MaxLength(10_000_000) dataBase64: string;
}

export class RideSupportCreateTicketRequestDto {
  @ApiProperty({ minLength: 3, maxLength: 140 })
  @IsString() @MinLength(3) @MaxLength(140) subject: string;

  @ApiProperty({ maxLength: 4000 })
  @IsString() @MinLength(1) @MaxLength(4000) description: string;

  @ApiProperty({ enum: [...RIDE_SUPPORT_CATEGORIES] })
  @IsString() @IsIn([...RIDE_SUPPORT_CATEGORIES]) category: string;

  @ApiPropertyOptional({ enum: [...RIDE_SUPPORT_PRIORITIES], default: 'medium' })
  @IsOptional() @IsString() @IsIn([...RIDE_SUPPORT_PRIORITIES]) priority?: string;

  @ApiPropertyOptional({ description: 'Optional linked ride id owned by the requester', maxLength: 120 })
  @IsOptional() @IsString() @MaxLength(120) rideId?: string;

  @ApiPropertyOptional({ type: [RideSupportAttachmentUploadDto], maxItems: 5 })
  @IsOptional() @IsArray() @ArrayMaxSize(5)
  @ValidateNested({ each: true }) @Type(() => RideSupportAttachmentUploadDto)
  attachments?: RideSupportAttachmentUploadDto[];
}

export class RideSupportMessageRequestDto {
  @ApiPropertyOptional({ maxLength: 4000, description: 'Message body (required when no attachments)' })
  @IsOptional() @IsString() @MaxLength(4000) text?: string;

  @ApiPropertyOptional({ type: [RideSupportAttachmentUploadDto], maxItems: 5 })
  @IsOptional() @IsArray() @ArrayMaxSize(5)
  @ValidateNested({ each: true }) @Type(() => RideSupportAttachmentUploadDto)
  attachments?: RideSupportAttachmentUploadDto[];

  @ApiPropertyOptional({ description: 'Support only: place ticket in waiting_on_customer (pauses SLA when policy allows)' })
  @IsOptional() @IsBoolean() requestCustomerInfo?: boolean;
}

export class RideSupportUpdateTicketRequestDto {
  @ApiPropertyOptional({ enum: [...RIDE_SUPPORT_STATUSES] })
  @IsOptional() @IsString() @IsIn([...RIDE_SUPPORT_STATUSES]) status?: string;

  @ApiPropertyOptional({ enum: [...RIDE_SUPPORT_PRIORITIES] })
  @IsOptional() @IsString() @IsIn([...RIDE_SUPPORT_PRIORITIES]) priority?: string;

  @ApiPropertyOptional({ description: 'Assignee staff id/name/email; null clears assignment', maxLength: 160 })
  @IsOptional() @IsString() @MaxLength(160) assignee?: string | null;
}

export class RideSupportEscalateRequestDto {
  @ApiProperty({ minLength: 3, maxLength: 1000 })
  @IsString() @MinLength(3) @MaxLength(1000) reason: string;
}

export class RideSupportListQueryDto {
  @ApiPropertyOptional({ minimum: 1 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @ApiPropertyOptional({ minimum: 1, maximum: 100 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) limit?: number;
  @ApiPropertyOptional({ enum: [...RIDE_SUPPORT_STATUSES] })
  @IsOptional() @IsString() @IsIn([...RIDE_SUPPORT_STATUSES]) status?: string;
  @ApiPropertyOptional({ enum: [...RIDE_SUPPORT_CATEGORIES] })
  @IsOptional() @IsString() @IsIn([...RIDE_SUPPORT_CATEGORIES]) category?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) rideId?: string;
}

export class RideSupportAdminQueueQueryDto extends RideSupportListQueryDto {
  @ApiPropertyOptional({ enum: [...RIDE_SUPPORT_PRIORITIES] })
  @IsOptional() @IsString() @IsIn([...RIDE_SUPPORT_PRIORITIES]) priority?: string;
  @ApiPropertyOptional({ description: 'Staff assignee or "unassigned"' })
  @IsOptional() @IsString() @MaxLength(160) assignee?: string;
  @ApiPropertyOptional({ enum: [...RIDE_SUPPORT_REQUESTER_TYPES] })
  @IsOptional() @IsString() @IsIn([...RIDE_SUPPORT_REQUESTER_TYPES]) requesterType?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(160) requesterId?: string;
  @ApiPropertyOptional({ enum: ['true', 'false'], description: 'Filter breached SLA tickets' })
  @IsOptional() @IsString() @IsIn(['true', 'false']) breached?: string;
}

// ---------------------------------------------------------------------------
// Views
// ---------------------------------------------------------------------------

export class RideSupportAttachmentDto {
  @ApiProperty() @IsString() attachmentId: string;
  @ApiProperty() @IsString() fileName: string;
  @ApiProperty() @IsString() mimeType: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(1) sizeBytes: number;
  @ApiProperty() @IsString() sha256: string;
  @ApiProperty({ enum: ['clean'] }) @IsString() @IsIn(['clean']) scanStatus: string;
  @ApiProperty({ enum: [...RIDE_SUPPORT_REQUESTER_TYPES, 'support'] })
  @IsString() @IsIn([...RIDE_SUPPORT_REQUESTER_TYPES, 'support']) uploadedByType: string;
  @ApiProperty() @IsDateString() uploadedAt: string;
  @ApiPropertyOptional({ description: 'Signed expiring private attachment URL' })
  @IsOptional() @IsString() url?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() urlExpiresAt?: string;
}

export class RideSupportMessageDto {
  @ApiProperty() @IsString() messageId: string;
  @ApiProperty({ enum: [...RIDE_SUPPORT_REQUESTER_TYPES, 'support'] })
  @IsString() @IsIn([...RIDE_SUPPORT_REQUESTER_TYPES, 'support']) senderType: string;
  @ApiPropertyOptional() @IsOptional() @IsString() senderId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() text?: string;
  @ApiProperty({ type: [RideSupportAttachmentDto] })
  @IsArray() @ValidateNested({ each: true }) @Type(() => RideSupportAttachmentDto)
  attachments: RideSupportAttachmentDto[];
  @ApiProperty() @IsDateString() createdAt: string;
}

export class RideSupportEventDto {
  @ApiProperty() @IsString() eventId: string;
  @ApiProperty({ enum: [...RIDE_SUPPORT_EVENT_TYPES] })
  @IsString() @IsIn([...RIDE_SUPPORT_EVENT_TYPES]) type: string;
  @ApiProperty({ enum: [...RIDE_SUPPORT_REQUESTER_TYPES, 'support', 'system'] })
  @IsString() @IsIn([...RIDE_SUPPORT_REQUESTER_TYPES, 'support', 'system']) actorType: string;
  @ApiPropertyOptional() @IsOptional() @IsString() actorId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() text?: string;
  @ApiPropertyOptional({ enum: [...RIDE_SUPPORT_STATUSES] })
  @IsOptional() @IsString() @IsIn([...RIDE_SUPPORT_STATUSES]) fromStatus?: string;
  @ApiPropertyOptional({ enum: [...RIDE_SUPPORT_STATUSES] })
  @IsOptional() @IsString() @IsIn([...RIDE_SUPPORT_STATUSES]) toStatus?: string;
  @ApiPropertyOptional() @IsOptional() @IsObject() metadata?: Record<string, any>;
  @ApiProperty() @IsDateString() createdAt: string;
}

export class RideSupportSlaDto {
  @ApiPropertyOptional() @IsOptional() @IsDateString() dueAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() firstResponseDueAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() resolutionDueAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() firstRespondedAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() resolvedAt?: string;
  @ApiProperty() @IsBoolean() paused: boolean;
  @ApiPropertyOptional() @IsOptional() @IsDateString() pausedAt?: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) pausedTotalMs: number;
  @ApiProperty() @IsBoolean() firstResponseBreached: boolean;
  @ApiProperty() @IsBoolean() resolutionBreached: boolean;
  @ApiProperty() @IsBoolean() breached: boolean;
  @ApiProperty({ enum: ['paused', 'breached', 'met', 'due_soon', 'on_track'] })
  @IsString() @IsIn(['paused', 'breached', 'met', 'due_soon', 'on_track']) state: string;
  @ApiProperty() @Type(() => Number) @IsNumber() @Min(0) remainingMs: number;
}

export class RideSupportTicketSummaryDto {
  @ApiProperty() @IsString() ticketId: string;
  @ApiProperty() @IsString() companyId: string;
  @ApiProperty({ enum: [...RIDE_SUPPORT_REQUESTER_TYPES] })
  @IsString() @IsIn([...RIDE_SUPPORT_REQUESTER_TYPES]) requesterType: string;
  @ApiProperty() @IsString() requesterId: string;
  @ApiPropertyOptional() @IsOptional() @IsString() customerId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() riderId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() rideId?: string;
  @ApiProperty() @IsString() subject: string;
  @ApiProperty({ enum: [...RIDE_SUPPORT_CATEGORIES] })
  @IsString() @IsIn([...RIDE_SUPPORT_CATEGORIES]) category: string;
  @ApiProperty({ enum: [...RIDE_SUPPORT_PRIORITIES] })
  @IsString() @IsIn([...RIDE_SUPPORT_PRIORITIES]) priority: string;
  @ApiProperty({ enum: [...RIDE_SUPPORT_STATUSES] })
  @IsString() @IsIn([...RIDE_SUPPORT_STATUSES]) status: string;
  @ApiPropertyOptional() @IsOptional() @IsString() assignee?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() assignedAt?: string;
  @ApiProperty() @IsDateString() firstResponseDueAt: string;
  @ApiProperty() @IsDateString() resolutionDueAt: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() slaDueAt?: string;
  @ApiProperty() @IsBoolean() slaPaused: boolean;
  @ApiProperty() @IsBoolean() slaBreached: boolean;
  @ApiProperty() @IsBoolean() firstResponseBreached: boolean;
  @ApiProperty() @IsBoolean() resolutionBreached: boolean;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) escalationLevel: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) reopenedCount: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) messageCount: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) attachmentCount: number;
  @ApiPropertyOptional() @IsOptional() @IsDateString() lastMessageAt?: string;
  @ApiProperty({ type: RideSupportSlaDto })
  @ValidateNested() @Type(() => RideSupportSlaDto) sla: RideSupportSlaDto;
  @ApiProperty() @IsDateString() createdAt: string;
  @ApiProperty() @IsDateString() updatedAt: string;
}

export class RideSupportTicketDto extends RideSupportTicketSummaryDto {
  @ApiProperty() @IsString() description: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() firstRespondedAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() resolvedAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() closedAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() escalatedAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() escalatedBy?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() escalationReason?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() slaPausedAt?: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) slaPausedTotalMs: number;
  @ApiProperty({ type: [RideSupportMessageDto] })
  @IsArray() @ValidateNested({ each: true }) @Type(() => RideSupportMessageDto)
  messages: RideSupportMessageDto[];
  @ApiProperty({ type: [RideSupportEventDto] })
  @IsArray() @ValidateNested({ each: true }) @Type(() => RideSupportEventDto)
  events: RideSupportEventDto[];
}

export class RideSupportMetricsTotalsDto {
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) total: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) open: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) resolved: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) escalated: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) slaPaused: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) firstResponseBreaches: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) resolutionBreaches: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) slaBreaches: number;
  @ApiProperty() @Type(() => Number) @IsNumber() @Min(0) avgFirstResponseMins: number;
  @ApiProperty() @Type(() => Number) @IsNumber() @Min(0) avgResolutionMins: number;
}

export class RideSupportCategoryMetricDto {
  @ApiProperty({ enum: [...RIDE_SUPPORT_CATEGORIES] })
  @IsString() @IsIn([...RIDE_SUPPORT_CATEGORIES]) category: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) total: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) open: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) resolved: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) escalated: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) breached: number;
  @ApiProperty() @Type(() => Number) @IsNumber() @Min(0) avgFirstResponseMins: number;
  @ApiProperty() @Type(() => Number) @IsNumber() @Min(0) avgResolutionMins: number;
}

export class RideSupportTenantMetricDto {
  @ApiProperty() @IsString() companyId: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) total: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) open: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) resolved: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) escalated: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) breached: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) slaPaused: number;
  @ApiProperty() @Type(() => Number) @IsNumber() @Min(0) avgFirstResponseMins: number;
  @ApiProperty() @Type(() => Number) @IsNumber() @Min(0) avgResolutionMins: number;
}

export class RideSupportMetricsDto {
  @ApiProperty() @IsDateString() generatedAt: string;
  @ApiProperty({ type: RideSupportMetricsTotalsDto })
  @ValidateNested() @Type(() => RideSupportMetricsTotalsDto) totals: RideSupportMetricsTotalsDto;
  @ApiProperty({ type: [RideSupportCategoryMetricDto] })
  @IsArray() @ValidateNested({ each: true }) @Type(() => RideSupportCategoryMetricDto)
  byCategory: RideSupportCategoryMetricDto[];
  @ApiProperty({ type: [RideSupportTenantMetricDto] })
  @IsArray() @ValidateNested({ each: true }) @Type(() => RideSupportTenantMetricDto)
  byTenant: RideSupportTenantMetricDto[];
}
