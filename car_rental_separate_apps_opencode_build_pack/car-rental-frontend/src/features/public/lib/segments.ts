/** Operator segment metadata shared by segments rails, filters and banners (P7.1). */
export type SegmentType = 'tenant' | 'sub_vendor' | 'independent';

export const SEGMENT_LABELS: Record<string, string> = {
  tenant: 'Rental companies',
  sub_vendor: 'Partner fleets',
  independent: 'Owner-operators',
};

export const SEGMENT_BLURBS: Record<string, string> = {
  tenant: 'Verified multi-branch rental fleets',
  sub_vendor: 'Fleets operated by partner sub-vendors',
  independent: 'Independent local owners',
};

export const SEGMENT_SHORT_LABELS: Record<string, string> = {
  tenant: 'Rental company',
  sub_vendor: 'Partner fleet',
  independent: 'Owner-operator',
};

export function sellerTypeLabel(type?: string): string {
  if (!type) return '';
  return SEGMENT_LABELS[type] || type.replace(/_/g, ' ');
}
