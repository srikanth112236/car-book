import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { createHash, randomBytes } from 'node:crypto';
import { Model } from 'mongoose';
import { AuditLogService } from '../../common/audit/audit-log.service';
import { decryptValue } from '../../common/security/field-encryption';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import type { AdminListQueryDto, RiderPayoutBatchCreateDto } from '../contracts/admin.dto';
import type { PageQueryDto } from '../contracts/common.dto';
import type {
  RiderPayoutBatchDto,
  RiderPayoutCsvDto,
  RiderPayoutDto,
  RiderPayoutReconciliationDto,
} from '../contracts/response.dto';
import type { DeliveryRiderPrincipal } from '../riders/rider-bearer.guard';
import { DeliveryMetricsService } from '../observability/delivery-metrics.service';
import { Rider, RiderDocument } from '../riders/schemas/rider.schema';
import {
  RIDER_PAYOUT_METHODS,
  computePeriodLedgerNet,
  computePayoutItemAmount,
  formatPayoutBatchCsv,
  reconcilePayoutBatchData,
  roundRiderMoney,
} from './rider-finance.rules';
import { RiderLedgerService } from './rider-ledger.service';
import { payoutDestinationForProvider } from './rider-payout-destination.rules';
import {
  resolveRiderPayoutAdapter,
  type RiderPayoutAdapterItem,
} from './rider-payout.adapter';
import { RiderPayout, RiderPayoutDocument } from './schemas/rider-payout.schema';
import { CaptainKycService } from '../../captain-kyc/captain-kyc.service';
import { extractKycErrorCode } from '../../captain-kyc/captain-kyc.rules';

function plain(value: any): any {
  if (!value) return value;
  return typeof value.toObject === 'function' ? value.toObject() : value;
}

function cleanId(value: unknown, label: string): string {
  const id = String(value ?? '').trim();
  if (!id) throw new BadRequestException(`${label} is required`);
  return id;
}

function asDate(value: unknown): Date | undefined {
  if (!value) return undefined;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date : undefined;
}

function iso(value: unknown): string | undefined {
  const date = asDate(value);
  return date ? date.toISOString() : undefined;
}

function parseDateStrict(value: unknown, label: string): Date {
  const raw = String(value ?? '').trim();
  const date = new Date(raw);
  if (!raw || !Number.isFinite(date.getTime())) {
    throw new BadRequestException({ code: 'PAYOUT_PERIOD_INVALID', message: `${label} must be an ISO date` });
  }
  return date;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Rider payout batches + reconciliation + CSV export (Chunk 5.9).
 *
 * Batch creation computes each rider's payable as the lower of their current
 * unpaid ledger balance and their net non-payout ledger activity in the
 * requested period, calls the payout adapter (dev no-op outside production,
 * production fail-closed 503), persists one batch with embedded per-rider
 * items, and appends exactly one negative `payout` ledger entry per item.
 * Reconciliation compares items against those append-only entries and the
 * rider balance snapshots; CSV exports one row per item.
 */
@Injectable()
export class RiderPayoutService {
  private readonly logger = new Logger(RiderPayoutService.name);

  constructor(
    @InjectModel(RiderPayout.name)
    private readonly payouts: Model<RiderPayoutDocument>,
    @InjectModel(Rider.name) private readonly riders: Model<RiderDocument>,
    private readonly ledger: RiderLedgerService,
    @Optional() private readonly audit?: AuditLogService,
    @Optional() private readonly deliveryMetrics?: DeliveryMetricsService,
    @Optional() private readonly captainKyc?: CaptainKycService,
  ) {}

  private companyId(user: AuthUser): string {
    const id = String(user?.companyId ?? '').trim();
    if (!id) throw new ForbiddenException('No company scope');
    return id;
  }

  private riderScope(actor: DeliveryRiderPrincipal): { companyId: string; riderId: string } {
    const companyId = String(actor?.companyId ?? '').trim();
    const riderId = String(actor?.riderId ?? '').trim();
    if (!companyId || !riderId) throw new BadRequestException('Rider scope is required');
    return { companyId, riderId };
  }

  private async writeAudit(entry: Parameters<AuditLogService['write']>[0]): Promise<void> {
    if (!this.audit) return;
    try {
      await this.audit.write(entry);
    } catch (error: any) {
      this.logger.warn(`rider payout audit write failed: ${error?.message || error}`);
    }
  }

  private batchDto(row: any): RiderPayoutBatchDto {
    const payoutId = String(row?.payoutId ?? '');
    const items: any[] = Array.isArray(row?.items) ? row.items : [];
    return {
      batchId: payoutId,
      payoutId,
      status: String(row?.status ?? 'pending'),
      totalAmount: roundRiderMoney(Number(row?.totalAmount) || 0),
      riderCount: Number(row?.riderCount ?? items.length) || 0,
      ...(iso(row?.periodFrom) ? { periodFrom: iso(row?.periodFrom) } : {}),
      ...(iso(row?.periodTo) ? { periodTo: iso(row?.periodTo) } : {}),
      ...(row?.method ? { method: String(row.method) } : {}),
      ...(row?.providerReference ? { providerReference: String(row.providerReference) } : {}),
      ...(row?.provider ? { provider: String(row.provider) } : {}),
      ...(row?.devMode !== undefined ? { devMode: Boolean(row.devMode) } : {}),
      ...(row?.live !== undefined ? { live: Boolean(row.live) } : {}),
      ...(row?.disclosure ? { disclosure: String(row.disclosure) } : {}),
      ...(row?.notes ? { notes: String(row.notes) } : {}),
      items: items.map((item) => ({
        payoutId: item?.payoutId ?? item?.itemId ?? '',
        itemId: item?.itemId ?? '',
        riderId: item?.riderId ?? '',
        amount: roundRiderMoney(Number(item?.amount) || 0),
        status: item?.status ?? row?.status ?? 'pending',
        ...(item?.reference ? { reference: item.reference } : {}),
        ...(item?.ledgerEntryId ? { ledgerEntryId: item.ledgerEntryId } : {}),
        ...(item?.destinationMasked ? { destinationMasked: item.destinationMasked } : {}),
      })),
      ...(iso(row?.createdAt) ? { createdAt: iso(row?.createdAt) } : {}),
    };
  }

  private async findBatch(companyId: string, payoutIdInput: string): Promise<any> {
    const payoutId = cleanId(payoutIdInput, 'payoutId');
    const row = plain(await this.payouts.findOne({ companyId, payoutId }).lean());
    if (!row) {
      throw new NotFoundException({
        code: 'PAYOUT_BATCH_NOT_FOUND',
        message: 'Rider payout batch not found',
        payoutId,
      });
    }
    return row;
  }

  private async queryBatches(companyId: string, query: AdminListQueryDto = {}): Promise<any[]> {
    const filter: Record<string, any> = { companyId };
    if (query.status) filter.status = String(query.status).trim();
    if (query.from || query.to) {
      const range: Record<string, any> = {};
      const from = asDate(query.from);
      const to = asDate(query.to);
      if (from) range.$gte = from;
      if (to) range.$lte = to;
      if (Object.keys(range).length) filter.createdAt = range;
    }
    if (query.q) {
      const safe = escapeRegex(String(query.q).trim().slice(0, 80));
      filter.$or = [
        { payoutId: { $regex: safe, $options: 'i' } },
        { providerReference: { $regex: safe, $options: 'i' } },
        { 'items.riderId': { $regex: safe, $options: 'i' } },
      ];
    }
    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(query.limit) || 20));
    const rows: any[] = await this.payouts
      .find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean();
    return rows ?? [];
  }

  async listAdminPayouts(user: AuthUser, query: AdminListQueryDto = {}): Promise<RiderPayoutBatchDto[]> {
    const companyId = this.companyId(user);
    const rows = await this.queryBatches(companyId, query);
    return rows.map((row) => this.batchDto(row));
  }

  async listRiderPayouts(
    actor: DeliveryRiderPrincipal,
    query: PageQueryDto = {},
  ): Promise<RiderPayoutDto[]> {
    const { companyId, riderId } = this.riderScope(actor);
    await this.ledger.requireRider(companyId, riderId);
    const page = Math.max(1, Number(query?.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(query?.limit) || 20));
    const batches: any[] = await this.payouts
      .find({ companyId, 'items.riderId': riderId })
      .sort({ createdAt: -1 })
      .lean();
    const out: RiderPayoutDto[] = [];
    for (const batch of batches ?? []) {
      const items: any[] = Array.isArray(batch?.items) ? batch.items : [];
      for (const item of items) {
        if (String(item?.riderId) !== riderId) continue;
        out.push({
          payoutId: String(item?.payoutId ?? item?.itemId ?? ''),
          amount: roundRiderMoney(Number(item?.amount) || 0),
          status: String(item?.status ?? batch?.status ?? 'pending'),
          createdAt: iso(batch?.createdAt) ?? new Date(0).toISOString(),
          ...(item?.reference || batch?.providerReference
            ? { reference: String(item?.reference ?? batch.providerReference) }
            : {}),
          batchId: String(batch?.payoutId ?? ''),
          ...(batch?.method || item?.method ? { method: String(item?.method ?? batch.method) } : {}),
          ...(iso(batch?.periodFrom) ? { periodFrom: iso(batch?.periodFrom) } : {}),
          ...(iso(batch?.periodTo) ? { periodTo: iso(batch?.periodTo) } : {}),
          ...(batch?.provider ? { provider: String(batch.provider) } : {}),
          ...(batch?.devMode !== undefined ? { devMode: Boolean(batch.devMode) } : {}),
          ...(batch?.disclosure ? { disclosure: String(batch.disclosure) } : {}),
        });
      }
    }
    const start = (page - 1) * limit;
    return out.slice(start, start + limit);
  }

  private payoutDestination(rider: any): {
    accountHolderName: string;
    bankAccountNumber?: string;
    ifscCode?: string;
    upiId?: string;
  } | undefined {
    const source = payoutDestinationForProvider(rider);
    if (!source) return undefined;
    const out: {
      accountHolderName: string;
      bankAccountNumber?: string;
      ifscCode?: string;
      upiId?: string;
    } = { accountHolderName: source.accountHolderName };
    if (source.bankAccountNumber) {
      const decrypted = String(decryptValue(source.bankAccountNumber) ?? '').trim();
      if (!decrypted) return undefined;
      out.bankAccountNumber = decrypted;
    }
    if (source.ifscCode) {
      const decrypted = String(decryptValue(source.ifscCode) ?? '').trim();
      if (!decrypted) return undefined;
      out.ifscCode = decrypted;
    }
    if (source.upiId) {
      const decrypted = String(decryptValue(source.upiId) ?? '').trim();
      if (!decrypted) return undefined;
      out.upiId = decrypted;
    }
    return out;
  }

  async createPayoutBatch(
    user: AuthUser,
    dto: RiderPayoutBatchCreateDto,
    options: { now?: Date; env?: NodeJS.ProcessEnv } = {},
  ): Promise<RiderPayoutBatchDto> {
    const companyId = this.companyId(user);
    if (!dto || typeof dto !== 'object') throw new BadRequestException('Payout batch payload is required');
    const riderIdsRaw = Array.isArray(dto.riderIds) ? dto.riderIds : [];
    if (riderIdsRaw.length === 0 || riderIdsRaw.length > 500) {
      throw new BadRequestException('riderIds must contain 1-500 rider ids');
    }
    const riderIds: string[] = [];
    for (const raw of riderIdsRaw) {
      const id = String(raw ?? '').trim();
      if (!id) throw new BadRequestException('riderIds must not contain empty values');
      if (!riderIds.includes(id)) riderIds.push(id);
    }
    const periodFrom = parseDateStrict(dto.periodFrom, 'periodFrom');
    const periodTo = parseDateStrict(dto.periodTo, 'periodTo');
    if (periodFrom.getTime() >= periodTo.getTime()) {
      throw new BadRequestException({
        code: 'PAYOUT_PERIOD_INVALID',
        message: 'periodFrom must be strictly before periodTo',
      });
    }
    const method = String(dto.method ?? '').trim();
    if (!(RIDER_PAYOUT_METHODS as readonly string[]).includes(method)) {
      throw new BadRequestException(`method must be one of ${RIDER_PAYOUT_METHODS.join(', ')}`);
    }
    const notes = dto.notes === undefined || dto.notes === null ? undefined : String(dto.notes).trim();
    if (notes && notes.length > 500) throw new BadRequestException('notes must be at most 500 characters');
    const now = options.now instanceof Date ? options.now : new Date();

    let candidates: Array<{
      riderId: string;
      rider: any;
      amount: number;
      periodNet: number;
      ledgerBalance: number;
    }> = [];
    for (const riderId of riderIds) {
      const rider = plain(await this.riders.findOne({ companyId, riderId }).lean());
      if (!rider) {
        throw new NotFoundException({
          code: 'RIDER_NOT_FOUND',
          message: `Rider ${riderId} not found`,
          riderId,
        });
      }
      const entries = await this.ledger.getEntriesRaw(companyId, riderId);
      const periodNet = computePeriodLedgerNet(entries, periodFrom, periodTo);
      const rawBalance = Number(rider.ledgerBalance);
      const ledgerBalance = Number.isFinite(rawBalance)
        ? roundRiderMoney(rawBalance)
        : roundRiderMoney(entries.reduce((sum, entry) => sum + (Number(entry.amount) || 0), 0));
      const amount = computePayoutItemAmount({ ledgerBalance, periodNet });
      if (amount > 0) {
        candidates.push({ riderId, rider, amount, periodNet, ledgerBalance });
      }
    }
    if (candidates.length === 0) {
      throw new BadRequestException({
        code: 'NO_PAYOUT_DUE',
        message: 'No payable balance for the selected riders in this period',
      });
    }
    if (this.captainKyc) {
      const eligible: typeof candidates = [];
      const blockedByKyc: Array<{ riderId: string; code: string }> = [];
      for (const candidate of candidates) {
        try {
          await this.captainKyc.ensureBankVerifiedForPayout(candidate.riderId, companyId, {
            now,
            env: options.env ?? process.env,
          });
          eligible.push(candidate);
        } catch (error: any) {
          blockedByKyc.push({
            riderId: candidate.riderId,
            code: extractKycErrorCode(error, 'KYC_INCOMPLETE'),
          });
        }
      }
      if (eligible.length === 0) {
        const first = blockedByKyc[0];
        throw new ForbiddenException({
          code: first?.code || 'KYC_INCOMPLETE',
          reasonCode: first?.code || 'KYC_INCOMPLETE',
          message: 'Payout blocked: pilot KYC/bank verification is incomplete',
          blockedRiderIds: blockedByKyc.map((entry) => entry.riderId),
        });
      }
      candidates = eligible;
    }

    const payoutId = `rpay_${Date.now().toString(36)}_${randomBytes(4).toString('hex')}`;
    const totalAmount = roundRiderMoney(
      candidates.reduce((sum, candidate) => sum + candidate.amount, 0),
    );
    const riderCount = candidates.length;
    const itemIdForCandidate = (riderId: string): string => {
      const digest = createHash('sha256')
        .update(`${payoutId}|${riderId}`)
        .digest('hex')
        .slice(0, 16);
      return `rpi_${digest}`;
    };
    const adapterItems: RiderPayoutAdapterItem[] = candidates.map((candidate) => {
      const destination = this.payoutDestination(candidate.rider);
      return {
        itemId: itemIdForCandidate(candidate.riderId),
        riderId: candidate.riderId,
        amount: candidate.amount,
        method: method as 'bank' | 'upi',
        destination: destination ?? ({} as any),
        ...(candidate.rider?.payoutDestinationMasked
          ? { destinationMasked: String(candidate.rider.payoutDestinationMasked) }
          : {}),
      };
    });
    const adapter = resolveRiderPayoutAdapter(options.env ?? process.env);
    // Provider call happens before persistence: outage/fail-closed/missing
    // destination leaves no batch/ledger writes.
    const providerResult = await adapter.createPayout({
      batchId: payoutId,
      companyId,
      method: method as 'bank' | 'upi',
      totalAmount,
      riderCount,
      periodFrom,
      periodTo,
      riderIds: candidates.map((candidate) => candidate.riderId),
      items: adapterItems,
      ...(notes ? { notes } : {}),
    });

    const items = candidates.map((candidate) => {
      const itemId = itemIdForCandidate(candidate.riderId);
      return {
        payoutId: itemId,
        itemId,
        riderId: candidate.riderId,
        amount: candidate.amount,
        status: providerResult.status,
        reference:
          providerResult.itemReferences?.[candidate.riderId] ||
          providerResult.itemReferences?.[itemId] ||
          providerResult.reference,
        method,
        ...(candidate.rider?.payoutDestinationMasked
          ? { destinationMasked: String(candidate.rider.payoutDestinationMasked) }
          : {}),
      };
    });

    const doc: Record<string, any> = {
      payoutId,
      companyId,
      status: providerResult.status,
      method,
      periodFrom,
      periodTo,
      totalAmount,
      riderCount,
      provider: providerResult.provider,
      providerReference: providerResult.reference,
      live: providerResult.live,
      devMode: providerResult.devMode,
      disclosure: providerResult.disclosure,
      ...(notes ? { notes } : {}),
      items,
      createdBy: user?.sub,
      createdAt: now,
      updatedAt: now,
    };
    await this.payouts.create(doc as any);

    // Append exactly one payout ledger entry per item and link it back to the item.
    for (const item of items) {
      const ledgerResult = await this.ledger.recordPayoutEntry({
        companyId,
        riderId: item.riderId,
        payoutId,
        amount: item.amount,
        method,
        actorId: user?.sub,
        now,
      });
      (item as any).ledgerEntryId = ledgerResult.entry?.entryId;
      (item as any).balanceAfter = ledgerResult.entry?.balanceAfter;
      await this.riders.updateOne(
        { companyId, riderId: item.riderId },
        { $set: { lastPayoutAt: now } },
      );
    }
    await this.payouts.updateOne(
      { companyId, payoutId },
      { $set: { items, updatedAt: now } },
    );
    doc.items = items;

    await this.writeAudit({
      companyId,
      actorId: user?.sub,
      action: 'delivery.rider.payoutBatch.create',
      entity: 'rider.payoutBatch',
      entityId: payoutId,
      after: {
        payoutId,
        riderCount,
        totalAmount,
        method,
        status: providerResult.status,
        provider: providerResult.provider,
        devMode: providerResult.devMode,
        live: providerResult.live,
        periodFrom: periodFrom.toISOString(),
        periodTo: periodTo.toISOString(),
      },
    });
    return this.batchDto(doc);
  }

  private async reconcileBatch(batch: any, now?: Date): Promise<RiderPayoutReconciliationDto> {
    const companyId = String(batch?.companyId ?? '');
    const items: any[] = Array.isArray(batch?.items) ? batch.items : [];
    const entries: any[] = [];
    const riderBalances: Record<string, number | undefined> = {};
    const seenRiders = new Set<string>();
    for (const item of items) {
      const riderId = String(item?.riderId ?? '');
      if (!riderId || seenRiders.has(riderId)) continue;
      seenRiders.add(riderId);
      const riderEntries = await this.ledger.getEntriesRaw(companyId, riderId);
      entries.push(...riderEntries);
      const rider = plain(await this.riders.findOne({ companyId, riderId }).lean());
      if (rider && rider.ledgerBalance !== undefined && rider.ledgerBalance !== null) {
        riderBalances[riderId] = Number(rider.ledgerBalance);
      }
    }
    const result = reconcilePayoutBatchData({ batch, entries, riderBalances, now });
    const mismatchCount = Math.max(0, Number(result.mismatchCount) || 0);
    this.deliveryMetrics?.inc('delivery_payout_reconciliations_total', {
      result: mismatchCount > 0 ? 'mismatch' : 'matched',
    });
    if (mismatchCount > 0) {
      this.deliveryMetrics?.inc('delivery_ledger_reconciliation_mismatches_total', {}, mismatchCount);
    }
    return result;
  }

  async reconcileAll(
    user: AuthUser,
    query: AdminListQueryDto = {},
  ): Promise<RiderPayoutReconciliationDto[]> {
    const companyId = this.companyId(user);
    const rows = await this.queryBatches(companyId, query);
    const now = new Date();
    const out: RiderPayoutReconciliationDto[] = [];
    for (const row of rows) {
      out.push(await this.reconcileBatch(row, now));
    }
    return out;
  }

  async reconcileOne(
    user: AuthUser,
    payoutId: string,
    options: { now?: Date } = {},
  ): Promise<RiderPayoutReconciliationDto> {
    const companyId = this.companyId(user);
    const batch = await this.findBatch(companyId, payoutId);
    return this.reconcileBatch(batch, options.now);
  }

  async exportBatchCsv(user: AuthUser, payoutIdInput: string): Promise<RiderPayoutCsvDto> {
    const companyId = this.companyId(user);
    const batch = await this.findBatch(companyId, payoutIdInput);
    const { csv, rowCount } = formatPayoutBatchCsv(batch);
    const generatedAt = new Date();
    await this.writeAudit({
      companyId,
      actorId: user?.sub,
      action: 'delivery.rider.payoutBatch.csv',
      entity: 'rider.payoutBatch',
      entityId: String(batch.payoutId),
      after: { payoutId: String(batch.payoutId), rowCount },
    });
    return {
      batchId: String(batch.payoutId),
      filename: `rider-payout-${String(batch.payoutId)}.csv`,
      contentType: 'text/csv',
      rowCount,
      csv,
      generatedAt: generatedAt.toISOString(),
    };
  }
}
