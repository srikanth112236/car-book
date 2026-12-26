import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ApiError } from '@/lib/api-client';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Button } from '@/shared/components/ui/Button';
import { Card, CardDescription, CardTitle } from '@/shared/components/ui/Card';
import { Skeleton } from '@/shared/components/feedback/Skeleton';
import { rewardProgramAdminApi, type RewardProgram } from '../api/reward-programs.api';
import { RewardProgramEditor } from '../components/RewardProgramEditor';

function errorText(err: unknown): string {
  if (err instanceof ApiError) return `${err.code ? `${err.code}: ` : ''}${err.message}`;
  return err instanceof Error && err.message ? err.message : 'Request failed. Please try again.';
}

export function RewardProgramEditorPage() {
  const { programId = '' } = useParams<{ programId: string }>();
  const [program, setProgram] = useState<RewardProgram | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const rows = await rewardProgramAdminApi.listPrograms();
      const found = (Array.isArray(rows) ? rows : []).find((row) => row.programId === programId) ?? null;
      setProgram(found);
      setError(found ? null : 'Reward program not found for this tenant.');
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  }, [programId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading) {
    return (
      <div className="mx-auto max-w-7xl space-y-4 p-4 pb-16 md:p-6">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-11 w-full max-w-xl" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  if (!program) {
    return (
      <div className="mx-auto max-w-7xl space-y-4 p-4 pb-16 md:p-6">
        <Card className="space-y-2">
          <CardTitle>Program unavailable</CardTitle>
          <CardDescription>{error ?? 'Reward program not found.'}</CardDescription>
          <div className="pt-2">
            <Link to="/admin/reward-programs" className="text-sm font-semibold text-brand-700 hover:underline">
              Back to reward programs
            </Link>
          </div>
        </Card>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-7xl space-y-6 p-4 pb-16 md:p-6">
      <PageHeader
        title={program.name}
        description={`${program.code} · ${program.companyId} · version v${program.version} · all changes are audited`}
        actions={
          <>
            <Link
              to="/admin/reward-programs"
              className="inline-flex h-11 items-center rounded-md border border-line bg-surface px-4 text-sm font-semibold text-ink hover:border-brand-500 hover:text-brand-700"
            >
              All programs
            </Link>
            <Button variant="secondary" loading={loading} onClick={() => void load()}>
              Refresh
            </Button>
          </>
        }
      />
      {error && (
        <p role="alert" className="rounded-md border border-danger/30 bg-rose-50 px-3 py-2 text-xs text-rose-800">
          {error}
        </p>
      )}
      <RewardProgramEditor program={program} scope="admin" onProgramUpdated={setProgram} />
    </div>
  );
}
