import { BadRequestException } from '@nestjs/common';
import { createHash } from 'node:crypto';

export const SELF_DRIVE_CAR_PHOTO_SLOTS = [
  'front',
  'rear',
  'left',
  'right',
  'interior_front',
  'interior_rear',
  'odometer',
  'fuel_battery_gauge',
] as const;

export const SELF_DRIVE_BIKE_PHOTO_SLOTS = [
  'front',
  'rear',
  'left',
  'right',
  'odometer',
  'fuel_battery_gauge',
] as const;

export const SELF_DRIVE_REQUIRED_BOOLEAN_CHECKS = [
  'documentsOk',
  'lightsOk',
  'tyresOk',
  'exteriorOk',
] as const;

export const SELF_DRIVE_SIGN_REQUIRED_ROLES = ['customer'] as const;

function fail(code: string, message: string, extra: Record<string, any> = {}): never {
  throw new BadRequestException({ code, message, ...extra });
}

export function sha256Hex(value: string | Buffer): string {
  return createHash('sha256').update(value).digest('hex');
}

/** Stable canonical JSON (sorted object keys, undefined object values omitted). */
export function canonicalJson(value: any): string {
  if (value === null || value === undefined) return 'null';
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (typeof value === 'object') {
    const keys = Object.keys(value)
      .filter((key) => value[key] !== undefined)
      .sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export function isSelfDriveBooking(booking: any): boolean {
  return booking?.withDriver === false;
}

export function isBikeAssetClass(assetClass: unknown): boolean {
  return /^(bike|motorcycle|scooter|two.?wheeler|2w)$/i.test(String(assetClass || '').trim());
}

export function resolveSelfDriveAssetClass(booking: any, vehicle?: any): string {
  return String(vehicle?.assetClass || booking?.assetClass || 'car')
    .trim()
    .toLowerCase();
}

export function resolveSelfDrivePhotoSlots(assetClass: unknown): string[] {
  return isBikeAssetClass(assetClass)
    ? [...SELF_DRIVE_BIKE_PHOTO_SLOTS]
    : [...SELF_DRIVE_CAR_PHOTO_SLOTS];
}

export function isElectricVehicle(vehicle: any): boolean {
  return /(electric|\bev\b|battery)/i.test(String(vehicle?.fuelType || ''));
}

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

export interface NormalizedSelfDrivePhoto {
  slot: string;
  fileRef: string;
  imageHash?: string;
  capturedAt?: string;
}

export function normalizeSelfDrivePhotoSet(
  rawPhotoSet: unknown,
  assetClass: unknown,
): { photoSet: NormalizedSelfDrivePhoto[]; photoSetHash: string; requiredSlots: string[] } {
  const requiredSlots = resolveSelfDrivePhotoSlots(assetClass);
  if (!Array.isArray(rawPhotoSet)) {
    fail(
      'SELF_DRIVE_PHOTO_SET_INCOMPLETE',
      `A 360 photo set is required with slots: ${requiredSlots.join(', ')}`,
      { missingSlots: requiredSlots, requiredSlots },
    );
  }
  const entries = rawPhotoSet as any[];
  const slots = new Set<string>();
  const fileRefs = new Set<string>();
  const hashes = new Set<string>();
  const photoSet: NormalizedSelfDrivePhoto[] = [];

  for (const entry of entries) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      fail('SELF_DRIVE_PHOTO_INVALID', 'Each photo set entry must be an object with slot and fileRef');
    }
    const slot = String(entry.slot ?? '').trim().toLowerCase();
    if (!/^[a-z0-9_]{2,40}$/.test(slot)) {
      fail('SELF_DRIVE_PHOTO_INVALID', 'Photo slot names must be 2-40 lowercase letters, digits or underscores');
    }
    if (slots.has(slot)) {
      fail('SELF_DRIVE_PHOTO_INVALID', `Duplicate photo set slot: ${slot}`, { slot });
    }
    const fileRef = String(entry.fileRef ?? '').trim();
    if (
      fileRef.length < 3 ||
      fileRef.length > 500 ||
      /\s/.test(fileRef) ||
      hasControlChar(fileRef)
    ) {
      fail('SELF_DRIVE_PHOTO_INVALID', `Photo slot '${slot}' has an invalid fileRef`, { slot });
    }
    if (fileRefs.has(fileRef)) {
      fail('SELF_DRIVE_PHOTO_DUPLICATE', 'The same photo file cannot fill multiple photo slots', {
        slot,
        reason: 'duplicate_file_ref',
      });
    }
    let imageHash: string | undefined;
    if (entry.imageHash !== undefined && entry.imageHash !== null && String(entry.imageHash).trim() !== '') {
      imageHash = String(entry.imageHash).trim().toLowerCase();
      if (!/^[a-f0-9]{64}$/.test(imageHash)) {
        fail('SELF_DRIVE_PHOTO_INVALID', `Photo slot '${slot}' imageHash must be a 64-char SHA-256 hex`, {
          slot,
        });
      }
      if (hashes.has(imageHash)) {
        fail('SELF_DRIVE_PHOTO_DUPLICATE', 'The same image hash cannot be used for multiple photo slots', {
          slot,
          reason: 'duplicate_image_hash',
        });
      }
      hashes.add(imageHash);
    }
    let capturedAt: string | undefined;
    if (entry.capturedAt !== undefined && entry.capturedAt !== null && String(entry.capturedAt).trim() !== '') {
      const parsed = new Date(String(entry.capturedAt));
      if (!Number.isFinite(parsed.getTime())) {
        fail('SELF_DRIVE_PHOTO_INVALID', `Photo slot '${slot}' capturedAt must be a valid ISO date`, {
          slot,
        });
      }
      capturedAt = parsed.toISOString();
    }
    slots.add(slot);
    fileRefs.add(fileRef);
    photoSet.push({
      slot,
      fileRef,
      ...(imageHash ? { imageHash } : {}),
      ...(capturedAt ? { capturedAt } : {}),
    });
  }

  const missingSlots = requiredSlots.filter((slot) => !slots.has(slot));
  if (missingSlots.length) {
    fail(
      'SELF_DRIVE_PHOTO_SET_INCOMPLETE',
      `A 360 photo set requires all slots; missing: ${missingSlots.join(', ')}`,
      { missingSlots, requiredSlots },
    );
  }
  photoSet.sort((a, b) => a.slot.localeCompare(b.slot));
  return {
    photoSet,
    photoSetHash: sha256Hex(canonicalJson(photoSet)),
    requiredSlots,
  };
}

export function resolvePreviousOdometer(booking: any): number | null {
  const pickup = booking?.pickupHandover || {};
  const candidates = [pickup.odometer, pickup.meterReading, pickup.selfDrive?.checks?.odometerKm, pickup.checklist?.odometerKm];
  for (const raw of candidates) {
    if (raw === undefined || raw === null || raw === '') continue;
    const value = Number(raw);
    if (Number.isFinite(value) && value >= 0) return value;
  }
  return null;
}

function normalizeDamageItem(
  item: any,
  index: number,
  phase: 'pre' | 'post',
  photoSet: NormalizedSelfDrivePhoto[],
): Record<string, any> {
  if (!item || typeof item !== 'object' || Array.isArray(item)) {
    fail('SELF_DRIVE_DAMAGE_INVALID', `Damage entry ${index + 1} must be an object with zone, description and photoSlots`);
  }
  const zone = String(item.zone ?? '').trim().slice(0, 80);
  const description = String(item.description ?? '').trim().slice(0, 500);
  if (zone.length < 2 || description.length < 3) {
    fail('SELF_DRIVE_DAMAGE_INVALID', `Damage entry ${index + 1} requires a zone and a description (3+ chars)`);
  }
  const severityRaw = String(item.severity ?? 'minor').trim().toLowerCase();
  if (!['minor', 'major'].includes(severityRaw)) {
    fail('SELF_DRIVE_DAMAGE_INVALID', `Damage entry ${index + 1} severity must be 'minor' or 'major'`);
  }
  const photoBySlot = new Map(photoSet.map((photo) => [photo.slot, photo]));
  const photoByRef = new Map(photoSet.map((photo) => [photo.fileRef, photo]));
  let requestedSlots: string[] = [];
  if (Array.isArray(item.photoSlots)) {
    requestedSlots = item.photoSlots.map((slot: any) => String(slot ?? '').trim().toLowerCase());
  } else if (Array.isArray(item.photoRefs)) {
    requestedSlots = item.photoRefs
      .map((ref: any) => photoByRef.get(String(ref ?? '').trim())?.slot)
      .filter((slot: string | undefined): slot is string => Boolean(slot));
  }
  const photoSlots = [...new Set(requestedSlots)].filter(Boolean);
  if (!photoSlots.length || photoSlots.some((slot) => !photoBySlot.has(slot))) {
    fail(
      'SELF_DRIVE_DAMAGE_INVALID',
      `Damage entry ${index + 1} must reference at least one valid photo slot from the submitted photo set`,
      { index, photoSlots },
    );
  }
  let charge: number | undefined;
  const chargeRaw = item.charge ?? item.amount;
  if (chargeRaw !== undefined && chargeRaw !== null && String(chargeRaw).trim() !== '') {
    const parsed = Number(chargeRaw);
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1_000_000) {
      fail('SELF_DRIVE_DAMAGE_INVALID', `Damage entry ${index + 1} charge must be between 0 and 1000000`);
    }
    charge = Math.round(parsed * 100) / 100;
  }
  // Pre-ride scratches are baseline condition evidence, never customer damage.
  const preExisting = phase === 'pre' ? true : Boolean(item.preExisting);
  const photoRefs = photoSlots.map((slot) => photoBySlot.get(slot)!.fileRef);
  const photoHashes = photoSlots.map((slot) => photoBySlot.get(slot)!.imageHash ?? null);
  const evidenceHash = sha256Hex(
    canonicalJson({
      zone,
      description,
      severity: severityRaw,
      preExisting,
      photoSlots,
      photoRefs,
      photoHashes,
      charge: charge ?? null,
    }),
  );
  return {
    zone,
    description,
    severity: severityRaw,
    preExisting,
    photoSlots,
    photoRefs,
    photoHashes,
    ...(charge !== undefined ? { charge } : {}),
    source: 'self_drive_360',
    evidenceHash,
  };
}

export interface SelfDriveValidationInput {
  booking: any;
  type: 'pickup' | 'return';
  vehicle?: any;
  dto: any;
  submittedById?: string;
  now?: Date;
}

export function validateSelfDriveSubmission(input: SelfDriveValidationInput) {
  const { booking, type, vehicle, dto } = input;
  const phase: 'pre' | 'post' = type === 'pickup' ? 'pre' : 'post';
  const assetClass = resolveSelfDriveAssetClass(booking, vehicle);
  const bike = isBikeAssetClass(assetClass);
  const rawPhotoSet = dto?.photoSet ?? dto?.media?.photoSet;
  const { photoSet, photoSetHash, requiredSlots } = normalizeSelfDrivePhotoSet(
    rawPhotoSet,
    assetClass,
  );

  const rawChecklist =
    dto?.checklist && typeof dto.checklist === 'object' && !Array.isArray(dto.checklist)
      ? dto.checklist
      : {};
  const incomplete: string[] = [];
  for (const key of SELF_DRIVE_REQUIRED_BOOLEAN_CHECKS) {
    if (rawChecklist[key] !== true) incomplete.push(key);
  }
  if (bike) {
    const helmet = Number(rawChecklist.helmetCount);
    if (
      rawChecklist.helmetCount === undefined ||
      rawChecklist.helmetCount === null ||
      !Number.isFinite(helmet) ||
      !Number.isInteger(helmet) ||
      helmet < 0
    ) {
      incomplete.push('helmetCount');
    }
  }
  if (!Array.isArray(rawChecklist.exteriorScratches)) incomplete.push('exteriorScratches');
  const odometerRaw = rawChecklist.odometerKm ?? dto?.odometer ?? dto?.meterReading;
  if (odometerRaw === undefined || odometerRaw === null || String(odometerRaw).trim() === '') {
    incomplete.push('odometerKm');
  }
  if (incomplete.length) {
    fail(
      'SELF_DRIVE_CHECKLIST_INCOMPLETE',
      `Self-drive handover checklist is incomplete or failed: ${incomplete.join(', ')}`,
      { incomplete, missing: incomplete },
    );
  }

  const odometerKm = Number(odometerRaw);
  if (!Number.isFinite(odometerKm) || odometerKm < 0) {
    fail('SELF_DRIVE_ODOMETER_INVALID', 'odometerKm must be a non-negative number', { odometerKm });
  }
  const previousOdometer = phase === 'post' ? resolvePreviousOdometer(booking) : null;
  if (previousOdometer !== null && odometerKm < previousOdometer) {
    fail(
      'SELF_DRIVE_ODOMETER_ROLLBACK',
      `Return odometer (${odometerKm}) cannot be lower than pickup odometer (${previousOdometer})`,
      { odometerKm, previousOdometer },
    );
  }

  const fuelRaw =
    rawChecklist.fuelLevelPct !== undefined ? rawChecklist.fuelLevelPct : dto?.fuelLevel;
  const batteryRaw =
    rawChecklist.batteryLevelPct !== undefined ? rawChecklist.batteryLevelPct : dto?.batteryLevel;
  let fuelLevelPct: number | undefined;
  if (fuelRaw !== undefined && fuelRaw !== null && String(fuelRaw).trim() !== '') {
    const parsed = Number(fuelRaw);
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100) {
      fail('SELF_DRIVE_FUEL_INVALID', 'fuelLevelPct must be a number between 0 and 100', {
        fuelLevelPct: fuelRaw,
      });
    }
    fuelLevelPct = Math.round(parsed * 10) / 10;
  }
  let batteryLevelPct: number | undefined;
  if (batteryRaw !== undefined && batteryRaw !== null && String(batteryRaw).trim() !== '') {
    const parsed = Number(batteryRaw);
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100) {
      fail('SELF_DRIVE_BATTERY_INVALID', 'batteryLevelPct must be a number between 0 and 100', {
        batteryLevelPct: batteryRaw,
      });
    }
    batteryLevelPct = Math.round(parsed * 10) / 10;
  }
  const electric = isElectricVehicle(vehicle);
  if (electric && batteryLevelPct === undefined) {
    fail('SELF_DRIVE_BATTERY_INVALID', 'batteryLevelPct (0-100) is required for electric self-drive vehicles');
  }
  if (!electric && fuelLevelPct === undefined) {
    fail('SELF_DRIVE_FUEL_INVALID', 'fuelLevelPct (0-100) is required for fuel self-drive vehicles');
  }

  const scratches = (rawChecklist.exteriorScratches as any[]).map((item, index) =>
    normalizeDamageItem(item, index, phase, photoSet),
  );
  const extraDamage = Array.isArray(dto?.damage) ? dto.damage : [];
  const extraDamageItems = extraDamage.map((item: any, index: number) =>
    normalizeDamageItem(item, scratches.length + index, phase, photoSet),
  );
  const damage = [...scratches, ...extraDamageItems];
  const newDamage = damage.filter((item) => !item.preExisting);

  const checklist: Record<string, any> = {
    ...rawChecklist,
    documentsOk: true,
    lightsOk: true,
    tyresOk: true,
    exteriorOk: true,
    ...(bike ? { helmetCount: Math.trunc(Number(rawChecklist.helmetCount)) } : {}),
    odometerKm,
    ...(fuelLevelPct !== undefined ? { fuelLevelPct } : {}),
    ...(batteryLevelPct !== undefined ? { batteryLevelPct } : {}),
    scratchCheck: damage.length ? 'noted' : 'none',
    exteriorScratches: damage.map(({ evidenceHash, photoRefs, photoHashes, source, ...rest }) => rest),
  };
  const media = {
    ...(dto?.media && typeof dto.media === 'object' && !Array.isArray(dto.media) ? dto.media : {}),
    photoSet,
    photoRefs: photoSet.map((photo) => photo.fileRef),
    photoSetHash,
    phase,
  };

  const now = input.now instanceof Date ? input.now : new Date();
  let damageClaim: Record<string, any>;
  if (phase === 'pre') {
    damageClaim = { status: 'none', baseline: true, baselineDamageCount: damage.length };
  } else if (newDamage.length) {
    const amount = Math.round(
      newDamage.reduce((sum, item) => sum + Number(item.charge ?? 0), 0) * 100,
    ) / 100;
    damageClaim = {
      status: 'proposed',
      lineItems: newDamage,
      amount,
      proposedBy: input.submittedById,
      proposedAt: now,
      baselineDamageCount: damage.length - newDamage.length,
    };
  } else {
    damageClaim = {
      status: 'none',
      baseline: true,
      damageCount: damage.length,
      newDamageCount: 0,
    };
  }

  const selfDrive = {
    phase,
    assetClass,
    electric,
    requiredPhotoSlots: requiredSlots,
    photoSet,
    photoSetHash,
    photoSetComplete: true,
    checklistComplete: true,
    checks: {
      odometerKm,
      fuelLevelPct: fuelLevelPct ?? null,
      batteryLevelPct: batteryLevelPct ?? null,
      gaugeType: electric ? 'battery' : 'fuel',
      scratchCheck: damage.length ? 'noted' : 'none',
      scratchCount: damage.length,
      preExistingDamageCount: damage.length - newDamage.length,
      newDamageCount: newDamage.length,
      documentsOk: true,
      lightsOk: true,
      tyresOk: true,
      exteriorOk: true,
      ...(bike ? { helmetCount: Math.trunc(Number(rawChecklist.helmetCount)) } : {}),
    },
    damageEvidence: damage,
    signRequired: [...SELF_DRIVE_SIGN_REQUIRED_ROLES],
    requiredSigners: [...SELF_DRIVE_SIGN_REQUIRED_ROLES],
    signStatus: 'pending',
    signComplete: false,
  };

  return {
    phase,
    assetClass,
    electric,
    requiredPhotoSlots: requiredSlots,
    photoSet,
    photoSetHash,
    checklist,
    media,
    odometer: odometerKm,
    meterReading: odometerKm,
    meterUnit: 'km' as const,
    meterType: 'km' as const,
    fuelLevel: fuelLevelPct,
    batteryLevel: batteryLevelPct,
    damage,
    damageEvidence: damage,
    damageClaim,
    selfDrive,
    previousOdometer,
  };
}

export function computeSelfDriveDocumentHash(booking: any, inspection: any): string {
  const sd = inspection?.selfDrive || {};
  return sha256Hex(
    canonicalJson({
      version: 1,
      companyId: String(inspection?.companyId || booking?.companyId || ''),
      bookingId: String(inspection?.bookingId || booking?._id || ''),
      bookingNumber: String(booking?.bookingNumber || ''),
      inspectionId: String(inspection?._id || inspection?.inspectionId || ''),
      type: String(inspection?.type || ''),
      phase: String(sd.phase || (inspection?.type === 'pickup' ? 'pre' : 'post')),
      photoSetHash: String(sd.photoSetHash || inspection?.media?.photoSetHash || ''),
      photoSetComplete: sd.photoSetComplete === true,
      checklistComplete: sd.checklistComplete === true,
      checklist: inspection?.checklist || {},
      damage: Array.isArray(inspection?.damage) ? inspection.damage : [],
      damageEvidence: Array.isArray(sd.damageEvidence) ? sd.damageEvidence : [],
      odometer: inspection?.odometer ?? null,
      fuelLevel: inspection?.fuelLevel ?? null,
      batteryLevel: inspection?.batteryLevel ?? null,
    }),
  );
}

export interface SelfDriveReadiness {
  applicable: boolean;
  ready: boolean;
  reasons: string[];
  expectedDocumentHash: string | null;
  signComplete: boolean;
}

export function evaluateSelfDriveHandoverReadiness(booking: any, inspection: any): SelfDriveReadiness {
  const applicable =
    isSelfDriveBooking(booking) && ['pickup', 'return'].includes(String(inspection?.type || ''));
  if (!applicable) {
    return { applicable: false, ready: true, reasons: [], expectedDocumentHash: null, signComplete: false };
  }
  const reasons: string[] = [];
  const sd = inspection?.selfDrive;
  if (
    !sd ||
    sd.photoSetComplete !== true ||
    sd.checklistComplete !== true ||
    !Array.isArray(sd.photoSet) ||
    sd.photoSet.length === 0
  ) {
    reasons.push('INSPECTION_INCOMPLETE');
  }
  const expectedDocumentHash = computeSelfDriveDocumentHash(booking, inspection);
  const customer = inspection?.signatures?.customer;
  const signComplete = Boolean(
    customer?.verified === true && customer?.envelopeId && customer?.signatureHash,
  );
  if (!signComplete) {
    reasons.push('ESIGN_REQUIRED');
  } else if (customer?.documentHash !== expectedDocumentHash) {
    reasons.push('ESIGN_STALE');
  }
  return {
    applicable: true,
    ready: reasons.length === 0,
    reasons,
    expectedDocumentHash,
    signComplete,
  };
}

export function summarizeSelfDriveSignatures(signatures: any): Record<string, any> {
  const out: Record<string, any> = {};
  for (const role of ['customer', 'staff']) {
    const record = signatures?.[role];
    if (!record || typeof record !== 'object') continue;
    out[role] = {
      role,
      signerRole: record.signerRole || role,
      signerId: record.signerId ?? null,
      signerName: record.signerName ?? null,
      signatureHash: record.signatureHash ?? null,
      documentHash: record.documentHash ?? null,
      verified: record.verified === true,
      provider: record.provider ?? null,
      envelopeId: record.envelopeId ?? null,
      providerEventId: record.providerEventId,
      verificationMethod: record.verificationMethod ?? null,
      signedAt: record.signedAt ?? null,
      otpVerified: record.otpVerified === true,
    };
  }
  return out;
}
