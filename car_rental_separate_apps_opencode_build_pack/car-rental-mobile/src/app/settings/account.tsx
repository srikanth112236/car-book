import { useMutation, useQuery } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { AlertTriangle, CheckCircle2, Shield, Trash2, UserCheck } from 'lucide-react-native';
import { useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api, newIdempotencyKey } from '../../api/client';
import { useSession } from '../../auth/SessionContext';
import { ScreenHeader } from '../../components/ScreenHeader';
import { useI18n } from '../../lib/i18n';
import { colors, elevation, fonts, radii, spacing } from '../../theme/tokens';

const p = colors.light;

type DeletionStatus = {
  requestId?: string;
  status?: string;
  requestedAt?: string;
  scheduledPurgeAt?: string;
};

export default function AccountPrivacyScreen() {
  const { user, signOut } = useSession();
  const { t } = useI18n();
  const [reason, setReason] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const deletionStatusQuery = useQuery({
    queryKey: ['privacy-deletion-status'],
    queryFn: () => api<DeletionStatus | null>('/privacy/deletion-request/status').catch(() => null),
  });

  const withdrawConsentMutation = useMutation({
    mutationFn: () =>
      api('/privacy/consent/withdraw', {
        method: 'POST',
        idempotencyKey: newIdempotencyKey(),
        body: { marketing: true, analytics: true, reason: 'User withdrew via mobile app' },
      }),
    onSuccess: () => {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      setError(null);
      setNotice('Optional marketing & analytics consent withdrawn.');
    },
    onError: (err: Error) => {
      setNotice(null);
      setError(err.message);
    },
  });

  const deleteRequestMutation = useMutation({
    mutationFn: () =>
      api<DeletionStatus>('/privacy/deletion-request', {
        method: 'POST',
        idempotencyKey: newIdempotencyKey(),
        body: { reason: reason.trim() || 'Requested from customer mobile app' },
      }),
    onSuccess: () => {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => undefined);
      setError(null);
      setConfirmDelete(false);
      setReason('');
      setNotice('Account deletion request submitted. Our privacy team will confirm shortly.');
      void deletionStatusQuery.refetch();
    },
    onError: (err: Error) => {
      setNotice(null);
      setError(err.message);
    },
  });

  const deletion = deletionStatusQuery.data;
  const initials = (user?.name || 'WH')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      <ScreenHeader title={t('accountPrivacy')} subtitle={t('accountPrivacySub')} />
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        <View style={styles.heroCard}>
          <View style={styles.avatar}>
            <Text style={styles.avatarText}>{initials || 'WH'}</Text>
          </View>
          <View style={styles.heroCopy}>
            <Text style={styles.heroName} numberOfLines={1}>
              {user?.name || 'Kwiqdo Rider'}
            </Text>
            <Text style={styles.heroSub} numberOfLines={1}>
              {user?.email || 'Verified account'}
            </Text>
          </View>
          <View style={styles.verifiedPill}>
            <UserCheck color="#9FFDD3" size={12} strokeWidth={2.4} />
            <Text style={styles.verifiedText}>ACTIVE</Text>
          </View>
        </View>

        {notice ? (
          <View style={styles.okBox}>
            <CheckCircle2 color="#047857" size={15} />
            <Text style={styles.okText}>{notice}</Text>
          </View>
        ) : null}
        {error ? (
          <View style={styles.errBox}>
            <Text style={styles.errText}>{error}</Text>
          </View>
        ) : null}

        <View style={styles.card}>
          <Text style={styles.sectionLabel}>ACCOUNT DETAILS</Text>
          <View style={[styles.detailRow, styles.rowBorder]}>
            <Text style={styles.detailLabel}>Name</Text>
            <Text style={styles.detailValue}>{user?.name || '—'}</Text>
          </View>
          <View style={[styles.detailRow, styles.rowBorder]}>
            <Text style={styles.detailLabel}>Email</Text>
            <Text style={styles.detailValue}>{user?.email || '—'}</Text>
          </View>
          <View style={styles.detailRow}>
            <Text style={styles.detailLabel}>Role</Text>
            <Text style={styles.detailValue}>{user?.role || 'customer'}</Text>
          </View>
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push('/support')}
            style={({ pressed }) => [styles.subtleBtn, pressed && styles.pressed]}
          >
            <Text style={styles.subtleBtnText}>Request profile correction via Support</Text>
          </Pressable>
        </View>

        <View style={styles.card}>
          <View style={styles.cardHead}>
            <Shield color={p.primary} size={17} strokeWidth={2.3} />
            <Text style={styles.cardTitle}>Privacy &amp; Consent</Text>
          </View>
          <Text style={styles.hint}>
            Withdraw optional marketing and analytics consent anytime. Required trip receipts remain
            retained under tax law.
          </Text>
          <Pressable
            accessibilityRole="button"
            disabled={withdrawConsentMutation.isPending}
            onPress={() => withdrawConsentMutation.mutate()}
            style={({ pressed }) => [
              styles.outlineBtn,
              withdrawConsentMutation.isPending && styles.disabled,
              pressed && styles.pressed,
            ]}
          >
            <Text style={styles.outlineBtnText}>
              {withdrawConsentMutation.isPending
                ? 'Updating consent…'
                : 'Withdraw optional consent'}
            </Text>
          </Pressable>
        </View>

        <View style={styles.dangerCard}>
          <View style={styles.cardHead}>
            <AlertTriangle color="#B91C1C" size={17} strokeWidth={2.3} />
            <Text style={styles.dangerTitle}>Account Deletion</Text>
          </View>
          {deletion?.status ? (
            <Text style={styles.hint}>
              Current request status: <Text style={styles.bold}>{deletion.status.toUpperCase()}</Text>
              {deletion.requestId ? ` (${deletion.requestId})` : ''}
            </Text>
          ) : (
            <Text style={styles.hint}>
              Submitting a deletion request permanently schedules your account for removal after
              statutory retention review.
            </Text>
          )}

          {confirmDelete ? (
            <View style={styles.confirmBox}>
              <TextInput
                value={reason}
                onChangeText={setReason}
                placeholder="Reason (optional)"
                placeholderTextColor={p.outline}
                style={styles.input}
              />
              <View style={styles.dualRow}>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => setConfirmDelete(false)}
                  style={[styles.cancelBtn, styles.flex]}
                >
                  <Text style={styles.cancelText}>Cancel</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  disabled={deleteRequestMutation.isPending}
                  onPress={() => deleteRequestMutation.mutate()}
                  style={[styles.dangerBtn, styles.flex]}
                >
                  <Trash2 color="#FFFFFF" size={14} />
                  <Text style={styles.dangerBtnText}>
                    {deleteRequestMutation.isPending ? 'Sending…' : 'Confirm'}
                  </Text>
                </Pressable>
              </View>
            </View>
          ) : (
            <Pressable
              accessibilityRole="button"
              onPress={() => setConfirmDelete(true)}
              style={({ pressed }) => [styles.dangerOutlineBtn, pressed && styles.pressed]}
            >
              <Trash2 color="#B91C1C" size={15} />
              <Text style={styles.dangerOutlineText}>Request account deletion</Text>
            </Pressable>
          )}
        </View>

        <Pressable
          accessibilityRole="button"
          onPress={async () => {
            await signOut();
            router.replace('/login');
          }}
          style={({ pressed }) => [styles.signOutBtn, pressed && styles.pressed]}
        >
          <Text style={styles.signOutText}>Sign out of this device</Text>
        </Pressable>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: p.background },
  flex: { flex: 1 },
  scroll: { paddingHorizontal: spacing.pageMargin, gap: 10, paddingBottom: 36 },
  heroCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    backgroundColor: '#051610',
    borderRadius: radii.xl,
    padding: 14,
    ...elevation.floating,
  },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#9FFDD3',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { fontFamily: fonts.extrabold, fontSize: 16, color: '#051610' },
  heroCopy: { flex: 1, gap: 2 },
  heroName: { fontFamily: fonts.extrabold, fontSize: 15.5, color: '#FFFFFF' },
  heroSub: { fontFamily: fonts.medium, fontSize: 11.5, color: '#A7F3D0' },
  verifiedPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(159,253,211,0.14)',
    borderRadius: radii.full,
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  verifiedText: { fontFamily: fonts.extrabold, fontSize: 9.5, letterSpacing: 0.6, color: '#9FFDD3' },
  okBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    backgroundColor: '#ECFDF5',
    borderRadius: radii.md,
    padding: 10,
  },
  okText: { flex: 1, fontFamily: fonts.bold, fontSize: 12.5, color: '#065F46' },
  errBox: { backgroundColor: '#FEF2F2', borderRadius: radii.md, padding: 10 },
  errText: { fontFamily: fonts.semibold, fontSize: 12.5, color: '#B91C1C' },
  card: {
    backgroundColor: p.surfaceContainerLowest,
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: p.outlineVariant,
    padding: 14,
    gap: 10,
  },
  dangerCard: {
    backgroundColor: '#FFFBFB',
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: '#FECACA',
    padding: 14,
    gap: 10,
  },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  cardTitle: { fontFamily: fonts.extrabold, fontSize: 14, color: p.onSurface },
  dangerTitle: { fontFamily: fonts.extrabold, fontSize: 14, color: '#B91C1C' },
  sectionLabel: { fontFamily: fonts.bold, fontSize: 10, letterSpacing: 0.7, color: p.outline },
  detailRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 6, gap: 10 },
  rowBorder: { borderBottomWidth: 1, borderBottomColor: p.outlineVariant },
  detailLabel: { fontFamily: fonts.medium, fontSize: 12.5, color: p.onSurfaceVariant },
  detailValue: { fontFamily: fonts.bold, fontSize: 12.5, color: p.onSurface, flexShrink: 1 },
  hint: { fontFamily: fonts.regular, fontSize: 12, lineHeight: 17, color: p.onSurfaceVariant },
  bold: { fontFamily: fonts.bold, color: p.onSurface },
  subtleBtn: {
    minHeight: 42,
    borderRadius: radii.full,
    backgroundColor: p.surfaceContainerLow,
    alignItems: 'center',
    justifyContent: 'center',
  },
  subtleBtnText: { fontFamily: fonts.bold, fontSize: 12.5, color: p.primary },
  outlineBtn: {
    minHeight: 44,
    borderRadius: radii.full,
    borderWidth: 1,
    borderColor: p.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  outlineBtnText: { fontFamily: fonts.bold, fontSize: 13, color: p.primary },
  confirmBox: { gap: 8 },
  input: {
    minHeight: 44,
    borderRadius: radii.md,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#FECACA',
    paddingHorizontal: 12,
    fontFamily: fonts.medium,
    fontSize: 13,
    color: p.onSurface,
  },
  dualRow: { flexDirection: 'row', gap: 8 },
  cancelBtn: {
    minHeight: 42,
    borderRadius: radii.full,
    backgroundColor: p.surfaceContainerLow,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelText: { fontFamily: fonts.bold, fontSize: 13, color: p.onSurface },
  dangerBtn: {
    minHeight: 42,
    borderRadius: radii.full,
    backgroundColor: '#DC2626',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  dangerBtnText: { fontFamily: fonts.bold, fontSize: 13, color: '#FFFFFF' },
  dangerOutlineBtn: {
    minHeight: 44,
    borderRadius: radii.full,
    borderWidth: 1,
    borderColor: '#FECACA',
    backgroundColor: '#FEF2F2',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  dangerOutlineText: { fontFamily: fonts.bold, fontSize: 13, color: '#B91C1C' },
  signOutBtn: {
    minHeight: 46,
    borderRadius: radii.full,
    backgroundColor: p.surfaceContainerLowest,
    borderWidth: 1,
    borderColor: p.outlineVariant,
    alignItems: 'center',
    justifyContent: 'center',
  },
  signOutText: { fontFamily: fonts.bold, fontSize: 13.5, color: '#B91C1C' },
  pressed: { opacity: 0.78 },
  disabled: { opacity: 0.5 },
});
