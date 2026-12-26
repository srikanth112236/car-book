import QRCode from 'qrcode';
import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Path, Rect } from 'react-native-svg';

type Props = {
  value: string;
  size?: number;
  quietZone?: number;
};

/**
 * Pure SVG QR code renderer (works in Expo Go, zero native QR deps).
 */
export function UpiQrCode({ value, size = 180, quietZone = 2 }: Props) {
  const pathData = useMemo(() => {
    const clean = String(value || '').trim();
    if (!clean) return null;
    try {
      const qr = QRCode.create(clean, { errorCorrectionLevel: 'M' });
      const count = qr.modules.size;
      const total = count + quietZone * 2;
      const parts: string[] = [];
      for (let r = 0; r < count; r += 1) {
        for (let c = 0; c < count; c += 1) {
          if (qr.modules.get(r, c)) {
            parts.push(`M${c + quietZone},${r + quietZone}h1v1h-1z`);
          }
        }
      }
      return { total, d: parts.join('') };
    } catch {
      return null;
    }
  }, [value, quietZone]);

  if (!pathData) return null;

  return (
    <View style={[styles.wrap, { width: size, height: size }]}>
      <Svg width={size} height={size} viewBox={`0 0 ${pathData.total} ${pathData.total}`}>
        <Rect x={0} y={0} width={pathData.total} height={pathData.total} fill="#FFFFFF" />
        <Path d={pathData.d} fill="#111815" />
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    borderRadius: 12,
    overflow: 'hidden',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#DCE4DE',
  },
});
