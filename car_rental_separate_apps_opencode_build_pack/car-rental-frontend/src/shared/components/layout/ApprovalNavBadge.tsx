import { useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api-client';

/** Live pending-approval count for the sidebar. Refreshes on a decision or every minute. */
export function ApprovalNavBadge({ collapsed }: { collapsed: boolean }) {
  const queryClient = useQueryClient();
  const { data } = useQuery({
    queryKey: ['approvals-inbox-count'],
    queryFn: () => api<{ pending: number }>('/approvals/inbox/count'),
    refetchInterval: 60_000,
    staleTime: 30_000,
  });

  useEffect(() => {
    const refresh = () => {
      void queryClient.invalidateQueries({ queryKey: ['approvals-inbox-count'] });
    };
    window.addEventListener('wh-approvals-change', refresh);
    return () => window.removeEventListener('wh-approvals-change', refresh);
  }, [queryClient]);

  const count = data?.pending || 0;
  if (!count) return null;
  const label = count > 99 ? '99+' : String(count);

  if (collapsed) {
    return (
      <span
        aria-label={`${count} approvals waiting`}
        className="absolute right-0.5 top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-warn px-1 text-[9px] font-bold text-white"
      >
        {label}
      </span>
    );
  }

  return (
    <span
      aria-label={`${count} approvals waiting`}
      className="rounded-full border border-warn/30 bg-warn/10 px-1.5 py-0.5 text-[10px] font-bold text-warn"
    >
      {label}
    </span>
  );
}
