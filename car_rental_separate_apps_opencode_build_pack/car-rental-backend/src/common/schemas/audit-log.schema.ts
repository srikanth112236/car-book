import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type AuditLogDocument = HydratedDocument<AuditLog>;

/** Append-only audit log. Never update or delete. */
@Schema({ timestamps: { createdAt: true, updatedAt: false }, collection: 'auditlogs' })
export class AuditLog {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ index: true }) branchId?: string;
  @Prop({ index: true }) actorId?: string;
  @Prop({ required: true, index: true }) action: string;
  @Prop({ index: true }) entity?: string;
  @Prop({ index: true }) entityId?: string;
  @Prop({ type: Object }) before?: Record<string, any>;
  @Prop({ type: Object }) after?: Record<string, any>;
  @Prop() searchText?: string;
  @Prop({ default: () => new Date(), index: true }) at: Date;
  @Prop() previousHash?: string;
  @Prop({ index: true }) hash?: string;
}

export const AuditLogSchema = SchemaFactory.createForClass(AuditLog);
AuditLogSchema.index({ companyId: 1, entity: 1, createdAt: -1 });
AuditLogSchema.index({ companyId: 1, action: 1, createdAt: -1 });
AuditLogSchema.index({ companyId: 1, branchId: 1, at: -1 });
