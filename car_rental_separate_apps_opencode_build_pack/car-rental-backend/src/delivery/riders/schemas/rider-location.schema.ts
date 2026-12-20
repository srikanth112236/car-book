import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import { resolveLocationRetentionDays } from '../../schemas/delivery-index-manifest';

export type RiderLocationRecordDocument = HydratedDocument<RiderLocationRecord>;

/**
 * Rider GPS location audit/history row (Chunk 4.3, collection `riderlocations`).
 *
 * Highest-PII delivery collection. `at` is the client fix timestamp used by the
 * TTL index (`ttl_riderlocations_at`, default 30 days / max 90 via
 * `DELIVERY_LOCATION_RETENTION_DAYS`); `receivedAt` records server receipt.
 * Customers only ever receive the active job's current snapshot through a
 * job-scoped tracking token, never this history.
 */
@Schema({ timestamps: true, collection: 'riderlocations' })
export class RiderLocationRecord {
  @Prop({ required: true }) locationId: string;
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true }) riderId: string;
  @Prop() jobId?: string;
  @Prop({ required: true, min: -90, max: 90 }) lat: number;
  @Prop({ required: true, min: -180, max: 180 }) lng: number;
  @Prop({ min: 0, max: 360 }) heading?: number;
  @Prop({ min: 0, max: 300 }) speedKph?: number;
  @Prop({ required: true, min: 0, max: 5000 }) accuracyM: number;
  @Prop({ min: 0, max: 100 }) batteryPct?: number;
  @Prop({ enum: ['pwa', 'android', 'ios'], default: 'pwa' }) platform: string;
  @Prop({ default: false }) mockLocationFlagged: boolean;
  @Prop() deviceId?: string;
  @Prop() appVersion?: string;
  @Prop({ required: true, min: 0 }) seq: number;
  @Prop({ default: false }) accepted: boolean;
  @Prop() reasonCode?: string;
  @Prop({ required: true, type: Date }) at: Date;
  @Prop({ required: true, type: Date, default: () => new Date() }) receivedAt: Date;
}

export const RiderLocationRecordSchema = SchemaFactory.createForClass(RiderLocationRecord);

const retentionDays = resolveLocationRetentionDays(process.env);
RiderLocationRecordSchema.index(
  { at: 1 },
  { name: 'ttl_riderlocations_at', expireAfterSeconds: retentionDays * 86400 },
);
RiderLocationRecordSchema.index({ riderId: 1, at: -1 }, { name: 'ix_riderlocations_rider_at' });
RiderLocationRecordSchema.index({ companyId: 1, at: -1 }, { name: 'ix_riderlocations_company_at' });
