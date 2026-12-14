import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import { useAuthStore } from '@/app/store';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Card, CardTitle, CardDescription } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Badge } from '@/shared/components/ui/Badge';
import { Input } from '@/shared/components/ui/Input';
import { Modal } from '@/shared/components/ui/Modal';
import { useToast } from '@/shared/components/feedback/Toast';
import { inr } from '@/lib/format';

type PayrollRow = {
  _id?: string;
  payrollId?: string | null;
  driverId?: string;
  month: string;
  baseSalary: number;
  hourlyRate: number;
  tripHours: number;
  tripPay: number;
  allowances: number;
  overtimeHours: number;
  overtimeRate: number;
  overtimePay: number;
  bonus: number;
  deductions: number;
  netPay: number;
  status: string;
  reference?: string | null;
  notes?: string | null;
  paidAt?: string | null;
  payoutStatus?: string | null;
  payoutReference?: string | null;
  payoutProvider?: string | null;
  payoutError?: string | null;
  driver?: { name?: string; phone?: string; email?: string } | null;
};

type MyPayroll = {
  current: PayrollRow & { trips?: number };
  history: PayrollRow[];
  driver: {
    id: string;
    name: string;
    baseSalary: number;
    hourlyRate: number;
    bankAccountNumber?: string | null;
    ifscCode?: string | null;
  };
};

const statusTone = (status?: string) => {
  if (status === 'paid') return 'ok';
  if (status === 'approved') return 'info';
  if (status === 'cancelled') return 'danger';
  if (status === 'pending') return 'warning';
  return 'neutral';
};

const monthNow = () => new Date().toISOString().slice(0, 7);

export function DriverPayrollPage() {
  const user = useAuthStore((state) => state.user);
  const isDriverView =
    window.location.pathname.startsWith('/driver') ||
    user?.role === 'DRIVER' ||
    Boolean((user as any)?.isDriver);
  return isDriverView ? <DriverEarningsView /> : <AdminPayrollView />;
}

function AdminPayrollView() {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [month, setMonth] = useState(monthNow());
  const [editRow, setEditRow] = useState<PayrollRow | null>(null);
  const [edit, setEdit] = useState({
    overtimeHours: 0,
    overtimeRate: 0,
    bonus: 0,
    deductions: 0,
    reference: '',
    notes: '',
  });

  const { data, isLoading } = useQuery({
    queryKey: ['admin', 'driver-payroll', month],
    queryFn: () => api<{ success: boolean; data: PayrollRow[] }>(`/drivers/payroll?month=${month}`),
  });

  const generate = useMutation({
    mutationFn: () => api('/drivers/payroll/generate', { method: 'POST', body: { month } }),
    onSuccess: (result: any) => {
      toast(
        `Payroll generated for ${result?.generated ?? 0} driver(s)${result?.skipped ? `, ${result.skipped} locked` : ''}.`,
        'ok',
      );
      void queryClient.invalidateQueries({ queryKey: ['admin', 'driver-payroll'] });
    },
    onError: (err: any) => toast(err?.message || 'Could not generate payroll', 'danger'),
  });

  const update = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Record<string, any> }) =>
      api(`/drivers/payroll/${id}`, { method: 'PATCH', body }),
    onSuccess: () => {
      toast('Payroll updated', 'ok');
      setEditRow(null);
      void queryClient.invalidateQueries({ queryKey: ['admin', 'driver-payroll'] });
    },
    onError: (err: any) => toast(err?.message || 'Could not update payroll', 'danger'),
  });

  const payout = useMutation({
    mutationFn: (id: string) => api(`/drivers/payroll/${id}/payout`, { method: 'POST' }),
    onSuccess: (result: any) => {
      toast(
        result?.alreadyPaid
          ? 'This payroll is already paid.'
          : `Payout sent via ${result?.payout?.provider || 'provider'} (${result?.payout?.status || 'paid'}).`,
        'ok',
      );
      void queryClient.invalidateQueries({ queryKey: ['admin', 'driver-payroll'] });
    },
    onError: (err: any) => toast(err?.message || 'Could not send payout', 'danger'),
  });

  const rows = data?.data || [];
  const totals = useMemo(
    () =>
      rows.reduce(
        (sum, row) => ({
          gross:
            sum.gross +
            Number(row.baseSalary || 0) +
            Number(row.tripPay || 0) +
            Number(row.allowances || 0) +
            Number(row.overtimePay || 0) +
            Number(row.bonus || 0),
          net: sum.net + Number(row.netPay || 0),
          deductions: sum.deductions + Number(row.deductions || 0),
        }),
        { gross: 0, net: 0, deductions: 0 },
      ),
    [rows],
  );

  const openEdit = (row: PayrollRow) => {
    setEditRow(row);
    setEdit({
      overtimeHours: Number(row.overtimeHours || 0),
      overtimeRate: Number(row.overtimeRate || 0),
      bonus: Number(row.bonus || 0),
      deductions: Number(row.deductions || 0),
      reference: row.reference || '',
      notes: row.notes || '',
    });
  };

  return (
    <div className="space-y-5 p-4 pb-12 sm:p-6">
      <PageHeader
        title="Driver payroll ledger"
        description="Server-generated monthly payroll. Approved and paid rows are locked from regeneration."
      />

      <div className="grid gap-3 sm:grid-cols-3">
        <Card className="p-4">
          <span className="text-[10px] font-bold uppercase text-slate-500">Gross payroll</span>
          <div className="mt-1 text-2xl font-black text-slate-900">{inr(totals.gross)}</div>
        </Card>
        <Card className="p-4">
          <span className="text-[10px] font-bold uppercase text-slate-500">Deductions</span>
          <div className="mt-1 text-2xl font-black text-rose-700">{inr(totals.deductions)}</div>
        </Card>
        <Card className="p-4">
          <span className="text-[10px] font-bold uppercase text-slate-500">Net payable</span>
          <div className="mt-1 text-2xl font-black text-emerald-700">{inr(totals.net)}</div>
        </Card>
      </div>

      <Card className="space-y-3 p-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <CardTitle>Monthly payroll</CardTitle>
            <CardDescription>
              Generate from completed trips, approved allowances and each driver&apos;s salary setup.
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-xs font-bold text-slate-600">
              Month
              <Input type="month" value={month} onChange={(e) => setMonth(e.target.value)} className="mt-1" />
            </label>
            <Button onClick={() => generate.mutate()} loading={generate.isPending} className="font-bold">
              Generate payroll
            </Button>
          </div>
        </div>

        {isLoading ? (
          <p className="p-6 text-center text-sm text-slate-500">Loading payroll…</p>
        ) : rows.length === 0 ? (
          <p className="p-6 text-center text-sm text-slate-500">
            No payroll rows for {month}. Generate payroll to create them from real trips and allowances.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[980px] text-left text-xs">
              <thead className="border-b text-[10px] uppercase text-slate-500">
                <tr>
                  <th className="p-2">Driver</th>
                  <th className="p-2">Base</th>
                  <th className="p-2">Trips</th>
                  <th className="p-2">Allowances</th>
                  <th className="p-2">OT / Bonus</th>
                  <th className="p-2">Deductions</th>
                  <th className="p-2">Net</th>
                  <th className="p-2">Status</th>
                  <th className="p-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row._id || `${row.driverId}-${row.month}`} className="border-b last:border-0">
                    <td className="p-2">
                      <div className="font-bold text-slate-900">
                        {row.driver?.name || row.driverId || 'Driver'}
                      </div>
                      <div className="text-[10px] text-slate-500">{row.driver?.phone || row.driver?.email || ''}</div>
                    </td>
                    <td className="p-2">{inr(Number(row.baseSalary || 0))}</td>
                    <td className="p-2">
                      {Number(row.tripHours || 0)}h
                      <span className="block text-[10px] text-slate-500">{inr(Number(row.tripPay || 0))}</span>
                    </td>
                    <td className="p-2">{inr(Number(row.allowances || 0))}</td>
                    <td className="p-2">
                      {inr(Number(row.overtimePay || 0) + Number(row.bonus || 0))}
                    </td>
                    <td className="p-2 text-rose-700">{inr(Number(row.deductions || 0))}</td>
                    <td className="p-2 font-black text-slate-900">{inr(Number(row.netPay || 0))}</td>
                    <td className="p-2">
                      <Badge tone={statusTone(row.status) as any}>{row.status || 'pending'}</Badge>
                    </td>
                    <td className="p-2">
                      <div className="flex flex-wrap justify-end gap-1">
                        <Button size="sm" variant="ghost" onClick={() => openEdit(row)}>
                          Edit
                        </Button>
                        {row._id && row.status !== 'approved' && row.status !== 'paid' && (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => update.mutate({ id: row._id!, body: { status: 'approved' } })}
                          >
                            Approve
                          </Button>
                        )}
                        {row._id && row.status === 'approved' && row.payoutStatus !== 'paid' && (
                          <Button
                            size="sm"
                            loading={payout.isPending}
                            onClick={() => payout.mutate(row._id!)}
                          >
                            Send payout
                          </Button>
                        )}
                        {row._id && row.status !== 'paid' && (
                          <Button
                            size="sm"
                            onClick={() => update.mutate({ id: row._id!, body: { status: 'paid' } })}
                          >
                            Mark paid
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Modal open={Boolean(editRow)} onClose={() => setEditRow(null)} title={`Edit payroll — ${editRow?.driver?.name || editRow?.driverId || ''}`}>
        {editRow && (
          <div className="space-y-4 text-xs">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="font-bold text-slate-700">
                Overtime hours
                <Input
                  type="number"
                  min={0}
                  value={edit.overtimeHours}
                  onChange={(e) => setEdit({ ...edit, overtimeHours: Number(e.target.value) })}
                  className="mt-1"
                />
              </label>
              <label className="font-bold text-slate-700">
                Overtime rate
                <Input
                  type="number"
                  min={0}
                  value={edit.overtimeRate}
                  onChange={(e) => setEdit({ ...edit, overtimeRate: Number(e.target.value) })}
                  className="mt-1"
                />
              </label>
              <label className="font-bold text-slate-700">
                Bonus
                <Input
                  type="number"
                  min={0}
                  value={edit.bonus}
                  onChange={(e) => setEdit({ ...edit, bonus: Number(e.target.value) })}
                  className="mt-1"
                />
              </label>
              <label className="font-bold text-slate-700">
                Deductions
                <Input
                  type="number"
                  min={0}
                  value={edit.deductions}
                  onChange={(e) => setEdit({ ...edit, deductions: Number(e.target.value) })}
                  className="mt-1"
                />
              </label>
            </div>
            <label className="block font-bold text-slate-700">
              Payout reference
              <Input
                value={edit.reference}
                onChange={(e) => setEdit({ ...edit, reference: e.target.value })}
                placeholder="UTR / UPI reference"
                className="mt-1"
              />
            </label>
            <label className="block font-bold text-slate-700">
              Notes
              <Input
                value={edit.notes}
                onChange={(e) => setEdit({ ...edit, notes: e.target.value })}
                className="mt-1"
              />
            </label>
            <div className="flex justify-between gap-2 border-t border-slate-200 pt-3">
              <div className="text-sm font-black text-slate-900">
                Net: {inr(
                  Number(editRow.baseSalary || 0) +
                    Number(editRow.tripPay || 0) +
                    Number(editRow.allowances || 0) +
                    edit.overtimeHours * edit.overtimeRate +
                    edit.bonus -
                    edit.deductions,
                )}
              </div>
              <Button
                onClick={() =>
                  update.mutate({
                    id: String(editRow._id),
                    body: {
                      overtimeHours: edit.overtimeHours,
                      overtimeRate: edit.overtimeRate,
                      bonus: edit.bonus,
                      deductions: edit.deductions,
                      reference: edit.reference,
                      notes: edit.notes,
                    },
                  })
                }
                loading={update.isPending}
              >
                Save payroll
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}

function DriverEarningsView() {
  const { data, isLoading } = useQuery({
    queryKey: ['driver', 'payroll'],
    queryFn: () => api<MyPayroll>('/drivers/me/payroll'),
    refetchInterval: 60_000,
  });

  const current = data?.current;
  const history = data?.history || [];

  if (isLoading) {
    return <div className="p-6 text-sm text-slate-500">Loading earnings…</div>;
  }

  return (
    <div className="space-y-5 p-4 pb-8 sm:p-6">
      <PageHeader
        title="My earnings"
        description="Server-calculated base salary, trip pay, allowances, deductions and payout status."
      />

      <div className="grid gap-3 sm:grid-cols-3">
        <Card className="p-4">
          <span className="text-[10px] font-bold uppercase text-slate-500">This month</span>
          <div className="mt-1 text-2xl font-black text-slate-900">{inr(Number(current?.netPay || 0))}</div>
          <span className="text-[10px] text-slate-500">
            {current?.month || monthNow()} · {current?.trips || 0} trips
          </span>
        </Card>
        <Card className="p-4">
          <span className="text-[10px] font-bold uppercase text-slate-500">Trip pay</span>
          <div className="mt-1 text-2xl font-black text-sky-700">{inr(Number(current?.tripPay || 0))}</div>
          <span className="text-[10px] text-slate-500">
            {Number(current?.tripHours || 0)}h × {inr(Number(current?.hourlyRate || 0))}/h
          </span>
        </Card>
        <Card className="p-4">
          <span className="text-[10px] font-bold uppercase text-slate-500">Status</span>
          <div className="mt-1">
            <Badge tone={statusTone(current?.status) as any}>{current?.status || 'pending'}</Badge>
          </div>
          <span className="mt-1 block text-[10px] text-slate-500">
            {current?.reference ? `Ref: ${current.reference}` : 'Awaiting payroll approval'}
          </span>
        </Card>
      </div>

      <Card className="space-y-3 p-4">
        <CardTitle>Current month breakdown</CardTitle>
        <div className="grid gap-2 text-xs sm:grid-cols-2">
          <Row label="Base salary" value={current?.baseSalary || 0} />
          <Row label="Trip hours" value={`${Number(current?.tripHours || 0)}h`} />
          <Row label="Trip pay" value={current?.tripPay || 0} />
          <Row label="Approved allowances" value={current?.allowances || 0} />
          <Row label="Overtime" value={current?.overtimePay || 0} />
          <Row label="Bonus" value={current?.bonus || 0} />
          <Row label="Deductions" value={current?.deductions || 0} negative />
          <Row label="Net payable" value={current?.netPay || 0} strong />
        </div>
        <p className="text-[11px] text-slate-500">
          Bank: {data?.driver?.bankAccountNumber || 'not added'} · IFSC: {data?.driver?.ifscCode || 'not added'}
        </p>
      </Card>

      <Card className="space-y-3 p-4">
        <CardTitle>Payroll history</CardTitle>
        {history.length === 0 ? (
          <p className="text-sm text-slate-500">No approved payroll history yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-xs">
              <thead className="border-b text-[10px] uppercase text-slate-500">
                <tr>
                  <th className="p-2">Month</th>
                  <th className="p-2">Net</th>
                  <th className="p-2">Status</th>
                  <th className="p-2">Reference</th>
                  <th className="p-2">Paid</th>
                </tr>
              </thead>
              <tbody>
                {history.map((row) => (
                  <tr key={row._id || row.month} className="border-b last:border-0">
                    <td className="p-2 font-bold">{row.month}</td>
                    <td className="p-2 font-black">{inr(Number(row.netPay || 0))}</td>
                    <td className="p-2">
                      <Badge tone={statusTone(row.status) as any}>{row.status}</Badge>
                    </td>
                    <td className="p-2 font-mono text-[10px]">{row.reference || '—'}</td>
                    <td className="p-2">{row.paidAt ? new Date(row.paidAt).toLocaleDateString('en-IN') : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

function Row({
  label,
  value,
  negative,
  strong,
}: {
  label: string;
  value: number | string;
  negative?: boolean;
  strong?: boolean;
}) {
  return (
    <div className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2">
      <span className="text-slate-600">{label}</span>
      <span
        className={
          strong
            ? 'font-black text-slate-900'
            : negative
              ? 'font-bold text-rose-700'
              : 'font-bold text-slate-900'
        }
      >
        {typeof value === 'number' ? inr(value) : value}
      </span>
    </div>
  );
}
