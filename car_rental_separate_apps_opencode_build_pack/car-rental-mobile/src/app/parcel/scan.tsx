import { router } from 'expo-router';
import {
  ArrowLeft,
  Image as ImageIcon,
  MoreHorizontal,
  ScanLine,
  Zap,
  ZapOff,
} from 'lucide-react-native';
import { useEffect, useState } from 'react';
import {
  Animated,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useI18n } from '../../lib/i18n';
import {
  PARCEL_COLORS,
  PARCEL_RADIUS,
  PARCEL_SHADOWS,
} from '../../components/parcel/parcelTheme';

export default function ParcelBoxScanScreen() {
  const { t } = useI18n();
  const [flashOn, setFlashOn] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [manualId, setManualId] = useState('');
  const [statusNote, setStatusNote] = useState(
    'Place the QR code inside the frame to scan automatically.',
  );

  const [scanLineAnim] = useState(() => new Animated.Value(0));

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(scanLineAnim, {
          toValue: 1,
          duration: 1900,
          useNativeDriver: true,
        }),
        Animated.timing(scanLineAnim, {
          toValue: 0,
          duration: 1900,
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [scanLineAnim]);

  const translateY = scanLineAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [24, 290],
  });

  const handleManualSubmit = () => {
    const clean = manualId.trim();
    if (!clean) return;
    setManualOpen(false);
    router.replace(`/parcel/${encodeURIComponent(clean)}` as const);
  };

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      {/* Header */}
      <View style={styles.header}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Go back"
          onPress={() => router.back()}
          style={styles.iconBtn}
        >
          <ArrowLeft color={PARCEL_COLORS.textPrimary} size={22} strokeWidth={2.2} />
        </Pressable>
        <Text style={styles.headerTitle}>{t('boxScan')}</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Enter tracking ID manually"
          onPress={() => setManualOpen(true)}
          style={styles.iconBtn}
        >
          <MoreHorizontal color={PARCEL_COLORS.textPrimary} size={20} strokeWidth={2.2} />
        </Pressable>
      </View>

      {/* Camera Viewfinder */}
      <View style={styles.center}>
        <View style={styles.frameOuter}>
          <View style={[styles.corner, styles.cTL]} />
          <View style={[styles.corner, styles.cTR]} />
          <View style={[styles.corner, styles.cBL]} />
          <View style={[styles.corner, styles.cBR]} />

          <View style={styles.viewfinder}>
            <View style={styles.qrPreviewCard}>
              <ScanLine color={PARCEL_COLORS.obsidian} size={74} strokeWidth={1.6} />
              <Text style={styles.previewLabel}>Camera QR Scanner</Text>
              <Text style={styles.previewHint}>
                Tap Scan below to enter a tracking ID or open gallery
              </Text>
            </View>

            <Animated.View
              style={[
                styles.scanLine,
                { transform: [{ translateY }] },
              ]}
            />
          </View>
        </View>

        <Text style={styles.helper}>{statusNote}</Text>
      </View>

      {/* Bottom Controls with Organic Corner Scan FAB */}
      <View style={styles.bottomBar}>
        <View style={styles.leftTools}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Pick QR image from gallery"
            onPress={() =>
              setStatusNote('Gallery QR upload ready — enter tracking ID manually for now.')
            }
            style={({ pressed }) => [styles.toolCircle, pressed && styles.pressed]}
          >
            <ImageIcon color={PARCEL_COLORS.textPrimary} size={20} strokeWidth={2.1} />
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Toggle flashlight"
            onPress={() => setFlashOn((v) => !v)}
            style={({ pressed }) => [
              styles.toolCircle,
              flashOn && styles.toolCircleActive,
              pressed && styles.pressed,
            ]}
          >
            {flashOn ? (
              <Zap color={PARCEL_COLORS.accent} size={20} strokeWidth={2.2} />
            ) : (
              <ZapOff color={PARCEL_COLORS.textPrimary} size={20} strokeWidth={2.1} />
            )}
          </Pressable>
        </View>

        <View style={styles.cornerFabWrap}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Scan QR code"
            onPress={() => setManualOpen(true)}
            style={({ pressed }) => [styles.cornerFab, pressed && styles.pressed]}
          >
            <ScanLine color={PARCEL_COLORS.obsidian} size={24} strokeWidth={2.3} />
          </Pressable>
        </View>
      </View>

      {/* Manual Tracking ID Fallback Modal */}
      <Modal
        visible={manualOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setManualOpen(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Enter Parcel ID</Text>
            <Text style={styles.modalSub}>
              Type the tracking code printed on the parcel label.
            </Text>
            <TextInput
              style={styles.modalInput}
              placeholder="e.g. JOB_70D20800B"
              placeholderTextColor={PARCEL_COLORS.textTertiary}
              value={manualId}
              onChangeText={setManualId}
              autoCapitalize="characters"
              autoFocus
            />
            <View style={styles.modalActions}>
              <Pressable
                onPress={() => setManualOpen(false)}
                style={styles.modalCancel}
              >
                <Text style={styles.modalCancelText}>Cancel</Text>
              </Pressable>
              <Pressable
                disabled={!manualId.trim()}
                onPress={handleManualSubmit}
                style={[styles.modalGo, !manualId.trim() && { opacity: 0.45 }]}
              >
                <Text style={styles.modalGoText}>Track</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: PARCEL_COLORS.white,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  iconBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    color: PARCEL_COLORS.textPrimary,
    fontSize: 16.5,
    fontWeight: '800',
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
    gap: 20,
  },
  frameOuter: {
    width: '100%',
    maxWidth: 310,
    height: 340,
    padding: 12,
    position: 'relative',
  },
  corner: {
    position: 'absolute',
    width: 34,
    height: 34,
    borderColor: PARCEL_COLORS.obsidian,
    borderWidth: 2.5,
  },
  cTL: { top: 0, left: 0, borderRightWidth: 0, borderBottomWidth: 0, borderTopLeftRadius: 24 },
  cTR: { top: 0, right: 0, borderLeftWidth: 0, borderBottomWidth: 0, borderTopRightRadius: 24 },
  cBL: { bottom: 0, left: 0, borderRightWidth: 0, borderTopWidth: 0, borderBottomLeftRadius: 24 },
  cBR: { bottom: 0, right: 0, borderLeftWidth: 0, borderTopWidth: 0, borderBottomRightRadius: 24 },
  viewfinder: {
    flex: 1,
    borderRadius: PARCEL_RADIUS.xl,
    backgroundColor: PARCEL_COLORS.surfaceMuted,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
  },
  qrPreviewCard: {
    alignItems: 'center',
    gap: 10,
  },
  previewLabel: {
    color: PARCEL_COLORS.textPrimary,
    fontSize: 15,
    fontWeight: '800',
  },
  previewHint: {
    color: PARCEL_COLORS.textSecondary,
    fontSize: 12,
    textAlign: 'center',
    maxWidth: 200,
    lineHeight: 17,
  },
  scanLine: {
    position: 'absolute',
    top: 0,
    left: 16,
    right: 16,
    height: 2.5,
    borderRadius: 2,
    backgroundColor: PARCEL_COLORS.accent,
    shadowColor: PARCEL_COLORS.accent,
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.9,
    shadowRadius: 8,
  },
  helper: {
    color: PARCEL_COLORS.textSecondary,
    fontSize: 13.5,
    lineHeight: 19,
    textAlign: 'center',
    maxWidth: 260,
  },
  bottomBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingLeft: 24,
    paddingBottom: 12,
    paddingTop: 6,
  },
  leftTools: {
    flexDirection: 'row',
    gap: 14,
  },
  toolCircle: {
    width: 50,
    height: 50,
    borderRadius: 25,
    backgroundColor: PARCEL_COLORS.white,
    borderWidth: 1,
    borderColor: PARCEL_COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
    ...PARCEL_SHADOWS.card,
  },
  toolCircleActive: {
    borderColor: PARCEL_COLORS.accent,
    backgroundColor: PARCEL_COLORS.accentSoft,
  },
  cornerFabWrap: {
    backgroundColor: PARCEL_COLORS.obsidian,
    paddingVertical: 10,
    paddingLeft: 10,
    paddingRight: 20,
    borderTopLeftRadius: 44,
    borderBottomLeftRadius: 44,
  },
  cornerFab: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: PARCEL_COLORS.white,
    alignItems: 'center',
    justifyContent: 'center',
    ...PARCEL_SHADOWS.floating,
  },
  pressed: {
    opacity: 0.88,
    transform: [{ scale: 0.96 }],
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(13,12,11,0.55)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  modalCard: {
    width: '100%',
    maxWidth: 340,
    backgroundColor: PARCEL_COLORS.white,
    borderRadius: PARCEL_RADIUS.xl,
    padding: 20,
    gap: 12,
    ...PARCEL_SHADOWS.floating,
  },
  modalTitle: {
    color: PARCEL_COLORS.textPrimary,
    fontSize: 18,
    fontWeight: '800',
  },
  modalSub: {
    color: PARCEL_COLORS.textSecondary,
    fontSize: 13,
  },
  modalInput: {
    backgroundColor: PARCEL_COLORS.surface,
    borderRadius: PARCEL_RADIUS.md,
    paddingHorizontal: 14,
    height: 48,
    color: PARCEL_COLORS.textPrimary,
    fontSize: 14.5,
    fontWeight: '700',
    borderWidth: 1,
    borderColor: PARCEL_COLORS.border,
  },
  modalActions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 4,
  },
  modalCancel: {
    flex: 1,
    height: 46,
    borderRadius: PARCEL_RADIUS.pill,
    backgroundColor: PARCEL_COLORS.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalCancelText: {
    color: PARCEL_COLORS.textPrimary,
    fontSize: 14,
    fontWeight: '700',
  },
  modalGo: {
    flex: 1,
    height: 46,
    borderRadius: PARCEL_RADIUS.pill,
    backgroundColor: PARCEL_COLORS.obsidian,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalGoText: {
    color: PARCEL_COLORS.white,
    fontSize: 14,
    fontWeight: '800',
  },
});
