import type { RiderAvailabilityStatus } from './schemas/rider-availability.schema';

export type RiderAvailabilityAction = 'online' | 'offline' | 'pause';

export const AVAILABILITY_ERROR_CODES = {
  checklistFailed: 'ONLINE_CHECKLIST_FAILED',
  activeJobInProgress: 'ACTIVE_JOB_IN_PROGRESS',
  riderOffline: 'RIDER_OFFLINE',
  pauseNotAllowed: 'PAUSE_NOT_ALLOWED',
} as const;

const AVAILABILITY_STATUSES: RiderAvailabilityStatus[] = [
  'ONLINE',
  'IDLE',
  'BUSY',
  'OFFLINE',
  'PAUSED',
];

export function normalizeAvailabilityStatus(value: unknown): RiderAvailabilityStatus {
  const status = String(value ?? '').trim().toUpperCase() as RiderAvailabilityStatus;
  return AVAILABILITY_STATUSES.includes(status) ? status : 'OFFLINE';
}

export interface AvailabilityTransitionInput {
  action: RiderAvailabilityAction;
  currentStatus?: string | null;
  acceptingJobs?: boolean | null;
  hasActiveJob?: boolean;
  checklistPassed?: boolean;
}

export interface AvailabilityTransitionResult {
  allowed: boolean;
  errorCode?: string;
  httpStatus?: number;
  nextStatus?: RiderAvailabilityStatus;
  nextAcceptingJobs?: boolean;
  changed?: boolean;
}

/**
 * Pure availability/shift state machine (Chunk 5.4).
 *
 * States: ONLINE / IDLE / BUSY are live states; OFFLINE is stopped; PAUSED
 * stops new offers while idle, while a paused rider with an active job stays
 * BUSY with acceptingJobs=false so the current job can finish. Offline is
 * blocked while an active job is in progress; pause requires a live row; going
 * online requires the onboarding/selfie checklist to pass.
 */
export function resolveAvailabilityTransition(
  input: AvailabilityTransitionInput,
): AvailabilityTransitionResult {
  const action = input.action;
  const currentStatus = normalizeAvailabilityStatus(input.currentStatus);
  const acceptingJobs = input.acceptingJobs === true;
  const hasActiveJob = input.hasActiveJob === true;

  if (action === 'online') {
    if (input.checklistPassed !== true) {
      return {
        allowed: false,
        errorCode: AVAILABILITY_ERROR_CODES.checklistFailed,
        httpStatus: 409,
        nextStatus: currentStatus,
        nextAcceptingJobs: acceptingJobs,
        changed: false,
      };
    }
    const nextStatus: RiderAvailabilityStatus = hasActiveJob ? 'BUSY' : 'ONLINE';
    return {
      allowed: true,
      nextStatus,
      nextAcceptingJobs: true,
      changed: nextStatus !== currentStatus || acceptingJobs !== true,
    };
  }

  if (action === 'offline') {
    if (currentStatus === 'OFFLINE' && !acceptingJobs) {
      return {
        allowed: true,
        nextStatus: 'OFFLINE',
        nextAcceptingJobs: false,
        changed: false,
      };
    }
    if (hasActiveJob) {
      return {
        allowed: false,
        errorCode: AVAILABILITY_ERROR_CODES.activeJobInProgress,
        httpStatus: 409,
        nextStatus: currentStatus,
        nextAcceptingJobs: acceptingJobs,
        changed: false,
      };
    }
    return {
      allowed: true,
      nextStatus: 'OFFLINE',
      nextAcceptingJobs: false,
      changed: currentStatus !== 'OFFLINE' || acceptingJobs !== false,
    };
  }

  // pause: stop new offers without dropping an active job.
  if (currentStatus === 'OFFLINE') {
    return {
      allowed: false,
      errorCode: AVAILABILITY_ERROR_CODES.riderOffline,
      httpStatus: 409,
      nextStatus: currentStatus,
      nextAcceptingJobs: acceptingJobs,
      changed: false,
    };
  }
  const nextStatus: RiderAvailabilityStatus =
    hasActiveJob || currentStatus === 'BUSY' ? 'BUSY' : 'PAUSED';
  return {
    allowed: true,
    nextStatus,
    nextAcceptingJobs: false,
    changed: nextStatus !== currentStatus || acceptingJobs !== false,
  };
}

export function isRiderAcceptingOffers(
  status: string | null | undefined,
  acceptingJobs: boolean | null | undefined,
): boolean {
  const normalized = normalizeAvailabilityStatus(status);
  return acceptingJobs === true && (normalized === 'ONLINE' || normalized === 'IDLE');
}
