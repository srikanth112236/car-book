import { useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api-client';
import { settingsApi, type BranchConfigPayload, type BranchConfigResponse, type Branch } from '@/features/settings/api/settings.api';
import { Tabs } from '@/shared/components/ui/Tabs';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Select } from '@/shared/components/ui/Select';
import { Badge } from '@/shared/components/ui/Badge';
import { useToast } from '@/shared/components/feedback/Toast';

const ASSET_CLASSES = [
  ['car', 'Car'],
  ['bike', 'Bike'],
  ['threeWheeler', '3W'],
  ['tempo', 'Tempo'],
  ['bus', 'Bus'],
  ['truck', 'Truck'],
  ['trailer', 'Trailer'],
  ['jcb', 'JCB'],
  ['crane', 'Crane'],
  ['equipment', 'Equipment'],
];

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function BranchConfigDrawer({
  branch,
  branches,
  onClose,
}: {
  branch: Branch;
  branches: Branch[];
  onClose: () => void;
}) {
  const toast = useToast();
  const [assetClasses, setAssetClasses] = useState<string[][]>(ASSET_CLASSES);
  const [data, setData] = useState<BranchConfigResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [overrides, setOverrides] = useState<Record<string, any>>({});
  const [resets, setResets] = useState<Record<string, boolean>>({});
  const [copyFrom, setCopyFrom] = useState('');
  const [rateCards, setRateCards] = useState<any[]>([]);

  const load = async () => {
    setLoading(true);
    try {
      const [cfg, cards] = await Promise.all([
        settingsApi.getBranchConfig(branch._id),
        api<any[]>('/rate-cards').catch(() => []),
      ]);
      setData(cfg);
      setRateCards(cards ?? []);
      setOverrides({});
      setResets({});
    } catch (e: any) {
      toast(e?.message || 'Could not load branch config', 'danger');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void api<any[]>('/asset-classes')
      .then((rows) => {
        if (Array.isArray(rows) && rows.length) {
          setAssetClasses(rows.map((row) => [String(row.code), String(row.label)]));
        }
      })
      .catch(() => null);
  }, []);

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [branch._id]);

  const effective = (data?.effective ?? {}) as Record<string, any>;
  const raw = (data?.config ?? {}) as Record<string, any>;
  const sources = (data?.sources ?? {}) as Record<string, string>;

  const val = (key: string, fallback: any = '') => {
    if (resets[key]) return effective[key] ?? fallback;
    if (key in overrides) return overrides[key];
    if (raw[key] !== undefined && raw[key] !== null) return raw[key];
    return effective[key] ?? fallback;
  };

  const isOverride = (key: string) =>
    !resets[key] && (key in overrides || (raw[key] !== undefined && raw[key] !== null));

  const sourceLabel = (key: string) => {
    if (key in overrides) return 'editing';
    if (resets[key]) return sources[key] ?? 'workspace';
    return sources[key] ?? 'workspace';
  };

  const set = (key: string, value: any) => {
    setResets((r) => ({ ...r, [key]: false }));
    setOverrides((o) => ({ ...o, [key]: value }));
  };

  const inherit = (key: string) => {
    setOverrides((o) => {
      const next = { ...o };
      delete next[key];
      return next;
    });
    setResets((r) => ({ ...r, [key]: true }));
  };

  const payload = useMemo(() => {
    const out: Record<string, any> = { ...overrides };
    for (const key of Object.keys(resets)) {
      if (resets[key]) out[key] = null;
    }
    return out;
  }, [overrides, resets]);

  const save = async () => {
    setSaving(true);
    try {
      const updated = await settingsApi.updateBranchConfig(branch._id, payload as Partial<BranchConfigPayload>);
      setData(updated);
      setOverrides({});
      setResets({});
      toast('Branch configuration saved', 'ok');
    } catch (e: any) {
      toast(e?.message || 'Could not save branch config', 'danger');
    } finally {
      setSaving(false);
    }
  };

  const copy = async () => {
    if (!copyFrom) return;
    if (!window.confirm('Copy the effective configuration from the selected branch?')) return;
    setSaving(true);
    try {
      const updated = await settingsApi.copyBranchConfig(branch._id, copyFrom);
      setData(updated);
      setOverrides({});
      setResets({});
      setCopyFrom('');
      toast('Branch configuration copied', 'ok');
    } catch (e: any) {
      toast(e?.message || 'Could not copy config', 'danger');
    } finally {
      setSaving(false);
    }
  };

  const WeeklyOff = () => {
    const current: number[] = Array.isArray(val('weeklyOff', [])) ? val('weeklyOff', []) : [];
    return (
      <div className="flex flex-wrap gap-2">
        {DAYS.map((day, index) => {
          const checked = current.includes(index);
          return (
            <button
              key={day}
              type="button"
              onClick={() => set('weeklyOff', checked ? current.filter((d) => d !== index) : [...current, index])}
              className={
                checked
                  ? 'rounded-full bg-brand-600 px-3 py-1 text-xs font-bold text-white'
                  : 'rounded-full border border-line bg-white px-3 py-1 text-xs font-semibold text-ink-soft'
              }
            >
              {day}
            </button>
          );
        })}
      </div>
    );
  };

  if (loading) return <p className="text-sm text-ink-mute">Loading branch configuration…</p>;
  if (!data) return <p className="text-sm text-danger">Branch configuration unavailable.</p>;

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-line bg-[#f7f9f8] p-3 text-xs text-ink-soft">
        <p>
          <strong>{data.branch.name}</strong> inherits from workspace defaults, then its parent branch chain. Only
          overridden fields are stored on this branch.
        </p>
        <p className="mt-1">
          Chain: {data.inheritedFrom.map((x) => `${x.branchName}${x.hasOverrides ? '*' : ''}`).join(' → ')}
        </p>
      </div>

      <Tabs
        defaultTab="identity"
        tabs={[
          {
            id: 'identity',
            label: 'Identity & Tax',
            content: (
              <div className="space-y-3">
                <ConfigField label="Legal name" source={sourceLabel('legalName')} override={isOverride('legalName')} onInherit={() => inherit('legalName')}>
                  <Input value={val('legalName')} onChange={(e) => set('legalName', e.target.value)} />
                </ConfigField>
                <div className="grid grid-cols-2 gap-3">
                  <ConfigField label="GSTIN" source={sourceLabel('gstin')} override={isOverride('gstin')} onInherit={() => inherit('gstin')}>
                    <Input value={val('gstin')} onChange={(e) => set('gstin', e.target.value)} placeholder="36AAAAA0000A1Z5" />
                  </ConfigField>
                  <ConfigField label="GST state code" source={sourceLabel('stateCode')} override={isOverride('stateCode')} onInherit={() => inherit('stateCode')}>
                    <Input value={val('stateCode')} onChange={(e) => set('stateCode', e.target.value)} placeholder="36" />
                  </ConfigField>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <ConfigField label="Tax rate (%)" source={sourceLabel('taxRate')} override={isOverride('taxRate')} onInherit={() => inherit('taxRate')}>
                    <Input type="number" min={0} max={28} value={val('taxRate')} onChange={(e) => set('taxRate', e.target.value)} />
                  </ConfigField>
                  <ConfigField label="GST enabled" source={sourceLabel('gstEnabled')} override={isOverride('gstEnabled')} onInherit={() => inherit('gstEnabled')}>
                    <label className="flex items-center gap-2 text-sm">
                      <input type="checkbox" checked={Boolean(val('gstEnabled', true))} onChange={(e) => set('gstEnabled', e.target.checked)} />
                      Enable GST on invoices
                    </label>
                  </ConfigField>
                </div>
                <ConfigField label="Rates are tax-inclusive" source={sourceLabel('taxInclusive')} override={isOverride('taxInclusive')} onInherit={() => inherit('taxInclusive')}>
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={Boolean(val('taxInclusive', false))} onChange={(e) => set('taxInclusive', e.target.checked)} />
                    Treat configured rate-card amounts as GST-inclusive
                  </label>
                </ConfigField>
              </div>
            ),
          },
          {
            id: 'operations',
            label: 'Operations',
            content: (
              <div className="space-y-3">
                <ConfigField label="Timezone (IANA)" source={sourceLabel('timezone')} override={isOverride('timezone')} onInherit={() => inherit('timezone')}>
                  <Input value={val('timezone')} onChange={(e) => set('timezone', e.target.value)} placeholder="Asia/Kolkata" />
                </ConfigField>
                <div className="grid grid-cols-2 gap-3">
                  <ConfigField label="Opening time" source={sourceLabel('openTime')} override={isOverride('openTime')} onInherit={() => inherit('openTime')}>
                    <Input type="time" value={val('openTime')} onChange={(e) => set('openTime', e.target.value)} />
                  </ConfigField>
                  <ConfigField label="Closing time" source={sourceLabel('closeTime')} override={isOverride('closeTime')} onInherit={() => inherit('closeTime')}>
                    <Input type="time" value={val('closeTime')} onChange={(e) => set('closeTime', e.target.value)} />
                  </ConfigField>
                </div>
                <ConfigField label="Weekly off" source={sourceLabel('weeklyOff')} override={isOverride('weeklyOff')} onInherit={() => inherit('weeklyOff')}>
                  <WeeklyOff />
                </ConfigField>
                <ConfigField label="Vehicle turnaround buffer (minutes)" source={sourceLabel('turnaroundMinutes')} override={isOverride('turnaroundMinutes')} onInherit={() => inherit('turnaroundMinutes')}>
                  <Input type="number" min={0} max={240} value={val('turnaroundMinutes')} onChange={(e) => set('turnaroundMinutes', e.target.value)} />
                </ConfigField>
              </div>
            ),
          },
          {
            id: 'classes',
            label: 'Asset Classes',
            content: (
              <div className="space-y-2">
                <p className="text-xs text-ink-mute">
                  Leave empty to allow every class. If set, creating an asset of another class is rejected for this
                  branch.
                </p>
                <ConfigField label="Allowed asset classes" source={sourceLabel('allowedAssetClasses')} override={isOverride('allowedAssetClasses')} onInherit={() => inherit('allowedAssetClasses')}>
                  <div className="flex flex-wrap gap-2">
                    {assetClasses.map(([value, label]) => {
                      const current: string[] = Array.isArray(val('allowedAssetClasses', [])) ? val('allowedAssetClasses', []) : [];
                      const checked = current.includes(value);
                      return (
                        <button
                          key={value}
                          type="button"
                          onClick={() => set('allowedAssetClasses', checked ? current.filter((c) => c !== value) : [...current, value])}
                          className={
                            checked
                              ? 'rounded-full bg-brand-600 px-3 py-1 text-xs font-bold text-white'
                              : 'rounded-full border border-line bg-white px-3 py-1 text-xs font-semibold text-ink-soft'
                          }
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                </ConfigField>
              </div>
            ),
          },
          {
            id: 'compliance',
            label: 'Compliance',
            content: (
              <div className="space-y-3">
                <ConfigField label="Enforce car compliance" source={sourceLabel('enforceCarCompliance')} override={isOverride('enforceCarCompliance')} onInherit={() => inherit('enforceCarCompliance')}>
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={Boolean(val('enforceCarCompliance', false))} onChange={(e) => set('enforceCarCompliance', e.target.checked)} />
                    Block car dispatch when required documents are missing/expired
                  </label>
                </ConfigField>
                <ConfigField label="Enforce non-car compliance" source={sourceLabel('enforceNonCarCompliance')} override={isOverride('enforceNonCarCompliance')} onInherit={() => inherit('enforceNonCarCompliance')}>
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={Boolean(val('enforceNonCarCompliance', true))} onChange={(e) => set('enforceNonCarCompliance', e.target.checked)} />
                    Block bus/truck/JCB/crane/equipment when documents are missing/expired
                  </label>
                </ConfigField>
                <div className="grid grid-cols-2 gap-3">
                  <ConfigField label="No-show penalty %" source={sourceLabel('noShowPenaltyPercent')} override={isOverride('noShowPenaltyPercent')} onInherit={() => inherit('noShowPenaltyPercent')}>
                    <Input type="number" min={0} max={100} value={val('noShowPenaltyPercent', 0)} onChange={(e) => set('noShowPenaltyPercent', Number(e.target.value))} />
                  </ConfigField>
                  <ConfigField label="No-show fee (₹)" source={sourceLabel('noShowFeeINR')} override={isOverride('noShowFeeINR')} onInherit={() => inherit('noShowFeeINR')}>
                    <Input type="number" min={0} value={val('noShowFeeINR', 0)} onChange={(e) => set('noShowFeeINR', Number(e.target.value))} />
                  </ConfigField>
                  <ConfigField label="Overbooking cap" source={sourceLabel('overbookingCap')} override={isOverride('overbookingCap')} onInherit={() => inherit('overbookingCap')}>
                    <Input type="number" min={0} value={val('overbookingCap', 0)} onChange={(e) => set('overbookingCap', Number(e.target.value))} />
                  </ConfigField>
                </div>
              </div>
            ),
          },
          {
            id: 'finance',
            label: 'Finance',
            content: (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  <ConfigField label="Invoice prefix" source={sourceLabel('invoicePrefix')} override={isOverride('invoicePrefix')} onInherit={() => inherit('invoicePrefix')}>
                    <Input value={val('invoicePrefix')} onChange={(e) => set('invoicePrefix', e.target.value.toUpperCase())} placeholder="HYD" />
                  </ConfigField>
                  <ConfigField label="Currency" source={sourceLabel('currency')} override={isOverride('currency')} onInherit={() => inherit('currency')}>
                    <Select
                      value={val('currency', 'INR')}
                      onChange={(v) => set('currency', v)}
                      options={[{ value: 'INR', label: 'INR' }, { value: 'USD', label: 'USD' }]}
                    />
                  </ConfigField>
                </div>
                <ConfigField label="Default rate cards by class" source={sourceLabel('defaultRateCardIds')} override={isOverride('defaultRateCardIds')} onInherit={() => inherit('defaultRateCardIds')}>
                  <div className="space-y-2">
                    {assetClasses.map(([cls, label]) => {
                      const current = (val('defaultRateCardIds', {}) ?? {}) as Record<string, string>;
                      const cards = rateCards.filter((c) => c.assetClass === cls && c.active !== false);
                      return (
                        <div key={cls} className="grid grid-cols-[110px_1fr] items-center gap-2">
                          <span className="text-xs font-semibold text-ink-soft">{label}</span>
                          <Select
                            value={current[cls] ?? ''}
                            onChange={(v) => {
                              const next = { ...current };
                              if (v) next[cls] = v;
                              else delete next[cls];
                              set('defaultRateCardIds', next);
                            }}
                            options={[
                              { value: '', label: 'Auto-select / none' },
                              ...cards.map((c) => ({ value: c._id, label: c.name })),
                            ]}
                          />
                        </div>
                      );
                    })}
                  </div>
                </ConfigField>
              </div>
            ),
          },
        ]}
      />

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
        <div className="flex items-center gap-2">
          <Select
            value={copyFrom}
            onChange={setCopyFrom}
            placeholder="Copy config from…"
            options={branches
              .filter((b) => String(b._id) !== String(branch._id))
              .map((b) => ({ value: b._id, label: b.name }))}
          />
          <Button variant="secondary" size="sm" disabled={!copyFrom || saving} onClick={() => void copy()}>
            Copy
          </Button>
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" onClick={onClose}>Close</Button>
          <Button loading={saving} onClick={() => void save()}>Save configuration</Button>
        </div>
      </div>
    </div>
  );
}

function ConfigField({
  label,
  source,
  override,
  onInherit,
  children,
}: {
  label: string;
  source: string;
  override: boolean;
  onInherit: () => void;
  children: React.ReactNode;
}) {
  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="field-label mb-0">{label}</label>
        <div className="flex items-center gap-1.5">
          <Badge tone={override ? 'warn' : 'neutral'}>{override ? 'Override' : source.replace('branch:', 'branch ')}</Badge>
          {override && (
            <button type="button" onClick={onInherit} className="text-[11px] font-semibold text-brand-700 hover:underline">
              Inherit
            </button>
          )}
        </div>
      </div>
      <div className="mt-1">{children}</div>
    </div>
  );
}
