import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type DeliveryBookingLockDocument = HydratedDocument<DeliveryBookingLock>;

/**
 * Short-lived booking lock lease (Chunk 2.6, collection `deliverybookinglocks`).
 *
 * Lock keys are deterministic and acquired in sorted order to avoid deadlocks.
 * A row is created on first acquire and reused afterwards; `leaseExpiresAt`
 * acts as a crash-safe lease (expired leases can be taken over atomically).
 */
@Schema({ timestamps: true, collection: 'deliverybookinglocks' })
export class DeliveryBookingLock {
  @Prop({ required: true }) lockKey: string;
  @Prop() token?: string;
  @Prop() owner?: string;
  @Prop({ type: Date, required: true }) leaseExpiresAt: Date;
  @Prop({ type: Date }) acquiredAt?: Date;
  @Prop({ type: Date, default: null }) releasedAt?: Date | null;
}

export const DeliveryBookingLockSchema = SchemaFactory.createForClass(DeliveryBookingLock);
// Keep index names/keys in sync with delivery-index-manifest.ts (`deliverybookinglocks`).
DeliveryBookingLockSchema.index({ lockKey: 1 }, { unique: true, name: 'ux_deliverybookinglocks_lock_key' });
DeliveryBookingLockSchema.index({ leaseExpiresAt: 1 }, { name: 'ix_deliverybookinglocks_lease' });
