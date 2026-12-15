import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type PlatformMessagingConfigDocument = HydratedDocument<PlatformMessagingConfig>;

/** Platform-wide messaging keys (currently Web Push VAPID). */
@Schema({ timestamps: true, collection: 'platformmessagingconfigs' })
export class PlatformMessagingConfig {
  @Prop({ required: true, unique: true, index: true }) key: string;
  @Prop({ default: false }) enabled: boolean;
  @Prop() publicKey?: string;
  @Prop() privateKeyEnc?: string;
  @Prop() subject?: string;
  @Prop() generatedAt?: Date;
  @Prop() updatedBy?: string;
}

export const PlatformMessagingConfigSchema =
  SchemaFactory.createForClass(PlatformMessagingConfig);
