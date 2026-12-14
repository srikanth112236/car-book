import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type BookingMessageDocument = HydratedDocument<BookingMessage>;

@Schema({ timestamps: true, collection: 'bookingmessages' })
export class BookingMessage {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ required: true, index: true }) bookingId: string;
  @Prop({ required: true, enum: ['customer', 'driver', 'ops'] }) senderRole: string;
  @Prop({ required: true }) senderId: string;
  @Prop() senderName?: string;
  @Prop({ required: true, maxlength: 2000 }) message: string;
  @Prop() readByCustomerAt?: Date;
  @Prop() readByDriverAt?: Date;
}

export const BookingMessageSchema = SchemaFactory.createForClass(BookingMessage);
BookingMessageSchema.index({ companyId: 1, bookingId: 1, createdAt: 1 });
