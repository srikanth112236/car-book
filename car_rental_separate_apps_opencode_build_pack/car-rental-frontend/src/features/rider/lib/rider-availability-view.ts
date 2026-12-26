export interface RiderAvailabilityMeView {
  riderId?: string;
  phoneMasked?: string;
  canGoOnline?: boolean;
  availabilityStatus?: string;
  blockingReasons?: string[];
  shiftSelfieVerified?: boolean;
  shiftSelfieExpiresAt?: string;
  documentsVerified?: boolean;
  kycStatus?: string;
}

export interface RiderAvailabilityStateView {
  status: string;
  since?: string;
  heartbeatAt?: string | null;
  acceptingJobs?: boolean;
  version?: number;
  stale?: boolean;
  offlineAt?: string;
  pausedAt?: string;
}

export const RIDER_AVAILABILITY_LABELS: Record<string, string> = {
  ONLINE: 'Online - accepting offers',
  IDLE: 'Online - idle',
  BUSY: 'On a delivery',
  OFFLINE: 'Offline',
  PAUSED: 'Paused - no new offers',
};

export function normalizeRiderAvailabilityStatus(status: unknown): string {
  const value = String(status ?? '').trim().toUpperCase();
  return value || 'OFFLINE';
}

export function riderAvailabilityLabel(status: unknown): string {
  const normalized = normalizeRiderAvailabilityStatus(status);
  return RIDER_AVAILABILITY_LABELS[normalized] ?? 'Status unavailable';
}

export function riderAvailabilityTone(status: unknown): 'online' | 'busy' | 'paused' | 'offline' {
  const normalized = normalizeRiderAvailabilityStatus(status);
  if (normalized === 'ONLINE' || normalized === 'IDLE') return 'online';
  if (normalized === 'BUSY') return 'busy';
  if (normalized === 'PAUSED') return 'paused';
  return 'offline';
}

/** Matches the backend heartbeat freshness threshold (`DELIVERY_HEARTBEAT_MAX_AGE_SECONDS`, default 45s). */
export function isRiderHeartbeatStale(
  heartbeatAt: string | null | undefined,
  nowMs: number = Date.now(),
  maxAgeSec = 45,
): boolean {
  if (!heartbeatAt) return true;
  const parsed = Date.parse(heartbeatAt);
  if (!Number.isFinite(parsed)) return true;
  const ageMs = nowMs - parsed;
  const maxAgeMs = Math.max(5, Math.round(maxAgeSec)) * 1000;
  return ageMs > maxAgeMs || ageMs < -5000;
}

export function riderHeartbeatLabel(
  heartbeatAt: string | null | undefined,
  nowMs: number = Date.now(),
  maxAgeSec = 45,
): string {
  if (!heartbeatAt) return 'No GPS heartbeat yet - keep the rider app open to share location';
  const parsed = Date.parse(heartbeatAt);
  if (!Number.isFinite(parsed)) return 'GPS heartbeat time unavailable';
  if (isRiderHeartbeatStale(heartbeatAt, nowMs, maxAgeSec)) {
    return 'GPS heartbeat stale - the rider will be auto-offlined if it stays stale';
  }
  const ageSec = Math.max(0, Math.round((nowMs - parsed) / 1000));
  return `GPS heartbeat active (${ageSec}s ago)`;
}

const RIDER_BLOCKER_LABELS: Record<string, string> = {
  RIDER_NOT_ACTIVE: 'Rider account is not active yet',
  RIDER_SUSPENDED: 'Rider account is suspended',
  RIDER_BLOCKED: 'Rider account is blocked - contact support',
  SUPPORT_BLOCKED: 'Rider account is blocked by support',
  PROFILE_INCOMPLETE: 'Complete profile and emergency contact details',
  ZONE_NOT_SELECTED: 'Select at least one service zone',
  VEHICLE_MISSING: 'Register a delivery vehicle',
  VEHICLE_INACTIVE: 'Activate the registered vehicle',
  RIDER_VEHICLE_CLASS_NOT_ENABLED: 'Enable the vehicle class on your profile',
  VEHICLE_CAPACITY_VOLUME_MISSING: 'Add the vehicle volume capacity (CBM)',
  VEHICLE_CAPACITY_VOLUME_EXCEEDED: 'Vehicle volume capacity is below the parcel volume',
  VEHICLE_CAPACITY_WEIGHT_EXCEEDED: 'Vehicle weight capacity is below the parcel weight',
  KYC_NOT_APPROVED: 'KYC approval is pending or expired',
  DOCUMENT_MISSING: 'Upload the required KYC or vehicle documents',
  DOCUMENT_NOT_APPROVED: 'A required document is still awaiting approval',
  DOCUMENT_EXPIRED: 'Renew an expired document before going online',
  SELFIE_VERIFICATION_REQUIRED: 'Complete the shift-start selfie check',
  SELFIE_VERIFICATION_FAILED: 'Shift selfie failed - retake the selfie check',
  SELFIE_VERIFICATION_EXPIRED: 'Shift selfie expired - retake the selfie check',
};

export function riderBlockerLabel(code: string): string {
  const key = String(code ?? '').trim().toUpperCase();
  if (RIDER_BLOCKER_LABELS[key]) return RIDER_BLOCKER_LABELS[key];
  const humanized = key.replace(/_/g, ' ').toLowerCase();
  return humanized ? humanized.charAt(0).toUpperCase() + humanized.slice(1) : 'Complete onboarding requirements';
}

export interface RiderChecklistItem {
  code: string;
  label: string;
}

export function riderAvailabilityChecklist(blockingReasons?: string[] | null): RiderChecklistItem[] {
  if (!Array.isArray(blockingReasons)) return [];
  const seen = new Set<string>();
  const items: RiderChecklistItem[] = [];
  for (const raw of blockingReasons) {
    const code = String(raw ?? '').trim().toUpperCase();
    if (!code || seen.has(code)) continue;
    seen.add(code);
    items.push({ code, label: riderBlockerLabel(code) });
  }
  return items;
}

export interface RiderAvailabilityActionState {
  canGoOnline: boolean;
  canPause: boolean;
  canGoOffline: boolean;
  onlineDisabledReason?: string;
}

export function riderAvailabilityActionState(input: {
  status?: string | null;
  acceptingJobs?: boolean | null;
  canGoOnline?: boolean | null;
  checklistCount?: number;
  busy?: boolean | null;
}): RiderAvailabilityActionState {
  const status = normalizeRiderAvailabilityStatus(input.status);
  const busy = input.busy === true;
  const canGoOnline = input.canGoOnline === true && !busy;
  const canPause =
    !busy &&
    (status === 'ONLINE' ||
      status === 'IDLE' ||
      (status === 'BUSY' && input.acceptingJobs !== false));
  const canGoOffline = !busy && (status === 'ONLINE' || status === 'IDLE' || status === 'PAUSED');
  const checklistCount = Math.max(0, Number(input.checklistCount ?? 0));
  return {
    canGoOnline,
    canPause,
    canGoOffline,
    ...(!canGoOnline
      ? {
          onlineDisabledReason: busy
            ? 'Applying the shift change...'
            : checklistCount > 0
              ? `Resolve ${checklistCount} checklist item${checklistCount === 1 ? '' : 's'} to go online`
              : 'Complete the onboarding checklist to go online',
        }
      : {}),
  };
}
