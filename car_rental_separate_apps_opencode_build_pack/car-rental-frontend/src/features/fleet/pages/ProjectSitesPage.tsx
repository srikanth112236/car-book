import { useEffect, useState } from 'react';
import { FleetPageHeader } from '@/features/fleet/components/FleetHelp';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Modal } from '@/shared/components/ui/Modal';
import { Badge } from '@/shared/components/ui/Badge';
import { Textarea } from '@/shared/components/ui/Textarea';
import { AccessDenied } from '@/shared/components/feedback/AccessDenied';
import { useToast } from '@/shared/components/feedback/Toast';
import { useCan } from '@/app/permissions';
import { useBranchStore } from '@/app/branch-store';
import { api } from '@/lib/api-client';

interface ProjectSite {
  _id: string;
  name: string;
  address?: string;
  contactName?: string;
  contactPhone?: string;
  active?: boolean;
  branchId?: string;
  notes?: string;
}

export function ProjectSitesPage() {
  const can = useCan();
  const toast = useToast();
  const { activeBranchId, branches } = useBranchStore();
  const [sites, setSites] = useState<ProjectSite[]>([]);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<ProjectSite | null>(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    name: '',
    address: '',
    contactName: '',
    contactPhone: '',
    notes: '',
    active: true,
  });

  const load = async () => {
    setLoading(true);
    try {
      const q = activeBranchId && activeBranchId !== 'all' ? `?branchId=${encodeURIComponent(activeBranchId)}` : '';
      const rows = await api<ProjectSite[]>(`/project-sites${q}`);
      setSites(Array.isArray(rows) ? rows : []);
    } catch {
      setSites([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [activeBranchId]);

  if (!can('vehicles.view')) return <AccessDenied permission="vehicles.view" />;

  const openCreate = () => {
    setEditing(null);
    setForm({ name: '', address: '', contactName: '', contactPhone: '', notes: '', active: true });
    setOpen(true);
  };

  const openEdit = (site: ProjectSite) => {
    setEditing(site);
    setForm({
      name: site.name,
      address: site.address ?? '',
      contactName: site.contactName ?? '',
      contactPhone: site.contactPhone ?? '',
      notes: site.notes ?? '',
      active: site.active !== false,
    });
    setOpen(true);
  };

  const save = async () => {
    if (!form.name.trim()) {
      toast('Project site name is required', 'danger');
      return;
    }
    setBusy(true);
    try {
      const body = {
        name: form.name.trim(),
        address: form.address || undefined,
        contactName: form.contactName || undefined,
        contactPhone: form.contactPhone || undefined,
        notes: form.notes || undefined,
        active: form.active,
        branchId: activeBranchId && activeBranchId !== 'all' ? activeBranchId : undefined,
      };
      if (editing) {
        await api(`/project-sites/${editing._id}`, { method: 'PATCH', body });
      } else {
        await api('/project-sites', { method: 'POST', body });
      }
      setOpen(false);
      await load();
      toast('Project site saved', 'ok');
    } catch (e: any) {
      toast(e?.message || 'Could not save project site', 'danger');
    } finally {
      setBusy(false);
    }
  };

  const remove = async (site: ProjectSite) => {
    if (!window.confirm(`Delete project site "${site.name}"? Existing bookings keep their snapshot.`)) return;
    try {
      await api(`/project-sites/${site._id}`, { method: 'DELETE' });
      await load();
      toast('Project site deleted', 'ok');
    } catch (e: any) {
      toast(e?.message || 'Could not delete project site', 'danger');
    }
  };

  const branchName = (id?: string) => branches.find((b) => b.id === id)?.name;

  return (
    <div className="space-y-5">
      <FleetPageHeader
        title="Project sites"
        description="Places away from your branches where equipment is sent — a construction site, a plant, a mine or a warehouse."
        help={{
          title: 'Project sites — what they are',
          intro:
            'A project site is a work location where you deploy equipment such as a JCB, crane or generator. Record it once so bookings can be sent to the right place with the right contact.',
          sections: [
            {
              heading: 'When to add one',
              body: 'Add a site when a customer keeps equipment at their own premises for days or weeks. One-off trips do not need a site.',
            },
            {
              heading: 'Contact person',
              body: 'The person at the site who can receive the equipment and sign the handover. Their phone number appears on the driver’s trip sheet.',
            },
            {
              heading: 'Notes',
              body: 'Gate timings, access roads, safety rules or anything the driver must know before arriving.',
            },
          ],
        }}
        actions={can('vehicles.manage') ? <Button onClick={openCreate}>Add project site</Button> : undefined}
      />

      {loading ? (
        <Card><p className="text-sm text-ink-mute">Loading project sites…</p></Card>
      ) : sites.length === 0 ? (
        <Card>
          <p className="text-sm text-ink-mute">
            No project sites yet. Add sites so equipment and crane bookings can be dispatched to a known location.
          </p>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {sites.map((site) => (
            <Card key={site._id}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <CardTitle>{site.name}</CardTitle>
                  <p className="mt-1 text-xs text-ink-mute">
                    {site.branchId ? branchName(site.branchId) ?? 'Branch' : 'Workspace-wide'}
                    {site.contactName ? ` · ${site.contactName}` : ''}
                    {site.contactPhone ? ` · ${site.contactPhone}` : ''}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Badge tone={site.active === false ? 'danger' : 'ok'}>
                    {site.active === false ? 'Inactive' : 'Active'}
                  </Badge>
                  {can('vehicles.manage') && (
                    <>
                      <Button size="sm" variant="secondary" onClick={() => openEdit(site)}>Edit</Button>
                      <Button size="sm" variant="secondary" onClick={() => void remove(site)}>Delete</Button>
                    </>
                  )}
                </div>
              </div>
              {site.address && <p className="mt-3 text-sm text-ink-soft">{site.address}</p>}
              {site.notes && <p className="mt-1 text-xs text-ink-mute">{site.notes}</p>}
            </Card>
          ))}
        </div>
      )}

      <Modal open={open} onClose={() => setOpen(false)} title={editing ? 'Edit project site' : 'New project site'}>
        <div className="space-y-3">
          <div>
            <label className="field-label">Site name *</label>
            <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Outer Ring Road Metro Phase 2" />
          </div>
          <div>
            <label className="field-label">Address</label>
            <Input value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} placeholder="Plot / village / city" />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="field-label">Site contact</label>
              <Input value={form.contactName} onChange={(e) => setForm({ ...form, contactName: e.target.value })} placeholder="Name" />
            </div>
            <div>
              <label className="field-label">Contact phone</label>
              <Input value={form.contactPhone} onChange={(e) => setForm({ ...form, contactPhone: e.target.value })} placeholder="+91…" />
            </div>
          </div>
          <div>
            <label className="field-label">Notes</label>
            <Textarea rows={3} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="Access restrictions, gate timings, safety notes…" />
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={form.active} onChange={(e) => setForm({ ...form, active: e.target.checked })} />
            Active — can be chosen on new bookings
          </label>
          <Button loading={busy} onClick={() => void save()}>Save project site</Button>
        </div>
      </Modal>
    </div>
  );
}
