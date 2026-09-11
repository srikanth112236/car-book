import { useEffect, useRef } from 'react';
import { io, type Socket } from 'socket.io-client';

function getSocketUrl(): string {
  const envUrl = import.meta.env.VITE_SOCKET_URL || import.meta.env.VITE_API_URL?.replace('/api/v1', '') || import.meta.env.VITE_API_BASE_URL?.replace('/api/v1', '') || 'https://car-rental-backend-2fat.onrender.com';
  let cleanUrl = envUrl.trim();
  if (cleanUrl.includes('car-rental-backend.onrender.com')) {
    cleanUrl = cleanUrl.replace('car-rental-backend.onrender.com', 'car-rental-backend-2fat.onrender.com');
  }
  return cleanUrl;
}

const SOCKET_URL = getSocketUrl();

let socket: Socket | null = null;
let currentToken: string | null = null;

export function getSocket(token?: string): Socket {
  // Recreate the socket when the token changes so identity always derives from the token only.
  if (socket && token !== undefined && token !== currentToken) {
    try {
      socket.disconnect();
    } catch {
      /* ignore */
    }
    socket = null;
  }
  if (socket) return socket;
  currentToken = token ?? null;
  socket = io(`${SOCKET_URL}/realtime`, {
    auth: token ? { token } : {},
    autoConnect: false,
    reconnectionAttempts: 5,
  });
  return socket;
}

export function disconnectSocket() {
  try {
    socket?.disconnect();
  } catch {
    /* ignore */
  }
  socket = null;
  currentToken = null;
}

/** Subscribe to a realtime event; handler ref stays fresh. */
export function useRealtime<T = unknown>(event: string, handler: (data: T) => void, enabled = true) {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => {
    if (!enabled) return;
    const s = socket;
    if (!s?.connected) return;
    const listener = (data: T) => ref.current(data);
    s.on(event, listener);
    return () => {
      s.off(event, listener);
    };
  }, [event, enabled]);
}
