import { useMutation, useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { Gift } from 'lucide-react-native';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api, newIdempotencyKey } from '../api/client';
import { AppCard, PrimaryButton } from '../components/ui/Primitives';
import {
  normalizeReferralCodeInput,
  type CaptainReferralEvent,
} from '../lib/referral-view';
import { colors, radii, spacing } from '../theme/tokens';
import { useCaptainI18n } from '../lib/language';

const p = colors.light;

/**
 * Deep-link landing for `kwiqdo-captain://invite?code=...` (legacy `wheelhouse-captain://`).
 * Signed-in captains can apply the code immediately; new captains can also
 * paste it during profile setup.
 */
export default function CaptainInviteScreen() {
  const { t } = useCaptainI18n();
  const params = useLocalSearchParams<{ code?: string }>();
  const code = normalizeReferralCodeInput(String(params.code ?? ''));
  const qc = useQueryClient();
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const applyMutation = useMutation({
    mutationFn: () =>
      api<CaptainReferralEvent>('/rider/rides/referrals/apply', {
        method: 'POST',
        idempotencyKey: newIdempotencyKey(),
        body: { code },
      }),
    onSuccess: (res) => {
      setErr(null);
      setMsg(
        res.status === 'rewarded'
          ? 'Joining bonus credited. Welcome aboard!'
          : 'Code applied. Complete your qualifying trips to unlock the joining bonus.',
      );
      void qc.invalidateQueries({ queryKey: ['captain-referrals'] });
      setTimeout(() => router.replace('/referrals'), 600);
    },
    onError: (error: Error) => setErr(error.message),
  });

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.scroll}>
        <AppCard style={styles.card}>
          <View style={styles.iconBox}>
            <Gift color={p.primary} size={26} strokeWidth={2.2} />
          </View>
          <Text style={styles.title}>{t('invitedTitle')}</Text>
          {code ? (
            <>
              <Text style={styles.code}>{code}</Text>
              <Text style={styles.hint}>
                Apply this code to earn a joining bonus after your qualifying trips.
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
              <PrimaryButton label="Open referrals" onPress={() => router.replace('/referrals')} />
            </>
          ) : (
            <>
              <Text style={styles.hint}>This invite link is missing its code. Open referrals to enter one manually.</Text>
              <PrimaryButton label="Open referrals" onPress={() => router.replace('/referrals')} />
            </>
          )}
        </AppCard>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: p.background },
  scroll: { flex: 1, padding: spacing.pageMargin, justifyContent: 'center' },
  card: { gap: 12, alignItems: 'stretch' },
  iconBox: {
    width: 56,
    height: 56,
    borderRadius: radii.full,
    backgroundColor: '#ECFDF5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { fontSize: 22, fontWeight: '900', color: p.onBackground },
  code: { fontSize: 28, fontWeight: '900', color: p.primary, letterSpacing: 2 },
  hint: { fontSize: 13, color: p.onSurfaceVariant, lineHeight: 18 },
  okText: { fontSize: 12.5, color: p.primary, fontWeight: '700' },
  errorText: { fontSize: 12.5, color: '#B91C1C', fontWeight: '600' },
});
