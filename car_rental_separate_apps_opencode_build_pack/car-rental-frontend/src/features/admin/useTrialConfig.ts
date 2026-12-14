import { useEffect, useState } from 'react';
import { api } from '@/lib/api-client';

export interface TrialConfig {
  trialDurationDays: number;
  trialFeeAmountINR: number;
}

const FALLBACK: TrialConfig = { trialDurationDays: 7, trialFeeAmountINR: 11 };

export function normalizeTrialConfig(value?: Partial<TrialConfig> | null): TrialConfig {
  return {
    trialDurationDays: Number(value?.trialDurationDays) || FALLBACK.trialDurationDays,
    trialFeeAmountINR: Number(value?.trialFeeAmountINR ?? FALLBACK.trialFeeAmountINR),
  };
}

/**
 * The platform trial fee/duration is server-configured. Marketing copy must
 * render these values instead of hardcoding them.
 */
export function useTrialConfig(): TrialConfig {
  const [config, setConfig] = useState<TrialConfig>(FALLBACK);
  useEffect(() => {
    let cancelled = false;
    api<TrialConfig>('/saas/trial-config')
      .then((value) => {
        if (cancelled || !value) return;
        setConfig(normalizeTrialConfig(value));
      })
      .catch(() => null);
    return () => {
      cancelled = true;
    };
  }, []);
  return config;
}
