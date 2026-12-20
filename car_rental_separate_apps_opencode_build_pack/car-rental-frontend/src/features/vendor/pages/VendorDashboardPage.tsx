import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '@/lib/api-client';

type Seller = {
  _id: string;
  sellerId: string;
  displayName: string;
  type: string;
  status: string;
  statusReason?: string;
  marketplaceEnabled: boolean;
  rating?: number;
  kycVerifiedAt?: string;
};

type Overview = {
  seller: null | {
    sellerId: string;
    displayName: string;
    type: string;
    status: string;
    statusReason?: string;
    marketplaceEnabled: boolean;
    rating?: number;
  };
  marketplaceEnabled: boolean;
  listingCounts: Record<string, number>;
  totalListings: number;
  instantBookListings?: number;
  oneWayListings?: number;
  expiringDocuments: number;
  expiredDocuments: number;
};

const STATUS_STYLES: Record<string, string> = {
  draft: 'bg-slate-100 text-slate-700',
  pending_kyc: 'bg-amber-100 text-amber-800',
  under_review: 'bg-amber-100 text-amber-800',
  approved: 'bg-emerald-100 text-emerald-800',
  suspended: 'bg-red-100 text-red-700',
  rejected: 'bg-red-100 text-red-700',
};

const STATUS_COPY: Record<string, string> = {
  draft: 'Your seller profile exists. Complete KYC to get approved.',
  pending_kyc: 'Upload your KYC documents so the platform team can review them.',
  under_review: 'The platform team is reviewing your KYC. You will be notified.',
  approved: 'Approved. You can create marketplace listings.',
  suspended: 'Your seller account is suspended. Contact platform support.',
  rejected: 'Your application was rejected. Check the reason and resubmit.',
};

export function VendorDashboardPage() {
  const [seller, setSeller] = useState<Seller | null>(null);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      api<Seller | null>('/marketplace/sellers/me'),
      api<Overview>('/marketplace/sellers/me/overview').catch(() => null),
    ])
      .then(([me, ov]) => {
        if (cancelled) return;
        setSeller(me ?? null);
        setOverview(ov);
      })
      .catch((e: any) => {
        if (!cancelled) setError(e?.message || 'Could not load your seller workspace');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (loading) return <div className="p-6 text-sm text-slate-500">Loading seller workspace...</div>;

  const counts = overview?.listingCounts ?? {};
  const kpis = [
    { label: 'Live listings', value: counts.live ?? 0 },
    { label: 'In review', value: counts.pending_review ?? 0 },
    { label: 'Drafts', value: counts.draft ?? 0 },
    { label: '⚡ Instant book', value: overview?.instantBookListings ?? 0 },
    { label: '➜ One-way', value: overview?.oneWayListings ?? 0 },
    { label: 'Expiring docs (30d)', value: overview?.expiringDocuments ?? 0 },
    { label: 'Expired docs', value: overview?.expiredDocuments ?? 0 },
  ];

  return (
    <div className="p-6 bg-slate-50 min-h-screen">
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-slate-900">Seller Dashboard</h1>
        <p className="text-sm text-slate-500 mt-1">Marketplace supply, bookings and payouts for your company.</p>
      </div>

      {error && <div className="mb-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</div>}

      {!seller ? (
        <div className="rounded-xl border border-slate-200 bg-white p-6">
          <h2 className="text-lg font-semibold text-slate-900">No seller profile yet</h2>
          <p className="mt-1 text-sm text-slate-500">
            This workspace is not linked to a marketplace seller. Ask your tenant admin or platform support to
            create one, or complete seller registration.
          </p>
        </div>
      ) : (
        <>
          <div className="rounded-xl border border-slate-200 bg-white p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-lg font-semibold text-slate-900">{seller.displayName}</h2>
                  <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_STYLES[seller.status] || 'bg-slate-100 text-slate-700'}`}>
                    {seller.status.replace(/_/g, ' ')}
                  </span>
                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">
                    {seller.type.replace(/_/g, ' ')}
                  </span>
                </div>
                <p className="mt-1 text-sm text-slate-500">{STATUS_COPY[seller.status] || 'Seller profile.'}</p>
                {seller.statusReason && <p className="mt-1 text-sm text-red-600">{seller.statusReason}</p>}
              </div>
              <div className="text-right text-sm text-slate-500">
                <div>Seller ID</div>
                <div className="font-mono text-xs text-slate-700">{seller.sellerId}</div>
                {seller.rating ? <div className="mt-1">Rating {seller.rating.toFixed(1)} / 5</div> : null}
              </div>
            </div>
          </div>

          <div className="mt-6 grid grid-cols-2 gap-4 md:grid-cols-4">
            {kpis.map((kpi) => (
              <div key={kpi.label} className="rounded-xl border border-slate-200 bg-white p-4">
                <div className="text-xs font-semibold uppercase text-slate-500">{kpi.label}</div>
                <div className="mt-1 text-2xl font-bold text-slate-900">{kpi.value}</div>
              </div>
            ))}
          </div>

          <div className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-3">
            <Link to="/vendor/listings" className="rounded-xl border border-slate-200 bg-white p-5 hover:border-teal-400">
              <div className="text-sm font-semibold text-slate-900">Marketplace listings</div>
              <div className="mt-1 text-xs text-slate-500">Vehicles you offer, across every asset category.</div>
            </Link>
            <Link to="/vendor/bookings" className="rounded-xl border border-slate-200 bg-white p-5 hover:border-teal-400">
              <div className="text-sm font-semibold text-slate-900">Booking inbox</div>
              <div className="mt-1 text-xs text-slate-500">Confirm, hand over and complete marketplace bookings.</div>
            </Link>
            <Link to="/vendor/profile" className="rounded-xl border border-slate-200 bg-white p-5 hover:border-teal-400">
              <div className="text-sm font-semibold text-slate-900">Profile & KYC</div>
              <div className="mt-1 text-xs text-slate-500">Company details, documents and payout method.</div>
            </Link>
          </div>
        </>
      )}
    </div>
  );
}
