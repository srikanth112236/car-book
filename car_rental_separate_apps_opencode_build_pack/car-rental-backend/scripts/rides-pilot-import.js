#!/usr/bin/env node
/* eslint-disable no-undef */
/**
 * Local Rides controlled pilot ops supply import (Option B).
 *
 * Commands:
 *   validate - structural/approval/evidence validation of a manifest (no DB).
 *   apply    - validate against the target zone + DB conflicts and import
 *              idempotently (or --dry-run read-only plan).
 *
 * Safety:
 *   - Manifest needs two-person approval (ops_lead + compliance), distinct
 *     from the preparer, plus per-rider/vehicle/document/availability evidence
 *     references; placeholder/dev providers, raw document numbers, expired or
 *     stale evidence, synthetic markers and conflicts fail closed.
 *   - Never fabricates verification, availability, GPS or approvals.
 *   - Idempotent by deterministic IDs + manifest hash; partial imports resume
 *     safely; conflicting replays refuse without mutation.
 *   - Writes audit-chain entries (rides.pilot_ops_import.*) and gitignored
 *     evidence JSON. No synthetic flags are written.
 *   - Production apply requires RIDES_PILOT_OPS_IMPORT_ALLOW_PRODUCTION=true.
 *
 * Usage:
 *   node scripts/rides-pilot-import.js validate --manifest=pilot-supply.json
 *   node scripts/rides-pilot-import.js apply --manifest=pilot-supply.json --dry-run
 *   node scripts/rides-pilot-import.js apply --manifest=pilot-supply.json \
 *     [--company=<id>] [--zone-id=<zoneId>] [--now=<ISO>] [--uri=<mongo>] [--json]
 *
 * Exit: 0 valid/applied/dry-run clean; 1 blockers/conflicts; 2 setup/IO error.
 */
require('dotenv').config();
require('reflect-metadata');
require('ts-node/register/transpile-only');

const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const {
  ROOT,
  argValue,
  hasFlag,
  parseNowArg,
  resolveUri,
  redactUri,
  writeEvidence,
  loadZoneContext,
} = require('./lib/rides-pilot-store');
const {
  validateRidePilotOpsImportManifest,
  summarizeRidePilotOpsImportForEvidence,
} = require(path.join(ROOT, 'src', 'rides', 'launch', 'rides-pilot-ops-import.rules.ts'));
const { RiderSchema } = require(path.join(ROOT, 'src', 'delivery', 'riders', 'schemas', 'rider.schema.ts'));
const { RiderVehicleSchema } = require(path.join(
  ROOT,
  'src',
  'delivery',
  'riders',
  'schemas',
  'rider-vehicle.schema.ts',
));
const { RiderDocumentRecordSchema } = require(path.join(
  ROOT,
  'src',
  'delivery',
  'riders',
  'schemas',
  'rider-document.schema.ts',
));
const { RiderAvailabilitySchema } = require(path.join(
  ROOT,
  'src',
  'delivery',
  'riders',
  'schemas',
  'rider-availability.schema.ts',
));
const { AuditLogSchema } = require(path.join(ROOT, 'src', 'common', 'schemas', 'audit-log.schema.ts'));
const { AuditLogService } = require(path.join(ROOT, 'src', 'common', 'audit', 'audit-log.service.ts'));

const DOCUMENT_REASON_CODE = 'OPS_IMPORT_EVIDENCE_VERIFIED';

function production() {
  return String(process.env.NODE_ENV || '').trim().toLowerCase() === 'production';
}

function productionApplyAllowed() {
  return ['1', 'true', 'yes', 'on'].includes(
    String(process.env.RIDES_PILOT_OPS_IMPORT_ALLOW_PRODUCTION || '').trim().toLowerCase(),
  );
}

function resolveInputPath(input) {
  if (!input) return '';
  return path.isAbsolute(input) ? input : path.resolve(process.cwd(), input);
}

function readManifest(file) {
  const resolved = resolveInputPath(file);
  if (!resolved || !fs.existsSync(resolved)) {
    throw new Error(`Manifest file not found: ${file || '(missing --manifest=...)'}`);
  }
  const raw = fs.readFileSync(resolved, 'utf8');
  try {
    return { raw: JSON.parse(raw), path: resolved };
  } catch (error) {
    throw new Error(`Manifest is not valid JSON: ${error.message}`);
  }
}

function sameDate(a, b) {
  const left = new Date(a).getTime();
  const right = new Date(b).getTime();
  if (!Number.isFinite(left) && !Number.isFinite(right)) return true;
  return Number.isFinite(left) && Number.isFinite(right) && left === right;
}

function sameStringArray(a, b) {
  const left = Array.isArray(a) ? a.map(String).sort() : [];
  const right = Array.isArray(b) ? b.map(String).sort() : [];
  return JSON.stringify(left) === JSON.stringify(right);
}

function cleanOptionalText(value) {
  return value === undefined || value === null ? '' : String(value).trim();
}

function sameOpsImport(existing, expected) {
  if (!existing || typeof existing !== 'object' || !expected) return false;
  return (
    cleanOptionalText(existing.batchId) === cleanOptionalText(expected.batchId) &&
    cleanOptionalText(existing.manifestHash) === cleanOptionalText(expected.manifestHash) &&
    cleanOptionalText(existing.source) === cleanOptionalText(expected.source) &&
    cleanOptionalText(existing.evidenceRef) === cleanOptionalText(expected.evidenceRef) &&
    cleanOptionalText(existing.externalRef) === cleanOptionalText(expected.externalRef) &&
    cleanOptionalText(existing.verificationEvidenceRef) ===
      cleanOptionalText(expected.verificationEvidenceRef)
  );
}

function sameRider(existing, rider) {
  if (!existing) return false;
  if (
    cleanOptionalText(existing.riderId) !== rider.riderId ||
    cleanOptionalText(existing.companyId) !== rider.companyId ||
    cleanOptionalText(existing.phone) !== rider.phone ||
    cleanOptionalText(existing.fullName) !== rider.fullName ||
    cleanOptionalText(existing.city) !== rider.city ||
    cleanOptionalText(existing.emergencyContact?.name) !== rider.emergencyContact.name ||
    cleanOptionalText(existing.emergencyContact?.phone) !== rider.emergencyContact.phone ||
    !sameStringArray(existing.zoneIds, rider.zoneIds) ||
    cleanOptionalText(existing.status) !== rider.status ||
    cleanOptionalText(existing.onboardingStatus) !== rider.onboardingStatus ||
    cleanOptionalText(existing.kycStatus) !== rider.kycStatus ||
    !sameDate(existing.kycVerifiedAt, rider.kycVerifiedAt) ||
    existing.documentsVerified !== true ||
    !sameDate(existing.documentsExpireAt, rider.documentsExpireAt) ||
    cleanOptionalText(existing.activeVehicleId) !== rider.activeVehicleId ||
    !sameStringArray(existing.vehicleClasses, rider.vehicleClasses) ||
    !sameOpsImport(existing.opsImport, rider.opsImport) ||
    cleanOptionalText(existing.opsImport?.kycProvider) !== rider.kycProvider ||
    cleanOptionalText(existing.opsImport?.kycApprovalRef) !== rider.kycApprovalRef
  ) {
    return false;
  }
  return true;
}

function sameVehicle(existing, vehicle) {
  if (!existing) return false;
  return (
    cleanOptionalText(existing.vehicleId) === vehicle.vehicleId &&
    cleanOptionalText(existing.riderId) === vehicle.riderId &&
    cleanOptionalText(existing.companyId) === vehicle.companyId &&
    cleanOptionalText(existing.registrationNumber).toUpperCase() === vehicle.registrationNumber &&
    cleanOptionalText(existing.vehicleClass).toUpperCase() === vehicle.vehicleClass &&
    Number(existing.seats) === vehicle.seats &&
    (existing.isAC === true) === vehicle.isAC &&
    cleanOptionalText(existing.status) === 'active' &&
    existing.documentsVerified === true &&
    sameDate(existing.verifiedAt, vehicle.verifiedAt) &&
    sameDate(existing.documentsExpireAt, vehicle.documentsExpireAt) &&
    sameStringArray(existing.documentIds, vehicle.documentIds) &&
    sameOpsImport(existing.opsImport, vehicle.opsImport) &&
    cleanOptionalText(existing.opsImport?.verificationProvider) === vehicle.verificationProvider &&
    cleanOptionalText(existing.opsImport?.providerReference) === vehicle.providerReference &&
    cleanOptionalText(existing.opsImport?.verificationEvidenceRef) === vehicle.verificationEvidenceRef
  );
}

function documentMatches(existing, doc, riderId, companyId) {
  if (!existing) return false;
  return (
    cleanOptionalText(existing.documentId) === doc.documentId &&
    cleanOptionalText(existing.riderId) === riderId &&
    cleanOptionalText(existing.companyId) === companyId &&
    cleanOptionalText(existing.type) === doc.type &&
    cleanOptionalText(existing.status) === doc.status &&
    cleanOptionalText(existing.vehicleId) === cleanOptionalText(doc.vehicleId) &&
    cleanOptionalText(existing.fileReference) === doc.fileReference &&
    cleanOptionalText(existing.numberMasked) === cleanOptionalText(doc.numberMasked) &&
    sameDate(existing.expiresAt, doc.expiresAt) &&
    sameDate(existing.verifiedAt, doc.verifiedAt) &&
    cleanOptionalText(existing.verificationProvider) === doc.verificationProvider &&
    cleanOptionalText(existing.providerReference) === doc.providerReference &&
    cleanOptionalText(existing.verificationReasonCode) === DOCUMENT_REASON_CODE &&
    existing.manualReview !== true &&
    sameOpsImport(existing.opsImport, doc.opsImport)
  );
}

function availabilityMatches(existing, availability) {
  if (!existing) return false;
  return (
    cleanOptionalText(existing.riderId) === availability.riderId &&
    cleanOptionalText(existing.companyId) === availability.companyId &&
    cleanOptionalText(existing.status) === availability.status &&
    existing.acceptingJobs === true &&
    Number(existing.lat) === availability.lat &&
    Number(existing.lng) === availability.lng &&
    Number(existing.accuracyM) === availability.accuracyM &&
    sameDate(existing.lastHeartbeatAt, availability.capturedAt) &&
    sameDate(existing.lastLocationAt, availability.capturedAt) &&
    existing.stale !== true &&
    existing.mockLocationFlagged !== true &&
    sameOpsImport(existing.opsImport, availability.opsImport) &&
    cleanOptionalText(existing.opsImport?.availabilitySource) === availability.source &&
    cleanOptionalText(existing.opsImport?.availabilityDeviceId) === availability.deviceId &&
    cleanOptionalText(existing.opsImport?.availabilityEvidenceRef) === availability.evidenceRef
  );
}

async function planImport(models, normalizedBatch) {
  const blockers = [];
  const add = (code) => {
    if (!blockers.includes(code)) blockers.push(code);
  };
  const plan = {
    riders: { insert: 0, unchanged: 0 },
    vehicles: { insert: 0, unchanged: 0 },
    documents: { insert: 0, unchanged: 0 },
    availabilities: { insert: 0, unchanged: 0 },
  };
  const actions = [];
  const { batchId, manifestHash, companyId } = normalizedBatch;

  // Any existing row tagged with this batch id but a different manifest hash is a conflict.
  for (const [label, Model] of [
    ['riders', models.Rider],
    ['ridervehicles', models.RiderVehicle],
    ['riderdocuments', models.RiderDocumentRecord],
    ['rideravailability', models.RiderAvailability],
  ]) {
    const conflicting = await Model.findOne({
      companyId,
      'opsImport.batchId': batchId,
      'opsImport.manifestHash': { $ne: manifestHash },
    })
      .select({ _id: 1, riderId: 1, vehicleId: 1, documentId: 1 })
      .lean();
    if (conflicting) {
      add(`IMPORT_BATCH_CONFLICT:${label}:${manifestHash}`);
    }
  }

  for (const rider of normalizedBatch.riders) {
    const riderPlan = {
      riderId: rider.riderId,
      vehicleId: rider.vehicle.vehicleId,
      rider: 'insert',
      vehicle: 'insert',
      documents: { insert: [], unchanged: [] },
      availability: rider.availability ? 'insert' : 'none',
    };
    const existingRider = await models.Rider.findOne({
      companyId,
      $or: [{ riderId: rider.riderId }, { phone: rider.phone }],
    }).lean();
    if (existingRider) {
      if (cleanOptionalText(existingRider.riderId) !== rider.riderId) {
        add(`RIDER_PHONE_CONFLICT:${rider.riderId}`);
        actions.push({ ...riderPlan, conflicted: true });
        continue;
      }
      if (!existingRider.opsImport || !cleanOptionalText(existingRider.opsImport.batchId)) {
        add(`RIDER_EXISTS_NOT_IMPORTED:${rider.riderId}`);
        actions.push({ ...riderPlan, conflicted: true });
        continue;
      }
      if (cleanOptionalText(existingRider.opsImport.batchId) !== batchId) {
        add(`RIDER_IMPORTED_BY_OTHER_BATCH:${rider.riderId}`);
        actions.push({ ...riderPlan, conflicted: true });
        continue;
      }
      if (cleanOptionalText(existingRider.opsImport.manifestHash) !== manifestHash) {
        add(`IMPORT_BATCH_CONFLICT:rider:${rider.riderId}`);
        actions.push({ ...riderPlan, conflicted: true });
        continue;
      }
      if (!sameRider(existingRider, rider)) {
        add(`IMPORT_REPLAY_MISMATCH:rider:${rider.riderId}`);
        actions.push({ ...riderPlan, conflicted: true });
        continue;
      }
      riderPlan.rider = 'unchanged';
    }

    const vehicle = rider.vehicle;
    const existingVehicle = await models.RiderVehicle.findOne({
      companyId,
      $or: [{ vehicleId: vehicle.vehicleId }, { registrationNumber: vehicle.registrationNumber }],
    }).lean();
    if (existingVehicle) {
      if (cleanOptionalText(existingVehicle.vehicleId) !== vehicle.vehicleId) {
        add(`VEHICLE_REGISTRATION_CONFLICT:${rider.riderId}`);
        actions.push({ ...riderPlan, conflicted: true });
        continue;
      }
      if (!existingVehicle.opsImport || !cleanOptionalText(existingVehicle.opsImport.batchId)) {
        add(`VEHICLE_EXISTS_NOT_IMPORTED:${vehicle.vehicleId}`);
        actions.push({ ...riderPlan, conflicted: true });
        continue;
      }
      if (cleanOptionalText(existingVehicle.opsImport.batchId) !== batchId) {
        add(`VEHICLE_IMPORTED_BY_OTHER_BATCH:${vehicle.vehicleId}`);
        actions.push({ ...riderPlan, conflicted: true });
        continue;
      }
      if (cleanOptionalText(existingVehicle.opsImport.manifestHash) !== manifestHash) {
        add(`IMPORT_BATCH_CONFLICT:vehicle:${vehicle.vehicleId}`);
        actions.push({ ...riderPlan, conflicted: true });
        continue;
      }
      if (!sameVehicle(existingVehicle, vehicle)) {
        add(`IMPORT_REPLAY_MISMATCH:vehicle:${vehicle.vehicleId}`);
        actions.push({ ...riderPlan, conflicted: true });
        continue;
      }
      riderPlan.vehicle = 'unchanged';
    }

    for (const doc of rider.documents) {
      const existingDoc = await models.RiderDocumentRecord.findOne({
        companyId,
        documentId: doc.documentId,
      }).lean();
      if (existingDoc) {
        if (!existingDoc.opsImport || !cleanOptionalText(existingDoc.opsImport.batchId)) {
          add(`DOCUMENT_EXISTS_NOT_IMPORTED:${doc.documentId}`);
          continue;
        }
        if (cleanOptionalText(existingDoc.opsImport.batchId) !== batchId) {
          add(`DOCUMENT_IMPORTED_BY_OTHER_BATCH:${doc.documentId}`);
          continue;
        }
        if (cleanOptionalText(existingDoc.opsImport.manifestHash) !== manifestHash) {
          add(`IMPORT_BATCH_CONFLICT:document:${doc.documentId}`);
          continue;
        }
        if (!documentMatches(existingDoc, doc, rider.riderId, companyId)) {
          add(`IMPORT_REPLAY_MISMATCH:document:${doc.documentId}`);
          continue;
        }
        riderPlan.documents.unchanged.push(doc.documentId);
      } else {
        riderPlan.documents.insert.push(doc.documentId);
      }
    }

    if (rider.availability) {
      const availability = rider.availability;
      const existingAvailability = await models.RiderAvailability.findOne({
        companyId,
        riderId: rider.riderId,
      }).lean();
      if (existingAvailability) {
        if (
          !existingAvailability.opsImport ||
          !cleanOptionalText(existingAvailability.opsImport.batchId)
        ) {
          add(`AVAILABILITY_EXISTS_NOT_IMPORTED:${rider.riderId}`);
        } else if (cleanOptionalText(existingAvailability.opsImport.batchId) !== batchId) {
          add(`AVAILABILITY_IMPORTED_BY_OTHER_BATCH:${rider.riderId}`);
        } else if (cleanOptionalText(existingAvailability.opsImport.manifestHash) !== manifestHash) {
          add(`IMPORT_BATCH_CONFLICT:availability:${rider.riderId}`);
        } else if (!availabilityMatches(existingAvailability, availability)) {
          add(`IMPORT_REPLAY_MISMATCH:availability:${rider.riderId}`);
        } else {
          riderPlan.availability = 'unchanged';
        }
      }
    }

    if (riderPlan.rider === 'insert') plan.riders.insert += 1;
    else plan.riders.unchanged += 1;
    if (riderPlan.vehicle === 'insert') plan.vehicles.insert += 1;
    else plan.vehicles.unchanged += 1;
    plan.documents.insert += riderPlan.documents.insert.length;
    plan.documents.unchanged += riderPlan.documents.unchanged.length;
    if (riderPlan.availability === 'insert') plan.availabilities.insert += 1;
    else if (riderPlan.availability === 'unchanged') plan.availabilities.unchanged += 1;
    actions.push(riderPlan);
  }
  return { plan, actions, blockers };
}

function storedRider(rider, nowIso) {
  return {
    riderId: rider.riderId,
    companyId: rider.companyId,
    phone: rider.phone,
    fullName: rider.fullName,
    city: rider.city,
    emergencyContact: rider.emergencyContact,
    zoneIds: rider.zoneIds,
    status: rider.status,
    onboardingStatus: rider.onboardingStatus,
    kycStatus: rider.kycStatus,
    kycVerifiedAt: new Date(rider.kycVerifiedAt),
    documentsVerified: true,
    documentsExpireAt: new Date(rider.documentsExpireAt),
    activeVehicleId: rider.activeVehicleId,
    vehicleClasses: rider.vehicleClasses,
    subscriptionStatus: 'none',
    opsImport: {
      ...rider.opsImport,
      importedAt: nowIso,
      kycProvider: rider.kycProvider,
      kycApprovalRef: rider.kycApprovalRef,
    },
  };
}

function storedVehicle(vehicle, nowIso) {
  return {
    vehicleId: vehicle.vehicleId,
    riderId: vehicle.riderId,
    companyId: vehicle.companyId,
    vehicleClass: vehicle.vehicleClass,
    registrationNumber: vehicle.registrationNumber,
    seats: vehicle.seats,
    isAC: vehicle.isAC,
    ...(vehicle.make ? { make: vehicle.make } : {}),
    ...(vehicle.model ? { model: vehicle.model } : {}),
    status: 'active',
    documentIds: vehicle.documentIds,
    verifiedAt: new Date(vehicle.verifiedAt),
    documentsVerified: true,
    documentsExpireAt: new Date(vehicle.documentsExpireAt),
    opsImport: {
      ...vehicle.opsImport,
      importedAt: nowIso,
      verificationProvider: vehicle.verificationProvider,
      providerReference: vehicle.providerReference,
      verificationEvidenceRef: vehicle.verificationEvidenceRef,
    },
  };
}

function storedDocument(doc, riderId, companyId, nowIso) {
  return {
    documentId: doc.documentId,
    riderId,
    companyId,
    ...(doc.vehicleId ? { vehicleId: doc.vehicleId } : {}),
    type: doc.type,
    status: doc.status,
    ...(doc.numberMasked ? { numberMasked: doc.numberMasked } : {}),
    fileReference: doc.fileReference,
    ...(doc.expiresAt ? { expiresAt: new Date(doc.expiresAt) } : {}),
    verifiedAt: new Date(doc.verifiedAt),
    verificationProvider: doc.verificationProvider,
    verificationReasonCode: DOCUMENT_REASON_CODE,
    providerReference: doc.providerReference,
    manualReview: false,
    processedWebhookEvents: [],
    uploadedAt: new Date(doc.verifiedAt),
    opsImport: {
      ...doc.opsImport,
      importedAt: nowIso,
    },
  };
}

function storedAvailability(availability, nowIso) {
  const capturedAt = new Date(availability.capturedAt);
  return {
    riderId: availability.riderId,
    companyId: availability.companyId,
    status: availability.status,
    acceptingJobs: true,
    since: capturedAt,
    lastHeartbeatAt: capturedAt,
    lastLocationAt: capturedAt,
    lat: availability.lat,
    lng: availability.lng,
    accuracyM: availability.accuracyM,
    stale: false,
    mockLocationFlagged: false,
    version: 0,
    opsImport: {
      ...availability.opsImport,
      importedAt: nowIso,
      availabilitySource: availability.source,
      availabilityDeviceId: availability.deviceId,
      availabilityEvidenceRef: availability.evidenceRef,
    },
  };
}

async function applyImport(models, audit, normalizedBatch, planResult, now) {
  const nowIso = now.toISOString();
  const inserted = {
    riders: 0,
    vehicles: 0,
    documents: 0,
    availabilities: 0,
  };
  const actorId = `ops_import:${normalizedBatch.preparedBy.role}`;
  for (const action of planResult.actions) {
    const rider = normalizedBatch.riders.find((entry) => entry.riderId === action.riderId);
    if (!rider) continue;
    if (action.rider === 'insert') {
      await models.Rider.create(storedRider(rider, nowIso));
      inserted.riders += 1;
    }
    if (action.vehicle === 'insert') {
      await models.RiderVehicle.create(storedVehicle(rider.vehicle, nowIso));
      inserted.vehicles += 1;
    }
    for (const documentId of action.documents.insert) {
      const doc = rider.documents.find((entry) => entry.documentId === documentId);
      if (!doc) continue;
      await models.RiderDocumentRecord.create(
        storedDocument(doc, rider.riderId, rider.companyId, nowIso),
      );
      inserted.documents += 1;
    }
    if (action.availability === 'insert' && rider.availability) {
      await models.RiderAvailability.create(storedAvailability(rider.availability, nowIso));
      inserted.availabilities += 1;
    }
    if (
      action.rider === 'insert' ||
      action.vehicle === 'insert' ||
      action.documents.insert.length > 0 ||
      action.availability === 'insert'
    ) {
      await audit.write({
        companyId: rider.companyId,
        actorId,
        action: 'rides.pilot_ops_import.rider_imported',
        entity: 'rider',
        entityId: rider.riderId,
        after: {
          batchId: normalizedBatch.batchId,
          manifestHash: normalizedBatch.manifestHash,
          vehicleId: rider.vehicle.vehicleId,
          riderInserted: action.rider === 'insert',
          vehicleInserted: action.vehicle === 'insert',
          documentsInserted: action.documents.insert.length,
          availabilityInserted: action.availability === 'insert',
          noSyntheticSupply: true,
        },
      });
    }
  }
  await audit.write({
    companyId: normalizedBatch.companyId,
    actorId,
    action: 'rides.pilot_ops_import.applied',
    entity: 'rides.pilot_ops_import_batch',
    entityId: normalizedBatch.batchId,
    after: {
      batchId: normalizedBatch.batchId,
      zoneId: normalizedBatch.zoneId,
      manifestHash: normalizedBatch.manifestHash,
      source: normalizedBatch.source,
      evidenceRef: normalizedBatch.evidenceRef,
      preparedBy: {
        name: normalizedBatch.preparedBy.name,
        role: normalizedBatch.preparedBy.role,
        at: normalizedBatch.preparedBy.at,
      },
      approvals: normalizedBatch.approvedBy.map((entry) => ({
        role: entry.role,
        name: entry.name,
        approvalRef: entry.approvalRef,
        at: entry.at,
      })),
      summary: normalizedBatch.summary,
      inserted,
      unchanged: {
        riders: planResult.plan.riders.unchanged,
        vehicles: planResult.plan.vehicles.unchanged,
        documents: planResult.plan.documents.unchanged,
        availabilities: planResult.plan.availabilities.unchanged,
      },
      noSyntheticSupply: true,
    },
  });
  return inserted;
}

async function commandValidate(opts) {
  const { raw, path: manifestPath } = readManifest(opts.manifest);
  const validation = validateRidePilotOpsImportManifest(raw, {
    now: opts.now,
    env: process.env,
    expectedCompanyId: opts.companyId || undefined,
    expectedZoneId: opts.zoneId || undefined,
  });
  const result = {
    command: 'validate',
    generatedAt: opts.now.toISOString(),
    manifestFile: path.basename(manifestPath),
    ...summarizeRidePilotOpsImportForEvidence(validation),
    normalizedSummary: validation.normalized?.summary ?? null,
    note:
      'Structural/approval/evidence validation only (no DB zone/conflict checks). Apply performs DB validation and requires fresh availability metadata for live supply.',
  };
  const { file } = writeEvidence(opts.evidenceDir, 'rides-pilot-import-validate', result);
  if (opts.asJson) {
    console.log(JSON.stringify({ ...result, evidenceFile: file }, null, 2));
  } else {
    console.log(`Pilot ops import validate: ${validation.ok ? 'OK' : 'FAILED'}`);
    console.log(`  manifestHash=${validation.manifestHash}`);
    console.log(
      `  riders=${validation.summary.riderCount} vehicles=${validation.summary.vehicleCount} documents=${validation.summary.documentCount} onlineAvailability=${validation.summary.onlineAvailabilityCount}`,
    );
    if (validation.blockers.length) console.log(`  blockers: ${validation.blockers.join(', ')}`);
    console.log(`Evidence: ${file}`);
  }
  return validation.ok ? 0 : 1;
}

async function commandApply(opts) {
  if (!opts.dryRun && production() && !productionApplyAllowed()) {
    console.error(
      'Refusing production apply: set RIDES_PILOT_OPS_IMPORT_ALLOW_PRODUCTION=true after external approvals; use --dry-run for read-only preflight.',
    );
    return 2;
  }
  const { raw, path: manifestPath } = readManifest(opts.manifest);
  const uri = resolveUri(opts.uri);
  let conn;
  try {
    conn = await mongoose.createConnection(uri, { serverSelectionTimeoutMS: 8000 }).asPromise();
  } catch (error) {
    console.error(`MongoDB unavailable: ${error.message}`);
    return 2;
  }
  try {
    const db = conn.db;
    const manifestCompany = String(raw && typeof raw === 'object' ? raw.companyId || '' : '').trim();
    const manifestZone = String(raw && typeof raw === 'object' ? raw.zoneId || '' : '').trim();
    const companyId = manifestCompany || opts.companyId;
    const zoneId = manifestZone || opts.zoneId;
    const zone = companyId && zoneId ? await loadZoneContext({ db, companyId, zoneId }) : null;
    const validation = validateRidePilotOpsImportManifest(raw, {
      now: opts.now,
      env: process.env,
      zone,
      requireZone: true,
      expectedCompanyId: opts.companyId || undefined,
      expectedZoneId: opts.zoneId || undefined,
    });
    const base = {
      command: 'apply',
      dryRun: opts.dryRun,
      generatedAt: opts.now.toISOString(),
      database: redactUri(uri),
      manifestFile: path.basename(manifestPath),
      companyId: validation.normalized?.companyId ?? companyId ?? null,
      zoneId: validation.normalized?.zoneId ?? zoneId ?? null,
      ...summarizeRidePilotOpsImportForEvidence(validation),
      normalizedSummary: validation.normalized?.summary ?? null,
    };
    if (!validation.ok || !validation.normalized) {
      const result = {
        ...base,
        ok: false,
        stage: 'validation',
        note: 'Manifest/zone validation failed closed before any mutation.',
      };
      const { file } = writeEvidence(opts.evidenceDir, 'rides-pilot-import-validation-failed', result);
      if (opts.asJson) console.log(JSON.stringify({ ...result, evidenceFile: file }, null, 2));
      else {
        console.log(`Pilot ops import apply (${opts.dryRun ? 'dry-run' : 'apply'}): FAILED validation`);
        console.log(`  blockers: ${validation.blockers.join(', ')}`);
        console.log(`Evidence: ${file}`);
      }
      return 1;
    }

    const models = {
      Rider: conn.model('PilotOpsImportRider', RiderSchema),
      RiderVehicle: conn.model('PilotOpsImportRiderVehicle', RiderVehicleSchema),
      RiderDocumentRecord: conn.model('PilotOpsImportRiderDocumentRecord', RiderDocumentRecordSchema),
      RiderAvailability: conn.model('PilotOpsImportRiderAvailability', RiderAvailabilitySchema),
    };
    const planResult = await planImport(models, validation.normalized);
    if (planResult.blockers.length > 0) {
      const result = {
        ...base,
        ok: false,
        stage: 'db-preflight',
        blockers: [...validation.blockers, ...planResult.blockers],
        plan: planResult.plan,
        actions: planResult.actions,
        note: 'Existing data conflict/mismatch detected; no rows were mutated.',
      };
      const { file } = writeEvidence(opts.evidenceDir, 'rides-pilot-import-conflict', result);
      if (opts.asJson) console.log(JSON.stringify({ ...result, evidenceFile: file }, null, 2));
      else {
        console.log(`Pilot ops import apply (${opts.dryRun ? 'dry-run' : 'apply'}): CONFLICT`);
        console.log(`  blockers: ${planResult.blockers.join(', ')}`);
        console.log(`Evidence: ${file}`);
      }
      return 1;
    }

    if (opts.dryRun) {
      const result = {
        ...base,
        ok: true,
        stage: 'dry-run',
        plan: planResult.plan,
        actions: planResult.actions,
        note: 'Read-only preflight; no rows written. Apply with the same manifest/time window to import.',
      };
      const { file } = writeEvidence(opts.evidenceDir, 'rides-pilot-import-dry-run', result);
      if (opts.asJson) console.log(JSON.stringify({ ...result, evidenceFile: file }, null, 2));
      else {
        console.log(`Pilot ops import dry-run (${validation.normalized.companyId}/${validation.normalized.zoneId})`);
        console.log(
          `  plan: riders +${planResult.plan.riders.insert}/=${planResult.plan.riders.unchanged} vehicles +${planResult.plan.vehicles.insert}/=${planResult.plan.vehicles.unchanged} docs +${planResult.plan.documents.insert}/=${planResult.plan.documents.unchanged} availability +${planResult.plan.availabilities.insert}/=${planResult.plan.availabilities.unchanged}`,
        );
        console.log(`  manifestHash=${validation.manifestHash}`);
        console.log(`Evidence: ${file}`);
      }
      return 0;
    }

    const auditModel = conn.model('PilotOpsImportAuditLog', AuditLogSchema);
    const audit = new AuditLogService(auditModel, conn);
    let inserted;
    try {
      inserted = await applyImport(
        models,
        audit,
        validation.normalized,
        planResult,
        opts.now,
      );
    } catch (error) {
      const result = {
        ...base,
        ok: false,
        stage: 'write',
        error: String(error?.message || error).slice(0, 300),
        note: 'Import stopped during writes; deterministic IDs + manifest hash make a replay resume-safe after fixing the cause.',
      };
      const { file } = writeEvidence(opts.evidenceDir, 'rides-pilot-import-failed', result);
      if (opts.asJson) console.log(JSON.stringify({ ...result, evidenceFile: file }, null, 2));
      else {
        console.error(`Pilot ops import apply failed during write: ${result.error}`);
        console.error(`Evidence: ${file}`);
      }
      return 1;
    }

    const result = {
      ...base,
      ok: true,
      stage: 'applied',
      inserted,
      unchanged: {
        riders: planResult.plan.riders.unchanged,
        vehicles: planResult.plan.vehicles.unchanged,
        documents: planResult.plan.documents.unchanged,
        availabilities: planResult.plan.availabilities.unchanged,
      },
      plan: planResult.plan,
      actions: planResult.actions,
      noSyntheticSupply: true,
      auditActions: ['rides.pilot_ops_import.rider_imported', 'rides.pilot_ops_import.applied'],
      note: 'Imported as real non-synthetic supply with provenance/audit. Actual external approvals/KYC remain the responsibility of the approving ops/compliance signers.',
    };
    const { file } = writeEvidence(opts.evidenceDir, 'rides-pilot-import-applied', result);
    if (opts.asJson) {
      console.log(JSON.stringify({ ...result, evidenceFile: file }, null, 2));
    } else {
      console.log(`Pilot ops import applied (${validation.normalized.companyId}/${validation.normalized.zoneId})`);
      console.log(
        `  inserted: riders=${inserted.riders} vehicles=${inserted.vehicles} documents=${inserted.documents} availabilities=${inserted.availabilities}`,
      );
      console.log(
        `  unchanged: riders=${result.unchanged.riders} vehicles=${result.unchanged.vehicles} documents=${result.unchanged.documents} availabilities=${result.unchanged.availabilities}`,
      );
      console.log(`  manifestHash=${validation.manifestHash}`);
      console.log(`  batch=${validation.normalized.batchId} noSyntheticSupply=true`);
      console.log(`Evidence: ${file}`);
    }
    return 0;
  } finally {
    await conn.close().catch(() => undefined);
  }
}

async function main() {
  const command =
    process.argv.slice(2).find((arg) => !arg.startsWith('--')) || '';
  if (!['validate', 'apply'].includes(command)) {
    console.error('Usage: node scripts/rides-pilot-import.js validate|apply --manifest=<file> [--dry-run] [--json]');
    process.exit(2);
  }
  const opts = {
    command,
    manifest: argValue('manifest', ''),
    companyId: argValue('company', '').trim(),
    zoneId: argValue('zone-id', '').trim(),
    uri: argValue('uri', ''),
    now: parseNowArg(),
    dryRun: hasFlag('dry-run'),
    asJson: hasFlag('json'),
    evidenceDir: argValue('evidence-dir', 'backups'),
  };
  if (!opts.manifest) {
    console.error('--manifest=<path> is required');
    process.exit(2);
  }
  if (command === 'validate') {
    process.exitCode = await commandValidate(opts);
    return;
  }
  process.exitCode = await commandApply(opts);
}

main().catch((error) => {
  console.error(`rides-pilot-import failed: ${error?.message || error}`);
  process.exit(2);
});
