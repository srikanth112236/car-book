import { buildRidePilotAnchorZoneConfig, evaluateZoneSupplyReadiness, nearestRidePincode } from './rides-pilot-launch.rules';
import {
  RIDE_PILOT_OPS_IMPORT_SCHEMA_VERSION,
  computeRidePilotOpsImportManifestHash,
  validateRidePilotOpsImportManifest,
} from './rides-pilot-ops-import.rules';

const NOW = new Date('2026-12-21T10:00:00.000Z');
const FUTURE = '2028-01-01T00:00:00.000Z';
const LOCATIONS: Record<string, { lat: number; lng: number }> = {
  '500032': { lat: 17.710833, lng: 78.595736 },
  '500081': { lat: 17.447389, lng: 78.39625 },
};

function anchorZone(overrides: Record<string, any> = {}) {
  return {
    ...buildRidePilotAnchorZoneConfig({
      companyId: 'comp_pilot',
      zoneId: 'zone_hyd_anchor_wave1',
      ...overrides,
    }),
    active: true,
  };
}

function validDocs(): any[] {
  const base = (type: string, extra: Record<string, any> = {}) => ({
    type,
    status: type === 'aadhaar' || type === 'pan' ? 'approved' : 'verified',
    fileReference: `evidence://ops/docs/${type}`,
    verifiedAt: '2026-12-20T09:00:00.000Z',
    verificationProvider: 'ops-document-review',
    providerReference: `docref-${type}`,
    verificationEvidenceRef: `evidence://ops/verify/${type}`,
    ...extra,
  });
  return [
    base('aadhaar', { numberLast4: '1234' }),
    base('pan', { numberMasked: '******234F' }),
    base('driving_licence', { expiresAt: FUTURE, numberLast4: '5678' }),
    base('selfie'),
    base('rc', { expiresAt: FUTURE, numberLast4: '9012' }),
    base('insurance', { expiresAt: FUTURE }),
    base('puc', { expiresAt: FUTURE }),
  ];
}

function validRider(index = 0, overrides: Record<string, any> = {}) {
  const pincode = index % 2 === 0 ? '500032' : '500081';
  const loc = LOCATIONS[pincode];
  return {
    opsRiderRef: `partner-rider-${String(index + 1).padStart(3, '0')}`,
    phone: String(9876543210 + index),
    fullName: `Rider ${index + 1}`,
    city: 'Hyderabad',
    emergencyContact: { name: 'Suresh Rao', phone: '9000000000' },
    zoneIds: ['zone_hyd_anchor_wave1'],
    kyc: {
      provider: 'ops-manual-review',
      approvalRef: `kyc-approval-${index + 1}`,
      verifiedAt: '2026-12-20T09:30:00.000Z',
    },
    vehicle: {
      registrationNumber: `TS09AB${String(1234 + index)}`,
      vehicleClass: 'BIKE',
      seats: 1,
      isAC: false,
      make: 'Hero',
      model: 'Splendor',
      verifiedAt: '2026-12-20T09:30:00.000Z',
      verificationProvider: 'ops-vehicle-review',
      providerReference: `vehref-${index + 1}`,
      verificationEvidenceRef: `evidence://ops/vehicle/${index + 1}`,
    },
    documents: validDocs(),
    availability: {
      status: 'ONLINE',
      acceptingJobs: true,
      lat: loc.lat + index * 0.0001,
      lng: loc.lng + index * 0.0001,
      accuracyM: 12,
      capturedAt: NOW.toISOString(),
      source: 'ops-checkin-app',
      deviceId: `ops-device-${index + 1}`,
      evidenceRef: `evidence://ops/checkin/${index + 1}`,
    },
    ...overrides,
  };
}

function validManifest(riderCount = 2, overrides: Record<string, any> = {}) {
  return {
    schemaVersion: RIDE_PILOT_OPS_IMPORT_SCHEMA_VERSION,
    batchId: 'batch_hyd_wave1_001',
    companyId: 'comp_pilot',
    zoneId: 'zone_hyd_anchor_wave1',
    source: 'ops-field-onboarding',
    evidenceRef: 'evidence://ops/batches/batch_hyd_wave1_001',
    preparedBy: {
      name: 'Asha Rao',
      role: 'ops_import_operator',
      at: '2026-12-21T08:30:00.000Z',
    },
    approvedBy: [
      {
        role: 'ops_lead',
        name: 'Vikram Shah',
        approvalRef: 'approval-ops-001',
        at: '2026-12-21T09:00:00.000Z',
      },
      {
        role: 'compliance',
        name: 'Neha Iyer',
        approvalRef: 'approval-compliance-001',
        at: '2026-12-21T09:15:00.000Z',
      },
    ],
    riders: Array.from({ length: riderCount }, (_, index) => validRider(index)),
    ...overrides,
  };
}

function validate(manifest: any, options: Record<string, any> = {}) {
  return validateRidePilotOpsImportManifest(manifest, {
    now: NOW,
    env: {},
    zone: anchorZone(),
    requireZone: true,
    ...options,
  });
}

describe('controlled pilot ops supply import rules (Option B)', () => {
  it('validates a two-person approved manifest and normalizes deterministic real supply records', () => {
    const manifest = validManifest(2);
    const result = validate(manifest);
    expect(result.ok).toBe(true);
    expect(result.blockers).toEqual([]);
    expect(result.manifestHash).toBe(computeRidePilotOpsImportManifestHash(manifest));
    expect(result.summary).toMatchObject({
      riderCount: 2,
      vehicleCount: 2,
      documentCount: 14,
      onlineAvailabilityCount: 2,
    });
    const normalized = result.normalized!;
    expect(normalized.riders).toHaveLength(2);
    const rider = normalized.riders[0];
    expect(rider).toMatchObject({
      riderId: expect.stringMatching(/^rider_ops_[0-9a-f]{20}$/),
      companyId: 'comp_pilot',
      zoneId: 'zone_hyd_anchor_wave1',
      opsRiderRef: 'partner-rider-001',
      status: 'active',
      onboardingStatus: 'active',
      kycStatus: 'approved',
      documentsVerified: true,
      documentsExpireAt: FUTURE,
      vehicleClasses: ['BIKE'],
      activeVehicleId: rider.vehicle.vehicleId,
    });
    expect(rider.opsImport).toMatchObject({
      batchId: 'batch_hyd_wave1_001',
      manifestHash: result.manifestHash,
      source: 'ops-field-onboarding',
      externalRef: 'partner-rider-001',
    });
    expect(rider.vehicle).toMatchObject({
      vehicleId: expect.stringMatching(/^veh_ops_[0-9a-f]{20}$/),
      registrationNumber: 'TS09AB1234',
      vehicleClass: 'BIKE',
      seats: 1,
      isAC: false,
      status: 'active',
      documentsVerified: true,
      documentsExpireAt: FUTURE,
    });
    expect(rider.vehicle.documentIds).toHaveLength(3);
    expect(rider.documents).toHaveLength(7);
    expect(rider.documents.every((doc) => doc.documentId.startsWith('rdoc_ops_'))).toBe(true);
    expect(rider.documents.find((doc) => doc.type === 'aadhaar')?.numberMasked).toBe('******1234');
    expect(rider.documents.find((doc) => doc.type === 'rc')?.vehicleId).toBe(rider.vehicle.vehicleId);
    expect(rider.availability).toMatchObject({
      status: 'ONLINE',
      acceptingJobs: true,
      source: 'ops-checkin-app',
      deviceId: 'ops-device-1',
    });
    expect(normalized.summary).toMatchObject({
      riderCount: 2,
      vehicleCount: 2,
      documentCount: 14,
      riderDocumentCount: 8,
      vehicleDocumentCount: 6,
      onlineAvailabilityCount: 2,
    });

    // Same semantic manifest (different key order) yields same hash and deterministic IDs.
    const reordered = {
      riders: manifest.riders,
      approvedBy: manifest.approvedBy,
      preparedBy: manifest.preparedBy,
      evidenceRef: manifest.evidenceRef,
      source: manifest.source,
      zoneId: manifest.zoneId,
      companyId: manifest.companyId,
      batchId: manifest.batchId,
      schemaVersion: manifest.schemaVersion,
    };
    const result2 = validate(reordered);
    expect(result2.ok).toBe(true);
    expect(result2.manifestHash).toBe(result.manifestHash);
    expect(result2.normalized!.riders[0].riderId).toBe(rider.riderId);
    expect(result2.normalized!.riders[0].vehicle.vehicleId).toBe(rider.vehicle.vehicleId);
  });

  it('fails closed on missing approvals, self-approval, placeholder providers, synthetic markers and raw numbers', () => {
    const missingApproval = validManifest(1);
    missingApproval.approvedBy = missingApproval.approvedBy.filter((entry) => entry.role !== 'compliance');
    expect(validate(missingApproval).blockers).toContain('APPROVAL_ROLE_MISSING:compliance');

    const samePerson = validManifest(1);
    samePerson.approvedBy[0].name = samePerson.preparedBy.name;
    expect(validate(samePerson).blockers).toContain('APPROVER_PREPARER_SAME:ops_lead');

    const placeholderApproval = validManifest(1);
    placeholderApproval.approvedBy[0].approvalRef = 'TBD';
    expect(validate(placeholderApproval).blockers).toContain('APPROVAL_REF_INVALID:ops_lead');

    const devProvider = validManifest(1);
    devProvider.riders[0].documents[0].verificationProvider = 'dev-kyc';
    expect(validate(devProvider).blockers).toContain('DOCUMENT_aadhaar_PROVIDER_INVALID');

    const placeholderProvider = validManifest(1);
    placeholderProvider.riders[0].kyc.provider = 'manual-entry-kyc';
    expect(validate(placeholderProvider).blockers).toContain('KYC_PROVIDER_INVALID');

    const rawNumber = validManifest(1);
    rawNumber.riders[0].documents[0].number = '123412341234';
    expect(validate(rawNumber).blockers).toContain('RAW_DOCUMENT_NUMBER_FORBIDDEN:0:aadhaar');

    const synthetic = validManifest(1);
    (synthetic.riders[0].vehicle as any).syntheticSeed = true;
    expect(validate(synthetic).blockers).toEqual(
      expect.arrayContaining(['SYNTHETIC_MARKER_FORBIDDEN', 'SYNTHETIC_MARKER_FORBIDDEN:0:vehicle']),
    );

    const missingEvidence = validManifest(1);
    delete missingEvidence.riders[0].documents[0].fileReference;
    expect(validate(missingEvidence).blockers).toContain('DOCUMENT_aadhaar_FILE_REF_INVALID');

    const rawPhone = validManifest(1);
    rawPhone.riders[0].phone = '12345';
    expect(validate(rawPhone).blockers).toContain('RIDER_PHONE_INVALID:0');
  });

  it('validates zone class/permits, seats, duplicate identities, document completeness/expiry and fresh non-spoofed availability', () => {
    const seatTooLow = validManifest(1);
    seatTooLow.riders[0].vehicle.vehicleClass = 'CAB_MINI';
    seatTooLow.riders[0].vehicle.seats = 3;
    const zoneCab = anchorZone({ vehicleClasses: ['CAB_MINI'], minVerifiedVehicles: 6 });
    expect(validate(seatTooLow, { zone: zoneCab }).blockers).toContain('VEHICLE_SEATS_INSUFFICIENT:0:CAB_MINI');

    const classNotEnabled = validManifest(1);
    classNotEnabled.riders[0].vehicle.vehicleClass = 'AUTO';
    classNotEnabled.riders[0].vehicle.seats = 3;
    expect(validate(classNotEnabled).blockers).toEqual(
      expect.arrayContaining(['ZONE_VEHICLE_CLASS_NOT_ENABLED:0:AUTO', 'ZONE_PERMIT_NOT_ENABLED:0:auto']),
    );

    const duplicate = validManifest(2);
    duplicate.riders[1].phone = duplicate.riders[0].phone;
    duplicate.riders[1].vehicle.registrationNumber = duplicate.riders[0].vehicle.registrationNumber;
    expect(validate(duplicate).blockers).toEqual(
      expect.arrayContaining(['DUPLICATE_RIDER_PHONE:1', 'DUPLICATE_VEHICLE_REGISTRATION:1']),
    );

    const expiredDoc = validManifest(1);
    expiredDoc.riders[0].documents.find((doc: any) => doc.type === 'insurance').expiresAt = '2026-01-01T00:00:00.000Z';
    expect(validate(expiredDoc).blockers).toContain('DOCUMENT_EXPIRED:0:insurance');

    const missingExpiry = validManifest(1);
    delete missingExpiry.riders[0].documents.find((doc: any) => doc.type === 'puc').expiresAt;
    expect(validate(missingExpiry).blockers).toContain('DOCUMENT_EXPIRY_REQUIRED:0:puc');

    const missingDoc = validManifest(1);
    missingDoc.riders[0].documents = missingDoc.riders[0].documents.filter((doc: any) => doc.type !== 'rc');
    expect(validate(missingDoc).blockers).toContain('REQUIRED_DOCUMENT_MISSING:0:rc');

    const stale = validManifest(1);
    stale.riders[0].availability.capturedAt = new Date(NOW.getTime() - 120_000).toISOString();
    expect(validate(stale).blockers).toContain('AVAILABILITY_STALE:0');

    const spoofed = validManifest(1);
    (spoofed.riders[0].availability as any).mockLocationFlagged = true;
    expect(validate(spoofed).blockers).toContain('AVAILABILITY_SPOOFED:0');

    const noZone = validate(validManifest(1), { zone: null, requireZone: true });
    expect(noZone.blockers).toContain('ZONE_NOT_FOUND');
  });

  it('feeds live-supply readiness with non-synthetic imported records (no synthetic flags)', () => {
    const manifest = validManifest(6);
    const result = validate(manifest);
    expect(result.ok).toBe(true);
    const zone = anchorZone();
    const supplyRows = result.normalized!.riders.map((rider) => {
      const availability = rider.availability!;
      const pincode = nearestRidePincode(availability.lat, availability.lng, LOCATIONS)?.pincode;
      return {
        riderId: rider.riderId,
        pincode,
        zoneIds: rider.zoneIds,
        riderStatus: rider.status,
        kycStatus: rider.kycStatus,
        documentsVerified: rider.documentsVerified,
        documentsExpireAt: rider.documentsExpireAt,
        availabilityStatus: availability.status,
        acceptingJobs: availability.acceptingJobs,
        lastHeartbeatAt: availability.capturedAt,
        stale: false,
        mockLocationFlagged: false,
        lat: availability.lat,
        lng: availability.lng,
        vehicle: {
          vehicleId: rider.vehicle.vehicleId,
          vehicleClass: rider.vehicle.vehicleClass,
          status: rider.vehicle.status,
          documentsVerified: rider.vehicle.documentsVerified,
          documentsExpireAt: rider.vehicle.documentsExpireAt,
          seats: rider.vehicle.seats,
          isAC: rider.vehicle.isAC,
        },
        documents: rider.documents.map((doc) => ({
          documentId: doc.documentId,
          type: doc.type,
          status: doc.status,
          expiresAt: doc.expiresAt,
          vehicleId: doc.vehicleId,
        })),
      };
    });
    expect(supplyRows.some((row) => row.pincode !== '500032' && row.pincode !== '500081')).toBe(false);
    const readiness = evaluateZoneSupplyReadiness(
      { zone, supply: supplyRows, now: NOW, env: {} },
      { allowSyntheticSupply: false, now: NOW, env: {} },
    );
    expect(readiness.ok).toBe(true);
    expect(readiness.liveSupplyReady).toBe(true);
    expect(readiness.blockers).toEqual([]);
    expect(readiness.includesSyntheticSupply).toBe(false);
    expect(readiness.counts).toMatchObject({
      verifiedRiders: 6,
      onlineVerifiedRiders: 6,
      verifiedVehicles: 6,
      syntheticRows: 0,
      skippedSyntheticRows: 0,
    });
  });
});
