import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AuditLogService } from '../../common/audit/audit-log.service';
import {
  RiderComplianceState,
  type RiderComplianceStateDocument,
} from '../compliance/schemas/rider-compliance-state.schema';
import {
  createDoc,
  findManyLean,
  findOneAndUpdateLean,
  findOneLean,
  normalizeNow,
  runRideTransaction,
  updateOneModel,
} from '../rides/ride-store.utils';
import {
  MobilityLedgerEntry,
  type MobilityLedgerEntryDocument,
} from './schemas/mobility-ledger-entry.schema';
import {
  applyLedgerDeltaToBalances,
  buildRideCompletionLedgerPostings,
  computeMobilityLedgerEntryId,
  normalizeMobilityLedgerEntryInput,
  summarizeLedgerEntries,
  validateLedgerBalanceSnapshot,
  type NormalizedMobilityLedgerEntryInput,
  type RideLedgerBalanceSnapshot,
  type RideMobilityLedgerEntryType,
} from './mobility-ledger.rules';

/**
 * Append-only Local Rides mobility ledger service (Phase 3.2).
 *
 * - Only write path is `postEntry` (deterministic entryId + unique
 *   `(riderId, referenceType, referenceId, type)` idempotency); there is no
 *   update/delete method and the schema rejects mutations.
 * - Materialized payable/dues buckets live on `rider_compliance_states`
 *   (`payablePaise`, `duesPaise`, `signedBalancePaise`) and are updated with
 *   optimistic version retries + automatic dues/payable offset.
 * - Corrections use `reverseEntry` (or explicit `type:'reversal'` entries with
 *   `reversalOfEntryId`), never edits.
 */

export const RIDE_LEDGER_DUPLICATE_ENTRY = 'RIDE_LEDGER_DUPLICATE_ENTRY';

class DuplicateLedgerEntryError extends Error {
  readonly code = RIDE_LEDGER_DUPLICATE_ENTRY;
}

export interface PostMobilityLedgerEntryInput {
  entryId?: string;
  companyId: string;
  riderId: string;
  type: RideMobilityLedgerEntryType | string;
  amountPaise: number;
  referenceType: string;
  referenceId: string;
  rideId?: string;
  description?: string;
  occurredAt?: Date | string;
  createdBy?: string;
  reversalOfEntryId?: string;
  metadata?: Record<string, any>;
  now?: Date;
  session?: any;
}

export interface PostMobilityLedgerEntryResult {
  entry: any;
  replayed: boolean;
  balance: RideLedgerBalanceSnapshot & { companyId: string; riderId: string };
}

export interface ReverseLedgerEntryInput {
  companyId: string;
  entryId: string;
  riderId?: string;
  reason?: string;
  actorId?: string;
  occurredAt?: Date | string;
  now?: Date;
  session?: any;
}

export interface PostRideCompletionLedgerOptions {
  actorId?: string;
  occurredAt?: Date | string;
  now?: Date;
  session?: any;
}

function clean(value: unknown, label: string): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) throw new BadRequestException(`${label} is required`);
  return text;
}

function isDuplicateKey(error: any): boolean {
  return error?.code === 11000 || Boolean(error?.keyPattern);
}

@Injectable()
export class MobilityLedgerService {
  constructor(
    @InjectModel(MobilityLedgerEntry.name)
    private readonly entries: Model<MobilityLedgerEntryDocument>,
    @InjectModel(RiderComplianceState.name)
    private readonly states: Model<RiderComplianceStateDocument>,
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

  /** Ensure a compliance/balance row exists (unique companyId+riderId). */
  private async ensureBalanceRow(companyId: string, riderId: string, session?: any): Promise<any> {
    for (let attempt = 0; attempt < 6; attempt += 1) {
      try {
        const row = await findOneAndUpdateLean(
          this.states,
          { companyId, riderId },
          {
            $setOnInsert: {
              paymentPolicy: 'standard',
              onlineSharePct: 0,
              rollingWindowRides: 0,
              duesPaise: 0,
              payablePaise: 0,
              signedBalancePaise: 0,
              onlineOnlyOverride: false,
              blocked: false,
              version: 0,
            },
          },
          { upsert: true, new: true },
          session,
        );
        if (row) return row;
      } catch (error) {
        if (!isDuplicateKey(error)) throw error;
      }
    }
    throw new ConflictException({
      code: 'RIDE_LEDGER_BALANCE_CONTENTION',
      message: 'Could not initialize rider balance row; retry',
      riderId,
    });
  }

  /**
   * Apply a signed delta to materialized balances with optimistic version
   * retries. Keeps payable/dues auto-offset invariant (never both positive).
   */
  private async applyBalanceDelta(
    companyId: string,
    riderId: string,
    amountPaise: number,
    session?: any,
  ): Promise<RideLedgerBalanceSnapshot> {
    await this.ensureBalanceRow(companyId, riderId, session);
    for (let attempt = 0; attempt < 30; attempt += 1) {
      const state = await findOneLean(this.states, { companyId, riderId }, session);
      if (!state) {
        await this.ensureBalanceRow(companyId, riderId, session);
        continue;
      }
      const version =
        state.version !== undefined && state.version !== null && Number.isFinite(Number(state.version))
          ? Number(state.version)
          : 0;
      const current = validateLedgerBalanceSnapshot({
        payablePaise: Number(state.payablePaise ?? 0) || 0,
        duesPaise: Number(state.duesPaise ?? 0) || 0,
      });
      const next = applyLedgerDeltaToBalances(current, amountPaise);
      const versionFilter =
        state.version === undefined || state.version === null
          ? { $or: [{ version: 0 }, { version: { $exists: false } }] }
          : { version };
      const modified = await updateOneModel(
        this.states,
        { companyId, riderId, ...versionFilter },
        {
          $set: {
            payablePaise: next.payablePaise,
            duesPaise: next.duesPaise,
            signedBalancePaise: next.signedBalancePaise,
            version: version + 1,
          },
        },
        session,
      );
      if (modified > 0) return next;
    }
    throw new ConflictException({
      code: 'RIDE_LEDGER_BALANCE_CONTENTION',
      message: 'Could not update rider ledger balance; retry',
      companyId,
      riderId,
    });
  }

  private async rollbackBalance(companyId: string, riderId: string, amountPaise: number): Promise<void> {
    try {
      await this.applyBalanceDelta(companyId, riderId, -amountPaise);
    } catch {
      /* best-effort standalone compensation */
    }
  }

  /** Read materialized balances (zeros when no ledger activity yet). */
  async getBalance(
    companyIdInput: string,
    riderIdInput: string,
  ): Promise<RideLedgerBalanceSnapshot & { companyId: string; riderId: string }> {
    const companyId = clean(companyIdInput, 'companyId');
    const riderId = clean(riderIdInput, 'riderId');
    const state = await findOneLean(this.states, { companyId, riderId });
    if (!state) {
      return {
        companyId,
        riderId,
        payablePaise: 0,
        duesPaise: 0,
        signedBalancePaise: 0,
      };
    }
    const balances = validateLedgerBalanceSnapshot({
      payablePaise: Number(state.payablePaise ?? 0) || 0,
      duesPaise: Number(state.duesPaise ?? 0) || 0,
    });
    return { companyId, riderId, ...balances };
  }

  /** Find a ledger entry by its unique reference/type idempotency key. */
  async findEntryByReference(input: {
    companyId: string;
    riderId: string;
    referenceType: string;
    referenceId: string;
    type: string;
  }): Promise<any | null> {
    const companyId = clean(input.companyId, 'companyId');
    const riderId = clean(input.riderId, 'riderId');
    return findOneLean(this.entries, {
      companyId,
      riderId,
      referenceType: clean(input.referenceType, 'referenceType'),
      referenceId: clean(input.referenceId, 'referenceId'),
      type: clean(input.type, 'type'),
    });
  }

  /**
   * Append one ledger entry and update materialized balances exactly once.
   * Replays for the same idempotency key return the original entry with
   * `replayed:true` and leave balances unchanged.
   */
  async postEntry(input: PostMobilityLedgerEntryInput): Promise<PostMobilityLedgerEntryResult> {
    if (!input || typeof input !== 'object') throw new BadRequestException('ledger entry input is required');
    const now = normalizeNow(input.now);
    const normalized: NormalizedMobilityLedgerEntryInput = normalizeMobilityLedgerEntryInput(input, { now });
    const { companyId, riderId, referenceType, referenceId, type, amountPaise } = normalized;

    const existing = await findOneLean(this.entries, {
      companyId,
      riderId,
      referenceType,
      referenceId,
      type,
    });
    if (existing) {
      return {
        entry: existing,
        replayed: true,
        balance: await this.getBalance(companyId, riderId),
      };
    }

    const entryId =
      input.entryId !== undefined && input.entryId !== null && String(input.entryId).trim()
        ? clean(input.entryId, 'entryId')
        : computeMobilityLedgerEntryId({ companyId, riderId, referenceType, referenceId, type });
    const doc: Record<string, any> = {
      entryId,
      companyId,
      riderId,
      type,
      amountPaise,
      referenceType,
      referenceId,
      ...(normalized.rideId ? { rideId: normalized.rideId } : {}),
      ...(normalized.description ? { description: normalized.description } : {}),
      occurredAt: normalized.occurredAt,
      ...(normalized.createdBy ? { createdBy: normalized.createdBy } : {}),
      ...(normalized.reversalOfEntryId ? { reversalOfEntryId: normalized.reversalOfEntryId } : {}),
      metadata: normalized.metadata,
    };

    const runPost = async (session?: any): Promise<PostMobilityLedgerEntryResult> => {
      const balance = await this.applyBalanceDelta(companyId, riderId, amountPaise, session);
      try {
        const created = await createDoc(this.entries, doc, session);
        return { entry: created, replayed: false, balance: { companyId, riderId, ...balance } };
      } catch (error) {
        if (isDuplicateKey(error)) {
          if (session) throw new DuplicateLedgerEntryError('duplicate ledger entry');
          if (amountPaise !== 0) await this.rollbackBalance(companyId, riderId, amountPaise);
          const raced = await findOneLean(this.entries, {
            companyId,
            riderId,
            referenceType,
            referenceId,
            type,
          });
          if (raced) {
            return {
              entry: raced,
              replayed: true,
              balance: await this.getBalance(companyId, riderId),
            };
          }
          throw new ConflictException({
            code: RIDE_LEDGER_DUPLICATE_ENTRY,
            message: 'Ledger entry conflict (entryId/idempotency collision)',
            riderId,
            type,
            referenceType,
            referenceId,
          });
        }
        if (!session && amountPaise !== 0) await this.rollbackBalance(companyId, riderId, amountPaise);
        throw error;
      }
    };

    try {
      const outcome = input.session ? await runPost(input.session) : await runRideTransaction(this.entries, runPost);
      if (!outcome.replayed) {
        await this.writeAudit({
          companyId,
          actorId: normalized.createdBy ?? normalized.riderId,
          action: 'rides.ledger.entry_posted',
          entity: 'rides.mobilityLedger',
          entityId: outcome.entry.entryId,
          after: {
            riderId,
            type,
            amountPaise,
            referenceType,
            referenceId,
            ...(normalized.rideId ? { rideId: normalized.rideId } : {}),
            ...(normalized.reversalOfEntryId ? { reversalOfEntryId: normalized.reversalOfEntryId } : {}),
            payablePaise: outcome.balance.payablePaise,
            duesPaise: outcome.balance.duesPaise,
            signedBalancePaise: outcome.balance.signedBalancePaise,
          },
        });
      }
      return outcome;
    } catch (error) {
      if (error instanceof DuplicateLedgerEntryError || isDuplicateKey(error)) {
        const raced = await findOneLean(this.entries, {
          companyId,
          riderId,
          referenceType,
          referenceId,
          type,
        });
        if (raced) {
          return {
            entry: raced,
            replayed: true,
            balance: await this.getBalance(companyId, riderId),
          };
        }
      }
      throw error;
    }
  }

  /**
   * Post the locked ADR-0005 completion postings from an immutable financial
   * snapshot (ride_fare + commission, plus cash_collected for cash rides).
   * Idempotent per ride/type via the ledger unique index.
   */
  async postRideCompletionEntries(
    financial: Record<string, any>,
    options: PostRideCompletionLedgerOptions = {},
  ): Promise<{
    entries: any[];
    results: PostMobilityLedgerEntryResult[];
    balance: RideLedgerBalanceSnapshot & { companyId: string; riderId: string };
    replayed: boolean;
  }> {
    if (!financial || typeof financial !== 'object') {
      throw new BadRequestException('financial snapshot is required');
    }
    const companyId = clean(financial.companyId, 'financial.companyId');
    const riderId = clean(financial.riderId, 'financial.riderId');
    const postings = buildRideCompletionLedgerPostings(financial);
    const occurredAt = options.occurredAt ?? financial.completedAt ?? options.now ?? new Date();
    const results: PostMobilityLedgerEntryResult[] = [];
    for (const posting of postings) {
      results.push(
        await this.postEntry({
          companyId,
          riderId,
          type: posting.type,
          amountPaise: posting.amountPaise,
          referenceType: posting.referenceType,
          referenceId: posting.referenceId,
          rideId: posting.rideId,
          description: posting.description,
          occurredAt,
          createdBy: options.actorId ?? 'system',
          metadata: {
            financialRideId: rideIdOf(financial),
            paymentMode: financial.paymentMode ?? null,
            rateBps: financial.rateBps ?? null,
            slabNumber: financial.slabNumber ?? null,
          },
          ...(options.now ? { now: options.now } : {}),
          ...(options.session ? { session: options.session } : {}),
        }),
      );
    }
    return {
      entries: results.map((result) => result.entry),
      results,
      balance: await this.getBalance(companyId, riderId),
      replayed: results.length > 0 && results.every((result) => result.replayed),
    };
  }

  /**
   * Append a reversal entry for an existing ledger entry (opposite amount,
   * type reversal, referenceType reversal, reversalOfEntryId). Idempotent: a
   * second reversal of the same original returns the existing reversal.
   */
  async reverseEntry(input: ReverseLedgerEntryInput): Promise<PostMobilityLedgerEntryResult> {
    if (!input || typeof input !== 'object') throw new BadRequestException('reverse input is required');
    const companyId = clean(input.companyId, 'companyId');
    const entryId = clean(input.entryId, 'entryId');
    const original = await findOneLean(this.entries, { companyId, entryId });
    if (!original) {
      throw new NotFoundException({ code: 'RIDE_LEDGER_ENTRY_NOT_FOUND', message: 'Ledger entry not found', entryId });
    }
    if (input.riderId && String(original.riderId) !== String(input.riderId).trim()) {
      throw new ForbiddenException({ code: 'RIDE_FORBIDDEN', message: 'Ledger entry belongs to another rider' });
    }
    const existingReversal = await findOneLean(this.entries, {
      companyId,
      type: 'reversal',
      reversalOfEntryId: original.entryId,
    });
    if (existingReversal) {
      return {
        entry: existingReversal,
        replayed: true,
        balance: await this.getBalance(companyId, String(original.riderId)),
      };
    }
    const reason =
      input.reason !== undefined && input.reason !== null && String(input.reason).trim()
        ? String(input.reason).trim()
        : undefined;
    const originalAmount = Number(original.amountPaise);
    if (!Number.isSafeInteger(originalAmount)) {
      throw new ConflictException({
        code: 'RIDE_LEDGER_INVALID_ENTRY',
        message: 'Original ledger entry amount is invalid and cannot be reversed',
        entryId,
      });
    }
    const result = await this.postEntry({
      companyId,
      riderId: String(original.riderId),
      type: 'reversal',
      amountPaise: -originalAmount,
      referenceType: 'reversal',
      referenceId: String(original.entryId),
      ...(original.rideId ? { rideId: String(original.rideId) } : {}),
      description: reason ? `Reversal: ${reason}` : `Reversal of ${original.type} ${original.entryId}`,
      occurredAt: input.occurredAt ?? input.now,
      ...(input.actorId ? { createdBy: input.actorId } : {}),
      reversalOfEntryId: String(original.entryId),
      metadata: {
        originalType: original.type,
        originalReferenceType: original.referenceType,
        originalReferenceId: original.referenceId,
        originalAmountPaise: originalAmount,
        ...(reason ? { reason } : {}),
      },
      ...(input.now ? { now: input.now } : {}),
      ...(input.session ? { session: input.session } : {}),
    });
    return result;
  }

  /** List a rider's ledger entries (newest first; optional page/type filters). */
  async listEntries(
    companyIdInput: string,
    riderIdInput: string,
    query: { page?: number; limit?: number; type?: string } = {},
  ): Promise<any[]> {
    const companyId = clean(companyIdInput, 'companyId');
    const riderId = clean(riderIdInput, 'riderId');
    const page = Math.max(1, Math.trunc(Number(query.page) || 1));
    const limit = Math.min(200, Math.max(1, Math.trunc(Number(query.limit) || 50)));
    const filter: Record<string, any> = { companyId, riderId };
    if (query.type !== undefined && query.type !== null && String(query.type).trim() !== '') {
      filter.type = String(query.type).trim();
    }
    return findManyLean(this.entries, filter, undefined, {
      sort: { occurredAt: -1 },
      skip: (page - 1) * limit,
      limit,
    });
  }

  /**
   * Rider ledger page with signed running `balanceAfterPaise` (chronological
   * accumulation, returned newest-first to match the rider app feed).
   */
  async listEntriesWithRunningBalance(
    companyIdInput: string,
    riderIdInput: string,
    query: { page?: number; limit?: number; type?: string } = {},
  ): Promise<any[]> {
    const companyId = clean(companyIdInput, 'companyId');
    const riderId = clean(riderIdInput, 'riderId');
    const page = Math.max(1, Math.trunc(Number(query.page) || 1));
    const limit = Math.min(200, Math.max(1, Math.trunc(Number(query.limit) || 50)));
    const filter: Record<string, any> = { companyId, riderId };
    if (query.type !== undefined && query.type !== null && String(query.type).trim() !== '') {
      filter.type = String(query.type).trim();
    }
    const rows = await findManyLean(this.entries, filter, undefined, {
      sort: { occurredAt: 1 },
      limit: 100_000,
    });
    let running = 0;
    const withBalance = rows.map((row: any) => {
      running += Number(row.amountPaise) || 0;
      return { ...row, balanceAfterPaise: running };
    });
    const newestFirst = withBalance.reverse();
    const skip = (page - 1) * limit;
    return newestFirst.slice(skip, skip + limit);
  }

  async listRideEntries(companyIdInput: string, rideIdInput: string): Promise<any[]> {
    const companyId = clean(companyIdInput, 'companyId');
    const rideId = clean(rideIdInput, 'rideId');
    return findManyLean(this.entries, { companyId, rideId }, undefined, { sort: { occurredAt: 1 } });
  }

  /** Sum positive credits of selected types within a time window (advance eligibility lookback). */
  async sumPositiveCreditsInWindow(
    companyIdInput: string,
    riderIdInput: string,
    options: { from: Date; to?: Date; types?: string[] },
  ): Promise<number> {
    const companyId = clean(companyIdInput, 'companyId');
    const riderId = clean(riderIdInput, 'riderId');
    const from = options?.from instanceof Date && Number.isFinite(options.from.getTime())
      ? options.from
      : new Date(0);
    const filter: Record<string, any> = {
      companyId,
      riderId,
      amountPaise: { $gt: 0 },
      occurredAt: {
        $gte: from,
        ...(options?.to instanceof Date && Number.isFinite(options.to.getTime()) ? { $lte: options.to } : {}),
      },
    };
    const types = Array.isArray(options?.types)
      ? options.types.map((type) => clean(type, 'types[]')).filter(Boolean)
      : [];
    if (types.length) filter.type = { $in: types };
    const rows = await findManyLean(this.entries, filter, undefined, { limit: 100_000 });
    return rows.reduce((sum: number, row: any) => {
      const amount = Number(row?.amountPaise) || 0;
      return amount > 0 ? sum + amount : sum;
    }, 0);
  }

  /** All ledger entries for one reference type (e.g. `advance`) oldest-first for reconciliation. */
  async listEntriesByReferenceType(
    companyIdInput: string,
    riderIdInput: string,
    referenceTypeInput: string,
  ): Promise<any[]> {
    const companyId = clean(companyIdInput, 'companyId');
    const riderId = clean(riderIdInput, 'riderId');
    const referenceType = clean(referenceTypeInput, 'referenceType');
    return findManyLean(
      this.entries,
      { companyId, riderId, referenceType },
      undefined,
      { sort: { occurredAt: 1 } },
    );
  }

  /** Compare materialized balances against the sum of append-only entries. */
  async reconcileRiderBalance(
    companyIdInput: string,
    riderIdInput: string,
  ): Promise<{
    companyId: string;
    riderId: string;
    balance: RideLedgerBalanceSnapshot;
    ledger: ReturnType<typeof summarizeLedgerEntries>;
    matches: boolean;
    driftPayablePaise: number;
    driftDuesPaise: number;
  }> {
    const companyId = clean(companyIdInput, 'companyId');
    const riderId = clean(riderIdInput, 'riderId');
    const entries = await findManyLean(this.entries, { companyId, riderId }, undefined, { limit: 100_000 });
    const ledger = summarizeLedgerEntries(entries);
    const balance = await this.getBalance(companyId, riderId);
    const driftPayablePaise = balance.payablePaise - ledger.payablePaise;
    const driftDuesPaise = balance.duesPaise - ledger.duesPaise;
    return {
      companyId,
      riderId,
      balance: {
        payablePaise: balance.payablePaise,
        duesPaise: balance.duesPaise,
        signedBalancePaise: balance.signedBalancePaise,
      },
      ledger,
      matches: driftPayablePaise === 0 && driftDuesPaise === 0,
      driftPayablePaise,
      driftDuesPaise,
    };
  }
}

function rideIdOf(financial: Record<string, any>): string {
  return String(financial.rideId ?? financial.referenceId ?? '').trim();
}
