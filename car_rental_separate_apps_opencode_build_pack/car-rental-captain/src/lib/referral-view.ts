/**
 * Pure captain referral view helpers (P1.2). Server state only — clients
 * never compute qualification or rewards.
 */

export interface CaptainReferralEvent {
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

export interface CaptainReferralShare {
  code: string;
  deepLink: string;
  message: string;
}

export interface CaptainReferralSummary {
  code: string;
  deepLink: string;
  shareMessage: string;
  share: CaptainReferralShare;
  invitedCount: number;
  pendingCount: number;
  qualifiedCount: number;
  rewardedCount: number;
  totalRewardedPaise: number;
  joiningBonusPaise: number;
  captainQualifyTrips: number;
  captainQualifyWindowDays: number;
  events: CaptainReferralEvent[];
}

export function referralStatusLabel(status: string): string {
  switch (String(status ?? '').trim().toLowerCase()) {
    case 'pending':
      return 'In progress';
    case 'qualified':
      return 'Qualified';
    case 'rewarded':
      return 'Reward credited';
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

/** Progress copy for a pending event (zone from server snapshot values). */
export function referralProgressLabel(event: CaptainReferralEvent): string {
  if (event.status === 'rewarded') return 'Reward credited';
  if (event.status === 'rejected') {
    return event.rejectionReason === 'QUALIFICATION_WINDOW_EXPIRED'
      ? 'Qualification window expired'
      : 'Not eligible';
  }
  const required = Math.max(1, Number(event.qualificationRequired) || 1);
  const progress = Math.max(0, Number(event.qualificationProgress) || 0);
  if (String(event.refereeType).toLowerCase() === 'customer') {
    return progress >= 1 ? 'First paid ride completed' : 'Waiting for first paid ride';
  }
  return `${Math.min(progress, required)} of ${required} trips`;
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
