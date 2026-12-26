/**
 * Rider-entered KYC / vehicle number format rules (manual-entry mode).
 *
 * These checks only validate the *format* of numbers typed by the rider (or
 * captured later through a provider API). They are NOT government / registry
 * verification and never claim that a document is authentic. The verification
 * mode is decided by the configured KYC provider (manual_entry bypass in
 * non-production; manual review; or live provider API).
 */

export type RiderDocumentFormatResult =
  | { ok: true; normalized: string }
  | { ok: false; code: 'INVALID_DOCUMENT_NUMBER'; message: string };

export type VehicleRegistrationFormatResult =
  | { ok: true; normalized: string }
  | { ok: false; code: 'INVALID_VEHICLE_REGISTRATION'; message: string };

export const RIDER_DOCUMENT_NUMBER_REQUIRED_TYPES = [
  'aadhaar',
  'pan',
  'driving_licence',
  'rc',
  'insurance',
  'puc',
  'permit',
] as const;

const NUMBER_REQUIRED_SET = new Set<string>(RIDER_DOCUMENT_NUMBER_REQUIRED_TYPES);

const DOCUMENT_LABELS: Record<string, string> = {
  aadhaar: 'Aadhaar',
  pan: 'PAN',
  driving_licence: 'Driving licence',
  rc: 'Vehicle RC',
  insurance: 'Vehicle insurance',
  puc: 'PUC certificate',
  permit: 'Vehicle permit',
  selfie: 'Selfie',
  other: 'Document',
};

export function riderDocumentLabel(type: unknown): string {
  const key = String(type ?? '').trim().toLowerCase();
  return DOCUMENT_LABELS[key] ?? (key ? key.replace(/_/g, ' ') : 'Document');
}

export function isRiderDocumentNumberRequired(type: unknown): boolean {
  return NUMBER_REQUIRED_SET.has(String(type ?? '').trim().toLowerCase());
}

/** Standard Indian registration (KA01AB1234 / MH12DE1433) or BH-series (22BH1234AA). */
export function normalizeVehicleRegistration(raw: unknown): VehicleRegistrationFormatResult {
  const normalized = String(raw ?? '')
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, '');
  if (!normalized) {
    return {
      ok: false,
      code: 'INVALID_VEHICLE_REGISTRATION',
      message: 'Enter the vehicle registration number (e.g. KA01AB1234 or 22BH1234AA).',
    };
  }
  const standard = /^[A-Z]{2}\d{1,2}[A-Z]{1,3}\d{4}$/.test(normalized);
  const bhSeries = /^\d{2}BH\d{4}[A-Z]{1,2}$/.test(normalized);
  if (!standard && !bhSeries) {
    return {
      ok: false,
      code: 'INVALID_VEHICLE_REGISTRATION',
      message:
        'Registration number must be a valid Indian format like KA01AB1234, MH12DE1433 or 22BH1234AA.',
    };
  }
  return { ok: true, normalized };
}

export function validateRiderDocumentNumber(
  type: unknown,
  raw: unknown,
): RiderDocumentFormatResult {
  const docType = String(type ?? '').trim().toLowerCase();
  const rawText = String(raw ?? '').trim();
  const label = riderDocumentLabel(docType);
  const required = isRiderDocumentNumberRequired(docType);

  if (!rawText) {
    if (!required) return { ok: true, normalized: '' };
    return {
      ok: false,
      code: 'INVALID_DOCUMENT_NUMBER',
      message: `${label} number is required (manual entry; format checked).`,
    };
  }
  if (rawText.length > 60) {
    return {
      ok: false,
      code: 'INVALID_DOCUMENT_NUMBER',
      message: `${label} number must be at most 60 characters.`,
    };
  }

  if (docType === 'aadhaar') {
    const normalized = rawText.replace(/[\s-]+/g, '');
    if (!/^\d{12}$/.test(normalized)) {
      return {
        ok: false,
        code: 'INVALID_DOCUMENT_NUMBER',
        message: 'Aadhaar number must be 12 digits (spaces allowed, e.g. 1234 5678 9012).',
      };
    }
    return { ok: true, normalized };
  }

  if (docType === 'pan') {
    const normalized = rawText.replace(/\s+/g, '').toUpperCase();
    if (!/^[A-Z]{5}\d{4}[A-Z]$/.test(normalized)) {
      return {
        ok: false,
        code: 'INVALID_DOCUMENT_NUMBER',
        message: 'PAN must be 10 characters like ABCDE1234F (5 letters, 4 digits, 1 letter).',
      };
    }
    return { ok: true, normalized };
  }

  if (docType === 'driving_licence') {
    const normalized = rawText.replace(/[\s-]+/g, '').toUpperCase();
    if (!/^[A-Z]{2}\d{2}[A-Z0-9]{8,12}$/.test(normalized)) {
      return {
        ok: false,
        code: 'INVALID_DOCUMENT_NUMBER',
        message:
          'Driving licence must be 12-16 characters like KA0120110001234 (state letters + RTO digits + number).',
      };
    }
    return { ok: true, normalized };
  }

  if (docType === 'rc') {
    const vehicle = normalizeVehicleRegistration(rawText);
    if (!vehicle.ok) {
      return { ok: false, code: 'INVALID_DOCUMENT_NUMBER', message: (vehicle as any).message };
    }
    return { ok: true, normalized: vehicle.normalized };
  }

  if (docType === 'insurance' || docType === 'puc' || docType === 'permit') {
    const normalized = rawText.replace(/\s+/g, '').toUpperCase();
    if (!/^[A-Z0-9][A-Z0-9/-]{5,29}$/.test(normalized)) {
      return {
        ok: false,
        code: 'INVALID_DOCUMENT_NUMBER',
        message: `${label} number must be 6-30 letters, digits, / or - (no spaces).`,
      };
    }
    return { ok: true, normalized };
  }

  // Selfie / other: optional; keep trimmed uppercase reference if supplied.
  return { ok: true, normalized: rawText.toUpperCase().replace(/\s+/g, '') };
}
