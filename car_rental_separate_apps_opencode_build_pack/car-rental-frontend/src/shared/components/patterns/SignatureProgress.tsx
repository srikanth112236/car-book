import { cn } from '@/lib/cn';

export type SignatureRoleState = {
  key: string;
  label: string;
  signed: boolean;
  signedAt?: string | null;
  /** Optional roles do not block a "fully signed" outcome. */
  optional?: boolean;
};

/**
 * Signature progress for contracts.
 *
 * - Default: segmented track + a label row per role.
 * - `compact`: track + one summary line, for table cells.
 */
export function SignatureProgress({
  roles,
  compact = false,
  className,
}: {
  roles: SignatureRoleState[];
  compact?: boolean;
  className?: string;
}) {
  const required = roles.filter((role) => !role.optional);
  const signedRequired = required.filter((role) => role.signed).length;
  const complete = required.length > 0 && signedRequired === required.length;

  return (
    <div className={cn('min-w-[9rem]', className)}>
      <div
        className="flex gap-1"
        role="img"
        aria-label={`${signedRequired} of ${required.length} required signatures`}
      >
        {roles.map((role) => (
          <span
            key={role.key}
            className={cn(
              'h-1.5 flex-1 rounded-full',
              role.signed ? 'bg-ok' : role.optional ? 'bg-line/70' : 'bg-warn/40',
            )}
          />
        ))}
      </div>

      {compact ? (
        <p className={cn('mt-1.5 text-[11px] font-semibold', complete ? 'text-ok' : 'text-ink-mute')}>
          {complete ? 'All signatures recorded' : `${signedRequired} of ${required.length} signed`}
        </p>
      ) : (
        <ul className="mt-2 space-y-1">
          {roles.map((role) => (
            <li key={role.key} className="flex items-baseline justify-between gap-2 text-[11px]">
              <span className="inline-flex items-center gap-1.5 text-ink-soft">
                <span
                  className={cn(
                    'h-1.5 w-1.5 rounded-full',
                    role.signed ? 'bg-ok' : role.optional ? 'bg-ink-mute/50' : 'bg-warn',
                  )}
                  aria-hidden="true"
                />
                {role.label}
                {role.optional && <span className="text-ink-mute">(optional)</span>}
              </span>
              <span className={role.signed ? 'font-semibold text-ok' : 'text-ink-mute'}>
                {role.signed ? role.signedAt || 'Signed' : 'Waiting'}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
