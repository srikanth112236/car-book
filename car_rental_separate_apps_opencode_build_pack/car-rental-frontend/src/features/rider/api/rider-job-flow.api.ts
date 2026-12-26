import { apiUrl } from '@/lib/api-client';
import { RiderApiError, newRiderIdempotencyKey } from './rider-availability.api';
import type {
  RiderCallSessionView,
  RiderChatMessageView,
  RiderChatThreadView,
  RiderJobActionAckView,
  RiderJobDetailView,
  RiderOfferAcceptView,
  RiderOfferView,
} from '../lib/rider-job-flow-view';

export { newRiderIdempotencyKey };
export { RiderApiError };

export interface RiderDeclineBody {
  reason: 'too_far' | 'vehicle_issue' | 'personal' | 'fare_too_low' | 'unsafe_item' | 'other';
  note?: string;
}

export interface RiderArriveBody {
  geo: { lat: number; lng: number };
  accuracyM: number;
}

export interface RiderPickupVerifyBody {
  otp: string;
  photoIds: string[];
  sealIntact?: boolean;
  note?: string;
  geo?: { lat: number; lng: number };
}

export interface RiderDeliverVerifyBody {
  otp: string;
  photoIds: string[];
  signatureId?: string;
  receiverName?: string;
  note?: string;
}

export interface RiderFailBody {
  reason:
    | 'customer_unreachable'
    | 'wrong_address'
    | 'prohibited_item'
    | 'oversized_item'
    | 'unsafe_condition'
    | 'accident'
    | 'vehicle_breakdown'
    | 'other';
  note?: string;
  photoIds?: string[];
}

export interface RiderRtoBody {
  reason: 'customer_unreachable' | 'customer_refused' | 'wrong_address' | 'payment_failed' | 'other';
  note?: string;
  photoIds?: string[];
}

export interface RiderChatSendBody {
  text: string;
  quickReply?: string;
}

export interface RiderCallSessionBody {
  purpose?: 'pickup' | 'drop' | 'support';
}

function riderJobRequest<T>(path: string, init: RequestInit, token: string): Promise<T> {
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
  return riderJobRequest<T>(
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
 * Rider offer / active-job flow API client (Chunk 5.8). Uses the rider
 * namespace bearer token provided by the caller (rider auth UI lands in Chunk
 * 5.10). All mutations require a caller-provided Idempotency-Key.
 */
export const riderJobFlowApi = {
  listOffers: (token: string) =>
    riderJobRequest<RiderOfferView[]>('/rider/offers', { method: 'GET' }, token),

  acceptOffer: (token: string, offerId: string, idempotencyKey: string) =>
    mutate<RiderOfferAcceptView>(
      token,
      `/rider/offers/${encodeURIComponent(offerId)}/accept`,
      {},
      idempotencyKey,
    ),

  declineOffer: (token: string, offerId: string, body: RiderDeclineBody, idempotencyKey: string) =>
    mutate<{ ok: boolean; id?: string; status?: string; message?: string }>(
      token,
      `/rider/offers/${encodeURIComponent(offerId)}/decline`,
      body,
      idempotencyKey,
    ),

  getActiveJob: async (token: string): Promise<RiderJobDetailView | null> => {
    try {
      return await riderJobRequest<RiderJobDetailView>('/rider/jobs/active', { method: 'GET' }, token);
    } catch (error) {
      if (error instanceof RiderApiError && error.status === 404 && error.code === 'NO_ACTIVE_JOB') {
        return null;
      }
      throw error;
    }
  },

  getJob: (token: string, jobId: string) =>
    riderJobRequest<RiderJobDetailView>(
      `/rider/jobs/${encodeURIComponent(jobId)}`,
      { method: 'GET' },
      token,
    ),

  markArrivedPickup: (token: string, jobId: string, body: RiderArriveBody, idempotencyKey: string) =>
    mutate<RiderJobActionAckView>(
      token,
      `/rider/jobs/${encodeURIComponent(jobId)}/arrived-pickup`,
      body,
      idempotencyKey,
    ),

  markArrivedDrop: (token: string, jobId: string, body: RiderArriveBody, idempotencyKey: string) =>
    mutate<RiderJobActionAckView>(
      token,
      `/rider/jobs/${encodeURIComponent(jobId)}/arrived-drop`,
      body,
      idempotencyKey,
    ),

  pickupVerify: (token: string, jobId: string, body: RiderPickupVerifyBody, idempotencyKey: string) =>
    mutate<RiderJobActionAckView>(
      token,
      `/rider/jobs/${encodeURIComponent(jobId)}/pickup-verify`,
      body,
      idempotencyKey,
    ),

  deliverVerify: (token: string, jobId: string, body: RiderDeliverVerifyBody, idempotencyKey: string) =>
    mutate<RiderJobActionAckView>(
      token,
      `/rider/jobs/${encodeURIComponent(jobId)}/deliver-verify`,
      body,
      idempotencyKey,
    ),

  failJob: (token: string, jobId: string, body: RiderFailBody, idempotencyKey: string) =>
    mutate<RiderJobActionAckView>(
      token,
      `/rider/jobs/${encodeURIComponent(jobId)}/fail`,
      body,
      idempotencyKey,
    ),

  submitRto: (token: string, jobId: string, body: RiderRtoBody, idempotencyKey: string) =>
    mutate<RiderJobActionAckView>(
      token,
      `/rider/jobs/${encodeURIComponent(jobId)}/rto`,
      body,
      idempotencyKey,
    ),

  getChatThread: (token: string, jobId: string) =>
    riderJobRequest<RiderChatThreadView>(
      `/rider/jobs/${encodeURIComponent(jobId)}/chat`,
      { method: 'GET' },
      token,
    ),

  sendChatMessage: (
    token: string,
    jobId: string,
    body: RiderChatSendBody,
    idempotencyKey: string,
  ) =>
    mutate<RiderChatMessageView>(
      token,
      `/rider/jobs/${encodeURIComponent(jobId)}/chat`,
      body,
      idempotencyKey,
    ),

  createCallSession: (
    token: string,
    jobId: string,
    body: RiderCallSessionBody,
    idempotencyKey: string,
  ) =>
    mutate<RiderCallSessionView>(
      token,
      `/rider/jobs/${encodeURIComponent(jobId)}/call-session`,
      body,
      idempotencyKey,
    ),
};
