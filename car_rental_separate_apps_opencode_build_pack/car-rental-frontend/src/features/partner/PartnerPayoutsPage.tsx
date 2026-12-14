import React, { useEffect, useState } from 'react';
import { api } from '@/lib/api-client';

export const PartnerPayoutsPage: React.FC = () => {
  const [ledger, setLedger] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [bankAccount, setBankAccount] = useState('');
  const [upiId, setUpiId] = useState('');
  const [accountName, setAccountName] = useState('');
  const [ifsc, setIfsc] = useState('');
  const [payoutMethod, setPayoutMethod] = useState<'bank' | 'upi'>('bank');
  const [requesting, setRequesting] = useState(false);
  const [savingBank, setSavingBank] = useState(false);
  const [bankError, setBankError] = useState('');

  // Custom UI Modals
  const [showWithdrawModal, setShowWithdrawModal] = useState(false);
  const [withdrawMode, setWithdrawMode] = useState<'full' | 'partial'>('full');
  const [customAmount, setCustomAmount] = useState('');
  const [modalFeedback, setModalFeedback] = useState<string | null>(null);
  const [showBankModal, setShowBankModal] = useState(false);
  const [bankSavedSuccess, setBankSavedSuccess] = useState(false);

  const fetchLedger = async () => {
    try {
      setLoading(true);
      const res = await api.get('/superadmin/partner-payouts');
      setLedger(res.data);
      if (res.data?.bankAccount) setBankAccount(res.data.bankAccount);
      if (res.data?.upiId) setUpiId(res.data.upiId);
      if (res.data?.accountName) setAccountName(res.data.accountName);
      if (res.data?.ifsc) setIfsc(res.data.ifsc);
      if (res.data?.payoutMethod === 'upi' || res.data?.payoutMethod === 'bank') setPayoutMethod(res.data.payoutMethod);
    } catch (e) {
      // API fallback
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchLedger();
  }, []);

  const availableBalance = ledger?.availableBalance || 0;
  const weeklyEarnings = ledger?.weeklyEarnings || 0;
  const monthlyEarnings = ledger?.monthlyEarnings || 0;
  const payouts = ledger?.payouts || [];

  const handleWithdrawSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const amountToWithdraw = withdrawMode === 'full' ? availableBalance : Number(customAmount);
    if (isNaN(amountToWithdraw) || amountToWithdraw <= 0 || amountToWithdraw > availableBalance) {
      setModalFeedback(`Please enter a valid amount up to ₹${availableBalance.toLocaleString('en-IN')}`);
      return;
    }

    setRequesting(true);
    setModalFeedback(null);
    try {
      const res = await api.post('/superadmin/partner-payouts/withdraw', {
        amount: amountToWithdraw,
      });

      const remaining = res.data?.remainingBalance ?? Math.max(0, availableBalance - amountToWithdraw);
      setModalFeedback(res.data?.message || `✅ Payout request of ₹${amountToWithdraw.toLocaleString('en-IN')} submitted successfully! Status: PENDING SUPERADMIN APPROVAL. Fund hold placed. Remaining wallet balance: ₹${remaining.toLocaleString('en-IN')}`);
      setTimeout(() => {
        setShowWithdrawModal(false);
        setModalFeedback(null);
        fetchLedger();
      }, 2800);
    } catch (err: any) {
      setModalFeedback(err?.response?.data?.message || 'Failed to request payout withdrawal.');
    } finally {
      setRequesting(false);
    }
  };

  const handleSaveBankDetails = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingBank(true);
    setBankError('');
    try {
      const body = payoutMethod === 'bank'
        ? { method: 'bank', bankAccount, ifsc, accountName }
        : { method: 'upi', upiId };
      await api.patch('/superadmin/partner/payout-method', body);
      setBankSavedSuccess(true);
      await fetchLedger();
      setTimeout(() => {
        setBankSavedSuccess(false);
        setShowBankModal(false);
      }, 1800);
    } catch (err: any) {
      setBankError(err?.message || 'Failed to save payout method.');
    } finally {
      setSavingBank(false);
    }
  };

  const pendingHold = ledger?.pendingHold || 0;

  return (
    <div className="p-6 bg-slate-50 min-h-screen space-y-6 text-slate-900">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
          <span>💳</span> Live Commission Payout Ledger & Bank Setup
        </h1>
        <p className="text-sm text-slate-500 mt-1">
          100% real-time database tracking of affiliate monthly commission settlements, direct bank/UPI transfer settings, and on-demand withdrawals.
        </p>
      </div>

      {/* Cycle Rules Banner */}
      <div className="p-4 bg-gradient-to-r from-indigo-50/80 via-white to-indigo-50/50 border border-indigo-200 rounded-2xl text-ink shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4 text-xs">
        <div>
          <div className="font-extrabold text-indigo-800 uppercase tracking-wider">🔄 Monthly Payout Schedule & Cycle Rules</div>
          <div className="text-slate-600 mt-0.5">
            Calculation cycle runs <strong>1st to 30th/31st</strong> of every month. Requests undergo <strong>SuperAdmin multi-stage security approval</strong> before Razorpay Route transfer.
          </div>
        </div>
        <div className="bg-emerald-50 border border-emerald-200 px-3 py-1.5 rounded-lg text-emerald-800 font-mono font-bold self-start md:self-center shadow-xs">
          Auto-Sweep: 1st – 3rd of Month
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        {/* Balance Card */}
        <div className="p-6 bg-white rounded-2xl border border-slate-200 shadow-sm space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase text-slate-500">Available Wallet Balance</span>
            {pendingHold > 0 && (
              <span className="text-[10px] font-bold bg-amber-100 text-amber-900 border border-amber-300 px-2 py-0.5 rounded-full">
                ⏳ ₹{pendingHold.toLocaleString('en-IN')} Pending Hold
              </span>
            )}
          </div>
          <div className="text-3xl font-black text-emerald-600">₹{availableBalance.toLocaleString('en-IN')}</div>
          <div className="grid grid-cols-2 gap-2 pt-1 border-t border-slate-100 text-xs">
            <div>
              <span className="text-slate-400">Weekly Share:</span>
              <div className="font-bold text-indigo-700">₹{weeklyEarnings.toLocaleString('en-IN')}/wk</div>
            </div>
            <div>
              <span className="text-slate-400">Monthly Share:</span>
              <div className="font-bold text-emerald-700">₹{monthlyEarnings.toLocaleString('en-IN')}/mo</div>
            </div>
          </div>
          <button
            onClick={() => { setShowWithdrawModal(true); setWithdrawMode('full'); setCustomAmount(String(availableBalance)); setModalFeedback(null); }}
            disabled={loading || availableBalance <= 0}
            className="w-full py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold shadow transition-all disabled:opacity-50 mt-2"
          >
            Request Payout Withdrawal 💸
          </button>
        </div>

        {/* Bank Details Card */}
        <div className="p-6 bg-white rounded-2xl border border-slate-200 shadow-sm space-y-3 col-span-2 flex flex-col justify-between">
          <div className="space-y-3">
            <div className="flex justify-between items-center">
              <h3 className="text-base font-extrabold text-slate-900">Direct Bank Payout Settings</h3>
              <span className="text-xs font-bold font-mono text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 rounded-full">
                KYC: {ledger?.kycStatus || 'pending'}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-4 text-xs">
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl">
                <label className="block text-slate-400 font-medium text-[11px] uppercase">Default Bank Account</label>
                <div className="font-bold text-slate-900 mt-0.5">{bankAccount}</div>
              </div>
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl">
                <label className="block text-slate-400 font-medium text-[11px] uppercase">VPA / UPI ID</label>
                <div className="font-bold text-slate-900 mt-0.5">{upiId}</div>
              </div>
            </div>
          </div>
          <div className="text-right pt-2 border-t border-slate-100">
            <button
              onClick={() => setShowBankModal(true)}
              className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-xl text-xs font-bold transition-all border border-slate-300 shadow-sm"
            >
              Update Bank / UPI Account ⚙️
            </button>
          </div>
        </div>
      </div>

      {/* Real-Time Payout History Ledger */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="p-4 border-b border-slate-100 font-bold text-slate-900 text-sm flex justify-between items-center">
          <span>Settlement Ledger & Real-time Payout History</span>
          <span className="text-xs text-slate-500">SuperAdmin Approved • Razorpay Route</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm text-slate-600">
            <thead className="bg-slate-50 text-xs font-semibold uppercase text-slate-500 border-b border-slate-200">
              <tr>
                <th className="p-3.5">Payout ID</th>
                <th className="p-3.5">Settlement Date</th>
                <th className="p-3.5">Amount</th>
                <th className="p-3.5">Transfer Channel</th>
                <th className="p-3.5">Razorpay Reference ID</th>
                <th className="p-3.5 text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr><td colSpan={6} className="p-8 text-center text-slate-400">Loading payout settlement history...</td></tr>
              ) : payouts.length === 0 ? (
                <tr><td colSpan={6} className="p-8 text-center text-slate-400">No payout settlements recorded yet.</td></tr>
              ) : (
                payouts.map((p: any) => (
                  <tr key={p.id} className="hover:bg-slate-50 transition-colors">
                    <td className="p-3.5 font-mono font-bold text-slate-900">{p.id}</td>
                    <td className="p-3.5 text-slate-600">{p.date}</td>
                    <td className="p-3.5 font-bold text-emerald-700">₹{p.amount?.toLocaleString('en-IN')}</td>
                    <td className="p-3.5 text-slate-700 text-xs font-medium">{p.method}</td>
                    <td className="p-3.5 font-mono text-xs text-slate-500">{p.reference}</td>
                    <td className="p-3.5 text-right">
                      {p.status === 'PENDING APPROVAL' || p.rawStatus === 'pending' ? (
                        <span className="px-2.5 py-1 bg-amber-100 text-amber-900 text-xs font-extrabold rounded-full border border-amber-300">
                          ⏳ PENDING APPROVAL
                        </span>
                      ) : p.status === 'REJECTED' || p.rawStatus === 'rejected' ? (
                        <span className="px-2.5 py-1 bg-rose-100 text-rose-800 text-xs font-extrabold rounded-full border border-rose-300">
                          ❌ DECLINED
                        </span>
                      ) : (
                        <span className="px-2.5 py-1 bg-emerald-100 text-emerald-800 text-xs font-bold rounded-full border border-emerald-200">
                          ✓ PAID
                        </span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Modal 1: Custom Payout Withdrawal Modal (Full vs Partial) */}
      {showWithdrawModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-md w-full p-6 space-y-4 text-slate-900">
            <div className="flex justify-between items-center border-b border-slate-100 pb-3">
              <div>
                <h2 className="text-base font-extrabold">Request Payout Withdrawal</h2>
                <p className="text-xs text-slate-500">Choose full payout or partial withdrawal amount</p>
              </div>
              <button onClick={() => setShowWithdrawModal(false)} className="text-slate-400 hover:text-slate-600 text-xl font-bold">×</button>
            </div>

            {modalFeedback && (
              <div className={`p-3 rounded-xl text-xs font-medium border ${modalFeedback.startsWith('✅') ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-rose-50 border-rose-200 text-rose-800'}`}>
                {modalFeedback}
              </div>
            )}

            <form onSubmit={handleWithdrawSubmit} className="space-y-4">
              <div className="bg-slate-50 p-3 rounded-xl border border-slate-200 text-xs flex justify-between items-center">
                <span>Available Balance:</span>
                <span className="font-extrabold text-emerald-600 text-sm">₹{availableBalance.toLocaleString('en-IN')}</span>
              </div>

              <div className="space-y-2">
                <label className="block text-xs font-bold text-slate-700">Withdrawal Amount Preference</label>
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => { setWithdrawMode('full'); setCustomAmount(String(availableBalance)); }}
                    className={`p-3 rounded-xl border font-bold text-center transition ${withdrawMode === 'full' ? 'bg-emerald-50 border-emerald-500 text-emerald-800 shadow-sm' : 'bg-white border-slate-200 text-slate-600'}`}
                  >
                    Full Payout (₹{availableBalance.toLocaleString('en-IN')})
                  </button>
                  <button
                    type="button"
                    onClick={() => setWithdrawMode('partial')}
                    className={`p-3 rounded-xl border font-bold text-center transition ${withdrawMode === 'partial' ? 'bg-emerald-50 border-emerald-500 text-emerald-800 shadow-sm' : 'bg-white border-slate-200 text-slate-600'}`}
                  >
                    Custom Partial Amount
                  </button>
                </div>
              </div>

              {withdrawMode === 'partial' && (
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Enter Custom Withdrawal Amount (₹)</label>
                  <input
                    type="number"
                    required
                    max={availableBalance}
                    placeholder={`e.g. 500 (Max ₹${availableBalance})`}
                    value={customAmount}
                    onChange={(e) => setCustomAmount(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                  />
                  <p className="text-[11px] text-slate-400 mt-1">Remaining balance will stay safely in your partner wallet for auto-transfer on the 1st–3rd.</p>
                </div>
              )}

              <div className="flex justify-end gap-3 pt-2 border-t border-slate-100">
                <button type="button" onClick={() => setShowWithdrawModal(false)} className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-xl">
                  Cancel
                </button>
                <button type="submit" disabled={requesting} className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl shadow transition disabled:opacity-50">
                  {requesting ? 'Processing Payout...' : 'Submit Withdrawal ✓'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal 2: Save Bank / UPI Details Modal */}
      {showBankModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-md w-full p-6 space-y-4 text-slate-900">
            <div className="flex justify-between items-center border-b border-slate-100 pb-3">
              <h2 className="text-base font-extrabold">Update Bank & UPI Account</h2>
              <button onClick={() => setShowBankModal(false)} className="text-slate-400 hover:text-slate-600 text-xl font-bold">×</button>
            </div>

            {bankSavedSuccess ? (
              <div className="p-4 bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-xl text-center space-y-2 text-xs">
                <div className="text-2xl">✓</div>
                <div className="font-bold">Bank Account Details Updated!</div>
                <div className="text-[11px] text-emerald-700">Future automated payouts will be routed to your updated bank/UPI.</div>
              </div>
            ) : (
              <form onSubmit={handleSaveBankDetails} className="space-y-4 text-xs">
                {bankError && <div className="rounded-lg border border-rose-200 bg-rose-50 p-2 text-rose-700">{bankError}</div>}
                <div className="flex gap-2">
                  {(['bank', 'upi'] as const).map((method) => (
                    <button
                      key={method}
                      type="button"
                      onClick={() => setPayoutMethod(method)}
                      className={`flex-1 rounded-xl border px-3 py-2 font-bold uppercase ${payoutMethod === method ? 'border-blue-500 bg-blue-50 text-blue-800' : 'border-slate-200 bg-white text-slate-600'}`}
                    >
                      {method}
                    </button>
                  ))}
                </div>
                {payoutMethod === 'bank' ? (
                  <>
                    <div>
                      <label className="block text-slate-700 font-bold mb-1">Account Holder Name</label>
                      <input
                        type="text"
                        value={accountName}
                        onChange={(e) => setAccountName(e.target.value)}
                        placeholder="e.g. Amit Patel"
                        className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-slate-700 font-bold mb-1">Bank Account Number</label>
                      <input
                        type="text"
                        required
                        value={bankAccount}
                        onChange={(e) => setBankAccount(e.target.value)}
                        placeholder="e.g. 123456789012"
                        className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-slate-700 font-bold mb-1">IFSC Code</label>
                      <input
                        type="text"
                        required
                        value={ifsc}
                        onChange={(e) => setIfsc(e.target.value.toUpperCase())}
                        placeholder="e.g. HDFC0001234"
                        className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm font-mono focus:ring-2 focus:ring-blue-500 focus:outline-none"
                      />
                    </div>
                  </>
                ) : (
                  <div>
                    <label className="block text-slate-700 font-bold mb-1">VPA / UPI ID</label>
                    <input
                      type="text"
                      required
                      value={upiId}
                      onChange={(e) => setUpiId(e.target.value)}
                      placeholder="e.g. partner@upi"
                      className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none"
                    />
                  </div>
                )}
                <div className="flex justify-end gap-3 pt-2 border-t border-slate-100">
                  <button type="button" onClick={() => setShowBankModal(false)} className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl">
                    Cancel
                  </button>
                  <button type="submit" disabled={savingBank} className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-xl shadow transition disabled:opacity-50">
                    {savingBank ? 'Saving...' : 'Save Account Details ✓'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
