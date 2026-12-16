import { useEffect, useMemo, useState } from 'react';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Badge } from '@/shared/components/ui/Badge';
import { useToast } from '@/shared/components/feedback/Toast';
import { api } from '@/lib/api-client';
import {
  disableDeviceNotifications,
  enableDeviceNotifications,
  getPushState,
  sendTestPush,
  type PushState,
} from '@/shared/lib/push-notifications';

type Channel = 'email' | 'sms' | 'whatsapp';

interface ChannelSettings {
  channel: Channel;
  provider: string | null;
  enabled: boolean;
  configured: boolean;
  requiredMissing: string[];
  from?: string | null;
  dltEntityId?: string | null;
  dltSenderId?: string | null;
  dltTemplateId?: string | null;
  phoneNumberId?: string | null;
  businessAccountId?: string | null;
  webhookConfigured?: boolean;
  secrets: Record<string, boolean>;
  senderVerified: boolean;
  senderVerifiedAt?: string | null;
  verificationMethod?: string | null;
  lastTestAt?: string | null;
  lastTestOk?: boolean | null;
  lastError?: string | null;
}

interface MessagingSettings {
  email: ChannelSettings;
  sms: ChannelSettings;
  whatsapp: ChannelSettings;
  receipts: {
    configured: boolean;
    rotatedAt?: string | null;
    lastReceivedAt?: string | null;
    lastChannel?: string | null;
    lastStatus?: string | null;
    webhookPath: string;
  };
}

const CHANNEL_TITLES: Record<Channel, string> = {
  email: 'Email',
  sms: 'SMS / DLT',
  whatsapp: 'WhatsApp',
};

const PROVIDERS: Record<Channel, { value: string; label: string }[]> = {
  email: [
    { value: 'resend', label: 'Resend' },
    { value: 'sendgrid', label: 'SendGrid' },
    { value: 'webhook', label: 'Custom webhook' },
  ],
  sms: [
    { value: 'twilio', label: 'Twilio' },
    { value: 'webhook', label: 'Custom webhook' },
  ],
  whatsapp: [
    { value: 'meta', label: 'Meta WhatsApp Cloud API' },
    { value: 'webhook', label: 'Custom webhook' },
  ],
};

const EMPTY_FORM: Record<string, Record<string, any>> = {
  email: { provider: 'resend', from: '', apiKey: '', webhookUrl: '', webhookToken: '' },
  sms: {
    provider: 'twilio',
    from: '',
    accountSid: '',
    authToken: '',
    webhookUrl: '',
    webhookToken: '',
    dltEntityId: '',
    dltSenderId: '',
    dltTemplateId: '',
  },
  whatsapp: {
    provider: 'meta',
    phoneNumberId: '',
    businessAccountId: '',
    token: '',
    metaVerifyToken: '',
    webhookUrl: '',
    webhookToken: '',
  },
};

export function AdminMessagingPage() {
  const toast = useToast();
  const [settings, setSettings] = useState<MessagingSettings | null>(null);
  const [forms, setForms] = useState<Record<string, Record<string, any>>>(EMPTY_FORM);
  const [enabled, setEnabled] = useState<Record<Channel, boolean>>({
    email: false,
    sms: false,
    whatsapp: false,
  });
  const [testTo, setTestTo] = useState<Record<Channel, string>>({
    email: '',
    sms: '',
    whatsapp: '',
  });
  const [busy, setBusy] = useState<string | null>(null);
  const [receiptSecret, setReceiptSecret] = useState<string | null>(null);
  const [push, setPush] = useState<PushState | null>(null);

  const load = async () => {
    try {
      const data = await api<MessagingSettings>('/messaging/settings');
      setSettings(data);
      setEnabled({
        email: data.email.enabled,
        sms: data.sms.enabled,
        whatsapp: data.whatsapp.enabled,
      });
      const next = { ...EMPTY_FORM };
      (['email', 'sms', 'whatsapp'] as Channel[]).forEach((channel) => {
        const row: any = data[channel];
        next[channel] = {
          ...EMPTY_FORM[channel],
          provider: row.provider || EMPTY_FORM[channel].provider,
          from: row.from || '',
          dltEntityId: row.dltEntityId || '',
          dltSenderId: row.dltSenderId || '',
          dltTemplateId: row.dltTemplateId || '',
          phoneNumberId: row.phoneNumberId || '',
          businessAccountId: row.businessAccountId || '',
        };
      });
      setForms(next);
    } catch (err: any) {
      toast(err?.message || 'Could not load messaging settings', 'danger');
    }
  };

  useEffect(() => {
    void load();
    void getPushState().then(setPush).catch(() => setPush(null));
  }, []);

  const update = (channel: Channel, field: string, value: any) => {
    setForms((prev) => ({ ...prev, [channel]: { ...prev[channel], [field]: value } }));
  };

  const save = async (channel: Channel) => {
    setBusy(`${channel}-save`);
    try {
      const payload: Record<string, any> = {
        ...forms[channel],
        enabled: enabled[channel],
      };
      // The API returns masked URLs/secrets only as booleans. Blank inputs
      // mean "keep the configured value" — never send empty strings, which
      // the API interprets as deleting the stored credential.
      for (const field of [
        'apiKey',
        'accountSid',
        'authToken',
        'token',
        'metaVerifyToken',
        'webhookUrl',
        'webhookToken',
      ]) {
        if (!String(payload[field] ?? '').trim()) delete payload[field];
      }
      await api(`/messaging/settings/${channel}`, {
        method: 'POST',
        body: payload,
      });
      toast(`${CHANNEL_TITLES[channel]} settings saved`, 'ok');
      await load();
    } catch (err: any) {
      toast(err?.message || 'Could not save messaging settings', 'danger');
    } finally {
      setBusy(null);
    }
  };

  const verify = async (channel: Channel) => {
    setBusy(`${channel}-verify`);
    try {
      await api(`/messaging/settings/${channel}/verify`, { method: 'POST' });
      toast(`${CHANNEL_TITLES[channel]} sender verified`, 'ok');
      await load();
    } catch (err: any) {
      toast(err?.message || 'Sender verification failed', 'danger');
    } finally {
      setBusy(null);
    }
  };

  const test = async (channel: Channel) => {
    setBusy(`${channel}-test`);
    try {
      const result = await api<any>(`/messaging/settings/${channel}/test`, {
        method: 'POST',
        body: { to: testTo[channel] },
      });
      toast(`Test sent via ${result?.provider || channel} (${result?.reference || 'accepted'})`, 'ok');
      await load();
    } catch (err: any) {
      toast(err?.message || 'Test delivery failed', 'danger');
    } finally {
      setBusy(null);
    }
  };

  const rotateSecret = async () => {
    if (!window.confirm('Rotate the receipt signing secret? Existing provider callbacks keep working for 24 hours.')) {
      return;
    }
    setBusy('receipts');
    try {
      const result = await api<any>('/messaging/receipt-secret/rotate', { method: 'POST' });
      setReceiptSecret(result.secret);
      toast('Receipt secret rotated. Copy it now.', 'ok');
      await load();
    } catch (err: any) {
      toast(err?.message || 'Could not rotate the receipt secret', 'danger');
    } finally {
      setBusy(null);
    }
  };

  const togglePush = async () => {
    setBusy('push');
    try {
      setPush(
        push?.localSubscribed
          ? await disableDeviceNotifications()
          : await enableDeviceNotifications(),
      );
      toast(push?.localSubscribed ? 'Device notifications turned off' : 'Device notifications connected', 'ok');
    } catch (err: any) {
      toast(err?.message || 'Could not update device notifications', 'danger');
    } finally {
      setBusy(null);
    }
  };

  const testPush = async () => {
    setBusy('push-test');
    try {
      const result = await sendTestPush();
      toast(
        result.enabled
          ? `Push sent to ${result.sent} device(s)`
          : 'Web Push is not configured on this server yet.',
        result.enabled && result.sent > 0 ? 'ok' : 'danger',
      );
    } catch (err: any) {
      toast(err?.message || 'Test push failed', 'danger');
    } finally {
      setBusy(null);
    }
  };

  const rows = useMemo(
    () =>
      (['email', 'sms', 'whatsapp'] as Channel[]).map((channel) => ({
        channel,
        row: settings?.[channel],
        form: forms[channel],
      })),
    [settings, forms],
  );

  return (
    <div className="space-y-5">
      <PageHeader
        title="Messaging and delivery"
        description="Connect live email, SMS/WhatsApp providers, verify DLT sender IDs, receive delivery receipts and enrol devices for push."
      />

      {rows.map(({ channel, row, form }) => (
        <Card key={channel} data-testid={`messaging-${channel}`}>
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <CardTitle>{CHANNEL_TITLES[channel]}</CardTitle>
              <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
                <Badge tone={row?.enabled ? 'ok' : 'neutral'}>
                  {row?.enabled ? 'Enabled' : 'Disabled'}
                </Badge>
                <Badge tone={row?.senderVerified ? 'ok' : 'warn'}>
                  {row?.senderVerified ? 'Sender verified' : 'Sender not verified'}
                </Badge>
                {row?.lastError && <span className="text-danger">{row.lastError}</span>}
                {row?.lastTestAt && (
                  <span className="text-ink-mute">
                    Last test {row.lastTestOk ? 'passed' : 'failed'} ·{' '}
                    {new Date(row.lastTestAt).toLocaleString()}
                  </span>
                )}
              </div>
            </div>
            <label className="flex items-center gap-2 text-sm font-semibold text-ink">
              <input
                type="checkbox"
                checked={enabled[channel]}
                onChange={(event) =>
                  setEnabled((prev) => ({ ...prev, [channel]: event.target.checked }))
                }
              />
              Send live {CHANNEL_TITLES[channel]}
            </label>
          </div>

          <div className="mt-4 grid gap-3 md:grid-cols-2">
            <label className="space-y-1 text-xs font-semibold text-ink-soft">
              <span>Provider</span>
              <select
                className="h-11 w-full rounded-xl border border-line bg-white px-3 text-sm"
                value={form.provider}
                onChange={(event) => update(channel, 'provider', event.target.value)}
              >
                {PROVIDERS[channel].map((provider) => (
                  <option key={provider.value} value={provider.value}>
                    {provider.label}
                  </option>
                ))}
              </select>
            </label>

            {channel === 'email' && (
              <>
                <label className="space-y-1 text-xs font-semibold text-ink-soft">
                  <span>Sender email</span>
                  <Input
                    value={form.from}
                    onChange={(event) => update(channel, 'from', event.target.value)}
                    placeholder="no-reply@yourdomain.com"
                  />
                </label>
                {form.provider !== 'webhook' && (
                  <label className="space-y-1 text-xs font-semibold text-ink-soft">
                    <span>API key {row?.secrets?.apiKey ? '(configured — leave blank to keep)' : ''}</span>
                    <Input
                      type="password"
                      value={form.apiKey}
                      onChange={(event) => update(channel, 'apiKey', event.target.value)}
                      placeholder="re_..."
                    />
                  </label>
                )}
              </>
            )}

            {channel === 'sms' && (
              <>
                <label className="space-y-1 text-xs font-semibold text-ink-soft">
                  <span>Sender number / ID</span>
                  <Input
                    value={form.from}
                    onChange={(event) => update(channel, 'from', event.target.value)}
                    placeholder="+91... or WHEELH"
                  />
                </label>
                {form.provider === 'twilio' && (
                  <>
                    <label className="space-y-1 text-xs font-semibold text-ink-soft">
                      <span>Twilio account SID {row?.secrets?.accountSid ? '(configured)' : ''}</span>
                      <Input
                        type="password"
                        value={form.accountSid}
                        onChange={(event) => update(channel, 'accountSid', event.target.value)}
                      />
                    </label>
                    <label className="space-y-1 text-xs font-semibold text-ink-soft">
                      <span>Twilio auth token {row?.secrets?.authToken ? '(configured)' : ''}</span>
                      <Input
                        type="password"
                        value={form.authToken}
                        onChange={(event) => update(channel, 'authToken', event.target.value)}
                      />
                    </label>
                  </>
                )}
                <label className="space-y-1 text-xs font-semibold text-ink-soft">
                  <span>DLT entity ID</span>
                  <Input
                    value={form.dltEntityId}
                    onChange={(event) => update(channel, 'dltEntityId', event.target.value)}
                    placeholder="100129384726"
                  />
                </label>
                <label className="space-y-1 text-xs font-semibold text-ink-soft">
                  <span>DLT sender ID</span>
                  <Input
                    value={form.dltSenderId}
                    onChange={(event) => update(channel, 'dltSenderId', event.target.value)}
                    placeholder="WHEELH"
                  />
                </label>
                <label className="space-y-1 text-xs font-semibold text-ink-soft">
                  <span>Default DLT template ID</span>
                  <Input
                    value={form.dltTemplateId}
                    onChange={(event) => update(channel, 'dltTemplateId', event.target.value)}
                    placeholder="14071618291028374"
                  />
                </label>
              </>
            )}

            {channel === 'whatsapp' && (
              <>
                <label className="space-y-1 text-xs font-semibold text-ink-soft">
                  <span>Phone number ID</span>
                  <Input
                    value={form.phoneNumberId}
                    onChange={(event) => update(channel, 'phoneNumberId', event.target.value)}
                  />
                </label>
                <label className="space-y-1 text-xs font-semibold text-ink-soft">
                  <span>Business account ID</span>
                  <Input
                    value={form.businessAccountId}
                    onChange={(event) => update(channel, 'businessAccountId', event.target.value)}
                  />
                </label>
                {form.provider === 'meta' && (
                  <>
                    <label className="space-y-1 text-xs font-semibold text-ink-soft">
                      <span>Meta access token {row?.secrets?.token ? '(configured)' : ''}</span>
                      <Input
                        type="password"
                        value={form.token}
                        onChange={(event) => update(channel, 'token', event.target.value)}
                      />
                    </label>
                    <label className="space-y-1 text-xs font-semibold text-ink-soft">
                      <span>Webhook verify token {row?.secrets?.metaVerifyToken ? '(configured)' : ''}</span>
                      <Input
                        type="password"
                        value={form.metaVerifyToken}
                        onChange={(event) => update(channel, 'metaVerifyToken', event.target.value)}
                      />
                    </label>
                  </>
                )}
              </>
            )}

            {form.provider === 'webhook' && (
              <>
                <label className="space-y-1 text-xs font-semibold text-ink-soft">
                  <span>
                    Provider webhook URL (HTTPS){' '}
                    {row?.webhookConfigured ? '(configured — leave blank to keep)' : ''}
                  </span>
                  <Input
                    value={form.webhookUrl}
                    onChange={(event) => update(channel, 'webhookUrl', event.target.value)}
                    placeholder={
                      row?.webhookConfigured
                        ? 'Leave blank to keep the configured URL'
                        : 'https://gateway.example.com/send'
                    }
                  />
                </label>
                <label className="space-y-1 text-xs font-semibold text-ink-soft">
                  <span>Webhook bearer token {row?.secrets?.webhookToken ? '(configured)' : ''}</span>
                  <Input
                    type="password"
                    value={form.webhookToken}
                    onChange={(event) => update(channel, 'webhookToken', event.target.value)}
                  />
                </label>
              </>
            )}
          </div>

          <div className="mt-3 flex flex-wrap items-end gap-2">
            <Button loading={busy === `${channel}-save`} onClick={() => void save(channel)}>
              Save {CHANNEL_TITLES[channel]}
            </Button>
            <Button
              variant="secondary"
              loading={busy === `${channel}-verify`}
              disabled={!row?.configured}
              onClick={() => void verify(channel)}
            >
              Verify sender
            </Button>
            <div className="flex items-end gap-2">
              <Input
                className="w-56"
                value={testTo[channel]}
                onChange={(event) =>
                  setTestTo((prev) => ({ ...prev, [channel]: event.target.value }))
                }
                placeholder={channel === 'email' ? 'you@example.com' : '+91...'}
              />
              <Button
                variant="secondary"
                loading={busy === `${channel}-test`}
                disabled={!row?.configured || !testTo[channel].trim()}
                onClick={() => void test(channel)}
              >
                Send test
              </Button>
            </div>
            {row?.requiredMissing?.length ? (
              <span className="text-xs text-warn">Missing: {row.requiredMissing.join(', ')}</span>
            ) : null}
          </div>
        </Card>
      ))}

      <Card data-testid="messaging-receipts">
        <CardTitle>Delivery receipts</CardTitle>
        <p className="mt-1 text-sm text-ink-soft">
          Providers post delivery/read/failure callbacks to this tenant URL with the receipt secret
          in <code>x-wheelhouse-receipt-secret</code> or an HMAC-SHA256 <code>x-wheelhouse-signature</code>.
        </p>
        <div className="mt-3 space-y-2 text-sm">
          <div className="rounded-lg border border-line bg-surface p-3 font-mono text-xs break-all">
            {settings?.receipts.webhookPath || '—'}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" loading={busy === 'receipts'} onClick={() => void rotateSecret()}>
              {settings?.receipts.configured ? 'Rotate receipt secret' : 'Create receipt secret'}
            </Button>
            <span className="text-xs text-ink-mute">
              {settings?.receipts.lastReceivedAt
                ? `Last receipt ${settings.receipts.lastStatus || ''} via ${settings.receipts.lastChannel || 'provider'} · ${new Date(settings.receipts.lastReceivedAt).toLocaleString()}`
                : 'No provider receipts received yet.'}
            </span>
          </div>
          {receiptSecret && (
            <div className="rounded-lg border border-ok/30 bg-ok/5 p-3 text-xs">
              <div className="font-bold">Copy this secret now — it is shown once.</div>
              <div className="mt-1 break-all font-mono">{receiptSecret}</div>
            </div>
          )}
        </div>
      </Card>

      <Card data-testid="messaging-push">
        <CardTitle>Device notifications (Web Push)</CardTitle>
        <p className="mt-1 text-sm text-ink-soft">
          Register this browser against the platform VAPID keys. Server configuration is managed by
          the platform messaging desk.
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
          <Badge tone={push?.config.enabled ? 'ok' : 'warn'}>
            {push?.config.enabled ? 'Server ready' : 'Server not configured'}
          </Badge>
          <Badge tone={push?.localSubscribed ? 'ok' : 'neutral'}>
            {push?.localSubscribed ? 'This device subscribed' : 'This device not subscribed'}
          </Badge>
          <span className="text-xs text-ink-mute">Permission: {push?.permission || 'unknown'}</span>
          <Button
            variant={push?.localSubscribed ? 'secondary' : 'primary'}
            loading={busy === 'push'}
            disabled={!push?.config.enabled}
            onClick={() => void togglePush()}
          >
            {push?.localSubscribed ? 'Turn off on this device' : 'Enable on this device'}
          </Button>
          <Button
            variant="secondary"
            loading={busy === 'push-test'}
            disabled={!push?.localSubscribed}
            onClick={() => void testPush()}
          >
            Send test push
          </Button>
        </div>
      </Card>
    </div>
  );
}
