import { api } from '@/lib/api-client';

export type DocumentAssetType = 'vehicle' | 'driver';

export type ComplianceDocumentRow = {
  _id: string;
  companyId: string;
  branchId?: string;
  assetType: DocumentAssetType;
  assetId: string;
  assetLabel: string;
  assetMeta?: string;
  docType: string;
  docTypeLabel: string;
  number?: string;
  issuer?: string;
  validFrom?: string;
  validTo?: string;
  fileRef?: string;
  status: 'pending' | 'verified' | 'rejected' | 'expired' | 'superseded' | 'deleted';
  version: number;
  notes?: string;
  metadata?: Record<string, any>;
  createdAt?: string;
  updatedAt?: string;
};

export type ComplianceAsset = {
  id: string;
  label: string;
  meta?: string;
  branchId?: string;
};

export type DocumentInput = {
  assetType: DocumentAssetType;
  assetId: string;
  docType: string;
  number?: string;
  issuer?: string;
  validFrom?: string;
  validTo?: string;
  fileRef?: string;
  notes?: string;
  status?: 'pending' | 'verified' | 'rejected';
  metadata?: Record<string, any>;
};

function queryString(params: Record<string, string | undefined>) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value) query.set(key, value);
  }
  const text = query.toString();
  return text ? `?${text}` : '';
}

export const documentsApi = {
  list: (params: { assetType?: string; branchId?: string; includeHistory?: boolean } = {}) =>
    api<ComplianceDocumentRow[]>(
      `/compliance/documents${queryString({
        assetType: params.assetType,
        branchId: params.branchId,
        includeHistory: params.includeHistory ? 'true' : undefined,
      })}`,
    ),
  assets: (params: { branchId?: string; search?: string } = {}) =>
    api<{ vehicles: ComplianceAsset[]; drivers: ComplianceAsset[] }>(
      `/compliance/assets${queryString({ branchId: params.branchId, search: params.search })}`,
    ),
  create: (input: DocumentInput) =>
    api<ComplianceDocumentRow>('/compliance/documents', { method: 'POST', body: input }),
  revise: (id: string, input: Partial<DocumentInput>) =>
    api<ComplianceDocumentRow>(`/compliance/documents/${id}`, { method: 'PATCH', body: input }),
  remove: (id: string, reason?: string) =>
    api<{ success: boolean }>(`/compliance/documents/${id}`, {
      method: 'DELETE',
      body: { reason },
    }),
};
