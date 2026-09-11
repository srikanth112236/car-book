import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { zodResolver } from '@hookform/resolvers/zod';
import { useChangePassword } from '@/features/auth/hooks/auth-mutations';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';

const schema = z
  .object({
    currentPassword: z.string().min(1, 'Current password is required'),
    newPassword: z.string().min(8, 'Minimum 8 characters'),
    confirm: z.string(),
  })
  .refine((v) => v.newPassword === v.confirm, { message: "Passwords don't match", path: ['confirm'] });

export function ChangePasswordForm() {
  const { mutate, isPending } = useChangePassword();
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<z.infer<typeof schema>>({ resolver: zodResolver(schema) });

  return (
    <form
      onSubmit={handleSubmit((v) => mutate({ currentPassword: v.currentPassword, newPassword: v.newPassword }))}
      className="space-y-4"
      noValidate
    >
      <div>
        <label htmlFor="cp-current" className="field-label">
          Current password
        </label>
        <Input
          id="cp-current"
          type="password"
          autoComplete="current-password"
          error={errors.currentPassword?.message}
          {...register('currentPassword')}
        />
      </div>
      <div>
        <label htmlFor="cp-new" className="field-label">
          New password
        </label>
        <Input
          id="cp-new"
          type="password"
          autoComplete="new-password"
          placeholder="Minimum 8 characters"
          error={errors.newPassword?.message}
          {...register('newPassword')}
        />
      </div>
      <div>
        <label htmlFor="cp-confirm" className="field-label">
          Confirm new password
        </label>
        <Input
          id="cp-confirm"
          type="password"
          autoComplete="new-password"
          error={errors.confirm?.message}
          {...register('confirm')}
        />
      </div>
      <Button type="submit" loading={isPending}>
        Change password
      </Button>
      <p className="text-xs text-ink-mute">Changing your password signs you out on all devices.</p>
    </form>
  );
}
