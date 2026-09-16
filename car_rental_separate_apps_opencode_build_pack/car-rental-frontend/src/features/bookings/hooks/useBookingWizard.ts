import { useMemo, useState } from 'react';
import type { Booking, Quote } from '@/features/bookings/types';

export interface WizardState {
  bookingType: string;
  customerId: string;
  leadId: string;
  pickup: string;
  drop: string;
  scheduledAt: string;
  returnAt: string;
  flightNumber: string;
  vehicleCategory: string;
  vehicleId: string;
  packageId: string;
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
  customerId: '',
  leadId: '',
  pickup: '',
  drop: '',
  scheduledAt: '',
  returnAt: '',
  flightNumber: '',
  vehicleCategory: 'Sedan',
  vehicleId: '',
  packageId: '',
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

/** Phase 3: client-side guards (server re-validates everything). */
export function validateWizard(state: WizardState): string[] {
  const errors: string[] = [];
  if (!state.customerId.trim()) errors.push('Customer is required');
  if (!state.pickup.trim()) errors.push('Pickup location is required');
  if (state.bookingType !== 'local package' && state.bookingType !== 'hourly' && !state.drop.trim()) {
    errors.push('Drop location is required');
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
    () => ({ pickup: state.pickup, drop: state.drop }),
    [state.pickup, state.drop],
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

    // Map lead.tripType
    let bType = 'one-way';
    if (lead.tripType) {
      const lt = lead.tripType.toLowerCase();
      if (lt.includes('round')) bType = 'round-trip';
      else if (lt.includes('hour')) bType = 'hourly';
      else if (lt.includes('local') || lt.includes('package')) bType = 'local package';
      else if (lt.includes('airport')) bType = 'airport transfer';
      else if (lt.includes('outstation')) bType = 'outstation';
    } else if (!lead.drop) {
      bType = 'local package';
    }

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
