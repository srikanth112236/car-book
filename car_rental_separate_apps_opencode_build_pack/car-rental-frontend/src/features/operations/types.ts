export interface DispatchItem {
  _id: string;
  bookingNumber: string;
  status: string;
  bookingType?: string;
  scheduledAt?: string;
  estimatedHours?: number;
  vehicleId?: string;
  driverId?: string;
  customerId?: string;
  branchId?: string;
  notes?: string;
  customerName?: string;
  customerPhone?: string;
  vehicleReg?: string;
  driverName?: string;
  driverPhone?: string;
  pickupLocation?: string;
  dropoffLocation?: string;
  trip?: {
    pickup?: string;
    drop?: string;
    distanceKm?: number;
    hours?: number;
    flightNumber?: string;
    passengers?: number;
    luggage?: number;
  };
  vehicle?: {
    _id: string;
    registrationNumber: string;
    make?: string;
    model?: string;
    category?: string;
    fuelType?: string;
    currentKm?: number;
    status?: string;
  } | null;
  driver?: {
    _id: string;
    name: string;
    phone: string;
    licenseNumber?: string;
    rating?: number;
    status?: string;
  } | null;
  customer?: {
    _id: string;
    name: string;
    phone: string;
    email?: string;
    customerNumber?: string;
    city?: string;
  } | null;
  ride?: {
    _id: string;
    rideNumber: string;
    status: string;
    otp?: string;
    startKm?: number;
    endKm?: number;
    toll?: number;
    parking?: number;
  } | null;
  pricingSnapshot?: {
    total?: number;
    subtotal?: number;
    discount?: number;
    tax?: number;
  };
  paymentSummary?: {
    paid: number;
    balance: number;
  };
}

export const DISPATCH_COLUMNS = [
  { key: 'unassigned', label: 'Unassigned' },
  { key: 'assigned', label: 'Assigned' },
  { key: 'accepted', label: 'Accepted' },
  { key: 'arrived', label: 'Arrived' },
  { key: 'started', label: 'Started' },
  { key: 'in_progress', label: 'In Progress' },
  { key: 'completed', label: 'Completed' },
] as const;
