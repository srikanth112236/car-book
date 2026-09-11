/**
 * Generates a default password based on the user's name, phone number, and role.
 *
 * Rules:
 * - Admin & admin-related roles (TENANT_ADMIN, SUPERADMIN, STAFF, BRANCH_ADMIN, etc.):
 *     <fullname>@<last 4 digits of mobile number>
 * - Customer:
 *     <name>@<last 4 digits of mobile number>
 *
 * Fallbacks:
 * - If phone digits < 4: uses '1234'
 * - If name is missing: uses 'Admin' for admin roles, 'Customer' for customer roles
 */
export function generateDefaultPassword(
  name?: string | null,
  phone?: string | null,
  role = 'CUSTOMER',
): string {
  const cleanName = (name || '').trim();
  const digits = (phone || '').replace(/\D/g, '');
  const last4 = digits.length >= 4 ? digits.slice(-4) : '1234';

  const isCustomer = (role || '').toUpperCase() === 'CUSTOMER';

  let namePart = cleanName;
  if (!namePart) {
    namePart = isCustomer ? 'Customer' : 'Admin';
  }

  return `${namePart}@${last4}`;
}
