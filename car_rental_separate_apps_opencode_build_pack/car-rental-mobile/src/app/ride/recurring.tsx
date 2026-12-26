import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import {
  ArrowLeft,
  CalendarClock,
  Pause,
  Play,
  Plus,
  Repeat,
  SkipForward,
  Star,
  Trash2,
} from 'lucide-react-native';
import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { listFavouriteCaptains, type FavouriteCaptainItem } from '../../api/favourites';
import {
  cancelRecurringRide,
  createRecurringRide,
  listRecurringRides,
  updateRecurringRide,
  type RecurringRidePlan,
} from '../../api/recurring';
import { fonts, radii } from '../../theme/tokens';

const DAY_LABELS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'] as const;
const WEEKDAYS = [1, 2, 3, 4, 5];
const DAILY = [0, 1, 2, 3, 4, 5, 6];

function todayLocalIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export default function RecurringRidesScreen() {
  const [plans, setPlans] = useState<RecurringRidePlan[]>([]);
  const [favourites, setFavourites] = useState<FavouriteCaptainItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [pickup, setPickup] = useState('');
  const [drop, setDrop] = useState('');
  const [timeLocal, setTimeLocal] = useState('09:00');
  const [days, setDays] = useState<number[]>(WEEKDAYS);
  const [preferredRiderId, setPreferredRiderId] = useState('');

  const load = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError(null);
    try {
      const [plansRes, favsRes] = await Promise.all([
        listRecurringRides(),
        listFavouriteCaptains().catch(() => ({ items: [], limit: 10 })),
      ]);
      setPlans(Array.isArray(plansRes?.items) ? plansRes.items : []);
      setFavourites(Array.isArray(favsRes?.items) ? favsRes.items : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load recurring commutes.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const toggleDay = (d: number) => {
    void Haptics.selectionAsync().catch(() => {});
    setDays((prev) =>
      prev.includes(d) ? prev.filter((item) => item !== d) : [...prev, d].sort(),
    );
  };

  const handleCreate = async () => {
    if (!pickup.trim() || !drop.trim() || days.length === 0 || busy) return;
    setBusy(true);
    setError(null);
    try {
      await createRecurringRide({
        pickup: { address: pickup.trim() },
        drop: { address: drop.trim() },
        vehicleClass: 'CAB_MINI',
        daysOfWeek: days,
        timeLocal: timeLocal.trim(),
        ...(preferredRiderId ? { preferredRiderId } : {}),
      });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      setPickup('');
      setDrop('');
      setPreferredRiderId('');
      setShowCreate(false);
      await load(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create recurring ride.');
    } finally {
      setBusy(false);
    }
  };

  const handleTogglePause = async (plan: RecurringRidePlan) => {
    void Haptics.selectionAsync().catch(() => {});
    const next = plan.status === 'active' ? 'paused' : 'active';
    setPlans((prev) => prev.map((p) => (p.id === plan.id ? { ...p, status: next } : p)));
    try {
      await updateRecurringRide(plan.id, { status: next });
    } catch {
      void load(true);
    }
  };

  const handleSkipToday = async (plan: RecurringRidePlan) => {
    void Haptics.selectionAsync().catch(() => {});
    const today = todayLocalIso();
    setPlans((prev) => prev.map((p) => (p.id === plan.id ? { ...p, skipDateLocal: today } : p)));
    try {
      await updateRecurringRide(plan.id, { skipDateLocal: today });
    } catch {
      void load(true);
    }
  };

  const handleCancel = async (planId: string) => {
    void Haptics.selectionAsync().catch(() => {});
    setPlans((prev) => prev.filter((p) => p.id !== planId));
    try {
      await cancelRecurringRide(planId);
    } catch {
      void load(true);
    }
  };

  const todayIso = todayLocalIso();

  return (
    <View style={s.root}>
      <StatusBar style="light" />
      <SafeAreaView style={s.safe} edges={['top']}>
        <View style={s.header}>
          <Pressable
            accessibilityRole="button"
            onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)/bookings'))}
            style={s.backBtn}
          >
            <ArrowLeft color="#FFFFFF" size={19} strokeWidth={2.4} />
          </Pressable>
          <View style={s.headerCopy}>
            <Text style={s.title}>Recurring Commutes</Text>
            <Text style={s.sub}>Auto-scheduled daily rides with preferred captain</Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Add recurring ride"
            onPress={() => {
              void Haptics.selectionAsync().catch(() => {});
              setShowCreate((v) => !v);
            }}
            style={s.addBtn}
          >
            <Plus color="#071612" size={19} strokeWidth={2.8} />
          </Pressable>
        </View>

        <KeyboardAvoidingView
          style={s.flex}
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        >
          <ScrollView
            contentContainerStyle={s.body}
            keyboardShouldPersistTaps="handled"
            automaticallyAdjustKeyboardInsets
            refreshControl={
              <RefreshControl
                refreshing={refreshing}
                onRefresh={() => void load(true)}
                tintColor="#F6D28B"
              />
            }
          >
            {showCreate ? (
              <View style={s.formCard}>
                <Text style={s.formTitle}>New Repeat Ride</Text>
                <TextInput
                  placeholder="Pickup address"
                  placeholderTextColor="rgba(255,255,255,0.4)"
                  value={pickup}
                  onChangeText={setPickup}
                  style={s.input}
                />
                <TextInput
                  placeholder="Drop address"
                  placeholderTextColor="rgba(255,255,255,0.4)"
                  value={drop}
                  onChangeText={setDrop}
                  style={s.input}
                />
                <View style={s.rowGap}>
                  <Text style={s.label}>Time (24h HH:mm)</Text>
                  <TextInput
                    placeholder="09:00"
                    placeholderTextColor="rgba(255,255,255,0.4)"
                    value={timeLocal}
                    onChangeText={setTimeLocal}
                    maxLength={5}
                    style={[s.input, s.timeInput]}
                  />
                </View>

                <View style={s.presetRow}>
                  <Pressable onPress={() => setDays(WEEKDAYS)} style={s.presetChip}>
                    <Text style={s.presetText}>Weekdays</Text>
                  </Pressable>
                  <Pressable onPress={() => setDays(DAILY)} style={s.presetChip}>
                    <Text style={s.presetText}>Daily</Text>
                  </Pressable>
                </View>

                <View style={s.daysRow}>
                  {DAY_LABELS.map((lbl, idx) => {
                    const active = days.includes(idx);
                    return (
                      <Pressable
                        key={idx}
                        onPress={() => toggleDay(idx)}
                        style={[s.dayPill, active && s.dayPillActive]}
                      >
                        <Text style={[s.dayText, active && s.dayTextActive]}>{lbl}</Text>
                      </Pressable>
                    );
                  })}
                </View>

                {favourites.length > 0 ? (
                  <View style={s.favWrap}>
                    <Text style={s.label}>Preferred Captain (optional)</Text>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.favScroll}>
                      {favourites.map((fav) => {
                        const active = preferredRiderId === fav.riderId;
                        return (
                          <Pressable
                            key={fav.riderId}
                            onPress={() =>
                              setPreferredRiderId((prev) => (prev === fav.riderId ? '' : fav.riderId))
                            }
                            style={[s.favChip, active && s.favChipActive]}
                          >
                            <Star color={active ? '#071612' : '#F6D28B'} size={12} fill={active ? '#071612' : '#F6D28B'} />
                            <Text style={[s.favChipText, active && s.favChipTextActive]}>
                              {fav.riderName.split(' ')[0]}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </ScrollView>
                  </View>
                ) : null}

                {error ? <Text style={s.errorText}>{error}</Text> : null}

                <Pressable
                  disabled={busy || !pickup.trim() || !drop.trim() || days.length === 0}
                  onPress={() => void handleCreate()}
                  style={[
                    s.saveBtn,
                    (busy || !pickup.trim() || !drop.trim() || days.length === 0) && s.disabled,
                  ]}
                >
                  {busy ? (
                    <ActivityIndicator color="#071612" size="small" />
                  ) : (
                    <Text style={s.saveBtnText}>Save Commute Plan</Text>
                  )}
                </Pressable>
              </View>
            ) : null}

            {loading ? (
              <View style={s.center}>
                <ActivityIndicator color="#F6D28B" />
              </View>
            ) : plans.length === 0 ? (
              <View style={s.emptyCard}>
                <View style={s.emptyIcon}>
                  <Repeat color="#F6D28B" size={26} strokeWidth={2.2} />
                </View>
                <Text style={s.emptyTitle}>No recurring commutes yet</Text>
                <Text style={s.emptySub}>
                  Tap + to schedule your daily office or college ride with one-tap skip anytime.
                </Text>
              </View>
            ) : (
              plans.map((plan) => {
                const paused = plan.status === 'paused';
                const skippedToday = plan.skipDateLocal === todayIso;
                return (
                  <View key={plan.id} style={s.card}>
                    <View style={s.cardTop}>
                      <View style={s.timeBadge}>
                        <CalendarClock color="#F6D28B" size={13} />
                        <Text style={s.timeText}>{plan.timeLocal}</Text>
                      </View>
                      <View style={[s.statusPill, paused && s.statusPaused]}>
                        <Text style={[s.statusText, paused && s.statusTextPaused]}>
                          {skippedToday ? 'Skipped Today' : paused ? 'Paused' : 'Active'}
                        </Text>
                      </View>
                    </View>

                    <Text style={s.routeText} numberOfLines={1}>
                      {plan.pickup.address} → {plan.drop.address}
                    </Text>

                    <View style={s.miniDays}>
                      {DAY_LABELS.map((lbl, idx) => (
                        <View
                          key={idx}
                          style={[
                            s.miniDay,
                            plan.daysOfWeek.includes(idx) && s.miniDayOn,
                          ]}
                        >
                          <Text
                            style={[
                              s.miniDayTxt,
                              plan.daysOfWeek.includes(idx) && s.miniDayTxtOn,
                            ]}
                          >
                            {lbl}
                          </Text>
                        </View>
                      ))}
                    </View>

                    <View style={s.actions}>
                      <Pressable onPress={() => void handleTogglePause(plan)} style={s.actionBtn}>
                        {paused ? (
                          <Play color="#A7E8CC" size={13} />
                        ) : (
                          <Pause color="#F6D28B" size={13} />
                        )}
                        <Text style={s.actionTxt}>{paused ? 'Resume' : 'Pause'}</Text>
                      </Pressable>

                      <Pressable onPress={() => void handleSkipToday(plan)} style={s.actionBtn}>
                        <SkipForward color="#99F6E4" size={13} />
                        <Text style={s.actionTxt}>Skip Today</Text>
                      </Pressable>

                      <Pressable onPress={() => void handleCancel(plan.id)} style={s.delBtn}>
                        <Trash2 color="#FCA5A5" size={14} />
                      </Pressable>
                    </View>
                  </View>
                );
              })
            )}
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#071612' },
  safe: { flex: 1 },
  flex: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 20, paddingVertical: 14 },
  backBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerCopy: { flex: 1, gap: 2 },
  title: { fontFamily: fonts.extrabold, fontSize: 21, color: '#FFFFFF', letterSpacing: -0.4 },
  sub: { fontFamily: fonts.medium, fontSize: 12, color: 'rgba(167, 232, 204, 0.78)' },
  addBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: '#F6D28B', alignItems: 'center', justifyContent: 'center' },
  body: { padding: 20, gap: 12, flexGrow: 1, paddingBottom: 32 },
  formCard: {
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderRadius: 22,
    borderWidth: 1,
    borderColor: 'rgba(246, 210, 139, 0.28)',
    padding: 16,
    gap: 11,
  },
  formTitle: { fontFamily: fonts.extrabold, fontSize: 16, color: '#FFFFFF' },
  input: {
    height: 44,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
    backgroundColor: 'rgba(255,255,255,0.05)',
    paddingHorizontal: 12,
    fontFamily: fonts.semibold,
    fontSize: 13.5,
    color: '#FFFFFF',
  },
  rowGap: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  label: { fontFamily: fonts.bold, fontSize: 12, color: 'rgba(233, 245, 238, 0.8)' },
  timeInput: { width: 92, textAlign: 'center' },
  presetRow: { flexDirection: 'row', gap: 8 },
  presetChip: {
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: radii.full,
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  presetText: { fontFamily: fonts.bold, fontSize: 11, color: '#E9F5EE' },
  daysRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 6 },
  dayPill: {
    flex: 1,
    height: 36,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
    backgroundColor: 'rgba(255,255,255,0.04)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  dayPillActive: { backgroundColor: '#A7E8CC', borderColor: '#A7E8CC' },
  dayText: { fontFamily: fonts.bold, fontSize: 12, color: 'rgba(255,255,255,0.68)' },
  dayTextActive: { color: '#071612' },
  favWrap: { gap: 6 },
  favScroll: { gap: 8 },
  favChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: radii.full,
    borderWidth: 1,
    borderColor: 'rgba(246, 210, 139, 0.36)',
    backgroundColor: 'rgba(246, 210, 139, 0.1)',
  },
  favChipActive: { backgroundColor: '#F6D28B', borderColor: '#F6D28B' },
  favChipText: { fontFamily: fonts.bold, fontSize: 11.5, color: '#F6D28B' },
  favChipTextActive: { color: '#071612' },
  errorText: { fontFamily: fonts.semibold, fontSize: 12, color: '#FCA5A5' },
  saveBtn: { height: 46, borderRadius: 13, backgroundColor: '#A7E8CC', alignItems: 'center', justifyContent: 'center' },
  saveBtnText: { fontFamily: fonts.extrabold, fontSize: 14.5, color: '#071612' },
  disabled: { opacity: 0.42 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 60 },
  emptyCard: {
    backgroundColor: 'rgba(255,255,255,0.05)',
    borderRadius: 22,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
    padding: 26,
    alignItems: 'center',
    gap: 10,
    marginTop: 20,
  },
  emptyIcon: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: 'rgba(246, 210, 139, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(246, 210, 139, 0.3)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyTitle: { fontFamily: fonts.extrabold, fontSize: 17, color: '#FFFFFF' },
  emptySub: { fontFamily: fonts.medium, fontSize: 13, color: 'rgba(233, 245, 238, 0.68)', textAlign: 'center', lineHeight: 19 },
  card: {
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderRadius: 18,
    borderWidth: 1,
    borderColor: 'rgba(167, 232, 204, 0.2)',
    padding: 14,
    gap: 10,
  },
  cardTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  timeBadge: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  timeText: { fontFamily: fonts.extrabold, fontSize: 16, color: '#FFFFFF', fontVariant: ['tabular-nums'] },
  statusPill: { paddingHorizontal: 9, paddingVertical: 3, borderRadius: radii.full, backgroundColor: 'rgba(167, 232, 204, 0.16)' },
  statusPaused: { backgroundColor: 'rgba(246, 210, 139, 0.16)' },
  statusText: { fontFamily: fonts.bold, fontSize: 10.5, color: '#A7E8CC' },
  statusTextPaused: { color: '#F6D28B' },
  routeText: { fontFamily: fonts.semibold, fontSize: 13.5, color: '#E9F5EE' },
  miniDays: { flexDirection: 'row', gap: 5 },
  miniDay: { width: 22, height: 22, borderRadius: 6, backgroundColor: 'rgba(255,255,255,0.06)', alignItems: 'center', justifyContent: 'center' },
  miniDayOn: { backgroundColor: 'rgba(167, 232, 204, 0.22)' },
  miniDayTxt: { fontFamily: fonts.bold, fontSize: 9.5, color: 'rgba(255,255,255,0.4)' },
  miniDayTxtOn: { color: '#A7E8CC' },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 2 },
  actionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  actionTxt: { fontFamily: fonts.bold, fontSize: 11.5, color: '#FFFFFF' },
  delBtn: {
    marginLeft: 'auto',
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: 'rgba(239, 68, 68, 0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
