import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { CheckCircle2, ShieldCheck, Users } from 'lucide-react-native';
import { useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { formatInrPaise } from '../../../../wheelhouse-shared';
import { api, newIdempotencyKey } from '../../api/client';
import { ScreenHeader } from '../../components/ScreenHeader';
import { PrimaryButton } from '../../components/ui/Primitives';
import { openSplitCheckout } from '../../lib/splitCheckout';
import { colors, fonts, radii, spacing } from '../../theme/tokens';
import { useI18n } from '../../lib/i18n';

const p = colors.light;

type InviteStatus = {
  splitId: string;
  rideId: string;
  inviteId: string;
  sharePaise: number;
  status: string;
  expiresAt: string;
  paymentId?: string;
  provider?: string;
  providerOrderId?: string;
  providerPaymentId?: string;
  amountPaise?: number;
  paidAt?: string;
  receiptId?: string;
  refundedPaise?: number;
  failureReason?: string;
  planStatus?: string;
  disclosure?: string;
  checkout?: Record<string, any>;
  paid?: boolean;
};

type PayResponse = {
  paymentId?: string;
  provider?: string;
  providerOrderId?: string;
  amountPaise?: number;
  checkout?: Record<string, any>;
  status?: string;
  paid?: boolean;
  disclosure?: string;
};

function friendlyError(error: unknown): string {
  return error instanceof Error ? error.message : 'Request failed. Please retry.';
}

export default function SplitInvitePayScreen() {
  const { t } = useI18n();
  const params = useLocalSearchParams<{
    rideId?: string;
    inviteId?: string;
    token?: string;
  }>();
  const rideId = String(params.rideId ?? '');
  const inviteId = String(params.inviteId ?? '');
  const token = String(params.token ?? '');
  const qc = useQueryClient();
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const queryKey = ['split-invite-status', rideId, inviteId, token];

  const statusQuery = useQuery({
    queryKey,
    enabled: Boolean(rideId && inviteId),
    queryFn: () =>
      api<InviteStatus>(
        `/portal/rides/${rideId}/split/invites/${inviteId}${token ? `?inviteToken=${encodeURIComponent(token)}` : ''}`,
      ),
    refetchInterval: (query) =>
      query.state.data?.status === 'pending' && query.state.data?.planStatus === 'pending'
        ? 3000
        : false,
  });
  const invite = statusQuery.data;

  const payMutation = useMutation({
    mutationFn: () =>
      api<PayResponse>(`/portal/rides/${rideId}/split/invites/${inviteId}/pay`, {
        method: 'POST',
        idempotencyKey: newIdempotencyKey(),
        body: token ? { inviteToken: token } : {},
      }),
    onSuccess: async (order) => {
      setError(null);
      const checkoutResult = await openSplitCheckout(
        order.checkout as { keyId?: string; orderId?: string; amountPaise?: number; currency?: string } | undefined,
      );
      setMessage(
        checkoutResult === 'opened'
          ? 'Complete your share payment in checkout. Status updates after verified payment.'
          : `Payment order ${order.providerOrderId ?? order.paymentId ?? ''} created for ${formatInrPaise(Number(order.amountPaise ?? invite?.sharePaise ?? 0))}. Your share is marked paid only after the verified payment webhook.`,
      );
      void qc.invalidateQueries({ queryKey });
    },
    onError: (err) => setError(friendlyError(err)),
  });

  const paid = invite?.status === 'paid';
  const expired = invite && ['expired', 'failed', 'cancelled', 'refunded'].includes(invite.status);

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      <ScreenHeader title={t('splitShare')} subtitle="Pay your part of the ride fare" />
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        {statusQuery.isLoading ? (
          <View style={styles.card}>
            <ActivityIndicator color={p.primary} />
          </View>
        ) : null}
        {statusQuery.error ? (
          <Text style={styles.errorText}>{friendlyError(statusQuery.error)}</Text>
        ) : null}

        {invite ? (
          <>
            <View style={styles.heroCard}>
              <View style={styles.badge}>
                <Users color={p.primary} size={13} strokeWidth={2.4} />
                <Text style={styles.badgeText}>SPLIT FARE</Text>
              </View>
              <Text style={styles.amount}>{formatInrPaise(invite.sharePaise)}</Text>
              <Text style={styles.heroMeta}>
                Your share of a {formatInrPaise(invite.sharePaise)} split ride fare.
              </Text>
              <Text style={styles.heroHint}>
                {paid
                  ? invite.paidAt
                    ? `Paid on ${new Date(invite.paidAt).toLocaleString('en-IN')}`
                    : 'Paid'
                  : `Share valid until ${new Date(invite.expiresAt).toLocaleString('en-IN')}`}
              </Text>
            </View>

            {paid ? (
              <View style={styles.successCard}>
                <CheckCircle2 color="#047857" size={20} strokeWidth={2.4} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.successTitle}>Share paid</Text>
                  <Text style={styles.meta}>
                    Your payment is recorded{invite.receiptId ? ` under receipt ${invite.receiptId}` : ''}.
                    The ride is paid once every share is collected.
                  </Text>
                </View>
              </View>
            ) : expired ? (
              <View style={styles.card}>
                <Text style={styles.title}>This share is {invite.status}</Text>
                <Text style={styles.meta}>
                  {invite.failureReason ||
                    'The invite expiry or payment failure moved this share to the ride booker under the split policy.'}
                </Text>
              </View>
            ) : invite.planStatus === 'paid' ? (
              <View style={styles.successCard}>
                <CheckCircle2 color="#047857" size={20} strokeWidth={2.4} />
                <Text style={styles.successTitle}>This ride is already paid in full.</Text>
              </View>
            ) : (
              <View style={styles.card}>
                <View style={styles.row}>
                  <ShieldCheck color={p.primary} size={17} strokeWidth={2.3} />
                  <Text style={styles.title}>Secure share payment</Text>
                </View>
                <Text style={styles.meta}>
                  You pay only your exact share. The captain is always paid by Kwiqdo; your
                  payment activates after the payment provider confirms it.
                </Text>
                <PrimaryButton
                  label={
                    payMutation.isPending
                      ? 'Creating order…'
                      : `Pay my share ${formatInrPaise(invite.sharePaise)}`
                  }
                  loading={payMutation.isPending}
                  onPress={() => payMutation.mutate()}
                />
              </View>
            )}

            {message ? <Text style={styles.okText}>{message}</Text> : null}
            {error ? <Text style={styles.errorText}>{error}</Text> : null}

            <View style={styles.card}>
              <Text style={styles.hint}>
                {invite.disclosure ??
                  'Split fare shares are collected through verified payment orders. Refunds are allocated proportionally to what each person paid.'}
              </Text>
            </View>

            <Pressable
              accessibilityRole="button"
              onPress={() => router.replace('/(tabs)/home')}
              style={({ pressed }) => [styles.homeBtn, pressed && styles.pressed]}
            >
              <Text style={styles.homeBtnText}>Back to Home</Text>
            </Pressable>
          </>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: p.background },
  scroll: { padding: spacing.pageMargin, gap: spacing.md, paddingBottom: 36 },
  card: {
    backgroundColor: p.surfaceContainerLowest,
    borderRadius: radii.xl,
    padding: spacing.lg,
    gap: spacing.sm,
    borderWidth: 1,
    borderColor: '#E1E8E2',
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { flex: 1, fontFamily: fonts.extrabold, fontSize: 15, color: p.onBackground },
  meta: { fontFamily: fonts.medium, fontSize: 12.5, color: p.onSurfaceVariant, lineHeight: 17 },
  hint: { fontFamily: fonts.regular, fontSize: 12, color: p.onSurfaceVariant, lineHeight: 17 },
  okText: { fontFamily: fonts.bold, fontSize: 12.5, color: p.primary },
  errorText: { fontFamily: fonts.semibold, fontSize: 12.5, color: p.error },
  heroCard: { backgroundColor: p.primary, borderRadius: radii.xl, padding: spacing.xl, gap: 6 },
  badge: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#ECFDF5',
    borderRadius: radii.full,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  badgeText: { fontFamily: fonts.extrabold, fontSize: 10.5, color: p.primary, letterSpacing: 0.6 },
  amount: { fontFamily: fonts.extrabold, fontSize: 32, color: p.onPrimary, fontVariant: ['tabular-nums'] },
  heroMeta: { fontFamily: fonts.medium, fontSize: 13, color: '#D1FAE5', lineHeight: 18 },
  heroHint: { fontFamily: fonts.medium, fontSize: 11.5, color: '#A7F3D0' },
  successCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#ECFDF5',
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: '#A7F3D0',
    padding: spacing.lg,
  },
  successTitle: { fontFamily: fonts.bold, fontSize: 14, color: '#047857' },
  homeBtn: {
    minHeight: 48,
    borderRadius: radii.full,
    borderWidth: 1,
    borderColor: p.outlineVariant,
    alignItems: 'center',
    justifyContent: 'center',
  },
  homeBtnText: { fontFamily: fonts.bold, fontSize: 14, color: p.onSurface },
  pressed: { opacity: 0.85 },
});
