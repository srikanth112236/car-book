import { Redirect } from 'expo-router';

/**
 * Deep-link target for `wheelhouse-captain://rewards` (Phase 5 push/realtime
 * entry point). Routes to the server-tracked milestones & rewards screen.
 */
export default function CaptainRewardsDeepLink() {
  return <Redirect href="/milestones" />;
}
