import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as Clipboard from 'expo-clipboard';
import { router } from 'expo-router';
import { ArrowLeft, Copy, Share2, Users } from 'lucide-react-native';
import { useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { formatInrPaise } from '../../../wheelhouse-shared';
import { api, newIdempotencyKey } from '../api/client';
import {
  AppCard,
  EmptyState,
  MetricTile,
  PrimaryButton,
  SectionLabel,
  StatusPill,
} from '../components/ui/Primitives';
import {
  isValidReferralCodeInput,
  normalizeReferralCodeInput,
  referralProgressLabel,
  referralStatusLabel,
  referralStatusTone,
  type CaptainReferralEvent,
  type CaptainReferralSummary,
} from '../lib/referral-view';
import { colors, radii, spacing } from '../theme/tokens';
import { useCaptainI18n } from '../lib/language';

const p = colors.light;

function statusLabelFor(event: CaptainReferralEvent): string {
  return event.relation === 'referee' && event.status === 'pending'
    ? `Joining bonus · ${referralProgressLabel(event)}`
    : referralStatusLabel(event.status);
}

export default function CaptainReferralsScreen() {
  const { t } = useCaptainI18n();
  const qc = useQueryClient();
  const [applyCode, setApplyCode] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const summaryQuery = useQuery({
    queryKey: ['captain-referrals'],
    queryFn: () => api<CaptainReferralSummary>('/rider/rides/referrals'),
  });
  const summary = summaryQuery.data;
  const events = summary?.events ?? [];
  const myJoining = events.find((event) => event.relation === 'referee');

  const applyMutation = useMutation({
    mutationFn: (code: string) =>
      api<CaptainReferralEvent>('/rider/rides/referrals/apply', {
        method: 'POST',
        idempotencyKey: newIdempotencyKey(),
        body: { code },
      }),
    onSuccess: (res) => {
      setErr(null);
      setApplyCode('');
      setMsg(
        res.status === 'rewarded'
          ? 'Joining bonus credited to your earnings balance.'
          : `Code applied. Complete ${res.qualificationRequired} trips in ${summary?.captainQualifyWindowDays ?? 30} days to unlock your joining bonus.`,
      );
      void qc.invalidateQueries({ queryKey: ['captain-referrals'] });
      void qc.invalidateQueries({ queryKey: ['captain-finance-summary'] });
    },
    onError: (error: Error) => setErr(error.message),
  });

  const copyCode = async (text: string) => {
    await Clipboard.setStringAsync(text).catch(() => undefined);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.topBar}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Go back"
          onPress={() => router.back()}
          style={({ pressed }) => [styles.backBtn, pressed && { opacity: 0.75 }]}
        >
          <ArrowLeft color={p.primary} size={20} strokeWidth={2.3} />
        </Pressable>
        <Text style={styles.title}>{t('referralsTitle')}</Text>
      </View>

      <ScrollView
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={summaryQuery.isRefetching}
            onRefresh={() => void summaryQuery.refetch()}
            tintColor={p.primary}
          />
        }
      >
        {summaryQuery.isLoading ? (
          <AppCard>
            <ActivityIndicator color={p.primary} />
          </AppCard>
        ) : null}
        {summaryQuery.error ? (
          <AppCard style={styles.errorCard}>
            <Text style={styles.errorText}>{(summaryQuery.error as Error).message}</Text>
            <PrimaryButton label="Retry" onPress={() => void summaryQuery.refetch()} />
          </AppCard>
        ) : null}

        {summary ? (
          <>
            <AppCard style={styles.cardGap}>
              <View style={styles.rowBetween}>
                <Text style={styles.cardTitle}>Your referral code</Text>
                <StatusPill label={`${summary.invitedCount} invited`} tone="emerald" />
              </View>
              <Text style={styles.codeText}>{summary.code}</Text>
              <Text style={styles.hint}>
                Captains who join with your code earn their joining bonus after{' '}
                {summary.captainQualifyTrips} trips in {summary.captainQualifyWindowDays} days. You
                earn a referral reward when they qualify.
              </Text>
              <View style={styles.actionRow}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Copy referral code"
                  onPress={() => void copyCode(summary.code)}
                  style={({ pressed }) => [styles.actionBtn, pressed && { opacity: 0.8 }]}
                >
                  <Copy color={p.primary} size={16} strokeWidth={2.3} />
                  <Text style={styles.actionBtnText}>{copied ? 'Copied' : 'Copy code'}</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Share referral invite"
                  onPress={() =>
                    void Share.share({
                      title: 'Join Kwiqdo Pilot',
                      message: summary.share?.message ?? summary.shareMessage,
                    }).catch(() => undefined)
                  }
                  style={({ pressed }) => [styles.actionBtn, pressed && { opacity: 0.8 }]}
                >
                  <Share2 color={p.primary} size={16} strokeWidth={2.3} />
                  <Text style={styles.actionBtnText}>Share invite</Text>
                </Pressable>
              </View>
            </AppCard>

            <View style={styles.metricsRow}>
              <MetricTile label="Invited" value={String(summary.invitedCount)} accent={p.primary} />
              <MetricTile label="Rewarded" value={String(summary.rewardedCount)} accent={p.primary} />
              <MetricTile
                label="Earned"
                value={formatInrPaise(summary.totalRewardedPaise)}
                accent={p.primary}
              />
            </View>

            {myJoining ? (
              <AppCard style={styles.cardGap}>
                <View style={styles.rowBetween}>
                  <Text style={styles.cardTitle}>Your joining bonus</Text>
                  <StatusPill
                    label={statusLabelFor(myJoining)}
                    tone={referralStatusTone(myJoining.status)}
                  />
                </View>
                <Text style={styles.hint}>
                  {referralProgressLabel(myJoining)} · bonus{' '}
                  {formatInrPaise(myJoining.refereeRewardPaise)} via code {myJoining.code}.
                </Text>
                <View style={styles.barTrack}>
                  <View
                    style={[
                      styles.barFill,
                      {
                        width: `${Math.min(
                          100,
                          Math.round(
                            (myJoining.qualificationProgress /
                              Math.max(1, myJoining.qualificationRequired)) *
                              100,
                          ),
                        )}%`,
                      },
                    ]}
                  />
                </View>
              </AppCard>
            ) : (
              <AppCard style={styles.cardGap}>
                <Text style={styles.cardTitle}>Were you invited by a pilot?</Text>
                <Text style={styles.hint}>
                  Enter their code to unlock your joining bonus after qualifying trips.
                </Text>
                <TextInput
                  accessibilityLabel="Referral code to apply"
                  placeholder="e.g. ABCD2345"
                  placeholderTextColor={p.outline}
                  value={applyCode}
                  onChangeText={setApplyCode}
                  autoCapitalize="characters"
                  style={styles.input}
                />
                <PrimaryButton
                  label="Apply code"
                  loading={applyMutation.isPending}
                  disabled={!isValidReferralCodeInput(applyCode)}
                  onPress={() => {
                    setMsg(null);
                    setErr(null);
                    applyMutation.mutate(normalizeReferralCodeInput(applyCode));
                  }}
                />
                {msg ? <Text style={styles.okText}>{msg}</Text> : null}
                {err ? <Text style={styles.errorText}>{err}</Text> : null}
              </AppCard>
            )}

            <SectionLabel title="Your invitations" />
            {events.filter((event) => event.relation === 'referrer').length === 0 ? (
              <AppCard>
                <EmptyState
                  Icon={Users}
                  title="No invitations yet"
                  body="Share your code with friends who drive. Rewards appear here once they qualify."
                />
              </AppCard>
            ) : (
              events
                .filter((event) => event.relation === 'referrer')
                .map((event) => (
                  <View key={event.eventId} style={styles.eventRow}>
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text style={styles.eventTitle}>
                        {event.refereeType === 'captain' ? 'Pilot invite' : 'Customer invite'}
                      </Text>
                      <Text style={styles.hint}>
                        {referralProgressLabel(event)} · reward{' '}
                        {formatInrPaise(event.referrerRewardPaise)}
                      </Text>
                      <Text style={styles.hint}>
                        {new Date(event.createdAt).toLocaleDateString('en-IN')}
                      </Text>
                      {event.rejectionReason ? (
                        <Text style={styles.hint}>{event.rejectionReason}</Text>
                      ) : null}
                    </View>
                    <StatusPill
                      label={referralStatusLabel(event.status)}
                      tone={referralStatusTone(event.status)}
                    />
                  </View>
                ))
            )}
          </>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: p.background },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: spacing.pageMargin,
    paddingVertical: 10,
  },
  backBtn: {
    width: 48,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radii.full,
    backgroundColor: p.surfaceContainerLowest,
    borderWidth: 1,
    borderColor: p.outlineVariant,
  },
  title: { fontSize: 24, fontWeight: '800', color: p.onBackground, letterSpacing: -0.3 },
  scroll: { padding: spacing.pageMargin, paddingBottom: 36, gap: 14 },
  cardGap: { gap: 10 },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  cardTitle: { fontSize: 15, fontWeight: '800', color: p.onBackground },
  codeText: {
    fontSize: 26,
    fontWeight: '900',
    color: p.primary,
    letterSpacing: 2,
    fontVariant: ['tabular-nums'],
  },
  hint: { fontSize: 12.5, color: p.onSurfaceVariant, lineHeight: 17 },
  actionRow: { flexDirection: 'row', gap: 8 },
  actionBtn: {
    flex: 1,
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: radii.full,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    paddingHorizontal: 10,
  },
  actionBtnText: { fontSize: 13, fontWeight: '800', color: p.primary },
  metricsRow: { flexDirection: 'row', gap: 10 },
  barTrack: { height: 8, borderRadius: radii.full, backgroundColor: '#E5E9E4', overflow: 'hidden' },
  barFill: { height: '100%', backgroundColor: p.primary, borderRadius: radii.full },
  input: {
    minHeight: 48,
    borderRadius: radii.md,
    backgroundColor: '#F3F6F4',
    paddingHorizontal: 14,
    fontSize: 15,
    fontWeight: '700',
    letterSpacing: 1,
    color: p.onSurface,
  },
  okText: { fontSize: 12.5, color: p.primary, fontWeight: '700' },
  errorCard: { backgroundColor: '#FEF2F2', gap: 8 },
  errorText: { fontSize: 12.5, color: '#B91C1C', fontWeight: '600' },
  eventRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#EEF1EF',
  },
  eventTitle: { fontSize: 13.5, fontWeight: '800', color: p.onSurface },
});
