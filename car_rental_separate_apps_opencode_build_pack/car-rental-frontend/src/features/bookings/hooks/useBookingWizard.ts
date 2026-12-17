import { useMemo, useState } from 'react';
import type { Booking, Quote } from '@/features/bookings/types';
import { bookingTypeForTripType } from '@/features/catalog/taxonomy';

export interface ItineraryDayDraft {
  title: string;
  description: string;
}

export interface WizardState {
  bookingType: string;
  rentalModel: string;
  tripType: string;
  customerId: string;
  leadId: string;
  pickup: string;
  drop: string;
  scheduledAt: string;
  returnAt: string;
  flightNumber: string;
  vehicleCategory: string;
  assetClass: string;
  vehicleId: string;
  packageId: string;
  rateCardId: string;
  rateUnit: string;
  units: string;
  passengers: string;
  eventVenue: string;
  guestCount: string;
  poNumber: string;
  costCentre: string;
  itinerary: string;
  itineraryDays: ItineraryDayDraft[];
  routeName: string;
  manifestText: string;
  stopsText: string;
  consignor: string;
  consignee: string;
  loadType: string;
  tonnage: string;
  projectSiteId: string;
  siteName: string;
  siteAddress: string;
  containerNumber: string;
  estimatedKm: string;
  estimatedHours: string;
  notes: string;
  withDriver: boolean;
  driverCharge: string;
  toll: string;
  parking: string;
  airportFee: string;
  nightCharge: string;
  taxRate: string;
  coupon: string;
  couponDiscount: number;
  rewardPoints: string;
  rewardValue: number;
  payAmount: string;
  payMethod: string;
}

export const EMPTY_WIZARD: WizardState = {
  bookingType: 'one-way',
  rentalModel: '',
  tripType: '',
  customerId: '',
  leadId: '',
  pickup: '',
  drop: '',
  scheduledAt: '',
  returnAt: '',
  flightNumber: '',
  vehicleCategory: 'Sedan',
  assetClass: 'car',
  vehicleId: '',
  packageId: '',
  rateCardId: '',
  rateUnit: '',
  units: '',
  passengers: '',
  eventVenue: '',
  guestCount: '',
  poNumber: '',
  costCentre: '',
  itinerary: '',
  itineraryDays: [],
  routeName: '',
  manifestText: '',
  stopsText: '',
  consignor: '',
  consignee: '',
  loadType: '',
  tonnage: '',
  projectSiteId: '',
  siteName: '',
  siteAddress: '',
  containerNumber: '',
  estimatedKm: '',
  estimatedHours: '',
  notes: '',
  withDriver: true,
  driverCharge: '',
  toll: '',
  parking: '',
  airportFee: '',
  nightCharge: '',
  taxRate: '',
  coupon: '',
  couponDiscount: 0,
  rewardPoints: '',
  rewardValue: 0,
  payAmount: '',
  payMethod: 'UPI',
};

export const WIZARD_STEPS = [
  'Customer',
  'Trip',
  'Vehicle & package',
  'Price & discount',
  'Rewards & payment',
  'Review & confirm',
] as const;

/** Map a wizard category or backend category to the asset class used by templates. */
export function classFromCategory(category?: string): string {
  const raw = String(category || '').toLowerCase();
  if (raw.includes('bike') || raw.includes('scooter')) return 'bike';
  if (raw.includes('auto') || raw.includes('3w')) return 'threeWheeler';
  if (raw.includes('tempo') || raw.includes('traveller')) return 'tempo';
  if (raw.includes('bus')) return 'bus';
  if (raw.includes('truck') || raw.includes('lorry')) return 'truck';
  if (raw.includes('trailer')) return 'trailer';
  if (raw.includes('jcb') || raw.includes('excavator')) return 'jcb';
  if (raw.includes('crane')) return 'crane';
  if (raw.includes('equipment')) return 'equipment';
  return 'car';
}

export const SITE_CLASSES = ['jcb', 'crane', 'equipment'];

export function manifestFromText(text: string): { name: string; phone?: string }[] {
  return String(text || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [name, phone] = line.split(',').map((v) => v.trim());
      return { name, ...(phone ? { phone } : {}) };
    });
}

export function stopsFromText(text: string): string[] {
  return String(text || '')
    .split(/\r?\n|;/)
    .map((line) => line.trim())
    .filter(Boolean);
}

/** Build the structured trip payload shared by quotes and bookings. */
export function buildTrip(state: WizardState): Record<string, any> {
  const manifest = manifestFromText(state.manifestText);
  const stops = stopsFromText(state.stopsText);
  const itineraryDays = (state.itineraryDays ?? [])
    .map((day) => ({
      title: String(day?.title ?? '').trim().slice(0, 120),
      description: String(day?.description ?? '').trim().slice(0, 600),
    }))
    .filter((day) => day.title)
    .map((day, index) => ({
      day: index + 1,
      title: day.title,
      ...(day.description ? { description: day.description } : {}),
    }));
  const itinerarySummary =
    state.itinerary.trim() ||
    itineraryDays
      .map(
        (day) =>
          `Day ${day.day}: ${day.title}${day.description ? ` — ${day.description}` : ''}`,
      )
      .join('\n');
  const trip: Record<string, any> = {
    pickup: state.pickup,
    drop: state.drop,
    ...(state.returnAt ? { returnAt: new Date(state.returnAt).toISOString() } : {}),
    ...(state.flightNumber ? { flightNumber: state.flightNumber } : {}),
    ...(state.passengers ? { passengers: Number(state.passengers) } : {}),
    ...(state.eventVenue.trim() ? { eventVenue: state.eventVenue.trim() } : {}),
    ...(state.guestCount.trim() ? { guestCount: Number(state.guestCount) } : {}),
    ...(state.poNumber.trim() ? { poNumber: state.poNumber.trim() } : {}),
    ...(state.costCentre.trim() ? { costCentre: state.costCentre.trim() } : {}),
    ...(itinerarySummary ? { itinerary: itinerarySummary.slice(0, 2000) } : {}),
    ...(itineraryDays.length ? { itineraryDays } : {}),
    ...(state.routeName.trim() ? { routeName: state.routeName.trim() } : {}),
    ...(manifest.length ? { manifest } : {}),
    ...(stops.length ? { stops } : {}),
    ...(state.containerNumber ? { containerNumber: state.containerNumber } : {}),
  };
  if (state.assetClass === 'truck') {
    trip.consignor = state.consignor;
    trip.consignee = state.consignee;
    trip.loadType = state.loadType;
    if (state.tonnage) trip.tonnage = Number(state.tonnage);
  }
  if (SITE_CLASSES.includes(state.assetClass)) {
    trip.site = state.siteName;
    trip.siteAddress = state.siteAddress;
  }
  return trip;
}

/** Phase 3: client-side guards (server re-validates everything). */
export function validateWizard(state: WizardState): string[] {
  const errors: string[] = [];
  if (!state.customerId.trim()) errors.push('Customer is required');
  if (!state.pickup.trim()) errors.push('Pickup location is required');
  if (state.bookingType !== 'local package' && state.bookingType !== 'hourly' && !state.drop.trim()) {
    errors.push('Drop location is required');
  }
  if (state.assetClass === 'bus' && !state.manifestText.trim()) {
    errors.push('A passenger manifest is required for bus bookings');
  }
  if (state.assetClass === 'truck') {
    if (!state.consignor.trim()) errors.push('Consignor is required for truck trips');
    if (!state.consignee.trim()) errors.push('Consignee is required for truck trips');
    if (!state.loadType.trim()) errors.push('Load type is required for truck trips');
  }
  if (SITE_CLASSES.includes(state.assetClass) && !state.siteName.trim()) {
    errors.push('Project site is required for equipment and crane bookings');
  }
  const now = Date.now();
  if (state.scheduledAt) {
    const s = new Date(state.scheduledAt).getTime();
    if (!Number.isFinite(s)) errors.push('Scheduled date is invalid');
    else if (s < now - 60_000) errors.push('Scheduled date cannot be in the past');
  } else {
    errors.push('Scheduled date is required');
  }
  const needsReturn = state.bookingType === 'round-trip' || state.bookingType === 'outstation';
  if (needsReturn || state.returnAt) {
    if (needsReturn && !state.returnAt) errors.push('Return date is required for this trip type');
    if (state.scheduledAt && state.returnAt) {
      const s = new Date(state.scheduledAt).getTime();
      const r = new Date(state.returnAt).getTime();
      if (Number.isFinite(s) && Number.isFinite(r) && r <= s) {
        errors.push('Return date must be after the scheduled date');
      }
    }
  }
  if (!state.vehicleCategory && !state.vehicleId.trim()) {
    errors.push('Vehicle category or vehicle is required');
  }
  return errors;
}

export function useBookingWizard(initial?: Partial<WizardState>) {
  const [state, setState] = useState<WizardState>({ ...EMPTY_WIZARD, ...initial });
  const [step, setStep] = useState(0);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [booking, setBooking] = useState<Booking | null>(null);

  const patch = (p: Partial<WizardState>) => setState((s) => ({ ...s, ...p }));

  const trip = useMemo(
    () => buildTrip(state),
    [state],
  );

  const canNext = useMemo(() => {
    const errors = validateWizard(state);
    const has = (msg: string) => errors.includes(msg);
    switch (step) {
      case 0:
        // Customer required.
        return !has('Customer is required');
      case 1: {
        if (!state.pickup) return false;
        if (!state.drop && state.bookingType !== 'local package' && state.bookingType !== 'hourly') return false;
        if (errors.some((e) => e.includes('manifest') || e.includes('Consignor') || e.includes('Consignee') || e.includes('Load type') || e.includes('Project site'))) return false;
        const needsReturn = state.bookingType === 'round-trip' || state.bookingType === 'outstation';
        if (needsReturn && !state.returnAt) return false;
        if (state.scheduledAt) {
          const s = new Date(state.scheduledAt).getTime();
          if (!Number.isFinite(s) || s < Date.now() - 60_000) return false;
        } else return false;
        if (state.scheduledAt && state.returnAt) {
          if (new Date(state.returnAt).getTime() <= new Date(state.scheduledAt).getTime()) return false;
        }
        return true;
      }
      case 2:
        // Vehicle category or specific vehicle required (can assign vehicle later).
        return Boolean(state.vehicleCategory || state.vehicleId.trim());
      case 3:
        // Discount comes from the server only (validated coupon); never typed manually.
        return quote !== null;
      case 4:
        return true;
      default:
        return booking === null;
    }
  }, [step, state, quote, booking]);

  const blockReason = useMemo(() => {
    const errors = validateWizard(state);
    if (step === 0) return errors.includes('Customer is required') ? 'Select a customer to continue' : null;
    if (step === 1) {
      const tripErrors = errors.filter((e) => e !== 'Customer is required' && e !== 'Vehicle is required' && e !== 'Vehicle category or vehicle is required');
      return tripErrors.length ? tripErrors[0] : null;
    }
    if (step === 2) return !state.vehicleCategory && !state.vehicleId.trim() ? 'Select a vehicle category or vehicle to continue' : null;
    if (step === 3) return quote ? null : 'Calculate the server price first (discounts apply from validated coupons only)';
    return null;
  }, [step, state, quote]);

  const isDirty = useMemo(() => {
    return Boolean(
      state.customerId ||
      state.pickup ||
      state.drop ||
      state.scheduledAt ||
      state.vehicleId ||
      state.notes
    );
  }, [state]);

  const patchFromLead = (lead: any, customerIdOverride?: string) => {
    const custId = customerIdOverride || lead.customerId || '';
    
    // Combine travelDate and pickupTime if available
    let scheduledAt = '';
    if (lead.travelDate) {
      try {
        const d = new Date(lead.travelDate);
        if (lead.pickupTime && /^\d{1,2}:\d{2}/.test(lead.pickupTime)) {
          const [hh, mm] = lead.pickupTime.split(':');
          d.setHours(parseInt(hh, 10), parseInt(mm, 10), 0, 0);
        }
        if (!isNaN(d.getTime())) {
          // If scheduledAt is in the past, adjust to 1 hour from now
          const now = Date.now();
          if (d.getTime() < now) {
            d.setTime(now + 60 * 60 * 1000);
          }
          scheduledAt = d.toISOString().slice(0, 16);
        }
      } catch {
        /* fallback */
      }
    }
    if (!scheduledAt) {
      // Default to 2 hours from now
      const d = new Date(Date.now() + 2 * 60 * 60 * 1000);
      scheduledAt = d.toISOString().slice(0, 16);
    }

    // Map lead.tripType → booking type via the shared catalogue taxonomy.
    const bType = bookingTypeForTripType(lead.tripType, {
      fallbackLocal: !lead.tripType && !lead.drop,
    });

    // Normalize lead.vehicleCategory to standard category
    let category = state.vehicleCategory || 'Sedan';
    if (lead.vehicleCategory) {
      const raw = lead.vehicleCategory.toLowerCase();
      if (raw.includes('lux')) category = 'Luxury';
      else if (raw.includes('suv') || raw.includes('muv')) category = 'SUV';
      else if (raw.includes('sedan') || raw.includes('ev')) category = 'Sedan';
      else if (raw.includes('hatch')) category = 'Hatchback';
      else if (raw.includes('tempo')) category = 'Tempo';
      else if (raw.includes('bus')) category = 'Bus';
      else category = lead.vehicleCategory;
    }

    const nextState: Partial<WizardState> = {
      leadId: lead._id,
      customerId: custId,
      bookingType: bType,
      pickup: lead.pickup || '',
      drop: lead.drop || '',
      scheduledAt,
      vehicleCategory: category,
      assetClass: classFromCategory(category),
      notes: lead.notes || (lead.leadNumber ? `Converted from Lead ${lead.leadNumber}` : ''),
    };

    setState((prev) => ({ ...prev, ...nextState }));

    // Smart step landing:
    // If customer is populated and pickup is populated:
    // If drop is populated (or local/hourly) -> step 2 (Vehicle selection)
    // Else -> step 1 (Trip details to fill missing drop/time)
    if (custId && lead.pickup) {
      if (bType === 'local package' || bType === 'hourly' || lead.drop) {
        setStep(2);
      } else {
        setStep(1);
      }
    } else if (custId) {
      setStep(1);
    } else {
      setStep(0);
    }
  };

  return { state, patch, patchFromLead, isDirty, step, setStep, quote, setQuote, booking, setBooking, trip, canNext, blockReason };
}

export type WizardApi = ReturnType<typeof useBookingWizard>;
