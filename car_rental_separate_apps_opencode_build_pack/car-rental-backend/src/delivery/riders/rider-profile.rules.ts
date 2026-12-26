import {
  DEFAULT_REQUIRED_KYC_DOCUMENTS,
  DEFAULT_REQUIRED_VEHICLE_DOCUMENTS,
  VALID_DOCUMENT_STATUSES,
} from './rider-eligibility';
import { evaluateShiftSelfieState } from '../safety/rider-safety.rules';
import { RIDE_CLASS_MIN_SEATS } from '../../rides/dispatch/ride-eligibility';
import { RIDE_VEHICLE_CLASSES, type RideVehicleClass } from '../../rides/contracts/ride-domain';

export const DOCUMENT_EXPIRY_DEFAULT_WARN_DAYS = 30;
export const DOCUMENT_EXPIRY_MIN_WARN_DAYS = 7;
export const DOCUMENT_EXPIRY_MAX_WARN_DAYS = 90;

/** Document types the eligibility gate requires for onboarding/KYC. */
export const REQUIRED_RIDER_DOCUMENT_TYPES = [
  ...DEFAULT_REQUIRED_KYC_DOCUMENTS,
  ...DEFAULT_REQUIRED_VEHICLE_DOCUMENTS,
] as const;
const REQUIRED_RIDER_DOCUMENT_SET = new Set<string>(REQUIRED_RIDER_DOCUMENT_TYPES);

export function isRequiredRiderDocument(type: unknown): boolean {
  return REQUIRED_RIDER_DOCUMENT_SET.has(String(type ?? '').trim().toLowerCase());
}

export type RiderDocumentExpiryState = 'valid' | 'expiring_soon' | 'expired' | 'not_applicable';

export interface RiderDocumentExpiryInfo {
  expiryState: RiderDocumentExpiryState;
  daysUntilExpiry?: number;
}

export interface RiderReadinessBlocker {
  code: string;
  message: string;
  detail?: Record<string, any>;
}

export interface RiderOnboardingReadinessInput {
  rider: Record<string, any> | null | undefined;
  vehicles?: Array<Record<string, any>> | null;
  documents?: Array<Record<string, any>> | null;
  now?: Date;
  env?: NodeJS.ProcessEnv;
  warnDays?: number;
}

export interface RiderOnboardingReadinessResult {
  canGoOnline: boolean;
  blockingReasons: string[];
  blockingDetails: RiderReadinessBlocker[];
  kycDocumentsValid: boolean;
  vehicleDocumentsValid: boolean;
  vehicleDocumentsExpireAt?: string;
  documentsVerified: boolean;
  documentsExpireAt?: string;
  activeVehicleId?: string;
  effectiveKycStatus?: string;
  shiftSelfieVerified: boolean;
  shiftSelfieVerifiedAt?: string;
  shiftSelfieExpiresAt?: string;
}

/** Mask a 10-digit rider/emergency phone into the contract format `98******10`. */
export function maskRiderPhone(phone: unknown): string {
  const digits = String(phone ?? '').trim();
  if (!digits) return '**********';
  if (digits.length <= 2) return '*'.repeat(digits.length);
  if (digits.length <= 4) return `${digits[0]}${'*'.repeat(digits.length - 2)}${digits.slice(-1)}`;
  return `${digits.slice(0, 2)}${'*'.repeat(Math.max(4, digits.length - 4))}${digits.slice(-2)}`;
}

/**
 * Mask a document identifier before persistence/response. Only the last four
 * characters survive; raw document numbers are never stored or returned.
 */
export function maskDocumentNumber(raw: unknown): string | undefined {
  const value = String(raw ?? '').trim().replace(/\s+/g, '');
  if (!value) return undefined;
  if (value.length <= 4) {
    return value.length <= 2 ? '*'.repeat(value.length) : `**${value.slice(-2)}`;
  }
  const visible = value.slice(-4);
  const prefixLength = Math.min(8, Math.max(4, value.length - 4));
  return `${'*'.repeat(prefixLength)}${visible}`;
}

export function resolveDocumentExpiryWarnDays(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env?.DELIVERY_DOCUMENT_EXPIRY_WARN_DAYS;
  const parsed = raw === undefined || raw === null || String(raw).trim() === '' ? NaN : Number.parseInt(String(raw), 10);
  const value = Number.isFinite(parsed) ? parsed : DOCUMENT_EXPIRY_DEFAULT_WARN_DAYS;
  return Math.min(DOCUMENT_EXPIRY_MAX_WARN_DAYS, Math.max(DOCUMENT_EXPIRY_MIN_WARN_DAYS, value));
}

function parseDate(value: unknown): Date | null {
  if (value === undefined || value === null || value === '') return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date : null;
}

/** Computes expiry validation state relative to `now`; no fabricated validity. */
export function documentExpiryState(
  expiresAt: unknown,
  now: Date = new Date(),
  warnDays: number = DOCUMENT_EXPIRY_DEFAULT_WARN_DAYS,
): RiderDocumentExpiryInfo {
  if (expiresAt === undefined || expiresAt === null || expiresAt === '') {
    return { expiryState: 'not_applicable' };
  }
  const expiry = parseDate(expiresAt);
  if (!expiry) return { expiryState: 'expired', daysUntilExpiry: 0 };
  const diffMs = expiry.getTime() - now.getTime();
  if (diffMs <= 0) {
    return { expiryState: 'expired', daysUntilExpiry: Math.floor(diffMs / 86_400_000) };
  }
  const days = Math.ceil(diffMs / 86_400_000);
  const warn = Math.min(
    DOCUMENT_EXPIRY_MAX_WARN_DAYS,
    Math.max(DOCUMENT_EXPIRY_MIN_WARN_DAYS, Number.isFinite(warnDays) ? warnDays : DOCUMENT_EXPIRY_DEFAULT_WARN_DAYS),
  );
  return {
    expiryState: days <= warn ? 'expiring_soon' : 'valid',
    daysUntilExpiry: days,
  };
}

export function effectiveDocumentStatus(
  row: { status?: string; expiresAt?: unknown },
  now: Date = new Date(),
): string {
  const status = String(row?.status ?? 'pending');
  if (
    (VALID_DOCUMENT_STATUSES as readonly string[]).includes(status) &&
    documentExpiryState(row?.expiresAt, now).expiryState === 'expired'
  ) {
    return 'expired';
  }
  return status;
}

function latestUploaded(candidates: Array<Record<string, any>>): Record<string, any> | undefined {
  if (!candidates.length) return undefined;
  return [...candidates].sort((a, b) => {
    const ta = parseDate(a?.uploadedAt)?.getTime() ?? 0;
    const tb = parseDate(b?.uploadedAt)?.getTime() ?? 0;
    if (ta !== tb) return tb - ta;
    return String(b?.documentId ?? '').localeCompare(String(a?.documentId ?? ''));
  })[0];
}

function pickSelectedVehicle(
  rider: Record<string, any>,
  vehicles: Array<Record<string, any>>,
): Record<string, any> | undefined {
  if (rider?.activeVehicleId) {
    return vehicles.find((vehicle) => String(vehicle?.vehicleId) === String(rider.activeVehicleId));
  }
  return (
    vehicles.find((vehicle) => String(vehicle?.status) === 'active') ??
    vehicles[0]
  );
}

/**
 * Onboarding/online readiness (Chunk 5.2). Mirrors the hard eligibility gate's
 * document/vehicle rules so expired documents block "go online" the same way
 * they block dispatch offers. Pure and deterministic.
 */
export function evaluateRiderOnboardingReadiness(
  input: RiderOnboardingReadinessInput,
): RiderOnboardingReadinessResult {
  const now = input.now instanceof Date ? input.now : new Date();
  const env = input.env ?? process.env;
  const rider = input.rider && typeof input.rider === 'object' ? input.rider : {};
  const vehicles = Array.isArray(input.vehicles) ? input.vehicles : [];
  const documents = Array.isArray(input.documents) ? input.documents : [];
  const blockers: RiderReadinessBlocker[] = [];
  const add = (code: string, message: string, detail?: Record<string, any>) => {
    blockers.push({ code, message, ...(detail ? { detail } : {}) });
  };

  if (!input.rider || typeof input.rider !== 'object') {
    add('RIDER_NOT_FOUND', 'Rider profile was not found');
    return {
      canGoOnline: false,
      blockingReasons: ['RIDER_NOT_FOUND'],
      blockingDetails: blockers,
      kycDocumentsValid: false,
      vehicleDocumentsValid: false,
      documentsVerified: false,
      shiftSelfieVerified: false,
    };
  }

  if (rider.suspended === true || String(rider.status || '') === 'suspended') {
    add('RIDER_SUSPENDED', 'Rider is suspended');
  } else if (String(rider.status || '') !== 'active') {
    add('RIDER_NOT_ACTIVE', `Rider status is ${String(rider.status || 'unknown')}, expected active`);
  }
  if (rider.supportBlocked === true) add('SUPPORT_BLOCKED', 'Rider is blocked by support');
  if (String(rider.status || '') === 'blocked') add('RIDER_BLOCKED', 'Rider account is blocked');

  const emergency = rider.emergencyContact && typeof rider.emergencyContact === 'object' ? rider.emergencyContact : {};
  const profileMissing: string[] = [];
  if (!String(rider.fullName ?? '').trim()) profileMissing.push('fullName');
  if (!String(rider.city ?? '').trim()) profileMissing.push('city');
  if (!String(emergency.name ?? '').trim()) profileMissing.push('emergencyContact.name');
  if (!/^[6-9][0-9]{9}$/.test(String(emergency.phone ?? '').trim())) {
    profileMissing.push('emergencyContact.phone');
  }
  if (profileMissing.length > 0) {
    add('PROFILE_INCOMPLETE', 'Rider profile/emergency contact is incomplete', { fields: profileMissing });
  }
  const zoneIds = Array.isArray(rider.zoneIds) ? rider.zoneIds.map(String).filter(Boolean) : [];
  if (zoneIds.length === 0) add('ZONE_NOT_SELECTED', 'Select at least one service zone');

  const selectedVehicle = pickSelectedVehicle(rider, vehicles);
  if (!selectedVehicle) {
    add('VEHICLE_MISSING', 'Rider has no registered vehicle');
  } else {
    if (String(selectedVehicle.status || 'inactive') !== 'active') {
      add('VEHICLE_INACTIVE', `Vehicle status is ${String(selectedVehicle.status || 'inactive')}`, {
        vehicleId: selectedVehicle.vehicleId ?? null,
      });
    }
    const classAllowed = Array.isArray(rider.vehicleClasses)
      ? rider.vehicleClasses.map(String).includes(String(selectedVehicle.vehicleClass))
      : false;
    if (!classAllowed) {
      add('RIDER_VEHICLE_CLASS_NOT_ENABLED', 'Vehicle class is not enabled on the rider profile', {
        vehicleClass: selectedVehicle.vehicleClass ?? null,
      });
    }
    const selectedClass = String(selectedVehicle.vehicleClass ?? '').trim().toUpperCase();
    if ((RIDE_VEHICLE_CLASSES as readonly string[]).includes(selectedClass)) {
      const minSeats = RIDE_CLASS_MIN_SEATS[selectedClass as RideVehicleClass];
      const seatsRaw = selectedVehicle.seats;
      const seats =
        seatsRaw === undefined || seatsRaw === null || seatsRaw === '' ? NaN : Number(seatsRaw);
      if (!Number.isFinite(seats)) {
        add('VEHICLE_SEATS_MISSING', 'Selected passenger vehicle is missing seat capacity', {
          vehicleId: selectedVehicle.vehicleId ?? null,
          requiredSeats: minSeats,
        });
      } else if (!Number.isInteger(seats) || seats < minSeats) {
        add(
          'VEHICLE_SEATS_INSUFFICIENT',
          `Selected vehicle seats ${seats} below required ${minSeats} for ${selectedClass}`,
          { vehicleId: selectedVehicle.vehicleId ?? null, seats, requiredSeats: minSeats },
        );
      }
    } else {
      const capacityCbm = Number(selectedVehicle.capacityCbm);
      if (!Number.isFinite(capacityCbm) || capacityCbm <= 0) {
        add('VEHICLE_CAPACITY_VOLUME_MISSING', 'Selected vehicle is missing volume capacity (CBM)', {
          vehicleId: selectedVehicle.vehicleId ?? null,
        });
      }
    }
  }

  const checkDocs = (
    types: readonly string[],
    scope: 'kyc' | 'vehicle',
    vehicleId?: string,
  ): { valid: boolean; expires: Date[] } => {
    let allValid = true;
    const expiries: Date[] = [];
    for (const type of types) {
      const candidates = documents.filter((doc) => {
        if (!doc || String(doc.type ?? '') !== type) return false;
        if (scope === 'vehicle' && vehicleId && doc.vehicleId && String(doc.vehicleId) !== String(vehicleId)) {
          return false;
        }
        return true;
      });
      if (candidates.length === 0) {
        allValid = false;
        add('DOCUMENT_MISSING', `Required ${scope === 'kyc' ? 'KYC' : 'vehicle'} document is missing: ${type}`, {
          type,
          scope,
        });
        continue;
      }
      const validCandidate = candidates.find((doc) => {
        const status = String(doc.status ?? 'pending');
        if (!(VALID_DOCUMENT_STATUSES as readonly string[]).includes(status)) return false;
        const expires = parseDate(doc.expiresAt);
        return !expires || expires.getTime() > now.getTime();
      });
      if (validCandidate) {
        const expires = parseDate(validCandidate.expiresAt);
        if (expires) expiries.push(expires);
        continue;
      }
      allValid = false;
      const allExpired = candidates.every((doc) => {
        const expires = parseDate(doc.expiresAt);
        return (
          String(doc.status ?? '') === 'expired' ||
          (expires !== null && expires.getTime() <= now.getTime())
        );
      });
      if (allExpired) {
        add('DOCUMENT_EXPIRED', `Required document has expired: ${type}`, { type, scope });
      } else {
        const latest = latestUploaded(candidates);
        add('DOCUMENT_NOT_APPROVED', `Required document is not approved: ${type}`, {
          type,
          scope,
          status: latest?.status ?? null,
        });
      }
    }
    return { valid: allValid, expires: expiries };
  };

  const kyc = checkDocs(DEFAULT_REQUIRED_KYC_DOCUMENTS, 'kyc');
  let vehicleResult: { valid: boolean; expires: Date[] } = { valid: false, expires: [] };
  if (selectedVehicle && String(selectedVehicle.status || '') === 'active') {
    vehicleResult = checkDocs(
      DEFAULT_REQUIRED_VEHICLE_DOCUMENTS,
      'vehicle',
      String(selectedVehicle.vehicleId ?? ''),
    );
  }

  const allExpiries = [...kyc.expires, ...vehicleResult.expires].sort((a, b) => a.getTime() - b.getTime());
  const documentsVerified =
    kyc.valid && (vehicles.length === 0 || vehicleResult.valid);
  const documentsExpireAt = allExpiries.length > 0 ? allExpiries[0].toISOString() : undefined;
  const vehicleExpiries = [...vehicleResult.expires].sort((a, b) => a.getTime() - b.getTime());
  const vehicleDocumentsExpireAt =
    vehicleExpiries.length > 0 ? vehicleExpiries[0].toISOString() : undefined;

  const storedKyc = String(rider.kycStatus ?? 'pending');
  let effectiveKycStatus: string = storedKyc;
  if (kyc.valid) {
    effectiveKycStatus = 'approved';
  } else if (storedKyc === 'approved') {
    effectiveKycStatus = 'expired';
  }
  if (effectiveKycStatus !== 'approved') {
    add('KYC_NOT_APPROVED', `Rider KYC status is ${effectiveKycStatus}, expected approved`);
  }

  // Chunk 5.3: shift-start selfie/liveness verification is required and a
  // failed/expired check blocks going online just like document/KYC blockers.
  const selfie = evaluateShiftSelfieState(rider, now, env);
  if (!selfie.verified) {
    const code = selfie.blockerCode ?? 'SELFIE_VERIFICATION_REQUIRED';
    add(code, 'A valid shift-start selfie/liveness verification is required');
  }

  const uniqueReasons = [...new Set(blockers.map((blocker) => blocker.code))];
  return {
    canGoOnline: uniqueReasons.length === 0,
    blockingReasons: uniqueReasons,
    blockingDetails: blockers,
    kycDocumentsValid: kyc.valid,
    vehicleDocumentsValid: vehicleResult.valid,
    ...(vehicleDocumentsExpireAt ? { vehicleDocumentsExpireAt } : {}),
    documentsVerified,
    ...(documentsExpireAt ? { documentsExpireAt } : {}),
    ...(selectedVehicle?.vehicleId ? { activeVehicleId: String(selectedVehicle.vehicleId) } : {}),
    effectiveKycStatus,
    shiftSelfieVerified: selfie.verified,
    ...(selfie.verifiedAt ? { shiftSelfieVerifiedAt: selfie.verifiedAt } : {}),
    ...(selfie.expiresAt ? { shiftSelfieExpiresAt: selfie.expiresAt } : {}),
  };
}
