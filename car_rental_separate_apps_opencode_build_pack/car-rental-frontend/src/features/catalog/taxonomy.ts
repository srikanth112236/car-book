/**
 * Canonical service-catalogue taxonomy (P0) — mirror of
 * `car-rental-backend/src/catalog/taxonomy.ts`.
 *
 * Single source of truth for:
 *  - asset classes  : vehicle classes a tenant operates (car, bus, ...)
 *  - rental models  : what the business sells (selfDrive, wedding, ...)
 *  - booking modes  : how the trip operates (chauffeur, subscription, ...)
 *  - trip types     : the shape of the trip (outstation-oneway, airport-pickup, ...)
 *  - booking types  : legacy wizard tokens (one-way, hourly, ...)
 *
 * P0 keeps emitting the exact legacy wire labels so stored data and existing
 * comparisons keep working; the normalisers are ready for the P1/P3 migration.
 */

export type RateUnit = 'hour' | 'day' | 'week' | 'month' | 'km' | 'trip' | 'ton' | 'lift';

/** Collapse case, separators and punctuation so aliases compare predictably. */
function normKey(value: unknown): string {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[_\-\u2013\u2014/\\|]+/g, ' ')
    .replace(/\s+/g, ' ');
}

/** Public access to the taxonomy comparison key (used by tenant-defined catalogues). */
export function catalogLookupKey(value: unknown): string {
  return normKey(value);
}

function buildLookup<T extends string>(
  entries: ReadonlyArray<{ code: T; aliases?: readonly string[] }>,
): Map<string, T> {
  const map = new Map<string, T>();
  for (const entry of entries) {
    map.set(normKey(entry.code), entry.code);
    for (const alias of entry.aliases ?? []) {
      const key = normKey(alias);
      if (key && !map.has(key)) map.set(key, entry.code);
    }
  }
  return map;
}

// ---------------------------------------------------------------------------
// Asset classes
// ---------------------------------------------------------------------------

export const ASSET_CLASSES = [
  {
    code: 'car', label: 'Car', onboardingLabel: 'Cars & SUVs', hint: 'Hatchbacks, sedans, SUVs, luxury cars', defaultCategory: 'Sedan',
    aliases: ['cars', 'cars & suvs', 'cars and suvs', 'car / suv', 'cab', 'cab / car'],
  },
  {
    code: 'bike', label: 'Bike / scooter', onboardingLabel: 'Bikes & Scooters', hint: 'Motorcycles and scooters', defaultCategory: 'Bike',
    aliases: ['bikes', 'bikes & scooters', 'bike / scooter', 'bike / scooters', 'scooter', 'scooters', 'motorcycle', 'motorcycles'],
  },
  {
    code: 'threeWheeler', label: 'Auto / 3W', onboardingLabel: 'Autos', hint: 'Auto rickshaws and three-wheelers', defaultCategory: 'Auto',
    aliases: ['auto', 'autos', 'three wheeler', 'three wheelers', 'auto rickshaw', 'auto / 3w', '3w'],
  },
  {
    code: 'tempo', label: 'Tempo / traveller', onboardingLabel: 'Tempo & Traveller', hint: 'Passenger vans', defaultCategory: 'Tempo',
    aliases: ['tempo traveller', 'tempo & traveller', 'tempo and traveller', 'tempo / traveller', 'traveller', 'van', 'vans', 'minibus'],
  },
  {
    code: 'bus', label: 'Bus / coach', onboardingLabel: 'Buses & Coaches', hint: 'Staff and tourist buses', defaultCategory: 'Bus',
    aliases: ['buses', 'buses & coaches', 'buses and coaches', 'bus / coach', 'bus & coach', 'coach', 'coaches'],
  },
  {
    code: 'truck', label: 'Truck / lorry', onboardingLabel: 'Trucks', hint: 'Light and heavy commercial vehicles', defaultCategory: 'Truck',
    aliases: ['trucks', 'truck / lorry', 'lorry', 'lorries', 'commercial vehicle', 'commercial vehicles'],
  },
  {
    code: 'trailer', label: 'Trailer', onboardingLabel: 'Trailers', hint: 'Trailer units', defaultCategory: 'Trailer',
    aliases: ['trailers', 'trailer unit', 'trailer units'],
  },
  {
    code: 'jcb', label: 'JCB / excavator', onboardingLabel: 'JCB & Excavators', hint: 'Construction equipment', defaultCategory: 'JCB',
    aliases: ['jcb & excavators', 'jcb & excavator', 'jcb / excavator', 'excavator', 'excavators', 'backhoe'],
  },
  {
    code: 'crane', label: 'Crane', onboardingLabel: 'Cranes', hint: 'Lifting equipment', defaultCategory: 'Crane',
    aliases: ['cranes', 'mobile crane', 'tower crane'],
  },
  {
    code: 'equipment', label: 'Other equipment', onboardingLabel: 'Other Equipment', hint: 'Specialised machinery', defaultCategory: 'Equipment',
    aliases: ['other equipment', 'specialised machinery', 'specialized machinery', 'machinery'],
  },
] as const;

export type AssetClassCode = (typeof ASSET_CLASSES)[number]['code'];
export const ASSET_CLASS_CODES: readonly AssetClassCode[] = ASSET_CLASSES.map((entry) => entry.code);
const ASSET_CLASS_LOOKUP = buildLookup(ASSET_CLASSES);

export function isAssetClass(value: unknown): value is AssetClassCode {
  return typeof value === 'string' && (ASSET_CLASS_CODES as readonly string[]).includes(value);
}

export function normalizeAssetClass(value: unknown): AssetClassCode | undefined {
  return ASSET_CLASS_LOOKUP.get(normKey(value));
}

/** Short label used in the booking wizard ("Car", "Bus / coach", ...). */
export function assetClassLabel(value: unknown): string {
  const code = isAssetClass(value) ? value : normalizeAssetClass(value);
  return ASSET_CLASSES.find((entry) => entry.code === code)?.label || String(value ?? '');
}

/** Longer onboarding label ("Cars & SUVs", "Buses & Coaches", ...). */
export function assetClassOnboardingLabel(value: unknown): string {
  const code = isAssetClass(value) ? value : normalizeAssetClass(value);
  return ASSET_CLASSES.find((entry) => entry.code === code)?.onboardingLabel || String(value ?? '');
}

export function defaultCategoryForAssetClass(value: unknown): string {
  const code = isAssetClass(value) ? value : normalizeAssetClass(value);
  return ASSET_CLASSES.find((entry) => entry.code === code)?.defaultCategory || 'Sedan';
}

/** Onboarding / settings card options: `{ code, label, hint }`. */
export const ASSET_CLASS_OPTIONS = ASSET_CLASSES.map((entry) => ({
  code: entry.code,
  label: entry.onboardingLabel,
  hint: entry.hint,
}));

/** Booking-wizard asset class select options: `{ value, label }`. */
export const ASSET_CLASS_SELECT_OPTIONS = ASSET_CLASSES.map((entry) => ({
  value: entry.code,
  label: entry.label,
}));

// ---------------------------------------------------------------------------
// Booking modes
// ---------------------------------------------------------------------------

export const BOOKING_MODES = [
  { code: 'self-drive', label: 'Self-drive', aliases: ['self drive', 'selfdrive', 'self driven'] },
  { code: 'chauffeur', label: 'Chauffeur-driven', aliases: ['chauffeur driven', 'chauffeur-driven', 'with driver', 'with chauffeur', 'driver', 'driven'] },
  { code: 'subscription', label: 'Subscription', aliases: ['monthly', 'monthly subscription', 'caas', 'car as a service', 'monthly plan'] },
  { code: 'shuttle', label: 'Shuttle / staff route', aliases: ['staff', 'staff shuttle', 'staff route', 'staff transport', 'shuttle service', 'employee transport', 'bus staff'] },
  { code: 'event', label: 'Event', aliases: ['wedding', 'weddings', 'wedding & events', 'wedding and events', 'events', 'functions'] },
  { code: 'tour', label: 'Tour', aliases: ['tour package', 'tour packages', 'tours', 'itinerary', 'travel package'] },
  { code: 'custom', label: 'Custom', aliases: ['other', 'manual', 'manual custom', 'bespoke'] },
] as const;

export type BookingModeCode = (typeof BOOKING_MODES)[number]['code'];
export const BOOKING_MODE_CODES: readonly BookingModeCode[] = BOOKING_MODES.map((entry) => entry.code);
const BOOKING_MODE_LOOKUP = buildLookup(BOOKING_MODES);

export function isBookingMode(value: unknown): value is BookingModeCode {
  return typeof value === 'string' && (BOOKING_MODE_CODES as readonly string[]).includes(value);
}

export function normalizeBookingMode(value: unknown): BookingModeCode | undefined {
  return BOOKING_MODE_LOOKUP.get(normKey(value));
}

// ---------------------------------------------------------------------------
// Rental models
// ---------------------------------------------------------------------------

export const RENTAL_MODELS = [
  {
    code: 'selfDrive', label: 'Self-drive rentals', hint: 'Customers drive themselves', mode: 'self-drive',
    assetClasses: ['car', 'bike'],
    defaultTripTypes: ['local-hourly', 'local-package', 'one-way', 'daily', 'weekly'],
    aliases: ['self drive', 'self-drive', 'self drive rentals', 'self-drive rentals', 'self-drive rental', 'selfdrive rental'],
  },
  {
    code: 'chauffeur', label: 'Chauffeur-driven', hint: 'Rentals with a professional driver', mode: 'chauffeur',
    assetClasses: ['car', 'tempo'],
    defaultTripTypes: ['local-hourly', 'local-package', 'one-way', 'round-trip', 'daily', 'weekly', 'outstation-oneway', 'outstation-roundtrip', 'airport-transfer'],
    aliases: ['chauffeur driven', 'with chauffeur', 'with driver', 'chauffeur-driven', 'chauffeur driven rentals', 'driven rental'],
  },
  {
    code: 'outstation', label: 'Outstation trips', hint: 'One-way and round trips outside the city', mode: 'chauffeur',
    assetClasses: ['car', 'tempo', 'bus'],
    defaultTripTypes: ['outstation-oneway', 'outstation-roundtrip'],
    aliases: ['outstation trips', 'outstation trip', 'outstation rental', 'outstation travel'],
  },
  {
    code: 'airportTransfer', label: 'Airport transfers', hint: 'Pickups and drops with meet & greet', mode: 'chauffeur',
    assetClasses: ['car', 'tempo', 'bus'],
    defaultTripTypes: ['airport-pickup', 'airport-drop', 'airport-transfer'],
    aliases: ['airport transfer', 'airport transfers', 'airport pickup', 'airport drop', 'airport taxi'],
  },
  {
    code: 'monthlySubscription', label: 'Monthly subscription', hint: 'Car-as-a-Service monthly plans', mode: 'subscription',
    assetClasses: ['car', 'bike'],
    defaultTripTypes: ['monthly'],
    aliases: ['subscription', 'monthly subscription', 'monthly subscriptions', 'car subscription', 'car as a service', 'caas'],
  },
  {
    code: 'corporate', label: 'Corporate & employee transport', hint: 'Monthly billing for companies', mode: 'chauffeur',
    assetClasses: ['car', 'tempo', 'bus'],
    defaultTripTypes: ['corporate-daily', 'employee-shuttle', 'monthly-billing', 'monthly'],
    aliases: ['corporate', 'corporate transport', 'corporate & employee transport', 'corporate and employee transport', 'employee transport', 'corporate rental', 'staff transport'],
  },
  {
    code: 'wedding', label: 'Wedding & events', hint: 'Decorated cars and guest transport', mode: 'event',
    assetClasses: ['car', 'tempo', 'bus'],
    defaultTripTypes: ['event'],
    aliases: ['wedding', 'weddings', 'wedding & events', 'wedding and events', 'wedding / event', 'events', 'event'],
  },
  {
    code: 'tourPackage', label: 'Tour packages', hint: 'Multi-day travel itineraries', mode: 'tour',
    assetClasses: ['car', 'tempo', 'bus'],
    defaultTripTypes: ['tour'],
    aliases: ['tour packages', 'tour package', 'tour', 'tours', 'travel package', 'holiday package'],
  },
  {
    code: 'busStaff', label: 'Bus & staff transport', hint: 'Daily staff routes and shuttle services', mode: 'shuttle',
    assetClasses: ['bus', 'tempo'],
    defaultTripTypes: ['staff-route', 'employee-shuttle', 'tour'],
    aliases: ['bus staff', 'bus & staff transport', 'bus and staff transport', 'staff transport', 'staff shuttle', 'shuttle', 'staff bus', 'employee shuttle'],
  },
  {
    code: 'other', label: 'Other services', hint: 'Anything else you offer', mode: 'custom',
    assetClasses: ['car', 'bike', 'threeWheeler', 'tempo', 'bus', 'truck', 'trailer', 'jcb', 'crane', 'equipment'],
    defaultTripTypes: ['custom'],
    aliases: ['other', 'other services', 'custom', 'anything else'],
  },
] as const;

export type RentalModelCode = (typeof RENTAL_MODELS)[number]['code'];
export const RENTAL_MODEL_CODES: readonly RentalModelCode[] = RENTAL_MODELS.map((entry) => entry.code);
const RENTAL_MODEL_LOOKUP = buildLookup(RENTAL_MODELS);

export function isRentalModel(value: unknown): value is RentalModelCode {
  return typeof value === 'string' && (RENTAL_MODEL_CODES as readonly string[]).includes(value);
}

export function normalizeRentalModel(value: unknown): RentalModelCode | undefined {
  return RENTAL_MODEL_LOOKUP.get(normKey(value));
}

export function rentalModelLabel(value: unknown): string {
  const code = isRentalModel(value) ? value : normalizeRentalModel(value);
  return RENTAL_MODELS.find((entry) => entry.code === code)?.label || String(value ?? '');
}

export function modeForRentalModel(value: unknown): BookingModeCode | undefined {
  const code = isRentalModel(value) ? value : normalizeRentalModel(value);
  return RENTAL_MODELS.find((entry) => entry.code === code)?.mode;
}

/** Onboarding / settings card options: `{ code, label, hint }`. */
export const RENTAL_MODEL_OPTIONS = RENTAL_MODELS.map((entry) => ({
  code: entry.code,
  label: entry.label,
  hint: entry.hint,
}));

// ---------------------------------------------------------------------------
// Trip types
// ---------------------------------------------------------------------------

export const TRIP_TYPES = [
  {
    code: 'local-hourly', label: 'Local Rental (Hourly)', shortLabel: 'Local hourly', legacyLabel: 'Local Rental (Hourly)',
    models: ['selfDrive', 'chauffeur', 'corporate'], rateUnits: ['hour', 'day', 'km'],
    aliases: ['local hourly', 'local rental hourly', 'hourly rental', 'hourly'],
  },
  {
    code: 'local-package', label: 'Local Package', shortLabel: 'Local package',
    models: ['selfDrive', 'chauffeur', 'corporate'], rateUnits: ['hour', 'km'],
    aliases: ['local', 'local fixed package', 'local rental package', 'local package rental'],
  },
  {
    code: 'one-way', label: 'One Way', shortLabel: 'One way',
    models: ['selfDrive', 'chauffeur', 'corporate'], rateUnits: ['trip', 'km'],
    aliases: ['oneway', 'drop-off', 'drop off', 'point to point', 'point-to-point', 'point to point drop'],
  },
  {
    code: 'round-trip', label: 'Round Trip', shortLabel: 'Round trip',
    models: ['selfDrive', 'chauffeur', 'corporate'], rateUnits: ['trip', 'km', 'day'],
    aliases: ['roundtrip', 'return trip', 'return journey'],
  },
  {
    code: 'daily', label: 'Daily Rental', shortLabel: 'Daily',
    models: ['selfDrive', 'chauffeur'], rateUnits: ['day', 'km'],
    aliases: ['daily rental', 'per day', 'day rental', 'full day', 'daily', 'outstation daily'],
  },
  {
    code: 'weekly', label: 'Weekly Rental', shortLabel: 'Weekly',
    models: ['selfDrive', 'chauffeur', 'corporate'], rateUnits: ['week', 'day', 'km'],
    aliases: ['weekly rental', 'week rental', 'weekly'],
  },
  {
    code: 'outstation-oneway', label: 'Outstation One Way', shortLabel: 'Outstation one way', legacyLabel: 'Outstation One Way',
    models: ['outstation', 'chauffeur', 'selfDrive'], rateUnits: ['trip', 'km', 'day'],
    aliases: ['outstation one-way', 'outstation drop', 'one way outstation'],
  },
  {
    code: 'outstation-roundtrip', label: 'Outstation Roundtrip', shortLabel: 'Outstation round trip', legacyLabel: 'Outstation Roundtrip',
    models: ['outstation', 'chauffeur', 'selfDrive'], rateUnits: ['day', 'km'],
    aliases: ['outstation round trip', 'outstation round-trip', 'outstation return', 'outstation return trip'],
  },
  {
    code: 'airport-pickup', label: 'Airport Pickup', shortLabel: 'Airport pickup',
    models: ['airportTransfer', 'chauffeur'], rateUnits: ['trip', 'km'],
    aliases: ['airport pick up', 'airport pick-up'],
  },
  {
    code: 'airport-drop', label: 'Airport Drop', shortLabel: 'Airport drop',
    models: ['airportTransfer', 'chauffeur'], rateUnits: ['trip', 'km'],
    aliases: ['airport drop-off', 'airport drop off'],
  },
  {
    code: 'airport-transfer', label: 'Airport Transfer', shortLabel: 'Airport transfer', legacyLabel: 'Airport Transfer',
    models: ['airportTransfer', 'chauffeur'], rateUnits: ['trip', 'hour', 'km'],
    aliases: ['airport transfers', 'airport', 'airport taxi'],
  },
  {
    code: 'monthly', label: 'Monthly Subscription', shortLabel: 'Monthly subscription', legacyLabel: 'Monthly Subscription',
    models: ['monthlySubscription', 'corporate'], rateUnits: ['month'],
    aliases: ['monthly plan', 'monthly rental', 'subscription', 'monthly', 'caas'],
  },
  {
    code: 'corporate-daily', label: 'Corporate Daily', shortLabel: 'Corporate daily',
    models: ['corporate', 'chauffeur'], rateUnits: ['day', 'hour', 'km'],
    aliases: ['corporate', 'corporate rental', 'corporate transport', 'corporate daily'],
  },
  {
    code: 'employee-shuttle', label: 'Employee Shuttle', shortLabel: 'Employee shuttle',
    models: ['corporate', 'busStaff'], rateUnits: ['trip', 'day', 'month'],
    aliases: ['employee transport', 'employee shuttle service'],
  },
  {
    code: 'monthly-billing', label: 'Monthly Billing', shortLabel: 'Monthly billing',
    models: ['corporate'], rateUnits: ['month'],
    aliases: ['corporate monthly', 'monthly invoice', 'monthly billing'],
  },
  {
    code: 'event', label: 'Wedding & Events', shortLabel: 'Wedding & events',
    models: ['wedding'], rateUnits: ['day', 'trip'],
    aliases: ['wedding', 'weddings', 'wedding & events', 'wedding and events', 'wedding & event', 'wedding / event', 'event', 'events'],
  },
  {
    code: 'tour', label: 'Tour Package', shortLabel: 'Tour package',
    models: ['tourPackage', 'busStaff'], rateUnits: ['day', 'km'],
    aliases: ['tour packages', 'tour', 'tours', 'tour-package', 'itinerary'],
  },
  {
    code: 'staff-route', label: 'Staff Route', shortLabel: 'Staff route',
    models: ['busStaff', 'corporate'], rateUnits: ['trip', 'day', 'month'],
    aliases: ['staff shuttle', 'staff transport', 'staff bus', 'bus & staff transport', 'bus and staff transport', 'shuttle'],
  },
  {
    code: 'custom', label: 'Custom', shortLabel: 'Custom',
    models: ['other'], rateUnits: ['hour', 'day', 'trip'],
    aliases: ['manual', 'manual custom', 'other'],
  },
] as const;

export type TripTypeCode = (typeof TRIP_TYPES)[number]['code'];
export const TRIP_TYPE_CODES: readonly TripTypeCode[] = TRIP_TYPES.map((entry) => entry.code);

const TRIP_TYPE_LOOKUP: Map<string, TripTypeCode> = (() => {
  const map = new Map<string, TripTypeCode>();
  for (const entry of TRIP_TYPES) {
    map.set(normKey(entry.code), entry.code);
    const legacy = 'legacyLabel' in entry ? entry.legacyLabel : undefined;
    if (legacy) map.set(normKey(legacy), entry.code);
    for (const alias of entry.aliases) {
      const key = normKey(alias);
      if (key && !map.has(key)) map.set(key, entry.code);
    }
  }
  return map;
})();

export function isTripType(value: unknown): value is TripTypeCode {
  return typeof value === 'string' && (TRIP_TYPE_CODES as readonly string[]).includes(value);
}

export function normalizeTripType(value: unknown): TripTypeCode | undefined {
  const key = normKey(value);
  if (!key) return undefined;
  const direct = TRIP_TYPE_LOOKUP.get(key);
  if (direct) return direct;
  if (key === 'outstation') return 'outstation-roundtrip';
  return undefined;
}

export function tripTypeLabel(value: unknown): string {
  const code = isTripType(value) ? value : normalizeTripType(value);
  return TRIP_TYPES.find((entry) => entry.code === code)?.label || String(value ?? '');
}

/** Exact display/wire label older packages and leads store for a trip type. */
export function legacyTripTypeLabel(value: unknown): string | undefined {
  const code = isTripType(value) ? value : normalizeTripType(value);
  if (!code) return undefined;
  const entry = TRIP_TYPES.find((item) => item.code === code);
  return entry ? ('legacyLabel' in entry ? entry.legacyLabel : entry.label) : undefined;
}

export function tripTypesForRentalModel(value: unknown): readonly TripTypeCode[] {
  const code = isRentalModel(value) ? value : normalizeRentalModel(value);
  const entry = RENTAL_MODELS.find((item) => item.code === code);
  return entry ? entry.defaultTripTypes : [];
}

export function rateUnitsForTripType(value: unknown): readonly RateUnit[] {
  const code = isTripType(value) ? value : normalizeTripType(value);
  const entry = TRIP_TYPES.find((item) => item.code === code);
  return entry ? entry.rateUnits : [];
}

// ---------------------------------------------------------------------------
// Legacy booking-wizard tokens ("bookingType" on Booking / Quote / Lead flow)
// ---------------------------------------------------------------------------

export const BOOKING_TYPES = [
  { code: 'one-way', label: 'One-way', tripType: 'one-way', wizard: true, aliases: ['one way', 'oneway'] },
  { code: 'round-trip', label: 'Round-trip', tripType: 'round-trip', wizard: true, aliases: ['round trip', 'roundtrip'] },
  { code: 'local package', label: 'Local package', tripType: 'local-package', wizard: true, aliases: ['local-package'] },
  { code: 'hourly', label: 'Hourly', tripType: 'local-hourly', wizard: true, aliases: ['local-hourly', 'local hourly'] },
  { code: 'outstation', label: 'Outstation', tripType: 'outstation-roundtrip', wizard: true, aliases: ['outstation roundtrip'] },
  { code: 'airport transfer', label: 'Airport transfer', tripType: 'airport-transfer', wizard: true, aliases: ['airport', 'airport-transfer'] },
  { code: 'manual/custom', label: 'Manual / custom', tripType: 'custom', wizard: true, aliases: ['manual custom', 'manual', 'custom'] },
  { code: 'self-drive', label: 'Self-drive', wizard: false, aliases: ['self drive', 'selfdrive'] },
  { code: 'chauffeur', label: 'Chauffeur', wizard: false, aliases: ['chauffeur driven', 'with driver'] },
  { code: 'relay-chauffeur', label: 'Relay chauffeur', wizard: false, aliases: [] },
] as const;

export type BookingTypeCode = (typeof BOOKING_TYPES)[number]['code'];
export const BOOKING_TYPE_CODES: readonly BookingTypeCode[] = BOOKING_TYPES.map((entry) => entry.code);
const BOOKING_TYPE_LOOKUP = buildLookup(BOOKING_TYPES);

export function isBookingType(value: unknown): value is BookingTypeCode {
  return typeof value === 'string' && (BOOKING_TYPE_CODES as readonly string[]).includes(value);
}

/** Options for the booking wizard's "Booking type" select. */
export const WIZARD_BOOKING_TYPE_OPTIONS = BOOKING_TYPES.filter((entry) => entry.wizard).map((entry) => ({
  value: entry.code,
  label: entry.label,
}));

/**
 * Reproduces the legacy mapping from a lead's `tripType` to the booking wizard's
 * `bookingType` token. Order of checks matters and is intentionally identical
 * to the previous inline logic in `useBookingWizard` and `ExpressBookingModal`.
 */
export function bookingTypeForTripType(
  tripType: unknown,
  opts: { fallbackLocal?: boolean; localCheck?: boolean } = {},
): BookingTypeCode {
  const lower = String(tripType ?? '').toLowerCase();
  if (lower.includes('round')) return 'round-trip';
  if (lower.includes('hour')) return 'hourly';
  if (opts.localCheck !== false && (lower.includes('local') || lower.includes('package'))) return 'local package';
  if (lower.includes('airport')) return 'airport transfer';
  if (lower.includes('outstation')) return 'outstation';
  return opts.fallbackLocal ? 'local package' : 'one-way';
}

export function normalizeBookingType(value: unknown): BookingTypeCode | undefined {
  const key = normKey(value);
  if (!key) return undefined;
  const direct = BOOKING_TYPE_LOOKUP.get(key);
  if (direct) return direct;
  if (normalizeTripType(value)) return bookingTypeForTripType(value);
  return undefined;
}

export function tripTypeForBookingType(value: unknown): TripTypeCode | undefined {
  const code = isBookingType(value) ? value : normalizeBookingType(value);
  const entry = BOOKING_TYPES.find((item) => item.code === code);
  return entry && 'tripType' in entry ? entry.tripType : undefined;
}

// ---------------------------------------------------------------------------
// Built-in offering defaults (mirror of backend `catalog/offering-defaults.ts`)
// ---------------------------------------------------------------------------

export const RATE_UNITS: readonly RateUnit[] = ['hour', 'day', 'week', 'month', 'km', 'trip', 'ton', 'lift'];

export const RATE_UNIT_OPTIONS: { value: RateUnit; label: string }[] = [
  { value: 'hour', label: 'Per hour' },
  { value: 'day', label: 'Per day' },
  { value: 'week', label: 'Per week' },
  { value: 'month', label: 'Per month' },
  { value: 'km', label: 'Per km' },
  { value: 'trip', label: 'Per trip' },
  { value: 'ton', label: 'Per ton' },
  { value: 'lift', label: 'Per lift' },
];

export interface OfferingDefaults {
  rateUnit: RateUnit;
  minUnits: number;
  includedKm: number;
  deposit: number;
  driverIncluded: boolean;
  driverPerDay: number;
  nightCharge: number;
  gstRate: number;
}

const DEFAULT_OFFERING_VALUES: Record<RentalModelCode, OfferingDefaults> = {
  selfDrive: { rateUnit: 'day', minUnits: 1, includedKm: 300, deposit: 5000, driverIncluded: false, driverPerDay: 0, nightCharge: 0, gstRate: 0 },
  chauffeur: { rateUnit: 'day', minUnits: 1, includedKm: 80, deposit: 3000, driverIncluded: true, driverPerDay: 700, nightCharge: 300, gstRate: 0 },
  outstation: { rateUnit: 'day', minUnits: 1, includedKm: 250, deposit: 3000, driverIncluded: true, driverPerDay: 700, nightCharge: 500, gstRate: 0 },
  airportTransfer: { rateUnit: 'trip', minUnits: 1, includedKm: 40, deposit: 0, driverIncluded: true, driverPerDay: 0, nightCharge: 200, gstRate: 0 },
  monthlySubscription: { rateUnit: 'month', minUnits: 1, includedKm: 1000, deposit: 10000, driverIncluded: false, driverPerDay: 0, nightCharge: 0, gstRate: 0 },
  corporate: { rateUnit: 'month', minUnits: 1, includedKm: 1500, deposit: 0, driverIncluded: true, driverPerDay: 700, nightCharge: 500, gstRate: 0 },
  wedding: { rateUnit: 'day', minUnits: 1, includedKm: 100, deposit: 5000, driverIncluded: true, driverPerDay: 700, nightCharge: 500, gstRate: 0 },
  tourPackage: { rateUnit: 'day', minUnits: 1, includedKm: 300, deposit: 3000, driverIncluded: true, driverPerDay: 800, nightCharge: 500, gstRate: 0 },
  busStaff: { rateUnit: 'day', minUnits: 1, includedKm: 120, deposit: 5000, driverIncluded: true, driverPerDay: 800, nightCharge: 300, gstRate: 0 },
  other: { rateUnit: 'day', minUnits: 1, includedKm: 100, deposit: 0, driverIncluded: false, driverPerDay: 0, nightCharge: 0, gstRate: 0 },
};

export function isRateUnit(value: unknown): value is RateUnit {
  return typeof value === 'string' && (RATE_UNITS as readonly string[]).includes(value);
}

export function defaultOfferingDefaults(model: RentalModelCode): OfferingDefaults {
  return { ...DEFAULT_OFFERING_VALUES[model] };
}

export function rentalModelDef(model: RentalModelCode) {
  return RENTAL_MODELS.find((entry) => entry.code === model)!;
}

/** Recommended vehicle classes for a model, narrowed to the tenant's enabled classes. */
export function defaultOfferingAssetClasses(
  model: RentalModelCode,
  enabledAssetClasses?: readonly string[] | null,
): AssetClassCode[] {
  const recommended = [...rentalModelDef(model).assetClasses] as AssetClassCode[];
  const tenantEnabled = Array.isArray(enabledAssetClasses)
    ? enabledAssetClasses
        .map((code) => normalizeAssetClass(code))
        .filter((code): code is AssetClassCode => Boolean(code))
    : [];
  if (!tenantEnabled.length) return recommended;
  const overlap = recommended.filter((code) => tenantEnabled.includes(code));
  return overlap.length ? overlap : recommended;
}

export function defaultOfferingTripTypes(model: RentalModelCode): TripTypeCode[] {
  return [...rentalModelDef(model).defaultTripTypes] as TripTypeCode[];
}

/** Legacy tenants with no selected models stay unrestricted (all 10 enabled). */
export function defaultEnabledOfferingModels(settingsRentalModels?: readonly string[] | null): RentalModelCode[] {
  const configured = Array.isArray(settingsRentalModels)
    ? Array.from(
        new Set(
          settingsRentalModels
            .map((value) => normalizeRentalModel(value))
            .filter((value): value is RentalModelCode => Boolean(value)),
        ),
      )
    : [];
  if (configured.length) return configured;
  return RENTAL_MODELS.map((entry) => entry.code);
}
