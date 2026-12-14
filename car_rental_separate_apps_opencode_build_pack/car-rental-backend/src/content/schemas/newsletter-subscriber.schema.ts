import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type NewsletterSubscriberDocument = HydratedDocument<NewsletterSubscriber>;

@Schema({ timestamps: true, collection: 'newslettersubscribers' })
export class NewsletterSubscriber {
  @Prop({ required: true, index: true })
  companyId: string;

  @Prop({ required: true, lowercase: true, trim: true })
  email: string;

  @Prop({ default: 'website' })
  source: string;

  @Prop({ enum: ['subscribed', 'unsubscribed'], default: 'subscribed' })
  status: string;

  @Prop({ default: true })
  consent: boolean;
}

export const NewsletterSubscriberSchema = SchemaFactory.createForClass(NewsletterSubscriber);

NewsletterSubscriberSchema.index({ companyId: 1, email: 1 }, { unique: true });
