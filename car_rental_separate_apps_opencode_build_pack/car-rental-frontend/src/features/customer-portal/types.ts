export interface PortalBooking {
  _id: string;
  bookingNumber: string;
  bookingType: string;
  status: string;
  trip: Record<string, string | undefined>;
  scheduledAt?: string;
  pricingSnapshot: { total: number; discount: number; tax: number };
  paymentSummary?: { paid: number; balance: number };
  withDriver?: boolean;
  kycDocuments?: Record<string, any>;
  pickupHandover?: Record<string, any>;
  returnHandover?: Record<string, any>;
  qrPassToken?: string;
  depositAmount?: number;
  depositStatus?: string;
  depositHeldAt?: string;
  depositReleasedAt?: string;
  cancellation?: Record<string, any>;
  createdAt: string;
}

export interface PortalInvoice {
  _id: string;
  invoiceNumber: string;
  bookingId?: string;
  total: number;
  paid: number;
  balance: number;
  status: string;
  issuedAt?: string;
}

export interface PortalTrack {
  success: boolean;
  customer: {
    _id: string;
    name: string;
    phone: string;
    customerNumber: string;
    referralCode?: string;
    email?: string;
    savedKyc?: Record<string, any>;
    preferences?: Record<string, any>;
    savedAddresses?: any[];
    corporateGst?: Record<string, any>;
    emergencyContact?: Record<string, any>;
    companyId?: string;
    createdAt?: string;
    status?: string;
  };
  bookings: PortalBooking[];
  leads?: {
    _id: string;
    leadNumber: string;
    name: string;
    phone: string;
    pickup?: string;
    drop?: string;
    travelDate?: string;
    vehicleCategory?: string;
    tripType?: string;
    estimatedValue?: number;
    status: string;
    createdAt: string;
  }[];
  invoices: PortalInvoice[];
  rewards: {
    balance: number;
    recent: { _id: string; type: string; points: number; description?: string; createdAt: string }[];
  };
  referrals: { code?: string; rewarded: number; pending: number };
}

export interface PortalOffer {
  _id: string;
  title: string;
  description?: string;
  validTo?: string;
}
