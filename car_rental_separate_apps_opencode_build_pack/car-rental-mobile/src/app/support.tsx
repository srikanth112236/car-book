import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import * as ImagePicker from 'expo-image-picker';
import { router } from 'expo-router';
import {
  ArrowLeft,
  CheckCircle2,
  ChevronRight,
  FileText,
  HelpCircle,
  Info,
  LifeBuoy,
  Phone,
  Shield,
  ShieldAlert,
} from 'lucide-react-native';
import { useState } from 'react';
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
import { SafeAreaView } from 'react-native-safe-area-context';
import { API_BASE, api, newIdempotencyKey } from '../api/client';
import { ListRowSkeleton, ShimmerProvider } from '../components/Skeleton';
import {
  AppCard,
  PrimaryButton,
  SecondaryButton,
  StatusPill,
} from '../components/ui/Primitives';
import { FALLBACK_APP_INFO, useAppInfoQuery } from '../lib/app-info';
import { useI18n } from '../lib/i18n';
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
import { colors, elevation, fonts, radii, spacing } from '../theme/tokens';

const p = colors.light;

type SupportTab = 'new' | 'tickets' | 'quick';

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

export default function CustomerSupportScreen() {
  const qc = useQueryClient();
  const { t } = useI18n();
  const [activeTab, setActiveTab] = useState<SupportTab>('new');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [selectedTicketId, setSelectedTicketId] = useState<string | null>(null);
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('ride');
  const [priority, setPriority] = useState('medium');
  const [rideId, setRideId] = useState('');
  const [ticketAttachment, setTicketAttachment] = useState<MobileSupportAttachmentUpload | null>(
    null,
  );
  const [replyText, setReplyText] = useState('');
  const [replyAttachment, setReplyAttachment] = useState<MobileSupportAttachmentUpload | null>(
    null,
  );
  const [nowMs, setNowMs] = useState(() => Date.now());

  const appInfoQuery = useAppInfoQuery();
  const appInfo = appInfoQuery.data?.info ?? FALLBACK_APP_INFO;
  const supportPhone = appInfo.support.phone || SUPPORT_PHONE_NUMBER;
  const supportPhoneDisplay = appInfo.support.phoneDisplay || '1800 123 4567';
  const emergencyNumber = appInfo.support.emergencyNumber || '112';
  const slaNote = appInfo.support.slaNote || SUPPORT_SLA_POLICY_NOTE;

  const ticketsQuery = useQuery({
    queryKey: ['customer-support-tickets'],
    queryFn: () => api<MobileSupportTicketSummary[]>('/portal/rides/support/tickets?limit=30'),
  });
  const tickets = ticketsQuery.data ?? [];

  const detailQuery = useQuery({
    queryKey: ['customer-support-ticket', selectedTicketId],
    queryFn: () => api<MobileSupportTicket>(`/portal/rides/support/tickets/${selectedTicketId}`),
    enabled: Boolean(selectedTicketId),
  });
  const detail = selectedTicketId ? detailQuery.data ?? null : null;

  const switchTab = (next: SupportTab) => {
    if (next === activeTab) return;
    void Haptics.selectionAsync();
    setActiveTab(next);
  };

  const createMutation = useMutation({
    mutationFn: (input: {
      subject: string;
      description: string;
      category: string;
      priority: string;
      rideId?: string;
      attachment?: MobileSupportAttachmentUpload | null;
    }) =>
      api<MobileSupportTicket>('/portal/rides/support/tickets', {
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
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setError('');
      setNotice(`Ticket ${ticket.ticketId} created. ${supportStatusLabel(ticket.status)}.`);
      setSubject('');
      setDescription('');
      setRideId('');
      setTicketAttachment(null);
      setSelectedTicketId(ticket.ticketId);
      setActiveTab('tickets');
      setNowMs(Date.now());
      void qc.invalidateQueries({ queryKey: ['customer-support-tickets'] });
      void qc.invalidateQueries({ queryKey: ['customer-support-ticket', ticket.ticketId] });
    },
    onError: (err: Error) => {
      setNotice('');
      setError(err.message);
    },
  });

  const replyMutation = useMutation({
    mutationFn: (input: {
      ticketId: string;
      text: string;
      attachment?: MobileSupportAttachmentUpload | null;
    }) =>
      api<MobileSupportTicket>(`/portal/rides/support/tickets/${input.ticketId}/messages`, {
        method: 'POST',
        idempotencyKey: newIdempotencyKey(),
        body: {
          text: input.text,
          ...(input.attachment ? { attachments: [input.attachment] } : {}),
        },
      }),
    onSuccess: (ticket) => {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setError('');
      setNotice(
        ticket.status === 'open'
          ? 'Reply sent. The support SLA timer resumed.'
          : `Reply sent. Ticket is ${supportStatusLabel(ticket.status).toLowerCase()}.`,
      );
      setReplyText('');
      setReplyAttachment(null);
      setNowMs(Date.now());
      void qc.invalidateQueries({ queryKey: ['customer-support-tickets'] });
      void qc.invalidateQueries({ queryKey: ['customer-support-ticket', ticket.ticketId] });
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

  const quickLinks = [
    {
      label: 'FAQ & Quick Answers',
      sub: `${appInfo.faq.items.length} instant answers`,
      Icon: HelpCircle,
      tab: 'faq',
    },
    {
      label: 'Terms & Conditions',
      sub: `Version v${appInfo.terms.version}`,
      Icon: FileText,
      tab: 'terms',
    },
    {
      label: 'Privacy Policy',
      sub: `Updated v${appInfo.privacy.version}`,
      Icon: Shield,
      tab: 'privacy',
    },
    {
      label: 'About Kwiqdo',
      sub: appInfo.about.headquarters,
      Icon: Info,
      tab: 'about',
    },
  ];

  return (
    <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
      <View style={styles.topBar}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Go back"
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)/profile'))}
          style={styles.backBtn}
        >
          <ArrowLeft color={p.onSurface} size={20} strokeWidth={2.3} />
        </Pressable>
        <View style={styles.topCopy}>
          <Text style={styles.topTitle}>{t('helpAndSupport')}</Text>
          <Text style={styles.topSub}>{appInfo.support.hours} · tickets &amp; SLA</Text>
        </View>
      </View>

      <View style={styles.heroWrap}>
        <View style={styles.heroCard}>
          <View style={styles.heroHead}>
            <View style={styles.heroIconWrap}>
              <LifeBuoy color="#9FFDD3" size={18} strokeWidth={2.3} />
            </View>
            <View style={styles.heroTitleWrap}>
              <Text style={styles.heroTitle}>Kwiqdo Support</Text>
              <Text style={styles.heroSub}>Helpline {supportPhoneDisplay}</Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Call emergency 112"
              onPress={() => void Linking.openURL(`tel:${emergencyNumber}`)}
              style={styles.sosChip}
            >
              <ShieldAlert color="#FFFFFF" size={13} strokeWidth={2.5} />
              <Text style={styles.sosChipText}>SOS {emergencyNumber}</Text>
            </Pressable>
          </View>

          <View style={styles.heroActions}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Call Kwiqdo support"
              onPress={() => void Linking.openURL(`tel:${supportPhone}`)}
              style={styles.callBtn}
            >
              <Phone color="#051610" size={15} strokeWidth={2.5} />
              <Text style={styles.callBtnText}>Call {supportPhoneDisplay}</Text>
            </Pressable>
          </View>

          <View style={styles.tabRail}>
            <Pressable
              accessibilityRole="tab"
              accessibilityState={{ selected: activeTab === 'new' }}
              onPress={() => switchTab('new')}
              style={[styles.tabBtn, activeTab === 'new' && styles.tabBtnActive]}
            >
              <Text style={[styles.tabText, activeTab === 'new' && styles.tabTextActive]}>
                {t('newTicket')}
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="tab"
              accessibilityState={{ selected: activeTab === 'tickets' }}
              onPress={() => switchTab('tickets')}
              style={[styles.tabBtn, activeTab === 'tickets' && styles.tabBtnActive]}
            >
              <Text style={[styles.tabText, activeTab === 'tickets' && styles.tabTextActive]}>
                {t('myTickets')}{tickets.length > 0 ? ` (${tickets.length})` : ''}
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="tab"
              accessibilityState={{ selected: activeTab === 'quick' }}
              onPress={() => switchTab('quick')}
              style={[styles.tabBtn, activeTab === 'quick' && styles.tabBtnActive]}
            >
              <Text style={[styles.tabText, activeTab === 'quick' && styles.tabTextActive]}>
                {t('quickHelp')}
              </Text>
            </Pressable>
          </View>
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
              void appInfoQuery.refetch();
              if (selectedTicketId) void detailQuery.refetch();
            }}
            tintColor={p.primary}
          />
        }
      >
        {notice ? (
          <View style={styles.okBox}>
            <CheckCircle2 color="#047857" size={16} />
            <Text style={styles.okText}>{notice}</Text>
          </View>
        ) : null}
        {error ? (
          <View style={styles.errBox}>
            <Text style={styles.errText}>{error}</Text>
          </View>
        ) : null}

        {activeTab === 'new' ? (
          <AppCard style={styles.stack}>
            <Text style={styles.label}>TOPIC</Text>
            <View style={styles.chipRow}>
              {SUPPORT_CATEGORY_OPTIONS.map((option) => {
                const active = category === option.id;
                return (
                  <Pressable
                    key={option.id}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    onPress={() => {
                      void Haptics.selectionAsync();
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

            <Text style={styles.label}>PRIORITY</Text>
            <View style={styles.chipRow}>
              {SUPPORT_PRIORITY_OPTIONS.map((option) => {
                const active = priority === option.id;
                return (
                  <Pressable
                    key={option.id}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    onPress={() => {
                      void Haptics.selectionAsync();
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
              placeholder="Subject (3-140 chars)"
              placeholderTextColor={p.outline}
              maxLength={140}
              style={styles.input}
            />
            <TextInput
              accessibilityLabel="Ticket description"
              value={description}
              onChangeText={setDescription}
              placeholder="Tell us what happened"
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
                  <Text style={styles.removeChipText} numberOfLines={1}>
                    Remove
                  </Text>
                </Pressable>
              ) : null}
            </View>

            <PrimaryButton
              label={t('createSupportTicket')}
              loading={createMutation.isPending}
              disabled={createMutation.isPending}
              onPress={submitTicket}
            />
            <Text style={styles.hint}>{slaNote}</Text>
          </AppCard>
        ) : null}

        {activeTab === 'tickets' ? (
          <View style={styles.stack}>
            {ticketsQuery.isLoading ? (
              <ShimmerProvider>
                <View style={styles.stack}>
                  <ListRowSkeleton />
                  <ListRowSkeleton />
                  <ListRowSkeleton />
                </View>
              </ShimmerProvider>
            ) : ticketsQuery.error ? (
              <AppCard style={styles.errBox}>
                <Text style={styles.errText}>{(ticketsQuery.error as Error).message}</Text>
                <PrimaryButton label={t('retry')} onPress={() => void ticketsQuery.refetch()} />
              </AppCard>
            ) : tickets.length === 0 ? (
              <AppCard style={styles.emptyCard}>
                <Text style={styles.emptyTitle}>{t('noTicketsYet')}</Text>
                <Text style={styles.hint}>
                  Raise a ticket from the New Ticket tab to track replies and SLA targets.
                </Text>
                <PrimaryButton label={t('raiseTicket')} onPress={() => switchTab('new')} />
              </AppCard>
            ) : (
              tickets.map((ticket) => {
                const slaBadge = buildMobileSupportSlaBadge(ticket, nowMs);
                const active = selectedTicketId === ticket.ticketId;
                return (
                  <Pressable
                    key={ticket.ticketId}
                    accessibilityRole="button"
                    accessibilityLabel={`Open ticket ${ticket.ticketId}: ${ticket.subject}`}
                    onPress={() => {
                      void Haptics.selectionAsync();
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
                      {supportCategoryLabel(ticket.category)} ·{' '}
                      {supportPriorityLabel(ticket.priority)}
                      {ticket.rideId ? ` · ride ${ticket.rideId}` : ''} · {ticket.messageCount}{' '}
                      msg(s)
                    </Text>
                  </Pressable>
                );
              })
            )}

            {selectedTicketId ? (
              detailQuery.isLoading ? (
                <AppCard>
                  <View style={styles.loadingRow}>
                    <ActivityIndicator color={p.primary} />
                    <Text style={styles.hint}>Loading conversation...</Text>
                  </View>
                </AppCard>
              ) : detailQuery.error ? (
                <AppCard style={styles.errBox}>
                  <Text style={styles.errText}>{(detailQuery.error as Error).message}</Text>
                </AppCard>
              ) : detail ? (
                <AppCard style={styles.stack}>
                  <View style={styles.ticketHead}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.ticketId}>{detail.ticketId}</Text>
                      <Text style={styles.ticketSubject}>{detail.subject}</Text>
                    </View>
                    <StatusPill
                      label={supportPriorityLabel(detail.priority)}
                      tone={supportPriorityTone(detail.priority)}
                    />
                  </View>
                  <Text style={styles.hint}>{buildMobileSupportSlaBadge(detail, nowMs).detail}</Text>
                  <Text style={styles.hint}>
                    Response due {formatSupportDateTime(detail.firstResponseDueAt)} · Resolution{' '}
                    {formatSupportDateTime(detail.resolutionDueAt)}
                  </Text>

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
                              {attachment.fileName} ({Math.max(1, Math.round(attachment.sizeBytes / 1024))} KB)
                            </Text>
                          </Pressable>
                        ))}
                      </View>
                    ))}
                  </View>

                  {detail.status !== 'closed' ? (
                    <View style={styles.replyBox}>
                      <TextInput
                        accessibilityLabel="Reply message"
                        value={replyText}
                        onChangeText={setReplyText}
                        placeholder="Write a reply..."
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
                            <Text style={styles.removeChipText}>Remove</Text>
                          </Pressable>
                        ) : null}
                      </View>
                      <PrimaryButton
                        label={t('sendReply')}
                        loading={replyMutation.isPending}
                        disabled={replyMutation.isPending}
                        onPress={sendReply}
                      />
                    </View>
                  ) : (
                    <Text style={styles.hint}>
                      This ticket is closed. Open a new ticket if you need further help.
                    </Text>
                  )}

                  <View style={styles.timeline}>
                    <Text style={styles.label}>ACTIVITY</Text>
                    {detail.events
                      .slice()
                      .reverse()
                      .slice(0, 10)
                      .map((event) => (
                        <View key={event.eventId} style={styles.eventRow}>
                          <Text style={styles.eventText}>{supportEventLabel(event)}</Text>
                          <Text style={styles.eventTime}>
                            {formatSupportDateTime(event.createdAt)}
                          </Text>
                        </View>
                      ))}
                  </View>
                </AppCard>
              ) : null
            ) : null}
          </View>
        ) : null}

        {activeTab === 'quick' ? (
          <View style={styles.stack}>
            <View style={styles.menuCard}>
              {quickLinks.map((item, idx) => {
                const Icon = item.Icon;
                return (
                  <Pressable
                    key={item.tab}
                    accessibilityRole="button"
                    onPress={() => router.push(`/info?tab=${item.tab}` as never)}
                    style={[styles.menuRow, idx < quickLinks.length - 1 && styles.rowBorder]}
                  >
                    <View style={styles.menuIconWrap}>
                      <Icon color={p.primary} size={17} strokeWidth={2.2} />
                    </View>
                    <View style={styles.menuCopy}>
                      <Text style={styles.menuTitle}>{item.label}</Text>
                      <Text style={styles.menuSub}>{item.sub}</Text>
                    </View>
                    <ChevronRight color={p.outline} size={18} />
                  </Pressable>
                );
              })}
            </View>

            <View style={styles.menuCard}>
              <View style={[styles.faqPreviewHead, styles.rowBorder]}>
                <Text style={styles.label}>{t('topQuestions')}</Text>
                <Pressable onPress={() => router.push('/info?tab=faq' as never)}>
                  <Text style={styles.seeAll}>{t('viewAll')}</Text>
                </Pressable>
              </View>
              {appInfo.faq.items.slice(0, 3).map((faq, idx) => (
                <Pressable
                  key={faq.id}
                  onPress={() => router.push('/info?tab=faq' as never)}
                  style={[styles.faqPreviewRow, idx < 2 && styles.rowBorder]}
                >
                  <Text style={styles.faqQ}>{faq.question}</Text>
                  <Text style={styles.faqA} numberOfLines={2}>
                    {faq.answer}
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: p.background },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: spacing.pageMargin,
    paddingTop: spacing.xs,
    paddingBottom: spacing.sm,
  },
  backBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: p.surfaceContainerLowest,
    borderWidth: 1,
    borderColor: p.outlineVariant,
    alignItems: 'center',
    justifyContent: 'center',
  },
  topCopy: { flex: 1 },
  topTitle: { color: p.onSurface, fontSize: 17, fontFamily: fonts.extrabold },
  topSub: { color: p.onSurfaceVariant, fontSize: 11.5, fontFamily: fonts.medium },
  heroWrap: { paddingHorizontal: spacing.pageMargin, paddingBottom: 10 },
  heroCard: {
    backgroundColor: '#051610',
    borderRadius: radii.xl,
    padding: 14,
    gap: 10,
    ...elevation.floating,
  },
  heroHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  heroIconWrap: {
    width: 36,
    height: 36,
    borderRadius: 12,
    backgroundColor: 'rgba(159,253,211,0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroTitleWrap: { flex: 1 },
  heroTitle: { color: '#FFFFFF', fontSize: 15.5, fontFamily: fonts.extrabold },
  heroSub: { color: '#A7F3D0', fontSize: 11.5, fontFamily: fonts.medium },
  sosChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#DC2626',
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderRadius: radii.full,
  },
  sosChipText: { color: '#FFFFFF', fontSize: 11, fontFamily: fonts.extrabold },
  heroActions: { flexDirection: 'row', gap: 8 },
  callBtn: {
    flex: 1,
    minHeight: 40,
    borderRadius: radii.full,
    backgroundColor: '#9FFDD3',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  callBtnText: { color: '#051610', fontSize: 12.5, fontFamily: fonts.extrabold },
  tabRail: {
    flexDirection: 'row',
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderRadius: radii.full,
    padding: 3,
    gap: 3,
  },
  tabBtn: {
    flex: 1,
    minHeight: 34,
    borderRadius: radii.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabBtnActive: { backgroundColor: '#9FFDD3' },
  tabText: { fontFamily: fonts.bold, fontSize: 11.5, color: '#D1FAE5' },
  tabTextActive: { color: '#051610' },
  scroll: { paddingHorizontal: spacing.pageMargin, paddingBottom: 40, gap: 10 },
  okBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#ECFDF5',
    borderRadius: radii.md,
    padding: 11,
  },
  okText: { flex: 1, color: '#065F46', fontSize: 12.5, fontFamily: fonts.bold },
  errBox: { backgroundColor: '#FEF2F2', borderRadius: radii.md, padding: 11, gap: 8 },
  errText: { color: '#B91C1C', fontSize: 12.5, fontFamily: fonts.semibold },
  stack: { gap: 10 },
  label: {
    fontSize: 10.5,
    fontFamily: fonts.bold,
    color: p.onSurfaceVariant,
    letterSpacing: 0.6,
  },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: {
    borderRadius: radii.full,
    borderWidth: 1,
    borderColor: p.outlineVariant,
    backgroundColor: p.surfaceContainerLow,
    paddingHorizontal: 11,
    paddingVertical: 6,
    minHeight: 34,
    justifyContent: 'center',
  },
  chipActive: { backgroundColor: '#051610', borderColor: '#051610' },
  chipText: { fontSize: 12, fontFamily: fonts.semibold, color: p.onSurfaceVariant },
  chipTextActive: { color: '#9FFDD3' },
  input: {
    minHeight: 44,
    borderRadius: radii.md,
    backgroundColor: p.surfaceContainerLow,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 13,
    fontFamily: fonts.medium,
    color: p.onSurface,
  },
  textArea: { minHeight: 82, textAlignVertical: 'top' },
  attachRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  flexBtn: { flexGrow: 1 },
  removeChip: {
    borderRadius: radii.full,
    backgroundColor: '#FEF2F2',
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  removeChipText: { color: '#B91C1C', fontSize: 11.5, fontFamily: fonts.bold },
  loadingRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  hint: { fontSize: 12, fontFamily: fonts.regular, color: p.onSurfaceVariant, lineHeight: 17 },
  emptyCard: { alignItems: 'center', gap: 8, paddingVertical: 20 },
  emptyTitle: { fontSize: 15, fontFamily: fonts.extrabold, color: p.onSurface },
  ticketCard: {
    backgroundColor: p.surfaceContainerLowest,
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: p.outlineVariant,
    padding: 13,
    gap: 5,
  },
  ticketCardActive: { borderColor: p.primary, backgroundColor: '#F2FCF7' },
  ticketHead: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 8,
  },
  ticketId: {
    fontSize: 11,
    fontFamily: fonts.bold,
    color: p.onSurfaceVariant,
    fontVariant: ['tabular-nums'],
  },
  ticketSubject: { fontSize: 13.5, fontFamily: fonts.extrabold, color: p.onSurface, flexShrink: 1 },
  pillRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 5 },
  thread: { gap: 8 },
  messageBubble: { borderRadius: radii.lg, padding: 10, gap: 4, borderWidth: 1 },
  messageMine: { backgroundColor: p.surfaceContainerLow, borderColor: p.outlineVariant },
  messageSupport: { backgroundColor: '#ECFDF5', borderColor: '#A7F3D0' },
  messageHead: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  messageSender: { fontSize: 11.5, fontFamily: fonts.bold, color: p.onSurface },
  messageTime: { fontSize: 10.5, fontFamily: fonts.regular, color: p.onSurfaceVariant },
  messageText: { fontSize: 12.5, fontFamily: fonts.regular, color: p.onSurface, lineHeight: 18 },
  attachmentBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: p.surfaceContainerLowest,
    borderRadius: radii.md,
    paddingVertical: 7,
    paddingHorizontal: 9,
    marginTop: 2,
  },
  attachmentText: { flex: 1, fontSize: 11.5, fontFamily: fonts.bold, color: p.primary },
  replyBox: { gap: 8, borderTopWidth: 1, borderTopColor: p.outlineVariant, paddingTop: 10 },
  timeline: { gap: 6, borderTopWidth: 1, borderTopColor: p.outlineVariant, paddingTop: 10 },
  eventRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  eventText: { flex: 1, fontSize: 11.5, fontFamily: fonts.semibold, color: p.onSurfaceVariant },
  eventTime: { fontSize: 10.5, fontFamily: fonts.regular, color: p.onSurfaceVariant },
  menuCard: {
    backgroundColor: p.surfaceContainerLowest,
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: p.outlineVariant,
    overflow: 'hidden',
  },
  rowBorder: { borderBottomWidth: 1, borderBottomColor: p.outlineVariant },
  menuRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  menuIconWrap: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: '#ECFDF5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  menuCopy: { flex: 1, gap: 1 },
  menuTitle: { fontFamily: fonts.bold, fontSize: 13.5, color: p.onSurface },
  menuSub: { fontFamily: fonts.medium, fontSize: 11.5, color: p.onSurfaceVariant },
  faqPreviewHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
  seeAll: { fontFamily: fonts.bold, fontSize: 12, color: p.primary },
  faqPreviewRow: { paddingHorizontal: 14, paddingVertical: 11, gap: 3 },
  faqQ: { fontFamily: fonts.bold, fontSize: 13, color: p.onSurface },
  faqA: { fontFamily: fonts.regular, fontSize: 12, lineHeight: 17, color: p.onSurfaceVariant },
});
