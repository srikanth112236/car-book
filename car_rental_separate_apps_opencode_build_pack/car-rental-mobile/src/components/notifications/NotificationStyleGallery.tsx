import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  ChevronRight,
  Clock,
  Gift,
  MessageSquare,
  ShieldAlert,
  Sparkles,
  Ticket,
  X,
} from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeInUp, FadeOutUp, useReducedMotion } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ASSETS_3D } from '../../constants/assets3d';
import { elevation, fonts, radii } from '../../theme/tokens';

export type BannerStylePreset = {
  id: string;
  num: string;
  name: string;
  tag: string;
  variant:
    | 'obsidian-3d'
    | 'island'
    | 'sos-rim'
    | 'gold-ticket'
    | 'driver-card'
    | 'light-stripe'
    | 'emerald-hero'
    | 'amber-delay'
    | 'parcel-otp'
    | 'pass-spot'
    | 'split-ribbon'
    | 'neon-radar'
    | 'pastel-mint'
    | 'midnight-info'
    | 'receipt-seal'
    | 'chat-reply'
    | 'streak-badge'
    | 'slim-bar';
};

export type ToastStylePreset = {
  id: string;
  num: string;
  name: string;
  variant: 'obsidian-pill' | 'light-chip' | 'accent-stripe' | 'micro-dot';
  text: string;
};

export const BANNER_PRESETS: BannerStylePreset[] = [
  { id: 'b1', num: '01', name: 'Obsidian 3D Glass', tag: 'Arrival', variant: 'obsidian-3d' },
  { id: 'b2', num: '02', name: 'Dynamic Island Pill', tag: 'Compact', variant: 'island' },
  { id: 'b3', num: '03', name: 'Crimson SOS Rim', tag: 'Urgent', variant: 'sos-rim' },
  { id: 'b4', num: '04', name: 'Gold Savings Ticket', tag: 'Savings', variant: 'gold-ticket' },
  { id: 'b5', num: '05', name: 'Driver Arrival Card', tag: 'Live Ride', variant: 'driver-card' },
  { id: 'b6', num: '06', name: 'Light Left-Stripe', tag: 'Clean', variant: 'light-stripe' },
  { id: 'b7', num: '07', name: 'Emerald Brand Hero', tag: 'Promo', variant: 'emerald-hero' },
  { id: 'b8', num: '08', name: 'Amber Delay Bar', tag: 'ETA', variant: 'amber-delay' },
  { id: 'b9', num: '09', name: 'Parcel OTP Handoff', tag: 'Delivery', variant: 'parcel-otp' },
  { id: 'b10', num: '10', name: 'Pass Spotlight 3D', tag: 'Offer', variant: 'pass-spot' },
  { id: 'b11', num: '11', name: 'Split Two-Tone Ribbon', tag: 'Editorial', variant: 'split-ribbon' },
  { id: 'b12', num: '12', name: 'Live Telemetry Pulse', tag: 'Searching', variant: 'neon-radar' },
  { id: 'b13', num: '13', name: 'Soft Pastel Mint', tag: 'Calm', variant: 'pastel-mint' },
  { id: 'b14', num: '14', name: 'Midnight Slate Info', tag: 'System', variant: 'midnight-info' },
  { id: 'b15', num: '15', name: 'Receipt Sealed Stamp', tag: 'Payment', variant: 'receipt-seal' },
  { id: 'b16', num: '16', name: 'Pilot Chat Reply', tag: 'Message', variant: 'chat-reply' },
  { id: 'b17', num: '17', name: 'Streak Milestone', tag: 'Loyalty', variant: 'streak-badge' },
  { id: 'b18', num: '18', name: 'Slim Action Bar', tag: 'Minimal', variant: 'slim-bar' },
];

export const TOAST_PRESETS: ToastStylePreset[] = [
  { id: 't1', num: 'T1', name: 'Dark Obsidian Pill', variant: 'obsidian-pill', text: 'Saved Home address' },
  { id: 't2', num: 'T2', name: 'Light Frosted Chip', variant: 'light-chip', text: 'Fare locked · 5 mins' },
  { id: 't3', num: 'T3', name: 'Left Accent Stripe', variant: 'accent-stripe', text: 'Pass discount −₹24 applied' },
  { id: 't4', num: 'T4', name: 'Minimal Micro-Dot', variant: 'micro-dot', text: 'Synced with server' },
];

export function BannerPreviewCard({
  preset,
  onDismiss,
}: {
  preset: BannerStylePreset;
  onDismiss?: () => void;
}) {
  const closeBtn = onDismiss ? (
    <Pressable onPress={onDismiss} hitSlop={8} style={styles.inlineClose}>
      <X color="#94A3B8" size={14} strokeWidth={2.5} />
    </Pressable>
  ) : null;

  switch (preset.variant) {
    case 'obsidian-3d':
      return (
        <View style={[styles.base, styles.obsidian]}>
          <Image source={ASSETS_3D.vehicles.BIKE} style={styles.img40} contentFit="contain" />
          <View style={styles.copy}>
            <Text style={styles.eyebrowMint}>ARRIVING NOW</Text>
            <Text style={styles.titleWhite}>Bike TS 09 AB 4421</Text>
            <Text style={styles.subMint}>Gate 2 · Share PIN 4829</Text>
          </View>
          <View style={styles.etaBadge}><Text style={styles.etaText}>1m</Text></View>
          {closeBtn}
        </View>
      );
    case 'island':
      return (
        <View style={styles.islandWrap}>
          <View style={styles.islandPill}>
            <View style={styles.liveDot} />
            <Text style={styles.islandText}>Pilot arriving · 2 min</Text>
            <Text style={styles.islandCode}>4829</Text>
          </View>
        </View>
      );
    case 'sos-rim':
      return (
        <View style={[styles.base, styles.sosBg]}>
          <View style={styles.sosIcon}><ShieldAlert color="#FCA5A5" size={18} strokeWidth={2.5} /></View>
          <View style={styles.copy}>
            <Text style={styles.eyebrowRed}>EMERGENCY ALERT</Text>
            <Text style={styles.titleWhite}>SOS Safety Active</Text>
            <Text style={styles.subRed}>Live GPS shared with desk</Text>
          </View>
          <View style={styles.call112}><Text style={styles.call112Text}>112</Text></View>
        </View>
      );
    case 'gold-ticket':
      return (
        <View style={[styles.base, styles.ticketBg]}>
          <Image source={ASSETS_3D.utility.gift} style={styles.img36} contentFit="contain" />
          <View style={styles.copy}>
            <Text style={styles.eyebrowGold}>INSTANT SAVINGS</Text>
            <Text style={styles.titleDark}>You saved ₹32 today!</Text>
            <Text style={styles.subDark}>Pass discount applied</Text>
          </View>
          <Text style={styles.saveBig}>−₹32</Text>
        </View>
      );
    case 'driver-card':
      return (
        <View style={[styles.base, styles.whiteCard]}>
          <View style={styles.driverAvatar}><Text style={styles.driverInit}>RK</Text></View>
          <View style={styles.copy}>
            <Text style={styles.titleDark}>Ravi Kumar · ★ 4.9</Text>
            <Text style={styles.subDark}>Honda Activa · TS 09 AB 4421</Text>
          </View>
          <View style={styles.pinChip}><Text style={styles.pinText}>4829</Text></View>
        </View>
      );
    case 'light-stripe':
      return (
        <View style={[styles.base, styles.whiteCard, styles.leftStripe]}>
          <CheckCircle2 color="#059669" size={20} strokeWidth={2.4} />
          <View style={styles.copy}>
            <Text style={styles.titleDark}>Ride Confirmed</Text>
            <Text style={styles.subDark}>Pickup at Hitec City Gate 2</Text>
          </View>
          {closeBtn}
        </View>
      );
    case 'emerald-hero':
      return (
        <View style={[styles.base, styles.emeraldBg]}>
          <Sparkles color="#051610" size={18} strokeWidth={2.5} />
          <View style={styles.copy}>
            <Text style={styles.titleObsidian}>Kwiqdo Pass Active</Text>
            <Text style={styles.subObsidian}>₹0 fee + 10% off every ride</Text>
          </View>
          <View style={styles.darkCta}><Text style={styles.darkCtaText}>VIEW</Text></View>
        </View>
      );
    case 'amber-delay':
      return (
        <View style={[styles.base, styles.amberBg]}>
          <AlertTriangle color="#FCD34D" size={18} strokeWidth={2.4} />
          <View style={styles.copy}>
            <Text style={styles.eyebrowGold}>TRAFFIC DELAY</Text>
            <Text style={styles.titleWhite}>ETA updated (+2 min)</Text>
            <View style={styles.miniTrack}><View style={styles.miniFill} /></View>
          </View>
          <Clock color="#FCD34D" size={16} />
        </View>
      );
    case 'parcel-otp':
      return (
        <View style={[styles.base, styles.whiteCard]}>
          <Image source={ASSETS_3D.services.parcel} style={styles.img38} contentFit="contain" />
          <View style={styles.copy}>
            <Text style={styles.eyebrowEmerald}>PARCEL HANDOFF</Text>
            <Text style={styles.titleDark}>Order #WH-882 Out for drop</Text>
            <Text style={styles.subDark}>Share OTP on delivery</Text>
          </View>
          <View style={styles.otpBox}><Text style={styles.otpText}>7219</Text></View>
        </View>
      );
    case 'pass-spot':
      return (
        <View style={[styles.base, styles.obsidian]}>
          <Image
            source={ASSETS_3D.utility.ridePass ?? ASSETS_3D.services.pass}
            style={styles.img38}
            contentFit="contain"
          />
          <View style={styles.copy}>
            <Text style={styles.eyebrowGold}>LIMITED OFFER</Text>
            <Text style={styles.titleWhite}>7-day Pass Trial</Text>
            <Text style={styles.subMint}>Try all perks for ₹1</Text>
          </View>
          <View style={styles.mintCta}><Text style={styles.mintCtaText}>TRY ₹1</Text></View>
        </View>
      );
    case 'split-ribbon':
      return (
        <View style={styles.splitWrap}>
          <View style={styles.splitLeft}>
            <Ticket color="#9FFDD3" size={18} strokeWidth={2.4} />
          </View>
          <View style={styles.splitRight}>
            <Text style={styles.titleDark}>Fare Locked · ₹84</Text>
            <Text style={styles.subDark}>Protected from surge for 5 mins</Text>
          </View>
        </View>
      );
    case 'neon-radar':
      return (
        <View style={[styles.base, styles.obsidian]}>
          <View style={styles.radarRing}><View style={styles.radarCore} /></View>
          <View style={styles.copy}>
            <Text style={styles.titleWhite}>Matching nearby pilot…</Text>
            <Text style={styles.subMint}>3 bikes &amp; 2 autos in range</Text>
          </View>
        </View>
      );
    case 'pastel-mint':
      return (
        <View style={[styles.base, styles.pastelBg]}>
          <Gift color="#047857" size={18} strokeWidth={2.4} />
          <View style={styles.copy}>
            <Text style={styles.titleDark}>Referral bonus unlocked!</Text>
            <Text style={styles.subDark}>Friend completed their 1st ride</Text>
          </View>
          <ChevronRight color="#047857" size={17} />
        </View>
      );
    case 'midnight-info':
      return (
        <View style={[styles.base, styles.midnightBg]}>
          <Bell color="#93C5FD" size={18} strokeWidth={2.3} />
          <View style={styles.copy}>
            <Text style={styles.eyebrowBlue}>SCHEDULED RIDE</Text>
            <Text style={styles.titleWhite}>Airport pickup at 06:30 AM</Text>
            <Text style={styles.subBlue}>Reminder set 30 min prior</Text>
          </View>
        </View>
      );
    case 'receipt-seal':
      return (
        <View style={[styles.base, styles.whiteCard]}>
          <View style={styles.sealCircle}>
            <CheckCircle2 color="#FFFFFF" size={16} strokeWidth={2.6} />
          </View>
          <View style={styles.copy}>
            <Text style={styles.titleDark}>Payment Paid · UPI</Text>
            <Text style={styles.subDark}>GST receipt ready to download</Text>
          </View>
          <Text style={styles.amountDark}>₹148</Text>
        </View>
      );
    case 'chat-reply':
      return (
        <View style={[styles.base, styles.obsidian]}>
          <View style={styles.chatIcon}><MessageSquare color="#9FFDD3" size={16} strokeWidth={2.3} /></View>
          <View style={styles.copy}>
            <Text style={styles.eyebrowMint}>RAVI (CAPTAIN)</Text>
            <Text style={styles.titleWhite} numberOfLines={1}>“I’m near the blue gate!”</Text>
          </View>
          <View style={styles.replyPill}><Text style={styles.replyText}>Reply</Text></View>
        </View>
      );
    case 'streak-badge':
      return (
        <View style={[styles.base, styles.ticketBg]}>
          <Image source={ASSETS_3D.mascot.referral} style={styles.img36} contentFit="contain" />
          <View style={styles.copy}>
            <Text style={styles.eyebrowGold}>MILESTONE</Text>
            <Text style={styles.titleDark}>5-Ride Streak Hit!</Text>
            <Text style={styles.subDark}>Unlocked Silver Tier perks</Text>
          </View>
          <Sparkles color="#D97706" size={18} />
        </View>
      );
    case 'slim-bar':
      return (
        <View style={[styles.slimBar]}>
          <View style={styles.liveDot} />
          <Text style={styles.slimText} numberOfLines={1}>Trip live · 14 min to drop</Text>
          <ChevronRight color="#9FFDD3" size={15} />
        </View>
      );
  }
}

export function ToastPreviewChip({ preset }: { preset: ToastStylePreset }) {
  if (preset.variant === 'light-chip') {
    return (
      <View style={styles.toastLight}>
        <CheckCircle2 color="#059669" size={15} strokeWidth={2.5} />
        <Text style={styles.toastLightText}>{preset.text}</Text>
      </View>
    );
  }
  if (preset.variant === 'accent-stripe') {
    return (
      <View style={styles.toastStripe}>
        <Sparkles color="#059669" size={15} strokeWidth={2.4} />
        <Text style={styles.toastLightText}>{preset.text}</Text>
      </View>
    );
  }
  if (preset.variant === 'micro-dot') {
    return (
      <View style={styles.toastMicro}>
        <View style={styles.liveDot} />
        <Text style={styles.toastMicroText}>{preset.text}</Text>
      </View>
    );
  }
  return (
    <View style={styles.toastDark}>
      <CheckCircle2 color="#9FFDD3" size={15} strokeWidth={2.5} />
      <Text style={styles.toastDarkText}>{preset.text}</Text>
    </View>
  );
}

let previewBannerListeners = new Set<(preset: BannerStylePreset | null) => void>();
let previewToastListeners = new Set<(preset: ToastStylePreset | null) => void>();

export function showPreviewBanner(preset: BannerStylePreset | null) {
  previewBannerListeners.forEach((fn) => fn(preset));
}

export function showPreviewToast(preset: ToastStylePreset | null) {
  previewToastListeners.forEach((fn) => fn(preset));
}

/**
 * Mounted once at root (_layout.tsx) so tapped gallery previews always appear
 * at the very top of the device screen over ANY screen or ScrollView position.
 */
export function GlobalStylePreviewHost() {
  const insets = useSafeAreaInsets();
  const reduceMotion = useReducedMotion();
  const [previewBanner, setPreviewBanner] = useState<BannerStylePreset | null>(null);
  const [previewToast, setPreviewToast] = useState<ToastStylePreset | null>(null);

  useEffect(() => {
    let bannerTimer: ReturnType<typeof setTimeout> | null = null;
    let toastTimer: ReturnType<typeof setTimeout> | null = null;

    const onBanner = (preset: BannerStylePreset | null) => {
      setPreviewToast(null);
      setPreviewBanner(preset);
      if (bannerTimer) clearTimeout(bannerTimer);
      if (preset) bannerTimer = setTimeout(() => setPreviewBanner(null), 4000);
    };
    const onToast = (preset: ToastStylePreset | null) => {
      setPreviewBanner(null);
      setPreviewToast(preset);
      if (toastTimer) clearTimeout(toastTimer);
      if (preset) toastTimer = setTimeout(() => setPreviewToast(null), 2600);
    };

    previewBannerListeners.add(onBanner);
    previewToastListeners.add(onToast);
    return () => {
      previewBannerListeners.delete(onBanner);
      previewToastListeners.delete(onToast);
      if (bannerTimer) clearTimeout(bannerTimer);
      if (toastTimer) clearTimeout(toastTimer);
    };
  }, []);

  if (!previewBanner && !previewToast) return null;

  return (
    <View
      pointerEvents="box-none"
      style={[
        previewBanner ? styles.globalBannerWrap : styles.globalToastWrap,
        { top: Math.max(insets.top, 10) + 6 },
      ]}
    >
      {previewBanner ? (
        <Animated.View
          key={previewBanner.id}
          entering={reduceMotion ? undefined : FadeInUp.springify().damping(18).stiffness(210)}
          exiting={reduceMotion ? undefined : FadeOutUp.duration(180)}
        >
          <BannerPreviewCard
            preset={previewBanner}
            onDismiss={() => setPreviewBanner(null)}
          />
        </Animated.View>
      ) : previewToast ? (
        <Animated.View
          key={previewToast.id}
          entering={reduceMotion ? undefined : FadeInUp.duration(220)}
          exiting={reduceMotion ? undefined : FadeOutUp.duration(180)}
        >
          <ToastPreviewChip preset={previewToast} />
        </Animated.View>
      ) : null}
    </View>
  );
}

export function NotificationStyleGallery() {
  return (
    <View style={styles.galleryRoot}>
      <Text style={styles.groupHeading}>4 NORMAL TOAST STYLES (TAP TO PREVIEW LIVE)</Text>
      <View style={styles.toastGrid}>
        {TOAST_PRESETS.map((preset) => (
          <Pressable
            key={preset.id}
            onPress={() => {
              void Haptics.selectionAsync().catch(() => undefined);
              showPreviewToast(preset);
            }}
            style={({ pressed }) => [styles.itemWrap, pressed && styles.pressed]}
          >
            <View style={styles.labelRow}>
              <Text style={styles.numText}>{preset.num}</Text>
              <Text style={styles.itemTitle}>{preset.name}</Text>
            </View>
            <View style={styles.centerPreview}>
              <ToastPreviewChip preset={preset} />
            </View>
          </Pressable>
        ))}
      </View>

      <Text style={styles.groupHeading}>18 BANNER STYLES (TAP ANY TO DROP FROM TOP)</Text>
      <View style={styles.bannerList}>
        {BANNER_PRESETS.map((preset) => (
          <Pressable
            key={preset.id}
            onPress={() => {
              void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
              showPreviewBanner(preset);
            }}
            style={({ pressed }) => [styles.bannerItem, pressed && styles.pressed]}
          >
            <View style={styles.labelRow}>
              <Text style={styles.numText}>#{preset.num}</Text>
              <Text style={styles.itemTitle}>{preset.name}</Text>
              <View style={styles.tagPill}>
                <Text style={styles.tagText}>{preset.tag}</Text>
              </View>
            </View>
            <BannerPreviewCard preset={preset} />
          </Pressable>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  galleryRoot: { gap: 10 },
  groupHeading: {
    fontFamily: fonts.bold,
    fontSize: 10,
    letterSpacing: 0.7,
    color: '#64748B',
    marginTop: 4,
  },
  toastGrid: { gap: 8 },
  bannerList: { gap: 10 },
  itemWrap: {
    backgroundColor: '#FFFFFF',
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 10,
    gap: 8,
  },
  bannerItem: { gap: 6 },
  labelRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  numText: {
    fontFamily: fonts.extrabold,
    fontSize: 10.5,
    color: '#059669',
    fontVariant: ['tabular-nums'],
  },
  itemTitle: { flex: 1, fontFamily: fonts.bold, fontSize: 12, color: '#0F172A' },
  tagPill: {
    backgroundColor: '#ECFDF5',
    borderRadius: radii.full,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  tagText: { fontFamily: fonts.bold, fontSize: 9.5, color: '#065F46' },
  centerPreview: { alignItems: 'flex-start' },
  pressed: { opacity: 0.85, transform: [{ scale: 0.99 }] },
  globalBannerWrap: { position: 'absolute', left: 16, right: 16, zIndex: 1100 },
  globalToastWrap: { position: 'absolute', left: 16, right: 16, alignItems: 'center', zIndex: 1100 },
  inlineClose: { padding: 4 },

  // Shared banner shapes
  base: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderRadius: 18,
    paddingHorizontal: 12,
    paddingVertical: 11,
    ...elevation.floating,
  },
  copy: { flex: 1, gap: 1 },
  obsidian: { backgroundColor: '#051610', borderWidth: 1, borderColor: 'rgba(159,253,211,0.28)' },
  sosBg: { backgroundColor: '#1F090A', borderWidth: 1.5, borderColor: '#EF4444' },
  ticketBg: {
    backgroundColor: '#FFFBEB',
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: '#F59E0B',
  },
  whiteCard: { backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#E2E8F0' },
  leftStripe: { borderLeftWidth: 4, borderLeftColor: '#059669' },
  emeraldBg: { backgroundColor: '#9FFDD3', borderWidth: 1, borderColor: '#34D399' },
  amberBg: { backgroundColor: '#1A1407', borderWidth: 1, borderColor: 'rgba(251,191,36,0.45)' },
  pastelBg: { backgroundColor: '#ECFDF5', borderWidth: 1, borderColor: '#A7F3D0' },
  midnightBg: { backgroundColor: '#0F172A', borderWidth: 1, borderColor: 'rgba(147,197,253,0.35)' },

  img40: { width: 40, height: 40, borderRadius: 10 },
  img38: { width: 38, height: 38, borderRadius: 10 },
  img36: { width: 36, height: 36, borderRadius: 10 },

  eyebrowMint: { fontFamily: fonts.extrabold, fontSize: 9, letterSpacing: 0.7, color: '#9FFDD3' },
  eyebrowRed: { fontFamily: fonts.extrabold, fontSize: 9, letterSpacing: 0.7, color: '#FCA5A5' },
  eyebrowGold: { fontFamily: fonts.extrabold, fontSize: 9, letterSpacing: 0.7, color: '#D97706' },
  eyebrowEmerald: { fontFamily: fonts.extrabold, fontSize: 9, letterSpacing: 0.7, color: '#059669' },
  eyebrowBlue: { fontFamily: fonts.extrabold, fontSize: 9, letterSpacing: 0.7, color: '#93C5FD' },

  titleWhite: { fontFamily: fonts.extrabold, fontSize: 13.5, color: '#FFFFFF' },
  titleDark: { fontFamily: fonts.extrabold, fontSize: 13.5, color: '#0F172A' },
  titleObsidian: { fontFamily: fonts.extrabold, fontSize: 13.5, color: '#051610' },
  subMint: { fontFamily: fonts.medium, fontSize: 11, color: '#A7F3D0' },
  subRed: { fontFamily: fonts.medium, fontSize: 11, color: '#FECACA' },
  subDark: { fontFamily: fonts.medium, fontSize: 11, color: '#64748B' },
  subObsidian: { fontFamily: fonts.semibold, fontSize: 11, color: '#065F46' },
  subBlue: { fontFamily: fonts.medium, fontSize: 11, color: '#BFDBFE' },

  etaBadge: {
    backgroundColor: '#9FFDD3',
    borderRadius: 10,
    paddingHorizontal: 9,
    paddingVertical: 6,
  },
  etaText: { fontFamily: fonts.extrabold, fontSize: 12.5, color: '#051610', fontVariant: ['tabular-nums'] },
  islandWrap: { alignItems: 'center' },
  islandPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#000000',
    borderRadius: radii.full,
    paddingHorizontal: 14,
    paddingVertical: 9,
    ...elevation.floating,
  },
  liveDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: '#34D399' },
  islandText: { fontFamily: fonts.bold, fontSize: 12, color: '#FFFFFF' },
  islandCode: { fontFamily: fonts.extrabold, fontSize: 12, color: '#9FFDD3', fontVariant: ['tabular-nums'] },
  sosIcon: {
    width: 34,
    height: 34,
    borderRadius: 11,
    backgroundColor: 'rgba(239,68,68,0.22)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  call112: { backgroundColor: '#DC2626', borderRadius: radii.full, paddingHorizontal: 12, paddingVertical: 6 },
  call112Text: { fontFamily: fonts.extrabold, fontSize: 12, color: '#FFFFFF' },
  saveBig: { fontFamily: fonts.extrabold, fontSize: 18, color: '#B45309', fontVariant: ['tabular-nums'] },
  driverAvatar: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#051610',
    alignItems: 'center',
    justifyContent: 'center',
  },
  driverInit: { fontFamily: fonts.extrabold, fontSize: 13, color: '#9FFDD3' },
  pinChip: { backgroundColor: '#ECFDF5', borderRadius: 8, paddingHorizontal: 8, paddingVertical: 5 },
  pinText: { fontFamily: fonts.extrabold, fontSize: 12, color: '#065F46', fontVariant: ['tabular-nums'] },
  darkCta: { backgroundColor: '#051610', borderRadius: radii.full, paddingHorizontal: 11, paddingVertical: 6 },
  darkCtaText: { fontFamily: fonts.extrabold, fontSize: 10.5, color: '#9FFDD3' },
  mintCta: { backgroundColor: '#9FFDD3', borderRadius: radii.full, paddingHorizontal: 11, paddingVertical: 6 },
  mintCtaText: { fontFamily: fonts.extrabold, fontSize: 10.5, color: '#051610' },
  miniTrack: { height: 4, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.16)', marginTop: 4, overflow: 'hidden' },
  miniFill: { height: '100%', width: '62%', backgroundColor: '#FCD34D', borderRadius: 2 },
  otpBox: { backgroundColor: '#051610', borderRadius: 8, paddingHorizontal: 9, paddingVertical: 6 },
  otpText: { fontFamily: fonts.extrabold, fontSize: 12, color: '#9FFDD3', fontVariant: ['tabular-nums'] },
  splitWrap: {
    flexDirection: 'row',
    borderRadius: 16,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    ...elevation.floating,
  },
  splitLeft: { width: 48, backgroundColor: '#051610', alignItems: 'center', justifyContent: 'center' },
  splitRight: { flex: 1, backgroundColor: '#FFFFFF', paddingHorizontal: 12, paddingVertical: 10, gap: 1 },
  radarRing: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: 'rgba(52,211,153,0.2)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  radarCore: { width: 10, height: 10, borderRadius: 5, backgroundColor: '#34D399' },
  sealCircle: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#059669',
    alignItems: 'center',
    justifyContent: 'center',
  },
  amountDark: { fontFamily: fonts.extrabold, fontSize: 15, color: '#051610', fontVariant: ['tabular-nums'] },
  chatIcon: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: 'rgba(159,253,211,0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  replyPill: {
    backgroundColor: 'rgba(159,253,211,0.18)',
    borderRadius: radii.full,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  replyText: { fontFamily: fonts.bold, fontSize: 11, color: '#9FFDD3' },
  slimBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#051610',
    borderRadius: radii.full,
    paddingHorizontal: 14,
    paddingVertical: 10,
    ...elevation.floating,
  },
  slimText: { flex: 1, fontFamily: fonts.bold, fontSize: 12.5, color: '#FFFFFF' },

  // Toast variants
  toastDark: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    backgroundColor: '#051610',
    borderRadius: radii.full,
    paddingHorizontal: 13,
    paddingVertical: 8,
    ...elevation.floating,
  },
  toastDarkText: { fontFamily: fonts.bold, fontSize: 12, color: '#FFFFFF' },
  toastLight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: radii.full,
    paddingHorizontal: 13,
    paddingVertical: 8,
  },
  toastLightText: { fontFamily: fonts.bold, fontSize: 12, color: '#0F172A' },
  toastStripe: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderLeftWidth: 4,
    borderLeftColor: '#059669',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  toastMicro: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#111827',
    borderRadius: radii.full,
    paddingHorizontal: 11,
    paddingVertical: 6,
  },
  toastMicroText: { fontFamily: fonts.semibold, fontSize: 11.5, color: '#E2E8F0' },
});
