import type {
  NotificationDispatchInput,
  NotificationDispatchResult,
  NotificationDispatchService,
} from './notification-dispatch.service';

/**
 * Best-effort catalog notification call for domain services (Phase 3).
 *
 * Domain writers must never fail because a push/inbox provider is down; the
 * unified pipeline already returns structured failures, and this wrapper also
 * absorbs unexpected errors (e.g. unavailable optional DI in unit harnesses).
 * Returns the dispatch result when available so schedulers can count outcomes.
 */
export async function dispatchNotificationBestEffort(
  dispatcher: NotificationDispatchService | undefined | null,
  input: NotificationDispatchInput,
): Promise<NotificationDispatchResult | null> {
  if (!dispatcher) return null;
  try {
    return await dispatcher.dispatch(input);
  } catch {
    /* notification delivery is best-effort and never blocks the domain write */
    return null;
  }
}
