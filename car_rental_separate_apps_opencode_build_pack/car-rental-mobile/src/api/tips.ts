import { api } from './client';

export type TipPaymentMode = 'upi' | 'card' | 'cash' | 'wallet';

export const TIP_PRESETS_PAISE = [1000, 2000, 3000, 5000] as const;

export type RideTipRecord = {
  rideId: string;
  riderId: string;
  amountPaise: number;
  paymentMode: TipPaymentMode;
  status: 'pending' | 'paid' | 'failed';
  platformFeePaise: number;
};

export async function getRideTip(rideId: string): Promise<{ tip: RideTipRecord | null }> {
  return api(`/rides/${encodeURIComponent(rideId)}/tip`);
}

export async function submitRideTip(
  rideId: string,
  payload: {
    riderId: string;
    amountPaise: number;
    paymentMode?: TipPaymentMode;
    idempotencyKey?: string;
    note?: string;
  },
): Promise<{ tip: RideTipRecord; duplicate: boolean }> {
  return api(`/rides/${encodeURIComponent(rideId)}/tip`, {
    method: 'POST',
    body: {
      paymentMode: 'upi',
      ...payload,
    },
  });
}
