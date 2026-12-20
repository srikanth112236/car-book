import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { CheckCheck, Lock, MessageSquare, RefreshCw, Send, ShieldCheck } from 'lucide-react';
import { api } from '@/lib/api-client';
import { mkDateTime } from '@/lib/marketplace-money';
import { useRealtime } from '@/lib/socket';
import { publicApi } from '../../api/publicApi';
import { portalApi } from '@/features/customer-portal/api/portal.api';
import type { MarketplaceChatThread } from '../../types/marketplace';
import { ChatSkeleton } from './MarketplaceSkeletons';
import './marketplace.css';

export type BookingChatMode = 'public' | 'portal' | 'seller' | 'admin';

function formatTime(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return mkDateTime(d, {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/**
 * Per-booking marketplace conversation (Phase 6). Shared by the public guest
 * tracker, customer portal, vendor booking detail and the read-only platform
 * admin view. The adapter is picked from `mode`; messages update live over the
 * socket and poll while the panel is open.
 */
export function BookingChat({
  mode,
  bookingRef,
  phone,
}: {
  mode: BookingChatMode;
  bookingRef: string;
  phone?: string;
}) {
  const [thread, setThread] = useState<MarketplaceChatThread | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [draft, setDraft] = useState('');
  const listRef = useRef<HTMLDivElement>(null);
  const lastCount = useRef(0);

  const loadThread = useCallback(async (): Promise<MarketplaceChatThread> => {
    if (mode === 'public') {
      return (await publicApi.getMarketplaceMessages(bookingRef, phone || '')) as MarketplaceChatThread;
    }
    if (mode === 'portal') {
      return (await portalApi.marketplaceMessages(bookingRef)) as MarketplaceChatThread;
    }
    return api<MarketplaceChatThread>(`/marketplace/seller-bookings/${encodeURIComponent(bookingRef)}/messages`);
  }, [mode, bookingRef, phone]);

  const refresh = useCallback(
    async (silent = false) => {
      if (!bookingRef) return;
      if (mode === 'public' && !phone) return;
      if (silent) setRefreshing(true);
      else setLoading(true);
      try {
        const next = await loadThread();
        setThread(next);
        setError('');
      } catch (e: any) {
        if (!silent) setError(e?.message || 'Could not load messages');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [bookingRef, loadThread, mode, phone],
  );

  useEffect(() => {
    let cancelled = false;
    setThread(null);
    setDraft('');
    setError('');
    setLoading(true);
    lastCount.current = 0;
    loadThread()
      .then((next) => {
        if (!cancelled) {
          setThread(next);
          setError('');
        }
      })
      .catch((e: any) => {
        if (!cancelled) setError(e?.message || 'Could not load messages');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [loadThread]);

  // Polling covers guest pages (no socket identity) and missed realtime events.
  useEffect(() => {
    const intervalMs = mode === 'public' ? 5000 : 10000;
    const timer = window.setInterval(() => void refresh(true), intervalMs);
    const onFocus = () => void refresh(true);
    window.addEventListener('focus', onFocus);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, [mode, refresh]);

  // Realtime update for authenticated participants.
  useRealtime<any>(
    'marketplace.message.sent',
    (evt) => {
      const payload = evt?.payload || evt;
      if (!thread) return;
      if (
        String(payload?.bookingId || '') === String(thread.bookingId) ||
        String(payload?.bookingNumber || '') === String(thread.bookingNumber)
      ) {
        void refresh(true);
      }
    },
    true,
  );

  useEffect(() => {
    const count = thread?.messages.length ?? 0;
    if (count !== lastCount.current && listRef.current) {
      lastCount.current = count;
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [thread?.messages.length]);

  const send = async (event?: FormEvent) => {
    event?.preventDefault();
    const body = draft.trim();
    if (!body || sending || !thread?.canSend) return;
    setSending(true);
    setError('');
    try {
      let next: MarketplaceChatThread;
      if (mode === 'public') {
        next = (await publicApi.sendMarketplaceMessage({
          bookingNumber: bookingRef,
          phone: phone || '',
          message: body,
        })) as MarketplaceChatThread;
      } else if (mode === 'portal') {
        next = (await portalApi.sendMarketplaceMessage(bookingRef, body)) as MarketplaceChatThread;
      } else {
        next = await api<MarketplaceChatThread>(`/marketplace/seller-bookings/${encodeURIComponent(bookingRef)}/messages`, {
          method: 'POST',
          body: { message: body },
        });
      }
      setThread(next);
      setDraft('');
    } catch (e: any) {
      setError(e?.message || 'Could not send the message');
    } finally {
      setSending(false);
    }
  };

  const messages = thread?.messages ?? [];
  const otherParty = thread?.otherPartyName || 'the other party';
  const inputId = `booking-chat-input-${mode}`;

  return (
    <section
      data-testid="booking-chat"
      aria-labelledby="booking-chat-title"
      className="rounded-[24px] border border-[#e5dfd3] bg-[#fffdf9] p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 id="booking-chat-title" className="mk-display flex items-center gap-2 text-lg font-bold tracking-tight text-[#12201c]">
            <MessageSquare size={17} aria-hidden className="text-[#0f5e4f]" />
            Messages
          </h2>
          <p className="mt-0.5 text-[11px] text-[#77807b]">
            {mode === 'admin' ? 'Conversation between customer and operator.' : `Chat with ${otherParty} about this booking.`}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void refresh(true)}
          disabled={refreshing || loading}
          aria-label="Refresh messages"
          className="mk-tap inline-flex items-center gap-1.5 rounded-full border border-[#e2dcd0] bg-white px-2.5 py-1 text-[10px] font-bold text-[#5d6a65] transition hover:border-[#0f5e4f]/40 hover:text-[#0f5e4f] disabled:opacity-50"
        >
          <RefreshCw size={11} aria-hidden className={refreshing ? 'animate-spin' : ''} />
          Refresh
        </button>
      </div>

      {loading && !thread ? (
        <ChatSkeleton />
      ) : !thread ? (
        <div role="alert" className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700">
          <span>{error || 'Could not load messages'}</span>
          <button
            type="button"
            onClick={() => void refresh()}
            className="rounded-md bg-white px-3 py-1.5 text-xs font-semibold text-red-700 ring-1 ring-red-200"
          >
            Try again
          </button>
        </div>
      ) : (
        <>
          <div
            ref={listRef}
            role="log"
            aria-label={`Messages with ${otherParty}`}
            aria-live="polite"
            className="mt-3 max-h-80 space-y-2.5 overflow-y-auto pr-1"
          >
            {messages.length === 0 ? (
              <div
                data-testid="chat-empty"
                className="rounded-2xl border border-dashed border-[#d8d2c5] bg-[#fbf9f4] px-4 py-5 text-center text-xs text-[#77807b]"
              >
                No messages yet. Ask {otherParty} about pickup, the driver or payment.
              </div>
            ) : (
              messages.map((message) => (
                <div
                  key={message.id}
                  data-testid="chat-message"
                  data-mine={message.mine ? 'true' : 'false'}
                  data-sender={message.senderRole}
                  className={`flex ${message.mine ? 'justify-end' : 'justify-start'}`}
                >
                  <div
                    className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed shadow-[0_10px_24px_-22px_rgba(18,32,28,0.55)] ${
                      message.mine
                        ? 'rounded-br-md bg-[#0f5e4f] text-white'
                        : 'rounded-bl-md border border-[#ebe5da] bg-[#f6f2ea] text-[#25332e]'
                    }`}
                  >
                    {!message.mine && (
                      <div className="mb-0.5 text-[10px] font-bold uppercase tracking-[0.08em] text-[#7b8782]">
                        {message.senderName}
                      </div>
                    )}
                    <div className="whitespace-pre-wrap break-words">{message.body}</div>
                    <div
                      className={`mt-1 flex items-center justify-end gap-1 text-[10px] ${
                        message.mine ? 'text-white/70' : 'text-[#8b948f]'
                      }`}
                    >
                      <span>{formatTime(message.createdAt)}</span>
                      {message.mine && message.readByOtherParty && (
                        <span className="inline-flex items-center gap-0.5" title="Read by the other party">
                          <CheckCheck size={11} aria-hidden /> Read
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>

          {error && (
            <div role="alert" className="mt-3 rounded-2xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
              {error}
            </div>
          )}

          {thread.canSend ? (
            <form onSubmit={send} className="mt-3.5">
              <label htmlFor={inputId} className="sr-only">
                Message
              </label>
              <textarea
                id={inputId}
                aria-label="Message"
                rows={2}
                maxLength={2000}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                    e.preventDefault();
                    void send();
                  }
                }}
                placeholder={`Write a message to ${otherParty}...`}
                className="w-full resize-none rounded-xl border border-[#ddd6c8] bg-white px-3.5 py-2.5 text-xs text-[#12201c] outline-none transition placeholder:text-[#a4aca7] focus:border-[#0f5e4f] focus:ring-2 focus:ring-[#0f5e4f]/15"
              />
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                <span className="text-[10px] text-[#9aa39f]">
                  {draft.trim().length}/2000 · Ctrl+Enter to send
                </span>
                <button
                  type="submit"
                  disabled={sending || !draft.trim()}
                  className="mk-tap inline-flex items-center gap-1.5 rounded-full bg-[#0f5e4f] px-4 py-2 text-xs font-bold text-white transition hover:bg-[#0c4f43] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Send size={12} aria-hidden />
                  {sending ? 'Sending...' : 'Send message'}
                </button>
              </div>
            </form>
          ) : (
            <div
              data-testid="chat-readonly"
              className="mt-3 flex items-start gap-2 rounded-2xl border border-[#ebe5da] bg-[#fbf9f4] px-3.5 py-3 text-[11px] leading-relaxed text-[#5d6a65]"
            >
              <Lock size={13} aria-hidden className="mt-0.5 shrink-0 text-[#6c746f]" />
              Read-only: platform admins can view this conversation for dispute and trust reviews, but cannot send
              messages as a party.
            </div>
          )}

          <div className="mt-3 flex items-start gap-2 rounded-2xl border border-[#ebe5da] bg-[#fbf9f4] px-3.5 py-2.5 text-[10px] leading-relaxed text-[#77807b]">
            <ShieldCheck size={13} aria-hidden className="mt-0.5 shrink-0 text-[#0f5e4f]" />
            Keep chats and payments on WheelHouse. Never share OTPs or pay outside the platform.
          </div>
        </>
      )}
    </section>
  );
}
