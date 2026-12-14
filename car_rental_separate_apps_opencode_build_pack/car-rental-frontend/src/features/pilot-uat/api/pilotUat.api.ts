import { api } from '@/lib/api-client';

export type PilotRole = 'owner' | 'branch_manager' | 'fleet_manager' | 'finance' | 'support_lead';
export type PilotDecision = 'approved' | 'approved_with_conditions' | 'rejected';

export interface PilotEvidenceCheck {
  name: string;
  ok: boolean;
  detail?: unknown;
}

export interface PilotTechnicalEvidence {
  available: boolean;
  ref?: string | null;
  hash?: string;
  branch?: { id?: string; name?: string; city?: string } | null;
  executedAt?: string | null;
  passed?: number;
  failed?: number;
  checks?: PilotEvidenceCheck[];
  error?: string;
}

export interface PilotRoleStatus {
  role: PilotRole;
  signed: boolean;
  approved: boolean;
  decision: PilotDecision | null;
  signerName: string | null;
  signerTitle: string | null;
  signedAt: string | null;
  comments: string | null;
  conditions: string[];
  signoffId: string | null;
}

export interface PilotUatStatus {
  pilotId: string;
  technical: PilotTechnicalEvidence;
  requiredRoles: PilotRole[];
  roles: PilotRoleStatus[];
  signedRoles: PilotRole[];
  approvedRoles: PilotRole[];
  rejectedRoles: PilotRole[];
  pendingRoles: PilotRole[];
  conditions: { role: PilotRole; condition: string }[];
  complete: boolean;
  generatedAt: string;
}

export interface PilotSignoffInput {
  pilotId?: string;
  branchId?: string;
  role: PilotRole;
  decision: PilotDecision;
  signerName: string;
  signerTitle?: string;
  comments?: string;
  conditions?: string[];
}

export const pilotUatApi = {
  status: (pilotId?: string) =>
    api<PilotUatStatus>(`/pilot/uat/status${pilotId ? `?pilotId=${encodeURIComponent(pilotId)}` : ''}`),
  sign: (input: PilotSignoffInput) =>
    api<unknown>('/pilot/uat/signoff', { method: 'POST', body: input }),
  revoke: (id: string, reason: string, pilotId?: string) =>
    api<unknown>(
      `/pilot/uat/signoff/${encodeURIComponent(id)}/revoke${pilotId ? `?pilotId=${encodeURIComponent(pilotId)}` : ''}`,
      { method: 'POST', body: { reason } },
    ),
};
