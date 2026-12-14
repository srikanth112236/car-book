import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type SupportTicketDocument = HydratedDocument<SupportTicket>;

@Schema({ timestamps: true })
export class SupportTicket {
  @Prop({ required: true, unique: true }) ticketId: string;
  @Prop() ticketNumber?: string;
  @Prop({ required: true }) tenantId: string;
  @Prop({ index: true }) companyId?: string;
  @Prop({ index: true }) customerId?: string;
  @Prop({ default: 'staff' }) source?: string;
  @Prop({ required: true }) tenantName: string;
  @Prop({ default: 'admin@apexmobility.com' }) adminEmail: string;
  @Prop({ required: true }) subject: string;
  @Prop({ required: true }) description: string;
  @Prop({ default: 'General' }) category: string;
  @Prop({ default: 'MEDIUM', enum: ['LOW', 'MEDIUM', 'HIGH', 'URGENT'] }) priority: string;
  @Prop({ default: 'open', enum: ['open', 'assigned', 'in_progress', 'waiting_on_tenant', 'resolved', 'closed'] }) status: string;
  @Prop() assignedTo?: string;
  
  // SLA Timers
  @Prop({ default: () => new Date(Date.now() + 6 * 3600 * 1000) }) firstResponseDueAt: Date; // 6 Hours SLA
  @Prop({ default: () => new Date(Date.now() + 72 * 3600 * 1000) }) resolutionDueAt: Date; // 72 Hours (3 Days) SLA
  @Prop() firstRespondedAt?: Date;
  @Prop() resolvedAt?: Date;
  @Prop({ default: false }) isFirstResponseBreached: boolean;
  @Prop({ default: false }) isResolutionBreached: boolean;
  @Prop({ default: 0 }) escalationLevel: number;
  @Prop() escalationReason?: string;
  @Prop() escalatedAt?: Date;
  @Prop() escalatedBy?: string;
  @Prop() redactedAt?: Date;
  @Prop() redactedBy?: string;
  @Prop() redactionReason?: string;
  @Prop({ min: 1, max: 5 }) csatRating?: number;
  @Prop() csatComment?: string;
  @Prop() csatSubmittedAt?: Date;

  // Comments / Thread
  @Prop({ type: [Object], default: [] }) comments: {
    senderName: string;
    senderRole: 'CUSTOMER' | 'TENANT_ADMIN' | 'SUPPORT_ENGINEER' | 'SUPERADMIN';
    text: string;
    createdAt: Date;
  }[];

  // Audit / Notifications
  @Prop({ type: [Object], default: [] }) notificationsLog: {
    recipientRole: string;
    message: string;
    sentAt: Date;
  }[];
}

export const SupportTicketSchema = SchemaFactory.createForClass(SupportTicket);
SupportTicketSchema.index({ companyId: 1, createdAt: -1 });
SupportTicketSchema.index({ tenantId: 1, createdAt: -1 });
