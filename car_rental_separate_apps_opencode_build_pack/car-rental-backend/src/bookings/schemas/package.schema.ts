import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type PackageDocument = HydratedDocument<RentalPackage>;

@Schema({ timestamps: true })
export class RentalPackage {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ index: true }) branchId?: string;
  @Prop() city?: string;
  @Prop({ required: true }) name: string;
  @Prop({ required: true }) vehicleCategory: string;
  @Prop({ default: 'car' }) assetClass?: string;
  @Prop({ default: 'hour', enum: ['hour', 'day', 'month', 'km', 'ton', 'lift'] }) rateUnit?: string;
  @Prop({ default: 0 }) minUnits?: number;
  @Prop({ default: 0 }) mobilisationFee?: number;
  @Prop({ default: 0 }) securityDeposit?: number;
  @Prop({ index: true }) tripType?: string;
  /** Rental model (catalog code) this package belongs to, e.g. selfDrive, airportTransfer. */
  @Prop({ index: true }) rentalModel?: string;
  @Prop({ required: true }) hours: number;
  @Prop({ required: true }) km: number;
  @Prop({ required: true }) basePrice: number;
  @Prop({ required: true }) extraKmRate: number;
  @Prop({ required: true }) extraHourRate: number;
  @Prop({ default: 0 }) driverAllowance: number;
  @Prop({ default: 0 }) driverPerDay: number;
  @Prop({ default: 0 }) perStopFee: number;
  @Prop({ default: 0 }) routeKmRate: number;
  @Prop() activeFrom?: Date;
  @Prop() activeTo?: Date;
  @Prop({ default: true }) active: boolean;
}

export const RentalPackageSchema = SchemaFactory.createForClass(RentalPackage);
