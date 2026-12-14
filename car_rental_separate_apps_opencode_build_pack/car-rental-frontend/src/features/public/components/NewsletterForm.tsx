import { useRef, useState, type FormEvent } from 'react';
import { publicApi } from '../api/publicApi';
import { PubIcon } from './primitives';
import { TurnstileWidget, type TurnstileHandle } from '@/shared/components/security/TurnstileWidget';

export function NewsletterForm() {
  const [email, setEmail] = useState('');
  const [status, setStatus] = useState<'idle' | 'sending' | 'success' | 'error'>('idle');
  const [message, setMessage] = useState('');
  const [turnstileToken, setTurnstileToken] = useState('');
  const turnstileRef = useRef<TurnstileHandle | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setMessage('');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setStatus('error');
      setMessage('Enter a valid email address.');
      return;
    }
    setStatus('sending');
    try {
      await publicApi.subscribeNewsletter(email.trim(), 'footer', turnstileToken || undefined);
      setStatus('success');
      setMessage('You are on the list. Look out for the next note.');
      setEmail('');
    } catch (error) {
      setStatus('error');
      setMessage(error instanceof Error ? error.message : 'Could not subscribe. Please try again.');
    } finally {
      // Turnstile tokens are single-use.
      turnstileRef.current?.reset();
    }
  };

  return (
    <form className="pub-newsletter" onSubmit={submit} noValidate>
      <label className="pub-newsletter-label" htmlFor="pub-newsletter-email">
        The journey notes
      </label>
      <p className="pub-newsletter-copy">
        Occasional guides, fleet updates and operating notes. No noise.
      </p>
      <div className="pub-newsletter-row">
        <input
          id="pub-newsletter-email"
          type="email"
          className="pub-input"
          placeholder="you@company.com"
          value={email}
          onChange={(event) => {
            setEmail(event.target.value);
            if (status !== 'sending') setStatus('idle');
          }}
          autoComplete="email"
        />
        <button type="submit" className="pub-btn pub-btn-primary pub-btn-sm" disabled={status === 'sending'}>
          {status === 'sending' ? 'Joining…' : 'Subscribe'}
        </button>
      </div>
      <TurnstileWidget action="newsletter" onToken={setTurnstileToken} handleRef={turnstileRef} />
      {message && (
        <p className={`pub-newsletter-message ${status === 'error' ? 'is-error' : ''}`} role="status">
          {status === 'success' && <PubIcon name="check" size={13} />}
          {message}
        </p>
      )}
    </form>
  );
}
