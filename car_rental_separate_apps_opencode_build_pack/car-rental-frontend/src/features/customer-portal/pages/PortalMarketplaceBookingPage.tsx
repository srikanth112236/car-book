import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { portalApi } from '../api/portal.api';
import { BookingDetailView } from '@/features/public/components/marketplace/BookingDetail';
import { BookingChat } from '@/features/public/components/marketplace/BookingChat';
import { BookingDetailSkeleton } from '@/features/public/components/marketplace/MarketplaceSkeletons';
import type { MarketplaceBookingDetail } from '@/features/public/types/marketplace';

/** Customer portal marketplace booking detail (Phase 5, shared component). */
export function PortalMarketplaceBookingPage() {
  const { id } = useParams<{ id: string }>();
  const [detail, setDetail] = useState<MarketplaceBookingDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [cancelBusy, setCancelBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    portalApi
      .marketplaceBookingDetail(String(id || ''))
      .then((data) => {
        if (!cancelled) setDetail(data as MarketplaceBookingDetail);
      })
      .catch((e: any) => {
        if (!cancelled) {
          setDetail(null);
          setError(e?.message || 'Could not load the booking');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [id, reloadKey]);

  const cancel = async () => {
    if (!detail) return;
    const reason = window.prompt(`Why cancel ${detail.bookingNumber}? (optional)`) || undefined;
    if (!window.confirm(`Cancel ${detail.bookingNumber}? The cancellation policy shown decides any refund.`)) return;
    setCancelBusy(true);
    setError('');
    setMessage('');
    try {
      const result: any = await portalApi.cancelMarketplaceBooking(detail._id, reason);
      setMessage(
        `${detail.bookingNumber} cancelled. Refund tier: ${result?.tier ?? 'none'} (${result?.refundPct ?? 0}%).`,
      );
      setReloadKey((k) => k + 1);
    } catch (e: any) {
      setError(e?.message || 'Could not cancel the booking');
    } finally {
      setCancelBusy(false);
    }
  };

  if (loading && !detail) {
    return (
      <div className="mk-root min-h-screen bg-[#f7f4ee] pb-10">
        <BookingDetailSkeleton />
      </div>
    );
  }

  if (!detail) {
    return (
      <div className="min-h-screen bg-[#f7f4ee] p-6">
        <div className="mx-auto max-w-5xl rounded-2xl border border-red-200 bg-red-50 p-6 text-sm text-red-700">
          {error || 'Booking not found'}
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#f7f4ee]">
      <BookingDetailView
        detail={detail}
        onCancel={cancel}
        cancelBusy={cancelBusy}
        error={error}
        message={message}
        backLink={{ to: '/customer/marketplace', label: 'Back to marketplace trips' }}
        chat={<BookingChat mode="portal" bookingRef={detail._id} />}
      />
    </div>
  );
}
