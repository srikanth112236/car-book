import { useEffect, useState } from 'react';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Badge } from '@/shared/components/ui/Badge';
import { useToast } from '@/shared/components/feedback/Toast';
import { api } from '@/lib/api-client';

interface VapidStatus {
  configured: boolean;
  source: 'database' | 'environment' | 'none';
  publicKey: string | null;
  subject: string | null;
  generatedAt?: string | null;
  updatedBy?: string | null;
}

export function SuperadminMessagingPage() {
  const toast = useToast();
  const [status, setStatus] = useState<VapidStatus | null>(null);
  const [subject, setSubject] = useState('mailto:ops@wheelhouse.example');
  const [busy, setBusy] = useState<string | null>(null);

  const load = async () => {
    try {
      const data = await api<VapidStatus>('/superadmin/push/vapid');
      setStatus(data);
      if (data.subject) setSubject(data.subject);
    } catch (err: any) {
      toast(err?.message || 'Could not load Web Push keys', 'danger');
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const generate = async () => {
    if (!window.confirm('Generate new VAPID keys? Existing device subscriptions must re-subscribe.')) {
      return;
    }
    setBusy('generate');
    try {
      setStatus(await api<VapidStatus>('/superadmin/push/vapid', { method: 'POST', body: { subject } }));
      toast('New Web Push VAPID keys generated', 'ok');
    } catch (err: any) {
      toast(err?.message || 'Could not generate VAPID keys', 'danger');
    } finally {
      setBusy(null);
    }
  };

  const disable = async () => {
    if (!window.confirm('Disable Web Push for the platform?')) return;
    setBusy('disable');
    try {
      setStatus(await api<VapidStatus>('/superadmin/push/vapid', { method: 'DELETE' }));
      toast('Web Push disabled', 'ok');
    } catch (err: any) {
      toast(err?.message || 'Could not disable Web Push', 'danger');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-5" data-testid="superadmin-messaging-page">
      <PageHeader
        title="Messaging and push"
        description="Platform messaging credentials, DLT/template readiness and the Web Push VAPID keys used by every tenant."
      />

      <Card>
        <CardTitle>Web Push VAPID keys</CardTitle>
        <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
          <Badge tone={status?.configured ? 'ok' : 'warn'}>
            {status?.configured ? 'Configured' : 'Not configured'}
          </Badge>
          <span className="text-ink-mute">Source: {status?.source || 'unknown'}</span>
          {status?.generatedAt && (
            <span className="text-ink-mute">
              Generated {new Date(status.generatedAt).toLocaleString()}
              {status.updatedBy ? ` by ${status.updatedBy}` : ''}
            </span>
          )}
        </div>
        {status?.publicKey && (
          <div className="mt-3 rounded-lg border border-line bg-surface p-3">
            <div className="text-xs font-semibold text-ink-mute">Public key (safe to publish)</div>
            <div className="mt-1 break-all font-mono text-xs">{status.publicKey}</div>
          </div>
        )}
        <div className="mt-4 grid gap-3 md:grid-cols-[1fr_auto_auto] md:items-end">
          <label className="space-y-1 text-xs font-semibold text-ink-soft">
            <span>VAPID subject (contact mailto: or https: URL)</span>
            <Input value={subject} onChange={(event) => setSubject(event.target.value)} />
          </label>
          <Button loading={busy === 'generate'} onClick={() => void generate()}>
            Generate / rotate keys
          </Button>
          <Button variant="secondary" loading={busy === 'disable'} onClick={() => void disable()}>
            Disable
          </Button>
        </div>
        <p className="mt-3 text-xs text-ink-mute">
          The private key is encrypted at rest (FIELD_ENCRYPTION_KEY) and never returned by the API.
          Rotating keys invalidates existing browser subscriptions; users re-enable device
          notifications from Messaging and delivery or the offline queue page.
        </p>
      </Card>

      <Card>
        <CardTitle>Channel readiness</CardTitle>
        <p className="mt-1 text-sm text-ink-soft">
          Email, SMS/DLT and WhatsApp credentials are configured per tenant under Admin → Settings →
          Messaging and delivery. Delivery receipts are authenticated per tenant with a rotatable
          secret or HMAC signature and update the notification delivery log.
        </p>
        <ul className="mt-3 space-y-2 text-sm text-ink-soft">
          <li>
            <strong>Email:</strong> Resend, SendGrid or HTTPS webhook.
          </li>
          <li>
            <strong>SMS:</strong> Twilio or gateway webhook, with DLT entity/sender/template IDs and
            sender verification.
          </li>
          <li>
            <strong>WhatsApp:</strong> Meta Cloud API (phone number ID + token + verify token) or gateway
            webhook.
          </li>
          <li>
            <strong>Receipts:</strong> provider callbacks are signature-checked before updating status.
          </li>
        </ul>
      </Card>
    </div>
  );
}
