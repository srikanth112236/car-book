export interface Payment {
  _id: string;
  paymentNumber: string;
  bookingId?: string;
  customerId?: string;
  amount: number;
  currency?: string;
  method: string;
  provider?: string;
  providerReference?: string;
  status: string;
  paidAt?: string;
  notes?: string;
  refundedAmount?: number;
  refundRequestId?: string;
  createdAt: string;
  createdBy?: string;
  audit?: { refund?: { amount: number; reason?: string; at?: string; by?: string } };
}

export interface RefundRequest {
  _id: string;
  refundNumber: string;
  paymentId: string;
  bookingId?: string;
  customerId?: string;
  amount: number;
  currency?: string;
  reason?: string;
  status: string;
  requestedBy: string;
  requestedAt: string;
  approvedBy?: string;
  approvedAt?: string;
  rejectedBy?: string;
  rejectionReason?: string;
  executedBy?: string;
  executedAt?: string;
  provider?: string;
  providerRefundId?: string;
  providerStatus?: string;
  ledgerPaymentId?: string;
  lastError?: string;
  audit?: Record<string, unknown>[];
}

export interface Invoice {
  _id: string;
  invoiceNumber: string;
  bookingId?: string;
  customerId?: string;
  lineItems: { label: string; amount: number }[];
  subtotal: number;
  discount: number;
  tax: number;
  total: number;
  paid: number;
  balance: number;
  status: string;
  issuedAt?: string;
}

export interface Discount {
  _id: string;
  code: string;
  kind: 'fixed' | 'percentage';
  value: number;
  minAmount?: number;
  maxDiscount?: number;
  usageLimit?: number;
  usedCount?: number;
  perCustomerLimit?: number;
  customerId?: string;
  vehicleCategory?: string;
  packageId?: string;
  validFrom?: string;
  validTo?: string;
  active: boolean;
}

export interface Offer {
  _id: string;
  title: string;
  description?: string;
  eligibility?: Record<string, unknown>;
  discount?: Record<string, unknown>;
  validFrom?: string;
  validTo?: string;
  status: string;
}

export interface Paged<T> {
  success: boolean;
  data: T[];
  meta: { total: number; page: number; limit: number; pages: number };
}
