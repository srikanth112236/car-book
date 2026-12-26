import { useMutation, useQueryClient } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import {
  ArrowLeft,
  Bot,
  CheckCircle2,
  LifeBuoy,
  Send,
  Sparkles,
  Ticket,
} from 'lucide-react-native';
import { useRef, useState, type ComponentRef } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import Animated, { FadeInDown, FadeInUp, useReducedMotion } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import Svg, { Defs, LinearGradient, RadialGradient, Rect, Stop } from 'react-native-svg';
import { api, newIdempotencyKey } from '../api/client';
import { StatusPill } from '../components/ui/Primitives';
import { ASSETS_3D } from '../constants/assets3d';
import { askHelpAssistant, type HelpSource } from '../lib/helpAssistant';
import type { MobileSupportTicket } from '../lib/support-view';
import { captainTheme, colors, elevation, fonts, radii, spacing } from '../theme/tokens';
import { useCaptainI18n } from '../lib/language';

const p = colors.light;

type ChatMessage = {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  source?: HelpSource;
  faqTitle?: string;
  escalate?: boolean;
  originalQuery?: string;
  suggestedCategory?: string;
  ticketCreatedId?: string;
};

const QUICK_PROMPTS = [
  'How do commission slabs work?',
  'How to use Free-day Credit?',
  'Why is my account ONLINE_ONLY?',
  'When do payouts arrive?',
  'KYC verification time',
  'Emergency SOS help',
];

export default function CaptainHelpAssistantScreen() {
  const { t } = useCaptainI18n();
  const qc = useQueryClient();
  const reduceMotion = useReducedMotion();
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const msgSeqRef = useRef(0);

  const [input, setInput] = useState('');
  const [thinking, setThinking] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome',
      role: 'assistant',
      source: 'faq',
      faqTitle: 'FAQ-first · Server synced',
      text: 'Ask anything about slabs, payouts, Free-day credits, KYC, or trips. I answer from verified FAQs first, and sync unresolved issues straight to Support tickets.',
    },
  ]);

  const ticketMutation = useMutation({
    mutationFn: (payload: { msgId: string; query: string; category: string }) =>
      api<MobileSupportTicket>('/rider/rides/support/tickets', {
        method: 'POST',
        idempotencyKey: newIdempotencyKey(),
        body: {
          subject: payload.query.slice(0, 120) || 'Pilot help request',
          description: `Raised from Help Assistant:\n${payload.query}`,
          category: payload.category,
          priority: payload.category === 'safety' ? 'high' : 'medium',
        },
      }),
    onSuccess: (ticket, vars) => {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      setMessages((prev) =>
        prev.map((m) =>
          m.id === vars.msgId ? { ...m, ticketCreatedId: ticket.ticketId, escalate: false } : m,
        ),
      );
      void qc.invalidateQueries({ queryKey: ['captain-support-tickets'] });
    },
  });

  const scrollToEnd = () => {
    setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 80);
  };

  const handleSend = async (overrideText?: string) => {
    const query = (overrideText ?? input).trim();
    if (!query || thinking) return;

    void Haptics.selectionAsync().catch(() => undefined);
    setInput('');
    msgSeqRef.current += 1;
    const userMsg: ChatMessage = {
      id: `u-${msgSeqRef.current}`,
      role: 'user',
      text: query,
    };
    setMessages((prev) => [...prev, userMsg]);
    setThinking(true);
    scrollToEnd();

    try {
      const reply = await askHelpAssistant(query);
      msgSeqRef.current += 1;
      const botMsg: ChatMessage = {
        id: `a-${msgSeqRef.current}`,
        role: 'assistant',
        source: reply.source,
        text: reply.text,
        ...(reply.matchedFaq ? { faqTitle: reply.matchedFaq.q } : {}),
        escalate: Boolean(reply.escalateRecommended),
        originalQuery: query,
        suggestedCategory: reply.suggestedCategory ?? 'ride',
      };
      setMessages((prev) => [...prev, botMsg]);
    } finally {
      setThinking(false);
      scrollToEnd();
    }
  };

  return (
    <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        keyboardVerticalOffset={0}
      >
        <View style={styles.topBar}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Back"
            onPress={() => (router.canGoBack() ? router.back() : router.replace('/support'))}
            style={({ pressed }) => [styles.backBtn, pressed && styles.pressed]}
          >
            <ArrowLeft color={p.onSurface} size={20} strokeWidth={2.3} />
          </Pressable>
          <View style={styles.topCopy}>
            <Text style={styles.topTitle}>{t('helpAssistant')}</Text>
            <Text style={styles.topSub}>FAQ-first · Syncs with Support</Text>
          </View>
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push('/support')}
            style={({ pressed }) => [styles.ticketsPill, pressed && styles.pressed]}
          >
            <LifeBuoy color={p.primary} size={14} strokeWidth={2.3} />
            <Text style={styles.ticketsPillText}>Tickets</Text>
          </Pressable>
        </View>

        <ScrollView
          ref={scrollRef}
          contentContainerStyle={styles.scroll}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
        >
          {/* Compact Obsidian-Emerald Hero */}
          <Animated.View
            entering={reduceMotion ? undefined : FadeInDown.duration(230)}
            style={styles.heroCard}
          >
            <View pointerEvents="none" style={styles.glowBg}>
              <Svg width="100%" height="100%">
                <Defs>
                  <RadialGradient id="helpGlow" cx="88%" cy="18%" rx="68%" ry="76%">
                    <Stop offset="0" stopColor="#10B981" stopOpacity="0.32" />
                    <Stop offset="1" stopColor={captainTheme.obsidian} stopOpacity="0" />
                  </RadialGradient>
                  <LinearGradient id="helpSheen" x1="0" y1="0" x2="1" y2="1">
                    <Stop offset="0" stopColor="#FFFFFF" stopOpacity="0.1" />
                    <Stop offset="1" stopColor="#000000" stopOpacity="0.2" />
                  </LinearGradient>
                </Defs>
                <Rect x="0" y="0" width="100%" height="100%" fill="url(#helpGlow)" />
                <Rect x="0" y="0" width="100%" height="100%" fill="url(#helpSheen)" />
              </Svg>
            </View>
            <View style={styles.heroRow}>
              <View style={styles.heroCopy}>
                <View style={styles.badge}>
                  <Sparkles color={captainTheme.goldAccent} size={11} strokeWidth={2.5} />
                  <Text style={styles.badgeText}>FAQ-FIRST · LLM READY</Text>
                </View>
                <Text style={styles.heroTitle}>Instant Pilot Help</Text>
                <Text style={styles.heroSub}>
                  Verified answers first; live ticket escalation anytime.
                </Text>
              </View>
              <View style={styles.artWrap}>
                <Image
                  source={ASSETS_3D.utility.support}
                  style={styles.artImg}
                  contentFit="cover"
                  cachePolicy="memory-disk"
                />
                <View pointerEvents="none" style={styles.artRim} />
              </View>
            </View>
          </Animated.View>

          {/* Quick Prompt Pills */}
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.chipRow}
          >
            {QUICK_PROMPTS.map((prompt) => (
              <Pressable
                key={prompt}
                accessibilityRole="button"
                onPress={() => void handleSend(prompt)}
                style={({ pressed }) => [styles.promptChip, pressed && styles.pressed]}
              >
                <Text style={styles.promptChipText}>{prompt}</Text>
              </Pressable>
            ))}
          </ScrollView>

          {/* Chat Thread */}
          <View style={styles.thread}>
            {messages.map((msg) => {
              const isUser = msg.role === 'user';
              return (
                <Animated.View
                  key={msg.id}
                  entering={reduceMotion ? undefined : FadeInUp.duration(180)}
                  style={[styles.bubble, isUser ? styles.bubbleUser : styles.bubbleBot]}
                >
                  {!isUser ? (
                    <View style={styles.botHead}>
                      <Bot color={p.primary} size={14} strokeWidth={2.4} />
                      <StatusPill
                        label={
                          msg.source === 'llm'
                            ? 'AI SUPPORT'
                            : msg.source === 'escalate'
                              ? 'NEEDS SUPPORT'
                              : 'FAQ MATCH'
                        }
                        tone={
                          msg.source === 'llm'
                            ? 'emerald'
                            : msg.source === 'escalate'
                              ? 'amber'
                              : 'neutral'
                        }
                      />
                    </View>
                  ) : null}

                  {msg.faqTitle && !isUser ? (
                    <Text style={styles.faqTitle}>{msg.faqTitle}</Text>
                  ) : null}

                  <Text style={[styles.msgText, isUser && styles.msgTextUser]}>{msg.text}</Text>

                  {msg.ticketCreatedId ? (
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => router.push('/support')}
                      style={styles.ticketOk}
                    >
                      <CheckCircle2 color="#047857" size={15} strokeWidth={2.4} />
                      <Text style={styles.ticketOkText}>
                        Ticket {msg.ticketCreatedId} created · View in Support
                      </Text>
                    </Pressable>
                  ) : msg.escalate && msg.originalQuery ? (
                    <Pressable
                      accessibilityRole="button"
                      disabled={ticketMutation.isPending}
                      onPress={() =>
                        ticketMutation.mutate({
                          msgId: msg.id,
                          query: msg.originalQuery ?? '',
                          category: msg.suggestedCategory ?? 'ride',
                        })
                      }
                      style={({ pressed }) => [styles.escalateBtn, pressed && styles.pressed]}
                    >
                      <Ticket color="#FFFFFF" size={14} strokeWidth={2.4} />
                      <Text style={styles.escalateBtnText}>
                        {ticketMutation.isPending
                          ? 'Creating Ticket…'
                          : 'Create Support Ticket'}
                      </Text>
                    </Pressable>
                  ) : null}
                </Animated.View>
              );
            })}

            {thinking ? (
              <View style={[styles.bubble, styles.bubbleBot, styles.thinkingRow]}>
                <ActivityIndicator color={p.primary} size="small" />
                <Text style={styles.thinkingText}>Checking FAQ &amp; Support…</Text>
              </View>
            ) : null}
          </View>
        </ScrollView>

        {/* Composer */}
        <View style={styles.composerWrap}>
          <View style={styles.composerInner}>
            <TextInput
              value={input}
              onChangeText={setInput}
              placeholder="Ask about slabs, payouts, KYC, SOS…"
              placeholderTextColor={p.outline}
              style={styles.input}
              returnKeyType="send"
              onSubmitEditing={() => void handleSend()}
              editable={!thinking}
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Send question"
              disabled={!input.trim() || thinking}
              onPress={() => void handleSend()}
              style={({ pressed }) => [
                styles.sendBtn,
                (!input.trim() || thinking) && styles.sendBtnDisabled,
                pressed && styles.pressed,
              ]}
            >
              <Send color="#FFFFFF" size={17} strokeWidth={2.3} />
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: p.background },
  flex: { flex: 1 },
  topBar: {
    width: '100%',
    maxWidth: 720,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    paddingHorizontal: spacing.pageMargin,
    paddingVertical: spacing.sm,
  },
  backBtn: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: captainTheme.borderHairline,
    alignItems: 'center',
    justifyContent: 'center',
  },
  topCopy: { flex: 1 },
  topTitle: { fontFamily: fonts.extrabold, color: p.onSurface, fontSize: 18 },
  topSub: { fontFamily: fonts.medium, color: p.onSurfaceVariant, fontSize: 11.5 },
  ticketsPill: {
    minHeight: 36,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 11,
    borderRadius: radii.full,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
  },
  ticketsPillText: { fontFamily: fonts.bold, color: p.primary, fontSize: 12 },
  scroll: {
    width: '100%',
    maxWidth: 720,
    alignSelf: 'center',
    paddingHorizontal: spacing.pageMargin,
    paddingBottom: 20,
    gap: 12,
  },
  heroCard: {
    backgroundColor: captainTheme.obsidian,
    borderRadius: radii.xl,
    padding: 16,
    borderWidth: 1,
    borderColor: captainTheme.obsidianBorderSubtle,
    overflow: 'hidden',
    ...elevation.floating,
  },
  glowBg: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
  heroRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  heroCopy: { flex: 1, gap: 4 },
  badge: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(252, 211, 77, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(252, 211, 77, 0.35)',
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: radii.full,
  },
  badgeText: {
    fontFamily: fonts.extrabold,
    color: captainTheme.goldAccent,
    fontSize: 9.5,
    letterSpacing: 0.7,
  },
  heroTitle: { fontFamily: fonts.extrabold, color: '#FFFFFF', fontSize: 18 },
  heroSub: { fontFamily: fonts.medium, color: captainTheme.emeraldMist, fontSize: 12 },
  artWrap: {
    width: 52,
    height: 52,
    borderRadius: 15,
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
    borderRadius: 15,
    borderWidth: 1.2,
    borderColor: 'rgba(167, 243, 208, 0.34)',
  },
  chipRow: { gap: 7, paddingVertical: 2 },
  promptChip: {
    minHeight: 34,
    paddingHorizontal: 13,
    borderRadius: radii.full,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: captainTheme.borderHairline,
    alignItems: 'center',
    justifyContent: 'center',
  },
  promptChipText: { fontFamily: fonts.semibold, color: p.onSurface, fontSize: 12 },
  thread: { gap: 10 },
  bubble: { borderRadius: radii.xl, padding: 13, gap: 6, maxWidth: '92%' },
  bubbleUser: {
    alignSelf: 'flex-end',
    backgroundColor: captainTheme.obsidian,
    borderBottomRightRadius: 6,
  },
  bubbleBot: {
    alignSelf: 'flex-start',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: captainTheme.borderHairline,
    borderBottomLeftRadius: 6,
  },
  botHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  faqTitle: { fontFamily: fonts.bold, color: p.onBackground, fontSize: 13.5 },
  msgText: {
    fontFamily: fonts.medium,
    color: p.onSurface,
    fontSize: 13,
    lineHeight: 19,
  },
  msgTextUser: { color: '#FFFFFF' },
  escalateBtn: {
    marginTop: 4,
    minHeight: 38,
    borderRadius: radii.full,
    backgroundColor: p.primary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 14,
  },
  escalateBtnText: { fontFamily: fonts.bold, color: '#FFFFFF', fontSize: 12.5 },
  ticketOk: {
    marginTop: 4,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderRadius: radii.md,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  ticketOkText: { fontFamily: fonts.bold, color: '#065F46', fontSize: 12, flexShrink: 1 },
  thinkingRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  thinkingText: { fontFamily: fonts.medium, color: p.onSurfaceVariant, fontSize: 12.5 },
  composerWrap: {
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: captainTheme.dividerLight,
    paddingHorizontal: spacing.pageMargin,
    paddingVertical: 10,
  },
  composerInner: {
    width: '100%',
    maxWidth: 720,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  input: {
    flex: 1,
    minHeight: 44,
    borderRadius: radii.full,
    backgroundColor: captainTheme.surfaceMuted,
    borderWidth: 1,
    borderColor: captainTheme.borderHairline,
    paddingHorizontal: 16,
    fontFamily: fonts.medium,
    fontSize: 13.5,
    color: p.onSurface,
  },
  sendBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: captainTheme.obsidian,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendBtnDisabled: { opacity: 0.4 },
  pressed: { opacity: 0.8, transform: [{ scale: 0.98 }] },
});
