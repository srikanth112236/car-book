#!/usr/bin/env node
/* eslint-disable no-undef */
/**
 * Local Rides Phase 8.8 pilot launch CLI.
 *
 * Commands:
 *   seed   - idempotently create the limited Wave 1 anchor zone (if absent),
 *            seed deterministic synthetic LOCAL/STAGING supply + rate cards,
 *            and report local-fixture vs live-supply readiness.
 *   check  - read-only supply/config/support-window readiness check.
 *   enable - enable the zone flag ONLY after readiness passes (non-prod).
 *   ramp   - config-only staged ramp plan (anchor -> next tier_1 -> tier_2 ->
 *            tier_3) with optional `--activate-next` config mutation.
 *
 * Synthetic seed rows are explicitly marked and NEVER count as live supply.
 * Mutations (seed/enable/ramp --activate-next) are refused in production;
 * production supply must come from real onboarding/KYC flows.
 *
 * Usage:
 *   node scripts/rides-pilot-launch.js seed --company=comp_demo_seed01
 *   node scripts/rides-pilot-launch.js check --company=comp_demo_seed01 --allow-synthetic-supply
 *   node scripts/rides-pilot-launch.js enable --company=comp_demo_seed01 --allow-synthetic-supply
 *   node scripts/rides-pilot-launch.js ramp --company=comp_demo_seed01 --dry-run
 *   node scripts/rides-pilot-launch.js ramp --activate-next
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
  intArg,
  csvArg,
  parseNowArg,
  resolveUri,
  loadPincodeLocations,
  redactUri,
  writeEvidence,
  loadCompanySupplyContext,
  buildZoneSupplyRows,
  loadZoneContext,
  rules,
} = require('./lib/rides-pilot-store');

const {
  RIDE_PILOT_DEFAULTS,
  buildRidePilotAnchorZoneConfig,
  buildRidePilotSupplySeedRecords,
  evaluateZoneSupplyReadiness,
  planRidePilotRamp,
} = rules();
const { buildRateCardSeedRecords } = require(path.join(
  ROOT,
  'src',
  'rides',
  'ratecards',
  'ride-ratecard-presets.ts',
));

function production() {
  return String(process.env.NODE_ENV || '').trim().toLowerCase() === 'production';
}

function assertMutationAllowed(command) {
  if (production()) {
    throw new Error(
      `${command} is a LOCAL/STAGING pilot fixture/config operation; refused in production. Use real rider onboarding/KYC and audited admin config in production.`,
    );
  }
}

function companyIdArg() {
  return (
    argValue('company', '') ||
    process.env.RIDES_PILOT_COMPANY_ID ||
    RIDE_PILOT_DEFAULTS.anchorCompanyId
  ).trim();
}

function zoneIdArg() {
  return (
    argValue('zone-id', '') ||
    process.env.RIDES_PILOT_ZONE_ID ||
    RIDE_PILOT_DEFAULTS.anchorZoneId
  ).trim();
}

function launchConfigArg() {
  const file = argValue('launch-config-file', '');
  if (file) {
    const resolved = path.isAbsolute(file) ? file : path.resolve(process.cwd(), file);
    return JSON.parse(fs.readFileSync(resolved, 'utf8'));
  }
  const raw = argValue('launch-config', '');
  if (raw) return JSON.parse(raw);
  return undefined;
}

function buildAnchorInput(companyId, zoneId) {
  const launchConfig = launchConfigArg();
  return {
    companyId,
    zoneId,
    city: argValue('city', process.env.RIDES_PILOT_CITY || RIDE_PILOT_DEFAULTS.anchorCity),
    name: argValue('name', process.env.RIDES_PILOT_ZONE_NAME || RIDE_PILOT_DEFAULTS.anchorZoneName),
    tier: argValue('tier', process.env.RIDES_PILOT_TIER || RIDE_PILOT_DEFAULTS.anchorTier),
    pincodes: csvArg('pincodes', [...RIDE_PILOT_DEFAULTS.anchorPincodes]),
    vehicleClasses: csvArg('classes', [...RIDE_PILOT_DEFAULTS.anchorVehicleClasses]),
    paymentMethods: csvArg('payment-modes', [...RIDE_PILOT_DEFAULTS.anchorPaymentMethods]),
    maxRoadKm: intArg('max-road-km', 60, 1, 200),
    minOnlineRiders: intArg(
      'min-online',
      intArg('min-online-riders', RIDE_PILOT_DEFAULTS.minOnlineRiders, 0, 1_000_000),
      0,
      1_000_000,
    ),
    minVerifiedVehicles: intArg('min-vehicles', RIDE_PILOT_DEFAULTS.minVerifiedVehicles, 0, 1_000_000),
    minRidersPerPincode: intArg(
      'min-riders-per-pincode',
      RIDE_PILOT_DEFAULTS.minRidersPerPincode,
      0,
      1_000_000,
    ),
    minVerifiedVehiclesPerPincode: intArg(
      'min-vehicles-per-pincode',
      RIDE_PILOT_DEFAULTS.minVerifiedVehiclesPerPincode,
      0,
      1_000_000,
    ),
    supportStart: argValue('support-start', RIDE_PILOT_DEFAULTS.supportStart),
    supportEnd: argValue('support-end', RIDE_PILOT_DEFAULTS.supportEnd),
    supportTimezone: argValue('support-timezone', RIDE_PILOT_DEFAULTS.supportTimezone),
    launchConfig,
  };
}

function allowSyntheticFromArgs() {
  return (
    hasFlag('allow-synthetic-supply') ||
    ['1', 'true', 'yes', 'on'].includes(
      String(process.env.RIDES_PILOT_ALLOW_SYNTHETIC_SUPPLY || '').toLowerCase(),
    )
  );
}

function printReadiness(readiness, title) {
  console.log(`${title}: ok=${readiness.ok} liveSupplyReady=${readiness.liveSupplyReady} syntheticIncluded=${readiness.includesSyntheticSupply}`);
  console.log(
    `  riders verified=${readiness.counts.verifiedRiders} onlineVerified=${readiness.counts.onlineVerifiedRiders} vehicles=${readiness.counts.verifiedVehicles} syntheticRows=${readiness.counts.syntheticRows} skippedSynthetic=${readiness.counts.skippedSyntheticRows}`,
  );
  console.log(
    `  supportWindow=${JSON.stringify(readiness.supportWindow)} zoneActive=${readiness.zoneActive} classes=${readiness.enabledVehicleClasses.join(',')} modes=${readiness.paymentMethods.join(',')}`,
  );
  for (const pin of readiness.perPincode) {
    console.log(
      `  pincode ${pin.pincode}: riders=${pin.verifiedRiders}/${pin.minRiders} vehicles=${pin.verifiedVehicles}/${pin.minVehicles} onlineVerified=${pin.onlineVerifiedRiders} ok=${pin.ok}`,
    );
  }
  if (readiness.blockers.length) {
    console.log(`  blockers: ${readiness.blockers.join(', ')}`);
  }
}

async function upsertMany(collection, rows, keyFields, now, refresh = false) {
  if (!rows.length) return { matched: 0, upserted: 0, modified: 0 };
  const ops = rows.map((row) => {
    const filter = {};
    for (const key of keyFields) filter[key] = row[key];
    if (refresh) {
      const insertOnly = { createdAt: now };
      const update = { ...row };
      delete update._id;
      return {
        updateOne: {
          filter,
          update: { $set: { ...update, updatedAt: now }, $setOnInsert: insertOnly },
          upsert: true,
        },
      };
    }
    return {
      updateOne: {
        filter,
        update: { $setOnInsert: { ...row, createdAt: now, updatedAt: now } },
        upsert: true,
      },
    };
  });
  const result = await collection.bulkWrite(ops, { ordered: false });
  return {
    matched: result.matchedCount || 0,
    upserted: result.upsertedCount || 0,
    modified: result.modifiedCount || 0,
  };
}

async function evaluateZoneFromDb(db, companyId, zone, pincodeLocations, options) {
  const context = await loadCompanySupplyContext(db, companyId);
  const supply = buildZoneSupplyRows({
    zone,
    context,
    pincodeLocations,
    maxPincodeDistanceKm: options.maxPincodeDistanceKm,
  });
  const readiness = evaluateZoneSupplyReadiness(
    { zone, supply, now: options.now, env: process.env },
    {
      allowSyntheticSupply: options.allowSyntheticSupply,
      requireActive: options.requireActive,
      requireSupportWindowOpen: options.requireSupportWindowOpen !== false,
      now: options.now,
      env: process.env,
    },
  );
  return { context, supply, readiness };
}

async function commandSeed(db, opts) {
  assertMutationAllowed('seed');
  const pincodeLocations = loadPincodeLocations();
  const input = buildAnchorInput(opts.companyId, opts.zoneId);
  const draft = buildRidePilotAnchorZoneConfig(input);
  const existing = opts.dryRun ? null : await loadZoneContext({ db, companyId: opts.companyId, zoneId: opts.zoneId });
  const zone = existing || draft;
  for (const pin of zone.pincodes || []) {
    if (!pincodeLocations[pin]) throw new Error(`Pincode centroid missing for ${pin}`);
  }
  const seedRecords = buildRidePilotSupplySeedRecords({
    companyId: opts.companyId,
    zone,
    now: opts.now,
    pincodeLocations,
    idPrefix: `pilot_${String(zone.zoneId).replace(/[^a-zA-Z0-9]/g, '_')}_`,
  });
  const presetRecords = buildRateCardSeedRecords({ companyId: opts.companyId, tier: zone.tier }).filter(
    (record) => (zone.enabledVehicleClasses || []).includes(record.vehicleClass),
  );

  if (opts.dryRun) {
    const readiness = evaluateZoneSupplyReadiness(
      {
        zone,
        supply: seedRecords.riders.map((rider, index) => ({
          riderId: rider.riderId,
          pincode: zone.pincodes[index % zone.pincodes.length],
          zoneIds: rider.zoneIds,
          riderStatus: rider.status,
          kycStatus: rider.kycStatus,
          documentsVerified: rider.documentsVerified,
          documentsExpireAt: rider.documentsExpireAt,
          suspended: rider.suspended,
          supportBlocked: rider.supportBlocked,
          availabilityStatus: 'ONLINE',
          acceptingJobs: true,
          lastHeartbeatAt: opts.now,
          stale: false,
          mockLocationFlagged: false,
          lat: seedRecords.availabilities[index].lat,
          lng: seedRecords.availabilities[index].lng,
          vehicle: seedRecords.vehicles[index],
          documents: seedRecords.documents.filter((doc) => doc.riderId === rider.riderId),
          synthetic: true,
          seedSource: rider.seedSource,
        })),
        now: opts.now,
        env: process.env,
      },
      { allowSyntheticSupply: true, now: opts.now, env: process.env },
    );
    printReadiness(readiness, `Seed dry-run (${opts.companyId}/${zone.zoneId})`);
    console.log(
      `  planned supply: riders=${seedRecords.summary.riderCount} vehicles=${seedRecords.summary.vehicleCount} docs=${seedRecords.summary.documentCount} rateCards=${presetRecords.length}`,
    );
    return readiness.ok ? 0 : 1;
  }

  if (!existing) {
    await db.collection('ridezones').insertOne({
      ...draft,
      active: false,
      createdBy: 'seed:rides-pilot',
      createdAt: opts.now,
      updatedAt: opts.now,
    });
  }
  const savedZone = await loadZoneContext({ db, companyId: opts.companyId, zoneId: opts.zoneId });
  const rateCardResult = await upsertMany(
    db.collection('ride_ratecards'),
    presetRecords,
    ['companyId', 'rateCardId', 'version'],
    opts.now,
  );
  const riderResult = await upsertMany(db.collection('riders'), seedRecords.riders, ['companyId', 'riderId'], opts.now);
  const vehicleResult = await upsertMany(
    db.collection('ridervehicles'),
    seedRecords.vehicles,
    ['companyId', 'vehicleId'],
    opts.now,
  );
  const docResult = await upsertMany(
    db.collection('riderdocuments'),
    seedRecords.documents,
    ['companyId', 'documentId'],
    opts.now,
  );
  const availabilityResult = await upsertMany(
    db.collection('rideravailability'),
    seedRecords.availabilities,
    ['companyId', 'riderId'],
    opts.now,
    true,
  );

  const local = await evaluateZoneFromDb(db, opts.companyId, savedZone, pincodeLocations, {
    now: opts.now,
    allowSyntheticSupply: true,
    requireActive: false,
  });
  const live = await evaluateZoneFromDb(db, opts.companyId, savedZone, pincodeLocations, {
    now: opts.now,
    allowSyntheticSupply: false,
    requireActive: false,
  });
  const evidence = {
    command: 'seed',
    generatedAt: new Date().toISOString(),
    database: redactUri(opts.uri),
    companyId: opts.companyId,
    zoneId: savedZone.zoneId,
    zoneCreated: !existing,
    zoneKeptExisting: Boolean(existing),
    supplySeed: seedRecords.summary,
    writes: {
      ridezones: existing ? 0 : 1,
      ride_ratecards: rateCardResult,
      riders: riderResult,
      ridervehicles: vehicleResult,
      riderdocuments: docResult,
      rideravailability: availabilityResult,
    },
    localFixtureReadiness: local.readiness,
    liveSupplyReadiness: live.readiness,
    note:
      'Synthetic LOCAL/STAGING pilot seed only. localFixtureReadiness may pass with --allow-synthetic-supply; liveSupplyReadiness excludes synthetic rows and must be met by real onboarded supply before any production launch.',
  };
  const { file } = writeEvidence(
    path.resolve(ROOT, argValue('evidence-dir', 'backups')),
    'rides-pilot-seed',
    evidence,
  );
  if (opts.asJson) {
    console.log(JSON.stringify({ ...evidence, evidenceFile: file }, null, 2));
  } else {
    console.log(`Seeded pilot supply for ${opts.companyId}/${savedZone.zoneId} (zone ${existing ? 'kept existing' : 'created inactive'})`);
    console.log(
      `  writes: riders+${riderResult.upserted} vehicles+${vehicleResult.upserted} docs+${docResult.upserted} availability(upserted=${availabilityResult.upserted},modified=${availabilityResult.modified}) rateCards+${rateCardResult.upserted}`,
    );
    printReadiness(local.readiness, 'Local fixture readiness');
    printReadiness(live.readiness, 'Live supply readiness (synthetic excluded)');
    console.log(`  note: ${evidence.note}`);
    console.log(`Evidence: ${file}`);
  }
  return local.readiness.ok ? 0 : 1;
}

async function commandCheck(db, opts) {
  const zone = await loadZoneContext({ db, companyId: opts.companyId, zoneId: opts.zoneId });
  if (!zone) throw new Error(`Ride zone not found: ${opts.companyId}/${opts.zoneId}`);
  const pincodeLocations = loadPincodeLocations();
  const { readiness } = await evaluateZoneFromDb(db, opts.companyId, zone, pincodeLocations, {
    now: opts.now,
    allowSyntheticSupply: opts.allowSyntheticSupply,
    requireActive: false,
  });
  const effectiveOk = opts.requireLiveSupply ? readiness.liveSupplyReady : readiness.ok;
  const evidence = {
    command: 'check',
    generatedAt: new Date().toISOString(),
    database: redactUri(opts.uri),
    companyId: opts.companyId,
    zoneId: opts.zoneId,
    requireLiveSupply: opts.requireLiveSupply,
    allowSyntheticSupply: opts.allowSyntheticSupply,
    effectiveOk,
    readiness,
  };
  const { file } = writeEvidence(
    path.resolve(ROOT, argValue('evidence-dir', 'backups')),
    'rides-pilot-readiness',
    evidence,
  );
  if (opts.asJson) {
    console.log(JSON.stringify({ ...evidence, evidenceFile: file }, null, 2));
  } else {
    printReadiness(readiness, `Pilot readiness (${opts.companyId}/${opts.zoneId})`);
    console.log(`  requireLiveSupply=${opts.requireLiveSupply} allowSyntheticSupply=${opts.allowSyntheticSupply} effectiveOk=${effectiveOk}`);
    console.log(`Evidence: ${file}`);
  }
  return effectiveOk ? 0 : 1;
}

async function commandEnable(db, opts) {
  assertMutationAllowed('enable');
  const zone = await loadZoneContext({ db, companyId: opts.companyId, zoneId: opts.zoneId });
  if (!zone) throw new Error(`Ride zone not found: ${opts.companyId}/${opts.zoneId}`);
  const pincodeLocations = loadPincodeLocations();
  const before = await evaluateZoneFromDb(db, opts.companyId, zone, pincodeLocations, {
    now: opts.now,
    allowSyntheticSupply: opts.allowSyntheticSupply,
    requireActive: false,
  });
  const allowed = opts.requireLiveSupply ? before.readiness.liveSupplyReady : before.readiness.ok;
  let mutated = false;
  let after = before.readiness;
  if (!allowed) {
    console.error(
      `Refusing to enable zone ${opts.zoneId}: supply/config readiness failed (${before.readiness.blockers.join(', ')})`,
    );
  } else if (zone.active !== true) {
    await db
      .collection('ridezones')
      .updateOne(
        { companyId: opts.companyId, zoneId: opts.zoneId },
        { $set: { active: true, updatedAt: opts.now, updatedBy: 'seed:rides-pilot-launch' } },
      );
    mutated = true;
    const saved = await loadZoneContext({ db, companyId: opts.companyId, zoneId: opts.zoneId });
    after = (
      await evaluateZoneFromDb(db, opts.companyId, saved, pincodeLocations, {
        now: opts.now,
        allowSyntheticSupply: opts.allowSyntheticSupply,
        requireActive: true,
      })
    ).readiness;
  } else {
    after = (
      await evaluateZoneFromDb(db, opts.companyId, zone, pincodeLocations, {
        now: opts.now,
        allowSyntheticSupply: opts.allowSyntheticSupply,
        requireActive: true,
      })
    ).readiness;
  }
  const afterOk = opts.requireLiveSupply ? after.liveSupplyReady : after.ok;
  const evidence = {
    command: 'enable',
    generatedAt: new Date().toISOString(),
    database: redactUri(opts.uri),
    companyId: opts.companyId,
    zoneId: opts.zoneId,
    allowed,
    mutated,
    requireLiveSupply: opts.requireLiveSupply,
    allowSyntheticSupply: opts.allowSyntheticSupply,
    beforeReadiness: before.readiness,
    afterReadiness: after,
    note:
      'Zone active flag enabled only after readiness check. Synthetic local supply is disclosed; production requires real verified supply + explicit launchConfig approvals.',
  };
  const { file } = writeEvidence(
    path.resolve(ROOT, argValue('evidence-dir', 'backups')),
    mutated ? 'rides-pilot-zone-enable' : 'rides-pilot-zone-enable-refused',
    evidence,
  );
  if (opts.asJson) {
    console.log(JSON.stringify({ ...evidence, evidenceFile: file }, null, 2));
  } else {
    printReadiness(after, `Zone ${opts.zoneId} after enable (mutated=${mutated})`);
    console.log(`  allowed=${allowed} afterOk=${afterOk}`);
    if (!allowed) console.log(`  blockers: ${before.readiness.blockers.join(', ')}`);
    console.log(`Evidence: ${file}`);
  }
  return allowed && afterOk ? 0 : 1;
}

async function commandRamp(db, opts) {
  const activateNext = hasFlag('activate-next');
  if (activateNext && !opts.dryRun) assertMutationAllowed('ramp --activate-next');
  const zones = await db
    .collection('ridezones')
    .find({ companyId: opts.companyId })
    .sort({ tier: 1, zoneId: 1 })
    .toArray();
  const pincodeLocations = loadPincodeLocations();
  const context = await loadCompanySupplyContext(db, opts.companyId);
  const readinessByZone = {};
  const rampZones = [];
  for (const zone of zones) {
    const supply = buildZoneSupplyRows({ zone, context, pincodeLocations });
    const readiness = evaluateZoneSupplyReadiness(
      { zone, supply, now: opts.now, env: process.env },
      {
        allowSyntheticSupply: opts.allowSyntheticSupply,
        requireActive: false,
        now: opts.now,
        env: process.env,
      },
    );
    readinessByZone[zone.zoneId] = readiness;
    rampZones.push({
      zoneId: zone.zoneId,
      tier: zone.tier,
      active: zone.active === true,
      ready: readiness.ok,
      liveSupplyReady: readiness.liveSupplyReady,
      blockers: readiness.blockers,
    });
  }
  const plan = planRidePilotRamp({
    zones: rampZones,
    anchorZoneId: opts.zoneId,
    requireLiveSupply: opts.requireLiveSupply,
  });
  let activatedZoneId = null;
  if (activateNext && !opts.dryRun) {
    const nextZoneId = plan.nextActivatableZoneIds[0];
    if (nextZoneId) {
      await db
        .collection('ridezones')
        .updateOne(
          { companyId: opts.companyId, zoneId: nextZoneId },
          { $set: { active: true, updatedAt: opts.now, updatedBy: 'seed:rides-pilot-ramp' } },
        );
      activatedZoneId = nextZoneId;
    }
  }
  const evidence = {
    command: 'ramp',
    generatedAt: new Date().toISOString(),
    database: redactUri(opts.uri),
    companyId: opts.companyId,
    anchorZoneId: opts.zoneId,
    requireLiveSupply: opts.requireLiveSupply,
    allowSyntheticSupply: opts.allowSyntheticSupply,
    dryRun: opts.dryRun,
    activatedZoneId,
    plan,
    zoneReadiness: Object.fromEntries(
      Object.entries(readinessByZone).map(([zoneId, readiness]) => [
        zoneId,
        { ok: readiness.ok, liveSupplyReady: readiness.liveSupplyReady, blockers: readiness.blockers },
      ]),
    ),
  };
  const { file } = writeEvidence(
    path.resolve(ROOT, argValue('evidence-dir', 'backups')),
    'rides-pilot-ramp',
    evidence,
  );
  if (opts.asJson) {
    console.log(JSON.stringify({ ...evidence, evidenceFile: file }, null, 2));
  } else {
    console.log(`Config-only staged ramp plan for ${opts.companyId} (anchor=${opts.zoneId})`);
    for (const stage of plan.stages) {
      console.log(
        `  wave ${stage.stage} [${stage.id}] zones=${stage.zoneIds.join(',') || '(none)'} active=${stage.activeZoneIds.join(',') || '-'} activatable=${stage.activatableZoneIds.join(',') || '-'} complete=${stage.complete}`,
      );
      if (stage.blockers.length) console.log(`    blockers: ${stage.blockers.join(', ')}`);
    }
    console.log(`  nextActivatableZoneIds=${plan.nextActivatableZoneIds.join(',') || '(none)'}`);
    if (activatedZoneId) console.log(`  activatedZoneId=${activatedZoneId}`);
    for (const blocker of plan.blockers) console.log(`  blocker: ${blocker}`);
    console.log(`Evidence: ${file}`);
  }
  return 0;
}

async function main() {
  const command =
    process.argv.slice(2).find((arg) => !arg.startsWith('--')) ||
    (hasFlag('activate-next') ? 'ramp' : 'check');
  const opts = {
    command,
    companyId: companyIdArg(),
    zoneId: zoneIdArg(),
    uri: resolveUri(argValue('uri', '')),
    now: parseNowArg(),
    dryRun: hasFlag('dry-run'),
    asJson: hasFlag('json'),
    allowSyntheticSupply: allowSyntheticFromArgs(),
    requireLiveSupply: hasFlag('require-live-supply'),
  };
  if (!['seed', 'check', 'enable', 'ramp'].includes(command)) {
    console.error(`Unknown command '${command}'. Use seed|check|enable|ramp.`);
    process.exit(2);
  }
  let conn;
  try {
    conn = await mongoose.createConnection(opts.uri, { serverSelectionTimeoutMS: 8000 }).asPromise();
  } catch (error) {
    console.error(`MongoDB unavailable: ${error.message}`);
    process.exit(2);
  }
  try {
    const db = conn.db;
    let code = 0;
    if (command === 'seed') code = await commandSeed(db, opts);
    else if (command === 'check') code = await commandCheck(db, opts);
    else if (command === 'enable') code = await commandEnable(db, opts);
    else code = await commandRamp(db, opts);
    process.exitCode = code;
  } finally {
    await conn.close().catch(() => undefined);
  }
}

main().catch((error) => {
  console.error(`rides-pilot-launch failed: ${error?.message || error}`);
  process.exit(1);
});
