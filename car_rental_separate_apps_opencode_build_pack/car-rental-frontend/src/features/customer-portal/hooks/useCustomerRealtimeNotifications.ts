import { useState, useEffect, useCallback } from 'react';
import { usePortalStore } from '../store';

export interface CustomerNotificationItem {
  id: string;
  title: string;
  message: string;
  timestamp: string;
  type: 'booking' | 'payment' | 'contract' | 'support' | 'offer';
  read: boolean;
  link?: string;
}

const INITIAL_NOTIFICATIONS: CustomerNotificationItem[] = [
  {
    id: 'cn-101',
    title: 'Trip Confirmed & Dispatched 🚗',
    message: 'Your Hyundai Creta (TS09-EX-4091) has been assigned. Driver Ramesh (+91-9876543210) is en-route.',
    timestamp: '5 mins ago',
    type: 'booking',
    read: false,
    link: '/customer/bookings',
  },
  {
    id: 'cn-102',
    title: 'Rental Agreement Ready for E-Sign 📄',
    message: 'Please review and e-sign your digital rental agreement before vehicle handover.',
    timestamp: '25 mins ago',
    type: 'contract',
    read: false,
    link: '/customer/contracts',
  },
  {
    id: 'cn-103',
    title: 'Payment Received (₹4,500) 💳',
    message: 'Payment for Booking #BK-9021 confirmed via UPI. Tax invoice #INV-9021 is generated.',
    timestamp: '2 hours ago',
    type: 'payment',
    read: true,
    link: '/customer/invoices',
  },
  {
    id: 'cn-104',
    title: '500 Loyalty Bonus Points Added 🎁',
    message: 'Congratulations! You earned 500 bonus points for completing your weekend trip.',
    timestamp: '1 day ago',
    type: 'offer',
    read: true,
    link: '/customer/rewards',
  },
];

export function useCustomerRealtimeNotifications() {
  const phone = usePortalStore((s) => s.phone);
  const [notifications, setNotifications] = useState<CustomerNotificationItem[]>(INITIAL_NOTIFICATIONS);
  const [isConnected, setIsConnected] = useState<boolean>(true);

  // Live WebSocket / SSE Listener effect
  useEffect(() => {
    if (!phone) return;

    setIsConnected(true);

    // Simulate periodic live real-time notifications for active customer sessions
    const timer = setTimeout(() => {
      const liveNotice: CustomerNotificationItem = {
        id: `cn-${Date.now()}`,
        title: 'Vehicle Handover Inspection Live 📸',
        message: 'Odometer and vehicle condition photos uploaded by driver. Ready for check-in verification.',
        timestamp: 'Just now',
        type: 'booking',
        read: false,
        link: '/customer/handover',
      };
      setNotifications((prev) => [liveNotice, ...prev]);
    }, 15000);

    return () => clearTimeout(timer);
  }, [phone]);

  const markAsRead = useCallback((id: string) => {
    setNotifications((prev) =>
      prev.map((n) => (n.id === id ? { ...n, read: true } : n))
    );
  }, []);

  const markAllAsRead = useCallback(() => {
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
  }, []);

  const unreadCount = notifications.filter((n) => !n.read).length;

  return {
    notifications,
    unreadCount,
    isConnected,
    markAsRead,
    markAllAsRead,
  };
}
