import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { zodResolver } from '@hookform/resolvers/zod';
import { Link } from 'react-router-dom';
import { useLogin } from '@/features/auth/hooks/useLogin';
import type { WorkspaceOption } from '@/app/store';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Checkbox } from '@/shared/components/ui/Checkbox';
import { emailRegex, indianPhoneRegex } from '@/shared/utils/validation';

const loginSchema = z.object({
  email: z
    .string()
    .min(1, 'Email address or mobile number is required')
    .refine((val) => emailRegex.test(val) || indianPhoneRegex.test(val) || val.includes('@'), {
      message: 'Enter a valid email address (e.g. user@example.com) or 10-digit phone',
    }),
  password: z.string().min(1, 'Password is required'),
  rememberMe: z.boolean().optional(),
});

type FormValues = z.infer<typeof loginSchema>;

interface LoginFormProps {
  defaultEmail?: string;
}

export function LoginForm({ defaultEmail = '' }: LoginFormProps) {
  const { mutateAsync, isPending } = useLogin();
  const [workspaces, setWorkspaces] = useState<WorkspaceOption[] | null>(null);
  const [selectedCompany, setSelectedCompany] = useState('');
  const [pendingCreds, setPendingCreds] = useState<{ email: string; password: string } | null>(null);
  const [mfaRequired, setMfaRequired] = useState(false);
  const [mfaCode, setMfaCode] = useState('');
  const {
    register,
    handleSubmit,
    formState: { errors, touchedFields },
  } = useForm<FormValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: {
      email: defaultEmail,
      password: '',
      rememberMe: true,
    },
  });

  const handleLogin = async (v: FormValues) => {
    try {
      const result = await mutateAsync({ email: v.email, password: v.password });
      if (result?.requiresMfa) {
        setMfaRequired(true);
        setPendingCreds({ email: v.email, password: v.password });
        return;
      }
      if (result?.requiresWorkspaceSelection && result.workspaces?.length) {
        setWorkspaces(result.workspaces as WorkspaceOption[]);
        setSelectedCompany(result.workspaces[0].companyId);
        setPendingCreds({ email: v.email, password: v.password });
      }
    } catch {
      /* error toast is handled by the mutation */
    }
  };

  const continueToWorkspace = async () => {
    if (!pendingCreds || !selectedCompany) return;
    try {
      const result = await mutateAsync({ ...pendingCreds, companyId: selectedCompany });
      if (result?.requiresMfa) {
        setMfaRequired(true);
        setWorkspaces(null);
      }
    } catch {
      /* error toast is handled by the mutation */
    }
  };

  const verifyMfa = async () => {
    if (!pendingCreds || !mfaCode.trim()) return;
    try {
      const result = await mutateAsync({ ...pendingCreds, mfaToken: mfaCode.trim() });
      if (result?.requiresWorkspaceSelection && result.workspaces?.length) {
        setMfaRequired(false);
        setWorkspaces(result.workspaces as WorkspaceOption[]);
        setSelectedCompany(result.workspaces[0].companyId);
      }
    } catch {
      /* error toast is handled by the mutation */
    }
  };

  if (mfaRequired) {
    return (
      <div className="space-y-4">
        <div>
          <h3 className="text-sm font-bold text-slate-900">Two-factor verification</h3>
          <p className="mt-1 text-xs text-slate-500">
            Enter the 6-digit code from your authenticator app. You can also use a recovery code.
          </p>
        </div>
        <Input
          id="mfa-code"
          inputMode="numeric"
          autoComplete="one-time-code"
          placeholder="123456"
          value={mfaCode}
          onChange={(e) => setMfaCode(e.target.value)}
          maxLength={12}
        />
        <Button type="button" className="w-full" loading={isPending} onClick={verifyMfa}>
          Verify and sign in
        </Button>
        <button
          type="button"
          className="w-full text-center text-xs font-semibold text-slate-500 hover:text-slate-700"
          onClick={() => {
            setMfaRequired(false);
            setMfaCode('');
          }}
        >
          Back
        </button>
      </div>
    );
  }

  if (workspaces) {
    return (
      <div className="space-y-4">
        <div>
          <h3 className="text-sm font-bold text-slate-900">Choose a business</h3>
          <p className="mt-1 text-xs text-slate-500">
            This account belongs to {workspaces.length} businesses. Select the workspace to open.
          </p>
        </div>
        <div className="space-y-2">
          {workspaces.map((w) => {
            const active = selectedCompany === w.companyId;
            return (
              <button
                key={w.companyId}
                type="button"
                onClick={() => setSelectedCompany(w.companyId)}
                className={`w-full rounded-xl border p-3 text-left transition ${
                  active
                    ? 'border-teal-600 bg-teal-50 ring-1 ring-teal-600'
                    : 'border-slate-200 bg-white hover:border-slate-300'
                }`}
              >
                <div className="flex items-center justify-between gap-3">
                  <span className="text-sm font-bold text-slate-900">{w.name}</span>
                  <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                    {w.isOwner ? 'Owner' : 'Member'}
                  </span>
                </div>
                <div className="mt-0.5 font-mono text-[10.5px] text-slate-400">{w.companyId}</div>
              </button>
            );
          })}
        </div>
        <Button type="button" className="w-full" loading={isPending} onClick={continueToWorkspace}>
          Continue to workspace
        </Button>
        <button
          type="button"
          className="w-full text-center text-xs font-semibold text-slate-500 hover:text-slate-700"
          onClick={() => {
            setWorkspaces(null);
            setPendingCreds(null);
          }}
        >
          Use a different account
        </button>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit(handleLogin)} className="space-y-4" noValidate>
      <div>
        <label htmlFor="email" className="field-label">
          Email or Mobile Number
        </label>
        <Input
          id="email"
          type="email"
          autoComplete="username"
          placeholder="admin@company.local or +91 9876543210"
          error={errors.email?.message}
          success={touchedFields.email && !errors.email ? true : undefined}
          {...register('email')}
        />
      </div>

      <div>
        <div className="flex items-center justify-between mb-1.5">
          <label htmlFor="password" className="field-label mb-0">
            Password
          </label>
          <Link to="/forgot-password" className="text-xs font-bold text-teal-700 hover:underline">
            Forgot password?
          </Link>
        </div>
        <Input
          id="password"
          type="password"
          autoComplete="current-password"
          placeholder="••••••••••••"
          error={errors.password?.message}
          success={touchedFields.password && !errors.password ? true : undefined}
          {...register('password')}
        />
      </div>

      <div className="flex items-center justify-between py-1">
        <Checkbox
          id="rememberMe"
          label={<span className="text-xs font-medium text-slate-600">Keep me logged in</span>}
          {...register('rememberMe')}
        />
      </div>

      {/* Prominent Primary Button matching reference design */}
      <Button
        type="submit"
        loading={isPending}
        className="w-full bg-amber-400 hover:bg-amber-500 text-slate-950 font-extrabold text-sm py-3 rounded-2xl shadow-md transition-all border-none"
      >
        Sign In →
      </Button>

      {/* Social Login Options like reference design */}
      <div className="pt-2 space-y-3">
        <div className="relative flex items-center justify-center">
          <div className="w-full border-t border-slate-200" />
          <span className="absolute bg-white px-3 text-[11px] font-bold text-slate-400 uppercase tracking-wider">
            Or continue with
          </span>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <button
            type="button"
            onClick={() => alert('Social Sign In is configured via OAuth settings.')}
            className="flex items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white py-2.5 px-3 text-xs font-bold text-slate-700 hover:bg-slate-50 shadow-2xs transition"
          >
            <svg className="h-4 w-4" viewBox="0 0 24 24">
              <path fill="currentColor" d="M18.71 19.5c-.83 1.24-1.71 2.45-3.05 2.47-1.34.03-1.77-.79-3.29-.79-1.53 0-2 .77-3.27.82-1.31.05-2.3-1.32-3.14-2.53C4.25 17 2.94 12.45 4.7 9.39c.87-1.52 2.43-2.48 4.12-2.51 1.28-.02 2.5.87 3.29.87.78 0 2.26-1.07 3.81-.91.65.03 2.47.26 3.64 1.98-.09.06-2.17 1.28-2.15 3.81.03 3.02 2.65 4.03 2.68 4.04-.03.07-.42 1.44-1.38 2.83M15.97 6.32c.67-.82 1.13-1.96.99-3.12-.97.05-2.16.66-2.85 1.46-.62.72-1.16 1.88-1.01 3.01 1.09.08 2.2-.52 2.87-1.35z"/>
            </svg>
            <span>Apple</span>
          </button>

          <button
            type="button"
            onClick={() => alert('Social Sign In is configured via OAuth settings.')}
            className="flex items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white py-2.5 px-3 text-xs font-bold text-slate-700 hover:bg-slate-50 shadow-2xs transition"
          >
            <svg className="h-4 w-4" viewBox="0 0 24 24">
              <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
              <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
              <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"/>
              <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"/>
            </svg>
            <span>Google</span>
          </button>
        </div>
      </div>
    </form>
  );
}
