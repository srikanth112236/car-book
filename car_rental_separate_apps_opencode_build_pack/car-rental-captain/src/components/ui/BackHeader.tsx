import { router } from 'expo-router';
import { ArrowLeft } from 'lucide-react-native';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, fonts, radii, spacing } from '../../theme/tokens';

const p = colors.light;

export function BackHeader({
  title,
  subtitle,
  fallbackRoute = '/(tabs)/home',
}: {
  title: string;
  subtitle?: string;
  fallbackRoute?: string;
}) {
  return (
    <View style={styles.topBar}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Go back"
        onPress={() =>
          router.canGoBack() ? router.back() : router.replace(fallbackRoute as never)
        }
        style={({ pressed }) => [styles.backBtn, pressed && { opacity: 0.78 }]}
      >
        <ArrowLeft color={p.onSurface} size={20} strokeWidth={2.3} />
      </Pressable>
      <View style={styles.copy}>
        <Text style={styles.title}>{title}</Text>
        {subtitle ? <Text style={styles.sub}>{subtitle}</Text> : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: spacing.pageMargin,
    paddingVertical: spacing.sm,
  },
  backBtn: {
    width: 40,
    height: 40,
    borderRadius: radii.full,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#DCE4DE',
    alignItems: 'center',
    justifyContent: 'center',
  },
  copy: { flex: 1 },
  title: { fontFamily: fonts.extrabold, color: p.onSurface, fontSize: 18 },
  sub: { fontFamily: fonts.semibold, color: p.onSurfaceVariant, fontSize: 12 },
});
