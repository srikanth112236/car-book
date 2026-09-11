/** Money helpers: store UTC-agnostic INR, round to 2 decimals / paise. */
export function round2(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

export function toPaise(inr: number): number {
  return Math.round((Number(inr) || 0) * 100);
}

export function fromPaise(paise: number): number {
  return round2((Number(paise) || 0) / 100);
}
