// Phase 3 integrity: QR/handshake codes are SERVER-ISSUED ONLY.
// No deterministic seed, no local PK-/RT- prefix acceptance.
// Every verification goes through the backend (`POST /subscriptions/qr-verify`).
import { api } from '@/lib/api-client';

export interface StageTokens {
  pickupToken: string;
  pickupPassCode: string;
  returnToken: string;
  returnPassCode: string;
}

/**
 * @deprecated Deterministic local token generation removed (Phase 3).
 * Tokens are issued by the server at booking/subscription creation.
 * Returns empty placeholders so legacy call sites render nothing secret.
 */
export function getStageTokens(_bookingNumber: string, _createdAt?: string): StageTokens {
  return { pickupToken: '', pickupPassCode: '', returnToken: '', returnPassCode: '' };
}

export interface HandshakeResult {
  valid: boolean;
  error?: string;
  verifiedToken?: string;
  isAlreadyVerified?: boolean;
}

/**
 * Server-only handshake verification. Never accepts a code locally —
 * always calls `POST /subscriptions/qr-verify` with the raw code.
 */
export async function validateHandshakeCode(
  inputCode: string,
  isReturnStage?: boolean,
  _bookingNumber?: string,
  _createdAt?: string,
  _isCompleted?: boolean,
): Promise<HandshakeResult> {
  const code = (inputCode || '').trim();
  if (!code) {
    return { valid: false, error: 'Please enter a pass code or scan a QR code.' };
  }
  const purpose: 'pickup' | 'return' = isReturnStage ? 'return' : 'pickup';

  const customerRoute =
    typeof window !== 'undefined' && window.location.pathname.startsWith('/customer');
  if (customerRoute) {
    try {
      const { data } = await api.post<any>('/portal/bookings/qr-verify', { qrPassCode: code, purpose });
      const body = (data as any)?.data ?? data;
      if (body?.valid) return { valid: true, verifiedToken: code };
    } catch (err: any) {
      return { valid: false, error: err?.message || 'Invalid or expired QR pass code.' };
    }
    return { valid: false, error: 'Invalid or expired QR pass code.' };
  }

  // 1. Try booking QR pass verification first
  try {
    const { data } = await api.post<any>('/bookings/qr-verify', { qrPassCode: code, purpose });
    const body = (data as any)?.data ?? data;
    if (body?.valid) {
      return { valid: true, verifiedToken: code };
    }
  } catch (err: any) {
    // 2. If not found under bookings, try CaaS subscription QR pass verification
    try {
      const { data } = await api.post<any>('/subscriptions/qr-verify', { qrPassCode: code, purpose });
      const body = (data as any)?.data ?? data;
      if (body?.valid) {
        return { valid: true, verifiedToken: code };
      }
    } catch {
      /* both endpoints rejected the code */
    }

    const status = err?.status;
    if (status === 404) {
      return { valid: false, error: 'Invalid or expired QR pass code.' };
    }
    return { valid: false, error: err?.message || 'QR verification failed. Please retry.' };
  }

  return { valid: false, error: 'Invalid or expired QR pass code.' };
}
