import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

interface RewardWheelSpinnerProps {
  accentColor: string;
  revealedRewardRs: number | null;
  onSpin: () => void;
}

export function RewardWheelSpinner({
  accentColor,
  revealedRewardRs,
  onSpin,
}: RewardWheelSpinnerProps) {
  const [spinning, setSpinning] = useState(false);
  const rotation = useSharedValue(0);

  const wheelStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${rotation.value}deg` }],
  }));

  const handlePress = () => {
    if (spinning || revealedRewardRs !== null) return;
    setSpinning(true);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    rotation.value = withTiming(1080 + 180, {
      duration: 1400,
      easing: Easing.out(Easing.cubic),
    });
    setTimeout(() => {
      setSpinning(false);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      onSpin();
    }, 1420);
  };

  return (
    <View style={styles.wrap}>
      <View style={[styles.pointer, { borderTopColor: accentColor }]} />
      <Pressable onPress={handlePress} accessibilityLabel="Spin reward wheel">
        <Animated.View
          style={[
            styles.wheel,
            { borderColor: accentColor },
            wheelStyle,
          ]}
        >
          <View style={[styles.innerRing, { backgroundColor: accentColor }]}>
            <Text style={styles.centerText}>
              {revealedRewardRs !== null
                ? `₹${revealedRewardRs}`
                : spinning
                  ? '...'
                  : 'SPIN'}
            </Text>
          </View>
        </Animated.View>
      </Pressable>
      <Text style={styles.caption}>
        {revealedRewardRs !== null
          ? `Won ₹${revealedRewardRs} off your next ride`
          : 'Tap the wheel for 1 free spin'}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    alignItems: 'center',
    marginBottom: 14,
  },
  pointer: {
    width: 0,
    height: 0,
    borderLeftWidth: 7,
    borderRightWidth: 7,
    borderTopWidth: 10,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
    marginBottom: 4,
  },
  wheel: {
    width: 112,
    height: 112,
    borderRadius: 56,
    borderWidth: 6,
    backgroundColor: '#F8FAFC',
    alignItems: 'center',
    justifyContent: 'center',
  },
  innerRing: {
    width: 66,
    height: 66,
    borderRadius: 33,
    alignItems: 'center',
    justifyContent: 'center',
  },
  centerText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontFamily: 'Manrope_800ExtraBold',
  },
  caption: {
    marginTop: 8,
    fontSize: 12,
    fontFamily: 'Manrope_600SemiBold',
    color: '#475569',
  },
});
