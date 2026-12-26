import { useState } from 'react';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Textarea } from '@/shared/components/ui/Textarea';
import { useToast } from '@/shared/components/feedback/Toast';
import type {
  TemplateChannel,
  TemplateFieldsInput,
  TemplatePreview,
  TemplateVersionRow,
} from '../api/templates.api';
import {
  DEFAULT_RICH_PUSH_DRAFT,
  RichPushDesigner,
  type RichPushDraft,
} from './RichPushDesigner';

interface Props {
  templateKey: string;
  channel: TemplateChannel;
  locale: string;
  category?: string;
  locked?: boolean;
  readOnly?: boolean;
  isOverride?: boolean;
  version?: number;
  status?: string;
  initial: TemplateFieldsInput;
  variables: string[];
  sampleData: Record<string, any>;
  canSaveDraft?: boolean;
  saveLabel?: string;
  onSave?: (fields: TemplateFieldsInput, status?: 'published' | 'draft') => Promise<any>;
  onPreview: (fields: TemplateFieldsInput) => Promise<TemplatePreview>;
  onTestSend: (fields: TemplateFieldsInput) => Promise<any>;
  onReset?: () => Promise<any>;
  onPublishDraft?: () => Promise<any>;
  onVersions?: () => Promise<TemplateVersionRow[]>;
}

export function NotificationTemplateEditor({
  templateKey,
  channel,
  locale,
  category,
  locked,
  readOnly,
  isOverride,
  version,
  status,
  initial,
  variables,
  sampleData,
  canSaveDraft,
  saveLabel,
  onSave,
  onPreview,
  onTestSend,
  onReset,
  onPublishDraft,
  onVersions,
}: Props) {
  const toast = useToast();
  const [title, setTitle] = useState(initial.title || '');
  const [body, setBody] = useState(initial.body || '');
  const [htmlBody, setHtmlBody] = useState(initial.htmlBody || '');
  const [deepLink, setDeepLink] = useState(initial.deepLink || '');
  const [dltTemplateId, setDltTemplateId] = useState(initial.dltTemplateId || '');
  const [whatsappTemplateName, setWhatsappTemplateName] = useState(
    initial.whatsappTemplateName || '',
  );
  const [whatsappLanguage, setWhatsappLanguage] = useState(initial.whatsappLanguage || '');
  const [pushConfig, setPushConfig] = useState<RichPushDraft>(() => ({
    ...DEFAULT_RICH_PUSH_DRAFT,
    ...(initial.pushConfig || {}),
  }));
  const [preview, setPreview] = useState<TemplatePreview | null>(null);
  const [previewError, setPreviewError] = useState('');
  const [versions, setVersions] = useState<TemplateVersionRow[] | null>(null);
  const [busy, setBusy] = useState<string>('');
  const [error, setError] = useState('');

  const fields = (): TemplateFieldsInput => ({
    title,
    body,
    ...(channel === 'email' ? { htmlBody } : {}),
    deepLink,
    ...(channel === 'sms' ? { dltTemplateId } : {}),
    ...(channel === 'whatsapp' ? { whatsappTemplateName, whatsappLanguage } : {}),
    ...(channel === 'push' ? { pushConfig } : {}),
  });

  const runPreview = async () => {
    setBusy('preview');
    setPreviewError('');
    try {
      const result = await onPreview(fields());
      setPreview(result);
    } catch (err: any) {
      setPreviewError(err?.message || 'Preview failed');
      setPreview(null);
    } finally {
      setBusy('');
    }
  };

  const runSave = async (nextStatus: 'published' | 'draft' = 'published') => {
    if (!onSave) return;
    setBusy(nextStatus === 'draft' ? 'draft' : 'save');
    setError('');
    try {
      await onSave(fields(), nextStatus);
      toast(nextStatus === 'draft' ? 'Draft saved.' : 'Template saved and published.', 'ok');
    } catch (err: any) {
      setError(err?.message || 'Could not save template');
    } finally {
      setBusy('');
    }
  };

  const runTestSend = async () => {
    setBusy('test');
    setError('');
    try {
      await onTestSend(fields());
      toast('Test notification queued for your account.', 'ok');
    } catch (err: any) {
      setError(err?.message || 'Test send failed');
    } finally {
      setBusy('');
    }
  };

  const runReset = async () => {
    if (!onReset) return;
    setBusy('reset');
    setError('');
    try {
      await onReset();
      toast('Reset to platform default.', 'ok');
    } catch (err: any) {
      setError(err?.message || 'Reset failed');
    } finally {
      setBusy('');
    }
  };

  const runPublishDraft = async () => {
    if (!onPublishDraft) return;
    setBusy('publish');
    setError('');
    try {
      await onPublishDraft();
      toast('Draft published.', 'ok');
    } catch (err: any) {
      setError(err?.message || 'Publish failed');
    } finally {
      setBusy('');
    }
  };

  const loadVersions = async () => {
    if (!onVersions) return;
    if (versions) {
      setVersions(null);
      return;
    }
    setBusy('versions');
    try {
      setVersions(await onVersions());
    } catch (err: any) {
      setError(err?.message || 'Could not load versions');
    } finally {
      setBusy('');
    }
  };

  return (
    <Card className="p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <CardTitle className="text-base">Edit template</CardTitle>
          <p className="mt-0.5 text-xs text-ink-soft">
            <span className="font-mono font-semibold">{templateKey}</span> · {channel} · {locale}
            {category ? ` · ${category}` : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {category && <Badge tone="neutral">{category}</Badge>}
          <Badge tone="info">{channel}</Badge>
          {version !== undefined && <Badge tone="neutral">v{version}</Badge>}
          {status && (
            <Badge tone={status === 'published' ? 'ok' : status === 'draft' ? 'warn' : 'neutral'}>
              {status}
            </Badge>
          )}
          {isOverride ? <Badge tone="brand">Custom override</Badge> : <Badge tone="neutral">Platform default</Badge>}
          {locked && <Badge tone="warn">System locked</Badge>}
        </div>
      </div>

      {(readOnly || locked) && (
        <div className="rounded-lg border border-warn/30 bg-warn/5 px-3 py-2 text-xs text-ink-soft">
          {locked
            ? 'This is a system template. Tenants can preview and test-send it, but only SuperAdmin can edit it.'
            : 'This template is read-only for your role.'}
        </div>
      )}

      <div className="grid gap-3">
        <div>
          <label htmlFor="tpl-title" className="field-label">
            Title / subject
          </label>
          <Input
            id="tpl-title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            disabled={readOnly}
            maxLength={200}
          />
        </div>
        <div>
          <label htmlFor="tpl-body" className="field-label">
            Body (plain text)
          </label>
          <Textarea
            id="tpl-body"
            rows={4}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            disabled={readOnly}
          />
        </div>
        {channel === 'email' && (
          <div>
            <label htmlFor="tpl-html" className="field-label">
              HTML body (email only)
            </label>
            <Textarea
              id="tpl-html"
              rows={4}
              value={htmlBody}
              onChange={(e) => setHtmlBody(e.target.value)}
              disabled={readOnly}
              placeholder="<p>Hello {{customerName}}, ...</p>"
            />
          </div>
        )}
        {channel === 'sms' && (
          <div>
            <label htmlFor="tpl-dlt" className="field-label">
              DLT template ID (optional, India SMS compliance)
            </label>
            <Input
              id="tpl-dlt"
              value={dltTemplateId}
              onChange={(e) => setDltTemplateId(e.target.value)}
              disabled={readOnly}
              placeholder="1207161234567890123"
            />
          </div>
        )}
        {channel === 'whatsapp' && (
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="tpl-wa-name" className="field-label">
                WhatsApp template name (optional)
              </label>
              <Input
                id="tpl-wa-name"
                value={whatsappTemplateName}
                onChange={(e) => setWhatsappTemplateName(e.target.value)}
                disabled={readOnly}
                placeholder="booking_confirmed"
              />
            </div>
            <div>
              <label htmlFor="tpl-wa-lang" className="field-label">
                WhatsApp template language
              </label>
              <Input
                id="tpl-wa-lang"
                value={whatsappLanguage}
                onChange={(e) => setWhatsappLanguage(e.target.value)}
                disabled={readOnly}
                placeholder="en_US"
              />
            </div>
          </div>
        )}
        {channel === 'push' && (
          <RichPushDesigner
            value={pushConfig}
            title={title}
            body={body}
            disabled={readOnly}
            onChange={setPushConfig}
          />
        )}
        <div>
          <label htmlFor="tpl-deeplink" className="field-label">
            Deep link (optional)
          </label>
          <Input
            id="tpl-deeplink"
            value={deepLink}
            onChange={(e) => setDeepLink(e.target.value)}
            disabled={readOnly}
            placeholder="/admin/bookings/{{bookingId}}"
          />
        </div>
      </div>

      <div>
        <p className="field-label">Variables — click to append to body</p>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {variables.slice(0, 24).map((variable) => (
            <button
              key={variable}
              type="button"
              disabled={readOnly}
              onClick={() => setBody((prev) => `${prev}${prev ? ' ' : ''}{{${variable}}}`)}
              className="rounded-full border border-line bg-surface px-2.5 py-1 font-mono text-[11px] text-ink-soft hover:border-brand-500 hover:text-brand-700 disabled:opacity-50"
            >
              {`{{${variable}}}`}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div role="alert" className="rounded-lg border border-danger/30 bg-danger/5 px-3 py-2 text-xs text-danger">
          {error}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="secondary" size="sm" loading={busy === 'preview'} onClick={runPreview}>
          Preview
        </Button>
        <Button type="button" variant="secondary" size="sm" loading={busy === 'test'} onClick={runTestSend}>
          Test send to me
        </Button>
        {onSave && !readOnly && (
          <Button type="button" size="sm" loading={busy === 'save'} onClick={() => runSave('published')}>
            {saveLabel || 'Save & publish'}
          </Button>
        )}
        {onSave && canSaveDraft && !readOnly && (
          <Button type="button" variant="secondary" size="sm" loading={busy === 'draft'} onClick={() => runSave('draft')}>
            Save draft
          </Button>
        )}
        {onPublishDraft && !readOnly && (
          <Button type="button" variant="secondary" size="sm" loading={busy === 'publish'} onClick={runPublishDraft}>
            Publish draft
          </Button>
        )}
        {onReset && isOverride && !readOnly && (
          <Button type="button" variant="ghost" size="sm" loading={busy === 'reset'} onClick={runReset}>
            Reset to default
          </Button>
        )}
        {onVersions && (
          <Button type="button" variant="ghost" size="sm" loading={busy === 'versions'} onClick={loadVersions}>
            {versions ? 'Hide versions' : 'Version history'}
          </Button>
        )}
      </div>

      {previewError && (
        <div role="alert" className="rounded-lg border border-danger/30 bg-danger/5 px-3 py-2 text-xs text-danger">
          {previewError}
        </div>
      )}

      {preview && (
        <div className="rounded-xl border border-line bg-brand-50/30 p-4 space-y-2" data-testid="template-preview">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-bold uppercase tracking-wide text-ink-soft">Preview</span>
            <Badge tone="info">{preview.channel}</Badge>
            <Badge tone="neutral">{preview.source}</Badge>
            {preview.missingVariables?.length > 0 && (
              <Badge tone="warn">Missing: {preview.missingVariables.join(', ')}</Badge>
            )}
          </div>
          <p className="text-sm font-bold text-ink" data-testid="template-preview-title">
            {preview.title}
          </p>
          <p className="whitespace-pre-wrap text-sm text-ink-soft" data-testid="template-preview-body">
            {preview.body}
          </p>
          {preview.htmlBody && (
            <pre className="max-h-40 overflow-auto rounded-md border border-line bg-surface p-2 text-[11px] text-ink-soft">
              {preview.htmlBody}
            </pre>
          )}
          {preview.deepLink && (
            <p className="font-mono text-[11px] text-brand-700">{preview.deepLink}</p>
          )}
        </div>
      )}

      {versions && (
        <div className="rounded-xl border border-line p-3">
          <p className="text-xs font-bold uppercase tracking-wide text-ink-soft">Version history</p>
          <ul className="mt-2 space-y-1.5 text-xs">
            {versions.map((row) => (
              <li key={row._id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-line px-2.5 py-1.5">
                <span className="font-mono">v{row.version}</span>
                <Badge tone={row.status === 'published' ? 'ok' : row.status === 'draft' ? 'warn' : 'neutral'}>
                  {row.status}
                </Badge>
                <span className="text-ink-soft">{row.title}</span>
                <span className="text-ink-mute">
                  {row.updatedAt ? new Date(row.updatedAt).toLocaleString() : ''}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <details className="text-xs text-ink-soft">
        <summary className="cursor-pointer font-semibold text-ink">Sample variables</summary>
        <pre className="mt-2 max-h-40 overflow-auto rounded-md border border-line bg-surface p-2 text-[11px]">
          {JSON.stringify(sampleData, null, 2)}
        </pre>
      </details>
    </Card>
  );
}
