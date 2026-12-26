import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import {
  RIDE_SUPPORT_CATEGORIES,
  RIDE_SUPPORT_PRIORITIES,
  RIDE_SUPPORT_REQUESTER_TYPES,
  RIDE_SUPPORT_STATUSES,
} from '../ride-support.rules';

export type RideSupportTicketDocument = HydratedDocument<RideSupportTicket>;

/**
 * Local Rides support ticket (P2.4, collection `ride_support_tickets`).
 *
 * One row holds the ticket header, requester ownership (`requesterType` +
 * `requesterId`), optional `rideId`, priority-based SLA due dates/pause state,
 * escalation, assignment, capped message thread (`messages[]`, attachments
 * stored as metadata + private storage refs) and capped append-only timeline
 * (`events[]`). Binary attachment bytes live only in private StorageProvider
 * and are served via signed expiring URLs.
 *
 * Collection + index names/keys MUST match
 * `src/rides/schemas/rides-index-manifest.ts` (`ride_support_tickets`).
 */
@Schema({ timestamps: true, collection: 'ride_support_tickets' })
export class RideSupportTicket {
  @Prop({ required: true }) ticketId: string;
  @Prop({ required: true }) companyId: string;

  @Prop({ required: true, enum: RIDE_SUPPORT_REQUESTER_TYPES }) requesterType: string;
  @Prop({ required: true }) requesterId: string;
  @Prop() customerId?: string;
  @Prop() riderId?: string;
  @Prop() rideId?: string;

  @Prop({ required: true, maxlength: 140 }) subject: string;
  @Prop({ required: true, maxlength: 4000 }) description: string;
  @Prop({ required: true, enum: RIDE_SUPPORT_CATEGORIES }) category: string;
  @Prop({ required: true, enum: RIDE_SUPPORT_PRIORITIES, default: 'medium' }) priority: string;
  @Prop({ required: true, enum: RIDE_SUPPORT_STATUSES, default: 'open' }) status: string;

  @Prop() assignee?: string;
  @Prop({ type: Date }) assignedAt?: Date;

  @Prop({ required: true, type: Date }) firstResponseDueAt: Date;
  @Prop({ required: true, type: Date }) resolutionDueAt: Date;
  @Prop({ type: Date }) slaDueAt?: Date;
  @Prop({ default: false }) slaPaused: boolean;
  @Prop({ type: Date }) slaPausedAt?: Date | null;
  @Prop({ default: 0, min: 0 }) slaPausedTotalMs: number;
  @Prop({ type: Date }) firstRespondedAt?: Date;
  @Prop({ type: Date }) resolvedAt?: Date;
  @Prop({ type: Date }) closedAt?: Date;
  @Prop({ default: false }) firstResponseBreached: boolean;
  @Prop({ default: false }) resolutionBreached: boolean;
  @Prop({ default: false }) slaBreached: boolean;

  @Prop({ default: 0, min: 0, max: 3 }) escalationLevel: number;
  @Prop({ type: Date }) escalatedAt?: Date;
  @Prop() escalatedBy?: string;
  @Prop({ maxlength: 1000 }) escalationReason?: string;
  @Prop({ type: Date }) autoEscalatedAt?: Date;
  @Prop({ default: 0, min: 0 }) reopenedCount: number;

  @Prop({ type: [Object], default: [] }) messages: Record<string, any>[];
  @Prop({ type: [Object], default: [] }) events: Record<string, any>[];

  @Prop({ default: 0 }) version: number;
  createdAt?: Date;
  updatedAt?: Date;
}

export const RideSupportTicketSchema = SchemaFactory.createForClass(RideSupportTicket);

// Keep index names/keys in sync with rides-index-manifest.ts (`ride_support_tickets`).
RideSupportTicketSchema.index(
  { ticketId: 1 },
  { unique: true, name: 'ux_ride_support_tickets_ticket_id' },
);
RideSupportTicketSchema.index(
  { companyId: 1, requesterType: 1, requesterId: 1, createdAt: -1 },
  { name: 'ix_ride_support_tickets_requester_created' },
);
RideSupportTicketSchema.index(
  { companyId: 1, status: 1, updatedAt: -1 },
  { name: 'ix_ride_support_tickets_company_status_updated' },
);
RideSupportTicketSchema.index(
  { companyId: 1, category: 1, status: 1 },
  { name: 'ix_ride_support_tickets_company_category_status' },
);
RideSupportTicketSchema.index(
  { companyId: 1, assignee: 1, status: 1 },
  { name: 'ix_ride_support_tickets_company_assignee_status' },
);
RideSupportTicketSchema.index(
  { companyId: 1, rideId: 1 },
  { name: 'ix_ride_support_tickets_company_ride' },
);
RideSupportTicketSchema.index(
  { companyId: 1, status: 1, slaDueAt: 1 },
  { name: 'ix_ride_support_tickets_company_sla_due' },
);
