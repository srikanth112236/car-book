import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type MetaOAuthSessionDocument = HydratedDocument<MetaOAuthSession>;

interface MetaPageEntry {
  id: string;
  name: string;
  accessTokenEnc: string;
}

/** Short-lived server-side OAuth hand-off; page tokens are encrypted at rest. */
@Schema({ timestamps: true, collection: 'metaoauthsessions' })
export class MetaOAuthSession {
  @Prop({ required: true, unique: true, index: true }) sessionId: string;
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ required: true }) userId: string;
  @Prop({ type: [Object], default: [] }) pages: MetaPageEntry[];
  @Prop() oauthUserId?: string;
  @Prop() oauthUserName?: string;
  @Prop({ required: true }) expiresAt: Date;
}

export const MetaOAuthSessionSchema = SchemaFactory.createForClass(MetaOAuthSession);
MetaOAuthSessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
