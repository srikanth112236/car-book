import { useState } from 'react';
import { api } from '@/lib/api-client';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Select } from '@/shared/components/ui/Select';
import { useToast } from '@/shared/components/feedback/Toast';

export function VehicleFinancialsPanel({ vehicle, onSaved }: { vehicle: any; onSaved: () => void }) {
  const toast = useToast();
  const f = vehicle.financials ?? {};
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    financeType: f.financeType ?? (vehicle.ownership === 'leased' ? 'lease' : f.emiAmount ? 'loan' : 'owned'),
    purchasePrice: String(f.purchasePrice ?? ''),
    purchaseDate: f.purchaseDate ? String(f.purchaseDate).slice(0, 10) : '',
    residualValue: String(f.residualValue ?? ''),
    usefulLifeYears: String(f.usefulLifeYears ?? 5),
    depreciationPerMonth: String(f.depreciationPerMonth ?? ''),
    emiAmount: String(f.emiAmount ?? ''),
    emiTenorMonths: String(f.emiTenorMonths ?? 60),
    financeStart: f.financeStart ? String(f.financeStart).slice(0, 10) : '',
    leaseRent: String(f.leaseRent ?? ''),
    leaseStart: f.leaseStart ? String(f.leaseStart).slice(0, 10) : '',
    leaseEnd: f.leaseEnd ? String(f.leaseEnd).slice(0, 10) : '',
    insuranceAnnual: String(f.insuranceAnnual ?? ''),
  });

  const save = async () => {
    setBusy(true);
    try {
      await api(`/vehicles/${vehicle._id}`, {
        method: 'PATCH',
        body: {
          financials: {
            ...f,
            financeType: form.financeType,
            purchasePrice: form.purchasePrice ? Number(form.purchasePrice) : undefined,
            purchaseDate: form.purchaseDate || undefined,
            residualValue: form.residualValue ? Number(form.residualValue) : undefined,
            usefulLifeYears: form.usefulLifeYears ? Number(form.usefulLifeYears) : undefined,
            depreciationPerMonth: form.depreciationPerMonth ? Number(form.depreciationPerMonth) : undefined,
            emiAmount: form.emiAmount ? Number(form.emiAmount) : undefined,
            emiTenorMonths: form.emiTenorMonths ? Number(form.emiTenorMonths) : undefined,
            financeStart: form.financeStart || undefined,
            leaseRent: form.leaseRent ? Number(form.leaseRent) : undefined,
            leaseStart: form.leaseStart || undefined,
            leaseEnd: form.leaseEnd || undefined,
            insuranceAnnual: form.insuranceAnnual ? Number(form.insuranceAnnual) : undefined,
          },
        },
      });
      toast('Asset financials saved', 'ok');
      onSaved();
    } catch (e: any) {
      toast(e?.message || 'Could not save financials', 'danger');
    } finally {
      setBusy(false);
    }
  };

  const monthlyDepreciation =
    form.depreciationPerMonth
      ? Number(form.depreciationPerMonth)
      : form.purchasePrice && form.usefulLifeYears
        ? (Number(form.purchasePrice) - Number(form.residualValue || 0)) / (Number(form.usefulLifeYears) * 12)
        : 0;

  const monthlyAssetCost =
    form.financeType === 'loan'
      ? Number(form.emiAmount || 0)
      : form.financeType === 'lease'
        ? Number(form.leaseRent || 0)
        : monthlyDepreciation;

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
      <Card>
        <CardTitle>Asset finance</CardTitle>
        <div className="mt-3 space-y-2">
          <Select
            value={form.financeType}
            onChange={(v) => setForm({ ...form, financeType: v })}
            options={[
              { value: 'owned', label: 'Owned — depreciation' },
              { value: 'loan', label: 'Loan / EMI' },
              { value: 'lease', label: 'Lease / rent' },
            ]}
          />
          <div className="grid grid-cols-2 gap-2">
            <Input
              type="number"
              placeholder="Purchase price (₹)"
              value={form.purchasePrice}
              onChange={(e) => setForm({ ...form, purchasePrice: e.target.value })}
            />
            <Input
              type="date"
              value={form.purchaseDate}
              onChange={(e) => setForm({ ...form, purchaseDate: e.target.value })}
            />
            <Input
              type="number"
              placeholder="Residual value (₹)"
              value={form.residualValue}
              onChange={(e) => setForm({ ...form, residualValue: e.target.value })}
            />
            <Input
              type="number"
              placeholder="Useful life (years)"
              value={form.usefulLifeYears}
              onChange={(e) => setForm({ ...form, usefulLifeYears: e.target.value })}
            />
            <Input
              type="number"
              placeholder="Depreciation / month (₹)"
              value={form.depreciationPerMonth}
              onChange={(e) => setForm({ ...form, depreciationPerMonth: e.target.value })}
            />
            <Input
              type="number"
              placeholder="Annual insurance (₹)"
              value={form.insuranceAnnual}
              onChange={(e) => setForm({ ...form, insuranceAnnual: e.target.value })}
            />
          </div>
          {form.financeType === 'loan' && (
            <div className="grid grid-cols-3 gap-2">
              <Input
                type="number"
                placeholder="EMI (₹/month)"
                value={form.emiAmount}
                onChange={(e) => setForm({ ...form, emiAmount: e.target.value })}
              />
              <Input
                type="number"
                placeholder="Tenor (months)"
                value={form.emiTenorMonths}
                onChange={(e) => setForm({ ...form, emiTenorMonths: e.target.value })}
              />
              <Input
                type="date"
                value={form.financeStart}
                onChange={(e) => setForm({ ...form, financeStart: e.target.value })}
              />
            </div>
          )}
          {form.financeType === 'lease' && (
            <div className="grid grid-cols-3 gap-2">
              <Input
                type="number"
                placeholder="Lease rent (₹/month)"
                value={form.leaseRent}
                onChange={(e) => setForm({ ...form, leaseRent: e.target.value })}
              />
              <Input
                type="date"
                value={form.leaseStart}
                onChange={(e) => setForm({ ...form, leaseStart: e.target.value })}
              />
              <Input
                type="date"
                value={form.leaseEnd}
                onChange={(e) => setForm({ ...form, leaseEnd: e.target.value })}
              />
            </div>
          )}
          <Button size="sm" loading={busy} onClick={() => void save()}>
            Save financials
          </Button>
        </div>
      </Card>

      <Card>
        <CardTitle>P&amp;L impact</CardTitle>
        <div className="mt-3 space-y-2 text-sm text-ink-soft">
          <p>
            Finance model: <span className="font-semibold">{form.financeType}</span>
          </p>
          <p>
            Estimated asset cost: <span className="font-semibold">₹{Math.max(0, Math.round(monthlyAssetCost)).toLocaleString('en-IN')}/month</span>
          </p>
          <p className="text-xs text-ink-mute">
            Owned assets use straight-line depreciation unless a monthly depreciation override is entered. Loan assets
            use EMI; leased assets use monthly rent. Operating costs (maintenance, fuel, tyres, incidents) come from the
            expense ledger and are combined in Reports → Asset P&amp;L.
          </p>
        </div>
      </Card>
    </div>
  );
}
