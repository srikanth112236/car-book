import { Link } from 'react-router-dom';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Card, CardTitle, CardDescription } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { useBranchStore } from '@/app/branch-store';

export function AdminFinancePage() {
  const { activeBranchName } = useBranchStore();

  return (
    <div className="space-y-6 pb-12">
      <PageHeader
        title="🏦 Antigravity Finance & Revenue Operations Hub"
        description={`Unified financial command center — Active Hub: ${activeBranchName}`}
        actions={
          <span className="px-3 py-1 bg-amber-100 text-amber-900 border border-amber-300 font-extrabold text-xs rounded-full">
            📍 Hub: {activeBranchName}
          </span>
        }
      />

      {/* Grid of 4 Main Sub-Modules */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* Module 1: Revenue Collections */}
        <Card className="p-6 space-y-4 hover:border-emerald-500 transition-all border-l-4 border-l-emerald-500 shadow-md">
          <div className="flex items-start justify-between">
            <div className="flex items-center gap-3">
              <span className="text-3xl p-3 bg-emerald-100 rounded-2xl">💳</span>
              <div>
                <CardTitle className="text-lg font-extrabold text-slate-900">Revenue Collections & Streams</CardTitle>
                <CardDescription>Comprehensive revenue ledger & segregated income streams</CardDescription>
              </div>
            </div>
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            Monitor total gross revenue, CaaS subscription MRR, security deposit escrow holds, and penalty yields. Analyze payment gateway channel performance across UPI, cards, and netbanking.
          </p>
          <div className="pt-2">
            <Link to="/admin/finance/revenue">
              <Button className="w-full bg-emerald-700 hover:bg-emerald-800 text-white font-bold text-xs">
                Open Revenue Collections Module →
              </Button>
            </Link>
          </div>
        </Card>

        {/* Module 2: Driver & Staff Payroll */}
        <Card className="p-6 space-y-4 hover:border-sky-500 transition-all border-l-4 border-l-sky-500 shadow-md">
          <div className="flex items-start justify-between">
            <div className="flex items-center gap-3">
              <span className="text-3xl p-3 bg-sky-100 rounded-2xl">👨‍✈️</span>
              <div>
                <CardTitle className="text-lg font-extrabold text-slate-900">Driver & Staff Payroll System</CardTitle>
                <CardDescription>Staff roster, monthly salary setup & component editor</CardDescription>
              </div>
            </div>
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            Configure employee salary structure once and update monthly earnings (Base, HRA, Chauffeur Allowance, Overtime, Bonuses) and deductions (PF, ESI, Loan advances). Issue digital payslips.
          </p>
          <div className="pt-2">
            <Link to="/admin/finance/payroll">
              <Button className="w-full bg-sky-700 hover:bg-sky-800 text-white font-bold text-xs">
                Open Driver & Staff Payroll Module →
              </Button>
            </Link>
          </div>
        </Card>

        {/* Module 3: Operational Expense Manager */}
        <Card className="p-6 space-y-4 hover:border-purple-500 transition-all border-l-4 border-l-purple-500 shadow-md">
          <div className="flex items-start justify-between">
            <div className="flex items-center gap-3">
              <span className="text-3xl p-3 bg-purple-100 rounded-2xl">🏷️</span>
              <div>
                <CardTitle className="text-lg font-extrabold text-slate-900">Operational Expense Manager</CardTitle>
                <CardDescription>Fleet maintenance, fuel, FASTag, insurance & hub overhead</CardDescription>
              </div>
            </div>
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            Record and audit operational expenses. Link vehicle servicing bills, FASTag recharges, commercial insurance premiums, hub office rent, and vendor invoices with approval tracking.
          </p>
          <div className="pt-2">
            <Link to="/admin/finance/expenses">
              <Button className="w-full bg-purple-700 hover:bg-purple-800 text-white font-bold text-xs">
                Open Operational Expense Manager →
              </Button>
            </Link>
          </div>
        </Card>

        {/* Module 4: Payment Reminders Engine */}
        <Card className="p-6 space-y-4 hover:border-amber-500 transition-all border-l-4 border-l-amber-500 shadow-md">
          <div className="flex items-start justify-between">
            <div className="flex items-center gap-3">
              <span className="text-3xl p-3 bg-amber-100 rounded-2xl">📱</span>
              <div>
                <CardTitle className="text-lg font-extrabold text-slate-900">Payment Reminders Engine</CardTitle>
                <CardDescription>Automated & manual SMS/WhatsApp/Email reminder engine</CardDescription>
              </div>
            </div>
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            Track overdue booking balances, pending CaaS plan renewals, and security deposit top-ups. Dispatch batch payment link notifications directly to customer devices.
          </p>
          <div className="pt-2">
            <Link to="/admin/finance/reminders">
              <Button className="w-full bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs">
                Open Payment Reminders Engine →
              </Button>
            </Link>
          </div>
        </Card>
      </div>
    </div>
  );
}
