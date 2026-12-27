#!/usr/bin/env node
/**
 * Import deduplicated India PIN codes (DataHub.io `in-pins.csv`, ~19,486 PINs)
 * into MongoDB `pincodecentroids` collection.
 *
 * Usage:
 *   node scripts/import-datahub-pincodes.mjs [path-to-in-pins.csv] [--dry-run]
 *
 * If no CSV path is given, downloads directly from:
 *   https://datahub.io/logistics/postal-codes-in/r/in-pins.csv
 */
import fs from 'node:fs';
import path from 'node:path';
import mongoose from 'mongoose';

const DEFAULT_URL = 'https://datahub.io/logistics/postal-codes-in/r/in-pins.csv';
const PIN_RE = /^[1-9][0-9]{5}$/;
const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const csvArg = args.find((a) => !a.startsWith('--'));

function loadMongoUri() {
  if (process.env.MONGODB_URI) return process.env.MONGODB_URI;
  if (process.env.MONGO_URI) return process.env.MONGO_URI;
  const envPath = path.resolve(process.cwd(), '.env');
  if (fs.existsSync(envPath)) {
    const raw = fs.readFileSync(envPath, 'utf8');
    const line = raw.split(/\r?\n/).find((l) => /^(MONGODB_URI|MONGO_URI)=/.test(l));
    if (line) return line.slice(line.indexOf('=') + 1).trim().replace(/^["']|["']$/g, '');
  }
  return 'mongodb://127.0.0.1:27017/car_rental';
}

function parseCsvLine(line) {
  const out = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      out.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out;
}

function parseRows(text) {
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];
  const headers = parseCsvLine(lines[0]).map((h) => h.trim().toLowerCase());
  const pick = (row, keys) => {
    for (const k of keys) {
      const idx = headers.indexOf(k);
      if (idx >= 0 && row[idx] !== undefined) return row[idx].trim();
    }
    return '';
  };

  const nowIso = new Date().toISOString();
  const seen = new Set();
  const records = [];
  for (let i = 1; i < lines.length; i += 1) {
    const row = parseCsvLine(lines[i]);
    const pincode = pick(row, ['pin', 'pincode', 'postal_code', 'postalcode']).replace(/\D/g, '');
    if (!PIN_RE.test(pincode) || seen.has(pincode)) continue;
    seen.add(pincode);

    const lat = Number(pick(row, ['latitude', 'lat']));
    const lng = Number(pick(row, ['longitude', 'lng', 'lon']));
    const hasCoords =
      Number.isFinite(lat) && Number.isFinite(lng) && lat >= 6 && lat <= 38 && lng >= 68 && lng <= 98;
    const state = pick(row, ['statename', 'state', 'state_name']) || undefined;
    const district = pick(row, ['district', 'districtname', 'district_name']) || undefined;
    const city = pick(row, ['city', 'taluk', 'divisionname', 'regionname']) || district || undefined;

    records.push({
      pincode,
      lat: hasCoords ? lat : 0,
      lng: hasCoords ? lng : 0,
      accuracyKm: hasCoords ? 2.5 : 50,
      precision: hasCoords ? 'pincode_centroid' : 'approx_no_coords',
      source: 'datahub_in_pins',
      h3r8: 'pending',
      h3r9: 'pending',
      geo: { type: 'Point', coordinates: hasCoords ? [lng, lat] : [0, 0] },
      state,
      district,
      city,
      datasetSource: 'datahub.io/logistics/postal-codes-in',
      datasetGeneratedAt: nowIso,
    });
  }
  return records;
}

async function main() {
  let csvText;
  if (csvArg) {
    const abs = path.resolve(csvArg);
    if (!fs.existsSync(abs)) throw new Error(`CSV file not found: ${abs}`);
    csvText = fs.readFileSync(abs, 'utf8');
    console.log(`Read local CSV: ${abs}`);
  } else {
    console.log(`Downloading ${DEFAULT_URL} ...`);
    const res = await fetch(DEFAULT_URL, { signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`Download failed: HTTP ${res.status}`);
    csvText = await res.text();
  }

  const records = parseRows(csvText);
  const withCoords = records.filter((r) => r.lat !== 0 && r.lng !== 0).length;
  console.log(`Parsed ${records.length} unique Indian PINs (${withCoords} with coordinates).`);
  if (dryRun || records.length === 0) {
    console.log(dryRun ? 'Dry-run complete (no DB writes).' : 'No records parsed.');
    return;
  }

  const uri = loadMongoUri();
  await mongoose.connect(uri);
  const col = mongoose.connection.db.collection('pincodecentroids');
  const BATCH = 1000;
  let upserted = 0;
  let modified = 0;
  for (let i = 0; i < records.length; i += BATCH) {
    const chunk = records.slice(i, i + BATCH);
    const ops = chunk.map((doc) => ({
      updateOne: {
        filter: { pincode: doc.pincode },
        update: { $set: doc },
        upsert: true,
      },
    }));
    const res = await col.bulkWrite(ops, { ordered: false });
    upserted += res.upsertedCount ?? 0;
    modified += res.modifiedCount ?? 0;
  }
  await mongoose.disconnect();
  console.log(`Done: upserted=${upserted}, updated=${modified}, total_processed=${records.length}`);
}

main().catch((err) => {
  console.error(err?.message || err);
  process.exit(1);
});
