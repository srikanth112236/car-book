import { useQueryClient } from '@tanstack/react-query';
import NetInfo from '@react-native-community/netinfo';
import { CloudOff, RefreshCw, Trash2 } from 'lucide-react-native';
import { useCallback, useEffect, useState } from 'react';
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { flushCustomerOfflineActions } from '../lib/customerOfflineActions';
import {
  discardFailedOfflineActions,
  loadOfflineQueue,
  retryFailedOfflineActions,
  subscribeOfflineQueue,
} from '../lib/offlineQueue';
import { countOfflineQueue, type OfflineQueueAction } from '../lib/offline-queue-rules';
import { colors, elevation, fonts, radii } from '../theme/tokens';

const p = colors.light;

export function OfflineQueueBanner() {
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const [rows, setRows] = useState<OfflineQueueAction[]>([]);
  const [online, setOnline] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const next = await loadOfflineQueue();
    setRows(next);
  }, []);

  const runFlush = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    try {
      const result = await flushCustomerOfflineActions();
      if (result.synced > 0) {
        setMessage(`${result.synced} saved action${result.synced === 1 ? '' : 's'} synced.`);
        void queryClient.invalidateQueries();
      } else if (result.firstError) {
        setMessage(result.firstError);
      }
      await refresh();
    } catch (error: any) {
      setMessage(String(error?.message || 'Saved actions could not sync.'));
    } finally {
      setBusy(false);
    }
  }, [busy, queryClient, refresh]);

  useEffect(() => {
    void loadOfflineQueue().then(setRows);
    const unsubscribe = subscribeOfflineQueue(setRows);
    const netSub = NetInfo.addEventListener((state) => {
      const connected = state.isConnected !== false;
      setOnline(connected);
      if (connected) {
        void loadOfflineQueue().then((next) => {
          if (countOfflineQueue(next).pending > 0) void runFlush();
        });
      }
    });
    const appSub = AppState.addEventListener('change', (next) => {
      if (next === 'active') {
        void loadOfflineQueue().then((queued) => {
          if (countOfflineQueue(queued).pending > 0) void runFlush();
        });
      }
    });
    return () => {
      unsubscribe();
      netSub();
      appSub.remove();
    };
  }, [refresh, runFlush]);

  const counts = countOfflineQueue(rows);
  if (counts.total === 0) return null;
  const failedRows = rows.filter((row) => row.status === 'failed');
  const firstError = failedRows.find((row) => row.lastError)?.lastError;

  return (
    <View
      accessibilityLiveRegion="polite"
      style={[styles.banner, { top: insets.top + 58 }]}
      testID="customer-offline-queue-banner"
    >
      <View style={styles.row}>
        <CloudOff color="#92400E" size={16} strokeWidth={2.3} />
        <View style={styles.copy}>
          <Text style={styles.title}>
            {counts.pending > 0
              ? `${counts.pending} saved action${counts.pending === 1 ? '' : 's'} waiting to sync`
              : `${counts.failed} saved action${counts.failed === 1 ? '' : 's'} need review`}
          </Text>
          <Text style={styles.sub}>
            {online
              ? 'Saved actions replay with the same Idempotency-Key. Ride state stays server-verified.'
              : 'You are offline. Saved actions stay on this device and replay when you reconnect.'}
          </Text>
          {failedRows.length > 0 && counts.pending > 0 ? (
            <Text style={styles.sub}>
              {counts.failed} failed action{counts.failed === 1 ? '' : 's'} need review.
            </Text>
          ) : null}
          {firstError ? <Text style={styles.error}>{firstError}</Text> : null}
          {message ? <Text style={styles.message}>{message}</Text> : null}
        </View>
      </View>
      <View style={styles.actions}>
        {counts.pending > 0 ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Sync saved actions now"
            disabled={busy}
            onPress={() => void runFlush()}
            style={({ pressed }) => [styles.btn, (busy || pressed) && styles.btnPressed]}
          >
            <RefreshCw color="#92400E" size={13} strokeWidth={2.4} />
            <Text style={styles.btnText}>{busy ? 'Syncing...' : 'Sync now'}</Text>
          </Pressable>
        ) : null}
        {counts.failed > 0 ? (
          <>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Retry failed saved actions"
              disabled={busy}
              onPress={() => void retryFailedOfflineActions().then(refresh)}
              style={({ pressed }) => [styles.btn, pressed && styles.btnPressed]}
            >
              <Text style={styles.btnText}>Retry failed</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Discard failed saved actions"
              disabled={busy}
              onPress={() => void discardFailedOfflineActions().then(refresh)}
              style={({ pressed }) => [styles.btnDanger, pressed && styles.btnPressed]}
            >
              <Trash2 color="#B91C1C" size={13} strokeWidth={2.4} />
              <Text style={styles.btnDangerText}>Discard</Text>
            </Pressable>
          </>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    position: 'absolute',
    left: 12,
    right: 12,
    zIndex: 999,
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: radii.lg,
    padding: 10,
    gap: 8,
    ...elevation.floating,
  },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  copy: { flex: 1, gap: 2 },
  title: { fontFamily: fonts.bold, fontSize: 12.5, color: '#92400E' },
  sub: { fontFamily: fonts.medium, fontSize: 10.5, lineHeight: 14, color: '#92400E' },
  error: { fontFamily: fonts.semibold, fontSize: 10.5, color: '#B91C1C' },
  message: { fontFamily: fonts.semibold, fontSize: 10.5, color: p.primary },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  btn: {
    minHeight: 36,
    paddingHorizontal: 10,
    borderRadius: radii.full,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#FDE68A',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  btnDanger: {
    minHeight: 36,
    paddingHorizontal: 10,
    borderRadius: radii.full,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#FECACA',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  btnPressed: { opacity: 0.65 },
  btnText: { fontFamily: fonts.bold, fontSize: 11, color: '#92400E' },
  btnDangerText: { fontFamily: fonts.bold, fontSize: 11, color: '#B91C1C' },
});
