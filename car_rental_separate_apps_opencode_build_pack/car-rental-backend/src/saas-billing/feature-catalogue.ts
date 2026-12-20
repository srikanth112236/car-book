/**
 * Single source of truth for every plan feature, usage limit and recommended
 * tier default.
 *
 * Backend enforcement (FeatureGuard / QuotaService), SuperAdmin plan matrix,
 * SuperAdmin tenant-entitlement editor and the tenant "Plan & usage" screen
 * all read this catalogue (the UI through the API payload). Adding a feature
 * or limit here makes it appear in every matrix/editor automatically; code
 * still opts into enforcement with @RequireFeature(key) / assertCanAdd().
 */

export type FeatureCatalogueFeature = {
  key: string;
  label: string;
  description: string;
  category: string;
};

export type FeatureCatalogueLimit = {
  key: string;
  label: string;
  hint: string;
  unlimited: boolean;
  /** Key stored in tenant.limitOverrides; omitted when not enforced per tenant. */
  overrideKey?: string;
  /** Key returned in QuotaService.snapshot().usage; omitted when not metered. */
  usageKey?: string;
};

export type FeatureCataloguePayload = {
  version: number;
  features: FeatureCatalogueFeature[];
  limits: FeatureCatalogueLimit[];
};

export type RecommendedPlanCatalogue = {
  limits: Record<string, number>;
  features: Record<string, boolean>;
};

export const FEATURE_CATALOGUE_VERSION = 1;

export const SUBSCRIPTION_FEATURES: readonly FeatureCatalogueFeature[] = [
  {
    key: 'crmBookings',
    label: 'CRM, quotes and bookings',
    description: 'Customer records, enquiries, quotes, bookings and inspections.',
    category: 'Core operations',
  },
  {
    key: 'assetClasses10',
    label: 'Up to 10 asset types',
    description: 'Up to 10 vehicle asset types with dynamic forms and fleet operations.',
    category: 'Core operations',
  },
  {
    key: 'compliance',
    label: 'Compliance and renewals',
    description: 'Document expiry tracking, renewal alerts and safety paperwork.',
    category: 'Core operations',
  },
  {
    key: 'rateCardsAvailability',
    label: 'Rate cards and availability',
    description: 'Rate cards, packages, calendars and availability checks.',
    category: 'Core operations',
  },
  {
    key: 'dispatchDriverDuty',
    label: 'Dispatch and driver duty',
    description: 'Dispatch board, relay trips, AI route and shift optimiser, driver duty.',
    category: 'Core operations',
  },
  {
    key: 'customerPortal',
    label: 'Customer portal',
    description: 'Customer self-service portal with bookings, payments and invoices.',
    category: 'Customer experience',
  },
  {
    key: 'onlinePayments',
    label: 'Online payments',
    description: 'Razorpay online payment collection and payment links.',
    category: 'Payments & compliance',
  },
  {
    key: 'gstInvoices',
    label: 'GST invoices',
    description: 'GST-compliant invoices, e-invoicing reconciliation and expenses.',
    category: 'Payments & compliance',
  },
  {
    key: 'eInvoiceEway',
    label: 'E-invoice and e-way bill',
    description: 'E-invoice and e-way bill generation support.',
    category: 'Payments & compliance',
  },
  {
    key: 'whatsappSms',
    label: 'WhatsApp and SMS',
    description: 'WhatsApp and SMS messaging, campaigns and Meta lead ads.',
    category: 'Communication & integrations',
  },
  {
    key: 'apiWebhooks',
    label: 'App connections',
    description: 'API keys, outbound webhooks and connected apps.',
    category: 'Communication & integrations',
  },
  {
    key: 'multiBranch',
    label: 'Multiple branches',
    description: 'Multiple branches and location-scoped operations.',
    category: 'Scale & enterprise',
  },
  {
    key: 'customBranding',
    label: 'Your own branding',
    description: 'Custom company branding across the workspace.',
    category: 'Scale & enterprise',
  },
  {
    key: 'sso',
    label: 'Single sign-on',
    description: 'Single sign-on and enterprise identity provider integration.',
    category: 'Scale & enterprise',
  },
  {
    key: 'dedicatedAccountManager',
    label: 'Dedicated account manager',
    description: 'Dedicated account manager and priority support.',
    category: 'Scale & enterprise',
  },
  {
    key: 'rewards',
    label: 'Rewards programme',
    description: 'Loyalty points and reward programme.',
    category: 'Growth & loyalty',
  },
  {
    key: 'referrals',
    label: 'Referral programme',
    description: 'Referral programme and reward tracking.',
    category: 'Growth & loyalty',
  },
  {
    key: 'marketplace',
    label: 'Marketplace',
    description: 'Seller onboarding, marketplace listings, public catalog and settlements.',
    category: 'Growth & loyalty',
  },
];

export const SUBSCRIPTION_LIMITS: readonly FeatureCatalogueLimit[] = [
  {
    key: 'maxLocations',
    label: 'Branches / locations',
    hint: 'Offices and pickup points you can run',
    unlimited: false,
    overrideKey: 'branches',
    usageKey: 'branch',
  },
  {
    key: 'maxVehicles',
    label: 'Vehicles',
    hint: 'Cars, bikes and other assets you can list',
    unlimited: true,
    overrideKey: 'vehicles',
    usageKey: 'vehicle',
  },
  {
    key: 'maxDrivers',
    label: 'Drivers',
    hint: 'Driver profiles you can add',
    unlimited: true,
    overrideKey: 'drivers',
    usageKey: 'driver',
  },
  {
    key: 'maxStaff',
    label: 'Staff accounts',
    hint: 'People who can sign in to this workspace',
    unlimited: true,
    overrideKey: 'staff',
    usageKey: 'staff',
  },
  {
    key: 'maxBookingsPerMonth',
    label: 'Bookings / month',
    hint: 'New bookings you can take each month',
    unlimited: true,
    overrideKey: 'bookingsPerMonth',
    usageKey: 'booking',
  },
  {
    key: 'maxCustomers',
    label: 'Customers',
    hint: 'Customer records you can keep',
    unlimited: true,
    overrideKey: 'customers',
    usageKey: 'customer',
  },
  {
    key: 'maxLeads',
    label: 'Leads',
    hint: 'Enquiries you can track in the sales pipeline',
    unlimited: true,
    overrideKey: 'leads',
    usageKey: 'lead',
  },
  {
    key: 'storageMb',
    label: 'Storage (MB)',
    hint: 'Photos and documents uploaded to the workspace',
    unlimited: true,
  },
  {
    key: 'apiCallsPerMonth',
    label: 'API calls / month',
    hint: 'API and integration calls each month',
    unlimited: true,
  },
];

const ALL_FEATURES_ON: Record<string, boolean> = Object.fromEntries(
  SUBSCRIPTION_FEATURES.map((feature) => [feature.key, true]),
);

export const RECOMMENDED: Record<string, RecommendedPlanCatalogue> = {
  starter_single: {
    limits: {
      maxLocations: 1,
      maxVehicles: 50,
      maxDrivers: 10,
      maxStaff: 5,
      maxBookingsPerMonth: 500,
      maxCustomers: 1000,
      maxLeads: 500,
      storageMb: 10240,
      apiCallsPerMonth: 100000,
    },
    features: {
      crmBookings: true,
      assetClasses10: true,
      compliance: true,
      rateCardsAvailability: true,
      customerPortal: true,
      gstInvoices: true,
    },
  },
  pro_multi: {
    limits: {
      maxLocations: 5,
      maxVehicles: 250,
      maxDrivers: 50,
      maxStaff: 20,
      maxBookingsPerMonth: 5000,
      maxCustomers: 10000,
      maxLeads: 5000,
      storageMb: 102400,
      apiCallsPerMonth: 1000000,
    },
    features: {
      crmBookings: true,
      assetClasses10: true,
      compliance: true,
      rateCardsAvailability: true,
      dispatchDriverDuty: true,
      customerPortal: true,
      onlinePayments: true,
      gstInvoices: true,
      whatsappSms: true,
      apiWebhooks: true,
      multiBranch: true,
      customBranding: true,
      rewards: true,
      referrals: true,
    },
  },
  gold_multi: {
    limits: {
      maxLocations: 10,
      maxVehicles: 1000,
      maxDrivers: 250,
      maxStaff: 100,
      maxBookingsPerMonth: 50000,
      maxCustomers: 100000,
      maxLeads: 50000,
      storageMb: 1048576,
      apiCallsPerMonth: 10000000,
    },
    features: {
      crmBookings: true,
      assetClasses10: true,
      compliance: true,
      rateCardsAvailability: true,
      dispatchDriverDuty: true,
      customerPortal: true,
      onlinePayments: true,
      gstInvoices: true,
      eInvoiceEway: true,
      whatsappSms: true,
      apiWebhooks: true,
      multiBranch: true,
      customBranding: true,
      rewards: true,
      referrals: true,
    },
  },
  enterprise_unlimited: {
    limits: {
      maxLocations: 999,
      maxVehicles: 0,
      maxDrivers: 0,
      maxStaff: 0,
      maxBookingsPerMonth: 0,
      maxCustomers: 0,
      maxLeads: 0,
      storageMb: 0,
      apiCallsPerMonth: 0,
    },
    features: ALL_FEATURES_ON,
  },
};

export const KNOWN_FEATURE_KEYS: ReadonlySet<string> = new Set(
  SUBSCRIPTION_FEATURES.map((feature) => feature.key),
);

const FEATURE_BY_KEY = new Map<string, FeatureCatalogueFeature>(
  SUBSCRIPTION_FEATURES.map((feature) => [feature.key, feature]),
);
const LIMIT_BY_KEY = new Map<string, FeatureCatalogueLimit>(
  SUBSCRIPTION_LIMITS.map((limit) => [limit.key, limit]),
);
const LIMIT_BY_USAGE_KEY = new Map<string, FeatureCatalogueLimit>(
  SUBSCRIPTION_LIMITS.filter((limit) => limit.usageKey).map((limit) => [limit.usageKey as string, limit]),
);

/** Client-safe snapshot (no server-only code or mutable module state). */
export function getFeatureCataloguePayload(): FeatureCataloguePayload {
  return {
    version: FEATURE_CATALOGUE_VERSION,
    features: SUBSCRIPTION_FEATURES.map((feature) => ({ ...feature })),
    limits: SUBSCRIPTION_LIMITS.map((limit) => ({ ...limit })),
  };
}

export function findFeatureByKey(key: string): FeatureCatalogueFeature | undefined {
  return FEATURE_BY_KEY.get(String(key || ''));
}

export function findLimitByKey(key: string): FeatureCatalogueLimit | undefined {
  return LIMIT_BY_KEY.get(String(key || ''));
}

export function findLimitByUsageKey(usageKey: string): FeatureCatalogueLimit | undefined {
  return LIMIT_BY_USAGE_KEY.get(String(usageKey || ''));
}

/**
 * Accept either the plan column key (`maxVehicles`) or the canonical
 * tenant-override key (`vehicles`, used by QuotaService) and return the
 * canonical key to persist. `monthlyRevenueINR` is the trial revenue cap.
 */
export function canonicalLimitOverrideKey(rawKey: string): string | null {
  const key = String(rawKey || '').trim();
  if (!key) return null;
  if (key === 'monthlyRevenueINR') return key;
  const direct = LIMIT_BY_KEY.get(key);
  if (direct) return direct.overrideKey || direct.key;
  const byOverride = SUBSCRIPTION_LIMITS.find((limit) => limit.overrideKey === key);
  if (byOverride) return byOverride.overrideKey as string;
  return null;
}

/**
 * Read a tenant limit override from either the canonical override key or the
 * plan column key. Undefined means "inherit the plan/trial default".
 */
export function resolveLimitOverride(
  overrides: Record<string, any> | undefined | null,
  limit: FeatureCatalogueLimit,
): number | undefined {
  if (!overrides) return undefined;
  const keys = [limit.overrideKey, limit.key].filter(Boolean) as string[];
  for (const key of keys) {
    const value = overrides[key];
    if (value === undefined || value === null) continue;
    const numeric = Number(value);
    if (Number.isFinite(numeric) && numeric >= 0) return numeric;
  }
  return undefined;
}
