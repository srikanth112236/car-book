#!/usr/bin/env node
/**
 * Builds src/delivery/geo/data/pincode-centroids.json for all 19,586 India PINs
 * in the committed marketplace pincode catalog (Chunk 1.1 - geo data foundation).
 *
 * Sources (raw files are NOT committed; the generated catalog is):
 *  1. IndiaPIN R package data-raw/pincode.csv (India Post All India PIN
 *     directory with latitude/longitude, MIT licence)
 *     https://github.com/harshvardhaniimi/IndiaPIN
 *  2. GeoNames IN postal codes (CC BY 4.0)
 *     https://download.geonames.org/export/zip/IN.zip
 *
 * Usage:
 *   node scripts/build-pincode-centroids.js --indiapin <pincode.csv> --geonames <IN.txt>
 *
 * Centroid policy (honest labelling):
 *  - Head Office (HO) rows exist for the PIN -> mean of HO rows, precision "post-office", 1 km
 *  - else post-office rows -> median (outlier resistant), precision "post-office", 1 km
 *  - else GeoNames rows -> median, precision "geonames", 5 km
 *  - else derived from known PIN centroids in the same district -> median,
 *    precision "district", accuracy = p75 radius of district points
 *  - else derived from the state -> precision "state", accuracy = p75 state radius
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const h3 = require('h3-js');

const ROOT = path.resolve(__dirname, '..');
const CATALOG_PATH = path.join(ROOT, 'src', 'marketplace', 'locations', 'data', 'pincodes.json');
const OUT_PATH = path.join(ROOT, 'src', 'delivery', 'geo', 'data', 'pincode-centroids.json');
const H3_RESOLUTIONS = { h3r8: 8, h3r9: 9 };

const INDIA_BOUNDS = { minLat: 6, maxLat: 38, minLng: 68, maxLng: 98 };

function arg(name) {
  const idx = process.argv.indexOf(`--${name}`);
  return idx >= 0 ? process.argv[idx + 1] : undefined;
}

const DEFAULT_GEO_DIR = path.join(os.tmpdir(), 'opencode', 'geo');
const indiapinPath = arg('indiapin') || path.join(DEFAULT_GEO_DIR, 'indiapin_pincode.csv');
const geonamesPath = arg('geonames') || path.join(DEFAULT_GEO_DIR, 'IN.txt');
const outPath = arg('out') || OUT_PATH;

for (const [label, file] of [
  ['IndiaPIN CSV', indiapinPath],
  ['GeoNames IN.txt', geonamesPath],
]) {
  if (!fs.existsSync(file)) {
    console.error(`Missing ${label}: ${file}`);
    console.error('Download sources documented in docs/delivery/GEO-DATA.md and pass --indiapin / --geonames.');
    process.exit(1);
  }
}

function validCoord(lat, lng) {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= INDIA_BOUNDS.minLat &&
    lat <= INDIA_BOUNDS.maxLat &&
    lng >= INDIA_BOUNDS.minLng &&
    lng <= INDIA_BOUNDS.maxLng
  );
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      field = '';
      if (row.some((cell) => cell.length)) rows.push(row);
      row = [];
    } else if (ch !== '\r') field += ch;
  }
  if (field.length || row.length) {
    row.push(field);
    if (row.some((cell) => cell.length)) rows.push(row);
  }
  return rows;
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function round(value, digits) {
  const f = 10 ** digits;
  return Math.round(value * f) / f;
}

function haversineKm(a, b) {
  const R = 6371;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

function percentile(values, p) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

function norm(value) {
  return String(value || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function h3Cells(lat, lng) {
  return {
    h3r8: h3.latLngToCell(lat, lng, H3_RESOLUTIONS.h3r8),
    h3r9: h3.latLngToCell(lat, lng, H3_RESOLUTIONS.h3r9),
  };
}

// ---------------------------------------------------------------------------
// Load catalog
// ---------------------------------------------------------------------------
const catalog = JSON.parse(fs.readFileSync(CATALOG_PATH, 'utf8'));
const catalogPins = Object.keys(catalog.pincodes).sort();

// ---------------------------------------------------------------------------
// IndiaPIN / India Post directory
// ---------------------------------------------------------------------------
const indiaRows = new Map();
{
  const rows = parseCsv(fs.readFileSync(indiapinPath, 'utf8'));
  const header = rows[0].map((cell) => cell.replace(/^\uFEFF/, '').trim());
  const col = (name) => header.indexOf(name);
  const iP = col('Pincode');
  const iLat = col('Latitude');
  const iLng = col('Longitude');
  const iOffice = col('OfficeName');
  const iType = col('OfficeType');
  if ([iP, iLat, iLng, iOffice, iType].some((idx) => idx < 0)) {
    console.error('IndiaPIN CSV missing expected columns (Pincode, Latitude, Longitude, OfficeName, OfficeType)');
    process.exit(1);
  }
  let valid = 0;
  for (const row of rows.slice(1)) {
    const pin = String(row[iP] || '').trim();
    if (!catalog.pincodes[pin]) continue;
    const lat = Number(String(row[iLat] || '').trim());
    const lng = Number(String(row[iLng] || '').trim());
    if (!validCoord(lat, lng)) continue;
    valid += 1;
    const list = indiaRows.get(pin) || [];
    list.push({ office: String(row[iOffice] || '').trim(), officeType: String(row[iType] || '').trim().toUpperCase(), lat, lng });
    indiaRows.set(pin, list);
  }
  console.log(`IndiaPIN: ${valid} valid rows across ${indiaRows.size} catalog PINs`);
}

// ---------------------------------------------------------------------------
// GeoNames IN postal codes
// ---------------------------------------------------------------------------
const geoRows = new Map();
{
  const lines = fs.readFileSync(geonamesPath, 'utf8').split(/\r?\n/).filter(Boolean);
  let valid = 0;
  for (const line of lines) {
    const parts = line.split('\t');
    const pin = String(parts[1] || '').trim();
    if (!catalog.pincodes[pin]) continue;
    const lat = Number(parts[9]);
    const lng = Number(parts[10]);
    const accuracy = Number(parts[11]);
    if (!validCoord(lat, lng)) continue;
    valid += 1;
    const list = geoRows.get(pin) || [];
    list.push({ lat, lng, accuracy: Number.isFinite(accuracy) ? accuracy : 1 });
    geoRows.set(pin, list);
  }
  console.log(`GeoNames: ${valid} valid rows across ${geoRows.size} catalog PINs`);
}

// ---------------------------------------------------------------------------
// Primary centroids
// ---------------------------------------------------------------------------
const records = {};
const pendingFallback = [];
const coverage = { postOffice: 0, geonames: 0, districtFallback: 0, cityFallback: 0, prefixFallback: 0, stateFallback: 0 };

for (const pin of catalogPins) {
  const india = indiaRows.get(pin) || [];
  const geo = geoRows.get(pin) || [];
  let lat;
  let lng;
  let precision;
  let source;
  let accuracyKm;

  if (india.length) {
    const headOffices = india.filter((row) => row.officeType === 'HO' || /\bG\.?P\.?O\b|\bH\.?O\b/i.test(row.office));
    const basis = headOffices.length ? headOffices : india;
    lat = basis.reduce((sum, row) => sum + row.lat, 0) / basis.length;
    lng = basis.reduce((sum, row) => sum + row.lng, 0) / basis.length;
    precision = 'post-office';
    source = 'indiapin-indi-post';
    accuracyKm = 1;
    coverage.postOffice += 1;
  } else if (geo.length) {
    lat = median(geo.map((row) => row.lat));
    lng = median(geo.map((row) => row.lng));
    precision = 'geonames';
    source = 'geonames';
    accuracyKm = geo.some((row) => row.accuracy >= 4) ? 2 : 5;
    coverage.geonames += 1;
  } else {
    pendingFallback.push(pin);
    continue;
  }

  const latRounded = round(lat, 6);
  const lngRounded = round(lng, 6);
  records[pin] = {
    pincode: pin,
    lat: latRounded,
    lng: lngRounded,
    accuracyKm,
    precision,
    source,
    ...h3Cells(latRounded, lngRounded),
  };
}

// ---------------------------------------------------------------------------
// Derived fallbacks (district centroid, then state centroid)
// ---------------------------------------------------------------------------
const knownPins = Object.keys(records);
const districtMembers = new Map();
const cityMembers = new Map();
const prefixMembers = new Map();
const stateMembers = new Map();
for (const pin of knownPins) {
  const rec = catalog.pincodes[pin];
  const stateCode = rec.stateCode || norm(rec.state);
  const districtKey = `${stateCode}|${norm(rec.district)}`;
  const cityKey = `${stateCode}|${norm(rec.city || rec.district)}`;
  const prefixKey = `${stateCode}|${pin.slice(0, 3)}`;
  const coord = { lat: records[pin].lat, lng: records[pin].lng };
  for (const [map, key] of [
    [districtMembers, districtKey],
    [cityMembers, cityKey],
    [prefixMembers, prefixKey],
    [stateMembers, stateCode],
  ]) {
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(coord);
  }
}

const clusterCache = new Map();
function clusterCentroid(key, members) {
  if (clusterCache.has(key)) return clusterCache.get(key);
  const lat = median(members.map((m) => m.lat));
  const lng = median(members.map((m) => m.lng));
  const radius = percentile(members.map((m) => haversineKm({ lat, lng }, m)), 75);
  const result = { lat, lng, radiusKm: round(radius, 1) };
  clusterCache.set(key, result);
  return result;
}

for (const pin of pendingFallback) {
  const rec = catalog.pincodes[pin];
  const stateCode = rec.stateCode || norm(rec.state);
  const districtKey = `${stateCode}|${norm(rec.district)}`;
  const district = districtMembers.get(districtKey);
  const cityKey = `${stateCode}|${norm(rec.city || rec.district)}`;
  const city = cityMembers.get(cityKey);
  const prefixKey = `${stateCode}|${pin.slice(0, 3)}`;
  const prefix = prefixMembers.get(prefixKey);
  const state = stateMembers.get(stateCode);
  let cluster;
  let precision;
  let source;
  let minAccuracy;
  let maxAccuracy;
  if (district && district.length) {
    cluster = clusterCentroid(`d:${districtKey}`, district);
    precision = 'district';
    source = 'derived-district-centroid';
    minAccuracy = 5;
    maxAccuracy = 150;
    coverage.districtFallback += 1;
  } else if (city && city.length) {
    cluster = clusterCentroid(`c:${cityKey}`, city);
    precision = 'city';
    source = 'derived-city-centroid';
    minAccuracy = 5;
    maxAccuracy = 100;
    coverage.cityFallback += 1;
  } else if (prefix && prefix.length) {
    cluster = clusterCentroid(`p:${prefixKey}`, prefix);
    precision = 'prefix';
    source = 'derived-prefix-centroid';
    minAccuracy = 5;
    maxAccuracy = 100;
    coverage.prefixFallback += 1;
  } else {
    cluster = clusterCentroid(`s:${stateCode}`, state || knownPins.map((p) => ({ lat: records[p].lat, lng: records[p].lng })));
    precision = 'state';
    source = 'derived-state-centroid';
    minAccuracy = 25;
    maxAccuracy = 400;
    coverage.stateFallback += 1;
  }
  const accuracyKm = round(Math.min(maxAccuracy, Math.max(minAccuracy, cluster.radiusKm || minAccuracy)), 1);
  const latRounded = round(cluster.lat, 6);
  const lngRounded = round(cluster.lng, 6);
  records[pin] = {
    pincode: pin,
    lat: latRounded,
    lng: lngRounded,
    accuracyKm,
    precision,
    source,
    ...h3Cells(latRounded, lngRounded),
  };
}

// ---------------------------------------------------------------------------
// Write output + integrity summary
// ---------------------------------------------------------------------------
const ordered = {};
for (const pin of Object.keys(records).sort()) ordered[pin] = records[pin];
if (Object.keys(ordered).length !== catalogPins.length) {
  console.error(`Centroid count ${Object.keys(ordered).length} != catalog ${catalogPins.length}`);
  process.exit(1);
}

const latitudes = Object.values(ordered).map((r) => r.lat);
const longitudes = Object.values(ordered).map((r) => r.lng);
const output = {
  source: 'IndiaPIN (India Post All India PIN directory lat/long, MIT) + GeoNames IN postal codes (CC BY 4.0); district/state fallbacks derived',
  generatedAt: new Date().toISOString(),
  count: Object.keys(ordered).length,
  catalogCount: catalog.count,
  coverage,
  bounds: {
    minLat: Math.min(...latitudes),
    maxLat: Math.max(...latitudes),
    minLng: Math.min(...longitudes),
    maxLng: Math.max(...longitudes),
  },
  h3Resolutions: H3_RESOLUTIONS,
  licenses: [
    { source: 'IndiaPIN (harshvardhaniimi/IndiaPIN)', license: 'MIT', url: 'https://github.com/harshvardhaniimi/IndiaPIN' },
    { source: 'GeoNames IN postal codes', license: 'CC BY 4.0', url: 'https://download.geonames.org/export/zip/' },
  ],
  records: ordered,
};

fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, JSON.stringify(output));
const bytes = fs.statSync(outPath).size;
console.log(`Wrote ${output.count} pincode centroids (${(bytes / 1024).toFixed(0)} KB) to ${outPath}`);
console.log(`Coverage: ${JSON.stringify(coverage)} | fallback pins: ${pendingFallback.length}`);
console.log(`Bounds: ${JSON.stringify(output.bounds)}`);
