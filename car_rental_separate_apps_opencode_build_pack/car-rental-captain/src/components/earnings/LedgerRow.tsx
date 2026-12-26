import { ArrowDownLeft, ArrowUpRight } from 'lucide-react-native';
import { memo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { formatInrPaise } from '../../../../wheelhouse-shared';
import { colors, fonts, radii } from '../../theme/tokens';

const p = colors.light;

export type LedgerEntryItem = {
  entryId: string;
  type: string;
  label?: string;
  amountPaise: number;
  balanceAfterPaise?: number;
  description?: string;
  occurredAt: string;
};

function formatTitle(raw: string): string {
  const cleaned = raw.replace(/_/g, ' ').trim().toLowerCase();
  return cleaned.replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function formatSignedPaise(paise: number): string {
  const prefix = paise > 0 ? '+' : paise < 0 ? '-' : '';
  return `${prefix}${formatInrPaise(Math.abs(paise))}`;
}

export const LedgerRow = memo(function LedgerRow({ item }: { item: LedgerEntryItem }) {
  const isDebit = item.amountPaise < 0;

  return (
    <View style={styles.row}>
      <View style={[styles.iconWrap, isDebit ? styles.iconDebit : styles.iconCredit]}>
        {isDebit ? (
          <ArrowUpRight color="#B91C1C" size={17} strokeWidth={2.3} />
        ) : (
          <ArrowDownLeft color={p.primary} size={17} strokeWidth={2.3} />
        )}
      </View>

      <View style={styles.body}>
        <Text style={styles.title} numberOfLines={1}>
          {formatTitle(item.label ?? item.type)}
        </Text>
        {item.description ? (
          <Text style={styles.desc} numberOfLines={1}>
            {item.description}
          </Text>
        ) : null}
        <Text style={styles.time} numberOfLines={1}>
          {new Date(item.occurredAt).toLocaleString('en-IN')}
        </Text>
      </View>

      <View style={styles.right}>
        <Text style={[styles.amount, isDebit && styles.amountDebit]}>
          {formatSignedPaise(item.amountPaise)}
        </Text>
        {typeof item.balanceAfterPaise === 'number' ? (
          <Text style={styles.balance}>Bal {formatInrPaise(item.balanceAfterPaise)}</Text>
        ) : null}
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    backgroundColor: p.surfaceContainerLowest,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#EEF2EF',
  },
  iconWrap: {
    width: 38,
    height: 38,
    borderRadius: radii.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconCredit: { backgroundColor: '#ECFDF5' },
  iconDebit: { backgroundColor: '#FEF2F2' },
  body: { flex: 1, gap: 1 },
  title: { fontFamily: fonts.bold, fontSize: 13.5, color: p.onBackground },
  desc: { fontFamily: fonts.medium, fontSize: 11.5, color: p.onSurfaceVariant },
  time: { fontFamily: fonts.regular, fontSize: 11, color: p.outline },
  right: { alignItems: 'flex-end', gap: 2 },
  amount: {
    fontFamily: fonts.extrabold,
    fontSize: 14.5,
    color: p.primary,
    fontVariant: ['tabular-nums'],
  },
  amountDebit: { color: '#B91C1C' },
  balance: {
    fontFamily: fonts.medium,
    fontSize: 11,
    color: p.onSurfaceVariant,
    fontVariant: ['tabular-nums'],
  },
});
