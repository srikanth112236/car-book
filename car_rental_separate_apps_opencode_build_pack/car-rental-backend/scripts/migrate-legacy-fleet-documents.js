/**
 * Import existing embedded vehicle/driver papers into the compliance document
 * register so the Documents page has one canonical, versioned source.
 *
 * Idempotent: rows are matched by asset + document type + legacy marker, and
 * any existing current compliance document wins. Run from car-rental-backend:
 *   node scripts/migrate-legacy-fleet-documents.js
 * Optional: COMPANY_ID=comp_x node scripts/...
 */
require('dotenv').config();
const crypto = require('crypto');
const mongoose = require('mongoose');

const LABELS = {
  rc: 'Registration certificate',
  insurance: 'Insurance',
  puc: 'Pollution certificate',
  fitness: 'Fitness certificate',
  permit: 'Permit',
  tax: 'Road tax',
  speed_governor: 'Speed governor',
  gps_device: 'GPS device',
  operator_cert: 'Operator certificate',
  rigger_cert: 'Rigger certificate',
  site_safety: 'Site safety certificate',
  license: 'Driving licence',
  badge: 'Driver badge',
  medical: 'Medical fitness',
  police_verification: 'Police verification',
  aadhaar: 'Aadhaar',
};

function slug(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60);
}

function docTypeKey(value) {
  const raw = String(value || 'other').trim().toLowerCase();
  if (/registration|\brc\b/.test(raw)) return 'rc';
  if (/insurance/.test(raw)) return 'insurance';
  if (/pollution|\bpuc\b/.test(raw)) return 'puc';
  if (/fitness/.test(raw)) return 'fitness';
  if (/licen[cs]e/.test(raw)) return 'license';
  if (/badge/.test(raw)) return 'badge';
  if (/medical/.test(raw)) return 'medical';
  if (/police/.test(raw)) return 'police_verification';
  if (/aadhaar/.test(raw)) return 'aadhaar';
  if (/tax/.test(raw)) return 'tax';
  if (/speed.?governor/.test(raw)) return 'speed_governor';
  if (/gps/.test(raw)) return 'gps_device';
  if (/rigger/.test(raw)) return 'rigger_cert';
  if (/operator/.test(raw)) return 'operator_cert';
  if (/site.?safety/.test(raw)) return 'site_safety';
  if (/permit/.test(raw)) return `permit_${slug(raw.replace(/permit/gi, '') || 'other')}`;
  return slug(raw) || 'other';
}

function labelFor(key) {
  return LABELS[key] || key.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
}

function put(map, key, value) {
  const current = map.get(key) || {};
  const next = { ...current };
  for (const [field, fieldValue] of Object.entries(value || {})) {
    if (fieldValue !== undefined && fieldValue !== null && fieldValue !== '') next[field] = fieldValue;
  }
  map.set(key, next);
}

function complianceEntries(compliance, map) {
  if (!compliance || typeof compliance !== 'object') return;
  for (const [key, raw] of Object.entries(compliance)) {
    if (raw === undefined || raw === null || raw === '') continue;
    if (Array.isArray(raw)) {
      const base = /permit/i.test(key) ? 'permit' : docTypeKey(key);
      for (const item of raw) {
        if (!item || typeof item !== 'object') continue;
        const type = item.type || item.name || 'other';
        put(map, `${base}_${slug(type)}`, {
          number: item.number || item.policyNo || item.imei,
          issuer: item.issuer || item.provider,
          validTo: item.validTo || item.expiry || item.expiresAt,
          fileRef: item.fileRef,
        });
      }
      continue;
    }
    if (typeof raw !== 'object') continue;
    put(map, docTypeKey(key), {
      number: raw.number || raw.policyNo || raw.imei || raw.certificateNo,
      issuer: raw.issuer || raw.provider,
      validTo: raw.validTo || raw.expiry || raw.expiresAt,
      fileRef: raw.fileRef,
      metadata: {
        idv: raw.idv,
        policyNo: raw.policyNo,
        imei: raw.imei,
      },
    });
  }
}

function embeddedDocuments(items, map) {
  if (!Array.isArray(items)) return;
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const type = item.type || item.name || item.docType;
    if (!type) continue;
    put(map, docTypeKey(type), {
      number: item.number,
      issuer: item.issuer || item.provider,
      validTo: item.expiry || item.validTo || item.expiresAt,
      validFrom: item.validFrom,
      fileRef: item.fileRef || item.url,
      notes: item.notes,
      metadata: { originalType: type },
    });
  }
}

async function importRows(db, rows, assetType) {
  let inserted = 0;
  let skipped = 0;
  for (const asset of rows) {
    const companyId = asset.companyId;
    const assetId = String(asset._id);
    const map = new Map();
    embeddedDocuments(asset.documents, map);
    if (assetType === 'vehicle') complianceEntries(asset.compliance, map);
    else complianceEntries(asset.compliance, map);

    if (assetType === 'driver') {
      if (asset.licenseNumber || asset.licenseExpiry || asset.licenseDocUrl) {
        put(map, 'license', {
          number: asset.licenseNumber,
          validTo: asset.licenseExpiry,
          fileRef: asset.licenseDocUrl,
        });
      }
      if (asset.badgeNumber || asset.badgeExpiry || asset.badgeDocUrl) {
        put(map, 'badge', {
          number: asset.badgeNumber,
          validTo: asset.badgeExpiry,
          fileRef: asset.badgeDocUrl,
        });
      }
      if (asset.medicalExpiry) put(map, 'medical', { validTo: asset.medicalExpiry });
      if (asset.policeVerificationExpiry || asset.pccDocUrl) {
        put(map, 'police_verification', {
          validTo: asset.policeVerificationExpiry,
          fileRef: asset.pccDocUrl,
        });
      }
      if (asset.aadhaarDocUrl) put(map, 'aadhaar', { fileRef: asset.aadhaarDocUrl, number: asset.aadhaarNumber });
    }

    for (const [docType, value] of map.entries()) {
      const current = await db.collection('compliancedocuments').findOne({
        companyId,
        assetType,
        assetId,
        docType,
        status: { $nin: ['deleted', 'superseded'] },
      });
      if (current) {
        skipped += 1;
        continue;
      }
      const legacyKey = `legacy:${assetType}:${assetId}:${docType}`;
      const payload = {
        companyId,
        branchId: asset.branchId || (Array.isArray(asset.branchIds) ? asset.branchIds[0] : undefined),
        assetType,
        assetId,
        docType,
        number: value.number ? String(value.number).slice(0, 120) : undefined,
        issuer: value.issuer ? String(value.issuer).slice(0, 160) : undefined,
        validFrom: value.validFrom ? new Date(value.validFrom) : undefined,
        validTo: value.validTo ? new Date(value.validTo) : undefined,
        fileRef: value.fileRef ? String(value.fileRef) : undefined,
        status: 'pending',
        notes: value.notes ? String(value.notes).slice(0, 1000) : 'Imported from the existing paper record.',
        version: 1,
        metadata: {
          ...(value.metadata || {}),
          legacyKey,
          legacySource: value.metadata?.originalType
            ? `${assetType}.documents`
            : `${assetType}.compliance`,
          ocrStatus: 'not_run',
        },
        createdBy: 'legacy-import',
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      payload.immutableHash = crypto
        .createHash('sha256')
        .update(JSON.stringify({
          companyId: payload.companyId,
          assetType,
          assetId,
          docType,
          number: payload.number,
          issuer: payload.issuer,
          validTo: payload.validTo,
          fileRef: payload.fileRef,
          version: payload.version,
        }))
        .digest('hex');
      await db.collection('compliancedocuments').insertOne(payload);
      inserted += 1;
    }
  }
  return { inserted, skipped };
}

(async () => {
  await mongoose.connect(process.env.MONGODB_URI);
  const db = mongoose.connection.db;
  const companyId = process.env.COMPANY_ID;
  const filter = companyId ? { companyId } : {};
  const vehicles = await db
    .collection('vehicles')
    .find(filter)
    .project({ companyId: 1, branchId: 1, registrationNumber: 1, documents: 1, compliance: 1 })
    .toArray();
  const drivers = await db
    .collection('drivers')
    .find({ ...filter, status: { $ne: 'deleted' } })
    .project({
      companyId: 1,
      branchId: 1,
      branchIds: 1,
      name: 1,
      documents: 1,
      compliance: 1,
      licenseNumber: 1,
      licenseExpiry: 1,
      licenseDocUrl: 1,
      badgeNumber: 1,
      badgeExpiry: 1,
      badgeDocUrl: 1,
      medicalExpiry: 1,
      policeVerificationExpiry: 1,
      pccDocUrl: 1,
      aadhaarNumber: 1,
      aadhaarDocUrl: 1,
    })
    .toArray();
  const vehicleResult = await importRows(db, vehicles, 'vehicle');
  const driverResult = await importRows(db, drivers, 'driver');
  console.log(
    JSON.stringify({
      vehicles: vehicles.length,
      drivers: drivers.length,
      vehicleDocumentsImported: vehicleResult.inserted,
      driverDocumentsImported: driverResult.inserted,
      existingSkipped: vehicleResult.skipped + driverResult.skipped,
    }),
  );
  await mongoose.disconnect();
})().catch(async (error) => {
  console.error(error.message);
  try {
    await mongoose.disconnect();
  } catch {
    /* ignore */
  }
  process.exit(1);
});
