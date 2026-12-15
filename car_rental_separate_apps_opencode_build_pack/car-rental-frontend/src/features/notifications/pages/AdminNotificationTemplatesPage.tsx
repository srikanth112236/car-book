import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Badge } from '@/shared/components/ui/Badge';
import { Skeleton } from '@/shared/components/feedback/Skeleton';
import { ErrorState } from '@/shared/components/feedback/ErrorState';
import { NotificationTemplateEditor } from '../components/NotificationTemplateEditor';
import {
  notificationTemplatesApi,
  type TemplateChannel,
  type TemplateFieldsInput,
  type TenantTemplateRow,
} from '../api/templates.api';

const CHANNELS: TemplateChannel[] = ['in-app', 'email', 'sms', 'whatsapp', 'push'];

function tupleKey(row: Pick<TenantTemplateRow, 'key' | 'channel' | 'locale'>): string {
  return `${row.key}:${row.channel}:${row.locale}`;
}

export function AdminNotificationTemplatesPage() {
  const qc = useQueryClient();
  const [category, setCategory] = useState('');
  const [channel, setChannel] = useState('');
  const [selectedTuple, setSelectedTuple] = useState('');

  const list = useQuery({
    queryKey: ['notification-templates', 'tenant', category, channel],
    queryFn: () =>
      notificationTemplatesApi.tenant.list({
        ...(category ? { category } : {}),
        ...(channel ? { channel } : {}),
      }),
  });

  const rows = useMemo(() => list.data ?? [], [list.data]);
  const categories = useMemo(
    () => [...new Set(rows.map((row) => row.category))].sort(),
    [rows],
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
    qc.invalidateQueries({ queryKey: ['notification-templates', 'tenant'] });

  const save = useMutation({
    mutationFn: ({ row, fields, status }: { row: TenantTemplateRow; fields: TemplateFieldsInput; status: 'published' | 'draft' }) =>
      notificationTemplatesApi.tenant.save(row.key, {
        ...fields,
        channel: row.channel,
        locale: row.locale,
        status,
      }),
    onSuccess: () => void refresh(),
  });

  const reset = useMutation({
    mutationFn: (row: TenantTemplateRow) =>
      notificationTemplatesApi.tenant.reset(row.key, { channel: row.channel, locale: row.locale }),
    onSuccess: () => void refresh(),
  });

  const publish = useMutation({
    mutationFn: (row: TenantTemplateRow) =>
      notificationTemplatesApi.tenant.publish(row.key, { channel: row.channel, locale: row.locale }),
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

  const override = selected?.override ?? null;
  const hasOverride = Boolean(override && override.status !== 'archived');
  const initial: TemplateFieldsInput = selected
    ? hasOverride && override
      ? {
          title: override.title,
          body: override.body,
          htmlBody: override.htmlBody || '',
          deepLink: override.deepLink || '',
          dltTemplateId: override.dltTemplateId || '',
          whatsappTemplateName: override.whatsappTemplateName || '',
          whatsappLanguage: override.whatsappLanguage || '',
        }
      : {
          title: selected.effective.title,
          body: selected.effective.body,
          htmlBody: selected.effective.htmlBody || '',
          deepLink: selected.effective.deepLink || '',
          dltTemplateId: selected.effective.dltTemplateId || '',
          whatsappTemplateName: selected.effective.whatsappTemplateName || '',
          whatsappLanguage: selected.effective.whatsappLanguage || '',
        }
    : { title: '', body: '' };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Notification Templates"
        description="Customise the messages your business sends for allowed events. System templates stay under platform control; you can preview and test any template."
      />

      <Card className="p-4">
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label htmlFor="tenant-tpl-filter-category" className="field-label">
              Category
            </label>
            <select
              id="tenant-tpl-filter-category"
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
            <label htmlFor="tenant-tpl-filter-channel" className="field-label">
              Channel
            </label>
            <select
              id="tenant-tpl-filter-channel"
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
          <div className="ml-auto flex items-center gap-2">
            <Badge tone="neutral">{rows.length} event channels</Badge>
          </div>
        </div>
      </Card>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
        <Card className="p-4">
          <CardTitle className="text-base">Your notifications</CardTitle>
          <div className="mt-3 max-h-[70vh] space-y-1.5 overflow-auto pr-1">
            {rows.map((row) => {
              const key = tupleKey(row);
              const active = selected ? tupleKey(selected) === key : false;
              const customised = Boolean(row.override && row.override.status === 'published');
              const draft = Boolean(row.override && row.override.status === 'draft');
              return (
                <button
                  key={key}
                  type="button"
                  data-testid={`tenant-tpl-row-${row.key}-${row.channel}`}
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
                      {row.locked ? (
                        <Badge tone="warn">System</Badge>
                      ) : customised ? (
                        <Badge tone="ok">Customised</Badge>
                      ) : draft ? (
                        <Badge tone="warn">Draft</Badge>
                      ) : (
                        <Badge tone="neutral">Platform default</Badge>
                      )}
                    </span>
                  </div>
                  <div className="mt-1 truncate text-[11px] text-ink-mute">
                    {row.titleFallback} · {row.category}
                  </div>
                </button>
              );
            })}
            {!rows.length && (
              <p className="py-6 text-center text-sm text-ink-mute">No templates match these filters.</p>
            )}
          </div>
        </Card>

        <div>
          {selected && (
            <NotificationTemplateEditor
              key={`${tupleKey(selected)}:${override?._id || 'platform'}:${override?.version || selected.effective.version}:${selected.effective.version}`}
              templateKey={selected.key}
              channel={selected.channel}
              locale={selected.locale}
              category={selected.category}
              locked={selected.locked}
              readOnly={selected.locked}
              isOverride={hasOverride}
              version={override?.version ?? selected.effective.version}
              status={override?.status || (selected.effective.source === 'tenant' ? 'published' : selected.effective.source)}
              initial={initial}
              variables={selected.variables}
              sampleData={selected.sampleData}
              canSaveDraft={!selected.locked}
              saveLabel={hasOverride ? 'Update override' : 'Create override'}
              onSave={
                selected.locked
                  ? undefined
                  : (fields, status) =>
                      save.mutateAsync({ row: selected, fields, status: status || 'published' })
              }
              onPreview={(fields) =>
                notificationTemplatesApi.tenant.preview(selected.key, {
                  ...fields,
                  channel: selected.channel,
                  locale: selected.locale,
                })
              }
              onTestSend={(fields) =>
                notificationTemplatesApi.tenant.testSend(selected.key, {
                  ...fields,
                  channel: selected.channel,
                  locale: selected.locale,
                })
              }
              onReset={
                hasOverride && !selected.locked ? () => reset.mutateAsync(selected) : undefined
              }
              onPublishDraft={
                hasOverride && override?.status === 'draft' && !selected.locked
                  ? () => publish.mutateAsync(selected)
                  : undefined
              }
              onVersions={() =>
                notificationTemplatesApi.tenant.versions(selected.key, {
                  channel: selected.channel,
                  locale: selected.locale,
                })
              }
            />
          )}
        </div>
      </div>
    </div>
  );
}
