import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import { useCan } from '@/app/permissions';
import { Combobox } from '@/shared/components/ui/Combobox';
import { Select } from '@/shared/components/ui/Select';
import { Button } from '@/shared/components/ui/Button';
import { ConfirmDialog } from '@/shared/components/feedback/ConfirmDialog';
import { useToast } from '@/shared/components/feedback/Toast';
import { leadsApi } from '@/features/leads/api/leads.api';
import type { WizardApi } from '@/features/bookings/hooks/useBookingWizard';
import type { Lead } from '@/features/leads/types';

const TYPES = ['one-way', 'round-trip', 'local package', 'hourly', 'outstation', 'airport transfer', 'manual/custom'];

export function CustomerSection({ wizard }: { wizard: WizardApi }) {
  const can = useCan();
  const toast = useToast();
  const [selectedLeadId, setSelectedLeadId] = useState<string>('');
  const [pendingLead, setPendingLead] = useState<Lead | null>(null);
  const [confirmOverwrite, setConfirmOverwrite] = useState(false);
  const [converting, setConverting] = useState(false);

  const { data: customers } = useQuery({
    queryKey: ['lookup', 'customers'],
    queryFn: () =>
      api<{ success: boolean; data: { _id: string; name: string; phone: string }[] }>('/customers?page=1&limit=100').then(
        (r) => r.data,
      ),
    enabled: can('customers.view'),
  });

  const { data: leads, refetch: refetchLeads } = useQuery({
    queryKey: ['lookup', 'active-leads'],
    queryFn: () =>
      leadsApi.list({ page: 1 }, 100).then((r) => r.data),
    enabled: can('leads.view'),
  });

  const activeLeads = (leads ?? []).filter(
    (l) => l.status !== 'Lost' && l.status !== 'Cancelled'
  );

  const currentSelectedLead = activeLeads.find((l) => l._id === selectedLeadId) ||
    activeLeads.find((l) => l._id === wizard.state.leadId);

  const applyLead = async (lead: Lead) => {
    if (lead.customerId) {
      wizard.patchFromLead(lead, lead.customerId);
      toast(`Imported trip & customer from lead ${lead.leadNumber}`, 'ok');
    } else {
      // Need auto-convert or manual convert
      wizard.patchFromLead(lead);
      toast(`Imported trip from lead ${lead.leadNumber}. Click 'Auto-Convert to Customer' to link or create customer.`, 'ok');
    }
  };

  const handleLeadSelect = (leadId: string) => {
    setSelectedLeadId(leadId);
    if (!leadId) return;
    const targetLead = activeLeads.find((l) => l._id === leadId);
    if (!targetLead) return;

    if (wizard.isDirty) {
      setPendingLead(targetLead);
      setConfirmOverwrite(true);
    } else {
      applyLead(targetLead);
    }
  };

  const handleAutoConvert = async () => {
    const lead = currentSelectedLead;
    if (!lead) return;
    setConverting(true);
    try {
      const res = await leadsApi.convert(lead._id);
      const newCustId = (res as any)?.customer?._id || res._id;
      wizard.patch({ customerId: newCustId });
      wizard.patchFromLead(lead, newCustId);
      refetchLeads();
      toast(`Lead ${lead.leadNumber} converted and linked!`, 'ok');
    } catch (err: any) {
      toast(err?.message || 'Failed to convert lead to customer', 'danger');
    } finally {
      setConverting(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Import from Active Lead Bar */}
      {can('leads.view') && (
        <div className="rounded-lg border border-brand-200 bg-brand-50/50 p-3.5">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <span className="text-xs font-bold uppercase tracking-wider text-brand-800">
                ⚡ Import from Active Lead (Suggestion 2)
              </span>
              <p className="text-xs text-brand-700">
                Prefill customer, route, schedule & vehicle category directly from CRM prospect inquiries
              </p>
            </div>
            {wizard.state.leadId && (
              <span className="inline-flex items-center rounded-full bg-brand-100 px-2.5 py-0.5 text-xs font-semibold text-brand-800">
                Active Lead: {currentSelectedLead?.leadNumber || wizard.state.leadId}
              </span>
            )}
          </div>

          <div className="mt-2.5 flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="flex-1">
              <Combobox
                label="Active Lead"
                value={selectedLeadId || wizard.state.leadId}
                onChange={handleLeadSelect}
                placeholder="Select or search active CRM lead…"
                options={activeLeads.map((l) => ({
                  value: l._id,
                  label: `${l.leadNumber} · ${l.name} (${l.phone}) · ${[l.pickup, l.drop].filter(Boolean).join(' → ') || l.status}${l.scoreGrade ? ` [${l.scoreGrade}]` : ''}`,
                }))}
              />
            </div>
            {currentSelectedLead && !currentSelectedLead.customerId && !wizard.state.customerId && (
              <Button
                variant="primary"
                onClick={handleAutoConvert}
                loading={converting}
                disabled={!can('leads.edit')}
                className="whitespace-nowrap"
              >
                ⚡ Auto-Convert to Customer
              </Button>
            )}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="bw-type" className="field-label">Booking type</label>
          <Select
            id="bw-type"
            value={wizard.state.bookingType}
            onChange={(v) => wizard.patch({ bookingType: v })}
            options={TYPES.map((t) => ({ value: t, label: t }))}
          />
        </div>
        <div>
          <span className="field-label">Customer {can('customers.view') ? '' : '(no access — optional)'}</span>
          <Combobox
            label="Customer"
            value={wizard.state.customerId}
            onChange={(v) => wizard.patch({ customerId: v })}
            placeholder={can('customers.view') ? 'Search customers…' : 'Customer lookup unavailable'}
            options={(customers ?? []).map((c) => ({ value: c._id, label: `${c.name} · ${c.phone}` }))}
          />
        </div>
      </div>

      <ConfirmDialog
        open={confirmOverwrite}
        onClose={() => {
          setConfirmOverwrite(false);
          setPendingLead(null);
        }}
        title="Overwrite Booking Form?"
        message="You have already entered details in this booking form. Importing this lead will replace the customer, trip, and vehicle details with the lead's information. Do you want to proceed?"
        confirmLabel="Overwrite & Import"
        onConfirm={() => {
          if (pendingLead) {
            applyLead(pendingLead);
          }
          setConfirmOverwrite(false);
          setPendingLead(null);
        }}
      />
    </div>
  );
}
