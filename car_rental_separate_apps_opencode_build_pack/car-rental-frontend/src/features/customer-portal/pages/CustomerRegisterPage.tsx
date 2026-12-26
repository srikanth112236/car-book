import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AuthLayout } from '@/features/auth/components/AuthLayout';
import { Button } from '@/shared/components/ui/Button';
import { deliveryApi, DeliveryApiError } from '@/features/public/api/deliveryApi';

interface RegisterFields {
  fullName: string;
  email: string;
  phone: string;
  password: string;
  termsAccepted: boolean;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function normalizePhone(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  return digits.length === 12 && digits.startsWith('91') ? digits.slice(2) : digits;
}

function validate(fields: RegisterFields): Record<string, string> {
  const errors: Record<string, string> = {};
  if (!fields.fullName.trim()) errors.fullName = 'Full name is required';
  else if (fields.fullName.trim().length < 2) errors.fullName = 'Full name must be at least 2 characters';
  if (!fields.email.trim()) errors.email = 'Email address is required';
  else if (!EMAIL_RE.test(fields.email.trim())) errors.email = 'Enter a valid email address';
  const phone = normalizePhone(fields.phone);
  if (!phone) errors.phone = 'Mobile number is required';
  else if (!/^[6-9][0-9]{9}$/.test(phone)) {
    errors.phone = 'Enter a 10-digit Indian mobile number starting with 6-9';
  }
  if (!fields.password) errors.password = 'Password is required';
  else if (fields.password.length < 8) errors.password = 'Password must be at least 8 characters';
  else if (fields.password.length > 128) errors.password = 'Password must be at most 128 characters';
  else if (!/(?=.*[A-Za-z])(?=.*\d)/.test(fields.password)) {
    errors.password = 'Password must contain at least one letter and one number';
  }
  if (!fields.termsAccepted) errors.terms = 'You must accept the terms and privacy policy';
  return errors;
}

function errorText(err: unknown): string {
  if (err instanceof DeliveryApiError) return err.message;
  if (err instanceof Error && err.message) return err.message;
  return 'Customer signup failed. Please try again.';
}

/**
 * Self-serve customer signup (Phase 2 login-to-book).
 *
 * Creates a verified-pending CUSTOMER portal account. Login is blocked until
 * the email verification link is opened (`/verify-email?token=...`). Workspace
 * signup remains at `/register`.
 */
export function CustomerRegisterPage() {
  const [searchParams] = useSearchParams();
  const companySlug = String(
    searchParams.get('company') || searchParams.get('companySlug') || '',
  ).trim();
  const redirect = String(searchParams.get('redirect') || '').trim();
  const safeRedirect = redirect.startsWith('/') && !redirect.startsWith('//') ? redirect : '';
  const loginQuery = new URLSearchParams();
  if (safeRedirect) loginQuery.set('redirect', safeRedirect);
  if (companySlug) loginQuery.set('company', companySlug);
  const loginTo = `/customer/login${loginQuery.toString() ? `?${loginQuery.toString()}` : ''}`;

  const [fields, setFields] = useState<RegisterFields>({
    fullName: '',
    email: '',
    phone: '',
    password: '',
    termsAccepted: false,
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [registered, setRegistered] = useState<{ email: string; message: string } | null>(null);
  const [resendNotice, setResendNotice] = useState<string | null>(null);

  const setField = (patch: Partial<RegisterFields>) => {
    setFields((prev) => ({ ...prev, ...patch }));
    setFormError(null);
    setResendNotice(null);
    setErrors((prev) => {
      const next = { ...prev };
      for (const key of Object.keys(patch)) {
        if (key === 'termsAccepted') delete next.terms;
        else delete next[key];
      }
      return next;
    });
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const nextErrors = validate(fields);
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) {
      setFormError('Please fix the highlighted fields before creating your account.');
      return;
    }
    setBusy(true);
    setFormError(null);
    try {
      const ack = await deliveryApi.registerCustomer({
        fullName: fields.fullName.trim(),
        email: fields.email.trim().toLowerCase(),
        phone: normalizePhone(fields.phone),
        password: fields.password,
        termsAccepted: true,
        ...(companySlug ? { companySlug } : {}),
      });
      setRegistered({ email: fields.email.trim().toLowerCase(), message: ack.message });
    } catch (err) {
      setFormError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const resend = async () => {
    if (!registered || busy) return;
    setBusy(true);
    setResendNotice(null);
    setFormError(null);
    try {
      const ack = await deliveryApi.resendCustomerVerification(
        registered.email,
        companySlug || undefined,
      );
      setResendNotice(ack.message);
    } catch (err) {
      setFormError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  if (registered) {
    return (
      <AuthLayout
        title="Check your email"
        subtitle="Customer account created. Verify your email before signing in to book a delivery."
        footerLink={{ text: 'Already verified?', actionText: 'Sign in', to: loginTo }}
      >
        <div data-testid="customer-register-page" className="space-y-4">
          <div
            role="status"
            data-testid="customer-register-success"
            className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-xs font-semibold leading-relaxed text-emerald-900"
          >
            {registered.message}
            <span className="mt-1 block font-normal">
              Sent to <span className="font-bold">{registered.email}</span>. The verification link expires in 24 hours.
            </span>
          </div>
          {resendNotice ? (
            <p
              role="status"
              data-testid="customer-register-resend-notice"
              className="rounded-xl border border-sky-200 bg-sky-50 px-3 py-2 text-xs font-semibold text-sky-900"
            >
              {resendNotice}
            </p>
          ) : null}
          {formError ? (
            <p
              role="alert"
              data-testid="customer-register-error"
              className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700"
            >
              {formError}
            </p>
          ) : null}
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              loading={busy}
              data-testid="customer-register-resend"
              onClick={() => void resend()}
            >
              Resend verification email
            </Button>
            <Link
              to={loginTo}
              data-testid="customer-register-go-login"
              className="rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-bold text-white hover:bg-slate-800"
            >
              Go to sign in
            </Link>
          </div>
        </div>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      title="Create a customer account"
      subtitle="Sign up once to book and track local deliveries from your account."
      footerLink={{ text: 'Already have an account?', actionText: 'Sign in', to: loginTo }}
    >
      <form
        data-testid="customer-register-page"
        className="space-y-3.5"
        noValidate
        onSubmit={(event) => void submit(event)}
      >
        {companySlug ? (
          <p className="rounded-xl border border-sky-200 bg-sky-50 px-3 py-2 text-xs font-semibold text-sky-900">
            Workspace: <span className="font-mono">{companySlug}</span>
          </p>
        ) : null}
        <div>
          <label htmlFor="customer-register-name" className="mb-1 block text-xs font-bold text-slate-700">
            Full name
          </label>
          <input
            id="customer-register-name"
            data-testid="customer-register-name"
            aria-label="Full name"
            autoComplete="name"
            value={fields.fullName}
            onChange={(event) => setField({ fullName: event.target.value })}
            className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none focus:border-teal-600 focus:ring-2 focus:ring-teal-600/15"
          />
          {errors.fullName ? (
            <p className="mt-1 text-[11px] font-semibold text-red-600">{errors.fullName}</p>
          ) : null}
        </div>
        <div>
          <label htmlFor="customer-register-email" className="mb-1 block text-xs font-bold text-slate-700">
            Email address
          </label>
          <input
            id="customer-register-email"
            data-testid="customer-register-email"
            aria-label="Email address"
            type="email"
            autoComplete="email"
            value={fields.email}
            onChange={(event) => setField({ email: event.target.value })}
            className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none focus:border-teal-600 focus:ring-2 focus:ring-teal-600/15"
          />
          {errors.email ? (
            <p className="mt-1 text-[11px] font-semibold text-red-600">{errors.email}</p>
          ) : null}
        </div>
        <div>
          <label htmlFor="customer-register-phone" className="mb-1 block text-xs font-bold text-slate-700">
            Mobile number (+91)
          </label>
          <input
            id="customer-register-phone"
            data-testid="customer-register-phone"
            aria-label="Mobile number"
            inputMode="numeric"
            autoComplete="tel"
            placeholder="9876543210"
            value={fields.phone}
            onChange={(event) => setField({ phone: event.target.value })}
            className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none focus:border-teal-600 focus:ring-2 focus:ring-teal-600/15"
          />
          {errors.phone ? (
            <p className="mt-1 text-[11px] font-semibold text-red-600">{errors.phone}</p>
          ) : null}
        </div>
        <div>
          <label htmlFor="customer-register-password" className="mb-1 block text-xs font-bold text-slate-700">
            Password
          </label>
          <input
            id="customer-register-password"
            data-testid="customer-register-password"
            aria-label="Password"
            type="password"
            autoComplete="new-password"
            value={fields.password}
            onChange={(event) => setField({ password: event.target.value })}
            className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none focus:border-teal-600 focus:ring-2 focus:ring-teal-600/15"
          />
          <p className="mt-1 text-[10px] text-slate-500">
            At least 8 characters, including a letter and a number.
          </p>
          {errors.password ? (
            <p className="mt-1 text-[11px] font-semibold text-red-600">{errors.password}</p>
          ) : null}
        </div>
        <label className="flex items-start gap-2 text-xs text-slate-600">
          <input
            id="customer-register-terms"
            data-testid="customer-register-terms"
            type="checkbox"
            checked={fields.termsAccepted}
            onChange={(event) => setField({ termsAccepted: event.target.checked })}
            className="mt-0.5"
          />
          <span>I accept the terms and privacy policy for my customer account.</span>
        </label>
        {errors.terms ? (
          <p className="text-[11px] font-semibold text-red-600">{errors.terms}</p>
        ) : null}
        {formError ? (
          <p
            role="alert"
            data-testid="customer-register-error"
            className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700"
          >
            {formError}
          </p>
        ) : null}
        <Button
          type="submit"
          loading={busy}
          data-testid="customer-register-submit"
          className="w-full rounded-2xl py-3 text-sm font-extrabold"
        >
          Create customer account
        </Button>
      </form>
    </AuthLayout>
  );
}
