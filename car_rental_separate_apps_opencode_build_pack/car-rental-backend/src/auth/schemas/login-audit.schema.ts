import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type LoginAuditDocument = HydratedDocument<LoginAudit>;

@Schema({ timestamps: { createdAt: true, updatedAt: false } })
export class LoginAudit {
  @Prop({ required: true }) companyId: string;
  @Prop() userId?: string;
  @Prop({ required: true }) email: string;
  @Prop({ required: true }) success: boolean;
  @Prop() ip?: string;
  @Prop() userAgent?: string;
  @Prop() reason?: string;
}

export const LoginAuditSchema = SchemaFactory.createForClass(LoginAudit);
LoginAuditSchema.index({ createdAt: 1 }, { expireAfterSeconds: 90 * 24 * 3600 });
