export interface PriceLine {
  label: string;
  amount: number;
}

export interface RentalPackage {
  _id: string;
  name: string;
  vehicleCategory: string;
  tripType?: string;
  assetClass?: string;
  rentalModel?: string;
  hours: number;
  km: number;
  basePrice: number;
  extraKmRate: number;
  extraHourRate: number;
  driverAllowance?: number;
  driverPerDay?: number;
  active?: boolean;
}

export interface Quote {
  _id: string;
  quoteNumber: string;
  companyId: string;
  customerId?: string;
  leadId?: string;
  branchId?: string;
  trip: Record<string, any>;
  vehicleCategory: string;
  assetClass?: string;
  templateCode?: string;
  packageId?: string;
  rateCardId?: string;
  stops?: Record<string, any>[];
  manifest?: Record<string, any>[];
  projectSiteId?: string;
  loadDetails?: Record<string, any>;
  withDriver?: boolean;
  lineItems: PriceLine[];
  subtotal: number;
  discount: number;
  tax: number;
  total: number;
  validityUntil?: string;
  status: string;
  createdAt: string;
  customer?: {
    _id: string;
    customerNumber?: string;
    name: string;
    phone?: string;
    email?: string;
    address?: string;
    corporateGst?: { gstin?: string; legalName?: string; tradeName?: string };
    savedKyc?: { status?: string; drivingLicenseNumber?: string; aadhaarMasked?: string };
  } | null;
  lead?: {
    _id: string;
    leadNumber: string;
    name?: string;
    phone?: string;
    email?: string;
    pickup?: string;
    drop?: string;
    travelDate?: string;
    pickupTime?: string;
    passengers?: number;
    tripType?: string;
    notes?: string;
    assignedUser?: {
      _id: string;
      name: string;
      email?: string;
      phone?: string;
      role?: string;
    } | null;
  } | null;
  branch?: {
    _id?: string;
    name?: string;
    city?: string;
    address?: string;
    phone?: string;
  } | null;
  company?: {
    companyName?: string;
    logoUrl?: string;
    address?: string;
    contactEmail?: string;
    contactPhone?: string;
    taxId?: string;
    currency?: string;
  } | null;
}

export interface Booking {
  _id: string;
  bookingNumber: string;
  companyId: string;
  branchId?: string;
  customerId?: string;
  leadId?: string;
  quoteId?: string;
  bookingType: string;
  trip: Record<string, unknown>;
  assetClass?: string;
  templateCode?: string;
  stops?: Record<string, unknown>[];
  manifest?: Record<string, unknown>[];
  projectSiteId?: string;
  loadDetails?: Record<string, unknown>;
  rateCardId?: string;
  vehicleId?: string;
  driverId?: string;
  withDriver: boolean;
  packageId?: string;
  pricingSnapshot: {
    lineItems: PriceLine[];
    subtotal: number;
    discount: number;
    tax: number;
    total: number;
  };
  paymentSummary?: { paid: number; balance: number };
  customer?: { name?: string; fullName?: string; phone?: string; email?: string };
  vehicle?: { registrationNumber?: string; make?: string; model?: string };
  driver?: { name?: string; phone?: string };
  vehicleCategory?: string;
  pricing?: { totalPrice?: number; advancePaid?: number };
  status: string;
  scheduledAt?: string;
  notes?: string;
  isRelay?: boolean;
  relay?: Record<string, any>;
  assignmentOverride?: { by: string; at: string; conflicts: { message: string }[] };
  createdAt: string;
}

export interface Paged<T> {
  success: boolean;
  data: T[];
  meta: { total: number; page: number; limit: number; pages: number };
}

/**
 * UX-only mirror of the backend booking state machine.
 * Backend remains authoritative.
 * Self-drive bookings skip driver states: Confirmed → Ride Started.
 */
export const BOOKING_TRANSITIONS: Record<string, string[]> = {
  Draft: ['Pending', 'Cancelled'],
  Pending: ['Confirmed', 'Cancelled'],
  Confirmed: ['Driver Assigned', 'Ride Started', 'Cancelled'],
  'Driver Assigned': ['Driver Accepted', 'Confirmed', 'Cancelled'],
  'Driver Accepted': ['Driver Arrived', 'Cancelled'],
  'Driver Arrived': ['Ride Started', 'Cancelled', 'No Show'],
  'Ride Started': ['Ride In Progress', 'Cancelled'],
  'Ride In Progress': ['Completed', 'Cancelled'],
  Completed: ['Refunded'],
  Cancelled: [],
  'No Show': ['Refunded'],
  Refunded: [],
};

export function nextBookingStatuses(status: string, withDriver = true): string[] {
  const next = BOOKING_TRANSITIONS[status] ?? [];
  if (!withDriver) {
    // In self-drive, hide driver-specific moves
    if (status === 'Confirmed') return ['Ride Started', 'Cancelled'];
    if (['Driver Assigned', 'Driver Accepted', 'Driver Arrived'].includes(status)) return [];
  }
  return next;
}

export const BOOKING_FLOW = [
  'Draft', 'Pending', 'Confirmed', 'Driver Assigned', 'Driver Accepted',
  'Driver Arrived', 'Ride Started', 'Ride In Progress', 'Completed',
];

export const SELF_DRIVE_FLOW = ['Draft', 'Pending', 'Confirmed', 'Ride Started', 'Ride In Progress', 'Completed'];
