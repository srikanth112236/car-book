import { z } from 'zod';

/**
 * Optional numeric form field: blank input (`''`) must mean "not provided",
 * not `0`. `z.coerce.number()` turns `''` into `0`, which then fails `.min()`
 * constraints and silently blocks optional fields such as lead passengers.
 */
export function optionalNumber<T extends z.ZodType<number, any, any>>(schema: T) {
  return z.preprocess(
    (value) => (value === '' || value === null || value === undefined ? undefined : value),
    schema.optional(),
  );
}

/** Standard RFC email regex check */
export const emailRegex = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;

/** Indian Phone number check (+91 followed by 10 digits starting with 6-9) */
export const indianPhoneRegex = /^(\+91[\s-]?)?[6-9]\d{9}$/;

/** Strict 10 digit Indian Mobile regex without prefix */
export const tenDigitPhoneRegex = /^[6-9]\d{9}$/;

export const emailSchema = z
  .string()
  .min(1, 'Email address is required')
  .regex(emailRegex, 'Please enter a valid email address (e.g. user@example.com)');

export const phoneSchema = z
  .string()
  .min(1, 'Mobile number is required')
  .refine(
    (val) => {
      const clean = val.replace(/[\s-]/g, '');
      if (clean.startsWith('+91')) {
        return clean.length === 13 && /^\+91[6-9]\d{9}$/.test(clean);
      }
      return clean.length === 10 && /^[6-9]\d{9}$/.test(clean);
    },
    { message: 'Mobile number must start with +91 and contain exactly 10 valid digits' }
  );

export const passwordSchema = z
  .string()
  .min(1, 'Password is required')
  .min(8, 'Password must be at least 8 characters');

export const nameSchema = z
  .string()
  .min(1, 'Full name is required')
  .min(2, 'Name must be at least 2 characters');

/** Format phone number to clean +91 XXXXX XXXXX string */
export function formatIndianPhone(value: string): string {
  let digits = value.replace(/\D/g, '');
  if (digits.startsWith('91') && digits.length > 10) {
    digits = digits.slice(2);
  }
  digits = digits.slice(0, 10);
  if (!digits) return '';
  return `+91 ${digits}`;
}
