/**
 * Plain-English names for plan features. Keep these in one place so plan
 * screens, upgrade prompts and access messages never show internal keys.
 */
export const FEATURE_LABELS: Record<string, string> = {
  crmBookings: 'CRM, quotes and bookings',
  assetClasses10: 'Up to 10 asset types',
  compliance: 'Compliance and renewals',
  rateCardsAvailability: 'Rate cards and availability',
  dispatchDriverDuty: 'Dispatch and driver duty',
  customerPortal: 'Customer portal',
  onlinePayments: 'Online payments',
  gstInvoices: 'GST invoices',
  eInvoiceEway: 'E-invoice and e-way bill',
  whatsappSms: 'WhatsApp and SMS',
  apiWebhooks: 'App connections',
  multiBranch: 'Multiple branches',
  customBranding: 'Your own branding',
  sso: 'Single sign-on',
  dedicatedAccountManager: 'Dedicated account manager',
  rewards: 'Rewards programme',
  referrals: 'Referral programme',
};

export function featureLabel(key?: string): string {
  if (!key) return 'This feature';
  return FEATURE_LABELS[key] ?? 'This feature';
}
