/**
 * Real-time Cross-Tab & Cross-Device Event Bus for Instant Handover Sync
 * Syncs KYC Document uploads, QR Pass Scans, and Inspection Videos
 * across Customer, Admin, and Staff portals in real-time.
 */

import { api } from '@/lib/api-client';
import { getSocket, subscribeSocket } from '@/lib/socket';

export interface HandoverRealtimeEvent {
  type:
    | 'KYC_SUBMITTED'
    | 'QR_SCANNED'
    | 'PICKUP_SAVED'
    | 'RETURN_SAVED'
    | 'RETURN_VERIFIED'
    | 'PAYMENT_COMPLETED'
    | 'PICKUP_QR_VERIFIED'
    | 'RETURN_QR_VERIFIED';
  companyId?: string;
  bookingId: string;
  bookingNumber: string;
  senderRole: 'customer' | 'admin' | 'staff' | 'driver';
  timestamp: string;
  payload?: any;
  kycData?: any;
  handoverData?: any;
  amount?: number;
}

const CHANNEL_NAME = 'wh-handover-realtime-channel';
const EVENT_NAME = 'wh-handover-event';
const SERVER_EVENT = 'booking.handover_updated';

const serverCallbacks = new Set<(event: HandoverRealtimeEvent) => void>();
const boundSockets = new WeakSet<object>();

function bindServerBridge() {
  const s = getSocket();
  if (!s || boundSockets.has(s as object)) return;
  boundSockets.add(s as object);
  s.on(SERVER_EVENT, (data: any) => {
    const raw = data?.handover ?? data?.payload ?? data;
    if (!raw?.type || !raw?.bookingId) return;
    const event: HandoverRealtimeEvent = {
      ...raw,
      companyId: raw.companyId || data?.companyId,
      senderRole: raw.senderRole || data?.senderRole || 'admin',
      timestamp: raw.timestamp || data?.at || new Date().toISOString(),
    };
    for (const callback of serverCallbacks) {
      try {
        callback(event);
      } catch {
        /* one subscriber must not break the rest */
      }
    }
  });
}

subscribeSocket(bindServerBridge);
bindServerBridge();

let broadcastChannel: BroadcastChannel | null = null;
if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
  try {
    broadcastChannel = new BroadcastChannel(CHANNEL_NAME);
  } catch {
    broadcastChannel = null;
  }
}

export function emitHandoverRealtimeEvent(event: HandoverRealtimeEvent) {
  let resolvedCompanyId = event.companyId;
  if (!resolvedCompanyId) {
    try {
      const rawUser = localStorage.getItem('wh-staff-user');
      if (rawUser) {
        resolvedCompanyId = JSON.parse(rawUser)?.companyId;
      }
      if (!resolvedCompanyId) {
        const rawCust = localStorage.getItem('wh-customer-identity');
        if (rawCust) {
          const parsed = JSON.parse(rawCust);
          resolvedCompanyId = parsed?.companyId || parsed?.user?.companyId;
        }
      }
    } catch {
      /* ignore */
    }
  }

  const finalEvent: HandoverRealtimeEvent = {
    ...event,
    companyId: resolvedCompanyId,
  };

  // 1. Broadcast via BroadcastChannel across all open browser tabs/windows
  if (broadcastChannel) {
    try {
      broadcastChannel.postMessage(finalEvent);
    } catch {
      /* fallback to window event */
    }
  }

  // 2. Dispatch local DOM CustomEvent
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(EVENT_NAME, { detail: finalEvent }));
  }

  // 3. Bridge to the server so the other roles receive it on their devices.
  // BroadcastChannel only reaches tabs in the same browser profile.
  if (typeof navigator === 'undefined' || navigator.onLine !== false) {
    void api('/realtime/handover', { method: 'POST', body: finalEvent }).catch(() => {
      /* offline/transient: the local event still applies immediately */
    });
  }
}

export function subscribeHandoverRealtimeEvent(
  callback: (event: HandoverRealtimeEvent) => void,
  opts?: { companyId?: string; bookingId?: string },
) {
  const accept = (ev: HandoverRealtimeEvent): boolean => {
    // Tenant isolation: strictly reject events from other companies or events missing companyId when scoped.
    if (opts?.companyId) {
      if (!ev.companyId || ev.companyId !== opts.companyId) return false;
    }
    if (opts?.bookingId) {
      if (!ev.bookingId || ev.bookingId !== opts.bookingId) return false;
    }
    return true;
  };
  // Handler for BroadcastChannel messages
  const handleBroadcast = (ev: MessageEvent<HandoverRealtimeEvent>) => {
    if (ev.data && ev.data.type) {
      if (!accept(ev.data)) return;
      callback(ev.data);
    }
  };

  // Handler for local CustomEvents
  const handleCustomEvent = (ev: Event) => {
    const customEv = ev as CustomEvent<HandoverRealtimeEvent>;
    if (customEv.detail) {
      if (!accept(customEv.detail)) return;
      callback(customEv.detail);
    }
  };

  if (broadcastChannel) {
    broadcastChannel.addEventListener('message', handleBroadcast);
  }
  if (typeof window !== 'undefined') {
    window.addEventListener(EVENT_NAME, handleCustomEvent);
  }

  // Server-originated events (other browser/device) fan out through the same
  // handler as local BroadcastChannel events.
  serverCallbacks.add(callback);
  bindServerBridge();

  return () => {
    serverCallbacks.delete(callback);
    if (broadcastChannel) {
      broadcastChannel.removeEventListener('message', handleBroadcast);
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener(EVENT_NAME, handleCustomEvent);
    }
  };
}
