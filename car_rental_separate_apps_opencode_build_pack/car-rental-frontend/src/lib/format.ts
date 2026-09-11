/** Consistent money formatting across all finance UI. */
export function inr(amount: number | undefined | null): string {
  return `₹${Number(amount ?? 0).toLocaleString('en-IN')}`;
}

export function fmtDate(iso?: string): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleDateString();
}

export function fmtDateTime(iso?: string): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleString();
}
