import { Image } from 'expo-image';
import { CheckCircle2, Clock, X } from 'lucide-react-native';
import { memo, useEffect } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, {
  Easing,
  FadeIn,
  FadeInDown,
  useAnimatedProps,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Circle } from 'react-native-svg';
import { ASSETS_3D } from '../../constants/assets3d';
import {
  clampRewardPct,
  formatResetCountdownUntil,
  formatRewardAmount,
  formatRuleProgressLabel,
  grantStatusLabel,
  ruleGateStatus,
  type RewardRuleProgressView,
} from '../../lib/rewards-view';
import { captainTheme, colors, elevation, fonts, radii } from '../../theme/tokens';
import { StatusPill } from '../ui/Primitives';

const p = colors.light;
const AnimatedCircle = Animated.createAnimatedComponent(Circle);

const RING = 128;
const STROKE = 9;
const R = (RING - STROKE) / 2;
const CIRC = 2 * Math.PI * R;

type MilestoneDetailModalProps = {
  rule: RewardRuleProgressView | null;
  nowMs: number;
  onClose: () => void;
};

export const MilestoneDetailModal = memo(function MilestoneDetailModal({
  rule,
  nowMs,
  onClose,
}: MilestoneDetailModalProps) {
  const pct = rule ? clampRewardPct(rule.progressPct) : 0;
  const targetOffset = CIRC * (1 - pct / 100);
  const offset = useSharedValue(CIRC);

  useEffect(() => {
    if (!rule) return;
    offset.value = CIRC;
    offset.value = withTiming(targetOffset, {
      duration: 620,
      easing: Easing.out(Easing.cubic),
    });
  }, [offset, rule, targetOffset]);

  const ringProps = useAnimatedProps(() => ({
    strokeDashoffset: offset.value,
  }));

  if (!rule) return null;

  const achieved = Boolean(rule.achieved);
  const resetLabel = formatResetCountdownUntil(rule.resetsAt, nowMs);
  const grantLabel = rule.grantStatus ? grantStatusLabel(rule.grantStatus) : '';
  const gate = ruleGateStatus(rule);

  return (
    <Modal visible transparent animationType="none" onRequestClose={onClose}>
      <Animated.View entering={FadeIn.duration(180)} style={styles.backdrop}>
        <Animated.View
          entering={FadeInDown.springify().damping(20).stiffness(210)}
          style={styles.sheet}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close milestone details"
            onPress={onClose}
            style={({ pressed }) => [styles.closeBtn, pressed && styles.pressed]}
          >
            <X color={p.onSurface} size={18} strokeWidth={2.5} />
          </Pressable>

          {/* Animated SVG Progress Ring + Floating 3D Badge */}
          <View style={styles.ringBox}>
            <Svg width={RING} height={RING}>
              <Circle
                cx={RING / 2}
                cy={RING / 2}
                r={R}
                stroke="#E5EBE6"
                strokeWidth={STROKE}
                fill="none"
              />
              <AnimatedCircle
                cx={RING / 2}
                cy={RING / 2}
                r={R}
                stroke={achieved ? '#047857' : captainTheme.goldAccent}
                strokeWidth={STROKE}
                strokeDasharray={CIRC}
                animatedProps={ringProps}
                strokeLinecap="round"
                fill="none"
                rotation="-90"
                origin={`${RING / 2}, ${RING / 2}`}
              />
            </Svg>
            <View style={styles.pedestal}>
              <Image
                source={achieved ? ASSETS_3D.mascot.shieldOk : ASSETS_3D.mascot.trophy}
                style={styles.badgeImg}
                contentFit="cover"
                cachePolicy="memory-disk"
              />
            </View>
          </View>

          <StatusPill
            label={achieved ? 'UNLOCKED' : `${pct}% COMPLETE`}
            tone={achieved ? 'emerald' : 'amber'}
          />

          <Text style={styles.title}>{rule.title}</Text>
          {rule.description ? <Text style={styles.desc}>{rule.description}</Text> : null}

          <View style={styles.metricsRow}>
            <View style={styles.metric}>
              <Text style={styles.metricLabel}>PROGRESS</Text>
              <Text style={styles.metricVal}>{formatRuleProgressLabel(rule)}</Text>
            </View>
            <View style={styles.metricDivider} />
            <View style={styles.metric}>
              <Text style={styles.metricLabel}>REWARD</Text>
              <Text style={[styles.metricVal, styles.rewardVal]}>
                {formatRewardAmount(rule)}
              </Text>
            </View>
          </View>

          {gate ? (
            <View style={[styles.gateBox, !gate.met && styles.gateBoxFail]}>
              <Text style={[styles.gateTitle, !gate.met && styles.gateTitleFail]}>
                {gate.met
                  ? 'Anti-gaming gates eligible'
                  : gate.failureLabel || 'Anti-gaming gate not met'}
              </Text>
              {gate.acceptanceLabel ? <Text style={styles.gateSub}>{gate.acceptanceLabel}</Text> : null}
              {gate.cancelLabel ? <Text style={styles.gateSub}>{gate.cancelLabel}</Text> : null}
            </View>
          ) : null}

          <View style={styles.footRow}>
            <View style={styles.inline}>
              <Clock color={p.outline} size={13} strokeWidth={2.2} />
              <Text style={styles.footText}>{resetLabel || 'Current period'}</Text>
            </View>
            {grantLabel ? (
              <View style={styles.inline}>
                <CheckCircle2 color="#047857" size={13} strokeWidth={2.4} />
                <Text style={[styles.footText, styles.grantText]}>{grantLabel}</Text>
              </View>
            ) : null}
          </View>
        </Animated.View>
      </Animated.View>
    </Modal>
  );
});

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(4, 16, 12, 0.72)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 18,
  },
  sheet: {
    width: '100%',
    maxWidth: 400,
    backgroundColor: '#FFFFFF',
    borderRadius: 28,
    padding: 22,
    alignItems: 'center',
    gap: 10,
    ...elevation.floating,
  },
  closeBtn: {
    position: 'absolute',
    top: 14,
    right: 14,
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: captainTheme.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 2,
  },
  ringBox: {
    width: RING,
    height: RING,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 6,
    marginBottom: 4,
  },
  pedestal: {
    position: 'absolute',
    width: 84,
    height: 84,
    borderRadius: 42,
    overflow: 'hidden',
    backgroundColor: captainTheme.obsidian,
    borderWidth: 2,
    borderColor: 'rgba(167, 243, 208, 0.5)',
  },
  badgeImg: { width: '100%', height: '100%' },
  title: {
    fontFamily: fonts.extrabold,
    fontSize: 19,
    color: p.onBackground,
    textAlign: 'center',
  },
  desc: {
    fontFamily: fonts.medium,
    fontSize: 13,
    color: p.onSurfaceVariant,
    textAlign: 'center',
    lineHeight: 18,
  },
  metricsRow: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: captainTheme.surfaceMuted,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: '#E5ECE7',
    paddingVertical: 12,
    marginTop: 4,
  },
  metric: { flex: 1, alignItems: 'center', gap: 2 },
  metricLabel: {
    fontFamily: fonts.bold,
    fontSize: 9.5,
    color: p.onSurfaceVariant,
    letterSpacing: 0.6,
  },
  metricVal: {
    fontFamily: fonts.extrabold,
    fontSize: 15,
    color: p.onBackground,
    fontVariant: ['tabular-nums'],
  },
  rewardVal: { color: p.primary },
  metricDivider: { width: 1, height: 28, backgroundColor: '#DCE5DE' },
  gateBox: {
    width: '100%',
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderRadius: radii.md,
    padding: 10,
    gap: 2,
  },
  gateBoxFail: { backgroundColor: '#FFFBEB', borderColor: '#FDE68A' },
  gateTitle: { fontFamily: fonts.bold, fontSize: 12, color: '#047857' },
  gateTitleFail: { color: '#92400E' },
  gateSub: { fontFamily: fonts.medium, fontSize: 11.5, color: p.onSurfaceVariant },
  footRow: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 2,
  },
  inline: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  footText: { fontFamily: fonts.semibold, fontSize: 11.5, color: p.onSurfaceVariant },
  grantText: { color: '#047857' },
  pressed: { opacity: 0.78 },
});
