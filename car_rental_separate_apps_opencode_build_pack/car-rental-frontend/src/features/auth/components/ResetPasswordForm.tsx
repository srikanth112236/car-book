import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { zodResolver } from '@hookform/resolvers/zod';
import { useResetPassword } from '@/features/auth/hooks/auth-mutations';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { passwordSchema } from '@/shared/utils/validation';

const schema = z
  .object({
    token: z.string().min(1, 'Reset token is required'),
    newPassword: passwordSchema,
    confirm: z.string().min(1, 'Please confirm your password'),
  })
  .refine((v) => v.newPassword === v.confirm, {
    message: "Passwords do not match",
    path: ['confirm'],
  });

export function ResetPasswordForm({ initialToken }: { initialToken: string }) {
  const { mutate, isPending } = useResetPassword();
  const {
    register,
    handleSubmit,
    formState: { errors, touchedFields },
  } = useForm<z.infer<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: { token: initialToken },
  });

  return (
    <form
      onSubmit={handleSubmit((v) => mutate({ token: v.token, newPassword: v.newPassword }))}
      className="space-y-4"
      noValidate
    >
      <div>
        <label htmlFor="rp-token" className="field-label">
          Reset Token
        </label>
        <Input
          id="rp-token"
          placeholder="Paste the reset token from email"
          error={errors.token?.message}
          success={touchedFields.token && !errors.token ? true : undefined}
          {...register('token')}
        />
      </div>

      <div>
        <label htmlFor="rp-pass" className="field-label">
          New Password
        </label>
        <Input
          id="rp-pass"
          type="password"
          autoComplete="new-password"
          placeholder="Minimum 6 characters"
          error={errors.newPassword?.message}
          success={touchedFields.newPassword && !errors.newPassword ? true : undefined}
          {...register('newPassword')}
        />
      </div>

      <div>
        <label htmlFor="rp-confirm" className="field-label">
          Confirm Password
        </label>
        <Input
          id="rp-confirm"
          type="password"
          autoComplete="new-password"
          placeholder="Repeat the new password"
          error={errors.confirm?.message}
          success={touchedFields.confirm && !errors.confirm ? true : undefined}
          {...register('confirm')}
        />
      </div>

      <Button
        type="submit"
        loading={isPending}
        className="w-full bg-amber-400 hover:bg-amber-500 text-slate-950 font-extrabold text-sm py-3 rounded-2xl shadow-md transition-all border-none"
      >
        Reset Password →
      </Button>
    </form>
  );
}
