# Marketplace pincode directory data

Date: 18 Dec 2026

## What is loaded

`car-rental-backend/src/marketplace/locations/data/pincodes.json` is generated from the public all-India PIN directory (India Post data compiled by `ghousekw/india-pincodes`, CC0 public-domain compilation).

- **19,586 unique 6-digit PIN codes**
- **36 states / union territories**, 700+ districts
- **159,932 cleaned postal place references** (131,131 unique place names) grouped by PIN code
- Area mix: **5,069 urban**, **1,144 semi-urban**, **13,373 rural** PIN codes
- Every PIN maps to state, state code, district(s), catalog city (when matched), cleaned post-office places, delivery flag and postal area type.

## Area type

`areaType` is a deterministic postal classification used for search facets:

- `urban` — PIN has a Head Office or maps to a metro / tier-1 / tier-2 city in `cities.json`.
- `semi-urban` — PIN maps to a tier-3 catalog city.
- `rural` — PIN does not map to a catalog city and has no Head Office.

This is a marketplace search heuristic derived from postal office data and the city catalog, not an official Census urban/rural notification.

## Regeneration

Source CSV (21 MB, not committed):

```text
https://raw.githubusercontent.com/ghousekw/india-pincodes/master/pincode.csv
```

Run from `car-rental-backend`:

```powershell
node scripts/build-pincode-catalog.js <path-to-pincode.csv>
```

The script rewrites `src/marketplace/locations/data/pincodes.json`; `nest-cli.json` copies the JSON assets into `dist` during `nest build`.

## APIs

- `GET /public/marketplace/pincodes?q=&state=&district=&areaType=urban|semi-urban|rural&limit=&page=`
- `GET /public/marketplace/suggest?q=...` returns `pincodes` alongside countries, states, cities, localities and outskirts.
- `GET /public/marketplace/listings?pincode=500081` filters listings tagged with the PIN or located in the PIN's city/district/post-office places. Unknown PINs return zero results.

Country scope is currently India (INR settlement, India Post PIN data). Other countries' postal-code datasets are not bundled; adding them requires country-specific data sources and address-format validation.
