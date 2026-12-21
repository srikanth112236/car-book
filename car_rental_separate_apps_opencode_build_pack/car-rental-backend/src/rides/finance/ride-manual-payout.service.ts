import {
  ConflictException,
  ForbiddenException,
  Injectable,
  Optional,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { createHash, randomBytes } from 'node:crypto';
import { Model } from 'mongoose';
import { AuditLogService } from '../../common/audit/audit-log.service';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import {
  resolveRiderPayoutAdapter,
  type RiderPayoutAdapterItem,
} from '../../delivery/finance/rider-payout.adapter';
import type { RideManualPayoutBatchCreateDto } from '../contracts/admin-ride.dto';
import { RideZone } from '../zones/schemas/ride-zone.schema';
import {
  createDoc,
  findManyLean,
  findOneAndUpdateLean,
  findOneLean,
  normalizeNow,
} from '../rides/ride-store.utils';
import { MobilityLedgerService } from './mobility-ledger.service';
import { RIDE_LEDGER_REFERENCE_TYPES } from './mobility-ledger.rules';
import { RideLinkedAccountService } from './ride-linked-account.service';
import {
  RIDE_MANUAL_PAYOUT_ID_PREFIX,
  RIDE_MANUAL_PAYOUT_INVALID,
  assertRideManualPayoutApproved,
  deterministicRideManualPayoutBatchId,
  normalizeRideManualPayoutRequest,
  type NormalizedRideManualPayoutRequest,
} from './ride-launch-gating.rules';
import type {
  RideManualPayoutBatchDocument,
  RideManualPayoutBatchItem,
} from './schemas/ride-manual-payout-batch.schema';
import { RideManualPayoutBatch } from './schemas/ride-manual-payout-batch.schema';

/**
 * Local Rides manual batch payout path (Phase 5.6).
 *
 * Only available when BOTH:
 *  - the zone launchConfig enables `manualBatchPayout` and carries legal +
 *    finance approval refs, and
 *  - global env `RIDES_MANUAL_PAYOUT_LEGAL_APPROVAL_REF` +
 *    `RIDES_MANUAL_PAYOUT_FINANCE_APPROVAL_REF` are present.
 * Reuses the existing delivery rider payout adapter
 * (`rider-payout.adapter.ts`), derives each amount server-side from the
 * append-only ledger payable balance, sends raw destinations only inside the
 * outbound provider request (never stored/logged/returned) and posts one
 * `payout` ledger debit per paid item.
 */

function clean(value: unknown): string {
  return String(value ?? '').trim();
}

function actorIdOf(user: AuthUser): string {
  return (
    String(
      (user as any)?.sub ??
        (user as any)?.id ??
        (user as any)?._id ??
        (user as any)?.email ??
        'admin',
    ).trim() || 'admin'
  );
}

function iso(value: unknown): string | undefined {
  if (!value) return undefined;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
}

function errorReason(error: any, fallback: string): string {
  const response = typeof error?.getResponse === 'function' ? error.getResponse() ?? {} : {};
  return (
    clean(response?.reasonCode ?? response?.reason ?? response?.code ?? error?.code) ||
    fallback
  );
}

export interface RideManualPayoutOptions {
  now?: Date;
  env?: NodeJS.ProcessEnv;
  idempotencyKey?: string;
}

@Injectable()
export class RideManualPayoutService {
  constructor(
    @InjectModel(RideManualPayoutBatch.name)
    private readonly batches: Model<RideManualPayoutBatchDocument>,
    @Optional() @InjectModel(RideZone.name) private readonly zones?: Model<any>,
    @Optional() private readonly linkedAccounts?: RideLinkedAccountService,
    @Optional() private readonly ledger?: MobilityLedgerService,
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

  private adminCompanyId(user: AuthUser): string {
    const companyId = clean(user?.companyId);
    if (!companyId) {
      throw new ForbiddenException({ code: 'RIDE_FORBIDDEN', message: 'No company scope' });
    }
    return companyId;
  }

  toBatchDto(row: any): Record<string, any> {
    const items: any[] = Array.isArray(row?.items) ? row.items : [];
    return {
      batchId: String(row?.batchId ?? ''),
      zoneId: String(row?.zoneId ?? ''),
      method: String(row?.method ?? ''),
      status: String(row?.status ?? 'pending'),
      currency: 'INR',
      totalAmountPaise: Math.max(0, Math.trunc(Number(row?.totalAmountPaise) || 0)),
      riderCount: Math.max(0, Math.trunc(Number(row?.riderCount ?? items.length) || 0)),
      provider: String(row?.provider ?? ''),
      providerReference: String(row?.providerReference ?? ''),
      live: row?.live === true,
      devMode: row?.devMode === true || row?.live !== true,
      disclosure: String(row?.disclosure ?? ''),
      ...(row?.notes ? { notes: String(row.notes) } : {}),
      items: items.map((item) => ({
        itemId: String(item?.itemId ?? ''),
        riderId: String(item?.riderId ?? ''),
        amountPaise: Math.max(0, Math.trunc(Number(item?.amountPaise) || 0)),
        status: String(item?.status ?? row?.status ?? 'pending'),
        ...(item?.providerReference ? { providerReference: String(item.providerReference) } : {}),
        ...(item?.ledgerEntryId ? { ledgerEntryId: String(item.ledgerEntryId) } : {}),
        ...(item?.destinationMasked ? { destinationMasked: String(item.destinationMasked) } : {}),
        ...(item?.ledgerError ? { ledgerError: String(item.ledgerError) } : {}),
      })),
      ...(row?.ledgerPostError ? { ledgerPostError: String(row.ledgerPostError) } : {}),
      ...(iso(row?.createdAt) ? { createdAt: iso(row.createdAt) } : {}),
    };
  }

  async listBatches(
    user: AuthUser,
    options: { limit?: number } = {},
  ): Promise<Record<string, any>[]> {
    const companyId = this.adminCompanyId(user);
    if (!this.batches || typeof this.batches.find !== 'function') return [];
    const limit = Math.min(100, Math.max(1, Math.trunc(Number(options.limit) || 50)));
    const rows = await findManyLean(this.batches, { companyId }, undefined, {
      sort: { createdAt: -1 },
      limit,
    });
    return (rows ?? []).map((row: any) => this.toBatchDto(row));
  }

  async createBatch(
    user: AuthUser,
    dto: RideManualPayoutBatchCreateDto | Record<string, any>,
    options: RideManualPayoutOptions = {},
  ): Promise<Record<string, any>> {
    const companyId = this.adminCompanyId(user);
    const request: NormalizedRideManualPayoutRequest = normalizeRideManualPayoutRequest(dto);
    const now = normalizeNow(options.now);
    const env = options.env ?? process.env;
    const actorId = actorIdOf(user);
    if (!this.batches) {
      throw new ServiceUnavailableException({
        code: 'RIDE_MANUAL_PAYOUT_UNAVAILABLE',
        message: 'Manual payout storage is unavailable',
      });
    }
    if (!this.zones || typeof this.zones.findOne !== 'function') {
      throw new ServiceUnavailableException({
        code: 'RIDE_MANUAL_PAYOUT_UNAVAILABLE',
        message: 'Ride zones are unavailable for launch gating',
      });
    }
    if (!this.linkedAccounts || !this.ledger) {
      throw new ServiceUnavailableException({
        code: 'RIDE_MANUAL_PAYOUT_UNAVAILABLE',
        message: 'Manual payout dependencies are unavailable',
      });
    }

    const suppliedKey = clean(options.idempotencyKey);
    const idempotencyKey =
      suppliedKey ||
      `${RIDE_MANUAL_PAYOUT_ID_PREFIX}${Date.now().toString(36)}_${randomBytes(4).toString('hex')}`;
    const batchId = deterministicRideManualPayoutBatchId({
      companyId,
      zoneId: request.zoneId,
      method: request.method,
      riderIds: request.riderIds,
      idempotencyKey,
    });

    if (typeof this.batches.findOne === 'function') {
      const existingByKey = await findOneLean(this.batches, { companyId, idempotencyKey });
      if (existingByKey) {
        if (String(existingByKey.batchId) !== batchId) {
          throw new ConflictException({
            code: 'IDEMPOTENCY_KEY_REUSED',
            message: 'Idempotency-Key was already used with a different manual payout batch payload',
          });
        }
        return this.toBatchDto(existingByKey);
      }
      const existingByBatch = await findOneLean(this.batches, { companyId, batchId });
      if (existingByBatch) return this.toBatchDto(existingByBatch);
    }

    const zone = await findOneLean(this.zones, { companyId, zoneId: request.zoneId });
    if (!zone) {
      throw new UnprocessableEntityException({
        code: 'RIDE_ZONE_NOT_SERVICEABLE',
        reasonCode: 'ZONE_NOT_FOUND',
        message: 'Ride zone not found for manual payout',
        zoneId: request.zoneId,
      });
    }
    if (zone.active === false) {
      throw new UnprocessableEntityException({
        code: 'RIDE_ZONE_NOT_SERVICEABLE',
        reasonCode: 'ZONE_INACTIVE',
        message: 'Ride zone is inactive; manual payout is blocked',
        zoneId: request.zoneId,
      });
    }

    // Explicit per-zone + global legal/finance approval gate (always fail-closed).
    const approval = assertRideManualPayoutApproved(zone.launchConfig, env);

    const candidates: Array<{
      riderId: string;
      amountPaise: number;
      resolved: Awaited<
        ReturnType<RideLinkedAccountService['resolveProviderPayoutDestination']>
      >;
    }> = [];
    const skippedRiderIds: string[] = [];
    for (const riderId of request.riderIds) {
      const balance = await this.ledger.getBalance(companyId, riderId);
      const payablePaise = Math.max(0, Math.trunc(Number(balance?.payablePaise) || 0));
      if (payablePaise <= 0) {
        skippedRiderIds.push(riderId);
        continue;
      }
      const resolved = await this.linkedAccounts.resolveProviderPayoutDestination(
        companyId,
        riderId,
        { env, now },
      );
      if (resolved.method !== request.method) {
        throw new UnprocessableEntityException({
          code: RIDE_MANUAL_PAYOUT_INVALID,
          reasonCode: 'METHOD_MISMATCH',
          message: `Linked account method '${resolved.method}' does not match requested payout method '${request.method}' for rider ${riderId}`,
          riderId,
          requestedMethod: request.method,
          linkedAccountMethod: resolved.method,
        });
      }
      candidates.push({ riderId, amountPaise: payablePaise, resolved });
    }

    if (candidates.length === 0) {
      throw new UnprocessableEntityException({
        code: RIDE_MANUAL_PAYOUT_INVALID,
        reasonCode: 'NO_PAYABLE_BALANCE',
        message: 'No selected rider has a positive payable ledger balance',
        skippedRiderIds,
      });
    }

    const itemIdFor = (riderId: string): string => {
      const digest = createHash('sha256')
        .update(`${batchId}|${riderId}`)
        .digest('hex')
        .slice(0, 16);
      return `rmpi_${digest}`;
    };
    let totalAmountPaise = 0;
    for (const candidate of candidates) {
      totalAmountPaise += candidate.amountPaise;
    }
    if (!Number.isSafeInteger(totalAmountPaise) || totalAmountPaise <= 0) {
      throw new UnprocessableEntityException({
        code: RIDE_MANUAL_PAYOUT_INVALID,
        reasonCode: 'INVALID_TOTAL',
        message: 'Manual payout total is invalid',
      });
    }

    const adapterItems: RiderPayoutAdapterItem[] = candidates.map((candidate) => ({
      itemId: itemIdFor(candidate.riderId),
      riderId: candidate.riderId,
      // Existing delivery payout adapter expects item/total amounts in major
      // currency units (rupees) and converts to paise internally.
      amount: candidate.amountPaise / 100,
      method: request.method,
      destination: candidate.resolved.destination,
      ...(candidate.resolved.destinationMasked
        ? { destinationMasked: candidate.resolved.destinationMasked }
        : {}),
    }));
    const adapter = resolveRiderPayoutAdapter(env);
    let providerResult: Awaited<ReturnType<typeof adapter.createPayout>>;
    try {
      providerResult = await adapter.createPayout({
        batchId,
        companyId,
        method: request.method,
        totalAmount: totalAmountPaise / 100,
        riderCount: adapterItems.length,
        periodFrom: now,
        periodTo: now,
        riderIds: candidates.map((candidate) => candidate.riderId),
        items: adapterItems,
        ...(request.notes ? { notes: request.notes } : {}),
      });
    } catch (error: any) {
      if (error instanceof ServiceUnavailableException) {
        const response = (error.getResponse?.() ?? {}) as Record<string, any>;
        throw new ServiceUnavailableException({
          code: 'RIDE_PAYOUT_PROVIDER_UNAVAILABLE',
          reasonCode: errorReason(error, 'PAYOUT_PROVIDER_NOT_CONFIGURED'),
          message: 'Manual payout provider unavailable; no batch or ledger entry was created',
          ...(Array.isArray(response?.missingEnv) ? { missingEnv: response.missingEnv } : {}),
          ...(response?.providerStatus ? { providerStatus: response.providerStatus } : {}),
        });
      }
      throw error;
    }

    const items: RideManualPayoutBatchItem[] = candidates.map((candidate) => {
      const itemId = itemIdFor(candidate.riderId);
      return {
        itemId,
        riderId: candidate.riderId,
        amountPaise: candidate.amountPaise,
        status: providerResult.status,
        providerReference:
          providerResult.itemReferences?.[candidate.riderId] ||
          providerResult.itemReferences?.[itemId] ||
          providerResult.reference,
        ...(candidate.resolved.destinationMasked
          ? { destinationMasked: candidate.resolved.destinationMasked }
          : {}),
      };
    });

    const baseDoc: Record<string, any> = {
      batchId,
      idempotencyKey,
      companyId,
      zoneId: request.zoneId,
      method: request.method,
      status: providerResult.status,
      currency: 'INR',
      totalAmountPaise,
      riderCount: items.length,
      provider: providerResult.provider,
      providerReference: providerResult.reference,
      live: providerResult.live === true,
      devMode: providerResult.devMode === true || providerResult.live !== true,
      disclosure: providerResult.disclosure,
      ...(request.notes ? { notes: request.notes } : {}),
      approvals: {
        zone: { ...approval.zoneApprovals },
        env: { ...approval.envApprovals },
      },
      items,
      createdBy: actorId,
      version: 0,
      createdAt: now,
      updatedAt: now,
    };

    let stored: any;
    try {
      stored = await createDoc(this.batches, baseDoc);
    } catch (error: any) {
      if (error?.code === 11000 || error?.keyPattern) {
        const raced =
          (await findOneLean(this.batches, { companyId, batchId })) ??
          (await findOneLean(this.batches, { companyId, idempotencyKey }));
        if (raced) return this.toBatchDto(raced);
      }
      throw error;
    }

    // Provider call succeeded: append one `payout` ledger debit per item.
    // Failures are recorded on the batch/items for ops follow-up (never lost).
    let ledgerPostError: string | undefined;
    for (const item of items) {
      try {
        const posted = await this.ledger.postEntry({
          companyId,
          riderId: item.riderId,
          type: 'payout',
          amountPaise: -item.amountPaise,
          referenceType: RIDE_LEDGER_REFERENCE_TYPES.payout,
          referenceId: batchId,
          description: 'Manual batch payout (legal/finance approved exception)',
          occurredAt: now,
          createdBy: actorId,
          metadata: {
            batchId,
            zoneId: request.zoneId,
            method: request.method,
            provider: providerResult.provider,
            providerReference: providerResult.reference,
            itemReference: item.providerReference ?? providerResult.reference,
            live: providerResult.live === true,
            devMode: providerResult.devMode === true || providerResult.live !== true,
            itemId: item.itemId,
          },
          now,
        });
        if (posted.entry?.entryId) item.ledgerEntryId = String(posted.entry.entryId);
        item.balanceAfterPaise = Number(posted.balance?.signedBalancePaise ?? 0);
      } catch (error: any) {
        const reason = errorReason(error, 'LEDGER_POST_FAILED').slice(0, 200);
        item.ledgerError = reason;
        if (!ledgerPostError) ledgerPostError = reason;
      }
    }

    const finalDoc =
      (await findOneAndUpdateLean(
        this.batches,
        { companyId, batchId },
        {
          $set: {
            items,
            updatedAt: now,
            ...(ledgerPostError
              ? { ledgerPostError }
              : {}),
          },
          ...(ledgerPostError ? {} : { $unset: { ledgerPostError: 1 } }),
          $inc: { version: 1 },
        },
        { new: true },
      )) ?? { ...stored, items };

    await this.writeAudit({
      companyId,
      actorId,
      action: 'rides.manual_payout.batch_created',
      entity: 'rides.manualPayoutBatch',
      entityId: batchId,
      after: {
        batchId,
        zoneId: request.zoneId,
        method: request.method,
        status: providerResult.status,
        totalAmountPaise,
        riderCount: items.length,
        riderIds: candidates.map((candidate) => candidate.riderId),
        skippedRiderIds,
        provider: providerResult.provider,
        providerReference: providerResult.reference,
        live: providerResult.live === true,
        devMode: providerResult.devMode === true || providerResult.live !== true,
        ledgerPostError: ledgerPostError ?? null,
        approvals: {
          zone: { ...approval.zoneApprovals },
          env: { ...approval.envApprovals },
        },
      },
    });

    return this.toBatchDto(finalDoc);
  }
}
