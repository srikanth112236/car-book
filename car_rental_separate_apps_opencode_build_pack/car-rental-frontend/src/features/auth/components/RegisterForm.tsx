import { useEffect, useRef, useState } from 'react';
import { useForm, Controller } from 'react-hook-form';
import { z } from 'zod';
import { zodResolver } from '@hookform/resolvers/zod';
import { useNavigate } from 'react-router-dom';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { PhoneInput } from '@/shared/components/ui/PhoneInput';
import { Checkbox } from '@/shared/components/ui/Checkbox';
import { nameSchema, emailSchema, phoneSchema, passwordSchema } from '@/shared/utils/validation';
import { api, ApiError } from '@/lib/api-client';

const registerSchema = z.object({
  fullName: nameSchema,
  companyName: nameSchema,
  email: emailSchema,
  phone: phoneSchema,
  password: passwordSchema,
  website: z.string().optional(),
  agreeTerms: z.boolean().refine((val) => val === true, {
    message: 'You must accept the terms and conditions',
  }),
});

type RegisterFormValues = z.infer<typeof registerSchema>;

export function RegisterForm() {
  const navigate = useNavigate();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [successMsg, setSuccessMsg] = useState('');

  const {
    register,
    control,
    handleSubmit,
    formState: { errors, touchedFields },
  } = useForm<RegisterFormValues>({
    resolver: zodResolver(registerSchema),
    defaultValues: {
      fullName: '',
      companyName: '',
      email: '',
      phone: '+91 ',
      password: '',
      website: '',
      agreeTerms: false,
    },
  });

  const [serverError, setServerError] = useState('');
  const turnstileRef = useRef<HTMLDivElement | null>(null);
  const [turnstileToken, setTurnstileToken] = useState('');
  const siteKey = (import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined) || '';

  useEffect(() => {
    if (!siteKey || !turnstileRef.current) return;
    const render = () => {
      const turnstile = (window as any).turnstile;
      if (!turnstile || !turnstileRef.current) return;
      turnstile.render(turnstileRef.current, {
        sitekey: siteKey,
        callback: (token: string) => setTurnstileToken(token),
        'expired-callback': () => setTurnstileToken(''),
      });
    };
    if ((window as any).turnstile) {
      render();
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    script.async = true;
    script.onload = render;
    document.head.appendChild(script);
  }, [siteKey]);

  const onSubmit = async (data: RegisterFormValues) => {
    setIsSubmitting(true);
    setServerError('');
    setSuccessMsg('');
    try {
      const cleanedPhone = data.phone.replace(/\s+/g, '');

      const result: any = await api.post('/auth/register', {
        name: data.fullName,
        email: data.email,
        password: data.password,
        phone: cleanedPhone,
        companyName: data.companyName,
        website: data.website || undefined,
        turnstileToken: turnstileToken || undefined,
      });

      if (result?.data?.verificationRequired) {
        setSuccessMsg('Account created. Verify your email before signing in.');
        return;
      }
      setSuccessMsg('Account registered successfully! Redirecting to login...');
      setTimeout(() => {
        navigate('/login?registered=true&email=' + encodeURIComponent(data.email));
      }, 1200);
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Registration failed. Please try again.';
      setServerError(msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="space-y-3.5" noValidate>
      {serverError && (
        <div className="rounded-2xl border border-red-200 bg-red-50 p-3.5 text-xs font-semibold text-red-800 shadow-xs flex items-center gap-2">
          <span>✕</span>
          <span>{serverError}</span>
        </div>
      )}
      {successMsg && (
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-3.5 text-xs font-semibold text-emerald-800 shadow-xs flex items-center gap-2">
          <span>✓</span>
          <span>{successMsg}</span>
        </div>
      )}

      {/* Full Name */}
      <div>
        <label htmlFor="fullName" className="field-label">
          Full Name
        </label>
        <Input
          id="fullName"
          placeholder="Amélie Laurent"
          error={errors.fullName?.message}
          success={touchedFields.fullName && !errors.fullName ? true : undefined}
          {...register('fullName')}
        />
      </div>

      {/* Company / Workspace Name */}
      <div>
        <label htmlFor="companyName" className="field-label">
          Company / Rental Business Name
        </label>
        <Input
          id="companyName"
          placeholder="e.g. Horizon City Rentals"
          error={errors.companyName?.message}
          success={touchedFields.companyName && !errors.companyName ? true : undefined}
          {...register('companyName')}
        />
      </div>

      {/* Email Address */}
      <div>
        <label htmlFor="reg-email" className="field-label">
          Email Address
        </label>
        <Input
          id="reg-email"
          type="email"
          autoComplete="username"
          placeholder="amelielaurent7622@gmail.com"
          error={errors.email?.message}
          success={touchedFields.email && !errors.email ? true : undefined}
          {...register('email')}
        />
      </div>

      {/* Mobile Number with +91 prefix and 10 digits validation */}
      <div>
        <label htmlFor="reg-phone" className="field-label">
          Mobile Number (+91)
        </label>
        <Controller
          name="phone"
          control={control}
          render={({ field }) => (
            <PhoneInput
              id="reg-phone"
              value={field.value}
              onChange={field.onChange}
              error={errors.phone?.message}
              success={touchedFields.phone && !errors.phone ? true : undefined}
            />
          )}
        />
      </div>

      {/* Password with Eye Toggle */}
      <div>
        <label htmlFor="reg-password" className="field-label">
          Password
        </label>
        <Input
          id="reg-password"
          type="password"
          autoComplete="new-password"
          placeholder="Minimum 8 characters"
          error={errors.password?.message}
          success={touchedFields.password && !errors.password ? true : undefined}
          {...register('password')}
        />
      </div>

      {/* Terms Checkbox */}
      <div className="py-1">
        <Checkbox
          id="agreeTerms"
          label={
            <span className="text-xs text-slate-600">
              I agree to the <span className="font-bold text-slate-800">Terms of Service</span> and <span className="font-bold text-slate-800">Privacy Policy</span>
            </span>
          }
          error={errors.agreeTerms?.message}
          {...register('agreeTerms')}
        />
      </div>

      <input
        {...register('website')}
        type="text"
        tabIndex={-1}
        autoComplete="off"
        aria-hidden="true"
        style={{ position: 'absolute', left: '-9999px', width: 1, height: 1, opacity: 0 }}
      />
      {siteKey && <div ref={turnstileRef} className="flex justify-center py-1" />}

      {/* Submit Button */}
      <Button
        type="submit"
        loading={isSubmitting}
        disabled={Boolean(siteKey && !turnstileToken)}
        className="w-full bg-amber-400 hover:bg-amber-500 text-slate-950 font-extrabold text-sm py-3 rounded-2xl shadow-md transition-all border-none"
      >
        Submit / Create Account →
      </Button>

      {/* Social Login Options like reference design */}
      <div className="pt-2 space-y-3">
        <div className="relative flex items-center justify-center">
          <div className="w-full border-t border-slate-200" />
          <span className="absolute bg-white px-3 text-[11px] font-bold text-slate-400 uppercase tracking-wider">
            Or sign up with
          </span>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <button
            type="button"
            onClick={() => alert('Apple sign up configured via OAuth')}
            className="flex items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white py-2.5 px-3 text-xs font-bold text-slate-700 hover:bg-slate-50 shadow-2xs transition"
          >
            <svg className="h-4 w-4" viewBox="0 0 24 24">
              <path fill="currentColor" d="M18.71 19.5c-.83 1.24-1.71 2.45-3.05 2.47-1.34.03-1.77-.79-3.29-.79-1.53 0-2 .77-3.27.82-1.31.05-2.3-1.32-3.14-2.53C4.25 17 2.94 12.45 4.7 9.39c.87-1.52 2.43-2.48 4.12-2.51 1.28-.02 2.5.87 3.29.87.78 0 2.26-1.07 3.81-.91.65.03 2.47.26 3.64 1.98-.09.06-2.17 1.28-2.15 3.81.03 3.02 2.65 4.03 2.68 4.04-.03.07-.42 1.44-1.38 2.83M15.97 6.32c.67-.82 1.13-1.96.99-3.12-.97.05-2.16.66-2.85 1.46-.62.72-1.16 1.88-1.01 3.01 1.09.08 2.2-.52 2.87-1.35z"/>
            </svg>
            <span>Apple</span>
          </button>

          <button
            type="button"
            onClick={() => alert('Google sign up configured via OAuth')}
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
