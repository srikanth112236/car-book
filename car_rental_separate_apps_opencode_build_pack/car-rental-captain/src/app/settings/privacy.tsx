import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { AlertTriangle, ChevronRight, Lock, ShieldCheck } from 'lucide-react-native';
import { useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { OnboardingHero } from '../../components/onboarding/OnboardingHero';
import { BackHeader } from '../../components/ui/BackHeader';
import { ASSETS_3D } from '../../constants/assets3d';
import {
  AppCard,
  PrimaryButton,
  SecondaryButton,
  SectionLabel,
  StatusPill,
} from '../../components/ui/Primitives';
import {
  CAPTAIN_KYC_STATUS_QUERY_KEY,
  useCaptainKycStatus,
} from '../../hooks/useCaptainKycStatus';
import {
  getDeletionStatus,
  getNotificationPurposePrefs,
  requestDeletion,
  withdrawConsent,
  type PrivacyDeletionRequest,
  type PrivacyPurpose,
} from '../../lib/kyc-api';
import {
  formatKycDate,
  kycErrorMessage,
  maskedOrFallback,
} from '../../lib/kyc-view';
import {
  PRIVACY_PURPOSE_OPTIONS,
  deletionCategoryLabel,
  deletionReasonLabel,
  deletionStatusLabel,
  deletionStatusTone,
  privacyPurposeLabel,
  purposeConsentDisplay,
  requiresStrongWithdrawalWarning,
  restrictionLabel,
  withdrawalWarning,
} from '../../lib/privacy-view';
import { captainTheme, colors, fonts, radii, spacing } from '../../theme/tokens';
import { useCaptainI18n } from '../../lib/language';

const p = colors.light;

type ConfirmModal = null | { kind: 'withdraw'; purpose: PrivacyPurpose } | { kind: 'delete' };

export default function CaptainPrivacyScreen() {
  const { t } = useCaptainI18n();
  const qc = useQueryClient();
  const { data: kyc, isLoading: kycLoading, refetch: refetchKyc } = useCaptainKycStatus();
  const prefsQuery = useQuery({
    queryKey: ['captain-privacy-purposes'],
    queryFn: getNotificationPurposePrefs,
    staleTime: 15_000,
  });
  const deletionQuery = useQuery({
    queryKey: ['captain-deletion-status'],
    queryFn: getDeletionStatus,
  });

  const [modal, setModal] = useState<ConfirmModal>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [restrictions, setRestrictions] = useState<string[]>([]);
  const [deletionOverride, setDeletionOverride] = useState<PrivacyDeletionRequest | null>(null);

  const rawDeletion = deletionOverride ?? deletionQuery.data;
  const deletion: PrivacyDeletionRequest | null =
    rawDeletion && 'requestId' in rawDeletion ? rawDeletion : null;

  const invalidatePrivacy = async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: [...CAPTAIN_KYC_STATUS_QUERY_KEY] }),
      qc.invalidateQueries({ queryKey: ['captain-privacy-purposes'] }),
      qc.invalidateQueries({ queryKey: ['captain-notification-prefs'] }),
      qc.invalidateQueries({ queryKey: ['rider-me'] }),
      qc.invalidateQueries({ queryKey: ['captain-deletion-status'] }),
    ]);
  };

  const doWithdraw = async (purpose: PrivacyPurpose) => {
    setError('');
    setInfo('');
    setBusy(`withdraw-${purpose}`);
    try {
      const result = await withdrawConsent([purpose]);
      setRestrictions(Array.isArray(result.activeRestrictions) ? result.activeRestrictions : []);
      setInfo(`Consent withdrawn for ${privacyPurposeLabel(purpose)}.`);
      await invalidatePrivacy();
      await refetchKyc();
    } catch (err) {
      setError(kycErrorMessage(err));
    } finally {
      setBusy(null);
      setModal(null);
    }
  };

  const requestWithdraw = (purpose: PrivacyPurpose) => {
    setError('');
    if (requiresStrongWithdrawalWarning(purpose)) {
      setModal({ kind: 'withdraw', purpose });
      return;
    }
    void doWithdraw(purpose);
  };

  const doRequestDeletion = async () => {
    setError('');
    setInfo('');
    setBusy('delete');
    try {
      const result = await requestDeletion();
      setDeletionOverride(result);
      setInfo('Data deletion request submitted.');
      await invalidatePrivacy();
    } catch (err) {
      setError(kycErrorMessage(err));
    } finally {
      setBusy(null);
      setModal(null);
    }
  };

  return (
    <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
      <BackHeader
        title={t('menuPrivacy')}
        subtitle="Consent, data minimization & deletion"
        fallbackRoute="/(tabs)/profile"
      />
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        <OnboardingHero
          eyebrow="PRIVACY & DATA"
          title="Your Data, Your Control"
          subtitle="Manage consent purposes, masked records & deletion rights"
          asset={ASSETS_3D.mascot.shieldOk}
        />

        {error ? (
          <View style={styles.errorBox}>
            <AlertTriangle color="#B91C1C" size={16} strokeWidth={2.3} />
            <Text style={styles.errorText}>{error}</Text>
          </View>
        ) : null}
        {info ? (
          <View style={styles.infoBox}>
            <ShieldCheck color="#047857" size={16} strokeWidth={2.3} />
            <Text style={styles.infoText}>{info}</Text>
          </View>
        ) : null}

        {restrictions.length > 0 ? (
          <AppCard style={styles.warningCard}>
            <Text style={styles.warningTitle}>Active restrictions</Text>
            {restrictions.map((code) => (
              <Text key={code} style={styles.warningText}>
                • {restrictionLabel(code)}
              </Text>
            ))}
          </AppCard>
        ) : null}

        <SectionLabel title="What we check & why" />
        <AppCard style={styles.cardGap}>
          <Text style={styles.body}>
            <Text style={styles.bodyStrong}>Identity & vehicle: </Text>
            DL number, RC number and consent-based DigiLocker share are used to confirm eligibility,
            safety and prevent duplicate accounts. No document photos are stored.
          </Text>
          <Text style={styles.body}>
            <Text style={styles.bodyStrong}>Payout account: </Text>
            Bank account + IFSC or UPI ID is verified only when you set up payouts or claim a
            milestone / Free-Day reward.
          </Text>
          <Text style={styles.body}>
            <Text style={styles.bodyStrong}>Data minimization: </Text>
            we keep masked references and salted hashes for duplicate/fraud checks. Raw ID numbers,
            bank details and photos are not kept in KYC records or logs.
          </Text>
          <Text style={styles.body}>
            <Text style={styles.bodyStrong}>Processors: </Text>
            our KYC and payout verification partners process only the minimum data needed and are
            bound by contract to delete it when required.
          </Text>
          <Text style={styles.body}>
            <Text style={styles.bodyStrong}>Retention: </Text>
            unverified or abandoned KYC drafts are deleted automatically after the retention period.
            Financial, trip, tax, dispute and fraud/audit records are kept where required by law.
          </Text>
          {kyc ? (
            <Text style={styles.maskLine}>
              Stored masked references: DL {maskedOrFallback(kyc.dlMasked, 'None')} · RC{' '}
              {maskedOrFallback(kyc.rcMasked, 'None')} · Bank/UPI{' '}
              {maskedOrFallback(kyc.bankOrUpiMasked, 'None')}
            </Text>
          ) : null}
          <View style={styles.linkRowWrap}>
            <Pressable
              accessibilityRole="button"
              onPress={() => router.push('/kyc')}
              style={({ pressed }) => [styles.linkRow, pressed && { opacity: 0.8 }]}
            >
              <Text style={styles.linkText}>View KYC status & verification details</Text>
              <ChevronRight color={p.outline} size={16} />
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={() => router.push('/support')}
              style={({ pressed }) => [styles.linkRow, pressed && { opacity: 0.8 }]}
            >
              <Text style={styles.linkText}>Raise a grievance with Support</Text>
              <ChevronRight color={p.outline} size={16} />
            </Pressable>
          </View>
        </AppCard>

        <SectionLabel title="Consent purposes" />
        <AppCard style={styles.cardGap}>
          <Text style={styles.hint}>
            Withdrawing consent stops future processing for that purpose only. It does not undo past
            lawful processing. KYC and payout consent blocks new bonus/Free-Day payouts until you
            give fresh consent and verify again.
          </Text>
          {kycLoading && !kyc ? <ActivityIndicator color={p.primary} /> : null}
          {PRIVACY_PURPOSE_OPTIONS.map((option) => {
            const consent = purposeConsentDisplay({
              purpose: option.purpose,
              kycStatus: kyc,
              notificationPurposeConsents: prefsQuery.data?.purposeConsents,
            });
            const withdrawn = consent.label === 'Withdrawn';
            const canWithdraw = consent.label === 'Granted' || consent.label === 'Active';
            const rowBusy = busy === `withdraw-${option.purpose}`;
            return (
              <View key={option.purpose} style={styles.purposeRow} testID={`privacy-purpose-${option.purpose}`}>
                <View style={{ flex: 1, gap: 4 }}>
                  <View style={styles.purposeHead}>
                    <Text style={styles.purposeTitle}>{option.title}</Text>
                    <StatusPill label={consent.label} tone={consent.tone} />
                  </View>
                  <Text style={styles.hint}>{option.description}</Text>
                  {withdrawn && consent.withdrawnAt ? (
                    <Text style={styles.withdrawnHint}>
                      Withdrawn on {formatKycDate(consent.withdrawnAt)}
                    </Text>
                  ) : null}
                </View>
                {withdrawn && option.kyc ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Re-consent for ${option.title}`}
                    onPress={() => router.push('/kyc')}
                    style={({ pressed }) => [styles.smallBtn, pressed && { opacity: 0.8 }]}
                  >
                    <Text style={styles.smallBtnText}>Re-consent</Text>
                  </Pressable>
                ) : canWithdraw ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Withdraw consent for ${option.title}`}
                    disabled={busy !== null}
                    onPress={() => requestWithdraw(option.purpose)}
                    style={({ pressed }) => [
                      styles.withdrawBtn,
                      busy !== null && { opacity: 0.55 },
                      pressed && { opacity: 0.8 },
                    ]}
                  >
                    <Text style={styles.withdrawText}>{rowBusy ? 'Withdrawing…' : 'Withdraw'}</Text>
                  </Pressable>
                ) : null}
              </View>
            );
          })}
        </AppCard>

        <SectionLabel title="Data deletion" />
        <AppCard style={styles.cardGap}>
          <Text style={styles.hint}>
            Request erasure of your optional profile details, notification preferences, push device
            tokens and unverified/abandoned KYC records. Records needed for tax, accounting, trip
            settlement, active disputes or fraud/audit obligations are retained and labelled.
          </Text>

          {deletionQuery.isLoading && !deletion ? (
            <ActivityIndicator color={p.primary} />
          ) : deletion ? (
            <View style={styles.deletionBox}>
              <View style={styles.purposeHead}>
                <Text style={styles.purposeTitle}>Current request</Text>
                <StatusPill
                  label={deletionStatusLabel(deletion.status)}
                  tone={deletionStatusTone(deletion.status)}
                />
              </View>
              <Text style={styles.hint}>
                Requested {formatKycDate(deletion.requestedAt)}
                {deletion.completedAt ? ` · Completed ${formatKycDate(deletion.completedAt)}` : ''}
              </Text>
              {deletion.erasedCategories.length > 0 ? (
                <Text style={styles.hint}>
                  Erased/anonymized: {deletion.erasedCategories.map(deletionCategoryLabel).join(', ')}
                </Text>
              ) : null}
              {deletion.retainedCategories.length > 0 ? (
                <Text style={styles.hint}>
                  Retained for legal/settlement: {deletion.retainedCategories.map(deletionCategoryLabel).join(', ')}
                </Text>
              ) : null}
              {deletion.reasonCodes.length > 0 ? (
                <Text style={styles.hint}>
                  Reasons: {deletion.reasonCodes.map(deletionReasonLabel).join(', ')}
                </Text>
              ) : null}
            </View>
          ) : (
            <Text style={styles.hint}>No deletion request on record.</Text>
          )}

          <PrimaryButton
            label={busy === 'delete' ? 'Submitting request…' : 'Request Data Deletion'}
            tone="danger"
            loading={busy === 'delete'}
            disabled={busy !== null}
            onPress={() => setModal({ kind: 'delete' })}
          />
        </AppCard>
      </ScrollView>

      <Modal
        visible={modal !== null}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (busy === null) setModal(null);
        }}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.modalHead}>
              <Lock color={p.primary} size={18} strokeWidth={2.3} />
              <Text style={styles.modalTitle}>
                {modal?.kind === 'delete'
                  ? 'Request data deletion?'
                  : modal?.kind === 'withdraw'
                    ? `Withdraw ${privacyPurposeLabel(modal.purpose)} consent?`
                    : ''}
              </Text>
            </View>
            <Text style={styles.modalBody}>
              {modal?.kind === 'delete'
                ? 'We will erase or anonymize optional profile fields, notification preferences, push device tokens and unverified/abandoned KYC records. Records required for tax, accounting, trip settlement, active disputes and fraud/audit obligations will be retained and labelled. Future consent-based processing stops.'
                : modal?.kind === 'withdraw'
                  ? withdrawalWarning(modal.purpose)
                  : ''}
            </Text>
            <View style={styles.modalActions}>
              <SecondaryButton
                label="Cancel"
                disabled={busy !== null}
                onPress={() => setModal(null)}
                style={{ flex: 1 }}
              />
              <PrimaryButton
                label={
                  busy !== null
                    ? 'Please wait…'
                    : modal?.kind === 'delete'
                      ? 'Request deletion'
                      : 'Withdraw consent'
                }
                tone="danger"
                loading={busy !== null}
                disabled={busy !== null}
                onPress={() => {
                  if (!modal) return;
                  if (modal.kind === 'delete') void doRequestDeletion();
                  else void doWithdraw(modal.purpose);
                }}
                style={{ flex: 1 }}
              />
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#F4F8F5' },
  scroll: { paddingHorizontal: spacing.pageMargin, gap: 12, paddingBottom: 40 },
  cardGap: { gap: 12 },
  body: { fontSize: 12.5, lineHeight: 18, color: p.onSurface, fontWeight: '500' },
  bodyStrong: { fontWeight: '800', color: p.onBackground },
  hint: { fontSize: 12, lineHeight: 17, color: p.onSurfaceVariant, fontWeight: '500' },
  maskLine: {
    fontSize: 11.5,
    lineHeight: 16,
    color: p.primary,
    fontWeight: '700',
    backgroundColor: '#F0FDF4',
    borderRadius: radii.sm,
    padding: 9,
  },
  linkRowWrap: { gap: 2, marginTop: 2 },
  linkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    minHeight: 40,
    borderTopWidth: 1,
    borderTopColor: '#EEF1EF',
  },
  linkText: { flex: 1, fontSize: 12.5, fontWeight: '800', color: p.primary },
  purposeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderTopWidth: 1,
    borderTopColor: '#EEF1EF',
    paddingTop: 12,
  },
  purposeHead: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
  purposeTitle: { fontSize: 13.5, fontWeight: '800', color: p.onSurface },
  withdrawnHint: { fontSize: 11.5, fontWeight: '700', color: '#B45309' },
  withdrawBtn: {
    borderWidth: 1,
    borderColor: '#FCA5A5',
    backgroundColor: '#FEF2F2',
    borderRadius: radii.full,
    paddingHorizontal: 12,
    minHeight: 38,
    alignItems: 'center',
    justifyContent: 'center',
  },
  withdrawText: { fontFamily: fonts.bold, fontSize: 12, color: '#B91C1C' },
  smallBtn: {
    borderWidth: 1,
    borderColor: '#A7F3D0',
    backgroundColor: '#ECFDF5',
    borderRadius: radii.full,
    paddingHorizontal: 12,
    minHeight: 38,
    alignItems: 'center',
    justifyContent: 'center',
  },
  smallBtnText: { fontFamily: fonts.bold, fontSize: 12, color: p.primary },
  deletionBox: {
    gap: 6,
    padding: 12,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: captainTheme.borderHairline,
    backgroundColor: captainTheme.surfaceMuted,
  },
  warningCard: { backgroundColor: '#FFFBEB', borderWidth: 1, borderColor: '#FDE68A', gap: 4 },
  warningTitle: { fontFamily: fonts.extrabold, fontSize: 13, color: '#92400E' },
  warningText: { fontFamily: fonts.semibold, fontSize: 12, lineHeight: 17, color: '#92400E' },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: radii.md,
    padding: 11,
  },
  errorText: { flex: 1, fontFamily: fonts.semibold, fontSize: 12.5, color: '#B91C1C', lineHeight: 17 },
  infoBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderRadius: radii.md,
    padding: 11,
  },
  infoText: { flex: 1, fontFamily: fonts.semibold, fontSize: 12.5, color: '#065F46', lineHeight: 17 },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(7, 26, 20, 0.62)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.pageMargin,
  },
  modalCard: {
    width: '100%',
    maxWidth: 420,
    backgroundColor: '#FFFFFF',
    borderRadius: radii.xl,
    padding: spacing.lg,
    gap: 12,
  },
  modalHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  modalTitle: { flex: 1, fontFamily: fonts.extrabold, fontSize: 15.5, color: p.onSurface },
  modalBody: { fontFamily: fonts.medium, fontSize: 12.5, lineHeight: 18.5, color: p.onSurfaceVariant },
  modalActions: { flexDirection: 'row', gap: 10, marginTop: 4 },
});
