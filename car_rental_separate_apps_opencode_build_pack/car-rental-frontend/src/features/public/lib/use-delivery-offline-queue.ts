import { useEffect, useRef, useSyncExternalStore } from 'react';
import {
  DeliveryOfflineQueueController,
  type DeliveryOfflineQueueControllerOptions,
  type DeliveryOfflineQueueSnapshot,
} from './delivery-offline-queue';

/**
 * React binding for the delivery offline queue/reconnect controller (Chunk
 * 4.7). Rider job screens (Track 5) can use this to queue status taps, OTP
 * verification and proof photos offline and auto-replay them with stable
 * idempotency keys when connectivity returns.
 */
export function useDeliveryOfflineQueue(options: DeliveryOfflineQueueControllerOptions = {}) {
  const controllerRef = useRef<DeliveryOfflineQueueController | null>(null);
  if (!controllerRef.current) controllerRef.current = new DeliveryOfflineQueueController(options);
  const controller = controllerRef.current;

  useEffect(() => {
    controller.start();
    return () => controller.stop();
  }, [controller]);

  const snapshot = useSyncExternalStore(
    (listener) => controller.subscribe(listener),
    () => controller.getSnapshot(),
    () => controller.getSnapshot(),
  );

  return {
    ...snapshot,
    controller,
    enqueue: controller.enqueue.bind(controller),
    flush: controller.flush.bind(controller),
    retryFailed: controller.retryFailed.bind(controller),
    discard: controller.discard.bind(controller),
    clear: controller.clear.bind(controller),
  };
}

export type DeliveryOfflineQueueState = DeliveryOfflineQueueSnapshot;
