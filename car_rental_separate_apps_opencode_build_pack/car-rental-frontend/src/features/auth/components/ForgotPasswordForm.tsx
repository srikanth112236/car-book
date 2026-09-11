import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForgotPassword } from '@/features/auth/hooks/auth-mutations';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { emailSchema } from '@/shared/utils/validation';

const schema = z.object({ email: emailSchema });

export function ForgotPasswordForm() {
  const { mutate, isPending, isSuccess } = useForgotPassword();
  const {
    register,
    handleSubmit,
    formState: { errors, touchedFields },
  } = useForm<z.infer<typeof schema>>({ resolver: zodResolver(schema) });

  return (
    <div className="space-y-4">
      <form onSubmit={handleSubmit((v) => mutate(v.email))} className="space-y-4" noValidate>
        <div>
          <label htmlFor="fp-email" className="field-label">
            Work or Registered Email
          </label>
          <Input
            id="fp-email"
            type="email"
            autoComplete="username"
            placeholder="you@company.com"
            error={errors.email?.message}
            success={touchedFields.email && !errors.email ? true : undefined}
            {...register('email')}
          />
        </div>
        <Button
          type="submit"
          loading={isPending}
          className="w-full bg-amber-400 hover:bg-amber-500 text-slate-950 font-extrabold text-sm py-3 rounded-2xl shadow-md transition-all border-none"
        >
          Send Reset Link →
        </Button>
      </form>
      {isSuccess && (
        <div role="status" className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-xs text-emerald-900 shadow-xs">
          <p className="font-bold">If an account exists for this email, a reset link has been sent.</p>
          <p className="mt-1 font-medium text-emerald-700">Check your inbox for password reset instructions.</p>
        </div>
      )}
    </div>
  );
}
