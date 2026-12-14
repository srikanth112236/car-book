import { randomInt } from 'crypto';

/**
 * Generates a one-time temporary password for a newly created account.
 *
 * Rules:
 * - Admin / staff / customer accounts all use: <name>@<6 random digits>
 * - The random suffix makes the password unguessable even when the person's
 *   name and phone number are publicly known.
 * - The caller is responsible for showing this password once to the admin who
 *   created the account.
 *
 * Fallbacks:
 * - If name is missing: 'Admin' for staff roles, 'Customer' for customers.
 */
export function generateDefaultPassword(
  name?: string | null,
  _phone?: string | null,
  role = 'CUSTOMER',
): string {
  const cleanName = (name || '').trim();
  const isCustomer = (role || '').toUpperCase() === 'CUSTOMER';
  const namePart = cleanName || (isCustomer ? 'Customer' : 'Admin');
  const suffix = randomInt(0, 1_000_000).toString().padStart(6, '0');

  return `${namePart}@${suffix}`;
}
