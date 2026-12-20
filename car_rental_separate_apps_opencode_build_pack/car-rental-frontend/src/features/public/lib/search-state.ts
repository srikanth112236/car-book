import type { MarketplaceFilters, SearchMode } from '../types/marketplace';
import {
  normalizeSpecFiltersForClass,
  parseSpecFiltersParam,
  serializeSpecFilters,
  type SpecFilterMap,
} from './asset-filters';
import { DEFAULT_PRICE_UNIT, parsePriceUnit, type PriceUnit } from './price-estimate';
import { resolveSearchWindow } from './booking-window';

/**
 * Single source of truth for marketplace search state (Phase 0).
 *
 * Every browse surface reads and writes this model; the URL is the canonical
 * serialisation. Legacy filter keys (`filters.from`, `filters.minPrice`, ...)
 * are derived from the state so existing consumers stay untouched.
 */
export type MarketplaceSearchMode = SearchMode;

export type RentalDuration = 'any' | 'hourly' | 'daily' | 'weekly' | 'monthly';

/** Parcel categories shared with the delivery serviceability API (D6/chunk 2.2). */
export const DELIVERY_ITEM_TYPES = [
  'documents',
  'small_parcel',
  'medium_parcel',
  'large_parcel',
  'food_safe',
  'fragile',
  'cold_chain',
  'other',
] as const;
export type DeliveryItemType = (typeof DELIVERY_ITEM_TYPES)[number];

/** D2: hyperlocal delivery radius cap is 40 km road distance. */
export const DELIVERY_MAX_RADIUS_KM = 40;

export interface MarketplaceSearchFlags {
  oneWay?: boolean;
  instantBook?: boolean;
  withDriver?: boolean;
  /** Derived convenience: true when the user picked self-drive (withDriver === false). */
  selfDrive?: boolean;
  /** Local delivery (mode=delivery): same-day slot preference. */
  sameDay?: boolean;
  /** Local delivery: loading/helper needed at pickup or drop. */
  loadingHelp?: boolean;
  /** Price toggle (Chunk 1.5): show/filter all-in estimate incl. GST + fuel + driver bata. */
  allIn?: boolean;
  /** Trust/readiness filters (Chunk 1.7). */
  rcVerified?: boolean;
  zeroDeposit?: boolean;
  freeCancellation?: boolean;
  liveGps?: boolean;
}

export interface MarketplaceSearchPrice {
  min?: number;
  max?: number;
}

export interface MarketplaceSearchState {
  mode: MarketplaceSearchMode;
  q?: string;
  city?: string;
  /** Local area / locality inside a city. */
  area?: string;
  /** State / union territory from the location catalog. */
  state?: string;
  /** Country from the location catalog. */
  country?: string;
  /** 6-digit India PIN code from the pincode directory. */
  pincode?: string;
  /** Trip origin place (one-way / round-trip modes). */
  from?: string;
  /** Trip destination place (one-way / round-trip modes). */
  to?: string;
  /** Rental start date, YYYY-MM-DD. */
  fromDate?: string;
  /** Rental end date, YYYY-MM-DD. */
  toDate?: string;
  /** Pickup time for hourly rentals / timestamp picker, HH:mm. */
  fromTime?: string;
  /** Return time for timestamp picker, HH:mm (Chunk 1.6). */
  toTime?: string;
  passengers?: number;
  assetClass?: string;
  duration?: RentalDuration;
  price?: MarketplaceSearchPrice;
  flags?: MarketplaceSearchFlags;
  sellerType?: string;
  sort?: string;
  seats?: number;
  fuel?: string;
  transmission?: string;

  // ---- Local delivery <=40 km (Chunk 1.2 unified search contract) ----------
  /** Search geo origin (lat/lng pair, valid together). */
  lat?: number;
  lng?: number;
  /** Delivery search radius in km (1..40, D2). */
  radiusKm?: number;
  /** Parcel weight in kg (0.01..2000). */
  weightKg?: number;
  /** Parcel volume in cubic metres (0..100). */
  volumeCbm?: number;
  /** 6-digit pickup / drop India PINs. */
  pickupPincode?: string;
  dropPincode?: string;
  /** Parcel category. */
  itemType?: DeliveryItemType;
  /** Declared parcel value in INR (0..1000000, D8 disclosure). */
  declaredValue?: number;

  // ---- Schema-driven per-asset-class filters (Chunk 1.4) ------------------
  /** Validated spec filters for the selected assetClass, e.g. { seats: '5', ac: 'true' }. */
  specs?: SpecFilterMap;
  /** Price display/filter unit (Chunk 1.5); 'day' is the default and omitted from URLs. */
  priceUnit?: PriceUnit;
}

export type MarketplaceSearchPatch = Partial<MarketplaceSearchState>;

export const SEARCH_MODES: MarketplaceSearchMode[] = ['vehicle', 'place', 'oneway', 'roundtrip', 'delivery'];
export const RENTAL_DURATIONS: RentalDuration[] = ['any', 'hourly', 'daily', 'weekly', 'monthly'];

/** All URL parameters owned by the search state, in canonical write order. */
export const SEARCH_URL_KEYS = [
  'mode',
  'q',
  'city',
  'area',
  'state',
  'country',
  'pincode',
  'from',
  'to',
  'fromDate',
  'toDate',
  'fromTime',
  'toTime',
  'passengers',
  'assetClass',
  'duration',
  'minPrice',
  'maxPrice',
  'oneWay',
  'instantBook',
  'rcVerified',
  'zeroDeposit',
  'freeCancellation',
  'liveGps',
  'withDriver',
  'sellerType',
  'sort',
  'seats',
  'fuel',
  'transmission',
  'lat',
  'lng',
  'radiusKm',
  'weightKg',
  'volumeCbm',
  'pickupPincode',
  'dropPincode',
  'itemType',
  'sameDay',
  'loadingHelp',
  'declaredValue',
  'specs',
  'priceUnit',
  'allIn',
] as const;

const DATE_LIKE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_LIKE = /^([01]\d|2[0-3]):[0-5]\d$/;
const PIN_LIKE = /^[1-9][0-9]{5}$/;
const DELIVERY_ITEM_TYPE_SET = new Set<string>(DELIVERY_ITEM_TYPES);

function cleanString(value: string | null | undefined): string | undefined {
  const trimmed = String(value ?? '').trim();
  return trimmed ? trimmed : undefined;
}

function cleanInt(value: string | null | undefined, min = 0): number | undefined {
  const raw = cleanString(value);
  if (!raw) return undefined;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < min) return undefined;
  return Math.trunc(n);
}

function cleanNumber(value: string | null | undefined, min: number, max: number): number | undefined {
  const raw = cleanString(value);
  if (!raw) return undefined;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < min || n > max) return undefined;
  return n;
}

function cleanPin(value: string | null | undefined): string | undefined {
  const raw = cleanString(value);
  return raw && PIN_LIKE.test(raw) ? raw : undefined;
}

function cleanItemType(value: string | null | undefined): DeliveryItemType | undefined {
  const raw = cleanString(value);
  return raw && DELIVERY_ITEM_TYPE_SET.has(raw) ? (raw as DeliveryItemType) : undefined;
}

function truthyParam(value: string | null | undefined): boolean {
  return value === '1' || value === 'true';
}

function cleanMode(value: string | null | undefined, fallback: MarketplaceSearchMode): MarketplaceSearchMode {
  return value && (SEARCH_MODES as string[]).includes(value) ? (value as MarketplaceSearchMode) : fallback;
}

function cleanDuration(value: string | null | undefined): RentalDuration | undefined {
  return value && value !== 'any' && (RENTAL_DURATIONS as string[]).includes(value)
    ? (value as RentalDuration)
    : undefined;
}

/** Parse the URL into the canonical search state. Tolerates legacy date params. */
export function parseSearchState(
  params: URLSearchParams,
  initialMode: MarketplaceSearchMode = 'vehicle',
): MarketplaceSearchState {
  const mode = cleanMode(params.get('mode'), initialMode);

  let from = cleanString(params.get('from'));
  let to = cleanString(params.get('to'));
  let fromDate = cleanString(params.get('fromDate'));
  let toDate = cleanString(params.get('toDate'));
  // Legacy shareable links stored the rental dates in ?from=&to=.
  if (!fromDate && from && DATE_LIKE.test(from)) {
    fromDate = from;
    from = undefined;
  }
  if (!toDate && to && DATE_LIKE.test(to)) {
    toDate = to;
    to = undefined;
  }

  const min = cleanInt(params.get('minPrice'));
  const max = cleanInt(params.get('maxPrice'));
  const price = min !== undefined || max !== undefined ? { min, max } : undefined;

  const flags: MarketplaceSearchFlags = {};
  const oneWay = params.get('oneWay');
  if (oneWay === '1' || oneWay === 'true') flags.oneWay = true;
  const instantBook = params.get('instantBook');
  if (instantBook === '1' || instantBook === 'true') flags.instantBook = true;
  const withDriver = params.get('withDriver');
  if (withDriver === '1' || withDriver === 'true') flags.withDriver = true;
  else if (withDriver === '0' || withDriver === 'false') flags.withDriver = false;
  if (flags.withDriver === false) flags.selfDrive = true;
  if (truthyParam(params.get('sameDay'))) flags.sameDay = true;
  if (truthyParam(params.get('loadingHelp'))) flags.loadingHelp = true;
  if (truthyParam(params.get('allIn'))) flags.allIn = true;
  // Trust/readiness flags (Chunk 1.7); invalid values fail closed.
  if (truthyParam(params.get('rcVerified'))) flags.rcVerified = true;
  if (truthyParam(params.get('zeroDeposit'))) flags.zeroDeposit = true;
  if (truthyParam(params.get('freeCancellation'))) flags.freeCancellation = true;
  if (truthyParam(params.get('liveGps'))) flags.liveGps = true;

  const fromTimeRaw = cleanString(params.get('fromTime'));
  const fromTime = fromTimeRaw && TIME_LIKE.test(fromTimeRaw) ? fromTimeRaw : undefined;
  const toTimeRaw = cleanString(params.get('toTime'));
  const toTime = toTimeRaw && TIME_LIKE.test(toTimeRaw) ? toTimeRaw : undefined;
  const passengers = cleanInt(params.get('passengers'), 1);

  const state: MarketplaceSearchState = { mode };
  const q = cleanString(params.get('q'));
  const city = cleanString(params.get('city'));
  const area = cleanString(params.get('area'));
  const stateName = cleanString(params.get('state'));
  const country = cleanString(params.get('country'));
  const pincodeRaw = cleanString(params.get('pincode'));
  const pincode = pincodeRaw && /^\d{1,6}$/.test(pincodeRaw) ? pincodeRaw : undefined;
  const assetClass = cleanString(params.get('assetClass'));
  const duration = cleanDuration(params.get('duration'));
  const sellerType = cleanString(params.get('sellerType'));
  const sort = cleanString(params.get('sort'));
  const seats = cleanInt(params.get('seats'), 1);
  const fuel = cleanString(params.get('fuel'));
  const transmission = cleanString(params.get('transmission'));

  // Local delivery search fields (validated independently; invalid values fail closed).
  const lat = cleanNumber(params.get('lat'), -90, 90);
  const lng = cleanNumber(params.get('lng'), -180, 180);
  const radiusKm = cleanNumber(params.get('radiusKm'), 1, DELIVERY_MAX_RADIUS_KM);
  const weightKg = cleanNumber(params.get('weightKg'), 0.01, 2000);
  const volumeCbm = cleanNumber(params.get('volumeCbm'), 0.001, 100);
  const pickupPincode = cleanPin(params.get('pickupPincode'));
  const dropPincode = cleanPin(params.get('dropPincode'));
  const itemType = cleanItemType(params.get('itemType'));
  const declaredValue = cleanNumber(params.get('declaredValue'), 0, 1000000);
  // Class-specific specs filters exist only together with a known assetClass.
  const specs = parseSpecFiltersParam(assetClass, cleanString(params.get('specs')));
  const parsedPriceUnit = parsePriceUnit(params.get('priceUnit'));
  const priceUnit = parsedPriceUnit && parsedPriceUnit !== DEFAULT_PRICE_UNIT ? parsedPriceUnit : undefined;

  if (q) state.q = q;
  if (city) state.city = city;
  if (area) state.area = area;
  if (stateName) state.state = stateName;
  if (country) state.country = country;
  if (pincode) state.pincode = pincode;
  if (from) state.from = from;
  if (to) state.to = to;
  if (fromDate) state.fromDate = fromDate;
  if (toDate) state.toDate = toDate;
  if (fromTime) state.fromTime = fromTime;
  if (toTime) state.toTime = toTime;
  if (passengers !== undefined) state.passengers = passengers;
  if (assetClass) state.assetClass = assetClass;
  if (duration) state.duration = duration;
  if (price) state.price = price;
  if (Object.keys(flags).length > 0) state.flags = flags;
  if (sellerType) state.sellerType = sellerType;
  if (sort) state.sort = sort;
  if (seats !== undefined) state.seats = seats;
  if (fuel) state.fuel = fuel;
  if (transmission) state.transmission = transmission;
  // lat/lng only form a valid origin together.
  if (lat !== undefined && lng !== undefined) {
    state.lat = lat;
    state.lng = lng;
  }
  if (radiusKm !== undefined) state.radiusKm = radiusKm;
  if (weightKg !== undefined) state.weightKg = weightKg;
  if (volumeCbm !== undefined) state.volumeCbm = volumeCbm;
  if (pickupPincode) state.pickupPincode = pickupPincode;
  if (dropPincode) state.dropPincode = dropPincode;
  if (itemType) state.itemType = itemType;
  if (declaredValue !== undefined) state.declaredValue = declaredValue;
  if (specs) state.specs = specs;
  if (priceUnit) state.priceUnit = priceUnit;
  return state;
}

/**
 * Serialise the canonical state to URL params, preserving unrelated params
 * (e.g. `compare`) that callers pass in `preserve`.
 */
export function serializeSearchState(
  state: MarketplaceSearchState,
  preserve?: URLSearchParams,
): URLSearchParams {
  const next = new URLSearchParams(preserve ? preserve.toString() : '');
  for (const key of SEARCH_URL_KEYS) next.delete(key);

  next.set('mode', state.mode);
  if (state.q) next.set('q', state.q);
  if (state.city) next.set('city', state.city);
  if (state.area) next.set('area', state.area);
  if (state.state) next.set('state', state.state);
  if (state.country) next.set('country', state.country);
  if (state.pincode) next.set('pincode', state.pincode);
  if (state.from) next.set('from', state.from);
  if (state.to) next.set('to', state.to);
  if (state.fromDate) next.set('fromDate', state.fromDate);
  if (state.toDate) next.set('toDate', state.toDate);
  if (state.fromTime) next.set('fromTime', state.fromTime);
  if (state.toTime) next.set('toTime', state.toTime);
  if (state.passengers !== undefined && state.passengers > 0) next.set('passengers', String(state.passengers));
  if (state.assetClass) next.set('assetClass', state.assetClass);
  if (state.duration && state.duration !== 'any') next.set('duration', state.duration);
  if (state.price?.min !== undefined) next.set('minPrice', String(state.price.min));
  if (state.price?.max !== undefined) next.set('maxPrice', String(state.price.max));
  if (state.flags?.oneWay) next.set('oneWay', '1');
  if (state.flags?.instantBook) next.set('instantBook', '1');
  if (state.flags?.rcVerified) next.set('rcVerified', '1');
  if (state.flags?.zeroDeposit) next.set('zeroDeposit', '1');
  if (state.flags?.freeCancellation) next.set('freeCancellation', '1');
  if (state.flags?.liveGps) next.set('liveGps', '1');
  if (state.flags?.withDriver === true) next.set('withDriver', '1');
  else if (state.flags?.withDriver === false) next.set('withDriver', '0');
  if (state.sellerType) next.set('sellerType', state.sellerType);
  if (state.sort) next.set('sort', state.sort);
  if (state.seats !== undefined && state.seats > 0) next.set('seats', String(state.seats));
  if (state.fuel) next.set('fuel', state.fuel);
  if (state.transmission) next.set('transmission', state.transmission);
  if (state.flags?.sameDay) next.set('sameDay', '1');
  if (state.flags?.loadingHelp) next.set('loadingHelp', '1');
  if (state.flags?.allIn) next.set('allIn', '1');
  if (state.lat !== undefined && state.lng !== undefined) {
    next.set('lat', String(state.lat));
    next.set('lng', String(state.lng));
  }
  if (state.radiusKm !== undefined) next.set('radiusKm', String(state.radiusKm));
  if (state.weightKg !== undefined) next.set('weightKg', String(state.weightKg));
  if (state.volumeCbm !== undefined) next.set('volumeCbm', String(state.volumeCbm));
  if (state.pickupPincode) next.set('pickupPincode', state.pickupPincode);
  if (state.dropPincode) next.set('dropPincode', state.dropPincode);
  if (state.itemType) next.set('itemType', state.itemType);
  if (state.declaredValue !== undefined) next.set('declaredValue', String(state.declaredValue));
  const specsParam = serializeSpecFilters(state.assetClass, state.specs);
  if (specsParam) next.set('specs', specsParam);
  if (state.priceUnit && state.priceUnit !== DEFAULT_PRICE_UNIT) next.set('priceUnit', state.priceUnit);
  return next;
}

/** Query string with literal commas so `?compare=id1,id2` stays readable. */
export function searchStateToQuery(state: MarketplaceSearchState, preserve?: URLSearchParams): string {
  const qs = serializeSearchState(state, preserve).toString().replace(/%2C/gi, ',');
  return qs ? `?${qs}` : '';
}

/** Drop undefined keys and empty nested objects so state stays canonical. */
export function normalizeSearchState(state: MarketplaceSearchState): MarketplaceSearchState {
  const out: MarketplaceSearchState = { mode: cleanMode(state.mode, 'vehicle') };
  if (state.q) out.q = state.q;
  if (state.city) out.city = state.city;
  if (state.area) out.area = state.area;
  if (state.state) out.state = state.state;
  if (state.country) out.country = state.country;
  if (state.pincode && /^\d{1,6}$/.test(state.pincode)) out.pincode = state.pincode;
  if (state.from) out.from = state.from;
  if (state.to) out.to = state.to;
  if (state.fromDate) out.fromDate = state.fromDate;
  if (state.toDate) out.toDate = state.toDate;
  if (state.fromTime) out.fromTime = state.fromTime;
  if (state.toTime) out.toTime = state.toTime;
  if (state.passengers !== undefined && state.passengers > 0) out.passengers = Math.trunc(state.passengers);
  if (state.assetClass) out.assetClass = state.assetClass;
  if (state.duration && state.duration !== 'any') out.duration = state.duration;
  const min = state.price?.min;
  const max = state.price?.max;
  if (min !== undefined || max !== undefined) {
    out.price = { ...(min !== undefined ? { min } : {}), ...(max !== undefined ? { max } : {}) };
  }
  const flags: MarketplaceSearchFlags = {};
  if (state.flags?.oneWay) flags.oneWay = true;
  if (state.flags?.instantBook) flags.instantBook = true;
  if (state.flags?.rcVerified) flags.rcVerified = true;
  if (state.flags?.zeroDeposit) flags.zeroDeposit = true;
  if (state.flags?.freeCancellation) flags.freeCancellation = true;
  if (state.flags?.liveGps) flags.liveGps = true;
  if (state.flags?.withDriver === true || state.flags?.withDriver === false) flags.withDriver = state.flags.withDriver;
  if (flags.withDriver === false) flags.selfDrive = true;
  if (state.flags?.sameDay) flags.sameDay = true;
  if (state.flags?.loadingHelp) flags.loadingHelp = true;
  if (state.flags?.allIn) flags.allIn = true;
  if (Object.keys(flags).length > 0) out.flags = flags;
  if (state.sellerType) out.sellerType = state.sellerType;
  if (state.sort) out.sort = state.sort;
  if (state.seats !== undefined && state.seats > 0) out.seats = Math.trunc(state.seats);
  if (state.fuel) out.fuel = state.fuel;
  if (state.transmission) out.transmission = state.transmission;
  const lat = state.lat !== undefined && Number.isFinite(state.lat) && state.lat >= -90 && state.lat <= 90 ? state.lat : undefined;
  const lng = state.lng !== undefined && Number.isFinite(state.lng) && state.lng >= -180 && state.lng <= 180 ? state.lng : undefined;
  if (lat !== undefined && lng !== undefined) {
    out.lat = lat;
    out.lng = lng;
  }
  if (state.radiusKm !== undefined && Number.isFinite(state.radiusKm) && state.radiusKm >= 1 && state.radiusKm <= DELIVERY_MAX_RADIUS_KM) out.radiusKm = state.radiusKm;
  if (state.weightKg !== undefined && Number.isFinite(state.weightKg) && state.weightKg >= 0.01 && state.weightKg <= 2000) out.weightKg = state.weightKg;
  if (state.volumeCbm !== undefined && Number.isFinite(state.volumeCbm) && state.volumeCbm >= 0.001 && state.volumeCbm <= 100) out.volumeCbm = state.volumeCbm;
  if (state.pickupPincode && PIN_LIKE.test(state.pickupPincode)) out.pickupPincode = state.pickupPincode;
  if (state.dropPincode && PIN_LIKE.test(state.dropPincode)) out.dropPincode = state.dropPincode;
  if (state.itemType && DELIVERY_ITEM_TYPE_SET.has(state.itemType)) out.itemType = state.itemType;
  if (state.declaredValue !== undefined && Number.isFinite(state.declaredValue) && state.declaredValue >= 0 && state.declaredValue <= 1000000) out.declaredValue = state.declaredValue;
  // Changing assetClass strips filters that do not belong to the new class.
  const specs = normalizeSpecFiltersForClass(out.assetClass, state.specs);
  if (specs) out.specs = specs;
  const unit = parsePriceUnit(state.priceUnit);
  if (unit && unit !== DEFAULT_PRICE_UNIT) out.priceUnit = unit;
  return out;
}

/** Merge a partial patch into the current state (nested price/flags replace whole). */
export function mergeSearchState(
  state: MarketplaceSearchState,
  patch: MarketplaceSearchPatch,
): MarketplaceSearchState {
  const merged: MarketplaceSearchState = { ...state, ...patch };
  for (const key of Object.keys(patch) as Array<keyof MarketplaceSearchState>) {
    if (patch[key] === undefined) delete (merged as any)[key];
  }
  return normalizeSearchState(merged);
}

/**
 * Legacy filter-key setter semantics used by the existing marketplace UI
 * (`setFilter` / `setMany`): empty strings, `false` (for boolean filters) and
 * `undefined` clear the field.
 */
export function applySearchValues(
  state: MarketplaceSearchState,
  values: Record<string, string | number | boolean | undefined | null>,
): MarketplaceSearchState {
  const next: MarketplaceSearchState = { ...state };
  const cleared = (value: unknown) => value === undefined || value === null || value === '';
  for (const [key, value] of Object.entries(values)) {
    switch (key) {
      case 'q':
        if (cleared(value)) delete next.q;
        else next.q = String(value);
        break;
      case 'city':
      case 'area':
      case 'state':
      case 'country':
      case 'pincode':
      case 'assetClass':
      case 'sellerType':
      case 'sort':
      case 'fuel':
      case 'transmission':
      case 'from':
      case 'to':
      case 'fromDate':
      case 'toDate':
      case 'pickupPincode':
      case 'dropPincode':
      case 'itemType':
        if (cleared(value)) delete (next as any)[key];
        else (next as any)[key] = String(value);
        break;
      case 'fromTime':
      case 'toTime':
      case 'duration':
      case 'passengers':
        if (cleared(value)) delete (next as any)[key];
        else (next as any)[key] = value;
        break;
      case 'priceUnit': {
        const unit = cleared(value) ? undefined : parsePriceUnit(value);
        if (unit && unit !== DEFAULT_PRICE_UNIT) next.priceUnit = unit;
        else delete next.priceUnit;
        break;
      }
      case 'seats':
        if (cleared(value)) delete next.seats;
        else next.seats = Number(value);
        break;
      case 'lat':
      case 'lng':
      case 'radiusKm':
      case 'weightKg':
      case 'volumeCbm':
      case 'declaredValue':
        if (cleared(value)) delete (next as any)[key];
        else (next as any)[key] = Number(value);
        break;
      case 'minPrice':
      case 'maxPrice': {
        const price: MarketplaceSearchPrice = { ...(next.price ?? {}) };
        const field = key === 'minPrice' ? 'min' : 'max';
        if (cleared(value)) delete price[field];
        else price[field] = Number(value);
        if (price.min === undefined && price.max === undefined) delete next.price;
        else next.price = price;
        break;
      }
      case 'oneWay': {
        const flags: MarketplaceSearchFlags = { ...(next.flags ?? {}) };
        if (cleared(value) || value === false || value === 0 || value === '0') delete flags.oneWay;
        else flags.oneWay = true;
        if (Object.keys(flags).length === 0) delete next.flags;
        else next.flags = flags;
        break;
      }
      case 'withDriver': {
        const flags: MarketplaceSearchFlags = { ...(next.flags ?? {}) };
        if (value === undefined || value === null || value === '') delete flags.withDriver;
        else if (value === false || value === 0 || value === '0' || value === 'false') flags.withDriver = false;
        else flags.withDriver = true;
        if (flags.withDriver === false) flags.selfDrive = true;
        else delete flags.selfDrive;
        if (Object.keys(flags).length === 0) delete next.flags;
        else next.flags = flags;
        break;
      }
      case 'instantBook':
      case 'rcVerified':
      case 'zeroDeposit':
      case 'freeCancellation':
      case 'liveGps':
      case 'sameDay':
      case 'loadingHelp':
      case 'allIn': {
        const flags: MarketplaceSearchFlags = { ...(next.flags ?? {}) };
        if (cleared(value) || value === false || value === 0 || value === '0') delete (flags as any)[key];
        else (flags as any)[key] = true;
        if (Object.keys(flags).length === 0) delete next.flags;
        else next.flags = flags;
        break;
      }
      default:
        break;
    }
  }
  return normalizeSearchState(next);
}

/**
 * Derived API filter shape consumed by existing marketplace components.
 * Trip modes map onto origin/destination/passengers/one-way filters:
 *  - one-way trip: pickup at `from`, drop-off allowed at `to`, one-way supply.
 *  - round trip:   pickup at `from` (destination is informational), dates apply.
 *  - passengers:   only filters seat capacity when more than 1 passenger.
 */
export function searchStateToFilters(state: MarketplaceSearchState): MarketplaceFilters {
  const window = resolveSearchWindow(state);
  if (state.mode === 'delivery') {
    // Local delivery search contract: vehicle-catalog-only filters (city/area,
    // origin/destination, passengers, one-way) stay undefined so the same
    // filter object can be persisted as a saved search without leaking modes.
    return {
      mode: 'delivery',
      q: state.q,
      assetClass: state.assetClass,
      sort: state.sort,
      lat: state.lat,
      lng: state.lng,
      radiusKm: state.radiusKm,
      weightKg: state.weightKg,
      volumeCbm: state.volumeCbm,
      pickupPincode: state.pickupPincode,
      dropPincode: state.dropPincode,
      itemType: state.itemType,
      sameDay: state.flags?.sameDay ? '1' : undefined,
      loadingHelp: state.flags?.loadingHelp ? '1' : undefined,
      declaredValue: state.declaredValue,
      from: window.from,
      to: window.to,
      minPrice: state.price?.min,
      maxPrice: state.price?.max,
    };
  }
  const tripMode = state.mode === 'oneway' || state.mode === 'roundtrip';
  const seats = state.seats ?? (state.passengers && state.passengers > 1 ? state.passengers : undefined);
  return {
    q: state.q,
    city: tripMode ? undefined : state.city,
    area: tripMode ? undefined : state.area,
    state: tripMode ? undefined : state.state,
    country: tripMode ? undefined : state.country,
    pincode: tripMode ? undefined : state.pincode,
    origin: tripMode ? state.from : undefined,
    destination: state.mode === 'oneway' ? state.to : undefined,
    passengers: tripMode ? state.passengers : undefined,
    assetClass: state.assetClass,
    from: window.from,
    to: window.to,
    minPrice: state.price?.min,
    maxPrice: state.price?.max,
    sellerType: state.sellerType,
    duration: state.duration,
    sort: state.sort,
    withDriver: state.flags?.withDriver,
    seats,
    fuel: state.fuel,
    transmission: state.transmission,
    oneWay: state.mode === 'oneway' || state.flags?.oneWay ? '1' : undefined,
    instantBook: state.flags?.instantBook ? '1' : undefined,
    rcVerified: state.flags?.rcVerified ? '1' : undefined,
    zeroDeposit: state.flags?.zeroDeposit ? '1' : undefined,
    freeCancellation: state.flags?.freeCancellation ? '1' : undefined,
    liveGps: state.flags?.liveGps ? '1' : undefined,
    lat: state.lat,
    lng: state.lng,
    radiusKm: state.radiusKm,
    specs: serializeSpecFilters(state.assetClass, state.specs),
    priceUnit: state.priceUnit,
    allIn: state.flags?.allIn ? '1' : undefined,
  };
}

/** Count active filters (excludes the free-text query and the mode tab). */
export function countActiveFilters(state: MarketplaceSearchState): number {
  const active = (value: unknown) => value !== undefined && value !== null && value !== '';
  let count = 0;
  if (active(state.city)) count++;
  if (active(state.area)) count++;
  if (active(state.state)) count++;
  if (active(state.country)) count++;
  if (active(state.pincode)) count++;
  if (active(state.from)) count++;
  if (active(state.to)) count++;
  if (active(state.fromDate)) count++;
  if (active(state.toDate)) count++;
  if (active(state.fromTime)) count++;
  if (active(state.toTime)) count++;
  if (state.passengers !== undefined && state.passengers > 0) count++;
  if (active(state.assetClass)) count++;
  if (active(state.duration)) count++;
  if (state.price?.min !== undefined) count++;
  if (state.price?.max !== undefined) count++;
  if (state.flags?.oneWay) count++;
  if (state.flags?.instantBook) count++;
  for (const key of ['rcVerified', 'zeroDeposit', 'freeCancellation', 'liveGps'] as const) {
    if (state.flags?.[key]) count++;
  }
  if (state.flags?.withDriver !== undefined) count++;
  if (active(state.sellerType)) count++;
  if (active(state.sort)) count++;
  if (state.seats !== undefined) count++;
  if (active(state.fuel)) count++;
  if (active(state.transmission)) count++;
  if (state.lat !== undefined && state.lng !== undefined) count++;
  if (state.radiusKm !== undefined) count++;
  if (state.weightKg !== undefined) count++;
  if (state.volumeCbm !== undefined) count++;
  if (active(state.pickupPincode)) count++;
  if (active(state.dropPincode)) count++;
  if (active(state.itemType)) count++;
  if (state.declaredValue !== undefined) count++;
  if (state.flags?.sameDay) count++;
  if (state.flags?.loadingHelp) count++;
  if (state.flags?.allIn) count++;
  if (state.priceUnit && state.priceUnit !== DEFAULT_PRICE_UNIT) count++;
  if (state.specs) count += Object.keys(state.specs).length;
  return count;
}
