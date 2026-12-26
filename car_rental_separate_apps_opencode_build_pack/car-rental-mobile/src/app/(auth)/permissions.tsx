import * as Haptics from 'expo-haptics';
import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import { Bell, MapPin } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ScreenHeader } from '../../components/ScreenHeader';
import { colors, elevation, fonts, radii, spacing } from '../../theme/tokens';
import { useI18n } from '../../lib/i18n';

const p = colors.light;

export default function PermissionsPrimerScreen() {
  const { t } = useI18n();
  const [locStatus, setLocStatus] = useState<string>('Pending');
  const [notifStatus, setNotifStatus] = useState<string>('Pending');

  const requestAll = async () => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
    const loc = await Location.requestForegroundPermissionsAsync();
    setLocStatus(loc.status);
    const notif = await Notifications.requestPermissionsAsync();
    setNotifStatus(notif.status);
    router.replace('/(tabs)/home');
  };

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      <ScreenHeader
        title={t('quickPermissions')}
        subtitle="Better pickups & live arrival alerts"
        onBack={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)/home'))}
      />

      <View style={styles.content}>
        <View style={styles.heroCard}>
          <Text style={styles.heroTitle}>Enable smart ride alerts</Text>
          <Text style={styles.heroSub}>
            Two quick permissions keep your pickup accurate and pilot updates on time.
          </Text>
        </View>

        <View style={styles.card}>
          <View style={styles.iconWrap}>
            <MapPin color={p.primary} size={18} strokeWidth={2.3} />
          </View>
          <View style={styles.copy}>
            <Text style={styles.cardTitle}>Location access</Text>
            <Text style={styles.cardBody}>
              Find accurate pickup points and nearby pilots faster.
            </Text>
            <Text style={styles.status}>{locStatus.toUpperCase()}</Text>
          </View>
        </View>

        <View style={styles.card}>
          <View style={styles.iconWrap}>
            <Bell color={p.primary} size={18} strokeWidth={2.3} />
          </View>
          <View style={styles.copy}>
            <Text style={styles.cardTitle}>Lock-screen ride alerts</Text>
            <Text style={styles.cardBody}>
              Know instantly when your pilot is assigned and arrives.
            </Text>
            <Text style={styles.status}>{notifStatus.toUpperCase()}</Text>
          </View>
        </View>
      </View>

      <View style={styles.actions}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Continue and grant permissions"
          onPress={() => void requestAll()}
          style={({ pressed }) => [styles.cta, pressed && styles.pressed]}
        >
          <Text style={styles.ctaText}>Allow &amp; continue</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Skip permissions for now"
          onPress={() => router.replace('/(tabs)/home')}
          style={styles.skipBtn}
        >
          <Text style={styles.skipText}>Skip for now</Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: p.background, justifyContent: 'space-between' },
  content: { paddingHorizontal: spacing.pageMargin, gap: 12, flex: 1, paddingTop: 6 },
  heroCard: {
    backgroundColor: '#051610',
    borderRadius: radii.xl,
    padding: 16,
    gap: 4,
    ...elevation.floating,
  },
  heroTitle: { fontFamily: fonts.extrabold, fontSize: 18, color: '#FFFFFF' },
  heroSub: { fontFamily: fonts.medium, fontSize: 12.5, color: '#A7F3D0', lineHeight: 18 },
  card: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    backgroundColor: p.surfaceContainerLowest,
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: p.outlineVariant,
    padding: 14,
  },
  iconWrap: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: '#ECFDF5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  copy: { flex: 1, gap: 3 },
  cardTitle: { fontFamily: fonts.extrabold, fontSize: 14.5, color: p.onSurface },
  cardBody: { fontFamily: fonts.regular, fontSize: 12.5, color: p.onSurfaceVariant, lineHeight: 18 },
  status: {
    fontFamily: fonts.bold,
    fontSize: 10,
    letterSpacing: 0.7,
    color: p.primary,
    marginTop: 2,
  },
  actions: { paddingHorizontal: spacing.pageMargin, gap: 6, paddingBottom: 12 },
  cta: {
    minHeight: 50,
    borderRadius: radii.full,
    backgroundColor: p.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ctaText: { fontFamily: fonts.extrabold, fontSize: 15, color: p.onPrimary },
  skipBtn: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  skipText: { fontFamily: fonts.bold, fontSize: 13.5, color: p.onSurfaceVariant },
  pressed: { opacity: 0.8 },
});
