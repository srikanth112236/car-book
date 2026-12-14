import { useMemo, useState, type FormEvent } from 'react';
import { useAuthStore } from '@/app/store';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { Card, CardDescription, CardTitle } from '@/shared/components/ui/Card';
import { Input } from '@/shared/components/ui/Input';
import { Select } from '@/shared/components/ui/Select';
import { Textarea } from '@/shared/components/ui/Textarea';
import { Skeleton } from '@/shared/components/feedback/Skeleton';
import { ErrorState } from '@/shared/components/feedback/ErrorState';
import { usePilotUatStatus, useSignPilotUat } from '@/features/pilot-uat/hooks/usePilotUat';
import type { PilotDecision, PilotRole } from '@/features/pilot-uat/api/pilotUat.api';

const ROLE_LABELS: Record<PilotRole, string> = {
  owner: 'Owner',
  branch_manager: 'Branch manager',
  fleet_manager: 'Fleet manager',
  finance: 'Finance',
  support_lead: 'Support lead',
};

const DECISION_LABELS: Record<PilotDecision, string> = {
  approved: 'Approved',
  approved_with_conditions: 'Approved with conditions',
  rejected: 'Rejected',
};

function fmt(value?: string | null) {
  if (!value) return '—';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? value : d.toLocaleString();
}

export function PilotUatPage() {
  const user = useAuthStore((s) => s.user);
  const { data, isLoading, error, refetch } = usePilotUatStatus();
  const sign = useSignPilotUat(data?.pilotId);

  const pendingRoles = data?.pendingRoles ?? [];
  const [role, setRole] = useState<PilotRole>('owner');
  const [decision, setDecision] = useState<PilotDecision>('approved');
  const [signerName, setSignerName] = useState(user?.name ?? '');
  const [signerTitle, setSignerTitle] = useState('');
  const [comments, setComments] = useState('');
  const [conditions, setConditions] = useState('');

  const effectiveRole = useMemo(() => {
    if (pendingRoles.includes(role)) return role;
    return pendingRoles[0] ?? role;
  }, [pendingRoles, role]);

  if (isLoading) return <Skeleton className="h-96 w-full" />;
  if (error) return <ErrorState error={error} onRetry={() => void refetch()} />;
  if (!data) return null;

  const technical = data.technical;
  const completed = data.complete;
  const conditionRows = conditions
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!pendingRoles.length) return;
    sign.mutate(
      {
        pilotId: data.pilotId,
        branchId: technical.branch?.id,
        role: effectiveRole,
        decision,
        signerName: signerName.trim(),
        signerTitle: signerTitle.trim() || undefined,
        comments: comments.trim() || undefined,
        conditions: decision === 'approved_with_conditions' ? conditionRows : [],
      },
      {
        onSuccess: () => {
          setComments('');
          setConditions('');
          setDecision('approved');
        },
      },
    );
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Pilot UAT & sign-off"
        description="Human acceptance sign-off for the one-branch pilot. Each signature is bound to the technical UAT evidence hash and the signed-in tenant user."
        actions={
          <div className="flex gap-2">
            <Button variant="secondary" onClick={() => window.print()}>
              Print pack
            </Button>
            <Button variant="secondary" onClick={() => void refetch()}>
              Refresh
            </Button>
          </div>
        }
      />

      {completed ? (
        <div className="rounded-lg border border-ok/30 bg-ok/10 px-4 py-3 text-sm font-semibold text-ok">
          All five business roles have approved the pilot. This is the human UAT sign-off evidence for production readiness.
        </div>
      ) : (
        <div className="rounded-lg border border-warn/30 bg-warn/10 px-4 py-3 text-sm font-semibold text-warn">
          {data.rejectedRoles.length > 0
            ? `Rejected by: ${data.rejectedRoles.map((r) => ROLE_LABELS[r]).join(', ')}. Resolve the blockers and re-sign.`
            : `Human sign-off is still pending for: ${data.pendingRoles.map((r) => ROLE_LABELS[r]).join(', ') || '—'}.`}
          {' '}Technical UAT is not a substitute for business acceptance.
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardTitle>Technical UAT evidence</CardTitle>
          <CardDescription>
            The signature payload stores this reference and SHA-256 hash so a later evidence change is detectable.
          </CardDescription>
          {technical.available ? (
            <div className="mt-4 space-y-3 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={(technical.failed ?? 0) === 0 ? 'ok' : 'danger'}>
                  {technical.passed ?? 0} passed / {technical.failed ?? 0} failed
                </Badge>
                <Badge tone="neutral">{technical.branch?.name ?? 'Pilot branch'}</Badge>
                <Badge tone="info">{data.approvedRoles.length}/5 approved</Badge>
              </div>
              <div className="grid gap-2 md:grid-cols-2">
                <div><span className="text-ink-mute">Executed:</span> {fmt(technical.executedAt)}</div>
                <div><span className="text-ink-mute">Pilot ID:</span> <code>{data.pilotId}</code></div>
                <div className="md:col-span-2">
                  <span className="text-ink-mute">Evidence:</span> <code>{technical.ref}</code>
                </div>
                <div className="md:col-span-2 break-all">
                  <span className="text-ink-mute">SHA-256:</span> <code>{technical.hash}</code>
                </div>
              </div>
            </div>
          ) : (
            <div className="mt-4 rounded-md border border-warn/30 bg-warn/10 p-3 text-sm text-warn">
              No technical UAT evidence JSON was found. Generate it with <code>npm run pilot:uat</code> before collecting signatures.
            </div>
          )}
        </Card>

        <Card>
          <CardTitle>Signature progress</CardTitle>
          <CardDescription>Owner, branch, fleet, finance and support must each sign.</CardDescription>
          <div className="mt-3 space-y-2">
            {data.roles.map((row) => (
              <div key={row.role} className="flex items-center justify-between gap-3 rounded-md border border-line px-3 py-2 text-sm">
                <span className="font-semibold">{ROLE_LABELS[row.role]}</span>
                <Badge tone={row.approved ? 'ok' : row.decision === 'rejected' ? 'danger' : row.signed ? 'warn' : 'neutral'}>
                  {row.signed ? DECISION_LABELS[row.decision as PilotDecision] : 'Pending'}
                </Badge>
              </div>
            ))}
          </div>
        </Card>
      </div>

      {pendingRoles.length > 0 && (
        <Card>
          <CardTitle>Record a sign-off</CardTitle>
          <CardDescription>
            Sign only the role you are authorised to represent. The signed-in user, IP, user agent, timestamp and evidence hash are recorded.
          </CardDescription>
          <form className="mt-4 grid gap-3 md:grid-cols-2" onSubmit={submit}>
            <label className="space-y-1 text-sm">
              <span className="font-semibold">Role</span>
              <Select
                value={effectiveRole}
                onChange={(value) => setRole(value as PilotRole)}
                options={pendingRoles.map((value) => ({ value, label: ROLE_LABELS[value] }))}
              />
            </label>
            <label className="space-y-1 text-sm">
              <span className="font-semibold">Decision</span>
              <Select
                value={decision}
                onChange={(value) => setDecision(value as PilotDecision)}
                options={[
                  { value: 'approved', label: 'Approved' },
                  { value: 'approved_with_conditions', label: 'Approved with conditions' },
                  { value: 'rejected', label: 'Rejected' },
                ]}
              />
            </label>
            <label className="space-y-1 text-sm">
              <span className="font-semibold">Signer name</span>
              <Input value={signerName} onChange={(e) => setSignerName(e.target.value)} required minLength={2} />
            </label>
            <label className="space-y-1 text-sm">
              <span className="font-semibold">Signer title</span>
              <Input value={signerTitle} onChange={(e) => setSignerTitle(e.target.value)} placeholder="e.g. Branch Manager, HSR Hub" />
            </label>
            {decision === 'approved_with_conditions' && (
              <label className="space-y-1 text-sm md:col-span-2">
                <span className="font-semibold">Conditions (one per line)</span>
                <Textarea rows={3} value={conditions} onChange={(e) => setConditions(e.target.value)} required />
              </label>
            )}
            <label className="space-y-1 text-sm md:col-span-2">
              <span className="font-semibold">
                Comments {decision === 'rejected' ? '(required for rejection)' : '(optional)'}
              </span>
              <Textarea
                rows={3}
                value={comments}
                onChange={(e) => setComments(e.target.value)}
                required={decision === 'rejected'}
                placeholder="What was accepted, what remains, or why this is rejected."
              />
            </label>
            <div className="md:col-span-2 flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-ink-mute">
                Signed in as {user?.name ?? user?.email}. Platform staff cannot sign tenant UAT.
              </p>
              <Button type="submit" loading={sign.isPending} disabled={!technical.available || !signerName.trim()}>
                Record sign-off
              </Button>
            </div>
          </form>
        </Card>
      )}

      <Card>
        <CardTitle>Recorded signatures</CardTitle>
        <CardDescription>Active signatures for this pilot. Conditions remain visible to the release approver.</CardDescription>
        <div className="mt-4 space-y-3">
          {data.roles.filter((row) => row.signed).length === 0 && (
            <p className="text-sm text-ink-mute">No signatures recorded yet.</p>
          )}
          {data.roles.filter((row) => row.signed).map((row) => (
            <div key={row.role} className="rounded-md border border-line p-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-bold">{ROLE_LABELS[row.role]}</span>
                  <span className="text-ink-mute"> — {row.signerName}{row.signerTitle ? `, ${row.signerTitle}` : ''}</span>
                </div>
                <Badge tone={row.decision === 'rejected' ? 'danger' : row.decision === 'approved_with_conditions' ? 'warn' : 'ok'}>
                  {DECISION_LABELS[row.decision as PilotDecision]}
                </Badge>
              </div>
              <div className="mt-1 text-xs text-ink-mute">Signed {fmt(row.signedAt)}</div>
              {row.comments && <p className="mt-2 text-ink-soft">{row.comments}</p>}
              {row.conditions.length > 0 && (
                <ul className="mt-2 list-disc pl-5 text-warn">
                  {row.conditions.map((condition) => <li key={condition}>{condition}</li>)}
                </ul>
              )}
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}
