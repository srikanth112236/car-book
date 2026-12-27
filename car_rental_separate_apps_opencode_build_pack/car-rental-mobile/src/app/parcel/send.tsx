import { useMutation, useQueryClient } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { router, useLocalSearchParams } from 'expo-router';
import {
  ArrowLeft,
  ArrowLeftRight,
  CheckCircle2,
  ChevronRight,
  Info,
  MapPin,
  Minus,
  Phone,
  Plus,
  ShieldCheck,
  Snowflake,
  Sparkles,
  User,
  X,
} from 'lucide-react-native';
import { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import Animated, { FadeInDown, FadeInUp } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api, DEFAULT_COMPANY_ID, newIdempotencyKey } from '../../api/client';
import { formatInrPaise } from '../../../../wheelhouse-shared';
import { useSession } from '../../auth/SessionContext';
import {
  PARCEL_COLORS,
  PARCEL_RADIUS,
  PARCEL_SHADOWS,
} from '../../components/parcel/parcelTheme';
import { Interactive3DIcon } from '../../components/ui/Interactive3DIcon';
import { ASSETS_3D } from '../../constants/assets3d';
import { useI18n } from '../../lib/i18n';

type PackageSize = 'small' | 'medium' | 'large' | 'xl';
type DeliveryVehicleClass = '2W' | '3W';
type DeliveryParcelCategory =
  | 'documents'
  | 'small_parcel'
  | 'medium_parcel'
  | 'large_parcel'
  | 'fragile'
  | 'cold_chain';

type QuoteLineItem = { code: string; label: string; amount: number };

type DeliveryQuote = {
  quoteId: string;
  quoteToken: string;
  expiresAt: string;
  vehicleClass: DeliveryVehicleClass;
  distanceKm: number;
  durationMin: number;
  approximate: boolean;
  lineItems: QuoteLineItem[];
  subtotal: number;
  taxPct: number;
  tax: number;
  total: number;
  insurance?: { active: boolean; disclosure: string };
};

type DeliveryBookResponse = {
  jobId?: string;
  jobNumber?: string;
  total?: number;
  paymentStatus?: string;
  payment?: {
    status?: string;
    mode?: string;
    providerOrderId?: string;
  };
};

type ContactDraft = {
  name: string;
  phone: string;
  email: string;
  notes: string;
};

const SIZES: {
  id: PackageSize;
  label: string;
  sub: string;
  category: DeliveryParcelCategory;
  weightKg: string;
  lengthCm: string;
  widthCm: string;
  heightCm: string;
}[] = [
  { id: 'small', label: 'Small', sub: 'Up to 2 kg', category: 'small_parcel', weightKg: '1.5', lengthCm: '20', widthCm: '15', heightCm: '10' },
  { id: 'medium', label: 'Medium', sub: '2–8 kg', category: 'medium_parcel', weightKg: '5', lengthCm: '35', widthCm: '25', heightCm: '20' },
  { id: 'large', label: 'Large', sub: '8–20 kg', category: 'large_parcel', weightKg: '12', lengthCm: '50', widthCm: '40', heightCm: '35' },
  { id: 'xl', label: 'XL', sub: '20+ kg', category: 'large_parcel', weightKg: '25', lengthCm: '70', widthCm: '50', heightCm: '45' },
];

const INFO_COPY: Record<
  'pricing' | 'volumetric' | 'fragile' | 'cold_chain' | 'loading',
  { title: string; body: string }
> = {
  pricing: {
    title: 'How parcel price is calculated',
    body: 'Total = Base fare + Distance (km × per-km rate) + Weight/Volume slab (higher of actual or volumetric weight × quantity) + Optional handling (Fragile, Cold-Chain, Loading) + GST. Your locked quote is valid for 5 minutes.',
  },
  volumetric: {
    title: 'Actual vs volumetric weight',
    body: 'Volumetric weight = (Length × Width × Height in cm) ÷ 5000. We charge the higher of actual weight or volumetric weight per piece, multiplied by quantity.',
  },
  fragile: {
    title: 'Fragile handling',
    body: 'Adds careful upright handling, vibration-safe placement, and priority pickup verification for glass, electronics, cakes, or delicate items.',
  },
  cold_chain: {
    title: 'Cold-chain handling',
    body: 'Assigns an insulated bag / temperature-conscious courier for medicines, dairy, frozen food, or chilled goods.',
  },
  loading: {
    title: 'Loading & helper assistance',
    body: 'Adds doorstep loading/unloading support for heavy or bulky cartons so you do not have to lift them alone.',
  },
};

function extractPincode(text?: string): string {
  const match = String(text ?? '').match(/\b([1-9][0-9]{5})\b/);
  return match ? match[1] : '';
}

function normalizePhone(raw: string): string {
  return raw.replace(/\D/g, '').slice(-10);
}

function isValidIndianPhone(raw: string): boolean {
  return /^[6-9][0-9]{9}$/.test(normalizePhone(raw));
}

function formatInr(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  return formatInrPaise(Math.round(safe * 100));
}

export default function SendParcelScreen() {
  const { t } = useI18n();
  const qc = useQueryClient();
  const { user } = useSession();
  const params = useLocalSearchParams<{
    pickupLat?: string;
    pickupLng?: string;
    pickupLabel?: string;
    dropLat?: string;
    dropLng?: string;
    dropLabel?: string;
  }>();

  const activeCompanyId = (user?.companyId || DEFAULT_COMPANY_ID).trim();

  // Pickup & drop synced from shared live location-picker
  const [pickupLat, setPickupLat] = useState(params.pickupLat || '');
  const [pickupLng, setPickupLng] = useState(params.pickupLng || '');
  const [pickupLabel, setPickupLabel] = useState(params.pickupLabel || '');
  const [pickupPincode, setPickupPincode] = useState(
    extractPincode(params.pickupLabel) || '515122',
  );

  const [dropLat, setDropLat] = useState(params.dropLat || '');
  const [dropLng, setDropLng] = useState(params.dropLng || '');
  const [dropLabel, setDropLabel] = useState(params.dropLabel || '');
  const [dropPincode, setDropPincode] = useState(
    extractPincode(params.dropLabel) || '515122',
  );

  // Sync updated route params when returning from location-picker
  const paramsKey = `${params.pickupLat ?? ''}|${params.pickupLng ?? ''}|${params.pickupLabel ?? ''}|${params.dropLat ?? ''}|${params.dropLng ?? ''}|${params.dropLabel ?? ''}`;
  const [lastParamsKey, setLastParamsKey] = useState(paramsKey);
  if (paramsKey !== lastParamsKey) {
    setLastParamsKey(paramsKey);
    if (params.pickupLabel) {
      setPickupLabel(params.pickupLabel);
      setPickupLat(params.pickupLat || '');
      setPickupLng(params.pickupLng || '');
      const pin = extractPincode(params.pickupLabel);
      if (pin) setPickupPincode(pin);
    }
    if (params.dropLabel) {
      setDropLabel(params.dropLabel);
      setDropLat(params.dropLat || '');
      setDropLng(params.dropLng || '');
      const pin = extractPincode(params.dropLabel);
      if (pin) setDropPincode(pin);
    }
  }

  // Parcel specs
  const [vehicleClass, setVehicleClass] = useState<DeliveryVehicleClass>('2W');
  const [packageSize, setPackageSize] = useState<PackageSize>('small');
  const [quantity, setQuantity] = useState(1);
  const [weightKg, setWeightKg] = useState('1.5');
  const [lengthCm, setLengthCm] = useState('20');
  const [widthCm, setWidthCm] = useState('15');
  const [heightCm, setHeightCm] = useState('10');
  const [fragile, setFragile] = useState(false);
  const [coldChain, setColdChain] = useState(false);
  const [loadingHelp, setLoadingHelp] = useState(false);
  const [prohibitedAttestation, setProhibitedAttestation] = useState(true);

  // Full-screen contact modals
  const [sender, setSender] = useState<ContactDraft>({
    name: user?.name || '',
    phone: '',
    email: user?.email || '',
    notes: '',
  });
  const [receiver, setReceiver] = useState<ContactDraft>({
    name: '',
    phone: '',
    email: '',
    notes: '',
  });
  const [contactModal, setContactModal] = useState<'sender' | 'receiver' | null>(null);
  const [contactDraft, setContactDraft] = useState<ContactDraft>({
    name: '',
    phone: '',
    email: '',
    notes: '',
  });
  const [contactError, setContactError] = useState<string | null>(null);

  const [infoTopic, setInfoTopic] = useState<keyof typeof INFO_COPY | null>(null);
  const [quote, setQuote] = useState<DeliveryQuote | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const clearQuote = () => {
    if (quote) setQuote(null);
  };

  // Live volumetric & billable weight preview
  const weightSummary = useMemo(() => {
    const actualOne = Math.max(0.01, Number(weightKg) || 0);
    const L = Math.max(1, Number(lengthCm) || 0);
    const W = Math.max(1, Number(widthCm) || 0);
    const H = Math.max(1, Number(heightCm) || 0);
    const volOne = Math.round(((L * W * H) / 5000) * 100) / 100;
    const billableOne = Math.max(actualOne, volOne);
    const actualTotal = Math.round(actualOne * quantity * 100) / 100;
    const volTotal = Math.round(volOne * quantity * 100) / 100;
    const billableTotal = Math.round(billableOne * quantity * 100) / 100;
    return {
      actualTotal,
      volTotal,
      billableTotal,
      usesVolumetric: volOne > actualOne,
    };
  }, [heightCm, lengthCm, quantity, weightKg, widthCm]);

  const resolvedCategory: DeliveryParcelCategory = useMemo(() => {
    if (coldChain) return 'cold_chain';
    if (fragile) return 'fragile';
    return SIZES.find((s) => s.id === packageSize)?.category ?? 'small_parcel';
  }, [coldChain, fragile, packageSize]);

  const openLocationPicker = (focus: 'pickup' | 'drop') => {
    Haptics.selectionAsync().catch(() => {});
    clearQuote();
    router.push({
      pathname: '/ride/location-picker',
      params: {
        focus,
        returnTo: '/parcel/send',
        ...(pickupLat ? { pickupLat } : {}),
        ...(pickupLng ? { pickupLng } : {}),
        ...(pickupLabel ? { pickupLabel } : {}),
        ...(dropLat ? { dropLat } : {}),
        ...(dropLng ? { dropLng } : {}),
        ...(dropLabel ? { dropLabel } : {}),
      },
    });
  };

  const handleSwap = () => {
    Haptics.selectionAsync().catch(() => {});
    setPickupLat(dropLat);
    setPickupLng(dropLng);
    setPickupLabel(dropLabel);
    setPickupPincode(dropPincode);
    setDropLat(pickupLat);
    setDropLng(pickupLng);
    setDropLabel(pickupLabel);
    setDropPincode(pickupPincode);
    clearQuote();
  };

  const openContactModal = (role: 'sender' | 'receiver') => {
    Haptics.selectionAsync().catch(() => {});
    setContactError(null);
    setContactDraft(role === 'sender' ? { ...sender } : { ...receiver });
    setContactModal(role);
  };

  const saveContactModal = () => {
    const cleanName = contactDraft.name.trim();
    const cleanPhone = normalizePhone(contactDraft.phone);
    if (cleanName.length < 2) {
      setContactError('Enter a valid full name (at least 2 characters).');
      return;
    }
    if (!/^[6-9][0-9]{9}$/.test(cleanPhone)) {
      setContactError('Enter a valid 10-digit Indian mobile number starting with 6–9.');
      return;
    }
    const saved: ContactDraft = {
      name: cleanName,
      phone: cleanPhone,
      email: contactDraft.email.trim(),
      notes: contactDraft.notes.trim(),
    };
    if (contactModal === 'sender') setSender(saved);
    else if (contactModal === 'receiver') setReceiver(saved);
    setContactError(null);
    setContactModal(null);
    clearQuote();
  };

  const applySizePreset = (preset: (typeof SIZES)[number]) => {
    Haptics.selectionAsync().catch(() => {});
    setPackageSize(preset.id);
    setWeightKg(preset.weightKg);
    setLengthCm(preset.lengthCm);
    setWidthCm(preset.widthCm);
    setHeightCm(preset.heightCm);
    if (preset.id === 'xl') setVehicleClass('3W');
    clearQuote();
  };

  const quoteMutation = useMutation({
    mutationFn: () => {
      const pLat = Number(pickupLat);
      const pLng = Number(pickupLng);
      const dLat = Number(dropLat);
      const dLng = Number(dropLng);
      return api<DeliveryQuote>(
        `/public/marketplace/delivery/quote?companyId=${encodeURIComponent(activeCompanyId)}`,
        {
          method: 'POST',
          body: {
            vehicleClass,
            pickup: {
              line1: pickupLabel.trim(),
              pincode: pickupPincode.trim(),
              ...(Number.isFinite(pLat) && Number.isFinite(pLng) && pickupLat && pickupLng
                ? { geo: { lat: pLat, lng: pLng } }
                : {}),
              ...(sender.name.trim() ? { contactName: sender.name.trim() } : {}),
              ...(isValidIndianPhone(sender.phone)
                ? { contactPhone: normalizePhone(sender.phone) }
                : {}),
              ...(sender.notes.trim() ? { notes: sender.notes.trim() } : {}),
            },
            drop: {
              line1: dropLabel.trim(),
              pincode: dropPincode.trim(),
              ...(Number.isFinite(dLat) && Number.isFinite(dLng) && dropLat && dropLng
                ? { geo: { lat: dLat, lng: dLng } }
                : {}),
              ...(receiver.name.trim() ? { contactName: receiver.name.trim() } : {}),
              ...(isValidIndianPhone(receiver.phone)
                ? { contactPhone: normalizePhone(receiver.phone) }
                : {}),
              ...(receiver.notes.trim() ? { notes: receiver.notes.trim() } : {}),
            },
            parcel: {
              category: resolvedCategory,
              weightKg: Math.max(0.01, Number(weightKg) || 1),
              quantity,
              dimensionsCm: {
                lengthCm: Math.max(1, Number(lengthCm) || 10),
                widthCm: Math.max(1, Number(widthCm) || 10),
                heightCm: Math.max(1, Number(heightCm) || 10),
              },
              fragile,
              coldChain,
              loadingHelp,
              prohibitedAttestation,
            },
          },
        },
      );
    },
    onSuccess: (res) => {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      setErrorMsg(null);
      setQuote(res);
    },
    onError: (err: Error) => {
      setErrorMsg(err.message || 'Could not calculate parcel quote.');
    },
  });

  const bookMutation = useMutation({
    mutationFn: () => {
      if (!quote?.quoteToken) throw new Error('Request an upfront quote first.');
      const bookPhone = isValidIndianPhone(receiver.phone)
        ? normalizePhone(receiver.phone)
        : normalizePhone(sender.phone);
      return api<DeliveryBookResponse>('/portal/marketplace/delivery/book', {
        method: 'POST',
        idempotencyKey: newIdempotencyKey(),
        body: {
          quoteToken: quote.quoteToken,
          contact: {
            name: receiver.name.trim() || sender.name.trim(),
            phone: bookPhone,
            ...(receiver.email.trim() ? { email: receiver.email.trim() } : {}),
          },
          termsAccepted: true,
          paymentMode: 'prepaid',
          ...(receiver.notes.trim() || sender.notes.trim()
            ? { notes: `${sender.notes.trim() ? `Pickup: ${sender.notes.trim()}. ` : ''}${receiver.notes.trim()}`.slice(0, 120) }
            : {}),
        },
      });
    },
    onSuccess: (res) => {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      setErrorMsg(null);
      const id = res.jobId || '';
      setQuote(null);
      void qc.invalidateQueries({ queryKey: ['portal-delivery-bookings'] });
      router.replace(
        id ? (`/parcel/${encodeURIComponent(id)}` as const) : ('/(tabs)/parcel' as const),
      );
    },
    onError: (err: Error) => setErrorMsg(err.message || 'Could not book parcel.'),
  });

  const validPickupPin = /^[1-9][0-9]{5}$/.test(pickupPincode.trim());
  const validDropPin = /^[1-9][0-9]{5}$/.test(dropPincode.trim());
  const senderReady = sender.name.trim().length >= 2 && isValidIndianPhone(sender.phone);
  const receiverReady = receiver.name.trim().length >= 2 && isValidIndianPhone(receiver.phone);

  const canQuote =
    pickupLabel.trim().length >= 3 &&
    dropLabel.trim().length >= 3 &&
    validPickupPin &&
    validDropPin &&
    prohibitedAttestation;

  const canBook = Boolean(quote?.quoteToken) && receiverReady && prohibitedAttestation;

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      {/* Header */}
      <View style={styles.header}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Go back"
          onPress={() => router.back()}
          style={styles.iconBtn}
        >
          <ArrowLeft color={PARCEL_COLORS.textPrimary} size={20} strokeWidth={2.3} />
        </Pressable>
        <Text style={styles.headerTitle}>{t('sendParcel')}</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="How pricing works"
          onPress={() => setInfoTopic('pricing')}
          style={styles.iconBtn}
        >
          <Info color={PARCEL_COLORS.textPrimary} size={19} strokeWidth={2.2} />
        </Pressable>
      </View>

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          contentContainerStyle={styles.scroll}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {/* Compact 3D Hero Strip */}
          <Animated.View entering={FadeInDown.duration(260)} style={styles.heroStrip}>
            <View style={styles.heroMeta}>
              <View style={styles.heroPill}>
                <Sparkles color="#FDE68A" size={11} strokeWidth={2.4} />
                <Text style={styles.heroPillText}>EXPRESS COURIER</Text>
              </View>
              <Text style={styles.heroTitle}>Door-to-door OTP delivery</Text>
              <Text style={styles.heroSub}>Live GPS · Upfront breakdown</Text>
            </View>
            <Interactive3DIcon
              source={ASSETS_3D.parcel.boxPin}
              size={64}
              contentFit="cover"
              imageStyle={styles.heroIconImg}
              showGlow={false}
              haptic={false}
            />
          </Animated.View>

          {/* Route Card (shared live location picker) */}
          <Animated.View entering={FadeInDown.delay(40).duration(260)} style={styles.card}>
            <View style={styles.cardHeaderRow}>
              <Text style={styles.cardTitle}>Pickup &amp; Drop</Text>
              <Pressable onPress={() => setInfoTopic('pricing')} hitSlop={8}>
                <Text style={styles.linkText}>Live GPS map</Text>
              </Pressable>
            </View>

            <View style={styles.addressGroup}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Select pickup location"
                onPress={() => openLocationPicker('pickup')}
                style={({ pressed }) => [styles.locPickerRow, pressed && styles.pressedFade]}
              >
                <View style={[styles.pinBadge, styles.pinPickup]}>
                  <MapPin color="#047857" size={15} strokeWidth={2.5} />
                </View>
                <View style={styles.locTextCol}>
                  <Text style={styles.locLabel}>PICKUP</Text>
                  <Text
                    style={[styles.locValue, !pickupLabel && styles.locPlaceholder]}
                    numberOfLines={1}
                  >
                    {pickupLabel || 'Search pickup address on map'}
                  </Text>
                </View>
                <ChevronRight color={PARCEL_COLORS.textTertiary} size={16} />
              </Pressable>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Swap pickup and delivery"
                onPress={handleSwap}
                style={styles.swapBtn}
              >
                <ArrowLeftRight
                  color={PARCEL_COLORS.white}
                  size={12}
                  strokeWidth={2.5}
                  style={{ transform: [{ rotate: '90deg' }] }}
                />
              </Pressable>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Select drop location"
                onPress={() => openLocationPicker('drop')}
                style={({ pressed }) => [styles.locPickerRow, pressed && styles.pressedFade]}
              >
                <View style={[styles.pinBadge, styles.pinDrop]}>
                  <MapPin color="#EA580C" size={15} strokeWidth={2.5} />
                </View>
                <View style={styles.locTextCol}>
                  <Text style={styles.locLabel}>DROP</Text>
                  <Text
                    style={[styles.locValue, !dropLabel && styles.locPlaceholder]}
                    numberOfLines={1}
                  >
                    {dropLabel || 'Search delivery address on map'}
                  </Text>
                </View>
                <ChevronRight color={PARCEL_COLORS.textTertiary} size={16} />
              </Pressable>
            </View>

            <View style={styles.twoCol}>
              <View style={styles.fieldCol}>
                <Text style={styles.fieldLabel}>Pickup PIN</Text>
                <TextInput
                  style={[styles.pinInput, !validPickupPin && styles.inputWarn]}
                  keyboardType="number-pad"
                  maxLength={6}
                  placeholder="515122"
                  placeholderTextColor={PARCEL_COLORS.textTertiary}
                  value={pickupPincode}
                  onChangeText={(v) => {
                    setPickupPincode(v.replace(/\D/g, '').slice(0, 6));
                    clearQuote();
                  }}
                />
              </View>
              <View style={styles.fieldCol}>
                <Text style={styles.fieldLabel}>Drop PIN</Text>
                <TextInput
                  style={[styles.pinInput, !validDropPin && styles.inputWarn]}
                  keyboardType="number-pad"
                  maxLength={6}
                  placeholder="515122"
                  placeholderTextColor={PARCEL_COLORS.textTertiary}
                  value={dropPincode}
                  onChangeText={(v) => {
                    setDropPincode(v.replace(/\D/g, '').slice(0, 6));
                    clearQuote();
                  }}
                />
              </View>
            </View>
          </Animated.View>

          {/* Sender & Receiver (Full-Screen Input Triggers) */}
          <Animated.View entering={FadeInUp.delay(60).duration(260)} style={styles.card}>
            <Text style={styles.cardTitle}>Sender &amp; Receiver</Text>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Edit sender information"
              onPress={() => openContactModal('sender')}
              style={({ pressed }) => [
                styles.contactCard,
                senderReady && styles.contactCardDone,
                pressed && styles.pressedFade,
              ]}
            >
              <View style={styles.contactIconWrap}>
                <User color={senderReady ? '#047857' : PARCEL_COLORS.textPrimary} size={17} strokeWidth={2.2} />
              </View>
              <View style={styles.contactMeta}>
                <View style={styles.contactTitleRow}>
                  <Text style={styles.contactRole}>Sender Info</Text>
                  {senderReady ? (
                    <CheckCircle2 color="#047857" size={14} strokeWidth={2.5} />
                  ) : (
                    <Text style={styles.optionalTag}>Recommended</Text>
                  )}
                </View>
                <Text style={styles.contactSummary} numberOfLines={1}>
                  {senderReady
                    ? `${sender.name} · +91 ${sender.phone}`
                    : 'Tap for full-screen name, phone & pickup note'}
                </Text>
              </View>
              <ChevronRight color={PARCEL_COLORS.textTertiary} size={17} />
            </Pressable>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Edit receiver information"
              onPress={() => openContactModal('receiver')}
              style={({ pressed }) => [
                styles.contactCard,
                receiverReady && styles.contactCardDone,
                pressed && styles.pressedFade,
              ]}
            >
              <View style={[styles.contactIconWrap, styles.contactIconDrop]}>
                <Phone color={receiverReady ? '#047857' : '#EA580C'} size={17} strokeWidth={2.2} />
              </View>
              <View style={styles.contactMeta}>
                <View style={styles.contactTitleRow}>
                  <Text style={styles.contactRole}>Receiver Info *</Text>
                  {receiverReady ? (
                    <CheckCircle2 color="#047857" size={14} strokeWidth={2.5} />
                  ) : (
                    <Text style={styles.requiredTag}>Required</Text>
                  )}
                </View>
                <Text style={styles.contactSummary} numberOfLines={1}>
                  {receiverReady
                    ? `${receiver.name} · +91 ${receiver.phone}`
                    : 'Tap for full-screen name, phone & gate note'}
                </Text>
              </View>
              <ChevronRight color={PARCEL_COLORS.textTertiary} size={17} />
            </Pressable>
          </Animated.View>

          {/* Package Details & Real Price Inputs */}
          <Animated.View entering={FadeInUp.delay(90).duration(260)} style={styles.card}>
            <View style={styles.cardHeaderRow}>
              <Text style={styles.cardTitle}>Package &amp; Vehicle</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Weight calculation info"
                onPress={() => setInfoTopic('volumetric')}
                style={styles.infoPill}
              >
                <Info color="#047857" size={12} strokeWidth={2.4} />
                <Text style={styles.infoPillText}>Price rules</Text>
              </Pressable>
            </View>

            {/* 2W vs 3W Vehicle Selector */}
            <View style={styles.vehicleRow}>
              {(['2W', '3W'] as DeliveryVehicleClass[]).map((vc) => {
                const active = vehicleClass === vc;
                return (
                  <Pressable
                    key={vc}
                    onPress={() => {
                      Haptics.selectionAsync().catch(() => {});
                      setVehicleClass(vc);
                      clearQuote();
                    }}
                    style={[styles.vehicleCard, active && styles.vehicleCardActive]}
                  >
                    <Interactive3DIcon
                      source={vc === '2W' ? ASSETS_3D.vehicles.BIKE : ASSETS_3D.vehicles.AUTO}
                      size={38}
                      showGlow={false}
                      haptic={false}
                    />
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.vehicleTitle, active && styles.vehicleTitleActive]}>
                        {vc === '2W' ? '2-Wheeler' : '3-Wheeler'}
                      </Text>
                      <Text style={styles.vehicleSub}>
                        {vc === '2W' ? 'Up to 20 kg · Fast' : 'Up to 150 kg · Bulky'}
                      </Text>
                    </View>
                  </Pressable>
                );
              })}
            </View>

            {/* Size Presets */}
            <View style={styles.sizeRow}>
              {SIZES.map((s) => {
                const active = packageSize === s.id;
                return (
                  <Pressable
                    key={s.id}
                    onPress={() => applySizePreset(s)}
                    style={[styles.sizeChip, active && styles.sizeChipActive]}
                  >
                    <Text style={[styles.sizeChipText, active && styles.sizeChipTextActive]}>
                      {s.label}
                    </Text>
                    <Text style={[styles.sizeChipSub, active && styles.sizeChipSubActive]}>
                      {s.sub}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            {/* Quantity Stepper + Weight */}
            <View style={styles.twoCol}>
              <View style={styles.fieldCol}>
                <Text style={styles.fieldLabel}>Quantity</Text>
                <View style={styles.stepperBox}>
                  <Pressable
                    accessibilityLabel="Decrease quantity"
                    onPress={() => {
                      setQuantity((q) => Math.max(1, q - 1));
                      clearQuote();
                    }}
                    style={styles.stepBtn}
                  >
                    <Minus color={PARCEL_COLORS.textPrimary} size={15} strokeWidth={2.5} />
                  </Pressable>
                  <Text style={styles.stepperVal}>{quantity}</Text>
                  <Pressable
                    accessibilityLabel="Increase quantity"
                    onPress={() => {
                      setQuantity((q) => Math.min(50, q + 1));
                      clearQuote();
                    }}
                    style={styles.stepBtn}
                  >
                    <Plus color={PARCEL_COLORS.textPrimary} size={15} strokeWidth={2.5} />
                  </Pressable>
                </View>
              </View>

              <View style={styles.fieldCol}>
                <Text style={styles.fieldLabel}>Weight (each)</Text>
                <View style={styles.metricBox}>
                  <TextInput
                    style={styles.metricInput}
                    keyboardType="decimal-pad"
                    value={weightKg}
                    onChangeText={(v) => {
                      setWeightKg(v);
                      clearQuote();
                    }}
                  />
                  <Text style={styles.metricUnit}>kg</Text>
                </View>
              </View>
            </View>

            {/* L x W x H */}
            <View style={styles.threeCol}>
              <View style={styles.fieldCol}>
                <Text style={styles.fieldLabel}>Length</Text>
                <View style={styles.metricBox}>
                  <TextInput
                    style={styles.metricInput}
                    keyboardType="number-pad"
                    value={lengthCm}
                    onChangeText={(v) => {
                      setLengthCm(v);
                      clearQuote();
                    }}
                  />
                  <Text style={styles.metricUnit}>cm</Text>
                </View>
              </View>
              <View style={styles.fieldCol}>
                <Text style={styles.fieldLabel}>Width</Text>
                <View style={styles.metricBox}>
                  <TextInput
                    style={styles.metricInput}
                    keyboardType="number-pad"
                    value={widthCm}
                    onChangeText={(v) => {
                      setWidthCm(v);
                      clearQuote();
                    }}
                  />
                  <Text style={styles.metricUnit}>cm</Text>
                </View>
              </View>
              <View style={styles.fieldCol}>
                <Text style={styles.fieldLabel}>Height</Text>
                <View style={styles.metricBox}>
                  <TextInput
                    style={styles.metricInput}
                    keyboardType="number-pad"
                    value={heightCm}
                    onChangeText={(v) => {
                      setHeightCm(v);
                      clearQuote();
                    }}
                  />
                  <Text style={styles.metricUnit}>cm</Text>
                </View>
              </View>
            </View>

            {/* Live Billable Weight Summary */}
            <Pressable
              onPress={() => setInfoTopic('volumetric')}
              style={styles.weightStrip}
            >
              <View style={{ flex: 1 }}>
                <Text style={styles.weightStripText}>
                  Actual {weightSummary.actualTotal} kg · Vol. {weightSummary.volTotal} kg ·{' '}
                  <Text style={styles.weightStripBold}>
                    Billable {weightSummary.billableTotal} kg
                  </Text>
                </Text>
                {weightSummary.usesVolumetric ? (
                  <Text style={styles.weightStripHint}>
                    Volumetric weight applies (L×W×H ÷ 5000)
                  </Text>
                ) : null}
              </View>
              <Info color="#047857" size={14} strokeWidth={2.2} />
            </Pressable>

            {/* Handling Toggles with Info Icons */}
            <View style={styles.handlingList}>
              <View style={styles.handlingRow}>
                <View style={styles.handlingLabelWrap}>
                  <Text style={styles.handlingLabel}>Fragile handling</Text>
                  <Pressable onPress={() => setInfoTopic('fragile')} hitSlop={8}>
                    <Info color={PARCEL_COLORS.textSecondary} size={14} strokeWidth={2.2} />
                  </Pressable>
                </View>
                <Switch
                  value={fragile}
                  onValueChange={(v) => {
                    setFragile(v);
                    clearQuote();
                  }}
                  trackColor={{ false: PARCEL_COLORS.border, true: PARCEL_COLORS.accent }}
                  thumbColor={PARCEL_COLORS.white}
                />
              </View>

              <View style={styles.handlingRow}>
                <View style={styles.handlingLabelWrap}>
                  <Snowflake color="#0284C7" size={14} strokeWidth={2.2} />
                  <Text style={styles.handlingLabel}>Cold-Chain</Text>
                  <Pressable onPress={() => setInfoTopic('cold_chain')} hitSlop={8}>
                    <Info color={PARCEL_COLORS.textSecondary} size={14} strokeWidth={2.2} />
                  </Pressable>
                </View>
                <Switch
                  value={coldChain}
                  onValueChange={(v) => {
                    setColdChain(v);
                    clearQuote();
                  }}
                  trackColor={{ false: PARCEL_COLORS.border, true: '#0284C7' }}
                  thumbColor={PARCEL_COLORS.white}
                />
              </View>

              <View style={styles.handlingRow}>
                <View style={styles.handlingLabelWrap}>
                  <Text style={styles.handlingLabel}>Loading / helper</Text>
                  <Pressable onPress={() => setInfoTopic('loading')} hitSlop={8}>
                    <Info color={PARCEL_COLORS.textSecondary} size={14} strokeWidth={2.2} />
                  </Pressable>
                </View>
                <Switch
                  value={loadingHelp}
                  onValueChange={(v) => {
                    setLoadingHelp(v);
                    clearQuote();
                  }}
                  trackColor={{ false: PARCEL_COLORS.border, true: '#047857' }}
                  thumbColor={PARCEL_COLORS.white}
                />
              </View>
            </View>

            {/* Prohibited Items Attestation */}
            <Pressable
              onPress={() => {
                setProhibitedAttestation((v) => !v);
                clearQuote();
              }}
              style={styles.attestRow}
            >
              <ShieldCheck
                color={prohibitedAttestation ? '#047857' : PARCEL_COLORS.textTertiary}
                size={16}
                strokeWidth={2.4}
              />
              <Text style={styles.attestText}>
                I confirm parcel contains no prohibited, hazardous, or illegal items.
              </Text>
            </Pressable>
          </Animated.View>

          {/* Locked Quote Card + Full Itemized Breakdown */}
          {quote ? (
            <Animated.View entering={FadeInUp.duration(260)} style={styles.quoteCard}>
              <View style={styles.quoteHeader}>
                <View>
                  <Text style={styles.quoteLabel}>LOCKED FARE QUOTE</Text>
                  <Text style={styles.quotePrice}>{formatInr(quote.total)}</Text>
                </View>
                <View style={styles.quoteMetaPill}>
                  <Text style={styles.quoteMetaText}>
                    {quote.distanceKm.toFixed(1)} km · ~{Math.round(quote.durationMin)} min
                  </Text>
                </View>
              </View>

              <View style={styles.breakdownList}>
                {quote.lineItems.map((item) => (
                  <View key={`${item.code}-${item.label}`} style={styles.breakdownRow}>
                    <Text style={styles.breakdownLabel}>{item.label}</Text>
                    <Text style={styles.breakdownAmt}>{formatInr(item.amount)}</Text>
                  </View>
                ))}
              </View>

              {quote.insurance?.disclosure ? (
                <Text style={styles.quoteDisclosure}>{quote.insurance.disclosure}</Text>
              ) : null}
            </Animated.View>
          ) : null}

          {errorMsg ? (
            <View style={styles.errorBox}>
              <Text style={styles.errorText}>{errorMsg}</Text>
            </View>
          ) : null}
        </ScrollView>

        {/* Sticky Bottom CTA */}
        <View style={styles.footer}>
          {!quote ? (
            <Pressable
              accessibilityRole="button"
              disabled={!canQuote || quoteMutation.isPending}
              onPress={() => quoteMutation.mutate()}
              style={({ pressed }) => [
                styles.primaryCta,
                (!canQuote || quoteMutation.isPending) && styles.ctaDisabled,
                pressed && styles.ctaPressed,
              ]}
            >
              {quoteMutation.isPending ? (
                <ActivityIndicator color={PARCEL_COLORS.white} />
              ) : (
                <Text style={styles.primaryCtaText}>Calculate &amp; Get Quote</Text>
              )}
            </Pressable>
          ) : (
            <View style={styles.footerDual}>
              <Pressable
                accessibilityRole="button"
                onPress={clearQuote}
                style={styles.recalcBtn}
              >
                <Text style={styles.recalcBtnText}>Edit</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                disabled={!canBook || bookMutation.isPending}
                onPress={() => {
                  if (!receiverReady) {
                    openContactModal('receiver');
                    return;
                  }
                  bookMutation.mutate();
                }}
                style={({ pressed }) => [
                  styles.primaryCta,
                  styles.confirmCta,
                  { flex: 1 },
                  bookMutation.isPending && styles.ctaDisabled,
                  pressed && styles.ctaPressed,
                ]}
              >
                {bookMutation.isPending ? (
                  <ActivityIndicator color={PARCEL_COLORS.white} />
                ) : (
                  <Text style={styles.primaryCtaText}>
                    {receiverReady ? `Book · ${formatInr(quote.total)}` : 'Add Receiver Info'}
                  </Text>
                )}
              </Pressable>
            </View>
          )}
        </View>
      </KeyboardAvoidingView>

      {/* 100% Full-Screen Modal for Sender / Receiver Info */}
      <Modal
        visible={contactModal !== null}
        animationType="slide"
        presentationStyle="fullScreen"
        onRequestClose={() => setContactModal(null)}
      >
        <SafeAreaView style={styles.fullModalContainer} edges={['top', 'bottom']}>
          <View style={styles.fullModalHeader}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close"
              onPress={() => setContactModal(null)}
              style={styles.iconBtn}
            >
              <X color={PARCEL_COLORS.textPrimary} size={20} strokeWidth={2.4} />
            </Pressable>
            <Text style={styles.headerTitle}>
              {contactModal === 'sender' ? 'Sender Information' : 'Receiver Information'}
            </Text>
            <View style={{ width: 38 }} />
          </View>

          <KeyboardAvoidingView
            style={{ flex: 1 }}
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          >
            <ScrollView
              contentContainerStyle={styles.fullModalScroll}
              keyboardShouldPersistTaps="handled"
            >
              <Text style={styles.fullModalIntro}>
                {contactModal === 'sender'
                  ? 'Used by the pilot for pickup arrival & OTP handover.'
                  : 'Used for live tracking updates and secure drop OTP verification.'}
              </Text>

              <View style={styles.fullField}>
                <Text style={styles.fullFieldLabel}>Full Name *</Text>
                <TextInput
                  style={styles.fullInput}
                  placeholder={contactModal === 'sender' ? 'e.g. Karthik Reddy' : 'e.g. Priya Sharma'}
                  placeholderTextColor={PARCEL_COLORS.textTertiary}
                  value={contactDraft.name}
                  onChangeText={(v) => setContactDraft((d) => ({ ...d, name: v }))}
                />
              </View>

              <View style={styles.fullField}>
                <Text style={styles.fullFieldLabel}>Mobile Number (10 digits) *</Text>
                <View style={styles.phoneWrap}>
                  <Text style={styles.phonePrefix}>+91</Text>
                  <TextInput
                    style={styles.phoneInput}
                    keyboardType="phone-pad"
                    maxLength={10}
                    placeholder="9876543210"
                    placeholderTextColor={PARCEL_COLORS.textTertiary}
                    value={contactDraft.phone}
                    onChangeText={(v) =>
                      setContactDraft((d) => ({ ...d, phone: v.replace(/\D/g, '').slice(0, 10) }))
                    }
                  />
                </View>
              </View>

              <View style={styles.fullField}>
                <Text style={styles.fullFieldLabel}>Email (optional)</Text>
                <TextInput
                  style={styles.fullInput}
                  keyboardType="email-address"
                  autoCapitalize="none"
                  placeholder="name@example.com"
                  placeholderTextColor={PARCEL_COLORS.textTertiary}
                  value={contactDraft.email}
                  onChangeText={(v) => setContactDraft((d) => ({ ...d, email: v }))}
                />
              </View>

              <View style={styles.fullField}>
                <Text style={styles.fullFieldLabel}>Flat / Gate / Landmark Note</Text>
                <TextInput
                  style={[styles.fullInput, styles.fullTextarea]}
                  multiline
                  numberOfLines={3}
                  textAlignVertical="top"
                  placeholder="e.g. Tower B, 2nd floor, call at gate"
                  placeholderTextColor={PARCEL_COLORS.textTertiary}
                  value={contactDraft.notes}
                  onChangeText={(v) => setContactDraft((d) => ({ ...d, notes: v }))}
                />
              </View>

              {contactError ? (
                <View style={styles.errorBox}>
                  <Text style={styles.errorText}>{contactError}</Text>
                </View>
              ) : null}
            </ScrollView>

            <View style={styles.footer}>
              <Pressable
                accessibilityRole="button"
                onPress={saveContactModal}
                style={({ pressed }) => [styles.primaryCta, pressed && styles.ctaPressed]}
              >
                <Text style={styles.primaryCtaText}>
                  Save {contactModal === 'sender' ? 'Sender' : 'Receiver'} Info
                </Text>
              </Pressable>
            </View>
          </KeyboardAvoidingView>
        </SafeAreaView>
      </Modal>

      {/* Pricing & Handling Info Modal */}
      <Modal
        visible={infoTopic !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setInfoTopic(null)}
      >
        <View style={styles.infoBackdrop}>
          <View style={styles.infoDialog}>
            <Text style={styles.infoDialogTitle}>
              {infoTopic ? INFO_COPY[infoTopic].title : ''}
            </Text>
            <Text style={styles.infoDialogBody}>
              {infoTopic ? INFO_COPY[infoTopic].body : ''}
            </Text>
            <Pressable
              onPress={() => setInfoTopic(null)}
              style={styles.infoDialogBtn}
            >
              <Text style={styles.infoDialogBtnText}>Got it</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F6F8F7' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E5EAE7',
  },
  iconBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#F3F6F4',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: { fontSize: 16.5, fontWeight: '900', color: PARCEL_COLORS.textPrimary },
  scroll: { padding: 14, paddingBottom: 28, gap: 12 },

  heroStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    backgroundColor: '#0F172A',
    borderRadius: PARCEL_RADIUS.lg,
    paddingHorizontal: 14,
    paddingVertical: 12,
    ...PARCEL_SHADOWS.card,
  },
  heroMeta: { flex: 1, gap: 3 },
  heroPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    alignSelf: 'flex-start',
    backgroundColor: 'rgba(255,255,255,0.12)',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
  },
  heroPillText: { color: '#FDE68A', fontSize: 9.5, fontWeight: '900', letterSpacing: 0.7 },
  heroTitle: { fontSize: 16, fontWeight: '900', color: '#FFFFFF' },
  heroSub: { fontSize: 11.5, fontWeight: '600', color: '#CBD5E1' },
  heroIconImg: { borderRadius: 16 },

  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: PARCEL_RADIUS.lg,
    padding: 13,
    gap: 10,
    borderWidth: 1,
    borderColor: '#E4EAE6',
    ...PARCEL_SHADOWS.card,
  },
  cardHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  cardTitle: { fontSize: 14.5, fontWeight: '900', color: PARCEL_COLORS.textPrimary },
  linkText: { fontSize: 11.5, fontWeight: '800', color: '#047857' },

  addressGroup: { gap: 8, position: 'relative' },
  locPickerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#F5F7F6',
    borderRadius: 14,
    paddingHorizontal: 11,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: '#E2E8E5',
  },
  pinBadge: {
    width: 30,
    height: 30,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pinPickup: { backgroundColor: '#ECFDF5' },
  pinDrop: { backgroundColor: '#FFF7ED' },
  locTextCol: { flex: 1, gap: 1 },
  locLabel: { fontSize: 9.5, fontWeight: '900', color: PARCEL_COLORS.textSecondary, letterSpacing: 0.6 },
  locValue: { fontSize: 13.5, fontWeight: '700', color: PARCEL_COLORS.textPrimary },
  locPlaceholder: { color: PARCEL_COLORS.textTertiary, fontWeight: '600' },
  swapBtn: {
    position: 'absolute',
    right: 34,
    top: '50%',
    marginTop: -13,
    zIndex: 4,
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: '#0F172A',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: '#FFFFFF',
  },

  twoCol: { flexDirection: 'row', gap: 10 },
  threeCol: { flexDirection: 'row', gap: 8 },
  fieldCol: { flex: 1, gap: 4 },
  fieldLabel: { fontSize: 11, fontWeight: '700', color: PARCEL_COLORS.textSecondary },
  pinInput: {
    backgroundColor: '#F5F7F6',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 14,
    fontWeight: '800',
    color: PARCEL_COLORS.textPrimary,
    borderWidth: 1,
    borderColor: '#E2E8E5',
  },
  inputWarn: { borderColor: '#F59E0B', backgroundColor: '#FFFBEB' },

  contactCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#F6F8F7',
    borderRadius: 14,
    paddingHorizontal: 11,
    paddingVertical: 11,
    borderWidth: 1,
    borderColor: '#E2E8E5',
  },
  contactCardDone: {
    backgroundColor: '#F0FDF4',
    borderColor: '#BBF7D0',
  },
  contactIconWrap: {
    width: 34,
    height: 34,
    borderRadius: 11,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#E2E8E5',
  },
  contactIconDrop: { backgroundColor: '#FFF7ED', borderColor: '#FED7AA' },
  contactMeta: { flex: 1, gap: 2 },
  contactTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  contactRole: { fontSize: 13.5, fontWeight: '900', color: PARCEL_COLORS.textPrimary },
  requiredTag: { fontSize: 9.5, fontWeight: '800', color: '#DC2626', backgroundColor: '#FEE2E2', paddingHorizontal: 6, paddingVertical: 1, borderRadius: 999 },
  optionalTag: { fontSize: 9.5, fontWeight: '700', color: '#64748B', backgroundColor: '#E2E8F0', paddingHorizontal: 6, paddingVertical: 1, borderRadius: 999 },
  contactSummary: { fontSize: 11.5, fontWeight: '600', color: PARCEL_COLORS.textSecondary },

  infoPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#ECFDF5',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 999,
  },
  infoPillText: { fontSize: 10.5, fontWeight: '800', color: '#047857' },

  vehicleRow: { flexDirection: 'row', gap: 8 },
  vehicleCard: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#F6F8F7',
    borderRadius: 14,
    padding: 8,
    borderWidth: 1.5,
    borderColor: '#E2E8E5',
  },
  vehicleCardActive: {
    backgroundColor: '#ECFDF5',
    borderColor: '#047857',
  },
  vehicleTitle: { fontSize: 12.5, fontWeight: '900', color: PARCEL_COLORS.textPrimary },
  vehicleTitleActive: { color: '#047857' },
  vehicleSub: { fontSize: 9.5, fontWeight: '600', color: PARCEL_COLORS.textSecondary },

  sizeRow: { flexDirection: 'row', gap: 6 },
  sizeChip: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 7,
    borderRadius: 12,
    backgroundColor: '#F5F7F6',
    borderWidth: 1,
    borderColor: '#E2E8E5',
    gap: 1,
  },
  sizeChipActive: { backgroundColor: '#0F172A', borderColor: '#0F172A' },
  sizeChipText: { fontSize: 12, fontWeight: '900', color: PARCEL_COLORS.textPrimary },
  sizeChipTextActive: { color: '#FFFFFF' },
  sizeChipSub: { fontSize: 9, fontWeight: '600', color: PARCEL_COLORS.textSecondary },
  sizeChipSubActive: { color: '#CBD5E1' },

  stepperBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#F5F7F6',
    borderRadius: 12,
    paddingHorizontal: 6,
    paddingVertical: 5,
    borderWidth: 1,
    borderColor: '#E2E8E5',
  },
  stepBtn: {
    width: 30,
    height: 30,
    borderRadius: 9,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepperVal: { fontSize: 15, fontWeight: '900', color: PARCEL_COLORS.textPrimary },

  metricBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F5F7F6',
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderWidth: 1,
    borderColor: '#E2E8E5',
    gap: 4,
  },
  metricInput: {
    flex: 1,
    fontSize: 14,
    fontWeight: '800',
    color: PARCEL_COLORS.textPrimary,
    paddingVertical: 0,
  },
  metricUnit: { fontSize: 11, fontWeight: '700', color: PARCEL_COLORS.textSecondary },

  weightStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#ECFDF5',
    borderRadius: 12,
    paddingHorizontal: 11,
    paddingVertical: 8,
    borderWidth: 1,
    borderColor: '#A7F3D0',
  },
  weightStripText: { fontSize: 11.5, fontWeight: '600', color: '#065F46' },
  weightStripBold: { fontWeight: '900' },
  weightStripHint: { fontSize: 10, fontWeight: '600', color: '#047857', marginTop: 1 },

  handlingList: { gap: 4 },
  handlingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 4,
  },
  handlingLabelWrap: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  handlingLabel: { fontSize: 13, fontWeight: '700', color: PARCEL_COLORS.textPrimary },

  attestRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#F5F7F6',
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 9,
  },
  attestText: { flex: 1, fontSize: 11.5, fontWeight: '600', color: PARCEL_COLORS.textSecondary, lineHeight: 15 },

  quoteCard: {
    backgroundColor: '#0F172A',
    borderRadius: PARCEL_RADIUS.lg,
    padding: 14,
    gap: 10,
  },
  quoteHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  quoteLabel: { fontSize: 9.5, fontWeight: '900', color: '#A7F3D0', letterSpacing: 0.9 },
  quotePrice: { fontSize: 24, fontWeight: '900', color: '#FFFFFF' },
  quoteMetaPill: {
    backgroundColor: 'rgba(255,255,255,0.12)',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  quoteMetaText: { color: '#FFFFFF', fontSize: 11.5, fontWeight: '800' },
  breakdownList: {
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.12)',
    paddingTop: 8,
    gap: 5,
  },
  breakdownRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 10 },
  breakdownLabel: { flex: 1, color: '#CBD5E1', fontSize: 11.5, fontWeight: '600' },
  breakdownAmt: { color: '#FFFFFF', fontSize: 12, fontWeight: '800' },
  quoteDisclosure: { color: '#94A3B8', fontSize: 10, fontWeight: '600', lineHeight: 14 },

  errorBox: {
    backgroundColor: '#FEF2F2',
    borderRadius: 12,
    padding: 11,
    borderWidth: 1,
    borderColor: '#FECACA',
  },
  errorText: { color: '#B91C1C', fontSize: 12.5, fontWeight: '700' },

  footer: {
    paddingHorizontal: 14,
    paddingVertical: 11,
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: '#E5EAE7',
  },
  footerDual: { flexDirection: 'row', gap: 10 },
  recalcBtn: {
    paddingHorizontal: 18,
    borderRadius: 999,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  recalcBtnText: { fontSize: 14, fontWeight: '800', color: PARCEL_COLORS.textPrimary },
  primaryCta: {
    backgroundColor: '#0F172A',
    borderRadius: 999,
    minHeight: 50,
    alignItems: 'center',
    justifyContent: 'center',
  },
  confirmCta: { backgroundColor: '#047857' },
  primaryCtaText: { color: '#FFFFFF', fontSize: 15, fontWeight: '900' },
  ctaDisabled: { opacity: 0.45 },
  ctaPressed: { opacity: 0.88, transform: [{ scale: 0.99 }] },
  pressedFade: { opacity: 0.85 },

  fullModalContainer: { flex: 1, backgroundColor: '#FFFFFF' },
  fullModalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#E5EAE7',
  },
  fullModalScroll: { padding: 18, gap: 16 },
  fullModalIntro: { fontSize: 13.5, fontWeight: '600', color: PARCEL_COLORS.textSecondary, lineHeight: 19 },
  fullField: { gap: 6 },
  fullFieldLabel: { fontSize: 12.5, fontWeight: '800', color: PARCEL_COLORS.textPrimary },
  fullInput: {
    backgroundColor: '#F5F7F6',
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 13,
    fontSize: 15,
    fontWeight: '700',
    color: PARCEL_COLORS.textPrimary,
    borderWidth: 1,
    borderColor: '#DCE4DF',
  },
  fullTextarea: { minHeight: 92 },
  phoneWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F5F7F6',
    borderRadius: 14,
    paddingHorizontal: 14,
    borderWidth: 1,
    borderColor: '#DCE4DF',
    gap: 8,
  },
  phonePrefix: { fontSize: 15, fontWeight: '800', color: PARCEL_COLORS.textSecondary },
  phoneInput: {
    flex: 1,
    paddingVertical: 13,
    fontSize: 15,
    fontWeight: '700',
    color: PARCEL_COLORS.textPrimary,
  },

  infoBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.52)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  infoDialog: {
    width: '100%',
    maxWidth: 360,
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 18,
    gap: 10,
  },
  infoDialogTitle: { fontSize: 16, fontWeight: '900', color: PARCEL_COLORS.textPrimary },
  infoDialogBody: { fontSize: 13.5, fontWeight: '600', color: PARCEL_COLORS.textSecondary, lineHeight: 20 },
  infoDialogBtn: {
    marginTop: 6,
    backgroundColor: '#0F172A',
    borderRadius: 999,
    paddingVertical: 12,
    alignItems: 'center',
  },
  infoDialogBtnText: { color: '#FFFFFF', fontSize: 14, fontWeight: '900' },
});
