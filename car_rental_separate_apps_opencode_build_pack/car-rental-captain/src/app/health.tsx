import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import {
  AlertTriangle,
  ArrowLeft,
  BatteryCharging,
  Bell,
  CheckCircle2,
  Crosshair,
  ExternalLink,
  MapPin,
  RefreshCw,
  Satellite,
  Wifi,
} from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  Linking,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api } from '../api/client';
import { SkeletonBlock } from '../components/ui/Skeleton';
import { ASSETS_3D } from '../constants/assets3d';
import { useCaptainI18n } from '../lib/language';
import { colors, fonts, spacing } from '../theme/tokens';

const p = colors.light;

type CheckState = 'ok' | 'warn' | 'fail';

type HealthSnapshot = {
  servicesOn: boolean;
  fgStatus: string;
  fgCanAskAgain: boolean;
  bgStatus: string;
  bgCanAskAgain: boolean;
  notifStatus: string;
  notifCanAskAgain: boolean;
  gpsAccuracyM: number | null;
  apiOk: boolean;
  apiLatencyMs: number | null;
  checkedAt: string;
};

const TIME_FMT = new Intl.DateTimeFormat('en-IN', {
  hour: 'numeric',
  minute: '2-digit',
  second: '2-digit',
  hour12: true,
});

export default function CaptainHealthScreen() {
  const { t } = useCaptainI18n();
  const [snap, setSnap] = useState<HealthSnapshot | null>(null);
  const [checking, setChecking] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const runChecks = useCallback(async (isPull = false) => {
    if (isPull) setRefreshing(true);
    else setChecking(true);

    try {
      const [servicesOn, fg, bg, notif] = await Promise.all([
        Location.hasServicesEnabledAsync().catch(() => false),
        Location.getForegroundPermissionsAsync().catch(() => ({
          status: 'error',
          canAskAgain: false,
        })),
        Location.getBackgroundPermissionsAsync().catch(() => ({
          status: 'error',
          canAskAgain: false,
        })),
        Notifications.getPermissionsAsync().catch(() => ({
          status: 'error',
          canAskAgain: false,
        })),
      ]);

      let gpsAccuracyM: number | null = null;
      if (servicesOn && fg.status === 'granted') {
        const pos = await Location.getLastKnownPositionAsync()
          .then(
            (last) =>
              last ??
              Location.getCurrentPositionAsync({
                accuracy: Location.Accuracy.Balanced,
              }).catch(() => null),
          )
          .catch(() => null);
        if (pos && Number.isFinite(pos.coords.accuracy)) {
          gpsAccuracyM = Math.max(1, Math.round(pos.coords.accuracy ?? 0));
        }
      }

      let apiOk = false;
      let apiLatencyMs: number | null = null;
      const t0 = Date.now();
      try {
        await api('/rider/me');
        apiOk = true;
        apiLatencyMs = Math.max(1, Date.now() - t0);
      } catch {
        apiOk = false;
      }

      if (!mountedRef.current) return;
      setSnap({
        servicesOn,
        fgStatus: fg.status,
        fgCanAskAgain: Boolean(fg.canAskAgain),
        bgStatus: bg.status,
        bgCanAskAgain: Boolean(bg.canAskAgain),
        notifStatus: notif.status,
        notifCanAskAgain: Boolean(notif.canAskAgain),
        gpsAccuracyM,
        apiOk,
        apiLatencyMs,
        checkedAt: TIME_FMT.format(new Date()),
      });
    } finally {
      if (mountedRef.current) {
        setChecking(false);
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    void runChecks(false);
  }, [runChecks]);

  // Auto-recheck immediately when pilot returns from OS Settings.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') void runChecks(false);
    });
    return () => sub.remove();
  }, [runChecks]);

  const handleFixCheck = useCallback(
    async (key: string) => {
      void Haptics.selectionAsync().catch(() => {});
      if (!snap) return;
      try {
        if (key === 'fg') {
          if (snap.fgCanAskAgain) await Location.requestForegroundPermissionsAsync();
          else await Linking.openSettings();
        } else if (key === 'bg') {
          if (snap.bgCanAskAgain && snap.fgStatus === 'granted') {
            await Location.requestBackgroundPermissionsAsync();
          } else {
            await Linking.openSettings();
          }
        } else if (key === 'notif') {
          if (snap.notifCanAskAgain) await Notifications.requestPermissionsAsync();
          else await Linking.openSettings();
        } else if (key === 'services') {
          await Linking.openSettings();
        } else if (key === 'gps' || key === 'api') {
          await runChecks(false);
          return;
        }
      } catch {
        await Linking.openSettings().catch(() => {});
      }
      void runChecks(false);
    },
    [snap, runChecks],
  );

  const checks = useMemo(() => {
    if (!snap) return [];
    const gpsState: CheckState =
      snap.gpsAccuracyM === null
        ? 'warn'
        : snap.gpsAccuracyM <= 60
          ? 'ok'
          : snap.gpsAccuracyM <= 200
            ? 'warn'
            : 'fail';

    return [
      {
        key: 'services',
        title: 'GPS Services',
        sub: snap.servicesOn ? 'Device location switch is ON' : 'Turn ON location in device settings',
        badge: snap.servicesOn ? 'ON' : 'OFF',
        state: (snap.servicesOn ? 'ok' : 'fail') as CheckState,
        Icon: Satellite,
        fixable: !snap.servicesOn,
      },
      {
        key: 'fg',
        title: 'Foreground GPS',
        sub: 'Live pickup routing & hotspots',
        badge: snap.fgStatus === 'granted' ? 'OK' : snap.fgStatus === 'denied' ? 'BLOCKED' : 'CHECK',
        state: (snap.fgStatus === 'granted' ? 'ok' : 'fail') as CheckState,
        Icon: Crosshair,
        fixable: snap.fgStatus !== 'granted',
      },
      {
        key: 'bg',
        title: 'Background Location',
        sub: 'Allow all the time for incoming offers',
        badge: snap.bgStatus === 'granted' ? 'OK' : snap.bgStatus === 'denied' ? 'BLOCKED' : 'CHECK',
        state: (snap.bgStatus === 'granted' ? 'ok' : 'fail') as CheckState,
        Icon: MapPin,
        fixable: snap.bgStatus !== 'granted',
      },
      {
        key: 'notif',
        title: 'Offer Alerts & Sound',
        sub: 'High-priority ride ring & vibration',
        badge:
          snap.notifStatus === 'granted'
            ? 'OK'
            : snap.notifStatus === 'denied'
              ? 'BLOCKED'
              : 'CHECK',
        state: (snap.notifStatus === 'granted' ? 'ok' : 'fail') as CheckState,
        Icon: Bell,
        fixable: snap.notifStatus !== 'granted',
      },
      {
        key: 'gps',
        title: 'GPS Signal Accuracy',
        sub:
          snap.gpsAccuracyM !== null
            ? `Current lock ±${snap.gpsAccuracyM} m`
            : 'Waiting for first location fix',
        badge: snap.gpsAccuracyM !== null ? `±${snap.gpsAccuracyM}m` : 'NO FIX',
        state: gpsState,
        Icon: Crosshair,
        fixable: gpsState !== 'ok',
      },
      {
        key: 'api',
        title: 'Server Connection',
        sub: snap.apiOk
          ? `Connected · ${snap.apiLatencyMs ?? 0} ms response`
          : 'Unreachable — check mobile data / Wi-Fi',
        badge: snap.apiOk ? `${snap.apiLatencyMs ?? 0}ms` : 'OFFLINE',
        state: (snap.apiOk ? 'ok' : 'fail') as CheckState,
        Icon: Wifi,
        fixable: !snap.apiOk,
      },
    ];
  }, [snap]);

  const okCount = checks.filter((c) => c.state === 'ok').length;
  const totalCount = checks.length || 6;
  const progressPct = Math.round((okCount / totalCount) * 100);
  const allGood = checks.length > 0 && okCount === totalCount;

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      {/* Compact Header */}
      <View style={styles.topBar}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back"
          hitSlop={6}
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)/home'))}
          style={({ pressed }) => [styles.backBtn, pressed && styles.pressed]}
        >
          <ArrowLeft color={p.onSurface} size={18} strokeWidth={2.3} />
        </Pressable>
        <View style={styles.topCopy}>
          <Text style={styles.topTitle}>{t('menuHealth')}</Text>
          <Text style={styles.topSub}>
            {snap ? `Checked ${snap.checkedAt}` : 'Running diagnostics…'}
          </Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Re-check device health"
          hitSlop={6}
          disabled={checking}
          onPress={() => {
            void Haptics.selectionAsync().catch(() => {});
            void runChecks(false);
          }}
          style={({ pressed }) => [styles.iconAction, pressed && styles.pressed]}
        >
          {checking ? (
            <ActivityIndicator color={p.primary} size="small" />
          ) : (
            <RefreshCw color={p.primary} size={16} strokeWidth={2.4} />
          )}
        </Pressable>
      </View>

      <ScrollView
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void runChecks(true)}
            tintColor={p.primary}
            colors={[p.primary]}
          />
        }
      >
        {!snap && checking ? (
          <View style={styles.skeletonWrap}>
            <SkeletonBlock width="100%" height={98} borderRadius={16} />
            <View style={styles.grid}>
              {[0, 1, 2, 3, 4, 5].map((i) => (
                <View key={i} style={styles.skelTile}>
                  <SkeletonBlock width={32} height={32} borderRadius={9} />
                  <SkeletonBlock width="70%" height={12} borderRadius={5} />
                  <SkeletonBlock width="52%" height={10} borderRadius={4} />
                </View>
              ))}
            </View>
          </View>
        ) : (
          <Animated.View entering={FadeIn.duration(160)} style={styles.bodyGap}>
            {/* Sleek 3D Diagnostic Hero Card */}
            <View style={styles.heroCard}>
              <View style={styles.heroTop}>
                <View style={styles.heroArtWrap}>
                  <Image
                    source={allGood ? ASSETS_3D.mascot.shieldOk : ASSETS_3D.utility.garageWrench}
                    style={styles.heroArt}
                    contentFit="cover"
                    cachePolicy="memory-disk"
                  />
                </View>
                <View style={styles.heroCopy}>
                  <View style={styles.heroBadgeRow}>
                    <View style={[styles.liveDot, allGood ? styles.dotOk : styles.dotWarn]} />
                    <Text style={styles.heroEyebrow}>
                      {allGood ? 'ALL SYSTEMS READY' : 'ACTION NEEDED'}
                    </Text>
                  </View>
                  <Text style={styles.heroTitle}>
                    {allGood ? 'Ready to Drive' : `${okCount}/${totalCount} Checks Passing`}
                  </Text>
                  <Text style={styles.heroSub}>
                    {allGood
                      ? 'GPS, alerts & server connection healthy'
                      : 'Tap any amber or red tile below to fix'}
                  </Text>
                </View>
                <View style={styles.scoreRing}>
                  <Text style={styles.scoreNum}>{okCount}/{totalCount}</Text>
                  <Text style={styles.scoreLabel}>{progressPct}%</Text>
                </View>
              </View>
              <View style={styles.progressTrack}>
                <View
                  style={[
                    styles.progressFill,
                    { width: `${progressPct}%` },
                    allGood ? styles.fillOk : styles.fillWarn,
                  ]}
                />
              </View>
            </View>

            {/* 2×3 Modern Diagnostic Grid */}
            <View style={styles.grid}>
              {checks.map((item) => {
                const isOk = item.state === 'ok';
                const isWarn = item.state === 'warn';
                return (
                  <Pressable
                    key={item.key}
                    accessibilityRole="button"
                    disabled={!item.fixable}
                    onPress={() => void handleFixCheck(item.key)}
                    style={({ pressed }) => [
                      styles.tile,
                      !isOk && (isWarn ? styles.tileWarn : styles.tileFail),
                      pressed && item.fixable && styles.pressed,
                    ]}
                  >
                    <View style={styles.tileHead}>
                      <View
                        style={[
                          styles.iconBox,
                          isOk ? styles.iconOk : isWarn ? styles.iconWarn : styles.iconFail,
                        ]}
                      >
                        <item.Icon
                          color={isOk ? p.primary : isWarn ? '#B45309' : '#B91C1C'}
                          size={16}
                          strokeWidth={2.2}
                        />
                      </View>
                      {item.fixable ? (
                        <View style={styles.fixPill}>
                          <Text style={styles.fixText}>Fix →</Text>
                        </View>
                      ) : (
                        <View style={styles.okPill}>
                          <Text style={styles.okText}>{item.badge}</Text>
                        </View>
                      )}
                    </View>
                    <Text style={styles.tileTitle} numberOfLines={1}>
                      {item.title}
                    </Text>
                    <Text style={styles.tileSub} numberOfLines={2}>
                      {item.sub}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            {/* Platform-Specific Battery / Background Hint */}
            <View style={styles.infoCard}>
              <View style={[styles.iconBox, styles.iconWarn]}>
                <BatteryCharging color="#B45309" size={16} strokeWidth={2.2} />
              </View>
              <Text style={styles.hint}>
                {Platform.OS === 'ios' ? (
                  <>
                    Keep <Text style={styles.hintStrong}>Background App Refresh</Text> enabled for Kwiqdo Captain in iOS Settings so offers arrive reliably.
                  </>
                ) : (
                  <>
                    Set battery usage to <Text style={styles.hintStrong}>Unrestricted</Text> in Android Settings to avoid OEM kills (Xiaomi, OPPO, Vivo, OnePlus, Samsung).
                  </>
                )}
              </Text>
            </View>

            {/* Compact Action Row */}
            <View style={styles.actions}>
              <Pressable
                accessibilityRole="button"
                disabled={checking}
                onPress={() => {
                  void Haptics.selectionAsync().catch(() => {});
                  void runChecks(false);
                }}
                style={({ pressed }) => [styles.secondaryCta, pressed && styles.pressed]}
              >
                <RefreshCw color={p.primary} size={15} strokeWidth={2.4} />
                <Text style={styles.secondaryCtaText}>Re-check</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
                  void Linking.openSettings();
                }}
                style={({ pressed }) => [styles.primaryCta, pressed && styles.pressed]}
              >
                <ExternalLink color="#FFFFFF" size={15} strokeWidth={2.4} />
                <Text style={styles.primaryCtaText}>App Settings</Text>
              </Pressable>
            </View>
          </Animated.View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: p.background },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: spacing.pageMargin,
    paddingTop: 4,
    paddingBottom: 8,
    width: '100%',
    maxWidth: 720,
    alignSelf: 'center',
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#EDF2EE',
  },
  backBtn: {
    width: 34,
    height: 34,
    borderRadius: 9,
    backgroundColor: '#F4F7F5',
    borderWidth: 1,
    borderColor: '#E2E9E4',
    alignItems: 'center',
    justifyContent: 'center',
  },
  topCopy: { flex: 1 },
  topTitle: { color: p.onSurface, fontFamily: fonts.extrabold, fontSize: 16 },
  topSub: {
    color: p.onSurfaceVariant,
    fontFamily: fonts.medium,
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  iconAction: {
    width: 34,
    height: 34,
    borderRadius: 9,
    backgroundColor: '#EBF5F0',
    borderWidth: 1,
    borderColor: '#BFE0CE',
    alignItems: 'center',
    justifyContent: 'center',
  },
  scroll: {
    width: '100%',
    maxWidth: 720,
    alignSelf: 'center',
    padding: spacing.pageMargin,
    paddingBottom: 24,
  },
  skeletonWrap: { gap: 10 },
  bodyGap: { gap: 10 },
  heroCard: {
    backgroundColor: '#04281D',
    borderRadius: 16,
    padding: 14,
    gap: 12,
  },
  heroTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
  },
  heroArtWrap: {
    width: 48,
    height: 48,
    borderRadius: 13,
    overflow: 'hidden',
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderWidth: 1,
    borderColor: 'rgba(167,243,208,0.22)',
  },
  heroArt: { width: '100%', height: '100%' },
  heroCopy: { flex: 1, gap: 2 },
  heroBadgeRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  liveDot: { width: 6, height: 6, borderRadius: 3 },
  dotOk: { backgroundColor: '#34D399' },
  dotWarn: { backgroundColor: '#FBBF24' },
  heroEyebrow: {
    fontFamily: fonts.extrabold,
    fontSize: 9.5,
    color: '#A7F3D0',
    letterSpacing: 0.7,
  },
  heroTitle: { fontFamily: fonts.extrabold, fontSize: 16, color: '#FFFFFF' },
  heroSub: { fontFamily: fonts.medium, fontSize: 11, color: 'rgba(255,255,255,0.72)' },
  scoreRing: {
    width: 50,
    height: 50,
    borderRadius: 25,
    borderWidth: 2,
    borderColor: 'rgba(52,211,153,0.55)',
    backgroundColor: 'rgba(255,255,255,0.06)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  scoreNum: {
    fontFamily: fonts.extrabold,
    fontSize: 12.5,
    color: '#FFFFFF',
    fontVariant: ['tabular-nums'],
  },
  scoreLabel: {
    fontFamily: fonts.semibold,
    fontSize: 9.5,
    color: '#A7F3D0',
    fontVariant: ['tabular-nums'],
  },
  progressTrack: {
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.14)',
    overflow: 'hidden',
  },
  progressFill: { height: 4, borderRadius: 2 },
  fillOk: { backgroundColor: '#34D399' },
  fillWarn: { backgroundColor: '#FBBF24' },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    rowGap: 8,
  },
  skelTile: {
    width: '48.8%',
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E9E4',
    padding: 11,
    gap: 7,
  },
  tile: {
    width: '48.8%',
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E9E4',
    padding: 11,
    gap: 5,
  },
  tileWarn: { borderColor: '#FDE68A', backgroundColor: '#FFFDF5' },
  tileFail: { borderColor: '#FECACA', backgroundColor: '#FEF9F9' },
  tileHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 2,
  },
  tileTitle: { fontFamily: fonts.bold, fontSize: 12.5, color: p.onSurface },
  tileSub: { fontFamily: fonts.medium, fontSize: 10.5, color: p.onSurfaceVariant, lineHeight: 14 },
  iconBox: {
    width: 34,
    height: 34,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconOk: { backgroundColor: '#EBF5F0' },
  iconWarn: { backgroundColor: '#FFFBEB' },
  iconFail: { backgroundColor: '#FEF2F2' },
  rowCopy: { flex: 1, gap: 1 },
  rowTitle: { fontFamily: fonts.bold, fontSize: 13, color: p.onSurface },
  rowSub: { fontFamily: fonts.medium, fontSize: 11, color: p.onSurfaceVariant },
  okPill: {
    backgroundColor: '#EBF5F0',
    paddingHorizontal: 8,
    height: 24,
    borderRadius: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  okText: {
    fontFamily: fonts.extrabold,
    fontSize: 10,
    color: p.primary,
    fontVariant: ['tabular-nums'],
  },
  fixPill: {
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    paddingHorizontal: 9,
    height: 26,
    borderRadius: 7,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fixText: { fontFamily: fonts.extrabold, fontSize: 10.5, color: '#B91C1C' },
  infoCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E9E4',
    padding: 11,
  },
  hint: {
    flex: 1,
    fontFamily: fonts.medium,
    fontSize: 11.5,
    color: p.onSurfaceVariant,
    lineHeight: 16,
  },
  hintStrong: { fontFamily: fonts.bold, color: p.onSurface },
  actions: { flexDirection: 'row', gap: 8 },
  secondaryCta: {
    flex: 1,
    height: 42,
    borderRadius: 10,
    backgroundColor: '#EBF5F0',
    borderWidth: 1,
    borderColor: '#BFE0CE',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  secondaryCtaText: { fontFamily: fonts.bold, fontSize: 13, color: p.primary },
  primaryCta: {
    flex: 1.4,
    height: 42,
    borderRadius: 10,
    backgroundColor: p.primary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  primaryCtaText: { fontFamily: fonts.extrabold, fontSize: 13, color: '#FFFFFF' },
  pressed: { opacity: 0.82, transform: [{ scale: 0.98 }] },
});
