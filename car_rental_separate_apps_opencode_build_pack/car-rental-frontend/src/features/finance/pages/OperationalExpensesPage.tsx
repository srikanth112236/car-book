import { useState, useEffect, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Card, CardTitle, CardDescription } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Textarea } from '@/shared/components/ui/Textarea';
import { Badge } from '@/shared/components/ui/Badge';
import { useToast } from '@/shared/components/feedback/Toast';
import { inr, fmtDateTime } from '@/lib/format';
import { useAuthStore } from '@/app/store';
import { useCan } from '@/app/permissions';
import { useBranchStore } from '@/app/branch-store';

const STORAGE_KEY = 'wh-operational-expenses-v4';

export interface ExpenseRecord {
  id: string;
  expenseRef: string;
  title: string;
  category: 'vehicle_servicing' | 'fuel_tolls' | 'fastag' | 'insurance' | 'hub_rent' | 'marketing' | 'vendor';
  vehiclePlate?: string;
  amount: number;
  paymentMode: 'card' | 'upi' | 'netbanking' | 'cash';
  vendorName: string;
  invoiceRef: string;
  status: 'Approved' | 'Pending Audit' | 'Reimbursed';
  date: string;
  notes?: string;
  loggedByStaff?: string;
  branchId?: string;
  city?: string;
}

export function OperationalExpensesPage() {
  const toast = useToast();
  const currentUser = useAuthStore((s) => s.user);
  const can = useCan();
  const isAdmin = can('users.manage') || can('payments.refund') || currentUser?.email?.includes('admin');
  const { activeBranchId, activeBranchName, activeCity } = useBranchStore();

  // Fetch real vehicles from DB for vehicle association
  const { data: vehiclesData } = useQuery({
    queryKey: ['admin', 'vehicles', 'expenses'],
    queryFn: () => api<any>('/vehicles?limit=100'),
  });

  const vehiclesList = useMemo(() => {
    return Array.isArray(vehiclesData) ? vehiclesData : vehiclesData?.data || vehiclesData?.items || [];
  }, [vehiclesData]);

  // Fetch real staff users from DB for staff selection (Admin only)
  const { data: usersData } = useQuery({
    queryKey: ['admin', 'users', 'expenses'],
    queryFn: () => api<any>('/users?limit=100'),
  });

  const staffList = useMemo(() => {
    return Array.isArray(usersData) ? usersData : usersData?.data || usersData?.items || [];
  }, [usersData]);

  const [expenses, setExpenses] = useState<ExpenseRecord[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) return JSON.parse(raw);
    } catch {
      /* fallback */
    }
    return [];
  });

  const [addModalOpen, setAddModalOpen] = useState(false);
  const [viewModal, setViewModal] = useState<ExpenseRecord | null>(null);
  const [editModal, setEditModal] = useState<ExpenseRecord | null>(null);
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [search, setSearch] = useState('');

  // Form state for new expense
  const [newExp, setNewExp] = useState<Partial<ExpenseRecord>>({
    title: '',
    category: 'vehicle_servicing',
    vehiclePlate: '',
    amount: 0,
    paymentMode: 'upi',
    vendorName: '',
    invoiceRef: '',
    notes: '',
    loggedByStaff: currentUser?.name || 'Logged-in Staff Member',
  });

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(expenses));
    } catch {
      /* ignore */
    }
  }, [expenses]);

  const handleRecordExpense = () => {
    if (!newExp.title || !newExp.amount || newExp.amount <= 0) {
      toast('Please enter a valid expense title and amount.', 'danger');
      return;
    }

    const assignedStaff = isAdmin
      ? newExp.loggedByStaff || currentUser?.name || 'Admin User'
      : currentUser?.name || 'Logged-in Staff Member';

    const record: ExpenseRecord = {
      id: `exp-${Date.now()}`,
      expenseRef: `EXP-2026-${Math.floor(100 + Math.random() * 900)}`,
      title: newExp.title || 'Operational Expense',
      category: (newExp.category as any) || 'vehicle_servicing',
      vehiclePlate: newExp.vehiclePlate || undefined,
      amount: Number(newExp.amount),
      paymentMode: (newExp.paymentMode as any) || 'upi',
      vendorName: newExp.vendorName || 'General Vendor',
      invoiceRef: newExp.invoiceRef || `INV-${Date.now()}`,
      status: isAdmin ? 'Approved' : 'Pending Audit',
      date: new Date().toISOString(),
      notes: newExp.notes,
      loggedByStaff: assignedStaff,
      branchId: activeBranchId !== 'all' ? activeBranchId : undefined,
      city: activeCity !== 'All Cities' ? activeCity : undefined,
    };

    setExpenses((prev) => [record, ...prev]);
    toast(`🎉 Operational expense "${record.title}" recorded for ${record.loggedByStaff}!`, 'ok');
    setAddModalOpen(false);
    setNewExp({ title: '', category: 'vehicle_servicing', vehiclePlate: '', amount: 0, paymentMode: 'upi', vendorName: '', invoiceRef: '', notes: '', loggedByStaff: currentUser?.name || '' });
  };

  const handleApproveExpense = (record: ExpenseRecord) => {
    setExpenses((prev) => prev.map((e) => (e.id === record.id ? { ...e, status: 'Approved' } : e)));
    toast(`✓ Expense ${record.expenseRef} approved successfully by Admin!`, 'ok');
  };

  const handleUpdateExpense = () => {
    if (!editModal) return;
    setExpenses((prev) => prev.map((e) => (e.id === editModal.id ? editModal : e)));
    toast(`✓ Operational expense ${editModal.expenseRef} updated!`, 'ok');
    setEditModal(null);
  };

  const handleDeleteExpense = (record: ExpenseRecord) => {
    if (confirm(`Are you sure you want to delete expense ${record.expenseRef}?`)) {
      setExpenses((prev) => prev.filter((e) => e.id !== record.id));
      toast(`🗑️ Expense ${record.expenseRef} deleted.`, 'ok');
    }
  };

  const filteredExpenses = useMemo(() => {
    return expenses.filter((e: any) => {
      if (categoryFilter !== 'all' && e.category !== categoryFilter) return false;
      if (search) {
        const q = search.toLowerCase();
        const matchesSearch =
          e.title.toLowerCase().includes(q) ||
          e.expenseRef.toLowerCase().includes(q) ||
          e.vendorName.toLowerCase().includes(q) ||
          (e.vehiclePlate && e.vehiclePlate.toLowerCase().includes(q));
        if (!matchesSearch) return false;
      }
      if (activeBranchId !== 'all') {
        if (e.branchId) {
          if (e.branchId.toLowerCase() !== activeBranchId.toLowerCase()) return false;
        } else {
          const targetCity = activeCity.toLowerCase();
          const expCity = (e.vehiclePlate || e.notes || '').toLowerCase();
          if (expCity && !expCity.includes(targetCity) && !targetCity.includes(expCity)) return false;
        }
      }
      return true;
    });
  }, [expenses, categoryFilter, search, activeBranchId, activeCity]);

  const categoryTotals = useMemo(() => {
    return {
      servicing: filteredExpenses.filter((e) => e.category === 'vehicle_servicing').reduce((sum, e) => sum + e.amount, 0),
      fuel: filteredExpenses.filter((e) => e.category === 'fuel_tolls' || e.category === 'fastag').reduce((sum, e) => sum + e.amount, 0),
      rent: filteredExpenses.filter((e) => e.category === 'hub_rent').reduce((sum, e) => sum + e.amount, 0),
      insurance: filteredExpenses.filter((e) => e.category === 'insurance').reduce((sum, e) => sum + e.amount, 0),
    };
  }, [filteredExpenses]);

  const totalOutflow = filteredExpenses.reduce((sum, e) => sum + e.amount, 0);

  return (
    <div className="space-y-6 pb-12">
      <PageHeader
        title="🏷️ Operational Expense Manager System"
        description={`Comprehensive expense logging for fleet servicing, FASTag, rent & vendors. [📍 Active Branch: ${activeBranchName}]`}
        actions={
          <div className="flex items-center gap-2">
            <Button onClick={() => setAddModalOpen(true)} className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs">
              ➕ Record New Operational Expense
            </Button>
          </div>
        }
      />

      {/* Top Expense Statistics Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="p-4 bg-rose-50/60 border border-rose-200 text-ink space-y-1">
          <span className="text-[10px] uppercase font-bold text-rose-800">Total Operational Outflow</span>
          <div className="text-2xl font-black text-rose-700">{inr(totalOutflow)}</div>
          <span className="text-[10px] text-slate-500 font-medium block">Logged Expenses: {expenses.length} Records</span>
        </Card>

        <Card className="p-4 bg-white border border-slate-200 space-y-1">
          <span className="text-[10px] uppercase font-bold text-slate-500">Vehicle Servicing & Repairs</span>
          <div className="text-2xl font-black text-amber-700">{inr(categoryTotals.servicing)}</div>
          <span className="text-[10px] text-slate-500 font-medium block">Oil, brakes & maintenance</span>
        </Card>

        <Card className="p-4 bg-white border border-slate-200 space-y-1">
          <span className="text-[10px] uppercase font-bold text-slate-500">Fuel & FASTag Tolls</span>
          <div className="text-2xl font-black text-sky-700">{inr(categoryTotals.fuel)}</div>
          <span className="text-[10px] text-slate-500 font-medium block">Highway tolls & petrol/diesel</span>
        </Card>

        <Card className="p-4 bg-white border border-slate-200 space-y-1">
          <span className="text-[10px] uppercase font-bold text-slate-500">Insurance & Hub Overhead</span>
          <div className="text-2xl font-black text-purple-700">{inr(categoryTotals.rent + categoryTotals.insurance)}</div>
          <span className="text-[10px] text-slate-500 font-medium block">Office rent & commercial policies</span>
        </Card>
      </div>

      {/* Filterable Expense Ledger */}
      <Card className="p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b pb-4">
          <div>
            <CardTitle>🧾 Operational Expense Ledger & Invoices</CardTitle>
            <CardDescription>Filter by category, search vendor invoice, or filter associated vehicle plate</CardDescription>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              placeholder="Search title, vendor, or plate..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="rounded-xl border border-slate-300 px-3 py-1.5 text-xs font-semibold w-full sm:w-64"
            />
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="rounded-xl border border-slate-300 px-3 py-1.5 text-xs font-bold bg-white"
            >
              <option value="all">All Expense Categories</option>
              <option value="vehicle_servicing">Vehicle Servicing</option>
              <option value="fastag">FASTag & Tolls</option>
              <option value="fuel_tolls">Fuel Charges</option>
              <option value="insurance">Commercial Insurance</option>
              <option value="hub_rent">Hub Rent & Utilities</option>
              <option value="marketing">Marketing & Ads</option>
            </select>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="bg-slate-100 text-slate-700 font-bold uppercase tracking-wider border-b">
                <th className="p-3">Expense Ref</th>
                <th className="p-3">Description Title</th>
                <th className="p-3">Category</th>
                <th className="p-3">Vehicle Plate</th>
                <th className="p-3">Vendor Name</th>
                <th className="p-3">Amount</th>
                <th className="p-3">Payment Mode</th>
                <th className="p-3">Claimed By Staff</th>
                <th className="p-3">Status</th>
                <th className="p-3 text-center">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-medium">
              {filteredExpenses.map((e) => (
                <tr key={e.id} className="hover:bg-slate-50 transition">
                  <td className="p-3 font-mono font-bold text-slate-900">{e.expenseRef}</td>
                  <td className="p-3">
                    <div className="font-bold text-slate-900">{e.title}</div>
                    {e.notes && <div className="text-[10px] text-slate-500 italic">{e.notes}</div>}
                  </td>
                  <td className="p-3">
                    <span className="capitalize px-2 py-0.5 rounded-full font-bold text-[10px] bg-slate-100 text-slate-800">
                      {e.category.replace('_', ' ')}
                    </span>
                  </td>
                  <td className="p-3 font-mono text-sky-700 font-bold">{e.vehiclePlate || 'N/A (General Overhead)'}</td>
                  <td className="p-3 font-bold text-slate-800">{e.vendorName}</td>
                  <td className="p-3 font-black text-rose-700 text-sm">{inr(e.amount)}</td>
                  <td className="p-3 uppercase font-mono text-[10px] font-bold text-slate-600">{e.paymentMode}</td>
                  <td className="p-3 font-bold text-slate-700">{e.loggedByStaff || currentUser?.name || 'Staff Member'}</td>
                  <td className="p-3">
                    <Badge tone={e.status === 'Approved' ? 'ok' : 'warn'}>✓ {e.status}</Badge>
                  </td>
                  <td className="p-3 text-center">
                    <div className="flex items-center justify-center gap-1">
                      <button
                        title="View Expense Details"
                        onClick={() => setViewModal(e)}
                        className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-xs"
                      >
                        👁️ View
                      </button>
                      <button
                        title="Edit Expense Details"
                        onClick={() => setEditModal(e)}
                        className="p-1.5 rounded-lg bg-sky-50 hover:bg-sky-100 text-sky-800 font-bold text-xs"
                      >
                        ✏️ Edit
                      </button>
                      {e.status !== 'Approved' && (
                        <button
                          title="Approve Expense Claim"
                          onClick={() => handleApproveExpense(e)}
                          className="p-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs"
                        >
                          ✅ Approve
                        </button>
                      )}
                      <button
                        title="Delete Expense Record"
                        onClick={() => handleDeleteExpense(e)}
                        className="p-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 font-bold text-xs"
                      >
                        🗑️ Delete
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {/* MODAL: Record New Expense */}
      {addModalOpen && (
        <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/80 backdrop-blur-sm p-4 flex items-center justify-center">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 space-y-4 shadow-2xl border border-slate-200 text-slate-900">
            <div className="flex justify-between items-center border-b pb-3">
              <h3 className="text-base font-extrabold text-slate-900">🏷️ Record New Operational Expense</h3>
              <button onClick={() => setAddModalOpen(false)} className="text-slate-400 hover:text-slate-600 font-bold">
                ✕
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div className="space-y-1">
                <label className="font-bold text-slate-700">Expense Title / Description</label>
                <Input
                  type="text"
                  placeholder="e.g. Brake pad replacement & oil filter"
                  value={newExp.title}
                  onChange={(e) => setNewExp({ ...newExp, title: e.target.value })}
                  className="bg-white font-bold"
                />
              </div>

              {/* Logged By Staff Member field with Role Gating */}
              <div className="space-y-1">
                <label className="font-bold text-slate-700 flex justify-between items-center">
                  <span>Claimed / Logged By Staff Member</span>
                  {isAdmin ? (
                    <span className="text-[10px] bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded-full font-bold">Admin Privileges Active</span>
                  ) : (
                    <span className="text-[10px] bg-slate-100 text-slate-600 px-2 py-0.5 rounded-full font-bold">Locked to Logged-in User</span>
                  )}
                </label>
                {isAdmin ? (
                  <select
                    value={newExp.loggedByStaff || currentUser?.name || ''}
                    onChange={(e) => setNewExp({ ...newExp, loggedByStaff: e.target.value })}
                    className="form-input w-full rounded-lg border border-slate-300 p-2 font-bold bg-white"
                  >
                    <option value={currentUser?.name || 'Admin User'}>
                      {currentUser?.name || 'Admin User'} (Current Logged-in Admin)
                    </option>
                    {staffList.map((u: any) => {
                      if (u.name === currentUser?.name) return null;
                      return (
                        <option key={u._id} value={u.name}>
                          {u.name} ({u.role || u.email})
                        </option>
                      );
                    })}
                  </select>
                ) : (
                  <Input
                    type="text"
                    disabled
                    value={`${currentUser?.name || 'Logged-in Staff Member'} (Read-Only)`}
                    className="bg-slate-100 font-bold text-slate-600 cursor-not-allowed"
                  />
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="font-bold text-slate-700">Category</label>
                  <select
                    value={newExp.category}
                    onChange={(e) => setNewExp({ ...newExp, category: e.target.value as any })}
                    className="form-input w-full rounded-lg border border-slate-300 p-2 font-bold bg-white"
                  >
                    <option value="vehicle_servicing">Vehicle Servicing</option>
                    <option value="fastag">FASTag & Tolls</option>
                    <option value="fuel_tolls">Fuel Charges</option>
                    <option value="insurance">Commercial Insurance</option>
                    <option value="hub_rent">Hub Rent & Utilities</option>
                    <option value="marketing">Marketing & Ads</option>
                    <option value="vendor">Vendor Payment</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="font-bold text-slate-700">Amount (₹)</label>
                  <Input
                    type="number"
                    placeholder="e.g. 15000"
                    value={newExp.amount || ''}
                    onChange={(e) => setNewExp({ ...newExp, amount: Number(e.target.value) })}
                    className="bg-white font-bold"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="font-bold text-slate-700">Associated Vehicle (Optional)</label>
                <select
                  value={newExp.vehiclePlate || ''}
                  onChange={(e) => setNewExp({ ...newExp, vehiclePlate: e.target.value })}
                  className="form-input w-full rounded-lg border border-slate-300 p-2 font-semibold bg-white"
                >
                  <option value="">General Overhead / Fleet-Wide Expense</option>
                  {vehiclesList.map((v: any) => {
                    const plate = v.registrationNumber || v.plateNumber || v.vin || `VEH-${v._id?.slice(-4)}`;
                    const label = `${plate} (${v.make || ''} ${v.model || ''})`.trim();
                    return (
                      <option key={v._id || plate} value={label}>
                        {label}
                      </option>
                    );
                  })}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="font-bold text-slate-700">Vendor Name</label>
                  <Input
                    type="text"
                    placeholder="e.g. Mercedes Service Center"
                    value={newExp.vendorName}
                    onChange={(e) => setNewExp({ ...newExp, vendorName: e.target.value })}
                    className="bg-white"
                  />
                </div>

                <div className="space-y-1">
                  <label className="font-bold text-slate-700">Invoice / Bill Ref #</label>
                  <Input
                    type="text"
                    placeholder="e.g. INV-99421"
                    value={newExp.invoiceRef}
                    onChange={(e) => setNewExp({ ...newExp, invoiceRef: e.target.value })}
                    className="bg-white font-mono"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="font-bold text-slate-700">Payment Mode</label>
                <select
                  value={newExp.paymentMode}
                  onChange={(e) => setNewExp({ ...newExp, paymentMode: e.target.value as any })}
                  className="form-input w-full rounded-lg border border-slate-300 p-2 font-bold bg-white"
                >
                  <option value="upi">UPI</option>
                  <option value="card">Company Credit/Debit Card</option>
                  <option value="netbanking">Net Banking / NEFT</option>
                  <option value="cash">Petty Cash</option>
                </select>
              </div>

              <div className="space-y-1">
                <label className="font-bold text-slate-700">Audit Remarks & Notes</label>
                <Textarea
                  rows={2}
                  placeholder="Record servicing details or warranty notes..."
                  value={newExp.notes}
                  onChange={(e) => setNewExp({ ...newExp, notes: e.target.value })}
                  className="bg-white"
                />
              </div>
            </div>

            <div className="flex justify-end gap-3 pt-2">
              <Button variant="secondary" onClick={() => setAddModalOpen(false)} className="font-bold text-xs">
                Cancel
              </Button>
              <Button onClick={handleRecordExpense} className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs">
                ✓ Record Expense Claim
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: View Expense Details */}
      {viewModal && (
        <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/80 backdrop-blur-sm p-4 flex items-center justify-center">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl border border-slate-200 text-slate-900 text-xs">
            <div className="flex justify-between items-center border-b pb-3">
              <div>
                <span className="text-[10px] font-bold text-purple-800 uppercase tracking-wider bg-purple-100 px-2 py-0.5 rounded-full">
                  EXPENSE DETAILS AUDIT
                </span>
                <h3 className="text-base font-extrabold text-slate-900 mt-1">{viewModal.expenseRef}</h3>
              </div>
              <button onClick={() => setViewModal(null)} className="text-slate-400 hover:text-slate-600 font-bold">✕</button>
            </div>

            <div className="space-y-2 border p-3 rounded-xl bg-slate-50">
              <div className="font-bold text-slate-900 text-sm">{viewModal.title}</div>
              <div className="flex justify-between py-1 border-b">
                <span className="text-slate-500">Category:</span>
                <span className="font-bold uppercase">{viewModal.category.replace('_', ' ')}</span>
              </div>
              <div className="flex justify-between py-1 border-b">
                <span className="text-slate-500">Amount:</span>
                <span className="font-black text-rose-700">{inr(viewModal.amount)}</span>
              </div>
              <div className="flex justify-between py-1 border-b">
                <span className="text-slate-500">Claimed By Staff:</span>
                <span className="font-bold">{viewModal.loggedByStaff || 'Staff Member'}</span>
              </div>
              <div className="flex justify-between py-1 border-b">
                <span className="text-slate-500">Vehicle:</span>
                <span className="font-mono">{viewModal.vehiclePlate || 'N/A'}</span>
              </div>
              <div className="flex justify-between py-1 border-b">
                <span className="text-slate-500">Vendor & Invoice:</span>
                <span className="font-bold">{viewModal.vendorName} ({viewModal.invoiceRef})</span>
              </div>
              <div className="flex justify-between py-1 border-b">
                <span className="text-slate-500">Payment Mode:</span>
                <span className="uppercase font-mono">{viewModal.paymentMode}</span>
              </div>
              <div className="flex justify-between py-1">
                <span className="text-slate-500">Status:</span>
                <Badge tone={viewModal.status === 'Approved' ? 'ok' : 'warn'}>{viewModal.status}</Badge>
              </div>
            </div>

            {viewModal.notes && (
              <div className="p-3 bg-white border rounded-xl">
                <span className="font-bold text-slate-500 block text-[10px]">Notes:</span>
                <p className="text-slate-700">{viewModal.notes}</p>
              </div>
            )}

            <div className="flex justify-end pt-2">
              <Button onClick={() => setViewModal(null)} className="bg-slate-900 text-white font-bold text-xs">
                Close
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: Edit Expense */}
      {editModal && (
        <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/80 backdrop-blur-sm p-4 flex items-center justify-center">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 space-y-4 shadow-2xl border border-slate-200 text-slate-900 text-xs">
            <div className="flex justify-between items-center border-b pb-3">
              <h3 className="text-base font-extrabold text-slate-900">✏️ Edit Expense — {editModal.expenseRef}</h3>
              <button onClick={() => setEditModal(null)} className="text-slate-400 hover:text-slate-600 font-bold">✕</button>
            </div>

            <div className="space-y-3">
              <div className="space-y-1">
                <label className="font-bold text-slate-700">Title</label>
                <Input
                  type="text"
                  value={editModal.title}
                  onChange={(e) => setEditModal({ ...editModal, title: e.target.value })}
                  className="bg-white font-bold"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="font-bold text-slate-700">Amount (₹)</label>
                  <Input
                    type="number"
                    value={editModal.amount}
                    onChange={(e) => setEditModal({ ...editModal, amount: Number(e.target.value) })}
                    className="bg-white font-bold"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-bold text-slate-700">Vendor</label>
                  <Input
                    type="text"
                    value={editModal.vendorName}
                    onChange={(e) => setEditModal({ ...editModal, vendorName: e.target.value })}
                    className="bg-white"
                  />
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button variant="secondary" onClick={() => setEditModal(null)} className="font-bold text-xs">
                Cancel
              </Button>
              <Button onClick={handleUpdateExpense} className="bg-sky-600 hover:bg-sky-700 text-white font-bold text-xs">
                Save Changes
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
