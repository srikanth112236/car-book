import { apiUrl } from '@/lib/api-client';
import { RiderApiError, newRiderIdempotencyKey } from './rider-availability.api';
import type {
  RideAssignmentView,
  RideDynamicQrView,
  RideLedgerEntryView,
  RideOfferView,
  RidePaymentStatusView,
  RideView,
  RiderFinanceSummaryView,
} from '../lib/rider-rides-view';

export { RiderApiError, newRiderIdempotencyKey };

export interface RiderRideArriveBody {
  lat: number;
  lng: number;
  accuracyM?: number;
  capturedAt?: string;
}

export interface RiderRideOtpBody {
  otp: string;
}

export interface RiderRideCancelBody {
  reasonCode: string;
  note?: string;
}

export interface RiderRidePaymentModeBody {
  mode: 'online' | 'company_qr' | 'cash';
  confirmedCashReceived?: boolean;
  payoutSpeed?: 'standard' | 'same_day' | 'instant';
}

export interface RiderRidePaymentQrBody {
  ttlSeconds?: number;
  regenerate?: boolean;
  expire?: boolean;
  action?: 'create' | 'regenerate' | 'expire';
}

export interface RiderRideCashCollectedBody {
  note?: string;
}

function riderRequest<T>(path: string, init: RequestInit, token: string): Promise<T> {
  const headers: Record<string, string> = {
    ...(init.body ? { 'Content-Type': 'application/json' } : {}),
    Authorization: `Bearer ${String(token ?? '').trim()}`,
    ...((init.headers as Record<string, string> | undefined) ?? {}),
  };
  return fetch(`${apiUrl}${path}`, { ...init, headers }).then(
    async (response) => {
      let payload: any = null;
      try {
        payload = await response.json();
      } catch {
        /* empty or non-JSON body */
      }
      if (!response.ok) {
        const body = payload && typeof payload === 'object' ? payload : undefined;
        const rawMessage = body?.message;
        const message = Array.isArray(rawMessage)
          ? rawMessage.filter(Boolean).map(String).join(', ')
          : typeof rawMessage === 'string' && rawMessage.trim()
            ? rawMessage.trim()
            : response.status === 429
              ? 'Too many requests. Please wait a moment and retry.'
              : `Request failed (${response.status})`;
        throw new RiderApiError(response.status, message, body?.code, body);
      }
      return payload as T;
    },
    () => {
      throw new RiderApiError(0, 'Cannot reach the rider service. Check your connection and retry.');
    },
  );
}

function mutate<T>(token: string, path: string, body: unknown, key: string): Promise<T> {
  return riderRequest<T>(
    path,
    {
      method: 'POST',
      body: JSON.stringify(body ?? {}),
      headers: { 'Idempotency-Key': key },
    },
    token,
  );
}

/**
 * Local Rides rider-mode API client (Phase 2.6 + Phase 7.2). Uses the existing
 * rider-namespace bearer token and the `/rider/rides/*` endpoints with
 * caller-provided Idempotency-Key on every mutation.
 */
export const riderRidesApi = {
  listOffers: (token: string) =>
    riderRequest<RideOfferView[]>('/rider/rides/offers', { method: 'GET' }, token),

  acceptOffer: (token: string, offerId: string, idempotencyKey: string) =>
    mutate<RideAssignmentView>(
      token,
      `/rider/rides/offers/${encodeURIComponent(offerId)}/accept`,
      {},
      idempotencyKey,
    ),

  declineOffer: (token: string, offerId: string, reasonCode: string, idempotencyKey: string) =>
    mutate<{ ok: boolean; rideId?: string; status?: string; message?: string }>(
      token,
      `/rider/rides/offers/${encodeURIComponent(offerId)}/decline`,
      { reasonCode },
      idempotencyKey,
    ),

  getActiveRide: async (token: string): Promise<RideView | null> => {
    try {
      return await riderRequest<RideView>('/rider/rides/active', { method: 'GET' }, token);
    } catch (error) {
      if (error instanceof RiderApiError && error.status === 404 && error.code === 'RIDE_NOT_FOUND') {
        return null;
      }
      throw error;
    }
  },

  arrivePickup: (token: string, rideId: string, body: RiderRideArriveBody, idempotencyKey: string) =>
    mutate<{ ok: boolean; rideId?: string; status?: string; message?: string }>(
      token,
      `/rider/rides/${encodeURIComponent(rideId)}/arrived-pickup`,
      body,
      idempotencyKey,
    ),

  pickupVerify: (token: string, rideId: string, body: RiderRideOtpBody, idempotencyKey: string) =>
    mutate<RideView>(token, `/rider/rides/${encodeURIComponent(rideId)}/pickup-verify`, body, idempotencyKey),

  arriveDrop: (token: string, rideId: string, body: RiderRideArriveBody, idempotencyKey: string) =>
    mutate<{ ok: boolean; rideId?: string; status?: string; message?: string }>(
      token,
      `/rider/rides/${encodeURIComponent(rideId)}/arrived-drop`,
      body,
      idempotencyKey,
    ),

  dropVerify: (token: string, rideId: string, body: RiderRideOtpBody, idempotencyKey: string) =>
    mutate<RideView>(token, `/rider/rides/${encodeURIComponent(rideId)}/drop-verify`, body, idempotencyKey),

  /** Select end-of-ride payment mode (`online` / `company_qr` / `cash`). */
  selectPaymentMode: (
    token: string,
    rideId: string,
    body: RiderRidePaymentModeBody,
    idempotencyKey: string,
  ) =>
    mutate<RidePaymentStatusView>(
      token,
      `/rider/rides/${encodeURIComponent(rideId)}/payment-mode`,
      body,
      idempotencyKey,
    ),

  /** Create/replay/regenerate/expire the company dynamic UPI QR. */
  createPaymentQr: (
    token: string,
    rideId: string,
    body: RiderRidePaymentQrBody,
    idempotencyKey: string,
  ) =>
    mutate<RideDynamicQrView>(
      token,
      `/rider/rides/${encodeURIComponent(rideId)}/payment-qr`,
      body,
      idempotencyKey,
    ),

  /** Confirm cash received after verified drop OTP; records dues immediately. */
  confirmCashCollected: (
    token: string,
    rideId: string,
    body: RiderRideCashCollectedBody,
    idempotencyKey: string,
  ) =>
    mutate<RidePaymentStatusView>(
      token,
      `/rider/rides/${encodeURIComponent(rideId)}/cash-collected`,
      body,
      idempotencyKey,
    ),

  /** Rider finance summary: balance/dues, today earnings/slabs, online ratio/policy/caps. */
  getFinanceSummary: (token: string) =>
    riderRequest<RiderFinanceSummaryView>('/rider/rides/finance/summary', { method: 'GET' }, token),

  /** Append-only ride ledger entries (signed paise) newest-first. */
  listLedger: (token: string, page = 1, limit = 50) =>
    riderRequest<RideLedgerEntryView[]>(
      `/rider/rides/ledger?page=${encodeURIComponent(String(page))}&limit=${encodeURIComponent(String(limit))}`,
      { method: 'GET' },
      token,
    ),

  cancelRide: (token: string, rideId: string, body: RiderRideCancelBody, idempotencyKey: string) =>
    mutate<{ ok?: boolean; ride?: RideView; feePaise?: number; refundDuePaise?: number }>(
      token,
      `/rider/rides/${encodeURIComponent(rideId)}/cancel`,
      body,
      idempotencyKey,
    ),
};
