import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import { Card, CardDescription, CardTitle } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Badge } from '@/shared/components/ui/Badge';
import { useToast } from '@/shared/components/feedback/Toast';
import { useRealtime } from '@/lib/socket';

export function DriverTripChatPanel({ bookingId }: { bookingId: string }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [draft, setDraft] = useState('');
  const { data, isLoading } = useQuery({
    queryKey: ['driver', 'booking-messages', bookingId],
    queryFn: () =>
      api<{
        customer: { name: string; phoneMasked: string } | null;
        messages: Array<{ id: string; senderRole: string; senderName: string; message: string; createdAt: string }>;
      }>(`/drivers/me/bookings/${encodeURIComponent(bookingId)}/messages`),
    refetchInterval: 12_000,
    enabled: Boolean(bookingId),
  });
  useRealtime<{ bookingId?: string }>('booking.message', (event) => {
    if (String(event?.bookingId || '') === String(bookingId)) {
      void qc.invalidateQueries({ queryKey: ['driver', 'booking-messages', bookingId] });
    }
  }, Boolean(bookingId));

  const send = useMutation({
    mutationFn: () =>
      api(`/drivers/me/bookings/${encodeURIComponent(bookingId)}/messages`, {
        method: 'POST',
        body: { message: draft.trim() },
      }),
    onSuccess: async () => {
      setDraft('');
      await qc.invalidateQueries({ queryKey: ['driver', 'booking-messages', bookingId] });
    },
    onError: (err: any) => toast(err?.message || 'Could not send message', 'danger'),
  });

  return (
    <Card className="space-y-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <CardTitle>Passenger chat</CardTitle>
          <CardDescription>Masked in-app contact for this trip.</CardDescription>
        </div>
        {data?.customer && (
          <Badge tone="neutral">
            {data.customer.name} · {data.customer.phoneMasked || 'Masked'}
          </Badge>
        )}
      </div>
      <div className="max-h-52 space-y-2 overflow-y-auto rounded-xl border border-slate-200 bg-slate-50 p-2">
        {isLoading && <p className="text-xs text-slate-500">Loading messages…</p>}
        {(data?.messages ?? []).length === 0 && !isLoading && (
          <p className="text-center text-xs text-slate-500">No messages yet.</p>
        )}
        {data?.messages?.map((message) => {
          const mine = message.senderRole === 'driver';
          return (
            <div key={message.id} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
              <div className={`max-w-[85%] rounded-xl px-3 py-2 text-xs ${mine ? 'bg-teal-700 text-white' : 'border border-slate-200 bg-white text-slate-800'}`}>
                <p className="text-[9px] font-bold uppercase opacity-70">{message.senderName}</p>
                <p className="mt-0.5 whitespace-pre-wrap">{message.message}</p>
                <p className="mt-1 text-[9px] opacity-60">{new Date(message.createdAt).toLocaleString('en-IN')}</p>
              </div>
            </div>
          );
        })}
      </div>
      <div className="flex gap-2">
        <Input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Message the passenger…"
          maxLength={2000}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && draft.trim()) send.mutate();
          }}
        />
        <Button onClick={() => send.mutate()} disabled={!draft.trim()} loading={send.isPending}>
          Send
        </Button>
      </div>
    </Card>
  );
}
