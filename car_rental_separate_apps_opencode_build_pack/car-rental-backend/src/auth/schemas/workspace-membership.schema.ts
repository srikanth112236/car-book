import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type WorkspaceMembershipDocument = HydratedDocument<WorkspaceMembership>;

/**
 * Links one identity (User) to one business workspace (Tenant/companyId).
 * A user can be a member of many workspaces; roles and branches are per
 * membership so switching workspaces never carries permissions across.
 */
@Schema({ timestamps: true, collection: 'workspacememberships' })
export class WorkspaceMembership {
  @Prop({ required: true, index: true }) userId: string;
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ index: true }) accountId?: string;
  @Prop({ type: [String], default: [] }) roleIds: string[];
  /** Optional branch-specific role grants. Effective roles = roleIds + branchRoleIds[activeBranch]. */
  @Prop({ type: Object, default: {} }) branchRoleIds?: Record<string, string[]>;
  @Prop({ type: [String], default: [] }) branchIds: string[];
  @Prop({ default: false }) allBranches: boolean;
  @Prop({ default: 'active', enum: ['active', 'disabled'] }) status: string;
  @Prop({ default: false }) isOwner: boolean;
}

export const WorkspaceMembershipSchema = SchemaFactory.createForClass(WorkspaceMembership);
WorkspaceMembershipSchema.index({ userId: 1, companyId: 1 }, { unique: true });
WorkspaceMembershipSchema.index({ companyId: 1, status: 1 });
