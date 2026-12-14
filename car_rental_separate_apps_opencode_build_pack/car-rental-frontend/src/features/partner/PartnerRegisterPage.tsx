import React, { useRef, useState } from 'react';
import { api, ApiError } from '@/lib/api-client';
import { TurnstileWidget, type TurnstileHandle } from '@/shared/components/security/TurnstileWidget';

const TURNSTILE_SITE_KEY = String(import.meta.env.VITE_TURNSTILE_SITEKEY || '').trim();

export const PartnerRegisterPage: React.FC = () => {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [company, setCompany] = useState('');
  const [prefCode, setPrefCode] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [turnstileToken, setTurnstileToken] = useState('');
  const turnstileRef = useRef<TurnstileHandle | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (TURNSTILE_SITE_KEY && !turnstileToken) {
      setError('Complete the human verification before submitting.');
      return;
    }
    setLoading(true);
    try {
      await api.post('/public/partner-apply', {
        name,
        email,
        phone,
        companyName: company,
        promoCode: prefCode,
        ...(turnstileToken ? { 'cf-turnstile-response': turnstileToken } : {}),
      });
      setSubmitted(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not submit your application. Please try again.');
    } finally {
      // Turnstile tokens are single-use.
      turnstileRef.current?.reset();
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-100 flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-xl border border-slate-200 max-w-md w-full p-8 space-y-6">
        <div className="text-center space-y-2">
          <div className="inline-block p-3 bg-blue-50 text-blue-600 rounded-full text-2xl">🤝</div>
          <h1 className="text-2xl font-bold text-slate-900">Become a Sales Partner</h1>
          <p className="text-xs text-slate-500">
            Earn 10% monthly recurring commission for every car rental operator you refer to VedaSynk Applications.
          </p>
        </div>

        {error && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700">
            {error}
          </div>
        )}

        {submitted ? (
          <div className="p-6 bg-emerald-50 border border-emerald-200 rounded-xl text-center space-y-3">
            <div className="text-3xl">🎉</div>
            <h2 className="text-base font-bold text-emerald-900">Application Submitted!</h2>
            <p className="text-xs text-emerald-700 leading-relaxed">
              Thank you, <strong className="font-bold">{name}</strong>. Our SuperAdmin team will review your application and send your partner login credentials to <strong className="font-mono">{email}</strong> within 24 hours.
            </p>
            <a href="/login" className="inline-block mt-2 px-4 py-2 bg-emerald-600 text-white rounded text-xs font-bold shadow hover:bg-emerald-700 transition-all">
              Return to Partner Login
            </a>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Full Name</label>
              <input
                type="text"
                required
                placeholder="e.g. Amit Patel"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full px-3.5 py-2 border border-slate-300 rounded-lg text-xs focus:ring-2 focus:ring-blue-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Email Address</label>
              <input
                type="email"
                required
                placeholder="amit.patel@partner.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full px-3.5 py-2 border border-slate-300 rounded-lg text-xs focus:ring-2 focus:ring-blue-500 focus:outline-none"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Phone Number</label>
                <input
                  type="tel"
                  required
                  placeholder="+91 98765 43210"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  className="w-full px-3.5 py-2 border border-slate-300 rounded-lg text-xs focus:ring-2 focus:ring-blue-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Preferred Promo Code</label>
                <input
                  type="text"
                  placeholder="e.g. YOURNAME10"
                  value={prefCode}
                  onChange={(e) => setPrefCode(e.target.value.toUpperCase())}
                  className="w-full px-3.5 py-2 border border-slate-300 rounded-lg text-xs focus:ring-2 focus:ring-blue-500 focus:outline-none uppercase font-mono font-bold"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Company / Consultancy Name (Optional)</label>
              <input
                type="text"
                placeholder="Patel Fleet Consultants"
                value={company}
                onChange={(e) => setCompany(e.target.value)}
                className="w-full px-3.5 py-2 border border-slate-300 rounded-lg text-xs focus:ring-2 focus:ring-blue-500 focus:outline-none"
              />
            </div>
            <TurnstileWidget action="partner_apply" onToken={setTurnstileToken} handleRef={turnstileRef} />
            <button
              type="submit"
              disabled={loading || (Boolean(TURNSTILE_SITE_KEY) && !turnstileToken)}
              className="w-full py-2.5 bg-blue-600 hover:bg-blue-700 disabled:bg-slate-400 text-white rounded-lg text-xs font-bold shadow transition-all mt-2"
            >
              {loading ? 'Submitting…' : 'Submit Partner Application 🚀'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
};
