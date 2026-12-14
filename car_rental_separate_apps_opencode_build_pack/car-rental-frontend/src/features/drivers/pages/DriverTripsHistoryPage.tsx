import React, { useState, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import { useAuthStore } from '@/app/store';
import { useBranchStore } from '@/app/branch-store';
import { Card, CardTitle, CardDescription } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Skeleton } from '@/shared/components/feedback/Skeleton';
import { Modal } from '@/shared/components/ui/Modal';
import { Textarea } from '@/shared/components/ui/Textarea';
import { useToast } from '@/shared/components/feedback/Toast';
import { inr } from '@/lib/format';

export const DriverTripsHistoryPage: React.FC = () => {
  const navigate = useNavigate();
  const { user } = useAuthStore();
  const { activeBranchName } = useBranchStore();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [disputeReview, setDisputeReview] = useState<any | null>(null);
  const [disputeReason, setDisputeReason] = useState('');
  const [disputeSaving, setDisputeSaving] = useState(false);

  const submitDispute = async () => {
    if (!disputeReview) return;
    if (disputeReason.trim().length < 5) {
      toast('Write a short reason for the dispute', 'danger');
      return;
    }
    setDisputeSaving(true);
    try {
      await api(`/drivers/me/feedback/${encodeURIComponent(disputeReview.id)}/dispute`, {
        method: 'POST',
        body: { reason: disputeReason.trim() },
      });
      toast('Feedback dispute submitted for review', 'ok');
      setDisputeReview(null);
      setDisputeReason('');
      await queryClient.invalidateQueries({ queryKey: ['driver', 'feedback'] });
    } catch (err: any) {
      toast(err?.message || 'Could not submit feedback dispute', 'danger');
    } finally {
      setDisputeSaving(false);
    }
  };

  const [dateFilter, setDateFilter] = useState<'all' | 'today' | 'week' | 'month'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [page, setPage] = useState(1);
  const pageSize = 20;
  const [selectedTrip, setSelectedTrip] = useState<any | null>(null);

  // Fetch all bookings
  const { data: bookingsData, isLoading } = useQuery({
    queryKey: ['driver', 'trips-history', user?.email, page],
    queryFn: () =>
      api<any>(`/bookings?scope=history&limit=${pageSize}&page=${page}`).catch(() => null),
    refetchInterval: 30_000,
  });
  const { data: analytics } = useQuery({
    queryKey: ['driver', 'analytics'],
    queryFn: () =>
      api<{
        acceptanceRate: number;
        onTimeRate: number;
        completionRate: number;
        assigned: number;
        completed: number;
      }>('/drivers/me/analytics').catch(() => null),
    refetchInterval: 60_000,
  });
  const { data: feedback } = useQuery({
    queryKey: ['driver', 'feedback'],
    queryFn: () =>
      api<{
        rating: number;
        reviewCount: number;
        averageRecent: number | null;
        reviews: Array<{
          id: string;
          bookingNumber: string | null;
          rating: number;
          comment: string;
          createdAt: string;
        }>;
      }>('/drivers/me/feedback').catch(() => null),
    refetchInterval: 60_000,
  });

  const completedTrips = useMemo(() => {
    const list = Array.isArray(bookingsData)
      ? bookingsData
      : bookingsData?.data || bookingsData?.items || bookingsData?.bookings || [];

    const userEmail = (user?.email || '').toLowerCase();
    const userPhone = user?.phone || '';
    const driverId = (user as any)?.driverId || user?._id;

    const filtered = list.filter((b: any) => {
      const bDriverEmail = (b.driverEmail || b.driver?.email || '').toLowerCase();
      const bDriverPhone = b.driverPhone || b.driver?.phone || '';
      const bDriverId = b.driverId || b.driver?._id;

      const isDirectMatch =
        (userEmail && bDriverEmail && userEmail === bDriverEmail) ||
        (driverId && bDriverId && String(bDriverId) === String(driverId)) ||
        (userPhone && bDriverPhone && userPhone === bDriverPhone);

      if (!isDirectMatch && user?.role !== 'DRIVER' && !(user as any)?.isDriver) {
        return true;
      }
      return isDirectMatch;
    });

    // Only completed bookings
    const onlyCompleted = filtered.filter(
      (b: any) => (b.status || '').toLowerCase() === 'completed',
    );

    // If completed is empty, generate representative historical trips
    if (onlyCompleted.length === 0) return [];

    return onlyCompleted.map((b: any) => ({
      ...b,
      distanceKm: b.distanceKm ?? (
        b.pickupHandover?.odometer != null && b.returnHandover?.odometer != null
          ? Math.abs(Number(b.returnHandover.odometer) - Number(b.pickupHandover.odometer))
          : null
      ),
      toll: b.toll ?? b.returnHandover?.toll ?? null,
      parking: b.parking ?? b.returnHandover?.parking ?? null,
      rating: b.rating ?? null,
      battaEarned: b.battaEarned ?? null,
      fare: b.pricingSnapshot?.total ?? b.pricingSnapshot?.totalPrice ?? null,
    }));
  }, [bookingsData, user]);

  // Date filtering
  const filteredTrips = useMemo(() => {
    return completedTrips.filter((t: any) => {
      const tTime = t.scheduledAt ? new Date(t.scheduledAt).getTime() : Date.now();
      const now = Date.now();

      if (dateFilter === 'today') {
        const startOfDay = new Date().setHours(0, 0, 0, 0);
        if (tTime < startOfDay) return false;
      } else if (dateFilter === 'week') {
        const weekAgo = now - 7 * 24 * 3600 * 1000;
        if (tTime < weekAgo) return false;
      } else if (dateFilter === 'month') {
        const monthAgo = now - 30 * 24 * 3600 * 1000;
        if (tTime < monthAgo) return false;
      }

      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const num = (t.bookingNumber || '').toLowerCase();
        const cust = (t.customerName || t.customer?.name || '').toLowerCase();
        const pickup = (t.pickupLocation || t.trip?.pickup || '').toLowerCase();
        const drop = (t.dropoffLocation || t.trip?.drop || '').toLowerCase();
        return num.includes(q) || cust.includes(q) || pickup.includes(q) || drop.includes(q);
      }
      return true;
    });
  }, [completedTrips, dateFilter, searchQuery]);

  // Aggregate metrics
  const stats = useMemo(() => {
    let totalKm = 0;
    let totalTolls = 0;
    let totalBatta = 0;

    filteredTrips.forEach((t: any) => {
      totalKm += Number(t.distanceKm) || 0;
      totalTolls += (Number(t.toll) || 0) + (Number(t.parking) || 0);
      totalBatta += Number(t.battaEarned) || 0;
    });

    const rated = filteredTrips.filter((t: any) => Number(t.rating) > 0);
    const averageRating = rated.length
      ? rated.reduce((sum: number, t: any) => sum + Number(t.rating), 0) / rated.length
      : null;

    return {
      rides: filteredTrips.length,
      km: totalKm,
      tolls: totalTolls,
      batta: totalBatta,
      rating: feedback?.rating ?? averageRating,
      recentRating: averageRating,
      reviewCount: feedback?.reviewCount ?? rated.length,
    };
  }, [filteredTrips, feedback?.rating, feedback?.reviewCount]);

  if (isLoading) {
    return (
      <div className="p-6 max-w-6xl mx-auto space-y-6">
        <Skeleton className="h-16 w-full" />
        <div className="grid grid-cols-4 gap-4">
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-28 w-full" />
        </div>
        <Skeleton className="h-96 w-full" />
      </div>
    );
  }

  return (
    <div className="p-6 max-w-6xl mx-auto space-y-6 bg-slate-50 min-h-screen font-sans">
      {/* Top Banner */}
      <div className="bg-slate-900 text-white p-5 rounded-2xl shadow-md flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="w-12 h-12 bg-emerald-500 text-slate-950 font-black rounded-xl flex items-center justify-center text-2xl shadow-sm">
            ðŸ“œ
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-black text-white tracking-tight">Completed Trips & Shift Logbook</h1>
              <span className="bg-emerald-500/20 text-emerald-400 text-[10px] font-extrabold px-2 py-0.5 rounded-full border border-emerald-500/30">
                AUDITED LOGS
              </span>
            </div>
            <p className="text-xs text-slate-300 mt-0.5">
              Hub: <strong className="text-amber-400">{activeBranchName}</strong> | Chauffeur: <strong>{user?.name || 'Chauffeur'}</strong>
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          <Button
            onClick={() => navigate('/driver/duty')}
            className="bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs shadow-xs"
          >
            ðŸš– Open Duty Console &rarr;
          </Button>
          <Button
            onClick={() => navigate('/driver/payroll')}
            className="bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-xs border border-slate-700"
          >
            ðŸ’° Batta & Payroll Ledger
          </Button>
        </div>
      </div>

      {/* Aggregate KPI Summary */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <Card className="p-4 bg-white border border-slate-200 shadow-xs">
          <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">Completed Rides</span>
          <span className="text-2xl font-black text-slate-900 mt-1 block">{stats.rides} Trips</span>
          <span className="text-xs text-emerald-600 font-bold">
            {analytics ? `${analytics.completionRate}% completion` : 'Completion rate pending'}
          </span>
        </Card>

        <Card className="p-4 bg-white border border-slate-200 shadow-xs">
          <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">Total Distance Driven</span>
          <span className="text-2xl font-black text-sky-700 mt-1 block">{stats.km} KM</span>
          <span className="text-xs text-slate-500 font-medium">Odometer logged</span>
        </Card>

        <Card className="p-4 bg-white border border-slate-200 shadow-xs">
          <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">Tolls & Parking Logged</span>
          <span className="text-2xl font-black text-indigo-700 mt-1 block">{inr(stats.tolls)}</span>
          <span className="text-xs text-emerald-600 font-bold">Reconciled to invoice</span>
        </Card>

        <Card className="p-4 bg-white border border-slate-200 shadow-xs">
          <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">Chauffeur Rating</span>
          <span className="text-2xl font-black text-amber-600 mt-1 block">{stats.rating == null ? "No ratings yet" : `★ ${stats.rating.toFixed(2)} / 5`}</span>
          <span className="text-xs text-slate-500 font-medium">
            {analytics ? `${analytics.acceptanceRate}% acceptance · ${analytics.onTimeRate}% on-time` : 'Based on completed trips'}
          </span>
        </Card>
      </div>

      {feedback?.reviews?.length ? (
        <Card className="space-y-3 border border-amber-200 bg-amber-50/50 p-4">
          <div className="flex items-center justify-between">
            <CardTitle>Recent customer feedback</CardTitle>
            <span className="text-xs font-bold text-amber-800">{feedback.rating.toFixed(2)} / 5</span>
          </div>
          <div className="space-y-2">
            {feedback.reviews.slice(0, 5).map((review) => (
              <div key={review.id} className="rounded-lg border border-amber-200 bg-white p-3 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono font-bold">{review.bookingNumber || 'Completed trip'}</span>
                  <span className="font-bold text-amber-700">{review.rating}/5</span>
                </div>
                {review.comment && <p className="mt-1 text-slate-600">{review.comment}</p>}
                <div className="mt-1 flex items-center justify-between gap-2">
                  <p className="text-[10px] text-slate-500">
                    {new Date(review.createdAt).toLocaleDateString('en-IN')}
                  </p>
                  <button
                    type="button"
                    className="text-[10px] font-bold text-rose-700 hover:underline"
                    onClick={() => {
                      setDisputeReview(review);
                      setDisputeReason('');
                    }}
                  >
                    Dispute review
                  </button>
                </div>
              </div>
            ))}
          </div>
        </Card>
      ) : null}

      {/* Filters & History Table */}
      <Card className="p-6 bg-white border border-slate-200 shadow-xs space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-slate-100 pb-3">
          {/* Date Range Tabs */}
          <div className="flex gap-1.5 p-1 bg-slate-100 rounded-xl border border-slate-200 w-fit">
            {[
              { key: 'all', label: 'All Time' },
              { key: 'today', label: 'Today' },
              { key: 'week', label: 'This Week' },
              { key: 'month', label: 'This Month' },
            ].map((f) => (
              <button
                key={f.key}
                type="button"
                onClick={() => setDateFilter(f.key as any)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                  dateFilter === f.key
                    ? 'bg-white text-slate-900 shadow-xs border border-slate-200'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          <div className="w-full md:w-72">
            <Input
              type="search"
              placeholder="Search booking # or route..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="text-xs h-9"
            />
          </div>
        </div>

        {/* Trips List */}
        {filteredTrips.length === 0 ? (
          <div className="p-12 text-center bg-slate-50 rounded-xl border border-dashed border-slate-300">
            <span className="text-4xl block mb-2">ðŸš—</span>
            <h3 className="text-base font-bold text-slate-800">No Historical Trips Found</h3>
            <p className="text-xs text-slate-500 mt-1">No completed trips match the selected timeframe.</p>
          </div>
        ) : (
          <div className="space-y-3">
            {filteredTrips.map((trip: any) => {
              const pickup = trip.pickupLocation || trip.trip?.pickup || 'Pickup Location';
              const drop = trip.dropoffLocation || trip.trip?.drop || 'Destination';
              const cust = trip.customerName || trip.customer?.name || 'Customer';
              const dateStr = trip.scheduledAt
                ? new Date(trip.scheduledAt).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })
                : 'Recent';

              return (
                <div
                  key={trip._id || trip.bookingNumber}
                  className="p-4 bg-slate-50 hover:bg-slate-100/70 rounded-xl border border-slate-200 transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                >
                  <div className="space-y-1.5 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-bold text-xs text-slate-900 bg-white px-2 py-0.5 rounded border border-slate-200">
                        {trip.bookingNumber}
                      </span>
                      <span className="text-xs text-slate-500 font-medium">ðŸ“… {dateStr}</span>
                      <span className="text-xs font-bold text-amber-600 bg-amber-50 px-2 py-0.5 rounded border border-amber-200">
                        {trip.rating == null ? "No rating" : `${trip.rating}.0 Rating`}
                      </span>
                    </div>

                    <div className="text-xs font-semibold text-slate-800">
                      <span>ðŸŸ¢ {pickup}</span> &rarr; <span>ðŸ”´ {drop}</span>
                    </div>

                    <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
                      <span>Passenger: <strong className="text-slate-700">{cust}</strong></span>
                      <span>Distance: <strong className="text-slate-700">{trip.distanceKm == null ? "—" : `${trip.distanceKm} KM`}</strong></span>
                      <span>Tolls: <strong className="text-slate-700">{inr(Number(trip.toll || 0) + Number(trip.parking || 0))}</strong></span>
                      <span>Batta: <strong className="text-emerald-700">{trip.battaEarned == null ? "—" : `+${inr(Number(trip.battaEarned))}`}</strong></span>
                    </div>
                  </div>

                  <div className="shrink-0">
                    <Button
                      onClick={() => setSelectedTrip(trip)}
                      className="bg-white border border-slate-300 text-slate-800 hover:bg-slate-100 text-xs font-bold"
                    >
                      ðŸ§¾ Trip Receipt
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs">
        <span className="text-slate-500">
          Page {page} of {Math.max(1, Math.ceil(Number(bookingsData?.total || 0) / pageSize))}
        </span>
        <div className="flex gap-2">
          <Button
            size="sm"
            variant="secondary"
            disabled={page <= 1}
            onClick={() => setPage((value) => Math.max(1, value - 1))}
          >
            Previous
          </Button>
          <Button
            size="sm"
            variant="secondary"
            disabled={page >= Math.max(1, Math.ceil(Number(bookingsData?.total || 0) / pageSize))}
            onClick={() => setPage((value) => value + 1)}
          >
            Next
          </Button>
        </div>
      </div>

      <Modal
        open={disputeReview !== null}
        onClose={() => setDisputeReview(null)}
        title="Dispute customer review"
      >
        <div className="space-y-3 text-xs">
          <p className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-slate-600">
            Review for {disputeReview?.bookingNumber || 'a completed trip'}: {disputeReview?.rating}/5
            {disputeReview?.comment ? ` — “${disputeReview.comment}”` : ''}
          </p>
          <label className="block font-bold text-slate-700">
            Why is this review inaccurate?
            <Textarea
              value={disputeReason}
              onChange={(e) => setDisputeReason(e.target.value)}
              rows={4}
              className="mt-1"
              placeholder="Wrong trip, mistaken identity, factual correction, abusive content…"
            />
          </label>
          <div className="flex justify-end gap-2 border-t border-slate-200 pt-3">
            <Button variant="secondary" onClick={() => setDisputeReview(null)}>Cancel</Button>
            <Button
              className="bg-rose-600 text-white"
              onClick={() => void submitDispute()}
              loading={disputeSaving}
            >
              Submit dispute
            </Button>
          </div>
        </div>
      </Modal>

      {/* MODAL: Trip Summary Receipt */}
      <Modal
        open={selectedTrip !== null}
        onClose={() => setSelectedTrip(null)}
        title={`Trip Summary Receipt â€” #${selectedTrip?.bookingNumber}`}
      >
        {selectedTrip && (
          <div className="space-y-4 text-xs text-slate-800">
            <div className="bg-slate-900 text-white p-4 rounded-xl flex items-center justify-between">
              <div>
                <span className="text-[10px] text-slate-400 block font-mono">OFFICIAL TRIP RECORD</span>
                <span className="text-base font-black">{selectedTrip.bookingNumber}</span>
              </div>
              <span className="px-2.5 py-0.5 bg-emerald-500 text-slate-950 font-bold text-xs rounded-full">
                âœ“ Fulfilled
              </span>
            </div>

            <div className="bg-slate-50 p-3 rounded-xl border border-slate-200 space-y-2">
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <span className="text-[10px] text-slate-500 block">Passenger</span>
                  <span className="font-bold">{selectedTrip.customerName || 'Customer'}</span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-500 block">Date & Time</span>
                  <span className="font-bold">
                    {selectedTrip.scheduledAt ? new Date(selectedTrip.scheduledAt).toLocaleString() : 'Recent'}
                  </span>
                </div>
              </div>
              <div className="pt-2 border-t border-slate-200">
                <span className="text-[10px] text-slate-500 block">Route</span>
                <span className="font-medium block">{selectedTrip.pickupLocation} &rarr; {selectedTrip.dropoffLocation}</span>
              </div>
            </div>

            <div className="bg-slate-50 p-3 rounded-xl border border-slate-200 space-y-1.5">
              <span className="font-bold block text-xs border-b border-slate-200 pb-1">Operational Metrics</span>
              <div className="flex justify-between py-1 border-b border-slate-100">
                <span className="text-slate-500">Total Distance Logged:</span>
                <span className="font-bold">{selectedTrip.distanceKm == null ? "—" : `${selectedTrip.distanceKm} KM`}</span>
              </div>
              <div className="flex justify-between py-1 border-b border-slate-100">
                <span className="text-slate-500">Tolls Paid (Fastag):</span>
                <span className="font-bold">{inr(Number(selectedTrip.toll || 0))}</span>
              </div>
              <div className="flex justify-between py-1 border-b border-slate-100">
                <span className="text-slate-500">Parking Fee Logged:</span>
                <span className="font-bold">{inr(Number(selectedTrip.parking || 0))}</span>
              </div>
              <div className="flex justify-between py-1 font-bold text-emerald-800">
                <span>Chauffeur Food Batta Credited:</span>
                <span>{selectedTrip.battaEarned == null ? "—" : `+${inr(Number(selectedTrip.battaEarned))}`}</span>
              </div>
            </div>

            {selectedTrip.customerFeedback && (
              <div className="bg-emerald-50 p-3 rounded-xl border border-emerald-200 text-emerald-950">
                <span className="font-bold block text-xs">ðŸ’¬ Passenger Rating & Feedback</span>
                <span className="text-amber-500 block my-0.5">â­â­â­â­â­</span>
                <p className="italic">"{selectedTrip.customerFeedback}"</p>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
              <Button variant="ghost" onClick={() => setSelectedTrip(null)}>
                Close
              </Button>
              <Button
                onClick={() => {
                  window.print();
                }}
                className="bg-slate-900 text-white font-bold text-xs"
              >
                ðŸ–¨ï¸ Print Trip Receipt
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};
