import { Redirect } from 'expo-router';

/**
 * Deep-link target for `kwiqdo-captain://rewards` (legacy `wheelhouse-captain://`; Phase 5 push/realtime
 * entry point). Routes to the server-tracked milestones & rewards screen.
 */
export default function CaptainRewardsDeepLink() {
  return <Redirect href="/milestones" />;
}
