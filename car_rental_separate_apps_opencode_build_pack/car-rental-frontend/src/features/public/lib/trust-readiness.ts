/**
 * Trust/readiness filter contract (Chunk 1.7) shared by picker, cards and detail.
 * Every flag maps to an explicit backend source (see marketplace-trust-readiness.ts).
 */
export type TrustReadinessKey = 'rcVerified' | 'zeroDeposit' | 'freeCancellation' | 'liveGps' | 'instantBook';

export const TRUST_READINESS_OPTIONS: {
  key: TrustReadinessKey;
  label: string;
  hint: string;
}[] = [
  { key: 'rcVerified', label: 'RC/Insurance Verified', hint: 'Active RC + insurance documents on file' },
  { key: 'zeroDeposit', label: 'Zero Deposit', hint: 'No security deposit required' },
  { key: 'freeCancellation', label: 'Free Cancellation', hint: 'Seller policy offers a free-cancel window' },
  { key: 'liveGps', label: 'Live GPS Tracked', hint: 'Vehicle has active live GPS tracking' },
  { key: 'instantBook', label: 'Instant Book', hint: 'Booking confirms instantly' },
];

export const TRUST_FLAG_LABELS: Record<string, string> = {
  verified_seller: 'Verified seller',
  insured: 'Insured',
  verified_vehicle: 'Verified vehicle',
  top_rated: 'Top rated',
  rc_insurance_verified: 'RC/Insurance Verified',
  zero_deposit: 'Zero Deposit',
  free_cancellation: 'Free Cancellation',
  live_gps_tracked: 'Live GPS Tracked',
  instant_book: 'Instant Book',
};

export function trustFlagLabel(flag: string): string {
  return TRUST_FLAG_LABELS[flag] || flag;
}
