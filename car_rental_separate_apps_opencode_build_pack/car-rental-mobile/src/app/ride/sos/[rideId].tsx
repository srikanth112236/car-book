import { useMutation } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import * as Location from 'expo-location';
import { router, useLocalSearchParams } from 'expo-router';
import { useRef, useState } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api, newIdempotencyKey } from '../../../api/client';
import { MascotStage } from '../../../components/ui/MascotStage';
import { ASSETS_3D } from '../../../constants/assets3d';
import { colors, fonts, radii, spacing } from '../../../theme/tokens';
import { useI18n } from '../../../lib/i18n';

type SosResponse = {
  eventId?: string;
  message?: string;
  status?: string;
};

export default function RideSosScreen() {
  const { t } = useI18n();
  const { rideId } = useLocalSearchParams<{ rideId: string }>();
  const [statusMsg, setStatusMsg] = useState<{ tone: 'ok' | 'error'; text: string } | null>(
    null,
  );
  const sosIdempRef = useRef<{ rideId: string; key: string } | null>(null);

  const sosMutation = useMutation({
    mutationFn: async () => {
      const permission = await Location.requestForegroundPermissionsAsync().catch(() => null);
      let pos: Location.LocationObject | null = null;
      if (permission?.status === 'granted') {
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          pos = await Promise.race([
            Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }),
            new Promise<null>((resolve) => {
              timer = setTimeout(() => resolve(null), 3_000);
            }),
          ]);
        } catch {
          pos = null;
        } finally {
          if (timer) clearTimeout(timer);
        }
        if (!pos) {
          pos = await Location.getLastKnownPositionAsync().catch(() => null);
        }
      }
      const id = String(rideId ?? '');
      if (!sosIdempRef.current || sosIdempRef.current.rideId !== id) {
        sosIdempRef.current = { rideId: id, key: newIdempotencyKey() };
      }
      return api<SosResponse>(`/portal/rides/${rideId}/sos`, {
        method: 'POST',
        idempotencyKey: sosIdempRef.current.key,
        body: {
          ...(pos
            ? {
                lat: pos.coords.latitude,
                lng: pos.coords.longitude,
                accuracyM: pos.coords.accuracy,
                capturedAt: new Date().toISOString(),
              }
            : {}),
        },
      });
    },
    onSuccess: (res) => {
      sosIdempRef.current = null;
      setStatusMsg({
        tone: 'ok',
        text: `${res?.message || 'SOS alert sent to Kwiqdo safety team.'}${
          res?.eventId ? ` Alert ID: ${res.eventId}.` : ''
        }`,
      });
    },
    onError: (err: Error) => {
      setStatusMsg({
        tone: 'error',
        text: err.message || 'SOS could not be sent. Call 112 immediately if you are in danger.',
      });
    },
  });

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.content}>
        <View style={styles.heroIconWrap}>
          <MascotStage
            source={ASSETS_3D.utility.sos ?? ASSETS_3D.services.pinMap}
            preset="pulse"
            size={72}
            accessibilityLabel="Safety SOS beacon"
            onPress={() =>
              setStatusMsg({
                tone: 'ok',
                text: 'Tap "Send SOS Alert" below or dial 112 immediately.',
              })
            }
          />
        </View>
        <Text style={styles.title}>{t('emergencySos')}</Text>
        <Text style={styles.body}>
          Use this if you feel unsafe during your ride. Kwiqdo logs your live GPS location and alerts the safety desk immediately.
        </Text>
        {statusMsg ? (
          <Text
            accessibilityLiveRegion="polite"
            style={[styles.status, statusMsg.tone === 'error' && styles.statusError]}
          >
            {statusMsg.text}
          </Text>
        ) : null}
      </View>

      <View style={styles.actions}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Trigger Kwiqdo SOS alert"
          disabled={sosMutation.isPending}
          onPress={() => {
            void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(
              () => undefined,
            );
            sosMutation.mutate();
          }}
          style={styles.sosBtn}
        >
          <Text style={styles.sosText}>
            {sosMutation.isPending ? 'Sending SOS...' : 'Send SOS Alert'}
          </Text>
        </Pressable>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Call emergency helpline 112"
          onPress={() => void Linking.openURL('tel:112')}
          style={styles.dialBtn}
        >
          <Text style={styles.dialText}>Call 112 (Emergency)</Text>
        </Pressable>

        <Pressable
          accessibilityRole="button"
          onPress={() => router.back()}
          style={styles.cancelBtn}
        >
          <Text style={styles.cancelText}>Close</Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}

const p = colors.light;
const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: p.background, padding: spacing.pageMargin, justifyContent: 'space-between' },
  content: { marginTop: spacing.section, gap: spacing.md },
  heroIconWrap: { alignItems: 'flex-start', marginBottom: spacing.xs },
  title: { fontFamily: fonts.extrabold, fontSize: 28, color: p.error },
  body: { fontFamily: fonts.regular, fontSize: 14.5, color: p.onSurface, lineHeight: 21 },
  status: { fontFamily: fonts.bold, fontSize: 13.5, color: p.primary, marginTop: spacing.sm, lineHeight: 20 },
  statusError: { color: p.error },
  actions: { gap: spacing.sm, marginBottom: spacing.md },
  sosBtn: { minHeight: 54, borderRadius: radii.full, backgroundColor: p.error, alignItems: 'center', justifyContent: 'center' },
  sosText: { fontFamily: fonts.extrabold, fontSize: 15.5, color: p.onError },
  dialBtn: { minHeight: 50, borderRadius: radii.full, backgroundColor: p.errorContainer, alignItems: 'center', justifyContent: 'center' },
  dialText: { fontFamily: fonts.bold, fontSize: 14.5, color: p.onErrorContainer },
  cancelBtn: { minHeight: 46, alignItems: 'center', justifyContent: 'center' },
  cancelText: { fontFamily: fonts.bold, fontSize: 14, color: p.onSurfaceVariant },
});
