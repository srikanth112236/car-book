import { useEffect, useState } from 'react';
import { api } from '@/lib/api-client';
import { normalizeRole } from '@/app/roles';
import { useAuthStore } from '@/app/store';
import { PanelListSkeleton } from '@/features/public/components/marketplace/MarketplaceSkeletons';

type Seller = {
  _id: string;
  sellerId: string;
  displayName: string;
  type: string;
  status: string;
  statusReason?: string;
  ownerCompanyId: string;
  marketplaceEnabled: boolean;
  rating?: number;
  gstin?: string;
  pan?: string;
  contactName?: string;
  phone?: string;
  email?: string;
  payoutDetails?: { approval?: string; method?: string; accountLast4?: string; ifsc?: string; vpaMasked?: string };
  kycDocs?: { type: string; fileId?: string; reference?: string; number?: string; submittedAt?: string }[];
  createdAt?: string;
};

type SellerPage = { rows: Seller[]; total: number; page: number; limit: number };

const STATUS_FILTERS = ['', 'draft', 'pending_kyc', 'under_review', 'approved', 'suspended', 'rejected'];

const STATUS_BADGE: Record<string, string> = {
  draft: 'bg-slate-100 text-slate-700',
  pending_kyc: 'bg-amber-100 text-amber-800',
  under_review: 'bg-amber-100 text-amber-800',
  approved: 'bg-emerald-100 text-emerald-800',
  suspended: 'bg-red-100 text-red-700',
  rejected: 'bg-red-100 text-red-700',
};

type Tab = 'sellers' | 'kyc' | 'sub-vendors' | 'settlements';

type Settlement = {
  _id: string;
  settlementId: string;
  tenantName?: string;
  sellerId?: string;
  grossAmount: number;
  platformFee: number;
  netPayout: number;
  status: string;
  razorpayRouteTransferId?: string;
  entryCount?: number;
  createdAt?: string;
};

export function AdminMarketplaceSellersPage() {
  const user = useAuthStore((s) => s.user);
  const role = normalizeRole(user?.role, user?.isPlatformSuperAdmin === true);
  const canManageSubVendors = role === 'TENANT_ADMIN' || role === 'SUPERADMIN';

  const [tab, setTab] = useState<Tab>('sellers');
  const [rows, setRows] = useState<Seller[]>([]);
  const [total, setTotal] = useState(0);
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  const [kycQueue, setKycQueue] = useState<Seller[]>([]);
  const [subVendors, setSubVendors] = useState<Seller[]>([]);
  const [subForm, setSubForm] = useState({ displayName: '', contactName: '', phone: '', email: '', inviteEmail: '' });
  const [settlements, setSettlements] = useState<Settlement[]>([]);
  const [genForm, setGenForm] = useState({ sellerId: '', from: '', to: '' });

  const reload = () => setReloadKey((k) => k + 1);

  useEffect(() => {
    if (tab !== 'sellers') return;
    let cancelled = false;
    setLoading(true);
    const params = new URLSearchParams();
    if (status) params.set('status', status);
    if (search.trim()) params.set('search', search.trim());
    const qs = params.toString();
    api<SellerPage>(`/marketplace/sellers${qs ? `?${qs}` : ''}`)
      .then((data) => {
        if (cancelled) return;
        setRows(data?.rows ?? []);
        setTotal(data?.total ?? 0);
      })
      .catch((e: any) => {
        if (!cancelled) setError(e?.message || 'Could not load marketplace sellers');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [tab, status, search, reloadKey]);

  useEffect(() => {
    if (tab === 'kyc') {
      api<Seller[]>('/marketplace/sellers/kyc-queue')
        .then((data) => setKycQueue(Array.isArray(data) ? data : []))
        .catch((e: any) => setError(e?.message || 'Could not load the KYC queue'));
    }
    if (tab === 'sub-vendors') {
      api<Seller[]>('/marketplace/sellers/sub-vendors')
        .then((data) => setSubVendors(Array.isArray(data) ? data : []))
        .catch((e: any) => setError(e?.message || 'Could not load sub-vendors'));
    }
    if (tab === 'settlements') {
      api<Settlement[]>('/marketplace/settlements')
        .then((data) => setSettlements(Array.isArray(data) ? data : []))
        .catch((e: any) => setError(e?.message || 'Could not load settlements'));
    }
  }, [tab, reloadKey]);

  const act = async (label: string, fn: () => Promise<unknown>) => {
    setError('');
    setMessage('');
    try {
      await fn();
      setMessage(label);
      reload();
    } catch (e: any) {
      setError(e?.message || `${label} failed`);
    }
  };

  const approve = (s: Seller) => act(`Approved ${s.displayName}`, () => api(`/marketplace/sellers/${s._id}/approve`, { method: 'POST' }));
  const reject = (s: Seller) => {
    const reason = window.prompt(`Reason for rejecting ${s.displayName}?`);
    if (!reason) return;
    return act(`Rejected ${s.displayName}`, () => api(`/marketplace/sellers/${s._id}/reject`, { method: 'POST', body: { reason } }));
  };
  const suspend = (s: Seller) => {
    const reason = window.prompt(`Reason for suspending ${s.displayName}?`) || '';
    if (!window.confirm(`Suspend ${s.displayName}?`)) return;
    return act(`Suspended ${s.displayName}`, () => api(`/marketplace/sellers/${s._id}/suspend`, { method: 'POST', body: { reason } }));
  };
  const reactivate = (s: Seller) => act(`Reactivated ${s.displayName}`, () => api(`/marketplace/sellers/${s._id}/reactivate`, { method: 'POST' }));
  const reviewKyc = (s: Seller, decision: 'approve' | 'reject') => {
    const reason = decision === 'reject' ? window.prompt(`Reason for rejecting ${s.displayName}'s KYC?`) : undefined;
    if (decision === 'reject' && !reason) return;
    return act(
      `KYC ${decision === 'approve' ? 'approved' : 'rejected'} for ${s.displayName}`,
      () => api(`/marketplace/sellers/${s._id}/kyc/review`, { method: 'POST', body: { decision, reason } }),
    );
  };

  const reviewPayout = (s: Seller, decision: 'approve' | 'reject') => {
    const reason = decision === 'reject' ? window.prompt('Reason for rejecting the payout method?') : undefined;
    if (decision === 'reject' && !reason) return;
    return act(
      `Payout method ${decision}d for ${s.displayName}`,
      () => api(`/marketplace/sellers/${s._id}/payout-method/review`, { method: 'POST', body: { decision, reason } }),
    );
  };

  const createSubVendor = async () => {
    if (!subForm.displayName.trim()) return;
    await act('Sub-vendor created', () =>
      api('/marketplace/sellers/sub-vendors', {
        method: 'POST',
        body: {
          displayName: subForm.displayName,
          contactName: subForm.contactName || undefined,
          phone: subForm.phone || undefined,
          email: subForm.email || undefined,
          inviteEmail: subForm.inviteEmail || undefined,
        },
      }),
    );
    setSubForm({ displayName: '', contactName: '', phone: '', email: '', inviteEmail: '' });
  };

  const Actions = ({ s }: { s: Seller }) => (
    <div className="flex flex-wrap gap-2">
      {(s.status === 'under_review' || s.status === 'pending_kyc') && (
        <button className="rounded-md bg-emerald-600 px-2 py-1 text-xs font-semibold text-white" onClick={() => approve(s)}>
          Approve
        </button>
      )}
      {(s.status === 'under_review' || s.status === 'pending_kyc') && (
        <button className="rounded-md bg-red-600 px-2 py-1 text-xs font-semibold text-white" onClick={() => reject(s)}>
          Reject
        </button>
      )}
      {s.status === 'approved' && (
        <button className="rounded-md border border-red-300 px-2 py-1 text-xs font-semibold text-red-700" onClick={() => suspend(s)}>
          Suspend
        </button>
      )}
      {s.status === 'suspended' && (
        <button className="rounded-md bg-teal-700 px-2 py-1 text-xs font-semibold text-white" onClick={() => reactivate(s)}>
          Reactivate
        </button>
      )}
      {s.payoutDetails?.approval === 'pending' && (
        <>
          <button className="rounded-md bg-emerald-600 px-2 py-1 text-xs font-semibold text-white" onClick={() => reviewPayout(s, 'approve')}>
            Approve payout
          </button>
          <button className="rounded-md border border-red-300 px-2 py-1 text-xs font-semibold text-red-700" onClick={() => reviewPayout(s, 'reject')}>
            Reject payout
          </button>
        </>
      )}
    </div>
  );

  return (
    <div className="p-6 bg-slate-50 min-h-screen">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Marketplace Sellers</h1>
          <p className="text-sm text-slate-500 mt-1">Tenant sellers, sub-vendors and independent companies.</p>
        </div>
        <div className="text-sm text-slate-500">{total} seller{total === 1 ? '' : 's'}</div>
      </div>

      <div className="mb-4 flex gap-2">
        {([
          ['sellers', 'Sellers'],
          ['kyc', 'KYC Queue'],
          ...(canManageSubVendors ? [['sub-vendors', 'Sub-vendors']] : []),
          ['settlements', 'Settlements'],
        ] as [Tab, string][]).map(([key, label]) => (
          <button
            key={key}
            onClick={() => setTab(key)}
            className={`rounded-lg px-3 py-1.5 text-sm font-medium ${tab === key ? 'bg-teal-700 text-white' : 'bg-white text-slate-600 border border-slate-200'}`}
          >
            {label}
          </button>
        ))}
      </div>

      {error && <div className="mb-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</div>}
      {message && <div className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-700">{message}</div>}

      {tab === 'sellers' && (
        <>
          <div className="mb-4 flex flex-wrap gap-3">
            <input
              className="w-64 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              placeholder="Search seller name..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <select
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              value={status}
              onChange={(e) => setStatus(e.target.value)}
            >
              {STATUS_FILTERS.map((s) => (
                <option key={s || 'all'} value={s}>
                  {s ? s.replace(/_/g, ' ') : 'All statuses'}
                </option>
              ))}
            </select>
          </div>

          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
            {loading ? (
              <PanelListSkeleton rows={4} label="Loading marketplace sellers" />
            ) : rows.length === 0 ? (
              <div className="p-6">
                <div className="text-sm font-semibold text-slate-900">No sellers yet</div>
                <div className="mt-1 text-xs text-slate-500">
                  Sellers appear here after a tenant opts in, a sub-vendor is created or an independent company registers.
                </div>
              </div>
            ) : (
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                  <tr>
                    <th className="px-4 py-3">Seller</th>
                    <th className="px-4 py-3">Type</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Enabled</th>
                    <th className="px-4 py-3">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rows.map((row) => (
                    <tr key={row._id}>
                      <td className="px-4 py-3">
                        <div className="font-medium text-slate-900">{row.displayName}</div>
                        <div className="font-mono text-xs text-slate-400">{row.sellerId}</div>
                      </td>
                      <td className="px-4 py-3 capitalize text-slate-600">{row.type.replace(/_/g, ' ')}</td>
                      <td className="px-4 py-3">
                        <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_BADGE[row.status] || 'bg-slate-100 text-slate-600'}`}>
                          {row.status.replace(/_/g, ' ')}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-slate-600">{row.marketplaceEnabled ? 'Yes' : 'No'}</td>
                      <td className="px-4 py-3"><Actions s={row} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </>
      )}

      {tab === 'kyc' && (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          {kycQueue.length === 0 ? (
            <div className="p-6">
              <div className="text-sm font-semibold text-slate-900">KYC queue is empty</div>
              <div className="mt-1 text-xs text-slate-500">Sellers appear here once they submit KYC documents.</div>
            </div>
          ) : (
            <ul className="divide-y divide-slate-100">
              {kycQueue.map((s) => (
                <li key={s._id} className="flex flex-wrap items-center justify-between gap-3 p-4">
                  <div>
                    <div className="text-sm font-semibold text-slate-900">{s.displayName}</div>
                    <div className="text-xs text-slate-500">
                      {s.type.replace(/_/g, ' ')} · {s.kycDocs?.length ?? 0} document{(s.kycDocs?.length ?? 0) === 1 ? '' : 's'}
                      {s.gstin ? ` · GSTIN ${s.gstin}` : ''}
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <button className="rounded-md bg-emerald-600 px-2 py-1 text-xs font-semibold text-white" onClick={() => reviewKyc(s, 'approve')}>
                      Approve KYC
                    </button>
                    <button className="rounded-md bg-red-600 px-2 py-1 text-xs font-semibold text-white" onClick={() => reviewKyc(s, 'reject')}>
                      Reject KYC
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {tab === 'sub-vendors' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <div className="rounded-xl border border-slate-200 bg-white p-6">
            <h2 className="text-sm font-semibold text-slate-900">Add sub-vendor</h2>
            <p className="mt-1 text-xs text-slate-500">Your seller account must be approved first.</p>
            <div className="mt-4 space-y-3">
              {[
                ['displayName', 'Company name *'],
                ['contactName', 'Contact name'],
                ['phone', 'Phone'],
                ['email', 'Email'],
                ['inviteEmail', 'Invite login email (optional)'],
              ].map(([key, placeholder]) => (
                <input
                  key={key}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  placeholder={placeholder}
                  value={(subForm as any)[key]}
                  onChange={(e) => setSubForm({ ...subForm, [key]: e.target.value })}
                />
              ))}
              <button onClick={createSubVendor} className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white">
                Create sub-vendor
              </button>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white">
            <div className="border-b border-slate-100 p-4 text-sm font-semibold text-slate-900">Your sub-vendors ({subVendors.length})</div>
            {subVendors.length === 0 ? (
              <div className="p-4 text-xs text-slate-500">No sub-vendors yet.</div>
            ) : (
              <ul className="divide-y divide-slate-100">
                {subVendors.map((s) => (
                  <li key={s._id} className="flex items-center justify-between gap-3 p-4">
                    <div>
                      <div className="text-sm font-medium text-slate-900">{s.displayName}</div>
                      <div className="text-xs text-slate-500">{s.contactName || s.email || s.sellerId}</div>
                    </div>
                    <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_BADGE[s.status] || 'bg-slate-100 text-slate-600'}`}>
                      {s.status.replace(/_/g, ' ')}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {tab === 'settlements' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="text-sm font-semibold text-slate-900">Generate settlement batch</div>
            <div className="mt-3 grid grid-cols-1 gap-2 md:grid-cols-4">
              <input
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
                placeholder="Seller ID (e.g. sllr_...)"
                value={genForm.sellerId}
                onChange={(e) => setGenForm({ ...genForm, sellerId: e.target.value })}
              />
              <input type="date" className="rounded-lg border border-slate-300 px-3 py-2 text-sm" value={genForm.from} onChange={(e) => setGenForm({ ...genForm, from: e.target.value })} />
              <input type="date" className="rounded-lg border border-slate-300 px-3 py-2 text-sm" value={genForm.to} onChange={(e) => setGenForm({ ...genForm, to: e.target.value })} />
              <button
                className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white"
                onClick={() =>
                  act('Settlement batch generated', () =>
                    api('/marketplace/settlements/generate', {
                      method: 'POST',
                      body: { sellerId: genForm.sellerId, from: genForm.from, to: `${genForm.to}T23:59:59.999Z` },
                    }),
                  )
                }
              >
                Generate
              </button>
            </div>
            <p className="mt-2 text-xs text-slate-400">
              Provider transfers (Razorpay Route) stay external: approving a batch does not move money.
            </p>
          </div>

          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
            {settlements.length === 0 ? (
              <div className="p-6">
                <div className="text-sm font-semibold text-slate-900">No settlement batches yet</div>
                <div className="mt-1 text-xs text-slate-500">Batches appear here once generated from ledger entries.</div>
              </div>
            ) : (
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                  <tr>
                    <th className="px-4 py-3">Settlement</th>
                    <th className="px-4 py-3">Seller</th>
                    <th className="px-4 py-3">Gross</th>
                    <th className="px-4 py-3">Fee</th>
                    <th className="px-4 py-3">Net payout</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {settlements.map((s) => (
                    <tr key={s._id}>
                      <td className="px-4 py-3 font-mono text-xs font-semibold text-slate-900">{s.settlementId}</td>
                      <td className="px-4 py-3 text-xs text-slate-600">
                        {s.tenantName}
                        <div className="font-mono text-[10px] text-slate-400">{s.sellerId}</div>
                      </td>
                      <td className="px-4 py-3">₹{Number(s.grossAmount || 0).toLocaleString('en-IN')}</td>
                      <td className="px-4 py-3 text-amber-700">₹{Number(s.platformFee || 0).toLocaleString('en-IN')}</td>
                      <td className="px-4 py-3 font-semibold text-emerald-700">₹{Number(s.netPayout || 0).toLocaleString('en-IN')}</td>
                      <td className="px-4 py-3">
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">{s.status}</span>
                      </td>
                      <td className="px-4 py-3">
                        {s.status === 'pending' && (
                          <button
                            className="rounded-md bg-teal-700 px-2 py-1 text-xs font-semibold text-white"
                            onClick={() => act(`Approved ${s.settlementId}`, () => api(`/marketplace/settlements/${s._id}/approve`, { method: 'POST' }))}
                          >
                            Approve
                          </button>
                        )}
                        {s.status === 'approved' && (
                          <span className="text-xs text-slate-400">Awaiting provider transfer</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
