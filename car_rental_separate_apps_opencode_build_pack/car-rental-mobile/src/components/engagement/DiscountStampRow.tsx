import { StyleSheet, Text, View } from 'react-native';
import { buildDiscountStampDots } from '../../lib/engagement-view';
import { colors, fonts, radii, spacing } from '../../theme/tokens';

const p = colors.light;

/**
 * 5-dot monthly discount stamp card (rides 1..5). Server snapshot supplies
 * completedRides + passActive; eligible ordinals default to 1/3/5 or all with Pass.
 */
export function DiscountStampRow({
  completedRides,
  passActive = false,
  eligibleOrdinals,
  testID = 'discount-stamp-row',
}: {
  completedRides: number;
  passActive?: boolean;
  eligibleOrdinals?: readonly number[];
  testID?: string;
}) {
  const card = buildDiscountStampDots({ completedRides, passActive, eligibleOrdinals });
  const nextEligible = card.nextEligibleOrdinal;
  return (
    <View style={styles.wrap} testID={testID} accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 5, now: card.completedRides }}>
      <View style={styles.dotsRow}>
        {card.dots.map((dot) => {
          const done = dot.completed;
          const highlight = dot.state === 'discounted';
          const isNext = dot.next;
          return (
            <View key={dot.ordinal} style={styles.dotCol}>
              <View
                style={[
                  styles.dot,
                  done && styles.dotDone,
                  highlight && styles.dotDiscounted,
                  isNext && styles.dotNext,
                ]}
              >
                <Text
                  style={[
                    styles.dotText,
                    highlight && styles.dotTextOnPrimary,
                    !highlight && done && styles.dotTextDone,
                    isNext && styles.dotTextNext,
                  ]}
                >
                  {done ? (highlight ? '✓' : '•') : dot.ordinal}
                </Text>
              </View>
              <Text style={[styles.dotLabel, highlight && styles.dotLabelActive]}>
                {highlight ? 'OFF' : `#${dot.ordinal}`}
              </Text>
            </View>
          );
        })}
      </View>
      <Text style={styles.caption}>
        {passActive
          ? 'Pass: 10% off every ride this month'
          : nextEligible
            ? `No Pass: 5% off on rides 1, 3, 5 · next discount on ride #${nextEligible}`
            : 'No Pass: 5% off on rides 1, 3, 5 · all stamp rides used'}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 8 },
  dotsRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 },
  dotCol: { alignItems: 'center', gap: 4, flex: 1 },
  dot: {
    width: 30,
    height: 30,
    borderRadius: radii.full,
    borderWidth: 1.5,
    borderColor: '#D1D5DB',
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  dotDone: { borderColor: p.primary, backgroundColor: '#ECFDF5' },
  dotDiscounted: { borderColor: '#047857', backgroundColor: p.primary },
  dotNext: { borderColor: '#D97706', backgroundColor: '#FEF3C7' },
  dotText: { fontFamily: fonts.bold, fontSize: 11, color: p.onSurfaceVariant },
  dotTextOnPrimary: { color: '#FFFFFF' },
  dotTextDone: { color: p.primary },
  dotTextNext: { color: '#92400E' },
  dotLabel: { fontFamily: fonts.bold, fontSize: 9.5, color: p.onSurfaceVariant, letterSpacing: 0.3 },
  dotLabelActive: { color: '#047857' },
  caption: {
    fontFamily: fonts.medium,
    fontSize: 11.5,
    color: p.onSurfaceVariant,
    lineHeight: 16,
    paddingTop: spacing.xs,
  },
});
