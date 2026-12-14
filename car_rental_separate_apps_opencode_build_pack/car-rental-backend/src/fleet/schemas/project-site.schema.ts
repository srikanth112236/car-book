import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type ProjectSiteDocument = HydratedDocument<ProjectSite>;

@Schema({ timestamps: true, collection: 'projectsites' })
export class ProjectSite {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ index: true }) branchId?: string;
  @Prop({ required: true }) name: string;
  @Prop() address?: string;
  @Prop() contactName?: string;
  @Prop() contactPhone?: string;
  @Prop({ default: true }) active: boolean;
  @Prop() notes?: string;
  @Prop() createdBy?: string;
}

export const ProjectSiteSchema = SchemaFactory.createForClass(ProjectSite);
ProjectSiteSchema.index({ companyId: 1, branchId: 1, name: 1 });
ProjectSiteSchema.index({ companyId: 1, active: 1 });
