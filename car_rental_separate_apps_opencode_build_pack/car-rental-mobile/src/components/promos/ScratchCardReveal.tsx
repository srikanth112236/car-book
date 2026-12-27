import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

interface ScratchCardRevealProps {
  accentColor: string;
  minRewardRs?: number;
  maxRewardRs?: number;
  revealedRewardRs: number | null;
  onScratchComplete: () => void;
}

export function ScratchCardReveal({
  accentColor,
  minRewardRs = 20,
  maxRewardRs = 75,
  revealedRewardRs,
  onScratchComplete,
}: ScratchCardRevealProps) {
  const [taps, setTaps] = useState(0);
  const foilOpacity = useSharedValue(1);
  const foilStyle = useAnimatedStyle(() => ({
    opacity: foilOpacity.value,
  }));

  const handleScratch = () => {
    if (revealedRewardRs !== null) return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    const next = taps + 1;
    setTaps(next);
    if (next === 1) {
      foilOpacity.value = withTiming(0.45, { duration: 180 });
    } else {
      foilOpacity.value = withTiming(0, { duration: 220 });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      onScratchComplete();
    }
  };

  return (
    <Pressable onPress={handleScratch} style={styles.wrap} accessibilityLabel="Scratch card">
      <View style={styles.rewardLayer}>
        <Text style={[styles.rewardValue, { color: accentColor }]}>
          {revealedRewardRs !== null ? `₹${revealedRewardRs} off` : 'Unlocking...'}
        </Text>
        <Text style={styles.rewardHint}>Applied on your next ride</Text>
      </View>

      {revealedRewardRs === null ? (
        <Animated.View
          pointerEvents="none"
          style={[styles.foilLayer, { backgroundColor: accentColor }, foilStyle]}
        >
          <Text style={styles.foilTitle}>
            {taps === 0 ? 'Tap twice to scratch' : 'One more tap to reveal'}
          </Text>
          <Text style={styles.foilSub}>
            Win ₹{minRewardRs}–₹{maxRewardRs} off
          </Text>
        </Animated.View>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wrap: {
    height: 112,
    borderRadius: 16,
    overflow: 'hidden',
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 14,
  },
  rewardLayer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rewardValue: {
    fontSize: 28,
    fontFamily: 'Manrope_800ExtraBold',
    fontVariant: ['tabular-nums'],
  },
  rewardHint: {
    marginTop: 2,
    fontSize: 12,
    fontFamily: 'Manrope_500Medium',
    color: '#64748B',
  },
  foilLayer: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  foilTitle: {
    fontSize: 15,
    fontFamily: 'Manrope_700Bold',
    color: '#FFFFFF',
  },
  foilSub: {
    marginTop: 4,
    fontSize: 12,
    fontFamily: 'Manrope_500Medium',
    color: 'rgba(255,255,255,0.9)',
  },
});
