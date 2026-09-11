import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useCan } from '@/app/permissions';
import { useConvertLead } from '@/features/leads/hooks/useLeads';
import { Button } from '@/shared/components/ui/Button';
import { ConfirmDialog } from '@/shared/components/feedback/ConfirmDialog';
import type { Lead } from '@/features/leads/types';

export function LeadActions({ lead }: { lead: Lead }) {
  const can = useCan();
  const navigate = useNavigate();
  const [confirming, setConfirming] = useState(false);
  const { mutate, isPending } = useConvertLead();

  return (
    <div className="flex flex-wrap gap-2">
      {can('leads.edit') && !lead.customerId && (
        <>
          <Button variant="secondary" onClick={() => setConfirming(true)}>
            Convert to customer
          </Button>
          <ConfirmDialog
            open={confirming}
            onClose={() => setConfirming(false)}
            title="Convert lead?"
            message={`${lead.name} will become a permanent customer with full history.`}
            confirmLabel="Convert"
            confirming={isPending}
            onConfirm={() =>
              mutate(lead._id, {
                onSuccess: () => {
                  setConfirming(false);
                  navigate('/admin/customers');
                },
              })
            }
          />
        </>
      )}
      {/* Generate quotation with this lead prefilled */}
      <Button
        variant="secondary"
        disabled={!can('quotes.create')}
        title={can('quotes.create') ? 'Generate quotation for this prospect' : 'Needs quotes.create'}
        onClick={() => navigate(`/admin/quotes/new?leadId=${lead._id}`)}
        className="border-brand-300 text-brand-700 hover:bg-brand-50 font-semibold"
      >
        Generate quote
      </Button>

      {/* Direct booking flow through wizard */}
      <Button
        variant="secondary"
        disabled={!can('bookings.create')}
        title={can('bookings.create') ? 'Book this trip directly' : 'Needs bookings.create'}
        onClick={() => navigate(`/admin/bookings/new?leadId=${lead._id}`)}
      >
        Book directly
      </Button>
    </div>
  );
}
