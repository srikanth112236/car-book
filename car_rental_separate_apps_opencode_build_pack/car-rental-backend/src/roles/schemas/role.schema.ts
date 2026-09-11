import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type RoleDocument = HydratedDocument<Role>;

@Schema({ timestamps: true })
export class Role {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ required: true }) name: string;
  @Prop() description?: string;
  @Prop({ type: [String], default: [] }) permissions: string[];
  @Prop({ default: false }) isSystem: boolean;
  @Prop({ default: 'active', enum: ['active', 'inactive', 'deleted'] }) status: string;
}

export const RoleSchema = SchemaFactory.createForClass(Role);
RoleSchema.index({ companyId: 1, name: 1 }, { unique: true });
