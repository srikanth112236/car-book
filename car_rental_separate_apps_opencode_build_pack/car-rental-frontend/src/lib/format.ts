/** Consistent money formatting across all finance UI. */
import { formatMoney } from './money';

export function inr(amount: number | undefined | null): string {
  // Delegates to the active tenant/branch currency (LocaleProvider). Defaults
  // to INR when no settings have loaded yet.
  return formatMoney(amount);
}

export function fmtDate(iso?: string): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleDateString();
}

export function fmtDateTime(iso?: string): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleString();
}
