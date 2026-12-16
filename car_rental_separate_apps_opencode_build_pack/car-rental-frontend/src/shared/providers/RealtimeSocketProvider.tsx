import { createContext, useContext, useEffect, useState, ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { Socket } from 'socket.io-client';
import { readSession } from '@/lib/api-client';
import { useAuthStore } from '@/app/store';
import { useToast } from '@/shared/components/feedback/Toast';
import { connectSocket, useSocket } from '@/lib/socket';
import { notifyEntitlementsChanged } from '@/app/entitlements-cache';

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
  const socket = useSocket();
  const [isConnected, setIsConnected] = useState(false);
  const user = useAuthStore((s) => s.user);
  const queryClient = useQueryClient();
  const toast = useToast();

  // Connect the shared client exactly once per access token.
  useEffect(() => {
    const session = readSession();
    if (!session?.accessToken) return;
    connectSocket(session.accessToken);
  }, [user?._id]);

  useEffect(() => {
    if (!socket) {
      setIsConnected(false);
      return;
    }
    const sync = () => setIsConnected(socket.connected);
    sync();
    socket.on('connect', sync);
    socket.on('disconnect', sync);
    socket.on('connect_error', sync);
    return () => {
      socket.off('connect', sync);
      socket.off('disconnect', sync);
      socket.off('connect_error', sync);
    };
  }, [socket]);

  // Live plan/branch entitlement changes: clear cached maps and refetch gates.
  useEffect(() => {
    if (!socket) return;
    const onEntitlementsChanged = (data: any) => {
      const currentCompany = useAuthStore.getState().user?.companyId;
      if (data?.companyId && currentCompany && data.companyId !== currentCompany) return;
      notifyEntitlementsChanged();
      void queryClient.invalidateQueries();
    };
    socket.on('entitlements:changed', onEntitlementsChanged);
    return () => {
      socket.off('entitlements:changed', onEntitlementsChanged);
    };
  }, [socket, queryClient]);

  // Listen to real-time domain events across all roles.
  useEffect(() => {
    if (!socket) return;
    const domainEvents = [
      'booking.created',
      'booking.confirmed',
      'booking.cancelled',
      'booking.status_changed',
      'booking.handover_updated',
      'booking.assets_released',
      'booking.rescheduled',
      'booking.message',
      'driver.assigned',
      'driver.accepted',
      'driver.arrived',
      'driver.status_changed',
      'ride.started',
      'ride.completed',
      'inspection.submitted',
      'inspection.approved',
      'inspection.rejected',
      'inspection.damage_disputed',
      'contract.signed',
      'lead.created',
      'lead.assigned',
      'lead.status_changed',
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

    const handlers: Array<{ event: string; handler: (data: any) => void }> = [];
    domainEvents.forEach((eventName) => {
      const handler = (data: any) => {
        if (data?.id && data?.at) {
          try {
            socket.emit('realtime:ack', { eventId: data.id, at: data.at, event: eventName });
          } catch {
            /* telemetry must never break the UI */
          }
        }
        if (eventName === 'booking.message') {
          void queryClient.invalidateQueries({ queryKey: ['portal', 'booking-messages'] });
          void queryClient.invalidateQueries({ queryKey: ['driver', 'booking-messages'] });
          return;
        }
        const [domain] = eventName.split('.');
        switch (domain) {
          case 'booking':
            void queryClient.invalidateQueries({ queryKey: ['admin', 'bookings'] });
            void queryClient.invalidateQueries({ queryKey: ['bookings'] });
            void queryClient.invalidateQueries({ queryKey: ['dispatch'] });
            void queryClient.invalidateQueries({ queryKey: ['dispatch-board'] });
            void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
            void queryClient.invalidateQueries({ queryKey: ['reports'] });
            void queryClient.invalidateQueries({ queryKey: ['driver', 'duty'] });
            void queryClient.invalidateQueries({ queryKey: ['driver', 'dispatch'] });
            void queryClient.invalidateQueries({ queryKey: ['portal'] });
            void queryClient.invalidateQueries({ queryKey: ['customer'] });
            if (data?.bookingId) {
              void queryClient.invalidateQueries({ queryKey: ['booking', data.bookingId] });
              void queryClient.invalidateQueries({
                queryKey: ['admin', 'booking', data.bookingId],
              });
            }
            break;
          case 'lead':
            void queryClient.invalidateQueries({ queryKey: ['leads'] });
            break;
          case 'inspection':
          case 'contract':
            void queryClient.invalidateQueries({ queryKey: ['admin', 'bookings'] });
            void queryClient.invalidateQueries({ queryKey: ['bookings'] });
            void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
            void queryClient.invalidateQueries({ queryKey: ['reports'] });
            void queryClient.invalidateQueries({ queryKey: ['driver', 'duty'] });
            void queryClient.invalidateQueries({ queryKey: ['portal'] });
            if (data?.bookingId) {
              void queryClient.invalidateQueries({
                queryKey: ['admin', 'booking', data.bookingId],
              });
              void queryClient.invalidateQueries({ queryKey: ['booking', data.bookingId] });
            }
            break;
          case 'driver':
          case 'ride':
            void queryClient.invalidateQueries({ queryKey: ['driver'] });
            void queryClient.invalidateQueries({ queryKey: ['drivers'] });
            void queryClient.invalidateQueries({ queryKey: ['dispatch'] });
            void queryClient.invalidateQueries({ queryKey: ['dispatch-board'] });
            void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
            void queryClient.invalidateQueries({ queryKey: ['bookings'] });
            break;
          case 'ticket':
            void queryClient.invalidateQueries({ queryKey: ['tickets'] });
            break;
          case 'payment':
          case 'invoice':
            void queryClient.invalidateQueries({ queryKey: ['finance'] });
            void queryClient.invalidateQueries({ queryKey: ['payments'] });
            void queryClient.invalidateQueries({ queryKey: ['invoices'] });
            void queryClient.invalidateQueries({ queryKey: ['bookings'] });
            void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
            void queryClient.invalidateQueries({ queryKey: ['reports'] });
            void queryClient.invalidateQueries({ queryKey: ['portal'] });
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

        const title = eventName.replace(/\./g, ' ').toUpperCase();
        const msg =
          data?.payload?.message || data?.summary || data?.message || `Realtime update received: ${eventName}`;
        toast(`⚡ ${title}: ${msg}`, 'info');
      };
      handlers.push({ event: eventName, handler });
      socket.on(eventName, handler);
    });

    return () => {
      for (const { event, handler } of handlers) socket.off(event, handler);
    };
  }, [socket, queryClient, toast]);

  return (
    <RealtimeSocketContext.Provider value={{ socket, isConnected }}>
      {children}
    </RealtimeSocketContext.Provider>
  );
}
