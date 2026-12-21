#!/usr/bin/env node
/* eslint-disable no-undef */
/**
 * Local Rides Phase 8.8 pilot technical UAT evidence generator.
 *
 * Read-only against MongoDB (except writing gitignored evidence under
 * backups/). Generates hash-bound technical UAT evidence; it does NOT create
 * human sign-offs. Verify sign-offs separately with
 * `scripts/rides-pilot-uat-signoff.js --evidence=<file> --signoffs=<file>`.
 *
 * Usage:
 *   RIDES_ENABLED=true node scripts/rides-pilot-uat.js --company=comp_demo_seed01 \
 *     --zone-id=zone_hyd_anchor_wave1 --allow-synthetic-supply \
 *     --now=2026-12-21T10:00:00.000Z
 *   node scripts/rides-pilot-uat.js --company=... --require-live-supply
 *
 * Exit: 0 technical UAT passed; 1 failed; 2 Mongo unavailable/setup error.
 */
require('dotenv').config();
require('reflect-metadata');
require('ts-node/register/transpile-only');

const path = require('path');
const mongoose = require('mongoose');
const {
  ROOT,
  argValue,
  hasFlag,
  parseNowArg,
  resolveUri,
  loadPincodeLocations,
  redactUri,
  writeEvidence,
  loadCompanySupplyContext,
  buildZoneSupplyRows,
  pickVehicleForRider,
  loadZoneContext,
  rules,
} = require('./lib/rides-pilot-store');

const {
  RIDE_PILOT_DEFAULTS,
  computeRidePilotUatEvidenceHash,
  evaluateRidePilotZoneConfig,
  evaluateZoneSupplyReadiness,
} = rules();
const { resolveRideFeatureFlags } = require(path.join(
  ROOT,
  'src',
  'rides',
  'security',
  'rides-feature-flags.ts',
));
const { evaluateRideRiderEligibility } = require(path.join(
  ROOT,
  'src',
  'rides',
  'dispatch',
  'ride-eligibility.ts',
));
const { resolveRideHeartbeatMaxAgeSeconds } = require(path.join(
  ROOT,
  'src',
  'rides',
  'dispatch',
  'ride-dispatch.rules.ts',
));

function buildCandidateForRider(rider, context, availability, vehicle, documents) {
  const lat = Number(availability?.lat);
  const lng = Number(availability?.lng);
  const validCoords =
    Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;
  return {
    rider: {
      riderId: rider.riderId,
      companyId: rider.companyId,
      status: rider.status,
      kycStatus: rider.kycStatus,
      documentsVerified: rider.documentsVerified === true,
      documentsExpireAt: rider.documentsExpireAt,
      suspended: rider.suspended === true,
      suspendedUntil: rider.suspendedUntil,
      suspensionReason: rider.suspensionReason,
      supportBlocked: rider.supportBlocked === true,
      cooldownUntil: rider.cooldownUntil,
      penaltyHoldUntil: rider.penaltyHoldUntil,
    },
    availability: availability
      ? {
          status: String(availability.status || 'OFFLINE').toUpperCase(),
          acceptingJobs: availability.acceptingJobs === true,
          lastHeartbeatAt: availability.lastHeartbeatAt,
          stale: availability.stale === true,
        }
      : null,
    location: availability && validCoords
      ? {
          lat,
          lng,
          accuracyM: availability.accuracyM,
          capturedAt: availability.lastLocationAt ?? availability.lastHeartbeatAt,
          mocked: availability.mockLocationFlagged === true,
          spoofed: availability.mockLocationFlagged === true,
        }
      : null,
    vehicle: vehicle
      ? {
          vehicleId: vehicle.vehicleId,
          companyId: vehicle.companyId,
          active: vehicle.status !== 'inactive' && String(vehicle.status || 'active') === 'active',
          vehicleClass: String(vehicle.vehicleClass || '').toUpperCase(),
          seats: vehicle.seats,
          isAC: vehicle.isAC === true || vehicle.ac === true,
          documentsVerified: vehicle.documentsVerified === true,
          documentsExpireAt: vehicle.documentsExpireAt,
        }
      : null,
    documents: (documents || []).map((doc) => ({
      documentId: doc.documentId,
      type: doc.type,
      status: doc.status,
      expiresAt: doc.expiresAt,
      vehicleId: doc.vehicleId,
      companyId: doc.companyId,
    })),
    subscription: null,
    earningsModel: 'commission',
    commissionModeActive: true,
    compliance: {
      paymentPolicy: 'standard',
      rollingPaymentPolicy: 'standard',
      onlineOnlyOverride: false,
      onlineSharePct: 0,
      rollingWindowRides: 0,
      duesPaise: 0,
      blocked: false,
    },
    activeRideCount:
      availability?.activeJobId || availability?.activeAssignmentId || availability?.status === 'BUSY'
        ? 1
        : 0,
    distanceToPickupKm: 0,
    etaToPickupMin: null,
  };
}

function findDispatchEligibleSupply(zone, context, env, now) {
  const heartbeatMaxAgeSec = resolveRideHeartbeatMaxAgeSeconds(env);
  const permittedClasses = (zone.enabledVehicleClasses || []).map((c) => String(c).toUpperCase());
  const evaluated = [];
  for (const rider of context.riders) {
    const zoneIds = Array.isArray(rider.zoneIds) ? rider.zoneIds.map(String) : [];
    if (zoneIds.length > 0 && !zoneIds.includes(String(zone.zoneId))) continue;
    const availability = context.availabilityByRider.get(rider.riderId);
    const vehicle = pickVehicleForRider(rider, context.vehiclesByRider.get(rider.riderId));
    const documents = context.documentsByRider.get(rider.riderId) || [];
    const candidate = buildCandidateForRider(rider, context, availability, vehicle, documents);
    const vehicleClass = String(vehicle?.vehicleClass || permittedClasses[0] || '').toUpperCase();
    if (!permittedClasses.includes(vehicleClass)) continue;
    const paymentMode = String((zone.paymentMethods || ['online'])[0] || 'online');
    const eligibility = evaluateRideRiderEligibility(
      candidate,
      {
        companyId: String(zone.companyId || context.companyId),
        zoneId: String(zone.zoneId),
        vehicleClass,
        paymentMode,
        zoneActive: zone.active !== false,
        zoneEnabledVehicleClasses: permittedClasses,
        zonePermitFlags: zone.permitFlags || {},
        wave: 1,
      },
      { now, heartbeatMaxAgeSec },
    );
    evaluated.push({
      riderId: rider.riderId,
      eligible: eligibility.eligible,
      reasonCodes: eligibility.reasonCodes,
    });
    if (eligibility.eligible) {
      return {
        ok: true,
        eligibleRiderId: rider.riderId,
        evaluatedCount: evaluated.length,
        reasonCodes: [],
      };
    }
  }
  const first = evaluated[0];
  return {
    ok: false,
    eligibleRiderId: null,
    evaluatedCount: evaluated.length,
    reasonCodes: first ? first.reasonCodes : ['NO_SUPPLY_ROWS_IN_ZONE'],
  };
}

async function main() {
  const startedAt = parseNowArg();
  const uri = resolveUri(argValue('uri', ''));
  const companyId = (argValue('company', '') || process.env.RIDES_PILOT_COMPANY_ID || RIDE_PILOT_DEFAULTS.anchorCompanyId).trim();
  const zoneId = (argValue('zone-id', '') || process.env.RIDES_PILOT_ZONE_ID || RIDE_PILOT_DEFAULTS.anchorZoneId).trim();
  const allowSyntheticSupply =
    hasFlag('allow-synthetic-supply') ||
    ['1', 'true', 'yes', 'on'].includes(
      String(process.env.RIDES_PILOT_ALLOW_SYNTHETIC_SUPPLY || '').toLowerCase(),
    );
  const requireLiveSupply = hasFlag('require-live-supply');
  const asJson = hasFlag('json');
  const pilotId = (argValue('pilot-id', '') || `${companyId}:${zoneId}:wave_1`).trim();
  const env = process.env;

  let conn;
  try {
    conn = await mongoose.createConnection(uri, { serverSelectionTimeoutMS: 8000 }).asPromise();
  } catch (error) {
    console.error(`MongoDB unavailable: ${error.message}`);
    process.exit(2);
  }
  const checks = [];
  const check = (id, ok, detail) => {
    checks.push({ id, ok: Boolean(ok), detail });
  };
  try {
    const db = conn.db;
    const zone = await loadZoneContext({ db, companyId, zoneId });
    if (!zone) throw new Error(`Ride zone not found: ${companyId}/${zoneId}`);
    const pincodeLocations = loadPincodeLocations();
    const context = await loadCompanySupplyContext(db, companyId);
    const supply = buildZoneSupplyRows({ zone, context, pincodeLocations });
    const readiness = evaluateZoneSupplyReadiness(
      { zone, supply, now: startedAt, env },
      { allowSyntheticSupply, requireActive: true, now: startedAt, env },
    );
    const zoneConfig = evaluateRidePilotZoneConfig(zone, { env, now: startedAt });
    check(
      'zone_configured_active',
      zone.active === true && zoneConfig.ok,
      {
        zoneId: zone.zoneId,
        active: zone.active === true,
        enabledVehicleClasses: zoneConfig.enabledVehicleClasses,
        paymentMethods: zoneConfig.paymentMethods,
        blockers: zoneConfig.blockers,
      },
    );
    const flags = resolveRideFeatureFlags(env);
    check('rides_enabled_flag', flags.ridesEnabled === true, { ridesEnabled: flags.ridesEnabled });
    check(
      'supply_readiness',
      readiness.ok && (!requireLiveSupply || readiness.liveSupplyReady),
      {
        ok: readiness.ok,
        liveSupplyReady: readiness.liveSupplyReady,
        includesSyntheticSupply: readiness.includesSyntheticSupply,
        allowSyntheticSupply,
        requireLiveSupply,
        counts: readiness.counts,
        perPincode: readiness.perPincode,
        blockers: readiness.blockers,
      },
    );
    check(
      'support_window_open',
      readiness.supportWindow.valid && readiness.supportWindow.openNow,
      { supportWindow: readiness.supportWindow, now: startedAt.toISOString() },
    );
    const blockedModes = Object.entries(readiness.zoneConfig.paymentModeGates || {})
      .filter(([, gate]) => !gate.allowed)
      .map(([mode]) => mode);
    check(
      'payment_modes_allowed',
      readiness.zoneConfig.paymentMethods.length > 0 && blockedModes.length === 0,
      { paymentModes: readiness.zoneConfig.paymentMethods, blockedModes },
    );
    const enabledClasses = (zone.enabledVehicleClasses || []).map((c) => String(c).toUpperCase());
    const rateCards = await db
      .collection('ride_ratecards')
      .find({ companyId, cityTier: zone.tier, vehicleClass: { $in: enabledClasses }, active: true })
      .toArray();
    const coveredClasses = enabledClasses.filter((klass) =>
      rateCards.some(
        (card) =>
          String(card.vehicleClass).toUpperCase() === klass &&
          (!card.effectiveFrom || new Date(card.effectiveFrom).getTime() <= startedAt.getTime()) &&
          (!card.effectiveTo || new Date(card.effectiveTo).getTime() >= startedAt.getTime()),
      ),
    );
    check(
      'rate_cards_active',
      enabledClasses.length > 0 && coveredClasses.length === enabledClasses.length,
      { tier: zone.tier, enabledClasses, coveredClasses, activeRateCardCount: rateCards.length },
    );
    const eligibility = findDispatchEligibleSupply(zone, context, env, startedAt);
    check('dispatch_eligible_supply', eligibility.ok, eligibility);
    const technicalOk = checks.every((entry) => entry.ok);
    const passed = checks.filter((entry) => entry.ok).length;
    const failed = checks.filter((entry) => !entry.ok).length;
    const evidence = {
      gate: 'RIDES-PILOT-UAT',
      pilotId,
      companyId,
      zoneId,
      generatedAt: startedAt.toISOString(),
      technicalOk,
      passed,
      failed,
      syntheticSupplyIncluded: readiness.includesSyntheticSupply,
      liveSupplyReady: readiness.liveSupplyReady,
      checks,
      supplyReadiness: {
        ok: readiness.ok,
        liveSupplyReady: readiness.liveSupplyReady,
        includesSyntheticSupply: readiness.includesSyntheticSupply,
        counts: readiness.counts,
        perPincode: readiness.perPincode,
        supportWindow: readiness.supportWindow,
        blockers: readiness.blockers,
      },
      database: redactUri(uri),
      note:
        'Technical local/staging UAT evidence only. Human role sign-offs are NOT included; verify with scripts/rides-pilot-uat-signoff.js and attach separate external security/legal/finance/DPDP approvals before any production launch. Synthetic supply is disclosed and never production-ready.',
    };
    evidence.technicalEvidenceHash = computeRidePilotUatEvidenceHash(evidence);
    const { file } = writeEvidence(
      path.resolve(ROOT, argValue('evidence-dir', 'backups')),
      'rides-pilot-uat',
      evidence,
    );
    if (asJson) {
      console.log(JSON.stringify({ ...evidence, evidenceFile: file }, null, 2));
    } else {
      console.log(`Rides pilot technical UAT (${pilotId}) @ ${evidence.generatedAt}`);
      for (const entry of checks) {
        console.log(`  [${entry.ok ? 'PASS' : 'FAIL'}] ${entry.id}`);
      }
      console.log(
        `  technicalOk=${technicalOk} passed=${passed} failed=${failed} syntheticSupplyIncluded=${evidence.syntheticSupplyIncluded} liveSupplyReady=${evidence.liveSupplyReady}`,
      );
      console.log(`  technicalEvidenceHash=${evidence.technicalEvidenceHash}`);
      console.log('  note: technical evidence only; human role sign-offs not included and remain required.');
      console.log(`Evidence: ${file}`);
    }
    process.exitCode = technicalOk ? 0 : 1;
  } finally {
    await conn.close().catch(() => undefined);
  }
}

main().catch((error) => {
  console.error(`rides-pilot-uat failed: ${error?.message || error}`);
  process.exit(2);
});
