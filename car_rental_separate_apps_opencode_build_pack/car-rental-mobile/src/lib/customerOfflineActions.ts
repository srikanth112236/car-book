import { api } from '../api/client';
import { flushOfflineQueue, type OfflineQueueFlushResult } from './offlineQueue';

export async function flushCustomerOfflineActions(): Promise<OfflineQueueFlushResult> {
  return flushOfflineQueue(async (action) => {
    switch (action.kind) {
      case 'customer-cancel': {
        if (!action.rideId) throw new Error('Ride id is missing');
        return api(`/portal/rides/${action.rideId}/cancel`, {
          method: 'POST',
          idempotencyKey: action.idempotencyKey,
          body: action.body,
        });
      }
      default: {
        const error: any = new Error(`Unsupported offline customer action: ${action.kind}`);
        error.status = 400;
        throw error;
      }
    }
  });
}
