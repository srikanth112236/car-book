import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import { EQUIPMENT_SHIFT_STATUSES } from '../equipment-shift.rules';

export type EquipmentShiftDocument = HydratedDocument<EquipmentShift>;

/**
 * Commercial/heavy equipment shift proof (Chunk 6.4, collection `equipmentshifts`).
 *
 * Captures hour-meter start/end photo proof + readings, operator/attachment
 * verification, geofence snapshot, shift telemetry pings with geofence-backed
 * idle/waiting timers, operator shift-log entries and a deterministic dispute
 * evidence bundle hash. Indexes match `delivery-index-manifest.ts`.
 */
@Schema({ timestamps: true, collection: 'equipmentshifts' })
export class EquipmentShift {
  @Prop({ required: true }) shiftId: string;
  @Prop({ required: true }) companyId: string;
  @Prop() branchId?: string;
  @Prop({ required: true }) bookingId: string;
  @Prop() bookingNumber?: string;
  @Prop({ required: true }) vehicleId: string;
  @Prop({ required: true }) assetClass: string;
  @Prop() projectSiteId?: string;
  @Prop({ required: true, enum: EQUIPMENT_SHIFT_STATUSES, default: 'open' }) status: string;
  @Prop({ type: Object, default: {} }) operator: Record<string, any>;
  @Prop({ type: Object, default: {} }) attachment: Record<string, any>;
  @Prop({ type: Object, default: {} }) hourMeter: Record<string, any>;
  @Prop({ type: Object }) geofence?: Record<string, any>;
  @Prop({ required: true, type: Date }) startedAt: Date;
  @Prop({ required: true }) startedBy: string;
  @Prop({ type: Date }) endedAt?: Date;
  @Prop() endedBy?: string;
  @Prop({ type: Object }) startLocation?: Record<string, any>;
  @Prop({ type: Object }) endLocation?: Record<string, any>;
  @Prop({ type: [Object], default: [] }) pings: Array<Record<string, any>>;
  @Prop({ type: Object, default: {} }) activity: Record<string, any>;
  @Prop({ type: [Object], default: [] }) shiftLog: Array<Record<string, any>>;
  @Prop() notes?: string;
  @Prop() endNotes?: string;
  @Prop() evidenceBundleId?: string;
  @Prop() evidenceBundleHash?: string;
  @Prop({ type: Date }) bundleGeneratedAt?: Date;
}

export const EquipmentShiftSchema = SchemaFactory.createForClass(EquipmentShift);
// Keep index names/keys in sync with delivery-index-manifest.ts (`equipmentshifts`).
EquipmentShiftSchema.index({ shiftId: 1 }, { unique: true, name: 'ux_equipmentshifts_shift_id' });
EquipmentShiftSchema.index(
  { companyId: 1, bookingId: 1, createdAt: -1 },
  { name: 'ix_equipmentshifts_company_booking' },
);
EquipmentShiftSchema.index(
  { companyId: 1, vehicleId: 1, status: 1, startedAt: -1 },
  { name: 'ix_equipmentshifts_company_vehicle_status' },
);
EquipmentShiftSchema.index(
  { companyId: 1, projectSiteId: 1, status: 1, startedAt: -1 },
  { name: 'ix_equipmentshifts_company_site_status' },
);
