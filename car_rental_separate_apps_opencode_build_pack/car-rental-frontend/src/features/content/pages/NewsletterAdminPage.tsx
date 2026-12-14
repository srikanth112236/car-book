import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Card } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Badge } from '@/shared/components/ui/Badge';
import { useToast } from '@/shared/components/feedback/Toast';
import { adminContentApi } from '../api/content.api';

function formatDate(value?: string) {
  if (!value) return '—';
  return new Date(value).toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function NewsletterAdminPage() {
  const toast = useToast();
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({
    queryKey: ['admin-content', 'newsletter'],
    queryFn: () => adminContentApi.listSubscribers(),
  });

  const subscribers = data?.data ?? [];

  const remove = useMutation({
    mutationFn: (id: string) => adminContentApi.deleteSubscriber(id),
    onSuccess: async () => {
      toast('Subscriber removed', 'ok');
      await qc.invalidateQueries({ queryKey: ['admin-content', 'newsletter'] });
    },
    onError: (error: unknown) =>
      toast(error instanceof Error ? error.message : 'Could not remove the subscriber', 'danger'),
  });

  const exportCsv = () => {
    const rows = subscribers.map((item) => [item.email, item.source, item.status, item.createdAt ?? '']);
    const csv = [['Email', 'Source', 'Status', 'Subscribed at'], ...rows]
      .map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(','))
      .join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'wheelhouse-newsletter.csv';
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Website · Newsletter"
        description="Email addresses collected from the public website footer."
        actions={
          <Button variant="secondary" onClick={exportCsv} disabled={subscribers.length === 0}>
            Export CSV
          </Button>
        }
      />

      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-[10px] font-bold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-4 py-3">Email</th>
                <th className="px-4 py-3">Source</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Subscribed</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {isLoading && (
                <tr>
                  <td colSpan={5} className="px-4 py-10 text-center text-slate-500">
                    Loading subscribers…
                  </td>
                </tr>
              )}
              {!isLoading && subscribers.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-4 py-12 text-center text-slate-500">
                    No newsletter subscribers yet. The public footer form writes here.
                  </td>
                </tr>
              )}
              {subscribers.map((subscriber) => (
                <tr key={subscriber._id} className="hover:bg-slate-50/70">
                  <td className="px-4 py-4 font-semibold text-slate-900">{subscriber.email}</td>
                  <td className="px-4 py-4 text-slate-600">{subscriber.source}</td>
                  <td className="px-4 py-4">
                    <Badge tone={subscriber.status === 'subscribed' ? 'ok' : 'neutral'}>
                      {subscriber.status}
                    </Badge>
                  </td>
                  <td className="px-4 py-4 text-xs text-slate-500">
                    {formatDate(subscriber.createdAt)}
                  </td>
                  <td className="px-4 py-4 text-right">
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-danger"
                      onClick={() => {
                        if (window.confirm(`Remove ${subscriber.email}?`)) remove.mutate(subscriber._id);
                      }}
                    >
                      Remove
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
