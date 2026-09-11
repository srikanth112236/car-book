import { EmptyState } from '@/shared/components/feedback/EmptyState';

export function CustomerReviews() {
  return (
    <EmptyState
      title="No reviews yet"
      description="Ride reviews are requested automatically after completion and will appear here in a later phase."
    />
  );
}
