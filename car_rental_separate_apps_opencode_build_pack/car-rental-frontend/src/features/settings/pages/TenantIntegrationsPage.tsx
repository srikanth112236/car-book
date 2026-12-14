import { useEffect, useState } from 'react';
import { api } from '@/lib/api-client';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Badge } from '@/shared/components/ui/Badge';
import { useToast } from '@/shared/components/feedback/Toast';

/** Permission choices in everyday words. Values stay compatible with the API. */
const KEY_PERMISSIONS: { value: string; label: string }[] = [
  { value: 'read', label: 'View basic information' },
  { value: 'bookings:read', label: 'View bookings' },
  { value: 'bookings:write', label: 'Create and update bookings' },
  { value: 'vehicles:read', label: 'View vehicles' },
  { value: 'vehicles:write', label: 'Update vehicles' },
  { value: 'customers:read', label: 'View customers' },
  { value: 'customers:write', label: 'Update customers' },
  { value: 'invoices:read', label: 'View invoices' },
  { value: 'invoices:write', label: 'Update invoices' },
  { value: 'payments:read', label: 'View payments' },
  { value: 'payments:write', label: 'Record payments' },
  { value: 'reports:read', label: 'View reports' },
];

/** Groups of updates another system can receive. */
const UPDATE_GROUPS: { value: string; label: string }[] = [
  { value: 'booking', label: 'Bookings' },
  { value: 'lead', label: 'Enquiries' },
  { value: 'invoice', label: 'Invoices' },
  { value: 'payment', label: 'Payments' },
  { value: 'ticket', label: 'Support tickets' },
  { value: 'subscription', label: 'Subscriptions' },
];

const CHANNEL_WORDS: Record<string, string> = {
  email: 'Email',
  sms: 'Text messages',
  whatsapp: 'WhatsApp',
  push: 'Push notifications',
  'in-app': 'In-app messages',
  inapp: 'In-app messages',
  voice: 'Phone calls',
};

const UPDATE_WORDS: Record<string, string> = {
  'booking.created': 'New booking',
  'booking.confirmed': 'Booking confirmed',
  'booking.cancelled': 'Booking cancelled',
  'booking.status_changed': 'Booking status changed',
  'booking.handover_updated': 'Vehicle handover updated',
  'lead.created': 'New enquiry',
  'lead.assigned': 'Enquiry assigned',
  'lead.status_changed': 'Enquiry status changed',
  'lead.stage_changed': 'Enquiry moved stage',
  'ticket.created': 'Support ticket raised',
  'ticket.comment_added': 'Support reply added',
  'ticket.status_changed': 'Support ticket updated',
  'payment.received': 'Payment received',
  'invoice.created': 'Invoice issued',
  'invoice.paid': 'Invoice paid',
  'subscription.created': 'Subscription started',
  'subscription.renewed': 'Subscription renewed',
  'subscription.cancelled': 'Subscription cancelled',
};

function describeUpdate(type?: string) {
  if (!type) return 'Update';
  const key = String(type).toLowerCase();
  if (UPDATE_WORDS[key]) return UPDATE_WORDS[key];
  const words = String(type).replace(/[._-]+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function permissionLabel(value: string) {
  return KEY_PERMISSIONS.find((p) => p.value === value)?.label ?? 'Custom access';
}

function groupLabel(value: string) {
  if (value === '*') return 'Everything';
  const head = value.split('.')[0];
  return UPDATE_GROUPS.find((g) => g.value === head)?.label ?? 'Updates';
}

export function TenantIntegrationsPage() {
  const toast = useToast();
  const [keys, setKeys] = useState<any[]>([]);
  const [hooks, setHooks] = useState<any[]>([]);
  const [keyName, setKeyName] = useState('');
  const [keyScopes, setKeyScopes] = useState<string[]>(['read']);
  const [newKey, setNewKey] = useState<string | null>(null);
  const [providers, setProviders] = useState<any>(null);
  const [hookDeliveries, setHookDeliveries] = useState<any[]>([]);
  const [hookDeliveryTarget, setHookDeliveryTarget] = useState('');
  const [hookUrl, setHookUrl] = useState('');
  const [hookGroups, setHookGroups] = useState<string[]>(['*']);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    try {
      const [k, h, p] = await Promise.all([
        api<any[]>('/api-keys').catch(() => []),
        api<any[]>('/webhooks').catch(() => []),
        api<any>('/integrations/providers').catch(() => null),
      ]);
      setKeys(k ?? []);
      setHooks(h ?? []);
      setProviders(p);
    } catch (err: any) {
      toast(err?.message || 'We could not load your connections.', 'danger');
    }
  };
  useEffect(() => {
    void load();
  }, []);

  const createKey = async () => {
    if (!keyName.trim()) {
      toast('Give the key a name so you can recognise it later.', 'danger');
      return;
    }
    setBusy(true);
    try {
      const res = await api<any>('/api-keys', {
        method: 'POST',
        body: { name: keyName.trim(), scopes: keyScopes },
      });
      setNewKey(res.key);
      setKeyName('');
      toast('Access key created. Copy it now — we only show it once.', 'ok');
      await load();
    } catch (err: any) {
      toast(err?.message || 'We could not create the access key.', 'danger');
    } finally {
      setBusy(false);
    }
  };

  const turnOffKey = async (key: any) => {
    if (!window.confirm(`Turn off "${key.name}"? Any app using this key will stop working immediately.`)) return;
    try {
      await api(`/api-keys/${key._id}`, { method: 'DELETE' });
      toast('Access key turned off.', 'ok');
      await load();
    } catch (err: any) {
      toast(err?.message || 'We could not turn off this key.', 'danger');
    }
  };

  const rotateKey = async (key: any) => {
    const hours = Number(
      window.prompt(
        `Rotate "${key.name}"? The old key keeps working during the grace window.`,
        '24',
      ) || 0,
    );
    if (!hours || hours < 1) return;
    try {
      const res = await api<any>(`/api-keys/${key._id}/rotate`, {
        method: 'POST',
        body: { graceHours: hours },
      });
      setNewKey(res.key);
      toast(`New key created. Old key expires ${new Date(res.oldKeyExpiresAt).toLocaleString()}.`, 'ok');
      await load();
    } catch (err: any) {
      toast(err?.message || 'We could not rotate this key.', 'danger');
    }
  };

  const createHook = async () => {
    if (!hookUrl.trim()) {
      toast('Enter the web address where updates should be sent.', 'danger');
      return;
    }
    setBusy(true);
    try {
      const events = hookGroups.includes('*') ? ['*'] : hookGroups.map((group) => `${group}.*`);
      await api('/webhooks', { method: 'POST', body: { url: hookUrl.trim(), events } });
      setHookUrl('');
      setHookGroups(['*']);
      toast('Connection added. We will start sending updates.', 'ok');
      await load();
    } catch (err: any) {
      toast(err?.message || 'We could not add this connection.', 'danger');
    } finally {
      setBusy(false);
    }
  };

  const testHook = async (hook: any) => {
    try {
      const res = await api<any>(`/webhooks/${hook._id}/test`, { method: 'POST' });
      toast(
        res.success ? 'Test update delivered.' : 'The test update did not arrive. Check the address and try again.',
        res.success ? 'ok' : 'danger',
      );
    } catch (err: any) {
      toast(err?.message || 'The test update could not be sent.', 'danger');
    }
  };

  const loadHookDeliveries = async (hook: any) => {
    try {
      setHookDeliveryTarget(hook._id);
      setHookDeliveries(await api<any[]>(`/outbox/webhook/${hook._id}/deliveries`));
    } catch (err: any) {
      toast(err?.message || 'We could not load the delivery history.', 'danger');
    }
  };

  const removeHook = async (hook: any) => {
    if (!window.confirm('Remove this connection? Updates will stop being sent to it.')) return;
    try {
      await api(`/webhooks/${hook._id}`, { method: 'DELETE' });
      toast('Connection removed.', 'ok');
      await load();
    } catch (err: any) {
      toast(err?.message || 'We could not remove this connection.', 'danger');
    }
  };

  const toggleGroup = (value: string) => {
    setHookGroups((current) => {
      if (value === '*') return ['*'];
      const withoutAll = current.filter((item) => item !== '*');
      const next = withoutAll.includes(value)
        ? withoutAll.filter((item) => item !== value)
        : [...withoutAll, value];
      return next.length ? next : ['*'];
    });
  };

  const providerRows = providers
    ? Object.entries(providers).map(([channel, gate]: any) => ({
        channel,
        label: CHANNEL_WORDS[channel] ?? channel.replace(/[-_]/g, ' '),
        ready: Boolean(gate?.configured),
      }))
    : [];

  return (
    <div className="mx-auto max-w-7xl space-y-6 p-6">
      <PageHeader
        title="Apps and connections"
        description="Connect other software to your workspace. Access keys let it read or update your data; automatic updates tell it when something changes."
      />

      {providerRows.length > 0 && (
        <Card>
          <CardTitle>How we reach your customers</CardTitle>
          <p className="mt-1 text-sm text-ink-soft">
            These are the ways your workspace can send messages. Contact support to switch on any that are not ready.
          </p>
          <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {providerRows.map((row) => (
              <div
                key={row.channel}
                className={`flex items-center justify-between rounded-lg border p-3 ${row.ready ? 'border-ok/30 bg-ok/5' : 'border-warn/40 bg-warn/5'}`}
              >
                <span className="text-sm font-medium text-ink">{row.label}</span>
                <Badge tone={row.ready ? 'ok' : 'warn'}>{row.ready ? 'Ready' : 'Not set up yet'}</Badge>
              </div>
            ))}
          </div>
        </Card>
      )}

      <div className="grid gap-4 xl:grid-cols-2">
        <Card>
          <CardTitle>Access keys ({keys.length})</CardTitle>
          <p className="mt-1 text-sm text-ink-soft">
            An access key is like a password for another app. Choose only what that app really needs.
          </p>
          <div className="mt-3 space-y-3">
            <Input
              value={keyName}
              onChange={(e) => setKeyName(e.target.value)}
              placeholder="What is this key for? (for example: Accounting app)"
            />
            <div className="rounded-lg border border-line p-3">
              <div className="text-sm font-semibold text-ink">What can this app do?</div>
              <div className="mt-2 grid gap-1.5 sm:grid-cols-2">
                {KEY_PERMISSIONS.map((permission) => (
                  <label key={permission.value} className="flex items-start gap-2 text-sm text-ink-soft">
                    <input
                      type="checkbox"
                      className="mt-0.5"
                      checked={keyScopes.includes(permission.value)}
                      onChange={(e) =>
                        setKeyScopes((current) =>
                          e.target.checked
                            ? [...current, permission.value]
                            : current.filter((item) => item !== permission.value),
                        )
                      }
                    />
                    {permission.label}
                  </label>
                ))}
              </div>
            </div>
            <Button loading={busy} onClick={() => void createKey()}>
              Create access key
            </Button>
          </div>

          {newKey && (
            <div className="mt-4 rounded-xl border border-ok/30 bg-ok/5 p-4 text-sm">
              <div className="font-bold text-ink">Your new access key — copy it now</div>
              <p className="mt-1 text-ink-soft">For safety we only show it once. Store it wherever the other app keeps its passwords.</p>
              <div className="mt-2 break-all rounded-lg border border-line bg-surface p-2 font-mono text-xs">{newKey}</div>
              <Button size="sm" variant="secondary" className="mt-2" onClick={() => setNewKey(null)}>
                I have copied it
              </Button>
            </div>
          )}

          <ul className="mt-4 space-y-2">
            {keys.map((key) => (
              <li key={key._id} className="rounded-lg border border-line p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-ink">{key.name}</span>
                  <Badge tone={key.active ? 'ok' : 'neutral'}>{key.active ? 'Working' : 'Turned off'}</Badge>
                </div>
                <div className="mt-1 text-xs text-ink-soft">
                  Can {((key.scopes || []).length ? key.scopes : ['read']).map(permissionLabel).join(', ')}
                </div>
                <div className="mt-0.5 text-xs text-ink-mute">
                  {key.usageCount
                    ? `Used ${key.usageCount} time(s)${key.lastUsedAt ? ` · last used ${new Date(key.lastUsedAt).toLocaleString()}` : ''}`
                    : 'Not used yet'}
                </div>
                {key.active && (
                  <div className="mt-2 flex flex-wrap gap-2">
                    <Button size="sm" variant="secondary" onClick={() => void rotateKey(key)}>
                      Rotate with grace period
                    </Button>
                    <Button size="sm" variant="secondary" onClick={() => void turnOffKey(key)}>
                      Turn off
                    </Button>
                  </div>
                )}
                {key.expiresAt && (
                  <div className="mt-1 text-xs font-semibold text-amber-700">
                    This key expires {new Date(key.expiresAt).toLocaleString()}
                  </div>
                )}
              </li>
            ))}
            {keys.length === 0 && <li className="text-sm text-ink-mute">No access keys yet.</li>}
          </ul>
        </Card>

        <Card>
          <CardTitle>Automatic updates ({hooks.length})</CardTitle>
          <p className="mt-1 text-sm text-ink-soft">
            Tell us where to send updates and which ones matter. The other system receives them instantly.
          </p>
          <div className="mt-3 space-y-3">
            <Input
              value={hookUrl}
              onChange={(e) => setHookUrl(e.target.value)}
              placeholder="Web address for updates (starts with https://)"
            />
            <div className="rounded-lg border border-line p-3">
              <div className="text-sm font-semibold text-ink">Which updates should we send?</div>
              <div className="mt-2 flex flex-wrap gap-x-4 gap-y-2 text-sm text-ink-soft">
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={hookGroups.includes('*')} onChange={() => toggleGroup('*')} />
                  Everything
                </label>
                {UPDATE_GROUPS.map((group) => (
                  <label key={group.value} className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={hookGroups.includes(group.value)}
                      onChange={() => toggleGroup(group.value)}
                    />
                    {group.label}
                  </label>
                ))}
              </div>
            </div>
            <Button loading={busy} onClick={() => void createHook()}>
              Add connection
            </Button>
          </div>

          <ul className="mt-4 space-y-2">
            {hooks.map((hook) => (
              <li key={hook._id} className="rounded-lg border border-line p-3">
                <div className="break-all text-sm font-medium text-ink">{hook.url}</div>
                <div className="mt-1 text-xs text-ink-soft">
                  Receives: {(hook.events || ['*']).map(groupLabel).join(', ')}
                </div>
                <div className="mt-0.5 text-xs text-ink-mute">
                  {hook.lastStatus === 'delivered'
                    ? 'Last update delivered'
                    : hook.lastStatus
                      ? 'Last update did not arrive'
                      : 'No updates sent yet'}
                </div>
                <div className="mt-2 flex flex-wrap gap-2">
                  <Button size="sm" variant="secondary" onClick={() => void testHook(hook)}>
                    Send a test
                  </Button>
                  <Button size="sm" variant="secondary" onClick={() => void loadHookDeliveries(hook)}>
                    History
                  </Button>
                  <Button size="sm" variant="secondary" onClick={() => void removeHook(hook)}>
                    Remove
                  </Button>
                </div>
              </li>
            ))}
            {hooks.length === 0 && <li className="text-sm text-ink-mute">No automatic updates set up yet.</li>}
          </ul>
        </Card>
      </div>

      {hookDeliveries.length > 0 && (
        <Card>
          <div className="flex items-center justify-between gap-2">
            <CardTitle>What we sent</CardTitle>
            <Button size="sm" variant="secondary" onClick={() => setHookDeliveries([])}>
              Close
            </Button>
          </div>
          <div className="mt-3 max-h-80 space-y-2 overflow-y-auto">
            {hookDeliveries.map((event) => {
              const result = (event.deliveryResults || []).find(
                (row: any) => String(row.webhookId) === String(hookDeliveryTarget),
              );
              return (
                <div key={event._id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line p-3 text-sm">
                  <span className="font-medium text-ink">{describeUpdate(event.type)}</span>
                  <Badge tone={result?.ok ? 'ok' : 'danger'}>{result?.ok ? 'Delivered' : 'Did not arrive'}</Badge>
                  <span className="text-xs text-ink-mute">
                    {event.createdAt ? new Date(event.createdAt).toLocaleString() : ''}
                  </span>
                </div>
              );
            })}
          </div>
        </Card>
      )}

      <div className="rounded-xl border border-line bg-surface p-5">
        <h2 className="text-base font-bold text-ink">Good to know</h2>
        <ul className="mt-3 space-y-2 text-sm text-ink-soft">
          <li>Access keys let another app work inside your workspace. Give the smallest access it needs.</li>
          <li>Turn off a key immediately if you no longer use that app — access stops at once.</li>
          <li>Automatic updates go only to the addresses you add here. Remove an address to stop them.</li>
        </ul>
      </div>
    </div>
  );
}
