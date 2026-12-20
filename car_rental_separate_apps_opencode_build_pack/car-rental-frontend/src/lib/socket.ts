import { useEffect, useRef, useSyncExternalStore } from 'react';
import { io, type Socket } from 'socket.io-client';

export function resolveSocketOrigin(): string {
  // Socket origin is explicit configuration or the current origin behind the
  // same edge/proxy. No provider-specific hostname is embedded in the client.
  const envUrl =
    import.meta.env.VITE_SOCKET_URL ||
    import.meta.env.VITE_API_URL?.replace('/api/v1', '') ||
    import.meta.env.VITE_API_BASE_URL?.replace('/api/v1', '') ||
    (typeof window !== 'undefined' ? window.location.origin : '');
  return String(envUrl).trim().replace(/\/+$/, '');
}

const SOCKET_URL = resolveSocketOrigin();

let socket: Socket | null = null;
let currentToken: string | null = null;
const socketSubscribers = new Set<() => void>();

function notifySocketChange() {
  for (const listener of socketSubscribers) {
    try {
      listener();
    } catch {
      /* ignore */
    }
  }
}

/**
 * The one Socket.IO client for the whole app. Identity always derives from
 * the token only; every portal shares this instance instead of creating its
 * own connection.
 */
export function connectSocket(token?: string): Socket | null {
  if (!token) return null;
  if (socket && token === currentToken) {
    if (!socket.connected) socket.connect();
    return socket;
  }
  if (socket) {
    try {
      socket.removeAllListeners();
      socket.disconnect();
    } catch {
      /* ignore */
    }
    socket = null;
  }
  currentToken = token;
  socket = io(`${SOCKET_URL}/realtime`, {
    auth: { token },
    withCredentials: true,
    autoConnect: true,
    reconnection: true,
    reconnectionAttempts: 15,
    reconnectionDelay: 1000,
    transports: ['polling', 'websocket'],
  });
  socket.on('connect', notifySocketChange);
  socket.on('disconnect', notifySocketChange);
  socket.on('connect_error', notifySocketChange);
  notifySocketChange();
  return socket;
}

/** Return the shared client, optionally connecting/replacing it for a token. */
export function getSocket(token?: string): Socket | null {
  if (token !== undefined && token !== currentToken) return connectSocket(token);
  return socket;
}

export function disconnectSocket() {
  try {
    socket?.removeAllListeners();
    socket?.disconnect();
  } catch {
    /* ignore */
  }
  socket = null;
  currentToken = null;
  notifySocketChange();
}

export function subscribeSocket(listener: () => void) {
  socketSubscribers.add(listener);
  return () => {
    socketSubscribers.delete(listener);
  };
}

/** The current shared socket instance (re-renders only when it is replaced). */
export function useSocket(): Socket | null {
  return useSyncExternalStore(
    subscribeSocket,
    () => socket,
    () => null,
  );
}

/** Subscribe to a realtime event on the shared client; handler ref stays fresh. */
export function useRealtime<T = unknown>(event: string, handler: (data: T) => void, enabled = true) {
  const ref = useRef(handler);
  ref.current = handler;
  const client = useSocket();
  useEffect(() => {
    if (!enabled || !client) return;
    const listener = (data: T) => ref.current(data);
    client.on(event, listener);
    return () => {
      client.off(event, listener);
    };
  }, [event, enabled, client]);
}
