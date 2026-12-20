import type { AdminRiderDetailDto, AdminRiderSummaryDto } from '../contracts/response.dto';
import { isKycManualReviewSlaBreached } from '../kyc/kyc.rules';
import { RiderDocumentDto } from '../contracts/response.dto';
import {
  documentExpiryState,
  effectiveDocumentStatus,
  maskRiderPhone,
  resolveDocumentExpiryWarnDays,
} from './rider-profile.rules';

/**
 * Pure admin rider directory rules (Chunk 7.2).
 *
 * Explicit allow-list projections keep raw phone numbers, emergency contacts,
 * raw document numbers, device auth tokens/push subscriptions and lease tokens
 * out of admin responses. KYC review and suspension updates are deterministic
 * so the service only orchestrates persistence/audit.
 */

export const RIDER_KYC_REVIEW_DECISIONS = ['approve', 'reject', 'request_more_info'] as const;
export type RiderKycReviewDecision = (typeof RIDER_KYC_REVIEW_DECISIONS)[number];

function iso(value: unknown): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
}

function parseDate(value: unknown): Date | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date : undefined;
}

function finiteNumber(value: unknown, fallback = 0): number {
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
}

function stringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out = value.map((entry) => String(entry ?? '').trim()).filter(Boolean);
  return out.length ? out : [];
}

export function parseVerifyRiderInput(
  dto: Record<string, any> | undefined,
): { ok: true; value: { decision: RiderKycReviewDecision; note: string } } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const decision = String(dto?.decision ?? '').trim() as RiderKycReviewDecision;
  if (!(RIDER_KYC_REVIEW_DECISIONS as readonly string[]).includes(decision)) {
    errors.push(`decision must be one of ${RIDER_KYC_REVIEW_DECISIONS.join(', ')}`);
  }
  const note = String(dto?.note ?? '').trim();
  if (note.length < 3 || note.length > 1000) {
    errors.push('note must be 3-1000 characters');
  }
  if (errors.length) return { ok: false, errors };
  return { ok: true, value: { decision, note } };
}

export function parseSuspendRiderInput(
  dto: Record<string, any> | undefined,
  now: Date = new Date(),
): { ok: true; value: { suspended: boolean; reason: string; until?: Date } } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  if (typeof dto?.suspended !== 'boolean') {
    errors.push('suspended must be a boolean');
  }
  const reason = String(dto?.reason ?? '').trim();
  if (reason.length < 3 || reason.length > 500) {
    errors.push('reason must be 3-500 characters');
  }
  let until: Date | undefined;
  if (dto?.until !== undefined && dto?.until !== null && String(dto.until).trim() !== '') {
    until = parseDate(dto.until);
    if (!until) {
      errors.push('until must be a valid ISO date');
    } else if (dto?.suspended === true && until.getTime() <= now.getTime()) {
      errors.push('until must be in the future when suspending a rider');
    }
  }
  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    value: {
      suspended: dto.suspended === true,
      reason,
      ...(until ? { until } : {}),
    },
  };
}

export interface AdminRiderUpdate {
  set: Record<string, any>;
  unset: Record<string, 1>;
}

/** KYC review state transition; returns rider `$set`/`$unset` plus document status override. */
export function buildKycReviewUpdate(
  rider: Record<string, any>,
  decision: RiderKycReviewDecision,
  note: string,
  now: Date,
  actorId?: string,
): AdminRiderUpdate & { documentStatus?: 'approved' | 'rejected' } {
  const previousStatus = String(rider?.status ?? 'pending_kyc');
  const locked = previousStatus === 'suspended' || previousStatus === 'blocked';
  const set: Record<string, any> = {
    kycReviewNote: note,
    kycReviewedAt: now,
    ...(actorId ? { kycReviewedBy: actorId } : {}),
  };
  const unset: Record<string, 1> = {};

  if (decision === 'approve') {
    set.kycStatus = 'approved';
    set.kycVerifiedAt = now;
    unset.kycRejectionReason = 1;
    if (!locked) {
      if (previousStatus === 'pending_kyc') set.status = 'active';
      set.onboardingStatus = 'active';
    }
    return { set, unset, documentStatus: 'approved' };
  }

  if (decision === 'reject') {
    set.kycStatus = 'rejected';
    set.kycRejectionReason = note;
    unset.kycVerifiedAt = 1;
    if (!locked) {
      if (previousStatus === 'active') set.status = 'pending_kyc';
      if (previousStatus !== 'inactive') set.onboardingStatus = 'pending_kyc';
    }
    return { set, unset, documentStatus: 'rejected' };
  }

  set.kycStatus = 'pending';
  unset.kycRejectionReason = 1;
  unset.kycVerifiedAt = 1;
  if (!locked) {
    if (previousStatus === 'active') set.status = 'pending_kyc';
    if (previousStatus !== 'inactive') set.onboardingStatus = 'pending_kyc';
  }
  return { set, unset };
}

/** Suspend/reinstate transition; returns rider `$set`/`$unset` only. */
export function buildSuspendRiderUpdate(
  rider: Record<string, any>,
  suspended: boolean,
  reason: string,
  until: Date | undefined,
  now: Date,
): AdminRiderUpdate {
  const previousStatus = String(rider?.status ?? 'pending_kyc');
  if (suspended) {
    return {
      set: {
        suspended: true,
        status: 'suspended',
        onboardingStatus: 'suspended',
        suspendedAt: rider?.suspended === true && rider?.suspendedAt ? rider.suspendedAt : now,
        suspensionReason: reason,
        ...(until ? { suspendedUntil: until } : {}),
      },
      unset: until ? {} : { suspendedUntil: 1 },
    };
  }
  const kycApproved = String(rider?.kycStatus ?? '') === 'approved';
  const nextStatus =
    previousStatus === 'blocked' ? 'blocked' : kycApproved ? 'active' : 'pending_kyc';
  return {
    set: {
      suspended: false,
      status: nextStatus,
      onboardingStatus: nextStatus === 'active' ? 'active' : nextStatus === 'blocked' ? 'pending_kyc' : 'pending_kyc',
    },
    unset: { suspendedAt: 1, suspendedUntil: 1, suspensionReason: 1 },
  };
}

export function mapAdminRiderSummary(rider: Record<string, any>, availability?: Record<string, any> | null): AdminRiderSummaryDto {
  const zoneIds = stringArray(rider?.zoneIds);
  return {
    riderId: String(rider?.riderId ?? ''),
    ...(rider?.fullName ? { fullName: String(rider.fullName) } : {}),
    phoneMasked: maskRiderPhone(rider?.phone),
    status: String(rider?.status ?? 'pending_kyc'),
    ...(rider?.onboardingStatus ? { onboardingStatus: String(rider.onboardingStatus) } : {}),
    ...(rider?.kycStatus ? { kycStatus: String(rider.kycStatus) } : {}),
    ...(rider?.subscriptionStatus ? { subscriptionStatus: String(rider.subscriptionStatus) } : {}),
    rating: finiteNumber(rider?.rating),
    availabilityStatus: String(availability?.status ?? 'OFFLINE'),
    suspended: rider?.suspended === true,
    completedJobs: finiteNumber(rider?.completedJobs),
    ...(zoneIds ? { zoneIds } : {}),
    ...(iso(rider?.createdAt) ? { createdAt: iso(rider.createdAt) } : {}),
  };
}

export function mapAdminRiderDocument(row: Record<string, any>, now: Date, warnDays: number): Record<string, any> {
  const expiry = documentExpiryState(row?.expiresAt, now, warnDays);
  const expiresAt = iso(row?.expiresAt);
  const verifiedAt = iso(row?.verifiedAt);
  const uploadedAt = iso(row?.uploadedAt);
  const manualReviewDueAt = iso(row?.manualReviewDueAt);
  const recheckAt = iso(row?.recheckAt);
  const lastRecheckAt = iso(row?.lastRecheckAt);
  return {
    documentId: String(row?.documentId ?? ''),
    type: String(row?.type ?? 'other'),
    status: effectiveDocumentStatus(row ?? {}, now),
    numberMasked: row?.numberMasked ? String(row.numberMasked) : undefined,
    ...(expiresAt ? { expiresAt } : {}),
    expiryState: expiry.expiryState,
    ...(expiry.daysUntilExpiry !== undefined ? { daysUntilExpiry: expiry.daysUntilExpiry } : {}),
    ...(verifiedAt ? { verifiedAt } : {}),
    ...(uploadedAt ? { uploadedAt } : {}),
    ...(row?.rejectionReason ? { rejectionReason: String(row.rejectionReason) } : {}),
    ...(row?.vehicleId ? { vehicleId: String(row.vehicleId) } : {}),
    ...(row?.verificationProvider ? { verificationProvider: String(row.verificationProvider) } : {}),
    manualReview: row?.manualReview === true,
    ...(manualReviewDueAt ? { manualReviewDueAt } : {}),
    manualReviewSlaBreached: isKycManualReviewSlaBreached(row ?? {}, now),
    ...(recheckAt ? { recheckAt } : {}),
    ...(lastRecheckAt ? { lastRecheckAt } : {}),
    ...(row?.lastRecheckError ? { lastRecheckError: String(row.lastRecheckError) } : {}),
    ...(row?.fileReference ? { fileReference: String(row.fileReference) } : {}),
  };
}

export function mapAdminRiderDetail(input: {
  rider: Record<string, any>;
  availability?: Record<string, any> | null;
  documents?: any[];
  vehicles?: any[];
  subscriptions?: any[];
  devices?: any[];
  penalties?: any[];
  now?: Date;
  env?: NodeJS.ProcessEnv;
}): AdminRiderDetailDto {
  const rider = input?.rider ?? {};
  const now = input?.now instanceof Date ? input.now : new Date();
  const warnDays = resolveDocumentExpiryWarnDays(input?.env ?? process.env);
  const availability = input?.availability ?? null;
  const documents = (Array.isArray(input?.documents) ? input.documents : []).map((row) =>
    mapAdminRiderDocument(row, now, warnDays),
  );
  const vehicles = (Array.isArray(input?.vehicles) ? input.vehicles : []).map((row) => ({
    vehicleId: String(row?.vehicleId ?? ''),
    vehicleClass: String(row?.vehicleClass ?? ''),
    registrationNumber: String(row?.registrationNumber ?? ''),
    capacityKg: finiteNumber(row?.capacityKg),
    ...(row?.capacityCbm !== undefined && row?.capacityCbm !== null ? { capacityCbm: finiteNumber(row.capacityCbm) } : {}),
    ...(row?.make ? { make: String(row.make) } : {}),
    ...(row?.model ? { model: String(row.model) } : {}),
    status: String(row?.status ?? 'active'),
    documentIds: stringArray(row?.documentIds) ?? [],
    ...(iso(row?.verifiedAt) ? { verifiedAt: iso(row.verifiedAt) } : {}),
    ...(iso(row?.createdAt) ? { createdAt: iso(row.createdAt) } : {}),
  }));
  const subscriptions = (Array.isArray(input?.subscriptions) ? input.subscriptions : []).map((row) => ({
    subscriptionId: String(row?.subscriptionId ?? ''),
    planId: row?.planId ? String(row.planId) : undefined,
    planCode: row?.planCode ? String(row.planCode) : undefined,
    planName: row?.planName ? String(row.planName) : undefined,
    durationType: row?.durationType ? String(row.durationType) : undefined,
    status: String(row?.status ?? ''),
    ...(iso(row?.startsAt) ? { startsAt: iso(row.startsAt) } : {}),
    ...(iso(row?.endsAt) ? { endsAt: iso(row.endsAt) } : {}),
    ...(iso(row?.graceEndsAt) ? { graceEndsAt: iso(row.graceEndsAt) } : {}),
    ...(iso(row?.activatedAt) ? { activatedAt: iso(row.activatedAt) } : {}),
    ...(iso(row?.cancelledAt) ? { cancelledAt: iso(row.cancelledAt) } : {}),
    ...(row?.cancelReason ? { cancelReason: String(row.cancelReason) } : {}),
    ...(row?.failureReason ? { failureReason: String(row.failureReason) } : {}),
    autoRenew: row?.autoRenew === true,
    cancelAtPeriodEnd: row?.cancelAtPeriodEnd === true,
    jobsUsed: finiteNumber(row?.jobsUsed),
    ...(row?.jobQuotaFairUse !== undefined && row?.jobQuotaFairUse !== null
      ? { jobQuotaFairUse: finiteNumber(row.jobQuotaFairUse) }
      : {}),
    renewalCount: finiteNumber(row?.renewalCount),
    vehicleClasses: stringArray(row?.vehicleClasses) ?? [],
    zoneIds: stringArray(row?.zoneIds) ?? [],
    ...(row?.commissionRate !== undefined && row?.commissionRate !== null
      ? { commissionRate: finiteNumber(row.commissionRate) }
      : {}),
    ...(row?.priorityDispatchWeight !== undefined && row?.priorityDispatchWeight !== null
      ? { priorityDispatchWeight: finiteNumber(row.priorityDispatchWeight) }
      : {}),
    ...(row?.totalAmount !== undefined && row?.totalAmount !== null ? { totalAmount: finiteNumber(row.totalAmount) } : {}),
    ...(row?.paymentStatus ? { paymentStatus: String(row.paymentStatus) } : {}),
    ...(row?.provider ? { provider: String(row.provider) } : {}),
    ...(row?.devMode !== undefined ? { devMode: Boolean(row.devMode) } : {}),
    ...(row?.live !== undefined ? { live: Boolean(row.live) } : {}),
    ...(iso(row?.createdAt) ? { createdAt: iso(row.createdAt) } : {}),
  }));
  const devices = (Array.isArray(input?.devices) ? input.devices : []).map((row) => ({
    deviceId: String(row?.deviceId ?? ''),
    platform: String(row?.platform ?? 'pwa'),
    status: String(row?.status ?? 'active'),
    pushStatus: String(row?.pushStatus ?? 'none'),
    ...(row?.appVersion ? { appVersion: String(row.appVersion) } : {}),
    ...(iso(row?.lastSeenAt) ? { lastSeenAt: iso(row.lastSeenAt) } : {}),
    ...(iso(row?.lastLoginAt) ? { lastLoginAt: iso(row.lastLoginAt) } : {}),
    ...(iso(row?.lastRefreshAt) ? { lastRefreshAt: iso(row.lastRefreshAt) } : {}),
    ...(iso(row?.pushInvalidatedAt) ? { pushInvalidatedAt: iso(row.pushInvalidatedAt) } : {}),
    ...(row?.invalidReason ? { invalidReason: String(row.invalidReason) } : {}),
    ...(iso(row?.revokedAt) ? { revokedAt: iso(row.revokedAt) } : {}),
    ...(row?.revocationReason ? { revocationReason: String(row.revocationReason) } : {}),
    ...(row?.deviceInfo ? { deviceInfo: String(row.deviceInfo) } : {}),
    ...(iso(row?.createdAt) ? { createdAt: iso(row.createdAt) } : {}),
  }));
  const penalties = (Array.isArray(input?.penalties) ? input.penalties : []).map((row) => ({
    penaltyId: String(row?.penaltyId ?? ''),
    type: String(row?.type ?? ''),
    amount: finiteNumber(row?.amount),
    status: String(row?.status ?? 'applied'),
    ...(row?.reason ? { reason: String(row.reason) } : {}),
    evidenceRefs: stringArray(row?.evidenceRefs) ?? [],
    cooldownMinutes: finiteNumber(row?.cooldownMinutes),
    ...(iso(row?.cooldownUntil) ? { cooldownUntil: iso(row.cooldownUntil) } : {}),
    ...(row?.appealReason ? { appealReason: String(row.appealReason) } : {}),
    appealEvidenceRefs: stringArray(row?.appealEvidenceRefs) ?? [],
    ...(iso(row?.appealSubmittedAt) ? { appealSubmittedAt: iso(row.appealSubmittedAt) } : {}),
    ...(iso(row?.appealResolvedAt) ? { appealResolvedAt: iso(row.appealResolvedAt) } : {}),
    ...(row?.appealResolvedBy ? { appealResolvedBy: String(row.appealResolvedBy) } : {}),
    ...(row?.appealResolutionNote ? { appealResolutionNote: String(row.appealResolutionNote) } : {}),
    ...(row?.ledgerEntryId ? { ledgerEntryId: String(row.ledgerEntryId) } : {}),
    ...(row?.reversalEntryId ? { reversalEntryId: String(row.reversalEntryId) } : {}),
    ...(iso(row?.createdAt) ? { createdAt: iso(row.createdAt) } : {}),
    ...(iso(row?.updatedAt) ? { updatedAt: iso(row.updatedAt) } : {}),
  }));

  const zoneIds = stringArray(rider?.zoneIds);
  const vehicleClasses = stringArray(rider?.vehicleClasses);
  return {
    riderId: String(rider?.riderId ?? ''),
    ...(rider?.fullName ? { fullName: String(rider.fullName) } : {}),
    phoneMasked: maskRiderPhone(rider?.phone),
    status: String(rider?.status ?? 'pending_kyc'),
    ...(rider?.onboardingStatus ? { onboardingStatus: String(rider.onboardingStatus) } : {}),
    ...(rider?.kycStatus ? { kycStatus: String(rider.kycStatus) } : {}),
    ...(iso(rider?.kycVerifiedAt) ? { kycVerifiedAt: iso(rider.kycVerifiedAt) } : {}),
    ...(rider?.kycRejectionReason ? { kycRejectionReason: String(rider.kycRejectionReason) } : {}),
    ...(rider?.kycReviewNote ? { kycReviewNote: String(rider.kycReviewNote) } : {}),
    ...(iso(rider?.kycReviewedAt) ? { kycReviewedAt: iso(rider.kycReviewedAt) } : {}),
    ...(rider?.kycReviewedBy ? { kycReviewedBy: String(rider.kycReviewedBy) } : {}),
    ...(rider?.email ? { email: String(rider.email) } : {}),
    ...(rider?.city ? { city: String(rider.city) } : {}),
    suspended: rider?.suspended === true,
    ...(iso(rider?.suspendedAt) ? { suspendedAt: iso(rider.suspendedAt) } : {}),
    ...(iso(rider?.suspendedUntil) ? { suspendedUntil: iso(rider.suspendedUntil) } : {}),
    ...(rider?.suspensionReason ? { suspensionReason: String(rider.suspensionReason) } : {}),
    supportBlocked: rider?.supportBlocked === true,
    ...(iso(rider?.cooldownUntil) ? { cooldownUntil: iso(rider.cooldownUntil) } : {}),
    ...(iso(rider?.penaltyHoldUntil) ? { penaltyHoldUntil: iso(rider.penaltyHoldUntil) } : {}),
    ...(rider?.activeVehicleId ? { activeVehicleId: String(rider.activeVehicleId) } : {}),
    ...(vehicleClasses ? { vehicleClasses } : {}),
    ...(zoneIds ? { zoneIds } : {}),
    ...(rider?.subscriptionStatus ? { subscriptionStatus: String(rider.subscriptionStatus) } : {}),
    ...(rider?.subscriptionPlanCode ? { subscriptionPlanCode: String(rider.subscriptionPlanCode) } : {}),
    documents,
    vehicles,
    subscriptions,
    devices,
    penalties,
    performance: {
      rating: finiteNumber(rider?.rating),
      ratingCount: finiteNumber(rider?.ratingCount),
      acceptanceRate: finiteNumber(rider?.acceptanceRate),
      completionRate: finiteNumber(rider?.completionRate),
      completedJobs: finiteNumber(rider?.completedJobs),
      cancelledJobs: finiteNumber(rider?.cancelledJobs),
      recentCancellations: finiteNumber(rider?.recentCancellations),
      activeWarnings: finiteNumber(rider?.activeWarnings),
      priorityDispatchWeight: finiteNumber(rider?.priorityDispatchWeight, 5),
      zoneJobCounts: rider?.zoneJobCounts && typeof rider.zoneJobCounts === 'object' ? rider.zoneJobCounts : {},
    },
    finance: {
      ledgerBalance: finiteNumber(rider?.ledgerBalance),
      lifetimeEarnings: finiteNumber(rider?.lifetimeEarnings),
      lifetimePenalties: finiteNumber(rider?.lifetimePenalties),
      totalPaidOut: finiteNumber(rider?.totalPaidOut),
      ...(iso(rider?.lastPayoutAt) ? { lastPayoutAt: iso(rider.lastPayoutAt) } : {}),
      ...(rider?.payoutMethod ? { payoutMethod: String(rider.payoutMethod) } : {}),
      ...(rider?.payoutDestinationMasked ? { payoutDestinationMasked: String(rider.payoutDestinationMasked) } : {}),
    },
    availability: {
      status: String(availability?.status ?? 'OFFLINE'),
      acceptingJobs: availability?.acceptingJobs === true,
      ...(availability?.activeJobId ? { activeJobId: String(availability.activeJobId) } : {}),
      ...(availability?.activeAssignmentId ? { activeAssignmentId: String(availability.activeAssignmentId) } : {}),
      ...(iso(availability?.since) ? { since: iso(availability.since) } : {}),
      ...(iso(availability?.lastHeartbeatAt) ? { lastHeartbeatAt: iso(availability.lastHeartbeatAt) } : {}),
      ...(iso(availability?.lastLocationAt) ? { lastLocationAt: iso(availability.lastLocationAt) } : {}),
      stale: availability?.stale === true,
      mockLocationFlagged: availability?.mockLocationFlagged === true,
      ...(iso(availability?.sosActiveUntil) ? { sosActiveUntil: iso(availability.sosActiveUntil) } : {}),
    },
    ...(iso(rider?.createdAt) ? { createdAt: iso(rider.createdAt) } : {}),
  };
}
