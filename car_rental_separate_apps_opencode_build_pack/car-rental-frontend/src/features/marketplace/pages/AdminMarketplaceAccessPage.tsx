import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Check, Minus, RefreshCw, ShieldCheck } from 'lucide-react';
import { api } from '@/lib/api-client';
import { useCan } from '@/app/permissions';

type Capability = { key: string; group: string; label: string; description: string };
type RoleRow = { key: string; label: string; group: string; capabilities: string[] };
type MatrixPayload = {
  capabilities: Capability[];
  roles: RoleRow[];
  matrix: Record<string, Record<string, boolean>>;
};

type RoleSyncRole = {
  name: string;
  description: string;
  exists: boolean;
  inSync: boolean;
  permissions: string[];
  expectedPermissions: string[];
  missingPermissions: string[];
  extraPermissions: string[];
  marketplacePermissions: string[];
};

type RoleSyncStatus = {
  companyId: string;
  applies: boolean;
  inSync: boolean;
  totalRoles: number;
  outOfSync: number;
  roles: RoleSyncRole[];
};

const GROUP_LABEL: Record<string, string> = {
  platform: 'Platform team',
  tenant: 'Tenant team',
  vendor: 'Seller workspace',
  customer: 'Customer',
};

const GROUP_TONE: Record<string, string> = {
  platform: 'bg-indigo-50 text-indigo-700 ring-indigo-100',
  tenant: 'bg-emerald-50 text-emerald-700 ring-emerald-100',
  vendor: 'bg-amber-50 text-amber-800 ring-amber-100',
  customer: 'bg-sky-50 text-sky-700 ring-sky-100',
};

const GROUP_FILTERS = ['all', 'platform', 'tenant', 'vendor', 'customer'] as const;
type GroupFilter = (typeof GROUP_FILTERS)[number];

/**
 * Marketplace access matrix + workspace role sync (Phase 0 / Phase 8).
 * Reads the backend capability matrix (`GET /marketplace/access-matrix`) and
 * compares persisted tenant roles with canonical definitions
 * (`GET /marketplace/access-sync`), with a guarded one-click reconcile.
 */
export function AdminMarketplaceAccessPage() {
  const can = useCan();
  const canSync = can('roles.manage');
  const [payload, setPayload] = useState<MatrixPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [syncStatus, setSyncStatus] = useState<RoleSyncStatus | null>(null);
  const [syncLoading, setSyncLoading] = useState(true);
  const [syncError, setSyncError] = useState('');
  const [syncMessage, setSyncMessage] = useState('');
  const [syncing, setSyncing] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [group, setGroup] = useState<GroupFilter>('all');

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    api<MatrixPayload>('/marketplace/access-matrix')
      .then((data) => {
        if (!cancelled) setPayload(data);
      })
      .catch((e: any) => {
        if (!cancelled) setError(e?.message || 'Could not load the marketplace access matrix');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    setSyncLoading(true);
    setSyncError('');
    api<RoleSyncStatus>('/marketplace/access-sync')
      .then((data) => {
        if (!cancelled) setSyncStatus(data);
      })
      .catch((e: any) => {
        if (!cancelled) setSyncError(e?.message || 'Could not load role sync status');
      })
      .finally(() => {
        if (!cancelled) setSyncLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  const capabilities = payload?.capabilities ?? [];
  const roles = useMemo(() => {
    const list = payload?.roles ?? [];
    if (group === 'all') return list;
    return list.filter((role) => role.group === group);
  }, [payload, group]);

  const capabilityGroups = useMemo(() => {
    const groups: Array<{ group: string; items: Capability[] }> = [];
    for (const capability of capabilities) {
      const last = groups[groups.length - 1];
      if (last && last.group === capability.group) last.items.push(capability);
      else groups.push({ group: capability.group, items: [capability] });
    }
    return groups;
  }, [capabilities]);

  const listingRoles = (payload?.roles ?? []).filter((role) => role.capabilities.includes('marketplace.listings.create'));
  const allAccessRoles = (payload?.roles ?? []).filter((role) =>
    capabilities.length > 0 && capabilities.every((c) => payload?.matrix?.[role.key]?.[c.key]),
  );

  const syncRoles = async () => {
    if (syncing) return;
    setSyncing(true);
    setSyncMessage('');
    setSyncError('');
    try {
      const result = await api<RoleSyncStatus & { success: boolean }>('/marketplace/access-sync', {
        method: 'POST',
        body: {},
      });
      setSyncStatus(result);
      setSyncMessage(`Roles synced — ${result.totalRoles} system roles in sync.`);
    } catch (e: any) {
      setSyncError(e?.message || 'Could not sync workspace roles');
    } finally {
      setSyncing(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 p-6">
      <div className="mx-auto max-w-7xl">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.14em] text-emerald-700">
              <ShieldCheck size={14} aria-hidden />
              Marketplace governance
            </div>
            <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">Marketplace access matrix</h1>
            <p className="mt-1 max-w-3xl text-sm text-slate-600">
              Who can list vehicles, book rides, accept or cancel bookings, chat, save alerts, see all supply and view
              driver details after confirmation. This page reads the backend capability matrix directly, so it always
              reflects what the guards enforce.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setReloadKey((k) => k + 1)}
            className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:border-emerald-300 hover:text-emerald-700"
          >
            Reload matrix
          </button>
        </div>

        {error && (
          <div role="alert" className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            <span>{error}</span>
            <button
              type="button"
              onClick={() => setReloadKey((k) => k + 1)}
              className="rounded-md bg-white px-3 py-1.5 text-xs font-semibold text-red-700 ring-1 ring-red-200"
            >
              Try again
            </button>
          </div>
        )}

        {loading && !payload ? (
          <div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4" role="status" aria-label="Loading access matrix">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="h-20 animate-pulse rounded-2xl border border-slate-200 bg-white" />
            ))}
          </div>
        ) : payload ? (
          <>
            <div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-2xl border border-slate-200 bg-white p-4">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Roles covered</div>
                <div className="mt-1 text-2xl font-bold tabular-nums text-slate-900">{payload.roles.length}</div>
                <div className="mt-1 text-xs text-slate-500">All platform, tenant, seller-workspace and customer roles.</div>
              </div>
              <div className="rounded-2xl border border-slate-200 bg-white p-4">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Capabilities</div>
                <div className="mt-1 text-2xl font-bold tabular-nums text-slate-900">{capabilities.length}</div>
                <div className="mt-1 text-xs text-slate-500">Discover, supply, booking and governance rules.</div>
              </div>
              <div className="rounded-2xl border border-emerald-100 bg-emerald-50/60 p-4">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-emerald-700">Can create listings</div>
                <div className="mt-1 text-sm font-bold leading-snug text-emerald-900">
                  {listingRoles.length > 0 ? listingRoles.map((r) => r.label).join(', ') : 'No role granted'}
                </div>
                <div className="mt-1 text-xs text-emerald-800/80">Weekly, monthly, hourly or one-way supply requires an approved seller.</div>
              </div>
              <div className="rounded-2xl border border-slate-200 bg-white p-4">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Full access</div>
                <div className="mt-1 text-sm font-bold leading-snug text-slate-900">
                  {allAccessRoles.length > 0 ? allAccessRoles.map((r) => r.label).join(', ') : 'None'}
                </div>
                <div className="mt-1 text-xs text-slate-500">Every capability in this matrix.</div>
              </div>
            </div>

            <section
              data-testid="role-sync-panel"
              aria-labelledby="role-sync-title"
              className="mt-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.14em] text-emerald-700">
                    <ShieldCheck size={13} aria-hidden /> Workspace role sync
                  </div>
                  <h2 id="role-sync-title" className="mt-1 text-lg font-bold tracking-tight text-slate-900">
                    System role permissions
                  </h2>
                  <p className="mt-1 max-w-3xl text-xs leading-relaxed text-slate-600">
                    Compares persisted tenant roles with the canonical permission definitions for all 12 system roles
                    (Admin, Vendor Admin, Vendor Staff, Customer, Driver, Branch Manager, Fleet Manager, Booking Agent,
                    Dispatcher, Accountant, Sales Executive, Finance Manager).
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {syncStatus?.applies && (
                    <span
                      data-testid="role-sync-status"
                      className={`rounded-full px-3 py-1 text-[11px] font-bold ring-1 ${
                        syncStatus.inSync
                          ? 'bg-emerald-50 text-emerald-700 ring-emerald-200'
                          : 'bg-amber-50 text-amber-800 ring-amber-200'
                      }`}
                    >
                      {syncStatus.inSync
                        ? `${syncStatus.totalRoles}/${syncStatus.totalRoles} roles in sync`
                        : `${syncStatus.outOfSync} of ${syncStatus.totalRoles} roles need sync`}
                    </span>
                  )}
                  {syncStatus?.applies && canSync && (
                    <button
                      type="button"
                      data-testid="sync-roles-button"
                      onClick={() => void syncRoles()}
                      disabled={syncing || syncLoading}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-emerald-800 disabled:opacity-50"
                    >
                      <RefreshCw size={13} aria-hidden className={syncing ? 'animate-spin' : ''} />
                      {syncing ? 'Syncing roles...' : 'Sync roles'}
                    </button>
                  )}
                </div>
              </div>

              {syncError && (
                <div role="alert" className="mt-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700">
                  {syncError}
                </div>
              )}
              {syncMessage && (
                <div role="status" className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-semibold text-emerald-800">
                  {syncMessage}
                </div>
              )}

              {syncLoading && !syncStatus ? (
                <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3" role="status" aria-label="Loading role sync status">
                  {Array.from({ length: 6 }).map((_, i) => (
                    <div key={i} className="h-16 animate-pulse rounded-xl border border-slate-200 bg-slate-50" />
                  ))}
                </div>
              ) : syncStatus?.applies ? (
                <>
                  <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    {syncStatus.roles.map((role) => (
                      <div
                        key={role.name}
                        data-testid="role-sync-row"
                        data-role={role.name}
                        data-in-sync={role.inSync ? 'true' : 'false'}
                        className={`rounded-xl border px-3.5 py-3 ${
                          role.inSync ? 'border-emerald-100 bg-emerald-50/50' : 'border-amber-200 bg-amber-50/60'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-slate-900">{role.name}</span>
                          <span className={`text-[10px] font-bold uppercase tracking-wide ${role.inSync ? 'text-emerald-700' : 'text-amber-800'}`}>
                            {role.exists ? (role.inSync ? 'In sync' : 'Needs sync') : 'Missing'}
                          </span>
                        </div>
                        <div className="mt-1 text-[11px] text-slate-500">
                          {role.marketplacePermissions?.length ?? 0} marketplace · {role.permissions.length} total permissions
                        </div>
                        {role.missingPermissions.length > 0 && (
                          <div className="mt-1 break-words text-[10px] leading-snug text-amber-800">
                            Missing: {sortMarketplaceFirst(role.missingPermissions).slice(0, 3).join(', ')}
                            {role.missingPermissions.length > 3 ? ` +${role.missingPermissions.length - 3} more` : ''}
                          </div>
                        )}
                        {role.extraPermissions.length > 0 && (
                          <div className="mt-1 break-words text-[10px] leading-snug text-amber-800">
                            Extra: {sortMarketplaceFirst(role.extraPermissions).slice(0, 3).join(', ')}
                            {role.extraPermissions.length > 3 ? ` +${role.extraPermissions.length - 3} more` : ''}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                  {!syncStatus.inSync && (
                    <p className="mt-3 text-xs text-amber-800">
                      {canSync
                        ? 'Choose Sync roles to reconcile drifted or missing system roles with the canonical permission set.'
                        : 'Ask a tenant owner or roles manager to run Sync roles.'}
                    </p>
                  )}
                </>
              ) : syncStatus ? (
                <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-600">
                  Role sync applies to tenant workspaces. The capability matrix above is global and enforced in every
                  workspace; platform admins can sync a tenant through the API by passing its companyId.
                </div>
              ) : null}
            </section>

            <div className="mt-6 flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter roles by group">
              {GROUP_FILTERS.map((value) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={group === value}
                  onClick={() => setGroup(value)}
                  className={`rounded-full border px-3.5 py-1.5 text-xs font-semibold transition ${
                    group === value
                      ? 'border-emerald-700 bg-emerald-700 text-white'
                      : 'border-slate-200 bg-white text-slate-600 hover:border-emerald-300 hover:text-emerald-800'
                  }`}
                >
                  {value === 'all' ? 'All roles' : GROUP_LABEL[value]}
                </button>
              ))}
            </div>

            <div className="mt-4 overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm">
              <table className="min-w-[980px] w-full border-collapse text-left text-sm">
                <caption className="sr-only">Marketplace capabilities by role</caption>
                <thead>
                  <tr className="border-b border-slate-200">
                    <th scope="col" className="sticky left-0 z-10 min-w-[280px] bg-white px-4 py-3 text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Capability
                    </th>
                    {roles.map((role) => (
                      <th key={role.key} scope="col" className="min-w-[104px] px-3 py-3 text-center align-bottom">
                        <div className="text-xs font-bold text-slate-900">{role.label}</div>
                        <div className="mt-1 text-[10px] font-normal leading-tight text-slate-400">{role.key}</div>
                        <span className={`mt-1.5 inline-block rounded-full px-2 py-0.5 text-[9px] font-semibold ring-1 ${GROUP_TONE[role.group] || 'bg-slate-50 text-slate-600 ring-slate-100'}`}>
                          {GROUP_LABEL[role.group] || role.group}
                        </span>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {capabilityGroups.map(({ group: groupName, items }) => (
                    <FragmentRows key={groupName}>
                      <tr className="bg-slate-50/80">
                        <th
                          scope="colgroup"
                          colSpan={roles.length + 1}
                          className="sticky left-0 px-4 py-2 text-[10px] font-bold uppercase tracking-[0.14em] text-slate-500"
                        >
                          {groupName}
                        </th>
                      </tr>
                      {items.map((capability) => (
                        <tr key={capability.key} className="border-t border-slate-100 align-top hover:bg-slate-50/60">
                          <th scope="row" className="sticky left-0 z-10 bg-white px-4 py-3 font-normal hover:bg-slate-50/60">
                            <div className="text-[13px] font-semibold text-slate-900">{capability.label}</div>
                            <div className="mt-0.5 text-[11px] leading-snug text-slate-500">{capability.description}</div>
                            <code className="mt-1 inline-block rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-500">{capability.key}</code>
                          </th>
                          {roles.map((role) => {
                            const allowed = Boolean(payload.matrix?.[role.key]?.[capability.key]);
                            return (
                              <td key={role.key} className="px-3 py-3 text-center">
                                {allowed ? (
                                  <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-emerald-50 text-emerald-700 ring-1 ring-emerald-100">
                                    <Check size={14} aria-hidden />
                                    <span className="sr-only">Allowed</span>
                                  </span>
                                ) : (
                                  <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-slate-50 text-slate-300">
                                    <Minus size={14} aria-hidden />
                                    <span className="sr-only">Not allowed</span>
                                  </span>
                                )}
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </FragmentRows>
                  ))}
                </tbody>
              </table>
            </div>

            <p className="mt-4 text-xs leading-relaxed text-slate-500">
              This matrix is the product baseline enforced by marketplace guards. Tenant-level permission strings (for
              example <code className="rounded bg-slate-100 px-1 py-0.5">marketplace.listings.manage</code>) and seller
              workspace membership can narrow a role further. Driver and seller contact details are only exposed after a
              booking is confirmed.
            </p>
          </>
        ) : null}
      </div>
    </div>
  );
}

function FragmentRows({ children }: { children: ReactNode }) {
  return <>{children}</>;
}

/** Put marketplace permission drift first because this is the marketplace access page. */
function sortMarketplaceFirst(list: string[]): string[] {
  return [...list].sort((a, b) => Number(b.startsWith('marketplace.')) - Number(a.startsWith('marketplace.')));
}
