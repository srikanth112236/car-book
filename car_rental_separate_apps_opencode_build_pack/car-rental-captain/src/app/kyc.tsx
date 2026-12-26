import { useQueryClient } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import * as ImagePicker from 'expo-image-picker';
import * as SecureStore from 'expo-secure-store';
import { router } from 'expo-router';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  ExternalLink,
  FileText,
  Landmark,
  Camera,
} from 'lucide-react-native';
import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useSession } from '../auth/SessionContext';
import { BankDocumentCard, SelfieDocumentCard } from '../components/kyc/DocumentCards';
import { KycHeroCard } from '../components/kyc/KycHeroCard';
import { KycSkeleton } from '../components/kyc/KycSkeleton';
import { OnboardingStepper } from '../components/OnboardingStepper';
import { StatusPill } from '../components/ui/Primitives';
import {
  CAPTAIN_KYC_STATUS_QUERY_KEY,
  useCaptainKycStatus,
} from '../hooks/useCaptainKycStatus';
import {
  completeDigiLockerSession,
  startDigiLockerSession,
  verifyBank,
  verifyFace,
  type CaptainKycStatus,
  type DigiLockerStartResponse,
  type VerifyFaceResponse,
} from '../lib/kyc-api';
import {
  bankBadge,
  formatKycDate,
  identityBadge,
  kycErrorMessage,
  kycStatusDescription,
} from '../lib/kyc-view';
import { useCaptainI18n } from '../lib/language';
import { fonts, radii } from '../theme/tokens';

const INK = '#0B1712';
const INK_MUTED = '#4F5E57';
const ACCENT = '#005D42';
const SELFIE_CACHE_KEY = 'kwiqdo_verified_selfie_v1';
const SEVEN_DAYS_MS = 7 * 24 * 3_600_000;

type CachedSelfie = {
  result: VerifyFaceResponse;
  verifiedAt: string;
  expiresAt: string;
};

function ConsentCheckbox({
  checked,
  onToggle,
  label,
  disabled,
  testID,
}: {
  checked: boolean;
  onToggle: () => void;
  label: string;
  disabled?: boolean;
  testID?: string;
}) {
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked, disabled: Boolean(disabled) }}
      accessibilityLabel={label}
      testID={testID}
      disabled={disabled}
      hitSlop={6}
      onPress={() => {
        void Haptics.selectionAsync().catch(() => {});
        onToggle();
      }}
      style={({ pressed }) => [styles.consentRow, pressed && styles.pressed]}
    >
      <View style={[styles.checkbox, checked && styles.checkboxChecked]}>
        {checked ? <CheckCircle2 color="#FFFFFF" size={12} strokeWidth={3} /> : null}
      </View>
      <Text style={styles.consentText}>{label}</Text>
    </Pressable>
  );
}

function Field({
  label,
  value,
  onChangeText,
  placeholder,
  autoCapitalize = 'characters',
  keyboardType,
  testID,
}: {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  placeholder: string;
  autoCapitalize?: 'none' | 'sentences' | 'words' | 'characters';
  keyboardType?: 'default' | 'number-pad';
  testID?: string;
}) {
  return (
    <View style={styles.field}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        testID={testID}
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor="#94A39B"
        autoCapitalize={autoCapitalize}
        keyboardType={keyboardType}
        autoCorrect={false}
        style={styles.input}
      />
    </View>
  );
}

export default function CaptainKycScreen() {
  const { t } = useCaptainI18n();
  const qc = useQueryClient();
  const { completeOnboarding, refreshProfile } = useSession();
  const {
    data: kyc,
    isLoading: kycLoading,
    refetch: refetchKyc,
  } = useCaptainKycStatus();

  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [showBankForm, setShowBankForm] = useState(false);

  const [consentIdentity, setConsentIdentity] = useState(false);
  const [dlSession, setDlSession] = useState<DigiLockerStartResponse | null>(null);
  const [faceResult, setFaceResult] = useState<VerifyFaceResponse | null>(null);
  const [selfieExpiresAt, setSelfieExpiresAt] = useState<string | null>(null);
  const [consentSelfie, setConsentSelfie] = useState(false);

  useEffect(() => {
    void SecureStore.getItemAsync(SELFIE_CACHE_KEY)
      .then((raw) => {
        if (!raw) return;
        const parsed = JSON.parse(raw) as CachedSelfie;
        if (parsed?.result?.verified && parsed?.expiresAt) {
          setFaceResult(parsed.result);
          setSelfieExpiresAt(parsed.expiresAt);
        }
      })
      .catch(() => {});
  }, []);

  const selfieExpired = Boolean(
    selfieExpiresAt && new Date(selfieExpiresAt).getTime() <= Date.now(),
  );
  const selfieValid = Boolean(faceResult?.verified && !selfieExpired);
  const selfieDaysLeft = selfieExpiresAt
    ? Math.max(0, Math.ceil((new Date(selfieExpiresAt).getTime() - Date.now()) / (24 * 3_600_000)))
    : 0;

  const [accountHolderName, setAccountHolderName] = useState('');
  const [accountNumber, setAccountNumber] = useState('');
  const [ifscCode, setIfscCode] = useState('');
  const [consentBank, setConsentBank] = useState(false);

  const bankFormVisible = !kyc?.bankVerified || showBankForm;
  const identity = identityBadge(kyc);
  const bank = bankBadge(kyc);
  const allVerified = Boolean(kyc?.identityVerified && kyc?.bankVerified);

  const applyStatus = (status: CaptainKycStatus) => {
    qc.setQueryData([...CAPTAIN_KYC_STATUS_QUERY_KEY], status);
    void qc.invalidateQueries({ queryKey: [...CAPTAIN_KYC_STATUS_QUERY_KEY] });
    void refreshProfile();
  };

  const handleRefresh = async () => {
    setError('');
    await refetchKyc();
    void refreshProfile();
  };

  const handleDigiLockerStart = async () => {
    setError('');
    setInfo('');
    if (!consentIdentity) {
      setError(kycErrorMessage({ code: 'CONSENT_REQUIRED' }));
      return;
    }
    setBusy('digilocker-start');
    try {
      const session = await startDigiLockerSession({
        consentGiven: true,
        consentPurposes: ['identity_vehicle_check'],
      });
      setDlSession(session);
      setInfo('DigiLocker session started. Share requested documents.');
      try {
        await Linking.openURL(session.redirectUrl);
      } catch {
        /* User can tap "Open DigiLocker" */
      }
      await qc.invalidateQueries({ queryKey: [...CAPTAIN_KYC_STATUS_QUERY_KEY] });
      void refreshProfile();
    } catch (err) {
      setError(kycErrorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const handleDigiLockerComplete = async () => {
    if (!dlSession) return;
    setError('');
    setInfo('');
    if (!consentIdentity) {
      setError(kycErrorMessage({ code: 'CONSENT_REQUIRED' }));
      return;
    }
    setBusy('digilocker-complete');
    try {
      const status = await completeDigiLockerSession({
        sessionId: dlSession.sessionId,
        consentGiven: true,
        consentPurposes: ['identity_vehicle_check'],
      });
      qc.setQueryData([...CAPTAIN_KYC_STATUS_QUERY_KEY], { ...status } as CaptainKycStatus);
      await qc.invalidateQueries({ queryKey: [...CAPTAIN_KYC_STATUS_QUERY_KEY] });
      void refreshProfile();
      setDlSession(null);
      setConsentIdentity(false);
      setInfo(status.identityVerified ? 'DigiLocker verification complete.' : 'Response recorded.');
    } catch (err) {
      setError(kycErrorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const handleVerifyBank = async () => {
    setError('');
    setInfo('');
    if (!consentBank) {
      setError(kycErrorMessage({ code: 'CONSENT_REQUIRED' }));
      return;
    }
    setBusy('bank');
    try {
      const status = await verifyBank({
        method: 'bank',
        accountHolderName: accountHolderName.trim(),
        accountNumber: accountNumber.trim(),
        ifscCode: ifscCode.trim(),
        consentGiven: true,
        consentPurposes: ['payout_bank_check'],
      });
      applyStatus(status);
      setAccountHolderName('');
      setAccountNumber('');
      setIfscCode('');
      setConsentBank(false);
      setShowBankForm(false);
      setInfo('Payout bank account verified.');
    } catch (err) {
      setError(kycErrorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const handleVerifyFace = async () => {
    setError('');
    setInfo('');
    if (!consentSelfie) {
      setError(kycErrorMessage({ code: 'CONSENT_REQUIRED' }));
      return;
    }
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) {
      setError('Camera permission is required for selfie verification.');
      return;
    }
    const shot = await ImagePicker.launchCameraAsync({
      cameraType: ImagePicker.CameraType.front,
      mediaTypes: ['images'],
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.5,
      base64: true,
    });
    if (shot.canceled || !shot.assets?.[0]?.base64) return;
    setBusy('face');
    try {
      const result = await verifyFace({
        selfieBase64: shot.assets[0].base64,
        checkLiveness: true,
        consentGiven: true,
        consentPurposes: ['identity_vehicle_check'],
      });
      setFaceResult(result);
      if (result.verified) {
        const nowIso = new Date().toISOString();
        const expIso = new Date(Date.now() + SEVEN_DAYS_MS).toISOString();
        setSelfieExpiresAt(expIso);
        void SecureStore.setItemAsync(
          SELFIE_CACHE_KEY,
          JSON.stringify({ result, verifiedAt: nowIso, expiresAt: expIso } satisfies CachedSelfie),
        ).catch(() => {});
        void refreshProfile();
        setInfo(
          `Selfie verified for 7 days${result.livenessScore !== null ? ` (${Math.round(result.livenessScore)}%)` : ''}.`,
        );
      } else {
        setError(`Selfie verification failed (${result.reasonCode ?? 'TRY_AGAIN'}).`);
      }
    } catch (err) {
      setError(kycErrorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const handleFinish = async () => {
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    await completeOnboarding();
    router.replace(allVerified ? '/(tabs)/home?goOnline=1' : '/(tabs)/home');
  };

  const canVerifyBank =
    !busy &&
    Boolean(accountHolderName.trim()) &&
    Boolean(accountNumber.trim()) &&
    Boolean(ifscCode.trim());

  return (
    <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
      <OnboardingStepper
        currentStep={4}
        title={t('menuKyc')}
        subtitle="Final check: Bank & Selfie"
      />
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 8 : 0}
      >
        <ScrollView
          contentContainerStyle={styles.scroll}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
          automaticallyAdjustKeyboardInsets
          showsVerticalScrollIndicator={false}
        >
          {error ? (
            <View style={styles.errorBox} accessibilityRole="alert">
              <AlertTriangle color="#B91C1C" size={15} strokeWidth={2.3} />
              <Text style={styles.errorText}>{error}</Text>
            </View>
          ) : null}
          {info ? (
            <View style={styles.infoBox}>
              <CheckCircle2 color={ACCENT} size={15} strokeWidth={2.3} />
              <Text style={styles.infoText}>{info}</Text>
            </View>
          ) : null}

          {kycLoading && !kyc ? (
            <KycSkeleton />
          ) : (
            <>
              <KycHeroCard
                identityVerified={Boolean(kyc?.identityVerified)}
                bankVerified={Boolean(kyc?.bankVerified)}
                identityLabel={identity.label}
                identityTone={identity.tone}
                bankLabel={bank.label}
                bankTone={bank.tone}
                description={kycStatusDescription(kyc)}
                onRefresh={() => void handleRefresh()}
              />

              {/* Compact Documents Link (replaces duplicated DL/RC form & cards) */}
              <View style={styles.card}>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => router.push('/documents')}
                  style={({ pressed }) => [styles.stepHead, pressed && styles.pressed]}
                >
                  <View style={styles.iconBadge}>
                    <FileText color={ACCENT} size={16} strokeWidth={2.2} />
                  </View>
                  <View style={styles.stepCopy}>
                    <Text style={styles.stepTitle}>Identity &amp; Vehicle Docs</Text>
                    <Text style={styles.stepSub}>
                      {kyc?.identityVerified
                        ? `Verified${kyc?.lastVerifiedAt ? ` · ${formatKycDate(kyc.lastVerifiedAt)}` : ''}`
                        : 'Managed in Documents step'}
                    </Text>
                  </View>
                  <StatusPill label={identity.label} tone={identity.tone} />
                  <ChevronRight color={INK_MUTED} size={16} />
                </Pressable>

                {!kyc?.identityVerified ? (
                  <View style={styles.subBody}>
                    <ConsentCheckbox
                      checked={consentIdentity}
                      onToggle={() => setConsentIdentity((prev) => !prev)}
                      label="I consent to DigiLocker verification for Kwiqdo onboarding."
                      testID="kyc-consent-identity"
                    />
                    {!dlSession ? (
                      <Pressable
                        disabled={Boolean(busy)}
                        onPress={() => void handleDigiLockerStart()}
                        style={[styles.secondaryBtn, Boolean(busy) && styles.btnDisabled]}
                      >
                        {busy === 'digilocker-start' ? (
                          <ActivityIndicator color={ACCENT} size="small" />
                        ) : (
                          <Text style={styles.secondaryBtnText}>Verify via DigiLocker (Fallback)</Text>
                        )}
                      </Pressable>
                    ) : (
                      <View style={styles.btnStack}>
                        <Pressable
                          onPress={() => void Linking.openURL(dlSession.redirectUrl)}
                          style={styles.secondaryBtn}
                        >
                          <Text style={styles.secondaryBtnText}>Open DigiLocker</Text>
                        </Pressable>
                        <Pressable
                          disabled={Boolean(busy)}
                          onPress={() => void handleDigiLockerComplete()}
                          style={[styles.primaryBtn, Boolean(busy) && styles.btnDisabled]}
                        >
                          {busy === 'digilocker-complete' ? (
                            <ActivityIndicator color="#FFFFFF" size="small" />
                          ) : (
                            <Text style={styles.primaryBtnText}>Complete DigiLocker Check</Text>
                          )}
                        </Pressable>
                      </View>
                    )}
                  </View>
                ) : null}
              </View>

              {/* Payout Bank Account */}
              <View style={styles.card}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ expanded: bankFormVisible }}
                  onPress={() => {
                    if (kyc?.bankVerified) {
                      void Haptics.selectionAsync().catch(() => {});
                      setShowBankForm((prev) => !prev);
                    }
                  }}
                  style={styles.stepHead}
                >
                  <View style={styles.iconBadge}>
                    <Landmark color={ACCENT} size={16} strokeWidth={2.2} />
                  </View>
                  <View style={styles.stepCopy}>
                    <Text style={styles.stepTitle}>Payout Bank Account</Text>
                    <Text style={styles.stepSub}>For trip earnings &amp; rewards</Text>
                  </View>
                  <StatusPill label={bank.label} tone={bank.tone} />
                  {kyc?.bankVerified ? (
                    bankFormVisible ? (
                      <ChevronUp color={INK_MUTED} size={16} />
                    ) : (
                      <ChevronDown color={INK_MUTED} size={16} />
                    )
                  ) : null}
                </Pressable>

                {kyc?.bankVerified || kyc?.docCards?.bank ? (
                  <BankDocumentCard
                    data={kyc?.docCards?.bank}
                    fallbackMasked={kyc?.bankOrUpiMasked}
                  />
                ) : null}

                {bankFormVisible ? (
                  <View style={styles.subBody}>
                    <Field
                      label="Account Holder Name"
                      value={accountHolderName}
                      onChangeText={setAccountHolderName}
                      placeholder="Full name on account"
                      autoCapitalize="words"
                      testID="kyc-bank-holder"
                    />
                    <Field
                      label="Account Number"
                      value={accountNumber}
                      onChangeText={setAccountNumber}
                      placeholder="Enter account number"
                      autoCapitalize="none"
                      keyboardType="number-pad"
                      testID="kyc-bank-account"
                    />
                    <Field
                      label="IFSC Code"
                      value={ifscCode}
                      onChangeText={setIfscCode}
                      placeholder="HDFC0001234"
                      testID="kyc-bank-ifsc"
                    />
                    <ConsentCheckbox
                      checked={consentBank}
                      onToggle={() => setConsentBank((prev) => !prev)}
                      label="I consent to verify this bank account for payouts."
                      testID="kyc-consent-bank"
                    />
                    <Pressable
                      disabled={!canVerifyBank}
                      onPress={() => void handleVerifyBank()}
                      style={[styles.primaryBtn, !canVerifyBank && styles.btnDisabled]}
                    >
                      {busy === 'bank' ? (
                        <ActivityIndicator color="#FFFFFF" size="small" />
                      ) : (
                        <Text style={styles.primaryBtnText}>Verify Payout Account</Text>
                      )}
                    </Pressable>
                  </View>
                ) : null}
              </View>

              {/* Selfie Liveness Check */}
              <View style={styles.card}>
                <View style={styles.stepHead}>
                  <View style={styles.iconBadge}>
                    <Camera color={ACCENT} size={16} strokeWidth={2.2} />
                  </View>
                  <View style={styles.stepCopy}>
                    <Text style={styles.stepTitle}>Selfie Liveness Check</Text>
                    <Text style={styles.stepSub}>
                      {selfieValid
                        ? `Valid · ${selfieDaysLeft}d left (weekly check)`
                        : selfieExpired
                          ? 'Expired — retake selfie to go online'
                          : 'Required weekly before going online'}
                    </Text>
                  </View>
                  <StatusPill
                    label={selfieValid ? 'Verified' : selfieExpired ? 'Expired' : 'Required'}
                    tone={selfieValid ? 'emerald' : selfieExpired ? 'danger' : 'amber'}
                  />
                </View>
                {faceResult && !selfieExpired ? <SelfieDocumentCard result={faceResult} /> : null}
                <ConsentCheckbox
                  checked={consentSelfie}
                  onToggle={() => setConsentSelfie((prev) => !prev)}
                  label="I consent to a live selfie check for account safety."
                  testID="kyc-consent-selfie"
                />
                <Pressable
                  disabled={Boolean(busy)}
                  onPress={() => void handleVerifyFace()}
                  style={[styles.secondaryBtn, Boolean(busy) && styles.btnDisabled]}
                >
                  {busy === 'face' ? (
                    <ActivityIndicator color={ACCENT} size="small" />
                  ) : (
                    <Text style={styles.secondaryBtnText}>
                      {selfieValid ? 'Retake Selfie Check' : 'Take Selfie & Verify'}
                    </Text>
                  )}
                </Pressable>
              </View>

              <Pressable
                accessibilityRole="button"
                onPress={() => router.push('/settings/privacy')}
                style={({ pressed }) => [styles.privacyLink, pressed && styles.pressed]}
              >
                <ExternalLink color={ACCENT} size={14} strokeWidth={2.2} />
                <Text style={styles.privacyText}>Manage consent &amp; privacy settings</Text>
                <ChevronRight color={ACCENT} size={15} strokeWidth={2.4} />
              </Pressable>

              <Pressable
                accessibilityRole="button"
                onPress={() => void handleFinish()}
                style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressed]}
              >
                <Text style={styles.primaryBtnText}>
                  {allVerified ? 'Go Online & Earn' : 'Continue to Dashboard'}
                </Text>
              </Pressable>
            </>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#F4F7F5' },
  flex: { flex: 1 },
  scroll: {
    width: '100%',
    maxWidth: 720,
    alignSelf: 'center',
    paddingHorizontal: 14,
    paddingTop: 6,
    paddingBottom: 32,
    gap: 10,
  },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 11,
    padding: 10,
  },
  errorText: { flex: 1, fontFamily: fonts.semibold, fontSize: 12, color: '#B91C1C' },
  infoBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#EBF5F0',
    borderWidth: 1,
    borderColor: '#BFE0CE',
    borderRadius: 11,
    padding: 10,
  },
  infoText: { flex: 1, fontFamily: fonts.semibold, fontSize: 12, color: ACCENT },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E2E9E4',
    gap: 10,
  },
  stepHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  iconBadge: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: '#EBF5F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepCopy: { flex: 1, gap: 1 },
  stepTitle: { fontFamily: fonts.extrabold, fontSize: 14, color: INK },
  stepSub: { fontFamily: fonts.medium, fontSize: 11.5, color: INK_MUTED },
  subBody: {
    gap: 9,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#EEF2EF',
  },
  btnStack: { gap: 8 },
  field: { gap: 4 },
  fieldLabel: { fontFamily: fonts.bold, fontSize: 12, color: INK },
  input: {
    height: 44,
    borderRadius: 11,
    borderWidth: 1.25,
    borderColor: '#DDE5E0',
    backgroundColor: '#F6F8F7',
    paddingHorizontal: 12,
    fontFamily: fonts.semibold,
    fontSize: 14,
    color: INK,
  },
  consentRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  checkbox: {
    width: 18,
    height: 18,
    borderRadius: 5,
    borderWidth: 1.5,
    borderColor: '#B8C5BE',
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkboxChecked: { backgroundColor: ACCENT, borderColor: ACCENT },
  consentText: { flex: 1, fontFamily: fonts.medium, fontSize: 12, color: INK_MUTED },
  primaryBtn: {
    height: 44,
    borderRadius: 12,
    backgroundColor: ACCENT,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnText: { fontFamily: fonts.extrabold, fontSize: 14, color: '#FFFFFF' },
  secondaryBtn: {
    height: 42,
    borderRadius: 11,
    backgroundColor: '#EBF5F0',
    borderWidth: 1.25,
    borderColor: '#BFE0CE',
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryBtnText: { fontFamily: fonts.bold, fontSize: 13, color: ACCENT },
  btnDisabled: { opacity: 0.45 },
  privacyLink: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 8,
    borderRadius: radii.md,
  },
  privacyText: { fontFamily: fonts.bold, fontSize: 12.5, color: ACCENT },
  pressed: { opacity: 0.84 },
});
