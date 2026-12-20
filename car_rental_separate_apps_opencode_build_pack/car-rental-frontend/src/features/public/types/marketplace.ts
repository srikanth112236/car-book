/** Marketplace public contracts shared by search, detail and booking UIs. */

export interface MarketplaceListingLocation {
  city?: string;
  area?: string;
  address?: string;
  lat?: number;
  lng?: number;
}

export interface MarketplaceListingVehicle {
  make?: string;
  model?: string;
  year?: number;
  seats?: number;
  fuelType?: string;
  transmission?: string;
}

export interface MarketplaceRatePlan {
  hourlyRate?: number;
  dailyRate?: number;
  weeklyRate?: number;
  monthlyRate?: number;
  tripRate?: number;
  extraKmRate?: number;
  withDriver?: boolean;
  selfDrive?: boolean;
}

export interface MarketplaceListing {
  _id: string;
  listingId: string;
  title: string;
  description?: string;
  assetClass: string;
  categoryCode?: string;
  location?: MarketplaceListingLocation;
  vehicle?: MarketplaceListingVehicle;
  images?: string[];
  mainImage?: string;
  /** Asset-class specific spec fields (see /public/marketplace/asset-specs). */
  specs?: Record<string, any>;
  ratePlan?: MarketplaceRatePlan;
  /** Cheapest daily-equivalent price (Phase 2 pricing engine). */
  effectiveDailyRate?: number;
  /** Rate modes offered by the listing: hourly/daily/weekly/monthly. */
  rentalModes?: string[];
  depositAmount?: number;
  minDuration?: number;
  maxDuration?: number;
  minHours?: number;
  trustFlags?: string[];
  /** Derived readiness flags with explicit sources (Chunk 1.7). */
  readiness?: {
    rcVerified: boolean;
    zeroDeposit: boolean;
    freeCancellation: boolean;
    liveGps: boolean;
    instantBook: boolean;
  };
  blockedDates?: string[];
  instantBook?: boolean;
  oneWay?: { enabled?: boolean; flatFee?: number };
  /** Approximate road distance / ETA for a geo-origin search (Chunk 1.9). */
  distanceKm?: number;
  straightLineKm?: number;
  etaMinutes?: number;
  etaApproximate?: boolean;
  etaSource?: string;
  distanceBasis?: string;
  geo?: {
    roadKm: number;
    straightLineKm: number;
    etaMinutes: number;
    approximate: boolean;
    source: string;
    basis: string;
  };
  ranking?: { score: number; factors: Record<string, number> };
  seller?: {
    displayName: string;
    type: string;
    rating: number;
    completedTrips?: number;
    reviewsCount?: number;
    since?: string | null;
  };
}

export interface MarketplaceListingDetail extends MarketplaceListing {
  /** Class field definitions returned by the detail endpoint (labels, units, enums). */
  specFields?: Array<{
    key: string;
    label: string;
    type: 'text' | 'number' | 'boolean' | 'enum';
    options?: string[];
    unit?: string;
    hint?: string;
    required?: boolean;
    min?: number;
    max?: number;
    maxLength?: number;
  }>;
  policies?: Record<string, any>;
  availability?: Record<string, any>;
  similar?: MarketplaceListing[];
}

export interface MarketplaceFilters {
  q?: string;
  city?: string;
  area?: string;
  state?: string;
  country?: string;
  pincode?: string;
  origin?: string;
  destination?: string;
  passengers?: number;
  assetClass?: string;
  from?: string;
  to?: string;
  minPrice?: number;
  maxPrice?: number;
  sellerType?: string;
  duration?: string;
  sort?: string;
  withDriver?: boolean;
  seats?: number;
  fuel?: string;
  transmission?: string;
  oneWay?: string;
  instantBook?: string;
  /** Unified search mode (delivery is persisted for chunk 2.x booking flow). */
  mode?: string;
  /** Local delivery search contract (Chunk 1.2). */
  lat?: number;
  lng?: number;
  radiusKm?: number;
  weightKg?: number;
  volumeCbm?: number;
  pickupPincode?: string;
  dropPincode?: string;
  itemType?: string;
  sameDay?: string;
  loadingHelp?: string;
  declaredValue?: number;
  /** Serialized per-asset-class spec filters: `key:value,key:value`. */
  specs?: string;
  /** Price display/filter unit (Chunk 1.5). */
  priceUnit?: string;
  /** Include transparent all-in estimate (GST + estimated fuel + driver bata). */
  allIn?: string;
  /** Trust/readiness filters (Chunk 1.7). */
  rcVerified?: string;
  zeroDeposit?: string;
  freeCancellation?: string;
  liveGps?: string;
}

export interface MarketplaceQuoteLine {
  mode: 'month' | 'week' | 'day' | 'hour' | 'trip';
  quantity: number;
  unitAmount: number;
  amount: number;
  label: string;
}

export interface MarketplaceQuote {
  quoteToken: string;
  expiresAt?: string;
  lineItems: { label: string; amount: number }[];
  rateBreakdown?: MarketplaceQuoteLine[];
  subtotal: number;
  tax: number;
  taxPercent: number;
  total: number;
  deposit: number;
  days: number;
  hours?: number;
  listing: { listingId: string; title: string; assetClass: string };
}

export interface MarketplaceRideStop {
  place: string;
  arriveAt?: string;
  cost?: number;
  breakMinutes?: number;
  note?: string;
}

/** One-way scheduled ride (Phase 4). */
export interface MarketplaceRide {
  _id: string;
  rideId: string;
  title: string;
  description?: string;
  assetClass: string;
  route: { start?: string; end?: string };
  departureAt?: string;
  seats: number;
  seatsBooked?: number;
  seatsLeft: number;
  basePrice: number;
  stopsTotal: number;
  totalPerSeat: number;
  stops: MarketplaceRideStop[];
  luggage?: { allowanceKg?: number; carryOn?: boolean; note?: string };
  extras?: { name: string; price: number }[];
  cancellationPolicy?: { freeHours?: number; partialHours?: number; partialPct?: number };
  seller?: { displayName: string; type: string; rating: number };
  pricing?: {
    basePrice: number;
    stopCosts: number[];
    stopsTotal: number;
    totalPerSeat: number;
    extrasTotal: number;
  };
  // Seller workspace fields (present on /marketplace/rides endpoints)
  status?: string;
  onBehalfOf?: string;
}

export interface MarketplaceBookingTimelineStep {
  key: string;
  label: string;
  at: string | null;
  state: 'done' | 'current' | 'upcoming' | 'skipped' | 'cancelled' | string;
  note?: string;
}

/** Shared marketplace booking detail (customer / owner / admin, Phase 5). */
export interface MarketplaceBookingDetail {
  _id: string;
  bookingNumber: string;
  status: string;
  createdAt?: string | null;
  scheduledAt?: string | null;
  estimatedHours?: number | null;
  withDriver: boolean;
  oneWay: boolean;
  instantBook: boolean;
  mode: 'instant' | 'request' | string;
  acceptBy?: string | null;
  requestExpired: boolean;
  contactVisible: boolean;
  contactNote?: string;
  contact: {
    seller: { displayName?: string | null; contactName?: string | null; phone?: string | null; email?: string | null };
    driver: { name?: string | null; phone?: string | null; email?: string | null } | null;
  } | null;
  item: {
    kind: 'listing' | 'ride';
    id: string;
    listingId?: string;
    rideId?: string;
    title: string;
    assetClass: string;
    city?: string | null;
    area?: string | null;
    route?: { start?: string; end?: string };
    departureAt?: string | null;
  } | null;
  seller: { sellerId: string; displayName?: string | null; type?: string | null; rating: number };
  customer: { name?: string | null; phone?: string | null; email?: string | null } | null;
  trip: any;
  dropOff?: string | null;
  pricing: {
    lineItems: { label: string; amount: number }[];
    subtotal: number;
    tax: number;
    total: number;
    deposit: number;
  };
  cancellation: {
    policy: { freeHours: number; partialHours: number; partialPct: number };
    preview: { tier: string; refundPct: number; refundAmount: number; retainedAmount: number; hoursBefore: number } | null;
    canCancel: boolean;
    reason?: string | null;
  };
  timeline: MarketplaceBookingTimelineStep[];
  viewer: 'customer' | 'owner' | 'admin' | string;
}

export interface MarketplaceChatMessage {
  id: string;
  senderRole: 'customer' | 'seller' | 'admin' | 'system' | string;
  senderName: string;
  body: string;
  createdAt?: string | null;
  mine: boolean;
  read: boolean;
  readByOtherParty: boolean;
}

export interface MarketplaceChatThread {
  bookingId: string;
  bookingNumber: string;
  status: string;
  viewerRole: 'customer' | 'seller' | 'admin' | string;
  canSend: boolean;
  otherPartyName: string;
  customerName?: string | null;
  sellerName?: string | null;
  messages: MarketplaceChatMessage[];
  unreadCount: number;
}

export type SearchMode = 'vehicle' | 'place' | 'oneway' | 'roundtrip' | 'delivery';

export type SuggestionKind =
  | 'vehicle'
  | 'category'
  | 'place'
  | 'booking'
  | 'recent'
  | 'country'
  | 'state'
  | 'city'
  | 'pincode'
  | 'locality'
  | 'outskirt';

export interface SuggestionGroup {
  kind: SuggestionKind;
  label: string;
  value: string;
  hint?: string;
  icon?: string;
  /** Parent geography for locality/outskirt/city suggestions. */
  city?: string;
  state?: string;
  country?: string;
  pincode?: string;
  district?: string;
  areaType?: string;
  /** Suggestions intelligence metadata (Chunk 1.8). */
  matchType?: string;
  matchedAlias?: string;
  matchNote?: string;
  matchedText?: string;
  score?: number;
}
