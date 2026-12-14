import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type PilotUatSignoffDocument = HydratedDocument<PilotUatSignoff>;

export const PILOT_UAT_ROLES = [
  'owner',
  'branch_manager',
  'fleet_manager',
  'finance',
  'support_lead',
] as const;

export type PilotUatRole = (typeof PILOT_UAT_ROLES)[number];

export const PILOT_UAT_DECISIONS = [
  'approved',
  'approved_with_conditions',
  'rejected',
] as const;

export type PilotUatDecision = (typeof PILOT_UAT_DECISIONS)[number];

@Schema({ timestamps: true, collection: 'pilotuatsignoffs' })
export class PilotUatSignoff {
  @Prop({ required: true, index: true })
  companyId: string;

  @Prop({ required: true, index: true })
  pilotId: string;

  @Prop({ required: true, enum: PILOT_UAT_ROLES })
  role: PilotUatRole;

  @Prop({ required: true, enum: PILOT_UAT_DECISIONS })
  decision: PilotUatDecision;

  @Prop({ required: true })
  signerUserId: string;

  @Prop({ required: true })
  signerName: string;

  @Prop()
  signerTitle?: string;

  @Prop({ required: true })
  signerEmail: string;

  @Prop()
  comments?: string;

  @Prop({ type: [String], default: [] })
  conditions: string[];

  @Prop()
  branchId?: string;

  @Prop()
  technicalEvidenceRef?: string;

  @Prop()
  technicalEvidenceHash?: string;

  @Prop({ required: true })
  payloadHash: string;

  @Prop({ default: 'signed', enum: ['signed', 'revoked'], index: true })
  status: 'signed' | 'revoked';

  @Prop({ required: true })
  signedAt: Date;

  @Prop()
  revokedAt?: Date;

  @Prop()
  revokedBy?: string;

  @Prop()
  revokeReason?: string;

  @Prop()
  ip?: string;

  @Prop()
  userAgent?: string;

  @Prop({ default: 1 })
  version: number;
}

export const PilotUatSignoffSchema = SchemaFactory.createForClass(PilotUatSignoff);

// One active signature per role per pilot. Revoked rows remain for audit.
PilotUatSignoffSchema.index(
  { companyId: 1, pilotId: 1, role: 1 },
  {
    unique: true,
    partialFilterExpression: { status: 'signed' },
    name: 'uniq_active_pilot_role',
  },
);
PilotUatSignoffSchema.index({ companyId: 1, pilotId: 1, signedAt: -1 });
