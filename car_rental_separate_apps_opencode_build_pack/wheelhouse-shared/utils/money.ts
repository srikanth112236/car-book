/**
 * Formats integer paise into Indian Rupee display string (`en-IN`).
 * Whole rupees omit decimals (`₹45`, `₹1,250`).
 */
export function formatInrPaise(
  paise: number,
  options: { showDecimals?: boolean } = {},
): string {
  const safe = Number.isFinite(paise) ? Math.round(paise) : 0;
  const rupees = safe / 100;
  const hasFraction = safe % 100 !== 0;
  const fractionDigits = options.showDecimals || hasFraction ? 2 : 0;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  }).format(rupees);
}
