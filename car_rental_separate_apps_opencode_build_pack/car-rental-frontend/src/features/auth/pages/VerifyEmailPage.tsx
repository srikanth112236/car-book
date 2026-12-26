import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { api } from '@/lib/api-client';

export function VerifyEmailPage() {
  const location = useLocation();
  const rawNext = new URLSearchParams(location.search).get('next') || '';
  const nextPath = rawNext.startsWith('/') && !rawNext.startsWith('//') ? rawNext : '/login';
  const customerNext = nextPath.startsWith('/customer');
  const [status, setStatus] = useState<'checking' | 'verified' | 'error'>('checking');
  const [message, setMessage] = useState('Verifying your email...');
  const attemptedToken = useRef('');

  useEffect(() => {
    const token = new URLSearchParams(location.search).get('token') || '';
    if (!token) {
      setStatus('error');
      setMessage('Verification token is missing.');
      return;
    }
    if (attemptedToken.current === token) return;
    attemptedToken.current = token;
    api.post('/auth/verify-email', { token })
      .then(() => {
        setStatus('verified');
        setMessage(
          customerNext
            ? 'Your customer email is verified. Sign in to your customer account to continue.'
            : 'Your email is verified. You can sign in now.',
        );
      })
      .catch((err: any) => {
        attemptedToken.current = '';
        setStatus('error');
        setMessage(err?.message || 'Verification failed or the link has expired.');
      });
  }, [customerNext, location.search]);

  return (
    <div className="min-h-screen bg-slate-100 flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-xl space-y-4">
        <h1 className="text-2xl font-bold text-slate-900">Email Verification</h1>
        <p
          data-testid="verify-email-status"
          data-status={status}
          className={`text-sm ${status === 'verified' ? 'text-emerald-700' : status === 'error' ? 'text-red-700' : 'text-slate-500'}`}
        >
          {message}
        </p>
        <Link
          to={nextPath}
          data-testid="verify-email-continue"
          className="inline-block rounded-lg bg-slate-900 px-4 py-2 text-xs font-bold text-white"
        >
          {customerNext ? 'Go to customer sign in' : 'Go to sign in'}
        </Link>
      </div>
    </div>
  );
}
