import { IsArray, IsDateString, IsEmail, IsIn, IsNumber, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

const INDIAN_PHONE_RE = /^(\+91[\s-]?)?[6-9]\d{9}$/;

export class CreateLeadDto {
  @ApiProperty() @IsString() name: string;
  @ApiProperty() @IsString() @Matches(INDIAN_PHONE_RE, { message: 'Valid 10-digit Indian mobile number required' }) phone: string;
  @ApiProperty({ required: false }) @IsOptional() @IsEmail() email?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() source?: string;
  @ApiProperty({ required: false }) @IsOptional() branchId?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() pickup?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() drop?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsDateString() travelDate?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() pickupTime?: string;
  // Phase 5 harden: pax 1–30.
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() @Min(1) @Max(30) passengers?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsString() vehicleCategory?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() tripType?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() estimatedValue?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsIn(['low', 'medium', 'high', 'urgent']) priority?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsArray() tags?: string[];
  @ApiProperty({ required: false }) @IsOptional() @IsString() notes?: string;
}

export class UpdateLeadDto {
  @IsOptional() @IsString() name?: string;
  @IsOptional() @IsString() @Matches(INDIAN_PHONE_RE, { message: 'Valid 10-digit Indian mobile number required' }) phone?: string;
  @IsOptional() @IsEmail() email?: string;
  @IsOptional() @IsString() branchId?: string;
  @IsOptional() @IsString() pickup?: string;
  @IsOptional() @IsString() drop?: string;
  @IsOptional() @IsDateString() travelDate?: string;
  @IsOptional() @IsString() pickupTime?: string;
  @IsOptional() @IsNumber() @Min(1) @Max(30) passengers?: number;
  @IsOptional() @IsString() vehicleCategory?: string;
  @IsOptional() @IsString() tripType?: string;
  @IsOptional() @IsNumber() estimatedValue?: number;
  @IsOptional() @IsIn(['low', 'medium', 'high', 'urgent']) priority?: string;
  @IsOptional() @IsIn(['New', 'Contacted', 'Qualified', 'Quote Sent', 'Negotiation', 'Confirmed', 'Lost', 'Cancelled']) status?: string;
  @IsOptional() @IsString() assignedUserId?: string;
  @IsOptional() @IsArray() tags?: string[];
  @IsOptional() @IsString() notes?: string;
  @IsOptional() @IsString() lostReason?: string;
  @IsOptional() @IsDateString() nextFollowUpAt?: string;
}

export class CreateCustomerDto {
  @ApiProperty() @IsString() name: string;
  @ApiProperty() @IsString() @Matches(INDIAN_PHONE_RE, { message: 'Valid 10-digit Indian mobile number required' }) phone: string;
  @ApiProperty({ required: false }) @IsOptional() @IsEmail() email?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() address?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() notes?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsArray() tags?: string[];
  @ApiProperty({ required: false }) @IsOptional() @IsString() branchId?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() city?: string;
}

export class CreateFollowUpDto {
  @ApiProperty() @IsString() leadId: string;
  @ApiProperty() @IsDateString() dueAt: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() assignedUserId?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() note?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsDateString() reminderAt?: string;
}

export const FOLLOWUP_OUTCOMES = [
  'connected',
  'no-answer',
  'busy',
  'call-back',
  'quote-requested',
  'negotiation',
  'confirmed',
  'lost',
  'wrong-number',
  'other',
] as const;

export class CompleteFollowUpDto {
  @ApiProperty({ required: false, enum: FOLLOWUP_OUTCOMES })
  @IsOptional()
  @IsIn([...FOLLOWUP_OUTCOMES])
  outcome?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() note?: string;
  @ApiProperty({ required: false, description: 'Schedule the next follow-up at this time' })
  @IsOptional()
  @IsDateString()
  nextDueAt?: string;
  @ApiProperty({ required: false, description: 'Move lead stage (must be a legal transition)' })
  @IsOptional()
  @IsIn(['New', 'Contacted', 'Qualified', 'Quote Sent', 'Negotiation', 'Confirmed', 'Lost', 'Cancelled'])
  moveToStatus?: string;
}

export class RescheduleFollowUpDto {
  @ApiProperty() @IsDateString() dueAt: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() note?: string;
}

export class PublicLeadDto {
  @ApiProperty() @IsString() name: string;
  @ApiProperty() @IsString() @Matches(INDIAN_PHONE_RE, { message: 'Valid 10-digit Indian mobile number required' }) phone: string;
  @ApiProperty({ required: false }) @IsOptional() @IsEmail() email?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() pickup?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() drop?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsDateString() travelDate?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() pickupTime?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsDateString() returnDate?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() @Min(1) @Max(30) passengers?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsString() vehicleCategory?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() vehicleModel?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() tripType?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() source?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsNumber() estimatedValue?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsString() notes?: string;
  // Cloudflare Turnstile token (field name matches the widget response).
  @ApiProperty({ required: false }) @IsOptional() @IsString() @MaxLength(2048)
  'cf-turnstile-response'?: string;
}
