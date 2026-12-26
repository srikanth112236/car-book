import { router } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';
import { useCaptainKycStatus } from '../hooks/useCaptainKycStatus';
import { bankBadge, identityBadge } from '../lib/kyc-view';
import { StatusPill } from './ui/Primitives';

/**
 * Compact KYC/payout verification badge for payout, milestone and
 * Free-Day screens. Reads only safe status fields (no raw identifiers).
 */
export function PayoutVerificationBadge({
  onPress,
  showIdentity = false,
}: {
  onPress?: () => void;
  showIdentity?: boolean;
}) {
  const { data: status } = useCaptainKycStatus();
  if (!status) return null;
  const identity = identityBadge(status);
  const bank = bankBadge(status);
  const open = onPress ?? (() => router.push('/kyc'));
  return (
    <View style={styles.row}>
      {showIdentity ? <StatusPill label={identity.label} tone={identity.tone} /> : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${bank.label}. Open KYC and payout verification`}
        onPress={open}
      >
        <StatusPill label={bank.label} tone={bank.tone} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' },
});
