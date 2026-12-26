import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import {
  ENGAGEMENT_CHANNEL_POLICIES,
  ENGAGEMENT_TOPIC_KEYS,
} from '../engagement-push.rules';

export type EngagementTemplateConfigDocument = HydratedDocument<EngagementTemplateConfig>;

/**
 * Tenant-scoped template enable/disable + channel policy config (Phase 1,
 * collection `engagement_template_configs`). Admin PWA toggles these without
 * redeploy; SMS fallback defaults OFF for every engagement template.
 *
 * Collection + index names/keys MUST match
 * `src/rides/schemas/rides-index-manifest.ts` (`engagement_template_configs`).
 */
@Schema({ timestamps: true, collection: 'engagement_template_configs' })
export class EngagementTemplateConfig {
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true }) templateId: string;
  @Prop({ enum: [...ENGAGEMENT_TOPIC_KEYS] }) topic?: string;

  @Prop({ default: true }) enabled: boolean;
  @Prop({ default: false }) smsFallbackEnabled: boolean;
  @Prop({
    required: true,
    enum: [...ENGAGEMENT_CHANNEL_POLICIES],
    default: 'in_app_fcm',
  })
  channelPolicy: string;

  @Prop() updatedBy?: string;
  @Prop({ default: 1, min: 1 }) version: number;
  createdAt?: Date;
  updatedAt?: Date;
}

export const EngagementTemplateConfigSchema = SchemaFactory.createForClass(EngagementTemplateConfig);

// Keep index names/keys in sync with rides-index-manifest.ts (`engagement_template_configs`).
EngagementTemplateConfigSchema.index(
  { companyId: 1, templateId: 1 },
  { unique: true, name: 'ux_engagement_template_configs_company_template' },
);
EngagementTemplateConfigSchema.index(
  { companyId: 1, enabled: 1 },
  { name: 'ix_engagement_template_configs_company_enabled' },
);
