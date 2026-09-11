import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Card, CardDescription, CardTitle } from '@/shared/components/ui/Card';
import { Skeleton } from '@/shared/components/feedback/Skeleton';

export function BookingTrendChart({ data, loading }: { data: { day: string; bookings: number }[]; loading: boolean }) {
  if (loading) return <Skeleton className="h-64 w-full" />;
  return (
    <Card>
      <CardTitle>Bookings trend</CardTitle>
      <CardDescription>New bookings per day (last 7 active days)</CardDescription>
      {data.length === 0 ? (
        <p className="py-8 text-center text-sm text-ink-mute">No bookings yet.</p>
      ) : (
        <div className="mt-4 h-56">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={data} margin={{ top: 4, right: 4, bottom: 0, left: -16 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="rgb(var(--line))" />
              <XAxis dataKey="day" tick={{ fontSize: 12 }} />
              <YAxis tick={{ fontSize: 12 }} allowDecimals={false} />
              <Tooltip />
              <Area type="monotone" dataKey="bookings" stroke="rgb(var(--brand-600))" fill="rgb(var(--brand-100))" />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      )}
    </Card>
  );
}

export function RevenueChart({ data, loading }: { data: { day: string; amount: number }[]; loading: boolean }) {
  if (loading) return <Skeleton className="h-64 w-full" />;
  return (
    <Card>
      <CardTitle>Revenue trend</CardTitle>
      <CardDescription>Collections per day (last 7 active days)</CardDescription>
      {data.length === 0 ? (
        <p className="py-8 text-center text-sm text-ink-mute">No collections yet.</p>
      ) : (
        <div className="mt-4 h-56">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={data} margin={{ top: 4, right: 4, bottom: 0, left: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="rgb(var(--line))" />
              <XAxis dataKey="day" tick={{ fontSize: 12 }} />
              <YAxis tick={{ fontSize: 12 }} tickFormatter={(v: number) => `₹${v >= 1000 ? `${Math.round(v / 1000)}k` : v}`} />
              <Tooltip formatter={(v) => [`₹${Number(v).toLocaleString()}`, 'Revenue']} />
              <Area type="monotone" dataKey="amount" stroke="rgb(var(--brand-600))" fill="rgb(var(--brand-100))" />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      )}
    </Card>
  );
}
