import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api, apiUrl, readSession } from '@/lib/api-client';
import { useCan } from '@/app/permissions';
import { useBranchStore } from '@/app/branch-store';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Card, CardTitle, CardDescription } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { useToast } from '@/shared/components/feedback/Toast';
import { AccessDenied } from '@/shared/components/feedback/AccessDenied';
import {
  Download,
  Database,
  FileSpreadsheet,
  FileCode,
  Calendar,
  CheckCircle2,
  Loader2,
  ShieldCheck,
  Layers,
  Car,
  Users,
  CreditCard,
  UserCheck,
  FileText,
  Clock,
  Sparkles,
  HardDriveDownload,
} from 'lucide-react';

interface ExportSummary {
  totalBookings: number;
  totalCustomers: number;
  totalLeads: number;
  totalFleet: number;
  totalDrivers: number;
  totalPayments: number;
  totalQuotes: number;
  companyId: string;
}

type ExportFormat = 'xlsx' | 'json';
type PresetRange = 'weekly' | 'monthly' | 'quarterly' | '6months' | 'yearly' | 'all' | 'custom';

export function DataExportPage() {
  const can = useCan();
  const toast = useToast();

  const [format, setFormat] = useState<ExportFormat>('xlsx');
  const [preset, setPreset] = useState<PresetRange>('all');
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');
  const [isDownloading, setIsDownloading] = useState(false);
  const { activeBranchId } = useBranchStore();

  // Fetch current database counts (scoped to selected branch)
  const { data: summaryData, isLoading: isSummaryLoading } = useQuery({
    queryKey: ['settings-export-summary', activeBranchId],
    queryFn: async () => {
      const branchQuery = activeBranchId !== 'all' ? `?branchId=${activeBranchId}` : '';
      const res = await api.get<any>(`/settings/export/summary${branchQuery}`);
      const raw = res.data;
      return raw?.data || raw;
    },
    staleTime: 60 * 1000,
  });

  if (!can('settings.manage') && !can('reports.export')) {
    return <AccessDenied permission="settings.manage" />;
  }

  const handleDownload = async () => {
    if (preset === 'custom') {
      if (!startDate || !endDate) {
        toast('Please specify both Start Date and End Date for custom range', 'danger');
        return;
      }
      if (new Date(startDate) > new Date(endDate)) {
        toast('Start Date cannot be later than End Date', 'danger');
        return;
      }
    }

    setIsDownloading(true);
    toast('Queuing a signed server-side export...', 'info');

    try {
      const session = readSession('staff');
      const token = session.accessToken;
      const params = new URLSearchParams();
      params.set('format', format);
      params.set('range', preset);
      if (activeBranchId && activeBranchId !== 'all') params.set('branchId', activeBranchId);
      if (preset === 'custom') {
        params.set('from', startDate);
        params.set('to', endDate);
      }
      const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
      const createRes = await fetch(`${apiUrl}/settings/export/jobs?${params.toString()}`, {
        method: 'POST',
        headers,
      });
      const created = await createRes.json().catch(() => ({}));
      if (!createRes.ok) throw new Error(created?.message || 'Could not create export job');
      const jobId = created?._id || created?.data?._id;
      if (!jobId) throw new Error('Export job id missing');

      let job: any = null;
      for (let attempt = 0; attempt < 45; attempt += 1) {
        const statusRes = await fetch(`${apiUrl}/settings/export/jobs/${jobId}`, { headers });
        const statusBody = await statusRes.json().catch(() => ({}));
        if (!statusRes.ok) throw new Error(statusBody?.message || 'Could not read export job');
        job = statusBody?.data || statusBody;
        if (job?.status === 'Completed') break;
        if (job?.status === 'Failed') throw new Error(job?.error || 'Export job failed');
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
      if (job?.status !== 'Completed') throw new Error('Export job is still running; check the export jobs list');

      const downloadRes = await fetch(`${apiUrl}/settings/export/jobs/${jobId}/download`, { headers });
      const downloadBody = await downloadRes.json().catch(() => ({}));
      if (!downloadRes.ok) throw new Error(downloadBody?.message || 'Could not sign export download');
      const manifest = downloadBody?.data || downloadBody;
      const verifyRes = await fetch(`${apiUrl}/settings/export/jobs/${jobId}/verify`, { headers });
      const verifyBody = await verifyRes.json().catch(() => ({}));
      if (!verifyRes.ok || !(verifyBody?.data || verifyBody)?.ok) throw new Error('Export signature verification failed');
      const absolute = /^https?:\/\//i.test(manifest.downloadUrl)
        ? manifest.downloadUrl
        : new URL(manifest.downloadUrl, new URL(apiUrl).origin).toString();
      const a = document.createElement('a');
      a.href = absolute;
      a.download = manifest.fileName || `Company_Backup.${format === 'xlsx' ? 'xlsx' : 'json'}`;
      a.target = '_blank';
      a.rel = 'noreferrer';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      toast('Signed export verified and downloaded', 'ok');
    } catch (err: any) {
      toast(err.message || 'Failed to create signed export', 'danger');
    } finally {
      setIsDownloading(false);
    }
  };
  const rawSummary = (summaryData as any)?.data || summaryData;
  const counts = rawSummary?.counts || {};
  const totalBookings = Number(rawSummary?.totalBookings ?? counts.bookings ?? 0);
  const totalCustomers = Number(rawSummary?.totalCustomers ?? counts.customers ?? 0);
  const totalLeads = Number(rawSummary?.totalLeads ?? counts.leads ?? 0);
  const totalFleet = Number(rawSummary?.totalFleet ?? counts.vehicles ?? 0);
  const totalDrivers = Number(rawSummary?.totalDrivers ?? counts.drivers ?? 0);
  const totalPayments = Number(rawSummary?.totalPayments ?? counts.payments ?? 0);
  const totalQuotes = Number(rawSummary?.totalQuotes ?? counts.quotes ?? 0);
  const totalRecords = Number(
    rawSummary?.totalRecords ??
    (totalBookings + totalCustomers + totalLeads + totalFleet + totalDrivers + totalPayments + totalQuotes)
  );

  return (
    <div className="space-y-6 pb-12">
      <PageHeader
        title="Export Company Database Backup"
        description="Generate an offline snapshot of your complete company operations, customers, fleet, bookings, and financial ledgers."
      />

      {/* Summary Stat Grid */}
      <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-8 gap-3">
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-3 shadow-sm flex flex-col justify-between">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Total Records</span>
            <Database className="w-4 h-4 text-emerald-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-100">
            {isSummaryLoading ? '...' : totalRecords.toLocaleString()}
          </div>
          <div className="text-[10px] text-emerald-400 mt-1 flex items-center gap-1">
            <CheckCircle2 className="w-3 h-3" /> Ready for Export
          </div>
        </div>

        <div className="bg-slate-900 border border-slate-800 rounded-xl p-3 shadow-sm flex flex-col justify-between">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Bookings</span>
            <Calendar className="w-4 h-4 text-blue-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-100">
            {isSummaryLoading ? '...' : totalBookings.toLocaleString()}
          </div>
          <div className="text-[10px] text-slate-500 mt-1">Trips & Dispatches</div>
        </div>

        <div className="bg-slate-900 border border-slate-800 rounded-xl p-3 shadow-sm flex flex-col justify-between">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Customers</span>
            <Users className="w-4 h-4 text-indigo-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-100">
            {isSummaryLoading ? '...' : totalCustomers.toLocaleString()}
          </div>
          <div className="text-[10px] text-slate-500 mt-1">Profiles & Directory</div>
        </div>

        <div className="bg-slate-900 border border-slate-800 rounded-xl p-3 shadow-sm flex flex-col justify-between">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Leads</span>
            <FileText className="w-4 h-4 text-amber-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-100">
            {isSummaryLoading ? '...' : totalLeads.toLocaleString()}
          </div>
          <div className="text-[10px] text-slate-500 mt-1">Pipeline & Enquiries</div>
        </div>

        <div className="bg-slate-900 border border-slate-800 rounded-xl p-3 shadow-sm flex flex-col justify-between">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Fleet</span>
            <Car className="w-4 h-4 text-cyan-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-100">
            {isSummaryLoading ? '...' : totalFleet.toLocaleString()}
          </div>
          <div className="text-[10px] text-slate-500 mt-1">Vehicles & Regs</div>
        </div>

        <div className="bg-slate-900 border border-slate-800 rounded-xl p-3 shadow-sm flex flex-col justify-between">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Drivers</span>
            <UserCheck className="w-4 h-4 text-violet-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-100">
            {isSummaryLoading ? '...' : totalDrivers.toLocaleString()}
          </div>
          <div className="text-[10px] text-slate-500 mt-1">Chauffeurs & Staff</div>
        </div>

        <div className="bg-slate-900 border border-slate-800 rounded-xl p-3 shadow-sm flex flex-col justify-between">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Payments</span>
            <CreditCard className="w-4 h-4 text-emerald-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-100">
            {isSummaryLoading ? '...' : totalPayments.toLocaleString()}
          </div>
          <div className="text-[10px] text-slate-500 mt-1">Transactions & Balances</div>
        </div>

        <div className="bg-slate-900 border border-slate-800 rounded-xl p-3 shadow-sm flex flex-col justify-between">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Quotes</span>
            <Layers className="w-4 h-4 text-orange-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-100">
            {isSummaryLoading ? '...' : totalQuotes.toLocaleString()}
          </div>
          <div className="text-[10px] text-slate-500 mt-1">Pricing Estimates</div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Export Configuration Form */}
        <div className="lg:col-span-2 space-y-6">
          <Card className="p-6 bg-slate-900 border-slate-800">
            <CardTitle className="text-lg text-slate-100 flex items-center gap-2">
              <HardDriveDownload className="w-5 h-5 text-indigo-400" />
              Configure Export Package
            </CardTitle>
            <CardDescription className="text-sm text-slate-400 mb-6">
              Choose your export structure and time window.
            </CardDescription>

            {/* Step 1: Format */}
            <div className="mb-6">
              <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-3">
                1. Select File Format
              </label>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div
                  onClick={() => setFormat('xlsx')}
                  className={`p-4 rounded-xl border-2 cursor-pointer transition-all ${
                    format === 'xlsx'
                      ? 'border-emerald-500 bg-emerald-500/10 shadow-md shadow-emerald-500/5'
                      : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-start justify-between">
                    <div className="flex items-center gap-3">
                      <div className="p-2.5 rounded-lg bg-emerald-500/20 text-emerald-400">
                        <FileSpreadsheet className="w-6 h-6" />
                      </div>
                      <div>
                        <h4 className="text-sm font-semibold text-slate-100">Multi-Sheet Excel (.xlsx)</h4>
                        <p className="text-xs text-slate-400 mt-0.5">Styled spreadsheet workbook</p>
                      </div>
                    </div>
                    {format === 'xlsx' && <CheckCircle2 className="w-5 h-5 text-emerald-400" />}
                  </div>
                  <ul className="mt-4 space-y-1.5 text-xs text-slate-400 border-t border-slate-800/80 pt-3">
                    <li className="flex items-center gap-1.5">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" /> 7 dedicated sheets with auto-fit columns
                    </li>
                    <li className="flex items-center gap-1.5">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" /> Formatted currency & date timestamps
                    </li>
                    <li className="flex items-center gap-1.5">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" /> Perfect for management audits & Excel/Numbers
                    </li>
                  </ul>
                </div>

                <div
                  onClick={() => setFormat('json')}
                  className={`p-4 rounded-xl border-2 cursor-pointer transition-all ${
                    format === 'json'
                      ? 'border-indigo-500 bg-indigo-500/10 shadow-md shadow-indigo-500/5'
                      : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-start justify-between">
                    <div className="flex items-center gap-3">
                      <div className="p-2.5 rounded-lg bg-indigo-500/20 text-indigo-400">
                        <FileCode className="w-6 h-6" />
                      </div>
                      <div>
                        <h4 className="text-sm font-semibold text-slate-100">Structured JSON (.json)</h4>
                        <p className="text-xs text-slate-400 mt-0.5">Raw hierarchical JSON database dump</p>
                      </div>
                    </div>
                    {format === 'json' && <CheckCircle2 className="w-5 h-5 text-indigo-400" />}
                  </div>
                  <ul className="mt-4 space-y-1.5 text-xs text-slate-400 border-t border-slate-800/80 pt-3">
                    <li className="flex items-center gap-1.5">
                      <span className="w-1.5 h-1.5 rounded-full bg-indigo-400" /> Full schema integrity with embedded arrays
                    </li>
                    <li className="flex items-center gap-1.5">
                      <span className="w-1.5 h-1.5 rounded-full bg-indigo-400" /> Ideal for migrations, ETL & automated pipelines
                    </li>
                    <li className="flex items-center gap-1.5">
                      <span className="w-1.5 h-1.5 rounded-full bg-indigo-400" /> Ready for MongoDB restore scripts
                    </li>
                  </ul>
                </div>
              </div>
            </div>

            {/* Step 2: Date Range Preset */}
            <div className="mb-6">
              <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-3">
                2. Filter Time Period
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                {[
                  { id: 'all', label: 'All Time (Full DB)', sub: 'Complete history' },
                  { id: 'weekly', label: 'Past 7 Days', sub: 'Last 1 week' },
                  { id: 'monthly', label: 'Past 30 Days', sub: 'Last month' },
                  { id: 'quarterly', label: 'Past 90 Days', sub: 'Last quarter' },
                  { id: '6months', label: 'Past 6 Months', sub: 'Half year' },
                  { id: 'yearly', label: 'Past 1 Year', sub: 'Last 12 months' },
                  { id: 'custom', label: 'Custom Range', sub: 'Specific dates' },
                ].map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setPreset(item.id as PresetRange)}
                    className={`text-left p-3 rounded-xl border transition-all ${
                      preset === item.id
                        ? 'border-indigo-500 bg-indigo-600/20 text-slate-100 font-medium'
                        : 'border-slate-800 bg-slate-950/40 text-slate-300 hover:border-slate-700'
                    }`}
                  >
                    <div className="text-xs font-semibold">{item.label}</div>
                    <div className="text-[10px] text-slate-400 mt-0.5">{item.sub}</div>
                  </button>
                ))}
              </div>

              {preset === 'custom' && (
                <div className="mt-4 p-4 rounded-xl bg-slate-950/80 border border-slate-800 grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs text-slate-300 mb-1">From Date</label>
                    <Input
                      type="date"
                      value={startDate}
                      onChange={(e) => setStartDate(e.target.value)}
                      className="bg-slate-900 border-slate-700 text-slate-100 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-300 mb-1">To Date</label>
                    <Input
                      type="date"
                      value={endDate}
                      onChange={(e) => setEndDate(e.target.value)}
                      className="bg-slate-900 border-slate-700 text-slate-100 text-xs"
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Step 3: Trigger Action */}
            <div className="pt-4 border-t border-slate-800 flex flex-col sm:flex-row items-center justify-between gap-4">
              <div className="text-xs text-slate-400 flex items-center gap-1.5">
                <Clock className="w-4 h-4 text-slate-400 shrink-0" />
                <span>Export builds on-the-fly directly from live production database.</span>
              </div>
              <Button
                onClick={handleDownload}
                disabled={isDownloading}
                className="w-full sm:w-auto bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-medium px-6 py-2.5 rounded-xl shadow-lg shadow-emerald-900/30 flex items-center justify-center gap-2"
              >
                {isDownloading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Creating signed export...
                  </>
                ) : (
                  <>
                    <Download className="w-4 h-4" />
                    Create signed {format.toUpperCase()} export
                  </>
                )}
              </Button>
            </div>
          </Card>
        </div>

        {/* Informational Sidebar: Included Entities & Security */}
        <div className="space-y-6">
          <Card className="p-6 bg-slate-900 border-slate-800">
            <CardTitle className="text-base text-slate-100 flex items-center gap-2 mb-2">
              <Layers className="w-4 h-4 text-blue-400" />
              Entities In This Export
            </CardTitle>
            <p className="text-xs text-slate-400 mb-4">
              The archive consolidates 7 core schemas into separate workbook tabs or JSON arrays:
            </p>

            <div className="space-y-2.5">
              {[
                { name: 'Bookings & Trips', desc: 'Pickup/drop, tariff, chauffeur, route, status', count: totalBookings.toLocaleString() },
                { name: 'Customer Directory', desc: 'Name, corporate phone, email, address, total bookings', count: totalCustomers.toLocaleString() },
                { name: 'Lead Pipeline', desc: 'Sales enquiries, source, status, follow-up logs', count: totalLeads.toLocaleString() },
                { name: 'Fleet Inventory', desc: 'Registration, make, model, seating, fuel type', count: totalFleet.toLocaleString() },
                { name: 'Chauffeur Staff', desc: 'License no, mobile, status, duty availability', count: totalDrivers.toLocaleString() },
                { name: 'Payments & Ledgers', desc: 'Amount, payment mode, transaction IDs, timestamps', count: totalPayments.toLocaleString() },
                { name: 'Formal Quotes', desc: 'Quote code, requested route, estimated tariff', count: totalQuotes.toLocaleString() },
              ].map((item, i) => (
                <div key={i} className="p-2.5 rounded-lg bg-slate-950/60 border border-slate-800/80 flex items-center justify-between">
                  <div>
                    <div className="text-xs font-semibold text-slate-200">{item.name}</div>
                    <div className="text-[10px] text-slate-400">{item.desc}</div>
                  </div>
                  <span className="text-xs font-mono text-indigo-400 bg-indigo-950/60 px-2 py-0.5 rounded border border-indigo-800/50">
                    {isSummaryLoading ? '...' : item.count}
                  </span>
                </div>
              ))}
            </div>
          </Card>

          <Card className="p-5 bg-slate-900 border-slate-800">
            <div className="flex items-start gap-3">
              <ShieldCheck className="w-6 h-6 text-emerald-400 shrink-0 mt-0.5" />
              <div>
                <h4 className="text-xs font-semibold text-slate-100">Zero-Leak Tenant Isolation</h4>
                <p className="text-[11px] text-slate-400 mt-1 leading-relaxed">
                  Every query is strictly constrained to your tenant company ID. User password hashes, internal encryption keys, and system tokens are automatically purged before generating the export file.
                </p>
                <div className="mt-3 text-[11px] text-emerald-400/90 bg-emerald-950/40 p-2 rounded-lg border border-emerald-800/40 flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 shrink-0" />
                  <span>Always accessible: You can export your data even in Freeze Mode.</span>
                </div>
              </div>
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
