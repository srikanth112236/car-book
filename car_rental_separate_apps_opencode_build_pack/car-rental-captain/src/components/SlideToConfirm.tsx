import { ChevronRight } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import {
  type LayoutChangeEvent,
  PanResponder,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { colors, radii } from '../theme/tokens';

const p = colors.light;
const THUMB_SIZE = 44;

type Props = {
  label: string;
  onConfirm: () => void | Promise<void>;
  disabled?: boolean;
  tone?: 'emerald' | 'amber';
};

/**
 * Smooth draggable slide-to-confirm control using PanResponder (Expo Go safe).
 */
export function SlideToConfirm({
  label,
  onConfirm,
  disabled = false,
  tone = 'emerald',
}: Props) {
  const [trackWidth, setTrackWidth] = useState(0);
  const [dx, setDx] = useState(0);
  const [confirming, setConfirming] = useState(false);

  const maxSlide = Math.max(1, trackWidth - THUMB_SIZE - 8);
  const accent = tone === 'amber' ? '#B45309' : p.primary;
  const trackBg = tone === 'amber' ? '#FEF3C7' : '#ECFDF5';
  const trackBorder = tone === 'amber' ? '#F59E0B' : '#A7F3D0';
  const isBlocked = disabled || confirming;

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => !isBlocked,
        onMoveShouldSetPanResponder: () => !isBlocked,
        onPanResponderMove: (_evt, gesture) => {
          if (isBlocked) return;
          setDx(Math.max(0, Math.min(gesture.dx, maxSlide)));
        },
        onPanResponderRelease: (_evt, gesture) => {
          if (isBlocked) {
            setDx(0);
            return;
          }
          if (gesture.dx >= maxSlide * 0.8) {
            setConfirming(true);
            setDx(maxSlide);
            void Promise.resolve(onConfirm()).finally(() => {
              setConfirming(false);
              setDx(0);
            });
          } else {
            setDx(0);
          }
        },
        onPanResponderTerminate: () => {
          setDx(0);
        },
      }),
    [isBlocked, maxSlide, onConfirm],
  );

  const onLayout = (e: LayoutChangeEvent) => {
    setTrackWidth(e.nativeEvent.layout.width);
  };

  return (
    <View
      onLayout={onLayout}
      accessibilityRole="adjustable"
      accessibilityLabel={label}
      style={[
        styles.track,
        { backgroundColor: trackBg, borderColor: trackBorder },
        disabled && styles.disabled,
      ]}
    >
      <View
        style={[
          styles.fill,
          { width: dx + THUMB_SIZE + 4, backgroundColor: `${accent}26` },
        ]}
      />
      <Text
        style={[
          styles.label,
          { color: accent, opacity: Math.max(0.2, 1 - dx / (maxSlide * 0.85)) },
        ]}
        numberOfLines={1}
      >
        {label}
      </Text>
      <View
        {...panResponder.panHandlers}
        style={[
          styles.thumb,
          { backgroundColor: accent, transform: [{ translateX: dx }] },
        ]}
      >
        <ChevronRight color="#FFFFFF" size={20} strokeWidth={2.8} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  track: {
    height: 52,
    borderRadius: radii.full,
    borderWidth: 1,
    justifyContent: 'center',
    overflow: 'hidden',
    position: 'relative',
  },
  fill: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    borderRadius: radii.full,
  },
  label: {
    textAlign: 'center',
    fontSize: 13,
    fontWeight: '800',
    letterSpacing: 0.3,
    paddingHorizontal: 52,
  },
  thumb: {
    position: 'absolute',
    left: 4,
    width: THUMB_SIZE,
    height: THUMB_SIZE,
    borderRadius: THUMB_SIZE / 2,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 3,
  },
  disabled: { opacity: 0.48 },
});
