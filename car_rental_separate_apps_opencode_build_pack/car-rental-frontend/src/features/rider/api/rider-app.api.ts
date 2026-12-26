import { apiUrl } from '@/lib/api-client';
import { RiderApiError, newRiderIdempotencyKey } from './rider-availability.api';

export { RiderApiError, newRiderIdempotencyKey };

// ---------------------------------------------------------------------------
// Rider PWA API response/request view types (Chunk 5.10)
// ---------------------------------------------------------------------------

export interface RiderMeView {
  riderId: string;
  fullName?: string;
  phoneMasked: string;
  email?: string;
  onboardingStatus?: string;
  kycStatus?: string;
  availabilityStatus?: string;
  canGoOnline?: boolean;
  blockingReasons?: string[];
  city?: string;
  zoneIds?: string[];
  vehicleClasses?: string[];
  emergencyContactName?: string;
  emergencyContactPhoneMasked?: string;
  documentsVerified?: boolean;
  documentsExpireAt?: string;
  kycVerifiedAt?: string;
  activeVehicleId?: string;
  shiftSelfieVerified?: boolean;
  shiftSelfieVerifiedAt?: string;
  shiftSelfieExpiresAt?: string;
}

export interface RiderAuthSessionView {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  riderId: string;
  isNewRider?: boolean;
  onboardingStatus?: string;
}

export interface RiderOtpRequestView {
  requestId: string;
  expiresAt: string;
  channel: 'sms' | 'whatsapp';
  resendAfterSec: number;
}

export interface RiderDocumentView {
  documentId: string;
  type: string;
  status: string;
  expiresAt?: string;
  numberMasked?: string;
  rejectionReason?: string;
  expiryState?: 'valid' | 'expiring_soon' | 'expired' | 'not_applicable';
  daysUntilExpiry?: number;
  verifiedAt?: string;
  uploadedAt?: string;
  manualReview?: boolean;
  verificationProvider?: string;
}

export interface RiderVehicleView {
  vehicleId: string;
  vehicleClass: string;
  registrationNumber: string;
  capacityKg: number;
  capacityCbm?: number;
  status: string;
}

export interface RiderEarningsSummaryView {
  today?: number;
  week?: number;
  month?: number;
  completedJobs?: number;
  rating?: number;
  acceptanceRate?: number;
  completionRate?: number;
  planStatus?: string;
  nextRenewalAt?: string;
  currency?: string;
  availableBalance?: number;
  lifetimeEarnings?: number;
  lifetimePenalties?: number;
  totalPaidOut?: number;
  planCode?: string;
}

export interface RiderLedgerEntryView {
  entryId: string;
  type: string;
  amount: number;
  balanceAfter: number;
  jobId?: string;
  createdAt: string;
  direction?: string;
  currency?: string;
  referenceType?: string;
  referenceId?: string;
  penaltyId?: string;
  payoutId?: string;
  reversalOfEntryId?: string;
  description?: string;
  createdBy?: string;
  snapshot?: Record<string, any>;
}

export interface RiderMilestoneView {
  id: string;
  category: 'lifetime' | 'weekly' | 'quality' | string;
  title: string;
  description: string;
  metric: 'completed_jobs' | 'weekly_jobs' | 'rating' | string;
  unit: string;
  current: number;
  target: number;
  progressPct: number;
  achieved: boolean;
  badge: string;
  currentRating?: number;
  ratingCount?: number;
  ratingsRequired?: number;
}

export interface RiderMilestonesSummaryView {
  total: number;
  achieved: number;
  completedJobs: number;
  weeklyJobs: number;
  rating?: number;
  ratingCount: number;
  nextMilestoneId?: string;
  nextMilestoneTitle?: string;
}

export interface RiderMilestonesView {
  generatedAt: string;
  timezone: string;
  summary: RiderMilestonesSummaryView;
  milestones: RiderMilestoneView[];
}

export interface RiderCommissionSlabTierView {
  slab: number;
  fromRide: number;
  toRide?: number | null;
  rateBps: number;
  ratePercent?: number;
  current?: boolean;
}

export interface RiderCommissionCurrentView {
  istDate?: string;
  todayCount?: number;
  todayRideCount?: number;
  todayQualifyingJobCount?: number;
  nextTripNumber?: number;
  rateBps?: number;
  baseRateBps?: number;
  slabNumber?: number;
  freeDayActive?: boolean;
  freeDayCreditsAvailable?: number;
  slabs?: RiderCommissionSlabTierView[];
  nextSlabFromRide?: number;
  ridesToNextSlab?: number;
  generatedAt?: string;
}

export interface RiderRewardRuleProgressView {
  ruleId: string;
  code: string;
  title: string;
  description?: string;
  metric: string;
  periodType: string;
  periodKey?: string;
  resetsAt?: string;
  countdownSeconds?: number;
  current: number;
  target: number;
  minSample?: number;
  sampleMet?: boolean;
  progressPct: number;
  achieved: boolean;
  rewardType: string;
  rewardValuePaise?: number;
  rewardDays?: number;
  minAcceptanceRateBps?: number;
  maxCancelRateBps?: number;
  acceptanceRateBps?: number;
  cancelRateBps?: number;
  gateMet?: boolean;
  gateFailureReason?: string;
  creditExpiryDays?: number;
  grantId?: string;
  grantStatus?: string;
}

export interface RiderFreeDayCreditView {
  creditId: string;
  status: string;
  sourceRuleId?: string;
  sourcePeriodKey?: string;
  usedIstDate?: string;
  commissionSavedPaise?: number;
  grantedAt?: string;
  expiresAt?: string;
  usedAt?: string;
}

export interface RiderFreeDayActivationView {
  activationId: string;
  istDate: string;
  status: string;
  activatedAt?: string;
  closedAt?: string;
  commissionSavedPaise?: number;
  coveredRideIds?: string[];
  coveredJobIds?: string[];
}

export interface RiderFreeDayWalletView {
  istDate?: string;
  availableCount?: number;
  availableCredits?: RiderFreeDayCreditView[];
  activeToday?: RiderFreeDayActivationView;
  activations?: RiderFreeDayActivationView[];
  history?: RiderFreeDayCreditView[];
  totalCommissionSavedPaise?: number;
  generatedAt?: string;
}

export interface RiderFreeDayActivationResultView {
  ok?: boolean;
  replayed?: boolean;
  activation?: RiderFreeDayActivationView;
  credit?: RiderFreeDayCreditView;
  retroRefundPaise?: number;
  wallet?: RiderFreeDayWalletView;
}

export interface RiderRewardGrantView {
  grantId: string;
  ruleId?: string;
  ruleCode?: string;
  periodType?: string;
  periodKey?: string;
  rewardType?: string;
  rewardValuePaise?: number;
  rewardDays?: number;
  status?: string;
  grantedAt?: string;
  createdAt?: string;
}

export interface RiderRewardsSnapshotView {
  asOf?: string;
  commission?: RiderCommissionCurrentView;
  rules?: RiderRewardRuleProgressView[];
  freeDays?: RiderFreeDayWalletView;
  recentGrants?: RiderRewardGrantView[];
  bonusEarnedPaise?: number;
  commissionSavedPaise?: number;
  totalEarnedPaise?: number;
  freeDayActive?: boolean;
  nextResetAt?: string;
}

export interface RiderPayoutView {
  payoutId: string;
  amount: number;
  status: string;
  createdAt: string;
  reference?: string;
  batchId?: string;
  method?: string;
  periodFrom?: string;
  periodTo?: string;
  provider?: string;
  devMode?: boolean;
  disclosure?: string;
}

export interface RiderPenaltyView {
  penaltyId: string;
  riderId: string;
  type: string;
  amount: number;
  status: string;
  reason?: string;
  evidenceRefs?: string[];
  cooldownMinutes?: number;
  cooldownUntil?: string;
  appealReason?: string;
  appealSubmittedAt?: string;
  appealResolvedAt?: string;
  appealResolvedBy?: string;
  appealResolutionNote?: string;
  ledgerEntryId?: string;
  reversalEntryId?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface RiderPlanView {
  planId?: string;
  code: string;
  name: string;
  durationType: string;
  durationHours?: number;
  price: number;
  gstPct: number;
  taxAmount?: number;
  totalPrice?: number;
  vehicleClasses?: string[];
  zoneIds?: string[];
  jobQuotaFairUse?: number;
  commissionRate?: number;
  priorityDispatchWeight?: number;
  autoRenewAllowed?: boolean;
  gracePeriodHours?: number;
  refundPolicy?: string;
  active?: boolean;
}

export interface RiderSubscriptionView {
  subscriptionId: string;
  planCode: string;
  status: string;
  startsAt: string;
  endsAt: string;
  graceEndsAt?: string;
  autoRenew?: boolean;
  jobsUsed?: number;
  jobQuota?: number;
  fairUseRemaining?: number;
  fairUseExhausted?: boolean;
  fairUseOverLimit?: boolean;
  planName?: string;
  durationType?: string;
  price?: number;
  gstPct?: number;
  taxAmount?: number;
  totalAmount?: number;
  paymentStatus?: string;
  gateway?: string;
  devMode?: boolean;
  live?: boolean;
  disclosure?: string;
  renewalCount?: number;
  cancelAtPeriodEnd?: boolean;
  cancelReason?: string;
  failureReason?: string;
  invoiceId?: string;
  vehicleClasses?: string[];
  zoneIds?: string[];
  refundPolicy?: string;
}

export interface RiderInvoiceView {
  invoiceId: string;
  invoiceNumber: string;
  amount: number;
  tax: number;
  status: string;
  issuedAt: string;
  subscriptionId?: string;
  planCode?: string;
  planName?: string;
  totalAmount?: number;
  baseAmount?: number;
  gateway?: string;
  paymentReference?: string;
  periodStart?: string;
  periodEnd?: string;
  paidAt?: string;
  failureReason?: string;
  kind?: string;
  devMode?: boolean;
  live?: boolean;
  disclosure?: string;
}

export interface RiderSelfieResultView {
  verified: boolean;
  reasonCode?: string;
  challengeNonce?: string;
}

export interface RiderNotificationView {
  notificationId: string;
  type: string;
  title: string;
  body?: string;
  createdAt: string;
  eventSeq?: number;
  read?: boolean;
}

export interface RiderActionAckView {
  ok: boolean;
  id?: string;
  status?: string;
  message?: string;
}

export interface RiderErrorPayload {
  code?: string;
  message?: string | string[];
  blockingReasons?: string[];
  [key: string]: unknown;
}

async function riderRequest<T>(
  path: string,
  init: RequestInit,
  token?: string,
): Promise<T> {
  const headers: Record<string, string> = {
    ...(init.body ? { 'Content-Type': 'application/json' } : {}),
    ...(token ? { Authorization: `Bearer ${String(token).trim()}` } : {}),
    ...((init.headers as Record<string, string> | undefined) ?? {}),
  };
  let response: Response;
  try {
    response = await fetch(`${apiUrl}${path}`, { ...init, headers });
  } catch {
    throw new RiderApiError(0, 'Cannot reach the rider service. Check your connection and retry.');
  }
  let payload: RiderErrorPayload | T | null = null;
  try {
    payload = (await response.json()) as RiderErrorPayload | T;
  } catch {
    /* empty or non-JSON body */
  }
  if (!response.ok) {
    const body = (payload ?? null) as RiderErrorPayload | null;
    const raw = body?.message;
    const message = Array.isArray(raw)
      ? raw.filter(Boolean).map(String).join(', ')
      : typeof raw === 'string' && raw.trim()
        ? raw.trim()
        : response.status === 401
          ? 'Rider session expired. Please sign in again.'
          : response.status === 429
            ? 'Too many requests. Please wait a moment and retry.'
            : `Request failed (${response.status})`;
    throw new RiderApiError(response.status, message, body?.code, body ?? undefined);
  }
  return payload as T;
}

function mutate<T>(
  method: 'POST' | 'PATCH',
  path: string,
  body: unknown,
  token: string | undefined,
  idempotencyKey?: string,
): Promise<T> {
  return riderRequest<T>(
    path,
    {
      method,
      body: JSON.stringify(body ?? {}),
      ...(idempotencyKey ? { headers: { 'Idempotency-Key': idempotencyKey } } : {}),
    },
    token,
  );
}

/**
 * Rider PWA API client (Chunk 5.10). Covers auth, onboarding/profile/docs/
 * vehicles, plan store, shift selfie/SOS/devices, earnings/ledger/payouts/
 * penalties/appeals and the inbox. Mutations carry caller-supplied
 * Idempotency-Keys (contract requirement where applicable).
 */
export const riderAppApi = {
  // ---- auth ---------------------------------------------------------------
  requestOtp: (body: { phone: string; deviceId: string; channel?: 'sms' | 'whatsapp' }) =>
    mutate<RiderOtpRequestView>('POST', '/rider/auth/otp/request', body, undefined),

  verifyOtp: (
    body: { phone: string; otp: string; deviceId: string; otpRequestId?: string; deviceInfo?: string },
    idempotencyKey: string,
  ) => mutate<RiderAuthSessionView>('POST', '/rider/auth/otp/verify', body, undefined, idempotencyKey),

  refresh: (body: { refreshToken: string; deviceId: string }) =>
    mutate<RiderAuthSessionView>('POST', '/rider/auth/refresh', body, undefined),

  logout: (token: string, body: { refreshToken?: string; allDevices?: boolean } = {}) =>
    mutate<RiderActionAckView>('POST', '/rider/auth/logout', body, token),

  // ---- profile / documents / vehicles ------------------------------------
  getMe: (token: string) => riderRequest<RiderMeView>('/rider/me', { method: 'GET' }, token),

  updateMe: (
    token: string,
    body: {
      fullName?: string;
      email?: string;
      city?: string;
      zoneIds?: string[];
      emergencyContact?: { name: string; phone: string };
    },
  ) => mutate<RiderMeView>('PATCH', '/rider/me', body, token),

  listDocuments: (token: string) =>
    riderRequest<RiderDocumentView[]>('/rider/documents', { method: 'GET' }, token),

  uploadDocument: (
    token: string,
    body: { type: string; number?: string; fileReference: string; expiresAt?: string; vehicleId?: string },
    idempotencyKey: string,
  ) =>
    mutate<RiderDocumentView>('POST', '/rider/documents', body, token, idempotencyKey),

  listVehicles: (token: string) =>
    riderRequest<RiderVehicleView[]>('/rider/vehicles', { method: 'GET' }, token),

  createVehicle: (
    token: string,
    body: {
      vehicleClass: string;
      registrationNumber: string;
      capacityKg: number;
      capacityCbm: number;
      make?: string;
      model?: string;
      documentIds?: string[];
    },
    idempotencyKey: string,
  ) => mutate<RiderVehicleView>('POST', '/rider/vehicles', body, token, idempotencyKey),

  updateVehicle: (
    token: string,
    vehicleId: string,
    body: {
      capacityKg?: number;
      capacityCbm?: number;
      make?: string;
      model?: string;
    },
    idempotencyKey: string,
  ) =>
    mutate<RiderVehicleView>(
      'PATCH',
      `/rider/vehicles/${encodeURIComponent(vehicleId)}`,
      body,
      token,
      idempotencyKey,
    ),

  // ---- earnings / ledger / payouts / penalties ---------------------------
  getEarningsSummary: (token: string) =>
    riderRequest<RiderEarningsSummaryView>('/rider/earnings/summary', { method: 'GET' }, token),

  listLedger: (token: string, page = 1, limit = 20) =>
    riderRequest<RiderLedgerEntryView[]>(
      `/rider/ledger?page=${encodeURIComponent(String(page))}&limit=${encodeURIComponent(String(limit))}`,
      { method: 'GET' },
      token,
    ),

  getMilestones: (token: string) =>
    riderRequest<RiderMilestonesView>('/rider/milestones', { method: 'GET' }, token),

  getRewardsSnapshot: (token: string) =>
    riderRequest<RiderRewardsSnapshotView>('/rider/rewards', { method: 'GET' }, token),

  getRewardsHistory: (token: string, page = 1, limit = 20) =>
    riderRequest<{ items: RiderRewardGrantView[]; total: number; page: number; limit: number }>(
      `/rider/rewards/history?page=${encodeURIComponent(String(page))}&limit=${encodeURIComponent(String(limit))}`,
      { method: 'GET' },
      token,
    ),

  getFreeDayWallet: (token: string) =>
    riderRequest<RiderFreeDayWalletView>('/rider/rewards/free-days', { method: 'GET' }, token),

  activateFreeDay: (token: string, idempotencyKey: string) =>
    mutate<RiderFreeDayActivationResultView>(
      'POST',
      '/rider/rewards/free-day/activate',
      {},
      token,
      idempotencyKey,
    ),

  listIncentives: (token: string, page = 1, limit = 20) =>
    riderRequest<RiderLedgerEntryView[]>(
      `/rider/incentives?page=${encodeURIComponent(String(page))}&limit=${encodeURIComponent(String(limit))}`,
      { method: 'GET' },
      token,
    ),

  listPayouts: (token: string, page = 1, limit = 20) =>
    riderRequest<RiderPayoutView[]>(
      `/rider/payouts?page=${encodeURIComponent(String(page))}&limit=${encodeURIComponent(String(limit))}`,
      { method: 'GET' },
      token,
    ),

  listPenalties: (token: string, page = 1, limit = 20) =>
    riderRequest<RiderPenaltyView[]>(
      `/rider/penalties?page=${encodeURIComponent(String(page))}&limit=${encodeURIComponent(String(limit))}`,
      { method: 'GET' },
      token,
    ),

  appealPenalty: (
    token: string,
    penaltyId: string,
    body: { reason: string; evidenceRefs?: string[] },
    idempotencyKey: string,
  ) =>
    mutate<RiderPenaltyView>(
      'POST',
      `/rider/penalties/${encodeURIComponent(penaltyId)}/appeal`,
      body,
      token,
      idempotencyKey,
    ),

  // ---- plans / subscription ----------------------------------------------
  listPlans: (token: string) =>
    riderRequest<RiderPlanView[]>('/rider/subscription/plans', { method: 'GET' }, token),

  getCurrentSubscription: async (token: string): Promise<RiderSubscriptionView | null> => {
    try {
      return await riderRequest<RiderSubscriptionView>('/rider/subscription/current', { method: 'GET' }, token);
    } catch (error) {
      if (
        error instanceof RiderApiError &&
        (error.status === 404 || error.code === 'SUBSCRIPTION_NOT_FOUND')
      ) {
        return null;
      }
      throw error;
    }
  },

  purchasePlan: (
    token: string,
    planCode: string,
    body: { gateway?: 'dev' | 'razorpay'; autoRenew?: boolean } = {},
    idempotencyKey?: string,
  ) =>
    mutate<RiderSubscriptionView>(
      'POST',
      `/rider/subscription/plans/${encodeURIComponent(planCode)}/purchase`,
      body,
      token,
      idempotencyKey ?? newRiderIdempotencyKey('rider-plan-buy'),
    ),

  cancelSubscription: (
    token: string,
    body: { atPeriodEnd?: boolean; reason?: string },
    idempotencyKey?: string,
  ) =>
    mutate<RiderSubscriptionView>(
      'POST',
      '/rider/subscription/cancel',
      body,
      token,
      idempotencyKey ?? newRiderIdempotencyKey('rider-plan-cancel'),
    ),

  listInvoices: (token: string, page = 1, limit = 20) =>
    riderRequest<RiderInvoiceView[]>(
      `/rider/subscription/invoices?page=${encodeURIComponent(String(page))}&limit=${encodeURIComponent(String(limit))}`,
      { method: 'GET' },
      token,
    ),

  // ---- safety / shift / devices ------------------------------------------
  verifySelfie: (
    token: string,
    body: { selfieReference: string; deviceId: string; challengeNonce?: string },
    idempotencyKey: string,
  ) =>
    mutate<RiderSelfieResultView>(
      'POST',
      '/rider/shift/selfie-verify',
      body,
      token,
      idempotencyKey,
    ),

  raiseSos: (
    token: string,
    body: {
      geo: { lat: number; lng: number };
      accuracyM?: number;
      jobId?: string;
      note?: string;
    },
    idempotencyKey: string,
  ) => mutate<RiderActionAckView>('POST', '/rider/sos', body, token, idempotencyKey),

  registerDevice: (
    token: string,
    body: { deviceId: string; platform: 'pwa' | 'android' | 'ios'; pushSubscription?: string; appVersion?: string },
    idempotencyKey: string,
  ) => mutate<RiderActionAckView>('POST', '/rider/devices', body, token, idempotencyKey),

  // ---- notifications inbox ------------------------------------------------
  listNotifications: (token: string, page = 1, limit = 20) =>
    riderRequest<RiderNotificationView[]>(
      `/rider/notifications?page=${encodeURIComponent(String(page))}&limit=${encodeURIComponent(String(limit))}`,
      { method: 'GET' },
      token,
    ),

  markNotificationRead: (token: string, notificationId: string, idempotencyKey?: string) =>
    mutate<RiderActionAckView>(
      'POST',
      `/rider/notifications/${encodeURIComponent(notificationId)}/read`,
      {},
      token,
      idempotencyKey ?? newRiderIdempotencyKey('rider-notif-read'),
    ),

  markAllNotificationsRead: (token: string, idempotencyKey?: string) =>
    mutate<RiderActionAckView>(
      'POST',
      '/rider/notifications/read-all',
      {},
      token,
      idempotencyKey ?? newRiderIdempotencyKey('rider-notif-read-all'),
    ),
};
