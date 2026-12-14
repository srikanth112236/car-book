import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, apiUrl, readSession } from '@/lib/api-client';

const money = (value: unknown) => `₹${Number(value || 0).toLocaleString('en-IN')}`;
const date = (value?: string | Date | null) => (value ? new Date(value).toLocaleString() : '—');

export const PartnerStatementPage: React.FC = () => {
  const [statement, setStatement] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);

  const [kycDocumentRef, setKycDocumentRef] = useState('');
  const [kycFile, setKycFile] = useState<File | null>(null);
  const [payoutMethod, setPayoutMethod] = useState<'bank' | 'upi'>('bank');
  const [bankAccount, setBankAccount] = useState('');
  const [ifsc, setIfsc] = useState('');
  const [accountName, setAccountName] = useState('');
  const [upiId, setUpiId] = useState('');

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.get('/superadmin/partner-statement');
      setStatement(res.data);
      setKycDocumentRef(res.data?.partner?.kycDocumentRef || '');
      setPayoutMethod((res.data?.partner?.payoutMethod as 'bank' | 'upi') || 'bank');
      setBankAccount(res.data?.partner?.payoutBankAccount || '');
      setUpiId(res.data?.partner?.payoutUpiId || '');
      setAccountName(res.data?.partner?.payoutAccountName || '');
      setIfsc(res.data?.partner?.payoutIfsc || '');
    } catch (err: any) {
      setError(err?.message || 'Could not load partner statement.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void load(); }, []);

  const submitKyc = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!kycFile && !kycDocumentRef.trim()) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      if (kycFile) {
        const token = readSession()?.accessToken;
        const csrf = document.cookie
          .split(';')
          .map((part) => part.trim())
          .find((part) => part.startsWith('wh_csrf='))
          ?.split('=')
          .slice(1)
          .join('=') || '';
        const form = new FormData();
        form.append('file', kycFile);
        const response = await fetch(`${apiUrl}/superadmin/partner/kyc-upload`, {
          method: 'POST',
          credentials: 'include',
          headers: {
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
            ...(csrf ? { 'x-csrf-token': decodeURIComponent(csrf) } : {}),
          },
          body: form,
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(payload?.message || 'KYC upload failed');
        setNotice(payload?.message || 'KYC document uploaded for verification.');
      } else {
        const res = await api<any>('/superadmin/partner/kyc', {
          method: 'PATCH',
          body: { kycDocumentRef: kycDocumentRef.trim() },
        });
        setNotice(res?.message || 'KYC submitted for verification.');
      }
      setKycFile(null);
      await load();
    } catch (err: any) {
      setError(err?.message || 'Could not submit KYC.');
    } finally {
      setSaving(false);
    }
  };

  const savePayoutMethod = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const body = payoutMethod === 'bank'
        ? { method: 'bank', bankAccount, ifsc, accountName }
        : { method: 'upi', upiId };
      const res = await api<any>('/superadmin/partner/payout-method', { method: 'PATCH', body });
      setNotice(res?.message || 'Payout method updated.');
      await load();
    } catch (err: any) {
      setError(err?.message || 'Could not update payout method.');
    } finally {
      setSaving(false);
    }
  };

  const partner = statement?.partner || {};
  const summary = statement?.summary || {};
  const referralLines = statement?.referralLines || [];
  const payouts = statement?.payouts || [];
  const clawbacks = statement?.clawbacks || [];

  return (
    <div className="p-6 bg-slate-50 min-h-screen space-y-6 text-slate-900">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Partner Statement & Compliance</h1>
          <p className="text-sm text-slate-500 mt-1">
            Exactly what you earn, why each referral is eligible, how payouts are settled and any clawbacks.
          </p>
        </div>
        <div className="flex gap-2">
          <button onClick={() => void load()} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100">
            Refresh statement
          </button>
          <Link to="/partner/payouts" className="rounded-lg bg-emerald-600 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-700">
            Payout ledger
          </Link>
        </div>
      </div>

      {error && <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs font-semibold text-red-700">{error}</div>}
      {notice && <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-semibold text-emerald-700">{notice}</div>}

      {loading ? (
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-xs text-slate-400">Loading partner statement...</div>
      ) : (
        <>
          <div className="grid gap-4 md:grid-cols-4">
            {[
              ['Monthly commission', money(summary.monthlyCommissionINR)],
              ['Lifetime paid', money(summary.lifetimePaidINR)],
              ['Pending payout', money(summary.pendingPayoutINR)],
              ['Clawback total', money(summary.clawbackTotalINR)],
            ].map(([label, value]) => (
              <div key={String(label)} className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">{label}</div>
                <div className="mt-1 text-2xl font-black text-slate-900">{value}</div>
              </div>
            ))}
          </div>

          <div className="grid gap-4 xl:grid-cols-2">
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-base font-bold">Partner account</h2>
                  <p className="text-xs text-slate-500">{partner.name} · {partner.email}</p>
                </div>
                <span className="rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-[11px] font-bold uppercase text-indigo-700">{partner.tier || 'bronze'}</span>
              </div>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="rounded-lg border border-slate-200 p-2"><span className="text-slate-400">Promo code</span><div className="font-mono font-bold">{partner.promoCode || '—'}</div></div>
                <div className="rounded-lg border border-slate-200 p-2"><span className="text-slate-400">Commission rule</span><div className="font-bold">{partner.commissionType === 'percentage' ? `${partner.commissionValue}% recurring` : `₹${partner.commissionValue} flat`}</div></div>
                <div className="rounded-lg border border-slate-200 p-2"><span className="text-slate-400">KYC status</span><div className="font-bold capitalize">{partner.kycStatus || 'pending'}</div></div>
                <div className="rounded-lg border border-slate-200 p-2"><span className="text-slate-400">Clawback window</span><div className="font-bold">{partner.clawbackDays ?? 0} days</div></div>
                <div className="rounded-lg border border-slate-200 p-2"><span className="text-slate-400">Active referrals</span><div className="font-bold">{summary.activeReferrals ?? 0} / {summary.totalReferrals ?? 0}</div></div>
                <div className="rounded-lg border border-slate-200 p-2"><span className="text-slate-400">Available balance</span><div className="font-bold text-emerald-700">{money(summary.availableBalanceINR)}</div></div>
              </div>
              <p className="text-[11px] text-slate-500">{statement?.rules?.note}</p>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
              <h2 className="text-base font-bold">KYC verification</h2>
              <form onSubmit={submitKyc} className="space-y-2 text-xs">
                <label className="block font-bold text-slate-700">Upload KYC document (PDF, JPG, PNG or WebP)</label>
                <input
                  type="file"
                  accept=".pdf,.jpg,.jpeg,.png,.webp"
                  onChange={(e) => setKycFile(e.target.files?.[0] || null)}
                  className="w-full rounded-lg border border-slate-300 p-2 text-xs"
                />
                <label className="block font-bold text-slate-700">Or enter a secure document reference</label>
                <input
                  value={kycDocumentRef}
                  onChange={(e) => setKycDocumentRef(e.target.value)}
                  placeholder="e.g. PAN, GSTIN or secure document reference"
                  className="w-full rounded-lg border border-slate-300 p-2 text-xs"
                />
                <button disabled={saving || (!kycFile && !kycDocumentRef.trim())} className="rounded-lg bg-blue-600 px-3 py-2 text-xs font-bold text-white disabled:opacity-50">
                  {saving ? 'Submitting...' : kycFile ? 'Upload KYC document' : 'Submit KYC reference'}
                </button>
                <p className="text-[11px] text-slate-400">
                  Submitted {date(partner.kycSubmittedAt)} · Verified {date(partner.kycVerifiedAt)}
                </p>
              </form>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-3">
            <h2 className="text-base font-bold">Payout method</h2>
            <form onSubmit={savePayoutMethod} className="space-y-3 text-xs">
              <div className="flex gap-2">
                {(['bank', 'upi'] as const).map((method) => (
                  <button
                    key={method}
                    type="button"
                    onClick={() => setPayoutMethod(method)}
                    className={`rounded-lg border px-3 py-2 font-bold uppercase ${payoutMethod === method ? 'border-emerald-500 bg-emerald-50 text-emerald-800' : 'border-slate-200 bg-white text-slate-600'}`}
                  >
                    {method}
                  </button>
                ))}
              </div>
              {payoutMethod === 'bank' ? (
                <div className="grid gap-2 md:grid-cols-4">
                  <input value={accountName} onChange={(e) => setAccountName(e.target.value)} placeholder="Account holder name" className="rounded-lg border border-slate-300 p-2 text-xs" />
                  <input value={bankAccount} onChange={(e) => setBankAccount(e.target.value)} placeholder="Bank account number" className="rounded-lg border border-slate-300 p-2 text-xs" />
                  <input value={ifsc} onChange={(e) => setIfsc(e.target.value.toUpperCase())} placeholder="IFSC" className="rounded-lg border border-slate-300 p-2 text-xs font-mono" />
                  <button disabled={saving} className="rounded-lg bg-emerald-600 px-3 py-2 text-xs font-bold text-white disabled:opacity-50">Save bank method</button>
                </div>
              ) : (
                <div className="grid gap-2 md:grid-cols-3">
                  <input value={upiId} onChange={(e) => setUpiId(e.target.value)} placeholder="partner@upi" className="rounded-lg border border-slate-300 p-2 text-xs md:col-span-2" />
                  <button disabled={saving} className="rounded-lg bg-emerald-600 px-3 py-2 text-xs font-bold text-white disabled:opacity-50">Save UPI method</button>
                </div>
              )}
              <p className="text-[11px] text-slate-500">
                Current method: {partner.payoutMethod || 'not set'} · {partner.payoutDetails || 'no details on file'}
              </p>
            </form>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
            <div className="border-b border-slate-100 p-4">
              <h2 className="text-base font-bold">Referral commission statement</h2>
              <p className="text-xs text-slate-500">Every line shows the plan, eligibility, commission basis and reason.</p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-[10px] uppercase text-slate-500">
                  <tr>
                    <th className="p-3">Tenant</th>
                    <th className="p-3">Plan</th>
                    <th className="p-3">Status</th>
                    <th className="p-3">Commission basis</th>
                    <th className="p-3">Commission</th>
                    <th className="p-3">Why</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {referralLines.map((line: any) => (
                    <tr key={`${line.tenantId}-${line.companyId}`}>
                      <td className="p-3">
                        <div className="font-bold text-slate-900">{line.tenantName}</div>
                        <div className="font-mono text-[11px] text-slate-500">{line.companyId}</div>
                      </td>
                      <td className="p-3">
                        <div className="font-semibold">{line.planName}</div>
                        <div className="text-slate-500">{money(line.planPriceINR)}/mo</div>
                      </td>
                      <td className="p-3">
                        <span className={`rounded-full border px-2 py-1 text-[10px] font-bold ${line.eligible ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : 'border-amber-200 bg-amber-50 text-amber-700'}`}>
                          {line.subscriptionStatus || 'unknown'}
                        </span>
                      </td>
                      <td className="p-3 text-slate-600">{line.commissionBasis}</td>
                      <td className={`p-3 font-bold ${line.eligible ? 'text-emerald-700' : 'text-slate-400'}`}>{money(line.commissionINR)}/mo</td>
                      <td className="p-3 text-slate-500">{line.reason}</td>
                    </tr>
                  ))}
                  {referralLines.length === 0 && <tr><td colSpan={6} className="p-6 text-center text-slate-400">No referred tenants yet.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>

          <div className="grid gap-4 xl:grid-cols-2">
            <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
              <div className="border-b border-slate-100 p-4"><h2 className="text-base font-bold">Payout drill-down</h2></div>
              <div className="max-h-80 overflow-y-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-[10px] uppercase text-slate-500"><tr><th className="p-3">Payout</th><th className="p-3">Amount</th><th className="p-3">Status</th><th className="p-3">Reference</th></tr></thead>
                  <tbody className="divide-y divide-slate-100">
                    {payouts.map((payout: any) => (
                      <tr key={payout.id}>
                        <td className="p-3"><div className="font-mono font-bold">{payout.id}</div><div className="text-slate-500">{payout.date}</div></td>
                        <td className="p-3 font-bold">{money(payout.amount)}</td>
                        <td className="p-3">{payout.status}</td>
                        <td className="p-3 font-mono text-[10px] text-slate-500">{payout.reference}</td>
                      </tr>
                    ))}
                    {payouts.length === 0 && <tr><td colSpan={4} className="p-6 text-center text-slate-400">No payouts yet.</td></tr>}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
              <div className="border-b border-slate-100 p-4"><h2 className="text-base font-bold">Clawback statement</h2></div>
              <div className="max-h-80 overflow-y-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-[10px] uppercase text-slate-500"><tr><th className="p-3">Date</th><th className="p-3">Amount</th><th className="p-3">Reason</th></tr></thead>
                  <tbody className="divide-y divide-slate-100">
                    {clawbacks.map((row: any, index: number) => (
                      <tr key={index}>
                        <td className="p-3">{date(row.recordedAt)}</td>
                        <td className="p-3 font-bold text-rose-700">{money(row.amount)}</td>
                        <td className="p-3 text-slate-600">{row.reason}</td>
                      </tr>
                    ))}
                    {clawbacks.length === 0 && <tr><td colSpan={3} className="p-6 text-center text-slate-400">No clawbacks recorded.</td></tr>}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
