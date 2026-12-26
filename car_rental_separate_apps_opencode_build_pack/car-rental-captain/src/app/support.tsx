import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import * as Location from 'expo-location';
import { router } from 'expo-router';
import {
  Activity,
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  ChevronRight,
  FileText,
  LifeBuoy,
  Phone,
  Search,
  ShieldAlert,
  ShieldCheck,
  Ticket,
  X,
} from 'lucide-react-native';
import { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Linking,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import Animated, { FadeInDown, FadeInUp, useReducedMotion } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import Svg, { Defs, LinearGradient, RadialGradient, Rect, Stop } from 'react-native-svg';
import { API_BASE, api, newIdempotencyKey } from '../api/client';
import { PrimaryButton, SecondaryButton, StatusPill } from '../components/ui/Primitives';
import { SkeletonBlock } from '../components/ui/Skeleton';
import { ASSETS_3D } from '../constants/assets3d';
import { useCaptainI18n } from '../lib/language';
import {
  SUPPORT_CATEGORY_OPTIONS,
  SUPPORT_PHONE_NUMBER,
  SUPPORT_PRIORITY_OPTIONS,
  SUPPORT_SLA_POLICY_NOTE,
  buildMobileSupportSlaBadge,
  formatSupportDateTime,
  supportCategoryLabel,
  supportEventLabel,
  supportPriorityLabel,
  supportPriorityTone,
  supportSenderLabel,
  supportStatusLabel,
  supportStatusTone,
  validateSupportMessageDraft,
  validateSupportTicketDraft,
  type MobileSupportAttachmentUpload,
  type MobileSupportTicket,
  type MobileSupportTicketSummary,
} from '../lib/support-view';
import { captainTheme, colors, elevation, fonts, radii, spacing } from '../theme/tokens';

const p = colors.light;

type SupportTab = 'new' | 'tickets' | 'help';

function openAttachmentUrl(url?: string) {
  if (!url) return;
  let absolute = url;
  if (!/^https?:\/\//i.test(url)) {
    try {
      absolute = `${new URL(API_BASE).origin}${url.startsWith('/') ? '' : '/'}${url}`;
    } catch {
      absolute = url;
    }
  }
  void Linking.openURL(absolute).catch(() => undefined);
}

export default function CaptainSupportScreen() {
  const qc = useQueryClient();
  const { t } = useCaptainI18n();
  const reduceMotion = useReducedMotion();
  const [tab, setTab] = useState<SupportTab>('new');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [selectedTicketId, setSelectedTicketId] = useState<string | null>(null);
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('ride');
  const [priority, setPriority] = useState('medium');
  const [rideId, setRideId] = useState('');
  const [ticketAttachment, setTicketAttachment] = useState<MobileSupportAttachmentUpload | null>(null);
  const [replyText, setReplyText] = useState('');
  const [replyAttachment, setReplyAttachment] = useState<MobileSupportAttachmentUpload | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [confirmSos, setConfirmSos] = useState(false);
  const [ticketSearch, setTicketSearch] = useState('');
  const [ticketFilter, setTicketFilter] = useState<'all' | 'open' | 'closed'>('all');

  const ticketsQuery = useQuery({
    queryKey: ['captain-support-tickets'],
    queryFn: () => api<MobileSupportTicketSummary[]>('/rider/rides/support/tickets?limit=30'),
  });
  const tickets = ticketsQuery.data ?? [];

  const filteredTickets = useMemo(() => {
    const q = ticketSearch.trim().toLowerCase();
    return tickets.filter((tk) => {
      const st = String(tk.status || '').toLowerCase();
      if (ticketFilter === 'closed' && st !== 'closed' && st !== 'resolved') return false;
      if (ticketFilter === 'open' && (st === 'closed' || st === 'resolved')) return false;
      if (q) {
        const hay = `${tk.ticketId} ${tk.subject} ${tk.category} ${tk.rideId || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [tickets, ticketFilter, ticketSearch]);

  const detailQuery = useQuery({
    queryKey: ['captain-support-ticket', selectedTicketId],
    queryFn: () => api<MobileSupportTicket>(`/rider/rides/support/tickets/${selectedTicketId}`),
    enabled: Boolean(selectedTicketId),
  });
  const detail = selectedTicketId ? detailQuery.data ?? null : null;

  const sosMutation = useMutation({
    mutationFn: async () => {
      let lat = 0;
      let lng = 0;
      let accuracyM = 0;
      let hasGeo = false;
      const perm = await Location.requestForegroundPermissionsAsync().catch(() => null);
      if (perm?.status === 'granted') {
        const pos = await Location.getCurrentPositionAsync({
          accuracy: Location.Accuracy.Balanced,
        })
          .catch(() => Location.getLastKnownPositionAsync().catch(() => null));
        if (pos && Number.isFinite(pos.coords.latitude) && Number.isFinite(pos.coords.longitude)) {
          lat = pos.coords.latitude;
          lng = pos.coords.longitude;
          accuracyM = Math.max(1, Math.round(pos.coords.accuracy ?? 15));
          hasGeo = true;
        }
      }
      return api<{ id?: string }>('/rider/sos', {
        method: 'POST',
        idempotencyKey: newIdempotencyKey(),
        body: {
          ...(hasGeo ? { geo: { lat, lng }, accuracyM } : {}),
          note: hasGeo
            ? 'SOS raised from Pilot Support screen'
            : 'SOS raised from Pilot Support screen (GPS unavailable)',
        },
      });
    },
    onSuccess: (res) => {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => undefined);
      setConfirmSos(false);
      setError('');
      setNotice(`SOS alert raised (${res?.id || 'sent'}). Support has been notified.`);
    },
    onError: (err: Error) => {
      setConfirmSos(false);
      setError(err.message);
    },
  });

  const createMutation = useMutation({
    mutationFn: (input: {
      subject: string;
      description: string;
      category: string;
      priority: string;
      rideId?: string;
      attachment?: MobileSupportAttachmentUpload | null;
    }) =>
      api<MobileSupportTicket>('/rider/rides/support/tickets', {
        method: 'POST',
        idempotencyKey: newIdempotencyKey(),
        body: {
          subject: input.subject,
          description: input.description,
          category: input.category,
          priority: input.priority,
          ...(input.rideId ? { rideId: input.rideId } : {}),
          ...(input.attachment ? { attachments: [input.attachment] } : {}),
        },
      }),
    onSuccess: (ticket) => {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      setError('');
      setNotice(`Ticket ${ticket.ticketId} created. ${supportStatusLabel(ticket.status)}.`);
      setSubject('');
      setDescription('');
      setRideId('');
      setTicketAttachment(null);
      setSelectedTicketId(ticket.ticketId);
      setTab('tickets');
      setNowMs(Date.now());
      void qc.invalidateQueries({ queryKey: ['captain-support-tickets'] });
      void qc.invalidateQueries({ queryKey: ['captain-support-ticket', ticket.ticketId] });
    },
    onError: (err: Error) => {
      setNotice('');
      setError(err.message);
    },
  });

  const replyMutation = useMutation({
    mutationFn: (input: { ticketId: string; text: string; attachment?: MobileSupportAttachmentUpload | null }) =>
      api<MobileSupportTicket>(`/rider/rides/support/tickets/${input.ticketId}/messages`, {
        method: 'POST',
        idempotencyKey: newIdempotencyKey(),
        body: {
          text: input.text,
          ...(input.attachment ? { attachments: [input.attachment] } : {}),
        },
      }),
    onSuccess: (ticket) => {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      setError('');
      setNotice(
        ticket.status === 'open'
          ? 'Reply sent. Your SLA timer resumed.'
          : `Reply sent. Ticket is ${supportStatusLabel(ticket.status).toLowerCase()}.`,
      );
      setReplyText('');
      setReplyAttachment(null);
      setNowMs(Date.now());
      void qc.invalidateQueries({ queryKey: ['captain-support-tickets'] });
      void qc.invalidateQueries({ queryKey: ['captain-support-ticket', ticket.ticketId] });
    },
    onError: (err: Error) => {
      setNotice('');
      setError(err.message);
    },
  });

  const pickAttachment = async (setter: (value: MobileSupportAttachmentUpload | null) => void) => {
    setError('');
    try {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (perm.status !== 'granted') {
        setError('Photo library permission is required to attach proof.');
        return;
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        quality: 0.5,
        base64: true,
      });
      if (result.canceled) return;
      const asset = result.assets[0];
      if (!asset?.base64) {
        setError('Could not read the selected photo. Try another image.');
        return;
      }
      setter({
        fileName: asset.fileName || 'support-proof.jpg',
        mimeType: asset.mimeType || 'image/jpeg',
        dataBase64: asset.base64,
      });
    } catch (err: any) {
      setError(err?.message || 'Could not open photo library.');
    }
  };

  const submitTicket = () => {
    const validation = validateSupportTicketDraft({ subject, description });
    if (!validation.ok) {
      setError(validation.error || 'Check ticket details');
      return;
    }
    setError('');
    createMutation.mutate({
      subject: subject.trim(),
      description: description.trim(),
      category,
      priority,
      ...(rideId.trim() ? { rideId: rideId.trim() } : {}),
      attachment: ticketAttachment,
    });
  };

  const sendReply = () => {
    if (!selectedTicketId) return;
    const validation = validateSupportMessageDraft(replyText, replyAttachment ? 1 : 0);
    if (!validation.ok) {
      setError(validation.error || 'Write a message');
      return;
    }
    setError('');
    replyMutation.mutate({
      ticketId: selectedTicketId,
      text: replyText.trim(),
      attachment: replyAttachment,
    });
  };

  const shortcuts = [
    { title: 'Help Assistant (FAQ-first)', sub: 'Instant answers & ticket escalation', Icon: LifeBuoy, route: '/help' as const },
    { title: 'Device & GPS Health', sub: 'Check permissions & alert delay', Icon: Activity, route: '/health' as const },
    { title: 'KYC Verification', sub: 'Identity & payout account status', Icon: ShieldCheck, route: '/kyc' as const },
    { title: 'Documents Vault', sub: 'DL, RC, Insurance & PUC', Icon: FileText, route: '/documents' as const },
    { title: 'Training & Complete FAQ', sub: 'Guides, Terms & Privacy Policy', Icon: BookOpen, route: '/training' as const },
  ];

  return (
    <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
      <View style={styles.topBar}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back"
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)/home'))}
          style={({ pressed }) => [styles.backBtn, pressed && styles.pressed]}
        >
          <ArrowLeft color={p.onSurface} size={20} strokeWidth={2.3} />
        </Pressable>
        <View style={styles.topCopy}>
          <Text style={styles.topTitle}>{t('menuSupport')}</Text>
          <Text style={styles.topSub}>Emergency SOS, 24×7 helpdesk &amp; tickets</Text>
        </View>
      </View>

      <ScrollView
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={ticketsQuery.isRefetching || detailQuery.isRefetching}
            onRefresh={() => {
              setNowMs(Date.now());
              void ticketsQuery.refetch();
              if (selectedTicketId) void detailQuery.refetch();
            }}
            tintColor={p.primary}
          />
        }
      >
        {/* Obsidian-Emerald Emergency SOS Hero */}
        <Animated.View
          entering={reduceMotion ? undefined : FadeInDown.duration(240)}
          style={styles.sosCard}
        >
          <View pointerEvents="none" style={styles.glowBg}>
            <Svg width="100%" height="100%">
              <Defs>
                <RadialGradient id="sosGlow" cx="90%" cy="15%" rx="70%" ry="76%">
                  <Stop offset="0" stopColor="#EF4444" stopOpacity="0.3" />
                  <Stop offset="1" stopColor={captainTheme.obsidian} stopOpacity="0" />
                </RadialGradient>
                <LinearGradient id="sosSheen" x1="0" y1="0" x2="1" y2="1">
                  <Stop offset="0" stopColor="#FFFFFF" stopOpacity="0.09" />
                  <Stop offset="1" stopColor="#000000" stopOpacity="0.2" />
                </LinearGradient>
              </Defs>
              <Rect x="0" y="0" width="100%" height="100%" fill="url(#sosGlow)" />
              <Rect x="0" y="0" width="100%" height="100%" fill="url(#sosSheen)" />
            </Svg>
          </View>

          <View style={styles.sosTopRow}>
            <View style={styles.sosCopy}>
              <View style={styles.sosBadge}>
                <ShieldAlert color="#FCA5A5" size={11} strokeWidth={2.5} />
                <Text style={styles.sosBadgeText}>24×7 SAFETY OPS</Text>
              </View>
              <Text style={styles.sosTitle}>Emergency SOS</Text>
              <Text style={styles.sosBody}>
                In immediate danger or accident? Share live GPS with Safety Ops instantly.
              </Text>
            </View>
            <View style={styles.artWrap}>
              <Image
                source={ASSETS_3D.utility.sos}
                style={styles.artImg}
                contentFit="cover"
                cachePolicy="memory-disk"
              />
              <View pointerEvents="none" style={styles.artRim} />
            </View>
          </View>

          <View style={styles.actionRow}>
            {confirmSos ? (
              <>
                <Pressable
                  accessibilityRole="button"
                  disabled={sosMutation.isPending}
                  onPress={() => sosMutation.mutate()}
                  style={({ pressed }) => [styles.sosBtn, pressed && styles.pressed]}
                >
                  {sosMutation.isPending ? (
                    <ActivityIndicator color="#FFFFFF" size="small" />
                  ) : (
                    <>
                      <ShieldAlert color="#FFFFFF" size={16} strokeWidth={2.5} />
                      <Text style={styles.sosBtnText}>Confirm SOS</Text>
                    </>
                  )}
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  disabled={sosMutation.isPending}
                  onPress={() => setConfirmSos(false)}
                  style={({ pressed }) => [styles.callBtn, pressed && styles.pressed]}
                >
                  <X color="#D1FAE5" size={15} strokeWidth={2.4} />
                  <Text style={styles.callBtnText}>Cancel</Text>
                </Pressable>
              </>
            ) : (
              <>
                <Pressable
                  accessibilityRole="button"
                  disabled={sosMutation.isPending}
                  onPress={() => {
                    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy).catch(() => undefined);
                    setConfirmSos(true);
                  }}
                  style={({ pressed }) => [styles.sosBtn, pressed && styles.pressed]}
                >
                  <LifeBuoy color="#FFFFFF" size={16} strokeWidth={2.4} />
                  <Text style={styles.sosBtnText}>Raise SOS</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Call support toll-free"
                  onPress={() => void Linking.openURL(`tel:${SUPPORT_PHONE_NUMBER}`)}
                  style={({ pressed }) => [styles.callBtn, pressed && styles.pressed]}
                >
                  <Phone color="#D1FAE5" size={15} strokeWidth={2.3} />
                  <Text style={styles.callBtnText}>Call 24×7</Text>
                </Pressable>
              </>
            )}
          </View>
        </Animated.View>

        {notice ? (
          <View style={styles.okBox}>
            <CheckCircle2 color="#047857" size={16} strokeWidth={2.4} />
            <Text style={styles.okText}>{notice}</Text>
            <Pressable hitSlop={8} onPress={() => setNotice('')}>
              <X color="#047857" size={14} strokeWidth={2.4} />
            </Pressable>
          </View>
        ) : null}
        {error ? (
          <View style={styles.errBox}>
            <Text style={[styles.errText, styles.flexOne]}>{error}</Text>
            <Pressable hitSlop={8} onPress={() => setError('')}>
              <X color="#B91C1C" size={14} strokeWidth={2.4} />
            </Pressable>
          </View>
        ) : null}

        {/* Recessed 3-Tab Switcher */}
        <View style={styles.segment} accessibilityRole="tablist">
          {(
            [
              { id: 'new', label: 'New Ticket' },
              { id: 'tickets', label: `My Tickets (${tickets.length})` },
              { id: 'help', label: 'Quick Help' },
            ] as const
          ).map((item) => {
            const active = tab === item.id;
            return (
              <Pressable
                key={item.id}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                onPress={() => {
                  void Haptics.selectionAsync().catch(() => undefined);
                  setTab(item.id);
                }}
                style={({ pressed }) => [
                  styles.segItem,
                  active && styles.segItemActive,
                  pressed && !active && styles.segPressed,
                ]}
              >
                <Text style={[styles.segText, active && styles.segTextActive]} numberOfLines={1}>
                  {item.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {/* New Ticket Tab */}
        {tab === 'new' ? (
          <Animated.View
            entering={reduceMotion ? undefined : FadeInUp.duration(200)}
            style={styles.panelCard}
          >
            <View style={styles.panelHead}>
              <Text style={styles.panelHeadText}>RAISE A SUPPORT TICKET</Text>
            </View>
            <View style={styles.formBody}>
              <Text style={styles.label}>Category</Text>
              <View style={styles.chipRow}>
                {SUPPORT_CATEGORY_OPTIONS.map((option) => {
                  const active = category === option.id;
                  return (
                    <Pressable
                      key={option.id}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                      onPress={() => {
                        void Haptics.selectionAsync().catch(() => undefined);
                        setCategory(option.id);
                      }}
                      style={[styles.chip, active && styles.chipActive]}
                    >
                      <Text style={[styles.chipText, active && styles.chipTextActive]}>
                        {option.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              <Text style={styles.label}>Priority</Text>
              <View style={styles.chipRow}>
                {SUPPORT_PRIORITY_OPTIONS.map((option) => {
                  const active = priority === option.id;
                  return (
                    <Pressable
                      key={option.id}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                      onPress={() => {
                        void Haptics.selectionAsync().catch(() => undefined);
                        setPriority(option.id);
                      }}
                      style={[styles.chip, active && styles.chipActive]}
                    >
                      <Text style={[styles.chipText, active && styles.chipTextActive]}>
                        {option.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              <TextInput
                accessibilityLabel="Ticket subject"
                value={subject}
                onChangeText={setSubject}
                placeholder="Subject (3–140 chars)"
                placeholderTextColor={p.outline}
                maxLength={140}
                style={styles.input}
              />
              <TextInput
                accessibilityLabel="Ticket description"
                value={description}
                onChangeText={setDescription}
                placeholder="Describe what happened"
                placeholderTextColor={p.outline}
                multiline
                maxLength={4000}
                style={[styles.input, styles.textArea]}
              />
              <TextInput
                accessibilityLabel="Optional linked ride id"
                value={rideId}
                onChangeText={setRideId}
                placeholder="Ride ID (optional)"
                placeholderTextColor={p.outline}
                autoCapitalize="none"
                maxLength={120}
                style={styles.input}
              />
              <View style={styles.attachRow}>
                <SecondaryButton
                  label={ticketAttachment ? 'Replace photo' : 'Attach photo'}
                  onPress={() => void pickAttachment(setTicketAttachment)}
                  style={styles.flexBtn}
                />
                {ticketAttachment ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => setTicketAttachment(null)}
                    style={styles.removeChip}
                  >
                    <X color="#B91C1C" size={13} strokeWidth={2.5} />
                    <Text style={styles.removeChipText} numberOfLines={1}>
                      {ticketAttachment.fileName}
                    </Text>
                  </Pressable>
                ) : null}
              </View>
              <PrimaryButton
                label="Submit Support Ticket"
                loading={createMutation.isPending}
                disabled={createMutation.isPending}
                onPress={submitTicket}
              />
            </View>
          </Animated.View>
        ) : null}

        {/* My Tickets & Timeline Tab */}
        {tab === 'tickets' ? (
          <Animated.View
            entering={reduceMotion ? undefined : FadeInUp.duration(200)}
            style={styles.stack}
          >
            {ticketsQuery.isLoading ? (
              <View style={styles.stack}>
                {[0, 1, 2].map((i) => (
                  <SkeletonBlock key={i} width="100%" height={92} borderRadius={radii.xl} />
                ))}
              </View>
            ) : ticketsQuery.error ? (
              <View style={styles.errBox}>
                <Text style={styles.errText}>{(ticketsQuery.error as Error).message}</Text>
                <PrimaryButton label="Retry" onPress={() => void ticketsQuery.refetch()} />
              </View>
            ) : tickets.length === 0 ? (
              <View style={styles.emptyCard}>
                <Ticket color={p.primary} size={26} strokeWidth={2.1} />
                <Text style={styles.emptyTitle}>No support tickets yet</Text>
                <Text style={styles.hintCenter}>
                  Raise a ticket in the New Ticket tab to track SLA status and agent replies here.
                </Text>
              </View>
            ) : (
              <>
                <View style={styles.ticketControls}>
                  <View style={styles.searchBox}>
                    <Search color={p.onSurfaceVariant} size={14} strokeWidth={2.2} />
                    <TextInput
                      value={ticketSearch}
                      onChangeText={setTicketSearch}
                      placeholder="Search ticket ID, subject, ride..."
                      placeholderTextColor="#7A8982"
                      style={styles.searchInput}
                    />
                    {ticketSearch ? (
                      <Pressable hitSlop={8} onPress={() => setTicketSearch('')}>
                        <X color={p.onSurfaceVariant} size={14} strokeWidth={2.4} />
                      </Pressable>
                    ) : null}
                  </View>
                  <View style={styles.filterRow}>
                    {(['all', 'open', 'closed'] as const).map((f) => {
                      const active = ticketFilter === f;
                      return (
                        <Pressable
                          key={f}
                          onPress={() => setTicketFilter(f)}
                          style={[styles.filterPill, active && styles.filterPillActive]}
                        >
                          <Text style={[styles.filterPillText, active && styles.filterPillTextActive]}>
                            {f === 'all' ? 'All' : f === 'open' ? 'Open' : 'Closed'}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
                {filteredTickets.length === 0 ? (
                  <View style={styles.emptyCard}>
                    <Text style={styles.hintCenter}>No tickets match your search or filter.</Text>
                  </View>
                ) : (
                  filteredTickets.map((ticket) => {
                    const slaBadge = buildMobileSupportSlaBadge(ticket, nowMs);
                    const active = selectedTicketId === ticket.ticketId;
                    return (
                      <Pressable
                        key={ticket.ticketId}
                        accessibilityRole="button"
                        accessibilityLabel={`Open ticket ${ticket.ticketId}: ${ticket.subject}`}
                        onPress={() => {
                          void Haptics.selectionAsync().catch(() => undefined);
                          setSelectedTicketId(active ? null : ticket.ticketId);
                        }}
                        style={[styles.ticketCard, active && styles.ticketCardActive]}
                      >
                        <View style={styles.ticketHead}>
                          <Text style={styles.ticketId}>{ticket.ticketId}</Text>
                          <View style={styles.pillRow}>
                            <StatusPill
                              label={supportStatusLabel(ticket.status)}
                              tone={supportStatusTone(ticket.status)}
                            />
                            <StatusPill label={slaBadge.label} tone={slaBadge.tone} />
                          </View>
                        </View>
                        <Text style={styles.ticketSubject}>{ticket.subject}</Text>
                        <Text style={styles.hint}>
                          {supportCategoryLabel(ticket.category)} · {supportPriorityLabel(ticket.priority)}
                          {ticket.rideId ? ` · ride ${ticket.rideId}` : ''} · {ticket.messageCount} msg
                        </Text>
                        <Text style={styles.hint}>{slaBadge.detail}</Text>
                      </Pressable>
                    );
                  })
                )}
              </>
            )}

            {selectedTicketId ? (
              <View style={styles.panelCard}>
                <View style={styles.panelHead}>
                  <Text style={styles.panelHeadText}>TICKET TIMELINE &amp; CHAT</Text>
                </View>
                {detailQuery.isLoading ? (
                  <View style={styles.formBody}>
                    <SkeletonBlock width="100%" height={70} borderRadius={radii.md} />
                  </View>
                ) : detailQuery.error ? (
                  <View style={styles.formBody}>
                    <Text style={styles.errText}>{(detailQuery.error as Error).message}</Text>
                  </View>
                ) : detail ? (
                  <View style={styles.formBody}>
                    <View style={styles.ticketHead}>
                      <View style={styles.flexOne}>
                        <Text style={styles.ticketId}>{detail.ticketId}</Text>
                        <Text style={styles.ticketSubject}>{detail.subject}</Text>
                      </View>
                      <StatusPill
                        label={supportStatusLabel(detail.status)}
                        tone={supportStatusTone(detail.status)}
                      />
                    </View>
                    <View style={styles.pillRow}>
                      <StatusPill
                        label={buildMobileSupportSlaBadge(detail, nowMs).label}
                        tone={buildMobileSupportSlaBadge(detail, nowMs).tone}
                      />
                      <StatusPill
                        label={supportPriorityLabel(detail.priority)}
                        tone={supportPriorityTone(detail.priority)}
                      />
                      {detail.escalationLevel > 0 ? (
                        <StatusPill label={`Escalation L${detail.escalationLevel}`} tone="danger" />
                      ) : null}
                      {detail.assignee ? (
                        <StatusPill label={`Agent ${detail.assignee}`} tone="neutral" />
                      ) : null}
                    </View>
                    <Text style={styles.hint}>
                      First response due {formatSupportDateTime(detail.firstResponseDueAt)} ·
                      resolution due {formatSupportDateTime(detail.resolutionDueAt)}
                    </Text>
                    <Text style={styles.hint}>{SUPPORT_SLA_POLICY_NOTE}</Text>

                    <View style={styles.thread}>
                      {detail.messages.map((message) => (
                        <View
                          key={message.messageId}
                          style={[
                            styles.messageBubble,
                            message.senderType === 'support'
                              ? styles.messageSupport
                              : styles.messageMine,
                          ]}
                        >
                          <View style={styles.messageHead}>
                            <Text style={styles.messageSender}>{supportSenderLabel(message)}</Text>
                            <Text style={styles.messageTime}>
                              {formatSupportDateTime(message.createdAt)}
                            </Text>
                          </View>
                          {message.text ? <Text style={styles.messageText}>{message.text}</Text> : null}
                          {message.attachments.map((attachment) => (
                            <Pressable
                              key={attachment.attachmentId}
                              accessibilityRole="button"
                              onPress={() => openAttachmentUrl(attachment.url)}
                              style={styles.attachmentBtn}
                            >
                              <FileText color={p.primary} size={14} />
                              <Text style={styles.attachmentText}>
                                {attachment.fileName} (
                                {Math.max(1, Math.round(attachment.sizeBytes / 1024))} KB)
                              </Text>
                            </Pressable>
                          ))}
                        </View>
                      ))}
                    </View>

                    {detail.status !== 'closed' ? (
                      <View style={styles.replyBox}>
                        <Text style={styles.label}>Reply to support</Text>
                        <TextInput
                          accessibilityLabel="Reply message"
                          value={replyText}
                          onChangeText={setReplyText}
                          placeholder="Write a reply…"
                          placeholderTextColor={p.outline}
                          multiline
                          maxLength={4000}
                          style={[styles.input, styles.textArea]}
                        />
                        <View style={styles.attachRow}>
                          <SecondaryButton
                            label={replyAttachment ? 'Replace photo' : 'Attach photo'}
                            onPress={() => void pickAttachment(setReplyAttachment)}
                            style={styles.flexBtn}
                          />
                          {replyAttachment ? (
                            <Pressable
                              accessibilityRole="button"
                              onPress={() => setReplyAttachment(null)}
                              style={styles.removeChip}
                            >
                              <X color="#B91C1C" size={13} strokeWidth={2.5} />
                              <Text style={styles.removeChipText} numberOfLines={1}>
                                {replyAttachment.fileName}
                              </Text>
                            </Pressable>
                          ) : null}
                        </View>
                        <PrimaryButton
                          label="Send Reply"
                          loading={replyMutation.isPending}
                          disabled={replyMutation.isPending}
                          onPress={sendReply}
                        />
                      </View>
                    ) : (
                      <Text style={styles.hint}>
                        This ticket is closed. Raise a new ticket if you need more help.
                      </Text>
                    )}

                    <View style={styles.timeline}>
                      <Text style={styles.label}>Activity</Text>
                      {detail.events
                        .slice()
                        .reverse()
                        .slice(0, 20)
                        .map((event) => (
                          <View key={event.eventId} style={styles.eventRow}>
                            <Text style={styles.eventText}>{supportEventLabel(event)}</Text>
                            <Text style={styles.eventTime}>
                              {formatSupportDateTime(event.createdAt)}
                            </Text>
                          </View>
                        ))}
                    </View>
                  </View>
                ) : null}
              </View>
            ) : null}
          </Animated.View>
        ) : null}

        {/* Quick Help Tab */}
        {tab === 'help' ? (
          <Animated.View
            entering={reduceMotion ? undefined : FadeInUp.duration(200)}
            style={styles.stack}
          >
            <View style={styles.panelCard}>
              <View style={styles.panelHead}>
                <Text style={styles.panelHeadText}>QUICK SHORTCUTS</Text>
              </View>
              {shortcuts.map((item, idx) => (
                <Pressable
                  key={item.route}
                  accessibilityRole="button"
                  onPress={() => router.push(item.route)}
                  style={({ pressed }) => [
                    styles.shortcutRow,
                    idx < shortcuts.length - 1 && styles.rowBorder,
                    pressed && styles.pressed,
                  ]}
                >
                  <View style={styles.rowIcon}>
                    <item.Icon color={p.primary} size={17} strokeWidth={2.3} />
                  </View>
                  <View style={styles.flexOne}>
                    <Text style={styles.rowTitle}>{item.title}</Text>
                    <Text style={styles.rowSub}>{item.sub}</Text>
                  </View>
                  <ChevronRight color={p.outline} size={17} />
                </Pressable>
              ))}
            </View>
            <View style={styles.ticketHint}>
              <Ticket color={p.primary} size={16} strokeWidth={2.2} />
              <Text style={styles.hint}>
                Call 24×7 support at {SUPPORT_PHONE_NUMBER}. Never share your login OTP or personal bank PIN.
              </Text>
            </View>
          </Animated.View>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: p.background },
  topBar: {
    width: '100%',
    maxWidth: 720,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: spacing.pageMargin,
    paddingVertical: 6,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#EDF2EE',
  },
  backBtn: {
    width: 34,
    height: 34,
    borderRadius: 9,
    backgroundColor: '#F4F7F5',
    borderWidth: 1,
    borderColor: '#E2E9E4',
    alignItems: 'center',
    justifyContent: 'center',
  },
  flexOne: { flex: 1 },
  ticketControls: { gap: 6 },
  searchBox: {
    height: 36,
    borderRadius: 9,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E9E4',
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    gap: 7,
  },
  searchInput: {
    flex: 1,
    fontFamily: fonts.medium,
    fontSize: 12.5,
    color: p.onSurface,
    paddingVertical: 0,
  },
  filterRow: { flexDirection: 'row', gap: 6 },
  filterPill: {
    flex: 1,
    height: 28,
    borderRadius: 8,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E9E4',
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterPillActive: { backgroundColor: '#EBF5F0', borderColor: p.primary },
  filterPillText: { fontFamily: fonts.semibold, fontSize: 11.5, color: p.onSurfaceVariant },
  filterPillTextActive: { fontFamily: fonts.bold, color: p.primary },
  topCopy: { flex: 1 },
  topTitle: { fontFamily: fonts.extrabold, color: p.onSurface, fontSize: 16 },
  topSub: { fontFamily: fonts.medium, color: p.onSurfaceVariant, fontSize: 11 },
  scroll: {
    width: '100%',
    maxWidth: 720,
    alignSelf: 'center',
    paddingHorizontal: spacing.pageMargin,
    paddingBottom: 44,
    gap: 12,
  },
  sosCard: {
    backgroundColor: captainTheme.obsidian,
    borderRadius: radii.xl,
    padding: 18,
    gap: 13,
    borderWidth: 1,
    borderColor: 'rgba(248, 113, 113, 0.25)',
    overflow: 'hidden',
    ...elevation.floating,
  },
  glowBg: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
  sosTopRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  sosCopy: { flex: 1, gap: 4 },
  sosBadge: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(239, 68, 68, 0.2)',
    borderWidth: 1,
    borderColor: 'rgba(248, 113, 113, 0.4)',
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: radii.full,
  },
  sosBadgeText: {
    fontFamily: fonts.extrabold,
    color: '#FCA5A5',
    fontSize: 9.5,
    letterSpacing: 0.7,
  },
  sosTitle: { fontFamily: fonts.extrabold, color: '#FFFFFF', fontSize: 21 },
  sosBody: {
    fontFamily: fonts.medium,
    color: '#D1FAE5',
    fontSize: 12.5,
    lineHeight: 17.5,
  },
  artWrap: {
    width: 58,
    height: 58,
    borderRadius: 17,
    overflow: 'hidden',
    backgroundColor: captainTheme.obsidianSurface,
  },
  artImg: { width: '100%', height: '100%' },
  artRim: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    borderRadius: 17,
    borderWidth: 1.2,
    borderColor: 'rgba(248, 113, 113, 0.4)',
  },
  actionRow: { flexDirection: 'row', gap: 9 },
  sosBtn: {
    flex: 1.25,
    backgroundColor: '#DC2626',
    borderRadius: radii.full,
    minHeight: 46,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  sosBtnText: { fontFamily: fonts.extrabold, color: '#FFFFFF', fontSize: 13.5 },
  callBtn: {
    flex: 1,
    minHeight: 46,
    borderRadius: radii.full,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderWidth: 1,
    borderColor: 'rgba(167, 243, 208, 0.35)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  callBtnText: { fontFamily: fonts.bold, color: '#FFFFFF', fontSize: 13 },
  okBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderRadius: radii.lg,
    padding: 12,
  },
  okText: { flex: 1, fontFamily: fonts.bold, color: '#065F46', fontSize: 12.5 },
  errBox: {
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: radii.lg,
    padding: 12,
    gap: 8,
  },
  errText: { fontFamily: fonts.semibold, color: '#B91C1C', fontSize: 12.5 },
  segment: {
    flexDirection: 'row',
    backgroundColor: captainTheme.segmentTrack,
    borderRadius: radii.full,
    padding: 3,
    gap: 3,
  },
  segItem: {
    flex: 1,
    minHeight: 36,
    borderRadius: radii.full,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  segPressed: { backgroundColor: 'rgba(255, 255, 255, 0.5)' },
  segItemActive: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: captainTheme.borderHairline,
  },
  segText: { fontFamily: fonts.semibold, fontSize: 11.5, color: p.onSurfaceVariant },
  segTextActive: { fontFamily: fonts.bold, color: captainTheme.obsidian },
  panelCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: captainTheme.borderHairline,
    overflow: 'hidden',
  },
  panelHead: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: captainTheme.surfaceMuted,
    borderBottomWidth: 1,
    borderBottomColor: '#E1EAE3',
  },
  panelHeadText: {
    fontFamily: fonts.bold,
    color: p.primary,
    fontSize: 10.5,
    letterSpacing: 0.7,
  },
  formBody: { padding: 14, gap: 10 },
  stack: { gap: 10 },
  label: { fontFamily: fonts.bold, fontSize: 11.5, color: p.onSurfaceVariant, letterSpacing: 0.3 },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  chip: {
    borderRadius: radii.full,
    borderWidth: 1,
    borderColor: captainTheme.borderHairline,
    backgroundColor: captainTheme.surfaceMuted,
    paddingHorizontal: 12,
    paddingVertical: 7,
    minHeight: 34,
    justifyContent: 'center',
  },
  chipActive: { backgroundColor: captainTheme.obsidian, borderColor: captainTheme.obsidian },
  chipText: { fontFamily: fonts.bold, fontSize: 12, color: p.onSurfaceVariant },
  chipTextActive: { color: captainTheme.goldAccent },
  input: {
    minHeight: 46,
    borderRadius: radii.md,
    backgroundColor: captainTheme.surfaceMuted,
    borderWidth: 1,
    borderColor: captainTheme.borderHairline,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontFamily: fonts.medium,
    fontSize: 13.5,
    color: p.onSurface,
  },
  textArea: { minHeight: 86, textAlignVertical: 'top' },
  attachRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  flexBtn: { flexGrow: 1 },
  removeChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderRadius: radii.full,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    paddingHorizontal: 10,
    paddingVertical: 8,
    maxWidth: 180,
  },
  removeChipText: { fontFamily: fonts.bold, color: '#B91C1C', fontSize: 11.5 },
  hint: { fontFamily: fonts.medium, fontSize: 12, color: p.onSurfaceVariant, lineHeight: 17.5 },
  hintCenter: {
    fontFamily: fonts.medium,
    fontSize: 12.5,
    color: p.onSurfaceVariant,
    lineHeight: 17.5,
    textAlign: 'center',
  },
  emptyCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: captainTheme.borderHairline,
    alignItems: 'center',
    padding: 24,
    gap: 6,
  },
  emptyTitle: { fontFamily: fonts.extrabold, color: p.onBackground, fontSize: 15 },
  ticketCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: captainTheme.borderHairline,
    padding: 13,
    gap: 5,
  },
  ticketCardActive: { borderColor: '#10B981', backgroundColor: '#F3FCF7' },
  ticketHead: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 },
  ticketId: {
    fontFamily: fonts.extrabold,
    fontSize: 11,
    color: p.onSurfaceVariant,
    fontVariant: ['tabular-nums'],
  },
  ticketSubject: { fontFamily: fonts.bold, fontSize: 14, color: p.onSurface, flexShrink: 1 },
  pillRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 5 },
  thread: { gap: 8 },
  messageBubble: { borderRadius: radii.lg, padding: 10, gap: 4, borderWidth: 1 },
  messageMine: { backgroundColor: captainTheme.surfaceMuted, borderColor: captainTheme.borderHairline },
  messageSupport: { backgroundColor: '#ECFDF5', borderColor: '#A7F3D0' },
  messageHead: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  messageSender: { fontFamily: fonts.bold, fontSize: 11.5, color: p.onSurface },
  messageTime: { fontFamily: fonts.medium, fontSize: 10.5, color: p.onSurfaceVariant },
  messageText: { fontFamily: fonts.medium, fontSize: 13, color: p.onSurface, lineHeight: 18.5 },
  attachmentBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#FFFFFF',
    borderRadius: radii.md,
    paddingVertical: 7,
    paddingHorizontal: 9,
    marginTop: 2,
  },
  attachmentText: { flex: 1, fontFamily: fonts.bold, fontSize: 11.5, color: p.primary },
  replyBox: { gap: 8, borderTopWidth: 1, borderTopColor: captainTheme.dividerLight, paddingTop: 10 },
  timeline: { gap: 6, borderTopWidth: 1, borderTopColor: captainTheme.dividerLight, paddingTop: 10 },
  eventRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  eventText: { flex: 1, fontFamily: fonts.semibold, fontSize: 11.5, color: p.onSurfaceVariant },
  eventTime: { fontFamily: fonts.medium, fontSize: 10.5, color: p.onSurfaceVariant },
  shortcutRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    paddingHorizontal: 14,
    paddingVertical: 13,
  },
  rowBorder: { borderBottomWidth: 1, borderBottomColor: captainTheme.dividerLight },
  rowIcon: {
    width: 36,
    height: 36,
    borderRadius: 11,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowTitle: { fontFamily: fonts.bold, fontSize: 14, color: p.onBackground },
  rowSub: { fontFamily: fonts.medium, fontSize: 12, color: p.onSurfaceVariant },
  ticketHint: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderRadius: radii.lg,
    padding: 12,
  },
  pressed: { opacity: 0.8, transform: [{ scale: 0.98 }] },
});
