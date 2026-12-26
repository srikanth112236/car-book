import { Image } from 'expo-image';
import { StyleSheet, View } from 'react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';

const HERO_BG = require('../../../assets/auth/captain-auth-hero.jpg');

export function AuthHeroBackdrop() {
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <Image
        source={HERO_BG}
        style={styles.heroImg}
        contentFit="cover"
        contentPosition="top"
        transition={180}
      />
      <Svg style={StyleSheet.absoluteFill} width="100%" height="100%">
        <Defs>
          <LinearGradient id="heroScrim" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor="#04140E" stopOpacity="0.52" />
            <Stop offset="0.34" stopColor="#04140E" stopOpacity="0.18" />
            <Stop offset="0.58" stopColor="#04140E" stopOpacity="0.72" />
            <Stop offset="1" stopColor="#04140E" stopOpacity="0.96" />
          </LinearGradient>
        </Defs>
        <Rect x="0" y="0" width="100%" height="100%" fill="url(#heroScrim)" />
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  heroImg: {
    width: '100%',
    height: '62%',
  },
});
