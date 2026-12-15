import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { FxRate, FxRateDocument } from './schemas/fx-rate.schema';
import { AuditLogService } from '../common/audit/audit-log.service';
import {
  FX_DISCLAIMER,
  FX_PIVOT_CURRENCY,
  PAYMENT_CURRENCIES,
  SUPPORTED_DISPLAY_CURRENCIES,
  fallbackRates,
  normalizeDisplayCurrency,
} from './fx.constants';
import { buildRateTable, convertWithTable } from './fx.util';
import { UpsertFxRateDto } from './dto/fx.dto';

function toDay(value?: string | Date): Date {
  if (!value) {
    const now = new Date();
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  }
  const raw = String(value);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(raw)
    ? new Date(`${raw}T00:00:00.000Z`)
    : new Date(raw);
  if (Number.isNaN(date.getTime())) throw new BadRequestException('Invalid FX effective date');
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

function toCutoff(value?: string | Date): Date {
  const day = toDay(value);
  return new Date(day.getTime() + 86_400_000 - 1);
}

@Injectable()
export class FxService {
  constructor(
    @InjectModel(FxRate.name) private readonly rates: Model<FxRateDocument>,
    private readonly auditLog: AuditLogService,
  ) {}

  currencies() {
    return {
      pivot: FX_PIVOT_CURRENCY,
      currencies: SUPPORTED_DISPLAY_CURRENCIES.map((currency) => ({
        code: currency,
        fallbackRatePerInr: fallbackRates()[currency],
      })),
      paymentCurrencies: PAYMENT_CURRENCIES,
      displayOnly: true,
      disclaimer: FX_DISCLAIMER,
    };
  }

  async latestRows(date?: string | Date) {
    return this.rates
      .find({ effectiveDate: { $lte: toCutoff(date) } })
      .sort({ effectiveDate: -1, createdAt: -1 })
      .limit(1000)
      .lean();
  }

  async rateTable(baseCurrency = FX_PIVOT_CURRENCY, date?: string | Date) {
    const rows: any[] = await this.latestRows(date);
    const latest = new Map<string, any>();
    for (const row of rows) {
      const currency = String(row.quoteCurrency || '').toUpperCase();
      if (!latest.has(currency)) latest.set(currency, row);
    }
    const selected = [...latest.values()];
    const asOf = selected.reduce<string | null>((max, row) => {
      const value = new Date(row.effectiveDate).toISOString();
      return !max || value > max ? value : max;
    }, null);
    return buildRateTable(baseCurrency, selected, asOf);
  }

  async convert(amount: number, from: string, to: string, date?: string | Date) {
    const base = normalizeDisplayCurrency(from) || FX_PIVOT_CURRENCY;
    const table = await this.rateTable(base, date);
    return convertWithTable(amount, from, to, table);
  }

  async upsertRate(dto: UpsertFxRateDto, actorId?: string) {
    const currency = normalizeDisplayCurrency(dto.quoteCurrency);
    if (!currency) {
      throw new BadRequestException(
        `Unsupported quote currency. Use one of ${SUPPORTED_DISPLAY_CURRENCIES.join(', ')}`,
      );
    }
    if (currency === FX_PIVOT_CURRENCY) {
      throw new BadRequestException('INR is the pivot currency and is always 1');
    }
    const ratePerInr = Number(dto.ratePerInr);
    if (!Number.isFinite(ratePerInr) || ratePerInr <= 0) {
      throw new BadRequestException('ratePerInr must be a positive number');
    }
    const effectiveDate = toDay(dto.effectiveDate);
    const updated = await this.rates.findOneAndUpdate(
      { quoteCurrency: currency, effectiveDate },
      {
        $set: {
          quoteCurrency: currency,
          ratePerInr,
          effectiveDate,
          source: 'manual',
          createdBy: actorId,
          note: dto.note ? String(dto.note).slice(0, 500) : undefined,
        },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );
    await this.auditLog.write({
      companyId: 'platform',
      actorId,
      action: 'fx.rate_published',
      entity: 'fx_rate',
      entityId: String(updated._id),
      after: {
        quoteCurrency: currency,
        ratePerInr,
        effectiveDate: effectiveDate.toISOString(),
        note: dto.note,
      },
    });
    return {
      success: true,
      rate: updated.toObject ? updated.toObject() : updated,
      table: await this.rateTable(FX_PIVOT_CURRENCY, effectiveDate),
    };
  }

  async history(limit = 100) {
    const rows = await this.rates
      .find({})
      .sort({ effectiveDate: -1, createdAt: -1 })
      .limit(Math.min(500, Math.max(1, Number(limit) || 100)))
      .lean();
    return { success: true, data: rows, currencies: SUPPORTED_DISPLAY_CURRENCIES };
  }
}
