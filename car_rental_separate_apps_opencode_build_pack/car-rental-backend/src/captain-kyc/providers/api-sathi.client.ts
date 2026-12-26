import { randomUUID } from 'node:crypto';

export const DEFAULT_APISATHI_BASE_URL = 'https://apisathi.in/gw/v1';
export const DEFAULT_APISATHI_TIMEOUT_MS = 25_000;

export interface ApiSathiConfig {
  baseUrl?: string;
  apiKey?: string;
  timeoutMs?: number;
  fetchFn?: typeof fetch;
}

export interface ApiSathiResponse<T = Record<string, any>> {
  ok: boolean;
  status: number;
  data?: T;
  errorCode?: string;
  errorMessage?: string;
  requestId?: string;
}

export interface ApiSathiVehicleRcRequest {
  rc_number: string;
}

export interface ApiSathiDrivingLicenseRequest {
  dl_number: string;
  dob: string; // DD/MM/YYYY
}

export interface ApiSathiDigiLockerInitRequest {
  uid: string;
  mobile?: string;
  emailId?: string;
  firstName?: string;
  lastName?: string;
  isSendOtp?: boolean;
  isHideExplanationScreen?: boolean;
  redirectionUrl?: string;
}

export interface ApiSathiDigiLockerFetchRequest {
  transaction_id: string;
}

export interface ApiSathiFaceMatchRequest {
  image1_base64?: string;
  image1_url?: string;
  image2_base64?: string;
  image2_url?: string;
  threshold?: number;
}

export interface ApiSathiFaceLivenessRequest {
  image_base64?: string;
  image_url?: string;
  threshold?: number;
}

export interface ApiSathiBankAccountRequest {
  account_number: string;
  ifsc: string;
}

export function normalizeApiSathiBaseUrl(raw?: string): string {
  const cleaned = String(raw ?? '').trim().replace(/\/+$/, '');
  return cleaned || DEFAULT_APISATHI_BASE_URL;
}

/**
 * Low-level HTTP client for API Sathi (`https://apisathi.in/gw/v1/<slug>/`).
 *
 * Conventions enforced:
 * - POST with JSON body and required trailing slash.
 * - Single auth header `X-API-Key` (never sends `X-Tenant-ID`).
 * - Optional `Idempotency-Key` UUID for 24h retry safety.
 * - Client timeout >= 20s (default 25s; upstream timeout is 15s).
 * - Never logs API keys, raw document numbers, Aadhaar, or biometric images.
 */
export class ApiSathiClient {
  private readonly configuredBaseUrl?: string;
  private readonly configuredApiKey?: string;
  private readonly timeoutMs: number;
  private readonly fetchFn: typeof fetch;

  constructor(config: ApiSathiConfig = {}) {
    this.configuredBaseUrl = config.baseUrl;
    this.configuredApiKey = config.apiKey;
    this.timeoutMs = Math.max(20_000, config.timeoutMs ?? DEFAULT_APISATHI_TIMEOUT_MS);
    this.fetchFn = config.fetchFn ?? fetch;
  }

  private get baseUrl(): string {
    return normalizeApiSathiBaseUrl(this.configuredBaseUrl ?? process.env.APISATHI_BASE_URL);
  }

  private get apiKey(): string {
    return String(this.configuredApiKey ?? process.env.APISATHI_API_KEY ?? '').trim();
  }

  get isConfigured(): boolean {
    return this.apiKey.length > 0;
  }

  get isLiveKey(): boolean {
    return this.apiKey.startsWith('live_');
  }

  async verifyVehicleRc(
    input: ApiSathiVehicleRcRequest,
    idempotencyKey?: string,
  ): Promise<ApiSathiResponse> {
    const payload: ApiSathiVehicleRcRequest = {
      rc_number: String(input.rc_number ?? '').trim().toUpperCase(),
    };
    return this.post('vehicle-rc-v1', payload, idempotencyKey);
  }

  async verifyDrivingLicense(
    input: ApiSathiDrivingLicenseRequest,
    idempotencyKey?: string,
  ): Promise<ApiSathiResponse> {
    const payload: ApiSathiDrivingLicenseRequest = {
      dl_number: String(input.dl_number ?? '').trim().toUpperCase().replace(/[\s-]+/g, ''),
      dob: String(input.dob ?? '').trim(),
    };
    return this.post('driving-license-v1', payload, idempotencyKey);
  }

  async initAadhaarDigiLocker(
    input: ApiSathiDigiLockerInitRequest,
    idempotencyKey?: string,
  ): Promise<ApiSathiResponse> {
    const payload: ApiSathiDigiLockerInitRequest = { uid: String(input.uid ?? '').trim() };
    if (input.mobile) payload.mobile = String(input.mobile).trim();
    if (input.emailId) payload.emailId = String(input.emailId).trim();
    if (input.firstName) payload.firstName = String(input.firstName).trim();
    if (input.lastName) payload.lastName = String(input.lastName).trim();
    if (typeof input.isSendOtp === 'boolean') payload.isSendOtp = input.isSendOtp;
    if (typeof input.isHideExplanationScreen === 'boolean') {
      payload.isHideExplanationScreen = input.isHideExplanationScreen;
    }
    if (input.redirectionUrl) payload.redirectionUrl = String(input.redirectionUrl).trim();
    return this.post('aadhaar-digilocker-init-v1', payload, idempotencyKey);
  }

  async fetchAadhaarDigiLocker(
    input: ApiSathiDigiLockerFetchRequest,
    idempotencyKey?: string,
  ): Promise<ApiSathiResponse> {
    const payload: ApiSathiDigiLockerFetchRequest = {
      transaction_id: String(input.transaction_id ?? '').trim(),
    };
    return this.post('aadhaar-digilocker-fetch-v1', payload, idempotencyKey);
  }

  async matchFaces(
    input: ApiSathiFaceMatchRequest,
    idempotencyKey?: string,
  ): Promise<ApiSathiResponse> {
    const payload: ApiSathiFaceMatchRequest = {};
    if (input.image1_base64) payload.image1_base64 = input.image1_base64;
    else if (input.image1_url) payload.image1_url = input.image1_url;
    if (input.image2_base64) payload.image2_base64 = input.image2_base64;
    else if (input.image2_url) payload.image2_url = input.image2_url;
    if (typeof input.threshold === 'number') payload.threshold = input.threshold;
    return this.post('face-match-v1', payload, idempotencyKey);
  }

  async checkFaceLiveness(
    input: ApiSathiFaceLivenessRequest,
    idempotencyKey?: string,
  ): Promise<ApiSathiResponse> {
    const payload: ApiSathiFaceLivenessRequest = {};
    if (input.image_base64) payload.image_base64 = input.image_base64;
    else if (input.image_url) payload.image_url = input.image_url;
    if (typeof input.threshold === 'number') payload.threshold = input.threshold;
    return this.post('face-liveness-v1', payload, idempotencyKey);
  }

  async verifyBankAccount(
    input: ApiSathiBankAccountRequest,
    idempotencyKey?: string,
  ): Promise<ApiSathiResponse> {
    const payload: ApiSathiBankAccountRequest = {
      account_number: String(input.account_number ?? '').trim(),
      ifsc: String(input.ifsc ?? '').trim().toUpperCase(),
    };
    return this.post('bank-account-v1', payload, idempotencyKey);
  }

  private async post<T = Record<string, any>>(
    slug: string,
    body: unknown,
    idempotencyKey?: string,
  ): Promise<ApiSathiResponse<T>> {
    if (!this.isConfigured) {
      return {
        ok: false,
        status: 503,
        errorCode: 'APISATHI_API_KEY_MISSING',
        errorMessage: 'APISATHI_API_KEY is not configured',
      };
    }

    const url = `${this.baseUrl}/${slug.replace(/^\/+|\/+$/g, '')}/`;
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-API-Key': this.apiKey,
      'Idempotency-Key': idempotencyKey || randomUUID(),
    };

    try {
      const response = await this.fetchFn(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeoutMs),
      });

      const requestId = response.headers.get('x-request-id') ?? undefined;
      let parsed: any;
      try {
        parsed = await response.json();
      } catch {
        parsed = undefined;
      }

      if (!response.ok) {
        return {
          ok: false,
          status: response.status,
          data: parsed,
          errorCode: parsed?.error?.code ?? parsed?.code ?? `HTTP_${response.status}`,
          errorMessage: parsed?.error?.message ?? parsed?.message ?? response.statusText,
          requestId,
        };
      }

      return {
        ok: true,
        status: response.status,
        data: parsed,
        requestId,
      };
    } catch (error: any) {
      const isTimeout = error?.name === 'TimeoutError' || error?.name === 'AbortError';
      return {
        ok: false,
        status: isTimeout ? 504 : 502,
        errorCode: isTimeout ? 'APISATHI_TIMEOUT' : 'APISATHI_NETWORK_ERROR',
        errorMessage: isTimeout ? 'API Sathi request timed out' : 'API Sathi request failed',
      };
    }
  }
}
