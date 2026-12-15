import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { BranchConfigService } from './branch-config.service';
import { localeCache } from './locale-cache';import { CompanySettings, CompanySettingsDocument } from './schemas/company-settings.schema';
import {
  DEFAULT_CURRENCY,
  DEFAULT_LOCALE,
  DEFAULT_TIMEZONE,
  isPaymentCurrencySupported,
  normalizeCurrency,
  normalizeLocale,
  PAYMENT_CURRENCIES,
} from './locale.constants';
import { normalizeDisplayCurrency } from '../fx/fx.constants';

export interface ResolvedLocale {
  companyId: string;
  branchId: string | null;
  locale: string;
  /** Settlement/ledger currency. */
  currency: string;
  /** Optional tenant default for display-only FX. */
  displayCurrency: string;
  timezone: string;
  paymentCurrency: string;
  sources: { locale: string; currency: string; displayCurrency: string; timezone: string };
}

/**
 * One resolver for locale, currency and timezone (S14).
 *
 * Precedence: branch config (already parent/company merged) > company settings
 * > defaults. Cached for 30s; cache entries expire naturally after a settings
 * change, so a stale read cannot outlive the same window used by entitlements.
 */
@Injectable()
export class LocaleResolverService {
  constructor(
    @InjectModel(CompanySettings.name) private readonly settings: Model<CompanySettingsDocument>,
    private readonly branchConfig: BranchConfigService,
  ) {}

  private validTimezone(value: unknown): string | null {
    const timezone = String(value ?? '').trim();
    if (!timezone) return null;
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: timezone }).format(new Date());
      return timezone;
    } catch {
      return null;
    }
  }

  async resolve(companyId: string, branchId?: string): Promise<ResolvedLocale> {
    const key = `${companyId}:${branchId || ''}`;
    const cached = localeCache.get(key);
    if (cached) return cached;

    const company: any = await this.settings.findOne({ companyId }).lean().catch(() => null);
    let branchEffective: any = {};
    let branchOverrides: any = {};
    if (branchId) {
      try {
        const resolved = await this.branchConfig.resolve(companyId, String(branchId));
        branchEffective = resolved?.effective ?? {};
        branchOverrides = resolved?.config ?? {};
      } catch {
        branchEffective = {};
        branchOverrides = {};
      }
    }

    const branchCurrency = normalizeCurrency(branchOverrides.currency);
    const companyCurrency = normalizeCurrency(company?.currency);
    const currency = normalizeCurrency(branchEffective.currency) || companyCurrency || DEFAULT_CURRENCY;
    const branchDisplayCurrency = normalizeDisplayCurrency(branchOverrides.displayCurrency);
    const companyDisplayCurrency = normalizeDisplayCurrency(company?.displayCurrency);
    const displayCurrency = branchDisplayCurrency || companyDisplayCurrency || currency;

    const branchLocale = normalizeLocale(branchOverrides.locale);
    const companyLocale = normalizeLocale(company?.locale);
    const locale = normalizeLocale(branchEffective.locale) || companyLocale || DEFAULT_LOCALE;

    const branchTimezone = this.validTimezone(branchOverrides.timezone);
    const companyTimezone = this.validTimezone(company?.timezone);
    const timezone = this.validTimezone(branchEffective.timezone) || companyTimezone || DEFAULT_TIMEZONE;

    const result: ResolvedLocale = {
      companyId,
      branchId: branchId ? String(branchId) : null,
      locale,
      currency,
      displayCurrency,
      timezone,
      paymentCurrency: PAYMENT_CURRENCIES[0],
      sources: {
        currency: branchCurrency ? 'branch' : companyCurrency ? 'company' : 'default',
        displayCurrency: branchDisplayCurrency
          ? 'branch'
          : companyDisplayCurrency
            ? 'company'
            : 'settlement',
        locale: branchLocale ? 'branch' : companyLocale ? 'company' : 'default',
        timezone: branchTimezone ? 'branch' : companyTimezone ? 'company' : 'default',
      },
    };
    localeCache.set(key, result);
    return result;
  }

  /** Online checkout is only available in currencies the provider supports. */
  assertOnlinePaymentCurrency(currency: unknown): void {
    const normalized = String(currency ?? DEFAULT_CURRENCY).toUpperCase();
    if (!isPaymentCurrencySupported(normalized)) {
      throw new BadRequestException(
        `Online payments are only available in ${PAYMENT_CURRENCIES.join(', ')}; this tenant is configured for ${normalized}`,
      );
    }
  }

  /** Server-side date rendering for PDFs/exports using the resolved zone. */
  formatDateTime(iso: string | Date | undefined, resolved: Pick<ResolvedLocale, 'locale' | 'timezone'>): string {
    if (!iso) return '';
    const date = new Date(iso);
    if (!Number.isFinite(date.getTime())) return '';
    return new Intl.DateTimeFormat(resolved.locale, {
      timeZone: resolved.timezone,
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(date);
  }
}
