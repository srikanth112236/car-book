import { SetMetadata } from '@nestjs/common';

export const FEATURE_KEY = 'feature';
/** Require a developer-controlled feature flag (enforced server-side). */
export const RequireFeature = (flag: string) => SetMetadata(FEATURE_KEY, flag);
