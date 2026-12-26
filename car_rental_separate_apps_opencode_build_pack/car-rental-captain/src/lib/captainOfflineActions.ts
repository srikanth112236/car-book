import { api } from '../api/client';
import { flushOfflineQueue, type OfflineQueueFlushResult } from './offlineQueue';

export async function flushCaptainOfflineActions(): Promise<OfflineQueueFlushResult> {
  return flushOfflineQueue(async (action) => {
    switch (action.kind) {
      case 'offer-accept': {
        if (!action.offerId) throw new Error('Offer id is missing');
        return api(`/rider/rides/offers/${action.offerId}/accept`, {
          method: 'POST',
          idempotencyKey: action.idempotencyKey,
          body: action.body,
        });
      }
      case 'arrived-pickup':
      case 'arrived-drop':
      case 'pickup-verify':
      case 'drop-verify': {
        if (!action.rideId) throw new Error('Ride id is missing');
        return api(`/rider/rides/${action.rideId}/${action.kind}`, {
          method: 'POST',
          idempotencyKey: action.idempotencyKey,
          body: action.body,
        });
      }
      default: {
        const error: any = new Error(`Unsupported offline pilot action: ${action.kind}`);
        error.status = 400;
        throw error;
      }
    }
  });
}
