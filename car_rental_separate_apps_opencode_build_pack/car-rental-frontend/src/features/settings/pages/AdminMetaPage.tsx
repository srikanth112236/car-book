import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '@/lib/api-client';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Badge } from '@/shared/components/ui/Badge';
import { useToast } from '@/shared/components/feedback/Toast';

interface OAuthStart {
  configured: boolean;
  missing: string[];
  authorizeUrl: string | null;
  redirectUri: string;
}

interface OAuthSession {
  sessionId: string;
  expiresAt: string;
  oauthUserName?: string | null;
  pages: { id: string; name: string }[];
}

interface MetaConnectionRow {
  _id: string;
  pageId: string;
  pageName?: string | null;
  formId?: string | null;
  formName?: string | null;
  name?: string | null;
  active: boolean;
  tokenStatus: string;
  tokenConfigured: boolean;
  webhookSubscribed: boolean;
  oauthUserName?: string | null;
  connectedAt?: string | null;
  lastSyncAt?: string | null;
  lastLeadAt?: string | null;
  leadCount: number;
  fieldMap: Record<string, string>;
}

interface LeadEventRow {
  _id: string;
  leadgenId: string;
  pageId?: string;
  formId?: string;
  status: string;
  leadId?: string;
  error?: string;
  createdAt?: string;
  processedAt?: string;
}

const EVENT_TONE: Record<string, 'ok' | 'warn' | 'danger' | 'neutral'> = {
  created: 'ok',
  received: 'warn',
  unmapped: 'warn',
  pending_token: 'warn',
  failed: 'danger',
  duplicate: 'neutral',
};

export function AdminMetaPage() {
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const [start, setStart] = useState<OAuthStart | null>(null);
  const [connections, setConnections] = useState<MetaConnectionRow[]>([]);
  const [events, setEvents] = useState<LeadEventRow[]>([]);
  const [session, setSession] = useState<OAuthSession | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [manual, setManual] = useState({ pageId: '', formId: '', name: '' });
  const [mapping, setMapping] = useState({
    name: 'full_name',
    phone: 'phone_number',
    email: 'email',
    city: 'city_name',
  });
  const [selectedPageId, setSelectedPageId] = useState('');
  const [selectedFormId, setSelectedFormId] = useState('');
  const [pickerConnectionId, setPickerConnectionId] = useState('');
  const [forms, setForms] = useState<{ id: string; name: string; status?: string | null }[]>([]);

  const buildFieldMap = () => {
    const out: Record<string, string> = {};
    for (const [target, source] of Object.entries(mapping)) {
      const clean = source.trim();
      if (clean) out[clean] = target;
    }
    return out;
  };

  const load = async () => {
    try {
      const [oauth, conns, ev] = await Promise.all([
        api<OAuthStart>('/meta/oauth/start').catch(() => null),
        api<MetaConnectionRow[]>('/meta/connections').catch(() => []),
        api<any>('/meta/lead-events?limit=50').catch(() => ({ data: [] })),
      ]);
      setStart(oauth);
      setConnections(conns ?? []);
      setEvents(Array.isArray(ev) ? ev : ev?.data ?? []);
    } catch (err: any) {
      toast(err?.message || 'Could not load Meta lead settings', 'danger');
    }
  };

  useEffect(() => {
    void load();
    const error = params.get('metaError');
    if (error) {
      toast(`Meta connection failed: ${error}`, 'danger');
      params.delete('metaError');
      setParams(params, { replace: true });
    }
    const sessionId = params.get('metaSession');
    if (sessionId) {
      void api<OAuthSession>(`/meta/oauth/session/${encodeURIComponent(sessionId)}`)
        .then((data) => {
          setSession(data);
          setSelectedPageId(data.pages[0]?.id || '');
        })
        .catch((err: any) => toast(err?.message || 'Meta OAuth session expired', 'danger'));
    }
  }, []);

  const connectWithMeta = () => {
    if (!start?.authorizeUrl) {
      toast(`Meta OAuth is not configured. Missing: ${(start?.missing || []).join(', ')}`, 'danger');
      return;
    }
    window.location.href = start.authorizeUrl;
  };

  const connect = async (payload: Record<string, any>, key: string) => {
    setBusy(key);
    try {
      await api('/meta/connections', {
        method: 'POST',
        body: { ...payload, fieldMap: buildFieldMap() },
      });
      toast('Meta page mapping saved', 'ok');
      setSession(null);
      setForms([]);
      setSelectedFormId('');
      setManual({ pageId: '', formId: '', name: '' });
      params.delete('metaSession');
      setParams(params, { replace: true });
      await load();
    } catch (err: any) {
      toast(err?.message || 'Could not save Meta mapping', 'danger');
    } finally {
      setBusy(null);
    }
  };

  const refreshForms = async (connection: MetaConnectionRow) => {
    setBusy(`forms-${connection._id}`);
    try {
      const result = await api<{ forms: { id: string; name: string; status?: string | null }[] }>(
        `/meta/connections/${connection._id}/forms/refresh`,
        { method: 'POST' },
      );
      setForms(result.forms || []);
      setPickerConnectionId(connection._id);
      setSelectedFormId(result.forms?.[0]?.id || '');
      toast(`${result.forms?.length || 0} form(s) found on the page`, 'ok');
    } catch (err: any) {
      toast(err?.message || 'Could not load Meta forms', 'danger');
    } finally {
      setBusy(null);
    }
  };

  const sync = async (connection: MetaConnectionRow) => {
    setBusy(`sync-${connection._id}`);
    try {
      const result = await api<any>(`/meta/connections/${connection._id}/sync`, { method: 'POST' });
      toast(
        `Pulled ${result.pulled ?? 0} lead(s), created ${result.created ?? 0}, skipped ${result.skipped ?? 0}`,
        'ok',
      );
      await load();
    } catch (err: any) {
      toast(err?.message || 'Could not sync Meta leads', 'danger');
    } finally {
      setBusy(null);
    }
  };

  const disable = async (connection: MetaConnectionRow) => {
    if (!window.confirm(`Disable lead mapping for ${connection.pageName || connection.pageId}?`)) {
      return;
    }
    try {
      await api(`/meta/connections/${connection._id}`, { method: 'DELETE' });
      toast('Meta mapping disabled', 'ok');
      await load();
    } catch (err: any) {
      toast(err?.message || 'Could not disable Meta mapping', 'danger');
    }
  };

  const retry = async (event: LeadEventRow) => {
    setBusy(`retry-${event._id}`);
    try {
      await api(`/meta/lead-events/${event._id}/retry`, { method: 'POST' });
      toast('Lead event retried', 'ok');
      await load();
    } catch (err: any) {
      toast(err?.message || 'Could not retry lead event', 'danger');
    } finally {
      setBusy(null);
    }
  };

  const eventCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const row of events) counts[row.status] = (counts[row.status] || 0) + 1;
    return counts;
  }, [events]);

  return (
    <div className="space-y-5" data-testid="admin-meta-page">
      <PageHeader
        title="Meta lead ads"
        description="Connect Facebook Pages with OAuth, map lead forms to your CRM, retrieve leads from Meta and retry failed webhook leads."
      />

      <Card>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle>Facebook OAuth connection</CardTitle>
            <p className="mt-1 max-w-2xl text-sm text-ink-soft">
              Grants <code>leads_retrieval</code> and page metadata access. Page tokens are encrypted
              at rest and never returned to this browser.
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
              <Badge tone={start?.configured ? 'ok' : 'warn'}>
                {start?.configured ? 'OAuth ready' : 'Platform credentials missing'}
              </Badge>
              {!start?.configured && start?.missing?.length ? (
                <span className="text-ink-mute">Set: {start.missing.join(', ')}</span>
              ) : null}
              {start?.redirectUri && (
                <span className="font-mono text-[11px] text-ink-mute">
                  Callback: {start.redirectUri}
                </span>
              )}
            </div>
          </div>
          <Button
            data-testid="meta-connect-oauth"
            loading={busy === 'oauth'}
            onClick={connectWithMeta}
          >
            Connect with Facebook
          </Button>
        </div>
      </Card>

      {session && (
        <Card data-testid="meta-oauth-session">
          <CardTitle>Choose a Page and lead form</CardTitle>
          <p className="mt-1 text-xs text-ink-soft">
            Signed in with Meta as {session.oauthUserName || 'your account'}. Session expires{' '}
            {new Date(session.expiresAt).toLocaleTimeString()}.
          </p>
          <div className="mt-3 grid gap-3 md:grid-cols-3">
            <label className="space-y-1 text-xs font-semibold text-ink-soft">
              <span>Facebook Page</span>
              <select
                data-testid="meta-session-page"
                className="h-11 w-full rounded-xl border border-line bg-white px-3 text-sm"
                value={selectedPageId}
                onChange={(event) => setSelectedPageId(event.target.value)}
              >
                {session.pages.map((page) => (
                  <option key={page.id} value={page.id}>
                    {page.name} ({page.id})
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1 text-xs font-semibold text-ink-soft">
              <span>Lead form ID (optional for page-wide)</span>
              <Input
                data-testid="meta-session-form"
                value={selectedFormId}
                onChange={(event) => setSelectedFormId(event.target.value)}
                placeholder="e.g. 1234567890"
              />
            </label>
            <div className="flex items-end">
              <Button
                data-testid="meta-session-connect"
                loading={busy === 'session-connect'}
                disabled={!selectedPageId}
                onClick={() =>
                  void connect(
                    {
                      sessionId: session.sessionId,
                      pageId: selectedPageId,
                      formId: selectedFormId.trim() || undefined,
                    },
                    'session-connect',
                  )
                }
              >
                Save OAuth page mapping
              </Button>
            </div>
          </div>
        </Card>
      )}

      <Card>
        <CardTitle>Connected Pages and lead forms ({connections.length})</CardTitle>
        <div className="mt-3 space-y-2">
          {connections.map((connection) => (
            <div key={connection._id} className="rounded-lg border border-line p-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-semibold text-ink">
                    {connection.pageName || connection.name || connection.pageId}
                  </span>
                  <span className="ml-2 text-xs text-ink-mute">{connection.pageId}</span>
                  {connection.formId && (
                    <span className="ml-2 rounded bg-surface px-1.5 py-0.5 font-mono text-[11px]">
                      form {connection.formName || connection.formId}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <Badge tone={connection.active ? 'ok' : 'neutral'}>
                    {connection.active ? 'Active' : 'Disabled'}
                  </Badge>
                  <Badge tone={connection.tokenConfigured ? 'ok' : 'warn'}>
                    {connection.tokenConfigured ? 'Token connected' : 'Token missing'}
                  </Badge>
                </div>
              </div>
              <div className="mt-1 text-xs text-ink-soft">
                Leads: {connection.leadCount}
                {connection.lastLeadAt ? ` · last lead ${new Date(connection.lastLeadAt).toLocaleString()}` : ''}
                {connection.lastSyncAt ? ` · last sync ${new Date(connection.lastSyncAt).toLocaleString()}` : ''}
                {connection.webhookSubscribed ? ' · leadgen webhook subscribed' : ''}
              </div>
              <div className="mt-1 text-xs text-ink-mute">
                Field map: {Object.keys(connection.fieldMap || {}).length} field(s)
              </div>
              <div className="mt-2 flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  loading={busy === `sync-${connection._id}`}
                  disabled={!connection.tokenConfigured}
                  onClick={() => void sync(connection)}
                >
                  Sync leads now
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  loading={busy === `forms-${connection._id}`}
                  disabled={!connection.tokenConfigured}
                  onClick={() => void refreshForms(connection)}
                >
                  Load forms
                </Button>
                <Button size="sm" variant="secondary" onClick={() => void disable(connection)}>
                  Disable
                </Button>
              </div>
              {pickerConnectionId === connection._id && (
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  {forms.length > 0 ? (
                    <select
                      className="h-9 rounded-lg border border-line bg-white px-2 text-xs"
                      value={selectedFormId}
                      onChange={(event) => setSelectedFormId(event.target.value)}
                    >
                      {forms.map((form) => (
                        <option key={form.id} value={form.id}>
                          {form.name} ({form.id})
                        </option>
                      ))}
                    </select>
                  ) : (
                    <span className="text-xs text-ink-mute">No lead forms found on this page.</span>
                  )}
                  <Button
                    size="sm"
                    loading={busy === 'update-form'}
                    disabled={!selectedFormId}
                    onClick={() =>
                      void api(`/meta/connections/${connection._id}`, {
                        method: 'PATCH',
                        body: { formId: selectedFormId },
                      }).then(() => {
                        toast('Lead form mapping updated', 'ok');
                        setSelectedFormId('');
                        setPickerConnectionId('');
                        return load();
                      })
                    }
                  >
                    Save form on this page
                  </Button>
                </div>
              )}
            </div>
          ))}
          {connections.length === 0 && (
            <p className="text-sm text-ink-mute">No Meta pages connected yet.</p>
          )}
        </div>
      </Card>

      <Card>
        <CardTitle>Field mapping</CardTitle>
        <div className="mt-1 grid gap-3 md:grid-cols-4">
          {(
            [
              { key: 'name', label: 'CRM name' },
              { key: 'phone', label: 'CRM phone' },
              { key: 'email', label: 'CRM email' },
              { key: 'city', label: 'CRM city' },
            ] as const
          ).map((field) => (
            <label key={field.key} className="space-y-1 text-xs font-semibold text-ink-soft">
              <span>{field.label} ← Meta field</span>
              <Input
                value={(mapping as any)[field.key]}
                onChange={(event) =>
                  setMapping((prev) => ({ ...prev, [field.key]: event.target.value }))
                }
              />
            </label>
          ))}
        </div>
        <p className="mt-2 text-xs text-ink-mute">
          Applied when saving a mapping below. Unmapped forms fall back to Meta defaults
          (full_name, phone_number, email, city_name).
        </p>
      </Card>

      <Card>
        <CardTitle>Map a Page manually</CardTitle>
        <p className="mt-1 text-xs text-ink-soft">
          For webhook-only setups without OAuth, map a trusted Page/Form ID. Lead fetches then use
          the platform access token until the Page is OAuth-connected.
        </p>
        <div className="mt-3 grid gap-3 md:grid-cols-4 md:items-end">
          <label className="space-y-1 text-xs font-semibold text-ink-soft">
            <span>Facebook Page ID</span>
            <Input
              value={manual.pageId}
              onChange={(event) => setManual((prev) => ({ ...prev, pageId: event.target.value }))}
              placeholder="e.g. 1029384756"
            />
          </label>
          <label className="space-y-1 text-xs font-semibold text-ink-soft">
            <span>Lead form ID (optional)</span>
            <Input
              value={manual.formId}
              onChange={(event) => setManual((prev) => ({ ...prev, formId: event.target.value }))}
            />
          </label>
          <label className="space-y-1 text-xs font-semibold text-ink-soft">
            <span>Display name</span>
            <Input
              value={manual.name}
              onChange={(event) => setManual((prev) => ({ ...prev, name: event.target.value }))}
              placeholder="Facebook enquiry form"
            />
          </label>
          <Button
            data-testid="meta-manual-save"
            loading={busy === 'manual-connect'}
            disabled={!manual.pageId.trim()}
            onClick={() =>
              void connect(
                {
                  pageId: manual.pageId.trim(),
                  formId: manual.formId.trim() || undefined,
                  name: manual.name.trim() || undefined,
                },
                'manual-connect',
              )
            }
          >
            Save mapping
          </Button>
        </div>
      </Card>

      <Card data-testid="meta-lead-events">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle>Lead events</CardTitle>
          <div className="flex flex-wrap gap-2 text-xs text-ink-mute">
            {Object.entries(eventCounts).map(([status, count]) => (
              <span key={status}>
                {status}: {count}
              </span>
            ))}
          </div>
        </div>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-line text-ink-mute">
              <tr>
                <th className="py-2 pr-3">Leadgen ID</th>
                <th className="py-2 pr-3">Page / Form</th>
                <th className="py-2 pr-3">Status</th>
                <th className="py-2 pr-3">Lead</th>
                <th className="py-2 pr-3">Created</th>
                <th className="py-2" />
              </tr>
            </thead>
            <tbody>
              {events.map((row) => (
                <tr key={row._id} className="border-b border-line/60">
                  <td className="py-2 pr-3 font-mono">{row.leadgenId}</td>
                  <td className="py-2 pr-3">
                    {row.pageId || '—'} {row.formId ? `/ ${row.formId}` : ''}
                  </td>
                  <td className="py-2 pr-3">
                    <Badge tone={EVENT_TONE[row.status] || 'neutral'}>{row.status}</Badge>
                    {row.error && (
                      <div className="mt-0.5 max-w-xs text-[11px] text-danger">{row.error}</div>
                    )}
                  </td>
                  <td className="py-2 pr-3 font-mono">{row.leadId || '—'}</td>
                  <td className="py-2 pr-3">
                    {row.createdAt ? new Date(row.createdAt).toLocaleString() : '—'}
                  </td>
                  <td className="py-2 text-right">
                    {row.status !== 'created' && (
                      <Button
                        size="sm"
                        variant="secondary"
                        loading={busy === `retry-${row._id}`}
                        onClick={() => void retry(row)}
                      >
                        Retry
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
              {events.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-6 text-center text-ink-mute">
                    No Meta lead events received yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
