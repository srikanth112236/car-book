import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import * as SecureStore from 'expo-secure-store';
import {
  CheckCircle2,
  ChevronRight,
  LifeBuoy,
  Phone,
  Shield,
  ShieldAlert,
  Trash2,
  UserPlus,
} from 'lucide-react-native';
import { useEffect, useState } from 'react';
import {
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ScreenHeader } from '../../components/ScreenHeader';
import { useI18n } from '../../lib/i18n';
import { ASSETS_3D } from '../../constants/assets3d';
import { colors, elevation, fonts, radii, spacing } from '../../theme/tokens';

const p = colors.light;
const CONTACTS_KEY = 'wh_emergency_contacts_v1';

type EmergencyContact = { id: string; name: string; phone: string };

function formatPhone(digits: string): string {
  const clean = digits.replace(/\D/g, '').slice(0, 10);
  if (clean.length === 10) return `+91 ${clean.slice(0, 5)} ${clean.slice(5)}`;
  return `+91 ${clean}`;
}

export default function SafetySupportScreen() {
  const { t } = useI18n();
  const [activeTab, setActiveTab] = useState<'contacts' | 'support'>('contacts');
  const [contacts, setContacts] = useState<EmergencyContact[]>([]);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    void SecureStore.getItemAsync(CONTACTS_KEY)
      .then((raw) => {
        if (!raw) return;
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) setContacts(parsed);
      })
      .catch(() => undefined);
  }, []);

  const persist = (next: EmergencyContact[]) => {
    setContacts(next);
    void SecureStore.setItemAsync(CONTACTS_KEY, JSON.stringify(next)).catch(() => undefined);
  };

  const switchTab = (next: 'contacts' | 'support') => {
    if (next === activeTab) return;
    void Haptics.selectionAsync().catch(() => undefined);
    setActiveTab(next);
  };

  const addContact = () => {
    const trimmedName = name.trim();
    const digits = phone.replace(/\D/g, '').slice(0, 10);
    if (!trimmedName) {
      setError('Enter a contact name.');
      setNotice(null);
      return;
    }
    if (digits.length < 10) {
      setError('Enter a valid 10-digit mobile number.');
      setNotice(null);
      return;
    }
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    persist([...contacts, { id: `${Date.now()}`, name: trimmedName, phone: digits }]);
    setName('');
    setPhone('');
    setError(null);
    setNotice(`${trimmedName} added to trusted contacts.`);
  };

  const removeContact = (contact: EmergencyContact) => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
    persist(contacts.filter((x) => x.id !== contact.id));
    setNotice(`Removed ${contact.name}.`);
  };

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      <ScreenHeader
        title={t('safetySupport')}
        subtitle={t('safetySupportSub')}
      />

      <View style={styles.heroWrap}>
        <View style={styles.heroCard}>
          <View style={styles.heroActionRow}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Dial emergency 112"
              onPress={() => {
                void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => undefined);
                void Linking.openURL('tel:112');
              }}
              style={({ pressed }) => [styles.sosBtn, pressed && styles.pressed]}
            >
              <ShieldAlert color="#FFFFFF" size={18} strokeWidth={2.4} />
              <View style={styles.btnCopy}>
                <Text style={styles.sosBtnTitle}>SOS · 112</Text>
                <Text style={styles.sosBtnSub}>Immediate help</Text>
              </View>
            </Pressable>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Call Kwiqdo support 1800 123 4567"
              onPress={() => {
                void Haptics.selectionAsync().catch(() => undefined);
                void Linking.openURL('tel:18001234567');
              }}
              style={({ pressed }) => [styles.deskBtn, pressed && styles.pressed]}
            >
              <Phone color="#051610" size={17} strokeWidth={2.4} />
              <View style={styles.btnCopy}>
                <Text style={styles.deskBtnTitle}>24×7 Desk</Text>
                <Text style={styles.deskBtnSub}>Toll-free</Text>
              </View>
            </Pressable>
          </View>

          <View style={styles.tabRail} accessibilityRole="tablist">
            <Pressable
              accessibilityRole="tab"
              accessibilityState={{ selected: activeTab === 'contacts' }}
              onPress={() => switchTab('contacts')}
              style={[styles.tabBtn, activeTab === 'contacts' && styles.tabBtnActive]}
            >
              <Text style={[styles.tabText, activeTab === 'contacts' && styles.tabTextActive]}>
                Contacts{contacts.length > 0 ? ` (${contacts.length})` : ''}
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="tab"
              accessibilityState={{ selected: activeTab === 'support' }}
              onPress={() => switchTab('support')}
              style={[styles.tabBtn, activeTab === 'support' && styles.tabBtnActive]}
            >
              <Text style={[styles.tabText, activeTab === 'support' && styles.tabTextActive]}>
                Support &amp; Tips
              </Text>
            </Pressable>
          </View>
        </View>
      </View>

      <ScrollView
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        {notice ? (
          <View style={styles.okBox}>
            <Text style={styles.okText}>{notice}</Text>
          </View>
        ) : null}

        {activeTab === 'contacts' ? (
          <View style={styles.stack}>
            <View style={styles.card}>
              <Text style={styles.sectionLabel}>TRUSTED CONTACTS ({contacts.length})</Text>
              {contacts.length === 0 ? (
                <Text style={styles.hint}>
                  Add family or friends below for 1-tap emergency dialing during rides.
                </Text>
              ) : (
                contacts.map((c, idx) => (
                  <View
                    key={c.id}
                    style={[styles.contactRow, idx < contacts.length - 1 && styles.rowBorder]}
                  >
                    <View style={styles.avatar}>
                      <Text style={styles.avatarText}>
                        {c.name.slice(0, 1).toUpperCase()}
                      </Text>
                    </View>
                    <View style={styles.contactCopy}>
                      <Text style={styles.contactName} numberOfLines={1}>
                        {c.name}
                      </Text>
                      <Text style={styles.contactPhone}>{formatPhone(c.phone)}</Text>
                    </View>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Call ${c.name}`}
                      onPress={() => void Linking.openURL(`tel:${c.phone}`)}
                      style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]}
                    >
                      <Phone color={p.primary} size={16} strokeWidth={2.3} />
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Remove ${c.name}`}
                      onPress={() => removeContact(c)}
                      style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]}
                    >
                      <Trash2 color={p.error} size={16} strokeWidth={2.3} />
                    </Pressable>
                  </View>
                ))
              )}
            </View>

            <View style={styles.card}>
              <View style={styles.cardHead}>
                <UserPlus color={p.primary} size={16} strokeWidth={2.3} />
                <Text style={styles.sectionLabel}>ADD TRUSTED CONTACT</Text>
              </View>
              <TextInput
                accessibilityLabel="Contact name"
                value={name}
                onChangeText={(val) => {
                  setName(val);
                  setError(null);
                }}
                placeholder="Full name (e.g. Mom, Rahul)"
                placeholderTextColor={p.outline}
                style={styles.input}
              />
              <TextInput
                accessibilityLabel="10-digit phone number"
                value={phone}
                onChangeText={(val) => {
                  setPhone(val.replace(/\D/g, '').slice(0, 10));
                  setError(null);
                }}
                keyboardType="phone-pad"
                maxLength={10}
                placeholder="10-digit mobile number"
                placeholderTextColor={p.outline}
                style={[styles.input, styles.tabular]}
              />
              {error ? (
                <View style={styles.errBox}>
                  <Text style={styles.errText}>{error}</Text>
                </View>
              ) : null}
              <Pressable
                accessibilityRole="button"
                onPress={addContact}
                style={({ pressed }) => [styles.cta, pressed && styles.pressed]}
              >
                <Text style={styles.ctaText}>Save contact</Text>
              </Pressable>
            </View>
          </View>
        ) : (
          <View style={styles.stack}>
            <View style={styles.card}>
              <View style={styles.supportHead}>
                <Image
                  source={ASSETS_3D.utility.support}
                  style={styles.supportImg}
                  contentFit="contain"
                />
                <View style={styles.supportCopy}>
                  <Text style={styles.cardTitle}>Kwiqdo Support Desk</Text>
                  <Text style={styles.hint}>Lost items, fare issues &amp; safety escalation</Text>
                </View>
              </View>
              <Pressable
                accessibilityRole="button"
                onPress={() => router.push('/support')}
                style={({ pressed }) => [styles.cta, pressed && styles.pressed]}
              >
                <LifeBuoy color="#FFFFFF" size={16} strokeWidth={2.3} />
                <Text style={styles.ctaText}>Open Support Center &amp; Tickets</Text>
              </Pressable>
            </View>

            <View style={styles.card}>
              <Text style={styles.sectionLabel}>RIDER SAFETY CHECKLIST</Text>
              {[
                'Verify the vehicle plate and pilot name before boarding.',
                'Share your live ride status with a trusted contact.',
                'Never share login OTPs or PINs outside the live pickup screen.',
              ].map((tip) => (
                <View key={tip} style={styles.tipRow}>
                  <CheckCircle2 color="#059669" size={15} strokeWidth={2.3} />
                  <Text style={styles.tipText}>{tip}</Text>
                </View>
              ))}
            </View>

            <Pressable
              accessibilityRole="button"
              onPress={() => router.push('/info?tab=privacy' as never)}
              style={({ pressed }) => [styles.linkRow, pressed && styles.pressed]}
            >
              <Shield color={p.primary} size={16} strokeWidth={2.3} />
              <Text style={styles.linkText}>Read Privacy &amp; Data Policy</Text>
              <ChevronRight color={p.outline} size={17} />
            </Pressable>
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: p.background },
  heroWrap: { paddingHorizontal: spacing.pageMargin, paddingBottom: 10 },
  heroCard: {
    backgroundColor: '#051610',
    borderRadius: radii.xl,
    padding: 13,
    gap: 10,
    ...elevation.floating,
  },
  heroActionRow: { flexDirection: 'row', gap: 8 },
  sosBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#DC2626',
    borderRadius: radii.lg,
    paddingHorizontal: 12,
    paddingVertical: 11,
  },
  deskBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#9FFDD3',
    borderRadius: radii.lg,
    paddingHorizontal: 12,
    paddingVertical: 11,
  },
  btnCopy: { flex: 1 },
  sosBtnTitle: { fontFamily: fonts.extrabold, fontSize: 13.5, color: '#FFFFFF' },
  sosBtnSub: { fontFamily: fonts.medium, fontSize: 10.5, color: '#FEE2E2' },
  deskBtnTitle: { fontFamily: fonts.extrabold, fontSize: 13.5, color: '#051610' },
  deskBtnSub: { fontFamily: fonts.medium, fontSize: 10.5, color: '#065F46' },
  tabRail: {
    flexDirection: 'row',
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderRadius: radii.full,
    padding: 3,
    gap: 3,
  },
  tabBtn: {
    flex: 1,
    minHeight: 34,
    borderRadius: radii.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabBtnActive: { backgroundColor: '#9FFDD3' },
  tabText: { fontFamily: fonts.bold, fontSize: 12, color: '#D1FAE5', fontVariant: ['tabular-nums'] },
  tabTextActive: { color: '#051610' },
  scroll: { paddingHorizontal: spacing.pageMargin, gap: 10, paddingBottom: 36 },
  stack: { gap: 10 },
  card: {
    backgroundColor: p.surfaceContainerLowest,
    borderRadius: radii.xl,
    padding: 14,
    gap: 10,
    borderWidth: 1,
    borderColor: p.outlineVariant,
  },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  sectionLabel: {
    fontFamily: fonts.bold,
    fontSize: 10,
    letterSpacing: 0.7,
    color: p.outline,
  },
  cardTitle: { fontFamily: fonts.extrabold, fontSize: 14.5, color: p.onSurface },
  hint: { fontFamily: fonts.regular, fontSize: 12, color: p.onSurfaceVariant, lineHeight: 17 },
  contactRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    paddingVertical: 8,
  },
  rowBorder: { borderBottomWidth: 1, borderBottomColor: p.outlineVariant },
  avatar: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#ECFDF5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { fontFamily: fonts.extrabold, fontSize: 13.5, color: p.primary },
  contactCopy: { flex: 1, gap: 1 },
  contactName: { fontFamily: fonts.bold, fontSize: 13.5, color: p.onSurface },
  contactPhone: {
    fontFamily: fonts.medium,
    fontSize: 11.5,
    color: p.onSurfaceVariant,
    fontVariant: ['tabular-nums'],
  },
  iconBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: p.surfaceContainerLow,
    alignItems: 'center',
    justifyContent: 'center',
  },
  input: {
    minHeight: 44,
    borderRadius: radii.md,
    backgroundColor: p.surfaceContainerLow,
    paddingHorizontal: 12,
    fontFamily: fonts.medium,
    fontSize: 13.5,
    color: p.onSurface,
  },
  tabular: { fontVariant: ['tabular-nums'] },
  okBox: {
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderRadius: radii.md,
    padding: 10,
  },
  okText: { fontFamily: fonts.bold, fontSize: 12.5, color: '#065F46' },
  errBox: {
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: radii.md,
    padding: 9,
  },
  errText: { fontFamily: fonts.semibold, fontSize: 12, color: '#B91C1C' },
  cta: {
    minHeight: 46,
    borderRadius: radii.full,
    backgroundColor: p.primary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  ctaText: { fontFamily: fonts.bold, fontSize: 13.5, color: '#FFFFFF' },
  supportHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  supportImg: { width: 40, height: 40, borderRadius: 11 },
  supportCopy: { flex: 1, gap: 2 },
  tipRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  tipText: { flex: 1, fontFamily: fonts.medium, fontSize: 12.5, lineHeight: 18, color: p.onSurface },
  linkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    backgroundColor: p.surfaceContainerLowest,
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: p.outlineVariant,
    paddingHorizontal: 14,
    paddingVertical: 13,
  },
  linkText: { flex: 1, fontFamily: fonts.bold, fontSize: 13, color: p.onSurface },
  pressed: { opacity: 0.78 },
});
