import { useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api-client';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Select } from '@/shared/components/ui/Select';
import { Badge } from '@/shared/components/ui/Badge';
import { FileUpload } from '@/shared/components/ui/FileUpload';
import { useToast } from '@/shared/components/feedback/Toast';
import { assetClassLabel } from '@/features/fleet/fleet-copy';

const LABELS: Record<string, string> = {
  rc: 'Registration certificate (RC)',
  insurance: 'Insurance',
  puc: 'PUC certificate',
  fitness: 'Fitness certificate',
  permit_contract: 'Contract carriage permit',
  permit_national: 'National permit',
  permit_state: 'State permit',
  permit_road_move: 'Road-move permit',
  road_tax: 'Road tax',
  speed_governor: 'Speed governor',
  gps: 'AIS-140 GPS',
  operator_cert: 'Operator certification',
  rigger_cert: 'Rigger certification',
  site_safety: 'Site safety certificate',
};

function docFor(vehicle: any, key: string) {
  const compliance = vehicle.compliance ?? {};
  if (compliance[key] && typeof compliance[key] === 'object') return compliance[key];
  if (key === 'gps') return compliance.gpsDevice ?? compliance.gps;
  const permits: any[] = Array.isArray(compliance.permits) ? compliance.permits : [];
  const map: Record<string, string[]> = {
    permit_contract: ['contract', 'contract_carriage'],
    permit_national: ['national'],
    permit_state: ['state'],
    permit_road_move: ['road_move'],
  };
  if (key.startsWith('permit_')) {
    return permits.find((p) => (map[key] ?? [key]).includes(String(p?.type || '').toLowerCase())) ?? null;
  }
  return null;
}

export function AssetCompliancePanel({ vehicle, onSaved }: { vehicle: any; onSaved?: () => void }) {
  const toast = useToast();
  const [required, setRequired] = useState<string[]>([]);
  const [type, setType] = useState<string>('');
  const [number, setNumber] = useState('');
  const [provider, setProvider] = useState('');
  const [expiry, setExpiry] = useState('');
  const [fileRef, setFileRef] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void api<any>(`/asset-classes/${vehicle.assetClass || 'car'}`)
      .then((def) => {
        if (cancelled) return;
        const docs: string[] = def?.requiredCompliance ?? [];
        setRequired(docs);
        setType(docs[0] ?? 'insurance');
      })
      .catch(() => setRequired([]));
    return () => {
      cancelled = true;
    };
  }, [vehicle.assetClass]);

  const rows = useMemo(() => {
    const now = Date.now();
    return required.map((key) => {
      const doc = docFor(vehicle, key);
      const raw = doc?.validTo ?? doc?.expiry ?? doc?.expiresAt;
      const exp = raw ? new Date(raw).getTime() : null;
      let state: 'missing' | 'expired' | 'expiring' | 'ok' = 'missing';
      if (doc) {
        if (!exp) state = 'expired';
        else if (exp < now) state = 'expired';
        else if (exp < now + 30 * 86400000) state = 'expiring';
        else state = 'ok';
      }
      return { key, doc, exp, state };
    });
  }, [required, vehicle.compliance]);

  const blocked = rows.some((r) => r.state === 'missing' || r.state === 'expired');

  const save = async () => {
    if (!type) return;
    setBusy(true);
    try {
      await api(`/vehicles/${vehicle._id}/compliance`, {
        method: 'POST',
        body: {
          type,
          number: number || undefined,
          provider: provider || undefined,
          policyNo: provider ? number || undefined : undefined,
          expiry: expiry || undefined,
          validTo: expiry || undefined,
          fileRef: fileRef || undefined,
        },
      });
      toast('Compliance document saved', 'ok');
      setNumber('');
      setProvider('');
      setExpiry('');
      setFileRef('');
      onSaved?.();
    } catch (e: any) {
      toast(e?.message || 'Could not save document', 'danger');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
      <Card>
        <CardTitle>Compliance status</CardTitle>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Badge tone={blocked ? 'danger' : rows.some((r) => r.state === 'expiring') ? 'warn' : 'ok'}>
            {blocked ? 'Dispatch blocked' : rows.some((r) => r.state === 'expiring') ? 'Renewal due soon' : 'Compliant'}
          </Badge>
          <span className="text-xs text-ink-mute">Type: {assetClassLabel(vehicle.assetClass)}</span>
        </div>
        <ul className="mt-3 space-y-2">
          {rows.map((r) => (
            <li key={r.key} className="rounded-md border border-line p-3 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold">{LABELS[r.key] || r.key}</span>
                <Badge
                  tone={r.state === 'ok' ? 'ok' : r.state === 'expiring' ? 'warn' : 'danger'}
                >
                  {r.state === 'missing' ? 'Missing' : r.state === 'expired' ? 'Expired' : r.state === 'expiring' ? 'Expiring' : 'Valid'}
                </Badge>
                <span className="ml-auto text-xs text-ink-mute">
                  {r.doc?.number || r.doc?.policyNo || ''}
                </span>
              </div>
              <div className="mt-1 text-xs text-ink-soft">
                {r.exp ? `Valid to ${new Date(r.exp).toLocaleDateString()}` : 'No expiry recorded'}
                {r.doc?.fileRef ? ' · file attached' : ''}
              </div>
            </li>
          ))}
          {rows.length === 0 && <li className="text-sm text-ink-mute">No required documents configured for this class.</li>}
        </ul>
      </Card>

      <Card>
        <CardTitle>Add / renew document</CardTitle>
        <div className="mt-3 space-y-2">
          <Select
            value={type}
            onChange={(v) => setType(v)}
            options={(required.length ? required : Object.keys(LABELS)).map((k) => ({
              value: k,
              label: LABELS[k] || k,
            }))}
          />
          <Input placeholder="Document / policy number" value={number} onChange={(e) => setNumber(e.target.value)} />
          <Input placeholder="Provider / issuer" value={provider} onChange={(e) => setProvider(e.target.value)} />
          <Input type="date" value={expiry} onChange={(e) => setExpiry(e.target.value)} />
          <FileUpload label="Attach scan (PDF/JPG/PNG)" onUploaded={(f) => setFileRef(f.fileRef ?? f.url)} />
          <Button size="sm" loading={busy} onClick={() => void save()}>
            Save document
          </Button>
        </div>
      </Card>
    </div>
  );
}
