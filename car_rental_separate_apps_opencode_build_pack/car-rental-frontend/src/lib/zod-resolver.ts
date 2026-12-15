import { toNestErrors } from '@hookform/resolvers';
import type { FieldErrors, FieldValues, Resolver } from 'react-hook-form';
import type { ZodType } from 'zod';

/**
 * React Hook Form resolver compatible with Zod v4.
 *
 * `@hookform/resolvers@3` checks `ZodError.errors`, which Zod v4 removed in
 * favour of `ZodError.issues`. Without this adapter, any invalid form value
 * rejects the resolver promise and no field errors ever render.
 */
export function zodResolver<TFieldValues extends FieldValues>(
  schema: ZodType<TFieldValues, any, any>,
): Resolver<TFieldValues> {
  return async (values, _context, options) => {
    try {
      const data = await schema.parseAsync(values);
      return { values: data, errors: {} };
    } catch (error: any) {
      if (error && Array.isArray(error.issues)) {
        const flat: Record<string, { type: string; message: string }> = {};
        for (const issue of error.issues) {
          const name = Array.isArray(issue.path) ? issue.path.join('.') : '';
          if (!flat[name]) {
            flat[name] = {
              type: String(issue.code || 'validation'),
              message: String(issue.message || 'Invalid value'),
            };
          }
        }
        return {
          values: {},
          errors: toNestErrors(flat as FieldErrors, options as any) as FieldErrors<TFieldValues>,
        };
      }
      throw error;
    }
  };
}
