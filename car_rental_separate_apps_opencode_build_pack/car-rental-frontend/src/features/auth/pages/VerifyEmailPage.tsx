import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { api } from '@/lib/api-client';

export function VerifyEmailPage() {
  const location = useLocation();
  const [status, setStatus] = useState<'checking' | 'verified' | 'error'>('checking');
  const [message, setMessage] = useState('Verifying your email...');

  useEffect(() => {
    const token = new URLSearchParams(location.search).get('token') || '';
    if (!token) {
      setStatus('error');
      setMessage('Verification token is missing.');
      return;
    }
    api.post('/auth/verify-email', { token })
      .then(() => {
        setStatus('verified');
        setMessage('Your email is verified. You can sign in now.');
      })
      .catch((err: any) => {
        setStatus('error');
        setMessage(err?.message || 'Verification failed or the link has expired.');
      });
  }, [location.search]);

  return (
    <div className="min-h-screen bg-slate-100 flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-xl space-y-4">
        <h1 className="text-2xl font-bold text-slate-900">Email Verification</h1>
        <p className={`text-sm ${status === 'verified' ? 'text-emerald-700' : status === 'error' ? 'text-red-700' : 'text-slate-500'}`}>
          {message}
        </p>
        <Link to="/login" className="inline-block rounded-lg bg-slate-900 px-4 py-2 text-xs font-bold text-white">
          Go to sign in
        </Link>
      </div>
    </div>
  );
}
