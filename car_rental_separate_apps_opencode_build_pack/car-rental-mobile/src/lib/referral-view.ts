/**
 * Pure customer referral view helpers (P1.2). Server state only — clients
 * never compute qualification or rewards. Customer rewards credit as
 * ride-discount balances drawn by the v3 discount engine.
 */

export interface CustomerReferralEvent {
  eventId: string;
  code: string;
  referrerType: string;
  refereeType: string;
  relation: string;
  status: string;
  qualificationRule: string;
  qualificationProgress: number;
  qualificationRequired: number;
  referrerRewardPaise: number;
  refereeRewardPaise: number;
  qualifiedAt?: string;
  rewardedAt?: string;
  rejectionReason?: string;
  createdAt: string;
}

export interface CustomerReferralShare {
  code: string;
  deepLink: string;
  message: string;
}

export interface CustomerReferralSummary {
  code: string;
  deepLink: string;
  shareMessage: string;
  share: CustomerReferralShare;
  invitedCount: number;
  pendingCount: number;
  qualifiedCount: number;
  rewardedCount: number;
  totalRewardedPaise: number;
  joiningBonusPaise: number;
  captainQualifyTrips: number;
  captainQualifyWindowDays: number;
  events: CustomerReferralEvent[];
}

export function referralStatusLabel(status: string): string {
  switch (String(status ?? '').trim().toLowerCase()) {
    case 'pending':
      return 'In progress';
    case 'qualified':
      return 'Qualified';
    case 'rewarded':
      return 'Bonus credited';
    case 'rejected':
      return 'Not eligible';
    default:
      return String(status ?? '').replace(/_/g, ' ');
  }
}

export function referralStatusTone(status: string): 'emerald' | 'amber' | 'neutral' {
  const key = String(status ?? '').trim().toLowerCase();
  if (key === 'rewarded') return 'emerald';
  if (key === 'pending' || key === 'qualified') return 'amber';
  return 'neutral';
}

export function referralProgressLabel(event: CustomerReferralEvent): string {
  if (event.status === 'rewarded') return 'Bonus credited to rides';
  if (event.status === 'rejected') {
    return event.rejectionReason === 'QUALIFICATION_WINDOW_EXPIRED'
      ? 'Qualification window expired'
      : 'Not eligible';
  }
  const required = Math.max(1, Number(event.qualificationRequired) || 1);
  const progress = Math.max(0, Number(event.qualificationProgress) || 0);
  if (String(event.refereeType).toLowerCase() === 'captain') {
    return `${Math.min(progress, required)} of ${required} trips`;
  }
  return progress >= 1 ? 'First paid ride completed' : 'Waiting for first paid ride';
}

export function normalizeReferralCodeInput(value: string): string {
  return String(value ?? '')
    .toUpperCase()
    .replace(/[-\s]/g, '')
    .slice(0, 32);
}

export function isValidReferralCodeInput(value: string): boolean {
  return /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8}$/.test(normalizeReferralCodeInput(value));
}
