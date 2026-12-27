import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import * as Haptics from 'expo-haptics';

interface PassSavingsSliderProps {
  accentColor: string;
  minRidesPerWeek?: number;
  maxRidesPerWeek?: number;
  avgSavingPerRideRs?: number;
}

export function PassSavingsSlider({
  accentColor,
  minRidesPerWeek = 2,
  maxRidesPerWeek = 20,
  avgSavingPerRideRs = 28,
}: PassSavingsSliderProps) {
  const [rides, setRides] = useState(Math.min(maxRidesPerWeek, Math.max(minRidesPerWeek, 6)));
  const monthlySavings = Math.round(rides * 4 * avgSavingPerRideRs);
  const progressPct = ((rides - minRidesPerWeek) / Math.max(1, maxRidesPerWeek - minRidesPerWeek)) * 100;

  const adjust = (delta: number) => {
    void Haptics.selectionAsync().catch(() => {});
    setRides((prev) => Math.max(minRidesPerWeek, Math.min(maxRidesPerWeek, prev + delta)));
  };

  return (
    <View style={styles.wrap}>
      <View style={styles.topRow}>
        <Text style={styles.label}>Rides per week: {rides}</Text>
        <Text style={[styles.saving, { color: accentColor }]}>
          Save ₹{monthlySavings}/mo
        </Text>
      </View>

      <View style={styles.track}>
        <View
          style={[
            styles.fill,
            { width: `${progressPct}%`, backgroundColor: accentColor },
          ]}
        />
      </View>

      <View style={styles.btnRow}>
        <Pressable onPress={() => adjust(-1)} style={styles.stepBtn} accessibilityLabel="Decrease rides">
          <Text style={styles.stepText}>− 1 ride</Text>
        </Pressable>
        <Pressable onPress={() => adjust(1)} style={styles.stepBtn} accessibilityLabel="Increase rides">
          <Text style={styles.stepText}>+ 1 ride</Text>
        </Pressable>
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
  topRow: {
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
  saving: {
    fontSize: 15,
    fontFamily: 'Manrope_800ExtraBold',
    fontVariant: ['tabular-nums'],
  },
  track: {
    height: 8,
    borderRadius: 999,
    backgroundColor: '#E2E8F0',
    overflow: 'hidden',
    marginBottom: 10,
  },
  fill: {
    height: '100%',
    borderRadius: 999,
  },
  btnRow: {
    flexDirection: 'row',
    gap: 10,
  },
  stepBtn: {
    flex: 1,
    minHeight: 40,
    borderRadius: 10,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepText: {
    fontSize: 13,
    fontFamily: 'Manrope_700Bold',
    color: '#0F172A',
  },
});
