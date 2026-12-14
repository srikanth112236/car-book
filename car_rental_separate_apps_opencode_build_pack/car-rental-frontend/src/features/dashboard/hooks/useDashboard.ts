import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import { useBranchStore } from '@/app/branch-store';

export interface DashboardData {
  bookingsTotal: number;
  revenueTotal: number;
  revenueCount: number;
  activeRides: number;
  leadsNew: number;
  conversionRate: number;
  vehiclesTotal: number;
  vehiclesAvailable: number;
  driversAvailable: number;
  followupsDue: number;
  upcomingCount: number;
  trend: { day: string; bookings: number }[];
  revenueTrend: { day: string; amount: number }[];
}

async function get<T>(path: string): Promise<T> {
  return api<T>(path);
}

export function useDashboard() {
  const { activeBranchId } = useBranchStore();
  const branchQuery = activeBranchId && activeBranchId !== 'all' ? `&branchId=${activeBranchId}` : '';

  return useQuery({
    queryKey: ['dashboard', activeBranchId],
    queryFn: async (): Promise<DashboardData> => {
      const [bookings, revenue, conversion, fleet, leads, followups, drivers] = await Promise.all([
        get<{ success: boolean; meta: { total: number }; data: { _id: string; createdAt: string; status: string }[] }>(
          `/reports/bookings?page=1&limit=200${branchQuery}`,
        ),
        get<{ success: boolean; summary: { total: number; count: number }; data: { paidAt?: string; amount: number }[] }>(
          `/reports/revenue?page=1&limit=200${branchQuery}`,
        ),
        get<{ success: boolean; summary: { total: number; converted: number; rate: number } }>(
          `/reports/lead-conversion${branchQuery ? `?branchId=${activeBranchId}` : ''}`,
        ),
        get<{ success: boolean; data: { total: number; byStatus: Record<string, number>; activeBookings: number } }>(
          `/reports/fleet-utilization${branchQuery ? `?branchId=${activeBranchId}` : ''}`,
        ),
        get<{ success: boolean; meta: { total: number } }>(`/reports/leads?status=New&page=1&limit=1${branchQuery}`),
        get<{ success: boolean; data: unknown[]; meta: { total: number } }>(
          `/reports/followups-due?page=1&limit=1${branchQuery}`,
        ),
        get<{ _id: string; status: string; branchId?: string }[]>(
          `/drivers${branchQuery ? `?branchId=${activeBranchId}` : ''}`,
        ).catch(() => []),
      ]);

      const byDay = new Map<string, number>();
      for (const b of bookings.data ?? []) {
        const d = new Date(b.createdAt).toLocaleDateString();
        byDay.set(d, (byDay.get(d) ?? 0) + 1);
      }
      const trend = [...byDay.entries()].slice(-7).map(([day, n]) => ({ day, bookings: n }));

      const revByDay = new Map<string, number>();
      for (const p of revenue.data ?? []) {
        if (!p.paidAt) continue;
        const d = new Date(p.paidAt).toLocaleDateString();
        revByDay.set(d, (revByDay.get(d) ?? 0) + p.amount);
      }
      const revenueTrend = [...revByDay.entries()].slice(-7).map(([day, amount]) => ({ day, amount }));

      const active = ['Driver Assigned', 'Driver Accepted', 'Driver Arrived', 'Ride Started', 'Ride In Progress'];
      const upcomingCount = (bookings.data ?? []).filter((b) =>
        ['Confirmed', 'Pending'].includes(b.status),
      ).length;

      return {
        bookingsTotal: bookings.meta?.total ?? 0,
        revenueTotal: revenue.summary?.total ?? 0,
        revenueCount: revenue.summary?.count ?? 0,
        activeRides: fleet.data?.activeBookings ?? 0,
        leadsNew: leads.meta?.total ?? 0,
        conversionRate: conversion.summary?.rate ?? 0,
        vehiclesTotal: fleet.data?.total ?? 0,
        vehiclesAvailable: fleet.data?.byStatus?.Available ?? 0,
        driversAvailable: (drivers as { status: string }[]).filter((d) => d.status === 'Available').length,
        followupsDue: followups.meta?.total ?? 0,
        upcomingCount,
        trend,
        revenueTrend,
      };
    },
    staleTime: 60_000,
  });
}
