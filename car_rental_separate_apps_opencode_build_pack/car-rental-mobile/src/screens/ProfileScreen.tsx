import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSession } from '../auth/SessionContext';
import { API_BASE } from '../api/client';

export function ProfileScreen() {
  const { user, signOut } = useSession();
  return (
    <View style={styles.container}>
      <View style={styles.card}>
        <Text style={styles.name}>{user?.name || 'Signed in'}</Text>
        <Text style={styles.row}>{user?.email || 'No email'}</Text>
        <Text style={styles.row}>
          Role: {user?.role || 'Unknown'} · Workspace: {user?.companyId || 'Unknown'}
        </Text>
      </View>
      <View style={styles.card}>
        <Text style={styles.label}>API endpoint</Text>
        <Text style={styles.mono}>{API_BASE}</Text>
        <Text style={styles.hint}>
          Set EXPO_PUBLIC_API_URL before bundling to point at your deployment. Android emulators reach the host
          machine at http://10.0.2.2:4100.
        </Text>
      </View>
      <Pressable accessibilityRole="button" onPress={signOut} style={({ pressed }) => [styles.button, pressed && styles.buttonPressed]}>
        <Text style={styles.buttonText}>Sign out</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f8fafc', padding: 16, gap: 12 },
  card: { backgroundColor: '#fff', borderRadius: 12, borderWidth: 1, borderColor: '#e2e8f0', padding: 14, gap: 4 },
  name: { fontSize: 18, fontWeight: '800', color: '#0f172a' },
  row: { fontSize: 13, color: '#475569' },
  label: { fontSize: 11, fontWeight: '700', textTransform: 'uppercase', color: '#64748b' },
  mono: { fontFamily: 'monospace', fontSize: 12, color: '#0f172a' },
  hint: { fontSize: 11, color: '#64748b', lineHeight: 16 },
  button: { borderRadius: 10, borderWidth: 1, borderColor: '#fecaca', backgroundColor: '#fef2f2', padding: 14, alignItems: 'center' },
  buttonPressed: { opacity: 0.7 },
  buttonText: { color: '#b91c1c', fontWeight: '700' },
});
