import * as SecureStore from 'expo-secure-store';

const STORAGE_KEY = 'wh_customer_promo_cooldown_v1';
const GLOBAL_COOLDOWN_MS = 3 * 60 * 60 * 1000; // 3 hours between passive promo modals
const PER_TEMPLATE_COOLDOWN_MS = 24 * 60 * 60 * 1000; // 24 hours per templateId
const MAX_TRACKED_TEMPLATES = 40;

type CooldownLedger = {
  lastGlobalShownAt?: number;
  byTemplate: Record<string, number>;
};

async function readLedger(): Promise<CooldownLedger> {
  try {
    const raw = await SecureStore.getItemAsync(STORAGE_KEY);
    if (!raw) return { byTemplate: {} };
    const parsed = JSON.parse(raw) as Partial<CooldownLedger>;
    return {
      lastGlobalShownAt:
        typeof parsed.lastGlobalShownAt === 'number' && Number.isFinite(parsed.lastGlobalShownAt)
          ? parsed.lastGlobalShownAt
          : undefined,
      byTemplate:
        parsed.byTemplate && typeof parsed.byTemplate === 'object' ? parsed.byTemplate : {},
    };
  } catch {
    return { byTemplate: {} };
  }
}

async function writeLedger(ledger: CooldownLedger): Promise<void> {
  try {
    const entries = Object.entries(ledger.byTemplate)
      .filter(([, ts]) => typeof ts === 'number' && Number.isFinite(ts))
      .sort((a, b) => b[1] - a[1])
      .slice(0, MAX_TRACKED_TEMPLATES);
    await SecureStore.setItemAsync(
      STORAGE_KEY,
      JSON.stringify({
        lastGlobalShownAt: ledger.lastGlobalShownAt,
        byTemplate: Object.fromEntries(entries),
      }),
    );
  } catch {
    /* cooldown persistence is best-effort */
  }
}

export async function canAutoShowPromo(templateId: string, nowMs = Date.now()): Promise<boolean> {
  if (!templateId) return false;
  const ledger = await readLedger();
  if (
    typeof ledger.lastGlobalShownAt === 'number' &&
    nowMs - ledger.lastGlobalShownAt < GLOBAL_COOLDOWN_MS
  ) {
    return false;
  }
  const lastTemplateAt = ledger.byTemplate[templateId];
  if (typeof lastTemplateAt === 'number' && nowMs - lastTemplateAt < PER_TEMPLATE_COOLDOWN_MS) {
    return false;
  }
  return true;
}

export async function markPromoShown(templateId: string, nowMs = Date.now()): Promise<void> {
  if (!templateId) return;
  const ledger = await readLedger();
  ledger.lastGlobalShownAt = nowMs;
  ledger.byTemplate[templateId] = nowMs;
  await writeLedger(ledger);
}
