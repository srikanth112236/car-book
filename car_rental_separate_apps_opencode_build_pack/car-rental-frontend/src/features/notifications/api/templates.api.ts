import { api } from '@/lib/api-client';

export type TemplateChannel = 'in-app' | 'email' | 'sms' | 'whatsapp' | 'push';

export interface TemplateFieldsInput {
  title: string;
  body: string;
  htmlBody?: string;
  deepLink?: string;
  dltTemplateId?: string;
  whatsappTemplateName?: string;
  whatsappLanguage?: string;
  pushConfig?: Record<string, any>;
}

export interface TemplateVersionRow {
  _id: string;
  id: string;
  scope: 'platform' | 'tenant';
  companyId?: string | null;
  key: string;
  category: string;
  channel: TemplateChannel;
  locale: string;
  title: string;
  body: string;
  htmlBody?: string;
  deepLink?: string;
  dltTemplateId?: string;
  whatsappTemplateName?: string;
  whatsappLanguage?: string;
  status: 'draft' | 'published' | 'archived';
  active: boolean;
  version: number;
  locked: boolean;
  titleFallback?: string;
  priority?: string;
  audiences?: string[];
  defaultChannels?: TemplateChannel[];
  sampleData?: Record<string, any>;
  variables?: string[];
  updatedBy?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface CatalogTemplate {
  key: string;
  category: string;
  title: string;
  priority: string;
  audiences: string[];
  defaultChannels: TemplateChannel[];
  locked: boolean;
  sampleData: Record<string, any>;
  variables: string[];
}

export interface TenantTemplateRow {
  key: string;
  category: string;
  titleFallback: string;
  priority: string;
  audiences: string[];
  locked: boolean;
  channel: TemplateChannel;
  locale: string;
  platform: {
    templateId: string | null;
    version: number;
    title: string;
    body: string;
    htmlBody?: string;
    deepLink?: string;
    dltTemplateId?: string;
    whatsappTemplateName?: string;
    whatsappLanguage?: string;
  };
  override: TemplateVersionRow | null;
  effective: {
    title: string;
    body: string;
    htmlBody?: string;
    deepLink?: string;
    dltTemplateId?: string;
    whatsappTemplateName?: string;
    whatsappLanguage?: string;
    source: 'tenant' | 'platform' | 'builtin';
    version: number;
    active: boolean;
  };
  sampleData: Record<string, any>;
  variables: string[];
}

export interface TemplatePreview {
  key: string;
  channel: TemplateChannel;
  locale: string;
  title: string;
  body: string;
  htmlBody?: string;
  deepLink?: string;
  dltTemplateId?: string;
  whatsappTemplateName?: string;
  whatsappLanguage?: string;
  variablesUsed: string[];
  missingVariables: string[];
  source: string;
  templateId?: string | null;
  version?: number;
  fields?: TemplateFieldsInput;
  sampleData?: Record<string, any>;
  variables?: string[];
}

function qs(params: Record<string, any>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && String(value).trim() !== '') {
      search.set(key, String(value));
    }
  }
  const text = search.toString();
  return text ? `?${text}` : '';
}

export const notificationTemplatesApi = {
  superadmin: {
    catalog: () => api<CatalogTemplate[]>('/superadmin/notification-templates/catalog'),
    list: (params: Record<string, any> = {}) =>
      api<TemplateVersionRow[]>(`/superadmin/notification-templates${qs(params)}`),
    get: (id: string) =>
      api<TemplateVersionRow>(`/superadmin/notification-templates/${encodeURIComponent(id)}`),
    create: (body: TemplateFieldsInput & { key: string; channel: TemplateChannel; locale?: string; status?: string }) =>
      api<TemplateVersionRow>('/superadmin/notification-templates', { method: 'POST', body }),
    update: (id: string, body: Partial<TemplateFieldsInput> & { status?: string }) =>
      api<TemplateVersionRow>(`/superadmin/notification-templates/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body,
      }),
    publish: (id: string) =>
      api<TemplateVersionRow>(`/superadmin/notification-templates/${encodeURIComponent(id)}/publish`, {
        method: 'POST',
        body: {},
      }),
    preview: (id: string, body: Partial<TemplateFieldsInput> & { channel?: TemplateChannel; sampleData?: Record<string, any> } = {}) =>
      api<TemplatePreview>(`/superadmin/notification-templates/${encodeURIComponent(id)}/preview`, {
        method: 'POST',
        body,
      }),
    testSend: (id: string, body: Partial<TemplateFieldsInput> & { channel?: TemplateChannel; sampleData?: Record<string, any> } = {}) =>
      api<{ success: boolean; rendered: TemplatePreview; notification: any }>(
        `/superadmin/notification-templates/${encodeURIComponent(id)}/test-send`,
        { method: 'POST', body },
      ),
    restoreDefault: (id: string) =>
      api<TemplateVersionRow>(`/superadmin/notification-templates/${encodeURIComponent(id)}/restore-default`, {
        method: 'POST',
        body: {},
      }),
    versions: (id: string) =>
      api<TemplateVersionRow[]>(`/superadmin/notification-templates/${encodeURIComponent(id)}/versions`),
  },
  tenant: {
    list: (params: Record<string, any> = {}) =>
      api<TenantTemplateRow[]>(`/settings/notification-templates${qs(params)}`),
    save: (key: string, body: Partial<TemplateFieldsInput> & { channel: TemplateChannel; locale?: string; status?: string }) =>
      api<{ template: TemplateVersionRow; effective: TemplatePreview | null }>(
        `/settings/notification-templates/${encodeURIComponent(key)}`,
        { method: 'PUT', body },
      ),
    publish: (key: string, body: { channel: TemplateChannel; locale?: string }) =>
      api<TemplateVersionRow>(`/settings/notification-templates/${encodeURIComponent(key)}/publish`, {
        method: 'POST',
        body,
      }),
    preview: (key: string, body: Partial<TemplateFieldsInput> & { channel?: TemplateChannel; locale?: string; sampleData?: Record<string, any> } = {}) =>
      api<TemplatePreview>(`/settings/notification-templates/${encodeURIComponent(key)}/preview`, {
        method: 'POST',
        body,
      }),
    testSend: (key: string, body: Partial<TemplateFieldsInput> & { channel?: TemplateChannel; locale?: string; sampleData?: Record<string, any> } = {}) =>
      api<{ success: boolean; rendered: TemplatePreview; notification: any }>(
        `/settings/notification-templates/${encodeURIComponent(key)}/test-send`,
        { method: 'POST', body },
      ),
    versions: (key: string, params: { channel: TemplateChannel; locale?: string }) =>
      api<TemplateVersionRow[]>(
        `/settings/notification-templates/${encodeURIComponent(key)}/versions${qs(params)}`,
      ),
    reset: (key: string, params: { channel: TemplateChannel; locale?: string }) =>
      api<{ success: boolean; archived: number; effective: TemplatePreview | null }>(
        `/settings/notification-templates/${encodeURIComponent(key)}${qs(params)}`,
        { method: 'DELETE' },
      ),
  },
};
