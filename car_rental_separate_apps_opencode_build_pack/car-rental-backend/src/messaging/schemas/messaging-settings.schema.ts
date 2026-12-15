import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type MessagingSettingsDocument = HydratedDocument<MessagingSettings>;

/**
 * Tenant-level live messaging configuration. Secret fields are AES-256-GCM
 * encrypted with `encryptValue()` before write and are never returned by the
 * admin API. Provider resolution only decrypts them inside the server process.
 */
@Schema({ timestamps: true, collection: 'messagingsettings' })
export class MessagingSettings {
  @Prop({ required: true, unique: true, index: true }) companyId: string;
  @Prop({ type: Object, default: {} }) email: Record<string, any>;
  @Prop({ type: Object, default: {} }) sms: Record<string, any>;
  @Prop({ type: Object, default: {} }) whatsapp: Record<string, any>;
  @Prop({ type: Object, default: {} }) receipts: Record<string, any>;
}

export const MessagingSettingsSchema = SchemaFactory.createForClass(MessagingSettings);
