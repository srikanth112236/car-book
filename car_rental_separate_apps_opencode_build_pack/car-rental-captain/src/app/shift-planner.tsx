import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { CalendarClock, ChevronLeft, Minus, Plus, Sparkles, Trash2 } from 'lucide-react-native';
import { useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { formatInrPaise } from '../../../wheelhouse-shared';
import { api, newIdempotencyKey } from '../api/client';
import {
  AppCard,
  EmptyState,
  PrimaryButton,
  SectionLabel,
  StatusPill,
} from '../components/ui/Primitives';
import {
  dedupeShiftWindows,
  isValidShiftWindow,
  SHIFT_DAY_LABELS,
  SHIFT_DAY_ORDER,
  shiftWindowLabel,
  suggestionToWindow,
  suggestionWindowLabel,
  type CaptainShiftPlan,
  type CaptainShiftSuggestions,
  type CaptainShiftWindow,
} from '../lib/shift-view';
import { colors, radii, spacing } from '../theme/tokens';
import { useCaptainI18n } from '../lib/language';

const p = colors.light;

function HourStepper({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number;
  onChange: (next: number) => void;
}) {
  return (
    <View style={styles.stepperWrap}>
      <Text style={styles.stepperLabel}>{label}</Text>
      <View style={styles.stepperRow}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Decrease ${label}`}
          onPress={() => onChange(Math.max(0, value - 1))}
          style={({ pressed }) => [styles.stepBtn, pressed && { opacity: 0.75 }]}
        >
          <Minus color={p.primary} size={18} strokeWidth={2.4} />
        </Pressable>
        <Text style={styles.stepValue}>{String(value).padStart(2, '0')}:00</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Increase ${label}`}
          onPress={() => onChange(Math.min(24, value + 1))}
          style={({ pressed }) => [styles.stepBtn, pressed && { opacity: 0.75 }]}
        >
          <Plus color={p.primary} size={18} strokeWidth={2.4} />
        </Pressable>
      </View>
    </View>
  );
}

export default function CaptainShiftPlannerScreen() {
  const { t } = useCaptainI18n();
  const qc = useQueryClient();
  const [windowsOverride, setWindowsOverride] = useState<CaptainShiftWindow[] | null>(null);
  const [remindersOverride, setRemindersOverride] = useState<boolean | null>(null);
  const [draftDay, setDraftDay] = useState(1);
  const [draftStart, setDraftStart] = useState(8);
  const [draftEnd, setDraftEnd] = useState(12);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const suggestionsQuery = useQuery({
    queryKey: ['captain-shift-suggestions'],
    queryFn: () => api<CaptainShiftSuggestions>('/rider/rides/shift/suggestions').catch(() => null),
  });
  const planQuery = useQuery({
    queryKey: ['captain-shift-plan'],
    queryFn: () => api<CaptainShiftPlan>('/rider/rides/shift/plan').catch(() => null),
  });

  const windows = windowsOverride ?? planQuery.data?.windows ?? [];
  const remindersEnabled = remindersOverride ?? planQuery.data?.remindersEnabled ?? false;
  const suggestions = suggestionsQuery.data?.suggestions ?? [];

  const saveMutation = useMutation({
    mutationFn: () =>
      api<CaptainShiftPlan>('/rider/rides/shift/plan', {
        method: 'PUT',
        idempotencyKey: newIdempotencyKey(),
        body: { windows, remindersEnabled },
      }),
    onSuccess: () => {
      setErr(null);
      setMsg('Shift plan saved. Window-start reminders follow this plan.');
      void qc.invalidateQueries({ queryKey: ['captain-shift-plan'] });
    },
    onError: (error: Error) => setErr(error.message),
  });

  const addWindow = (candidate: CaptainShiftWindow) => {
    if (!isValidShiftWindow(candidate)) {
      setErr('End hour must be after start hour.');
      return;
    }
    setErr(null);
    setWindowsOverride(dedupeShiftWindows([...windows, candidate]));
  };

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      <View style={styles.topBar}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Go back"
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)/home'))}
          style={({ pressed }) => [styles.backBtn, pressed && { opacity: 0.75 }]}
        >
          <ChevronLeft color={p.primary} size={20} strokeWidth={2.3} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>{t('shiftPlanner')}</Text>
          <Text style={styles.sub}>Plan online windows around real demand</Text>
        </View>
        <CalendarClock color={p.primary} size={22} strokeWidth={2.2} />
      </View>

      <ScrollView
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={suggestionsQuery.isRefetching || planQuery.isRefetching}
            onRefresh={() => {
              setWindowsOverride(null);
              setRemindersOverride(null);
              void suggestionsQuery.refetch();
              void planQuery.refetch();
            }}
            tintColor={p.primary}
          />
        }
      >
        <SectionLabel title="Best windows (last 28 days)" />
        {suggestionsQuery.isLoading ? (
          <AppCard>
            <ActivityIndicator color={p.primary} />
          </AppCard>
        ) : suggestions.length === 0 ? (
          <AppCard>
            <EmptyState
              Icon={Sparkles}
              title="Not enough history yet"
              body="Suggestions appear after rides are created in your city over the last 28 days."
            />
          </AppCard>
        ) : (
          suggestions.slice(0, 5).map((suggestion) => (
            <AppCard key={`${suggestion.dayOfWeek}-${suggestion.hourIst}`} style={styles.suggestionCard}>
              <View style={styles.rowBetween}>
                <Text style={styles.suggestionTitle}>{suggestionWindowLabel(suggestion)}</Text>
                <StatusPill
                  label={`${suggestion.demandCount} rides`}
                  tone={suggestion.expectedEarningsPaise > 0 ? 'emerald' : 'neutral'}
                />
              </View>
              <Text style={styles.hint}>
                Avg net {formatInrPaise(suggestion.avgNetEarningsPaise)}/ride · expected{' '}
                {formatInrPaise(suggestion.expectedEarningsPaise)} in window
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Add ${suggestionWindowLabel(suggestion)} to my plan`}
                onPress={() => addWindow(suggestionToWindow(suggestion))}
                style={({ pressed }) => [styles.useBtn, pressed && { opacity: 0.8 }]}
              >
                <Plus color={p.primary} size={15} strokeWidth={2.4} />
                <Text style={styles.useBtnText}>Add to plan</Text>
              </Pressable>
            </AppCard>
          ))
        )}

        <SectionLabel title="My plan" />
        <AppCard style={styles.cardGap}>
          <Text style={styles.cardTitle}>Add a weekly window</Text>
          <View style={styles.chipRow}>
            {SHIFT_DAY_ORDER.map((day) => {
              const active = draftDay === day;
              return (
                <Pressable
                  key={day}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  accessibilityLabel={SHIFT_DAY_LABELS[day]}
                  onPress={() => setDraftDay(day)}
                  style={({ pressed }) => [
                    styles.chipBtn,
                    active && styles.chipBtnActive,
                    pressed && { opacity: 0.8 },
                  ]}
                >
                  <Text style={[styles.chipText, active && styles.chipTextActive]}>
                    {(SHIFT_DAY_LABELS[day] ?? '').slice(0, 3)}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <View style={styles.stepperPair}>
            <HourStepper label="Start (IST)" value={draftStart} onChange={setDraftStart} />
            <HourStepper label="End (IST)" value={draftEnd} onChange={setDraftEnd} />
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Add window to plan"
            onPress={() => addWindow({ dayOfWeek: draftDay, startHour: draftStart, endHour: draftEnd })}
            style={({ pressed }) => [styles.useBtn, pressed && { opacity: 0.8 }]}
          >
            <Plus color={p.primary} size={15} strokeWidth={2.4} />
            <Text style={styles.useBtnText}>Add window</Text>
          </Pressable>

          {windows.length === 0 ? (
            <Text style={styles.hint}>No windows yet. Add one above or from a suggestion.</Text>
          ) : (
            windows.map((window, index) => (
              <View key={`${window.dayOfWeek}-${window.startHour}-${window.endHour}-${index}`} style={styles.windowRow}>
                <Text style={styles.windowLabel}>{shiftWindowLabel(window)}</Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Remove ${shiftWindowLabel(window)}`}
                  onPress={() => setWindowsOverride(windows.filter((_, i) => i !== index))}
                  style={({ pressed }) => [styles.removeBtn, pressed && { opacity: 0.75 }]}
                >
                  <Trash2 color="#B91C1C" size={16} strokeWidth={2.3} />
                </Pressable>
              </View>
            ))
          )}

          <View style={styles.rowBetween}>
            <View style={{ flex: 1 }}>
              <Text style={styles.cardTitle}>Window-start reminders</Text>
              <Text style={styles.hint}>Push 30 minutes before a planned window starts.</Text>
            </View>
            <Switch
              accessibilityLabel="Window-start reminders"
              value={remindersEnabled}
              onValueChange={setRemindersOverride}
              trackColor={{ false: '#D1D5DB', true: p.primary }}
            />
          </View>

          <PrimaryButton
            label="Save shift plan"
            loading={saveMutation.isPending}
            onPress={() => {
              setMsg(null);
              setErr(null);
              saveMutation.mutate();
            }}
          />
          {msg ? <Text style={styles.okText}>{msg}</Text> : null}
          {err ? <Text style={styles.errorText}>{err}</Text> : null}
          {planQuery.data?.lastReminderAt ? (
            <Text style={styles.hint}>
              Last reminder {new Date(planQuery.data.lastReminderAt).toLocaleString('en-IN')}
            </Text>
          ) : null}
        </AppCard>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: p.background },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: spacing.pageMargin,
    paddingVertical: 10,
  },
  backBtn: {
    width: 48,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radii.full,
    backgroundColor: p.surfaceContainerLowest,
    borderWidth: 1,
    borderColor: p.outlineVariant,
  },
  title: { fontSize: 24, fontWeight: '800', color: p.onBackground, letterSpacing: -0.3 },
  sub: { fontSize: 12.5, color: p.onSurfaceVariant, fontWeight: '600' },
  scroll: { padding: spacing.pageMargin, paddingBottom: 36, gap: 12 },
  cardGap: { gap: 12 },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  cardTitle: { fontSize: 15, fontWeight: '800', color: p.onBackground },
  hint: { fontSize: 12.5, color: p.onSurfaceVariant, lineHeight: 17 },
  suggestionCard: { gap: 8 },
  suggestionTitle: { fontSize: 14.5, fontWeight: '900', color: p.onBackground },
  useBtn: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: radii.full,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    paddingHorizontal: 12,
  },
  useBtnText: { fontSize: 13, fontWeight: '800', color: p.primary },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chipBtn: {
    minHeight: 48,
    minWidth: 52,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radii.full,
    backgroundColor: '#F3F6F4',
    borderWidth: 1,
    borderColor: p.outlineVariant,
    paddingHorizontal: 10,
  },
  chipBtnActive: { backgroundColor: p.primary, borderColor: p.primary },
  chipText: { fontSize: 12.5, fontWeight: '800', color: p.onSurfaceVariant },
  chipTextActive: { color: '#FFFFFF' },
  stepperPair: { flexDirection: 'row', gap: 12 },
  stepperWrap: { flex: 1, gap: 6 },
  stepperLabel: { fontSize: 12.5, fontWeight: '800', color: p.onSurfaceVariant },
  stepperRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  stepBtn: {
    width: 48,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radii.full,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
  },
  stepValue: {
    fontSize: 16,
    fontWeight: '900',
    color: p.onSurface,
    fontVariant: ['tabular-nums'],
  },
  windowRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: '#EEF1EF',
  },
  windowLabel: { fontSize: 13.5, fontWeight: '800', color: p.onSurface },
  removeBtn: {
    width: 48,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radii.full,
    backgroundColor: '#FEF2F2',
  },
  okText: { fontSize: 12.5, color: p.primary, fontWeight: '700' },
  errorText: { fontSize: 12.5, color: '#B91C1C', fontWeight: '600' },
});
