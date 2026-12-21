import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AuditLogService } from '../../common/audit/audit-log.service';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { decryptValue, encryptValue } from '../../common/security/field-encryption';
import { Rider } from '../../delivery/riders/schemas/rider.schema';
import type { RiderLinkedAccountOnboardDto } from '../contracts/rider-ride.dto';
import {
  deriveRideLinkedAccountStatus,
  evaluateRideLinkedAccountReadiness,
  parseRideLinkedAccountInput,
  type RideLinkedAccountKycViewStatus,
  type RideLinkedAccountProviderState,
  type RideLinkedAccountReadiness,
} from './ride-linked-account.rules';
import { RidesPayoutProviderService } from './ride-payout-provider';
import { resolveRidePayoutProviderSelection } from './ride-payout-provider.rules';
import {
  findOneAndUpdateLean,
  findOneLean,
  normalizeNow,
} from '../rides/ride-store.utils';
import type { RideRiderPrincipal } from '../security/ride-rider-auth';
import {
  RiderLinkedAccount,
  type RiderLinkedAccountDocument,
} from './schemas/rider-linked-account.schema';
import type { RideLinkedAccountStatus } from '../contracts/ride-domain';

/**
 * Local Rides rider linked account onboarding + status service (Phase 5.1).
 *
 * - Onboards bank/UPI destinations through the configured payout provider and
 *   records the provider-reported KYC status.
 * - Stores sensitive identifiers encrypted and only masked destination/holder
 *   values in DTOs and audits.
 * - Fails closed when the provider is missing/misconfigured/failed in
 *   production (`503 RIDE_PAYOUT_PROVIDER_UNAVAILABLE`, no state change) and
 *   when readiness is evaluated without a verified live linked account.
 * - Does not execute payouts or split settlement (Phase 5.2+/5.3).
 */

export const RIDE_LINKED_ACCOUNT_AUDIT_ACTIONS = {
  onboarded: 'rides.linked_account.onboarded',
} as const;

export interface RideLinkedAccountOptions {
  env?: NodeJS.ProcessEnv;
  now?: Date;
}

export interface RideLinkedAccountPayoutReadiness extends RideLinkedAccountReadiness {
  provider?: string;
  providerAccountId?: string;
}

export interface RiderLinkedAccountDtoShape {
  riderId: string;
  status: RideLinkedAccountStatus;
  kycStatus: RideLinkedAccountKycViewStatus;
  payoutReady: boolean;
  blockers: string[];
  method?: string;
  destinationMasked?: string;
  accountHolderNameMasked?: string;
  provider?: string;
  providerAccountId?: string;
  live?: boolean;
  devMode?: boolean;
  disclosure?: string;
  kycVerifiedAt?: string;
  kycRejectionReason?: string;
  createdAt?: string;
  updatedAt?: string;
}

function clean(value: unknown, label: string): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) throw new BadRequestException(`${label} is required`);
  return text;
}

function iso(value: unknown): string | undefined {
  if (!value) return undefined;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
}

function actorIdOf(user: AuthUser): string {
  return String((user as any)?.sub ?? (user as any)?.id ?? (user as any)?._id ?? (user as any)?.email ?? 'admin');
}

@Injectable()
export class RideLinkedAccountService {
  constructor(
    @InjectModel(RiderLinkedAccount.name)
    private readonly accounts: Model<RiderLinkedAccountDocument>,
    private readonly payoutProvider: RidesPayoutProviderService,
    @Optional() @InjectModel(Rider.name) private readonly riders?: Model<any>,
    @Optional() private readonly audit?: AuditLogService,
  ) {}

  private async writeAudit(entry: any): Promise<void> {
    if (!this.audit) return;
    try {
      await this.audit.write(entry);
    } catch {
      /* audit best-effort in unit harness */
    }
  }

  private riderCompanyId(rider: RideRiderPrincipal): string {
    const companyId = String((rider as any)?.companyId ?? '').trim();
    if (!companyId) {
      throw new ForbiddenException({ code: 'RIDE_FORBIDDEN', message: 'No company scope' });
    }
    return companyId;
  }

  private riderIdOf(rider: RideRiderPrincipal): string {
    return clean((rider as any)?.riderId, 'riderId');
  }

  private adminCompanyId(user: AuthUser): string {
    const companyId = String(user?.companyId ?? '').trim();
    if (!companyId) throw new ForbiddenException({ code: 'RIDE_FORBIDDEN', message: 'No company scope' });
    return companyId;
  }

  private async assertRiderExists(companyId: string, riderId: string): Promise<void> {
    if (!this.riders) return;
    const rider = await findOneLean(this.riders, { companyId, riderId });
    if (!rider) {
      throw new NotFoundException({ code: 'RIDER_NOT_FOUND', message: 'Rider not found', riderId });
    }
  }

  private providerStateOf(env: NodeJS.ProcessEnv): RideLinkedAccountProviderState {
    const selection = resolveRidePayoutProviderSelection(env);
    return selection.ok
      ? { ok: true, live: selection.live === true, devMode: selection.devMode === true }
      : { ok: false, reasonCode: selection.reasonCode || 'PAYOUT_PROVIDER_NOT_CONFIGURED' };
  }

  /** Safe DTO projection: masked destination + KYC/readiness only, never raw identifiers. */
  toDto(
    riderId: string,
    row: Record<string, any> | null | undefined,
    env: NodeJS.ProcessEnv = process.env,
  ): RiderLinkedAccountDtoShape {
    const readiness = evaluateRideLinkedAccountReadiness(row, this.providerStateOf(env));
    const base: RiderLinkedAccountDtoShape = {
      riderId,
      status: readiness.status,
      kycStatus: readiness.kycStatus,
      payoutReady: readiness.ready,
      blockers: readiness.blockers,
    };
    if (!row) return base;
    return {
      ...base,
      ...(row.method ? { method: String(row.method) } : {}),
      ...(row.destinationMasked ? { destinationMasked: String(row.destinationMasked) } : {}),
      ...(row.accountHolderNameMasked
        ? { accountHolderNameMasked: String(row.accountHolderNameMasked) }
        : {}),
      ...(row.provider ? { provider: String(row.provider) } : {}),
      ...(row.providerAccountId ? { providerAccountId: String(row.providerAccountId) } : {}),
      live: row.live === true,
      devMode: row.devMode === true,
      ...(row.disclosure ? { disclosure: String(row.disclosure) } : {}),
      ...(iso(row.kycVerifiedAt) ? { kycVerifiedAt: iso(row.kycVerifiedAt) } : {}),
      ...(row.kycRejectionReason ? { kycRejectionReason: String(row.kycRejectionReason) } : {}),
      ...(iso(row.createdAt) ? { createdAt: iso(row.createdAt) } : {}),
      ...(iso(row.updatedAt) ? { updatedAt: iso(row.updatedAt) } : {}),
    };
  }

  /**
   * Rider POST /rider/rides/linked-account.
   * Validates input, calls the configured provider, then upserts the encrypted
   * linked-account row. Provider failures leave any existing row untouched.
   */
  async onboard(
    rider: RideRiderPrincipal,
    dto: RiderLinkedAccountOnboardDto | Record<string, any>,
    options: RideLinkedAccountOptions = {},
  ): Promise<RiderLinkedAccountDtoShape> {
    const companyId = this.riderCompanyId(rider);
    const riderId = this.riderIdOf(rider);
    const parsed = parseRideLinkedAccountInput(dto);
    await this.assertRiderExists(companyId, riderId);
    const env = options.env ?? process.env;
    const now = normalizeNow(options.now);

    const resolved = this.payoutProvider.assertAvailable(env);
    const existing = await findOneLean(this.accounts, { companyId, riderId });
    if (
      existing &&
      existing.destinationFingerprint === parsed.fingerprint &&
      existing.provider === resolved.providerName &&
      existing.live === true &&
      existing.devMode !== true &&
      existing.kycStatus === 'verified'
    ) {
      return this.toDto(riderId, existing, env);
    }

    const result = await this.payoutProvider.onboardLinkedAccount({
      companyId,
      riderId,
      method: parsed.method,
      accountHolderName: parsed.accountHolderName,
      ...(parsed.bankAccountNumber ? { bankAccountNumber: parsed.bankAccountNumber } : {}),
      ...(parsed.ifscCode ? { ifscCode: parsed.ifscCode } : {}),
      ...(parsed.upiId ? { upiId: parsed.upiId } : {}),
      fingerprint: parsed.fingerprint,
      idempotencyKey: `ride_linked_account:${companyId}:${riderId}:${parsed.fingerprint}`,
      env,
      now,
    });
    const status = deriveRideLinkedAccountStatus(result.kycStatus);

    const set: Record<string, any> = {
      provider: result.provider,
      providerAccountId: result.providerAccountId,
      method: parsed.method,
      accountHolderName: String(encryptValue(parsed.accountHolderName)),
      destinationMasked: parsed.destinationMasked,
      accountHolderNameMasked: parsed.accountHolderNameMasked,
      destinationFingerprint: parsed.fingerprint,
      kycStatus: result.kycStatus,
      status,
      live: result.live === true,
      devMode: result.devMode === true,
      disclosure: result.disclosure,
      updatedBy: riderId,
      updatedAt: now,
    };
    const unset: Record<string, any> = {};
    if (parsed.method === 'bank') {
      set.bankAccountNumber = String(encryptValue(parsed.bankAccountNumber));
      set.ifscCode = String(encryptValue(parsed.ifscCode));
      unset.upiId = 1;
    } else {
      set.upiId = String(encryptValue(parsed.upiId));
      unset.bankAccountNumber = 1;
      unset.ifscCode = 1;
    }
    if (result.kycStatus === 'verified') {
      set.kycVerifiedAt = existing?.kycVerifiedAt ?? now;
      unset.kycRejectionReason = 1;
    } else {
      unset.kycVerifiedAt = 1;
      if (result.kycStatus === 'rejected' && result.kycRejectionReason) {
        set.kycRejectionReason = result.kycRejectionReason;
      } else {
        unset.kycRejectionReason = 1;
      }
    }

    const update: Record<string, any> = {
      $set: set,
      ...(Object.keys(unset).length ? { $unset: unset } : {}),
      $setOnInsert: { createdAt: now, createdBy: riderId, version: 0 },
      $inc: { version: 1 },
    };
    let row: Record<string, any> | null = null;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      try {
        row = await findOneAndUpdateLean(
          this.accounts,
          { companyId, riderId },
          update,
          { upsert: true, new: true },
        );
        if (row) break;
      } catch (error: any) {
        if (error?.code !== 11000 && !error?.keyPattern) throw error;
      }
    }
    if (!row) row = await findOneLean(this.accounts, { companyId, riderId });

    const before = existing
      ? {
          method: existing.method,
          destinationMasked: existing.destinationMasked,
          kycStatus: existing.kycStatus,
          status: existing.status,
          provider: existing.provider,
          live: existing.live === true,
          devMode: existing.devMode === true,
        }
      : null;
    const after = {
      method: parsed.method,
      destinationMasked: parsed.destinationMasked,
      accountHolderNameMasked: parsed.accountHolderNameMasked,
      kycStatus: result.kycStatus,
      status,
      provider: result.provider,
      providerAccountId: result.providerAccountId,
      live: result.live === true,
      devMode: result.devMode === true,
    };
    await this.writeAudit({
      companyId,
      actorId: riderId,
      action: RIDE_LINKED_ACCOUNT_AUDIT_ACTIONS.onboarded,
      entity: 'rides.linked_account',
      entityId: riderId,
      before,
      after,
    });

    return this.toDto(riderId, row, env);
  }

  /** Rider GET /rider/rides/linked-account. Missing row returns fail-closed status view. */
  async getMyLinkedAccount(
    rider: RideRiderPrincipal,
    options: RideLinkedAccountOptions = {},
  ): Promise<RiderLinkedAccountDtoShape> {
    const companyId = this.riderCompanyId(rider);
    const riderId = this.riderIdOf(rider);
    await this.assertRiderExists(companyId, riderId);
    const row = await findOneLean(this.accounts, { companyId, riderId });
    return this.toDto(riderId, row, options.env ?? process.env);
  }

  /** Admin GET /admin/rides/riders/:riderId/linked-account (masked status view). */
  async getAdminLinkedAccount(
    user: AuthUser,
    riderIdInput: string,
    options: RideLinkedAccountOptions = {},
  ): Promise<RiderLinkedAccountDtoShape> {
    const companyId = this.adminCompanyId(user);
    const riderId = clean(riderIdInput, 'riderId');
    await this.assertRiderExists(companyId, riderId);
    const row = await findOneLean(this.accounts, { companyId, riderId });
    return this.toDto(riderId, row, options.env ?? process.env);
  }

  /** Tenant-scoped payout readiness (missing/unverified/dev => ready:false). */
  async getPayoutReadiness(
    companyIdInput: string,
    riderIdInput: string,
    options: RideLinkedAccountOptions = {},
  ): Promise<RideLinkedAccountPayoutReadiness> {
    const companyId = clean(companyIdInput, 'companyId');
    const riderId = clean(riderIdInput, 'riderId');
    const env = options.env ?? process.env;
    const row = await findOneLean(this.accounts, { companyId, riderId });
    const readiness = evaluateRideLinkedAccountReadiness(row, this.providerStateOf(env));
    return {
      ...readiness,
      ...(row?.provider ? { provider: String(row.provider) } : {}),
      ...(row?.providerAccountId ? { providerAccountId: String(row.providerAccountId) } : {}),
    };
  }

  /**
   * Internal-only decrypted payout destination for the approved manual batch
   * payout path (Phase 5.6). Enforces the same fail-closed readiness gate and
   * returns raw bank/UPI fields only to the server-side payout adapter call;
   * callers must never log or serialize this object into APIs/audits.
   */
  async resolveProviderPayoutDestination(
    companyIdInput: string,
    riderIdInput: string,
    options: RideLinkedAccountOptions = {},
  ): Promise<{
    provider: string;
    providerAccountId: string;
    method: 'bank' | 'upi';
    destination: {
      accountHolderName: string;
      bankAccountNumber?: string;
      ifscCode?: string;
      upiId?: string;
    };
    destinationMasked?: string;
    accountHolderNameMasked?: string;
  }> {
    const companyId = clean(companyIdInput, 'companyId');
    const riderId = clean(riderIdInput, 'riderId');
    const readiness = await this.assertPayoutReady(companyId, riderId, options);
    const row = await findOneLean(this.accounts, { companyId, riderId });
    if (!row) {
      throw new ServiceUnavailableException({
        code: 'RIDE_PAYOUT_PROVIDER_UNAVAILABLE',
        reasonCode: 'LINKED_ACCOUNT_MISSING',
        message: 'Rider linked payout account is missing',
      });
    }
    const method = String(row.method ?? '').trim().toLowerCase();
    if (method !== 'bank' && method !== 'upi') {
      throw new ServiceUnavailableException({
        code: 'RIDE_PAYOUT_PROVIDER_UNAVAILABLE',
        reasonCode: 'PAYOUT_DESTINATION_INVALID',
        message: 'Rider linked payout account method is invalid',
      });
    }
    const accountHolderName = String(decryptValue(row.accountHolderName) ?? '').trim();
    if (!accountHolderName) {
      throw new ServiceUnavailableException({
        code: 'RIDE_PAYOUT_PROVIDER_UNAVAILABLE',
        reasonCode: 'PAYOUT_DESTINATION_MISSING',
        message: 'Rider linked payout destination is incomplete',
      });
    }
    if (method === 'bank') {
      const bankAccountNumber = String(decryptValue(row.bankAccountNumber) ?? '').trim();
      const ifscCode = String(decryptValue(row.ifscCode) ?? '').trim().toUpperCase();
      if (!bankAccountNumber || !ifscCode) {
        throw new ServiceUnavailableException({
          code: 'RIDE_PAYOUT_PROVIDER_UNAVAILABLE',
          reasonCode: 'PAYOUT_DESTINATION_MISSING',
          message: 'Rider linked bank payout destination is incomplete',
        });
      }
      return {
        provider: String(readiness.provider ?? row.provider ?? ''),
        providerAccountId: String(readiness.providerAccountId ?? row.providerAccountId ?? ''),
        method: 'bank',
        destination: {
          accountHolderName,
          bankAccountNumber,
          ifscCode,
        },
        ...(row.destinationMasked ? { destinationMasked: String(row.destinationMasked) } : {}),
        ...(row.accountHolderNameMasked
          ? { accountHolderNameMasked: String(row.accountHolderNameMasked) }
          : {}),
      };
    }
    const upiId = String(decryptValue(row.upiId) ?? '').trim();
    if (!upiId) {
      throw new ServiceUnavailableException({
        code: 'RIDE_PAYOUT_PROVIDER_UNAVAILABLE',
        reasonCode: 'PAYOUT_DESTINATION_MISSING',
        message: 'Rider linked UPI payout destination is incomplete',
      });
    }
    return {
      provider: String(readiness.provider ?? row.provider ?? ''),
      providerAccountId: String(readiness.providerAccountId ?? row.providerAccountId ?? ''),
      method: 'upi',
      destination: {
        accountHolderName,
        upiId,
      },
      ...(row.destinationMasked ? { destinationMasked: String(row.destinationMasked) } : {}),
      ...(row.accountHolderNameMasked
        ? { accountHolderNameMasked: String(row.accountHolderNameMasked) }
        : {}),
    };
  }

  /**
   * Fail-closed gate for payout/split operations: missing account, unverified
   * KYC, dev adapter or an unavailable current provider blocks with
   * 503 RIDE_PAYOUT_PROVIDER_UNAVAILABLE and a reasonCode/blockers list.
   */
  async assertPayoutReady(
    companyIdInput: string,
    riderIdInput: string,
    options: RideLinkedAccountOptions = {},
  ): Promise<RideLinkedAccountPayoutReadiness> {
    const readiness = await this.getPayoutReadiness(companyIdInput, riderIdInput, options);
    if (!readiness.ready) {
      throw new ServiceUnavailableException({
        code: 'RIDE_PAYOUT_PROVIDER_UNAVAILABLE',
        reasonCode: readiness.blockers[0] || 'LINKED_ACCOUNT_NOT_READY',
        message: 'Rider linked account is not ready for payouts',
        blockers: readiness.blockers,
      });
    }
    return readiness;
  }
}
