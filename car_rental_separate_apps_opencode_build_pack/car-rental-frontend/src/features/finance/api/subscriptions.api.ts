import { api } from '@/lib/api-client';

export interface SubscriptionPlanDto {
  _id?: string;
  branchId?: string;
  city?: string;
  name: string;
  code: string;
  tier: string;
  monthlyFee: number;
  includedKmPerMonth: number;
  allowedSwapsPerMonth: number;
  extraKmChargeRate?: number;
  delayFeePerDay?: number;
  securityDeposit?: number;
  eligibleVehicleClasses: string[];
  activeSubscribers?: number;
  isActive?: boolean;
}

export interface CustomerSubscriptionDto {
  _id?: string;
  branchId?: string;
  city?: string;
  customerId: string;
  customerName?: string;
  customerPhone?: string;
  planId: string;
  planName?: string;
  status: 'Active' | 'PendingSwap' | 'Paused' | 'Cancelled' | 'PendingConfirmation' | 'PendingReturn' | 'Closed' | 'ClosedWithDeduction';
  currentVehicleId?: string;
  currentVehicle?: string;
  swapsUsedThisMonth: number;
  allowedSwaps?: number;
  monthlyFee?: number;
  durationMonths?: number;
  qrPassCode?: string;
  kycVerified?: boolean;
  assignedByAdmin?: boolean;
  nextBillingDate?: string;
  requestedSwapTo?: string;
  swapHistory?: any[];
  agreementSummary?: Record<string, any>;
}

export interface CustomerCredentialsDto {
  username: string;
  email: string;
  phone: string;
  temporaryPassword?: string;
  loginUrl: string;
  notificationStatus: string;
}

export const subscriptionsApi = {
  // Public / Customer Endpoints
  getPlans: () => api<SubscriptionPlanDto[]>('/subscriptions/plans'),
  getMySubscription: () => api<{ subscription: CustomerSubscriptionDto; plan: SubscriptionPlanDto } | null>('/subscriptions/my-subscription'),
  subscribe: (planId: string, initialVehicleId?: string, durationMonths: number = 1) =>
    api<{ success: boolean; subscription: CustomerSubscriptionDto }>('/subscriptions/subscribe', {
      method: 'POST',
      body: { planId, initialVehicleId, durationMonths },
    }),
  requestSwap: (toVehicleId: string, notes?: string) =>
    api<{ success: boolean; subscription: CustomerSubscriptionDto }>('/subscriptions/request-swap', {
      method: 'POST',
      body: { toVehicleId, notes },
    }),
  verifyQrPass: (qrPassCode: string) =>
    api<{ valid: boolean; subscriptionId: string; status: string }>('/subscriptions/qr-verify', {
      method: 'POST',
      body: { qrPassCode },
    }),
  getAgreement: () => api<any>('/subscriptions/agreement'),
  esignAgreement: (signatureHash?: string) =>
    api<{ success: boolean; message: string }>('/subscriptions/esign', {
      method: 'POST',
      body: { signatureHash },
    }),

  // Admin Endpoints
  getAdminPlans: (branchId?: string) =>
    api<SubscriptionPlanDto[]>(
      `/subscriptions/admin/plans${branchId && branchId !== 'all' ? `?branchId=${branchId}` : ''}`,
    ),
  createPlan: (dto: Partial<SubscriptionPlanDto>) =>
    api<SubscriptionPlanDto>('/subscriptions/admin/plans', {
      method: 'POST',
      body: dto,
    }),
  getAdminSubscriptions: (branchId?: string) =>
    api<CustomerSubscriptionDto[]>(
      `/subscriptions/admin/subscriptions${branchId && branchId !== 'all' ? `?branchId=${branchId}` : ''}`,
    ),
  clearPayment: (customerId: string) =>
    api<{ success: boolean; message: string; paymentStatus: string }>('/subscriptions/clear-payment', {
      method: 'POST',
      body: { customerId },
    }),
  assignSubscriptionAdmin: (dto: {
    customerId: string;
    customerName?: string;
    customerPhone?: string;
    customerEmail?: string;
    planId: string;
    vehicleId?: string;
    vehicleName?: string;
    durationMonths: number;
    branchId?: string;
  }) =>
    api<{ success: boolean; subscription: CustomerSubscriptionDto; customerCredentials?: CustomerCredentialsDto }>('/subscriptions/admin/assign', {
      method: 'POST',
      body: dto,
    }),
  processSwap: (subscriptionId: string, swapIndex: number, action: 'Approved' | 'Rejected', overrideVehicleId?: string) =>
    api<{ success: boolean; subscription: CustomerSubscriptionDto }>('/subscriptions/admin/process-swap', {
      method: 'POST',
      body: { subscriptionId, swapIndex, action, overrideVehicleId },
    }),
  recordHandover: (dto: { subscriptionId: string; odometerReading?: number; fuelLevel?: string; conciergeAgent?: string; notes?: string }) =>
    api<{ success: boolean; message: string; handoverDetails: any }>('/subscriptions/handover', {
      method: 'POST',
      body: dto,
    }),
  requestReturn: (notes?: string) =>
    api<{ success: boolean; message: string; returnQrPassCode: string }>('/subscriptions/request-return', {
      method: 'POST',
      body: { notes },
    }),
  submitPayment: (dto: { subscriptionId?: string; method: 'cash' | 'upi' | 'razorpay'; transactionRef?: string; receiptUrl?: string }) =>
    api<{ success: boolean; message: string; paymentStatus: string; subscription?: any }>('/subscriptions/submit-payment', {
      method: 'POST',
      body: dto,
    }),
  approvePayment: (subscriptionId: string) =>
    api<{ success: boolean; message: string; subscription: any }>('/subscriptions/admin/approve-payment', {
      method: 'POST',
      body: { subscriptionId },
    }),
  processReturn: (dto: {
    subscriptionId: string;
    action: string;
    damageCharges?: number;
    damageDescription?: string;
    returnOdometer?: number;
    returnFuel?: string;
  }) =>
    api<{ success: boolean; message: string; subscription: any }>('/subscriptions/admin/process-return', {
      method: 'POST',
      body: dto,
    }),
};
