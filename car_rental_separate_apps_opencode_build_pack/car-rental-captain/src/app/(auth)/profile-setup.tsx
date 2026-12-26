import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { ArrowRight, CheckCircle2, Gift, Mail, MapPin, Phone, ShieldAlert, User } from 'lucide-react-native';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api, newIdempotencyKey } from '../../api/client';
import {
  isValidReferralCodeInput,
  normalizeReferralCodeInput,
} from '../../lib/referral-view';
import { useSession, type RiderProfile } from '../../auth/SessionContext';
import { OnboardingStepper } from '../../components/OnboardingStepper';
import { ServiceZoneMultiSelect } from '../../components/ui/ServiceZoneMultiSelect';
import {
  CAPTAIN_LANGUAGES,
  isCaptainLanguage,
  loadCaptainLanguage,
  saveCaptainLanguage,
  useCaptainI18n,
  type CaptainLanguage,
} from '../../lib/language';
import { fonts, radii } from '../../theme/tokens';

const INK = '#0B1712';
const INK_MUTED = '#4F5E57';
const ACCENT = '#005D42';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const INDIAN_MOBILE_RE = /^[6-9][0-9]{9}$/;

export default function CaptainProfileSetupScreen() {
  const { t } = useCaptainI18n();
  const queryClient = useQueryClient();
  const { rider, updateProfile } = useSession();
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const hydratedRef = useRef(false);

  const [fullName, setFullName] = useState(rider?.fullName || rider?.name || '');
  const [city, setCity] = useState(rider?.city || 'Hyderabad');
  const [email, setEmail] = useState(rider?.email || '');
  const [referralCode, setReferralCode] = useState('');
  const [emergencyName, setEmergencyName] = useState(
    rider?.emergencyContactName || rider?.emergencyContact?.name || '',
  );
  const [emergencyPhone, setEmergencyPhone] = useState(
    (rider?.emergencyContact?.phone || '').replace(/\D/g, '').slice(-10),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const { data: me, isLoading: meLoading } = useQuery<RiderProfile | null>({
    queryKey: ['rider-me'],
    queryFn: () => api<RiderProfile>('/rider/me').catch(() => null),
    staleTime: 0,
    refetchOnMount: 'always',
  });

  const savedEmergencyName = (
    me?.emergencyContactName ||
    me?.emergencyContact?.name ||
    rider?.emergencyContactName ||
    rider?.emergencyContact?.name ||
    ''
  ).trim();
  const savedEmergencyPhoneMasked = (
    me?.emergencyContactPhoneMasked ||
    rider?.emergencyContactPhoneMasked ||
    ''
  ).trim();
  const hasSavedEmergencyContact = Boolean(savedEmergencyName && savedEmergencyPhoneMasked);

  useEffect(() => {
    if (!me || hydratedRef.current) return;
    hydratedRef.current = true;
    const serverName = me.fullName || me.name || '';
    const serverCity = me.city || '';
    const serverEmail = me.email || '';
    const serverEmName = me.emergencyContactName || me.emergencyContact?.name || '';
    const serverEmPhone = (me.emergencyContact?.phone || '').replace(/\D/g, '').slice(-10);

    if (serverName) setFullName(serverName);
    if (serverCity) setCity(serverCity);
    if (serverEmail) setEmail(serverEmail);
    if (serverEmName) setEmergencyName(serverEmName);
    if (serverEmPhone) setEmergencyPhone(serverEmPhone);
  }, [me]);

  const rawAvailableZones = me?.availableZones ?? rider?.availableZones ?? [];
  const existingZoneIds = me?.zoneIds ?? rider?.zoneIds ?? [];
  const availableZones = rawAvailableZones.length > 0
    ? rawAvailableZones
    : existingZoneIds.map((zoneId) => ({ zoneId, name: zoneId }));
  const [zoneSelection, setZoneSelection] = useState<string[] | null>(null);
  const selectedZoneIds = zoneSelection ?? existingZoneIds;

  const backendLanguage = isCaptainLanguage(me?.preferredLanguage)
    ? me.preferredLanguage
    : isCaptainLanguage(rider?.preferredLanguage)
      ? rider.preferredLanguage
      : null;
  const [deviceLanguage, setDeviceLanguage] = useState<CaptainLanguage>('en');
  const [selectedLanguage, setSelectedLanguage] = useState<CaptainLanguage | null>(null);
  const language = selectedLanguage ?? backendLanguage ?? deviceLanguage;

  useEffect(() => {
    const pref = me?.preferredLanguage ?? rider?.preferredLanguage;
    if (isCaptainLanguage(pref)) {
      void saveCaptainLanguage(pref);
      return;
    }
    void loadCaptainLanguage().then(setDeviceLanguage);
  }, [me?.preferredLanguage, rider?.preferredLanguage]);

  const chooseLanguage = (next: CaptainLanguage) => {
    setSelectedLanguage(next);
    void saveCaptainLanguage(next);
  };

  const scrollToBottomOnFocus = () => {
    setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 120);
  };

  const cleanEmail = email.trim().toLowerCase();
  const emailValid = cleanEmail.length === 0 || EMAIL_RE.test(cleanEmail);
  const emDigits = emergencyPhone.replace(/\D/g, '').slice(0, 10);
  const emPhoneValid = INDIAN_MOBILE_RE.test(emDigits);
  const emPhoneSatisfied = emPhoneValid || (emDigits.length === 0 && hasSavedEmergencyContact);
  const nameInvalid = fullName.length > 0 && fullName.trim().length < 2;
  const cityInvalid = city.length > 0 && city.trim().length < 2;
  const emergencyNameInvalid = emergencyName.length > 0 && emergencyName.trim().length < 2;
  const emergencyPhoneInvalid = emDigits.length > 0 && emDigits.length === 10 && !emPhoneValid;
  const emergencyPhoneIncomplete = emDigits.length > 0 && emDigits.length < 10;
  const zoneValid = availableZones.length === 0 || selectedZoneIds.length > 0;
  const referralInvalid =
    referralCode.trim().length > 0 && !isValidReferralCodeInput(referralCode);
  const profileSavedOnServer = Boolean(
    me?.onboarding?.profileComplete ||
      rider?.onboarding?.profileComplete ||
      ((me?.fullName || rider?.fullName) && hasSavedEmergencyContact && zoneValid),
  );
  const valid =
    fullName.trim().length >= 2 &&
    city.trim().length >= 2 &&
    emailValid &&
    !referralInvalid &&
    emergencyName.trim().length >= 2 &&
    emPhoneSatisfied &&
    !emergencyPhoneIncomplete &&
    zoneValid &&
    !busy;

  const submit = async () => {
    if (!valid) return;
    setBusy(true);
    setError('');
    try {
      const payload: Parameters<typeof updateProfile>[0] = {
        fullName: fullName.trim(),
        city: city.trim(),
        preferredLanguage: language,
        ...(selectedZoneIds.length ? { zoneIds: selectedZoneIds } : {}),
        ...(cleanEmail ? { email: cleanEmail } : {}),
      };
      if (emPhoneValid) {
        payload.emergencyContact = {
          name: emergencyName.trim(),
          phone: emDigits,
        };
      }
      await updateProfile(payload);
      await queryClient.invalidateQueries({ queryKey: ['rider-me'] });
      if (referralCode.trim()) {
        await api('/rider/rides/referrals/apply', {
          method: 'POST',
          idempotencyKey: newIdempotencyKey(),
          body: { code: normalizeReferralCodeInput(referralCode) },
        }).catch(() => undefined);
      }
      router.push('/vehicles');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save profile');
    } finally {
      setBusy(false);
    }
  };

  return (
    <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
      <OnboardingStepper
        currentStep={1}
        title={t('pilotProfileTitle')}
        subtitle="Profile, zones & SOS contact"
      />
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 8 : 0}
      >
        <ScrollView
          ref={scrollRef}
          contentContainerStyle={styles.scroll}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
          automaticallyAdjustKeyboardInsets
          showsVerticalScrollIndicator={false}
        >
          {profileSavedOnServer ? (
            <View style={styles.savedBanner}>
              <CheckCircle2 color={ACCENT} size={16} strokeWidth={2.4} />
              <Text style={styles.savedBannerText}>
                Profile saved. Update any field or continue to Vehicle.
              </Text>
            </View>
          ) : null}

          {/* Language Card */}
          <Animated.View entering={FadeInDown.duration(240)} style={styles.card}>
            <Text style={styles.sectionTitle}>App Language</Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.languageRow}
            >
              {CAPTAIN_LANGUAGES.map((item) => {
                const active = language === item.id;
                return (
                  <Pressable
                    key={item.id}
                    accessibilityRole="button"
                    accessibilityLabel={`${item.label} (${item.native})`}
                    accessibilityState={{ selected: active }}
                    testID={`captain-language-${item.id}`}
                    onPress={() => chooseLanguage(item.id)}
                    style={[styles.languageChip, active && styles.languageChipActive]}
                  >
                    <Text style={[styles.languageText, active && styles.languageTextActive]}>
                      {item.native}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          </Animated.View>

          {/* Identity & Service Zones */}
          <Animated.View entering={FadeInDown.delay(40).duration(240)} style={styles.card}>
            <Text style={styles.sectionTitle}>Identity &amp; Service Zones</Text>

            <View style={styles.fieldGroup}>
              <Text style={styles.label}>Full Name *</Text>
              <View style={styles.inputRow}>
                <User color={INK_MUTED} size={16} strokeWidth={2} />
                <TextInput
                  style={styles.input}
                  placeholder="As per Driving Licence"
                  placeholderTextColor="#94A39B"
                  autoCapitalize="words"
                  value={fullName}
                  onChangeText={setFullName}
                />
              </View>
              {nameInvalid ? <Text style={styles.inlineErr}>Enter at least 2 characters.</Text> : null}
            </View>

            <View style={styles.fieldGroup}>
              <Text style={styles.label}>Operating City *</Text>
              <View style={styles.inputRow}>
                <MapPin color={INK_MUTED} size={16} strokeWidth={2} />
                <TextInput
                  style={styles.input}
                  placeholder="Hyderabad"
                  placeholderTextColor="#94A39B"
                  value={city}
                  onChangeText={setCity}
                />
              </View>
              {cityInvalid ? <Text style={styles.inlineErr}>Enter at least 2 characters.</Text> : null}
            </View>

            <View style={styles.fieldGroup}>
              <Text style={styles.label}>Service Zones *</Text>
              <ServiceZoneMultiSelect
                zones={availableZones}
                selectedIds={selectedZoneIds}
                onChange={setZoneSelection}
                loading={meLoading}
                placeholder="Search & pick service zones"
                emptyText="No service zones configured yet."
              />
              {availableZones.length > 0 && selectedZoneIds.length === 0 ? (
                <Text style={styles.inlineErr}>Select at least one service zone.</Text>
              ) : null}
            </View>

            <View style={styles.fieldGroup}>
              <Text style={styles.label}>Email (optional)</Text>
              <View style={styles.inputRow}>
                <Mail color={INK_MUTED} size={16} strokeWidth={2} />
                <TextInput
                  style={styles.input}
                  placeholder="Statements & recovery"
                  placeholderTextColor="#94A39B"
                  autoCapitalize="none"
                  keyboardType="email-address"
                  value={email}
                  onChangeText={setEmail}
                />
              </View>
              {!emailValid ? <Text style={styles.inlineErr}>Enter a valid email.</Text> : null}
            </View>

            <View style={styles.fieldGroup}>
              <Text style={styles.label}>Referral Code (optional)</Text>
              <View style={styles.inputRow}>
                <Gift color={INK_MUTED} size={16} strokeWidth={2} />
                <TextInput
                  style={styles.input}
                  placeholder="e.g. ABCD2345"
                  placeholderTextColor="#94A39B"
                  autoCapitalize="characters"
                  value={referralCode}
                  onChangeText={setReferralCode}
                />
              </View>
              {referralInvalid ? (
                <Text style={styles.inlineErr}>Enter the 8-character referral code.</Text>
              ) : null}
            </View>
          </Animated.View>

          {/* Emergency SOS Contact */}
          <Animated.View entering={FadeInDown.delay(80).duration(240)} style={styles.card}>
            <View style={styles.sosHeader}>
              <ShieldAlert color="#B45309" size={16} strokeWidth={2.2} />
              <Text style={styles.sectionTitle}>Emergency SOS Contact</Text>
            </View>

            <View style={styles.fieldGroup}>
              <Text style={styles.label}>Contact Name *</Text>
              <View style={styles.inputRow}>
                <User color={INK_MUTED} size={16} strokeWidth={2} />
                <TextInput
                  style={styles.input}
                  placeholder="Family member or friend"
                  placeholderTextColor="#94A39B"
                  autoCapitalize="words"
                  value={emergencyName}
                  onChangeText={setEmergencyName}
                  onFocus={scrollToBottomOnFocus}
                />
              </View>
              {emergencyNameInvalid ? (
                <Text style={styles.inlineErr}>Enter at least 2 characters.</Text>
              ) : null}
            </View>

            <View style={styles.fieldGroup}>
              <View style={styles.labelRow}>
                <Text style={styles.label}>
                  {hasSavedEmergencyContact ? 'Contact Mobile (Saved)' : 'Contact Mobile *'}
                </Text>
                {emDigits.length > 0 ? (
                  <Text style={[styles.hintTag, emPhoneValid && styles.hintTagOk]}>
                    {emPhoneValid ? 'Valid +91' : `${emDigits.length}/10`}
                  </Text>
                ) : hasSavedEmergencyContact ? (
                  <Text style={[styles.hintTag, styles.hintTagOk]}>
                    {savedEmergencyPhoneMasked}
                  </Text>
                ) : null}
              </View>
              <View style={styles.inputRow}>
                <Phone color={INK_MUTED} size={16} strokeWidth={2} />
                <TextInput
                  style={styles.input}
                  placeholder={
                    hasSavedEmergencyContact
                      ? `Saved (${savedEmergencyPhoneMasked})`
                      : '10-digit Indian mobile'
                  }
                  placeholderTextColor={hasSavedEmergencyContact ? ACCENT : '#94A39B'}
                  keyboardType="phone-pad"
                  maxLength={10}
                  value={emDigits}
                  onChangeText={setEmergencyPhone}
                  onFocus={scrollToBottomOnFocus}
                />
              </View>
              {emergencyPhoneInvalid ? (
                <Text style={styles.inlineErr}>Enter a valid 10-digit Indian mobile (6–9).</Text>
              ) : emergencyPhoneIncomplete ? (
                <Text style={styles.inlineErr}>Enter all 10 digits to update SOS mobile.</Text>
              ) : null}
            </View>
          </Animated.View>

          {error ? (
            <View style={styles.errorBox} accessibilityRole="alert">
              <Text style={styles.errorText}>{error}</Text>
            </View>
          ) : null}

          <Pressable
            accessibilityRole="button"
            hitSlop={4}
            disabled={!valid}
            onPress={() => void submit()}
            style={({ pressed }) => [
              styles.primaryBtn,
              !valid && styles.btnDisabled,
              pressed && valid && { opacity: 0.9 },
            ]}
          >
            {busy ? (
              <ActivityIndicator color="#FFFFFF" />
            ) : (
              <>
                <Text style={styles.primaryBtnText}>Save &amp; Continue to Vehicle</Text>
                <ArrowRight color="#FFFFFF" size={16} strokeWidth={2.4} />
              </>
            )}
          </Pressable>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#F4F7F5' },
  flex: { flex: 1 },
  scroll: {
    flexGrow: 1,
    width: '100%',
    maxWidth: 720,
    alignSelf: 'center',
    paddingHorizontal: 14,
    paddingTop: 6,
    paddingBottom: 28,
    gap: 10,
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E2E9E4',
    gap: 10,
  },
  sosHeader: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  sectionTitle: { color: INK, fontFamily: fonts.extrabold, fontSize: 14.5 },
  languageRow: { gap: 6 },
  languageChip: {
    height: 32,
    justifyContent: 'center',
    paddingHorizontal: 12,
    borderRadius: radii.full,
    borderWidth: 1,
    borderColor: '#DDE5E0',
    backgroundColor: '#F6F8F7',
  },
  languageChipActive: { backgroundColor: '#EBF5F0', borderColor: ACCENT },
  languageText: { color: INK_MUTED, fontFamily: fonts.bold, fontSize: 12 },
  languageTextActive: { color: ACCENT },
  fieldGroup: { gap: 4 },
  labelRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  label: { color: INK, fontFamily: fonts.bold, fontSize: 12 },
  hintTag: { color: INK_MUTED, fontFamily: fonts.semibold, fontSize: 11 },
  hintTagOk: { color: ACCENT },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#F6F8F7',
    borderWidth: 1.25,
    borderColor: '#DDE5E0',
    borderRadius: 11,
    paddingHorizontal: 12,
    height: 44,
  },
  input: {
    flex: 1,
    fontFamily: fonts.semibold,
    fontSize: 14,
    color: INK,
    paddingVertical: 0,
  },
  inlineErr: { color: '#B91C1C', fontFamily: fonts.semibold, fontSize: 11.5 },
  errorBox: {
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 11,
    padding: 10,
  },
  errorText: { color: '#B91C1C', fontFamily: fonts.semibold, fontSize: 12 },
  savedBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#EBF5F0',
    borderWidth: 1,
    borderColor: '#BFE0CE',
    borderRadius: 11,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  savedBannerText: {
    flex: 1,
    color: '#065F46',
    fontFamily: fonts.semibold,
    fontSize: 12,
  },
  primaryBtn: {
    backgroundColor: ACCENT,
    borderRadius: 12,
    height: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginTop: 2,
  },
  btnDisabled: { opacity: 0.45 },
  primaryBtnText: { color: '#FFFFFF', fontFamily: fonts.extrabold, fontSize: 14 },
});
