import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { Skeleton } from '@/shared/components/feedback/Skeleton';
import { ErrorState } from '@/shared/components/feedback/ErrorState';
import { NotificationTemplateEditor } from '../components/NotificationTemplateEditor';
import {
  notificationTemplatesApi,
  type TemplateChannel,
  type TemplateFieldsInput,
  type TemplateVersionRow,
} from '../api/templates.api';

const CHANNELS: TemplateChannel[] = ['in-app', 'email', 'sms', 'whatsapp', 'push'];

function tupleKey(row: Pick<TemplateVersionRow, 'key' | 'channel' | 'locale'>): string {
  return `${row.key}:${row.channel}:${row.locale}`;
}

export function SuperadminNotificationTemplatesPage() {
  const qc = useQueryClient();
  const [category, setCategory] = useState('');
  const [channel, setChannel] = useState('');
  const [selectedTuple, setSelectedTuple] = useState('');

  const catalog = useQuery({
    queryKey: ['notification-template-catalog'],
    queryFn: () => notificationTemplatesApi.superadmin.catalog(),
    staleTime: 120_000,
  });

  const list = useQuery({
    queryKey: ['notification-templates', 'superadmin', category, channel],
    queryFn: () =>
      notificationTemplatesApi.superadmin.list({
        ...(category ? { category } : {}),
        ...(channel ? { channel } : {}),
      }),
  });

  const rows = useMemo(() => list.data ?? [], [list.data]);
  const categories = useMemo(
    () => [...new Set((catalog.data ?? []).map((item) => item.category))].sort(),
    [catalog.data],
  );

  useEffect(() => {
    if (!rows.length) {
      setSelectedTuple('');
      return;
    }
    if (!rows.some((row) => tupleKey(row) === selectedTuple)) {
      setSelectedTuple(tupleKey(rows[0]));
    }
  }, [rows, selectedTuple]);

  const selected = rows.find((row) => tupleKey(row) === selectedTuple) ?? rows[0] ?? null;

  const refresh = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ['notification-templates', 'superadmin'] }),
      qc.invalidateQueries({ queryKey: ['notification-template-catalog'] }),
    ]);

  const save = useMutation({
    mutationFn: ({ row, fields, status }: { row: TemplateVersionRow; fields: TemplateFieldsInput; status: 'published' | 'draft' }) =>
      notificationTemplatesApi.superadmin.update(row._id || row.id, {
        ...fields,
        status,
      }),
    onSuccess: () => void refresh(),
  });

  const publish = useMutation({
    mutationFn: (row: TemplateVersionRow) => notificationTemplatesApi.superadmin.publish(row._id || row.id),
    onSuccess: () => void refresh(),
  });

  const restore = useMutation({
    mutationFn: (row: TemplateVersionRow) => notificationTemplatesApi.superadmin.restoreDefault(row._id || row.id),
    onSuccess: () => void refresh(),
  });

  if (list.isLoading && !rows.length && !list.error) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }
  if (list.error) return <ErrorState error={list.error} onRetry={() => void list.refetch()} />;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Notification Templates"
        description="Platform-wide defaults for every notification event and channel. Tenants inherit these unless they customise an allowed template."
      />

      <Card className="p-4">
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label htmlFor="tpl-filter-category" className="field-label">
              Category
            </label>
            <select
              id="tpl-filter-category"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="mt-1 h-11 rounded-md border border-line bg-surface px-3 text-sm"
            >
              <option value="">All categories</option>
              {categories.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="tpl-filter-channel" className="field-label">
              Channel
            </label>
            <select
              id="tpl-filter-channel"
              value={channel}
              onChange={(e) => setChannel(e.target.value)}
              className="mt-1 h-11 rounded-md border border-line bg-surface px-3 text-sm"
            >
              <option value="">All channels</option>
              {CHANNELS.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          </div>
          <div className="ml-auto flex items-center gap-2 text-xs text-ink-soft">
            <Badge tone="neutral">{rows.length} templates</Badge>
          </div>
        </div>
      </Card>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
        <Card className="p-4">
          <CardTitle className="text-base">Templates</CardTitle>
          <div className="mt-3 max-h-[70vh] space-y-1.5 overflow-auto pr-1">
            {rows.map((row) => {
              const key = tupleKey(row);
              const active = selected ? tupleKey(selected) === key : false;
              return (
                <button
                  key={key}
                  type="button"
                  data-testid={`tpl-row-${row.key}-${row.channel}`}
                  onClick={() => setSelectedTuple(key)}
                  className={`w-full rounded-lg border px-3 py-2 text-left transition ${
                    active
                      ? 'border-brand-500 bg-brand-50/40'
                      : 'border-line bg-surface hover:border-brand-300'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-xs font-bold text-ink">{row.key}</span>
                    <span className="flex items-center gap-1">
                      <Badge tone="info">{row.channel}</Badge>
                      <Badge tone={row.status === 'published' ? 'ok' : row.status === 'draft' ? 'warn' : 'neutral'}>
                        {row.active ? 'active' : row.status}
                      </Badge>
                    </span>
                  </div>
                  <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-ink-mute">
                    <span>
                      {row.category} · v{row.version} · {row.locale}
                    </span>
                    <span className="truncate">{row.title}</span>
                  </div>
                </button>
              );
            })}
            {!rows.length && (
              <p className="py-6 text-center text-sm text-ink-mute">No templates match these filters.</p>
            )}
          </div>
        </Card>

        <div className="space-y-4">
          {selected && (
            <NotificationTemplateEditor
              key={`${tupleKey(selected)}:${selected.version}:${selected._id || selected.id}`}
              templateKey={selected.key}
              channel={selected.channel}
              locale={selected.locale}
              category={selected.category}
              locked={selected.locked}
              version={selected.version}
              status={selected.active ? 'published' : selected.status}
              initial={{
                title: selected.title,
                body: selected.body,
                htmlBody: selected.htmlBody || '',
                deepLink: selected.deepLink || '',
                dltTemplateId: selected.dltTemplateId || '',
                whatsappTemplateName: selected.whatsappTemplateName || '',
                whatsappLanguage: selected.whatsappLanguage || '',
              }}
              variables={selected.variables || (catalog.data?.find((item) => item.key === selected.key)?.variables ?? [])}
              sampleData={selected.sampleData || (catalog.data?.find((item) => item.key === selected.key)?.sampleData ?? {})}
              canSaveDraft
              onSave={(fields, status) => save.mutateAsync({ row: selected, fields, status: status || 'published' })}
              onPreview={(fields) =>
                notificationTemplatesApi.superadmin.preview(selected._id || selected.id, {
                  ...fields,
                  channel: selected.channel,
                })
              }
              onTestSend={(fields) =>
                notificationTemplatesApi.superadmin.testSend(selected._id || selected.id, {
                  ...fields,
                  channel: selected.channel,
                })
              }
              onPublishDraft={
                selected.status === 'draft' || !selected.active
                  ? () => publish.mutateAsync(selected)
                  : undefined
              }
              onVersions={() => notificationTemplatesApi.superadmin.versions(selected._id || selected.id)}
            />
          )}
          {selected && (
            <div className="flex justify-end">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                loading={restore.isPending}
                data-testid="tpl-restore-default"
                onClick={() => restore.mutateAsync(selected)}
              >
                Restore platform default
              </Button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
