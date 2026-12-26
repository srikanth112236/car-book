import { io, type Socket } from 'socket.io-client';
import {
  REWARD_REALTIME_EVENTS,
  type RewardsSyncStatus,
} from '../lib/rewardsSync';

export interface RewardsHint {
  event: string;
  data: Record<string, any>;
  ts?: string;
}

export interface RewardsRealtimeCallbacks {
  onHint: (hint: RewardsHint) => void;
  onConnectionChange?: (status: RewardsSyncStatus) => void;
  /** Fired on every successful (re)connect so screens can refetch missed hints. */
  onConnected?: () => void;
}

type Subscriber = { callbacks: RewardsRealtimeCallbacks };

let sharedSocket: Socket | null = null;
const subscribers = new Set<Subscriber>();

function broadcastStatus(status: RewardsSyncStatus) {
  for (const sub of [...subscribers]) {
    try {
      sub.callbacks.onConnectionChange?.(status);
    } catch {
      /* listener errors must not break the socket */
    }
  }
}

function broadcastConnected() {
  for (const sub of [...subscribers]) {
    try {
      sub.callbacks.onConnected?.();
    } catch {
      /* ignore */
    }
  }
}

function broadcastHint(hint: RewardsHint) {
  for (const sub of [...subscribers]) {
    try {
      sub.callbacks.onHint(hint);
    } catch {
      /* ignore */
    }
  }
}

function openSharedSocket(
  baseOrigin: string,
  getAccessToken: () => string | null,
): Socket | null {
  if (!getAccessToken()) {
    broadcastStatus('offline');
    return null;
  }
  const socket = io(`${baseOrigin}/rides`, {
    transports: ['websocket'],
    // Resolve the token at each handshake/reconnect so refreshed tokens work.
    auth: (cb: (data: Record<string, unknown>) => void) => cb({ token: getAccessToken() ?? '' }),
    reconnection: true,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 15000,
  });
  socket.on('connect', () => {
    socket.emit('subject:subscribe', {});
    broadcastStatus('live');
    broadcastConnected();
  });
  socket.on('disconnect', () => {
    broadcastStatus('reconnecting');
  });
  socket.on('connect_error', () => {
    broadcastStatus('reconnecting');
  });
  for (const event of REWARD_REALTIME_EVENTS) {
    socket.on(event, (payload: any) => {
      const data =
        payload && typeof payload === 'object' && !Array.isArray(payload)
          ? (payload as Record<string, any>)
          : {};
      const ts = typeof data.ts === 'string' ? data.ts : new Date().toISOString();
      broadcastHint({ event, data, ts });
      try {
        socket.emit('realtime:ack', { event, at: ts });
      } catch {
        /* ack is best-effort for delivery latency metrics */
      }
    });
  }
  return socket;
}

/**
 * Ref-counted shared `/rides` subject-room connection for rewards hints.
 *
 * Multiple mounted screens share one socket. The socket joins the token-bound
 * subject room (`captain:{riderId}` / `customer:{customerId}`) on connect; every
 * hint is a refetch signal only (REST snapshot is authoritative) and is acked
 * for delivery-latency metrics.
 */
export function subscribeRewardsRealtime(
  baseOrigin: string,
  getAccessToken: () => string | null,
  callbacks: RewardsRealtimeCallbacks,
): () => void {
  const subscriber: Subscriber = { callbacks };
  subscribers.add(subscriber);
  if (!sharedSocket) {
    sharedSocket = openSharedSocket(baseOrigin, getAccessToken);
    if (sharedSocket?.connected) {
      callbacks.onConnectionChange?.('live');
      callbacks.onConnected?.();
    }
  } else if (sharedSocket.connected) {
    callbacks.onConnectionChange?.('live');
    callbacks.onConnected?.();
  } else if (!getAccessToken()) {
    callbacks.onConnectionChange?.('offline');
  }
  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    subscribers.delete(subscriber);
    if (subscribers.size === 0 && sharedSocket) {
      const socket = sharedSocket;
      sharedSocket = null;
      socket.removeAllListeners();
      socket.disconnect();
    }
  };
}
