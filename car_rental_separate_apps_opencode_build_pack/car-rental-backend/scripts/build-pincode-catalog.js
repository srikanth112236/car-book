#!/usr/bin/env node
/**
 * Builds src/marketplace/locations/data/pincodes.json from the public India
 * Post all-India PIN directory CSV (ghousekw/india-pincodes, CC0).
 *
 * Usage:
 *   node scripts/build-pincode-catalog.js <path-to-pincode.csv>
 *
 * The generated catalog is committed so runtime never needs the raw 21 MB CSV.
 * Each 6-digit PIN maps to state, state code, district(s), catalog city,
 * postal area type (urban / semi-urban / rural), and cleaned delivery offices.
 */
const fs = require('node:fs');
const path = require('node:path');

const csvPath = process.argv[2];
if (!csvPath || !fs.existsSync(csvPath)) {
  console.error('Usage: node scripts/build-pincode-catalog.js <path-to-pincode.csv>');
  process.exit(1);
}

const dataDir = path.join(__dirname, '..', 'src', 'marketplace', 'locations', 'data');
const states = JSON.parse(fs.readFileSync(path.join(dataDir, 'states.json'), 'utf8'));
const cities = JSON.parse(fs.readFileSync(path.join(dataDir, 'cities.json'), 'utf8'));

function norm(value) {
  return String(value ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function titleCase(value) {
  const minor = new Set(['and', 'of', 'the', 'in']);
  return String(value || '')
    .toLowerCase()
    .replace(/\b[a-z]/g, (ch) => ch.toUpperCase())
    .split(' ')
    .map((word, i) => (i > 0 && minor.has(word.toLowerCase()) ? word.toLowerCase() : word))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function csvRows(text) {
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
    if (ch === '"') {
      quoted = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      field = '';
      if (row.some((cell) => cell.length > 0)) rows.push(row);
      row = [];
    } else if (ch !== '\r') {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    if (row.some((cell) => cell.length > 0)) rows.push(row);
  }
  return rows;
}

const stateByNorm = new Map();
for (const state of states) {
  stateByNorm.set(norm(state.name), state);
  stateByNorm.set(norm(state.code), state);
  for (const alias of state.aliases || []) stateByNorm.set(norm(alias), state);
}
stateByNorm.set('orissa', stateByNorm.get('odisha'));
stateByNorm.set('pondicherry', stateByNorm.get('puducherry'));
stateByNorm.set('uttaranchal', stateByNorm.get('uttarakhand'));
stateByNorm.set('nct of delhi', stateByNorm.get('delhi'));
stateByNorm.set('jammu and kashmir', stateByNorm.get('jammu and kashmir'));
stateByNorm.set('dadra and nagar haveli and daman and diu', stateByNorm.get('dadra and nagar haveli and daman and diu'));
stateByNorm.set('the dadra and nagar haveli and daman and diu', stateByNorm.get('dadra and nagar haveli and daman and diu'));
stateByNorm.set('tamilnadu', stateByNorm.get('tamil nadu'));
stateByNorm.set('chattisgarh', stateByNorm.get('chhattisgarh'));
stateByNorm.set('jammu kashmir', stateByNorm.get('jammu and kashmir'));
const stateByCode = new Map(states.map((state) => [state.code, state]));

function fallbackStateFromPin(pin, officeName) {
  if (/pondicherry/i.test(String(officeName || '')) && pin.startsWith('605')) return stateByNorm.get('puducherry');
  const p3 = Number(pin.slice(0, 3));
  if (p3 >= 600 && p3 <= 643) return stateByNorm.get('tamil nadu');
  if (p3 === 794 || p3 === 793) return stateByNorm.get('meghalaya');
  if (p3 === 795) return stateByNorm.get('manipur');
  if (p3 === 796) return stateByNorm.get('mizoram');
  if (p3 === 797 || p3 === 798) return stateByNorm.get('nagaland');
  if (p3 === 799) return stateByNorm.get('tripura');
  if (p3 === 791 || p3 === 792) return stateByNorm.get('arunachal pradesh');
  return undefined;
}
stateByNorm.set('daman and diu', stateByNorm.get('dadra and nagar haveli and daman and diu'));
stateByNorm.set('dadra and nagar haveli', stateByNorm.get('dadra and nagar haveli and daman and diu'));

const citiesByState = new Map();
for (const city of cities) {
  if (!citiesByState.has(city.stateCode)) citiesByState.set(city.stateCode, []);
  citiesByState.get(city.stateCode).push({
    ...city,
    _names: [city.name, city.id, ...(city.aliases || [])]
      .map(norm)
      .filter(Boolean)
      .sort((a, b) => b.length - a.length),
  });
}
const TIER_RANK = { metro: 0, tier1: 1, tier2: 2, tier3: 3 };

function matchCity(stateCode, districtRaw, places = [], capital = '') {
  const validDistrict = norm(districtRaw) && norm(districtRaw) !== 'na' ? districtRaw : '';
  const candidates = [validDistrict, ...places.slice(0, 8)]
    .map((value) =>
      norm(String(value || '').replace(/\([^)]*\)/g, ' '))
        .replace(/\b(urban|rural|north|south|east|west|central|suburban|city)\b/g, ' ')
        .replace(/\s+/g, ' ')
        .trim(),
    )
    .filter(Boolean);
  const pool = citiesByState.get(stateCode) || [];
  let best = null;
  let bestScore = Infinity;
  for (const city of pool) {
    for (const name of city._names) {
      if (!name) continue;
      for (let i = 0; i < candidates.length; i += 1) {
        const simplified = candidates[i];
        let score = Infinity;
        if (simplified === name) score = i === 0 ? 0 : 0.5;
        else if (simplified.startsWith(`${name} `) || simplified.endsWith(` ${name}`)) score = 1 + i * 0.1;
        else if (` ${simplified} `.includes(` ${name} `) && name.length >= 4) score = 2 + i * 0.1;
        if (
          score < bestScore ||
          (score === bestScore && best && (TIER_RANK[city.tier] ?? 9) < (TIER_RANK[best.tier] ?? 9))
        ) {
          best = city;
          bestScore = score;
        }
      }
    }
  }
  if (best) return { city: best.name, cityId: best.id, tier: best.tier, matched: true };
  const fallbackSource = validDistrict || capital || '';
  const fallback = titleCase(String(fallbackSource || '').replace(/\([^)]*\)/g, ' ').trim());
  return { city: fallback || 'Unknown', cityId: null, tier: 'tier3', matched: false };
}

function cleanOfficeName(value) {
  return titleCase(
    String(value || '')
      .replace(/\s+(B\.?O\.?|S\.?O\.?|H\.?O\.?|G\.?P\.?O\.?)$/i, '')
      .replace(/\b(B\.?O\.?|S\.?O\.?|H\.?O\.?|G\.?P\.?O\.?)$/i, '')
      .replace(/\s+/g, ' ')
      .trim(),
  );
}

const text = fs.readFileSync(csvPath, 'utf8');
const rows = csvRows(text);
const header = rows.shift().map((cell) => cell.trim());
const col = Object.fromEntries(header.map((name, index) => [name, index]));

const byPin = new Map();
const unmatchedStates = new Set();
for (const row of rows) {
  const pin = String(row[col.pincode] || '').trim();
  if (!/^\d{6}$/.test(pin)) continue;
  const stateRaw = String(row[col.statename] || '').trim();
  const districtRaw = String(row[col.district] || '').trim();
  const office = String(row[col.officename] || '').trim();
  const officeType = String(row[col.officetype] || '').trim().toUpperCase();
  const delivery = String(row[col.delivery] || '').trim().toLowerCase() === 'delivery';
  let stateMeta = stateByNorm.get(norm(stateRaw));
  if (!stateMeta) {
    const circleRaw = String(row[col.circlename] || '').replace(/\s+Circle$/i, '').trim();
    stateMeta = stateByNorm.get(norm(circleRaw));
  }
  if (!stateMeta) stateMeta = fallbackStateFromPin(pin, office);
  if (!stateMeta) unmatchedStates.add(stateRaw);
  const record = byPin.get(pin) || {
    pincode: pin,
    stateRaw,
    stateCode: stateMeta?.code || '',
    state: stateMeta?.name || titleCase(stateRaw),
    districtCounts: new Map(),
    offices: new Map(),
    officeTypes: new Set(),
    anyDelivery: false,
  };
  if (districtRaw) record.districtCounts.set(districtRaw, (record.districtCounts.get(districtRaw) || 0) + 1);
  if (office) {
    const cleaned = cleanOfficeName(office);
    if (cleaned) record.offices.set(cleaned, (record.offices.get(cleaned) || 0) + 1);
  }
  if (officeType) record.officeTypes.add(officeType);
  if (delivery) record.anyDelivery = true;
  byPin.set(pin, record);
}

if (unmatchedStates.size > 0) {
  console.warn(`Unmatched states: ${[...unmatchedStates].join(' | ')}`);
}

const pincodes = {};
const typeCounts = { urban: 0, 'semi-urban': 0, rural: 0 };
for (const pin of [...byPin.keys()].sort()) {
  const record = byPin.get(pin);
  const districtsSorted = [...record.districtCounts.entries()]
    .filter(([name]) => {
      const n = norm(name);
      return n && n !== 'na';
    })
    .sort((a, b) => b[1] - a[1]);
  const districtRaw = districtsSorted[0]?.[0] || '';
  const placeNames = [...record.offices.keys()];
  const stateCapital = stateByCode.get(record.stateCode)?.capital || '';
  const cityMatch = matchCity(record.stateCode, districtRaw, placeNames, stateCapital);
  const districtDisplay = titleCase(districtRaw) || titleCase(stateCapital) || 'Unknown';
  const types = [...record.officeTypes];
  const hasHeadOffice = types.includes('HO');
  const tierRank = TIER_RANK[cityMatch.tier] ?? 9;
  const areaType = hasHeadOffice || (cityMatch.matched && tierRank <= 2)
    ? 'urban'
    : cityMatch.matched
      ? 'semi-urban'
      : 'rural';
  typeCounts[areaType] += 1;
  pincodes[pin] = {
    pincode: pin,
    state: record.state,
    stateCode: record.stateCode,
    district: districtDisplay,
    districts: districtsSorted.length ? districtsSorted.map(([name]) => titleCase(name)) : [districtDisplay],
    city: cityMatch.city,
    cityId: cityMatch.cityId,
    areaType,
    places: [...record.offices.keys()].slice(0, 24),
    officeTypes: types,
    delivery: record.anyDelivery,
  };
}

const output = {
  source: 'India Post all-India PIN directory (ghousekw/india-pincodes, CC0 public-domain compilation)',
  generatedAt: new Date().toISOString(),
  count: Object.keys(pincodes).length,
  areaTypeCounts: typeCounts,
  pincodes,
};
const outPath = path.join(dataDir, 'pincodes.json');
const json = JSON.stringify(output);
fs.writeFileSync(outPath, json);
const size = fs.statSync(outPath).size;
console.log(
  `Wrote ${Object.keys(pincodes).length} pincodes (${(size / 1024 / 1024).toFixed(2)} MB) -> ${outPath}`,
);
console.log(`Area types: urban=${typeCounts.urban} semi-urban=${typeCounts['semi-urban']} rural=${typeCounts.rural}`);
if (unmatchedStates.size > 0) process.exitCode = 2;
