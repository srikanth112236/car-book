import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

interface CountdownBadgeProps {
  initialSeconds: number;
  accentColor: string;
  remainingClaims?: number | null;
  totalClaimsLimit?: number;
}

function formatHms(totalSec: number): string {
  const s = Math.max(0, Math.floor(totalSec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}

export function CountdownBadge({
  initialSeconds,
  accentColor,
  remainingClaims,
}: CountdownBadgeProps) {
  const [secondsLeft, setSecondsLeft] = useState(Math.max(0, Math.floor(initialSeconds)));

  useEffect(() => {
    setSecondsLeft(Math.max(0, Math.floor(initialSeconds)));
  }, [initialSeconds]);

  useEffect(() => {
    if (secondsLeft <= 0) return;
    const timer = setInterval(() => {
      setSecondsLeft((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [secondsLeft > 0]);

  return (
    <View style={styles.row}>
      <View style={[styles.timerPill, { backgroundColor: accentColor }]}>
        <Text style={styles.timerText}>{formatHms(secondsLeft)} left</Text>
      </View>
      {typeof remainingClaims === 'number' ? (
        <View style={styles.claimsPill}>
          <Text style={styles.claimsText}>{remainingClaims} claims left</Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 10,
  },
  timerPill: {
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  timerText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontFamily: 'Manrope_700Bold',
    fontVariant: ['tabular-nums'],
  },
  claimsPill: {
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
    backgroundColor: '#F1F5F9',
  },
  claimsText: {
    color: '#334155',
    fontSize: 12,
    fontFamily: 'Manrope_600SemiBold',
    fontVariant: ['tabular-nums'],
  },
});
