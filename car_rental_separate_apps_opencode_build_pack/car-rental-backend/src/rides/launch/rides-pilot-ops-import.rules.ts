import { createHash } from 'node:crypto';
import { RIDER_DOCUMENT_TYPES, type RiderDocumentType } from '../../delivery/contracts/common.dto';
import { RIDE_VEHICLE_CLASSES, type RideVehicleClass } from '../contracts/ride-domain';
import { RIDE_CLASS_MIN_SEATS, RIDE_CLASS_PERMIT_KEYS } from '../dispatch/ride-eligibility';
import { resolveRideHeartbeatMaxAgeSeconds } from '../dispatch/ride-dispatch.rules';

/**
 * Local Rides controlled pilot ops supply import rules (Option B).
 *
 * Pure, deterministic, no I/O. Validates and normalizes an ops-controlled
 * manifest into real (non-synthetic) rider/vehicle/document/availability
 * records. Every imported document/vehicle/KYC claim must carry a non-dev
 * verification provider, provider reference and evidence reference; every
 * batch must carry two-person approval (ops_lead + compliance) distinct from
 * the preparer. Missing/placeholder/synthetic/expired/stale evidence fails
 * closed. This module never creates approvals and never fabricates supply.
 */

export const RIDE_PILOT_OPS_IMPORT_SCHEMA_VERSION = 'rides-pilot-ops-import/v1';
export const RIDE_PILOT_OPS_IMPORT_MAX_RIDERS = 200;
export const RIDE_PILOT_OPS_IMPORT_MAX_DOCUMENTS_PER_RIDER = 20;
export const RIDE_PILOT_OPS_IMPORT_REQUIRED_APPROVAL_ROLES = ['ops_lead', 'compliance'] as const;
export const RIDE_PILOT_OPS_IMPORT_ALLOWED_APPROVAL_ROLES = [
  'owner',
  'ops_lead',
  'support_lead',
  'finance',
  'security_lead',
  'compliance',
] as const;
export const RIDE_PILOT_OPS_IMPORT_REQUIRED_RIDER_DOCUMENTS = [
  'aadhaar',
  'pan',
  'driving_licence',
  'selfie',
] as const;
export const RIDE_PILOT_OPS_IMPORT_REQUIRED_VEHICLE_DOCUMENTS = ['rc', 'insurance', 'puc'] as const;
export const RIDE_PILOT_OPS_IMPORT_EXPIRING_DOCUMENTS = [
  'driving_licence',
  'rc',
  'insurance',
  'puc',
] as const;
export const RIDE_PILOT_OPS_IMPORT_VEHICLE_DOCUMENTS = [
  'rc',
  'insurance',
  'puc',
  'permit',
] as const;
export const RIDE_PILOT_OPS_IMPORT_ALLOWED_DOCUMENT_STATUSES = ['verified', 'approved'] as const;
export const RIDE_PILOT_OPS_IMPORT_ALLOWED_AVAILABILITY_STATUSES = ['ONLINE', 'IDLE'] as const;
export const RIDE_PILOT_OPS_IMPORT_MAX_LOCATION_ACCURACY_M = 150;

export const RIDE_PILOT_OPS_IMPORT_PLACEHOLDER_RE =
  /^(?:pending|tbd|todo|test|testing|placeholder|change[-_ ]?me|n\/?a|none|unsigned|sample|example|dummy|fake|mock)$/i;
export const RIDE_PILOT_OPS_IMPORT_BLOCKED_PROVIDER_RE =
  /(?:^|[-_ ])(?:dev|test|testing|mock|fake|dummy|placeholder|manual[-_ ]?entry)(?:$|[-_ ])|dev[-_]?kyc|manual[-_]?entry/i;
export const RIDE_PILOT_OPS_IMPORT_BATCH_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{5,63}$/;
export const RIDE_PILOT_OPS_IMPORT_PHONE_RE = /^[6-9][0-9]{9}$/;
export const RIDE_PILOT_OPS_IMPORT_MASKED_NUMBER_RE = /^\*{4,}[A-Za-z0-9]{2,4}$/;
export const RIDE_PILOT_OPS_IMPORT_LAST4_RE = /^[A-Za-z0-9]{2,4}$/;
export const RIDE_PILOT_OPS_IMPORT_REGISTRATION_STANDARD_RE = /^[A-Z]{2}\d{1,2}[A-Z]{1,3}\d{4}$/;
export const RIDE_PILOT_OPS_IMPORT_REGISTRATION_BH_RE = /^\d{2}BH\d{4}[A-Z]{1,2}$/;

type JsonObject = Record<string, any>;

export interface RidePilotOpsImportPreparedBy {
  name: string;
  role: string;
  at: string;
}

export interface RidePilotOpsImportApproval {
  role: string;
  name: string;
  approvalRef: string;
  at: string;
}

export interface RidePilotOpsImportOpsMeta {
  batchId: string;
  manifestHash: string;
  source: string;
  evidenceRef: string;
  externalRef: string;
  preparedBy: { name: string; role: string; at: string };
  approvedBy: Array<{ role: string; name: string; approvalRef: string; at: string }>;
  verificationEvidenceRef?: string;
}

export interface RidePilotOpsImportNormalizedDocument {
  documentId: string;
  type: RiderDocumentType;
  scope: 'rider' | 'vehicle';
  status: 'verified' | 'approved';
  vehicleId?: string;
  fileReference: string;
  numberMasked?: string;
  expiresAt?: string;
  verifiedAt: string;
  verificationProvider: string;
  providerReference: string;
  verificationEvidenceRef: string;
  manualReview: boolean;
  opsImport: RidePilotOpsImportOpsMeta;
}

export interface RidePilotOpsImportNormalizedVehicle {
  vehicleId: string;
  riderId: string;
  companyId: string;
  registrationNumber: string;
  vehicleClass: RideVehicleClass;
  seats: number;
  isAC: boolean;
  make?: string;
  model?: string;
  status: 'active';
  verifiedAt: string;
  verificationProvider: string;
  providerReference: string;
  verificationEvidenceRef: string;
  documentsVerified: true;
  documentsExpireAt: string;
  documentIds: string[];
  opsImport: RidePilotOpsImportOpsMeta;
}

export interface RidePilotOpsImportNormalizedAvailability {
  riderId: string;
  companyId: string;
  status: 'ONLINE' | 'IDLE';
  acceptingJobs: true;
  lat: number;
  lng: number;
  accuracyM: number;
  capturedAt: string;
  source: string;
  deviceId: string;
  evidenceRef: string;
  opsImport: RidePilotOpsImportOpsMeta;
}

export interface RidePilotOpsImportNormalizedRider {
  riderId: string;
  companyId: string;
  zoneId: string;
  opsRiderRef: string;
  phone: string;
  fullName: string;
  city: string;
  emergencyContact: { name: string; phone: string };
  zoneIds: string[];
  status: 'active';
  onboardingStatus: 'active';
  kycStatus: 'approved';
  kycVerifiedAt: string;
  kycProvider: string;
  kycApprovalRef: string;
  documentsVerified: true;
  documentsExpireAt: string;
  activeVehicleId: string;
  vehicleClasses: RideVehicleClass[];
  vehicle: RidePilotOpsImportNormalizedVehicle;
  documents: RidePilotOpsImportNormalizedDocument[];
  availability?: RidePilotOpsImportNormalizedAvailability;
  opsImport: RidePilotOpsImportOpsMeta;
}

export interface RidePilotOpsImportNormalizedBatch {
  schemaVersion: string;
  batchId: string;
  companyId: string;
  zoneId: string;
  source: string;
  evidenceRef: string;
  manifestHash: string;
  preparedBy: RidePilotOpsImportPreparedBy;
  approvedBy: RidePilotOpsImportApproval[];
  riders: RidePilotOpsImportNormalizedRider[];
  summary: {
    riderCount: number;
    vehicleCount: number;
    documentCount: number;
    riderDocumentCount: number;
    vehicleDocumentCount: number;
    onlineAvailabilityCount: number;
  };
}

export interface RidePilotOpsImportValidationOptions {
  now?: Date;
  env?: NodeJS.ProcessEnv;
  zone?: JsonObject | null;
  requireZone?: boolean;
  expectedCompanyId?: string;
  expectedZoneId?: string;
  heartbeatMaxAgeSec?: number;
}

export interface RidePilotOpsImportValidationResult {
  ok: boolean;
  blockers: string[];
  manifestHash: string;
  summary: {
    riderCount: number;
    vehicleCount: number;
    documentCount: number;
    onlineAvailabilityCount: number;
  };
  normalized?: RidePilotOpsImportNormalizedBatch;
}

function isPlainObject(value: unknown): value is JsonObject {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function clean(value: unknown): string {
  return typeof value === 'string' ? value.trim() : value === undefined || value === null ? '' : String(value).trim();
}

function isPlaceholder(value: unknown): boolean {
  const text = clean(value);
  return !text || RIDE_PILOT_OPS_IMPORT_PLACEHOLDER_RE.test(text);
}

function isBlockedProvider(value: unknown): boolean {
  const text = clean(value);
  if (!text || isPlaceholder(text)) return true;
  return RIDE_PILOT_OPS_IMPORT_BLOCKED_PROVIDER_RE.test(text);
}

function parseDate(value: unknown): Date | null {
  if (value === undefined || value === null || value === '') return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date : null;
}

function isNotFuture(date: Date, now: Date, toleranceMs = 60_000): boolean {
  return date.getTime() <= now.getTime() + toleranceMs;
}

function normalizeRegistration(raw: unknown): { ok: boolean; normalized: string } {
  const normalized = clean(raw).replace(/[\s-]+/g, '').toUpperCase();
  const ok =
    RIDE_PILOT_OPS_IMPORT_REGISTRATION_STANDARD_RE.test(normalized) ||
    RIDE_PILOT_OPS_IMPORT_REGISTRATION_BH_RE.test(normalized);
  return { ok, normalized };
}

function containsForbiddenSyntheticMarkers(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(containsForbiddenSyntheticMarkers);
  if (!isPlainObject(value)) return false;
  if (
    Object.prototype.hasOwnProperty.call(value, 'syntheticSeed') ||
    Object.prototype.hasOwnProperty.call(value, 'seedSource')
  ) {
    return true;
  }
  if (value.synthetic === true) return true;
  return Object.values(value).some(containsForbiddenSyntheticMarkers);
}

function stableJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map((entry) => stableJson(entry)).join(',')}]`;
  const keys = Object.keys(value as JsonObject).sort();
  return `{${keys
    .map((key) => `${JSON.stringify(key)}:${stableJson((value as JsonObject)[key])}`)
    .join(',')}}`;
}

function digest(prefix: string, basis: string): string {
  return `${prefix}_${createHash('sha256').update(basis).digest('hex').slice(0, 20)}`;
}

export function computeRidePilotOpsImportManifestHash(rawManifest: unknown): string {
  return createHash('sha256').update(stableJson(rawManifest)).digest('hex');
}

function validateEvidenceText(
  value: unknown,
  add: (code: string) => void,
  codePrefix: string,
  label: string,
  options: { max?: number; min?: number } = {},
): string {
  const text = clean(value);
  const max = options.max ?? 300;
  const min = options.min ?? 2;
  if (!text || text.length < min || text.length > max || /[\r\n]/.test(text) || isPlaceholder(text)) {
    add(`${codePrefix}_${label}_INVALID`);
    return '';
  }
  return text;
}

function validateProvider(
  value: unknown,
  add: (code: string) => void,
  codePrefix: string,
  label: string,
): string {
  const text = clean(value);
  if (isBlockedProvider(text) || text.length > 120) {
    add(`${codePrefix}_${label}_INVALID`);
    return '';
  }
  return text;
}

function validateDocumentSet(
  input: {
    index: number;
    riderId: string;
    vehicleId: string;
    companyId: string;
    docsRaw: unknown;
    batchMeta: Omit<RidePilotOpsImportOpsMeta, 'externalRef' | 'verificationEvidenceRef'>;
    opsRiderRef: string;
    now: Date;
    add: (code: string) => void;
  },
): RidePilotOpsImportNormalizedDocument[] {
  const { index, riderId, vehicleId, companyId, docsRaw, batchMeta, opsRiderRef, now, add } = input;
  if (!Array.isArray(docsRaw) || docsRaw.length === 0) {
    add(`DOCUMENTS_REQUIRED:${index}`);
    return [];
  }
  if (docsRaw.length > RIDE_PILOT_OPS_IMPORT_MAX_DOCUMENTS_PER_RIDER) {
    add(`DOCUMENTS_TOO_MANY:${index}`);
  }
  const normalized: RidePilotOpsImportNormalizedDocument[] = [];
  const seenKeys = new Set<string>();
  for (let docIndex = 0; docIndex < docsRaw.length; docIndex += 1) {
    const rawDoc = docsRaw[docIndex];
    if (!isPlainObject(rawDoc)) {
      add(`DOCUMENT_INVALID:${index}:${docIndex}`);
      continue;
    }
    if (containsForbiddenSyntheticMarkers(rawDoc)) {
      add(`SYNTHETIC_MARKER_FORBIDDEN:${index}:${docIndex}`);
    }
    const typeRaw = clean(rawDoc.type).toLowerCase();
    if (!(RIDER_DOCUMENT_TYPES as readonly string[]).includes(typeRaw)) {
      add(`DOCUMENT_TYPE_INVALID:${index}:${docIndex}`);
      continue;
    }
    const type = typeRaw as RiderDocumentType;
    const scope: 'rider' | 'vehicle' = (RIDE_PILOT_OPS_IMPORT_VEHICLE_DOCUMENTS as readonly string[]).includes(type)
      ? 'vehicle'
      : 'rider';
    const key = `${scope}:${type}`;
    if (seenKeys.has(key)) {
      add(`DUPLICATE_DOCUMENT_TYPE:${index}:${type}`);
    }
    seenKeys.add(key);
    if (
      Object.prototype.hasOwnProperty.call(rawDoc, 'number') ||
      Object.prototype.hasOwnProperty.call(rawDoc, 'documentNumber')
    ) {
      add(`RAW_DOCUMENT_NUMBER_FORBIDDEN:${index}:${type}`);
    }
    const statusRaw = clean(rawDoc.status).toLowerCase();
    if (!(RIDE_PILOT_OPS_IMPORT_ALLOWED_DOCUMENT_STATUSES as readonly string[]).includes(statusRaw)) {
      add(`DOCUMENT_STATUS_INVALID:${index}:${type}`);
    }
    const status = statusRaw as 'verified' | 'approved';
    const fileReference = validateEvidenceText(
      rawDoc.fileReference,
      add,
      `DOCUMENT_${type}`,
      'FILE_REF',
      { min: 3, max: 4096 },
    );
    let expiresAt: Date | null = null;
    if (rawDoc.expiresAt !== undefined && rawDoc.expiresAt !== null && clean(rawDoc.expiresAt) !== '') {
      expiresAt = parseDate(rawDoc.expiresAt);
      if (!expiresAt) add(`DOCUMENT_EXPIRY_INVALID:${index}:${type}`);
      else if (expiresAt.getTime() <= now.getTime()) add(`DOCUMENT_EXPIRED:${index}:${type}`);
    } else if ((RIDE_PILOT_OPS_IMPORT_EXPIRING_DOCUMENTS as readonly string[]).includes(type)) {
      add(`DOCUMENT_EXPIRY_REQUIRED:${index}:${type}`);
    }
    const verifiedAt = parseDate(rawDoc.verifiedAt);
    if (!verifiedAt) {
      add(`DOCUMENT_VERIFIED_AT_INVALID:${index}:${type}`);
    } else if (!isNotFuture(verifiedAt, now)) {
      add(`DOCUMENT_VERIFIED_AT_FUTURE:${index}:${type}`);
    }
    const verificationProvider = validateProvider(
      rawDoc.verificationProvider,
      add,
      `DOCUMENT_${type}`,
      'PROVIDER',
    );
    const providerReference = validateEvidenceText(
      rawDoc.providerReference,
      add,
      `DOCUMENT_${type}`,
      'PROVIDER_REF',
      { min: 2, max: 160 },
    );
    const verificationEvidenceRef = validateEvidenceText(
      rawDoc.verificationEvidenceRef,
      add,
      `DOCUMENT_${type}`,
      'EVIDENCE_REF',
      { min: 3, max: 300 },
    );
    let numberMasked: string | undefined;
    if (rawDoc.numberMasked !== undefined && rawDoc.numberMasked !== null) {
      const masked = clean(rawDoc.numberMasked);
      if (!RIDE_PILOT_OPS_IMPORT_MASKED_NUMBER_RE.test(masked)) {
        add(`DOCUMENT_NUMBER_MASK_INVALID:${index}:${type}`);
      } else {
        numberMasked = masked;
      }
    } else if (rawDoc.numberLast4 !== undefined && rawDoc.numberLast4 !== null) {
      const last4 = clean(rawDoc.numberLast4);
      if (!RIDE_PILOT_OPS_IMPORT_LAST4_RE.test(last4)) {
        add(`DOCUMENT_NUMBER_MASK_INVALID:${index}:${type}`);
      } else {
        numberMasked = `******${last4.toUpperCase()}`;
      }
    }
    const documentId = digest(
      'rdoc_ops',
      [companyId, riderId, type, scope === 'vehicle' ? vehicleId : ''].join('|'),
    );
    normalized.push({
      documentId,
      type,
      scope,
      status,
      ...(scope === 'vehicle' ? { vehicleId } : {}),
      fileReference,
      ...(numberMasked ? { numberMasked } : {}),
      ...(expiresAt ? { expiresAt: expiresAt.toISOString() } : {}),
      verifiedAt: verifiedAt ? verifiedAt.toISOString() : '',
      verificationProvider,
      providerReference,
      verificationEvidenceRef,
      manualReview: false,
      opsImport: {
        ...batchMeta,
        externalRef: opsRiderRef,
        verificationEvidenceRef,
      },
    });
  }
  const presentTypes = new Set(normalized.map((doc) => doc.type));
  for (const required of [
    ...RIDE_PILOT_OPS_IMPORT_REQUIRED_RIDER_DOCUMENTS,
    ...RIDE_PILOT_OPS_IMPORT_REQUIRED_VEHICLE_DOCUMENTS,
  ]) {
    if (!presentTypes.has(required as RiderDocumentType)) {
      add(`REQUIRED_DOCUMENT_MISSING:${index}:${required}`);
    }
  }
  return normalized;
}

export function validateRidePilotOpsImportManifest(
  rawManifest: unknown,
  options: RidePilotOpsImportValidationOptions = {},
): RidePilotOpsImportValidationResult {
  const now =
    options.now instanceof Date && Number.isFinite(options.now.getTime()) ? options.now : new Date();
  const env = options.env ?? {};
  const heartbeatMaxAgeSec =
    options.heartbeatMaxAgeSec && Number.isFinite(options.heartbeatMaxAgeSec)
      ? Math.max(5, Math.min(300, Math.trunc(options.heartbeatMaxAgeSec)))
      : resolveRideHeartbeatMaxAgeSeconds(env);
  const blockers: string[] = [];
  const add = (code: string) => {
    if (code && !blockers.includes(code)) blockers.push(code);
  };
  const manifestHash = computeRidePilotOpsImportManifestHash(rawManifest);

  if (!isPlainObject(rawManifest)) {
    add('MANIFEST_INVALID');
    return {
      ok: false,
      blockers,
      manifestHash,
      summary: { riderCount: 0, vehicleCount: 0, documentCount: 0, onlineAvailabilityCount: 0 },
    };
  }
  if (containsForbiddenSyntheticMarkers(rawManifest)) add('SYNTHETIC_MARKER_FORBIDDEN');

  const schemaVersion = clean(rawManifest.schemaVersion);
  if (schemaVersion !== RIDE_PILOT_OPS_IMPORT_SCHEMA_VERSION) {
    add('SCHEMA_VERSION_UNSUPPORTED');
  }
  const batchId = clean(rawManifest.batchId);
  if (!RIDE_PILOT_OPS_IMPORT_BATCH_ID_RE.test(batchId)) add('BATCH_ID_INVALID');
  const companyId = clean(rawManifest.companyId);
  if (!companyId || companyId.length > 120) add('COMPANY_ID_INVALID');
  if (options.expectedCompanyId && companyId && companyId !== clean(options.expectedCompanyId)) {
    add('COMPANY_MISMATCH');
  }
  const zoneId = clean(rawManifest.zoneId);
  if (!zoneId || zoneId.length > 120) add('ZONE_ID_INVALID');
  if (options.expectedZoneId && zoneId && zoneId !== clean(options.expectedZoneId)) {
    add('ZONE_MISMATCH');
  }
  const source = clean(rawManifest.source);
  if (!source || isPlaceholder(source) || source.length > 120) add('SOURCE_INVALID');
  const evidenceRef = clean(rawManifest.evidenceRef);
  if (!evidenceRef || isPlaceholder(evidenceRef) || evidenceRef.length > 300 || /[\r\n]/.test(evidenceRef)) {
    add('EVIDENCE_REF_INVALID');
  }

  let preparedBy: RidePilotOpsImportPreparedBy | undefined;
  if (!isPlainObject(rawManifest.preparedBy)) {
    add('PREPARED_BY_REQUIRED');
  } else {
    const name = clean(rawManifest.preparedBy.name);
    const role = clean(rawManifest.preparedBy.role).toLowerCase();
    const at = parseDate(rawManifest.preparedBy.at);
    if (name.length < 2 || name.length > 120 || isPlaceholder(name)) add('PREPARED_BY_NAME_INVALID');
    if (!role || role.length > 60 || isPlaceholder(role)) add('PREPARED_BY_ROLE_INVALID');
    if (!at) add('PREPARED_BY_AT_INVALID');
    else if (!isNotFuture(at, now)) add('PREPARED_BY_AT_FUTURE');
    if (name && role && at) {
      preparedBy = { name, role, at: at.toISOString() };
    }
  }

  const approvedBy: RidePilotOpsImportApproval[] = [];
  if (!Array.isArray(rawManifest.approvedBy) || rawManifest.approvedBy.length === 0) {
    add('APPROVALS_REQUIRED');
  } else {
    const seenRoles = new Set<string>();
    const seenNames = new Set<string>();
    for (let index = 0; index < rawManifest.approvedBy.length; index += 1) {
      const rawApproval = rawManifest.approvedBy[index];
      if (!isPlainObject(rawApproval)) {
        add(`APPROVAL_INVALID:${index}`);
        continue;
      }
      const role = clean(rawApproval.role).toLowerCase();
      if (!(RIDE_PILOT_OPS_IMPORT_ALLOWED_APPROVAL_ROLES as readonly string[]).includes(role)) {
        add(`APPROVAL_ROLE_UNKNOWN:${index}`);
        continue;
      }
      if (seenRoles.has(role)) add(`APPROVAL_ROLE_DUPLICATE:${role}`);
      seenRoles.add(role);
      const name = clean(rawApproval.name);
      if (name.length < 2 || name.length > 120 || isPlaceholder(name)) {
        add(`APPROVAL_SIGNER_INVALID:${role}`);
      }
      const normalizedName = name.toLowerCase();
      if (normalizedName && seenNames.has(normalizedName)) {
        add(`APPROVAL_SIGNER_DUPLICATE:${role}`);
      }
      seenNames.add(normalizedName);
      if (preparedBy && normalizedName && normalizedName === preparedBy.name.toLowerCase()) {
        add(`APPROVER_PREPARER_SAME:${role}`);
      }
      const approvalRef = clean(rawApproval.approvalRef);
      if (!approvalRef || isPlaceholder(approvalRef) || approvalRef.length > 160 || /[\r\n]/.test(approvalRef)) {
        add(`APPROVAL_REF_INVALID:${role}`);
      }
      const at = parseDate(rawApproval.at);
      if (!at) add(`APPROVAL_AT_INVALID:${role}`);
      else if (!isNotFuture(at, now)) add(`APPROVAL_AT_FUTURE:${role}`);
      if (name && approvalRef && at) {
        approvedBy.push({ role, name, approvalRef, at: at.toISOString() });
      }
    }
    for (const requiredRole of RIDE_PILOT_OPS_IMPORT_REQUIRED_APPROVAL_ROLES) {
      if (!seenRoles.has(requiredRole)) add(`APPROVAL_ROLE_MISSING:${requiredRole}`);
    }
  }

  const zone = options.zone && isPlainObject(options.zone) ? options.zone : null;
  if (options.requireZone && !zone) add('ZONE_NOT_FOUND');
  if (zone) {
    if (zone.companyId && clean(zone.companyId) !== companyId) add('ZONE_COMPANY_MISMATCH');
    if (zone.zoneId && clean(zone.zoneId) !== zoneId) add('ZONE_ID_MISMATCH');
    if (companyId && !zone.companyId) add('ZONE_COMPANY_MISSING');
    if (zoneId && !zone.zoneId) add('ZONE_ID_MISSING');
  }
  const zoneEnabledClasses = Array.isArray(zone?.enabledVehicleClasses)
    ? zone!.enabledVehicleClasses.map((entry: unknown) => clean(entry).toUpperCase()).filter(Boolean)
    : [];
  const zonePermitFlags = isPlainObject(zone?.permitFlags) ? zone!.permitFlags : {};

  const ridersRaw = rawManifest.riders;
  const normalizedRiders: RidePilotOpsImportNormalizedRider[] = [];
  let totalDocuments = 0;
  let totalOnline = 0;
  if (!Array.isArray(ridersRaw) || ridersRaw.length === 0) {
    add('RIDERS_REQUIRED');
  } else if (ridersRaw.length > RIDE_PILOT_OPS_IMPORT_MAX_RIDERS) {
    add(`RIDERS_TOO_MANY:${RIDE_PILOT_OPS_IMPORT_MAX_RIDERS}`);
  }

  if (Array.isArray(ridersRaw)) {
    const seenRefs = new Set<string>();
    const seenPhones = new Set<string>();
    const seenRegistrations = new Set<string>();
    const batchMetaBase =
      preparedBy && approvedBy.length > 0
        ? {
            batchId,
            manifestHash,
            source,
            evidenceRef,
            preparedBy: { name: preparedBy.name, role: preparedBy.role, at: preparedBy.at },
            approvedBy: approvedBy.map((entry) => ({
              role: entry.role,
              name: entry.name,
              approvalRef: entry.approvalRef,
              at: entry.at,
            })),
          }
        : null;

    for (let index = 0; index < ridersRaw.length; index += 1) {
      const rawRider = ridersRaw[index];
      if (!isPlainObject(rawRider)) {
        add(`RIDER_INVALID:${index}`);
        continue;
      }
      if (containsForbiddenSyntheticMarkers(rawRider)) {
        add(`SYNTHETIC_MARKER_FORBIDDEN:${index}`);
      }
      const opsRiderRef = clean(rawRider.opsRiderRef);
      if (
        opsRiderRef.length < 2 ||
        opsRiderRef.length > 120 ||
        isPlaceholder(opsRiderRef) ||
        /[\r\n]/.test(opsRiderRef)
      ) {
        add(`RIDER_REF_INVALID:${index}`);
      } else if (seenRefs.has(opsRiderRef)) {
        add(`DUPLICATE_RIDER_REF:${index}`);
      } else {
        seenRefs.add(opsRiderRef);
      }
      const phone = clean(rawRider.phone);
      if (!RIDE_PILOT_OPS_IMPORT_PHONE_RE.test(phone)) {
        add(`RIDER_PHONE_INVALID:${index}`);
      } else if (seenPhones.has(phone)) {
        add(`DUPLICATE_RIDER_PHONE:${index}`);
      } else {
        seenPhones.add(phone);
      }
      const fullName = clean(rawRider.fullName);
      if (fullName.length < 2 || fullName.length > 120 || isPlaceholder(fullName)) {
        add(`RIDER_NAME_INVALID:${index}`);
      }
      const city = clean(rawRider.city);
      if (city.length < 2 || city.length > 80 || isPlaceholder(city)) {
        add(`RIDER_CITY_INVALID:${index}`);
      }
      let emergencyContact = { name: '', phone: '' };
      if (!isPlainObject(rawRider.emergencyContact)) {
        add(`EMERGENCY_CONTACT_REQUIRED:${index}`);
      } else {
        const ecName = clean(rawRider.emergencyContact.name);
        const ecPhone = clean(rawRider.emergencyContact.phone);
        if (ecName.length < 2 || ecName.length > 120 || isPlaceholder(ecName)) {
          add(`EMERGENCY_CONTACT_NAME_INVALID:${index}`);
        }
        if (!RIDE_PILOT_OPS_IMPORT_PHONE_RE.test(ecPhone)) {
          add(`EMERGENCY_CONTACT_PHONE_INVALID:${index}`);
        }
        emergencyContact = { name: ecName, phone: ecPhone };
      }
      let zoneIds = zoneId ? [zoneId] : [];
      if (rawRider.zoneIds !== undefined && rawRider.zoneIds !== null) {
        if (!Array.isArray(rawRider.zoneIds) || rawRider.zoneIds.length === 0 || rawRider.zoneIds.length > 30) {
          add(`RIDER_ZONES_INVALID:${index}`);
        } else {
          const normalizedZones = [
            ...new Set(rawRider.zoneIds.map((entry: unknown) => clean(entry)).filter(Boolean)),
          ];
          if (normalizedZones.length !== rawRider.zoneIds.length || normalizedZones.some((entry) => entry.length > 120)) {
            add(`RIDER_ZONES_INVALID:${index}`);
          }
          if (zoneId && !normalizedZones.includes(zoneId)) {
            add(`RIDER_ZONE_MISSING_BATCH_ZONE:${index}`);
          }
          zoneIds = normalizedZones;
        }
      }

      let kycProvider = '';
      let kycApprovalRef = '';
      let kycVerifiedAt: Date | null = null;
      if (!isPlainObject(rawRider.kyc)) {
        add(`KYC_REQUIRED:${index}`);
      } else {
        kycProvider = validateProvider(rawRider.kyc.provider, add, 'KYC', 'PROVIDER');
        kycApprovalRef = validateEvidenceText(
          rawRider.kyc.approvalRef,
          add,
          'KYC',
          'APPROVAL_REF',
          { min: 3, max: 200 },
        );
        kycVerifiedAt = parseDate(rawRider.kyc.verifiedAt);
        if (!kycVerifiedAt) add(`KYC_VERIFIED_AT_INVALID:${index}`);
        else if (!isNotFuture(kycVerifiedAt, now)) add(`KYC_VERIFIED_AT_FUTURE:${index}`);
      }

      let vehicle: RidePilotOpsImportNormalizedVehicle | undefined;
      const rawVehicle = rawRider.vehicle;
      const riderId = digest('rider_ops', [companyId, opsRiderRef].join('|'));
      if (!isPlainObject(rawVehicle)) {
        add(`VEHICLE_REQUIRED:${index}`);
      } else {
        if (containsForbiddenSyntheticMarkers(rawVehicle)) {
          add(`SYNTHETIC_MARKER_FORBIDDEN:${index}:vehicle`);
        }
        const registration = normalizeRegistration(rawVehicle.registrationNumber);
        if (!registration.ok) {
          add(`VEHICLE_REGISTRATION_INVALID:${index}`);
        } else if (seenRegistrations.has(registration.normalized)) {
          add(`DUPLICATE_VEHICLE_REGISTRATION:${index}`);
        } else {
          seenRegistrations.add(registration.normalized);
        }
        const vehicleClass = clean(rawVehicle.vehicleClass).toUpperCase() as RideVehicleClass;
        const validClass = (RIDE_VEHICLE_CLASSES as readonly string[]).includes(vehicleClass);
        if (!validClass) add(`VEHICLE_CLASS_INVALID:${index}`);
        const seats = Number(rawVehicle.seats);
        if (!Number.isInteger(seats) || seats < 1 || seats > 20) {
          add(`VEHICLE_SEATS_INVALID:${index}`);
        } else if (validClass && seats < RIDE_CLASS_MIN_SEATS[vehicleClass]) {
          add(`VEHICLE_SEATS_INSUFFICIENT:${index}:${vehicleClass}`);
        }
        let isAC = false;
        if (rawVehicle.isAC !== undefined && rawVehicle.isAC !== null) {
          if (typeof rawVehicle.isAC !== 'boolean') add(`VEHICLE_IS_AC_INVALID:${index}`);
          else isAC = rawVehicle.isAC;
        }
        const make = rawVehicle.make !== undefined && rawVehicle.make !== null ? clean(rawVehicle.make) : undefined;
        const model = rawVehicle.model !== undefined && rawVehicle.model !== null ? clean(rawVehicle.model) : undefined;
        if (make && make.length > 80) add(`VEHICLE_MAKE_INVALID:${index}`);
        if (model && model.length > 80) add(`VEHICLE_MODEL_INVALID:${index}`);
        const verificationProvider = validateProvider(
          rawVehicle.verificationProvider,
          add,
          'VEHICLE',
          'VERIFICATION_PROVIDER',
        );
        const providerReference = validateEvidenceText(
          rawVehicle.providerReference,
          add,
          'VEHICLE',
          'PROVIDER_REF',
          { min: 2, max: 160 },
        );
        const verificationEvidenceRef = validateEvidenceText(
          rawVehicle.verificationEvidenceRef,
          add,
          'VEHICLE',
          'VERIFICATION_EVIDENCE_REF',
          { min: 3, max: 300 },
        );
        const verifiedAt = parseDate(rawVehicle.verifiedAt);
        if (!verifiedAt) add(`VEHICLE_VERIFIED_AT_INVALID:${index}`);
        else if (!isNotFuture(verifiedAt, now)) add(`VEHICLE_VERIFIED_AT_FUTURE:${index}`);
        if (zone) {
          if (validClass && !zoneEnabledClasses.includes(vehicleClass)) {
            add(`ZONE_VEHICLE_CLASS_NOT_ENABLED:${index}:${vehicleClass}`);
          }
          if (validClass) {
            const permitKey = RIDE_CLASS_PERMIT_KEYS[vehicleClass];
            if (permitKey && zonePermitFlags[permitKey] !== true) {
              add(`ZONE_PERMIT_NOT_ENABLED:${index}:${permitKey}`);
            }
          }
        }
        const vehicleId = digest('veh_ops', [companyId, registration.normalized].join('|'));
        const docs = validateDocumentSet({
          index,
          riderId,
          vehicleId,
          companyId,
          docsRaw: rawRider.documents,
          batchMeta: batchMetaBase ?? {
            batchId,
            manifestHash,
            source,
            evidenceRef,
            preparedBy: { name: '', role: '', at: '' },
            approvedBy: [],
          },
          opsRiderRef,
          now,
          add,
        });
        const vehicleDocExpiries = docs
          .filter((doc) => doc.scope === 'vehicle' && doc.expiresAt)
          .map((doc) => doc.expiresAt!)
          .sort();
        const documentIds = docs.filter((doc) => doc.scope === 'vehicle').map((doc) => doc.documentId);
        const opsImport: RidePilotOpsImportOpsMeta = {
          batchId,
          manifestHash,
          source,
          evidenceRef,
          externalRef: opsRiderRef,
          preparedBy: batchMetaBase?.preparedBy ?? { name: '', role: '', at: '' },
          approvedBy: batchMetaBase?.approvedBy ?? [],
          verificationEvidenceRef,
        };
        if (vehicleDocExpiries.length > 0 && registration.ok && validClass && Number.isInteger(seats) && verifiedAt) {
          vehicle = {
            vehicleId,
            riderId,
            companyId,
            registrationNumber: registration.normalized,
            vehicleClass,
            seats,
            isAC,
            ...(make ? { make } : {}),
            ...(model ? { model } : {}),
            status: 'active',
            verifiedAt: verifiedAt.toISOString(),
            verificationProvider,
            providerReference,
            verificationEvidenceRef,
            documentsVerified: true,
            documentsExpireAt: vehicleDocExpiries[0],
            documentIds,
            opsImport,
          };
        }
        totalDocuments += docs.length;

        const docsVerify = docs;
        const allExpiries = docsVerify
          .filter((doc) => doc.expiresAt)
          .map((doc) => doc.expiresAt!)
          .sort();

        let availability: RidePilotOpsImportNormalizedAvailability | undefined;
        if (rawRider.availability !== undefined && rawRider.availability !== null) {
          if (!isPlainObject(rawRider.availability)) {
            add(`AVAILABILITY_INVALID:${index}`);
          } else {
            if (containsForbiddenSyntheticMarkers(rawRider.availability)) {
              add(`SYNTHETIC_MARKER_FORBIDDEN:${index}:availability`);
            }
            const status = clean(rawRider.availability.status).toUpperCase() as 'ONLINE' | 'IDLE';
            if (!(RIDE_PILOT_OPS_IMPORT_ALLOWED_AVAILABILITY_STATUSES as readonly string[]).includes(status)) {
              add(`AVAILABILITY_STATUS_INVALID:${index}`);
            }
            if (rawRider.availability.acceptingJobs !== true) {
              add(`AVAILABILITY_NOT_ACCEPTING:${index}`);
            }
            const lat = Number(rawRider.availability.lat);
            const lng = Number(rawRider.availability.lng);
            if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) {
              add(`AVAILABILITY_COORDS_INVALID:${index}`);
            }
            const accuracyM = Number(rawRider.availability.accuracyM);
            if (
              !Number.isFinite(accuracyM) ||
              accuracyM < 0 ||
              accuracyM > RIDE_PILOT_OPS_IMPORT_MAX_LOCATION_ACCURACY_M
            ) {
              add(`AVAILABILITY_ACCURACY_INVALID:${index}`);
            }
            const capturedAt = parseDate(rawRider.availability.capturedAt);
            if (!capturedAt) {
              add(`AVAILABILITY_CAPTURED_AT_INVALID:${index}`);
            } else if (
              capturedAt.getTime() > now.getTime() + 60_000 ||
              now.getTime() - capturedAt.getTime() > heartbeatMaxAgeSec * 1000
            ) {
              add(`AVAILABILITY_STALE:${index}`);
            }
            if (
              rawRider.availability.mockLocationFlagged === true ||
              rawRider.availability.mocked === true ||
              rawRider.availability.spoofed === true
            ) {
              add(`AVAILABILITY_SPOOFED:${index}`);
            }
            const availSource = validateEvidenceText(
              rawRider.availability.source,
              add,
              'AVAILABILITY',
              'SOURCE',
              { min: 2, max: 120 },
            );
            const deviceId = validateEvidenceText(
              rawRider.availability.deviceId,
              add,
              'AVAILABILITY',
              'DEVICE_ID',
              { min: 4, max: 120 },
            );
            const availEvidenceRef = validateEvidenceText(
              rawRider.availability.evidenceRef,
              add,
              'AVAILABILITY',
              'EVIDENCE_REF',
              { min: 3, max: 300 },
            );
            if (
              status &&
              Number.isFinite(lat) &&
              Number.isFinite(lng) &&
              Number.isFinite(accuracyM) &&
              capturedAt &&
              availSource &&
              deviceId &&
              availEvidenceRef
            ) {
              availability = {
                riderId,
                companyId,
                status,
                acceptingJobs: true,
                lat,
                lng,
                accuracyM,
                capturedAt: capturedAt.toISOString(),
                source: availSource,
                deviceId,
                evidenceRef: availEvidenceRef,
                opsImport: {
                  batchId,
                  manifestHash,
                  source,
                  evidenceRef,
                  externalRef: opsRiderRef,
                  preparedBy: batchMetaBase?.preparedBy ?? { name: '', role: '', at: '' },
                  approvedBy: batchMetaBase?.approvedBy ?? [],
                  verificationEvidenceRef: availEvidenceRef,
                },
              };
              totalOnline += 1;
            }
          }
        }

        if (
          vehicle &&
          allExpiries.length > 0 &&
          kycVerifiedAt &&
          kycProvider &&
          kycApprovalRef
        ) {
          normalizedRiders.push({
            riderId,
            companyId,
            zoneId,
            opsRiderRef,
            phone,
            fullName,
            city,
            emergencyContact,
            zoneIds,
            status: 'active',
            onboardingStatus: 'active',
            kycStatus: 'approved',
            kycVerifiedAt: kycVerifiedAt.toISOString(),
            kycProvider,
            kycApprovalRef,
            documentsVerified: true,
            documentsExpireAt: allExpiries[0],
            activeVehicleId: vehicle.vehicleId,
            vehicleClasses: [vehicle.vehicleClass],
            vehicle,
            documents: docsVerify,
            ...(availability ? { availability } : {}),
            opsImport: {
              batchId,
              manifestHash,
              source,
              evidenceRef,
              externalRef: opsRiderRef,
              preparedBy: batchMetaBase?.preparedBy ?? { name: '', role: '', at: '' },
              approvedBy: batchMetaBase?.approvedBy ?? [],
              verificationEvidenceRef: kycApprovalRef,
            },
          });
        }
      }
    }
    if (ridersRaw.length > 0 && normalizedRiders.length === 0 && blockers.length === 0) {
      add('NO_VALID_RIDERS');
    }
  }

  const summary = {
    riderCount: normalizedRiders.length,
    vehicleCount: normalizedRiders.length,
    documentCount: totalDocuments,
    onlineAvailabilityCount: totalOnline,
  };
  const ok = blockers.length === 0 && Boolean(preparedBy) && approvedBy.length > 0;
  if (!ok) {
    return { ok: false, blockers, manifestHash, summary };
  }
  const normalized: RidePilotOpsImportNormalizedBatch = {
    schemaVersion,
    batchId,
    companyId,
    zoneId,
    source,
    evidenceRef,
    manifestHash,
    preparedBy: preparedBy!,
    approvedBy,
    riders: normalizedRiders,
    summary: {
      ...summary,
      riderDocumentCount: normalizedRiders.reduce(
        (count, rider) => count + rider.documents.filter((doc) => doc.scope === 'rider').length,
        0,
      ),
      vehicleDocumentCount: normalizedRiders.reduce(
        (count, rider) => count + rider.documents.filter((doc) => doc.scope === 'vehicle').length,
        0,
      ),
    },
  };
  return { ok: true, blockers: [], manifestHash, summary, normalized };
}

export function summarizeRidePilotOpsImportForEvidence(
  result: RidePilotOpsImportValidationResult,
): {
  ok: boolean;
  blockers: string[];
  manifestHash: string;
  summary: RidePilotOpsImportValidationResult['summary'];
} {
  return {
    ok: result.ok,
    blockers: [...result.blockers],
    manifestHash: result.manifestHash,
    summary: { ...result.summary },
  };
}
