import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import { ENGAGEMENT_CHANNEL_POLICIES, ENGAGEMENT_SUBJECT_TYPES } from '../engagement-push.rules';

export type SmsFallbackLogDocument = HydratedDocument<SmsFallbackLog>;

export const SMS_FALLBACK_LOG_CHANNELS = ['sms', 'whatsapp'] as const;
export const SMS_FALLBACK_LOG_STATUSES = ['sent', 'failed', 'blocked', 'skipped'] as const;

/**
 * SMS/WhatsApp fallback guardrail audit log (Phase 1, collection
 * `sms_fallback_logs`). Tracks critical-only fallback attempts, policy
 * blocks, daily per-user cap and monthly tenant budget spend. Never stores
 * raw phone numbers; only hashes/metadata.
 *
 * Collection + index names/keys MUST match
 * `src/rides/schemas/rides-index-manifest.ts` (`sms_fallback_logs`).
 */
@Schema({ timestamps: true, collection: 'sms_fallback_logs' })
export class SmsFallbackLog {
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true, enum: [...ENGAGEMENT_SUBJECT_TYPES] }) subjectType: string;
  @Prop({ required: true }) subjectId: string;
  @Prop() templateId?: string;
  @Prop({ required: true }) eventType: string;
  @Prop({ required: true }) dedupeKey: string;

  @Prop({ required: true, enum: [...SMS_FALLBACK_LOG_CHANNELS], default: 'sms' }) channel: string;
  @Prop({ required: true, enum: [...SMS_FALLBACK_LOG_STATUSES], default: 'sent' }) status: string;
  @Prop() reason?: string;
  @Prop() criticalKind?: string;
  @Prop({ enum: [...ENGAGEMENT_CHANNEL_POLICIES] }) channelPolicy?: string;

  @Prop() phoneHash?: string;
  @Prop() provider?: string;
  @Prop() providerMessageId?: string;
  @Prop({ default: 0, min: 0 }) costPaise: number;

  @Prop({ required: true }) istDate: string;
  @Prop({ required: true }) istMonthKey: string;
  @Prop({ type: Date }) sentAt?: Date;
  @Prop({ type: Object, default: {} }) metadata: Record<string, any>;
  createdAt?: Date;
  updatedAt?: Date;
}

export const SmsFallbackLogSchema = SchemaFactory.createForClass(SmsFallbackLog);

// Keep index names/keys in sync with rides-index-manifest.ts (`sms_fallback_logs`).
SmsFallbackLogSchema.index(
  { dedupeKey: 1 },
  { unique: true, name: 'ux_sms_fallback_logs_dedupe_key' },
);
SmsFallbackLogSchema.index(
  { subjectType: 1, subjectId: 1, istDate: 1 },
  { name: 'ix_sms_fallback_logs_subject_date' },
);
SmsFallbackLogSchema.index(
  { companyId: 1, istMonthKey: 1 },
  { name: 'ix_sms_fallback_logs_company_month' },
);
