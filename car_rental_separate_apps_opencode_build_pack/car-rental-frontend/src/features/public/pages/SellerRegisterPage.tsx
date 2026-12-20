import React, { useRef, useState } from 'react';
import { api, ApiError } from '@/lib/api-client';
import { TurnstileWidget, type TurnstileHandle } from '@/shared/components/security/TurnstileWidget';

const TURNSTILE_SITE_KEY = String(import.meta.env.VITE_TURNSTILE_SITEKEY || '').trim();

/**
 * Independent marketplace seller signup. Creates a real workspace through the
 * same tenant registration pipeline, then attaches an independent seller row
 * and the VENDOR_ADMIN workspace role.
 */
export const SellerRegisterPage: React.FC = () => {
  const [form, setForm] = useState({
    name: '',
    email: '',
    phone: '',
    password: '',
    companyName: '',
    gstin: '',
    pan: '',
  });
  const [submitted, setSubmitted] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [turnstileToken, setTurnstileToken] = useState('');
  const turnstileRef = useRef<TurnstileHandle | null>(null);

  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm((prev) => ({ ...prev, [key]: e.target.value }));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (TURNSTILE_SITE_KEY && !turnstileToken) {
      setError('Complete the human verification before submitting.');
      return;
    }
    setLoading(true);
    try {
      const result = await api<{ message?: string; verificationRequired?: boolean }>('/marketplace/sellers/register', {
        method: 'POST',
        body: {
          name: form.name,
          email: form.email,
          phone: form.phone,
          password: form.password,
          companyName: form.companyName,
          gstin: form.gstin || undefined,
          pan: form.pan || undefined,
          turnstileToken: turnstileToken || undefined,
        },
      });
      setSubmitted(
        result?.verificationRequired
          ? 'Account created. Check your email to verify it before signing in.'
          : result?.message || 'Account created. You can sign in now and continue onboarding.',
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not create your seller account. Please try again.');
    } finally {
      turnstileRef.current?.reset();
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-100 flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-xl border border-slate-200 max-w-lg w-full p-8 space-y-6">
        <div className="text-center space-y-2">
          <div className="inline-block p-3 bg-teal-50 text-teal-700 rounded-full text-2xl">🚗</div>
          <h1 className="text-2xl font-bold text-slate-900">List your fleet</h1>
          <p className="text-xs text-slate-500">
            Join the marketplace as a seller: cars, bikes, buses, trucks, equipment and more. Tenant companies,
            their sub-vendors and independent companies all use the same portal.
          </p>
        </div>

        {error && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700">{error}</div>
        )}

        {submitted ? (
          <div className="p-6 bg-emerald-50 border border-emerald-200 rounded-xl text-center space-y-3">
            <div className="text-3xl">🎉</div>
            <h2 className="text-base font-bold text-emerald-900">Seller account created</h2>
            <p className="text-xs text-emerald-700 leading-relaxed">{submitted}</p>
            <a href="/login" className="inline-block mt-2 px-4 py-2 bg-emerald-600 text-white rounded text-xs font-bold shadow hover:bg-emerald-700 transition-all">
              Go to sign in
            </a>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            {[
              ['Your name', 'name', 'text'],
              ['Work email', 'email', 'email'],
              ['Phone', 'phone', 'tel'],
              ['Company name', 'companyName', 'text'],
              ['GSTIN (optional)', 'gstin', 'text'],
              ['PAN (optional)', 'pan', 'text'],
              ['Password', 'password', 'password'],
            ].map(([label, key, type]) => (
              <div key={key}>
                <label className="block text-xs font-semibold text-slate-700 mb-1">{label}</label>
                <input
                  type={type}
                  required={key !== 'gstin' && key !== 'pan'}
                  minLength={key === 'password' ? 8 : undefined}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  value={(form as any)[key]}
                  onChange={set(key as keyof typeof form)}
                />
              </div>
            ))}
            <TurnstileWidget action="seller-register" onToken={setTurnstileToken} handleRef={turnstileRef} />
            <button
              type="submit"
              disabled={loading || Boolean(TURNSTILE_SITE_KEY && !turnstileToken)}
              className="w-full rounded-lg bg-teal-700 px-4 py-2 text-sm font-bold text-white shadow disabled:opacity-50"
            >
              {loading ? 'Creating account...' : 'Create seller account'}
            </button>
            <p className="text-center text-[11px] text-slate-400">
              Already have an account? <a className="font-semibold text-teal-700" href="/login">Sign in</a>
            </p>
          </form>
        )}
      </div>
    </div>
  );
};
