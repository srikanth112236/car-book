import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useCan } from '@/app/permissions';
import { useConvertLead } from '@/features/leads/hooks/useLeads';
import { Button } from '@/shared/components/ui/Button';
import { ConfirmDialog } from '@/shared/components/feedback/ConfirmDialog';
import { ExpressBookingModal } from '@/features/bookings/components/ExpressBookingModal';
import { useToast } from '@/shared/components/feedback/Toast';
import type { Lead } from '@/features/leads/types';

export function LeadActions({ lead }: { lead: Lead }) {
  const can = useCan();
  const navigate = useNavigate();
  const toast = useToast();
  const [confirming, setConfirming] = useState(false);
  const [expressOpen, setExpressOpen] = useState(false);
  const [convertingAndBooking, setConvertingAndBooking] = useState(false);
  const { mutate, isPending } = useConvertLead();

  const handleConvertAndBook = async () => {
    if (lead.customerId) {
      navigate(`/admin/bookings/new?leadId=${lead._id}`);
      return;
    }
    setConvertingAndBooking(true);
    mutate(lead._id, {
      onSuccess: () => {
        setConvertingAndBooking(false);
        toast(`Lead ${lead.leadNumber} converted to customer! Transferring to booking wizard...`, 'ok');
        navigate(`/admin/bookings/new?leadId=${lead._id}`);
      },
      onError: (err: any) => {
        setConvertingAndBooking(false);
        toast(err?.message || 'Conversion failed', 'danger');
      },
    });
  };

  return (
    <div className="flex flex-wrap gap-2">
      {/* 1-Click Convert & Book (Suggestion 1) */}
      <Button
        variant="primary"
        disabled={!can('bookings.create') || convertingAndBooking}
        loading={convertingAndBooking}
        title={can('bookings.create') ? 'Convert lead and step into booking wizard' : 'Needs bookings.create'}
        onClick={handleConvertAndBook}
        className="font-bold shadow-sm"
      >
        ⚡ Convert & Book
      </Button>

      {/* Express Booking Modal (<15 sec) (Suggestion 3) */}
      <Button
        variant="secondary"
        disabled={!can('bookings.create')}
        title={can('bookings.create') ? 'Quick dispatch under 15 seconds' : 'Needs bookings.create'}
        onClick={() => setExpressOpen(true)}
        className="border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100 font-bold"
      >
        🚀 Express Booking
      </Button>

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

      {expressOpen && (
        <ExpressBookingModal
          open={expressOpen}
          onClose={() => setExpressOpen(false)}
          lead={lead}
        />
      )}
    </div>
  );
}
