/**
 * Shared canonical API path constants and core DTO types for
 * Kwiqdo Customer, Pilot, and Backend apps.
 *
 * Keep this module dependency-free so React Native, web, and NestJS
 * can import from it without bundler or runtime side effects.
 */

export const WHEELHOUSE_API_PATHS = {
  portalAuthOtpCheck: '/portal/auth/otp/check',
  portalAuthOtpRequest: '/portal/auth/otp/request',
  portalAuthOtpVerify: '/portal/auth/otp/verify',
  portalRidePayment: (rideId: string) => `/portal/rides/${encodeURIComponent(rideId)}/payment`,
  portalRidePoolConsent: (rideId: string) =>
    `/portal/rides/${encodeURIComponent(rideId)}/pool/consent`,
  riderRidePayment: (rideId: string) => `/rider/rides/${encodeURIComponent(rideId)}/payment`,
  riderRidePaymentMode: (rideId: string) =>
    `/rider/rides/${encodeURIComponent(rideId)}/payment-mode`,
  riderRideChat: (rideId: string) => `/rider/rides/${encodeURIComponent(rideId)}/chat`,
  riderJobChat: (jobId: string) => `/rider/jobs/${encodeURIComponent(jobId)}/chat`,
  riderLocation: '/rider/location',
  riderAuthRefresh: '/rider/auth/refresh',
} as const;

export type ProofMediaStage = 'pickup' | 'drop' | 'rto';

export interface ProofMediaUploadPayload {
  stage: ProofMediaStage;
  kind: 'photo' | 'signature';
  fileName: string;
  mimeType: string;
  dataBase64: string;
}

export interface RidePaymentStatusDto {
  rideId: string;
  mandatoryPlatformPay: boolean;
  mode?: string;
  status: string;
  amountDuePaise: number;
  amountPaidPaise: number;
  lockedFarePaise?: number;
  personalQrWarning?: string;
  paymentReference?: string;
  chimePending?: boolean;
  qr?: Record<string, unknown>;
}

export interface PoolConsentPayload {
  requestId?: string;
  decision?: 'accept' | 'decline' | 'reject' | string;
}

export interface ApiErrorEnvelope {
  success: false;
  statusCode: number;
  code: string;
  message: string | string[];
  conflicts?: unknown;
  correlationId?: string;
  path?: string;
  timestamp?: string;
}
