# Suggestions Intelligence (Chunk 1.8)

Date: 19 Dec 2026
Status: **Track 1 / Chunk 1.8 complete - alias, typo, regional, post-office & PIN suggestions verified**

Sources of truth:
- Matching primitives: `car-rental-backend/src/marketplace/locations/suggestion-matching.ts`
- Alias/regional/synonym intent: `car-rental-backend/src/marketplace/locations/suggestion-intelligence.ts`
- Location catalog integration: `location-catalog.ts`
- PIN/post-office integration: `pincode-catalog.ts`
- Endpoint orchestration/ranking: `marketplace-catalog.service.ts` (`suggest`)
- Frontend hints/groups: `car-rental-frontend/src/features/public/lib/location-suggestions.ts`
- Tests: `suggestion-intelligence.spec.ts`, `location-suggestions.test.ts`, `e2e/ui-marketplace-suggestions-intelligence.spec.ts`

---

## 1. Alias, synonym and regional-script resolution

`resolveAliasIntent(rawQuery, cities)` resolves a query to a canonical city and its expanded search terms before any DB lookup.

- **English aliases from city JSON** work without hard-coding: `Bangalore -> Bengaluru`, `Bombay -> Mumbai`, `Vizag -> Visakhapatnam`, `Trivandrum -> Thiruvananthapuram`, `Cochin -> Kochi`, `Gurgaon -> Gurugram`, `Madras -> Chennai`, `Calcutta -> Kolkata`, `Poona -> Pune`, `Mysore -> Mysuru`, `Baroda -> Vadodara`, etc. (`cities.json` has 170 cities with aliases.)
- **Supplemental regional-script aliases** (`REGIONAL_CITY_ALIASES`): Hindi + major regional scripts where reliable transliterations exist, e.g. `बेंगलुरु/बेंगलूर/बंगलौर -> Bengaluru`, `मुंबई/मुम्बई/बम्बई -> Mumbai`, `दिल्ली -> New Delhi`, `हैदराबाद -> Hyderabad`, `चेन्नई/சென்னை -> Chennai`, `कोलकाता/কলকাতা -> Kolkata`, `पुणे -> Pune`, `अहमदाबाद/અમદાવાદ -> Ahmedabad`, `जयपुर`, `लखनऊ`, `पटना`, `भोपाल`, `इंदौर`, `सूरत`, `नागपुर`, `कानपुर`, `वाराणसी/बनारस`, `आगरा`, `अमृतसर`, `लुधियाना`, `कोयंबटूर`, `मदुरै`, `कोच्चि`, `गुवाहाटी`, `भुवनेश्वर`, `रायपुर`, `रांची`, `देहरादून`, `शिमला`, `श्रीनगर`, `जम्मू`, `पणजी`, `विशाखापत्तनम/Vizag`, `विजयवाड़ा`, `वारंगल`, `तिरुवनंतपुरम`, `कोझिकोड`, `मैसूर`, `मंगलुरु`, `गुरुग्राम/गुड़गांव/Gurgaon`, `नोएडा`, `चंडीगढ़`, `प्रयागराज/इलाहाबाद`, `कन्याकुमारी`, `पुदुचेरी`, `तिरुचिरापल्ली/Trichy`, `जोधपुर`, `उदयपुर`, `दार्जिलिंग`, `शिलांग`, `इम्फाल`, `आइजोल`, `कोहिमा`, `ईटानगर`, `गंगटोक`, `अगरतला`.
- Matching is exact -> prefix -> includes -> single-edit fuzzy; regional aliases also support prefix queries (`बेंग` -> Bengaluru).
- Alias expansion feeds:
  - live listing `distinct('location.city'/'location.area')` regex (so a query spelled `Bangalore` finds live inventory stored as `Bengaluru`);
  - vehicle/listing search regex;
  - PIN/post-office search terms (`Bangalore` searches `Bengaluru` PINs too);
  - response `didYouMean` (e.g. `bangalre`/`Bangalore` -> `Bengaluru`) plus per-item `matchType`/`matchedAlias`.

## 2. Typo tolerance (single edit, transposition-aware)

- `damerauLevenshtein(a, b, max=1)` uses optimal string alignment (OSA), so transpositions count as one edit (`mubmai -> mumbai`, `bengalru -> bengaluru`, `bangalre -> bangalore`).
- Budget: 1 edit for queries of length >= 3 (`maxTypoDistance`); shorter queries require exact/prefix/includes.
- Applies to:
  - **Cities/localities/outskirts**: `searchLocationCatalog` ranks name/alias/exact first (score 0/0.2), prefix (1/1.2), includes (2/2.2), fuzzy (3.1/3.2); e.g. `gachiboli -> Gachibowli`, `shamshabd -> Shamshabad`, `bangalre -> Bengaluru`. Multi-word names also get token-level fuzzy matching (`truk -> Truck / lorry`).
  - **PIN/post-office search**: exact/alias fields first, then a lazy fuzzy index over unique post-office names + districts (see §3); e.g. `gachiboli -> 500032` (`Post office: Gachibowli`), `banjara hils` -> Banjara Hills PINs.
  - **Categories**: fuzzy + synonym matching against labels/aliases/extras (`truk -> Truck / lorry`, `suv -> Car`, `bike -> Bike / scooter`).
  - **Vehicles**: exact regex stays the fast path; when it returns no rows, a bounded fallback scans the latest 250 live vehicles (title/make/model/registration) with token-level fuzzy matching (`inova -> Innova Crysta`). The fallback is intentionally bounded and documented; move to a dedicated search index when inventory grows.

## 3. PIN / post-office / locality / outskirt grouping

- `searchPincodeCatalog`:
  - digit queries keep exact/prefix PIN ranking (`560001` first);
  - text queries normalise, resolve alias intent, prefilter 19,586 records via precomputed normalised text, then score city/district/state/post-office fields with direct terms weighted above alias-expanded terms (so specific matches like `Cyberabad -> 500081` stay above broad state/city expansions);
  - rows carry `score`, `matchType`, optional `matchNote` (`Post office: Gachibowli`, `Matched: Bangalore`). `places` contains the matched post-office names.
- **Fuzzy index**: `getFuzzyIndex()` is built lazily once. For a one-edit query of length >= 3, a candidate must share either the first two characters or the last three characters of the query, so bucket lookup avoids scanning 131k unique post-office names. Candidate lists also include short keys for edge cases.
- **Frontend grouping** (`buildLiveSuggestionGroups`): Countries, States & UTs, Cities, Pincodes & post offices, Local areas, Outskirts, Vehicles, Categories, Places (legacy flat places de-duplicated). Hints are `aria-hidden` and show alias/typo/post-office context:
  - city alias: `Also "Bangalore" · Karnataka, India`
  - city typo: `Matched "Bombay" · Maharashtra, India`
  - PIN row: `Hyderabad, Telangana · Urban · Post office: Gachibowli`
  - category typo: `Typo match`
  - vehicle typo: `Typo match · car · Hyderabad`
- Selecting any canonical suggestion writes the canonical value into the URL (`city=Bengaluru`, `area=Gachibowli`, `assetClass=truck`, `pincode=560001`) — never the alias/typo string.

## 4. Ranked suggestions + cache

- Each group is ordered by match score (lower is better).
- Endpoint response adds:
  - `ranked`: unified top-15 flat list `{ kind, label, value, score, matchType }` sorted by score, then query-type priority (digits prefer pincode first; text prefers city/state/locality), then label — used by tests/clients needing a cross-group ranking.
  - `didYouMean` when alias/typo resolution differs from the canonical city name.
  - Additive `score`, `matchType`, `matchedAlias` on structured items.
- Legacy `places` flat list is preserved for old clients; short queries (`< 2 chars`) keep the exact legacy shape `{vehicles:[], categories:[], places:[]}`.
- Pincode text search results are cached in-process (max 400 entries) to absorb rapid keystroke repeats; lazy fuzzy index is built once per process.

## 5. Performance evidence

- Verification test `meets the p95 < 200 ms target across alias, typo, PIN and post-office queries` (120 samples across 40 alias/typo/PIN/regional queries, cache-busted via normalising punctuation variants, lazy fuzzy index pre-warmed):
  - **p95 = 44.16 ms**, max = 130.29 ms (well under the **200 ms** target; verified p95 across repeated runs 44.16–57.09 ms).
- One-time lazy fuzzy index build is outside steady-state p95 (first typo request warms it).

## 6. Verification evidence (19 Dec 2026)

| Check | Result |
|---|---|
| Backend `npx jest --runInBand suggestion-intelligence` | **10 tests passed** (primitives/typo/alias, alias intent English+regional+typo, location city/local/outskirt fuzzy, PIN/post-office/regional search, short-query legacy, alias/PIN ranking+didYouMean, category typo/synonym, vehicle typo fallback, p95 benchmark) |
| Backend `npx jest --runInBand marketplace` | **32 suites / 254 tests passed** |
| Backend `npm run build` | exit 0 |
| Frontend `npx vitest run location-suggestions.test.ts` | **4 tests passed** |
| Frontend `npm test` | **36 files / 164 tests passed** |
| Frontend `npx tsc --noEmit` | exit 0 |
| Playwright `e2e/ui-marketplace-suggestions-intelligence.spec.ts` (desktop-chrome, route-mocked API) | **2 passed** — typo/alias/Hindi city suggestions with hints + canonical URL; category/local-area/post-office/PIN grouping and selection |
| `node scripts/quality-gate.mjs static --no-report` | **3/3 gates green** (MarketplacePage unchanged at 2,307 lines ≤ 2,357 guard) |

## 7. Notes / next

- Chunk 1.9 (geo/road-ETA ranking + caching + search p95 benchmark) is next.
- Regional alias map is intentionally curated where reliable transliterations exist; it is not machine-translated. Future expansion can be data-driven from seller/customer search logs.
- Vehicle typo fallback scans at most 250 newest live listings per miss; switch to Atlas Search/Meilisearch when inventory grows (plan §5.4).
