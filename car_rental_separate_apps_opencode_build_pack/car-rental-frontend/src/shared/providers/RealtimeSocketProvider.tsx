import { createContext, useContext, useEffect, useState, useRef, ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { io, Socket } from 'socket.io-client';
import { readSession } from '@/lib/api-client';
import { useAuthStore } from '@/app/store';
import { useToast } from '@/shared/components/feedback/Toast';

interface RealtimeSocketContextType {
  socket: Socket | null;
  isConnected: boolean;
}

const RealtimeSocketContext = createContext<RealtimeSocketContextType>({
  socket: null,
  isConnected: false,
});

export const useRealtimeSocket = () => useContext(RealtimeSocketContext);

export function RealtimeSocketProvider({ children }: { children: ReactNode }) {
  const [socket, setSocket] = useState<Socket | null>(null);
  const [isConnected, setIsConnected] = useState(false);
  const user = useAuthStore((s) => s.user);
  const queryClient = useQueryClient();
  const toast = useToast();
  const socketRef = useRef<Socket | null>(null);
  const tokenRef = useRef<string | null>(null);

  useEffect(() => {
    const session = readSession();
    const token = session?.accessToken ?? null;

    const envApi = import.meta.env.VITE_API_URL || import.meta.env.VITE_API_BASE_URL || 'https://car-rental-backend-2fat.onrender.com';
    let rawApi = envApi.trim();
    if (rawApi.includes('car-rental-backend.onrender.com')) {
      rawApi = rawApi.replace('car-rental-backend.onrender.com', 'car-rental-backend-2fat.onrender.com');
    }
    const apiOrigin = new URL(rawApi).origin;

    // Recreate the socket whenever the token changes (login/logout/tenant switch).
    if (socketRef.current) {
      if (tokenRef.current === token && socketRef.current.connected) {
        return;
      }
      try {
        socketRef.current.disconnect();
      } catch {
        /* ignore */
      }
      socketRef.current = null;
      setSocket(null);
      setIsConnected(false);
    }
    if (!token) {
      tokenRef.current = null;
      return;
    }
    tokenRef.current = token;

    // Connect to WebSocket backend namespace '/realtime' — identity derives from the token only.
    const socketInstance = io(`${apiOrigin}/realtime`, {
      auth: { token },
      transports: ['polling', 'websocket'],
      reconnection: true,
      reconnectionAttempts: 15,
      reconnectionDelay: 1000,
      autoConnect: true,
    });

    socketRef.current = socketInstance;

    socketInstance.on('connect', () => {
      setIsConnected(true);
    });

    socketInstance.on('disconnect', () => {
      setIsConnected(false);
    });

    socketInstance.on('connect_error', () => {
      setIsConnected(false);
    });

    // Listen to real-time domain events across all roles
    const domainEvents = [
      'booking.created',
      'booking.confirmed',
      'booking.cancelled',
      'booking.status_changed',
      'lead.created',
      'lead.stage_changed',
      'ticket.created',
      'ticket.comment_added',
      'ticket.status_changed',
      'payment.received',
      'invoice.created',
      'partner.commission',
      'subscription.renewed',
      'tenant.created',
    ];

    domainEvents.forEach((eventName) => {
      socketInstance.on(eventName, (data: any) => {
        // Scoped React Query invalidation (E8) - prevents global cache purge storm
        const [domain] = eventName.split('.');
        switch (domain) {
          case 'booking':
            void queryClient.invalidateQueries({ queryKey: ['admin', 'bookings'] });
            void queryClient.invalidateQueries({ queryKey: ['bookings'] });
            if (data?.bookingId) {
              void queryClient.invalidateQueries({ queryKey: ['booking', data.bookingId] });
            }
            break;
          case 'lead':
            void queryClient.invalidateQueries({ queryKey: ['leads'] });
            break;
          case 'ticket':
            void queryClient.invalidateQueries({ queryKey: ['tickets'] });
            break;
          case 'payment':
          case 'invoice':
            void queryClient.invalidateQueries({ queryKey: ['finance'] });
            void queryClient.invalidateQueries({ queryKey: ['invoices'] });
            break;
          case 'subscription':
            void queryClient.invalidateQueries({ queryKey: ['subscriptions'] });
            break;
          case 'partner':
            void queryClient.invalidateQueries({ queryKey: ['partner'] });
            break;
          default:
            void queryClient.invalidateQueries({ queryKey: [domain] });
            break;
        }

        // Trigger dynamic Toast alert for user
        const title = eventName.replace('.', ' ').toUpperCase();
        const msg = data?.payload?.message || data?.message || `Realtime update received: ${eventName}`;
        toast(`⚡ ${title}: ${msg}`, 'info');
      });
    });

    setSocket(socketInstance);

    return () => {
      // Gracefully close on unmount only if connected
      if (socketRef.current && socketRef.current.connected) {
        socketRef.current.disconnect();
        socketRef.current = null;
      }
    };
  }, [user?._id, queryClient, toast]);

  return (
    <RealtimeSocketContext.Provider value={{ socket, isConnected }}>
      {children}
    </RealtimeSocketContext.Provider>
  );
}
