import { createHash } from 'node:crypto';
import type {
  ApiSathiFaceLivenessRequest,
  ApiSathiFaceMatchRequest,
  ApiSathiResponse,
} from './api-sathi.client';
import { ApiSathiClient } from './api-sathi.client';
import type {
  BankOrUpiVerificationInput,
  BankVerificationResult,
  DigiLockerCompletionResult,
  DigiLockerSessionCompleteInput,
  DigiLockerSessionStartInput,
  DigiLockerSessionStartResult,
  IVerificationProvider,
  VerificationResult,
} from './verification-provider.interface';

function opaqueRef(prefix: string, basis: string): string {
  return `${prefix}_${createHash('sha256').update(basis).digest('hex').slice(0, 16)}`;
}

/**
 * API Sathi Captain KYC provider adapter.
 *
 * Covers Vehicle RC (`vehicle-rc-v1`), Driving Licence (`driving-license-v1`),
 * Aadhaar DigiLocker (`aadhaar-digilocker-init-v1` + `fetch-v1`), and optional
 * Face Match (`face-match-v1`) / Liveness (`face-liveness-v1`).
 *
 * Never logs or returns raw document numbers in `providerRefId`.
 */
export class ApiSathiVerificationProvider implements IVerificationProvider {
  readonly name = 'api-sathi';
  readonly live: boolean;

  constructor(private readonly client: ApiSathiClient) {
    this.live = client.isLiveKey;
  }

  async verifyRc(input: { rcNumber: string; holderName?: string }): Promise<VerificationResult> {
    const res = await this.client.verifyVehicleRc({ rc_number: input.rcNumber });
    if (!res.ok) {
      return {
        verified: false,
        provider: this.name,
        reasonCode: res.errorCode ?? 'RC_VENDOR_ERROR',
      };
    }

    const body: any = res.data ?? {};
    const verified =
      body.verified === true || String(body.result_code ?? '') === '101';
    if (!verified) {
      return {
        verified: false,
        provider: this.name,
        reasonCode: body.result_code ? `RC_RESULT_${body.result_code}` : 'RC_NOT_VERIFIED',
      };
    }

    const holderName =
      body.data?.owner_name ??
      body.owner_name ??
      body.data?.holder_name ??
      input.holderName;

    return {
      verified: true,
      provider: this.name,
      providerRefId: opaqueRef('apisathi_rc', res.requestId ?? String(input.rcNumber)),
      ...(holderName ? { holderName: String(holderName) } : {}),
      cardDetails: {
        regNo: body.reg_no ?? body.rc_number ?? body.data?.reg_no ?? null,
        ownerName: holderName ?? null,
        ownerFatherName: body.owner_father_name ?? null,
        ownerCount: body.owner_count ?? null,
        maker: body.maker ?? null,
        model: body.model ?? null,
        status: body.status ?? null,
        statusAsOn: body.status_as_on ?? null,
        fuelType: body.fuel_type ?? null,
        vehicleCategory: body.vehicle_category ?? null,
        vehicleClass: body.vehicle_class ?? null,
        vehicleColour: body.vehicle_colour ?? null,
        normsType: body.norms_type ?? null,
        seatCapacity: body.seat_capacity ?? null,
        cubicCapacity: body.cubic_capacity ?? null,
        manufacturingMonthYear: body.manufacturing_month_year ?? null,
        isCommercial: typeof body.is_commercial === 'boolean' ? body.is_commercial : null,
        rtoCode: body.rto_code ?? null,
        regAuthority: body.reg_authority ?? null,
        regDate: body.reg_date ?? null,
        chassis: body.chassis ?? null,
        engine: body.engine ?? null,
        fitnessUpto: body.fitness_upto ?? null,
        rcExpiryDate: body.rc_expiry_date ?? null,
        insuranceUpto: body.insurance_upto ?? null,
        insuranceCompany: body.insurance_company ?? null,
        insurancePolicyNumber: body.insurance_policy_number ?? null,
        puccUpto: body.pucc_upto ?? null,
        puccNumber: body.pucc_number ?? null,
        taxUpto: body.tax_upto ?? null,
        financed: typeof body.financed === 'boolean' ? body.financed : null,
        financer: body.financer ?? null,
        permitType: body.permit_type ?? null,
        permitNumber: body.permit_number ?? null,
        permitValidUpto: body.permit_valid_upto ?? null,
        permitRegion: body.permit_region ?? null,
        nationalPermitNumber: body.national_permit_number ?? null,
        nationalPermitUpto: body.national_permit_upto ?? null,
        presentAddress: body.present_address ?? null,
      },
    };
  }

  async verifyDl(input: {
    dlNumber: string;
    dob?: string;
    holderName?: string;
  }): Promise<VerificationResult> {
    const dob = String(input.dob ?? '').trim();
    if (!dob) {
      return {
        verified: false,
        provider: this.name,
        reasonCode: 'DL_DOB_REQUIRED',
      };
    }

    const res = await this.client.verifyDrivingLicense({
      dl_number: input.dlNumber,
      dob,
    });
    if (!res.ok) {
      return {
        verified: false,
        provider: this.name,
        reasonCode:
          res.status === 404 ? 'DL_NOT_FOUND' : (res.errorCode ?? 'DL_VENDOR_ERROR'),
      };
    }

    const body: any = res.data ?? {};
    const verified = body.verified !== false;
    if (!verified) {
      return {
        verified: false,
        provider: this.name,
        reasonCode: body.result_code ? `DL_RESULT_${body.result_code}` : 'DL_NOT_VERIFIED',
      };
    }

    const holderName =
      body.data?.name ??
      body.name ??
      body.data?.holder_name ??
      body.holder_name ??
      input.holderName;

    return {
      verified: true,
      provider: this.name,
      providerRefId: opaqueRef('apisathi_dl', res.requestId ?? String(input.dlNumber)),
      ...(holderName ? { holderName: String(holderName) } : {}),
      cardDetails: {
        dlNumber: body.dl_number ?? body.data?.dl_number ?? null,
        name: holderName ?? null,
        fatherOrHusbandName:
          body.father_or_husband_name ?? body.vehicle_classes?.father_or_husband_name ?? null,
        dob: body.dob ?? dob,
        status: body.status ?? body.vehicle_classes?.status ?? null,
        bloodGroup: body.blood_group ?? null,
        state: body.state ?? null,
        address: body.address ?? body.vehicle_classes?.address ?? null,
        dateOfIssue: body.date_of_issue ?? body.vehicle_classes?.date_of_issue ?? null,
        nonTransportValidTo: body.dl_validity?.non_transport?.to ?? null,
        transportValidTo: body.dl_validity?.transport?.to ?? null,
      },
    };
  }

  async startDigiLockerSession(
    input: DigiLockerSessionStartInput,
  ): Promise<DigiLockerSessionStartResult> {
    if (!input.mobile && !input.emailId) {
      throw new Error('DIGILOCKER_CONTACT_REQUIRED');
    }

    const res = await this.client.initAadhaarDigiLocker({
      uid: String(input.captainId),
      mobile: input.mobile,
      emailId: input.emailId,
      firstName: input.firstName,
      lastName: input.lastName,
      redirectionUrl: input.redirectionUrl,
    });

    if (!res.ok) {
      throw new Error(res.errorCode ?? 'DIGILOCKER_INIT_FAILED');
    }

    const body: any = res.data ?? {};
    const sessionId = String(body.data?.transaction_id ?? body.transaction_id ?? '');
    const redirectUrl = String(body.data?.kyc_url ?? body.kyc_url ?? '');
    if (!sessionId || !redirectUrl) {
      throw new Error('DIGILOCKER_INIT_INVALID_RESPONSE');
    }

    return {
      sessionId,
      redirectUrl,
      providerRefId: opaqueRef('apisathi_dg_init', sessionId),
      provider: this.name,
    };
  }

  async completeDigiLockerSession(
    input: DigiLockerSessionCompleteInput,
  ): Promise<DigiLockerCompletionResult> {
    const res = await this.client.fetchAadhaarDigiLocker({
      transaction_id: input.sessionId,
    });
    if (!res.ok) {
      return {
        verified: false,
        provider: this.name,
        reasonCode: res.errorCode ?? 'DIGILOCKER_FETCH_FAILED',
      };
    }

    const body: any = res.data ?? {};
    const holderName = body.data?.name ?? body.name;
    return {
      verified: true,
      provider: this.name,
      providerRefId: opaqueRef('apisathi_dg_verified', String(input.sessionId)),
      ...(holderName ? { holderName: String(holderName) } : {}),
      cardDetails: {
        name: holderName ?? null,
        dob: body.dob ?? body.data?.dob ?? null,
        gender: body.gender ?? body.data?.gender ?? null,
        maskedAadhaar: body.masked_aadhaar ?? body.data?.masked_aadhaar ?? null,
        address: body.address ?? body.data?.address ?? null,
        status: body.status ?? body.data?.status ?? null,
      },
    };
  }

  async verifyBankOrUpi(input: BankOrUpiVerificationInput): Promise<BankVerificationResult> {
    if (input.method !== 'bank') {
      // upi-verification-v1 is still "coming soon" on API Sathi.
      throw new Error('KYC_PROVIDER_OPERATION_UNSUPPORTED');
    }
    const accountNumber = String(input.accountNumber ?? '').trim();
    const ifscCode = String(input.ifscCode ?? '').trim().toUpperCase();
    if (!accountNumber || !ifscCode) {
      return {
        verified: false,
        provider: this.name,
        reasonCode: 'BANK_DETAILS_REQUIRED',
      };
    }

    const res = await this.client.verifyBankAccount({
      account_number: accountNumber,
      ifsc: ifscCode,
    });
    if (!res.ok) {
      return {
        verified: false,
        provider: this.name,
        reasonCode: res.errorCode ?? 'BANK_VENDOR_ERROR',
      };
    }

    const body: any = res.data ?? {};
    const verified = body.verified === true;
    if (!verified) {
      return {
        verified: false,
        provider: this.name,
        reasonCode: body.result_code ? `BANK_RESULT_${body.result_code}` : 'BANK_NOT_VERIFIED',
      };
    }

    const holderName =
      body.data?.account_holder_name ??
      body.account_holder_name ??
      body.data?.holder_name ??
      input.accountHolderName;

    return {
      verified: true,
      provider: this.name,
      providerRefId: opaqueRef('apisathi_bank', res.requestId ?? `${ifscCode}:${accountNumber}`),
      ...(holderName ? { holderName: String(holderName) } : {}),
      cardDetails: {
        accountHolderName: holderName ?? null,
        ifscCode,
        accountMasked:
          accountNumber.length > 4
            ? `${'X'.repeat(Math.max(4, accountNumber.length - 4))}${accountNumber.slice(-4)}`
            : accountNumber,
        verified: true,
      },
    };
  }

  verifyFaceMatch(
    input: ApiSathiFaceMatchRequest,
    idempotencyKey?: string,
  ): Promise<ApiSathiResponse> {
    return this.client.matchFaces(input, idempotencyKey);
  }

  verifyFaceLiveness(
    input: ApiSathiFaceLivenessRequest,
    idempotencyKey?: string,
  ): Promise<ApiSathiResponse> {
    return this.client.checkFaceLiveness(input, idempotencyKey);
  }
}
