import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { ArrowRight, CheckCircle2, Clock, Share2, Users, X } from 'lucide-react-native';
import { useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { formatInrPaise } from '../../../../../wheelhouse-shared';
import { api, newIdempotencyKey } from '../../../api/client';
import { ScreenHeader } from '../../../components/ScreenHeader';
import { PrimaryButton } from '../../../components/ui/Primitives';
import { openSplitCheckout } from '../../../lib/splitCheckout';
import { colors, fonts, radii, spacing } from '../../../theme/tokens';
import { useI18n } from '../../../lib/i18n';

const p = colors.light;

type SplitInviteView = {
  inviteId: string;
  sharePaise: number;
  status: string;
  expiresAt: string;
  inviteToken?: string;
  paymentLink?: string;
  paidAt?: string;
  receiptId?: string;
  refundedPaise?: number;
  failureReason?: string;
};

type SplitPaymentView = {
  paymentId: string;
  amountPaise: number;
  status: string;
  provider?: string;
  providerOrderId?: string;
  providerPaymentId?: string;
  paidAt?: string;
  receiptId?: string;
  failureReason?: string;
  checkout?: Record<string, any>;
};

type SplitPlanView = {
  splitId: string;
  rideId: string;
  status: string;
  totalPayablePaise: number;
  inviterSharePaise: number;
  inviterPaidPaise: number;
  inviterOutstandingPaise: number;
  invitedTotalPaise: number;
  invitedPaidPaise: number;
  collectedPaise: number;
  remainingPaise: number;
  totalRefundedPaise: number;
  failurePolicy: string;
  expiresAt: string;
  paidAt?: string;
  inviterPayments: SplitPaymentView[];
  inviterPayment?: SplitPaymentView | null;
  invites: SplitInviteView[];
  disclosure: string;
  replayed?: boolean;
};

type PaymentStatus = {
  status?: string;
  totalPayablePaise?: number;
  amountDuePaise?: number;
  fareBeforeDiscountPaise?: number;
  discountAppliedPaise?: number;
};

type DraftInvite = { phone: string; rupees: string };

type PayOrderView = {
  paymentId?: string;
  amountPaise?: number;
  providerOrderId?: string;
  checkout?: Record<string, any>;
  devMode?: boolean;
  status?: string;
};

function friendlyError(error: unknown): string {
  return error instanceof Error ? error.message : 'Request failed. Please retry.';
}

function statusTone(status: string): string {
  if (status === 'paid') return '#047857';
  if (status === 'failed' || status === 'expired' || status === 'cancelled') return '#B91C1C';
  return p.primary;
}

export default function RideSplitScreen() {
  const { t } = useI18n();
  const { rideId } = useLocalSearchParams<{ rideId: string }>();
  const id = String(rideId ?? '');
  const qc = useQueryClient();
  const [drafts, setDrafts] = useState<DraftInvite[]>([{ phone: '', rupees: '' }]);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const paymentQuery = useQuery({
    queryKey: ['ride-payment', id],
    enabled: Boolean(id),
    queryFn: () => api<PaymentStatus>(`/portal/rides/${id}/payment`),
  });
  const splitQuery = useQuery({
    queryKey: ['ride-split', id],
    enabled: Boolean(id),
    queryFn: async () => {
      try {
        return await api<SplitPlanView>(`/portal/rides/${id}/split`);
      } catch (err: any) {
        if (Number(err?.status) === 404 || /not found|404/i.test(String(err?.message ?? ''))) {
          return null;
        }
        throw err;
      }
    },
    refetchInterval: (query) => (query.state.data?.status === 'pending' ? 3000 : false),
  });
  const split = splitQuery.data ?? null;
  const payment = paymentQuery.data;
  const totalPayable = Number(payment?.totalPayablePaise ?? payment?.amountDuePaise ?? 0);
  const paymentPaid = payment?.status === 'paid';

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['ride-split', id] });
    void qc.invalidateQueries({ queryKey: ['ride-payment', id] });
    void qc.invalidateQueries({ queryKey: ['customer-rewards'] });
  };

  const createMutation = useMutation({
    mutationFn: async () => {
      const invites = drafts
        .map((draft) => ({
          phone: draft.phone.replace(/\D+/g, ''),
          sharePaise: Math.round(Number(draft.rupees) * 100),
        }))
        .filter((invite) => invite.phone.length > 0 || invite.sharePaise > 0);
      if (invites.length === 0) {
        throw new Error('Add at least one co-rider phone number and share amount.');
      }
      for (const invite of invites) {
        if (!/^\d{10}$/.test(invite.phone)) {
          throw new Error('Enter a valid 10-digit mobile number for each co-rider.');
        }
        if (!Number.isFinite(invite.sharePaise) || invite.sharePaise <= 0) {
          throw new Error('Each co-rider share amount must be greater than ₹0.');
        }
      }
      const draftTotalPaise = invites.reduce((sum, invite) => sum + invite.sharePaise, 0);
      if (totalPayable > 0 && draftTotalPaise >= totalPayable) {
        throw new Error('Co-rider shares must be less than the total payable fare.');
      }
      return api<SplitPlanView>(`/portal/rides/${id}/split`, {
        method: 'POST',
        idempotencyKey: newIdempotencyKey(),
        body: { invites },
      });
    },
    onSuccess: () => {
      setError(null);
      setMessage('Split created. Share each invite link so friends can pay their share.');
      refresh();
    },
    onError: (err) => setError(friendlyError(err)),
  });

  const payInviterMutation = useMutation({
    mutationFn: () =>
      api<PayOrderView>(`/portal/rides/${id}/split/inviter/pay`, {
        method: 'POST',
        idempotencyKey: newIdempotencyKey(),
      }),
    onSuccess: async (order) => {
      setError(null);
      const checkoutResult = await openSplitCheckout(
        order.checkout as { keyId?: string; orderId?: string; amountPaise?: number; currency?: string } | undefined,
      );
      setMessage(
        checkoutResult === 'opened'
          ? 'Complete your share payment in the checkout. Status updates after verified payment.'
          : `Share payment order created (${order.providerOrderId ?? order.paymentId ?? 'pending'}). It is marked paid only after the verified payment webhook.`,
      );
      refresh();
    },
    onError: (err) => setError(friendlyError(err)),
  });

  const cancelMutation = useMutation({
    mutationFn: () =>
      api<SplitPlanView>(`/portal/rides/${id}/split/cancel`, {
        method: 'POST',
        idempotencyKey: newIdempotencyKey(),
      }),
    onSuccess: (next) => {
      setError(null);
      setMessage(
        next.totalRefundedPaise > 0
          ? `Split cancelled. ${formatInrPaise(next.totalRefundedPaise)} refunded to payers.`
          : 'Split cancelled. No shares were collected.',
      );
      refresh();
    },
    onError: (err) => setError(friendlyError(err)),
  });

  const addDraft = () => {
    if (drafts.length >= 5) return;
    setDrafts((current) => [...current, { phone: '', rupees: '' }]);
  };
  const updateDraft = (index: number, patch: Partial<DraftInvite>) => {
    setDrafts((current) =>
      current.map((draft, i) => (i === index ? { ...draft, ...patch } : draft)),
    );
  };
  const removeDraft = (index: number) => {
    setDrafts((current) => current.filter((_, i) => i !== index));
  };

  const shareInvite = async (invite: SplitInviteView) => {
    if (!invite.paymentLink) return;
    try {
      await Share.share({
        message: `Your Kwiqdo split share is ${formatInrPaise(invite.sharePaise)}. Pay securely here: ${invite.paymentLink}`,
      });
    } catch {
      setMessage('Could not open the share sheet. Copy the invite link and send it manually.');
    }
  };

  const draftTotalPaise = drafts.reduce(
    (sum, draft) => sum + Math.round(Number(draft.rupees) * 100 || 0),
    0,
  );

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      <ScreenHeader title={t('splitFare')} subtitle="Friends pay their own share securely" />
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        {paymentPaid && split?.status !== 'pending' ? (
          <View style={styles.card}>
            <View style={styles.row}>
              <CheckCircle2 color="#047857" size={18} strokeWidth={2.4} />
              <View style={{ flex: 1 }}>
                <Text style={styles.title}>Ride payment completed</Text>
                <Text style={styles.meta}>
                  {split?.status === 'paid'
                    ? 'This ride was paid in full through the split plan.'
                    : 'This ride has already been paid.'}
                </Text>
              </View>
            </View>
            <PrimaryButton
              label="View Receipt"
              onPress={() => router.replace(`/ride/receipt/${id}` as const)}
            />
          </View>
        ) : null}

        {paymentQuery.isLoading || splitQuery.isLoading ? (
          <View style={styles.card}>
            <ActivityIndicator color={p.primary} />
          </View>
        ) : null}

        {paymentQuery.error ? (
          <Text style={styles.errorText}>{friendlyError(paymentQuery.error)}</Text>
        ) : null}
        {splitQuery.error ? (
          <Text style={styles.errorText}>{friendlyError(splitQuery.error)}</Text>
        ) : null}

        {!split && !paymentPaid && !splitQuery.isLoading ? (
          <View style={styles.card}>
            <View style={styles.row}>
              <Users color={p.primary} size={18} strokeWidth={2.3} />
              <View style={{ flex: 1 }}>
                <Text style={styles.title}>Split this fare</Text>
                <Text style={styles.meta}>
                  Total payable {totalPayable > 0 ? formatInrPaise(totalPayable) : 'loading…'}.
                  Enter each friend&apos;s mobile number and share. They get a secure payment
                  link for exactly their share.
                </Text>
              </View>
            </View>
            {drafts.map((draft, index) => (
              <View key={index} style={styles.draftRow}>
                <TextInput
                  accessibilityLabel={`Friend ${index + 1} mobile number`}
                  value={draft.phone}
                  onChangeText={(text) => updateDraft(index, { phone: text })}
                  placeholder="10-digit mobile"
                  placeholderTextColor={p.outline}
                  keyboardType="phone-pad"
                  maxLength={13}
                  style={styles.input}
                />
                <TextInput
                  accessibilityLabel={`Friend ${index + 1} share in rupees`}
                  value={draft.rupees}
                  onChangeText={(text) => updateDraft(index, { rupees: text })}
                  placeholder="Share (Rs)"
                  placeholderTextColor={p.outline}
                  keyboardType="decimal-pad"
                  style={[styles.input, styles.shareInput]}
                />
                {drafts.length > 1 ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Remove friend ${index + 1}`}
                    onPress={() => removeDraft(index)}
                    style={styles.iconBtn}
                  >
                    <X color={p.error} size={16} strokeWidth={2.4} />
                  </Pressable>
                ) : null}
              </View>
            ))}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Add another friend"
              disabled={drafts.length >= 5}
              onPress={addDraft}
              style={({ pressed }) => [styles.addBtn, drafts.length >= 5 && styles.disabled, pressed && styles.pressed]}
            >
              <Text style={styles.addBtnText}>+ Add another friend (max 5)</Text>
            </Pressable>
            <Text style={styles.hint}>
              Preview: your share {formatInrPaise(Math.max(0, totalPayable) - draftTotalPaise)} (server
              calculates final shares; friends&apos; shares cannot exceed the total).
            </Text>
            <PrimaryButton
              label={createMutation.isPending ? 'Creating split…' : 'Create split'}
              loading={createMutation.isPending}
              disabled={totalPayable <= 0}
              onPress={() => createMutation.mutate()}
            />
          </View>
        ) : null}

        {split ? (
          <>
            <View style={styles.heroCard}>
              <Text style={styles.heroLabel}>SPLIT STATUS</Text>
              <Text style={styles.heroTitle}>{split.status.toUpperCase()}</Text>
              <Text style={styles.heroMeta}>
                Collected {formatInrPaise(split.collectedPaise)} of{' '}
                {formatInrPaise(split.totalPayablePaise)} · Remaining{' '}
                {formatInrPaise(split.remainingPaise)}
              </Text>
              <Text style={styles.heroHint}>
                Invite expiry {new Date(split.expiresAt).toLocaleString('en-IN')}. Policy:{' '}
                {split.failurePolicy === 'inviter_covers'
                  ? 'unpaid expired/failed shares move to you (inviter).'
                  : split.failurePolicy}
              </Text>
            </View>

            <View style={styles.card}>
              <View style={styles.row}>
                <Text style={styles.title}>Your share</Text>
                <Text style={styles.amount}>{formatInrPaise(split.inviterSharePaise)}</Text>
              </View>
              <Text style={styles.meta}>
                Paid {formatInrPaise(split.inviterPaidPaise)} · Outstanding{' '}
                {formatInrPaise(split.inviterOutstandingPaise)}
              </Text>
              {split.status === 'pending' && split.inviterOutstandingPaise > 0 ? (
                <>
                  <Text style={styles.hint}>
                    {split.inviterPayment
                      ? `Order ${split.inviterPayment.paymentId} ready for ${formatInrPaise(split.inviterPayment.amountPaise)}.`
                      : 'Payment order will be created when you tap pay.'}
                  </Text>
                  <PrimaryButton
                    label={
                      payInviterMutation.isPending
                        ? 'Opening…'
                        : `Pay my share ${formatInrPaise(split.inviterOutstandingPaise)}`
                    }
                    loading={payInviterMutation.isPending}
                    onPress={() => payInviterMutation.mutate()}
                  />
                </>
              ) : split.inviterOutstandingPaise === 0 ? (
                <Text style={styles.okText}>Your share is paid.</Text>
              ) : null}
            </View>

            <View style={styles.card}>
              <View style={styles.row}>
                <Text style={styles.title}>Friends&apos; shares</Text>
                <Text style={styles.meta}>
                  Paid {formatInrPaise(split.invitedPaidPaise)} /{' '}
                  {formatInrPaise(split.invitedTotalPaise)}
                </Text>
              </View>
              {split.invites.length === 0 ? (
                <Text style={styles.meta}>No friends invited.</Text>
              ) : null}
              {split.invites.map((invite, index) => (
                <View key={invite.inviteId} style={styles.inviteRow}>
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={styles.inviteTitle}>Friend {index + 1}</Text>
                    <Text style={styles.meta}>
                      {formatInrPaise(invite.sharePaise)} ·{' '}
                      <Text style={{ color: statusTone(invite.status), fontFamily: fonts.bold }}>
                        {invite.status.toUpperCase()}
                      </Text>
                    </Text>
                    <Text style={styles.hint}>
                      {invite.status === 'pending'
                        ? `Expires ${new Date(invite.expiresAt).toLocaleTimeString('en-IN')}`
                        : invite.paidAt
                          ? `Paid ${new Date(invite.paidAt).toLocaleString('en-IN')}`
                          : invite.failureReason || `Updated ${new Date(invite.expiresAt).toLocaleString('en-IN')}`}
                    </Text>
                  </View>
                  {invite.paymentLink && split.status === 'pending' ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Share invite link with friend ${index + 1}`}
                      onPress={() => void shareInvite(invite)}
                      style={({ pressed }) => [styles.shareBtn, pressed && styles.pressed]}
                    >
                      <Share2 color={p.primary} size={15} strokeWidth={2.4} />
                      <Text style={styles.shareBtnText}>Share link</Text>
                    </Pressable>
                  ) : invite.status === 'paid' ? (
                    <CheckCircle2 color="#047857" size={18} strokeWidth={2.4} />
                  ) : null}
                </View>
              ))}
            </View>

            {split.status === 'pending' ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Cancel split fare"
                disabled={cancelMutation.isPending}
                onPress={() => cancelMutation.mutate()}
                style={({ pressed }) => [
                  styles.cancelBtn,
                  cancelMutation.isPending && styles.disabled,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={styles.cancelBtnText}>
                  {cancelMutation.isPending ? 'Cancelling…' : 'Cancel split'}
                </Text>
              </Pressable>
            ) : null}

            {split.status === 'paid' ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => router.replace(`/ride/receipt/${id}` as const)}
                style={({ pressed }) => [styles.successCard, pressed && styles.pressed]}
              >
                <CheckCircle2 color="#047857" size={18} strokeWidth={2.4} />
                <Text style={styles.successText}>Split fare fully paid. View receipt</Text>
                <ArrowRight color="#047857" size={16} strokeWidth={2.4} />
              </Pressable>
            ) : null}
          </>
        ) : null}

        {message ? <Text style={styles.okText}>{message}</Text> : null}
        {error ? <Text style={styles.errorText}>{error}</Text> : null}

        {split ? (
          <View style={styles.card}>
            <Clock color={p.primary} size={16} strokeWidth={2.3} />
            <Text style={styles.hint}>{split.disclosure}</Text>
          </View>
        ) : (
          <Text style={styles.hint}>
            Your pilot is always paid by Kwiqdo regardless of how the fare is split. Shares
            are collected via secure payment orders and confirmed only by verified payment
            webhooks. No phone numbers are stored in plain text.
          </Text>
        )}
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
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  title: { flex: 1, fontFamily: fonts.extrabold, fontSize: 15, color: p.onBackground },
  amount: { fontFamily: fonts.extrabold, fontSize: 18, color: p.primary, fontVariant: ['tabular-nums'] },
  meta: { fontFamily: fonts.medium, fontSize: 12.5, color: p.onSurfaceVariant, lineHeight: 17 },
  hint: { fontFamily: fonts.regular, fontSize: 12, color: p.onSurfaceVariant, lineHeight: 17 },
  okText: { fontFamily: fonts.bold, fontSize: 12.5, color: p.primary },
  errorText: { fontFamily: fonts.semibold, fontSize: 12.5, color: p.error },
  draftRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  input: {
    flex: 1,
    minHeight: 48,
    borderRadius: radii.md,
    backgroundColor: '#F3F6F4',
    paddingHorizontal: 12,
    fontFamily: fonts.semibold,
    fontSize: 14,
    color: p.onSurface,
  },
  shareInput: { flex: 0.65 },
  iconBtn: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radii.full,
  },
  addBtn: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  addBtnText: { fontFamily: fonts.bold, fontSize: 12.5, color: p.primary },
  heroCard: { backgroundColor: p.primary, borderRadius: radii.xl, padding: spacing.xl, gap: 4 },
  heroLabel: { fontFamily: fonts.bold, fontSize: 10.5, color: '#A7F3D0', letterSpacing: 1 },
  heroTitle: { fontFamily: fonts.extrabold, fontSize: 24, color: p.onPrimary },
  heroMeta: { fontFamily: fonts.semibold, fontSize: 13, color: '#FFFFFF' },
  heroHint: { fontFamily: fonts.medium, fontSize: 11.5, color: '#D1FAE5', lineHeight: 16 },
  inviteRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 8,
    borderTopWidth: 1,
    borderTopColor: '#EEF1EF',
  },
  inviteTitle: { fontFamily: fonts.bold, fontSize: 13.5, color: p.onSurface },
  shareBtn: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderRadius: radii.full,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    paddingHorizontal: 12,
  },
  shareBtnText: { fontFamily: fonts.bold, fontSize: 12, color: p.primary },
  cancelBtn: {
    minHeight: 48,
    borderRadius: radii.full,
    borderWidth: 1,
    borderColor: p.error,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelBtnText: { fontFamily: fonts.bold, fontSize: 13.5, color: p.error },
  successCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 52,
    borderRadius: radii.md,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    paddingHorizontal: 14,
  },
  successText: { flex: 1, fontFamily: fonts.bold, fontSize: 13, color: '#047857' },
  disabled: { opacity: 0.55 },
  pressed: { opacity: 0.85 },
});
