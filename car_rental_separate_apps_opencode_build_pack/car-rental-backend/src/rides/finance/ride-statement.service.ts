import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Optional,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AuditLogService } from '../../common/audit/audit-log.service';
import { istDayKey } from '../contracts/ride-money.rules';
import type { RideRiderPrincipal } from '../security/ride-rider-auth';
import { findManyLean, normalizeNow } from '../rides/ride-store.utils';
import {
  buildRideStatement,
  buildRideStatementCsv,
} from './ride-payout-request.rules';
import { MobilityLedgerEntry } from './schemas/mobility-ledger-entry.schema';
import { RideFinancial } from './schemas/ride-financial.schema';

/**
 * Rider earnings statement service (P1.1).
 *
 * GET /rider/rides/finance/statement?from&to&format=json|csv
 *
 * Built from the append-only mobility ledger (opening balance = sum before
 * `from`; running balance per entry) plus immutable ride financials for the
 * gross/commission/free-day breakdown, so totals always reconcile to the
 * ledger. CSV exports are audited (`rider.statement.exported`).
 */

export const RIDE_STATEMENT_AUDIT_ACTION = 'rider.statement.exported';
export const RIDE_STATEMENT_MAX_DAYS = 366;

function clean(value: unknown): string {
  return String(value ?? '').trim();
}

function parseDateInput(value: unknown, label: string): Date | null {
  if (value === undefined || value === null || String(value).trim() === '') return null;
  const date = value instanceof Date ? value : new Date(String(value));
  if (!Number.isFinite(date.getTime())) {
    throw new BadRequestException({
      code: 'RIDE_STATEMENT_INVALID',
      reasonCode: 'INVALID_DATE',
      message: `${label} must be a valid ISO date`,
    });
  }
  return date;
}

function istDayStart(dayKey: string): Date {
  const [year, month, day] = dayKey.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day) - 330 * 60_000);
}

@Injectable()
export class RideStatementService {
  constructor(
    @InjectModel(MobilityLedgerEntry.name)
    private readonly entries: Model<any>,
    @InjectModel(RideFinancial.name)
    private readonly financials: Model<any>,
    @Optional() private readonly audit?: AuditLogService,
  ) {}

  private async writeAudit(entry: any): Promise<void> {
    if (!this.audit) return;
    try {
      await this.audit.write(entry);
    } catch {
      /* audit best-effort */
    }
  }

  async getStatement(
    rider: RideRiderPrincipal,
    query: { from?: string; to?: string; format?: string; page?: number; limit?: number } = {},
    options: { now?: Date; env?: NodeJS.ProcessEnv } = {},
  ): Promise<Record<string, any>> {
    const companyId = clean((rider as any)?.companyId);
    const riderId = clean((rider as any)?.riderId);
    if (!companyId || !riderId) {
      throw new ForbiddenException({ code: 'RIDE_FORBIDDEN', message: 'Rider identity is incomplete' });
    }
    const now = normalizeNow(options.now);
    const formatRaw = clean(query?.format).toLowerCase();
    const format = formatRaw === 'csv' ? 'csv' : 'json';
    if (formatRaw && formatRaw !== 'json' && formatRaw !== 'csv') {
      throw new BadRequestException({
        code: 'RIDE_STATEMENT_INVALID',
        reasonCode: 'INVALID_FORMAT',
        message: 'format must be json or csv',
      });
    }

    const todayKey = istDayKey(now);
    const defaultTo = istDayStart(todayKey);
    defaultTo.setTime(defaultTo.getTime() + 86_400_000);
    const [year, month] = todayKey.split('-').map(Number);
    const defaultFrom = istDayStart(`${year}-${String(month).padStart(2, '0')}-01`);

    const from = parseDateInput(query?.from, 'from') ?? defaultFrom;
    const to = parseDateInput(query?.to, 'to') ?? defaultTo;
    if (from.getTime() >= to.getTime()) {
      throw new BadRequestException({
        code: 'RIDE_STATEMENT_INVALID',
        reasonCode: 'INVALID_RANGE',
        message: 'from must be before to',
      });
    }
    const rangeDays = (to.getTime() - from.getTime()) / 86_400_000;
    if (rangeDays > RIDE_STATEMENT_MAX_DAYS) {
      throw new BadRequestException({
        code: 'RIDE_STATEMENT_INVALID',
        reasonCode: 'RANGE_TOO_LARGE',
        message: `statement range must be ${RIDE_STATEMENT_MAX_DAYS} days or fewer`,
      });
    }

    const [beforeRows, rows, fins] = await Promise.all([
      findManyLean(
        this.entries,
        { companyId, riderId, occurredAt: { $lt: from } },
        undefined,
        { limit: 100_000 },
      ),
      findManyLean(
        this.entries,
        { companyId, riderId, occurredAt: { $gte: from, $lt: to } },
        undefined,
        { sort: { occurredAt: 1 }, limit: 10_000 },
      ),
      findManyLean(
        this.financials,
        { companyId, riderId, completedAt: { $gte: from, $lt: to } },
        undefined,
        { sort: { completedAt: 1 }, limit: 100_000 },
      ),
    ]);

    const openingBalancePaise = beforeRows.reduce(
      (sum: number, row: any) => sum + (Number.isSafeInteger(Number(row?.amountPaise)) ? Number(row.amountPaise) : 0),
      0,
    );
    const statement = buildRideStatement({
      openingBalancePaise,
      entries: rows.map((row: any) => ({
        entryId: String(row.entryId ?? ''),
        type: String(row.type ?? ''),
        amountPaise: Number(row.amountPaise) || 0,
        ...(row.rideId ? { rideId: String(row.rideId) } : {}),
        ...(row.description ? { description: String(row.description).slice(0, 300) } : {}),
        occurredAt: row.occurredAt,
      })),
      financials: fins,
    });

    const base = {
      riderId,
      currency: 'INR',
      from: from.toISOString(),
      to: to.toISOString(),
      generatedAt: now.toISOString(),
      openingBalancePaise: statement.openingBalancePaise,
      closingBalancePaise: statement.closingBalancePaise,
      ledgerNetChangePaise: statement.ledgerNetChangePaise,
      totals: statement.totals,
    };

    if (format === 'csv') {
      const csvShape = buildRideStatementCsv({ from, to, entries: statement.entries });
      await this.writeAudit({
        companyId,
        actorId: riderId,
        action: RIDE_STATEMENT_AUDIT_ACTION,
        entity: 'rides.riderStatement',
        entityId: riderId,
        after: {
          from: base.from,
          to: base.to,
          rowCount: csvShape.rowCount,
          closingBalancePaise: statement.closingBalancePaise,
          totals: statement.totals,
        },
      });
      return {
        ...base,
        entries: [],
        filename: csvShape.filename,
        contentType: csvShape.contentType,
        rowCount: csvShape.rowCount,
        csv: csvShape.csv,
      };
    }

    return {
      ...base,
      entries: statement.entries.map((entry) => ({
        entryId: entry.entryId,
        type: entry.type,
        label: entry.label,
        amountPaise: entry.amountPaise,
        balanceAfterPaise: entry.balanceAfterPaise,
        ...(entry.rideId ? { rideId: entry.rideId } : {}),
        ...(entry.description ? { description: entry.description } : {}),
        occurredAt:
          entry.occurredAt instanceof Date
            ? entry.occurredAt.toISOString()
            : new Date(String(entry.occurredAt)).toISOString(),
      })),
    };
  }
}
