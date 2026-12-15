import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type TelematicsDeviceDocument = HydratedDocument<TelematicsDevice>;

@Schema({ timestamps: true, collection: 'telematicsdevices' })
export class TelematicsDevice {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ index: true }) branchId?: string;
  @Prop({ required: true, index: true }) vehicleId: string;
  @Prop({ required: true }) deviceId: string;
  @Prop() serialNumber?: string;
  @Prop({ default: 'webhook', enum: ['webhook', 'oem_tls', 'mqtt', 'obd'] }) protocol: string;
  @Prop() provider?: string;
  @Prop() firmware?: string;
  @Prop() simNumber?: string;
  @Prop({ default: 'active', enum: ['active', 'inactive', 'retired'] }) status: string;
  @Prop() secretHash?: string;
  /** AES-256-GCM encrypted device secret used to sign outbound commands. */
  @Prop() secretEnc?: string;
  /** Normalised SHA-256 fingerprint of the device client certificate (mTLS adapter). */
  @Prop({ index: true }) tlsFingerprint?: string;
  @Prop() installedAt?: Date;
  @Prop() lastSeenAt?: Date;
  @Prop({ type: Object, default: {} }) metadata?: Record<string, any>;
  @Prop() createdBy?: string;
}

export const TelematicsDeviceSchema = SchemaFactory.createForClass(TelematicsDevice);
TelematicsDeviceSchema.index({ companyId: 1, deviceId: 1 }, { unique: true });
TelematicsDeviceSchema.index({ deviceId: 1 }, { unique: true });
TelematicsDeviceSchema.index({ companyId: 1, vehicleId: 1, status: 1 });
