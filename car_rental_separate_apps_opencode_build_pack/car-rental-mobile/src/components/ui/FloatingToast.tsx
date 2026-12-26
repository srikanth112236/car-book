import * as Haptics from 'expo-haptics';
import { CheckCircle2, AlertCircle, Info } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, { FadeInUp, FadeOutUp, useReducedMotion } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { elevation, fonts, radii } from '../../theme/tokens';

export type ToastTone = 'success' | 'error' | 'info';

type ToastPayload = {
  id: number;
  message: string;
  tone: ToastTone;
};

let nextId = 1;
const toastListeners = new Set<(payload: ToastPayload | null) => void>();

export function showToast(message: string, tone: ToastTone = 'success') {
  const id = nextId++;
  if (tone === 'success') {
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
  } else if (tone === 'error') {
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => undefined);
  }
  toastListeners.forEach((fn) => fn({ id, message, tone }));
}

export function FloatingToastHost() {
  const insets = useSafeAreaInsets();
  const reduceMotion = useReducedMotion();
  const [toast, setToast] = useState<ToastPayload | null>(null);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const listener = (payload: ToastPayload | null) => {
      setToast(payload);
      if (timer) clearTimeout(timer);
      if (payload) {
        timer = setTimeout(() => setToast(null), 2500);
      }
    };
    toastListeners.add(listener);
    return () => {
      toastListeners.delete(listener);
      if (timer) clearTimeout(timer);
    };
  }, []);

  if (!toast) return null;

  const Icon =
    toast.tone === 'error' ? AlertCircle : toast.tone === 'info' ? Info : CheckCircle2;
  const iconColor =
    toast.tone === 'error' ? '#FCA5A5' : toast.tone === 'info' ? '#93C5FD' : '#9FFDD3';

  return (
    <View
      pointerEvents="none"
      style={[styles.wrap, { top: Math.max(insets.top + 8, 16) }]}
    >
      <Animated.View
        key={toast.id}
        entering={reduceMotion ? undefined : FadeInUp.duration(220)}
        exiting={reduceMotion ? undefined : FadeOutUp.duration(180)}
        style={styles.pill}
      >
        <Icon color={iconColor} size={16} strokeWidth={2.4} />
        <Text style={styles.text} numberOfLines={2}>
          {toast.message}
        </Text>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    left: 16,
    right: 16,
    zIndex: 999,
    alignItems: 'center',
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    maxWidth: 380,
    backgroundColor: '#051610',
    borderWidth: 1,
    borderColor: 'rgba(159,253,211,0.28)',
    borderRadius: radii.full,
    paddingHorizontal: 14,
    paddingVertical: 10,
    ...elevation.floating,
  },
  text: {
    flexShrink: 1,
    fontFamily: fonts.bold,
    fontSize: 12.5,
    color: '#FFFFFF',
  },
});
