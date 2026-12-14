import { useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api-client';
import { useBranchStore } from '@/app/branch-store';
import { useAllVehicles } from '@/features/fleet/hooks/useFleet';
import { FleetPageHeader } from '@/features/fleet/components/FleetHelp';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Select } from '@/shared/components/ui/Select';
import { Badge } from '@/shared/components/ui/Badge';
import { Textarea } from '@/shared/components/ui/Textarea';
import { useToast } from '@/shared/components/feedback/Toast';

const CLASS_OPTIONS = [
  ['car', 'Cars'],
  ['bike', 'Bikes'],
  ['threeWheeler', 'Autos'],
  ['tempo', 'Tempo'],
  ['bus', 'Buses'],
  ['truck', 'Trucks'],
  ['trailer', 'Trailers'],
  ['jcb', 'JCB'],
  ['crane', 'Cranes'],
  ['equipment', 'Equipment'],
] as const;

const classWords = (value?: string) => CLASS_OPTIONS.find(([code]) => code === value)?.[1] ?? 'All vehicles';

const DOC_WORDS: Record<string, string> = {
  rc: 'Registration certificate',
  insurance: 'Insurance',
  puc: 'Pollution certificate',
  fitness: 'Fitness certificate',
  permit: 'Permit',
  road_tax: 'Road tax',
  tax: 'Road tax',
};
const docWords = (value?: string) => DOC_WORDS[String(value || '').toLowerCase()] ?? 'Document';

const TASK_STATUS: Record<string, string> = {
  pending: 'To do',
  escalated: 'Overdue',
  done: 'Done',
  acknowledged: 'In progress',
};
const CLAIM_STATUS: Record<string, string> = {
  filed: 'Submitted',
  settled: 'Paid out',
  rejected: 'Rejected',
  under_review: 'Being reviewed',
};

export function ComplianceCenterPage() {
  const toast = useToast();
  const { activeBranchId } = useBranchStore();
  const { data: paged } = useAllVehicles(activeBranchId);
  const vehicles = paged?.data ?? [];

  // Only offer asset classes this workspace actually owns. Until a vehicle is
  // added, show every class so setup is still possible.
  const ownedClassOptions = useMemo(() => {
    const owned = new Set(
      (vehicles as any[])
        .map((vehicle) => String(vehicle.assetClass || 'car').toLowerCase())
        .filter(Boolean),
    );
    if (owned.size === 0) return CLASS_OPTIONS.map(([value, label]) => ({ value, label }));
    return CLASS_OPTIONS.filter(([value]) => owned.has(value.toLowerCase())).map(([value, label]) => ({
      value: String(value),
      label,
    }));
  }, [vehicles]);
  const [summary, setSummary] = useState<any>(null);
  const [templates, setTemplates] = useState<any[]>([]);
  const [tasks, setTasks] = useState<any[]>([]);
  const [rules, setRules] = useState<any[]>([]);
  const [claims, setClaims] = useState<any[]>([]);
  const [auditPacks, setAuditPacks] = useState<any[]>([]);
  const [inspectionTemplates, setInspectionTemplates] = useState<any[]>([]);
  const [inspectionForm, setInspectionForm] = useState({
    name: '',
    assetClass: 'car',
    items: '[{"key":"odometerKm","label":"Odometer","required":true,"type":"number"}]',
  });
  const [editingInspectionId, setEditingInspectionId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [templateForm, setTemplateForm] = useState({ assetClass: 'car', requiredDocs: 'rc,insurance,puc', alertDays: '30', blockDispatch: true });
  const [ruleForm, setRuleForm] = useState({ assetClass: 'car', licencePatterns: 'LMV', requiredCertifications: '', requireBadge: false });
  const [claimForm, setClaimForm] = useState({ vehicleId: '', insurer: '', claimedAmount: '', status: 'filed' });

  const q = activeBranchId && activeBranchId !== 'all' ? `?branchId=${encodeURIComponent(activeBranchId)}` : '';
  const load = async () => {
    try {
      const [s, t, r, c, i, packs] = await Promise.all([
        api<any>(`/compliance/summary${q}`),
        api<any[]>(`/compliance/templates${q}`),
        api<any[]>(`/compliance/qualification-rules${q}`),
        api<any[]>(`/insurance-claims${q}`),
        api<any[]>(`/inspections/templates`).catch(() => []),
        api<any[]>(`/compliance/audit-packs${q}`).catch(() => []),
      ]);
      setSummary(s?.summary ?? null);
      setTemplates(t ?? []);
      setRules(r ?? []);
      setClaims(c ?? []);
      setInspectionTemplates(i ?? []);
      setAuditPacks(packs ?? []);
      await loadTasks();
    } catch (err: any) {
      toast(err?.message || 'Failed to load compliance center', 'danger');
    }
  };
  const loadTasks = async () => {
    try {
      setTasks((await api<any[]>(`/compliance/renewal-tasks${q}`)) ?? []);
    } catch {
      setTasks([]);
    }
  };

  useEffect(() => {
    void load();
  }, [activeBranchId]);

  const saveTemplate = async () => {
    setBusy(true);
    try {
      await api('/compliance/templates', {
        method: 'POST',
        body: {
          assetClass: templateForm.assetClass,
          requiredDocs: templateForm.requiredDocs.split(',').map((v) => v.trim()).filter(Boolean),
          alertDays: Number(templateForm.alertDays) || 30,
          blockDispatch: templateForm.blockDispatch,
          branchId: activeBranchId !== 'all' ? activeBranchId : undefined,
        },
      });
      toast('Compliance template saved', 'ok');
      await load();
    } catch (err: any) {
      toast(err?.message || 'Failed to save template', 'danger');
    } finally { setBusy(false); }
  };

  const seedComplianceTemplates = async () => {
    setBusy(true);
    try {
      const result = await api<any>('/compliance/templates/seed-defaults', { method: 'POST' });
      toast(`Added ${result.created} starter rule(s) for your vehicle classes`, 'ok');
      await load();
    } catch (err: any) {
      toast(err?.message || 'Failed to add starter rules', 'danger');
    } finally { setBusy(false); }
  };

  const generateTasks = async () => {
    setBusy(true);
    try {
      const res = await api<any>('/compliance/renewal-tasks/generate', { method: 'POST', body: { days: 30 } });
      toast(`Renewal tasks: ${res.created} created, ${res.existing} existing`, 'ok');
      await loadTasks();
    } catch (err: any) {
      toast(err?.message || 'Failed to generate renewal tasks', 'danger');
    } finally { setBusy(false); }
  };

  const updateTask = async (task: any, status: string) => {
    try {
      await api(`/compliance/renewal-tasks/${task._id}`, { method: 'PATCH', body: { status } });
      toast('Renewal task updated', 'ok');
      await loadTasks();
    } catch (err: any) {
      toast(err?.message || 'Failed to update task', 'danger');
    }
  };

  const assignTaskOwner = async (task: any) => {
    const owner = window.prompt('Owner email for this renewal', task.owner || '');
    if (owner === null) return;
    try {
      await api(`/compliance/renewal-tasks/${task._id}`, {
        method: 'PATCH',
        body: { owner: owner.trim() },
      });
      toast('Renewal owner assigned', 'ok');
      await loadTasks();
    } catch (err: any) {
      toast(err?.message || 'Failed to assign owner', 'danger');
    }
  };

  const saveRule = async () => {
    setBusy(true);
    try {
      await api('/compliance/qualification-rules', {
        method: 'POST',
        body: {
          assetClass: ruleForm.assetClass,
          licencePatterns: ruleForm.licencePatterns.split(',').map((v) => v.trim()).filter(Boolean),
          requiredCertifications: ruleForm.requiredCertifications.split(',').map((v) => v.trim()).filter(Boolean),
          requireBadge: ruleForm.requireBadge,
          branchId: activeBranchId !== 'all' ? activeBranchId : undefined,
        },
      });
      toast('Driver qualification rule saved', 'ok');
      await load();
    } catch (err: any) {
      toast(err?.message || 'Failed to save qualification rule', 'danger');
    } finally { setBusy(false); }
  };

  const createClaim = async () => {
    if (!claimForm.vehicleId) {
      toast('Select a vehicle', 'danger');
      return;
    }
    setBusy(true);
    try {
      await api('/insurance-claims', {
        method: 'POST',
        body: {
          vehicleId: claimForm.vehicleId,
          insurer: claimForm.insurer || undefined,
          claimedAmount: Number(claimForm.claimedAmount) || 0,
          status: claimForm.status,
        },
      });
      toast('Insurance claim filed', 'ok');
      setClaimForm({ vehicleId: '', insurer: '', claimedAmount: '', status: 'filed' });
      await load();
    } catch (err: any) {
      toast(err?.message || 'Failed to create claim', 'danger');
    } finally { setBusy(false); }
  };

  const settleClaim = async (claim: any) => {
    const approved = Number(
      window.prompt('Approved settlement amount (INR)', String(claim.approvedAmount || claim.claimedAmount || 0)) || 0,
    );
    if (!approved || approved <= 0) return;
    const reference = window.prompt('Insurer settlement reference (optional)', claim.settlementRef || '') || '';
    try {
      await api(`/insurance-claims/${claim._id}`, {
        method: 'PATCH',
        body: { status: 'settled', approvedAmount: approved, settlementRef: reference },
      });
      toast('Claim settled and posted to the insurance recovery ledger', 'ok');
      await load();
    } catch (err: any) {
      toast(err?.message || 'Failed to settle claim', 'danger');
    }
  };

  const seedInspectionTemplates = async () => {
    setBusy(true);
    try {
      const result = await api<any>('/inspections/templates/seed-defaults', { method: 'POST' });
      toast(`Seeded ${result.created} inspection template(s)`, 'ok');
      await load();
    } catch (err: any) {
      toast(err?.message || 'Failed to seed inspection templates', 'danger');
    } finally { setBusy(false); }
  };

  const saveInspectionTemplate = async () => {
    if (!inspectionForm.name.trim()) {
      toast('Template name is required', 'danger');
      return;
    }
    let items: any[];
    try {
      items = JSON.parse(inspectionForm.items);
      if (!Array.isArray(items)) throw new Error('items must be an array');
    } catch {
      toast('Items must be a valid JSON array', 'danger');
      return;
    }
    setBusy(true);
    try {
      if (editingInspectionId) {
        await api(`/inspections/templates/${editingInspectionId}`, {
          method: 'PATCH',
          body: {
            name: inspectionForm.name,
            assetClass: inspectionForm.assetClass,
            items,
            active: true,
          },
        });
        toast('Inspection template updated', 'ok');
      } else {
        await api('/inspections/templates', {
          method: 'POST',
          body: {
            name: inspectionForm.name,
            assetClass: inspectionForm.assetClass,
            version: 'v1',
            items,
            active: true,
          },
        });
        toast('Inspection template created', 'ok');
      }
      setInspectionForm({ ...inspectionForm, name: '' });
      setEditingInspectionId(null);
      await load();
    } catch (err: any) {
      toast(err?.message || 'Failed to save inspection template', 'danger');
    } finally { setBusy(false); }
  };

  const editInspectionTemplate = (template: any) => {
    setEditingInspectionId(String(template._id));
    setInspectionForm({
      name: template.name || '',
      assetClass: template.assetClass || 'car',
      items: JSON.stringify(template.items || [], null, 2),
    });
  };

  const publishInspectionTemplate = async (template: any) => {
    setBusy(true);
    try {
      const next = await api<any>(`/inspections/templates/${template._id}/publish`, { method: 'POST' });
      toast(`Published ${next.version}`, 'ok');
      await load();
    } catch (err: any) {
      toast(err?.message || 'Failed to publish template version', 'danger');
    } finally { setBusy(false); }
  };

  const downloadAuditPack = async () => {
    try {
      const pack = await api<any>(`/compliance/audit-pack${q}`);
      const blob = new Blob([JSON.stringify(pack, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `compliance-audit-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      toast(`Compliance audit pack ${pack.packId || ''} downloaded and sealed`, 'ok');
      await load();
    } catch (err: any) {
      toast(err?.message || 'Failed to generate audit pack', 'danger');
    }
  };

  const toggleLegalHold = async (pack: any) => {
    const next = !pack.legalHold;
    const reason = next ? window.prompt('Legal hold reason', 'Regulatory / audit hold') || 'Legal hold' : '';
    setBusy(true);
    try {
      await api(`/compliance/audit-packs/${pack._id}/legal-hold`, {
        method: 'POST',
        body: { legalHold: next, reason },
      });
      toast(next ? 'Legal hold applied' : 'Legal hold released', 'ok');
      await load();
    } catch (err: any) {
      toast(err?.message || 'Could not update legal hold', 'danger');
    } finally { setBusy(false); }
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto p-6">
      <FleetPageHeader
        title="Paperwork and safety"
        description="Make sure every vehicle has valid papers and every driver is allowed to drive it, and keep proof ready for an inspection."
        help={{
          title: 'Paperwork and safety — how this page works',
          intro:
            'Vehicles cannot go out without the right papers, and drivers need the right licence. This page sets those rules and tracks renewals.',
          sections: [
            {
              heading: 'Required papers',
              body: 'Choose which papers each kind of vehicle must have (registration, insurance, pollution, fitness, permit). Tick “stop dispatch” to block a vehicle that is missing one.',
            },
            {
              heading: 'Renewal tasks',
              body: 'When a paper is close to expiry, create a task so someone owns the renewal. Mark it done once the new paper is uploaded to the vehicle.',
            },
            {
              heading: 'Driver rules',
              body: 'Decide which licence and training a driver must hold for each vehicle type. Drivers who do not match cannot be assigned.',
            },
            {
              heading: 'Audit pack',
              body: 'Download a dated snapshot of your papers and rules. It is sealed so it cannot be changed and is kept for seven years, which auditors accept.',
            },
          ],
        }}
        actions={<Button variant="secondary" loading={busy} onClick={() => void downloadAuditPack()}>Download proof pack</Button>}
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          ['Vehicles', summary?.total ?? 0],
          ['Cannot go out', summary?.blocked ?? 0],
          ['Papers expiring', summary?.expiring ?? 0],
          ['All good', summary?.compliant ?? 0],
        ].map(([label, value]) => (
          <Card key={String(label)}>
            <div className="text-[10px] font-bold uppercase tracking-wider text-ink-mute">{label}</div>
            <div className="mt-1 text-2xl font-bold text-ink">{value}</div>
          </Card>
        ))}
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card>
          <CardTitle>Papers needed for each vehicle type</CardTitle>
          <div className="mt-3 space-y-2">
            <Select value={templateForm.assetClass} onChange={(v) => setTemplateForm({ ...templateForm, assetClass: v })} options={ownedClassOptions} />
            <Input
              placeholder="Papers, comma separated: rc, insurance, puc, fitness, permit"
              value={templateForm.requiredDocs}
              onChange={(e) => setTemplateForm({ ...templateForm, requiredDocs: e.target.value })}
            />
            <Input
              type="number"
              placeholder="Warn this many days before expiry (e.g. 30)"
              value={templateForm.alertDays}
              onChange={(e) => setTemplateForm({ ...templateForm, alertDays: e.target.value })}
            />
            <label className="flex items-center gap-2 text-xs font-semibold text-ink-soft">
              <input type="checkbox" checked={templateForm.blockDispatch} onChange={(e) => setTemplateForm({ ...templateForm, blockDispatch: e.target.checked })} />
              Stop the vehicle going out while a paper is missing or expired
            </label>
            <Button size="sm" variant="secondary" loading={busy} onClick={() => void seedComplianceTemplates()}>Add starter rules</Button>
            <Button size="sm" loading={busy} onClick={() => void saveTemplate()}>Save rule</Button>
          </div>
          <ul className="mt-4 space-y-2 text-sm">
            {templates.map((t) => (
              <li key={t._id} className="rounded-lg border border-line p-2">
                <strong className="text-ink">{classWords(t.assetClass)}</strong>
                <span className="text-ink-soft"> · {(t.requiredDocs || []).map(docWords).join(', ') || 'No papers required'}</span>
                <span className="text-ink-mute"> · {t.blockDispatch ? 'blocks dispatch' : 'warning only'}</span>
              </li>
            ))}
            {templates.length === 0 && <li className="text-ink-mute">No rules yet. Add one above.</li>}
          </ul>
        </Card>

        <Card>
          <CardTitle>Which driver can drive what</CardTitle>
          <div className="mt-3 space-y-2">
            <Select value={ruleForm.assetClass} onChange={(v) => setRuleForm({ ...ruleForm, assetClass: v })} options={ownedClassOptions} />
            <Input
              placeholder="Licence types, comma separated (e.g. LMV, HMV)"
              value={ruleForm.licencePatterns}
              onChange={(e) => setRuleForm({ ...ruleForm, licencePatterns: e.target.value })}
            />
            <Input
              placeholder="Training required, comma separated (optional)"
              value={ruleForm.requiredCertifications}
              onChange={(e) => setRuleForm({ ...ruleForm, requiredCertifications: e.target.value })}
            />
            <label className="flex items-center gap-2 text-xs font-semibold text-ink-soft">
              <input type="checkbox" checked={ruleForm.requireBadge} onChange={(e) => setRuleForm({ ...ruleForm, requireBadge: e.target.checked })} />
              Driver must have a valid ID badge
            </label>
            <Button size="sm" loading={busy} onClick={() => void saveRule()}>Save driver rule</Button>
          </div>
          <ul className="mt-4 space-y-2 text-sm">
            {rules.map((r) => (
              <li key={r._id} className="rounded-lg border border-line p-2">
                <strong className="text-ink">{classWords(r.assetClass)}</strong>
                <span className="text-ink-soft"> · licence {(r.licencePatterns || []).join(' / ') || 'any'}</span>
                {r.requiredCertifications?.length ? (
                  <span className="text-ink-soft"> · training {r.requiredCertifications.join(', ')}</span>
                ) : null}
              </li>
            ))}
            {rules.length === 0 && <li className="text-ink-mute">No driver rules yet. Add one above.</li>}
          </ul>
        </Card>
      </div>

      <Card>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle>Renewals to do ({tasks.length})</CardTitle>
          <Button size="sm" loading={busy} onClick={() => void generateTasks()}>Create tasks for expiring papers</Button>
        </div>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-line text-[10px] uppercase tracking-wide text-ink-mute">
              <tr><th className="py-2 pr-3">Vehicle</th><th className="py-2 pr-3">Paper</th><th className="py-2 pr-3">Due</th><th className="py-2 pr-3">Owner</th><th className="py-2 pr-3">Status</th><th className="py-2">Action</th></tr>
            </thead>
            <tbody className="divide-y divide-line">
              {tasks.map((t) => (
                <tr key={t._id}>
                  <td className="py-2 pr-3 font-semibold text-ink">{t.assetLabel || 'Vehicle'}</td>
                  <td className="py-2 pr-3 text-ink-soft">{docWords(t.docType)}</td>
                  <td className="py-2 pr-3 text-xs text-ink-soft">{t.dueAt ? new Date(t.dueAt).toLocaleDateString() : '—'}</td>
                  <td className="py-2 pr-3 text-xs text-ink-soft">
                    {t.owner ? <span className="font-semibold">{t.owner}</span> : <span className="text-slate-400">Unassigned</span>}
                  </td>
                  <td className="py-2 pr-3">
                    <Badge tone={t.status === 'escalated' ? 'danger' : t.status === 'done' ? 'ok' : 'warn'}>
                      {TASK_STATUS[t.status] ?? 'To do'}
                    </Badge>
                  </td>
                  <td className="py-2">
                    <div className="flex flex-wrap gap-2">
                      <Button size="sm" variant="secondary" onClick={() => void assignTaskOwner(t)}>Assign owner</Button>
                      {t.status !== 'done' && <Button size="sm" variant="secondary" onClick={() => void updateTask(t, 'done')}>Mark done</Button>}
                    </div>
                  </td>
                </tr>
              ))}
              {tasks.length === 0 && <tr><td colSpan={5} className="py-6 text-center text-ink-mute">No renewals to do. Everything is up to date.</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>

      <Card>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle>Inspection checklists ({inspectionTemplates.length})</CardTitle>
          <Button size="sm" loading={busy} onClick={() => void seedInspectionTemplates()}>Add starter checklists</Button>
        </div>
        <div className="mt-3 grid gap-2 text-sm lg:grid-cols-3">
          <Input placeholder="Checklist name, e.g. Car handover" value={inspectionForm.name} onChange={(e) => setInspectionForm({ ...inspectionForm, name: e.target.value })} />
          <Select
            value={inspectionForm.assetClass}
            onChange={(v) => setInspectionForm({ ...inspectionForm, assetClass: v })}
            options={ownedClassOptions}
          />
          <Button size="sm" loading={busy} onClick={() => void saveInspectionTemplate()}>{editingInspectionId ? 'Save changes' : 'Add checklist'}</Button>
        </div>
        <p className="mt-2 text-xs text-ink-mute">Each line in the box is one check. Staff tick them during a handover.</p>
        <Textarea className="mt-2" rows={4} value={inspectionForm.items} onChange={(e) => setInspectionForm({ ...inspectionForm, items: e.target.value })} />
        <ul className="mt-3 grid gap-2 text-sm sm:grid-cols-2 lg:grid-cols-3">
          {inspectionTemplates.map((template) => (
            <li key={template._id} className="rounded-lg border border-line p-2">
              <div className="flex items-center justify-between gap-2">
                <div className="font-semibold text-ink">{template.name}</div>
                <Badge tone={template.active ? 'ok' : 'neutral'}>{template.version || 'v1'}{template.active ? '' : ' · old'}</Badge>
              </div>
              <div className="text-xs text-ink-mute">
                {classWords(template.assetClass)} · {template.items?.filter((i: any) => i.required).length || 0} required check(s)
              </div>
              <div className="mt-2 flex flex-wrap gap-2">
                <Button size="sm" variant="secondary" onClick={() => editInspectionTemplate(template)}>Edit</Button>
                {template.active && (
                  <Button size="sm" variant="secondary" loading={busy} onClick={() => void publishInspectionTemplate(template)}>
                    Publish new version
                  </Button>
                )}
              </div>
            </li>
          ))}
          {inspectionTemplates.length === 0 && <li className="text-ink-mute">No checklists yet.</li>}
        </ul>
      </Card>

      <Card>
        <CardTitle>Saved proof packs ({auditPacks.length})</CardTitle>
        <p className="mt-1 text-sm text-ink-soft">
          Each pack is a dated copy of your papers and rules that cannot be changed afterwards. Keep it for inspections and audits.
        </p>
        <div className="mt-3 space-y-2 text-sm">
          {auditPacks.map((pack, index) => (
            <div key={pack._id} className="rounded-lg border border-line p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-ink">Proof pack {index + 1}</span>
                <Badge tone={pack.legalHold ? 'danger' : 'neutral'}>
                  {pack.legalHold ? 'Kept for a legal case' : 'Stored safely'}
                </Badge>
              </div>
              <div className="mt-1 text-xs text-ink-mute">
                Created by {pack.generatedBy || 'your team'} · {pack.generatedAt ? new Date(pack.generatedAt).toLocaleString() : '—'} · kept until{' '}
                {pack.retentionUntil ? new Date(pack.retentionUntil).toLocaleDateString() : '—'}
              </div>
              {pack.legalHoldReason && <div className="mt-1 text-xs text-danger">{pack.legalHoldReason}</div>}
              <Button size="sm" variant="secondary" className="mt-2" loading={busy} onClick={() => void toggleLegalHold(pack)}>
                {pack.legalHold ? 'Release from legal hold' : 'Keep for a legal case'}
              </Button>
            </div>
          ))}
          {auditPacks.length === 0 && <div className="text-ink-mute">No proof packs yet. Use “Download proof pack”.</div>}
        </div>
      </Card>

      <Card>
        <CardTitle>Insurance claims ({claims.length})</CardTitle>
        <div className="mt-3 grid gap-2 sm:grid-cols-4">
          <Select value={claimForm.vehicleId} onChange={(v) => setClaimForm({ ...claimForm, vehicleId: v })} options={vehicles.map((v: any) => ({ value: v._id, label: v.registrationNumber }))} placeholder="Which vehicle?" />
          <Input placeholder="Insurance company" value={claimForm.insurer} onChange={(e) => setClaimForm({ ...claimForm, insurer: e.target.value })} />
          <Input type="number" placeholder="Amount claimed (₹)" value={claimForm.claimedAmount} onChange={(e) => setClaimForm({ ...claimForm, claimedAmount: e.target.value })} />
          <Button size="sm" loading={busy} onClick={() => void createClaim()}>Record claim</Button>
        </div>
        <ul className="mt-4 space-y-2 text-sm">
          {claims.map((c) => (
            <li key={c._id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line p-2">
              <span className="text-ink">
                <strong>{c.claimNumber}</strong> · {c.vehicles?.registrationNumber || 'Vehicle'} · {c.insurer || 'Insurance company pending'}
              </span>
              <span className="text-ink-soft">
                ₹{Number(c.claimedAmount || 0).toLocaleString('en-IN')} ·{' '}
                <Badge tone={c.status === 'settled' ? 'ok' : c.status === 'rejected' ? 'danger' : 'warn'}>
                  {CLAIM_STATUS[c.status] ?? 'In progress'}
                </Badge>
                {c.status === 'settled' && (
                  <span className="ml-2 text-xs font-semibold text-emerald-700">
                    settled ₹{Number(c.settledAmount || c.approvedAmount || 0).toLocaleString('en-IN')}
                  </span>
                )}
              </span>
              {c.status !== 'settled' && c.status !== 'rejected' && (
                <Button size="sm" variant="secondary" onClick={() => void settleClaim(c)}>Settle claim</Button>
              )}
            </li>
          ))}
          {claims.length === 0 && <li className="text-ink-mute">No insurance claims recorded.</li>}
        </ul>
      </Card>
    </div>
  );
}
