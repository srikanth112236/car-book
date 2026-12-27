import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type UserDocument = HydratedDocument<User>;

@Schema({ timestamps: true })
export class User {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ type: [String], default: [] }) branchIds: string[];
  @Prop({ default: false }) allBranches: boolean;
  @Prop({ required: true }) name: string;
  @Prop({ required: true, lowercase: true, trim: true }) email: string;
  @Prop({ required: true }) phone: string;
  @Prop({ required: true, select: false }) passwordHash: string;
  @Prop() avatar?: string;
  @Prop() designation?: string;
  @Prop() department?: string;
  @Prop({ type: Object, default: {} }) notificationPreferences?: Record<string, any>;
  @Prop({ default: 'active', enum: ['active', 'inactive', 'suspended'] })
  status: string;
  @Prop({ type: [String], default: [] }) roleIds: string[];
  @Prop() lastLoginAt?: Date;
  @Prop({ default: 0 }) tokenVersion: number;
  @Prop({ default: 'all' }) activeBranchId?: string;
  @Prop({ default: 'TENANT_ADMIN' }) role?: string;
  @Prop() driverId?: string;
  @Prop() customerId?: string;
  @Prop({ default: false }) isPlatformSuperAdmin?: boolean;
  @Prop({ default: true }) emailVerified?: boolean;
  @Prop({ default: false }) phoneVerified?: boolean;
  @Prop() emailVerificationTokenHash?: string;
  @Prop() emailVerificationExpiresAt?: Date;
  @Prop() inviteTokenHash?: string;
  @Prop() inviteExpiresAt?: Date;
  @Prop({ default: false }) mustChangePassword?: boolean;
  @Prop({ default: false }) isTemporaryPassword?: boolean;
  @Prop() passwordChangedAt?: Date;
  @Prop({ default: true }) dpdpConsentGiven?: boolean;
  @Prop({ default: () => new Date() }) dpdpConsentAt?: Date;
  /** Global "stop auto-starting tours" preference for this user. */
  @Prop({ default: false }) tourAutoDisabled?: boolean;
  @Prop({ default: 0 }) failedLoginAttempts: number;
  @Prop({ default: false }) isLocked: boolean;
  @Prop() lockedAt?: Date;
  @Prop({ default: false }) lockedBySuperAdminOnly: boolean;
  // Multi-factor authentication (TOTP). Secrets are never returned by default.
  @Prop({ default: false }) mfaEnabled?: boolean;
  @Prop({ select: false }) mfaSecret?: string;
  @Prop({ select: false }) mfaPendingSecret?: string;
  @Prop({ type: [String], default: [], select: false }) mfaRecoveryCodeHashes?: string[];
  @Prop() mfaEnabledAt?: Date;
}

export const UserSchema = SchemaFactory.createForClass(User);
UserSchema.index({ companyId: 1, email: 1 }, { unique: true });
