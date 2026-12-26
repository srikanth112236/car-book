import * as Haptics from 'expo-haptics';
import * as Location from 'expo-location';
import { router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { ArrowLeft, Check, LocateFixed, Lock, Mail, MapPin, Plus, User } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import Animated, { FadeInDown, FadeInUp } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import { DEFAULT_COMPANY_ID } from '../../api/client';
import { useSession } from '../../auth/SessionContext';
import { AuthErrorModal } from '../../components/ui/AuthErrorModal';
import { AuthHeroBackdrop } from '../../components/ui/AuthHeroBackdrop';
import { LivelyButton, LivelyInput, PasswordStrengthBar } from '../../components/ui/LivelyAuth';
import { SearchSelect } from '../../components/ui/SearchSelect';
import {
  INDIA_STATES,
  getCitiesForState,
  matchIndiaLocation,
} from '../../constants/indiaLocations';
import { useCaptainI18n } from '../../lib/language';
import { fonts, radii } from '../../theme/tokens';

const INK = '#0B1712';
const INK_MUTED = '#4F5E57';
const ACCENT = '#005D42';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const INDIAN_MOBILE_RE = /^[6-9][0-9]{9}$/;
const JOURNEY_STEPS = ['Account', 'Profile', 'KYC', 'Live'];

export default function CaptainRegisterScreen() {
  const { t } = useCaptainI18n();
  const { registerWithPassword } = useSession();
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [showEmail, setShowEmail] = useState(false);
  const [stateName, setStateName] = useState('Telangana');
  const [city, setCity] = useState('Hyderabad');
  const [gpsBusy, setGpsBusy] = useState(false);
  const [password, setPassword] = useState('');
  const [termsAccepted, setTermsAccepted] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const cityOptions = useMemo(() => getCitiesForState(stateName), [stateName]);

  const handleUseGps = async () => {
    if (gpsBusy) return;
    setGpsBusy(true);
    setError('');
    try {
      const perm = await Location.requestForegroundPermissionsAsync();
      if (perm.status !== 'granted') {
        setError('Location permission denied. Please select State and City manually.');
        return;
      }
      const pos = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
      });
      const [place] = await Location.reverseGeocodeAsync({
        latitude: pos.coords.latitude,
        longitude: pos.coords.longitude,
      });
      const matched = matchIndiaLocation(place?.region, place?.city || place?.subregion);
      if (matched.state) setStateName(matched.state);
      if (matched.city) setCity(matched.city);
      if (!matched.state && !matched.city) {
        setError('Could not detect city from GPS. Please pick State and City.');
      }
    } catch {
      setError('Unable to detect GPS location. Please select manually.');
    } finally {
      setGpsBusy(false);
    }
  };

  const phoneDigits = phone.replace(/\D/g, '').slice(0, 10);
  const cleanEmail = email.trim().toLowerCase();
  const emailValid = cleanEmail.length === 0 || EMAIL_RE.test(cleanEmail);
  const phoneValid = INDIAN_MOBILE_RE.test(phoneDigits);
  const nameValid = fullName.trim().length >= 2;
  const cityValid = city.trim().length >= 2;
  const passwordValid = password.length >= 8;
  const canSubmit =
    nameValid &&
    phoneValid &&
    emailValid &&
    cityValid &&
    passwordValid &&
    termsAccepted &&
    !busy;

  const submit = async () => {
    if (!canSubmit) return;
    setBusy(true);
    setError('');
    try {
      await registerWithPassword({
        fullName: fullName.trim(),
        phone: phoneDigits,
        ...(cleanEmail ? { email: cleanEmail } : {}),
        password,
        city: city.trim(),
        companyId: DEFAULT_COMPANY_ID,
      });
      router.replace('/(auth)/profile-setup');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Registration failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.root}>
      <StatusBar style="light" />
      <AuthHeroBackdrop />

      <SafeAreaView style={styles.safe} edges={['top']}>
        <KeyboardAvoidingView
          style={styles.flex}
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        >
          <ScrollView
            contentContainerStyle={styles.scroll}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="interactive"
            showsVerticalScrollIndicator={false}
          >
            {/* Top Bar + Journey Progress over Hero Backdrop */}
            <Animated.View entering={FadeInDown.duration(260)} style={styles.topArea}>
              <View style={styles.topRow}>
                <Pressable
                  accessibilityRole="button"
                  hitSlop={8}
                  onPress={() => (router.canGoBack() ? router.back() : router.replace('/(auth)/login'))}
                  style={styles.backBtn}
                >
                  <ArrowLeft color="#FFFFFF" size={18} strokeWidth={2.4} />
                </Pressable>
                <Text style={styles.stepPill}>STEP 1 / 4</Text>
              </View>

              <View style={styles.heroCopy}>
                <Text style={styles.heroTitle}>{t('partnerRegistration')}</Text>
                <Text style={styles.heroSub}>Fast KYC. Start earning in minutes.</Text>
                <View style={styles.journeyRow}>
                  {JOURNEY_STEPS.map((label, i) => {
                    const active = i === 0;
                    return (
                      <View key={label} style={styles.journeyItem}>
                        <View style={[styles.journeyBar, active && styles.journeyBarActive]} />
                        <Text style={[styles.journeyLabel, active && styles.journeyLabelActive]}>
                          {label}
                        </Text>
                      </View>
                    );
                  })}
                </View>
              </View>
            </Animated.View>

            {/* Full-Width Premium Bottom Sheet */}
            <Animated.View entering={FadeInUp.delay(40).duration(280)} style={styles.card}>
              <View style={styles.sheetHandle} />

              <View style={styles.segmentWrap}>
                <Pressable
                  accessibilityRole="button"
                  hitSlop={4}
                  onPress={() => {
                    void Haptics.selectionAsync().catch(() => undefined);
                    router.replace('/(auth)/login');
                  }}
                  style={styles.segmentBtn}
                >
                  <Text style={styles.segmentText}>Sign In</Text>
                </Pressable>
                <View style={[styles.segmentBtn, styles.segmentBtnActive]}>
                  <Text style={[styles.segmentText, styles.segmentTextActive]}>Register</Text>
                </View>
              </View>

              <View style={styles.fieldGroup}>
                <Text style={styles.label}>Full Name *</Text>
                <LivelyInput
                  icon={<User color={INK_MUTED} size={16} strokeWidth={2} />}
                  placeholder="Vikram Singh"
                  autoCapitalize="words"
                  valid={nameValid}
                  value={fullName}
                  onChangeText={setFullName}
                />
              </View>

              <View style={styles.fieldGroup}>
                <Text style={styles.label}>Mobile Number *</Text>
                <LivelyInput
                  prefix="+91"
                  placeholder="9876543210"
                  keyboardType="phone-pad"
                  maxLength={10}
                  valid={phoneValid}
                  value={phoneDigits}
                  onChangeText={setPhone}
                />
              </View>

              <View style={styles.fieldGroup}>
                <View style={styles.labelRow}>
                  <Text style={styles.label}>India Location (State &amp; City) *</Text>
                  <Pressable
                    accessibilityRole="button"
                    hitSlop={6}
                    disabled={gpsBusy}
                    onPress={() => void handleUseGps()}
                    style={styles.gpsInlineBtn}
                  >
                    {gpsBusy ? (
                      <ActivityIndicator size="small" color={ACCENT} />
                    ) : (
                      <>
                        <LocateFixed color={ACCENT} size={13} strokeWidth={2.4} />
                        <Text style={styles.gpsInlineText}>Use GPS</Text>
                      </>
                    )}
                  </Pressable>
                </View>

                <View style={styles.twoColRow}>
                  <View style={styles.colHalf}>
                    <SearchSelect
                      title="State"
                      placeholder="Select State"
                      value={stateName}
                      options={INDIA_STATES}
                      onSelect={(nextState) => {
                        setStateName(nextState);
                        const nextCities = getCitiesForState(nextState);
                        setCity(nextCities[0] || '');
                      }}
                      onUseGps={handleUseGps}
                      gpsLoading={gpsBusy}
                    />
                  </View>

                  <View style={styles.colHalf}>
                    <SearchSelect
                      title="City"
                      placeholder="Select City"
                      value={city}
                      options={cityOptions}
                      allowCustom
                      icon={<MapPin color={INK_MUTED} size={15} strokeWidth={2} />}
                      onSelect={setCity}
                      onUseGps={handleUseGps}
                      gpsLoading={gpsBusy}
                    />
                  </View>
                </View>
              </View>

              {showEmail || cleanEmail.length > 0 ? (
                <View style={styles.fieldGroup}>
                  <Text style={styles.label}>Recovery Email (Optional)</Text>
                  <LivelyInput
                    icon={<Mail color={INK_MUTED} size={16} strokeWidth={2} />}
                    placeholder="vikram@example.com"
                    autoCapitalize="none"
                    keyboardType="email-address"
                    valid={cleanEmail.length > 0 && emailValid}
                    errorText={!emailValid ? 'Enter a valid email address.' : undefined}
                    value={email}
                    onChangeText={setEmail}
                  />
                </View>
              ) : (
                <Pressable
                  accessibilityRole="button"
                  hitSlop={6}
                  onPress={() => setShowEmail(true)}
                  style={styles.optionalToggle}
                >
                  <Plus color={ACCENT} size={14} strokeWidth={2.4} />
                  <Text style={styles.optionalToggleText}>Add recovery email (optional)</Text>
                </Pressable>
              )}

              <View style={styles.fieldGroup}>
                <Text style={styles.label}>Password *</Text>
                <LivelyInput
                  icon={<Lock color={INK_MUTED} size={16} strokeWidth={2} />}
                  placeholder="Minimum 8 characters"
                  isPassword
                  autoCapitalize="none"
                  value={password}
                  onChangeText={setPassword}
                />
                <PasswordStrengthBar password={password} />
              </View>

              <Pressable
                accessibilityRole="checkbox"
                accessibilityState={{ checked: termsAccepted }}
                hitSlop={6}
                onPress={() => {
                  void Haptics.selectionAsync().catch(() => undefined);
                  setTermsAccepted((v) => !v);
                }}
                style={styles.termsRow}
              >
                <View style={[styles.checkbox, termsAccepted && styles.checkboxChecked]}>
                  {termsAccepted ? <Check color="#FFFFFF" size={12} strokeWidth={3} /> : null}
                </View>
                <Text style={styles.termsText}>
                  I agree to Kwiqdo Partner Terms &amp; KYC verification
                </Text>
              </Pressable>

              {error ? (
                <View style={styles.errorBox} accessibilityRole="alert">
                  <Text style={styles.errorText}>{error}</Text>
                </View>
              ) : null}

              <LivelyButton
                label="Create Account & Continue"
                loading={busy}
                disabled={!canSubmit}
                onPress={() => void submit()}
              />
            </Animated.View>
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>

      <AuthErrorModal
        error={error}
        context="register"
        emailHint={cleanEmail}
        onClose={() => setError('')}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#04140E' },
  safe: { flex: 1 },
  flex: { flex: 1 },
  scroll: {
    flexGrow: 1,
    justifyContent: 'space-between',
    paddingTop: 10,
  },
  topArea: {
    flex: 1,
    justifyContent: 'space-between',
    minHeight: 165,
    paddingHorizontal: 20,
    paddingBottom: 14,
  },
  topRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  backBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(4,20,14,0.52)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.22)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepPill: {
    fontFamily: fonts.extrabold,
    fontSize: 10.5,
    color: '#9FFDD3',
    letterSpacing: 1.2,
    backgroundColor: 'rgba(4,20,14,0.52)',
    borderWidth: 1,
    borderColor: 'rgba(159,253,211,0.32)',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radii.full,
  },
  heroCopy: { gap: 3 },
  heroTitle: {
    fontFamily: fonts.extrabold,
    fontSize: 24,
    lineHeight: 29,
    color: '#FFFFFF',
    letterSpacing: -0.5,
  },
  heroSub: {
    fontFamily: fonts.medium,
    fontSize: 12.5,
    color: 'rgba(255,255,255,0.82)',
  },
  journeyRow: { flexDirection: 'row', gap: 6, marginTop: 6 },
  journeyItem: { flex: 1, gap: 4 },
  journeyBar: { height: 3, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.24)' },
  journeyBarActive: { backgroundColor: '#9FFDD3' },
  journeyLabel: { fontFamily: fonts.semibold, fontSize: 10, color: 'rgba(255,255,255,0.55)' },
  journeyLabelActive: { color: '#9FFDD3', fontFamily: fonts.bold },
  card: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 30,
    borderTopRightRadius: 30,
    borderTopWidth: 1,
    borderColor: '#E6ECE8',
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: Platform.OS === 'ios' ? 30 : 20,
    gap: 10,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: -6 },
    shadowOpacity: 0.16,
    shadowRadius: 16,
    elevation: 14,
  },
  sheetHandle: {
    alignSelf: 'center',
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#D6DFDA',
    marginBottom: 2,
  },
  segmentWrap: {
    flexDirection: 'row',
    backgroundColor: '#F2F5F3',
    borderRadius: 10,
    padding: 3,
    borderWidth: 1,
    borderColor: '#DDE5E0',
  },
  segmentBtn: {
    flex: 1,
    height: 36,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segmentBtnActive: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#DDE5E0',
  },
  segmentText: { fontFamily: fonts.bold, color: INK_MUTED, fontSize: 13 },
  segmentTextActive: { color: ACCENT },
  fieldGroup: { gap: 4 },
  labelRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  twoColRow: { flexDirection: 'row', gap: 8 },
  colHalf: { flex: 1 },
  gpsInlineBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#EBF5F0',
    borderWidth: 1,
    borderColor: '#BFE0CE',
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  gpsInlineText: { fontFamily: fonts.bold, fontSize: 11, color: ACCENT },
  label: { fontFamily: fonts.bold, color: INK, fontSize: 12 },
  optionalToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 5,
    paddingVertical: 2,
  },
  optionalToggleText: { fontFamily: fonts.bold, fontSize: 12, color: ACCENT },
  termsRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 2 },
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
  checkboxChecked: {
    backgroundColor: ACCENT,
    borderColor: ACCENT,
  },
  termsText: { flex: 1, fontFamily: fonts.medium, color: INK_MUTED, fontSize: 12 },
  errorBox: {
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: radii.md,
    padding: 10,
  },
  errorText: { fontFamily: fonts.semibold, color: '#B91C1C', fontSize: 12 },
});
