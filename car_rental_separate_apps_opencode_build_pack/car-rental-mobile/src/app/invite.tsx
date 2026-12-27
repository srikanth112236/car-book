import { useMutation, useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { Gift } from 'lucide-react-native';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api, newIdempotencyKey } from '../api/client';
import { PrimaryButton } from '../components/ui/Primitives';
import {
  normalizeReferralCodeInput,
  type CustomerReferralEvent,
} from '../lib/referral-view';
import { colors, elevation, fonts, radii, spacing } from '../theme/tokens';
import { useI18n } from '../lib/i18n';

const p = colors.light;

/**
 * Deep-link landing for `kwiqdo://invite?code=...` (and legacy `wheelhouse://invite?code=...`).
 * Signed-in customers can apply the code immediately.
 */
export default function CustomerInviteScreen() {
  const { t } = useI18n();
  const params = useLocalSearchParams<{ code?: string }>();
  const code = normalizeReferralCodeInput(String(params.code ?? ''));
  const qc = useQueryClient();
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const applyMutation = useMutation({
    mutationFn: () =>
      api<CustomerReferralEvent>('/portal/rewards/referrals/apply', {
        method: 'POST',
        idempotencyKey: newIdempotencyKey(),
        body: { code },
      }),
    onSuccess: (res) => {
      setErr(null);
      setMsg(
        res.status === 'rewarded'
          ? 'Joining bonus credited — it will draw on your rides.'
          : 'Code applied. Your joining bonus unlocks after your first paid ride.',
      );
      void qc.invalidateQueries({ queryKey: ['customer-referrals'] });
      void qc.invalidateQueries({ queryKey: ['customer-rewards'] });
      setTimeout(() => router.replace('/rewards'), 600);
    },
    onError: (error: Error) => setErr(error.message),
  });

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      <View style={styles.wrap}>
        <View style={styles.card}>
          <View style={styles.iconBox}>
            <Gift color={p.primary} size={26} strokeWidth={2.2} />
          </View>
          <Text style={styles.title}>{t('invitedTitle')}</Text>
          {code ? (
            <>
              <View style={styles.ticketBox}>
                <Text style={styles.ticketLabel}>INVITE CODE</Text>
                <Text style={styles.code}>{code}</Text>
              </View>
              <Text style={styles.hint}>
                Apply this code to earn a joining bonus after your first completed paid ride.
              </Text>
              <PrimaryButton
                label="Apply invite code"
                loading={applyMutation.isPending}
                onPress={() => {
                  setMsg(null);
                  setErr(null);
                  applyMutation.mutate();
                }}
              />
              {msg ? <Text style={styles.okText}>{msg}</Text> : null}
              {err ? <Text style={styles.errorText}>{err}</Text> : null}
              <PrimaryButton label="Open savings" onPress={() => router.replace('/rewards')} />
            </>
          ) : (
            <>
              <Text style={styles.hint}>
                This invite link is missing its code. Open savings to enter one manually.
              </Text>
              <PrimaryButton label="Open savings" onPress={() => router.replace('/rewards')} />
            </>
          )}
        </View>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: p.background },
  wrap: { flex: 1, padding: spacing.pageMargin, justifyContent: 'center' },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: radii.xl,
    padding: spacing.lg,
    borderWidth: 1,
    borderColor: '#E1E8E2',
    gap: 12,
    ...elevation.floating,
  },
  iconBox: {
    width: 56,
    height: 56,
    borderRadius: radii.full,
    backgroundColor: '#ECFDF5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { fontFamily: fonts.extrabold, color: p.onBackground, fontSize: 22 },
  ticketBox: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 14,
    borderRadius: radii.lg,
    backgroundColor: '#F0FDF4',
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: '#34D399',
    gap: 2,
  },
  ticketLabel: {
    fontFamily: fonts.bold,
    fontSize: 9.5,
    letterSpacing: 1,
    color: '#065F46',
  },
  code: {
    fontFamily: fonts.extrabold,
    color: '#051610',
    fontSize: 28,
    letterSpacing: 2.5,
    fontVariant: ['tabular-nums'],
  },
  hint: { fontFamily: fonts.regular, color: p.onSurfaceVariant, fontSize: 13, lineHeight: 18 },
  okText: { fontFamily: fonts.bold, color: p.primary, fontSize: 12.5 },
  errorText: { fontFamily: fonts.semibold, color: '#B91C1C', fontSize: 12.5 },
});
