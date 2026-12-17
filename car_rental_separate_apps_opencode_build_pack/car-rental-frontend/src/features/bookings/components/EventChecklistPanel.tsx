import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from '@/lib/api-client';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { useToast } from '@/shared/components/feedback/Toast';

interface EventChecklistItem {
  id: string;
  label: string;
  done: boolean;
  doneAt?: string;
  doneBy?: string;
}

interface EventChecklistResponse {
  items: EventChecklistItem[];
  progress: { total: number; done: number; percent: number };
  defaults: EventChecklistItem[];
}

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof ApiError ? err.message : fallback;
}

export function EventChecklistPanel({
  bookingId,
  eventVenue,
  guestCount,
}: {
  bookingId: string;
  eventVenue?: string;
  guestCount?: string | number;
}) {
  const toast = useToast();
  const qc = useQueryClient();
  const [newLabel, setNewLabel] = useState('');
  const queryKey = ['event-checklist', bookingId] as const;
  const progressFor = (items: EventChecklistItem[]) => {
    const done = items.filter((item) => item.done).length;
    return {
      total: items.length,
      done,
      percent: items.length > 0 ? Math.round((done / items.length) * 100) : 0,
    };
  };
  const optimisticUpdate = (items: EventChecklistItem[]) => {
    qc.setQueryData<EventChecklistResponse>(queryKey, (prev) => ({
      items,
      progress: progressFor(items),
      defaults: prev?.defaults ?? [],
    }));
  };
  const { data, isLoading, error, refetch } = useQuery({
    queryKey,
    queryFn: () => api<EventChecklistResponse>(`/bookings/${bookingId}/event-checklist`),
  });
  const saveMutation = useMutation({
    mutationFn: (items: EventChecklistItem[]) =>
      api<EventChecklistResponse>(`/bookings/${bookingId}/event-checklist`, {
        method: 'PUT',
        body: { items },
      }),
    onSuccess: (res) => {
      qc.setQueryData(queryKey, res);
      toast('Checklist saved', 'ok');
    },
    onError: (err: unknown) => {
      void qc.invalidateQueries({ queryKey });
      toast(errorMessage(err, 'Could not save checklist'), 'danger');
    },
  });
  const defaultsMutation = useMutation({
    mutationFn: () =>
      api<EventChecklistResponse>(`/bookings/${bookingId}/event-checklist/defaults`, {
        method: 'POST',
        body: {},
      }),
    onSuccess: (res) => {
      qc.setQueryData(queryKey, res);
      toast('Default checklist items added', 'ok');
    },
    onError: (err: unknown) => toast(errorMessage(err, 'Could not load default checklist'), 'danger'),
  });

  const items = data?.items ?? [];
  const progress = data?.progress ?? { total: 0, done: 0, percent: 0 };
  const declareItems = (next: EventChecklistItem[], onSuccess?: () => void) => {
    optimisticUpdate(next);
    saveMutation.mutate(next, onSuccess ? { onSuccess } : undefined);
  };
  const toggle = (id: string, done: boolean) => {
    declareItems(items.map((item) => (item.id === id ? { ...item, done } : item)));
  };
  const remove = (id: string) => {
    declareItems(items.filter((item) => item.id !== id));
  };
  const addItem = () => {
    const label = newLabel.trim();
    if (!label) {
      toast('Enter a checklist item first', 'danger');
      return;
    }
    declareItems([...items, { id: `evt-${Date.now().toString(36)}`, label, done: false }], () =>
      setNewLabel(''),
    );
  };

  return (
    <Card data-testid="event-checklist-panel">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <CardTitle>Wedding &amp; events checklist</CardTitle>
          <p className="mt-1 text-xs text-ink-mute">
            Track planning and on-day tasks for this event.
            {eventVenue ? ` Venue: ${eventVenue}.` : ''}
            {guestCount !== undefined && guestCount !== '' ? ` Guests: ${guestCount}.` : ''}
          </p>
        </div>
        <span
          data-testid="event-checklist-progress"
          className="rounded-full bg-brand-50 px-2.5 py-1 text-xs font-bold text-brand-700"
        >
          {progress.done} of {progress.total} done · {progress.percent}%
        </span>
      </div>
      <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-slate-100">
        <div
          className="h-full rounded-full bg-brand-600 transition-all"
          style={{ width: `${progress.percent}%` }}
        />
      </div>

      {isLoading && <p className="mt-3 text-sm text-ink-mute">Loading checklist…</p>}
      {error && (
        <div className="mt-3 flex items-center justify-between gap-2 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">
          <span>{errorMessage(error, 'Could not load the event checklist')}</span>
          <Button size="sm" variant="secondary" onClick={() => void refetch()}>
            Retry
          </Button>
        </div>
      )}

      {!isLoading && !error && items.length === 0 && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed border-line px-3 py-3 text-sm text-ink-soft">
          <span>No checklist items yet for this event.</span>
          <Button
            size="sm"
            variant="secondary"
            data-testid="event-checklist-defaults"
            loading={defaultsMutation.isPending}
            onClick={() => defaultsMutation.mutate()}
          >
            Load default checklist
          </Button>
        </div>
      )}

      {!isLoading && !error && items.length > 0 && (
        <ul className="mt-3 space-y-2">
          {items.map((item) => (
            <li
              key={item.id}
              data-testid={`event-checklist-item-${item.id}`}
              className="flex items-center justify-between gap-2 rounded-lg border border-line px-3 py-2"
            >
              <label className="flex flex-1 cursor-pointer items-center gap-2.5 text-sm">
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-brand-600"
                  checked={item.done}
                  disabled={saveMutation.isPending}
                  aria-label={item.label}
                  data-testid={`event-checklist-check-${item.id}`}
                  onChange={(event) => toggle(item.id, event.target.checked)}
                />
                <span className={item.done ? 'text-ink-mute line-through' : 'text-ink'}>
                  {item.label}
                </span>
              </label>
              <button
                type="button"
                aria-label={`Remove ${item.label}`}
                disabled={saveMutation.isPending}
                onClick={() => remove(item.id)}
                className="text-xs font-semibold text-danger hover:underline disabled:opacity-50"
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}

      {!isLoading && !error && (
        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-line pt-3">
          <label htmlFor="event-checklist-new" className="sr-only">
            Add checklist item
          </label>
          <Input
            id="event-checklist-new"
            value={newLabel}
            onChange={(event) => setNewLabel(event.target.value)}
            placeholder="Add a checklist item…"
            className="w-64 max-w-full"
          />
          <Button
            size="sm"
            data-testid="event-checklist-add"
            loading={saveMutation.isPending}
            onClick={addItem}
          >
            Add item
          </Button>
          {items.length > 0 && (
            <Button
              size="sm"
              variant="secondary"
              data-testid="event-checklist-defaults"
              loading={defaultsMutation.isPending}
              onClick={() => defaultsMutation.mutate()}
            >
              Add default items
            </Button>
          )}
        </div>
      )}
    </Card>
  );
}
