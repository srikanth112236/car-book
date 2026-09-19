import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api, apiUrl, readSession } from '@/lib/api-client';
import { useCan } from '@/app/permissions';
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

  // Fetch current database counts
  const { data: summaryData, isLoading: isSummaryLoading } = useQuery({
    queryKey: ['settings-export-summary'],
    queryFn: async () => {
      const res = await api.get<any>('/settings/export/summary');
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
    toast('Generating database backup snapshot... This may take a few seconds.', 'info');

    try {
      const session = readSession('staff');
      const token = session.accessToken;

      const params = new URLSearchParams();
      params.append('format', format);
      params.append('preset', preset);
      if (preset === 'custom') {
        params.append('startDate', startDate);
        params.append('endDate', endDate);
      }

      const response = await fetch(`${apiUrl}/settings/export/download?${params.toString()}`, {
        method: 'GET',
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
      });

      if (!response.ok) {
        let errMessage = 'Database export failed';
        try {
          const errJson = await response.json();
          if (errJson.message) errMessage = errJson.message;
        } catch {
          /* ignore */
        }
        throw new Error(errMessage);
      }

      // Convert to blob and trigger download
      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const fileExt = format === 'xlsx' ? 'xlsx' : 'json';
      const timestamp = new Date().toISOString().slice(0, 10);
      a.download = `backup_export_${preset}_${timestamp}.${fileExt}`;
      document.body.appendChild(a);
      a.click();
      window.URL.revokeObjectURL(url);
      document.body.removeChild(a);

      toast(`✓ ${format.toUpperCase()} database backup downloaded successfully!`, 'ok');
    } catch (err: any) {
      toast(err.message || 'Failed to download export file', 'danger');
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
                    Generating {format.toUpperCase()}...
                  </>
                ) : (
                  <>
                    <Download className="w-4 h-4" />
                    Download {format.toUpperCase()} Archive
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
