import React from 'react';
import { StyleSheet, Text, View } from 'react-native';

interface StreakProgressBarProps {
  accentColor: string;
  goalTrips?: number;
  currentTrips?: number;
  rewardRs?: number;
}

export function StreakProgressBar({
  accentColor,
  goalTrips = 3,
  currentTrips = 2,
  rewardRs = 50,
}: StreakProgressBarProps) {
  const pct = Math.min(100, Math.max(0, (currentTrips / Math.max(1, goalTrips)) * 100));

  return (
    <View style={styles.wrap}>
      <View style={styles.row}>
        <Text style={styles.label}>
          {currentTrips} of {goalTrips} rides completed
        </Text>
        <Text style={[styles.reward, { color: accentColor }]}>
          ₹{rewardRs} bonus
        </Text>
      </View>
      <View style={styles.track}>
        <View
          style={[
            styles.fill,
            { width: `${pct}%`, backgroundColor: accentColor },
          ]}
        />
      </View>
      <View style={styles.dotsRow}>
        {Array.from({ length: goalTrips }).map((_, idx) => (
          <View
            key={idx}
            style={[
              styles.dot,
              idx < currentTrips
                ? { backgroundColor: accentColor, borderColor: accentColor }
                : null,
            ]}
          />
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    backgroundColor: '#F8FAFC',
    borderRadius: 14,
    padding: 12,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  label: {
    fontSize: 13,
    fontFamily: 'Manrope_600SemiBold',
    color: '#334155',
  },
  reward: {
    fontSize: 13,
    fontFamily: 'Manrope_800ExtraBold',
  },
  track: {
    height: 8,
    borderRadius: 999,
    backgroundColor: '#E2E8F0',
    overflow: 'hidden',
  },
  fill: {
    height: '100%',
    borderRadius: 999,
  },
  dotsRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 10,
  },
  dot: {
    width: 12,
    height: 12,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: '#CBD5E1',
    backgroundColor: '#FFFFFF',
  },
});
