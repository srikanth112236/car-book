import { router } from 'expo-router';
import {
  ArrowUpRight,
  Bell,
  Check,
  MapPin,
  Navigation,
  Share2,
  X,
} from 'lucide-react-native';
import { useEffect, useRef } from 'react';
import {
  ActivityIndicator,
  Animated,
  Image,
  Linking,
  Modal,
  Pressable,
  StatusBar,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Svg, { Circle } from 'react-native-svg';
import { colors, fonts, radii } from '../../theme/tokens';

const KWIQDO_ICON = require('../../../assets/icon.png');

const p = colors.light;
const MAX_COUNTER = 9999;

const OBSIDIAN = '#062318';
const TILE_BG = '#0A1F17';
const EMERALD_SIGNAL = '#10B981';

type Props = {
  visible: boolean;
  onClose: () => void;
  label: string;
  areaName: string;
  displayCount: number;
  voterRank: number | null;
  hasVoted: boolean;
  voting: boolean;
  reqError: string | null;
  nearbyCount: number;
  onVote: () => void;
  onShare: () => void;
  onOpenNearby: () => void;
};

/**
 * Single-screen 50/50 Coming Soon modal crafted for Kwiqdo:
 * Top half: Obsidian signal canvas with subtle concentric radar rings & left-aligned editorial type.
 * Bottom half: Pure white tactile deck with split-flap 4-digit odometer (0000..9999) + Vote / Share.
 */
export function LaunchSoonModal({
  visible,
  onClose,
  label,
  areaName,
  displayCount,
  voterRank,
  hasVoted,
  voting,
  reqError,
  nearbyCount,
  onVote,
  onShare,
  onOpenNearby,
}: Props) {
  const clamped = Math.max(0, Math.min(MAX_COUNTER, Math.floor(displayCount)));
  const digits = String(clamped).padStart(4, '0').split('');
  const prevCountRef = useRef(clamped);
  const pulseAnims = useRef(digits.map(() => new Animated.Value(1))).current;

  useEffect(() => {
    const prevDigits = String(prevCountRef.current).padStart(4, '0').split('');
    digits.forEach((d, idx) => {
      if (d !== prevDigits[idx]) {
        pulseAnims[idx].setValue(0.84);
        Animated.spring(pulseAnims[idx], {
          toValue: 1,
          friction: 5,
          tension: 210,
          useNativeDriver: true,
        }).start();
      }
    });
    prevCountRef.current = clamped;
  }, [clamped, digits, pulseAnims]);

  const openSocial = (url: string) => {
    void Linking.openURL(url).catch(() => undefined);
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="fullScreen"
      onRequestClose={onClose}
    >
      <View style={styles.root}>
        <StatusBar barStyle="light-content" />

        {/* TOP 50%: Obsidian Signal Canvas */}
        <SafeAreaView style={styles.topSafe} edges={['top']}>
          <View style={styles.topHalf}>
            {/* Geometric radar rings with real Kwiqdo app icon centered */}
            <View pointerEvents="none" style={styles.radarWrap}>
              <Svg width={280} height={280} viewBox="0 0 280 280">
                <Circle
                  cx="140"
                  cy="140"
                  r="58"
                  stroke="rgba(16, 185, 129, 0.30)"
                  strokeWidth="1.2"
                  fill="none"
                />
                <Circle
                  cx="140"
                  cy="140"
                  r="92"
                  stroke="rgba(16, 185, 129, 0.18)"
                  strokeWidth="1"
                  strokeDasharray="4 6"
                  fill="none"
                />
                <Circle
                  cx="140"
                  cy="140"
                  r="128"
                  stroke="rgba(16, 185, 129, 0.10)"
                  strokeWidth="1"
                  fill="none"
                />
              </Svg>
              <View style={styles.logoTile}>
                <Image
                  source={KWIQDO_ICON}
                  style={styles.logoImg}
                  resizeMode="cover"
                  accessibilityLabel="Kwiqdo logo"
                />
              </View>
            </View>

            {/* Minimal Top Bar */}
            <View style={styles.headerRow}>
              <View style={styles.pinTag}>
                <MapPin color={EMERALD_SIGNAL} size={13} strokeWidth={2.4} />
                <Text style={styles.pinTagText} numberOfLines={1}>
                  {label}
                </Text>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close coming soon screen"
                hitSlop={8}
                onPress={onClose}
                style={({ pressed }) => [styles.closeBtn, pressed && styles.pressed]}
              >
                <X color="#F1F5F3" size={18} strokeWidth={2.2} />
              </Pressable>
            </View>

            {/* Left-Aligned Editorial Headline */}
            <View style={styles.heroCopy}>
              <Text style={styles.eyebrow}>OUTSIDE LIVE COVERAGE</Text>
              <Text style={styles.headline}>
                We&apos;re heading to{'\n'}
                <Text style={styles.headlineAccent}>{areaName}</Text> next.
              </Text>
              <Text style={styles.lead}>
                Bookings aren&apos;t open here yet — explore the app anytime and we&apos;ll keep you updated.
              </Text>
            </View>
          </View>
        </SafeAreaView>

        {/* BOTTOM 50%: Pure White Split-Flap Action Deck */}
        <SafeAreaView style={styles.bottomSafe} edges={['bottom']}>
          <View style={styles.bottomHalf}>
            <View style={styles.deckHead}>
              <Text style={styles.deckTitle}>Demand counter</Text>
              <Text style={styles.deckSub}>
                {hasVoted
                  ? `You're #${voterRank ?? clamped} on the early-launch list.`
                  : 'Add your vote to open this PIN sooner.'}
              </Text>
            </View>

            {/* Split-Flap 4-Digit Odometer (0000..9999) */}
            <View
              style={styles.odometerRow}
              accessibilityLabel={`${clamped} votes out of ${MAX_COUNTER}`}
            >
              {digits.map((digit, idx) => (
                <Animated.View
                  key={`flap-${idx}`}
                  style={[
                    styles.flapTile,
                    hasVoted && styles.flapTileVoted,
                    { transform: [{ scale: pulseAnims[idx] }] },
                  ]}
                >
                  <Text style={styles.flapDigit}>{digit}</Text>
                  <View pointerEvents="none" style={styles.flapSplit} />
                </Animated.View>
              ))}
            </View>

            <View style={styles.meterMeta}>
              <Text style={styles.meterLeft}>LIVE PIN VOTES</Text>
              <Text style={styles.meterRight}>MAX {MAX_COUNTER}</Text>
            </View>

            {reqError ? <Text style={styles.errText}>{reqError}</Text> : null}

            {/* Primary CTA Row */}
            <View style={styles.actions}>
                {hasVoted ? (
                <View style={styles.votedActionRow}>
                  <View style={styles.confirmedPill}>
                    <Check color="#065F46" size={16} strokeWidth={2.8} />
                    <Text style={styles.confirmedText}>Voted · #{voterRank ?? clamped}</Text>
                  </View>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Share to unlock faster"
                    onPress={onShare}
                    style={({ pressed }) => [styles.shareBtn, pressed && styles.pressed]}
                  >
                    <Share2 color="#FFFFFF" size={15} strokeWidth={2.3} />
                    <Text style={styles.primaryText}>Share</Text>
                  </Pressable>
                </View>
              ) : (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Vote and notify me when live"
                  disabled={voting}
                  onPress={onVote}
                  style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressed]}
                >
                  {voting ? (
                    <ActivityIndicator color="#FFFFFF" size="small" />
                  ) : (
                    <>
                      <Bell color="#FFFFFF" size={16} strokeWidth={2.3} />
                      <Text style={styles.primaryText}>Vote &amp; Notify Me</Text>
                    </>
                  )}
                </Pressable>
              )}

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Explore app while we launch"
                onPress={onClose}
                style={({ pressed }) => [styles.exploreBtn, pressed && styles.pressed]}
              >
                <Text style={styles.exploreText}>Explore app for now</Text>
              </Pressable>

              {/* Quiet Editorial Links Strip */}
              <View style={styles.linkStrip}>
                <Pressable
                  accessibilityRole="link"
                  accessibilityLabel="Follow Kwiqdo on Instagram"
                  onPress={() => openSocial('https://instagram.com/kwiqdo')}
                  style={({ pressed }) => [styles.stripLink, pressed && styles.pressed]}
                >
                  <Text style={styles.stripLinkText}>Instagram</Text>
                  <ArrowUpRight color="#475569" size={13} strokeWidth={2.2} />
                </Pressable>

                <View style={styles.stripDot} />

                <Pressable
                  accessibilityRole="link"
                  accessibilityLabel="Subscribe to Kwiqdo on YouTube"
                  onPress={() => openSocial('https://youtube.com/@kwiqdo')}
                  style={({ pressed }) => [styles.stripLink, pressed && styles.pressed]}
                >
                  <Text style={styles.stripLinkText}>YouTube</Text>
                  <ArrowUpRight color="#475569" size={13} strokeWidth={2.2} />
                </Pressable>

                <View style={styles.stripDot} />

                {nearbyCount > 0 ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="View nearby live zones"
                    onPress={() => {
                      onClose();
                      onOpenNearby();
                    }}
                    style={({ pressed }) => [styles.stripLink, pressed && styles.pressed]}
                  >
                    <Navigation color={p.primary} size={12} strokeWidth={2.4} />
                    <Text style={[styles.stripLinkText, styles.stripLinkAccent]}>
                      Nearby ({nearbyCount})
                    </Text>
                  </Pressable>
                ) : (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Refer and earn"
                    onPress={() => {
                      onClose();
                      router.push('/invite' as never);
                    }}
                    style={({ pressed }) => [styles.stripLink, pressed && styles.pressed]}
                  >
                    <Text style={[styles.stripLinkText, styles.stripLinkAccent]}>Refer &amp; earn</Text>
                    <ArrowUpRight color={p.primary} size={13} strokeWidth={2.2} />
                  </Pressable>
                )}
              </View>
            </View>
          </View>
        </SafeAreaView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: OBSIDIAN },

  topSafe: { flex: 1, backgroundColor: OBSIDIAN },
  topHalf: {
    flex: 1,
    paddingHorizontal: 22,
    paddingTop: 10,
    paddingBottom: 24,
    justifyContent: 'space-between',
    overflow: 'hidden',
  },
  radarWrap: {
    position: 'absolute',
    right: -68,
    top: 6,
    width: 280,
    height: 280,
    alignItems: 'center',
    justifyContent: 'center',
  },
  logoTile: {
    position: 'absolute',
    width: 68,
    height: 68,
    borderRadius: 20,
    overflow: 'hidden',
    backgroundColor: '#FFFFFF',
    borderWidth: 2,
    borderColor: 'rgba(16, 185, 129, 0.45)',
    shadowColor: '#000000',
    shadowOpacity: 0.35,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
    elevation: 6,
  },
  logoImg: {
    width: '100%',
    height: '100%',
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    zIndex: 2,
  },
  pinTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    maxWidth: '76%',
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: radii.full,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.12)',
  },
  pinTagText: {
    fontFamily: fonts.semibold,
    fontSize: 12,
    color: '#E2E8F0',
    fontVariant: ['tabular-nums'],
  },
  closeBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroCopy: { gap: 10, zIndex: 2, maxWidth: '94%' },
  eyebrow: {
    fontFamily: fonts.bold,
    fontSize: 10.5,
    letterSpacing: 1.8,
    color: EMERALD_SIGNAL,
  },
  headline: {
    fontFamily: fonts.extrabold,
    fontSize: 32,
    lineHeight: 37,
    letterSpacing: -0.6,
    color: '#FFFFFF',
  },
  headlineAccent: {
    color: '#6EE7B7',
  },
  lead: {
    fontFamily: fonts.regular,
    fontSize: 14,
    lineHeight: 20,
    color: 'rgba(226, 232, 240, 0.78)',
    maxWidth: 300,
  },

  bottomSafe: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
  },
  bottomHalf: {
    flex: 1,
    paddingHorizontal: 22,
    paddingTop: 26,
    paddingBottom: 14,
    justifyContent: 'space-between',
  },
  deckHead: { gap: 3 },
  deckTitle: {
    fontFamily: fonts.extrabold,
    fontSize: 19,
    letterSpacing: -0.3,
    color: '#0F172A',
  },
  deckSub: {
    fontFamily: fonts.regular,
    fontSize: 13,
    lineHeight: 18,
    color: '#64748B',
  },

  odometerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    marginTop: 6,
  },
  flapTile: {
    flex: 1,
    aspectRatio: 0.78,
    maxHeight: 96,
    borderRadius: 14,
    backgroundColor: TILE_BG,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)',
  },
  flapTileVoted: {
    borderColor: EMERALD_SIGNAL,
    backgroundColor: '#063322',
  },
  flapDigit: {
    fontFamily: fonts.extrabold,
    fontSize: 44,
    letterSpacing: -1,
    color: '#FFFFFF',
    fontVariant: ['tabular-nums'],
  },
  flapSplit: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: '50%',
    height: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.42)',
  },
  meterMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: -6,
  },
  meterLeft: {
    fontFamily: fonts.bold,
    fontSize: 10,
    letterSpacing: 1.2,
    color: '#64748B',
  },
  meterRight: {
    fontFamily: fonts.bold,
    fontSize: 10,
    letterSpacing: 1.2,
    color: '#94A3B8',
    fontVariant: ['tabular-nums'],
  },

  errText: {
    fontFamily: fonts.semibold,
    fontSize: 12,
    color: p.error,
  },
  actions: { gap: 14 },
  primaryBtn: {
    width: '100%',
    minHeight: 54,
    borderRadius: 14,
    backgroundColor: OBSIDIAN,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  primaryText: {
    fontFamily: fonts.bold,
    fontSize: 15,
    letterSpacing: -0.1,
    color: '#FFFFFF',
  },
  votedActionRow: { flexDirection: 'row', gap: 10 },
  confirmedPill: {
    flex: 1.15,
    minHeight: 54,
    borderRadius: 14,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  confirmedText: {
    fontFamily: fonts.bold,
    fontSize: 14,
    color: '#065F46',
    fontVariant: ['tabular-nums'],
  },
  shareBtn: {
    flex: 1,
    minHeight: 54,
    borderRadius: 14,
    backgroundColor: OBSIDIAN,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  exploreBtn: {
    width: '100%',
    minHeight: 44,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  exploreText: {
    fontFamily: fonts.bold,
    fontSize: 13.5,
    color: '#334155',
  },

  linkStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
  },
  stripLink: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    minHeight: 36,
    paddingHorizontal: 4,
  },
  stripLinkText: {
    fontFamily: fonts.semibold,
    fontSize: 12.5,
    color: '#475569',
  },
  stripLinkAccent: {
    color: p.primary,
    fontFamily: fonts.bold,
  },
  stripDot: {
    width: 3,
    height: 3,
    borderRadius: 1.5,
    backgroundColor: '#CBD5E1',
  },
  pressed: { opacity: 0.8 },
});
